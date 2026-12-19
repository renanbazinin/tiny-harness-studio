/**
 * The app's state hook: documents (library + files per chat), harness settings, model backends
 * (scripted demo, in-browser WebLLM, OpenAI-compatible servers), conversations with per-chat drafts
 * and persistence, the reply run, the Nerd Mode visualizer and toasts.
 *
 * Rules it follows:
 * - Runs go through src/state/run.ts (instrumented adapter, 40 ms snapshot flushes, runFinish).
 * - State never holds user-facing English sentences: errors are codes plus a raw `detail`, toasts
 *   are codes plus params, model labels come from the active locale (`useI18n`).
 * - Handlers are stable (same identity for the hook's lifetime) and read the latest state from refs,
 *   so memoized message rows do not re-render on every streamed token.
 * - Must run inside `<I18nProvider>` (it falls back to English outside one).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import {
  askWithHarness,
  createDocumentTools,
  IndexedDbDocumentStore,
  ingestDocument,
  planDocuments,
  resolveBudget,
  type AskResult,
  type ChatMessage,
  type CoverageMap,
  type DocumentMeta,
  type HarnessEvent,
  type ModelAdapter,
  type StoredDocument,
  type ToolStepRecord,
  type TurnBudgetSnapshot,
} from "keyhole-harness";
import {
  checkWebGpuSupport,
  classifyLoadError,
  createDemoHarnessAdapter,
  createOpenAiAdapter,
  createWebLlmAdapter,
  deleteModelFromCache,
  getWebLlmPreset,
  isThinkingModelId,
  listOpenAiModels,
  preloadDemoAdapter,
  probeModelCache,
  recommendPreset,
  resolveLoadableModelId,
  WEBLLM_PRESETS,
  type CachedModelInfo,
  type OpenAiModelListResult,
  type WebGpuSupport,
  type WebLlmAdapter,
  type WebLlmInitProgress,
  type WebLlmPreset,
} from "../adapters";
import { buildSampleFiles, SAMPLE_FILE_IDS } from "../samples";
import { withTableProfiles } from "keyhole-harness/files";
import { createJsSandboxTool } from "keyhole-harness/sandbox";
import { buildCustomExtraTools } from "keyhole-harness/sandbox";
import { useI18n } from "../i18n/I18nProvider";
import { markAppUpdated } from "../lib/appUpdate";
import { downloadText } from "../lib/clipboard";
import {
  conversationToMarkdown,
  createConversationId,
  createMessageId,
  deriveConversationTitle,
  getDefaultConversationStore,
  loadActiveConversationId,
  sanitizeRecipePin,
  saveActiveConversationId,
  slugifyFilename,
  subscribeToConversationStorage,
  type ConversationMarkdownLabels,
  type ConversationStorageChange,
} from "../state/conversations";
import { buildHistory, splitForEdit, splitForRegenerate } from "../state/history";
import {
  pluginParts,
  recipeLineRanges,
  recipeProbeCalls,
  recipeRun,
  withoutFirstSearch,
  type RecipeLines,
  type RecipeResult,
} from "../state/recipes";
import {
  advanceLoadProgress,
  completeLoadProgress,
  createLoadProgress,
  parseLoadReportText,
  type LoadProgressState,
} from "../state/loadProgress";
import {
  createRun,
  createRunRequestListener,
  instrumentAdapter,
  runFinish,
  runOnEvent,
  runSnapshot,
  runStopForRepetition,
  type RunState,
} from "../state/run";
import {
  DEFAULT_HARNESS_UI_CONFIG,
  type ChatUiMessage,
  type CodedError,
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
  type UiMode,
  type WebKeyProvider,
  type WebSearchKeys,
} from "../state/types";
import {
  askUrlApproval,
  pageReaderOf,
  webAccessPlugin,
  type PendingApproval,
  type UrlApprovalRequest,
} from "../lib/webAccess";
import type { ActiveToolCall } from "../components/ExecutionTimeline";
import type { LineJumpTarget } from "../components/DocumentHeatmap";
import type { VisualizerTab } from "../components/VisualizerPane";
import {
  autoLoadCandidate,
  cacheDeleteBlocker,
  chatErrorLabels,
  cleanHarnessEvent,
  clearConversationDocuments,
  committedOpenAiConfig,
  connectErrorFromList,
  conversationDocumentIds,
  crashedLoadOf,
  deriveModelStatus,
  dirtyConversations,
  draftKey,
  effectiveContextTokens,
  elapsedSeconds,
  hasStreamingReply,
  isModelStatusReady,
  isOpenAiConfigured,
  isOpenAiVerified,
  joinDraftText,
  libraryCarryover,
  LOAD_GUARD_BEAT_MS,
  LOAD_GUARD_STORAGE_KEY,
  loadErrorAfterDownload,
  loadSizeHints,
  mergeConfig,
  mergedQueueEntry,
  modelShortLabelFor,
  nextConversationSummaries,
  normalizeBaseUrl,
  openAiEndpointKey,
  openAiSendable,
  otherTabLoadOf,
  ownsLoadGuard,
  parseConfigImport,
  persistableBackendTab,
  preferLocalCopy,
  presetBuildIds,
  presetForLoad,
  pushToast,
  queuedPromptOf,
  queueReadyToSend,
  queueStrandedBy,
  readStoredBackendTab,
  readStoredConfig,
  readStoredOpenAiConfig,
  readStoredPresetId,
  readStoredWebKeys,
  remoteIndexChanges,
  removeDocumentFromConversations,
  retargetQueueEntry,
  sameOtherTabLoad,
  sanitizeCustomTools,
  serializeLoadGuard,
  skillsRun,
  supportAfterLoadError,
  toastTone,
  tokenScaleKey,
  UploadError,
  uploadErrorCode,
  uploadIngestInput,
  upsertConversation,
  validateOpenAiConnect,
  withDocumentDetached,
  withDocumentsAttached,
  withDraft,
  withoutEvents,
  type CacheDeleteResult,
  type ConfigImportResult,
  type ConnectOpenAiResult,
  type ConversationSummary,
  type CrashedLoad,
  type LoadResult,
  type OtherTabLoad,
  type OwnLoadGuard,
  type QueuedPrompt,
  type QueueEntry,
  type SendResult,
  type StorageEstimate,
  type UploadFailure,
  type UploadReport,
} from "./studioLogic";

export type {
  CacheDeleteResult,
  ConfigImportErrorCode,
  ConfigImportResult,
  ConnectOpenAiResult,
  ConversationSummary,
  CrashedLoad,
  LoadResult,
  OtherTabLoad,
  QueuedPrompt,
  SendResult,
  StorageEstimate,
  UploadFailure,
  UploadReport,
} from "./studioLogic";

/** Which model backend the model picker shows. */
export type ModelPickerTab = ModelBackendTab;

/** Lifecycle of the in-browser (WebLLM) model. */
export type WebLlmStatus = "idle" | "loading" | "ready" | "error";

/** Last OpenAI-compatible connection test: "ok" = the current endpoint answered in this session. */
export type OpenAiStatus = "unknown" | "testing" | "ok" | "error";

// ---------------------------------------------------------------------------
// Storage keys and timings
// ---------------------------------------------------------------------------

const UI_MODE_STORAGE_KEY = "tiny-harness.ui-mode.v1";
const CONFIG_STORAGE_KEY = "tiny-harness.config.v1";
const CUSTOM_TOOLS_STORAGE_KEY = "tiny-harness.custom-tools.v1";
const BACKEND_STORAGE_KEY = "tiny-harness.backend.v1";
const LAST_LOADED_MODEL_STORAGE_KEY = "tiny-harness.last-loaded-model.v1";
const OPENAI_CONFIG_STORAGE_KEY = "tiny-harness.openai.v1";
const OPENAI_KEY_SESSION_KEY = "tiny-harness.openai-key.v1";
/** Web search API keys (sessionStorage, like the model key; never in the exported settings). */
const WEB_KEYS_SESSION_KEY = "tiny-harness.web-keys.v1";
const SIDEBAR_STORAGE_KEY = "tiny-harness.sidebar-open.v1";
/** "Load the last model at startup" setting (default true). */
const AUTO_LOAD_STORAGE_KEY = "tiny-harness.auto-load.v1";
/** Set once `navigator.storage.persist()` was requested (it may show a browser prompt: ask once). */
const STORAGE_PERSIST_STORAGE_KEY = "tiny-harness.storage-persist.v1";
/** Set once the previous version's library has nothing left to carry over (see `libraryCarryover`). */
const LIBRARY_CARRYOVER_STORAGE_KEY = "tiny-harness.library-carryover.v1";

const STREAM_FLUSH_MS = 40;
const SAVE_DEBOUNCE_MS = 500;
const SAVE_STREAMING_INTERVAL_MS = 2000;
const SYNC_TOAST_INTERVAL_MS = 60_000;
const STORAGE_FULL_TOAST_INTERVAL_MS = 60_000;
/** A reply another tab streams is treated as interrupted after this long without a saved update. */
const REMOTE_STREAM_STALE_MS = 30_000;
/** How long a model switch waits for the stopped reply to settle before unloading anyway. */
const RUN_SETTLE_TIMEOUT_MS = 5000;
const WEBLLM_CACHE_NAMES = ["webllm/model", "webllm/config", "webllm/wasm"] as const;

const EMPTY_MESSAGES: ChatUiMessage[] = [];
const NOOP = (): void => undefined;

// ---------------------------------------------------------------------------
// Browser helpers (all safe without window / storage)
// ---------------------------------------------------------------------------

function safeReadStorage<T>(key: string, fallback: T, storage: "local" | "session" = "local"): T {
  try {
    if (typeof window === "undefined") return fallback;
    const store = storage === "local" ? window.localStorage : window.sessionStorage;
    if (!store) return fallback;
    const raw = store.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteStorage(key: string, value: unknown, storage: "local" | "session" = "local"): void {
  try {
    if (typeof window === "undefined") return;
    const store = storage === "local" ? window.localStorage : window.sessionStorage;
    if (!store) return;
    store.setItem(key, JSON.stringify(value));
  } catch {
    // Quota or private mode: ignore.
  }
}

function readRawStorage(key: string): string | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** A once-per-browser flag: whether it is stored, or null when localStorage cannot be read. */
function readStoredFlag(key: string): boolean | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage.getItem(key) !== null;
  } catch {
    return null;
  }
}

/** Store a once-per-browser flag (not stored when localStorage is blocked, full or missing). */
function storeFlag(key: string): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) window.localStorage.setItem(key, "true");
  } catch {
    // Blocked or full: a later start decides again.
  }
}

function writeLoadGuard(guard: OwnLoadGuard): void {
  try {
    if (typeof window !== "undefined") window.localStorage.setItem(LOAD_GUARD_STORAGE_KEY, serializeLoadGuard(guard));
  } catch {
    // ignore
  }
}

