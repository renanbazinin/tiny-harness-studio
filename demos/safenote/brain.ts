/**
 * SafeNote's scripted brain: a stand-in for a small model, used when no model is loaded.
 *
 * It works from the request alone, the way a model would: the sentence, the candidates it is shown
 * and the places on the list. It picks the candidate that shares the most words with the sentence,
 * says "none" when no candidate shares a word (or when the sentence is a remark about what
 * happened, or about what the writer will do, and the candidate is a request), and copies details
 * out of the sentence with a few patterns. It does not know the phrasebook's key words, the
 * calendar, or any expected answer.
 *
 * It has two fixed bad habits, of a kind a small model could have (neither was observed in a real
 * model here), so the page can show code catching them:
 *
 * 1. For a sentence about nuts it first answers with a label of its own ("allergy warning")
 *    in place of a name from the list.
 * 2. For "this Thursday" it first tries to be helpful and writes a full date it cannot know
 *    ("Thursday, 12 March").
 *
 * When code refuses a reply and asks again, it answers properly. It can also be plainly wrong:
 * matching by shared words, it picks "send money" for "Do not send money". Code refuses that too.
 */
import type { ScriptedBrain } from "../kit/index.js";
import { RETRY_MARK, wordsOf, type MatchInput, type SlotsInput } from "./logic.js";

/** Words that carry no meaning of their own for matching. Day words are details, not meaning. */
const STOP = new Set(
  wordsOf(
    [
      "a an the to of for in on at by is are was were be been will and or it this that there here",
      "your our my we you us they their his her them do does did not no have has had need needs",
      "please send bring child children kid kids with from as so if then than very just also all",
      "today tonight tomorrow yesterday monday tuesday wednesday thursday friday saturday sunday week time next last",
      "bit little lot really quite some any more one day",
    ].join(" "),
  ),
);

/** A few words a small model knows mean the same thing. */
const SAME = new Map<string, string>(
  (
    [
      ["slip", "form"],
      ["permission", "form"],
      ["consent", "form"],
      ["signature", "sign"],
      ["sandwich", "lunch"],
      ["peanut", "nut"],
      ["kit", "sport"],
      ["trainer", "sport"],
      ["sneaker", "sport"],
      ["pe", "sport"],
      ["gym", "sport"],
      ["excursion", "trip"],
      ["collect", "pick"],
      ["pickup", "pick"],
      ["cash", "money"],
      ["fee", "money"],
      ["payment", "money"],
      ["sick", "unwell"],
      ["ill", "unwell"],
      ["fever", "unwell"],
      ["great", "well"],
      ["excellent", "well"],
      ["wonderful", "well"],
      ["fantastic", "well"],
      ["brilliant", "well"],
      ["proud", "well"],
      ["fasting", "food"],
      ["gate", "school"],
      ["fell", "hurt"],
      ["bump", "hurt"],
      ["tardy", "late"],
      ["phone", "call"],
      ["ring", "call"],
      ["contact", "call"],
      ["checkup", "appointment"],
      ["eat", "food"],
      ["breakfast", "food"],
      ["jab", "vaccination"],
      ["vaccine", "vaccination"],
      ["plumber", "repair"],
      ["electrician", "repair"],
      ["picture", "photo"],
      ["hi", "hello"],
      ["dear", "hello"],
      ["cancel", "cancelled"],
    ] as const
  ).map(([from, to]) => [wordsOf(from)[0]!, wordsOf(to)[0]!]),
);

/** Verbs of a remark about what happened, as opposed to a request. */
const REPORT = [
  "lost",
  "said",
  "told",
  "forgot",
  "broke",
  "took",
  "saw",
  "went",
  "ate",
  "thinks",
  "thought",
  "liked",
  "loved",
  "received",
  "got",
  "paid",
  "collected",
  "raised",
  "found",
].map((verb) => wordsOf(verb)[0]!);

/** The writer speaking of what they will do themselves: "I'll call you", "we will send it". */
const SELF = /\b(?:i|we)(?:['’]ll|['’]d|\s+will|\s+would|\s+shall)\b/i;

