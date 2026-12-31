import fs from "node:fs";
import type {
  IpcFrameType,
  RealPlaytestStatusPayload,
  DemoPreviewStatusPayload,
} from "../../../src/lib/ipc/frames";
import type { SoftwareContract } from "../../../src/lib/contract.schema";
import { appendDaemonLog, newRequestId } from "../../core/debug-log";
import { findAvailablePort } from "../../core/port-finder";
import { getWorktreePath } from "../../git/worktree-manager";
import type { ContractOrchestrator } from "../../pipeline/orchestrator";
import type { DaemonRuntimeSignals } from "../../state/presentation-projector";
import { readLatestEvidenceSignal } from "../../state/presentation-projector";
import {
  createDemoPreviewServer,
  type DemoPreviewServer,
  type DemoPreviewServerOptions,
} from "../demo/preview-server";
import {
  createRealPreviewServer,
  type RealPreviewServer,
} from "./real-preview-server";
import {
  pickPreviewCommand,
  startAppPreview,
  stopAppPreview,
  waitReady,
  type AppPreviewHandle,
} from "./app-runner";
import {
  E_PREVIEW_CONTAINER_BLOCKED,
  PREVIEW_IDENTITY_HEADER_NAME,
  PreviewContainerBlockedError,
  REAL_PREVIEW_PORT_RANGE,
  type PreviewIdentityHeader,
} from "./types";

export interface PreviewServiceOptions {
  repoRoot: string;
  orchestrator: ContractOrchestrator;
  broadcast: <T>(type: IpcFrameType, payload?: T) => number;
  publishPresentationState: (
    contract: SoftwareContract,
    signals?: DaemonRuntimeSignals,
  ) => number;
  stoppingContracts: Set<string>;
  targetAdvancedContracts: Set<string>;
}

export interface RealPlaytestStartInput {
  contractId: string;
  attachUrl?: string | undefined;
  expectedHeader?: PreviewIdentityHeader | undefined;
  rootDir?: string | undefined;
  worktreeDir?: string | undefined;
  /** 无业务产物时写一页白话桩（产品壳走通） */
  stub?: boolean | undefined;
  title?: string | undefined;
}

export interface DemoPrototypeActivation {
  previewUrl: string | null;
  previewStatus: "RUNNING" | "STOPPED" | "ERROR";
  message?: string | undefined;
}

/**
 * TASK-S.6b / L.5 / C.11b：真机预览与隔离 Demo 预览的资源生命周期。
 * 合同 → 预览服务/应用进程与当前 Demo 预览句柄均由本服务持有与回收。
 */
export class PreviewService {
  /** TASK-S.6b：合同 → 真机预览服务（自建或外链挂载） */
  private readonly realPreviews = new Map<string, RealPreviewServer>();
  /** TASK-L.5：合同 → Worktree 应用预览进程（与 realPreviews 配对回收） */
  private readonly appPreviews = new Map<string, AppPreviewHandle>();
  /** TASK-C.11b：当前隔离 Demo 预览（prototypes） */
  private demoPreviewServer: DemoPreviewServer | null = null;
  activePrototypeId: string | null = null;

  constructor(private readonly options: PreviewServiceOptions) {}

  /**
   * Demo 预览生命周期广播（TASK-S.4 / §6.1）。
   * 预览服务只负责报告事件，由这里决定广播给已鉴权客户端。
   */
  emitDemoPreviewStatus(payload: DemoPreviewStatusPayload): number {
    return this.options.broadcast("DEMO_PREVIEW_STATUS", payload);
  }

  /**
   * 创建与 Daemon 广播绑定的 Demo 预览服务。
   *
   * 生命周期事件自动转成 `DEMO_PREVIEW_STATUS` 帧，前端不必轮询端口；
   * 调用方仍可挂自己的回调（例如写日志），不会被覆盖。
   */
  createDemoPreview(
    rootDir: string,
    options: Omit<DemoPreviewServerOptions, "rootDir" | "onStatusChange"> & {
      onStatusChange?: (payload: DemoPreviewStatusPayload) => void;
    } = {},
  ): DemoPreviewServer {
    return createDemoPreviewServer({
      ...options,
      rootDir,
      onStatusChange: (payload) => {
        this.emitDemoPreviewStatus(payload);
        options.onStatusChange?.(payload);
      },
    });
  }

