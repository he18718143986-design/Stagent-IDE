import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ChatAdapterInfo,
  ChatEvent,
  ChatSessionDetail,
  ChatSessionSummary,
} from "@/lib/chat-events";
import {
  foldChatEvents,
  isDuplicateChatEvent,
  type AgentMessage,
} from "@/lib/chat-fold";

export { foldChatEvents, type AgentMessage };

/** 会话传输层：生产用 daemon-api + WS，测试注入假实现 */
export interface AgentSessionTransport {
  listAdapters(): Promise<ChatAdapterInfo[]>;
  listSessions(): Promise<ChatSessionSummary[]>;
  createSession(adapterId: string): Promise<ChatSessionSummary>;
  getSession(id: string): Promise<ChatSessionDetail>;
  send(id: string, text: string): Promise<"started" | "queued">;
  interrupt(id: string): Promise<boolean>;
  /** 订阅 CHAT_EVENT；返回取消订阅 */
  subscribe(listener: (event: ChatEvent) => void): () => void;
}

const SELECTED_KEY = "stagent.chat.session";

export interface UseAgentSession {
  adapters: ChatAdapterInfo[];
  sessions: ChatSessionSummary[];
  sessionId: string | null;
  events: ChatEvent[];
  messages: AgentMessage[];
  busy: boolean;
  error: string | null;
  /** 首个 token 可见耗时（ms），最近一轮 */
  firstTokenMs: number | null;
  selectSession(id: string): Promise<void>;
  newSession(adapterId: string): Promise<void>;
  send(text: string): Promise<boolean>;
  stop(): Promise<void>;
  refresh(): Promise<void>;
}

export function useAgentSession(
  transport: AgentSessionTransport | null,
): UseAgentSession {
  const [adapters, setAdapters] = useState<ChatAdapterInfo[]>([]);
  const [sessions, setSessions] = useState<ChatSessionSummary[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [events, setEvents] = useState<ChatEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [firstTokenMs, setFirstTokenMs] = useState<number | null>(null);
  const sentAt = useRef<number | null>(null);
  const idRef = useRef<string | null>(null);
  const sessionReqSeqRef = useRef(0);
  idRef.current = sessionId;

  const guard = useCallback(
    async (fn: () => Promise<void>): Promise<boolean> => {
      setError(null);
      try {
        await fn();
        return true;
      } catch (err) {
        setError((err as Error).message);
        return false;
      }
    },
    [],
  );

  const selectSession = useCallback(
    async (id: string) => {
      const seq = ++sessionReqSeqRef.current;
      await guard(async () => {
        if (!transport) return;
        const detail = await transport.getSession(id);
        // FE-011：若期间已发起新的会话切换/新建请求，丢弃过期响应
        if (sessionReqSeqRef.current !== seq) return;
        setSessionId(id);
        idRef.current = id;
        setEvents(detail.events);
        try {
          window.localStorage.setItem(SELECTED_KEY, id);
        } catch {
          // 无痕模式等
        }
      });
    },
    [transport, guard],
  );

  const refresh = useCallback(async () => {
    await guard(async () => {
      if (!transport) return;
      const [a, s] = await Promise.all([
        transport.listAdapters(),
        transport.listSessions(),
      ]);
      setAdapters(a);
      setSessions(s);
      if (!idRef.current) {
        let saved: string | null = null;
        try {
          saved = window.localStorage.getItem(SELECTED_KEY);
        } catch {
          saved = null;
        }
        const pick = s.find((x) => x.id === saved) ?? s[0];
        if (pick) await selectSession(pick.id);
      }
    });
  }, [transport, guard, selectSession]);

  useEffect(() => {
    if (!transport) return;
    void refresh();
    return transport.subscribe((event) => {
      if (event.session_id !== idRef.current) return;
      if (event.kind === "delta" && sentAt.current !== null) {
        setFirstTokenMs(Date.now() - sentAt.current);
        sentAt.current = null;
      }
      // 本轮结束后刷新会话列表（标题、原生会话 ID）
      if (event.kind === "turn_end" || event.kind === "interrupted") {
        void transport.listSessions().then(setSessions, () => {});
      }
      setEvents((prev) =>
        isDuplicateChatEvent(prev, event) ? prev : [...prev, event],
      );
    });
  }, [transport, refresh]);

  const newSession = useCallback(
    async (adapterId: string) => {
      const seq = ++sessionReqSeqRef.current;
      await guard(async () => {
        if (!transport) return;
        const s = await transport.createSession(adapterId);
        if (sessionReqSeqRef.current !== seq) return;
        setSessions((prev) => [s, ...prev]);
        setSessionId(s.id);
        idRef.current = s.id;
        setEvents([]);
        try {
          window.localStorage.setItem(SELECTED_KEY, s.id);
        } catch {
          // ignore
        }
      });
    },
    [transport, guard],
  );

  const send = useCallback(
    (text: string): Promise<boolean> =>
      guard(async () => {
        if (!transport || !idRef.current || !text.trim()) {
          throw new Error("当前会话未就绪，消息尚未发送");
        }
        sentAt.current = Date.now();
        await transport.send(idRef.current, text);
      }),
    [transport, guard],
  );

  const stop = useCallback(async () => {
    await guard(async () => {
      if (!transport || !idRef.current) return;
      await transport.interrupt(idRef.current);
    });
  }, [transport, guard]);

  const { messages, busy } = useMemo(() => foldChatEvents(events), [events]);
  return {
    adapters,
    sessions,
    sessionId,
    events,
    messages,
    busy,
    error,
    firstTokenMs,
    selectSession,
    newSession,
    send,
    stop,
    refresh,
  };
}
