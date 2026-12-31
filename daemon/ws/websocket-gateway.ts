import type http from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import {
  createFrame,
  isClientToServerAllowed,
  isIpcFrame,
  MAX_FRAME_BYTES,
  WS_CLOSE_UNAUTHORIZED,
  type AuthPayload,
  type IpcFrameType,
} from "../../src/lib/ipc/frames";
import { isDemoPreviewOrigin } from "../../src/lib/ipc/demo-origin";
import { isRealPreviewOrigin } from "../../src/lib/ipc/real-preview-origin";
import {
  isLocalHostAuthority,
  isLocalOrigin,
  verifySessionToken,
} from "../core/session-token";

export interface WebSocketGatewayOptions {
  authTimeoutMs: number;
  maxConnectionsPerWindow: number;
  connectionWindowMs: number;
  maxClients: number;
  getSessionToken: () => string | null;
  onAuthenticated?: (ws: WebSocket) => void;
}

/**
 * WebSocket 传输层：升级握手（Host → Origin → 限流 → 并发上限）、
 * 首帧 AUTH 鉴权、帧方向门禁、PING/PONG 心跳与广播。
 * 鉴权顺序保持不可调换：Host → Origin → Rate Limit → AUTH 首帧。
 */
export class WebSocketGateway {
  private wss: WebSocketServer | null = null;
  private clients: Set<WebSocket> = new Set();
  private heartbeatTimer: NodeJS.Timeout | null = null;
  /** 单 IP 新建连接的时间戳滑窗（速率限制） */
  private connectionWindows: Map<string, number[]> = new Map();

  constructor(private readonly options: WebSocketGatewayOptions) {}

