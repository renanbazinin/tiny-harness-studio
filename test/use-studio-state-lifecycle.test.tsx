/**
 * WebLLM lifecycle of the state hook with a fake in-browser engine (the adapters module is mocked:
 * `checkWebGpuSupport` and `createWebLlmAdapter` are replaced, everything else is real). The hook is
 * rendered once with react-dom/server and its handlers are called directly (effects do not run).
 *
 * Covers the races the hook must survive: a Cancel while the WebGPU check hangs, a new engine
 * starting while the previous one still frees GPU memory, unloading under a generating reply, and
 * the model label of a reply sent right after a backend switch.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createWebLlmAdapter as createRealWebLlmAdapter, WEBLLM_PRESETS } from "keyhole-harness/webllm";
import { createWebLlmAdapter } from "../src/adapters";
import { useStudioState, type StudioState } from "../src/hooks/useStudioState";
import { I18nProvider } from "../src/i18n/I18nProvider";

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
  /** Wait for `until`, rejecting with an AbortError when `signal` aborts first. */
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

  const state = {
    /** Engine lifecycle in call order: load:<id>, ready:<id>, send:<id>, send-aborted:<id>, unload:<id>, unloaded:<id>. */
    log: [] as string[],
    supportCalls: 0,
    /** The WebGPU check the hook awaits (null = supported with shader-f16, at once). */
    support: null as null | (() => Promise<{ supported: boolean; hasShaderF16?: boolean }>),
    /** Loads wait for this gate (null = finish at once). */
    loadGate: null as Gate | null,
    /** Unloads wait for this gate (null = finish at once). */
    unloadGate: null as Gate | null,
    /** Replies stream "partial " and then wait for this gate (null = answer at once). */
    sendGate: null as Gate | null,
    /** Called when an engine starts unloading (lets a test probe the hook at that moment). */
    onUnload: null as null | (() => void),
  };

  /** `switchesThinkingOff`: as the real adapter says it, for the model's id. */
  function createFakeAdapter(options: { modelId?: string }, switchesThinkingOff: boolean) {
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
        loaded = true;
        state.log.push(`ready:${modelId}`);
      },
      async unload(): Promise<void> {
        state.log.push(`unload:${modelId}`);
        state.onUnload?.();
        loaded = false;
        if (state.unloadGate) await state.unloadGate.promise;
        state.log.push(`unloaded:${modelId}`);
      },
      isLoaded: (): boolean => loaded,
      getModelId: (): string => modelId,
      setEnableThinking: (): void => undefined,
      async send(_request: unknown, hooks?: { onText?: (delta: string) => void; signal?: AbortSignal }) {
        state.log.push(`send:${modelId}`);
        if (state.sendGate) {
          hooks?.onText?.("partial ");
          try {
            await waitOrAbort(state.sendGate.promise, hooks?.signal);
          } catch (err) {
            state.log.push(`send-aborted:${modelId}`);
            throw err;
          }
        }
        const text = "The fake in-browser model answers.";
        hooks?.onText?.(text);
        return { text, calls: [], finishReason: "stop" };
      },
    };
  }

  function reset(): void {
    state.log = [];
    state.supportCalls = 0;
    state.support = null;
    state.loadGate = null;
    state.unloadGate = null;
    state.sendGate = null;
    state.onUnload = null;
  }

  return { gate, state, createFakeAdapter, reset };
});

vi.mock("../src/adapters", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/adapters")>();
  return {
    ...actual,
    checkWebGpuSupport: () => {
      lab.state.supportCalls += 1;
      return lab.state.support ? lab.state.support() : Promise.resolve({ supported: true, hasShaderF16: true });
    },
    // As the real adapter, it switches thinking off only for a thinking model's id.
    createWebLlmAdapter: (options: { modelId?: string } = {}) =>
      lab.createFakeAdapter(options, actual.isThinkingModelId(options.modelId ?? "fake-model")),
  };
});

const PRESET = "gemma3-1b-it-q4f16_1-MLC";
const OTHER = "Qwen3.5-0.8B-q4f16_1-MLC";
/** A thinking model (Qwen 3.5). */
const THINKING_PRESET = OTHER;
/** Generous per-test timeout (the machine may be busy). */
const SLOW = 20_000;

function renderStudio(): StudioState {
  const box: { studio?: StudioState } = {};
  function Probe() {
    box.studio = useStudioState();
    return null;
  }
  renderToStaticMarkup(
    <I18nProvider initialLocale="en">
      <Probe />
    </I18nProvider>,
  );
  if (!box.studio) throw new Error("useStudioState did not render");
  return box.studio;
}

