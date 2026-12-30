import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { resolveExternalFileReload } from "./worktree-reload";
import {
  isSafeLaunchUrl,
  parseSafeHttpUrl,
  sanitizeHttpUrl,
  sanitizeImageUrl,
} from "./url-safety";
import { createTimeoutSignal, safeParseJsonText } from "./http-request";
import { foldChatEvents, isDuplicateChatEvent } from "./chat-fold";
import type { ChatEvent } from "./chat-events";

describe("worktree-reload (FE-005)", () => {
  it("replaces buffer when clean and remote content differs", () => {
    assert.deepEqual(
      resolveExternalFileReload({
        isSameFile: true,
        isDirty: false,
        incomingContent: "new",
        currentContent: "old",
        currentSaved: "old",
      }),
      { action: "replace" },
    );
  });

  it("defers external update when buffer is dirty and incoming differs from both saved and current", () => {
    assert.deepEqual(
      resolveExternalFileReload({
        isSameFile: true,
        isDirty: true,
        incomingContent: "agent edit",
        currentContent: "user edit",
        currentSaved: "base",
      }),
      { action: "defer_conflict" },
    );
  });

  it("noops when same file incoming content matches saved snapshot", () => {
    assert.deepEqual(
      resolveExternalFileReload({
        isSameFile: true,
        isDirty: true,
        incomingContent: "same",
        currentContent: "user edit",
        currentSaved: "same",
      }),
      { action: "noop" },
    );
  });

  it("replaces when incoming matches dirty buffer or when switching files", () => {
    assert.deepEqual(
      resolveExternalFileReload({
        isSameFile: true,
        isDirty: true,
        incomingContent: "user edit",
        currentContent: "user edit",
        currentSaved: "base",
      }),
      { action: "replace" },
    );
    assert.deepEqual(
      resolveExternalFileReload({
        isSameFile: false,
        isDirty: true,
        incomingContent: "b",
        currentContent: "a",
        currentSaved: "base",
      }),
      { action: "replace" },
    );
  });
});

describe("url-safety (FE-007 / FE-013)", () => {
  it("allows http and https URLs", () => {
    assert.equal(
      sanitizeHttpUrl("https://example.com/a?b=1"),
      "https://example.com/a?b=1",
    );
    assert.equal(
      sanitizeHttpUrl("http://localhost:3000/test"),
      "http://localhost:3000/test",
    );
    assert.ok(parseSafeHttpUrl("https://example.com"));
  });

  it("blocks javascript, data, vbscript, and malformed URLs", () => {
    assert.equal(sanitizeHttpUrl("javascript:alert(1)"), null);
    assert.equal(sanitizeHttpUrl("JAVASCRIPT:alert(1)"), null);
    assert.equal(
      sanitizeHttpUrl("data:text/html,<script>alert(1)</script>"),
      null,
    );
    assert.equal(sanitizeHttpUrl("vbscript:msgbox(1)"), null);
    assert.equal(sanitizeHttpUrl("not a url"), null);
    assert.equal(sanitizeHttpUrl(""), null);
  });

  it("sanitizes image URLs and excludes SVG data URLs", () => {
    assert.equal(
      sanitizeImageUrl("https://example.com/a.png"),
      "https://example.com/a.png",
    );
    assert.equal(
      sanitizeImageUrl("/screenshots/one.png"),
      "/screenshots/one.png",
    );
    assert.equal(sanitizeImageUrl("//evil.example/a.png"), null);
    assert.equal(
      sanitizeImageUrl("data:image/png;base64,AAAA"),
      "data:image/png;base64,AAAA",
    );
    assert.equal(sanitizeImageUrl("data:image/svg+xml,<svg/>"), null);
    assert.equal(sanitizeImageUrl("javascript:alert(1)"), null);
  });

  it("validates launch URLs against origin or loopback", () => {
    assert.equal(
      isSafeLaunchUrl(
        "https://app.example.com/open",
        "https://app.example.com",
      ),
      true,
    );
    assert.equal(
      isSafeLaunchUrl("http://127.0.0.1:4173/open", "https://app.example.com"),
      true,
    );
    assert.equal(
      isSafeLaunchUrl(
        "https://evil.example.com/steal",
        "https://app.example.com",
      ),
      false,
    );
    assert.equal(
      isSafeLaunchUrl("javascript:alert(1)", "https://app.example.com"),
      false,
    );
  });
});

