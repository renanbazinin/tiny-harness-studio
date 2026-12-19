/**
 * The page's engines: the scripted one (always there), a WebGPU model once loaded, and a local
 * server once connected. One of them is active. The provider sits above the router, so a loaded
 * model stays loaded when the visitor moves between demos.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { createOpenAiAdapter, listOpenAiModels } from "keyhole-harness/openai";
import {
  checkWebGpuSupport,
  classifyLoadError,
  createWebLlmAdapter,
  getWebLlmPreset,
  isAbortError,
  parseWebLlmProgressText,
  presetAvailability,
  type WebGpuSupport,
  type WebLlmAdapter,
} from "keyhole-harness/webllm";
import {
  createModelEngine,
  createScriptedEngine,
  type Engine,
  type EngineKind,
  type EngineStats,
  type ScriptedBrain,
} from "./engine.js";

export type ServerConfig = { baseUrl: string; model: string; apiKey?: string };

export type LoadState = { presetId: string; label: string; fraction: number };

export type EngineApi = {
  /** The active engine. */
  engine: Engine;
  scripted: Engine;
  gpuEngine: Engine | null;
  serverEngine: Engine | null;
  /** The preset id of the loaded WebGPU model, when there is one. */
  gpuPresetId: string | null;
  serverConfig: ServerConfig | null;
  /** null while the probe runs. */
  webgpu: WebGpuSupport | null;
  loading: LoadState | null;
  error: string | null;
  activate(kind: EngineKind): void;
  loadWebGpu(presetId: string): Promise<void>;
  cancelLoad(): void;
  unloadWebGpu(): Promise<void>;
  /** Lists the server's models; an empty list with `error` when it cannot be reached. */
  listServerModels(baseUrl: string, apiKey?: string): Promise<{ models: string[]; error?: string }>;
  connectServer(config: ServerConfig): void;
  setBrain(brain: ScriptedBrain | undefined): void;
};

const EngineContext = createContext<EngineApi | null>(null);

// Studio owns its model lifecycle. Apps only need the active engine and their
// per-app scripted fallback, independent of which picker supplied the model.
const Session = createContext<Pick<EngineApi, "engine" | "setBrain"> | null>(null);
export function useAppSession() {
  const session = useContext(Session);
  if (!session) throw new Error("Missing app engine");
  return session;
}

export function StudioSession({ model, children }: { model: Engine | null; children: ReactNode }) {
  const brain = useRef<ScriptedBrain | undefined>(undefined);
  const scripted = useMemo(() => createScriptedEngine({ brain: () => brain.current, delayMs: () => 20 }), []);
  const setBrain = useCallback((next: ScriptedBrain | undefined) => { brain.current = next; }, []);
  return <Session.Provider value={{ engine: model ?? scripted, setBrain }}>{children}</Session.Provider>;
}

const SERVER_KEY = "keyhole-demos.server.v1";

