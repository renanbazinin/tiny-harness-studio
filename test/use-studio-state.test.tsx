/**
 * Smoke tests of the state hook in Node: the hook is rendered once with react-dom/server (effects do
 * not run, later state updates are ignored), then its handlers are called directly. They read and
 * write the hook's refs, so their synchronous results and the run / load / queue flow are real.
 * Node has no WebGPU, Web Worker, Cache Storage or localStorage, so model loads fail with
 * "webgpu-unsupported" and nothing is persisted.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { WEBLLM_PRESETS } from "keyhole-harness/webllm";
import { useStudioState, type StudioState } from "../src/hooks/useStudioState";
import { I18nProvider } from "../src/i18n/I18nProvider";
import type { Locale } from "../src/i18n/locales";

function renderStudio(locale: Locale = "en"): StudioState {
  const box: { studio?: StudioState } = {};
  function Probe() {
    box.studio = useStudioState();
    return null;
  }
  renderToStaticMarkup(
    <I18nProvider initialLocale={locale}>
      <Probe />
    </I18nProvider>,
  );
  if (!box.studio) throw new Error("useStudioState did not render");
  return box.studio;
}

/** Resolves once no reply is generating (a side-effect-free probe of the busy check). */
async function waitForIdle(studio: StudioState): Promise<void> {
  await vi.waitFor(() => expect(studio.handleRegenerate("no-such-message")).toBe("empty"), { timeout: 10_000 });
}

const PRESET = "gemma3-1b-it-q4f16_1-MLC";
/** Generous per-test timeout for the tests that run a reply or a load (the machine may be busy). */
const SLOW = 20_000;

const API_KEYS = [
  "store",
  "uiMode",
  "setUiMode",
  "vizTab",
  "setVizTab",
  "settingsOpen",
  "setSettingsOpen",
  "modelPicker",
  "openModelPicker",
  "closeModelPicker",
  "sidebarOpen",
  "setSidebarOpen",
  "documents",
  "storedDocsMap",
  "chatDocuments",
  "chatDocumentIds",
  "draftDocumentIds",
  "attachDocument",
  "detachDocument",
  "addFiles",
  "handleUploadFiles",
  "handlePasteDocument",
  "handleLoadSamples",
  "handleDeleteDocument",
  "handleClearDocuments",
  "config",
  "setConfig",
  "customTools",
  "addCustomTool",
  "toggleCustomTool",
  "deleteCustomTool",
  "handleResetConfig",
  "handleExportConfigJson",
  "handleImportConfigJson",
  "autoLoadLastModel",
  "setAutoLoadLastModel",
  "webSearchKeys",
  "setWebSearchKey",
  "urlApproval",
  "answerUrlApproval",
  "backendTab",
  "setBackendTab",
  "switchToDemo",
  "switchToOpenAi",
  "switchToWebGpu",
  "webGpuSupport",
  "recommendedPresetId",
  "webLlmStatus",
  "webLlmProgress",
  "loadProgress",
  "webLlmError",
  "failedPresetId",
  "loadingPresetId",
  "loadedPresetId",
  "pillPresetId",
  "loadStartedAt",
  "lastLoadedPresetId",
  "fallbackPresetId",
  "lastLoadCrashed",
  "lastLoadCrashedPresetId",
  "otherTabLoading",
  "clearLastLoadCrashed",
  "handleLoadWebLlm",
  "handleCancelLoad",
  "handleUnloadWebLlm",
  "cachedModels",
  "cacheProbeDone",
  "refreshCachedModels",
  "deleteCachedModel",
  "deleteAllCachedModels",
  "storageEstimate",
  "refreshStorageEstimate",
  "openAiConfig",
  "setOpenAiConfig",
  "openAiStatus",
  "openAiModels",
  "openAiError",
  "testOpenAiConnection",
  "connectOpenAi",
  "modelStatus",
  "modelReady",
  "modelShortLabel",
  "modelSupportsThinking",
  "activeModelLabel",
  "modelAttention",
  "resolvedBudget",
  "livePlan",
  "conversations",
  "conversationSummaries",
  "activeConversationId",
  "runningConversationId",
  "selectConversation",
  "newConversation",
  "renameConversation",
  "deleteConversation",
  "deleteAllConversations",
  "exportConversationMarkdown",
  "downloadConversation",
  "messages",
  "inputText",
  "setInputText",
  "isRunning",
  "handleSend",
  "queuedPrompt",
  "cancelQueuedSend",
  "queueSendAndLoad",
  "handleStop",
  "handleClearChat",
  "handleRegenerate",
  "handleEditAndResend",
  "events",
  "steps",
  "activeCalls",
  "snapshots",
  "coverage",
  "lastResult",
  "jumpTarget",
  "handleJumpToCitation",
  "toasts",
  "dismissToast",
];

