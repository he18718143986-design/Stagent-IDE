import type http from "node:http";
import type { ContractOrchestrator } from "../pipeline/orchestrator";
import { listRepoTreePaths } from "../editor/worktree-files";
import { deleteRepoPath } from "../editor/repo-delete";
import {
  createRepoPath,
  renameRepoPath,
  revealRepoPath,
} from "../editor/repo-fs-ops";
import { ensureGitInit, inspectGitRepo } from "../git/ensure-git-repo";
import { getOrCreateRepoGraph } from "../arch/graph";
import { getModelSettings, setRuntimeKey } from "../worker/key-store";
import { resolveFileContext } from "./file-context";

export interface RepoRouteHost {
  readonly repoRoot: string;
  readonly orchestrator: ContractOrchestrator;
  isAuthorized(req: http.IncomingMessage): boolean;
  sendJson(res: http.ServerResponse, status: number, body: unknown): void;
  readJsonBody(req: http.IncomingMessage): Promise<unknown>;
}

export async function handleRepoRoutes(
  host: RepoRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
  pathname: string,
  parsedUrl: URL,
): Promise<boolean> {
  // C.10f 热修：轻量文件树（无 AST），供资源管理器纯树展示
  if (method === "GET" && pathname === "/api/repo/tree") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return true;
    }
    try {
      const contractId = parsedUrl.searchParams.get("contract_id");
      const ctx = resolveFileContext(
        host.repoRoot,
        host.orchestrator,
        contractId,
      );
      const root =
        ctx.contract && ctx.worktreePath ? ctx.worktreePath : ctx.repoRoot;
      const files = listRepoTreePaths(root);
      host.sendJson(res, 200, { root, files });
    } catch (err) {
      host.sendJson(res, 400, { error: (err as Error).message });
    }
    return true;
  }

  // C.10h：资源管理器右键删除（鉴权 + P.1 保护清单；尽量废纸篓）
  if (method === "POST" && pathname === "/api/repo/delete") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return true;
    }
    try {
      const body = (await host.readJsonBody(req)) as {
        path?: string;
        contract_id?: string;
      };
      const ctx = resolveFileContext(
        host.repoRoot,
        host.orchestrator,
        body.contract_id ?? null,
      );
      const fileRoot =
        ctx.contract && ctx.worktreePath ? ctx.worktreePath : ctx.repoRoot;
      const outcome = deleteRepoPath({
        protectionRoot: ctx.repoRoot,
        fileRoot,
        relPath: String(body.path ?? ""),
      });
      if (!outcome.ok) {
        host.sendJson(res, outcome.httpStatus, {
          error: outcome.message,
          code: outcome.code,
          message: outcome.message,
        });
        return true;
      }
      host.sendJson(res, 200, {
        deleted: true,
        path: outcome.path,
        method: outcome.method,
        message: outcome.message,
      });
    } catch (err) {
      host.sendJson(res, 400, { error: (err as Error).message });
    }
    return true;
  }

  // C.10i：新建文件 / 文件夹（鉴权 + P.1）
  if (method === "POST" && pathname === "/api/repo/create") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return true;
    }
    try {
      const body = (await host.readJsonBody(req)) as {
        parent?: string;
        name?: string;
        kind?: "file" | "dir";
        contract_id?: string;
      };
      const kind = body.kind === "dir" ? "dir" : "file";
      const ctx = resolveFileContext(
        host.repoRoot,
        host.orchestrator,
        body.contract_id ?? null,
      );
      const fileRoot =
        ctx.contract && ctx.worktreePath ? ctx.worktreePath : ctx.repoRoot;
      const outcome = createRepoPath({
        protectionRoot: ctx.repoRoot,
        fileRoot,
        parentRel: String(body.parent ?? ""),
        name: String(body.name ?? ""),
        kind,
      });
      if (!outcome.ok) {
        host.sendJson(res, outcome.httpStatus, {
          error: outcome.message,
          code: outcome.code,
          message: outcome.message,
        });
        return true;
      }
      host.sendJson(res, 200, {
        created: true,
        path: outcome.path,
        kind: outcome.kind,
        message: outcome.message,
      });
    } catch (err) {
      host.sendJson(res, 400, { error: (err as Error).message });
    }
    return true;
  }

  // C.10i：重命名（鉴权 + P.1）
  if (method === "POST" && pathname === "/api/repo/rename") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return true;
    }
    try {
      const body = (await host.readJsonBody(req)) as {
        from?: string;
        to?: string;
        contract_id?: string;
      };
      const ctx = resolveFileContext(
        host.repoRoot,
        host.orchestrator,
        body.contract_id ?? null,
      );
      const fileRoot =
        ctx.contract && ctx.worktreePath ? ctx.worktreePath : ctx.repoRoot;
      const outcome = renameRepoPath({
        protectionRoot: ctx.repoRoot,
        fileRoot,
        fromRel: String(body.from ?? ""),
        toRel: String(body.to ?? ""),
      });
      if (!outcome.ok) {
        host.sendJson(res, outcome.httpStatus, {
          error: outcome.message,
          code: outcome.code,
          message: outcome.message,
        });
        return true;
      }
      host.sendJson(res, 200, {
        renamed: true,
        from: outcome.from,
        to: outcome.to,
        message: outcome.message,
      });
    } catch (err) {
      host.sendJson(res, 400, { error: (err as Error).message });
    }
    return true;
  }

  // TASK-H.4：空目录 / 无 .git 单键 git init（已有仓幂等跳过）
  if (method === "POST" && pathname === "/api/repo/git-init") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return true;
    }
    let body: { confirm?: boolean } = {};
    try {
      body = (await host.readJsonBody(req)) as { confirm?: boolean };
    } catch {
      body = {};
    }
    const info = inspectGitRepo(host.repoRoot);
    // 单键：前端点确认后传 confirm:true；已有 .git 时幂等跳过
    const result = ensureGitInit(host.repoRoot, {
      confirm: body.confirm === true,
    });
    void info;
    if (!result.ok) {
      host.sendJson(res, result.code === "E_GIT_INIT_UNCONFIRMED" ? 409 : 500, {
        error: result.message,
        code: result.code ?? "E_GIT_INIT_FAILED",
        ...result,
      });
      return true;
    }
    host.sendJson(res, 200, result);
    return true;
  }

  // C.10i：在 Finder / 文件管理器中显示（鉴权；只读）
  if (method === "POST" && pathname === "/api/repo/reveal") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return true;
    }
    try {
      const body = (await host.readJsonBody(req)) as {
        path?: string;
        contract_id?: string;
      };
      const ctx = resolveFileContext(
        host.repoRoot,
        host.orchestrator,
        body.contract_id ?? null,
      );
      const fileRoot =
        ctx.contract && ctx.worktreePath ? ctx.worktreePath : ctx.repoRoot;
      const outcome = revealRepoPath({
        fileRoot,
        relPath: String(body.path ?? ""),
      });
      if (!outcome.ok) {
        host.sendJson(res, outcome.httpStatus, {
          error: outcome.message,
          code: outcome.code,
          message: outcome.message,
        });
        return true;
      }
      host.sendJson(res, 200, {
        revealed: true,
        path: outcome.path,
        message: outcome.message,
      });
    } catch (err) {
      host.sendJson(res, 400, { error: (err as Error).message });
    }
    return true;
  }

  if (method === "GET" && pathname === "/api/arch/graph") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return true;
    }
    try {
      const { graph, durationMs } = getOrCreateRepoGraph(host.repoRoot);
      host.sendJson(res, 200, {
        durationMs,
        stats: graph.getStats(),
        cycles: graph.detectCycles(),
        graph: graph.toJSON(),
      });
    } catch (err) {
      host.sendJson(res, 500, { error: (err as Error).message });
    }
    return true;
  }

  if (method === "GET" && pathname === "/api/settings") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return true;
    }
    host.sendJson(res, 200, { settings: getModelSettings() });
    return true;
  }

  if (method === "POST" && pathname === "/api/settings/openai-key") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return true;
    }
    try {
      const body = (await host.readJsonBody(req)) as {
        api_key?: string;
        model?: string;
        provider?: string;
        base_url?: string;
        baseURL?: string;
      };
      if (!body.api_key || body.api_key.trim().length < 8) {
        host.sendJson(res, 400, { error: "api_key is required" });
        return true;
      }
      setRuntimeKey(body.api_key, body.model, {
        ...(body.provider ? { provider: body.provider } : {}),
        ...((body.base_url ?? body.baseURL)
          ? { baseURL: body.base_url ?? body.baseURL }
          : {}),
      });
      // 绝不回显 Key
      host.sendJson(res, 200, { settings: getModelSettings() });
    } catch (err) {
      host.sendJson(res, 400, { error: (err as Error).message });
    }
    return true;
  }

  return false;
}
