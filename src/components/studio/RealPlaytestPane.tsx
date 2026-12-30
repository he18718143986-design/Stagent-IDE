import { realPlaytestIframeProps } from "@/lib/ipc/real-preview-origin";
import { sanitizeHttpUrl } from "@/lib/url-safety";
import type { RealPlaytestLifecycleStatus } from "@/lib/ipc/frames";

/**
 * Studio 视口：真机预览（TASK-S.6b / 架构 §7.1 REAL_PLAYTEST）。
 *
 * 与 Demo 假页分离：这里挂真实预览 URL，并提供「在浏览器打开」外链。
 * 顶栏展示双门禁提示（主观试玩 + 客观证据），不替 Daemon 做合入判定。
 */
export interface RealPlaytestPaneProps {
  previewUrl?: string | null | undefined;
  status?: RealPlaytestLifecycleStatus | null | undefined;
  errorMessage?: string | null | undefined;
  /** 合同标题等白话上下文 */
  contractLabel?: string | null | undefined;
  busy?: boolean | undefined;
  onStart?: (() => void) | undefined;
  onStop?: (() => void) | undefined;
  /** 合入后可直达的业务成品 URL（如本机 Vite） */
  productHint?: string | null | undefined;
}

function describePreviewBlock(rawMessage: string | null | undefined): {
  code: string | null;
  title: string;
  detail: string;
  nextStep: string;
} {
  const msg = rawMessage?.trim() ?? "";
  if (msg.includes("E_PREVIEW_CONTAINER_BLOCKED")) {
    return {
      code: "E_PREVIEW_CONTAINER_BLOCKED",
      title: "隔离预览不可用 · 已严格阻断",
      detail:
        msg || "未配置隔离的预览容器宿主，或镜像未通过不可变 digest 校验。",
      nextStep:
        "不会回退到宿主机执行，也不会展示占位试玩桩。请在配置受批容器运行时后重试。",
    };
  }
  if (msg.includes("E_REAL_PREVIEW_IDENTITY_UNVERIFIED")) {
    return {
      code: "E_REAL_PREVIEW_IDENTITY_UNVERIFIED",
      title: "预览候选身份未通过核验 · 已严格阻断",
      detail:
        msg || "返回页面缺少匹配的候选身份响应头，无法确认其归属当前合同。",
      nextStep: "请确认预览服务返回正确的候选身份标识后重新发起校验。",
    };
  }
  if (msg.includes("E_PREVIEW_CLEANUP_FAILED")) {
    return {
      code: "E_PREVIEW_CLEANUP_FAILED",
      title: "预览环境清理失败 · 需人工核查",
      detail: msg || "停止预览时底层容器或进程未确认退出。",
      nextStep: "请先确认残留预览实例已彻底停止，再继续下一次操作。",
    };
  }
  return {
    code: null,
    title: "真机预览已阻断",
    detail:
      msg || "当前无法建立受隔离的真机预览。请检查隔离预览环境配置后再试。",
    nextStep: "已禁用宿主机回退与占位试玩桩。",
  };
}

