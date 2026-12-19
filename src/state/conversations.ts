import type { ToolStepRecord } from "keyhole-harness";
import { graphemesOf } from "../lib/graphemes";
import { finalizeActivity } from "./activity";
import { sanitizeEvidence } from "./evidence";
import type {
  ActivityStep,
  ChatErrorCode,
  ChatUiMessage,
  Conversation,
  MessageMetrics,
  NoticeCode,
  RecipePin,
} from "./types";

/**
 * Local persistence for chat conversations (browser localStorage, no backend).
 *
 * Storage layout (v2):
 * - `tiny-harness.conversations.index.v2` → `{ v: 2, chats: [{ id, updatedAt }] }`, newest first. It is a
 *   cache and a change signal for other tabs; the per-chat keys are the source of truth (chats missing
 *   from the index are found by scanning keys, index entries without a chat are ignored).
 * - `tiny-harness.conversation.v2.<id>` → one compacted conversation per key. A save rewrites only the
 *   chats that changed, and two tabs never overwrite each other's chats.
 *
 * Compaction: messages with an `activity` timeline persist that timeline only; `thinking` and
 * `toolSteps` are rebuilt from it on load. Stored tool records keep summary, resultChars and durationMs
 * but drop the full result. A reply's `evidence` (what it was based on) is stored capped: at most 8
 * files with 40 ranges per list (src/state/evidence.ts). Nothing here stores user-facing English: an
 * interrupted reply gets `errorCode: "interrupted"` and the UI translates it.
 */

/** Legacy v1 key: every chat in one JSON array. Migrated to v2 (then removed) on the first load. */
export const CONVERSATIONS_STORAGE_KEY = "tiny-harness.conversations.v1";
/** v2 index key (see the module comment). */
export const CONVERSATION_INDEX_STORAGE_KEY = "tiny-harness.conversations.index.v2";
/** v2 per-chat key prefix; the conversation id follows it. */
export const CONVERSATION_STORAGE_KEY_PREFIX = "tiny-harness.conversation.v2.";
/** Id of the chat that was open last (JSON string or null). */
export const ACTIVE_CONVERSATION_STORAGE_KEY = "tiny-harness.active-conversation.v1";
/** Default cap on stored chats; the oldest (by updatedAt) are dropped beyond it. */
export const MAX_SAVED_CONVERSATIONS = 50;

const STORAGE_VERSION = 2;
const MAX_STORED_JSON_CHARS = 2_000;
const MAX_STORED_TEXT_CHARS = 2_000;
/** What deriveTitle() returns for an empty prompt; stored titles use "" (untitled) instead. */
const LEGACY_UNTITLED_TITLE = "New chat";

type UnknownRecord = Record<string, unknown>;
type ThinkingStep = Extract<ActivityStep, { kind: "thinking" }>;
type ToolStep = Extract<ActivityStep, { kind: "tool" }>;
type NarrationStep = Extract<ActivityStep, { kind: "narration" }>;
type NoticeStep = Extract<ActivityStep, { kind: "notice" }>;

// ---------------------------------------------------------------------------
// Ids & titles
// ---------------------------------------------------------------------------

