import type http from "node:http";
import fs from "node:fs";
import path from "node:path";
import type { ContractOrchestrator } from "../pipeline/orchestrator";
import {
  clearDesignDependencySurprise,
  readDesignDependencySurprise,
} from "../supervisor/design/design-dependency-surprise";
import { synthesizeSchemeFromPlan } from "../supervisor/design/scheme-from-plan";
import { readSchemeLedger } from "../supervisor/intent-compiler/scheme-ledger-store";
import { readPlan } from "../project/plan-store";
import {
  applyContractStubTerminal,
  stubIdFromContract,
  triggerRedecomposeIfNeeded,
} from "../project/contract-sequence";
import type { RepoFacts } from "../../src/lib/project/project-plan";

export interface DesignRouteHost {
  readonly repoRoot: string;
  readonly orchestrator: ContractOrchestrator;
  sendJson(res: http.ServerResponse, status: number, body: unknown): void;
  sendActionError(res: http.ServerResponse, err: unknown): void;
  emitContractUpdate(contract: {
    contract_id: string;
    lifecycle_state: string;
    approval?: { status?: string };
  }): number;
  readJsonBody(req: http.IncomingMessage): Promise<unknown>;
}

/**
 * TASK-J.19：DN-2 依赖意外卡 HTTP。
 * - GET  /api/design/:contractId/dependency-surprise
 * - POST /api/design/:contractId/dependency-allow  → resolveDesignDependencyAllow
 * - POST /api/design/:contractId/dependency-deny   → abort（不插依赖桩）
 * 不路由到 resume；不改派工面。
 */
