import type { SoftwareContract } from "../../src/lib/contract.schema";
import { appendDaemonLog } from "../core/debug-log";
import { recoverAndCompensateMergeArchives } from "../pipeline/merger";
import { pruneArchiveRetryQueue } from "../pipeline/records-archive";
import { getDefaultWitnessNonceStore } from "../pipeline/sandbox-witness-nonce";
import type { PersistenceRecoveryReport } from "../server-options";
import type { ContractOrchestrator } from "../pipeline/orchestrator";

export interface PersistenceHealingServiceOptions {
  repoRoot: string;
  orchestrator: ContractOrchestrator;
  publishPresentationState: (contract: SoftwareContract) => number;
}

/**
 * TASK-P1.10（GAP-P19-02）：持久化自愈与 GC 的生产接入点。
 * 启动阶段：归档补偿 Outbox 自愈 → Outbox GC → Nonce GC；定时阶段只做两项 GC。
 * 每步独立 try/catch：失败不阻止 Daemon 启动、不影响后续步骤，错误写入报告并尽力写 daemon 日志。
 */
export class PersistenceHealingService {
  private lastReport: PersistenceRecoveryReport | null = null;

  constructor(private readonly options: PersistenceHealingServiceOptions) {}

  getReport(): PersistenceRecoveryReport | null {
    return this.lastReport;
  }

  /** 启动兜底失败时的留痕（不阻止启动）。 */
  recordStartupFailure(err: unknown): void {
    this.lastReport = {
      phase: "startup",
      ran_at: new Date().toISOString(),
      archiveSelfHealing: null,
      archiveRetryGc: null,
      nonceGc: null,
      nonceStorageDir: null,
      errors: [`persistence_self_healing: ${(err as Error).message}`],
    };
  }

  run(phase: "startup" | "interval"): PersistenceRecoveryReport {
    const { repoRoot, orchestrator } = this.options;
    const report: PersistenceRecoveryReport = {
      phase,
      ran_at: new Date().toISOString(),
      archiveSelfHealing: null,
      archiveRetryGc: null,
      nonceGc: null,
      nonceStorageDir: null,
      errors: [],
    };
    const fail = (step: string, err: unknown): void => {
      report.errors.push(
        `${step}: ${err instanceof Error ? err.message : String(err)}`,
      );
    };
    if (phase === "startup") {
      try {
        report.archiveSelfHealing = recoverAndCompensateMergeArchives(repoRoot);
      } catch (err) {
        fail("archive_self_healing", err);
      }
      // TASK-P1.34：自愈后重投影 MERGED 合同并落盘 / 广播，使补偿成功收敛到「已交付归档」，
      // 并把旧快照里无条件的「已交付归档」按权威归档信号更正；重连回放读到的是同一份事实。
      try {
        for (const contract of orchestrator.getStore().list()) {
          if (contract.lifecycle_state === "MERGED") {
            this.options.publishPresentationState(contract);
          }
        }
      } catch (err) {
        fail("archive_presentation_refresh", err);
      }
    }
    try {
      report.archiveRetryGc = pruneArchiveRetryQueue(repoRoot);
    } catch (err) {
      fail("archive_retry_gc", err);
    }
    try {
      const nonceStore = getDefaultWitnessNonceStore({ repoRoot });
      report.nonceStorageDir = nonceStore.getStorageDir();
      report.nonceGc = nonceStore.pruneExpiredNonces();
    } catch (err) {
      fail("nonce_gc", err);
    }
    this.lastReport = report;
    if (report.errors.length > 0) {
      try {
        appendDaemonLog(repoRoot, {
          level: "warn",
          kind: "persistence_self_healing_failed",
          detail: { phase, errors: report.errors },
        });
      } catch {
        /* ignore */
      }
    }
    return report;
  }
}
