import { ArrowRight, MessageSquare, KeyRound, Sparkles } from "lucide-react";
import type { CommandWelcomeVariant } from "../../lib/command-surface";

/**
 * 首屏欢迎区（Welcome / Empty Editor）—— TASK-C.9a 三态单一指挥。
 *
 * 不再并排甩出「打开文件 / 终端 / Supervisor / 说需求」四条同级提示。
 * 按指挥面变体只留一个主说明（+ 至多一个主 CTA）。
 */
export interface WelcomePaneProps {
  repoName: string;
  baseBranch: string;
  /** 有则显示「新建需求」按钮；仅 idle 且非指挥冲突时露出为次要 */
  onNewRequirement?: (() => void) | undefined;
  onOpenSupervisor: () => void;
  /** C.9a：由指挥面决定欢迎区话术 */
  welcomeVariant?: CommandWelcomeVariant | undefined;
  /** 嵌入 ProjectWelcomePage 时去掉 min-h-full 与外层留白，避免把下方「打开项目」推到屏幕外 */
  compact?: boolean | undefined;
  /** 后台已连接、仅缺少模型钥匙时切换为「配置钥匙」引导并直达设置页 */
  daemonConnected?: boolean | undefined;
  onOpenSettings?: (() => void) | undefined;
}

export function WelcomePane({
  repoName,
  baseBranch,
  onNewRequirement,
  onOpenSupervisor: _onOpenSupervisor,
  welcomeVariant = "speak_right",
  compact = false,
  daemonConnected = false,
  onOpenSettings,
}: WelcomePaneProps) {
  void _onOpenSupervisor;
  return (
    <div
      data-testid="welcome-pane"
      data-welcome-variant={welcomeVariant}
      className={
        compact
          ? "flex w-full flex-col gap-4"
          : "mx-auto flex min-h-full max-w-xl flex-col justify-start gap-4 p-4 sm:justify-center sm:p-8"
      }
    >
      <header className="space-y-1">
        <h1 className="text-lg font-semibold">Stagent</h1>
        <p className="text-xs opacity-70">
          {repoName} · {baseBranch}
        </p>
      </header>

      {welcomeVariant === "connect" ? (
        <div
          data-testid="welcome-command"
          data-command-role="secondary"
          className="space-y-2 rounded border border-border/70 bg-muted/20 px-4 py-3 text-sm leading-relaxed"
        >
          <p className="flex items-center gap-2 font-medium">
            <KeyRound className="h-4 w-4 shrink-0 text-muted-foreground" />
            {daemonConnected
              ? "已连上工作台，还差一步：配置模型钥匙"
              : "先连上，再开始"}
          </p>
          <p className="text-xs opacity-80">
            {daemonConnected
              ? "前往「设置 → 模型钥匙」填入 DeepSeek / OpenAI 钥匙后，就能直接用大白话描述想法生成软件。"
              : "请在本机终端启动工作台，或前往左下角「设置」粘贴访问钥匙与配置模型钥匙。"}
          </p>
          {daemonConnected && onOpenSettings ? (
            <button
              type="button"
              data-testid="welcome-open-settings"
              onClick={onOpenSettings}
              className="mt-1 inline-flex items-center gap-1 rounded bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90"
            >
              前往设置配置钥匙 <ArrowRight className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      ) : null}

      {welcomeVariant === "speak_right" ? (
        <div
          data-testid="welcome-command"
          className="space-y-2 rounded border border-sky-600/30 bg-sky-500/5 px-4 py-3 text-sm leading-relaxed"
        >
          <p className="flex items-center gap-2 font-medium">
            <MessageSquare className="h-4 w-4 shrink-0 text-sky-700 dark:text-sky-400" />
            下一步：在右侧说出你的需求
          </p>
          <p className="text-xs opacity-80">
            质疑、新功能、小改都可以直接说。打开文件、终端、审阅都是次要入口，需要时再点左边图标。
          </p>
          {onNewRequirement ? (
            <button
              type="button"
              data-testid="welcome-new-requirement"
              data-command-role="secondary"
              onClick={onNewRequirement}
              className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground/80 underline-offset-2 hover:underline hover:text-muted-foreground"
            >
              也可以用顶栏「新建需求」打开表单{" "}
              <ArrowRight className="h-3 w-3" />
            </button>
          ) : null}
        </div>
      ) : null}

      {welcomeVariant === "yield" ? (
        <div
          data-testid="welcome-command"
          className="space-y-2 rounded border border-border/60 px-4 py-3 text-sm leading-relaxed"
        >
          <p className="flex items-center gap-2 font-medium">
            <Sparkles className="h-4 w-4 shrink-0 text-muted-foreground" />
            进行中：请看右侧对话或中间确认
          </p>
          <p className="text-xs opacity-80">
            欢迎页已让路，不再当指挥官。确认开改、三步台或回复都在当前主路径上。
          </p>
        </div>
      ) : null}
    </div>
  );
}
