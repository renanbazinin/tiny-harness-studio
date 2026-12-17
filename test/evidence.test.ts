/**
 * What a reply was based on (src/state/evidence.ts): the evidence record built from real
 * askWithHarness results (the demo adapter and scripted models on the sample files), the ordered
 * basis items, range capping, the Sources rows and the storage sanitizer.
 */
import { describe, expect, it } from "vitest";
import { askWithHarness, ingestDocument, MemoryDocumentStore, type AskResult, type ToolCall } from "keyhole-harness";
import { scriptedModel, type ScriptedStep } from "keyhole-harness/testing";
import { createDemoHarnessAdapter } from "../src/adapters/demo.js";
import { buildSampleFiles } from "../src/samples/index.js";
import {
  answerBasis,
  buildMessageEvidence,
  capRanges,
  evidenceSources,
  exactOf,
  lineCount,
  MAX_EVIDENCE_FILES,
  MAX_EVIDENCE_RANGES,
  mentionsName,
  mergeLineRanges,
  sanitizeEvidence,
  termsOf,
} from "../src/state/evidence";
import { pinnedCallsPlugin, recipeFirstCalls } from "../src/state/recipes";
import type { EvidenceFile, LineRange, MessageEvidence } from "../src/state/types";

async function loadSampleStore() {
  const store = new MemoryDocumentStore();
  const ids: string[] = [];
  for (const spec of buildSampleFiles()) {
    const doc = await ingestDocument({ id: spec.id, name: spec.name, mimeType: spec.mimeType, text: spec.text });
    await store.put(doc);
    ids.push(doc.meta.id);
  }
  return { store, ids };
}

const call = (id: string, name: string, args: Record<string, unknown>): ToolCall => ({ id, name, args });

const REGION_QUESTION = "Which region sold the most?";

async function askScripted(
  script: ScriptedStep[],
  options: { maxTurns?: number; keepFullRounds?: number; bypassHarness?: boolean; budget?: { contextTokens?: number; reservedTokens?: number } } = {},
  question: string = REGION_QUESTION,
): Promise<AskResult> {
  const { store, ids } = await loadSampleStore();
  const { model } = scriptedModel(script);
  // The evidence of the model's own calls: no skill's form first (it would take the script's first
  // reply). The skills' own evidence is tested below with them on.
  return askWithHarness({ store, model, documentIds: ids, messages: [{ role: "user", text: question }], skills: false, ...options });
}

/** The demo adapter's answer to `question` on the sample files. */
async function askDemo(question: string): Promise<AskResult> {
  const { store, ids } = await loadSampleStore();
  return askWithHarness({
    store,
    model: createDemoHarnessAdapter({ streamDelayMs: 0 }),
    documentIds: ids,
    messages: [{ role: "user", text: question }],
  });
}

const warnings = (ev: MessageEvidence | undefined) => answerBasis(ev).filter((item) => item.tone === "warn");

/** True when every line of `inner` lies inside `outer`. */
function covers(outer: readonly LineRange[], inner: readonly LineRange[]): boolean {
  return inner.every(([from, to]) => {
    for (let line = from; line <= to; line++) {
      if (!outer.some(([a, b]) => line >= a && line <= b)) return false;
    }
    return true;
  });
}

function file(over: Partial<EvidenceFile> & Pick<EvidenceFile, "id" | "name">): EvidenceFile {
  return { placement: "card", totalLines: 1_000, read: [], matched: [], cited: [], seen: 0, calls: 0, ...over };
}

function evidence(over: Partial<MessageEvidence> = {}): MessageEvidence {
  return { v: 1, files: [], exact: [], maskedRounds: 0, outOfSteps: false, toolCalls: 0, ...over };
}

// ---------------------------------------------------------------------------
// From real harness results
// ---------------------------------------------------------------------------

