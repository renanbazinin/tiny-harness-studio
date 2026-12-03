import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  askWithHarness,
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
} from "../harness";
import {
  checkWebGpuSupport,
  createDemoHarnessAdapter,
  createOpenAiAdapter,
  createWebLlmAdapter,
  DEFAULT_WEBLLM_MODEL,
  OPENAI_PROVIDER_PRESETS,
  type WebGpuSupport,
  type WebLlmAdapter,
  type WebLlmInitProgress,
} from "../adapters";
import { buildSampleFiles } from "../samples";
import { createJsSandboxTool } from "../sandbox";
import { buildCustomExtraTools } from "../sandbox/custom-tools";
import {
  DEFAULT_HARNESS_UI_CONFIG,
  type ChatUiMessage,
  type CustomToolSpec,
  type HarnessUiConfig,
  type ModelBackendTab,
  type OpenAiUiConfig,
  type UiMode,
} from "../state/types";
import type { ActiveToolCall } from "../components/ExecutionTimeline";
import type { LineJumpTarget } from "../components/DocumentHeatmap";
import type { VisualizerTab } from "../components/VisualizerPane";

const UI_MODE_STORAGE_KEY = "tiny-harness.ui-mode.v1";
const CONFIG_STORAGE_KEY = "tiny-harness.config.v1";
const CUSTOM_TOOLS_STORAGE_KEY = "tiny-harness.custom-tools.v1";

