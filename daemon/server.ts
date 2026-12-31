import http from "node:http";
import {
  readJsonRequestBody,
  writeJsonResponse,
  sendContractActionError,
} from "./http/http-response";
import {
  DEFAULT_PERSISTENCE_GC_INTERVAL_MS,
  E_MODEL_GATEWAY_CHILD_UNAVAILABLE,
  type DaemonServerOptions,
  type DaemonStatusResponse,
  type ModelGatewayChildFault,
  type ModelGatewayChildWiringOptions,
  type PersistenceRecoveryReport,
} from "./server-options";
import { defaultChatAdapters } from "./chat/default-adapters";
import { withModelGatewayReadinessGate } from "./worker/cli-host/model-gateway-readiness-gate";
export {
  DEFAULT_PERSISTENCE_GC_INTERVAL_MS,
  E_MODEL_GATEWAY_CHILD_UNAVAILABLE,
} from "./server-options";
export type {
  DaemonServerOptions,
  DaemonStatusResponse,
  ModelGatewayChildFault,
  ModelGatewayChildWiringOptions,
  PersistenceRecoveryReport,
} from "./server-options";
import fs from "node:fs";
import path from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { WebSocket } from "ws";
import { WebSocketGateway } from "./ws/websocket-gateway";
import { findAvailablePort, PortFinderOptions } from "./core/port-finder";
import {
  acquirePidLock,
  releasePidLock,
  readPidLock,
  PidLockInfo,
  PidLockError,
} from "./core/pid-lock";
import {
  createFrame,
  chunkWorkerLog,
  isClientToServerAllowed,
  isIpcFrame,
  MAX_FRAME_BYTES,
  WS_CLOSE_UNAUTHORIZED,
  type AuthPayload,
  type DemoPreviewStatusPayload,
  type RealPlaytestStatusPayload,
  type IpcFrame,
  type IpcFrameType,
} from "../src/lib/ipc/frames";
import {
  DEMO_ORIGIN_FORBIDDEN,
  isDemoPreviewOrigin,
} from "../src/lib/ipc/demo-origin";
import {
  isRealPreviewOrigin,
  REAL_ORIGIN_FORBIDDEN,
} from "../src/lib/ipc/real-preview-origin";
import {
  resolveConsolePublicDir,
  tryServeConsoleStatic,
} from "./console/static-host";

import {
  createDemoPreviewServer,
  type DemoPreviewServer,
  type DemoPreviewServerOptions,
} from "./supervisor/demo/preview-server";
import {
  assertDemoConfirmedForWrite,
  buildMinimalPrototypeDemo,
  confirmDemoPrototype,
  readDemoConfirm,
  writePrototype,
} from "./supervisor/demo/prototypes";
import {
  buildStudioManagerDemo,
  isStudioManagerIntent,
} from "./supervisor/demo/studio-manager-demo";
import {
  buildPersonalTasksDemo,
  isPersonalTasksIntent,
} from "./supervisor/demo/personal-tasks-demo";
import {
  buildSmallShopDemo,
  isSmallShopIntent,
} from "./supervisor/demo/small-shop-demo";
import {
  evaluateLatestDemoGate,
  evaluateSnapshotDemoGate,
  type DemoSignGateDecision,
} from "./supervisor/demo/signing-gate";
import {
  evaluateSchemeAcceptanceQuality,
  hasQualifiedSchemeAcceptance,
  SCHEME_ACCEPTANCE_EMPTY_MESSAGE,
  WEAK_ACCEPTANCE_MESSAGE,
} from "../src/lib/journey/scheme-draft";
import {
  readSchemeSnapshot,
  writeSchemeSnapshot,
  schemeBindingFromSnapshot,
  SchemeSnapshotConflictError,
  parseSourceTurnRefs,
  sealFrozenQuotes,
  parseTrustTier,
  parseShownPlainTextSha256,
  collectItemQuoteBacklinks,
  evaluateSchemeItemBacklinks,
  FROZEN_QUOTE_MAX_CHARS,
  type FrozenQuotes,
  type FrozenQuotesFailureReason,
  type TrustTier,
} from "./pipeline/scheme-snapshot-store";
import {
  computeTurnTextSha256,
  readTranscript,
} from "./supervisor/intent-compiler/transcript-store";
import { explainLine, TraceBrokenError, E_TRACE_BROKEN } from "./trace/why";
import { loadModulesForRepo } from "./knowledge/modules-store";
import { impactClosure } from "../src/lib/knowledge/impact-closure";
import { ReleaseManager, listReleaseRecords } from "./release/release-manager";
import { ReleaseInvariantError } from "../src/lib/release/release";
import {
  loadOrInitLedgerState,
  markSchemeDraftFrozenCas,
} from "./supervisor/intent-compiler/scheme-ledger-store";
import {
  assertContractScopeAllowed,
  WritableScopePolicyError,
} from "./supervisor/scope-gate";
import {
  assertScopePlanFreshForFreeze,
  assertSignedContractMatchesSnapshot,
  preflightScopePlan,
  SchemeSnapshotMismatchError,
  ScopeInvariantBrokenError,
  ScopePlanDriftError,
} from "./supervisor/scope-preflight";
import { recordConfirmAuthorizations } from "./supervisor/authorization-allowlist-store";
import type { ScopePlan } from "../src/lib/journey/scope-plan";
import {
  createRealPreviewServer,
  type RealPreviewServer,
} from "./supervisor/preview/real-preview-server";
import {
  NO_PREVIEW_PLAIN_MESSAGE,
  pickPreviewCommand,
  startAppPreview,
  stopAppPreview,
  waitReady,
  type AppPreviewHandle,
} from "./supervisor/preview/app-runner";
import {
  E_PREVIEW_CONTAINER_BLOCKED,
  PREVIEW_IDENTITY_HEADER_NAME,
  PreviewContainerBlockedError,
  REAL_PREVIEW_PORT_RANGE,
  type PreviewIdentityHeader,
} from "./supervisor/preview/types";
import {
  createSessionToken,
  clearSessionToken,
  verifySessionToken,
  isLocalOrigin,
  isLocalHostAuthority,
} from "./core/session-token";
import { PreviewService } from "./supervisor/preview/daemon-preview-service";
import { handleDesignRoutes } from "./http/design-routes";
import { handleReleaseRoutes } from "./http/release-routes";
import { handleWorkerRoutes } from "./http/worker-routes";
import { handleNonceProbeRoute } from "./http/nonce-routes";
import { handleRepoRoutes } from "./http/repo-routes";
import { handleProjectRoutes } from "./http/project-routes";
import { handleWorktreeFilesRoute } from "./http/worktree-files-routes";
import { handlePlaytestRoutes } from "./http/playtest-routes";
import { handleVaultRoutes } from "./http/vault-routes";
import { handlePreviewRoutes } from "./http/preview-routes";
import {
  handleDesktopCreateEmptyProjectRoute,
  handleDesktopPickFolderRoute,
  handleRecentProjectsRoute,
  handleSessionRelaunchRoute,
} from "./http/desktop-routes";
import { VaultRuntime } from "./vault/vault-runtime";
import { handleTaskGraphRoutes } from "./http/graph-routes";
import {
  handleSchemeBacklinkPreviewRoute,
  handleSchemeSnapshotRoute,
  handleScopePreflightRoute,
} from "./http/scheme-routes";
import { handleSupervisorDraftRoute } from "./http/supervisor-draft-routes";
import { handleSupervisorPrototypeRoute } from "./http/prototype-routes";
import {
  handleClientEventsRoute,
  handleSchemeTurnRegisterRoute,
  handleSupervisorJourneyRoute,
  handleSurfaceLogRoute,
} from "./http/journey-routes";
import { handleSupervisorDisputeRoute } from "./http/dispute-routes";
import {
  handleIntentCompilerStatusRoute,
  handleIntentCompilerRetryRoute,
} from "./http/intent-compiler-routes";
import { resolveSafeWorktreePath } from "./http/file-context";
import { handleProtectionRoutes } from "./http/protection-routes";
import { handleChatRoutes } from "./http/chat-routes";
import { WorkerRegistrationRuntime } from "./worker/worker-registration-runtime";
import { ModelGatewayChildService } from "./worker/cli-host/model-gateway-child-service";
import {
  isRecentProjectPath,
  readRecentProjects,
  recordRecentProject,
} from "./core/recent-projects";
import {
  buildWorkspaceLaunchUrl,
  ensureWorkspaceSession,
} from "./core/open-workspace";
import {
  pickFolderMacOS,
  type PickFolderResult,
} from "./desktop/macos-folder-picker";
import { createEmptyProject } from "./desktop/create-empty-project";
import {
  appendClientTrace,
  appendDaemonLog,
  appendJourneyTurn,
  appendWorkerTerminalLog,
  newRequestId,
  readJourneyTurns,
} from "./core/debug-log";
import { SupervisorSessionManager } from "./supervisor/session-manager";
import { SUPERVISOR_SESSION_SCHEMA_VERSION } from "./supervisor/types";

