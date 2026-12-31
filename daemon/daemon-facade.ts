import http from "node:http";
import { WebSocket } from "ws";
import {
  readJsonRequestBody,
  sendContractActionError,
  writeJsonResponse,
} from "./http/http-response";
import type { DaemonServerOptions } from "./server-options";
import { isAuthorizedRequest, isMcpAuthorizedRequest } from "./http/auth";
import { resolveSafeWorktreePath } from "./http/file-context";
import { repoStatusFingerprint } from "./git/worktree-manager";
import { appendWorkerTerminalLog } from "./core/debug-log";
import { chunkWorkerLog } from "../src/lib/ipc/frames";
import type {
  DemoPreviewStatusPayload,
  IpcFrameType,
  RealPlaytestStatusPayload,
} from "../src/lib/ipc/frames";
import type { SoftwareContract } from "../src/lib/contract.schema";
import type { EvidenceBundle } from "../src/lib/evidence.schema";
import type { RecoveryReport } from "./recovery/crash-recovery";
import type { CompilerLoopStats } from "./supervisor/intent-compiler/host";
import type { DeadlockResilience } from "./state/deadlock-resilience";
import type { PresentationBroadcaster } from "./state/presentation-broadcaster";
import { RequirementsStore } from "./supervisor/specs/requirements-store";
import type { BaselineArchive } from "./baseline";
import type { PreviewIdentityHeader } from "./supervisor/preview/types";
import type {
  DemoPreviewServer,
  DemoPreviewServerOptions,
} from "./supervisor/demo/preview-server";
import type { ReleaseManager } from "./release/release-manager";
import {
  ClaudeCodeAdapter,
  type ClaudeCodeAdapterOptions,
} from "./worker/cli-host/claude-code-adapter";
import type {
  ModelGatewayChildFault,
  PersistenceRecoveryReport,
} from "./server-options";
import type { ModelGatewayChildState } from "./worker/cli-host/model-gateway-child-host";
import type { ScopedWorktreeGateway } from "./mcp/gateway";
import type { DaemonServices } from "./composition/daemon-services";

/**
 * 稳定的 Daemon 公开门面：所有方法只做委托，不持有业务状态。
 * 具体资源由组合根装配的各服务/生命周期拥有；需要直接访问的子对象
 * （orchestrator / deadlock / graphEngine 等）通过只读 getter 暴露。
 */
export class DaemonFacade {
  activeContracts: string[] = [];
  /** TASK-S.5：需求规范快照（懒加载，避免无关启动路径创建 specs 目录） */
  private requirementsStoreInstance: RequirementsStore | null = null;

  protected constructor(protected readonly services: DaemonServices) {}

  get repoRoot(): string {
    return this.services.repoRoot;
  }

  /** TASK-L.14：进程级保险库（启动时 hydrate） */
  get vaultRuntime() {
    return this.services.vaultRuntime;
  }

  get host(): string {
    return this.services.host;
  }

  get version(): string {
    return this.services.version;
  }

  get startPort(): number {
    return this.services.startPort;
  }

  get endPort(): number {
    return this.services.endPort;
  }

  get autoShutdownSignals(): boolean {
    return this.services.autoShutdownSignals;
  }

  get enableCrashRecovery(): boolean {
    return this.services.enableCrashRecovery;
  }

  get authTimeoutMs(): number {
    return this.services.authTimeoutMs;
  }

  get maxConnectionsPerWindow(): number {
    return this.services.maxConnectionsPerWindow;
  }

  get connectionWindowMs(): number {
    return this.services.connectionWindowMs;
  }

  get maxClients(): number {
    return this.services.maxClients;
  }

  get mcpServer() {
    return this.services.mcpServer;
  }

  /** TASK-D.1b：安装包 dist/public（同源控制台）；缺失则为 null，不托管 */
  get consolePublicDir(): string | null {
    return this.services.consolePublicDir;
  }

  get orchestrator() {
    return this.services.orchestrator;
  }

  /** TASK-C.7：Task Graph 权威引擎（Daemon 独占，唯一写手） */
  get graphEngine() {
    return this.services.graphEngine;
  }

  get chat() {
    return this.services.chat;
  }

  get supervisorEnrich(): DaemonServerOptions["supervisorEnrich"] {
    return this.services.supervisorEnrich;
  }

  /** TASK-D.3：五类死锁自愈看门狗（D-1~D-5） */
  get deadlock(): DeadlockResilience {
    return this.services.deadlock;
  }

  /** 已发起停止、尚在回收中的合同（投影层据此呈现 STOPPING） */
  get stoppingContracts(): Set<string> {
    return this.services.stoppingContracts;
  }

  /**
   * TASK-D.3 / D-4：合并时检测到目标分支已前进的合同。
   * 投影层据此填 `target_branch_ahead`，前端呈现 CONFLICT 与二选一。
   * 在用户做出 merge-decision 之前一直保留；做出后清除。
   */
  get targetAdvancedContracts(): Set<string> {
    return this.services.targetAdvancedContracts;
  }

