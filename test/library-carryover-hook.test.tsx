/**
 * The library the previous version left, on the first starts of this version. That version sent
 * every library file with every question and saved no chats; this one sends a chat's own files, and
 * a new chat starts with none. Until this browser has a chat, a library left without any stored chat
 * goes to the new-chat draft with a toast at every start (drafts are not saved), the demo's sample
 * files excepted. A flag in localStorage ends it once nothing is left to carry. Also: the startup
 * read of the library, when it lands after a newer list, keeps that list.
 *
 * The state hook is mounted with react-dom/client into a minimal fake DOM (the probe component
 * renders nothing). `window.localStorage` is an in-memory store shared by the whole file (the
 * conversation store binds to it once) and cleared before every test. The harness module is mocked
 * so that the document store of every mount reads and writes one memory store, as IndexedDB keeps
 * the library between page loads: a test fills the library before mounting, a remount finds it
 * again. `list()` answers with the library as it is when called, as a read-only IndexedDB
 * transaction does, and a test can hold the answer of the startup read until it opens a gate. The
 * adapters module is mocked: the WebGPU check, and a fake in-browser engine that records what it is
 * sent.
 */
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ingestDocument, type DocumentMeta, type MemoryDocumentStore, type StoredDocument } from "keyhole-harness";
import { createWebLlmAdapter as createRealWebLlmAdapter } from "keyhole-harness/webllm";
import { createWebLlmAdapter } from "../src/adapters";
import { useStudioState, type StudioState } from "../src/hooks/useStudioState";
import { buildSampleFiles, SAMPLE_FILE_IDS } from "../src/samples";
import { CONVERSATION_STORAGE_KEY_PREFIX, createConversationStore } from "../src/state/conversations";
import type { Conversation } from "../src/state/types";

const lab = vi.hoisted(() => {
  type Gate = { promise: Promise<void>; open: () => void };

  const state = {
    /** The browser's IndexedDB: one document store for every mount (set by the harness mock). */
    db: null as MemoryDocumentStore | null,
    /**
     * Holds the answer of the next `list()` of the document store until it opens. Set before
     * mounting, that is the startup read; the lists after it (the refresh when a file is added or
     * deleted) answer at once.
     */
    heldList: null as Gate | null,
    /** Every gate of the test, opened after it. */
    gates: [] as Gate[],
    /** Each request the fake in-browser engine was sent, as JSON. */
    requests: [] as string[],
  };

  function gate(): Gate {
    let open: () => void = () => undefined;
    const promise = new Promise<void>((resolve) => {
      open = resolve;
    });
    const made = { promise, open };
    state.gates.push(made);
    return made;
  }

  /** `switchesThinkingOff`: as the real adapter says it, for the model's id. */
  function createFakeEngine(modelId: string, switchesThinkingOff: boolean) {
    let loaded = false;
    return {
      id: modelId,
      name: modelId,
      capabilities: { contextTokens: 4096, supportsTools: true, supportsStreaming: true, switchesThinkingOff },
      async load(): Promise<void> {
        loaded = true;
      },
      async unload(): Promise<void> {
        loaded = false;
      },
      isLoaded: (): boolean => loaded,
      getModelId: (): string => modelId,
      setEnableThinking: (): void => undefined,
      async send(request: unknown, hooks?: { onText?: (delta: string) => void }) {
        state.requests.push(JSON.stringify(request));
        const text = "The fake in-browser model answers.";
        hooks?.onText?.(text);
        return { text, calls: [], finishReason: "stop" };
      },
    };
  }

  return { gate, state, createFakeEngine };
});

