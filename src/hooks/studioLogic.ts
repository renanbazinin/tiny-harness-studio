/**
 * Pure helpers behind `useStudioState`: backend / readiness rules, OpenAI connection checks, toast
 * queue, conversation summaries, per-chat files (and the previous version's library) and drafts,
 * event cleaning for the visualizer, the WebLLM crash guard (a crashed load and its preset, other
 * tabs' loads) and auto-load decision, and why a file could not be added. No React, no storage, no
 * clock: time and ids come in as arguments, inputs are never mutated, and unchanged inputs keep
 * their identity where noted.
 */
import { OPENAI_PROVIDER_PRESETS, type OpenAiModelListResult } from "keyhole-harness/openai";
import {
  getWebLlmPreset,
  presetAvailability,
  resolveLoadableModelId,
  WEBLLM_PRESETS,
  type CachedModelInfo,
  type WebGpuSupport,
  type WebLlmPreset,
} from "keyhole-harness/webllm";
import type { AskResult, HarnessEvent } from "keyhole-harness";
import type { IngestInput } from "keyhole-harness/files";
import { delimitedLayout, isDelimitedFile, readSpreadsheet, type WorkbookText } from "../lib/spreadsheet";
import { decodeUploadText } from "../lib/textDecoding";
import { isQuotaError, sortConversations } from "../state/conversations";
import {
  DEFAULT_HARNESS_UI_CONFIG,
  isWebAccessMode,
  type ChatErrorCode,
  type CodedError,
  type ConfigImportErrorCode,
  type ConnectErrorCode,
  type Conversation,
  type CustomToolSpec,
  type HarnessUiConfig,
  type LoadErrorCode,
  type ModelBackendTab,
  type ModelStatus,
  type OpenAiUiConfig,
  type RecipePin,
  type StudioToast,
  type ToastCode,
  type UploadErrorCode,
  type WebSearchKeys,
} from "../state/types";

/** Why a settings import was refused (defined in src/state/types; re-exported for existing imports). */
export type { ConfigImportErrorCode };

// ---------------------------------------------------------------------------
// Public result types of the hook
// ---------------------------------------------------------------------------

/**
 * What `handleSend` / `handleRegenerate` / `handleEditAndResend` / `queueSendAndLoad` did:
 * "sent" a run started; "queued" a model is loading and the prompt sends when it is ready;
 * "needs-model" no model is ready or loading (`modelAttention` was bumped, no error bubble);
 * "busy" a reply is already generating (in this or another chat); "empty" nothing to send.
 */
export type SendResult = "sent" | "queued" | "needs-model" | "busy" | "empty";

/** How `handleLoadWebLlm` settled. It always settles. */
export type LoadResult = "ready" | "cancelled" | "error";

/** Result of a cache deletion: refused while the model is loading or loaded. */
export type CacheDeleteResult = { ok: true } | { ok: false; reason: "in-use"; presetId: string };

/** Result of `connectOpenAi`. */
export type ConnectOpenAiResult =
  | { ok: true; models: string[] }
  | { ok: false; error: CodedError<ConnectErrorCode> };

/** A prompt waiting for the loading model ("Sends when … is ready · Cancel"). */
export type QueuedPrompt = {
  text: string;
  /** Chat it was typed in; null = the new-chat draft. */
  conversationId: string | null;
  /** In-browser preset the prompt waits for (the one loading when it was queued), for the chip label. */
  presetId?: string;
  /** The recipe step the prompt was sent with (a recipe chip): it runs when the prompt is sent. */
  pin?: RecipePin;
};

/** Sidebar row of a chat. The list keeps its identity while a reply streams. */
export type ConversationSummary = {
  id: string;
  /** "" = untitled (show a translated "New chat"). */
  title: string;
  titleEdited: boolean;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  hasFiles: boolean;
  /** A reply is generating in this chat. */
  isRunning: boolean;
};

/** `navigator.storage.estimate()` in bytes. */
export type StorageEstimate = { usage: number; quota: number };

// ---------------------------------------------------------------------------
// Backend & readiness
// ---------------------------------------------------------------------------

/**
 * Backend to start in from the stored value: "openai" stays, anything else (including a stored
 * "demo": the demo is session-only) starts in "webgpu".
 */
export function readStoredBackendTab(raw: unknown): ModelBackendTab {
  return raw === "openai" ? "openai" : "webgpu";
}

/** The value to persist for a backend, or null for "demo" (never persisted). */
export function persistableBackendTab(tab: ModelBackendTab): Exclude<ModelBackendTab, "demo"> | null {
  return tab === "demo" ? null : tab;
}

/** Inputs of {@link deriveModelStatus}. */
export type ModelStatusInput = {
  backendTab: ModelBackendTab;
  webLlmStatus: "idle" | "loading" | "ready" | "error";
  loadingPresetId: string | null;
  loadedPresetId: string | null;
  /** The current OpenAI endpoint answered a connection test in this session. */
  openAiVerified: boolean;
  /** url && model && (!requiresApiKey || apiKey). */
  openAiConfigured: boolean;
};

/**
 * demo → "demo". openai → "ready" when verified this session, "unverified" when configured, else
 * "none". webgpu → "loading" while a load runs (also mid-switch), "ready" when a model is loaded,
 * "error" after a failed load, else "none".
 */
export function deriveModelStatus(input: ModelStatusInput): ModelStatus {
  if (input.backendTab === "demo") return "demo";
  if (input.backendTab === "openai") {
    if (input.openAiVerified) return "ready";
    return input.openAiConfigured ? "unverified" : "none";
  }
  if (input.loadingPresetId !== null) return "loading";
  if (input.loadedPresetId !== null && input.webLlmStatus === "ready") return "ready";
  if (input.webLlmStatus === "error") return "error";
  return "none";
}

/** Whether a message can be sent in this status ("ready", "unverified" and "demo"). */
export function isModelStatusReady(status: ModelStatus): boolean {
  return status === "ready" || status === "unverified" || status === "demo";
}

/** Message keys {@link modelShortLabelFor} asks the caller to translate. */
export type ModelLabelKey = "app.model.demo" | "app.model.none" | "app.model.server";

