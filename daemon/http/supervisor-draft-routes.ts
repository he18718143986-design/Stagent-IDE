import type http from "node:http";
import { randomUUID } from "node:crypto";
import {
  generateContractDraft,
  type DraftEnrichment,
} from "../supervisor/draft-generator";
import {
  SupervisorBudgetLedger,
  SUPERVISOR_BUDGET_ERROR_CODE,
} from "../supervisor/budget";
import { EnrichError } from "../supervisor/enrich-openai";
import type { SupervisorMessage } from "../supervisor/types";
import { repoStatusFingerprint } from "../git/worktree-manager";

export interface SupervisorDraftRouteHost {
  readonly repoRoot: string;
  readonly supervisorEnrich:
    | ((prompt: string) => Promise<DraftEnrichment> | DraftEnrichment)
    | undefined;
  readJsonBody(req: http.IncomingMessage): Promise<unknown>;
  sendJson(res: http.ServerResponse, status: number, body: unknown): void;
}

/**
 * `POST /api/supervisor/draft` —— 按需生成合同草案（L0 规则 / 可选 L1 补全）。
 *
 * 三条硬约束（本函数的存在理由）：
 * 1. **零落盘**：草案只回给前端，**不写** `.stagent/contracts`、不建 Worktree、
 *    不碰 git。用 `git status` 的前后指纹做运行时守卫，真被写脏就 500 并拒发草案。
 * 2. **独立账本**：费用只记 `SupervisorBudgetLedger.independent()`
 *    （`.stagent/supervisor-budget.json`），绝不碰 Worker 的合同账本；
 *    账本已熔断时返回 402 `BUDGET_EXHAUSTED`。
 * 3. **Zero-Tool**：不调用任何特权动作（批准 / 合并 / 执行命令）——
 *    这里连 orchestrator 都不 import 使用。
 */
export async function handleSupervisorDraftRoute(
  host: SupervisorDraftRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
): Promise<void> {
  if (method !== "POST") {
    host.sendJson(res, 405, { error: "Method not allowed" });
    return;
  }

  let body: {
    intent?: unknown;
    context_paths?: unknown;
    enrich?: unknown;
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

  const intent = typeof body.intent === "string" ? body.intent.trim() : "";
  if (intent.length === 0) {
    host.sendJson(res, 400, {
      error: "intent_required",
      message: "intent 不能为空：请用一句自然语言说明要改什么",
    });
    return;
  }
  if (intent.length > 4000) {
    host.sendJson(res, 400, {
      error: "intent_too_long",
      message: `intent 长度 ${intent.length} 超过 4000 字符上限`,
    });
    return;
  }

  const contextPaths = Array.isArray(body.context_paths)
    ? body.context_paths
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
        .slice(0, 50)
    : [];

  // 独立账本：与 Worker/合同账本分文件、分累计值
  const ledger = SupervisorBudgetLedger.independent({
    repoRoot: host.repoRoot,
  });
  if (ledger.isBlocked()) {
    host.sendJson(res, 402, {
      error: "BUDGET_EXHAUSTED",
      code: SUPERVISOR_BUDGET_ERROR_CODE,
      message:
        "Supervisor 独立日预算已用尽；这不会影响 Worker 的合同预算，但也无法继续生成草案。",
      budget: ledger.snapshot(),
    });
    return;
  }

  // enrich 语义：
  // - true  → 必须 L1；未配置则 409（不静默降级）
  // - false → 强制纯 L0
  // - 省略 → 有注入则 L1，否则 L0（「有配置则 enrich，无则 L0」）
  const wantEnrich =
    body.enrich === true
      ? true
      : body.enrich === false
        ? false
        : host.supervisorEnrich !== undefined;
  if (body.enrich === true && host.supervisorEnrich === undefined) {
    host.sendJson(res, 409, {
      error: "ENRICH_NOT_CONFIGURED",
      message:
        "L1 白话补全未配置模型；去掉 enrich 可用纯 L0（零模型调用，仍产出规则理由）。",
    });
    return;
  }

  const now = new Date();
  const message: SupervisorMessage = {
    message_id: `msg_http_${randomUUID()}`,
    role: "user",
    text: intent,
    created_at: now.toISOString(),
    source: "ui",
  };

  const before = repoStatusFingerprint(host.repoRoot);
  try {
    const outcome = await generateContractDraft({
      repoRoot: host.repoRoot,
      messages: [message],
      // 圈选路径优先于文本推断：用户在架构图里点过的文件就是意图本身
      ...(contextPaths.length > 0
        ? { scope: { writablePaths: contextPaths } }
        : {}),
      trigger: "USER_REQUEST",
      now: () => now,
      ...(wantEnrich && host.supervisorEnrich !== undefined
        ? { enrich: host.supervisorEnrich, budgetLedger: ledger }
        : {}),
    });

    if (!outcome.generated) {
      host.sendJson(res, 409, { error: "DRAFT_NOT_GENERATED" });
      return;
    }

    const after = repoStatusFingerprint(host.repoRoot);
    if (before !== null && after !== null && before !== after) {
      host.sendJson(res, 500, {
        error: "ZERO_TOOL_VIOLATION",
        message:
          "草案生成期间仓库工作区被改动；已拒绝返回草案（Zero-Tool 只读契约被破坏）。",
      });
      return;
    }

    host.sendJson(res, 200, {
      draft: {
        // 未落盘的合同草案：lifecycle=DRAFT/DRAFT，可直接由前端继续编辑后提交
        contract: outcome.contract,
        plan: {
          writable_paths: outcome.plan.writable_paths,
          readonly_paths: outcome.plan.readonly_paths,
          strictly_forbidden_paths: outcome.plan.strictly_forbidden_paths,
          commands: outcome.plan.commands,
          budget: outcome.plan.budget,
          protected_files: outcome.plan.protected_files,
          protected_entry_names: outcome.plan.protected_entry_names,
          needs_protection_approval: outcome.plan.needs_protection_approval,
        },
        rationale: outcome.rationale,
        unresolved_questions: outcome.unresolved_questions,
        model_calls: outcome.model_calls,
        usage: outcome.usage ?? null,
      },
      budget: ledger.snapshot(),
    });
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === SUPERVISOR_BUDGET_ERROR_CODE) {
      host.sendJson(res, 402, {
        error: "BUDGET_EXHAUSTED",
        code: SUPERVISOR_BUDGET_ERROR_CODE,
        message: (err as Error).message,
        budget: ledger.snapshot(),
      });
      return;
    }
    if (err instanceof EnrichError) {
      // 502：上游模型/网络问题，便于前端区分「没配」与「配了但挂了」
      host.sendJson(res, 502, {
        error: err.enrichCode,
        message: err.message,
        budget: ledger.snapshot(),
      });
      return;
    }
    host.sendJson(res, 400, {
      error: "draft_generation_failed",
      message: (err as Error).message,
    });
  }
}