function safeReadStorage<T>(key: string, fallback: T): T {
  try {
    if (typeof window === "undefined" || !window.localStorage) return fallback;
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteStorage(key: string, value: unknown): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function useStudioState() {
  const storeRef = useRef<IndexedDbDocumentStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = new IndexedDbDocumentStore("tiny-harness-studio-v1");
  }
  const store = storeRef.current;

  const [uiMode, setUiMode] = useState<UiMode>(() => {
    const saved = safeReadStorage<string>(UI_MODE_STORAGE_KEY, "minimal");
    return saved === "nerd" ? "nerd" : "minimal";
  });

  const [vizTab, setVizTab] = useState<VisualizerTab>("timeline");
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Documents state
  const [documents, setDocuments] = useState<DocumentMeta[]>([]);
  const [storedDocsMap, setStoredDocsMap] = useState<Record<string, StoredDocument>>({});

  // Harness config state (default 5,000-token inline threshold)
  const [config, setConfig] = useState<HarnessUiConfig>(() => {
    const saved = safeReadStorage<Partial<HarnessUiConfig>>(CONFIG_STORAGE_KEY, {});
    return {
      ...DEFAULT_HARNESS_UI_CONFIG,
      ...saved,
    };
  });

  // Custom user-defined tools (Nerd Mode)
  const [customTools, setCustomTools] = useState<CustomToolSpec[]>(() =>
    safeReadStorage<CustomToolSpec[]>(CUSTOM_TOOLS_STORAGE_KEY, []),
  );

  useEffect(() => {
    safeWriteStorage(UI_MODE_STORAGE_KEY, uiMode);
  }, [uiMode]);

  useEffect(() => {
    safeWriteStorage(CONFIG_STORAGE_KEY, config);
  }, [config]);

  useEffect(() => {
    safeWriteStorage(CUSTOM_TOOLS_STORAGE_KEY, customTools);
  }, [customTools]);

  // Model backend state
  const [backendTab, setBackendTab] = useState<ModelBackendTab>("demo");
  const [webGpuSupport, setWebGpuSupport] = useState<WebGpuSupport | null>(null);
  const [selectedWebLlmModel, setSelectedWebLlmModelState] = useState<string>(DEFAULT_WEBLLM_MODEL);
  const [webLlmStatus, setWebLlmStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [webLlmProgress, setWebLlmProgress] = useState<WebLlmInitProgress | null>(null);
  const [webLlmError, setWebLlmError] = useState<string | null>(null);
  const webLlmAdapterRef = useRef<WebLlmAdapter | null>(null);

  const setSelectedWebLlmModel = useCallback((modelId: string) => {
    setSelectedWebLlmModelState(modelId);
    setWebLlmError(null);
    if (webLlmAdapterRef.current && webLlmAdapterRef.current.getModelId() !== modelId) {
      setWebLlmStatus("idle");
    }
  }, []);

  const defaultOpenAi = OPENAI_PROVIDER_PRESETS[0]!;
  const [openAiConfig, setOpenAiConfig] = useState<OpenAiUiConfig>({
    presetId: defaultOpenAi.id,
    baseUrl: defaultOpenAi.baseUrl,
    model: defaultOpenAi.defaultModel,
    apiKey: "",
  });

  // Chat & Live Run state
  const [messages, setMessages] = useState<ChatUiMessage[]>([]);
  const [inputText, setInputText] = useState("");
  const [isRunning, setIsRunning] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  // Visualizer state
  const [events, setEvents] = useState<HarnessEvent[]>([]);
  const [steps, setSteps] = useState<ToolStepRecord[]>([]);
  const [activeCalls, setActiveCalls] = useState<ActiveToolCall[]>([]);
  const [snapshots, setSnapshots] = useState<TurnBudgetSnapshot[]>([]);
  const [coverage, setCoverage] = useState<CoverageMap>({});
  const [lastResult, setLastResult] = useState<AskResult | null>(null);
  const [jumpTarget, setJumpTarget] = useState<LineJumpTarget | null>(null);

  // Load persisted docs & check WebGPU on startup
  useEffect(() => {
    let cancelled = false;
    checkWebGpuSupport().then((support) => {
      if (!cancelled) setWebGpuSupport(support);
    });

    (async () => {
      const metas = await store.list();
      if (cancelled) return;
      const loadedMap: Record<string, StoredDocument> = {};
      for (const m of metas) {
        const full = await store.get(m.id);
        if (full) loadedMap[m.id] = full;
      }
      if (!cancelled) {
        setDocuments(metas);
        setStoredDocsMap(loadedMap);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [store]);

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

  // Dynamically re-plan whenever threshold, context window, or loaded docs change
  const livePlan = useMemo(() => {
    if (documents.length === 0) return null;
    const docsForPlan: Array<StoredDocument | DocumentMeta> = documents.map(
      (m) => storedDocsMap[m.id] ?? m,
    );
    return planDocuments(docsForPlan, resolvedBudget);
  }, [documents, storedDocsMap, resolvedBudget]);

  // Document ingestion handlers
  const refreshDocsFromStore = useCallback(async () => {
    const metas = await store.list();
    setDocuments(metas);
  }, [store]);

  const handleUploadFiles = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files);
      const added: Record<string, StoredDocument> = {};
      for (const file of list) {
        const doc = await ingestDocument({
          name: file.name,
          mimeType: file.type || undefined,
          file,
        });
        await store.put(doc);
        added[doc.meta.id] = doc;
      }
      setStoredDocsMap((prev) => ({ ...prev, ...added }));
      await refreshDocsFromStore();
    },
    [store, refreshDocsFromStore],
  );

  const handlePasteDocument = useCallback(
    async (name: string, text: string) => {
      const doc = await ingestDocument({ name, text });
      await store.put(doc);
      setStoredDocsMap((prev) => ({ ...prev, [doc.meta.id]: doc }));
      await refreshDocsFromStore();
    },
    [store, refreshDocsFromStore],
  );

  const handleLoadSamples = useCallback(async () => {
    const samples = buildSampleFiles();
    const added: Record<string, StoredDocument> = {};
    for (const sample of samples) {
      const doc = await ingestDocument({
        id: sample.id,
        name: sample.name,
        mimeType: sample.mimeType,
        text: sample.text,
      });
      await store.put(doc);
      added[doc.meta.id] = doc;
    }
    setStoredDocsMap((prev) => ({ ...prev, ...added }));
    await refreshDocsFromStore();
  }, [store, refreshDocsFromStore]);

  const handleDeleteDocument = useCallback(
    async (id: string) => {
      await store.delete(id);
      setStoredDocsMap((prev) => {
        const copy = { ...prev };
        delete copy[id];
        return copy;
      });
      await refreshDocsFromStore();
    },
    [store, refreshDocsFromStore],
  );

  const handleClearDocuments = useCallback(async () => {
    await store.clear();
    setStoredDocsMap({});
    setDocuments([]);
    setCoverage({});
  }, [store]);

  // WebLLM lifecycle
  const showThinkingRef = useRef(config.showThinking);
  useEffect(() => {
    showThinkingRef.current = config.showThinking;
    webLlmAdapterRef.current?.setEnableThinking(config.showThinking);
  }, [config.showThinking]);

  const handleLoadWebLlm = useCallback(async () => {
    setWebLlmError(null);
    setWebLlmStatus("loading");
    setWebLlmProgress({ progress: 0, timeElapsed: 0, text: "Initializing WebGPU worker..." });

    try {
      if (webLlmAdapterRef.current) {
        await webLlmAdapterRef.current.unload();
      }
      const adapter = createWebLlmAdapter({
        modelId: selectedWebLlmModel,
        contextTokens: config.contextTokens,
        enableThinking: showThinkingRef.current,
        initProgressCallback: (p) => setWebLlmProgress(p),
      });
      await adapter.load();
      adapter.setEnableThinking(showThinkingRef.current);
      webLlmAdapterRef.current = adapter;
      setWebLlmStatus("ready");
    } catch (err) {
      setWebLlmStatus("error");
      setWebLlmError(err instanceof Error ? err.message : String(err));
    }
  }, [selectedWebLlmModel, config.contextTokens]);

  const handleUnloadWebLlm = useCallback(async () => {
    if (webLlmAdapterRef.current) {
      await webLlmAdapterRef.current.unload();
      webLlmAdapterRef.current = null;
    }
    setWebLlmStatus("idle");
    setWebLlmProgress(null);
  }, []);

  const activeModelLabel = useMemo(() => {
    if (backendTab === "demo") return "Instant Demo Simulator";
    if (backendTab === "webgpu") {
      return webLlmStatus === "ready"
        ? `${selectedWebLlmModel} (WebGPU)`
        : `${selectedWebLlmModel} (Not Loaded)`;
    }
    return `${openAiConfig.model || "local-model"} (${openAiConfig.presetId})`;
  }, [backendTab, webLlmStatus, selectedWebLlmModel, openAiConfig]);

  const resolveActiveModel = useCallback(async (): Promise<ModelAdapter> => {
    if (backendTab === "demo") {
      return createDemoHarnessAdapter({ contextTokens: config.contextTokens });
    }
    if (backendTab === "webgpu") {
      if (
        !webLlmAdapterRef.current ||
        !webLlmAdapterRef.current.isLoaded() ||
        webLlmAdapterRef.current.getModelId() !== selectedWebLlmModel
      ) {
        throw new Error(
          `WebGPU model "${selectedWebLlmModel}" is not loaded yet. Open Settings or WebGPU runtime and click "Load Model".`,
        );
      }
      webLlmAdapterRef.current.setEnableThinking(config.showThinking);
      return webLlmAdapterRef.current;
    }
    if (!openAiConfig.baseUrl.trim() || !openAiConfig.model.trim()) {
      throw new Error("Please configure Endpoint URL and Model ID in Local / API settings.");
    }
    return createOpenAiAdapter({
      baseUrl: openAiConfig.baseUrl.trim(),
      model: openAiConfig.model.trim(),
      apiKey: openAiConfig.apiKey.trim() || undefined,
      contextTokens: config.contextTokens,
      enableThinking: config.showThinking,
    });
  }, [backendTab, config.contextTokens, config.showThinking, selectedWebLlmModel, openAiConfig]);

  const handleStop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const handleClearChat = useCallback(() => {
    setMessages([]);
    setEvents([]);
    setSteps([]);
    setActiveCalls([]);
    setSnapshots([]);
    setCoverage({});
    setLastResult(null);
  }, []);

  const handleSend = useCallback(
    async (promptOverride?: string) => {
      const prompt = (promptOverride ?? inputText).trim();
      if (!prompt || isRunning) return;

      if (!promptOverride) setInputText("");

      const userMsgId = `u-${Date.now()}`;
      const assistantMsgId = `a-${Date.now() + 1}`;

      const priorHistory: ChatMessage[] = messages
        .filter((m) => !m.error && m.text.trim().length > 0)
        .map((m) => ({
          role: m.role,
          text: m.text,
        }));

      setMessages((prev) => [
        ...prev,
        { id: userMsgId, role: "user", text: prompt },
        {
          id: assistantMsgId,
          role: "assistant",
          text: "",
          streaming: true,
          bypassed: config.bypassHarness,
        },
      ]);

      setEvents([]);
      setSteps([]);
      setActiveCalls([]);
      setSnapshots([]);
      setIsRunning(true);

      const controller = new AbortController();
      abortRef.current = controller;

      let streamedText = "";
      let streamedThinking = "";
      let needsThinkSeparator = false;
      let flushTimer: ReturnType<typeof setTimeout> | null = null;
      const flushStreamedText = () => {
        if (flushTimer !== null) {
          clearTimeout(flushTimer);
          flushTimer = null;
        }
        const snapshot = streamedText;
        const thinkingSnapshot = streamedThinking;
        const activelyThinking = Boolean(thinkingSnapshot) && !snapshot;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  text: snapshot,
                  ...(thinkingSnapshot ? { thinking: thinkingSnapshot, isThinking: activelyThinking } : {}),
                }
              : m,
          ),
        );
      };

      try {
        const model = await resolveActiveModel();
        const extraTools = [
          ...(config.jsSandboxEnabled ? [createJsSandboxTool()] : []),
          ...buildCustomExtraTools(customTools),
        ];

        const result = await askWithHarness({
          store,
          model,
          documentIds: documents.map((d) => d.id),
          messages: [...priorHistory, { role: "user", text: prompt }],
          system: config.customSystemPrompt.trim() || undefined,
          budget: {
            inlineTokens: config.inlineTokens,
            contextTokens: config.contextTokens,
            reservedTokens: Math.min(config.reservedTokens, Math.max(512, config.contextTokens - 1024)),
            toolResultCharacters: config.toolResultCharacters,
          },
          maxTurns: config.maxTurns,
          keepFullRounds: config.keepFullRounds,
          wholeDocumentAnalysis: config.wholeDocumentAnalysis,
          limits: {
            callsPerTurn: config.callsPerTurn,
          },
          extraTools: extraTools.length > 0 ? extraTools : undefined,
          bypassHarness: config.bypassHarness,
          signal: controller.signal,
          onThinking: config.showThinking
            ? (delta) => {
                if (needsThinkSeparator && !streamedThinking.endsWith("\n")) {
                  streamedThinking += "\n\n";
                }
                needsThinkSeparator = false;
                streamedThinking += delta;
                if (flushTimer === null) {
                  flushTimer = setTimeout(flushStreamedText, 40);
                }
              }
            : undefined,
          onText: (delta) => {
            streamedText += delta;
            if (flushTimer === null) {
              flushTimer = setTimeout(flushStreamedText, 40);
            }
          },
          onEvent: (ev) => {
            if (ev.type === "text_delta" || ev.type === "thinking_delta") return;
            setEvents((prev) => [...prev, ev]);

            if (ev.type === "token_budget") {
              setSnapshots((prev) => [...prev, ev.snapshot]);
            } else if (ev.type === "tool_call_start") {
              if (streamedThinking.trim()) {
                needsThinkSeparator = true;
              }
              if (streamedText) {
                streamedText = "";
                flushStreamedText();
              }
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
          },
        });

        if (flushTimer !== null) {
          clearTimeout(flushTimer);
          flushTimer = null;
        }
        const finalThinking = config.showThinking ? (result.thinking || streamedThinking) : "";
        setLastResult(result);
        setCoverage(result.coverage);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  text: result.text || streamedText,
                  ...(finalThinking ? { thinking: finalThinking } : {}),
                  isThinking: false,
                  streaming: false,
                  toolSteps: result.steps,
                  citations: result.citations,
                  bypassed: result.bypassed,
                  savingsPercent: result.savingsPercent,
                  finalSentTokens: result.finalSentTokens,
                  rawDocumentsTokens: result.rawDocumentsTokens,
                }
              : m,
          ),
        );
      } catch (err) {
        if (flushTimer !== null) {
          clearTimeout(flushTimer);
          flushTimer = null;
        }
        const message =
          err instanceof DOMException && err.name === "AbortError"
            ? "Generation stopped by user."
            : err instanceof Error
              ? err.message
              : String(err);

        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  text: streamedText,
                  ...(streamedThinking && config.showThinking ? { thinking: streamedThinking } : {}),
                  isThinking: false,
                  streaming: false,
                  error: message,
                }
              : m,
          ),
        );
      } finally {
        setIsRunning(false);
        setActiveCalls([]);
        abortRef.current = null;
      }
    },
    [inputText, isRunning, documents, messages, config, customTools, resolveActiveModel, store],
  );

  const handleJumpToCitation = useCallback(
    (target: { documentName: string; line: number; endLine?: number }) => {
      setJumpTarget({
        documentName: target.documentName,
        line: target.line,
        endLine: target.endLine,
        nonce: Date.now(),
      });
      setVizTab("heatmap");
      setUiMode("nerd");
    },
    [],
  );

  // Custom tools management
  const addCustomTool = useCallback((tool: Omit<CustomToolSpec, "id">) => {
    const id = `ct-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setCustomTools((prev) => [...prev, { ...tool, id }]);
  }, []);

  const toggleCustomTool = useCallback((id: string) => {
    setCustomTools((prev) =>
      prev.map((t) => (t.id === id ? { ...t, enabled: !t.enabled } : t)),
    );
  }, []);

  const deleteCustomTool = useCallback((id: string) => {
    setCustomTools((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const handleResetConfig = useCallback(() => {
    setConfig(DEFAULT_HARNESS_UI_CONFIG);
  }, []);

  const handleExportConfigJson = useCallback(() => {
    return JSON.stringify(
      {
        version: 1,
        config,
        customTools,
        backendTab,
        selectedWebLlmModel,
        openAiConfig: { ...openAiConfig, apiKey: "" },
      },
      null,
      2,
    );
  }, [config, customTools, backendTab, selectedWebLlmModel, openAiConfig]);

  const handleImportConfigJson = useCallback((rawJson: string): { ok: boolean; error?: string } => {
    try {
      const parsed = JSON.parse(rawJson) as {
        config?: Partial<HarnessUiConfig>;
        customTools?: CustomToolSpec[];
      };
      if (parsed.config && typeof parsed.config === "object") {
        setConfig((prev) => ({ ...prev, ...parsed.config }));
      }
      if (Array.isArray(parsed.customTools)) {
        setCustomTools(parsed.customTools);
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }, []);

  return {
    store,
    uiMode,
    setUiMode,
    vizTab,
    setVizTab,
    settingsOpen,
    setSettingsOpen,
    documents,
    storedDocsMap,
    config,
    setConfig,
    customTools,
    addCustomTool,
    toggleCustomTool,
    deleteCustomTool,
    backendTab,
    setBackendTab,
    webGpuSupport,
    selectedWebLlmModel,
    setSelectedWebLlmModel,
    webLlmStatus,
    webLlmProgress,
    webLlmError,
    handleLoadWebLlm,
    handleUnloadWebLlm,
    openAiConfig,
    setOpenAiConfig,
    activeModelLabel,
    resolvedBudget,
    livePlan,
    messages,
    inputText,
    setInputText,
    isRunning,
    events,
    steps,
    activeCalls,
    snapshots,
    coverage,
    lastResult,
    jumpTarget,
    handleUploadFiles,
    handlePasteDocument,
    handleLoadSamples,
    handleDeleteDocument,
    handleClearDocuments,
    handleSend,
    handleStop,
    handleClearChat,
    handleJumpToCitation,
    handleResetConfig,
    handleExportConfigJson,
    handleImportConfigJson,
  };
}

export type StudioState = ReturnType<typeof useStudioState>;
