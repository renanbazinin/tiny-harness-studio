/**
 * The thinking panel's pure behaviour (spec §5.4, critique render#8 / ux#8, render MISSING IDEAS 5):
 * the open / collapse state machine, the header choice, and what the timeline shows.
 */
import { describe, expect, it } from "vitest";
import {
  collapseDelayMs,
  createPanelState,
  INTERACTION_GRACE_MS,
  isBulkReasoning,
  isPanelOpen,
  isPastFirstLine,
  isTrackingInteractions,
  panelContentOf,
  panelHeaderOf,
  panelReducer,
  summaryOf,
  timelineStepsOf,
  workedMs,
  type PanelInputs,
  type PanelState,
} from "../src/components/message/thinkingPanelState";
import type { ToolStepRecord } from "../src/harness/types";
import type { ActivityStep, MessageMetrics } from "../src/state/types";

const T0 = 1_000_000;

/** Inputs for the phases of a run. */
const REASONING: PanelInputs = { live: true, liveReasoning: true, answerVisible: false, answerPastLine: false };
const TOOL_RUNNING: PanelInputs = { live: true, liveReasoning: false, answerVisible: false, answerPastLine: false };
const ANSWER_FIRST_LINE: PanelInputs = { live: true, liveReasoning: false, answerVisible: true, answerPastLine: false };
const ANSWER_PAST_LINE: PanelInputs = { live: true, liveReasoning: false, answerVisible: true, answerPastLine: true };
const FINISHED: PanelInputs = { live: false, liveReasoning: false, answerVisible: true, answerPastLine: true };

function sync(state: PanelState, inputs: PanelInputs, now: number): PanelState {
  return panelReducer(state, { type: "sync", inputs, now });
}

function toggle(state: PanelState, now: number): PanelState {
  return panelReducer(state, { type: "toggle", now });
}