describe("http-request (FE-010)", () => {
  it("parses valid JSON, treats empty text as {}, and flags invalid HTML responses", () => {
    const ok = safeParseJsonText('{"ok":true}');
    assert.equal(ok.ok, true);
    if (ok.ok) assert.deepEqual(ok.value, { ok: true });

    const empty = safeParseJsonText("");
    assert.equal(empty.ok, true);
    if (empty.ok) assert.deepEqual(empty.value, {});

    const html = safeParseJsonText("<!doctype html><html></html>");
    assert.equal(html.ok, false);
    if (!html.ok) assert.ok(html.snippet.includes("doctype"));
  });

  it("propagates caller abort and timeout abort cleanly", async () => {
    const caller = new AbortController();
    const { signal, cleanup } = createTimeoutSignal(caller.signal, 5000);
    assert.equal(signal.aborted, false);
    caller.abort(new Error("manual abort"));
    assert.equal(signal.aborted, true);
    cleanup();

    const timed = createTimeoutSignal(undefined, 20);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(timed.signal.aborted, true);
    assert.equal(timed.didTimeout(), true);
    timed.cleanup();
  });
});

describe("chat-fold (FE-011 / FE-025)", () => {
  it("deduplicates exact replayed deltas while keeping distinct chunks with same seq", () => {
    const first: ChatEvent = {
      session_id: "s1",
      turn_id: "t1",
      seq: 2,
      at: "2026-01-01T00:00:00Z",
      kind: "delta",
      text: "hello ",
    };
    const exactReplay: ChatEvent = {
      session_id: "s1",
      turn_id: "t1",
      seq: 2,
      at: "2026-01-01T00:00:00Z",
      kind: "delta",
      text: "hello ",
    };
    const nextChunk: ChatEvent = {
      session_id: "s1",
      turn_id: "t1",
      seq: 2,
      at: "2026-01-01T00:00:00Z",
      kind: "delta",
      text: "world",
    };

    assert.equal(isDuplicateChatEvent([first], exactReplay), true);
    assert.equal(isDuplicateChatEvent([first], nextChunk), false);
  });

  it("deduplicates non-delta events by turn_id + kind + seq", () => {
    const start: ChatEvent = {
      session_id: "s1",
      turn_id: "t1",
      seq: 1,
      at: "2026-01-01T00:00:00Z",
      kind: "user",
      text: "go",
    };
    const dupStart: ChatEvent = {
      session_id: "s1",
      turn_id: "t1",
      seq: 1,
      at: "2026-01-01T00:00:00Z",
      kind: "user",
      text: "go2",
    };
    assert.equal(isDuplicateChatEvent([start], dupStart), true);
  });

  it("correlates tool_call and tool_result in order with turn-scoped ids", () => {
    const events: ChatEvent[] = [
      {
        session_id: "s1",
        turn_id: "t1",
        seq: 1,
        at: "2026-01-01T00:00:00Z",
        kind: "user",
        text: "run",
      },
      {
        session_id: "s1",
        turn_id: "t1",
        seq: 2,
        at: "2026-01-01T00:00:01Z",
        kind: "tool_call",
        tool_id: "c1",
        name: "read_file",
        input: { path: "a.ts" },
      },
      {
        session_id: "s1",
        turn_id: "t1",
        seq: 3,
        at: "2026-01-01T00:00:02Z",
        kind: "tool_result",
        tool_id: "c1",
        output: "content",
        is_error: false,
      },
      {
        session_id: "s1",
        turn_id: "t1",
        seq: 4,
        at: "2026-01-01T00:00:03Z",
        kind: "delta",
        text: "Done.",
      },
      {
        session_id: "s1",
        turn_id: "t1",
        seq: 5,
        at: "2026-01-01T00:00:04Z",
        kind: "turn_end",
      },
    ];

    const { messages, busy } = foldChatEvents(events);
    assert.equal(busy, false);
    const toolMsg = messages.find((m) => m.role === "tool");
    assert.ok(toolMsg);
    assert.equal(toolMsg?.id, "tool-t1-c1");
    assert.equal(toolMsg?.tool?.output, "content");
    assert.equal(toolMsg?.tool?.is_error, false);
    assert.ok(
      messages.some((m) => m.role === "assistant" && m.text === "Done."),
    );
  });
});
