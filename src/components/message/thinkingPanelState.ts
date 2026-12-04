/**
 * The thinking panel's behaviour as pure functions (spec §5.4, critique render#8 / ux#8):
 *
 * - **Open / closed state machine** ({@link panelReducer}). The user's choice (`userPref`) is never
 *   reset automatically within a message, so a toggle survives later turns. The panel opens by itself
 *   only while the live step is reasoning and no answer text is visible; it closes by itself **once**
 *   (and never re-opens) when the answer passes about one line or the run ends — unless the user
 *   scrolled, hovered or focused inside the open panel in the last 3 s, in which case the collapse
 *   waits until 3 s after the last interaction.
 * - **Header** ({@link panelHeaderOf}): live status ("Thinking… 3s", the running tool, "Writing the
 *   answer…", waiting) or the finished summary ("Thought for 6.2s", "Worked for 9.1s · 3 tools",
 *   "Reasoning · ~120 tokens"). Nothing else goes in the header (ux#8).
 * - **What to show** ({@link timelineStepsOf}, {@link panelContentOf}).
 *
 * Time always comes in as an argument; nothing here reads the clock.
 */
import type { ToolStepRecord } from "../../harness/types";
import { activityFromLegacyThinking, summarizeActivity, type ActivitySummary } from "../../state/activity";
import type { ActivityStep, MessageMetrics } from "../../state/types";
import type { ToolActivityStep } from "./toolLabels";

/** Interactions inside an open panel postpone its automatic collapse by this long. */
export const INTERACTION_GRACE_MS = 3_000;

/** The answer counts as "past one line" from this many characters (or any line break). */
export const ONE_LINE_CHARS = 80;

// ---------------------------------------------------------------------------
// Open / closed state machine
// ---------------------------------------------------------------------------

/** What the user chose with the header button; `null` = never toggled (automatic behaviour). */
export type PanelPref = "open" | "closed" | null;

/** Inputs from the message, re-sent on every render. */
export type PanelInputs = {
  /** The reply is still generating. */
  readonly live: boolean;
  /** The step in progress is reasoning. */
  readonly liveReasoning: boolean;
  /** The message shows non-whitespace answer text and no tool is running. */
  readonly answerVisible: boolean;
  /** The visible answer is past about one line (≥ {@link ONE_LINE_CHARS} characters or a newline). */
  readonly answerPastLine: boolean;
};

export type PanelState = {
  readonly userPref: PanelPref;
  /** The panel opened by itself (live reasoning, no answer yet). */
  readonly autoOpened: boolean;
  /** The one automatic collapse has happened (or is no longer possible): never auto-open again. */
  readonly autoCollapsed: boolean;
  /** Last scroll / hover / focus change inside the panel. */
  readonly lastInteractionAt: number | null;
  readonly pointerInside: boolean;
  readonly focusInside: boolean;
  readonly inputs: PanelInputs;
};

export type PanelEvent =
  /** New inputs from the message (every render; a no-op when nothing changed). */
  | { type: "sync"; inputs: PanelInputs; now: number }
  /** Header button: flip the visible state and remember it as the user's choice. */
  | { type: "toggle"; now: number }
  /** The user scrolled inside the panel (or used the keyboard / pointer in it). */
  | { type: "interact"; now: number }
  | { type: "pointer"; inside: boolean; now: number }
  | { type: "focus"; inside: boolean; now: number }
  /** Re-check a postponed collapse (scheduled with {@link collapseDelayMs}). */
  | { type: "tick"; now: number };

/** Field-by-field equality of two input snapshots. */
export function panelInputsEqual(a: PanelInputs, b: PanelInputs): boolean {
  return (
    a.live === b.live &&
    a.liveReasoning === b.liveReasoning &&
    a.answerVisible === b.answerVisible &&
    a.answerPastLine === b.answerPastLine
  );
}

function interactedRecently(state: PanelState, now: number): boolean {
  if (state.pointerInside || state.focusInside) return true;
  return state.lastInteractionAt !== null && now - state.lastInteractionAt < INTERACTION_GRACE_MS;
}

/** An automatic collapse is still possible, so interactions inside the panel matter. */
export function isTrackingInteractions(state: PanelState): boolean {
  return state.userPref === null && state.autoOpened && !state.autoCollapsed;
}

function wantsCollapse(inputs: PanelInputs): boolean {
  return inputs.answerPastLine || !inputs.live;
}

/** Apply the automatic rules to `state` at `now` (returns `state` itself when nothing changes). */
function settle(state: PanelState, now: number): PanelState {
  let { autoOpened, autoCollapsed } = state;
  const { live, liveReasoning, answerVisible } = state.inputs;
  if (!autoCollapsed && !autoOpened && live && liveReasoning && !answerVisible) autoOpened = true;
  if (!autoCollapsed && wantsCollapse(state.inputs)) {
    // A panel that never opened by itself closes at once; an open one waits for the user to leave it.
    if (!autoOpened || !interactedRecently(state, now)) autoCollapsed = true;
  }
  if (autoOpened === state.autoOpened && autoCollapsed === state.autoCollapsed) return state;
  return { ...state, autoOpened, autoCollapsed };
}

