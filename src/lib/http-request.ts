/**
 * HTTP 请求超时、取消与安全 JSON 解析辅助函数（FE-010）。
 */

export const DEFAULT_DAEMON_TIMEOUT_MS = 30_000;

export interface LinkedAbortController {
  signal: AbortSignal;
  didTimeout: () => boolean;
  cleanup: () => void;
}

export function createTimeoutSignal(
  externalSignal: AbortSignal | null | undefined,
  timeoutMs: number = DEFAULT_DAEMON_TIMEOUT_MS,
): LinkedAbortController {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort(
            new Error(`请求超时（>${Math.round(timeoutMs / 1000)}s）`),
          );
        }, timeoutMs)
      : null;

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      if (timer !== null) clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener("abort", onExternalAbort);
      }
    },
  };
}

export type ParsedJsonResult =
  { ok: true; value: unknown } | { ok: false; snippet: string };

export function safeParseJsonText(text: string): ParsedJsonResult {
  if (!text) return { ok: true, value: {} };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return {
      ok: false,
      snippet: text.replace(/\s+/g, " ").trim().slice(0, 160),
    };
  }
}
