import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  useAgentSession,
  type AgentSessionTransport,
  type UseAgentSession,
} from "@/hooks/use-agent-session";
import {
  hasRealAssistantAvailable,
  pickPreferredAdapterId,
} from "@/lib/pick-chat-adapter";
import {
  resolveAssistantMode,
  type AssistantModeSurface,
} from "@/lib/assistant-mode";
import { ClarificationChoiceCard } from "@/components/supervisor/ClarificationChoiceCard";
import type { ClarificationQuestion } from "@/lib/journey/clarification";
import { traceCtaClick, traceCtaDisabled } from "@/lib/ui-trace";

export interface JourneyChatCard {
  id: string;
  /** DISPUTE / FAST_PATH / MAJOR_DRAFT / SYSTEM */
  kind: string;
  text: string;
}

export interface AgentChatPaneProps {
  transport: AgentSessionTransport | null;
  /**
   * C.10l：父级注入的共享会话（与设置「高级」同实例）。
   * 未传时组件自管（UI 单测仍可只传 transport）。
   */
  session?: UseAgentSession | undefined;
  /**
   * TASK-S.6：发送前分流。返回 `handled` 则不再发给 Worker；
   * 返回 `passthrough`（或未提供）则走原会话。
   */
  onBeforeSend?:
    ((text: string) => Promise<"handled" | "passthrough">) | undefined;
  /** 旅程系统卡（质疑白话摘要 / Fast Path 说明 / 草案就绪） */
  journeyCards?: JourneyChatCard[] | undefined;
  journeyBusy?: boolean | undefined;
  /**
   * TASK-C.11a：白话推荐选择题（右栏可点选；算对话内容，不破坏 C.10k 主视线）。
   */
  clarificationQuestions?: ClarificationQuestion[] | undefined;
  clarificationRoundIndex?: number | undefined;
  clarificationSelections?: Record<string, string> | undefined;
  clarificationDisabled?: boolean | undefined;
  onClarificationSelect?:
    ((questionId: string, optionId: string) => void) | undefined;
  /**
   * TASK-C.8a：打开设置里的「模型钥匙」向导（由布局切到设置 Tab）。
   * 未配 Key 时右栏给一键入口，不甩工程师后台话术。
   */
  onConfigureKey?: (() => void) | undefined;
  /** 模型钥匙是否已就绪（用于向导状态文案） */
  keyConfigured?: boolean | undefined;
  /**
   * TASK-C.9a：指挥面相位。用于给唯一主 CTA 打 data-primary-cta。
   * 不传则按本地状态推断（无 transport / 缺钥匙 / 空闲）。
   */
  commandPhase?: "no_key" | "idle" | "in_progress" | undefined;
  /** 与指挥面一致的主 CTA test id */
  primaryCtaTestId?: string | undefined;
  /** J.7：交接瞬态锁定右侧输入；COMMIT 成功后由调用方解锁（D9）。 */
  locked?: boolean | undefined;
  /** 锁定原因（白话） */
  lockedReason?: string | undefined;
  /**
   * TASK-C.9b：模式变化时通知父级（中栏提示与右栏一致）。
   * 不含设置深链回跳（归 C.9d）。
   */
  onAssistantModeChange?: ((surface: AssistantModeSurface) => void) | undefined;
}

/**
 * TASK-C.6 右栏 Coding Agent 会话；TASK-C.10k：老板主视线只留双方对话，
 * 去掉适配器/历史会话/会话元信息/工具 JSON 等工程师噪声。
 */
