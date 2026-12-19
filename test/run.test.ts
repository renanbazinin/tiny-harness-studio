import { afterEach, describe, expect, it, vi } from "vitest";
import { createOpenAiAdapter, listOpenAiModels, type TextRetractHooks } from "keyhole-harness/openai";
import { ModelRequestError } from "keyhole-harness";
import { askWithHarness, MemoryDocumentStore } from "keyhole-harness";
import { fakeModel } from "keyhole-harness/testing";
import type {
  AskResult,
  Budget,
  CitationReport,
  DocumentPlan,
  GenerateText,
  HarnessEvent,
  ModelAdapter,
  ModelCapabilities,
  ModelErrorKind,
  ModelReply,
  ModelRequest,
  ModelUsage,
  SendHooks,
  ToolStepRecord,
  TurnBudgetSnapshot,
} from "keyhole-harness";
import { addClosedThinking, addNarration, addNotice, noticeMessageKey, reasoningTextOf, summarizeActivity } from "../src/state/activity";
import {
  chatErrorFromUnknown,
  createRun,
  createRunRequestListener,
  instrumentAdapter,
  isToolCallMarkupOnly,
  RUN_REQUEST_LOG_CAP,
  runFinish,
  runOnEvent,
  runOnRequestDelta,
  runOnRequestEnd,
  runOnRequestStart,
  runOnTextRetract,
  runSnapshot,
  runStopForRepetition,
  stripToolCallPayload,
  type RunOptions,
  type RunRequestEndInfo,
  type RunRequestListener,
  type RunState,
} from "../src/state/run";
import type { ActivityStep } from "../src/state/types";
import { stubOnLine } from "./helpers/offline";

// ---------------------------------------------------------------------------
// Fixture helpers (real HarnessEvent / AskResult shapes, fixed timestamps)
// ---------------------------------------------------------------------------

const T0 = 10_000;

const OPTS: RunOptions = {
  startedAt: T0,
  showThinking: true,
  modelLabel: "Qwen 3.5 2B",
  backend: "webgpu",
  contextTokens: 4096,
};

const EMPTY_PLAN: DocumentPlan = {
  inline: [],
  searchable: [],
  inlineTokens: 0,
  inlineBytes: 0,
  totalDocumentTokens: 0,
  inlineThreshold: 0,
  cards: {},
  decisions: [],
};

const BUDGET: Budget = {
  contextTokens: 4096,
  maxRequestBytes: 1_000_000,
  inlineTokens: 1200,
  reservedTokens: 512,
  mapChunkTokens: 1000,
  maxMapChunks: 8,
  toolResultCharacters: 2000,
};

const NO_CITATIONS: CitationReport = { checked: 0, supported: 0, unchecked: 0, unsupported: [], citations: [] };

function askResult(over: Partial<AskResult> = {}): AskResult {
  return {
    text: "",
    answered: true,
    bypassed: false,
    plan: EMPTY_PLAN,
    budget: BUDGET,
    turns: 1,
    finishReason: "stop",
    usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, thoughtTokens: 0, requests: 1 },
    evidence: [],
    citations: NO_CITATIONS,
    coverage: {},
    toolTurns: [],
    steps: [],
    budgetSnapshots: [],
    events: [],
    rawDocumentsTokens: 0,
    finalSentTokens: 900,
    savingsPercent: 0,
    tokenScale: 1,
    ...over,
  };
}

function usage(outputTokens: number, requests: number, inputTokens = 0): AskResult["usage"] {
  return { inputTokens, cachedInputTokens: 0, outputTokens, thoughtTokens: 0, requests };
}

function toolRecord(over: Partial<ToolStepRecord> & Pick<ToolStepRecord, "id" | "turn" | "name">): ToolStepRecord {
  return {
    args: {},
    describe: over.name,
    summary: "ok",
    startedAt: 0,
    durationMs: 20,
    resultChars: 100,
    resultTokens: 25,
    ...over,
  };
}

const E = {
  /** The run's first event: `bypassHarness` true for a raw run (no loop of the harness's own). */
  plan: (t: number, bypassHarness: boolean): HarnessEvent => ({ type: "plan", timestamp: t, plan: EMPTY_PLAN, bypassHarness }),
  turn: (t: number, turn: number, phase: "tools" | "final", maxTurns = 4): HarnessEvent => ({
    type: "turn_start",
    timestamp: t,
    turn,
    maxTurns,
    phase,
  }),
  text: (t: number, turn: number, delta: string): HarnessEvent => ({ type: "text_delta", timestamp: t, turn, delta }),
  think: (t: number, turn: number, delta: string): HarnessEvent => ({
    type: "thinking_delta",
    timestamp: t,
    turn,
    delta,
  }),
  toolStart: (
    t: number,
    turn: number,
    callId: string,
    name: string,
    args: Record<string, unknown>,
    describe: string,
  ): HarnessEvent => ({ type: "tool_call_start", timestamp: t, turn, callId, name, args, describe }),
  toolEnd: (t: number, step: ToolStepRecord): HarnessEvent => ({ type: "tool_call_end", timestamp: t, step }),
  nudge: (t: number, turn: number, reason: "empty" | "malformed_call" | "no_text"): HarnessEvent => ({
    type: "nudge_retry",
    timestamp: t,
    turn,
    reason,
    attempt: 1,
  }),
  thinkingStopped: (t: number, turn: number, reason: "budget" | "loop", answerStep: boolean): HarnessEvent => ({
    type: "thinking_stopped",
    timestamp: t,
    turn,
    reason,
    thinkingTokens: 900,
    budgetTokens: 880,
    answerStep,
  }),
  answerStopped: (t: number, turn: number, keptCharacters: number): HarnessEvent => ({
    type: "answer_stopped",
    timestamp: t,
    turn,
    reason: "loop",
    keptCharacters,
  }),
  complete: (t: number, result: AskResult): HarnessEvent => ({ type: "complete", timestamp: t, result }),
  error: (t: number, message: string, kind?: ModelErrorKind): HarnessEvent => ({
    type: "error",
    timestamp: t,
    message,
    ...(kind !== undefined ? { kind } : {}),
  }),
};

/** Request boundaries as instrumentAdapter reports them. */
type ReqAction =
  | { req: "start"; id: number; now: number }
  | { req: "delta"; id: number; now: number }
  | ({ req: "end"; id: number } & RunRequestEndInfo)
  | { req: "retract"; id: number; now: number; text: string };

type Action = HarnessEvent | ReqAction;

const R = {
  start: (id: number, now: number): ReqAction => ({ req: "start", id, now }),
  delta: (id: number, now: number): ReqAction => ({ req: "delta", id, now }),
  end: (id: number, now: number, extra: Omit<RunRequestEndInfo, "id" | "now"> = {}): ReqAction => ({
    req: "end",
    id,
    now,
    ...extra,
  }),
  retract: (id: number, now: number, text: string): ReqAction => ({ req: "retract", id, now, text }),
};

function apply(state: RunState, action: Action): RunState {
  if (!("req" in action)) return runOnEvent(state, action);
  switch (action.req) {
    case "start":
      return runOnRequestStart(state, { id: action.id, kind: "turn", now: action.now });
    case "delta":
      return runOnRequestDelta(state, { id: action.id, now: action.now });
    case "end": {
      const { req: _req, ...info } = action;
      return runOnRequestEnd(state, info);
    }
    case "retract":
      return runOnTextRetract(state, { id: action.id, now: action.now, text: action.text });
  }
}

function play(actions: Action[], opts: Partial<RunOptions> = {}): RunState {
  return actions.reduce(apply, createRun({ ...OPTS, ...opts }));
}

function more(state: RunState, actions: Action[]): RunState {
  return actions.reduce(apply, state);
}

type ToolActivity = Extract<ActivityStep, { kind: "tool" }>;
type ThinkingActivity = Extract<ActivityStep, { kind: "thinking" }>;

const kinds = (steps: ActivityStep[]): string[] => steps.map((s) => s.kind);
const thinkingSteps = (steps: ActivityStep[]): ThinkingActivity[] =>
  steps.filter((s): s is ThinkingActivity => s.kind === "thinking");
const toolSteps = (steps: ActivityStep[]): ToolActivity[] => steps.filter((s): s is ToolActivity => s.kind === "tool");

function sseFetch(chunks: string[]): typeof fetch {
  const encoder = new TextEncoder();
  return (async () =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const c of chunks) controller.enqueue(encoder.encode(c));
          controller.close();
        },
      }),
      { status: 200, headers: { "content-type": "text/event-stream" } },
    )) as typeof fetch;
}

const REQUEST: ModelRequest = { system: "sys", messages: [{ role: "user", parts: [{ text: "hi" }] }] };

// ---------------------------------------------------------------------------
// Event-sequence fixtures
// ---------------------------------------------------------------------------

