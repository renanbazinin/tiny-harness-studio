/**
 * State-hook regression tests that need effects and re-renders: the hook is mounted with
 * react-dom/client into a minimal fake DOM (the probe component renders nothing, so no DOM node is
 * ever created). `window.localStorage` is an in-memory store shared by the whole file (the
 * conversation store binds to it once) and cleared before every test. The adapters module is
 * mocked: a fake in-browser engine, the WebGPU check, the cache probe and cache deletion, and the
 * loader of the demo's code (the real one unless a test sets `lab.state.demoLoad`).
 *
 * Covers: the per-tab crash guard (heartbeat, other tabs, pagehide, the crashed load's preset),
 * the queued prompt's preset, a GPU device lost under a reply, choosing the loaded model again
 * during a switch, load-progress hints from the build that really loads, loads waiting for a
 * running cache deletion, files read while the draft's first send creates its chat, the queued
 * prompt when the backend changes, the failed preset, the code of a fetch failure before or after
 * weights arrived, what a shader-f16 failure teaches, another tab's load, the report of files that
 * could not be added, spreadsheet exports converted on upload, the Think setting while a reply
 * runs, and the demo's code loaded on demand.
 * Code a newer deploy removed (the engine's, the demo's) marks the page out of date, but not code
 * the browser could not fetch offline; the flag is page-wide, so it is reset after every test.
 */
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWebLlmAdapter, WebLlmLoadError } from "../src/adapters";
import { createWebLlmAdapter as createRealWebLlmAdapter } from "keyhole-harness/webllm";
import type { DemoAdapterFactory, DemoAdapterOptions } from "../src/adapters/demo-loader";
import {
  LOAD_GUARD_BEAT_MS,
  LOAD_GUARD_STALE_MS,
  LOAD_GUARD_STORAGE_KEY,
  parseLoadGuard,
  serializeLoadGuard,
  UploadError,
} from "../src/hooks/studioLogic";
import { ModelRequestError } from "keyhole-harness";
import { useStudioState, type StudioState } from "../src/hooks/useStudioState";
import { isAppUpdated, resetAppUpdate } from "../src/lib/appUpdate";
import { stubOnLine } from "./helpers/offline";

const lab = vi.hoisted(() => {
  type Gate = { promise: Promise<void>; open: () => void };
  function gate(): Gate {
    let open: () => void = () => undefined;
    const promise = new Promise<void>((resolve) => {
      open = resolve;
    });
    return { promise, open };
  }
  function abortError(): DOMException {
    return new DOMException("Aborted", "AbortError");
  }
  function waitOrAbort(until: Promise<void>, signal: AbortSignal | undefined): Promise<void> {
    if (signal?.aborted) return Promise.reject(abortError());
    return new Promise<void>((resolve, reject) => {
      const onAbort = (): void => reject(abortError());
      signal?.addEventListener("abort", onAbort, { once: true });
      void until.then(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      });
    });
  }

  type Support = { supported: boolean; hasShaderF16?: boolean; reason?: string };
  const state = {
    /** load:<id>, ready:<id>, send:<id>, unload:<id>, delete:<id>, deleted:<id>, caches-delete, caches-deleted. */
    log: [] as string[],
    support: null as null | (() => Promise<Support>),
    loadGate: null as Gate | null,
    deleteGate: null as Gate | null,
    /** Thrown by the next loads once their gate opens (null = load normally). */
    loadError: null as null | (() => unknown),
    /** Progress texts the next loads report (as WebLLM would) once their gate opens. */
    loadReports: [] as string[],
    /** Thrown by the next sends (null = answer normally). */
    sendError: null as null | (() => unknown),
    /** Holds every send until it opens (null = answer at once). */
    sendGate: null as Gate | null,
    /** Every value passed to the engine's setEnableThinking, in order. */
    thinking: [] as boolean[],
    probe: {} as Record<string, { cached: boolean; bytes?: number; partialBytes?: number; totalBytes?: number }>,
    /** Loads the demo's code for new demo adapters (null = the real dynamic import). */
    demoLoad: null as null | (() => Promise<unknown>),
  };

  /** `switchesThinkingOff`: as the real adapter says it, for the model's id. */
  function createFakeAdapter(
    options: { modelId?: string; initProgressCallback?: (report: unknown) => void },
    switchesThinkingOff: boolean,
  ) {
    const modelId = options.modelId ?? "fake-model";
    let loaded = false;
    return {
      id: modelId,
      name: modelId,
      capabilities: { contextTokens: 4096, supportsTools: true, supportsStreaming: true, switchesThinkingOff },
      async load(signal?: AbortSignal): Promise<void> {
        state.log.push(`load:${modelId}`);
        if (state.loadGate) await waitOrAbort(state.loadGate.promise, signal);
        else if (signal?.aborted) throw abortError();
        for (const text of state.loadReports) options.initProgressCallback?.({ progress: 0, timeElapsed: 0, text });
        if (state.loadError) throw state.loadError();
        loaded = true;
        state.log.push(`ready:${modelId}`);
      },
      async unload(): Promise<void> {
        state.log.push(`unload:${modelId}`);
        loaded = false;
      },
      isLoaded: (): boolean => loaded,
      getModelId: (): string => modelId,
      setEnableThinking: (enabled: boolean): void => {
        state.thinking.push(enabled);
      },
      async send(_request: unknown, hooks?: { onText?: (delta: string) => void; signal?: AbortSignal }) {
        state.log.push(`send:${modelId}`);
        if (state.sendGate) await waitOrAbort(state.sendGate.promise, hooks?.signal);
        if (state.sendError) throw state.sendError();
        const text = "The fake in-browser model answers.";
        hooks?.onText?.(text);
        return { text, calls: [], finishReason: "stop" };
      },
    };
  }

  function reset(): void {
    state.log = [];
    state.support = null;
    state.loadGate = null;
    state.deleteGate = null;
    state.loadError = null;
    state.loadReports = [];
    state.sendError = null;
    state.sendGate = null;
    state.thinking = [];
    state.probe = {};
    state.demoLoad = null;
  }

  return { gate, state, createFakeAdapter, reset };
});

vi.mock("../src/adapters", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/adapters")>();
  const demo = await import("../src/adapters/demo-loader");
  return {
    ...actual,
    createDemoHarnessAdapter: (options?: DemoAdapterOptions) =>
      demo.createLazyDemoAdapter(options, () =>
        lab.state.demoLoad ? (lab.state.demoLoad() as Promise<DemoAdapterFactory>) : demo.loadDemoAdapterFactory(),
      ),
    checkWebGpuSupport: () => (lab.state.support ? lab.state.support() : Promise.resolve({ supported: true, hasShaderF16: true })),
    // As the real adapter, it switches thinking off only for a thinking model's id.
    createWebLlmAdapter: (options: { modelId?: string } = {}) =>
      lab.createFakeAdapter(options, actual.isThinkingModelId(options.modelId ?? "fake-model")),
    probeModelCache: async (ids: readonly string[]) => {
      const out: Record<string, unknown> = {};
      for (const id of ids) out[id] = lab.state.probe[id] ?? { cached: false };
      return out;
    },
    listOpenAiModels: async () => ({ ok: true, models: ["llama3.2"] }),
    deleteModelFromCache: async (modelId: string) => {
      lab.state.log.push(`delete:${modelId}`);
      if (lab.state.deleteGate) await lab.state.deleteGate.promise;
      lab.state.log.push(`deleted:${modelId}`);
    },
  };
});

