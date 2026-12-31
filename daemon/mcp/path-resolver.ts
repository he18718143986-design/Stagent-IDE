import path from "node:path";
import fs from "node:fs";

export const E_PATH_TRAVERSAL = "PATH_TRAVERSAL_DETECTED";

export class PathTraversalError extends Error {
  readonly code: string = E_PATH_TRAVERSAL;
  readonly targetPath: string;
  readonly worktreeRoot: string;

  constructor(message: string, targetPath: string, worktreeRoot: string) {
    super(
      `[${E_PATH_TRAVERSAL}] ${message} (path: '${targetPath}', worktree: '${worktreeRoot}')`,
    );
    this.name = "PathTraversalError";
    this.targetPath = targetPath;
    this.worktreeRoot = worktreeRoot;
  }
}

export interface SafePathResult {
  worktreeRoot: string;
  targetPath: string;
  relativePath: string;
  absolutePath: string;
}

const MAX_SYMLINK_HOPS = 20;

function isInsideRoot(candidate: string, root: string): boolean {
  return candidate === root || candidate.startsWith(root + path.sep);
}

/**
 * Resolves the target of a symlink (including dangling symlinks whose final
 * target does not yet exist) without skipping over intermediate links, and
 * enforces strict containment inside `realRoot`.
 */
function assertSymlinkTargetInsideRoot(
  symlinkPath: string,
  realRoot: string,
  originalTarget: string,
  worktreeRoot: string,
): void {
  let current = symlinkPath;
  const seen = new Set<string>();

  for (let hop = 0; hop < MAX_SYMLINK_HOPS; hop += 1) {
    if (seen.has(current)) {
      throw new PathTraversalError(
        `Symlink loop detected at '${current}'`,
        originalTarget,
        worktreeRoot,
      );
    }
    seen.add(current);

    let linkRaw: string;
    try {
      linkRaw = fs.readlinkSync(current);
    } catch (err) {
      throw new PathTraversalError(
        `Failed to inspect symlink '${current}': ${(err as Error).message}`,
        originalTarget,
        worktreeRoot,
      );
    }

    const nextCandidate = path.resolve(path.dirname(current), linkRaw);

    // Check every existing prefix of the resolved target for symlinks/escape
    const relFromNext = path.relative(realRoot, nextCandidate);
    const escapesLexically =
      relFromNext.startsWith("..") || path.isAbsolute(relFromNext);

    // If the target exists on disk, realpath is authoritative
    try {
      const realTarget = fs.realpathSync(nextCandidate);
      if (!isInsideRoot(realTarget, realRoot)) {
        throw new PathTraversalError(
          `Symlink resolution points outside worktree: '${realTarget}' is outside '${realRoot}'`,
          originalTarget,
          worktreeRoot,
        );
      }
      return;
    } catch (err) {
      if (err instanceof PathTraversalError) throw err;
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ELOOP") {
        throw new PathTraversalError(
          `Symlink loop detected resolving '${nextCandidate}'`,
          originalTarget,
          worktreeRoot,
        );
      }
      if (code !== "ENOENT" && code !== "ENOTDIR") {
        throw new PathTraversalError(
          `Failed to verify symlink target '${nextCandidate}': ${(err as Error).message}`,
          originalTarget,
          worktreeRoot,
        );
      }
    }

    // Target does not exist (dangling symlink). Reject immediately if it
    // lexically leaves realRoot, or if it chains into another symlink.
    if (escapesLexically) {
      throw new PathTraversalError(
        `Dangling symlink points outside worktree: '${nextCandidate}' is outside '${realRoot}'`,
        originalTarget,
        worktreeRoot,
      );
    }

    const nextStat = fs.lstatSync(nextCandidate, { throwIfNoEntry: false });
    if (nextStat?.isSymbolicLink()) {
      current = nextCandidate;
      continue;
    }

    // Check the deepest existing ancestor of the dangling target
    let ancestor = path.dirname(nextCandidate);
    while (
      ancestor !== path.dirname(ancestor) &&
      !fs.lstatSync(ancestor, { throwIfNoEntry: false })
    ) {
      ancestor = path.dirname(ancestor);
    }
    try {
      const realAncestor = fs.realpathSync(ancestor);
      if (!isInsideRoot(realAncestor, realRoot)) {
        throw new PathTraversalError(
          `Dangling symlink ancestor points outside worktree: '${realAncestor}' is outside '${realRoot}'`,
          originalTarget,
          worktreeRoot,
        );
      }
    } catch (err) {
      if (err instanceof PathTraversalError) throw err;
      throw new PathTraversalError(
        `Failed to verify dangling symlink ancestor '${ancestor}': ${(err as Error).message}`,
        originalTarget,
        worktreeRoot,
      );
    }
    return;
  }

  throw new PathTraversalError(
    `Symlink resolution exceeded maximum depth (${MAX_SYMLINK_HOPS})`,
    originalTarget,
    worktreeRoot,
  );
}

