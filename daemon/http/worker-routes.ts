import type http from "node:http";
import { workerRegistrationHttpStatus } from "./worker-registration-status";
import { WorkerRegistrationError } from "../worker/verify/worker-registration";
import type { WorkerRegistrationRuntime } from "../worker/worker-registration-runtime";

export interface WorkerRouteHost {
  workers: WorkerRegistrationRuntime;
  sendJson(res: http.ServerResponse, status: number, body: unknown): void;
  readJsonBody(req: http.IncomingMessage): Promise<unknown>;
}

/** TASK-W.7：Worker 自助注册 / 探测的 HTTP 入口 */
export async function handleWorkerRoutes(
  host: WorkerRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
  pathname: string,
): Promise<void> {
  const match = /^\/api\/workers(?:\/([^/]+))?(?:\/(verify))?$/.exec(pathname);
  if (match === null) {
    host.sendJson(res, 404, { error: "Not Found" });
    return;
  }
  const rawId = match[1];
  const adapterId = rawId === undefined ? null : decodeURIComponent(rawId);
  const isVerify = match[2] === "verify";

  try {
    const service = host.workers.service();

    if (method === "GET" && adapterId === null) {
      host.sendJson(res, 200, { workers: service.list() });
      return;
    }
    if (method === "GET" && adapterId !== null && !isVerify) {
      host.sendJson(res, 200, service.get(adapterId));
      return;
    }
    if (method === "POST" && adapterId === null) {
      const body = await host.readJsonBody(req);
      host.sendJson(res, 201, service.register(body));
      return;
    }
    if (method === "POST" && adapterId !== null && isVerify) {
      const body = (await host.readJsonBody(req)) as {
        target_mode?: unknown;
      };
      const target = body.target_mode ?? "SANDBOX_ENFORCED";
      if (target !== "SANDBOX_ENFORCED" && target !== "GATEWAY_ENFORCED") {
        host.sendJson(res, 400, {
          error: `target_mode 只能是 SANDBOX_ENFORCED / GATEWAY_ENFORCED（收到 ${String(target)}）`,
          code: "E_PROBE_TARGET_INVALID",
        });
        return;
      }
      const outcome = await service.verify(adapterId, {
        target_mode: target,
      });
      host.sendJson(res, 200, outcome);
      return;
    }
    host.sendJson(res, 405, { error: "Method Not Allowed" });
  } catch (err) {
    if (err instanceof WorkerRegistrationError) {
      host.sendJson(res, workerRegistrationHttpStatus(err.code), {
        error: err.message,
        code: err.code,
        message: err.message,
      });
      return;
    }
    host.sendJson(res, 500, {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
