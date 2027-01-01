import type http from "node:http";
import {
  exportRedactedRecordsZip,
  cleanupProjectRecords,
} from "../pipeline/records-export-cleanup";
import { acceptBaselineAsReference, getLatestBaseline } from "../baseline";
import type { BaselineArchive } from "../baseline";
import type { BaselineService } from "../baseline/daemon-baseline-service";

export interface RecordsBaselineRouteHost {
  readonly repoRoot: string;
  readonly baseline: BaselineService;
  ensureBaselineScan(force?: boolean): Promise<BaselineArchive>;
  readJsonBody(req: http.IncomingMessage): Promise<unknown>;
  sendJson(res: http.ServerResponse, status: number, body: unknown): void;
}

/**
 * TASK-H.8：records 脱敏导出 / 单项目清理（本地权威，不上云）。
 * POST /api/records/export   —— 脱敏 zip
 * POST /api/records/cleanup  —— 幂等清除 .stagent/records/
 */
export async function handleRecordsRoute(
  host: RecordsBaselineRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
  pathname: string,
): Promise<void> {
  if (method !== "POST") {
    host.sendJson(res, 405, { error: "Method not allowed" });
    return;
  }
  if (pathname === "/api/records/export") {
    let outPath: string | undefined;
    try {
      const body = (await host.readJsonBody(req).catch(() => ({}))) as {
        out_path?: unknown;
      };
      if (typeof body.out_path === "string" && body.out_path.trim()) {
        outPath = body.out_path.trim();
      }
    } catch {
      /* empty body ok */
    }
    const result = exportRedactedRecordsZip({
      repoRoot: host.repoRoot,
      ...(outPath ? { outPath } : {}),
    });
    host.sendJson(res, result.ok ? 200 : 400, result);
    return;
  }
  if (pathname === "/api/records/cleanup") {
    const result = cleanupProjectRecords(host.repoRoot);
    host.sendJson(res, result.ok ? 200 : 400, result);
    return;
  }
  host.sendJson(res, 404, { error: "Not found" });
}

export async function handleBaselineRoute(
  host: RecordsBaselineRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
  pathname: string,
): Promise<void> {
  try {
    if (method === "GET" && pathname === "/api/baseline") {
      let archive = getLatestBaseline(host.repoRoot);
      if (!archive || archive.phase === "idle") {
        void host.ensureBaselineScan();
        archive = getLatestBaseline(host.repoRoot);
      } else if (
        archive.phase === "p0" ||
        archive.phase === "p1" ||
        archive.phase === "p2"
      ) {
        void host.ensureBaselineScan();
      }
      host.sendJson(res, 200, {
        archive,
        scanning: host.baseline.isScanning(),
        accept_label: "认可此基线作为后续参考",
        grants_construction: false,
      });
      return;
    }

    if (method === "POST" && pathname === "/api/baseline/scan") {
      const archive = await host.ensureBaselineScan(true);
      host.sendJson(res, 200, {
        archive,
        scanning: false,
        accept_label: "认可此基线作为后续参考",
        grants_construction: false,
      });
      return;
    }

    if (method === "POST" && pathname === "/api/baseline/accept") {
      let body: { scan_id?: string } = {};
      try {
        body = (await host.readJsonBody(req)) as { scan_id?: string };
      } catch {
        body = {};
      }
      const archive = acceptBaselineAsReference(
        host.repoRoot,
        typeof body.scan_id === "string" ? body.scan_id : undefined,
      );
      host.baseline.broadcastProgress(archive, "accepted");
      host.sendJson(res, 200, {
        archive,
        accepted: true,
        grants_construction: false,
        note: "已认可为后续参考；未授予施工写权，未签发 exec_token",
      });
      return;
    }

    host.sendJson(res, 404, { error: "Not Found", path: pathname });
  } catch (err) {
    host.sendJson(res, 400, { error: (err as Error).message });
  }
}