import type { CompilerLoopStats } from "./supervisor/intent-compiler/host";
import { IntentCompilerService } from "./supervisor/intent-compiler/service";

import {
  recoverDaemonState,
  type RecoveryReport,
} from "./recovery/crash-recovery";
import {
  clearGatewayViolation,
  loadCurrentGatewayViolation,
} from "./guard/gateway-violation-store";
import { projectDeliveryState } from "../src/lib/state/delivery-state";
import { ContractOrchestrator } from "./pipeline/orchestrator";
import { IllegalContractTransitionError } from "./pipeline/contract-store";
import { TaskGraphEngine, TargetMigrationError } from "./graph/graph-engine";
import { collectWorktreeEvidence } from "./graph/evidence-collector";
import type {
  IlluminationInput,
  VerificationCommandResult,
} from "./graph/illumination-verifier";
import {
  E_COMMAND_NOT_RESOLVED,
  E_COMMAND_SPAWN_FAILED,
} from "./graph/illumination-verifier";
import {
  ensureAllowedCommand,
  resolveStagentCli,
  resolvedCommandString,
} from "./cli-host/resolve-stagent-cli";
import { buildVerifyCommandLogDetail } from "./graph/verify-command-snippet";
import type { SupervisorProposalV1 } from "../src/lib/graph/task-graph";
import { RequirementsStore } from "./supervisor/specs/requirements-store";
import { orchestrateJourney } from "./supervisor/journey/orchestrate";
import { buildJourneyLiveIncidentContext } from "../src/lib/journey/live-incident-context";
import { findTarget, loadReleaseTargets } from "./release/targets-store";
import { handlePlaytestEvidenceRequest } from "./playtest/evidence";
import { handleReferenceSnapshotsRequest } from "./playtest/reference-snapshots";
import { evaluatePlaytestGuard } from "./supervisor/preview/playtest-guard";
import {
  exportRedactedRecordsZip,
  cleanupProjectRecords,
} from "./pipeline/records-export-cleanup";
import {
  buildTimeoutFallbackReport,
  runDisputeSelfCheck,
} from "./supervisor/dispute";
import {
  DisputeTimeoutError,
  DISPUTE_TIMEOUT_MS,
  E_DISPUTE_TIMEOUT,
  type DisputeReport,
} from "./supervisor/dispute/types";
import {
  appendSurfaceLog,
  buildSurfaceLogEntries,
  parseSurfacePresentationRequest,
  surfacePhaseConflict,
} from "./supervisor/dispute/surface-log";
import { recordUserDisputeAttribution } from "./supervisor/dispute/attribution-wiring";
import {
  collectSealFact,
  extractKeywords,
  SpecFactSourceImpl,
} from "./supervisor/dispute/evidence-triad";
import {
  loadEvidenceSnapshot,
  loadLatestEvidenceSnapshot,
  recoverAndCompensateMergeArchives,
  squashMerge,
  TargetBranchAdvancedError,
  type RecoverAndCompensateMergeArchivesResult,
} from "./pipeline/merger";
import { pruneArchiveRetryQueue } from "./pipeline/records-archive";
import { getDefaultWitnessNonceStore } from "./pipeline/sandbox-witness-nonce";
import {
  dispatchNonceProbe,
  isNonceProbePath,
} from "./pipeline/sandbox-witness-nonce-http";
import {
  isContractLockResource,
  setContractLockLeaseObserver,
} from "./core/contract-mutex";
import { killProcessTree } from "./runner/process-tree";
import { runCommand, E_UNAUTHORIZED_COMMAND } from "./runner/command-runner";
import {
  addProtectionEntry,
  closeRound,
  decideApproval,
  drainProtectionRequests,
  ensureRoundStarted,
  loadProtectionList,
  loadRoundState,
  protectionMode,
  recommendProtections,
  removeProtectionEntry,
} from "./protection/protection-list";
import {
  clearCheckpoint,
  ensureCheckpoint,
  getCheckpoint,
  undoLatestCheckpoint,
} from "./protection/auto-checkpoint";
import {
  softwareContractSchema,
  applyContractScopeChange,
  ScopeChangeForbiddenError,
} from "../src/lib/contract.schema";
import { DeadlockResilience } from "./state/deadlock-resilience";
import { handleContractRoutes } from "./http/contract-routes";
import { handleRfiRoutes } from "./rfi/rfi-routes";
import {
  loadPresentationSnapshot,
  persistPresentation,
} from "./state/presentation-store";
import {
  projectContract,
  readLatestEvidenceSignal,
  readArchiveSignal,
  toStateChangedPayload,
  type DaemonRuntimeSignals,
} from "./state/presentation-projector";
import { PresentationBroadcaster } from "./state/presentation-broadcaster";
import { PersistenceHealingService } from "./lifecycle/persistence-healing";
import type { SoftwareContract } from "../src/lib/contract.schema";
import type { EvidenceBundle } from "../src/lib/evidence.schema";
import { EvidenceWatcherService } from "./watcher/evidence-watcher-service";
import { buildDependencyGraph, getOrCreateRepoGraph } from "./arch/graph";
import { readDiffFiles } from "./diff/diff-files";
import { launchEditor } from "./editor/launcher";
import {
  getModelSettings,
  getRuntimeKey,
  setRuntimeKey,
} from "./worker/key-store";
// TASK-W.6：daemon 启动 / 项目打开时装配默认受控 Worker 注册表
import {
  createDefaultWorkerRegistry,
  workerModelGatewayDockerOptions,
  type WorkerModelGatewayConfig,
} from "./worker/default-worker-registry";
import type { AdapterRegistry } from "./worker/adapter-registry";
import { WorkerRegistrationError } from "./worker/verify/worker-registration";
import { workerRegistrationHttpStatus } from "./http/worker-registration-status";
import {
  WorkerRegistrationService,
  createWorkerRuntimeContainerHost,
} from "./worker/verify/worker-registration-service";
import {
  createVault,
  getActiveVault,
  setActiveVault,
  VaultError,
  type Vault,
} from "./vault";
import { readPlan, writePlan } from "./project/plan-store";
import {
  readDesignDependencySurprise,
  clearDesignDependencySurprise,
} from "./supervisor/design/design-dependency-surprise";
import { synthesizeSchemeFromPlan } from "./supervisor/design/scheme-from-plan";
import { readSchemeLedger } from "./supervisor/intent-compiler/scheme-ledger-store";
import { projectSchemeAcceptance } from "./supervisor/intent-compiler/acceptance-projection";
import { projectSchemeMidpane } from "./supervisor/intent-compiler/scheme-midpane-projection";
import {
  applyContractStubTerminal,
  findInFlightContract,
  stubIdFromContract,
  triggerRedecomposeIfNeeded,
} from "./project/contract-sequence";
import { nextStub } from "../src/lib/project/next-stub";

import { applyPlanPatch, type PlanPatch } from "../src/lib/project/plan-patch";
import type { RepoFacts } from "../src/lib/project/project-plan";
import { decompose, type ReadyPabView } from "./supervisor/decomposer";
import {
  ensureFullReadyPab,
  ensureMinimalReadyPab,
  loadSealedLedgerSchemeForMinimalPab,
  resolvePabForDecompose,
} from "./supervisor/pab/minimal-ready-pab";
import {
  httpStatusForErrorCode,
  plainMessageForErrorCode,
} from "../src/lib/error-codes";
import { ChatSessionManager } from "./chat/session-manager";
import {
  decideWrite,
  listRepoTreePaths,
  readFileFor,
  recordViolation,
  SystemPathForbiddenError,
  type FileAccessContext,
} from "./editor/worktree-files";
import { deleteRepoPath } from "./editor/repo-delete";
import {
  createRepoPath,
  renameRepoPath,
  revealRepoPath,
} from "./editor/repo-fs-ops";
import {
  assertSafeContractId,
  getWorktreePath,
  execGit,
  ensureTaskWorktree,
  DirtyWorktreeConfirmationRequiredError,
  WorktreeError,
} from "./git/worktree-manager";
import { ensureGitInit, inspectGitRepo } from "./git/ensure-git-repo";
import { McpHttpServer } from "./mcp/http-server";
import { DockerContainerHost } from "./worker/cli-host/docker-container-host";
import { setVerificationContainerHost } from "./worker/sandbox/verification-container-runner";
import type { ContainerHostPort } from "./worker/sandbox/container-host";
import {
  CLAUDE_CODE_VERIFIED_ON,
  ClaudeCodeAdapter,
  type ClaudeCodeAdapterOptions,
} from "./worker/cli-host/claude-code-adapter";
import {
  E_MODEL_GATEWAY_CHILD_EXITED,
  ModelGatewayChildHost,
  type ModelGatewayChildExitInfo,
  type ModelGatewayChildHostOptions,
  type ModelGatewayChildState,
  type ModelGatewayChildUpstream,
} from "./worker/cli-host/model-gateway-child-host";
import type { ScopedWorktreeGateway } from "./mcp/gateway";
import {
  generateContractDraft,
  type DraftEnrichment,
} from "./supervisor/draft-generator";
import {
  SupervisorBudgetLedger,
  SUPERVISOR_BUDGET_ERROR_CODE,
} from "./supervisor/budget";
import { EnrichError } from "./supervisor/enrich-openai";
import type { SupervisorMessage } from "./supervisor/types";
import {
  acceptBaselineAsReference,
  getLatestBaseline,
  type BaselineArchive,
} from "./baseline";
import { BaselineService } from "./baseline/daemon-baseline-service";