export function RealPlaytestPane(props: RealPlaytestPaneProps) {
  const url = sanitizeHttpUrl(props.previewUrl);
  const safeProductHint = sanitizeHttpUrl(props.productHint);
  const status = props.status ?? null;
  const running = status === "RUNNING" && url !== null;
  const blocked = status === "ERROR" || Boolean(props.errorMessage?.trim());
  const blockInfo = blocked ? describePreviewBlock(props.errorMessage) : null;

  return (
    <div
      data-testid="real-playtest-pane"
      data-status={status ?? "idle"}
      className="flex h-full min-h-0 flex-col"
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <span className="text-xs font-semibold text-foreground">真机试玩</span>
        <span className="text-[11px] text-muted-foreground">
          {running
            ? "下面是隔离校验通过后的真实页面"
            : blocked
              ? "预览已严格阻断（零回退）"
              : status === "STOPPED"
                ? "真机预览已停止"
                : "仅在隔离容器与候选身份核验通过后挂载"}
        </span>
        <div className="ml-auto flex flex-wrap gap-2">
          {running && url ? (
            <a
              data-testid="real-playtest-open-external"
              href={url}
              target="_blank"
              rel="noreferrer noopener"
              className="rounded border border-border px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
            >
              在浏览器打开
            </a>
          ) : null}
          {running ? (
            <button
              type="button"
              data-testid="real-playtest-stop"
              disabled={props.busy === true}
              onClick={() => props.onStop?.()}
              className="rounded border border-border px-2 py-1 text-xs text-muted-foreground hover:text-foreground disabled:opacity-40"
            >
              停止预览
            </button>
          ) : (
            <button
              type="button"
              data-testid="real-playtest-start"
              disabled={props.busy === true}
              onClick={() => props.onStart?.()}
              className="rounded border border-border px-2 py-1 text-xs text-foreground hover:bg-accent disabled:opacity-40"
            >
              {blocked ? "重新检查并启动" : "启动真机预览"}
            </button>
          )}
        </div>
      </div>

      <div
        data-testid="real-playtest-gates"
        className="border-b border-border bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground"
      >
        <div>门禁 1 · 主观试玩：自己点点用用，确认符合预期且没有未决质疑</div>
        <div>门禁 2 · 客观证据：测试/检查通过后，才能安心点「确认合入」</div>
        {props.contractLabel ? (
          <div className="mt-1 text-foreground/80">
            当前：{props.contractLabel}
          </div>
        ) : null}
      </div>

      {running && url ? (
        <iframe
          data-testid="real-playtest-iframe"
          className="min-h-0 flex-1 border-0 bg-background"
          {...realPlaytestIframeProps(url)}
        />
      ) : blocked && blockInfo ? (
        <div
          data-testid="real-playtest-blocked"
          role="alert"
          className="flex flex-1 items-center justify-center p-6"
        >
          <div
            data-testid="real-playtest-error"
            className="w-full max-w-lg rounded border border-destructive/40 bg-destructive/10 p-4 text-left text-xs text-destructive"
          >
            <div className="flex flex-wrap items-center gap-2 font-semibold">
              <span>{blockInfo.title}</span>
              {blockInfo.code ? (
                <code className="rounded bg-destructive/15 px-1.5 py-0.5 text-[10px] font-mono">
                  {blockInfo.code}
                </code>
              ) : null}
            </div>
            <p className="mt-2 whitespace-pre-wrap break-words leading-relaxed text-foreground">
              {blockInfo.detail}
            </p>
            <p className="mt-2 border-t border-destructive/20 pt-2 text-[11px] leading-relaxed text-muted-foreground">
              下一步：{blockInfo.nextStep}
            </p>
          </div>
        </div>
      ) : (
        <div
          data-testid="real-playtest-empty"
          className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-xs text-muted-foreground"
        >
          <p className="max-w-md leading-relaxed">
            真机预览需要隔离的容器宿主及候选身份核验通过后才能运行。未配置隔离环境时将保持严格阻断，不回退宿主机执行，也不生成占位试玩桩。
          </p>
          {safeProductHint ? (
            <p className="max-w-md text-[11px] leading-relaxed">
              若当前合同已合入，也可直接打开已运行的业务成品{" "}
              <a
                data-testid="real-playtest-product-hint"
                href={safeProductHint}
                target="_blank"
                rel="noreferrer noopener"
                className="text-foreground underline"
              >
                {safeProductHint}
              </a>
              。
            </p>
          ) : null}
          <button
            type="button"
            data-testid="real-playtest-start-empty"
            disabled={props.busy === true}
            onClick={() => props.onStart?.()}
            className="rounded border border-border px-3 py-1.5 text-xs text-foreground hover:bg-accent disabled:opacity-40"
          >
            启动真机预览
          </button>
        </div>
      )}
    </div>
  );
}
