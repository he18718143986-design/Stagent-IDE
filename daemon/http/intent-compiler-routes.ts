import type http from "node:http";
import { appendDaemonLog } from "../core/debug-log";
import type { IntentCompilerService } from "../supervisor/intent-compiler/service";

export interface IntentCompilerRouteHost {
  readonly repoRoot: string;
  readonly intentCompiler: IntentCompilerService;
  sendJson(res: http.ServerResponse, status: number, body: unknown): void;
}

/**
 * TASK-P1.33：`GET /api/supervisor/intent/status` —— 只读编译状态。
 * 不写盘、无副作用；宿主未创建时返回空闲态（不为此新建宿主）。
 */
export function handleIntentCompilerStatusRoute(
  host: IntentCompilerRouteHost,
  res: http.ServerResponse,
  method: string,
): void {
  if (method !== "GET") {
    host.sendJson(res, 405, { error: "Method not allowed" });
    return;
  }
  const compiler = host.intentCompiler.getHost();
  if (!compiler) {
    host.sendJson(res, 200, {
      host_ready: false,
      status: null,
      failure_count: 0,
      last_failure: null,
      pending_turns: 0,
      in_flight: false,
      retry_available: false,
      banner: null,
    });
    return;
  }
  host.sendJson(res, 200, {
    host_ready: true,
    ...compiler.getCompilerStatus(),
  });
}

/**
 * TASK-P1.33：`POST /api/supervisor/intent/retry` —— 显式同批重试。
 * 不登记回合；返回是否受理与原因（受理≠成功，结果经 status 读取）。
 */
export function handleIntentCompilerRetryRoute(
  host: IntentCompilerRouteHost,
  res: http.ServerResponse,
  method: string,
): void {
  if (method !== "POST") {
    host.sendJson(res, 405, { error: "Method not allowed" });
    return;
  }
  const compiler = host.intentCompiler.getHost();
  if (!compiler) {
    host.sendJson(res, 200, { accepted: false, reason: "no_pending" });
    return;
  }
  let result;
  try {
    result = compiler.retryPending();
  } catch (err) {
    host.sendJson(res, 500, {
      error: "intent_retry_failed",
      message: (err as Error).message,
    });
    return;
  }
  if (result.accepted) {
    try {
      appendDaemonLog(host.repoRoot, {
        kind: "intent_compiler",
        detail: { kind: "compiler_retry_from_api", reason: result.reason },
      });
    } catch {
      /* 日志失败不影响重试 */
    }
  }
  host.sendJson(res, 200, {
    ...result,
    status: compiler.getCompilerStatus(),
  });
}
