import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { safeRmSync } from "../helpers/tmp";
import { git } from "../helpers/git";
import { useIsolatedEvidenceSignerKeys } from "../helpers/isolated-signer";
import {
  createMockContainerHost,
  runMockSandboxWorker,
} from "../helpers/a2-mock-execution";
import {
  WitnessNonceStore,
  WitnessNonceError,
  getDefaultWitnessNonceStore,
} from "../../daemon/pipeline/sandbox-witness-nonce";
import {
  E_MERGE_TREE_MISMATCH,
  findMergedCommitByEvidenceId,
  squashMerge,
  writeSchemeItemIdsSidecar,
} from "../../daemon/pipeline/merger";
import {
  ensureDefaultKeyPair,
  resetDefaultKeyPairCache,
} from "../../daemon/pipeline/evidence-signer";
import { ContractStore } from "../../daemon/pipeline/contract-store";
import { ContractOrchestrator } from "../../daemon/pipeline/orchestrator";
import * as worktreeManager from "../../daemon/git/worktree-manager";
import {
  createContractDraft,
  softwareContractSchema,
} from "../../src/lib/contract.schema";
import { recoverDaemonState } from "../../daemon/recovery/crash-recovery";
import { createTaskWorktree } from "../../daemon/git/worktree-manager";
import { createDaemon } from "../../daemon/server";

const execFileAsync = promisify(execFile);

