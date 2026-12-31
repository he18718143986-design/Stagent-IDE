import type { PortFinderOptions } from "./core/port-finder";
import type { ContainerHostPort } from "./worker/sandbox/container-host";
import type { AdapterRegistry } from "./worker/adapter-registry";
import type { ChatAdapter } from "./chat/types";
import type { IntentCompilerModelClient } from "./supervisor/intent-compiler/host";
import type { DraftEnrichment } from "./supervisor/draft-generator";
import type { ModelGatewayChildUpstream } from "./worker/cli-host/model-gateway-child-host";
import type { ModelGatewayChildExitInfo } from "./worker/cli-host/model-gateway-child-host";
import { E_MODEL_GATEWAY_CHILD_EXITED } from "./worker/cli-host/model-gateway-child-host";
import type { RecoverAndCompensateMergeArchivesResult } from "./pipeline/merger";

/**
 * TASK-P1.10（GAP-P19-02）：启动持久化自愈与 GC 的留痕报告。
 * 独立于 RecoveryReport（不改其结构）；任一步失败只记入 errors，不阻止 Daemon 启动。
 */
export interface PersistenceRecoveryReport {
  phase: "startup" | "interval";
  ran_at: string;
  /** 归档补偿 Outbox 自愈（仅启动阶段执行；定时阶段为 null） */
  archiveSelfHealing: RecoverAndCompensateMergeArchivesResult | null;
  archiveRetryGc: {
    prunedCount: number;
    remainingCount: number;
    prunedContractIds: string[];
  } | null;
  nonceGc: {
    prunedCount: number;
    remainingCount: number;
    prunedNonces: string[];
  } | null;
  /** 实际被 GC 的 Nonce 目录（TASK-P1.12：优先绑定 Daemon 权威 repoRoot，消除 process.cwd() 漂移） */
  nonceStorageDir: string | null;
  errors: string[];
}

/** TASK-P1.10：定时 GC 默认间隔（6 小时）；0 关闭定时 GC，仅保留启动清理 */
export const DEFAULT_PERSISTENCE_GC_INTERVAL_MS = 6 * 60 * 60 * 1000;

