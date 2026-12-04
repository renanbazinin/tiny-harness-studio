import type { AskResult, HarnessEvent, ToolStepRecord } from "../harness/types";
import { estimateTokens } from "../harness/tokens";
import type { ActivityStep, MessageMetrics, NoticeCode } from "./types";

/**
 * Pure reducers that turn the harness event stream into an ordered "activity" timeline for one
 * assistant message: reasoning segments (split per harness turn), tool calls interleaved between
 * them, narration (text the model wrote before a tool call) and short notices (nudge retries,
 * history masking, overflow recovery).
 *
 * Every reducer returns the SAME array reference when nothing changed, so React state updates can
 * be skipped cheaply while tokens stream. Steps already in an array are never mutated.
 *
 * Notices carry a `code` (+ `params`) for the UI to translate; `text` is only an English fallback.
 */

type ThinkingStep = Extract<ActivityStep, { kind: "thinking" }>;
type ToolStep = Extract<ActivityStep, { kind: "tool" }>;
type NoticeStep = Extract<ActivityStep, { kind: "notice" }>;

/** Fields of a notice step that callers provide (`kind` and `id` are assigned by the reducer). */
export type NoticeInput = Omit<NoticeStep, "kind" | "id">;

function isOpenThinking(step: ActivityStep | undefined): step is ThinkingStep {
  return Boolean(step && step.kind === "thinking" && step.endedAt === undefined);
}

/** Close every open reasoning segment (its end is the last reasoning delta). */
export function closeOpenThinking(steps: ActivityStep[]): ActivityStep[] {
  if (!steps.some(isOpenThinking)) return steps;
  return steps.map((s) => (isOpenThinking(s) ? { ...s, endedAt: s.lastDeltaAt } : s));
}

/** Append a reasoning delta for `turn`, starting a new segment when the turn or context changed. */
export function applyThinkingDelta(
  steps: ActivityStep[],
  turn: number,
  delta: string,
  now: number,
): ActivityStep[] {
  if (!delta) return steps;
  const last = steps[steps.length - 1];
  if (isOpenThinking(last) && last.turn === turn) {
    const updated: ThinkingStep = { ...last, text: last.text + delta, lastDeltaAt: now };
    return [...steps.slice(0, -1), updated];
  }
  // Do not open a new segment for pure whitespace (stream filters emit "\n\n" separators).
  if (!delta.trim()) return steps;
  const closed = closeOpenThinking(steps);
  const step: ThinkingStep = {
    kind: "thinking",
    id: `think-${turn}-${closed.length}`,
    turn,
    text: delta.replace(/^\s+/, ""),
    startedAt: now,
    lastDeltaAt: now,
  };
  return [...closed, step];
}

/** Answer text started streaming: any open reasoning segment is over. */
export function applyTextDelta(steps: ActivityStep[]): ActivityStep[] {
  return closeOpenThinking(steps);
}

/**
 * Add reasoning that must not be shown as live: reasoning that arrived after answer text, in one
 * bulk delta (non-streaming replies), or answer text promoted to reasoning after the fact (an
 * implicit `</think>`). The step is closed right away (`endedAt` = `endedAt`). A step whose
 * `startedAt === endedAt` arrived in bulk and has no meaningful duration.
 *
 * With `mergeIntoStepId`, text is appended to that step when it is still the last step (late
 * reasoning streamed in several deltas stays one step; a new step keeps its trailing whitespace so
 * the next delta joins it correctly). Whitespace-only text that would open a new step is ignored
 * (same array returned).
 */
export function addClosedThinking(
  steps: ActivityStep[],
  input: { turn: number; text: string; startedAt: number; endedAt: number; mergeIntoStepId?: string },
): ActivityStep[] {
  if (!input.text) return steps;
  const last = steps[steps.length - 1];
  if (
    input.mergeIntoStepId !== undefined &&
    last?.kind === "thinking" &&
    last.id === input.mergeIntoStepId &&
    last.endedAt !== undefined
  ) {
    const end = Math.max(last.endedAt, input.endedAt);
    const merged: ThinkingStep = { ...last, text: last.text + input.text, lastDeltaAt: end, endedAt: end };
    return [...steps.slice(0, -1), merged];
  }
  if (!input.text.trim()) return steps;
  const text = input.text.replace(/^\s+/, "");
  const closed = closeOpenThinking(steps);
  const startedAt = Math.min(input.startedAt, input.endedAt);
  const step: ThinkingStep = {
    kind: "thinking",
    id: `think-${input.turn}-${closed.length}`,
    turn: input.turn,
    text,
    startedAt,
    lastDeltaAt: input.endedAt,
    endedAt: input.endedAt,
  };
  return [...closed, step];
}

