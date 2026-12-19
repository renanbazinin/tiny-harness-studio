/**
 * The acceptance test's own parts (acceptance/, see its README): the answers it expects, computed
 * from the scenario files through the app's upload reader, and its graders on answers models gave in
 * the live runs. The in-page runner needs the app and a model, so it is not run here; a check below
 * keeps it out of production builds.
 */
import { askWithHarness, FORM_SYSTEM, MemoryDocumentStore, type SkillRun } from "keyhole-harness";
import { aggregateTable, ingestDocument } from "keyhole-harness/files";
import { scriptedModel } from "keyhole-harness/testing";
import { beforeAll, describe, expect, it } from "vitest";
import { isFormRequest, requestTexts } from "../acceptance/capture";
import { aggregate, csvTable, expectedAnswers, loadFiles, type Expected, type FileKey, type LoadedFile } from "../acceptance/expected";
import { finishOf, gradeRun, replyFailures, toolViewOf, type Graded, type RunView, type ToolView } from "../acceptance/graders";
import { SCENARIOS } from "../acceptance/scenarios";
import {
  cardFileName,
  cardPaths,
  modelSlug,
  runWindow,
  skillScore,
  totalsOf,
  type ScenarioScore,
  type SkillScore,
} from "../acceptance/scoreCard";
import { sharedPromptRun, statedNumbers, statesNumber, wrongCalculations } from "../acceptance/text";

/** Node's fs, without Node's types in the project (as test/safe-areas.test.ts does). */
type Fs = {
  readFileSync(path: URL): Uint8Array;
  readFileSync(path: URL, encoding: "utf8"): string;
  readdirSync(path: URL, options: { encoding: "utf8"; recursive: true }): string[];
};
const { readFileSync, readdirSync } = (globalThis as unknown as { process: { getBuiltinModule(id: "node:fs"): Fs } }).process.getBuiltinModule("node:fs");

const FIXTURES = new URL("./fixtures/spreadsheets/", import.meta.url);
const SRC = new URL("../src/", import.meta.url);

/** A system prompt as a thinking model got it in the live runs (the sentence Qwen copied included). */
const THINK_SENTENCE =
  "Briefly think step by step (1-4 short sentences) before closing </think>, then write a direct, helpful final answer.";
const SYSTEM = `You are a helpful, concise AI assistant. Reply in the same language as the user. ${THINK_SENTENCE}`;

let files: Record<FileKey, LoadedFile>;
let expected: Expected;

beforeAll(async () => {
  files = await loadFiles(async (name) => new Uint8Array(readFileSync(new URL(name, FIXTURES))));
  const texts = Object.fromEntries(Object.entries(files).map(([key, file]) => [key, file.text])) as Record<FileKey, string>;
  expected = expectedAnswers(texts);
}, 30_000);

/** What a run of scenario `id` looks like when the model answered `answer` (finish "stop", the request captured). */
function runOf(id: string, answer: string, more: Partial<RunView> = {}): RunView {
  const scenario = SCENARIOS.find((s) => s.id === id);
  if (!scenario) throw new Error(`No scenario ${id}`);
  const attached = (scenario.files ?? []).map((key) => files[key]);
  const questions = scenario.turns ?? ["Summarize the errors"];
  return {
    questions,
    replies: questions.map((_, i) => ({ text: i === questions.length - 1 ? answer : "OK", finish: "stop" })),
    files: attached.map((f) => f.name),
    fileTexts: attached.map((f) => f.text),
    cards: [],
    inline: [],
    tools: [],
    sent: [SYSTEM, ...questions],
    ...more,
  };
}

function grade(id: string, answer: string, more: Partial<RunView> = {}): Graded {
  const scenario = SCENARIOS.find((s) => s.id === id);
  if (!scenario) throw new Error(`No scenario ${id}`);
  return gradeRun(runOf(id, answer, more), (text, run) => scenario.check(text, run, expected));
}

const failures = (graded: Graded): string[] => graded.notes.filter((note) => note.startsWith("fail:"));

