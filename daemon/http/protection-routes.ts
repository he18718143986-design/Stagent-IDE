import type http from "node:http";
import {
  addProtectionEntry,
  decideApproval,
  drainProtectionRequests,
  ensureRoundStarted,
  loadProtectionList,
  loadRoundState,
  recommendProtections,
  removeProtectionEntry,
} from "../protection/protection-list";
import {
  ensureCheckpoint,
  getCheckpoint,
  undoLatestCheckpoint,
} from "../protection/auto-checkpoint";

export interface ProtectionRouteHost {
  readonly repoRoot: string;
  readJsonBody(req: http.IncomingMessage): Promise<unknown>;
  sendJson(res: http.ServerResponse, status: number, body: unknown): void;
}

/**
 * TASK-P.1 保护清单与本轮授权的控制面 API。
 * 清单修改只走这里（UI 开关/推荐卡），AI 的任何写通道都被门卫挡住；
 * hook 通道投递的拦截请求在每次访问时并入待审批卡（文件队列，不新增 WS 帧）。
 */
export async function handleProtectionRoutes(
  host: ProtectionRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
  pathname: string,
): Promise<void> {
  try {
    drainProtectionRequests(host.repoRoot);

    if (method === "GET" && pathname === "/api/protection") {
      let entries: unknown[] = [];
      let corrupt: string | null = null;
      try {
        entries = loadProtectionList(host.repoRoot).entries;
      } catch (err) {
        corrupt = (err as Error).message;
      }
      const state = loadRoundState(host.repoRoot);
      const cp = getCheckpoint(host.repoRoot);
      host.sendJson(res, 200, {
        // 清单损坏时门卫按全拦截运行，不能显示成自由模式 VIBE
        mode: corrupt ? "CORRUPT" : entries.length > 0 ? "PROTECTED" : "VIBE",
        entries,
        corrupt,
        round: {
          roundId: state.roundId,
          startedAt: state.startedAt,
          pending: state.pending,
          approvedFiles: state.approvedFiles,
        },
        checkpoint: cp ? { roundId: cp.roundId, at: cp.at } : null,
      });
      return;
    }

    if (method === "GET" && pathname === "/api/protection/recommendations") {
      host.sendJson(res, 200, {
        recommendations: recommendProtections(host.repoRoot),
      });
      return;
    }

    if (
      method === "POST" &&
      pathname === "/api/protection/recommendations/apply"
    ) {
      const body = (await host.readJsonBody(req)) as { names?: string[] };
      const wanted = new Set(body.names ?? []);
      const recs = recommendProtections(host.repoRoot);
      const added = recs
        .filter((r) => wanted.has(r.name))
        .map((r) => addProtectionEntry(host.repoRoot, r.name, r.patterns));
      host.sendJson(res, 200, {
        added,
        entries: loadProtectionList(host.repoRoot).entries,
      });
      return;
    }

    if (method === "POST" && pathname === "/api/protection/entries") {
      const body = (await host.readJsonBody(req)) as {
        name?: string;
        patterns?: string[];
      };
      const name = (body.name ?? "").trim();
      const patterns = (body.patterns ?? []).filter(
        (p) => typeof p === "string" && p.trim().length > 0,
      );
      if (!name || patterns.length === 0) {
        host.sendJson(res, 400, { error: "name 与 patterns 均必填" });
        return;
      }
      const entry = addProtectionEntry(host.repoRoot, name, patterns);
      host.sendJson(res, 201, {
        entry,
        entries: loadProtectionList(host.repoRoot).entries,
      });
      return;
    }

    if (method === "POST" && pathname === "/api/protection/entries/remove") {
      const body = (await host.readJsonBody(req)) as { id?: string };
      if (!body.id || !removeProtectionEntry(host.repoRoot, body.id)) {
        host.sendJson(res, 404, { error: "entry not found" });
        return;
      }
      host.sendJson(res, 200, {
        entries: loadProtectionList(host.repoRoot).entries,
      });
      return;
    }

    if (method === "POST" && pathname === "/api/protection/decisions") {
      const body = (await host.readJsonBody(req)) as {
        cardId?: string;
        decision?: string;
      };
      if (
        !body.cardId ||
        (body.decision !== "approve" && body.decision !== "deny")
      ) {
        host.sendJson(res, 400, { error: "cardId 与 decision 必填" });
        return;
      }
      const card = decideApproval(host.repoRoot, body.cardId, body.decision);
      if (!card) {
        host.sendJson(res, 404, { error: "card not found" });
        return;
      }
      const state = loadRoundState(host.repoRoot);
      host.sendJson(res, 200, {
        card,
        pending: state.pending,
        approvedFiles: state.approvedFiles,
      });
      return;
    }

    if (method === "POST" && pathname === "/api/protection/round/start") {
      try {
        const state = ensureRoundStarted(host.repoRoot, "manual");
        const cp = await ensureCheckpoint(host.repoRoot);
        host.sendJson(res, 200, {
          roundId: state.roundId,
          checkpointAt: cp.at,
        });
      } catch (err) {
        host.sendJson(res, 409, {
          error: "E_CHECKPOINT_FAILED",
          message: `快照失败，本轮不开工：${(err as Error).message}`,
        });
      }
      return;
    }

    if (method === "POST" && pathname === "/api/protection/undo") {
      try {
        const result = await undoLatestCheckpoint(host.repoRoot);
        host.sendJson(res, result.undone ? 200 : 404, result);
      } catch (err) {
        host.sendJson(res, 409, {
          error: "E_UNDO_FAILED",
          message: (err as Error).message,
        });
      }
      return;
    }

    if (method === "GET" && pathname === "/api/protection/pending") {
      const state = loadRoundState(host.repoRoot);
      host.sendJson(res, 200, {
        roundId: state.roundId,
        pending: state.pending,
        approvedFiles: state.approvedFiles,
      });
      return;
    }

    host.sendJson(res, 404, { error: "Not Found", path: pathname });
  } catch (err) {
    host.sendJson(res, 400, { error: (err as Error).message });
  }
}