/** Let pending promise chains and timers run for a while. */
async function settleFor(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

/** Resolves once no reply is generating (a side-effect-free probe of the busy check). */
async function waitForIdle(studio: StudioState): Promise<void> {
  await vi.waitFor(() => expect(studio.handleRegenerate("no-such-message")).toBe("empty"), { timeout: 10_000 });
}

describe("useStudioState WebLLM lifecycle (fake engine)", () => {
  beforeEach(() => {
    lab.reset();
  });

  it("loads with the fake engine and refuses to reload a loaded preset", async () => {
    const studio = renderStudio();
    await expect(studio.handleLoadWebLlm(PRESET)).resolves.toBe("ready");
    expect(lab.state.log).toEqual([`load:${PRESET}`, `ready:${PRESET}`]);
    // Already loaded: answers at once without a second engine.
    await expect(studio.handleLoadWebLlm(PRESET)).resolves.toBe("ready");
    expect(lab.state.log).toEqual([`load:${PRESET}`, `ready:${PRESET}`]);
    expect(studio.handleSend("hello")).toBe("sent");
    await waitForIdle(studio);
    expect(studio.exportConversationMarkdown()).toContain("The fake in-browser model answers.");
  }, SLOW);

  it("settles a cancelled load even when the WebGPU check never answers", async () => {
    lab.state.support = () => new Promise(() => undefined);
    const studio = renderStudio();
    const load = studio.handleLoadWebLlm(PRESET);
    await vi.waitFor(() => expect(lab.state.supportCalls).toBe(1));
    studio.handleCancelLoad();
    await expect(load).resolves.toBe("cancelled");
    // No engine was ever created.
    expect(lab.state.log).toEqual([]);
  }, SLOW);

  it("starts no new engine while an unloaded one is still freeing GPU memory", async () => {
    const studio = renderStudio();
    await expect(studio.handleLoadWebLlm(PRESET)).resolves.toBe("ready");
    const unloadGate = lab.gate();
    lab.state.unloadGate = unloadGate;
    const unloading = studio.handleUnloadWebLlm();
    await vi.waitFor(() => expect(lab.state.log).toContain(`unload:${PRESET}`));

    const next = studio.handleLoadWebLlm(OTHER);
    await settleFor(50);
    expect(lab.state.log).not.toContain(`load:${OTHER}`);

    unloadGate.open();
    await unloading;
    await expect(next).resolves.toBe("ready");
    const log = lab.state.log;
    expect(log.indexOf(`unloaded:${PRESET}`)).toBeGreaterThan(-1);
    expect(log.indexOf(`unloaded:${PRESET}`)).toBeLessThan(log.indexOf(`load:${OTHER}`));
  }, SLOW);

  it("waits for a cancelled load's engine to be released before the next load", async () => {
    const loadGate = lab.gate();
    const unloadGate = lab.gate();
    lab.state.loadGate = loadGate;
    lab.state.unloadGate = unloadGate;
    const studio = renderStudio();
    const first = studio.handleLoadWebLlm(PRESET);
    await vi.waitFor(() => expect(lab.state.log).toContain(`load:${PRESET}`));

    studio.handleCancelLoad();
    const second = studio.handleLoadWebLlm(OTHER);
    await settleFor(50);
    expect(lab.state.log).not.toContain(`load:${OTHER}`);

    unloadGate.open();
    loadGate.open();
    await expect(first).resolves.toBe("cancelled");
    await expect(second).resolves.toBe("ready");
    const log = lab.state.log;
    expect(log.lastIndexOf(`unloaded:${PRESET}`)).toBeLessThan(log.indexOf(`load:${OTHER}`));
    expect(log).not.toContain(`ready:${PRESET}`);
  }, SLOW);

  it("stops a reply on the loaded model and lets it settle before switching models", async () => {
    const studio = renderStudio();
    await expect(studio.handleLoadWebLlm(PRESET)).resolves.toBe("ready");
    lab.state.sendGate = lab.gate();
    expect(studio.handleSend("tell me a long story")).toBe("sent");
    await vi.waitFor(() => expect(lab.state.log).toContain(`send:${PRESET}`));

    const busyAtUnload: string[] = [];
    lab.state.onUnload = () => {
      busyAtUnload.push(studio.handleRegenerate("no-such-message"));
    };
    await expect(studio.handleLoadWebLlm(OTHER)).resolves.toBe("ready");

    const log = lab.state.log;
    expect(log.indexOf(`send-aborted:${PRESET}`)).toBeGreaterThan(-1);
    expect(log.indexOf(`send-aborted:${PRESET}`)).toBeLessThan(log.indexOf(`unload:${PRESET}`));
    // The stopped reply had finished (no run registered) when the engine started unloading.
    expect(busyAtUnload[0]).toBe("empty");
    // Stop keeps the partial text.
    expect(studio.exportConversationMarkdown()).toContain("partial");
  }, SLOW);

  it("labels a reply with the model it ran on, also right after a backend switch", async () => {
    const preset = WEBLLM_PRESETS.find((p) => p.id === PRESET);
    expect(preset).toBeDefined();
    const studio = renderStudio();
    await expect(studio.handleLoadWebLlm(PRESET)).resolves.toBe("ready");
    studio.setBackendTab("demo");
    studio.setInputText("Which model answers?");
    // The preset is loaded: switch back to it and send in the same call.
    expect(studio.queueSendAndLoad(PRESET)).toBe("sent");
    await waitForIdle(studio);
    const markdown = studio.exportConversationMarkdown();
    expect(markdown).toContain(`(${preset?.shortName ?? "?"})`);
    expect(markdown).not.toContain("(Demo)");
    expect(markdown).not.toContain("(No model)");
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
