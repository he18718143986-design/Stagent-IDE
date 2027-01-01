import fs from "node:fs";
import path from "node:path";
import type { IpcFrameType } from "../../src/lib/ipc/frames";
import {
  DEFAULT_PERSISTENCE_GC_INTERVAL_MS,
  type DaemonServerOptions,
} from "../server-options";
import { resolveConsolePublicDir } from "../console/static-host";
import { defaultChatAdapters } from "../chat/default-adapters";
import { WebSocketGateway } from "../ws/websocket-gateway";
import { McpHttpServer } from "../mcp/http-server";
import { isMcpAuthorized } from "../http/auth";
import { TaskGraphEngine } from "../graph/graph-engine";
import { EvidenceWatcherService } from "../watcher/evidence-watcher-service";
import { BaselineService } from "../baseline/daemon-baseline-service";
import { WorkerRegistrationRuntime } from "../worker/worker-registration-runtime";
import {
  createDefaultWorkerRegistry,
  workerModelGatewayDockerOptions,
  type WorkerModelGatewayConfig,
} from "../worker/default-worker-registry";
import type { AdapterRegistry } from "../worker/adapter-registry";
import { createWorkerRuntimeContainerHost } from "../worker/verify/worker-registration-service";
import { DockerContainerHost } from "../worker/cli-host/docker-container-host";
import { setVerificationContainerHost } from "../worker/sandbox/verification-container-runner";
import type { ContainerHostPort } from "../worker/sandbox/container-host";
import { getDefaultWitnessNonceStore } from "../pipeline/sandbox-witness-nonce";
import { ContractOrchestrator } from "../pipeline/orchestrator";
import { ChatSessionManager } from "../chat/session-manager";
import { IntentCompilerService } from "../supervisor/intent-compiler/service";
import { DeadlockResilience } from "../state/deadlock-resilience";
import { PresentationBroadcaster } from "../state/presentation-broadcaster";
import { PreviewService } from "../supervisor/preview/daemon-preview-service";
import { PersistenceHealingService } from "../lifecycle/persistence-healing";
import { DaemonLifecycle } from "../lifecycle/daemon-lifecycle";
import { VaultRuntime } from "../vault/vault-runtime";
import { ModelGatewayChildService } from "../worker/cli-host/model-gateway-child-service";
import { withModelGatewayReadinessGate } from "../worker/cli-host/model-gateway-readiness-gate";
import { appendDaemonLog, appendWorkerTerminalLog } from "../core/debug-log";
import { killProcessTree } from "../runner/process-tree";
import {
  isContractLockResource,
  setContractLockLeaseObserver,
} from "../core/contract-mutex";
import { getWorktreePath } from "../git/worktree-manager";
import { ReleaseManager } from "../release/release-manager";
import { DaemonRuntimeState } from "../state/daemon-runtime-state";

export type DaemonBroadcastFn = <T>(type: IpcFrameType, payload?: T) => number;

export interface DaemonServices {
  runtimeState: DaemonRuntimeState;
  repoRoot: string;
  host: string;
  version: string;
  startPort: number;
  endPort: number;
  autoShutdownSignals: boolean;
  enableCrashRecovery: boolean;
  persistenceGcIntervalMs: number;
  authTimeoutMs: number;
  maxConnectionsPerWindow: number;
  connectionWindowMs: number;
  maxClients: number;
  consolePublicDir: string | null;
  supervisorEnrich: DaemonServerOptions["supervisorEnrich"];
  webSocketGateway: WebSocketGateway;
  mcpServer: McpHttpServer;
  orchestrator: ContractOrchestrator;
  chat: ChatSessionManager;
  graphEngine: TaskGraphEngine;
  workers: WorkerRegistrationRuntime;
  vaultRuntime: VaultRuntime;
  previews: PreviewService;
  deadlock: DeadlockResilience;
  presentation: PresentationBroadcaster;
  evidenceWatchers: EvidenceWatcherService;
  baseline: BaselineService;
  intentCompiler: IntentCompilerService;
  modelGatewayChild: ModelGatewayChildService;
  persistenceHealing: PersistenceHealingService;
  lifecycle: DaemonLifecycle;
  stoppingContracts: Set<string>;
  targetAdvancedContracts: Set<string>;
  broadcast: DaemonBroadcastFn;
  /** 组合根挂接 Daemon 公开 broadcast（使实例级拦截/观测与既有行为一致）。 */
  setBroadcastDispatch: (fn: DaemonBroadcastFn) => void;
  getReleaseManager: () => ReleaseManager;
}

/**
 * 组合根：按原构造函数顺序实例化全部依赖并接线。
 * 不持有实例状态；所有可变状态由各服务/生命周期拥有。
 */
