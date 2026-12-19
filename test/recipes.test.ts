/**
 * Recipes (src/state/recipes.ts): the first tool calls code makes in the model's place, on the
 * real sample files; the guard that keeps the pinned plugin out of inline-only chats; the pinned
 * plugin inside `askWithHarness` with a scripted model (turn 1 costs no model request); the first
 * step sized to the room the model's first request has left, each call priced at its real result
 * (the lines and results the state hook gets beforehand), so the harness never masks it and cuts no
 * more than it must; and web access on a pinned question, which leaves turn 1 to the recipe.
 */
import { describe, expect, it } from "vitest";
import {
  askWithHarness,
  createDocumentTools,
  estimateTokens,
  ingestDocument,
  levelOf,
  MemoryDocumentStore,
  planDocuments,
  resolveBudget,
  searchDocument,
  TOOL_NAMES,
  type AskResult,
  type ChatMessage,
  type CsvColumnProfile,
  type DocumentMeta,
  type ModelCapabilities,
  type ModelRequest,
  type Plugin,
  type StoredDocument,
  type ToolCall,
} from "keyhole-harness";
import { hasTable } from "keyhole-harness/files";
import { createOpenAiAdapter } from "keyhole-harness/openai";
import { createJsSandboxTool } from "keyhole-harness/sandbox";
import { scriptedModel } from "keyhole-harness/testing";
import { web } from "keyhole-harness/web";
import { createWebLlmAdapter } from "keyhole-harness/webllm";
import { findingQuestion } from "../src/components/shell/fileReportAsk";
import { webAccessPlugin } from "../src/lib/webAccess";
import { buildSampleFiles } from "../src/samples";
import { buildFileReport } from "../src/state/fileReport";
import {
  chipRecipesFor,
  ERROR_LEVELS_QUERY,
  groupColumn,
  lineReadsFor,
  linesPin,
  MAX_LINE_READS,
  MAX_PINNED_LINES,
  MAX_RECIPE_CHIPS_PER_FILE,
  MIN_READ_LINES,
  MOST_TOKENS_PER_CHARACTER,
  pinnedCallsPlugin,
  placementIn,
  pluginParts,
  RECIPE_IDS,
  RECIPES,
  recipeById,
  recipeFirstCalls,
  recipeLineRanges,
  recipeMaxTurns,
  recipeProbeCalls,
  recipeRoom,
  recipeRun,
  sumColumn,
  tailLines,
  TAIL_LINES,
  TOTALS_PROBE_BOTH_CHARACTERS,
  TOTALS_PROBE_CHARACTERS,
  toolReadJson,
  totalsTokens,
  withoutFirstSearch,
  type RecipeLines,
  type RecipePluginParts,
  type RecipeRequest,
  type RecipeResult,
  type RecipeRoom,
  type RecipeRun,
} from "../src/state/recipes";
import type { RecipePin } from "../src/state/types";

const OUTAGE = "sample-prod-outage";
const SALES = "sample-sales-2026";
const HANDBOOK = "sample-arch-handbook";
const NOTE = "sample-tiny-note";

/** The budget the state hook gives `askWithHarness` (default settings), with a 4K browser model's limit. */
const GIVEN_BUDGET = { inlineTokens: 5_000, contextTokens: 8_192, reservedTokens: 2_048, toolResultCharacters: 3_200 };
const BUDGET = resolveBudget(GIVEN_BUDGET, { contextTokens: 4_096 });
/** The same settings with an 8K model. */
const WIDE = resolveBudget(GIVEN_BUDGET, { contextTokens: 8_192 });
/** A model with a 4K window and no tool list of its own: the harness counts the declarations as JSON. */
const MODEL_CAPS = { contextTokens: 4_096, supportsTools: true };
/**
 * A WebLLM model, as its adapter describes it: every preset has a 4K window, the adapter writes a short
 * tool list of its own, and with the answer request no list, only its note against tool calls
 * (`toolListText`), and a tool round in tags (`toolCallText`, `toolResultText`). It gives no token
 * scale: the harness starts from 1. The engine is never called.
 */
const WEBLLM_CAPS: ModelCapabilities & { contextTokens: number } = {
  ...createWebLlmAdapter({ engine: { chat: { completions: { create: () => Promise.reject(new Error("not called")) } } } })
    .capabilities,
  contextTokens: 4_096,
};
/**
 * An OpenAI-compatible endpoint, as its adapter describes it, with a 4K window: the declarations go
 * with every request, each in its `{"type":"function",...}` (`toolListText`), and a tool round as JSON.
 * The adapter gives no token scale of its own: the harness starts from 1. Never called.
 */
const OPENAI_CAPS: ModelCapabilities & { contextTokens: number } = {
  ...createOpenAiAdapter({ model: "endpoint-model", baseUrl: "http://127.0.0.1:9/v1", contextTokens: 4_096 }).capabilities,
  contextTokens: 4_096,
};
/** The same endpoint at a token scale of 1.05, as one the Studio carries from the chat's earlier replies. */
const ENDPOINT_CAPS = { ...OPENAI_CAPS, tokenScale: 1.05 };
/**
 * The largest request the harness sends as it is (keyhole-harness `createHarness`): the window less
 * the room it keeps for the answer (an eighth, at least 512 tokens, at most 2,048 and a quarter of the
 * window), less 8% for its estimate being under the request's count. In a 4K window, 3,318: within the
 * answer's share a pinned question keeps free (src/state/recipes.ts `answerTokens`).
 */
function harnessRequest(contextTokens: number): number {
  const answerRoom = Math.min(Math.floor(contextTokens / 4), 2_048, Math.max(512, Math.floor(contextTokens / 8)));
  return Math.floor((contextTokens - answerRoom) / 1.08);
}
/**
 * The room's high estimates (src/state/recipes.ts): its margin, and the harness's texts it cannot
 * read (not exported): the default system prompt and the note before the answer.
 */
const ROOM_MARGIN = 64;
const DEFAULT_SYSTEM_ESTIMATE = 64;
const ANSWER_NOTE_ESTIMATE = 48;
/** What the harness counts for a message's markers in the chat format, and for the reply's opening. */
const MESSAGE_MARKERS = 5;
const REPLY_OPENING = 4;

/** What `recipeRun` learns of the model from its capabilities, as the state hook passes it. */
function modelRequest(
  caps: ModelCapabilities,
): Pick<RecipeRequest, "tokenScale" | "toolListText" | "toolCallText" | "toolResultText"> {
  return {
    ...(caps.tokenScale !== undefined ? { tokenScale: caps.tokenScale } : {}),
    ...(caps.toolListText ? { toolListText: caps.toolListText } : {}),
    ...(caps.toolCallText ? { toolCallText: caps.toolCallText } : {}),
    ...(caps.toolResultText ? { toolResultText: caps.toolResultText } : {}),
  };
}

/** A room of `tokens` at `scale`, with a tool round as the adapter with `caps` writes it. */
function roomOf(tokens: number, scale: number, caps: ModelCapabilities): RecipeRoom {
  return {
    tokens,
    scale,
    ...(caps.toolCallText ? { toolCallText: caps.toolCallText } : {}),
    ...(caps.toolResultText ? { toolResultText: caps.toolResultText } : {}),
  };
}

/**
 * The tokens of a request's tool list as the adapter with `caps` writes it, before the token scale:
 * what the harness counts for it (none without tools).
 */
function toolListTokens(caps: ModelCapabilities, request: ModelRequest | undefined): number {
  const tools = request?.tools ?? [];
  if (tools.length === 0) return 0;
  const write = caps.toolListText;
  return estimateTokens(write ? write(tools, request?.toolChoice ?? "auto") : JSON.stringify(tools));
}

/** Web access as the state hook makes it, keyless, with no URL approved. */
function webPlugin(maxResultCharacters = 3_200): Plugin {
  const plugin = webAccessPlugin("keyless", { tavily: "", exa: "" }, async () => false, maxResultCharacters);
  if (!plugin) throw new Error("no web plugin");
  return plugin;
}

let samples: Promise<StoredDocument[]> | null = null;
function ingestSamples(): Promise<StoredDocument[]> {
  samples ??= Promise.all(
    buildSampleFiles().map((spec) => ingestDocument({ id: spec.id, name: spec.name, mimeType: spec.mimeType, text: spec.text })),
  );
  return samples;
}

async function metas(): Promise<DocumentMeta[]> {
  return (await ingestSamples()).map((doc) => doc.meta);
}

async function metaOf(id: string): Promise<DocumentMeta> {
  const meta = (await metas()).find((m) => m.id === id);
  if (!meta) throw new Error(`no sample ${id}`);
  return meta;
}

async function sampleStore(): Promise<MemoryDocumentStore> {
  const store = new MemoryDocumentStore();
  for (const doc of await ingestSamples()) await store.put(doc);
  return store;
}

/** A user's file (not a sample), ingested, in a store of its own. */
async function userFile(id: string, name: string, text: string): Promise<{ doc: StoredDocument; store: MemoryDocumentStore }> {
  const doc = await ingestDocument({ id, name, text });
  const store = new MemoryDocumentStore();
  await store.put(doc);
  return { doc, store };
}

/**
 * What the state hook reads and runs for `pin` before the question (src/hooks/useStudioState.ts
 * startRun): the lines `recipeLineRanges` names, and the results of the calls `recipeProbeCalls` names,
 * run with the harness's file tools on `budget`.
 */
async function prepared(
  pinned: RecipePin | undefined,
  documents: readonly DocumentMeta[],
  store: MemoryDocumentStore,
  budget = BUDGET,
): Promise<{ lines: RecipeLines[]; results: RecipeResult[] }> {
  const lines: RecipeLines[] = [];
  for (const range of recipeLineRanges(pinned, documents)) {
    lines.push({ documentId: range.documentId, from: range.from, text: await store.readLines(range.documentId, range.from, range.to) });
  }
  const tools = createDocumentTools({ store, documentIds: documents.map((meta) => meta.id), budget });
  const results: RecipeResult[] = [];
  for (const call of recipeProbeCalls(pinned, documents)) results.push({ call, result: await tools.execute(call.name, call.args) });
  return { lines, results };
}

/**
 * The recipe run of `pin` with the lines and results the hook gets beforehand from `store`, but with no
 * request: no conversation, no extra tools, no tool list of the model's (the hook always gives these).
 */
async function hookRun(pinned: RecipePin, doc: StoredDocument, store: MemoryDocumentStore) {
  return recipeRun({
    pin: pinned,
    documents: [doc.meta],
    budget: BUDGET,
    maxTurns: 8,
    callsPerTurn: 8,
    ...(await prepared(pinned, [doc.meta], store)),
  });
}

type ReadResult = { lines?: string; total_lines?: number; content?: string; note?: string; error?: string };

/**
 * Whether the model's first request holds every turn-1 result as its tool gave it (the harness's record
 * of the step): none halved by the harness's guard to fit, which it does to a long result, before it
 * masks anything, without an event.
 */
function sentWhole(result: AskResult, request: ModelRequest | undefined): boolean {
  const round = request?.messages.find((message) => message.role === "tools");
  const sent = round?.role === "tools" ? round.answers.map((answer) => answer.result) : [];
  return JSON.stringify(sent) === JSON.stringify(result.steps.filter((step) => step.turn === 1).map((step) => step.result));
}

/** Asks with the pinned calls of `run` and a scripted model; the results of the pinned calls, in order. */
async function pinnedResults(
  run: { calls: ToolCall[]; maxTurns: number; plugin: ReturnType<typeof pinnedCallsPlugin> },
  doc: StoredDocument,
  store: MemoryDocumentStore,
): Promise<{ results: ReadResult[]; requests: number; finalSentTokens: number }> {
  const scripted = scriptedModel([{ text: "Done." }], { capabilities: MODEL_CAPS });
  const result = await askWithHarness({
    store,
    model: scripted.model,
    documentIds: [doc.meta.id],
    messages: [{ role: "user", text: `About ${doc.meta.name}` }],
    budget: GIVEN_BUDGET,
    maxTurns: run.maxTurns,
    plugins: [run.plugin],
  });
  const round = scripted.requests[0]?.request.messages.find((message) => message.role === "tools");
  const results = round?.role === "tools" ? round.answers.map((answer) => answer.result as ReadResult) : [];
  return { results, requests: scripted.requests.length, finalSentTokens: result.finalSentTokens };
}

const pin = (recipeId: string, documentId: string, extra: Partial<RecipePin> = {}): RecipePin => ({
  recipeId,
  documentId,
  ...extra,
});

describe("the built-in recipes", () => {
  it("has the five recipes, with unique ids, and only `lines` without a chip", () => {
    expect(RECIPES.map((recipe) => recipe.id)).toEqual([...RECIPE_IDS]);
    expect(RECIPES.filter((recipe) => recipe.promptKey === null).map((recipe) => recipe.id)).toEqual(["lines"]);
    for (const id of RECIPE_IDS) expect(recipeById(id)?.id).toBe(id);
    expect(recipeById("translate")).toBeUndefined();
  });

  it("keeps recipe questions at two or three turns, at least two even when fewer are configured", () => {
    expect(recipeById("errors")?.maxTurns).toBe(3);
    expect(recipeById("outline")?.maxTurns).toBe(3);
    expect(recipeById("tail")?.maxTurns).toBe(2);
    expect(recipeById("totals")?.maxTurns).toBe(2);
    expect(recipeById("lines")?.maxTurns).toBe(2);
    expect(recipeMaxTurns({ maxTurns: 3 }, 8)).toBe(3);
    expect(recipeMaxTurns({ maxTurns: 3 }, 2)).toBe(2);
    // One turn would skip the first calls (the harness's last turn is the answer): never below 2.
    expect(recipeMaxTurns({ maxTurns: 3 }, 1)).toBe(2);
    expect(recipeMaxTurns({ maxTurns: 2 }, Number.NaN)).toBe(2);
  });
});