describe("run accumulator: event-sequence fixtures", () => {
  it("(1) direct answer streamed in the tools phase", () => {
    let s = play([
      E.turn(T0 + 10, 1, "tools"),
      R.start(1, T0 + 20),
      R.delta(1, T0 + 400),
      E.think(T0 + 400, 1, "The user greets me."),
      E.think(T0 + 500, 1, " Reply briefly."),
      E.text(T0 + 600, 1, "Hello! "),
    ]);
    let snap = runSnapshot(s, T0 + 700);
    expect(snap.text).toBe("Hello! ");
    expect(snap.thinking).toBe("The user greets me. Reply briefly.");
    expect(snap.isThinking).toBe(false);
    expect(snap.answerStarted).toBe(false); // may still turn into a tool call
    expect(snap.live).toEqual({ phase: "answering", since: T0 + 600, turn: 1, maxTurns: 4, requests: 1 });
    expect(snap.activity).toEqual([
      {
        kind: "thinking",
        id: "think-1-0",
        turn: 1,
        text: "The user greets me. Reply briefly.",
        startedAt: T0 + 400,
        lastDeltaAt: T0 + 500,
        endedAt: T0 + 500,
      },
    ]);
    expect(snap.metrics).toMatchObject({
      modelLabel: "Qwen 3.5 2B",
      backend: "webgpu",
      startedAt: T0,
      ttftMs: 400,
      firstThinkingAt: T0 + 400,
      firstTextAt: T0 + 600,
      requests: 1,
      turns: 1,
      contextTokens: 4096,
    });
    expect(snap.metrics.endedAt).toBeUndefined();
    expect(snap.metrics.requestLog).toEqual([{ kind: "turn", startedAt: T0 + 20, firstDeltaAt: T0 + 400 }]);
    expect(snap.shouldStopForRepetition).toBe(false);

    s = more(s, [E.text(T0 + 800, 1, "How can I help?")]);
    snap = runSnapshot(s, T0 + 1300);
    expect(snap.text).toBe("Hello! How can I help?");
    expect(snap.answerStarted).toBe(true); // 700 ms of text without a tool call

    const result = askResult({
      text: "Hello! How can I help?",
      thinking: "The user greets me. Reply briefly.",
      usage: usage(40, 1, 850),
    });
    s = more(s, [
      R.end(1, T0 + 1400, {
        usage: { inputTokens: 850, outputTokens: 40 },
        providerUsage: { extra: { decode_tokens_per_s: 42.5, prefill_tokens_per_s: 610 } },
        finish: "stop",
      }),
      E.complete(T0 + 1450, result),
    ]);
    const done = runFinish(s, { result, aborted: false, now: T0 + 1500 });
    expect(done.text).toBe("Hello! How can I help?");
    expect(done.thinking).toBe("The user greets me. Reply briefly.");
    expect(done.isThinking).toBe(false);
    expect(done.streaming).toBe(false);
    expect(done.errorCode).toBeUndefined();
    expect(done.error).toBeUndefined();
    expect(done.activity).toEqual(snap.activity);
    expect(done.metrics).toMatchObject({
      endedAt: T0 + 1500,
      firstThinkingAt: T0 + 400,
      firstTextAt: T0 + 600,
      ttftMs: 400,
      outputTokens: 40,
      outputTokensEstimated: false,
      inputTokens: 850,
      requests: 1,
      turns: 1,
      finishReason: "stop",
      contextTokens: 4096,
      finalSentTokens: 900,
      thinkingMs: 100,
      decodeTps: 42.5,
      prefillTps: 610,
    });
    expect(done.metrics.stopped).toBeUndefined();
    expect(done.metrics.requestLog).toEqual([
      {
        kind: "turn",
        startedAt: T0 + 20,
        firstDeltaAt: T0 + 400,
        endedAt: T0 + 1400,
        promptTokens: 850,
        completionTokens: 40,
        decodeTps: 42.5,
        prefillTps: 610,
        finish: "stop",
      },
    ]);
    expect(done.toolSteps).toBeUndefined();
    expect(done.bypassed).toBe(false);
    expect(done.citations).toEqual(NO_CITATIONS);
  });

  it("(2) pre-tool text → tool call → final answer: the text becomes narration, the answer is only the final text", () => {
    const search = toolRecord({
      id: "call_1_1",
      turn: 1,
      name: "search_document",
      args: { query: "ERROR" },
      describe: 'search "ERROR"',
      summary: "3 matches",
      startedAt: T0 + 610,
      durationMs: 30,
    });
    let s = play([
      E.turn(T0 + 10, 1, "tools"),
      R.start(1, T0 + 20),
      R.delta(1, T0 + 300),
      E.text(T0 + 300, 1, "Let me search the log for errors.\n"),
      E.text(T0 + 400, 1, '```json\n{"na'),
    ]);
    let snap = runSnapshot(s, T0 + 450);
    expect(snap.text).toBe("Let me search the log for errors."); // the forming JSON call is hidden
    expect(snap.answerStarted).toBe(false);

    s = more(s, [
      E.text(T0 + 500, 1, 'me": "search_document", "arguments": {"query": "ERROR"}}\n```'),
      R.end(1, T0 + 600, { usage: { inputTokens: 900, outputTokens: 30 }, finish: "stop" }),
      E.toolStart(T0 + 610, 1, "call_1_1", "search_document", { query: "ERROR" }, 'search "ERROR"'),
    ]);
    snap = runSnapshot(s, T0 + 620);
    expect(snap.text).toBe("");
    expect(snap.answerStarted).toBe(false);
    expect(snap.live).toEqual({
      phase: "tool",
      since: T0 + 610,
      turn: 1,
      maxTurns: 4,
      requests: 1,
      toolName: "search_document",
      toolDescribe: 'search "ERROR"',
    });
    expect(kinds(snap.activity)).toEqual(["narration", "tool"]);
    expect(snap.activity[0]).toEqual({
      kind: "narration",
      id: "narr-1-0",
      turn: 1,
      text: "Let me search the log for errors.",
      at: T0 + 300,
    });
    expect(snap.metrics.firstTextAt).toBeUndefined(); // reset: that text is not the answer
    expect(snap.metrics.ttftMs).toBe(300);

    s = more(s, [
      E.toolEnd(T0 + 640, search),
      E.turn(T0 + 650, 2, "final", 2),
      R.start(2, T0 + 660),
      R.delta(2, T0 + 900),
      E.text(T0 + 900, 2, "Found 3 errors"),
    ]);
    snap = runSnapshot(s, T0 + 950);
    expect(snap.text).toBe("Found 3 errors");
    expect(snap.answerStarted).toBe(true); // final phase
    expect(snap.live).toEqual({ phase: "answering", since: T0 + 900, turn: 2, maxTurns: 2, requests: 2 });
    expect(snap.metrics.firstTextAt).toBe(T0 + 900);

    const answer = "Found 3 errors (lines 4, 9, 12).";
    const result = askResult({ text: answer, turns: 2, steps: [search], usage: usage(50, 2, 2100) });
    s = more(s, [
      E.text(T0 + 1000, 2, " (lines 4, 9, 12)."),
      R.end(2, T0 + 1100, { usage: { inputTokens: 1200, outputTokens: 20 }, finish: "stop" }),
      E.complete(T0 + 1120, result),
    ]);
    expect(runSnapshot(s, T0 + 1130).text).toBe(answer);
    const done = runFinish(s, { result, aborted: false, now: T0 + 1150 });
    expect(done.text).toBe(answer);
    expect(done.thinking).toBeUndefined();
    expect(kinds(done.activity)).toEqual(["narration", "tool"]);
    expect(done.activity[1]).toMatchObject({ kind: "tool", callId: "call_1_1", status: "done", endedAt: T0 + 640, step: search });
    expect(done.toolSteps).toEqual([search]);
    // Derived speed: (30 + 20) tokens over (300 + 200) ms of streaming.
    expect(done.metrics).toMatchObject({ firstTextAt: T0 + 900, ttftMs: 300, requests: 2, turns: 2, decodeTps: 100 });
    // Derived from streaming time, not reported by the provider: shown with "~".
    expect(done.metrics.decodeTpsEstimated).toBe(true);
    expect(done.metrics.prefillTps).toBeUndefined();
    expect(done.metrics.requestLog).toHaveLength(2);
    expect(summarizeActivity(done.activity)).toMatchObject({ narrationCount: 1, toolCount: 1, noticeCount: 0 });
  });

  it("(3) malformed-call nudge after pre-tool text", () => {
    const search = toolRecord({
      id: "call_1_1",
      turn: 1,
      name: "search_document",
      args: { query: "timeout" },
      describe: 'search "timeout"',
      startedAt: T0 + 910,
    });
    let s = play([
      E.turn(T0 + 10, 1, "tools"),
      R.start(1, T0 + 20),
      R.delta(1, T0 + 200),
      E.text(T0 + 200, 1, "I'll look that up.\n"), // the harness held back the malformed <tool_call>
      R.end(1, T0 + 500, { usage: { outputTokens: 25 } }),
      E.nudge(T0 + 510, 1, "malformed_call"),
    ]);
    let snap = runSnapshot(s, T0 + 520);
    expect(snap.text).toBe("");
    expect(snap.live).toEqual({ phase: "waiting", since: T0 + 510, turn: 1, maxTurns: 4, requests: 1 });
    expect(snap.activity).toEqual([
      { kind: "narration", id: "narr-1-0", turn: 1, text: "I'll look that up.", at: T0 + 200 },
      {
        kind: "notice",
        id: "note-1-1",
        turn: 1,
        tone: "warn",
        at: T0 + 510,
        code: "nudge-malformed",
        text: expect.any(String),
      },
    ]);

    s = more(s, [
      R.start(2, T0 + 530),
      R.delta(2, T0 + 700),
      E.text(T0 + 700, 1, "Searching now."),
      R.end(2, T0 + 900),
      E.toolStart(T0 + 910, 1, "call_1_1", "search_document", { query: "timeout" }, 'search "timeout"'),
      E.toolEnd(T0 + 950, search),
      E.turn(T0 + 960, 2, "tools"),
      R.start(3, T0 + 970),
      R.delta(3, T0 + 1100),
      E.text(T0 + 1100, 2, "The timeout happens at line 42."),
      R.end(3, T0 + 1300),
    ]);
    snap = runSnapshot(s, T0 + 1300);
    expect(snap.text).toBe("The timeout happens at line 42.");
    expect(snap.answerStarted).toBe(true); // the request ended without a tool call

    const result = askResult({ text: "The timeout happens at line 42.", turns: 2, steps: [search] });
    s = more(s, [E.complete(T0 + 1310, result)]);
    const done = runFinish(s, { result, aborted: false, now: T0 + 1350 });
    expect(done.text).toBe("The timeout happens at line 42.");
    expect(done.errorCode).toBeUndefined();
    expect(done.activity.map((a) => `${a.kind}:${a.id}`)).toEqual([
      "narration:narr-1-0",
      "notice:note-1-1",
      "narration:narr-1-2",
      "tool:tool-3-call_1_1",
    ]);
    expect(done.activity[2]).toMatchObject({ text: "Searching now.", at: T0 + 700 });
    // A nudge is not a transport retry.
    expect(done.activity.some((a) => a.kind === "notice" && a.code === "request-retry")).toBe(false);
  });

  it("(4) final no_text nudge with raw <tool_call> markup: never shown, reported as no-answer", () => {
    const call = '<tool_call>{"name": "read_document", "arguments": {"start_line": 5}}</tool_call>';
    let s = play([
      E.turn(T0 + 10, 1, "final", 1),
      R.start(1, T0 + 20),
      R.delta(1, T0 + 300),
      E.text(T0 + 300, 1, '<tool_call>{"name": "read_document", '),
    ]);
    let snap = runSnapshot(s, T0 + 350);
    expect(snap.text).toBe("");
    expect(snap.answerStarted).toBe(false);
    expect(snap.live).toMatchObject({ phase: "waiting", since: T0 + 20 });

    s = more(s, [
      E.text(T0 + 400, 1, '"arguments": {"start_line": 5}}</tool_call>'),
      R.end(1, T0 + 500),
      E.nudge(T0 + 510, 1, "no_text"),
      R.start(2, T0 + 520),
      R.delta(2, T0 + 700),
      E.text(T0 + 700, 1, call),
      R.end(2, T0 + 800),
    ]);
    snap = runSnapshot(s, T0 + 810);
    expect(snap.text).toBe("");
    // The hidden markup leaves no narration behind.
    expect(snap.activity).toEqual([expect.objectContaining({ kind: "notice", code: "nudge-no-text", tone: "warn" })]);

    // The harness falls back to the raw reply when the nudge is used up.
    const result = askResult({ text: call });
    s = more(s, [E.complete(T0 + 820, result)]);
    expect(runSnapshot(s, T0 + 830).text).toBe("");
    const done = runFinish(s, { result, aborted: false, now: T0 + 850 });
    expect(done.errorCode).toBe("no-answer");
    expect(done.error).toBe(call);
    expect(done.text).toBe("");
    expect(done.metrics.finishReason).toBe("error");
    expect(done.metrics.firstTextAt).toBeUndefined();
  });

  it("(4b) final no_text nudge that then gets a real answer", () => {
    const result = askResult({ text: "The config sets the timeout to 30 s." });
    const s = play([
      E.turn(T0 + 10, 1, "final", 1),
      E.text(T0 + 300, 1, '<tool_call>{"name": "read_document", "arguments": {}}</tool_call>'),
      E.nudge(T0 + 510, 1, "no_text"),
      E.text(T0 + 700, 1, "The config sets the timeout to 30 s."),
      E.complete(T0 + 800, result),
    ]);
    const done = runFinish(s, { result, aborted: false, now: T0 + 850 });
    expect(done.text).toBe("The config sets the timeout to 30 s.");
    expect(done.errorCode).toBeUndefined();
    expect(kinds(done.activity)).toEqual(["notice"]);
    expect(done.metrics.firstTextAt).toBe(T0 + 700);
  });

  it("(5) OpenAI implicit </think>: retracted text becomes one back-dated reasoning step", () => {
    const reasoning = "The user asks for the capital of France. That is Paris.";
    let s = play([
      E.turn(T0 + 10, 1, "final", 1),
      R.start(1, T0 + 20),
      R.delta(1, T0 + 200),
      E.text(T0 + 200, 1, "The user asks for the capital of France. "),
      E.text(T0 + 300, 1, "That is Paris."),
      R.retract(1, T0 + 400, reasoning),
    ]);
    let snap = runSnapshot(s, T0 + 400);
    expect(snap.text).toBe("");
    expect(snap.metrics.firstTextAt).toBeUndefined();

    s = more(s, [E.think(T0 + 400, 1, reasoning), E.text(T0 + 500, 1, "Paris is the capital of France.")]);
    snap = runSnapshot(s, T0 + 550);
    expect(snap.text).toBe("Paris is the capital of France.");
    expect(snap.thinking).toBe(reasoning);
    expect(snap.isThinking).toBe(false);
    expect(snap.activity).toEqual([
      {
        kind: "thinking",
        id: "think-1-0",
        turn: 1,
        text: reasoning,
        startedAt: T0 + 200,
        lastDeltaAt: T0 + 400,
        endedAt: T0 + 400,
      },
    ]);
    expect(snap.metrics).toMatchObject({ firstThinkingAt: T0 + 200, firstTextAt: T0 + 500, ttftMs: 200 });

    const result = askResult({ text: "Paris is the capital of France.", thinking: reasoning });
    s = more(s, [R.end(1, T0 + 600), E.complete(T0 + 610, result)]);
    const done = runFinish(s, { result, aborted: false, now: T0 + 650 });
    expect(done.text).toBe("Paris is the capital of France.");
    expect(done.thinking).toBe(reasoning); // once, not twice
    expect(thinkingSteps(done.activity)).toHaveLength(1);
    expect(done.activity.some((a) => a.kind === "narration")).toBe(false);
    expect(done.metrics.thinkingMs).toBe(200);
  });

  it("(5b) re-emitted text without a retraction signal is not duplicated", () => {
    const reasoning = "I should greet the user politely.";
    const s = play([
      E.turn(T0 + 10, 1, "final", 1),
      E.text(T0 + 200, 1, reasoning),
      E.think(T0 + 300, 1, reasoning),
      E.text(T0 + 400, 1, "Hi there!"),
    ]);
    const snap = runSnapshot(s, T0 + 450);
    expect(snap.text).toBe("Hi there!");
    expect(snap.thinking).toBe(reasoning);
    expect(snap.activity).toEqual([
      {
        kind: "thinking",
        id: "think-1-0",
        turn: 1,
        text: reasoning,
        startedAt: T0 + 200,
        lastDeltaAt: T0 + 300,
        endedAt: T0 + 300,
      },
    ]);
  });

  it("(5c) end to end: OpenAI SSE adapter + instrumentAdapter + askWithHarness", async () => {
    const adapter = createOpenAiAdapter({
      baseUrl: "http://localhost:8080/v1",
      model: "qwen3.5:0.8b",
      fetch: sseFetch([
        'data: {"choices":[{"delta":{"content":"The user wants a greeting. "}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"I will say hi.</think>\\n\\nHello!"}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
        "data: [DONE]\n\n",
      ]),
    });
    let run = createRun({ ...OPTS, startedAt: Date.now(), backend: "openai" });
    const model = instrumentAdapter(
      adapter,
      createRunRequestListener((update) => {
        run = update(run);
      }),
    );
    const shown: string[] = [];
    const result = await askWithHarness({
      store: new MemoryDocumentStore(),
      model,
      documentIds: [],
      messages: [{ role: "user", text: "Say hi" }],
      onEvent: (ev) => {
        run = runOnEvent(run, ev);
        shown.push(runSnapshot(run, ev.timestamp).text);
      },
    });
    const done = runFinish(run, { result, aborted: false, now: Date.now() });
    expect(result.text).toBe("Hello!");
    expect(done.text).toBe("Hello!");
    expect(done.thinking).toBe("The user wants a greeting. I will say hi.");
    expect(thinkingSteps(done.activity)).toHaveLength(1);
    expect(done.activity.some((a) => a.kind === "narration")).toBe(false);
    expect(shown.at(-1)).toBe("Hello!");
    // The reasoning never shows next to the answer.
    expect(shown.some((t) => t.includes("Hello!") && t.includes("greeting"))).toBe(false);
    expect(done.metrics.requestLog).toHaveLength(1);
    expect(done.metrics.requestLog?.[0]?.firstDeltaAt).toBeDefined();
    expect(done.metrics.requestLog?.[0]?.error).toBeUndefined();
  });

  it("(6) withRetry re-send: the second attempt replaces the first, reasoning is not appended", () => {
    let s = play([
      E.turn(T0 + 10, 1, "tools"),
      R.start(1, T0 + 20),
      R.delta(1, T0 + 100),
      E.think(T0 + 100, 1, "First try reasoning."),
      E.text(T0 + 300, 1, "The answer is"),
      R.end(1, T0 + 400, { error: new ModelRequestError("Upstream connection reset", 502) }),
      R.start(2, T0 + 700),
    ]);
    let snap = runSnapshot(s, T0 + 750);
    expect(snap.text).toBe("The answer is"); // kept on screen until the retry streams
    expect(snap.live).toEqual({ phase: "waiting", since: T0 + 700, turn: 1, maxTurns: 4, requests: 2 });
    expect(kinds(snap.activity)).toEqual(["thinking", "notice"]);
    expect(snap.activity[1]).toMatchObject({
      kind: "notice",
      code: "request-retry",
      params: { attempt: 2 },
      tone: "warn",
      at: T0 + 700,
    });

    s = more(s, [R.delta(2, T0 + 900), E.think(T0 + 900, 1, "Second try reasoning.")]);
    snap = runSnapshot(s, T0 + 950);
    expect(snap.text).toBe("");
    expect(snap.isThinking).toBe(true);
    expect(snap.live).toMatchObject({ phase: "thinking", since: T0 + 900 });
    expect(snap.thinking).toBe("First try reasoning.\n\nSecond try reasoning.");

    const result = askResult({ text: "The answer is 42.", usage: usage(10, 2) });
    s = more(s, [
      E.text(T0 + 1000, 1, "The answer is 42."),
      R.end(2, T0 + 1200, { usage: { outputTokens: 10 }, finish: "stop" }),
      E.complete(T0 + 1210, result),
    ]);
    expect(runSnapshot(s, T0 + 1220).text).toBe("The answer is 42.");
    const done = runFinish(s, { result, aborted: false, now: T0 + 1250 });
    expect(done.text).toBe("The answer is 42.");
    expect(done.errorCode).toBeUndefined();
    expect(kinds(done.activity)).toEqual(["thinking", "notice", "thinking"]);
    expect(thinkingSteps(done.activity).map((a) => a.text)).toEqual(["First try reasoning.", "Second try reasoning."]);
    expect(done.metrics.requestLog).toEqual([
      { kind: "turn", startedAt: T0 + 20, firstDeltaAt: T0 + 100, endedAt: T0 + 400, error: true },
      { kind: "turn", startedAt: T0 + 700, firstDeltaAt: T0 + 900, endedAt: T0 + 1200, completionTokens: 10, finish: "stop" },
    ]);
    expect(done.metrics.firstTextAt).toBe(T0 + 1000);
    expect(done.metrics.requests).toBe(2);
  });

  it("(6b) a text delta of the re-sent request also drops the stale attempt (no instrumented delta)", () => {
    const s = play([
      E.turn(T0 + 10, 1, "final", 1),
      R.start(1, T0 + 20),
      E.text(T0 + 300, 1, "Draft"),
      R.end(1, T0 + 400, { error: new ModelRequestError("Bad gateway", 502) }),
      R.start(2, T0 + 700),
      E.text(T0 + 900, 1, "Final"),
    ]);
    expect(runSnapshot(s, T0 + 950).text).toBe("Final");
    expect(runSnapshot(s, T0 + 950).metrics.firstTextAt).toBe(T0 + 900);
  });

  it("(7) Stop during a running tool", () => {
    let s = play([
      E.turn(T0 + 10, 1, "tools"),
      R.start(1, T0 + 20),
      R.delta(1, T0 + 100),
      E.think(T0 + 100, 1, "Need to search."),
      E.text(T0 + 200, 1, "Searching the log."),
      R.end(1, T0 + 300, { usage: { outputTokens: 12 } }),
      E.toolStart(T0 + 310, 1, "call_1_1", "search_document", { query: "OOM" }, 'search "OOM"'),
    ]);
    const snap = runSnapshot(s, T0 + 500);
    expect(snap.live).toEqual({
      phase: "tool",
      since: T0 + 310,
      turn: 1,
      maxTurns: 4,
      requests: 1,
      toolName: "search_document",
      toolDescribe: 'search "OOM"',
    });
    expect(snap.text).toBe("");

    const abort = new DOMException("This operation was aborted", "AbortError");
    s = more(s, [E.error(T0 + 600, abort.message)]);
    const done = runFinish(s, { error: abort, aborted: true, now: T0 + 650 });
    expect(done.errorCode).toBe("stopped-before-answer");
    expect(done.error).toBeUndefined();
    expect(done.text).toBe("");
    expect(kinds(done.activity)).toEqual(["thinking", "narration", "tool"]);
    expect(done.activity[1]).toMatchObject({ kind: "narration", text: "Searching the log." });
    expect(done.activity[2]).toMatchObject({ kind: "tool", status: "error", endedAt: T0 + 650 });
    expect(done.thinking).toBe("Need to search.");
    expect(done.metrics).toMatchObject({
      stopped: true,
      finishReason: "aborted",
      requests: 1,
      turns: 1,
      endedAt: T0 + 650,
      ttftMs: 100,
    });
    expect(done.metrics.requestLog).toEqual([
      { kind: "turn", startedAt: T0 + 20, firstDeltaAt: T0 + 100, endedAt: T0 + 300, completionTokens: 12 },
    ]);
  });

  it("(7b) Stop while the answer streams keeps the partial text", () => {
    const s = play([
      E.turn(T0 + 10, 1, "final", 1),
      R.start(1, T0 + 20),
      R.delta(1, T0 + 100),
      E.text(T0 + 100, 1, "The first part of the answer"),
    ]);
    const done = runFinish(s, { aborted: true, now: T0 + 300 });
    expect(done.text).toBe("The first part of the answer");
    expect(done.errorCode).toBeUndefined();
    expect(done.metrics).toMatchObject({ stopped: true, finishReason: "aborted", firstTextAt: T0 + 100 });
    // The request that was cut is closed in the log.
    expect(done.metrics.requestLog?.[0]).toMatchObject({ endedAt: T0 + 300, error: true });
  });

  it("(8) error after a tool round: errorCode from the error event, partial text kept through failed retries", () => {
    const search = toolRecord({ id: "call_1_1", turn: 1, name: "search_document", args: { query: "ERROR" }, startedAt: T0 + 410 });
    const serverError = () => new ModelRequestError("Server error: upstream closed", 500);
    let s = play([
      E.turn(T0 + 10, 1, "tools"),
      R.start(1, T0 + 20),
      R.delta(1, T0 + 200),
      R.end(1, T0 + 400, { usage: { outputTokens: 30 } }),
      E.toolStart(T0 + 410, 1, "call_1_1", "search_document", { query: "ERROR" }, 'search "ERROR"'),
      E.toolEnd(T0 + 450, search),
      E.turn(T0 + 460, 2, "tools"),
      R.start(2, T0 + 470),
      R.delta(2, T0 + 600),
      E.text(T0 + 600, 2, "Partial answer: the errors start at"),
      R.end(2, T0 + 800, { error: serverError() }),
      R.start(3, T0 + 1100),
      R.end(3, T0 + 1200, { error: serverError() }),
      R.start(4, T0 + 1800),
    ]);
    const snap = runSnapshot(s, T0 + 1850);
    expect(snap.text).toBe("Partial answer: the errors start at");
    expect(snap.live).toMatchObject({ phase: "waiting", since: T0 + 1800, requests: 4 });
    expect(snap.activity.flatMap((a) => (a.kind === "notice" ? [a.params] : []))).toEqual([{ attempt: 2 }, { attempt: 3 }]);

    s = more(s, [R.end(4, T0 + 1900, { error: serverError() }), E.error(T0 + 1910, "Server error: upstream closed", "server")]);
    // askWithHarness returns a partial result (answered: false) because a tool round already ran.
    const partial = askResult({ text: "", answered: false, turns: 2, steps: [search], finishReason: undefined });
    const done = runFinish(s, { result: partial, aborted: false, now: T0 + 1950 });
    expect(done.errorCode).toBe("server");
    expect(done.error).toBe("Server error: upstream closed");
    expect(done.errorParams).toBeUndefined();
    expect(done.text).toBe("Partial answer: the errors start at");
    expect(done.toolSteps).toEqual([search]);
    expect(done.metrics.finishReason).toBe("error");
    expect(done.metrics.firstTextAt).toBe(T0 + 600);
    expect(done.metrics.requestLog?.map((r) => r.error ?? false)).toEqual([false, true, true, true]);
    expect(kinds(done.activity)).toEqual(["tool", "notice", "notice"]);
  });

  it("(8b) a thrown error maps to its code with the raw detail and params", () => {
    const s = play([E.turn(T0 + 10, 1, "final", 1), R.start(1, T0 + 20)]);
    const error = new ModelRequestError("This model's maximum context length is 4096 tokens.", 400);
    const done = runFinish(s, { error, aborted: false, now: T0 + 100 });
    expect(done.errorCode).toBe("context-overflow");
    expect(done.error).toBe("This model's maximum context length is 4096 tokens.");
    expect(done.errorParams).toEqual({ limit: 4096, status: 400 });
    expect(done.text).toBe("");
    expect(done.metrics).toMatchObject({ finishReason: "error", requests: 1, turns: 1 });
  });

  it("(9) bypass mode with reasoning that was not streamed", () => {
    const plan: DocumentPlan = { ...EMPTY_PLAN, totalDocumentTokens: 5000 };
    const budgetSnapshot: TurnBudgetSnapshot = {
      turn: 1,
      contextTokens: 4096,
      systemTokens: 100,
      inlineDocsTokens: 3700,
      docCardsTokens: 0,
      historyTokens: 100,
      activeToolsTokens: 0,
      standInsTokens: 0,
      totalSentTokens: 3900,
      freeTokens: 196,
      rawDocumentsTokens: 5000,
      savingsPercent: 0,
      tokenScale: 1,
    };
    let s = play([
      { type: "plan", timestamp: T0 + 5, plan, bypassHarness: true },
      E.turn(T0 + 10, 1, "final", 1),
      { type: "token_budget", timestamp: T0 + 11, snapshot: budgetSnapshot },
      R.start(1, T0 + 20),
      R.delta(1, T0 + 500),
      E.text(T0 + 500, 1, "The file has 3 errors."),
      R.end(1, T0 + 900, { usage: { inputTokens: 3900, outputTokens: 9 } }),
      // The reply's reasoning arrives in one piece after the text.
      E.think(T0 + 910, 1, "Count the ERROR lines."),
    ]);
    const snap = runSnapshot(s, T0 + 920);
    expect(snap.text).toBe("The file has 3 errors.");
    expect(snap.thinking).toBe("Count the ERROR lines.");
    expect(snap.isThinking).toBe(false);
    expect(snap.activity).toEqual([
      {
        kind: "thinking",
        id: "think-1-0",
        turn: 1,
        text: "Count the ERROR lines.",
        startedAt: T0 + 910,
        lastDeltaAt: T0 + 910,
        endedAt: T0 + 910,
      },
    ]);
    expect(snap.metrics).toMatchObject({ contextTokens: 4096, finalSentTokens: 3900 });

    const result = askResult({
      text: "The file has 3 errors.",
      thinking: "Count the ERROR lines.",
      bypassed: true,
      plan,
      rawDocumentsTokens: 5000,
      finalSentTokens: 3900,
      savingsPercent: 0,
    });
    s = more(s, [E.complete(T0 + 930, result)]);
    const done = runFinish(s, { result, aborted: false, now: T0 + 950 });
    expect(done).toMatchObject({
      text: "The file has 3 errors.",
      thinking: "Count the ERROR lines.",
      bypassed: true,
      rawDocumentsTokens: 5000,
      finalSentTokens: 3900,
      savingsPercent: 0,
    });
    expect(thinkingSteps(done.activity)).toHaveLength(1);
    expect(done.metrics.thinkingMs).toBeUndefined(); // bulk reasoning has no duration
  });

  it("(9b) bypass mode with reasoning hidden (showThinking off)", () => {
    const result = askResult({ text: "Answer.", thinking: "Hidden reasoning.", bypassed: true });
    const s = play(
      [
        { type: "plan", timestamp: T0 + 5, plan: EMPTY_PLAN, bypassHarness: true },
        E.turn(T0 + 10, 1, "final", 1),
        E.text(T0 + 500, 1, "Answer."),
        E.think(T0 + 910, 1, "Hidden reasoning."),
        E.complete(T0 + 930, result),
      ],
      { showThinking: false },
    );
    expect(runSnapshot(s, T0 + 920).thinking).toBe("");
    const done = runFinish(s, { result, aborted: false, now: T0 + 950 });
    expect(done.thinking).toBeUndefined();
    expect(done.activity).toEqual([]);
    expect(done.bypassed).toBe(true);
  });

  it("(9c) reasoning that only arrives in the result becomes one step after the history notice", () => {
    let s = play([E.turn(T0 + 10, 1, "final", 1), E.text(T0 + 100, 1, "Answer.")], { droppedHistoryPairs: 3 });
    expect(runSnapshot(s, T0 + 100).activity[0]).toMatchObject({
      kind: "notice",
      code: "history-trimmed",
      params: { pairs: 3 },
      turn: 0,
    });
    const result = askResult({ text: "Answer.", thinking: "Because." });
    s = more(s, [E.complete(T0 + 200, result)]);
    const done = runFinish(s, { result, aborted: false, now: T0 + 250 });
    expect(kinds(done.activity)).toEqual(["notice", "thinking"]);
    expect(done.activity[1]).toMatchObject({ id: "think-bulk-1", text: "Because.", startedAt: T0 + 250, endedAt: T0 + 250 });
    expect(done.thinking).toBe("Because.");
    expect(done.metrics.droppedHistoryPairs).toBe(3);
  });

  it("(10) call ids repeated across turns stay separate steps", () => {
    const first = toolRecord({
      id: "call_0",
      turn: 1,
      name: "search_document",
      args: { query: "a" },
      describe: 'search "a"',
      startedAt: T0 + 100,
    });
    const second = toolRecord({
      id: "call_0",
      turn: 2,
      name: "read_document",
      args: { start_line: 1 },
      describe: "read lines 1-20",
      startedAt: T0 + 300,
    });
    let s = play([
      E.turn(T0 + 10, 1, "tools"),
      E.toolStart(T0 + 100, 1, "call_0", "search_document", { query: "a" }, 'search "a"'),
      E.toolEnd(T0 + 150, first),
      E.turn(T0 + 200, 2, "tools"),
      E.toolStart(T0 + 300, 2, "call_0", "read_document", { start_line: 1 }, "read lines 1-20"),
    ]);
    const snap = runSnapshot(s, T0 + 320);
    expect(snap.live).toMatchObject({ phase: "tool", toolName: "read_document", since: T0 + 300, turn: 2 });
    expect(snap.activity[0]).toMatchObject({ status: "done", step: first, endedAt: T0 + 150 });

    const result = askResult({ text: "Done.", turns: 3, steps: [first, second] });
    s = more(s, [
      E.toolEnd(T0 + 350, second),
      E.turn(T0 + 400, 3, "final"),
      E.text(T0 + 500, 3, "Done."),
      E.complete(T0 + 600, result),
    ]);
    const done = runFinish(s, { result, aborted: false, now: T0 + 650 });
    const tools = toolSteps(done.activity);
    expect(tools.map((t) => [t.id, t.turn, t.name, t.status])).toEqual([
      ["tool-0-call_0", 1, "search_document", "done"],
      ["tool-1-call_0", 2, "read_document", "done"],
    ]);
    expect(tools[0]?.step).toBe(first);
    expect(tools[1]?.step).toBe(second);
    expect(done.toolSteps).toEqual([first, second]);
    expect(done.text).toBe("Done.");
  });
});

