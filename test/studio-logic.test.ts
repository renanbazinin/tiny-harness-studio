import { describe, expect, it } from "vitest";
import { OPENAI_PROVIDER_PRESETS, type OpenAiModelListResult } from "keyhole-harness/openai";
import { WEBLLM_PRESETS, type WebGpuSupport } from "keyhole-harness/webllm";
import type { AskResult, Budget, DocumentPlan, HarnessEvent } from "keyhole-harness";
import { MESSAGES } from "../src/i18n/messages";
import {
  ALL_CHAT_ERROR_CODES,
  autoLoadCandidate,
  BINARY_SNIFF_BYTES,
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
  LOAD_GUARD_STALE_MS,
  LOAD_GUARD_STORAGE_KEY,
  loadErrorAfterDownload,
  loadGuardVerdict,
  loadSizeHints,
  looksBinary,
  MAX_TOASTS,
  mergeConfig,
  mergedQueueEntry,
  mergeQueuedText,
  modelShortLabelFor,
  nextConversationSummaries,
  normalizeBaseUrl,
  openAiEndpointKey,
  openAiPresetRequiresKey,
  openAiSendable,
  otherTabLoadOf,
  ownsLoadGuard,
  parseConfigImport,
  parseLoadGuard,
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
  remoteIndexChanges,
  removeDocumentFromConversations,
  retargetQueueEntry,
  sameOtherTabLoad,
  sanitizeCustomTools,
  serializeLoadGuard,
  skillsRun,
  supportAfterLoadError,
  tokenScaleKey,
  toastTone,
  UploadError,
  uploadErrorCode,
  upsertConversation,
  validateOpenAiConnect,
  withDocumentDetached,
  withDocumentsAttached,
  withDraft,
  withoutEvents,
  type AutoLoadInput,
  type LibraryCarryoverInput,
  type ModelStatusInput,
} from "../src/hooks/studioLogic";
import {
  DEFAULT_HARNESS_UI_CONFIG,
  type ChatUiMessage,
  type Conversation,
  type ModelStatus,
  type OpenAiUiConfig,
  type StudioToast,
} from "../src/state/types";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function conv(id: string, updatedAt: number, over: Partial<Conversation> = {}): Conversation {
  return { id, title: `Chat ${id}`, createdAt: updatedAt - 10, updatedAt, messages: [], ...over };
}

function msg(id: string, over: Partial<ChatUiMessage> = {}): ChatUiMessage {
  return { id, role: "user", text: `text ${id}`, ...over };
}

function openAi(over: Partial<OpenAiUiConfig> = {}): OpenAiUiConfig {
  return { presetId: "ollama", baseUrl: "http://localhost:11434/v1", model: "qwen2.5:3b", apiKey: "", ...over };
}

function toast(id: string, code: StudioToast["code"], at = 0): StudioToast {
  return { id, code, tone: toastTone(code), at };
}

const EMPTY_PLAN: DocumentPlan = {
  inline: [],
  searchable: [],
  inlineTokens: 0,
  inlineBytes: 0,
  totalDocumentTokens: 0,
  inlineThreshold: 0,
  cards: {},
  decisions: [],
};

const BUDGET: Budget = {
  contextTokens: 4096,
  maxRequestBytes: 1_000_000,
  inlineTokens: 1200,
  reservedTokens: 512,
  mapChunkTokens: 1000,
  maxMapChunks: 8,
  toolResultCharacters: 2000,
};

function askResult(over: Partial<AskResult> = {}): AskResult {
  return {
    text: "answer",
    answered: true,
    bypassed: false,
    plan: EMPTY_PLAN,
    budget: BUDGET,
    turns: 1,
    finishReason: "stop",
    usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, thoughtTokens: 0, requests: 1 },
    evidence: [],
    citations: { checked: 0, supported: 0, unchecked: 0, unsupported: [], citations: [] },
    coverage: {},
    toolTurns: [],
    steps: [],
    budgetSnapshots: [],
    events: [],
    rawDocumentsTokens: 0,
    finalSentTokens: 900,
    savingsPercent: 0,
    tokenScale: 1,
    ...over,
  };
}

const F16_WITH_F32 = WEBLLM_PRESETS.find((p) => p.id === "Qwen3.5-0.8B-q4f16_1-MLC");
const F16_ONLY = WEBLLM_PRESETS.find((p) => p.id === "gemma3-1b-it-q4f16_1-MLC");
const GPU: WebGpuSupport = { supported: true, hasShaderF16: true };

// ---------------------------------------------------------------------------
// Backend & readiness
// ---------------------------------------------------------------------------

describe("backend persistence", () => {
  it("starts in the stored backend, except the session-only demo", () => {
    expect(readStoredBackendTab("openai")).toBe("openai");
    expect(readStoredBackendTab("webgpu")).toBe("webgpu");
    expect(readStoredBackendTab("demo")).toBe("webgpu");
    expect(readStoredBackendTab(null)).toBe("webgpu");
    expect(readStoredBackendTab(42)).toBe("webgpu");
  });

  it("never persists the demo", () => {
    expect(persistableBackendTab("demo")).toBeNull();
    expect(persistableBackendTab("webgpu")).toBe("webgpu");
    expect(persistableBackendTab("openai")).toBe("openai");
  });
});

describe("deriveModelStatus", () => {
  const base: ModelStatusInput = {
    backendTab: "webgpu",
    webLlmStatus: "idle",
    loadingPresetId: null,
    loadedPresetId: null,
    openAiVerified: false,
    openAiConfigured: false,
  };

  it("demo is always demo", () => {
    expect(deriveModelStatus({ ...base, backendTab: "demo", loadingPresetId: "x" })).toBe("demo");
  });

  it("openai: verified → ready, configured → unverified, else none", () => {
    expect(deriveModelStatus({ ...base, backendTab: "openai", openAiVerified: true })).toBe("ready");
    expect(deriveModelStatus({ ...base, backendTab: "openai", openAiConfigured: true })).toBe("unverified");
    expect(deriveModelStatus({ ...base, backendTab: "openai" })).toBe("none");
    // A loaded WebGPU model does not make the server ready.
    expect(deriveModelStatus({ ...base, backendTab: "openai", loadedPresetId: "m", webLlmStatus: "ready" })).toBe("none");
  });

  it("webgpu: loading wins (also mid-switch with a model still loaded)", () => {
    expect(deriveModelStatus({ ...base, loadingPresetId: "b", loadedPresetId: "a", webLlmStatus: "loading" })).toBe(
      "loading",
    );
  });

  it("webgpu: ready only with a loaded model and a ready status", () => {
    expect(deriveModelStatus({ ...base, loadedPresetId: "a", webLlmStatus: "ready" })).toBe("ready");
    expect(deriveModelStatus({ ...base, loadedPresetId: null, webLlmStatus: "ready" })).toBe("none");
    expect(deriveModelStatus({ ...base, webLlmStatus: "error" })).toBe("error");
    expect(deriveModelStatus(base)).toBe("none");
  });

  it("only ready, unverified and demo can send", () => {
    const all: ModelStatus[] = ["none", "loading", "ready", "unverified", "error", "demo"];
    expect(all.filter(isModelStatusReady)).toEqual(["ready", "unverified", "demo"]);
  });
});

// ---------------------------------------------------------------------------
// OpenAI-compatible servers
// ---------------------------------------------------------------------------

