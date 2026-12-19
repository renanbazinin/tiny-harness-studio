/**
 * Say It For Me: everything that must be right.
 *
 * The model has one small job: turn a few entered words and an intent into one short sentence. It
 * is asked three times, for three different sentences. Everything else is here, in code:
 *
 * - every entered word must be in the sentence (compared by word form: call, calls, called);
 * - the sentence may not hold a name, a person by role (wife, nurse), a number (in any script's
 *   digits), a clock time, a day or time word, or a negation that the person did not enter;
 * - the NOT switch is checked, not hoped for: on means exactly one negation is there, off means
 *   none, and a word that turns the meaning around without a "not" (stop, cancel, unless, hardly)
 *   is refused unless the person entered it;
 * - Ask must be a question and Tell must not be one;
 * - a sentence may add at most a few words of its own (none in another alphabet), may not copy the
 *   prompt's example, may not talk about itself ("this sentence uses all the words") and may not
 *   repeat an option already offered.
 *
 * A sentence that fails is asked for again (three tries in all for each option); after that the
 * option stays empty. The person's own words, joined by code, can always be said instead.
 *
 * No React, no DOM, no clock: "now" is always an argument.
 *
 * The check is a word filter: word lists and a few patterns. It does not understand a sentence.
 * What it cannot do, and the page says so (data.ts holds a sentence for each that passes it):
 * - It cannot tell who does what ("call Maya" or "Maya calls"). That is why three options are
 *   offered and the person chooses.
 * - It cannot judge tone, and it cannot catch a wrong meaning that is made only from the person's
 *   own words and small joining words ("Maya is a pain in the leg").
 * - It works from word lists, so it cannot know every name. A name is found when it is on the card,
 *   is a common first name (in any case), has a capital inside a sentence, or opens a sentence
 *   before a comma, "and", "'s" or a verb such as "will" or "has" ("Zoltan will", "Zoltan, call",
 *   "Zoltan's leg"). An unknown name written without a capital, or one that opens a sentence before
 *   any other word ("Zoltan calls Maya"), looks like any other added word: it is counted and shown
 *   as added, not refused.
 * - A sentence may add up to `MAX_ADDED` words of its own. An added word is refused only when a list
 *   or a pattern finds it; any other ("medication", "doubt") is counted and shown as added.
 * - With NOT on it checks that one negation is there, not what it negates.
 * - The word "one" is not treated as a number, because it is also a pronoun ("the other one").
 * - The lists are English. A sentence in another language is not checked in any useful way.
 */
import type { Engine, TaskRequest } from "../kit/index.js";

/* ------------------------------------------------------------------ the entry */

export type Intent = "tell" | "ask" | "want";

export const INTENTS: readonly { id: Intent; label: string; line: string }[] = [
  { id: "tell", label: "Tell", line: "They are telling something, so do not write a question." },
  { id: "ask", label: "Ask", line: "They are asking a question, so end with a question mark." },
  { id: "want", label: "Want", line: "They want something." },
];

/** The most words one message holds. */
export const MAX_WORDS = 6;
/** How many sentences are offered. */
export const OPTIONS = 3;
/** Tries for one option: the first, and at most two more. */
export const MAX_TRIES = 3;
/** The most words of its own a sentence may add (small joining words are not counted). */
export const MAX_ADDED = 3;
export const MAX_SENTENCE_WORDS = 20;
export const MAX_SENTENCES = 2;

/** What the person entered: the only content a sentence may have. */
export type Entry = {
  words: readonly string[];
  intent: Intent;
  not: boolean;
  /** Every name on the "about me" card, one word each. A name that was not entered may not appear. */
  cardNames: readonly string[];
};

/* ------------------------------------------------------------------ words */

export type Token = {
  text: string;
  /** Lower case, with a plain apostrophe. */
  lower: string;
  start: number;
  end: number;
  /** True for the first word of the text and for a word that follows a full stop, "!" or "?". */
  first: boolean;
};

/**
 * Numbers are any script's digits and number signs (5, ５, ٥, ½), not only 0 to 9: a digit the
 * tokenizer skipped would be a digit the check never saw.
 */
