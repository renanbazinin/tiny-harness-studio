import type { AskResult, HarnessEvent, ToolStepRecord } from "keyhole-harness";
import { estimateTokens } from "keyhole-harness";
import type { ActivityStep, MessageMetrics, NoticeCode } from "./types";

/**
 * Pure reducers that turn the harness event stream into an ordered "activity" timeline for one
 * assistant message: reasoning segments (split per harness turn), tool calls interleaved between
 * them, narration (text the model wrote before a tool call) and short notices (nudge retries,
 * history masking, overflow recovery, thinking or an answer the harness stopped, a skill's form).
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

type ThinkingStopReason = Extract<HarnessEvent, { type: "thinking_stopped" }>["reason"];

/** English fallbacks of a "thinking-stopped" notice, by reason, then by whether the model answered without thinking. */
const THINKING_STOP_TEXT: Record<ThinkingStopReason, { answered: string; stopped: string }> = {
  budget: {
    answered: "Thinking ran out of room, so the model answered without it.",
    stopped: "Thinking ran out of room, so it was stopped.",
  },
  loop: {
    answered: "Thinking started repeating itself, so the model answered without it.",
    stopped: "Thinking started repeating itself, so it was stopped.",
  },
};

function isThinkingStopReason(value: unknown): value is ThinkingStopReason {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(THINKING_STOP_TEXT, value);
}

type SkillRunEvent = Extract<HarnessEvent, { type: "skill_run" }>;

/** The operation a skill's notice names for each aggregate_table metric. */
const SKILL_OPERATIONS: Readonly<Record<string, string>> = { sum: "sum", avg: "average", min: "min", max: "max", count: "count" };
/** The operations, each with its English words (the notice's fallback text). */
const SKILL_OPERATION_TEXT: Readonly<Record<string, string>> = {
  sum: "sum of",
  average: "average of",
  min: "smallest",
  max: "largest",
  count: "count of rows",
};

/** Why the harness skipped a form, and the part of its notice's message key. */
const SKILL_SKIPS: Readonly<Record<string, string>> = {
  "missed twice": "missed-twice",
  unreadable: "unreadable",
  "cut off": "cut-off",
  "too long": "too-long",
  error: "error",
};
/** The same reasons in English (the notice's fallback text). */
const SKILL_SKIP_TEXT: Readonly<Record<string, string>> = {
  "missed twice": "the answers didn't match the table, even when asked again",
  unreadable: "the reply couldn't be read",
  "cut off": "the reply was cut off",
  "too long": "it didn't fit in the context window",
  error: "the request failed",
};

const hasKey = (record: Readonly<Record<string, string>>, key: unknown): key is string =>
  typeof key === "string" && Object.prototype.hasOwnProperty.call(record, key);

/**
 * The params of a skill's notice (see NoticeCode "skill-form"): the outcome; for "ran", what code
 * computed: aggregate_table's operation, its column and the values its "=" filters keep; for
 * "skipped", the harness's reason.
 */
function skillNoticeParams(ev: SkillRunEvent): Record<string, string> {
  if (ev.outcome === "skipped") return { outcome: "skipped", ...(typeof ev.reason === "string" ? { reason: ev.reason } : {}) };
  if (ev.outcome !== "ran") return { outcome: String(ev.outcome) };
  const args = ev.call?.name === "aggregate_table" ? ev.call.args : {};
  const metric = Array.isArray(args.metrics) && typeof args.metrics[0] === "string" ? args.metrics[0] : "";
  const at = metric.indexOf(":");
  const name = at === -1 ? metric : metric.slice(0, at);
  const operation = hasKey(SKILL_OPERATIONS, name) ? SKILL_OPERATIONS[name] : undefined;
  const column = at === -1 ? "" : metric.slice(at + 1);
  const values = (Array.isArray(args.filters) ? args.filters : [])
    .flatMap((filter: unknown) => {
      const { op, value } = (filter ?? {}) as { op?: unknown; value?: unknown };
      return op === "=" && (typeof value === "string" || typeof value === "number") ? [String(value)] : [];
    })
    .join(", ");
  return { outcome: "ran", ...(operation ? { operation } : {}), ...(column ? { column } : {}), ...(values ? { values } : {}) };
}

