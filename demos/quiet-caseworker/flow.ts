/**
 * Quiet Caseworker: the model's two small jobs, and what code does with each reply. No React and
 * no DOM, so the tests run the same steps the page runs.
 *
 *  - `readSituation`: one small call per fact. A number is kept only if `checkNumberReply` finds
 *    it in the visitor's own text; a reply that fails is asked for once more, then left empty.
 *  - `explainRule`: one call per ordinance line, checked by `checkPlain` (figures, units and a
 *    list of legal words, not meaning); after two refusals the page shows the ordinance line
 *    itself.
 */
import { askChoice, clip, type Engine } from "../kit/index.js";
import {
  FACTS,
  MISSING,
  WORK,
  checkNumberReply,
  checkPlain,
  emptyFacts,
  isNumberFact,
  known,
  numbersIn,
  type FactId,
  type FactState,
  type Facts,
  type NumberFactId,
  type NumberToken,
  type PeriodRead,
  type Rule,
  type Work,
} from "./logic.js";

/** What the scripted brain is handed for each job. A real model sees only the prompt. */
export type ReadNumberInput = { fact: NumberFactId; text: string; attempt: number };
export type ReadChoiceInput = { fact: "renting" | "work"; text: string };
export type PlainInput = { line: string; attempt: number };

/** Where a fact on the page came from. */
export type FactNote =
  | { readonly source: "empty" }
  /** A number the model named and code found in the visitor's text. */
  | {
      readonly source: "text";
      readonly said: string;
      readonly span: readonly [number, number];
      readonly sum: string | null;
      readonly used: ReadonlyArray<"week" | "month" | "year">;
      /** For an amount of money: whether the text says it is monthly, or gives no period at all. */
      readonly period?: PeriodRead;
      /** The problem with the first reply, when a second one was needed. */
      readonly firstProblem?: string;
    }
  /** A label the model chose from the fixed list. Code cannot check it against the text. */
  | { readonly source: "model"; readonly said: string; readonly retried: boolean }
  /** The model found nothing; `refused` is set when it first named something code refused. */
  | { readonly source: "not-said"; readonly refused?: string }
  /** Two replies failed the check: the fact stays empty. */
  | { readonly source: "refused"; readonly reply: string; readonly problem: string }
  /** Typed or picked by the visitor. */
  | { readonly source: "you"; readonly sum?: string | null; readonly used?: ReadonlyArray<"week" | "month" | "year"> };

export type Notes = Readonly<Record<FactId, FactNote>>;

export function emptyNotes(): Notes {
  return {
    age: { source: "empty" },
    children: { source: "empty" },
    income: { source: "empty" },
    rent: { source: "empty" },
    renting: { source: "empty" },
    work: { source: "empty" },
    noticeDays: { source: "empty" },
    tenancyMonths: { source: "empty" },
  };
}

/** One model call, as the call log shows it. */
export type CallRecord = {
  label: string;
  prompt: string;
  reply: string;
  check: string;
  flagged: boolean;
  ms: number;
};

export type FactRead = { fact: FactId; state: FactState; note: FactNote };

/**
 * The order the facts are read in. Lengths of time go first: they must match a number and its
 * unit in the text, so they take their numbers before a bare count can.
 */
export const READ_ORDER: readonly FactId[] = [
  "noticeDays",
  "tenancyMonths",
  "age",
  "children",
  "income",
  "rent",
  "renting",
  "work",
];

const READ_SYSTEM =
  "You answer one question about a short text that a person wrote about their home. Use only what the text says. Do not guess.";