describe("run accumulator: purity, repetition stop and log cap", () => {
  it("never mutates its input and keeps identity when nothing changes", () => {
    const s = play([E.turn(T0 + 10, 1, "tools"), E.think(T0 + 100, 1, "abc"), E.text(T0 + 200, 1, "Hi")]);
    const before = JSON.stringify(s);
    const next = runOnEvent(s, E.text(T0 + 300, 1, " there"));
    expect(JSON.stringify(s)).toBe(before);
    expect(next).not.toBe(s);
    expect(runOnEvent(s, { type: "coverage_update", timestamp: T0 + 300, coverage: {} })).toBe(s);
    expect(runOnEvent(s, { type: "citations_verified", timestamp: T0 + 300, report: NO_CITATIONS })).toBe(s);
    expect(runOnEvent(s, E.text(T0 + 300, 1, ""))).toBe(s);
    expect(runSnapshot(s, T0 + 400).activity).toBe(s.activity);
    expect(runSnapshot(s, T0 + 400).thinking).toBe("abc");
  });

  it("stops a raw run's looping answer: snapshot flag, one notice, trimmed text, errorCode repetition", () => {
    const loop = "The answer is 42 because of the data. ";
    let s = play([
      E.plan(T0 + 5, true),
      E.turn(T0 + 10, 1, "final", 1),
      R.start(1, T0 + 20),
      R.delta(1, T0 + 100),
      E.text(T0 + 100, 1, "Intro.\n"),
      E.text(T0 + 200, 1, loop.repeat(8)),
    ]);
    expect(runSnapshot(s, T0 + 300).shouldStopForRepetition).toBe(true);
    s = runStopForRepetition(s, T0 + 300);
    expect(runStopForRepetition(s, T0 + 400)).toBe(s); // only once
    expect(runSnapshot(s, T0 + 300).shouldStopForRepetition).toBe(false);

    const done = runFinish(s, { error: new DOMException("Aborted", "AbortError"), aborted: true, now: T0 + 350 });
    expect(done.errorCode).toBe("repetition");
    expect(done.text).toBe("Intro.\nThe answer is 42 because of the data.");
    expect(done.metrics.finishReason).toBe("repetition");
    expect(done.metrics.stopped).toBeUndefined();
    expect(done.activity.at(-1)).toMatchObject({ kind: "notice", code: "repetition-stopped", tone: "warn" });
  });

  it("stops a raw run's looping reasoning and trims it", () => {
    let s = play([
      E.plan(T0 + 5, true),
      E.turn(T0 + 10, 1, "final", 1),
      E.think(T0 + 100, 1, `Let me think. ${"I need to check the file again. ".repeat(10)}`),
    ]);
    expect(runSnapshot(s, T0 + 200).shouldStopForRepetition).toBe(true);
    s = runStopForRepetition(s, T0 + 200);
    const done = runFinish(s, { aborted: true, now: T0 + 250 });
    expect(done.errorCode).toBe("repetition");
    expect(done.text).toBe("");
    expect(done.thinking).toBe("Let me think. I need to check the file again.");
  });

  it("leaves a harness run's loops to the harness: no stop of its own", () => {
    const answer = [
      E.turn(T0 + 10, 1, "final", 1),
      E.text(T0 + 100, 1, "Intro.\n"),
      E.text(T0 + 200, 1, "The answer is 42 because of the data. ".repeat(8)),
    ];
    const reasoning = [E.turn(T0 + 10, 1, "final", 1), E.think(T0 + 100, 1, "I need to check the file again. ".repeat(10))];
    for (const actions of [answer, reasoning]) {
      expect(runSnapshot(play(actions), T0 + 300).shouldStopForRepetition).toBe(false);
      expect(runSnapshot(play([E.plan(T0 + 5, false), ...actions]), T0 + 300).shouldStopForRepetition).toBe(false);
      expect(runSnapshot(play([E.plan(T0 + 5, true), ...actions]), T0 + 300).shouldStopForRepetition).toBe(true);
    }
  });

  it(`keeps at most ${RUN_REQUEST_LOG_CAP} request log entries but counts every request`, () => {
    let s = createRun(OPTS);
    for (let i = 1; i <= 30; i++) {
      s = runOnRequestStart(s, { id: i, kind: i % 2 ? "turn" : "document", now: T0 + i * 10 });
      s = runOnRequestEnd(s, { id: i, now: T0 + i * 10 + 5 });
    }
    expect(s.requests).toHaveLength(RUN_REQUEST_LOG_CAP);
    expect(s.requests[0]?.id).toBe(7);
    const done = runFinish(s, { aborted: false, now: T0 + 1000 });
    expect(done.metrics.requests).toBe(30);
    expect(done.metrics.requestLog).toHaveLength(RUN_REQUEST_LOG_CAP);
    expect(done.errorCode).toBe("no-answer"); // no result at all
  });

  it("a failed whole-document pass is not a turn retry", () => {
    let s = createRun(OPTS);
    s = runOnRequestStart(s, { id: 1, kind: "document", now: T0 + 10 });
    s = runOnRequestEnd(s, { id: 1, now: T0 + 20, error: new Error("chunk failed") });
    s = runOnRequestStart(s, { id: 2, kind: "turn", now: T0 + 30 });
    expect(s.activity).toEqual([]);
    expect(s.activeTurnRequestId).toBe(2);
  });
});