const TOKEN = /\p{N}+(?:[:.]\p{N}+)*|\p{L}+(?:['’]\p{L}+)*/gu;

/** Every apostrophe a model may write, as the plain one: "don’t" and "donʼt" are "don't". */
const plainApostrophe = (text: string) => text.replace(/[’ʼ‘‛´′＇]/g, "'");

const startsWithNumber = (text: string) => /^\p{N}/u.test(text);

/** Titles whose full stop ends no sentence: "Dr. Smith" is two words of one sentence. */
const TITLES = "Dr|Mr|Mrs|Ms|St|Prof";
const AFTER_TITLE = new RegExp(`(?:^|[^\\p{L}])(?:${TITLES})\\.$`, "u");

/** The words and numbers of a text, in order. "5pm" is two tokens; "don't" and "17:30" are one. */
export function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  for (const match of text.matchAll(TOKEN)) {
    const start = match.index ?? 0;
    const before = text.slice(0, start).replace(/["'“”‘’(\[\s]+$/u, "");
    tokens.push({
      text: match[0],
      lower: plainApostrophe(match[0].toLowerCase()),
      start,
      end: start + match[0].length,
      // After "Dr." the next word is not a first word, so its capital still counts as a name's.
      first: before === "" || (/[.!?]$/.test(before) && !AFTER_TITLE.test(before)),
    });
  }
  return tokens;
}

/** Past and plural forms that no rule finds. */
const IRREGULAR = new Map(
  Object.entries({
    ate: "eat",
    eaten: "eat",
    drank: "drink",
    drunk: "drink",
    slept: "sleep",
    went: "go",
    gone: "go",
    goes: "go",
    does: "do",
    came: "come",
    took: "take",
    taken: "take",
    gave: "give",
    given: "give",
    saw: "see",
    seen: "see",
    told: "tell",
    brought: "bring",
    bought: "buy",
    felt: "feel",
    fell: "fall",
    got: "get",
    sat: "sit",
    ran: "run",
    woke: "wake",
    found: "find",
    feet: "foot",
    teeth: "tooth",
    children: "child",
    men: "man",
    women: "woman",
    doctor: "dr",
  }),
);

const KEEP_ING = new Set(["morning", "evening", "nothing", "something", "anything", "everything", "during"]);
const VOWEL = /[aeiouy]/;

/**
 * The forms a word is compared by: itself, its singular, and its stem without "-ing" or "-ed"
 * ("calling" gives calling, call; "tired" gives tired, tir, tire). Two words are the same word
 * when they share a form.
 */
export function wordForms(word: string): string[] {
  const lower = plainApostrophe(word.toLowerCase()).replace(/'s$|'$/, "");
  const forms = new Set<string>([lower]);
  const irregular = IRREGULAR.get(lower);
  if (irregular) forms.add(irregular);

  let base = lower;
  if (lower.length > 4 && lower.endsWith("ies")) {
    base = `${lower.slice(0, -3)}y`;
    // cookies, movies: the singular ends in "ie".
    forms.add(lower.slice(0, -1));
  } else if (lower.length > 4 && /(?:ch|sh|ss|x|z)es$/.test(lower)) base = lower.slice(0, -2);
  else if (lower.length > 3 && lower.endsWith("s") && !/(?:ss|us|is)$/.test(lower)) base = lower.slice(0, -1);
  forms.add(base);

  if (!KEEP_ING.has(base)) {
    let cut: string | null = null;
    if (base.length > 4 && base.endsWith("ing") && VOWEL.test(base.slice(0, -3))) cut = base.slice(0, -3);
    else if (base.length > 3 && base.endsWith("ed") && !base.endsWith("eed") && VOWEL.test(base.slice(0, -2))) {
      cut = base.slice(0, -2);
    }
    if (cut) {
      forms.add(cut);
      forms.add(`${cut}e`);
      const last = cut[cut.length - 1] ?? "";
      // running, stopped: one of the doubled letters belongs to the ending.
      if (cut.length > 2 && last === cut[cut.length - 2] && !VOWEL.test(last)) forms.add(cut.slice(0, -1));
      // tried, worried.
      if (last === "i") forms.add(`${cut.slice(0, -1)}y`);
    }
  }
  if (base.length > 5 && base.endsWith("ful")) forms.add(base.slice(0, -3));
  return [...forms];
}

export function sameWord(a: string, b: string): boolean {
  const other = new Set(wordForms(b));
  return wordForms(a).some((form) => other.has(form));
}

const NEGATIONS = new Set([
  "not",
  "no",
  "never",
  "none",
  "nobody",
  "nothing",
  "nowhere",
  "neither",
  "nor",
  "without",
  "cannot",
  "noone",
  "nope",
  "nah",
  "nay",
  "non",
  "dont",
  "cant",
  "wont",
  "didnt",
  "isnt",
  "doesnt",
  "wasnt",
  "arent",
  "couldnt",
  "shouldnt",
  "wouldnt",
  "aint",
  "havent",
  "hasnt",
  "hadnt",
  "werent",
  "mustnt",
  "neednt",
  "shant",
  "mightnt",
]);

/** True for a word that turns a sentence around: not, no, never, don't, cannot, without. */
export function isNegation(word: string): boolean {
  const lower = plainApostrophe(word.toLowerCase());
  return NEGATIONS.has(lower) || lower.endsWith("n't");
}

/**
 * Words that turn a sentence around with no "not" in them: "I want Maya to stop calling". They are
 * ordinary words, so the person may enter them (stop is on the board); a sentence may not add them.
 */
const REVERSERS = new Set(
  (
    "stop avoid cancel refuse reject decline unless except hardly barely rarely seldom scarcely against " +
    "instead unable quit forbid prevent deny hate dislike disagree skip forget forgot forgotten ignore " +
    "gone impossible unnecessary unwanted unwilling"
  ).split(" "),
);

/**
 * People by what they are to the speaker. "Ask the nurse" or "my wife" brings a person into the
 * sentence as surely as a name does, so these are refused too unless the person entered them.
 */
const PERSON_WORDS = new Set(
  (
    "wife husband partner son daughter grandson granddaughter grandchild child kid baby brother sister " +
    "mother father mum mom mummy mommy dad daddy parent grandma grandpa grandmother grandfather aunt uncle " +
    "cousin niece nephew family friend neighbour neighbor girlfriend boyfriend boss doctor nurse carer " +
    "caregiver therapist physiotherapist"
  ).split(" "),
);

const NUMBER_WORDS = new Set(
  (
    "zero two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen " +
    "seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand " +
    "million once twice thrice half quarter dozen couple several both double first second third"
  ).split(" "),
);

const DAY_WORDS = new Set(
  (
    "monday tuesday wednesday thursday friday saturday sunday january february march april june july " +
    "august september october november december today tonight tomorrow yesterday weekend weekday morning " +
    "afternoon evening night day week fortnight month year hour minute daily nightly hourly weekly monthly " +
    "yearly now soon sooner later early earlier late immediately always often sometimes"
  ).split(" "),
);

const CLOCK_WORDS = new Set(["o'clock", "oclock", "noon", "midnight", "midday", "pm"]);

/**
 * Small joining words, and a few everyday verbs that the intents need ("want", "need", "get"): a
 * sentence may use as many as it needs, and they are not marked. Every other word that the person
 * did not enter counts as a word the model added, and is shown as such. "Yes" and "okay" are not
 * here: like "no", they are an answer, so an added one is counted and shown.
 */
const GLUE = new Set(
  (
    "a an the i me my mine myself you your yours yourself he him his she her hers it its we us our ours " +
    "they them their this that these those there here am is are was were be been being do does did " +
    "doing have has had having will would shall should can could may might must to of in on at for with " +
    "about from by into onto up down out over off and or but so because if as than then when where what " +
    "who whom whose why how which while please want wants wanted need needs needed like likes get gets " +
    "got getting let lets make makes made going feel feels feeling some any bit little just also all " +
    "thank thanks sorry oh hello hi " +
    "i'm i'll i've i'd it's that's there's let's you're we're they're he's she's what's who's where's"
  ).split(" "),
);

/**
 * Answers a sentence may open with. They are not joining words, so an added one is counted and
 * shown as added; they are not names either, whatever their capital.
 */
const ANSWERS = new Set(["yes", "ok", "okay"]);

/** First names the check knows without a card. Names that are also everyday words are left out. */
const COMMON_NAMES = new Set(
  (
    "james john robert michael david richard joseph thomas charles daniel matthew anthony steven andrew " +
    "kevin brian george edward peter henry samuel sam tom tim jim joe mike steve chris alex adam noah " +
    "liam ethan lucas oliver harry simon martin ben leo dan mary patricia jennifer linda elizabeth " +
    "barbara susan jessica sarah karen nancy lisa betty margaret sandra emily emma anna maria laura " +
    "alice julia sophie helen kate lucy jane sara rachel hannah ruth maya olivia amelia chloe ella nina " +
    "lena eva"
  ).split(" "),
);

const I_FORMS = new Set(["i", "i'm", "i'll", "i've", "i'd"]);

/** Words a reply uses when it talks about its task instead of doing it. */
const META_WORDS = new Set(["sentence", "word", "keyword", "example", "prompt", "instruction"]);

/** The words of the prompt's example. A sentence that holds one of them has copied the example. */
export const EXAMPLE_WORDS: readonly string[] = ["window", "open", "cold"];

/**
 * The worked example, for each intent and each of the three options: plain, and with NOT on. Each
 * begins the way that option is asked to begin (see `openerFor`), so the example and the "Start the
 * sentence with" line never pull a small model two ways.
 */
const EXAMPLES: Record<Intent, readonly (readonly [string, string])[]> = {
  want: [
    ["I want the window open, I am cold.", "I do not want the window open, I am cold."],
    ["Please open the window, I am cold.", "Please do not open the window, I am cold."],
    ["Can you open the window? I am cold.", "Can you not open the window? I am cold."],
  ],
  ask: [
    ["Can you open the window? I am cold.", "Can you not open the window? I am cold."],
    ["Will you open the window? I am cold.", "Will you not open the window? I am cold."],
    ["Should I open the window? I am cold.", "Should I not open the window? I am cold."],
  ],
  tell: [
    ["I am cold and the window is open.", "I am cold and the window is not open."],
    ["My window is open and I am cold.", "My window is not open and I am cold."],
    ["The window is open and I am cold.", "The window is not open and I am cold."],
  ],
};

/** The example a request for this option shows. */
export function exampleFor(entry: Pick<Entry, "intent" | "not">, slot: number): string {
  const options = EXAMPLES[entry.intent];
  return (options[slot] ?? options[0]!)[entry.not ? 1 : 0];
}

/* ------------------------------------------------------------------ entering words */

/** A typed word made safe to keep: at most three words, letters and digits only between spaces. */
export function cleanWord(raw: string): string {
  return tokenize(raw.slice(0, 60))
    .slice(0, 3)
    .map((token) => token.text)
    .join(" ")
    .slice(0, 28)
    .trim();
}

/** True when two entries are the same word or words ("Call" and "calls"). */
export function sameEntry(a: string, b: string): boolean {
  const left = tokenize(a);
  const right = tokenize(b);
  return (
    left.length > 0 &&
    left.length === right.length &&
    left.every((token, index) => sameWord(token.lower, right[index]!.lower))
  );
}

export type AddOutcome = "added" | "empty" | "duplicate" | "full" | "negation";

/**
 * Adds one word to the message. A negation ("not", "never", "don't") is never added as a word:
 * `not` says that one was typed, and the page turns the NOT switch on instead. "not now" adds
 * "now"; "not" alone adds nothing, and its outcome is "negation".
 *
 * `known` holds the words that already have a spelling (the board, the words added before): a
 * typed "maya" becomes their "Maya", so that one person is never two words.
 */
export function addWord(
  words: readonly string[],
  raw: string,
  known: Iterable<string> = [],
): { words: string[]; outcome: AddOutcome; word: string; not: boolean } {
  const typed = cleanWord(raw);
  const kept = [...words];
  if (!typed) return { words: kept, outcome: "empty", word: typed, not: false };
  const parts = tokenize(typed);
  const rest = parts.filter((token) => !isNegation(token.lower));
  const not = rest.length < parts.length;
  if (rest.length === 0) return { words: kept, outcome: "negation", word: typed, not };
  const plain = not ? rest.map((token) => token.text).join(" ") : typed;
  let word = plain;
  for (const spelling of known) {
    if (spelling.toLowerCase() === plain.toLowerCase()) {
      word = spelling;
      break;
    }
  }
  if (words.some((have) => sameEntry(have, word))) return { words: kept, outcome: "duplicate", word, not };
  if (words.length >= MAX_WORDS) return { words: kept, outcome: "full", word, not };
  return { words: [...kept, word], outcome: "added", word, not };
}

export function removeWord(words: readonly string[], word: string): string[] {
  return words.filter((have) => have !== word);
}

/** The person's words as they are, joined by code. No model: this can always be said. */
export function plainWords(entry: Pick<Entry, "words" | "intent" | "not">): string {
  if (entry.words.length === 0) return "";
  const joined = entry.words.join(", ");
  const text = entry.not ? `Not: ${joined}` : `${joined.charAt(0).toUpperCase()}${joined.slice(1)}`;
  return `${text}${entry.intent === "ask" ? "?" : "."}`;
}

/* ------------------------------------------------------------------ asking the model */

export const SYSTEM =
  "You help a person who cannot build sentences. They give a few words; you write ONE short sentence " +
  "that they will say aloud, in their own voice (I, me, my). Use every one of their words, spelled as " +
  "given. Add no name, no other person, no number, no clock time and no day that is not in their words. " +
  "Reply with the sentence only.";

const TEMPERATURES = [0.3, 0.6, 0.8] as const;

export type Rule =
  | "empty"
  | "too-long"
  | "not-plain"
  | "missing-word"
  | "name"
  | "person"
  | "number"
  | "clock-time"
  | "day"
  | "negation-added"
  | "negation-missing"
  | "negation-twice"
  | "reversal"
  | "not-a-question"
  | "question"
  | "example-copied"
  | "drift"
  | "duplicate";

export type Problem = {
  rule: Rule;
  /** The words at fault, when there are some. */
  detail: string;
  /** For the person, after "Refused:". */
  reason: string;
  /** For the model, after "Your last sentence was refused:". */
  hint: string;
};

/** What the scripted stand-in is given. A real model sees only the prompt. */
export type SentenceInput = {
  words: string[];
  intent: Intent;
  not: boolean;
  /** 0, 1 or 2: which of the three options. */
  slot: number;
  /** 1 for the first try. */
  attempt: number;
  /** Why the last try was refused. */
  problem: Rule | null;
};

/**
 * How an option is asked to begin. It is only a hint that keeps the three options apart: code does
 * not check it, it checks that the options differ.
 */
export function openerFor(entry: Pick<Entry, "words" | "intent" | "not">, slot: number): string | null {
  if (entry.intent === "want") return [entry.not ? "I do not want" : "I want", "Please", "Can"][slot] ?? null;
  if (entry.intent === "ask") return ["Can", "Will", "Should I"][slot] ?? null;
  if (slot === 0) return "I";
  if (slot === 1) return entry.words.find((word) => /^\p{Lu}\p{Ll}/u.test(word)) ?? "My";
  return null;
}

/** One small job: one sentence for one option. About 200 tokens in (a test keeps it under 260), 48 out at most. */
export function candidateRequest(
  entry: Entry,
  slot: number,
  attempt: number,
  avoid: readonly string[] = [],
  problem: Problem | null = null,
): TaskRequest {
  const intent = INTENTS.find((candidate) => candidate.id === entry.intent) ?? INTENTS[0]!;
  const opener = openerFor(entry, slot);
  const lines = [
    `Their words: ${entry.words.join(", ")}`,
    intent.line,
    entry.not
      ? 'The sentence must be negative: use "not" or "never", one time only.'
      : 'Do not use "not", "no" or "never".',
  ];
  if (opener) lines.push(`Start the sentence with: ${opener}`);
  if (avoid.length > 0) {
    lines.push(`Write a different sentence from: ${avoid.map((sentence) => `"${sentence}"`).join(" ")}`);
  }
  lines.push(`Example for the words ${EXAMPLE_WORDS.join(", ")}: ${exampleFor(entry, slot)}`);
  if (problem) lines.push(`Your last sentence was refused: ${problem.hint}. Write a new one.`);
  lines.push("Sentence:");
  const input: SentenceInput = {
    words: [...entry.words],
    intent: entry.intent,
    not: entry.not,
    slot,
    attempt,
    problem: problem?.rule ?? null,
  };
  return {
    task: "sentence",
    system: SYSTEM,
    prompt: lines.join("\n"),
    input,
    maxOutputTokens: 48,
    temperature: TEMPERATURES[attempt - 1] ?? 0.8,
  };
}

/* ------------------------------------------------------------------ reading the reply */

/**
 * The sentence in a reply: its first line, without a label, a list mark, quotes, markdown or an
 * opening "Sure!". A first line that only announces ("Here is the sentence:") gives way to the next.
 * Nothing the person could have meant is removed here; what is left still has to pass the check.
 */
export function cleanReply(raw: string): string {
  const lines = raw
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  let line = lines[0] ?? "";
  if (/:$/.test(line) && lines[1]) line = lines[1];
  line = line
    .replace(/\*\*|__|`/g, "")
    .replace(/^(?:[-*•]\s+|\d+[.)]\s+)/, "")
    .replace(/^(?:sure|certainly|of course|absolutely|okay|ok)\s*[!.:]\s+/i, "")
    .replace(/^(?:here(?:'s| is) (?:the |your |a |one )?)?(?:sentence|answer|output|reply)\s*:\s*/i, "")
    .replace(/^["“”'‘’\s]+|["“”'‘’\s]+$/g, "");
  return line.replace(/\s+/g, " ").trim();
}

/** A capital at the start and a mark at the end. Code adds these; it never changes a word. */
function finishSentence(text: string, intent: Intent): string {
  const capital = text.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());
  return /[.!?]$/.test(capital) ? capital : `${capital}${intent === "ask" ? "?" : "."}`;
}

function countSentences(text: string): number {
  const plain = text.replace(new RegExp(`\\b(${TITLES})\\.`, "g"), "$1");
  return plain.split(/[.!?]+(?:\s+|$)/).filter((part) => tokenize(part).length > 0).length;
}

/** The sentence as a list of its words, for telling two sentences apart. */
export function sentenceKey(text: string): string {
  return tokenize(text)
    .map((token) => token.lower)
    .join(" ");
}

function quoted(items: readonly string[]): string {
  const marked = items.map((item) => `"${item}"`);
  if (marked.length <= 1) return marked[0] ?? "";
  return `${marked.slice(0, -1).join(", ")} and ${marked[marked.length - 1]}`;
}

function unique(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

type Invention = {
  rule: "name" | "person" | "number" | "clock-time" | "day";
  detail: string;
  span: number;
  /** True when only its capital says that the word is a name: a guess, and the reason says so. */
  guess?: true;
};

/** What kind of invented content the word at `index` is, when the person did not enter it. */
function inventionAt(
  tokens: readonly Token[],
  forms: readonly string[][],
  index: number,
  cardNames: ReadonlySet<string>,
): Invention | null {
  const token = tokens[index]!;
  const next = tokens[index + 1]?.lower;
  const afterNext = tokens[index + 2]?.lower;
  const previous = tokens[index - 1];
  const digits = (candidate: Token | undefined) => candidate !== undefined && startsWithNumber(candidate.text);

  if (digits(token)) {
    if (next === "am" || next === "pm" || next === "o'clock" || next === "oclock") {
      return { rule: "clock-time", detail: `${token.text} ${next}`, span: 2 };
    }
    if ((next === "a" || next === "p") && afterNext === "m") {
      return { rule: "clock-time", detail: `${token.text} ${next}m`, span: 3 };
    }
    if (token.text.includes(":")) return { rule: "clock-time", detail: token.text, span: 1 };
    return { rule: "number", detail: token.text, span: 1 };
  }
  if (CLOCK_WORDS.has(token.lower)) return { rule: "clock-time", detail: token.text, span: 1 };
  // "at 5 am", where the 5 was entered and the "am" was not. "I am" has no number before it.
  if (token.lower === "am" && digits(previous)) return { rule: "clock-time", detail: `${previous!.text} am`, span: 1 };
  if (token.lower === "m" && (previous?.lower === "a" || previous?.lower === "p") && digits(tokens[index - 2])) {
    return { rule: "clock-time", detail: `${previous.lower}m`, span: 1 };
  }
  const own = forms[index]!;
  if (own.some((form) => NUMBER_WORDS.has(form))) return { rule: "number", detail: token.text, span: 1 };
  if (own.some((form) => DAY_WORDS.has(form))) return { rule: "day", detail: token.text, span: 1 };
  // "may" is a joining word ("May I", "I may"). With a capital inside a sentence it is the month.
  if (token.text === "May" && !token.first) return { rule: "day", detail: token.text, span: 1 };
  if (own.some((form) => cardNames.has(form))) return { rule: "name", detail: token.text, span: 1 };
  // A common first name is a name however it is written: "John", "john", "TOM", "Tom's".
  if (COMMON_NAMES.has(own[0]!)) return { rule: "name", detail: token.text, span: 1 };
  if (own.some((form) => PERSON_WORDS.has(form))) return { rule: "person", detail: token.text, span: 1 };

  const capital = /^\p{Lu}/u.test(token.text);
  // "My" or "The" with a stray capital is a slip of the shift key, not a name.
  if (!capital || I_FORMS.has(token.lower) || GLUE.has(token.lower) || ANSWERS.has(token.lower)) return null;
  // "TV", "OK": short all-capital words are not names.
  if (token.text.length <= 3 && token.text === token.text.toUpperCase()) return null;
  // A capital inside a sentence. At the start it proves nothing: see `strangerAt`.
  return token.first ? null : { rule: "name", detail: token.text, span: 1, guess: true };
}

/** Words that follow a subject: "Zoltan will", "Zoltan and I", "Zoltan has". */
const AFTER_SUBJECT = new Set(
  (
    "is are was were am will would shall should can could may might must has have had does do did and or " +
    "wants needs likes says said"
  ).split(" "),
);

/** Ordinary words that open a sentence as its subject and are nobody's name. */
const ANYONE = new Set(
  "something everything anything someone everyone anyone somebody everybody anybody people".split(" "),
);

/**
 * True when the first word of a sentence, which the person did not enter, stands where a name
 * would: before a verb like "will" or "has", before "and", before a comma, or with "'s". The
 * capital of a first word says nothing, so this is what tells "Zoltan will call" from "Bring me tea".
 */
function strangerAt(tokens: readonly Token[], index: number, text: string): boolean {
  const token = tokens[index]!;
  if (!token.first || startsWithNumber(token.text)) return false;
  if (GLUE.has(token.lower) || I_FORMS.has(token.lower) || ANYONE.has(token.lower)) return false;
  if (ANSWERS.has(token.lower)) return false;
  // "TV", "OK".
  if (token.text.length <= 3 && token.text === token.text.toUpperCase()) return false;
  const next = tokens[index + 1];
  const gap = text.slice(token.end, next?.start ?? text.length);
  return /'s$/.test(token.lower) || /^\s*,/.test(gap) || (next !== undefined && AFTER_SUBJECT.has(next.lower));
}

const NO_WORDS = new Set(["no", "nope", "nah", "nay"]);

/**
 * True for a "No" that stands apart from the sentence: "No, I want tea." or "I want tea, no?". It
 * is a negation (so it is refused while NOT is off), but it does not make what follows negative,
 * so it does not count as the "not" that NOT asks for.
 */
function standsApart(tokens: readonly Token[], index: number, text: string): boolean {
  const token = tokens[index]!;
  if (!NO_WORDS.has(token.lower)) return false;
  // A hyphen counts only with a space beside it: "no-one" is one word, and a real negation.
  const after = text.slice(token.end, tokens[index + 1]?.start ?? text.length);
  if (!/^\s*(?:[,.!?;–—]|-\s)/.test(after)) return false;
  const before = text.slice(tokens[index - 1]?.end ?? 0, token.start);
  return token.first || /(?:[,;–—]|\s-)\s*$/.test(before);
}

/** A letter that is not of the Latin alphabet. The page speaks English: another script is a model astray. */
const NOT_LATIN = /[^\p{Script=Latin}\p{N}'’ʼ:.]/u;

export type MarkKind =
  /** One of the person's words: code found it. */
  | "yours"
  /** A small joining word. */
  | "glue"
  /** A word the model added that is allowed, and shown. */
  | "added"
  /** A negation that the NOT switch asked for. */
  | "not"
  /** A word that got the sentence refused. */
  | "refused";

export type Mark = { start: number; end: number; kind: MarkKind };

export type Verdict = {
  ok: boolean;
  /** The reply as a sentence: cleaned, with a capital and an end mark. */
  sentence: string;
  /** Empty when `ok`. The first one is the one shown and sent back to the model. */
  problems: Problem[];
  /** One mark for each word of `sentence`. */
  marks: Mark[];
  /** The words the model added that are not small joining words. */
  added: string[];
  /** How many of the person's entries are in the sentence, and how many there are. */
  found: number;
  total: number;
};

const INVENTION_TEXT: Record<Invention["rule"], { reason: string; hint: string }> = {
  name: { reason: "adds a name you did not enter", hint: "it adds the name" },
  person: { reason: "adds a person you did not enter", hint: "it adds the person" },
  number: { reason: "adds a number you did not enter", hint: "it adds the number" },
  "clock-time": { reason: "adds a clock time you did not enter", hint: "it adds the clock time" },
  day: { reason: "adds a day or time word you did not enter", hint: "it adds the day or time word" },
};

/**
 * The check. `raw` is what the model wrote; `accepted` holds the options already offered. The
 * verdict is `ok` only when no rule is broken.
 */
export function checkCandidate(raw: string, entry: Entry, accepted: readonly string[] = []): Verdict {
  const total = entry.words.length;
  const cleaned = cleanReply(raw);
  if (tokenize(cleaned).length === 0) {
    return {
      ok: false,
      sentence: cleaned,
      problems: [{ rule: "empty", detail: "", reason: "the reply held no sentence", hint: "it held no sentence" }],
      marks: [],
      added: [],
      found: 0,
      total,
    };
  }

  const sentence = finishSentence(cleaned, entry.intent);
  const tokens = tokenize(sentence);
  const forms = tokens.map((token) => wordForms(token.lower));
  const problems: Problem[] = [];

  // Shape: short enough to say.
  if (tokens.length > MAX_SENTENCE_WORDS) {
    problems.push({
      rule: "too-long",
      detail: String(tokens.length),
      reason: `is ${tokens.length} words long; the limit is ${MAX_SENTENCE_WORDS}`,
      hint: `it was too long: use at most ${MAX_SENTENCE_WORDS} words`,
    });
  } else if (countSentences(sentence) > MAX_SENTENCES) {
    problems.push({
      rule: "too-long",
      detail: String(countSentences(sentence)),
      reason: `has ${countSentences(sentence)} sentences; the limit is ${MAX_SENTENCES}`,
      hint: "it was more than one sentence: write one sentence only",
    });
  }

  // A plain sentence: no brackets, quotes, lists or notes to the reader.
  const stray = [...sentence.replace(/\p{N}[:.]\p{N}/gu, "").replace(/[\p{L}\p{N}\s,.!?;'’\-–—]/gu, "")];
  if (stray.length > 0) {
    problems.push({
      rule: "not-plain",
      detail: stray[0]!,
      reason: `is not a plain sentence: it holds the mark ${stray[0]}`,
      hint: "it was not a plain sentence: use no brackets, quotes, lists or notes",
    });
  }

  // Every entered word must be there.
  const matched = tokens.map(() => false);
  const missing: string[] = [];
  for (const word of entry.words) {
    const parts = tokenize(word);
    let whole = parts.length > 0;
    for (const part of parts) {
      const wanted = new Set(wordForms(part.lower));
      let hit = false;
      forms.forEach((own, index) => {
        if (own.some((form) => wanted.has(form))) {
          matched[index] = true;
          hit = true;
        }
      });
      if (!hit) whole = false;
    }
    if (!whole) missing.push(word);
  }
  if (missing.length > 0) {
    const plural = missing.length > 1 ? "s" : "";
    problems.push({
      rule: "missing-word",
      detail: missing.join(", "),
      reason: `leaves out your word${plural} ${quoted(missing)}`,
      hint: `it left out the word${plural} ${quoted(missing)}: use every word, spelled as given`,
    });
  }

  // Nothing may be added that changes what is said.
  const cardNames = new Set(entry.cardNames.map((name) => name.toLowerCase()));
  const exampleForms = new Set(EXAMPLE_WORDS.flatMap((word) => wordForms(word)));
  const wantsNegation =
    entry.not || entry.words.some((word) => tokenize(word).some((token) => isNegation(token.lower)));
  const kinds: MarkKind[] = tokens.map((_, index) => (matched[index] ? "yours" : "glue"));
  const inventions: Invention[] = [];
  const negations: string[] = [];
  const negationAt: number[] = [];
  /** The negations that make the sentence negative: every one but a "No," that stands apart. */
  const negating: string[] = [];
  const foreign: string[] = [];
  const strangers: string[] = [];
  const reversed: string[] = [];
  const copied: string[] = [];
  const meta: string[] = [];
  const added: string[] = [];
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!;
    if (isNegation(token.lower)) {
      negations.push(token.text);
      negationAt.push(index);
      const apart = standsApart(tokens, index, sentence);
      if (!apart) negating.push(token.text);
      kinds[index] = !wantsNegation ? "refused" : apart ? "glue" : "not";
      continue;
    }
    // The person's own words are theirs in any alphabet and any meaning. The rest is checked.
    if (matched[index]) continue;
    if (NOT_LATIN.test(token.text)) {
      kinds[index] = "refused";
      foreign.push(token.text);
      continue;
    }
    const invention = inventionAt(tokens, forms, index, cardNames);
    if (invention) {
      for (let offset = 0; offset < invention.span; offset++) kinds[index + offset] = "refused";
      inventions.push(invention);
      index += invention.span - 1;
      continue;
    }
    if (forms[index]!.some((form) => REVERSERS.has(form))) {
      kinds[index] = "refused";
      reversed.push(token.text);
      continue;
    }
    if (forms[index]!.some((form) => exampleForms.has(form))) {
      kinds[index] = "refused";
      copied.push(token.text);
      continue;
    }
    if (forms[index]!.some((form) => META_WORDS.has(form))) {
      kinds[index] = "refused";
      meta.push(token.text);
      continue;
    }
    if (strangerAt(tokens, index, sentence)) {
      kinds[index] = "refused";
      strangers.push(token.text);
      continue;
    }
    if (!GLUE.has(token.lower)) {
      kinds[index] = "added";
      added.push(token.lower);
    }
  }

  for (const rule of ["name", "person", "number", "clock-time", "day"] as const) {
    const found = inventions.filter((invention) => invention.rule === rule);
    const details = unique(found.map((invention) => invention.detail));
    if (details.length === 0) continue;
    // A capital inside a sentence is a guess at a name ("Phone" with a stray capital is none).
    const guessed = found.every((invention) => invention.guess);
    problems.push({
      rule,
      detail: details.join(", "),
      reason: guessed
        ? `adds a word with a capital (${quoted(details)}), which may be a name you did not enter`
        : `${INVENTION_TEXT[rule].reason} (${quoted(details)})`,
      hint: `${INVENTION_TEXT[rule].hint} ${quoted(details)}, which is not in their words`,
    });
  }

  if (strangers.length > 0) {
    const words = unique(strangers);
    problems.push({
      rule: "name",
      detail: words.join(", "),
      reason: `begins with ${quoted(words)}, which may be a name you did not enter`,
      hint: `it begins with ${quoted(words)}, which is not in their words`,
    });
  }

  if (foreign.length > 0) {
    const words = unique(foreign);
    problems.push({
      rule: "not-plain",
      detail: words.join(", "),
      reason: `holds a word in another alphabet (${quoted(words)})`,
      hint: `it holds ${quoted(words)}: write in English, with their words`,
    });
  }

  // The NOT switch is code's, not the model's.
  if (!wantsNegation && negations.length > 0) {
    const said = unique(negations);
    problems.push({
      rule: "negation-added",
      detail: said.join(", "),
      reason: `adds ${quoted(said)}, and NOT is off`,
      hint: `it uses ${quoted(said)}: the sentence must not be negative`,
    });
  }
  if (wantsNegation && negating.length === 0) {
    const onlyNo = negations.length > 0;
    for (const index of negationAt) kinds[index] = "refused";
    problems.push({
      rule: "negation-missing",
      detail: "",
      reason: onlyNo
        ? `NOT is on, but ${quoted(unique(negations))} stands apart and the sentence itself has no "not"`
        : 'NOT is on, but the sentence has no "not"',
      hint: 'it must be negative: use "not" or "never", one time',
    });
  }
  // Two negations can cancel out ("I do not want her not to call"): one is what NOT means.
  if (wantsNegation && negating.length > 1) {
    for (const index of negationAt) kinds[index] = "refused";
    problems.push({
      rule: "negation-twice",
      detail: negating.join(", "),
      reason: `is negative ${negating.length} times (${quoted(negating)}), and two can cancel out`,
      hint: `it is negative more than once (${quoted(negating)}): use one negative word only`,
    });
  }
  // A word that turns the meaning around is refused with NOT on or off: only the person may say it.
  if (reversed.length > 0) {
    const words = unique(reversed);
    problems.push({
      rule: "reversal",
      detail: words.join(", "),
      reason: `adds ${quoted(words)}, which can turn the meaning around`,
      hint: `it adds ${quoted(words)}, which is not in their words and can change the meaning`,
    });
  }

  // The intent buttons are code's too.
  const isQuestion = sentence.includes("?");
  if (entry.intent === "ask" && !isQuestion) {
    problems.push({
      rule: "not-a-question",
      detail: "",
      reason: "you chose Ask, but this has no question mark",
      hint: "it must be a question that ends with a question mark",
    });
  }
  if (entry.intent === "tell" && isQuestion) {
    problems.push({
      rule: "question",
      detail: "",
      reason: "you chose Tell, but this has a question mark",
      hint: "it must be a statement, not a question",
    });
  }

  if (copied.length > 0) {
    const words = unique(copied);
    problems.push({
      rule: "example-copied",
      detail: words.join(", "),
      reason: `holds ${quoted(words)} from the prompt's example, which you did not enter`,
      hint: `it copies ${quoted(words)} from the example: use only their words`,
    });
  }

  if (meta.length > 0) {
    const words = unique(meta);
    problems.push({
      rule: "not-plain",
      detail: words.join(", "),
      reason: `holds ${quoted(words)}, which reads like talk about the task and not like the sentence`,
      hint: `it talks about the task (${quoted(words)}): reply with the sentence only`,
    });
  }

  const ownWords = unique(added);
  if (ownWords.length > MAX_ADDED) {
    problems.push({
      rule: "drift",
      detail: ownWords.join(", "),
      reason: `adds ${ownWords.length} words of its own (${ownWords.join(", ")}); the limit is ${MAX_ADDED}`,
      hint: `it adds too many words of its own (${ownWords.join(", ")}): stay close to their words`,
    });
  }

  const key = sentenceKey(sentence);
  const twin = accepted.findIndex((other) => sentenceKey(other) === key);
  if (twin >= 0) {
    problems.push({
      rule: "duplicate",
      detail: String(twin + 1),
      reason: `is the same as option ${twin + 1}`,
      hint: "it repeats a sentence already written: write a different one",
    });
  }

  return {
    ok: problems.length === 0,
    sentence,
    problems,
    marks: tokens.map((token, index) => ({ start: token.start, end: token.end, kind: kinds[index]! })),
    added: ownWords,
    found: total - missing.length,
    total,
  };
}

/* ------------------------------------------------------------------ the three options */

export type Attempt = {
  slot: number;
  /** 1 for the first try. */
  attempt: number;
  prompt: string;
  /** What the model wrote, as it came. */
  raw: string;
  verdict: Verdict;
  ms: number;
};

export type SlotOutcome = {
  slot: number;
  attempts: Attempt[];
  /** The sentence that passed, or null when three tries all failed: then nothing is offered. */
  accepted: Verdict | null;
};

export type BuildResult = {
  slots: SlotOutcome[];
  /** The sentences that passed, in option order. */
  sentences: string[];
  calls: number;
  refused: number;
};

export type BuildHooks = {
  signal?: AbortSignal;
  /** Before each call. */
  onStart?: (slot: number, attempt: number) => void | Promise<void>;
  onText?: (slot: number, attempt: number, delta: string) => void;
  /** After each reply has been checked. Awaited, so the page can let a refusal be read. */
  onAttempt?: (attempt: Attempt) => void | Promise<void>;
  onSlot?: (outcome: SlotOutcome) => void | Promise<void>;
};

function abortError(signal: AbortSignal | undefined): unknown {
  return signal?.reason ?? new DOMException("Aborted", "AbortError");
}

/**
 * Asks for the three options, one small call at a time. Each reply goes through `checkCandidate`
 * before it counts. A refused reply is asked for again with the reason, up to `MAX_TRIES` in all.
 * Rejects with the abort error when `hooks.signal` fires.
 */
export async function buildOptions(
  engine: Pick<Engine, "run">,
  entry: Entry,
  hooks: BuildHooks = {},
): Promise<BuildResult> {
  const slots: SlotOutcome[] = [];
  const sentences: string[] = [];
  let calls = 0;
  let refused = 0;
  if (entry.words.length === 0) return { slots, sentences, calls, refused };

  for (let slot = 0; slot < OPTIONS; slot++) {
    const attempts: Attempt[] = [];
    let accepted: Verdict | null = null;
    let problem: Problem | null = null;
    for (let attempt = 1; attempt <= MAX_TRIES && !accepted; attempt++) {
      if (hooks.signal?.aborted) throw abortError(hooks.signal);
      const request = candidateRequest(entry, slot, attempt, sentences, problem);
      await hooks.onStart?.(slot, attempt);
      const result = await engine.run({
        ...request,
        onText: (delta) => hooks.onText?.(slot, attempt, delta),
        ...(hooks.signal ? { signal: hooks.signal } : {}),
      });
      calls += 1;
      const verdict = checkCandidate(result.text, entry, sentences);
      const record: Attempt = { slot, attempt, prompt: request.prompt, raw: result.text, verdict, ms: result.ms };
      attempts.push(record);
      if (verdict.ok) {
        accepted = verdict;
        sentences.push(verdict.sentence);
      } else {
        refused += 1;
        problem = verdict.problems[0] ?? null;
      }
      await hooks.onAttempt?.(record);
      if (hooks.signal?.aborted) throw abortError(hooks.signal);
    }
    const outcome: SlotOutcome = { slot, attempts, accepted };
    slots.push(outcome);
    await hooks.onSlot?.(outcome);
  }
  return { slots, sentences, calls, refused };
}

/* ------------------------------------------------------------------ the partner's question */

const QUESTION_EXTRA = new Set(["rather", "prefer", "maybe", "perhaps", "think", "say", "tell", "know"]);

/**
 * The words of a question that could be its answer: everything that is not a small joining word.
 * This is code, not the model: "Do you want tea or coffee?" gives tea and coffee.
 */
export function keywordsFromQuestion(question: string, cardNames: readonly string[] = [], max = 8): string[] {
  const names = new Map(cardNames.map((name) => [name.toLowerCase(), name] as const));
  const out: string[] = [];
  for (const token of tokenize(question.slice(0, 300))) {
    if (out.length >= max) break;
    if (GLUE.has(token.lower) || ANSWERS.has(token.lower) || QUESTION_EXTRA.has(token.lower)) continue;
    if (isNegation(token.lower)) continue;
    if (token.lower.length < 2 && !startsWithNumber(token.lower)) continue;
    // A capital on a sentence's first word is the sentence's, not a name's.
    const keepCapital = !token.first || COMMON_NAMES.has(token.lower);
    const word = names.get(token.lower) ?? (keepCapital ? token.text : token.lower);
    if (out.some((have) => sameWord(have, word))) continue;
    out.push(word);
  }
  return out;
}

/* ------------------------------------------------------------------ what was said before */

/** A sentence that was said, and when: local times, "2026-12-19T09:10", oldest first. */
export type HistoryEntry = { text: string; said: string[] };

export const HISTORY_LIMIT = 40;
export const SAID_LIMIT = 30;
const HISTORY_TEXT_LIMIT = 200;
const STAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

type Stamp = { day: number; minutes: number };

/** A local time as a day number and the minutes into that day; null when it is not a valid time. */
export function readStamp(stamp: string): Stamp | null {
  const match = STAMP.exec(stamp);
  if (!match) return null;
  const [year, month, date, hour, minute] = match.slice(1).map(Number) as [number, number, number, number, number];
  if (month < 1 || month > 12 || date < 1 || date > 31 || hour > 23 || minute > 59) return null;
  return { day: Math.round(Date.UTC(year, month - 1, date) / 86_400_000), minutes: hour * 60 + minute };
}

/** `stamp` moved by whole days, at the given time of day ("08:30"). Pure arithmetic: no clock. */
export function shiftStamp(stamp: string, days: number, time?: string): string {
  const read = readStamp(stamp);
  if (!read) return stamp;
  const moved = new Date((read.day + days) * 86_400_000);
  const two = (value: number) => String(value).padStart(2, "0");
  const clock = time ?? `${two(Math.floor(read.minutes / 60))}:${two(read.minutes % 60)}`;
  return `${moved.getUTCFullYear()}-${two(moved.getUTCMonth() + 1)}-${two(moved.getUTCDate())}T${clock}`;
}

/** The history with `text` said at `now`. The same sentence said again is counted, not listed twice. */
export function recordSaid(history: readonly HistoryEntry[], text: string, now: string): HistoryEntry[] {
  const clean = text.replace(/\s+/g, " ").trim().slice(0, HISTORY_TEXT_LIMIT);
  if (!clean || !readStamp(now)) return [...history];
  const key = sentenceKey(clean);
  const existing = history.find((entry) => sentenceKey(entry.text) === key);
  const rest = history.filter((entry) => entry !== existing);
  const entry: HistoryEntry = {
    text: existing?.text ?? clean,
    said: [...(existing?.said ?? []), now].slice(-SAID_LIMIT),
  };
  return [...rest, entry].slice(-HISTORY_LIMIT);
}

/**
 * Two histories as one list: a sentence that is in both is listed once, with every time it was
 * said, oldest first. The page uses it to show the bundled sample next to what the visitor said,
 * without ever storing the sample as the visitor's own.
 */
export function mergeHistory(base: readonly HistoryEntry[], extra: readonly HistoryEntry[]): HistoryEntry[] {
  const out: HistoryEntry[] = [];
  const place = new Map<string, number>();
  for (const entry of [...base, ...extra]) {
    const key = sentenceKey(entry.text);
    const at = place.get(key);
    if (at === undefined) {
      place.set(key, out.length);
      out.push({ text: entry.text, said: [...entry.said].sort() });
    } else {
      const have = out[at]!;
      // "2026-12-19T09:10" sorts by time as text.
      out[at] = { text: have.text, said: [...have.said, ...entry.said].sort() };
    }
  }
  return out;
}

export type RankedSaying = {
  text: string;
  /** Times said in the last seven days, today included. */
  week: number;
  /** Of those, how many were within two hours of this time of day. */
  aroundNow: number;
  total: number;
  /** "said 4 times this week" */
  note: string;
};

const times = (count: number) => `${count} time${count === 1 ? "" : "s"}`;

/**
 * The sentences said before, most useful first: how often this week, counted twice when it was
 * around this time of day. Ties go to the one said most recently.
 */
export function rankHistory(history: readonly HistoryEntry[], now: string, limit = 6): RankedSaying[] {
  const at = readStamp(now);
  if (!at) return [];
  const ranked = history.flatMap((entry) => {
    const stamps = entry.said.map(readStamp).filter((stamp): stamp is Stamp => stamp !== null);
    if (stamps.length === 0) return [];
    let week = 0;
    let aroundNow = 0;
    let last = -Infinity;
    for (const stamp of stamps) {
      last = Math.max(last, stamp.day * 1440 + stamp.minutes);
      const age = at.day - stamp.day;
      if (age < 0 || age > 6) continue;
      week += 1;
      const apart = Math.abs(stamp.minutes - at.minutes);
      if (Math.min(apart, 1440 - apart) <= 120) aroundNow += 1;
    }
    const note = week > 0 ? `said ${times(week)} this week` : `said ${times(stamps.length)}, not this week`;
    return [{ text: entry.text, week, aroundNow, total: stamps.length, note, last }];
  });
  ranked.sort(
    (a, b) => b.week + b.aroundNow - (a.week + a.aroundNow) || b.last - a.last || a.text.localeCompare(b.text),
  );
  return ranked.slice(0, limit).map(({ last: _last, ...saying }) => saying);
}

/** What was read from storage, made safe: anything that is not a well-formed entry is dropped. */
export function parseHistory(value: unknown): HistoryEntry[] {
  if (!Array.isArray(value)) return [];
  const out: HistoryEntry[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const { text, said } = item as { text?: unknown; said?: unknown };
    if (typeof text !== "string" || !Array.isArray(said)) continue;
    const clean = text.replace(/\s+/g, " ").trim();
    if (!clean || clean.length > HISTORY_TEXT_LIMIT || tokenize(clean).length === 0) continue;
    const stamps = said.filter((stamp): stamp is string => typeof stamp === "string" && readStamp(stamp) !== null);
    if (stamps.length === 0) continue;
    const key = sentenceKey(clean);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ text: clean, said: stamps.slice(-SAID_LIMIT) });
  }
  return out.slice(-HISTORY_LIMIT);
}

