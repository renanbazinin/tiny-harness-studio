import { describe, expect, it } from "vitest";
import {
  ACTIVE_CONVERSATION_STORAGE_KEY,
  CONVERSATION_INDEX_STORAGE_KEY,
  CONVERSATION_STORAGE_KEY_PREFIX,
  CONVERSATIONS_STORAGE_KEY,
  compactMessageForStorage,
  conversationStorageKey,
  conversationToMarkdown,
  createConversationStore,
  dateGroupKey,
  deriveConversationTitle,
  groupConversationsByDate,
  loadActiveConversationId,
  loadConversations,
  parseConversationStorageEvent,
  compactConversationForStorage,
  restoreStoredConversation,
  sanitizeDocumentIds,
  sanitizeRecipePin,
  saveActiveConversationId,
  saveConversations,
  serializeConversation,
  subscribeToConversationStorage,
  type ConversationStorageChange,
  type StorageLike,
} from "../src/state/conversations";
import type { ActivityStep, ChatUiMessage, Conversation, MessageEvidence } from "../src/state/types";
import type { ToolStepRecord } from "keyhole-harness";

/** In-memory Web Storage. Like browsers it counts key + value characters against a quota. */
class MemoryStorage implements StorageLike {
  readonly map = new Map<string, string>();
  /** "set:<key>" / "remove:<key>" in call order (successful calls only). */
  readonly ops: string[] = [];
  /** Keys whose writes fail with a non-quota error (e.g. storage disabled). */
  failKeys: ((key: string) => boolean) | null = null;

  constructor(public budget = Number.POSITIVE_INFINITY) {}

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
    if (this.failKeys?.(key)) throw new Error("SecurityError: storage is disabled");
    const previous = this.map.get(key);
    const next = this.used() - (previous === undefined ? 0 : key.length + previous.length) + key.length + value.length;
    if (next > this.budget) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    this.map.set(key, value);
    this.ops.push(`set:${key}`);
  }

  removeItem(key: string): void {
    if (this.map.delete(key)) this.ops.push(`remove:${key}`);
  }

  used(): number {
    let total = 0;
    for (const [key, value] of this.map) total += key.length + value.length;
    return total;
  }
}

const toolRecord = (over: Partial<ToolStepRecord> = {}): ToolStepRecord => ({
  id: "call_1",
  turn: 1,
  name: "search_document",
  args: { query: "ERROR" },
  describe: 'search "ERROR"',
  summary: "12 matches",
  startedAt: 22,
  durationMs: 15,
  resultChars: 4_812,
  resultTokens: 1_203,
  ...over,
});

const user = (id: string, text: string, createdAt = 1_000): ChatUiMessage => ({ id, role: "user", text, createdAt });

const reply = (id: string, text: string, over: Partial<ChatUiMessage> = {}): ChatUiMessage => ({
  id,
  role: "assistant",
  text,
  createdAt: 1_001,
  ...over,
});

const chat = (id: string, updatedAt: number, over: Partial<Conversation> = {}): Conversation => ({
  id,
  title: `Chat ${id}`,
  createdAt: updatedAt,
  updatedAt,
  messages: [user(`${id}-u`, `question ${id}`, updatedAt), reply(`${id}-a`, `answer ${id}`)],
  ...over,
});

/** A chat whose reasoning is stored twice in v1 (thinking + activity) but once in v2. */
const reasoningChat = (id: string, updatedAt: number, size = 3_000): Conversation => ({
  id,
  title: `Chat ${id}`,
  createdAt: updatedAt,
  updatedAt,
  messages: [
    user(`${id}-u`, "why?", updatedAt),
    reply(`${id}-a`, "because", {
      thinking: "r".repeat(size),
      activity: [
        { kind: "thinking", id: "t", turn: 1, text: "r".repeat(size), startedAt: updatedAt, lastDeltaAt: updatedAt, endedAt: updatedAt },
      ],
    }),
  ],
});

/** Characters a key/value pair counts against the quota. */
const cost = (key: string, value: string | null): number => key.length + (value ?? "").length;

const localTime = (y: number, m: number, d: number, h = 12, min = 0): number => new Date(y, m, d, h, min).getTime();

type StoredShape = { title?: unknown; messages: Array<Record<string, unknown>> };
const readStored = (storage: MemoryStorage, id: string): StoredShape =>
  JSON.parse(storage.getItem(conversationStorageKey(id)) ?? "{}") as StoredShape;

