/**
 * A recipe question asked while the in-browser model loads: it waits in the send-when-ready queue
 * with its pin, and when the model is ready the queue sends it with that pin, so code still makes
 * its first tool call (src/hooks/useStudioState.ts, the queued-send effect). And "Ask about this"
 * on a file report's finding with the four samples attached: in the in-browser model's 4K window
 * the pinned read reaches the model unmasked, also next to a file an older version stored (counted as
 * the harness loads it, profiled again). With web access on, a pinned question's first step
 * is still whole: web access makes no search of its own in turn 1. And the calls are priced at their
 * real results, which the hook gets beforehand: the errors of a log alone come with all three example
 * reads, and the overview of a handbook alone leaves the model its tool turn.
 *
 * The state hook is mounted with react-dom/client into a minimal fake DOM (the probe component
 * renders nothing), so its effects run. The adapters module is mocked: the WebGPU check, and a fake
 * in-browser engine whose load waits for a gate, with the capabilities the real WebLLM adapter gives
 * the model (its window, its tool list and how it writes a tool round). `askWithHarness` is wrapped
 * to record its options.
 * Node has no IndexedDB: the document store keeps the files in memory.
 */
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  estimateTokens,
  IndexedDbDocumentStore,
  ingestDocument,
  type AskOptions,
  type AskResult,
  type DocumentMeta,
  type ModelCapabilities,
  type ModelRequest,
  type ToolCall,
} from "keyhole-harness";
import { hasTable } from "keyhole-harness/files";
import { findingQuestion } from "../src/components/shell/fileReportAsk";
import { useStudioState, type StudioState } from "../src/hooks/useStudioState";
import { buildSampleFiles } from "../src/samples";
import { buildFileReport } from "../src/state/fileReport";

const lab = vi.hoisted(() => {
  const state = {
    /** Options of every askWithHarness call, in order. */
    asks: [] as AskOptions[],
    /** What every askWithHarness call returned, in order. */
    results: [] as AskResult[],
    /** Every request the fake engine got, in order. */
    requests: [] as ModelRequest[],
    /** The files every `recipeRun` call got, in order: with their text, or only their details. */
    recipeFiles: [] as Array<ReadonlyArray<{ meta: { id: string }; text: string } | { id: string }>>,
    /** Give the next fake engine a generateText (the WebLLM adapter has one), which asks for a search. */
    generates: false,
    /** The fake engine's replies count their requests, at this many times the estimate of their JSON (0: no count). */
    countFactor: 0,
    /** Prompts of every generateText call, in order. */
    generated: [] as string[],
    /** Opens the fake engine's load (null: it finishes at once). */
    openLoad: null as null | (() => void),
    loadGate: null as Promise<void> | null,
  };

  function holdLoad(): void {
    state.loadGate = new Promise<void>((resolve) => {
      state.openLoad = resolve;
    });
  }

  /** An engine that is never called: the real adapter is made only for its capabilities. */
  const idleEngine = { chat: { completions: { create: () => Promise.reject(new Error("not called")) } } };

  /** `capabilities`: the real WebLLM adapter's for the model (every preset has a 4K window, no token scale). */
  function createFakeEngine(modelId: string, capabilities: ModelCapabilities) {
    let loaded = false;
    return {
      id: modelId,
      name: modelId,
      capabilities,
      async load(): Promise<void> {
        if (state.loadGate) await state.loadGate;
        loaded = true;
      },
      async unload(): Promise<void> {
        loaded = false;
      },
      isLoaded: (): boolean => loaded,
      getModelId: (): string => modelId,
      setEnableThinking: (): void => undefined,
      async send(request: ModelRequest, hooks?: { onText?: (delta: string) => void }) {
        state.requests.push(request);
        const text = "From the evidence above.";
        hooks?.onText?.(text);
        const usage =
          state.countFactor > 0 ? { usage: { inputTokens: Math.round(state.countFactor * estimateTokens(JSON.stringify(request))) } } : {};
        return { text, calls: [], finishReason: "stop", ...usage };
      },
      ...(state.generates
        ? {
            async generateText(request: { prompt: string }): Promise<string> {
              state.generated.push(request.prompt);
              return "SEARCH: database quorum loss";
            },
          }
        : {}),
    };
  }

  return { state, holdLoad, createFakeEngine, idleEngine };
});

