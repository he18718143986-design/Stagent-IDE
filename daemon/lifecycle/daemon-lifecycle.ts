import http from "node:http";
import { randomBytes } from "node:crypto";
import { acquirePidLock, releasePidLock } from "../core/pid-lock";
import { findAvailablePort } from "../core/port-finder";
import { clearSessionToken, createSessionToken } from "../core/session-token";
import {
  recoverDaemonState,
  type RecoveryReport,
} from "../recovery/crash-recovery";
import type { WebSocketGateway } from "../ws/websocket-gateway";
import type { PreviewService } from "../supervisor/preview/daemon-preview-service";
import type { VaultRuntime } from "../vault/vault-runtime";
import type { ModelGatewayChildService } from "../worker/cli-host/model-gateway-child-service";
import type { PersistenceHealingService } from "./persistence-healing";
import type { EvidenceWatcherService } from "../watcher/evidence-watcher-service";
import type { IntentCompilerService } from "../supervisor/intent-compiler/service";
import type { ChatSessionManager } from "../chat/session-manager";
import type { BaselineService } from "../baseline/daemon-baseline-service";
import type { DeadlockResilience } from "../state/deadlock-resilience";

export interface DaemonLifecycleDeps {
  repoRoot: string;
  host: string;
  version: string;
  startPort: number;
  endPort: number;
  autoShutdownSignals: boolean;
  enableCrashRecovery: boolean;
  persistenceGcIntervalMs: number;
  webSocketGateway: WebSocketGateway;
  previews: PreviewService;
  vaultRuntime: VaultRuntime;
  modelGatewayChild: ModelGatewayChildService;
  persistenceHealing: PersistenceHealingService;
  evidenceWatchers: EvidenceWatcherService;
  intentCompiler: IntentCompilerService;
  chat: ChatSessionManager;
  baseline: BaselineService;
  deadlock: DeadlockResilience;
  stopReleaseWatches: () => void;
}

/**
 * Daemon 运行生命周期与资源所有权：
 * HTTP Server、会话 Token、PID 锁、定时器（死锁扫描 / 心跳 / 持久化 GC）与信号处理。
 * 启动与停止顺序与拆分前保持逐项一致。
 */
export class DaemonLifecycle {
  private server: http.Server | null = null;
  private sessionToken: string | null = null;
  /** TASK-W.8：受限 MCP Token（仅允许访问 /api/mcp，供 Worker 最小权限通信） */
  private mcpToken: string | null = null;
  private currentPort: number | null = null;
  private running = false;
  private stopping = false;
  private persistenceGcTimer: NodeJS.Timeout | null = null;
  private stopSweepFn: (() => void) | null = null;
  private signalCleanupFn: (() => void) | null = null;
  private lastRecoveryReport: RecoveryReport | null = null;
  private httpRequestHandler:
    ((req: http.IncomingMessage, res: http.ServerResponse) => void) | null =
    null;

  constructor(private readonly deps: DaemonLifecycleDeps) {
    this.mcpToken = randomBytes(32).toString("hex");
  }

  /** 组合根在构造完成后挂接 HTTP 路由入口；每次请求时调用。 */
  setHttpRequestHandler(
    handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
  ): void {
    this.httpRequestHandler = handler;
  }

  getRecoveryReport(): RecoveryReport | null {
    return this.lastRecoveryReport;
  }

  get isRunning(): boolean {
    return this.running;
  }

  get port(): number | null {
    return this.currentPort;
  }

  get isStopping(): boolean {
    return this.stopping;
  }

  getSessionToken(): string | null {
    return this.sessionToken;
  }

  /** TASK-W.8：供 Worker / 测试读取受限 MCP Token（仅允许访问 /api/mcp 端点） */
  getMcpToken(): string | null {
    return this.mcpToken;
  }

