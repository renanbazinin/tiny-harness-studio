/**
 * Smoke tests of the state hook in Node: the hook is rendered once with react-dom/server (effects do
 * not run, later state updates are ignored), then its handlers are called directly. They read and
 * write the hook's refs, so their synchronous results and the run / load / queue flow are real.
 * Node has no WebGPU, Web Worker, Cache Storage or localStorage, so model loads fail with
 * "webgpu-unsupported" and nothing is persisted.
 *
 * `askWithHarness` is wrapped to record its options (the recipe tests read the plugins it gets); it
 * runs the real harness, with a scripted model in place of the server when `lab.scripted` is set.
 * Message ids are numbered (`u-test-1`, `a-test-2`…) so a test can name a reply to regenerate.
 */
import { createModelEngine } from "../demos/kit/engine";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AskOptions, AskResult, Plugin, ToolCall } from "keyhole-harness";
import { WEBLLM_PRESETS } from "keyhole-harness/webllm";
import { useStudioState, type StudioState } from "../src/hooks/useStudioState";
import { I18nProvider } from "../src/i18n/I18nProvider";
import type { Locale } from "../src/i18n/locales";

const lab = vi.hoisted(() => ({
  /** Options of every askWithHarness call, in order. */
  asks: [] as AskOptions[],
  /** Answer with a scripted model (one text reply) instead of the adapter the hook passes. */
  scripted: false,
  /** Every message id the hook created, in order. */
  messageIds: [] as string[],
  /** Results of the scripted runs, in order. */
  results: [] as AskResult[],
}));

vi.mock("keyhole-harness", async (importOriginal) => {
  const actual = await importOriginal<typeof import("keyhole-harness")>();
  const { scriptedModel } = await import("keyhole-harness/testing");
  return {
    ...actual,
    askWithHarness: (options: AskOptions) => {
      lab.asks.push(options);
      if (!lab.scripted) return actual.askWithHarness(options);
      const { model } = scriptedModel([{ text: "From the evidence above." }], { capabilities: options.model.capabilities });
      return actual.askWithHarness({ ...options, model }).then((result) => {
        lab.results.push(result);
        return result;
      });
    },
  };
});

