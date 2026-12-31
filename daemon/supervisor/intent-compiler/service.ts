import { appendDaemonLog } from "../../core/debug-log";
import { getRuntimeKey } from "../../worker/key-store";
import {
  createIntentCompilerHost,
  type CompilerLoopStats,
  type IntentCompilerHost,
  type IntentCompilerModelClient,
} from "./host";
import { createOpenAiCompilerClient } from "./openai-compiler-client";

export interface IntentCompilerServiceOptions {
  repoRoot: string;
  /** undefined = 生产客户端；null = 离线兜底；对象 = 测试桩 */
  modelClient?: IntentCompilerModelClient | null;
  setTimeoutFn?: (fn: () => void, ms: number) => unknown;
  clearTimeoutFn?: (handle: unknown) => void;
}

/**
 * 意图编译器宿主（TASK-J.10）的懒惰生命周期与重试入口。
 * 生产路径在用户消息落盘后调用 ensureHost().commitUserTurn；
 * 宿主首次需要时才创建，避免无关启动路径触碰磁盘。
 */
export class IntentCompilerService {
  private host: IntentCompilerHost | null = null;
  private readonly modelClient: IntentCompilerModelClient | null;
  /** TASK-J.45：缺省才用生产客户端；显式传入（含 null）不替换 */
  private readonly usesProductionClient: boolean;
  private readonly setTimeoutFn:
    ((fn: () => void, ms: number) => unknown) | undefined;
  private readonly clearTimeoutFn: ((handle: unknown) => void) | undefined;

  constructor(private readonly options: IntentCompilerServiceOptions) {
    const explicitClient = options.modelClient;
    this.usesProductionClient = explicitClient === undefined;
    this.modelClient =
      explicitClient === undefined
        ? createOpenAiCompilerClient()
        : explicitClient;
    this.setTimeoutFn = options.setTimeoutFn;
    this.clearTimeoutFn = options.clearTimeoutFn;
  }

  getHost(): IntentCompilerHost | null {
    return this.host;
  }

  ensureHost(): IntentCompilerHost {
    if (this.host) return this.host;
    this.host = createIntentCompilerHost({
      repoRoot: this.options.repoRoot,
      modelClient: this.modelClient,
      // 生产路径显式看钥匙。测试桩固定为有钥匙，避免被进程钥匙挡掉；
      // 显式 null 客户端仍因 modelClient === null 走离线。
      hasModelKey: this.usesProductionClient
        ? () => getRuntimeKey() != null
        : () => true,
      ...(this.setTimeoutFn === undefined
        ? {}
        : { setTimeoutFn: this.setTimeoutFn }),
      ...(this.clearTimeoutFn === undefined
        ? {}
        : { clearTimeoutFn: this.clearTimeoutFn }),
      onLog: (entry) => {
        try {
          appendDaemonLog(this.options.repoRoot, {
            kind: "intent_compiler",
            detail: entry,
          });
        } catch {
          /* 日志失败不影响编译 */
        }
      },
    });
    return this.host;
  }

  /**
   * TASK-P1.33：journey 命中已登记 turn 时的协同重试。
   * 只在宿主已存在时尝试（重启后失败态不保留，不为此新建宿主）；任何异常吞掉不挡旅程。
   */
  retryForJourneyTurn(turnId: string): void {
    const host = this.host;
    if (!host) return;
    try {
      const result = host.retryPending({ turnId });
      if (result.accepted) {
        try {
          appendDaemonLog(this.options.repoRoot, {
            kind: "intent_compiler",
            detail: {
              kind: "compiler_retry_from_journey",
              turn_id: turnId,
              reason: result.reason,
            },
          });
        } catch {
          /* 日志失败不影响旅程 */
        }
      }
    } catch {
      /* 编译宿主异常不挡主路径 */
    }
  }

  recordAssistantTurn(text: string): void {
    try {
      this.host?.recordAssistantTurn(text);
    } catch {
      /* ignore */
    }
  }

  /** @internal 测试：冲洗防抖并等待编译循环空闲 */
  async flushForTest(): Promise<void> {
    if (!this.host) return;
    await this.host.flushForTest();
  }

  /** @internal 测试：读取编译循环统计 */
  getStats(): CompilerLoopStats | null {
    return this.host?.getStats() ?? null;
  }

  dispose(): void {
    if (this.host) {
      this.host.dispose();
      this.host = null;
    }
  }
}