describe("recipeFirstCalls on the sample files", () => {
  it("plans the samples as the hook does: the log, the table and the handbook as cards, the note inline", async () => {
    const plan = planDocuments(await metas(), BUDGET);
    expect(placementIn(plan, OUTAGE)).toBe("card");
    expect(placementIn(plan, SALES)).toBe("card");
    expect(placementIn(plan, HANDBOOK)).toBe("card");
    expect(placementIn(plan, NOTE)).toBe("inline");
    expect(placementIn(plan, "not-attached")).toBeUndefined();
    expect(placementIn(null, OUTAGE)).toBeUndefined();
  });

  it("errors: a grouped regex search, then real lines around the top ERROR / FATAL entries", async () => {
    const docs = await metas();
    const plan = planDocuments(docs, BUDGET);
    const log = await metaOf(OUTAGE);
    const calls = recipeFirstCalls(pin("errors", OUTAGE), docs, plan);
    const [search, ...reads] = calls;
    expect(search).toEqual({
      name: TOOL_NAMES.search,
      args: { document_id: OUTAGE, query: ERROR_LEVELS_QUERY, mode: "regex", case_sensitive: true, group_by: "shape", max_results: 10 },
    });
    // The profile's three top ERROR / FATAL templates (FATAL first), each read with a line around it.
    const top = (log.logProfile?.topIssues ?? []).filter((issue) => issue.level === "ERROR" || issue.level === "FATAL").slice(0, 3);
    expect(top).toHaveLength(3);
    expect(top[0]?.level).toBe("FATAL");
    expect(reads).toHaveLength(3);
    for (const call of reads) {
      expect(call.name).toBe(TOOL_NAMES.read);
      expect(call.args.document_id).toBe(OUTAGE);
    }
    const ranges = reads.map((call) => [call.args.start_line, call.args.end_line] as [number, number]);
    for (const issue of top) {
      expect(ranges.some(([from, to]) => from <= issue.firstLine && issue.firstLine <= to), `L${issue.firstLine}`).toBe(true);
    }
    expect(ranges).toContainEqual([367, 369]);
    // In line order.
    expect([...ranges].sort((a, b) => a[0] - b[0])).toEqual(ranges);
    expect(calls.every((call) => call.args.document_id === OUTAGE)).toBe(true);
  });

  it("errors: clamps example lines to the file and merges entries next to each other", () => {
    const log = {
      id: "app",
      name: "app.log",
      format: "log",
      lines: 10,
      logProfile: {
        levels: { ERROR: 3, WARN: 1 },
        topIssues: [
          { template: "a", level: "ERROR", count: 3, firstLine: 1 },
          { template: "w", level: "WARN", count: 9, firstLine: 5 },
          { template: "b", level: "ERROR", count: 2, firstLine: 2 },
          { template: "c", level: "ERROR", count: 1, firstLine: 10 },
        ],
      },
    } as unknown as DocumentMeta;
    const calls = recipeFirstCalls(pin("errors", "app"), [log], { inline: [], searchable: [log] });
    expect(calls.slice(1).map((call) => [call.args.start_line, call.args.end_line])).toEqual([
      [1, 3],
      [9, 10],
    ]);
    // Without a profile, the grouped search alone.
    const bare = { ...log, logProfile: undefined } as DocumentMeta;
    expect(recipeFirstCalls(pin("errors", "app"), [bare], { inline: [], searchable: [bare] })).toHaveLength(1);
  });

  it("tail without the real lines: the last lines that fit one tool result by the mean line length, up to the last line", async () => {
    const docs = await metas();
    const log = await metaOf(OUTAGE);
    const [call] = recipeFirstCalls(pin("tail", OUTAGE), docs, planDocuments(docs, BUDGET), {
      resultCharacters: BUDGET.toolResultCharacters,
    });
    const lines = tailLines(log, BUDGET.toolResultCharacters);
    expect(call).toEqual({
      name: TOOL_NAMES.read,
      args: { document_id: OUTAGE, start_line: log.lines - lines + 1, end_line: log.lines },
    });
    expect(lines).toBeGreaterThanOrEqual(5);
    expect(lines).toBeLessThan(TAIL_LINES);
    // Short lines: the most lines; very long lines: the fewest, down to one line.
    expect(tailLines({ characters: 2_000, lines: 100 }, 3_200)).toBe(TAIL_LINES);
    expect(tailLines({ characters: 100_000, lines: 100 }, 3_200)).toBe(2);
    expect(tailLines({ characters: 2_000_000, lines: 100 }, 3_200)).toBe(1);
    // An empty file counts as short lines; a tiny result still reads a line.
    expect(tailLines({ characters: 0, lines: 0 }, 3_200)).toBeGreaterThan(5);
    expect(tailLines({ characters: 2_000, lines: 100 }, 100)).toBe(1);
    // Nothing to read in an empty file.
    const empty = { ...log, id: "empty", lines: 0, characters: 0 } as DocumentMeta;
    expect(recipeFirstCalls(pin("tail", "empty"), [empty], { inline: [], searchable: [empty] })).toEqual([]);
  });

  it("totals: count and the sum of a number column, grouped by a short text column of the profile", async () => {
    const docs = await metas();
    const table = await metaOf(SALES);
    const [call] = recipeFirstCalls(pin("totals", SALES), docs, planDocuments(docs, BUDGET));
    expect(call?.name).toBe(TOOL_NAMES.aggregate);
    const args = call?.args as { document_id: string; metrics: string[]; group_by: string[] };
    expect(args.document_id).toBe(SALES);
    const columns = table.csvProfile?.columns ?? [];
    const summed = args.metrics[1]?.replace(/^sum:/, "");
    expect(args.metrics).toEqual(["count", "sum:revenue"]);
    expect(columns.find((column) => column.name === summed)?.type).toBe("number");
    const grouped = columns.find((column) => column.name === args.group_by[0]);
    expect(grouped?.type).toBe("string");
    expect(grouped?.distinctEstimate).toBeGreaterThanOrEqual(2);
    expect(grouped?.distinctEstimate).toBeLessThanOrEqual(24);
    expect(args.group_by).toEqual(["region"]);
  });

  it("totals: count only when the table has no profile or no usable columns", () => {
    const table = { id: "t", name: "t.csv", format: "csv", lines: 3 } as DocumentMeta;
    expect(recipeFirstCalls(pin("totals", "t"), [table], { inline: [table], searchable: [] })).toEqual([
      { name: TOOL_NAMES.aggregate, args: { document_id: "t", metrics: ["count"] } },
    ]);
  });

  it("outline: the file's overview", async () => {
    const docs = await metas();
    expect(recipeFirstCalls(pin("outline", HANDBOOK), docs, planDocuments(docs, BUDGET))).toEqual([
      { name: TOOL_NAMES.overview, args: { document_id: HANDBOOK } },
    ]);
  });

  it("returns nothing for the inline tiny-note.txt, whatever the recipe", async () => {
    const docs = await metas();
    const plan = planDocuments(docs, BUDGET);
    for (const recipeId of RECIPE_IDS) {
      expect(recipeFirstCalls(pin(recipeId, NOTE, { startLine: 1, endLine: 3 }), docs, plan), recipeId).toEqual([]);
    }
  });

  it("returns nothing for an unknown recipe, a file not in the question, or a format the recipe does not read", async () => {
    const docs = await metas();
    const plan = planDocuments(docs, BUDGET);
    expect(recipeFirstCalls(undefined, docs, plan)).toEqual([]);
    expect(recipeFirstCalls(pin("translate", OUTAGE), docs, plan)).toEqual([]);
    expect(recipeFirstCalls(pin("errors", "detached"), docs, plan)).toEqual([]);
    expect(recipeFirstCalls(pin("errors", SALES), docs, plan)).toEqual([]);
    expect(recipeFirstCalls(pin("totals", OUTAGE), docs, plan)).toEqual([]);
    expect(recipeFirstCalls(pin("outline", OUTAGE), docs, plan)).toEqual([]);
    expect(recipeFirstCalls(pin("errors", OUTAGE), docs, null)).toEqual([]);
  });

  it("totals also runs on a table sent inline (the sums are computed in code); card recipes do not", async () => {
    const table = await metaOf(SALES);
    const log = await metaOf(OUTAGE);
    const inline = { inline: [table, log], searchable: [] };
    expect(recipeFirstCalls(pin("totals", SALES), [table, log], inline)).toHaveLength(1);
    expect(recipeFirstCalls(pin("errors", OUTAGE), [table, log], inline)).toEqual([]);
    expect(recipeFirstCalls(pin("tail", OUTAGE), [table, log], inline)).toEqual([]);
  });

  it("lines: reads the pinned range, cut to the file and to at most 60 lines", async () => {
    const docs = await metas();
    const plan = planDocuments(docs, BUDGET);
    const read = (startLine: number, endLine?: number) =>
      recipeFirstCalls(pin("lines", HANDBOOK, { startLine, ...(endLine !== undefined ? { endLine } : {}) }), docs, plan);
    expect(read(10, 20)).toEqual([{ name: TOOL_NAMES.read, args: { document_id: HANDBOOK, start_line: 10, end_line: 20 } }]);
    expect(read(42)).toEqual([{ name: TOOL_NAMES.read, args: { document_id: HANDBOOK, start_line: 42, end_line: 42 } }]);
    expect(read(100, 400)[0]?.args).toMatchObject({ start_line: 100, end_line: 100 + MAX_PINNED_LINES - 1 });
    const total = (await metaOf(HANDBOOK)).lines;
    expect(read(total - 2, total + 50)[0]?.args).toMatchObject({ start_line: total - 2, end_line: total });
    expect(read(total + 1, total + 5)).toEqual([]);
    expect(recipeFirstCalls(pin("lines", HANDBOOK), docs, plan)).toEqual([]);
  });
});

describe("linesPin", () => {
  it("builds a pin for a line range, or undefined for a range that is not positive whole numbers in order", () => {
    expect(linesPin("doc", 5, 9)).toEqual({ recipeId: "lines", documentId: "doc", startLine: 5, endLine: 9 });
    expect(linesPin("doc", 7)).toEqual({ recipeId: "lines", documentId: "doc", startLine: 7 });
    expect(linesPin("doc", 9, 5)).toBeUndefined();
    expect(linesPin("doc", 0, 5)).toBeUndefined();
    expect(linesPin("doc", 2.5)).toBeUndefined();
    expect(linesPin("doc", 3, 0)).toBeUndefined();
    expect(linesPin("  ", 3)).toBeUndefined();
  });
});

describe("chip recipes", () => {
  it("offers a log card its error and tail recipes, a table totals, a text card its outline", () => {
    const ids = (format: Parameters<typeof chipRecipesFor>[0], placement: "inline" | "card" | undefined) =>
      chipRecipesFor(format, placement).map((recipe) => recipe.id);
    expect(ids("log", "card")).toEqual(["errors", "tail"]);
    expect(ids("csv", "card")).toEqual(["totals"]);
    expect(ids("csv", "inline")).toEqual(["totals"]);
    for (const format of ["markdown", "text", "code"] as const) expect(ids(format, "card")).toEqual(["outline"]);
    expect(ids("log", "inline")).toEqual([]);
    expect(ids("markdown", "inline")).toEqual([]);
    expect(ids("json", "card")).toEqual([]);
    expect(ids("jsonl", "card")).toEqual([]);
    expect(ids("log", undefined)).toEqual([]);
    for (const format of ["log", "csv", "json", "jsonl", "markdown", "code", "text"] as const) {
      expect(chipRecipesFor(format, "card").length).toBeLessThanOrEqual(MAX_RECIPE_CHIPS_PER_FILE);
    }
  });
});

describe("column choice for totals", () => {
  const column = (name: string, type: CsvColumnProfile["type"], distinctEstimate = 100): CsvColumnProfile => ({
    name,
    type,
    nonEmpty: 100,
    distinctEstimate,
    samples: [],
  });

  it("sums a money-like number column first and never an id-like one", () => {
    expect(sumColumn([column("order_id", "number"), column("units", "number"), column("Revenue", "number")])?.name).toBe("Revenue");
    expect(sumColumn([column("orderId", "number"), column("Year", "number"), column("qty", "number")])?.name).toBe("qty");
    expect(sumColumn([column("id", "number"), column("#", "number"), column("zip", "number")])).toBeUndefined();
    expect(sumColumn([column("orderID", "number"), column("Phone number", "number"), column("ZIP code", "number")])).toBeUndefined();
    // "paid" ends in "id" but is not an id.
    expect(sumColumn([column("paid", "number")])?.name).toBe("paid");
    expect(sumColumn([column("name", "string")])).toBeUndefined();
  });

  it("never sums a date part or a scale, and sums counts of things before other numbers", () => {
    // Month,Region,Units,Notes: the units, not the month numbers.
    expect(sumColumn([column("Month", "number"), column("Units", "number")])?.name).toBe("Units");
    // Week,Day,Store,Qty: the quantity.
    expect(sumColumn([column("Week", "number"), column("Day", "number"), column("Store", "number"), column("Qty", "number")])?.name).toBe("Qty");
    for (const name of ["Month", "week", "Quarter", "hour", "order_month", "saleDay", "rating", "Score", "rank", "age", "lat", "Longitude"]) {
      expect(sumColumn([column(name, "number")]), name).toBeUndefined();
    }
    // Durations (plural) are counts: summed.
    expect(sumColumn([column("temperature", "number"), column("Hours", "number")])?.name).toBe("Hours");
    expect(sumColumn([column("temperature", "number"), column("duration_min", "number")])?.name).toBe("temperature");
    // Money still first; with neither, the first number column that may be summed.
    expect(sumColumn([column("units", "number"), column("Price", "number")])?.name).toBe("Price");
    expect(sumColumn([column("Month", "number"), column("temperature", "number")])?.name).toBe("temperature");
  });

  it("totals count only when no number column may be summed", () => {
    const columns = [column("Month", "number"), column("Region", "string", 4), column("Rating", "number")];
    const table = { id: "t", name: "t.csv", format: "csv", lines: 30, csvProfile: { columns } } as unknown as DocumentMeta;
    expect(recipeFirstCalls(pin("totals", "t"), [table], { inline: [table], searchable: [] })[0]?.args).toEqual({
      document_id: "t",
      metrics: ["count"],
      group_by: ["Region"],
    });
  });

  it("groups by the first text column with 2 to 24 distinct values", () => {
    expect(
      groupColumn([column("order", "string", 1_200), column("flag", "string", 1), column("region", "string", 4), column("city", "string", 9)])?.name,
    ).toBe("region");
    expect(groupColumn([column("when", "date", 4), column("amount", "number", 4)])).toBeUndefined();
  });
});

describe("recipeRun (what a question adds to askWithHarness)", () => {
  it("is null for an inline-only chat: no pinned plugin, so no file tools switched on", async () => {
    const note = await metaOf(NOTE);
    for (const recipeId of RECIPE_IDS) {
      expect(
        recipeRun({ pin: pin(recipeId, NOTE, { startLine: 1 }), documents: [note], budget: BUDGET, maxTurns: 8, callsPerTurn: 8 }),
        recipeId,
      ).toBeNull();
    }
    expect(recipeRun({ pin: undefined, documents: [note], budget: BUDGET, maxTurns: 8, callsPerTurn: 8 })).toBeNull();
    expect(recipeRun({ pin: pin("errors", OUTAGE), documents: [], budget: BUDGET, maxTurns: 8, callsPerTurn: 8 })).toBeNull();
    // A malformed pin (from storage or another component) is no pin.
    const odd = { recipeId: "", documentId: OUTAGE } as RecipePin;
    expect(recipeRun({ pin: odd, documents: await metas(), budget: BUDGET, maxTurns: 8, callsPerTurn: 8 })).toBeNull();
  });

  it("gives the calls, the clamped turns and the plugin for a card, cut to the calls allowed per turn", async () => {
    const docs = await metas();
    const store = await sampleStore();
    // With the lines and results the hook gets beforehand (without them, the store having failed, every
    // read is priced as a whole result).
    const given = await prepared(pin("errors", OUTAGE), docs, store, WIDE);
    // An 8K window holds the whole first step next to the four samples' cards and the declarations.
    const run = recipeRun({ pin: pin("errors", OUTAGE), documents: docs, budget: WIDE, maxTurns: 8, callsPerTurn: 8, ...given });
    expect(run?.recipe.id).toBe("errors");
    expect(run?.calls).toHaveLength(4);
    expect(run?.calls).toEqual(recipeFirstCalls(pin("errors", OUTAGE), docs, planDocuments(docs, WIDE)));
    expect(run?.maxTurns).toBe(3);
    expect(run?.plugin.name).toBe("pinned");
    const cut = recipeRun({ pin: pin("errors", OUTAGE), documents: docs, budget: WIDE, maxTurns: 1, callsPerTurn: 2, ...given });
    expect(cut?.calls.map((call) => call.name)).toEqual([TOOL_NAMES.search, TOOL_NAMES.read]);
    expect(cut?.maxTurns).toBe(2);
    // A 4K window: the cards and the declarations leave no room for the search, and the question
    // runs without the pin (see "sized to the room" below).
    const narrow = await prepared(pin("errors", OUTAGE), docs, store, BUDGET);
    expect(recipeRun({ pin: pin("errors", OUTAGE), documents: docs, budget: BUDGET, maxTurns: 8, callsPerTurn: 8, ...narrow })).toBeNull();
  });

  it("follows the question's own budget: a file that fits a large window inline gets no calls", async () => {
    const log = await metaOf(OUTAGE);
    const huge = resolveBudget({ inlineTokens: 100_000, contextTokens: 200_000, reservedTokens: 2_048 });
    expect(recipeRun({ pin: pin("errors", OUTAGE), documents: [log], budget: huge, maxTurns: 8, callsPerTurn: 8 })).toBeNull();
  });

  it("numbers the pinned calls and hands out fresh copies", async () => {
    const plugin = pinnedCallsPlugin([
      { name: TOOL_NAMES.overview, args: { document_id: HANDBOOK } },
      { name: TOOL_NAMES.read, args: { document_id: HANDBOOK, start_line: 1, end_line: 3 } },
    ]);
    const hooks = await plugin.start({} as never);
    const first = hooks.firstCalls?.() ?? [];
    expect(first.map((call) => call.id)).toEqual(["pinned_1", "pinned_2"]);
    if (first[0]) first[0].args.document_id = "changed";
    expect(hooks.firstCalls?.()[0]?.args.document_id).toBe(HANDBOOK);
  });
});

