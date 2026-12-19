/**
 * The scripted stand-in for the model: a keyword matcher that plays an honest, dumb reader, and a
 * sentence pattern that plays a plain rewriter. It is not a model, and the page says so.
 *
 * As a reader it answers only from the snippet it is given. It looks for the sentence that shares
 * the question's key words and returns the date, time, number or short phrase in it; otherwise it
 * says "not stated". It never sees the author's answer, so it works on any notice a visitor types.
 *
 * Its fixed slips, chosen to be plausible, not measured on a real model (code catches each one):
 *  - It takes the first date or time in the sentence that best matches the question, even when a
 *    later one is meant.
 *  - Asked for a phrase, it first answers with the rest of the sentence; told it was too long, it
 *    cuts the answer down.
 *  - When a snippet only repeats a yes or no question ("some of you asked whether ..."), it says yes.
 *  - Asked for one line per fact, it stops after two until it is told what it left out.
 */
import type { ScriptedBrain } from "../kit/index.js";
import { findDates, findTimes, scan, sentencesOf, type Day } from "./logic.js";

/** Only used to find where a date is written; the reader copies the words, it does not resolve them. */
const ANY_DAY: Day = { y: 2000, m: 1, d: 1 };

export type ReadInput = { snippet: string; question: string; retry?: boolean };
export type RewriteInput = { subject: string; facts: Array<{ question: string; answer: string }>; problem?: string };

const QUESTION_STOP = new Set([
  "what", "when", "where", "who", "whom", "which", "why", "how", "much", "many", "long", "time", "day", "date",
  "do", "does", "did", "is", "are", "was", "were", "will", "would", "can", "could", "should", "shall", "must",
  "may", "might", "have", "has", "had", "be", "been", "the", "a", "an", "of", "on", "at", "in", "to", "for",
  "by", "with", "from", "as", "and", "or", "their", "our", "your", "my", "his", "her", "its", "i", "we", "you",
  "they", "it", "this", "that", "these", "those", "there", "any", "some", "all", "still", "not",
]);

/** A rough word stem: "appointments" and "appointment", "stays" and "stay", "closing" and "closed". */
function stem(word: string): string {
  let w = word
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[’']s$/, "")
    .replace(/[^\p{L}\p{N}]/gu, "");
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  if (w.length > 3 && w.endsWith("e")) w = w.slice(0, -1);
  return w;
}

/** The stems of every word in `text`. */
function stemsOf(text: string): string[] {
  return (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’]*/gu) ?? []).map(stem).filter(Boolean);
}