vi.mock("keyhole-harness", async (importOriginal) => {
  const actual = await importOriginal<typeof import("keyhole-harness")>();
  return {
    ...actual,
    askWithHarness: (options: AskOptions) => {
      lab.state.asks.push(options);
      return actual.askWithHarness(options).then((result) => {
        lab.state.results.push(result);
        return result;
      });
    },
  };
});

vi.mock("../src/state/recipes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/state/recipes")>();
  return {
    ...actual,
    recipeRun: (input: Parameters<typeof actual.recipeRun>[0]) => {
      lab.state.recipeFiles.push(input.documents);
      return actual.recipeRun(input);
    },
  };
});
vi.mock("../src/adapters", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/adapters")>();
  return {
    ...actual,
    checkWebGpuSupport: () => Promise.resolve({ supported: true, hasShaderF16: true }),
    createWebLlmAdapter: (options: { modelId?: string } = {}) => {
      const modelId = options.modelId ?? "fake-model";
      return lab.createFakeEngine(modelId, actual.createWebLlmAdapter({ modelId, engine: lab.idleEngine }).capabilities);
    },
  };
});

const PRESET = "gemma3-1b-it-q4f16_1-MLC";
/** Another in-browser model, to load after the first. */
const OTHER_PRESET = "gemma-2-2b-it-q4f16_1-MLC";
const SLOW = 20_000;
/**
 * The largest request the harness sends as it is in a 4K window (keyhole-harness `createHarness`): the
 * window less the answer's 512, less 8% for its estimate being under the request's count.
 */
const HARNESS_REQUEST_4K = Math.floor((4096 - 512) / 1.08);

// ---------------------------------------------------------------------------
// Fake DOM: just enough of window and document for the hook
// ---------------------------------------------------------------------------