describe("the pinned plugin inside askWithHarness", () => {
  it("runs the recipe's first calls as turn 1: one model request, which already holds their results", async () => {
    const store = await sampleStore();
    // A chat with the log attached, asked as the state hook asks a 4K WebLLM model: the sandbox tool
    // on, whole-file reads offered (the adapter has generateText), the lines and the search's result
    // got beforehand. (With all four samples the first step is cut to the room the cards leave: see
    // "sized to the room" below.)
    const docs = [await metaOf(OUTAGE)];
    const messages: ChatMessage[] = [{ role: "user", text: "Summarize the errors in prod-outage.log" }];
    const extraTools = [createJsSandboxTool()];
    const run = recipeRun({
      pin: pin("errors", OUTAGE),
      documents: docs,
      budget: BUDGET,
      maxTurns: 8,
      callsPerTurn: 8,
      ...(await prepared(pin("errors", OUTAGE), docs, store)),
      request: { messages, extraTools, wholeReads: true, ...modelRequest(WEBLLM_CAPS) },
    });
    if (!run) throw new Error("no recipe run");
    // The search and the lines of all three top entries, the FATAL one first in the profile: the
    // whole step fits the answer request (it does not fit next to the tool list the adapter writes
    // for a tools request, so the answer comes on turn 2).
    expect(run.calls[0]?.name).toBe(TOOL_NAMES.search);
    expect(run.calls.slice(1).map((call) => [call.args.start_line, call.args.end_line])).toEqual([
      [2, 4],
      [28, 30],
      [367, 369],
    ]);
    expect(run.maxTurns).toBe(2);
    const scripted = scriptedModel([{ text: "The primary database lost quorum (prod-outage.log L368)." }], {
      capabilities: WEBLLM_CAPS,
      generateText: () => "unused",
    });
    const result = await askWithHarness({
      store,
      model: scripted.model,
      documentIds: docs.map((doc) => doc.id),
      messages,
      budget: GIVEN_BUDGET,
      extraTools,
      wholeDocumentAnalysis: true,
      maxTurns: run.maxTurns,
      plugins: [run.plugin],
    });
    expect(scripted.requests).toHaveLength(1);
    expect(scripted.left()).toBe(0);
    expect(result.text).toContain("lost quorum");
    expect(result.steps[0]?.name).toBe(TOOL_NAMES.search);
    expect(result.steps[0]?.error).toBeUndefined();
    expect(result.steps.map((step) => step.name)).toEqual(run.calls.map((call) => call.name));
    expect(result.steps.every((step) => step.turn === 1 && step.error === undefined)).toBe(true);

    const request = scripted.requests[0]?.request;
    const round = request?.messages.find((message) => message.role === "tools");
    expect(round?.role).toBe("tools");
    if (round?.role !== "tools") return;
    expect(round.calls.map((call) => call.id)).toEqual(["pinned_1", "pinned_2", "pinned_3", "pinned_4"]);
    // Every result as its tool gave it (the harness's record of the step): its guard halved none of
    // them to fit, which it does to a long result (the search here) without an event.
    expect(round.answers.map((answer) => answer.result)).toEqual(result.steps.map((step) => step.result));
    const search = round.answers[0]?.result as { group_by?: string; groups?: unknown[]; total_matching_lines?: number };
    expect(search.group_by).toBe("shape");
    expect(search.groups?.length).toBeGreaterThan(0);
    expect(search.total_matching_lines).toBeGreaterThan(0);
    // Every example reaches the model whole, so it quotes the file and not the templates.
    for (const answer of round.answers.slice(1)) {
      expect(answer.result.dropped).toBeUndefined();
      expect(answer.result.note).toBeUndefined();
    }
    // The FATAL root cause sits in the request as real text, not as a template with placeholders.
    expect(JSON.stringify(round.answers)).toContain("lost quorum");
    // The pinned read's lines are cited as read.
    expect(result.citations.supported).toBe(1);
    // It all fits a 4K window with the answer's share free, nothing masked.
    expect(result.events.some((event) => event.type === "masking_applied")).toBe(false);
    expect(result.finalSentTokens).toBeLessThanOrEqual(harnessRequest(4_096));
    expect(result.budgetSnapshots.at(-1)?.standInsTokens).toBe(0);
  });

  it("an inline-only chat gets no pinned plugin, so its request declares no file tools", async () => {
    const store = await sampleStore();
    const note = await metaOf(NOTE);
    const run = recipeRun({ pin: pin("outline", NOTE), documents: [note], budget: BUDGET, maxTurns: 8, callsPerTurn: 8 });
    expect(run).toBeNull();
    const plain = scriptedModel([{ text: "It is a release note." }], { capabilities: MODEL_CAPS });
    await askWithHarness({
      store,
      model: plain.model,
      documentIds: [NOTE],
      messages: [{ role: "user", text: "What does tiny-note.txt say?" }],
      budget: GIVEN_BUDGET,
    });
    const declared = (plain.requests[0]?.request.tools ?? []).map((tool) => tool.name);
    expect(declared).not.toContain(TOOL_NAMES.search);

    // Why the guard matters: any extra plugin (even one with no calls) switches the file tools on.
    const forced = scriptedModel([{ text: "It is a release note." }], { capabilities: MODEL_CAPS });
    await askWithHarness({
      store,
      model: forced.model,
      documentIds: [NOTE],
      messages: [{ role: "user", text: "What does tiny-note.txt say?" }],
      budget: GIVEN_BUDGET,
      plugins: [pinnedCallsPlugin([])],
    });
    expect((forced.requests[0]?.request.tools ?? []).map((tool) => tool.name)).toContain(TOOL_NAMES.search);
  });

  it("skips the first calls in a one-turn question: why recipe questions get at least two turns", async () => {
    const store = await sampleStore();
    const calls = recipeFirstCalls(pin("outline", HANDBOOK), await metas(), planDocuments(await metas(), BUDGET));
    expect(calls).toHaveLength(1);
    const scripted = scriptedModel([{ text: "An outline." }], { capabilities: MODEL_CAPS });
    const result = await askWithHarness({
      store,
      model: scripted.model,
      documentIds: [HANDBOOK],
      messages: [{ role: "user", text: "Outline architecture-handbook.md" }],
      budget: GIVEN_BUDGET,
      maxTurns: 1,
      plugins: [pinnedCallsPlugin(calls)],
    });
    expect(result.steps).toEqual([]);
    expect(scripted.requests[0]?.request.messages.some((message) => message.role === "tools")).toBe(false);

    const twoTurns = scriptedModel([{ text: "An outline." }], { capabilities: MODEL_CAPS });
    const clamped = await askWithHarness({
      store,
      model: twoTurns.model,
      documentIds: [HANDBOOK],
      messages: [{ role: "user", text: "Outline architecture-handbook.md" }],
      budget: GIVEN_BUDGET,
      maxTurns: recipeMaxTurns({ maxTurns: 3 }, 1),
      plugins: [pinnedCallsPlugin(calls)],
    });
    expect(clamped.steps.map((step) => step.name)).toEqual([TOOL_NAMES.overview]);
    expect(twoTurns.requests).toHaveLength(1);
  });

  it("totals and tail answer from one request too", async () => {
    const store = await sampleStore();
    for (const [recipeId, documentId, tool] of [
      ["totals", SALES, TOOL_NAMES.aggregate],
      ["tail", OUTAGE, TOOL_NAMES.read],
    ] as const) {
      // Planned over the same files the question sends, as the hook does.
      const docs = [await metaOf(documentId)];
      const given = await prepared(pin(recipeId, documentId), docs, store);
      const run = recipeRun({ pin: pin(recipeId, documentId), documents: docs, budget: BUDGET, maxTurns: 8, callsPerTurn: 8, ...given });
      if (!run) throw new Error(`no ${recipeId} run`);
      const scripted = scriptedModel([{ text: "Done." }], { capabilities: MODEL_CAPS });
      const result = await askWithHarness({
        store,
        model: scripted.model,
        documentIds: [documentId],
        messages: [{ role: "user", text: recipeId }],
        budget: GIVEN_BUDGET,
        maxTurns: run.maxTurns,
        plugins: [run.plugin],
        // A pinned question runs without skills, as the hook asks it (skillsRun).
        skills: false,
      });
      expect(scripted.requests, recipeId).toHaveLength(1);
      expect(result.steps.map((step) => [step.name, step.error]), recipeId).toEqual([[tool, undefined]]);
      if (recipeId === "tail") {
        const last = (await metaOf(OUTAGE)).lines;
        // The read reaches the file's last line (it was not cut before the end).
        expect(result.steps[0]?.summary).toMatch(new RegExp(`-${last}$`));
      }
    }
  });
});

describe("the errors search on other log styles", () => {
  const stamp = (n: number) => `2026-12-09T10:${String(Math.floor(n / 60) % 60).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}Z`;
  const pino = Array.from({ length: 600 }, (_, n) => {
    const level = n % 50 === 7 ? 50 : n % 85 === 11 ? 60 : n % 9 === 0 ? 40 : 30;
    return JSON.stringify({ level, time: 1_765_274_400_000 + n * 1_000, pid: 41, hostname: "api-1", msg: level >= 50 ? `request ${n} failed` : `request ${n} ok` });
  }).join("\n");
  const glog = Array.from({ length: 300 }, (_, n) => {
    const letter = n % 20 === 3 ? "E" : n % 150 === 99 ? "F" : n % 7 === 0 ? "W" : "I";
    return `${letter}1209 10:${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}.123456  4242 server.cc:${100 + n}] ${letter === "I" ? "served request" : "lost connection to backend"} ${n}`;
  }).join("\n");
  const nginx = Array.from({ length: 300 }, (_, n) => {
    const level = n % 9 === 0 ? "alert" : n % 25 === 4 ? "emerg" : n % 5 === 0 ? "error" : n % 3 === 0 ? "warn" : "notice";
    return `2026/12/09 10:${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")} [${level}] 123#0: *${n} worker process event ${n}`;
  }).join("\n");

  it.each([
    ["pino JSON (numeric levels 50 and 60)", "api.log", pino],
    ["glog (E and F line prefixes)", "server.INFO.log", glog],
    ["nginx error.log ([alert], [emerg], [error])", "error.log", nginx],
  ])("matches every line the log profile counts as ERROR or FATAL: %s", async (_label, name, text) => {
    const { doc } = await userFile("user-log", name, text);
    expect(doc.meta.format).toBe("log");
    const levels = doc.meta.logProfile?.levels ?? {};
    const expected = (levels.ERROR ?? 0) + (levels.FATAL ?? 0);
    expect(expected).toBeGreaterThan(0);
    const found = await searchDocument(doc, { query: ERROR_LEVELS_QUERY, mode: "regex", caseSensitive: true, groupBy: "shape" });
    expect(found.totalMatchingLines).toBe(expected);
  });

  it("matches what levelOf calls ERROR or FATAL line by line, and not an alert named in a message", () => {
    const pattern = new RegExp(ERROR_LEVELS_QUERY, "u");
    const lines = [
      "2026-12-09 10:00:00 ERROR db down",
      "2026-12-09 10:00:00 ERR db down",
      "level=error msg=\"db down\"",
      'lvl=crit msg="disk full"',
      "severity=alert component=raid",
      '{"level":"fatal","msg":"panic"}',
      '{"severity":"alert","msg":"raid degraded"}',
      '{"level":50,"msg":"failed"}',
      '{"level": 60, "msg":"crashed"}',
      "E1209 10:00:00.000000  42 a.cc:1] failed",
      "F1209 10:00:00.000000  42 a.cc:1] check failed",
      "2026/12/09 10:00:00 [emerg] 1#0: bind() failed",
      "2026/12/09 10:00:00 [alert] 1#0: worker exited",
      "2026/12/09 10:00:00 [crit] 1#0: SSL failed",
      "2026-12-09 10:00:00 CRITICAL quorum lost",
    ];
    for (const line of lines) {
      expect(["ERROR", "FATAL"], line).toContain(levelOf(line));
      expect(pattern.test(line), line).toBe(true);
    }
    for (const line of [
      "2026-12-09 10:00:00 INFO sent an alert to on-call",
      '{"level":30,"msg":"ok"}',
      '{"level":40,"msg":"slow"}',
      "I1209 10:00:00.000000  42 a.cc:1] ok",
      "W1209 10:00:00.000000  42 a.cc:1] slow",
      "2026-12-09 10:00:00 INFO 0 errors",
      "2026-12-09 10:00:00 WARN db pool: connection error, retrying",
      "2026-12-09 10:00:00 INFO job finished with 0 error",
    ]) {
      expect(pattern.test(line), line).toBe(false);
    }
  });

  it("tells the model about the errors of a pino log in its first, pinned result", async () => {
    const { doc, store } = await userFile("user-api-log", "api.log", pino);
    const run = await hookRun(pin("errors", doc.meta.id), doc, store);
    if (!run) throw new Error("no errors run");
    const { results } = await pinnedResults(run, doc, store);
    const search = results[0] as { total_matching_lines?: number; total_groups?: number };
    const levels = doc.meta.logProfile?.levels ?? {};
    expect(search.total_matching_lines).toBe((levels.ERROR ?? 0) + (levels.FATAL ?? 0));
    expect(search.total_groups).toBeGreaterThan(0);
  });
});