/* ------------------------------------------------------------------ what this browser keeps */

/** Every localStorage key this page writes. It stores nothing else. */
export const STORE_KEYS = {
  /** The sentences said here, with the times they were said. */
  history: "say-it-for-me.history.v2",
  /** The words the person typed that are not on the board. */
  words: "say-it-for-me.words.v1",
  /** False once the bundled sample history was cleared. It says nothing about the person. */
  sample: "say-it-for-me.sample-history.v1",
} as const;

/** What "Clear history" removes: everything that came from the person. */
export const PERSONAL_KEYS: readonly string[] = [STORE_KEYS.history, STORE_KEYS.words];

/** The part of the browser's storage that clearing needs. The page hands in window.localStorage. */
export type KeyStore = { getItem(key: string): string | null; removeItem(key: string): void };

/**
 * Removes the stored sentences and the stored words, then reads back to see that they are gone.
 * True only when neither is left. False when the storage refused or still holds one of them: the
 * page then says that it could not confirm, instead of saying "cleared".
 */
export function clearPersonal(store: KeyStore): boolean {
  try {
    for (const key of PERSONAL_KEYS) store.removeItem(key);
    return PERSONAL_KEYS.every((key) => store.getItem(key) === null);
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ the voice */

/**
 * True when a speech error means the sentence was not said. "interrupted" and "canceled" are what
 * the browser reports for an utterance that the page itself cut off to say the next one; any other
 * error (no audio device, a voice that failed, speech not allowed) means the voice did not say it.
 */
export function voiceFailed(error: string): boolean {
  return error !== "interrupted" && error !== "canceled";
}

/** What the browser says about one of its voices. */
export type VoiceInfo = { name: string; lang: string; localService: boolean; default: boolean; voiceURI: string };

export type VoiceChoice =
  | { voice: VoiceInfo; reason: "local"; inLanguage: boolean }
  | { voice: null; reason: "none" | "online-only" };

/**
 * The voice to speak with. Only a voice that runs on the device is ever chosen: an online voice
 * would send every sentence to a server. A voice in `language` comes first, the browser's default
 * before the others.
 */
export function pickVoice(voices: readonly VoiceInfo[], language = "en"): VoiceChoice {
  if (voices.length === 0) return { voice: null, reason: "none" };
  const local = voices.filter((voice) => voice.localService);
  if (local.length === 0) return { voice: null, reason: "online-only" };
  const speaks = (voice: VoiceInfo) => voice.lang.toLowerCase().replace("_", "-").startsWith(language.toLowerCase());
  const inLanguage = local.filter(speaks);
  const pool = inLanguage.length > 0 ? inLanguage : local;
  const voice = pool.find((candidate) => candidate.default) ?? pool[0]!;
  return { voice, reason: "local", inLanguage: inLanguage.length > 0 };
}