describe("v1 → v2 migration", () => {
  it("moves every v1 chat to its own key, cleans legacy fields, and removes v1 after the writes", () => {
    const storage = new MemoryStorage();
    const v1: unknown[] = [
      {
        id: "c1",
        title: "New chat",
        createdAt: 100,
        updatedAt: 300,
        messages: [
          user("u1", "```just code```", 100),
          {
            id: "a1",
            role: "assistant",
            text: "partial",
            error: "Interrupted — the page was closed or reloaded before this reply finished.",
          },
        ],
      },
      {
        id: "c2",
        title: "Logs",
        titleEdited: true,
        createdAt: 50,
        updatedAt: 200,
        messages: [user("u2", "hi"), reply("a2", "", { error: "Stopped before the model wrote an answer." })],
      },
      { id: "c3", title: "New chat", titleEdited: true, createdAt: 10, updatedAt: 100, messages: [user("u3", "q")] },
      "garbage",
      { id: "c4", title: "no messages", messages: [] },
      { title: "no id", messages: [user("u5", "x")] },
    ];
    storage.setItem(CONVERSATIONS_STORAGE_KEY, JSON.stringify(v1));

    const result = createConversationStore({ storage }).loadAll();

    expect(result.migrated).toBe(3);
    expect(result.evictedIds).toEqual([]);
    expect(result.conversations.map((c) => c.id)).toEqual(["c1", "c2", "c3"]);
    expect(storage.getItem(CONVERSATIONS_STORAGE_KEY)).toBeNull();
    expect(JSON.parse(storage.getItem(CONVERSATION_INDEX_STORAGE_KEY) ?? "null")).toEqual({
      v: 2,
      chats: [
        { id: "c1", updatedAt: 300 },
        { id: "c2", updatedAt: 200 },
        { id: "c3", updatedAt: 100 },
      ],
    });
    // v1 goes only after every chat (and the index) was written.
    const removeAt = storage.ops.indexOf(`remove:${CONVERSATIONS_STORAGE_KEY}`);
    for (const id of ["c1", "c2", "c3"]) {
      expect(storage.ops.indexOf(`set:${conversationStorageKey(id)}`)).toBeGreaterThan(-1);
      expect(storage.ops.indexOf(`set:${conversationStorageKey(id)}`)).toBeLessThan(removeAt);
    }

    const [c1, c2, c3] = result.conversations;
    expect(c1?.title).toBe("");
    expect(c1?.messages[1]).toMatchObject({ text: "partial", errorCode: "interrupted" });
    expect(c1?.messages[1]?.error).toBeUndefined();
    expect(c2?.messages[1]).toMatchObject({ errorCode: "stopped-before-answer" });
    expect(c2?.messages[1]?.error).toBeUndefined();
    expect(c3).toMatchObject({ title: "New chat", titleEdited: true });
    // Nothing English is written back.
    expect(storage.getItem(conversationStorageKey("c1"))).not.toMatch(/Interrupted|New chat/);

    const again = createConversationStore({ storage }).loadAll();
    expect(again.migrated).toBe(0);
    expect(again.conversations.map((c) => c.id)).toEqual(["c1", "c2", "c3"]);
  });

  it("keeps v1 when a write fails, serves the chats from memory, and finishes on the next load", () => {
    const storage = new MemoryStorage();
    storage.setItem(CONVERSATIONS_STORAGE_KEY, JSON.stringify([chat("a", 200), chat("b", 100)]));
    storage.failKeys = (key) => key === conversationStorageKey("b");

    const first = createConversationStore({ storage }).loadAll();
    expect(first.conversations.map((c) => c.id)).toEqual(["a", "b"]);
    expect(storage.getItem(conversationStorageKey("a"))).not.toBeNull();
    // v1 still holds the chat that is not in v2 yet (and only that one).
    const left = JSON.parse(storage.getItem(CONVERSATIONS_STORAGE_KEY) ?? "[]") as Array<{ id: string }>;
    expect(left.map((c) => c.id)).toEqual(["b"]);

    storage.failKeys = null;
    const second = createConversationStore({ storage }).loadAll();
    expect(second.migrated).toBe(1);
    expect(second.conversations.map((c) => c.id)).toEqual(["a", "b"]);
    expect(storage.getItem(CONVERSATIONS_STORAGE_KEY)).toBeNull();
  });

  it("never overwrites a newer v2 copy when v1 shows up again", () => {
    const storage = new MemoryStorage();
    const store = createConversationStore({ storage });
    store.save(chat("a", 500, { title: "Newer" }));
    storage.setItem(CONVERSATIONS_STORAGE_KEY, JSON.stringify([chat("a", 100, { title: "Older" }), chat("b", 90)]));

    const result = store.loadAll();
    expect(result.migrated).toBe(1);
    expect(result.conversations.map((c) => [c.id, c.title])).toEqual([
      ["a", "Newer"],
      ["b", "Chat b"],
    ]);
    expect(storage.getItem(CONVERSATIONS_STORAGE_KEY)).toBeNull();
  });

  it("shrinks v1 instead of dropping chats when v1 + v2 do not fit side by side", () => {
    const v1 = [reasoningChat("a", 300), reasoningChat("b", 200), reasoningChat("c", 100)];
    const v2Costs = v1.map((c) =>
      cost(conversationStorageKey(c.id), serializeConversation(restoreStoredConversation(c) ?? c)),
    );
    const storage = new MemoryStorage();
    storage.setItem(CONVERSATIONS_STORAGE_KEY, JSON.stringify(v1));
    storage.budget = storage.used() + Math.max(...v2Costs) + 300;

    const result = createConversationStore({ storage }).loadAll();
    expect(result.evictedIds).toEqual([]);
    expect(result.migrated).toBe(3);
    expect(result.conversations.map((c) => c.id)).toEqual(["a", "b", "c"]);
    expect(storage.getItem(CONVERSATIONS_STORAGE_KEY)).toBeNull();
    // The v1 value was rewritten without already-migrated chats at least once.
    expect(storage.ops.filter((op) => op === `set:${CONVERSATIONS_STORAGE_KEY}`).length).toBeGreaterThan(1);
    expect(result.conversations[0]?.messages[1]?.thinking).toBe("r".repeat(3_000));
  });

  it("drops the oldest unmigrated chat (never the active one) when space is still short", () => {
    const seed = (active?: string) => {
      const storage = new MemoryStorage();
      if (active) saveActiveConversationId(active, storage);
      storage.setItem(
        CONVERSATIONS_STORAGE_KEY,
        JSON.stringify([reasoningChat("a", 300), reasoningChat("b", 200), reasoningChat("c", 100)]),
      );
      storage.budget = storage.used() + 200;
      return storage;
    };

    const plain = seed();
    const result = createConversationStore({ storage: plain }).loadAll();
    expect(result.evictedIds).toEqual(["c"]);
    expect(result.conversations.map((c) => c.id)).toEqual(["a", "b"]);
    expect(plain.getItem(CONVERSATIONS_STORAGE_KEY)).toBeNull();

    const withActive = seed("c");
    const protectedResult = createConversationStore({ storage: withActive }).loadAll();
    expect(protectedResult.evictedIds).toEqual(["b"]);
    expect(protectedResult.conversations.map((c) => c.id)).toEqual(["a", "c"]);
  });

  it("applies the max count while migrating", () => {
    const storage = new MemoryStorage();
    storage.setItem(
      CONVERSATIONS_STORAGE_KEY,
      JSON.stringify([chat("a", 400), chat("b", 300), chat("c", 200), chat("d", 100)]),
    );
    const result = createConversationStore({ storage, maxConversations: 3 }).loadAll();
    expect(result.evictedIds).toEqual(["d"]);
    expect(result.migrated).toBe(3);
    expect(result.conversations.map((c) => c.id)).toEqual(["a", "b", "c"]);
    expect(storage.getItem(CONVERSATIONS_STORAGE_KEY)).toBeNull();
  });

  it("skips invalid JSON and bad shapes without throwing", () => {
    const storage = new MemoryStorage();
    storage.setItem(CONVERSATIONS_STORAGE_KEY, "{not json");
    storage.setItem(CONVERSATION_INDEX_STORAGE_KEY, "[[[");
    storage.setItem(conversationStorageKey("broken"), "{oops");
    storage.setItem(conversationStorageKey("empty"), JSON.stringify({ v: 2, id: "empty", title: "x", messages: [] }));
    storage.setItem(
      conversationStorageKey("badmsgs"),
      JSON.stringify({ v: 2, messages: [{ id: 1, role: "user" }, null, "str", { id: "x", role: "system" }] }),
    );
    storage.setItem(conversationStorageKey("ok"), serializeConversation(chat("ok", 10)) ?? "");
    storage.setItem("unrelated", "1");
    storage.setItem(
      conversationStorageKey("messy"),
      JSON.stringify({
        v: 2,
        title: 42,
        createdAt: "yesterday",
        updatedAt: 77,
        documentIds: "nope",
        messages: [
          { id: "u", role: "user", text: 5, createdAt: 70 },
          {
            id: "a",
            role: "assistant",
            text: "hi",
            thinking: 3,
            metrics: "fast",
            toolSteps: {},
            errorCode: "bogus",
            errorParams: { n: 1, bad: {} },
            activity: [
              { kind: "thinking", text: "r", startedAt: 5 },
              { kind: "mystery" },
              { kind: "tool", name: "t", status: "weird", step: "bad", args: [] },
              { kind: "notice", tone: "loud", text: "n", code: "nope", params: { a: "b", c: null } },
            ],
          },
        ],
      }),
    );

    const store = createConversationStore({ storage });
    const result = store.loadAll();
    expect(result.conversations.map((c) => c.id)).toEqual(["messy", "ok"]);
    expect(storage.getItem(CONVERSATIONS_STORAGE_KEY)).toBeNull();
    expect(store.load("broken")).toBeNull();
    expect(store.load("missing")).toBeNull();

    const messy = result.conversations[0];
    expect(messy).toMatchObject({ id: "messy", title: "", createdAt: 70, updatedAt: 77 });
    expect(messy?.documentIds).toBeUndefined();
    expect(messy?.messages[0]?.text).toBe("");
    const a = messy?.messages[1];
    expect(a?.thinking).toBe("r"); // rebuilt from the valid reasoning step
    expect(a?.metrics).toBeUndefined();
    expect(a?.toolSteps).toBeUndefined();
    expect(a?.errorCode).toBe("unknown");
    expect(a?.errorParams).toEqual({ n: 1 });
    expect(a?.activity).toEqual([
      { kind: "thinking", id: "thinking-0", turn: 1, text: "r", startedAt: 5, lastDeltaAt: 5, endedAt: 5 },
      { kind: "tool", id: "tool-2", turn: 1, name: "t", status: "done", args: {}, callId: "", describe: "", startedAt: 0 },
      { kind: "notice", id: "notice-3", turn: 1, tone: "info", text: "n", at: 0, params: { a: "b" } },
    ]);
  });
});

