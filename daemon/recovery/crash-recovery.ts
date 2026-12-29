import fs from "node:fs";
import path from "node:path";
import {
  listWorktrees,
  removeTaskWorktree,
  pruneWorktrees,
  execGit,
  type WorktreeListEntry,
} from "../git/worktree-manager";
import { readStateFile, writeStateFile } from "../guard/state-store";
import { WitnessNonceStore } from "../pipeline/sandbox-witness-nonce";
import { cleanupStaleGitLocks, type GitLockCleanupResult } from "./git-lock";

/**
 * Daemon 崩溃恢复与工作区自愈（规范 §6.3 异常 4 / TASK-A.6）
 *
 * 启动后（取得 PID 锁）扫描 `.stagent/contracts/` 与 `.stagent/evidence/`：
 * - PREPARING 中断：清理半成品 Worktree，合同回退 PENDING_APPROVAL + PENDING_REVIEW
 * - EXECUTING / VERIFYING：Worktree 存在 → PENDING_RESUME 并留存 patch/日志/费用快照
 * - Worktree 丢失 → ABORTED + WORKTREE_LOST
 * - 孤儿 Worktree（无对应合同）→ 安全 prune
 */

export type IntermediateState =
  "PREPARING" | "EXECUTING" | "VERIFYING" | "AUDITED";

export type RecoveryOutcome =
  | "REVERTED_TO_PENDING_APPROVAL"
  | "RESUMED"
  | "ABORTED"
  | "RECONCILED_MERGED"
  | "MERGE_INTERRUPTED_RELEASED"
  | "SKIPPED";

export interface RecoveryRecord {
  contractId: string;
  from: IntermediateState;
  to: string;
  outcome: RecoveryOutcome;
  reasonCode?:
    | "PREPARATION_INTERRUPTED"
    | "WORKTREE_LOST"
    | "MERGE_COMMIT_ALREADY_LANDED"
    | "MERGE_INTERRUPTED";
  worktreeExisted: boolean;
  patchPath?: string;
  evidencePath?: string;
  commitSha?: string;
}

export interface RecoveryReport {
  scannedContracts: number;
  scannedEvidence: number;
  records: RecoveryRecord[];
  orphanWorktrees: string[];
  /** 因对应合同损坏/缺失 ID 而保留的工作树目录（避免误当孤儿清理） */
  retainedWorktrees?: string[];
  pruned: boolean;
  errors: string[];
  /** 被判定为崩溃残留而删除的 git 锁文件（index.lock / gc.pid / MERGE_HEAD …） */
  cleanedLocks: string[];
  /** 因持有者存活或过新而保留的锁文件 */
  retainedLocks: string[];
}

interface RawContract {
  contract_id?: string;
  lifecycle_state?: string;
  approval?: { status?: string; approved_by?: string; approved_at?: string };
  authorization?: { git?: { base_branch?: string; task_branch?: string } };
  [key: string]: unknown;
}

function collectEvidenceIdsForContract(
  evidenceDir: string,
  contractId: string,
): string[] {
  const prefix = `${contractId}-`;
  const ids: string[] = [];
  for (const file of listJsonFiles(evidenceDir)) {
    const base = path.basename(file);
    if (!base.startsWith(prefix)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as {
        evidence_id?: unknown;
      };
      if (
        typeof parsed.evidence_id === "string" &&
        parsed.evidence_id.trim() !== ""
      ) {
        ids.push(parsed.evidence_id.trim());
      }
    } catch {
      // ignore corrupted evidence file here
    }
  }
  return ids;
}

async function findLandedCommitForContract(
  repoRoot: string,
  baseBranch: string | undefined,
  contractId: string,
  evidenceIds: readonly string[],
): Promise<string | null> {
  const needles = [
    ...evidenceIds.map((eid) => `Stagent-Evidence-ID: ${eid}`),
    `Stagent-Contract-ID: ${contractId}`,
  ];
  for (const needle of needles) {
    const res = await execGit(
      [
        "log",
        ...(baseBranch ? [baseBranch] : []),
        "--fixed-strings",
        `--grep=${needle}`,
        "-n",
        "1",
        "--format=%H",
      ],
      repoRoot,
    );
    if (res.exitCode !== 0) {
      throw new Error(
        `E_GIT_HISTORY_QUERY_FAILED (exit=${res.exitCode}): ${res.stderr || res.stdout}`,
      );
    }
    const sha = res.stdout.trim();
    if (sha) {
      if (!/^[a-f0-9]{40}$/i.test(sha)) {
        throw new Error(`E_GIT_HISTORY_QUERY_INVALID: ${sha}`);
      }
      return sha;
    }
  }
  return null;
}

