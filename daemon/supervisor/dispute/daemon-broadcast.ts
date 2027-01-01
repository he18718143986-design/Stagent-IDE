import type { IpcFrameType } from "../../../src/lib/ipc/frames";
import type { DisputeReport } from "./types";

export function broadcastDisputeReport(
  broadcast: <T>(type: IpcFrameType, payload?: T) => number,
  report: DisputeReport,
): number {
  return broadcast("DISPUTE_REPORT_READY", {
    contract_id: report.contract_id,
    report_id: report.report_id,
    change_request_id: report.change_request_id,
    classification: report.classification,
    confidence: report.confidence,
    degraded: report.degraded,
    summary: report.plain_summary,
    facts: {
      prompt: {
        session_id: report.facts.prompt.session_id,
        original_request: report.facts.prompt.original_request,
        matched_messages: report.facts.prompt.matched_messages.length,
        confirmations: report.facts.prompt.confirmations.length,
      },
      spec: report.facts.spec
        ? {
            snapshot_id: report.facts.spec.snapshot_id,
            version: report.facts.spec.version,
            matched_entries: report.facts.spec.matched_entries,
          }
        : null,
      code: {
        worktree_available: report.facts.code.available,
        changed_files: [...report.facts.code.changed_files],
        verification: report.facts.code.verification_results.map((result) => ({
          alias: result.alias,
          exit_code: result.exit_code,
        })),
        evidence_id: report.facts.code.evidence_id,
      },
    },
    generated_at: report.generated_at,
  });
}
