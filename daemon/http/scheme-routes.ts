import type http from "node:http";
import {
  evaluateSchemeAcceptanceQuality,
  hasQualifiedSchemeAcceptance,
  SCHEME_ACCEPTANCE_EMPTY_MESSAGE,
  WEAK_ACCEPTANCE_MESSAGE,
} from "../../src/lib/journey/scheme-draft";
import {
  readSchemeSnapshot,
  writeSchemeSnapshot,
  parseSourceTurnRefs,
  sealFrozenQuotes,
  parseTrustTier,
  parseShownPlainTextSha256,
  collectItemQuoteBacklinks,
  evaluateSchemeItemBacklinks,
  SchemeSnapshotConflictError,
  type FrozenQuotes,
  type FrozenQuotesFailureReason,
  type TrustTier,
} from "../pipeline/scheme-snapshot-store";
import { readTranscript } from "../supervisor/intent-compiler/transcript-store";
import {
  loadOrInitLedgerState,
  markSchemeDraftFrozenCas,
} from "../supervisor/intent-compiler/scheme-ledger-store";
import {
  assertScopePlanFreshForFreeze,
  preflightScopePlan,
  ScopePlanDriftError,
} from "../supervisor/scope-preflight";
import type { ScopePlan } from "../../src/lib/journey/scope-plan";
import { readPlan } from "../project/plan-store";
import { nextStub } from "../../src/lib/project/next-stub";

export interface SchemeRouteHost {
  readonly repoRoot: string;
  readJsonBody(req: http.IncomingMessage): Promise<unknown>;
  sendJson(res: http.ServerResponse, status: number, body: unknown): void;
  sendActionError(res: http.ServerResponse, err: unknown): void;
  ensureBaselineScan(force?: boolean): Promise<unknown>;
}

function schemeItemPreviewLabel(
  draft: {
    goals?: unknown;
    out_of_scope?: unknown;
    modules?: unknown;
    flows?: unknown;
    entities?: unknown;
    decisions?: unknown;
    conflicts?: unknown;
    open_questions?: unknown;
    acceptance?: unknown;
  },
  id: string,
): string {
  const collections = [
    draft.goals,
    draft.out_of_scope,
    draft.modules,
    draft.flows,
    draft.entities,
    draft.decisions,
    draft.conflicts,
    draft.open_questions,
    draft.acceptance,
  ];
  for (const arr of collections) {
    if (!Array.isArray(arr)) continue;
    for (const raw of arr) {
      if (!raw || typeof raw !== "object") continue;
      const item = raw as Record<string, unknown>;
      if (item["id"] !== id) continue;
      for (const key of [
        "text",
        "name",
        "title",
        "question",
        "purpose",
        "statement",
      ]) {
        const value = item[key];
        if (typeof value === "string" && value.trim().length > 0) {
          return value.trim();
        }
      }
      return id;
    }
  }
  return id;
}

/**
 * TASK-C.22 / SSOT v2.0.2 §5.2.1：确认方案不可变快照。
 * POST /api/supervisor/scheme/freeze
 * GET  /api/supervisor/scheme/freeze?confirmation_id=...
 */