describe("reads sized from the real lines", () => {
  /** 560 short INFO lines, then 30 long ERROR lines with quotes (a crash at the end of the log). */
  const crashLog = [
    ...Array.from({ length: 560 }, (_, n) => `2026-12-09 10:${String(Math.floor(n / 60) % 60).padStart(2, "0")}:00 INFO tick ${n}`),
    ...Array.from(
      { length: 30 },
      (_, n) =>
        `2026-12-09 11:00:${String(n).padStart(2, "0")} ERROR worker crashed: "Traceback (most recent call last): File \\"/srv/app/jobs.py\\", line ${100 + n}, in run_job: KeyError: 'customer_${n}'" (attempt ${n + 1} of 30)`,
    ),
  ].join("\n");

  it("tail reaches the last line of a log whose last lines are long", async () => {
    const { doc, store } = await userFile("user-crash-log", "crash.log", crashLog);
    expect(doc.meta.lines).toBe(590);
    const run = await hookRun(pin("tail", doc.meta.id), doc, store);
    if (!run) throw new Error("no tail run");
    const [call] = run.calls;
    expect(call?.args.end_line).toBe(590);
    const { results, requests } = await pinnedResults(run, doc, store);
    expect(requests).toBe(1);
    const [tail] = results;
    // Not cut: it ends at the file's last line, the crash's last attempt.
    expect(tail?.note).toBeUndefined();
    expect(tail?.lines).toBe(`${call?.args.start_line}-590`);
    expect(tail?.content).toContain("attempt 30 of 30");

    // Without the lines (the store failed), a read is priced as a whole result at the most tokens a
    // character may take: a 4K window has no room for it, and the question runs without the pin. In
    // an 8K window it is made from the mean line length alone, and cut before the end: why the hook
    // reads the lines.
    expect(recipeRun({ pin: pin("tail", doc.meta.id), documents: [doc.meta], budget: BUDGET, maxTurns: 8, callsPerTurn: 8 })).toBeNull();
    const blind = recipeRun({ pin: pin("tail", doc.meta.id), documents: [doc.meta], budget: WIDE, maxTurns: 8, callsPerTurn: 8 });
    if (!blind) throw new Error("no tail run");
    const [cut] = (await pinnedResults(blind, doc, store)).results;
    expect(cut?.note).toMatch(/to fit size limit/);
    expect(cut?.content).not.toContain("attempt 30 of 30");
  });

  it("names the lines a tail, lines or errors pin reads, and none for the other recipes", async () => {
    const { doc } = await userFile("user-crash-log", "crash.log", crashLog);
    expect(recipeLineRanges(pin("tail", doc.meta.id), [doc.meta])).toEqual([{ documentId: doc.meta.id, from: 590 - TAIL_LINES + 1, to: 590 }]);
    expect(recipeLineRanges(linesPin(doc.meta.id, 100, 400), [doc.meta])).toEqual([
      { documentId: doc.meta.id, from: 100, to: 100 + MAX_PINNED_LINES - 1 },
    ]);
    // The errors' example reads: the lines around the first entry of each top ERROR / FATAL template.
    const examples = recipeFirstCalls(pin("errors", doc.meta.id), [doc.meta], { inline: [], searchable: [{ id: doc.meta.id }] }).slice(1);
    expect(examples.length).toBeGreaterThan(0);
    expect(recipeLineRanges(pin("errors", doc.meta.id), [doc.meta])).toEqual(
      examples.map((call) => ({ documentId: doc.meta.id, from: call.args.start_line, to: call.args.end_line })),
    );
    const log = await metaOf(OUTAGE);
    expect(recipeLineRanges(pin("errors", OUTAGE), [log]).map(({ from, to }) => [from, to])).toEqual([
      [2, 4],
      [28, 30],
      [367, 369],
    ]);
    expect(recipeLineRanges(pin("totals", SALES), await metas())).toEqual([]);
    expect(recipeLineRanges(pin("outline", HANDBOOK), await metas())).toEqual([]);
    expect(recipeLineRanges(pin("tail", "detached"), [doc.meta])).toEqual([]);
    expect(recipeLineRanges(undefined, [doc.meta])).toEqual([]);
  });

  it("names the calls whose results the hook gets beforehand: the errors search, the overview and the totals", async () => {
    const docs = await metas();
    expect(recipeProbeCalls(pin("errors", OUTAGE), docs)).toEqual([recipeFirstCalls(pin("errors", OUTAGE), docs, planDocuments(docs, WIDE))[0]]);
    expect(recipeProbeCalls(pin("outline", HANDBOOK), docs)).toEqual([{ name: TOOL_NAMES.overview, args: { document_id: HANDBOOK } }]);
    // A small table's totals both ways (a few ms each); a larger one's grouped only; above the limit, none.
    const totals = recipeProbeCalls(pin("totals", SALES), docs);
    expect(totals).toHaveLength(2);
    expect(totals[0]).toEqual(recipeFirstCalls(pin("totals", SALES), docs, planDocuments(docs, WIDE))[0]);
    expect(totals[0]?.args.group_by).toBeDefined();
    expect(totals[1]?.args.group_by).toBeUndefined();
    const sales = await metaOf(SALES);
    const sized = (characters: number): DocumentMeta[] => [{ ...sales, characters }];
    expect(recipeProbeCalls(pin("totals", SALES), sized(TOTALS_PROBE_BOTH_CHARACTERS))).toHaveLength(2);
    expect(recipeProbeCalls(pin("totals", SALES), sized(TOTALS_PROBE_BOTH_CHARACTERS + 1))).toEqual([totals[0]]);
    expect(recipeProbeCalls(pin("totals", SALES), sized(TOTALS_PROBE_CHARACTERS))).toEqual([totals[0]]);
    expect(recipeProbeCalls(pin("totals", SALES), sized(TOTALS_PROBE_CHARACTERS + 1))).toEqual([]);
    // Reads are sized from the lines; a format the recipe does not read, or a missing file, gets none.
    expect(recipeProbeCalls(pin("tail", OUTAGE), docs)).toEqual([]);
    expect(recipeProbeCalls(linesPin(OUTAGE, 3, 9), docs)).toEqual([]);
    expect(recipeProbeCalls(pin("outline", OUTAGE), docs)).toEqual([]);
    expect(recipeProbeCalls(pin("errors", "detached"), docs)).toEqual([]);
    expect(recipeProbeCalls(undefined, docs)).toEqual([]);
  });

  it("splits a lines pin that one result cannot hold into reads that each fit, when the window has room", async () => {
    // ~100-character lines: about 30 of them fit one 3,200-character result.
    const text = Array.from({ length: 300 }, (_, n) => `2026-12-09 10:00:00 INFO line ${String(n + 1).padStart(3, "0")} ${"x".repeat(70)}`).join("\n");
    const { doc, store } = await userFile("user-wide-log", "wide.log", text);
    const asked = linesPin(doc.meta.id, 100, 159);
    if (!asked) throw new Error("no pin");
    const [range] = recipeLineRanges(asked, [doc.meta]);
    if (!range) throw new Error("no range");
    const lines = [{ documentId: doc.meta.id, from: range.from, text: await store.readLines(doc.meta.id, range.from, range.to) }];

    // A 4K window: one read (two full results would leave the reply no room), cut here to whole lines
    // that fit one result and the room: at least as many as the tool's own cut of the range would keep.
    expect(lineReadsFor(BUDGET)).toBe(1);
    const small = await hookRun(asked, doc, store);
    if (!small) throw new Error("no lines run");
    expect(small.calls).toHaveLength(1);
    const end = small.calls[0]?.args.end_line as number;
    expect(small.calls[0]?.args).toEqual({ document_id: doc.meta.id, start_line: 100, end_line: end });
    const [cut] = (await pinnedResults(small, doc, store)).results;
    expect(cut?.note).toBeUndefined();
    expect(cut?.lines).toBe(`100-${end}`);
    const tools = createDocumentTools({ store, documentIds: [doc.meta.id], budget: BUDGET });
    const byTool = (await tools.execute(TOOL_NAMES.read, { document_id: doc.meta.id, start_line: 100, end_line: 159 })) as ReadResult;
    expect(byTool.note).toMatch(/Continue from start_line \d+/);
    expect(end).toBeGreaterThanOrEqual(Number(byTool.lines?.split("-")[1]));
    expect(end).toBeLessThan(159);

    // An 8K window: two reads, the first one whole, the second from where it stopped, each cut here
    // to what one result holds: the first holds as many lines as the 4K read, or more (there the room
    // may cut it first).
    const wide = resolveBudget(GIVEN_BUDGET, { contextTokens: 8_192 });
    expect(lineReadsFor(wide)).toBe(MAX_LINE_READS);
    const run = recipeRun({ pin: asked, documents: [doc.meta], budget: wide, maxTurns: 8, callsPerTurn: 8, lines });
    if (!run) throw new Error("no lines run");
    expect(run.calls).toHaveLength(MAX_LINE_READS);
    const [first, second] = run.calls;
    expect(first?.args.start_line).toBe(100);
    expect(first?.args.end_line).toBeGreaterThanOrEqual(end);
    expect(second?.args.start_line).toBe((first?.args.end_line as number) + 1);
    expect(second?.args.end_line).toBeGreaterThan(150);
    expect(second?.args.end_line).toBeLessThanOrEqual(159);
    // Not sized to a room (recipeFirstCalls alone), the second read takes the rest, and the tool cuts it.
    expect(
      recipeFirstCalls(asked, [doc.meta], planDocuments([doc.meta], wide), { resultCharacters: wide.toolResultCharacters, lineReads: 2, lines }).at(-1)
        ?.args.end_line,
    ).toBe(159);
    const scripted = scriptedModel([{ text: "Done." }], { capabilities: { contextTokens: 8_192, supportsTools: true } });
    const result = await askWithHarness({
      store,
      model: scripted.model,
      documentIds: [doc.meta.id],
      messages: [{ role: "user", text: "What happens in lines 100-159 of wide.log?" }],
      budget: GIVEN_BUDGET,
      maxTurns: run.maxTurns,
      plugins: [run.plugin],
    });
    expect(scripted.requests).toHaveLength(1);
    const round = scripted.requests[0]?.request.messages.find((message) => message.role === "tools");
    const results = round?.role === "tools" ? round.answers.map((answer) => answer.result as ReadResult) : [];
    expect(results[0]?.note).toBeUndefined();
    expect(results[0]?.lines).toBe(`100-${first?.args.end_line}`);
    expect(results[1]?.note).toBeUndefined();
    expect(results[1]?.lines).toBe(`${second?.args.start_line}-${second?.args.end_line}`);
    // Together they reach well past where one read stopped (about line 130).
    expect(results[1]?.content).toContain("line 150");
    expect(result.steps.every((step) => step.error === undefined)).toBe(true);
    expect(result.budgetSnapshots.at(-1)?.standInsTokens).toBe(0);

    // A range that fits one result stays one read; without the real lines, one read of the range.
    const short = linesPin(doc.meta.id, 10, 20);
    if (!short) throw new Error("no pin");
    expect(recipeLineRanges(short, [doc.meta])).toEqual([{ documentId: doc.meta.id, from: 10, to: 20 }]);
    const shortLines = [{ documentId: doc.meta.id, from: 10, text: await store.readLines(doc.meta.id, 10, 20) }];
    expect(recipeRun({ pin: short, documents: [doc.meta], budget: wide, maxTurns: 8, callsPerTurn: 8, lines: shortLines })?.calls).toEqual([
      { name: TOOL_NAMES.read, args: { document_id: doc.meta.id, start_line: 10, end_line: 20 } },
    ]);
    expect(recipeRun({ pin: asked, documents: [doc.meta], budget: wide, maxTurns: 8, callsPerTurn: 8 })?.calls.map((call) => call.args)).toEqual([
      { document_id: doc.meta.id, start_line: 100, end_line: 159 },
    ]);
    // Lines of another range (or file) are not used.
    expect(
      recipeRun({ pin: asked, documents: [doc.meta], budget: wide, maxTurns: 8, callsPerTurn: 8, lines: shortLines })?.calls,
    ).toHaveLength(1);
  });
});

