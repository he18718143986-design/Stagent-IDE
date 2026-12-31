import type http from "node:http";
import { readPlan, writePlan } from "../project/plan-store";
import { nextStub } from "../../src/lib/project/next-stub";
import {
  applyPlanPatch,
  type PlanPatch,
} from "../../src/lib/project/plan-patch";
import type { RepoFacts } from "../../src/lib/project/project-plan";
import {
  httpStatusForErrorCode,
  plainMessageForErrorCode,
} from "../../src/lib/error-codes";
import { decompose, type ReadyPabView } from "../supervisor/decomposer";
import {
  ensureFullReadyPab,
  ensureMinimalReadyPab,
  loadSealedLedgerSchemeForMinimalPab,
  resolvePabForDecompose,
} from "../supervisor/pab/minimal-ready-pab";
import { explainLine, TraceBrokenError, E_TRACE_BROKEN } from "../trace/why";
import { loadModulesForRepo } from "../knowledge/modules-store";
import { impactClosure } from "../../src/lib/knowledge/impact-closure";

export interface ProjectRouteHost {
  readonly repoRoot: string;
  isAuthorized(req: http.IncomingMessage): boolean;
  sendJson(res: http.ServerResponse, status: number, body: unknown): void;
  readJsonBody(req: http.IncomingMessage): Promise<unknown>;
}