function savedServer(): ServerConfig | null {
  try {
    const raw = window.localStorage.getItem(SERVER_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<ServerConfig>;
    return typeof value.baseUrl === "string" && typeof value.model === "string"
      ? { baseUrl: value.baseUrl, model: value.model }
      : null;
  } catch {
    return null;
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

const LOAD_ERRORS: Record<string, string> = {
  "webgpu-unsupported": "This browser has no usable WebGPU.",
  "shader-f16-unsupported": "This GPU cannot run this build of the model.",
  "out-of-memory": "The GPU ran out of memory. Try a smaller model.",
  "device-lost": "The GPU stopped answering. Try again, or try a smaller model.",
  network: "The download broke off. The parts already saved are kept: try again.",
  unreachable: "The model server could not be reached. Check the connection.",
  "storage-full": "The browser's storage is full.",
  "worker-failed": "The model's worker could not start.",
  "app-updated": "This page is out of date. Reload it.",
  unknown: "The model could not be loaded.",
};

export function EngineProvider({ children }: { children: ReactNode }) {
  const brainRef = useRef<ScriptedBrain | undefined>(undefined);
  const scripted = useMemo(
    () => createScriptedEngine({ brain: () => brainRef.current, delayMs: () => 20 }),
    [],
  );
  const [active, setActive] = useState<EngineKind>("scripted");
  const [gpuEngine, setGpuEngine] = useState<Engine | null>(null);
  const [gpuPresetId, setGpuPresetId] = useState<string | null>(null);
  const [serverEngine, setServerEngine] = useState<Engine | null>(null);
  const [serverConfig, setServerConfig] = useState<ServerConfig | null>(null);
  const [webgpu, setWebgpu] = useState<WebGpuSupport | null>(null);
  const [loading, setLoading] = useState<LoadState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const gpuAdapter = useRef<WebLlmAdapter | null>(null);
  const loadAbort = useRef<AbortController | null>(null);

  useEffect(() => {
    let live = true;
    void checkWebGpuSupport().then((support) => {
      if (live) setWebgpu(support);
    });
    setServerConfig(savedServer());
    return () => {
      live = false;
    };
  }, []);

  const unloadWebGpu = useCallback(async () => {
    loadAbort.current?.abort();
    const adapter = gpuAdapter.current;
    gpuAdapter.current = null;
    setGpuEngine(null);
    setGpuPresetId(null);
    setActive((kind) => (kind === "webgpu" ? "scripted" : kind));
    if (adapter) await adapter.unload();
  }, []);

  const loadWebGpu = useCallback(
    async (presetId: string) => {
      const preset = getWebLlmPreset(presetId);
      if (!preset) return;
      const availability = presetAvailability(preset, webgpu);
      if (!availability.ok) {
        setError(
          availability.reason === "checking"
            ? "Still checking the GPU. Try again in a moment."
            : availability.reason === "no-f16"
              ? LOAD_ERRORS["shader-f16-unsupported"]!
              : LOAD_ERRORS["webgpu-unsupported"]!,
        );
        return;
      }
      await unloadWebGpu();
      const controller = new AbortController();
      loadAbort.current = controller;
      setError(null);
      setLoading({ presetId, label: "Starting", fraction: 0 });
      const adapter = createWebLlmAdapter({
        modelId: availability.loadId,
        // The demos' jobs are small and exact: no thinking.
        enableThinking: false,
        initProgressCallback: (report) => {
          if (loadAbort.current !== controller) return;
          setLoading({
            presetId,
            label: parseWebLlmProgressText(report.text).label,
            fraction: Math.max(0, Math.min(1, report.progress)),
          });
        },
      });
      try {
        await adapter.load(controller.signal);
        gpuAdapter.current = adapter;
        setGpuEngine(
          createModelEngine({ kind: "webgpu", label: preset.shortName, where: "in this tab", adapter }),
        );
        setGpuPresetId(presetId);
        setActive("webgpu");
      } catch (err) {
        if (!isAbortError(err)) {
          const coded = classifyLoadError(err);
          setError(`${LOAD_ERRORS[coded.code] ?? LOAD_ERRORS.unknown}${coded.detail ? ` (${coded.detail})` : ""}`);
        }
        void adapter.unload();
      } finally {
        if (loadAbort.current === controller) {
          loadAbort.current = null;
          setLoading(null);
        }
      }
    },
    [unloadWebGpu, webgpu],
  );

  const cancelLoad = useCallback(() => {
    loadAbort.current?.abort();
  }, []);

  const listServerModels = useCallback(async (baseUrl: string, apiKey?: string) => {
    const listed = await listOpenAiModels({ baseUrl, ...(apiKey ? { apiKey } : {}), timeoutMs: 6000 });
    if (listed.ok) return { models: listed.models };
    const why =
      listed.code === "unreachable"
        ? "No answer. Is the server running, and does it allow this page's origin?"
        : listed.code === "not-found"
          ? "Not found. The address usually ends in /v1."
          : listed.code === "unauthorized"
            ? "The server refused the key."
            : listed.code === "timeout"
              ? "The server took too long to answer."
              : "The server's answer was not a model list.";
    return { models: [], error: why };
  }, []);

  const connectServer = useCallback((config: ServerConfig) => {
    const adapter = createOpenAiAdapter({
      baseUrl: config.baseUrl,
      model: config.model,
      contextTokens: 8192,
      enableThinking: false,
      ...(config.apiKey ? { apiKey: config.apiKey } : {}),
    });
    setServerEngine(
      createModelEngine({ kind: "server", label: config.model, where: hostOf(config.baseUrl), adapter }),
    );
    // The key stays in memory only.
    setServerConfig({ baseUrl: config.baseUrl, model: config.model });
    try {
      window.localStorage.setItem(SERVER_KEY, JSON.stringify({ baseUrl: config.baseUrl, model: config.model }));
    } catch {
      // Private mode: the choice lasts for this visit.
    }
    setError(null);
    setActive("server");
  }, []);

  const activate = useCallback(
    (kind: EngineKind) => {
      if (kind === "webgpu" && !gpuEngine) return;
      if (kind === "server" && !serverEngine) return;
      setActive(kind);
    },
    [gpuEngine, serverEngine],
  );

  const setBrain = useCallback((brain: ScriptedBrain | undefined) => {
    brainRef.current = brain;
  }, []);

  const engine =
    active === "webgpu" && gpuEngine ? gpuEngine : active === "server" && serverEngine ? serverEngine : scripted;

  const api = useMemo<EngineApi>(
    () => ({
      engine,
      scripted,
      gpuEngine,
      serverEngine,
      gpuPresetId,
      serverConfig,
      webgpu,
      loading,
      error,
      activate,
      loadWebGpu,
      cancelLoad,
      unloadWebGpu,
      listServerModels,
      connectServer,
      setBrain,
    }),
    [
      engine,
      scripted,
      gpuEngine,
      serverEngine,
      gpuPresetId,
      serverConfig,
      webgpu,
      loading,
      error,
      activate,
      loadWebGpu,
      cancelLoad,
      unloadWebGpu,
      listServerModels,
      connectServer,
      setBrain,
    ],
  );

  return <EngineContext.Provider value={api}><Session.Provider value={api}>{children}</Session.Provider></EngineContext.Provider>;
}

export function useEngineApi(): EngineApi {
  const api = useContext(EngineContext);
  if (!api) throw new Error("useEngineApi needs an EngineProvider above it.");
  return api;
}

/**
 * The active engine, for a demo. `brain` is the demo's scripted stand-in: it answers while the
 * scripted engine is active, and is dropped when the demo leaves the page.
 */
export function useDemoEngine(brain: ScriptedBrain): Engine {
  const api = useAppSession();
  const { setBrain } = api;
  // Set during render too, so that an effect of the demo that runs a job at once finds the brain.
  setBrain(brain);
  useLayoutEffect(() => {
    setBrain(brain);
    return () => setBrain(undefined);
  }, [brain, setBrain]);
  return api.engine;
}

/** The active engine's live counters. */
export function useEngineStats(engine: Engine): EngineStats {
  return useSyncExternalStore(engine.subscribe, engine.getStats, engine.getStats);
}