describe("buildMessageEvidence on the sample files", () => {
  it("records what the outage answer read: prod-outage.log as a card whose shown lines cover every verified citation", async () => {
    const { store, ids } = await loadSampleStore();
    const meta = await store.getMeta("sample-prod-outage");
    const result = await askWithHarness({
      store,
      model: createDemoHarnessAdapter({ streamDelayMs: 0 }),
      documentIds: ids,
      messages: [{ role: "user", text: "What was the root cause and failover timeline of the outage in prod-outage.log?" }],
    });
    expect(result.citations.supported).toBeGreaterThan(0);

    const ev = buildMessageEvidence(result);
    expect(ev?.v).toBe(1);
    const log = ev?.files.find((f) => f.name === "prod-outage.log");
    expect(log).toMatchObject({ id: "sample-prod-outage", placement: "card", totalLines: meta?.lines, named: true });
    expect(log?.calls).toBeGreaterThan(0);
    const shown = [...(log?.read ?? []), ...(log?.matched ?? [])];
    const supported = result.citations.citations
      .filter((c) => c.status === "supported" && c.documentId === "sample-prod-outage")
      .map((c): LineRange => [c.from, c.to]);
    expect(supported.length).toBeGreaterThan(0);
    expect(covers(shown, supported)).toBe(true);
    expect(covers(log?.cited ?? [], supported)).toBe(true);
    expect(log?.seen).toBe(lineCount(shown));
    // The tiny note was in the prompt whole.
    expect(ev?.files.find((f) => f.name === "tiny-note.txt")).toMatchObject({ placement: "inline", read: [[1, 14]] });

    const basis = answerBasis(ev);
    expect(basis[0]).toEqual({
      code: "read-fraction",
      tone: "info",
      params: { file: "prod-outage.log", count: log?.seen, total: meta?.lines },
    });
    // Reading a share of a big file is never a warning, and the files a log question did not need are not flagged.
    expect(basis.some((item) => item.tone === "warn")).toBe(false);
    // The Sources row puts the cited file first.
    expect(evidenceSources(ev)[0]?.file.name).toBe("prod-outage.log");
  });

  it("flags an answer written from the card preview: not-opened (warn) comes first, naming the file", async () => {
    const result = await askScripted([{ text: "Based on sales-2026.csv, the North region sold the most." }]);
    const ev = buildMessageEvidence(result, { question: REGION_QUESTION });
    expect(ev?.toolCalls).toBe(0);
    expect(ev?.files.find((f) => f.name === "sales-2026.csv")).toMatchObject({ placement: "card", read: [], matched: [], calls: 0, named: true });
    const basis = answerBasis(ev);
    // The model saw the card's preview: its first lines, which the warning counts.
    const sales = ev?.files.find((f) => f.name === "sales-2026.csv");
    expect(sales?.preview).toBeGreaterThan(0);
    expect(sanitizeEvidence(ev)?.files.find((f) => f.name === "sales-2026.csv")?.preview).toBe(sales?.preview);
    // Only the file the reply is about: the log and the handbook have nothing to do with regions.
    expect(basis[0]).toEqual({
      code: "not-opened",
      tone: "warn",
      params: { file: "sales-2026.csv", others: 0, count: sales?.preview, total: sales?.totalLines },
    });
  });

  it("flags a preview-only answer the question points at, even when neither names the file", async () => {
    const result = await askScripted([{ text: "The North region sold the most, with the highest revenue." }]);
    const ev = buildMessageEvidence(result, { question: REGION_QUESTION });
    expect(ev?.files.find((f) => f.name === "sales-2026.csv")).toMatchObject({ related: true });
    expect(ev?.files.find((f) => f.name === "sales-2026.csv")?.named).toBeUndefined();
    const sales = ev?.files.find((f) => f.name === "sales-2026.csv");
    const preview = { count: sales?.preview, total: sales?.totalLines };
    expect(warnings(ev)).toEqual([{ code: "not-opened", tone: "warn", params: { file: "sales-2026.csv", others: 0, ...preview } }]);
    // A question that names the file counts as pointing at it too.
    const named = await askScripted([{ text: "North sold the most." }], {}, "Which region sold the most in sales-2026.csv?");
    const namedEv = buildMessageEvidence(named, { question: "Which region sold the most in sales-2026.csv?" });
    expect(namedEv?.files.find((f) => f.name === "sales-2026.csv")).toMatchObject({ asked: true });
    expect(warnings(namedEv)[0]).toEqual({ code: "not-opened", tone: "warn", params: { file: "sales-2026.csv", others: 0, ...preview } });
  });

  it("does not warn under a correct answer from the whole file in the prompt (the tiny-note.txt sample question)", async () => {
    const question = "What does tiny-note.txt say?";
    const result = await askDemo(question);
    expect(result.citations.supported).toBeGreaterThan(0);
    const ev = buildMessageEvidence(result, { question });
    expect(ev?.files.find((f) => f.name === "tiny-note.txt")).toMatchObject({ placement: "inline", named: true, asked: true });
    expect(ev?.files.find((f) => f.name === "tiny-note.txt")?.cited.length).toBeGreaterThan(0);
    // The cards were never opened, and the reply did not need them.
    expect(warnings(ev)).toEqual([]);
    expect(answerBasis(ev)).toEqual([{ code: "whole-file", tone: "info", params: { file: "tiny-note.txt" } }]);
  });

  it("says nothing about the files under a greeting, a general question or a sandbox-only reply", async () => {
    const replies: Array<[string, string]> = [
      ["hi", "Hello! How can I help you today?"],
      [
        "Explain how a rainbow forms, in simple words",
        "A rainbow forms when sunlight passes through raindrops. Each droplet bends the light, splits it into its colors and reflects it back.",
      ],
      ["Use the JS sandbox to compute the first 15 Fibonacci numbers", "The first 15 Fibonacci numbers are 0, 1, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 233, 377."],
    ];
    for (const [question, answer] of replies) {
      const ev = buildMessageEvidence(await askScripted([{ text: answer }], {}, question), { question });
      expect(warnings(ev), question).toEqual([]);
      expect(ev?.files.some((f) => f.related || f.named || f.asked), question).toBe(false);
    }
    // The demo's own greeting and sandbox replies too.
    for (const question of ["hi", "Use the JS sandbox to compute the first 15 Fibonacci numbers"]) {
      expect(warnings(buildMessageEvidence(await askDemo(question), { question })), question).toEqual([]);
    }
  });

  it("records an exact aggregate over 1,220 rows", async () => {
    const result = await askScripted([
      { calls: [call("c1", "aggregate_table", { document_id: "sample-sales-2026", metrics: ["sum:revenue"], group_by: ["region"] })] },
      { text: "North sold the most (sales-2026.csv L2)." },
    ]);
    const ev = buildMessageEvidence(result);
    expect(ev?.exact).toEqual([{ tool: "aggregate_table", documentId: "sample-sales-2026", rows: 1_220 }]);
    const basis = answerBasis(ev);
    expect(basis[0]).toEqual({ code: "exact-rows", tone: "ok", params: { file: "sales-2026.csv", count: 1_220 } });
    expect(basis.some((item) => item.code === "not-opened")).toBe(false);
  });

  describe("with the skills on: a table form before the model's request", () => {
    const EUROPE = "What is the total revenue for the Europe region?";
    const FORM = { text: "operation: sum\ncolumn: revenue\nfilters: Europe\ngroup: none" };
    const ANSWER = { text: "Europe's revenue was 909,530." };

    /** The sample files, asked with the skills on: the script's first reply fills in the form. */
    async function askWithSkills(script: ScriptedStep[], options: { maxTurns?: number } = {}) {
      const { store, ids } = await loadSampleStore();
      const scripted = scriptedModel(script);
      const result = await askWithHarness({ store, model: scripted.model, documentIds: ids, messages: [{ role: "user", text: EUROPE }], ...options });
      return { result, purposes: scripted.requests.map((sent) => sent.request.purpose ?? "turn") };
    }

    it("counts the skill's aggregate_table call as exact evidence, and the table it read as opened", async () => {
      const { result, purposes } = await askWithSkills([FORM, ANSWER]);
      expect(purposes).toEqual(["form", "turn"]);
      expect(result.skills?.map((run) => [run.outcome, run.asks])).toEqual([["ran", 1]]);
      expect(result.steps.map((step) => [step.id, step.turn, step.name])).toEqual([["skill_1", 1, "aggregate_table"]]);
      const ev = buildMessageEvidence(result, { question: EUROPE });
      expect(ev?.exact).toEqual([{ tool: "aggregate_table", documentId: "sample-sales-2026", rows: 1_220 }]);
      const basis = answerBasis(ev);
      expect(basis[0]).toEqual({ code: "exact-rows", tone: "ok", params: { file: "sales-2026.csv", count: 1_220 } });
      // The model never opened the file itself, but code read the whole table for it.
      expect(basis.some((item) => item.code === "not-opened")).toBe(false);
      expect(warnings(ev)).toEqual([]);
    });

    it("counts neither the form nor the skill's own turn as the model's: answering at the limit is not running out of steps", async () => {
      const { result, purposes } = await askWithSkills([FORM, ANSWER], { maxTurns: 2 });
      expect(purposes).toEqual(["form", "turn"]);
      // Two turns (the skill's call, then the answer) and two requests (the form, then the answer).
      expect(result.turns).toBe(2);
      expect(result.usage.requests).toBe(2);
      const ev = buildMessageEvidence(result);
      expect(ev).toMatchObject({ outOfSteps: false, toolCalls: 1 });
      expect(answerBasis(ev).some((item) => item.code === "out-of-steps")).toBe(false);
    });
  });

  it("does not call a search that stopped early an exact count", () => {
    const steps = (stopped: boolean) =>
      [{
        name: "search_document",
        args: { document_id: "sample-prod-outage", query: "ERROR", mode: "regex", group_by: "shape" },
        result: { group_by: "shape", total_matching_lines: 25_012, ...(stopped ? { stopped_early: true } : {}) },
      }] as unknown as Parameters<typeof exactOf>[0];
    expect(exactOf(steps(false), new Set(["sample-prod-outage"]))).toHaveLength(1);
    const partial = exactOf(steps(true), new Set(["sample-prod-outage"]));
    expect(partial).toEqual([{ tool: "search_document", documentId: "sample-prod-outage", partial: true }]);
  });

  it("records running out of tool rounds", async () => {
    const result = await askScripted(
      [
        { calls: [call("c1", "search_document", { document_id: "sample-prod-outage", query: "FATAL", mode: "exact" })] },
        { text: "I could not finish looking." },
      ],
      { maxTurns: 2 },
    );
    const ev = buildMessageEvidence(result);
    expect(ev).toMatchObject({ outOfSteps: true, maxTurns: 2, toolCalls: 1 });
    expect(answerBasis(ev).find((item) => item.code === "out-of-steps")).toEqual({ code: "out-of-steps", tone: "warn", params: { count: 2 } });
  });

  it("does not count a recipe's own first turn as the model running out of steps", async () => {
    // "Ask about this" / a "lines" recipe: code reads the lines as turn 1, the model must answer in
    // turn 2 (the harness withholds the tools then). The model never asked for more.
    const { store, ids } = await loadSampleStore();
    const log = (await store.getMeta("sample-prod-outage"))!;
    const plan = { inline: [], searchable: [{ id: log.id }] };
    const calls = recipeFirstCalls({ recipeId: "lines", documentId: log.id, startLine: 360, endLine: 372 }, [log], plan);
    expect(calls).toHaveLength(1);
    const { model } = scriptedModel([{ text: "The FATAL at line 368 follows the pool saturation (prod-outage.log L366)." }]);
    const result = await askWithHarness({
      store,
      model,
      documentIds: ids,
      messages: [{ role: "user", text: "prod-outage.log, lines 360–372: what happened here?" }],
      maxTurns: 2,
      plugins: [pinnedCallsPlugin(calls)],
      // A pinned question runs without skills, as the Studio asks it (skillsRun).
      skills: false,
    });
    expect(result.steps?.map((step) => [step.turn, step.name])).toEqual([[1, "read_document"]]);
    const ev = buildMessageEvidence(result);
    expect(ev?.outOfSteps).toBe(false);
    expect(answerBasis(ev).some((item) => item.code === "out-of-steps")).toBe(false);
    // The model's own tool turn right before the limit still counts.
    const own = await askScripted(
      [
        { calls: [call("c1", "search_document", { document_id: "sample-prod-outage", query: "FATAL", mode: "exact" })] },
        { text: "I could not finish looking." },
      ],
      { maxTurns: 2 },
    );
    expect(buildMessageEvidence(own)?.outOfSteps).toBe(true);
  });

  it("does not report out of steps when the model answers before the limit, or with a single turn", async () => {
    const early = await askScripted(
      [{ calls: [call("c1", "search_document", { document_id: "sample-prod-outage", query: "FATAL", mode: "exact" })] }, { text: "Done." }],
      { maxTurns: 4 },
    );
    expect(buildMessageEvidence(early)?.outOfSteps).toBe(false);
    const single = await askScripted([{ text: "Done." }], { maxTurns: 1 });
    expect(buildMessageEvidence(single)?.outOfSteps).toBe(false);
  });

  const read = (id: string, from: number, to: number) =>
    call(id, "read_document", { document_id: "sample-prod-outage", start_line: from, end_line: to });
  const threeReads: ScriptedStep[] = [
    { calls: [read("c1", 1, 60)] },
    { calls: [read("c2", 100, 160)] },
    { calls: [read("c3", 360, 420)] },
    { text: "The primary failed (prod-outage.log L368)." },
  ];

  it("says nothing about routine masking: rounds older than the setting are stand-ins on every long run", async () => {
    // Default settings: keepFullRounds 2, a roomy context window. The first of three rounds is masked.
    const result = await askScripted(threeReads);
    expect(result.events.some((e) => e.type === "masking_applied" && e.turn === result.turns && e.keepFullRounds === 2)).toBe(true);
    const ev = buildMessageEvidence(result, { keepFullRounds: 2 });
    expect(ev?.maskedRounds).toBe(1);
    expect(ev?.trimmedToFit).toBeUndefined();
    expect(answerBasis(ev).map((item) => item.code)).not.toContain("hidden-before-answer");
    // The user's own keepFullRounds 0 is routine too.
    const none = await askScripted(threeReads, { keepFullRounds: 0 });
    const noneEv = buildMessageEvidence(none, { keepFullRounds: 0 });
    expect(noneEv?.maskedRounds).toBeGreaterThan(1);
    expect(answerBasis(noneEv).map((item) => item.code)).not.toContain("hidden-before-answer");
  });

  it("records results cut down because the context window ran short (fewer full rounds than the setting)", async () => {
    const result = await askScripted(threeReads, { budget: { contextTokens: 4_096, reservedTokens: 512 } });
    const last = result.events.filter((e) => e.type === "masking_applied" && e.turn === result.turns);
    expect(last.some((e) => e.type === "masking_applied" && e.keepFullRounds < 2)).toBe(true);
    const ev = buildMessageEvidence(result, { keepFullRounds: 2 });
    expect(ev?.trimmedToFit).toBe(true);
    expect(answerBasis(ev)[0]).toEqual({ code: "hidden-before-answer", tone: "warn", params: { count: ev?.maskedRounds } });
  });

  it("records an overflow recovery in the answering turn, without a count when no round was masked", () => {
    const base = { text: "Done.", turns: 2, bypassed: false, steps: [{ id: "c1", turn: 1, name: "read_document", args: {} }], evidence: [] };
    const coverage = { log: { documentId: "log", name: "app.log", totalLines: 900, placement: "card", matchedLines: [], readLines: [[1, 50]], citedLines: [] } };
    const events = [{ type: "overflow_recovery", timestamp: 1, turn: 2, strategy: "shrink_results", details: "" }];
    const ev = buildMessageEvidence({ ...base, coverage, events } as unknown as AskResult, { keepFullRounds: 0 });
    expect(ev).toMatchObject({ trimmedToFit: true, maskedRounds: 0 });
    expect(answerBasis(ev)[0]).toEqual({ code: "hidden-before-answer", tone: "warn", params: {} });
    // An overflow in an earlier turn did not touch the answering request.
    const earlier = buildMessageEvidence({ ...base, coverage, events: [{ ...events[0], turn: 1 }] } as unknown as AskResult);
    expect(earlier?.trimmedToFit).toBeUndefined();
  });

  it("marks a raw (bypass) run and words its truncated prefix as info", async () => {
    const result = await askScripted([{ text: "The outage came from the primary database." }], { bypassHarness: true });
    expect(result.bypassed).toBe(true);
    const ev = buildMessageEvidence(result);
    expect(ev?.raw).toBe(true);
    const sent = ev?.files.find((f) => f.read.length > 0);
    expect(sent?.read[0]?.[0]).toBe(1);
    const basis = answerBasis(ev);
    expect(basis.find((item) => item.code === "raw-prefix")).toMatchObject({ tone: "info", params: { file: sent?.name } });
  });

  it("words the files a raw run had no room for as info, never as 'not opened' (raw mode has no previews or tools)", async () => {
    const answer = "From sales-2026.csv and prod-outage.log: the primary failed.";
    const result = await askScripted([{ text: answer }], { bypassHarness: true, budget: { contextTokens: 2_048 } });
    const ev = buildMessageEvidence(result, { question: "What happened in prod-outage.log?" });
    const unsent = ev?.files.filter((f) => f.read.length === 0) ?? [];
    expect(unsent.length).toBeGreaterThan(0);
    const basis = answerBasis(ev);
    expect(basis.some((item) => item.tone === "warn")).toBe(false);
    expect(basis.at(-1)).toEqual({ code: "raw-not-sent", tone: "info", params: { file: unsent[0]?.name, others: unsent.length - 1 } });
  });

  it("returns undefined for a run without files", () => {
    const result = { coverage: {}, evidence: [], steps: [], events: [], text: "Hi!", turns: 1, bypassed: false } as unknown as AskResult;
    expect(buildMessageEvidence(result)).toBeUndefined();
    expect(answerBasis(undefined)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Ranges
// ---------------------------------------------------------------------------

describe("capRanges", () => {
  it("caps 100 scattered ranges to at most 40 sorted ranges whose union covers the originals", () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    const original: LineRange[] = [];
    for (let i = 0; i < 100; i++) {
      const from = 1 + Math.floor(random() * 20_000);
      original.push([from, from + Math.floor(random() * 12)]);
    }
    const capped = capRanges(original, 40);
    expect(capped.length).toBeLessThanOrEqual(40);
    expect(capped.length).toBe(40);
    for (let i = 1; i < capped.length; i++) {
      expect((capped[i] as LineRange)[0]).toBeGreaterThan((capped[i - 1] as LineRange)[1] + 1);
    }
    for (const [from, to] of capped) expect(to).toBeGreaterThanOrEqual(from);
    expect(covers(capped, original)).toBe(true);
    expect(capRanges(original)).toEqual(capped);
    expect(MAX_EVIDENCE_RANGES).toBe(40);
  });

  it("closes the smallest gaps first and keeps short lists as they are (merged)", () => {
    expect(capRanges([[1, 2], [10, 10], [12, 12], [50, 60]], 3)).toEqual([[1, 2], [10, 12], [50, 60]]);
    expect(capRanges([[5, 6], [1, 2], [3, 4]], 40)).toEqual([[1, 6]]);
    expect(capRanges([[5, 6], [1, 2], [3, 3]], 40)).toEqual([[1, 3], [5, 6]]);
    expect(capRanges([], 40)).toEqual([]);
  });

  it("drops malformed ranges", () => {
    expect(mergeLineRanges([[3, 1], [0, 2], ["1", 2], [Number.NaN, 4], [2.7, 4.2], null, [8]])).toEqual([[2, 4]]);
    expect(mergeLineRanges("nope")).toEqual([]);
    expect(lineCount([[1, 3], [2, 5], [10, 10]])).toBe(6);
  });
});

// ---------------------------------------------------------------------------
// Basis items
// ---------------------------------------------------------------------------

describe("answerBasis", () => {
  it("says nothing for chats without files or for records it does not know", () => {
    expect(answerBasis(evidence())).toEqual([]);
    expect(answerBasis({ ...evidence({ files: [file({ id: "a", name: "a.log" })] }), v: 2 } as unknown as MessageEvidence)).toEqual([]);
  });

  it("flags only the unopened files the question or answer names once a whole file in the prompt was used", () => {
    const note = file({ id: "n", name: "note.txt", placement: "inline", totalLines: 9, read: [[1, 9]], cited: [[2, 3]], seen: 9 });
    const cards = [file({ id: "log", name: "app.log", related: true }), file({ id: "csv", name: "sales.csv", related: true })];
    expect(answerBasis(evidence({ files: [...cards, note] }))).toEqual([{ code: "whole-file", tone: "info", params: { file: "note.txt" } }]);
    // A named inline file counts as used even without a citation.
    const named = { ...note, cited: [], named: true as const };
    expect(warnings(evidence({ files: [...cards, named] }))).toEqual([]);
    // The question asked about a card too: that one is flagged.
    const asked = [cards[0] as EvidenceFile, { ...(cards[1] as EvidenceFile), asked: true as const }];
    expect(warnings(evidence({ files: [...asked, note] }))).toEqual([{ code: "not-opened", tone: "warn", params: { file: "sales.csv", others: 0 } }]);
  });

  it("flags unnamed unopened files only when nothing was used and the reply is about them", () => {
    const plain = evidence({ files: [file({ id: "log", name: "app.log" }), file({ id: "csv", name: "sales.csv" })] });
    expect(answerBasis(plain)).toEqual([]);
    const related = evidence({ files: [file({ id: "log", name: "app.log" }), file({ id: "csv", name: "sales.csv", related: true })] });
    expect(answerBasis(related)).toEqual([{ code: "not-opened", tone: "warn", params: { file: "sales.csv", others: 0 } }]);
    // Named or asked-about files come first.
    const both = evidence({ files: [file({ id: "log", name: "app.log", related: true }), file({ id: "csv", name: "sales.csv", named: true })] });
    expect(answerBasis(both)[0]).toEqual({ code: "not-opened", tone: "warn", params: { file: "sales.csv", others: 1 } });
  });

  it("words a share of a file of unknown length without a total", () => {
    const ev = evidence({ files: [file({ id: "a", name: "a.log", totalLines: 0, matched: [[3, 25]], seen: 23, calls: 1 })], toolCalls: 1 });
    expect(answerBasis(ev)).toEqual([{ code: "read-fraction", tone: "info", params: { file: "a.log", count: 23 } }]);
    const raw = evidence({ raw: true, files: [file({ id: "a", name: "a.log", totalLines: 0, read: [[1, 40]], seen: 40 })] });
    expect(answerBasis(raw)).toEqual([{ code: "raw-prefix", tone: "info", params: { file: "a.log", count: 40 } }]);
  });

  it("flags only the unopened files the answer names once another file was looked at", () => {
    const ev = evidence({
      files: [
        file({ id: "log", name: "app.log", read: [[10, 20]], seen: 11, calls: 1 }),
        file({ id: "csv", name: "sales.csv" }),
        file({ id: "md", name: "notes.md", named: true }),
      ],
      toolCalls: 1,
    });
    const basis = answerBasis(ev);
    expect(basis[0]).toEqual({ code: "not-opened", tone: "warn", params: { file: "notes.md", others: 0 } });
    expect(basis[1]).toEqual({ code: "read-fraction", tone: "info", params: { file: "app.log", count: 11, total: 1_000 } });
    expect(basis).toHaveLength(2);
  });

  it("orders warnings, then exact values, then what was read (cited files first)", () => {
    const ev = evidence({
      files: [
        file({ id: "a", name: "a.log", matched: [[1, 5]], seen: 5, calls: 1 }),
        file({ id: "b", name: "b.log", read: [[1, 2]], cited: [[2, 2]], seen: 2, calls: 1 }),
        file({ id: "c", name: "c.csv", read: [[1, 1]], seen: 1, calls: 1 }),
        file({ id: "d", name: "d.log", totalLines: 40, read: [[1, 40]], seen: 40, calls: 1 }),
        file({ id: "e", name: "e.md", calls: 1 }),
        file({ id: "f", name: "f.md", calls: 1, summarized: true }),
        file({ id: "n", name: "note.txt", placement: "inline", totalLines: 9, read: [[1, 9]], seen: 9 }),
      ],
      exact: [{ tool: "aggregate_table", documentId: "c", rows: 300 }],
      outOfSteps: true,
      maxTurns: 8,
      maskedRounds: 2,
      trimmedToFit: true,
      toolCalls: 9,
    });
    expect(answerBasis(ev).map((item) => `${item.code}:${item.params.file ?? item.params.count ?? ""}`)).toEqual([
      "out-of-steps:8",
      "hidden-before-answer:2",
      "exact-rows:c.csv",
      "read-fraction:b.log",
      "read-all:d.log",
      "read-fraction:a.log",
      "no-match:e.md",
      "summarized:f.md",
    ]);
  });

  it("mentions a whole file in the prompt only when the answer refers to it or nothing else applies", () => {
    const note = file({ id: "n", name: "note.txt", placement: "inline", totalLines: 9, read: [[1, 9]], seen: 9 });
    expect(answerBasis(evidence({ files: [note] }))).toEqual([{ code: "whole-file", tone: "info", params: { file: "note.txt" } }]);
    const withLog = evidence({ files: [file({ id: "l", name: "a.log", read: [[1, 2]], seen: 2, calls: 1 }), note], toolCalls: 1 });
    expect(answerBasis(withLog).map((item) => item.code)).toEqual(["read-fraction"]);
    const cited = evidence({ files: [file({ id: "l", name: "a.log", read: [[1, 2]], seen: 2, calls: 1 }), { ...note, cited: [[3, 3]] }], toolCalls: 1 });
    expect(answerBasis(cited).map((item) => item.code)).toEqual(["read-fraction", "whole-file"]);
  });

  it("lists a whole file in the prompt under Sources only when the answer cites or names it", () => {
    const note = file({ id: "n", name: "note.txt", placement: "inline", totalLines: 9, read: [[1, 9]], seen: 9 });
    const log = file({ id: "l", name: "a.log", read: [[1, 2]], seen: 2, calls: 1 });
    const names = (ev: MessageEvidence) => evidenceSources(ev).map((source) => source.file.name);
    expect(names(evidence({ files: [log, note] }))).toEqual(["a.log"]);
    expect(names(evidence({ files: [log, { ...note, cited: [[3, 3]] }] }))).toEqual(["note.txt", "a.log"]);
    expect(names(evidence({ files: [log, { ...note, named: true }] }))).toEqual(["a.log", "note.txt"]);
  });

  it("does not call masking a hidden result when no tool ran, or when the masking was routine", () => {
    const inline = file({ id: "n", name: "n.txt", placement: "inline" });
    expect(answerBasis(evidence({ files: [inline], maskedRounds: 1, trimmedToFit: true })).map((i) => i.code)).toEqual(["whole-file"]);
    const log = file({ id: "l", name: "a.log", read: [[1, 2]], seen: 2, calls: 3 });
    expect(answerBasis(evidence({ files: [log], maskedRounds: 2, toolCalls: 3 })).map((i) => i.code)).toEqual(["read-fraction"]);
    expect(answerBasis(evidence({ files: [log], maskedRounds: 2, toolCalls: 3, trimmedToFit: true })).map((i) => i.code)).toEqual([
      "hidden-before-answer",
      "read-fraction",
    ]);
  });
});

// ---------------------------------------------------------------------------
// Names and terms
// ---------------------------------------------------------------------------

describe("mentionsName and termsOf", () => {
  it("finds a file name only as a whole name", () => {
    expect(mentionsName("revenue peaked per old-data.csv l12.", "data.csv")).toBe(false);
    expect(mentionsName("see data.csv.bak", "data.csv")).toBe(false);
    expect(mentionsName("see mydata.csv", "data.csv")).toBe(false);
    expect(mentionsName("totals from data.csv.", "data.csv")).toBe(true);
    expect(mentionsName("totals from `data.csv`, then", "data.csv")).toBe(true);
    expect(mentionsName("reports/data.csv l4", "data.csv")).toBe(true);
    expect(mentionsName("data.csv", "data.csv")).toBe(true);
    expect(mentionsName("a.b", "a.b")).toBe(true);
    expect(mentionsName("ab", "ab")).toBe(false);
  });

  it("does not mark a file named inside a longer name as named (old-data.csv is not data.csv)", () => {
    const cov = (id: string, name: string, over: Record<string, unknown> = {}) => ({
      documentId: id,
      name,
      totalLines: 500,
      placement: "card",
      matchedLines: [],
      readLines: [],
      citedLines: [],
      ...over,
    });
    const result = {
      text: "Revenue peaked in Q3 per old-data.csv L12.",
      coverage: { a: cov("a", "data.csv"), b: cov("b", "old-data.csv", { readLines: [[1, 30]], citedLines: [[12, 12]] }) },
      evidence: [{ tool: "read_document", documentId: "b", lines: [[1, 30]] }],
      citations: { checked: 1, supported: 1, unchecked: 0, unsupported: [], citations: [{ document: "old-data.csv", documentId: "b", from: 12, to: 12, form: "line", status: "supported" }] },
      steps: [{ id: "c1", turn: 1, name: "read_document", args: { document_id: "b" } }],
      events: [],
      turns: 2,
      bypassed: false,
    } as unknown as AskResult;
    const ev = buildMessageEvidence(result);
    expect(ev?.files.find((f) => f.id === "a")?.named).toBeUndefined();
    expect(ev?.files.find((f) => f.id === "b")?.named).toBe(true);
    expect(answerBasis(ev).map((item) => item.code)).toEqual(["read-fraction"]);
  });

  it("keeps distinctive words: no ids, numbers or common words, plural 's' cut", () => {
    expect([...termsOf("Which region sold the most revenue? Rows 0x4ae0 L368 2026 status=200 regions")]).toEqual(["region", "sold", "revenue"]);
    expect([...termsOf("the app.log and a csv", 3)]).toEqual(["app", "log", "csv"]);
    expect([...termsOf("Найди ошибки в логе")]).toEqual(["найди", "ошибки", "логе"]);
  });
});

// ---------------------------------------------------------------------------
// Storage sanitizer
// ---------------------------------------------------------------------------

describe("sanitizeEvidence", () => {
  it("keeps a well-formed record as it is", () => {
    const ev = evidence({
      files: [
        file({ id: "a", name: "a.log", read: [[1, 4]], cited: [[2, 2]], seen: 4, calls: 2, named: true, asked: true }),
        file({ id: "b", name: "b.csv", related: true }),
      ],
      exact: [{ tool: "search_document", documentId: "a", matches: 12 }],
      maskedRounds: 3,
      trimmedToFit: true,
      outOfSteps: true,
      maxTurns: 8,
      toolCalls: 5,
      raw: true,
    });
    expect(sanitizeEvidence(JSON.parse(JSON.stringify(ev)))).toEqual(ev);
  });

  it("drops what is malformed and keeps the well-formed rest", () => {
    const out = sanitizeEvidence({
      v: 1,
      files: [
        { id: "a", name: "a.log", placement: "weird", totalLines: 50, read: [[40, 80], [2, 1], "x", [60, 70]], matched: "no", cited: [[3, 3]], seen: "many", calls: -1, summarized: "yes", asked: 1, related: "yes", extra: 1 },
        { id: "", name: "nameless" },
        "junk",
        { id: "a", name: "duplicate" },
        { id: "b", totalLines: 10 },
      ],
      exact: [{ tool: "aggregate_table", documentId: "a", rows: 9.5 }, { tool: "", documentId: "a" }, { tool: "aggregate_table", documentId: "gone" }, 4],
      maskedRounds: "2",
      trimmedToFit: "yes",
      outOfSteps: "yes",
      maxTurns: 8,
      toolCalls: 3,
      raw: 1,
    });
    expect(out).toEqual({
      v: 1,
      files: [
        { id: "a", name: "a.log", placement: "card", totalLines: 50, read: [[40, 50]], matched: [], cited: [[3, 3]], seen: 11, calls: 0 },
        { id: "b", name: "b", placement: "card", totalLines: 10, read: [], matched: [], cited: [], seen: 0, calls: 0 },
      ],
      exact: [{ tool: "aggregate_table", documentId: "a", rows: 9 }],
      maskedRounds: 0,
      outOfSteps: false,
      toolCalls: 3,
    });
  });

  it("drops records it cannot use", () => {
    for (const raw of [undefined, null, "x", 3, [], {}, { v: 2, files: [] }, { v: 1 }, { v: 1, files: "x" }, { v: 1, files: [{ name: "no id" }] }]) {
      expect(sanitizeEvidence(raw)).toBeUndefined();
    }
  });

  it("caps oversized lists again: ranges per list and files", () => {
    const many: LineRange[] = Array.from({ length: 200 }, (_, i): LineRange => [i * 10 + 1, i * 10 + 2]);
    const files = Array.from({ length: 12 }, (_, i) => file({ id: `f${i}`, name: `f${i}.log`, totalLines: 5_000, read: many, matched: many, cited: many }));
    const out = sanitizeEvidence(evidence({ files }));
    expect(out?.files).toHaveLength(MAX_EVIDENCE_FILES);
    for (const f of out?.files ?? []) {
      expect(f.read.length).toBeLessThanOrEqual(MAX_EVIDENCE_RANGES);
      expect(f.matched.length).toBeLessThanOrEqual(MAX_EVIDENCE_RANGES);
      expect(f.cited.length).toBeLessThanOrEqual(MAX_EVIDENCE_RANGES);
      expect(covers(f.read, many)).toBe(true);
    }
  });
});
