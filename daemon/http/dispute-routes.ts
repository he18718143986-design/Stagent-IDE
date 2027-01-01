import type http from "node:http";
import type { IpcFrameType } from "../../src/lib/ipc/frames";
import type { ContractOrchestrator } from "../pipeline/orchestrator";
import type { RequirementsStore } from "../supervisor/specs/requirements-store";
import {
  buildTimeoutFallbackReport,
  runDisputeSelfCheck,
} from "../supervisor/dispute";
import {
  DisputeTimeoutError,
  DISPUTE_TIMEOUT_MS,
  E_DISPUTE_TIMEOUT,
} from "../supervisor/dispute/types";
import { recordUserDisputeAttribution } from "../supervisor/dispute/attribution-wiring";
import {
  collectSealFact,
  extractKeywords,
  SpecFactSourceImpl,
} from "../supervisor/dispute/evidence-triad";
import { broadcastDisputeReport } from "../supervisor/dispute/daemon-broadcast";

export interface DisputeRouteHost {
  readonly repoRoot: string;
  readonly orchestrator: ContractOrchestrator;
  readonly requirementsStore: RequirementsStore;
  readJsonBody(req: http.IncomingMessage): Promise<unknown>;
  sendJson(res: http.ServerResponse, status: number, body: unknown): void;
  sendActionError(res: http.ServerResponse, err: unknown): void;
  broadcast<T>(type: IpcFrameType, payload?: T): number;
}

/**
 * `POST /api/supervisor/dispute` —— 质疑自查（TASK-S.5 / 架构 §5.7）。
 *
 * 只读合同与会话、只读 Worktree；产出返工提案或新合同草案（均为未落盘对象），
 * 不执行任何写操作。60s 看门狗超时时不挂死调用方，按 D-3 降级呈递事实。
 */
export async function handleSupervisorDisputeRoute(
  host: DisputeRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
): Promise<void> {
  if (method !== "POST") {
    host.sendJson(res, 405, { error: "Method not allowed" });
    return;
  }

  try {
    let body: {
      contract_id?: unknown;
      challenge?: unknown;
      session_id?: unknown;
      user_choice?: unknown;
      confirmation_id?: unknown;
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

    const contractId =
      typeof body.contract_id === "string" ? body.contract_id.trim() : "";
    const challenge =
      typeof body.challenge === "string" ? body.challenge.trim() : "";
    if (contractId === "") {
      host.sendJson(res, 400, {
        error: "contract_id_required",
        message: "contract_id 不能为空",
      });
      return;
    }
    if (challenge.length < 4 || challenge.length > 2000) {
      host.sendJson(res, 400, {
        error: "challenge_invalid",
        message: `challenge 长度必须在 4–2000 字符之间（当前 ${challenge.length}）`,
      });
      return;
    }

    const sessionId =
      typeof body.session_id === "string" ? body.session_id : undefined;
    if (
      sessionId !== undefined &&
      !/^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/.test(sessionId)
    ) {
      host.sendJson(res, 400, {
        error: "invalid_session_id",
        message: "session_id 含非法字符或长度不合规",
      });
      return;
    }

    const rawChoice =
      typeof body.user_choice === "string" ? body.user_choice.trim() : "";
    let userChoice: "BUG_FIX" | "REQUIREMENT_CHANGE" | undefined;
    if (rawChoice === "BUG_FIX" || rawChoice === "REQUIREMENT_CHANGE") {
      userChoice = rawChoice;
    } else if (rawChoice !== "") {
      host.sendJson(res, 400, {
        error: "user_choice_invalid",
        message: "user_choice 只能是 BUG_FIX 或 REQUIREMENT_CHANGE",
      });
      return;
    }

    // K-16 接线（P-190）：confirmation_id 由前端透传，服务端只校验格式，查证在 surface_log。
    const rawConfirmation =
      typeof body.confirmation_id === "string"
        ? body.confirmation_id.trim()
        : "";
    if (
      rawConfirmation !== "" &&
      !/^[A-Za-z0-9_-]{1,96}$/.test(rawConfirmation)
    ) {
      host.sendJson(res, 400, {
        error: "confirmation_id_invalid",
        message: "confirmation_id 格式非法",
      });
      return;
    }
    const confirmationId = rawConfirmation === "" ? null : rawConfirmation;

    const loaded = host.orchestrator.getStore().getWithMigration(contractId);
    if (!loaded) {
      host.sendJson(res, 404, {
        error: "contract_not_found",
        message: `合同不存在或不可解析: ${contractId}`,
      });
      return;
    }
    const contract = loaded.contract;

    // 第 0 步：确保需求基准已冻结（不存在则从 contract.intent 初始化）
    host.requirementsStore.ensureBaseline(contract);

    try {
      const report = await runDisputeSelfCheck({
        contract,
        challenge,
        repoRoot: host.repoRoot,
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(userChoice === undefined ? {} : { userChoice }),
      });
      broadcastDisputeReport(
        (type, payload) => host.broadcast(type, payload),
        report,
      );
      const attribution = recordUserDisputeAttribution({
        repoRoot: host.repoRoot,
        report,
        contract,
        confirmationId,
      });
      if (attribution.status === "rejected") {
        console.warn(
          "[dispute] 归因未写入（失败关闭）",
          attribution.reason,
          report.report_id,
        );
      }
      host.sendJson(res, 200, { report, attribution });
    } catch (err) {
      if (err instanceof DisputeTimeoutError) {
        // D-3：超时不空转，降级呈递已抓到的规范事实
        const spec = new SpecFactSourceImpl(host.repoRoot).collect({
          contract,
          keywords: extractKeywords(challenge),
        });
        const report = buildTimeoutFallbackReport({
          contract,
          challenge,
          timeoutMs: DISPUTE_TIMEOUT_MS,
          spec,
          seal: collectSealFact(
            host.repoRoot,
            contract.scheme_binding,
            extractKeywords(challenge),
          ),
        });
        broadcastDisputeReport(
          (type, payload) => host.broadcast(type, payload),
          report,
        );
        host.sendJson(res, 200, {
          report,
          degraded: true,
          code: E_DISPUTE_TIMEOUT,
        });
        return;
      }
      throw err;
    }
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (typeof code === "string" && code.startsWith("E_SPEC_SNAPSHOT_")) {
      host.sendJson(res, 409, {
        error: (err as Error).message,
        code,
      });
      return;
    }

    host.sendActionError(res, err);
  }
}