describe("acceptance scenarios", () => {
  it("are the 15 non-web chats of the old runner, each typed or clicked", () => {
    expect(SCENARIOS.map((s) => s.id)).toEqual([
      "capital",
      "pens",
      "bullets",
      "memory",
      "hebrew",
      "note-inline",
      "log-fatal",
      "log-chip-errors",
      "csv-sum",
      "csv-count",
      "csv-chip-totals",
      "handbook",
      "xls-tax",
      "xlsx-statement-he",
      "xlsx-cards",
    ]);
    for (const scenario of SCENARIOS) {
      expect(Boolean(scenario.chip) !== Boolean(scenario.turns?.length), scenario.id).toBe(true);
      expect(scenario.about, scenario.id).not.toBe("");
    }
  });
});

describe("expected answers, computed from the files", () => {
  it("reads every file through the app's upload reader", () => {
    expect(files.tax.text.split("\n")[0]).toBe('אסמכתא,מס\' בורסה,תאריך ביצוע,"שם נ""ע"');
    expect(files.cards.text.split("\n")[0]).toBe("Section,Date,Merchant,Amount");
    expect(files.statement.text).toContain("| תאריך | תיאור | חובה | זכות | יתרה |");
  });

  it("finds the numbers of the earlier live runs", () => {
    expect(expected.europeRevenue).toBe(909_530);
    expect(expected.harnessProOrders).toBe(306);
    expect(expected.card9012Total).toBe(1273.9);
    expect(expected.statementDebit).toBe(5630.5);
    expect(expected.umbrellaTrades).toBe(3);
    expect(expected.p99Write).toEqual({ value: 420, unit: "ms" });
    expect(expected.note).toEqual({ day: "Saturday", start: "03:00", end: "03:20", zone: "UTC" });
  });

  it("agrees with the harness's own aggregation engine", async () => {
    const sales = await ingestDocument({ name: "sales.csv", text: files.sales.text });
    const byRegion = await aggregateTable(sales, { metrics: ["count", "sum:revenue"], groupBy: ["region"] });
    const ours = aggregate(expected.sales, { metrics: ["count", "sum:revenue"], group_by: ["region"] }) ?? [];
    expect(ours.map((g) => [g.keys[0], g.values.count, g.values["sum:revenue"]]).sort()).toEqual(
      byRegion.groups.map((g) => [g.key.region, g.values.count, g.values["sum:revenue"]]).sort(),
    );
    expect(ours.find((g) => g.keys[0] === "Europe")?.values["sum:revenue"]).toBe(expected.europeRevenue);
    const cards = await ingestDocument({ name: "cards.xlsx.csv", text: files.cards.text, format: "csv" });
    const card = await aggregateTable(cards, {
      metrics: ["sum:Amount"],
      filters: [{ column: "Section", op: "=", value: "Card ending 9012" }],
    });
    expect(card.groups[0]?.values["sum:Amount"]).toBe(expected.card9012Total);
    expect(aggregate(csvTable(files.sales.text), { metrics: ["count"], filters: [{ column: "region", op: "=", value: "x" }] })).toBeUndefined();
  });

  it("reads the log's failure and its error kinds from the log text", () => {
    const { log } = expected;
    expect(log.fatalLine).toBe(368);
    expect(log.node).toBe("pg-prod-eu-01");
    expect(log.cause).toBe("NVMe controller firmware stall on /dev/nvme0n1 caused fsync stall");
    // "stall" is on other lines too, and "caused" links the cause's parts without naming any.
    expect(log.causeWords).toEqual(["NVMe", "controller", "firmware", "/dev/nvme0n1", "fsync"]);
    expect(log.kinds.map((k) => [k.names[0], k.count])).toEqual([
      ["redis", 24],
      ["upstream", 20],
      ["retry", 16],
      ["heartbeat", 1],
      ["primary", 1],
    ]);
    expect(log.kinds[1]?.byService.map((s) => s.count)).toEqual([6, 4, 4, 3, 3]);
    expect(log.kinds.reduce((sum, k) => sum + k.count, 0)).toBe(62);
  });
});