class MemoryStorage {
  private readonly map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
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

type Listener = (event: unknown) => void;

class FakeWindow {
  readonly localStorage = new MemoryStorage();
  readonly sessionStorage = new MemoryStorage();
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

let root: Root | null = null;

async function mountStudio(): Promise<() => StudioState> {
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
  } as unknown as HTMLElement;
  const box: { studio?: StudioState } = {};
  function Probe() {
    box.studio = useStudioState();
    return null;
  }
  root = createRoot(container);
  root.render(<Probe />);
  await waitUntil(() => expect(win.listenerCount("pagehide")).toBeGreaterThan(0));
  return () => {
    if (!box.studio) throw new Error("useStudioState did not render");
    return box.studio;
  };
}

afterEach(async () => {
  lab.state.openLoad?.();
  lab.state.openLoad = null;
  lab.state.loadGate = null;
  lab.state.asks = [];
  lab.state.results = [];
  lab.state.requests = [];
  lab.state.recipeFiles = [];
  lab.state.generates = false;
  lab.state.countFactor = 0;
  lab.state.generated = [];
  root?.unmount();
  root = null;
  await sleep(20);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function firstCallsOf(options: AskOptions | undefined): Promise<ToolCall[] | null> {
  const plugin = options?.plugins?.find((item) => item.name === "pinned");
  if (!plugin) return null;
  const hooks = await plugin.start({} as never);
  return hooks.firstCalls?.() ?? [];
}

/**
 * The model's only request holds the `count` pinned results whole: each as its tool gave it, nothing
 * masked, the answer's share free. (A request over its limit has its long results halved by the
 * harness's guard before any is masked, with no event: only the results show it.)
 */
function expectWhole(result: AskResult | undefined, request: ModelRequest | undefined, count: number): void {
  expect(result?.events.some((event) => event.type === "masking_applied")).toBe(false);
  const round = request?.messages.find((message) => message.role === "tools");
  if (round?.role !== "tools") throw new Error("no tool round in the request");
  expect(round.answers).toHaveLength(count);
  for (const answer of round.answers) {
    expect(answer.result.dropped).toBeUndefined();
    expect(answer.result.error).toBeUndefined();
  }
  expect(round.answers.map((answer) => answer.result)).toEqual(ownResults(result));
  expect(result?.budgetSnapshots[0]?.totalSentTokens).toBeLessThanOrEqual(HARNESS_REQUEST_4K);
}

/** The results of turn 1's calls as their tools gave them (the harness's record of each step). */
function ownResults(result: AskResult | undefined): unknown[] {
  return (result?.steps ?? []).filter((step) => step.turn === 1).map((step) => step.result);
}

describe("the token scale a model's replies teach the harness", () => {
  it("is where the chat's next question with the model starts", async () => {
    const studio = await mountStudio();
    // The replies count their requests at about twice the harness's estimate.
    lab.state.countFactor = 2;
    await expect(studio().handleLoadWebLlm(PRESET)).resolves.toBe("ready");
    // The first question starts from the adapter's scale (WebLLM gives none: 1), and the reply's count
    // of its request moves it, by 30% of the way.
    expect(studio().handleSend("What is a token?")).toBe("sent");
    await waitUntil(() => expect(lab.state.results).toHaveLength(1));
    expect(lab.state.asks[0]?.tokenScale).toBeUndefined();
    const learned = lab.state.results[0]?.tokenScale ?? 1;
    expect(learned).toBeGreaterThan(1.2);
    await waitUntil(() => expect(studio().isRunning).toBe(false));

    // The chat's next question with the same model starts there: a pinned one, whose first step is
    // priced at the same scale.
    const sample = buildSampleFiles().find((file) => file.id === "sample-prod-outage");
    if (!sample) throw new Error("no sample log");
    const id = await studio().handlePasteDocument("app.log", sample.text);
    await waitUntil(() => expect(studio().chatDocumentIds).toEqual([id]));
    expect(studio().handleSend("Summarize the errors in app.log", { recipeId: "errors", documentId: id })).toBe("sent");
    await waitUntil(() => expect(lab.state.results).toHaveLength(2));
    expect(lab.state.asks[1]?.tokenScale).toBe(learned);
    expect(lab.state.results[1]?.budgetSnapshots[0]?.tokenScale).toBe(learned);
    expect(lab.state.results[1]?.tokenScale).not.toBe(learned);
    // Its first step reaches the model whole: the room for it was counted at that scale too.
    const calls = (await firstCallsOf(lab.state.asks[1])) ?? [];
    expect(calls.length).toBeGreaterThan(0);
    expectWhole(lab.state.results[1], lab.state.requests[1], calls.length);
  }, SLOW);

  it("is not kept for the scripted demo, whose replies' counts are made up", async () => {
    const studio = await mountStudio();
    studio().setBackendTab("demo");
    await waitUntil(() => expect(studio().backendTab).toBe("demo"));
    for (const [index, text] of ["What is a token?", "And a word?"].entries()) {
      expect(studio().handleSend(text)).toBe("sent");
      await waitUntil(() => expect(lab.state.results).toHaveLength(index + 1));
      await waitUntil(() => expect(studio().isRunning).toBe(false));
    }
    // The demo's reply reports a count far from the estimate, which the harness learns from...
    expect(lab.state.results[0]?.tokenScale).not.toBe(1);
    // ...but the chat's next question does not start from it.
    expect(lab.state.asks[1]?.tokenScale).toBeUndefined();
  }, SLOW);

  it("stays with its chat and its model: another chat, or another model, starts from the adapter's", async () => {
    const studio = await mountStudio();
    lab.state.countFactor = 2;
    await expect(studio().handleLoadWebLlm(PRESET)).resolves.toBe("ready");
    const ask = async (text: string, index: number): Promise<void> => {
      expect(studio().handleSend(text)).toBe("sent");
      await waitUntil(() => expect(lab.state.results).toHaveLength(index + 1));
      await waitUntil(() => expect(studio().isRunning).toBe(false));
    };
    await ask("What is a token?", 0);
    const first = studio().activeConversationId;
    if (!first) throw new Error("no chat");
    const learned = lab.state.results[0]?.tokenScale ?? 1;
    expect(learned).toBeGreaterThan(1.2);

    // A new chat may be in another language, which counts quite differently: it starts afresh.
    studio().newConversation();
    await waitUntil(() => expect(studio().activeConversationId).toBeNull());
    await ask("What is a word?", 1);
    expect(studio().activeConversationId).not.toBe(first);
    expect(lab.state.asks[1]?.tokenScale).toBeUndefined();

    // Back in the first chat, its next question starts from what that chat taught.
    studio().selectConversation(first);
    await waitUntil(() => expect(studio().activeConversationId).toBe(first));
    await ask("And a sentence?", 2);
    expect(lab.state.asks[2]?.tokenScale).toBe(learned);

    // Another model in that chat starts from its own adapter's.
    await expect(studio().handleLoadWebLlm(OTHER_PRESET)).resolves.toBe("ready");
    await ask("And a paragraph?", 3);
    expect(lab.state.asks[3]?.tokenScale).toBeUndefined();
  }, SLOW);
});

describe("a recipe question queued while the model loads", () => {
  it("is sent with its pin once the model is ready, so code still makes its first step", async () => {
    const studio = await mountStudio();
    // A user's log, large enough to be sent as a card (the text of the sample outage log).
    const sample = buildSampleFiles().find((file) => file.id === "sample-prod-outage");
    if (!sample) throw new Error("no sample log");
    const id = await studio().handlePasteDocument("app.log", sample.text);
    await waitUntil(() => expect(studio().chatDocumentIds).toEqual([id]));

    lab.holdLoad();
    const load = studio().handleLoadWebLlm(PRESET);
    const pin = { recipeId: "errors", documentId: id };
    expect(studio().handleSend("Summarize the errors in app.log", pin)).toBe("queued");
    await waitUntil(() => expect(studio().queuedPrompt).toMatchObject({ text: "Summarize the errors in app.log", pin }));
    expect(lab.state.asks).toHaveLength(0);

    lab.state.openLoad?.();
    await expect(load).resolves.toBe("ready");
    // The queue sent it: one question, with the pinned plugin, on the pinned file.
    await waitUntil(() => expect(lab.state.asks).toHaveLength(1));
    const calls = await firstCallsOf(lab.state.asks[0]);
    expect(calls?.[0]).toMatchObject({ id: "pinned_1", name: "search_document", args: { document_id: id, group_by: "shape" } });
    expect(calls?.every((call) => call.args.document_id === id)).toBe(true);
    // The search and the lines of all three top error entries: priced at their real results, they
    // fit the 4K window whole, though only the answer request, where the WebLLM adapter lists no
    // tools, only its note against tool calls: the answer comes on turn 2.
    expect(calls?.map((call) => call.args.start_line ?? call.name)).toEqual(["search_document", 2, 28, 367]);
    expect(lab.state.asks[0]?.maxTurns).toBe(2);
    await waitUntil(() => expect(lab.state.results).toHaveLength(1));
    expectWhole(lab.state.results[0], lab.state.requests[0], 4);
    await waitUntil(() => expect(studio().queuedPrompt).toBeNull());
    // The question keeps its pin in the chat (so Regenerate runs the same step).
    await waitUntil(() => expect(studio().conversations[0]?.messages[0]).toMatchObject({ role: "user", pin }));
    await waitUntil(() => expect(studio().isRunning).toBe(false));
  }, SLOW);
});

describe("Ask about this on a finding, with the four samples in the in-browser model's 4K window", () => {
  it("reads the finding's lines before the model answers, and the harness does not mask them", async () => {
    const studio = await mountStudio();
    await studio().handleLoadSamples();
    await waitUntil(() => expect(studio().chatDocumentIds).toHaveLength(4));
    await expect(studio().handleLoadWebLlm(PRESET)).resolves.toBe("ready");

    // The FATAL entry's finding, as the file report's "Ask about this" sends it.
    const spec = buildSampleFiles().find((file) => file.id === "sample-prod-outage");
    if (!spec) throw new Error("no sample log");
    const log = await ingestDocument({ id: spec.id, name: spec.name, mimeType: spec.mimeType, text: spec.text });
    const finding = (await buildFileReport(log)).findings.find((item) => item.line === 368);
    if (!finding) throw new Error("no finding at line 368");
    const question = findingQuestion(finding, log.meta.id, log.meta.name, "en");
    if (!question?.pin) throw new Error("no pin");
    expect(studio().handleSend(question.text, question.pin)).toBe("sent");
    await waitUntil(() => expect(lab.state.results).toHaveLength(1));
    await waitUntil(() => expect(studio().isRunning).toBe(false));

    // The room was counted with the files as the harness loads them: the note, sent inline, with its
    // text from the store, so it is counted as it is sent; the cards with their details.
    const files = lab.state.recipeFiles[0] ?? [];
    expect(files.map((file) => ("meta" in file ? file.meta.id : file.id)).sort()).toEqual([...studio().chatDocumentIds].sort());
    expect(files.flatMap((file) => ("meta" in file && file.text.length > 0 ? [file.meta.id] : []))).toEqual(["sample-tiny-note"]);
    // The pinned read, made by code as turn 1, from the finding's first line.
    const calls = await firstCallsOf(lab.state.asks[0]);
    expect(calls).toHaveLength(1);
    expect(calls?.[0]).toMatchObject({ name: "read_document", args: { document_id: log.meta.id, start_line: question.pin.startLine } });
    // The model's only request holds its result whole: nothing masked to fit the window.
    const [result] = lab.state.results;
    expect(result?.events.some((event) => event.type === "masking_applied")).toBe(false);
    expect(lab.state.requests).toHaveLength(1);
    const round = lab.state.requests[0]?.messages.find((message) => message.role === "tools");
    if (round?.role !== "tools") throw new Error("no tool round in the request");
    expect(round.answers).toHaveLength(1);
    expect(round.answers[0]?.result.dropped).toBeUndefined();
    expect(String(round.answers[0]?.result.content)).toContain(`${question.pin.startLine}| `);
    expect(round.answers.map((answer) => answer.result)).toEqual(ownResults(result));
    expect(result?.budgetSnapshots[0]?.totalSentTokens).toBeLessThanOrEqual(HARNESS_REQUEST_4K);
  }, SLOW);

  it("counts no file the store no longer has (one another tab deleted), as the harness sends none", async () => {
    const studio = await mountStudio();
    await studio().handleLoadSamples();
    await waitUntil(() => expect(studio().chatDocumentIds).toHaveLength(4));
    await expect(studio().handleLoadWebLlm(PRESET)).resolves.toBe("ready");
    // The note, sent inline, is gone from the store, though this tab still lists it with the chat.
    const gone = "sample-tiny-note";
    expect(studio().chatDocumentIds).toContain(gone);
    const read = IndexedDbDocumentStore.prototype.get;
    const readMeta = IndexedDbDocumentStore.prototype.getMeta;
    vi.spyOn(IndexedDbDocumentStore.prototype, "get").mockImplementation(async function (this: IndexedDbDocumentStore, id: string) {
      return id === gone ? undefined : read.call(this, id);
    });
    vi.spyOn(IndexedDbDocumentStore.prototype, "getMeta").mockImplementation(async function (this: IndexedDbDocumentStore, id: string) {
      return id === gone ? undefined : readMeta.call(this, id);
    });

    const spec = buildSampleFiles().find((file) => file.id === "sample-prod-outage");
    if (!spec) throw new Error("no sample log");
    const log = await ingestDocument({ id: spec.id, name: spec.name, mimeType: spec.mimeType, text: spec.text });
    const finding = (await buildFileReport(log)).findings.find((item) => item.line === 368);
    if (!finding) throw new Error("no finding at line 368");
    const question = findingQuestion(finding, log.meta.id, log.meta.name, "en");
    if (!question?.pin) throw new Error("no pin");
    expect(studio().handleSend(question.text, question.pin)).toBe("sent");
    await waitUntil(() => expect(lab.state.results).toHaveLength(1));
    await waitUntil(() => expect(studio().isRunning).toBe(false));

    // The room was counted with the three files the harness loaded, not the note.
    const files = lab.state.recipeFiles[0] ?? [];
    expect(files.map((file) => ("meta" in file ? file.meta.id : file.id)).sort()).toEqual(
      studio().chatDocumentIds.filter((id) => id !== gone).sort(),
    );
    expect(lab.state.asks[0]?.documentIds).toContain(gone);
    // ...and the request holds nothing of it.
    expect(JSON.stringify(lab.state.requests[0])).not.toContain("tiny-note");
    const [result] = lab.state.results;
    const round = lab.state.requests[0]?.messages.find((message) => message.role === "tools");
    if (round?.role !== "tools") throw new Error("no tool round in the request");
    expect(round.answers.map((answer) => answer.result)).toEqual(ownResults(result));
  }, SLOW);

  it("counts a file an older version stored as the harness loads it: profiled again, with its tables", async () => {
    const studio = await mountStudio();
    await studio().handleLoadSamples();
    await waitUntil(() => expect(studio().chatDocumentIds).toHaveLength(4));
    // The log and the handbook only: no CSV that would have the table tool declared anyway.
    for (const id of ["sample-sales-2026", "sample-tiny-note"]) studio().detachDocument(id);
    await waitUntil(() => expect([...studio().chatDocumentIds].sort()).toEqual(["sample-arch-handbook", "sample-prod-outage"]));
    await expect(studio().handleLoadWebLlm(PRESET)).resolves.toBe("ready");
    // The store holds the handbook as the release before table profiles stored it: no `tables`. The
    // harness profiles it again when it loads it, and then has aggregate_table and the card's table.
    const old = "sample-arch-handbook";
    const withoutTables = (meta: DocumentMeta): DocumentMeta => {
      const { tables: _tables, tableCount: _count, ...rest } = meta;
      return rest;
    };
    const read = IndexedDbDocumentStore.prototype.get;
    const readMeta = IndexedDbDocumentStore.prototype.getMeta;
    vi.spyOn(IndexedDbDocumentStore.prototype, "get").mockImplementation(async function (this: IndexedDbDocumentStore, id: string) {
      const doc = await read.call(this, id);
      return doc && id === old ? { ...doc, meta: withoutTables(doc.meta) } : doc;
    });
    vi.spyOn(IndexedDbDocumentStore.prototype, "getMeta").mockImplementation(async function (this: IndexedDbDocumentStore, id: string) {
      const meta = await readMeta.call(this, id);
      return meta && id === old ? withoutTables(meta) : meta;
    });
    // This version found tables in it; the stored details have none.
    const ingested = studio().documents.find((meta) => meta.id === old);
    expect(ingested && [hasTable(ingested), hasTable(withoutTables(ingested))]).toEqual([true, false]);

    const spec = buildSampleFiles().find((file) => file.id === "sample-prod-outage");
    if (!spec) throw new Error("no sample log");
    const log = await ingestDocument({ id: spec.id, name: spec.name, mimeType: spec.mimeType, text: spec.text });
    const finding = (await buildFileReport(log)).findings.find((item) => item.line === 368);
    if (!finding) throw new Error("no finding at line 368");
    const question = findingQuestion(finding, log.meta.id, log.meta.name, "en");
    if (!question?.pin) throw new Error("no pin");
    expect(studio().handleSend(question.text, question.pin)).toBe("sent");
    await waitUntil(() => expect(lab.state.results).toHaveLength(1));
    await waitUntil(() => expect(studio().isRunning).toBe(false));

    // The pinned read reaches the model whole, next to the table tool the harness declares for the
    // handbook: the room was counted with the handbook as the harness sent it, with its tables.
    const request = lab.state.requests[0];
    expect((request?.tools ?? []).map((tool) => tool.name)).toContain("aggregate_table");
    expectWhole(lab.state.results[0], request, 1);
    const handbook = (lab.state.recipeFiles[0] ?? []).find((file) => ("meta" in file ? file.meta.id : file.id) === old);
    expect(handbook && hasTable(("meta" in handbook ? handbook.meta : handbook) as DocumentMeta)).toBe(true);
  }, SLOW);
});

describe("a recipe question with web access on, in the in-browser model's 4K window", () => {
  it("gets its first step whole: web access neither asks the model nor searches in turn 1", async () => {
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (input: unknown) => {
      fetched.push(String(input));
      return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    });
    const studio = await mountStudio();
    const sample = buildSampleFiles().find((file) => file.id === "sample-prod-outage");
    if (!sample) throw new Error("no sample log");
    // A pasted file's id ends in 8 random characters (keyhole-harness `ingestDocument`), which the system
    // text, the file's card and every call carry: a token or so either way. About one id in 600 fits the
    // third read (aaaaaaaa does). Fixed here.
    vi.spyOn(crypto, "randomUUID").mockReturnValue("4f1a9c2e-5b7d-4e08-9a31-c6d2f0b8e417");
    const id = await studio().handlePasteDocument("app.log", sample.text);
    expect(id).toBe("app.log-4f1a9c2e");
    await waitUntil(() => expect(studio().chatDocumentIds).toEqual([id]));
    studio().setConfig((config) => ({ ...config, webAccess: "keyless" }));
    await waitUntil(() => expect(studio().config.webAccess).toBe("keyless"));
    lab.state.generates = true;
    await expect(studio().handleLoadWebLlm(PRESET)).resolves.toBe("ready");

    const pin = { recipeId: "errors", documentId: id };
    expect(studio().handleSend("Summarize the errors in app.log", pin)).toBe("sent");
    await waitUntil(() => expect(lab.state.results).toHaveLength(1));
    await waitUntil(() => expect(studio().isRunning).toBe(false));

    // Web access is on for the question, with its rules and its tools for the model's own turns.
    const plugins = lab.state.asks[0]?.plugins?.map((plugin) => plugin.name);
    expect(plugins).toEqual(["web", "pinned"]);
    const request = lab.state.requests[0];
    expect(request?.system).toContain("Results marked untrusted");
    expect((request?.tools ?? []).map((tool) => tool.name)).toContain("web_search");
    // But turn 1 is the recipe's: no model call to decide on a search, no search.
    expect(lab.state.generated).toEqual([]);
    expect(fetched).toEqual([]);
    // The search and the examples of its top two groups, the FATAL root cause among them. The third
    // group's example does not fit next to the web rules in the room the Studio leaves, with its
    // margin and its high estimates: the harness alone would have sent it whole.
    const [result] = lab.state.results;
    expect(result?.steps.map((step) => [step.turn, step.name])).toEqual([
      [1, "search_document"],
      [1, "read_document"],
      [1, "read_document"],
    ]);
    expectWhole(result, request, 3);
    expect(JSON.stringify(request?.messages)).toContain("lost quorum");
  }, SLOW);
});

describe("an outline question on a handbook alone, in the in-browser model's 4K window", () => {
  it("keeps the model's tool turn: the overview, run beforehand, is priced at its result", async () => {
    const studio = await mountStudio();
    const sample = buildSampleFiles().find((file) => file.id === "sample-arch-handbook");
    if (!sample) throw new Error("no sample handbook");
    const id = await studio().handlePasteDocument("handbook.md", sample.text);
    await waitUntil(() => expect(studio().chatDocumentIds).toEqual([id]));
    lab.state.generates = true;
    await expect(studio().handleLoadWebLlm(PRESET)).resolves.toBe("ready");

    expect(studio().handleSend("Give me an outline of handbook.md", { recipeId: "outline", documentId: id })).toBe("sent");
    await waitUntil(() => expect(lab.state.results).toHaveLength(1));
    await waitUntil(() => expect(studio().isRunning).toBe(false));
    expect(await firstCallsOf(lab.state.asks[0])).toEqual([{ id: "pinned_1", name: "get_document_overview", args: { document_id: id } }]);
    // Three turns: the model's first request declares the tools, so it can read a section next.
    expect(lab.state.asks[0]?.maxTurns).toBe(3);
    const request = lab.state.requests[0];
    expect(request?.toolChoice).toBe("auto");
    expectWhole(lab.state.results[0], request, 1);
    // The tool list that request sends, as the adapter writes it, is counted in what was sent (the
    // model the question got passes the adapter's capabilities through): the answer's share stays free.
    const listed = lab.state.asks[0]?.model.capabilities.toolListText?.(request?.tools ?? [], "auto") ?? "";
    expect(listed).toContain("search_document");
    const snapshot = lab.state.results[0]?.budgetSnapshots[0];
    expect(snapshot?.toolListTokens).toBe(Math.ceil(estimateTokens(listed) * (snapshot?.tokenScale ?? 1)));
  }, SLOW);
});
