import { modelErrorOf, safeErrorMessage } from "keyhole-harness";
import { isChunkLoadError, isOffline } from "../lib/appUpdate";
import type {
  AskResult,
  CitationReport,
  GenerateText,
  GenerateTextUsage,
  HarnessEvent,
  ModelAdapter,
  ModelErrorKind,
  ModelReply,
  ModelRequest,
  ModelUsage,
  SendHooks,
  ToolStepRecord,
} from "keyhole-harness";
import {
  addClosedThinking,
  addNarration,
  addNotice,
  applyHarnessEvent,
  applyTextDelta,
  applyThinkingDelta,
  closeOpenThinking,
  finalizeActivity,
  finalizeMetrics,
  reasoningTextOf,
} from "./activity";
import { buildMessageEvidence, type EvidenceContext } from "./evidence";
import type {
  ActivityStep,
  ChatErrorCode,
  MessageEvidence,
  MessageMetrics,
  ModelBackendTab,
  RequestLogEntry,
} from "./types";

/**
 * Run accumulator: the pure, framework-free core that turns one assistant reply — the harness
 * event stream plus the per-request boundaries reported by {@link instrumentAdapter} — into the
 * assistant message the UI shows while it streams ({@link runSnapshot}) and the final message
 * fields ({@link runFinish}).
 *
 * Answer text is not final while streaming. `attemptText` is text of the current model request that
 * can still be replaced; `answerText` is kept text (the harness result once the run completed).
 * - tool_call_start: the attempt's text (minus a trailing tool-call payload) becomes a "narration"
 *   step, whatever `showThinking` is; the answer is cleared and `firstTextAt` reset.
 * - nudge_retry: same (the rejected reply stays visible as narration), plus a coded notice.
 * - a withRetry re-send (a chat-turn request after a failed one): the open reasoning step is closed,
 *   so a retry never appends to it, and a "request-retry" notice is added. The failed attempt's text
 *   stays visible until the re-send streams its first token, then it is dropped (the retry streams
 *   it again); when every retry fails it is kept as the partial answer.
 * - overflow_recovery: the attempt's text is dropped (the request is sent again with less context).
 * - an adapter that re-sends already streamed text as reasoning (OpenAI-compatible servers whose
 *   template opened `<think>` in the prompt) retracts it first (`onTextRetract`); the reasoning step
 *   is back-dated to when that text began, closed, and the text leaves the answer.
 *
 * Every function is pure: time comes in as an argument (`now`), inputs are never mutated and
 * unchanged arrays keep their identity (StrictMode-safe; React can bail out). State and results hold
 * codes (ChatErrorCode, NoticeCode) instead of UI sentences; English strings are only fallbacks or
 * raw details. The only impure exports are {@link instrumentAdapter}, which wraps a live adapter,
 * and the listener {@link createRunRequestListener} builds (it hands updaters to your `apply`).
 *
 * Typical wiring in the hook:
 * ```ts
 * let run = createRun({ startedAt, showThinking, modelLabel, backend, contextTokens, droppedHistoryPairs });
 * const model = instrumentAdapter(adapter, createRunRequestListener((update) => { run = update(run); scheduleFlush(); }));
 * const result = await askWithHarness({ model, onEvent: (ev) => { run = runOnEvent(run, ev); scheduleFlush(); }, ... });
 * // flush: const snap = runSnapshot(run, Date.now()); if (snap.shouldStopForRepetition) { run = runStopForRepetition(run, Date.now()); controller.abort(); }
 * // end:   patch the message with runFinish(run, { result, error, aborted, now: Date.now() })
 * ```
 */

/** Kinds of model requests in a run: a harness chat turn (`send`) or a whole-document pass (`generateText`). */
export type RunRequestKind = RequestLogEntry["kind"];

/** Options for {@link createRun}. */
export type RunOptions = {
  /** When the user sent the message; `ttftMs` and all durations are measured from here. */
  startedAt: number;
  /** Reasoning deltas are recorded only when true (pass the value captured at send time). */
  showThinking: boolean;
  modelLabel: string;
  backend: ModelBackendTab;
  /** Context window of the run (used when the harness never reported a budget). */
  contextTokens?: number;
  /** Earlier user/assistant pairs left out of the history. > 0 adds a "history-trimmed" notice. */
  droppedHistoryPairs?: number;
  /**
   * For the reply's evidence (src/state/evidence.ts): the user's message (which files it asks about)
   * and the run's "keep full rounds" setting (which masking was routine).
   */
  evidenceContext?: EvidenceContext;
};

/** One request in the run log. `id` links {@link instrumentAdapter} callbacks; it is dropped from MessageMetrics. */
export type RunRequest = RequestLogEntry & { id: number };

/** Totals behind `decodeTps` / `prefillTps`, accumulated as requests end (independent of the capped log). */
export type RunSpeedTotals = {
  /** Completion tokens of requests whose provider reported a decode speed, and their decode time (s). */
  exactDecodeTokens: number;
  exactDecodeSeconds: number;
  /** Prompt tokens of requests whose provider reported a prefill speed, and their prefill time (s). */
  exactPrefillTokens: number;
  exactPrefillSeconds: number;
  /** Fallback: completion tokens and (endedAt − firstDeltaAt) of streamed requests without exact speeds. */
  fallbackTokens: number;
  fallbackMs: number;
};

/** The accumulator. Treat it as opaque and immutable: only update it through the `run*` functions. */
export type RunState = {
  readonly startedAt: number;
  readonly showThinking: boolean;
  readonly modelLabel: string;
  readonly backend: ModelBackendTab;
  readonly contextTokens?: number;
  readonly droppedHistoryPairs?: number;
  readonly evidenceContext?: EvidenceContext;

  /** Harness turn in progress (0 before the first turn_start). */
  readonly turn: number;
  readonly maxTurns?: number;
  readonly phase?: "tools" | "final";

  /** Kept answer text (the harness result after `complete`). */
  readonly answerText: string;
  /** Text of the current request that may still be replaced (narration, retry, retraction). */
  readonly attemptText: string;
  /**
   * `attemptText` belongs to a failed request that is being sent again: it stays visible (and is the
   * partial answer if every retry fails) until the re-sent request streams, then it is dropped.
   */
  readonly attemptStale: boolean;
  /** First text delta of the current attempt (also the start of text promoted to reasoning). */
  readonly attemptStartedAt?: number;
  /** First visible character of the answer currently shown (reset when that text is moved out). */
  readonly firstTextAt?: number;
  readonly firstThinkingAt?: number;
  /** First streamed token of any kind (reasoning or text), from any request. */
  readonly firstTokenAt?: number;
  /** Start of the current "waiting" period (shown as a live timer before the first token). */
  readonly idleSince: number;

  readonly activity: ActivityStep[];
  /** Late (after-text) reasoning step that following late deltas are merged into. */
  readonly lateThinkingStepId?: string;
  /** Text the adapter just retracted; the matching reasoning delta becomes a back-dated closed step. */
  readonly pendingPromotion?: { readonly text: string; readonly startedAt: number; readonly at: number };

  /** Most recent requests (at most {@link RUN_REQUEST_LOG_CAP}). */
  readonly requests: RunRequest[];
  /** Requests started so far (chat turns + whole-document passes). */
  readonly requestCount: number;
  /** Chat-turn request currently in flight (instrumented runs only). */
  readonly activeTurnRequestId?: number;
  /** Consecutive failed chat-turn requests (a following request is a withRetry re-send). */
  readonly failedAttempts: number;
  readonly speed: RunSpeedTotals;

  readonly bypassed?: boolean;
  readonly rawDocumentsTokens?: number;
  /** Latest token_budget snapshot (fallback metrics when the run fails before a result). */
  readonly lastBudget?: {
    readonly contextTokens: number;
    readonly totalSentTokens: number;
    readonly savingsPercent: number;
    readonly rawDocumentsTokens: number;
  };
  /** Last harness "error" event (its partial result is not kept: it references the event list). */
  readonly errorEvent?: { readonly message: string; readonly kind?: ModelErrorKind; readonly at: number };
  /** A "complete" event arrived. */
  readonly completed: boolean;
  /** {@link runStopForRepetition} was applied (the hook aborted the run). */
  readonly repetitionStopped: boolean;
};

/** Request log entries kept per message. */
export const RUN_REQUEST_LOG_CAP = 24;

/** Text streaming at least this long without a tool call counts as the answer (panel auto-collapse). */
const ANSWER_SETTLE_MS = 600;
/** The derived (non-provider) decode speed needs at least this much streaming time and tokens. */
const MIN_FALLBACK_WINDOW_MS = 500;
const MIN_FALLBACK_TOKENS = 16;