/** Everyday verbs: too common to carry a match, enough to break a tie. */
const WEAK = ["send", "bring", "return", "pay", "come"].map((verb) => wordsOf(verb)[0]!);

function meaning(text: string): Set<string> {
  const out = new Set<string>();
  for (const word of wordsOf(text)) {
    if (STOP.has(word) || /^\d+$/.test(word)) continue;
    out.add(SAME.get(word) ?? word);
  }
  return out;
}

const WEEKDAY = "sunday|monday|tuesday|wednesday|thursday|friday|saturday";
const MONTH = "january|february|march|april|may|june|july|august|september|october|november|december";
const MONEY_AFTER = new RegExp(String.raw`[$₪€£]\s?(\d+(?:[.,]\d{1,2})?)`);
const MONEY_BEFORE = new RegExp(String.raw`(\d+(?:[.,]\d{1,2})?)\s?(?:dollars?|shekels?|euros?|pounds?|nis|[$₪€£])`, "i");

const isRetry = (prompt: string) => prompt.includes(RETRY_MARK);

/** The name code refused last time, read from the retry line, so the brain does not repeat it. */
function refusedName(prompt: string, names: readonly string[]): string | null {
  const line = prompt.slice(prompt.indexOf(RETRY_MARK));
  return names.find((name) => line.includes(`"${name}"`)) ?? null;
}

function matchReply(input: MatchInput, prompt: string): string {
  const retry = isRetry(prompt);
  const sentence = meaning(input.sentence);
  // Bad habit 1: a label of its own for a sentence about nuts.
  if (!retry && sentence.has("nut")) return "allergy warning";

  const hasMoney = MONEY_AFTER.test(input.sentence) || MONEY_BEFORE.test(input.sentence);
  const hasTime = /\d\s*(?:[ap]\.?m\b|:\d{2})|\b(?:at|by)\s+\d{1,2}\b/i.test(input.sentence);
  const refused = retry ? refusedName(prompt, input.candidates.map((candidate) => candidate.name)) : null;

  const said = wordsOf(input.sentence);
  const verbs = WEAK.filter((verb) => said.includes(verb));
  // "Dana lost her hat" tells what happened, and "I'll call you" what the writer will do.
  // Neither asks the family for anything. A part of a longer sentence that has no request of
  // its own is read in its place: in "Dana lost her hat and her water bottle", the bottle was
  // lost too.
  const own = verbs.length > 0 || /^\s*please\b/i.test(input.sentence);
  const around = own ? input.sentence : (input.whole ?? input.sentence);
  const told = wordsOf(around);
  const report = REPORT.some((verb) => told.includes(verb)) || SELF.test(around);
  let best: { name: string; score: number } | null = null;
  for (const candidate of input.candidates) {
    if (candidate.name === refused) continue;
    if (report && candidate.text.startsWith("Please")) continue;
    const text = `${candidate.name} ${candidate.text.replace(/\([a-z]+\)/g, " ")}`;
    const words = meaning(text);
    let shared = 0;
    for (const word of sentence) if (words.has(word)) shared += 1;
    // An amount of money in the sentence speaks for a phrase that has an amount.
    if (hasMoney && candidate.slots.includes("amount")) shared += 2;
    // No word of meaning in common: not this one. If that holds for all, the answer is "none".
    if (shared === 0) continue;
    // Small things break a tie: the same verb, a time for a phrase that holds one.
    const sameVerb = verbs.some((verb) => wordsOf(text).includes(verb)) ? 0.25 : 0;
    const score = shared + sameVerb + (hasTime && candidate.slots.includes("time") ? 0.5 : 0);
    if (!best || score > best.score) best = { name: candidate.name, score };
  }
  return best ? best.name : "none";
}

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