/** Remove the crash guard only when it is this tab's own (another tab may be loading a model). */
function clearOwnLoadGuard(tabId: string): void {
  try {
    if (typeof window === "undefined") return;
    if (ownsLoadGuard(window.localStorage.getItem(LOAD_GUARD_STORAGE_KEY), tabId)) {
      window.localStorage.removeItem(LOAD_GUARD_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

/** Remove the guard of a crashed load read at startup, unless a tab has written a new one since. */
function consumeCrashedLoadGuard(raw: string): void {
  try {
    if (typeof window === "undefined") return;
    if (window.localStorage.getItem(LOAD_GUARD_STORAGE_KEY) === raw) window.localStorage.removeItem(LOAD_GUARD_STORAGE_KEY);
  } catch {
    // ignore
  }
}

/** A random id for this page load (tells this tab's crash guard from other tabs'). */
function createTabId(): string {
  try {
    const cryptoApi = typeof crypto === "undefined" ? undefined : crypto;
    if (cryptoApi && typeof cryptoApi.randomUUID === "function") return cryptoApi.randomUUID();
  } catch {
    // Insecure context: fall through.
  }
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function isWideViewport(): boolean {
  try {
    return typeof window !== "undefined" && window.matchMedia("(min-width: 900px)").matches;
  } catch {
    return true;
  }
}

function scheduleIdle(fn: () => void): () => void {
  if (typeof window === "undefined") return NOOP;
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  if (typeof w.requestIdleCallback === "function") {
    const id = w.requestIdleCallback(fn, { timeout: 2000 });
    return () => w.cancelIdleCallback?.(id);
  }
  const timer = setTimeout(fn, 400);
  return () => clearTimeout(timer);
}

/** Resolves when `promise` settles or after `ms`, whichever comes first. Never rejects. */
function settleWithin(promise: Promise<unknown>, ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    const done = (): void => {
      clearTimeout(timer);
      resolve();
    };
    promise.then(done, done);
  });
}

type DeviceHints = { deviceMemoryGB?: number; coarsePointer: boolean };

function readDeviceHints(): DeviceHints {
  let deviceMemoryGB: number | undefined;
  let coarsePointer = false;
  try {
    const memory = typeof navigator === "undefined" ? undefined : (navigator as Navigator & { deviceMemory?: unknown }).deviceMemory;
    if (typeof memory === "number" && Number.isFinite(memory) && memory > 0) deviceMemoryGB = memory;
  } catch {
    // ignore
  }
  try {
    coarsePointer =
      typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  } catch {
    coarsePointer = false;
  }
  return deviceMemoryGB !== undefined ? { deviceMemoryGB, coarsePointer } : { coarsePointer };
}

// ---------------------------------------------------------------------------
// Startup snapshot (read once; the initializer is idempotent apart from the store's v1 migration)
// ---------------------------------------------------------------------------

type StartupSnapshot = {
  conversations: Conversation[];
  /** Chats dropped while migrating old storage (raises "storage-trimmed"). */
  evictedCount: number;
  activeConversationId: string | null;
  /** This page load's id in the crash guard. */
  tabId: string;
  /** The crash guard as stored at startup (raw), or null. */
  loadGuardRaw: string | null;
  /** The crash guard's beat had stopped: the last model load never finished (tab crash). */
  loadCrashed: boolean;
  /** That crashed load and the preset its guard names (the state's first `crashedLoad`), or null. */
  crashedLoad: CrashedLoad | null;
  /** Another tab is loading a model right now (fresh guard): skip auto-load this time. */
  otherTabLoading: boolean;
  /** That other tab's load (the first value of `otherTabLoading` in the state), or null. */
  otherTabLoad: OtherTabLoad | null;
  backendTab: ModelBackendTab;
  lastLoadedPresetId: string | null;
  autoLoad: boolean;
  device: DeviceHints;
};

function readStartup(): StartupSnapshot {
  const loaded = getDefaultConversationStore().loadAll();
  const savedActive = loadActiveConversationId();
  const tabId = createTabId();
  const loadGuardRaw = readRawStorage(LOAD_GUARD_STORAGE_KEY);
  const now = Date.now();
  const crashedLoad = crashedLoadOf(loadGuardRaw, tabId, now);
  const otherTabLoad = otherTabLoadOf(loadGuardRaw, tabId, now);
  return {
    conversations: loaded.conversations,
    evictedCount: loaded.evictedIds.length,
    activeConversationId:
      savedActive && loaded.conversations.some((c) => c.id === savedActive) ? savedActive : null,
    tabId,
    loadGuardRaw,
    loadCrashed: crashedLoad !== null,
    crashedLoad,
    otherTabLoading: otherTabLoad !== null,
    otherTabLoad,
    backendTab: readStoredBackendTab(safeReadStorage<unknown>(BACKEND_STORAGE_KEY, null)),
    lastLoadedPresetId: readStoredPresetId(safeReadStorage<unknown>(LAST_LOADED_MODEL_STORAGE_KEY, null)),
    autoLoad: safeReadStorage<unknown>(AUTO_LOAD_STORAGE_KEY, true) !== false,
    device: readDeviceHints(),
  };
}

// ---------------------------------------------------------------------------
// Small hooks
// ---------------------------------------------------------------------------

type RefStateSetter<T> = (action: SetStateAction<T>) => T;

/**
 * State mirrored in a ref that the setter updates synchronously, so handlers called right after a
 * change (before React re-renders) read the new value. The setter is stable and returns the value.
 */
function useRefState<T>(init: () => T): [T, RefStateSetter<T>, { readonly current: T }] {
  const [state, setState] = useState<T>(init);
  const ref = useRef<T>(state);
  const set = useCallback<RefStateSetter<T>>((action) => {
    const next = typeof action === "function" ? (action as (prev: T) => T)(ref.current) : action;
    if (!Object.is(next, ref.current)) {
      ref.current = next;
      setState(next);
    }
    return next;
  }, []);
  return [state, set, ref];
}

/** A callback with a stable identity that always runs the latest render's function. */
function useStableCallback<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const ref = useRef(fn);
  ref.current = fn;
  return useCallback((...args: A) => ref.current(...args), []);
}

// ---------------------------------------------------------------------------
// Internal records
// ---------------------------------------------------------------------------

/** The reply being generated (at most one at a time, in any chat). */
type ActiveRun = {
  conversationId: string;
  messageId: string;
  backend: ModelBackendTab;
  controller: AbortController;
  /** Resolves once the run has finished and its final message is written. */
  done: Promise<void>;
  /**
   * Write the latest snapshot into the chat now, skipping the 40 ms timer (which a hidden tab
   * throttles to 1 s or more), so a page hidden or closed mid-reply saves the newest tokens.
   */
  flush: () => void;
};

/** The WebLLM load in progress. */
type LoadRecord = {
  presetId: string;
  token: number;
  controller: AbortController;
  /** Preset loaded before this switch started (offered as "Back to …" after a failure or cancel). */
  previousPresetId: string | null;
  startedAt: number;
  promise: Promise<LoadResult>;
};

/**
 * Where files picked by the user belong once they are read: the open chat, or (conversationId
 * null) the new-chat draft as it was at `draftEpoch`.
 */
type AttachTarget = { conversationId: string | null; draftEpoch: number };

/** Draft epochs remembered for files still being read (uploads take seconds, not minutes). */
const DRAFT_CHATS_KEPT = 16;

/** What a run is asked to do: the prompt, the messages kept before the new reply, and history. */
type RunPlan = {
  /** Existing chat, or null to create one (it gets the new-chat draft's files). */
  conversationId: string | null;
  prompt: string;
  /** Messages before the question (history candidates). */
  prior: ChatUiMessage[];
  /** Messages that stay before the new reply (ends with the question). */
  keep: ChatUiMessage[];
  /** Re-derive the title from the prompt (first message edited). */
  retitle: boolean;
  /**
   * The question's recipe step (the pin of its user message): code makes these tool calls as turn 1
   * when they apply to the chat's files (see `recipeRun`). Ignored by the scripted demo.
   */
  pin?: RecipePin;
};

const LOAD_CANCELLED = new Error("The model load was cancelled or superseded.");

/**
 * `promise`, or a rejection with {@link LOAD_CANCELLED} as soon as `signal` aborts, whichever comes
 * first. The promise keeps running; only the wait ends. A load awaits everything through this, so a
 * Cancel settles it even when a step never finishes (e.g. a `requestAdapter()` that hangs).
 */
function unlessAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(LOAD_CANCELLED);
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(LOAD_CANCELLED);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

// ---------------------------------------------------------------------------
// The hook
// ---------------------------------------------------------------------------

/**
 * All app state and actions. See the returned object for the public API; every function in it keeps
 * its identity for the lifetime of the component.
 */
export function useStudioState() {
  const { locale, t, fmt } = useI18n();

  const storeRef = useRef<IndexedDbDocumentStore | null>(null);
  if (!storeRef.current) storeRef.current = new IndexedDbDocumentStore("tiny-harness-studio-v1");
  const store = storeRef.current;
  const conversationStore = useMemo(() => getDefaultConversationStore(), []);

  const [startup] = useState<StartupSnapshot>(readStartup);

  // -------------------------------------------------------------------------
  // UI state
  // -------------------------------------------------------------------------
  const [uiMode, setUiMode] = useState<UiMode>(() =>
    safeReadStorage<string>(UI_MODE_STORAGE_KEY, "minimal") === "nerd" ? "nerd" : "minimal",
  );
  const [vizTab, setVizTab] = useState<VisualizerTab>("timeline");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [modelPicker, setModelPicker] = useState<ModelPickerTab | null>(null);
  const [sidebarOpen, setSidebarOpenState] = useState<boolean>(() =>
    isWideViewport() ? safeReadStorage<boolean>(SIDEBAR_STORAGE_KEY, true) === true : false,
  );
  const setSidebarOpen = useCallback((open: boolean) => {
    setSidebarOpenState(open);
    if (isWideViewport()) safeWriteStorage(SIDEBAR_STORAGE_KEY, open);
  }, []);

  // -------------------------------------------------------------------------
  // Settings
  // -------------------------------------------------------------------------
  const [config, setConfig] = useState<HarnessUiConfig>(() =>
    readStoredConfig(safeReadStorage<unknown>(CONFIG_STORAGE_KEY, {})),
  );
  const [customTools, setCustomTools] = useState<CustomToolSpec[]>(() =>
    sanitizeCustomTools(safeReadStorage<unknown>(CUSTOM_TOOLS_STORAGE_KEY, [])),
  );
  const [autoLoadLastModel, setAutoLoadLastModelState, autoLoadRef] = useRefState<boolean>(() => startup.autoLoad);
  const [webSearchKeys, setWebSearchKeys, webSearchKeysRef] = useRefState<WebSearchKeys>(() =>
    readStoredWebKeys(safeReadStorage<unknown>(WEB_KEYS_SESSION_KEY, {}, "session")),
  );
  /** The page the model asks to fetch, waiting for the user's Allow or Deny (null when none). */
  const [urlApproval, setUrlApproval] = useState<UrlApprovalRequest | null>(null);
  /** Answers the pending `urlApproval` (and closes it). */
  const answerUrlApprovalRef = useRef<PendingApproval["current"]>(null);

  // -------------------------------------------------------------------------
  // Documents (library)
  // -------------------------------------------------------------------------
  const [documents, setDocuments, documentsRef] = useRefState<DocumentMeta[]>(() => []);
  const [storedDocsMap, setStoredDocsMap] = useState<Record<string, StoredDocument>>({});
  /**
   * Lists of the whole library applied so far (read again after a file was added or deleted, or
   * emptied by Clear). The startup read can land after one of them, and must not replace it.
   */
  const libraryListsRef = useRef(0);
  /** The startup carry-over of the previous version's library waits for the demo to end. */
  const carryoverWaitsForDemoRef = useRef(false);

  // -------------------------------------------------------------------------
  // Backends
  // -------------------------------------------------------------------------
  const [backendTab, setBackendTabState, backendTabRef] = useRefState<ModelBackendTab>(() => startup.backendTab);

  const [webGpuSupport, setWebGpuSupport] = useState<WebGpuSupport | null>(null);
  const webGpuSupportRef = useRef<WebGpuSupport | null>(null);
  const supportPromiseRef = useRef<Promise<WebGpuSupport> | null>(null);

  const [webLlmStatus, setWebLlmStatus, webLlmStatusRef] = useRefState<WebLlmStatus>(() => "idle");
  const [webLlmProgress, setWebLlmProgress] = useState<WebLlmInitProgress | null>(null);
  const [loadProgress, setLoadProgress] = useState<LoadProgressState | null>(null);
  const [webLlmError, setWebLlmError] = useState<CodedError<LoadErrorCode> | null>(null);
  /** The preset `webLlmError` is about (set and cleared with it; see `setLoadError`). */
  const [failedPresetId, setFailedPresetId] = useState<string | null>(null);
  /** A model load running in another tab right now (its crash guard has a fresh beat), or null. */
  const [otherTabLoading, setOtherTabLoading] = useState<OtherTabLoad | null>(() => startup.otherTabLoad);
  const [loadingPresetId, setLoadingPresetId, loadingPresetIdRef] = useRefState<string | null>(() => null);
  const [loadedPresetId, setLoadedPresetId, loadedPresetIdRef] = useRefState<string | null>(() => null);
  const [loadStartedAt, setLoadStartedAt] = useState<number | null>(null);
  const [lastLoadedPresetId, setLastLoadedPresetId, lastLoadedPresetIdRef] = useRefState<string | null>(
    () => startup.lastLoadedPresetId,
  );
  const [fallbackPresetId, setFallbackPresetId] = useState<string | null>(null);
  /**
   * The last model load died with its tab (crash guard read at startup), until a load succeeds or
   * `clearLastLoadCrashed`; null otherwise. `lastLoadCrashed` and `lastLoadCrashedPresetId` are read
   * from this one value, so the preset is never set without the flag and they clear together.
   */
  const [crashedLoad, setCrashedLoad] = useState<CrashedLoad | null>(() => startup.crashedLoad);
  const lastLoadCrashed = crashedLoad !== null;
  const lastLoadCrashedPresetId = crashedLoad?.presetId ?? null;
  const webLlmAdapterRef = useRef<WebLlmAdapter | null>(null);
  const pendingAdapterRef = useRef<WebLlmAdapter | null>(null);
  const loadRef = useRef<LoadRecord | null>(null);
  const loadTokenRef = useRef(0);
  /**
   * Unloads still running in the background (a cancelled load's adapter, an unloaded model). A new
   * load waits for all of them before it creates its engine, so two engines never share GPU memory.
   * Each unload settles on its own (the adapter bounds it), so this always settles too.
   */
  const teardownRef = useRef<Promise<void>>(Promise.resolve());
  const autoLoadCheckedRef = useRef(false);
  const startupProbeRef = useRef(false);
  /** Heartbeat of this tab's crash guard (runs while a load is in flight). */
  const guardTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const guardBeatAtRef = useRef(0);
  /** Between pagehide and pageshow: the page may be frozen or closing, so it writes no guard. */
  const pageHiddenRef = useRef(false);
  /**
   * Cache deletions still running, per WebLLM build id ("*" = every model). A load of that build
   * waits for them, so a deletion never removes files the load is writing.
   */
  const cacheDeletionsRef = useRef<Map<string, Promise<void>>>(new Map());

  const [cacheProbe, setCacheProbeState] = useState<Record<string, CachedModelInfo>>({});
  /** Latest cache probe for handlers (set together with the state). */
  const cacheProbeRef = useRef<Record<string, CachedModelInfo>>(cacheProbe);
  const setCacheProbe = (probe: Record<string, CachedModelInfo>): void => {
    cacheProbeRef.current = probe;
    setCacheProbeState(probe);
  };
  const [cacheProbeDone, setCacheProbeDone] = useState(false);
  const [storageEstimate, setStorageEstimate] = useState<StorageEstimate | null>(null);

  const [openAiConfig, setOpenAiConfigState, openAiConfigRef] = useRefState<OpenAiUiConfig>(() =>
    readStoredOpenAiConfig(
      safeReadStorage<unknown>(OPENAI_CONFIG_STORAGE_KEY, {}),
      safeReadStorage<unknown>(OPENAI_KEY_SESSION_KEY, "", "session"),
    ),
  );
  /** openAiEndpointKey of the endpoint verified in this session (connection test or a reply). */
  const [verifiedEndpoint, setVerifiedEndpoint, verifiedEndpointRef] = useRefState<string | null>(() => null);
  const [openAiStatus, setOpenAiStatus] = useState<OpenAiStatus>("unknown");
  const [openAiModels, setOpenAiModels] = useState<string[]>([]);
  const [openAiError, setOpenAiError] = useState<CodedError<ConnectErrorCode> | null>(null);
  const connectTokenRef = useRef(0);

  // -------------------------------------------------------------------------
  // Conversations, drafts, queue
  // -------------------------------------------------------------------------
  const [conversations, setConversations, conversationsRef] = useRefState<Conversation[]>(() => startup.conversations);
  const [activeConversationIdState, setActiveConversationId, activeConversationIdRef] = useRefState<string | null>(
    () => startup.activeConversationId,
  );
  const [runningConversationId, setRunningConversationId, runningConversationIdRef] = useRefState<string | null>(
    () => null,
  );
  const [drafts, setDrafts, draftsRef] = useRefState<Record<string, string>>(() => ({}));
  const [draftDocumentIds, setDraftDocumentIds, draftDocumentIdsRef] = useRefState<string[]>(() => []);
  const [queuedPrompt, setQueuedPromptState] = useState<QueuedPrompt | null>(null);
  const queueRef = useRef<QueueEntry | null>(null);
  /** Bumped each time a send turns the new-chat draft into a chat. */
  const draftEpochRef = useRef(0);
  /** Draft epoch → the chat that draft became (recent ones), for files still being read meanwhile. */
  const draftChatsRef = useRef<Map<number, string>>(new Map());

  /** Id → the conversation object last written to (or read from) storage. Others are dirty. */
  const savedRef = useRef<Map<string, Conversation>>(new Map());
  const savedInitRef = useRef(false);
  if (!savedInitRef.current) {
    savedInitRef.current = true;
    for (const conv of startup.conversations) savedRef.current.set(conv.id, conv);
  }
  const saveDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveThrottleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSaveAtRef = useRef(0);
  const lastSyncToastAtRef = useRef(Number.NEGATIVE_INFINITY);
  const lastStorageFullToastAtRef = useRef(Number.NEGATIVE_INFINITY);
  const staleTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  // -------------------------------------------------------------------------
  // Run & visualizer
  // -------------------------------------------------------------------------
  const [isRunning, setIsRunning] = useState(false);
  const runRef = useRef<ActiveRun | null>(null);
  const [events, setEvents] = useState<HarnessEvent[]>([]);
  const [steps, setSteps] = useState<ToolStepRecord[]>([]);
  const [activeCalls, setActiveCalls] = useState<ActiveToolCall[]>([]);
  const [snapshots, setSnapshots] = useState<TurnBudgetSnapshot[]>([]);
  const [coverage, setCoverage] = useState<CoverageMap>({});
  const [lastResult, setLastResult] = useState<AskResult | null>(null);
  /**
   * The token scale of each chat's model after its last answered question there, by `tokenScaleKey`.
   * The chat's next question with that model starts from it, so what the replies' counts of their
   * requests taught the harness is kept. Not carried to another chat: the scale learns the chat's
   * text too (its language most of all), and a chat in another language would start off by far more
   * than the harness's guard allows for. None for the scripted demo, whose replies' counts are made
   * up. For this page's life only.
   */
  const tokenScalesRef = useRef<Map<string, number>>(new Map());
  const [jumpTarget, setJumpTarget] = useState<LineJumpTarget | null>(null);

  const [toasts, setToasts] = useState<StudioToast[]>([]);
  const toastSeqRef = useRef(0);
  const [modelAttention, setModelAttention] = useState(0);

  // -------------------------------------------------------------------------
  // Derived values
  // -------------------------------------------------------------------------
  const libraryIds = useMemo(() => documents.map((d) => d.id), [documents]);
  const docById = useMemo(() => new Map(documents.map((d) => [d.id, d] as const)), [documents]);

  const activeConversation = useMemo(
    () =>
      activeConversationIdState === null
        ? null
        : (conversations.find((c) => c.id === activeConversationIdState) ?? null),
    [conversations, activeConversationIdState],
  );
  const activeConversationId = activeConversation ? activeConversation.id : null;
  const messages = activeConversation?.messages ?? EMPTY_MESSAGES;

  // Keyed on the documentIds array itself (kept while a reply streams), not on the conversation.
  const activeDocumentIds = activeConversation?.documentIds;
  const hasActiveConversation = activeConversation !== null;
  const chatDocumentIds = useMemo<string[]>(
    () =>
      hasActiveConversation
        ? conversationDocumentIds({ documentIds: activeDocumentIds }, libraryIds)
        : draftDocumentIds,
    [hasActiveConversation, activeDocumentIds, libraryIds, draftDocumentIds],
  );
  const chatDocuments = useMemo(
    () =>
      chatDocumentIds.flatMap((id) => {
        const doc = docById.get(id);
        return doc ? [doc] : [];
      }),
    [chatDocumentIds, docById],
  );

  const resolvedBudget = useMemo(
    () =>
      resolveBudget({
        inlineTokens: config.inlineTokens,
        contextTokens: config.contextTokens,
        reservedTokens: Math.min(config.reservedTokens, Math.max(512, config.contextTokens - 1024)),
        toolResultCharacters: config.toolResultCharacters,
      }),
    [config.inlineTokens, config.contextTokens, config.reservedTokens, config.toolResultCharacters],
  );

  /** Plan for the files of the active chat (what the next message sends). */
  const livePlan = useMemo(() => {
    if (chatDocuments.length === 0) return null;
    const docsForPlan: Array<StoredDocument | DocumentMeta> = chatDocuments.map((m) => storedDocsMap[m.id] ?? m);
    return planDocuments(docsForPlan, resolvedBudget);
  }, [chatDocuments, storedDocsMap, resolvedBudget]);

  /** Cache status per PRESET id (the build this GPU would actually load). */
  const cachedModels = useMemo(() => {
    const out: Record<string, CachedModelInfo> = {};
    for (const p of WEBLLM_PRESETS) {
      const loadId = resolveLoadableModelId(p.id, webGpuSupport);
      out[p.id] = cacheProbe[loadId] ?? { cached: false };
    }
    return out;
  }, [cacheProbe, webGpuSupport]);

  const recommendedPresetId = useMemo(
    () =>
      recommendPreset({
        hasShaderF16: webGpuSupport?.hasShaderF16 ?? null,
        ...(startup.device.deviceMemoryGB !== undefined ? { deviceMemoryGB: startup.device.deviceMemoryGB } : {}),
        coarsePointer: startup.device.coarsePointer,
      }),
    [webGpuSupport, startup],
  );

  const modelStatus: ModelStatus = deriveModelStatus({
    backendTab,
    webLlmStatus,
    loadingPresetId,
    loadedPresetId,
    openAiVerified: isOpenAiVerified(openAiConfig, verifiedEndpoint),
    openAiConfigured: isOpenAiConfigured(openAiConfig),
  });
  const modelReady = isModelStatusReady(modelStatus);
  const pillPresetId = loadingPresetId ?? loadedPresetId;
  const pillPreset = pillPresetId ? getWebLlmPreset(pillPresetId) : undefined;

  const modelShortLabel = modelShortLabelFor({ backendTab, presetId: pillPresetId, openAiModel: openAiConfig.model }, t);

  const activeModelLabel =
    backendTab === "demo"
      ? t("app.model.demoLong")
      : backendTab === "webgpu"
        ? loadingPresetId !== null
          ? t("app.model.loading", { model: pillPreset?.shortName ?? loadingPresetId })
          : loadedPresetId !== null
            ? `${loadedPresetId} (WebGPU)`
            : t("app.model.none")
        : `${openAiConfig.model.trim() || t("app.model.server")} (${openAiConfig.presetId})`;

  /** Whether the current model can emit reasoning (servers are assumed capable). */
  const thinkingPresetId = pillPresetId ?? lastLoadedPresetId;
  const modelSupportsThinking = backendTab === "webgpu" ? (thinkingPresetId ? isThinkingModelId(thinkingPresetId) : false) : true;

  // Latest render values for handlers (they run after commit, so these are current).
  const configRef = useRef(config);
  configRef.current = config;
  const customToolsRef = useRef(customTools);
  customToolsRef.current = customTools;
  const i18nRef = useRef({ locale, t, fmt });
  i18nRef.current = { locale, t, fmt };

  // -------------------------------------------------------------------------
  // Toasts & attention
  // -------------------------------------------------------------------------
  const raiseToast = (code: ToastCode, params?: Record<string, string | number>): void => {
    const at = Date.now();
    toastSeqRef.current += 1;
    const toast: StudioToast = {
      id: `toast-${at.toString(36)}-${toastSeqRef.current}`,
      code,
      tone: toastTone(code),
      ...(params ? { params } : {}),
      at,
    };
    setToasts((prev) => pushToast(prev, toast));
  };

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => (prev.some((toast) => toast.id === id) ? prev.filter((toast) => toast.id !== id) : prev));
  }, []);

  const bumpModelAttention = (): void => setModelAttention((n) => n + 1);

  // -------------------------------------------------------------------------
  // Readiness (from refs: valid right after a state change in the same handler)
  // -------------------------------------------------------------------------
  const currentModelStatus = (): ModelStatus =>
    deriveModelStatus({
      backendTab: backendTabRef.current,
      webLlmStatus: webLlmStatusRef.current,
      loadingPresetId: loadingPresetIdRef.current,
      loadedPresetId: loadedPresetIdRef.current,
      openAiVerified: isOpenAiVerified(openAiConfigRef.current, verifiedEndpointRef.current),
      openAiConfigured: isOpenAiConfigured(openAiConfigRef.current),
    });

  /** The active chat id if that chat still exists, else null (the new-chat draft). */
  const currentConversationId = (): string | null => {
    const id = activeConversationIdRef.current;
    return id !== null && conversationsRef.current.some((c) => c.id === id) ? id : null;
  };

  // -------------------------------------------------------------------------
  // Conversation updates
  // -------------------------------------------------------------------------
  const patchConversation = (convId: string, fn: (c: Conversation) => Conversation): void => {
    setConversations((prev) => {
      let changed = false;
      const next = prev.map((c) => {
        if (c.id !== convId) return c;
        const updated = fn(c);
        if (updated !== c) changed = true;
        return updated;
      });
      return changed ? next : prev;
    });
  };

  const patchMessage = (convId: string, msgId: string, fn: (m: ChatUiMessage) => ChatUiMessage): void => {
    patchConversation(convId, (c) => ({ ...c, messages: c.messages.map((m) => (m.id === msgId ? fn(m) : m)) }));
  };

  // -------------------------------------------------------------------------
  // Queue ("send when ready")
  // -------------------------------------------------------------------------
  const setQueue = (entry: QueueEntry | null): void => {
    queueRef.current = entry;
    setQueuedPromptState(queuedPromptOf(entry));
  };

  /** The queued prompt now waits for `presetId` (a newer load, or the loaded model chosen again). */
  const retargetQueue = (presetId: string): void => {
    const next = retargetQueueEntry(queueRef.current, presetId);
    if (next !== queueRef.current) setQueue(next);
  };

  /** Put text back into a chat's draft (the new-chat draft when that chat no longer exists). */
  const returnTextToDraft = (conversationId: string | null, text: string): void => {
    const target =
      conversationId !== null && conversationsRef.current.some((c) => c.id === conversationId) ? conversationId : null;
    const key = draftKey(target);
    setDrafts((prev) => withDraft(prev, key, joinDraftText(text, prev[key])));
  };

  /** Drop the queued prompt back into its draft (load failed or cancelled, or Cancel). */
  const restoreQueuedPrompt = (): void => {
    const queued = queueRef.current;
    if (!queued) return;
    setQueue(null);
    returnTextToDraft(queued.conversationId, queued.text);
  };

  /**
   * Queue `text` (with its recipe `pin`, if any) for chat `conversationId` until the in-browser model
   * `presetId` is ready.
   */
  const enqueuePrompt = (
    text: string,
    conversationId: string | null,
    presetId: string | null,
    pin?: RecipePin,
  ): void => {
    const existing = queueRef.current;
    const waitsFor = presetId ? { presetId } : {};
    if (existing && existing.conversationId === conversationId) {
      setQueue(mergedQueueEntry(existing, text, waitsFor));
      return;
    }
    if (existing) returnTextToDraft(existing.conversationId, existing.text);
    setQueue({ text, conversationId, backend: "webgpu", ...waitsFor, ...(pin ? { pin } : {}) });
  };

  /**
   * Switch the backend. A queued prompt the switch strands (it waits for another backend's model and
   * the switch is not to the demo, see `queueStrandedBy`) goes back to its draft: it would otherwise
   * wait without end, or fire after newer messages once its model is chosen again. Picking the demo
   * starts loading its code, so the first demo reply rarely has to wait for it.
   */
  const changeBackend = (tab: ModelBackendTab): void => {
    setBackendTabState(tab);
    if (tab === "demo") preloadDemoAdapter();
    if (queueStrandedBy(queueRef.current, tab)) restoreQueuedPrompt();
  };

  // -------------------------------------------------------------------------
  // Draft → chat (files still being read when the draft's first send creates its chat)
  // -------------------------------------------------------------------------
  /** The new-chat draft (as it is now) became chat `convId`. */
  const rememberDraftChat = (convId: string): void => {
    const chats = draftChatsRef.current;
    chats.set(draftEpochRef.current, convId);
    draftEpochRef.current += 1;
    for (const epoch of chats.keys()) {
      if (epoch < draftEpochRef.current - DRAFT_CHATS_KEPT) chats.delete(epoch);
    }
  };

  /** Where files picked now belong: the open chat, or the draft as it is now. */
  const captureAttachTarget = (): AttachTarget => ({
    conversationId: currentConversationId(),
    draftEpoch: draftEpochRef.current,
  });

  /**
   * The chat (null = the new-chat draft) for files picked at `target`, now that they are read: the
   * chat the draft became when it was sent meanwhile, else where they were picked.
   */
  const resolveAttachTarget = (target: AttachTarget): string | null =>
    target.conversationId !== null ? target.conversationId : (draftChatsRef.current.get(target.draftEpoch) ?? null);

  // -------------------------------------------------------------------------
  // WebGPU support, cache probe, storage
  // -------------------------------------------------------------------------
  const ensureWebGpuSupport = (): Promise<WebGpuSupport> => {
    if (webGpuSupportRef.current) return Promise.resolve(webGpuSupportRef.current);
    if (!supportPromiseRef.current) {
      supportPromiseRef.current = checkWebGpuSupport()
        .catch((err: unknown): WebGpuSupport => ({
          supported: false,
          reason: err instanceof Error ? err.message : String(err),
        }))
        .then((support) => {
          webGpuSupportRef.current = support;
          setWebGpuSupport(support);
          return support;
        });
    }
    return supportPromiseRef.current;
  };

  const refreshCachedModels = useStableCallback(async (): Promise<void> => {
    const ids = new Set<string>();
    for (const p of WEBLLM_PRESETS) {
      ids.add(p.id);
      if (p.f32VariantId) ids.add(p.f32VariantId);
    }
    const probe = await probeModelCache([...ids]);
    setCacheProbe(probe);
    setCacheProbeDone(true);
  });

  const refreshStorageEstimate = useStableCallback(async (): Promise<StorageEstimate | null> => {
    try {
      const storage = typeof navigator === "undefined" ? undefined : navigator.storage;
      if (!storage || typeof storage.estimate !== "function") return null;
      const estimate = await storage.estimate();
      const next: StorageEstimate = { usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 };
      setStorageEstimate((prev) => (prev && prev.usage === next.usage && prev.quota === next.quota ? prev : next));
      return next;
    } catch {
      return null;
    }
  });

  /** Ask once (ever) for persistent storage so the browser does not evict downloaded weights. */
  const requestPersistentStorage = async (): Promise<void> => {
    if (safeReadStorage<unknown>(STORAGE_PERSIST_STORAGE_KEY, false) === true) return;
    const storage = typeof navigator === "undefined" ? undefined : navigator.storage;
    if (!storage || typeof storage.persist !== "function") return;
    safeWriteStorage(STORAGE_PERSIST_STORAGE_KEY, true);
    try {
      if (typeof storage.persisted === "function" && (await storage.persisted())) return;
      await storage.persist();
    } catch {
      // Not allowed here: ignore.
    }
  };

  // -------------------------------------------------------------------------
  // Runs
  // -------------------------------------------------------------------------
  /** Abort the running reply (only one on `backend`, when given) and wait for it to settle. */
  const stopActiveRun = async (backend?: ModelBackendTab): Promise<void> => {
    const run = runRef.current;
    if (!run || (backend !== undefined && run.backend !== backend)) return;
    run.controller.abort();
    await settleWithin(run.done, RUN_SETTLE_TIMEOUT_MS);
  };

  /**
   * The adapter for a send on `backend`, or null when no model is usable there. The demo's is
   * returned at once; its code may still be loading (the reply waits for it, a failed load is the
   * reply's error).
   */
  const resolveAdapter = (backend: ModelBackendTab, cfg: HarnessUiConfig): ModelAdapter | null => {
    if (backend === "demo") {
      return createDemoHarnessAdapter({ contextTokens: cfg.contextTokens, locale: i18nRef.current.locale });
    }
    if (backend === "webgpu") {
      const adapter = webLlmAdapterRef.current;
      if (!adapter || loadingPresetIdRef.current !== null || loadedPresetIdRef.current === null) return null;
      if (!adapter.isLoaded()) return null;
      adapter.setEnableThinking(cfg.showThinking);
      return adapter;
    }
    const oc = openAiConfigRef.current;
    if (!openAiSendable(oc, verifiedEndpointRef.current)) return null;
    return createOpenAiAdapter({
      baseUrl: normalizeBaseUrl(oc.baseUrl),
      model: oc.model.trim(),
      apiKey: oc.apiKey.trim() || undefined,
      contextTokens: cfg.contextTokens,
      enableThinking: cfg.showThinking,
    });
  };

  // Apps share the loaded worker and the in-memory server credentials with Chat.
  // Resolve only a real, idle model. The apps supply their own scripted engine.
  const appAdapter = useStableCallback((): ModelAdapter | null => {
    const backend = backendTabRef.current;
    if (backend === "demo" || runRef.current) return null;
    return resolveAdapter(backend, { ...configRef.current, showThinking: false });
  });

  const recordVisualizerEvent = (ev: HarnessEvent): void => {
    const clean = cleanHarnessEvent(ev);
    setEvents((prev) => [...prev, clean]);
    if (ev.type === "token_budget") {
      setSnapshots((prev) => [...prev, ev.snapshot]);
    } else if (ev.type === "tool_call_start") {
      setActiveCalls((prev) => [
        ...prev,
        {
          callId: ev.callId,
          turn: ev.turn,
          name: ev.name,
          args: ev.args,
          describe: ev.describe,
          repaired: ev.repaired,
          startedAt: ev.timestamp,
        },
      ]);
    } else if (ev.type === "tool_call_end") {
      setActiveCalls((prev) => prev.filter((c) => c.callId !== ev.step.id));
      setSteps((prev) => [...prev, ev.step]);
    } else if (ev.type === "coverage_update") {
      setCoverage(ev.coverage);
    }
  };

  const answerUrlApproval = useStableCallback((allowed: boolean): void => {
    answerUrlApprovalRef.current?.(allowed);
  });

  const setWebSearchKey = useStableCallback((provider: WebKeyProvider, key: string): void => {
    setWebSearchKeys((prev) => (prev[provider] === key ? prev : { ...prev, [provider]: key }));
  });

  /**
   * Start a reply: resolve the model, build the history, write the question and a streaming
   * reply into the chat (creating it when needed) and run the harness. Returns "needs-model" (and
   * bumps `modelAttention`) when no model is usable on the current backend.
   */
  const startRun = (plan: RunPlan): "sent" | "needs-model" => {
    const cfg = configRef.current;
    const backend = backendTabRef.current;
    const adapter = resolveAdapter(backend, cfg);
    if (!adapter) {
      bumpModelAttention();
      return "needs-model";
    }

    const startedAt = Date.now();
    const contextTokens = effectiveContextTokens(cfg.contextTokens, adapter.capabilities?.contextTokens);
    const history = buildHistory(plan.prior, { contextTokens });
    let run: RunState = createRun({
      startedAt,
      showThinking: cfg.showThinking,
      // From refs, not the last render: a handler may have switched the backend just before sending.
      modelLabel: modelShortLabelFor(
        {
          backendTab: backend,
          presetId: loadingPresetIdRef.current ?? loadedPresetIdRef.current,
          openAiModel: openAiConfigRef.current.model,
        },
        i18nRef.current.t,
      ),
      backend,
      contextTokens,
      droppedHistoryPairs: history.droppedPairs,
      evidenceContext: { question: plan.prompt, keepFullRounds: cfg.keepFullRounds },
    });
    const initial = runSnapshot(run, startedAt);
    const assistantId = createMessageId("a");
    const assistant: ChatUiMessage = {
      id: assistantId,
      role: "assistant",
      text: "",
      createdAt: startedAt,
      streaming: true,
      bypassed: cfg.bypassHarness,
      activity: initial.activity,
      metrics: initial.metrics,
    };

    const existing =
      plan.conversationId === null ? null : (conversationsRef.current.find((c) => c.id === plan.conversationId) ?? null);
    let convId: string;
    let documentIds: string[];
    if (existing) {
      convId = existing.id;
      documentIds = conversationDocumentIds(existing, documentsRef.current.map((d) => d.id));
      patchConversation(convId, (c) => ({
        ...c,
        ...(plan.retitle && !c.titleEdited ? { title: deriveConversationTitle(plan.prompt) } : {}),
        updatedAt: startedAt,
        messages: [...plan.keep, assistant],
      }));
    } else {
      convId = createConversationId();
      documentIds = [...draftDocumentIdsRef.current];
      const conv: Conversation = {
        id: convId,
        title: deriveConversationTitle(plan.prompt),
        createdAt: startedAt,
        updatedAt: startedAt,
        messages: [...plan.keep, assistant],
        documentIds,
      };
      setConversations((prev) => [conv, ...prev]);
      setDraftDocumentIds([]);
      // The draft became this chat: files still being read for that draft go here (see attach targets).
      rememberDraftChat(convId);
      if (activeConversationIdRef.current === null || !conversationsRef.current.some((c) => c.id === activeConversationIdRef.current)) {
        setActiveConversationId(convId);
      }
    }

    setEvents([]);
    setSteps([]);
    setActiveCalls([]);
    setSnapshots([]);

    const controller = new AbortController();
    let settle: () => void = NOOP;
    const done = new Promise<void>((resolve) => {
      settle = () => resolve();
    });
    const endpointKey = backend === "openai" ? openAiEndpointKey(openAiConfigRef.current) : null;
    const scaleKey = tokenScaleKey(
      backend,
      backend === "openai" ? normalizeBaseUrl(openAiConfigRef.current.baseUrl) : null,
      adapter.id,
      convId,
    );
    const learnedScale = tokenScalesRef.current.get(scaleKey);

    let finished = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = (): void => {
      timer = null;
      if (finished) return;
      const at = Date.now();
      let snap = runSnapshot(run, at);
      if (snap.shouldStopForRepetition) {
        run = runStopForRepetition(run, at);
        controller.abort();
        snap = runSnapshot(run, at);
      }
      const view = snap;
      patchMessage(convId, assistantId, (m) => ({
        ...m,
        text: view.text,
        thinking: view.thinking || undefined,
        isThinking: view.isThinking,
        activity: view.activity,
        metrics: view.metrics,
      }));
    };
    const schedule = (): void => {
      if (!finished && timer === null) timer = setTimeout(flush, STREAM_FLUSH_MS);
    };
    const flushNow = (): void => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      flush();
    };

    const record: ActiveRun = { conversationId: convId, messageId: assistantId, backend, controller, done, flush: flushNow };
    runRef.current = record;
    setIsRunning(true);
    setRunningConversationId(convId);

    void (async () => {
      let result: AskResult | undefined;
      let failure: unknown;
      let failed = false;
      try {
        const model = instrumentAdapter(
          adapter,
          createRunRequestListener((update) => {
            if (finished) return;
            run = update(run);
            schedule();
          }),
        );
        const extraTools = [
          ...(cfg.jsSandboxEnabled ? [createJsSandboxTool()] : []),
          ...buildCustomExtraTools(customToolsRef.current),
        ];
        const reader = pageReaderOf(cfg.webAccess);
        const webPlugin = webAccessPlugin(
          cfg.webAccess,
          webSearchKeysRef.current,
          // The harness runs tool calls in order, so one page is asked about at a time.
          (url) => askUrlApproval({ url, reader }, controller.signal, answerUrlApprovalRef, setUrlApproval),
          cfg.toolResultCharacters,
        );
        const budget = {
          inlineTokens: cfg.inlineTokens,
          contextTokens: cfg.contextTokens,
          reservedTokens: Math.min(cfg.reservedTokens, Math.max(512, cfg.contextTokens - 1024)),
          toolResultCharacters: cfg.toolResultCharacters,
        };
        const messages: ChatMessage[] = [...history.history, { role: "user", text: plan.prompt }];
        const system = cfg.customSystemPrompt.trim() || undefined;
        // A recipe question: code makes its first tool calls. Only when they apply to a file this
        // question sends as a card (or a table): any extra plugin turns the file tools on for every
        // file, so an inline-only chat gets none, but for totals on a table (which pays for it with
        // the declarations: see src/state/recipes.ts). Planned with the budget the harness resolves,
        // model limits included. Each call is priced at what it will take: a read from the real
        // lines it reads; a search, an overview or totals from their results, got here by running
        // them with the harness's own file tools (the harness runs them again in turn 1; a large
        // table's totals are not run here, see recipeProbeCalls, and are priced at most). Sized to
        // the room the request leaves next to everything else this call sends (the conversation, the
        // system prompt, the extra tools, web access), so the harness never masks the first step
        // before the model reads it; a first step that does not fit is not made, and the question
        // runs as a plain one. The tool list is counted as the adapter writes it, as the harness
        // counts it (`capabilities.toolListText`: the WebLLM adapter's answer request lists no tools,
        // only its note against tool calls), a tool round as the adapter writes it
        // (`capabilities.toolCallText`, `toolResultText`), and web access by the rules and tools its
        // plugin gives. At the token scale the harness starts from.
        // Web access makes no search of its own in turn 1 next to the first step. The scripted demo
        // answers from its script and gets no pin.
        let pinned: ReturnType<typeof recipeRun> = null;
        if (plan.pin && backend !== "demo" && !cfg.bypassHarness) {
          // The question's files as the harness will load them: each one as the store holds it, profiled
          // again when an older version stored it (withTableProfiles, as the harness does when it loads
          // a file), so its card and whether it has a table are what the request holds. A file another
          // tab attached to the chat is counted too, and a file deleted since is left out, as the
          // harness leaves it out. Those the request holds inline keep their text, so the room counts
          // them as they are sent. A read that fails falls back to this tab's details of the file, an
          // inline one counted by a high estimate from its size. (The store keeps the files it read
          // last: the harness's own read of them comes from there.)
          const loaded = (
            await Promise.all(
              [...new Set(documentIds)].map((id) =>
                store.get(id).then(
                  (doc): StoredDocument | DocumentMeta | null => (doc ? withTableProfiles(doc) : null),
                  () => documentsRef.current.find((d) => d.id === id) ?? null,
                ),
              ),
            )
          ).flatMap((file) => file ?? []);
          const pinDocuments = loaded.map((file) => ("meta" in file ? file.meta : file));
          const pinBudget = resolveBudget(budget, {
            contextTokens: model.capabilities.contextTokens,
            maxRequestBytes: model.capabilities.maxRequestBytes,
          });
          const inlineIds = new Set(planDocuments(pinDocuments, pinBudget).inline.map((meta) => meta.id));
          const pinFiles = loaded.map((file) => ("meta" in file && !inlineIds.has(file.meta.id) ? file.meta : file));
          // The lines the recipe reads, and the results of its other calls. Without them (the file
          // just deleted, storage failing), a call is priced by a high estimate from the file's size,
          // which cuts more of the first step than needed.
          const lines = (
            await Promise.all(
              recipeLineRanges(plan.pin, pinDocuments).map((range) =>
                store.readLines(range.documentId, range.from, range.to).then(
                  (text): RecipeLines => ({ documentId: range.documentId, from: range.from, text }),
                  () => null,
                ),
              ),
            )
          ).flatMap((read) => read ?? []);
          // A call that failed here is priced by the estimate too: it may not fail in turn 1.
          const probes = recipeProbeCalls(plan.pin, pinDocuments);
          const results: RecipeResult[] = [];
          if (probes.length > 0) {
            const tools = createDocumentTools({ store, documentIds: pinDocuments.map((d) => d.id), budget: pinBudget });
            for (const call of probes) {
              const result = await tools.execute(call.name, call.args, {}, controller.signal).catch(() => null);
              if (result && typeof result.error !== "string") results.push({ call, result });
            }
          }
          // Web access's rules and tools, as its plugin gives them to the question (started here
          // without its search and without a model call).
          const webParts = webPlugin
            ? await pluginParts([webPlugin], {
                model,
                contextTokens: pinBudget.contextTokens,
                userText: plan.prompt,
                signal: controller.signal,
              })
            : undefined;
          const { toolListText, toolCallText, toolResultText } = model.capabilities;
          // The scale the harness starts from: the model's learned one, else its adapter's. (The harness
          // keeps a given scale within bounds that a learned one never leaves.)
          const tokenScale = learnedScale ?? model.capabilities.tokenScale;
          pinned = recipeRun({
            pin: plan.pin,
            documents: pinFiles,
            budget: pinBudget,
            maxTurns: cfg.maxTurns,
            callsPerTurn: cfg.callsPerTurn,
            lines,
            results,
            request: {
              messages,
              ...(system ? { system } : {}),
              extraTools,
              wholeReads: cfg.wholeDocumentAnalysis !== false && typeof model.generateText === "function",
              ...(tokenScale !== undefined ? { tokenScale } : {}),
              ...(toolListText ? { toolListText } : {}),
              ...(toolCallText ? { toolCallText } : {}),
              ...(toolResultText ? { toolResultText } : {}),
              ...(webParts ? { plugins: webParts } : {}),
            },
          });
        }
        // No search of ours before the model's first turn when the chat has files: the question is
        // most likely about them, and the decision sees only the message. The model can still search.
        const web = webPlugin && (pinned || documentIds.length > 0) ? withoutFirstSearch(webPlugin) : webPlugin;
        const plugins = [...(web ? [web] : []), ...(pinned ? [pinned.plugin] : [])];
        result = await askWithHarness({
          store,
          model,
          documentIds,
          messages,
          system,
          budget,
          maxTurns: pinned ? pinned.maxTurns : cfg.maxTurns,
          keepFullRounds: cfg.keepFullRounds,
          wholeDocumentAnalysis: cfg.wholeDocumentAnalysis,
          limits: { callsPerTurn: cfg.callsPerTurn },
          extraTools: extraTools.length > 0 ? extraTools : undefined,
          ...(plugins.length > 0 ? { plugins } : {}),
          bypassHarness: cfg.bypassHarness,
          // Skills off: the setting, a pinned question, the demo or a bypassed harness (skillsRun).
          ...(skillsRun(cfg, backend, plan.pin !== undefined) ? {} : { skills: false }),
          ...(learnedScale !== undefined ? { tokenScale: learnedScale } : {}),
          signal: controller.signal,
          onEvent: (ev) => {
            if (finished) return;
            try {
              run = runOnEvent(run, ev);
            } catch {
              // Keep the previous state: a reducer bug must not break the model call.
            }
            if (ev.type !== "text_delta" && ev.type !== "thinking_delta") recordVisualizerEvent(ev);
            schedule();
          },
        });
      } catch (err) {
        failure = err;
        failed = true;
      }
      finished = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      try {
        const endedAt = Date.now();
        const final = runFinish(run, {
          ...(result ? { result } : {}),
          ...(failed ? { error: failure } : {}),
          aborted: controller.signal.aborted,
          now: endedAt,
        });
        patchConversation(convId, (c) => ({
          ...c,
          updatedAt: endedAt,
          messages: c.messages.map((m) => (m.id === assistantId ? { ...m, thinking: undefined, ...final } : m)),
        }));
        if (result) {
          setLastResult(withoutEvents(result));
          setCoverage(result.coverage);
          // The demo's replies report made-up counts of their requests: nothing to keep from them.
          if (backend !== "demo" && Number.isFinite(result.tokenScale) && result.tokenScale > 0) {
            tokenScalesRef.current.set(scaleKey, result.tokenScale);
          }
        }
        if (backend === "webgpu" && final.errorCode === "gpu-lost") releaseLostEngine(adapter, final.error);
        // The reply needed code a newer deploy removed: the whole page is out of date (banner).
        if (final.errorCode === "app-updated") markAppUpdated();
        if (
          endpointKey !== null &&
          final.errorCode === undefined &&
          openAiEndpointKey(openAiConfigRef.current) === endpointKey
        ) {
          setVerifiedEndpoint(endpointKey);
        }
      } finally {
        if (runRef.current === record) runRef.current = null;
        setActiveCalls([]);
        setIsRunning(runRef.current !== null);
        setRunningConversationId(runRef.current ? runRef.current.conversationId : null);
        settle();
      }
    })();

    return "sent";
  };

  /**
   * Send `text` as a new question in `conversationId` (null = a new chat). A recipe `pin` is stored on
   * the user message and makes the question's first step.
   */
  const sendPrompt = (text: string, conversationId: string | null, pin?: RecipePin): "sent" | "needs-model" => {
    const conv =
      conversationId === null ? null : (conversationsRef.current.find((c) => c.id === conversationId) ?? null);
    const userMessage: ChatUiMessage = {
      id: createMessageId("u"),
      role: "user",
      text,
      createdAt: Date.now(),
      ...(pin ? { pin } : {}),
    };
    const prior = conv ? conv.messages : [];
    return startRun({
      conversationId: conv ? conv.id : null,
      prompt: text,
      prior,
      keep: [...prior, userMessage],
      retitle: false,
      ...(pin ? { pin } : {}),
    });
  };

  /** The chat that holds message `messageId` (the active chat first). */
  const findConversationWithMessage = (messageId: string): Conversation | null => {
    const list = conversationsRef.current;
    const activeId = activeConversationIdRef.current;
    const active = activeId === null ? undefined : list.find((c) => c.id === activeId);
    if (active?.messages.some((m) => m.id === messageId)) return active;
    return list.find((c) => c.messages.some((m) => m.id === messageId)) ?? null;
  };

  /**
   * Send `promptOverride` (a chip's prompt), else the open chat's draft. `pin` makes code run a
   * recipe's first step (a recipe chip, or a question about exact lines: see src/state/recipes.ts);
   * it is kept on the user message, through the send-when-ready queue, Regenerate and Edit.
   */
  const handleSend = useStableCallback((promptOverride?: string, pin?: RecipePin): SendResult => {
    const override = typeof promptOverride === "string";
    const conversationId = currentConversationId();
    const key = draftKey(conversationId);
    const raw = typeof promptOverride === "string" ? promptOverride : (draftsRef.current[key] ?? "");
    const text = raw.trim();
    if (!text) return "empty";
    if (runRef.current) return "busy";
    const recipePin = sanitizeRecipePin(pin);
    const status = currentModelStatus();
    if (!isModelStatusReady(status)) {
      if (status === "loading") {
        enqueuePrompt(text, conversationId, loadingPresetIdRef.current, recipePin);
        if (!override) setDrafts((prev) => withDraft(prev, key, ""));
        return "queued";
      }
      bumpModelAttention();
      return "needs-model";
    }
    const result = sendPrompt(text, conversationId, recipePin);
    if (result === "sent" && !override) setDrafts((prev) => withDraft(prev, key, ""));
    return result;
  });

  const cancelQueuedSend = useStableCallback((): void => {
    restoreQueuedPrompt();
  });

  const handleStop = useStableCallback((): void => {
    runRef.current?.controller.abort();
  });

  /** Answer the question behind `assistantMessageId` again (that reply and everything after it are replaced). */
  const handleRegenerate = useStableCallback((assistantMessageId: string): SendResult => {
    if (runRef.current) return "busy";
    const conv = findConversationWithMessage(assistantMessageId);
    if (!conv) return "empty";
    const split = splitForRegenerate(conv.messages, assistantMessageId);
    if (!split) return "empty";
    if (!isModelStatusReady(currentModelStatus())) {
      bumpModelAttention();
      return "needs-model";
    }
    // A recipe answer runs its first step again.
    const pin = sanitizeRecipePin(split.userMessage.pin);
    return startRun({
      conversationId: conv.id,
      prompt: split.prompt,
      prior: split.prior,
      keep: split.keep,
      retitle: false,
      ...(pin ? { pin } : {}),
    });
  });

  /** Replace a question with `newText` and answer it (that message and everything after it are replaced). */
  const handleEditAndResend = useStableCallback((userMessageId: string, newText: string): SendResult => {
    if (runRef.current) return "busy";
    const conv = findConversationWithMessage(userMessageId);
    if (!conv) return "empty";
    const split = splitForEdit(conv.messages, userMessageId, newText, { createdAt: Date.now() });
    if (!split) return "empty";
    if (!isModelStatusReady(currentModelStatus())) {
      bumpModelAttention();
      return "needs-model";
    }
    // splitForEdit keeps the question's recipe pin only when its text is unchanged.
    const pin = sanitizeRecipePin(split.userMessage.pin);
    return startRun({
      conversationId: conv.id,
      prompt: split.prompt,
      prior: split.prior,
      keep: split.keep,
      retitle: split.prior.length === 0,
      ...(pin ? { pin } : {}),
    });
  });

  // -------------------------------------------------------------------------
  // WebLLM lifecycle
  // -------------------------------------------------------------------------
  /** Unload an adapter, tracked in `teardownRef` so the next load waits for it. Never rejects. */
  const releaseAdapter = (adapter: WebLlmAdapter): Promise<void> => {
    let released: Promise<void>;
    try {
      released = adapter.unload().catch(NOOP);
    } catch {
      released = Promise.resolve();
    }
    teardownRef.current = Promise.all([teardownRef.current, released]).then(NOOP);
    return released;
  };

  /** Write this tab's crash guard for the load in flight, with a fresh beat. */
  const beatLoadGuard = (): void => {
    const load = loadRef.current;
    if (!load || pageHiddenRef.current) return;
    const now = Date.now();
    guardBeatAtRef.current = now;
    writeLoadGuard({ tabId: startup.tabId, presetId: load.presetId, startedAt: load.startedAt, beatAt: now });
  };

  const stopGuardHeartbeat = (): void => {
    if (guardTimerRef.current === null) return;
    clearInterval(guardTimerRef.current);
    guardTimerRef.current = null;
  };

  /** A load started (`loadRef` is set): write the crash guard now and keep its beat fresh until it ends. */
  const startLoadGuard = (): void => {
    beatLoadGuard();
    if (guardTimerRef.current !== null) return;
    guardTimerRef.current = setInterval(() => {
      if (loadRef.current) beatLoadGuard();
      else stopGuardHeartbeat();
    }, LOAD_GUARD_BEAT_MS);
  };

  /** The load ended (ready, error, cancel, unload): stop the beat and remove this tab's own guard. */
  const endLoadGuard = (): void => {
    stopGuardHeartbeat();
    clearOwnLoadGuard(startup.tabId);
  };

  /**
   * Set or clear the in-browser model error together with the preset it is about (`failedPresetId`:
   * the load that failed, or the model whose GPU device was lost).
   */
  const setLoadError = (error: CodedError<LoadErrorCode> | null, presetId: string | null = null): void => {
    setWebLlmError(error);
    setFailedPresetId(error ? presetId : null);
  };

  /** What a failed load shows about the GPU (see `supportAfterLoadError`) updates the WebGPU facts. */
  const learnFromLoadError = (code: LoadErrorCode): void => {
    const next = supportAfterLoadError(webGpuSupportRef.current, code);
    if (next === webGpuSupportRef.current) return;
    webGpuSupportRef.current = next;
    setWebGpuSupport(next);
  };

  /** Stop the load in flight for good (Cancel, or the loaded model chosen again). State is the caller's. */
  const abandonLoad = (inflight: LoadRecord): void => {
    loadTokenRef.current += 1;
    inflight.controller.abort();
    if (loadRef.current === inflight) loadRef.current = null;
    const pending = pendingAdapterRef.current;
    pendingAdapterRef.current = null;
    if (pending) void releaseAdapter(pending);
    endLoadGuard();
  };

  /**
   * The WebGPU device died under a reply on `adapter`: release the dead engine (tracked, so the next
   * load waits for it), forget the loaded model and report "device-lost" with that model as the
   * fallback ("Back to …" loads it again on request). Never reloads by itself. Nothing happens
   * when another engine has replaced `adapter` meanwhile.
   */
  const releaseLostEngine = (adapter: ModelAdapter, detail: string | undefined): void => {
    const engine = webLlmAdapterRef.current;
    if (!engine || engine !== adapter) return;
    const lostPresetId = loadedPresetIdRef.current;
    webLlmAdapterRef.current = null;
    setLoadedPresetId(null);
    void releaseAdapter(engine);
    // A load already in flight owns the model state; it will not touch the released engine.
    if (loadRef.current !== null) return;
    setWebLlmStatus("error");
    setLoadError({ code: "device-lost", ...(detail ? { detail } : {}) }, lostPresetId);
    setWebLlmProgress(null);
    setLoadProgress(null);
    setFallbackPresetId(lostPresetId);
  };

  /** Track a cache deletion under build ids (or "*"); resolves when it is done. Never rejects. */
  const trackCacheDeletion = (keys: readonly string[], work: Promise<unknown>): Promise<void> => {
    const done = work.then(NOOP, NOOP);
    const deletions = cacheDeletionsRef.current;
    for (const key of keys) {
      const before = deletions.get(key);
      const entry = before ? Promise.all([before, done]).then(NOOP) : done;
      deletions.set(key, entry);
      void entry.then(() => {
        if (deletions.get(key) === entry) deletions.delete(key);
      });
    }
    return done;
  };

  /** Resolves once no deletion of build `loadId` (or of every model) is running. Never rejects. */
  const cacheDeletionSettled = (loadId: string): Promise<void> => {
    const deletions = cacheDeletionsRef.current;
    const running = [deletions.get(loadId), deletions.get("*")].filter((p): p is Promise<void> => p !== undefined);
    return running.length === 0 ? Promise.resolve() : Promise.all(running).then(NOOP);
  };

  const runLoad = async (args: {
    id: string;
    preset: WebLlmPreset;
    token: number;
    controller: AbortController;
    previousPresetId: string | null;
    startedAt: number;
    previous: LoadRecord | null;
  }): Promise<LoadResult> => {
    const { id, preset, token, controller } = args;
    const checkpoint = (): void => {
      if (loadTokenRef.current !== token || controller.signal.aborted) throw LOAD_CANCELLED;
    };
    // Every wait ends as soon as the load is cancelled, so the returned promise always settles.
    const wait = <T,>(promise: Promise<T>): Promise<T> => unlessAborted(promise, controller.signal);
    let adapter: WebLlmAdapter | null = null;
    let downloaded = false;
    /** The most WebLLM reported fetched in this load: 0 means no weights arrived. */
    let fetchedMB = 0;
    try {
      if (args.previous) await wait(args.previous.promise);
      checkpoint();
      // A reply generating on the in-browser model is stopped (and settles) before unloading it.
      await wait(stopActiveRun("webgpu"));
      checkpoint();
      const previousAdapter = webLlmAdapterRef.current;
      if (previousAdapter) {
        webLlmAdapterRef.current = null;
        setLoadedPresetId(null);
        await wait(releaseAdapter(previousAdapter));
        checkpoint();
      }
      // Engines of cancelled loads or an Unload may still be freeing GPU memory: never overlap them.
      await wait(teardownRef.current);
      checkpoint();
      const support = webGpuSupportRef.current ?? (await wait(ensureWebGpuSupport()));
      checkpoint();
      const loadId = resolveLoadableModelId(id, support);
      // Size and "cached" hints of the build that will actually load (the FP32 variant on GPUs
      // without shader-f16), now that the GPU is known. Only while no report has arrived.
      const hints = loadSizeHints(id, support, cacheProbeRef.current);
      setLoadProgress((prev) =>
        prev && prev.startedAt === args.startedAt && prev.phase === "checking" && prev.overall === 0 && !prev.downloadSeen
          ? { ...createLoadProgress({ startedAt: prev.startedAt, ...hints }), lastAt: prev.lastAt, elapsedMs: prev.elapsedMs }
          : prev,
      );
      // A deletion of this build still running must finish first, or it would remove the files
      // this load writes.
      await wait(cacheDeletionSettled(loadId));
      checkpoint();
      const cfg = configRef.current;
      adapter = createWebLlmAdapter({
        modelId: loadId,
        contextTokens: cfg.contextTokens,
        enableThinking: cfg.showThinking,
        initProgressCallback: (report) => {
          if (loadTokenRef.current !== token) return;
          const parsed = parseLoadReportText(report?.text);
          if (parsed.kind === "download") {
            downloaded = true;
            fetchedMB = Math.max(fetchedMB, parsed.mb ?? 0);
          }
          setWebLlmProgress(report);
          const at = Date.now();
          setLoadProgress((prev) => (prev ? advanceLoadProgress(prev, report, at) : prev));
          // Progress keeps the crash guard fresh too: a background tab's timers may run rarely.
          if (at - guardBeatAtRef.current >= LOAD_GUARD_BEAT_MS / 2) beatLoadGuard();
        },
      });
      pendingAdapterRef.current = adapter;
      await adapter.load(controller.signal);
      checkpoint();

      if (pendingAdapterRef.current === adapter) pendingAdapterRef.current = null;
      adapter.setEnableThinking(configRef.current.showThinking);
      webLlmAdapterRef.current = adapter;
      const endedAt = Date.now();
      setLoadedPresetId(id);
      setLoadingPresetId(null);
      setWebLlmStatus("ready");
      setWebLlmProgress(null);
      setLoadProgress((prev) => (prev ? completeLoadProgress(prev, endedAt) : prev));
      setFallbackPresetId(null);
      setLastLoadedPresetId(id);
      safeWriteStorage(LAST_LOADED_MODEL_STORAGE_KEY, id);
      endLoadGuard();
      setCrashedLoad(null);
      // The backend is not changed here: a user who switched to the demo meanwhile stays there.
      raiseToast("model-ready", { model: preset.shortName, seconds: elapsedSeconds(args.startedAt, endedAt) });
      if (downloaded) void requestPersistentStorage();
      void refreshCachedModels();
      void refreshStorageEstimate();
      return "ready";
    } catch (err) {
      const cancelled = loadTokenRef.current !== token || controller.signal.aborted;
      const stale = adapter && webLlmAdapterRef.current !== adapter ? adapter : null;
      if (stale && pendingAdapterRef.current === stale) pendingAdapterRef.current = null;
      if (cancelled) {
        // Whoever cancelled (Cancel, Unload, a newer load) already updated the state.
        if (stale) await releaseAdapter(stale);
        return "cancelled";
      }
      if (stale) void releaseAdapter(stale);
      const stillLoaded = webLlmAdapterRef.current !== null && loadedPresetIdRef.current !== null;
      // "Failed to fetch" before any weights arrived: the download server was never reached.
      const error = loadErrorAfterDownload(classifyLoadError(err), fetchedMB);
      // The model engine's code is gone after a newer deploy: the whole page is out of date (banner).
      if (error.code === "app-updated") markAppUpdated();
      setLoadingPresetId(null);
      setWebLlmStatus(stillLoaded ? "ready" : "error");
      setLoadError(error, id);
      learnFromLoadError(error.code);
      setWebLlmProgress(null);
      setLoadProgress(null);
      setFallbackPresetId(
        !stillLoaded && args.previousPresetId !== null && args.previousPresetId !== id ? args.previousPresetId : null,
      );
      endLoadGuard();
      raiseToast("load-failed", { model: preset.shortName, code: error.code });
      restoreQueuedPrompt();
      void refreshCachedModels();
      return "error";
    } finally {
      if (loadRef.current?.token === token) loadRef.current = null;
    }
  };

  /**
   * Load (or switch to) an in-browser model. Always settles: "ready", "cancelled" (Cancel, Unload
   * or a newer load) or "error" (`webLlmError` says why). The same preset already loading returns
   * that load; the loaded preset returns "ready" at once unless `reload` is set — also while a
   * switch to another preset is on its way (that switch is cancelled and the loaded model kept).
   */
  const handleLoadWebLlm = useStableCallback((presetId: string, options?: { reload?: boolean }): Promise<LoadResult> => {
    const preset = presetForLoad(presetId);
    if (!preset) return Promise.resolve<LoadResult>("error");
    const id = preset.id;
    const reload = options?.reload === true;
    const inflight = loadRef.current;
    if (inflight && inflight.presetId === id && !reload) return inflight.promise;
    if (!reload && loadedPresetIdRef.current === id && webLlmAdapterRef.current?.isLoaded()) {
      changeBackend("webgpu");
      if (inflight) {
        // The loaded model was chosen again before the switch released it: cancel the switch and
        // keep this model (no unload, no reload from the cache). A queued prompt now waits for it.
        abandonLoad(inflight);
        setLoadingPresetId(null);
        setWebLlmStatus("ready");
        setWebLlmProgress(null);
        setLoadProgress(null);
        setLoadError(null);
        setFallbackPresetId(null);
        retargetQueue(id);
      }
      return Promise.resolve<LoadResult>("ready");
    }
    if (inflight) inflight.controller.abort();
    const token = ++loadTokenRef.current;
    const previousPresetId = inflight ? inflight.previousPresetId : loadedPresetIdRef.current;
    const controller = new AbortController();
    const startedAt = Date.now();

    changeBackend("webgpu");
    setWebLlmStatus("loading");
    setLoadingPresetId(id);
    setLoadStartedAt(startedAt);
    setLoadError(null);
    setFallbackPresetId(null);
    setWebLlmProgress({ progress: 0, timeElapsed: 0, text: "" });
    // Hints from the build that will load; without a GPU check yet, runLoad adds them once it is known.
    setLoadProgress(createLoadProgress({ startedAt, ...loadSizeHints(id, webGpuSupportRef.current, cacheProbeRef.current) }));
    retargetQueue(id);

    const record: LoadRecord = {
      presetId: id,
      token,
      controller,
      previousPresetId,
      startedAt,
      promise: Promise.resolve<LoadResult>("cancelled"),
    };
    loadRef.current = record;
    startLoadGuard();
    record.promise = runLoad({ id, preset, token, controller, previousPresetId, startedAt, previous: inflight });
    return record.promise;
  });

  /** Cancel the load in progress (also before the worker exists). Partial downloads stay cached. */
  const handleCancelLoad = useStableCallback((): void => {
    const inflight = loadRef.current;
    if (!inflight) return;
    abandonLoad(inflight);
    const stillLoaded = webLlmAdapterRef.current !== null && loadedPresetIdRef.current !== null;
    setLoadingPresetId(null);
    setWebLlmStatus(stillLoaded ? "ready" : "idle");
    setWebLlmProgress(null);
    setLoadProgress(null);
    setLoadError(null);
    setFallbackPresetId(
      !stillLoaded && inflight.previousPresetId !== null && inflight.previousPresetId !== inflight.presetId
        ? inflight.previousPresetId
        : null,
    );
    raiseToast("load-cancelled");
    restoreQueuedPrompt();
    void refreshCachedModels();
  });

  /** Unload the in-browser model (cancels a load in progress; stops a reply generating on it first). */
  const handleUnloadWebLlm = useStableCallback(async (): Promise<void> => {
    const inflight = loadRef.current;
    const token = ++loadTokenRef.current;
    if (inflight) {
      inflight.controller.abort();
      loadRef.current = null;
      const pending = pendingAdapterRef.current;
      pendingAdapterRef.current = null;
      if (pending) void releaseAdapter(pending);
      endLoadGuard();
      restoreQueuedPrompt();
    }
    setLoadingPresetId(null);
    setWebLlmProgress(null);
    setLoadProgress(null);
    setFallbackPresetId(null);
    await stopActiveRun("webgpu");
    if (loadTokenRef.current !== token) return; // A new load started meanwhile; it unloads this model itself.
    const adapter = webLlmAdapterRef.current;
    webLlmAdapterRef.current = null;
    setLoadedPresetId(null);
    setWebLlmStatus("idle");
    setLoadError(null);
    if (adapter) await releaseAdapter(adapter);
  });

  /**
   * Delete one model's downloaded weights. Refused while that model is loading or loaded. A load of
   * the same build started while the deletion runs waits for it to finish.
   */
  const deleteCachedModel = useStableCallback(async (presetId: string): Promise<CacheDeleteResult> => {
    const blocker = cacheDeleteBlocker(presetId, [loadingPresetIdRef.current, loadedPresetIdRef.current]);
    if (blocker !== null) return { ok: false, reason: "in-use", presetId: blocker };
    const builds = presetBuildIds(presetId);
    // Registered before the first await, so a load starting from here on sees it.
    await trackCacheDeletion(
      builds,
      (async () => {
        for (const id of builds) {
          try {
            await deleteModelFromCache(id);
          } catch {
            // Not cached or Cache Storage unavailable.
          }
        }
      })(),
    );
    await refreshCachedModels();
    void refreshStorageEstimate();
    return { ok: true };
  });

  /** Delete every downloaded model. Refused while any model is loading or loaded (a load started meanwhile waits). */
  const deleteAllCachedModels = useStableCallback(async (): Promise<CacheDeleteResult> => {
    const inUse = loadingPresetIdRef.current ?? loadedPresetIdRef.current;
    if (inUse !== null) return { ok: false, reason: "in-use", presetId: inUse };
    await trackCacheDeletion(
      ["*"],
      (async () => {
        if (typeof caches !== "undefined") await Promise.all(WEBLLM_CACHE_NAMES.map((name) => caches.delete(name)));
      })(),
    );
    await refreshCachedModels();
    void refreshStorageEstimate();
    return { ok: true };
  });

  /** Queue the current input and start loading `presetId` in one step ("send when ready"). */
  const queueSendAndLoad = useStableCallback((presetId: string): SendResult => {
    const conversationId = currentConversationId();
    const key = draftKey(conversationId);
    const text = (draftsRef.current[key] ?? "").trim();
    if (!text) return "empty";
    if (runRef.current) return "busy";
    const preset = presetForLoad(presetId);
    if (!preset) {
      bumpModelAttention();
      return "needs-model";
    }
    if (
      loadRef.current === null &&
      loadedPresetIdRef.current === preset.id &&
      webLlmStatusRef.current === "ready" &&
      webLlmAdapterRef.current?.isLoaded()
    ) {
      changeBackend("webgpu");
      return handleSend();
    }
    enqueuePrompt(text, conversationId, preset.id);
    setDrafts((prev) => withDraft(prev, key, ""));
    void handleLoadWebLlm(preset.id);
    return "queued";
  });

  // -------------------------------------------------------------------------
  // OpenAI-compatible servers
  // -------------------------------------------------------------------------
  /** Edit the committed server config. Changing the URL or key clears the last test result. */
  const setOpenAiConfig = useStableCallback((action: SetStateAction<OpenAiUiConfig>): void => {
    const before = openAiEndpointKey(openAiConfigRef.current);
    const next = setOpenAiConfigState(action);
    const after = openAiEndpointKey(next);
    if (before !== after) {
      setOpenAiError(null);
      setOpenAiStatus(verifiedEndpointRef.current === after ? "ok" : "unknown");
    }
  });

  /**
   * Test a server config from a form and, when it answers with models, commit it (the key stays in
   * sessionStorage only), switch to the "openai" backend and mark it verified.
   */
  const connectOpenAi = useStableCallback(async (candidate: OpenAiUiConfig): Promise<ConnectOpenAiResult> => {
    const token = ++connectTokenRef.current;
    const invalid = validateOpenAiConnect(candidate);
    if (invalid) {
      setOpenAiStatus("error");
      setOpenAiError(invalid);
      return { ok: false, error: invalid };
    }
    setOpenAiStatus("testing");
    setOpenAiError(null);
    const result = await listOpenAiModels({
      baseUrl: normalizeBaseUrl(candidate.baseUrl),
      apiKey: candidate.apiKey.trim() || undefined,
    });
    const error = connectErrorFromList(result);
    const current = token === connectTokenRef.current;
    if (error || !result.ok) {
      const coded: CodedError<ConnectErrorCode> = error ?? { code: "bad-response" };
      if (current) {
        setOpenAiStatus("error");
        setOpenAiError(coded);
      }
      return { ok: false, error: coded };
    }
    if (current) {
      const committed = committedOpenAiConfig(candidate, result.models);
      setOpenAiConfigState(committed);
      setOpenAiModels(result.models);
      setVerifiedEndpoint(openAiEndpointKey(committed));
      setOpenAiStatus("ok");
      setOpenAiError(null);
      changeBackend("openai");
    }
    return { ok: true, models: result.models };
  });

  /** Test the committed server config (Nerd Mode). An empty model list counts as "no-models". */
  const testOpenAiConnection = useStableCallback(async (): Promise<OpenAiModelListResult> => {
    const config = openAiConfigRef.current;
    const key = openAiEndpointKey(config);
    const token = ++connectTokenRef.current;
    setOpenAiStatus("testing");
    setOpenAiError(null);
    const result = await listOpenAiModels({
      baseUrl: normalizeBaseUrl(config.baseUrl),
      apiKey: config.apiKey.trim() || undefined,
    });
    const error = connectErrorFromList(result);
    const outcome: OpenAiModelListResult =
      result.ok && result.models.length === 0 ? { ok: false, models: [], code: "no-models", error: "" } : result;
    if (token !== connectTokenRef.current) return outcome;
    if (error || !result.ok) {
      setOpenAiStatus("error");
      setOpenAiError(error ?? { code: "bad-response" });
      return outcome;
    }
    setOpenAiModels(result.models);
    if (openAiEndpointKey(openAiConfigRef.current) === key) {
      setVerifiedEndpoint(key);
      setOpenAiStatus("ok");
    }
    return outcome;
  });

  // -------------------------------------------------------------------------
  // Documents
  // -------------------------------------------------------------------------
  /** List the whole library again (after a file was added or deleted). */
  const refreshDocsFromStore = async (): Promise<void> => {
    const metas = await store.list();
    libraryListsRef.current += 1;
    setDocuments(metas);
  };

  /** Attach library files to a chat (null = the new-chat draft). A chat deleted meanwhile is skipped. */
  const attachToChat = (conversationId: string | null, ids: readonly string[]): void => {
    if (ids.length === 0) return;
    if (conversationId === null) {
      setDraftDocumentIds((prev) => withDocumentsAttached(prev, ids));
      return;
    }
    const libraryIdsNow = documentsRef.current.map((d) => d.id);
    patchConversation(conversationId, (c) => {
      const current = conversationDocumentIds(c, libraryIdsNow);
      const next = withDocumentsAttached(current, ids);
      return next === current && c.documentIds ? c : { ...c, documentIds: next };
    });
  };

  /**
   * Once the library has loaded at startup: the files the previous version left (it sent the whole
   * library with every question and saved no chats) go to the new-chat draft, so the first chat
   * still uses them, and a toast says so. `libraryCarryover` decides. Attaching them leaves its flag
   * unset, as drafts are not saved: a reload before the first message brings them back. The flag is
   * stored once nothing is left to carry, here or when the first chat appears (see `hasChats`).
   */
  const carryOverLibrary = (libraryIds: readonly string[]): void => {
    const demo = backendTabRef.current === "demo";
    const attach = libraryCarryover({
      ended: readStoredFlag(LIBRARY_CARRYOVER_STORAGE_KEY),
      libraryIds,
      sampleIds: SAMPLE_FILE_IDS,
      savedChats: startup.conversations.length + startup.evictedCount,
      chats: conversationsRef.current.length,
      demo,
    });
    // The demo's draft is for its sample files alone: decide again once the demo ends (see below).
    carryoverWaitsForDemoRef.current = attach === null && demo;
    if (attach === null) return;
    if (attach.length === 0) {
      storeFlag(LIBRARY_CARRYOVER_STORAGE_KEY);
      return;
    }
    attachToChat(null, attach);
    raiseToast("library-attached", { count: attach.length });
  };

  const addToLibrary = async (docs: readonly StoredDocument[]): Promise<void> => {
    if (docs.length === 0) return;
    setStoredDocsMap((prev) => {
      const next = { ...prev };
      for (const doc of docs) next[doc.meta.id] = doc;
      return next;
    });
    await refreshDocsFromStore();
  };

  /**
   * Ingest files into the library and attach them to the current chat (to the chat the draft became
   * when the draft is sent while they are read). Spreadsheet exports are converted to CSV or
   * Markdown first (`uploadIngestInput`). Reports the new ids and, for each file that could not be
   * added, its name and an `UploadErrorCode` (binary data is "unsupported", a password-protected or
   * damaged `.xls` "legacy-excel"). A failed file never stops the others.
   */
  const addFiles = useStableCallback(async (files: FileList | File[]): Promise<UploadReport> => {
    const picked = captureAttachTarget();
    const added: StoredDocument[] = [];
    const failed: UploadFailure[] = [];
    for (const file of Array.from(files)) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const input = await uploadIngestInput(file.name, file.type || undefined, bytes);
        if (typeof input === "string") {
          failed.push({ name: file.name, code: input });
          continue;
        }
        const doc = await ingestDocument(input);
        await store.put(doc);
        added.push(doc);
      } catch (err) {
        failed.push({ name: file.name, code: uploadErrorCode(err) });
      }
    }
    await addToLibrary(added);
    attachToChat(resolveAttachTarget(picked), added.map((d) => d.meta.id));
    return { added: added.map((d) => d.meta.id), failed };
  });

  /**
   * `addFiles` for callers that only need the new ids: rejects with an `UploadError` (its `failed`
   * says which files and why) when no file could be added.
   */
  const handleUploadFiles = useStableCallback(async (files: FileList | File[]): Promise<string[]> => {
    const report = await addFiles(files);
    if (report.added.length === 0 && report.failed.length > 0) throw new UploadError(report.failed);
    return report.added;
  });

  /** Add pasted text as a file of the current chat (or of the chat the draft became meanwhile). Returns its id. */
  const handlePasteDocument = useStableCallback(async (name: string, text: string): Promise<string> => {
    const picked = captureAttachTarget();
    const doc = await ingestDocument({ name, text });
    await store.put(doc);
    await addToLibrary([doc]);
    attachToChat(resolveAttachTarget(picked), [doc.meta.id]);
    return doc.meta.id;
  });

  /** Make sure the sample files are in the library (ingesting the missing ones). Returns their ids. */
  const ensureSamples = async (): Promise<string[]> => {
    const have = new Set(documentsRef.current.map((d) => d.id));
    const ids: string[] = [];
    const added: StoredDocument[] = [];
    for (const sample of buildSampleFiles()) {
      if (have.has(sample.id)) {
        ids.push(sample.id);
        continue;
      }
      const doc = await ingestDocument({ id: sample.id, name: sample.name, mimeType: sample.mimeType, text: sample.text });
      await store.put(doc);
      added.push(doc);
      ids.push(doc.meta.id);
    }
    await addToLibrary(added);
    return ids;
  };

  /** Load the sample files and attach them to the current chat. Returns their ids. */
  const handleLoadSamples = useStableCallback(async (): Promise<string[]> => {
    const picked = captureAttachTarget();
    const ids = await ensureSamples();
    attachToChat(resolveAttachTarget(picked), ids);
    return ids;
  });

  /** Delete a file from the library and from every chat. */
  const handleDeleteDocument = useStableCallback(async (id: string): Promise<void> => {
    setConversations((prev) => removeDocumentFromConversations(prev, id));
    setDraftDocumentIds((prev) => withDocumentDetached(prev, id));
    setStoredDocsMap((prev) => {
      if (!(id in prev)) return prev;
      const copy = { ...prev };
      delete copy[id];
      return copy;
    });
    await store.delete(id);
    await refreshDocsFromStore();
  });

  /** Delete every file (library and all chats). */
  const handleClearDocuments = useStableCallback(async (): Promise<void> => {
    setConversations((prev) => clearConversationDocuments(prev));
    setDraftDocumentIds([]);
    setStoredDocsMap({});
    libraryListsRef.current += 1;
    setDocuments([]);
    setCoverage({});
    await store.clear();
  });

  /** Attach a library file to the current chat (or the new-chat draft). */
  const attachDocument = useStableCallback((id: string): void => {
    if (!documentsRef.current.some((d) => d.id === id)) return;
    attachToChat(currentConversationId(), [id]);
  });

  /** Remove a file from the current chat (it stays in the library). */
  const detachDocument = useStableCallback((id: string): void => {
    const conversationId = currentConversationId();
    if (conversationId === null) {
      setDraftDocumentIds((prev) => withDocumentDetached(prev, id));
      return;
    }
    const libraryIdsNow = documentsRef.current.map((d) => d.id);
    patchConversation(conversationId, (c) => {
      const current = conversationDocumentIds(c, libraryIdsNow);
      const next = withDocumentDetached(current, id);
      return next === current && c.documentIds ? c : { ...c, documentIds: next };
    });
  });

  // -------------------------------------------------------------------------
  // Backends
  // -------------------------------------------------------------------------
  const setBackendTab = useStableCallback((tab: ModelBackendTab): void => {
    if (tab === "demo" || tab === "webgpu" || tab === "openai") changeBackend(tab);
  });

  /** Switch to the scripted demo and attach the sample files to the current chat (loading them if needed). */
  const switchToDemo = useStableCallback(async (): Promise<void> => {
    changeBackend("demo");
    const picked = captureAttachTarget();
    try {
      const ids = await ensureSamples();
      attachToChat(resolveAttachTarget(picked), ids);
    } catch {
      // The demo still works without files.
    }
  });

  const switchToOpenAi = useStableCallback((): void => {
    changeBackend("openai");
  });

  const switchToWebGpu = useStableCallback((): void => {
    changeBackend("webgpu");
  });

  // -------------------------------------------------------------------------
  // Conversations
  // -------------------------------------------------------------------------
  const clearRunVisualizer = (): void => {
    setEvents([]);
    setSteps([]);
    setActiveCalls([]);
    setSnapshots([]);
    setCoverage({});
    setLastResult(null);
  };

  /** Open the new-chat draft (its text and files are kept until it is sent). */
  const newConversation = useStableCallback((): void => {
    setActiveConversationId(null);
    if (!runRef.current) clearRunVisualizer();
  });

  const selectConversation = useStableCallback((id: string): void => {
    if (conversationsRef.current.some((c) => c.id === id)) setActiveConversationId(id);
  });

  const renameConversation = useStableCallback((id: string, title: string): void => {
    const clean = title.replace(/\s+/g, " ").trim().slice(0, 80);
    if (!clean) return;
    patchConversation(id, (c) => (c.title === clean && c.titleEdited ? c : { ...c, title: clean, titleEdited: true }));
  });

  const deleteConversation = useStableCallback((id: string): void => {
    if (runRef.current?.conversationId === id) runRef.current.controller.abort();
    setConversations((prev) => {
      const next = prev.filter((c) => c.id !== id);
      return next.length === prev.length ? prev : next;
    });
    conversationStore.remove(id);
    savedRef.current.delete(id);
    if (activeConversationIdRef.current === id) setActiveConversationId(null);
    setDrafts((prev) => withDraft(prev, id, ""));
    if (queueRef.current?.conversationId === id) setQueue(null);
  });

  const deleteAllConversations = useStableCallback((): void => {
    runRef.current?.controller.abort();
    setConversations([]);
    conversationStore.removeAll();
    savedRef.current.clear();
    setActiveConversationId(null);
    setDrafts((prev) => {
      const draft = prev[draftKey(null)];
      return draft ? { [draftKey(null)]: draft } : {};
    });
    if (queueRef.current && queueRef.current.conversationId !== null) setQueue(null);
    clearRunVisualizer();
  });

  const markdownFor = (conv: Conversation): string => {
    const { t: tr, fmt: format } = i18nRef.current;
    const labels: Partial<ConversationMarkdownLabels> = {
      you: tr("app.export.you"),
      assistant: tr("app.export.assistant"),
      reasoning: tr("app.export.reasoning"),
      tools: tr("app.export.tools"),
      untitled: tr("common.newChat"),
      exportedOn: tr("app.export.exportedOn"),
      error: tr("app.export.error"),
      errorCodes: chatErrorLabels((code) => tr(`errors.chat.${code}`)),
    };
    return conversationToMarkdown(conv, labels, { formatDate: (ts) => format.dateTime(ts) });
  };

  /** Markdown of a chat (default: the active one) with labels in the current language. */
  const exportConversationMarkdown = useStableCallback((id?: string): string => {
    const target = typeof id === "string" ? id : activeConversationIdRef.current;
    const conv = conversationsRef.current.find((c) => c.id === target);
    return conv ? markdownFor(conv) : "";
  });

  /** Download a chat (default: the active one) as a Markdown file. */
  const downloadConversation = useStableCallback((id?: string): void => {
    const target = typeof id === "string" ? id : activeConversationIdRef.current;
    const conv = conversationsRef.current.find((c) => c.id === target);
    if (!conv) return;
    const title = conv.title.trim() || i18nRef.current.t("common.newChat");
    downloadText(`${slugifyFilename(title)}.md`, markdownFor(conv));
  });

  /** Composer text of the current chat (each chat and the new-chat draft keep their own). */
  const setInputText = useStableCallback((action: SetStateAction<string>): void => {
    const key = draftKey(currentConversationId());
    setDrafts((prev) => {
      const current = prev[key] ?? "";
      const next = typeof action === "function" ? action(current) : action;
      return withDraft(prev, key, typeof next === "string" ? next : "");
    });
  });
  const inputText = drafts[draftKey(activeConversationId)] ?? "";

  const summariesRef = useRef<ConversationSummary[] | null>(null);
  const conversationSummaries = useMemo(() => {
    const next = nextConversationSummaries(summariesRef.current, conversations, runningConversationId);
    summariesRef.current = next;
    return next;
  }, [conversations, runningConversationId]);

  // -------------------------------------------------------------------------
  // Persistence
  // -------------------------------------------------------------------------
  /** Write the chats that changed since their last save (dirty set) and handle evictions. */
  const flushConversations = useStableCallback((): void => {
    if (saveDebounceRef.current !== null) {
      clearTimeout(saveDebounceRef.current);
      saveDebounceRef.current = null;
    }
    if (saveThrottleRef.current !== null) {
      clearTimeout(saveThrottleRef.current);
      saveThrottleRef.current = null;
    }
    const saved = savedRef.current;
    const dirty = dirtyConversations(conversationsRef.current, saved);
    if (dirty.length === 0) return;
    lastSaveAtRef.current = Date.now();
    const protectedIds = [activeConversationIdRef.current, runningConversationIdRef.current].filter(
      (id): id is string => typeof id === "string",
    );
    const result = conversationStore.saveMany(dirty, protectedIds);
    // A quota failure keeps the chats dirty (retried with the next change); "unavailable" storage does not retry.
    if (result.ok || result.reason === "unavailable") {
      for (const conv of dirty) saved.set(conv.id, conv);
    }
    if (result.evictedIds.length > 0) {
      const evicted = new Set(result.evictedIds);
      for (const id of evicted) saved.delete(id);
      setConversations((prev) => {
        const next = prev.filter((c) => !evicted.has(c.id));
        return next.length === prev.length ? prev : next;
      });
      if (activeConversationIdRef.current !== null && evicted.has(activeConversationIdRef.current)) {
        setActiveConversationId(null);
      }
      raiseToast("storage-trimmed", { count: evicted.size });
    }
    if (!result.ok && result.reason === "quota") {
      const now = Date.now();
      if (now - lastStorageFullToastAtRef.current >= STORAGE_FULL_TOAST_INTERVAL_MS) {
        lastStorageFullToastAtRef.current = now;
        raiseToast("storage-full");
      }
    }
  });

  /** A synced chat that another tab was streaming: treat it as interrupted if no update arrives. */
  const watchRemoteStream = (conv: Conversation): void => {
    const timers = staleTimersRef.current;
    const existing = timers.get(conv.id);
    if (existing !== undefined) clearTimeout(existing);
    timers.delete(conv.id);
    if (!hasStreamingReply(conv)) return;
    timers.set(
      conv.id,
      setTimeout(() => {
        timers.delete(conv.id);
        if (runningConversationIdRef.current === conv.id) return;
        const local = conversationsRef.current.find((c) => c.id === conv.id);
        if (!local || !hasStreamingReply(local)) return;
        const settled = conversationStore.load(conv.id);
        if (!settled) return;
        savedRef.current.set(settled.id, settled);
        setConversations((prev) => upsertConversation(prev, settled));
      }, REMOTE_STREAM_STALE_MS),
    );
  };

  const noteRemoteSync = (): void => {
    const now = Date.now();
    if (now - lastSyncToastAtRef.current < SYNC_TOAST_INTERVAL_MS) return;
    lastSyncToastAtRef.current = now;
    raiseToast("synced-from-other-tab");
  };

  /** Merge a change another tab made to the stored chats. */
  const handleStorageChange = useStableCallback((change: ConversationStorageChange): void => {
    const runningHere = runningConversationIdRef.current;
    if (change.type === "upsert") {
      if (change.id === runningHere) return;
      const remote = conversationStore.load(change.id, { keepStreaming: true });
      if (!remote) return;
      const local = conversationsRef.current.find((c) => c.id === change.id);
      if (preferLocalCopy(local, savedRef.current, remote)) return;
      savedRef.current.set(remote.id, remote);
      setConversations((prev) => upsertConversation(prev, remote));
      watchRemoteStream(remote);
      noteRemoteSync();
      return;
    }
    if (change.type === "remove") {
      if (change.id === runningHere) return;
      if (!conversationsRef.current.some((c) => c.id === change.id)) return;
      savedRef.current.delete(change.id);
      setConversations((prev) => prev.filter((c) => c.id !== change.id));
      if (activeConversationIdRef.current === change.id) setActiveConversationId(null);
      setDrafts((prev) => withDraft(prev, change.id, ""));
      noteRemoteSync();
      return;
    }
    const { add, remove } = remoteIndexChanges(
      conversationsRef.current,
      conversationStore.listIds(),
      savedRef.current,
      runningHere,
    );
    const loaded: Conversation[] = [];
    for (const id of add) {
      const conv = conversationStore.load(id, { keepStreaming: true });
      if (conv) loaded.push(conv);
    }
    if (loaded.length === 0 && remove.length === 0) return;
    const removed = new Set(remove);
    for (const id of removed) savedRef.current.delete(id);
    for (const conv of loaded) savedRef.current.set(conv.id, conv);
    setConversations((prev) => {
      let next = removed.size > 0 ? prev.filter((c) => !removed.has(c.id)) : prev;
      for (const conv of loaded) next = upsertConversation(next, conv);
      return next;
    });
    for (const conv of loaded) watchRemoteStream(conv);
    if (activeConversationIdRef.current !== null && removed.has(activeConversationIdRef.current)) {
      setActiveConversationId(null);
    }
    noteRemoteSync();
  });

  // -------------------------------------------------------------------------
  // Misc actions
  // -------------------------------------------------------------------------
  const handleJumpToCitation = useStableCallback(
    (target: { documentName: string; line: number; endLine?: number; documentId?: string }): void => {
      setJumpTarget({
        ...(target.documentId ? { documentId: target.documentId } : {}),
        documentName: target.documentName,
        line: target.line,
        endLine: target.endLine,
        nonce: Date.now(),
      });
      setVizTab("heatmap");
      setUiMode("nerd");
    },
  );

  const addCustomTool = useStableCallback((tool: Omit<CustomToolSpec, "id">): void => {
    const id = `ct-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setCustomTools((prev) => [...prev, { ...tool, id }]);
  });

  const toggleCustomTool = useStableCallback((id: string): void => {
    setCustomTools((prev) => prev.map((tool) => (tool.id === id ? { ...tool, enabled: !tool.enabled } : tool)));
  });

  const deleteCustomTool = useStableCallback((id: string): void => {
    setCustomTools((prev) => prev.filter((tool) => tool.id !== id));
  });

  const handleResetConfig = useStableCallback((): void => {
    setConfig(DEFAULT_HARNESS_UI_CONFIG);
  });

  /** Settings as JSON (the API key is never included). */
  const handleExportConfigJson = useStableCallback((): string =>
    JSON.stringify(
      {
        version: 1,
        config: configRef.current,
        customTools: customToolsRef.current,
        backendTab: backendTabRef.current,
        selectedWebLlmModel: loadingPresetIdRef.current ?? loadedPresetIdRef.current ?? lastLoadedPresetIdRef.current,
        openAiConfig: { ...openAiConfigRef.current, apiKey: "" },
      },
      null,
      2,
    ),
  );

  /**
   * Apply an exported settings file: known harness fields of the right type, and the valid custom
   * tools. On failure returns a code to translate (`app.config.<code>`) plus the raw detail.
   */
  const handleImportConfigJson = useStableCallback((rawJson: string): ConfigImportResult => {
    const parsed = parseConfigImport(typeof rawJson === "string" ? rawJson : "");
    if (!parsed.ok) return { ok: false, code: parsed.code, error: parsed.error };
    if (parsed.config !== undefined) setConfig((prev) => mergeConfig(prev, parsed.config));
    if (parsed.customTools !== null) setCustomTools(parsed.customTools);
    return { ok: true };
  });

  const openModelPicker = useStableCallback((tab?: ModelPickerTab): void => {
    setModelPicker(tab ?? backendTabRef.current);
  });
  const closeModelPicker = useCallback(() => setModelPicker(null), []);

  const setAutoLoadLastModel = useStableCallback((enabled: boolean): void => {
    setAutoLoadLastModelState(enabled === true);
  });

  const clearLastLoadCrashed = useCallback(() => setCrashedLoad(null), []);

  // -------------------------------------------------------------------------
  // Effects
  // -------------------------------------------------------------------------
  useEffect(() => {
    safeWriteStorage(UI_MODE_STORAGE_KEY, uiMode);
  }, [uiMode]);

  useEffect(() => {
    safeWriteStorage(CONFIG_STORAGE_KEY, config);
  }, [config]);

  useEffect(() => {
    safeWriteStorage(CUSTOM_TOOLS_STORAGE_KEY, customTools);
  }, [customTools]);

  useEffect(() => {
    safeWriteStorage(AUTO_LOAD_STORAGE_KEY, autoLoadLastModel);
  }, [autoLoadLastModel]);

  useEffect(() => {
    // The demo is session-only: the last real backend is what the next visit starts in.
    const persistable = persistableBackendTab(backendTab);
    if (persistable) safeWriteStorage(BACKEND_STORAGE_KEY, persistable);
  }, [backendTab]);

  useEffect(() => {
    const { apiKey, ...persistable } = openAiConfig;
    safeWriteStorage(OPENAI_CONFIG_STORAGE_KEY, persistable);
    safeWriteStorage(OPENAI_KEY_SESSION_KEY, apiKey, "session");
  }, [openAiConfig]);

  useEffect(() => {
    safeWriteStorage(WEB_KEYS_SESSION_KEY, webSearchKeys, "session");
  }, [webSearchKeys]);

  useEffect(() => {
    // A running reply keeps the setting it started with: the engine reads it on every turn and
    // while streaming, so a change now would switch reasoning on or off mid-reply. Each run applies
    // the current setting when it starts (resolveAdapter).
    if (runRef.current) return;
    webLlmAdapterRef.current?.setEnableThinking(config.showThinking);
  }, [config.showThinking]);

  // Startup: a crashed load's guard is consumed (unless a tab replaced it since; another tab's
  // fresh guard is never touched), chats dropped by the storage migration.
  useEffect(() => {
    if (startup.loadCrashed && startup.loadGuardRaw !== null) consumeCrashedLoadGuard(startup.loadGuardRaw);
    if (startup.evictedCount > 0) raiseToast("storage-trimmed", { count: startup.evictedCount });
    // Once per mount (raiseToast only uses stable setters).
  }, [startup]);

  // WebGPU probe and the document library (then the previous version's library: carryOverLibrary).
  useEffect(() => {
    let cancelled = false;
    void ensureWebGpuSupport();
    void (async () => {
      try {
        const listsBefore = libraryListsRef.current;
        const metas = await store.list();
        if (cancelled) return;
        const loadedMap: Record<string, StoredDocument> = {};
        for (const m of metas) {
          const full = await store.get(m.id);
          if (full) loadedMap[m.id] = full;
        }
        if (cancelled) return;
        // Adding or deleting a file lists the whole library again (Clear empties the list). A list
        // applied while this read ran is newer than this one and stays. It can lack a file of this
        // read: adding a file lists the old files too, so one can be deleted before this read lands.
        // This read then only adds the documents of files still listed (keeping any stored since),
        // and carries over only those.
        if (libraryListsRef.current === listsBefore) setDocuments(metas);
        const listed = new Set(documentsRef.current.map((d) => d.id));
        setStoredDocsMap((prev) => {
          const next = { ...prev };
          for (const [id, doc] of Object.entries(loadedMap)) {
            if (listed.has(id) && !Object.prototype.hasOwnProperty.call(next, id)) next[id] = doc;
          }
          return next;
        });
        carryOverLibrary(metas.map((m) => m.id).filter((id) => listed.has(id)));
      } catch {
        // IndexedDB unavailable: the library stays empty (a later start decides the carry-over).
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [store]);

  // Once a chat exists, the previous version's library has nothing left to carry over, so its flag is
  // stored and no later start attaches the library again, even after every chat is deleted. A chat
  // only comes from storage at startup, from a send (the new-chat draft becomes the first chat) or
  // from another tab.
  const hasChats = conversations.length > 0;
  useEffect(() => {
    if (hasChats && readStoredFlag(LIBRARY_CARRYOVER_STORAGE_KEY) === false) storeFlag(LIBRARY_CARRYOVER_STORAGE_KEY);
  }, [hasChats]);

  // The library loaded while the demo was on, so the carry-over waited: once the demo ends, decide
  // with the library as it is now. A chat asked in the demo was this browser's first chat and ended
  // the carry-over (above); otherwise the files go to the new-chat draft before the first real chat.
  useEffect(() => {
    if (backendTab === "demo" || !carryoverWaitsForDemoRef.current) return;
    carryoverWaitsForDemoRef.current = false;
    carryOverLibrary(documentsRef.current.map((d) => d.id));
  }, [backendTab]);

  // Cache probe: right away when a model may auto-load, otherwise when the browser is idle.
  useEffect(() => {
    const eager =
      startup.autoLoad &&
      startup.lastLoadedPresetId !== null &&
      !startup.loadCrashed &&
      !startup.otherTabLoading &&
      startup.backendTab === "webgpu";
    if (eager) {
      if (!startupProbeRef.current) {
        startupProbeRef.current = true;
        void refreshCachedModels();
      }
      return undefined;
    }
    return scheduleIdle(() => void refreshCachedModels());
  }, [refreshCachedModels, startup]);

  useEffect(() => scheduleIdle(() => void refreshStorageEstimate()), [refreshStorageEstimate]);

  // Auto-load the last model once, when it is fully cached, the last load did not crash and no other
  // tab was loading a model at startup.
  useEffect(() => {
    if (autoLoadCheckedRef.current || !cacheProbeDone || webGpuSupport === null) return;
    autoLoadCheckedRef.current = true;
    const candidate = autoLoadCandidate({
      enabled: autoLoadRef.current,
      crashed: startup.loadCrashed,
      otherTabLoading: startup.otherTabLoading,
      lastLoadedPresetId: lastLoadedPresetIdRef.current,
      backendTab: backendTabRef.current,
      support: webGpuSupport,
      cachedModels,
      busy: loadRef.current !== null || loadedPresetIdRef.current !== null,
    });
    if (candidate) void handleLoadWebLlm(candidate);
  }, [cacheProbeDone, webGpuSupport, cachedModels, startup, handleLoadWebLlm]);

  // A model load in another tab: read the crash guard again whenever another tab writes it, and every
  // beat while such a load is seen (a tab that crashed stops beating, so its guard goes stale).
  const refreshOtherTabLoading = useStableCallback((): void => {
    const seen = otherTabLoadOf(readRawStorage(LOAD_GUARD_STORAGE_KEY), startup.tabId, Date.now());
    setOtherTabLoading((prev) => sameOtherTabLoad(prev, seen));
  });
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onStorage = (event: StorageEvent): void => {
      if (event.key === null || event.key === LOAD_GUARD_STORAGE_KEY) refreshOtherTabLoading();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [refreshOtherTabLoading]);
  const otherTabLoadSeen = otherTabLoading !== null;
  useEffect(() => {
    if (!otherTabLoadSeen) return undefined;
    const timer = setInterval(refreshOtherTabLoading, LOAD_GUARD_BEAT_MS);
    return () => clearInterval(timer);
  }, [otherTabLoadSeen, refreshOtherTabLoading]);

  // Send the queued prompt exactly once when its model is ready.
  useEffect(() => {
    const queued = queueRef.current;
    if (!queueReadyToSend(queued, { modelReady, backendTab, running: isRunning || runRef.current !== null })) return;
    if (!queued) return;
    setQueue(null);
    if (queued.conversationId !== null && !conversationsRef.current.some((c) => c.id === queued.conversationId)) {
      returnTextToDraft(null, queued.text);
      return;
    }
    if (sendPrompt(queued.text, queued.conversationId, queued.pin) !== "sent") {
      returnTextToDraft(queued.conversationId, queued.text);
    }
  }, [queuedPrompt, modelReady, backendTab, isRunning]);

  // Save changed chats: debounced, or at most every 2 s while a reply streams.
  useEffect(() => {
    if (dirtyConversations(conversations, savedRef.current).length === 0) return;
    if (runningConversationId !== null) {
      if (saveThrottleRef.current === null) {
        const wait = Math.max(0, SAVE_STREAMING_INTERVAL_MS - (Date.now() - lastSaveAtRef.current));
        saveThrottleRef.current = setTimeout(() => {
          saveThrottleRef.current = null;
          flushConversations();
        }, wait);
      }
      return;
    }
    if (saveDebounceRef.current !== null) clearTimeout(saveDebounceRef.current);
    saveDebounceRef.current = setTimeout(() => {
      saveDebounceRef.current = null;
      flushConversations();
    }, SAVE_DEBOUNCE_MS);
  }, [conversations, runningConversationId, flushConversations]);

  // Flush on page hide / tab hidden; a page closed mid-load is not a crash. The streaming reply's
  // latest snapshot is written first: in a hidden tab its 40 ms timer runs 1 s or more apart.
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const saveNow = (): void => {
      runRef.current?.flush();
      flushConversations();
    };
    const onPageHide = (): void => {
      saveNow();
      // The page is closing or freezing (back/forward cache): its own guard goes, and no beat
      // writes it back until the page is shown again. Another tab's guard stays.
      pageHiddenRef.current = true;
      clearOwnLoadGuard(startup.tabId);
    };
    const onPageShow = (event: PageTransitionEvent): void => {
      pageHiddenRef.current = false;
      if (event.persisted && loadRef.current) beatLoadGuard();
    };
    const onVisibilityChange = (): void => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") saveNow();
    };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibilityChange);
      saveNow();
    };
  }, [flushConversations]);

  // Chats changed in other tabs.
  useEffect(() => subscribeToConversationStorage(handleStorageChange), [handleStorageChange]);

  useEffect(() => {
    saveActiveConversationId(activeConversationId);
  }, [activeConversationId]);

  // Unmount: stop the reply and timers. (A loaded model stays: the page owns the worker.) A load
  // still running loses its heartbeat, so its own guard goes too (a stale one would read as a crash).
  useEffect(() => {
    const timers = staleTimersRef.current;
    return () => {
      runRef.current?.controller.abort();
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      if (guardTimerRef.current !== null) {
        clearInterval(guardTimerRef.current);
        guardTimerRef.current = null;
        clearOwnLoadGuard(startup.tabId);
      }
    };
  }, []);

  return {
    store,

    // UI
    uiMode,
    setUiMode,
    vizTab,
    setVizTab,
    settingsOpen,
    setSettingsOpen,
    modelPicker,
    openModelPicker,
    closeModelPicker,
    sidebarOpen,
    setSidebarOpen,

    // Files
    documents,
    storedDocsMap,
    chatDocuments,
    chatDocumentIds,
    draftDocumentIds,
    attachDocument,
    detachDocument,
    addFiles,
    handleUploadFiles,
    handlePasteDocument,
    handleLoadSamples,
    handleDeleteDocument,
    handleClearDocuments,

    // Settings
    config,
    setConfig,
    customTools,
    addCustomTool,
    toggleCustomTool,
    deleteCustomTool,
    handleResetConfig,
    handleExportConfigJson,
    handleImportConfigJson,
    autoLoadLastModel,
    setAutoLoadLastModel,
    webSearchKeys,
    setWebSearchKey,
    urlApproval,
    answerUrlApproval,

    // Backends
    backendTab,
    setBackendTab,
    switchToDemo,
    switchToOpenAi,
    switchToWebGpu,

    // In-browser models
    webGpuSupport,
    recommendedPresetId,
    webLlmStatus,
    webLlmProgress,
    loadProgress,
    webLlmError,
    failedPresetId,
    loadingPresetId,
    loadedPresetId,
    pillPresetId,
    loadStartedAt,
    lastLoadedPresetId,
    fallbackPresetId,
    lastLoadCrashed,
    lastLoadCrashedPresetId,
    otherTabLoading,
    clearLastLoadCrashed,
    handleLoadWebLlm,
    handleCancelLoad,
    handleUnloadWebLlm,
    cachedModels,
    cacheProbeDone,
    refreshCachedModels,
    deleteCachedModel,
    deleteAllCachedModels,
    storageEstimate,
    refreshStorageEstimate,

    // Servers
    openAiConfig,
    setOpenAiConfig,
    openAiStatus,
    openAiModels,
    openAiError,
    testOpenAiConnection,
    connectOpenAi,

    // Readiness
    appAdapter,
    modelStatus,
    modelReady,
    modelShortLabel,
    modelSupportsThinking,
    activeModelLabel,
    modelAttention,

    // Harness plan
    resolvedBudget,
    livePlan,

    // Conversations
    conversations,
    conversationSummaries,
    activeConversationId,
    runningConversationId,
    selectConversation,
    newConversation,
    renameConversation,
    deleteConversation,
    deleteAllConversations,
    exportConversationMarkdown,
    downloadConversation,

    // Chat
    messages,
    inputText,
    setInputText,
    isRunning,
    handleSend,
    queuedPrompt,
    cancelQueuedSend,
    queueSendAndLoad,
    handleStop,
    handleClearChat: newConversation,
    handleRegenerate,
    handleEditAndResend,

    // Visualizer
    events,
    steps,
    activeCalls,
    snapshots,
    coverage,
    lastResult,
    jumpTarget,
    handleJumpToCitation,

    // Toasts
    toasts,
    dismissToast,
  };
}

/** Everything `useStudioState` returns. */
export type StudioState = ReturnType<typeof useStudioState>;