describe("run accumulator: a skill's form", () => {
  const SKILL_CALL = {
    id: "skill_1",
    name: "aggregate_table",
    args: { document_id: "sales", metrics: ["sum:revenue"], filters: [{ column: "region", op: "=", value: "Europe" }] },
  };
  const skillRun = (t: number, over: Partial<Extract<HarnessEvent, { type: "skill_run" }>> = {}): HarnessEvent => ({
    type: "skill_run",
    timestamp: t,
    skill: "table-number",
    picks: { operation: "sum", column: "revenue", filters: ["Europe"] },
    asks: 1,
    outcome: "ran",
    misses: [],
    call: SKILL_CALL,
    ...over,
  });

  it("is a request, not a turn: counted and logged with its usage and speed, never the answer's first token, never retried", () => {
    let s = createRun(OPTS);
    s = runOnRequestStart(s, { id: 1, kind: "form", now: T0 + 10 });
    expect(s.requestCount).toBe(1);
    expect(s.activeTurnRequestId).toBeUndefined();
    s = runOnRequestDelta(s, { id: 1, now: T0 + 20 });
    expect(s.firstTokenAt).toBeUndefined();
    s = runOnTextRetract(s, { id: 1, now: T0 + 25, text: "operation: sum" });
    expect(s.pendingPromotion).toBeUndefined();
    s = runOnRequestEnd(s, {
      id: 1,
      kind: "form",
      now: T0 + 60,
      usage: { inputTokens: 700, outputTokens: 12 },
      providerUsage: { extra: { decode_tokens_per_s: 30, prefill_tokens_per_s: 500 } },
      finish: "stop",
    });
    expect(s.requests).toEqual([
      { id: 1, kind: "form", startedAt: T0 + 10, firstDeltaAt: T0 + 20, endedAt: T0 + 60, promptTokens: 700, completionTokens: 12, decodeTps: 30, prefillTps: 500, finish: "stop" },
    ]);
    // A form that fails is no failed attempt: the turn after it is no retry.
    s = runOnRequestStart(s, { id: 2, kind: "form", now: T0 + 70 });
    s = runOnRequestEnd(s, { id: 2, kind: "form", now: T0 + 80, error: new Error("form failed") });
    expect(s.failedAttempts).toBe(0);
    s = runOnRequestStart(s, { id: 3, kind: "turn", now: T0 + 90 });
    expect(s.activity).toEqual([]);
    expect(s.activeTurnRequestId).toBe(3);
    s = runOnRequestEnd(s, { id: 3, kind: "turn", now: T0 + 150, usage: { inputTokens: 900, outputTokens: 30 } });
    const done = runFinish(s, { result: askResult({ text: "ok", turns: 2, usage: usage(42, 3, 1600) }), aborted: false, now: T0 + 200 });
    expect(done.metrics).toMatchObject({ requests: 3, turns: 2, decodeTps: 30, prefillTps: 500 });
    expect(done.metrics.ttftMs).toBeUndefined();
    expect(done.metrics.requestLog?.map((entry) => entry.kind)).toEqual(["form", "form", "turn"]);
  });

  it("leaves the turn in flight alone: its thinking stays open and it stays the active request", () => {
    const s = play([E.turn(T0 + 5, 1, "tools"), R.start(1, T0 + 6), E.think(T0 + 10, 1, "Let me see")]);
    const form = runOnRequestStart(s, { id: 2, kind: "form", now: T0 + 20 });
    expect(form.activity).toBe(s.activity);
    expect(form.activeTurnRequestId).toBe(1);
    expect(runOnRequestEnd(form, { id: 2, kind: "form", now: T0 + 30, error: new Error("x") }).activeTurnRequestId).toBe(1);
  });

  it("keeps each skill run on the run and shows one notice for it, before the turns; its call is a tool step like any other", () => {
    const step = toolRecord({ id: "skill_1", turn: 1, name: "aggregate_table", args: SKILL_CALL.args });
    const s = play([
      E.plan(T0 + 1, false),
      skillRun(T0 + 50),
      E.turn(T0 + 60, 1, "tools"),
      E.toolStart(T0 + 61, 1, "skill_1", "aggregate_table", SKILL_CALL.args, "aggregate_table sales"),
      E.toolEnd(T0 + 70, step),
      E.turn(T0 + 80, 2, "final"),
      R.start(1, T0 + 81),
      E.text(T0 + 90, 2, "It is 909530."),
    ]);
    const { type: _type, timestamp: _timestamp, ...record } = skillRun(0) as Extract<HarnessEvent, { type: "skill_run" }>;
    expect(s.skills).toEqual([record]);
    expect(kinds(s.activity)).toEqual(["notice", "tool"]);
    expect(s.activity[0]).toMatchObject({
      kind: "notice",
      turn: 0,
      tone: "info",
      code: "skill-form",
      params: { outcome: "ran", operation: "sum", column: "revenue", values: "Europe" },
      text: "Table form: sum of revenue, Europe",
    });
    expect(toolSteps(s.activity)[0]).toMatchObject({ callId: "skill_1", name: "aggregate_table", turn: 1 });
    const done = runFinish(s, { result: askResult({ text: "It is 909530.", turns: 2, steps: [step] }), aborted: false, now: T0 + 200 });
    expect(done.activity.map((item) => item.kind)).toEqual(["notice", "tool"]);
    expect(done.toolSteps?.map((item) => item.id)).toEqual(["skill_1"]);
    // A skipped form warns; one with no fitting operation does not.
    const skipped = runOnEvent(createRun(OPTS), skillRun(T0 + 5, { outcome: "skipped", reason: "missed twice", asks: 2, call: undefined }));
    expect(skipped.activity[0]).toMatchObject({ tone: "warn", params: { outcome: "skipped", reason: "missed twice" } });
    const none = runOnEvent(createRun(OPTS), skillRun(T0 + 5, { outcome: "none", call: undefined }));
    expect(none.activity[0]).toMatchObject({ tone: "info", params: { outcome: "none" } });
  });
});