describe("OpenAI-compatible config", () => {
  it("normalizes the base URL", () => {
    expect(normalizeBaseUrl("  http://x/v1///  ")).toBe("http://x/v1");
    expect(normalizeBaseUrl("")).toBe("");
    expect(normalizeBaseUrl(undefined as unknown as string)).toBe("");
  });

  it("knows which presets need a key", () => {
    expect(openAiPresetRequiresKey("openrouter")).toBe(true);
    expect(openAiPresetRequiresKey("ollama")).toBe(false);
    expect(openAiPresetRequiresKey("custom")).toBe(false);
    expect(openAiPresetRequiresKey("nope")).toBe(false);
  });

  it("is configured with url + model (+ key when needed)", () => {
    expect(isOpenAiConfigured(openAi())).toBe(true);
    expect(isOpenAiConfigured(openAi({ baseUrl: " / " }))).toBe(false);
    expect(isOpenAiConfigured(openAi({ model: "   " }))).toBe(false);
    expect(isOpenAiConfigured(openAi({ presetId: "openrouter", apiKey: " " }))).toBe(false);
    expect(isOpenAiConfigured(openAi({ presetId: "openrouter", apiKey: "sk-test" }))).toBe(true);
  });

  it("validates before connecting: URL first, then the key", () => {
    expect(validateOpenAiConnect(openAi({ baseUrl: "", presetId: "openrouter" }))).toEqual({ code: "missing-url" });
    expect(validateOpenAiConnect(openAi({ presetId: "openrouter" }))).toEqual({ code: "missing-key" });
    // A missing model is fine: connect picks the first listed one.
    expect(validateOpenAiConnect(openAi({ model: "" }))).toBeNull();
  });

  it("maps model-list results to coded errors", () => {
    const failed: OpenAiModelListResult = { ok: false, models: [], code: "http", error: "HTTP 500 boom", status: 500 };
    expect(connectErrorFromList(failed)).toEqual({ code: "http", detail: "HTTP 500 boom", params: { status: "500" } });
    expect(connectErrorFromList({ ok: false, models: [], code: "unreachable", error: "" })).toEqual({ code: "unreachable" });
    expect(connectErrorFromList({ ok: true, models: [] })).toEqual({ code: "no-models" });
    expect(connectErrorFromList({ ok: true, models: ["a"] })).toBeNull();
  });

  it("identifies an endpoint by normalized URL and trimmed key", () => {
    expect(openAiEndpointKey({ baseUrl: "http://x/v1/", apiKey: " k " })).toBe(
      openAiEndpointKey({ baseUrl: " http://x/v1", apiKey: "k" }),
    );
    expect(openAiEndpointKey({ baseUrl: "http://x/v1", apiKey: "a" })).not.toBe(
      openAiEndpointKey({ baseUrl: "http://x/v1", apiKey: "b" }),
    );
  });

  it("keeps a learned token scale apart by backend, server, model and chat", () => {
    const key = tokenScaleKey("openai", "http://x/v1", "m", "c-1");
    expect(tokenScaleKey("openai", "http://x/v1", "m", "c-1")).toBe(key);
    const others = [
      tokenScaleKey("webgpu", "http://x/v1", "m", "c-1"),
      tokenScaleKey("openai", "http://y/v1", "m", "c-1"),
      tokenScaleKey("openai", null, "m", "c-1"),
      tokenScaleKey("openai", "http://x/v1", "n", "c-1"),
      tokenScaleKey("openai", "http://x/v1", "m", "c-2"),
      // No two ways of splitting the same text meet.
      tokenScaleKey("openai", "http://x/v1\nm", "c-1", ""),
    ];
    expect(new Set([key, ...others]).size).toBe(others.length + 1);
  });

  it("commits trimmed fields and defaults the model to the first listed", () => {
    expect(committedOpenAiConfig(openAi({ baseUrl: " http://h/v1 ", model: "  ", apiKey: " k " }), ["m1", "m2"])).toEqual({
      presetId: "ollama",
      baseUrl: "http://h/v1",
      model: "m1",
      apiKey: "k",
    });
    expect(committedOpenAiConfig(openAi({ model: "mine" }), ["m1"]).model).toBe("mine");
    expect(committedOpenAiConfig(openAi({ model: "" }), []).model).toBe("");
  });

  it("is verified only for the endpoint that answered, with a model set", () => {
    const config = openAi();
    const key = openAiEndpointKey(config);
    expect(isOpenAiVerified(config, key)).toBe(true);
    expect(isOpenAiVerified(config, null)).toBe(false);
    expect(isOpenAiVerified(openAi({ baseUrl: "http://other/v1" }), key)).toBe(false);
    expect(isOpenAiVerified(openAi({ model: "" }), key)).toBe(false);
  });

  it("can send when verified or configured", () => {
    const keyed = openAi({ presetId: "openrouter", apiKey: "" });
    expect(openAiSendable(keyed, null)).toBe(false);
    expect(openAiSendable(keyed, openAiEndpointKey(keyed))).toBe(true);
    expect(openAiSendable(openAi(), null)).toBe(true);
  });

  it("reads the stored config with the session-only key", () => {
    const first = OPENAI_PROVIDER_PRESETS[0];
    expect(readStoredOpenAiConfig(null, null)).toEqual({
      presetId: first?.id,
      baseUrl: first?.baseUrl,
      model: first?.defaultModel,
      apiKey: "",
    });
    expect(
      readStoredOpenAiConfig({ presetId: "custom", baseUrl: "http://h/v1", model: "m", apiKey: "stored-key" }, "session"),
    ).toEqual({ presetId: "custom", baseUrl: "http://h/v1", model: "m", apiKey: "session" });
    const garbage = readStoredOpenAiConfig({ presetId: "evil", baseUrl: 5, model: ["x"] }, 7);
    expect(garbage.presetId).toBe(first?.id);
    expect(garbage.baseUrl).toBe(first?.baseUrl);
    expect(garbage.model).toBe(first?.defaultModel);
    expect(garbage.apiKey).toBe("");
    expect(readStoredOpenAiConfig([1, 2], undefined).presetId).toBe(first?.id);
  });
});

// ---------------------------------------------------------------------------
// Stored settings
// ---------------------------------------------------------------------------

