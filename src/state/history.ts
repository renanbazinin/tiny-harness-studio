import { estimateTokens } from "keyhole-harness";
import type { ChatTurn } from "keyhole-harness";
import type { ChatUiMessage } from "./types";

/**
 * Chat-history selection for a new request (send, regenerate, edit). Pure: no clock, no storage.
 *
 * The harness never trims chat history (it only masks tool rounds), and in-browser models have a
 * 4,096-token window, so the hook decides here what earlier conversation goes with a prompt:
 *
 * - History is sent as user → assistant pairs. A question whose reply failed, is empty or is
 *   missing is left out together with that reply: both adapters merge consecutive same-role turns,
 *   so a lone failed question would be glued onto the new prompt.
 * - Stopped partial replies and replies cut off by a reload ("interrupted") are kept when they
 *   have text: the user saw that text and may refer to it.
 * - Only the visible answer text is sent: no reasoning, tool steps or activity.
 * - The newest pairs that fit `budgetFraction × contextTokens` are kept; a pair is never split and
 *   the kept pairs are always the newest contiguous run (no gaps in the conversation).
 */

/** Share of the context window that chat history may use when no `budgetFraction` is given. */
export const HISTORY_BUDGET_FRACTION = 0.35;

/**
 * Per-message framing tokens: a rough allowance for the history's share, a token under the harness's
 * count (5 for each message's markers, then 4 for the reply's opening, times its token scale). Where
 * the count must be the harness's, src/state/recipes.ts counts the request as it does.
 */
export const HISTORY_MESSAGE_OVERHEAD_TOKENS = 4;

/**
 * Older builds stored only this English note (no `errorCode`) on replies cut off by a reload:
 * "Interrupted — the page was closed or reloaded before this reply finished."
 */
const LEGACY_INTERRUPTED_NOTE = /^interrupted\b/i;

export type BuildHistoryOptions = {
  /** Context window (tokens) of the model the request goes to. */
  contextTokens: number;
  /** Share of `contextTokens` the history may use, 0..1 (default {@link HISTORY_BUDGET_FRACTION}). */
  budgetFraction?: number;
  /** Token estimator for one message's text (default: the harness estimator). */
  estimate?: (text: string) => number;
};

export type HistoryBuild = {
  /** Chronological user/assistant turns to put before the new prompt in `AskOptions.messages`. */
  history: ChatTurn[];
  /**
   * Usable earlier pairs left out because they did not fit the budget (always the oldest ones).
   * The UI says "N earlier messages weren't sent"; store it as `MessageMetrics.droppedHistoryPairs`.
   */
  droppedPairs: number;
  /**
   * Questions left out because their reply failed, was empty or is missing (or the question itself
   * was empty). Not counted in `droppedPairs`.
   */
  skippedFailedPairs: number;
  /** Pairs included in `history` (`history.length / 2`). */
  keptPairs: number;
  /** Estimated tokens of `history`, including {@link HISTORY_MESSAGE_OVERHEAD_TOKENS} per message. */
  tokens: number;
};

/** Trimmed text of a message; tolerates corrupt stored data where `text` is not a string. */
function textOf(message: ChatUiMessage): string {
  return typeof message.text === "string" ? message.text.trim() : "";
}

/**
 * Whether an assistant reply may be sent back to the model as history.
 *
 * True when it has visible text and either no error, or it is a partial reply the user saw:
 * stopped by the user (`metrics.stopped`) or interrupted by a reload (`errorCode: "interrupted"`,
 * or the legacy English note older builds stored without a code). Any other error code
 * (including "repetition" and "context-overflow") or empty text makes it unusable.
 */
export function isSendableReply(reply: ChatUiMessage): boolean {
  if (reply.role !== "assistant" || !textOf(reply)) return false;
  const failed = Boolean(reply.error) || reply.errorCode !== undefined;
  if (!failed) return true;
  if (reply.metrics?.stopped === true) return true;
  if (reply.errorCode === "interrupted") return true;
  return (
    reply.errorCode === undefined &&
    typeof reply.error === "string" &&
    LEGACY_INTERRUPTED_NOTE.test(reply.error.trim())
  );
}

/** Token budget for history; 0 when the inputs are unusable, Infinity for an unlimited window. */
function historyBudget(contextTokens: number, budgetFraction: number | undefined): number {
  const fraction =
    budgetFraction === undefined || Number.isNaN(budgetFraction)
      ? HISTORY_BUDGET_FRACTION
      : Math.min(1, Math.max(0, budgetFraction));
  const context = Number.isNaN(contextTokens) ? 0 : Math.max(0, contextTokens);
  // Guard 0 × Infinity = NaN (a NaN budget would make every pair "fit").
  if (fraction === 0 || context === 0) return 0;
  return fraction * context;
}

/**
 * Choose the earlier conversation to send with a new prompt.
 *
 * @param prior Messages before the prompt being sent now (the prompt itself must not be included:
 *   a trailing question without a reply counts as a skipped failed pair).
 * @returns `history` for `askWithHarness({ messages: [...history, { role: "user", text: prompt }] })`
 *   plus counts for the UI.
 */