const PRESET = "gemma3-1b-it-q4f16_1-MLC";
const OTHER = "Qwen3.5-0.8B-q4f16_1-MLC";
/** A thinking model (Qwen 3.5). */
const THINKING_PRESET = OTHER;
const OTHER_F32 = "Qwen3.5-0.8B-q4f32_1-MLC";
const GEMMA2 = "gemma-2-2b-it-q4f16_1-MLC";
const GEMMA2_F32 = "gemma-2-2b-it-q4f32_1-MLC";
const LAST_LOADED_KEY = "tiny-harness.last-loaded-model.v1";
const SLOW = 20_000;

// ---------------------------------------------------------------------------
// Fake DOM
// ---------------------------------------------------------------------------

/** In-memory Web Storage (shared by the file: the conversation store binds to it once). */
class MemoryStorage {
  private readonly map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  clear(): void {
    this.map.clear();
  }
}

const storage = new MemoryStorage();
const sessionStore = new MemoryStorage();

type Listener = (event: unknown) => void;

class FakeWindow {
  readonly localStorage = storage;
  readonly sessionStorage = sessionStore;
  readonly event = undefined;
  readonly HTMLIFrameElement = class {};
  readonly location = { origin: "http://localhost" };
  private readonly listeners = new Map<string, Set<Listener>>();
  constructor(readonly document: FakeDocument) {}
  matchMedia(): { matches: boolean; addEventListener: () => void; removeEventListener: () => void } {
    return { matches: false, addEventListener: () => undefined, removeEventListener: () => undefined };
  }
  addEventListener(type: string, listener: Listener): void {
    const set = this.listeners.get(type) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(type, set);
  }
  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }
  dispatch(type: string, event: unknown): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
  }
  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

class FakeDocument {
  readonly nodeType = 9;
  readonly activeElement = null;
  readonly body = null;
  readonly visibilityState = "visible";
  readonly documentElement = { lang: "", dir: "" };
  defaultView: FakeWindow | null = null;
  addEventListener(): void {}
  removeEventListener(): void {}
}

function installFakeDom(): { win: FakeWindow; container: HTMLElement } {
  const doc = new FakeDocument();
  const win = new FakeWindow(doc);
  doc.defaultView = win;
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
  const container = {
    nodeType: 1,
    nodeName: "DIV",
    tagName: "DIV",
    ownerDocument: doc,
    textContent: "",
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  return { win, container: container as unknown as HTMLElement };
}

// ---------------------------------------------------------------------------
// Mounting and waiting (real timers only: some tests fake setInterval / Date)
// ---------------------------------------------------------------------------

const realSetTimeout = globalThis.setTimeout;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => realSetTimeout(resolve, ms));
}

/** Polls `check` until it stops throwing (re-renders happen in between). */
async function waitUntil(check: () => void, timeout = 8_000): Promise<void> {
  const deadline = performance.now() + timeout;
  for (;;) {
    try {
      check();
      return;
    } catch (err) {
      if (performance.now() > deadline) throw err;
    }
    await sleep(5);
  }
}

type Mounted = { studio: () => StudioState; win: FakeWindow; root: Root };
let mounted: Mounted | null = null;

/** Mount the hook (storage must be prepared first: the startup snapshot reads it once). */
async function mount(): Promise<Mounted> {
  const { win, container } = installFakeDom();
  const box: { studio?: StudioState } = {};
  function Probe() {
    box.studio = useStudioState();
    return null;
  }
  const root = createRoot(container);
  root.render(<Probe />);
  await waitUntil(() => expect(win.listenerCount("pagehide")).toBeGreaterThan(0));
  const app: Mounted = {
    studio: () => {
      if (!box.studio) throw new Error("useStudioState did not render");
      return box.studio;
    },
    win,
    root,
  };
  mounted = app;
  return app;
}

/** Resolves once no reply is generating. */
async function waitForIdle(app: Mounted): Promise<void> {
  await waitUntil(() => expect(app.studio().handleRegenerate("no-such-message")).toBe("empty"));
}

/**
 * What the WebLLM adapter throws when the GPU device is lost under a reply: a non-retryable
 * ModelRequestError around web-llm's DeviceLostError.
 */
function deviceLostError(): ModelRequestError {
  const lost = new Error(
    "The WebGPU device was lost while loading the model. This issue often occurs due to running out of memory (OOM).",
  );
  lost.name = "DeviceLostError";
  return new ModelRequestError(lost.message, 500, { kind: "invalid", cause: lost });
}

beforeEach(() => {
  lab.reset();
  storage.clear();
  sessionStore.clear();
});

