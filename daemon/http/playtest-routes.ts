import type http from "node:http";
import { evaluatePlaytestGuard } from "../supervisor/preview/playtest-guard";
import { handlePlaytestEvidenceRequest } from "../playtest/evidence";
import { handleReferenceSnapshotsRequest } from "../playtest/reference-snapshots";

export interface PlaytestRouteHost {
  readonly repoRoot: string;
  isAuthorized(req: http.IncomingMessage): boolean;
  readJsonBody(req: http.IncomingMessage): Promise<unknown>;
  sendJson(res: http.ServerResponse, status: number, body: unknown): void;
}

export async function handlePlaytestRoutes(
  host: PlaytestRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
  pathname: string,
  parsedUrl: URL,
): Promise<boolean> {
  // TASK-L.17c：试玩门禁读侧（薄路由）。只委托 evaluatePlaytestGuard，零改判定逻辑。
  if (pathname === "/api/playtest/status") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return true;
    }
    if (method !== "GET") {
      host.sendJson(res, 405, { error: "Method not allowed" });
      return true;
    }
    const contractId = (parsedUrl.searchParams.get("contract_id") ?? "").trim();
    if (!contractId) {
      host.sendJson(res, 400, {
        error: "contract_id_required",
        code: "E_PLAYTEST_CONTRACT_REQUIRED",
        message: "需要 contract_id",
      });
      return true;
    }
    const verdict = evaluatePlaytestGuard({
      repoRoot: host.repoRoot,
      contractId,
    });
    host.sendJson(res, 200, verdict);
    return true;
  }

  // TASK-L.17b：结构化试玩证据。请求体只收 contract_id + user_verdict；
  // release_id / timestamp / operator 一律服务端装配（防伪造用户认可）。
  if (pathname === "/api/playtest/evidence") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return true;
    }
    if (method !== "POST") {
      host.sendJson(res, 405, { error: "Method not allowed" });
      return true;
    }
    let rawBody: unknown = {};
    try {
      rawBody = await host.readJsonBody(req);
    } catch (err) {
      host.sendJson(res, 400, {
        error: (err as Error).message,
        code: "E_PLAYTEST_BAD_REQUEST",
      });
      return true;
    }
    const result = handlePlaytestEvidenceRequest(host.repoRoot, rawBody);
    host.sendJson(res, result.status, result.body);
    return true;
  }

  // TASK-L.17d：参考站抓取成果 → CompareView snapshots（薄读侧）。
  // 经 WebIngestProxy 受控 GET；screenshot_url 本卡恒 null；不持久化快照库。
  if (pathname === "/api/playtest/reference-snapshots") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return true;
    }
    if (method !== "GET") {
      host.sendJson(res, 405, { error: "Method not allowed" });
      return true;
    }
    const contractId = parsedUrl.searchParams.get("contract_id");
    const result = await handleReferenceSnapshotsRequest(
      host.repoRoot,
      contractId,
    );
    host.sendJson(res, result.status, result.body);
    return true;
  }
  return false;
}
