/**
 * Pure helpers behind MessageItem: error callout content, footer metadata, the
 * "answer is visible" rule, the empty-answer state, what the inline editor does with a send result
 * and its keys, and the status a finished reply announces. No React, no DOM, no clock.
 */
import type { CitationReport } from "../../harness/types";
import type { SendResult } from "../../hooks/studioLogic";
import { finishReasonCode, type FinishReasonCode } from "../../state/format";
import type { ChatErrorCode, ChatUiMessage, MessageMetrics } from "../../state/types";
import { composerKeyAction, type ComposerKeyEvent } from "../shell/logic";

/**
 * `answerVisible` for the thinking panel: the message shows non-whitespace answer text and no
 * tool is running (text written before a tool call is moved out of the answer).
 */
export function isAnswerVisible(answerText: string, toolRunning: boolean): boolean {
  return !toolRunning && answerText.trim() !== "";
}

/** How the error callout looks and which action it offers. */
export type ErrorTone = "error" | "warn" | "neutral";

export type ErrorView = {
  /** Translate with ``t(`errors.chat.${code}`, params)``. */
  code: ChatErrorCode;
  params?: Record<string, string | number>;
  /** Raw English detail for the "Details" disclosure. */
  detail?: string;
  tone: ErrorTone;
  /**
   * The action button. "retry" and "regenerate" are labels (both call `onRegenerate`); "reload"
   * (the app was updated) reloads the page while it is out of date, see ErrorCallout.
   */
  action: "retry" | "regenerate" | "reload";
};

const NEUTRAL_CODES: ReadonlySet<ChatErrorCode> = new Set(["stopped-before-answer"]);
const WARN_CODES: ReadonlySet<ChatErrorCode> = new Set(["interrupted", "repetition", "no-answer"]);
const REGENERATE_CODES: ReadonlySet<ChatErrorCode> = new Set(["interrupted", "stopped-before-answer", "repetition", "no-answer"]);

/**
 * The error callout for a finished assistant message, or null. Legacy messages with only a raw
 * `error` show `errors.chat.unknown` with the raw text behind "Details".
 */
export function errorViewOf(message: Pick<ChatUiMessage, "role" | "errorCode" | "error" | "errorParams" | "streaming">): ErrorView | null {
  if (message.role !== "assistant" || message.streaming === true) return null;
  const detail = typeof message.error === "string" && message.error.trim() !== "" ? message.error.trim() : undefined;
  const code: ChatErrorCode | undefined = message.errorCode ?? (detail ? "unknown" : undefined);
  if (!code) return null;
  return {
    code,
    ...(message.errorParams ? { params: message.errorParams } : {}),
    ...(detail ? { detail } : {}),
    tone: NEUTRAL_CODES.has(code) ? "neutral" : WARN_CODES.has(code) ? "warn" : "error",
    action: code === "app-updated" ? "reload" : REGENERATE_CODES.has(code) ? "regenerate" : "retry",
  };
}

/** The model name a reply was generated with, as shown to the user ("Demo" is translated). */
export function replyModelLabel(metrics: MessageMetrics | undefined, demoLabel: string): string | undefined {
  if (!metrics) return undefined;
  if (metrics.backend === "demo") return demoLabel;
  const label = typeof metrics.modelLabel === "string" ? metrics.modelLabel.trim() : "";
  return label || undefined;
}

/** The footer names the model only when it differs from the current one (or the current one is unknown). */
export function footerModelLabel(
  metrics: MessageMetrics | undefined,
  currentModelLabel: string | undefined,
  demoLabel: string,
): string | undefined {
  const label = replyModelLabel(metrics, demoLabel);
  if (!label) return undefined;
  if (currentModelLabel !== undefined && label === currentModelLabel.trim()) return undefined;
  return label;
}

/** "✓ 2/2 cited": shown only when the reply cited the attached files. */
export type CitationSummary = { supported: number; checked: number; allSupported: boolean };

export function citationSummaryOf(citations: CitationReport | undefined): CitationSummary | null {
  if (!citations) return null;
  const checked = Number.isFinite(citations.checked) ? Math.max(0, Math.trunc(citations.checked)) : 0;
  if (checked <= 0) return null;
  const supported = Number.isFinite(citations.supported) ? Math.min(checked, Math.max(0, Math.trunc(citations.supported))) : 0;
  return { supported, checked, allSupported: supported === checked };
}

/** Earlier messages left out of the request (a dropped pair is a question and its reply). */
export function droppedMessageCount(metrics: MessageMetrics | undefined): number {
  const pairs = metrics?.droppedHistoryPairs;
  return typeof pairs === "number" && Number.isFinite(pairs) && pairs > 0 ? Math.trunc(pairs) * 2 : 0;
}