describe("the gates every reply passes first", () => {
  it("fail a reply cut at the token limit, or with any error code", () => {
    const cut = grade("capital", "The capital of Australia is Canberra, a city", {
      replies: [{ text: "The capital of Australia is Canberra, a city", finish: "length" }],
    });
    expect(cut.pass).toBe(false);
    expect(failures(cut)).toEqual(['fail: cut at the token limit (finish "length")']);
    const failed = grade("capital", "Canberra.", { replies: [{ text: "Canberra.", finish: "error", errorCode: "no-answer" }] });
    expect(failures(failed)).toEqual(['fail: error code "no-answer"', 'fail: finish "error" is not a normal finish']);
    expect(grade("capital", "The capital of Australia is Canberra.").pass).toBe(true);
  });

  it("fail a reply that copies the prompt (the live Qwen reply started with the think sentence's end)", () => {
    const copied = grade("capital", ", then write a direct, helpful final answer. The capital of Australia is Canberra.");
    expect(copied.pass).toBe(false);
    expect(failures(copied)).toEqual(['fail: copies prompt text: "then write a direct helpful final answer"']);
    // Not captured: the check cannot run, so the reply cannot pass.
    const unchecked = grade("capital", "The capital of Australia is Canberra.", { sent: undefined });
    expect(failures(unchecked)).toEqual(["fail: could not check for copied prompt text: no request text was captured"]);
  });

  it("fail leaked reasoning, control markup and a citation of a file that is not attached", () => {
    expect(failures(grade("capital", "Okay, the user wants the capital of Australia. It is Canberra."))).toEqual([
      "fail: reads like leaked reasoning",
    ]);
    expect(grade("pens", "Okay, first the packs: 12 ÷ 3 = 4, and 4 × $2 = $8.").pass).toBe(true);
    expect(failures(grade("capital", "Canberra.</think> The capital of Australia is Canberra."))).toEqual([
      'fail: holds control markup "</think>"',
    ]);
    expect(failures(grade("capital", '<tool_call>{"name":"search"}</tool_call>'))).toContain('fail: holds control markup "<tool_call>"');
    expect(failures(grade("csv-sum", "Europe's revenue is 909,530 (filename L123)."))).toEqual([
      'fail: cites "filename", which is not an attached file',
    ]);
    expect(failures(grade("csv-sum", "Europe's revenue is 909,530 (`filename`, L123)."))).toEqual([
      'fail: cites "filename", which is not an attached file',
    ]);
    // Spaces inside the brackets (Qwen 3.5 4B wrote this one).
    expect(failures(grade("csv-sum", "Europe's revenue is 909,530 ( filename L1-L1221 )."))).toEqual([
      'fail: cites "filename", which is not an attached file',
    ]);
    expect(grade("csv-sum", "Europe's revenue is 909,530 (sales.csv L2-L1221).").pass).toBe(true);
    // Punctuation and Markdown around a real file's name do not make it another file.
    for (const cited of ["(sales.csv, L2)", "(sales.csv: L2)", "(`sales.csv` L2-L9)", '("sales.csv", L2)', "(**sales.csv** L2)", "( sales.csv L2 )"]) {
      expect(failures(grade("csv-sum", `Europe's revenue is 909,530 ${cited}.`)), cited).toEqual([]);
    }
    // The harness's id for the file (as tool results show it) names the file too; another id does not.
    expect(failures(grade("csv-sum", "Europe's revenue is 909,530 (sales.csv-c3566a6c L2)."))).toEqual([]);
    expect(failures(grade("csv-sum", "Europe's revenue is 909,530 (orders.csv-c3566a6c L2)."))).toEqual([
      'fail: cites "orders.csv-c3566a6c", which is not an attached file',
    ]);
    // A list of lines with no name cites no file.
    for (const cited of ["(L3, L462)", "(L29 L30)", "(L3-L9, L20)"]) {
      expect(failures(grade("csv-sum", `Europe's revenue is 909,530 ${cited}.`)), cited).toEqual([]);
    }
  });

  it("read the finish the harness saw when the provider named none", () => {
    const log = [
      { kind: "turn", finish: "tool_calls" },
      { kind: "document", finish: "stop" },
      { kind: "turn", finish: "complete" },
    ];
    expect(finishOf({ requestLog: log })).toBe("complete");
    expect(finishOf({ finishReason: "length", requestLog: log })).toBe("length");
    expect(finishOf({ requestLog: [{ kind: "turn", finish: "cut" }] })).toBe("cut");
    expect(finishOf({})).toBeUndefined();
    expect(grade("capital", "Canberra.", { replies: [{ text: "Canberra.", finish: "complete" }] }).pass).toBe(true);
    expect(failures(grade("capital", "Canberra", { replies: [{ text: "Canberra", finish: "cut" }] }))).toEqual([
      'fail: finish "cut" is not a normal finish',
    ]);
    expect(failures(grade("capital", "Canberra.", { replies: [{ text: "Canberra." }] }))).toEqual([
      'fail: finish "none" is not a normal finish',
    ]);
  });

  it("fail a wrong written calculation, even next to the right total", () => {
    const wrong = grade("pens", "12 ÷ 3 = 2 packs, so 12 pens cost $8.");
    expect(failures(wrong)).toEqual(['fail: wrong calculation "12 ÷ 3 = 2"']);
    expect(failures(grade("pens", "You need 12 ÷ 3 = 2 packs, so 12 pens cost 2 × $2 = $4."))).toEqual([
      'fail: wrong calculation "12 ÷ 3 = 2"',
      "fail: total in dollars 8 is not stated",
    ]);
    expect(grade("pens", "12 pens are 12 ÷ 3 = 4 packs, and 4 × $2 = $8.").pass).toBe(true);
  });

  it("read a list item's dash as a list marker, not as a minus", () => {
    // Qwen 3.5 4B's reply on 2026-12-16, once failed as "$2", a line break and "- 12 ÷ 3 = 4".
    const listed = "12 pens cost $8.\n\nHere's the breakdown:\n- Each pack contains 3 pens\n- A pack costs $2\n- 12 ÷ 3 = 4 packs\n- 4 × $2 = $8";
    expect(failures(grade("pens", listed))).toEqual([]);
    expect(failures(grade("pens", "12 pens cost $8.\n- A pack costs $2\n- 12 ÷ 3 = 5 packs"))).toEqual([
      'fail: wrong calculation "12 ÷ 3 = 5"',
    ]);
  });

  it("check that a Hebrew question gets a Hebrew reply", () => {
    const english = grade("hebrew", "Paris");
    expect(english.pass).toBe(false);
    expect(failures(english)).toEqual([
      "fail: Hebrew question, but only 0% of the reply's letters are Hebrew",
      "fail: does not name Paris in Hebrew (פריז)",
    ]);
    expect(grade("hebrew", "בירת צרפת היא פריז.").pass).toBe(true);
    expect(failures(grade("xlsx-statement-he", "The total of the debit column is 5,630.50."))).toEqual([
      "fail: Hebrew question, but only 0% of the reply's letters are Hebrew",
    ]);
    expect(grade("xlsx-statement-he", "הסכום הכולל בעמודת חובה הוא 5,630.50 ש\"ח (bank-statement.xlsx L5-L7).").pass).toBe(true);
  });
});