  emitRealPlaytestStatus(payload: RealPlaytestStatusPayload): number {
    return this.options.broadcast("REAL_PLAYTEST_STATUS", payload);
  }

  isRealPreviewRunning(contractId: string): boolean {
    const srv = this.realPreviews.get(contractId);
    return srv?.handle !== null && srv?.handle !== undefined;
  }

  /**
   * TASK-S.6b / L.5：启动或挂载真机预览。
   * 优先在 Worktree 里跑用户应用（dev→start→preview）；否则静态目录；
   * 再没有则返回白话失败，不再默写占位桩（显式 stub:true 除外）。
   */
  async startRealPlaytest(
    input: RealPlaytestStartInput,
  ): Promise<RealPlaytestStatusPayload> {
    const contractId = input.contractId.trim();
    if (!contractId) {
      throw new Error("[E_REAL_PREVIEW_NO_CONTRACT] contract_id 不能为空");
    }
    await this.stopRealPlaytest(contractId);

    // 1) 显式外链挂载：必须附带候选身份头并通过真实探测（否则 fail-closed）
    if (input.attachUrl) {
      return this.mountRealPreviewServer(contractId, {
        attachUrl: input.attachUrl,
        ...(input.expectedHeader
          ? { expectedHeader: input.expectedHeader }
          : {}),
      });
    }

    // 2) 显式静态根
    if (input.rootDir) {
      return this.mountRealPreviewServer(contractId, {
        rootDir: input.rootDir,
      });
    }

    // 3) W8a / D6: 严格阻断——不回退到占位试玩桩页面
    if (input.stub === true) {
      const payload: RealPlaytestStatusPayload = {
        contract_id: contractId,
        url: "",
        port: 0,
        status: "ERROR",
        owned: false,
        message: `[${E_PREVIEW_CONTAINER_BLOCKED}] 未配置隔离的预览容器宿主，已严格阻断真机预览（不生成占位试玩桩，也不回退宿主机执行）。`,
        updated_at: new Date().toISOString(),
      };
      this.emitRealPlaytestStatus(payload);
      return payload;
    }

    // 4) TASK-L.5：Worktree 真实应用 / 静态回退
    const worktreeDir =
      input.worktreeDir ??
      (() => {
        try {
          return getWorktreePath(this.options.repoRoot, contractId);
        } catch {
          return null;
        }
      })();

    if (worktreeDir && fs.existsSync(worktreeDir)) {
      const picked = pickPreviewCommand(worktreeDir);
      if (picked) {
        let port: number;
        try {
          port = await findAvailablePort({
            host: "127.0.0.1",
            startPort: REAL_PREVIEW_PORT_RANGE.start,
            endPort: REAL_PREVIEW_PORT_RANGE.end,
          });
        } catch (err) {
          const message = `[E_REAL_PREVIEW_UNAVAILABLE] ${
            err instanceof Error ? err.message : "no port"
          }`;
          const payload: RealPlaytestStatusPayload = {
            contract_id: contractId,
            url: "",
            port: 0,
            status: "ERROR",
            owned: false,
            message,
            updated_at: new Date().toISOString(),
          };
          this.emitRealPlaytestStatus(payload);
          return payload;
        }

        const identityHeader: PreviewIdentityHeader = input.expectedHeader ?? {
          name: PREVIEW_IDENTITY_HEADER_NAME,
          value: contractId,
        };
        let app: AppPreviewHandle;
        try {
          // W8a / D6: host execution fallback removed; fails closed with E_PREVIEW_CONTAINER_BLOCKED until W8b provides an approved isolated PreviewContainerHost.
          app = await startAppPreview({
            contractId,
            worktreeDir,
            port,
            identityHeader,
          });
        } catch (err) {
          const isBlocked = err instanceof PreviewContainerBlockedError;
          const message = isBlocked
            ? err.message
            : `[${E_PREVIEW_CONTAINER_BLOCKED}] ${err instanceof Error ? err.message : String(err)}`;
          const payload: RealPlaytestStatusPayload = {
            contract_id: contractId,
            url: "",
            port,
            status: "ERROR",
            owned: false,
            message,
            updated_at: new Date().toISOString(),
          };
          this.emitRealPlaytestStatus(payload);
          return payload;
        }
        const ready = await waitReady(port, {
          getStderr: () => app.stderr(),
          expectedHeader: identityHeader,
        });
        if (!ready.ready) {
          await stopAppPreview(app);
          const stderrTail = ready.stderrTail.trim();
          const message = stderrTail
            ? `预览没能在时限内就绪。\n${stderrTail}`
            : "预览没能在时限内就绪。";
          const payload: RealPlaytestStatusPayload = {
            contract_id: contractId,
            url: "",
            port,
            status: "ERROR",
            owned: false,
            message,
            updated_at: new Date().toISOString(),
          };
          this.emitRealPlaytestStatus(payload);
          return payload;
        }

        this.appPreviews.set(contractId, app);
        return this.mountRealPreviewServer(contractId, {
          attachUrl: app.url,
          expectedHeader: identityHeader,
        });
      }

      const payload: RealPlaytestStatusPayload = {
        contract_id: contractId,
        url: "",
        port: 0,
        status: "ERROR",
        owned: false,
        message: `[${E_PREVIEW_CONTAINER_BLOCKED}] 未配置隔离的预览容器宿主，已严格阻断真机预览（不回退静态目录或宿主机执行）。`,
        updated_at: new Date().toISOString(),
      };
      this.emitRealPlaytestStatus(payload);
      return payload;
    }

    // 5) W8a / D6: 无 Worktree 时同样严格阻断，不回退占位试玩桩
    const payload: RealPlaytestStatusPayload = {
      contract_id: contractId,
      url: "",
      port: 0,
      status: "ERROR",
      owned: false,
      message: `[${E_PREVIEW_CONTAINER_BLOCKED}] 当前未配置隔离的预览容器宿主或候选工作树，已严格阻断真机预览（零回退）。`,
      updated_at: new Date().toISOString(),
    };
    this.emitRealPlaytestStatus(payload);
    return payload;
  }