/**
 * Why the reply ended, when worth a quiet tag ("Stopped", "Cut off at the length limit"). With an
 * error callout only the reasons it does not already explain are tagged (length, content filter).
 */
export function finishTagOf(message: Pick<ChatUiMessage, "metrics" | "streaming">, hasError: boolean): FinishReasonCode | undefined {
  if (message.streaming === true) return undefined;
  const code = finishReasonCode(message.metrics);
  if (!code) return undefined;
  if (hasError && (code === "error" || code === "stopped")) return undefined;
  return code;
}

/** Stopped or cut at the length limit: Markdown heals the unfinished tail. */
export function isTruncatedReply(message: Pick<ChatUiMessage, "metrics" | "streaming">): boolean {
  if (message.streaming === true) return false;
  const code = finishReasonCode(message.metrics);
  return code === "stopped" || code === "length";
}

/** Total time of a finished reply, in ms (undefined while streaming or without timing). */
export function replyDurationMs(metrics: MessageMetrics | undefined): number | undefined {
  if (!metrics || metrics.endedAt === undefined || !Number.isFinite(metrics.endedAt) || !Number.isFinite(metrics.startedAt)) {
    return undefined;
  }
  return Math.max(0, metrics.endedAt - metrics.startedAt);
}

// ---------------------------------------------------------------------------
// Inline editor
// ---------------------------------------------------------------------------

/** A hint the inline editor shows under the text after Send did not go through. */
export type EditNoticeCode = "needs-model";

/** What the inline editor does after Send, given the handler's result. */
export type EditSubmitOutcome = {
  /** Close the editor: the edit was taken (or its message is gone). */
  close: boolean;
  /** Stay open with the user's text and this hint. */
  notice: EditNoticeCode | null;
  /** A reply started: it takes focus (the editor unmounts and Edit stays disabled while it runs). */
  focusReply: boolean;
};

/**
 * Edit → Send outcome. Only a started reply ("sent") or a taken edit ("queued")
 * closes the editor with the new text; "needs-model" keeps it open with its text and a hint (the
 * hook already asked for a model), "busy" keeps it open as it is. "empty" (the message no longer
 * exists) and a handler that returns nothing close it, as before.
 */
export function editSubmitOutcome(result: SendResult | void): EditSubmitOutcome {
  switch (result) {
    case "sent":
      return { close: true, notice: null, focusReply: true };
    case "needs-model":
      return { close: false, notice: "needs-model", focusReply: false };
    case "busy":
      return { close: false, notice: null, focusReply: false };
    default:
      return { close: true, notice: null, focusReply: false };
  }
}

/** "send" / "cancel" the edit, or "default": let the textarea handle the key. */
export type EditorKeyAction = "send" | "cancel" | "default";

/**
 * Keys of the inline editor: Esc cancels; Enter follows the composer — sends on fine
 * pointers, Shift/Alt+Enter add a line, Ctrl/Cmd+Enter always sends, plain Enter adds a line on
 * touch screens. Neither key acts while an IME composition is open, including Safari's
 * composition-ending keydown (isComposing false, keyCode 229).
 */
export function editorKeyAction(event: ComposerKeyEvent, options: { coarsePointer: boolean }): EditorKeyAction {
  if (event.key === "Escape") return event.isComposing === true || event.keyCode === 229 ? "default" : "cancel";
  return composerKeyAction(event, options);
}

// ---------------------------------------------------------------------------
// Status announcements (WCAG 4.1.3)
// ---------------------------------------------------------------------------

/** What a reply's status region says: it started, or how it ended. */
export type ReplyAnnouncement =
  | { kind: "started" }
  | { kind: "done" }
  | { kind: "finish"; code: FinishReasonCode }
  | { kind: "empty" };

/**
 * Status announced when a reply ends while the user is on its chat: "Reply ready", the quiet finish
 * tag the footer shows ("Stopped", "Cut off at the length limit"…), or "No answer text". Null when
 * the reply failed: the error callout announces itself (role="alert").
 */
export function replyEndAnnouncement(input: {
  hasError: boolean;
  emptyAnswer: boolean;
  finishTag: FinishReasonCode | undefined;
}): ReplyAnnouncement | null {
  if (input.hasError) return null;
  if (input.emptyAnswer) return { kind: "empty" };
  if (input.finishTag !== undefined) return { kind: "finish", code: input.finishTag };
  return { kind: "done" };
}