describe("sized to the room the model's first request has left", () => {
  type Asked = {
    run: RecipeRun | null;
    result: AskResult | null;
    request: ModelRequest | undefined;
    requests: number;
    /** The model's capabilities: its window, and how its adapter writes the tool list. */
    caps: ModelCapabilities & { contextTokens: number };
  };

  /**
   * Asks `text` with `pin` as the state hook asks it (src/hooks/useStudioState.ts startRun): the
   * budget `askWithHarness` resolves, the lines and results the hook gets beforehand, the sandbox tool
   * on, and the request's own messages, tools and token scale passed to `recipeRun`. `generates`: the
   * model has `generateText`, as the WebLLM and OpenAI-compatible adapters do (whole-file reads are
   * then declared). `web`: web access on, as the hook runs it on a pinned question, its rules and
   * tools counted from the plugin (`pluginParts`). `caps`: a WebLLM model's when not given. `given`:
   * the budget settings, the default ones when not given.
   */
  async function askPinned(
    docs: readonly StoredDocument[],
    pinned: RecipePin | undefined,
    text: string,
    options: {
      caps?: ModelCapabilities & { contextTokens: number };
      history?: ChatMessage[];
      request?: Partial<RecipeRequest>;
      generates?: boolean;
      web?: boolean;
      given?: typeof GIVEN_BUDGET;
    } = {},
  ): Promise<Asked> {
    const caps = options.caps ?? WEBLLM_CAPS;
    const given = options.given ?? GIVEN_BUDGET;
    const store = new MemoryDocumentStore();
    for (const doc of docs) await store.put(doc);
    const documents = docs.map((doc) => doc.meta);
    const budget = resolveBudget(given, { contextTokens: caps.contextTokens });
    const scripted = scriptedModel([{ text: "From the lines above." }, { text: "From the lines above." }], {
      capabilities: caps,
      ...(options.generates ? { generateText: () => "NO" } : {}),
    });
    const extraTools = [createJsSandboxTool()];
    const messages: ChatMessage[] = [...(options.history ?? []), { role: "user", text }];
    const web = options.web ? webPlugin(budget.toolResultCharacters) : null;
    const run = recipeRun({
      pin: pinned,
      // Every file with its text, as the harness loads them. (The state hook reads only the inline
      // ones' text: a card's text changes nothing in the room.)
      documents: docs,
      budget,
      maxTurns: 8,
      callsPerTurn: 8,
      ...(await prepared(pinned, documents, store, budget)),
      request: {
        messages,
        extraTools,
        wholeReads: typeof scripted.model.generateText === "function",
        ...modelRequest(caps),
        ...(web
          ? { plugins: await pluginParts([web], { model: scripted.model, contextTokens: budget.contextTokens, userText: text }) }
          : {}),
        ...options.request,
      },
    });
    if (!run) return { run, result: null, request: undefined, requests: 0, caps };
    const result = await askWithHarness({
      store,
      model: scripted.model,
      documentIds: documents.map((meta) => meta.id),
      messages,
      budget: given,
      extraTools,
      maxTurns: run.maxTurns,
      keepFullRounds: 2,
      wholeDocumentAnalysis: true,
      limits: { callsPerTurn: 8 },
      plugins: [...(web ? [withoutFirstSearch(web)] : []), run.plugin],
      // A pinned question runs without skills, as the hook asks it (skillsRun).
      skills: false,
      // A scale learned in the chat starts the harness too, as the hook gives it.
      ...(options.request?.tokenScale !== undefined ? { tokenScale: options.request.tokenScale } : {}),
    });
    return { run, result, request: scripted.requests[0]?.request, requests: scripted.requests.length, caps };
  }

  /** The first step as the model's only request holds it: every result whole, none masked. */
  function expectUnmasked(asked: Asked, label: string): ReadResult[] {
    expect(asked.run, label).not.toBeNull();
    expect(asked.requests, label).toBe(1);
    expect(asked.result?.events.some((event) => event.type === "masking_applied"), label).toBe(false);
    const rounds = asked.request?.messages.filter((message) => message.role === "tools") ?? [];
    expect(rounds, label).toHaveLength(1);
    const round = rounds[0];
    if (round?.role !== "tools") return [];
    expect(round.answers, label).toHaveLength(asked.run?.calls.length ?? -1);
    for (const answer of round.answers) {
      expect(answer.result.dropped, label).toBeUndefined();
      expect(answer.result.error, label).toBeUndefined();
    }
    // Each result as its tool gave it (the harness's record of the step): a request over its limit has
    // its long results halved by the harness's guard before any is masked, with no event.
    const own = (asked.result?.steps ?? []).filter((step) => step.turn === 1).map((step) => step.result);
    expect(round.answers.map((answer) => answer.result), label).toEqual(own);
    // The answer keeps its share of the window. The harness counts all the request sends, the tool
    // list too, as the adapter writes it for the request.
    const snapshot = asked.result?.budgetSnapshots[0];
    expect(snapshot?.toolListTokens, label).toBe(Math.ceil(toolListTokens(asked.caps, asked.request) * (snapshot?.tokenScale ?? 1)));
    expect(snapshot?.totalSentTokens ?? Infinity, label).toBeLessThanOrEqual(harnessRequest(asked.caps.contextTokens));
    return round.answers.map((answer) => answer.result as ReadResult);
  }

  /** "Ask about this" on every finding of prod-outage.log that has lines. */
  async function outageQuestions(): Promise<Array<{ label: string; text: string; pin: RecipePin }>> {
    const log = (await ingestSamples()).find((doc) => doc.meta.id === OUTAGE);
    if (!log) throw new Error("no sample log");
    const report = await buildFileReport(log);
    const questions = report.findings.flatMap((finding) => {
      const question = finding.line === undefined ? null : findingQuestion(finding, OUTAGE, log.meta.name, "en");
      return question?.pin ? [{ label: `${finding.code}@${finding.line}`, text: question.text, pin: question.pin }] : [];
    });
    expect(questions.length).toBeGreaterThanOrEqual(5);
    return questions;
  }

  const lineSpan = (result: ReadResult | undefined): [number, number] => {
    const [from, to] = String(result?.lines ?? "0-0").split("-").map(Number);
    return [from ?? 0, to ?? 0];
  };

  it("brings every finding's lines, the tail and the errors of the outage log to a 4K WebLLM model unmasked, with all four samples attached", async () => {
    const docs = await ingestSamples();
    for (const { label, text, pin: asked } of await outageQuestions()) {
      const results = expectUnmasked(await askPinned(docs, asked, text), label);
      // The first lines of the range, whole: at least the fewest worth reading.
      const [from, to] = lineSpan(results[0]);
      expect(from, label).toBe(asked.startLine);
      expect(to - from + 1, label).toBeGreaterThanOrEqual(MIN_READ_LINES);
    }
    const tail = expectUnmasked(await askPinned(docs, pin("tail", OUTAGE), "What happened at the end of prod-outage.log?"), "tail");
    expect(lineSpan(tail[0])[1]).toBe((await metaOf(OUTAGE)).lines);
    const errors = expectUnmasked(await askPinned(docs, pin("errors", OUTAGE), "Summarize the errors in prod-outage.log"), "errors");
    expect((errors[0] as { groups?: unknown[] }).groups?.length).toBeGreaterThan(0);
  });

  it("still brings a chat with the log alone every finding's whole read", async () => {
    const log = (await ingestSamples()).find((doc) => doc.meta.id === OUTAGE);
    if (!log) throw new Error("no sample log");
    const store = await sampleStore();
    const tools = createDocumentTools({ store, documentIds: [OUTAGE], budget: BUDGET });
    for (const { label, text, pin: asked } of await outageQuestions()) {
      const [read] = expectUnmasked(await askPinned([log], asked, text), label);
      // As much as one read of the range gives: the whole range, or more of it than the tool's own cut.
      const whole = (await tools.execute(TOOL_NAMES.read, {
        document_id: OUTAGE,
        start_line: asked.startLine,
        end_line: asked.endLine ?? asked.startLine,
      })) as ReadResult;
      const [from, to] = lineSpan(read);
      expect(from, label).toBe(asked.startLine);
      expect(to, label).toBeGreaterThanOrEqual(lineSpan(whole)[1]);
      if (whole.note === undefined) expect(read?.lines, label).toBe(whole.lines);
    }
  });

  it("counts the conversation: a longer one leaves fewer lines, one that leaves too few runs the question without the pin", async () => {
    const docs = await ingestSamples();
    const asked = linesPin(OUTAGE, 363, 378);
    const text = "What happened in lines 363–378 of prod-outage.log?";
    const turn = "The checkout service timed out again while the ledger kept retrying. ".repeat(4);
    const history = (count: number): ChatMessage[] =>
      Array.from({ length: count }, (_, index) => ({ role: index % 2 === 0 ? "user" : "assistant", text: turn }));
    const alone = expectUnmasked(await askPinned(docs, asked, text), "no history");
    const short = expectUnmasked(await askPinned(docs, asked, text, { history: history(2) }), "two messages");
    expect(lineSpan(short[0])[1]).toBeLessThan(lineSpan(alone[0])[1]);
    const long = await askPinned(docs, asked, text, { history: history(6) });
    expect(long.run).toBeNull();
  });

  it("leaves free the room the harness keeps for the answer, also when the reserve is set lower", async () => {
    // In an 8K window the harness keeps 1,024 tokens free for the answer before every request,
    // whatever the reserve. With the reserve at 512 the first step does not reach into them: the room
    // is held to the harness's own limit (6,637), under the window less those 1,024, and the harness
    // would cut the step's results before the model read them.
    const docs = await ingestSamples();
    const caps = { ...WEBLLM_CAPS, contextTokens: 8_192 };
    const asked = linesPin(OUTAGE, 300, 378);
    const text = "What happened in lines 300–378 of prod-outage.log?";
    const turn = "The checkout service timed out again while the ledger kept retrying. ".repeat(4);
    const history = Array.from({ length: 20 }, (_, index): ChatMessage => ({ role: index % 2 === 0 ? "user" : "assistant", text: turn }));
    const messages: ChatMessage[] = [...history, { role: "user", text }];
    const documents = docs.map((doc) => doc.meta);
    const request = { messages, extraTools: [createJsSandboxTool()], wholeReads: false, ...modelRequest(caps) };
    const roomWith = (reservedTokens: number): number =>
      recipeRoom({ documents, budget: resolveBudget({ ...GIVEN_BUDGET, reservedTokens }, { contextTokens: 8_192 }), request, answer: true })
        .tokens;
    expect(roomWith(512)).toBe(roomWith(1_024));
    const lowered = { ...GIVEN_BUDGET, reservedTokens: 512 };
    const asking = await askPinned(docs, asked, text, { caps, history, given: lowered });
    expect(asking.run?.calls.length).toBeGreaterThan(0);
    expect(asking.requests).toBe(1);
    expect(asking.result?.events.some((event) => event.type === "masking_applied")).toBe(false);
    // Every result as the tool gives it: none cut to fit.
    const store = await sampleStore();
    const tools = createDocumentTools({
      store,
      documentIds: documents.map((meta) => meta.id),
      budget: resolveBudget(lowered, { contextTokens: 8_192 }),
    });
    const round = asking.request?.messages.find((message) => message.role === "tools");
    const answers = round?.role === "tools" ? round.answers : [];
    expect(answers).toHaveLength(asking.run?.calls.length ?? -1);
    for (const answer of answers) expect(answer.result).toEqual(await tools.execute(answer.call.name, answer.call.args));
    expect(asking.result?.budgetSnapshots[0]?.totalSentTokens ?? Infinity).toBeLessThanOrEqual(harnessRequest(8_192));
  });

  it("answers on turn 2 when the first step fits only the answer request, where the WebLLM adapter lists no tools, only its note against tool calls", async () => {
    const log = (await ingestSamples()).find((doc) => doc.meta.id === OUTAGE);
    if (!log) throw new Error("no sample log");
    const question = "Summarize the errors in prod-outage.log";
    const webllm = await askPinned([log], pin("errors", OUTAGE), question);
    expect(webllm.run?.maxTurns).toBe(2);
    const answered = expectUnmasked(webllm, "WebLLM");
    expect(JSON.stringify(answered)).toContain("lost quorum");
    // The answer request: the adapter lists no tools in it, only its note against tool calls, and the
    // harness counts that note in place of the list.
    expect(webllm.request?.toolChoice).toBe("none");
    const declared = webllm.request?.tools ?? [];
    expect(declared.map((tool) => tool.name)).toContain(TOOL_NAMES.search);
    const note = WEBLLM_CAPS.toolListText?.(declared, "none") ?? "";
    expect(note).toContain("Do not call any tools");
    for (const tool of declared) expect(note).not.toContain(tool.name);
    const snapshot = webllm.result?.budgetSnapshots[0];
    expect(snapshot?.tokenScale).toBe(1);
    expect(snapshot?.toolListTokens).toBe(estimateTokens(note));
    expect(snapshot?.toolListTokens).toBeGreaterThan(0);
    // The whole first step fits next to that note, and not next to the list of a tools request.
    const room = (answer: boolean): number =>
      recipeRoom({
        documents: [log.meta],
        budget: BUDGET,
        request: { messages: [{ role: "user", text: question }], extraTools: [createJsSandboxTool()], wholeReads: false, ...modelRequest(WEBLLM_CAPS) },
        answer,
      }).tokens;
    expect(webllm.run?.calls).toEqual(recipeFirstCalls(pin("errors", OUTAGE), [log.meta], planDocuments([log.meta], BUDGET)));
    expect(snapshot?.activeToolsTokens ?? Infinity).toBeLessThanOrEqual(room(true));
    expect(snapshot?.activeToolsTokens ?? 0).toBeGreaterThan(room(false));

    // An OpenAI-compatible endpoint gets the declarations with every request: they are counted as its
    // adapter writes them, and the model keeps its tool turn, with less room for the first step.
    const openAi = { caps: ENDPOINT_CAPS };
    const endpoint = await askPinned([log], pin("errors", OUTAGE), question, openAi);
    expect(endpoint.run?.maxTurns).toBe(3);
    expect(endpoint.run?.calls.length).toBeLessThan(webllm.run?.calls.length ?? 0);
    expect(endpoint.result?.budgetSnapshots[0]?.toolListTokens).toBe(
      Math.ceil(toolListTokens(ENDPOINT_CAPS, endpoint.request) * ENDPOINT_CAPS.tokenScale),
    );
    expect(endpoint.result?.budgetSnapshots[0]?.totalSentTokens ?? Infinity).toBeLessThanOrEqual(harnessRequest(4_096));
    // A lines pin with all four samples does not fit next to them at all: no pin.
    const docs = await ingestSamples();
    expect((await askPinned(docs, linesPin(OUTAGE, 363, 378), "Lines 363–378?", openAi)).run).toBeNull();

    // An 8K window holds the whole first step next to the declarations: three turns, as the recipe says.
    const wide = await askPinned([log], pin("errors", OUTAGE), question, { caps: { ...WEBLLM_CAPS, contextTokens: 8_192 } });
    expect(wide.run?.maxTurns).toBe(3);
    expect(wide.run?.calls).toEqual(recipeFirstCalls(pin("errors", OUTAGE), [log.meta], planDocuments([log.meta], WIDE)));
  });

  it("prices each call at its result, so a first step that fits the room whole is made whole", async () => {
    const log = (await ingestSamples()).find((doc) => doc.meta.id === OUTAGE);
    if (!log) throw new Error("no sample log");
    // The errors of the log alone, asked of a 4K WebLLM model with whole-file reads offered: the search
    // and the three example reads, at their real cost, fit the answer request with room to spare.
    const errors = await askPinned([log], pin("errors", OUTAGE), "Summarize the errors in prod-outage.log", { generates: true });
    expect(errors.run?.calls.map((call) => call.args.start_line ?? call.name)).toEqual([TOOL_NAMES.search, 2, 28, 367]);
    expect(errors.run?.maxTurns).toBe(2);
    const results = expectUnmasked(errors, "errors");
    expect(results.slice(1).map((result) => result.lines)).toEqual(["2-4", "28-30", "367-369"]);
    // The room left for it, and what it took: the harness's own count, within the room.
    const store = await sampleStore();
    const room = recipeRoom({
      documents: [log.meta],
      budget: BUDGET,
      request: {
        messages: [{ role: "user", text: "Summarize the errors in prod-outage.log" }],
        extraTools: [createJsSandboxTool()],
        wholeReads: true,
        ...modelRequest(WEBLLM_CAPS),
      },
      answer: true,
    });
    const took = errors.result?.budgetSnapshots[0]?.activeToolsTokens ?? Infinity;
    expect(took).toBeLessThanOrEqual(room.tokens);
    // Priced by the estimates alone (no lines, no results), the same step does not fit: why the hook
    // gets them beforehand.
    const blind = recipeRun({
      pin: pin("errors", OUTAGE),
      documents: [log.meta],
      budget: BUDGET,
      maxTurns: 8,
      callsPerTurn: 8,
      request: {
        messages: [{ role: "user", text: "Summarize the errors in prod-outage.log" }],
        extraTools: [createJsSandboxTool()],
        wholeReads: true,
        ...modelRequest(WEBLLM_CAPS),
      },
    });
    expect(blind?.calls.length).toBeLessThan(4);
    // Fewer groups are priced from the result with the most groups: at least what the tool's own
    // result with fewer groups takes, and hardly more.
    const tools = createDocumentTools({ store, documentIds: [OUTAGE], budget: BUDGET });
    const [search] = recipeProbeCalls(pin("errors", OUTAGE), [log.meta]);
    if (!search) throw new Error("no search");
    const measured: RecipeResult[] = [{ call: search, result: await tools.execute(search.name, search.args) }];
    const searchIn = (tokens: number) =>
      recipeFirstCalls(pin("errors", OUTAGE), [log.meta], { inline: [], searchable: [{ id: OUTAGE }] }, {
        resultCharacters: BUDGET.toolResultCharacters,
        results: measured,
        room: { tokens, scale: 1 },
      })[0]?.args.max_results ?? 0;
    for (const groups of [1, 4, 8]) {
      const fewer = { ...search, args: { ...search.args, max_results: groups } };
      const real = estimateTokens(JSON.stringify(await tools.execute(fewer.name, fewer.args)));
      const step = estimateTokens(`${fewer.name}${JSON.stringify(fewer.args)}`) + 8 + real + 8;
      expect(searchIn(step - 1), `${groups} groups`).toBeLessThan(groups);
      expect(searchIn(step + 8), `${groups} groups`).toBeGreaterThanOrEqual(groups);
    }
  });

  it("keeps the model's tool turn after the overview of a handbook alone in a 4K WebLLM window", async () => {
    const handbook = (await ingestSamples()).find((doc) => doc.meta.id === HANDBOOK);
    if (!handbook) throw new Error("no sample handbook");
    const asking = await askPinned([handbook], pin("outline", HANDBOOK), "Give me an outline of arch-handbook.md", { generates: true });
    // The overview, priced at its result, fits next to the declarations: three turns, so the model
    // can still read a section after it.
    expect(asking.run?.calls).toEqual([{ name: TOOL_NAMES.overview, args: { document_id: HANDBOOK } }]);
    expect(asking.run?.maxTurns).toBe(3);
    expect(asking.request?.toolChoice).toBe("auto");
    const [overview] = expectUnmasked(asking, "outline");
    expect((overview as { outline?: unknown[] } | undefined)?.outline?.length).toBeGreaterThan(0);
  });

  it("groups the totals of a small inline table on a 4K endpoint, priced at its real result; next to the log, the whole table's", async () => {
    const rows = [
      "region,product,units,amount",
      ...Array.from({ length: 40 }, (_, n) => `${["north", "south", "east", "west"][n % 4]},${["a", "b", "c"][n % 3]},${(n % 9) + 1},${(n * 13.5 + 20).toFixed(2)}`),
    ];
    const { doc: table } = await userFile("user-small-table", "small.csv", rows.join("\n"));
    const log = (await ingestSamples()).find((doc) => doc.meta.id === OUTAGE);
    if (!log) throw new Error("no sample log");
    const asked = pin("totals", table.meta.id);
    // Priced at its real result, the grouped aggregate fits: the sums per region, not only the total.
    // Priced at most (see totalsTokens), its result alone would be more than the harness sends in 4K.
    const cols = table.meta.csvProfile?.columns ?? [];
    expect(totalsTokens(table.meta, sumColumn(cols), groupColumn(cols), { resultCharacters: BUDGET.toolResultCharacters })).toBeGreaterThan(
      harnessRequest(4_096),
    );
    const alone = await askPinned([table], asked, "Totals of small.csv", { caps: OPENAI_CAPS, generates: true });
    expect(placementIn(planDocuments([table.meta], BUDGET), table.meta.id)).toBe("inline");
    expect(alone.run?.calls[0]?.args.group_by).toEqual(["region"]);
    const [totals] = expectUnmasked(alone, "the table alone");
    expect((totals as { groups?: unknown[] } | undefined)?.groups).toHaveLength(4);
    // Next to the log's card and file tools, the room the answer request leaves holds the totals of
    // the whole table, not the groups' (235 tokens with the call, in a room of 223).
    const beside = await askPinned([table, log], asked, "Totals of small.csv", { caps: OPENAI_CAPS, generates: true });
    expect(placementIn(planDocuments([table.meta, log.meta], BUDGET), table.meta.id)).toBe("inline");
    expect(beside.run?.calls).toHaveLength(1);
    expect(beside.run?.calls[0]?.args.group_by).toBeUndefined();
    const [whole] = expectUnmasked(beside, "next to the log");
    expect((whole as { groups?: Array<{ key?: unknown }> } | undefined)?.groups?.map((group) => group.key)).toEqual([{}]);
  });

  it("counts the request beside the first step as the harness does, within its largest request and with a small margin to spare", async () => {
    const samples = await ingestSamples();
    const log = samples.find((doc) => doc.meta.id === OUTAGE);
    const handbook = samples.find((doc) => doc.meta.id === HANDBOOK);
    if (!log || !handbook) throw new Error("no sample log or handbook");
    const note = samples.find((doc) => doc.meta.id === NOTE);
    if (!note) throw new Error("no sample note");
    // Small files of the user's, sent inline next to the note: an empty one, Markdown with trailing
    // spaces and an indented line, and a table (its frame names its document_id).
    const small = [
      await ingestDocument({ id: "user-empty", name: "empty.txt", text: "" }),
      await ingestDocument({ id: "user-notes", name: "notes.md", text: "# Notes  \n\n    an indented line\n- one  \n- two\n" }),
      await ingestDocument({ id: "user-table", name: "table.csv", text: "region,amount\nnorth,12.5\nsouth,7\neast,3.25\n" }),
    ];
    // Whether a file has a table is decided by its content, as the harness decides it (hasTable): a
    // Markdown file may have none, and a text file may have one.
    const tableless = await ingestDocument({ id: "user-plain-md", name: "plain.md", text: "# Plain\n\n- one\n- two\n" });
    const piped = await ingestDocument({ id: "user-piped", name: "prices.txt", text: "Prices\n\n| item | price |\n|---|---|\n| a | 12.5 |\n| b | 7 |\n" });
    expect([hasTable(tableless.meta), hasTable(piped.meta)]).toEqual([false, true]);
    const lines = { asked: linesPin(OUTAGE, 363, 378), text: "What happened in lines 363–378 of prod-outage.log?", generates: false, answer: true };
    // The answer request (two turns): the log alone (a card), all four samples (the note inline, the
    // rest as cards), and the log next to four inline files at a scale the chat taught (1.1). A tools
    // request (three turns), with the adapter's list of the tools in it: the handbook's outline,
    // whole-file reads offered.
    const cases: Array<{
      label: string;
      docs: StoredDocument[];
      asked: RecipePin | undefined;
      text: string;
      generates: boolean;
      answer: boolean;
      scale?: number;
    }> = [
      { label: "the log alone", docs: [log], ...lines },
      { label: "all four samples", docs: samples, ...lines },
      { label: "four inline files beside the log, at a learned scale", docs: [log, note, ...small], ...lines, scale: 1.1 },
      { label: "a Markdown file without a table beside the log", docs: [log, tableless], ...lines },
      { label: "a text file with a pipe table beside the log", docs: [log, piped], ...lines },
      {
        label: "the handbook's outline, a tools request",
        docs: [handbook],
        asked: pin("outline", HANDBOOK),
        text: "Give me an outline of arch-handbook.md",
        generates: true,
        answer: false,
      },
    ];
    for (const { label, docs, asked, text, generates, answer, scale } of cases) {
      const documents = docs;
      const plan = planDocuments(documents, BUDGET);
      if (scale) expect(plan.inline.map((meta) => meta.id), label).toHaveLength(4);
      const request = {
        messages: [{ role: "user" as const, text }],
        extraTools: [createJsSandboxTool()],
        wholeReads: generates,
        ...modelRequest(WEBLLM_CAPS),
        ...(scale ? { tokenScale: scale } : {}),
      };
      const room = recipeRoom({ documents, budget: BUDGET, plan, request, answer });
      // The WebLLM adapter gives no token scale: the harness starts from 1, or from the chat's.
      expect(room.scale, label).toBe(scale ?? 1);
      // Without the inline files' text (the store failing), they are counted by a high estimate.
      const metas = docs.map((doc) => doc.meta);
      const withoutText = recipeRoom({ documents: metas, budget: BUDGET, plan: planDocuments(metas, BUDGET), request, answer });
      if (plan.inline.length > 0) expect(withoutText.tokens, label).toBeLessThan(room.tokens);
      else expect(withoutText.tokens, label).toBe(room.tokens);
      const asking = await askPinned(docs, asked, text, { generates, ...(scale ? { request: { tokenScale: scale } } : {}) });
      expect(asking.run?.maxTurns, label).toBe(answer ? 2 : 3);
      expect(asking.result?.budgetSnapshots[0]?.tokenScale, label).toBe(scale ?? 1);
      expectUnmasked(asking, label);
      const snapshot = asking.result?.budgetSnapshots[0];
      const sent = asking.request;
      if (!snapshot || !sent) throw new Error("no snapshot");
      // What the harness counts besides the first step, and the room: together the largest request
      // the harness sends as it is, less only the margin and what the Studio's high estimates add over
      // the texts they stand for, each counted and rounded as the room counts it
      // (src/state/recipes.ts). The rest of the request, the WebLLM adapter's list of the tools or its
      // note against tool calls too, is counted as the harness counts it: nothing more.
      const beside = snapshot.totalSentTokens - snapshot.activeToolsTokens;
      const scaled = (tokens: number): number => Math.ceil(tokens * snapshot.tokenScale);
      // The harness's default system prompt leads the system text: the room counts it as 64 tokens.
      // Both count the system text's markers.
      const [prompt = ""] = sent.system.split("\n\n");
      const system =
        scaled(estimateTokens(sent.system.slice(prompt.length + 2)) + MESSAGE_MARKERS + DEFAULT_SYSTEM_ESTIMATE) - snapshot.systemTokens;
      // The history: the question in its message, the part in front of it that holds the files (a
      // token for the blank line after it, 3 for the one between the inline files and the cards), the
      // reply's opening, and in the answer request the harness's note before the answer (the request's
      // last message), which the room counts as 48.
      const parts = (plan.inline.length > 0 ? 1 : 0) + (plan.searchable.length > 0 ? 1 : 0);
      const blankLines = Math.max(0, parts - 1);
      const history =
        scaled(MESSAGE_MARKERS + estimateTokens(text) + 1 + 3 * blankLines + REPLY_OPENING + (answer ? ANSWER_NOTE_ESTIMATE : 0)) -
        snapshot.historyTokens;
      // The inline files, given with their text: as the harness counts them.
      const inlineText = plan.inline.map((meta) => plan.cards[meta.id] ?? "").filter(Boolean).join("\n\n");
      expect(inlineText ? scaled(estimateTokens(inlineText)) : 0, label).toBe(snapshot.inlineDocsTokens ?? 0);
      expect(harnessRequest(4_096) - beside - room.tokens, label).toBe(ROOM_MARGIN + system + history);
      // Each about what its estimate adds over what the harness counts, times the token scale: the
      // rest is rounding. `more`: what a blank line between the blocks before the question may add (3
      // counted, 2.4 before rounding).
      const near = (excess: number, over: number, more = 0): void => {
        expect(excess, label).toBeGreaterThanOrEqual(over * snapshot.tokenScale - 2);
        expect(excess, label).toBeLessThanOrEqual((over + more) * snapshot.tokenScale + 2);
      };
      // The default prompt, and the blank line after it (2.4).
      near(system, DEFAULT_SYSTEM_ESTIMATE - estimateTokens(prompt) - 2.4);
      const lastSent = sent.messages.at(-1);
      if (answer) {
        const answerNote = lastSent?.role === "user" ? lastSent.parts.map((part) => part.text).join("") : "";
        expect(answerNote, label).toMatch(/^Stop calling tools\./);
        // The note in its own message, with its markers.
        near(history, ANSWER_NOTE_ESTIMATE - estimateTokens(answerNote) - MESSAGE_MARKERS, 3 * blankLines);
      } else {
        // No note before a tools request, which ends with the first step: with one block before the
        // question, its history is exact.
        expect(lastSent?.role, label).toBe("tools");
        expect(blankLines, label).toBe(0);
        expect(history, label).toBe(0);
      }
      // The first step takes no more than the room.
      expect(snapshot.activeToolsTokens, label).toBeLessThanOrEqual(room.tokens);
    }
  });

  it("counts an inline file read without its text at or above its count as sent, lines indented by 16 spaces too", async () => {
    // The "N| " in front of a line indented by 16, 32, ... spaces adds a token to its run of spaces,
    // which the size estimate must allow for. Next to the log's card, the answer request.
    const log = (await ingestSamples()).find((doc) => doc.meta.id === OUTAGE);
    if (!log) throw new Error("no sample log");
    const texts = {
      braces: Array.from({ length: 150 }, () => `${" ".repeat(16)}}`).join("\n"),
      deep: Array.from({ length: 60 }, (_, n) => `${" ".repeat(32)}value_${n}: ${n * 7}`).join("\n"),
      prose: Array.from({ length: 60 }, (_, n) => `Line ${n} of a plain note about the release.`).join("\n"),
    };
    for (const [label, text] of Object.entries(texts)) {
      const doc = await ingestDocument({ id: `user-${label}`, name: `${label}.txt`, text });
      const request = { messages: [{ role: "user" as const, text: "What does it say?" }], ...modelRequest(WEBLLM_CAPS) };
      const withText = recipeRoom({ documents: [log, doc], budget: BUDGET, request, answer: true });
      expect(placementIn(planDocuments([log, doc], BUDGET), doc.meta.id), label).toBe("inline");
      const without = recipeRoom({ documents: [log.meta, doc.meta], budget: BUDGET, request, answer: true });
      expect(without.tokens, label).toBeLessThanOrEqual(withText.tokens);
    }
  });

  it("prices a first step as the harness counts its tool round: as the adapter writes it, the round's markers once", async () => {
    // Each first step made in an 8K window with all the room it wants, then counted by the harness in
    // the request that holds it (its tool round), with the WebLLM adapter's tags and with an
    // endpoint's JSON (at a scale of 1.05). Sized to a room of that count, the step is made whole (a
    // result's tags are priced a little high: 2 tokens a call at most); a token less, it is cut.
    const samples = await ingestSamples();
    const store = await sampleStore();
    const cases = [
      { label: "errors", ids: [OUTAGE], asked: pin("errors", OUTAGE) },
      { label: "lines, in two reads", ids: [OUTAGE], asked: linesPin(OUTAGE, 330, 378) as RecipePin },
      { label: "tail", ids: [OUTAGE], asked: pin("tail", OUTAGE) },
      { label: "outline", ids: [HANDBOOK], asked: pin("outline", HANDBOOK) },
    ];
    const models: Array<[string, ModelCapabilities & { contextTokens: number }]> = [
      ["WebLLM", WEBLLM_CAPS],
      ["endpoint", ENDPOINT_CAPS],
    ];
    for (const [name, caps] of models) {
      const scale = caps.tokenScale ?? 1;
      for (const { label, ids, asked } of cases) {
        const where = `${name}, ${label}`;
        const documents = samples.filter((doc) => ids.includes(doc.meta.id)).map((doc) => doc.meta);
        const plan = planDocuments(documents, WIDE);
        const limits = {
          resultCharacters: WIDE.toolResultCharacters,
          lineReads: lineReadsFor(WIDE),
          ...(await prepared(asked, documents, store, WIDE)),
        };
        const sized = (tokens: number): ToolCall[] => recipeFirstCalls(asked, documents, plan, { ...limits, room: roomOf(tokens, scale, caps) });
        const calls = sized(1_000_000);
        expect(calls, where).toHaveLength(label.startsWith("lines") ? 2 : label === "errors" ? 4 : 1);
        const scripted = scriptedModel([{ text: "Done." }], { capabilities: { ...caps, contextTokens: 8_192 } });
        const result = await askWithHarness({
          store,
          model: scripted.model,
          documentIds: ids,
          messages: [{ role: "user", text: "Go on." }],
          budget: GIVEN_BUDGET,
          maxTurns: 2,
          plugins: [pinnedCallsPlugin(calls)],
        });
        expect(result.events.some((event) => event.type === "masking_applied"), where).toBe(false);
        expect(sentWhole(result, scripted.requests[0]?.request), where).toBe(true);
        const snapshot = result.budgetSnapshots[0];
        if (!snapshot) throw new Error("no snapshot");
        expect(snapshot.tokenScale, where).toBe(scale);
        const counted = snapshot.activeToolsTokens;
        expect(counted, where).toBeGreaterThan(0);
        expect(sized(counted + 2 * calls.length), where).toEqual(calls);
        expect(sized(counted - 1), where).not.toEqual(calls);
      }
    }
  });

  it("counts the conversation's tool rounds and its messages' parts as the harness does", async () => {
    // An earlier question with a tool round of two calls, and a message in two parts: what they add to
    // the harness's count of a request is what they take from the room, but for a result's tags (2
    // tokens a call at most) and the token scale's rounding. The text alone, exactly at a scale of 1.
    const store = await sampleStore();
    const documents = [await metaOf(OUTAGE)];
    const tools = createDocumentTools({ store, documentIds: [OUTAGE], budget: BUDGET });
    const search: ToolCall = { name: TOOL_NAMES.search, args: { document_id: OUTAGE, query: "quorum" } };
    const read: ToolCall = { name: TOOL_NAMES.read, args: { document_id: OUTAGE, start_line: 367, end_line: 369 } };
    const earlier: ChatMessage[] = [
      { role: "user", parts: [{ text: "What broke the database?" }, { text: "Look at the outage log." }] },
      {
        role: "tools",
        calls: [
          { ...search, result: await tools.execute(search.name, search.args) },
          { ...read, result: await tools.execute(read.name, read.args) },
        ],
      },
      { role: "assistant", text: "The primary lost quorum at 02:18 (prod-outage.log L368)." },
    ];
    const question: ChatMessage = { role: "user", text: "And what came after it?" };
    const models: Array<[string, ModelCapabilities & { contextTokens: number }]> = [
      ["WebLLM", WEBLLM_CAPS],
      ["endpoint", ENDPOINT_CAPS],
    ];
    for (const [name, caps] of models) {
      const sent = async (messages: ChatMessage[]): Promise<number> => {
        const scripted = scriptedModel([{ text: "Done." }], { capabilities: caps });
        const result = await askWithHarness({
          store,
          model: scripted.model,
          documentIds: [OUTAGE],
          messages,
          budget: GIVEN_BUDGET,
          maxTurns: 2,
          plugins: [pinnedCallsPlugin([])],
        });
        expect(result.events.some((event) => event.type === "masking_applied"), name).toBe(false);
        return result.budgetSnapshots[0]?.totalSentTokens ?? Number.NaN;
      };
      const room = (messages: ChatMessage[]): number =>
        recipeRoom({ documents, budget: BUDGET, request: { messages, wholeReads: false, ...modelRequest(caps) }, answer: false }).tokens;
      const rounding = caps.tokenScale === undefined ? 0 : 1;
      const text = earlier.filter((message) => message.role !== "tools");
      const textAdds = (await sent([...text, question])) - (await sent([question]));
      const textCounted = room([question]) - room([...text, question]);
      expect(Math.abs(textCounted - textAdds), name).toBeLessThanOrEqual(rounding);
      const adds = (await sent([...earlier, question])) - (await sent([question]));
      expect(adds, name).toBeGreaterThan(100);
      const counted = room([question]) - room([...earlier, question]);
      expect(counted, name).toBeGreaterThanOrEqual(adds - rounding);
      expect(counted, name).toBeLessThanOrEqual(adds + rounding + (caps.toolResultText ? 2 * 2 : 0));
    }
  });

  it("leaves room for what web access adds, as the harness counts it: its rules, and its tools as the adapter lists them", async () => {
    const store = await sampleStore();
    const documents = [await metaOf(OUTAGE)];
    const text = "What happened in prod-outage.log?";
    const messages: ChatMessage[] = [{ role: "user", text }];
    for (const [name, caps] of [
      ["endpoint", ENDPOINT_CAPS],
      ["WebLLM", WEBLLM_CAPS],
    ] as const) {
      const budget = resolveBudget(GIVEN_BUDGET, { contextTokens: caps.contextTokens });
      // What the harness counts as sent, in a tools request (two turns) or the answer (one). No
      // generateText: the plugin makes no search of its own, so the request shows the rest.
      const sent = async (web: boolean, answer: boolean): Promise<number> => {
        const scripted = scriptedModel([{ text: "Done." }], { capabilities: caps });
        const result = await askWithHarness({
          store,
          model: scripted.model,
          documentIds: [OUTAGE],
          messages,
          budget: GIVEN_BUDGET,
          maxTurns: answer ? 1 : 2,
          plugins: [...(web ? [webPlugin()] : []), pinnedCallsPlugin([])],
        });
        expect(scripted.requests[0]?.request.toolChoice).toBe(answer ? "none" : "auto");
        return result.budgetSnapshots[0]?.totalSentTokens ?? Number.NaN;
      };
      const parts = await pluginParts([webPlugin()], {
        model: scriptedModel([], { capabilities: caps }).model,
        contextTokens: budget.contextTokens,
        userText: text,
      });
      expect(parts.declarations.map((tool) => tool.name)).toEqual(["web_search", "web_fetch"]);
      expect(parts.system.join("\n\n")).toContain("Results marked untrusted");
      const room = (answer: boolean, plugins?: RecipePluginParts): number =>
        recipeRoom({
          documents,
          budget,
          request: { messages, wholeReads: false, ...modelRequest(caps), ...(plugins ? { plugins } : {}) },
          answer,
        }).tokens;
      for (const answer of [false, true]) {
        const where = `${name}, ${answer ? "the answer" : "a tools request"}`;
        const adds = (await sent(true, answer)) - (await sent(false, answer));
        // The rules go with every request, the tools with every request whose tool list holds them.
        expect(adds, where).toBeGreaterThan(name === "WebLLM" && answer ? 40 : 140);
        // Counted as the harness counts it, but for rounding: the room counts the rules in a system
        // text without the default prompt in front (it counts that as a high estimate), so its count
        // of them may round a token apart from the harness's, and the token scale another.
        const counted = room(answer) - room(answer, parts);
        expect(counted, where).toBeGreaterThanOrEqual(adds - 2);
        expect(counted, where).toBeLessThanOrEqual(adds + 2);
      }
    }
  });

  it("keeps every pin of the outage log in a 4K WebLLM chat with web access on, unmasked, the rules counted", async () => {
    const log = (await ingestSamples()).find((doc) => doc.meta.id === OUTAGE);
    if (!log) throw new Error("no sample log");
    const asks = [
      ...(await outageQuestions()).filter(({ label }) => label.endsWith("@368")),
      { label: "errors", text: "Summarize the errors in prod-outage.log", pin: pin("errors", OUTAGE) },
      { label: "tail", text: "What happened at the end of prod-outage.log?", pin: pin("tail", OUTAGE) },
    ];
    expect(asks).toHaveLength(3);
    for (const { label, text, pin: asked } of asks) {
      const asking = await askPinned([log], asked, text, { generates: true, web: true });
      const results = expectUnmasked(asking, label);
      // The web rules are in the request the room was sized for; the model's own web tools stay.
      expect(asking.request?.system, label).toContain("Results marked untrusted");
      expect((asking.request?.tools ?? []).map((tool) => tool.name), label).toContain("web_search");
      expect(results.length, label).toBe(asking.run?.calls.length);
    }
  });
});