describe("activity-only compaction", () => {
  const record = toolRecord({ result: { matches: "x".repeat(3_000) } });
  const { result: _dropped, ...storedRecord } = record;
  const activity: ActivityStep[] = [
    { kind: "thinking", id: "t1", turn: 1, text: "  First thought.  ", startedAt: 10, lastDeltaAt: 20, endedAt: 20 },
    { kind: "narration", id: "n1", turn: 1, text: "Let me search.", at: 21 },
    {
      kind: "tool",
      id: "tool-2",
      turn: 1,
      callId: "call_1",
      name: "search_document",
      describe: 'search "ERROR"',
      args: { query: "ERROR" },
      startedAt: 22,
      endedAt: 37,
      status: "done",
      step: record,
    },
    {
      kind: "notice",
      id: "note-3",
      turn: 2,
      tone: "info",
      text: "Compressed 1 older tool round",
      at: 38,
      code: "masking",
      params: { rounds: 1, tokens: 900 },
    },
    { kind: "thinking", id: "t4", turn: 2, text: "Second thought.", startedAt: 40, lastDeltaAt: 50, endedAt: 50 },
  ];

  it("stores reasoning and tool records once and rebuilds thinking / toolSteps on load", () => {
    const conv = chat("r", 100, {
      messages: [
        user("u", "find errors"),
        reply("a", "Found 12.", {
          thinking: "First thought.\n\nLet me search.\n\nSecond thought.",
          toolSteps: [record],
          activity,
          isThinking: false,
          streaming: false,
          metrics: { modelLabel: "Qwen 3.5 2B", backend: "webgpu", startedAt: 10, endedAt: 60 },
        }),
      ],
    });
    const storage = new MemoryStorage();
    const store = createConversationStore({ storage });
    expect(store.save(conv)).toEqual({ ok: true, evictedIds: [] });

    const raw = storage.getItem(conversationStorageKey("r")) ?? "";
    const stored = readStored(storage, "r").messages[1] ?? {};
    expect(stored.thinking).toBeUndefined();
    expect(stored.toolSteps).toBeUndefined();
    expect(stored.isThinking).toBeUndefined();
    expect(stored.streaming).toBeUndefined();
    expect(raw).not.toContain("xxxxxxxxxx");
    expect(raw.split("Second thought.").length - 1).toBe(1);
    const storedTool = (stored.activity as Array<Record<string, unknown>>)[2];
    expect(storedTool?.step).toEqual(storedRecord);

    const msg = store.load("r")?.messages[1];
    expect(msg?.thinking).toBe("First thought.\n\nSecond thought.");
    expect(msg?.toolSteps).toEqual([storedRecord]);
    expect(msg?.toolSteps?.[0]).toMatchObject({ summary: "12 matches", resultChars: 4_812, durationMs: 15 });
    expect(msg?.activity).toEqual(activity.map((s) => (s.kind === "tool" ? { ...s, step: storedRecord } : s)));
    expect(msg?.streaming).toBeUndefined();
    expect(msg?.errorCode).toBeUndefined();
    expect(msg?.metrics).toEqual({ modelLabel: "Qwen 3.5 2B", backend: "webgpu", startedAt: 10, endedAt: 60 });
  });

  it("keeps the code and params of the harness's stop notices, so a saved reply reads the same", () => {
    const stops: ActivityStep[] = [
      { kind: "thinking", id: "t1", turn: 1, text: "Let me look.", startedAt: 10, lastDeltaAt: 20, endedAt: 20 },
      {
        kind: "notice",
        id: "note-2",
        turn: 1,
        tone: "warn",
        text: "Thinking ran out of room, so the model answered without it.",
        at: 21,
        code: "thinking-stopped",
        params: { reason: "budget", answerStep: 1 },
      },
      {
        kind: "notice",
        id: "note-3",
        turn: 1,
        tone: "warn",
        text: "The answer started repeating itself, so it was cut there.",
        at: 30,
        code: "answer-loop-stopped",
      },
    ];
    const conv = chat("stops", 100, { messages: [user("u", "why?"), reply("a", "Because.", { activity: stops })] });
    const storage = new MemoryStorage();
    const store = createConversationStore({ storage });
    expect(store.save(conv).ok).toBe(true);
    expect(createConversationStore({ storage }).load("stops")?.messages[1]?.activity).toEqual(stops);
  });

  it("keeps an estimated decode speed's flag through compaction and loading", () => {
    const metrics = { modelLabel: "Qwen 3.5 2B", backend: "openai" as const, startedAt: 10, endedAt: 60 };
    const conv = chat("s", 100, {
      messages: [
        user("u", "hi"),
        reply("a1", "derived", { metrics: { ...metrics, decodeTps: 41.5, decodeTpsEstimated: true } }),
        reply("a2", "exact", { metrics: { ...metrics, decodeTps: 52 } }),
      ],
    });
    expect(compactMessageForStorage(conv.messages[1] as ChatUiMessage).metrics?.decodeTpsEstimated).toBe(true);
    const storage = new MemoryStorage();
    const store = createConversationStore({ storage });
    expect(store.save(conv).ok).toBe(true);
    expect(readStored(storage, "s").messages[1]?.metrics).toMatchObject({ decodeTps: 41.5, decodeTpsEstimated: true });

    const loaded = store.load("s");
    expect(loaded?.messages[1]?.metrics).toEqual({ ...metrics, decodeTps: 41.5, decodeTpsEstimated: true });
    expect(loaded?.messages[2]?.metrics).toEqual({ ...metrics, decodeTps: 52 });
    // An interrupted streaming reply keeps it too.
    const streaming = restoreStoredConversation(
      JSON.parse(serializeConversation({ ...conv, messages: [{ ...(conv.messages[1] as ChatUiMessage), streaming: true }] }) ?? "{}"),
    );
    expect(streaming?.messages[0]?.metrics).toMatchObject({ decodeTps: 41.5, decodeTpsEstimated: true });
  });

  it("drops a malformed speed flag, and a flag left without a speed, when loading", () => {
    const base = { modelLabel: "m", backend: "webgpu", startedAt: 10 };
    const load = (metrics: Record<string, unknown>) =>
      restoreStoredConversation({ id: "x", title: "", createdAt: 1, updatedAt: 1, messages: [{ id: "a", role: "assistant", text: "t", metrics }] })
        ?.messages[0]?.metrics;
    expect(load({ ...base, decodeTps: 12, decodeTpsEstimated: "yes" })).toEqual({ ...base, decodeTps: 12 });
    expect(load({ ...base, decodeTpsEstimated: true })).toEqual(base);
    expect(load({ ...base, decodeTps: "fast", decodeTpsEstimated: true })).toEqual(base);
    expect(load({ ...base, decodeTps: 12, decodeTpsEstimated: false })).toEqual({ ...base, decodeTps: 12, decodeTpsEstimated: false });
  });

  it("caps oversized tool args and text fields", () => {
    const longRecord = toolRecord({ args: { code: "c".repeat(5_000) }, summary: "s".repeat(5_000), error: "e".repeat(5_000) });
    const out = compactMessageForStorage(
      reply("a", "x", {
        activity: [
          {
            kind: "tool",
            id: "t",
            turn: 1,
            callId: "call_1",
            name: "run_js",
            describe: "d".repeat(5_000),
            args: { code: "c".repeat(5_000) },
            startedAt: 1,
            status: "error",
            step: longRecord,
          },
        ],
      }),
    );
    const tool = out.activity?.[0];
    expect(tool?.kind === "tool" ? tool.args : null).toEqual({ _truncated: true });
    expect(tool?.kind === "tool" ? tool.describe.length : 0).toBe(2_000);
    const step = tool?.kind === "tool" ? tool.step : undefined;
    expect(step?.args).toEqual({ _truncated: true });
    expect(step?.summary.length).toBe(2_000);
    expect(step?.summary.endsWith("…")).toBe(true);
    expect(step?.error?.length).toBe(2_000);
  });

  it("keeps thinking / toolSteps that the timeline does not cover, and v1 messages without activity", () => {
    const other = toolRecord({ id: "call_9", turn: 3 });
    const partial = compactMessageForStorage(
      reply("a", "x", {
        thinking: "only here",
        toolSteps: [toolRecord(), other],
        activity: [
          {
            kind: "tool",
            id: "t",
            turn: 1,
            callId: "call_1",
            name: "search_document",
            describe: "",
            args: {},
            startedAt: 1,
            status: "done",
            step: toolRecord(),
          },
        ],
      }),
    );
    expect(partial.thinking).toBe("only here");
    expect(partial.toolSteps?.map((r) => r.id)).toEqual(["call_1", "call_9"]);

    const store = createConversationStore({ storage: new MemoryStorage() });
    store.save(
      chat("legacy", 5, {
        messages: [
          user("u", "q"),
          reply("a", "ans", {
            thinking: "old reasoning",
            toolSteps: [toolRecord({ result: { rows: "y".repeat(100) }, args: { code: "z".repeat(3_000) } })],
          }),
        ],
      }),
    );
    const msg = store.load("legacy")?.messages[1];
    expect(msg?.thinking).toBe("old reasoning");
    expect(msg?.activity).toBeUndefined();
    expect(msg?.toolSteps?.[0]).toMatchObject({ summary: "12 matches", resultChars: 4_812, args: { _truncated: true } });
    expect(msg?.toolSteps?.[0]?.result).toBeUndefined();
  });
});

