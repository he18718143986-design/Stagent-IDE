import type { IpcFrameType } from "../../src/lib/ipc/frames";
import { SCAN_PROGRESS_COPY, type BaselineArchive } from "./types";
import { newBaselineScanId, writeBaselineArchive } from "./store";
import { getLatestBaseline, runProgressiveBaselineScan } from "./progressive";

export interface BaselineServiceOptions {
  repoRoot: string;
  version: string;
  broadcast: <T>(type: IpcFrameType, payload?: T) => number;
}

/**
 * TASK-C.14：打开即扫的渐进基线运行态与进度广播。
 * 进行中的扫描 Promise 只保留一份，重复调用复用同一扫描。
 */
export class BaselineService {
  private baselineScanInFlight: Promise<BaselineArchive> | null = null;

  constructor(private readonly options: BaselineServiceOptions) {}

  isScanning(): boolean {
    return this.baselineScanInFlight !== null;
  }

  /** TASK-C.14f：推送基线进度（与 GET /api/baseline 同形） */
  broadcastProgress(
    archive: BaselineArchive | null,
    phase: "stub" | "p0" | "deep" | "done" | "failed" | "accepted",
  ): void {
    const scanning =
      phase === "stub" ||
      phase === "p0" ||
      phase === "deep" ||
      this.baselineScanInFlight !== null;
    this.options.broadcast("BASELINE_PROGRESS", {
      phase,
      scanning:
        scanning &&
        phase !== "done" &&
        phase !== "failed" &&
        phase !== "accepted",
      accept_label: "认可此基线作为后续参考",
      grants_construction: false as const,
      archive,
    });
  }

  /**
   * TASK-C.14：确保基线渐进扫在跑（打开即扫；已有进行中则复用）。
   */
  ensureBaselineScan(force = false): Promise<BaselineArchive> {
    if (!force && this.baselineScanInFlight) {
      return this.baselineScanInFlight;
    }
    const existing = getLatestBaseline(this.options.repoRoot);
    if (
      !force &&
      existing &&
      (existing.phase === "done" || existing.phase === "failed") &&
      existing.p0
    ) {
      return Promise.resolve(existing);
    }
    // 同步落一张「正在整理现状」桩，保证首个 GET 立刻有进度文案
    if (!existing || force) {
      const stub: BaselineArchive = {
        schema_version: "1.0.0",
        kind: "project_baseline_archive",
        scan_id: newBaselineScanId(),
        scanned_at: new Date().toISOString(),
        tool_version: this.options.version,
        review_status: "pending_review",
        accepted_at: null,
        grants_construction: false,
        phase: "p0",
        progress_copy: SCAN_PROGRESS_COPY.scanning,
        p0: null,
        deep: null,
        dirty: {
          clean: true,
          uncommitted: [],
          untracked: [],
          steward_message: null,
          protect_paths: [],
          dirty_exclusions: [],
        },
        os_sandbox: null,
        ignore_rules: ["node_modules/", ".git/", ".stagent/"],
        incomplete: false,
        notes: ["打开即自动扫；确认≠授权"],
      };
      writeBaselineArchive(this.options.repoRoot, stub);
      this.broadcastProgress(stub, "stub");
    }
    const run = runProgressiveBaselineScan({
      repoRoot: this.options.repoRoot,
      toolVersion: this.options.version,
      callbacks: {
        onP0: (archive) => {
          this.broadcastProgress(archive, "p0");
        },
        onDeep: (archive) => {
          this.broadcastProgress(archive, "deep");
        },
        onDone: (archive) => {
          const phase = archive.phase === "failed" ? "failed" : "done";
          this.broadcastProgress(archive, phase);
        },
      },
    }).finally(() => {
      if (this.baselineScanInFlight === run) {
        this.baselineScanInFlight = null;
      }
    });
    this.baselineScanInFlight = run;
    return run;
  }
}
