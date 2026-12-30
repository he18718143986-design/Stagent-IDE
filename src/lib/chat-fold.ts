import type { ChatEvent } from "./chat-events";

export interface AgentMessage {
  id: string;
  role: "user" | "assistant" | "tool" | "system";
  text: string;
  tool?: {
    name: string;
    input: unknown;
    output?: string;
    is_error?: boolean;
  };
  turnId: string;
}

/**
 * 判断新到达的事件是否已在事件列表中（FE-011）。
 * - 非 delta 事件按 turn_id + kind + seq 去重；
 * - delta 事件按 turn_id + kind + seq + text + at 精确去重，既拦截重放，又不吞掉共享 seq 的不同分片。
 */
export function isDuplicateChatEvent(
  existing: readonly ChatEvent[],
  incoming: ChatEvent,
): boolean {
  for (let i = existing.length - 1; i >= 0; i -= 1) {
    const p = existing[i]!;
    if (
      p.seq === incoming.seq &&
      p.turn_id === incoming.turn_id &&
      p.kind === incoming.kind
    ) {
      if (incoming.kind !== "delta") return true;
      if (
        p.kind === "delta" &&
        p.text === incoming.text &&
        p.at === incoming.at
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * 把事件流折叠成可渲染的消息列表（纯函数，O(n) 时间复杂度，FE-025）。
 * 用 Map 索引工具卡片，避免在长会话中每次 tool_result 都线性扫描 messages。
 */
export function foldChatEvents(events: readonly ChatEvent[]): {
  messages: AgentMessage[];
  busy: boolean;
} {
  const messages: AgentMessage[] = [];
  const toolCards = new Map<string, AgentMessage>();
  let busy = false;
  for (const e of events) {
    switch (e.kind) {
      case "user":
        messages.push({
          id: `${e.turn_id}:${e.seq}:user`,
          role: "user",
          text: e.text,
          turnId: e.turn_id,
        });
        busy = true;
        break;
      case "delta": {
        const last = messages.at(-1);
        if (last && last.role === "assistant" && last.turnId === e.turn_id) {
          last.text += e.text;
        } else {
          messages.push({
            id: `${e.turn_id}:${e.seq}:assistant`,
            role: "assistant",
            text: e.text,
            turnId: e.turn_id,
          });
        }
        break;
      }
      case "tool_call": {
        const cardId = `tool-${e.turn_id}-${e.tool_id}`;
        const card: AgentMessage = {
          id: cardId,
          role: "tool",
          text: e.name,
          tool: { name: e.name, input: e.input },
          turnId: e.turn_id,
        };
        messages.push(card);
        toolCards.set(cardId, card);
        break;
      }
      case "tool_result": {
        const card = toolCards.get(`tool-${e.turn_id}-${e.tool_id}`);
        if (card?.tool) {
          card.tool.output = e.output;
          card.tool.is_error = e.is_error;
        }
        break;
      }
      case "queued":
        messages.push({
          id: `${e.turn_id}:${e.seq}:queued`,
          role: "system",
          text: `已排队：${e.text}`,
          turnId: e.turn_id,
        });
        break;
      case "interrupted":
        messages.push({
          id: `${e.turn_id}:${e.seq}:interrupted`,
          role: "system",
          text: "已停止",
          turnId: e.turn_id,
        });
        busy = false;
        break;
      case "error":
        messages.push({
          id: `${e.turn_id}:${e.seq}:error`,
          role: "system",
          text: `出错：${e.message}`,
          turnId: e.turn_id,
        });
        busy = false;
        break;
      case "turn_end":
        busy = false;
        break;
    }
  }
  return { messages, busy };
}