  /** 创建 ws 服务并挂接连接处理；在 HTTP Server 创建之前调用。 */
  createServer(): void {
    // 规范 TASK-D.1 G-12：单连接帧大小硬上限 2MB（ws 超限自动以 1009 关闭）
    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_FRAME_BYTES,
    });
    this.wss.on("connection", (ws) => {
      this.handleConnection(ws);
    });
  }

  private rejectUpgrade(
    socket: import("node:net").Socket,
    status: number,
    message: string,
  ): void {
    socket.write(
      `HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
    );
    socket.destroy();
  }

  handleUpgrade(
    req: http.IncomingMessage,
    socket: import("node:net").Socket,
    head: Buffer,
  ): void {
    // Host 头必须是回环地址（DNS Rebinding 防线：重绑定后请求不带 Origin，
    // 唯一可靠的判别是 Host 头）
    if (!isLocalHostAuthority(req.headers.host)) {
      this.rejectUpgrade(socket, 403, "Forbidden");
      return;
    }

    // Origin 校验仍在 Upgrade 阶段硬阻断（防跨站 WS 劫持）
    const origin = req.headers.origin;
    // Demo 预览来源额外拦截：sandbox iframe 的 "null" 源与 4100~4110 端口
    if (isDemoPreviewOrigin(origin) || isRealPreviewOrigin(origin)) {
      this.rejectUpgrade(socket, 403, "Forbidden");
      return;
    }
    if (!isLocalOrigin(origin)) {
      this.rejectUpgrade(socket, 403, "Forbidden");
      return;
    }

    // 连接速率限制（G-12 防 DoS）：单 IP 滑窗计数，超限拒绝
    const remote = req.socket.remoteAddress ?? "unknown";
    const now = Date.now();
    const windowStart = now - this.options.connectionWindowMs;
    const recent = (this.connectionWindows.get(remote) ?? []).filter(
      (t) => t >= windowStart,
    );
    if (recent.length >= this.options.maxConnectionsPerWindow) {
      this.connectionWindows.set(remote, recent);
      this.rejectUpgrade(socket, 429, "Too Many Requests");
      return;
    }
    recent.push(now);
    this.connectionWindows.set(remote, recent);

    // 并发客户端总数上限
    if (this.clients.size >= this.options.maxClients) {
      this.rejectUpgrade(socket, 503, "Service Unavailable");
      return;
    }

    // 注意：此处不再读取 Authorization 头或 ?token= query。
    // 浏览器原生 WebSocket 无法携带自定义头；query 中的 Token 会进入
    // 访问日志与历史记录。鉴权统一在连接建立后的第一帧 AUTH 完成，
    // 失败 / 超时均以 4401（WS_CLOSE_UNAUTHORIZED）断开。
    if (!this.wss) {
      this.rejectUpgrade(socket, 503, "Service Unavailable");
      return;
    }

    this.wss.handleUpgrade(req, socket, head, (ws) => {
      this.wss?.emit("connection", ws, req);
    });
  }

  private handleConnection(ws: WebSocket): void {
    type TrackedSocket = WebSocket & {
      lastSeen?: number;
      authenticated?: boolean;
    };
    const tracked = ws as TrackedSocket;
    this.clients.add(ws);
    tracked.lastSeen = Date.now();
    tracked.authenticated = false;

    const sendError = (code: string, message: string): void => {
      ws.send(JSON.stringify(createFrame("ERROR", { code, message })));
    };
    const rejectUnauthorized = (reason: string): void => {
      sendError("E_UNAUTHORIZED", reason);
      ws.close(WS_CLOSE_UNAUTHORIZED, "Unauthorized");
    };

    // 首帧 AUTH 超时：未在时限内完成鉴权即断开
    const authTimer = setTimeout(() => {
      if (!tracked.authenticated) {
        rejectUnauthorized("AUTH frame required within auth timeout");
      }
    }, this.options.authTimeoutMs);
    authTimer.unref?.();

    ws.on("message", (raw) => {
      tracked.lastSeen = Date.now();
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw.toString());
      } catch {
        sendError("INVALID_FRAME", "Frame must be valid JSON");
        if (!tracked.authenticated) {
          ws.close(WS_CLOSE_UNAUTHORIZED, "Unauthorized");
        }
        return;
      }

      if (!isIpcFrame(parsed)) {
        sendError("UNKNOWN_FRAME_TYPE", "Unsupported frame type");
        if (!tracked.authenticated) {
          ws.close(WS_CLOSE_UNAUTHORIZED, "Unauthorized");
        }
        return;
      }

      // 未鉴权连接：唯一合法帧是 AUTH，其余一律以 4401 断开
      if (!tracked.authenticated) {
        if (parsed.type !== "AUTH") {
          rejectUnauthorized("First frame must be AUTH");
          return;
        }
        const payload = parsed.payload as Partial<AuthPayload> | undefined;
        const token = typeof payload?.token === "string" ? payload.token : null;
        if (!verifySessionToken(token, this.options.getSessionToken())) {
          rejectUnauthorized("Invalid session token");
          return;
        }
        tracked.authenticated = true;
        clearTimeout(authTimer);
        ws.send(JSON.stringify(createFrame("AUTH_OK")));
        // TASK-D.3：鉴权通过即回放持久化展示态，前端无需再拉一次接口
        this.options.onAuthenticated?.(ws);
        return;
      }

      // 已鉴权连接：帧方向门禁（§6.1 帧字典的收发方约束）。
      // 客户端只允许发送 direction 含 client->server 的帧（PING、CHAT_EVENT），
      // 伪造 server->client 帧（如 PONG / CONTRACT_UPDATE）拒绝并保持连接。
      if (!isClientToServerAllowed(parsed.type)) {
        sendError(
          "FRAME_DIRECTION_FORBIDDEN",
          `Frame type ${parsed.type} is server->client only`,
        );
        return;
      }

      // 规范 PASS-4：客户端每 5s 发送 PING，服务端立即回 PONG
      if (parsed.type === "PING") {
        ws.send(JSON.stringify(createFrame("PONG")));
      }
    });

    ws.on("close", () => {
      clearTimeout(authTimer);
      this.clients.delete(ws);
    });
    ws.on("error", () => {
      clearTimeout(authTimer);
      this.clients.delete(ws);
    });
  }

  /** 服务端心跳守护：超过 30s 无任何帧的客户端强制断开。 */
  startHeartbeat(): void {
    this.heartbeatTimer = setInterval(() => {
      for (const client of this.clients) {
        const lastSeen = (client as WebSocket & { lastSeen?: number }).lastSeen;
        if (lastSeen && Date.now() - lastSeen > 30_000) {
          client.terminate();
        }
      }
    }, 15_000);
    this.heartbeatTimer.unref?.();
  }

  stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  /** 广播任意协议帧（仅已鉴权客户端），返回成功发送的客户端数 */
  broadcast<T>(type: IpcFrameType, payload?: T): number {
    if (!this.wss) return 0;
    const frame = createFrame(type, payload);
    const serialized = JSON.stringify(frame);
    let sent = 0;
    for (const client of this.clients) {
      const tracked = client as WebSocket & { authenticated?: boolean };
      if (tracked.authenticated !== true) continue;
      if (client.readyState === WebSocket.OPEN) {
        client.send(serialized);
        sent += 1;
      }
    }
    return sent;
  }

  getClientCount(): number {
    return this.clients.size;
  }

  /** 停机路径：关闭全部客户端、清空限流窗口并关闭 ws 服务。 */
  closeAll(): void {
    for (const client of this.clients) {
      try {
        client.close(1001, "daemon stopping");
      } catch {
        client.terminate();
      }
    }
    this.clients.clear();
    this.connectionWindows.clear();
    this.wss?.close();
    this.wss = null;
  }

  /** 启动失败回滚：仅关闭 ws 服务并清理心跳定时器（与既有回滚顺序一致）。 */
  rollbackAfterStartFailure(): void {
    this.wss?.close();
    this.wss = null;
    this.stopHeartbeat();
  }
}