describe("reply evidence", () => {
  const evidence: MessageEvidence = {
    v: 1,
    files: [
      {
        id: "sample-prod-outage",
        name: "prod-outage.log",
        placement: "card",
        totalLines: 560,
        read: [[553, 560]],
        matched: [[361, 375]],
        cited: [[367, 368], [560, 560]],
        seen: 23,
        calls: 2,
        named: true,
      },
      { id: "sample-tiny-note", name: "tiny-note.txt", placement: "inline", totalLines: 14, read: [[1, 14]], matched: [], cited: [], seen: 14, calls: 0 },
    ],
    exact: [{ tool: "aggregate_table", documentId: "sample-prod-outage", rows: 12 }],
    maskedRounds: 1,
    outOfSteps: true,
    maxTurns: 8,
    toolCalls: 2,
  };

  it("round-trips through compaction, storage and loading", () => {
    const conv = chat("ev", 100, { messages: [user("u", "why?"), reply("a", "Because (prod-outage.log L367).", { evidence })] });
    expect(compactMessageForStorage(conv.messages[1] as ChatUiMessage).evidence).toEqual(evidence);
    const storage = new MemoryStorage();
    const store = createConversationStore({ storage });
    expect(store.save(conv).ok).toBe(true);
    expect(readStored(storage, "ev").messages[1]?.evidence).toEqual(evidence);
    expect(store.load("ev")?.messages[1]?.evidence).toEqual(evidence);
  });

  it("loads old replies without evidence unchanged, and drops malformed evidence", () => {
    const load = (raw: Record<string, unknown>) =>
      restoreStoredConversation({ id: "x", title: "", createdAt: 1, updatedAt: 1, messages: [{ id: "a", role: "assistant", text: "t", ...raw }] })
        ?.messages[0];
    const old = load({});
    expect(old).toEqual({ id: "a", role: "assistant", text: "t" });
    for (const bad of ["junk", 3, null, [], { v: 2, files: [] }, { v: 1, files: [] }, { v: 1, files: [{ name: "no id" }] }]) {
      const msg = load({ evidence: bad });
      expect(msg && "evidence" in msg, JSON.stringify(bad)).toBe(false);
      expect(msg?.text).toBe("t");
    }
    // A well-formed subset is kept.
    const partial = load({
      evidence: { ...evidence, files: [evidence.files[0], { id: 7 }], exact: [{ tool: "aggregate_table" }], maskedRounds: "x" },
    });
    expect(partial?.evidence).toEqual({ ...evidence, files: [evidence.files[0]], exact: [], maskedRounds: 0 });
  });

  it("caps oversized range lists and file lists on save", () => {
    const many: Array<[number, number]> = Array.from({ length: 300 }, (_, i): [number, number] => [i * 5 + 1, i * 5 + 2]);
    const big: MessageEvidence = {
      ...evidence,
      files: Array.from({ length: 11 }, (_, i) => ({
        id: `f${i}`,
        name: `f${i}.log`,
        placement: "card" as const,
        totalLines: 2_000,
        read: many,
        matched: many,
        cited: many,
        seen: 600,
        calls: 1,
      })),
      exact: [],
    };
    const stored = compactMessageForStorage(reply("a", "x", { evidence: big })).evidence;
    expect(stored?.files).toHaveLength(8);
    for (const f of stored?.files ?? []) {
      expect(f.read.length).toBeLessThanOrEqual(40);
      expect(f.matched.length).toBeLessThanOrEqual(40);
      expect(f.cited.length).toBeLessThanOrEqual(40);
      expect(f.seen).toBe(600);
    }
    expect(JSON.stringify(stored).length).toBeLessThan(JSON.stringify(big).length / 4);
  });
});