/** Initial state for a panel that mounts with `inputs` (a finished message starts closed). */
export function createPanelState(inputs: PanelInputs, now: number): PanelState {
  return settle(
    {
      userPref: null,
      autoOpened: false,
      autoCollapsed: false,
      lastInteractionAt: null,
      pointerInside: false,
      focusInside: false,
      inputs,
    },
    now,
  );
}

/** Whether the panel body is shown. */
export function isPanelOpen(state: PanelState): boolean {
  if (state.userPref !== null) return state.userPref === "open";
  return state.autoOpened && !state.autoCollapsed;
}

/** The panel state machine (pure; returns the same object when an event changes nothing). */
export function panelReducer(state: PanelState, event: PanelEvent): PanelState {
  switch (event.type) {
    case "sync":
      return settle(panelInputsEqual(state.inputs, event.inputs) ? state : { ...state, inputs: event.inputs }, event.now);
    case "toggle":
      return { ...state, userPref: isPanelOpen(state) ? "closed" : "open", lastInteractionAt: event.now };
    case "interact":
      return isTrackingInteractions(state) ? { ...state, lastInteractionAt: event.now } : state;
    case "pointer":
      return settle({ ...state, pointerInside: event.inside, lastInteractionAt: event.now }, event.now);
    case "focus":
      return settle({ ...state, focusInside: event.inside, lastInteractionAt: event.now }, event.now);
    case "tick":
      return settle(state, event.now);
    default:
      return state;
  }
}

/**
 * Milliseconds until a postponed automatic collapse may happen (schedule a "tick" then), or null
 * when nothing is waiting — including while the pointer or focus is still inside (their "leave"
 * event re-arms the wait).
 */
export function collapseDelayMs(state: PanelState, now: number): number | null {
  if (state.userPref !== null || state.autoCollapsed || !state.autoOpened) return null;
  if (!wantsCollapse(state.inputs)) return null;
  if (state.pointerInside || state.focusInside) return null;
  if (state.lastInteractionAt === null) return 0;
  return Math.max(0, INTERACTION_GRACE_MS - (now - state.lastInteractionAt));
}

/** True when the visible answer is past about one line: ≥ 80 characters or any line break. */
export function isPastFirstLine(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length >= ONE_LINE_CHARS || trimmed.includes("\n");
}

// ---------------------------------------------------------------------------
// Timeline content
// ---------------------------------------------------------------------------

const EMPTY: ActivityStep[] = [];
const legacyCache = new Map<string, ActivityStep[]>();
const legacyToolCache = new WeakMap<ToolStepRecord[], { thinking: string; steps: ActivityStep[] }>();
const timelineCache = new WeakMap<ActivityStep[], ActivityStep[]>();

/** A finite number or `fallback`. */
function finiteOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/**
 * An old (v1) message that stored `thinking` and `toolSteps` but no timeline: its reasoning as one
 * closed step, then its tool records as finished tool steps (ids are unique per message).
 */
function legacyTimeline(thinking: string, toolSteps: ToolStepRecord[]): ActivityStep[] {
  const cached = legacyToolCache.get(toolSteps);
  if (cached && cached.thinking === thinking) return cached.steps;
  const steps: ActivityStep[] = [...activityFromLegacyThinking(thinking)];
  toolSteps.forEach((record, index) => {
    const startedAt = finiteOr(record.startedAt, 0);
    steps.push({
      kind: "tool",
      id: `tool-legacy-${index}`,
      turn: finiteOr(record.turn, 1),
      callId: typeof record.id === "string" ? record.id : `call_${index + 1}`,
      name: typeof record.name === "string" ? record.name : "",
      describe: typeof record.describe === "string" ? record.describe : "",
      args: record.args && typeof record.args === "object" ? record.args : {},
      startedAt,
      endedAt: startedAt + Math.max(0, finiteOr(record.durationMs, 0)),
      status: record.error ? "error" : "done",
      step: record,
    });
  });
  legacyToolCache.set(toolSteps, { thinking, steps });
  return steps;
}

/**
 * Steps the panel shows: the message's `activity`; for old messages without one, a reasoning step
 * built from the flat `thinking` text plus finished tool steps from the stored `toolSteps` records.
 * The "history-trimmed" notice is left out because the message footer already says how many earlier
 * messages were not sent (spec §5.2). Memoised per array.
 */