vi.mock("../src/state/conversations", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/state/conversations")>();
  let next = 0;
  return {
    ...actual,
    createMessageId: (prefix: "u" | "a") => {
      next += 1;
      const id = `${prefix}-test-${next}`;
      lab.messageIds.push(id);
      return id;
    },
  };
});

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
  "appAdapter",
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
    expect(studio.appAdapter()).toBeNull();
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

  it("routes an app task through the selected Studio adapter without sending scripted inputs", async () => {
    const studio = renderStudio();
    studio.setBackendTab("demo");
    expect(studio.appAdapter()).toBeNull();
    studio.setOpenAiConfig({ presetId: "ollama", baseUrl: "http://localhost:11434/v1", model: "fixture", apiKey: "" });
    studio.setBackendTab("openai");
    const post = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({
      choices: [{ message: { role: "assistant", content: "accepted" }, finish_reason: "stop" }],
    }));
    try {
      const engine = createModelEngine({ kind: "server", label: "fixture", where: "localhost", adapter: studio.appAdapter()! });
      const result = await engine.run({ task: "example", system: "Classify", prompt: "sample", input: "script-only" });
      expect(result).toMatchObject({ engine: "server", text: "accepted" });
      expect(post).toHaveBeenCalledTimes(1);
      const [url, init] = post.mock.calls[0]!;
      expect(String(url)).toBe("http://localhost:11434/v1/chat/completions");
      expect(JSON.parse(String(init?.body))).toMatchObject({ model: "fixture" });
      expect(String(init?.body)).not.toContain("script-only");
    } finally {
      post.mockRestore();
    }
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

describe("recipe questions (pinned first steps)", () => {
  const PIN = { recipeId: "errors", documentId: "sample-prod-outage" };
  const QUESTION = "Summarize the errors in prod-outage.log";

  const pinnedOf = (options: AskOptions | undefined): Plugin | undefined =>
    options?.plugins?.find((plugin) => plugin.name === "pinned");

  async function firstCallsOf(options: AskOptions | undefined): Promise<ToolCall[] | null> {
    const plugin = pinnedOf(options);
    if (!plugin) return null;
    const hooks = await plugin.start({} as never);
    return hooks.firstCalls?.() ?? [];
  }

  const lastId = (prefix: "u" | "a"): string => {
    const id = lab.messageIds.filter((item) => item.startsWith(`${prefix}-`)).at(-1);
    if (!id) throw new Error(`no ${prefix} message yet`);
    return id;
  };

  /** A studio on an (unverified) local server, with the sample files attached to the new chat. */
  async function serverStudio(): Promise<StudioState> {
    const studio = renderStudio();
    await studio.handleLoadSamples();
    studio.setOpenAiConfig({ presetId: "ollama", baseUrl: "http://localhost:11434/v1", model: "qwen3:4b", apiKey: "" });
    studio.setBackendTab("openai");
    return studio;
  }

  it("Regenerate on a recipe answer runs the same first step again; Edit keeps it only for the same text", async () => {
    lab.scripted = true;
    try {
      const studio = await serverStudio();
      const start = lab.asks.length;
      const results = lab.results.length;
      expect(studio.handleSend(QUESTION, PIN)).toBe("sent");
      await waitForIdle(studio);
      // Code ran the search and the reads as turn 1; the model wrote the answer.
      expect(lab.results[results]?.steps.map((step) => [step.turn, step.name, step.error])).toEqual([
        [1, "search_document", undefined],
        [1, "read_document", undefined],
        [1, "read_document", undefined],
        [1, "read_document", undefined],
      ]);
      expect(studio.exportConversationMarkdown()).toContain("From the evidence above.");
      const first = lab.asks[start];
      const calls = await firstCallsOf(first);
      expect(calls?.[0]).toMatchObject({ id: "pinned_1", name: "search_document", args: { document_id: "sample-prod-outage", group_by: "shape" } });
      expect(calls?.every((call) => call.args.document_id === "sample-prod-outage")).toBe(true);
      expect(first?.maxTurns).toBe(3);
      // A pinned question makes its own first call: no skill's form (skillsRun).
      expect(first?.skills).toBe(false);

      const question = lastId("u");
      expect(studio.handleRegenerate(lastId("a"))).toBe("sent");
      await waitForIdle(studio);
      const again = lab.asks[start + 1];
      expect(await firstCallsOf(again)).toEqual(calls);
      expect(again?.maxTurns).toBe(3);

      // Resent as it was: the same first step. Changed: a plain question.
      expect(studio.handleEditAndResend(question, `  ${QUESTION} `)).toBe("sent");
      await waitForIdle(studio);
      expect(await firstCallsOf(lab.asks[start + 2])).toEqual(calls);
      expect(studio.handleEditAndResend(question, "Which service failed first?")).toBe("sent");
      await waitForIdle(studio);
      const plain = lab.asks[start + 3];
      expect(pinnedOf(plain)).toBeUndefined();
      expect(plain?.maxTurns).toBe(8);
      expect(plain?.skills).toBeUndefined();
      // And Regenerate of that plain answer stays plain.
      expect(studio.handleRegenerate(lastId("a"))).toBe("sent");
      await waitForIdle(studio);
      expect(pinnedOf(lab.asks[start + 4])).toBeUndefined();
      expect(lab.asks).toHaveLength(start + 5);
    } finally {
      lab.scripted = false;
    }
  }, SLOW);

  it("adds no plugin for a pin on a small inline file, nor for a malformed or unknown pin", async () => {
    lab.scripted = true;
    try {
      const studio = renderStudio();
      const note = await studio.handlePasteDocument("note.txt", "A short note about the release.");
      studio.setOpenAiConfig({ presetId: "ollama", baseUrl: "http://localhost:11434/v1", model: "qwen3:4b", apiKey: "" });
      studio.setBackendTab("openai");
      const start = lab.asks.length;
      expect(studio.handleSend("Outline note.txt", { recipeId: "outline", documentId: note })).toBe("sent");
      await waitForIdle(studio);
      expect(studio.handleSend("And again", { recipeId: "", documentId: note })).toBe("sent");
      await waitForIdle(studio);
      expect(studio.handleSend("Translate it", { recipeId: "translate", documentId: note })).toBe("sent");
      await waitForIdle(studio);
      for (const options of lab.asks.slice(start)) {
        // No extra plugin at all: one would switch the file tools on for the inline note.
        expect(options.plugins).toBeUndefined();
        expect(options.maxTurns).toBe(8);
      }
      expect(lab.asks).toHaveLength(start + 3);
    } finally {
      lab.scripted = false;
    }
  }, SLOW);

  it("leaves the pin out of the scripted demo, which answers from its script", async () => {
    const studio = renderStudio();
    await studio.handleLoadSamples();
    studio.setBackendTab("demo");
    const start = lab.asks.length;
    expect(studio.handleSend(QUESTION, PIN)).toBe("sent");
    await waitForIdle(studio);
    // The demo went through askWithHarness, once, without the pinned plugin.
    expect(lab.asks).toHaveLength(start + 1);
    expect(lab.asks[start]?.model.id).toMatch(/demo/i);
    expect(pinnedOf(lab.asks[start])).toBeUndefined();
    expect(lab.asks[start]?.maxTurns).toBe(8);
    // Nor a skill's form: the demo answers from its script (skillsRun).
    expect(lab.asks[start]?.skills).toBe(false);
    expect(studio.exportConversationMarkdown()).toContain(QUESTION);
  }, SLOW);

  it("sizes the tail read from the file's real last lines, so it reaches the last line whole", async () => {
    lab.scripted = true;
    try {
      const studio = renderStudio();
      // 560 short lines, then 30 long ones (a crash): by the mean line length, the read would be cut before the end.
      const text = [
        ...Array.from({ length: 560 }, (_, n) => `2026-12-09 10:00:00 INFO tick ${n}`),
        ...Array.from({ length: 30 }, (_, n) => `2026-12-09 11:00:00 ERROR worker crashed: ${"stack frame ".repeat(14)}(attempt ${n + 1} of 30)`),
      ].join("\n");
      const id = await studio.handlePasteDocument("crash.log", text);
      studio.setOpenAiConfig({ presetId: "ollama", baseUrl: "http://localhost:11434/v1", model: "qwen3:4b", apiKey: "" });
      studio.setBackendTab("openai");
      const start = lab.asks.length;
      const results = lab.results.length;
      expect(studio.handleSend("What happened at the end of crash.log?", { recipeId: "tail", documentId: id })).toBe("sent");
      await waitForIdle(studio);
      const calls = await firstCallsOf(lab.asks[start]);
      expect(calls).toHaveLength(1);
      expect(calls?.[0]).toMatchObject({ name: "read_document", args: { document_id: id, end_line: 590 } });
      expect(lab.asks[start]?.maxTurns).toBe(2);
      const [step] = lab.results[results]?.steps ?? [];
      expect(step?.error).toBeUndefined();
      // Whole: the tool did not have to cut it to fit its result, and it holds the last line.
      expect(step?.result?.note).toBeUndefined();
      expect(step?.result?.lines).toBe(`${calls?.[0]?.args.start_line}-590`);
      expect(String(step?.result?.content)).toContain("attempt 30 of 30");
    } finally {
      lab.scripted = false;
    }
  }, SLOW);
});
