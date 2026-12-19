/**
 * SafeNote's sequence of model calls, used by the page and by the tests alike. No React, no DOM.
 *
 * For one part of the note: code lists the candidate phrases; the model names one or "none"
 * (job 1); if the phrase has details to fill, the model points at them in the sentence (job 2).
 * Each reply goes through logic.ts. A refused reply is asked for once more; after that the part is
 * held back ("not sent"), or an optional detail is left out and reported.
 */
import { askJson, clip, parseJson, type Engine } from "../kit/index.js";
import {
  MATCH_SYSTEM,
  MAX_PART_CHARS,
  SLOT_SYSTEM,
  candidatesFor,
  checkMatch,
  checkSlots,
  leftOut,
  matchInput,
  matchPrompt,
  matchRetry,
  missingReason,
  slotPlan,
  slotPrompt,
  slotsInput,
  slotsOf,
  type Part,
  type Row,
  type SlotCheck,
  type Trail,
} from "./logic.js";
import { BOOK, type Phrase, type Phrasebook } from "./phrasebook.js";

/** One model call, for the page's call log. */
export type CallNote = {
  label: string;
  prompt: string;
  reply: string;
  check: string;
  /** True when code refused the reply. */
  flagged: boolean;
  ms: number;
};

export type Stage =
  | { partId: number; stage: "match" | "slots" }
  | { partId: number; stage: "done"; row: Row };

export type RunHooks = {
  signal?: AbortSignal;
  /** Called before each job and after each part. May return a promise: the run waits for it. */
  onStage?: (stage: Stage) => void | Promise<void>;
  onCall?: (note: CallNote) => void;
};

function stopIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
}

const MATCH_TOKENS = 24;
const SLOT_TOKENS = 64;

type MatchResult = { phrase: Phrase | null; trail: Trail[] };

/** Job 1, checked. One more try after a refused reply; then no phrase. */
async function askMatch(engine: Engine, part: Part, candidates: readonly Phrase[], hooks: RunHooks): Promise<MatchResult> {
  const trail: Trail[] = [];
  const base = matchPrompt(part.text, candidates, part.whole);
  let prompt = base;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const result = await engine.run({
      task: "match",
      system: MATCH_SYSTEM,
      prompt,
      input: matchInput(part.text, candidates, part.whole),
      maxOutputTokens: MATCH_TOKENS,
      temperature: 0,
      ...(hooks.signal ? { signal: hooks.signal } : {}),
    });
    const verdict = checkMatch(result.text, part.text, candidates);
    const label = `Sentence ${part.id}: choose a phrase${attempt > 1 ? " (asked again)" : ""}`;
    const log = (check: string, flagged: boolean) =>
      hooks.onCall?.({ label, prompt, reply: result.text, check, flagged, ms: result.ms });
    if (verdict.kind === "phrase") {
      const note = `on the list, its key words are in the sentence, and the word filter for "no" found no disagreement`;
      trail.push({ job: "match", reply: result.text, verdict: "accepted", note });
      log(`accepted "${verdict.phrase.name}": ${note}`, false);
      return { phrase: verdict.phrase, trail };
    }
    if (verdict.kind === "none") {
      trail.push({ job: "match", reply: result.text, verdict: "none", note: "The model found no phrase that says this." });
      log("no phrase: the sentence is held back", false);
      return { phrase: null, trail };
    }
    trail.push({ job: "match", reply: result.text, verdict: "refused", note: verdict.problem });
    log(`refused: ${verdict.problem}${attempt === 1 ? " Asked again." : " No phrase is used."}`, true);
    prompt = matchRetry(base, verdict.problem);
  }
  return { phrase: null, trail };
}

type SlotResult = { check: SlotCheck | null; problem?: string; trail: Trail[] };

