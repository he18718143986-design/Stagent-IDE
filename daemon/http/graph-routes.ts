import type http from "node:http";
import fs from "node:fs";
import path from "node:path";
import type { IpcFrameType } from "../../src/lib/ipc/frames";
import type { SoftwareContract } from "../../src/lib/contract.schema";
import type { TaskGraphEngine } from "../graph/graph-engine";
import { TargetMigrationError } from "../graph/graph-engine";
import type { ContractOrchestrator } from "../pipeline/orchestrator";
import { collectWorktreeEvidence } from "../graph/evidence-collector";
import type {
  IlluminationInput,
  VerificationCommandResult,
} from "../graph/illumination-verifier";
import {
  E_COMMAND_NOT_RESOLVED,
  E_COMMAND_SPAWN_FAILED,
} from "../graph/illumination-verifier";
import {
  ensureAllowedCommand,
  resolveStagentCli,
  resolvedCommandString,
} from "../cli-host/resolve-stagent-cli";
import { buildVerifyCommandLogDetail } from "../graph/verify-command-snippet";
import type { SupervisorProposalV1 } from "../../src/lib/graph/task-graph";
import { appendDaemonLog } from "../core/debug-log";
import { runCommand, E_UNAUTHORIZED_COMMAND } from "../runner/command-runner";
import {
  ensureTaskWorktree,
  getWorktreePath,
  DirtyWorktreeConfirmationRequiredError,
  WorktreeError,
} from "../git/worktree-manager";

export interface GraphRouteHost {
  readonly repoRoot: string;
  readonly graphEngine: TaskGraphEngine;
  readonly orchestrator: ContractOrchestrator;
  readJsonBody(req: http.IncomingMessage): Promise<unknown>;
  sendJson(res: http.ServerResponse, status: number, body: unknown): void;
  sendActionError(res: http.ServerResponse, err: unknown): void;
  emitContractUpdate(contract: SoftwareContract): number;
  broadcast<T>(type: IpcFrameType, payload?: T): number;
}

/**
 * C.10p：图谱开工/核销前确保合同任务 Worktree 物理存在。
 *
 * 批准时会建树；MERGED / 清理 / 崩溃后图仍可能挂着合同。这里自愈重建，
 * 基线优先合同 base_branch，缺失则回退 main/master/HEAD。
 */
export async function ensureGraphTaskWorktree(
  host: GraphRouteHost,
  contractIdHint?: string,
): Promise<
  | { ok: true; worktreePath: string; created: boolean }
  | {
      ok: false;
      status: number;
      body: Record<string, unknown>;
    }
> {
  const snapshot = host.graphEngine.getGraph();
  if (!snapshot) {
    return {
      ok: false,
      status: 404,
      body: {
        error: "TASK_GRAPH_NOT_FOUND",
        code: "E_GRAPH_NOT_FOUND",
        message: "尚未生成任务图谱",
      },
    };
  }
  const contractId = contractIdHint ?? snapshot.contract_id;
  if (contractIdHint && contractIdHint !== snapshot.contract_id) {
    return {
      ok: false,
      status: 409,
      body: {
        error: "contract_mismatch",
        code: "E_GRAPH_NOT_FOUND",
        message: `图谱所属合同为 ${snapshot.contract_id}，与请求不一致`,
      },
    };
  }
  const contract = host.orchestrator.getStore().get(contractId);
  if (!contract) {
    return {
      ok: false,
      status: 409,
      body: {
        error: "contract_not_found",
        code: "E_GRAPH_NOT_FOUND",
        message: `图谱所属合同 ${contractId} 不存在`,
      },
    };
  }
  try {
    const ensured = await ensureTaskWorktree({
      repoRoot: host.repoRoot,
      contractId,
      preferredBaseBranch: contract.authorization.git.base_branch,
    });
    return {
      ok: true,
      worktreePath: ensured.worktreePath,
      created: ensured.created,
    };
  } catch (err) {
    if (err instanceof DirtyWorktreeConfirmationRequiredError) {
      return {
        ok: false,
        status: 409,
        body: {
          error: "worktree_dirty_confirmation_required",
          code: "E_WORKTREE_DIRTY",
          message: err.message,
          dirty_count: err.dirtyFiles.length,
          dirty_files: err.dirtyFiles,
          plain_message: err.guidance.plain_message,
          exclusion_suggestions: err.guidance.exclusion_suggestions,
          dirty_exclusions: err.guidance.dirty_exclusions,
        },
      };
    }
    const message =
      err instanceof WorktreeError
        ? err.message
        : err instanceof Error
          ? err.message
          : String(err);
    return {
      ok: false,
      status: 409,
      body: {
        error: "worktree_ensure_failed",
        code: "E_WORKTREE_UNAVAILABLE",
        message: `无法准备任务 Worktree：${message}`,
      },
    };
  }
}