export interface DaemonServerOptions extends PortFinderOptions {
  repoRoot: string;
  version?: string;
  autoShutdownSignals?: boolean;
  /** 启动取得 PID 锁后自动执行崩溃自愈扫描（TASK-A.6），默认开启 */
  enableCrashRecovery?: boolean;
  /**
   * TASK-P1.10：持久化定时 GC 间隔毫秒（Nonce 与归档 Outbox）。默认 6h；0 关闭定时 GC。
   * 仅在 enableCrashRecovery 为真时生效（与启动自愈同一开关）。
   */
  persistenceGcIntervalMs?: number;
  /** WebSocket 客户端首帧 AUTH 的超时毫秒数，超时未鉴权以 4401 断开（默认 5000） */
  authTimeoutMs?: number;
  /** 连接速率限制（TASK-D.1 G-12 防 DoS）：单 IP 在窗口内允许的新建连接数（默认 30） */
  maxConnectionsPerWindow?: number;
  /** 连接速率限制窗口毫秒数（默认 10_000） */
  connectionWindowMs?: number;
  /** 同时在线的最大 WS 客户端数（默认 64） */
  maxClients?: number;
  /** 右栏会话适配器（TASK-C.6）；缺省为 保底 + 演示 */
  chatAdapters?: ChatAdapter[];
  /**
   * TASK-W.6：受控 Worker 适配器注册表。
   * 缺省由 `createDefaultWorkerRegistry()` 构造（内置 Managed AI 受控 +
   * Claude Code worker 仅登记为 UNCONTROLLED_EXTERNAL）；测试可注入自定义 registry。
   */
  workerRegistry?: AdapterRegistry;
  /**
   * TASK-P0.3a：容器宿主端口注入（SANDBOX_ENFORCED 派工与执行用）。
   * 缺省构造启用 node_modules overlay 的 Worker Docker 宿主（环境可用时）；测试可注入 mock / stub。
   * overlay 能力不可用时 fail-closed 置为 undefined（不降级为无 overlay 挂载）。
   * 设置 STAGENT_DISABLE_CONTAINER=1 时强制置为 undefined 并在 daemon.jsonl 输出 WARNING 日志。
   */
  containerHost?: ContainerHostPort | null;
  /**
   * 草案的 L1 白话补全器（可选）。
   * 不注入时 `/api/supervisor/draft` 走**纯 L0**：零模型调用、零费用，
   * 仍会产出白话理由（规则推导出的范围说明）。
   */
  supervisorEnrich?:
    | ((prompt: string) => Promise<DraftEnrichment> | DraftEnrichment)
    | undefined;
  /**
   * TASK-D.1b：覆盖控制台静态根目录（默认 resolveConsolePublicDir()）。
   * 传 `null` 显式关闭同源托管（测试用）。
   */
  consolePublicDir?: string | null;
  /**
   * TASK-J.10 / TASK-J.45：意图编译器模型客户端（可替换）。
   * 缺省：常驻生产客户端，有钥匙才调用模型。
   * 显式 null：离线兜底，不调用模型。
   * 显式桩：测试用，不读进程钥匙。
   * 编译器输出不回流右栏。
   */
  intentCompilerModelClient?: IntentCompilerModelClient | null;
  /** TASK-J.10 测试注入：覆盖编译循环 setTimeout（跳过 1.2s 防抖） */
  intentCompilerSetTimeout?: (fn: () => void, ms: number) => unknown;
  intentCompilerClearTimeout?: (handle: unknown) => void;
  /**
   * TASK-P1.67：启用时，Daemon `start()` 拉起 `ModelGatewayChildHost`，
   * `stop()` 回收（SIGTERM→超时 SIGKILL）。缺省不启用——既有启停路径零变化。
   * 配置经 stdin 传给子进程；密钥不进 argv / 子进程 env。上游本卡默认 inline-mock。
   */
  modelGatewayChild?: ModelGatewayChildWiringOptions | null;
}

/**
 * TASK-P1.67：Daemon 侧网关独立子进程接线配置。
 * 字段与宿主 `ModelGatewayChildHostOptions` 对齐（不含内部 onExit 包装）。
 */
export interface ModelGatewayChildWiringOptions {
  socketPath: string;
  /** 测试只用显式 mock 常量；生产真密钥须另授权，且仍只经 stdin。 */
  apiKey: string;
  allowlist: readonly string[];
  defaultUpstreamHost?: string;
  upstreamProtocol?: "https" | "http";
  authScheme?: "Bearer" | "Raw";
  /** 缺省 `{ kind: "inline-mock" }`（本卡上游一律 mock）。 */
  upstream?: ModelGatewayChildUpstream;
  startTimeoutMs?: number;
  stopTimeoutMs?: number;
  packageRoot?: string;
  entryPath?: string;
  execPath?: string;
  env?: NodeJS.ProcessEnv;
  /** 旁路观察回调；不影响 fail-closed。 */
  onExit?: (info: ModelGatewayChildExitInfo) => void;
}

/** TASK-P1.67：子进程异常退出后的 fail-closed 故障态（不静默降级）。 */
export interface ModelGatewayChildFault {
  code: typeof E_MODEL_GATEWAY_CHILD_EXITED | string;
  unexpected: true;
  exit: ModelGatewayChildExitInfo;
  at: string;
}

export const E_MODEL_GATEWAY_CHILD_UNAVAILABLE =
  "E_MODEL_GATEWAY_CHILD_UNAVAILABLE";

export interface DaemonStatusResponse {
  status: "ok" | "stopping";
  version: string;
  pid: number;
  port: number;
  repoRoot: string;
  /** 主工作区真实检出的分支（P.1 顺手修：顶栏显示实际分支，不再硬编码 main） */
  currentBranch: string | null;
  uptime: number;
  activeContracts: string[];
}