vi.mock("keyhole-harness", async (importOriginal) => {
  const actual = await importOriginal<typeof import("keyhole-harness")>();
  const db = new actual.MemoryDocumentStore();
  lab.state.db = db;
  /** Each page load opens its own store on the same documents, as with IndexedDB. */
  class BrowserDocumentStore {
    put(doc: StoredDocument): Promise<void> {
      return db.put(doc);
    }
    get(id: string): Promise<StoredDocument | undefined> {
      return db.get(id);
    }
    getMeta(id: string): Promise<DocumentMeta | undefined> {
      return db.getMeta(id);
    }
    readLines(id: string, startLine: number, endLine: number): Promise<string[]> {
      return db.readLines(id, startLine, endLine);
    }
    async list(): Promise<DocumentMeta[]> {
      const held = lab.state.heldList;
      lab.state.heldList = null;
      // The library as it is now: a read-only transaction sees no write that starts after it.
      const metas = await db.list();
      if (held) await held.promise;
      return metas;
    }
    delete(id: string): Promise<boolean> {
      return db.delete(id);
    }
    clear(): Promise<void> {
      return db.clear();
    }
  }
  return { ...actual, IndexedDbDocumentStore: BrowserDocumentStore };
});

vi.mock("../src/adapters", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/adapters")>();
  return {
    ...actual,
    checkWebGpuSupport: () => Promise.resolve({ supported: true, hasShaderF16: true }),
    // As the real adapter, it switches thinking off only for a thinking model's id.
    createWebLlmAdapter: (options: { modelId?: string } = {}) => {
      const modelId = options.modelId ?? "fake-model";
      return lab.createFakeEngine(modelId, actual.isThinkingModelId(modelId));
    },
  };
});

const FLAG_KEY = "tiny-harness.library-carryover.v1";
const PRESET = "gemma3-1b-it-q4f16_1-MLC";
/** A thinking model (Qwen 3.5). */
const THINKING_PRESET = "Qwen3.5-0.8B-q4f16_1-MLC";
const SLOW = 20_000;

type LibraryFile = { id: string; name: string; mimeType?: string; text: string };

const NOTES: LibraryFile = { id: "doc-notes", name: "notes.txt", text: "Alpha beta gamma.\nThe deploy key rotates on Fridays.\n" };
const ERRORS: LibraryFile = { id: "doc-errors", name: "errors.csv", mimeType: "text/csv", text: "level,count\nERROR,3\nWARN,7\n" };
const PASTED_TEXT = "Pasted while the library was still loading.\n";

/** A sample file as the previous version's "Load samples" stored it. */
function sampleFile(id: string): LibraryFile {
  const sample = buildSampleFiles().find((s) => s.id === id);
  if (!sample) throw new Error(`no sample file ${id}`);
  return { id: sample.id, name: sample.name, mimeType: sample.mimeType, text: sample.text };
}

const SAMPLE_IDS = [...SAMPLE_FILE_IDS];

const EARLIER_CHAT: Conversation = {
  id: "chat-earlier",
  title: "Earlier chat",
  createdAt: 1_000,
  updatedAt: 2_000,
  messages: [
    { id: "u-1", role: "user", text: "Hello", createdAt: 1_000 },
    { id: "a-1", role: "assistant", text: "Hi there.", createdAt: 2_000 },
  ],
  documentIds: [],
};

/** Put files in the library before the page loads. */
async function fillLibrary(...files: LibraryFile[]): Promise<void> {
  const db = lab.state.db;
  if (!db) throw new Error("the harness mock did not run");
  for (const file of files) await db.put(await ingestDocument(file));
}

function idsOf(docs: readonly { id: string }[]): string[] {
  return docs.map((doc) => doc.id);
}

// ---------------------------------------------------------------------------
// Fake DOM
// ---------------------------------------------------------------------------