describe("run accumulator: the harness's stops", () => {
  /** How the adapter's send ends when the harness aborts it to stop the request. */
  const aborted = { error: new DOMException("Aborted", "AbortError"), aborted: true };
  type NoticeActivity = Extract<ActivityStep, { kind: "notice" }>;
  const notices = (steps: ActivityStep[]): NoticeActivity[] => steps.filter((s): s is NoticeActivity => s.kind === "notice");

  it("thinking out of room, then the answer step: the reasoning closes, a notice, the request logged as stopped", () => {
    let s = play([
      E.turn(T0 + 10, 1, "final", 1),
      R.start(1, T0 + 20),
      R.delta(1, T0 + 100),
      E.think(T0 + 100, 1, "Let me look at the error lines first."),
      R.end(1, T0 + 300, aborted),
      E.thinkingStopped(T0 + 300, 1, "budget", true),
    ]);
    expect(thinkingSteps(s.activity)).toHaveLength(1);
    expect(thinkingSteps(s.activity)[0]?.text).toBe("Let me look at the error lines first.");
    expect(thinkingSteps(s.activity)[0]?.endedAt).toBeDefined();
    expect(s.activity.at(-1)).toMatchObject({
      kind: "notice",
      tone: "warn",
      code: "thinking-stopped",
      params: { reason: "budget", answerStep: 1 },
      text: "Thinking ran out of room, so the model answered without it.",
    });
    // Stopped, not failed: the answer step is no retry.
    expect(s.requests[0]).toMatchObject({ finish: "thinking_stopped", endedAt: T0 + 300 });
    expect(s.requests[0]?.error).toBeUndefined();
    expect(s.failedAttempts).toBe(0);

    s = more(s, [R.start(2, T0 + 310), R.delta(2, T0 + 400), E.text(T0 + 400, 1, "The database lost quorum.")]);
    const snap = runSnapshot(s, T0 + 450);
    expect(snap.text).toBe("The database lost quorum.");
    expect(snap.shouldStopForRepetition).toBe(false);
    expect(notices(s.activity).map((n) => n.code)).toEqual(["thinking-stopped"]);
    // The reasoning step stays closed: the answer step thinks no more.
    expect(thinkingSteps(s.activity)[0]?.text).toBe("Let me look at the error lines first.");

    s = more(s, [R.end(2, T0 + 480)]);
    const done = runFinish(s, {
      result: askResult({ text: "The database lost quorum.", usage: usage(40, 2) }),
      aborted: false,
      now: T0 + 500,
    });
    expect(done.errorCode).toBeUndefined();
    expect(done.text).toBe("The database lost quorum.");
    expect(done.metrics.requestLog?.map((entry) => [entry.finish, entry.error])).toEqual([
      ["thinking_stopped", undefined],
      [undefined, undefined],
    ]);
  });

  it("looping thinking keeps its first copy; with no answer step the notice says it was stopped", () => {
    const s = play([
      E.turn(T0 + 10, 1, "tools", 4),
      R.start(1, T0 + 20),
      E.think(T0 + 100, 1, `Let me think. ${"I need to check the file again. ".repeat(10)}`),
      R.end(1, T0 + 300, aborted),
      E.thinkingStopped(T0 + 300, 1, "loop", false),
    ]);
    expect(thinkingSteps(s.activity).map((step) => step.text)).toEqual(["Let me think. I need to check the file again."]);
    expect(s.activity.at(-1)).toMatchObject({
      kind: "notice",
      code: "thinking-stopped",
      params: { reason: "loop", answerStep: 0 },
      text: "Thinking started repeating itself, so it was stopped.",
    });
    expect(runSnapshot(s, T0 + 310).shouldStopForRepetition).toBe(false);
    // The other two cases' English texts.
    const answered = play([E.turn(T0 + 10, 1, "tools", 4), E.think(T0 + 100, 1, "Hmm."), E.thinkingStopped(T0 + 300, 1, "loop", true)]);
    expect(answered.activity.at(-1)).toMatchObject({ text: "Thinking started repeating itself, so the model answered without it." });
    const budget = play([E.turn(T0 + 10, 1, "tools", 4), E.thinkingStopped(T0 + 300, 1, "budget", false)]);
    expect(budget.activity.at(-1)).toMatchObject({ text: "Thinking ran out of room, so it was stopped.", params: { answerStep: 0 } });
  });

  it("text the stopped request wrote stays as narration, out of the answer", () => {
    const s = play([
      E.turn(T0 + 10, 1, "tools", 4),
      R.start(1, T0 + 20),
      R.delta(1, T0 + 100),
      E.text(T0 + 100, 1, "Let me check the logs."),
      R.end(1, T0 + 300, aborted),
      E.thinkingStopped(T0 + 300, 1, "budget", true),
    ]);
    expect(kinds(s.activity)).toEqual(["narration", "notice"]);
    expect(runSnapshot(s, T0 + 310).text).toBe("");
  });

  it("an answer that loops is cut after its first copy, at once, and the harness's result is the answer", () => {
    const loop = "The answer is 42 because of the data. ";
    let s = play([
      E.turn(T0 + 10, 1, "final", 1),
      R.start(1, T0 + 20),
      R.delta(1, T0 + 100),
      E.text(T0 + 100, 1, "Intro.\n"),
      E.text(T0 + 200, 1, loop.repeat(8)),
    ]);
    // Not the Studio's to stop: the harness does.
    expect(runSnapshot(s, T0 + 250).shouldStopForRepetition).toBe(false);
    s = more(s, [R.end(1, T0 + 300, aborted), E.answerStopped(T0 + 300, 1, 44)]);
    expect(runSnapshot(s, T0 + 310).text).toBe("Intro.\nThe answer is 42 because of the data.");
    expect(s.activity.at(-1)).toMatchObject({
      kind: "notice",
      tone: "warn",
      code: "answer-loop-stopped",
      text: "The answer started repeating itself, so it was cut there.",
    });
    expect(s.requests[0]).toMatchObject({ finish: "loop" });
    expect(s.requests[0]?.error).toBeUndefined();

    const done = runFinish(s, {
      result: askResult({ text: "Intro.\nThe answer is 42 because of the data.", finishReason: "loop" }),
      aborted: false,
      now: T0 + 350,
    });
    expect(done.errorCode).toBeUndefined();
    expect(done.text).toBe("Intro.\nThe answer is 42 because of the data.");
    expect(notices(done.activity).map((n) => n.code)).toEqual(["answer-loop-stopped"]);
  });

  it("keeps identity for a stop with nothing to change in the request log", () => {
    const s = play([E.turn(T0 + 10, 1, "final", 1), R.start(1, T0 + 20)]);
    // The request is still open (no end yet): its log entry stays as it is.
    const next = runOnEvent(s, E.answerStopped(T0 + 30, 1, 0));
    expect(next.requests).toBe(s.requests);
  });

  it("cuts a looping answer where the harness cut it, though the delta that completed the loop never streamed", () => {
    // The harness looks for a loop every 32 characters and holds back the delta that completed it:
    // here 7 + 190 characters (checked: no loop), 20 more (not checked), then 18 that complete the
    // sixth copy (checked: a loop, so they are not streamed). Five copies and a part are no loop.
    const loop = "The answer is 42 because of the data. ";
    const s = play([
      E.turn(T0 + 10, 1, "final", 1),
      R.start(1, T0 + 20),
      R.delta(1, T0 + 100),
      E.text(T0 + 100, 1, "Intro.\n"),
      E.text(T0 + 150, 1, loop.repeat(5)),
      E.text(T0 + 200, 1, loop.slice(0, 20)),
      R.end(1, T0 + 300, aborted),
      E.answerStopped(T0 + 300, 1, 44),
    ]);
    expect(runSnapshot(s, T0 + 310).text).toBe("Intro.\nThe answer is 42 because of the data.");
  });

  /** Asks the real harness through the run accumulator, as the state hook does. */
  async function askThrough(model: ModelAdapter): Promise<{ run: RunState; result: AskResult; shown: Array<{ type: string; text: string }> }> {
    let run = createRun({ ...OPTS, startedAt: Date.now(), backend: "openai" });
    const instrumented = instrumentAdapter(
      model,
      createRunRequestListener((update) => {
        run = update(run);
      }),
    );
    const shown: Array<{ type: string; text: string }> = [];
    const result = await askWithHarness({
      store: new MemoryDocumentStore(),
      model: instrumented,
      documentIds: [],
      messages: [{ role: "user", text: "What is the answer?" }],
      onEvent: (ev) => {
        run = runOnEvent(run, ev);
        shown.push({ type: ev.type, text: runSnapshot(run, ev.timestamp).text });
      },
    });
    return { run, result, shown };
  }

  it("end to end: right after the harness cuts a looping answer, the answer shown is the harness's, whatever the deltas", async () => {
    const loop = "The answer is 42 because of the data. ";
    for (const chunkCharacters of [1, 2, 4, 8]) {
      for (let length = 1; length <= 40; length++) {
        const answer = `${"x".repeat(length)}\n${loop.repeat(30)}`;
        const { result, shown } = await askThrough(fakeModel({ plan: { answer: () => answer }, contextTokens: 4096, chunkCharacters }));
        const label = `chunks of ${chunkCharacters}, intro of ${length}`;
        expect(result.finishReason, label).toBe("loop");
        expect(shown.find((at) => at.type === "answer_stopped")?.text, label).toBe(result.text);
      }
    }
  });

  it("thinking that loops with no answer step: the attempt stays narration, the empty reply is nudged, and the nudge's text is the answer", () => {
    // An adapter that cannot switch thinking off: the harness stops only the loop, the request ends
    // with no text, and the loop goes on as after an empty reply: a nudge, and another request.
    let s = play([
      E.turn(T0 + 10, 1, "final", 1),
      R.start(1, T0 + 20),
      R.delta(1, T0 + 100),
      E.think(T0 + 100, 1, `Let me think. ${"I need to check the file again. ".repeat(10)}`),
      R.end(1, T0 + 300, aborted),
      E.thinkingStopped(T0 + 300, 1, "loop", false),
    ]);
    const stopped = {
      kind: "notice",
      code: "thinking-stopped",
      params: { reason: "loop", answerStep: 0 },
      text: "Thinking started repeating itself, so it was stopped.",
    };
    expect(s.activity.at(-1)).toMatchObject(stopped);
    expect(s.requests[0]).toMatchObject({ finish: "thinking_stopped", endedAt: T0 + 300 });
    expect(s.requests[0]?.error).toBeUndefined();
    expect(s.failedAttempts).toBe(0);

    s = more(s, [
      E.nudge(T0 + 301, 1, "no_text"),
      R.start(2, T0 + 310),
      R.delta(2, T0 + 400),
      // Nothing switched thinking off: the nudge's request may think too.
      E.think(T0 + 400, 1, "The log says the primary database lost quorum."),
      E.text(T0 + 500, 1, "The database lost quorum."),
    ]);
    // The stopped request's reasoning keeps its first copy. The nudge's reasoning is a step of its
    // own, and leaves the notice as it was: there was no answer step.
    expect(kinds(s.activity)).toEqual(["thinking", "notice", "notice", "thinking"]);
    expect(thinkingSteps(s.activity).map((step) => step.text)).toEqual([
      "Let me think. I need to check the file again.",
      "The log says the primary database lost quorum.",
    ]);
    const [stop, nudge] = notices(s.activity);
    expect(stop).toMatchObject(stopped);
    expect(stop && noticeMessageKey(stop.code ?? "thinking-stopped", stop.params)).toBe("notices.thinking-stopped.loop.stopped");
    expect(nudge?.code).toBe("nudge-no-text");
    const snap = runSnapshot(s, T0 + 550);
    expect(snap.text).toBe("The database lost quorum.");
    expect(snap.shouldStopForRepetition).toBe(false);

    s = more(s, [R.end(2, T0 + 600, { finish: "stop" })]);
    const done = runFinish(s, {
      result: askResult({ text: "The database lost quorum.", usage: usage(60, 2), finishReason: "stop" }),
      aborted: false,
      now: T0 + 620,
    });
    expect(done.errorCode).toBeUndefined();
    expect(done.text).toBe("The database lost quorum.");
    expect(notices(done.activity).map((n) => n.code)).toEqual(["thinking-stopped", "nudge-no-text"]);
    // The stopped request is logged as stopped, the nudge's as any other.
    expect(done.metrics.requestLog?.map((entry) => [entry.finish, entry.error])).toEqual([
      ["thinking_stopped", undefined],
      ["stop", undefined],
    ]);

    // Text the stopped request wrote before its reasoning looped stays narration, out of the answer.
    const wrote = play([
      E.turn(T0 + 10, 1, "final", 1),
      R.start(1, T0 + 20),
      R.delta(1, T0 + 100),
      E.text(T0 + 100, 1, "I will look at the log."),
      E.think(T0 + 150, 1, "Let me think."),
      R.end(1, T0 + 300, aborted),
      E.thinkingStopped(T0 + 300, 1, "loop", false),
      E.nudge(T0 + 301, 1, "no_text"),
      R.start(2, T0 + 310),
      R.delta(2, T0 + 400),
      E.text(T0 + 400, 1, "The database lost quorum."),
    ]);
    expect(wrote.activity.filter((step) => step.kind === "narration")).toEqual([
      expect.objectContaining({ turn: 1, text: "I will look at the log." }),
    ]);
    expect(runSnapshot(wrote, T0 + 450).text).toBe("The database lost quorum.");
  });

  it("end to end: where thinking cannot be switched off, a loop is stopped, the empty reply nudged, and the nudge's reply is the answer", async () => {
    // The fake loops while it may think, and keeps to `thinking: "off"`, which only the nudge asks
    // for here: its adapter says it cannot switch thinking off, so there is no answer step.
    const looper = fakeModel({ behavior: { thinking: "loop" }, plan: { answer: () => "The answer is 42." }, contextTokens: 4096 });
    const model: ModelAdapter = { ...looper, capabilities: { ...looper.capabilities, switchesThinkingOff: false } };
    const { run, result } = await askThrough(model);
    expect(result.text).toBe("The answer is 42.");
    expect(result.budgetSnapshots[0]?.thinkingBudgetTokens).toBeUndefined();
    const stops = result.events.filter((ev) => ev.type === "thinking_stopped");
    expect(stops).toEqual([expect.objectContaining({ reason: "loop", answerStep: false })]);
    expect(notices(run.activity).map((n) => [n.code, n.params])).toEqual([
      ["thinking-stopped", { reason: "loop", answerStep: 0 }],
      ["nudge-no-text", undefined],
    ]);
    const done = runFinish(run, { result, aborted: false, now: Date.now() });
    expect(done.errorCode).toBeUndefined();
    expect(done.text).toBe("The answer is 42.");
    expect(done.metrics.requestLog?.map((entry) => entry.finish)).toEqual(["thinking_stopped", "stop"]);
    expect(done.metrics.requestLog?.map((entry) => entry.error)).toEqual([undefined, undefined]);
  });

  it("an answer step that thinks all the same: its notice says only that thinking was stopped", () => {
    // The adapter asks for no thinking in the answer step, and the model thinks all the same.
    let s = play([
      E.turn(T0 + 10, 1, "final", 1),
      R.start(1, T0 + 20),
      E.think(T0 + 100, 1, `Let me think. ${"I need to check the file again. ".repeat(10)}`),
      R.end(1, T0 + 300, aborted),
      E.thinkingStopped(T0 + 300, 1, "loop", true),
      R.start(2, T0 + 310),
    ]);
    expect(notices(s.activity)[0]?.params).toEqual({ reason: "loop", answerStep: 1 });
    s = more(s, [E.think(T0 + 400, 1, "The file says 42."), E.text(T0 + 500, 1, "It is 42.")]);
    expect(kinds(s.activity)).toEqual(["thinking", "notice", "thinking"]);
    expect(notices(s.activity)).toEqual([
      expect.objectContaining({
        code: "thinking-stopped",
        params: { reason: "loop", answerStep: 0 },
        text: "Thinking started repeating itself, so it was stopped.",
      }),
    ]);
    // Hidden reasoning is reasoning too.
    const hidden = play(
      [E.turn(T0 + 10, 1, "final", 1), E.thinkingStopped(T0 + 300, 1, "budget", true), E.think(T0 + 400, 1, "Hmm.")],
      { showThinking: false },
    );
    expect(notices(hidden.activity)[0]).toMatchObject({ params: { reason: "budget", answerStep: 0 }, text: "Thinking ran out of room, so it was stopped." });
  });

  it("keeps 'answered without it' for an answer step that writes text only, and for reasoning of a later turn", () => {
    const answered = { code: "thinking-stopped", params: { reason: "budget", answerStep: 1 } };
    const s = play([
      E.turn(T0 + 10, 1, "tools", 4),
      E.think(T0 + 100, 1, "Let me look."),
      E.thinkingStopped(T0 + 300, 1, "budget", true),
      E.text(T0 + 400, 1, "I will search the log."),
      E.think(T0 + 410, 1, "   "),
    ]);
    expect(notices(s.activity)).toEqual([expect.objectContaining(answered)]);
    const later = more(s, [
      E.toolStart(T0 + 500, 1, "c1", "search_document", { query: "error" }, "Searching"),
      E.turn(T0 + 600, 2, "final", 4),
      E.think(T0 + 700, 2, "The search found it."),
    ]);
    expect(notices(later.activity)).toEqual([expect.objectContaining(answered)]);
    // Only the turn's own notices are looked at, even when nothing else stands after them.
    const nextTurn = play([
      E.turn(T0 + 10, 1, "tools", 4),
      E.thinkingStopped(T0 + 300, 1, "budget", true),
      E.nudge(T0 + 400, 1, "malformed_call"),
      E.turn(T0 + 600, 2, "final", 4),
      E.think(T0 + 700, 2, "The search found it."),
    ]);
    expect(notices(nextTurn.activity)[0]).toMatchObject(answered);
  });

  it("end to end: no notice says the model answered without thinking when it thought all the same", async () => {
    const plan = { answer: () => "The answer is 42." };
    // A model that thinks whatever it is asked, so its adapter says it cannot switch thinking off: no
    // answer step; the nudge's request loops again too, and there is no answer.
    const stubborn = await askThrough(fakeModel({ behavior: { thinking: "loop", ignoresThinkingOff: true }, plan, contextTokens: 4096 }));
    const stops = notices(stubborn.run.activity).filter((n) => n.code === "thinking-stopped");
    expect(stops.length).toBeGreaterThan(1);
    expect(stops.map((n) => n.params?.answerStep)).toEqual(stops.map(() => 0));
    // A model that switches it off answers without it, and the notice says so.
    const obedient = await askThrough(fakeModel({ behavior: { thinking: "loop" }, plan, contextTokens: 4096 }));
    expect(obedient.result.text).toBe("The answer is 42.");
    expect(notices(obedient.run.activity)).toEqual([
      expect.objectContaining({ code: "thinking-stopped", params: { reason: "loop", answerStep: 1 } }),
    ]);
  });
});