const EMPTY_SPEED: RunSpeedTotals = {
  exactDecodeTokens: 0,
  exactDecodeSeconds: 0,
  exactPrefillTokens: 0,
  exactPrefillSeconds: 0,
  fallbackTokens: 0,
  fallbackMs: 0,
};

// ---------------------------------------------------------------------------
// Creating a run and folding harness events
// ---------------------------------------------------------------------------

/** Start a run for one assistant reply. */
export function createRun(opts: RunOptions): RunState {
  const pairs =
    opts.droppedHistoryPairs !== undefined && Number.isFinite(opts.droppedHistoryPairs) && opts.droppedHistoryPairs > 0
      ? Math.floor(opts.droppedHistoryPairs)
      : 0;
  const activity: ActivityStep[] =
    pairs > 0
      ? addNotice([], {
          turn: 0,
          tone: "info",
          at: opts.startedAt,
          key: "history",
          code: "history-trimmed",
          params: { pairs },
          text: `${pairs} earlier message pair${pairs === 1 ? "" : "s"} did not fit the context window and ${pairs === 1 ? "was" : "were"} not sent.`,
        })
      : [];
  return {
    startedAt: opts.startedAt,
    showThinking: opts.showThinking,
    modelLabel: opts.modelLabel,
    backend: opts.backend,
    ...(opts.contextTokens !== undefined && opts.contextTokens > 0 ? { contextTokens: opts.contextTokens } : {}),
    ...(pairs > 0 ? { droppedHistoryPairs: pairs } : {}),
    ...(opts.evidenceContext ? { evidenceContext: opts.evidenceContext } : {}),
    turn: 0,
    answerText: "",
    attemptText: "",
    attemptStale: false,
    idleSince: opts.startedAt,
    activity,
    requests: [],
    requestCount: 0,
    failedAttempts: 0,
    speed: EMPTY_SPEED,
    completed: false,
    repetitionStopped: false,
  };
}

/** Fields that end the current attempt (its text was moved out or dropped). */
function clearedAttempt(
  state: RunState,
): Pick<
  RunState,
  "attemptText" | "attemptStale" | "attemptStartedAt" | "firstTextAt" | "pendingPromotion" | "lateThinkingStepId"
> {
  return {
    attemptText: "",
    attemptStale: false,
    attemptStartedAt: undefined,
    firstTextAt: state.answerText.trim() ? state.firstTextAt : undefined,
    pendingPromotion: undefined,
    lateThinkingStepId: undefined,
  };
}

/** The re-sent request streams: drop the failed attempt's text (see `attemptStale`). */
function dropStaleAttempt(state: RunState): RunState {
  return state.attemptStale ? { ...state, ...clearedAttempt(state) } : state;
}

/** Move the attempt's visible text (minus a trailing tool-call payload) into a narration step. */
function narrate(state: RunState, activity: ActivityStep[], turn: number, now: number): ActivityStep[] {
  if (!state.attemptText) return activity;
  return addNarration(activity, turn, stripToolCallPayload(state.attemptText), state.attemptStartedAt ?? now);
}

function minDefined(a: number | undefined, b: number): number {
  return a === undefined ? b : Math.min(a, b);
}

/**
 * Fold one harness event into the run. `now` defaults to the event's timestamp (both come from the
 * same clock in the app; fixtures can rely on timestamps alone).
 */
export function runOnEvent(state: RunState, ev: HarnessEvent, now: number = ev.timestamp): RunState {
  switch (ev.type) {
    case "thinking_delta":
      return onThinkingDelta(state, ev.turn, ev.delta, now);

    case "text_delta":
      return onTextDelta(state, ev.delta, now);

    case "turn_start": {
      // Text left over from the previous turn is not the answer (the harness only starts a new turn
      // after tool calls); keep it visible as narration.
      const activity = applyHarnessEvent(narrate(state, state.activity, state.turn, now), ev);
      return {
        ...state,
        ...clearedAttempt(state),
        activity,
        turn: ev.turn,
        maxTurns: ev.maxTurns,
        phase: ev.phase,
        idleSince: now,
        failedAttempts: 0,
      };
    }

    case "tool_call_start": {
      const activity = applyHarnessEvent(narrate(state, state.activity, ev.turn, now), ev);
      return { ...state, ...clearedAttempt(state), activity };
    }

    case "tool_call_end": {
      const activity = applyHarnessEvent(state.activity, ev);
      return activity === state.activity ? state : { ...state, activity, idleSince: now };
    }

    case "nudge_retry": {
      // The harness rejected the reply (empty / malformed call / no answer text) and asks again.
      const activity = applyHarnessEvent(narrate(state, state.activity, ev.turn, now), ev);
      return { ...state, ...clearedAttempt(state), activity, idleSince: now, failedAttempts: 0 };
    }

    case "overflow_recovery": {
      // The request is sent again with less context: whatever it streamed is re-streamed.
      const activity = applyHarnessEvent(state.activity, ev);
      return { ...state, ...clearedAttempt(state), activity, idleSince: now, failedAttempts: 0 };
    }

    case "masking_applied": {
      const activity = applyHarnessEvent(state.activity, ev);
      return activity === state.activity ? state : { ...state, activity };
    }

    case "plan":
      return { ...state, bypassed: ev.bypassHarness, rawDocumentsTokens: ev.plan.totalDocumentTokens };

    case "token_budget":
      return {
        ...state,
        lastBudget: {
          contextTokens: ev.snapshot.contextTokens,
          totalSentTokens: ev.snapshot.totalSentTokens,
          savingsPercent: ev.snapshot.savingsPercent,
          rawDocumentsTokens: ev.snapshot.rawDocumentsTokens,
        },
      };

    case "error":
      return {
        ...state,
        errorEvent: { message: ev.message, ...(ev.kind !== undefined ? { kind: ev.kind } : {}), at: now },
      };

    case "complete": {
      const result = ev.result;
      if (!result.answered) return { ...state, completed: true };
      // Swap in the harness result in one step (no second flash of re-streamed text). A result made
      // only of raw <tool_call> markup is no answer (runFinish reports "no-answer"): never show it.
      const answerText = isToolCallMarkupOnly(result.text) ? "" : result.text;
      return {
        ...state,
        completed: true,
        answerText,
        attemptText: "",
        attemptStale: false,
        attemptStartedAt: undefined,
        pendingPromotion: undefined,
        firstTextAt: answerText.trim() ? (state.firstTextAt ?? now) : undefined,
      };
    }

    default:
      return state;
  }
}

function onTextDelta(current: RunState, delta: string, now: number): RunState {
  if (!delta) return current;
  const state = dropStaleAttempt(current);
  const visible = delta.trim() !== "";
  return {
    ...state,
    activity: applyTextDelta(state.activity),
    attemptText: state.attemptText + delta,
    attemptStartedAt: state.attemptStartedAt ?? now,
    firstTextAt: state.firstTextAt ?? (visible ? now : undefined),
    firstTokenAt: state.firstTokenAt ?? now,
    pendingPromotion: undefined,
    lateThinkingStepId: visible ? undefined : state.lateThinkingStepId,
  };
}

/** True when a reasoning delta repeats the whole current attempt (an adapter re-sent streamed text). */
function isReEmittedText(attempt: string, delta: string): boolean {
  if (!attempt.trim()) return false;
  if (delta === attempt) return true;
  // The harness can hold back a short partial-tag suffix of the attempt, so the delta may be longer.
  return attempt.length >= 16 && delta.startsWith(attempt);
}

