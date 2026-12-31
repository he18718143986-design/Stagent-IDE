import fs from "node:fs";
import path from "node:path";
import type { FileAccessContext } from "../editor/worktree-files";
import { getWorktreePath } from "../git/worktree-manager";
import { assertSafeContractId } from "../git/worktree-manager";
import type { ContractOrchestrator } from "../pipeline/orchestrator";

export function resolveFileContext(
  repoRoot: string,
  orchestrator: ContractOrchestrator,
  contractId: string | null | undefined,
): FileAccessContext {
  if (!contractId) {
    return { repoRoot, contract: null, worktreePath: null };
  }
  const contract = orchestrator.getStore().get(contractId);
  if (!contract) throw new Error(`contract not found: ${contractId}`);
  const worktreePath = getWorktreePath(repoRoot, contractId);
  if (!fs.existsSync(worktreePath)) throw new Error("合同 Worktree 不存在");
  return { repoRoot, contract, worktreePath };
}

/**
 * 合同 ID 白名单 + worktrees 目录包含性校验（C.5 安全修复）。
 * 路由正则只挡 `/`，`..%2F..` 解码后仍可穿越；这里双重校验：
 * 1) ID 只允许 [A-Za-z0-9_-]；
 * 2) path.resolve 结果必须落在 <repo>/.stagent/worktrees 内。
 * 不满足一律抛错，由调用方返回 400，绝不返回任何目录内容。
 */
export function resolveSafeWorktreePath(
  repoRoot: string,
  contractId: string,
): string {
  assertSafeContractId(contractId);
  const root = path.resolve(repoRoot, ".stagent", "worktrees");
  const resolved = path.resolve(root, `task-${contractId}`);
  const rel = path.relative(root, resolved);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`worktree path escapes .stagent/worktrees: ${contractId}`);
  }
  return resolved;
}