/** Job 2, checked: the kit's `askJson`, with every call noted for the log as it comes back. */
async function askSlots(engine: Engine, part: Part, phrase: Phrase, hooks: RunHooks, book: Phrasebook): Promise<SlotResult> {
  const trail: Trail[] = [];
  let calls = 0;
  const judge = (text: string, strict: boolean): { ok: true; note: string } | { ok: false; problem: string } => {
    try {
      const parsed = parseJson(text);
      if (parsed === null) throw new Error("The reply held no JSON.");
      const checked = checkSlots(parsed, part.text, phrase, { strict, book });
      const dropped = checked.unconfirmed.map((entry) => entry.slot).join(", ");
      return {
        ok: true,
        note: dropped
          ? `Kept what is written in the sentence. Left out what code could not confirm: ${dropped}.`
          : "Every value is written in the sentence.",
      };
    } catch (error) {
      return { ok: false, problem: error instanceof Error ? error.message : String(error) };
    }
  };
  const tapped: Engine = {
    ...engine,
    run: async (request) => {
      const result = await engine.run(request);
      calls += 1;
      const verdict = judge(result.text, calls === 1);
      const label = `Sentence ${part.id}: copy the details${calls > 1 ? " (asked again)" : ""}`;
      if (verdict.ok) {
        trail.push({ job: "slots", reply: result.text, verdict: "accepted", note: verdict.note });
        hooks.onCall?.({
          label,
          prompt: request.prompt,
          reply: result.text,
          check: `accepted: ${verdict.note} Code works out the date, the time and the money.`,
          flagged: false,
          ms: result.ms,
        });
      } else {
        trail.push({ job: "slots", reply: result.text, verdict: "refused", note: verdict.problem });
        hooks.onCall?.({
          label,
          prompt: request.prompt,
          reply: result.text,
          check: `refused: ${verdict.problem}${calls === 1 ? " Asked again." : ""}`,
          flagged: true,
          ms: result.ms,
        });
      }
      return result;
    },
  };
  const outcome = await askJson<SlotCheck>(tapped, {
    task: "slots",
    system: SLOT_SYSTEM,
    prompt: slotPrompt(part.text, phrase, book),
    input: slotsInput(part.text, phrase, book),
    maxOutputTokens: SLOT_TOKENS,
    ...(hooks.signal ? { signal: hooks.signal } : {}),
    // The first reply is checked strictly; the second may leave an optional detail out.
    check: (value) => checkSlots(value, part.text, phrase, { strict: calls <= 1, book }),
  });
  return { check: outcome.value, ...(outcome.problem ? { problem: outcome.problem } : {}), trail };
}

/** One part of the note, from candidates to a row: in the note with checked values, or held back. */
export async function checkPart(engine: Engine, part: Part, hooks: RunHooks = {}, book: Phrasebook = BOOK): Promise<Row> {
  stopIfAborted(hooks.signal);
  if (part.text.length > MAX_PART_CHARS) {
    return { part, status: "held", reason: "This sentence is too long for one phrase. Write shorter sentences.", trail: [] };
  }
  const candidates = candidatesFor(part.text, book);
  if (candidates.length === 0) {
    return {
      part,
      status: "held",
      reason: "No phrase in the phrasebook shares a key word with this sentence, so the model was not asked.",
      trail: [],
    };
  }

  await hooks.onStage?.({ partId: part.id, stage: "match" });
  const match = await askMatch(engine, part, candidates, hooks);
  if (!match.phrase) {
    const last = match.trail.at(-1);
    const reason =
      last?.verdict === "refused"
        ? `Code refused the model's choice twice. ${last.note}`
        : "The model found no phrase in the phrasebook that says this.";
    return { part, status: "held", reason, trail: match.trail };
  }
  const phrase = match.phrase;

  const plan = slotPlan(phrase, part.text);
  if (plan.kind === "missing") {
    return { part, status: "held", reason: missingReason(phrase, plan.slot, plan.why), phrase, trail: match.trail };
  }
  if (plan.kind === "skip") {
    return { part, status: "sent", phrase, values: {}, warnings: leftOut(part.text, {}, phrase, [], book), trail: match.trail };
  }

  stopIfAborted(hooks.signal);
  await hooks.onStage?.({ partId: part.id, stage: "slots" });
  const slots = await askSlots(engine, part, phrase, hooks, book);
  const trail = [...match.trail, ...slots.trail];
  if (!slots.check) {
    const needs = slotsOf(phrase)
      .filter((spec) => spec.required)
      .map((spec) => spec.slot);
    if (needs.length === 0) {
      // Every detail of this phrase is optional: the phrase is sent bare, and the sender is told.
      const warnings = [
        "Code could not read the model's form twice, so the phrase is sent without details.",
        ...leftOut(part.text, {}, phrase, [], book),
      ];
      return { part, status: "sent", phrase, values: {}, warnings, trail };
    }
    return {
      part,
      status: "held",
      reason: `The phrase "${phrase.name}" fits, but it cannot be sent without its ${needs.join(" and ")}, and code could not confirm one from the model's replies.${slots.problem ? ` Last problem: ${slots.problem}` : ""}`,
      phrase,
      trail,
    };
  }
  const warnings = [
    ...slots.check.unconfirmed.map(
      (entry) => `Left out: the model read the ${entry.slot} as "${clip(entry.said, 40)}". ${entry.why}`,
    ),
    ...leftOut(
      part.text,
      slots.check.values,
      phrase,
      slots.check.unconfirmed.map((entry) => entry.slot),
      book,
    ),
  ];
  return { part, status: "sent", phrase, values: slots.check.values, warnings, trail };
}

/** Every part in order, one at a time. Rejects with the abort error when stopped. */
export async function checkNote(engine: Engine, parts: readonly Part[], hooks: RunHooks = {}, book: Phrasebook = BOOK): Promise<Row[]> {
  const rows: Row[] = [];
  for (const part of parts) {
    stopIfAborted(hooks.signal);
    const row = await checkPart(engine, part, hooks, book);
    rows.push(row);
    await hooks.onStage?.({ partId: part.id, stage: "done", row });
  }
  return rows;
}