afterEach(async () => {
  lab.state.loadGate?.open();
  lab.state.deleteGate?.open();
  lab.state.sendGate?.open();
  const app = mounted;
  mounted = null;
  if (app) {
    app.root.unmount();
    await sleep(20);
  }
  resetAppUpdate();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// 1. Crash guard per tab
// ---------------------------------------------------------------------------

describe("crash guard per tab", () => {
  const guardOf = () => parseLoadGuard(storage.getItem(LOAD_GUARD_STORAGE_KEY));

  function lastModelCached(): void {
    storage.setItem(LAST_LOADED_KEY, JSON.stringify(PRESET));
    lab.state.probe = { [PRESET]: { cached: true, bytes: 1, totalBytes: 1 } };
  }

  it("auto-loads the cached last model when no guard is set (control)", async () => {
    lastModelCached();
    const app = await mount();
    await waitUntil(() => expect(lab.state.log).toContain(`ready:${PRESET}`));
    expect(app.studio().lastLoadCrashed).toBe(false);
    // The finished load removed its own guard.
    await waitUntil(() => expect(storage.getItem(LOAD_GUARD_STORAGE_KEY)).toBeNull());
  }, SLOW);

  it("treats a fresh guard from another tab as that tab loading: no crash, no auto-load, guard kept", async () => {
    lastModelCached();
    const now = Date.now();
    const other = serializeLoadGuard({ tabId: "other-tab", presetId: OTHER, startedAt: now - 30_000, beatAt: now - 1_000 });
    storage.setItem(LOAD_GUARD_STORAGE_KEY, other);
    const app = await mount();
    await waitUntil(() => expect(app.studio().cacheProbeDone).toBe(true));
    await waitUntil(() => expect(app.studio().webGpuSupport).not.toBeNull());
    await sleep(100);
    expect(app.studio().lastLoadCrashed).toBe(false);
    expect(lab.state.log).toEqual([]);
    expect(storage.getItem(LOAD_GUARD_STORAGE_KEY)).toBe(other);
  }, SLOW);

  it("treats a guard whose beat stopped, or an old guard without a beat, as a crash and consumes it", async () => {
    const cases: Array<[raw: string, presetId: string | null]> = [
      [serializeLoadGuard({ tabId: "dead-tab", presetId: PRESET, startedAt: Date.now() - 90_000, beatAt: Date.now() - 60_000 }), PRESET],
      [JSON.stringify({ presetId: PRESET, startedAt: Date.now() - 1_000 }), PRESET],
      // A guard that names no preset (or one this build does not know): still a crash, preset unknown.
      ["1", null],
      [JSON.stringify({ presetId: "retired-model-q4f16_1-MLC", startedAt: Date.now() - 1_000 }), null],
    ];
    for (const [raw, presetId] of cases) {
      storage.clear();
      lastModelCached();
      storage.setItem(LOAD_GUARD_STORAGE_KEY, raw);
      const app = await mount();
      expect(app.studio().lastLoadCrashed).toBe(true);
      expect(app.studio().lastLoadCrashedPresetId).toBe(presetId);
      await waitUntil(() => expect(storage.getItem(LOAD_GUARD_STORAGE_KEY)).toBeNull());
      await waitUntil(() => expect(app.studio().cacheProbeDone).toBe(true));
      await sleep(50);
      expect(lab.state.log).toEqual([]);
      app.root.unmount();
      mounted = null;
      vi.unstubAllGlobals();
    }
  }, SLOW);

  it("clears the crashed load's preset together with the flag (clearLastLoadCrashed, a load that succeeds)", async () => {
    const crashedGuard = (): string =>
      serializeLoadGuard({ tabId: "dead-tab", presetId: GEMMA2, startedAt: Date.now() - 90_000, beatAt: Date.now() - 60_000 });
    const inStep = (studio: StudioState): void => {
      expect(studio.lastLoadCrashedPresetId !== null).toBe(studio.lastLoadCrashed);
    };

    storage.setItem(LOAD_GUARD_STORAGE_KEY, crashedGuard());
    const first = await mount();
    expect(first.studio()).toMatchObject({ lastLoadCrashed: true, lastLoadCrashedPresetId: GEMMA2 });
    first.studio().clearLastLoadCrashed();
    await waitUntil(() => expect(first.studio()).toMatchObject({ lastLoadCrashed: false, lastLoadCrashedPresetId: null }));
    first.root.unmount();
    mounted = null;
    vi.unstubAllGlobals();

    storage.clear();
    storage.setItem(LOAD_GUARD_STORAGE_KEY, crashedGuard());
    const app = await mount();
    expect(app.studio()).toMatchObject({ lastLoadCrashed: true, lastLoadCrashedPresetId: GEMMA2 });
    // A failed load keeps the two in step; a load that succeeds clears both.
    lab.state.loadError = () => new Error("Out of memory while loading");
    await expect(app.studio().handleLoadWebLlm(OTHER)).resolves.toBe("error");
    await waitUntil(() => expect(app.studio().webLlmStatus).toBe("error"));
    inStep(app.studio());
    lab.state.loadError = null;
    await expect(app.studio().handleLoadWebLlm(OTHER)).resolves.toBe("ready");
    await waitUntil(() => expect(app.studio()).toMatchObject({ lastLoadCrashed: false, lastLoadCrashedPresetId: null }));
  }, SLOW);

  it("writes this tab's guard, refreshes its beat while loading, and never removes another tab's guard", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"], now: 1_000_000 });
    const app = await mount();
    const t0 = Date.now();
    lab.state.loadGate = lab.gate();
    const loading = app.studio().handleLoadWebLlm(PRESET);
    const first = guardOf();
    expect(first).toMatchObject({ presetId: PRESET, startedAt: t0, beatAt: t0 });
    expect(typeof first?.tabId).toBe("string");

    vi.advanceTimersByTime(LOAD_GUARD_BEAT_MS);
    expect(guardOf()).toMatchObject({ tabId: first?.tabId, startedAt: t0, beatAt: t0 + LOAD_GUARD_BEAT_MS });
    vi.advanceTimersByTime(LOAD_GUARD_BEAT_MS);
    expect(guardOf()?.beatAt).toBe(t0 + 2 * LOAD_GUARD_BEAT_MS);

    // Another tab starts loading and takes the key; this tab's load then finishes.
    const other = serializeLoadGuard({ tabId: "other-tab", presetId: OTHER, startedAt: Date.now(), beatAt: Date.now() });
    storage.setItem(LOAD_GUARD_STORAGE_KEY, other);
    lab.state.loadGate.open();
    await expect(loading).resolves.toBe("ready");
    expect(storage.getItem(LOAD_GUARD_STORAGE_KEY)).toBe(other);
    // The beat stopped with the load.
    vi.advanceTimersByTime(LOAD_GUARD_BEAT_MS * 3);
    expect(storage.getItem(LOAD_GUARD_STORAGE_KEY)).toBe(other);
  }, SLOW);

  it("removes its own guard when a load ends, fails or is cancelled", async () => {
    const app = await mount();
    await expect(app.studio().handleLoadWebLlm(PRESET)).resolves.toBe("ready");
    expect(storage.getItem(LOAD_GUARD_STORAGE_KEY)).toBeNull();

    lab.state.loadGate = lab.gate();
    const cancelled = app.studio().handleLoadWebLlm(OTHER);
    expect(guardOf()?.presetId).toBe(OTHER);
    app.studio().handleCancelLoad();
    await expect(cancelled).resolves.toBe("cancelled");
    expect(storage.getItem(LOAD_GUARD_STORAGE_KEY)).toBeNull();

    lab.state.loadGate = null;
    lab.state.loadError = () => new Error("Out of memory while loading");
    const failed = app.studio().handleLoadWebLlm(GEMMA2);
    expect(guardOf()?.presetId).toBe(GEMMA2);
    await expect(failed).resolves.toBe("error");
    expect(storage.getItem(LOAD_GUARD_STORAGE_KEY)).toBeNull();
  }, SLOW);

  it("pagehide removes only this tab's guard, and no beat writes it back until pageshow", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"], now: 2_000_000 });
    const app = await mount();
    lab.state.loadGate = lab.gate();
    void app.studio().handleLoadWebLlm(PRESET);
    expect(guardOf()?.presetId).toBe(PRESET);

    app.win.dispatch("pagehide", { persisted: true });
    expect(storage.getItem(LOAD_GUARD_STORAGE_KEY)).toBeNull();
    vi.advanceTimersByTime(LOAD_GUARD_BEAT_MS * 3);
    expect(storage.getItem(LOAD_GUARD_STORAGE_KEY)).toBeNull();

    app.win.dispatch("pageshow", { persisted: true });
    expect(guardOf()).toMatchObject({ presetId: PRESET, beatAt: Date.now() });

    // Another tab's guard survives this tab's pagehide, even mid-load.
    const other = serializeLoadGuard({ tabId: "other-tab", presetId: OTHER, startedAt: Date.now(), beatAt: Date.now() });
    storage.setItem(LOAD_GUARD_STORAGE_KEY, other);
    app.win.dispatch("pagehide", { persisted: false });
    expect(storage.getItem(LOAD_GUARD_STORAGE_KEY)).toBe(other);
  }, SLOW);
});

// ---------------------------------------------------------------------------
// 2. The queued prompt names the preset it waits for
// ---------------------------------------------------------------------------

describe("queued prompt preset", () => {
  it("records the loading preset, the preset of queueSendAndLoad, and follows a newer load", async () => {
    const app = await mount();
    lab.state.loadGate = lab.gate();
    void app.studio().handleLoadWebLlm(PRESET);
    expect(app.studio().handleSend("hello")).toBe("queued");
    await waitUntil(() => expect(app.studio().queuedPrompt).toEqual({ text: "hello", conversationId: null, presetId: PRESET }));

    app.studio().setInputText("and more");
    await waitUntil(() => expect(app.studio().inputText).toBe("and more"));
    expect(app.studio().queueSendAndLoad(OTHER)).toBe("queued");
    await waitUntil(() =>
      expect(app.studio().queuedPrompt).toEqual({ text: "hello\n\nand more", conversationId: null, presetId: OTHER }),
    );

    // A newer load takes over the queued prompt.
    void app.studio().handleLoadWebLlm(GEMMA2);
    await waitUntil(() => expect(app.studio().queuedPrompt?.presetId).toBe(GEMMA2));

    // Cancel returns it to the draft.
    app.studio().handleCancelLoad();
    await waitUntil(() => expect(app.studio().queuedPrompt).toBeNull());
    await waitUntil(() => expect(app.studio().inputText).toBe("hello\n\nand more"));
  }, SLOW);
});