/**
 * Task Graph 控制面（架构 §3.3 / §3.4，TASK-C.7）。
 *
 * 四个端点都只碰 `TaskGraphEngine`，没有任何一处直接写
 * `.stagent/specs/task_graph.json`——"Daemon 独占权威状态"靠这一点保证。
 *
 * - `GET  /api/graph`               读取当前权威快照
 * - `POST /api/graph/proposal`      从 Supervisor 提案建图（全 PENDING）
 * - `POST /api/graph/nodes/start`   按拓扑序开工
 * - `POST /api/graph/verify`        提交物理证据并判定是否点亮
 * - `POST /api/graph/stale`         外部改码 → 节点降级 + 合同降级
 */
export async function handleTaskGraphRoutes(
  host: GraphRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
  url: URL,
): Promise<void> {
  try {
    if (method === "GET" && url.pathname === "/api/graph") {
      const contractId = url.searchParams.get("contract_id") ?? undefined;
      const graph = host.graphEngine.getGraph(contractId);
      if (!graph) {
        host.sendJson(res, 404, {
          error: "TASK_GRAPH_NOT_FOUND",
          code: "E_GRAPH_NOT_FOUND",
          message: host.graphEngine.lastLoadError ?? "尚未生成任务图谱",
        });
        return;
      }
      host.sendJson(res, 200, { graph });
      return;
    }

    if (method === "POST" && url.pathname === "/api/graph/proposal") {
      const body = (await host.readJsonBody(req)) as {
        proposal?: unknown;
      };
      if (!body.proposal) {
        host.sendJson(res, 400, {
          error: "proposal_required",
          code: "E_PROPOSAL_INVALID",
          message: "proposal 不能为空",
        });
        return;
      }
      const graph = host.graphEngine.createFromProposal(
        body.proposal as SupervisorProposalV1,
      );
      host.sendJson(res, 200, { graph });
      return;
    }

    if (method === "POST" && url.pathname === "/api/graph/nodes/start") {
      const body = (await host.readJsonBody(req)) as { node_id?: unknown };
      if (typeof body.node_id !== "string" || body.node_id === "") {
        host.sendJson(res, 400, {
          error: "node_id_required",
          code: "E_GRAPH_UNKNOWN_NODE",
          message: "node_id 不能为空",
        });
        return;
      }
      // C.10p：开工前确保任务 Worktree 存在（合入后清理 / 历史图仍可施工）
      const ensured = await ensureGraphTaskWorktree(host);
      if (!ensured.ok) {
        host.sendJson(res, ensured.status, ensured.body);
        return;
      }
      const graph = host.graphEngine.startNode(body.node_id);
      host.sendJson(res, 200, { graph });
      return;
    }

    if (method === "POST" && url.pathname === "/api/graph/targets/migrate") {
      // TASK-J.61：把 J.60 之前生成的既有图目标迁移到新判定。
      // 显式接口 + dry_run，不做启动静默迁移；图仍只经 TaskGraphEngine 写。
      const body = (await host.readJsonBody(req)) as Record<string, unknown>;
      const contractIdFromBody =
        typeof body["contract_id"] === "string" ? body["contract_id"] : "";
      const snapshot = host.graphEngine.getGraph();
      if (!snapshot) {
        host.sendJson(res, 404, {
          error: "TASK_GRAPH_NOT_FOUND",
          code: "E_GRAPH_NOT_FOUND",
          message: host.graphEngine.lastLoadError ?? "尚未生成任务图谱",
        });
        return;
      }
      const contractId = contractIdFromBody || snapshot.contract_id;
      const contract = host.orchestrator.getStore().get(contractId);
      if (!contract) {
        host.sendJson(res, 404, {
          error: "contract_not_found",
          code: "E_CONTRACT_NOT_FOUND",
          message: `合同 ${contractId} 不存在`,
        });
        return;
      }
      if (contract.contract_id !== snapshot.contract_id) {
        host.sendJson(res, 409, {
          error: "contract_graph_mismatch",
          code: "E_GRAPH_STALE_SNAPSHOT",
          message: `合同 ${contract.contract_id} 与当前图所属合同 ${snapshot.contract_id} 不一致`,
        });
        return;
      }
      try {
        const result = host.graphEngine.migrateTargets({
          commands: contract.verification_spec?.commands ?? [],
          dryRun: body["dry_run"] === true,
          ...(typeof body["graph_id"] === "string"
            ? { expectedGraphId: body["graph_id"] }
            : {}),
        });
        host.sendJson(res, 200, {
          migrated: result.migrated,
          dry_run: result.dry_run,
          retired: result.retired,
          kept: result.kept,
          revision_before: result.revision_before,
          revision_after: result.revision_after,
          graph: result.graph,
        });
      } catch (err) {
        if (err instanceof TargetMigrationError) {
          host.sendJson(res, 409, {
            error: "target_migration_rejected",
            code: err.code,
            message: err.message,
          });
          return;
        }
        throw err;
      }
      return;
    }

    if (method === "POST" && url.pathname === "/api/graph/verify") {
      const body = (await host.readJsonBody(req)) as Record<string, unknown>;
      const nodeId = typeof body["node_id"] === "string" ? body["node_id"] : "";
      if (nodeId === "") {
        host.sendJson(res, 400, {
          error: "node_id_required",
          code: "E_GRAPH_UNKNOWN_NODE",
          message: "node_id 不能为空",
        });
        return;
      }

      // OP-32-A：命令退出码由 Daemon 在 Worktree 内实采，禁止前端伪造。
      // 入参若包含 command_results 或 execution_exit_code，直接拒绝；
      // MANUAL 节点的 manual_approved / manual_approved_source 放行路径除外。
      const hasForbiddenFields =
        body["command_results"] !== undefined ||
        body["execution_exit_code"] !== undefined;
      if (hasForbiddenFields) {
        host.sendJson(res, 400, {
          error: "forged_verification_fields_forbidden",
          code: E_UNAUTHORIZED_COMMAND,
          message:
            "客户端不得伪造 command_results 或 execution_exit_code；退出码必须由 Daemon 在 Worktree 内实采",
        });
        return;
      }

      const snapshot = host.graphEngine.getGraph();
      if (!snapshot) {
        host.sendJson(res, 404, {
          error: "TASK_GRAPH_NOT_FOUND",
          code: "E_GRAPH_NOT_FOUND",
          message: "尚未生成任务图谱",
        });
        return;
      }
      const node = snapshot.nodes.find((item) => item.node_id === nodeId);
      if (!node) {
        host.sendJson(res, 400, {
          error: "unknown_node",
          code: "E_GRAPH_UNKNOWN_NODE",
          message: `图中不存在节点 ${nodeId}`,
        });
        return;
      }
      const contract = host.orchestrator.getStore().get(snapshot.contract_id);
      if (!contract) {
        host.sendJson(res, 409, {
          error: "contract_not_found",
          code: "E_GRAPH_NOT_FOUND",
          message: `图谱所属合同 ${snapshot.contract_id} 不存在`,
        });
        return;
      }

      // C.10p：核销采证前若 Worktree 缺失则重建（避免合入清理后 409）
      const ensured = await ensureGraphTaskWorktree(host, snapshot.contract_id);
      if (!ensured.ok) {
        host.sendJson(res, ensured.status, ensured.body);
        return;
      }

      const worktreePath = getWorktreePath(host.repoRoot, snapshot.contract_id);

      // OP-32-A：安全边界与白名单匹配
      // 合同白名单：verification_spec.commands
      const contractCommands = contract.verification_spec.commands ?? [];
      const allowedCommands = contractCommands.map((spec) =>
        [spec.executable, ...spec.args].join(" ").trim(),
      );

      // 如果请求携带了可选命令别名 command_alias，查表并校验
      const requestedAlias =
        typeof body["command_alias"] === "string" &&
        body["command_alias"].trim() !== ""
          ? body["command_alias"].trim()
          : undefined;

      if (requestedAlias !== undefined) {
        const aliasInContract = contractCommands.some(
          (c) => c.alias === requestedAlias,
        );
        if (!aliasInContract) {
          host.sendJson(res, 400, {
            error: "unauthorized_command_alias",
            code: E_UNAUTHORIZED_COMMAND,
            message: `命令别名 ${requestedAlias} 不在合同白名单中`,
          });
          return;
        }
      }

      // 实采命令退出码：对 COMMAND 模式节点运行其声明命令（或指定别名命令）
      const collectedCommandResults: VerificationCommandResult[] = [];

      if (node.verification_mode === "COMMAND") {
        const targetAliases = requestedAlias
          ? [requestedAlias]
          : node.verification_commands;

        for (const alias of targetAliases) {
          const spec = contractCommands.find((c) => c.alias === alias);
          if (!spec) {
            host.sendJson(res, 400, {
              error: "unauthorized_command_alias",
              code: E_UNAUTHORIZED_COMMAND,
              message: `节点所需命令别名 ${alias} 不在合同白名单中`,
            });
            return;
          }

          const cmdCwd = spec.working_directory
            ? path.resolve(worktreePath, spec.working_directory)
            : worktreePath;

          const resolved = resolveStagentCli({
            executable: spec.executable,
            args: spec.args,
          });
          if (!resolved.ok) {
            collectedCommandResults.push({
              alias,
              error: E_COMMAND_NOT_RESOLVED,
              reason: resolved.reason,
            });
            try {
              appendDaemonLog(host.repoRoot, {
                level: "error",
                kind: "graph_verify_command",
                code: E_COMMAND_NOT_RESOLVED,
                detail: buildVerifyCommandLogDetail({
                  alias,
                  stdout: "",
                  stderr: "",
                  includeSnippets: true,
                  error: E_COMMAND_NOT_RESOLVED,
                  reason: resolved.reason,
                }),
              });
            } catch {
              /* 日志失败不改核销判定 */
            }
            continue;
          }

          const commandStr = resolvedCommandString(resolved);
          ensureAllowedCommand(allowedCommands, commandStr);

          try {
            const runRes = await runCommand(commandStr, {
              cwd: cmdCwd,
              argv: {
                executable: resolved.executable,
                args: resolved.args,
              },
              allowedCommands,
              timeoutMs: 30_000,
              maxOutputChars: 20_000,
              networkPolicy:
                contract.authorization.execution_permissions.network_policy,
            });
            collectedCommandResults.push({
              alias,
              exit_code: runRes.exitCode,
            });
            try {
              appendDaemonLog(host.repoRoot, {
                level: runRes.exitCode === 0 ? "info" : "error",
                kind: "graph_verify_command",
                ...(runRes.exitCode === 0 ? {} : { code: "E_COMMAND_FAILED" }),
                detail: buildVerifyCommandLogDetail({
                  alias,
                  stdout: runRes.stdout,
                  stderr: runRes.stderr,
                  includeSnippets: runRes.exitCode !== 0,
                  exit_code: runRes.exitCode,
                }),
              });
            } catch {
              /* 日志失败不改核销判定 */
            }
          } catch (err: unknown) {
            const errCode = (err as { code?: string })?.code;
            const hasExit =
              typeof (err as { exitCode?: number })?.exitCode === "number";
            const isTimeout = errCode === "E_COMMAND_TIMEOUT";
            const isUnauthorized = errCode === E_UNAUTHORIZED_COMMAND;
            if (!hasExit && !isTimeout && !isUnauthorized) {
              const spawn_code =
                typeof errCode === "string" && errCode.length > 0
                  ? errCode
                  : "spawn_error";
              collectedCommandResults.push({
                alias,
                error: E_COMMAND_SPAWN_FAILED,
                spawn_code,
              });
              try {
                appendDaemonLog(host.repoRoot, {
                  level: "error",
                  kind: "graph_verify_command",
                  code: E_COMMAND_SPAWN_FAILED,
                  detail: buildVerifyCommandLogDetail({
                    alias,
                    stdout: "",
                    stderr: "",
                    includeSnippets: true,
                    error: E_COMMAND_SPAWN_FAILED,
                    spawn_code,
                  }),
                });
              } catch {
                /* 日志失败不改核销判定 */
              }
              continue;
            }
            const exitCode = hasExit
              ? (err as { exitCode: number }).exitCode
              : isTimeout
                ? 124
                : isUnauthorized
                  ? 126
                  : 1;
            collectedCommandResults.push({
              alias,
              exit_code: exitCode,
            });
            try {
              appendDaemonLog(host.repoRoot, {
                level: "error",
                kind: "graph_verify_command",
                code: isTimeout
                  ? "E_COMMAND_TIMEOUT"
                  : isUnauthorized
                    ? E_UNAUTHORIZED_COMMAND
                    : "E_COMMAND_FAILED",
                detail: buildVerifyCommandLogDetail({
                  alias,
                  stdout: "",
                  stderr: "",
                  includeSnippets: true,
                  exit_code: exitCode,
                }),
              });
            } catch {
              /* 日志失败不改核销判定 */
            }
          }
        }
      }

      const collected = await collectWorktreeEvidence({
        repoRoot: host.repoRoot,
        contractId: snapshot.contract_id,
        targetFiles: node.target_files,
        scope: contract.authorization.file_system_scope,
      });
      if (!collected.worktree_available) {
        host.sendJson(res, 409, {
          error: "worktree_unavailable",
          code: "E_WORKTREE_UNAVAILABLE",
          message: `任务 Worktree 不存在：${collected.worktree_path}`,
        });
        return;
      }

      const sideEffects = Array.isArray(body["side_effects"])
        ? body["side_effects"]
            .filter(
              (item): item is Record<string, unknown> =>
                typeof item === "object" && item !== null,
            )
            .map((item) => ({
              path: typeof item["path"] === "string" ? item["path"] : "",
              before_sha256:
                typeof item["before_sha256"] === "string"
                  ? item["before_sha256"]
                  : null,
              after_sha256:
                typeof item["after_sha256"] === "string"
                  ? item["after_sha256"]
                  : null,
            }))
            .filter((item) => item.path !== "")
        : [];

      const evidence: Omit<IlluminationInput, "node" | "now"> = {
        files_written: collected.files_written,
        file_hashes: collected.file_hashes,
        scope_valid: collected.scope_valid,
        commit_sha: collected.commit_sha,
        command_results: collectedCommandResults,
        ...(typeof body["expected_exit_code"] === "number"
          ? { expected_exit_code: body["expected_exit_code"] }
          : {}),
        ...(typeof body["manual_approved"] === "boolean"
          ? { manual_approved: body["manual_approved"] }
          : {}),
        ...(body["manual_approved_source"] === "ui_click"
          ? { manual_approved_source: "ui_click" as const }
          : {}),
        ...(typeof body["syntax_check_exit_code"] === "number"
          ? { syntax_check_exit_code: body["syntax_check_exit_code"] }
          : {}),
        ...(sideEffects.length > 0 ? { side_effects: sideEffects } : {}),
      };

      const { result, graph } = host.graphEngine.verifyNode(nodeId, evidence);
      host.sendJson(res, 200, {
        illuminated: result.illuminated,
        ...(result.illuminated
          ? {}
          : { code: result.code, message: result.message }),
        ...(collected.scope_violations.length > 0
          ? { scope_violations: collected.scope_violations }
          : {}),
        graph,
      });
      return;
    }

    if (method === "POST" && url.pathname === "/api/graph/stale") {
      const body = (await host.readJsonBody(req)) as {
        contract_id?: unknown;
        paths?: unknown;
      };
      const paths = Array.isArray(body.paths)
        ? body.paths.filter((item): item is string => typeof item === "string")
        : [];
      if (paths.length === 0) {
        host.sendJson(res, 400, {
          error: "paths_required",
          message: "paths 至少需要一个变更路径",
        });
        return;
      }

      const staleIds = host.graphEngine.markStale(paths);
      const graph = host.graphEngine.getGraph();
      const contractId =
        typeof body.contract_id === "string"
          ? body.contract_id
          : (graph?.contract_id ?? null);

      // §3.4 级联降级：任一 STALE_REVERIFY 出现，AUDITED 合同原子退回 VERIFYING。
      // 图已过期但合同不存在/不是 AUDITED 时不报错——降级是安全动作，不是前置条件。
      let demoted = false;
      if (staleIds.length > 0 && contractId !== null) {
        const contract = host.orchestrator.getStore().get(contractId);
        if (contract?.lifecycle_state === "AUDITED") {
          const next = host.orchestrator.getStore().transition({
            contractId,
            lifecycleState: "VERIFYING",
          });
          host.emitContractUpdate(next);
          demoted = true;
        }
        host.broadcast("SCOPE_ALERT", {
          contract_id: contractId,
          code: "E_EVIDENCE_STALE",
          message:
            "外部文件改动使节点证据过期；相关节点已降级为 STALE_REVERIFY，等待重新验证",
        });
      }

      host.sendJson(res, 200, {
        node_ids: staleIds,
        contract_demoted: demoted,
        graph,
      });
      return;
    }

    host.sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    host.sendActionError(res, err);
  }
}
