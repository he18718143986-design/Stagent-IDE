import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveScopedMounts } from "../../daemon/worker/sandbox/container-host";
import { DockerContainerHost } from "../../daemon/worker/cli-host/docker-container-host";
import type { DockerProbe } from "../../daemon/worker/cli-host/docker-container-host";
import { safeRmSync } from "../helpers/tmp";

const availableProbe: DockerProbe = {
  ok: true,
  server_version: "29.10.2",
  detail: "test Docker daemon running",
};

describe("P1.38 linked-worktree Git metadata tmpfs isolation", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "p138-git-tmpfs-"));
  });

  afterEach(() => {
    if (tmpDir && fs.existsSync(tmpDir)) safeRmSync(tmpDir);
  });

  function makeCommonGitDir(repoRoot: string, worktreeName = "task-test") {
    const common = path.join(repoRoot, ".git");
    const gitDir = path.join(common, "worktrees", worktreeName);
    fs.mkdirSync(path.join(common, "objects"), { recursive: true });
    fs.mkdirSync(path.join(common, "refs"), { recursive: true });
    fs.mkdirSync(gitDir, { recursive: true });
    fs.writeFileSync(path.join(common, "HEAD"), "ref: refs/heads/main\n");
    fs.writeFileSync(
      path.join(common, "config"),
      "[core]\n\trepositoryformatversion = 0\n",
    );
    fs.writeFileSync(path.join(gitDir, "commondir"), "../..\n");
    fs.writeFileSync(
      path.join(gitDir, "gitdir"),
      path.join(repoRoot, ".stagent", "worktrees", worktreeName, ".git") + "\n",
    );
    return { common, gitDir };
  }

  function makeLinkedWorktree(pointer: "absolute" | "relative" = "absolute") {
    const repoRoot = path.join(tmpDir, "repo");
    const worktreeRoot = path.join(
      repoRoot,
      ".stagent",
      "worktrees",
      "task-test",
    );
    fs.mkdirSync(path.join(worktreeRoot, "src"), { recursive: true });
    const { common, gitDir } = makeCommonGitDir(repoRoot);
    const gitPointer =
      pointer === "absolute" ? gitDir : path.relative(worktreeRoot, gitDir);
    fs.writeFileSync(
      path.join(worktreeRoot, ".git"),
      "gitdir: " + gitPointer + "\n",
    );
    return { repoRoot, worktreeRoot, common, gitDir };
  }

  it("ordinary repository keeps tmpfs at /work/.git", () => {
    const repoRoot = path.join(tmpDir, "ordinary");
    makeCommonGitDir(repoRoot);
    const spec = resolveScopedMounts(repoRoot, [], {
      mode: "readonly_enforced",
    });
    expect(spec.gitTmpfsSkippedDueToGitFile).toBe(false);
    expect(spec.gitTmpfsSkipReason).toBeUndefined();
    expect(spec.entries).toContainEqual({
      type: "tmpfs",
      target: "/work/.git",
      readonly: false,
    });
    expect(spec.dockerArgs).toContain("/work/.git:rw,noexec,nosuid,nodev");
  });

  function expectLinkedWorktreeGitfileTmpfs(
    fixture: ReturnType<typeof makeLinkedWorktree>,
  ) {
    const spec = resolveScopedMounts(fixture.worktreeRoot, [], {
      mode: "readonly_enforced",
    });
    expect(spec.gitTmpfsSkippedDueToGitFile).toBe(false);
    expect(spec.gitTmpfsSkipReason).toBeUndefined();
    expect(spec.entries).toContainEqual({
      type: "tmpfs",
      target: "/work/.git",
      readonly: false,
    });
    const index = spec.dockerArgs.indexOf("--tmpfs");
    expect(index).toBeGreaterThanOrEqual(0);
    expect(spec.dockerArgs[index + 1]).toBe(
      "/work/.git:rw,noexec,nosuid,nodev",
    );
    expect(spec.dockerArgs).toContain("/work/.git:rw,noexec,nosuid,nodev");
  }

  it("linked worktree absolute gitdir resolves, then masks the exposed .git gitfile", () => {
    const fixture = makeLinkedWorktree("absolute");
    expectLinkedWorktreeGitfileTmpfs(fixture);
  });

  it("linked worktree relative gitdir resolves, then masks the exposed .git gitfile", () => {
    const fixture = makeLinkedWorktree("relative");
    expectLinkedWorktreeGitfileTmpfs(fixture);
  });

  it("linked worktree gitfile stays read-only while the container .git entry is masked", () => {
    const fixture = makeLinkedWorktree("absolute");
    const spec = resolveScopedMounts(fixture.worktreeRoot, [], {
      mode: "readonly_enforced",
    });
    expect(spec.dockerArgs).toContain(fixture.worktreeRoot + ":/work:ro");
    expect(spec.dockerArgs).toContain("/work/.git:rw,noexec,nosuid,nodev");
    expect(spec.dockerArgs).not.toContain(
      fixture.common + ":rw,noexec,nosuid,nodev",
    );
  });

  it("missing .git entry retains the default /work/.git tmpfs", () => {
    const repoRoot = path.join(tmpDir, "without-git");
    fs.mkdirSync(repoRoot, { recursive: true });
    const spec = resolveScopedMounts(repoRoot, [], {
      mode: "readonly_enforced",
    });
    expect(spec.entries).toContainEqual({
      type: "tmpfs",
      target: "/work/.git",
      readonly: false,
    });
    expect(spec.dockerArgs).toContain("/work/.git:rw,noexec,nosuid,nodev");
  });

  it("DockerContainerHost ordinary repository uses a read-only root and .git tmpfs", () => {
    const repoRoot = path.join(tmpDir, "ordinary-docker-host");
    makeCommonGitDir(repoRoot);
    const host = new DockerContainerHost({
      probe: () => availableProbe,
      spawn: () => {
        throw new Error("spawn not expected");
      },
    });
    const args = host.buildArgs(
      {
        worktreeRoot: repoRoot,
        argv: ["true"],
        mountMode: "readonly_enforced",
        scope: { writable_paths: [] },
        networkPolicy: "DENY",
      },
      "p138-ordinary-test",
    );
    expect(args).toContain(repoRoot + ":/work:ro");
    expect(args).toContain("/work/.git:rw,noexec,nosuid,nodev");
  });

  it("malformed gitfile is rejected", () => {
    const fixture = makeLinkedWorktree();
    fs.writeFileSync(
      path.join(fixture.worktreeRoot, ".git"),
      "not-a-gitfile\n",
    );
    expect(() => resolveScopedMounts(fixture.worktreeRoot)).toThrow(
      /invalid gitdir pointer/i,
    );
  });

  it("missing gitdir target is rejected", () => {
    const fixture = makeLinkedWorktree();
    fs.writeFileSync(
      path.join(fixture.worktreeRoot, ".git"),
      "gitdir: " + path.join(fixture.common, "worktrees", "missing") + "\n",
    );
    expect(() => resolveScopedMounts(fixture.worktreeRoot)).toThrow(
      /gitdir target is invalid/i,
    );
  });

  it("gitdir path escape is rejected", () => {
    const fixture = makeLinkedWorktree();
    const outside = path.join(tmpDir, "outside-gitdir");
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(
      path.join(fixture.worktreeRoot, ".git"),
      "gitdir: " + outside + "\n",
    );
    expect(() => resolveScopedMounts(fixture.worktreeRoot)).toThrow(
      /contained by the managed repository/i,
    );
  });

  it.skipIf(process.platform === "win32")(
    "gitdir symlink escape is rejected",
    () => {
      const fixture = makeLinkedWorktree();
      const outside = path.join(tmpDir, "outside-gitdir");
      fs.mkdirSync(outside, { recursive: true });
      fs.rmSync(fixture.gitDir, { recursive: true, force: true });
      fs.symlinkSync(outside, fixture.gitDir, "dir");
      expect(() => resolveScopedMounts(fixture.worktreeRoot)).toThrow(
        /gitdir target is invalid/i,
      );
    },
  );

  it("reverse gitdir pointer cannot name a different worktree", () => {
    const fixture = makeLinkedWorktree();
    const otherWorktreeGitFile = path.join(
      fixture.repoRoot,
      ".stagent",
      "worktrees",
      "other",
      ".git",
    );
    fs.mkdirSync(path.dirname(otherWorktreeGitFile), { recursive: true });
    fs.writeFileSync(otherWorktreeGitFile, "gitdir: unrelated\n");
    fs.writeFileSync(
      path.join(fixture.gitDir, "gitdir"),
      otherWorktreeGitFile + "\n",
    );
    expect(() => resolveScopedMounts(fixture.worktreeRoot)).toThrow(
      /reverse gitdir pointer does not match/i,
    );
  });

  it("commondir path escape is rejected", () => {
    const fixture = makeLinkedWorktree();
    const outside = path.join(tmpDir, "outside-common");
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(path.join(fixture.gitDir, "commondir"), outside + "\n");
    expect(() => resolveScopedMounts(fixture.worktreeRoot)).toThrow(
      /must resolve to the owning repository/i,
    );
  });

  it.skipIf(process.platform === "win32")(
    "commondir symlink is rejected",
    () => {
      const fixture = makeLinkedWorktree();
      const outside = path.join(tmpDir, "outside-commondir");
      fs.writeFileSync(outside, "../..\n");
      fs.rmSync(path.join(fixture.gitDir, "commondir"));
      fs.symlinkSync(outside, path.join(fixture.gitDir, "commondir"));
      expect(() => resolveScopedMounts(fixture.worktreeRoot)).toThrow(
        /cannot be opened without following symlinks/i,
      );
    },
  );

  it.skipIf(process.platform === "win32")(
    "a symlink in place of the worktree .git entry is rejected",
    () => {
      const fixture = makeLinkedWorktree();
      const pointer = fs.readFileSync(
        path.join(fixture.worktreeRoot, ".git"),
        "utf8",
      );
      const linkTarget = path.join(tmpDir, "gitfile-target");
      fs.writeFileSync(linkTarget, pointer);
      fs.rmSync(path.join(fixture.worktreeRoot, ".git"));
      fs.symlinkSync(linkTarget, path.join(fixture.worktreeRoot, ".git"));
      expect(() => resolveScopedMounts(fixture.worktreeRoot)).toThrow(
        /\.git entry must not be a symlink/i,
      );
    },
  );

  it("linked worktree outside the managed worktrees path is rejected", () => {
    const fixture = makeLinkedWorktree();
    const unmanaged = path.join(tmpDir, "unmanaged-worktree");
    fs.mkdirSync(unmanaged, { recursive: true });
    fs.writeFileSync(
      path.join(unmanaged, ".git"),
      "gitdir: " + fixture.gitDir + "\n",
    );
    expect(() => resolveScopedMounts(unmanaged)).toThrow(
      /outside the managed/i,
    );
  });

  it("DockerContainerHost masks the linked-worktree .git entry, not the host common gitdir", () => {
    const fixture = makeLinkedWorktree();
    const host = new DockerContainerHost({
      probe: () => availableProbe,
      spawn: () => {
        throw new Error("spawn not expected");
      },
    });
    const args = host.buildArgs(
      {
        worktreeRoot: fixture.worktreeRoot,
        argv: ["true"],
        mountMode: "readonly_enforced",
        scope: { writable_paths: [] },
        networkPolicy: "DENY",
      },
      "p138-linked-test",
    );
    const index = args.indexOf("--tmpfs");
    expect(index).toBeGreaterThanOrEqual(0);
    expect(args[index + 1]).toBe("/work/.git:rw,noexec,nosuid,nodev");
    expect(args).toContain(fixture.worktreeRoot + ":/work:ro");
    expect(args).not.toContain(fixture.common + ":rw,noexec,nosuid,nodev");
  });
});