/** Inputs of {@link modelShortLabelFor}. */
export type ModelLabelInput = {
  backendTab: ModelBackendTab;
  /** In-browser preset shown for "webgpu": the loading one, else the loaded one (null = none). */
  presetId: string | null;
  /** Model id of the OpenAI-compatible server config. */
  openAiModel: string;
};

/**
 * Short model name for the pill and for a reply's `metrics.modelLabel`: the translated demo label,
 * the in-browser preset's short name (translated "none" label when there is no known preset), or the
 * server's model id (translated "server" label when it is empty).
 */
export function modelShortLabelFor(input: ModelLabelInput, translate: (key: ModelLabelKey) => string): string {
  if (input.backendTab === "demo") return translate("app.model.demo");
  if (input.backendTab === "webgpu") {
    const preset = input.presetId ? getWebLlmPreset(input.presetId) : undefined;
    return preset?.shortName ?? translate("app.model.none");
  }
  return input.openAiModel.trim() || translate("app.model.server");
}

// ---------------------------------------------------------------------------
// OpenAI-compatible servers
// ---------------------------------------------------------------------------

/** Base URL without surrounding spaces or trailing slashes. */
export function normalizeBaseUrl(url: string): string {
  return (typeof url === "string" ? url : "").trim().replace(/\/+$/, "");
}

/** Whether the provider preset needs an API key ("custom" and unknown ids do not). */
export function openAiPresetRequiresKey(presetId: string): boolean {
  return OPENAI_PROVIDER_PRESETS.find((p) => p.id === presetId)?.requiresApiKey === true;
}

/** url && model && (!requiresApiKey || apiKey). */
export function isOpenAiConfigured(config: OpenAiUiConfig): boolean {
  if (!normalizeBaseUrl(config.baseUrl) || !config.model.trim()) return false;
  return !openAiPresetRequiresKey(config.presetId) || config.apiKey.trim() !== "";
}

/** The fast checks before any network request: a missing URL, or a missing key the provider needs. */
export function validateOpenAiConnect(config: OpenAiUiConfig): CodedError<ConnectErrorCode> | null {
  if (!normalizeBaseUrl(config.baseUrl)) return { code: "missing-url" };
  if (openAiPresetRequiresKey(config.presetId) && !config.apiKey.trim()) return { code: "missing-key" };
  return null;
}

/**
 * The connection error of a model-list result: the adapter's code and raw detail (HTTP status as a
 * string param), or "no-models" for a server that answered with an empty list; null on success.
 */
export function connectErrorFromList(result: OpenAiModelListResult): CodedError<ConnectErrorCode> | null {
  if (!result.ok) {
    return {
      code: result.code,
      ...(result.error ? { detail: result.error } : {}),
      ...(result.status !== undefined ? { params: { status: String(result.status) } } : {}),
    };
  }
  if (result.models.length === 0) return { code: "no-models" };
  return null;
}

/** Identity of a connection (what a connection test verifies): normalized URL + trimmed key. */
export function openAiEndpointKey(config: Pick<OpenAiUiConfig, "baseUrl" | "apiKey">): string {
  return `${normalizeBaseUrl(config.baseUrl)}\n${config.apiKey.trim()}`;
}

/**
 * Where a learned token scale is kept between questions: the model's backend, its server's URL for an
 * OpenAI-compatible one (`normalizeBaseUrl`), its id, and the chat. The same model behind another
 * server is kept apart: the server's chat template is part of what the scale learns. So is each chat:
 * the scale learns the chat's text too, its language most of all (Russian counts about half the
 * harness's estimate on some tokenizers, German a third more), so a scale learned in one chat would
 * put another chat's first request off by far more than the harness's guard allows for.
 */
export function tokenScaleKey(backend: string, serverUrl: string | null, modelId: string, conversationId: string): string {
  return JSON.stringify([backend, serverUrl, modelId, conversationId]);
}

/** The config to commit after a successful connect: trimmed fields, the model defaulting to the first listed one. */
export function committedOpenAiConfig(config: OpenAiUiConfig, models: readonly string[]): OpenAiUiConfig {
  const model = config.model.trim() || models[0] || "";
  return { presetId: config.presetId, baseUrl: config.baseUrl.trim(), model, apiKey: config.apiKey.trim() };
}

/**
 * The server answered a connection test (or a reply) in this session: `verifiedKey` is the
 * {@link openAiEndpointKey} that was verified, it matches the current endpoint and a model is set.
 */
export function isOpenAiVerified(config: OpenAiUiConfig, verifiedKey: string | null): boolean {
  return verifiedKey !== null && config.model.trim() !== "" && verifiedKey === openAiEndpointKey(config);
}

/** A message can go to the OpenAI-compatible server: it is verified, or configured (URL, model, key if needed). */
export function openAiSendable(config: OpenAiUiConfig, verifiedKey: string | null): boolean {
  return isOpenAiVerified(config, verifiedKey) || isOpenAiConfigured(config);
}

const OPENAI_PRESET_IDS: ReadonlySet<string> = new Set<string>([...OPENAI_PROVIDER_PRESETS.map((p) => p.id), "custom"]);

/**
 * The OpenAI config to start with: the stored fields (the key is never stored there) plus the
 * session-only key. Missing or invalid fields come from the first provider preset.
 */
export function readStoredOpenAiConfig(saved: unknown, sessionKey: unknown): OpenAiUiConfig {
  const fallback = OPENAI_PROVIDER_PRESETS[0];
  const rec = isPlainRecord(saved) ? saved : {};
  const presetId =
    typeof rec.presetId === "string" && OPENAI_PRESET_IDS.has(rec.presetId)
      ? (rec.presetId as OpenAiUiConfig["presetId"])
      : (fallback?.id ?? "custom");
  return {
    presetId,
    baseUrl: typeof rec.baseUrl === "string" ? rec.baseUrl : (fallback?.baseUrl ?? ""),
    model: typeof rec.model === "string" ? rec.model : (fallback?.defaultModel ?? ""),
    apiKey: typeof sessionKey === "string" ? sessionKey : "",
  };
}

