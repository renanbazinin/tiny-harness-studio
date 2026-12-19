/**
 * The table skill through the Studio's own path: files added as a user adds them (the acceptance
 * files, read by the upload reader), a question sent with `handleSend`, and the run the state hook
 * makes (`startRun` → `askWithHarness`). The model is a fake with a 4K window that never calls a tool
 * and fills in the form: code makes the call from the form, and the request the model answers holds
 * the number. A reply stopped after its form keeps its skill run in the run's events, where the
 * acceptance runner reads it. And when the Studio turns the skills off: the Skills setting, a
 * bypassed harness.
 *
 * The state hook is mounted with react-dom/client into a minimal fake DOM (the probe component
 * renders nothing), so its effects run. The adapters module is mocked: the WebGPU check, and an
 * in-browser engine that sends every request to the fake made for the question. `askWithHarness` is
 * wrapped to record its options and results. Node has no IndexedDB: the document store keeps the
 * files in memory.
 */
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { AskOptions, AskResult, ModelAdapter, ModelRequest, ModelToolRound, ToolResult } from "keyhole-harness";
import { fakeBehaviors, fakeModel } from "keyhole-harness/testing";
import { loadFiles, type FileKey, type LoadedFile } from "../acceptance/expected";
import { skillScoresOf } from "../acceptance/scoreCard";
import { useStudioState, type StudioState } from "../src/hooks/useStudioState";

const lab = vi.hoisted(() => ({
  /** Options of every askWithHarness call, in order. */
  asks: [] as AskOptions[],
  /** What every askWithHarness call returned, in order. */
  results: [] as AskResult[],
  /** The model the engine sends every request to: a fake made for the question asked next. */
  model: null as (ModelAdapter & { readonly requests: ModelRequest[] }) | null,
}));

vi.mock("keyhole-harness", async (importOriginal) => {
  const actual = await importOriginal<typeof import("keyhole-harness")>();
  return {
    ...actual,
    askWithHarness: (options: AskOptions) => {
      lab.asks.push(options);
      return actual.askWithHarness(options).then((result) => {
        lab.results.push(result);
        return result;
      });
    },
  };
});

vi.mock("../src/adapters", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/adapters")>();
  const { fakeModel: fake } = await import("keyhole-harness/testing");
  /** The fakes' capabilities: a 4K window, tools, streaming, thinking that can be switched off. */
  const capabilities = fake({ plan: { answer: () => "" }, contextTokens: 4096 }).capabilities;
  return {
    ...actual,
    checkWebGpuSupport: () => Promise.resolve({ supported: true, hasShaderF16: true }),
    createWebLlmAdapter: (options: { modelId?: string } = {}) => {
      const modelId = options.modelId ?? "fake-model";
      let loaded = false;
      return {
        id: modelId,
        name: modelId,
        capabilities,
        async load(): Promise<void> {
          loaded = true;
        },
        async unload(): Promise<void> {
          loaded = false;
        },
        isLoaded: (): boolean => loaded,
        getModelId: (): string => modelId,
        setEnableThinking: (): void => undefined,
        send(request: ModelRequest, hooks?: Parameters<ModelAdapter["send"]>[1]) {
          if (!lab.model) throw new Error("no fake model for this question");
          return lab.model.send(request, hooks);
        },
      };
    },
  };
});

const PRESET = "gemma3-1b-it-q4f16_1-MLC";
const SLOW = 30_000;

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
  lab.asks = [];
  lab.results = [];
  lab.model = null;
  root?.unmount();
  root = null;
  await sleep(20);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// The acceptance files and questions
// ---------------------------------------------------------------------------

/** Node's fs, without Node's types in the project (as test/acceptance.test.ts does). */
type Fs = { readFileSync(path: URL): Uint8Array };
const { readFileSync } = (globalThis as unknown as { process: { getBuiltinModule(id: "node:fs"): Fs } }).process.getBuiltinModule("node:fs");
const FIXTURES = new URL("./fixtures/spreadsheets/", import.meta.url);

let files: Record<FileKey, LoadedFile>;

beforeAll(async () => {
  files = await loadFiles(async (name) => new Uint8Array(readFileSync(new URL(name, FIXTURES))));
}, 30_000);

type Case = {
  file: FileKey;
  question: string;
  /** What a careful model writes in the form. */
  picks: Record<string, string | readonly string[]>;
  /** The metric code computes, and its value (acceptance/expected.ts). */
  metric: string;
  value: number;
};

