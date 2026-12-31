import type http from "node:http";
import fs from "node:fs";
import path from "node:path";
import type { PickFolderResult } from "../desktop/macos-folder-picker";
import { createEmptyProject } from "../desktop/create-empty-project";
import {
  isRecentProjectPath,
  readRecentProjects,
  recordRecentProject,
} from "../core/recent-projects";
import {
  buildWorkspaceLaunchUrl,
  ensureWorkspaceSession,
} from "../core/open-workspace";
import { PidLockError } from "../core/pid-lock";

export interface DesktopRouteHost {
  readonly repoRoot: string;
  readonly port: number | null;
  getSessionToken(): string | null;
  pickFolder(): PickFolderResult;
  readJsonBody(req: http.IncomingMessage): Promise<unknown>;
  sendJson(res: http.ServerResponse, status: number, body: unknown): void;
}

/**
 * AUTH-03：无钥匙一键重开已停用（方案 A）。
 * 禁止通过未鉴权 HTTP 端点返回携带主 sessionToken 的 launchUrl；
 * 用户需通过本机 CLI（npx tsx bin/stagent.ts open <repoPath>）重新打开。
 */
export function handleSessionRelaunchRoute(
  host: DesktopRouteHost,
  _req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
): void {
  if (method !== "POST") {
    host.sendJson(res, 405, { error: "Method not allowed" });
    return;
  }
  host.sendJson(res, 410, {
    error:
      "已停用无钥匙一键重开。请在本机终端执行 npx tsx bin/stagent.ts open <项目路径> 重新打开。",
    code: "E_SESSION_RELAUNCH_DISABLED",
  });
}

/**
 * TASK-DS.1：macOS 本机助手 · 系统选夹。
 * - POST /api/desktop/pick-folder  → 200 { path } | 200 { cancelled: true }
 *                                   | 501 { code: E_UNSUPPORTED_PLATFORM } | 401
 * 仅返回绝对路径；打开工作区仍走 /api/recent-projects/open（不另起鉴权旁路）。
 * 本切片 ≠ TASK-D.1e 完成；不宣称桌面壳闭环。
 */
export function handleDesktopPickFolderRoute(
  host: DesktopRouteHost,
  _req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
  pathname: string,
): void {
  if (method !== "POST" || pathname !== "/api/desktop/pick-folder") {
    host.sendJson(res, 404, { error: "Not found" });
    return;
  }
  const result = host.pickFolder();
  if (!result.ok && result.code === "E_UNSUPPORTED_PLATFORM") {
    host.sendJson(res, 501, {
      code: "E_UNSUPPORTED_PLATFORM",
      error: result.message,
    });
    return;
  }
  if (!result.ok && result.code === "CANCELLED") {
    host.sendJson(res, 200, { cancelled: true });
    return;
  }
  if (!result.ok) {
    host.sendJson(res, 500, {
      code: result.code,
      error: result.message,
    });
    return;
  }
  // 只回路径；Token 不进本响应；后续 open 仍走已鉴权 recent-projects/open
  host.sendJson(res, 200, { path: result.path });
}

/**
 * TASK-DS.2：macOS 本机助手 · 新建空项目。
 * - POST /api/desktop/create-empty-project
 *     body { parentPath, name }
 *     → 200 { path } | 4xx { code, error } | 501 E_UNSUPPORTED_PLATFORM | 401
 * 只回绝对 path；打开工作区仍走 /api/recent-projects/open（不另起鉴权旁路）。
 * 本切片 ≠ TASK-D.1e 完成；不宣称桌面壳闭环。
 */
export async function handleDesktopCreateEmptyProjectRoute(
  host: DesktopRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
  pathname: string,
): Promise<void> {
  if (method !== "POST" || pathname !== "/api/desktop/create-empty-project") {
    host.sendJson(res, 404, { error: "Not found" });
    return;
  }
  let body: { parentPath?: unknown; name?: unknown };
  try {
    body = (await host.readJsonBody(req)) as {
      parentPath?: unknown;
      name?: unknown;
    };
  } catch (err) {
    host.sendJson(res, 400, { error: (err as Error).message });
    return;
  }
  const parentPath = typeof body.parentPath === "string" ? body.parentPath : "";
  const name = typeof body.name === "string" ? body.name : "";
  const result = createEmptyProject({ parentPath, name });
  if (!result.ok && result.code === "E_UNSUPPORTED_PLATFORM") {
    host.sendJson(res, 501, {
      code: "E_UNSUPPORTED_PLATFORM",
      error: result.message,
    });
    return;
  }
  if (!result.ok) {
    const status = result.code === "E_CREATE_FAILED" ? 500 : 400;
    host.sendJson(res, status, {
      code: result.code,
      error: result.message,
    });
    return;
  }
  // 只回路径；Token 不进本响应；后续 open 仍走已鉴权 recent-projects/open
  host.sendJson(res, 200, { path: result.path });
}