/**
 * Normalizes and safely resolves a relative target path within a worktree root.
 * Enforces strict sandbox containment:
 * 1. Disallows empty paths, NUL bytes, leading slashes or Windows drive letters
 * 2. Disallows '..' path traversal segments
 * 3. Walks every path segment top-down with lstatSync to reject symlinks
 *    (including dangling symlinks and symlink loops) escaping the worktree
 */
export function resolveSafeWorktreePath(
  worktreeRoot: string,
  targetPath: string,
): SafePathResult {
  if (!targetPath || typeof targetPath !== "string") {
    throw new PathTraversalError(
      "Target path cannot be empty",
      targetPath ?? "",
      worktreeRoot,
    );
  }

  if (targetPath.includes("\0")) {
    throw new PathTraversalError(
      "NUL byte detected in path",
      targetPath,
      worktreeRoot,
    );
  }

  const trimmed = targetPath.trim();
  // Reject absolute paths
  if (
    path.isAbsolute(trimmed) ||
    /^[a-zA-Z]:[\\/]/.test(trimmed) ||
    trimmed.startsWith("/") ||
    trimmed.startsWith("\\")
  ) {
    throw new PathTraversalError(
      "Absolute paths are forbidden in worktree sandbox",
      targetPath,
      worktreeRoot,
    );
  }

  // Normalize segments and check for .. escape
  const normalizedSegs = trimmed.replace(/\\/g, "/").split("/");
  if (normalizedSegs.some((seg) => seg === "..")) {
    throw new PathTraversalError(
      "Path traversal segment '..' detected",
      targetPath,
      worktreeRoot,
    );
  }

  const cleanSegs = normalizedSegs.filter((s) => s.length > 0 && s !== ".");
  const cleanRelative = cleanSegs.join("/");
  const resolvedRoot = path.resolve(worktreeRoot);
  if (!cleanRelative) {
    return {
      worktreeRoot: resolvedRoot,
      targetPath,
      relativePath: ".",
      absolutePath: resolvedRoot,
    };
  }

  const resolvedAbsolute = path.resolve(resolvedRoot, cleanRelative);

  // Lexical boundary check: must be strictly inside worktreeRoot
  if (!isInsideRoot(resolvedAbsolute, resolvedRoot)) {
    throw new PathTraversalError(
      "Path escapes worktree boundary",
      targetPath,
      worktreeRoot,
    );
  }

  // Symlink defense: resolve root once, then walk top-down using lstatSync so
  // dangling symlinks and intermediate symlink directories cannot be skipped.
  let realRoot: string;
  try {
    realRoot = fs.realpathSync(resolvedRoot);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      return {
        worktreeRoot: resolvedRoot,
        targetPath,
        relativePath: cleanRelative,
        absolutePath: resolvedAbsolute,
      };
    }
    throw new PathTraversalError(
      `Failed to verify worktree root realpath: ${(err as Error).message}`,
      targetPath,
      worktreeRoot,
    );
  }

  let cursor = resolvedRoot;
  for (const seg of cleanSegs) {
    cursor = path.join(cursor, seg);
    let stat: fs.Stats | undefined;
    try {
      stat = fs.lstatSync(cursor, { throwIfNoEntry: false });
    } catch (err) {
      throw new PathTraversalError(
        `Failed to inspect path segment '${cursor}': ${(err as Error).message}`,
        targetPath,
        worktreeRoot,
      );
    }
    if (!stat) {
      // Remaining segments do not exist yet and all ancestors are verified
      // non-escaping; stop walking.
      break;
    }
    if (stat.isSymbolicLink()) {
      assertSymlinkTargetInsideRoot(cursor, realRoot, targetPath, worktreeRoot);
      try {
        const realCursor = fs.realpathSync(cursor);
        if (!isInsideRoot(realCursor, realRoot)) {
          throw new PathTraversalError(
            `Symlink resolution points outside worktree: '${realCursor}' is outside '${realRoot}'`,
            targetPath,
            worktreeRoot,
          );
        }
      } catch (err) {
        if (err instanceof PathTraversalError) throw err;
        // A dangling symlink that passed assertSymlinkTargetInsideRoot is still
        // rejected for write safety by O_NOFOLLOW; stop descending here.
        break;
      }
    }
  }

  return {
    worktreeRoot: resolvedRoot,
    targetPath,
    relativePath: cleanRelative,
    absolutePath: resolvedAbsolute,
  };
}