// ---------------------------------------------------------------------------
// 5. A GPU device lost under a reply
// ---------------------------------------------------------------------------

describe("GPU device lost during a reply", () => {
  it("drops the dead engine, reports device-lost with the model as fallback and never reloads by itself", async () => {
    const app = await mount();
    await expect(app.studio().handleLoadWebLlm(PRESET)).resolves.toBe("ready");
    await waitUntil(() => expect(app.studio().webLlmStatus).toBe("ready"));
    lab.state.sendError = deviceLostError;

    expect(app.studio().handleSend("hi")).toBe("sent");
    await waitForIdle(app);
    await waitUntil(() => expect(app.studio().webLlmStatus).toBe("error"));
    const studio = app.studio();
    expect(studio.webLlmError?.code).toBe("device-lost");
    expect(studio.webLlmError?.detail).toMatch(/device was lost/);
    expect(studio.loadedPresetId).toBeNull();
    expect(studio.loadingPresetId).toBeNull();
    expect(studio.fallbackPresetId).toBe(PRESET);
    expect(studio.failedPresetId).toBe(PRESET);
    expect(studio.loadProgress).toBeNull();
    expect(studio.messages.at(-1)?.errorCode).toBe("gpu-lost");
    // Sent once (no retries to the dead engine), then released.
    expect(lab.state.log.filter((e) => e === `send:${PRESET}`)).toHaveLength(1);
    await waitUntil(() => expect(lab.state.log).toContain(`unload:${PRESET}`));

    // Nothing is usable until the user loads a model again; nothing reloads by itself.
    expect(studio.handleSend("again")).toBe("needs-model");
    await sleep(100);
    expect(lab.state.log.filter((e) => e.startsWith("load:"))).toEqual([`load:${PRESET}`]);

    // "Back to …" loads it again on request.
    lab.state.sendError = null;
    await expect(app.studio().handleLoadWebLlm(PRESET)).resolves.toBe("ready");
    await waitUntil(() => expect(app.studio().webLlmError).toBeNull());
    expect(app.studio().failedPresetId).toBeNull();
    expect(lab.state.log.filter((e) => e.startsWith("load:"))).toEqual([`load:${PRESET}`, `load:${PRESET}`]);
  }, SLOW);

  it("leaves the model alone when a reply fails for another reason", async () => {
    const app = await mount();
    await expect(app.studio().handleLoadWebLlm(PRESET)).resolves.toBe("ready");
    lab.state.sendError = () => new Error("Something else broke");
    expect(app.studio().handleSend("hi")).toBe("sent");
    await waitForIdle(app);
    await sleep(50);
    expect(app.studio().webLlmStatus).toBe("ready");
    expect(app.studio().loadedPresetId).toBe(PRESET);
    expect(lab.state.log).not.toContain(`unload:${PRESET}`);
  }, SLOW);
});

// ---------------------------------------------------------------------------
// 8. Choosing the loaded model again while a switch is on its way
// ---------------------------------------------------------------------------

describe("switching back to the loaded model", () => {
  it("cancels the switch and keeps the loaded model (no unload, no reload)", async () => {
    const app = await mount();
    await expect(app.studio().handleLoadWebLlm(PRESET)).resolves.toBe("ready");
    lab.state.loadGate = lab.gate();

    const toOther = app.studio().handleLoadWebLlm(OTHER);
    expect(app.studio().handleSend("queued question")).toBe("queued");
    const back = app.studio().handleLoadWebLlm(PRESET);

    await expect(back).resolves.toBe("ready");
    await expect(toOther).resolves.toBe("cancelled");
    await waitUntil(() => expect(app.studio().webLlmStatus).toBe("ready"));
    expect(app.studio().loadingPresetId).toBeNull();
    expect(app.studio().loadedPresetId).toBe(PRESET);
    expect(app.studio().loadProgress).toBeNull();
    expect(app.studio().fallbackPresetId).toBeNull();
    expect(storage.getItem(LOAD_GUARD_STORAGE_KEY)).toBeNull();

    // The queued question now waits for (and is answered by) the kept model.
    await waitUntil(() => expect(lab.state.log).toContain(`send:${PRESET}`));
    await waitForIdle(app);
    await waitUntil(() => expect(app.studio().queuedPrompt).toBeNull());
    expect(lab.state.log).not.toContain(`unload:${PRESET}`);
    expect(lab.state.log).not.toContain(`load:${OTHER}`);
    expect(lab.state.log.filter((e) => e === `load:${PRESET}`)).toHaveLength(1);
    expect(app.studio().exportConversationMarkdown()).toContain("The fake in-browser model answers.");
  }, SLOW);
});

// ---------------------------------------------------------------------------
// 10. Load progress hints from the build that will load
// ---------------------------------------------------------------------------

describe("load progress hints", () => {
  const F32_BYTES = 1_572_864_000; // 1500 MiB

  it("uses the FP32 build's cache state and size on a GPU without shader-f16", async () => {
    lab.state.support = async () => ({ supported: true, hasShaderF16: false });
    lab.state.probe = { [GEMMA2_F32]: { cached: true, bytes: F32_BYTES, totalBytes: F32_BYTES } };
    const app = await mount();
    await waitUntil(() => expect(app.studio().cacheProbeDone).toBe(true));
    await waitUntil(() => expect(app.studio().webGpuSupport).not.toBeNull());
    lab.state.loadGate = lab.gate();
    void app.studio().handleLoadWebLlm(GEMMA2);
    await waitUntil(() => expect(lab.state.log).toContain(`load:${GEMMA2_F32}`));
    await waitUntil(() => expect(app.studio().loadProgress?.startedAt).toBeDefined());
    expect(app.studio().loadProgress).toMatchObject({ phase: "checking", cached: true, totalMB: 1500 });
  }, SLOW);

  it("leaves the size unset when the FP32 build's size is unknown", async () => {
    lab.state.support = async () => ({ supported: true, hasShaderF16: false });
    const app = await mount();
    await waitUntil(() => expect(app.studio().cacheProbeDone).toBe(true));
    await waitUntil(() => expect(app.studio().webGpuSupport).not.toBeNull());
    lab.state.loadGate = lab.gate();
    void app.studio().handleLoadWebLlm(GEMMA2);
    await waitUntil(() => expect(lab.state.log).toContain(`load:${GEMMA2_F32}`));
    await waitUntil(() => expect(app.studio().loadProgress?.phase).toBe("checking"));
    expect(app.studio().loadProgress?.cached).toBe(false);
    expect(app.studio().loadProgress?.totalMB).toBeUndefined();
  }, SLOW);

  it("fills the hints in once the GPU check answers when the load started before it", async () => {
    const supportGate = lab.gate();
    lab.state.support = async () => {
      await supportGate.promise;
      return { supported: true, hasShaderF16: false };
    };
    lab.state.probe = { [GEMMA2]: { cached: false }, [GEMMA2_F32]: { cached: true, bytes: F32_BYTES, totalBytes: F32_BYTES } };
    const app = await mount();
    await waitUntil(() => expect(app.studio().cacheProbeDone).toBe(true));
    lab.state.loadGate = lab.gate();
    void app.studio().handleLoadWebLlm(GEMMA2);
    await waitUntil(() => expect(app.studio().loadProgress?.phase).toBe("checking"));
    expect(app.studio().loadProgress?.cached).toBe(false);
    expect(app.studio().loadProgress?.totalMB).toBeUndefined();

    supportGate.open();
    await waitUntil(() => expect(lab.state.log).toContain(`load:${GEMMA2_F32}`));
    await waitUntil(() => expect(app.studio().loadProgress).toMatchObject({ phase: "checking", cached: true, totalMB: 1500 }));
  }, SLOW);

  it("keeps the listed size of the preset's own build on GPUs with shader-f16", async () => {
    const app = await mount();
    await waitUntil(() => expect(app.studio().webGpuSupport).not.toBeNull());
    lab.state.loadGate = lab.gate();
    void app.studio().handleLoadWebLlm(GEMMA2);
    await waitUntil(() => expect(app.studio().loadProgress?.totalMB).toBe(1400));
    expect(app.studio().loadProgress?.cached).toBe(false);
  }, SLOW);
});

