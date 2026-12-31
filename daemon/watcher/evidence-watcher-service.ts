import fs from "node:fs";
import path from "node:path";
import type { IpcFrameType } from "../../src/lib/ipc/frames";
import type { TaskGraphEngine } from "../graph/graph-engine";
import { WorktreeWatcher } from "./fs-watcher";
import { EvidenceInvalidationEngine } from "./invalidation-engine";

export interface EvidenceWatcherServiceOptions {
  repoRoot: string;
  graphEngine: TaskGraphEngine;
  broadcast: <T>(type: IpcFrameType, payload?: T) => number;
}

/**
 * 验证通过后的活跃 Worktree 监听注册表（TASK-B.2）：
 * 外部改动 → Evidence STALE + 图节点降级 + 广播。
 */
export class EvidenceWatcherService {
  private armedWatchers = new Map<
    string,
    {
      watcher: WorktreeWatcher;
      engine: EvidenceInvalidationEngine;
      evidenceId: string;
      worktreePath: string;
    }
  >();

  constructor(private readonly options: EvidenceWatcherServiceOptions) {}

  /**
   * 验证通过后启动活跃 Worktree 监听：外部改动 → Evidence STALE（TASK-B.2）。
   */
  async armEvidenceWatcher(
    contractId: string,
    evidenceId: string,
  ): Promise<void> {
    // 关键收紧点 1：同 contractId 重复武装时先释放旧资源，杜绝同 key 双 watcher 泄漏
    if (this.armedWatchers.has(contractId)) {
      await this.stopEvidenceWatcher(contractId);
    }

    const worktreePath = path.join(
      this.options.repoRoot,
      ".stagent",
      "worktrees",
      `task-${contractId}`,
    );
    const evidencePath = path.join(
      this.options.repoRoot,
      ".stagent",
      "evidence",
      `${contractId}-${evidenceId}.json`,
    );
    if (!fs.existsSync(evidencePath)) return;

    const engine = new EvidenceInvalidationEngine(worktreePath);
    engine.register(contractId, evidencePath);

    const watcher = new WorktreeWatcher({
      worktreePath,
      onChange: (changed) => {
        const results = engine.handleChanges(changed);
        // TASK-C.7 §3.4：外部改码不只让 Evidence 失效，也要把相关节点
        // 由绿变灰（STALE_REVERIFY）；这是 Node 级与 Evidence 级的同源降级。
        this.options.graphEngine.markStale(changed);
        const relativeChanged = changed.map((p) => {
          const rel = path.relative(worktreePath, p);
          return rel.split(path.sep).join("/");
        });
        for (const hit of results) {
          if (!hit.stale) continue;
          // 规范 §6.1 帧：证据失效的权威通知通道（C.4 扩展超集：包含 worktree_path 与 changed_paths）
          this.options.broadcast("EVIDENCE_STATUS_CHANGED", {
            contract_id: hit.contractId,
            evidence_id: evidenceId,
            status: "STALE",
            reason_code: "E_EVIDENCE_STALE",
            message:
              "Worktree changed after verification; evidence marked STALE and merge disabled",
            worktree_path: worktreePath,
            changed_paths: relativeChanged,
          });
          // 历史扩展帧：保留至 C.x 完成迁移（协议"至少包括"允许扩展帧并存）
          this.options.broadcast("SCOPE_ALERT", {
            contract_id: hit.contractId,
            code: "E_EVIDENCE_STALE",
            message:
              "Worktree changed after verification; evidence marked STALE and merge disabled",
          });
        }
      },
    });
    watcher.start();
    // 关键收紧点 1：生产路径武装后等待 Watcher 底层就绪，杜绝武装即写入时的事件遗漏与竞态盲区
    // 就绪超时不阻断武装：降级继续，合并前兜底（证据指纹复核）仍在
    const ready = await watcher.waitUntilReady();
    if (!ready) {
      console.warn(
        `[evidence-watcher] 武装未就绪（contract=${contractId}, root=${worktreePath}），降级继续，合并前兜底仍在`,
      );
    }
    this.armedWatchers.set(contractId, {
      watcher,
      engine,
      evidenceId,
      worktreePath,
    });
  }

  async stopEvidenceWatcher(contractId?: string): Promise<void> {
    if (contractId !== undefined) {
      const entry = this.armedWatchers.get(contractId);
      if (entry) {
        await entry.watcher.stop();
        this.armedWatchers.delete(contractId);
      }
      return;
    }
    await this.stopAllEvidenceWatchers();
  }

  async stopAllEvidenceWatchers(): Promise<void> {
    const entries = [...this.armedWatchers.values()];
    this.armedWatchers.clear();
    await Promise.all(entries.map((e) => e.watcher.stop()));
  }

  /** 测试自省：当前受武装监听的 contractId 列表 */
  getArmedContractIds(): string[] {
    return [...this.armedWatchers.keys()];
  }
}
