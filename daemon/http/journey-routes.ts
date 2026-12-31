import type http from "node:http";
import fs from "node:fs";
import type { IpcFrameType } from "../../src/lib/ipc/frames";
import type { ContractOrchestrator } from "../pipeline/orchestrator";
import {
  appendClientTrace,
  appendJourneyTurn,
  newRequestId,
  readJourneyTurns,
} from "../core/debug-log";
import {
  readSchemeSnapshot,
  FROZEN_QUOTE_MAX_CHARS,
} from "../pipeline/scheme-snapshot-store";
import {
  computeTurnTextSha256,
  readTranscript,
} from "../supervisor/intent-compiler/transcript-store";
import {
  appendSurfaceLog,
  buildSurfaceLogEntries,
  parseSurfacePresentationRequest,
  surfacePhaseConflict,
} from "../supervisor/dispute/surface-log";
import { SupervisorBudgetLedger } from "../supervisor/budget";
import { orchestrateJourney } from "../supervisor/journey/orchestrate";
import { buildJourneyLiveIncidentContext } from "../../src/lib/journey/live-incident-context";
import { findTarget, loadReleaseTargets } from "../release/targets-store";
import { listReleaseRecords } from "../release/release-manager";
import { SupervisorSessionManager } from "../supervisor/session-manager";
import { SUPERVISOR_SESSION_SCHEMA_VERSION } from "../supervisor/types";
import type { DraftEnrichment } from "../supervisor/draft-generator";
import type { RequirementsStore } from "../supervisor/specs/requirements-store";
import type { IntentCompilerService } from "../supervisor/intent-compiler/service";
import { broadcastDisputeReport } from "../supervisor/dispute/daemon-broadcast";

export interface JourneyRouteHost {
  readonly repoRoot: string;
  readonly orchestrator: ContractOrchestrator;
  readonly intentCompiler: IntentCompilerService;
  readonly requirementsStore: RequirementsStore;
  readonly supervisorEnrich:
    | ((prompt: string) => Promise<DraftEnrichment> | DraftEnrichment)
    | undefined;
  readJsonBody(req: http.IncomingMessage): Promise<unknown>;
  sendJson(res: http.ServerResponse, status: number, body: unknown): void;
  sendActionError(res: http.ServerResponse, err: unknown): void;
  broadcast<T>(type: IpcFrameType, payload?: T): number;
}