// ---------------------------------------------------------------------------
// 11. Loads wait for a cache deletion of their build
// ---------------------------------------------------------------------------

describe("cache deletion and loading", () => {
  it("a load of a build whose cache is being deleted waits for the deletion", async () => {
    const app = await mount();
    await waitUntil(() => expect(app.studio().webGpuSupport).not.toBeNull());
    lab.state.deleteGate = lab.gate();
    const deleting = app.studio().deleteCachedModel(OTHER);
    const loading = app.studio().handleLoadWebLlm(OTHER);
    await sleep(80);
    expect(lab.state.log).toContain(`delete:${OTHER}`);
    expect(lab.state.log).not.toContain(`load:${OTHER}`);

    lab.state.deleteGate.open();
    await expect(deleting).resolves.toEqual({ ok: true });
    await expect(loading).resolves.toBe("ready");
    const log = lab.state.log;
    expect(log.indexOf(`deleted:${OTHER}`)).toBeGreaterThan(-1);
    expect(log.indexOf(`deleted:${OTHER_F32}`)).toBeGreaterThan(-1);
    expect(log.indexOf(`deleted:${OTHER_F32}`)).toBeLessThan(log.indexOf(`load:${OTHER}`));
  }, SLOW);

  it("a load of another build does not wait", async () => {
    const app = await mount();
    await waitUntil(() => expect(app.studio().webGpuSupport).not.toBeNull());
    lab.state.deleteGate = lab.gate();
    const deleting = app.studio().deleteCachedModel(OTHER);
    await expect(app.studio().handleLoadWebLlm(PRESET)).resolves.toBe("ready");
    lab.state.deleteGate.open();
    await expect(deleting).resolves.toEqual({ ok: true });
  }, SLOW);

  it("a load started while every model is being deleted waits too", async () => {
    const cachesGate = lab.gate();
    vi.stubGlobal("caches", {
      delete: async (name: string) => {
        lab.state.log.push(`caches-delete:${name}`);
        await cachesGate.promise;
        return true;
      },
    });
    const app = await mount();
    await waitUntil(() => expect(app.studio().webGpuSupport).not.toBeNull());
    const deletingAll = app.studio().deleteAllCachedModels();
    const loading = app.studio().handleLoadWebLlm(PRESET);
    await sleep(80);
    expect(lab.state.log.some((e) => e.startsWith("caches-delete:"))).toBe(true);
    expect(lab.state.log).not.toContain(`load:${PRESET}`);
    cachesGate.open();
    await expect(deletingAll).resolves.toEqual({ ok: true });
    await expect(loading).resolves.toBe("ready");
  }, SLOW);
});

// ---------------------------------------------------------------------------
// 12. Files read while the draft's first send creates its chat
// ---------------------------------------------------------------------------

describe("files picked in the draft while it is sent", () => {
  it("attach to the chat the draft became, not to a fresh empty draft", async () => {
    const app = await mount();
    app.studio().setBackendTab("demo");
    await waitUntil(() => expect(app.studio().backendTab).toBe("demo"));
    expect(app.studio().activeConversationId).toBeNull();

    const pasting = app.studio().handlePasteDocument("notes.txt", "Alpha beta gamma.");
    const uploading = app.studio().handleUploadFiles([new File(["delta epsilon"], "more.txt", { type: "text/plain" })]);
    expect(app.studio().handleSend("Summarize my notes")).toBe("sent");
    const pastedId = await pasting;
    const [uploadedId] = await uploading;
    await waitForIdle(app);

    await waitUntil(() => {
      const chat = app.studio().conversations[0];
      expect(chat?.documentIds).toEqual(expect.arrayContaining([pastedId, uploadedId]));
    });
    const chatId = app.studio().conversations[0]?.id;
    expect(app.studio().activeConversationId).toBe(chatId);
    // The new draft did not get them.
    app.studio().newConversation();
    await waitUntil(() => expect(app.studio().activeConversationId).toBeNull());
    expect(app.studio().chatDocuments).toEqual([]);
  }, SLOW);

  it("still attach to the draft when it was not sent meanwhile", async () => {
    const app = await mount();
    const pastedId = await app.studio().handlePasteDocument("notes.txt", "Alpha beta gamma.");
    await waitUntil(() => expect(app.studio().chatDocuments.map((d) => d.id)).toEqual([pastedId]));
    expect(app.studio().conversations).toEqual([]);
  }, SLOW);
});

// ---------------------------------------------------------------------------
// 13. A prompt queued for an in-browser model, then a switch to a server
// ---------------------------------------------------------------------------

describe("a queued prompt when the backend changes", () => {
  /** Start a slow load of PRESET and queue `text` for it (the load's promise is boxed: still pending). */
  async function queueDuringLoad(app: Mounted, text: string): Promise<{ loading: Promise<unknown> }> {
    lab.state.loadGate = lab.gate();
    const loading = app.studio().handleLoadWebLlm(PRESET);
    expect(app.studio().handleSend(text)).toBe("queued");
    await waitUntil(() => expect(app.studio().queuedPrompt?.text).toBe(text));
    return { loading };
  }

  // The prompt only fires on the backend it waits for, so after a switch to a server
  // it used to stall with no way to send it, and fire out of order once WebGPU was chosen again.
  it("goes back to its draft on a switch to a server, and never fires later", async () => {
    const app = await mount();
    const { loading } = await queueDuringLoad(app, "hello");

    app.studio().switchToOpenAi();
    await waitUntil(() => expect(app.studio().queuedPrompt).toBeNull());
    expect(app.studio().backendTab).toBe("openai");
    await waitUntil(() => expect(app.studio().inputText).toBe("hello"));

    // The load still finishes; choosing the in-browser model again sends nothing by itself.
    lab.state.loadGate?.open();
    await expect(loading).resolves.toBe("ready");
    app.studio().switchToWebGpu();
    await waitUntil(() => expect(app.studio().backendTab).toBe("webgpu"));
    await sleep(80);
    expect(lab.state.log).not.toContain(`send:${PRESET}`);
    expect(app.studio().messages).toEqual([]);
  }, SLOW);

  it("goes back to its draft when connecting to a server switches to it", async () => {
    const app = await mount();
    await queueDuringLoad(app, "from the queue");
    const result = await app
      .studio()
      .connectOpenAi({ presetId: "ollama", baseUrl: "http://localhost:11434/v1", model: "llama3.2", apiKey: "" });
    expect(result.ok).toBe(true);
    await waitUntil(() => expect(app.studio().backendTab).toBe("openai"));
    await waitUntil(() => expect(app.studio().queuedPrompt).toBeNull());
    await waitUntil(() => expect(app.studio().inputText).toBe("from the queue"));
  }, SLOW);

  it("keeps waiting while the demo stands in, and is sent once its model is chosen again", async () => {
    const app = await mount();
    const { loading } = await queueDuringLoad(app, "wait for it");
    app.studio().setBackendTab("demo");
    await waitUntil(() => expect(app.studio().backendTab).toBe("demo"));
    lab.state.loadGate?.open();
    await expect(loading).resolves.toBe("ready");
    await sleep(50);
    expect(app.studio().queuedPrompt?.text).toBe("wait for it");
    expect(lab.state.log).not.toContain(`send:${PRESET}`);

    app.studio().switchToWebGpu();
    await waitUntil(() => expect(lab.state.log).toContain(`send:${PRESET}`));
    await waitForIdle(app);
    await waitUntil(() => expect(app.studio().queuedPrompt).toBeNull());
  }, SLOW);
});

