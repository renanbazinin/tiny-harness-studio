/**
 * Pure helpers of the chat shell: composer keys, placeholders and hints,
 * send results and send-when-ready, suggestion chips, the demo banner's real model, sidebar
 * visibility and search, toasts, paste-as-file and the context meter. No React, no DOM, no clock:
 * callers pass `now` / dates.
 * Unit-tested in test/shell-logic.test.ts.
 */
import type { CachedModelInfo } from "../../adapters";
import { estimateTokens } from "keyhole-harness";
import type { DocumentFormat, DocumentMeta, DocumentPlan } from "keyhole-harness";
import { effectiveContextTokens } from "../../hooks/studioLogic";
import type { SendResult } from "../../hooks/useStudioState";
import { localeDirection, type Locale } from "../../i18n/locales";
import { fieldDir, isolate } from "../../lib/bidi";
import { createTranslator, type MessageKey, type TranslateVars } from "../../i18n/translate";
import { loadProgressDisplay, type LoadProgressDisplay, type LoadProgressState } from "../../state/loadProgress";
import { chipRecipesFor, placementIn, type PlacementPlan } from "../../state/recipes";
import type { LoadErrorCode, ModelBackendTab, ModelStatus, RecipePin, StudioToast, UploadErrorCode } from "../../state/types";

// ---------------------------------------------------------------------------
// Bidi
// ---------------------------------------------------------------------------

// `isolate` (FSI … PDI for placeholders, labels and titles) and `fieldDir` (direction of a text
// field, also while it is empty) live in src/lib/bidi so every view and lower layers (Markdown,
// settings) can use them; re-exported here for the shell.
export { fieldDir, isolate };

/** Bidi formatting characters (ALM, LRM, RLM, embeddings, overrides, isolates). */
const BIDI_MARKS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

/** `text` without bidi formatting characters (what a person would type when searching for it). */
export function stripBidiMarks(text: string): string {
  return text.replace(BIDI_MARKS, "");
}

// ---------------------------------------------------------------------------
// Composer keys
// ---------------------------------------------------------------------------

/** The parts of a keyboard event the composer looks at. */
export type ComposerKeyEvent = {
  key: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  /** `KeyboardEvent.isComposing` (an IME composition is in progress). */
  isComposing?: boolean;
  /** Legacy `keyCode`; 229 = the key went to an IME (Safari reports Enter that way). */
  keyCode?: number;
};

/** "send": prevent the default and send; "default": let the textarea handle the key. */
export type ComposerKeyAction = "send" | "default";

/**
 * Enter sends on fine pointers; Shift+Enter (and Alt+Enter) insert a newline; Ctrl/Cmd+Enter
 * always sends; on coarse pointers (touch keyboards have no Shift+Enter) plain Enter inserts a
 * newline. Enter during an IME composition never sends.
 */
export function composerKeyAction(event: ComposerKeyEvent, options: { coarsePointer: boolean }): ComposerKeyAction {
  if (event.key !== "Enter") return "default";
  if (event.isComposing === true || event.keyCode === 229) return "default";
  if (event.shiftKey === true || event.altKey === true) return "default";
  if (event.ctrlKey === true || event.metaKey === true) return "send";
  return options.coarsePointer ? "default" : "send";
}

// ---------------------------------------------------------------------------
// Placeholders and hints
// ---------------------------------------------------------------------------

/** A message key with its variables, translated by the caller. */
export type MessageRef = { key: MessageKey; vars?: TranslateVars };

/** Composer placeholder for the active backend and model status. `modelName` is shown as is. */
export function composerPlaceholder(input: {
  backendTab: ModelBackendTab;
  modelStatus: ModelStatus;
  modelName: string;
}): MessageRef {
  if (input.backendTab === "demo" || input.modelStatus === "demo") return { key: "composer.placeholder.demo" };
  if (input.modelStatus === "ready" || input.modelStatus === "unverified") {
    return { key: "composer.placeholder.ready", vars: { model: input.modelName } };
  }
  if (input.modelStatus === "loading") return { key: "composer.placeholder.loading", vars: { model: input.modelName } };
  return { key: "composer.placeholder.noModel" };
}

