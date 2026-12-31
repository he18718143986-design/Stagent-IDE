import type http from "node:http";
import type { DaemonFacade } from "../daemon-facade";
import { appendDaemonLog, newRequestId } from "../core/debug-log";
import { isLocalHostAuthority, isLocalOrigin } from "../core/session-token";
import {
  DEMO_ORIGIN_FORBIDDEN,
  isDemoPreviewOrigin,
} from "../../src/lib/ipc/demo-origin";
import {
  isRealPreviewOrigin,
  REAL_ORIGIN_FORBIDDEN,
} from "../../src/lib/ipc/real-preview-origin";
import { tryServeConsoleStatic } from "../console/static-host";
import { isNonceProbePath } from "../pipeline/sandbox-witness-nonce-http";
import { execGit } from "../git/worktree-manager";
import { readSchemeLedger } from "../supervisor/intent-compiler/scheme-ledger-store";
import { projectSchemeAcceptance } from "../supervisor/intent-compiler/acceptance-projection";
import { projectSchemeMidpane } from "../supervisor/intent-compiler/scheme-midpane-projection";
import type { DaemonStatusResponse } from "../server-options";
import { handleRfiRoutes } from "../rfi/rfi-routes";
import { handleContractRoutes } from "./contract-routes";
import { handleDesignRoutes } from "./design-routes";
import { handleReleaseRoutes } from "./release-routes";
import { handleWorkerRoutes } from "./worker-routes";
import { handleNonceProbeRoute } from "./nonce-routes";
import { handleRepoRoutes } from "./repo-routes";
import { handleProjectRoutes } from "./project-routes";
import { handleWorktreeFilesRoute } from "./worktree-files-routes";
import { handlePlaytestRoutes } from "./playtest-routes";
import { handleVaultRoutes } from "./vault-routes";
import { handlePreviewRoutes } from "./preview-routes";
import {
  handleDesktopCreateEmptyProjectRoute,
  handleDesktopPickFolderRoute,
  handleRecentProjectsRoute,
  handleSessionRelaunchRoute,
} from "./desktop-routes";
import { handleTaskGraphRoutes } from "./graph-routes";
import {
  handleSchemeBacklinkPreviewRoute,
  handleSchemeSnapshotRoute,
  handleScopePreflightRoute,
} from "./scheme-routes";
import { handleSupervisorDraftRoute } from "./supervisor-draft-routes";
import { handleSupervisorPrototypeRoute } from "./prototype-routes";
import {
  handleClientEventsRoute,
  handleSchemeTurnRegisterRoute,
  handleSupervisorJourneyRoute,
  handleSurfaceLogRoute,
} from "./journey-routes";
import { handleSupervisorDisputeRoute } from "./dispute-routes";
import {
  handleIntentCompilerStatusRoute,
  handleIntentCompilerRetryRoute,
} from "./intent-compiler-routes";
import {
  handleBaselineRoute,
  handleRecordsRoute,
} from "./records-baseline-routes";
import { handleProtectionRoutes } from "./protection-routes";
import { handleChatRoutes } from "./chat-routes";

type HttpRouteHost = Pick<
  DaemonFacade,
  | "activeContracts"
  | "consolePublicDir"
  | "getPresentationSnapshot"
  | "host"
  | "isAuthorized"
  | "isMcpAuthorized"
  | "isStopping"
  | "mcpServer"
  | "orchestrator"
  | "port"
  | "repoRoot"
  | "sendJson"
  | "stop"
  | "version"
>;