/**
 * Keep visible text the model wrote before a tool call (or in an attempt the harness rejected) in
 * the timeline as a "narration" step, so the answer only holds kept text. Closes open reasoning.
 * Empty / whitespace-only text is ignored (same array returned).
 */
export function addNarration(steps: ActivityStep[], turn: number, text: string, at: number): ActivityStep[] {
  const clean = text.trim();
  if (!clean) return steps;
  const closed = closeOpenThinking(steps);
  return [...closed, { kind: "narration", id: `narr-${turn}-${closed.length}`, turn, text: clean, at }];
}

/**
 * Append a notice (closes open reasoning). When `key` is set and the most recent notice with the
 * same key prefix (text before ":") has the identical key, the repeat is skipped (same array).
 */
export function addNotice(steps: ActivityStep[], notice: NoticeInput): ActivityStep[] {
  return pushNotice(steps, notice);
}

function pushNotice(steps: ActivityStep[], notice: NoticeInput): ActivityStep[] {
  if (notice.key) {
    for (let i = steps.length - 1; i >= 0; i--) {
      const s = steps[i];
      if (s?.kind === "notice" && s.key && s.key.split(":")[0] === notice.key.split(":")[0]) {
        if (s.key === notice.key) return steps; // identical repeated notice
        break;
      }
    }
  }
  const closed = closeOpenThinking(steps);
  return [...closed, { kind: "notice", id: `note-${notice.turn}-${closed.length}`, ...notice }];
}

type NudgeReason = Extract<HarnessEvent, { type: "nudge_retry" }>["reason"];

const NUDGE_TEXT: Record<NudgeReason, string> = {
  empty: "The model returned an empty reply — retried once with a nudge.",
  malformed_call: "The model wrote a malformed tool call — asked it to try again.",
  no_text: "No final answer text yet — asked the model to answer now.",
};

const NUDGE_CODE: Record<NudgeReason, NoticeCode> = {
  empty: "nudge-empty",
  malformed_call: "nudge-malformed",
  no_text: "nudge-no-text",
};

/** Fold one harness event (non-delta) into the timeline. */
export function applyHarnessEvent(steps: ActivityStep[], ev: HarnessEvent): ActivityStep[] {
  switch (ev.type) {
    case "turn_start":
      return closeOpenThinking(steps);

    case "tool_call_start": {
      const closed = closeOpenThinking(steps);
      const step: ToolStep = {
        kind: "tool",
        id: `tool-${closed.length}-${ev.callId}`,
        turn: ev.turn,
        callId: ev.callId,
        name: ev.name,
        describe: ev.describe,
        args: ev.args,
        startedAt: ev.timestamp,
        status: "running",
      };
      return [...closed, step];
    }

    case "tool_call_end": {
      const record: ToolStepRecord = ev.step;
      let idx = -1;
      for (let i = steps.length - 1; i >= 0; i--) {
        const s = steps[i];
        if (s?.kind === "tool" && s.callId === record.id && s.status === "running") {
          idx = i;
          break;
        }
      }
      const status: ToolStep["status"] = record.error ? "error" : "done";
      if (idx === -1) {
        const closed = closeOpenThinking(steps);
        const step: ToolStep = {
          kind: "tool",
          id: `tool-${closed.length}-${record.id}`,
          turn: record.turn,
          callId: record.id,
          name: record.name,
          describe: record.describe,
          args: record.args,
          startedAt: record.startedAt,
          endedAt: ev.timestamp,
          status,
          step: record,
        };
        return [...closed, step];
      }
      const existing = steps[idx] as ToolStep;
      const updated: ToolStep = {
        ...existing,
        describe: record.describe || existing.describe,
        args: record.args ?? existing.args,
        endedAt: ev.timestamp,
        status,
        step: record,
      };
      return [...steps.slice(0, idx), updated, ...steps.slice(idx + 1)];
    }

    case "nudge_retry":
      return pushNotice(steps, {
        turn: ev.turn,
        tone: "warn",
        text: NUDGE_TEXT[ev.reason],
        at: ev.timestamp,
        code: NUDGE_CODE[ev.reason],
      });

    case "masking_applied":
      return pushNotice(steps, {
        turn: ev.turn,
        tone: "info",
        text: `Compressed ${ev.roundsMasked} older tool round${ev.roundsMasked === 1 ? "" : "s"} to stand-ins · freed ~${ev.tokensFreed} tok`,
        at: ev.timestamp,
        key: `mask:${ev.roundsMasked}`,
        code: "masking",
        params: { rounds: ev.roundsMasked, tokens: ev.tokensFreed },
      });

    case "overflow_recovery":
      return pushNotice(steps, {
        turn: ev.turn,
        tone: "warn",
        text: ev.details,
        at: ev.timestamp,
        code: "overflow-recovery",
        params: { strategy: ev.strategy },
      });

    default:
      return steps;
  }
}