/** A skill's notice in English (its fallback text): the message `noticeMessageKey` picks for it. */
function skillNoticeText(params: Readonly<Record<string, string>>): string {
  const { outcome, operation, column, values, reason } = params;
  if (outcome === "none") return "Table form: no number from the table fit the question.";
  if (outcome === "skipped" && hasKey(SKILL_SKIP_TEXT, reason)) return `Table form skipped: ${SKILL_SKIP_TEXT[reason]}.`;
  if (outcome === "ran" && hasKey(SKILL_OPERATION_TEXT, operation) && (operation === "count" || column)) {
    const what = operation === "count" ? SKILL_OPERATION_TEXT.count : `${SKILL_OPERATION_TEXT[operation]} ${column}`;
    return `Table form: ${what}${values ? `, ${values}` : ""}`;
  }
  return "Before answering, the model was given a short form to fill in.";
}

/**
 * The message key of a notice: `notices.<code>`. A "thinking-stopped" notice has a message for each
 * case of its params (see NoticeCode): `notices.thinking-stopped.<reason>.answered` when the model
 * answered without thinking (`answerStep` 1), else `….stopped`; the code's own key when the reason
 * is missing or unknown. A "skill-form" notice has one for each outcome:
 * `notices.skill-form.ran.<operation>` (`….values` when filters kept some values; a column is needed
 * but for a count), `notices.skill-form.none` and `notices.skill-form.skipped.<reason>`; the code's
 * own key otherwise. Params are what the notice stored, so a saved chat reads the same.
 */
export function noticeMessageKey(code: NoticeCode, params?: Readonly<Record<string, string | number>>): string {
  const reason = params?.reason;
  if (code === "thinking-stopped" && isThinkingStopReason(reason)) {
    return `notices.thinking-stopped.${reason}.${params?.answerStep === 1 ? "answered" : "stopped"}`;
  }
  if (code === "skill-form") {
    const operation = params?.operation;
    if (params?.outcome === "ran" && hasKey(SKILL_OPERATION_TEXT, operation) && (operation === "count" || params?.column)) {
      return `notices.skill-form.ran.${operation}${params?.values ? ".values" : ""}`;
    }
    if (params?.outcome === "none") return "notices.skill-form.none";
    if (params?.outcome === "skipped" && hasKey(SKILL_SKIPS, reason)) return `notices.skill-form.skipped.${SKILL_SKIPS[reason]}`;
  }
  return `notices.${code}`;
}

/**
 * Reasoning arrived in `turn` after a "thinking-stopped" notice that said the model answered without
 * thinking: the answer step thought all the same (its adapter asked for no thinking, and the model
 * thought regardless). The notice then says only that thinking was stopped. Only notices may stand
 * after it; same array when there is no such notice. A notice without the answer step (`answerStep`
 * 0: the adapter cannot switch thinking off, or the stopped request already asked for none, and the
 * harness nudges instead) already says that, so the reasoning of the request after it changes nothing.
 */
export function applyAnswerStepThinking(steps: ActivityStep[], turn: number): ActivityStep[] {
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    if (step?.kind !== "notice" || step.turn !== turn) return steps;
    if (step.code !== "thinking-stopped") continue;
    const reason = step.params?.reason;
    if (step.params?.answerStep !== 1 || !isThinkingStopReason(reason)) return steps;
    const stopped: NoticeStep = { ...step, text: THINKING_STOP_TEXT[reason].stopped, params: { ...step.params, answerStep: 0 } };
    return [...steps.slice(0, i), stopped, ...steps.slice(i + 1)];
  }
  return steps;
}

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

    case "thinking_stopped": {
      // Out of room or in a loop. With the answer step (an adapter that switches thinking off), the
      // same request goes again without thinking; without it, the reply is empty.
      const answered = ev.answerStep === true;
      return pushNotice(steps, {
        turn: ev.turn,
        tone: "warn",
        text: isThinkingStopReason(ev.reason)
          ? THINKING_STOP_TEXT[ev.reason][answered ? "answered" : "stopped"]
          : "Thinking was stopped.",
        at: ev.timestamp,
        code: "thinking-stopped",
        params: { ...(typeof ev.reason === "string" ? { reason: ev.reason } : {}), answerStep: answered ? 1 : 0 },
      });
    }

    case "answer_stopped":
      return pushNotice(steps, {
        turn: ev.turn,
        tone: "warn",
        text: "The answer started repeating itself, so it was cut there.",
        at: ev.timestamp,
        code: "answer-loop-stopped",
      });

    case "skill_run": {
      // A skill's form, asked before the first turn: one notice for each.
      const params = skillNoticeParams(ev);
      return pushNotice(steps, {
        turn: 0,
        tone: ev.outcome === "skipped" ? "warn" : "info",
        text: skillNoticeText(params),
        at: ev.timestamp,
        code: "skill-form",
        params,
      });
    }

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
