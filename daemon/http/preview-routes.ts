import type http from "node:http";
import fs from "node:fs";
import type { ContractOrchestrator } from "../pipeline/orchestrator";
import { getWorktreePath } from "../git/worktree-manager";
import { NO_PREVIEW_PLAIN_MESSAGE } from "../supervisor/preview/app-runner";
import type { PreviewService } from "../supervisor/preview/daemon-preview-service";

export interface PreviewRouteHost {
  readonly repoRoot: string;
  readonly orchestrator: ContractOrchestrator;
  readonly previews: PreviewService;
  readJsonBody(req: http.IncomingMessage): Promise<unknown>;
  sendJson(res: http.ServerResponse, status: number, body: unknown): void;
  sendActionError(res: http.ServerResponse, err: unknown): void;
}

/**
 * TASK-S.6b：真机预览启动 / 停止 / 查询。
 * POST /api/preview/real/start|stop ；GET /api/preview/real/status?contract_id=
 */
export async function handlePreviewRoutes(
  host: PreviewRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
  pathname: string,
  parsedUrl: URL,
): Promise<void> {
  try {
    if (pathname === "/api/preview/real/status") {
      if (method !== "GET") {
        host.sendJson(res, 405, { error: "Method not allowed" });
        return;
      }
      const contractId = (
        parsedUrl.searchParams.get("contract_id") ?? ""
      ).trim();
      if (!contractId) {
        host.sendJson(res, 400, {
          error: "contract_id_required",
          message: "需要 contract_id",
        });
        return;
      }
      const handle = host.previews.getRealPreviewHandle(contractId);
      host.sendJson(res, 200, {
        contract_id: contractId,
        url: handle?.url ?? null,
        port: handle?.port ?? null,
        status: handle ? "RUNNING" : "STOPPED",
        owned: handle?.owned ?? false,
        updated_at: new Date().toISOString(),
      });
      return;
    }

    if (method !== "POST") {
      host.sendJson(res, 405, { error: "Method not allowed" });
      return;
    }

    let body: {
      contract_id?: unknown;
      attach_url?: unknown;
      root_dir?: unknown;
      stub?: unknown;
      title?: unknown;
    };
    try {
      body = (await host.readJsonBody(req)) as typeof body;
    } catch (err) {
      host.sendJson(res, 400, {
        error: "invalid_json",
        message: (err as Error).message,
      });
      return;
    }

    const contractId =
      typeof body.contract_id === "string" ? body.contract_id.trim() : "";
    if (!contractId) {
      host.sendJson(res, 400, {
        error: "contract_id_required",
        message: "contract_id 不能为空",
      });
      return;
    }

    if (pathname === "/api/preview/real/stop") {
      const payload = await host.previews.stopRealPlaytest(contractId);
      host.sendJson(res, 200, payload);
      return;
    }

    // start
    const loaded = host.orchestrator.getStore().getWithMigration(contractId);
    const title =
      typeof body.title === "string"
        ? body.title
        : loaded?.contract.intent?.title;
    const attachUrl =
      typeof body.attach_url === "string" ? body.attach_url.trim() : undefined;
    const rootDir =
      typeof body.root_dir === "string" ? body.root_dir.trim() : undefined;
    const worktreeDir =
      typeof (body as { worktree_dir?: unknown }).worktree_dir === "string"
        ? String((body as { worktree_dir?: unknown }).worktree_dir).trim()
        : undefined;
    // TASK-L.5：有 Worktree 时走应用/静态探测，不再默写占位桩；
    // 仅显式 stub:true 或无 Worktree 时才落桩页。
    let worktreeExists = false;
    if (worktreeDir) {
      worktreeExists = fs.existsSync(worktreeDir);
    } else {
      try {
        worktreeExists = fs.existsSync(
          getWorktreePath(host.repoRoot, contractId),
        );
      } catch {
        worktreeExists = false;
      }
    }
    const stubExplicit = body.stub === true;
    const stubFallback =
      !stubExplicit &&
      attachUrl === undefined &&
      (rootDir === undefined || rootDir === "") &&
      !worktreeExists;
    const stub = stubExplicit || stubFallback;

    const payload = await host.previews.startRealPlaytest({
      contractId,
      stub,
      ...(attachUrl ? { attachUrl } : {}),
      ...(rootDir ? { rootDir } : {}),
      ...(worktreeDir ? { worktreeDir } : {}),
      ...(title ? { title } : {}),
    });
    const plain =
      payload.status === "ERROR"
        ? (payload.message ?? NO_PREVIEW_PLAIN_MESSAGE)
        : stub
          ? "真机预览已启动（试玩桩）。可在中栏试玩，或点「在浏览器打开」。"
          : "真机预览已挂载。可在中栏试玩，或点「在浏览器打开」。";
    host.sendJson(res, payload.status === "ERROR" ? 200 : 200, {
      ...payload,
      plain_summary: plain,
      suggest_viewport: "playtest",
    });
  } catch (err) {
    host.sendActionError(res, err);
  }
}