describe("interrupted replies", () => {
  const streamingReply = reply("a", "Partial answ", {
    streaming: true,
    isThinking: true,
    metrics: { modelLabel: "Qwen 3.5 2B", backend: "webgpu", startedAt: 1_000, firstTextAt: 1_400 },
    activity: [
      { kind: "thinking", id: "t1", turn: 1, text: "hmm", startedAt: 1_000, lastDeltaAt: 1_200 },
      {
        kind: "tool",
        id: "tool-1",
        turn: 1,
        callId: "c1",
        name: "read_document",
        describe: "read",
        args: {},
        startedAt: 1_300,
        status: "running",
      },
    ],
  });

  it("loads a reply saved mid-stream as interrupted, keeping the partial text", () => {
    const storage = new MemoryStorage();
    const store = createConversationStore({ storage });
    store.save(chat("s", 1_000, { messages: [user("u", "read it"), streamingReply] }));
    expect(storage.getItem(conversationStorageKey("s"))).not.toMatch(/Interrupted/i);

    const msg = store.loadAll().conversations[0]?.messages[1];
    expect(msg).toMatchObject({ text: "Partial answ", streaming: false, errorCode: "interrupted", thinking: "hmm" });
    expect(msg?.error).toBeUndefined();
    expect(msg?.isThinking).toBeUndefined();
    // Settled at the last known moment (firstTextAt), not "now".
    expect(msg?.activity).toEqual([
      { kind: "thinking", id: "t1", turn: 1, text: "hmm", startedAt: 1_000, lastDeltaAt: 1_200, endedAt: 1_200 },
      {
        kind: "tool",
        id: "tool-1",
        turn: 1,
        callId: "c1",
        name: "read_document",
        describe: "read",
        args: {},
        startedAt: 1_300,
        endedAt: 1_400,
        status: "error",
      },
    ]);
    expect(msg?.metrics?.endedAt).toBe(1_400);
  });

  it("can keep a reply that another tab is still streaming live", () => {
    const store = createConversationStore({ storage: new MemoryStorage() });
    const openThinking: ChatUiMessage = {
      ...streamingReply,
      activity: [{ kind: "thinking", id: "t1", turn: 1, text: "hmm", startedAt: 1_000, lastDeltaAt: 1_200 }],
    };
    store.save(chat("live", 1_000, { messages: [user("u", "q"), openThinking] }));
    const msg = store.load("live", { keepStreaming: true })?.messages[1];
    expect(msg).toMatchObject({ streaming: true, isThinking: true });
    expect(msg?.errorCode).toBeUndefined();
    expect(msg?.activity?.[0]).not.toHaveProperty("endedAt");
  });

  it("keeps an existing error code and never marks user messages", () => {
    const conv = restoreStoredConversation({
      id: "x",
      messages: [
        { id: "u", role: "user", text: "q", streaming: true },
        { id: "a", role: "assistant", text: "", streaming: true, errorCode: "gpu-lost" },
      ],
    });
    expect(conv?.messages[0]?.errorCode).toBeUndefined();
    expect(conv?.messages[1]).toMatchObject({ errorCode: "gpu-lost", streaming: false });
  });
});