  /** TASK-W.7：自助注册服务（懒建，避免无关启动路径触碰磁盘） */
  get workers() {
    return this.services.workers;
  }

  /** TASK-S.6b / L.5 / C.11b：真机预览与隔离 Demo 预览 */
  get previews() {
    return this.services.previews;
  }

  /** TASK-C.14：打开即扫的渐进基线 */
  get baseline() {
    return this.services.baseline;
  }

  /** TASK-J.10：意图编译器宿主（用户消息 → 方案补丁 CAS） */
  get intentCompiler() {
    return this.services.intentCompiler;
  }

  /** 最近一次启动时的崩溃自愈报告（便于状态端点与测试观测） */
  getRecoveryReport(): RecoveryReport | null {
    return this.services.lifecycle.getRecoveryReport();
  }

  /** TASK-P1.10：最近一次持久化自愈/GC 报告（启动或定时），只读观测 */
  getPersistenceRecoveryReport(): PersistenceRecoveryReport | null {
    return this.services.persistenceHealing.getReport();
  }

  get isRunning(): boolean {
    return this.services.lifecycle.isRunning;
  }

  get port(): number | null {
    return this.services.lifecycle.port;
  }

  get pid(): number {
    return process.pid;
  }

  get isStopping(): boolean {
    return this.services.lifecycle.isStopping;
  }

  /**
   * Start the Stagent Daemon:
   * 1. Dynamically finds an available port in the specified range (3001..3010)
   * 2. Acquires single-instance repository PID lock
   * 3. Starts HTTP listener with health check and graceful shutdown endpoints
   */
  async start(): Promise<{ port: number; pid: number }> {
    return this.services.lifecycle.start();
  }

  /**
   * Gracefully stop the daemon:
   * 1. Closes HTTP server
   * 2. Releases PID lock
   * 3. Cleans up OS signal handlers
   */
  async stop(): Promise<void> {
    return this.services.lifecycle.stop();
  }

  /** 供 CLI / 测试读取本次会话 Token（服务端内存值） */
  getSessionToken(): string | null {
    return this.services.lifecycle.getSessionToken();
  }

  /** TASK-P1.67：网关子进程状态（未接线时为 null）。 */
  getModelGatewayChildState(): ModelGatewayChildState | null {
    return this.services.modelGatewayChild.getState();
  }

  /** TASK-P1.67：网关子进程 pid（未接线 / 未拉起时为 undefined）。 */
  getModelGatewayChildPid(): number | undefined {
    return this.services.modelGatewayChild.getPid();
  }

  /** TASK-P1.67：fail-closed 故障态；非 null 表示子进程曾意外退出。 */
  getModelGatewayChildFault(): ModelGatewayChildFault | null {
    return this.services.modelGatewayChild.getFault();
  }

  /**
   * TASK-P1.67：健康时的 unix socket 路径。
   * 未接线、未就绪、或已 fail-closed 时抛 `E_MODEL_GATEWAY_CHILD_UNAVAILABLE`——不静默降级。
   */
  getModelGatewayChildSocketPath(): string {
    return this.services.modelGatewayChild.getSocketPath();
  }

  /** TASK-P1.67：审计用拉起命令（不含密钥）。未接线时返回 null。 */
  describeModelGatewayChildSpawn(): {
    executable: string;
    args: string[];
  } | null {
    return this.services.modelGatewayChild.describeSpawn();
  }

  /**
   * TASK-P1.67：fail-closed 门闩——异常退出或未就绪时拒绝继续「假绿」使用网关。
   */
  assertModelGatewayChildReady(): void {
    this.services.modelGatewayChild.assertReady();
  }

  /** TASK-W.8：供 Worker / 测试读取受限 MCP Token（仅允许访问 /api/mcp 端点） */
  getMcpToken(): string | null {
    return this.services.lifecycle.getMcpToken();
  }

  /** TASK-W.8：动态更新/设置受管 MCP 端点绑定的 Gateway */
  setActiveGateway(gateway: ScopedWorktreeGateway | null | undefined): void {
    this.services.mcpServer.setGateway(gateway ?? undefined);
  }

  /** TASK-W.8：为 Worker 角色创建携带受管 MCP 端点认证与端口配置的 ClaudeCodeAdapter */
  createWorkerClaudeAdapter(
    options: Partial<ClaudeCodeAdapterOptions> = {},
  ): ClaudeCodeAdapter {
    return new ClaudeCodeAdapter({
      role: "worker",
      mcpPort: () => this.port ?? undefined,
      authToken: () => this.getMcpToken() ?? undefined,
      ...options,
    });
  }

  /** @internal 测试：冲洗防抖并等待编译循环空闲 */
  async flushIntentCompilerForTest(): Promise<void> {
    await this.services.intentCompiler.flushForTest();
  }

  /** @internal 测试：读取编译循环统计 */
  getIntentCompilerStatsForTest(): CompilerLoopStats | null {
    return this.services.intentCompiler.getStats();
  }

  getClientCount(): number {
    return this.services.webSocketGateway.getClientCount();
  }