/** Close reasoning and settle running tools when the run ends (normally, by error, or by Stop). */
export function finalizeActivity(
  steps: ActivityStep[],
  now: number,
  options: { aborted?: boolean } = {},
): ActivityStep[] {
  let out = closeOpenThinking(steps);
  if (out.some((s) => s.kind === "tool" && s.status === "running")) {
    out = out.map((s) =>
      s.kind === "tool" && s.status === "running"
        ? { ...s, status: options.aborted ? "error" : "done", endedAt: now }
        : s,
    );
  }
  return out;
}

const reasoningTextCache = new WeakMap<ActivityStep[], string>();

/**
 * All reasoning text of a timeline (trimmed segments joined by a blank line) — the flat `thinking`
 * string of a message. Memoized per array, so calling it on every streaming flush is cheap.
 */
export function reasoningTextOf(steps: ActivityStep[]): string {
  const cached = reasoningTextCache.get(steps);
  if (cached !== undefined) return cached;
  const text = steps
    .filter((s): s is ThinkingStep => s.kind === "thinking")
    .map((s) => s.text.trim())
    .filter(Boolean)
    .join("\n\n");
  reasoningTextCache.set(steps, text);
  return text;
}

/** Convert an old message's flat `thinking` string into a single reasoning step (no timing). */
export function activityFromLegacyThinking(thinking: string | undefined, at = 0): ActivityStep[] {
  const text = (thinking ?? "").trim();
  if (!text) return [];
  return [{ kind: "thinking", id: "think-legacy", turn: 1, text, startedAt: at, lastDeltaAt: at, endedAt: at }];
}

export type ActivitySummary = {
  /** Reasoning segments with visible text. */
  reasoningSteps: number;
  toolCount: number;
  toolErrors: number;
  noticeCount: number;
  /** Narration steps (text written before a tool call or in a rejected attempt). */
  narrationCount: number;
  /** Wall time inside reasoning segments (live segments counted up to `now`). */
  reasoningMs: number;
  /** Wall time inside tool calls. */
  toolMs: number;
  reasoningChars: number;
  approxReasoningTokens: number;
  /** What is happening right now, if the timeline has an open step. */
  live:
    | null
    | { kind: "thinking"; since: number; turn: number }
    | { kind: "tool"; since: number; name: string; describe: string };
  /** Overall span of the timeline. */
  firstAt?: number;
  lastAt?: number;
};

/**
 * Counts and timings for a message's activity timeline. Pass `now` while the reply streams so open
 * reasoning / running tools are counted up to the present.
 */