function onThinkingDelta(current: RunState, turn: number, delta: string, now: number): RunState {
  if (!delta) return current;
  const state = dropStaleAttempt(current);
  const firstTokenAt = state.firstTokenAt ?? now;
  if (!state.showThinking) {
    return firstTokenAt === state.firstTokenAt ? state : { ...state, firstTokenAt };
  }

  // 1. The adapter retracted streamed text and now sends it as reasoning: one closed step that
  //    starts when that text started (never a 0 s step with a late start).
  const pending = state.pendingPromotion;
  if (pending && delta.trim() === pending.text.trim()) {
    return {
      ...state,
      activity: addClosedThinking(state.activity, { turn, text: delta, startedAt: pending.startedAt, endedAt: now }),
      pendingPromotion: undefined,
      firstTokenAt,
      firstThinkingAt: minDefined(state.firstThinkingAt, pending.startedAt),
    };
  }

  // 2. Fallback without a retraction signal: the delta repeats the whole attempt text.
  if (isReEmittedText(state.attemptText, delta)) {
    const startedAt = state.attemptStartedAt ?? now;
    return {
      ...state,
      ...clearedAttempt(state),
      activity: addClosedThinking(state.activity, { turn, text: delta, startedAt, endedAt: now }),
      firstTokenAt,
      firstThinkingAt: minDefined(state.firstThinkingAt, startedAt),
    };
  }

  // 3. Reasoning after visible answer text of this attempt (bulk reasoning appended after the
  //    reply, or a second think block): closed right away, never shown as live.
  if (state.attemptText.trim()) {
    const activity = addClosedThinking(state.activity, {
      turn,
      text: delta,
      startedAt: now,
      endedAt: now,
      ...(state.lateThinkingStepId !== undefined ? { mergeIntoStepId: state.lateThinkingStepId } : {}),
    });
    if (activity === state.activity) return firstTokenAt === state.firstTokenAt ? state : { ...state, firstTokenAt };
    const last = activity[activity.length - 1];
    return {
      ...state,
      activity,
      lateThinkingStepId: last?.kind === "thinking" ? last.id : state.lateThinkingStepId,
      firstTokenAt,
      firstThinkingAt: state.firstThinkingAt ?? now,
    };
  }

  // 4. Normal streamed reasoning.
  const activity = applyThinkingDelta(state.activity, turn, delta, now);
  const firstThinkingAt = state.firstThinkingAt ?? (delta.trim() ? now : undefined);
  if (activity === state.activity && firstTokenAt === state.firstTokenAt && firstThinkingAt === state.firstThinkingAt) {
    return state;
  }
  return { ...state, activity, firstTokenAt, firstThinkingAt };
}

// ---------------------------------------------------------------------------
// Request boundaries (from instrumentAdapter)
// ---------------------------------------------------------------------------

/** A model request started. Without `id` (non-instrumented use), requests are matched in order. */
export type RunRequestStartInfo = { id?: number; kind?: RunRequestKind; now: number };
/** The first streamed token (reasoning or text) of a request arrived. */
export type RunRequestDeltaInfo = { id?: number; now: number };
/** A request ended (resolved, failed or aborted). */
export type RunRequestEndInfo = {
  id?: number;
  kind?: RunRequestKind;
  now: number;
  usage?: Partial<ModelUsage>;
  /** Raw provider usage; WebLLM's `extra` carries exact decode / prefill speeds. */
  providerUsage?: Record<string, unknown>;
  /** Provider finish reason ("stop", "length", …). */
  finish?: string;
  /** Set when the request threw. */
  error?: unknown;
  /** The request was aborted (Stop), so no retry follows. */
  aborted?: boolean;
};
/** The adapter retracted already streamed text: it was reasoning and follows as one reasoning delta. */
export type RunTextRetractInfo = { id?: number; text: string; now: number };

function findRequestIndex(requests: RunRequest[], id: number | undefined, kind?: RunRequestKind): number {
  for (let i = requests.length - 1; i >= 0; i--) {
    const r = requests[i];
    if (!r) continue;
    if (id !== undefined ? r.id === id : r.endedAt === undefined && (kind === undefined || r.kind === kind)) return i;
  }
  return -1;
}

function replaceAt<T>(list: T[], index: number, item: T): T[] {
  const next = list.slice();
  next[index] = item;
  return next;
}

/**
 * Record a new request. A chat-turn request closes open reasoning (the new request never appends to
 * it). After a failed chat-turn request it is a withRetry re-send: a "request-retry" notice is added
 * and the failed attempt's text is marked stale (dropped once the re-send streams). Otherwise any
 * leftover attempt text is dropped.
 */
export function runOnRequestStart(state: RunState, info: RunRequestStartInfo): RunState {
  const kind: RunRequestKind = info.kind ?? "turn";
  const id = info.id ?? -(state.requestCount + 1);
  const entry: RunRequest = { id, kind, startedAt: info.now };
  const appended = [...state.requests, entry];
  const requests = appended.length > RUN_REQUEST_LOG_CAP ? appended.slice(-RUN_REQUEST_LOG_CAP) : appended;
  if (kind === "document") return { ...state, requests, requestCount: state.requestCount + 1 };

  let activity = closeOpenThinking(state.activity);
  const retry = state.failedAttempts > 0;
  if (retry) {
    const attempt = state.failedAttempts + 1;
    activity = addNotice(activity, {
      turn: state.turn,
      tone: "warn",
      at: info.now,
      code: "request-retry",
      params: { attempt },
      text: `The request failed and was sent again (attempt ${attempt}).`,
    });
  }
  const attemptFields: Partial<RunState> = retry
    ? { attemptStale: state.attemptText !== "", pendingPromotion: undefined, lateThinkingStepId: undefined }
    : clearedAttempt(state);
  return {
    ...state,
    ...attemptFields,
    activity,
    requests,
    requestCount: state.requestCount + 1,
    activeTurnRequestId: id,
    idleSince: info.now,
  };
}

/**
 * Record the first streamed token of a request (time to first token). For a re-sent chat-turn
 * request this also drops the failed attempt's stale text.
 */
export function runOnRequestDelta(state: RunState, info: RunRequestDeltaInfo): RunState {
  const index = findRequestIndex(state.requests, info.id, info.id === undefined ? "turn" : undefined);
  const entry = index === -1 ? undefined : state.requests[index];
  const base =
    entry !== undefined && entry.kind === "turn" && entry.id === state.activeTurnRequestId
      ? dropStaleAttempt(state)
      : state;
  const firstTokenAt = base.firstTokenAt ?? info.now;
  if (!entry || entry.firstDeltaAt !== undefined) {
    return firstTokenAt === base.firstTokenAt ? base : { ...base, firstTokenAt };
  }
  return { ...base, firstTokenAt, requests: replaceAt(base.requests, index, { ...entry, firstDeltaAt: info.now }) };
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

/** Exact speeds a provider reports in `usage.extra` (WebLLM: decode_tokens_per_s, prefill_tokens_per_s). */
function providerSpeeds(providerUsage: Record<string, unknown> | undefined): { decode?: number; prefill?: number } {
  const extra = providerUsage?.extra;
  if (!extra || typeof extra !== "object") return {};
  const rec = extra as Record<string, unknown>;
  const decode = positiveNumber(rec.decode_tokens_per_s);
  const prefill = positiveNumber(rec.prefill_tokens_per_s);
  return { ...(decode !== undefined ? { decode } : {}), ...(prefill !== undefined ? { prefill } : {}) };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function isAbortError(error: unknown): boolean {
  return (error as { name?: unknown } | null | undefined)?.name === "AbortError";
}

/** Close a request: usage, provider speeds, finish reason, error flag; updates the speed totals. */
export function runOnRequestEnd(state: RunState, info: RunRequestEndInfo): RunState {
  const index = findRequestIndex(state.requests, info.id, info.kind);
  const prev = index === -1 ? undefined : state.requests[index];
  const kind: RunRequestKind = prev?.kind ?? info.kind ?? "turn";
  const failed = info.error !== undefined;
  const aborted = info.aborted === true || (failed && isAbortError(info.error));
  const promptTokens = positiveNumber(info.usage?.inputTokens);
  const completionTokens = positiveNumber(info.usage?.outputTokens);
  const speeds = failed ? {} : providerSpeeds(info.providerUsage);

  let requests = state.requests;
  if (prev) {
    const entry: RunRequest = {
      ...prev,
      endedAt: info.now,
      ...(promptTokens !== undefined ? { promptTokens } : {}),
      ...(completionTokens !== undefined ? { completionTokens } : {}),
      ...(speeds.decode !== undefined ? { decodeTps: round1(speeds.decode) } : {}),
      ...(speeds.prefill !== undefined ? { prefillTps: round1(speeds.prefill) } : {}),
      ...(info.finish ? { finish: info.finish } : {}),
      ...(failed ? { error: true } : {}),
    };
    requests = replaceAt(state.requests, index, entry);
  }

  let speed = state.speed;
  if (!failed && completionTokens !== undefined) {
    if (speeds.decode !== undefined) {
      speed = {
        ...speed,
        exactDecodeTokens: speed.exactDecodeTokens + completionTokens,
        exactDecodeSeconds: speed.exactDecodeSeconds + completionTokens / speeds.decode,
      };
    } else if (prev?.firstDeltaAt !== undefined && info.now > prev.firstDeltaAt) {
      speed = {
        ...speed,
        fallbackTokens: speed.fallbackTokens + completionTokens,
        fallbackMs: speed.fallbackMs + (info.now - prev.firstDeltaAt),
      };
    }
  }
  if (!failed && promptTokens !== undefined && speeds.prefill !== undefined) {
    speed = {
      ...speed,
      exactPrefillTokens: speed.exactPrefillTokens + promptTokens,
      exactPrefillSeconds: speed.exactPrefillSeconds + promptTokens / speeds.prefill,
    };
  }

  if (kind === "document") return { ...state, requests, speed };
  return {
    ...state,
    requests,
    speed,
    failedAttempts: failed && !aborted ? state.failedAttempts + 1 : 0,
    activeTurnRequestId:
      prev !== undefined && prev.id === state.activeTurnRequestId ? undefined : state.activeTurnRequestId,
    pendingPromotion: undefined,
  };
}

/**
 * The adapter announced that text it already streamed was reasoning (implicit `</think>`). Remove
 * it from the answer; the reasoning delta that follows becomes a closed step back-dated to when the
 * text began.
 */
export function runOnTextRetract(state: RunState, info: RunTextRetractInfo): RunState {
  if (!info.text) return state;
  const index = findRequestIndex(state.requests, info.id, info.id === undefined ? "turn" : undefined);
  const request = index === -1 ? undefined : state.requests[index];
  const startedAt = state.attemptStartedAt ?? request?.firstDeltaAt ?? info.now;
  // Everything the adapter streamed in this request since the last retraction is reasoning. When the
  // harness held part of it back the shown attempt is only a prefix, so the whole attempt goes.
  const attemptText = state.attemptText.endsWith(info.text)
    ? state.attemptText.slice(0, state.attemptText.length - info.text.length)
    : "";
  const keepsText = attemptText.trim() !== "" || state.answerText.trim() !== "";
  return {
    ...state,
    attemptText,
    attemptStartedAt: attemptText ? state.attemptStartedAt : undefined,
    firstTextAt: keepsText ? state.firstTextAt : undefined,
    pendingPromotion: { text: info.text, startedAt, at: info.now },
  };
}

// ---------------------------------------------------------------------------
// Live snapshot
// ---------------------------------------------------------------------------

/** What the reply is doing right now. */
export type RunLivePhase = "waiting" | "thinking" | "tool" | "answering";

export type RunLiveInfo = {
  phase: RunLivePhase;
  /** When the current phase began (drive a live timer from it). */
  since: number;
  turn: number;
  maxTurns?: number;
  /** Model requests started so far (chat turns + whole-document passes). */
  requests: number;
  /** The running tool (phase "tool"). */
  toolName?: string;
  toolDescribe?: string;
};

/** What the UI shows while the reply streams. */
export type RunSnapshot = {
  /** Answer text to show. It may still be replaced; a trailing tool-call payload is hidden. */
  text: string;
  /** All reasoning text (legacy flat `thinking` field). */
  thinking: string;
  /** Same array as long as the timeline did not change. */
  activity: ActivityStep[];
  /** The last step is an open reasoning step. */
  isThinking: boolean;
  /**
   * The visible text is the answer: it is kept, or the run is in its final phase, or it has streamed
   * for at least 600 ms (or its request ended) without turning into a tool call. Use it to collapse
   * the reasoning panel once.
   */
  answerStarted: boolean;
  live: RunLiveInfo;
  /** Metrics known so far (no `endedAt`). */
  metrics: MessageMetrics;
  /** The answer or the live reasoning is stuck in a loop: the hook should apply {@link runStopForRepetition} and abort. */
  shouldStopForRepetition: boolean;
};

type ToolActivityStep = Extract<ActivityStep, { kind: "tool" }>;
type ThinkingActivityStep = Extract<ActivityStep, { kind: "thinking" }>;

function runningTool(steps: ActivityStep[]): ToolActivityStep | undefined {
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i];
    if (s?.kind === "tool" && s.status === "running") return s;
  }
  return undefined;
}