/** The words of a question that say what it is about, as stems. */
export function keyStems(question: string): string[] {
  const out: string[] = [];
  for (const word of question.match(/[\p{L}\p{N}][\p{L}\p{N}'’]*/gu) ?? []) {
    if (QUESTION_STOP.has(word.toLowerCase())) continue;
    const s = stem(word);
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

type Wanted = "date" | "time" | "amount" | "phone" | "address" | "text";

function wantedBy(question: string): Wanted {
  const q = question.trim().toLowerCase();
  if (/\bwhat time\b/.test(q)) return "time";
  if (/^(when|by when|until when|(on |by )?(what|which) (day|date))\b/.test(q)) return "date";
  if (/\b(phone|telephone|mobile)\b/.test(q)) return "phone";
  if (/^how (much|many|long|old|far)\b/.test(q)) return "amount";
  if (/^where\b|\baddress\b/.test(q)) return "address";
  return "text";
}

/** How many of the question's key words a piece of text shares. */
function overlap(text: string, keys: readonly string[]): number {
  const stems = new Set(stemsOf(text));
  return keys.filter((key) => stems.has(key)).length;
}

const enough = (shared: number, keys: readonly string[]) => keys.length > 0 && shared >= Math.min(2, keys.length);

const PHONE_RE = /\+?\d[\d\s()-]{6,}\d/g;
const ADDRESS_RE = /(?<![\p{L}\d])\d+[a-z]?\s+\p{Lu}[\p{L}'’-]+(?:\s+\p{Lu}[\p{L}'’-]+){0,3}/gu;

function blankSpans(text: string, spans: ReadonlyArray<{ start: number; end: number }>): string {
  let out = text;
  for (const span of spans) out = out.slice(0, span.start) + " ".repeat(span.end - span.start) + out.slice(span.end);
  return out;
}

/** The first value of the wanted type in a sentence, as it is written there; null when there is none. */
function valueIn(sentence: string, wanted: Wanted, question: string, retry: boolean): string | null {
  switch (wanted) {
    case "date": {
      const date = findDates(sentence, ANY_DAY)[0];
      if (date) return date.text;
      // "When does the coach leave?" may be answered by a time.
      return findTimes(sentence)[0]?.text ?? null;
    }
    case "time":
      return findTimes(blankSpans(sentence, findDates(sentence, ANY_DAY)))[0]?.text ?? null;
    case "phone": {
      for (const match of sentence.matchAll(PHONE_RE)) {
        if (match[0].replace(/\D/g, "").length >= 7) return match[0].trim();
      }
      return null;
    }
    case "amount": {
      const hit = scan(sentence, ANY_DAY).numbers[0];
      if (!hit) return null;
      let start = hit.start;
      let end = hit.end;
      if (/[£$€]/.test(sentence[start - 1] ?? "")) start -= 1;
      const unit = /^(\s?%|\s+[\p{L}]+)/u.exec(sentence.slice(end));
      const wantsUnit = /^how (many|long|old|far)\b/i.test(question.trim());
      if (unit && (wantsUnit || /^\s*(%|pounds?|euros?|dollars?|pence|p)$/i.test(unit[0]))) end += unit[0].length;
      return sentence.slice(start, end).trim();
    }
    case "address": {
      const clear = blankSpans(sentence, findDates(sentence, ANY_DAY));
      const match = [...clear.matchAll(ADDRESS_RE)][0];
      if (!match) return null;
      const from = match.index ?? 0;
      // The slip: the first time round it reads on to the end of the sentence.
      return retry ? match[0].trim() : sentence.slice(from).replace(/[.!?…]+$/, "").trim();
    }
    default:
      return null;
  }
}

const LEAD_IN = /^(?:is|are|was|were|will be|will|should|must|can|to be|to|be|at|on|in|by|still|now|then)\s+/i;

/** For a "what" question: the words after the last key word of the sentence. */
function phraseAfterKeys(sentence: string, keys: readonly string[], retry: boolean): string | null {
  let cut = -1;
  for (const match of sentence.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’]*/gu)) {
    const stems = stemsOf(match[0]);
    if (stems.some((stem) => keys.includes(stem))) cut = (match.index ?? 0) + match[0].length;
  }
  if (cut < 0) return null;
  let rest = sentence.slice(cut).replace(/^[\s,:;–—-]+/, "");
  while (LEAD_IN.test(rest)) rest = rest.replace(LEAD_IN, "");
  rest = rest.replace(/[.!?…]+$/, "").trim();
  if (!rest) return null;
  // The slip: the first time round it answers with the rest of the sentence.
  if (!retry) return rest;
  const short = rest.split(/[,;:]|\s+(?:and|or|but|as|because|so|with|which|that)\s+|\s[–—-]\s/)[0] ?? rest;
  return short.trim().split(/\s+/).slice(0, 5).join(" ");
}

/** One reading of a value question. */
export function readValue(input: ReadInput): string {
  const keys = keyStems(input.question);
  const wanted = wantedBy(input.question);
  const retry = input.retry === true;
  const sentences = sentencesOf(input.snippet);

  if (wanted !== "text") {
    let best: { value: string; shared: number } | null = null;
    const found: string[] = [];
    for (const sentence of sentences) {
      const value = valueIn(sentence, wanted, input.question, retry);
      if (!value) continue;
      found.push(value);
      const shared = overlap(sentence, keys);
      // The slip: a tie goes to the sentence read first.
      if (enough(shared, keys) && (!best || shared > best.shared)) best = { value, shared };
    }
    if (best) return best.value;
    // A question with no key words of its own ("When is it?"): the only such value in sight.
    if (keys.length === 0 && found.length === 1) return found[0] ?? "not stated";
    if (wanted !== "address") return "not stated";
  }

  let best: { sentence: string; shared: number } | null = null;
  for (const sentence of sentences) {
    const shared = overlap(sentence, keys);
    if (enough(shared, keys) && (!best || shared > best.shared)) best = { sentence, shared };
  }
  if (!best) return "not stated";
  return phraseAfterKeys(best.sentence, keys, retry) ?? "not stated";
}

const NEGATION = /\b(?:not|no|never|without|cannot|neither|nor|none|nobody)\b|n['’]t\b/i;
const RESTATED = /\b(?:whether|asked if|asking if|wonder(?:ed|ing)? if)\b|\?\s*$/i;

function clausesOf(snippet: string): string[] {
  return sentencesOf(snippet)
    .flatMap((sentence) => sentence.split(/:\s+|;\s*|\s[–—-]\s|,?\s+but\s+/))
    .map((clause) => clause.trim())
    .filter(Boolean);
}

/** One reading of a yes or no question: the clause that matches best, and whether it says "not". */
export function readYesNo(input: ReadInput): string {
  const keys = keyStems(input.question);
  const candidates = clausesOf(input.snippet)
    .map((clause) => ({ clause, shared: overlap(clause, keys) }))
    .filter((candidate) => enough(candidate.shared, keys));
  if (candidates.length === 0) return "not stated";
  const statements = candidates.filter((candidate) => !RESTATED.test(candidate.clause));
  // The slip: when the text only repeats the question, it takes that for a yes.
  if (statements.length === 0) return "yes";
  let best = statements[0]!;
  for (const candidate of statements) if (candidate.shared > best.shared) best = candidate;
  return NEGATION.test(best.clause) ? "no" : "yes";
}

const VERBS = [
  "open", "reopen", "close", "start", "begin", "end", "finish", "cost", "leave", "depart", "return", "arrive",
  "go", "come", "need", "bring", "pay", "meet", "move", "happen", "take", "run", "last", "stop", "shut", "wear",
  "sign", "send", "call", "get", "apply", "change", "collect", "expire", "reply", "register", "book", "park",
];

const TAILS = /\s(due|off|on|closed|open|back|over|needed|required|available|expected|happening|taking place|starting|ending|cancelled|away|out)$/i;

function third(verb: string): string {
  if (/(?:s|sh|ch|x|z|o)$/i.test(verb)) return `${verb}es`;
  if (/[^aeiou]y$/i.test(verb)) return `${verb.slice(0, -1)}ies`;
  return `${verb}s`;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function linkFor(wh: string, answer: string): string {
  const w = wh.toLowerCase();
  if (w.startsWith("what time")) return "at ";
  if (w.startsWith("by when")) return "by ";
  if (w.startsWith("when") || /(day|date)$/.test(w)) return findDates(answer, ANY_DAY).length > 0 ? "on " : "at ";
  if (w.startsWith("how long")) return "for ";
  if (w.startsWith("where")) return "at ";
  return "";
}

/** "the pool not open" without its "not", and whether it had one: the "not" belongs after the helping verb. */
function takeNot(text: string): [string, boolean] {
  const out = text.replace(/\s+not\b/i, "");
  return [out, out !== text];
}

/** A question and its answer as one plain sentence. Unknown shapes become "question: answer." */
export function statementFor(question: string, answer: string): string {
  const q = question.trim().replace(/\?+$/, "").trim();
  const a = answer.trim().replace(/[.!]+$/, "");

  const be = /^(what|who|which) (is|are|was|were|will be) (.+)$/i.exec(q);
  if (be) return `${capital(be[3]!)} ${be[2]!.toLowerCase()} ${a}.`;

  const state = /^(when|what time|how long|how much|how many|where|(?:on |by )?what (?:day|date)|by when) (is|are|will be) (.+)$/i.exec(q);
  if (state) {
    const link = linkFor(state[1]!, a);
    const [rest, negated] = takeNot(state[3]!);
    const helper = state[2]!.toLowerCase();
    const aux = negated ? (helper === "will be" ? "will not be" : `${helper} not`) : helper;
    const tail = TAILS.exec(rest);
    if (tail) return `${capital(rest.slice(0, tail.index))} ${aux} ${tail[1]!.toLowerCase()} ${link}${a}.`;
    return `${capital(rest)} ${aux} ${link}${a}.`;
  }

  const act = /^(when|what time|how long|how much|where|what|who|(?:on |by )?what (?:day|date)|by when) (does|do|will|can|should|must) (.+)$/i.exec(q);
  if (act) {
    const [rest, negated] = takeNot(act[3]!);
    const words = rest.split(/\s+/);
    const at = words.findIndex((word, index) => index > 0 && VERBS.includes(word.toLowerCase()));
    if (at > 0) {
      const aux = act[2]!.toLowerCase();
      const subject = capital(words.slice(0, at).join(" "));
      const verb = words[at]!.toLowerCase();
      const tail = words.slice(at + 1).join(" ");
      const said = negated ? `${aux} not ${verb}` : aux === "does" ? third(verb) : aux === "do" ? verb : `${aux} ${verb}`;
      const link = /\b(from|to|at|in|on)$/i.test(tail) ? "" : linkFor(act[1]!, a);
      return `${subject} ${said}${tail ? ` ${tail}` : ""} ${link}${a}.`;
    }
  }
  return `${q}: ${a}.`;
}

/** The top lines: one plain sentence for each fact. */
export function rewriteLines(input: RewriteInput): string {
  const lines = input.facts.map((fact) => statementFor(fact.question, fact.answer));
  // The slip: asked for a line for every fact, it stops after two until told what is missing.
  return (input.problem ? lines : lines.slice(0, 2)).join("\n");
}

export const brain: ScriptedBrain = {
  task(request) {
    switch (request.task) {
      case "read":
        return readValue(request.input as ReadInput);
      case "read-yesno":
        return readYesNo(request.input as ReadInput);
      case "rewrite":
        return rewriteLines(request.input as RewriteInput);
      default:
        throw new Error(`No scripted reply for "${request.task}".`);
    }
  },
};
