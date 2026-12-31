import type http from "node:http";
import { verifySessionToken } from "../core/session-token";

function bearerToken(req: http.IncomingMessage): string | null {
  const authHeader = req.headers.authorization;
  return typeof authHeader === "string" && authHeader.startsWith("Bearer ")
    ? authHeader.slice("Bearer ".length).trim()
    : null;
}

/**
 * HTTP API 仅接受 Authorization: Bearer（非浏览器客户端可用）。
 * 绝不接受 ?token= query（规范 TASK-D.1 FAIL：query 会进入访问日志与浏览器历史）
 * 注意：受限 mcpToken 绝不能通过本方法，严格限制在 /api/mcp 端点，杜绝 Worker 越权访问控制台 API
 */
export function isAuthorizedRequest(
  req: http.IncomingMessage,
  sessionToken: string | null,
): boolean {
  return verifySessionToken(bearerToken(req), sessionToken);
}

/**
 * TASK-W.8 / TASK-P1.11: 受管 MCP 端点专用鉴权与权限隔离。
 * 双轨认证（最小权限原则）：
 * 1. Worker 进程凭受限 mcpToken 通行，严格限制在 /api/mcp 路由上调用已声明白名单工具；
 *    严格禁止 mcpToken 越权访问任何管理控制台 API（如 /api/contracts、/api/supervisor 等）。
 * 2. 控制台 / 调试工具凭主 sessionToken 亦可通行。
 */
export function isMcpAuthorizedRequest(
  req: http.IncomingMessage,
  mcpToken: string | null,
  sessionToken: string | null,
): boolean {
  const headerToken = bearerToken(req);
  if (!headerToken) return false;
  if (mcpToken && verifySessionToken(headerToken, mcpToken)) {
    return true;
  }
  return verifySessionToken(headerToken, sessionToken);
}
