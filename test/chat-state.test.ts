import { describe, expect, it } from "vitest";
import {
  activityFromLegacyThinking,
  applyHarnessEvent,
  applyTextDelta,
  applyThinkingDelta,
  finalizeActivity,
  finalizeMetrics,
  summarizeActivity,
} from "../src/state/activity";
import {
  compactMessageForStorage,
  conversationToMarkdown,
  deriveTitle,
  groupConversationsByDate,
  slugifyFilename,
} from "../src/state/conversations";
import {
  contextUsedPercent,
  formatDuration,
  formatMegabytes,
  formatTokens,
  tokensPerSecond,
} from "../src/state/format";
import { parseWebLlmProgressText, resolveLoadableModelId } from "../src/adapters/webllm";
import type { ActivityStep, ChatUiMessage, Conversation } from "../src/state/types";
import type { HarnessEvent, ToolStepRecord } from "../src/harness/types";

const toolStep = (over: Partial<ToolStepRecord> = {}): ToolStepRecord => ({
  id: "call_1_1",
  turn: 1,
  name: "search_document",
  args: { query: "ERROR" },
  describe: 'search "ERROR"',
  summary: "12 matches",
  startedAt: 1000,
  durationMs: 15,
  resultChars: 120,
  resultTokens: 30,
  ...over,
});

describe("activity timeline reducers", () => {
  it("segments reasoning per turn and interleaves tool calls in event order", () => {
    let a: ActivityStep[] = [];
    a = applyHarnessEvent(a, { type: "turn_start", timestamp: 990, turn: 1, maxTurns: 8, phase: "tools" });
    a = applyThinkingDelta(a, 1, "I should ", 1000);
    a = applyThinkingDelta(a, 1, "search the log.", 1200);
    a = applyHarnessEvent(a, {
      type: "tool_call_start",
      timestamp: 1300,
      turn: 1,
      callId: "call_1_1",
      name: "search_document",
      args: { query: "ERROR" },
      describe: 'search "ERROR"',
    });
    expect(a).toHaveLength(2);
    expect(a[0]).toMatchObject({ kind: "thinking", turn: 1, text: "I should search the log.", startedAt: 1000, endedAt: 1200 });
    expect(a[1]).toMatchObject({ kind: "tool", status: "running", callId: "call_1_1" });

    a = applyHarnessEvent(a, { type: "tool_call_end", timestamp: 1315, step: toolStep() });
    expect(a[1]).toMatchObject({ kind: "tool", status: "done", endedAt: 1315 });

    a = applyHarnessEvent(a, { type: "turn_start", timestamp: 1400, turn: 2, maxTurns: 8, phase: "final" });
    a = applyThinkingDelta(a, 2, "Now answer with citations.", 1500);
    a = applyTextDelta(a);
    expect(a).toHaveLength(3);
    expect(a[2]).toMatchObject({ kind: "thinking", turn: 2, endedAt: 1500 });

    const s = summarizeActivity(a);
    expect(s.reasoningSteps).toBe(2);
    expect(s.toolCount).toBe(1);
    expect(s.live).toBeNull();
    expect(s.reasoningMs).toBe(200);
    expect(s.approxReasoningTokens).toBeGreaterThan(0);
  });

  it("returns the same array when nothing changes (cheap streaming updates)", () => {
    const a: ActivityStep[] = [];
    expect(applyTextDelta(a)).toBe(a);
    expect(applyThinkingDelta(a, 1, "", 1)).toBe(a);
    expect(applyThinkingDelta(a, 1, "\n\n", 1)).toBe(a);
    const ev: HarnessEvent = { type: "coverage_update", timestamp: 1, coverage: {} };
    expect(applyHarnessEvent(a, ev)).toBe(a);
  });

  it("reports live state for open reasoning and running tools", () => {
    let a = applyThinkingDelta([], 1, "hmm", 100);
    expect(summarizeActivity(a, 600).live).toMatchObject({ kind: "thinking", since: 100 });
    expect(summarizeActivity(a, 600).reasoningMs).toBe(500);
    a = applyHarnessEvent(a, {
      type: "tool_call_start",
      timestamp: 700,
      turn: 1,
      callId: "x",
      name: "read_document",
      args: {},
      describe: "read lines 1-20",
    });
    expect(summarizeActivity(a, 800).live).toMatchObject({ kind: "tool", name: "read_document" });
  });

  it("adds notices for retries/masking/overflow and dedupes repeated masking", () => {
    let a: ActivityStep[] = [];
    a = applyHarnessEvent(a, { type: "nudge_retry", timestamp: 1, turn: 1, reason: "empty", attempt: 1 });
    a = applyHarnessEvent(a, { type: "masking_applied", timestamp: 2, turn: 3, roundsMasked: 1, tokensFreed: 900, keepFullRounds: 2 });
    a = applyHarnessEvent(a, { type: "masking_applied", timestamp: 3, turn: 4, roundsMasked: 1, tokensFreed: 900, keepFullRounds: 2 });
    a = applyHarnessEvent(a, { type: "masking_applied", timestamp: 4, turn: 5, roundsMasked: 2, tokensFreed: 1800, keepFullRounds: 2 });
    a = applyHarnessEvent(a, {
      type: "overflow_recovery",
      timestamp: 5,
      turn: 5,
      strategy: "shrink_results",
      details: "Context overflow: halved active tool result payloads.",
    });
    expect(a.map((s) => s.kind)).toEqual(["notice", "notice", "notice", "notice"]);
    expect(a.filter((s) => s.kind === "notice" && s.tone === "warn")).toHaveLength(2);
    // Codes + params for the UI to translate (text is only an English fallback).
    expect(a.map((s) => (s.kind === "notice" ? [s.code, s.params ?? null] : null))).toEqual([
      ["nudge-empty", null],
      ["masking", { rounds: 1, tokens: 900 }],
      ["masking", { rounds: 2, tokens: 1800 }],
      ["overflow-recovery", { strategy: "shrink_results" }],
    ]);
  });

  it("records tool_call_end without a matching start and finalizes running tools on abort", () => {
    let a = applyHarnessEvent([], { type: "tool_call_end", timestamp: 50, step: toolStep({ id: "orphan", error: "boom" }) });
    expect(a[0]).toMatchObject({ kind: "tool", status: "error", callId: "orphan" });
    a = applyHarnessEvent(a, {
      type: "tool_call_start",
      timestamp: 60,
      turn: 1,
      callId: "late",
      name: "read_document",
      args: {},
      describe: "read",
    });
    a = applyThinkingDelta(a, 2, "still thinking", 70);
    const done = finalizeActivity(a, 99, { aborted: true });
    expect(done[1]).toMatchObject({ status: "error", endedAt: 99 });
    expect(done[2]).toMatchObject({ kind: "thinking", endedAt: 70 });
  });

  it("converts legacy flat thinking to a single step", () => {
    expect(activityFromLegacyThinking("  ")).toEqual([]);
    expect(activityFromLegacyThinking("abc")[0]).toMatchObject({ kind: "thinking", text: "abc" });
  });

  it("finalizes metrics from provider usage or estimates", () => {
    const base = { modelLabel: "Demo", backend: "demo" as const, startedAt: 0, firstTextAt: 500 };
    const est = finalizeMetrics(base, { endedAt: 2500, text: "hello world ".repeat(20) });
    expect(est.outputTokensEstimated).toBe(true);
    expect(est.outputTokens).toBeGreaterThan(0);
    expect(tokensPerSecond(est)).toBeGreaterThan(0);

    const reported = finalizeMetrics(base, {
      endedAt: 2500,
      text: "x",
      thinking: "because",
      stopped: true,
      result: {
        usage: { inputTokens: 900, cachedInputTokens: 0, outputTokens: 120, thoughtTokens: 0, requests: 2 },
        turns: 2,
        finishReason: "stop",
        budget: { contextTokens: 4096 },
        finalSentTokens: 2048,
      } as never,
    });
    expect(reported).toMatchObject({
      outputTokens: 120,
      outputTokensEstimated: false,
      thoughtTokensEstimated: true,
      inputTokens: 900,
      requests: 2,
      turns: 2,
      contextTokens: 4096,
      finalSentTokens: 2048,
      stopped: true,
    });
    expect(contextUsedPercent(reported)).toBe(50);
    expect(tokensPerSecond(reported)).toBeCloseTo(60, 5);
  });
});