export function createDaemonServices(
  options: DaemonServerOptions,
): DaemonServices {
  const repoRoot = path.resolve(options.repoRoot);
  const runtimeState = new DaemonRuntimeState(repoRoot);
  const vaultRuntime = new VaultRuntime(repoRoot);
  const modelGatewayChild = new ModelGatewayChildService(
    repoRoot,
    options.modelGatewayChild ?? null,
  );
  const consolePublicDir =
    options.consolePublicDir !== undefined
      ? options.consolePublicDir
      : resolveConsolePublicDir();
  const host = options.host ?? "127.0.0.1";
  const version = options.version ?? "0.1.0";
  // 规范 TASK-D.1：动态端口探测范围 3001~3010
  const startPort = options.startPort ?? 3001;
  const endPort = options.endPort ?? 3010;
  const autoShutdownSignals = options.autoShutdownSignals ?? false;
  const enableCrashRecovery = options.enableCrashRecovery ?? true;
  const persistenceGcIntervalMs =
    options.persistenceGcIntervalMs ?? DEFAULT_PERSISTENCE_GC_INTERVAL_MS;
  const authTimeoutMs = options.authTimeoutMs ?? 5_000;
  const maxConnectionsPerWindow = options.maxConnectionsPerWindow ?? 30;
  const connectionWindowMs = options.connectionWindowMs ?? 10_000;
  const maxClients = options.maxClients ?? 64;
  const stoppingContracts = new Set<string>();
  const targetAdvancedContracts = new Set<string>();

  let lifecycleRef: DaemonLifecycle | null = null;
  let presentationRef: PresentationBroadcaster | null = null;
  let orchestratorRef: ContractOrchestrator | null = null;

  const webSocketGateway = new WebSocketGateway({
    authTimeoutMs,
    maxConnectionsPerWindow,
    connectionWindowMs,
    maxClients,
    getSessionToken: () => lifecycleRef?.getSessionToken() ?? null,
    onAuthenticated: (ws) => {
      presentationRef?.replay(ws);
    },
  });
  let broadcastDispatch: DaemonBroadcastFn = (type, payload) =>
    webSocketGateway.broadcast(type, payload);
  const broadcast: DaemonBroadcastFn = (type, payload) =>
    broadcastDispatch(type, payload);
  const setBroadcastDispatch = (fn: DaemonBroadcastFn): void => {
    broadcastDispatch = fn;
  };

  const mcpServer = new McpHttpServer({
    gateway: () => orchestratorRef?.getActiveGateway() ?? undefined,
    isAuthorized: (req) =>
      isMcpAuthorized(
        req,
        lifecycleRef?.getMcpToken() ?? null,
        lifecycleRef?.getSessionToken() ?? null,
      ),
  });
  // §3.3：图状态由 Daemon 独占维护；每次变更都以全量快照广播给前端。
  // 订阅放在构造期而不是首个请求，保证"第一个连接建立前发生的变更"
  // 也能在后续连接拿到磁盘上的最新状态（getGraph 会读盘恢复）。
  const graphEngine = new TaskGraphEngine({ repoRoot });
  graphEngine.subscribe((payload) => {
    broadcast("TASK_GRAPH_UPDATED", payload);
  });
  const evidenceWatchers = new EvidenceWatcherService({
    repoRoot,
    graphEngine,
    broadcast,
  });
  const baseline = new BaselineService({
    repoRoot,
    version,
    broadcast,
  });
  const workerModelGatewayConfig: WorkerModelGatewayConfig | undefined =
    modelGatewayChild.wiring === null
      ? undefined
      : { hostSocketPath: modelGatewayChild.wiring.socketPath };
  const workerRegistry: AdapterRegistry =
    options.workerRegistry ??
    (workerModelGatewayConfig === undefined
      ? createDefaultWorkerRegistry()
      : createDefaultWorkerRegistry({
          modelGateway: workerModelGatewayConfig,
        }));
  const workers = new WorkerRegistrationRuntime({
    repoRoot,
    registry: workerRegistry,
  });

  let containerHost: ContainerHostPort | undefined;
  let verificationContainerHost: ContainerHostPort | undefined;
  if (process.env["STAGENT_DISABLE_CONTAINER"] === "1") {
    appendDaemonLog(repoRoot, {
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
        repoRoot,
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
              modelGatewayChild.assertReady(),
            );
    } catch (err) {
      containerHost = undefined;
      appendDaemonLog(repoRoot, {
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
            repoRoot,
            namePrefix: "stagent-verify",
          })
        : undefined;
    if (verificationContainerHost === undefined) {
      appendDaemonLog(repoRoot, {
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
  getDefaultWitnessNonceStore({ repoRoot });

  const orchestrator = new ContractOrchestrator({
    repoRoot,
    // TASK-W.6：注入默认受控 Worker 注册表（可被 options.workerRegistry 覆盖）
    registry: workerRegistry,
    // TASK-P0.3a：注入 Worker 容器宿主端口
    containerHost,
    // TASK-P1.81：显式注入独立验证镜像宿主；undefined 必须保持 BLOCKED
    verificationContainerHost,
    // TASK-C.5：验证命令的逐行输出实时推给页面（脱敏在 runner 内完成）
    onTerminalLine: (contractId, stream, line) => {
      broadcast("TERMINAL_STREAM", {
        contract_id: contractId,
        stream,
        line,
      });
      try {
        appendWorkerTerminalLog(repoRoot, contractId, {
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
      broadcast("GATEWAY_VIOLATION", violation);
    },
  });
  orchestratorRef = orchestrator;

  const chat = new ChatSessionManager({
    repoRoot,
    adapters: options.chatAdapters ?? defaultChatAdapters(repoRoot),
    publish: (event) => {
      broadcast("CHAT_EVENT", event);
    },
  });
  const intentCompiler = new IntentCompilerService({
    repoRoot,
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
  const deadlock = new DeadlockResilience({
    abortContract: async (contractId, reason) => {
      const aborted = await orchestrator.abort(contractId, {
        reviewer: "system:deadlock-watchdog",
        reason,
      });
      presentationRef?.emitContractUpdate(aborted);
    },
    isWorktreeAlive: (contractId) =>
      fs.existsSync(getWorktreePath(repoRoot, contractId)),
    healResume: async (contractId) => {
      const healed = await orchestrator.healResume(contractId);
      presentationRef?.emitContractUpdate(healed);
    },
    writeTimeoutEvidence: async (contractId, info) => {
      await orchestrator.recordCommandTimeout(contractId, info);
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
      if (!isContractLockResource(repoRoot, resource)) return;
      try {
        fs.rmSync(path.resolve(resource), { force: true });
      } catch {
        // 锁文件可能已被持有者释放
      }
    },
    onEvent: (event) => {
      // 死锁处置属安全事件：复用既有告警帧，控制台无需新增订阅
      broadcast("GATEWAY_VIOLATION", {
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
  setContractLockLeaseObserver(deadlock);
  // D-5：命令执行在 Gateway 内，需由编排层把看门狗透传进去
  orchestrator.setDeadlock(deadlock);

  let presentation: PresentationBroadcaster | null = null;
  const previews = new PreviewService({
    repoRoot,
    orchestrator,
    broadcast,
    publishPresentationState: (contract, signals) =>
      presentation!.publish(contract, signals),
    stoppingContracts,
    targetAdvancedContracts,
  });
  presentation = new PresentationBroadcaster({
    repoRoot,
    deadlock,
    stoppingContracts,
    targetAdvancedContracts,
    isRealPreviewRunning: (contractId) =>
      previews.isRealPreviewRunning(contractId),
    broadcast,
  });
  presentationRef = presentation;
  const persistenceHealing = new PersistenceHealingService({
    repoRoot,
    orchestrator,
    publishPresentationState: (contract) => presentation!.publish(contract),
  });

  let releaseManager: ReleaseManager | null = null;
  const getReleaseManager = (): ReleaseManager => {
    if (!releaseManager) {
      releaseManager = new ReleaseManager({
        repoRoot,
        vault: vaultRuntime.get(),
      });
    }
    return releaseManager;
  };

  const lifecycle = new DaemonLifecycle({
    repoRoot,
    host,
    version,
    startPort,
    endPort,
    autoShutdownSignals,
    enableCrashRecovery,
    persistenceGcIntervalMs,
    webSocketGateway,
    previews,
    vaultRuntime,
    modelGatewayChild,
    persistenceHealing,
    evidenceWatchers,
    intentCompiler,
    chat,
    baseline,
    deadlock,
    stopReleaseWatches: () => {
      releaseManager?.stopAllWatches();
    },
  });
  lifecycleRef = lifecycle;

  return {
    runtimeState,
    repoRoot,
    host,
    version,
    startPort,
    endPort,
    autoShutdownSignals,
    enableCrashRecovery,
    persistenceGcIntervalMs,
    authTimeoutMs,
    maxConnectionsPerWindow,
    connectionWindowMs,
    maxClients,
    consolePublicDir,
    supervisorEnrich: options.supervisorEnrich,
    webSocketGateway,
    mcpServer,
    orchestrator,
    chat,
    graphEngine,
    workers,
    vaultRuntime,
    previews,
    deadlock,
    presentation,
    evidenceWatchers,
    baseline,
    intentCompiler,
    modelGatewayChild,
    persistenceHealing,
    lifecycle,
    stoppingContracts,
    targetAdvancedContracts,
    broadcast,
    setBroadcastDispatch,
    getReleaseManager,
  };
}
