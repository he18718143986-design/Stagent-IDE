import type http from "node:http";
import fs from "node:fs";
import path from "node:path";
import {
  buildMinimalPrototypeDemo,
  confirmDemoPrototype,
  readDemoConfirm,
  writePrototype,
} from "../supervisor/demo/prototypes";
import {
  buildStudioManagerDemo,
  isStudioManagerIntent,
} from "../supervisor/demo/studio-manager-demo";
import {
  buildPersonalTasksDemo,
  isPersonalTasksIntent,
} from "../supervisor/demo/personal-tasks-demo";
import {
  buildSmallShopDemo,
  isSmallShopIntent,
} from "../supervisor/demo/small-shop-demo";
import type { PreviewService } from "../supervisor/preview/daemon-preview-service";

export interface PrototypeRouteHost {
  readonly repoRoot: string;
  readonly previews: PreviewService;
  readJsonBody(req: http.IncomingMessage): Promise<unknown>;
  sendJson(res: http.ServerResponse, status: number, body: unknown): void;
}

/**
 * TASK-C.11b：创建 / 确认 `.stagent/prototypes/<id>/` Demo，并启动隔离预览。
 * GET：查询确认态；POST action=create|confirm。
 */
export async function handleSupervisorPrototypeRoute(
  host: PrototypeRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
  url: URL,
): Promise<void> {
  if (method === "GET") {
    const id = url.searchParams.get("prototype_id") ?? undefined;
    const rec = readDemoConfirm(host.repoRoot, id);
    if (!rec) {
      host.sendJson(res, 200, null);
      return;
    }
    host.sendJson(res, 200, {
      prototype_id: rec.prototype_id,
      relative_root: rec.relative_root,
      confirmed: rec.confirmed,
      confirmed_at: rec.confirmed_at,
      preview_url: null,
      preview_status: null,
    });
    return;
  }
  if (method !== "POST") {
    host.sendJson(res, 405, { error: "Method not allowed" });
    return;
  }
  let body: {
    action?: unknown;
    title?: unknown;
    prototype_id?: unknown;
    /** confirm 分支：期望的 Demo 呈现形态（非法值回落 INTERACTIVE_DEMO） */
    demo_mode?: unknown;
    /** confirm 分支：是否接受降级形态 */
    accept_degraded?: unknown;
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
  const action = typeof body.action === "string" ? body.action : "";
  if (action === "create") {
    const title =
      typeof body.title === "string" && body.title.trim()
        ? body.title.trim()
        : "隔离 Demo";
    const prototypeId =
      typeof body.prototype_id === "string" && body.prototype_id.trim()
        ? body.prototype_id.trim()
        : `proto-${Date.now().toString(36)}`;
    let requirementsText = "";
    try {
      const reqPath = path.join(
        host.repoRoot,
        ".stagent",
        "specs",
        "requirements.md",
      );
      if (fs.existsSync(reqPath)) {
        requirementsText = fs.readFileSync(reqPath, "utf8");
      }
    } catch {
      requirementsText = "";
    }
    const combinedIntent = `${title}\n${requirementsText}`;
    const demo = isSmallShopIntent(combinedIntent)
      ? buildSmallShopDemo(title)
      : isPersonalTasksIntent(combinedIntent)
        ? buildPersonalTasksDemo(title)
        : isStudioManagerIntent(combinedIntent)
          ? buildStudioManagerDemo(title)
          : buildMinimalPrototypeDemo(title);
    const written = writePrototype(host.repoRoot, prototypeId, demo);
    const absRoot = path.join(host.repoRoot, written.relative_root);
    const { previewUrl, previewStatus, message } =
      await host.previews.activateDemoPrototype(absRoot, written.prototype_id);
    const rec = readDemoConfirm(host.repoRoot, written.prototype_id);
    host.sendJson(res, 200, {
      prototype_id: written.prototype_id,
      relative_root: written.relative_root,
      confirmed: rec?.confirmed ?? false,
      confirmed_at: rec?.confirmed_at ?? null,
      preview_url: previewUrl,
      preview_status: previewStatus,
      ...(message ? { message } : {}),
    });
    return;
  }
  if (action === "confirm") {
    const prototypeId =
      typeof body.prototype_id === "string" ? body.prototype_id.trim() : "";
    if (!prototypeId) {
      host.sendJson(res, 400, {
        error: "prototype_id_required",
        message: "确认 Demo 需要 prototype_id",
      });
      return;
    }
    const demoModeRaw =
      typeof body.demo_mode === "string" ? body.demo_mode.trim() : "";
    const demo_mode =
      demoModeRaw === "NATIVE_FLOW_CARD" ||
      demoModeRaw === "DEGRADED_FLOW_CARD" ||
      demoModeRaw === "INTERACTIVE_DEMO"
        ? demoModeRaw
        : "INTERACTIVE_DEMO";
    const accept_degraded = body.accept_degraded === true;
    const rec = confirmDemoPrototype(host.repoRoot, prototypeId, {
      demo_mode,
      ...(accept_degraded ? { accept_degraded: true } : {}),
    });
    host.sendJson(res, 200, {
      prototype_id: rec.prototype_id,
      relative_root: rec.relative_root,
      confirmed: rec.confirmed,
      confirmed_at: rec.confirmed_at,
      demo_mode: rec.demo_mode ?? "INTERACTIVE_DEMO",
      accept_degraded: rec.accept_degraded === true,
      preview_url: null,
      preview_status: null,
      message: "Demo 已确认，可以签署白话合同后开工",
    });
    return;
  }
  host.sendJson(res, 400, {
    error: "unknown_action",
    message: "action 须为 create 或 confirm",
  });
}
