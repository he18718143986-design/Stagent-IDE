import type http from "node:http";
import fs from "node:fs";
import path from "node:path";
import type { IpcFrameType } from "../../src/lib/ipc/frames";
import type { ContractOrchestrator } from "../pipeline/orchestrator";
import {
  decideWrite,
  readFileFor,
  recordViolation,
  SystemPathForbiddenError,
} from "../editor/worktree-files";
import { resolveFileContext } from "./file-context";

export interface WorktreeFilesRouteHost {
  readonly repoRoot: string;
  readonly orchestrator: ContractOrchestrator;
  readJsonBody(req: http.IncomingMessage): Promise<unknown>;
  sendJson(res: http.ServerResponse, status: number, body: unknown): void;
  broadcast<T>(type: IpcFrameType, payload?: T): number;
}

/** TASK-C.3 编辑器读写：保存必须经此端点，越权 403 + GATEWAY_VIOLATION */
export async function handleWorktreeFilesRoute(
  host: WorktreeFilesRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
  url: URL,
): Promise<void> {
  try {
    if (method === "GET") {
      const ctx = resolveFileContext(
        host.repoRoot,
        host.orchestrator,
        url.searchParams.get("contract_id"),
      );
      host.sendJson(
        res,
        200,
        readFileFor(ctx, url.searchParams.get("path") ?? ""),
      );
      return;
    }
    if (method === "POST") {
      const body = (await host.readJsonBody(req)) as {
        path?: string;
        content?: string;
        contract_id?: string;
      };
      if (typeof body.content !== "string") {
        host.sendJson(res, 400, { error: "content is required" });
        return;
      }
      const ctx = resolveFileContext(
        host.repoRoot,
        host.orchestrator,
        body.contract_id,
      );
      const d = decideWrite(ctx, String(body.path ?? ""));
      if (!d.allowed || !d.absolutePath) {
        const violation = {
          at: new Date().toISOString(),
          source: "editor" as const,
          contract_id: body.contract_id ?? null,
          path: String(body.path ?? ""),
          reason: d.reason,
        };
        recordViolation(host.repoRoot, violation);
        host.broadcast("GATEWAY_VIOLATION", violation);
        host.sendJson(res, 403, {
          error: "GATEWAY_VIOLATION",
          reason: d.reason,
        });
        return;
      }
      fs.mkdirSync(path.dirname(d.absolutePath), { recursive: true });
      fs.writeFileSync(d.absolutePath, body.content);
      host.sendJson(res, 200, { path: d.relativePath, saved: true });
      return;
    }
    host.sendJson(res, 405, { error: "Method Not Allowed" });
  } catch (err) {
    if (err instanceof SystemPathForbiddenError) {
      const violation = {
        at: new Date().toISOString(),
        source: "editor" as const,
        contract_id: url.searchParams.get("contract_id"),
        path: url.searchParams.get("path") ?? "",
        reason: err.message,
      };
      try {
        recordViolation(host.repoRoot, violation);
      } catch {
        // ignore audit write failure while still denying access
      }
      host.broadcast("GATEWAY_VIOLATION", violation);
      host.sendJson(res, 403, {
        error: err.code,
        message: err.message,
      });
      return;
    }
    host.sendJson(res, 400, { error: (err as Error).message });
  }
}