describe("conversation persistence helpers", () => {
  it("derives short single-line titles", () => {
    expect(deriveTitle("")).toBe("New chat");
    expect(deriveTitle("  **Hello**   world  ")).toBe("Hello world");
    const long = deriveTitle("word ".repeat(40));
    expect(long.length).toBeLessThanOrEqual(61);
    expect(long.endsWith("…")).toBe(true);
    expect(deriveTitle("שלום, מה שלומך היום?")).toBe("שלום, מה שלומך היום?");
  });

  it("never splits an emoji or a ZWJ sequence when it shortens a title", () => {
    const family = "👨‍👩‍👧‍👦";
    // 40 family emoji are 40 characters (440 UTF-16 units): short enough, kept whole.
    expect(deriveTitle(family.repeat(40))).toBe(family.repeat(40));
    // A cut that lands inside a run of sequences keeps whole sequences only, never half of one.
    expect(deriveTitle(`${"a".repeat(58)}${family.repeat(5)}`)).toBe(`${"a".repeat(58)}${family.repeat(2)}…`);
    // 70 are cut to whole sequences (60 characters at most) plus the ellipsis.
    const title = deriveTitle(family.repeat(70));
    expect(title.endsWith("…")).toBe(true);
    const body = title.slice(0, -1);
    expect(body.length % family.length).toBe(0);
    expect(body.length / family.length).toBeLessThanOrEqual(60);
    // No lone surrogate anywhere.
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(title)).toBe(false);
    // Short titles with emoji are kept whole.
    expect(deriveTitle("Plan the trip 🏖️ with the kids")).toBe("Plan the trip 🏖️ with the kids");
  });

  it("compacts oversized tool payloads and keeps the streaming flag for the loader", () => {
    const big = { rows: "x".repeat(5000) };
    const msg: ChatUiMessage = {
      id: "a1",
      role: "assistant",
      text: "",
      streaming: true,
      toolSteps: [toolStep({ result: big })],
      activity: [
        {
          kind: "tool",
          id: "t",
          turn: 1,
          callId: "c",
          name: "n",
          describe: "d",
          args: { blob: "y".repeat(5000) },
          startedAt: 1,
          status: "done",
          step: toolStep({ result: big }),
        },
      ],
    };
    const out = compactMessageForStorage(msg);
    // v2: the loader marks it interrupted (errorCode), so no English note is stored here.
    expect(out.streaming).toBe(true);
    expect(out.error).toBeUndefined();
    expect(out.toolSteps?.[0]?.result).toBeUndefined();
    const t = out.activity?.[0];
    expect(t && t.kind === "tool" ? t.args : null).toEqual({ _truncated: true });
    expect(t && t.kind === "tool" ? t.step?.result : "x").toBeUndefined();
  });

  it("groups by local day buckets", () => {
    const now = new Date(2026, 11, 3, 15, 0, 0).getTime();
    const day = 86_400_000;
    const mk = (id: string, t: number): Conversation => ({ id, title: id, createdAt: t, updatedAt: t, messages: [] });
    const groups = groupConversationsByDate(
      [mk("old", now - 90 * day), mk("today", now - 1000), mk("yday", now - day), mk("week", now - 3 * day)],
      now,
    );
    expect(groups.map((g) => g.key)).toEqual(["today", "yesterday", "previous7", "older"]);
  });

  it("exports readable markdown with reasoning and tools", () => {
    const md = conversationToMarkdown({
      title: "Test chat",
      createdAt: 0,
      messages: [
        { id: "u", role: "user", text: "Hi" },
        {
          id: "a",
          role: "assistant",
          text: "Hello!",
          metrics: { modelLabel: "Gemma 2 2B", backend: "webgpu", startedAt: 0 },
          activity: [
            { kind: "thinking", id: "t", turn: 1, text: "Say hi back", startedAt: 0, lastDeltaAt: 0, endedAt: 0 },
            { kind: "tool", id: "x", turn: 1, callId: "c", name: "search_document", describe: "", args: {}, startedAt: 0, status: "done" },
          ],
        },
      ],
    });
    expect(md).toContain("# Test chat");
    expect(md).toContain("## Assistant (Gemma 2 2B)");
    expect(md).toContain("<summary>Reasoning</summary>");
    expect(md).toContain("`search_document`");
    expect(md).toContain("Hello!");
    expect(slugifyFilename("Root cause & lines of prod-outage.log")).toBe("root-cause-lines-of-prod-outage-log");
    expect(slugifyFilename("!!!")).toBe("chat");
  });
});