export class StagentDaemon {
  readonly repoRoot: string;
  /** TASK-L.14：进程级保险库（启动时 hydrate） */
  readonly vaultRuntime: VaultRuntime;
  private releaseManager: ReleaseManager | null = null;
  readonly host: string;
  readonly version: string;
  readonly startPort: number;
  readonly endPort: number;
  readonly autoShutdownSignals: boolean;
  readonly enableCrashRecovery: boolean;
  readonly authTimeoutMs: number;
  readonly maxConnectionsPerWindow: number;
  readonly connectionWindowMs: number;
  readonly maxClients: number;

  private server: http.Server | null = null;
  private readonly webSocketGateway: WebSocketGateway;
  readonly mcpServer: McpHttpServer;
  private sessionToken: string | null = null;
  /** TASK-W.8：受限 MCP Token（仅允许访问 /api/mcp，供 Worker 最小权限通信） */
  private mcpToken: string | null = null;
  /** TASK-D.1b：安装包 dist/public（同源控制台）；缺失则为 null，不托管 */
  private readonly consolePublicDir: string | null;

  /** TASK-P1.10：持久化定时 GC（unref；stop() 清理） */
  private persistenceGcTimer: NodeJS.Timeout | null = null;
  private readonly persistenceGcIntervalMs: number;
  private readonly persistenceHealing: PersistenceHealingService;
  private currentPort: number | null = null;
  private running: boolean = false;
  private stopping: boolean = false;
  activeContracts: string[] = [];
  private signalCleanupFn: (() => void) | null = null;
  private lastRecoveryReport: RecoveryReport | null = null;
  readonly orchestrator: ContractOrchestrator;
  /**
   * TASK-W.7：受控 Worker 注册表句柄。
   * 与构造时传给编排器的是**同一个对象**（不是拷贝），故升格 / 降级在两处同时生效。
   */
  private readonly workerRegistry: AdapterRegistry;
  /** TASK-W.7：自助注册服务（懒建，避免无关启动路径触碰磁盘） */
  readonly workers: WorkerRegistrationRuntime;
  /** TASK-C.7：Task Graph 权威引擎（Daemon 独占，唯一写手） */
  readonly graphEngine: TaskGraphEngine;
  /** TASK-S.5：需求规范快照（懒加载，避免无关启动路径创建 specs 目录） */
  private requirementsStoreInstance: RequirementsStore | null = null;
  readonly chat: ChatSessionManager;
  readonly supervisorEnrich:
    | ((prompt: string) => Promise<DraftEnrichment> | DraftEnrichment)
    | undefined;
  /** TASK-B.2：并发多任务 Worktree 监听与失效引擎（按 contractId 寻址） */
  private readonly evidenceWatchers: EvidenceWatcherService;
  /** TASK-D.3：五类死锁自愈看门狗（D-1~D-5） */
  readonly deadlock: DeadlockResilience;
  /** TASK-C.12b：STATE_CHANGED 投影、落盘与广播 */
  private readonly presentation: PresentationBroadcaster;
  /** 已发起停止、尚在回收中的合同（投影层据此呈现 STOPPING） */
  readonly stoppingContracts: Set<string> = new Set();
  /**
   * TASK-D.3 / D-4：合并时检测到目标分支已前进的合同。
   * 投影层据此填 `target_branch_ahead`，前端呈现 CONFLICT 与二选一。
   * 在用户做出 merge-decision 之前一直保留；做出后清除。
   */
  readonly targetAdvancedContracts: Set<string> = new Set();
  /** TASK-S.6b / L.5 / C.11b：真机预览与隔离 Demo 预览 */
  readonly previews: PreviewService;
  private stopSweepFn: (() => void) | null = null;
  /** TASK-C.14：打开即扫的渐进基线 */
  private readonly baseline: BaselineService;
  /** TASK-J.10：意图编译器宿主（用户消息 → 方案补丁 CAS） */
  readonly intentCompiler: IntentCompilerService;
  /**
   * TASK-P1.67：网关独立子进程接线（opt-in）。
   * 未配置时保持既有 Daemon 启停行为；配置后 start 拉起、stop 回收。
   */
  private readonly modelGatewayChild: ModelGatewayChildService;