const NUMBER_QUESTIONS: Readonly<Record<NumberFactId, string>> = {
  age: "How old is the person who wrote the text, in years?\nReply with the number only. If the text does not say, reply NONE.",
  children:
    "How many children live with the person who wrote the text?\nReply with the number only. If the text does not say, reply NONE.",
  income:
    "How much money does the person's household get each month?\nReply with the amount only, as the text writes it. If the text does not say, reply NONE.",
  rent: "How much rent does the person pay each month now?\nReply with the amount only, as the text writes it. If the text does not say, reply NONE.",
  // The same fact the form asks for: what the notice gives, not how far off the increase is today.
  noticeDays:
    "How long does the notice of a rent increase give before the new rent starts?\nReply with the number and its unit as the text writes them, for example: 10 days. Do not convert the unit. If the text does not say, reply NONE.",
  tenancyMonths:
    "How long has the person lived in this home?\nReply with the number and its unit as the text writes them, for example: 10 years. Do not convert the unit. If the text does not say, reply NONE.",
};

const RENTING_CHOICES = ["yes", "no", "not said"] as const;
const WORK_CHOICES = [...WORK, "not said"] as const;

const CHOICE_QUESTIONS = {
  renting: `Does the person who wrote the text rent the home they live in?\nAnswer with one of: ${RENTING_CHOICES.join(", ")}`,
  work: `What is the work situation of the person who wrote the text?\nAnswer with one of: ${WORK_CHOICES.join(", ")}`,
} as const;

/** The prompt for one fact: the visitor's text, then one question. */
export function readPrompt(fact: FactId, text: string): string {
  const question = isNumberFact(fact) ? NUMBER_QUESTIONS[fact] : CHOICE_QUESTIONS[fact];
  return `Text: """${text}"""\n\nQuestion: ${question}`;
}

const shortQuestion = (fact: FactId, text: string) =>
  `${(isNumberFact(fact) ? NUMBER_QUESTIONS[fact] : CHOICE_QUESTIONS[fact]).replace(/\n/g, " ")}\nText: "${clip(text, 90)}"`;

export type ReadEvents = {
  signal?: AbortSignal;
  onStart?: (fact: FactId, index: number) => void;
  onRead?: (read: FactRead, index: number) => void;
  onCall?: (call: CallRecord) => void;
  /** A pause after each fact. The page passes one for the scripted engine only. */
  pace?: () => Promise<void>;
};

export type Intake = {
  /** The text that was read (cut to the limit). */
  text: string;
  /** Every number written in it. */
  tokens: NumberToken[];
  /** Which of those numbers each fact took. */
  claims: Map<number, FactId>;
  facts: Facts;
  notes: Notes;
};

async function readNumber(
  engine: Engine,
  fact: NumberFactId,
  text: string,
  tokens: readonly NumberToken[],
  claims: Map<number, FactId>,
  events: ReadEvents,
): Promise<FactRead> {
  const base = readPrompt(fact, text);
  let prompt = base;
  let firstProblem: string | undefined;
  for (let attempt = 1; ; attempt++) {
    const input: ReadNumberInput = { fact, text, attempt };
    const result = await engine.run({
      task: "read-number",
      system: READ_SYSTEM,
      prompt,
      input,
      maxOutputTokens: 24,
      temperature: 0,
      ...(events.signal ? { signal: events.signal } : {}),
    });
    const check = checkNumberReply(result.text, fact, tokens, claims);
    const call = { label: `Read: ${FACTS[fact].label.toLowerCase()}`, prompt: shortQuestion(fact, text), reply: result.text, ms: result.ms };

    if (check.kind === "kept") {
      claims.set(check.tokenIndex, fact);
      const period =
        check.period === "written"
          ? "; the text gives it as a monthly amount"
          : check.period === "assumed"
            ? "; code found no period word next to it, so it is counted as monthly and the chip says so"
            : "";
      events.onCall?.({
        ...call,
        check: `kept: "${check.said}" is written in the text${check.sum ? `; code worked out ${check.sum}` : ""}${period}`,
        flagged: false,
      });
      return {
        fact,
        state: known(check.value),
        note: {
          source: "text",
          said: check.said,
          span: [check.token.start, check.token.unitEnd],
          sum: check.sum,
          used: check.used,
          ...(check.period ? { period: check.period } : {}),
          ...(firstProblem ? { firstProblem } : {}),
        },
      };
    }
    if (check.kind === "not-said") {
      events.onCall?.({ ...call, check: "nothing to keep: the fact stays empty", flagged: false });
      return { fact, state: MISSING, note: { source: "not-said", ...(firstProblem ? { refused: firstProblem } : {}) } };
    }
    if (attempt >= 2) {
      events.onCall?.({ ...call, check: `refused again: ${check.problem} The fact stays empty.`, flagged: true });
      return { fact, state: MISSING, note: { source: "refused", reply: clip(result.text, 60), problem: check.problem } };
    }
    events.onCall?.({ ...call, check: `refused: ${check.problem} Asked once more.`, flagged: true });
    firstProblem = check.problem;
    prompt = `${base}\n\nYour last reply was not usable: ${check.problem} Copy from the text, or reply NONE.`;
  }
}