export function buildHistory(prior: readonly ChatUiMessage[], opts: BuildHistoryOptions): HistoryBuild {
  const estimate = opts.estimate ?? estimateTokens;
  const cost = (text: string): number => {
    const tokens = estimate(text);
    return (Number.isNaN(tokens) || tokens < 0 ? 0 : tokens) + HISTORY_MESSAGE_OVERHEAD_TOKENS;
  };
  const budget = historyBudget(opts.contextTokens, opts.budgetFraction);

  // 1. Walk user → assistant pairs.
  const pairs: Array<{ user: string; reply: string; tokens: number }> = [];
  let skippedFailedPairs = 0;
  for (let index = 0; index < prior.length; index++) {
    const message = prior[index];
    // A reply with no question before it cannot be sent on its own (only happens in corrupt data).
    if (!message || message.role !== "user") continue;
    const reply = prior[index + 1];
    if (!reply || reply.role !== "assistant") {
      skippedFailedPairs++;
      continue;
    }
    index++;
    const user = textOf(message);
    if (!user || !isSendableReply(reply)) {
      skippedFailedPairs++;
      continue;
    }
    const answer = textOf(reply);
    pairs.push({ user, reply: answer, tokens: cost(user) + cost(answer) });
  }

  // 2. Keep the newest contiguous run of pairs that fits the budget.
  let tokens = 0;
  let firstKept = pairs.length;
  while (firstKept > 0) {
    const pair = pairs[firstKept - 1];
    if (!pair || tokens + pair.tokens > budget) break;
    tokens += pair.tokens;
    firstKept--;
  }

  const history: ChatTurn[] = [];
  for (const pair of pairs.slice(firstKept)) {
    history.push({ role: "user", text: pair.user }, { role: "assistant", text: pair.reply });
  }
  return {
    history,
    droppedPairs: firstKept,
    skippedFailedPairs,
    keptPairs: pairs.length - firstKept,
    tokens,
  };
}

export type RegenerateSplit = {
  /** Messages before the question being answered again: pass to {@link buildHistory}. */
  prior: ChatUiMessage[];
  /** Trimmed text of that question: the prompt to send. */
  prompt: string;
  /** The question being answered again (the same object, kept in the conversation). */
  userMessage: ChatUiMessage;
  /**
   * Messages that stay before the new reply: `[...prior, userMessage]`. The regenerated reply and
   * everything after it are discarded; the conversation becomes `[...keep, newAssistantMessage]`.
   */
  keep: ChatUiMessage[];
};

/**
 * Split a conversation to answer the question behind `assistantId` again.
 *
 * The question is the nearest user message before that reply. Returns null when the id is not an
 * assistant message, no user message precedes it, or the question text is empty.
 */
export function splitForRegenerate(
  messages: readonly ChatUiMessage[],
  assistantId: string,
): RegenerateSplit | null {
  const replyIndex = messages.findIndex((m) => m.id === assistantId && m.role === "assistant");
  if (replyIndex < 0) return null;
  let userIndex = replyIndex - 1;
  while (userIndex >= 0 && messages[userIndex]?.role !== "user") userIndex--;
  const userMessage = messages[userIndex];
  if (userIndex < 0 || !userMessage) return null;
  const prompt = textOf(userMessage);
  if (!prompt) return null;
  return {
    prior: messages.slice(0, userIndex),
    prompt,
    userMessage,
    keep: messages.slice(0, userIndex + 1),
  };
}

export type EditSplit = {
  /** Messages before the edited question: pass to {@link buildHistory}. */
  prior: ChatUiMessage[];
  /** Trimmed new text: the prompt to send. */
  prompt: string;
  /**
   * The replacement user message: only id, role, text and createdAt (stale fields are dropped), plus
   * the original's recipe `pin` when the text is unchanged (resent as it was, the recipe's first step
   * runs again; a changed question is a new question). Keeps the original id and createdAt unless
   * `replacement` overrides them.
   */
  userMessage: ChatUiMessage;
  /**
   * Messages that stay before the new reply: `[...prior, userMessage]`. The original question,
   * its reply and everything after are discarded; the conversation becomes
   * `[...keep, newAssistantMessage]`. `prior.length === 0` means the first message was edited.
   */
  keep: ChatUiMessage[];
};

/**
 * Split a conversation to replace the user message `userId` with `newText` and answer it.
 *
 * Returns null when the id is not a user message or `newText` is blank.
 *
 * @param replacement Optional id / createdAt for the replacement message (for example a fresh id
 *   and the send time, to treat it as a new message); defaults to the original's.
 */
export function splitForEdit(
  messages: readonly ChatUiMessage[],
  userId: string,
  newText: string,
  replacement: { id?: string; createdAt?: number } = {},
): EditSplit | null {
  const index = messages.findIndex((m) => m.id === userId && m.role === "user");
  const original = messages[index];
  if (index < 0 || !original) return null;
  const prompt = typeof newText === "string" ? newText.trim() : "";
  if (!prompt) return null;
  const createdAt = replacement.createdAt ?? original.createdAt;
  const samePin = original.pin !== undefined && textOf(original) === prompt;
  const userMessage: ChatUiMessage = {
    id: replacement.id ?? original.id,
    role: "user",
    text: prompt,
    ...(createdAt !== undefined ? { createdAt } : {}),
    ...(samePin ? { pin: original.pin } : {}),
  };
  const prior = messages.slice(0, index);
  return { prior, prompt, userMessage, keep: [...prior, userMessage] };
}