export function AgentChatPane({
  transport,
  session: injectedSession,
  onBeforeSend,
  journeyCards,
  journeyBusy,
  clarificationQuestions,
  clarificationRoundIndex = 0,
  clarificationSelections,
  clarificationDisabled,
  onClarificationSelect,
  onConfigureKey,
  keyConfigured,
  commandPhase,
  primaryCtaTestId,
  locked,
  lockedReason,
  onAssistantModeChange,
}: AgentChatPaneProps) {
  // C.10l：有注入则复用父级实例；否则自管（测试路径）
  const owned = useAgentSession(injectedSession ? null : transport);
  const chat = injectedSession ?? owned;
  const [draft, setDraft] = useState("");
  const [routing, setRouting] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [lastFailedText, setLastFailedText] = useState<string | null>(null);
  const ensuringSessionRef = useRef(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const [sessionReady, setSessionReady] = useState(false);
  const current = chat.sessions.find((s) => s.id === chat.sessionId);
  const currentAdapterAvailable = chat.adapters.some(
    (a) => a.id === current?.adapter_id && a.available,
  );
  const adapterChoice = pickPreferredAdapterId(
    chat.adapters,
    currentAdapterAvailable ? (current?.adapter_id ?? null) : null,
  );
  const realReady = hasRealAssistantAvailable(chat.adapters);
  const assistant = resolveAssistantMode({
    keyReady: keyConfigured === true,
    hasRealAssistant: realReady,
    activeAdapterId: current?.adapter_id ?? null,
  });
  useEffect(() => {
    onAssistantModeChange?.(assistant);
    // 只在模式/文案变化时同步中栏；assistant 对象每渲新建，故按字段订阅
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 见上
  }, [
    assistant.mode,
    assistant.middleHint,
    assistant.canSendAsWork,
    onAssistantModeChange,
  ]);

  // C.10k：无工程师「新会话」按钮时，自动用首选助手开会话，老板只说话。
  const newSession = chat.newSession;
  useEffect(() => {
    if (chat.sessionId) {
      setSessionReady(true);
      return;
    }
    setSessionReady(false);
    if (!transport) return;
    if (!adapterChoice) return;
    if (assistant.mode === "wizard") return;
    if (ensuringSessionRef.current) return;
    ensuringSessionRef.current = true;
    void newSession(adapterChoice).finally(() => {
      ensuringSessionRef.current = false;
    });
  }, [transport, chat.sessionId, adapterChoice, assistant.mode, newSession]);

  // FE-024：仅当用户已在底部附近时自动滚动，避免打断历史阅读
  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!container) return;
    const distanceToBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight;
    if (distanceToBottom < 120) {
      messagesEndRef.current?.scrollIntoView({
        behavior: "auto",
        block: "end",
      });
    }
  }, [
    chat.messages.length,
    journeyCards?.length,
    clarificationQuestions?.length,
  ]);

  if (!transport) {
    return (
      <div
        data-testid="agent-chat"
        role="status"
        className="m-3 rounded border border-amber-500/60 bg-amber-500/10 p-3 text-sm leading-relaxed"
      >
        <p className="font-semibold">还没连上工作台，暂时不能和助手对话。</p>
        <p className="mt-2">
          为防止本机其他网页窃取会话凭据，已停用无钥匙一键重开。请在本机终端重新打开：
        </p>
        <code
          data-testid="chat-reopen-command"
          data-primary-cta="true"
          className="mt-2 block overflow-x-auto whitespace-nowrap rounded bg-muted px-2 py-1 font-mono text-[11px]"
        >
          npx tsx bin/stagent.ts open &lt;项目路径&gt;
        </code>
        <p className="mt-3 text-xs opacity-70">
          也可以前往左下角 ⚙️ 设置，手动粘贴访问钥匙后连接。
        </p>
      </div>
    );
  }

  const dispatchText = async (text: string) => {
    setSendError(null);
    setRouting(true);
    try {
      if (onBeforeSend) {
        const decision = await onBeforeSend(text);
        if (decision === "handled") {
          setDraft("");
          setLastFailedText(null);
          return;
        }
      }
      const ok = await chat.send(text);
      if (ok) {
        setDraft("");
        setLastFailedText(null);
      } else {
        setLastFailedText(text);
        setSendError("发送失败，草稿已保留，请重试。");
      }
    } catch (err) {
      setLastFailedText(text);
      setSendError((err as Error).message || "发送失败，草稿已保留，请重试。");
    } finally {
      setRouting(false);
    }
  };

  const submit = () => {
    if (locked === true) {
      traceCtaDisabled("journey-send", "scheme_confirmation_locked");
      return;
    }
    // C.9b：向导态不得假装流式干活——点发送只导向配置
    if (assistant.mode === "wizard") {
      onConfigureKey?.();
      return;
    }
    const text = draft.trim();
    if (!text) return;
    if (routing || journeyBusy) {
      traceCtaDisabled(
        "journey-send",
        journeyBusy ? "journey_busy" : "routing",
      );
      return;
    }
    if (!assistant.canSendAsWork) {
      traceCtaDisabled("journey-send", "assistant_cannot_send");
      return;
    }
    traceCtaClick("chat-submit");
    // FE-012：不再乐观清空草稿；仅在确认发送/分流成功后才清空
    void dispatchText(text);
  };

  const sendDisabled =
    locked === true ||
    routing ||
    journeyBusy === true ||
    (!sessionReady && !chat.sessionId) ||
    !assistant.canSendAsWork ||
    (!onBeforeSend && !chat.sessionId);

  const showJourneyActive =
    commandPhase === "in_progress" ||
    primaryCtaTestId === "journey-active" ||
    journeyBusy === true;

  const dialogueMessages = chat.messages;

  return (
    <div
      data-testid="agent-chat"
      data-command-phase={commandPhase ?? (transport ? "idle" : "no_key")}
      data-assistant-mode={assistant.mode}
      className="flex h-full flex-col gap-2 p-2 text-xs text-foreground"
    >
      {locked === true ? (
        <div
          data-testid="agent-chat-locked"
          className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-900 dark:text-emerald-200"
        >
          {lockedReason ?? "方案已进入确认/施工，右栏本轮已锁定。"}
        </div>
      ) : null}
      {showJourneyActive ? (
        <div
          data-testid="journey-active"
          data-primary-cta={
            primaryCtaTestId === "journey-active" ? "true" : undefined
          }
          className="rounded border border-sky-500/40 bg-sky-500/10 px-2.5 py-1.5 text-[11px] font-medium text-sky-900 dark:text-sky-200"
        >
          进行中：请看对话、中间确认或工作台
        </div>
      ) : null}
      {/* C.10k：主 CTA 锚点保留（指挥面），视觉不再占一整条说明书 */}
      <span
        data-testid="journey-entry-hint"
        data-primary-cta={
          primaryCtaTestId === "journey-entry-hint" ||
          (commandPhase === "idle" && !primaryCtaTestId)
            ? "true"
            : undefined
        }
        data-command-role={
          commandPhase === "idle" || !commandPhase ? "primary" : "secondary"
        }
        className="sr-only"
      >
        在下方输入框说出你的需求
      </span>
      {assistant.mode === "wizard" && (
        <div
          data-testid="key-need-wizard"
          data-assistant-mode="wizard"
          className="rounded border border-sky-500/40 bg-sky-500/10 px-2.5 py-2 text-[11px] leading-relaxed"
        >
          <p className="font-semibold text-sky-900 dark:text-sky-200">
            {keyConfigured
              ? "钥匙已就绪：直接在下方说话即可。"
              : "还差一步：配好模型钥匙，助手就能开始工作。"}
          </p>
          {!keyConfigured && (
            <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-sky-900/90 dark:text-sky-200/90">
              <li>点下方按钮打开设置里的「模型钥匙」</li>
              <li>粘贴钥匙并保存（不会显示在聊天里）</li>
              <li>回到这里，在下方直接说话</li>
            </ol>
          )}
          {onConfigureKey && (
            <button
              type="button"
              data-testid="open-key-settings"
              data-primary-cta={
                primaryCtaTestId === "open-key-settings" ||
                (commandPhase === "no_key" &&
                  primaryCtaTestId !== "chat-reopen-command")
                  ? "true"
                  : undefined
              }
              className="mt-1.5 rounded border border-sky-500/50 bg-background px-2.5 py-1 text-sky-900 hover:bg-sky-500/10 dark:text-sky-200"
              onClick={onConfigureKey}
            >
              {keyConfigured ? "打开设置核对钥匙" : "去配置模型钥匙"}
            </button>
          )}
        </div>
      )}
      {assistant.mode === "practice" ? (
        <div
          data-testid="assistant-practice-banner"
          data-assistant-mode="practice"
          className="rounded border border-border/70 bg-muted/40 px-2 py-1 text-[11px] leading-relaxed text-muted-foreground"
        >
          当前是练习沙箱（不可当真）。
          {realReady ? (
            <> 真助手已就绪，新开的对话会自动用真助手。</>
          ) : onConfigureKey ? (
            <>
              {" "}
              要真干活请先
              <button
                type="button"
                data-testid="practice-to-configure"
                className="mx-1 underline"
                onClick={onConfigureKey}
              >
                配置模型钥匙
              </button>
              。
            </>
          ) : (
            " 要真干活请先配置模型钥匙。"
          )}
        </div>
      ) : null}
      <div
        ref={messagesContainerRef}
        data-testid="chat-messages"
        className="min-h-0 flex-1 space-y-2 overflow-auto pr-0.5"
      >
        {dialogueMessages.length === 0 && (journeyCards?.length ?? 0) === 0 ? (
          <p className="px-2 py-6 text-center text-[11px] text-muted-foreground">
            在这里描述需求、提出修改或核查方案。
          </p>
        ) : null}
        {dialogueMessages.map((m) =>
          m.role === "tool" && m.tool ? (
            <details
              key={m.id}
              data-role="tool"
              className="rounded border border-border bg-muted/30 px-2 py-1 text-[11px]"
            >
              <summary className="cursor-pointer select-none font-mono text-muted-foreground">
                工具 · {m.tool.name}
                {m.tool.output !== undefined
                  ? m.tool.is_error
                    ? " · 失败"
                    : " · 完成"
                  : " · 执行中…"}
              </summary>
              {m.tool.output !== undefined ? (
                <pre
                  className={`mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-words rounded bg-background/70 p-1.5 font-mono text-[10px] ${
                    m.tool.is_error
                      ? "text-destructive"
                      : "text-muted-foreground"
                  }`}
                >
                  {m.tool.output}
                </pre>
              ) : null}
            </details>
          ) : m.role === "assistant" ? (
            <div
              key={m.id}
              data-role="assistant"
              className="prose-sm max-w-none break-words px-1 leading-relaxed text-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[11px] [&_ol]:list-decimal [&_ol]:pl-4 [&_pre]:my-1.5 [&_pre]:overflow-auto [&_pre]:rounded [&_pre]:border [&_pre]:border-border [&_pre]:bg-muted/60 [&_pre]:p-2 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_ul]:list-disc [&_ul]:pl-4"
            >
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {m.text}
              </ReactMarkdown>
            </div>
          ) : (
            <div
              key={m.id}
              data-role={m.role}
              className={
                m.role === "user"
                  ? "ml-6 whitespace-pre-wrap break-words rounded bg-primary/15 p-2 text-foreground"
                  : "text-center text-[10px] text-muted-foreground"
              }
            >
              {m.text}
            </div>
          ),
        )}
        {(journeyCards ?? []).map((card) => (
          <div
            key={card.id}
            data-testid="journey-card"
            data-journey-kind={card.kind}
            className="rounded border border-sky-500/40 bg-sky-500/10 p-2 text-[11px] leading-relaxed"
          >
            <div className="mb-1 text-[10px] font-semibold tracking-wide text-sky-900 dark:text-sky-200">
              {card.kind === "DISPUTE"
                ? "质疑自查"
                : card.kind === "FAST_PATH"
                  ? "小事快通道"
                  : card.kind === "MAJOR_DRAFT"
                    ? "需求草案"
                    : "系统"}
            </div>
            <div className="whitespace-pre-wrap text-foreground">
              {card.text}
            </div>
          </div>
        ))}
        {(clarificationQuestions ?? []).map((q) => (
          <ClarificationChoiceCard
            key={q.id}
            question={q}
            roundIndex={clarificationRoundIndex}
            selectedOptionId={clarificationSelections?.[q.id] ?? null}
            disabled={clarificationDisabled === true}
            onSelect={(questionId, optionId) =>
              onClarificationSelect?.(questionId, optionId)
            }
          />
        ))}
        <div ref={messagesEndRef} />
      </div>
      {(sendError || chat.error) && (
        <div
          role="alert"
          data-testid="chat-error"
          className="flex items-center justify-between gap-2 rounded border border-destructive/40 bg-destructive/10 px-2 py-1 text-[11px] text-destructive"
        >
          <span className="min-w-0 break-words">{sendError ?? chat.error}</span>
          {lastFailedText ? (
            <button
              type="button"
              data-testid="chat-retry"
              disabled={routing}
              onClick={() => void dispatchText(lastFailedText)}
              className="shrink-0 rounded border border-destructive/40 px-2 py-0.5 hover:bg-destructive/15 disabled:opacity-40"
            >
              重试
            </button>
          ) : null}
        </div>
      )}
      <div className="flex gap-1">
        <textarea
          aria-label="给 Agent 的消息"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder={
            locked === true
              ? (lockedReason ?? "正在交接，几秒后可以继续聊")
              : assistant.mode === "wizard"
                ? "先配置模型钥匙，再回来说话（不会假装发送）"
                : assistant.mode === "practice"
                  ? "练习沙箱：可试界面，不会改项目"
                  : routing || journeyBusy
                    ? "正在分流处理…"
                    : chat.busy
                      ? "助手正在回答，可继续输入排队"
                      : "说出你的需求：质疑、新功能或小改…"
          }
          disabled={sendDisabled}
          className="min-h-[48px] flex-1 rounded border p-1"
        />
        <div className="flex flex-col gap-1">
          <button
            type="button"
            data-testid="chat-send"
            data-assistant-mode={assistant.mode}
            data-can-send={assistant.canSendAsWork ? "true" : "false"}
            onClick={submit}
            disabled={sendDisabled}
            title={
              assistant.mode === "wizard"
                ? "还差钥匙：请点上方「去配置模型钥匙」"
                : assistant.mode === "practice"
                  ? "练习发送（不会改项目）"
                  : undefined
            }
            className="rounded border px-2"
          >
            {assistant.mode === "practice" ? "练习发送" : "发送"}
          </button>
          <button
            type="button"
            onClick={() => void chat.stop()}
            disabled={!chat.busy}
            className="rounded border border-destructive/50 px-2 text-destructive disabled:opacity-40"
          >
            停止
          </button>
        </div>
      </div>
    </div>
  );
}