export function timelineStepsOf(
  activity: ActivityStep[] | undefined,
  thinking: string | undefined,
  toolSteps?: ToolStepRecord[],
): ActivityStep[] {
  if (activity && activity.length > 0) {
    const cached = timelineCache.get(activity);
    if (cached) return cached;
    const filtered = activity.some((s) => s.kind === "notice" && s.code === "history-trimmed")
      ? activity.filter((s) => !(s.kind === "notice" && s.code === "history-trimmed"))
      : activity;
    timelineCache.set(activity, filtered);
    return filtered;
  }
  const text = thinking?.trim() ?? "";
  if (toolSteps && toolSteps.length > 0) return legacyTimeline(text, toolSteps);
  if (!text) return EMPTY;
  let legacy = legacyCache.get(text);
  if (!legacy) {
    legacy = activityFromLegacyThinking(text);
    if (legacyCache.size > 200) legacyCache.clear();
    legacyCache.set(text, legacy);
  }
  return legacy;
}

const summaryCache = new WeakMap<ActivityStep[], ActivitySummary>();

/** `summarizeActivity(steps)` memoised per array (no `now`: open steps count up to their last delta). */
export function summaryOf(steps: ActivityStep[]): ActivitySummary {
  let summary = summaryCache.get(steps);
  if (!summary) {
    summary = summarizeActivity(steps);
    summaryCache.set(steps, summary);
  }
  return summary;
}

/**
 * What the panel renders: a collapsible "panel" when there is reasoning, a tool call or narration;
 * just the "notes" (notices, as quiet lines) when that is all there is; or "none".
 */
export type PanelContent = "panel" | "notes" | "none";

export function panelContentOf(steps: ActivityStep[]): PanelContent {
  let notes = false;
  for (const step of steps) {
    if (step.kind === "tool" || step.kind === "narration") return "panel";
    if (step.kind === "thinking" && (step.text.trim() !== "" || step.endedAt === undefined)) return "panel";
    if (step.kind === "notice") notes = true;
  }
  return notes ? "notes" : "none";
}

/** A reasoning step that arrived in one piece (no meaningful duration or speed). */
export function isBulkReasoning(step: ActivityStep): boolean {
  return step.kind === "thinking" && step.endedAt !== undefined && step.endedAt <= step.startedAt;
}

/** Time the step stopped moving: reasoning end / last delta, tool end, narration / notice time. */
function stepEnd(step: ActivityStep): number | undefined {
  switch (step.kind) {
    case "thinking":
      return step.endedAt ?? step.lastDeltaAt;
    case "tool":
      return step.endedAt ?? step.startedAt;
    default:
      return step.at;
  }
}

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------

/** What the collapsed header says. Live kinds carry the start time of their leaf timer. */
export type PanelHeader =
  | { kind: "thinking"; since: number }
  | { kind: "tool"; since: number; step: ToolActivityStep }
  | { kind: "answering" }
  | { kind: "waiting"; since: number; afterTool: boolean }
  | { kind: "thought"; ms: number }
  | { kind: "worked"; ms: number | undefined; tools: number }
  | { kind: "bulk"; tokens: number };

export type PanelHeaderInput = {
  steps: ActivityStep[];
  summary: ActivitySummary;
  live: boolean;
  answerVisible: boolean;
  metrics?: MessageMetrics;
};

/** Run start → first answer text (or the end of the run), for "Worked for …". */
export function workedMs(metrics: MessageMetrics | undefined, summary: ActivitySummary): number | undefined {
  if (metrics && Number.isFinite(metrics.startedAt)) {
    const end = metrics.firstTextAt ?? metrics.endedAt ?? summary.lastAt;
    if (end !== undefined && Number.isFinite(end)) return Math.max(0, end - metrics.startedAt);
  }
  if (summary.firstAt !== undefined && summary.lastAt !== undefined) return Math.max(0, summary.lastAt - summary.firstAt);
  return undefined;
}

/** The header for the current state of the run (pure; see {@link PanelHeader}). */
export function panelHeaderOf({ steps, summary, live, answerVisible, metrics }: PanelHeaderInput): PanelHeader {
  const last = steps[steps.length - 1];
  if (live) {
    if (summary.live?.kind === "thinking") return { kind: "thinking", since: summary.live.since };
    if (summary.live?.kind === "tool" && last?.kind === "tool") return { kind: "tool", since: last.startedAt, step: last };
    if (answerVisible) return { kind: "answering" };
    const lastEnd = last ? stepEnd(last) : undefined;
    const since = Math.max(metrics?.startedAt ?? -Infinity, lastEnd ?? -Infinity);
    return { kind: "waiting", since: Number.isFinite(since) ? since : 0, afterTool: last?.kind === "tool" };
  }
  if (summary.toolCount > 0) return { kind: "worked", ms: workedMs(metrics, summary), tools: summary.toolCount };
  const reasoning = steps.filter((s) => s.kind === "thinking" && s.text.trim() !== "");
  if (reasoning.length > 0) {
    if (reasoning.every(isBulkReasoning)) return { kind: "bulk", tokens: summary.approxReasoningTokens };
    return { kind: "thought", ms: summary.reasoningMs };
  }
  return { kind: "worked", ms: workedMs(metrics, summary), tools: 0 };
}
