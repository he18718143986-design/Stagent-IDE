import { WebSocket } from "ws";
import { createFrame, type IpcFrameType } from "../../src/lib/ipc/frames";
import type { SoftwareContract } from "../../src/lib/contract.schema";
import { appendDaemonLog } from "../core/debug-log";
import { readDemoConfirm } from "../supervisor/demo/prototypes";
import type { DeadlockResilience } from "./deadlock-resilience";
import {
  loadPresentationSnapshot,
  persistPresentation,
} from "./presentation-store";
import {
  projectContract,
  readArchiveSignal,
  readLatestEvidenceSignal,
  toStateChangedPayload,
  type DaemonRuntimeSignals,
} from "./presentation-projector";
import { SessionSeqTracker } from "./session-seq";

export interface PresentationBroadcasterOptions {
  repoRoot: string;
  deadlock: DeadlockResilience;
  stoppingContracts: Set<string>;
  targetAdvancedContracts: Set<string>;
  isRealPreviewRunning: (contractId: string) => boolean;
  broadcast: <T>(type: IpcFrameType, payload?: T) => number;
}

/**
 * TASK-D.3：投影 → 落盘 → 广播。
 *
 * 顺序不可颠倒：先落盘再广播，保证"前端收到状态"与"重连能读回"是同一份事实。
 * 若当前信息不足以给出确定性展示态（projectContract 返回 null），
 * 不广播也不落盘——宁可让界面停在上一帧，也不给用户一个错误的进度。
 */
export function publishPresentationState(
  options: PresentationBroadcasterOptions,
  stateSeq: SessionSeqTracker,
  contract: SoftwareContract,
  signals?: DaemonRuntimeSignals,
): number {
  const repoRoot = options.repoRoot;
  const contractId = contract.contract_id;

  if (contract.lifecycle_state === "PENDING_RESUME") {
    options.deadlock.watchResume(contractId);
  } else {
    options.deadlock.unwatchResume(contractId);
  }

  const baseSignals: DaemonRuntimeSignals = signals ?? {
    stopping_requested: options.stoppingContracts.has(contractId),
    evidence: readLatestEvidenceSignal(repoRoot, contractId),
    target_branch_ahead: options.targetAdvancedContracts.has(contractId),
    real_preview_running: options.isRealPreviewRunning(contractId),
  };
  // TASK-P1.34：MERGED 一律在此统一注入权威归档信号（只读 audit-manifest），
  // 覆盖默认组装与真机试玩启停两处显式组装；调用方显式给出时以调用方为准。
  const record = projectContract(
    contract,
    contract.lifecycle_state === "MERGED" &&
      baseSignals.archive_ok === undefined
      ? {
          ...baseSignals,
          archive_ok: readArchiveSignal(repoRoot, contractId),
        }
      : baseSignals,
  );
  if (!record) return 0;

  persistPresentation(repoRoot, record);
  const seq = stateSeq.next();
  const demo = readDemoConfirm(repoRoot);
  return options.broadcast(
    "STATE_CHANGED",
    toStateChangedPayload(record, {
      seq,
      demo_confirmed: demo?.confirmed === true,
      demo_mode: demo?.demo_mode ?? null,
      // TASK-J.8：表外组合写 daemon.jsonl 告警（沿用 C.17 日志），不进前端载荷
      on_journey_warning: (warning, input) =>
        appendDaemonLog(repoRoot, {
          level: "warn",
          kind: "journey_stage",
          contractId,
          code: warning,
          detail: {
            delivery_state: input.delivery_state,
            transient: input.transient,
            lifecycle_state: input.lifecycle_state,
            presentation_state: input.presentation_state,
          },
        }),
    }),
  );
}

/**
 * TASK-D.3 / C.12b：合同展示态的投影 → 落盘 → 广播，以及重连回放。
 * 状态序号 state_seq 归属本服务，保证落盘与广播是同一份事实。
 */
export class PresentationBroadcaster {
  /** TASK-C.12b：STATE_CHANGED 的 session_epoch + state_seq */
  private readonly stateSeq = new SessionSeqTracker();

  constructor(private readonly options: PresentationBroadcasterOptions) {}

  /**
   * 合同状态变更广播（Track C）。
   * 客户端据此立即刷新，无需等待下一轮轮询 —— 状态机是推的，不是拉的。
   */
  emitContractUpdate(contract: SoftwareContract): number {
    const sent = this.options.broadcast("CONTRACT_UPDATE", {
      contract_id: contract.contract_id,
      lifecycle_state: contract.lifecycle_state,
      approval_status: contract.approval?.status,
    });
    // CONTRACT_UPDATE 是既有帧；STATE_CHANGED 才是"前端零逻辑"的权威帧
    this.publish(contract);
    return sent;
  }

  /**
   * TASK-D.3：投影 → 落盘 → 广播（实现见模块函数 publishPresentationState）。
   */
  publish(contract: SoftwareContract, signals?: DaemonRuntimeSignals): number {
    return publishPresentationState(
      this.options,
      this.stateSeq,
      contract,
      signals,
    );
  }

  /** 断线重连/重启后，从 `.stagent/state.json` 还原全部展示态 */
  replay(ws: WebSocket): number {
    const repoRoot = this.options.repoRoot;
    const snapshot = loadPresentationSnapshot(repoRoot);
    let sent = 0;
    for (const record of Object.values(snapshot.contracts)) {
      if (ws.readyState !== WebSocket.OPEN) break;
      {
        const seq = this.stateSeq.next();
        const demo = readDemoConfirm(repoRoot);
        ws.send(
          JSON.stringify(
            createFrame(
              "STATE_CHANGED",
              toStateChangedPayload(record, {
                seq,
                demo_confirmed: demo?.confirmed === true,
                demo_mode: demo?.demo_mode ?? null,
              }),
            ),
          ),
        );
      }
      sent += 1;
    }
    return sent;
  }

  /** 供 `GET /api/state` 读取（也便于测试断言落盘结果） */
  snapshot(): ReturnType<typeof loadPresentationSnapshot> {
    return loadPresentationSnapshot(this.options.repoRoot);
  }
}