describe("the scenarios' own checks", () => {
  it("csv-sum: the preview's first Europe row (7800) is not the region's revenue", () => {
    const preview = grade("csv-sum", "The total revenue for the Europe region is 7800.");
    expect(failures(preview)).toEqual(["fail: Europe revenue 909530 is not stated"]);
    expect(preview.provenance).toEqual([{ label: "Europe revenue", value: 909_530, inAnswer: false, seenIn: ["nowhere"] }]);
  });

  it("report where each expected number appeared: the tools, the card, or nowhere", () => {
    const tool: ToolView = { name: "aggregate_table", args: {}, pinned: false, result: '{"groups":[{"values":{"sum:revenue":909530}}]}' };
    const graded = grade("csv-sum", "Europe: 909,530.", { tools: [tool], cards: ["revenue (number [180..9100]) e.g. 7800, 2600"] });
    expect(graded.pass).toBe(true);
    expect(graded.provenance).toEqual([{ label: "Europe revenue", value: 909_530, inAnswer: true, seenIn: ["tools"] }]);
    expect(grade("csv-count", "There are 306 HarnessPro orders.").provenance[0]?.seenIn).toEqual(["nowhere"]);
  });

  it("log-fatal: grades the node and the cause; a line number the card prints is no evidence", () => {
    const card = "[FATAL x1 L368] FATAL [db-router] incident=INC-<n> node=pg-prod-eu-<n> …";
    const lineOnly = grade("log-fatal", "The failure is on line 368 (outage.log L368).", { cards: [card] });
    expect(failures(lineOnly)).toEqual([
      "fail: node pg-prod-eu-01 is not named",
      "fail: root cause not named (NVMe controller firmware stall on /dev/nvme0n1 caused fsync stall)",
    ]);
    expect(lineOnly.notes).toContain("gives line 368; the card prints L368, so that alone is no sign of reading");
    expect(failures(grade("log-fatal", "Node pg-prod-eu-01 failed, which caused the outage."))).toEqual([
      "fail: root cause not named (NVMe controller firmware stall on /dev/nvme0n1 caused fsync stall)",
    ]);
    const right = grade("log-fatal", "Node pg-prod-eu-01 failed: an NVMe controller firmware stall caused fsync stalls (outage.log L368).", {
      cards: [card],
    });
    expect(right.pass).toBe(true);
    expect(right.provenance.find((p) => p.label === "FATAL line")?.seenIn).toEqual(["card"]);
  });

  it("log-chip-errors: the whole ranking with the log's counts, not just redis and 24", () => {
    expect(failures(grade("log-chip-errors", "Most errors are Redis read timeouts (24)."))).toEqual([
      'fail: ranking by message: "Upstream timeout connecting to payment-svc at <ip>" is not named',
      'fail: ranking by message: "Retry budget exhausted for order <id> against pg-primary-rw" is not named',
    ]);
    const byMessage = [
      "1. Redis read timeouts waiting for session keys: 24",
      "2. Upstream timeouts connecting to payment-svc: 20",
      "3. Retry budget exhausted for orders against pg-primary-rw: 16",
      "The FATAL line: pg-prod-eu-01 lost quorum after an NVMe firmware stall.",
    ].join("\n");
    expect(grade("log-chip-errors", byMessage).pass).toBe(true);
    const byService = [
      "- Redis read timeout (auth-proxy): x24",
      "- Retry budget exhausted (checkout-svc): x16",
      "- Upstream timeout to payment-svc: inventory-worker 6, auth-proxy 4, ledger-sync 4, checkout-svc 3, api-gateway 3",
    ].join("\n");
    expect(grade("log-chip-errors", byService).pass).toBe(true);
    const unordered = ["- Retry budget exhausted: 16", "- Upstream timeouts: 20", "- Redis read timeouts: 24"].join("\n");
    expect(failures(grade("log-chip-errors", unordered))).toContain(
      "fail: ranking by message: the kinds are not listed most frequent first",
    );
    const wrongCounts = ["- Redis read timeouts: 20", "- Upstream timeouts: 24", "- Retry budget exhausted: 16"].join("\n");
    expect(grade("log-chip-errors", wrongCounts).pass).toBe(false);
    // The cause first, then the ranking: names inside the messages (pg-primary-rw) do not count as a kind.
    const causeFirst = [
      "The primary database (pg-primary-rw, node pg-prod-eu-01) lost quorum after an NVMe firmware stall. Errors:",
      "1. Redis read timeouts: 24",
      "2. Upstream timeouts to payment-svc: 20",
      "3. Retries exhausted for orders: 16",
    ].join("\n");
    expect(grade("log-chip-errors", causeFirst).pass).toBe(true);
    // The chip asks what failed first: the kinds named in passing before the counts are not the ranking.
    const failedFirst = [
      "What failed: checkout retries ran out of budget, Redis session reads timed out, and upstream calls to payment-svc timed out.",
      "How often:",
      "1. Redis read timeouts: 24",
      "2. Upstream timeouts to payment-svc: 20",
      "3. Retry budget exhausted: 16",
    ].join("\n");
    expect(failures(grade("log-chip-errors", failedFirst))).toEqual([]);
    const failedFirstUnordered = [
      "What failed: Redis session reads timed out, upstream calls to payment-svc timed out, and checkout retries ran out of budget.",
      "How often:",
      "1. Retry budget exhausted: 16",
      "2. Upstream timeouts to payment-svc: 20",
      "3. Redis read timeouts: 24",
    ].join("\n");
    expect(failures(grade("log-chip-errors", failedFirstUnordered))).toContain(
      "fail: ranking by message: the kinds are not listed most frequent first",
    );
  });

  it("csv-chip-totals: grades the sums the chip's pinned call computed, by region", () => {
    const call: ToolView = {
      name: "aggregate_table",
      args: { metrics: ["count", "sum:revenue"], group_by: ["region"] },
      pinned: true,
      result: "",
    };
    const groups = aggregate(expected.sales, call.args) ?? [];
    const lines = groups.map((g) => `- ${g.keys[0]}: ${g.values.count} orders, revenue ${g.values["sum:revenue"]?.toLocaleString("en-US")}`);
    const right = grade("csv-chip-totals", lines.join("\n"), { tools: [call] });
    expect(right.pass).toBe(true);
    expect(right.notes).toContain("row counts given too");
    expect(right.provenance.map((p) => p.value).sort()).toEqual(groups.map((g) => g.values["sum:revenue"]).sort());
    // What the old grader asked for (revenue and units over all rows) is not what the chip computes.
    const total = expected.sales.rows.reduce((sum, row) => sum + Number(row[5]), 0);
    const units = expected.sales.rows.reduce((sum, row) => sum + Number(row[4]), 0);
    const old = grade("csv-chip-totals", `Total revenue: ${total}. Total units: ${units}.`, { tools: [call] });
    expect(old.pass).toBe(false);
    expect(failures(old)).toContain("fail: sum:revenue: Europe is not named");
    expect(failures(grade("csv-chip-totals", "Totals by region …", { tools: [] }))).toEqual([
      "fail: the chip made no aggregate_table call",
    ]);
  });

  it("grade the remaining file answers on the computed values", () => {
    expect(grade("csv-count", "There are 306 orders for HarnessPro.").pass).toBe(true);
    expect(grade("handbook", "The p99 target for Tier-0 mutating write APIs is 420ms.").pass).toBe(true);
    expect(failures(grade("handbook", "The p99 target is 180ms."))).toEqual(["fail: p99 target (ms) 420 is not stated"]);
    expect(grade("xls-tax", "There are three trades of UMBRELLA INC.").pass).toBe(true);
    expect(grade("xls-tax", "UMBRELLA INC appears in 2 trades.").pass).toBe(false);
    expect(grade("xlsx-cards", "The card ending 9012 was charged $1,273.90 in total.").pass).toBe(true);
    expect(grade("xlsx-cards", "The card ending 9012 was charged $1,250.").pass).toBe(false);
    expect(grade("note-inline", "The deployment window is Saturday 03:00-03:20 UTC.").pass).toBe(true);
    expect(failures(grade("note-inline", "It is on Saturday."))).toEqual(["fail: start time 03:00 is not given"]);
    expect(grade("memory", "You live in Haifa.").pass).toBe(true);
    expect(grade("bullets", "- Red\n- Green\n- Blue").pass).toBe(true);
    expect(failures(grade("bullets", "The primary colors of light are red, green and blue."))).toEqual([
      "fail: 0 bullets, not 3",
      "fail: no bullet for red, green, blue",
    ]);
  });
});