describe("quota handling", () => {
  const seedFour = () => {
    const storage = new MemoryStorage();
    const store = createConversationStore({ storage });
    for (const [id, t] of [
      ["c1", 100],
      ["c2", 200],
      ["c3", 300],
      ["c4", 400],
    ] as const) {
      store.save(chat(id, t));
    }
    const small = cost(conversationStorageKey("c2"), storage.getItem(conversationStorageKey("c2")));
    const bigWith = (filler: string) =>
      chat("c5", 500, { messages: [user("c5-u", "big", 500), reply("c5-a", filler)] });
    const base = cost(conversationStorageKey("c5"), serializeConversation(bigWith("")));
    return { storage, store, small, bigWith, base };
  };

  it("evicts the oldest unprotected chats one at a time until the write fits", () => {
    const { storage, store, small, bigWith, base } = seedFour();
    const slack = 400;
    storage.budget = storage.used() + slack;
    const big = bigWith("z".repeat(slack + Math.floor(1.5 * small) - base));

    // c1 is the active chat (protected); c5 is the one being saved.
    expect(store.save(big, { protectedIds: ["c1"] })).toEqual({ ok: true, evictedIds: ["c2", "c3"] });
    expect(store.listIds()).toEqual(["c5", "c4", "c1"]);
    expect(storage.used()).toBeLessThanOrEqual(storage.budget);
  });

  it("undoes its evictions and reports quota when the chat cannot fit at all", () => {
    const { storage, store, small, bigWith } = seedFour();
    const before = [...storage.map].sort();
    storage.budget = storage.used() + 400;
    const huge = bigWith("z".repeat(400 + 4 * small));

    expect(store.save(huge, { protectedIds: ["c1"] })).toEqual({ ok: false, reason: "quota", evictedIds: [] });
    expect([...storage.map].sort()).toEqual(before);
  });

  it("drops an unprotected batch chat that is the oldest one left, or fails cleanly when it is protected", () => {
    const setup = () => {
      const storage = new MemoryStorage();
      const store = createConversationStore({ storage });
      store.save(chat("keep", 300));
      const fresh = chat("fresh", 400);
      storage.budget = storage.used() + cost(conversationStorageKey("fresh"), serializeConversation(fresh)) + 200;
      const oldBig = chat("oldBig", 100, { messages: [user("o-u", "q", 100), reply("o-a", "z".repeat(5_000))] });
      return { storage, store, fresh, oldBig };
    };

    const a = setup();
    expect(a.store.saveMany([a.fresh, a.oldBig])).toEqual({ ok: true, evictedIds: ["oldBig"] });
    expect(a.store.listIds()).toEqual(["fresh", "keep"]);

    const b = setup();
    expect(b.store.saveMany([b.fresh, b.oldBig], ["oldBig"])).toEqual({ ok: false, reason: "quota", evictedIds: [] });
    // keep and fresh were evicted while trying, then restored.
    expect(b.store.listIds()).toEqual(["fresh", "keep"]);
  });

  it("frees unreadable chat keys before evicting real chats, without reporting them", () => {
    const storage = new MemoryStorage();
    const store = createConversationStore({ storage });
    store.save(chat("a", 100));
    storage.setItem(conversationStorageKey("junk"), "{".repeat(2_000));
    storage.budget = storage.used() + 100;
    const next = chat("b", 200, { messages: [user("b-u", "q", 200), reply("b-a", "z".repeat(1_500))] });

    expect(store.save(next)).toEqual({ ok: true, evictedIds: [] });
    expect(storage.getItem(conversationStorageKey("junk"))).toBeNull();
    expect(store.listIds()).toEqual(["b", "a"]);
  });

  it("reports unavailable storage", () => {
    const store = createConversationStore({ storage: null });
    expect(store.save(chat("x", 1))).toEqual({ ok: false, reason: "unavailable", evictedIds: [] });
    expect(store.loadAll()).toEqual({ conversations: [], evictedIds: [], migrated: 0 });
    // No window in the test environment: the default store is unavailable too.
    expect(createConversationStore().save(chat("x", 1)).ok).toBe(false);
    expect(loadConversations()).toEqual([]);
    expect(saveConversations([chat("x", 1)])).toEqual({ ok: false, saved: 0, evictedIds: [] });

    const blocked = new MemoryStorage();
    blocked.failKeys = () => true;
    expect(createConversationStore({ storage: blocked }).save(chat("x", 1))).toEqual({
      ok: false,
      reason: "unavailable",
      evictedIds: [],
    });
  });
});

describe("store basics", () => {
  it("keeps at most maxConversations, dropping the oldest unprotected", () => {
    const store = createConversationStore({ storage: new MemoryStorage(), maxConversations: 3 });
    store.save(chat("a", 100));
    store.save(chat("b", 200));
    store.save(chat("c", 300));
    expect(store.save(chat("d", 400), { protectedIds: ["a"] })).toEqual({ ok: true, evictedIds: ["b"] });
    expect(store.listIds()).toEqual(["d", "c", "a"]);
    // The chat being saved is protected even when it is the oldest.
    expect(store.save(chat("old", 50))).toEqual({ ok: true, evictedIds: ["a"] });
    expect(store.listIds()).toEqual(["d", "c", "old"]);
    expect(store.saveMany([chat("e", 500), chat("f", 600)], ["old"])).toEqual({ ok: true, evictedIds: ["c", "d"] });
    expect(store.listIds()).toEqual(["f", "e", "old"]);
  });

  it("writes only what changed and removes chats that became empty", () => {
    const storage = new MemoryStorage();
    const store = createConversationStore({ storage });
    const a = chat("a", 100);
    store.save(a);
    store.save(chat("b", 200));
    const opsBefore = storage.ops.length;
    expect(store.save(a)).toEqual({ ok: true, evictedIds: [] });
    expect(storage.ops.length).toBe(opsBefore);

    store.save({ ...a, updatedAt: 300, messages: [] });
    expect(store.load("a")).toBeNull();
    expect(store.listIds()).toEqual(["b"]);
  });

  it("restores the active conversation id", () => {
    const storage = new MemoryStorage();
    expect(loadActiveConversationId(storage)).toBeNull();
    saveActiveConversationId("c-1", storage);
    expect(loadActiveConversationId(storage)).toBe("c-1");
    saveActiveConversationId(null, storage);
    expect(loadActiveConversationId(storage)).toBeNull();
    storage.setItem(ACTIVE_CONVERSATION_STORAGE_KEY, "{bad");
    expect(loadActiveConversationId(storage)).toBeNull();
  });
});

describe("cross-tab sync", () => {
  it("maps storage events to conversation changes", () => {
    expect(parseConversationStorageEvent({ key: conversationStorageKey("abc"), newValue: "{}" })).toEqual({
      type: "upsert",
      id: "abc",
    });
    expect(parseConversationStorageEvent({ key: conversationStorageKey("abc"), newValue: null })).toEqual({
      type: "remove",
      id: "abc",
    });
    expect(parseConversationStorageEvent({ key: CONVERSATION_INDEX_STORAGE_KEY, newValue: "{}" })).toEqual({
      type: "index",
    });
    expect(parseConversationStorageEvent({ key: null, newValue: null })).toEqual({ type: "index" });
    expect(parseConversationStorageEvent({ key: CONVERSATIONS_STORAGE_KEY, newValue: "[]" })).toBeNull();
    expect(parseConversationStorageEvent({ key: ACTIVE_CONVERSATION_STORAGE_KEY, newValue: '"x"' })).toBeNull();
    expect(parseConversationStorageEvent({ key: "tiny-harness.locale.v1", newValue: "he" })).toBeNull();
    expect(parseConversationStorageEvent({ key: CONVERSATION_STORAGE_KEY_PREFIX, newValue: "{}" })).toBeNull();
  });

  it("subscribes to storage events and unsubscribes", () => {
    const target = new EventTarget();
    const seen: ConversationStorageChange[] = [];
    const unsubscribe = subscribeToConversationStorage((change) => seen.push(change), target);
    const fire = (key: string | null, newValue: string | null) =>
      target.dispatchEvent(Object.assign(new Event("storage"), { key, newValue }));

    fire(conversationStorageKey("x"), "{}");
    fire(conversationStorageKey("y"), null);
    fire("other", "1");
    target.dispatchEvent(new Event("storage")); // not a StorageEvent: ignored
    fire(null, null);
    unsubscribe();
    fire(conversationStorageKey("z"), "{}");

    expect(seen).toEqual([{ type: "upsert", id: "x" }, { type: "remove", id: "y" }, { type: "index" }]);
    // No window in node: a harmless no-op.
    const noop = subscribeToConversationStorage(() => undefined);
    expect(noop).toBeTypeOf("function");
    noop();
  });

  it("two tabs never overwrite each other's chats", () => {
    const shared = new MemoryStorage();
    const tabA = createConversationStore({ storage: shared });
    const tabB = createConversationStore({ storage: shared });
    tabA.loadAll();
    tabB.loadAll();
    tabA.save(chat("a", 100));
    tabB.save(chat("b", 200));
    tabA.save(chat("a", 300, { title: "A edited" }));
    expect(tabB.loadAll().conversations.map((c) => [c.id, c.title])).toEqual([
      ["a", "A edited"],
      ["b", "Chat b"],
    ]);

    // An index that missed a chat (racing writes) is reconciled by scanning keys.
    shared.setItem(CONVERSATION_INDEX_STORAGE_KEY, JSON.stringify({ v: 2, chats: [{ id: "a", updatedAt: 300 }] }));
    expect(tabA.listIds()).toEqual(["a", "b"]);

    tabA.remove("a");
    expect(tabB.loadAll().conversations.map((c) => c.id)).toEqual(["b"]);
    tabB.removeAll();
    expect(shared.length).toBe(0);
  });
});