// ---------------------------------------------------------------------------
// 14. Which preset failed, and what a shader-f16 failure teaches
// ---------------------------------------------------------------------------

describe("a failed load", () => {
  it("names the preset that failed, and clears it when a load starts again", async () => {
    const app = await mount();
    lab.state.loadError = () => new Error("Out of memory while loading");
    await expect(app.studio().handleLoadWebLlm(OTHER)).resolves.toBe("error");
    await waitUntil(() => expect(app.studio().failedPresetId).toBe(OTHER));
    expect(app.studio().webLlmError?.code).toBe("out-of-memory");

    lab.state.loadError = null;
    lab.state.loadGate = lab.gate();
    const again = app.studio().handleLoadWebLlm(PRESET);
    await waitUntil(() => expect(app.studio().failedPresetId).toBeNull());
    expect(app.studio().webLlmError).toBeNull();
    lab.state.loadGate.open();
    await expect(again).resolves.toBe("ready");
    expect(app.studio().failedPresetId).toBeNull();
  }, SLOW);

  // "Failed to fetch" before any weights arrived (offline, a firewall, the server down) is not an
  // interrupted download: its message must not say that downloaded parts are kept.
  it("calls a fetch failure before any weights arrived 'unreachable', and one after some arrived 'network'", async () => {
    const app = await mount();
    lab.state.loadReports = ["Fetching param cache[0/22]: 0MB fetched. 0% completed, 0 secs elapsed."];
    lab.state.loadError = () => new TypeError("Failed to fetch");
    await expect(app.studio().handleLoadWebLlm(OTHER)).resolves.toBe("error");
    await waitUntil(() => expect(app.studio().webLlmError?.code).toBe("unreachable"));
    expect(app.studio().webLlmError?.detail).toMatch(/Failed to fetch/);
    expect(app.studio().failedPresetId).toBe(OTHER);

    // Try again: this time 96 MB arrive before the connection drops.
    lab.state.loadReports = [
      "Fetching param cache[0/22]: 0MB fetched. 0% completed, 0 secs elapsed.",
      "Fetching param cache[3/22]: 96MB fetched. 16% completed, 9 secs elapsed.",
    ];
    await expect(app.studio().handleLoadWebLlm(OTHER)).resolves.toBe("error");
    await waitUntil(() => expect(app.studio().webLlmError?.code).toBe("network"));

    // Weights read from the browser cache are not a download: a failure after them is "unreachable".
    lab.state.loadReports = ["Loading model from cache[3/22]: 96MB loaded. 16% completed, 2 secs elapsed."];
    await expect(app.studio().handleLoadWebLlm(OTHER)).resolves.toBe("error");
    await waitUntil(() => expect(app.studio().webLlmError?.code).toBe("unreachable"));
  }, SLOW);

  // As web-llm 0.2.89 really reports it: "Start to fetch params" before the first shard, then
  // "Fetching param cache[k/N]" once each shard is in the browser cache, counting the shards an
  // earlier, interrupted download saved. The adapter rejects with a WebLlmLoadError around the
  // worker's "TypeError: Failed to fetch".
  it("tells the two apart from web-llm's own reports and the adapter's error, a resumed download too", async () => {
    const app = await mount();
    const detail = `Loading ${OTHER} failed: TypeError: Failed to fetch`;
    lab.state.loadError = () => new WebLlmLoadError("network", detail);
    // Nothing saved yet, and the first shard never arrives (offline, a firewall, an IPv4-only CDN…).
    lab.state.loadReports = ["Start to fetch params"];
    await expect(app.studio().handleLoadWebLlm(OTHER)).resolves.toBe("error");
    await waitUntil(() => expect(app.studio().webLlmError).toEqual({ code: "unreachable", detail }));

    // Resumed: the saved shards report as fetched before the first missing one fails. "network"
    // fits: its message says the parts already downloaded are kept.
    lab.state.loadReports = [
      "Start to fetch params",
      "Fetching param cache[1/22]: 31MB fetched. 5% completed, 1 secs elapsed. It can take a while when we first visit this page to populate the cache. Later refreshes will become faster.",
    ];
    await expect(app.studio().handleLoadWebLlm(OTHER)).resolves.toBe("error");
    await waitUntil(() => expect(app.studio().webLlmError).toEqual({ code: "network", detail }));
    expect(app.studio().failedPresetId).toBe(OTHER);
  }, SLOW);

  // After a deploy the engine's code is gone from the server: no load works until the page reloads.
  // Not "unreachable" (no weights arrived either), whose advice is to check the connection.
  it("calls the engine's code missing after a deploy 'app-updated' and marks the page out of date", async () => {
    const app = await mount();
    const failure = "Failed to fetch dynamically imported module: http://localhost/assets/index-x.js";
    lab.state.loadError = () => new TypeError(failure);
    expect(isAppUpdated()).toBe(false);
    await expect(app.studio().handleLoadWebLlm(OTHER)).resolves.toBe("error");
    await waitUntil(() => expect(app.studio().webLlmError).toEqual({ code: "app-updated", detail: `TypeError: ${failure}` }));
    expect(app.studio().failedPresetId).toBe(OTHER);
    expect(isAppUpdated()).toBe(true);
    // The toast carries the code, so it can offer Reload page instead of another model.
    expect(app.studio().toasts.at(-1)).toMatchObject({ code: "load-failed", params: { code: "app-updated" } });
  }, SLOW);

  // Offline, browsers word a chunk they could not fetch the same way: the network is to blame, and a
  // reload would only show the browser's offline page. Nothing was downloaded: "unreachable".
  it("calls the engine's code that could not be fetched offline 'unreachable', and the page stays up to date", async () => {
    const app = await mount();
    const failure = "Failed to fetch dynamically imported module: http://localhost/assets/index-x.js";
    lab.state.loadError = () => new TypeError(failure);
    stubOnLine(false);
    await expect(app.studio().handleLoadWebLlm(OTHER)).resolves.toBe("error");
    await waitUntil(() => expect(app.studio().webLlmError).toEqual({ code: "unreachable", detail: `TypeError: ${failure}` }));
    expect(app.studio().toasts.at(-1)).toMatchObject({ code: "load-failed", params: { code: "unreachable" } });
    expect(isAppUpdated()).toBe(false);
  }, SLOW);

  // The shader-f16 error sends people to a model without the "Not supported on this GPU" tag, but
  // no preset used to carry that tag when the WebGPU check had not reported the missing feature.
  it("learns from a shader-f16 failure that the GPU has no f16 shaders, so the next load uses FP32", async () => {
    const app = await mount();
    await waitUntil(() => expect(app.studio().webGpuSupport).toEqual({ supported: true, hasShaderF16: true }));
    lab.state.loadError = () => new Error("This model requires the WebGPU feature shader-f16, which is not supported.");
    await expect(app.studio().handleLoadWebLlm(GEMMA2)).resolves.toBe("error");
    await waitUntil(() => expect(app.studio().webLlmError?.code).toBe("shader-f16-unsupported"));
    expect(app.studio().failedPresetId).toBe(GEMMA2);
    expect(app.studio().webGpuSupport).toEqual({ supported: true, hasShaderF16: false });

    lab.state.loadError = null;
    await expect(app.studio().handleLoadWebLlm(GEMMA2)).resolves.toBe("ready");
    expect(lab.state.log).toContain(`load:${GEMMA2_F32}`);
    await waitUntil(() => expect(app.studio().failedPresetId).toBeNull());
    expect(app.studio().webLlmError).toBeNull();
  }, SLOW);
});