function openThinkingStep(steps: ActivityStep[]): ThinkingActivityStep | undefined {
  const last = steps[steps.length - 1];
  return last?.kind === "thinking" && last.endedAt === undefined ? last : undefined;
}

const publicLogCache = new WeakMap<RunRequest[], RequestLogEntry[]>();

/** The request log without internal ids (memoized per array). */
function publicLog(requests: RunRequest[]): RequestLogEntry[] {
  const cached = publicLogCache.get(requests);
  if (cached) return cached;
  const log = requests.map(({ id: _id, ...entry }) => entry);
  publicLogCache.set(requests, log);
  return log;
}

function ttftOf(state: RunState): number | undefined {
  return state.firstTokenAt === undefined ? undefined : Math.max(0, state.firstTokenAt - state.startedAt);
}

function liveMetrics(state: RunState): MessageMetrics {
  const ttftMs = ttftOf(state);
  const contextTokens = state.lastBudget?.contextTokens ?? state.contextTokens;
  return {
    modelLabel: state.modelLabel,
    backend: state.backend,
    startedAt: state.startedAt,
    ...(state.firstThinkingAt !== undefined ? { firstThinkingAt: state.firstThinkingAt } : {}),
    ...(state.firstTextAt !== undefined ? { firstTextAt: state.firstTextAt } : {}),
    ...(ttftMs !== undefined ? { ttftMs } : {}),
    ...(state.requestCount > 0 ? { requests: state.requestCount } : {}),
    ...(state.turn > 0 ? { turns: state.turn } : {}),
    ...(contextTokens !== undefined ? { contextTokens } : {}),
    ...(state.lastBudget ? { finalSentTokens: state.lastBudget.totalSentTokens } : {}),
    ...(state.droppedHistoryPairs !== undefined ? { droppedHistoryPairs: state.droppedHistoryPairs } : {}),
    ...(state.requests.length > 0 ? { requestLog: publicLog(state.requests) } : {}),
  };
}

/** What to show while streaming. Pure: call it on every flush with the current time. */
export function runSnapshot(state: RunState, now: number): RunSnapshot {
  const text = state.answerText + stripToolCallPayload(state.attemptText);
  const activity = state.activity;
  const open = openThinkingStep(activity);
  const tool = runningTool(activity);
  const hasText = text.trim() !== "";
  const answerStarted =
    hasText &&
    !tool &&
    (state.completed ||
      state.answerText.trim() !== "" ||
      state.phase === "final" ||
      state.activeTurnRequestId === undefined ||
      (state.firstTextAt !== undefined && now - state.firstTextAt >= ANSWER_SETTLE_MS));

  let live: RunLiveInfo;
  const base = {
    turn: state.turn,
    ...(state.maxTurns !== undefined ? { maxTurns: state.maxTurns } : {}),
    requests: state.requestCount,
  };
  if (tool) {
    live = { ...base, phase: "tool", since: tool.startedAt, toolName: tool.name, toolDescribe: tool.describe };
  } else if (open) {
    live = { ...base, phase: "thinking", since: open.startedAt };
  } else if (hasText && !state.attemptStale) {
    live = { ...base, phase: "answering", since: state.firstTextAt ?? state.attemptStartedAt ?? now };
  } else {
    live = { ...base, phase: "waiting", since: state.idleSince };
  }

  const shouldStopForRepetition =
    !state.repetitionStopped &&
    !state.completed &&
    (detectRepetition(state.attemptText) || (open !== undefined && detectRepetition(open.text)));

  return {
    text,
    thinking: reasoningTextOf(activity),
    activity,
    isThinking: open !== undefined,
    answerStarted,
    live,
    metrics: liveMetrics(state),
    shouldStopForRepetition,
  };
}

/**
 * Mark the run as stopped because it kept repeating itself: appends a "repetition-stopped" notice
 * once. The hook calls this and then aborts the run; {@link runFinish} then reports errorCode
 * "repetition" and trims the loop from the text.
 */
export function runStopForRepetition(state: RunState, now: number): RunState {
  if (state.repetitionStopped) return state;
  const activity = addNotice(state.activity, {
    turn: state.turn,
    tone: "warn",
    at: now,
    key: "repetition",
    code: "repetition-stopped",
    text: "The reply kept repeating itself, so it was stopped.",
  });
  return { ...state, activity, repetitionStopped: true };
}

// ---------------------------------------------------------------------------
// Finishing a run
// ---------------------------------------------------------------------------

/** How the harness call ended. */
export type RunOutcome = {
  /** askWithHarness resolved (also a partial result with `answered: false`). */
  result?: AskResult;
  /** askWithHarness threw. */
  error?: unknown;
  /** The user pressed Stop (or the hook aborted for repetition). */
  aborted: boolean;
  now: number;
};

/** Final assistant-message fields. Spread them over the streaming message. */
export type RunFinal = {
  text: string;
  thinking?: string;
  isThinking: false;
  streaming: false;
  activity: ActivityStep[];
  metrics: MessageMetrics;
  errorCode?: ChatErrorCode;
  /** Raw technical detail (English) for a Details disclosure. */
  error?: string;
  errorParams?: Record<string, string | number>;
  toolSteps?: ToolStepRecord[];
  citations?: CitationReport;
  /** What the reply was based on (only when the harness returned a result and the run had files). */
  evidence?: MessageEvidence;
  bypassed?: boolean;
  savingsPercent?: number;
  finalSentTokens?: number;
  rawDocumentsTokens?: number;
};