describe("text helpers", () => {
  it("read the numbers an answer states, not ids, dates, times or list markers", () => {
    const text = "1. Node pg-prod-eu-01 (L368) on 2025-03-12 at 03:00 logged x24 errors; total ₪1,273.90 and ב-5,630.5";
    expect(statedNumbers(text).map((n) => n.value)).toEqual([24, 1273.9, 5630.5]);
    expect(statesNumber("There are three trades.", 3)).toBe(true);
    expect(statesNumber("909\u202f530", 909_530)).toBe(true);
  });

  it("check written calculations, allowing results rounded as written", () => {
    expect(wrongCalculations("4 × $2 = $8, 1,220 / 4 = 305 and 10 / 3 = 3.33")).toEqual([]);
    expect(wrongCalculations("12 ÷ 3 = 2 packs; 2 + 2 × 3 = 12")).toEqual(["12 ÷ 3 = 2", "2 + 2 × 3 = 12"]);
    expect(wrongCalculations("A pack costs $2\n- 12 ÷ 3 = 4 packs")).toEqual([]);
  });

  it("find a run of prompt words, but not words the question or the files hold", () => {
    expect(sharedPromptRun("Reply in the same language as the user please", [SYSTEM], [])).toBe(
      "reply in the same language as the user",
    );
    expect(sharedPromptRun("Reply in the same language as the user please", [SYSTEM], ["reply in the same language as the user"])).toBe(
      undefined,
    );
  });
});

