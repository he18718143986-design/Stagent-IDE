import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GIT_TMPFS_SKIP_LOG_KIND,
  GIT_TMPFS_SKIP_REASON_GIT_FILE,
  emitGitTmpfsSkipLog,
  resolveScopedMounts,
  sandboxWitness,
  setGitTmpfsSkipLogSink,
  type GitTmpfsSkipLogDetail,
} from "../../daemon/worker/sandbox/container-host";
import { sandboxWitnessSchema } from "../../src/lib/evidence.schema";
import { safeRmSync } from "../helpers/tmp";

describe("P1.40 linked-worktree Git tmpfs downgrade regression", () => {
  let tmpDir: string;
  const captured: GitTmpfsSkipLogDetail[] = [];

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "p140-git-tmpfs-"));
    captured.length = 0;
    setGitTmpfsSkipLogSink((detail) => captured.push(detail));
  });

  afterEach(() => {
    setGitTmpfsSkipLogSink(undefined);
    if (tmpDir && fs.existsSync(tmpDir)) safeRmSync(tmpDir);
  });

  function makeLinkedWorktree() {
    const repoRoot = path.join(tmpDir, "repo");
    const common = path.join(repoRoot, ".git");
    const gitDir = path.join(common, "worktrees", "task-p140");
    const worktreeRoot = path.join(
      repoRoot,
      ".stagent",
      "worktrees",
      "task-p140",
    );
    fs.mkdirSync(path.join(common, "objects"), { recursive: true });
    fs.mkdirSync(path.join(common, "refs"), { recursive: true });
    fs.mkdirSync(gitDir, { recursive: true });
    fs.mkdirSync(worktreeRoot, { recursive: true });
    fs.writeFileSync(path.join(common, "HEAD"), "ref: refs/heads/main\n");
    fs.writeFileSync(
      path.join(common, "config"),
      "[core]\nrepositoryformatversion = 0\n",
    );
    fs.writeFileSync(path.join(gitDir, "commondir"), "../..\n");
    fs.writeFileSync(
      path.join(gitDir, "gitdir"),
      path.join(worktreeRoot, ".git") + "\n",
    );
    fs.writeFileSync(
      path.join(worktreeRoot, ".git"),
      "gitdir: " + gitDir + "\n",
    );
    return { worktreeRoot, common };
  }

  it("linked worktree is masked without emitting downgrade telemetry", () => {
    const fixture = makeLinkedWorktree();
    const spec = resolveScopedMounts(fixture.worktreeRoot, []);
    expect(spec.gitTmpfsSkippedDueToGitFile).toBe(false);
    expect(spec.gitTmpfsSkipReason).toBeUndefined();
    expect(spec.entries).toContainEqual({
      type: "bind",
      source: "/dev/null",
      target: "/work/.git",
      readonly: true,
    });
    expect(captured).toHaveLength(0);
  });

  it("readonly_enforced also masks linked worktree metadata without downgrade", () => {
    const fixture = makeLinkedWorktree();
    const spec = resolveScopedMounts(fixture.worktreeRoot, [], {
      mode: "readonly_enforced",
    });
    expect(spec.gitTmpfsSkippedDueToGitFile).toBe(false);
    expect(spec.gitTmpfsSkipReason).toBeUndefined();
    expect(spec.entries).toContainEqual({
      type: "bind",
      source: "/dev/null",
      target: "/work/.git",
      readonly: true,
    });
    expect(captured).toHaveLength(0);
  });

  it("legacy downgrade logger remains truthful and backward compatible", () => {
    setGitTmpfsSkipLogSink(undefined);
    const spy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      emitGitTmpfsSkipLog({
        gitTmpfsSkippedDueToGitFile: true,
        gitTmpfsSkipReason: GIT_TMPFS_SKIP_REASON_GIT_FILE,
        worktreeRoot: "/tmp/wt",
        containerWorkRoot: "/work",
      });
      expect(spy).toHaveBeenCalledTimes(1);
      const parsed = JSON.parse(String(spy.mock.calls[0]![0])) as {
        kind: string;
        detail: GitTmpfsSkipLogDetail;
      };
      expect(parsed.kind).toBe(GIT_TMPFS_SKIP_LOG_KIND);
      expect(parsed.detail.gitTmpfsSkippedDueToGitFile).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it("sandboxWitness preserves legacy downgrade fields when a legacy host reports them", () => {
    const host = {
      kind: "docker/test",
      isAvailable: () => true,
      run: async () => {
        throw new Error("unused");
      },
    };
    const witness = sandboxWitness(
      host,
      { worktreeRoot: "/tmp/wt", argv: ["true"], mountMode: "scoped" },
      {
        exitCode: 0,
        stdout: "",
        stderr: "",
        via: "exit",
        durationMs: 12,
        mountMode: "scoped",
        mountCount: 2,
        gitTmpfsSkippedDueToGitFile: true,
        gitTmpfsSkipReason: GIT_TMPFS_SKIP_REASON_GIT_FILE,
      },
    );
    expect(witness.gitTmpfsSkippedDueToGitFile).toBe(true);
    expect(witness.gitTmpfsSkipReason).toBe(GIT_TMPFS_SKIP_REASON_GIT_FILE);
  });

  it("evidence schema remains backward compatible with old downgrade witness fields", () => {
    const parsed = sandboxWitnessSchema.parse({
      host_kind: "docker/29.10.2",
      via: "exit",
      exit_code: 0,
      duration_ms: 10,
      worktree_root: "/repo/.stagent/worktrees/task-x",
      gitTmpfsSkippedDueToGitFile: true,
      gitTmpfsSkipReason: GIT_TMPFS_SKIP_REASON_GIT_FILE,
    });
    expect(parsed.gitTmpfsSkippedDueToGitFile).toBe(true);
    expect(parsed.gitTmpfsSkipReason).toBe(GIT_TMPFS_SKIP_REASON_GIT_FILE);
  });
});