describe("files with long lines and large tables", () => {
  /** A pino-style JSON log of 300 lines, each about `width` characters (an error every 25th line). */
  function jsonLog(width: number): string {
    return Array.from({ length: 300 }, (_, n) => {
      const level = n % 25 === 0 ? 50 : 30;
      const base = {
        level,
        time: `2026-11-18T10:${String(Math.floor(n / 5)).padStart(2, "0")}:${String((n % 5) * 12).padStart(2, "0")}.000Z`,
        pid: 4242,
        reqId: `req-${n}`,
        msg: level === 50 ? `upstream timeout calling inventory for order ${n}` : `handled GET /api/orders/${n}`,
      };
      const words = Array.from({ length: width }, (_, k) => `h${(n * 7 + k) % 97}`).join(" ");
      return JSON.stringify({ ...base, headers: words.slice(0, Math.max(0, width - JSON.stringify(base).length - 14)) });
    }).join("\n");
  }

  /** `text` asked with `pin` as the state hook asks it, in a window of `contextTokens` (at 4K, a WebLLM model's: no token scale). */
  async function askLong(
    doc: StoredDocument,
    pinned: RecipePin,
    contextTokens: number,
    given = GIVEN_BUDGET,
    options: { history?: ChatMessage[]; openai?: boolean } = {},
  ) {
    const store = new MemoryDocumentStore();
    await store.put(doc);
    const caps: ModelCapabilities & { contextTokens: number } =
      contextTokens === 4_096 && !options.openai ? WEBLLM_CAPS : { contextTokens, supportsTools: true };
    const budget = resolveBudget(given, { contextTokens });
    const messages: ChatMessage[] = [...(options.history ?? []), { role: "user", text: `About ${doc.meta.name}` }];
    const run = recipeRun({
      pin: pinned,
      documents: [doc.meta],
      budget,
      maxTurns: 8,
      callsPerTurn: 8,
      ...(await prepared(pinned, [doc.meta], store, budget)),
      request: { messages, extraTools: [], ...modelRequest(caps) },
    });
    if (!run) return { run, masked: false, whole: true, results: [] as ReadResult[], used: 0 };
    const scripted = scriptedModel([{ text: "Done." }], { capabilities: caps });
    const result = await askWithHarness({
      store,
      model: scripted.model,
      documentIds: [doc.meta.id],
      messages,
      budget: given,
      maxTurns: run.maxTurns,
      plugins: [run.plugin],
    });
    const round = scripted.requests[0]?.request.messages.find((message) => message.role === "tools");
    return {
      run,
      masked: result.events.some((event) => event.type === "masking_applied"),
      /** Every result as its tool gave it: none halved by the harness's guard (see {@link sentWhole}). */
      whole: sentWhole(result, scripted.requests[0]?.request),
      results: (round?.role === "tools" ? round.answers.map((answer) => answer.result) : []) as ReadResult[],
      /** What the model's first request takes of the window: all the harness counts as sent, the tool list too. */
      used: result.budgetSnapshots[0]?.totalSentTokens ?? Infinity,
    };
  }

  it("still reads the tail and the pinned lines of a log whose lines one result holds only one or two of, in every window", async () => {
    for (const width of [1_200, 1_800]) {
      const doc = await ingestDocument({ id: `long-${width}`, name: `api-${width}.log`, text: jsonLog(width) });
      expect(doc.meta.format).toBe("log");
      for (const contextTokens of [4_096, 8_192, 32_768]) {
        for (const [label, asked, first] of [
          ["tail", pin("tail", doc.meta.id), undefined],
          ["lines", linesPin(doc.meta.id, 100, 110), 100],
        ] as const) {
          const where = `${label} ${width} ${contextTokens}`;
          const { run, masked, whole, results } = await askLong(doc, asked as RecipePin, contextTokens);
          // One result holds fewer than MIN_READ_LINES of these lines: the read holds what it can.
          expect(run, where).not.toBeNull();
          expect(masked, where).toBe(false);
          expect(whole, where).toBe(true);
          expect(results.length, where).toBe(run?.calls.length);
          for (const result of results) expect(result.error, where).toBeUndefined();
          const [from, to] = String(results[0]?.lines ?? "0-0").split("-").map(Number);
          if (first !== undefined) expect(from, where).toBe(first);
          else expect(String(results.at(-1)?.lines ?? "").endsWith("-300"), where).toBe(true);
          expect((to ?? 0) - (from ?? 0) + 1, where).toBeGreaterThanOrEqual(1);
        }
      }
    }
  });

  it("reads to the end of a log that ends in a very long line, also when its lines are longer than a whole result", async () => {
    // Large enough to be a card in every window below (over 5,000 tokens).
    const lines = Array.from({ length: 100 }, (_, n) => `2026-11-18T10:00:${String(n % 60).padStart(2, "0")}Z INFO request ${n} ok`);
    const trace = Array.from({ length: 160 }, (_, n) => `at com.example.Service.method${n}(Service.java:${100 + n})`).join(" ");
    lines.push(`2026-11-18T10:01:00Z ERROR unhandled exception ${trace}`);
    const doc = await ingestDocument({ id: "long-last", name: "service.log", text: lines.join("\n") });
    const last = doc.meta.lines;
    const longest = Math.max(...(await (async () => {
      const store = new MemoryDocumentStore();
      await store.put(doc);
      return (await store.readLines(doc.meta.id, last - 3, last)).map((line) => line.length);
    })()));
    // Results of 1,000 characters: the file's last lines are each longer than a whole result.
    const small = { ...GIVEN_BUDGET, toolResultCharacters: 1_000 };
    expect(longest).toBeGreaterThan(small.toolResultCharacters);
    for (const given of [GIVEN_BUDGET, small]) {
      for (const contextTokens of [4_096, 8_192, 32_768]) {
        const where = `${given.toolResultCharacters} ${contextTokens}`;
        const { run, masked, whole, results } = await askLong(doc, pin("tail", doc.meta.id), contextTokens, given);
        expect(run, where).not.toBeNull();
        expect(masked, where).toBe(false);
        expect(whole, where).toBe(true);
        expect(results[0]?.error, where).toBeUndefined();
        expect(String(results[0]?.lines ?? "").endsWith(`-${last}`), where).toBe(true);
      }
    }
  });

  it("prices a cut read at what the tool keeps: digit-dense lines longer than a result are never masked and leave the answer its share", async () => {
    // A log of plain words that ends in a metrics dump: lines far denser than the file's mean, each
    // longer than a result of 1,500 characters.
    const dump = (n: number): string => {
      let line = `2026-11-18T10:59:${String(n % 60).padStart(2, "0")}Z ERROR samples=`;
      for (let k = 0; line.length < 1_800; k++) line += `${((n * 2_654_435_761 + k * 40_503) >>> 0) % 1_000_000_000},`;
      return line.slice(0, 1_800);
    };
    const text = [
      ...Array.from({ length: 3_000 }, () => "2026-11-18 INFO request handled successfully for customer account settings page"),
      ...Array.from({ length: 20 }, (_, n) => dump(n)),
    ].join("\n");
    const doc = await ingestDocument({ id: "dense-tail", name: "metrics.log", text });
    expect(doc.meta.lines).toBe(3_020);
    const small = { ...GIVEN_BUDGET, toolResultCharacters: 1_500 };
    let made = 0;
    for (const openai of [false, true]) {
      for (let words = 0; words <= 1_600; words += 100) {
        const history: ChatMessage[] = words > 0 ? [{ role: "user", text: "Earlier" }, { role: "assistant", text: "word ".repeat(words) }] : [];
        for (const asked of [linesPin(doc.meta.id, 3_011, 3_020) as RecipePin, pin("tail", doc.meta.id)]) {
          const where = `${openai ? "openai" : "webllm"} ${words} ${asked.recipeId}`;
          const { run, masked, whole, used } = await askLong(doc, asked, 4_096, small, { history, openai });
          if (!run) continue;
          made++;
          // Never masked, and never halved by the harness's guard to fit (which it does without an event).
          expect(masked, where).toBe(false);
          expect(whole, where).toBe(true);
          expect(used, where).toBeLessThanOrEqual(harnessRequest(4_096));
        }
      }
    }
    expect(made).toBeGreaterThan(10);
  });

  it("prices unknown text at no less than the estimator's densest text", () => {
    // Patterns at the estimator's weights (a word's first letter, a case change, a digit), JSON
    // escapes, other scripts, and random text: none costs more per character than the price.
    const patterns = ["aA1", "A2b", "a1", "1a", "aB", "→a", "中a", "😀a", "a\\u0001", "\"\\", "x1y2", "aA1-", "ö1A"];
    let densest = 0;
    for (const pattern of patterns) {
      const json = JSON.stringify({ content: pattern.repeat(1_000) });
      densest = Math.max(densest, estimateTokens(json) / json.length);
    }
    let seed = 7;
    const pick = (text: string): string => text[(seed = (seed * 48_271) % 2_147_483_647) % text.length]!;
    for (let n = 0; n < 200; n++) {
      const text = Array.from({ length: 2_000 }, () => pick("aAbB12-\" _./\\é中")).join("");
      const json = JSON.stringify({ content: text });
      densest = Math.max(densest, estimateTokens(json) / json.length);
    }
    expect(densest).toBeGreaterThan(1.1);
    expect(densest).toBeLessThanOrEqual(MOST_TOKENS_PER_CHARACTER);
  });

  it("prices a read as the tool gives it, cut and all: the same JSON, byte for byte", async () => {
    const escaped = (n: number): string =>
      JSON.stringify({ log: JSON.stringify({ level: "info", msg: `request ${n}`, headers: Object.fromEntries(Array.from({ length: 40 }, (_, k) => [`x-h${k}`, `"v${k}\\${n}"`])) }), stream: "stdout" });
    const files: Array<[string, string]> = [
      ["short", Array.from({ length: 400 }, (_, n) => `2026-11-18 INFO request ${n} handled`).join("\n")],
      ["long", Array.from({ length: 120 }, (_, n) => `line ${n} ${"payload ".repeat(150 + (n % 50))}`).join("\n")],
      ["escaped", Array.from({ length: 80 }, (_, n) => escaped(n)).join("\n")],
      ["windows", Array.from({ length: 80 }, (_, n) => `C:\\Users\\svc\\AppData\\Local\\Temp\\job-${n}\\`.repeat(40)).join("\n")],
      ["emoji", Array.from({ length: 60 }, (_, n) => `${"😀".repeat(n * 13)} end ${n}`).join("\n")],
    ];
    let compared = 0;
    for (const [name, text] of files) {
      const { doc, store } = await userFile(`fid-${name}`, `${name}-${"x".repeat(60)}.log`, text);
      for (const limit of [600, 1_500, 3_200]) {
        const budget = resolveBudget({ ...GIVEN_BUDGET, toolResultCharacters: limit }, { contextTokens: 8_192 });
        const tools = createDocumentTools({ store, documentIds: [doc.meta.id], budget });
        for (const [from, to] of [[1, 1], [1, 3], [5, 40], [doc.meta.lines - 9, doc.meta.lines]] as const) {
          const texts = await store.readLines(doc.meta.id, from, to);
          const real = JSON.stringify(await tools.execute(TOOL_NAMES.read, { document_id: doc.meta.id, start_line: from, end_line: to }));
          expect(toolReadJson(doc.meta, from, texts, limit), `${name} ${limit} ${from}-${to}`).toBe(real);
          compared++;
        }
      }
    }
    expect(compared).toBe(files.length * 3 * 4);
  });

  it("without the lines (the store failed), prices a read as a whole result: never masked, the answer keeps its share", async () => {
    const dump = (n: number): string => {
      let line = `2026-11-18T10:59:${String(n % 60).padStart(2, "0")}Z ERROR samples=`;
      for (let k = 0; line.length < 1_800; k++) line += `${((n * 2_654_435_761 + k * 40_503) >>> 0) % 1_000_000_000},`;
      return line.slice(0, 1_800);
    };
    const text = [
      ...Array.from({ length: 3_000 }, () => "2026-11-18 INFO request handled successfully for customer account settings page"),
      ...Array.from({ length: 20 }, (_, n) => dump(n)),
    ].join("\n");
    const dense = await ingestDocument({ id: "dense-blind", name: "metrics.log", text });
    // Lines as dense as text gets for the estimator ("aA1" over and over, about 1.13 tokens a
    // character). The lines pin reads them, where the read's price, a whole result at
    // MOST_TOKENS_PER_CHARACTER, has the least to spare; the tail pin, cut to fewer lines, reads the
    // words before them. (The price itself is checked against the estimator's densest text above.)
    const densest = await ingestDocument({
      id: "densest-blind",
      name: "codes.log",
      text: [
        ...Array.from({ length: 3_000 }, () => "2026-11-18 INFO request handled successfully for customer account settings page"),
        ...Array.from({ length: 20 }, () => "aA1".repeat(600)),
      ].join("\n"),
    });
    const store = new MemoryDocumentStore();
    await store.put(dense);
    await store.put(densest);
    const made = new Map<string, number>();
    const cases = [dense, densest].flatMap((doc) => [4_096, 8_192].map((contextTokens) => [doc, contextTokens] as const));
    for (const [doc, contextTokens] of cases) {
      const budget = resolveBudget(GIVEN_BUDGET, { contextTokens });
      for (let words = 0; words <= 2_400; words += 200) {
        const history: ChatMessage[] = words > 0 ? [{ role: "user", text: "Earlier" }, { role: "assistant", text: "word ".repeat(words) }] : [];
        for (const asked of [linesPin(doc.meta.id, 3_011, 3_020) as RecipePin, pin("tail", doc.meta.id)]) {
          const where = `${doc.meta.name} ${contextTokens} ${words} ${asked.recipeId}`;
          const messages: ChatMessage[] = [...history, { role: "user", text: "What happened?" }];
          const run = recipeRun({
            pin: asked,
            documents: [doc.meta],
            budget,
            maxTurns: 8,
            callsPerTurn: 8,
            lines: [],
            results: [],
            request: { messages, extraTools: [] },
          });
          if (!run) continue;
          made.set(`${doc.meta.id} ${contextTokens}`, (made.get(`${doc.meta.id} ${contextTokens}`) ?? 0) + 1);
          const scripted = scriptedModel([{ text: "Done." }], { capabilities: { contextTokens, supportsTools: true } });
          const result = await askWithHarness({
            store,
            model: scripted.model,
            documentIds: [doc.meta.id],
            messages,
            budget: GIVEN_BUDGET,
            maxTurns: run.maxTurns,
            plugins: [run.plugin],
          });
          // Never masked, and never halved by the harness's guard to fit (which it does without an event).
          expect(result.events.some((event) => event.type === "masking_applied"), where).toBe(false);
          expect(sentWhole(result, scripted.requests[0]?.request), where).toBe(true);
          // All the harness counts as sent, the declarations too, within its largest request.
          expect(result.budgetSnapshots[0]?.totalSentTokens ?? Infinity, where).toBeLessThanOrEqual(harnessRequest(contextTokens));
        }
      }
    }
    // In 8K the read is made, priced as a whole result. In 4K a whole result of these dense lines never
    // fits the room: no step is made, and the question runs as a plain one.
    for (const doc of [dense, densest]) {
      expect(made.get(`${doc.meta.id} 8192`) ?? 0, doc.meta.name).toBeGreaterThan(0);
      expect(made.get(`${doc.meta.id} 4096`) ?? 0, doc.meta.name).toBe(0);
    }
  });

  it("refuses a lines pin when the room, not the result, holds fewer than MIN_READ_LINES", async () => {
    const log = (await ingestSamples()).find((doc) => doc.meta.id === OUTAGE);
    if (!log) throw new Error("no sample log");
    const store = await sampleStore();
    const pinned = linesPin(OUTAGE, 300, 330) as RecipePin;
    const documents = [log.meta];
    const given = await prepared(pinned, documents, store);
    // Longer and longer conversations leave less and less room: the read shrinks, then is not made.
    const sizes: number[] = [];
    for (let words = 0; words <= 4_000; words += 50) {
      const run = recipeRun({
        pin: pinned,
        documents,
        budget: BUDGET,
        maxTurns: 8,
        callsPerTurn: 8,
        ...given,
        request: { messages: [{ role: "user", text: "word ".repeat(words) }], extraTools: [], ...modelRequest(WEBLLM_CAPS) },
      });
      const read = run?.calls[0];
      sizes.push(read ? Number(read.args.end_line) - Number(read.args.start_line) + 1 : 0);
    }
    // These lines are short: one result holds many, so the room is what cuts the read.
    expect(sizes[0]).toBeGreaterThan(MIN_READ_LINES);
    expect(sizes.at(-1)).toBe(0);
    for (const size of sizes) expect(size === 0 || size >= MIN_READ_LINES).toBe(true);
  });

  it("prices totals it did not run at no less than the tool's result, for sparse, dense, long-keyed and late-grouped tables", async () => {
    const pad = (text: string, width: number): string => text.padEnd(width, " ");
    const tables: Array<[string, string]> = [
      // A fixed-width export: cells padded with spaces, few tokens per character in the file.
      ["padded", ["region,category,amount", ...Array.from({ length: 1_000 }, (_, n) => [pad(["north", "south", "east", "west"][n % 4]!, 60), pad(`Category ${n % 20}`, 80), pad(((n * 37.5) % 9_000).toFixed(2), 40)].join(","))].join("\n")],
      // Sorted by category: the first 5,000 rows (all the profile reads) hold 10 of its 24 values.
      ["late groups", ["category,amount", ...Array.from({ length: 5_600 }, (_, n) => `${n < 5_000 ? `cat-${n % 10}` : `cat-${10 + (Math.floor(n / 40) % 14)}`},${((n * 13.3) % 900).toFixed(2)}`)].join("\n")],
      // Long group values: the profile's samples are cut at 40 characters.
      ["long keys", ["agent,amount", ...Array.from({ length: 400 }, (_, n) => `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${120 + (n % 6)}.0.0.0 Safari/537.36,${n % 97}.5`)].join("\n")],
      // Short first values (all the profile's samples show), then long ones in the rest of the table.
      ["late long values", ["status,amount", ...Array.from({ length: 120 }, (_, n) => `${n < 30 ? ["ok", "retry", "fail"][n % 3] : n % 2 ? "A".repeat(1_300) : `b${"9".repeat(1_299)}`},${n % 7}`)].join("\n")],
      // An emoji across the profile's 40-character cut: the sample is 39 characters, not 40.
      ["emoji at 40", ["tag,amount", ...Array.from({ length: 100 }, (_, n) => `${"t".repeat(39)}😀${String(n % 5).repeat(900)},${n % 9}`)].join("\n")],
      // Keys over 500 characters: the tool shows a cell whole.
      ["over 500", ["blob,amount", ...Array.from({ length: 100 }, (_, n) => `${String.fromCharCode(97 + (n % 4)).repeat(1_200)},${n}`)].join("\n")],
      // Prose cells: long text, few tokens per character.
      ["prose", ["team,note,hours", ...Array.from({ length: 600 }, (_, n) => `${["core", "web", "ops"][n % 3]},"${"the ticket was reviewed and closed after the customer confirmed the fix worked as expected ".repeat(3)}",${(n % 9) + 0.25}`)].join("\n")],
    ];
    const docs = [...(await ingestSamples()).filter((doc) => doc.meta.id === SALES)];
    for (const [name, text] of tables) docs.push(await ingestDocument({ id: `t-${name}`, name: `${name}.csv`, text }));
    for (const doc of docs) {
      const store = new MemoryDocumentStore();
      await store.put(doc);
      const columns = doc.meta.csvProfile?.columns ?? [];
      for (const resultCharacters of [800, 1_500, 3_200]) {
        const budget = resolveBudget({ ...GIVEN_BUDGET, toolResultCharacters: resultCharacters }, { contextTokens: 8_192 });
        const tools = createDocumentTools({ store, documentIds: [doc.meta.id], budget });
        for (const call of recipeProbeCalls(pin("totals", doc.meta.id), [{ ...doc.meta, characters: 1 }])) {
          const result = await tools.execute(call.name, call.args);
          expect(result.error, doc.meta.name).toBeUndefined();
          const real = estimateTokens(JSON.stringify(result));
          const group = call.args.group_by ? groupColumn(columns) : undefined;
          const estimate = totalsTokens(doc.meta, sumColumn(columns), group, { resultCharacters });
          expect(estimate, `${doc.meta.name} ${resultCharacters} ${group ? "grouped" : "total"}`).toBeGreaterThanOrEqual(real);
        }
      }
    }
  }, 30_000);

  it("runs the totals of a large table without running them first: priced from the column profile", async () => {
    const sales = await metaOf(SALES);
    const large: DocumentMeta = { ...sales, characters: TOTALS_PROBE_CHARACTERS + 1 };
    expect(recipeProbeCalls(pin("totals", SALES), [large])).toEqual([]);
    const run = recipeRun({
      pin: pin("totals", SALES),
      documents: [large],
      budget: WIDE,
      maxTurns: 8,
      callsPerTurn: 8,
      lines: [],
      results: [],
      request: { messages: [{ role: "user", text: "Totals" }], extraTools: [] },
    });
    expect(run?.calls).toHaveLength(1);
    expect(run?.calls[0]?.name).toBe(TOOL_NAMES.aggregate);
  });
});