/**
 * TASK-D.1c / C.8c：最近项目列表与打开。
 * - GET  /api/recent-projects
 * - POST /api/recent-projects/open  { path }
 *   · 当前工作区 / 最近列表：一点重开（D.1c）
 *   · 其它已存在的绝对目录：粘贴路径打开（C.8c；仍需 AUTH + 回环）
 *   · 明确不含系统文件夹选择器（D.1e）——DS.1 选夹走独立 /api/desktop/pick-folder，不改写本注释语义为 D.1e 完成
 */
export async function handleRecentProjectsRoute(
  host: DesktopRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
  pathname: string,
): Promise<void> {
  if (method === "GET" && pathname === "/api/recent-projects") {
    // 确保当前工作区也出现在列表（用户首次从本 Daemon 进来时）
    try {
      recordRecentProject(host.repoRoot);
    } catch {
      // ignore
    }
    const items = readRecentProjects();
    host.sendJson(res, 200, { items });
    return;
  }

  if (method === "POST" && pathname === "/api/recent-projects/open") {
    let body: { path?: string };
    try {
      body = (await host.readJsonBody(req)) as { path?: string };
    } catch (err) {
      host.sendJson(res, 400, { error: (err as Error).message });
      return;
    }
    const rawPath = typeof body.path === "string" ? body.path.trim() : "";
    if (!rawPath) {
      host.sendJson(res, 400, { error: "path is required" });
      return;
    }
    const resolved = path.resolve(rawPath);
    // 当前工作区 / 最近列表：D.1c 一点重开；其它路径：C.8c 粘贴打开（须存在且为目录）
    const isCurrent = resolved === host.repoRoot;
    if (!isCurrent && !isRecentProjectPath(resolved)) {
      try {
        if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
          host.sendJson(res, 400, {
            error: `找不到这个文件夹：${resolved}`,
            code: "E_PATH_NOT_FOUND",
          });
          return;
        }
      } catch {
        host.sendJson(res, 400, {
          error: `打不开这个路径：${resolved}`,
          code: "E_PATH_NOT_FOUND",
        });
        return;
      }
    }

    try {
      let port: number;
      let token: string;
      let reused: boolean;
      if (isCurrent) {
        const t = host.getSessionToken();
        if (!t || host.port === null) {
          host.sendJson(res, 503, {
            error: "当前工作台尚未就绪，请稍后再试。",
          });
          return;
        }
        port = host.port;
        token = t;
        reused = true;
      } else {
        const session = await ensureWorkspaceSession(resolved);
        port = session.port;
        token = session.token;
        reused = session.reused;
      }
      const launch = buildWorkspaceLaunchUrl(
        { port, token },
        {
          forceUiUrl: process.env["STAGENT_UI_URL"] !== undefined,
          ...(process.env["STAGENT_UI_URL"]
            ? { uiUrl: process.env["STAGENT_UI_URL"] }
            : {}),
        },
      );
      try {
        recordRecentProject(resolved);
      } catch {
        // ignore
      }
      // 响应含 launchUrl（fragment 带 token）；仅经已鉴权的本机通道返回，日志不打印 token
      host.sendJson(res, 200, {
        path: resolved,
        port,
        reused,
        sameOrigin: launch.sameOrigin,
        uiUrl: launch.uiUrl,
        launchUrl: launch.launchUrl,
      });
    } catch (err) {
      if (err instanceof PidLockError) {
        host.sendJson(res, 409, {
          error: err.message,
          code: err.code,
        });
        return;
      }
      host.sendJson(res, 500, { error: (err as Error).message });
    }
    return;
  }

  host.sendJson(res, 404, { error: "Not found" });
}