/**
 * Ensures every directory segment of `dirRelative` inside `worktreeRoot` exists
 * without traversing symlinks that escape the worktree.
 */
function ensureSafeParentDirsSync(
  worktreeRoot: string,
  relativePath: string,
): string {
  const realRoot = fs.realpathSync(path.resolve(worktreeRoot));
  const segs = relativePath.split("/").filter(Boolean);
  const dirSegs = segs.slice(0, -1);
  let cursor = realRoot;

  for (const seg of dirSegs) {
    cursor = path.join(cursor, seg);
    const stat = fs.lstatSync(cursor, { throwIfNoEntry: false });
    if (!stat) {
      fs.mkdirSync(cursor);
    } else if (stat.isSymbolicLink()) {
      throw new PathTraversalError(
        `Refusing to traverse symlink directory '${cursor}' during write`,
        relativePath,
        worktreeRoot,
      );
    } else if (!stat.isDirectory()) {
      const err = new Error(
        `Parent path '${cursor}' is not a directory`,
      ) as NodeJS.ErrnoException;
      err.code = "ENOTDIR";
      throw err;
    }

    const realCursor = fs.realpathSync(cursor);
    if (!isInsideRoot(realCursor, realRoot)) {
      throw new PathTraversalError(
        `Parent directory escapes worktree: '${realCursor}' is outside '${realRoot}'`,
        relativePath,
        worktreeRoot,
      );
    }
  }

  return path.join(cursor, segs[segs.length - 1] ?? "");
}

/**
 * Windows 等平台没有 O_NOFOLLOW（`fs.constants.O_NOFOLLOW` 为 undefined），open 会静默跟随叶子
 * 符号链接。此时退而在 open 前 lstat 叶子：是符号链接即拒绝。不如 O_NOFOLLOW 原子（仍有极窄的
 * TOCTOU 窗口），但至少不会对已存在的叶子符号链接“写穿”。
 */
function assertLeafNotSymlinkWithoutNoFollow(
  targetAbsolute: string,
  safe: SafePathResult,
  targetPath: string,
  worktreeRoot: string,
): void {
  if (fs.constants.O_NOFOLLOW !== undefined) return;
  const leaf = fs.lstatSync(targetAbsolute, { throwIfNoEntry: false });
  if (leaf?.isSymbolicLink()) {
    throw new PathTraversalError(
      `Refusing to write through symlink '${safe.relativePath}' (O_NOFOLLOW unavailable; lstat check)`,
      targetPath,
      worktreeRoot,
    );
  }
}

/**
 * Writes a file inside `worktreeRoot` using O_NOFOLLOW (and optional O_EXCL) to
 * close leaf symlink-swap TOCTOU windows. Parent directories are created and
 * verified segment-by-segment without following symlinks.
 */