  constructor(options: DaemonServerOptions) {
    this.repoRoot = path.resolve(options.repoRoot);
    this.vaultRuntime = new VaultRuntime(this.repoRoot);
    this.modelGatewayChild = new ModelGatewayChildService(
      this.repoRoot,
      options.modelGatewayChild ?? null,
    );
    this.consolePublicDir =
      options.consolePublicDir !== undefined
        ? options.consolePublicDir
        : resolveConsolePublicDir();
    this.host = options.host ?? "127.0.0.1";
    this.version = options.version ?? "0.1.0";
    // 规范 TASK-D.1：动态端口探测范围 3001~3010
    this.startPort = options.startPort ?? 3001;
    this.endPort = options.endPort ?? 3010;
    this.autoShutdownSignals = options.autoShutdownSignals ?? false;
    this.enableCrashRecovery = options.enableCrashRecovery ?? true;
    this.persistenceGcIntervalMs =
      options.persistenceGcIntervalMs ?? DEFAULT_PERSISTENCE_GC_INTERVAL_MS;
    this.authTimeoutMs = options.authTimeoutMs ?? 5_000;
    this.maxConnectionsPerWindow = options.maxConnectionsPerWindow ?? 30;
    this.connectionWindowMs = options.connectionWindowMs ?? 10_000;
    this.maxClients = options.maxClients ?? 64;
    this.webSocketGateway = new WebSocketGateway({
      authTimeoutMs: this.authTimeoutMs,
      maxConnectionsPerWindow: this.maxConnectionsPerWindow,
      connectionWindowMs: this.connectionWindowMs,
      maxClients: this.maxClients,
      getSessionToken: () => this.sessionToken,
      onAuthenticated: (ws) => {
        this.replayPresentationState(ws);
      },
    });
    this.mcpToken = randomBytes(32).toString("hex");
    this.mcpServer = new McpHttpServer({
      gateway: () => this.orchestrator.getActiveGateway() ?? undefined,
      isAuthorized: (req) => this.isMcpAuthorized(req),
    });
    // §3.3：图状态由 Daemon 独占维护；每次变更都以全量快照广播给前端。
    // 订阅放在构造期而不是首个请求，保证"第一个连接建立前发生的变更"
    // 也能在后续连接拿到磁盘上的最新状态（getGraph 会读盘恢复）。
    this.graphEngine = new TaskGraphEngine({ repoRoot: this.repoRoot });
    this.graphEngine.subscribe((payload) => {
      this.broadcast("TASK_GRAPH_UPDATED", payload);
    });
    this.evidenceWatchers = new EvidenceWatcherService({
      repoRoot: this.repoRoot,
      graphEngine: this.graphEngine,
      broadcast: (type, payload) => this.broadcast(type, payload),
    });
    this.baseline = new BaselineService({
      repoRoot: this.repoRoot,
      version: this.version,
      broadcast: (type, payload) => this.broadcast(type, payload),
    });
    const workerModelGatewayConfig: WorkerModelGatewayConfig | undefined =
      this.modelGatewayChild.wiring === null
        ? undefined
        : { hostSocketPath: this.modelGatewayChild.wiring.socketPath };
    this.workerRegistry =
      options.workerRegistry ??
      (workerModelGatewayConfig === undefined
        ? createDefaultWorkerRegistry()
        : createDefaultWorkerRegistry({
            modelGateway: workerModelGatewayConfig,
          }));
    this.workers = new WorkerRegistrationRuntime({
      repoRoot: this.repoRoot,
      registry: this.workerRegistry,
    });

    let containerHost: ContainerHostPort | undefined;
    let verificationContainerHost: ContainerHostPort | undefined;
    if (process.env["STAGENT_DISABLE_CONTAINER"] === "1") {
      appendDaemonLog(this.repoRoot, {
        level: "warn",
        kind: "container_escape_hatch",
        code: "STAGENT_DISABLE_CONTAINER",
        detail: {
          source: "env:STAGENT_DISABLE_CONTAINER=1",
          message:
            "STAGENT_DISABLE_CONTAINER=1 is set; container isolation disabled via escape hatch",
        },
      });
      containerHost = undefined;
    } else if (options.containerHost !== undefined) {
      containerHost = options.containerHost ?? undefined;
    } else {
      try {
        const workerHost = createWorkerRuntimeContainerHost({
          repoRoot: this.repoRoot,
          ...(workerModelGatewayConfig === undefined
            ? {}
            : {
                modelGateway: workerModelGatewayDockerOptions(
                  workerModelGatewayConfig,
                ),
              }),
        });
        containerHost =
          workerModelGatewayConfig === undefined
            ? workerHost
            : withModelGatewayReadinessGate(workerHost, () =>
                this.assertModelGatewayChildReady(),
              );
      } catch (err) {
        containerHost = undefined;
        appendDaemonLog(this.repoRoot, {
          level: "warn",
          kind: "worker_container_overlay_unavailable",
          code: "E_WORKER_OVERLAY_UNAVAILABLE",
          detail: {
            message:
              "Worker container host node_modules overlay capability unavailable; SANDBOX_ENFORCED Worker dispatch remains fail-closed",
            reason: err instanceof Error ? err.message : String(err),
          },
        });
      }
    }

    // P1.81: verification uses a separate, digest-pinned image; it never changes
    // the existing OpenHands Worker host. Missing/invalid config is fail-closed.
    if (process.env["STAGENT_DISABLE_CONTAINER"] === "1") {
      verificationContainerHost = undefined;
    } else {
      const verificationImage = process.env["STAGENT_VERIFICATION_IMAGE"] ?? "";
      verificationContainerHost =
        /^ghcr\.io\/he18718143986-design\/ide-verification@sha256:[a-f0-9]{64}$/.test(
          verificationImage,
        )
          ? new DockerContainerHost({
              image: verificationImage,
              imagePullPolicy: "never",
              verificationRuntimeNodeModulesOverlay: true,
              repoRoot: this.repoRoot,
              namePrefix: "stagent-verify",
            })
          : undefined;
      if (verificationContainerHost === undefined) {
        appendDaemonLog(this.repoRoot, {
          level: "warn",
          kind: "verification_container_unconfigured",
          code:
            verificationImage.length === 0
              ? "E_VERIFICATION_IMAGE_NOT_CONFIGURED"
              : "E_VERIFICATION_IMAGE_DIGEST_REQUIRED",
          detail: {
            message:
              "Set STAGENT_VERIFICATION_IMAGE to ghcr.io/he18718143986-design/ide-verification@sha256:<64 lowercase hex>; the local image must already exist and verification remains fail-closed",
          },
        });
      }
    }

    setVerificationContainerHost(verificationContainerHost);

    // TASK-P1.12: 启动时将沙箱见证 Nonce 单例强制绑定至 Daemon 权威 repoRoot，消除 process.cwd() 漂移
    getDefaultWitnessNonceStore({ repoRoot: this.repoRoot });

    this.orchestrator = new ContractOrchestrator({
      repoRoot: this.repoRoot,
      // TASK-W.6：注入默认受控 Worker 注册表（可被 options.workerRegistry 覆盖）
      registry: this.workerRegistry,
      // TASK-P0.3a：注入 Worker 容器宿主端口
      containerHost,
      // TASK-P1.81：显式注入独立验证镜像宿主；undefined 必须保持 BLOCKED
      verificationContainerHost,
      // TASK-C.5：验证命令的逐行输出实时推给页面（脱敏在 runner 内完成）
      onTerminalLine: (contractId, stream, line) => {
        this.broadcast("TERMINAL_STREAM", {
          contract_id: contractId,
          stream,
          line,
        });
        try {
          appendWorkerTerminalLog(this.repoRoot, contractId, {
            source: "TERMINAL_STREAM",
            stream,
            lines: [line],
          });
        } catch {
          /* 日志失败不影响施工 */
        }
      },
      // TASK-W.4：运行时违规广播（能力漂移 / 未知通道 / 越界路径）
      onGatewayViolation: (violation) => {
        this.broadcast("GATEWAY_VIOLATION", violation);
      },
    });
    this.chat = new ChatSessionManager({
      repoRoot: this.repoRoot,
      adapters: options.chatAdapters ?? defaultChatAdapters(this.repoRoot),
      publish: (event) => {
        this.broadcast("CHAT_EVENT", event);
      },
    });
    this.supervisorEnrich = options.supervisorEnrich;
    this.intentCompiler = new IntentCompilerService({
      repoRoot: this.repoRoot,
      modelClient: options.intentCompilerModelClient,
      ...(options.intentCompilerSetTimeout === undefined
        ? {}
        : { setTimeoutFn: options.intentCompilerSetTimeout }),
      ...(options.intentCompilerClearTimeout === undefined
        ? {}
        : { clearTimeoutFn: options.intentCompilerClearTimeout }),
    });

    // TASK-D.3：看门狗只做"判定 + 调用钩子"，真实动作仍由编排层执行。
    // 这样五类死锁的处置路径与既有控制面保持同一条事实源，不产生第二套状态机。
    this.deadlock = new DeadlockResilience({
      abortContract: async (contractId, reason) => {
        const aborted = await this.orchestrator.abort(contractId, {
          reviewer: "system:deadlock-watchdog",
          reason,
        });
        this.emitContractUpdate(aborted);
      },
      isWorktreeAlive: (contractId) =>
        fs.existsSync(getWorktreePath(this.repoRoot, contractId)),
      healResume: async (contractId) => {
        const healed = await this.orchestrator.healResume(contractId);
        this.emitContractUpdate(healed);
      },
      writeTimeoutEvidence: async (contractId, info) => {
        await this.orchestrator.recordCommandTimeout(contractId, info);
      },
      // D-1 / D-5 共用同一条进程树回收路径（SIGTERM → 宽限 → SIGKILL）
      killProcessTree: async (_contractId, pid) => {
        if (pid === null) return;
        await killProcessTree(pid, { graceMs: 3_000 });
      },
      // D-2 回收只删锁文件本身：绝不触碰合同、证据或工作树。
      // 白名单式的路径判定（必须在 <repoRoot>/.stagent/locks/ 下且以 .lock 结尾），
      // 避免看门狗被任何一条异常记录"带偏"去删业务文件。
      releaseResource: (resource) => {
        if (!isContractLockResource(this.repoRoot, resource)) return;
        try {
          fs.rmSync(path.resolve(resource), { force: true });
        } catch {
          // 锁文件可能已被持有者释放
        }
      },
      onEvent: (event) => {
        // 死锁处置属安全事件：复用既有告警帧，控制台无需新增订阅
        this.broadcast("GATEWAY_VIOLATION", {
          source: "deadlock-watchdog",
          action: event.code,
          ...(event.contract_id === undefined
            ? {}
            : { contract_id: event.contract_id }),
          message: event.detail,
        });
      },
    });

    // D-2：把同一张租约表交给互斥锁层（全局注册，避免每个调用点各自持表）
    setContractLockLeaseObserver(this.deadlock);
    // D-5：命令执行在 Gateway 内，需由编排层把看门狗透传进去
    this.orchestrator.setDeadlock(this.deadlock);
    this.previews = new PreviewService({
      repoRoot: this.repoRoot,
      orchestrator: this.orchestrator,
      broadcast: (type, payload) => this.broadcast(type, payload),
      publishPresentationState: (contract, signals) =>
        this.presentation.publish(contract, signals),
      stoppingContracts: this.stoppingContracts,
      targetAdvancedContracts: this.targetAdvancedContracts,
    });
    this.presentation = new PresentationBroadcaster({
      repoRoot: this.repoRoot,
      deadlock: this.deadlock,
      stoppingContracts: this.stoppingContracts,
      targetAdvancedContracts: this.targetAdvancedContracts,
      isRealPreviewRunning: (contractId) =>
        this.previews.isRealPreviewRunning(contractId),
      broadcast: (type, payload) => this.broadcast(type, payload),
    });
    this.persistenceHealing = new PersistenceHealingService({
      repoRoot: this.repoRoot,
      orchestrator: this.orchestrator,
      publishPresentationState: (contract) =>
        this.presentation.publish(contract),
    });
  }

  /** 最近一次启动时的崩溃自愈报告（便于状态端点与测试观测） */
  getRecoveryReport(): RecoveryReport | null {
    return this.lastRecoveryReport;
  }

  /** TASK-P1.10：最近一次持久化自愈/GC 报告（启动或定时），只读观测 */
  getPersistenceRecoveryReport(): PersistenceRecoveryReport | null {
    return this.persistenceHealing.getReport();
  }

  get isRunning(): boolean {
    return this.running;
  }

  get port(): number | null {
    return this.currentPort;
  }

  get pid(): number {
    return process.pid;
  }