export async function handleProjectRoutes(
  host: ProjectRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
  pathname: string,
  parsedUrl: URL,
): Promise<boolean> {
  // TASK-L.10：读项目计划（含服务端权威下一份）
  if (method === "GET" && pathname === "/api/project/plan") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return true;
    }
    try {
      const plan = readPlan(host.repoRoot);
      if (!plan) {
        host.sendJson(res, 404, {
          error: "project plan not found",
          code: "E_PLAN_INVALID",
        });
        return true;
      }
      const next = nextStub(plan);
      host.sendJson(res, 200, {
        ok: true,
        plan,
        next_stub_id: next?.stub_id ?? null,
        next_stub: next,
      });
    } catch (err) {
      host.sendJson(res, 500, { error: (err as Error).message });
    }
    return true;
  }

  // TASK-L.8：计划补丁合并与分解器
  if (method === "POST" && pathname === "/api/project/plan/patch") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return true;
    }
    try {
      const body = (await host.readJsonBody(req)) as {
        patch?: PlanPatch;
        removed_by?: "user" | "replan";
        scheme?: unknown;
        repo_facts?: RepoFacts;
      };
      const patch = body.patch;
      if (!patch || !Array.isArray(patch.ops)) {
        host.sendJson(res, 400, { error: "patch.ops required" });
        return true;
      }
      // 用户 HTTP 路径只接受 remove_stub / reorder（供 L.10）
      for (const op of patch.ops) {
        if (op.op !== "remove_stub" && op.op !== "reorder") {
          host.sendJson(res, 422, {
            error: "only remove_stub and reorder are allowed",
            code: "E_PLAN_INVALID",
            rejected_op: op.op,
          });
          return true;
        }
      }
      const plan = readPlan(host.repoRoot);
      if (!plan) {
        host.sendJson(res, 404, {
          error: "project plan not found",
          code: "E_PLAN_INVALID",
        });
        return true;
      }
      // scheme / repo_facts：调用方传入；缺省用计划上的 scheme_id 占位最小视图
      const scheme = (body.scheme ?? {
        scheme_id: plan.scheme_id,
        scheme_revision: plan.scheme_revision,
        size_hint: "standard",
        goals: [],
        out_of_scope: [],
        modules: [],
        entities: [],
        acceptance: [],
      }) as Parameters<typeof applyPlanPatch>[2];
      const repoFacts: RepoFacts = body.repo_facts ?? {
        has_test_script: true,
        has_modules_yaml: true,
        existing_dirs: ["src"],
      };
      const removedBy =
        body.removed_by ??
        (patch.ops.some((o) => o.op === "remove_stub") ? "user" : "replan");
      const result = applyPlanPatch(plan, patch, scheme, repoFacts, {
        removed_by: removedBy,
      });
      if (!result.ok) {
        const status = httpStatusForErrorCode(result.code) ?? 409;
        host.sendJson(res, status, {
          ok: false,
          code: result.code,
          error: result.plain_message ?? result.code,
          violations: result.violations,
          discarded: result.discarded,
        });
        return true;
      }
      // 仅锁定丢弃、其余成功：仍写入（PD-08）
      writePlan(host.repoRoot, result.plan);
      host.sendJson(res, 200, {
        ok: true,
        plan: result.plan,
        discarded: result.discarded,
      });
    } catch (err) {
      host.sendJson(res, 500, { error: (err as Error).message });
    }
    return true;
  }

  if (
    method === "POST" &&
    pathname === "/api/project/architecture-baseline/ensure-minimal"
  ) {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return true;
    }
    try {
      // 资格判定读台账与密封证明；请求体 scheme（中栏投影）忽略，也不再强求。
      await host.readJsonBody(req);
      const ensured = ensureMinimalReadyPab({
        projectRoot: host.repoRoot,
      });
      if (!ensured.ok) {
        host.sendJson(res, 422, {
          ok: false,
          code: ensured.code,
          error: ensured.plain_message,
        });
        return true;
      }
      host.sendJson(res, 200, {
        ok: true,
        pab: ensured.pab,
        created: ensured.created,
      });
    } catch (err) {
      host.sendJson(res, 500, { error: (err as Error).message });
    }
    return true;
  }

  if (
    method === "POST" &&
    pathname === "/api/project/architecture-baseline/ensure-full"
  ) {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return true;
    }
    try {
      // 资格判定读台账与密封证明；请求体 scheme（中栏投影）忽略，也不再强求。
      await host.readJsonBody(req);
      const ensured = ensureFullReadyPab({
        projectRoot: host.repoRoot,
      });
      if (!ensured.ok) {
        host.sendJson(res, 422, {
          ok: false,
          code: ensured.code,
          error: ensured.plain_message,
        });
        return true;
      }
      host.sendJson(res, 200, {
        ok: true,
        pab: ensured.pab,
        created: ensured.created,
      });
    } catch (err) {
      host.sendJson(res, 500, { error: (err as Error).message });
    }
    return true;
  }

  if (method === "POST" && pathname === "/api/project/plan/decompose") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return true;
    }
    try {
      const body = (await host.readJsonBody(req)) as {
        scheme?: Parameters<typeof decompose>[0]["scheme"];
        repo_facts?: RepoFacts;
        pab?: ReadyPabView | null;
        project_id?: string;
      };
      // 分解输入读台账与密封证明；请求体 scheme（中栏投影）忽略，也不再强求。
      const loaded = loadSealedLedgerSchemeForMinimalPab(host.repoRoot);
      if (!loaded.ok) {
        host.sendJson(res, 422, {
          ok: false,
          code: loaded.code,
          error: loaded.plain_message,
          violations: [],
          model_calls: 0,
        });
        return true;
      }
      const repoFacts: RepoFacts = body.repo_facts ?? {
        has_test_script: true,
        has_modules_yaml: true,
        existing_dirs: ["src"],
      };
      const existing = readPlan(host.repoRoot);
      const resolved = resolvePabForDecompose({
        projectRoot: host.repoRoot,
        pab: body.pab ?? null,
      });
      if (resolved.failure && resolved.pab === null) {
        host.sendJson(res, 422, {
          ok: false,
          code: resolved.failure.code,
          error: resolved.failure.plain_message,
          violations: [],
          model_calls: 0,
        });
        return true;
      }
      const result = await decompose({
        scheme: loaded.scheme,
        repoFacts,
        pab: resolved.pab,
        existingPlan: existing,
        ...(body.project_id !== undefined
          ? { project_id: body.project_id }
          : {}),
      });
      if (!result.ok) {
        host.sendJson(res, 422, {
          ok: false,
          code: result.code,
          error: result.plain_message,
          violations: result.violations ?? [],
          model_calls: result.model_calls,
        });
        return true;
      }
      writePlan(host.repoRoot, result.plan);
      host.sendJson(res, 200, {
        ok: true,
        plan: result.plan,
        patch: result.patch,
        model_calls: result.model_calls,
      });
    } catch (err) {
      host.sendJson(res, 500, { error: (err as Error).message });
    }
    return true;
  }

  // TASK-L.13：追踪链反查「这段为什么存在」
  if (method === "GET" && pathname === "/api/trace/why") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return true;
    }
    const filePath = parsedUrl.searchParams.get("path") ?? "";
    const lineRaw = parsedUrl.searchParams.get("line") ?? "";
    const line = Number(lineRaw);
    if (!filePath.trim() || !Number.isInteger(line) || line < 1) {
      host.sendJson(res, 400, {
        error: "path and positive integer line are required",
        code: "E_TRACE_BROKEN",
      });
      return true;
    }
    // 拒绝绝对路径与 .. 逃逸
    const rel = filePath.replace(/\\/g, "/");
    if (rel.startsWith("/") || rel.includes("..")) {
      host.sendJson(res, 400, {
        error: "path must be repo-relative without ..",
        code: "E_TRACE_BROKEN",
      });
      return true;
    }
    try {
      const result = await explainLine({
        repoRoot: host.repoRoot,
        path: rel,
        line,
      });
      host.sendJson(res, 200, result);
    } catch (err) {
      if (err instanceof TraceBrokenError) {
        host.sendJson(res, 404, {
          ok: false,
          code: err.code,
          error: err.message,
          ring: err.ring,
          detail: err.detail,
          commit: err.commit ?? null,
          contract_id: err.contract_id ?? null,
          plain_message: plainMessageForErrorCode(E_TRACE_BROKEN),
        });
        return true;
      }
      host.sendJson(res, 500, { error: (err as Error).message });
    }
    return true;
  }

  // TASK-L.18：系统知识库只读 API（/api/knowledge/*；与 /api/design/* 错开）
  if (method === "GET" && pathname === "/api/knowledge/modules") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return true;
    }
    try {
      const loaded = loadModulesForRepo(host.repoRoot);
      if (!loaded.ok) {
        host.sendJson(res, 200, {
          ok: false,
          modules: [],
          edges: [],
          reason: loaded.reason,
          message:
            loaded.reason === "missing"
              ? "还没有系统模块地图。等知识库引导合同写好 docs/system/modules.yaml 后，这里会显示模块卡和依赖。"
              : `modules.yaml 无法解析：${loaded.detail}`,
        });
        return true;
      }
      const edges: Array<{ from: string; to: string }> = [];
      for (const m of loaded.data.modules) {
        for (const dep of m.depends_on) {
          edges.push({ from: m.id, to: dep });
        }
      }
      host.sendJson(res, 200, {
        ok: true,
        modules: loaded.data.modules.map((m) => ({
          id: m.id,
          name: m.name,
          purpose: m.purpose,
          paths: m.paths,
          depends_on: m.depends_on,
          interfaces: m.interfaces,
        })),
        edges,
        reason: null,
        message: null,
      });
    } catch (err) {
      host.sendJson(res, 500, { error: (err as Error).message });
    }
    return true;
  }

  if (method === "GET" && pathname === "/api/knowledge/impact") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return true;
    }
    const filePath = parsedUrl.searchParams.get("path") ?? "";
    const rel = filePath.replace(/\\/g, "/");
    if (!rel.trim()) {
      host.sendJson(res, 400, { error: "path is required" });
      return true;
    }
    if (rel.startsWith("/") || rel.includes("..")) {
      host.sendJson(res, 400, {
        error: "path must be repo-relative without ..",
      });
      return true;
    }
    try {
      const loaded = loadModulesForRepo(host.repoRoot);
      if (!loaded.ok) {
        host.sendJson(res, 200, {
          path: rel,
          owners: [],
          affected: [],
          edges: [],
          empty_reason: "no_modules",
        });
        return true;
      }
      const result = impactClosure({
        modules: loaded.data.modules,
        path: rel,
        interfaceConsumers: loaded.interfaceConsumers,
      });
      host.sendJson(res, 200, result);
    } catch (err) {
      host.sendJson(res, 500, { error: (err as Error).message });
    }
    return true;
  }

  return false;
}