/** TASK-C.17：POST /api/client-events —— CTA / viewport / disabled 原因 */
export async function handleClientEventsRoute(
  host: JourneyRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
): Promise<void> {
  if (method !== "POST") {
    host.sendJson(res, 405, { error: "Method not allowed" });
    return;
  }
  let body: {
    events?: unknown;
    event?: unknown;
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
  const rawList: unknown[] = Array.isArray(body.events)
    ? body.events
    : body.event !== undefined
      ? [body.event]
      : [];
  if (rawList.length === 0) {
    host.sendJson(res, 400, {
      error: "events_required",
      message: "需要 events[] 或 event",
    });
    return;
  }
  const requestId = (
    req as http.IncomingMessage & { stagentRequestId?: string }
  ).stagentRequestId;
  let accepted = 0;
  for (const raw of rawList.slice(0, 50)) {
    if (!raw || typeof raw !== "object") continue;
    const ev = raw as Record<string, unknown>;
    const kind = typeof ev["kind"] === "string" ? ev["kind"] : "";
    if (!kind) continue;
    try {
      appendClientTrace(
        host.repoRoot,
        {
          kind,
          ...(typeof ev["ts"] === "string" ? { ts: ev["ts"] } : {}),
          ...(typeof ev["cta"] === "string" ? { cta: ev["cta"] } : {}),
          ...(typeof ev["viewport"] === "string"
            ? { viewport: ev["viewport"] }
            : {}),
          ...(typeof ev["disabled_reason"] === "string"
            ? { disabled_reason: ev["disabled_reason"] }
            : {}),
          ...(typeof ev["contractId"] === "string"
            ? { contractId: ev["contractId"] }
            : typeof ev["contract_id"] === "string"
              ? { contractId: ev["contract_id"] }
              : {}),
          ...(typeof ev["sessionId"] === "string"
            ? { sessionId: ev["sessionId"] }
            : typeof ev["session_id"] === "string"
              ? { sessionId: ev["session_id"] }
              : {}),
          ...(ev["detail"] && typeof ev["detail"] === "object"
            ? { detail: ev["detail"] as Record<string, unknown> }
            : {}),
        },
        ...(requestId === undefined ? [] : [{ requestId }]),
      );
      accepted += 1;
    } catch {
      /* skip bad event */
    }
  }
  host.sendJson(res, 200, { accepted });
}

/**
 * `POST /api/supervisor/turns` —— 右栏用户消息登记为原话（J16-P5 / P-201）。
 *
 * Daemon 生成 turn_id 并按 sha256(utf8) 写入编译器 transcript，前端只拿回 id 与哈希；
 * 冻结时凭它们从 transcript 逐字封存，不得事后从聊天记录或方案正文拼凑。
 */
export async function handleSchemeTurnRegisterRoute(
  host: JourneyRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
): Promise<void> {
  if (method !== "POST") {
    host.sendJson(res, 405, { error: "Method not allowed" });
    return;
  }
  let body: { text?: unknown };
  try {
    body = (await host.readJsonBody(req)) as typeof body;
  } catch (err) {
    host.sendJson(res, 400, {
      error: "invalid_json",
      message: (err as Error).message,
    });
    return;
  }
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (text.length === 0) {
    host.sendJson(res, 400, {
      error: "turn_text_required",
      message: "要登记的这句话是空的",
    });
    return;
  }
  if (text.length > FROZEN_QUOTE_MAX_CHARS) {
    host.sendJson(res, 400, {
      error: "turn_text_too_long",
      message: `这句超过 ${FROZEN_QUOTE_MAX_CHARS} 字`,
    });
    return;
  }
  try {
    const { turn_id, seq } = host.intentCompiler.ensureHost().commitUserTurn({
      text,
    });
    const expected = computeTurnTextSha256(text);
    const persisted = readTranscript(host.repoRoot)?.turns.find(
      (t) => t.turn_id === turn_id,
    );
    if (
      !persisted ||
      persisted.role !== "user" ||
      persisted.text_sha256 !== expected
    ) {
      throw new Error(`登记后回读不一致（${turn_id}）`);
    }
    host.sendJson(res, 201, { turn_id, seq, turn_text_sha256: expected });
  } catch (err) {
    console.warn("[scheme-turn] 原话登记失败", (err as Error).message);
    host.sendJson(res, 500, {
      error: "turn_register_failed",
      message: "这句话没能登记下来",
    });
  }
}

/** journey 复用已登记原话：id 存在、是用户发言、哈希与本句和登记记录都一致。 */
function registeredTurnMatches(
  host: JourneyRouteHost,
  turnId: string,
  turnSha: string,
  message: string,
): boolean {
  let turn;
  try {
    turn = readTranscript(host.repoRoot)?.turns.find(
      (t) => t.turn_id === turnId,
    );
  } catch {
    return false;
  }
  return (
    turn !== undefined &&
    turn.role === "user" &&
    turn.text_sha256 === turnSha &&
    computeTurnTextSha256(message) === turnSha
  );
}

export async function handleSupervisorJourneyRoute(
  host: JourneyRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
  url?: URL,
): Promise<void> {
  // TASK-C.17：GET 读回旅程（刷新还原）
  if (method === "GET") {
    const cid = url?.searchParams.get("contract_id") ?? undefined;
    const turns = readJourneyTurns(host.repoRoot, cid);
    host.sendJson(res, 200, {
      contract_id: cid ?? null,
      turns,
    });
    return;
  }
  if (method !== "POST") {
    host.sendJson(res, 405, { error: "Method not allowed" });
    return;
  }

  try {
    let body: {
      message?: unknown;
      contract_id?: unknown;
      session_id?: unknown;
      confirmation_id?: unknown;
      turn_id?: unknown;
      turn_text_sha256?: unknown;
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

    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (message.length === 0) {
      host.sendJson(res, 400, {
        error: "message_required",
        message: "message 不能为空",
      });
      return;
    }
    if (message.length > 4000) {
      host.sendJson(res, 400, {
        error: "message_too_long",
        message: `message 长度 ${message.length} 超过 4000 字符上限`,
      });
      return;
    }

    const contractId =
      typeof body.contract_id === "string" ? body.contract_id.trim() : "";
    const sessionId =
      typeof body.session_id === "string" ? body.session_id : undefined;

    // J.23 / 复用 #222：confirmation_id 由前端透传，服务端只校验格式，查证在 surface_log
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

    // P-201：前端已登记过这句时带上 id 与哈希，对上才复用，对不上不进入编排
    const rawTurnId =
      typeof body.turn_id === "string" ? body.turn_id.trim() : "";
    const rawTurnSha =
      typeof body.turn_text_sha256 === "string"
        ? body.turn_text_sha256.trim()
        : "";
    if ((rawTurnId === "") !== (rawTurnSha === "")) {
      host.sendJson(res, 400, {
        error: "turn_ref_incomplete",
        message: "turn_id 与 turn_text_sha256 必须成对出现",
      });
      return;
    }
    const registeredTurn = rawTurnId !== "";
    if (
      registeredTurn &&
      !registeredTurnMatches(host, rawTurnId, rawTurnSha, message)
    ) {
      host.sendJson(res, 409, {
        error: "turn_mismatch",
        message: "这句话和登记记录对不上，请重发",
      });
      return;
    }

    let contract = undefined as
      import("../../src/lib/contract.schema").SoftwareContract | undefined;
    if (contractId !== "") {
      const loaded = host.orchestrator.getStore().getWithMigration(contractId);
      if (!loaded) {
        host.sendJson(res, 404, {
          error: "contract_not_found",
          message: `合同不存在或不可解析: ${contractId}`,
        });
        return;
      }
      contract = loaded.contract;
    }

    const ledger = SupervisorBudgetLedger.independent({
      repoRoot: host.repoRoot,
    });

    // TASK-L.16：E 类分流真实传参（未传则 hasInProgress 恒假→施工中也会误进 E）
    const contractStore = host.orchestrator.getStore();
    const releaseHints = listReleaseRecords(host.repoRoot).map((r) => {
      let target_label: string | null = r.live_incident?.target_label ?? null;
      if (!target_label) {
        try {
          const t = findTarget(host.repoRoot, r.target_id);
          target_label = t.label ?? t.target_id;
        } catch {
          target_label = r.target_id;
        }
      }
      return {
        state: r.state,
        target_id: r.target_id,
        target_label,
        live_incident: r.live_incident
          ? {
              target_id: r.live_incident.target_id,
              target_label: r.live_incident.target_label,
              ...(r.live_incident.stub_created !== undefined
                ? { stub_created: r.live_incident.stub_created }
                : {}),
            }
          : null,
      };
    });
    const liveCtx = buildJourneyLiveIncidentContext({
      releases: releaseHints,
      contracts: contractStore.list().map((c) => ({
        lifecycle_state: c.lifecycle_state,
      })),
      selectedContract: contract
        ? { lifecycle_state: contract.lifecycle_state }
        : null,
    });

    const result = await orchestrateJourney({
      message,
      repoRoot: host.repoRoot,
      liveTargetNames: liveCtx.liveTargetNames,
      hasInProgressContract: liveCtx.hasInProgressContract,
      ...(contract === undefined ? {} : { contract }),
      ...(sessionId === undefined ? {} : { sessionId }),
      ...(confirmationId === undefined ? {} : { confirmationId }),
      requirementsStore: host.requirementsStore,
      budgetLedger: ledger,
      contractStore,
      ...(host.supervisorEnrich === undefined
        ? {}
        : { enrich: host.supervisorEnrich }),
    });

    // TASK-C.17：澄清旅程落盘（journey-<cid>.jsonl + 可选 SupervisorSession）
    const journeyContractId =
      result.contract_id ?? (contractId !== "" ? contractId : undefined);
    const requestId = (
      req as http.IncomingMessage & { stagentRequestId?: string }
    ).stagentRequestId;
    try {
      appendJourneyTurn(host.repoRoot, {
        role: "user",
        text: message,
        ...(journeyContractId === undefined
          ? {}
          : { contractId: journeyContractId }),
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(requestId === undefined ? {} : { requestId }),
      });
      // TASK-J.10：USER_TURN_COMMITTED → 意图编译循环（防抖后组装/merge/CAS）
      // 失败不挡旅程主路径；编译器输出严禁回流右栏（ADR-0014）。
      // P-201：已经由 /api/supervisor/turns 登记过的这句不再重复登记。
      if (!registeredTurn) {
        try {
          const compilerHost = host.intentCompiler.ensureHost();
          compilerHost.commitUserTurn({ text: message });
        } catch {
          /* 编译宿主异常不挡主路径 */
        }
      } else {
        // TASK-P1.33：已登记的这句若仍在未消费批次且上次编译失败，就地重试同一批。
        // 不重复登记、不改旅程响应与分流；失败不挡主路径（ADR-0014）。
        host.intentCompiler.retryForJourneyTurn(rawTurnId);
      }
      appendJourneyTurn(host.repoRoot, {
        role: "assistant",
        text: result.plain_summary,
        ...(journeyContractId === undefined
          ? {}
          : { contractId: journeyContractId }),
        ...(sessionId === undefined ? {} : { sessionId }),
        route: result.route,
        ...(result.code === undefined ? {} : { code: result.code }),
        ...(requestId === undefined ? {} : { requestId }),
      });
      host.intentCompiler.recordAssistantTurn(result.plain_summary);
      if (
        sessionId !== undefined &&
        /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/.test(sessionId)
      ) {
        const sessions = new SupervisorSessionManager(host.repoRoot);
        let ses = sessions.load(sessionId);
        if (!ses) {
          const now = new Date().toISOString();
          ses = sessions.save({
            schema_version: SUPERVISOR_SESSION_SCHEMA_VERSION,
            session_id: sessionId,
            created_at: now,
            updated_at: now,
            messages: [],
            observation: "ACTIVE",
            ...(journeyContractId === undefined
              ? {}
              : { contract_id: journeyContractId }),
          });
        }
        sessions.appendMessage(sessionId, {
          role: "user",
          text: message,
          source: "ui",
        });
        sessions.appendMessage(sessionId, {
          role: "supervisor",
          text: result.plain_summary,
          source: "model",
        });
      }
    } catch {
      /* 旅程日志失败不挡主路径 */
    }

    if (result.dispute_report) {
      broadcastDisputeReport(
        (type, payload) => host.broadcast(type, payload),
        result.dispute_report,
      );
    }

    const draftPayload =
      result.draft === undefined
        ? null
        : {
            contract: result.draft.contract,
            plan: {
              writable_paths: result.draft.plan.writable_paths,
              readonly_paths: result.draft.plan.readonly_paths,
              strictly_forbidden_paths:
                result.draft.plan.strictly_forbidden_paths,
              commands: result.draft.plan.commands,
              budget: result.draft.plan.budget,
              protected_files: result.draft.plan.protected_files,
              protected_entry_names: result.draft.plan.protected_entry_names,
              needs_protection_approval:
                result.draft.plan.needs_protection_approval,
            },
            rationale: result.draft.rationale,
            unresolved_questions: result.draft.unresolved_questions,
            model_calls: result.draft.model_calls,
            usage: result.draft.usage ?? null,
          };

    host.sendJson(res, 200, {
      intent: result.intent,
      route: result.route,
      plain_summary: result.plain_summary,
      skip_demo: result.skip_demo === true,
      requirements_updated: result.requirements_updated === true,
      requirements_hint: result.requirements_hint ?? null,
      suggest_viewport: result.suggest_viewport ?? null,
      code: result.code ?? null,
      // TASK-H.5：顶层 contract_id（与落盘一致；草案失败路径为 null）
      contract_id: result.contract_id ?? null,
      draft: draftPayload,
      dispute_report: result.dispute_report ?? null,
      attribution: result.attribution ?? null,
      budget: ledger.snapshot(),
    });
  } catch (err) {
    host.sendActionError(res, err);
  }
}

/**
 * `POST /api/supervisor/surface-log` —— 记录 §15.4 白话区块的实际呈现（J.16 / GAP-P8）。
 * 只追加到 `<repoRoot>/.stagent/records/surface-log/`，路径由 Daemon 固定，请求体不能指定路径；
 * 鉴权沿用 `isAuthorized`（Bearer），不新开写权限。
 */
export async function handleSurfaceLogRoute(
  host: JourneyRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
): Promise<void> {
  if (method !== "POST") {
    host.sendJson(res, 405, { error: "Method not allowed" });
    return;
  }
  let body: unknown;
  try {
    body = await host.readJsonBody(req);
  } catch (err) {
    host.sendJson(res, 400, {
      error: "invalid_json",
      message: (err as Error).message,
    });
    return;
  }
  const parsed = parseSurfacePresentationRequest(body);
  if (!parsed.ok) {
    host.sendJson(res, 400, {
      error: "surface_log_invalid",
      message: parsed.message,
    });
    return;
  }
  // P-201：以确认快照的创建时间校验阶段，确认后的呈现不得记为确认前
  const confirmedAt =
    readSchemeSnapshot(host.repoRoot, parsed.value.confirmation_id)
      ?.created_at ?? null;
  const phaseConflict = surfacePhaseConflict(parsed.value, confirmedAt);
  if (phaseConflict !== null) {
    host.sendJson(res, 409, {
      error: "surface_log_phase_mismatch",
      message: phaseConflict,
    });
    return;
  }
  try {
    const entries = buildSurfaceLogEntries(parsed.value);
    appendSurfaceLog(host.repoRoot, entries);
    host.sendJson(res, 200, {
      written: entries.length,
      confirmation_id: parsed.value.confirmation_id,
    });
  } catch (err) {
    console.warn("[surface-log] 写入失败", (err as Error).message);
    host.sendJson(res, 500, {
      error: "surface_log_write_failed",
      message: (err as Error).message,
    });
  }
}