describe("date grouping", () => {
  it("uses local calendar days across midnight and month boundaries", () => {
    const now = localTime(2026, 11, 1, 0, 5); // Dec 1, 00:05
    const items = [
      { id: "midnight", updatedAt: localTime(2026, 11, 1, 0, 0) },
      { id: "late", updatedAt: localTime(2026, 10, 30, 23, 59) },
      { id: "yStart", updatedAt: localTime(2026, 10, 30, 0, 0) },
      { id: "twoDays", updatedAt: localTime(2026, 10, 29, 23, 59) },
      { id: "sevenStart", updatedAt: localTime(2026, 10, 24, 0, 0) },
      { id: "eightDays", updatedAt: localTime(2026, 10, 23, 23, 59) },
      { id: "thirtyStart", updatedAt: localTime(2026, 10, 1, 0, 0) },
      { id: "older", updatedAt: localTime(2026, 9, 31, 23, 59) },
      { id: "future", updatedAt: localTime(2026, 11, 2, 9, 0) },
    ];
    const groups = groupConversationsByDate(items, now);
    expect(groups.map((g) => [g.key, g.conversations.map((c) => c.id)])).toEqual([
      ["today", ["future", "midnight"]],
      ["yesterday", ["late", "yStart"]],
      ["previous7", ["twoDays", "sevenStart"]],
      ["previous30", ["eightDays", "thirtyStart"]],
      ["older", ["older"]],
    ]);
  });

  it("handles year and February boundaries and omits empty groups", () => {
    expect(dateGroupKey(localTime(2026, 11, 31, 23, 59), localTime(2027, 0, 1, 0, 1))).toBe("yesterday");
    expect(dateGroupKey(localTime(2027, 1, 28, 8), localTime(2027, 2, 1, 8))).toBe("yesterday");
    expect(dateGroupKey(localTime(2028, 1, 29, 8), localTime(2028, 2, 1, 8))).toBe("yesterday");
    expect(dateGroupKey(localTime(2027, 1, 1, 8), localTime(2027, 2, 1, 8))).toBe("previous30");
    expect(dateGroupKey(localTime(2027, 0, 29, 8), localTime(2027, 2, 1, 8))).toBe("older");
    expect(dateGroupKey(Number.NaN, localTime(2027, 2, 1))).toBe("older");
    expect(groupConversationsByDate([], localTime(2027, 2, 1))).toEqual([]);
    const only = groupConversationsByDate([chat("x", localTime(2027, 2, 1, 9))], localTime(2027, 2, 1, 10));
    expect(only.map((g) => [g.key, g.conversations.length])).toEqual([["today", 1]]);
  });
});

describe("markdown export", () => {
  it("uses translated labels and keeps reasoning in <details>", () => {
    const createdAt = localTime(2026, 11, 3, 9, 30);
    const tool = (id: string, name: string): ActivityStep => ({
      kind: "tool",
      id,
      turn: 1,
      callId: id,
      name,
      describe: "",
      args: {},
      startedAt: 0,
      status: "done",
    });
    const conv: Conversation = {
      id: "m",
      title: "",
      createdAt,
      updatedAt: createdAt,
      messages: [
        user("u", "שלום"),
        reply("a", "Answer", {
          metrics: { modelLabel: "Gemma 2 2B", backend: "webgpu", startedAt: 0 },
          activity: [
            { kind: "thinking", id: "t", turn: 1, text: "חושב", startedAt: 0, lastDeltaAt: 0, endedAt: 0 },
            tool("x1", "search_document"),
            tool("x2", "search_document"),
            tool("x3", "read_lines"),
          ],
        }),
        reply("b", "", { errorCode: "interrupted" }),
        reply("c", "", { errorCode: "unreachable", error: "fetch failed" }),
      ],
    };
    const md = conversationToMarkdown(
      conv,
      {
        you: "אתה",
        assistant: "עוזר",
        reasoning: "חשיבה",
        tools: "כלים",
        untitled: "שיחה חדשה",
        exportedOn: "יוצא ב-{date}",
        errorCodes: { interrupted: "נקטע" },
      },
      { formatDate: (ts) => `D${ts}` },
    );
    expect(md.startsWith("# שיחה חדשה\n")).toBe(true);
    expect(md).toContain(`_יוצא ב-D${createdAt}_`);
    expect(md).toContain("## אתה\n\nשלום");
    expect(md).toContain("## עוזר (Gemma 2 2B)");
    expect(md).toContain("<details><summary>חשיבה</summary>\n\nחושב\n\n</details>");
    expect(md).toContain("> כלים (3): `search_document` ×2, `read_lines`");
    expect(md).toContain("> ⚠️ נקטע\n");
    expect(md).toContain("> ⚠️ Error (unreachable): fetch failed");
    expect(md.endsWith("\n")).toBe(true);
  });

  it("falls back to English defaults, legacy thinking and optional reasoning", () => {
    const messages = [user("u", "Hi"), reply("a", "Hello", { thinking: "legacy reasoning" })];
    const noDate = conversationToMarkdown({ title: "", createdAt: 0, messages }, {}, { includeThinking: false });
    expect(noDate.startsWith("# New chat\n")).toBe(true);
    expect(noDate).not.toContain("Exported from");
    expect(noDate).not.toContain("<details>");

    const dated = conversationToMarkdown({ title: "T", createdAt: localTime(2026, 0, 2, 3, 4), messages });
    expect(dated).toContain("_Exported from TinyHarness Studio · 2026-01-02 03:04_");
    expect(dated).toContain("## You");
    expect(dated).toContain("<details><summary>Reasoning</summary>\n\nlegacy reasoning\n\n</details>");

    const fixed = conversationToMarkdown({ title: "T", createdAt: 0, messages }, { exportedOn: "Exported" });
    expect(fixed).toContain("_Exported_");
  });
});

