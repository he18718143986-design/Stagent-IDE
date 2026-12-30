import { useEffect, useRef, useState } from "react";
import Editor, { type OnMount } from "@monaco-editor/react";
import { useWorktreeFile, type WorktreeFileIO } from "@/hooks/useWorktreeFile";
import { MarkdownPreview } from "@/components/editor/MarkdownPreview";
import {
  defaultMarkdownViewMode,
  isMarkdownPath,
  type MarkdownViewMode,
} from "@/lib/markdown-file";
import {
  DaemonApiError,
  fetchKnowledgeImpact,
  fetchTraceWhy,
  loadConnection,
  type KnowledgeImpactResult,
  type TraceWhyResult,
} from "@/lib/daemon-api";

export interface MonacoEditorPaneProps {
  path: string;
  io: WorktreeFileIO | null;
  reloadKey?: number;
}

const LANG: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  json: "json",
  md: "markdown",
  markdown: "markdown",
  mdx: "markdown",
  css: "css",
  html: "html",
  py: "python",
  yml: "yaml",
  yaml: "yaml",
};

type TraceCardState =
  | { status: "idle" }
  | { status: "loading"; line: number }
  | { status: "ok"; line: number; result: TraceWhyResult }
  | { status: "broken"; line: number; message: string; ring?: string };

/** monaco 编辑器实例类型，从 OnMount 的入参推导，避免直接依赖 monaco-editor 包类型。 */
type MonacoEditorInstance = Parameters<OnMount>[0];

type ImpactCardState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ok"; result: KnowledgeImpactResult }
  | { status: "error"; message: string };

