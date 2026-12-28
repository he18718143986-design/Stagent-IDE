import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import { safeRmSync } from "../helpers/tmp";
import path from "node:path";
import os from "node:os";
import {
  resolveSafeWorktreePath,
  writeFileNoFollow,
  writeFileNoFollowSync,
  PathTraversalError,
  E_PATH_TRAVERSAL,
} from "../../daemon/mcp/path-resolver";

describe("Task 1.3: Safe Worktree Path Resolver", () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "stagent-path-test-"));
    fs.mkdirSync(path.join(tempRoot, "src", "sub"), { recursive: true });
    fs.writeFileSync(
      path.join(tempRoot, "src", "sub", "file.ts"),
      "export const a = 1;",
    );
  });

  afterEach(() => {
    safeRmSync(tempRoot);
  });

  it("should safely resolve normal relative paths inside worktree", () => {
    const res1 = resolveSafeWorktreePath(tempRoot, "src/sub/file.ts");
    expect(res1.relativePath).toBe("src/sub/file.ts");
    expect(res1.absolutePath).toBe(
      path.join(tempRoot, "src", "sub", "file.ts"),
    );

    const res2 = resolveSafeWorktreePath(tempRoot, "./src/sub/file.ts");
    expect(res2.relativePath).toBe("src/sub/file.ts");

    const resRoot = resolveSafeWorktreePath(tempRoot, ".");
    expect(resRoot.relativePath).toBe(".");
    expect(resRoot.absolutePath).toBe(path.resolve(tempRoot));
  });

  it("should reject absolute paths with PathTraversalError", () => {
    expect(() => resolveSafeWorktreePath(tempRoot, "/etc/passwd")).toThrowError(
      PathTraversalError,
    );
    expect(() =>
      resolveSafeWorktreePath(tempRoot, "/root/file.ts"),
    ).toThrowError(/Absolute paths are forbidden/);
  });

  it("should reject path traversal using '..' components", () => {
    expect(() =>
      resolveSafeWorktreePath(tempRoot, "../outside.txt"),
    ).toThrowError(PathTraversalError);
    expect(() =>
      resolveSafeWorktreePath(tempRoot, "src/../../outside.txt"),
    ).toThrowError(PathTraversalError);
    expect(() =>
      resolveSafeWorktreePath(tempRoot, "src/sub/../../../etc/shadow"),
    ).toThrowError(PathTraversalError);
  });

  it("should reject empty paths", () => {
    expect(() => resolveSafeWorktreePath(tempRoot, "")).toThrowError(
      PathTraversalError,
    );
  });

  it("should detect and reject symlink escaping worktree root", () => {
    const outsideDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "stagent-outside-"),
    );
    fs.writeFileSync(path.join(outsideDir, "secret.env"), "SECRET=true");

    // Create a symlink inside tempRoot pointing to outsideDir
    const symlinkPath = path.join(tempRoot, "src", "link-out");
    fs.symlinkSync(outsideDir, symlinkPath, "dir");

    expect(() => {
      resolveSafeWorktreePath(tempRoot, "src/link-out/secret.env");
    }).toThrowError(/Symlink resolution points outside worktree/);

    fs.rmSync(outsideDir, { recursive: true, force: true });
  });

  it("AUD-P0-01: rejects NUL bytes in path", () => {
    expect(() =>
      resolveSafeWorktreePath(tempRoot, "src/sub/file.ts\0.png"),
    ).toThrowError(PathTraversalError);
  });

  it("AUD-P0-01: rejects dangling symlink targeting outside worktree", () => {
    const outsideDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "stagent-dangling-"),
    );
    const nonexistentOutside = path.join(outsideDir, "created-outside.txt");
    const linkPath = path.join(tempRoot, "src", "evil-dangling.txt");
    fs.symlinkSync(nonexistentOutside, linkPath);

    try {
      expect(() =>
        resolveSafeWorktreePath(tempRoot, "src/evil-dangling.txt"),
      ).toThrowError(PathTraversalError);
      expect(fs.existsSync(nonexistentOutside)).toBe(false);
    } finally {
      fs.rmSync(outsideDir, { recursive: true, force: true });
    }
  });

  it("AUD-P0-01: rejects dangling symlink directory even for non-existent child", () => {
    const outsideDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "stagent-dangling-dir-"),
    );
    const nonexistentDir = path.join(outsideDir, "missing-dir");
    const linkPath = path.join(tempRoot, "src", "evil-dir");
    fs.symlinkSync(nonexistentDir, linkPath, "dir");

    try {
      expect(() =>
        resolveSafeWorktreePath(tempRoot, "src/evil-dir/nested/pwn.ts"),
      ).toThrowError(PathTraversalError);
    } finally {
      fs.rmSync(outsideDir, { recursive: true, force: true });
    }
  });

  it("AUD-P0-01: rejects symlink loops without hanging", () => {
    const a = path.join(tempRoot, "src", "loop-a");
    const b = path.join(tempRoot, "src", "loop-b");
    fs.symlinkSync(b, a);
    fs.symlinkSync(a, b);

    expect(() => resolveSafeWorktreePath(tempRoot, "src/loop-a")).toThrowError(
      PathTraversalError,
    );
  });

  it("AUD-P0-01: writeFileNoFollow refuses writing through even an internal symlink (O_NOFOLLOW)", async () => {
    const target = path.join(tempRoot, "src", "real.txt");
    fs.writeFileSync(target, "original", "utf-8");
    const internalLink = path.join(tempRoot, "src", "internal-link.txt");
    fs.symlinkSync(target, internalLink);

    await expect(
      writeFileNoFollow(tempRoot, "src/internal-link.txt", "overwritten", {
        createParents: true,
      }),
    ).rejects.toThrowError(PathTraversalError);
    expect(fs.readFileSync(target, "utf-8")).toBe("original");

    expect(() =>
      writeFileNoFollowSync(tempRoot, "src/internal-link.txt", "overwritten", {
        exclusive: true,
      }),
    ).toThrow();
    expect(fs.readFileSync(target, "utf-8")).toBe("original");
  });

  it("AUD-P0-01: writeFileNoFollow refuses symlink parent directories", async () => {
    const realSub = path.join(tempRoot, "src", "real-sub");
    fs.mkdirSync(realSub, { recursive: true });
    const linkSub = path.join(tempRoot, "src", "link-sub");
    fs.symlinkSync(realSub, linkSub, "dir");

    await expect(
      writeFileNoFollow(
        tempRoot,
        "src/link-sub/new.ts",
        "export const x = 1;",
        {
          createParents: true,
        },
      ),
    ).rejects.toThrowError(PathTraversalError);
    expect(fs.existsSync(path.join(realSub, "new.ts"))).toBe(false);
  });

  it("AUD-P0-01: writeFileNoFollowSync enforces exclusive creation and creates normal files", () => {
    writeFileNoFollowSync(tempRoot, "src/sub/new-file.ts", "hello", {
      exclusive: true,
    });
    expect(
      fs.readFileSync(
        path.join(tempRoot, "src", "sub", "new-file.ts"),
        "utf-8",
      ),
    ).toBe("hello");
    expect(() =>
      writeFileNoFollowSync(tempRoot, "src/sub/new-file.ts", "again", {
        exclusive: true,
      }),
    ).toThrow();
    expect(E_PATH_TRAVERSAL).toBe("PATH_TRAVERSAL_DETECTED");
  });
});