describe("W4 merge integrity, two-phase nonce, recovery, and strict blocked preview", () => {
  let repo: string;
  let stagentDir: string;

  beforeEach(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), "stagent-w4-"));
    stagentDir = path.join(repo, ".stagent");
    git(repo, ["init", "-q", "-b", "main"]);
    git(repo, ["config", "user.email", "t@example.com"]);
    git(repo, ["config", "user.name", "T"]);
    fs.writeFileSync(path.join(repo, "README.md"), "# base\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "init"]);
  });

  afterEach(() => {
    safeRmSync(repo);
  });

  it("two-phase Nonce: reserve/release allows retry, reserve/commit blocks replay, and reserved survives pruning", () => {
    const storageDir = path.join(stagentDir, "security", "nonces");
    const store = new WitnessNonceStore({ repoRoot: repo, storageDir });
    const wt = path.join(stagentDir, "worktrees", "task-c-w4-nonce");
    const issued = store.generateNonce({
      contract_id: "c-w4-nonce",
      contract_revision: 1,
      session_id: "sess-1",
      worktree_root: wt,
    });

    const reserved = store.reserveNonce({
      nonce: issued.nonce,
      contract_id: "c-w4-nonce",
      contract_revision: 1,
      session_id: "sess-1",
      worktree_root: wt,
    });
    expect(reserved.reserved).toBe(true);
    expect(reserved.reservation_id).toBeTruthy();

    // Concurrent reserve or direct consume rejected while reserved
    expect(() =>
      store.reserveNonce({
        nonce: issued.nonce,
        contract_id: "c-w4-nonce",
        contract_revision: 1,
        session_id: "sess-1",
        worktree_root: wt,
      }),
    ).toThrow(WitnessNonceError);
    expect(() =>
      store.verifyAndConsume({
        nonce: issued.nonce,
        contract_id: "c-w4-nonce",
        contract_revision: 1,
        session_id: "sess-1",
        worktree_root: wt,
      }),
    ).toThrow(WitnessNonceError);

    // TTL pruning must not delete reserved nonces
    const pruned = store.pruneExpiredNonces({
      now: Date.now() + 30 * 24 * 60 * 60 * 1000,
    });
    expect(pruned.prunedCount).toBe(0);

    // Release on aborted/conflicted merge makes nonce usable again
    store.releaseNonce({
      nonce: issued.nonce,
      reservation_id: reserved.reservation_id,
    });
    expect(store.peek(issued.nonce)?.reserved).toBeUndefined();

    // Re-reserve and commit permanently blocks replay across reload
    const reserved2 = store.reserveNonce({
      nonce: issued.nonce,
      contract_id: "c-w4-nonce",
      contract_revision: 1,
      session_id: "sess-1",
      worktree_root: wt,
    });
    store.commitNonce({
      nonce: issued.nonce,
      reservation_id: reserved2.reservation_id,
    });

    const reloaded = new WitnessNonceStore({ repoRoot: repo, storageDir });
    expect(reloaded.peek(issued.nonce)?.consumed).toBe(true);
    expect(() =>
      reloaded.reserveNonce({
        nonce: issued.nonce,
        contract_id: "c-w4-nonce",
        contract_revision: 1,
        session_id: "sess-1",
        worktree_root: wt,
      }),
    ).toThrow(WitnessNonceError);
  });

  it("writeSchemeItemIdsSidecar writes under .stagent/records without touching Git tree", () => {
    const ids = Array.from({ length: 40 }, (_, i) => `scheme-item-${i}`);
    const rel = writeSchemeItemIdsSidecar(repo, "c-w4-sidecar", ids);
    expect(rel).toBe(".stagent/records/c-w4-sidecar/scheme-items.json");

    const saved = JSON.parse(fs.readFileSync(path.join(repo, rel), "utf8")) as {
      contract_id: string;
      scheme_item_ids: string[];
    };
    expect(saved.contract_id).toBe("c-w4-sidecar");
    expect(saved.scheme_item_ids).toEqual(ids);
    expect(fs.existsSync(path.join(repo, "docs/system/changelog.md"))).toBe(
      false,
    );
  });

  it("findMergedCommitByEvidenceId finds non-HEAD evidence commits in branch history", async () => {
    fs.writeFileSync(path.join(repo, "feat.ts"), "export const x = 1;\n");
    git(repo, ["add", "feat.ts"]);
    git(repo, [
      "commit",
      "-q",
      "-m",
      "feat: merged\n\nStagent-Evidence-ID: evi_older_001",
    ]);
    const olderSha = git(repo, ["rev-parse", "HEAD"]).trim();

    // Add a newer unrelated commit so HEAD no longer contains the trailer
    fs.writeFileSync(path.join(repo, "later.ts"), "export const y = 2;\n");
    git(repo, ["add", "later.ts"]);
    git(repo, ["commit", "-q", "-m", "chore: unrelated follow-up"]);

    const found = await findMergedCommitByEvidenceId(
      repo,
      "evi_older_001",
      "main",
    );
    expect(found).toBe(olderSha);
    expect(
      await findMergedCommitByEvidenceId(repo, "evi_missing_999", "main"),
    ).toBeNull();
  });

  it("crash-recovery releases stale reserved Nonce for interrupted AUDITED merge without deleting worktree", async () => {
    const id = "c-w4-interrupted";
    fs.mkdirSync(path.join(stagentDir, "contracts"), { recursive: true });
    fs.writeFileSync(
      path.join(stagentDir, "contracts", `${id}.json`),
      JSON.stringify({
        contract_id: id,
        schema_version: "1.1.3",
        lifecycle_state: "AUDITED",
        approval: { status: "APPROVED" },
        authorization: {
          git: { base_branch: "main", task_branch: `task/${id}` },
        },
      }),
    );
    const info = await createTaskWorktree({ repoRoot: repo, contractId: id });
    const nonceStore = new WitnessNonceStore({
      repoRoot: repo,
      storageDir: path.join(stagentDir, "security", "nonces"),
    });
    const issued = nonceStore.generateNonce({
      contract_id: id,
      contract_revision: 1,
      session_id: "sess-rec",
      worktree_root: info.worktreePath,
    });
    nonceStore.reserveNonce({
      nonce: issued.nonce,
      contract_id: id,
      contract_revision: 1,
      session_id: "sess-rec",
      worktree_root: info.worktreePath,
    });
    const squashMsgPath = path.join(repo, ".git", "SQUASH_MSG");
    fs.writeFileSync(squashMsgPath, `Squashed commit of task/${id}\n`, "utf8");

    const report = await recoverDaemonState({ repoRoot: repo });
    const rec = report.records.find((r) => r.contractId === id);
    expect(rec?.outcome).toBe("MERGE_INTERRUPTED_RELEASED");
    expect(rec?.reasonCode).toBe("MERGE_INTERRUPTED");
    expect(rec?.to).toBe("AUDITED");
    expect(fs.existsSync(info.worktreePath)).toBe(true);
    expect(fs.existsSync(squashMsgPath)).toBe(false);

    const reloaded = new WitnessNonceStore({
      repoRoot: repo,
      storageDir: path.join(stagentDir, "security", "nonces"),
    });
    expect(reloaded.peek(issued.nonce)?.reserved).toBeUndefined();
    expect(reloaded.peek(issued.nonce)?.consumed).toBe(false);

    const second = await recoverDaemonState({ repoRoot: repo });
    expect(second.records).toHaveLength(0);
  });

  it("crash-recovery reconciles AUDITED contract to MERGED and commits reserved Nonce when commit already landed", async () => {
    const id = "c-w4-landed";
    const eviId = "evi_w4_landed_1";
    fs.mkdirSync(path.join(stagentDir, "contracts"), { recursive: true });
    fs.mkdirSync(path.join(stagentDir, "evidence"), { recursive: true });
    fs.writeFileSync(
      path.join(stagentDir, "contracts", `${id}.json`),
      JSON.stringify({
        contract_id: id,
        schema_version: "1.1.3",
        lifecycle_state: "AUDITED",
        approval: { status: "APPROVED" },
        authorization: {
          git: { base_branch: "main", task_branch: `task/${id}` },
        },
      }),
    );
    fs.writeFileSync(
      path.join(stagentDir, "evidence", `${id}-${eviId}.json`),
      JSON.stringify({ evidence_id: eviId, contract_id: id }),
    );
    const info = await createTaskWorktree({ repoRoot: repo, contractId: id });
    const nonceStore = new WitnessNonceStore({
      repoRoot: repo,
      storageDir: path.join(stagentDir, "security", "nonces"),
    });
    const issued = nonceStore.generateNonce({
      contract_id: id,
      contract_revision: 1,
      session_id: "sess-landed",
      worktree_root: info.worktreePath,
    });
    nonceStore.reserveNonce({
      nonce: issued.nonce,
      contract_id: id,
      contract_revision: 1,
      session_id: "sess-landed",
      worktree_root: info.worktreePath,
    });

    fs.writeFileSync(path.join(repo, "landed.ts"), "export const ok = true;\n");
    git(repo, ["add", "landed.ts"]);
    git(repo, [
      "commit",
      "-q",
      "-m",
      `feat: landed\n\nStagent-Contract-ID: ${id}\nStagent-Evidence-ID: ${eviId}`,
    ]);
    const landedSha = git(repo, ["rev-parse", "HEAD"]).trim();

    const report = await recoverDaemonState({ repoRoot: repo });
    const rec = report.records.find((r) => r.contractId === id);
    expect(rec?.outcome).toBe("RECONCILED_MERGED");
    expect(rec?.reasonCode).toBe("MERGE_COMMIT_ALREADY_LANDED");
    expect(rec?.to).toBe("MERGED");
    expect(rec?.commitSha).toBe(landedSha);

    const updatedContract = JSON.parse(
      fs.readFileSync(path.join(stagentDir, "contracts", `${id}.json`), "utf8"),
    ) as { lifecycle_state: string };
    expect(updatedContract.lifecycle_state).toBe("MERGED");

    const reloaded = new WitnessNonceStore({
      repoRoot: repo,
      storageDir: path.join(stagentDir, "security", "nonces"),
    });
    expect(reloaded.peek(issued.nonce)?.consumed).toBe(true);

    const second = await recoverDaemonState({ repoRoot: repo });
    expect(second.records).toHaveLength(0);
  });

  it("startRealPlaytest strictly blocks stub and missing-worktree requests with E_PREVIEW_CONTAINER_BLOCKED", async () => {
    const daemon = createDaemon({
      repoRoot: repo,
      // 4881–4890 与 p1-10-persistence-production-wiring 重叠（test-port-map），改到空闲段
      startPort: 4800,
      endPort: 4809,
    });
    const stubRes = await daemon.startRealPlaytest({
      contractId: "c-w4-stub",
      stub: true,
    });
    expect(stubRes.status).toBe("ERROR");
    expect(stubRes.url).toBe("");
    expect(stubRes.message).toContain("E_PREVIEW_CONTAINER_BLOCKED");

    const noWtRes = await daemon.startRealPlaytest({
      contractId: "c-w4-no-wt",
    });
    expect(noWtRes.status).toBe("ERROR");
    expect(noWtRes.url).toBe("");
    expect(noWtRes.message).toContain("E_PREVIEW_CONTAINER_BLOCKED");
  });

  it("ensureDefaultKeyPair concurrent initialization never clobbers keys and cleans up lock file", async () => {
    const keyDir = fs.mkdtempSync(path.join(os.tmpdir(), "stagent-race-keys-"));
    const privPath = path.join(keyDir, "evidence-ed25519.pem");
    const pubPath = path.join(keyDir, "evidence-ed25519.pub.pem");
    const lockPath = path.join(keyDir, ".evidence-ed25519.init.lock");
    // Windows 上 node_modules/.bin/tsx 是 .cmd 垫片，execFile 直接 spawn 会 ENOENT；
    // 改为用当前 node 运行 tsx 的 CLI 入口，三平台一致。
    const tsxCli = path.resolve("node_modules/tsx/dist/cli.mjs");
    const script =
      "import { ensureDefaultKeyPair } from './daemon/pipeline/evidence-signer.ts';" +
      "const pair = ensureDefaultKeyPair();" +
      "console.log(JSON.stringify({ pub: pair.publicKeyPem.trim() }));";
    const env = {
      ...process.env,
      STAGENT_EVIDENCE_PRIVATE_KEY_PATH: privPath,
      STAGENT_EVIDENCE_PUBLIC_KEY_PATH: pubPath,
    };

    try {
      const results = await Promise.all(
        Array.from({ length: 4 }, () =>
          execFileAsync(process.execPath, [tsxCli, "-e", script], {
            cwd: process.cwd(),
            env,
          }),
        ),
      );
      const diskPub = fs.readFileSync(pubPath, "utf8").trim();
      for (const res of results) {
        const parsed = JSON.parse(res.stdout.trim()) as { pub: string };
        expect(parsed.pub).toBe(diskPub);
      }
      expect(fs.existsSync(lockPath)).toBe(false);
    } finally {
      safeRmSync(keyDir);
    }
  });

  it("ensureDefaultKeyPair caches keypairs by resolved (privPath, pubPath) without cross-talk", () => {
    const prevPriv = process.env["STAGENT_EVIDENCE_PRIVATE_KEY_PATH"];
    const prevPub = process.env["STAGENT_EVIDENCE_PUBLIC_KEY_PATH"];
    const dirA = fs.mkdtempSync(path.join(os.tmpdir(), "stagent-key-a-"));
    const dirB = fs.mkdtempSync(path.join(os.tmpdir(), "stagent-key-b-"));
    try {
      resetDefaultKeyPairCache();
      process.env["STAGENT_EVIDENCE_PRIVATE_KEY_PATH"] = path.join(
        dirA,
        "evidence-ed25519.pem",
      );
      process.env["STAGENT_EVIDENCE_PUBLIC_KEY_PATH"] = path.join(
        dirA,
        "evidence-ed25519.pub.pem",
      );
      const pairA = ensureDefaultKeyPair();

      // Switch paths without resetting cache
      process.env["STAGENT_EVIDENCE_PRIVATE_KEY_PATH"] = path.join(
        dirB,
        "evidence-ed25519.pem",
      );
      process.env["STAGENT_EVIDENCE_PUBLIC_KEY_PATH"] = path.join(
        dirB,
        "evidence-ed25519.pub.pem",
      );
      const pairB = ensureDefaultKeyPair();

      expect(pairA.publicKeyPem).not.toBe(pairB.publicKeyPem);
      expect(
        fs.readFileSync(path.join(dirA, "evidence-ed25519.pub.pem"), "utf8"),
      ).toBe(pairA.publicKeyPem);
      expect(
        fs.readFileSync(path.join(dirB, "evidence-ed25519.pub.pem"), "utf8"),
      ).toBe(pairB.publicKeyPem);
    } finally {
      if (prevPriv === undefined) {
        delete process.env["STAGENT_EVIDENCE_PRIVATE_KEY_PATH"];
      } else {
        process.env["STAGENT_EVIDENCE_PRIVATE_KEY_PATH"] = prevPriv;
      }
      if (prevPub === undefined) {
        delete process.env["STAGENT_EVIDENCE_PUBLIC_KEY_PATH"];
      } else {
        process.env["STAGENT_EVIDENCE_PUBLIC_KEY_PATH"] = prevPub;
      }
      resetDefaultKeyPairCache();
      safeRmSync(dirA);
      safeRmSync(dirB);
    }
  });

  it("squashMerge throws E_MERGE_TREE_MISMATCH, cleans staging, and releases reserved Nonce when staged tree diverges", async () => {
    const signerKeys = useIsolatedEvidenceSignerKeys("stagent-w4-tree-keys-");
    const realExecGit = worktreeManager.execGit;
    let spy: ReturnType<typeof vi.spyOn> | null = null;
    try {
      fs.mkdirSync(path.join(repo, "src"), { recursive: true });
      fs.writeFileSync(path.join(repo, "src", "a.ts"), "export const a = 1;\n");
      git(repo, ["add", "."]);
      git(repo, ["commit", "-q", "-m", "add src/a.ts"]);

      const store = new ContractStore(repo);
      const containerHost = createMockContainerHost();
      const orchestrator = new ContractOrchestrator({
        repoRoot: repo,
        containerHost,
        verificationContainerHost: containerHost,
      });

      const draft = createContractDraft({
        title: "tree mismatch guard",
        description: "verify staged tree SHA matches candidate tree",
        acceptanceCriteria: ["pass"],
        writablePaths: ["src/**"],
        workerSpec: { control_mode: "SANDBOX_ENFORCED" },
        commands: [
          {
            alias: "verify",
            executable: "node",
            args: ["-e", "process.exit(0)"],
            expected_exit_code: 0,
            timeout_seconds: 30,
          },
        ],
      });
      const contract = softwareContractSchema.parse({
        ...draft,
        creation_mode: "SEALED_SPEC",
        lifecycle_state: "PENDING_APPROVAL",
        approval: { status: "PENDING_REVIEW" },
      });
      store.save(contract);
      await orchestrator.approve(contract.contract_id, "tina");
      await runMockSandboxWorker(
        orchestrator,
        contract.contract_id,
        containerHost,
      );
      const wt = path.join(
        stagentDir,
        "worktrees",
        `task-${contract.contract_id}`,
      );
      fs.writeFileSync(path.join(wt, "src", "b.ts"), "export const b = 2;\n");

      const outcome = await orchestrator.execute(contract.contract_id);
      expect(outcome.contract.lifecycle_state).toBe("AUDITED");
      const headBefore = git(repo, ["rev-parse", "HEAD"]).trim();

      spy = vi
        .spyOn(worktreeManager, "execGit")
        .mockImplementation(async (args, cwd) => {
          if (args[0] === "write-tree") {
            return {
              exitCode: 0,
              stdout: "0".repeat(40) + "\n",
              stderr: "",
            };
          }
          return realExecGit(args, cwd);
        });

      await expect(
        squashMerge({
          repoRoot: repo,
          contractId: contract.contract_id,
          evidence: outcome.evidence,
          reviewer: "tina",
        }),
      ).rejects.toMatchObject({ code: E_MERGE_TREE_MISMATCH });

      spy.mockRestore();
      spy = null;

      expect(git(repo, ["rev-parse", "HEAD"]).trim()).toBe(headBefore);
      expect(git(repo, ["status", "--porcelain"]).trim()).toBe("");
      expect(store.get(contract.contract_id)?.lifecycle_state).toBe("AUDITED");

      const nonce = outcome.evidence.sandbox_witness?.nonce;
      expect(nonce).toBeTruthy();
      const nonceState = getDefaultWitnessNonceStore({ repoRoot: repo }).peek(
        nonce!,
      );
      expect(nonceState?.consumed).toBe(false);
      expect(nonceState?.reserved).toBeUndefined();
    } finally {
      spy?.mockRestore();
      signerKeys.cleanup();
    }
  });
});