  /**
   * Start the Stagent Daemon:
   * 1. Dynamically finds an available port in the specified range (3001..3010)
   * 2. Acquires single-instance repository PID lock
   * 3. Starts HTTP listener with health check and graceful shutdown endpoints
   */
  async start(): Promise<{ port: number; pid: number }> {
    if (this.running) {
      throw new Error(
        `Stagent daemon is already running on port ${this.currentPort}`,
      );
    }

    const port = await findAvailablePort({
      startPort: this.startPort,
      endPort: this.endPort,
      host: this.host,
    });

    await acquirePidLock(this.repoRoot, port, {
      version: this.version,
    });

    // 规范 TASK-A.6 PASS-1：取得 PID 锁后自动扫描并自愈悬空合同
    if (this.enableCrashRecovery) {
      try {
        this.lastRecoveryReport = await recoverDaemonState({
          repoRoot: this.repoRoot,
        });
      } catch (err) {
        // 自愈失败不得阻止 Daemon 启动；错误在报告中留痕
        this.lastRecoveryReport = {
          scannedContracts: 0,
          scannedEvidence: 0,
          records: [],
          orphanWorktrees: [],
          pruned: false,
          errors: [(err as Error).message],
          cleanedLocks: [],
          retainedLocks: [],
        };
      }
      // TASK-P1.10（GAP-P19-02）：同一启动恢复点接入归档 Outbox 自愈与 Nonce/Outbox GC；
      // 内部逐步隔离，此处再兜一层，确保任何异常都不阻止启动
      try {
        this.persistenceHealing.run("startup");
      } catch (err) {
        this.persistenceHealing.recordStartupFailure(err);
      }
    }

    // 规范 TASK-D.1 PASS-2：单次随机会话 Token，独立于 PID 文件
    this.sessionToken = createSessionToken(this.repoRoot);
    this.mcpToken = randomBytes(32).toString("hex");

    // TASK-L.14：启动时挂载凭据保险库
    await this.vaultRuntime.initializeForStart();

    this.webSocketGateway.createServer();

    this.server = http.createServer((req, res) => {
      this.handleHttpRequest(req, res);
    });

    // Upgrade 阶段仅校验 Origin；Token 校验移至连接后第一帧 AUTH
    // （浏览器 WebSocket API 无法设置 Authorization 头，query 传 Token 会泄漏进日志）
    this.server.on("upgrade", (req, socket, head) => {
      this.webSocketGateway.handleUpgrade(
        req,
        socket as import("node:net").Socket,
        head,
      );
    });

    await new Promise<void>((resolve, reject) => {
      if (!this.server) {
        reject(new Error("Server instance missing"));
        return;
      }

      this.server.once("error", (err) => {
        reject(err);
      });

      this.server.listen(
        {
          port,
          host: this.host,
        },
        () => {
          resolve();
        },
      );
    });

    this.currentPort = port;
    this.running = true;
    this.stopping = false;
    // TASK-D.3：1s 粒度的死锁扫描；判据最小为 15s，无需更高精度
    this.stopSweepFn = this.deadlock.startAutoSweep(1_000);
    // TASK-C.14b：打开即自动扫（零弹窗；失败不挡启动）
    void this.ensureBaselineScan().catch(() => undefined);

    this.webSocketGateway.startHeartbeat();

    // TASK-P1.10：持久化定时 GC（unref，不阻止进程退出；stop() 清理）
    if (this.enableCrashRecovery && this.persistenceGcIntervalMs > 0) {
      this.persistenceGcTimer = setInterval(() => {
        try {
          this.persistenceHealing.run("interval");
        } catch {
          /* 定时 GC 尽力而为 */
        }
      }, this.persistenceGcIntervalMs);
      this.persistenceGcTimer.unref?.();
    }

    if (this.autoShutdownSignals) {
      this.installSignalHandlers();
    }

    // TASK-P1.67：opt-in 时拉起网关独立子进程；失败则回滚 HTTP 并 fail-closed。
    if (this.modelGatewayChild.wiring) {
      try {
        await this.modelGatewayChild.start();
      } catch (err) {
        try {
          await this.modelGatewayChild.stop();
        } catch {
          /* best-effort */
        }
        try {
          if (this.server) {
            await new Promise<void>((resolve) => {
              this.server?.close(() => resolve());
            });
            this.server = null;
          }
        } catch {
          /* best-effort */
        }
        this.webSocketGateway.rollbackAfterStartFailure();
        if (this.persistenceGcTimer) {
          clearInterval(this.persistenceGcTimer);
          this.persistenceGcTimer = null;
        }
        this.stopSweepFn?.();
        this.stopSweepFn = null;
        if (this.signalCleanupFn) {
          this.signalCleanupFn();
          this.signalCleanupFn = null;
        }
        clearSessionToken(this.repoRoot);
        this.sessionToken = null;
        await releasePidLock(this.repoRoot);
        this.running = false;
        this.stopping = false;
        this.currentPort = null;
        throw err;
      }
    }

    return { port, pid: process.pid };
  }

  /**
   * Gracefully stop the daemon:
   * 1. Closes HTTP server
   * 2. Releases PID lock
   * 3. Cleans up OS signal handlers
   */
  async stop(): Promise<void> {
    // TASK-L.14：卸下进程级保险库
    this.vaultRuntime.clear();
    if (!this.running || this.stopping) {
      return;
    }
    this.stopping = true;
    // TASK-D.3：停机时先撤掉扫描，避免看门狗在关闭过程中触发新的流转
    this.stopSweepFn?.();
    this.stopSweepFn = null;

    // TASK-P1.67：先回收网关子进程（SIGTERM→超时 SIGKILL），再关 HTTP。
    await this.modelGatewayChild.stop();

    // TASK-L.5 / S.6b：回收应用预览进程组 + 真机预览服务
    await this.previews.stopAll();

    if (this.signalCleanupFn) {
      this.signalCleanupFn();
      this.signalCleanupFn = null;
    }

    this.webSocketGateway.stopHeartbeat();
    if (this.persistenceGcTimer) {
      clearInterval(this.persistenceGcTimer);
      this.persistenceGcTimer = null;
    }

    await this.evidenceWatchers.stopAllEvidenceWatchers();
    this.intentCompiler.dispose();
    await this.chat.shutdown();

    this.webSocketGateway.closeAll();
    clearSessionToken(this.repoRoot);
    this.sessionToken = null;
    this.mcpToken = null;
    // TASK-L.16：停掉 LIVE 探活定时器
    this.releaseManager?.stopAllWatches();

    if (this.server) {
      await new Promise<void>((resolve) => {
        this.server?.close(() => {
          resolve();
        });
      });
      this.server = null;
    }

    await releasePidLock(this.repoRoot);

    this.running = false;
    this.stopping = false;
    this.currentPort = null;
  }

  /** 供 CLI / 测试读取本次会话 Token（服务端内存值） */
  getSessionToken(): string | null {
    return this.sessionToken;
  }

  /** TASK-P1.67：网关子进程状态（未接线时为 null）。 */
  getModelGatewayChildState(): ModelGatewayChildState | null {
    return this.modelGatewayChild.getState();
  }

  /** TASK-P1.67：网关子进程 pid（未接线 / 未拉起时为 undefined）。 */
  getModelGatewayChildPid(): number | undefined {
    return this.modelGatewayChild.getPid();
  }

  /** TASK-P1.67：fail-closed 故障态；非 null 表示子进程曾意外退出。 */
  getModelGatewayChildFault(): ModelGatewayChildFault | null {
    return this.modelGatewayChild.getFault();
  }

  /**
   * TASK-P1.67：健康时的 unix socket 路径。
   * 未接线、未就绪、或已 fail-closed 时抛 `E_MODEL_GATEWAY_CHILD_UNAVAILABLE`——不静默降级。
   */
  getModelGatewayChildSocketPath(): string {
    return this.modelGatewayChild.getSocketPath();
  }

  /** TASK-P1.67：审计用拉起命令（不含密钥）。未接线时返回 null。 */
  describeModelGatewayChildSpawn(): {
    executable: string;
    args: string[];
  } | null {
    return this.modelGatewayChild.describeSpawn();
  }

  /**
   * TASK-P1.67：fail-closed 门闩——异常退出或未就绪时拒绝继续「假绿」使用网关。
   */
  assertModelGatewayChildReady(): void {
    this.modelGatewayChild.assertReady();
  }

  /** TASK-W.8：供 Worker / 测试读取受限 MCP Token（仅允许访问 /api/mcp 端点） */
  getMcpToken(): string | null {
    return this.mcpToken;
  }

  /** TASK-W.8：动态更新/设置受管 MCP 端点绑定的 Gateway */
  setActiveGateway(gateway: ScopedWorktreeGateway | null | undefined): void {
    this.mcpServer.setGateway(gateway ?? undefined);
  }