export async function handleSchemeSnapshotRoute(
  host: SchemeRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
  parsedUrl: URL,
): Promise<void> {
  if (method === "GET") {
    const confirmationId = parsedUrl.searchParams.get("confirmation_id") ?? "";
    const snapshot = readSchemeSnapshot(host.repoRoot, confirmationId);
    if (!snapshot) {
      host.sendJson(res, 404, {
        error: "scheme_snapshot_not_found",
        code: "E_SCHEME_SNAPSHOT_NOT_FOUND",
      });
      return;
    }
    host.sendJson(res, 200, { snapshot });
    return;
  }
  if (method !== "POST") {
    host.sendJson(res, 405, { error: "Method not allowed" });
    return;
  }

  let body: {
    confirmation_id?: unknown;
    scheme?: unknown;
    demo?: unknown;
    decision?: unknown;
    scope_plan?: unknown;
    source_turns?: unknown;
    trust_tier?: unknown;
    shown_plain_text_sha256?: unknown;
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

  const confirmationId =
    typeof body.confirmation_id === "string" ? body.confirmation_id : "";
  const scheme = body.scheme as Record<string, unknown> | undefined;
  const demo = body.demo as Record<string, unknown> | undefined;
  const decision = body.decision as Record<string, unknown> | undefined;
  const validDemoStatuses = new Set([
    "none",
    "building",
    "ready",
    "failed",
    "degraded_flowcard",
  ]);
  if (
    !scheme ||
    typeof scheme["scheme_id"] !== "string" ||
    typeof scheme["scheme_revision"] !== "number" ||
    !Number.isInteger(scheme["scheme_revision"]) ||
    scheme["scheme_revision"] < 1 ||
    !demo ||
    typeof demo["status"] !== "string" ||
    !validDemoStatuses.has(demo["status"]) ||
    !decision ||
    typeof decision["code"] !== "string" ||
    typeof decision["message"] !== "string" ||
    !["none", "interactive", "degraded"].includes(String(decision["demo_mode"]))
  ) {
    host.sendJson(res, 400, {
      error: "invalid_scheme_snapshot",
      code: "E_SCHEME_SNAPSHOT_INVALID",
      message: "scheme / demo / decision 字段不完整",
    });
    return;
  }

  const scopePlanRaw = body.scope_plan;
  if (
    !scopePlanRaw ||
    typeof scopePlanRaw !== "object" ||
    typeof (scopePlanRaw as { plan_digest?: unknown }).plan_digest !==
      "string" ||
    !(scopePlanRaw as { plan_digest: string }).plan_digest
  ) {
    host.sendJson(res, 400, {
      error: "invalid_scheme_snapshot",
      code: "E_SCHEME_SNAPSHOT_INVALID",
      message: "scope_plan 必填（含 plan_digest）",
    });
    return;
  }
  const submittedPlan = scopePlanRaw as ScopePlan;

  const sourceTurns = parseSourceTurnRefs(body.source_turns);
  if (!sourceTurns.ok) {
    sendQuotesUnverified(host, res, sourceTurns.reason);
    return;
  }

  try {
    // 与预检同口径：先等基线扫落定，再用同一份脏区排除重算 digest，
    // 避免「扫描恰好插在预检与冻结之间」造成的假漂移（见 handleScopePreflight）。
    await host.ensureBaselineScan().catch(() => undefined);
    const schemeDraft =
      scheme as unknown as import("../../src/lib/journey/scheme-draft").SchemeDraft;
    const freshPlan = assertScopePlanFreshForFreeze({
      repoRoot: host.repoRoot,
      scheme: schemeDraft,
      submitted: submittedPlan,
    });
    // P-201：按前端回传的已登记 id 与哈希，从 transcript 逐字封存原话；对不上即不冻结
    let transcript: ReturnType<typeof readTranscript>;
    try {
      transcript = readTranscript(host.repoRoot);
    } catch {
      sendQuotesUnverified(host, res, "transcript_unreadable");
      return;
    }
    const sealed = sealFrozenQuotes(transcript, sourceTurns.value);
    if (!sealed.ok) {
      sendQuotesUnverified(host, res, sealed.reason, sealed.turn_id);
      return;
    }
    const parsedTier = parseTrustTier(body.trust_tier);
    if (!parsedTier.ok) {
      host.sendJson(res, 400, {
        error: "invalid_scheme_snapshot",
        code: "E_SCHEME_SNAPSHOT_INVALID",
        message: "trust_tier 不是约定的信任档",
      });
      return;
    }
    // 请求省略时默认标准档，新冻结一定落档；旧快照无此段仍视为未选档。
    const trustTier: TrustTier = parsedTier.value ?? "standard";
    const parsedShown = parseShownPlainTextSha256(body.shown_plain_text_sha256);
    if (!parsedShown.ok) {
      host.sendJson(res, 400, {
        error: "invalid_scheme_snapshot",
        code: "E_SCHEME_SNAPSHOT_INVALID",
        message: "shown_plain_text_sha256 不是 sha256 十六进制",
      });
      return;
    }
    // TASK-J.18b / GAP-W2：冻结时从账本拷贝完整墓地（含 revived）进快照 1.2
    const ledgerState = loadOrInitLedgerState(host.repoRoot);
    const ledgerGraveyard = ledgerState.graveyard;
    // TASK-J.32a：条目级回链取自账本 V2 草案，不从 v1 快照 scheme 推断。
    const backlinks = collectItemQuoteBacklinks(ledgerState.draft);
    const evaluated = evaluateSchemeItemBacklinks(
      backlinks.items,
      sealed.value,
    );
    if (!evaluated.ok) {
      sendQuotesUnverified(host, res, "turn_hash_mismatch", evaluated.turn_id);
      return;
    }
    const coveredCount = evaluated.verdicts.filter((v) => v.covered).length;
    const uncoveredCount = evaluated.verdicts.length - coveredCount;
    // TASK-J.54 / L-11：只对新快照执行验收门禁；历史 confirmation_id 保持幂等语义。
    // freshPlan 已由 assertScopePlanFreshForFreeze 重算；不调用会检查 frozen 的完整确认谓词。
    if (!readSchemeSnapshot(host.repoRoot, confirmationId)) {
      if (!hasQualifiedSchemeAcceptance(schemeDraft)) {
        host.sendJson(res, 422, {
          error: "scheme_acceptance_empty",
          code: "E_SCHEME_ACCEPTANCE_EMPTY",
          message: SCHEME_ACCEPTANCE_EMPTY_MESSAGE,
        });
        return;
      }
      const acceptanceQuality = evaluateSchemeAcceptanceQuality(
        schemeDraft,
        freshPlan,
      );
      if (!acceptanceQuality.ok) {
        host.sendJson(res, 422, {
          error: "scheme_acceptance_weak",
          code: "E_WEAK_ACCEPTANCE",
          message: WEAK_ACCEPTANCE_MESSAGE,
          reasons: acceptanceQuality.reasons,
        });
        return;
      }
    }
    const written = writeSchemeSnapshot(host.repoRoot, {
      confirmation_id: confirmationId,
      scheme: schemeDraft,
      demo: demo as unknown as import("../../src/lib/journey/scheme-draft").DemoGate,
      decision: {
        code: decision["code"] as string,
        message: decision["message"] as string,
        demo_mode: decision["demo_mode"] as "none" | "interactive" | "degraded",
      },
      scope_plan: freshPlan,
      graveyard: ledgerGraveyard,
      frozen_quotes: sealed.value,
      trust_tier: trustTier,
      item_quote_backlinks: backlinks,
      ...(parsedShown.value === undefined
        ? {}
        : { shown_plain_text_sha256: parsedShown.value }),
    });
    // TASK-P1.15 / P115-P1：官方冻结成功（含同一 confirmation_id 的幂等 200）后
    // 回写台账 draft.frozen。不改冻结准入、不改快照 digest、不 bump scheme_revision。
    // 台账写入失败不推翻已写入的快照；再次冻结可走幂等 200 补写。
    markSchemeDraftFrozenCas(host.repoRoot);
    host.sendJson(res, written.idempotent ? 200 : 201, {
      snapshot_id: written.snapshot.snapshot_id,
      digest: written.snapshot.digest,
      idempotent: written.idempotent,
      frozen_quotes_count: written.snapshot.frozen_quotes?.quotes.length ?? 0,
      trust_tier: written.snapshot.trust_tier,
      item_quote_backlink_covered_count: coveredCount,
      item_quote_backlink_uncovered_count: uncoveredCount,
    });
  } catch (err) {
    if (err instanceof ScopePlanDriftError) {
      host.sendJson(res, 409, {
        error: "scope_plan_drift",
        code: err.code,
        message: err.message,
        scope_plan: err.scope_plan,
      });
      return;
    }
    if (err instanceof SchemeSnapshotConflictError) {
      host.sendJson(res, 409, {
        error: "scheme_confirmation_conflict",
        code: err.code,
        message: err.message,
      });
      return;
    }
    host.sendActionError(res, err);
  }
}

/**
 * P-201：冻结时原话清单校验失败。按 ADR-0018 §3.2 复用 `E_SCHEME_SNAPSHOT_MISMATCH`，
 * `reason` 区分具体原因；不写快照，确认事务据此不签合同。
 */
function sendQuotesUnverified(
  host: SchemeRouteHost,
  res: http.ServerResponse,
  reason: FrozenQuotesFailureReason,
  turnId?: string,
): void {
  const listBroken =
    reason === "quotes_missing" ||
    reason === "quotes_malformed" ||
    reason === "quotes_duplicate" ||
    reason === "quotes_too_many";
  const message =
    reason === "quotes_empty"
      ? "这份方案还没有登记到你在右栏说的原话，暂时不能冻结。请先在右栏把需求说一遍。"
      : listBroken
        ? "确认请求里的原话清单不完整，方案没有冻结。请刷新页面后重新确认。"
        : "有一句你说过的话和登记记录对不上，方案没有冻结。请再确认一次；仍不行就把那句话重发后再确认。";
  host.sendJson(res, 409, {
    error: "scheme_quotes_unverified",
    code: "E_SCHEME_SNAPSHOT_MISMATCH",
    reason,
    ...(turnId === undefined ? {} : { turn_id: turnId }),
    message,
  });
}

/**
 * TASK-J.32b：确认前只读预览。
 * POST /api/supervisor/scheme/backlink-preview
 * 复用 collectItemQuoteBacklinks + evaluateSchemeItemBacklinks，
 * 以及封存时同一套 sealFrozenQuotes；不写快照、不触发封存、无副作用。
 */
export async function handleSchemeBacklinkPreviewRoute(
  host: SchemeRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
): Promise<void> {
  if (method !== "POST") {
    host.sendJson(res, 405, { error: "Method not allowed" });
    return;
  }
  let body: { source_turns?: unknown };
  try {
    body = (await host.readJsonBody(req)) as typeof body;
  } catch (err) {
    host.sendJson(res, 400, {
      error: "invalid_json",
      message: (err as Error).message,
    });
    return;
  }

  const emptyFrozen: FrozenQuotes = {
    source: "intent-compiler-transcript",
    sealed_through_seq: 0,
    quotes: [],
  };
  let frozen: FrozenQuotes = emptyFrozen;
  const rawTurns = body.source_turns;
  if (
    rawTurns !== undefined &&
    rawTurns !== null &&
    !(Array.isArray(rawTurns) && rawTurns.length === 0)
  ) {
    const parsed = parseSourceTurnRefs(rawTurns);
    if (!parsed.ok) {
      host.sendJson(res, 200, {
        ok: false,
        reason: parsed.reason,
        message: "确认前预览用的原话清单不完整，没有改任何封存。",
      });
      return;
    }
    let transcript: ReturnType<typeof readTranscript>;
    try {
      transcript = readTranscript(host.repoRoot);
    } catch {
      host.sendJson(res, 200, {
        ok: false,
        reason: "transcript_unreadable",
        message: "暂时读不到已登记的原话，没有改任何封存。",
      });
      return;
    }
    const sealed = sealFrozenQuotes(transcript, parsed.value);
    if (!sealed.ok) {
      host.sendJson(res, 200, {
        ok: false,
        reason: sealed.reason,
        ...(sealed.turn_id === undefined ? {} : { turn_id: sealed.turn_id }),
        message: "有一句原话和登记记录对不上，不能标已覆盖。没有改任何封存。",
      });
      return;
    }
    frozen = sealed.value;
  }

  const ledgerState = loadOrInitLedgerState(host.repoRoot);
  const backlinks = collectItemQuoteBacklinks(ledgerState.draft);
  const evaluated = evaluateSchemeItemBacklinks(backlinks.items, frozen);
  if (!evaluated.ok) {
    host.sendJson(res, 200, {
      ok: false,
      reason: "hash_mismatch",
      item_id: evaluated.item_id,
      turn_id: evaluated.turn_id,
      message: "有一句原话和登记记录对不上，不能标已覆盖。没有改任何封存。",
    });
    return;
  }
  const items = evaluated.verdicts.map((verdict) => ({
    ...verdict,
    label: schemeItemPreviewLabel(ledgerState.draft, verdict.id),
  }));
  const coveredCount = items.filter((item) => item.covered).length;
  host.sendJson(res, 200, {
    ok: true,
    items,
    quotes: frozen.quotes.map((quote) => ({
      turn_id: quote.turn_id,
      seq: quote.seq,
      ...(quote.user_alias_seq === undefined
        ? {}
        : { user_alias_seq: quote.user_alias_seq }),
      text: quote.text,
      turn_text_sha256: quote.turn_text_sha256,
    })),
    covered_count: coveredCount,
    uncovered_count: items.length - coveredCount,
  });
}

/**
 * TASK-J.4：范围预检。只读、零模型、零落盘；鉴权同 /api/supervisor/draft。
 */
export async function handleScopePreflightRoute(
  host: SchemeRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
): Promise<void> {
  if (method !== "POST") {
    host.sendJson(res, 405, { error: "Method not allowed" });
    return;
  }
  let body: { scheme?: unknown; decisions?: unknown; stub_id?: unknown };
  try {
    body = (await host.readJsonBody(req)) as typeof body;
  } catch (err) {
    host.sendJson(res, 400, {
      error: "invalid_json",
      message: (err as Error).message,
    });
    return;
  }
  const scheme = body.scheme as Record<string, unknown> | undefined;
  if (
    !scheme ||
    typeof scheme["scheme_revision"] !== "number" ||
    !Number.isInteger(scheme["scheme_revision"]) ||
    scheme["scheme_revision"] < 1
  ) {
    host.sendJson(res, 400, {
      error: "invalid_scheme",
      message: "scheme.scheme_revision 必填且为正整数",
    });
    return;
  }
  try {
    // 范围计划会读基线里的脏区排除（未跟踪/未保存文件），而基线扫是启动时
    // 后台跑的。若预检在扫描落盘前算、冻结在落盘后重算，plan_digest 会无故变化
    // → 假漂移 409。这里先等基线稳定，保证预检与冻结基于同一份基线。
    await host.ensureBaselineScan().catch(() => undefined);
    // TASK-L.9：可选 stub_id → 桩视图预检；缺省时若有计划则用 nextStub
    let stub: import("../../src/lib/project/project-plan").ContractStub | null =
      null;
    const plan = readPlan(host.repoRoot);
    if (typeof body.stub_id === "string" && body.stub_id && plan) {
      stub = plan.contracts.find((c) => c.stub_id === body.stub_id) ?? null;
    } else if (plan) {
      stub = nextStub(plan);
    }
    const scope_plan = preflightScopePlan({
      repoRoot: host.repoRoot,
      scheme:
        scheme as unknown as import("../../src/lib/journey/scheme-draft").SchemeDraft,
      ...(body.decisions && typeof body.decisions === "object"
        ? {
            decisions:
              body.decisions as import("../../src/lib/journey/scope-plan").ScopePlanDecisions,
          }
        : {}),
      ...(stub ? { stub } : {}),
    });
    host.sendJson(res, 200, {
      scope_plan,
      ...(stub
        ? {
            stub_id: stub.stub_id,
            next_stub_id: stub.stub_id,
          }
        : {}),
    });
  } catch (err) {
    host.sendActionError(res, err);
  }
}