/**
 * A reply that says the text does not say: "No, the text does not say whether they rent", "It is
 * not mentioned if they are a student". Such a reply names a label only in passing, so no label
 * is kept from it.
 */
const HEDGE =
  /(?:\bnot|n't|\bnever)\s+(?:say|said|state[sd]?|mention(?:ed|s)?|clear|known|specif(?:y|ied)|given|tell|told|indicate[sd]?)\b|\bunclear\b|\bunknown\b|\bno\s+(?:information|mention|way to (?:tell|know))\b/i;

/** True when a label reply also says that the text does not say. */
export function hedges(reply: string): boolean {
  return HEDGE.test(reply);
}

const OFF_LIST = "The model named nothing on the list, twice.";

async function readChoice(engine: Engine, fact: "renting" | "work", text: string, events: ReadEvents): Promise<FactRead> {
  const input: ReadChoiceInput = { fact, text };
  const outcome = await askChoice<string>(engine, {
    task: "read-choice",
    system: READ_SYSTEM,
    prompt: readPrompt(fact, text),
    input,
    choices: fact === "renting" ? RENTING_CHOICES : WORK_CHOICES,
    fallback: "not said",
    ...(events.signal ? { signal: events.signal } : {}),
  });
  // "No, it is not said" names "no" first, and means "not said".
  const hedged = outcome.ok && outcome.choice !== "not said" && hedges(outcome.raw);
  const said = outcome.ok && !hedged && outcome.choice !== "not said" ? outcome.choice : null;
  // The log marks this call as refused when the first reply was off the list: say which reply
  // that was, so the mark is not read against the second reply, which the log shows.
  const asked =
    outcome.ok && outcome.retried
      ? `the first reply, "${clip(outcome.firstRaw ?? "", 40)}", named nothing on the list, so code asked again. Then: `
      : "";
  events.onCall?.({
    label: `Read: ${FACTS[fact].label.toLowerCase()}`,
    prompt: shortQuestion(fact, text),
    reply: outcome.raw,
    check: !outcome.ok
      ? "named nothing on the list, twice: the fact stays empty"
      : hedged
        ? `${asked}the reply names "${outcome.choice}" and also says the text does not say: nothing is kept`
        : said === null
          ? `${asked}nothing to keep: the fact stays empty`
          : `${asked}on the list: "${said}". Code cannot check a label against the text, so the chip asks you to confirm it`,
    flagged: !outcome.ok || outcome.retried || hedged,
    ms: outcome.result.ms,
  });
  if (!outcome.ok) {
    return { fact, state: MISSING, note: { source: "refused", reply: clip(outcome.raw, 60), problem: OFF_LIST } };
  }
  if (said === null) return { fact, state: MISSING, note: { source: "not-said" } };
  const value = fact === "renting" ? said === "yes" : (said as Work);
  return { fact, state: known(value), note: { source: "model", said, retried: outcome.retried } };
}

/** Cuts a text to the most the page sends to a model. */
export function clipText(text: string, max: number): string {
  return text.replace(/\s+/g, " ").trim().slice(0, max);
}

/**
 * Reads the visitor's paragraph: eight small calls, each checked. Throws only what the engine
 * throws (an abort, a model that failed); every reply the model gives is handled here.
 */
export async function readSituation(engine: Engine, typed: string, max: number, events: ReadEvents = {}): Promise<Intake> {
  const text = clipText(typed, max);
  const tokens = numbersIn(text);
  const claims = new Map<number, FactId>();
  const facts: Record<FactId, FactState> = { ...emptyFacts() };
  const notes: Record<FactId, FactNote> = { ...emptyNotes() };
  for (const [index, fact] of READ_ORDER.entries()) {
    if (events.signal?.aborted) break;
    events.onStart?.(fact, index);
    const read = isNumberFact(fact)
      ? await readNumber(engine, fact, text, tokens, claims, events)
      : await readChoice(engine, fact, text, events);
    facts[fact] = read.state;
    notes[fact] = read.note;
    events.onRead?.(read, index);
    if (events.pace) await events.pace();
  }
  return { text, tokens, claims, facts, notes };
}

/* ---------- Plain words ---------- */

const PLAIN_SYSTEM =
  "You rewrite one sentence of a housing law in plain, everyday English for a reader who is not a lawyer.";

export function plainPrompt(line: string): string {
  return `Law: "${line}"\n\nRewrite it in one or two short sentences with everyday words. Say landlord for lessor, tenant for lessee, home for dwelling and must for shall. Keep every number and its unit exactly as it is, in digits. Write about a tenant and a landlord, not about "you". Add nothing the law does not say. Reply with the rewrite only.`;
}

export type PlainOutcome =
  /** A rewrite that passed the check. */
  | { readonly by: "model"; readonly text: string; readonly retried: boolean; readonly firstProblem?: string }
  /** Two rewrites failed: the ordinance line itself, with why each was refused. */
  | { readonly by: "ordinance"; readonly text: string; readonly problems: readonly string[] };

export type PlainEvents = {
  signal?: AbortSignal;
  /** The rewrite as it is being written (starts again from "" on the second try). */
  onDraft?: (draft: string) => void;
  onCall?: (call: CallRecord) => void;
};

/** Asks for one ordinance line in plain words, checks it, asks once more, then falls back to the line. */
export async function explainRule(engine: Engine, rule: Rule, line: string, events: PlainEvents = {}): Promise<PlainOutcome> {
  const base = plainPrompt(line);
  let prompt = base;
  const problems: string[] = [];
  for (let attempt = 1; attempt <= 2; attempt++) {
    let draft = "";
    events.onDraft?.("");
    const input: PlainInput = { line, attempt };
    const result = await engine.run({
      task: "plain-words",
      system: PLAIN_SYSTEM,
      prompt,
      input,
      maxOutputTokens: 110,
      temperature: 0,
      onText: (delta) => {
        draft += delta;
        events.onDraft?.(draft);
      },
      ...(events.signal ? { signal: events.signal } : {}),
    });
    const check = checkPlain(result.text, line);
    const call = {
      label: `Plain words: ${rule.name.toLowerCase()} (L${rule.line})`,
      prompt: clip(line, 150),
      reply: result.text,
      ms: result.ms,
    };
    if (check.ok) {
      events.onCall?.({
        ...call,
        check: "kept: no number added, every figure of 2 or more still there, units unchanged, none of the listed legal words left, no \"you\". Code did not check the meaning",
        flagged: false,
      });
      return { by: "model", text: check.text, retried: attempt > 1, ...(problems[0] ? { firstProblem: problems[0] } : {}) };
    }
    problems.push(check.problem);
    events.onCall?.({
      ...call,
      check:
        attempt === 1
          ? `refused: ${check.problem} Asked once more.`
          : `refused again: ${check.problem} The page shows the ordinance line instead.`,
      flagged: true,
    });
    prompt = `${base}\n\nYour last reply was not usable: ${check.problem}`;
  }
  return { by: "ordinance", text: line, problems };
}