  /** TASK-W.8：为 Worker 角色创建携带受管 MCP 端点认证与端口配置的 ClaudeCodeAdapter */
  createWorkerClaudeAdapter(
    options: Partial<ClaudeCodeAdapterOptions> = {},
  ): ClaudeCodeAdapter {
    return new ClaudeCodeAdapter({
      role: "worker",
      mcpPort: () => this.port ?? undefined,
      authToken: () => this.mcpToken ?? undefined,
      ...options,
    });
  }

  /** @internal 测试：冲洗防抖并等待编译循环空闲 */
  async flushIntentCompilerForTest(): Promise<void> {
    await this.intentCompiler.flushForTest();
  }

  /** @internal 测试：读取编译循环统计 */
  getIntentCompilerStatsForTest(): CompilerLoopStats | null {
    return this.intentCompiler.getStats();
  }

  getClientCount(): number {
    return this.webSocketGateway.getClientCount();
  }

  /** 广播任意协议帧（仅已鉴权客户端），返回成功发送的客户端数 */
  broadcast<T>(type: IpcFrameType, payload?: T): number {
    return this.webSocketGateway.broadcast(type, payload);
  }

  /** 日志流式推送（分片 + 有界截断，PASS-5）；TASK-C.17 同步有界落盘 */
  emitWorkerLog(contractId: string, lines: string[]): number {
    try {
      appendWorkerTerminalLog(this.repoRoot, contractId, {
        source: "WORKER_LOG",
        stream: "worker",
        lines,
      });
    } catch {
      /* 日志失败不影响施工 */
    }
    let sent = 0;
    for (const chunk of chunkWorkerLog(contractId, lines)) {
      sent += this.broadcast("WORKER_LOG", chunk);
    }
    return sent;
  }

  /**
   * 合同状态变更广播（Track C）。
   * 客户端据此立即刷新，无需等待下一轮轮询 —— 状态机是推的，不是拉的。
   */
  emitContractUpdate(contract: SoftwareContract): number {
    return this.presentation.emitContractUpdate(contract);
  }

  /** 断线重连/重启后，从 `.stagent/state.json` 还原全部展示态 */
  replayPresentationState(ws: WebSocket): number {
    return this.presentation.replay(ws);
  }

  /** 供 `GET /api/state` 读取（也便于测试断言落盘结果） */
  getPresentationSnapshot(): ReturnType<typeof loadPresentationSnapshot> {
    return this.presentation.snapshot();
  }

  /** 供测试/诊断：看门狗当前积压的条目 */
  getDeadlockPending(): ReturnType<DeadlockResilience["pendingCounts"]> {
    return this.deadlock.pendingCounts();
  }

  /**
   * Demo 预览生命周期广播（TASK-S.4 / §6.1）。
   * 预览服务只负责报告事件，由这里决定广播给已鉴权客户端。
   */
  emitDemoPreviewStatus(payload: DemoPreviewStatusPayload): number {
    return this.previews.emitDemoPreviewStatus(payload);
  }

  createDemoPreview(
    rootDir: string,
    options: Omit<DemoPreviewServerOptions, "rootDir" | "onStatusChange"> & {
      onStatusChange?: (payload: DemoPreviewStatusPayload) => void;
    } = {},
  ): DemoPreviewServer {
    return this.previews.createDemoPreview(rootDir, options);
  }

  emitRealPlaytestStatus(payload: RealPlaytestStatusPayload): number {
    return this.previews.emitRealPlaytestStatus(payload);
  }

  isRealPreviewRunning(contractId: string): boolean {
    return this.previews.isRealPreviewRunning(contractId);
  }

  get activePrototypeId(): string | null {
    return this.previews.activePrototypeId;
  }

  set activePrototypeId(value: string | null) {
    this.previews.activePrototypeId = value;
  }

  /**
   * TASK-S.6b / L.5：启动或挂载真机预览。
   * 优先在 Worktree 里跑用户应用（dev→start→preview）；否则静态目录；
   * 再没有则返回白话失败，不再默写占位桩（显式 stub:true 除外）。
   */
  async startRealPlaytest(input: {
    contractId: string;
    attachUrl?: string | undefined;
    expectedHeader?: PreviewIdentityHeader | undefined;
    rootDir?: string | undefined;
    worktreeDir?: string | undefined;
    /** 无业务产物时写一页白话桩（产品壳走通） */
    stub?: boolean | undefined;
    title?: string | undefined;
  }): Promise<RealPlaytestStatusPayload> {
    return this.previews.startRealPlaytest(input);
  }

  async stopRealPlaytest(
    contractId: string,
  ): Promise<RealPlaytestStatusPayload> {
    return this.previews.stopRealPlaytest(contractId);
  }

  /** Evidence 生成广播：携带结论，供控制台决定是否点亮「核销」 */
  emitEvidenceReady(contractId: string, evidence: EvidenceBundle): number {
    return this.broadcast("EVIDENCE_READY", {
      contract_id: contractId,
      evidence_id: evidence.evidence_id,
      verdict: evidence.verdict.status,
      can_merge: evidence.verdict.can_merge,
    });
  }

  /** legacy child_process 边界（spawn-whitelist 仅放行 daemon/server.ts）：系统选夹。 */
  pickFolder(): PickFolderResult {
    return pickFolderMacOS({ execFileSync });
  }

  getReleaseManager(): ReleaseManager {
    if (!this.releaseManager) {
      this.releaseManager = new ReleaseManager({
        repoRoot: this.repoRoot,
        vault: this.vaultRuntime.get(),
      });
    }
    return this.releaseManager;
  }

  isAuthorized(req: http.IncomingMessage): boolean {
    // HTTP API 仅接受 Authorization: Bearer（非浏览器客户端可用）。
    // 绝不接受 ?token= query（规范 TASK-D.1 FAIL：query 会进入访问日志与浏览器历史）
    // 注意：受限 mcpToken 绝不能通过本方法，严格限制在 /api/mcp 端点，杜绝 Worker 越权访问控制台 API
    const authHeader = req.headers.authorization;
    const headerToken =
      typeof authHeader === "string" && authHeader.startsWith("Bearer ")
        ? authHeader.slice("Bearer ".length).trim()
        : null;
    return verifySessionToken(headerToken, this.sessionToken);
  }

  /**
   * TASK-W.8 / TASK-P1.11: 受管 MCP 端点专用鉴权与权限隔离。
   * 双轨认证（最小权限原则）：
   * 1. Worker 进程凭受限 mcpToken 通行，严格限制在 /api/mcp 路由上调用已声明白名单工具；
   *    严格禁止 mcpToken 越权访问任何管理控制台 API（如 /api/contracts、/api/supervisor 等）。
   * 2. 控制台 / 调试工具凭主 sessionToken 亦可通行。
   */
  isMcpAuthorized(req: http.IncomingMessage): boolean {
    const authHeader = req.headers.authorization;
    const headerToken =
      typeof authHeader === "string" && authHeader.startsWith("Bearer ")
        ? authHeader.slice("Bearer ".length).trim()
        : null;
    if (!headerToken) return false;
    if (this.mcpToken && verifySessionToken(headerToken, this.mcpToken)) {
      return true;
    }
    return verifySessionToken(headerToken, this.sessionToken);
  }

  readJsonBody(req: http.IncomingMessage): Promise<unknown> {
    return readJsonRequestBody(req);
  }

  sendJson(res: http.ServerResponse, status: number, body: unknown): void {
    writeJsonResponse(res, status, body);
  }

  /**
   * 合同动作错误统一出口：并发/状态冲突映射 409（Conflict），
   * 其余仍为 400。错误码随响应回传，便于控制台区分「前置条件不足」与「手慢了」。
   */
  sendActionError(res: http.ServerResponse, err: unknown): void {
    sendContractActionError(res, err, (status, body) => this.sendJson(res, status, body));
  }

  async armEvidenceWatcher(
    contractId: string,
    evidenceId: string,
  ): Promise<void> {
    await this.evidenceWatchers.armEvidenceWatcher(contractId, evidenceId);
  }

  async stopEvidenceWatcher(contractId?: string): Promise<void> {
    await this.evidenceWatchers.stopEvidenceWatcher(contractId);
  }

  /** 测试自省：当前受武装监听的 contractId 列表 */
  getArmedContractIds(): string[] {
    return this.evidenceWatchers.getArmedContractIds();
  }

  /**
   * Zero-Tool 只读守卫：取一次**已跟踪文件**的工作区状态指纹。
   *
   * 只看已跟踪文件（`--untracked-files=no`）是有意为之：
   * - Supervisor 账本目录 `.stagent/` 是未跟踪的运行时状态，不应因此误判；
   * - 真正要防的是"草案生成顺手改了业务代码"。
   * 非 git 目录 / git 不可用时返回 null（诊断失败不阻断主流程）。
   */
  repoStatusFingerprint(): string | null {
    try {
      return execFileSync(
        "git",
        ["status", "--porcelain", "--untracked-files=no"],
        {
          cwd: this.repoRoot,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        },
      );
    } catch {
      return null;
    }
  }