describe("useStudioState (server-rendered)", () => {
  it("returns exactly the documented API", () => {
    const studio = renderStudio();
    expect(Object.keys(studio).sort()).toEqual([...API_KEYS].sort());
    expect(new Set(API_KEYS).size).toBe(API_KEYS.length);
  });

  it("starts with no model, no chat and nothing running", () => {
    const studio = renderStudio();
    expect(studio.backendTab).toBe("webgpu");
    expect(studio.modelStatus).toBe("none");
    expect(studio.modelReady).toBe(false);
    expect(studio.webLlmStatus).toBe("idle");
    expect(studio.pillPresetId).toBeNull();
    expect(studio.loadProgress).toBeNull();
    expect(studio.webLlmError).toBeNull();
    expect(studio.lastLoadCrashed).toBe(false);
    expect(studio.lastLoadCrashedPresetId).toBeNull();
    expect(studio.autoLoadLastModel).toBe(true);
    expect(WEBLLM_PRESETS.some((p) => p.id === studio.recommendedPresetId)).toBe(true);
    expect(studio.conversations).toEqual([]);
    expect(studio.conversationSummaries).toEqual([]);
    expect(studio.activeConversationId).toBeNull();
    expect(studio.runningConversationId).toBeNull();
    expect(studio.messages).toEqual([]);
    expect(studio.inputText).toBe("");
    expect(studio.isRunning).toBe(false);
    expect(studio.queuedPrompt).toBeNull();
    expect(studio.chatDocuments).toEqual([]);
    expect(studio.draftDocumentIds).toEqual([]);
    expect(studio.livePlan).toBeNull();
    expect(studio.toasts).toEqual([]);
    expect(studio.modelAttention).toBe(0);
    expect(studio.openAiError).toBeNull();
    expect(studio.openAiStatus).toBe("unknown");
  });

  it("builds model labels in the active language", () => {
    expect(renderStudio("en").modelShortLabel).toBe("No model");
    expect(renderStudio("he").modelShortLabel).toBe("אין מודל");
    expect(renderStudio("ru").activeModelLabel).toBe("Нет модели");
    expect(renderStudio("ar").modelShortLabel).toBe("لا يوجد نموذج");
  });

  it("refuses to send without text or without a model", () => {
    const studio = renderStudio();
    expect(studio.handleSend()).toBe("empty");
    expect(studio.handleSend("   ")).toBe("empty");
    expect(studio.handleSend("hello")).toBe("needs-model");
    studio.setInputText("typed");
    expect(studio.handleSend()).toBe("needs-model");
    expect(studio.handleRegenerate("missing")).toBe("empty");
    expect(studio.handleEditAndResend("missing", "new text")).toBe("empty");
    expect(studio.queueSendAndLoad("not-a-preset")).toBe("needs-model");
  });

  it("runs a demo reply: busy while it generates, exported with translated labels", async () => {
    const studio = renderStudio();
    studio.setBackendTab("demo");
    expect(studio.handleSend("hello demo")).toBe("sent");
    expect(studio.handleSend("second")).toBe("busy");
    expect(studio.handleRegenerate("missing")).toBe("busy");
    expect(studio.handleEditAndResend("missing", "x")).toBe("busy");
    await waitForIdle(studio);
    const markdown = studio.exportConversationMarkdown();
    expect(markdown).toContain("hello demo");
    expect(markdown).toContain("## You");
    expect(markdown).toContain("## Assistant");
    // The demo's code loads on demand: the answer is its scripted reply, not an error.
    expect(markdown).toContain("**Instant Demo**");
    // A new message in the same chat works once the first reply is done.
    expect(studio.handleSend("follow-up")).toBe("sent");
    studio.handleStop();
    await waitForIdle(studio);
    expect(studio.exportConversationMarkdown()).toContain("follow-up");
  }, SLOW);

  it("exports in Hebrew when the app is in Hebrew", async () => {
    const studio = renderStudio("he");
    studio.setBackendTab("demo");
    expect(studio.handleSend("שלום")).toBe("sent");
    await waitForIdle(studio);
    expect(studio.exportConversationMarkdown()).toContain("ההודעה שלך");
    expect(studio.exportConversationMarkdown()).toContain("**הדגמה מתוסרטת**");
  }, SLOW);

  it("queues a message while a model loads and gives it back when the load fails", async () => {
    const studio = renderStudio();
    const load = studio.handleLoadWebLlm(PRESET);
    expect(studio.handleLoadWebLlm(PRESET)).toBe(load);
    expect(studio.handleSend()).toBe("empty");
    expect(studio.handleSend("send me later")).toBe("queued");
    expect(studio.handleSend("and this")).toBe("queued");
    // Node has no WebGPU: the load fails, the queued text returns to the composer draft.
    await expect(load).resolves.toBe("error");
    expect(studio.handleSend()).toBe("needs-model");
  }, SLOW);

  it("cancels a load before the worker exists", async () => {
    const studio = renderStudio();
    const load = studio.handleLoadWebLlm(PRESET);
    expect(studio.handleSend("queued")).toBe("queued");
    studio.handleCancelLoad();
    await expect(load).resolves.toBe("cancelled");
    expect(studio.handleSend()).toBe("needs-model");
    await expect(studio.handleLoadWebLlm("not-a-preset")).resolves.toBe("error");
  });

  it("queues the composer text and starts the load in one step", () => {
    const studio = renderStudio();
    expect(studio.queueSendAndLoad(PRESET)).toBe("empty");
    studio.setInputText("question");
    expect(studio.queueSendAndLoad(PRESET)).toBe("queued");
    expect(studio.handleSend()).toBe("empty");
    studio.cancelQueuedSend();
    expect(studio.handleSend()).toBe("queued");
    studio.handleCancelLoad();
    expect(studio.handleSend()).toBe("needs-model");
  });

  it("refuses to delete the weights of a model that is loading", async () => {
    const studio = renderStudio();
    const load = studio.handleLoadWebLlm(PRESET);
    // Both checks run synchronously while the load is in progress.
    const one = studio.deleteCachedModel(PRESET);
    const all = studio.deleteAllCachedModels();
    studio.handleCancelLoad();
    await expect(one).resolves.toEqual({ ok: false, reason: "in-use", presetId: PRESET });
    await expect(all).resolves.toEqual({ ok: false, reason: "in-use", presetId: PRESET });
    await expect(load).resolves.toBe("cancelled");
    await expect(studio.deleteCachedModel(PRESET)).resolves.toEqual({ ok: true });
    await expect(studio.deleteAllCachedModels()).resolves.toEqual({ ok: true });
  });

  it("validates a server before any request", async () => {
    const studio = renderStudio();
    const base = studio.openAiConfig;
    await expect(studio.connectOpenAi({ ...base, baseUrl: "  " })).resolves.toEqual({
      ok: false,
      error: { code: "missing-url" },
    });
    await expect(
      studio.connectOpenAi({ presetId: "openrouter", baseUrl: "https://openrouter.ai/api/v1", model: "m", apiKey: "" }),
    ).resolves.toEqual({ ok: false, error: { code: "missing-key" } });
  });

  it("imports settings with coded errors and exports them without the API key", () => {
    const studio = renderStudio();
    const invalid = studio.handleImportConfigJson("{");
    expect(invalid.ok).toBe(false);
    expect(!invalid.ok && invalid.code).toBe("invalid-json");
    expect(studio.handleImportConfigJson("[]")).toEqual({ ok: false, code: "not-object", error: "Expected a JSON object." });
    expect(studio.handleImportConfigJson('{"config":{"inlineTokens":3000}}')).toEqual({ ok: true });

    studio.setOpenAiConfig((prev) => ({ ...prev, apiKey: "secret-test-key" }));
    studio.setWebSearchKey("tavily", "secret-web-key");
    const exported = studio.handleExportConfigJson();
    expect(exported).not.toContain("secret-test-key");
    expect(exported).not.toContain("secret-web-key");
    expect((JSON.parse(exported) as { openAiConfig: { apiKey: string } }).openAiConfig.apiKey).toBe("");
  });

  it("adds files to the library once and to the current chat", async () => {
    const studio = renderStudio();
    const ids = await studio.handleLoadSamples();
    expect(ids).toHaveLength(4);
    await expect(studio.handleLoadSamples()).resolves.toEqual(ids);
    const pasted = await studio.handlePasteDocument("note.txt", "a short note");
    expect(typeof pasted).toBe("string");
    studio.detachDocument(pasted);
    studio.attachDocument(pasted);
    await studio.handleDeleteDocument(pasted);
    await studio.handleClearDocuments();
  });
});