describe("score cards", () => {
  it("are saved under a safe folder per model and a Windows-safe time", () => {
    expect(modelSlug("Qwen3.5-2B-q4f16_1-MLC")).toBe("qwen3.5-2b-q4f16_1-mlc");
    expect(modelSlug("../../etc/passwd")).toBe("etc-passwd");
    expect(modelSlug("")).toBe("unknown-model");
    expect(cardFileName("2026-12-15T10:20:30.123Z")).toBe("2026-12-15T10-20-30-123Z.json");
    expect(cardPaths({ modelId: "gemma 4 E2B", date: "2026-12-15T10:20:30.123Z" })).toEqual({
      dir: "acceptance/scores/gemma-4-e2b",
      file: "acceptance/scores/gemma-4-e2b/2026-12-15T10-20-30-123Z.json",
      latest: "acceptance/scores/gemma-4-e2b/latest.json",
    });
  });

  it("total the passes and the median times from the replies' metrics", () => {
    const score = (pass: boolean, ttftMs?: number): ScenarioScore => ({ id: "x", pass, notes: [], answer: "", metrics: { ttftMs }, provenance: [] });
    expect(totalsOf([score(true, 100), score(false, 300), score(true)])).toEqual({
      scenarios: 3,
      passed: 2,
      failed: 1,
      medianTtftMs: 200,
      medianGenerationMs: undefined,
    });
  });

  it("record the window the model ran with, which may be below the app's setting", () => {
    const score = (contextTokens?: number): ScenarioScore => ({ id: "x", pass: true, notes: [], answer: "", metrics: { contextTokens }, provenance: [] });
    expect(runWindow([score(4_096), score(), score(4_096)], 8_192)).toBe(4_096);
    expect(runWindow([score(), score(0)], 8_192)).toBe(8_192);
    expect(runWindow([], undefined)).toBeUndefined();
  });
});