/** TASK-C.3 中栏 Monaco；TASK-C.10j：.md 默认预览；TASK-L.13：右键溯源；TASK-L.18：右键影响分析 */
export function MonacoEditorPane({
  path,
  io,
  reloadKey = 0,
}: MonacoEditorPaneProps) {
  const f = useWorktreeFile(io, path, reloadKey);
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  const markdown = isMarkdownPath(path);
  const [viewMode, setViewMode] = useState<MarkdownViewMode>(() =>
    defaultMarkdownViewMode(path),
  );
  const [traceCard, setTraceCard] = useState<TraceCardState>({
    status: "idle",
  });
  const [impactCard, setImpactCard] = useState<ImpactCardState>({
    status: "idle",
  });

  // FE-002：保存最新 path 与 save 引用，避免未传 key 复用编辑器时 onMount 闭包读到旧值
  const pathRef = useRef(path);
  const saveRef = useRef(f.save);
  const writableRef = useRef(f.writable);
  const dirtyRef = useRef(f.dirty);
  pathRef.current = path;
  saveRef.current = f.save;
  writableRef.current = f.writable;
  dirtyRef.current = f.dirty;

  useEffect(() => {
    setViewMode(defaultMarkdownViewMode(path));
    setTraceCard({ status: "idle" });
    setImpactCard({ status: "idle" });
  }, [path]);

  // FE-024：容器级 Ctrl/Cmd+S 快捷键（覆盖 Monaco 之外的焦点场景）
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        if (!writableRef.current || !dirtyRef.current) return;
        event.preventDefault();
        void saveRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const showPreview = markdown && viewMode === "preview";

  const onMount: OnMount = (editor, monaco) => {
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      if (writableRef.current && dirtyRef.current) {
        void saveRef.current();
      }
    });
    editor.addAction({
      id: "stagent.trace.why",
      label: "这段为什么存在",
      contextMenuGroupId: "navigation",
      contextMenuOrder: 1.5,
      run: async (ed: MonacoEditorInstance) => {
        const position = ed.getPosition();
        if (!position) return;
        const line = position.lineNumber;
        const currentPath = pathRef.current;
        setTraceCard({ status: "loading", line });
        try {
          const conn = loadConnection();
          const result = await fetchTraceWhy(conn, currentPath, line);
          if (pathRef.current !== currentPath) return;
          setTraceCard({ status: "ok", line, result });
        } catch (err) {
          if (pathRef.current !== currentPath) return;
          const message =
            err instanceof DaemonApiError
              ? err.message
              : err instanceof Error
                ? err.message
                : String(err);
          const ring =
            err instanceof DaemonApiError &&
            err.body &&
            typeof err.body === "object" &&
            typeof (err.body as { ring?: unknown }).ring === "string"
              ? (err.body as { ring: string }).ring
              : undefined;
          setTraceCard({
            status: "broken",
            line,
            message,
            ...(ring !== undefined ? { ring } : {}),
          });
        }
      },
    });
    editor.addAction({
      id: "stagent.knowledge.impact",
      label: "改这里会影响什么",
      contextMenuGroupId: "navigation",
      contextMenuOrder: 1.6,
      run: async () => {
        const currentPath = pathRef.current;
        setImpactCard({ status: "loading" });
        try {
          const conn = loadConnection();
          const result = await fetchKnowledgeImpact(conn, currentPath);
          if (pathRef.current !== currentPath) return;
          setImpactCard({ status: "ok", result });
        } catch (err) {
          if (pathRef.current !== currentPath) return;
          const message =
            err instanceof DaemonApiError
              ? err.message
              : err instanceof Error
                ? err.message
                : String(err);
          setImpactCard({ status: "error", message });
        }
      },
    });
  };

  return (
    <div
      data-testid="monaco-pane"
      data-markdown={markdown ? "true" : "false"}
      data-view-mode={markdown ? viewMode : "source"}
      className="flex h-full min-h-[360px] flex-col bg-background text-foreground"
    >
      <div className="flex items-center gap-2 border-b border-border bg-card/60 px-2.5 py-1.5 text-xs">
        <span className="truncate font-mono text-foreground" title={path}>
          {path}
        </span>
        <span
          data-testid="file-access"
          data-writable={f.writable ? "true" : "false"}
          className={
            f.writable
              ? "shrink-0 text-[11px] text-emerald-700 dark:text-emerald-400"
              : "shrink-0 text-[11px] text-muted-foreground"
          }
        >
          {f.writable ? "可写" : "只读"}
        </span>
        {f.dirty ? (
          <span className="shrink-0 text-[11px] text-amber-700 dark:text-amber-400">
            ● 未保存
          </span>
        ) : null}
        {markdown ? (
          <div
            data-testid="markdown-view-toggle"
            className="ml-2 inline-flex shrink-0 overflow-hidden rounded border border-border"
            role="group"
            aria-label="Markdown 阅读模式"
          >
            <button
              type="button"
              data-testid="markdown-view-preview"
              aria-pressed={viewMode === "preview"}
              className={
                viewMode === "preview"
                  ? "whitespace-nowrap bg-primary px-2 py-0.5 text-primary-foreground"
                  : "whitespace-nowrap bg-background px-2 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              }
              onClick={() => setViewMode("preview")}
            >
              预览
            </button>
            <button
              type="button"
              data-testid="markdown-view-source"
              aria-pressed={viewMode === "source"}
              className={
                viewMode === "source"
                  ? "whitespace-nowrap bg-primary px-2 py-0.5 text-primary-foreground"
                  : "whitespace-nowrap bg-background px-2 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              }
              onClick={() => setViewMode("source")}
            >
              源码
            </button>
          </div>
        ) : null}
        <button
          type="button"
          title="保存当前文件 (Ctrl/Cmd + S)"
          className="ml-auto shrink-0 whitespace-nowrap rounded border border-border px-2.5 py-0.5 text-foreground hover:bg-accent disabled:opacity-40"
          disabled={!f.writable || !f.dirty || showPreview}
          onClick={() => void f.save()}
        >
          保存
        </button>
      </div>

      {f.externalUpdateAvailable ? (
        <div
          data-testid="external-update-banner"
          role="alert"
          className="flex flex-wrap items-center gap-2 border-b border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-900 dark:text-amber-200"
        >
          <span>磁盘上的文件已被外部更新，已为你保留当前未保存的编辑。</span>
          <div className="ml-auto flex items-center gap-1.5">
            <button
              type="button"
              data-testid="external-update-accept"
              onClick={f.acceptExternalUpdate}
              className="rounded border border-amber-500/50 px-2 py-0.5 hover:bg-amber-500/20"
            >
              载入最新内容
            </button>
            <button
              type="button"
              data-testid="external-update-dismiss"
              onClick={f.dismissExternalUpdate}
              className="rounded border border-border px-2 py-0.5 text-foreground hover:bg-accent"
            >
              保留我的编辑
            </button>
          </div>
        </div>
      ) : null}

      {f.error ? (
        <div
          role="alert"
          className="border-b border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
        >
          {f.error}
        </div>
      ) : null}

      {traceCard.status !== "idle" ? (
        <div
          data-testid="trace-why-card"
          role="dialog"
          aria-label="这段为什么存在"
          className="border-b border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-foreground"
        >
          <div className="mb-1 flex items-center justify-between gap-2">
            <strong>这段为什么存在 · 第 {traceCard.line} 行</strong>
            <button
              type="button"
              className="rounded border border-border px-1.5 py-0.5 hover:bg-accent"
              onClick={() => setTraceCard({ status: "idle" })}
            >
              关闭
            </button>
          </div>
          {traceCard.status === "loading" ? (
            <p className="text-muted-foreground">
              正在沿着提交 → 合同 → 方案 → 原话查找…
            </p>
          ) : null}
          {traceCard.status === "broken" ? (
            <p className="text-destructive">
              链断了
              {traceCard.ring ? `（断在「${traceCard.ring}」）` : ""}：
              {traceCard.message}
            </p>
          ) : null}
          {traceCard.status === "ok" ? (
            <div className="space-y-2">
              <p className="text-muted-foreground">
                合同{" "}
                <code className="text-foreground">
                  {traceCard.result.contract_id}
                </code>{" "}
                · 提交{" "}
                <code className="text-foreground">
                  {traceCard.result.commit.slice(0, 12)}
                </code>
                {traceCard.result.scheme_items_trailer_truncated
                  ? " · 方案条目清单在 changelog（Trailer 已截断）"
                  : null}
              </p>
              {traceCard.result.scheme_items.map((item) => (
                <div
                  key={item.id}
                  className="rounded border border-border bg-card p-2 text-card-foreground"
                >
                  <div className="font-medium">
                    {item.id}：{item.text}
                  </div>
                  <ul className="mt-1 list-disc pl-4 text-muted-foreground">
                    {item.quotes.map((q) => (
                      <li key={`${item.id}:${q.qid}`}>
                        用户原话（{q.qid}）：「{q.text}」
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* FE-001：impactCard 独立于 traceCard 渲染，不再被错误嵌套 */}
      {impactCard.status !== "idle" ? (
        <div
          data-testid="knowledge-impact-card"
          role="dialog"
          aria-label="改这里会影响什么"
          className="border-b border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-foreground"
        >
          <div className="mb-1 flex items-center justify-between gap-2">
            <strong>改这里会影响什么 · {path}</strong>
            <button
              type="button"
              className="rounded border border-border px-1.5 py-0.5 hover:bg-accent"
              onClick={() => setImpactCard({ status: "idle" })}
            >
              关闭
            </button>
          </div>
          {impactCard.status === "loading" ? (
            <p className="text-muted-foreground">
              正在按 modules.yaml 计算影响闭包…
            </p>
          ) : null}
          {impactCard.status === "error" ? (
            <p className="text-destructive">{impactCard.message}</p>
          ) : null}
          {impactCard.status === "ok" ? (
            <div className="space-y-1">
              {impactCard.result.empty_reason === "no_modules" ? (
                <p className="text-muted-foreground">
                  还没有系统模块地图（缺少 modules.yaml）。
                </p>
              ) : null}
              {impactCard.result.empty_reason === "no_owner" ? (
                <p className="text-muted-foreground">
                  当前文件未被任何模块的 paths 覆盖。
                </p>
              ) : null}
              {impactCard.result.empty_reason === "ok" ? (
                <>
                  <p>
                    归属：
                    {impactCard.result.owners
                      .map((o) => `${o.name}（${o.id}）`)
                      .join("、")}
                  </p>
                  {impactCard.result.affected.length === 0 ? (
                    <p className="text-muted-foreground">
                      没有其它模块会受影响。
                    </p>
                  ) : (
                    <ul className="list-disc pl-4">
                      {impactCard.result.affected.map((a) => (
                        <li key={a.id}>
                          {a.name}（{a.id}）· 经由 {a.via.join("+")}
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      <div
        className={`relative min-h-[300px] flex-1 ${f.writable && !showPreview ? "bg-background" : "bg-muted/20"}`}
      >
        {f.loading ? (
          <div
            data-testid="monaco-loading"
            className="flex h-full items-center justify-center text-xs text-muted-foreground"
          >
            正在读取文件内容…
          </div>
        ) : null}
        {!f.loading && showPreview ? (
          <MarkdownPreview content={f.content} path={path} />
        ) : null}
        {!f.loading && !showPreview ? (
          <div data-testid="monaco-host" className="absolute inset-0">
            <Editor
              height="100%"
              theme="vs-dark"
              path={path}
              language={LANG[ext] ?? "plaintext"}
              value={f.content}
              onChange={(v) => f.setContent(v ?? "")}
              onMount={onMount}
              options={{
                readOnly: !f.writable,
                minimap: { enabled: false },
                fontSize: 12,
              }}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