describe("withoutFirstSearch (web access on a pinned question)", () => {
  /** Web access with a fixture search, and a model whose generateText asks for a search. */
  async function webQuestion(wrapped: boolean) {
    const searches: string[] = [];
    const plugin = web({
      searchProvider: {
        async search(query) {
          searches.push(query);
          return [{ title: "Quorum loss explained", url: "https://example.com/quorum", snippet: "x ".repeat(90) }];
        },
      },
      fetchImpl: (async () => new Response("")) as typeof fetch,
      maxResultCharacters: 3_200,
    });
    const asked: string[] = [];
    const scripted = scriptedModel([{ text: "Done." }, { text: "Done." }], {
      capabilities: MODEL_CAPS,
      generateText: (request) => {
        asked.push(request.prompt);
        return "SEARCH: database quorum loss";
      },
    });
    const store = await sampleStore();
    const calls = [{ name: TOOL_NAMES.read, args: { document_id: OUTAGE, start_line: 367, end_line: 369 } }];
    const result = await askWithHarness({
      store,
      model: scripted.model,
      documentIds: [OUTAGE],
      messages: [{ role: "user", text: "What happened in lines 367-369 of prod-outage.log?" }],
      budget: GIVEN_BUDGET,
      maxTurns: 2,
      plugins: [wrapped ? withoutFirstSearch(plugin) : plugin, pinnedCallsPlugin(calls)],
    });
    return { result, searches, asked, request: scripted.requests[0]?.request };
  }

  it("leaves turn 1 to the pinned calls: no search of its own, and no model call to decide on one", async () => {
    const plain = await webQuestion(false);
    // Unwrapped, the plugin asks the model and searches next to the pinned read, in the same round.
    expect(plain.asked).toHaveLength(1);
    expect(plain.searches).toEqual(["database quorum loss"]);
    expect(plain.result.steps.map((step) => step.name)).toEqual(["web_search", TOOL_NAMES.read]);

    const wrapped = await webQuestion(true);
    expect(wrapped.asked).toEqual([]);
    expect(wrapped.searches).toEqual([]);
    expect(wrapped.result.steps.map((step) => [step.turn, step.name])).toEqual([[1, TOOL_NAMES.read]]);
    // Its rules and its tools stay, for a tool turn of the model's own.
    expect(wrapped.request?.system).toContain("Results marked untrusted");
    expect((wrapped.request?.tools ?? []).map((tool) => tool.name)).toEqual(expect.arrayContaining(["web_search", "web_fetch"]));
  });

  it("shows the plugin the adapter's own capabilities; pluginParts starts it so, with no model call and no search", async () => {
    let seen: ModelCapabilities | undefined;
    const spy: Plugin = {
      name: "spy",
      start(question) {
        seen = question.model.capabilities;
        return {};
      },
    };
    const asked: string[] = [];
    const { model } = scriptedModel([], {
      capabilities: WEBLLM_CAPS,
      generateText: (request) => {
        asked.push(request.prompt);
        return "SEARCH: database quorum loss";
      },
    });
    const question = { model, contextTokens: 4_096, userText: "What happened in prod-outage.log?" };
    await withoutFirstSearch(spy).start({ ...question, emit: () => undefined, addUsage: () => undefined });
    // The same object: the tool list the harness counts is the adapter's.
    expect(seen).toBe(model.capabilities);

    const searches: string[] = [];
    const plugin = web({
      searchProvider: {
        async search(query) {
          searches.push(query);
          return [];
        },
      },
      fetchImpl: (async () => new Response("")) as typeof fetch,
      maxResultCharacters: 3_200,
    });
    const parts = await pluginParts([plugin, spy], question);
    expect(asked).toEqual([]);
    expect(searches).toEqual([]);
    expect(parts.declarations.map((tool) => tool.name)).toEqual(["web_search", "web_fetch"]);
    expect(parts.system).toHaveLength(2);
    expect(parts.blocks).toEqual([]);
  });
});