// ---------------------------------------------------------------------------
// Stored settings
// ---------------------------------------------------------------------------

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * `base` with the fields of `patch` that are known harness settings of the right type (finite
 * numbers only). Anything else in `patch` (unknown keys, wrong types, a non-object) is ignored.
 * Returns `base` itself when nothing changes.
 */
export function mergeConfig(base: HarnessUiConfig, patch: unknown): HarnessUiConfig {
  if (!isPlainRecord(patch)) return base;
  let out: HarnessUiConfig | null = null;
  for (const key of Object.keys(DEFAULT_HARNESS_UI_CONFIG) as Array<keyof HarnessUiConfig>) {
    const value = patch[key];
    if (typeof value !== typeof DEFAULT_HARNESS_UI_CONFIG[key]) continue;
    if (typeof value === "number" && !Number.isFinite(value)) continue;
    if (key === "webAccess" && !isWebAccessMode(value)) continue;
    if (Object.is(value, base[key])) continue;
    out ??= { ...base };
    (out as Record<keyof HarnessUiConfig, unknown>)[key] = value;
  }
  return out ?? base;
}

/** Harness settings to start with: the defaults plus the valid stored fields. */
export function readStoredConfig(saved: unknown): HarnessUiConfig {
  return mergeConfig({ ...DEFAULT_HARNESS_UI_CONFIG }, saved);
}

/**
 * Whether a run lets the harness use its skills (else it passes `skills: false`): the Skills setting
 * is on, the question carries no pin (a recipe chip or "Ask about this" makes its own first call),
 * the backend is not the scripted demo, and the harness is not bypassed.
 */
export function skillsRun(
  config: Pick<HarnessUiConfig, "skills" | "bypassHarness">,
  backend: ModelBackendTab,
  pinned: boolean,
): boolean {
  return config.skills && !pinned && backend !== "demo" && !config.bypassHarness;
}

/** The search API keys of this browser session (string fields only; "" when missing). */
export function readStoredWebKeys(saved: unknown): WebSearchKeys {
  const rec = isPlainRecord(saved) ? saved : {};
  return {
    tavily: typeof rec.tavily === "string" ? rec.tavily : "",
    exa: typeof rec.exa === "string" ? rec.exa : "",
  };
}

/**
 * Custom tools from storage or an imported settings file. Kept: objects with a non-empty string
 * `id` (first one wins), a string `name` and `code`; other text fields default to "" and
 * `enabled` to false. Anything else (including a non-array) is dropped.
 */
export function sanitizeCustomTools(value: unknown): CustomToolSpec[] {
  if (!Array.isArray(value)) return [];
  const out: CustomToolSpec[] = [];
  const ids = new Set<string>();
  for (const item of value) {
    if (!isPlainRecord(item)) continue;
    const { id, name, code } = item;
    if (typeof id !== "string" || !id || ids.has(id)) continue;
    if (typeof name !== "string" || typeof code !== "string") continue;
    ids.add(id);
    out.push({
      id,
      name,
      description: typeof item.description === "string" ? item.description : "",
      argName: typeof item.argName === "string" ? item.argName : "",
      argDescription: typeof item.argDescription === "string" ? item.argDescription : "",
      code,
      enabled: item.enabled === true,
    });
  }
  return out;
}

/**
 * Result of `handleImportConfigJson`. On failure, `code` is what the UI translates and `error`
 * the raw technical detail (English).
 */
export type ConfigImportResult = { ok: true } | { ok: false; code: ConfigImportErrorCode; error: string };

/** A parsed settings file: the raw config patch (apply with {@link mergeConfig}) and the custom tools, if listed. */
export type ParsedConfigImport =
  | { ok: true; config: unknown; customTools: CustomToolSpec[] | null }
  | { ok: false; code: ConfigImportErrorCode; error: string };

/** Parse an exported settings file (see `handleExportConfigJson`). Never throws. */
export function parseConfigImport(rawJson: string): ParsedConfigImport {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return { ok: false, code: "invalid-json", error: err instanceof Error ? err.message : String(err) };
  }
  if (!isPlainRecord(parsed)) return { ok: false, code: "not-object", error: "Expected a JSON object." };
  return {
    ok: true,
    config: parsed.config,
    customTools: Array.isArray(parsed.customTools) ? sanitizeCustomTools(parsed.customTools) : null,
  };
}

/** A stored WebLLM preset id, or null when it is missing or no longer a preset. */
export function readStoredPresetId(raw: unknown): string | null {
  return typeof raw === "string" && WEBLLM_PRESETS.some((p) => p.id === raw) ? raw : null;
}

/** The preset `handleLoadWebLlm` loads for an id: an exact preset id, else the preset whose FP32 build it is. */
export function presetForLoad(presetId: unknown): WebLlmPreset | undefined {
  if (typeof presetId !== "string") return undefined;
  const id = presetId.trim();
  if (!id) return undefined;
  return WEBLLM_PRESETS.find((p) => p.id === id) ?? getWebLlmPreset(id);
}