function readDay(sentence: string, retry: boolean): string | null {
  const thisDay = new RegExp(String.raw`\bthis\s+(${WEEKDAY})\b`, "i").exec(sentence);
  // Bad habit 2: working out a date for "this Thursday", without knowing what today is.
  if (thisDay && !retry) return `${capital(thisDay[1]!.toLowerCase())}, 12 March`;
  const date =
    new RegExp(String.raw`\b\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:${MONTH})\b`, "i").exec(sentence) ??
    new RegExp(String.raw`\b(?:${MONTH})\s+\d{1,2}(?:st|nd|rd|th)?\b`, "i").exec(sentence);
  // "Only 2 may come" is not the second of May: "may" is a month here only after a word such as "on".
  const modal = date !== null && /\bmay$/i.test(date[0]) && !/\b(?:on|by|before|until|from|of|the)\s+$/i.test(sentence.slice(0, date.index));
  if (date && !modal) return date[0];
  const word = new RegExp(
    String.raw`\b(?:(?:next|last)\s+)?(?:${WEEKDAY}|mon|tues?|wed|thu(?:rs?)?|fri)\b|\b(?:today|tonight|tomorrow|yesterday)\b`,
    "i",
  ).exec(sentence);
  return word ? word[0] : null;
}

function readTime(sentence: string): string | null {
  for (const clock of sentence.matchAll(/\b\d{1,2}[:.]\d{2}(?:\s*[ap]\.?m\b\.?)?|\b\d{1,2}\s*[ap]\.?m\b\.?|\b(?:noon|midday)\b/gi)) {
    // "8.50" on its own is money or a number, not a time.
    if (!/^\d{1,2}\.\d{2}$/.test(clock[0])) return clock[0];
  }
  const hour = /\b(?:at|by|before|until|around|from)\s+(\d{1,2}(?:\.\d{2})?)\b(?!\s*(?:hours?|days?|weeks?|%))/i.exec(sentence);
  return hour ? hour[1]! : null;
}

function readAmount(sentence: string): number | null {
  const marked = MONEY_AFTER.exec(sentence) ?? MONEY_BEFORE.exec(sentence);
  if (marked) return Number.parseFloat(marked[1]!.replace(",", "."));
  // No currency: the first number that is not a clock time.
  const bare = /(?<![:.\d])\b(\d+(?:\.\d{1,2})?)\b(?!\s*(?:[ap]\.?m\b|:\d))/i.exec(sentence);
  return bare ? Number.parseFloat(bare[1]!) : null;
}

function readPlace(sentence: string, places: readonly string[]): string | null {
  const lower = sentence.toLowerCase();
  // A place from the list, when the sentence has its name. The longest name wins.
  const listed = places.filter((place) => lower.includes(place)).sort((a, b) => b.length - a.length)[0];
  if (listed) return listed;
  // Otherwise whatever follows "to the" or "at the", as the sentence has it.
  const after = new RegExp(
    String.raw`\b(?:to|at|in)\s+(?:the\s+)?([a-z][a-z' ]*?)(?=\s+(?:this|next|on|by|at|for|from|until|before|${WEEKDAY}|today|tomorrow)\b|\s*[,.;!?]|\s*$)`,
    "i",
  ).exec(sentence);
  const words = after?.[1]?.trim().split(/\s+/) ?? [];
  if (words.length === 0 || words.length > 3) return null;
  const text = words.join(" ").toLowerCase();
  return /^(?:school|home|class|us|you|all|your)\b/.test(text) ? null : text;
}

function slotsReply(input: SlotsInput, prompt: string): string {
  const retry = isRetry(prompt);
  const form: Record<string, string | number | null> = {};
  for (const slot of input.slots) {
    if (slot === "place") form.place = readPlace(input.sentence, input.places);
    else if (slot === "day") form.day = readDay(input.sentence, retry);
    else if (slot === "time") form.time = readTime(input.sentence);
    else form.amount = readAmount(input.sentence);
  }
  return JSON.stringify(form).replace(/":/g, '": ').replace(/,"/g, ', "');
}

export const brain: ScriptedBrain = {
  task(request) {
    switch (request.task) {
      case "match":
        return matchReply(request.input as MatchInput, request.prompt);
      case "slots":
        return slotsReply(request.input as SlotsInput, request.prompt);
      default:
        throw new Error(`No scripted reply for "${request.task}".`);
    }
  },
};