// ---------------------------------------------------------------------------
// 15. Another tab loading a model
// ---------------------------------------------------------------------------

describe("another tab loading a model", () => {
  /** Another tab's fresh guard (a null preset: a guard written without one, e.g. by a newer build). */
  const otherGuard = (presetId: string | null, beatAt = Date.now()): string =>
    presetId === null
      ? JSON.stringify({ tabId: "other-tab", presetId: null, startedAt: beatAt - 5_000, beatAt })
      : serializeLoadGuard({ tabId: "other-tab", presetId, startedAt: beatAt - 5_000, beatAt });

  it("is exposed from the startup guard and follows that tab's guard through storage events", async () => {
    storage.setItem(LOAD_GUARD_STORAGE_KEY, otherGuard(OTHER));
    const app = await mount();
    expect(app.studio().otherTabLoading).toEqual({ presetId: OTHER });
    const first = app.studio().otherTabLoading;

    // A new beat of the same load keeps the same object.
    storage.setItem(LOAD_GUARD_STORAGE_KEY, otherGuard(OTHER));
    app.win.dispatch("storage", { key: LOAD_GUARD_STORAGE_KEY });
    await sleep(20);
    expect(app.studio().otherTabLoading).toBe(first);

    storage.setItem(LOAD_GUARD_STORAGE_KEY, otherGuard(GEMMA2));
    app.win.dispatch("storage", { key: LOAD_GUARD_STORAGE_KEY });
    await waitUntil(() => expect(app.studio().otherTabLoading).toEqual({ presetId: GEMMA2 }));

    // Its load ends and removes the guard.
    storage.removeItem(LOAD_GUARD_STORAGE_KEY);
    app.win.dispatch("storage", { key: LOAD_GUARD_STORAGE_KEY });
    await waitUntil(() => expect(app.studio().otherTabLoading).toBeNull());
  }, SLOW);

  it("notices a load another tab starts later, and never reports this tab's own load", async () => {
    const app = await mount();
    expect(app.studio().otherTabLoading).toBeNull();
    storage.setItem(LOAD_GUARD_STORAGE_KEY, otherGuard(null));
    app.win.dispatch("storage", { key: null });
    await waitUntil(() => expect(app.studio().otherTabLoading).toEqual({ presetId: null }));

    storage.removeItem(LOAD_GUARD_STORAGE_KEY);
    app.win.dispatch("storage", { key: LOAD_GUARD_STORAGE_KEY });
    await waitUntil(() => expect(app.studio().otherTabLoading).toBeNull());
    lab.state.loadGate = lab.gate();
    void app.studio().handleLoadWebLlm(PRESET);
    expect(parseLoadGuard(storage.getItem(LOAD_GUARD_STORAGE_KEY))?.presetId).toBe(PRESET);
    app.win.dispatch("storage", { key: LOAD_GUARD_STORAGE_KEY });
    await sleep(20);
    expect(app.studio().otherTabLoading).toBeNull();
  }, SLOW);

  it("clears once the other tab's beat stops (that tab closed or crashed)", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"], now: 5_000_000 });
    storage.setItem(LOAD_GUARD_STORAGE_KEY, otherGuard(OTHER));
    const app = await mount();
    expect(app.studio().otherTabLoading).toEqual({ presetId: OTHER });
    // No storage event: the guard just goes stale.
    vi.advanceTimersByTime(LOAD_GUARD_STALE_MS + 2 * LOAD_GUARD_BEAT_MS);
    await waitUntil(() => expect(app.studio().otherTabLoading).toBeNull());
  }, SLOW);
});

// ---------------------------------------------------------------------------
// 16. Adding files reports every file it could not add, and why
// ---------------------------------------------------------------------------