export async function handleDesignRoutes(
  host: DesignRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
  pathname: string,
): Promise<void> {
  const match = pathname.match(
    /^\/api\/design\/([^/]+)\/(dependency-surprise|dependency-allow|dependency-deny)$/,
  );
  if (!match) {
    host.sendJson(res, 404, { error: "Not Found", path: pathname });
    return;
  }
  const contractId = decodeURIComponent(match[1]!);
  const action = match[2]!;
  const store = host.orchestrator.getStore();
  const contract = store.get(contractId);
  if (!contract) {
    host.sendJson(res, 404, {
      error: "Contract not found",
      contract_id: contractId,
    });
    return;
  }

  if (method === "GET" && action === "dependency-surprise") {
    const surprise = readDesignDependencySurprise(host.repoRoot, contractId);
    if (!surprise) {
      host.sendJson(res, 404, {
        error: "No DESIGN_NEEDS_DEPENDENCY surprise",
        code: "E_DESIGN_SURPRISE_MISSING",
        contract_id: contractId,
      });
      return;
    }
    host.sendJson(res, 200, {
      ok: true,
      surprise,
      lifecycle_state: contract.lifecycle_state,
    });
    return;
  }

  if (method === "POST" && action === "dependency-deny") {
    if (contract.lifecycle_state !== "PENDING_RESUME") {
      host.sendJson(res, 409, {
        error: `expected PENDING_RESUME, got ${contract.lifecycle_state}`,
        code: "E_INVALID_STATE_TRANSITION",
      });
      return;
    }
    const suspensionPath = path.join(
      host.repoRoot,
      ".stagent",
      "records",
      contractId,
      "suspension.json",
    );
    let suspensionReason: string | null = null;
    try {
      if (fs.existsSync(suspensionPath)) {
        const raw = JSON.parse(fs.readFileSync(suspensionPath, "utf8")) as {
          reason?: string;
        };
        suspensionReason = raw.reason ?? null;
      }
    } catch {
      suspensionReason = null;
    }
    if (suspensionReason !== "DESIGN_NEEDS_DEPENDENCY") {
      host.sendJson(res, 409, {
        error: "suspension is not DESIGN_NEEDS_DEPENDENCY",
        code: "E_DESIGN_SURPRISE_MISMATCH",
        suspension_reason: suspensionReason,
      });
      return;
    }
    try {
      const body = (await host.readJsonBody(req)) as {
        reviewer?: string;
        reason?: string;
      };
      const aborted = await host.orchestrator.abort(contractId, {
        reviewer: body.reviewer ?? "local-user",
        reason:
          body.reason ??
          "DN-2: user denied new dependency; aborting without dependency stub",
      });
      clearDesignDependencySurprise(host.repoRoot, contractId);
      host.emitContractUpdate(aborted);
      host.sendJson(res, 200, {
        ok: true,
        choice: "deny",
        contract: aborted,
      });
    } catch (err) {
      host.sendActionError(res, err);
    }
    return;
  }

  if (method === "POST" && action === "dependency-allow") {
    if (contract.lifecycle_state !== "PENDING_RESUME") {
      host.sendJson(res, 409, {
        error: `expected PENDING_RESUME, got ${contract.lifecycle_state}`,
        code: "E_INVALID_STATE_TRANSITION",
      });
      return;
    }
    const suspensionPath = path.join(
      host.repoRoot,
      ".stagent",
      "records",
      contractId,
      "suspension.json",
    );
    let suspensionReason: string | null = null;
    try {
      if (fs.existsSync(suspensionPath)) {
        const raw = JSON.parse(fs.readFileSync(suspensionPath, "utf8")) as {
          reason?: string;
        };
        suspensionReason = raw.reason ?? null;
      }
    } catch {
      suspensionReason = null;
    }
    if (suspensionReason !== "DESIGN_NEEDS_DEPENDENCY") {
      host.sendJson(res, 409, {
        error: "suspension is not DESIGN_NEEDS_DEPENDENCY",
        code: "E_DESIGN_SURPRISE_MISMATCH",
        suspension_reason: suspensionReason,
      });
      return;
    }

    const body = (await host.readJsonBody(req)) as {
      dependencies?: Array<{ name: string; version: string; why: string }>;
      original_stub_id?: string;
      reason?: string;
    };
    const surprise = readDesignDependencySurprise(host.repoRoot, contractId);
    const dependencies =
      Array.isArray(body.dependencies) && body.dependencies.length > 0
        ? body.dependencies
        : (surprise?.dependencies ?? []);
    if (dependencies.length === 0) {
      host.sendJson(res, 400, {
        error: "dependencies required",
        code: "E_NO_DEPENDENCY",
      });
      return;
    }

    const plan = readPlan(host.repoRoot);
    if (!plan) {
      host.sendJson(res, 404, {
        error: "project plan not found",
        code: "E_PLAN_INVALID",
      });
      return;
    }

    let originalStubId =
      (typeof body.original_stub_id === "string" && body.original_stub_id) ||
      surprise?.original_stub_id ||
      stubIdFromContract(contract);
    if (!originalStubId) {
      const byContract = plan.contracts.find(
        (c) => c.contract_id === contractId,
      );
      originalStubId = byContract?.stub_id ?? null;
    }
    if (!originalStubId) {
      host.sendJson(res, 400, {
        error: "original_stub_id required",
        code: "E_STUB_NOT_FOUND",
      });
      return;
    }

    const ledger = readSchemeLedger(host.repoRoot);
    const scheme = ledger?.state.draft
      ? {
          scheme_id: ledger.state.draft.scheme_id,
          scheme_revision: ledger.state.draft.scheme_revision,
          size_hint: ledger.state.draft.size_hint,
          goals: ledger.state.draft.goals,
          out_of_scope: ledger.state.draft.out_of_scope,
          modules: ledger.state.draft.modules,
          entities: ledger.state.draft.entities,
          acceptance: ledger.state.draft.acceptance,
        }
      : synthesizeSchemeFromPlan(plan);

    const existingDirs: string[] = [];
    for (const d of ["src", "tests", "docs", "daemon"]) {
      if (fs.existsSync(path.join(host.repoRoot, d))) existingDirs.push(d);
    }
    let hasTestScript = false;
    try {
      const pkgPath = path.join(host.repoRoot, "package.json");
      if (fs.existsSync(pkgPath)) {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
          scripts?: Record<string, string>;
        };
        hasTestScript = typeof pkg.scripts?.["test"] === "string";
      }
    } catch {
      hasTestScript = false;
    }
    const repoFacts: RepoFacts = {
      has_test_script: hasTestScript,
      has_modules_yaml: fs.existsSync(
        path.join(host.repoRoot, "docs", "system", "modules.yaml"),
      ),
      existing_dirs: existingDirs,
    };

    try {
      const resolved = await host.orchestrator.resolveDesignDependencyAllow(
        contractId,
        {
          plan,
          scheme,
          repoFacts,
          originalStubId,
          dependencies,
          ...(body.reason ? { reason: body.reason } : {}),
        },
      );
      clearDesignDependencySurprise(host.repoRoot, contractId);
      host.emitContractUpdate(resolved.aborted);
      // L.9：ABORTED → 桩 aborted；必要时触发重新分解（与 abort 路由对齐）
      let redecompose_requested = false;
      const abortedStubId =
        stubIdFromContract(resolved.aborted) ?? originalStubId;
      if (abortedStubId) {
        const sync = applyContractStubTerminal(
          host.repoRoot,
          abortedStubId,
          "aborted",
          resolved.aborted.contract_id,
        );
        if (sync?.redecompose && sync.plan) {
          const req = triggerRedecomposeIfNeeded(
            host.repoRoot,
            sync.plan,
            abortedStubId,
            resolved.aborted.contract_id,
          );
          redecompose_requested = Boolean(req);
        }
      }
      host.sendJson(res, 200, {
        ok: true,
        choice: "allow",
        contract: resolved.aborted,
        dependency_stub_id: resolved.dependencyStubId,
        plan: resolved.plan,
        contract_bytes_unchanged:
          resolved.contractBytesBeforeAllow ===
          resolved.contractBytesAfterAllow,
        redecompose_requested,
      });
    } catch (err) {
      host.sendActionError(res, err);
    }
    return;
  }

  host.sendJson(res, 405, { error: "Method Not Allowed" });
}
