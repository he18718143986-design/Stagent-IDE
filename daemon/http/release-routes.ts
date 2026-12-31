import type http from "node:http";
import { ReleaseManager, listReleaseRecords } from "../release/release-manager";
import { ReleaseInvariantError } from "../../src/lib/release/release";
import { loadReleaseTargets } from "../release/targets-store";

export interface ReleaseRouteHost {
  readonly repoRoot: string;
  getReleaseManager(): ReleaseManager;
  sendJson(res: http.ServerResponse, status: number, body: unknown): void;
  readJsonBody(req: http.IncomingMessage): Promise<unknown>;
}

/**
 * TASK-L.15：发布 API
 * TASK-L.16：线上问题回流
 * POST /api/releases — 草稿
 * POST /api/releases/:id/run — 执行
 * POST /api/releases/:id/rollback — 手动回滚（新建发布）
 * POST /api/releases/:id/ask-ai — 「让 AI 看看」插 system 修复桩
 * GET  /api/releases — 列表 + 目标
 * GET  /api/releases/targets — 仅目标
 * GET  /api/releases/incidents — 未插桩的线上事故
 */
export async function handleReleaseRoutes(
  host: ReleaseRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
  pathname: string,
): Promise<void> {
  const mgr = host.getReleaseManager();
  try {
    if (method === "GET" && pathname === "/api/releases/targets") {
      host.sendJson(res, 200, { targets: loadReleaseTargets(host.repoRoot) });
      return;
    }
    if (method === "GET" && pathname === "/api/releases") {
      host.sendJson(res, 200, {
        releases: mgr.list(),
        targets: loadReleaseTargets(host.repoRoot),
      });
      return;
    }
    // TASK-L.16：须在 /:id 之前匹配
    if (method === "GET" && pathname === "/api/releases/incidents") {
      host.sendJson(res, 200, {
        releases: mgr.listOpenIncidents(),
      });
      return;
    }
    if (method === "POST" && pathname === "/api/releases") {
      const body = (await host.readJsonBody(req)) as {
        target_id?: string;
        commit_sha?: string;
      };
      if (!body.target_id || !body.commit_sha) {
        host.sendJson(res, 400, {
          error: "target_id and commit_sha are required",
          code: "E_RELEASE_BAD_REQUEST",
        });
        return;
      }
      const draft = await mgr.createDraft({
        target_id: body.target_id,
        commit_sha: body.commit_sha,
      });
      host.sendJson(res, 200, { release: draft });
      return;
    }

    const runMatch = pathname.match(/^\/api\/releases\/([^/]+)\/run$/);
    if (method === "POST" && runMatch) {
      const id = decodeURIComponent(runMatch[1]!);
      const release = await mgr.run(id);
      host.sendJson(res, 200, { release });
      return;
    }
    const rbMatch = pathname.match(/^\/api\/releases\/([^/]+)\/rollback$/);
    if (method === "POST" && rbMatch) {
      const id = decodeURIComponent(rbMatch[1]!);
      const release = await mgr.rollback(id);
      host.sendJson(res, 200, { release });
      return;
    }
    // TASK-L.16：「让 AI 看看」——服务端 applyPlanPatch(add_stub)；HTTP /plan/patch 禁 add_stub
    const askMatch = pathname.match(/^\/api\/releases\/([^/]+)\/ask-ai$/);
    if (method === "POST" && askMatch) {
      const id = decodeURIComponent(askMatch[1]!);
      const result = await mgr.askAiForIncident(id);
      host.sendJson(res, 200, {
        release: result.release,
        plan: result.plan,
        stub_id: result.stub_id,
      });
      return;
    }
    const getMatch = pathname.match(/^\/api\/releases\/([^/]+)$/);
    if (method === "GET" && getMatch) {
      const id = decodeURIComponent(getMatch[1]!);
      const release = mgr.get(id);
      if (!release) {
        host.sendJson(res, 404, {
          error: "Not Found",
          code: "E_RELEASE_NOT_FOUND",
        });
        return;
      }
      host.sendJson(res, 200, { release });
      return;
    }
    if (method === "DELETE" && getMatch) {
      const id = decodeURIComponent(getMatch[1]!);
      mgr.cancelDraft(id);
      host.sendJson(res, 200, { ok: true });
      return;
    }

    host.sendJson(res, 404, { error: "Not Found", path: pathname });
  } catch (err) {
    if (err instanceof ReleaseInvariantError) {
      const status =
        err.code === "E_RELEASE_NOT_FOUND"
          ? 404
          : err.code === "E_RELEASE_MISSING_SECRETS" ||
              err.code === "E_RELEASE_INV2" ||
              err.code === "E_RELEASE_INV3"
            ? 409
            : 400;
      host.sendJson(res, status, { error: err.message, code: err.code });
      return;
    }
    host.sendJson(res, 500, { error: (err as Error).message });
  }
}