export function summarizeActivity(steps: ActivityStep[] | undefined, now?: number): ActivitySummary {
  const summary: ActivitySummary = {
    reasoningSteps: 0,
    toolCount: 0,
    toolErrors: 0,
    noticeCount: 0,
    narrationCount: 0,
    reasoningMs: 0,
    toolMs: 0,
    reasoningChars: 0,
    approxReasoningTokens: 0,
    live: null,
  };
  if (!steps || steps.length === 0) return summary;

  const reasoningTexts: string[] = [];
  const touch = (t: number | undefined) => {
    if (t === undefined || !Number.isFinite(t) || t <= 0) return;
    summary.firstAt = summary.firstAt === undefined ? t : Math.min(summary.firstAt, t);
    summary.lastAt = summary.lastAt === undefined ? t : Math.max(summary.lastAt, t);
  };

  for (const s of steps) {
    if (s.kind === "thinking") {
      const text = s.text.trim();
      if (text) {
        summary.reasoningSteps += 1;
        summary.reasoningChars += text.length;
        reasoningTexts.push(text);
      }
      const end = s.endedAt ?? (now !== undefined ? Math.max(now, s.lastDeltaAt) : s.lastDeltaAt);
      summary.reasoningMs += Math.max(0, end - s.startedAt);
      touch(s.startedAt);
      touch(s.endedAt ?? s.lastDeltaAt);
      if (s.endedAt === undefined) summary.live = { kind: "thinking", since: s.startedAt, turn: s.turn };
    } else if (s.kind === "tool") {
      summary.toolCount += 1;
      if (s.status === "error") summary.toolErrors += 1;
      const end = s.endedAt ?? now;
      if (end !== undefined) summary.toolMs += Math.max(0, end - s.startedAt);
      touch(s.startedAt);
      touch(s.endedAt);
      if (s.status === "running") {
        summary.live = { kind: "tool", since: s.startedAt, name: s.name, describe: s.describe };
      }
    } else if (s.kind === "narration") {
      summary.narrationCount += 1;
      touch(s.at);
    } else {
      summary.noticeCount += 1;
      touch(s.at);
    }
  }
  // Only the LAST open step is live (earlier open steps would be a reducer bug, but be safe).
  const last = steps[steps.length - 1];
  if (summary.live && last) {
    const lastIsLive =
      (last.kind === "thinking" && last.endedAt === undefined) ||
      (last.kind === "tool" && last.status === "running");
    if (!lastIsLive) summary.live = null;
  }
  summary.approxReasoningTokens = reasoningTexts.length > 0 ? estimateTokens(reasoningTexts.join("\n\n")) : 0;
  return summary;
}

/** Fill final metrics from the harness result (provider usage when available, estimates otherwise). */
export function finalizeMetrics(
  base: MessageMetrics,
  input: {
    endedAt: number;
    text: string;
    thinking?: string;
    activity?: ActivityStep[];
    result?: AskResult;
    stopped?: boolean;
  },
): MessageMetrics {
  const { result } = input;
  const usage = result?.usage;
  const summary = summarizeActivity(input.activity);
  const out: MessageMetrics = { ...base, endedAt: input.endedAt };

  const reportedOut = usage?.outputTokens ?? 0;
  if (reportedOut > 0) {
    out.outputTokens = reportedOut;
    out.outputTokensEstimated = false;
  } else {
    const est = estimateTokens(input.text || "") + (input.thinking ? estimateTokens(input.thinking) : 0);
    if (est > 0) {
      out.outputTokens = est;
      out.outputTokensEstimated = true;
    }
  }

  const reportedThought = usage?.thoughtTokens ?? 0;
  if (reportedThought > 0) {
    out.thoughtTokens = reportedThought;
    out.thoughtTokensEstimated = false;
  } else if (input.thinking && input.thinking.trim()) {
    out.thoughtTokens = estimateTokens(input.thinking);
    out.thoughtTokensEstimated = true;
  }

  if (usage?.inputTokens) out.inputTokens = usage.inputTokens;
  if (usage?.requests) out.requests = usage.requests;
  if (result?.turns) out.turns = result.turns;
  if (result?.finishReason) out.finishReason = result.finishReason;
  if (result?.budget?.contextTokens) out.contextTokens = result.budget.contextTokens;
  if (result?.finalSentTokens) out.finalSentTokens = result.finalSentTokens;
  if (summary.reasoningMs > 0) out.thinkingMs = summary.reasoningMs;
  if (input.stopped) out.stopped = true;
  return out;
}
