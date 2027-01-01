import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveScopedMounts } from "../../daemon/worker/sandbox/container-host";
import { safeRmSync } from "../helpers/tmp";

const ENABLED = process.env["P1_81_LINKED_WORKTREE_GIT_TMPFS"] === "1";
const NODE_IMAGE =
  "node:22.24.0-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070";
const tmpDirs: string[] = [];

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    if (fs.existsSync(dir)) safeRmSync(dir);
  }
});

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function makeRealRepository(prefix: string) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(temp);
  const repoRoot = path.join(temp, "repo");
  fs.mkdirSync(repoRoot, { recursive: true });
  git(temp, ["init", repoRoot]);
  git(repoRoot, ["config", "user.name", "P1.81 Git tmpfs test"]);
  git(repoRoot, ["config", "user.email", "p181-git-tmpfs@example.invalid"]);
  fs.writeFileSync(path.join(repoRoot, "README.md"), "fixture\n");
  git(repoRoot, ["add", "README.md"]);
  git(repoRoot, ["commit", "-m", "fixture"]);
  return repoRoot;
}

const INSPECT_SCRIPT = [
  'const fs = require("node:fs");',
  'const path = require("node:path");',
  "const target = process.argv[1];",
  "const kind = process.argv[2];",
  "const hostCommonGitDir = process.argv[3];",
  'const line = fs.readFileSync("/proc/self/mountinfo", "utf8").split(String.fromCharCode(10)).find((entry) => entry.split(" - ")[0].split(" ")[4] === target);',
  'if (!line) throw new Error("expected Git metadata mountpoint missing: " + target);',
  'const halves = line.split(" - ");',
  'if (halves.length !== 2) throw new Error("malformed mountinfo entry: " + line);',
  'const before = halves[0].split(" ");',
  'const after = halves[1].split(" ");',
  "const filesystem = after[0];",
  'const options = new Set([...(before[5] || "").split(","), ...(after.slice(2).join(" ").split(","))]);',
  'const gitEntry = fs.lstatSync("/work/.git");',
  'if (kind === "linked") {',
  '  if (!gitEntry.isCharacterDevice()) throw new Error("linked worktree .git entry was not masked with a character device");',
  '  if (!options.has("ro")) throw new Error("linked worktree .git mask is not read-only: " + line);',
  '  if (fs.readFileSync("/work/.git").length !== 0) throw new Error("linked worktree .git mask unexpectedly exposes pointer contents");',
  '  if (hostCommonGitDir && fs.existsSync(hostCommonGitDir)) throw new Error("host common .git directory was mounted into the container");',
  "} else {",
  '  if (filesystem !== "tmpfs") throw new Error("ordinary Git metadata target is not tmpfs: " + line);',
  '  for (const required of ["rw", "noexec", "nosuid", "nodev"]) if (!options.has(required)) throw new Error("tmpfs missing " + required + ": " + line);',
  '  if (!gitEntry.isDirectory()) throw new Error("ordinary .git was not replaced by tmpfs");',
  '  if (fs.existsSync(path.join("/work/.git", "HEAD")) || fs.existsSync(path.join("/work/.git", "objects"))) throw new Error("host Git metadata visible beneath tmpfs");',
  "}",
  'try { fs.writeFileSync("/work/__p181_readonly_probe", "must fail"); throw new Error("worktree root unexpectedly writable"); }',
  'catch (error) { if (!["EROFS", "EACCES", "EPERM"].includes(error.code)) throw error; }',
  'console.log(JSON.stringify({status:"PASS",kind,target,filesystem,options:[...options],git_entry_kind:gitEntry.isCharacterDevice() ? "char-device" : "directory"}));',
].join("\n");

function runDockerMount(
  spec: ReturnType<typeof resolveScopedMounts>,
  target: string,
  kind: "ordinary" | "linked",
  hostCommonGitDir?: string,
) {
  const args = [
    "run",
    "--rm",
    "--network",
    "none",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    ...spec.dockerArgs,
    "-w",
    "/work",
    NODE_IMAGE,
    "node",
    "-e",
    INSPECT_SCRIPT,
    target,
    kind,
    ...(hostCommonGitDir ? [hostCommonGitDir] : []),
  ];
  return execFileSync("docker", args, {
    encoding: "utf8",
    timeout: 120_000,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

describe.skipIf(!ENABLED)(
  "P1.81 Linux ARM64 real Docker Git metadata tmpfs",
  () => {
    it("masks ordinary repository .git using /work/.git tmpfs", () => {
      const repoRoot = makeRealRepository("p181-ordinary-git-tmpfs-");
      const spec = resolveScopedMounts(repoRoot, [], {
        mode: "readonly_enforced",
      });
      expect(spec.dockerArgs).toContain("/work/.git:rw,noexec,nosuid,nodev");
      const evidence = runDockerMount(spec, "/work/.git", "ordinary");
      expect(evidence).toContain('"status":"PASS"');
    });

    it("masks the linked-worktree gitfile at /work/.git without mounting host common metadata", () => {
      const repoRoot = makeRealRepository("p181-linked-git-tmpfs-");
      const worktreeRoot = path.join(
        repoRoot,
        ".stagent",
        "worktrees",
        "task-linked",
      );
      fs.mkdirSync(path.dirname(worktreeRoot), { recursive: true });
      git(repoRoot, ["worktree", "add", "--detach", worktreeRoot, "HEAD"]);
      const commonGitDir = fs.realpathSync(path.join(repoRoot, ".git"));
      const gitfile = fs.readFileSync(path.join(worktreeRoot, ".git"), "utf8");
      expect(gitfile.trim()).toMatch(/^gitdir:\s+/);

      const spec = resolveScopedMounts(worktreeRoot, [], {
        mode: "readonly_enforced",
      });
      expect(spec.gitTmpfsSkippedDueToGitFile).toBe(false);
      expect(spec.gitTmpfsSkipReason).toBeUndefined();
      expect(spec.dockerArgs).toContain("/dev/null:/work/.git:ro");
      expect(spec.dockerArgs).not.toContain(
        commonGitDir + ":rw,noexec,nosuid,nodev",
      );
      const evidence = runDockerMount(
        spec,
        "/work/.git",
        "linked",
        commonGitDir,
      );
      expect(evidence).toContain('"status":"PASS"');
      expect(fs.existsSync(path.join(commonGitDir, "HEAD"))).toBe(true);
      expect(git(worktreeRoot, ["rev-parse", "--git-dir"])).toBeTruthy();

      const outDir = path.join(
        process.env["RUNNER_TEMP"] ?? os.tmpdir(),
        "task-p1-81-linked-worktree-git-tmpfs",
      );
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(
        path.join(outDir, "evidence.json"),
        JSON.stringify(
          {
            status: "PASS",
            architecture: process.arch,
            docker_server: execFileSync(
              "docker",
              ["version", "--format", "{{.Server.Version}}"],
              { encoding: "utf8" },
            ).trim(),
            worktree_gitfile_masked_by_readonly_null_bind: true,
            host_common_git_dir_not_mounted: true,
            git_tmpfs_skipped_due_to_git_file: false,
            docker_output: evidence,
          },
          null,
          2,
        ) + "\n",
      );
    });
  },
);