type FinishKind = "success" | "failure" | "aborted" | "repetition";

/**
 * Final speeds of a run. The decode speed is exact when the provider reported it (WebLLM
 * `usage.extra`) for at least one request; otherwise it is derived from streaming time (first
 * streamed token → request end) and `decodeTpsEstimated` is true (the UI shows "~").
 */
function finalSpeeds(speed: RunSpeedTotals): { decodeTps?: number; decodeTpsEstimated?: true; prefillTps?: number } {
  let decodeTps: number | undefined;
  let estimated = false;
  if (speed.exactDecodeSeconds > 0 && speed.exactDecodeTokens > 0) {
    decodeTps = speed.exactDecodeTokens / speed.exactDecodeSeconds;
  } else if (speed.fallbackMs >= MIN_FALLBACK_WINDOW_MS && speed.fallbackTokens >= MIN_FALLBACK_TOKENS) {
    decodeTps = speed.fallbackTokens / (speed.fallbackMs / 1000);
    estimated = true;
  }
  const prefillTps =
    speed.exactPrefillSeconds > 0 && speed.exactPrefillTokens > 0
      ? speed.exactPrefillTokens / speed.exactPrefillSeconds
      : undefined;
  return {
    ...(decodeTps !== undefined ? { decodeTps: round1(decodeTps) } : {}),
    ...(decodeTps !== undefined && estimated ? { decodeTpsEstimated: true as const } : {}),
    ...(prefillTps !== undefined ? { prefillTps: round1(prefillTps) } : {}),
  };
}

/**
 * Final message fields for a finished run.
 * - Success: `result.text`, reported usage, provider finish reason.
 * - Failure (askWithHarness threw, a partial result with `answered: false`, or an answer made only of
 *   raw `<tool_call>` markup): `errorCode` from {@link chatErrorFromUnknown} (fallback "no-answer"),
 *   raw `error` detail, partial text kept, running tools settled as errors, finishReason "error".
 * - Stop: partial text kept, `metrics.stopped`, finishReason "aborted"; no text at all →
 *   errorCode "stopped-before-answer".
 * - Repetition stop: errorCode "repetition", finishReason "repetition", loop trimmed to one copy.
 * - Evidence: whenever the harness returned a result (a raw run's too) and the run had files,
 *   `evidence` records what the reply was based on (src/state/evidence.ts); none without a result.
 */
export function runFinish(state: RunState, outcome: RunOutcome): RunFinal {
  const { result, now } = outcome;

  let kind: FinishKind;
  let failure: ChatErrorInfo | undefined;
  if (state.repetitionStopped) {
    kind = "repetition";
  } else if (outcome.aborted || isAbortError(outcome.error)) {
    kind = "aborted";
  } else if (outcome.error !== undefined) {
    kind = "failure";
    failure = chatErrorFromUnknown(outcome.error);
  } else if (!result || !result.answered) {
    kind = "failure";
    failure = state.errorEvent
      ? chatErrorFromUnknown(state.errorEvent)
      : { code: "no-answer", detail: "", ...(result?.finishReason ? { params: { finish: result.finishReason } } : {}) };
  } else if (isToolCallMarkupOnly(result.text)) {
    kind = "failure";
    failure = { code: "no-answer", detail: clip(result.text, 2000) };
  } else {
    kind = "success";
  }

  // Answer text.
  const streamed = state.answerText + stripToolCallPayload(state.attemptText);
  let text: string;
  if (kind === "success") {
    text = result?.text ?? streamed;
  } else if (kind === "failure") {
    const partialResult = result && !isToolCallMarkupOnly(result.text) ? result.text : "";
    text = partialResult.trim() ? partialResult : streamed;
  } else if (kind === "repetition") {
    text = trimRepeatedTail(streamed);
  } else {
    text = streamed;
  }
  if (!text.trim()) text = "";

  // Timeline: settle open reasoning / running tools; bulk reasoning that never streamed becomes one step.
  let activity = finalizeActivity(state.activity, now, { aborted: kind !== "success" });
  const bulkThinking = state.showThinking ? (result?.thinking ?? "").trim() : "";
  if (bulkThinking && !activity.some((s) => s.kind === "thinking")) {
    const insertAt = activity.findIndex((s) => !(s.kind === "notice" && s.turn === 0));
    const at = insertAt === -1 ? activity.length : insertAt;
    const step: ThinkingActivityStep = {
      kind: "thinking",
      id: `think-bulk-${activity.length}`,
      turn: Math.max(1, state.turn),
      text: bulkThinking,
      startedAt: now,
      lastDeltaAt: now,
      endedAt: now,
    };
    activity = [...activity.slice(0, at), step, ...activity.slice(at)];
  }
  if (kind === "repetition") {
    const lastThinking = [...activity].reverse().find((s): s is ThinkingActivityStep => s.kind === "thinking");
    if (lastThinking && detectRepetition(lastThinking.text)) {
      const trimmed = trimRepeatedTail(lastThinking.text);
      activity = activity.map((s) => (s === lastThinking ? { ...lastThinking, text: trimmed } : s));
    }
  }
  const thinking = state.showThinking ? reasoningTextOf(activity) : "";

  // Metrics.
  const contextTokens = state.lastBudget?.contextTokens ?? state.contextTokens;
  const ttftMs = ttftOf(state);
  const base: MessageMetrics = {
    modelLabel: state.modelLabel,
    backend: state.backend,
    startedAt: state.startedAt,
    ...(state.firstThinkingAt !== undefined ? { firstThinkingAt: state.firstThinkingAt } : {}),
    ...(text && state.firstTextAt !== undefined ? { firstTextAt: state.firstTextAt } : {}),
    ...(contextTokens !== undefined ? { contextTokens } : {}),
    ...(state.lastBudget ? { finalSentTokens: state.lastBudget.totalSentTokens } : {}),
    ...(state.droppedHistoryPairs !== undefined ? { droppedHistoryPairs: state.droppedHistoryPairs } : {}),
  };
  const metrics: MessageMetrics = {
    ...finalizeMetrics(base, {
      endedAt: now,
      text,
      thinking,
      activity,
      ...(result ? { result } : {}),
      stopped: kind === "aborted",
    }),
    ...(ttftMs !== undefined ? { ttftMs } : {}),
    ...finalSpeeds(state.speed),
  };
  if (!result) {
    if (state.requestCount > 0) metrics.requests = state.requestCount;
    if (state.turn > 0) metrics.turns = state.turn;
  }
  if (state.requests.length > 0) {
    const closed = state.requests.map((r) =>
      r.endedAt === undefined ? { ...r, endedAt: now, ...(kind === "success" ? {} : { error: true }) } : r,
    );
    metrics.requestLog = publicLog(closed);
  }
  if (kind === "failure") metrics.finishReason = "error";
  else if (kind === "aborted") metrics.finishReason = "aborted";
  else if (kind === "repetition") metrics.finishReason = "repetition";

  // Error fields.
  let errorCode: ChatErrorCode | undefined;
  let error: string | undefined;
  let errorParams: Record<string, string | number> | undefined;
  if (failure) {
    errorCode = failure.code;
    error = failure.detail || undefined;
    errorParams = failure.params;
  } else if (kind === "repetition") {
    errorCode = "repetition";
  } else if (kind === "aborted" && !text) {
    errorCode = "stopped-before-answer";
  }

  const toolSteps =
    result?.steps ??
    activity.flatMap((s) => (s.kind === "tool" && s.step ? [s.step] : []));
  const savingsPercent = result?.savingsPercent ?? state.lastBudget?.savingsPercent;
  const finalSentTokens = result?.finalSentTokens ?? state.lastBudget?.totalSentTokens;
  const rawDocumentsTokens = result?.rawDocumentsTokens ?? state.rawDocumentsTokens;
  const bypassed = result?.bypassed ?? state.bypassed;
  // Raw (bypass) runs too: their coverage is the truncated start of each file.
  const evidence = result ? buildMessageEvidence(result, state.evidenceContext) : undefined;

  return {
    text,
    ...(thinking ? { thinking } : {}),
    isThinking: false,
    streaming: false,
    activity,
    metrics,
    ...(errorCode !== undefined ? { errorCode } : {}),
    ...(error !== undefined ? { error } : {}),
    ...(errorParams !== undefined ? { errorParams } : {}),
    ...(toolSteps.length > 0 ? { toolSteps } : {}),
    ...(result ? { citations: result.citations } : {}),
    ...(evidence ? { evidence } : {}),
    ...(bypassed !== undefined ? { bypassed } : {}),
    ...(savingsPercent !== undefined ? { savingsPercent } : {}),
    ...(finalSentTokens !== undefined ? { finalSentTokens } : {}),
    ...(rawDocumentsTokens !== undefined ? { rawDocumentsTokens } : {}),
  };
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** A chat error code plus the raw technical detail (English) and optional values for the message. */
export type ChatErrorInfo = {
  code: ChatErrorCode;
  /** Raw message from the browser / server / library ("" when there is none). */
  detail: string;
  params?: Record<string, string | number>;
};

const KIND_TO_CODE: Record<ModelErrorKind, ChatErrorCode> = {
  context_overflow: "context-overflow",
  quota: "quota",
  rate_limit: "rate-limited",
  timeout: "timeout",
  unreachable: "unreachable",
  server: "server",
  auth: "unauthorized",
  invalid: "invalid-request",
};

/** Device-lost wording; keep in step with `isWebGpuDeviceLost` (keyhole-harness, src/adapters/webllm.ts). */
const GPU_LOST_WORDING =
  /\bdevice\s+(?:was\s+|is\s+|has\s+been\s+|got\s+)?lost\b|\bdevicelost|\blost\s+the\s+(?:Web)?GPU\s+device\b|\bdevice[\s_-]*(?:removed|hung|reset)\b|\bVK_ERROR_DEVICE_LOST\b|\bDXGI_ERROR_DEVICE_(?:REMOVED|HUNG|RESET)\b|\bGPU\s+(?:device\s+|connection\s+|process\s+)?(?:was\s+|has\s+been\s+)?(?:lost|crashed)\b|\binstance\s+(?:dropped|reference\s+no\s+longer\s+exists)\b/i;

function errorDetail(error: unknown): string {
  if (error === undefined || error === null) return "";
  if (typeof error === "string") return error;
  if (error instanceof Error) return safeErrorMessage(error);
  const message = (error as { message?: unknown }).message;
  if (typeof message === "string") return message;
  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
}

function isGpuLost(error: unknown, detail: string): boolean {
  if (GPU_LOST_WORDING.test(detail)) return true;
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current !== null && typeof current === "object"; depth++) {
    const rec = current as { name?: unknown; message?: unknown; cause?: unknown };
    if (typeof rec.name === "string" && /devicelost/i.test(rec.name)) return true;
    if (typeof rec.message === "string" && GPU_LOST_WORDING.test(rec.message)) return true;
    current = rec.cause;
  }
  return false;
}