describe("run accumulator: evidence", () => {
  const coverage: AskResult["coverage"] = {
    log: {
      documentId: "log",
      name: "app.log",
      totalLines: 4_812,
      placement: "card",
      matchedLines: [[100, 140]],
      readLines: [[118, 123]],
      citedLines: [[118, 118]],
    },
  };
  const search = toolRecord({ id: "c1", turn: 1, name: "search_document", args: { document_id: "log", query: "FATAL" } });

  it("records what the reply was based on when the harness returned a result", () => {
    const s = play([E.turn(T0 + 10, 1, "tools"), E.turn(T0 + 200, 2, "final")]);
    const result = askResult({
      text: "The primary failed (app.log L118).",
      turns: 2,
      coverage,
      steps: [search],
      evidence: [{ tool: "search_document", documentId: "log", lines: [[100, 140]] }],
    });
    const done = runFinish(s, { result, aborted: false, now: T0 + 500 });
    expect(done.evidence).toEqual({
      v: 1,
      files: [
        {
          id: "log",
          name: "app.log",
          placement: "card",
          totalLines: 4_812,
          read: [[118, 123]],
          matched: [[100, 140]],
          cited: [[118, 118]],
          seen: 41,
          calls: 1,
          named: true,
        },
      ],
      exact: [],
      maskedRounds: 0,
      outOfSteps: false,
      toolCalls: 1,
    });
    // A partial result (the model failed after tools ran) keeps its evidence too.
    const partial = runFinish(s, { result: askResult({ text: "", answered: false, coverage, steps: [search] }), aborted: false, now: T0 + 500 });
    expect(partial.errorCode).toBe("no-answer");
    expect(partial.evidence?.files[0]?.name).toBe("app.log");
  });

  it("uses the run's question and keepFullRounds setting from createRun (which file was asked about, which masking was routine)", () => {
    const events = [
      { type: "masking_applied", timestamp: T0 + 150, turn: 2, roundsMasked: 1, tokensFreed: 400, keepFullRounds: 0 },
    ] as AskResult["events"];
    const result = askResult({
      text: "Done.",
      turns: 2,
      coverage: { ...coverage, csv: { documentId: "csv", name: "sales.csv", totalLines: 900, placement: "card", matchedLines: [], readLines: [], citedLines: [] } },
      steps: [search],
      evidence: [{ tool: "search_document", documentId: "log", lines: [[100, 140]] }],
      events,
    });
    // The user set keepFullRounds 0: masking every round is what they asked for.
    const routine = play([E.turn(T0 + 10, 1, "tools"), E.turn(T0 + 200, 2, "final")], {
      evidenceContext: { question: "Compare app.log with sales.csv", keepFullRounds: 0 },
    });
    const done = runFinish(routine, { result, aborted: false, now: T0 + 500 }).evidence;
    expect(done?.files.find((f) => f.id === "csv")).toMatchObject({ asked: true });
    expect(done?.files.find((f) => f.id === "log")?.asked).toBe(true);
    expect(done?.trimmedToFit).toBeUndefined();
    // With the default setting (2), masking with 0 full rounds means the context window ran short.
    const tight = runFinish(play([E.turn(T0 + 10, 1, "tools"), E.turn(T0 + 200, 2, "final")]), { result, aborted: false, now: T0 + 500 });
    expect(tight.evidence).toMatchObject({ trimmedToFit: true, maskedRounds: 1 });
    expect(tight.evidence?.files.find((f) => f.id === "csv")?.asked).toBeUndefined();
  });

  it("marks a raw (bypass) run", () => {
    const s = play([E.turn(T0 + 10, 1, "final", 1)]);
    const raw = askResult({
      text: "Answer.",
      bypassed: true,
      coverage: { log: { ...coverage.log!, readLines: [[1, 300]], matchedLines: [], citedLines: [] } },
    });
    expect(runFinish(s, { result: raw, aborted: false, now: T0 + 100 }).evidence).toMatchObject({ raw: true, files: [{ read: [[1, 300]], seen: 300 }] });
  });

  it("omits evidence on a failure without a result, a stop, and a run without files", () => {
    const s = play([E.turn(T0 + 10, 1, "final", 1), R.start(1, T0 + 20)]);
    const failed = runFinish(s, { error: new ModelRequestError("upstream closed", 502), aborted: false, now: T0 + 100 });
    expect(failed.errorCode).toBeDefined();
    expect("evidence" in failed).toBe(false);
    expect("evidence" in runFinish(s, { aborted: true, now: T0 + 100 })).toBe(false);
    expect("evidence" in runFinish(s, { result: askResult({ text: "Hi!" }), aborted: false, now: T0 + 100 })).toBe(false);
  });
});

describe("activity helpers used by the run", () => {
  it("addClosedThinking merges late deltas into the given step and ignores blank text", () => {
    let a = addClosedThinking([], { turn: 1, text: "late ", startedAt: 50, endedAt: 50 });
    const id = a[0]?.id ?? "";
    a = addClosedThinking(a, { turn: 1, text: "reasoning", startedAt: 60, endedAt: 60, mergeIntoStepId: id });
    expect(a).toEqual([{ kind: "thinking", id: "think-1-0", turn: 1, text: "late reasoning", startedAt: 50, lastDeltaAt: 60, endedAt: 60 }]);
    expect(addClosedThinking(a, { turn: 1, text: "  ", startedAt: 70, endedAt: 70 })).toBe(a);
  });

  it("addNarration trims, ignores blank text and closes open reasoning", () => {
    let a: ActivityStep[] = [{ kind: "thinking", id: "think-1-0", turn: 1, text: "x", startedAt: 1, lastDeltaAt: 5 }];
    expect(addNarration(a, 1, "  \n", 9)).toBe(a);
    a = addNarration(a, 1, " Checking. ", 9);
    expect(a).toEqual([
      { kind: "thinking", id: "think-1-0", turn: 1, text: "x", startedAt: 1, lastDeltaAt: 5, endedAt: 5 },
      { kind: "narration", id: "narr-1-1", turn: 1, text: "Checking.", at: 9 },
    ]);
    expect(summarizeActivity(a)).toMatchObject({ narrationCount: 1, noticeCount: 0 });
  });

  it("addNotice dedupes identical keys and reasoningTextOf joins segments, memoized per array", () => {
    const notice = { turn: 0, tone: "info" as const, at: 1, key: "history", code: "history-trimmed" as const, text: "x" };
    const a = addNotice([], notice);
    expect(addNotice(a, notice)).toBe(a);
    const b: ActivityStep[] = [
      { kind: "thinking", id: "t1", turn: 1, text: " one ", startedAt: 0, lastDeltaAt: 0, endedAt: 0 },
      { kind: "narration", id: "n", turn: 1, text: "said", at: 0 },
      { kind: "thinking", id: "t2", turn: 2, text: "two", startedAt: 0, lastDeltaAt: 0 },
    ];
    expect(reasoningTextOf(b)).toBe("one\n\ntwo");
    // Memoized per array (the reducers return a new array on every change): the same array keeps
    // its text even after a step is changed in place, and a new array is computed afresh.
    const last = b[2];
    if (last?.kind !== "thinking") throw new Error("the fixture's last step is reasoning");
    last.text = "changed";
    expect(reasoningTextOf(b)).toBe("one\n\ntwo");
    expect(reasoningTextOf([...b])).toBe("one\n\nchanged");
  });
});

// ---------------------------------------------------------------------------
// instrumentAdapter
// ---------------------------------------------------------------------------