describe("panel state machine", () => {
  it("starts closed for a finished message and never opens by itself", () => {
    let s = createPanelState(FINISHED, T0);
    expect(isPanelOpen(s)).toBe(false);
    expect(s.autoCollapsed).toBe(true);
    s = sync(s, REASONING, T0 + 10);
    expect(isPanelOpen(s)).toBe(false);
  });

  it("opens by itself only while reasoning is live and no answer is visible", () => {
    expect(isPanelOpen(createPanelState(REASONING, T0))).toBe(true);
    expect(isPanelOpen(createPanelState(TOOL_RUNNING, T0))).toBe(false);
    expect(isPanelOpen(createPanelState({ ...REASONING, answerVisible: true }, T0))).toBe(false);
    // A run that starts with a tool call opens when reasoning starts later.
    let s = createPanelState(TOOL_RUNNING, T0);
    s = sync(s, REASONING, T0 + 500);
    expect(isPanelOpen(s)).toBe(true);
  });

  it("stays open while the answer is within its first line, then collapses once", () => {
    let s = createPanelState(REASONING, T0);
    s = sync(s, TOOL_RUNNING, T0 + 1_000);
    expect(isPanelOpen(s)).toBe(true);
    s = sync(s, ANSWER_FIRST_LINE, T0 + 2_000);
    expect(isPanelOpen(s)).toBe(true);
    s = sync(s, ANSWER_PAST_LINE, T0 + 3_000);
    expect(isPanelOpen(s)).toBe(false);
    expect(s.autoCollapsed).toBe(true);
  });

  it("collapses when the run ends even if the answer is short", () => {
    let s = createPanelState(REASONING, T0);
    s = sync(s, { ...FINISHED, answerPastLine: false }, T0 + 4_000);
    expect(isPanelOpen(s)).toBe(false);
  });

  it("never re-opens after the automatic collapse (a later reasoning turn stays closed)", () => {
    let s = createPanelState(REASONING, T0);
    s = sync(s, ANSWER_PAST_LINE, T0 + 1_000);
    expect(isPanelOpen(s)).toBe(false);
    s = sync(s, REASONING, T0 + 2_000);
    expect(isPanelOpen(s)).toBe(false);
    s = sync(s, TOOL_RUNNING, T0 + 3_000);
    s = sync(s, REASONING, T0 + 4_000);
    expect(isPanelOpen(s)).toBe(false);
  });

  it("keeps the user's toggle across turns and through the end of the run", () => {
    // Closed by the user while reasoning: later reasoning turns do not re-open it.
    let s = createPanelState(REASONING, T0);
    s = toggle(s, T0 + 100);
    expect(s.userPref).toBe("closed");
    expect(isPanelOpen(s)).toBe(false);
    s = sync(s, TOOL_RUNNING, T0 + 1_000);
    s = sync(s, REASONING, T0 + 2_000);
    expect(isPanelOpen(s)).toBe(false);

    // Opened by the user: the answer and the end of the run do not close it.
    let o = createPanelState(TOOL_RUNNING, T0);
    o = toggle(o, T0 + 100);
    expect(o.userPref).toBe("open");
    o = sync(o, REASONING, T0 + 1_000);
    o = sync(o, ANSWER_PAST_LINE, T0 + 20_000);
    o = sync(o, FINISHED, T0 + 30_000);
    o = panelReducer(o, { type: "tick", now: T0 + 60_000 });
    expect(isPanelOpen(o)).toBe(true);
    expect(collapseDelayMs(o, T0 + 60_000)).toBeNull();
  });

  it("toggles from the visible state and re-opens on a second click after the auto-collapse", () => {
    let s = createPanelState(REASONING, T0);
    s = sync(s, FINISHED, T0 + 1_000);
    expect(isPanelOpen(s)).toBe(false);
    s = toggle(s, T0 + 2_000);
    expect(isPanelOpen(s)).toBe(true);
    s = toggle(s, T0 + 3_000);
    expect(isPanelOpen(s)).toBe(false);
  });

  it("postpones the collapse for 3 s after the user scrolled inside the panel", () => {
    let s = createPanelState(REASONING, T0);
    s = panelReducer(s, { type: "interact", now: T0 + 1_000 });
    s = sync(s, ANSWER_PAST_LINE, T0 + 2_000);
    expect(isPanelOpen(s)).toBe(true);
    expect(collapseDelayMs(s, T0 + 2_000)).toBe(INTERACTION_GRACE_MS - 1_000);
    s = panelReducer(s, { type: "tick", now: T0 + 3_999 });
    expect(isPanelOpen(s)).toBe(true);
    s = panelReducer(s, { type: "tick", now: T0 + 4_000 });
    expect(isPanelOpen(s)).toBe(false);
    expect(collapseDelayMs(s, T0 + 4_000)).toBeNull();
  });

  it("does not collapse while the pointer or focus is inside; the wait restarts when it leaves", () => {
    let s = createPanelState(REASONING, T0);
    s = panelReducer(s, { type: "pointer", inside: true, now: T0 + 500 });
    s = sync(s, ANSWER_PAST_LINE, T0 + 10_000);
    expect(isPanelOpen(s)).toBe(true);
    expect(collapseDelayMs(s, T0 + 10_000)).toBeNull();
    s = panelReducer(s, { type: "pointer", inside: false, now: T0 + 11_000 });
    expect(isPanelOpen(s)).toBe(true);
    expect(collapseDelayMs(s, T0 + 11_000)).toBe(INTERACTION_GRACE_MS);
    s = panelReducer(s, { type: "tick", now: T0 + 14_000 });
    expect(isPanelOpen(s)).toBe(false);

    let f = createPanelState(REASONING, T0);
    f = panelReducer(f, { type: "focus", inside: true, now: T0 + 500 });
    f = sync(f, FINISHED, T0 + 20_000);
    expect(isPanelOpen(f)).toBe(true);
    f = panelReducer(f, { type: "focus", inside: false, now: T0 + 21_000 });
    f = panelReducer(f, { type: "tick", now: T0 + 23_999 });
    expect(isPanelOpen(f)).toBe(true);
    f = panelReducer(f, { type: "tick", now: T0 + 24_000 });
    expect(isPanelOpen(f)).toBe(false);
  });

  it("collapses at once when there was no interaction, and old interactions do not count", () => {
    let s = createPanelState(REASONING, T0);
    s = panelReducer(s, { type: "interact", now: T0 + 100 });
    s = sync(s, ANSWER_PAST_LINE, T0 + 10_000);
    expect(isPanelOpen(s)).toBe(false);
  });

  it("ignores scrolling inside the panel when no automatic collapse is pending", () => {
    expect(isTrackingInteractions(createPanelState(REASONING, T0))).toBe(true);
    const closed = createPanelState(FINISHED, T0);
    expect(isTrackingInteractions(closed)).toBe(false);
    expect(panelReducer(closed, { type: "interact", now: T0 + 1 })).toBe(closed);
    const chosen = toggle(createPanelState(REASONING, T0), T0 + 10);
    expect(panelReducer(chosen, { type: "interact", now: T0 + 20 })).toBe(chosen);
  });

  it("returns the same state object when nothing changes", () => {
    const s = createPanelState(REASONING, T0);
    expect(sync(s, { ...REASONING }, T0 + 50)).toBe(s);
    expect(panelReducer(s, { type: "tick", now: T0 + 60 })).toBe(s);
  });
});

