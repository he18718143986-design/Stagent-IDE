import {
  E_PROBE_EXECUTOR_UNIMPLEMENTED,
  E_PROBE_REPORT_WORDING,
  E_PROBE_SANDBOX_UNAVAILABLE,
  E_WORKER_BUILTIN_LOCKED,
  E_WORKER_DUPLICATED,
  E_WORKER_NOT_FOUND,
  E_WORKER_PROMOTION_REFUSED,
} from "../worker/verify/worker-registration";

/**
 * TASK-W.7：自助注册错误码 → HTTP 状态码。
 *
 * 区分「用户填错」（400/409）、「权限不允许」（403）、「环境不具备」（503）与
 * 「我们没做完」（501）：若把 501 混进 400，界面上会显示成「你的输入有问题」，
 * 而真相是能力缺口。
 */
export function workerRegistrationHttpStatus(code: string): number {
  switch (code) {
    case E_WORKER_NOT_FOUND:
      return 404;
    case E_WORKER_DUPLICATED:
    case E_WORKER_PROMOTION_REFUSED:
      return 409;
    case E_WORKER_BUILTIN_LOCKED:
      return 403;
    case E_PROBE_SANDBOX_UNAVAILABLE:
      return 503;
    case E_PROBE_EXECUTOR_UNIMPLEMENTED:
      return 501;
    case E_PROBE_REPORT_WORDING:
      return 500;
    default:
      return 400;
  }
}