describe("instrumentAdapter", () => {
  function recorder() {
    const log: string[] = [];
    const listener: RunRequestListener = {
      onRequestStart: (i) => log.push(`start ${i.id} ${i.kind} @${i.now}`),
      onRequestDelta: (i) => log.push(`delta ${i.id} @${i.now}`),
      onRequestEnd: (i) =>
        log.push(
          `end ${i.id} ${i.kind} @${i.now}${i.finish ? ` ${i.finish}` : ""}${i.error !== undefined ? " error" : ""}${
            i.aborted ? " aborted" : ""
          }`,
        ),
      onTextRetract: (i) => log.push(`retract ${i.id} ${JSON.stringify(i.text)} @${i.now}`),
    };
    return { log, listener };
  }

  it("forwards every hook untouched and reports request boundaries", async () => {
    const { log, listener } = recorder();
    let t = 100;
    let seen: (SendHooks & TextRetractHooks & { trace?: string }) | undefined;
    const reply: ModelReply = {
      text: "Hi",
      calls: [],
      finishReason: "stop",
      usage: { inputTokens: 5, outputTokens: 2 },
      providerUsage: { extra: { decode_tokens_per_s: 30 } },
    };
    const adapter: ModelAdapter = {
      id: "fake",
      capabilities: { supportsStreaming: true },
      async send(req, hooks) {
        expect(req).toBe(REQUEST);
        seen = hooks as typeof seen;
        t = 150;
        hooks?.onThinking?.("");
        t = 200;
        hooks?.onThinking?.("hmm");
        t = 250;
        hooks?.onText?.("Hi");
        t = 260;
        (hooks as (SendHooks & TextRetractHooks) | undefined)?.onTextRetract?.("Hi");
        t = 300;
        return reply;
      },
    };
    const wrapped = instrumentAdapter(adapter, listener, () => t);
    const controller = new AbortController();
    const got: string[] = [];
    const given: SendHooks & TextRetractHooks & { trace: string } = {
      onThinking: (d) => got.push(`thinking:${d}`),
      onText: (d) => got.push(`text:${d}`),
      onTextRetract: (d) => got.push(`retract:${d}`),
      signal: controller.signal,
      trace: "keep-me",
    };
    const out = await wrapped.send(REQUEST, given);
    expect(out).toBe(reply);
    expect(seen?.signal).toBe(controller.signal);
    expect(seen?.trace).toBe("keep-me");
    expect(got).toEqual(["thinking:", "thinking:hmm", "text:Hi", "retract:Hi"]);
    expect(log).toEqual(["start 1 turn @100", "delta 1 @200", 'retract 1 "Hi" @260', "end 1 turn @300 stop"]);
    expect(wrapped.id).toBe("fake");
    expect(wrapped.capabilities).toBe(adapter.capabilities);
  });

  it("reports a skill's form (purpose \"form\") as a form request, at its start and its end", async () => {
    const { log, listener } = recorder();
    let t = 10;
    const adapter: ModelAdapter = {
      id: "fake",
      capabilities: {},
      async send(request) {
        t = 20;
        if (request.messages.length > 1) throw new Error("boom");
        return { text: "operation: none", calls: [], finishReason: "stop" };
      },
    };
    const wrapped = instrumentAdapter(adapter, listener, () => t);
    const form: ModelRequest = { ...REQUEST, purpose: "form", thinking: "off", temperature: 0 };
    await wrapped.send(form, {});
    await wrapped.send(REQUEST, {});
    await expect(wrapped.send({ ...form, messages: [...form.messages, ...form.messages] }, {})).rejects.toThrow("boom");
    expect(log).toEqual([
      "start 1 form @10",
      "end 1 form @20 stop",
      "start 2 turn @20",
      "end 2 turn @20 stop",
      "start 3 form @20",
      "end 3 form @20 error",
    ]);
  });

  it("wraps only the hooks the caller gave", async () => {
    const { log, listener } = recorder();
    const seen: Array<SendHooks | undefined> = [];
    const adapter: ModelAdapter = {
      id: "fake",
      capabilities: {},
      async send(_r, hooks) {
        seen.push(hooks);
        return { text: "", calls: [] };
      },
    };
    const wrapped = instrumentAdapter(adapter, listener, () => 1);
    const controller = new AbortController();
    await wrapped.send(REQUEST);
    await wrapped.send(REQUEST, { signal: controller.signal });
    expect(seen[0]).toBeUndefined();
    expect(seen[1]?.onText).toBeUndefined();
    expect(seen[1]?.onThinking).toBeUndefined();
    expect(seen[1]?.signal).toBe(controller.signal);
    expect(typeof (seen[1] as TextRetractHooks | undefined)?.onTextRetract).toBe("function");
    expect(log).toEqual(["start 1 turn @1", "end 1 turn @1", "start 2 turn @1", "end 2 turn @1"]);
  });

  it("rethrows failures unchanged and reports them (aborted when the signal fired)", async () => {
    const { log, listener } = recorder();
    const failure = new ModelRequestError("Service unavailable", 503);
    const adapter: ModelAdapter = {
      id: "fake",
      capabilities: {},
      async send(_r, hooks) {
        if (hooks?.signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
        throw failure;
      },
    };
    const wrapped = instrumentAdapter(adapter, listener, () => 7);
    await expect(wrapped.send(REQUEST, {})).rejects.toBe(failure);
    const controller = new AbortController();
    controller.abort();
    await expect(wrapped.send(REQUEST, { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(log).toEqual(["start 1 turn @7", "end 1 turn @7 error", "start 2 turn @7", "end 2 turn @7 error aborted"]);
  });

  it("never lets a listener error break the model call", async () => {
    const boom = (): void => {
      throw new Error("listener bug");
    };
    const listener: RunRequestListener = { onRequestStart: boom, onRequestDelta: boom, onRequestEnd: boom, onTextRetract: boom };
    const adapter: ModelAdapter = {
      id: "fake",
      capabilities: {},
      async send(_r, hooks) {
        hooks?.onText?.("x");
        (hooks as TextRetractHooks | undefined)?.onTextRetract?.("x");
        return { text: "x", calls: [] };
      },
      generateText: async () => "doc",
    };
    const wrapped = instrumentAdapter(adapter, listener);
    await expect(wrapped.send(REQUEST, { onText: () => {} })).resolves.toMatchObject({ text: "x" });
    await expect(wrapped.generateText?.({ system: "s", prompt: "p", maxOutputTokens: 10 })).resolves.toBe("doc");
  });

  it("fills the request log and exact speeds from WebLLM usage.extra", async () => {
    let run = createRun({ ...OPTS, startedAt: 0 });
    let t = 0;
    const replies: ModelReply[] = [
      {
        text: "a",
        calls: [],
        finishReason: "stop",
        usage: { inputTokens: 1000, outputTokens: 200 },
        providerUsage: { extra: { decode_tokens_per_s: 40, prefill_tokens_per_s: 500, e2e_latency_s: 7.2 } },
      },
      {
        text: "b",
        calls: [],
        finishReason: "length",
        usage: { inputTokens: 1200, outputTokens: 100 },
        providerUsage: { extra: { decode_tokens_per_s: 20, prefill_tokens_per_s: 600 } },
      },
    ];
    let next = 0;
    const adapter: ModelAdapter = {
      id: "webllm",
      capabilities: {},
      async send(_r, hooks) {
        t += 100;
        hooks?.onText?.("x");
        t += 1000;
        const reply = replies[next++];
        if (!reply) throw new Error("no more replies");
        return reply;
      },
    };
    const wrapped = instrumentAdapter(
      adapter,
      createRunRequestListener((update) => {
        run = update(run);
      }),
      () => t,
    );
    await wrapped.send(REQUEST, { onText: () => {} });
    await wrapped.send(REQUEST, { onText: () => {} });
    const done = runFinish(run, { result: askResult({ text: "b" }), aborted: false, now: t });
    expect(done.metrics.decodeTps).toBe(30); // (200 + 100) tokens / (5 s + 5 s)
    expect(done.metrics.decodeTpsEstimated).toBeUndefined(); // reported by WebLLM: exact
    expect(done.metrics.prefillTps).toBe(550); // (1000 + 1200) tokens / (2 s + 2 s)
    expect(done.metrics.ttftMs).toBe(100);
    expect(done.metrics.requestLog).toEqual([
      {
        kind: "turn",
        startedAt: 0,
        firstDeltaAt: 100,
        endedAt: 1100,
        promptTokens: 1000,
        completionTokens: 200,
        decodeTps: 40,
        prefillTps: 500,
        finish: "stop",
      },
      {
        kind: "turn",
        startedAt: 1100,
        firstDeltaAt: 1200,
        endedAt: 2200,
        promptTokens: 1200,
        completionTokens: 100,
        decodeTps: 20,
        prefillTps: 600,
        finish: "length",
      },
    ]);
  });

  it("derives decode speed from streaming time when the provider reports none (or garbage)", async () => {
    let run = createRun({ ...OPTS, startedAt: 0 });
    let t = 1000;
    const adapter: ModelAdapter = {
      id: "openai",
      capabilities: {},
      async send(_r, hooks) {
        t = 1200;
        hooks?.onThinking?.("…");
        t = 3200;
        return {
          text: "x",
          calls: [],
          usage: { outputTokens: 100 },
          providerUsage: { extra: { decode_tokens_per_s: 0, prefill_tokens_per_s: Number.NaN } },
        };
      },
    };
    const wrapped = instrumentAdapter(
      adapter,
      createRunRequestListener((update) => {
        run = update(run);
      }),
      () => t,
    );
    await wrapped.send(REQUEST, { onThinking: () => {} });
    const done = runFinish(run, { result: askResult({ text: "x" }), aborted: false, now: t });
    expect(done.metrics.decodeTps).toBe(50); // 100 tokens over 2 s of streaming
    expect(done.metrics.decodeTpsEstimated).toBe(true);
    expect(done.metrics.prefillTps).toBeUndefined();
    expect(done.metrics.requestLog?.[0]).toEqual({
      kind: "turn",
      startedAt: 1000,
      firstDeltaAt: 1200,
      endedAt: 3200,
      completionTokens: 100,
    });
  });

  it("does not report a derived speed from tiny samples", () => {
    let s = play([R.start(1, T0), R.delta(1, T0 + 100), R.end(1, T0 + 400, { usage: { outputTokens: 400 } })]);
    expect(runFinish(s, { result: askResult({ text: "x" }), aborted: false, now: T0 + 500 }).metrics.decodeTps).toBeUndefined();
    s = play([R.start(1, T0), R.delta(1, T0 + 100), R.end(1, T0 + 2100, { usage: { outputTokens: 10 } })]);
    const tiny = runFinish(s, { result: askResult({ text: "x" }), aborted: false, now: T0 + 2200 }).metrics;
    expect(tiny.decodeTps).toBeUndefined();
    expect(tiny.decodeTpsEstimated).toBeUndefined();
  });

  it("flags a derived decode speed as estimated, and only when no request reported an exact one", () => {
    const derived = play([R.start(1, T0), R.delta(1, T0 + 100), R.end(1, T0 + 2100, { usage: { outputTokens: 100 } })]);
    expect(runFinish(derived, { result: askResult({ text: "x" }), aborted: false, now: T0 + 2200 }).metrics).toMatchObject({
      decodeTps: 50,
      decodeTpsEstimated: true,
    });
    // One request with WebLLM's exact speed: the exact totals win and the flag is unset.
    const mixed = more(derived, [
      R.start(2, T0 + 2300),
      R.delta(2, T0 + 2400),
      R.end(2, T0 + 4400, { usage: { outputTokens: 80 }, providerUsage: { extra: { decode_tokens_per_s: 40 } } }),
    ]);
    const exact = runFinish(mixed, { result: askResult({ text: "x" }), aborted: false, now: T0 + 4500 }).metrics;
    expect(exact.decodeTps).toBe(40);
    expect(exact.decodeTpsEstimated).toBeUndefined();
  });

  it("reports generateText as a whole-document pass (with WebLLM's usage report speeds)", async () => {
    let run = createRun({ ...OPTS, startedAt: 0 });
    const calls: string[] = [];
    // WebLLM's onUsage report: usage plus a copy of the raw provider usage (WebLlmUsageReport).
    const report: Partial<ModelUsage> & { providerUsage: Record<string, unknown> } = {
      inputTokens: 500,
      outputTokens: 80,
      providerUsage: { extra: { decode_tokens_per_s: 25, prefill_tokens_per_s: 400 } },
    };
    const adapter: ModelAdapter = {
      id: "fake",
      capabilities: {},
      async send() {
        return { text: "", calls: [] };
      },
      async generateText(req) {
        req.onUsage?.(report);
        req.onTruncated?.();
        return `summary of ${req.prompt}`;
      },
    };
    const wrapped = instrumentAdapter(
      adapter,
      createRunRequestListener((update) => {
        run = update(run);
      }),
      () => 42,
    );
    const text = await wrapped.generateText?.({
      system: "s",
      prompt: "chunk 1",
      maxOutputTokens: 100,
      onUsage: (u) => calls.push(`usage:${u.outputTokens}`),
      onTruncated: () => calls.push("truncated"),
    });
    expect(text).toBe("summary of chunk 1");
    expect(calls).toEqual(["usage:80", "truncated"]);
    expect(run.requests).toEqual([
      {
        id: 1,
        kind: "document",
        startedAt: 42,
        endedAt: 42,
        promptTokens: 500,
        completionTokens: 80,
        decodeTps: 25,
        prefillTps: 400,
        finish: "length",
      },
    ]);
    expect(run.requestCount).toBe(1);
    expect(run.activeTurnRequestId).toBeUndefined();
    const done = runFinish(run, { result: askResult({ text: "ok" }), aborted: false, now: 50 });
    expect(done.metrics).toMatchObject({ decodeTps: 25, prefillTps: 400 });
    expect(done.metrics.decodeTpsEstimated).toBeUndefined();
  });

  it("keeps other members working: WebLLM-like object, class with #private fields, frozen adapter", async () => {
    const { log, listener } = recorder();
    const engine = { loaded: false, thinking: true };
    const webllmLike = {
      id: "webllm:qwen",
      capabilities: { contextTokens: 4096 },
      modelId: "Qwen3.5-2B-q4f16_1-MLC",
      async load(): Promise<void> {
        engine.loaded = true;
      },
      isLoaded(): boolean {
        return engine.loaded;
      },
      getModelId(): string {
        return this.modelId;
      },
      setEnableThinking(on: boolean): void {
        engine.thinking = on;
      },
      async send(_request: ModelRequest): Promise<ModelReply> {
        return { text: this.modelId, calls: [] };
      },
    };
    const web = instrumentAdapter(webllmLike, listener, () => 0);
    await web.load();
    expect(web.isLoaded()).toBe(true);
    expect(web.getModelId()).toBe("Qwen3.5-2B-q4f16_1-MLC");
    web.setEnableThinking(false);
    expect(engine.thinking).toBe(false);
    expect(web.load).toBe(web.load); // bound once, stable identity
    expect(web.capabilities.contextTokens).toBe(4096);
    await expect(web.send(REQUEST)).resolves.toMatchObject({ text: "Qwen3.5-2B-q4f16_1-MLC" });

    class PrivateAdapter implements ModelAdapter {
      readonly id = "private";
      readonly capabilities: ModelCapabilities = {};
      #requests = 0;
      async send(_request: ModelRequest): Promise<ModelReply> {
        this.#requests += 1;
        return { text: "ok", calls: [] };
      }
      async generateText(req: Parameters<GenerateText>[0]): Promise<string> {
        this.#requests += 1;
        return req.prompt;
      }
      count(): number {
        return this.#requests;
      }
    }
    const priv = instrumentAdapter(new PrivateAdapter(), listener, () => 0);
    await priv.send(REQUEST);
    await expect(priv.generateText({ system: "", prompt: "p", maxOutputTokens: 5 })).resolves.toBe("p");
    expect(priv.count()).toBe(2);

    const frozen = Object.freeze({
      id: "frozen",
      capabilities: Object.freeze({}),
      async send(_request: ModelRequest): Promise<ModelReply> {
        return { text: "f", calls: [] };
      },
    });
    const ice = instrumentAdapter(frozen, listener, () => 0);
    await expect(ice.send(REQUEST)).resolves.toMatchObject({ text: "f" });
    expect(ice.id).toBe("frozen");
    expect(log.filter((l) => l.startsWith("start"))).toEqual([
      "start 1 turn @0",
      "start 1 turn @0",
      "start 2 document @0",
      "start 1 turn @0",
    ]);
  });
});

// ---------------------------------------------------------------------------
// OpenAI adapter: retraction hook and model listing codes
// ---------------------------------------------------------------------------

describe("OpenAI adapter: implicit </think> retraction", () => {
  const chunks = [
    'data: {"choices":[{"delta":{"content":"Plan: be brief. "}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"Say hi.</think>\\nHi!"}}]}\n\n',
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
    "data: [DONE]\n\n",
  ];

  function recordingHooks(calls: string[]): SendHooks & TextRetractHooks {
    return {
      onText: (d) => calls.push(`text:${d}`),
      onThinking: (d) => calls.push(`thinking:${d}`),
      onTextRetract: (d) => calls.push(`retract:${d}`),
    };
  }

  it("retracts streamed text before sending it once as reasoning", async () => {
    const adapter = createOpenAiAdapter({ baseUrl: "http://localhost:8080/v1", model: "qwen3.5:0.8b", fetch: sseFetch(chunks) });
    const calls: string[] = [];
    const reply = await adapter.send(REQUEST, recordingHooks(calls));
    expect(calls).toEqual([
      "text:Plan: be brief. ",
      "text:Say hi.",
      "retract:Plan: be brief. Say hi.",
      "thinking:Plan: be brief. Say hi.",
      "text:Hi!",
    ]);
    expect(reply.text).toBe("Hi!");
    expect(reply.thinking).toBe("Plan: be brief. Say hi.");
  });

  it("still retracts (but sends no reasoning) when thinking is disabled", async () => {
    const adapter = createOpenAiAdapter({
      baseUrl: "http://localhost:8080/v1",
      model: "qwen3.5:0.8b",
      enableThinking: false,
      fetch: sseFetch(chunks),
    });
    const calls: string[] = [];
    const reply = await adapter.send(REQUEST, recordingHooks(calls));
    expect(calls).toEqual(["text:Plan: be brief. ", "text:Say hi.", "retract:Plan: be brief. Say hi.", "text:Hi!"]);
    expect(reply.text).toBe("Hi!");
  });
});

describe("listOpenAiModels", () => {
  const respond =
    (body: string, init: ResponseInit = { status: 200 }): typeof fetch =>
    (async () => new Response(body, init)) as typeof fetch;

  it("lists, sorts and de-duplicates ids (OpenAI data[] and Ollama models[]); an empty list is ok", async () => {
    let seenUrl = "";
    let seenAuth: string | undefined;
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seenUrl = String(input);
      seenAuth = (init?.headers as Record<string, string> | undefined)?.Authorization;
      return new Response(JSON.stringify({ data: [{ id: "qwen3.5:2b" }, { id: "llama3.2" }, { id: "qwen3.5:2b" }] }), {
        status: 200,
      });
    }) as typeof fetch;
    await expect(listOpenAiModels({ baseUrl: "http://localhost:11434/v1/", apiKey: " test-key ", fetchImpl })).resolves.toEqual({
      ok: true,
      models: ["llama3.2", "qwen3.5:2b"],
    });
    expect(seenUrl).toBe("http://localhost:11434/v1/models");
    expect(seenAuth).toBe("Bearer test-key");
    await expect(
      listOpenAiModels({
        baseUrl: "http://x",
        fetchImpl: respond(JSON.stringify({ models: [{ name: "gemma3" }, { model: "phi4" }, "tiny"] })),
      }),
    ).resolves.toEqual({ ok: true, models: ["gemma3", "phi4", "tiny"] });
    await expect(listOpenAiModels({ baseUrl: "http://x", fetchImpl: respond('{"data":[]}') })).resolves.toEqual({
      ok: true,
      models: [],
    });
  });

  it("returns a code and the raw detail instead of throwing", async () => {
    await expect(listOpenAiModels({ baseUrl: "  " })).resolves.toMatchObject({ ok: false, code: "missing-url", models: [] });

    const offline = await listOpenAiModels({
      baseUrl: "http://localhost:1234/v1",
      fetchImpl: (async () => {
        throw new TypeError("Failed to fetch");
      }) as typeof fetch,
    });
    expect(offline).toMatchObject({ ok: false, code: "unreachable", models: [] });
    expect(offline.ok ? "" : offline.error).toContain("Failed to fetch");

    const status = (code: number, statusText: string, body = '{"error":"nope"}') =>
      listOpenAiModels({ baseUrl: "http://x/v1", fetchImpl: respond(body, { status: code, statusText }) });
    await expect(status(401, "Unauthorized")).resolves.toEqual({
      ok: false,
      models: [],
      code: "unauthorized",
      status: 401,
      error: 'HTTP 401 Unauthorized: {"error":"nope"}',
    });
    await expect(status(403, "Forbidden")).resolves.toMatchObject({ code: "unauthorized", status: 403 });
    await expect(status(404, "Not Found")).resolves.toMatchObject({ code: "not-found", status: 404 });
    await expect(status(500, "Internal Server Error", "")).resolves.toEqual({
      ok: false,
      models: [],
      code: "http",
      status: 500,
      error: "HTTP 500 Internal Server Error",
    });
    await expect(listOpenAiModels({ baseUrl: "http://x/v1", fetchImpl: respond("<html>Welcome</html>") })).resolves.toMatchObject({
      ok: false,
      code: "bad-response",
      status: 200,
    });
    await expect(listOpenAiModels({ baseUrl: "http://x/v1", fetchImpl: respond('{"object":"list"}') })).resolves.toMatchObject({
      ok: false,
      code: "bad-response",
    });
  });

  it("times out, and honours the caller's abort signal", async () => {
    const hang = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        const fail = () => reject(new DOMException("The operation was aborted.", "AbortError"));
        if (signal?.aborted) fail();
        else signal?.addEventListener("abort", fail, { once: true });
      })) as typeof fetch;
    await expect(listOpenAiModels({ baseUrl: "http://10.0.0.9:8080/v1", timeoutMs: 20, fetchImpl: hang })).resolves.toEqual({
      ok: false,
      models: [],
      code: "timeout",
      error: "No answer from http://10.0.0.9:8080/v1 within 20 ms.",
    });
    const controller = new AbortController();
    controller.abort();
    const aborted = await listOpenAiModels({ baseUrl: "http://x/v1", signal: controller.signal, fetchImpl: hang });
    expect(aborted).toMatchObject({ ok: false, code: "timeout" });
    expect(aborted.ok ? "" : aborted.error).toMatch(/aborted/);
  });
});