/** In-memory Web Storage (shared by the file: the conversation store binds to it once). */
class MemoryStorage {
  private readonly map = new Map<string, string>();
  /** Writes throw, as they do when browser storage is full. */
  refuseWrites = false;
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
    if (this.refuseWrites) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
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

type Listener = (event: unknown) => void;

class FakeWindow {
  readonly sessionStorage = new MemoryStorage();
  readonly event = undefined;
  readonly HTMLIFrameElement = class {};
  readonly location = { origin: "http://localhost" };
  private readonly listeners = new Map<string, Set<Listener>>();
  constructor(
    readonly document: FakeDocument,
    private readonly storageBlocked: boolean,
  ) {}
  /** Throws while site data is blocked, as browsers do. */
  get localStorage(): MemoryStorage {
    if (this.storageBlocked) throw new DOMException("The operation is insecure.", "SecurityError");
    return storage;
  }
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

function installFakeDom(storageBlocked: boolean): { win: FakeWindow; container: HTMLElement } {
  const doc = new FakeDocument();
  const win = new FakeWindow(doc, storageBlocked);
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
// Mounting and waiting
// ---------------------------------------------------------------------------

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

type Mounted = { studio: () => StudioState; root: Root; win: FakeWindow };
let mounted: Mounted | null = null;

/** Load the page: mount the hook (its startup snapshot reads localStorage once). */
async function mount(options: { storageBlocked?: boolean } = {}): Promise<Mounted> {
  const { win, container } = installFakeDom(options.storageBlocked === true);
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
    root,
    win,
  };
  mounted = app;
  return app;
}

/** Close the page (the library stays, as IndexedDB keeps it). */
async function close(app: Mounted): Promise<void> {
  app.root.unmount();
  mounted = null;
  await sleep(20);
  vi.unstubAllGlobals();
}

/** Resolves once no reply is generating. */
async function waitForIdle(app: Mounted): Promise<void> {
  await waitUntil(() => expect(app.studio().handleRegenerate("no-such-message")).toBe("empty"));
}

/** Start a model and ask the first question: the new-chat draft becomes a chat. */
async function sendFirstMessage(app: Mounted): Promise<void> {
  await expect(app.studio().handleLoadWebLlm(PRESET)).resolves.toBe("ready");
  expect(app.studio().handleSend("What do my notes say?")).toBe("sent");
  await waitUntil(() => expect(app.studio().conversations).toHaveLength(1));
}

/** Resolves once the startup read of the library has landed (it loads every file it listed). */
async function waitForStartupRead(app: Mounted, id: string): Promise<void> {
  await waitUntil(() => expect(Object.keys(app.studio().storedDocsMap)).toContain(id));
}

function carryoverToasts(app: Mounted): StudioState["toasts"] {
  return app.studio().toasts.filter((toast) => toast.code === "library-attached");
}

beforeEach(async () => {
  storage.clear();
  storage.refuseWrites = false;
  await lab.state.db?.clear();
  lab.state.heldList = null;
  lab.state.gates = [];
  lab.state.requests = [];
});

afterEach(async () => {
  for (const gate of lab.state.gates) gate.open();
  lab.state.heldList = null;
  const app = mounted;
  mounted = null;
  if (app) {
    app.root.unmount();
    await sleep(20);
  }
  storage.refuseWrites = false;
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("the library the previous version left", () => {
  it("goes to the new chat with one toast, and the first chat sends it", async () => {
    await fillLibrary(NOTES, ERRORS, sampleFile("sample-tiny-note"));
    const app = await mount();
    await waitUntil(() => expect(app.studio().draftDocumentIds).toEqual([NOTES.id, ERRORS.id]));
    // The new chat on screen lists them. The sample file (an old "Load samples" stored it) stays in
    // the library only: it is the demo's.
    expect(app.studio().activeConversationId).toBeNull();
    expect(app.studio().chatDocuments.map((doc) => doc.name)).toEqual([NOTES.name, ERRORS.name]);
    expect(app.studio().documents).toHaveLength(3);
    const raised = carryoverToasts(app);
    expect(raised).toEqual([expect.objectContaining({ tone: "info", params: { count: 2 } })]);
    // The draft is not saved: until a chat exists, the next start carries the files over again.
    expect(storage.getItem(FLAG_KEY)).toBeNull();

    // A model is started and the first question asked: that chat keeps the files and sends them.
    await sendFirstMessage(app);
    expect(app.studio().conversations[0]?.documentIds).toEqual([NOTES.id, ERRORS.id]);
    // Now a chat exists, nothing is left to carry over.
    await waitUntil(() => expect(storage.getItem(FLAG_KEY)).not.toBeNull());
    await waitForIdle(app);
    expect(lab.state.requests.join("\n")).toContain("The deploy key rotates on Fridays.");
    // Like any new chat, the next one starts without files; the toast was raised only once.
    await waitUntil(() => expect(app.studio().draftDocumentIds).toEqual([]));
    expect(carryoverToasts(app)).toEqual(raised);
  }, SLOW);

  it("comes back at each start before the first chat, and never after it, even with that chat deleted", async () => {
    await fillLibrary(NOTES);
    const first = await mount();
    await waitUntil(() => expect(first.studio().draftDocumentIds).toEqual([NOTES.id]));
    await close(first);

    // Reloaded before the first message: the draft is gone, so the file is attached again, and said so.
    const second = await mount();
    await waitUntil(() => expect(second.studio().draftDocumentIds).toEqual([NOTES.id]));
    expect(carryoverToasts(second)).toEqual([expect.objectContaining({ params: { count: 1 } })]);
    expect(storage.getItem(FLAG_KEY)).toBeNull();

    await sendFirstMessage(second);
    await waitUntil(() => expect(storage.getItem(FLAG_KEY)).not.toBeNull());
    await waitForIdle(second);
    const chat = second.studio().conversations[0];
    if (!chat) throw new Error("the first message made no chat");
    second.studio().deleteConversation(chat.id);
    await waitUntil(() => expect(second.studio().conversations).toEqual([]));
    await close(second);

    const third = await mount();
    await waitUntil(() => expect(third.studio().documents).toHaveLength(1));
    expect(third.studio().conversations).toEqual([]);
    expect(third.studio().draftDocumentIds).toEqual([]);
    expect(carryoverToasts(third)).toEqual([]);
  }, SLOW);

  it("stays in the library when chats are stored (this version was used before)", async () => {
    await fillLibrary(NOTES);
    createConversationStore({ storage }).saveMany([EARLIER_CHAT]);
    const app = await mount();
    await waitUntil(() => expect(app.studio().documents).toHaveLength(1));
    expect(app.studio().conversations.map((c) => c.id)).toEqual([EARLIER_CHAT.id]);
    expect(app.studio().draftDocumentIds).toEqual([]);
    expect(carryoverToasts(app)).toEqual([]);
    expect(storage.getItem(FLAG_KEY)).not.toBeNull();
  }, SLOW);

  it("is over once a chat comes from another tab; the new chat keeps the files it was given", async () => {
    await fillLibrary(NOTES);
    const app = await mount();
    await waitUntil(() => expect(app.studio().draftDocumentIds).toEqual([NOTES.id]));
    expect(storage.getItem(FLAG_KEY)).toBeNull();

    // Another tab saves a chat, and this one hears of it.
    createConversationStore({ storage }).saveMany([EARLIER_CHAT]);
    const key = `${CONVERSATION_STORAGE_KEY_PREFIX}${EARLIER_CHAT.id}`;
    app.win.dispatch("storage", { key, newValue: storage.getItem(key) });
    await waitUntil(() => expect(app.studio().conversations.map((c) => c.id)).toEqual([EARLIER_CHAT.id]));
    await waitUntil(() => expect(storage.getItem(FLAG_KEY)).not.toBeNull());
    expect(app.studio().draftDocumentIds).toEqual([NOTES.id]);
  }, SLOW);

  it("only stores the flag for a new user: a file added later stays in the chat it was added to", async () => {
    const app = await mount();
    await waitUntil(() => expect(storage.getItem(FLAG_KEY)).not.toBeNull());
    expect(app.studio().draftDocumentIds).toEqual([]);
    expect(carryoverToasts(app)).toEqual([]);

    const pasted = await app.studio().handlePasteDocument("notes.txt", NOTES.text);
    await waitUntil(() => expect(app.studio().draftDocumentIds).toEqual([pasted]));
    await close(app);

    // The next start finds a file in the library and no chat, but the decision was made.
    const next = await mount();
    await waitUntil(() => expect(next.studio().documents).toHaveLength(1));
    expect(next.studio().draftDocumentIds).toEqual([]);
    expect(carryoverToasts(next)).toEqual([]);
  }, SLOW);

  it("waits for a start without the demo when the demo starts before the library has loaded", async () => {
    await fillLibrary(NOTES);
    const read = lab.gate();
    lab.state.heldList = read;
    const demo = await mount();
    // The startup read waits; the demo stores its sample files and attaches them meanwhile.
    await demo.studio().switchToDemo();
    await waitUntil(() => expect(demo.studio().draftDocumentIds).toEqual(SAMPLE_IDS));
    expect(demo.studio().backendTab).toBe("demo");

    // The read lands while the demo is on: the demo's draft is for its sample files alone, and the
    // flag is left for a later start.
    read.open();
    await waitForStartupRead(demo, NOTES.id);
    expect(demo.studio().draftDocumentIds).toEqual(SAMPLE_IDS);
    expect(carryoverToasts(demo)).toEqual([]);
    expect(storage.getItem(FLAG_KEY)).toBeNull();
    await close(demo);

    // The demo is never restored. The next start carries the user's file over, and not the sample
    // files the demo left in the library.
    const app = await mount();
    expect(app.studio().backendTab).not.toBe("demo");
    await waitUntil(() => expect(app.studio().draftDocumentIds).toEqual([NOTES.id]));
    expect(app.studio().documents).toHaveLength(1 + SAMPLE_IDS.length);
    expect(carryoverToasts(app)).toEqual([expect.objectContaining({ params: { count: 1 } })]);
  }, SLOW);

  it("goes to the new chat once the demo ends, when the library loaded while the demo was on", async () => {
    await fillLibrary(NOTES);
    const read = lab.gate();
    lab.state.heldList = read;
    const app = await mount();
    await app.studio().switchToDemo();
    await waitUntil(() => expect(app.studio().draftDocumentIds).toEqual(SAMPLE_IDS));
    read.open();
    await waitForStartupRead(app, NOTES.id);
    expect(app.studio().draftDocumentIds).toEqual(SAMPLE_IDS);
    expect(carryoverToasts(app)).toEqual([]);

    // Leaving the demo decides again: the user's file joins the sample files the demo attached, and
    // the toast counts the user's file alone.
    app.studio().switchToWebGpu();
    await waitUntil(() => expect(app.studio().draftDocumentIds).toEqual([...SAMPLE_IDS, NOTES.id]));
    expect(carryoverToasts(app)).toEqual([expect.objectContaining({ params: { count: 1 } })]);
    expect(storage.getItem(FLAG_KEY)).toBeNull();

    // The first real chat keeps the file, and the carry-over is over.
    await sendFirstMessage(app);
    expect(app.studio().conversations[0]?.documentIds).toEqual([...SAMPLE_IDS, NOTES.id]);
    await waitUntil(() => expect(storage.getItem(FLAG_KEY)).not.toBeNull());
    await waitForIdle(app);
    expect(carryoverToasts(app)).toHaveLength(1);
  }, SLOW);

  it("follows a file pasted while the library loads, and counts only the files it attaches", async () => {
    await fillLibrary(NOTES, ERRORS);
    const read = lab.gate();
    lab.state.heldList = read;
    const app = await mount();
    // The startup read holds the gate; the paste's own list of the library does not wait for it.
    expect(lab.state.heldList).toBeNull();
    const pasted = await app.studio().handlePasteDocument("pasted.txt", PASTED_TEXT);
    await waitUntil(() => expect(app.studio().draftDocumentIds).toEqual([pasted]));

    read.open();
    // The user's file stays first; the previous version's files follow, and only they are counted.
    await waitUntil(() => expect(app.studio().draftDocumentIds).toEqual([pasted, NOTES.id, ERRORS.id]));
    expect(carryoverToasts(app)).toEqual([expect.objectContaining({ params: { count: 2 } })]);
  }, SLOW);

  it("does nothing while localStorage cannot be read, and needs no room in it to attach the files", async () => {
    await fillLibrary(NOTES);
    // Site data blocked: the flag cannot be read.
    const blocked = await mount({ storageBlocked: true });
    await waitUntil(() => expect(blocked.studio().documents).toHaveLength(1));
    expect(blocked.studio().draftDocumentIds).toEqual([]);
    expect(carryoverToasts(blocked)).toEqual([]);
    await close(blocked);

    // Storage full: attaching stores nothing, so the files still go to the new chat.
    storage.refuseWrites = true;
    const full = await mount();
    await waitUntil(() => expect(full.studio().draftDocumentIds).toEqual([NOTES.id]));
    expect(carryoverToasts(full)).toEqual([expect.objectContaining({ params: { count: 1 } })]);
    expect(storage.getItem(FLAG_KEY)).toBeNull();
  }, SLOW);
});

describe("the startup read of the library, landing after a newer list", () => {
  it("keeps the files added meanwhile, such as the demo's sample files", async () => {
    await fillLibrary(NOTES);
    const read = lab.gate();
    lab.state.heldList = read;
    const app = await mount();
    await app.studio().switchToDemo();
    const everything = [NOTES.id, ...SAMPLE_IDS];
    await waitUntil(() => expect(idsOf(app.studio().documents)).toEqual(everything));

    // The read's list was taken before the demo stored its sample files.
    read.open();
    await waitForStartupRead(app, NOTES.id);
    expect(idsOf(app.studio().documents)).toEqual(everything);
    expect(Object.keys(app.studio().storedDocsMap).sort()).toEqual([...everything].sort());
    expect(idsOf(app.studio().chatDocuments)).toEqual(SAMPLE_IDS);
  }, SLOW);

  it("leaves out a file deleted meanwhile, from the library and from the new chat", async () => {
    await fillLibrary(NOTES, ERRORS);
    const read = lab.gate();
    lab.state.heldList = read;
    const app = await mount();
    // Adding a file lists the whole library, so a file the previous version left can be deleted
    // before the startup read lands.
    const pasted = await app.studio().handlePasteDocument("pasted.txt", PASTED_TEXT);
    await waitUntil(() => expect(idsOf(app.studio().documents)).toEqual([NOTES.id, ERRORS.id, pasted]));
    await app.studio().handleDeleteDocument(ERRORS.id);
    await waitUntil(() => expect(idsOf(app.studio().documents)).toEqual([NOTES.id, pasted]));

    read.open();
    await waitUntil(() => expect(app.studio().draftDocumentIds).toEqual([pasted, NOTES.id]));
    expect(idsOf(app.studio().documents)).toEqual([NOTES.id, pasted]);
    expect(Object.keys(app.studio().storedDocsMap).sort()).toEqual([NOTES.id, pasted].sort());
    expect(carryoverToasts(app)).toEqual([expect.objectContaining({ params: { count: 1 } })]);
  }, SLOW);

  it("keeps a library cleared meanwhile empty, with nothing left to carry over", async () => {
    await fillLibrary(NOTES);
    const read = lab.gate();
    lab.state.heldList = read;
    const app = await mount();
    await app.studio().handleClearDocuments();
    expect(await lab.state.db?.list()).toEqual([]);

    read.open();
    await waitUntil(() => expect(storage.getItem(FLAG_KEY)).not.toBeNull());
    expect(app.studio().documents).toEqual([]);
    expect(app.studio().storedDocsMap).toEqual({});
    expect(app.studio().draftDocumentIds).toEqual([]);
    expect(carryoverToasts(app)).toEqual([]);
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