function recoverPendingSchemeItemsSidecar(
  repoRoot: string,
  contractId: string,
): { recovered: boolean; pending: boolean } {
  const pendingPath = path.join(
    repoRoot,
    ".stagent",
    "recovery",
    "scheme-items-pending",
    `${contractId}.json`,
  );
  if (!fs.existsSync(pendingPath)) return { recovered: false, pending: false };

  const raw = JSON.parse(fs.readFileSync(pendingPath, "utf8")) as {
    contract_id?: unknown;
    evidence_id?: unknown;
    scheme_item_ids?: unknown;
  };
  if (
    raw.contract_id !== contractId ||
    typeof raw.evidence_id !== "string" ||
    !raw.evidence_id.trim() ||
    !Array.isArray(raw.scheme_item_ids) ||
    !raw.scheme_item_ids.every((id) => typeof id === "string")
  ) {
    throw new Error("E_SCHEME_ITEMS_RECOVERY_JOURNAL_INVALID");
  }

  const recordsDir = path.join(repoRoot, ".stagent", "records", contractId);
  fs.mkdirSync(recordsDir, { recursive: true });
  const sidecarPath = path.join(recordsDir, "scheme-items.json");
  const tmpPath = `${sidecarPath}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify({
      contract_id: contractId,
      evidence_id: raw.evidence_id,
      scheme_item_ids: raw.scheme_item_ids,
      recovered_at: new Date().toISOString(),
    }, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmpPath, sidecarPath);
    fs.unlinkSync(pendingPath);
  } catch (err) {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch { /* best effort */ }
    throw err;
  }
  return { recovered: true, pending: false };
}

async function readGitSquashMsg(
  repoRoot: string,
): Promise<{ path: string; content: string } | null> {
  const res = await execGit(
    ["rev-parse", "--git-path", "SQUASH_MSG"],
    repoRoot,
  );
  if (res.exitCode !== 0) return null;
  const rawPath = res.stdout.trim();
  if (!rawPath) return null;
  const fullPath = path.isAbsolute(rawPath)
    ? rawPath
    : path.resolve(repoRoot, rawPath);
  if (!fs.existsSync(fullPath)) return null;
  try {
    return { path: fullPath, content: fs.readFileSync(fullPath, "utf8") };
  } catch {
    return null;
  }
}

const INTERMEDIATE: IntermediateState[] = [
  "PREPARING",
  "EXECUTING",
  "VERIFYING",
];

function listJsonFiles(dir: string): string[] {
  try {
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => path.join(dir, f));
  } catch {
    return [];
  }
}

/** 在 Worktree 内采集最新 patch 与工作区状态 */
async function captureWorktreeSnapshot(
  worktreePath: string,
  contractId: string,
  evidenceDir: string,
): Promise<{ patchPath: string; snapshotPath: string }> {
  // intent-to-add 让未跟踪文件也进入 diff（否则新增文件不会出现在 Patch 中）
  await execGit(["add", "-A", "-N"], worktreePath);
  const [diff, status, head] = await Promise.all([
    execGit(["diff", "HEAD"], worktreePath),
    execGit(["status", "--porcelain"], worktreePath),
    execGit(["rev-parse", "HEAD"], worktreePath),
  ]);

  const capturedAt = new Date().toISOString();
  const stamp = capturedAt.replace(/[:.]/g, "-");
  const patchPath = path.join(
    evidenceDir,
    `${contractId}-resume-${stamp}.patch`,
  );
  const snapshotPath = path.join(
    evidenceDir,
    `${contractId}-resume-${stamp}.json`,
  );

  fs.mkdirSync(evidenceDir, { recursive: true });
  fs.writeFileSync(patchPath, diff.stdout || "", "utf-8");

  const costState = readStateFile<Record<string, unknown>>(
    path.join(path.dirname(evidenceDir), "guard", "cost.json"),
  );
  const loopState = readStateFile<Record<string, unknown>>(
    path.join(path.dirname(evidenceDir), "guard", "loop.json"),
  );

  writeStateFile(snapshotPath, {
    contract_id: contractId,
    captured_at: capturedAt,
    worktree_path: worktreePath,
    head_sha: head.stdout.trim(),
    git_status: status.stdout.trimEnd().split("\n").filter(Boolean),
    patch_file: path.basename(patchPath),
    usage: costState ?? null,
    verification_guard: loopState ?? null,
  });

  return { patchPath, snapshotPath };
}

/**
 * 主入口：扫描并自愈所有悬空合同与孤儿 Worktree。
 * 幂等：已处于非中间态的合同不会被再次修改。
 */
export async function recoverDaemonState(options: {
  repoRoot: string;
  stagentDir?: string;
  /** 锁文件清理的最小年龄阈值（测试可传 0 立即清理） */
  gitLockMinAgeMs?: number;
}): Promise<RecoveryReport> {
  const repoRoot = path.resolve(options.repoRoot);
  const stagentDir = options.stagentDir ?? path.join(repoRoot, ".stagent");
  const contractsDir = path.join(stagentDir, "contracts");
  const evidenceDir = path.join(stagentDir, "evidence");

  const report: RecoveryReport = {
    scannedContracts: 0,
    scannedEvidence: listJsonFiles(evidenceDir).length,
    records: [],
    orphanWorktrees: [],
    retainedWorktrees: [],
    pruned: false,
    errors: [],
    cleanedLocks: [],
    retainedLocks: [],
  };

  // 第 0 步：清掉崩溃残留的 git 锁。必须先做——否则后续所有 git 写操作
  // 都会被 index.lock 挡在门外，整个自愈流程自己就先瘫痪。
  try {
    const lockCleanup: GitLockCleanupResult = cleanupStaleGitLocks(repoRoot, {
      ...(options.gitLockMinAgeMs === undefined
        ? {}
        : { minAgeMs: options.gitLockMinAgeMs }),
    });
    report.cleanedLocks = lockCleanup.removed;
    report.retainedLocks = lockCleanup.skipped;
  } catch (err) {
    report.errors.push(`git lock cleanup failed: ${(err as Error).message}`);
  }

  let worktrees: WorktreeListEntry[] = [];
  try {
    worktrees = await listWorktrees(repoRoot);
  } catch (err) {
    report.errors.push(`listWorktrees failed: ${(err as Error).message}`);
  }
  const registered = new Set(
    worktrees.map((w) => {
      try {
        return fs.realpathSync(w.worktree);
      } catch {
        return w.worktree;
      }
    }),
  );

  let contractsDirReadFailed = false;
  let contractFiles: string[] = [];
  try {
    if (fs.existsSync(contractsDir)) {
      contractFiles = fs
        .readdirSync(contractsDir)
        .filter((f) => f.endsWith(".json"))
        .map((f) => path.join(contractsDir, f));
    }
  } catch (err) {
    contractsDirReadFailed = true;
    report.errors.push(
      `read contracts directory '${contractsDir}' failed: ${(err as Error).message}`,
    );
  }

  const knownContractIds = new Set<string>();
  const corruptedContractStems = new Set<string>();
  const nonceStore = new WitnessNonceStore({
    repoRoot,
    storageDir: path.join(stagentDir, "security", "nonces"),
  });
  const squashMsg = await readGitSquashMsg(repoRoot);

  for (const file of contractFiles) {
    report.scannedContracts += 1;
    const stem = path.basename(file, ".json");
    let contract: RawContract;
    try {
      contract = JSON.parse(fs.readFileSync(file, "utf-8")) as RawContract;
    } catch (err) {
      corruptedContractStems.add(stem);
      report.errors.push(
        `invalid contract json '${file}': ${(err as Error).message}`,
      );
      continue;
    }

    const contractId = contract.contract_id;
    const state = contract.lifecycle_state as IntermediateState | undefined;
    if (!contractId || typeof contractId !== "string" || !contractId.trim()) {
      corruptedContractStems.add(stem);
      report.errors.push(`contract file missing contract_id: '${file}'`);
      continue;
    }
    knownContractIds.add(contractId);
    knownContractIds.add(stem);

    if (state === "AUDITED") {
      const reservedNonces = nonceStore.listReservedForContract(contractId);
      const squashMatchesContract = Boolean(
        squashMsg &&
        (squashMsg.content.includes(`task-${contractId}`) ||
          squashMsg.content.includes(`task/${contractId}`) ||
          squashMsg.content.includes(contractId)),
      );
      const evidenceIds = collectEvidenceIdsForContract(
        evidenceDir,
        contractId,
      );
      const baseBranch = contract.authorization?.git?.base_branch;
      let landedCommitSha: string | null = null;
      if (
        reservedNonces.length > 0 ||
        squashMatchesContract ||
        evidenceIds.length > 0
      ) {
        try {
          landedCommitSha = await findLandedCommitForContract(
            repoRoot,
            baseBranch,
            contractId,
            evidenceIds,
          );
        } catch (err) {
          report.errors.push(
            `Git history lookup for '${contractId}' failed; leaving AUDITED state and Nonce untouched: ${(err as Error).message}`,
          );
          report.records.push({
            contractId,
            from: "AUDITED",
            to: "AUDITED",
            outcome: "SKIPPED",
            reasonCode: "MERGE_COMMIT_ALREADY_LANDED",
            worktreeExisted: false,
          });
          continue;
        }
      }

      const worktreePath = path.join(
        stagentDir,
        "worktrees",
        `task-${contractId}`,
      );
      const realWorktreePath = fs.existsSync(worktreePath)
        ? fs.realpathSync(worktreePath)
        : worktreePath;
      const worktreeExisted =
        fs.existsSync(worktreePath) &&
        (registered.size === 0 || registered.has(realWorktreePath));

      if (landedCommitSha) {
        try {
          recoverPendingSchemeItemsSidecar(repoRoot, contractId);
        } catch (err) {
          report.errors.push(
            `recover Scheme-Items sidecar for '${contractId}' failed: ${(err as Error).message}`,
          );
          report.records.push({
            contractId,
            from: "AUDITED",
            to: "AUDITED",
            outcome: "SKIPPED",
            reasonCode: "MERGE_COMMIT_ALREADY_LANDED",
            worktreeExisted,
            commitSha: landedCommitSha,
          });
          continue;
        }
        let nonceCommitFailed = false;
        for (const binding of reservedNonces) {
          try {
            nonceStore.commitNonce({
              nonce: binding.nonce,
              reservation_id: binding.reservation_id,
            });
          } catch (err) {
            nonceCommitFailed = true;
            report.errors.push(
              `commit reserved nonce for '${contractId}' failed: ${(err as Error).message}`,
            );
          }
        }
        // Do not publish MERGED while a reserved Nonce is still uncommitted.
        // Leave the contract AUDITED so the next recovery pass can retry.
        if (nonceCommitFailed) {
          report.records.push({
            contractId,
            from: "AUDITED",
            to: "AUDITED",
            outcome: "SKIPPED",
            reasonCode: "MERGE_COMMIT_ALREADY_LANDED",
            worktreeExisted,
            commitSha: landedCommitSha,
          });
          continue;
        }
        contract.lifecycle_state = "MERGED";
        writeStateFile(file, contract);
        report.records.push({
          contractId,
          from: "AUDITED",
          to: "MERGED",
          outcome: "RECONCILED_MERGED",
          reasonCode: "MERGE_COMMIT_ALREADY_LANDED",
          worktreeExisted,
          commitSha: landedCommitSha,
        });
        continue;
      }

      if (reservedNonces.length > 0 || squashMatchesContract) {
        // A successful history lookup proved no commit landed; discard only
        // this contract's pre-commit sidecar journal.
        const pendingSidecar = path.join(
          repoRoot,
          ".stagent",
          "recovery",
          "scheme-items-pending",
          `${contractId}.json`,
        );
        try {
          if (fs.existsSync(pendingSidecar)) fs.unlinkSync(pendingSidecar);
        } catch (err) {
          report.errors.push(
            `remove uncommitted Scheme-Items journal for '${contractId}' failed: ${(err as Error).message}`,
          );
        }
        if (squashMatchesContract && squashMsg) {
          // Only clear main repo merge state when SQUASH_MSG explicitly identifies this contract
          await execGit(["reset", "--merge"], repoRoot);
          try {
            if (fs.existsSync(squashMsg.path)) {
              fs.unlinkSync(squashMsg.path);
            }
          } catch {
            // ignore
          }
        }
        for (const binding of reservedNonces) {
          try {
            nonceStore.releaseNonce({
              nonce: binding.nonce,
              reservation_id: binding.reservation_id,
            });
          } catch (err) {
            report.errors.push(
              `release reserved nonce for '${contractId}' failed: ${(err as Error).message}`,
            );
          }
        }
        report.records.push({
          contractId,
          from: "AUDITED",
          to: "AUDITED",
          outcome: "MERGE_INTERRUPTED_RELEASED",
          reasonCode: "MERGE_INTERRUPTED",
          worktreeExisted,
        });
      }
      continue;
    }

    if (!state || !INTERMEDIATE.includes(state)) continue;

    const worktreePath = path.join(
      stagentDir,
      "worktrees",
      `task-${contractId}`,
    );
    const realWorktreePath = fs.existsSync(worktreePath)
      ? fs.realpathSync(worktreePath)
      : worktreePath;
    const worktreeExisted =
      fs.existsSync(worktreePath) &&
      (registered.size === 0 || registered.has(realWorktreePath));

    if (state === "PREPARING") {
      // 半成品清理：删除可能残留的 Worktree，回退等待重新审批
      if (fs.existsSync(worktreePath)) {
        try {
          await removeTaskWorktree({
            repoRoot,
            contractId,
            force: true,
            deleteBranch: false,
          });
        } catch (err) {
          report.errors.push(
            `cleanup PREPARING worktree '${contractId}' failed: ${(err as Error).message}`,
          );
        }
      }
      contract.lifecycle_state = "PENDING_APPROVAL";
      contract.approval = { status: "PENDING_REVIEW" };
      writeStateFile(file, contract);

      report.records.push({
        contractId,
        from: state,
        to: "PENDING_APPROVAL",
        outcome: "REVERTED_TO_PENDING_APPROVAL",
        reasonCode: "PREPARATION_INTERRUPTED",
        worktreeExisted,
      });
      continue;
    }

    // EXECUTING / VERIFYING
    // 物理目录存在但 git 元数据已被破坏（.git/worktrees/<name> 被删 / index 损坏）
    // 与「目录消失」等价：都只能判定 WORKTREE_LOST，不能假装可续跑。
    const head = worktreeExisted
      ? await execGit(["rev-parse", "HEAD"], worktreePath)
      : null;
    const worktreeHealthy = worktreeExisted && head?.exitCode === 0;

    if (!worktreeHealthy) {
      contract.lifecycle_state = "ABORTED";
      writeStateFile(file, contract);

      const evidencePath = path.join(
        evidenceDir,
        `${contractId}-recovery-${Date.now()}.json`,
      );
      writeStateFile(evidencePath, {
        contract_id: contractId,
        generated_at: new Date().toISOString(),
        verdict: {
          status: "BLOCKED",
          can_merge: false,
          summary: "Worktree lost during recovery",
          reason_code: "WORKTREE_LOST",
        },
        worktree_snapshot: null,
      });

      report.records.push({
        contractId,
        from: state,
        to: "ABORTED",
        outcome: "ABORTED",
        reasonCode: "WORKTREE_LOST",
        worktreeExisted,
        evidencePath,
      });
      continue;
    }

    // Worktree 物理存在：留存 patch 与快照，流转 PENDING_RESUME
    try {
      const snapshot = await captureWorktreeSnapshot(
        worktreePath,
        contractId,
        evidenceDir,
      );
      contract.lifecycle_state = "PENDING_RESUME";
      writeStateFile(file, contract);

      report.records.push({
        contractId,
        from: state,
        to: "PENDING_RESUME",
        outcome: "RESUMED",
        worktreeExisted: true,
        patchPath: snapshot.patchPath,
        evidencePath: snapshot.snapshotPath,
      });
    } catch (err) {
      report.errors.push(
        `resume capture '${contractId}' failed: ${(err as Error).message}`,
      );
    }
  }

  // 孤儿 Worktree：物理存在但无对应合同
  if (contractsDirReadFailed) {
    report.errors.push(
      "skipping orphan worktree cleanup because contracts directory could not be read",
    );
  } else {
    const worktreesRoot = path.join(stagentDir, "worktrees");
    if (fs.existsSync(worktreesRoot)) {
      for (const entry of fs.readdirSync(worktreesRoot)) {
        if (!entry.startsWith("task-")) continue;
        const contractId = entry.slice("task-".length);
        const worktreePath = path.join(worktreesRoot, entry);

        // 1. 对应已知合法合同：不属于孤儿
        if (knownContractIds.has(contractId)) continue;

        // 2. 对应损坏或缺失 contract_id 的合同：保留工作树以保护现场，绝不误删
        if (corruptedContractStems.has(contractId)) {
          report.retainedWorktrees?.push(worktreePath);
          report.errors.push(
            `retaining worktree '${worktreePath}' because associated contract file '${contractId}.json' is corrupted or missing contract_id`,
          );
          continue;
        }

        // 3. 既无有效合同也无损坏合同：真正孤儿 Worktree，按原规则清理
        report.orphanWorktrees.push(worktreePath);
        try {
          await removeTaskWorktree({
            repoRoot,
            contractId,
            force: true,
            deleteBranch: true,
          });
        } catch (err) {
          report.errors.push(
            `orphan cleanup '${contractId}' failed: ${(err as Error).message}`,
          );
        }
      }
    }
  }

  try {
    await pruneWorktrees(repoRoot);
    report.pruned = true;
  } catch (err) {
    report.errors.push(`prune failed: ${(err as Error).message}`);
  }

  return report;
}