/** Where a server endpoint lives: its `host[:port]` and whether that is this machine / local network. */
export type EndpointHost = { host: string; local: boolean };

/** True for loopback, link-local, private-network and `.local` / `.localhost` names. */
export function isLocalHostname(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local")) return true;
  if (h === "0.0.0.0" || h === "::" || h === "::1") return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h);
  if (v4) {
    const a = Number(v4[1]);
    const b = Number(v4[2]);
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  if (h.includes(":")) return /^f[cd]/.test(h) || h.startsWith("fe80:") || h.startsWith("::ffff:127.");
  return false;
}

/** Host of a server base URL ("http://localhost:11434/v1" → "localhost:11434"); null when unusable. */
export function endpointHost(baseUrl: string): EndpointHost | null {
  const raw = baseUrl.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`);
  } catch {
    return null;
  }
  if (!url.host) return null;
  return { host: url.host, local: isLocalHostname(url.hostname) };
}

/** The privacy hint under the composer: where messages are processed. */
export type BackendHint =
  | { kind: "device" }
  | { kind: "demo" }
  | { kind: "local"; host: string }
  | { kind: "remote"; host: string };

/** Hint for the active backend; null for a server without a usable URL. */
export function backendHint(backendTab: ModelBackendTab, baseUrl: string): BackendHint | null {
  if (backendTab === "demo") return { kind: "demo" };
  if (backendTab === "webgpu") return { kind: "device" };
  const endpoint = endpointHost(baseUrl);
  if (!endpoint) return null;
  return endpoint.local ? { kind: "local", host: endpoint.host } : { kind: "remote", host: endpoint.host };
}

// ---------------------------------------------------------------------------
// Runs and sending
// ---------------------------------------------------------------------------

/** Where the one running reply is, seen from the open chat. */
export type RunPlace = "idle" | "here" | "elsewhere";

/** "here" shows Stop; "elsewhere" disables Send and shows "Answering in “…” · View" (no Stop). */
export function runPlace(
  isRunning: boolean,
  runningConversationId: string | null,
  activeConversationId: string | null,
): RunPlace {
  if (!isRunning) return "idle";
  if (runningConversationId === null || runningConversationId === activeConversationId) return "here";
  return "elsewhere";
}

/** Key of the open chat for per-chat UI state ("" = the new-chat draft; real ids are never empty). */
export function chatKeyOf(activeConversationId: string | null): string {
  return activeConversationId ?? "";
}

/** The message left the composer: sent now, or queued until the loading model is ready. */
export function sendCommitted(result: SendResult): boolean {
  return result === "sent" || result === "queued";
}

/** No model could take the message: remember it and send it once a model starts (see autoSendDecision). */
export function shouldArmAutoSend(result: SendResult): boolean {
  return result === "needs-model";
}

/**
 * Model to start when Enter is pressed with no model at all: the last-used
 * in-browser model, only when it is already downloaded (no surprise multi-GB download), WebGPU works,
 * the previous session's load did not crash and no other tab is loading a model (the model bar's
 * "Continue with … [Start & send]" then asks first). Null → regular send (the hook asks for a model).
 */
export function quickStartPresetId(input: {
  backendTab: ModelBackendTab;
  modelStatus: ModelStatus;
  lastLoadedPresetId: string | null;
  cachedModels: Readonly<Record<string, CachedModelInfo | undefined>>;
  lastLoadCrashed: boolean;
  webGpuSupported: boolean;
  /** Another tab is loading a model right now. */
  otherTabLoading: boolean;
}): string | null {
  if (input.backendTab !== "webgpu" || input.modelStatus !== "none") return null;
  if (input.lastLoadCrashed || !input.webGpuSupported) return null;
  if (input.otherTabLoading) return null;
  const id = input.lastLoadedPresetId;
  if (!id) return null;
  return input.cachedModels[id]?.cached === true ? id : null;
}

/** A message that waits for the user to choose a model (after "needs-model"). */
export type ArmedSend = { text: string; chatKey: string };

/** "send" now, keep "wait"ing, or "disarm" (the user changed the text or left the chat). */
export type AutoSendDecision = "send" | "wait" | "disarm";

/**
 * Send-when-ready for a message typed with no model: once a real model starts loading (the hook
 * then queues it with a Cancel chip) or becomes ready, send it — unless the text was edited or
 * cleared, or the user switched chats. The scripted demo is not a model: switching to it keeps the
 * message waiting (it would get a canned reply, sent before the demo's sample files are attached).
 */
export function autoSendDecision(input: {
  armed: ArmedSend;
  chatKey: string;
  inputText: string;
  modelStatus: ModelStatus;
  place: RunPlace;
}): AutoSendDecision {
  if (input.armed.chatKey !== input.chatKey) return "disarm";
  const text = input.inputText.trim();
  if (!text || text !== input.armed.text.trim()) return "disarm";
  if (input.place !== "idle") return "wait";
  switch (input.modelStatus) {
    case "loading":
    case "ready":
    case "unverified":
      return "send";
    default:
      return "wait";
  }
}

/**
 * Name for the queued-message chip: the preset the prompt waits for, else the one in the pill, else
 * the hook's short label. `shortNameOf` resolves preset ids (getWebLlmPreset(id)?.shortName).
 */
export function queuedModelName(input: {
  queuedPresetId?: string;
  pillPresetId: string | null;
  fallback: string;
  shortNameOf: (presetId: string) => string | undefined;
}): string {
  const id = input.queuedPresetId ?? input.pillPresetId;
  return (id ? input.shortNameOf(id) : undefined) ?? input.fallback;
}

// ---------------------------------------------------------------------------
// Suggestion chips
// ---------------------------------------------------------------------------

/**
 * A starter prompt: translate `key` with `vars`, in `locale` when given (else the UI language). A
 * recipe chip also carries the `pin` to send with it (`handleSend(text, pin)`): code then makes the
 * question's first tool call (see src/state/recipes.ts).
 */
export type SuggestionChip = {
  id: string;
  key: MessageKey;
  vars?: Readonly<Record<string, string>>;
  locale?: Locale;
  pin?: RecipePin;
};

/** Prompts for the four sample files (ids as created by `handleLoadSamples`), in display order. */
export const SAMPLE_PROMPT_KEYS: Readonly<Record<string, MessageKey>> = {
  "sample-prod-outage": "chat.suggest.sample.outage",
  "sample-sales-2026": "chat.suggest.sample.sales",
  "sample-arch-handbook": "chat.suggest.sample.handbook",
  "sample-tiny-note": "chat.suggest.sample.note",
};

/** Ids of the sample files. */
export const SAMPLE_DOCUMENT_IDS: readonly string[] = Object.keys(SAMPLE_PROMPT_KEYS);

const FILE_PROMPT_KEYS: Readonly<Record<DocumentFormat, MessageKey>> = {
  log: "chat.suggest.file.log",
  csv: "chat.suggest.file.csv",
  json: "chat.suggest.file.json",
  jsonl: "chat.suggest.file.json",
  markdown: "chat.suggest.file.text",
  code: "chat.suggest.file.code",
  text: "chat.suggest.file.text",
};

const GENERAL_PROMPT_KEYS: readonly MessageKey[] = [
  "chat.suggest.general.rainbow",
  "chat.suggest.general.trip",
  "chat.suggest.general.poem",
  "chat.suggest.general.email",
];

type ChipDocument = Pick<DocumentMeta, "id" | "name" | "format">;

function fileChip(doc: ChipDocument): SuggestionChip {
  const sampleKey = SAMPLE_PROMPT_KEYS[doc.id];
  if (sampleKey) return { id: `sample:${doc.id}`, key: sampleKey };
  return { id: `file:${doc.id}`, key: FILE_PROMPT_KEYS[doc.format] ?? "chat.suggest.file.text", vars: { file: doc.name } };
}

/** Where the next question puts each file (`DocumentPlan.inline` / `.searchable`: ids are enough). */
export type ChipPlan = PlacementPlan;

/**
 * The recipe chips of a file (at most 2, ids `recipe:<recipe>:<file id>`), or empty: none for the
 * sample files (their prompts stay, the scripted demo's intents match them), for formats without a
 * recipe, or for small inline files (whole in the request already; tables excepted, see
 * `chipRecipesFor`).
 */
export function recipeChips(doc: ChipDocument, placement: "inline" | "card" | undefined): SuggestionChip[] {
  if (SAMPLE_PROMPT_KEYS[doc.id] !== undefined) return [];
  return chipRecipesFor(doc.format, placement).flatMap((recipe) =>
    recipe.promptKey
      ? [
          {
            id: `recipe:${recipe.id}:${doc.id}`,
            key: recipe.promptKey,
            vars: { file: doc.name },
            pin: { recipeId: recipe.id, documentId: doc.id },
          },
        ]
      : [],
  );
}

/**
 * The chips of the attached files, at most `slots`: each file's first chip (its recipe chips, else
 * its starter or sample prompt), then the files' second recipe chips while there is room.
 */
function fileChips(documents: readonly ChipDocument[], plan: ChipPlan | null | undefined, slots: number): SuggestionChip[] {
  if (slots <= 0) return [];
  const perFile = documents.map((doc) => {
    const recipes = plan ? recipeChips(doc, placementIn(plan, doc.id)) : [];
    return recipes.length > 0 ? recipes : [fileChip(doc)];
  });
  const out: SuggestionChip[] = [];
  const rounds = Math.max(0, ...perFile.map((chips) => chips.length));
  for (let round = 0; round < rounds && out.length < slots; round++) {
    for (const chips of perFile) {
      const chip = chips[round];
      if (chip && out.length < slots) out.push(chip);
    }
  }
  return out;
}

/** What the greeting's chips are chosen from. */
export type SuggestionInput = {
  /** The model reasons (Qwen 3.5…): one reasoning puzzle. */
  thinking: boolean;
  /** The model was trained on many languages (Gemma 4): one writing prompt, in the UI language like every chip. */
  multilingual: boolean;
  /** The model is code-tuned: a coding prompt when there is room. */
  code: boolean;
  /** Files attached to this chat: file starters first (sample prompts for the sample files). */
  documents: readonly ChipDocument[];
  /**
   * Where the next question puts the files (the hook's `livePlan`). With it, a file sent as a card
   * (or a table) gets recipe chips instead of its starter; without it (or null), starters only.
   */
  plan?: ChipPlan | null;
  /** Number of chips (default 4). */
  max?: number;
};

/**
 * Chips for the ready greeting: file chips first (recipe chips for files sent as cards when `plan`
 * is given, else starters; leaving room for the model chips), then the model chips (puzzle /
 * multilingual), then a coding prompt for code models, then general prompts. Always `max` chips;
 * order and ids are stable for the same input.
 */
export function suggestionChips(input: SuggestionInput): SuggestionChip[] {
  const max = Math.max(1, Math.floor(input.max ?? 4));
  const modelChips: SuggestionChip[] = [];
  if (input.thinking) modelChips.push({ id: "puzzle", key: "chat.suggest.puzzle" });
  if (input.multilingual) modelChips.push({ id: "multilingual", key: "chat.suggest.multilingual" });
  const fileSlots = Math.max(0, max - modelChips.length);
  const out: SuggestionChip[] = [...fileChips(input.documents, input.plan, fileSlots), ...modelChips];
  if (input.code && out.length < max) out.push({ id: "code", key: "chat.suggest.code" });
  for (const key of GENERAL_PROMPT_KEYS) {
    if (out.length >= max) break;
    out.push({ id: `general:${key}`, key });
  }
  return out.slice(0, max);
}

/**
 * Starter prompts of the scripted demo: the sample-file prompts for the attached sample
 * files (in sample order), then file starters for other attached files. Empty without files. Never
 * recipe chips: the demo answers from a script.
 */
export function demoSuggestions(documents: readonly ChipDocument[], max = 4): SuggestionChip[] {
  const attached = new Set(documents.map((doc) => doc.id));
  const samples: SuggestionChip[] = [];
  for (const id of SAMPLE_DOCUMENT_IDS) {
    const key = SAMPLE_PROMPT_KEYS[id];
    if (key && attached.has(id)) samples.push({ id: `sample:${id}`, key });
  }
  const others = documents.filter((doc) => SAMPLE_PROMPT_KEYS[doc.id] === undefined).map(fileChip);
  return [...samples, ...others].slice(0, Math.max(0, max));
}

/** All four sample files are among `ids`. */
export function hasAllSamples(ids: readonly string[]): boolean {
  return SAMPLE_DOCUMENT_IDS.every((id) => ids.includes(id));
}

/** A chip's prompt in its language: the chip shows `text` and sends exactly that text. */
export type ChipPrompt = { text: string; locale: Locale };

/**
 * Translate a chip (in `chip.locale`, else the UI language). In a right-to-left prompt the file
 * name is wrapped in first-strong isolates: a name such as "2026-03-01.log" or "(old) data.csv"
 * would otherwise be reordered by the surrounding Hebrew or Arabic ("log.2026-03-01"), on the chip
 * and in the sent message alike. The harness ignores these marks when it reads citations.
 */
export function chipPrompt(chip: SuggestionChip, uiLocale: Locale): ChipPrompt {
  const locale = chip.locale ?? uiLocale;
  const file = chip.vars?.file;
  const vars =
    file !== undefined && localeDirection(locale) === "rtl" ? { ...chip.vars, file: isolate(file) } : chip.vars;
  return { text: createTranslator(locale)(chip.key, vars), locale };
}

// ---------------------------------------------------------------------------
// Demo banner
// ---------------------------------------------------------------------------

/** A real (in-browser) model while the scripted demo is on screen. */
export type DemoRealModel =
  /** Downloading or loading meanwhile ("Try the demo while you wait"); the numbers of the load's bar. */
  | { kind: "loading"; modelName: string; progress: LoadProgressDisplay }
  /** The last load failed; `modelName` is null when the hook does not say which model. */
  | { kind: "failed"; modelName: string | null };

/** A load the hook has no `loadProgress` for (yet): getting ready, 0 %. */
const NO_PROGRESS_YET: LoadProgressDisplay = { code: "checking", percent: 0, params: { elapsedSec: 0 } };

/**
 * What the demo banner says about a real model instead of offering "Load a real model": the progress
 * of a load running meanwhile (the same numbers as the pill and the model bar), else the failed load
 * (also one from before the demo opened). Null when neither. A model that is ready is offered by the
 * banner's "Switch to …" button, beside a failure too.
 * `shortNameOf` resolves preset ids (getWebLlmPreset(id)?.shortName); an unknown id is shown as is.
 */
export function demoRealModel(input: {
  loadingPresetId: string | null;
  loadProgress: LoadProgressState | null;
  /** Code of the hook's `webLlmError`; null without an error. */
  errorCode: LoadErrorCode | null;
  failedPresetId: string | null;
  shortNameOf: (presetId: string) => string | undefined;
}): DemoRealModel | null {
  const nameOf = (presetId: string): string => input.shortNameOf(presetId) ?? presetId;
  if (input.loadingPresetId !== null) {
    const progress = input.loadProgress ? loadProgressDisplay(input.loadProgress) : NO_PROGRESS_YET;
    return { kind: "loading", modelName: nameOf(input.loadingPresetId), progress };
  }
  if (input.errorCode !== null) {
    return { kind: "failed", modelName: input.failedPresetId ? nameOf(input.failedPresetId) : null };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Sidebar
// ---------------------------------------------------------------------------

/**
 * Whether the conversation list is on screen. Wide screens: the persisted `sidebarOpen`, but only
 * once a saved chat exists (or the user opened it with ☰). Narrow screens: the overlay drawer.
 */
export function sidebarVisible(input: {
  narrow: boolean;
  sidebarOpen: boolean;
  drawerOpen: boolean;
  conversationCount: number;
  userOpened: boolean;
}): boolean {
  if (input.narrow) return input.drawerOpen;
  return input.sidebarOpen && (input.conversationCount > 0 || input.userOpened);
}

/** Header "New chat": when the sidebar's own button is not on screen, never on the empty draft. */
export function showHeaderNewChat(input: {
  activeConversationId: string | null;
  narrow: boolean;
  sidebarShown: boolean;
}): boolean {
  return input.activeConversationId !== null && (input.narrow || !input.sidebarShown);
}

function searchText(text: string, locale: Locale): string {
  // Titles of chats started from a chip can hold isolate marks around a file name.
  return stripBidiMarks(text).normalize("NFKC").toLocaleLowerCase(locale).replace(/\s+/g, " ").trim();
}

/** Chats whose title (untitled → `untitledLabel`) contains `query`, case-insensitively. Same array when empty. */
export function filterSummaries<T extends { title: string }>(
  list: readonly T[],
  query: string,
  untitledLabel: string,
  locale: Locale,
): readonly T[] {
  const needle = searchText(query, locale);
  if (!needle) return list;
  return list.filter((item) => searchText(item.title || untitledLabel, locale).includes(needle));
}

/**
 * Which of the remaining items takes focus after the item at `removedIndex` was removed: the one
 * that moved into its place, else the new last one; null when none is left.
 */
export function focusIndexAfterRemoval(removedIndex: number, remaining: number): number | null {
  if (remaining <= 0) return null;
  return Math.min(Math.max(0, removedIndex), remaining - 1);
}

/** Next row for list keyboard navigation (no wrap); null for keys the list does not handle. */
export function nextRowIndex(current: number, count: number, key: string): number | null {
  if (count <= 0) return null;
  switch (key) {
    case "ArrowDown":
      return Math.min(count - 1, current + 1);
    case "ArrowUp":
      return Math.max(0, current - 1);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

export type ToastTone = StudioToast["tone"];

/** Toasts on screen at once. */
export const MAX_VISIBLE_TOASTS = 3;

/** Auto-hide delay: 5 s, errors 8 s (paused while hovered or focused). */
export function toastDuration(tone: ToastTone): number {
  return tone === "error" ? 8000 : 5000;
}

/** The newest `max` toasts, oldest first (stable for equal times). */
export function visibleToasts<T extends { at: number }>(list: readonly T[], max: number = MAX_VISIBLE_TOASTS): T[] {
  return [...list].sort((a, b) => a.at - b.at).slice(-Math.max(0, max));
}

/** What `studio.addFiles` reports (the ids it added and the files it could not add, with why). */
export type UploadOutcome = {
  added: readonly string[];
  failed: ReadonlyArray<{ name: string; code: UploadErrorCode }>;
};

/** A local toast to raise: tone, message key and its vars. */
export type UploadToast = { tone: Extract<ToastTone, "warn" | "error">; key: MessageKey; vars?: TranslateVars };

/**
 * The toast after adding files (chat view and Nerd Mode), or null when every file was added. One
 * file that could not be added is named with the reason (`errors.upload.<code>`: "scan.pdf isn't a
 * text file…", the name isolated for RTL sentences); several are counted ("2 files couldn't be
 * attached"), or "Couldn't attach these files" when none was added. A warning when some files were
 * added, an error when none was.
 */
export function uploadToast(outcome: UploadOutcome): UploadToast | null {
  const { added, failed } = outcome;
  const first = failed[0];
  if (!first) return null;
  const tone = added.length > 0 ? "warn" : "error";
  if (failed.length === 1) return { tone, key: `errors.upload.${first.code}`, vars: { name: isolate(first.name) } };
  return added.length > 0 ? { tone, key: "chat.toast.someFailed", vars: { count: failed.length } } : { tone, key: "chat.toast.uploadFailed" };
}

// ---------------------------------------------------------------------------
// Paste as a file
// ---------------------------------------------------------------------------

/** Pastes longer than this offer "Attach as a file instead". */
export const PASTE_AS_FILE_CHARS = 4000;

/** Clipboard text as the textarea stores it (CRLF / CR → LF). */
export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/** A paste long enough to offer "Attach as a file instead". */
export function isLongPaste(text: string): boolean {
  return text.length > PASTE_AS_FILE_CHARS;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Default name of pasted text saved as a file: `pasted-text-20261203-1004.txt` (local time). */
export function pastedFileName(date: Date): string {
  const day = `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}`;
  return `pasted-text-${day}-${pad2(date.getHours())}${pad2(date.getMinutes())}.txt`;
}

/** `value` without its first copy of `pasted`; null when it is no longer there. */
export function removePastedText(value: string, pasted: string): string | null {
  if (!pasted) return null;
  const index = value.indexOf(pasted);
  if (index < 0) return null;
  return value.slice(0, index) + value.slice(index + pasted.length);
}

// ---------------------------------------------------------------------------
// Context meter
// ---------------------------------------------------------------------------

/** Context window of the next request: the configured size, capped by the in-browser model's limit. */
export function contextWindowTokens(input: {
  backendTab: ModelBackendTab;
  configuredTokens: number;
  presetTokens?: number;
}): number {
  return effectiveContextTokens(input.configuredTokens, input.backendTab === "webgpu" ? input.presetTokens : undefined);
}

/** Estimated prompt tokens of the chat's files: inline files in full plus the searchable files' cards. */
export function documentPromptTokens(plan: DocumentPlan | null): number {
  if (!plan) return 0;
  let total = Number.isFinite(plan.inlineTokens) ? Math.max(0, plan.inlineTokens) : 0;
  for (const doc of plan.searchable) {
    const card = plan.cards[doc.id];
    if (card) total += estimateTokens(card);
  }
  return total;
}

/** How full the next request's context window is (estimated). */
export type ContextUsage = {
  usedTokens: number;
  contextTokens: number;
  /** usedTokens / contextTokens (0 for an unknown window); can exceed 1. */
  fraction: number;
  /** Earlier user/assistant pairs that will not be sent (buildHistory's `droppedPairs`). */
  droppedPairs: number;
};

/** Combine history, files and the draft into one estimate. */
export function contextUsage(input: {
  historyTokens: number;
  documentTokens: number;
  inputTokens: number;
  contextTokens: number;
  droppedPairs: number;
}): ContextUsage {
  const clean = (n: number): number => (Number.isFinite(n) && n > 0 ? n : 0);
  const contextTokens = clean(input.contextTokens);
  const usedTokens = clean(input.historyTokens) + clean(input.documentTokens) + clean(input.inputTokens);
  return {
    usedTokens,
    contextTokens,
    fraction: contextTokens > 0 ? usedTokens / contextTokens : 0,
    droppedPairs: Math.max(0, Math.floor(clean(input.droppedPairs))),
  };
}

/** Show the meter once half the window is used, or when earlier messages no longer fit. */
export function showContextMeter(usage: ContextUsage): boolean {
  return usage.fraction >= 0.5 || usage.droppedPairs > 0;
}

/** Meter colour: quiet below 80 %, amber up to 100 %, rose beyond. */
export function contextLevel(fraction: number): "ok" | "high" | "over" {
  if (fraction >= 1) return "over";
  if (fraction >= 0.8) return "high";
  return "ok";
}