  async start(): Promise<{ port: number; pid: number }> {
    if (this.running) {
      throw new Error(
        `Stagent daemon is already running on port ${this.currentPort}`,
      );
    }

    const deps = this.deps;
    const port = await findAvailablePort({
      startPort: deps.startPort,
      endPort: deps.endPort,
      host: deps.host,
    });

    await acquirePidLock(deps.repoRoot, port, {
      version: deps.version,
    });

    // 规范 TASK-A.6 PASS-1：取得 PID 锁后自动扫描并自愈悬空合同
    if (deps.enableCrashRecovery) {
      try {
        this.lastRecoveryReport = await recoverDaemonState({
          repoRoot: deps.repoRoot,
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
        deps.persistenceHealing.run("startup");
      } catch (err) {
        deps.persistenceHealing.recordStartupFailure(err);
      }
    }

    // 规范 TASK-D.1 PASS-2：单次随机会话 Token，独立于 PID 文件
    this.sessionToken = createSessionToken(deps.repoRoot);
    this.mcpToken = randomBytes(32).toString("hex");

    // TASK-L.14：启动时挂载凭据保险库
    await deps.vaultRuntime.initializeForStart();

    deps.webSocketGateway.createServer();

    this.server = http.createServer((req, res) => {
      this.httpRequestHandler?.(req, res);
    });

    // Upgrade 阶段仅校验 Origin；Token 校验移至连接后第一帧 AUTH
    // （浏览器 WebSocket API 无法设置 Authorization 头，query 传 Token 会泄漏进日志）
    this.server.on("upgrade", (req, socket, head) => {
      deps.webSocketGateway.handleUpgrade(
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
          host: deps.host,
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
    this.stopSweepFn = deps.deadlock.startAutoSweep(1_000);
    // TASK-C.14b：打开即自动扫（零弹窗；失败不挡启动）
    void deps.baseline.ensureBaselineScan().catch(() => undefined);

    deps.webSocketGateway.startHeartbeat();

    // TASK-P1.10：持久化定时 GC（unref，不阻止进程退出；stop() 清理）
    if (deps.enableCrashRecovery && deps.persistenceGcIntervalMs > 0) {
      this.persistenceGcTimer = setInterval(() => {
        try {
          deps.persistenceHealing.run("interval");
        } catch {
          /* 定时 GC 尽力而为 */
        }
      }, deps.persistenceGcIntervalMs);
      this.persistenceGcTimer.unref?.();
    }

    if (deps.autoShutdownSignals) {
      this.installSignalHandlers();
    }

    // TASK-P1.67：opt-in 时拉起网关独立子进程；失败则回滚 HTTP 并 fail-closed。
    if (deps.modelGatewayChild.wiring) {
      try {
        await deps.modelGatewayChild.start();
      } catch (err) {
        try {
          await deps.modelGatewayChild.stop();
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
        deps.webSocketGateway.rollbackAfterStartFailure();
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
        clearSessionToken(deps.repoRoot);
        this.sessionToken = null;
        await releasePidLock(deps.repoRoot);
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
    const deps = this.deps;
    // TASK-L.14：卸下进程级保险库
    deps.vaultRuntime.clear();
    if (!this.running || this.stopping) {
      return;
    }
    this.stopping = true;
    // TASK-D.3：停机时先撤掉扫描，避免看门狗在关闭过程中触发新的流转
    this.stopSweepFn?.();
    this.stopSweepFn = null;

    // TASK-P1.67：先回收网关子进程（SIGTERM→超时 SIGKILL），再关 HTTP。
    await deps.modelGatewayChild.stop();

    // TASK-L.5 / S.6b：回收应用预览进程组 + 真机预览服务
    await deps.previews.stopAll();

    if (this.signalCleanupFn) {
      this.signalCleanupFn();
      this.signalCleanupFn = null;
    }

    deps.webSocketGateway.stopHeartbeat();
    if (this.persistenceGcTimer) {
      clearInterval(this.persistenceGcTimer);
      this.persistenceGcTimer = null;
    }

    await deps.evidenceWatchers.stopAllEvidenceWatchers();
    deps.intentCompiler.dispose();
    await deps.chat.shutdown();

    deps.webSocketGateway.closeAll();
    clearSessionToken(deps.repoRoot);
    this.sessionToken = null;
    this.mcpToken = null;
    // TASK-L.16：停掉 LIVE 探活定时器
    deps.stopReleaseWatches();

    if (this.server) {
      await new Promise<void>((resolve) => {
        this.server?.close(() => {
          resolve();
        });
      });
      this.server = null;
    }

    await releasePidLock(deps.repoRoot);

    this.running = false;
    this.stopping = false;
    this.currentPort = null;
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
