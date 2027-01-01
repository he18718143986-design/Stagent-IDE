import { appendDaemonLog } from "../../core/debug-log";
import {
  E_MODEL_GATEWAY_CHILD_UNAVAILABLE,
  type ModelGatewayChildFault,
  type ModelGatewayChildWiringOptions,
} from "../../server-options";
import {
  E_MODEL_GATEWAY_CHILD_EXITED,
  ModelGatewayChildHost,
  type ModelGatewayChildHostOptions,
  type ModelGatewayChildState,
} from "./model-gateway-child-host";

/**
 * TASK-P1.67：网关独立子进程的启停与 fail-closed 状态。
 * 传参经宿主 stdin（密钥不进 argv / env）；异常退出登记故障态，不静默降级。
 */
export class ModelGatewayChildService {
  private host: ModelGatewayChildHost | null = null;
  private fault: ModelGatewayChildFault | null = null;

  constructor(
    private readonly repoRoot: string,
    readonly wiring: ModelGatewayChildWiringOptions | null,
  ) {}

  /** 拉起网关独立子进程；异常退出由 onExit 登记 fail-closed 故障态。 */
  async start(): Promise<void> {
    const wiring = this.wiring;
    if (!wiring) return;
    this.fault = null;

    const hostOptions: ModelGatewayChildHostOptions = {
      socketPath: wiring.socketPath,
      apiKey: wiring.apiKey,
      allowlist: wiring.allowlist,
      ...(wiring.defaultUpstreamHost === undefined
        ? {}
        : { defaultUpstreamHost: wiring.defaultUpstreamHost }),
      ...(wiring.upstreamProtocol === undefined
        ? {}
        : { upstreamProtocol: wiring.upstreamProtocol }),
      ...(wiring.authScheme === undefined
        ? {}
        : { authScheme: wiring.authScheme }),
      // 本卡默认 inline-mock；真 vendor 上游须另授权。
      upstream: wiring.upstream ?? {
        kind: "inline-mock",
        marker: "p167-daemon",
      },
      ...(wiring.startTimeoutMs === undefined
        ? {}
        : { startTimeoutMs: wiring.startTimeoutMs }),
      ...(wiring.stopTimeoutMs === undefined
        ? {}
        : { stopTimeoutMs: wiring.stopTimeoutMs }),
      ...(wiring.packageRoot === undefined
        ? {}
        : { packageRoot: wiring.packageRoot }),
      ...(wiring.entryPath === undefined
        ? {}
        : { entryPath: wiring.entryPath }),
      ...(wiring.execPath === undefined ? {} : { execPath: wiring.execPath }),
      ...(wiring.env === undefined ? {} : { env: wiring.env }),
      onExit: (info) => {
        try {
          wiring.onExit?.(info);
        } catch {
          /* observer must not break fail-closed */
        }
        if (info.unexpected) {
          this.fault = {
            code: E_MODEL_GATEWAY_CHILD_EXITED,
            unexpected: true,
            exit: info,
            at: new Date().toISOString(),
          };
          try {
            appendDaemonLog(this.repoRoot, {
              level: "error",
              kind: "model_gateway_child_unexpected_exit",
              code: E_MODEL_GATEWAY_CHILD_EXITED,
              detail: {
                exitCode: info.code,
                signal: info.signal,
                message:
                  "gateway child exited unexpectedly; refuse silent degrade (fail-closed)",
              },
            });
          } catch {
            /* logging best-effort */
          }
        }
      },
    };

    const host = new ModelGatewayChildHost(hostOptions);
    this.host = host;
    await host.start();
  }

  /** 回收网关子进程（幂等）。 */
  async stop(): Promise<void> {
    const host = this.host;
    if (!host) return;
    try {
      await host.stop();
    } finally {
      this.host = null;
    }
  }

  /** 网关子进程状态（未接线时为 null）。 */
  getState(): ModelGatewayChildState | null {
    return this.host?.state ?? null;
  }

  /** 网关子进程 pid（未接线 / 未拉起时为 undefined）。 */
  getPid(): number | undefined {
    return this.host?.pid;
  }

  /** fail-closed 故障态；非 null 表示子进程曾意外退出。 */
  getFault(): ModelGatewayChildFault | null {
    return this.fault;
  }

  /**
   * 健康时的 unix socket 路径。
   * 未接线、未就绪、或已 fail-closed 时抛 `E_MODEL_GATEWAY_CHILD_UNAVAILABLE`——不静默降级。
   */
  getSocketPath(): string {
    this.assertReady();
    const addr = this.host!.getAddress();
    if (addr.startsWith("unix:")) return addr.slice("unix:".length);
    return this.wiring!.socketPath;
  }

  /** 审计用拉起命令（不含密钥）。未接线时返回 null。 */
  describeSpawn(): { executable: string; args: string[] } | null {
    return this.host?.describeSpawn() ?? null;
  }

  /** fail-closed 门闩——异常退出或未就绪时拒绝继续「假绿」使用网关。 */
  assertReady(): void {
    if (this.fault?.unexpected) {
      const err = new Error(
        `model gateway child unavailable after unexpected exit (${this.fault.code})`,
      );
      (err as Error & { code: string }).code =
        E_MODEL_GATEWAY_CHILD_UNAVAILABLE;
      throw err;
    }
    if (!this.host || this.host.state !== "ready") {
      const err = new Error("model gateway child is not ready");
      (err as Error & { code: string }).code =
        E_MODEL_GATEWAY_CHILD_UNAVAILABLE;
      throw err;
    }
  }
}