  /** 广播任意协议帧（仅已鉴权客户端），返回成功发送的客户端数 */
  broadcast<T>(type: IpcFrameType, payload?: T): number {
    return this.services.webSocketGateway.broadcast(type, payload);
  }

  /** 日志流式推送（分片 + 有界截断，PASS-5）；TASK-C.17 同步有界落盘 */
  emitWorkerLog(contractId: string, lines: string[]): number {
    try {
      appendWorkerTerminalLog(this.services.repoRoot, contractId, {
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
    return this.services.presentation.emitContractUpdate(contract);
  }

  /** 断线重连/重启后，从 `.stagent/state.json` 还原全部展示态 */
  replayPresentationState(ws: WebSocket): number {
    return this.services.presentation.replay(ws);
  }

  /** 供 `GET /api/state` 读取（也便于测试断言落盘结果） */
  getPresentationSnapshot(): ReturnType<PresentationBroadcaster["snapshot"]> {
    return this.services.presentation.snapshot();
  }

  /** 供测试/诊断：看门狗当前积压的条目 */
  getDeadlockPending(): ReturnType<DeadlockResilience["pendingCounts"]> {
    return this.services.deadlock.pendingCounts();
  }

  /**
   * Demo 预览生命周期广播（TASK-S.4 / §6.1）。
   * 预览服务只负责报告事件，由这里决定广播给已鉴权客户端。
   */
  emitDemoPreviewStatus(payload: DemoPreviewStatusPayload): number {
    return this.services.previews.emitDemoPreviewStatus(payload);
  }

  createDemoPreview(
    rootDir: string,
    options: Omit<DemoPreviewServerOptions, "rootDir" | "onStatusChange"> & {
      onStatusChange?: (payload: DemoPreviewStatusPayload) => void;
    } = {},
  ): DemoPreviewServer {
    return this.services.previews.createDemoPreview(rootDir, options);
  }

  emitRealPlaytestStatus(payload: RealPlaytestStatusPayload): number {
    return this.services.previews.emitRealPlaytestStatus(payload);
  }

  isRealPreviewRunning(contractId: string): boolean {
    return this.services.previews.isRealPreviewRunning(contractId);
  }

  get activePrototypeId(): string | null {
    return this.services.previews.activePrototypeId;
  }

  set activePrototypeId(value: string | null) {
    this.services.previews.activePrototypeId = value;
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
    return this.services.previews.startRealPlaytest(input);
  }

  async stopRealPlaytest(
    contractId: string,
  ): Promise<RealPlaytestStatusPayload> {
    return this.services.previews.stopRealPlaytest(contractId);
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

  getReleaseManager(): ReleaseManager {
    return this.services.getReleaseManager();
  }

  isAuthorized(req: http.IncomingMessage): boolean {
    return isAuthorizedRequest(req, this.getSessionToken());
  }

  /** TASK-W.8 / TASK-P1.11：受管 MCP 端点专用鉴权（mcpToken 或主 sessionToken）。 */
  isMcpAuthorized(req: http.IncomingMessage): boolean {
    return isMcpAuthorizedRequest(
      req,
      this.getMcpToken(),
      this.getSessionToken(),
    );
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
    sendContractActionError(res, err, (status, body) =>
      this.sendJson(res, status, body),
    );
  }

  async armEvidenceWatcher(
    contractId: string,
    evidenceId: string,
  ): Promise<void> {
    await this.services.evidenceWatchers.armEvidenceWatcher(
      contractId,
      evidenceId,
    );
  }

  async stopEvidenceWatcher(contractId?: string): Promise<void> {
    await this.services.evidenceWatchers.stopEvidenceWatcher(contractId);
  }

  /** 测试自省：当前受武装监听的 contractId 列表 */
  getArmedContractIds(): string[] {
    return this.services.evidenceWatchers.getArmedContractIds();
  }

  /**
   * Zero-Tool 只读守卫：取一次**已跟踪文件**的工作区状态指纹。
   */
  repoStatusFingerprint(): string | null {
    return repoStatusFingerprint(this.services.repoRoot);
  }

  /**
   * 合同 ID 白名单 + worktrees 目录包含性校验（C.5 安全修复）。
   * 路由正则只挡 `/`，`..%2F..` 解码后仍可穿越；这里双重校验：
   * 1) ID 只允许 [A-Za-z0-9_-]；
   * 2) path.resolve 结果必须落在 <repo>/.stagent/worktrees 内。
   * 不满足一律抛错，由调用方返回 400，绝不返回任何目录内容。
   */
  resolveWorktreePath(contractId: string): string {
    return resolveSafeWorktreePath(this.services.repoRoot, contractId);
  }

  get requirementsStore(): RequirementsStore {
    if (this.requirementsStoreInstance === null) {
      this.requirementsStoreInstance = new RequirementsStore(
        this.services.repoRoot,
      );
    }
    return this.requirementsStoreInstance;
  }

  ensureBaselineScan(force = false): Promise<BaselineArchive> {
    return this.services.baseline.ensureBaselineScan(force);
  }
}
