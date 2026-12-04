/**
 * The scripted demo adapter without its code: `./demo.ts` (replies in four languages, ~60 kB
 * minified) is a chunk of its own that loads when the demo is picked (`preloadDemoAdapter`) or, at
 * the latest, on the first demo reply. Everything here is small and synchronous: the options, the
 * adapter's id, name and capabilities, and a `ModelAdapter` whose `send` / `generateText` wait for
 * the code, then hand over to the real adapter. While the code loads, a reply simply has no first
 * token yet; a failed load rejects that call like any other model error, and the next call tries
 * to load again.
 */
import { until } from "../harness/errors.js";
import type { ModelAdapter, ModelCapabilities } from "../harness/types.js";
import type { Locale } from "../i18n/locales.js";
import { importAppChunk } from "../lib/appUpdate.js";

/** Options for `createDemoHarnessAdapter`. */
export type DemoAdapterOptions = {
  id?: string;
  name?: string;
  contextTokens?: number;
  /** Delay in ms per streamed text chunk (defaults to 6ms in browser, 0ms in Node). */
  streamDelayMs?: number;
  /**
   * Language of the demo's scripted copy: the conversational reply, the streamed reasoning and the
   * sentences framing document facts (quoted file content is never translated). A question written
   * in Hebrew, Arabic or Russian script is answered in that language whatever this is. Default "en".
   */
  locale?: Locale;
};

/** The demo adapter's default `id`. */
export const DEMO_ADAPTER_ID = "demo-harness-simulator";

/** The demo adapter's default `name`. */
export const DEMO_ADAPTER_NAME = "Instant Harness Simulator (Demo)";

/** What the demo adapter can do (the same before and after its code has loaded). */
export function demoCapabilities(options: DemoAdapterOptions = {}): ModelCapabilities {
  return {
    contextTokens: options.contextTokens ?? 8192,
    supportsTools: true,
    supportsStreaming: true,
    tokenScale: 1.0,
  };
}

/** Creates the real demo adapter (`createDemoHarnessAdapter` of `./demo.ts`). */
export type DemoAdapterFactory = (options: DemoAdapterOptions) => ModelAdapter;

let loading: Promise<DemoAdapterFactory> | null = null;

/**
 * Load the demo's code once and share it. A failed load is forgotten, so the next call tries again
 * (the network may be back, or the page reloaded onto a new build). A failure because a newer build
 * replaced the chunk marks the page out of date (`importAppChunk`), so the UI offers a reload.
 */
export function loadDemoAdapterFactory(): Promise<DemoAdapterFactory> {
  if (loading) return loading;
  const attempt = importAppChunk(() => import("./demo.js")).then((mod) => mod.createDemoHarnessAdapter);
  loading = attempt;
  attempt.catch(() => {
    if (loading === attempt) loading = null;
  });
  return attempt;
}

/**
 * Start loading the demo's code ahead of its first reply (e.g. when the demo is picked). Never
 * throws or rejects: a failure shows on the reply that needs the code, which loads it again.
 */
export function preloadDemoAdapter(): void {
  loadDemoAdapterFactory().catch(() => undefined);
}

/**
 * A demo adapter that is usable at once and loads its code with `load` on the first `send` /
 * `generateText`. A call aborted while the code loads rejects at once (AbortError, like the real
 * adapter); a failed load rejects the call with the loader's error and is tried again on the next
 * call. `createDemoHarnessAdapter` is this with the shared loader; tests pass their own.
 */
export function createLazyDemoAdapter(
  options: DemoAdapterOptions = {},
  load: () => Promise<DemoAdapterFactory> = loadDemoAdapterFactory,
): ModelAdapter {
  let real: Promise<ModelAdapter> | null = null;
  const ready = (signal: AbortSignal | undefined): Promise<ModelAdapter> => {
    if (!real) {
      const attempt = load().then((create) => create(options));
      real = attempt;
      attempt.catch(() => {
        if (real === attempt) real = null;
      });
    }
    return until(real, signal);
  };

  return {
    id: options.id ?? DEMO_ADAPTER_ID,
    name: options.name ?? DEMO_ADAPTER_NAME,
    capabilities: demoCapabilities(options),
    async send(request, hooks) {
      const adapter = await ready(hooks?.signal);
      return adapter.send(request, hooks);
    },
    async generateText(request) {
      const adapter = await ready(request.signal);
      if (!adapter.generateText) throw new Error("The demo adapter cannot generate text.");
      return adapter.generateText(request);
    },
  };
}

/**
 * Deterministic Instant Harness Simulator (`ModelAdapter`, see `./demo.ts`), returned at once; its
 * code loads on the first reply unless `preloadDemoAdapter` fetched it already.
 */
export function createDemoHarnessAdapter(options: DemoAdapterOptions = {}): ModelAdapter {
  return createLazyDemoAdapter(options);
}