/** Seconds between two times, one decimal, never negative (0 for invalid input). */
export function elapsedSeconds(startedAt: number, now: number): number {
  const ms = now - startedAt;
  return Number.isFinite(ms) && ms > 0 ? Math.round(ms / 100) / 10 : 0;
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

/** Toasts kept at once (oldest dropped first). */
export const MAX_TOASTS = 4;

/** Default tone per toast code. */
export function toastTone(code: ToastCode): StudioToast["tone"] {
  switch (code) {
    case "model-ready":
      return "success";
    case "storage-trimmed":
      return "warn";
    case "storage-full":
    case "load-failed":
      return "error";
    default:
      return "info";
  }
}

/**
 * Add a toast: an older toast with the same code is replaced (no duplicates), and at most `max`
 * remain (the newest).
 */
export function pushToast(list: readonly StudioToast[], toast: StudioToast, max: number = MAX_TOASTS): StudioToast[] {
  const next = [...list.filter((t) => t.code !== toast.code), toast];
  const keep = Math.max(1, Math.floor(max));
  return next.length > keep ? next.slice(next.length - keep) : next;
}

// ---------------------------------------------------------------------------
// Conversations
// ---------------------------------------------------------------------------

function summaryOf(conv: Conversation, runningId: string | null): ConversationSummary {
  return {
    id: conv.id,
    title: conv.title,
    titleEdited: conv.titleEdited === true,
    createdAt: conv.createdAt,
    updatedAt: conv.updatedAt,
    messageCount: conv.messages.length,
    hasFiles: (conv.documentIds?.length ?? 0) > 0,
    isRunning: conv.id === runningId,
  };
}

function sameSummary(a: ConversationSummary, b: ConversationSummary): boolean {
  return (
    a.id === b.id &&
    a.title === b.title &&
    a.titleEdited === b.titleEdited &&
    a.createdAt === b.createdAt &&
    a.updatedAt === b.updatedAt &&
    a.messageCount === b.messageCount &&
    a.hasFiles === b.hasFiles &&
    a.isRunning === b.isRunning
  );
}

/**
 * Sidebar summaries, newest first. Reuses `prev` entries whose fields are unchanged and returns
 * `prev` itself when nothing changed, so streaming text (which changes the conversation object but
 * no summary field) does not change the list's identity.
 */
export function nextConversationSummaries(
  prev: readonly ConversationSummary[] | null,
  conversations: readonly Conversation[],
  runningId: string | null,
): ConversationSummary[] {
  const previousById = new Map((prev ?? []).map((s) => [s.id, s]));
  let changed = prev === null || prev.length !== conversations.length;
  const next = sortConversations(conversations).map((conv, index) => {
    const fresh = summaryOf(conv, runningId);
    const old = previousById.get(conv.id);
    const kept = old && sameSummary(old, fresh) ? old : fresh;
    if (!changed && prev?.[index] !== kept) changed = true;
    return kept;
  });
  return !changed && prev ? (prev as ConversationSummary[]) : next;
}

/**
 * Replace the conversation with `conv.id`, or insert it before the first one that is not newer
 * (the list stays newest first). Returns `list` unchanged when it already holds this object.
 */
export function upsertConversation(list: readonly Conversation[], conv: Conversation): Conversation[] {
  const index = list.findIndex((c) => c.id === conv.id);
  if (index !== -1) {
    if (list[index] === conv) return list as Conversation[];
    const next = list.slice();
    next[index] = conv;
    return next;
  }
  const at = list.findIndex((c) => c.updatedAt <= conv.updatedAt);
  return at === -1 ? [...list, conv] : [...list.slice(0, at), conv, ...list.slice(at)];
}

/**
 * Chats that changed since they were last saved or loaded: `saved` maps an id to the object that
 * was written (or read), and any other object for that id is a change. Order kept.
 */
export function dirtyConversations(list: readonly Conversation[], saved: ReadonlyMap<string, Conversation>): Conversation[] {
  return list.filter((c) => saved.get(c.id) !== c);
}

/** Keep this tab's copy of a chat instead of the one another tab saved: it has unsaved changes and is newer. */
export function preferLocalCopy(
  local: Conversation | undefined,
  saved: ReadonlyMap<string, Conversation>,
  remote: Pick<Conversation, "updatedAt">,
): boolean {
  return local !== undefined && saved.get(local.id) !== local && local.updatedAt > remote.updatedAt;
}

/**
 * After another tab rewrote the chat index (or cleared storage): stored ids missing here (`add`:
 * load them) and chats here that are saved, unchanged and no longer stored (`remove`). A chat with
 * unsaved changes, or the one generating in this tab, is never removed.
 */
export function remoteIndexChanges(
  local: readonly Conversation[],
  storedIds: readonly string[],
  saved: ReadonlyMap<string, Conversation>,
  runningId: string | null,
): { add: string[]; remove: string[] } {
  const stored = new Set(storedIds);
  const here = new Set(local.map((c) => c.id));
  const add: string[] = [];
  for (const id of storedIds) {
    if (typeof id !== "string" || !id || here.has(id) || add.includes(id)) continue;
    add.push(id);
  }
  const remove = local.filter((c) => !stored.has(c.id) && c.id !== runningId && saved.get(c.id) === c).map((c) => c.id);
  return { add, remove };
}

/** A reply in this chat is still streaming (in this tab or, for a synced copy, in another one). */
export function hasStreamingReply(conv: Pick<Conversation, "messages">): boolean {
  return conv.messages.some((m) => m.streaming === true);
}

// ---------------------------------------------------------------------------
// Files per chat
// ---------------------------------------------------------------------------

/**
 * Files of a chat. A chat saved before per-chat files existed (no `documentIds`) keeps the old
 * behaviour: every file of the library.
 */
export function conversationDocumentIds(conv: Pick<Conversation, "documentIds">, libraryIds: readonly string[]): string[] {
  return conv.documentIds ? [...conv.documentIds] : [...libraryIds];
}

/** `ids` plus each of `add` not already in it (order kept). Returns `ids` when nothing is new. */
export function withDocumentsAttached(ids: readonly string[], add: readonly string[]): string[] {
  const have = new Set(ids);
  const extra: string[] = [];
  for (const id of add) {
    if (typeof id !== "string" || !id || have.has(id)) continue;
    have.add(id);
    extra.push(id);
  }
  return extra.length === 0 ? (ids as string[]) : [...ids, ...extra];
}

/** `ids` without `id`. Returns `ids` when it is not there. */
export function withDocumentDetached(ids: readonly string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((x) => x !== id) : (ids as string[]);
}

/**
 * Drop a deleted library file from every chat that lists it. Chats without it (and chats without
 * `documentIds`) keep their identity; the list itself is returned when nothing changed.
 */
export function removeDocumentFromConversations(list: readonly Conversation[], documentId: string): Conversation[] {
  let changed = false;
  const next = list.map((conv) => {
    if (!conv.documentIds || !conv.documentIds.includes(documentId)) return conv;
    changed = true;
    return { ...conv, documentIds: conv.documentIds.filter((id) => id !== documentId) };
  });
  return changed ? next : (list as Conversation[]);
}

/** Every chat that lists files gets an empty list (the library was cleared). Identity kept otherwise. */
export function clearConversationDocuments(list: readonly Conversation[]): Conversation[] {
  let changed = false;
  const next = list.map((conv) => {
    if (!conv.documentIds || conv.documentIds.length === 0) return conv;
    changed = true;
    return { ...conv, documentIds: [] };
  });
  return changed ? next : (list as Conversation[]);
}

/** Inputs of {@link libraryCarryover}. */
export type LibraryCarryoverInput = {
  /** The carry-over has ended: its flag is stored. Null when localStorage cannot be read. */
  ended: boolean | null;
  /** The library as loaded from browser storage at startup, without files deleted since. */
  libraryIds: readonly string[];
  /** The demo's sample files (the demo adds them to the library when it starts). */
  sampleIds: readonly string[];
  /** Chats stored at startup, counting any the storage migration had to drop. */
  savedChats: number;
  /** Chats there are now, counting any started or synced from another tab since startup. */
  chats: number;
  /** The scripted demo is on: the new-chat draft holds, or is about to get, its sample files. */
  demo: boolean;
};

/**
 * The library files to attach to the new-chat draft when the library has loaded at startup. The
 * previous version sent every library file with every question and saved no chats. This one sends
 * only the files attached to a chat, and a new chat starts with none, so the files that version left
 * would sit unused. They go to the new-chat draft at each start until this browser has a chat; a
 * flag in localStorage then ends it for good. Returns:
 * - null: change nothing, not even the flag. The flag is stored already; localStorage cannot be read
 *   (it could keep neither the flag nor a chat, so every start would attach the files again); or
 *   the demo is on while there are files to carry. The demo's draft is for its sample files alone:
 *   the hook decides again when the demo ends, else the next start (which never restores the demo)
 *   does. A chat asked in the demo is a chat like any other and ends the carry-over.
 * - []: store the flag, attach nothing: nothing is left to carry. A chat exists or existed (stored
 *   at startup, dropped by the storage migration, or started or synced since), or the library holds
 *   none of the user's files (a new user: a file added later stays in the chat it was added to).
 * - ids: attach these files and say so, but leave the flag: drafts are not saved, so a reload before
 *   the first message must attach them again. The flag is stored once a chat exists. The demo's
 *   sample files stay out: they are the demo's, and it attaches them itself.
 */
export function libraryCarryover(input: LibraryCarryoverInput): string[] | null {
  if (input.ended !== false) return null;
  if (input.savedChats > 0 || input.chats > 0) return [];
  const samples = new Set(input.sampleIds);
  const files = withDocumentsAttached([], input.libraryIds.filter((id) => !samples.has(id)));
  if (files.length === 0) return [];
  return input.demo ? null : files;
}

// ---------------------------------------------------------------------------
// Composer drafts & queued prompt
// ---------------------------------------------------------------------------

/** Draft key of a chat; the new-chat draft uses "" (conversation ids are never empty). */
export function draftKey(conversationId: string | null): string {
  return conversationId ?? "";
}

/** Set one draft; an empty text removes the entry. Returns `drafts` when nothing changes. */
export function withDraft(drafts: Readonly<Record<string, string>>, key: string, text: string): Record<string, string> {
  const current = Object.prototype.hasOwnProperty.call(drafts, key) ? drafts[key] : undefined;
  if (text === "") {
    if (current === undefined) return drafts as Record<string, string>;
    const next = { ...drafts };
    delete next[key];
    return next;
  }
  if (current === text) return drafts as Record<string, string>;
  return { ...drafts, [key]: text };
}

/** Put text back into a draft that may already hold something (the returned text comes first). */
export function joinDraftText(returned: string, existing: string | undefined): string {
  const head = returned.trim();
  const tail = (existing ?? "").trim();
  if (!head) return existing ?? "";
  return tail ? `${head}\n\n${tail}` : head;
}

/** Merge a new prompt into the one already queued for the same chat. */
export function mergeQueuedText(queued: string, text: string): string {
  const a = queued.trim();
  const b = text.trim();
  return a && b ? `${a}\n\n${b}` : a || b;
}

/** The queued prompt plus the backend whose model it waits for (kept inside the hook). */
export type QueueEntry = QueuedPrompt & { backend: ModelBackendTab };

/**
 * The public `queuedPrompt` of a queue entry: text, chat, the preset it waits for and its recipe
 * pin (`presetId` and `pin` only when set). Null for no entry.
 */
export function queuedPromptOf(entry: QueueEntry | null): QueuedPrompt | null {
  if (!entry) return null;
  return {
    text: entry.text,
    conversationId: entry.conversationId,
    ...(entry.presetId ? { presetId: entry.presetId } : {}),
    ...(entry.pin ? { pin: entry.pin } : {}),
  };
}

/**
 * The queue entry after `text` is queued for the chat that `existing` already waits in: the
 * texts merged (see {@link mergeQueuedText}) and no pin. A pin is one question's first step, with
 * the turns for that step only: two questions sent as one get the usual tool turns. `waitsFor`
 * names the preset when a load is running.
 */
export function mergedQueueEntry(existing: QueueEntry, text: string, waitsFor: { presetId?: string }): QueueEntry {
  const { pin: _pin, ...rest } = existing;
  return { ...rest, text: mergeQueuedText(existing.text, text), ...waitsFor };
}

/**
 * The queue entry now waiting for `presetId` (a newer load, or the loaded model chosen again, took
 * over). Unchanged (same object) when there is no entry, it waits for another backend, or it
 * already names `presetId`.
 */
export function retargetQueueEntry(entry: QueueEntry | null, presetId: string): QueueEntry | null {
  if (!entry || entry.backend !== "webgpu" || entry.presetId === presetId) return entry;
  return { ...entry, presetId };
}

/**
 * The queued prompt can be sent now: the model is ready on the backend the prompt waits for and
 * nothing is generating. (While the demo stands in meanwhile it keeps waiting; a switch to a server
 * returns it to its draft, see {@link queueStrandedBy}.)
 */
export function queueReadyToSend(
  queue: Pick<QueueEntry, "backend"> | null,
  state: { modelReady: boolean; backendTab: ModelBackendTab; running: boolean },
): boolean {
  return queue !== null && state.modelReady && !state.running && state.backendTab === queue.backend;
}

/**
 * A switch to backend `tab` strands the queued prompt: it waits for another backend's model and the
 * switch is not to the scripted demo. (The demo only stands in while a model loads: the "ready" toast
 * offers Switch back, and the prompt is sent then.) A stranded prompt goes back to its draft, so it
 * never fires much later, after newer messages, when its model is chosen again.
 */
export function queueStrandedBy(queue: Pick<QueueEntry, "backend"> | null, tab: ModelBackendTab): boolean {
  return queue !== null && tab !== queue.backend && tab !== "demo";
}

// ---------------------------------------------------------------------------
// Visualizer events
// ---------------------------------------------------------------------------

/**
 * A copy of a "complete" / "error" event without the self-referencing event list
 * (`result.events` / `partial.events` is the array the event itself is pushed into), so
 * JSON.stringify never throws. Other events are returned unchanged.
 */
export function cleanHarnessEvent(ev: HarnessEvent): HarnessEvent {
  if (ev.type === "complete") return { ...ev, result: withoutEvents(ev.result) };
  if (ev.type === "error" && ev.partial) return { ...ev, partial: withoutEvents(ev.partial) };
  return ev;
}

/** An AskResult with an empty `events` list (safe to keep in state and to serialize). */
export function withoutEvents(result: AskResult): AskResult {
  return result.events.length === 0 ? result : { ...result, events: [] };
}

// ---------------------------------------------------------------------------
// WebLLM: cache deletion, crash guard, auto-load
// ---------------------------------------------------------------------------

/** The WebLLM builds a preset can load: its own id plus its FP32 variant (if it has one). */
export function presetBuildIds(presetId: string): string[] {
  const preset = WEBLLM_PRESETS.find((p) => p.id === presetId);
  return preset?.f32VariantId && preset.f32VariantId !== presetId ? [presetId, preset.f32VariantId] : [presetId];
}

/**
 * The in-use preset (loading or loaded) that shares a build with `presetId`, or null when the
 * cache of `presetId` may be deleted.
 */
export function cacheDeleteBlocker(presetId: string, inUse: ReadonlyArray<string | null | undefined>): string | null {
  const target = new Set(presetBuildIds(presetId));
  for (const id of inUse) {
    if (!id) continue;
    if (presetBuildIds(id).some((build) => target.has(build))) return id;
  }
  return null;
}

/**
 * localStorage key of the WebLLM crash guard. A tab writes it when it starts loading a model,
 * refreshes its `beatAt` every {@link LOAD_GUARD_BEAT_MS} while the load runs, and removes it (only
 * when the stored guard is its own) when the load ends or the page is hidden. A guard whose beat
 * stopped is a load that died with its tab (see {@link loadGuardVerdict}).
 */
export const LOAD_GUARD_STORAGE_KEY = "tiny-harness.load-guard.v1";

/** How often a loading tab refreshes its guard's `beatAt` (ms). */
export const LOAD_GUARD_BEAT_MS = 2_000;

/** A guard whose last beat is older than this (ms) was left by a load that never finished (a crash). */
export const LOAD_GUARD_STALE_MS = 10_000;

/**
 * What the crash guard records. A field is null when missing or invalid; guards written by older
 * builds have no `tabId` / `beatAt`.
 */
export type LoadGuard = {
  /** The loading tab (a random id per page load). */
  tabId: string | null;
  presetId: string | null;
  startedAt: number | null;
  /** Last heartbeat of the loading tab. */
  beatAt: number | null;
};

/** The guard a loading tab writes. */
export type OwnLoadGuard = { tabId: string; presetId: string; startedAt: number; beatAt: number };

/** Serialize a tab's crash guard. */
export function serializeLoadGuard(guard: OwnLoadGuard): string {
  return JSON.stringify({
    tabId: guard.tabId,
    presetId: guard.presetId,
    startedAt: guard.startedAt,
    beatAt: guard.beatAt,
  });
}

function guardString(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function guardTime(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Read the crash guard: null when unset; any other stored value counts as set (fields null when unreadable). */
export function parseLoadGuard(raw: string | null | undefined): LoadGuard | null {
  if (raw === null || raw === undefined || raw === "" || raw === "null") return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      const rec = parsed as { tabId?: unknown; presetId?: unknown; startedAt?: unknown; beatAt?: unknown };
      return {
        tabId: guardString(rec.tabId),
        presetId: guardString(rec.presetId),
        startedAt: guardTime(rec.startedAt),
        beatAt: guardTime(rec.beatAt),
      };
    }
  } catch {
    // Not JSON: still a set guard.
  }
  return { tabId: null, presetId: null, startedAt: null, beatAt: null };
}

/**
 * What a tab makes of the crash guard it reads:
 * - "none": no guard.
 * - "own": this tab's guard (`tabId` matches): its own load is running.
 * - "other-tab-loading": another tab's guard with a fresh beat (at most `staleMs` old): that tab is
 *   loading right now. Not a crash; skip auto-load and leave the guard alone.
 * - "crashed": a beat older than `staleMs` (or more than `staleMs` in the future), or no beat at all
 *   (a guard from an older build): the load died with its tab.
 */
export type LoadGuardVerdict = "none" | "own" | "other-tab-loading" | "crashed";

/** Classify a parsed crash guard for tab `tabId` at time `now` (see {@link LoadGuardVerdict}). */
export function loadGuardVerdict(
  guard: LoadGuard | null,
  tabId: string,
  now: number,
  staleMs: number = LOAD_GUARD_STALE_MS,
): LoadGuardVerdict {
  if (!guard) return "none";
  if (guard.tabId !== null && guard.tabId === tabId) return "own";
  if (guard.beatAt === null) return "crashed";
  const age = now - guard.beatAt;
  return Number.isFinite(age) && Math.abs(age) <= staleMs ? "other-tab-loading" : "crashed";
}

/** The stored guard (raw localStorage value) belongs to tab `tabId`: only then may that tab remove it. */
export function ownsLoadGuard(raw: string | null | undefined, tabId: string): boolean {
  return tabId !== "" && parseLoadGuard(raw)?.tabId === tabId;
}

/** A model load running in another tab, seen through its crash guard (`presetId` null when unnamed). */
export type OtherTabLoad = { presetId: string | null };

/**
 * The other tab's load that the stored crash guard (raw localStorage value) shows to tab `tabId` at
 * `now`: another tab's guard with a fresh beat. Null for no guard, this tab's own guard, or a load
 * that died with its tab (see {@link loadGuardVerdict}).
 */
export function otherTabLoadOf(
  raw: string | null | undefined,
  tabId: string,
  now: number,
  staleMs: number = LOAD_GUARD_STALE_MS,
): OtherTabLoad | null {
  const guard = parseLoadGuard(raw);
  return loadGuardVerdict(guard, tabId, now, staleMs) === "other-tab-loading" ? { presetId: guard?.presetId ?? null } : null;
}

/** `next`, or `prev` when both name the same load (keeps the state's identity). */
export function sameOtherTabLoad(prev: OtherTabLoad | null, next: OtherTabLoad | null): OtherTabLoad | null {
  return prev !== null && next !== null && prev.presetId === next.presetId ? prev : next;
}

/** A model load that died with its tab, seen through the crash guard read at startup. */
export type CrashedLoad = {
  /**
   * The preset that was loading, when the guard names one this build knows (see
   * {@link readStoredPresetId}); null otherwise (a guard written by an older build may name none).
   */
  presetId: string | null;
};

/**
 * The crashed load that the stored crash guard (raw localStorage value) shows to tab `tabId` at
 * `now`: a guard whose beat stopped, or one without a beat (see {@link loadGuardVerdict}). Null when
 * nothing crashed: no guard, this tab's own guard, or another tab loading right now.
 */
export function crashedLoadOf(
  raw: string | null | undefined,
  tabId: string,
  now: number,
  staleMs: number = LOAD_GUARD_STALE_MS,
): CrashedLoad | null {
  const guard = parseLoadGuard(raw);
  if (loadGuardVerdict(guard, tabId, now, staleMs) !== "crashed") return null;
  return { presetId: readStoredPresetId(guard?.presetId) };
}

/**
 * The WebGPU facts after a failed load. A "shader-f16-unsupported" error proves the GPU cannot run
 * q4f16 shaders even when the WebGPU check could not tell (no `hasShaderF16`) or said it could: the
 * result says `hasShaderF16: false`, so later loads pick FP32 variants and presets without one show
 * as not supported on this GPU. Any other error, or nothing new to learn: `support` itself.
 */
export function supportAfterLoadError(support: WebGpuSupport | null, code: LoadErrorCode): WebGpuSupport | null {
  if (code !== "shader-f16-unsupported" || !support?.supported || support.hasShaderF16 === false) return support;
  return { ...support, hasShaderF16: false };
}

/**
 * A failed load's error, told apart by how far the download got. A network failure before any
 * weights arrived (`fetchedMB`, the most WebLLM reported fetched in this load, is 0) never reached
 * the download server: offline, blocked by a firewall or VPN, or the server is down. It becomes
 * "unreachable", whose message says so, instead of "network", whose message says the download broke
 * off and the parts already saved are kept. Any other error is returned as it is.
 *
 * WebLLM reports each shard as fetched once it is in the browser cache, so the shards an earlier,
 * interrupted download saved count too: resuming one that cannot reach the server stays "network",
 * and its message holds (those parts are kept).
 */
export function loadErrorAfterDownload(error: CodedError<LoadErrorCode>, fetchedMB: number): CodedError<LoadErrorCode> {
  return error.code === "network" && !(fetchedMB > 0) ? { ...error, code: "unreachable" } : error;
}

/** Inputs of {@link autoLoadCandidate}. */
export type AutoLoadInput = {
  /** The persisted "load the last model at startup" setting. */
  enabled: boolean;
  /** The crash guard said "crashed" at startup. */
  crashed: boolean;
  /** The crash guard said "other-tab-loading" at startup: skip auto-load this time. */
  otherTabLoading?: boolean;
  lastLoadedPresetId: string | null;
  backendTab: ModelBackendTab;
  support: WebGpuSupport | null;
  /** Cache probe per preset id (the build this GPU loads). */
  cachedModels: Readonly<Record<string, CachedModelInfo | undefined>>;
  /** A model is already loading or loaded. */
  busy: boolean;
};

/**
 * The preset to load at startup, or null: the setting is on, the last load did not crash, no other
 * tab is loading a model, the backend is WebGPU, nothing is loading, WebGPU can run the preset and
 * its weights are fully cached.
 */
export function autoLoadCandidate(input: AutoLoadInput): string | null {
  const id = input.lastLoadedPresetId;
  if (!input.enabled || input.crashed || input.otherTabLoading === true || input.busy) return null;
  if (!id || input.backendTab !== "webgpu") return null;
  const preset = getWebLlmPreset(id);
  if (!preset || !input.support) return null;
  if (!presetAvailability(preset, input.support).ok) return null;
  return input.cachedModels[id]?.cached === true ? id : null;
}

/** Size hints for a new load's progress bar (`createLoadProgress`). */
export type LoadSizeHints = {
  /** Size of the weights in MB; unset when unknown (the first download report fills it in). */
  totalMB?: number;
  /** The weights of the build that will load are fully in the browser cache. */
  cachedHint: boolean;
};

const BYTES_PER_MB = 1024 * 1024;

/**
 * Progress hints for loading preset `presetId`, taken from the build that will actually load: the
 * preset's own build, or its FP32 variant on a GPU without shader-f16 (`resolveLoadableModelId`).
 * `support` null (the WebGPU check has not finished): no hints; ask again once it is known.
 * `totalMB` is that build's listed download size (FP32 builds are listed only when they have their
 * own preset entry), else the size its saved manifest reports (`totalBytes` of the cache probe),
 * else unset.
 */
export function loadSizeHints(
  presetId: string,
  support: WebGpuSupport | null,
  cacheProbe: Readonly<Record<string, CachedModelInfo | undefined>>,
): LoadSizeHints {
  if (!support) return { cachedHint: false };
  const loadId = resolveLoadableModelId(presetId, support);
  const probe = Object.prototype.hasOwnProperty.call(cacheProbe, loadId) ? cacheProbe[loadId] : undefined;
  const listed = WEBLLM_PRESETS.find((p) => p.id === loadId)?.downloadMB;
  const probedBytes = probe?.totalBytes;
  const probed =
    typeof probedBytes === "number" && Number.isFinite(probedBytes) && probedBytes > 0
      ? Math.round((probedBytes / BYTES_PER_MB) * 10) / 10
      : undefined;
  const totalMB = typeof listed === "number" && listed > 0 ? listed : probed;
  return { ...(totalMB !== undefined ? { totalMB } : {}), cachedHint: probe?.cached === true };
}

/** Context window of a run: the configured one, capped by the adapter's own limit. */
export function effectiveContextTokens(configured: number, adapterLimit: number | undefined): number {
  const own = Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : 4096;
  return typeof adapterLimit === "number" && Number.isFinite(adapterLimit) && adapterLimit > 0
    ? Math.min(own, Math.floor(adapterLimit))
    : own;
}

// ---------------------------------------------------------------------------
// Adding files
// ---------------------------------------------------------------------------

/** A file `addFiles` could not add, and why (`errors.upload.<code>` with {name}). */
export type UploadFailure = { name: string; code: UploadErrorCode };

/** What `addFiles` did: the ids of the files it added (in order) and the files it could not add. */
export type UploadReport = { added: string[]; failed: UploadFailure[] };

/** How many leading bytes {@link looksBinary} inspects (git's figure). */
export const BINARY_SNIFF_BYTES = 8000;

/**
 * Binary data rather than text (a PDF, an image, an archive…): a NUL byte among the first
 * {@link BINARY_SNIFF_BYTES} bytes, as git decides, unless the data starts with a UTF-16 byte
 * order mark (UTF-16 text is full of NUL bytes).
 */
export function looksBinary(bytes: Uint8Array): boolean {
  const first = bytes[0];
  const second = bytes[1];
  if ((first === 0xff && second === 0xfe) || (first === 0xfe && second === 0xff)) return false;
  const end = Math.min(bytes.length, BINARY_SNIFF_BYTES);
  for (let i = 0; i < end; i += 1) {
    if (bytes[i] === 0) return true;
  }
  return false;
}

/**
 * What to ingest for an uploaded file, or why it cannot be added. Before the binary check:
 * - a spreadsheet export (`.xlsx`, a binary `.xls`, Excel 2003 XML, an HTML table or delimited
 *   text saved as `.xls`) becomes CSV, or Markdown when the sheet holds text around its tables or
 *   tables under different headers (see src/lib/spreadsheet), under its own name;
 * - a binary `.xls` that cannot be read (password-protected, damaged) is "legacy-excel".
 * Then binary data is "unsupported", and text the harness would garble as UTF-8 (UTF-16 with a
 * byte order mark, Hebrew in Windows-1255) is decoded here. A CSV or TSV that clearly shows a
 * sheet's layout (a title or "label:" rows above its table, a total row last whose values add up,
 * tables under headers of their own between empty rows: see `delimitedLayout`) is laid out the
 * same way: Markdown, or CSV when its parts make one table and nothing else. Any other goes in as
 * it is, except that a file starting with Excel's "sep=" line loses that line and is written again
 * as comma-separated CSV. Everything else goes in as bytes.
 */
export async function uploadIngestInput(name: string, mimeType: string | undefined, bytes: Uint8Array): Promise<IngestInput | UploadErrorCode> {
  const sheet = await readSpreadsheet(name, bytes);
  if (sheet?.kind === "legacy-excel") return "legacy-excel";
  // A workbook that gave no text goes in as any other file would, not as an empty document.
  if (sheet?.text.trim()) return { name, text: sheet.text, format: sheet.format, mimeType: sheet.format === "csv" ? "text/csv" : "text/markdown" };
  if (looksBinary(bytes)) return "unsupported";
  const text = decodeUploadText(bytes);
  if (isDelimitedFile(name, mimeType)) {
    let laid: WorkbookText | undefined;
    try {
      laid = delimitedLayout(text ?? new TextDecoder().decode(bytes));
    } catch {
      // The layout is an extra: a CSV it cannot lay out (too large, say) still goes in as it is.
      laid = undefined;
    }
    if (laid) return { name, text: laid.text, format: laid.format, mimeType: laid.format === "csv" ? "text/csv" : "text/markdown" };
  }
  return text === undefined ? { name, mimeType, bytes } : { name, mimeType, text };
}

/**
 * Why adding a file failed, from the error thrown while reading, parsing or saving it: browser
 * storage full, a string or buffer too large for the browser, otherwise unreadable.
 */
export function uploadErrorCode(err: unknown): UploadErrorCode {
  if (isQuotaError(err)) return "storage-full";
  if (err instanceof RangeError) return "too-large";
  return "unreadable";
}

/** `handleUploadFiles` rejects with this when no file could be added; `failed` says which and why. */
export class UploadError extends Error {
  readonly failed: readonly UploadFailure[];

  constructor(failed: readonly UploadFailure[]) {
    super(`No file could be added: ${failed.map((f) => `${f.name} (${f.code})`).join(", ")}.`);
    this.name = "UploadError";
    this.failed = failed;
  }
}

// ---------------------------------------------------------------------------
// Error codes (runtime list, for export labels)
// ---------------------------------------------------------------------------

const CHAT_ERROR_CODE_SET: { readonly [K in ChatErrorCode]: true } = {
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

/** Every ChatErrorCode (the record above makes a missing code a type error). */
export const ALL_CHAT_ERROR_CODES: readonly ChatErrorCode[] = Object.keys(CHAT_ERROR_CODE_SET) as ChatErrorCode[];

/** A headline per chat error code (for `conversationToMarkdown` labels), e.g. from `t(\`errors.chat.${code}\`)`. */
export function chatErrorLabels(translate: (code: ChatErrorCode) => string): Partial<Record<ChatErrorCode, string>> {
  const out: Partial<Record<ChatErrorCode, string>> = {};
  for (const code of ALL_CHAT_ERROR_CODES) out[code] = translate(code);
  return out;
}