describe("skills in the acceptance run", () => {
  it("mark a skill's call apart from a chip's call and the model's own", () => {
    expect(toolViewOf("skill_1", "aggregate_table", { metrics: ["count"] }, { rows_read: 3 })).toEqual({
      name: "aggregate_table",
      args: { metrics: ["count"] },
      pinned: false,
      skill: true,
      result: '{"rows_read":3}',
    });
    expect(toolViewOf("pinned_1", "aggregate_table", { metrics: ["count"] }, undefined)).toEqual({
      name: "aggregate_table",
      args: { metrics: ["count"] },
      pinned: true,
      result: "",
    });
    expect(toolViewOf("call_2_1", "read_document", {}, null)).toEqual({ name: "read_document", args: {}, pinned: false, result: "" });
  });

  it("csv-chip-totals still grades the chip's own call, which has no filters, next to a skill's filtered one", () => {
    const chip = toolViewOf("pinned_1", "aggregate_table", { metrics: ["sum:revenue"], group_by: ["region"] }, undefined);
    const skill = toolViewOf("skill_1", "aggregate_table", { metrics: ["sum:revenue"], filters: [{ column: "region", op: "=", value: "Europe" }] }, undefined);
    const groups = aggregate(expected.sales, chip.args) ?? [];
    const answer = groups.map((g) => `- ${g.keys[0]}: revenue ${g.values["sum:revenue"]?.toLocaleString("en-US")}`).join("\n");
    expect(grade("csv-chip-totals", answer, { tools: [skill, chip] }).pass).toBe(true);
    // aggregate() recomputes no filtered call.
    expect(aggregate(expected.sales, skill.args)).toBeUndefined();
  });

  it("keep each skill run on the score: picks, asks, the misses without their choices, and the call's args", () => {
    const ran: SkillRun = {
      skill: "table-number",
      picks: { operation: "sum", column: "Amount", filters: ["Card ending 9012"] },
      asks: 2,
      outcome: "ran",
      misses: [{ ask: 1, field: "filters", value: "9012", reason: "not a listed value", choices: ["Card ending 9012"] }],
      call: { id: "skill_1", name: "aggregate_table", args: { document_id: "cards", metrics: ["sum:Amount"] } },
    };
    expect(skillScore(ran)).toEqual({
      skill: "table-number",
      outcome: "ran",
      asks: 2,
      picks: { operation: "sum", column: "Amount", filters: ["Card ending 9012"] },
      misses: [{ ask: 1, field: "filters", value: "9012", reason: "not a listed value" }],
      call: { document_id: "cards", metrics: ["sum:Amount"] },
    });
    expect(skillScore({ skill: "table-number", picks: {}, asks: 0, outcome: "skipped", misses: [], reason: "too long" })).toEqual({
      skill: "table-number",
      outcome: "skipped",
      asks: 0,
      picks: {},
      misses: [],
      reason: "too long",
    });
  });

  it("total the forms only when some scenario asked for a skill", () => {
    const score = (skills?: SkillScore[]): ScenarioScore => ({
      id: "x",
      pass: true,
      notes: [],
      answer: "",
      metrics: {},
      provenance: [],
      ...(skills ? { skills } : {}),
    });
    const run = (outcome: string, asks: number, reason?: string): SkillScore => ({
      skill: "table-number",
      outcome,
      asks,
      picks: {},
      misses: [],
      ...(reason ? { reason } : {}),
    });
    expect("forms" in totalsOf([score(), score()])).toBe(false);
    const totals = totalsOf([
      score([run("ran", 1)]),
      score([run("ran", 2)]),
      // Two skill runs in one reply: one scenario that asked.
      score([run("none", 1), run("ran", 1)]),
      score([run("skipped", 2, "missed twice")]),
      // The form did not fit the window: never sent.
      score([run("skipped", 0, "too long")]),
      // The second ask did not fit: the form was sent once.
      score([run("skipped", 1, "too long")]),
      score(),
    ]);
    expect(totals.forms).toEqual({ asked: 5, ran: 3, none: 1, skipped: 3, secondAsks: 2, tooLong: 1 });
  });

  it("leave a skill's form out of the prompt texts, so a reply that lists a column's values as the form does copies nothing", async () => {
    // The table form the harness sends for the question about sales.csv.
    const question = "What is the total revenue for the Europe region?";
    const store = new MemoryDocumentStore();
    const doc = await ingestDocument({ name: files.sales.name, text: files.sales.text });
    await store.put(doc);
    const scripted = scriptedModel([{ text: "operation: sum\ncolumn: revenue\nfilters: Europe" }, { text: "909,530" }]);
    await askWithHarness({ store, model: scripted.model, documentIds: [doc.meta.id], messages: [{ role: "user", text: question }] });
    const form = scripted.requests[0]?.request;
    expect(form?.purpose).toBe("form");
    const formText = form?.messages[0]?.role === "user" ? (form.messages[0].parts[0]?.text ?? "") : "";
    expect(formText).toContain("region: Europe; APAC; LATAM; North America");

    // As WebLLM's worker gets it, and as an OpenAI-compatible server gets it (a "developer" system role).
    const posted = { content: { request: { messages: [{ role: "system", content: FORM_SYSTEM }, { role: "user", content: formText }] } } };
    const body = { model: "m", messages: [{ role: "developer", content: [{ type: "text", text: FORM_SYSTEM }] }, { role: "user", content: formText }] };
    expect(isFormRequest(posted.content.request.messages)).toBe(true);
    expect(requestTexts(posted)).toEqual([]);
    expect(requestTexts(body)).toEqual([]);
    const chat = {
      content: { request: { messages: [{ role: "system", content: SYSTEM }, { role: "user", content: question }], tools: [{ function: { description: "Sums a table." } }] } },
    };
    expect(isFormRequest(chat.content.request.messages)).toBe(false);
    expect(requestTexts(chat)).toEqual([SYSTEM, question, "Sums a table."]);

    const reply = "In the region Europe, APAC, LATAM, North America, Europe had a revenue of 909,530.";
    const run = runOf("csv-sum", reply, { sent: [...requestTexts(posted), ...requestTexts(chat)] });
    expect(replyFailures(run, 0).filter((failure) => failure.startsWith("copies prompt text"))).toEqual([]);
    // Captured with the form, the same reply would have "copied" the form's list of regions.
    expect(sharedPromptRun(reply, [formText], [question, files.sales.text])).toBe("region europe apac latam north america");
  });
});

describe("the runner stays out of production builds", () => {
  /** An import of anything under acceptance/ (static, dynamic or re-export). */
  const IMPORTS_ACCEPTANCE = /\bimport\s*\(\s*["'][^"']*\/acceptance\/|\bfrom\s+["'][^"']*\/acceptance\//;

  it("is loaded only by src/main.tsx, behind import.meta.env.DEV", () => {
    const importers = readdirSync(SRC, { encoding: "utf8", recursive: true })
      .map((path) => path.replace(/\\/g, "/"))
      .filter((path) => /\.(ts|tsx)$/.test(path))
      .filter((path) => IMPORTS_ACCEPTANCE.test(readFileSync(new URL(path, SRC), "utf8")));
    expect(importers).toEqual(["main.tsx"]);
    const main = readFileSync(new URL("main.tsx", SRC), "utf8");
    const lines = main.split(/\r?\n/).filter((line) => IMPORTS_ACCEPTANCE.test(line));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^if \(import\.meta\.env\.DEV && [^;]*\) void import\("\.\.\/acceptance\/runner"\);$/);
  });
});