// ---------------------------------------------------------------------------
// Errors, tool-call markup, repetition
// ---------------------------------------------------------------------------

describe("chatErrorFromUnknown", () => {
  it("maps model error kinds to chat error codes with params", () => {
    expect(chatErrorFromUnknown(new ModelRequestError("Rate limit reached for requests", 429))).toEqual({
      code: "rate-limited",
      detail: "Rate limit reached for requests",
      params: { status: 429 },
    });
    expect(chatErrorFromUnknown(new ModelRequestError("This model's maximum context length is 4096 tokens.", 400))).toEqual({
      code: "context-overflow",
      detail: "This model's maximum context length is 4096 tokens.",
      params: { limit: 4096, status: 400 },
    });
    expect(chatErrorFromUnknown(new ModelRequestError("Incorrect API key provided", 401)).code).toBe("unauthorized");
    expect(chatErrorFromUnknown(new ModelRequestError("Insufficient credits", 402)).code).toBe("quota");
    expect(chatErrorFromUnknown(new ModelRequestError("Request timeout", 408)).code).toBe("timeout");
    expect(chatErrorFromUnknown(new ModelRequestError("Bad request: unknown parameter", 400)).code).toBe("invalid-request");
    expect(chatErrorFromUnknown(new ModelRequestError("Internal error", 500)).code).toBe("server");
    expect(chatErrorFromUnknown(new ModelRequestError("connect ECONNREFUSED", 0))).toEqual({
      code: "unreachable",
      detail: "connect ECONNREFUSED",
    });
    // A harness "error" event ({ message, kind }).
    expect(chatErrorFromUnknown({ message: "Server overloaded", kind: "server" })).toEqual({
      code: "server",
      detail: "Server overloaded",
    });
  });

  it("recognises a lost WebGPU device even when the adapter called it a server error", () => {
    expect(
      chatErrorFromUnknown(new ModelRequestError("Device was lost: GPU connection lost (reason: unknown)", 500, { kind: "server" })).code,
    ).toBe("gpu-lost");
    expect(chatErrorFromUnknown(new Error("Generation failed", { cause: { name: "DeviceLostError", message: "x" } })).code).toBe(
      "gpu-lost",
    );
    expect(chatErrorFromUnknown({ message: "VK_ERROR_DEVICE_LOST" }).code).toBe("gpu-lost");
  });

  it("handles aborts, timeouts, network TypeErrors and anything else", () => {
    expect(chatErrorFromUnknown(new DOMException("Aborted", "AbortError")).code).toBe("stopped-before-answer");
    expect(chatErrorFromUnknown(new DOMException("Timed out", "TimeoutError")).code).toBe("timeout");
    expect(chatErrorFromUnknown(new TypeError("Failed to fetch"))).toEqual({ code: "unreachable", detail: "Failed to fetch" });
    expect(chatErrorFromUnknown("weird failure")).toEqual({ code: "unknown", detail: "weird failure" });
    expect(chatErrorFromUnknown({ reason: 1 })).toEqual({ code: "unknown", detail: '{"reason":1}' });
    expect(chatErrorFromUnknown(null)).toEqual({ code: "unknown", detail: "" });
  });

  it("reads the app's own code failing to load as app-updated, whatever kind a wrapper gave it", () => {
    const chunk = "Failed to fetch dynamically imported module: https://example.test/assets/demo-Ab12Cd.js";
    // As the import throws it (a bare TypeError would otherwise read as "unreachable").
    expect(chatErrorFromUnknown(new TypeError(chunk))).toEqual({ code: "app-updated", detail: chunk });
    // Wrapped by a model load error: kind "invalid" ("invalid-request" otherwise), the import as `cause`.
    const loadError = new ModelRequestError(`Loading Qwen3-0.6B failed: TypeError: ${chunk}`, 0, {
      kind: "invalid",
      cause: new TypeError(chunk),
    });
    expect(chatErrorFromUnknown(loadError)).toEqual({ code: "app-updated", detail: loadError.message });
    // As the harness's "error" event carries it.
    expect(chatErrorFromUnknown({ message: loadError.message, kind: "invalid" }).code).toBe("app-updated");
    // Only in the cause chain; Firefox and Safari wording.
    expect(chatErrorFromUnknown(new Error("Could not start the demo", { cause: new TypeError(chunk) })).code).toBe("app-updated");
    expect(chatErrorFromUnknown(new TypeError("error loading dynamically imported module: https://example.test/a.js")).code).toBe(
      "app-updated",
    );
    expect(chatErrorFromUnknown(new TypeError("Importing a module script failed.")).code).toBe("app-updated");
    // Other network failures stay network failures.
    expect(chatErrorFromUnknown(new TypeError("NetworkError when attempting to fetch resource.")).code).toBe("unreachable");
  });

  describe("offline", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    // Browsers word a chunk they could not fetch without a network as they word one a deploy
    // removed: offline, it is no update (a reload would show the browser's offline page).
    it("reads the app's own code failing to load as unreachable, in every browser's words and wrapper", () => {
      stubOnLine(false);
      for (const message of [
        "Failed to fetch dynamically imported module: https://example.test/assets/demo-Ab12Cd.js",
        "error loading dynamically imported module: https://example.test/assets/demo-Ab12Cd.js",
        "Importing a module script failed.",
      ]) {
        expect(chatErrorFromUnknown(new TypeError(message)), message).toEqual({ code: "unreachable", detail: message });
        const loadError = new ModelRequestError(`Loading Qwen3-0.6B failed: TypeError: ${message}`, 0, {
          kind: "invalid",
          cause: new TypeError(message),
        });
        expect(chatErrorFromUnknown(loadError).code, message).toBe("unreachable");
        expect(chatErrorFromUnknown({ message: loadError.message, kind: "invalid" }).code, message).toBe("unreachable");
        expect(chatErrorFromUnknown(new Error("Could not start the demo", { cause: new TypeError(message) })).code, message).toBe(
          "unreachable",
        );
      }
      // Everything else reads as it does online.
      expect(chatErrorFromUnknown(new TypeError("Failed to fetch")).code).toBe("unreachable");
      expect(chatErrorFromUnknown(new ModelRequestError("Internal error", 500)).code).toBe("server");
      expect(chatErrorFromUnknown("weird failure").code).toBe("unknown");
    });

    it("is not assumed: a browser that says it is online reads the failure as an app update", () => {
      stubOnLine(true);
      expect(chatErrorFromUnknown(new TypeError("Importing a module script failed.")).code).toBe("app-updated");
    });
  });
});

describe("stripToolCallPayload / isToolCallMarkupOnly", () => {
  it("returns the same string when there is nothing to strip", () => {
    for (const text of [
      "Hello",
      "a < b and c > d",
      "Use the {name} placeholder.",
      'Here is the config:\n```json\n{"timeout": 30}\n```',
      'Config:\n```json\n{"timeout": 3',
      "",
    ]) {
      expect(stripToolCallPayload(text)).toBe(text);
    }
  });

  it("removes tags, partial tags, fenced and raw JSON calls", () => {
    expect(stripToolCallPayload('Let me check.\n<tool_call>{"name": "search_document"')).toBe("Let me check.");
    expect(stripToolCallPayload("Let me check. <tool_c")).toBe("Let me check.");
    expect(
      stripToolCallPayload('Checking.\n<tool_call>{"name":"x","arguments":{}}</tool_call>\nThe answer is X.'),
    ).toBe("Checking.\nThe answer is X.");
    expect(
      stripToolCallPayload('Answer.\n```json\n{"name": "search_document", "arguments": {"query": "x"}}\n```'),
    ).toBe("Answer.");
    expect(stripToolCallPayload('Answer.\n```json\n{"na')).toBe("Answer.");
    expect(stripToolCallPayload('Answer.\n{"name": "read_document", "arguments": {"start_line": 1}}')).toBe("Answer.");
    expect(stripToolCallPayload("Answer.\n{")).toBe("Answer.");
  });

  it("detects answers made only of tool-call markup", () => {
    const call = '<tool_call>{"name": "x", "arguments": {}}</tool_call>';
    expect(isToolCallMarkupOnly(call)).toBe(true);
    expect(isToolCallMarkupOnly(`  ${call}\n${call} `)).toBe(true);
    expect(isToolCallMarkupOnly('<tool_call>{"name": "x"')).toBe(true);
    expect(isToolCallMarkupOnly(`Answer ${call}`)).toBe(false);
    expect(isToolCallMarkupOnly("No markup")).toBe(false);
  });
});

// detectRepetition and trimRepeatedTail are the harness's (keyhole-harness test/repetition.test.ts).
describe("stripToolCallPayload on long texts", () => {
  it("stays linear on long blank runs and long texts (runs on every streaming flush)", () => {
    const blank = " ".repeat(200_000);
    const started = performance.now();
    const openJson = `Config:\n\`\`\`json\n${blank}x`;
    expect(stripToolCallPayload(openJson)).toBe(openJson);
    expect(stripToolCallPayload(`<tool_call>{}</tool_call>${blank}tail`)).toBe(`${blank}tail`);
    expect(stripToolCallPayload(`Answer:\n${blank}{"na`)).toBe("Answer:");
    const prose = Array.from({ length: 4000 }, (_, i) => `Sentence ${i} talks about item ${i * 7}.`).join(" ");
    expect(stripToolCallPayload(prose)).toBe(prose);
    // Quadratic behaviour would take many seconds on these inputs.
    expect(performance.now() - started).toBeLessThan(1500);
  });
});