const CASES: readonly Case[] = [
  {
    file: "sales",
    question: "What is the total revenue for the Europe region?",
    picks: { operation: "sum", column: "revenue", filters: ["Europe"] },
    metric: "sum:revenue",
    value: 909530,
  },
  {
    file: "sales",
    question: "How many orders are for the product HarnessPro?",
    picks: { operation: "count", column: "none", filters: ["HarnessPro"] },
    metric: "count",
    value: 306,
  },
  {
    file: "tax",
    question: "How many trades of UMBRELLA INC are in this file?",
    picks: { operation: "count", column: "none", filters: ["UMBRELLA INC"] },
    metric: "count",
    value: 3,
  },
  {
    file: "cards",
    question: "What is the total amount charged on the card ending 9012?",
    picks: { operation: "sum", column: "Amount", filters: ["Card ending 9012"] },
    metric: "sum:Amount",
    value: 1273.9,
  },
];

/** The first group's value of `metric` in an aggregate_table result. */
function metricOf(result: ToolResult | undefined, metric: string): unknown {
  const groups = (result as { groups?: Array<{ values?: Record<string, unknown> }> } | undefined)?.groups;
  return groups?.[0]?.values?.[metric];
}

/** A fake with a 4K window that never calls a tool, fills in the form with `picks`, and answers with the number it was given. */
function fakeFor(picks: Case["picks"], metric: string) {
  return fakeModel({
    behavior: fakeBehaviors.nonCaller,
    contextTokens: 4096,
    plan: {
      picks,
      answer: (number) => (number === undefined ? "I could not find it." : `It is ${number}.`),
      evidenceNumber: (results) => {
        const value = metricOf(results[0], metric);
        return typeof value === "number" ? String(value) : undefined;
      },
    },
  });
}

/** Adds the file as a user does (the file input's File), in a new chat. */
async function attach(studio: () => StudioState, file: LoadedFile): Promise<void> {
  studio().newConversation();
  await waitUntil(() => expect(studio().activeConversationId).toBeNull());
  for (const id of studio().chatDocumentIds) studio().detachDocument(id);
  await waitUntil(() => expect(studio().chatDocumentIds).toEqual([]));
  const ids = await studio().handleUploadFiles([new File([new Uint8Array(file.bytes)], file.name, { type: file.type })]);
  await waitUntil(() => expect(studio().chatDocumentIds).toEqual(ids));
}

/** Sends `question` and waits for the reply to end. */
async function ask(studio: () => StudioState, question: string): Promise<void> {
  const before = lab.results.length;
  expect(studio().handleSend(question)).toBe("sent");
  await waitUntil(() => expect(lab.results).toHaveLength(before + 1), 15_000);
  await waitUntil(() => expect(studio().isRunning).toBe(false));
}

