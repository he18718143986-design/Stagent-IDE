import type http from "node:http";
import type { ChatSessionManager } from "../chat/session-manager";
import { ensureRoundStarted } from "../protection/protection-list";
import { ensureCheckpoint } from "../protection/auto-checkpoint";

export interface ChatRouteHost {
  readonly repoRoot: string;
  readonly chat: ChatSessionManager;
  readJsonBody(req: http.IncomingMessage): Promise<unknown>;
  sendJson(res: http.ServerResponse, status: number, body: unknown): void;
}

/** TASK-C.6 右栏会话 REST；流式事件经 WS CHAT_EVENT 推送 */
export async function handleChatRoutes(
  host: ChatRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
  pathname: string,
): Promise<void> {
  try {
    if (method === "GET" && pathname === "/api/chat/adapters") {
      host.sendJson(res, 200, { adapters: host.chat.listAdapters() });
      return;
    }
    if (method === "GET" && pathname === "/api/chat/sessions") {
      host.sendJson(res, 200, { sessions: host.chat.listSessions() });
      return;
    }
    if (method === "POST" && pathname === "/api/chat/sessions") {
      const body = (await host.readJsonBody(req)) as { adapter_id?: string };
      const session = host.chat.createSession(body.adapter_id);
      host.sendJson(res, 201, { session });
      return;
    }
    const m = pathname.match(
      /^\/api\/chat\/sessions\/([A-Za-z0-9_-]+)(?:\/(messages|interrupt))?$/,
    );
    if (m) {
      const id = m[1] ?? "";
      const action = m[2];
      if (method === "GET" && !action) {
        const session = host.chat.getSession(id);
        if (!session) host.sendJson(res, 404, { error: "session not found" });
        else host.sendJson(res, 200, { session });
        return;
      }
      if (method === "POST" && action === "messages") {
        // P.1：本轮开工前必须有快照（快照失败则本轮不开工）
        try {
          ensureRoundStarted(host.repoRoot, "chat");
          await ensureCheckpoint(host.repoRoot);
        } catch (err) {
          host.sendJson(res, 409, {
            error: "E_CHECKPOINT_FAILED",
            message: `快照失败，本轮不开工：${(err as Error).message}`,
          });
          return;
        }
        const body = (await host.readJsonBody(req)) as { text?: string };
        const result = host.chat.send(id, String(body.text ?? ""));
        host.sendJson(res, 202, { result });
        return;
      }
      if (method === "POST" && action === "interrupt") {
        host.sendJson(res, 200, { interrupted: host.chat.interrupt(id) });
        return;
      }
    }
    host.sendJson(res, 404, { error: "Not Found", path: pathname });
  } catch (err) {
    host.sendJson(res, 400, { error: (err as Error).message });
  }
}