/**
 * Map anything thrown by a model call (or a harness "error" event `{ message, kind }`) to a
 * ChatErrorCode plus the raw detail. ModelRequestError kinds map 1:1 (context_overflow →
 * "context-overflow", quota, rate_limit → "rate-limited", timeout, unreachable, server, auth →
 * "unauthorized", invalid → "invalid-request"); a lost WebGPU device → "gpu-lost" (even when the
 * adapter classified it as "server"); an AbortError → "stopped-before-answer" (callers normally
 * treat it as Stop first); anything else → "unknown".
 *
 * The app's own code failing to load (the demo's chunk, the WebLLM runtime) is checked first,
 * whatever kind a wrapper gave it ("invalid" for a model load error) and whatever a bare TypeError
 * would read as otherwise ("unreachable" in Chrome's words, "unknown" in Firefox's and Safari's):
 * offline → "unreachable" (browsers word a chunk they could not fetch without a network the same
 * way), else "app-updated" (a newer version was deployed since the page opened: only a reload
 * helps). The message survives the wrappers (a load error's message and `cause`, the harness
 * event's `message`).
 */
export function chatErrorFromUnknown(error: unknown): ChatErrorInfo {
  const detail = errorDetail(error);
  if (isChunkLoadError(error)) return { code: isOffline() ? "unreachable" : "app-updated", detail };
  if (isGpuLost(error, detail)) return { code: "gpu-lost", detail };
  const name = (error as { name?: unknown } | null | undefined)?.name;
  if (name === "AbortError") return { code: "stopped-before-answer", detail };
  if (name === "TimeoutError") return { code: "timeout", detail };
  const info = modelErrorOf(error);
  if (info) {
    const code: ChatErrorCode = Object.prototype.hasOwnProperty.call(KIND_TO_CODE, info.kind)
      ? KIND_TO_CODE[info.kind]
      : "unknown";
    const params: Record<string, string | number> = {};
    if (info.limitTokens !== undefined) params.limit = info.limitTokens;
    if (info.requestedTokens !== undefined) params.requested = info.requestedTokens;
    const status = (error as { status?: unknown } | null | undefined)?.status;
    if (typeof status === "number" && status >= 400) params.status = status;
    return { code, detail, ...(Object.keys(params).length > 0 ? { params } : {}) };
  }
  if (error instanceof TypeError && /fetch|network|load failed/i.test(detail)) return { code: "unreachable", detail };
  return { code: "unknown", detail };
}

// ---------------------------------------------------------------------------
// Tool-call payload stripping
// ---------------------------------------------------------------------------