export async function handleHttpRequestRoute(
  host: HttpRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<void> {
  // Host 头必须是回环地址（DNS Rebinding 防线，与 WS Upgrade 同理）
  if (!isLocalHostAuthority(req.headers.host)) {
    host.sendJson(res, 403, { error: "Forbidden" });
    return;
  }

  // TASK-S.4 / §4.4 P-16：Demo 预览来源一律 403，必须放在 CORS 放行之前。
  // 原因：isLocalOrigin 只校验主机名，会把 http://127.0.0.1:4100 当成本地合法来源，
  // 一旦先走 CORS 分支，Demo iframe 就拿到了跨源读响应的通行证。
  if (isDemoPreviewOrigin(req.headers.origin)) {
    host.sendJson(res, 403, {
      error: "Forbidden",
      code: DEMO_ORIGIN_FORBIDDEN,
    });
    return;
  }
  if (isRealPreviewOrigin(req.headers.origin)) {
    host.sendJson(res, 403, {
      error: "Forbidden",
      code: REAL_ORIGIN_FORBIDDEN,
    });
    return;
  }

  const parsedUrl = new URL(req.url ?? "/", `http://${host.host}`);
  const pathname = parsedUrl.pathname;
  const method = req.method ?? "GET";

  // TASK-C.17：API 请求默认 JSONL（静态资源跳过）
  const requestId = newRequestId();
  (
    req as http.IncomingMessage & { stagentRequestId?: string }
  ).stagentRequestId = requestId;
  const startedAt = Date.now();
  const shouldLogHttp =
    pathname.startsWith("/api/") ||
    pathname === "/health" ||
    pathname === "/api/status";
  if (shouldLogHttp) {
    res.on("finish", () => {
      try {
        appendDaemonLog(host.repoRoot, {
          kind: "http",
          requestId,
          route: `${method} ${pathname}`,
          code: String(res.statusCode),
          duration_ms: Date.now() - startedAt,
        });
      } catch {
        /* ignore */
      }
    });
  }

  // /api/mcp 自行执行严格 CORS allowlist 与 OPTIONS 403；不得被全局环回 CORS/OPTIONS 短路
  const isMcpRoute =
    pathname === "/api/mcp" || pathname.startsWith("/api/mcp/");
  if (!isMcpRoute) {
    // 本地控制台跨端口访问（Vite dev server）所需的 CORS；仅放行回环来源
    const origin = req.headers.origin;
    if (origin && isLocalOrigin(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader(
        "Access-Control-Allow-Headers",
        "authorization,content-type",
      );
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    }
    if (method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
  }

  // AUTH-03：最小化未鉴权存活探针，不暴露 pid/port/repoRoot/currentBranch/activeContracts
  if (method === "GET" && pathname === "/health") {
    host.sendJson(res, 200, {
      status: host.isStopping ? "stopping" : "ok",
    });
    return;
  }

  // AUTH-03：完整运行状态仅对已鉴权会话开放
  if (method === "GET" && pathname === "/api/status") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    const branchRes = await execGit(
      ["rev-parse", "--abbrev-ref", "HEAD"],
      host.repoRoot,
    ).catch(() => null);
    const payload: DaemonStatusResponse = {
      status: host.isStopping ? "stopping" : "ok",
      version: host.version,
      pid: process.pid,
      port: host.port ?? 0,
      repoRoot: host.repoRoot,
      currentBranch:
        branchRes?.exitCode === 0 ? branchRes.stdout || null : null,
      uptime: process.uptime(),
      activeContracts: [...host.activeContracts],
    };
    host.sendJson(res, 200, payload);
    return;
  }

  // AUTH-03：无钥匙一键重开已停用（返回 410 Gone，绝不签发/暴露 Token）
  if (pathname === "/api/session/relaunch") {
    handleSessionRelaunchRoute(host, req, res, method);
    return;
  }

  if (method === "GET" && pathname === "/api/state") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    // 返回持久化快照本身，前端据此在首帧前也能还原界面
    host.sendJson(res, 200, host.getPresentationSnapshot());
    return;
  }

  // TASK-W.6：配置面只读诊断——列出已注册 Worker 适配器。
  // 沿用既有鉴权，不新增豁免、不削弱任何既有端点。
  // TASK-W.9b：dispatchable 与 requireControlledDispatch 门禁判定严格同源，
  // 不再硬编码 GATEWAY_ENFORCED，解决 W.7 挂账中的口径分叉。
  if (method === "GET" && pathname === "/api/adapters") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    const adapters = host.orchestrator
      .listRegisteredAdapters()
      .map((entry) => ({
        adapter_id: entry.declaration.adapter_id,
        control_mode: entry.control_mode,
        kind: entry.adapter.kind,
        dispatchable: host.orchestrator.isAdapterDispatchable(
          entry.declaration.adapter_id,
        ),
      }));
    host.sendJson(res, 200, { adapters });
    return;
  }

  // TASK-W.7：Worker 自助注册 / 探测升格。
  // 沿用既有鉴权（不新增豁免）：注册与探测都会落盘，必须与其它写接口同权限。
  if (pathname === "/api/workers" || pathname.startsWith("/api/workers/")) {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    await handleWorkerRoutes(host, req, res, method, pathname);
    return;
  }

  if (await handleRepoRoutes(host, req, res, method, pathname, parsedUrl)) {
    return;
  }
  if (await handleProjectRoutes(host, req, res, method, pathname, parsedUrl)) {
    return;
  }

  // TASK-J.19：DN-2「可以/不行」设计依赖入口（命名空间 /api/design/*）
  if (pathname === "/api/design" || pathname.startsWith("/api/design/")) {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    await handleDesignRoutes(host, req, res, method, pathname);
    return;
  }

  // TASK-P1.18：Nonce 验收 / 运维探口（签发 / 消费 / 查询）。
  // 仅主 sessionToken（isAuthorized）；受限 mcpToken 不得越权访问。
  if (isNonceProbePath(pathname)) {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    await handleNonceProbeRoute(host, req, res, method, pathname);
    return;
  }

  // TASK-W.8：受管 MCP HTTP 端点（供 Worker 在 --strict-mcp-config 下挂接）
  if (pathname === "/api/mcp" || pathname.startsWith("/api/mcp/")) {
    if (method !== "OPTIONS" && !host.isMcpAuthorized(req)) {
      host.sendJson(res, 401, {
        error: "Unauthorized",
        message: "Bearer session or MCP token required",
      });
      return;
    }
    await host.mcpServer.handleHttpRequest(req, res);
    return;
  }

  // TASK-L.15：发布生命周期
  if (pathname === "/api/releases" || pathname.startsWith("/api/releases/")) {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    await handleReleaseRoutes(host, req, res, method, pathname);
    return;
  }

  if (await handlePlaytestRoutes(host, req, res, method, pathname, parsedUrl)) {
    return;
  }
  if (await handleVaultRoutes(host, req, res, method, pathname)) {
    return;
  }

  // TASK-C.14：项目现状基线档案
  if (pathname.startsWith("/api/records")) {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    await handleRecordsRoute(host, req, res, method, pathname);
    return;
  }

  if (pathname.startsWith("/api/baseline")) {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    await handleBaselineRoute(host, req, res, method, pathname);
    return;
  }

  if (pathname.startsWith("/api/graph")) {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    await handleTaskGraphRoutes(host, req, res, method, parsedUrl);
    return;
  }

  if (pathname === "/api/supervisor/dispute") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    await handleSupervisorDisputeRoute(host, req, res, method);
    return;
  }

  if (pathname === "/api/supervisor/scheme-acceptance") {
    // 只读投影（挂账⑬ 方案 A）：不写盘，沿既有 Bearer 鉴权。
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    if (method !== "GET") {
      host.sendJson(res, 405, { error: "Method not allowed" });
      return;
    }
    host.sendJson(
      res,
      200,
      projectSchemeAcceptance(readSchemeLedger(host.repoRoot)),
    );
    return;
  }

  if (
    pathname === "/api/supervisor/intent/status" ||
    pathname === "/api/supervisor/intent/retry"
  ) {
    // TASK-P1.33：编译状态只读 / 显式同批重试；沿既有 Bearer 鉴权。
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    if (pathname === "/api/supervisor/intent/status") {
      handleIntentCompilerStatusRoute(host, res, method);
    } else {
      handleIntentCompilerRetryRoute(host, res, method);
    }
    return;
  }

  if (pathname === "/api/supervisor/scheme-midpane") {
    // TASK-J.22a：中栏只读投影；不写盘、无副作用、不触发封存。
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    if (method !== "GET") {
      host.sendJson(res, 405, { error: "Method not allowed" });
      return;
    }
    host.sendJson(
      res,
      200,
      projectSchemeMidpane(readSchemeLedger(host.repoRoot)),
    );
    return;
  }

  if (pathname === "/api/supervisor/surface-log") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    await handleSurfaceLogRoute(host, req, res, method);
    return;
  }

  if (
    pathname === "/api/preview/real/start" ||
    pathname === "/api/preview/real/stop" ||
    pathname === "/api/preview/real/status"
  ) {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    await handlePreviewRoutes(host, req, res, method, pathname, parsedUrl);
    return;
  }

  if (pathname === "/api/desktop/pick-folder") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    handleDesktopPickFolderRoute(host, req, res, method, pathname);
    return;
  }

  if (pathname === "/api/desktop/create-empty-project") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    await handleDesktopCreateEmptyProjectRoute(
      host,
      req,
      res,
      method,
      pathname,
    );
    return;
  }

  if (pathname.startsWith("/api/recent-projects")) {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    await handleRecentProjectsRoute(host, req, res, method, pathname);
    return;
  }

  if (pathname === "/api/supervisor/prototype") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    await handleSupervisorPrototypeRoute(host, req, res, method, parsedUrl);
    return;
  }

  if (pathname === "/api/supervisor/journey") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    await handleSupervisorJourneyRoute(host, req, res, method, parsedUrl);
    return;
  }

  if (pathname === "/api/supervisor/turns") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    await handleSchemeTurnRegisterRoute(host, req, res, method);
    return;
  }

  // TASK-C.17：前端轻量 UI trace → 同日志体系
  if (pathname === "/api/client-events") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    await handleClientEventsRoute(host, req, res, method);
    return;
  }

  if (pathname === "/api/supervisor/scheme/backlink-preview") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    await handleSchemeBacklinkPreviewRoute(host, req, res, method);
    return;
  }

  if (pathname === "/api/supervisor/scheme/freeze") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    await handleSchemeSnapshotRoute(host, req, res, method, parsedUrl);
    return;
  }

  if (pathname === "/api/supervisor/scope/preflight") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    await handleScopePreflightRoute(host, req, res, method);
    return;
  }

  if (pathname === "/api/supervisor/draft") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    await handleSupervisorDraftRoute(host, req, res, method);
    return;
  }

  if (pathname === "/api/worktree/files") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    await handleWorktreeFilesRoute(host, req, res, method, parsedUrl);
    return;
  }

  if (pathname.startsWith("/api/protection")) {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    await handleProtectionRoutes(host, req, res, method, pathname);
    return;
  }

  if (pathname.startsWith("/api/chat")) {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    await handleChatRoutes(host, req, res, method, pathname);
    return;
  }

  if (pathname === "/api/rfis" || pathname.startsWith("/api/rfis/")) {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    await handleRfiRoutes(host, req, res, method, pathname);
    return;
  }

  if (pathname.startsWith("/api/contracts")) {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, {
        error: "Unauthorized",
        message: "Bearer session token required",
      });
      return;
    }
    await handleContractRoutes(host, req, res, method, pathname);
    return;
  }

  if (method === "POST" && pathname === "/api/shutdown") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    host.sendJson(res, 200, { status: "shutting_down" });
    // Asynchronously initiate graceful shutdown without blocking response
    setImmediate(() => {
      host.stop().catch((err) => {
        console.error("[Stagent Daemon] Error during shutdown:", err);
      });
    });
    return;
  }

  // TASK-D.1b：API 未命中时尝试同源托管控制台静态资源（dist/public）
  const staticResult = tryServeConsoleStatic(req, res, host.consolePublicDir);
  if (staticResult.served) {
    return;
  }

  host.sendJson(res, 404, {
    error: "Not Found",
    path: pathname,
  });
}