describe("adding files", () => {
  const binary = (name: string): File => new File([Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x00, 0x01, 0x02])], name);
  /** A file of test/fixtures/spreadsheets (Node's fs, without Node's types in the project). */
  const fixture = (name: string, type: string): File => {
    const fs = (globalThis as unknown as { process: { getBuiltinModule(id: "node:fs"): { readFileSync(path: URL): Uint8Array<ArrayBuffer> } } }).process.getBuiltinModule("node:fs");
    return new File([fs.readFileSync(new URL(`./fixtures/spreadsheets/${name}`, import.meta.url))], name, { type });
  };

  it("adds the text files and names each other file with the reason", async () => {
    const app = await mount();
    const unreadable = {
      name: "gone.log",
      type: "text/plain",
      arrayBuffer: () => Promise.reject(new DOMException("The file could not be read.", "NotReadableError")),
    } as unknown as File;
    const report = await app
      .studio()
      .addFiles([binary("scan.pdf"), new File(["level,count\nERROR,3\n"], "errors.csv", { type: "text/csv" }), unreadable]);
    expect(report.failed).toEqual([
      { name: "scan.pdf", code: "unsupported" },
      { name: "gone.log", code: "unreadable" },
    ]);
    expect(report.added).toHaveLength(1);
    await waitUntil(() => expect(app.studio().chatDocuments.map((d) => d.id)).toEqual(report.added));
  }, SLOW);

  it("adds spreadsheet exports as tables under their own names, and names an .xls it cannot read", async () => {
    const app = await mount();
    const XLS = "application/vnd.ms-excel";
    const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    const report = await app
      .studio()
      .addFiles([
        fixture("tax-html-1255.xls", XLS),
        fixture("tax-biff.xls", XLS),
        fixture("tax-biff-password.xls", XLS),
        fixture("tax-xml2003.xls", XLS),
        fixture("tax.xlsx", XLSX),
        fixture("tax-1255.csv", "text/csv"),
        fixture("statement.xlsx", XLSX),
        fixture("statement-1255.csv", "text/csv"),
      ]);
    expect(report.failed).toEqual([{ name: "tax-biff-password.xls", code: "legacy-excel" }]);
    expect(report.added).toHaveLength(7);
    await waitUntil(() => expect(app.studio().chatDocuments.map((d) => d.id)).toEqual(report.added));
    const docs = app.studio().chatDocuments;
    expect(docs.map((d) => [d.name, d.format])).toEqual([
      ["tax-html-1255.xls", "csv"],
      ["tax-biff.xls", "csv"],
      ["tax-xml2003.xls", "csv"],
      ["tax.xlsx", "csv"],
      ["tax-1255.csv", "csv"],
      ["statement.xlsx", "markdown"],
      ["statement-1255.csv", "markdown"],
    ]);
    for (const doc of docs.slice(0, 5)) {
      expect(doc.csvProfile, doc.name).toMatchObject({ rowCount: 22, columnCount: 4 });
      expect(doc.csvProfile?.columns[0]?.name, doc.name).toBe("אסמכתא");
      expect(doc.previewLines.join("\n"), doc.name).not.toContain("\ufffd");
    }
    // A CSV with a title is laid out like the sheet it was saved from: the title is not its header.
    for (const doc of docs.slice(5)) expect(doc.previewLines[0], doc.name).toBe("פירוט תנועות בחשבון 12-345-678");
    // The same layout; the CSV keeps the text Excel showed, the workbook its numbers and dates.
    expect(docs[6]).toMatchObject({ lines: docs[5]?.lines, outline: docs[5]?.outline });
    expect(docs[6]?.previewLines).toContain("| 01/01/26 | משכורת |  | 12,500.00 | 15,000.00 |");
  }, SLOW);

  it("keeps handleUploadFiles' ids, and rejects with UploadError when no file could be added", async () => {
    const app = await mount();
    await expect(app.studio().handleUploadFiles([new File(["hello"], "a.txt", { type: "text/plain" })])).resolves.toHaveLength(1);
    const failure = app.studio().handleUploadFiles([binary("blob.bin")]);
    await expect(failure).rejects.toBeInstanceOf(UploadError);
    await expect(failure).rejects.toMatchObject({ failed: [{ name: "blob.bin", code: "unsupported" }] });
  }, SLOW);
});

// ---------------------------------------------------------------------------
// Think while a reply runs
// ---------------------------------------------------------------------------

describe("the Think setting while a reply runs", () => {
  it("leaves the running engine alone; the next reply starts with the new setting", async () => {
    const app = await mount();
    await expect(app.studio().handleLoadWebLlm(PRESET)).resolves.toBe("ready");
    await waitUntil(() => expect(app.studio().webLlmStatus).toBe("ready"));
    const before = app.studio().config.showThinking;
    lab.state.sendGate = lab.gate();
    lab.state.thinking = [];

    expect(app.studio().handleSend("hi")).toBe("sent");
    await waitUntil(() => expect(lab.state.log).toContain(`send:${PRESET}`));
    // The run applied the setting it starts with.
    expect(lab.state.thinking).toEqual([before]);

    // A settings import or reset can still flip it mid-reply: the engine keeps the run's value.
    app.studio().setConfig((prev) => ({ ...prev, showThinking: !before }));
    await waitUntil(() => expect(app.studio().config.showThinking).toBe(!before));
    await sleep(50);
    expect(lab.state.thinking).toEqual([before]);

    lab.state.sendGate.open();
    await waitForIdle(app);
    expect(app.studio().handleSend("again")).toBe("sent");
    await waitUntil(() => expect(lab.state.thinking.at(-1)).toBe(!before));
    await waitForIdle(app);
  }, SLOW);
});

// ---------------------------------------------------------------------------
// The demo's code, loaded on demand
// ---------------------------------------------------------------------------

describe("the demo's code, loaded on demand", () => {
  const demoCode = async (): Promise<DemoAdapterFactory> => (await import("../src/adapters/demo")).createDemoHarnessAdapter;

  it("lets the first demo reply wait for the code without an error; a failed load is that reply's error", async () => {
    const app = await mount();
    const code = lab.gate();
    lab.state.demoLoad = async () => {
      await code.promise;
      return demoCode();
    };
    app.studio().setBackendTab("demo");
    expect(app.studio().handleSend("hello demo")).toBe("sent");
    await waitUntil(() => expect(app.studio().messages.at(-1)).toMatchObject({ role: "assistant", streaming: true }));
    await sleep(50);
    // Still waiting for the code: a reply in progress, no error.
    const waiting = app.studio().messages.at(-1);
    expect(waiting).toMatchObject({ role: "assistant", streaming: true, text: "" });
    expect(waiting?.errorCode).toBeUndefined();
    expect(app.studio().isRunning).toBe(true);
    code.open();
    await waitForIdle(app);
    const answered = app.studio().messages.at(-1);
    expect(answered?.errorCode).toBeUndefined();
    expect(answered?.text).toContain("**Instant Demo**");
    expect(isAppUpdated()).toBe(false);

    // The code fails to load (a newer deploy removed its chunk): the reply ends with the chat error
    // that asks for a reload, the raw message as its detail, and the page is marked out of date.
    const failure = "Failed to fetch dynamically imported module: http://localhost/assets/demo-x.js";
    lab.state.demoLoad = () => Promise.reject(new TypeError(failure));
    expect(app.studio().handleSend("hello again")).toBe("sent");
    await waitForIdle(app);
    const failed = app.studio().messages.at(-1);
    expect(failed).toMatchObject({ role: "assistant", errorCode: "app-updated", error: failure });
    expect(failed?.streaming).toBeFalsy();
    expect(isAppUpdated()).toBe(true);

    // Trying again loads the code again.
    lab.state.demoLoad = null;
    expect(app.studio().handleRegenerate(failed?.id ?? "")).toBe("sent");
    await waitForIdle(app);
    const retried = app.studio().messages.at(-1);
    expect(retried?.errorCode).toBeUndefined();
    expect(retried?.text).toContain("**Instant Demo**");
  }, SLOW);

  it("offline, a reply whose code could not be fetched fails as 'unreachable', and the page stays up to date", async () => {
    const app = await mount();
    // Safari's words, without the "fetch" that makes a TypeError a network failure otherwise.
    const failure = "Importing a module script failed.";
    lab.state.demoLoad = () => Promise.reject(new TypeError(failure));
    stubOnLine(false);
    app.studio().setBackendTab("demo");
    expect(app.studio().handleSend("hello demo")).toBe("sent");
    await waitForIdle(app);
    expect(app.studio().messages.at(-1)).toMatchObject({ role: "assistant", errorCode: "unreachable", error: failure });
    expect(isAppUpdated()).toBe(false);
  }, SLOW);
});

describe("the fake in-browser engine", () => {
  it("says it switches thinking off as the real adapter does: only for a thinking model's id", () => {
    const engine = { chat: { completions: { create: () => Promise.reject(new Error("not called")) } } };
    for (const modelId of [PRESET, THINKING_PRESET]) {
      const real = createRealWebLlmAdapter({ modelId, engine }).capabilities.switchesThinkingOff;
      expect(createWebLlmAdapter({ modelId }).capabilities.switchesThinkingOff, modelId).toBe(real);
    }
    expect(createWebLlmAdapter({ modelId: THINKING_PRESET }).capabilities.switchesThinkingOff).toBe(true);
    expect(createWebLlmAdapter({ modelId: PRESET }).capabilities.switchesThinkingOff).toBe(false);
  });
});