describe("the table skill through the Studio's own path", () => {
  it(
    "a model that never calls a tool gets the number: code makes the call from the form, before the model's request",
    async () => {
      const studio = await mountStudio();
      await expect(studio().handleLoadWebLlm(PRESET)).resolves.toBe("ready");
      for (const item of CASES) {
        const label = item.question;
        const model = fakeFor(item.picks, item.metric);
        lab.model = model;
        await attach(studio, files[item.file]);
        await ask(studio, item.question);

        // The Studio asked with the skills on (the default): it passed nothing.
        expect(lab.asks.at(-1)?.skills, label).toBeUndefined();
        const result = lab.results.at(-1);
        // The file as the Studio sends it at a 4K window: sales.csv as a card.
        if (item.file === "sales") expect(result?.plan.searchable.map((meta) => meta.name), label).toEqual([files.sales.name]);
        expect(result?.skills?.map((run) => [run.skill, run.outcome, run.asks]), label).toEqual([["table-number", "ran", 1]]);

        // A form, then the one request the model answers: its tool round is code's call, with the number.
        expect(model.requests.map((request) => request.purpose ?? "turn"), label).toEqual(["form", "turn"]);
        const answered = model.requests[1];
        const round = answered?.messages.find((message): message is ModelToolRound => message.role === "tools");
        expect(round?.calls.map((call) => [call.id, call.name]), label).toEqual([["skill_1", "aggregate_table"]]);
        expect(metricOf(round?.answers[0]?.result, item.metric), label).toBe(item.value);

        // The reply: the answer, its requests (the form is one, and no turn), the notice and the call.
        const reply = studio().messages.at(-1);
        expect(reply?.role, label).toBe("assistant");
        expect(reply?.text, label).toBe(`It is ${item.value}.`);
        expect(reply?.metrics?.requestLog?.map((entry) => entry.kind), label).toEqual(["form", "turn"]);
        expect(reply?.metrics?.requests, label).toBe(2);
        expect(reply?.metrics?.turns, label).toBe(2);
        const notices = (reply?.activity ?? []).filter((step) => step.kind === "notice" && step.code === "skill-form");
        expect(notices, label).toHaveLength(1);
        expect(notices[0], label).toMatchObject({ turn: 0, tone: "info", params: { outcome: "ran" } });
        expect(reply?.toolSteps?.map((step) => [step.id, step.name, step.turn]), label).toEqual([["skill_1", "aggregate_table", 1]]);
        expect(reply?.activity?.some((step) => step.kind === "tool" && step.callId === "skill_1"), label).toBe(true);
        // The call is exact evidence, and the model did not run out of steps.
        expect(reply?.evidence?.outOfSteps ?? false, label).toBe(false);
        expect(reply?.evidence?.exact, label).toBeDefined();
      }
    },
    SLOW,
  );

  it(
    "keeps the skill run of a reply stopped after its form in the run's events, where the acceptance runner reads it",
    async () => {
      const studio = await mountStudio();
      await expect(studio().handleLoadWebLlm(PRESET)).resolves.toBe("ready");
      const item = CASES[0]!;
      const fake = fakeFor(item.picks, item.metric);
      // The form is filled in; the request the model answers runs until the reply is stopped.
      const requests: ModelRequest[] = [];
      lab.model = {
        id: fake.id,
        capabilities: fake.capabilities,
        requests,
        send(request, hooks) {
          requests.push(request);
          if (request.purpose === "form") return fake.send(request, hooks);
          return new Promise((_resolve, reject) => {
            hooks?.signal?.addEventListener("abort", () => reject(new DOMException("Stopped.", "AbortError")));
          });
        },
      };
      await attach(studio, files[item.file]);
      expect(studio().handleSend(item.question)).toBe("sent");
      await waitUntil(() => expect(requests.map((request) => request.purpose ?? "turn")).toEqual(["form", "turn"]));
      studio().handleStop();
      await waitUntil(() => expect(studio().isRunning).toBe(false));

      // No result: the reply was stopped. The run's events keep its skill run, with code's call.
      expect(lab.results).toHaveLength(0);
      expect(studio().lastResult).toBeNull();
      expect(studio().messages.at(-1)?.metrics?.finishReason).toBe("aborted");
      expect(skillScoresOf(studio().events)).toMatchObject([
        {
          skill: "table-number",
          outcome: "ran",
          asks: 1,
          misses: [],
          call: { metrics: ["sum:revenue"], filters: [{ column: "region", op: "=", value: "Europe" }] },
        },
      ]);
    },
    SLOW,
  );

  it(
    "passes skills: false with the Skills setting off, and with the harness bypassed",
    async () => {
      const studio = await mountStudio();
      await expect(studio().handleLoadWebLlm(PRESET)).resolves.toBe("ready");
      const item = CASES[0]!;

      studio().setConfig((config) => ({ ...config, skills: false }));
      await waitUntil(() => expect(studio().config.skills).toBe(false));
      let model = fakeFor(item.picks, item.metric);
      lab.model = model;
      await attach(studio, files[item.file]);
      await ask(studio, item.question);
      expect(lab.asks.at(-1)?.skills).toBe(false);
      expect(lab.results.at(-1)?.skills).toBeUndefined();
      // No form: the model's own request comes first, and the model calls nothing.
      expect(model.requests.map((request) => request.purpose ?? "turn")).toEqual(["turn"]);
      expect(studio().messages.at(-1)?.metrics?.requestLog?.map((entry) => entry.kind)).toEqual(["turn"]);

      studio().setConfig((config) => ({ ...config, skills: true, bypassHarness: true }));
      await waitUntil(() => expect(studio().config.bypassHarness).toBe(true));
      model = fakeFor(item.picks, item.metric);
      lab.model = model;
      await ask(studio, item.question);
      expect(lab.asks.at(-1)?.skills).toBe(false);
      expect(model.requests.some((request) => request.purpose === "form")).toBe(false);
    },
    SLOW,
  );
});