describe("formatting & model helpers", () => {
  it("formats durations, tokens and sizes", () => {
    expect(formatDuration(420)).toBe("0.4s");
    expect(formatDuration(4210)).toBe("4.2s");
    expect(formatDuration(42_000)).toBe("42s");
    expect(formatDuration(65_000)).toBe("1m 05s");
    expect(formatTokens(245)).toBe("245");
    expect(formatTokens(1200)).toBe("1.2K");
    expect(formatTokens(12_400)).toBe("12K");
    expect(formatMegabytes(640)).toBe("640 MB");
    expect(formatMegabytes(1434)).toBe("1.4 GB");
  });

  it("parses WebLLM progress text", () => {
    expect(
      parseWebLlmProgressText("Fetching param cache[12/38]: 512MB fetched. 34% completed, 21 secs elapsed."),
    ).toMatchObject({ phase: "download", doneMB: 512, shardIndex: 12, shardTotal: 38, label: "Downloading model · 512 MB" });
    expect(parseWebLlmProgressText("Loading model from cache[3/38]: 120MB loaded. 9% completed")).toMatchObject({
      phase: "load-cache",
      doneMB: 120,
    });
    expect(parseWebLlmProgressText("Loading GPU shader modules[10/76]: 13% completed").phase).toBe("init");
    expect(parseWebLlmProgressText(undefined).label).toBe("Preparing…");
  });

  it("falls back to f32 builds on GPUs without shader-f16", () => {
    expect(resolveLoadableModelId("gemma-2-2b-it-q4f16_1-MLC", { supported: true, hasShaderF16: false })).toBe(
      "gemma-2-2b-it-q4f32_1-MLC",
    );
    expect(resolveLoadableModelId("gemma-2-2b-it-q4f16_1-MLC", { supported: true, hasShaderF16: true })).toBe(
      "gemma-2-2b-it-q4f16_1-MLC",
    );
    expect(resolveLoadableModelId("gemma3-1b-it-q4f16_1-MLC", { supported: true, hasShaderF16: false })).toBe(
      "gemma3-1b-it-q4f16_1-MLC",
    );
  });
});