  /**
   * 合同 ID 白名单 + worktrees 目录包含性校验（C.5 安全修复）。
   * 路由正则只挡 `/`，`..%2F..` 解码后仍可穿越；这里双重校验：
   * 1) ID 只允许 [A-Za-z0-9_-]；
   * 2) path.resolve 结果必须落在 <repo>/.stagent/worktrees 内。
   * 不满足一律抛错，由调用方返回 400，绝不返回任何目录内容。
   */
  resolveWorktreePath(contractId: string): string {
    return resolveSafeWorktreePath(this.repoRoot, contractId);
  }

  /**
   * `POST /api/supervisor/journey` —— 非技术旅程右侧唯一入口分流（TASK-S.6）。
   *
   * 根据白话意图静默路由：质疑 → dispute；大事 → 草案；小事 → Fast Path（免强制 Demo）。
   * 底座复用 S.2 / S.5 / requirements-store，不重砌引擎。
   */

  get requirementsStore(): RequirementsStore {
    if (this.requirementsStoreInstance === null) {
      this.requirementsStoreInstance = new RequirementsStore(this.repoRoot);
    }
    return this.requirementsStoreInstance;
  }

  private async handleHttpRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    // Host 头必须是回环地址（DNS Rebinding 防线，与 WS Upgrade 同理）
    if (!isLocalHostAuthority(req.headers.host)) {
      this.sendJson(res, 403, { error: "Forbidden" });
      return;
    }

    // TASK-S.4 / §4.4 P-16：Demo 预览来源一律 403，必须放在 CORS 放行之前。
    // 原因：isLocalOrigin 只校验主机名，会把 http://127.0.0.1:4100 当成本地合法来源，
    // 一旦先走 CORS 分支，Demo iframe 就拿到了跨源读响应的通行证。
    if (isDemoPreviewOrigin(req.headers.origin)) {
      this.sendJson(res, 403, {
        error: "Forbidden",
        code: DEMO_ORIGIN_FORBIDDEN,
      });
      return;
    }
    if (isRealPreviewOrigin(req.headers.origin)) {
      this.sendJson(res, 403, {
        error: "Forbidden",
        code: REAL_ORIGIN_FORBIDDEN,
      });
      return;
    }

    const parsedUrl = new URL(req.url ?? "/", `http://${this.host}`);
    const pathname = parsedUrl.pathname;
    const method = req.method ?? "GET";

    // TASK-C.17：API 请求默认 JSONL（静态资源跳过）
    const requestId = newRequestId();
    (
      req as http.IncomingMessage & { stagentRequestId?: string }
    ).stagentRequestId = requestId;
    const startedAt = Date.now();
    const shouldLogHttp =
      pathname.startsWith("/api/") ||
      pathname === "/health" ||
      pathname === "/api/status";
    if (shouldLogHttp) {
      res.on("finish", () => {
        try {
          appendDaemonLog(this.repoRoot, {
            kind: "http",
            requestId,
            route: `${method} ${pathname}`,
            code: String(res.statusCode),
            duration_ms: Date.now() - startedAt,
          });
        } catch {
          /* ignore */
        }
      });
    }

    // /api/mcp 自行执行严格 CORS allowlist 与 OPTIONS 403；不得被全局环回 CORS/OPTIONS 短路
    const isMcpRoute =
      pathname === "/api/mcp" || pathname.startsWith("/api/mcp/");
    if (!isMcpRoute) {
      // 本地控制台跨端口访问（Vite dev server）所需的 CORS；仅放行回环来源
      const origin = req.headers.origin;
      if (origin && isLocalOrigin(origin)) {
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Vary", "Origin");
        res.setHeader(
          "Access-Control-Allow-Headers",
          "authorization,content-type",
        );
        res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
      }
      if (method === "OPTIONS") {
        res.writeHead(204);
        res.end();
        return;
      }
    }

    // AUTH-03：最小化未鉴权存活探针，不暴露 pid/port/repoRoot/currentBranch/activeContracts
    if (method === "GET" && pathname === "/health") {
      this.sendJson(res, 200, {
        status: this.stopping ? "stopping" : "ok",
      });
      return;
    }

    // AUTH-03：完整运行状态仅对已鉴权会话开放
    if (method === "GET" && pathname === "/api/status") {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      const branchRes = await execGit(
        ["rev-parse", "--abbrev-ref", "HEAD"],
        this.repoRoot,
      ).catch(() => null);
      const payload: DaemonStatusResponse = {
        status: this.stopping ? "stopping" : "ok",
        version: this.version,
        pid: process.pid,
        port: this.currentPort ?? 0,
        repoRoot: this.repoRoot,
        currentBranch:
          branchRes?.exitCode === 0 ? branchRes.stdout || null : null,
        uptime: process.uptime(),
        activeContracts: [...this.activeContracts],
      };
      this.sendJson(res, 200, payload);
      return;
    }

    // AUTH-03：无钥匙一键重开已停用（返回 410 Gone，绝不签发/暴露 Token）
    if (pathname === "/api/session/relaunch") {
      handleSessionRelaunchRoute(this, req, res, method);
      return;
    }

    if (method === "GET" && pathname === "/api/state") {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      // 返回持久化快照本身，前端据此在首帧前也能还原界面
      this.sendJson(res, 200, this.getPresentationSnapshot());
      return;
    }

    // TASK-W.6：配置面只读诊断——列出已注册 Worker 适配器。
    // 沿用既有鉴权，不新增豁免、不削弱任何既有端点。
    // TASK-W.9b：dispatchable 与 requireControlledDispatch 门禁判定严格同源，
    // 不再硬编码 GATEWAY_ENFORCED，解决 W.7 挂账中的口径分叉。
    if (method === "GET" && pathname === "/api/adapters") {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      const adapters = this.orchestrator
        .listRegisteredAdapters()
        .map((entry) => ({
          adapter_id: entry.declaration.adapter_id,
          control_mode: entry.control_mode,
          kind: entry.adapter.kind,
          dispatchable: this.orchestrator.isAdapterDispatchable(
            entry.declaration.adapter_id,
          ),
        }));
      this.sendJson(res, 200, { adapters });
      return;
    }

    // TASK-W.7：Worker 自助注册 / 探测升格。
    // 沿用既有鉴权（不新增豁免）：注册与探测都会落盘，必须与其它写接口同权限。
    if (pathname === "/api/workers" || pathname.startsWith("/api/workers/")) {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      await handleWorkerRoutes(this, req, res, method, pathname);
      return;
    }

    if (
      await handleRepoRoutes(this, req, res, method, pathname, parsedUrl)
    ) {
      return;
    }
    if (
      await handleProjectRoutes(this, req, res, method, pathname, parsedUrl)
    ) {
      return;
    }

    // TASK-J.19：DN-2「可以/不行」设计依赖入口（命名空间 /api/design/*）
    if (pathname === "/api/design" || pathname.startsWith("/api/design/")) {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      await handleDesignRoutes(this, req, res, method, pathname);
      return;
    }

    // TASK-P1.18：Nonce 验收 / 运维探口（签发 / 消费 / 查询）。
    // 仅主 sessionToken（isAuthorized）；受限 mcpToken 不得越权访问。
    if (isNonceProbePath(pathname)) {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      await handleNonceProbeRoute(this, req, res, method, pathname);
      return;
    }

    // TASK-W.8：受管 MCP HTTP 端点（供 Worker 在 --strict-mcp-config 下挂接）
    if (pathname === "/api/mcp" || pathname.startsWith("/api/mcp/")) {
      if (method !== "OPTIONS" && !this.isMcpAuthorized(req)) {
        this.sendJson(res, 401, {
          error: "Unauthorized",
          message: "Bearer session or MCP token required",
        });
        return;
      }
      await this.mcpServer.handleHttpRequest(req, res);
      return;
    }

    // TASK-L.15：发布生命周期
    if (pathname === "/api/releases" || pathname.startsWith("/api/releases/")) {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      await handleReleaseRoutes(this, req, res, method, pathname);
      return;
    }

    if (
      await handlePlaytestRoutes(this, req, res, method, pathname, parsedUrl)
    ) {
      return;
    }
    if (await handleVaultRoutes(this, req, res, method, pathname)) {
      return;
    }

    // TASK-C.14：项目现状基线档案
    if (pathname.startsWith("/api/records")) {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      await this.handleRecords(req, res, method, pathname);
      return;
    }

    if (pathname.startsWith("/api/baseline")) {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      await this.handleBaseline(req, res, method, pathname);
      return;
    }

    if (pathname.startsWith("/api/graph")) {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      await handleTaskGraphRoutes(this, req, res, method, parsedUrl);
      return;
    }