describe("titles and documentIds", () => {
  it("stores untitled chats as '' and keeps titles the user chose", () => {
    expect(deriveConversationTitle("")).toBe("");
    expect(deriveConversationTitle("```only code```")).toBe("");
    expect(deriveConversationTitle("  **Hello**   world ")).toBe("Hello world");

    const storage = new MemoryStorage();
    const store = createConversationStore({ storage });
    store.save(chat("auto", 1, { title: "New chat" }));
    store.save(chat("mine", 2, { title: "New chat", titleEdited: true }));
    store.save(chat("blank", 3, { title: "   ", titleEdited: true }));
    expect(readStored(storage, "auto").title).toBe("");

    const byId = new Map(store.loadAll().conversations.map((c) => [c.id, c]));
    expect(byId.get("auto")?.title).toBe("");
    expect(byId.get("auto")?.titleEdited).toBeUndefined();
    expect(byId.get("mine")).toMatchObject({ title: "New chat", titleEdited: true });
    expect(byId.get("blank")?.title).toBe("");
    expect(byId.get("blank")?.titleEdited).toBeUndefined();
    // A record without a title gets one from its first user message.
    expect(restoreStoredConversation({ id: "x", messages: [user("u", "**Where** is it?")] })?.title).toBe(
      "Where is it?",
    );
  });

  it("sanitizes documentIds to unique non-blank strings", () => {
    expect(sanitizeDocumentIds(["a", "a", 3, "", " ", "b", null, "b"])).toEqual(["a", "b"]);
    expect(sanitizeDocumentIds("a")).toBeUndefined();
    expect(sanitizeDocumentIds([])).toEqual([]);

    const store = createConversationStore({ storage: new MemoryStorage() });
    store.save(chat("d", 1, { documentIds: ["doc-1", "doc-1", "doc-2"] }));
    store.save(chat("none", 2, { documentIds: [] }));
    store.save(chat("legacy", 3));
    expect(store.load("d")?.documentIds).toEqual(["doc-1", "doc-2"]);
    expect(store.load("none")?.documentIds).toEqual([]);
    expect(store.load("legacy")?.documentIds).toBeUndefined();
    expect(
      restoreStoredConversation({ id: "r", documentIds: ["x", 5, "x"], messages: [user("u", "q")] })?.documentIds,
    ).toEqual(["x"]);
  });
});

describe("recipe pins on user messages", () => {
  const pinned = (pin: unknown): Conversation =>
    chat("p", 5, {
      messages: [{ ...user("p-u", "Summarize the errors in app.log"), pin } as ChatUiMessage, reply("p-a", "Two errors.")],
    });

  it("survives compaction, a save and a load", () => {
    const pin = { recipeId: "errors", documentId: "doc-log" };
    const compacted = compactConversationForStorage(pinned(pin));
    expect(compacted.messages[0]?.pin).toEqual(pin);
    const store = createConversationStore({ storage: new MemoryStorage() });
    store.save(pinned(pin));
    expect(store.load("p")?.messages[0]?.pin).toEqual(pin);
    expect(store.load("p")?.messages[1]?.pin).toBeUndefined();

    const lines = { recipeId: "lines", documentId: "doc-log", startLine: 120, endLine: 140 };
    store.save(pinned(lines));
    expect(store.load("p")?.messages[0]?.pin).toEqual(lines);
  });

  it("drops a malformed pin and keeps the message", () => {
    for (const bad of [null, "errors", ["errors", "doc"], { recipeId: "errors" }, { recipeId: "", documentId: "d" }, { recipeId: "errors", documentId: "  " }, { recipeId: 3, documentId: "d" }]) {
      const restored = restoreStoredConversation(compactConversationForStorage(pinned(bad)));
      expect(restored?.messages[0]?.text, JSON.stringify(bad)).toBe("Summarize the errors in app.log");
      expect(restored?.messages[0] && "pin" in restored.messages[0], JSON.stringify(bad)).toBe(false);
    }
  });

  it("keeps the line range only as positive whole numbers in order", () => {
    const base = { recipeId: "lines", documentId: "d" };
    expect(sanitizeRecipePin({ ...base, startLine: 3, endLine: 3 })).toEqual({ ...base, startLine: 3, endLine: 3 });
    expect(sanitizeRecipePin({ ...base, startLine: 7 })).toEqual({ ...base, startLine: 7 });
    expect(sanitizeRecipePin({ ...base, startLine: 9, endLine: 4 })).toEqual(base);
    expect(sanitizeRecipePin({ ...base, endLine: 4 })).toEqual(base);
    expect(sanitizeRecipePin({ ...base, startLine: 0, endLine: 4 })).toEqual(base);
    expect(sanitizeRecipePin({ ...base, startLine: 2.5, endLine: "9" })).toEqual(base);
    expect(sanitizeRecipePin({ ...base, startLine: 2, endLine: -1 })).toEqual({ ...base, startLine: 2 });
    expect(sanitizeRecipePin({ ...base, startLine: Number.MAX_VALUE })).toEqual(base);
    const restored = restoreStoredConversation(pinned({ ...base, startLine: 50, endLine: 10 }));
    expect(restored?.messages[0]?.pin).toEqual(base);
  });

  it("returns a pin with the fields it checked, also for an object whose fields are inherited", () => {
    const inherited = sanitizeRecipePin(Object.create({ recipeId: "errors", documentId: "d" }));
    expect(inherited).toEqual({ recipeId: "errors", documentId: "d" });
    expect(Object.keys(inherited ?? {}).sort()).toEqual(["documentId", "recipeId"]);
    class Pin {
      constructor(readonly documentId: string) {}
      get recipeId(): string {
        return "tail";
      }
    }
    expect(sanitizeRecipePin(new Pin("log"))).toEqual({ recipeId: "tail", documentId: "log" });
    // An inherited line range is not one of the pin's own fields: dropped, the pin kept.
    expect(sanitizeRecipePin(Object.assign(Object.create({ startLine: 4 }), { recipeId: "lines", documentId: "d" }))).toEqual({
      recipeId: "lines",
      documentId: "d",
    });
  });

  it("keeps the fields of a pin a newer version stored, and old chats without pins load unchanged", () => {
    const future = { recipeId: "errors", documentId: "d", args: { query: "OOM" } };
    expect(restoreStoredConversation(pinned(future))?.messages[0]?.pin).toEqual(future);
    const legacy = restoreStoredConversation(chat("old", 1));
    expect(legacy?.messages.every((message) => !("pin" in message))).toBe(true);
  });
});
