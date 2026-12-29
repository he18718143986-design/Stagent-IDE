import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { safeRmSync } from "../helpers/tmp";
import { git } from "../helpers/git";
import {
  WitnessNonceStore,
  WitnessNonceError,
} from "../../daemon/pipeline/sandbox-witness-nonce";
import {
  findMergedCommitByEvidenceId,
  writeSchemeItemIdsSidecar,
} from "../../daemon/pipeline/merger";
import { recoverDaemonState } from "../../daemon/recovery/crash-recovery";
import { createTaskWorktree } from "../../daemon/git/worktree-manager";
import { createDaemon } from "../../daemon/server";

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
      startPort: 4881,
      endPort: 4890,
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

  it("findMergedCommitByEvidenceId fails closed when Git history lookup fails", async () => {
    await expect(
      findMergedCommitByEvidenceId(repo, "evi_invalid_ref_001", "missing-branch"),
    ).rejects.toThrow("E_GIT_HISTORY_QUERY_FAILED");
  });

  it("crash recovery completes a durable pending Scheme-Items sidecar before MERGED", async () => {
    const id = "c-w4-sidecar-recovery";
    const eviId = "evi_w4_sidecar_recovery_1";
    const ids = ["scheme-item-a", "scheme-item-b"];
    fs.mkdirSync(path.join(stagentDir, "contracts"), { recursive: true });
    fs.mkdirSync(path.join(stagentDir, "evidence"), { recursive: true });
    fs.mkdirSync(path.join(stagentDir, "recovery", "scheme-items-pending"), { recursive: true });
    fs.writeFileSync(
      path.join(stagentDir, "contracts", `${id}.json`),
      JSON.stringify({
        contract_id: id,
        schema_version: "1.1.3",
        lifecycle_state: "AUDITED",
        approval: { status: "APPROVED" },
        authorization: { git: { base_branch: "main", task_branch: `task/${id}` } },
      }),
    );
    fs.writeFileSync(
      path.join(stagentDir, "evidence", `${id}-${eviId}.json`),
      JSON.stringify({ evidence_id: eviId, contract_id: id }),
    );
    fs.writeFileSync(
      path.join(stagentDir, "recovery", "scheme-items-pending", `${id}.json`),
      JSON.stringify({ contract_id: id, evidence_id: eviId, scheme_item_ids: ids }),
    );
    fs.writeFileSync(path.join(repo, "landed-sidecar.ts"), "export const landed = true;\\n");
    git(repo, ["add", "landed-sidecar.ts"]);
    git(repo, ["commit", "-q", "-m", `feat: landed sidecar\\n\\nStagent-Contract-ID: ${id}\\nStagent-Evidence-ID: ${eviId}`]);

    const report = await recoverDaemonState({ repoRoot: repo });
    expect(report.records.find((record) => record.contractId === id)?.to).toBe("MERGED");
    const sidecar = JSON.parse(
      fs.readFileSync(path.join(stagentDir, "records", id, "scheme-items.json"), "utf8"),
    ) as { contract_id: string; evidence_id: string; scheme_item_ids: string[] };
    expect(sidecar.contract_id).toBe(id);
    expect(sidecar.evidence_id).toBe(eviId);
    expect(sidecar.scheme_item_ids).toEqual(ids);
    expect(fs.existsSync(path.join(stagentDir, "recovery", "scheme-items-pending", `${id}.json`))).toBe(false);

    const second = await recoverDaemonState({ repoRoot: repo });
    expect(second.records).toHaveLength(0);
  });


  it("crash recovery keeps AUDITED and the reserved Nonce when Nonce commit fails", async () => {
    const id = "c-w4-nonce-commit-failure";
    const eviId = "evi_w4_nonce_commit_failure";
    fs.mkdirSync(path.join(stagentDir, "contracts"), { recursive: true });
    fs.mkdirSync(path.join(stagentDir, "evidence"), { recursive: true });
    fs.writeFileSync(path.join(stagentDir, "contracts", `${id}.json`), JSON.stringify({
      contract_id: id,
      schema_version: "1.1.3",
      lifecycle_state: "AUDITED",
      approval: { status: "APPROVED" },
      authorization: { git: { base_branch: "main", task_branch: `task/${id}` } },
    }));
    fs.writeFileSync(path.join(stagentDir, "evidence", `${id}-${eviId}.json`), JSON.stringify({
      evidence_id: eviId,
      contract_id: id,
    }));
    const info = await createTaskWorktree({ repoRoot: repo, contractId: id });
    const nonceStore = new WitnessNonceStore({
      repoRoot: repo,
      storageDir: path.join(stagentDir, "security", "nonces"),
    });
    const issued = nonceStore.generateNonce({
      contract_id: id,
      contract_revision: 1,
      session_id: "sess-nonce-failure",
      worktree_root: info.worktreePath,
    });
    const reserved = nonceStore.reserveNonce({
      nonce: issued.nonce,
      contract_id: id,
      contract_revision: 1,
      session_id: "sess-nonce-failure",
      worktree_root: info.worktreePath,
    });
    fs.writeFileSync(path.join(repo, "nonce-failure.ts"), "export const landed = true;\\n");
    git(repo, ["add", "nonce-failure.ts"]);
    git(repo, ["commit", "-q", "-m", `feat: landed\\n\\nStagent-Contract-ID: ${id}\\nStagent-Evidence-ID: ${eviId}`]);

    const commitSpy = vi.spyOn(WitnessNonceStore.prototype, "commitNonce")
      .mockImplementation(() => { throw new Error("injected Nonce commit failure"); });
    try {
      const report = await recoverDaemonState({ repoRoot: repo });
      expect(report.records.find((record) => record.contractId === id)?.outcome).toBe("SKIPPED");
      const saved = JSON.parse(fs.readFileSync(path.join(stagentDir, "contracts", `${id}.json`), "utf8")) as { lifecycle_state: string };
      expect(saved.lifecycle_state).toBe("AUDITED");
      expect(nonceStore.peek(issued.nonce)?.reserved?.reservation_id).toBe(reserved.reservation_id);
      expect(nonceStore.peek(issued.nonce)?.consumed).not.toBe(true);
    } finally {
      commitSpy.mockRestore();
    }
  });

  it("crash recovery keeps AUDITED and the reserved Nonce when pending sidecar persistence fails", async () => {
    const id = "c-w4-sidecar-write-failure";
    const eviId = "evi_w4_sidecar_write_failure";
    const pendingDir = path.join(stagentDir, "recovery", "scheme-items-pending");
    fs.mkdirSync(path.join(stagentDir, "contracts"), { recursive: true });
    fs.mkdirSync(path.join(stagentDir, "evidence"), { recursive: true });
    fs.mkdirSync(pendingDir, { recursive: true });
    fs.writeFileSync(path.join(stagentDir, "contracts", `${id}.json`), JSON.stringify({
      contract_id: id,
      schema_version: "1.1.3",
      lifecycle_state: "AUDITED",
      approval: { status: "APPROVED" },
      authorization: { git: { base_branch: "main", task_branch: `task/${id}` } },
    }));
    fs.writeFileSync(path.join(stagentDir, "evidence", `${id}-${eviId}.json`), JSON.stringify({
      evidence_id: eviId,
      contract_id: id,
    }));
    fs.writeFileSync(path.join(pendingDir, `${id}.json`), JSON.stringify({
      contract_id: id,
      evidence_id: eviId,
      scheme_item_ids: ["scheme-item-a", "scheme-item-b"],
    }));
    // A regular file at the records/<contract> path deterministically prevents
    // mkdir/write of the recovered sidecar without relying on OS permissions.
    fs.mkdirSync(path.join(stagentDir, "records"), { recursive: true });
    fs.writeFileSync(path.join(stagentDir, "records", id), "not a directory");
    const info = await createTaskWorktree({ repoRoot: repo, contractId: id });
    const nonceStore = new WitnessNonceStore({
      repoRoot: repo,
      storageDir: path.join(stagentDir, "security", "nonces"),
    });
    const issued = nonceStore.generateNonce({
      contract_id: id,
      contract_revision: 1,
      session_id: "sess-sidecar-failure",
      worktree_root: info.worktreePath,
    });
    const reserved = nonceStore.reserveNonce({
      nonce: issued.nonce,
      contract_id: id,
      contract_revision: 1,
      session_id: "sess-sidecar-failure",
      worktree_root: info.worktreePath,
    });
    fs.writeFileSync(path.join(repo, "sidecar-failure.ts"), "export const landed = true;\\n");
    git(repo, ["add", "sidecar-failure.ts"]);
    git(repo, ["commit", "-q", "-m", `feat: landed\\n\\nStagent-Contract-ID: ${id}\\nStagent-Evidence-ID: ${eviId}`]);

    const report = await recoverDaemonState({ repoRoot: repo });
    expect(report.records.find((record) => record.contractId === id)?.outcome).toBe("SKIPPED");
    const saved = JSON.parse(fs.readFileSync(path.join(stagentDir, "contracts", `${id}.json`), "utf8")) as { lifecycle_state: string };
    expect(saved.lifecycle_state).toBe("AUDITED");
    expect(fs.existsSync(path.join(pendingDir, `${id}.json`))).toBe(true);
    expect(nonceStore.peek(issued.nonce)?.reserved?.reservation_id).toBe(reserved.reservation_id);
    expect(nonceStore.peek(issued.nonce)?.consumed).not.toBe(true);
  });

});