describe("stored settings", () => {
  it("merges only known fields of the right type", () => {
    const base = { ...DEFAULT_HARNESS_UI_CONFIG };
    const merged = mergeConfig(base, {
      inlineTokens: 9000,
      showThinking: false,
      customSystemPrompt: "Be brief.",
      maxTurns: "12",
      keepFullRounds: Number.NaN,
      callsPerTurn: Number.POSITIVE_INFINITY,
      evil: true,
    });
    expect(merged).not.toBe(base);
    expect(merged.inlineTokens).toBe(9000);
    expect(merged.showThinking).toBe(false);
    expect(merged.customSystemPrompt).toBe("Be brief.");
    expect(merged.maxTurns).toBe(DEFAULT_HARNESS_UI_CONFIG.maxTurns);
    expect(merged.keepFullRounds).toBe(DEFAULT_HARNESS_UI_CONFIG.keepFullRounds);
    expect(merged.callsPerTurn).toBe(DEFAULT_HARNESS_UI_CONFIG.callsPerTurn);
    expect("evil" in merged).toBe(false);
    expect(base).toEqual(DEFAULT_HARNESS_UI_CONFIG);
  });

  it("returns the base itself when nothing changes", () => {
    const base = { ...DEFAULT_HARNESS_UI_CONFIG };
    expect(mergeConfig(base, { ...base })).toBe(base);
    expect(mergeConfig(base, null)).toBe(base);
    expect(mergeConfig(base, [1, 2])).toBe(base);
    expect(mergeConfig(base, "x")).toBe(base);
  });

  it("starts from the defaults", () => {
    expect(readStoredConfig(undefined)).toEqual(DEFAULT_HARNESS_UI_CONFIG);
    expect(readStoredConfig({ contextTokens: 16384 }).contextTokens).toBe(16384);
    expect(readStoredConfig(undefined)).not.toBe(DEFAULT_HARNESS_UI_CONFIG);
  });

  it("keeps the Skills setting: on by default and for settings saved without it, off when saved or imported off", () => {
    expect(DEFAULT_HARNESS_UI_CONFIG.skills).toBe(true);
    // Settings the app saved before the setting existed.
    const { skills: _skills, ...saved } = DEFAULT_HARNESS_UI_CONFIG;
    expect(readStoredConfig({ ...saved, maxTurns: 6 })).toEqual({ ...DEFAULT_HARNESS_UI_CONFIG, maxTurns: 6 });
    expect(readStoredConfig({ skills: false }).skills).toBe(false);
    expect(readStoredConfig({ skills: "off" }).skills).toBe(true);
    // An exported settings file, imported again.
    const imported = parseConfigImport(JSON.stringify({ version: 1, config: { ...DEFAULT_HARNESS_UI_CONFIG, skills: false } }));
    expect(imported.ok && mergeConfig(DEFAULT_HARNESS_UI_CONFIG, imported.config).skills).toBe(false);
  });

  it("lets the harness use its skills only with the setting on, no pin, a real model and the harness on", () => {
    const on = { skills: true, bypassHarness: false };
    expect(skillsRun(on, "webgpu", false)).toBe(true);
    expect(skillsRun(on, "openai", false)).toBe(true);
    expect(skillsRun({ ...on, skills: false }, "webgpu", false)).toBe(false);
    expect(skillsRun(on, "webgpu", true)).toBe(false);
    expect(skillsRun(on, "demo", false)).toBe(false);
    expect(skillsRun({ ...on, bypassHarness: true }, "openai", false)).toBe(false);
  });

  it("keeps only well-formed custom tools", () => {
    const good = { id: "t1", name: "double", description: "d", argName: "n", argDescription: "a", code: "return 2", enabled: true };
    expect(sanitizeCustomTools([good])).toEqual([good]);
    expect(
      sanitizeCustomTools([
        good,
        null,
        "tool",
        [good],
        { ...good, id: "" },
        { ...good, id: 7 },
        { ...good, id: "t2", name: 5 },
        { ...good, id: "t3", code: undefined },
        { ...good, id: "t1", name: "duplicate" },
        { id: "t4", name: "bare", code: "x", enabled: "yes" },
      ]),
    ).toEqual([good, { id: "t4", name: "bare", description: "", argName: "", argDescription: "", code: "x", enabled: false }]);
    expect(sanitizeCustomTools({ 0: good })).toEqual([]);
    expect(sanitizeCustomTools(undefined)).toEqual([]);
  });

  it("parses a settings file into codes, never throwing", () => {
    const bad = parseConfigImport("{oops");
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.code).toBe("invalid-json");
    expect(!bad.ok && bad.error.length > 0).toBe(true);
    expect(parseConfigImport("[1]")).toEqual({ ok: false, code: "not-object", error: "Expected a JSON object." });
    expect(parseConfigImport("null")).toMatchObject({ ok: false, code: "not-object" });
    expect(parseConfigImport('{"config":{"inlineTokens":3000}}')).toEqual({
      ok: true,
      config: { inlineTokens: 3000 },
      customTools: null,
    });
    const withTools = parseConfigImport(JSON.stringify({ customTools: [{ id: "a", name: "n", code: "c" }, 5] }));
    expect(withTools.ok && withTools.customTools).toEqual([
      { id: "a", name: "n", description: "", argName: "", argDescription: "", code: "c", enabled: false },
    ]);
  });

  it("reads a stored preset id only when it is still a preset", () => {
    expect(readStoredPresetId("gemma3-1b-it-q4f16_1-MLC")).toBe("gemma3-1b-it-q4f16_1-MLC");
    expect(readStoredPresetId("retired-model")).toBeNull();
    expect(readStoredPresetId(null)).toBeNull();
    expect(readStoredPresetId(3)).toBeNull();
  });

  it("finds the preset to load: exact id, trimmed, or the preset of an FP32 build", () => {
    expect(presetForLoad("  gemma3-1b-it-q4f16_1-MLC ")?.id).toBe("gemma3-1b-it-q4f16_1-MLC");
    // A retired model's FP32 build: its preset, which still loads it.
    expect(presetForLoad("Qwen3.5-0.8B-q4f32_1-MLC")?.id).toBe("Qwen3.5-0.8B-q4f16_1-MLC");
    expect(presetForLoad("gemma-2-2b-it-q4f32_1-MLC")?.id).toBe("gemma-2-2b-it-q4f16_1-MLC");
    expect(presetForLoad("")).toBeUndefined();
    expect(presetForLoad("nope")).toBeUndefined();
    expect(presetForLoad(42)).toBeUndefined();
  });

  it("rounds elapsed seconds to one decimal and never goes negative", () => {
    expect(elapsedSeconds(1000, 3456)).toBe(2.5);
    expect(elapsedSeconds(1000, 1000)).toBe(0);
    expect(elapsedSeconds(5000, 1000)).toBe(0);
    expect(elapsedSeconds(Number.NaN, 1000)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

describe("toasts", () => {
  it("has a tone per code", () => {
    expect(toastTone("model-ready")).toBe("success");
    expect(toastTone("storage-trimmed")).toBe("warn");
    expect(toastTone("storage-full")).toBe("error");
    expect(toastTone("load-failed")).toBe("error");
    expect(toastTone("synced-from-other-tab")).toBe("info");
    expect(toastTone("library-attached")).toBe("info");
  });

  it("keeps at most four, newest last, without duplicate codes", () => {
    expect(MAX_TOASTS).toBe(4);
    const list = [toast("1", "model-ready"), toast("2", "storage-trimmed"), toast("3", "load-failed"), toast("4", "storage-full")];
    const frozen = Object.freeze([...list]);
    const next = pushToast(frozen, toast("5", "synced-from-other-tab"));
    expect(next.map((t) => t.id)).toEqual(["2", "3", "4", "5"]);
    expect(frozen).toHaveLength(4);
    const replaced = pushToast(next, toast("6", "load-failed"));
    expect(replaced.map((t) => t.id)).toEqual(["2", "4", "5", "6"]);
  });

  it("clamps a bad max to at least one", () => {
    expect(pushToast([toast("1", "model-ready")], toast("2", "storage-full"), 0).map((t) => t.id)).toEqual(["2"]);
    expect(pushToast([toast("1", "model-ready")], toast("2", "storage-full"), 2.9)).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// Conversations
// ---------------------------------------------------------------------------

describe("nextConversationSummaries", () => {
  const a = conv("a", 100, { documentIds: ["d1"] });
  const b = conv("b", 200, { messages: [msg("m1")] });

  it("builds summaries newest first", () => {
    const list = nextConversationSummaries(null, [a, b], null);
    expect(list.map((s) => s.id)).toEqual(["b", "a"]);
    expect(list[0]).toEqual({
      id: "b",
      title: "Chat b",
      titleEdited: false,
      createdAt: 190,
      updatedAt: 200,
      messageCount: 1,
      hasFiles: false,
      isRunning: false,
    });
    expect(list[1]?.hasFiles).toBe(true);
  });

  it("keeps the list identity while a reply streams (new objects, same fields)", () => {
    const first = nextConversationSummaries(null, [a, b], "b");
    const streamed = { ...b, messages: [{ ...msg("m1"), text: "longer text" }] };
    expect(nextConversationSummaries(first, [a, streamed], "b")).toBe(first);
  });

  it("reuses unchanged rows when one row changes", () => {
    const first = nextConversationSummaries(null, [a, b], null);
    const renamed = { ...a, title: "Renamed", titleEdited: true };
    const next = nextConversationSummaries(first, [renamed, b], null);
    expect(next).not.toBe(first);
    expect(next[0]).toBe(first[0]);
    expect(next[1]).toEqual({ ...first[1], title: "Renamed", titleEdited: true });
  });

  it("reflects the running chat, re-sorting and removals", () => {
    const first = nextConversationSummaries(null, [a, b], null);
    const running = nextConversationSummaries(first, [a, b], "a");
    expect(running.find((s) => s.id === "a")?.isRunning).toBe(true);
    const bumped = nextConversationSummaries(running, [{ ...a, updatedAt: 300 }, b], "a");
    expect(bumped.map((s) => s.id)).toEqual(["a", "b"]);
    expect(nextConversationSummaries(bumped, [b], null).map((s) => s.id)).toEqual(["b"]);
    expect(nextConversationSummaries(bumped, [], null)).toEqual([]);
  });
});

describe("conversation list helpers", () => {
  it("upserts newest first and keeps identity for the same object", () => {
    const c1 = conv("1", 300);
    const c2 = conv("2", 200);
    const list = [c1, c2];
    expect(upsertConversation(list, c1)).toBe(list);
    const replaced = upsertConversation(list, { ...c2, title: "x" });
    expect(replaced.map((c) => c.title)).toEqual(["Chat 1", "x"]);
    expect(list[1]).toBe(c2);
    expect(upsertConversation(list, conv("3", 250)).map((c) => c.id)).toEqual(["1", "3", "2"]);
    expect(upsertConversation(list, conv("4", 50)).map((c) => c.id)).toEqual(["1", "2", "4"]);
    expect(upsertConversation(list, conv("5", 999)).map((c) => c.id)).toEqual(["5", "1", "2"]);
  });

  it("finds chats that changed since they were saved", () => {
    const c1 = conv("1", 1);
    const c2 = conv("2", 2);
    const saved = new Map([["1", c1], ["2", c2]]);
    const edited = { ...c2, title: "edited" };
    expect(dirtyConversations([c1, edited, conv("3", 3)], saved).map((c) => c.id)).toEqual(["2", "3"]);
    expect(dirtyConversations([c1, c2], saved)).toEqual([]);
  });

  it("prefers the local copy only when it is unsaved and newer", () => {
    const local = conv("1", 500);
    const savedSame = new Map([["1", local]]);
    expect(preferLocalCopy(local, savedSame, { updatedAt: 100 })).toBe(false);
    expect(preferLocalCopy(local, new Map(), { updatedAt: 100 })).toBe(true);
    expect(preferLocalCopy(local, new Map(), { updatedAt: 900 })).toBe(false);
    expect(preferLocalCopy(undefined, new Map(), { updatedAt: 1 })).toBe(false);
  });

  it("computes index changes made by another tab", () => {
    const kept = conv("kept", 1);
    const gone = conv("gone", 2);
    const dirty = conv("dirty", 3);
    const running = conv("running", 4);
    const saved = new Map([
      ["kept", kept],
      ["gone", gone],
      ["running", running],
    ]);
    const changes = remoteIndexChanges([kept, gone, dirty, running], ["kept", "new", "new", "", "other"], saved, "running");
    expect(changes).toEqual({ add: ["new", "other"], remove: ["gone"] });
  });

  it("detects a streaming reply", () => {
    expect(hasStreamingReply({ messages: [msg("1"), msg("2", { streaming: true })] })).toBe(true);
    expect(hasStreamingReply({ messages: [msg("1", { streaming: false })] })).toBe(false);
    expect(hasStreamingReply({ messages: [] })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Files per chat
// ---------------------------------------------------------------------------

describe("files per chat", () => {
  it("falls back to the whole library for chats saved before per-chat files", () => {
    const library = ["d1", "d2"];
    const legacy = conversationDocumentIds({}, library);
    expect(legacy).toEqual(library);
    expect(legacy).not.toBe(library);
    expect(conversationDocumentIds({ documentIds: [] }, library)).toEqual([]);
    expect(conversationDocumentIds({ documentIds: ["d2"] }, library)).toEqual(["d2"]);
  });

  it("attaches new ids once, keeping order and identity when nothing is new", () => {
    const ids = ["a", "b"];
    expect(withDocumentsAttached(ids, ["b", "a"])).toBe(ids);
    expect(withDocumentsAttached(ids, ["c", "", "c", "a", "d"])).toEqual(["a", "b", "c", "d"]);
    expect(ids).toEqual(["a", "b"]);
  });

  it("detaches an id, keeping identity when absent", () => {
    const ids = ["a", "b"];
    expect(withDocumentDetached(ids, "x")).toBe(ids);
    expect(withDocumentDetached(ids, "a")).toEqual(["b"]);
  });

  it("removes a deleted file from every chat", () => {
    const withIt = conv("1", 1, { documentIds: ["d1", "d2"] });
    const without = conv("2", 2, { documentIds: ["d2"] });
    const legacy = conv("3", 3);
    const list = [withIt, without, legacy];
    const next = removeDocumentFromConversations(list, "d1");
    expect(next[0]?.documentIds).toEqual(["d2"]);
    expect(next[1]).toBe(without);
    expect(next[2]).toBe(legacy);
    expect(withIt.documentIds).toEqual(["d1", "d2"]);
    expect(removeDocumentFromConversations(list, "zzz")).toBe(list);
  });

  it("clears files from every chat that lists some", () => {
    const listed = conv("1", 1, { documentIds: ["d1"] });
    const empty = conv("2", 2, { documentIds: [] });
    const legacy = conv("3", 3);
    const next = clearConversationDocuments([listed, empty, legacy]);
    expect(next[0]?.documentIds).toEqual([]);
    expect(next[1]).toBe(empty);
    expect(next[2]).toBe(legacy);
    const untouched = [empty, legacy];
    expect(clearConversationDocuments(untouched)).toBe(untouched);
  });
});

describe("the previous version's library (libraryCarryover)", () => {
  /** A start after the update, before the first chat: a library, no chat, the flag not stored. */
  const upgrader: LibraryCarryoverInput = {
    ended: false,
    libraryIds: ["notes", "sample-tiny-note", "errors"],
    sampleIds: ["sample-prod-outage", "sample-tiny-note"],
    savedChats: 0,
    chats: 0,
    demo: false,
  };

  it("attaches every file of the library except the demo's sample files", () => {
    expect(libraryCarryover(upgrader)).toEqual(["notes", "errors"]);
    expect(libraryCarryover({ ...upgrader, libraryIds: ["a", "", "a", "b"] })).toEqual(["a", "b"]);
  });

  it("only stores the flag when there is nothing to carry over", () => {
    // A new user's empty library (files added later stay in their chat), or only sample files.
    expect(libraryCarryover({ ...upgrader, libraryIds: [] })).toEqual([]);
    expect(libraryCarryover({ ...upgrader, libraryIds: ["sample-tiny-note", "sample-prod-outage"] })).toEqual([]);
    // Chats stored (this version was used already, also when the storage migration dropped them all)
    // or started before the library loaded.
    expect(libraryCarryover({ ...upgrader, savedChats: 3 })).toEqual([]);
    expect(libraryCarryover({ ...upgrader, chats: 1 })).toEqual([]);
    // The same with the demo on: storing the flag then takes nothing from a later start.
    expect(libraryCarryover({ ...upgrader, demo: true, chats: 1 })).toEqual([]);
    expect(libraryCarryover({ ...upgrader, demo: true, savedChats: 1 })).toEqual([]);
    expect(libraryCarryover({ ...upgrader, demo: true, libraryIds: ["sample-tiny-note"] })).toEqual([]);
  });

  it("leaves the files and the flag to a later start while the demo is on", () => {
    // The demo's draft is for its sample files alone, and the next start never restores the demo.
    expect(libraryCarryover({ ...upgrader, demo: true })).toBeNull();
  });

  it("changes nothing once the flag is stored, or when localStorage cannot be read", () => {
    expect(libraryCarryover({ ...upgrader, ended: true })).toBeNull();
    expect(libraryCarryover({ ...upgrader, ended: null })).toBeNull();
    expect(libraryCarryover({ ...upgrader, ended: null, libraryIds: [] })).toBeNull();
    expect(libraryCarryover({ ...upgrader, ended: null, chats: 1 })).toBeNull();
  });

  it("leaves its input alone", () => {
    const libraryIds = Object.freeze(["notes", "sample-tiny-note"]);
    const sampleIds = Object.freeze(["sample-tiny-note"]);
    expect(libraryCarryover({ ...upgrader, libraryIds, sampleIds })).toEqual(["notes"]);
    expect(libraryIds).toEqual(["notes", "sample-tiny-note"]);
  });
});

// ---------------------------------------------------------------------------
// Drafts & queue
// ---------------------------------------------------------------------------

describe("drafts and the queued prompt", () => {
  it("uses an empty key for the new-chat draft", () => {
    expect(draftKey(null)).toBe("");
    expect(draftKey("c1")).toBe("c1");
  });

  it("sets and clears drafts, keeping identity when nothing changes", () => {
    const drafts: Record<string, string> = { a: "hello" };
    expect(withDraft(drafts, "a", "hello")).toBe(drafts);
    expect(withDraft(drafts, "b", "")).toBe(drafts);
    expect(withDraft(drafts, "b", "x")).toEqual({ a: "hello", b: "x" });
    expect(withDraft(drafts, "a", "")).toEqual({});
    expect(drafts).toEqual({ a: "hello" });
    // Inherited keys are not drafts.
    expect(withDraft({}, "toString", "")).toEqual({});
  });

  it("puts returned text before an existing draft", () => {
    expect(joinDraftText(" queued ", "typed")).toBe("queued\n\ntyped");
    expect(joinDraftText("queued", undefined)).toBe("queued");
    expect(joinDraftText("queued", "  ")).toBe("queued");
    expect(joinDraftText("   ", "typed")).toBe("typed");
    expect(joinDraftText("", undefined)).toBe("");
  });

  it("merges queued prompts", () => {
    expect(mergeQueuedText("first", " second ")).toBe("first\n\nsecond");
    expect(mergeQueuedText("", "second")).toBe("second");
    expect(mergeQueuedText("first", "  ")).toBe("first");
  });

  it("sends the queue only on its backend, when ready and idle", () => {
    const state = { modelReady: true, backendTab: "webgpu" as const, running: false };
    expect(queueReadyToSend({ backend: "webgpu" }, state)).toBe(true);
    expect(queueReadyToSend(null, state)).toBe(false);
    expect(queueReadyToSend({ backend: "webgpu" }, { ...state, modelReady: false })).toBe(false);
    expect(queueReadyToSend({ backend: "webgpu" }, { ...state, running: true })).toBe(false);
    expect(queueReadyToSend({ backend: "webgpu" }, { ...state, backendTab: "demo" })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Visualizer events
// ---------------------------------------------------------------------------

describe("cleanHarnessEvent", () => {
  it("drops the self-referencing event list from complete events", () => {
    const events: HarnessEvent[] = [];
    const result = askResult({ events });
    const complete: HarnessEvent = { type: "complete", timestamp: 5, result };
    events.push(complete);
    expect(() => JSON.stringify(complete)).toThrow();
    const cleaned = cleanHarnessEvent(complete);
    expect(() => JSON.stringify(cleaned)).not.toThrow();
    expect(cleaned.type === "complete" && cleaned.result.events).toEqual([]);
    expect(cleaned.type === "complete" && cleaned.result.text).toBe("answer");
    expect(result.events).toHaveLength(1);
  });

  it("drops it from an error's partial result, and leaves other events alone", () => {
    const events: HarnessEvent[] = [];
    const error: HarnessEvent = { type: "error", timestamp: 1, message: "boom", partial: askResult({ events }) };
    events.push(error);
    const cleaned = cleanHarnessEvent(error);
    expect(() => JSON.stringify(cleaned)).not.toThrow();
    const bare: HarnessEvent = { type: "error", timestamp: 1, message: "boom" };
    expect(cleanHarnessEvent(bare)).toBe(bare);
    const turn: HarnessEvent = { type: "turn_start", timestamp: 1, turn: 1, maxTurns: 4, phase: "tools" };
    expect(cleanHarnessEvent(turn)).toBe(turn);
  });

  it("withoutEvents keeps identity when there are none", () => {
    const empty = askResult();
    expect(withoutEvents(empty)).toBe(empty);
    const full = askResult({ events: [{ type: "turn_start", timestamp: 1, turn: 1, maxTurns: 1, phase: "final" }] });
    expect(withoutEvents(full).events).toEqual([]);
    expect(full.events).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// WebLLM: cache deletion, crash guard, auto-load
// ---------------------------------------------------------------------------

describe("cache deletion guard", () => {
  it("lists the builds of a preset", () => {
    expect(F16_WITH_F32 && F16_ONLY).toBeTruthy();
    expect(presetBuildIds("Qwen3.5-0.8B-q4f16_1-MLC")).toEqual(["Qwen3.5-0.8B-q4f16_1-MLC", "Qwen3.5-0.8B-q4f32_1-MLC"]);
    expect(presetBuildIds("Qwen3.5-0.8B-q4f32_1-MLC")).toEqual(["Qwen3.5-0.8B-q4f32_1-MLC"]);
    expect(presetBuildIds("gemma3-1b-it-q4f16_1-MLC")).toEqual(["gemma3-1b-it-q4f16_1-MLC"]);
    expect(presetBuildIds("unknown")).toEqual(["unknown"]);
  });

  it("blocks deleting a model that is loading or loaded (any shared build)", () => {
    expect(cacheDeleteBlocker("gemma3-1b-it-q4f16_1-MLC", [null, "gemma3-1b-it-q4f16_1-MLC"])).toBe(
      "gemma3-1b-it-q4f16_1-MLC",
    );
    expect(cacheDeleteBlocker("Qwen3.5-0.8B-q4f32_1-MLC", ["Qwen3.5-0.8B-q4f16_1-MLC"])).toBe("Qwen3.5-0.8B-q4f16_1-MLC");
    expect(cacheDeleteBlocker("Qwen3.5-0.8B-q4f16_1-MLC", [undefined, "Qwen3.5-0.8B-q4f32_1-MLC"])).toBe(
      "Qwen3.5-0.8B-q4f32_1-MLC",
    );
    expect(cacheDeleteBlocker("gemma3-1b-it-q4f16_1-MLC", ["Qwen3.5-0.8B-q4f16_1-MLC", null])).toBeNull();
    expect(cacheDeleteBlocker("gemma3-1b-it-q4f16_1-MLC", [])).toBeNull();
  });
});

describe("crash guard", () => {
  it("uses the documented storage key", () => {
    expect(LOAD_GUARD_STORAGE_KEY).toBe("tiny-harness.load-guard.v1");
  });

  const UNREADABLE = { tabId: null, presetId: null, startedAt: null, beatAt: null };

  it("round-trips a tab's guard and treats any other stored value as set", () => {
    const guard = { tabId: "tab-a", presetId: "m", startedAt: 1234, beatAt: 5678 };
    expect(parseLoadGuard(serializeLoadGuard(guard))).toEqual(guard);
    expect(parseLoadGuard(null)).toBeNull();
    expect(parseLoadGuard(undefined)).toBeNull();
    expect(parseLoadGuard("")).toBeNull();
    expect(parseLoadGuard("null")).toBeNull();
    expect(parseLoadGuard("{not json")).toEqual(UNREADABLE);
    expect(parseLoadGuard("5")).toEqual(UNREADABLE);
    expect(parseLoadGuard(JSON.stringify({ presetId: "", startedAt: "x", tabId: 7, beatAt: Number.NaN }))).toEqual(UNREADABLE);
  });

  it("reads a guard written by an older build (no tab, no beat)", () => {
    expect(parseLoadGuard(JSON.stringify({ presetId: "m", startedAt: 1234 }))).toEqual({
      tabId: null,
      presetId: "m",
      startedAt: 1234,
      beatAt: null,
    });
  });

  it("beats every 2 s and calls a guard stale after 10 s", () => {
    expect(LOAD_GUARD_BEAT_MS).toBe(2_000);
    expect(LOAD_GUARD_STALE_MS).toBe(10_000);
  });

  it("tells a crash from another tab that is loading right now", () => {
    const now = 1_000_000;
    const other = (beatAt: number | null) => ({ tabId: "tab-b", presetId: "m", startedAt: now - 60_000, beatAt });
    expect(loadGuardVerdict(null, "tab-a", now)).toBe("none");
    // Another tab beat a moment ago: it is loading, not crashed.
    expect(loadGuardVerdict(other(now - 1_500), "tab-a", now)).toBe("other-tab-loading");
    expect(loadGuardVerdict(other(now - LOAD_GUARD_STALE_MS), "tab-a", now)).toBe("other-tab-loading");
    // Its beat stopped more than 10 s ago: the load died with its tab.
    expect(loadGuardVerdict(other(now - LOAD_GUARD_STALE_MS - 1), "tab-a", now)).toBe("crashed");
    // A beat far in the future (clock change) never reads as fresh forever.
    expect(loadGuardVerdict(other(now + 60_000), "tab-a", now)).toBe("crashed");
    expect(loadGuardVerdict(other(now + 1_000), "tab-a", now)).toBe("other-tab-loading");
    // Old format (no beat) and unreadable guards are crashes, as before.
    expect(loadGuardVerdict(other(null), "tab-a", now)).toBe("crashed");
    expect(loadGuardVerdict(parseLoadGuard(JSON.stringify({ presetId: "m", startedAt: 1 })), "tab-a", now)).toBe("crashed");
    expect(loadGuardVerdict(parseLoadGuard("{not json"), "tab-a", now)).toBe("crashed");
    // This tab's own guard, however old.
    expect(loadGuardVerdict({ ...other(now - 60_000), tabId: "tab-a" }, "tab-a", now)).toBe("own");
    expect(loadGuardVerdict(other(now - 3_000), "tab-a", now, 2_000)).toBe("crashed");
  });

  it("lets a tab remove only its own guard", () => {
    const raw = serializeLoadGuard({ tabId: "tab-a", presetId: "m", startedAt: 1, beatAt: 2 });
    expect(ownsLoadGuard(raw, "tab-a")).toBe(true);
    expect(ownsLoadGuard(raw, "tab-b")).toBe(false);
    expect(ownsLoadGuard(raw, "")).toBe(false);
    expect(ownsLoadGuard(null, "tab-a")).toBe(false);
    expect(ownsLoadGuard(JSON.stringify({ presetId: "m", startedAt: 1 }), "tab-a")).toBe(false);
    expect(ownsLoadGuard("{not json", "tab-a")).toBe(false);
  });
});

describe("crashed load (lastLoadCrashedPresetId)", () => {
  const now = 1_000_000;
  const CRASHED = "gemma-2-2b-it-q4f16_1-MLC";
  const guard = (tabId: string, beatAt: number | null, presetId: unknown = CRASHED) =>
    JSON.stringify({ tabId, presetId, startedAt: now - 90_000, beatAt });

  it("names the preset of a load whose beat stopped, and of an old guard without a beat", () => {
    expect(WEBLLM_PRESETS.some((p) => p.id === CRASHED)).toBe(true);
    expect(crashedLoadOf(guard("tab-b", now - LOAD_GUARD_STALE_MS - 1), "tab-a", now)).toEqual({ presetId: CRASHED });
    expect(crashedLoadOf(guard("tab-b", null), "tab-a", now)).toEqual({ presetId: CRASHED });
    expect(crashedLoadOf(JSON.stringify({ presetId: CRASHED, startedAt: 1 }), "tab-a", now)).toEqual({ presetId: CRASHED });
    // A beat far in the future (clock change), and a custom staleness limit.
    expect(crashedLoadOf(guard("tab-b", now + 60_000), "tab-a", now)).toEqual({ presetId: CRASHED });
    expect(crashedLoadOf(guard("tab-b", now - 3_000), "tab-a", now, 2_000)).toEqual({ presetId: CRASHED });
  });

  it("names every preset this build lists, hidden FP32 builds included", () => {
    for (const preset of WEBLLM_PRESETS) {
      expect(crashedLoadOf(guard("tab-b", null, preset.id), "tab-a", now)).toEqual({ presetId: preset.id });
    }
  });

  it("is still a crash, without a preset, when the guard names none this build knows", () => {
    expect(crashedLoadOf("{not json", "tab-a", now)).toEqual({ presetId: null });
    expect(crashedLoadOf("1", "tab-a", now)).toEqual({ presetId: null });
    expect(crashedLoadOf(JSON.stringify({ startedAt: 1 }), "tab-a", now)).toEqual({ presetId: null });
    expect(crashedLoadOf(guard("tab-b", null, ""), "tab-a", now)).toEqual({ presetId: null });
    expect(crashedLoadOf(guard("tab-b", null, 42), "tab-a", now)).toEqual({ presetId: null });
    expect(crashedLoadOf(guard("tab-b", null, null), "tab-a", now)).toEqual({ presetId: null });
    expect(crashedLoadOf(guard("tab-b", null, "retired-model-q4f16_1-MLC"), "tab-a", now)).toEqual({ presetId: null });
  });

  it("is null when nothing crashed: no guard, this tab's own guard, another tab loading now", () => {
    expect(crashedLoadOf(null, "tab-a", now)).toBeNull();
    expect(crashedLoadOf(undefined, "tab-a", now)).toBeNull();
    expect(crashedLoadOf("", "tab-a", now)).toBeNull();
    expect(crashedLoadOf("null", "tab-a", now)).toBeNull();
    expect(crashedLoadOf(guard("tab-a", now - 60_000), "tab-a", now)).toBeNull();
    expect(crashedLoadOf(guard("tab-b", now - 1_000), "tab-a", now)).toBeNull();
    expect(crashedLoadOf(guard("tab-b", now - LOAD_GUARD_STALE_MS), "tab-a", now)).toBeNull();
  });

  it("agrees with the guard verdict and never overlaps another tab's load", () => {
    const raws = [
      null,
      "{not json",
      guard("tab-a", null),
      guard("tab-b", null),
      guard("tab-b", now - 1_000),
      guard("tab-b", now - LOAD_GUARD_STALE_MS - 1),
      guard("tab-b", now + 60_000),
      JSON.stringify({ presetId: CRASHED, startedAt: 1 }),
    ];
    for (const raw of raws) {
      const crashed = crashedLoadOf(raw, "tab-a", now);
      expect(crashed !== null, String(raw)).toBe(loadGuardVerdict(parseLoadGuard(raw), "tab-a", now) === "crashed");
      if (crashed) expect(otherTabLoadOf(raw, "tab-a", now), String(raw)).toBeNull();
    }
  });
});

describe("queued prompt", () => {
  it("exposes the preset the prompt waits for", () => {
    expect(queuedPromptOf(null)).toBeNull();
    expect(queuedPromptOf({ text: "hi", conversationId: "c1", backend: "webgpu", presetId: "m" })).toEqual({
      text: "hi",
      conversationId: "c1",
      presetId: "m",
    });
    expect(queuedPromptOf({ text: "hi", conversationId: null, backend: "webgpu" })).toEqual({
      text: "hi",
      conversationId: null,
    });
  });

  it("keeps a recipe chip's pin while it is queued alone, and drops it when another question joins", () => {
    const pin = { recipeId: "errors", documentId: "log" };
    const entry = { text: "Summarize the errors", conversationId: "c1", backend: "webgpu" as const, pin };
    expect(queuedPromptOf(entry)).toEqual({ text: "Summarize the errors", conversationId: "c1", pin });
    // Two questions sent as one get the usual tool turns, not the 1–2 turns of one pinned step.
    const { pin: _pin, ...unpinned } = entry;
    expect(mergedQueueEntry(entry, "and the last lines?", { presetId: "m" })).toEqual({
      ...unpinned,
      text: "Summarize the errors\n\nand the last lines?",
      presetId: "m",
    });
    const typed = { text: "hello", conversationId: "c1", backend: "webgpu" as const };
    expect(mergedQueueEntry(typed, "more", {})).toEqual({ ...typed, text: "hello\n\nmore" });
  });

  it("retargets a WebGPU entry to a newer load and keeps it otherwise", () => {
    const entry = { text: "hi", conversationId: null, backend: "webgpu" as const, presetId: "a" };
    expect(retargetQueueEntry(entry, "b")).toEqual({ ...entry, presetId: "b" });
    expect(retargetQueueEntry(entry, "a")).toBe(entry);
    expect(retargetQueueEntry(null, "b")).toBeNull();
    const server = { text: "hi", conversationId: null, backend: "openai" as const };
    expect(retargetQueueEntry(server, "b")).toBe(server);
  });

  // A prompt queued for a WebGPU model used to stall forever after a switch to a server
  // (it only fires on its own backend), then fire out of order once WebGPU came back.
  it("is stranded by a switch to another real backend, not by the demo standing in", () => {
    const queued = { backend: "webgpu" as const };
    expect(queueStrandedBy(queued, "openai")).toBe(true);
    expect(queueStrandedBy(queued, "demo")).toBe(false);
    expect(queueStrandedBy(queued, "webgpu")).toBe(false);
    expect(queueStrandedBy({ backend: "openai" }, "webgpu")).toBe(true);
    expect(queueStrandedBy(null, "openai")).toBe(false);
    // While stranded it could never be sent: it waits for a backend that is no longer selected.
    expect(queueReadyToSend(queued, { modelReady: true, backendTab: "openai", running: false })).toBe(false);
  });
});

describe("another tab's load", () => {
  const now = 1_000_000;
  const guard = (tabId: string, beatAt: number | null, presetId: string | null = "m") =>
    JSON.stringify({ tabId, presetId, startedAt: now - 60_000, beatAt });

  it("reads a fresh guard of another tab as a load in progress, with its preset", () => {
    expect(otherTabLoadOf(guard("tab-b", now - 1_000), "tab-a", now)).toEqual({ presetId: "m" });
    expect(otherTabLoadOf(guard("tab-b", now - 1_000, null), "tab-a", now)).toEqual({ presetId: null });
    // Not another tab's live load: none, this tab's own guard, a dead tab's guard, an old-format guard.
    expect(otherTabLoadOf(null, "tab-a", now)).toBeNull();
    expect(otherTabLoadOf(guard("tab-a", now - 1_000), "tab-a", now)).toBeNull();
    expect(otherTabLoadOf(guard("tab-b", now - LOAD_GUARD_STALE_MS - 1), "tab-a", now)).toBeNull();
    expect(otherTabLoadOf(JSON.stringify({ presetId: "m", startedAt: 1 }), "tab-a", now)).toBeNull();
    expect(otherTabLoadOf(guard("tab-b", now - 3_000), "tab-a", now, 2_000)).toBeNull();
  });

  it("keeps the same object while the same load goes on", () => {
    const first = { presetId: "m" };
    expect(sameOtherTabLoad(first, { presetId: "m" })).toBe(first);
    const next = { presetId: "n" };
    expect(sameOtherTabLoad(first, next)).toBe(next);
    expect(sameOtherTabLoad(first, null)).toBeNull();
    expect(sameOtherTabLoad(null, next)).toBe(next);
  });
});

describe("supportAfterLoadError", () => {
  it("learns from a shader-f16 failure that the GPU has no f16 shaders", () => {
    expect(supportAfterLoadError(GPU, "shader-f16-unsupported")).toEqual({ supported: true, hasShaderF16: false });
    // The WebGPU check could not tell.
    expect(supportAfterLoadError({ supported: true }, "shader-f16-unsupported")).toEqual({
      supported: true,
      hasShaderF16: false,
    });
  });

  it("keeps the same facts when there is nothing to learn", () => {
    const known: WebGpuSupport = { supported: true, hasShaderF16: false };
    expect(supportAfterLoadError(known, "shader-f16-unsupported")).toBe(known);
    expect(supportAfterLoadError(GPU, "out-of-memory")).toBe(GPU);
    expect(supportAfterLoadError(null, "shader-f16-unsupported")).toBeNull();
    const none: WebGpuSupport = { supported: false, reason: "no adapter" };
    expect(supportAfterLoadError(none, "shader-f16-unsupported")).toBe(none);
  });
});

describe("loadErrorAfterDownload", () => {
  const network = { code: "network", detail: "Loading x failed: TypeError: Failed to fetch" } as const;

  it("calls a network failure before any weights arrived 'unreachable', keeping the detail", () => {
    expect(loadErrorAfterDownload(network, 0)).toEqual({ code: "unreachable", detail: network.detail });
    // Nothing usable reported.
    expect(loadErrorAfterDownload(network, Number.NaN).code).toBe("unreachable");
    expect(loadErrorAfterDownload(network, -1).code).toBe("unreachable");
  });

  it("keeps 'network' once some weights arrived (the download broke off; saved parts are kept)", () => {
    expect(loadErrorAfterDownload(network, 0.5)).toBe(network);
    expect(loadErrorAfterDownload(network, 384)).toBe(network);
  });

  it("leaves every other error as it is, downloaded or not", () => {
    const memory = { code: "out-of-memory" } as const;
    expect(loadErrorAfterDownload(memory, 0)).toBe(memory);
    const full = { code: "storage-full", detail: "QuotaExceededError" } as const;
    expect(loadErrorAfterDownload(full, 120)).toBe(full);
  });
});

describe("adding files", () => {
  it("tells binary files from text by a NUL byte near the start", () => {
    const text = new TextEncoder().encode("level,count\nERROR,3\n");
    expect(looksBinary(text)).toBe(false);
    expect(looksBinary(new Uint8Array(0))).toBe(false);
    expect(looksBinary(Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x00, 0x01]))).toBe(true); // "%PDF-" + NUL
    // UTF-16 text is full of NUL bytes but starts with a byte order mark.
    expect(looksBinary(Uint8Array.from([0xff, 0xfe, 0x68, 0x00, 0x69, 0x00]))).toBe(false);
    expect(looksBinary(Uint8Array.from([0xfe, 0xff, 0x00, 0x68, 0x00, 0x69]))).toBe(false);
    // Only the first 8,000 bytes count, as in git.
    const late = new Uint8Array(BINARY_SNIFF_BYTES + 10).fill(0x61);
    late[BINARY_SNIFF_BYTES + 5] = 0;
    expect(looksBinary(late)).toBe(false);
    late[BINARY_SNIFF_BYTES - 1] = 0;
    expect(looksBinary(late)).toBe(true);
  });

  it("names why a file could not be added", () => {
    expect(uploadErrorCode(new DOMException("full", "QuotaExceededError"))).toBe("storage-full");
    expect(uploadErrorCode(Object.assign(new Error("full"), { name: "NS_ERROR_DOM_QUOTA_REACHED" }))).toBe("storage-full");
    expect(uploadErrorCode(new RangeError("Invalid string length"))).toBe("too-large");
    expect(uploadErrorCode(new DOMException("gone", "NotReadableError"))).toBe("unreadable");
    expect(uploadErrorCode("weird")).toBe("unreadable");
    for (const code of ["too-large", "unreadable", "storage-full", "unsupported"] as const) {
      expect(MESSAGES.en[`errors.upload.${code}`]).toContain("{name}");
    }
  });

  it("rejects with every failure when no file could be added", () => {
    const failed = [
      { name: "scan.pdf", code: "unsupported" as const },
      { name: "huge.log", code: "too-large" as const },
    ];
    const error = new UploadError(failed);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("UploadError");
    expect(error.failed).toEqual(failed);
    expect(error.message).toBe("No file could be added: scan.pdf (unsupported), huge.log (too-large).");
  });
});

describe("loadSizeHints", () => {
  const GEMMA2 = "gemma-2-2b-it-q4f16_1-MLC";
  const GEMMA2_F32 = "gemma-2-2b-it-q4f32_1-MLC";
  const QWEN_08 = "Qwen3.5-0.8B-q4f16_1-MLC";
  const QWEN_08_F32 = "Qwen3.5-0.8B-q4f32_1-MLC";
  const NO_F16: WebGpuSupport = { supported: true, hasShaderF16: false };

  it("gives no hints before the GPU is known", () => {
    expect(loadSizeHints(GEMMA2, null, { [GEMMA2]: { cached: true, totalBytes: 1 } })).toEqual({ cachedHint: false });
  });

  it("uses the preset's own build on GPUs with shader-f16", () => {
    expect(loadSizeHints(GEMMA2, GPU, {})).toEqual({ totalMB: 1400, cachedHint: false });
    expect(loadSizeHints(GEMMA2, GPU, { [GEMMA2]: { cached: true }, [GEMMA2_F32]: { cached: false } })).toEqual({
      totalMB: 1400,
      cachedHint: true,
    });
  });

  it("uses the FP32 build on GPUs without shader-f16: its cache state and its size (unknown → unset)", () => {
    // The f16 build is cached, the FP32 build that will load is not.
    expect(loadSizeHints(GEMMA2, NO_F16, { [GEMMA2]: { cached: true, totalBytes: 1_468_006_400 } })).toEqual({
      cachedHint: false,
    });
    // The FP32 build's saved manifest gives its size (MiB, one decimal).
    expect(
      loadSizeHints(GEMMA2, NO_F16, { [GEMMA2_F32]: { cached: true, bytes: 1_572_864_000, totalBytes: 1_572_864_000 } }),
    ).toEqual({ totalMB: 1500, cachedHint: true });
    // No FP32 build has a preset entry of its own (one card per model), so none has a listed size.
    expect(loadSizeHints(QWEN_08, NO_F16, {})).toEqual({ cachedHint: false });
    expect(loadSizeHints(QWEN_08, NO_F16, { [QWEN_08_F32]: { cached: true } })).toEqual({ cachedHint: true });
  });
});

describe("autoLoadCandidate", () => {
  const id = "Qwen3.5-0.8B-q4f16_1-MLC";
  const ok: AutoLoadInput = {
    enabled: true,
    crashed: false,
    lastLoadedPresetId: id,
    backendTab: "webgpu",
    support: GPU,
    cachedModels: { [id]: { cached: true, bytes: 1 } },
    busy: false,
  };

  it("loads the last model when everything allows it", () => {
    expect(autoLoadCandidate(ok)).toBe(id);
  });

  it("does not load when any condition fails", () => {
    expect(autoLoadCandidate({ ...ok, enabled: false })).toBeNull();
    expect(autoLoadCandidate({ ...ok, crashed: true })).toBeNull();
    expect(autoLoadCandidate({ ...ok, otherTabLoading: true })).toBeNull();
    expect(autoLoadCandidate({ ...ok, otherTabLoading: false })).toBe(id);
    expect(autoLoadCandidate({ ...ok, busy: true })).toBeNull();
    expect(autoLoadCandidate({ ...ok, backendTab: "openai" })).toBeNull();
    expect(autoLoadCandidate({ ...ok, backendTab: "demo" })).toBeNull();
    expect(autoLoadCandidate({ ...ok, lastLoadedPresetId: null })).toBeNull();
    expect(autoLoadCandidate({ ...ok, lastLoadedPresetId: "unknown" })).toBeNull();
    expect(autoLoadCandidate({ ...ok, support: null })).toBeNull();
    expect(autoLoadCandidate({ ...ok, support: { supported: false, reason: "no gpu" } })).toBeNull();
    expect(autoLoadCandidate({ ...ok, cachedModels: {} })).toBeNull();
    expect(autoLoadCandidate({ ...ok, cachedModels: { [id]: { cached: false, partialBytes: 10 } } })).toBeNull();
  });

  it("respects shader-f16 support (FP32 fallback when the preset has one)", () => {
    const noF16: WebGpuSupport = { supported: true, hasShaderF16: false };
    expect(autoLoadCandidate({ ...ok, support: noF16 })).toBe(id);
    const f16Only = "gemma3-1b-it-q4f16_1-MLC";
    expect(
      autoLoadCandidate({ ...ok, lastLoadedPresetId: f16Only, support: noF16, cachedModels: { [f16Only]: { cached: true } } }),
    ).toBeNull();
  });
});

describe("modelShortLabelFor", () => {
  const tr = (key: string): string => `<${key}>`;

  it("names the demo, the in-browser preset or the server model", () => {
    const gemma = WEBLLM_PRESETS.find((p) => p.id === "gemma-2-2b-it-q4f16_1-MLC");
    expect(gemma).toBeDefined();
    expect(modelShortLabelFor({ backendTab: "demo", presetId: gemma?.id ?? null, openAiModel: "m" }, tr)).toBe(
      "<app.model.demo>",
    );
    expect(modelShortLabelFor({ backendTab: "webgpu", presetId: gemma?.id ?? null, openAiModel: "m" }, tr)).toBe(
      gemma?.shortName,
    );
    expect(modelShortLabelFor({ backendTab: "openai", presetId: gemma?.id ?? null, openAiModel: "  llama3.2 " }, tr)).toBe(
      "llama3.2",
    );
  });

  it("falls back to translated labels when nothing is known", () => {
    expect(modelShortLabelFor({ backendTab: "webgpu", presetId: null, openAiModel: "" }, tr)).toBe("<app.model.none>");
    expect(modelShortLabelFor({ backendTab: "webgpu", presetId: "no-such-preset", openAiModel: "" }, tr)).toBe(
      "<app.model.none>",
    );
    expect(modelShortLabelFor({ backendTab: "openai", presetId: null, openAiModel: "   " }, tr)).toBe("<app.model.server>");
  });

  it("names the preset an FP32 build id belongs to", () => {
    const gemma = WEBLLM_PRESETS.find((p) => p.f32VariantId === "gemma-2-2b-it-q4f32_1-MLC");
    expect(gemma).toBeDefined();
    expect(modelShortLabelFor({ backendTab: "webgpu", presetId: "gemma-2-2b-it-q4f32_1-MLC", openAiModel: "" }, tr)).toBe(
      gemma?.shortName,
    );
  });
});

describe("effectiveContextTokens", () => {
  it("caps the configured window by the adapter limit", () => {
    expect(effectiveContextTokens(16384, 4096)).toBe(4096);
    expect(effectiveContextTokens(2048, 4096)).toBe(2048);
    expect(effectiveContextTokens(8192, undefined)).toBe(8192);
    expect(effectiveContextTokens(8192.7, 0)).toBe(8192);
    expect(effectiveContextTokens(Number.NaN, undefined)).toBe(4096);
    expect(effectiveContextTokens(-5, 1000.9)).toBe(1000);
  });
});

describe("chat error codes", () => {
  it("lists every code once, each with an English message", () => {
    expect(new Set(ALL_CHAT_ERROR_CODES).size).toBe(ALL_CHAT_ERROR_CODES.length);
    expect(ALL_CHAT_ERROR_CODES).toContain("repetition");
    const en = MESSAGES.en as Readonly<Record<string, unknown>>;
    for (const code of ALL_CHAT_ERROR_CODES) expect(typeof en[`errors.chat.${code}`]).toBe("string");
  });

  it("builds a label per code", () => {
    const labels = chatErrorLabels((code) => `L:${code}`);
    expect(Object.keys(labels).sort()).toEqual([...ALL_CHAT_ERROR_CODES].sort());
    expect(labels.timeout).toBe("L:timeout");
  });
});