describe("isPastFirstLine", () => {
  it("is true from 80 characters or at a line break", () => {
    expect(isPastFirstLine("Short answer.")).toBe(false);
    expect(isPastFirstLine("x".repeat(79))).toBe(false);
    expect(isPastFirstLine("x".repeat(80))).toBe(true);
    expect(isPastFirstLine("Line one\nLine two")).toBe(true);
    expect(isPastFirstLine("  \nshort  ")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Timeline and header
// ---------------------------------------------------------------------------

const START = 5_000_000;

function thinkingStep(id: string, text: string, startedAt: number, endedAt?: number): ActivityStep {
  return endedAt === undefined
    ? { kind: "thinking", id, turn: 1, text, startedAt, lastDeltaAt: startedAt + 100 }
    : { kind: "thinking", id, turn: 1, text, startedAt, lastDeltaAt: endedAt, endedAt };
}

function toolStep(id: string, status: "running" | "done" | "error", startedAt: number, endedAt?: number): Extract<ActivityStep, { kind: "tool" }> {
  return {
    kind: "tool",
    id,
    turn: 1,
    callId: "call_1",
    name: "search_document",
    describe: 'Search prod-outage.log (keywords) for "timeout"',
    args: { document_id: "prod-outage.log-1a2b3c4d", query: "timeout" },
    startedAt,
    ...(endedAt !== undefined ? { endedAt } : {}),
    status,
  };
}

const METRICS: MessageMetrics = { modelLabel: "Qwen 3.5 2B", backend: "webgpu", startedAt: START, firstTextAt: START + 9_100, endedAt: START + 14_000 };

describe("panelHeaderOf", () => {
  it("shows the live step: thinking, a running tool, the answer being written, or waiting", () => {
    const live = [thinkingStep("a", "Let me look.", START + 200)];
    expect(panelHeaderOf({ steps: live, summary: summaryOf(live), live: true, answerVisible: false, metrics: METRICS })).toEqual({
      kind: "thinking",
      since: START + 200,
    });

    const running = [thinkingStep("a", "Search first.", START + 200, START + 1_000), toolStep("b", "running", START + 1_100)];
    const toolHeader = panelHeaderOf({ steps: running, summary: summaryOf(running), live: true, answerVisible: false, metrics: METRICS });
    expect(toolHeader.kind).toBe("tool");
    expect(toolHeader.kind === "tool" ? toolHeader.since : 0).toBe(START + 1_100);

    const afterTool = [thinkingStep("a", "Search first.", START + 200, START + 1_000), toolStep("b", "done", START + 1_100, START + 1_400)];
    expect(panelHeaderOf({ steps: afterTool, summary: summaryOf(afterTool), live: true, answerVisible: false, metrics: METRICS })).toEqual({
      kind: "waiting",
      since: START + 1_400,
      afterTool: true,
    });
    expect(panelHeaderOf({ steps: afterTool, summary: summaryOf(afterTool), live: true, answerVisible: true, metrics: METRICS })).toEqual({
      kind: "answering",
    });

    const afterReasoning = [thinkingStep("a", "Done thinking.", START + 200, START + 900)];
    expect(
      panelHeaderOf({ steps: afterReasoning, summary: summaryOf(afterReasoning), live: true, answerVisible: false, metrics: METRICS }),
    ).toEqual({ kind: "waiting", since: START + 900, afterTool: false });
  });

  it("summarises a finished run: thought for, worked for with tools, or bulk reasoning", () => {
    const reasoning = [thinkingStep("a", "Step one.", START, START + 2_000), thinkingStep("b", "Step two.", START + 3_000, START + 4_200)];
    expect(panelHeaderOf({ steps: reasoning, summary: summaryOf(reasoning), live: false, answerVisible: true, metrics: METRICS })).toEqual({
      kind: "thought",
      ms: 3_200,
    });

    const withTools = [thinkingStep("a", "Search first.", START + 200, START + 1_000), toolStep("b", "done", START + 1_100, START + 1_400)];
    expect(panelHeaderOf({ steps: withTools, summary: summaryOf(withTools), live: false, answerVisible: true, metrics: METRICS })).toEqual({
      kind: "worked",
      ms: 9_100,
      tools: 1,
    });

    const bulk = [thinkingStep("a", "All the reasoning arrived in one piece with the answer.", START + 500, START + 500)];
    const bulkHeader = panelHeaderOf({ steps: bulk, summary: summaryOf(bulk), live: false, answerVisible: true, metrics: METRICS });
    expect(bulkHeader.kind).toBe("bulk");
    expect(bulkHeader.kind === "bulk" ? bulkHeader.tokens : 0).toBeGreaterThan(0);
  });

  it("measures 'worked for' from the start to the first answer text, else to the end", () => {
    const steps = [toolStep("b", "done", START + 1_100, START + 1_400)];
    expect(workedMs(METRICS, summaryOf(steps))).toBe(9_100);
    expect(workedMs({ ...METRICS, firstTextAt: undefined }, summaryOf(steps))).toBe(14_000);
    // Without metrics: the span of the timeline itself.
    expect(workedMs(undefined, summaryOf(steps))).toBe(300);
  });
});

describe("timeline content", () => {
  it("marks single-delta reasoning as bulk (no duration or speed)", () => {
    expect(isBulkReasoning(thinkingStep("a", "x", START, START))).toBe(true);
    expect(isBulkReasoning(thinkingStep("a", "x", START, START + 10))).toBe(false);
    expect(isBulkReasoning(thinkingStep("a", "x", START))).toBe(false);
  });

  it("decides between a panel, quiet notes and nothing", () => {
    const notice: ActivityStep = { kind: "notice", id: "n", turn: 1, tone: "warn", text: "Retried.", at: START, code: "request-retry" };
    expect(panelContentOf([])).toBe("none");
    expect(panelContentOf([notice])).toBe("notes");
    expect(panelContentOf([notice, toolStep("t", "done", START, START + 1)])).toBe("panel");
    expect(panelContentOf([thinkingStep("a", "   ", START, START + 5)])).toBe("none");
    expect(panelContentOf([thinkingStep("a", "", START)])).toBe("panel");
    expect(panelContentOf([{ kind: "narration", id: "r", turn: 1, text: "Let me check.", at: START }])).toBe("panel");
  });

  it("drops the history-trimmed notice (the footer says it) and memoises per array", () => {
    const steps: ActivityStep[] = [
      { kind: "notice", id: "n1", turn: 1, tone: "info", text: "Trimmed.", at: START, code: "history-trimmed", params: { pairs: 2 } },
      thinkingStep("a", "Reasoning.", START, START + 100),
    ];
    const shown = timelineStepsOf(steps, undefined);
    expect(shown.map((s) => s.id)).toEqual(["a"]);
    expect(timelineStepsOf(steps, undefined)).toBe(shown);
    const clean = [thinkingStep("a", "Reasoning.", START, START + 100)];
    expect(timelineStepsOf(clean, undefined)).toBe(clean);
  });

  it("builds steps for old messages from flat reasoning text and stored tool records", () => {
    expect(timelineStepsOf(undefined, undefined)).toEqual([]);
    expect(timelineStepsOf([], "   ")).toEqual([]);
    const legacy = timelineStepsOf(undefined, "Old reasoning.");
    expect(legacy).toHaveLength(1);
    expect(legacy[0]?.kind).toBe("thinking");
    expect(timelineStepsOf(undefined, "Old reasoning.")).toBe(legacy);

    const record: ToolStepRecord = {
      id: "call_1",
      turn: 1,
      name: "read_document",
      args: { document_id: "notes.md-0a1b2c3d", start_line: 1, end_line: 40 },
      describe: "Read notes.md L1-40",
      summary: "40 lines",
      startedAt: START,
      durationMs: 80,
      resultChars: 900,
      resultTokens: 220,
    };
    const records = [record, { ...record, error: "boom" }];
    const steps = timelineStepsOf(undefined, "Old reasoning.", records);
    expect(steps.map((s) => s.kind)).toEqual(["thinking", "tool", "tool"]);
    expect(steps.map((s) => s.id)).toEqual(["think-legacy", "tool-legacy-0", "tool-legacy-1"]);
    const [, done, failed] = steps;
    expect(done?.kind === "tool" ? [done.status, done.endedAt] : null).toEqual(["done", START + 80]);
    expect(failed?.kind === "tool" ? failed.status : null).toBe("error");
    expect(timelineStepsOf(undefined, "Old reasoning.", records)).toBe(steps);
    // A timeline always wins over the legacy fields.
    const activity = [thinkingStep("a", "New.", START, START + 5)];
    expect(timelineStepsOf(activity, "Old reasoning.", records)).toBe(activity);
  });
});