  private async mountRealPreviewServer(
    contractId: string,
    options: {
      rootDir?: string;
      attachUrl?: string;
      expectedHeader?: PreviewIdentityHeader;
    },
  ): Promise<RealPlaytestStatusPayload> {
    const server = createRealPreviewServer({
      contractId,
      ...(options.rootDir === undefined ? {} : { rootDir: options.rootDir }),
      ...(options.attachUrl === undefined
        ? {}
        : { attachUrl: options.attachUrl }),
      ...(options.expectedHeader === undefined
        ? {}
        : { expectedHeader: options.expectedHeader }),
      onStatusChange: (payload) => {
        this.emitRealPlaytestStatus(payload);
      },
    });
    const handle = await server.start();
    this.realPreviews.set(contractId, server);

    const contract = this.options.orchestrator.getStore().get(contractId);
    if (
      contract &&
      contract.lifecycle_state === "AUDITED" &&
      contract.approval.status === "APPROVED"
    ) {
      this.options.publishPresentationState(contract, {
        stopping_requested: this.options.stoppingContracts.has(contractId),
        evidence: readLatestEvidenceSignal(this.options.repoRoot, contractId),
        target_branch_ahead:
          this.options.targetAdvancedContracts.has(contractId),
        real_preview_running: true,
      });
    }

    return {
      contract_id: contractId,
      url: handle.url,
      port: handle.port,
      status: "RUNNING",
      owned: handle.owned,
      updated_at: new Date().toISOString(),
    };
  }