const TOOL_TAG = /<tool_call\b/i;
const TOOL_TAG_PREFIX = "<tool_call";
/** Fence languages the harness parses as tool calls (plus no language). */
const TOOL_JSON_LANGS = new Set(["", "json", "json5", "jsonc", "tool_call", "tool", "javascript", "js"]);
/** Fence languages that announce JSON: a still-forming `{"na…` body is hidden while it streams. */
const JSON_FENCE_LANGS = new Set(["json", "json5", "jsonc", "tool_call", "tool"]);
const TOOL_NAME_KEYS = ["name", "tool", "tool_name", "function"];
// No two whitespace quantifiers are adjacent in these patterns (linear time on long blank runs).
const NAME_KEY_FIRST = /^\s*(?:\[\s*)?\{\s*["']?(?:name|tool|tool_name|function)["']?\s*:/i;
const NAME_KEY = /["']?(?:name|tool|tool_name|function)["']?\s*:/i;
const ARGS_KEY = /["']?(?:arguments|args|parameters|input)["']?\s*:/i;

function looksLikeToolJson(body: string): boolean {
  if (NAME_KEY_FIRST.test(body)) return true;
  const head = body.slice(0, 400);
  return /^\s*(?:\[\s*)?\{/.test(head) && NAME_KEY.test(head) && ARGS_KEY.test(head);
}

function isSpace(ch: string | undefined): boolean {
  return ch !== undefined && /\s/.test(ch);
}

/**
 * `""`, `{`, `[{"`, `{"na`… — the start of what may become `{"name": …` (still streaming). A small
 * scanner instead of a regex: `\s*\[?\s*\{?\s*` would backtrack badly on long blank runs.
 */
function isToolJsonPrefix(body: string): boolean {
  const n = body.length;
  let i = 0;
  while (isSpace(body[i])) i++;
  if (body[i] === "[") {
    i++;
    while (isSpace(body[i])) i++;
  }
  if (body[i] === "{") {
    i++;
    while (isSpace(body[i])) i++;
  }
  if (body[i] === '"' || body[i] === "'") i++;
  const keyStart = i;
  while (i < n && /[a-z_]/i.test(body.charAt(i))) i++;
  const key = body.slice(keyStart, i).toLowerCase();
  if (body[i] === '"' || body[i] === "'") i++;
  while (isSpace(body[i])) i++;
  return i === n && TOOL_NAME_KEYS.some((k) => k.startsWith(key));
}

/** Start of a trailing ``` block (closed or still open) holding a JSON tool call, else -1. */
function trailingToolFence(text: string): number {
  const fence = /^[ \t]{0,3}```[ \t]*([\w-]*)[^\n]*$/gm;
  let open: { start: number; lang: string; bodyStart: number } | null = null;
  let closed: { start: number; lang: string; bodyStart: number; bodyEnd: number; end: number } | null = null;
  for (const m of text.matchAll(fence)) {
    const start = m.index ?? 0;
    if (!open) {
      open = { start, lang: (m[1] ?? "").toLowerCase(), bodyStart: start + m[0].length + 1 };
    } else {
      closed = { ...open, bodyEnd: start, end: start + m[0].length };
      open = null;
    }
  }
  if (open) {
    const body = text.slice(open.bodyStart);
    const toolLike =
      (TOOL_JSON_LANGS.has(open.lang) && looksLikeToolJson(body)) ||
      (JSON_FENCE_LANGS.has(open.lang) && isToolJsonPrefix(body));
    return toolLike ? open.start : -1;
  }
  if (closed && !text.slice(closed.end).trim()) {
    const body = text.slice(closed.bodyStart, Math.max(closed.bodyStart, closed.bodyEnd));
    return TOOL_JSON_LANGS.has(closed.lang) && looksLikeToolJson(body) ? closed.start : -1;
  }
  return -1;
}

/** End index of the JSON value starting at `start` (string-aware), or -1 while it is still open. */
function jsonValueEnd(text: string, start: number): number {
  let depth = 0;
  let quote: string | null = null;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

/**
 * Start of a trailing raw JSON tool object (`{"name": …` / `[{"name": …`), closed or still open, or
 * of a line that is only the beginning of one (`{`, `{"na`), else -1.
 */
function trailingRawToolJson(text: string): number {
  const candidate = /(^|[\s:(])(\[\s*)?\{\s*["']?(?:name|tool|tool_name|function)["']?\s*:/gi;
  let found = -1;
  for (const m of text.matchAll(candidate)) found = (m.index ?? 0) + (m[1] ?? "").length;
  if (found !== -1) {
    const end = jsonValueEnd(text, found);
    if (end === -1 || !text.slice(end).trim()) return found;
  }
  const partial = /(^|\n)[ \t]*((?:\[\s*)?\{\s*(?:["'][a-z_]*["']?)?)$/i.exec(text);
  if (partial && isToolJsonPrefix(partial[2] ?? "")) return (partial.index ?? 0) + (partial[0].length - (partial[2] ?? "").length);
  return -1;
}

/** A complete `<tool_call>…</tool_call>` block, with the line break before it (no unbounded prefix: linear). */
const CLOSED_TOOL_BLOCK = /\n?<tool_call\b[\s\S]*?<\/tool_call\s*>/gi;

/**
 * Remove tool-call payloads from model text: complete `<tool_call>…</tool_call>` blocks, an
 * unclosed `<tool_call …` tag and everything after it, a trailing partial `<tool_c…` tag, a trailing
 * ``` block holding a JSON tool call (closed or still streaming), or a trailing raw `{"name": …}`
 * object. Returns the input unchanged (same string) when there is nothing to strip; otherwise the
 * remaining text with trailing space trimmed.
 */
export function stripToolCallPayload(text: string): string {
  if (!text) return text;
  let head = text;
  if (TOOL_TAG.test(head)) {
    head = head.replace(CLOSED_TOOL_BLOCK, "");
    const open = head.search(TOOL_TAG);
    if (open !== -1) head = head.slice(0, open);
  }
  const lt = head.lastIndexOf("<");
  if (lt !== -1) {
    const tail = head.slice(lt).toLowerCase();
    if (tail.length >= 2 && tail.length < TOOL_TAG_PREFIX.length && TOOL_TAG_PREFIX.startsWith(tail)) {
      head = head.slice(0, lt);
    }
  }
  const fence = trailingToolFence(head);
  if (fence !== -1) {
    head = head.slice(0, fence);
  } else {
    const raw = trailingRawToolJson(head);
    if (raw !== -1) head = head.slice(0, raw);
  }
  return head === text ? text : head.trimEnd();
}

/**
 * True when the text is nothing but `<tool_call>` markup (the harness falls back to the raw reply
 * when a final-phase call was the only content and its one nudge is used up).
 */
export function isToolCallMarkupOnly(text: string): boolean {
  if (!TOOL_TAG.test(text)) return false;
  const rest = text
    .replace(/<tool_call\b[\s\S]*?(?:<\/tool_call\s*>|$)/gi, "")
    .replace(/<\/?tool_call\b[^>]*>?/gi, "");
  return rest.trim() === "";
}

// ---------------------------------------------------------------------------
// Repetition (degenerate loop) detection
// ---------------------------------------------------------------------------

/** A repeated chunk must be at least this long… */
const LOOP_MIN_UNIT = 20;
/** …and appear this many times back-to-back at the end. */
const LOOP_MIN_COPIES = 6;
const LOOP_MAX_UNIT = 1000;
/** Units shorter than this, or made only of punctuation / spaces ("the the", "!!!!", "|-----"), need LOOP_TINY_RUN. */
const LOOP_WORDY_UNIT = 8;
const LOOP_TINY_RUN = 400;
/** Line loops: the last ~800 characters hold ≤ 2 distinct lines… */
const LOOP_LINE_WINDOW = 800;
/** …and at least this many non-empty lines. */
const LOOP_MIN_LINES = 6;

/** Length of the longest suffix of `text` with period `period`, capped at `cap`. */
function periodicTail(text: string, period: number, cap: number): number {
  const n = text.length;
  const limit = Math.min(cap, n) - period;
  let k = 0;
  while (k < limit && text.charCodeAt(n - 1 - k) === text.charCodeAt(n - 1 - k - period)) k++;
  return period + k;
}

function insideOpenFence(text: string): boolean {
  const fences = text.match(/^[ \t]{0,3}(?:```|~~~)/gm);
  return fences !== null && fences.length % 2 === 1;
}

/**
 * Run length a loop with a short unit (< 20 chars) needs: the literal rule (the smallest multiple of
 * the unit that is ≥ 20 chars, 6 times) for units of 8+ chars with a letter or digit; 400 chars for
 * shorter or punctuation-only units (separators, table borders, "0, 0, 0").
 */
function shortUnitRunNeeded(text: string, unit: number): number {
  if (unit < LOOP_WORDY_UNIT) return LOOP_TINY_RUN;
  if (!/[\p{L}\p{N}]/u.test(text.slice(text.length - unit))) return LOOP_TINY_RUN;
  return LOOP_MIN_COPIES * Math.ceil(LOOP_MIN_UNIT / unit) * unit;
}

/** Smallest period of a loop at the end of `text`, else null. */
function findTailLoop(text: string): number | null {
  const n = text.length;
  if (n < LOOP_MIN_UNIT * LOOP_MIN_COPIES) return null;
  // Repeated lines inside an open code block are often legitimate (quoted logs, arrays):
  // only the line rule applies there.
  if (insideOpenFence(text)) return null;
  let tiny: { unit: number; run: number } | null = null;
  const maxUnit = Math.min(LOOP_MAX_UNIT, Math.floor(n / LOOP_MIN_COPIES));
  for (let p = 1; p <= maxUnit; p++) {
    if (p < LOOP_MIN_UNIT) {
      if (tiny) continue;
      const need = shortUnitRunNeeded(text, p);
      const run = periodicTail(text, p, need);
      if (run >= Math.max(2 * p, LOOP_MIN_UNIT)) {
        if (run >= need) return p;
        // The tail's smallest period: longer periods that it explains are not separate loops.
        tiny = { unit: p, run };
      }
      continue;
    }
    const need = LOOP_MIN_COPIES * p;
    const run = periodicTail(text, p, Math.max(need, tiny ? tiny.run + p : 0));
    // A run explained by a short unit (separator lines, "0, 0, 0", ASCII borders) is not a chunk loop.
    if (tiny && run < tiny.run + p) continue;
    if (run >= need) return p;
  }
  return null;
}

/** Distinct lines of a line loop over the last ~800 characters, else null. */
function findLineLoop(text: string): Set<string> | null {
  const n = text.length;
  if (n < LOOP_LINE_WINDOW) return null;
  const windowStart = text.indexOf("\n", n - LOOP_LINE_WINDOW);
  if (windowStart === -1) return null;
  const end = text.endsWith("\n") ? n - 1 : text.lastIndexOf("\n");
  if (end <= windowStart) return null;
  const lines = text
    .slice(windowStart + 1, end)
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");
  if (lines.length < LOOP_MIN_LINES) return null;
  const distinct = new Set(lines);
  return distinct.size <= 2 ? distinct : null;
}

/**
 * Conservative degenerate-loop detector for small models. Fires when the end of `text` is the same
 * chunk of ≥ 20 characters repeated ≥ 6 times back-to-back, or when the last ~800 characters are
 * ≥ 6 lines made of at most 2 distinct lines. Units under 8 characters or without a letter / digit
 * ("the the", "!!!!", "|-----", "0, 0, ") need a 400-character run, and chunk loops inside an open
 * code block are ignored, so legitimate tables, lists, separators, code and repeated short words
 * do not trigger it.
 */
export function detectRepetition(text: string): boolean {
  return findTailLoop(text) !== null || findLineLoop(text) !== null;
}

const SENTENCE_END = /[.!?…。！？؟]/;

/**
 * Where to cut a loop whose run starts at `start`: after one full copy, at the first sentence or
 * line end inside the next copy (the run can start a few characters early when the text before the
 * loop ends like the unit does), else at the end of the word the copy ends in.
 */
function firstCopyEnd(text: string, start: number, unit: number): number {
  const from = start + unit;
  const limit = Math.min(text.length, start + 2 * unit);
  for (let c = from; c <= limit; c++) {
    const prev = text.charAt(c - 1);
    if (prev === "\n" || (/\s/.test(prev) && SENTENCE_END.test(text.charAt(c - 2)))) return c;
  }
  let cut = from;
  while (cut < limit && !/\s/.test(text.charAt(cut - 1)) && !/\s/.test(text.charAt(cut))) cut++;
  return cut;
}

/** Cut the loop found by {@link detectRepetition} down to its first copy (text unchanged when none). */
export function trimRepeatedTail(text: string): string {
  const unit = findTailLoop(text);
  if (unit !== null) {
    const start = text.length - periodicTail(text, unit, text.length);
    return text.slice(0, firstCopyEnd(text, start, unit)).trimEnd();
  }
  const distinct = findLineLoop(text);
  if (!distinct) return text;
  // Walk back over complete lines that belong to the loop.
  let lineEnd = text.endsWith("\n") ? text.length - 1 : text.lastIndexOf("\n");
  let regionStart = lineEnd + 1;
  while (lineEnd >= 0) {
    const lineStart = lineEnd === 0 ? 0 : text.lastIndexOf("\n", lineEnd - 1) + 1;
    const line = text.slice(lineStart, lineEnd).trim();
    if (line !== "" && !distinct.has(line)) break;
    regionStart = lineStart;
    if (lineStart === 0) break;
    lineEnd = lineStart - 1;
  }
  // Keep the loop's lines until each distinct line appeared once.
  const seen = new Set<string>();
  let cut = regionStart;
  let pos = regionStart;
  while (pos < text.length) {
    const nl = text.indexOf("\n", pos);
    const end = nl === -1 ? text.length : nl;
    const line = text.slice(pos, end).trim();
    cut = end;
    if (line !== "") {
      seen.add(line);
      if (seen.size >= distinct.size) break;
    }
    if (nl === -1) break;
    pos = nl + 1;
  }
  return text.slice(0, cut).trimEnd();
}

// ---------------------------------------------------------------------------
// Adapter instrumentation
// ---------------------------------------------------------------------------

/** Request boundaries reported by {@link instrumentAdapter} (the shapes the `runOnRequest*` reducers take). */
export type RunRequestListener = {
  onRequestStart(info: RunRequestStartInfo & { id: number; kind: RunRequestKind }): void;
  onRequestDelta(info: RunRequestDeltaInfo & { id: number }): void;
  onRequestEnd(info: RunRequestEndInfo & { id: number; kind: RunRequestKind }): void;
  onTextRetract?(info: RunTextRetractInfo & { id: number }): void;
};

/**
 * A listener that feeds the run reducers: `apply` receives an updater and stores its result, e.g.
 * `createRunRequestListener((update) => { run = update(run); scheduleFlush(); })`.
 */
export function createRunRequestListener(apply: (update: (state: RunState) => RunState) => void): RunRequestListener {
  return {
    onRequestStart: (info) => apply((state) => runOnRequestStart(state, info)),
    onRequestDelta: (info) => apply((state) => runOnRequestDelta(state, info)),
    onRequestEnd: (info) => apply((state) => runOnRequestEnd(state, info)),
    onTextRetract: (info) => apply((state) => runOnTextRetract(state, info)),
  };
}

function hasLockedProperty(target: object): boolean {
  for (const key of Reflect.ownKeys(target)) {
    const d = Reflect.getOwnPropertyDescriptor(target, key);
    if (d && !d.configurable && "value" in d && !d.writable) return true;
  }
  return false;
}

/**
 * Wrap an adapter so every `send()` (a chat turn) and `generateText()` (a whole-document pass)
 * reports its start, first streamed token, end (usage, providerUsage, finish reason) or failure to
 * `listener` — without changing behaviour: every hook (`onText`, `onThinking`, `signal`, unknown
 * extras) is forwarded, arguments and the reply / error are passed through untouched, and only hooks
 * the caller gave are wrapped (an adapter's choice to stream is unaffected). It adds an
 * `onTextRetract` hook (`SendHooks.onTextRetract`) that adapters may call before re-sending streamed
 * text as reasoning. Other members (`capabilities`, `load`, `unload`, `isLoaded`, …) keep working:
 * the wrapper is a Proxy whose methods run bound to the original adapter. Listener errors are
 * swallowed so they can never break a model call.
 */
export function instrumentAdapter<T extends ModelAdapter>(
  adapter: T,
  listener: RunRequestListener,
  clock: () => number = () => Date.now(),
): T {
  let seq = 0;
  const notify = (fn: () => void): void => {
    try {
      fn();
    } catch {
      // A bug in the listener must never change the model call.
    }
  };

  const send = async (request: ModelRequest, hooks?: SendHooks): Promise<ModelReply> => {
    const id = ++seq;
    notify(() => listener.onRequestStart({ id, kind: "turn", now: clock() }));
    let streamed = false;
    const markDelta = (): void => {
      if (streamed) return;
      streamed = true;
      notify(() => listener.onRequestDelta({ id, now: clock() }));
    };
    let forwarded: SendHooks | undefined;
    if (hooks) {
      const given: SendHooks = hooks;
      const { onText, onThinking, onTextRetract } = given;
      forwarded = {
        ...given,
        ...(onText
          ? {
              onText: (delta: string) => {
                if (delta) markDelta();
                onText.call(given, delta);
              },
            }
          : {}),
        ...(onThinking
          ? {
              onThinking: (delta: string) => {
                if (delta) markDelta();
                onThinking.call(given, delta);
              },
            }
          : {}),
        onTextRetract: (text: string) => {
          notify(() => listener.onTextRetract?.({ id, text, now: clock() }));
          onTextRetract?.call(given, text);
        },
      };
    }
    let reply: ModelReply;
    try {
      reply = await adapter.send(request, forwarded);
    } catch (error) {
      notify(() =>
        listener.onRequestEnd({
          id,
          kind: "turn",
          now: clock(),
          error,
          aborted: Boolean(hooks?.signal?.aborted) || isAbortError(error),
        }),
      );
      throw error;
    }
    const finish = reply.finishReason ?? reply.finish;
    notify(() =>
      listener.onRequestEnd({
        id,
        kind: "turn",
        now: clock(),
        ...(reply.usage ? { usage: reply.usage } : {}),
        ...(reply.providerUsage ? { providerUsage: reply.providerUsage } : {}),
        ...(finish ? { finish } : {}),
      }),
    );
    return reply;
  };

  const wrapGenerate =
    (original: GenerateText, owner: object): GenerateText =>
    async (req) => {
      const id = ++seq;
      notify(() => listener.onRequestStart({ id, kind: "document", now: clock() }));
      let usage: GenerateTextUsage | undefined;
      let truncated = false;
      let text: string;
      try {
        text = await original.call(owner, {
          ...req,
          onUsage: (u) => {
            usage = u;
            req.onUsage?.(u);
          },
          onTruncated: () => {
            truncated = true;
            req.onTruncated?.();
          },
        });
      } catch (error) {
        notify(() =>
          listener.onRequestEnd({
            id,
            kind: "document",
            now: clock(),
            error,
            aborted: Boolean(req.signal?.aborted) || isAbortError(error),
          }),
        );
        throw error;
      }
      // WebLLM reports `{ ...usage, providerUsage: { extra } }` through onUsage (GenerateTextUsage).
      const providerUsage = usage?.providerUsage;
      notify(() =>
        listener.onRequestEnd({
          id,
          kind: "document",
          now: clock(),
          ...(usage ? { usage } : {}),
          // Checked at run time too: adapters outside this repo may report anything.
          ...(providerUsage !== null && typeof providerUsage === "object" && !Array.isArray(providerUsage)
            ? { providerUsage }
            : {}),
          ...(truncated ? { finish: "length" } : {}),
        }),
      );
      return text;
    };

  const bound = new Map<PropertyKey, { original: unknown; wrapped: unknown }>();
  // A Proxy must return a property's own value when it is non-configurable and read-only (frozen
  // adapters): use an empty object that inherits from the adapter as the target in that case.
  const target: T = hasLockedProperty(adapter) ? (Object.create(adapter) as T) : adapter;

  return new Proxy(target, {
    get(_target, prop) {
      if (prop === "send") return send;
      const value: unknown = Reflect.get(adapter, prop, adapter);
      if (typeof value !== "function") return value;
      const cached = bound.get(prop);
      if (cached && cached.original === value) return cached.wrapped;
      const wrapped =
        prop === "generateText"
          ? wrapGenerate(value as GenerateText, adapter)
          : (value as (...args: unknown[]) => unknown).bind(adapter);
      bound.set(prop, { original: value, wrapped });
      return wrapped;
    },
  });
}