    if (pathname === "/api/supervisor/dispute") {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      await handleSupervisorDisputeRoute(this, req, res, method);
      return;
    }

    if (pathname === "/api/supervisor/scheme-acceptance") {
      // 只读投影（挂账⑬ 方案 A）：不写盘，沿既有 Bearer 鉴权。
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      if (method !== "GET") {
        this.sendJson(res, 405, { error: "Method not allowed" });
        return;
      }
      this.sendJson(
        res,
        200,
        projectSchemeAcceptance(readSchemeLedger(this.repoRoot)),
      );
      return;
    }

    if (
      pathname === "/api/supervisor/intent/status" ||
      pathname === "/api/supervisor/intent/retry"
    ) {
      // TASK-P1.33：编译状态只读 / 显式同批重试；沿既有 Bearer 鉴权。
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      if (pathname === "/api/supervisor/intent/status") {
        handleIntentCompilerStatusRoute(this, res, method);
      } else {
        handleIntentCompilerRetryRoute(this, res, method);
      }
      return;
    }

    if (pathname === "/api/supervisor/scheme-midpane") {
      // TASK-J.22a：中栏只读投影；不写盘、无副作用、不触发封存。
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      if (method !== "GET") {
        this.sendJson(res, 405, { error: "Method not allowed" });
        return;
      }
      this.sendJson(
        res,
        200,
        projectSchemeMidpane(readSchemeLedger(this.repoRoot)),
      );
      return;
    }

    if (pathname === "/api/supervisor/surface-log") {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      await handleSurfaceLogRoute(this, req, res, method);
      return;
    }

    if (
      pathname === "/api/preview/real/start" ||
      pathname === "/api/preview/real/stop" ||
      pathname === "/api/preview/real/status"
    ) {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      await handlePreviewRoutes(this, req, res, method, pathname, parsedUrl);
      return;
    }

    if (pathname === "/api/desktop/pick-folder") {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      handleDesktopPickFolderRoute(this, req, res, method, pathname);
      return;
    }

    if (pathname === "/api/desktop/create-empty-project") {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      await handleDesktopCreateEmptyProjectRoute(
        this,
        req,
        res,
        method,
        pathname,
      );
      return;
    }

    if (pathname.startsWith("/api/recent-projects")) {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      await handleRecentProjectsRoute(this, req, res, method, pathname);
      return;
    }

    if (pathname === "/api/supervisor/prototype") {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      await handleSupervisorPrototypeRoute(this, req, res, method, parsedUrl);
      return;
    }

    if (pathname === "/api/supervisor/journey") {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      await handleSupervisorJourneyRoute(this, req, res, method, parsedUrl);
      return;
    }

    if (pathname === "/api/supervisor/turns") {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      await handleSchemeTurnRegisterRoute(this, req, res, method);
      return;
    }

    // TASK-C.17：前端轻量 UI trace → 同日志体系
    if (pathname === "/api/client-events") {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      await handleClientEventsRoute(this, req, res, method);
      return;
    }

    if (pathname === "/api/supervisor/scheme/backlink-preview") {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      await handleSchemeBacklinkPreviewRoute(this, req, res, method);
      return;
    }

    if (pathname === "/api/supervisor/scheme/freeze") {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      await handleSchemeSnapshotRoute(this, req, res, method, parsedUrl);
      return;
    }

    if (pathname === "/api/supervisor/scope/preflight") {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      await handleScopePreflightRoute(this, req, res, method);
      return;
    }

    if (pathname === "/api/supervisor/draft") {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      await handleSupervisorDraftRoute(this, req, res, method);
      return;
    }

    if (pathname === "/api/worktree/files") {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      await handleWorktreeFilesRoute(this, req, res, method, parsedUrl);
      return;
    }

    if (pathname.startsWith("/api/protection")) {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      await handleProtectionRoutes(this, req, res, method, pathname);
      return;
    }

    if (pathname.startsWith("/api/chat")) {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      await handleChatRoutes(this, req, res, method, pathname);
      return;
    }

    if (pathname === "/api/rfis" || pathname.startsWith("/api/rfis/")) {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      await handleRfiRoutes(this, req, res, method, pathname);
      return;
    }

    if (pathname.startsWith("/api/contracts")) {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, {
          error: "Unauthorized",
          message: "Bearer session token required",
        });
        return;
      }
      await handleContractRoutes(this, req, res, method, pathname);
      return;
    }

    if (method === "POST" && pathname === "/api/shutdown") {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      this.sendJson(res, 200, { status: "shutting_down" });
      // Asynchronously initiate graceful shutdown without blocking response
      setImmediate(() => {
        this.stop().catch((err) => {
          console.error("[Stagent Daemon] Error during shutdown:", err);
        });
      });
      return;
    }

    // TASK-D.1b：API 未命中时尝试同源托管控制台静态资源（dist/public）
    const staticResult = tryServeConsoleStatic(req, res, this.consolePublicDir);
    if (staticResult.served) {
      return;
    }

    this.sendJson(res, 404, {
      error: "Not Found",
      path: pathname,
    });
  }

  /**
   * TASK-C.14：确保基线渐进扫在跑（打开即扫；已有进行中则复用）。
   */
  ensureBaselineScan(force = false): Promise<BaselineArchive> {
    return this.baseline.ensureBaselineScan(force);
  }

  /**
   * GET  /api/baseline           —— 读最新档案；若无则触发打开即扫
   * POST /api/baseline/scan      —— 强制重扫
   * POST /api/baseline/accept    —— 「认可此基线作为后续参考」（≠授权施工）
   */

  /**
   * TASK-H.8：records 脱敏导出 / 单项目清理（本地权威，不上云）。
   * POST /api/records/export   —— 脱敏 zip
   * POST /api/records/cleanup  —— 幂等清除 .stagent/records/
   */
  private async handleRecords(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    method: string,
    pathname: string,
  ): Promise<void> {
    if (method !== "POST") {
      this.sendJson(res, 405, { error: "Method not allowed" });
      return;
    }
    if (pathname === "/api/records/export") {
      let outPath: string | undefined;
      try {
        const body = (await this.readJsonBody(req).catch(() => ({}))) as {
          out_path?: unknown;
        };
        if (typeof body.out_path === "string" && body.out_path.trim()) {
          outPath = body.out_path.trim();
        }
      } catch {
        /* empty body ok */
      }
      const result = exportRedactedRecordsZip({
        repoRoot: this.repoRoot,
        ...(outPath ? { outPath } : {}),
      });
      this.sendJson(res, result.ok ? 200 : 400, result);
      return;
    }
    if (pathname === "/api/records/cleanup") {
      const result = cleanupProjectRecords(this.repoRoot);
      this.sendJson(res, result.ok ? 200 : 400, result);
      return;
    }
    this.sendJson(res, 404, { error: "Not found" });
  }

  private async handleBaseline(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    method: string,
    pathname: string,
  ): Promise<void> {
    try {
      if (method === "GET" && pathname === "/api/baseline") {
        let archive = getLatestBaseline(this.repoRoot);
        if (!archive || archive.phase === "idle") {
          void this.ensureBaselineScan();
          archive = getLatestBaseline(this.repoRoot);
        } else if (
          archive.phase === "p0" ||
          archive.phase === "p1" ||
          archive.phase === "p2"
        ) {
          void this.ensureBaselineScan();
        }
        this.sendJson(res, 200, {
          archive,
          scanning: this.baseline.isScanning(),
          accept_label: "认可此基线作为后续参考",
          grants_construction: false,
        });
        return;
      }

      if (method === "POST" && pathname === "/api/baseline/scan") {
        const archive = await this.ensureBaselineScan(true);
        this.sendJson(res, 200, {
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
          body = (await this.readJsonBody(req)) as { scan_id?: string };
        } catch {
          body = {};
        }
        const archive = acceptBaselineAsReference(
          this.repoRoot,
          typeof body.scan_id === "string" ? body.scan_id : undefined,
        );
        this.baseline.broadcastProgress(archive, "accepted");
        this.sendJson(res, 200, {
          archive,
          accepted: true,
          grants_construction: false,
          note: "已认可为后续参考；未授予施工写权，未签发 exec_token",
        });
        return;
      }

      this.sendJson(res, 404, { error: "Not Found", path: pathname });
    } catch (err) {
      this.sendJson(res, 400, { error: (err as Error).message });
    }
  }

  private installSignalHandlers(): void {
    const handleSignal = () => {
      this.stop().finally(() => {
        process.exit(0);
      });
    };

    process.once("SIGINT", handleSignal);
    process.once("SIGTERM", handleSignal);

    this.signalCleanupFn = () => {
      process.removeListener("SIGINT", handleSignal);
      process.removeListener("SIGTERM", handleSignal);
    };
  }

}

export function createDaemon(options: DaemonServerOptions): StagentDaemon {
  return new StagentDaemon(options);
}