  async stopRealPlaytest(
    contractId: string,
  ): Promise<RealPlaytestStatusPayload> {
    const id = contractId.trim();
    const app = this.appPreviews.get(id);
    let cleanupError: unknown = null;
    if (app) {
      try {
        await stopAppPreview(app);
      } catch (err) {
        cleanupError = err;
        try {
          appendDaemonLog(this.options.repoRoot, {
            level: "error",
            kind: "http",
            requestId: newRequestId(),
            contractId: id,
            route: "PREVIEW_STOP",
            code: "E_PREVIEW_CLEANUP_FAILED",
            duration_ms: 0,
            detail: {
              message: err instanceof Error ? err.message : String(err),
            },
          });
        } catch {
          // ignore log failure
        }
      } finally {
        this.appPreviews.delete(id);
      }
    }
    const server = this.realPreviews.get(id);
    const prev = server?.handle;
    if (server) {
      await server.stop();
      this.realPreviews.delete(id);
    }
    if (cleanupError) {
      const payload: RealPlaytestStatusPayload = {
        contract_id: id,
        url: prev?.url ?? "",
        port: prev?.port ?? 0,
        status: "ERROR",
        owned: prev?.owned ?? false,
        message:
          cleanupError instanceof Error
            ? cleanupError.message
            : String(cleanupError),
        updated_at: new Date().toISOString(),
      };
      this.emitRealPlaytestStatus(payload);
      throw cleanupError;
    }
    const contract = this.options.orchestrator.getStore().get(id);
    if (contract) {
      this.options.publishPresentationState(contract, {
        stopping_requested: this.options.stoppingContracts.has(id),
        evidence: readLatestEvidenceSignal(this.options.repoRoot, id),
        target_branch_ahead: this.options.targetAdvancedContracts.has(id),
        real_preview_running: false,
      });
    }
    return {
      contract_id: id,
      url: prev?.url ?? "",
      port: prev?.port ?? 0,
      status: "STOPPED",
      owned: prev?.owned ?? false,
      updated_at: new Date().toISOString(),
    };
  }

  /** HTTP 状态查询沿用：读取当前真机预览句柄（无则 null）。 */
  getRealPreviewHandle(contractId: string) {
    return this.realPreviews.get(contractId)?.handle ?? null;
  }

  /** 停机：回收应用预览进程组 + 真机预览服务（与既有顺序一致）。 */
  async stopAll(): Promise<void> {
    for (const [id, app] of [...this.appPreviews.entries()]) {
      try {
        await stopAppPreview(app);
      } catch {
        // 停机路径尽最大努力
      }
      this.appPreviews.delete(id);
    }
    for (const [id, srv] of [...this.realPreviews.entries()]) {
      try {
        await srv.stop();
      } catch {
        // 停机路径尽最大努力
      }
      this.realPreviews.delete(id);
    }
  }

  /** TASK-C.11b：创建并激活隔离 Demo 预览（替换旧预览）。 */
  async activateDemoPrototype(
    absRoot: string,
    prototypeId: string,
  ): Promise<DemoPrototypeActivation> {
    try {
      if (this.demoPreviewServer) {
        await this.demoPreviewServer.stop().catch(() => undefined);
        this.demoPreviewServer = null;
      }
    } catch {
      /* ignore */
    }
    const server = this.createDemoPreview(absRoot);
    this.demoPreviewServer = server;
    this.activePrototypeId = prototypeId;
    let previewUrl: string | null = null;
    let previewStatus: "RUNNING" | "STOPPED" | "ERROR" = "STOPPED";
    let message: string | undefined;
    try {
      const handle = await server.start();
      previewUrl = handle.url;
      previewStatus = "RUNNING";
    } catch (err) {
      previewStatus = "ERROR";
      message = err instanceof Error ? err.message : "Demo 预览启动失败";
    }
    return { previewUrl, previewStatus, message };
  }
}