export function writeFileNoFollowSync(
  worktreeRoot: string,
  targetPath: string,
  content: string,
  options: { exclusive?: boolean; createParents?: boolean } = {},
): SafePathResult {
  const safe = resolveSafeWorktreePath(worktreeRoot, targetPath);
  if (safe.relativePath === ".") {
    throw new PathTraversalError(
      "Cannot write to worktree root directory",
      targetPath,
      worktreeRoot,
    );
  }

  const targetAbsolute = options.createParents
    ? ensureSafeParentDirsSync(worktreeRoot, safe.relativePath)
    : (() => {
        const realRoot = fs.realpathSync(path.resolve(worktreeRoot));
        const parent = path.dirname(safe.absolutePath);
        const realParent = fs.realpathSync(parent);
        if (!isInsideRoot(realParent, realRoot)) {
          throw new PathTraversalError(
            `Parent directory escapes worktree: '${realParent}' is outside '${realRoot}'`,
            targetPath,
            worktreeRoot,
          );
        }
        return path.join(realParent, path.basename(safe.relativePath));
      })();

  const noFollowFlag = fs.constants.O_NOFOLLOW ?? 0;
  const flags =
    fs.constants.O_WRONLY |
    fs.constants.O_CREAT |
    (options.exclusive ? fs.constants.O_EXCL : fs.constants.O_TRUNC) |
    noFollowFlag;

  assertLeafNotSymlinkWithoutNoFollow(
    targetAbsolute,
    safe,
    targetPath,
    worktreeRoot,
  );

  let fd: number | undefined;
  try {
    fd = fs.openSync(targetAbsolute, flags, 0o666);
    fs.writeFileSync(fd, content, "utf-8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ELOOP") {
      throw new PathTraversalError(
        `Refusing to write through symlink '${safe.relativePath}' (O_NOFOLLOW)`,
        targetPath,
        worktreeRoot,
      );
    }
    throw err;
  } finally {
    if (fd !== undefined) {
      fs.closeSync(fd);
    }
  }

  return { ...safe, absolutePath: targetAbsolute };
}

/**
 * Async variant of `writeFileNoFollowSync` for Gateway file writes.
 */
export async function writeFileNoFollow(
  worktreeRoot: string,
  targetPath: string,
  content: string,
  options: { exclusive?: boolean; createParents?: boolean } = {},
): Promise<SafePathResult> {
  const safe = resolveSafeWorktreePath(worktreeRoot, targetPath);
  if (safe.relativePath === ".") {
    throw new PathTraversalError(
      "Cannot write to worktree root directory",
      targetPath,
      worktreeRoot,
    );
  }

  const targetAbsolute = options.createParents
    ? ensureSafeParentDirsSync(worktreeRoot, safe.relativePath)
    : (() => {
        const realRoot = fs.realpathSync(path.resolve(worktreeRoot));
        const parent = path.dirname(safe.absolutePath);
        const realParent = fs.realpathSync(parent);
        if (!isInsideRoot(realParent, realRoot)) {
          throw new PathTraversalError(
            `Parent directory escapes worktree: '${realParent}' is outside '${realRoot}'`,
            targetPath,
            worktreeRoot,
          );
        }
        return path.join(realParent, path.basename(safe.relativePath));
      })();

  const noFollowFlag = fs.constants.O_NOFOLLOW ?? 0;
  const flags =
    fs.constants.O_WRONLY |
    fs.constants.O_CREAT |
    (options.exclusive ? fs.constants.O_EXCL : fs.constants.O_TRUNC) |
    noFollowFlag;

  assertLeafNotSymlinkWithoutNoFollow(
    targetAbsolute,
    safe,
    targetPath,
    worktreeRoot,
  );

  let handle: fs.promises.FileHandle | undefined;
  try {
    handle = await fs.promises.open(targetAbsolute, flags, 0o666);
    await handle.writeFile(content, "utf-8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ELOOP") {
      throw new PathTraversalError(
        `Refusing to write through symlink '${safe.relativePath}' (O_NOFOLLOW)`,
        targetPath,
        worktreeRoot,
      );
    }
    throw err;
  } finally {
    if (handle) {
      await handle.close();
    }
  }

  return { ...safe, absolutePath: targetAbsolute };
}