/** New random conversation id ("c-<time>-<random>"). */
export function createConversationId(): string {
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** New random message id ("u-…" for user turns, "a-…" for assistant turns). */
export function createMessageId(prefix: "u" | "a"): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * First line of the first user message, stripped of Markdown noise, max 60 characters (counted
 * and cut by grapheme, so an emoji, a ZWJ sequence or a letter with its marks is never split).
 */
export function deriveTitle(text: string | undefined): string {
  const cleaned = (text ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[`*_#>|~]+/g, " ")
    .replace(/\[(.*?)\]\((.*?)\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "New chat";
  if (cleaned.length <= 60) return cleaned;
  const parts = graphemesOf(cleaned, 61);
  if (parts.length <= 60) return cleaned;
  const cut = parts.slice(0, 60).join("");
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 30 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

/**
 * deriveTitle() for storing on a Conversation: returns "" (untitled, shown as a translated
 * "New chat") instead of the English placeholder when the prompt has no usable text.
 */
export function deriveConversationTitle(text: string | undefined): string {
  const title = deriveTitle(text);
  return title === LEGACY_UNTITLED_TITLE ? "" : title;
}

function normalizeTitle(title: unknown, titleEdited: unknown): { title: string; edited: boolean } {
  const text = typeof title === "string" ? title.trim() : "";
  const edited = titleEdited === true && text.length > 0;
  return { title: !edited && text === LEGACY_UNTITLED_TITLE ? "" : text, edited };
}

/** Unique, non-blank string ids in their original order; anything but an array → undefined. */
export function sanitizeDocumentIds(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !item.trim() || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

/** localStorage key of one conversation. */
export function conversationStorageKey(id: string): string {
  return `${CONVERSATION_STORAGE_KEY_PREFIX}${id}`;
}

// ---------------------------------------------------------------------------
// Small guards
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

function num(value: unknown, fallback: number): number {
  return isFiniteNumber(value) ? value : fallback;
}

/** Delete `key` when present with a value that fails `guard`. */
function keepIf(rec: UnknownRecord, key: string, guard: (value: unknown) => boolean): void {
  if (key in rec && !guard(rec[key])) delete rec[key];
}

function jsonSize(value: unknown): number {
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function safeParse(raw: string | null): unknown {
  if (raw === null) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

/** Cut long text to `max` chars (ending with "…") without splitting a surrogate pair. */
function capText(value: unknown, max = MAX_STORED_TEXT_CHARS): string {
  const text = typeof value === "string" ? value : "";
  if (text.length <= max) return text;
  let cut = max - 1;
  const code = text.charCodeAt(cut - 1);
  if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
  return `${text.slice(0, cut)}…`;
}

function capArgs(args: Record<string, unknown>): Record<string, unknown> {
  return jsonSize(args) > MAX_STORED_JSON_CHARS ? { _truncated: true } : args;
}

// ---------------------------------------------------------------------------
// Activity helpers (rebuild of the legacy fields)
// ---------------------------------------------------------------------------

/** Reasoning text of a timeline: non-blank thinking-step texts, trimmed, joined with blank lines. */
export function thinkingFromActivity(steps: readonly ActivityStep[]): string {
  const parts: string[] = [];
  for (const step of steps) {
    if (step.kind !== "thinking") continue;
    const text = step.text.trim();
    if (text) parts.push(text);
  }
  return parts.join("\n\n");
}

/** The finished tool records of a timeline (tool steps that carry a `step`), in timeline order. */
export function toolRecordsFromActivity(steps: readonly ActivityStep[]): ToolStepRecord[] {
  const out: ToolStepRecord[] = [];
  for (const step of steps) {
    if (step.kind === "tool" && step.step) out.push(step.step);
  }
  return out;
}

function toolRecordKey(record: Pick<ToolStepRecord, "id" | "turn" | "name">): string {
  return `${record.turn}\u0000${record.id}\u0000${record.name}`;
}

/** True when every record of `toolSteps` also sits on a tool step of `activity` (multiset match). */
function activityCoversToolSteps(activity: readonly ActivityStep[], toolSteps: readonly ToolStepRecord[]): boolean {
  if (toolSteps.length === 0) return true;
  const available = new Map<string, number>();
  for (const record of toolRecordsFromActivity(activity)) {
    const key = toolRecordKey(record);
    available.set(key, (available.get(key) ?? 0) + 1);
  }
  for (const record of toolSteps) {
    const key = toolRecordKey(record);
    const left = available.get(key) ?? 0;
    if (left === 0) return false;
    available.set(key, left - 1);
  }
  return true;
}

// ---------------------------------------------------------------------------
// Compaction (save side)
// ---------------------------------------------------------------------------

function compactToolRecord(record: ToolStepRecord): ToolStepRecord {
  const { result: _result, ...rest } = record;
  const out: ToolStepRecord = {
    ...rest,
    args: capArgs(isRecord(rest.args) ? rest.args : {}),
    describe: capText(rest.describe),
    summary: capText(rest.summary),
  };
  if (rest.error !== undefined) out.error = capText(rest.error);
  return out;
}

function compactActivityStep(step: ActivityStep): ActivityStep {
  if (step.kind !== "tool") return step;
  const out: ToolStep = {
    ...step,
    args: capArgs(isRecord(step.args) ? step.args : {}),
    describe: capText(step.describe),
  };
  if (step.step) out.step = compactToolRecord(step.step);
  return out;
}

/**
 * The stored form of one message: live-only `isThinking` dropped, oversized tool args capped, tool
 * results dropped (summary / resultChars / durationMs kept). When the message has an activity
 * timeline, `thinking` and `toolSteps` are dropped as long as the timeline holds the same data (they
 * are rebuilt on load); messages without activity keep them. `evidence` is capped again (and dropped
 * when it is not a usable record). `streaming: true` is kept so the loader can mark the reply
 * interrupted.
 */
export function compactMessageForStorage(m: ChatUiMessage): ChatUiMessage {
  const { streaming, isThinking: _isThinking, thinking, toolSteps, activity, evidence, ...rest } = m;
  const out: ChatUiMessage = { ...rest };
  if (streaming === true) out.streaming = true;
  if (evidence !== undefined) {
    const capped = sanitizeEvidence(evidence);
    if (capped) out.evidence = capped;
  }
  if (activity) {
    out.activity = activity.map(compactActivityStep);
    if (thinking !== undefined && !thinkingFromActivity(activity)) out.thinking = thinking;
    if (toolSteps !== undefined && !activityCoversToolSteps(activity, toolSteps)) {
      out.toolSteps = toolSteps.map(compactToolRecord);
    }
  } else {
    if (thinking !== undefined) out.thinking = thinking;
    if (toolSteps !== undefined) out.toolSteps = toolSteps.map(compactToolRecord);
  }
  return out;
}

/**
 * The stored form of a conversation: compacted messages, sanitized `documentIds`, and the legacy
 * English "New chat" title (when not user-edited) turned into "" (untitled).
 */
export function compactConversationForStorage(conv: Conversation): Conversation {
  const { title, titleEdited, documentIds, messages, ...rest } = conv;
  const normalized = normalizeTitle(title, titleEdited);
  const out: Conversation = {
    ...rest,
    title: normalized.title,
    messages: messages.map(compactMessageForStorage),
  };
  if (normalized.edited) out.titleEdited = true;
  const docs = sanitizeDocumentIds(documentIds);
  if (docs) out.documentIds = docs;
  return out;
}

/** JSON written under the conversation's key (null when the value cannot be serialized). */
export function serializeConversation(conv: Conversation): string | null {
  try {
    return JSON.stringify({ v: STORAGE_VERSION, ...compactConversationForStorage(conv) });
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Restore (load side)
// ---------------------------------------------------------------------------

const CHAT_ERROR_CODES: Record<ChatErrorCode, true> = {
  "not-ready": true,
  "stopped-before-answer": true,
  "no-answer": true,
  interrupted: true,
  "context-overflow": true,
  unreachable: true,
  unauthorized: true,
  quota: true,
  "rate-limited": true,
  timeout: true,
  server: true,
  "gpu-lost": true,
  "invalid-request": true,
  repetition: true,
  "app-updated": true,
  unknown: true,
};

const NOTICE_CODES: Record<NoticeCode, true> = {
  "nudge-empty": true,
  "nudge-malformed": true,
  "nudge-no-text": true,
  masking: true,
  "overflow-recovery": true,
  "request-retry": true,
  "repetition-stopped": true,
  "history-trimmed": true,
  "thinking-stopped": true,
  "answer-loop-stopped": true,
  "skill-form": true,
};

function isChatErrorCode(value: unknown): value is ChatErrorCode {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(CHAT_ERROR_CODES, value);
}

function isNoticeCode(value: unknown): value is NoticeCode {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(NOTICE_CODES, value);
}

/** English sentences older builds stored as `error`; they become codes the UI translates. */
const LEGACY_ERROR_PATTERNS: ReadonlyArray<readonly [RegExp, ChatErrorCode]> = [
  [/^Interrupted — the page was closed or reloaded before this reply finished\.?$/, "interrupted"],
  [/^Stopped before the model wrote an answer\.?$/, "stopped-before-answer"],
  [/ is not loaded yet\. Load it from the model menu first\.?$/, "not-ready"],
  [/^Set the server URL and model name in the model menu/, "not-ready"],
];

function isLineNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

/**
 * A message's recipe pin (see `RecipePin`), or undefined when it is not one: a record with a
 * non-blank `recipeId` and `documentId`. The line range survives only as positive integers with
 * `startLine <= endLine` (an `endLine` needs a `startLine`); a bad range is dropped and the pin is
 * kept. Unknown fields are kept as they are, so a pin a newer version stored survives a re-save.
 * Used when chats are restored and when a pin reaches the state hook from the UI.
 */
export function sanitizeRecipePin(value: unknown): RecipePin | undefined {
  if (!isRecord(value)) return undefined;
  const { recipeId, documentId } = value;
  if (!isString(recipeId) || !recipeId.trim() || !isString(documentId) || !documentId.trim()) return undefined;
  // Built from the fields checked above (an own-property spread alone would drop inherited ones).
  const pin: UnknownRecord = { ...value, recipeId, documentId };
  keepIf(pin, "startLine", isLineNumber);
  keepIf(pin, "endLine", isLineNumber);
  const start = pin.startLine;
  const end = pin.endLine;
  if (end !== undefined && (start === undefined || (start as number) > (end as number))) {
    delete pin.startLine;
    delete pin.endLine;
  }
  return pin as RecipePin;
}

function sanitizeParams(value: unknown): Record<string, string | number> | undefined {
  if (!isRecord(value)) return undefined;
  const out: Record<string, string | number> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "string" || isFiniteNumber(item)) out[key] = item;
  }
  return out;
}

function sanitizeToolRecord(raw: unknown): ToolStepRecord | null {
  if (!isRecord(raw)) return null;
  const r: UnknownRecord = { ...raw };
  r.id = isString(r.id) ? r.id : "";
  r.turn = num(r.turn, 1);
  r.name = isString(r.name) ? r.name : "";
  r.args = isRecord(r.args) ? r.args : {};
  r.describe = isString(r.describe) ? r.describe : "";
  r.summary = isString(r.summary) ? r.summary : "";
  r.startedAt = num(r.startedAt, 0);
  r.durationMs = num(r.durationMs, 0);
  r.resultChars = num(r.resultChars, 0);
  r.resultTokens = num(r.resultTokens, 0);
  keepIf(r, "deduped", isBoolean);
  keepIf(r, "masked", isBoolean);
  keepIf(r, "repaired", isBoolean);
  keepIf(r, "sameAsToolTurn", isFiniteNumber);
  keepIf(r, "error", isString);
  keepIf(r, "result", isRecord);
  return r as ToolStepRecord;
}

function sanitizeActivityStep(raw: unknown, index: number): ActivityStep | null {
  if (!isRecord(raw)) return null;
  const s: UnknownRecord = { ...raw };
  if (!isString(s.id) || !s.id) s.id = `${String(s.kind)}-${index}`;
  s.turn = num(s.turn, 1);
  switch (s.kind) {
    case "thinking": {
      if (!isString(s.text)) s.text = "";
      const startedAt = num(s.startedAt, 0);
      s.startedAt = startedAt;
      s.lastDeltaAt = num(s.lastDeltaAt, startedAt);
      keepIf(s, "endedAt", isFiniteNumber);
      return s as ThinkingStep;
    }
    case "tool": {
      if (!isString(s.callId)) s.callId = "";
      if (!isString(s.name)) s.name = "";
      if (!isString(s.describe)) s.describe = "";
      if (!isRecord(s.args)) s.args = {};
      s.startedAt = num(s.startedAt, 0);
      keepIf(s, "endedAt", isFiniteNumber);
      if (s.status !== "running" && s.status !== "done" && s.status !== "error") s.status = "done";
      if ("step" in s) {
        const record = sanitizeToolRecord(s.step);
        if (record) s.step = record;
        else delete s.step;
      }
      return s as ToolStep;
    }
    case "narration": {
      if (!isString(s.text)) s.text = "";
      s.at = num(s.at, 0);
      return s as NarrationStep;
    }
    case "notice": {
      if (s.tone !== "info" && s.tone !== "warn") s.tone = "info";
      if (!isString(s.text)) s.text = "";
      s.at = num(s.at, 0);
      keepIf(s, "key", isString);
      keepIf(s, "code", isNoticeCode);
      if ("params" in s) {
        const params = sanitizeParams(s.params);
        if (params) s.params = params;
        else delete s.params;
      }
      return s as NoticeStep;
    }
    default:
      return null;
  }
}

function sanitizeMetrics(raw: unknown, fallbackStart: number): MessageMetrics | null {
  if (!isRecord(raw)) return null;
  const m: UnknownRecord = { ...raw };
  if (!isString(m.modelLabel)) m.modelLabel = "";
  m.startedAt = num(m.startedAt, fallbackStart);
  // The speed and its "estimated" flag ("~" in the UI) travel together: a flag without a speed, or
  // one of another type, is dropped; a valid one is kept as stored.
  keepIf(m, "decodeTps", isFiniteNumber);
  keepIf(m, "decodeTpsEstimated", isBoolean);
  if (!("decodeTps" in m)) delete m.decodeTpsEstimated;
  if ("requestLog" in m) {
    if (Array.isArray(m.requestLog)) m.requestLog = m.requestLog.filter(isRecord);
    else delete m.requestLog;
  }
  return m as MessageMetrics;
}

/** Latest timestamp known for a message (used to settle a reply that never finished). */
function lastKnownTimestamp(msg: ChatUiMessage): number {
  let latest = isFiniteNumber(msg.createdAt) ? msg.createdAt : 0;
  const bump = (value: unknown) => {
    if (isFiniteNumber(value) && value > latest) latest = value;
  };
  if (msg.metrics) {
    bump(msg.metrics.startedAt);
    bump(msg.metrics.firstThinkingAt);
    bump(msg.metrics.firstTextAt);
    bump(msg.metrics.endedAt);
  }
  for (const step of msg.activity ?? []) {
    if (step.kind === "thinking") {
      bump(step.startedAt);
      bump(step.lastDeltaAt);
      bump(step.endedAt);
    } else if (step.kind === "tool") {
      bump(step.startedAt);
      bump(step.endedAt);
    } else {
      bump(step.at);
    }
  }
  return latest;
}

function restoreMessage(raw: unknown, keepStreaming: boolean): ChatUiMessage | null {
  if (!isRecord(raw)) return null;
  if (!isString(raw.id) || !raw.id || (raw.role !== "user" && raw.role !== "assistant")) return null;
  const m: UnknownRecord = { ...raw };
  if (!isString(m.text)) m.text = "";
  keepIf(m, "createdAt", isFiniteNumber);
  keepIf(m, "thinking", isString);
  keepIf(m, "error", isString);
  keepIf(m, "bypassed", isBoolean);
  keepIf(m, "savingsPercent", isFiniteNumber);
  keepIf(m, "finalSentTokens", isFiniteNumber);
  keepIf(m, "rawDocumentsTokens", isFiniteNumber);
  keepIf(m, "citations", isRecord);
  if ("evidence" in m) {
    // Malformed parts are dropped, the well-formed rest is kept; an unusable record goes entirely.
    const evidence = sanitizeEvidence(m.evidence);
    if (evidence) m.evidence = evidence;
    else delete m.evidence;
  }
  if ("pin" in m) {
    const pin = sanitizeRecipePin(m.pin);
    if (pin) m.pin = pin;
    else delete m.pin;
  }
  if ("errorCode" in m && !isChatErrorCode(m.errorCode)) {
    if (isString(m.errorCode)) m.errorCode = "unknown";
    else delete m.errorCode;
  }
  if ("errorParams" in m) {
    const params = sanitizeParams(m.errorParams);
    if (params) m.errorParams = params;
    else delete m.errorParams;
  }
  if ("metrics" in m) {
    const metrics = sanitizeMetrics(m.metrics, num(m.createdAt, 0));
    if (metrics) m.metrics = metrics;
    else delete m.metrics;
  }
  if ("activity" in m) {
    if (Array.isArray(m.activity)) {
      m.activity = m.activity
        .map((step, i) => sanitizeActivityStep(step, i))
        .filter((step): step is ActivityStep => step !== null);
    } else {
      delete m.activity;
    }
  }
  if ("toolSteps" in m) {
    if (Array.isArray(m.toolSteps)) {
      m.toolSteps = m.toolSteps.map(sanitizeToolRecord).filter((r): r is ToolStepRecord => r !== null);
    } else {
      delete m.toolSteps;
    }
  }
  const wasStreaming = m.streaming === true || m.isThinking === true;
  delete m.streaming;
  delete m.isThinking;

  const msg = m as ChatUiMessage;
  if (!msg.errorCode && msg.error) {
    for (const [pattern, code] of LEGACY_ERROR_PATTERNS) {
      if (pattern.test(msg.error)) {
        msg.errorCode = code;
        delete msg.error;
        break;
      }
    }
  }
  // Rebuild what the compact form dropped (v1 messages keep whatever they stored).
  if (msg.activity) {
    if (msg.thinking === undefined) {
      const thinking = thinkingFromActivity(msg.activity);
      if (thinking) msg.thinking = thinking;
    }
    if (msg.toolSteps === undefined) {
      const records = toolRecordsFromActivity(msg.activity);
      if (records.length > 0) msg.toolSteps = records;
    }
  }

  if (wasStreaming && keepStreaming) {
    msg.streaming = true;
    const last = msg.activity?.[msg.activity.length - 1];
    if (last && last.kind === "thinking" && last.endedAt === undefined) msg.isThinking = true;
    return msg;
  }

  // Settle at the last known moment (not "now"): a running tool must not look like it ran for days.
  const settledAt = lastKnownTimestamp(msg);
  if (msg.activity) msg.activity = finalizeActivity(msg.activity, settledAt, { aborted: true });
  if (wasStreaming) {
    msg.streaming = false;
    if (msg.role === "assistant" && !msg.errorCode && !msg.error) msg.errorCode = "interrupted";
    if (msg.metrics && msg.metrics.endedAt === undefined) msg.metrics = { ...msg.metrics, endedAt: settledAt };
  }
  return msg;
}

/**
 * Turn a parsed stored value (v2 record or v1 array entry) into a Conversation, or null when it is
 * not one. Never throws. Invalid messages are skipped and a chat without valid messages is null.
 * Replies saved mid-stream come back interrupted (`streaming: false`, `errorCode: "interrupted"`,
 * partial text kept, activity settled) unless `keepStreaming` is set. `thinking` / `toolSteps`
 * dropped by compaction are rebuilt from the activity timeline.
 */
export function restoreStoredConversation(
  raw: unknown,
  options: { id?: string; keepStreaming?: boolean } = {},
): Conversation | null {
  if (!isRecord(raw)) return null;
  const id = options.id ?? raw.id;
  if (!isString(id) || !id) return null;
  if (!Array.isArray(raw.messages)) return null;
  const keepStreaming = options.keepStreaming === true;
  const messages: ChatUiMessage[] = [];
  for (const item of raw.messages) {
    const msg = restoreMessage(item, keepStreaming);
    if (msg) messages.push(msg);
  }
  if (messages.length === 0) return null;

  const times = messages.map((m) => m.createdAt).filter(isFiniteNumber);
  const createdAt = isFiniteNumber(raw.createdAt)
    ? raw.createdAt
    : times.length > 0
      ? Math.min(...times)
      : num(raw.updatedAt, 0);
  const updatedAt = isFiniteNumber(raw.updatedAt)
    ? raw.updatedAt
    : times.length > 0
      ? Math.max(createdAt, ...times)
      : createdAt;
  const titleSource = isString(raw.title)
    ? raw.title
    : deriveConversationTitle(messages.find((m) => m.role === "user")?.text);
  const { title, edited } = normalizeTitle(titleSource, raw.titleEdited);
  const docs = sanitizeDocumentIds(raw.documentIds);

  const c: UnknownRecord = { ...raw };
  delete c.v;
  delete c.titleEdited;
  delete c.documentIds;
  c.id = id;
  c.title = title;
  c.createdAt = createdAt;
  c.updatedAt = updatedAt;
  c.messages = messages;
  if (edited) c.titleEdited = true;
  if (docs) c.documentIds = docs;
  return c as Conversation;
}

/** Newest first (by updatedAt). Returns a new array. */
export function sortConversations<T extends { updatedAt: number }>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => b.updatedAt - a.updatedAt);
}

// ---------------------------------------------------------------------------
// Storage plumbing
// ---------------------------------------------------------------------------

/** The part of the Web Storage API the store uses (tests pass an in-memory fake). */
export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

/** Stand-in when localStorage is missing or blocked: reads are empty, writes fail as "unavailable". */
const UNAVAILABLE_STORAGE: StorageLike = {
  length: 0,
  key: () => null,
  getItem: () => null,
  setItem: () => {
    throw new Error("localStorage is not available");
  },
  removeItem: () => undefined,
};

function resolveBrowserStorage(): StorageLike | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function safeGet(storage: StorageLike, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeRemove(storage: StorageLike, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // ignore
  }
}

/** A storage write failed because the browser's storage quota is used up (Web Storage or IndexedDB). */
export function isQuotaError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const { name, code } = err as { name?: unknown; code?: unknown };
  return name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED" || code === 22 || code === 1014;
}

function trySet(storage: StorageLike, key: string, value: string): "ok" | "quota" | "error" {
  try {
    storage.setItem(key, value);
    return "ok";
  } catch (err) {
    return isQuotaError(err) ? "quota" : "error";
  }
}

/** Ids of every stored v2 chat key (scan). */
function listStoredChatIds(storage: StorageLike): string[] {
  const ids: string[] = [];
  let count = 0;
  try {
    count = storage.length;
  } catch {
    return ids;
  }
  for (let i = 0; i < count; i++) {
    let key: string | null = null;
    try {
      key = storage.key(i);
    } catch {
      key = null;
    }
    if (key && key.startsWith(CONVERSATION_STORAGE_KEY_PREFIX)) {
      const id = key.slice(CONVERSATION_STORAGE_KEY_PREFIX.length);
      if (id) ids.push(id);
    }
  }
  return ids;
}

function readChat(storage: StorageLike, id: string, keepStreaming = false): Conversation | null {
  return restoreStoredConversation(safeParse(safeGet(storage, conversationStorageKey(id))), { id, keepStreaming });
}

function readIndexEntries(storage: StorageLike): Map<string, number> {
  const entries = new Map<string, number>();
  const parsed = safeParse(safeGet(storage, CONVERSATION_INDEX_STORAGE_KEY));
  const list: unknown[] = isRecord(parsed) && Array.isArray(parsed.chats) ? parsed.chats : [];
  for (const entry of list) {
    if (isRecord(entry) && isString(entry.id) && entry.id && isFiniteNumber(entry.updatedAt)) {
      entries.set(entry.id, entry.updatedAt);
    }
  }
  return entries;
}

/** What is stored right now: chat id → updatedAt, plus chat keys whose value is unreadable. */
type Ledger = { entries: Map<string, number>; garbage: string[] };

function readLedger(storage: StorageLike): Ledger {
  const indexed = readIndexEntries(storage);
  const entries = new Map<string, number>();
  const garbage: string[] = [];
  for (const id of listStoredChatIds(storage)) {
    const known = indexed.get(id);
    if (known !== undefined) {
      entries.set(id, known);
      continue;
    }
    // Not in the index (another tab's write raced ours, or an interrupted save): read it.
    const conv = readChat(storage, id);
    if (conv) entries.set(id, conv.updatedAt);
    else garbage.push(id);
  }
  return { entries, garbage };
}

function byNewest(a: readonly [string, number], b: readonly [string, number]): number {
  return b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
}

function byOldest(a: readonly [string, number], b: readonly [string, number]): number {
  return a[1] - b[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
}

/** Best effort: the index is only a cache, so a failed write is not an error. */
function writeIndex(storage: StorageLike, entries: ReadonlyMap<string, number>): void {
  if (entries.size === 0) {
    if (safeGet(storage, CONVERSATION_INDEX_STORAGE_KEY) !== null) safeRemove(storage, CONVERSATION_INDEX_STORAGE_KEY);
    return;
  }
  const chats = [...entries].sort(byNewest).map(([id, updatedAt]) => ({ id, updatedAt }));
  const value = JSON.stringify({ v: STORAGE_VERSION, chats });
  if (safeGet(storage, CONVERSATION_INDEX_STORAGE_KEY) === value) return;
  trySet(storage, CONVERSATION_INDEX_STORAGE_KEY, value);
}

type PersistItem = { id: string; updatedAt: number; json: string };

type SpaceContext = {
  /** Written or dropped during this call. */
  isSettled(id: string): boolean;
  /** Drop a batch chat that has not been written yet (reported in evictedIds, never written). */
  evictPending(id: string): void;
};

type PersistResult = {
  storedIds: string[];
  evictedIds: string[];
  failure: "quota" | "unavailable" | null;
};

/**
 * Write `items` (newest first), remove `removals`, keep at most `maxConversations` chats and update
 * the index. On QuotaExceededError the oldest unprotected chat is evicted, one at a time, until the
 * write fits. An unprotected item that is itself the oldest is dropped instead. When nothing is left
 * to evict, the evictions made for that item are undone and the call reports "quota".
 */
function persistConversations(
  storage: StorageLike,
  items: readonly PersistItem[],
  removals: readonly string[],
  protectedIds: ReadonlySet<string>,
  maxConversations: number,
  freeExtraSpace?: (current: PersistItem, ctx: SpaceContext) => boolean,
): PersistResult {
  const ledger = readLedger(storage);
  const evicted: string[] = [];
  const dropped = new Set<string>();
  const stored = new Set<string>();
  let failure: PersistResult["failure"] = null;

  const removeStored = (id: string) => {
    safeRemove(storage, conversationStorageKey(id));
    ledger.entries.delete(id);
  };
  const drop = (id: string) => {
    if (dropped.has(id)) return;
    dropped.add(id);
    evicted.push(id);
    if (ledger.entries.has(id)) removeStored(id);
  };

  for (const id of removals) removeStored(id);

  // Max count: decide which chats survive before writing anything.
  const combined = new Map(ledger.entries);
  for (const item of items) combined.set(item.id, item.updatedAt);
  let excess = combined.size - maxConversations;
  if (excess > 0) {
    const candidates = [...combined].filter(([id]) => !protectedIds.has(id)).sort(byOldest);
    for (const [id] of candidates) {
      if (excess <= 0) break;
      drop(id);
      excess -= 1;
    }
  }

  const ctx: SpaceContext = {
    isSettled: (id) => stored.has(id) || dropped.has(id),
    evictPending: (id) => drop(id),
  };

  const queue = [...items].sort((a, b) => b.updatedAt - a.updatedAt);
  for (const item of queue) {
    if (dropped.has(item.id)) continue;
    const key = conversationStorageKey(item.id);
    if (safeGet(storage, key) === item.json) {
      ledger.entries.set(item.id, item.updatedAt);
      stored.add(item.id);
      continue;
    }
    const backups: Array<{ id: string; raw: string; updatedAt: number; wasStored: boolean }> = [];
    const rollback = () => {
      for (const backup of backups.reverse()) {
        if (trySet(storage, conversationStorageKey(backup.id), backup.raw) === "ok") {
          ledger.entries.set(backup.id, backup.updatedAt);
          dropped.delete(backup.id);
          if (backup.wasStored) stored.add(backup.id);
        } else {
          evicted.push(backup.id);
        }
      }
      backups.length = 0;
    };
    for (;;) {
      const outcome = trySet(storage, key, item.json);
      if (outcome === "ok") {
        ledger.entries.set(item.id, item.updatedAt);
        stored.add(item.id);
        for (const backup of backups) evicted.push(backup.id);
        break;
      }
      if (outcome === "error") {
        rollback();
        failure = failure ?? "unavailable";
        break;
      }
      // Quota. Free space without losing anything first.
      const garbageId = ledger.garbage.shift();
      if (garbageId !== undefined) {
        safeRemove(storage, conversationStorageKey(garbageId));
        continue;
      }
      if (freeExtraSpace?.(item, ctx)) continue;
      let victim: readonly [string, number] | undefined;
      for (const entry of ledger.entries) {
        if (entry[0] === item.id || protectedIds.has(entry[0])) continue;
        if (!victim || byOldest(entry, victim) < 0) victim = entry;
      }
      if (!protectedIds.has(item.id) && (!victim || item.updatedAt <= victim[1])) {
        // The item itself is the oldest chat left: it is the one that goes.
        rollback();
        drop(item.id);
        break;
      }
      if (!victim) {
        rollback();
        failure = "quota";
        break;
      }
      const [victimId, victimUpdatedAt] = victim;
      const raw = safeGet(storage, conversationStorageKey(victimId));
      removeStored(victimId);
      dropped.add(victimId);
      const wasStored = stored.delete(victimId);
      if (raw !== null) backups.push({ id: victimId, raw, updatedAt: victimUpdatedAt, wasStored });
    }
  }

  writeIndex(storage, ledger.entries);
  return { storedIds: [...stored], evictedIds: [...new Set(evicted)], failure };
}

type MigrationResult = {
  migrated: number;
  evictedIds: string[];
  /** v1 chats that could not be written yet (still in the v1 key); served from memory. */
  pending: Conversation[];
};

/**
 * Move the v1 single-key list to per-chat v2 keys. A chat already in v2 with the same or a newer
 * updatedAt is skipped, so an interrupted migration can run again safely. The v1 key is removed
 * only after every chat was written (or dropped by the quota / max-count rules, which are
 * reported). Under quota pressure the v1 value is first rewritten without the chats already
 * migrated, then the oldest unmigrated chats are dropped.
 */
function migrateLegacyConversations(
  storage: StorageLike,
  protectedIds: ReadonlySet<string>,
  maxConversations: number,
): MigrationResult {
  const raw = safeGet(storage, CONVERSATIONS_STORAGE_KEY);
  if (raw === null) return { migrated: 0, evictedIds: [], pending: [] };
  const parsed = safeParse(raw);
  if (!Array.isArray(parsed)) {
    // Nothing salvageable.
    safeRemove(storage, CONVERSATIONS_STORAGE_KEY);
    return { migrated: 0, evictedIds: [], pending: [] };
  }

  const byId = new Map<string, { conv: Conversation; raw: unknown }>();
  for (const entry of parsed) {
    const conv = restoreStoredConversation(entry);
    if (!conv) continue;
    const previous = byId.get(conv.id);
    if (!previous || conv.updatedAt >= previous.conv.updatedAt) byId.set(conv.id, { conv, raw: entry });
  }

  const existing = readLedger(storage).entries;
  const todo: Array<{ conv: Conversation; raw: unknown; item: PersistItem }> = [];
  for (const { conv, raw: entry } of byId.values()) {
    const storedAt = existing.get(conv.id);
    if (storedAt !== undefined && storedAt >= conv.updatedAt) continue;
    const json = serializeConversation(conv);
    if (json === null) continue;
    todo.push({ conv, raw: entry, item: { id: conv.id, updatedAt: conv.updatedAt, json } });
  }

  let legacyCount = parsed.length;
  const rewriteLegacy = (rest: ReadonlyArray<{ raw: unknown }>): boolean => {
    if (trySet(storage, CONVERSATIONS_STORAGE_KEY, JSON.stringify(rest.map((t) => t.raw))) !== "ok") return false;
    legacyCount = rest.length;
    return true;
  };
  const freeExtraSpace = (current: PersistItem, ctx: SpaceContext): boolean => {
    const remaining = todo.filter((t) => !ctx.isSettled(t.conv.id));
    // 1. Lossless: the v1 value still holds chats that are already in v2 (or dropped).
    if (remaining.length < legacyCount) return rewriteLegacy(remaining);
    // 2. Drop the oldest unmigrated chat that is older than the one being written.
    let victim: (typeof todo)[number] | undefined;
    for (const t of remaining) {
      if (t.conv.id === current.id || protectedIds.has(t.conv.id) || t.conv.updatedAt > current.updatedAt) continue;
      if (!victim || t.conv.updatedAt < victim.conv.updatedAt) victim = t;
    }
    if (!victim) return false;
    const victimId = victim.conv.id;
    ctx.evictPending(victimId);
    return rewriteLegacy(remaining.filter((t) => t.conv.id !== victimId));
  };

  const result = persistConversations(
    storage,
    todo.map((t) => t.item),
    [],
    protectedIds,
    maxConversations,
    freeExtraSpace,
  );
  if (result.failure === null) {
    safeRemove(storage, CONVERSATIONS_STORAGE_KEY);
    return { migrated: result.storedIds.length, evictedIds: result.evictedIds, pending: [] };
  }
  // Incomplete: keep v1 with only the chats that are not in v2 yet (the next load retries them).
  const done = new Set([...result.storedIds, ...result.evictedIds]);
  const pending = todo.filter((t) => !done.has(t.conv.id));
  if (pending.length < legacyCount) rewriteLegacy(pending);
  return { migrated: result.storedIds.length, evictedIds: result.evictedIds, pending: pending.map((t) => t.conv) };
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

/** Options for createConversationStore. */
export type ConversationStoreOptions = {
  /** Defaults to window.localStorage when available; null (or no window) = unavailable. */
  storage?: StorageLike | null;
  /** Default MAX_SAVED_CONVERSATIONS (50). */
  maxConversations?: number;
};

/**
 * Result of a save. `evictedIds` lists chats removed from storage to make room (quota) or to stay
 * under the max count, oldest first; drop them from state and raise toast "storage-trimmed"
 * ({ count }). `ok: false` + "quota": a chat did not fit even after evicting everything allowed (the
 * evictions made for it were undone) → toast "storage-full". "unavailable": storage is missing or
 * blocked.
 */
export type ConversationSaveResult =
  | { ok: true; evictedIds: string[] }
  | { ok: false; reason: "quota" | "unavailable"; evictedIds: string[] };

/** Result of loadAll(). */
export type ConversationLoadResult = {
  /** Every readable chat, newest first. */
  conversations: Conversation[];
  /** Chats dropped while migrating v1 data (quota or max count), oldest first. */
  evictedIds: string[];
  /** v1 chats moved to the v2 layout during this call (0 when there was nothing to migrate). */
  migrated: number;
};

/** Per-chat conversation persistence. Every method is synchronous and never throws. */
export type ConversationStore = {
  /**
   * Read every stored chat (migrating the v1 key first). Invalid JSON or shapes are skipped.
   * Replies saved mid-stream come back interrupted. `protectedIds` (plus the stored active id) are
   * never dropped by the migration.
   */
  loadAll(options?: { protectedIds?: readonly string[] }): ConversationLoadResult;
  /**
   * Read one chat, e.g. after a cross-tab "upsert". `keepStreaming` keeps a reply that another tab
   * is still streaming live (streaming: true) instead of marking it interrupted.
   */
  load(id: string, options?: { keepStreaming?: boolean }): Conversation | null;
  /** Ids of the stored chats, newest first. */
  listIds(): string[];
  /**
   * Write one chat and the index. The chat itself and `protectedIds` (the active chat) are never
   * evicted. A chat without messages is not stored (an older stored copy is removed).
   */
  save(conv: Conversation, options?: { protectedIds?: readonly string[] }): ConversationSaveResult;
  /**
   * Write several chats (newest first) and the index once. Only `protectedIds` are never evicted:
   * an unprotected chat of the batch that is the oldest when space runs out is dropped (reported).
   * Chats missing from `convs` are left alone (use remove / removeAll for deletions).
   */
  saveMany(convs: readonly Conversation[], protectedIds?: readonly string[]): ConversationSaveResult;
  /** Delete one chat (and its index entry). */
  remove(id: string): void;
  /** Delete every chat key, the index and the legacy v1 key. */
  removeAll(): void;
};

/** Create a store over `options.storage` (default: window.localStorage, else unavailable). */
export function createConversationStore(options: ConversationStoreOptions = {}): ConversationStore {
  const storage =
    options.storage === null ? UNAVAILABLE_STORAGE : (options.storage ?? resolveBrowserStorage() ?? UNAVAILABLE_STORAGE);
  const requestedMax = options.maxConversations;
  const maxConversations =
    requestedMax !== undefined && Number.isFinite(requestedMax) && requestedMax >= 1
      ? Math.floor(requestedMax)
      : MAX_SAVED_CONVERSATIONS;

  const saveMany = (convs: readonly Conversation[], protectedIds: readonly string[] = []): ConversationSaveResult => {
    const latest = new Map<string, Conversation>();
    for (const conv of convs) {
      if (conv && isString(conv.id) && conv.id) latest.set(conv.id, conv);
    }
    const items: PersistItem[] = [];
    const removals: string[] = [];
    let serializeFailed = false;
    for (const conv of latest.values()) {
      if (!Array.isArray(conv.messages) || conv.messages.length === 0) {
        removals.push(conv.id);
        continue;
      }
      const json = serializeConversation(conv);
      if (json === null) {
        serializeFailed = true;
        continue;
      }
      items.push({ id: conv.id, updatedAt: num(conv.updatedAt, 0), json });
    }
    const result = persistConversations(storage, items, removals, new Set(protectedIds), maxConversations);
    const failure = result.failure ?? (serializeFailed ? "unavailable" : null);
    return failure ? { ok: false, reason: failure, evictedIds: result.evictedIds } : { ok: true, evictedIds: result.evictedIds };
  };

  return {
    loadAll(loadOptions = {}) {
      const protectedIds = new Set<string>(loadOptions.protectedIds ?? []);
      const activeId = loadActiveConversationId(storage);
      if (activeId) protectedIds.add(activeId);
      const migration = migrateLegacyConversations(storage, protectedIds, maxConversations);
      const byId = new Map<string, Conversation>();
      for (const id of listStoredChatIds(storage)) {
        const conv = readChat(storage, id);
        if (conv) byId.set(id, conv);
      }
      for (const conv of migration.pending) {
        const current = byId.get(conv.id);
        if (!current || current.updatedAt < conv.updatedAt) byId.set(conv.id, conv);
      }
      return {
        conversations: sortConversations([...byId.values()]),
        evictedIds: migration.evictedIds,
        migrated: migration.migrated,
      };
    },
    load(id, loadOptions = {}) {
      if (!id) return null;
      return readChat(storage, id, loadOptions.keepStreaming === true);
    },
    listIds() {
      return [...readLedger(storage).entries].sort(byNewest).map(([id]) => id);
    },
    save(conv, saveOptions = {}) {
      return saveMany([conv], [...(saveOptions.protectedIds ?? []), conv.id]);
    },
    saveMany,
    remove(id) {
      if (!id) return;
      safeRemove(storage, conversationStorageKey(id));
      const ledger = readLedger(storage);
      ledger.entries.delete(id);
      writeIndex(storage, ledger.entries);
    },
    removeAll() {
      for (const id of listStoredChatIds(storage)) safeRemove(storage, conversationStorageKey(id));
      safeRemove(storage, CONVERSATION_INDEX_STORAGE_KEY);
      safeRemove(storage, CONVERSATIONS_STORAGE_KEY);
    },
  };
}

let defaultStore: ConversationStore | null = null;

/** Shared store over window.localStorage (created on first use). */
export function getDefaultConversationStore(): ConversationStore {
  if (!defaultStore) defaultStore = createConversationStore();
  return defaultStore;
}

/** @deprecated Use `getDefaultConversationStore().loadAll()`. Every stored chat, newest first. */
export function loadConversations(): Conversation[] {
  return getDefaultConversationStore().loadAll().conversations;
}

/**
 * @deprecated Use the store's save / saveMany / remove. Legacy full-list save: stored chats missing
 * from `list` are deleted (v1 semantics, so it can also delete chats another tab just created).
 * The stored active chat id is protected like `protectedIds`. `saved` = chats of `list` that are
 * stored afterwards.
 */
export function saveConversations(
  list: Conversation[],
  protectedIds: readonly string[] = [],
): { ok: boolean; saved: number; evictedIds: string[] } {
  const store = getDefaultConversationStore();
  const keep = new Set(list.filter((c) => c.messages.length > 0).map((c) => c.id));
  for (const id of store.listIds()) {
    if (!keep.has(id)) store.remove(id);
  }
  const activeId = loadActiveConversationId();
  const result = store.saveMany(list, activeId ? [...protectedIds, activeId] : protectedIds);
  const saved = store.listIds().filter((id) => keep.has(id)).length;
  return { ok: result.ok, saved, evictedIds: result.evictedIds };
}

/** Id of the chat that was open last, or null. Default storage: window.localStorage. */
export function loadActiveConversationId(storage: StorageLike | null = resolveBrowserStorage()): string | null {
  if (!storage) return null;
  const parsed = safeParse(safeGet(storage, ACTIVE_CONVERSATION_STORAGE_KEY));
  return isString(parsed) && parsed ? parsed : null;
}

/** Remember the open chat (null = new draft). Default storage: window.localStorage. */
export function saveActiveConversationId(id: string | null, storage: StorageLike | null = resolveBrowserStorage()): void {
  if (!storage) return;
  trySet(storage, ACTIVE_CONVERSATION_STORAGE_KEY, JSON.stringify(id));
}

// ---------------------------------------------------------------------------
// Cross-tab sync
// ---------------------------------------------------------------------------

/**
 * A change another tab made: "upsert" / "remove" carry the chat id; "index" means the index was
 * rewritten or storage was cleared (re-read the list).
 */
export type ConversationStorageChange =
  | { type: "upsert" | "remove"; id: string }
  | { type: "index"; id?: undefined };

/** Map a `storage` event's key / newValue to a conversation change (null for unrelated keys). */
export function parseConversationStorageEvent(event: {
  key: string | null;
  newValue: string | null;
}): ConversationStorageChange | null {
  const { key } = event;
  if (key === null) return { type: "index" }; // storage.clear()
  if (key === CONVERSATION_INDEX_STORAGE_KEY) return { type: "index" };
  if (!key.startsWith(CONVERSATION_STORAGE_KEY_PREFIX)) return null;
  const id = key.slice(CONVERSATION_STORAGE_KEY_PREFIX.length);
  if (!id) return null;
  return event.newValue === null ? { type: "remove", id } : { type: "upsert", id };
}

/** Anything that dispatches `storage` events (window by default). */
export type StorageEventSource = Pick<EventTarget, "addEventListener" | "removeEventListener">;

/**
 * Call `callback` for every change other tabs make to the v2 conversation keys (browsers do not fire
 * `storage` events in the tab that wrote). Returns an unsubscribe function; a no-op without window.
 */
export function subscribeToConversationStorage(
  callback: (change: ConversationStorageChange) => void,
  target: StorageEventSource | null | undefined = typeof window !== "undefined" ? window : undefined,
): () => void {
  if (!target) return () => undefined;
  const listener = (event: Event) => {
    if (!("key" in event)) return;
    const key = isString(event.key) ? event.key : null;
    const newValue = "newValue" in event && isString(event.newValue) ? event.newValue : null;
    const change = parseConversationStorageEvent({ key, newValue });
    if (change) callback(change);
  };
  target.addEventListener("storage", listener);
  return () => target.removeEventListener("storage", listener);
}

// ---------------------------------------------------------------------------
// Sidebar grouping
// ---------------------------------------------------------------------------

/** Sidebar date buckets, in display order. The UI translates them. */
export type DateGroupKey = "today" | "yesterday" | "previous7" | "previous30" | "older";

/** All date buckets in display order. */
export const DATE_GROUP_KEYS: readonly DateGroupKey[] = ["today", "yesterday", "previous7", "previous30", "older"];

/** One non-empty sidebar bucket. */
export type ConversationDateGroup<T extends { updatedAt: number } = Conversation> = {
  key: DateGroupKey;
  conversations: T[];
};

/** Start of the local calendar day `daysBack` days before the day of `ts` (DST-safe). */
function startOfLocalDay(ts: number, daysBack = 0): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - daysBack).getTime();
}

function dateGroupBoundaries(now: number): [number, number, number, number] {
  return [startOfLocalDay(now), startOfLocalDay(now, 1), startOfLocalDay(now, 7), startOfLocalDay(now, 30)];
}

function bucketFor(ts: number, bounds: readonly [number, number, number, number]): DateGroupKey {
  if (!Number.isFinite(ts)) return "older";
  if (ts >= bounds[0]) return "today";
  if (ts >= bounds[1]) return "yesterday";
  if (ts >= bounds[2]) return "previous7";
  if (ts >= bounds[3]) return "previous30";
  return "older";
}

/**
 * Bucket of `ts` relative to `now` in local calendar days: today, yesterday, the 7 / 30 days before
 * today, older. Future timestamps count as today; NaN as older.
 */
export function dateGroupKey(ts: number, now: number): DateGroupKey {
  return bucketFor(ts, dateGroupBoundaries(now));
}

/** Group by last update (newest first inside each group); empty groups are omitted. */
export function groupConversationsByDate<T extends { updatedAt: number }>(
  list: readonly T[],
  now: number,
): Array<ConversationDateGroup<T>> {
  const bounds = dateGroupBoundaries(now);
  const buckets = new Map<DateGroupKey, T[]>(DATE_GROUP_KEYS.map((key) => [key, []]));
  for (const conv of sortConversations(list)) {
    buckets.get(bucketFor(conv.updatedAt, bounds))?.push(conv);
  }
  const groups: Array<ConversationDateGroup<T>> = [];
  for (const key of DATE_GROUP_KEYS) {
    const conversations = buckets.get(key) ?? [];
    if (conversations.length > 0) groups.push({ key, conversations });
  }
  return groups;
}

// ---------------------------------------------------------------------------
// Markdown export
// ---------------------------------------------------------------------------

/** Words used by conversationToMarkdown; pass translated ones from the UI. */
export type ConversationMarkdownLabels = {
  /** Heading of user turns. */
  you: string;
  /** Heading of assistant turns (the model name is appended in parentheses). */
  assistant: string;
  /** <summary> of the reasoning <details> block. */
  reasoning: string;
  /** Prefix of the tool line: "> Tools (3): `search_document` ×2, `read_lines`". */
  tools: string;
  /** Document title when the chat has none. */
  untitled: string;
  /** Subtitle; "{date}" is replaced with the chat's creation date (line skipped without a date). */
  exportedOn: string;
  /** Headline of a failed reply when `errorCodes` has no entry for its code. */
  error: string;
  /** Translated headline per error code, e.g. { interrupted: "Interrupted" }. */
  errorCodes: Partial<Record<ChatErrorCode, string>>;
};

/** English defaults for conversationToMarkdown. */
export const DEFAULT_MARKDOWN_LABELS: ConversationMarkdownLabels = {
  you: "You",
  assistant: "Assistant",
  reasoning: "Reasoning",
  tools: "Tools",
  untitled: "New chat",
  exportedOn: "Exported from TinyHarness Studio · {date}",
  error: "Error",
  errorCodes: {},
};

/** Extra conversationToMarkdown options. */
export type ConversationMarkdownOptions = {
  /** Include reasoning in <details> blocks (default true). */
  includeThinking?: boolean;
  /** Formats the {date} placeholder (default: local "YYYY-MM-DD HH:mm"). */
  formatDate?: (ts: number) => string;
};

function formatLocalDateTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function resolveLabels(labels: Partial<ConversationMarkdownLabels>): ConversationMarkdownLabels {
  const pick = (key: Exclude<keyof ConversationMarkdownLabels, "errorCodes">): string => {
    const value = labels[key];
    return typeof value === "string" ? value : DEFAULT_MARKDOWN_LABELS[key];
  };
  return {
    you: pick("you"),
    assistant: pick("assistant"),
    reasoning: pick("reasoning"),
    tools: pick("tools"),
    untitled: pick("untitled"),
    exportedOn: pick("exportedOn"),
    error: pick("error"),
    errorCodes: labels.errorCodes ?? {},
  };
}

/** Export a conversation as a readable Markdown document (reasoning stays in <details>). */
export function conversationToMarkdown(
  conv: Pick<Conversation, "title" | "messages" | "createdAt">,
  labels: Partial<ConversationMarkdownLabels> = {},
  options: ConversationMarkdownOptions = {},
): string {
  const l = resolveLabels(labels);
  const includeThinking = options.includeThinking ?? true;
  const formatDate = options.formatDate ?? formatLocalDateTime;
  const title = typeof conv.title === "string" ? conv.title.trim() : "";
  const lines: string[] = [`# ${title || l.untitled}`, ""];
  if (l.exportedOn.includes("{date}")) {
    if (isFiniteNumber(conv.createdAt) && conv.createdAt > 0) {
      lines.push(`_${l.exportedOn.replace("{date}", formatDate(conv.createdAt))}_`, "");
    }
  } else if (l.exportedOn.trim()) {
    lines.push(`_${l.exportedOn.trim()}_`, "");
  }

  for (const m of conv.messages) {
    if (m.role === "user") {
      lines.push(`## ${l.you}`, "", m.text.trim(), "");
      continue;
    }
    const model = m.metrics?.modelLabel ? ` (${m.metrics.modelLabel})` : "";
    lines.push(`## ${l.assistant}${model}`, "");
    const reasoning = (m.activity ? thinkingFromActivity(m.activity) : "") || (m.thinking ?? "").trim();
    if (includeThinking && reasoning) {
      lines.push(`<details><summary>${l.reasoning}</summary>`, "", reasoning, "", "</details>", "");
    }
    const toolNames = m.activity
      ? m.activity.flatMap((s) => (s.kind === "tool" ? [s.name] : []))
      : (m.toolSteps ?? []).map((s) => s.name);
    if (toolNames.length > 0) {
      const counts = new Map<string, number>();
      for (const name of toolNames) counts.set(name, (counts.get(name) ?? 0) + 1);
      const list = [...counts].map(([name, n]) => (n > 1 ? `\`${name}\` ×${n}` : `\`${name}\``)).join(", ");
      lines.push(`> ${l.tools} (${toolNames.length}): ${list}`, "");
    }
    if (m.text.trim()) lines.push(m.text.trim(), "");
    const detail = m.error?.trim();
    if (m.errorCode || detail) {
      const headline = (m.errorCode && l.errorCodes[m.errorCode]) || (m.errorCode ? `${l.error} (${m.errorCode})` : l.error);
      lines.push(`> ⚠️ ${headline}${detail ? `: ${detail}` : ""}`, "");
    }
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

/** File-system friendly name for exports. */
export function slugifyFilename(title: string): string {
  const base = title
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .toLowerCase();
  return base || "chat";
}
