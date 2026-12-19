/**
 * Skim Test: everything code guarantees. Pure code: no React, no DOM, no clock ("today" is always
 * an argument), no model.
 *
 * - The six reading conditions are cut out of the notice here, each at most 120 words.
 * - A reply is compared with the author's answer by type: dates as days, times as minutes, numbers
 *   as numbers, yes or no as yes or no, short text word by word. "Not stated" is always a miss.
 * - A reply that is not a short answer is refused: more than eight words for a value, more than
 *   six for a yes or no (a ramble that contains "yes" is not a yes), and a yes or no that says
 *   both, neither, or yes with a negating word. Refused twice, the cell is "no clear answer".
 * - A value reply with a negating word the author's answer does not have ("not on 1 March") is a
 *   wrong answer, and so is the author's number in another currency.
 * - A yes or no fact is asked in two opposite phrasings and passes only when both are right, and
 *   only if the reader did not give the same answers on a blank text.
 * - The survival grid and the score are counted from those verdicts, never from the model's word.
 * - A rewritten top line is accepted only when it holds its own answer unchanged, uses a word of
 *   its question, holds no other date, time or number, no capitalised word from outside the
 *   notice, and a negating word ("not", "no", "never") exactly when its question or answer has
 *   one. These are word filters, and they know English words only. Code does not judge the rest
 *   of a line's wording, and the page says so.
 * - A yes or no sentence is moved whole by code: a whole sentence or a whole short paragraph of
 *   the original, never a part of one (not even a line of a hard-wrapped sentence).
 * - The size of a run (readers, questions, readings, calls) is counted here from the plan.
 */

export type Day = { y: number; m: number; d: number };

export type Notice = { subject: string; body: string };

export type Fact = {
  id: string;
  question: string;
  answer: string;
  /** Yes or no facts only: the same fact asked the other way round, so the right answer flips. */
  opposite?: string;
};

/** No reader is shown more than this. */
export const MAX_SNIPPET_WORDS = 120;
/** What a phone notification shows of the body: about two lines. */
export const PREVIEW_CHARS = 140;
/** Words with this many letters or more are blanked for the "long words masked" reader. */
export const LONG_WORD = 10;
/** The model is asked for five words; up to this many still count as an answer. */
export const MAX_ANSWER_WORDS = 8;
/**
 * A yes or no reply may run to this many words ("No, they do not."). A longer one is refused
 * whatever it holds: a ramble that contains "yes" is not a yes.
 */
export const MAX_YES_NO_WORDS = 6;
export const MAX_FACTS = 5;
/** A paragraph shorter than this (a greeting, a sign-off) is not read alone. */
export const MIN_ALONE_WORDS = 6;
export const MASK = "____";

// ---------------------------------------------------------------- dates, times, numbers, words

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const MONTH_RE =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const WEEKDAY_RE =
  "(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)";

const DATE_RE = new RegExp(
  `(?<![\\p{L}\\d])(?:${WEEKDAY_RE}\\b\\.?,?\\s+(?:the\\s+)?)?(?:` +
    `(?<d1>\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?\\s+(?<m1>${MONTH_RE})\\b\\.?(?:,?\\s+(?<y1>(?:19|20)\\d{2})(?!\\d))?` +
    `|(?<m2>${MONTH_RE})\\b\\.?\\s+(?<d2>\\d{1,2})(?:st|nd|rd|th)?(?![\\d:])(?:,?\\s+(?<y2>(?:19|20)\\d{2})(?!\\d))?` +
    `|(?<y3>\\d{4})-(?<m3>\\d{2})-(?<d3>\\d{2})` +
    `|(?<a4>\\d{1,2})/(?<b4>\\d{1,2})/(?<y4>\\d{4}|\\d{2})` +
    `|(?<d5>\\d{1,2})\\.(?<m5>\\d{1,2})\\.(?<y5>\\d{4})` +
    `)(?![\\p{L}\\d])`,
  "giu",
);

const TIME_RE = new RegExp(
  `(?<![\\p{L}\\d:.,£$€])(?:` +
    `(?<h1>\\d{1,2}):(?<n1>\\d{2})(?:\\s*(?<p1>a\\.m\\.|p\\.m\\.|am|pm))?` +
    `|(?<h2>\\d{1,2})(?:\\.(?<n2>\\d{2}))?\\s*(?<p2>a\\.m\\.|p\\.m\\.|am|pm)` +
    `)(?![\\p{L}\\d]|:\\d)` +
    `|(?<![\\p{L}\\d])(?<word>noon|midday|midnight)(?![\\p{L}\\d])`,
  "giu",
);

const NUMBER_RE = /(?<![\p{L}\d.,])\d+(?:,\d{3})*(?:\.\d+)?(?![\p{L}\d]|[.,]\d)/gu;

const NUMBER_WORDS: Record<string, string> = {
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9",
  ten: "10",
  eleven: "11",
  twelve: "12",
};
const NUMBER_WORD_RE = new RegExp(`(?<![\\p{L}\\d])(?:${Object.keys(NUMBER_WORDS).join("|")})(?![\\p{L}\\d])`, "giu");

const WORD_RE = /[\p{L}][\p{L}\p{M}'’]*/gu;

/** Words that carry no part of an answer: "the", "on", weekday names, currency names. */
const ANSWER_STOP = new Set([
  "the", "a", "an", "of", "on", "at", "in", "to", "by", "is", "are", "it", "and", "or", "for", "from", "with",
  "until", "till", "about", "around", "approximately", "roughly", "each", "per", "o'clock", "oclock", "am", "pm",
  "pound", "pounds", "euro", "euros", "dollar", "dollars", "gbp", "usd", "eur",
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
  "mon", "tue", "tues", "wed", "thu", "thur", "thurs", "fri", "sat", "sun",
]);

export type DateHit = {
  keys: number[];
  start: number;
  end: number;
  text: string;
  /** 0 for Sunday to 6 for Saturday, when the date is written with its weekday. */
  weekday?: number;
};
export type TimeHit = { minutes: number; loose: boolean; start: number; end: number; text: string };
export type NumberHit = { value: string; start: number; end: number; text: string };

export type Scan = {
  dates: DateHit[];
  times: TimeHit[];
  numbers: NumberHit[];
  /** The remaining words, folded, without stop words. */
  words: string[];
};

function monthNumber(name: string): number {
  const key = name.toLowerCase().slice(0, 3);
  return ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(key) + 1;
}

function daysInMonth(y: number, m: number): number {
  if (m === 2) return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28;
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}

function dayKey(y: number, m: number, d: number): number | null {
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return y * 10000 + m * 100 + d;
}

/** The weekday of a day key by the calendar: 0 for Sunday to 6 for Saturday. */
export function weekdayOf(key: number): number {
  const m = Math.floor((key % 10000) / 100);
  const d = key % 100;
  const y = Math.floor(key / 10000) - (m < 3 ? 1 : 0);
  const shift = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4][m - 1] ?? 0;
  return (y + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400) + shift + d) % 7;
}

/** A date written without a year means the next such day, counted from `today`. */
function nextYearFor(m: number, d: number, today: Day): number {
  return m < today.m || (m === today.m && d < today.d) ? today.y + 1 : today.y;
}

/** "1 March 2027", from a day key. */
export function formatDay(key: number): string {
  const y = Math.floor(key / 10000);
  const m = Math.floor((key % 10000) / 100);
  const d = key % 100;
  return `${d} ${MONTH_NAMES[m - 1] ?? "?"} ${y}`;
}

/** Two days side by side, as a reader would say them: without the year unless only the year differs. */
function dayPair(a: number, b: number): [string, string] {
  const short = (key: number) => formatDay(key).replace(/ \d{4}$/, "");
  return short(a) === short(b) ? [formatDay(a), formatDay(b)] : [short(a), short(b)];
}

/** "09:00", from minutes after midnight. */
export function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

const WEEKDAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** What comes before a date ("on 1 may") and what comes after one ("1 may at noon"). */
const BEFORE_A_DATE = /\b(?:on|by|from|until|till|since|before|after)\s*$/i;
const AFTER_A_DATE = /^\s+(?:at|from|until|till)\b/i;

/**
 * "Children aged 7 may bring a toy", "up to 12 may attend": a small "may" between a number and
 * another small word is the verb, not the month. "1 May", "1 may 2027", "on 1 may" and "Sat 1 may"
 * stay dates.
 */
function isVerbMay(match: RegExpMatchArray, text: string): boolean {
  const g = match.groups ?? {};
  if (g.m1 !== "may" || g.y1 || /^\p{L}/u.test(match[0])) return false;
  const start = match.index ?? 0;
  const after = text.slice(start + match[0].length);
  if (!/^\s+\p{Ll}/u.test(after) || AFTER_A_DATE.test(after)) return false;
  return !BEFORE_A_DATE.test(text.slice(0, start));
}

/** Every date in `text`, each resolved to a day. A numeric date such as 03/04/2027 keeps both readings. */
export function findDates(text: string, today: Day): DateHit[] {
  const hits: DateHit[] = [];
  for (const match of text.matchAll(DATE_RE)) {
    const g = match.groups ?? {};
    if (isVerbMay(match, text)) continue;
    const keys: number[] = [];
    const add = (y: number, m: number, d: number) => {
      const key = dayKey(y, m, d);
      if (key !== null && !keys.includes(key)) keys.push(key);
    };
    if (g.d1 && g.m1) {
      const m = monthNumber(g.m1);
      const d = Number(g.d1);
      add(g.y1 ? Number(g.y1) : nextYearFor(m, d, today), m, d);
    } else if (g.d2 && g.m2) {
      const m = monthNumber(g.m2);
      const d = Number(g.d2);
      add(g.y2 ? Number(g.y2) : nextYearFor(m, d, today), m, d);
    } else if (g.y3 && g.m3 && g.d3) {
      add(Number(g.y3), Number(g.m3), Number(g.d3));
    } else if (g.a4 && g.b4 && g.y4) {
      const y = g.y4.length === 2 ? 2000 + Number(g.y4) : Number(g.y4);
      add(y, Number(g.b4), Number(g.a4));
      add(y, Number(g.a4), Number(g.b4));
    } else if (g.d5 && g.m5 && g.y5) {
      add(Number(g.y5), Number(g.m5), Number(g.d5));
    }
    if (keys.length === 0) continue;
    const start = match.index ?? 0;
    // "26 February." at the end of a sentence: the full stop is not part of the date.
    const written = match[0].replace(/\.$/, "");
    const weekday = WEEKDAY_KEYS.indexOf((/^\p{L}+/u.exec(written)?.[0] ?? "").toLowerCase().slice(0, 3));
    hits.push({ keys, start, end: start + written.length, text: written, ...(weekday >= 0 ? { weekday } : {}) });
  }
  return hits;
}

/** Every clock time in `text`. "8:30" without am or pm is loose: it also matches 20:30. */
export function findTimes(text: string): TimeHit[] {
  const hits: TimeHit[] = [];
  for (const match of text.matchAll(TIME_RE)) {
    const g = match.groups ?? {};
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (g.word) {
      hits.push({ minutes: g.word.toLowerCase() === "midnight" ? 0 : 720, loose: false, start, end, text: match[0] });
      continue;
    }
    let h = Number(g.h1 ?? g.h2);
    const n = Number(g.n1 ?? g.n2 ?? 0);
    const period = (g.p1 ?? g.p2 ?? "").toLowerCase().replace(/\./g, "");
    if (n > 59) continue;
    if (period) {
      if (h < 1 || h > 12) continue;
      if (period === "pm" && h < 12) h += 12;
      if (period === "am" && h === 12) h = 0;
    } else if (h > 23) continue;
    hits.push({ minutes: h * 60 + n, loose: !period && h >= 1 && h <= 12, start, end, text: match[0] });
  }
  return hits;
}

function blank(text: string, spans: ReadonlyArray<{ start: number; end: number }>): string {
  let out = text;
  for (const span of spans) {
    out = out.slice(0, span.start) + " ".repeat(span.end - span.start) + out.slice(span.end);
  }
  return out;
}

function canonNumber(raw: string): string {
  const digits = raw.replace(/,/g, "");
  // A leading zero is part of the value: phone numbers, postcodes, codes.
  if (/^0\d+$/.test(digits)) return digits;
  return String(Number(digits));
}

function foldWord(word: string): string {
  let w = word
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[’']s$/, "")
    .replace(/[’']/g, "");
  // "lunches" and "lunch", "boxes" and "box", "coats" and "coat".
  if (w.length > 4 && /(?:ch|sh|ss|x|z)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  return w;
}

/** Reads `text` into typed values: dates first, then times, then numbers, then the words left. */
export function scan(text: string, today: Day): Scan {
  const dates = findDates(text, today);
  let rest = blank(text, dates);
  const times = findTimes(rest);
  rest = blank(rest, times);
  const numbers: NumberHit[] = [];
  for (const match of rest.matchAll(NUMBER_RE)) {
    const start = match.index ?? 0;
    numbers.push({ value: canonNumber(match[0]), start, end: start + match[0].length, text: match[0] });
  }
  rest = blank(rest, numbers);
  const spelled: NumberHit[] = [];
  for (const match of rest.matchAll(NUMBER_WORD_RE)) {
    const start = match.index ?? 0;
    const value = NUMBER_WORDS[match[0].toLowerCase()];
    if (value) spelled.push({ value, start, end: start + match[0].length, text: match[0] });
  }
  rest = blank(rest, spelled);
  numbers.push(...spelled);
  numbers.sort((a, b) => a.start - b.start);
  const words: string[] = [];
  for (const match of rest.matchAll(WORD_RE)) {
    const raw = match[0].toLowerCase().replace(/[’']/g, "'");
    if (ANSWER_STOP.has(raw)) continue;
    const folded = foldWord(match[0]);
    if (folded && !ANSWER_STOP.has(folded)) words.push(folded);
  }
  return { dates, times, numbers, words };
}

/** Lower case, accents off, punctuation to single spaces: for word-for-word matching. */
export function foldText(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function wordsOf(text: string): string[] {
  return text.match(/\S+/g) ?? [];
}

const sameDay = (a: DateHit, b: DateHit) => a.keys.some((key) => b.keys.includes(key));
const sameTime = (a: TimeHit, b: TimeHit) =>
  a.minutes === b.minutes || ((a.loose || b.loose) && Math.abs(a.minutes - b.minutes) === 720);

/**
 * For a rewritten line: the same day as the reference `a`, not under another weekday's name
 * ("Tuesday 1 March" for a Monday), and not turned into a numeric date that reads two ways
 * ("01/03/2027" for "1 March") unless the reference is written that way itself.
 */
const sameWrittenDay = (a: DateHit, b: DateHit) =>
  sameDay(a, b) &&
  (a.weekday === undefined || b.weekday === undefined || a.weekday === b.weekday) &&
  b.keys.length <= a.keys.length;
/** For a rewritten line: the same minute. "9 pm" is not "9:00". */
const sameWrittenTime = (a: TimeHit, b: TimeHit) => a.minutes === b.minutes;

const digitsOf = (text: string) => text.replace(/\D/g, "");

/** Each run of digits in `text` (spaces, brackets, hyphens and inner dots allowed), as bare digits. */
function digitRuns(text: string): string[] {
  return (text.match(/\d(?:(?:[ \t()-]|\.(?=\d))*\d)*/g) ?? []).map(digitsOf);
}

/**
 * English words that turn a statement round, "n't" with or without its apostrophe ("doesnt").
 * "No. 14" and "no 14" are a house number, not a "no". A word list, not a reading: "hardly",
 * "fails to" and "closed" are not on it.
 */
const NEGATION_RE =
  /\b(?:not|never|without|neither|nor|none|nobody|nothing|nowhere|cannot)\b|\bno\b(?!\.?\s*\d)|n['’]t\b|\b(?:don|doesn|didn|isn|aren|wasn|weren|won|can|couldn|shouldn|wouldn|mustn|hasn|haven|hadn)t\b/i;

/** A currency sign or name next to a number, as one code. "£14.50" and "14.50 pounds" are the same money. */
const CURRENCY: Record<string, string> = {
  "£": "GBP",
  pound: "GBP",
  pounds: "GBP",
  gbp: "GBP",
  $: "USD",
  dollar: "USD",
  dollars: "USD",
  usd: "USD",
  "€": "EUR",
  euro: "EUR",
  euros: "EUR",
  eur: "EUR",
};

/**
 * The currency a number is written with (a sign before or after it, a name after it), or "%"; ""
 * when it has none. A sign the table does not know ("¥") stands for itself.
 */
function unitOf(text: string, hit: NumberHit): string {
  const before = /(\p{Sc})\s?$/u.exec(text.slice(0, hit.start))?.[1];
  if (before) return CURRENCY[before] ?? before;
  const after = /^\s?(%|\p{Sc}|(?:pounds?|euros?|dollars?|gbp|usd|eur)(?![\p{L}\d]))/iu.exec(text.slice(hit.end))?.[1]?.toLowerCase();
  if (!after) return "";
  return CURRENCY[after] ?? after;
}

export function hasNegation(text: string): boolean {
  return NEGATION_RE.test(text);
}

/** The word in `text` that turns it round, as written: for a message. */
function negationIn(text: string): string {
  return NEGATION_RE.exec(text)?.[0].replace(/^n['’]t$/i, "not").toLowerCase() ?? "not";
}

/** True when an answer holds no date, time, number or telling word: only its exact wording can be compared. */
const isBare = (s: Scan) => s.dates.length === 0 && s.times.length === 0 && s.numbers.length === 0 && s.words.length === 0;

// ---------------------------------------------------------------- facts and their kinds

export type FactKind = "yesno" | "date" | "time" | "digits" | "number" | "text";

const YES_NO_RE = /^\s*(yes|no)\s*[.!]?\s*$/i;

export function isYesNo(answer: string): boolean {
  return YES_NO_RE.test(answer);
}

/** What kind of value the author's answer is. It decides how a reply is compared. */
export function kindOf(answer: string, today: Day): FactKind {
  if (isYesNo(answer)) return "yesno";
  const s = scan(answer, today);
  if (s.dates.length > 0 && s.words.length === 0) return "date";
  if (/^[+(]?\d[\d\s().+-]{5,}$/.test(answer.trim()) && digitsOf(answer).length >= 7) return "digits";
  if (s.times.length > 0 && s.words.length === 0 && s.numbers.length === 0) return "time";
  if (s.numbers.length > 0 && s.words.length === 0 && s.times.length === 0 && s.dates.length === 0) return "number";
  return "text";
}

/** How code reads the author's answer, in plain words, for the facts list. */
export function describeAnswer(answer: string, today: Day): string {
  const kind = kindOf(answer, today);
  const s = scan(answer, today);
  switch (kind) {
    case "yesno":
      return "yes or no, asked both ways round and once on a blank text";
    case "date":
      return `a day, ${s.dates.map((hit) => formatDay(hit.keys[0] ?? 0)).join(" and ")}`;
    case "time":
      return `a time, ${s.times.map((hit) => formatMinutes(hit.minutes)).join(" and ")}`;
    case "digits":
      return "digits, compared one by one";
    case "number":
      return `a number, ${s.numbers.map((hit) => hit.value).join(" and ")}`;
    default:
      return "words, matched word by word";
  }
}

// ---------------------------------------------------------------- comparing a reply

export type Verdict = {
  /** "invalid": not an answer at all (empty, far too long, neither yes nor no). */
  status: "right" | "not-stated" | "wrong" | "invalid";
  /** Why, in plain words, for the page. */
  why: string;
};

/** A reply without wrapping quotes, a leading "Answer:" or stray markup. */
export function cleanReply(reply: string): string {
  return reply
    .replace(/\*\*/g, "")
    .replace(/^\s*(?:answer|a)\s*[:\-]\s*/i, "")
    .trim()
    .replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const NOT_STATED_RE =
  /\b(?:not (?:stated|mentioned|specified|given|provided|said|known|clear|in the text|found|available|sure|certain|listed|shown|indicated)|no (?:information|info|answer|mention|idea)|no (?:\p{L}+ ){1,2}(?:is |was |are |were )?(?:stated|mentioned|specified|given|provided|listed|shown)|unknown|unclear|cannot (?:be determined|tell|say)|can t (?:tell|say)|(?:do not|don t|does not|doesn t) (?:know|say|state|mention|specify)|n a)\b/u;

/** "None." and "Nothing stated" as the whole reply. Inside a longer one ("No, nothing changes") they are an answer. */
const ONLY_NOTHING_RE = /^(?:none|nothing)(?: (?:is |was )?(?:stated|mentioned|specified|given|provided|listed|shown))?$/;

export function saysNotStated(reply: string): boolean {
  const folded = foldText(reply);
  return NOT_STATED_RE.test(folded) || ONLY_NOTHING_RE.test(folded);
}

const YES_WORDS = ["yes", "yeah", "yep"];
const NO_WORDS = ["no", "nope"];

/** Does the reply hold a yes, a no, or both? "Correct" and "true" count as a yes, "false" as a no, only in first place. */
function yesNoIn(reply: string): { yes: boolean; no: boolean } {
  const words = foldText(reply).split(" ");
  const first = words[0] ?? "";
  return {
    yes: words.some((word) => YES_WORDS.includes(word)) || ["correct", "true"].includes(first),
    no: words.some((word) => NO_WORDS.includes(word)) || first === "false",
  };
}

/** "yes", "no", or null when the reply is neither, or both ("Yes or no", "Yes, no need to"). */
export function readYesNo(reply: string): "yes" | "no" | null {
  const { yes, no } = yesNoIn(reply);
  if (yes !== no) return yes ? "yes" : "no";
  return null;
}

export type ReplyCheck = { ok: true; text: string } | { ok: false; why: string };

/** Is this an answer at all? Five words were asked for; more than eight is not an answer. */
export function checkReply(reply: string): ReplyCheck {
  const text = cleanReply(reply);
  const count = wordsOf(text).length;
  if (count === 0) return { ok: false, why: "The reply was empty." };
  if (count > MAX_ANSWER_WORDS) {
    return { ok: false, why: `The reply ran to ${count} words: that is not a short answer.` };
  }
  return { ok: true, text };
}

export type YesNoCheck = { ok: true; said: "yes" | "no" | "not stated" } | { ok: false; why: string };

/**
 * Is this a yes, a no or a "not stated"? The length comes first: a reply of more than six words
 * is refused even when "yes" or "no" is somewhere in it. So is a reply that says neither, one that
 * says both ("Yes or no", the question's own choices handed back), and a yes with a negating word
 * in it ("Yes, not affected"): none of them is a plain yes or no.
 */
export function checkYesNoReply(reply: string): YesNoCheck {
  const text = cleanReply(reply);
  const count = wordsOf(text).length;
  if (count === 0) return { ok: false, why: "The reply was empty." };
  if (count > MAX_YES_NO_WORDS) {
    return { ok: false, why: `The reply ran to ${count} words: that is not a plain yes or no.` };
  }
  // "There is no mention of it" names "no", but it is not an answer: not stated wins.
  if (saysNotStated(text)) return { ok: true, said: "not stated" };
  const { yes, no } = yesNoIn(text);
  if (yes && no) return { ok: false, why: "The reply said both yes and no." };
  const said = readYesNo(text);
  if (!said) return { ok: false, why: "The reply said neither yes nor no." };
  if (said === "yes" && hasNegation(text)) {
    return { ok: false, why: `The reply said yes and "${negationIn(text)}": that is not a plain yes.` };
  }
  return { ok: true, said };
}

/**
 * Compares a reader's reply with the author's answer. Exact by type; "not stated" is always a
 * miss. The reply's own confidence plays no part.
 */
export function compareAnswer(expected: string, reply: string, today: Day): Verdict {
  const kind = kindOf(expected, today);
  if (kind === "yesno") {
    const answer = checkYesNoReply(reply);
    if (!answer.ok) return { status: "invalid", why: answer.why };
    if (answer.said === "not stated") return { status: "not-stated", why: "The reader said the text does not state it." };
    const want = expected.trim().toLowerCase().startsWith("y") ? "yes" : "no";
    return answer.said === want
      ? { status: "right", why: `Said ${answer.said}, as the author does.` }
      : { status: "wrong", why: `Said ${answer.said}; the author's answer is ${want}.` };
  }

  const checked = checkReply(reply);
  if (!checked.ok) return { status: "invalid", why: checked.why };
  const text = checked.text;
  // An author whose own answer is "nothing" or "unknown" is compared like any other.
  if (saysNotStated(text) && !saysNotStated(expected)) {
    return { status: "not-stated", why: "The reader said the text does not state it." };
  }

  // "not on 1 March", "not free": the author's value is in the reply, and the reply turns it round.
  const turned: Verdict | null =
    hasNegation(text) && !hasNegation(expected)
      ? { status: "wrong", why: `The reply says "${negationIn(text)}"; the author's answer ("${expected.trim()}") does not.` }
      : null;

  if (kind === "digits") {
    if (digitsOf(text) !== digitsOf(expected)) return { status: "wrong", why: `Not the same digits as "${expected.trim()}".` };
    return turned ?? { status: "right", why: "The same digits as the author's answer." };
  }

  const want = scan(expected, today);
  const got = scan(text, today);

  if (want.dates.length > 0) {
    if (got.dates.length === 0) return { status: "wrong", why: "No date in the reply." };
    const stray = got.dates.find((hit) => !want.dates.some((w) => sameDay(w, hit)));
    if (stray) {
      return {
        status: "wrong",
        why: `Read ${dayPair(stray.keys[0] ?? 0, want.dates[0]?.keys[0] ?? 0)[0]}; the author's answer is ${dayPair(stray.keys[0] ?? 0, want.dates[0]?.keys[0] ?? 0)[1]}.`,
      };
    }
    if (!want.dates.every((w) => got.dates.some((hit) => sameDay(w, hit)))) {
      return { status: "wrong", why: "One of the author's dates is missing from the reply." };
    }
  }
  if (want.times.length > 0) {
    if (got.times.length === 0) return { status: "wrong", why: "No time in the reply." };
    const stray = got.times.find((hit) => !want.times.some((w) => sameTime(w, hit)));
    if (stray) {
      return {
        status: "wrong",
        why: `Read ${formatMinutes(stray.minutes)}; the author's answer is ${formatMinutes(want.times[0]?.minutes ?? 0)}.`,
      };
    }
    if (!want.times.every((w) => got.times.some((hit) => sameTime(w, hit)))) {
      return { status: "wrong", why: "One of the author's times is missing from the reply." };
    }
  }
  if (want.numbers.length > 0) {
    const have = got.numbers.map((hit) => hit.value);
    const missing = want.numbers.find((hit) => !have.includes(hit.value));
    if (missing) {
      return {
        status: "wrong",
        why: have.length
          ? `Read ${have.join(", ")}; the author's answer is ${want.numbers.map((hit) => hit.value).join(", ")}.`
          : "No number in the reply.",
      };
    }
    // "6 or 8 hours", "14 or 41 Harbour Road": two numbers is a hedge, not the author's answer.
    const stray = got.numbers.find((hit) => !want.numbers.some((w) => w.value === hit.value));
    if (stray) return { status: "wrong", why: `The reply gives another number too: ${stray.text}.` };
    // "$14.50" for "£14.50": the same number in another currency. A reply with no currency at all still counts.
    const otherUnit = got.numbers.some((hit) => {
      const mine = unitOf(text, hit);
      return mine !== "" && want.numbers.some((w) => w.value === hit.value && unitOf(expected, w) !== "" && unitOf(expected, w) !== mine);
    });
    if (otherUnit) return { status: "wrong", why: `Not the currency or unit of the author's answer ("${expected.trim()}").` };
  }
  if (want.words.length > 0) {
    const missing = want.words.filter((word) => !got.words.includes(word));
    if (missing.length > 0) return { status: "wrong", why: `Not the author's answer ("${expected.trim()}").` };
  }
  // "not free" holds the word "free" and says the opposite; so does "not on 1 March" for a date.
  if (turned) return turned;
  if (isBare(want)) {
    // An answer of small words only ("on it"): nothing typed to compare, so the words must be there as written.
    const phrase = foldText(expected);
    if (!phrase || !` ${foldText(text)} `.includes(` ${phrase} `)) {
      return { status: "wrong", why: `Not the author's answer ("${expected.trim()}").` };
    }
  }

  switch (kind) {
    case "date":
      return { status: "right", why: `The same day as the author's answer: ${formatDay(want.dates[0]?.keys[0] ?? 0)}.` };
    case "time":
      return { status: "right", why: `The same time as the author's answer: ${formatMinutes(want.times[0]?.minutes ?? 0)}.` };
    case "number":
      return { status: "right", why: "The same number as the author's answer." };
    default:
      return { status: "right", why: "Every word and number of the author's answer is in the reply." };
  }
}

/**
 * Does `text` say the fact's value? Loose form (`strict` false): a reader could find the answer
 * here. Strict form, for a rewritten line: a text value must be there word for word, a time to the
 * minute, a date not under another weekday's name, a number with the currency or per cent sign
 * the author gave it (and none the author did not), and digits as a number of their own (not as
 * part of a longer one). Yes or no facts have no value.
 */
export function holdsValue(text: string, answer: string, today: Day, strict = true): boolean {
  const kind = kindOf(answer, today);
  if (kind === "yesno") return false;
  if (kind === "digits") {
    if (strict) return digitRuns(text).includes(digitsOf(answer));
    return text.replace(/(?<=\d)[\s().-]+(?=\d)/g, "").includes(digitsOf(answer));
  }
  const want = scan(answer, today);
  const got = scan(text, today);
  const day = strict ? sameWrittenDay : sameDay;
  const time = strict ? sameWrittenTime : sameTime;
  if (!want.dates.every((w) => got.dates.some((hit) => day(w, hit)))) return false;
  if (!want.times.every((w) => got.times.some((hit) => time(w, hit)))) return false;
  // Strict: a number keeps its currency or per cent sign. "$14.50" does not hold "£14.50".
  const number = (w: NumberHit, hit: NumberHit) =>
    hit.value === w.value && (!strict || unitOf(text, hit) === unitOf(answer, w));
  if (!want.numbers.every((w) => got.numbers.some((hit) => number(w, hit)))) return false;
  if (kind === "text") {
    const phrase = foldText(answer);
    if (!phrase) return false;
    if (strict || isBare(want)) return ` ${foldText(text)} `.includes(` ${phrase} `);
    return want.words.every((word) => got.words.includes(word));
  }
  return true;
}

// ---------------------------------------------------------------- the notice, cut for each reader

export type Paragraph = {
  /** 1 for the first block of the body. */
  index: number;
  raw: string;
  /** Without the light markup (# heading, **bold**). */
  plain: string;
  words: number;
  /** Heading lines and bold spans, in reading order. */
  marked: string[];
};

export function stripMarkup(raw: string): string {
  return raw
    .replace(/^[ \t]{0,3}#{1,6}[ \t]*/gm, "")
    .replace(/\*\*/g, "")
    .replace(/[ \t]+$/gm, "")
    .trim();
}

function markedOf(raw: string): string[] {
  const out: string[] = [];
  for (const line of raw.split("\n")) {
    const heading = /^[ \t]{0,3}#{1,6}[ \t]+(.+)$/.exec(line);
    if (heading?.[1]) {
      const text = heading[1].replace(/\*\*/g, "").trim();
      if (text) out.push(text);
      continue;
    }
    for (const match of line.matchAll(/\*\*(.+?)\*\*/g)) {
      const text = (match[1] ?? "").trim();
      if (text) out.push(text);
    }
  }
  return out;
}

/** The body's paragraphs: blocks separated by a blank line. */
export function paragraphsOf(body: string): Paragraph[] {
  return body
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t]*\n+/)
    .map((raw) => raw.trim())
    .filter((raw) => stripMarkup(raw).length > 0)
    .map((raw, at) => {
      const plain = stripMarkup(raw);
      return { index: at + 1, raw, plain, words: wordsOf(plain).length, marked: markedOf(raw) };
    });
}

const ABBREVIATIONS = new Set(["mr", "mrs", "ms", "dr", "st", "no", "e.g", "i.e", "etc", "approx", "tel", "ext"]);

/** `text` as sentences. A line break always ends one; "Dr." and "No." do not. */
export function sentencesOf(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    let start = 0;
    for (const match of line.matchAll(/[.!?…]+["'”’)\]]*\s+(?=["'“‘(\[]?[\p{Lu}\d])/gu)) {
      const at = match.index ?? 0;
      const before = /([\p{L}.]+)$/u.exec(line.slice(start, at))?.[1]?.toLowerCase() ?? "";
      if (match[0].startsWith(".") && (ABBREVIATIONS.has(before) || /^\p{L}$/u.test(before))) continue;
      const end = at + match[0].length;
      const sentence = line.slice(start, end).trim();
      if (sentence) out.push(sentence);
      start = end;
    }
    const tail = line.slice(start).trim();
    if (tail) out.push(tail);
  }
  return out;
}

/** The first `max` words of `text`, line breaks kept, with an ellipsis when something was cut. */
export function cutWords(text: string, max: number): string {
  let count = 0;
  for (const match of text.matchAll(/\S+/g)) {
    count += 1;
    if (count > max) return `${text.slice(0, match.index ?? 0).trimEnd()}…`;
  }
  return text;
}

const KEPT_LONG_WORDS = new Set(["september", "wednesday"]);

/**
 * Blanks every long word: a crude stand-in for a reader who skips the long words. It is a rule
 * about word length, not a model of any group of readers. Dates and numbers stay; so do names (a
 * capital in the middle of a sentence).
 */
export function maskLongWords(text: string): string {
  return text.replace(/[\p{L}][\p{L}'’]*/gu, (word, at: number) => {
    const letters = word.replace(/[^\p{L}]/gu, "");
    if (letters.length < LONG_WORD) return word;
    if (KEPT_LONG_WORDS.has(letters.toLowerCase())) return word;
    const first = letters[0] ?? "";
    if (first !== first.toLowerCase()) {
      const head = text.slice(0, at).replace(/[ \t]+$/, "");
      const startsSentence = head === "" || /[.!?…:\n]$/.test(head);
      if (!startsSentence) return word;
    }
    return MASK;
  });
}

export type ConditionId = "preview" | "first" | "marked" | "half" | "alone" | "masked";

export const CONDITIONS: ReadonlyArray<{ id: ConditionId; name: string; how: string }> = [
  {
    id: "preview",
    name: "Notification preview",
    how: `The subject and the first ${PREVIEW_CHARS} characters of the text: about two lines.`,
  },
  { id: "first", name: "First sentences", how: "The first sentence of each paragraph, nothing else." },
  { id: "marked", name: "Headings and bold", how: "The subject, the headings and the bold text only." },
  {
    id: "half",
    name: "First half",
    how: `The first half of the text (${MAX_SNIPPET_WORDS} words at most), then the reader gives up.`,
  },
  { id: "alone", name: "One paragraph alone", how: "A single paragraph, as in a forwarded screenshot." },
  {
    id: "masked",
    name: "Long words masked",
    how: `The first ${MAX_SNIPPET_WORDS} words only, with every word of ${LONG_WORD} letters or more blanked out, except a capitalised word inside a sentence (code's test for a name).`,
  },
];

export function conditionName(id: ConditionId): string {
  return CONDITIONS.find((condition) => condition.id === id)?.name ?? id;
}

export type SingleCondition = Exclude<ConditionId, "alone">;

function bodyPlain(paragraphs: readonly Paragraph[]): string {
  return paragraphs.map((paragraph) => paragraph.plain).join("\n\n");
}

/** What one kind of reader sees of the notice. Built by code alone; never more than 120 words. */
export function snippetFor(notice: Notice, condition: SingleCondition): string {
  const paragraphs = paragraphsOf(notice.body);
  const subject = notice.subject.replace(/\s+/g, " ").trim();
  switch (condition) {
    case "preview": {
      const flat = paragraphs.map((paragraph) => paragraph.plain.replace(/\s+/g, " ")).join(" ");
      let shown = flat;
      if (flat.length > PREVIEW_CHARS) {
        shown = flat.slice(0, PREVIEW_CHARS);
        const space = shown.lastIndexOf(" ");
        if (!/\s/.test(flat[PREVIEW_CHARS] ?? " ") && space > 0) shown = shown.slice(0, space);
        shown = `${shown.trimEnd()}…`;
      }
      return cutWords([subject ? `Subject: ${subject}` : "", shown].filter(Boolean).join("\n"), MAX_SNIPPET_WORDS);
    }
    case "first":
      return cutWords(
        paragraphs.map((paragraph) => sentencesOf(paragraph.plain)[0] ?? "").filter(Boolean).join("\n"),
        MAX_SNIPPET_WORDS,
      );
    case "marked":
      return cutWords(
        [subject, ...paragraphs.flatMap((paragraph) => paragraph.marked)].filter(Boolean).join("\n"),
        MAX_SNIPPET_WORDS,
      );
    case "half": {
      const plain = bodyPlain(paragraphs);
      const total = wordsOf(plain).length;
      return cutWords(plain, Math.min(MAX_SNIPPET_WORDS, Math.ceil(total / 2)));
    }
    case "masked":
      return maskLongWords(cutWords(bodyPlain(paragraphs), MAX_SNIPPET_WORDS));
  }
}

// ---------------------------------------------------------------- the plan: who is asked what

/**
 * What the reader is shown for the control reading of a yes or no fact: a text that says nothing.
 * A reader that gives the author's answers here is answering from the wording of the questions.
 */
export const BLANK_TEXT = "(Nothing is written here.)";

export type Ask = {
  /** Stable within a plan. */
  id: string;
  /** "blank" is the control reading, which belongs to no cell of the grid. */
  condition: ConditionId | "blank";
  factId: string;
  /** For "alone": which paragraph was shown. */
  paragraph?: number;
  phrasing: "main" | "opposite";
  question: string;
  /** The author's answer for this phrasing ("yes" and "no" swap for the opposite one). */
  expected: string;
  yesNo: boolean;
  snippet: string;
};

export type Plan = {
  asks: Ask[];
  snippets: Record<SingleCondition, string>;
  paragraphs: Paragraph[];
  kinds: Record<string, FactKind>;
  /** For each fact with a value: the paragraphs that say it. Only these are read alone. */
  homes: Record<string, number[]>;
};

function flip(answer: string): string {
  return answer.trim().toLowerCase().startsWith("y") ? "no" : "yes";
}

function yesNoOf(answer: string): string {
  return answer.trim().toLowerCase().startsWith("y") ? "yes" : "no";
}

/**
 * Every reading of a run, in order: each fact under each condition. A yes or no fact is asked in
 * both phrasings on the same text, and first of all on a blank text (the control). Read alone are,
 * for a fact with a value, the paragraphs that hold the value; for a yes or no fact, every real
 * paragraph.
 */
export function planRun(notice: Notice, facts: readonly Fact[], today: Day): Plan {
  const paragraphs = paragraphsOf(notice.body);
  const snippets: Record<SingleCondition, string> = {
    preview: snippetFor(notice, "preview"),
    first: snippetFor(notice, "first"),
    marked: snippetFor(notice, "marked"),
    half: snippetFor(notice, "half"),
    masked: snippetFor(notice, "masked"),
  };
  const kinds: Record<string, FactKind> = {};
  const homes: Record<string, number[]> = {};
  const asks: Ask[] = [];

  const push = (fact: Fact, condition: Ask["condition"], snippet: string, paragraph?: number) => {
    if (!snippet.trim()) return;
    const yesNo = kinds[fact.id] === "yesno";
    const base = { condition, factId: fact.id, yesNo, snippet, ...(paragraph !== undefined ? { paragraph } : {}) };
    const tag = `${condition}:${fact.id}:${paragraph ?? 0}`;
    asks.push({
      ...base,
      id: `${tag}:main`,
      phrasing: "main",
      question: fact.question.trim(),
      expected: yesNo ? yesNoOf(fact.answer) : fact.answer.trim(),
    });
    if (yesNo && fact.opposite?.trim()) {
      asks.push({
        ...base,
        id: `${tag}:opposite`,
        phrasing: "opposite",
        question: fact.opposite.trim(),
        expected: flip(fact.answer),
      });
    }
  };

  for (const fact of facts) {
    kinds[fact.id] = kindOf(fact.answer, today);
    if (kinds[fact.id] !== "yesno") {
      homes[fact.id] = paragraphs
        .filter((paragraph) => holdsValue(paragraph.plain, fact.answer, today, false))
        .map((paragraph) => paragraph.index);
    }
  }

  // The control comes first, so that a cell can be decided as soon as its own readings are in.
  if (paragraphs.length > 0) {
    for (const fact of facts) if (kinds[fact.id] === "yesno") push(fact, "blank", BLANK_TEXT);
  }

  for (const condition of CONDITIONS) {
    for (const fact of facts) {
      if (condition.id !== "alone") {
        push(fact, condition.id, snippets[condition.id]);
        continue;
      }
      const read =
        kinds[fact.id] === "yesno"
          ? paragraphs.filter((paragraph) => paragraph.words >= MIN_ALONE_WORDS)
          : paragraphs.filter((paragraph) => homes[fact.id]?.includes(paragraph.index));
      for (const paragraph of read) {
        push(fact, "alone", cutWords(paragraph.plain, MAX_SNIPPET_WORDS), paragraph.index);
      }
    }
  }
  return { asks, snippets, paragraphs, kinds, homes };
}

export const READ_SYSTEM =
  "You are a reader in a hurry. You see only a small part of a notice. Answer the question from that text alone, in five words or fewer. If the text does not say, answer: not stated";

export const YES_NO_SYSTEM =
  "You are a reader in a hurry. You see only a small part of a notice. Answer the question from that text alone with yes or no. If the text does not say, answer: not stated";

export const YES_NO_CHOICES = ["yes", "no", "not stated"] as const;

export const RETRY_LINE = "Your last reply was not a short answer. Answer in five words or fewer, or write: not stated";

export const YES_NO_RETRY_LINE = `Your last reply was not a plain yes or no. Answer with exactly one of: ${YES_NO_CHOICES.join(" | ")}`;

/** The prompt for one reading. The author's answer is not in it. */
export function readPrompt(ask: Ask): string {
  return ask.yesNo
    ? `Text:\n${ask.snippet}\n\nQuestion: ${ask.question}\nAnswer with one of: yes, no, not stated`
    : `Text:\n${ask.snippet}\n\nQuestion: ${ask.question}\nAnswer in five words or fewer. If the text does not say, write: not stated`;
}

// ---------------------------------------------------------------- the size of a run

/** What makes two readings one model call: the same question, of the same kind, on the same text. */
export function readingKey(ask: Ask): string {
  return `${ask.yesNo ? "yn" : "v"}\u0000${ask.question}\u0000${ask.expected}\u0000${ask.snippet}`;
}

export type RunSize = {
  /** The kinds of reader: the reading conditions. */
  readers: number;
  facts: number;
  /** Questions put: one for a fact with a value, two for a yes or no (both phrasings). */
  questions: number;
  /** Readings planned: one question on one text. */
  readings: number;
  /** Of those readings, the ones on a blank text (the control of each yes or no fact). */
  control: number;
  /** Model calls when no reply is refused: the same question on the same text is put once. */
  calls: number;
  /** Model calls when every first reply is refused: each is asked for once more, never a third time. */
  maxCalls: number;
};

/** How big a run is, counted from the plan before a single call is made. */
export function runSize(plan: Plan, facts: readonly Fact[]): RunSize {
  const calls = new Set(plan.asks.map(readingKey)).size;
  return {
    readers: CONDITIONS.length,
    facts: facts.length,
    questions: facts.reduce((sum, fact) => sum + (plan.kinds[fact.id] === "yesno" && fact.opposite?.trim() ? 2 : 1), 0),
    readings: plan.asks.length,
    control: plan.asks.filter((ask) => ask.condition === "blank").length,
    calls,
    maxCalls: calls * 2,
  };
}

// ---------------------------------------------------------------- the grid

export type Reading = {
  askId: string;
  /** Every reply the model gave for this reading, in order (two when the first was refused). */
  replies: string[];
  /** Model calls spent: 0 when the same text and question were already read in this run. */
  calls: number;
  verdict: Verdict;
};

export type RunCost = {
  readings: number;
  /** Model calls actually made for those readings. */
  calls: number;
  /** Readings whose first reply was refused and asked for once more. */
  askedAgain: number;
  /** Readings that repeated a question already put to the same text, and cost no call. */
  reused: number;
};

/** What a run cost so far, counted from its readings. */
export function runCost(readings: readonly Reading[]): RunCost {
  return {
    readings: readings.length,
    calls: readings.reduce((sum, reading) => sum + reading.calls, 0),
    askedAgain: readings.filter((reading) => reading.calls > 1).length,
    reused: readings.filter((reading) => reading.calls === 0).length,
  };
}

/** "unclear": the reader gave no clear answer, even when asked twice. It is not a pass. */
export type CellState = "pass" | "miss" | "wrong" | "guess" | "unclear" | "pending";

export type Cell = {
  factId: string;
  condition: ConditionId;
  state: CellState;
  /** Code's reason, in plain words. */
  reason: string;
  asks: Ask[];
  /** The paragraphs that passed alone (for "alone"). */
  where: number[];
};

export type Grid = {
  cells: Cell[];
  passed: number;
  total: number;
  percent: number;
  /** False while a reading of some cell is still missing. */
  complete: boolean;
  /**
   * Yes or no facts whose author's answers the reader also gave on a blank text. It is guessing
   * them from the questions, so none of its readings of these facts counts.
   */
  blind: string[];
};

/** The control readings of a yes or no fact: its questions, put to a blank text. */
export function controlAsks(plan: Plan, factId: string): Ask[] {
  return plan.asks.filter((ask) => ask.condition === "blank" && ask.factId === factId);
}

function unitKey(ask: Ask): number {
  return ask.paragraph ?? 0;
}

/**
 * The survival grid: one cell for each fact under each condition, decided by code from the
 * verdicts. A cell passes when one text (the snippet, or one paragraph alone) gave the right
 * answer to every phrasing asked on it. For a yes or no fact there is one more condition: the
 * reader must not have given those same answers on a blank text. Two opposite phrasings catch a
 * reader that always says yes; the blank text catches one that says what each question suggests.
 */
export function buildGrid(plan: Plan, facts: readonly Fact[], readings: readonly Reading[]): Grid {
  const byAsk = new Map(readings.map((reading) => [reading.askId, reading]));
  const cells: Cell[] = [];
  const blind: string[] = [];
  const unchecked = new Set<string>();
  for (const fact of facts) {
    const controls = controlAsks(plan, fact.id);
    if (controls.length === 0) continue;
    if (controls.some((ask) => !byAsk.has(ask.id))) unchecked.add(fact.id);
    else if (controls.every((ask) => byAsk.get(ask.id)?.verdict.status === "right")) blind.push(fact.id);
  }
  for (const condition of CONDITIONS) {
    for (const fact of facts) {
      const asks = plan.asks.filter((ask) => ask.condition === condition.id && ask.factId === fact.id);
      const base = { factId: fact.id, condition: condition.id, asks };
      if (asks.length === 0) {
        const reason =
          condition.id === "alone"
            ? plan.kinds[fact.id] === "yesno"
              ? "No paragraph is long enough to be read alone."
              : "No paragraph says this answer as the author wrote it, so none was read alone."
            : "This reader had nothing to read.";
        cells.push({ ...base, state: "miss", reason, where: [] });
        continue;
      }
      if (unchecked.has(fact.id) || asks.some((ask) => !byAsk.has(ask.id))) {
        cells.push({ ...base, state: "pending", reason: "Not read yet.", where: [] });
        continue;
      }
      const units = new Map<number, Verdict[]>();
      for (const ask of asks) {
        const list = units.get(unitKey(ask)) ?? [];
        list.push(byAsk.get(ask.id)!.verdict);
        units.set(unitKey(ask), list);
      }
      const where: number[] = [];
      let passed = false;
      let guess = false;
      let wrong: Verdict | null = null;
      let invalid = false;
      for (const [unit, verdicts] of units) {
        const right = verdicts.filter((verdict) => verdict.status === "right").length;
        if (right === verdicts.length) {
          passed = true;
          if (unit > 0) where.push(unit);
          continue;
        }
        const firstWrong = verdicts.find((verdict) => verdict.status === "wrong");
        if (right > 0 && firstWrong) guess = true;
        if (firstWrong && !wrong) wrong = firstWrong;
        if (verdicts.some((verdict) => verdict.status === "invalid")) invalid = true;
      }
      if (passed && blind.includes(fact.id)) {
        cells.push({
          ...base,
          state: "guess",
          reason: "The reader gives these answers on a blank text too: a guess from the questions, so it does not count.",
          where: [],
        });
      } else if (passed) {
        const reason =
          condition.id === "alone"
            ? `Stands alone in paragraph ${where.join(" and ")}.`
            : asks.length > 1
              ? "Right in both phrasings."
              : "The reader found it.";
        cells.push({ ...base, state: "pass", reason, where });
      } else if (guess) {
        cells.push({
          ...base,
          state: "guess",
          reason: "Right in one phrasing, wrong in the opposite one: a guess, so it does not count.",
          where,
        });
      } else if (wrong) {
        cells.push({ ...base, state: "wrong", reason: `The reader took a wrong answer. ${wrong.why}`, where });
      } else if (invalid) {
        // Empty, too long, or neither yes nor no, twice over. Not a pass, and not a "not found" either.
        cells.push({ ...base, state: "unclear", reason: "No clear answer, even when asked twice.", where });
      } else {
        const partly = asks.length > 1 && [...units.values()].some((v) => v.some((x) => x.status === "right"));
        cells.push({
          ...base,
          state: "miss",
          reason: partly
            ? "Only one of the two phrasings could be answered."
            : "Not found: the reader said the text does not state it.",
          where,
        });
      }
    }
  }
  const passed = cells.filter((cell) => cell.state === "pass").length;
  const total = cells.length;
  return {
    cells,
    passed,
    total,
    percent: total > 0 ? Math.round((passed / total) * 100) : 0,
    complete: cells.every((cell) => cell.state !== "pending"),
    blind,
  };
}

export function cellOf(grid: Grid, factId: string, condition: ConditionId): Cell | undefined {
  return grid.cells.find((cell) => cell.factId === factId && cell.condition === condition);
}

// ---------------------------------------------------------------- checking the set-up

export type Setup = {
  /** What stops a run. */
  problems: string[];
  /** What a run will show anyway, said up front. */
  warnings: Array<{ factId: string; text: string }>;
};

export function checkSetup(notice: Notice, facts: readonly Fact[], today: Day): Setup {
  const problems: string[] = [];
  const warnings: Setup["warnings"] = [];
  const paragraphs = paragraphsOf(notice.body);
  if (paragraphs.length === 0) problems.push("Write or paste a notice first.");
  if (facts.length === 0) problems.push("Add at least one fact the reader must get.");
  if (facts.length > MAX_FACTS) problems.push(`Keep to ${MAX_FACTS} facts: that is this demo's limit for one run.`);
  facts.forEach((fact, at) => {
    const name = `Fact ${at + 1}`;
    if (!fact.question.trim()) problems.push(`${name} needs a question.`);
    if (!fact.answer.trim()) problems.push(`${name} needs an answer.`);
    if (!fact.question.trim() || !fact.answer.trim()) return;
    if (!foldText(fact.answer)) {
      problems.push(`${name}: the answer needs at least a word or a number.`);
      return;
    }
    if (isYesNo(fact.answer)) {
      if (!fact.opposite?.trim()) {
        problems.push(`${name} is a yes or no: add the opposite question, so that a reader who always says yes, or always no, fails.`);
      } else if (foldText(fact.opposite) === foldText(fact.question)) {
        problems.push(`${name}: the opposite question must be a different question.`);
      }
      return;
    }
    if (paragraphs.length > 0 && !paragraphs.some((p) => holdsValue(p.plain, fact.answer, today, false))) {
      warnings.push({
        factId: fact.id,
        text: `The body of the notice never says "${fact.answer.trim()}". The one-paragraph reader is not asked for it, and the other readers are unlikely to find it.`,
      });
    }
  });
  return { problems, warnings };
}

// ---------------------------------------------------------------- the rewrite

export type Lift = {
  factId: string;
  /** The paragraph of the original it was taken from. */
  paragraph: number;
  /** The original words, unchanged. */
  sentence: string;
};

/** A moved passage is at most this long; a longer paragraph is left where it is. */
export const MAX_LIFT_WORDS = 45;

export type RewriteJob = {
  /** The facts with a value: the model writes one line for each. */
  valueFacts: Fact[];
  /** The yes or no facts. The model is never asked to restate one: code moves the original sentence. */
  yesNoFacts: Fact[];
  system: string;
  prompt: string;
};

export const REWRITE_SYSTEM =
  "You turn questions and answers from a notice into short, plain sentences for a reader in a hurry. Copy every answer exactly as it is written. Do not add dates, times, numbers or anything else.";

export function rewritePrompt(subject: string, valueFacts: readonly Fact[]): string {
  const list = valueFacts
    .map((fact, at) => `${at + 1}. Question: ${fact.question.trim()}\n   Answer: ${fact.answer.trim()}`)
    .join("\n");
  return [
    subject.trim() ? `Notice subject: ${subject.trim()}\n` : "",
    list,
    "",
    "Write one short sentence for each answer, one sentence per line, in the same order. Each sentence must make sense by itself, use the words of its question and contain its answer word for word.",
    "",
    "Example of the shape (other facts, do not copy them):",
    "The library closes at 4 pm on Friday.",
    "Parking behind the hall is free.",
    "",
    // A small model carries on from the last thing it read: end on the task, not on the example.
    valueFacts.length === 1
      ? "Now write the sentence for the answer above:"
      : `Now write the ${valueFacts.length} sentences for the answers above, one per line:`,
  ]
    .join("\n")
    .trim();
}

/** What the rewrite asks of the model: one line for each fact that has a value, and nothing else. */
export function planRewrite(notice: Notice, facts: readonly Fact[], today: Day): RewriteJob {
  const valueFacts = facts.filter((fact) => kindOf(fact.answer, today) !== "yesno");
  const yesNoFacts = facts.filter((fact) => kindOf(fact.answer, today) === "yesno");
  return { valueFacts, yesNoFacts, system: REWRITE_SYSTEM, prompt: rewritePrompt(notice.subject, valueFacts) };
}

const ENDS_STATEMENT = /[.!…]["'”’)\]]*$/;
const ENDS_LINE = /[.!?…:]["'”’)\]]*$/;
/** "Please do not ask Dr." / "Singh to rebook it.": a title or an initial at the end of a line is not a full stop. */
const ENDS_IN_TITLE = /(?<![\p{L}.])(?:mr|mrs|ms|dr|st|\p{L})\.$/iu;

/**
 * The sentences of a paragraph that could be moved to the top: statements of four words or more,
 * and no longer than a moved passage may be. So no reader is shown more than that to test one.
 *
 * Only whole sentences. In a text with hard line breaks ("You do not" / "need to rebook any
 * appointment.") the second line is a part of a sentence, and a part can lose the "not" of the
 * whole. So a candidate must end as a statement does (the paragraph's very last words may lack
 * their full stop), and the start of a line is not a candidate when the line before it stopped in
 * the middle of a sentence. A heading, and a short greeting that ends in a comma, do not count as
 * stopping in the middle.
 */
export function liftCandidates(paragraph: Paragraph): string[] {
  const out: string[] = [];
  let open = false;
  let first = true;
  const lines = paragraph.raw.split("\n");
  for (const [index, raw] of lines.entries()) {
    const line = stripMarkup(raw);
    if (!line) continue;
    const sentences = sentencesOf(line);
    sentences.forEach((sentence, at) => {
      const count = wordsOf(sentence).length;
      // The end of the paragraph ends a sentence too, when only the full stop is missing.
      const last = index === lines.length - 1 && at === sentences.length - 1;
      const ends = ENDS_STATEMENT.test(sentence) ? !ENDS_IN_TITLE.test(sentence) : last && /[\p{L}\p{N}]$/u.test(sentence);
      const whole = ends && !(at === 0 && open);
      if (whole && count >= 4 && count <= MAX_LIFT_WORDS) out.push(sentence);
    });
    const heading = /^[ \t]{0,3}#{1,6}[ \t]/.test(raw);
    const greeting = first && /,$/.test(line) && wordsOf(line).length <= 6;
    open = !heading && !greeting && (ENDS_IN_TITLE.test(line) || !ENDS_LINE.test(line));
    first = false;
  }
  return out;
}

/**
 * The two readings that test one sentence alone for a yes or no fact. The sentence is moved to
 * the top only when the reader answers both phrasings right from it.
 */
export function liftAsks(fact: Fact, paragraph: number, sentence: string, at: number): Ask[] {
  const base = { condition: "alone" as const, factId: fact.id, paragraph, yesNo: true, snippet: sentence };
  return [
    { ...base, id: `lift:${fact.id}:${at}:main`, phrasing: "main", question: fact.question.trim(), expected: yesNoOf(fact.answer) },
    {
      ...base,
      id: `lift:${fact.id}:${at}:opposite`,
      phrasing: "opposite",
      question: (fact.opposite ?? "").trim(),
      expected: flip(fact.answer),
    },
  ];
}

/** The paragraph that answered a yes or no fact in both phrasings when read alone, if there is one. */
export function homeOf(fact: Fact, plan: Plan, grid: Grid): Paragraph | null {
  const cell = cellOf(grid, fact.id, "alone");
  if (!cell || cell.state !== "pass") return null;
  return plan.paragraphs.find((paragraph) => paragraph.index === cell.where[0]) ?? null;
}

/** A whole paragraph as one passage to move, when it is short enough. */
export function wholeParagraph(paragraph: Paragraph): string | null {
  return paragraph.words <= MAX_LIFT_WORDS ? paragraph.plain.replace(/\s+/g, " ").trim() : null;
}

export type CheckedLine = { text: string; factIds: string[] };

export type LineCheck =
  | { ok: true; lines: CheckedLine[]; dropped: string[] }
  | { ok: false; problem: string };

function cleanLine(line: string): string {
  return line
    .replace(/\*\*/g, "")
    .replace(/^\s*(?:[-*•–]+|\d+[.)])\s*/, "")
    .replace(/^\s*#+\s*/, "")
    .replace(/^\s*(?:answer|sentence|fact|line)\s*\d*\s*[:\-]\s*/i, "")
    .trim()
    .replace(/^["“”‘`]+|["“”’`]+$/g, "")
    .trim();
}

function valuesIn(text: string, today: Day): { dates: DateHit[]; times: TimeHit[]; numbers: NumberHit[] } {
  const s = scan(text, today);
  return { dates: s.dates, times: s.times, numbers: s.numbers };
}

/** Words of a question that say nothing about what it asks. */
const QUESTION_STOP = new Set([
  "what", "when", "where", "who", "whom", "which", "why", "how", "much", "many", "long", "time", "day", "date",
  "do", "does", "did", "will", "would", "can", "could", "should", "shall", "must", "may", "might", "have", "has",
  "had", "be", "been", "was", "were", "their", "our", "your", "my", "his", "her", "its", "i", "we", "you", "they",
  "this", "that", "these", "those", "there", "any", "some", "all", "still", "not", "no",
]);

/** The words of a question that say what it is about, folded: "clinic", "open", "address". */
export function keyWordsOf(question: string): string[] {
  const out: string[] = [];
  for (const match of question.matchAll(WORD_RE)) {
    const raw = match[0].toLowerCase().replace(/[’']/g, "'");
    if (QUESTION_STOP.has(raw) || ANSWER_STOP.has(raw)) continue;
    const folded = foldWord(match[0]);
    if (folded && !out.includes(folded)) out.push(folded);
  }
  return out;
}

function foldedWords(text: string): Set<string> {
  return new Set((text.match(WORD_RE) ?? []).map(foldWord));
}

const DIGIT_TOKEN_RE = /[\p{L}\p{N}]*\d[\p{L}\p{N}]*/gu;

/**
 * What a line holds that the model was never given and the notice does not say: a date, time or
 * number, any other token with a digit in it ("3rd", "6hrs"), or a name (a capital inside the
 * sentence). Null when there is nothing of the kind.
 */
function addedTo(
  line: string,
  allowed: { dates: DateHit[]; times: TimeHit[]; numbers: NumberHit[] },
  sourceWords: ReadonlySet<string>,
  sourceDigitTokens: ReadonlySet<string>,
  today: Day,
): string | null {
  const has = valuesIn(line, today);
  // A weekday the author never wrote for that day must at least be the calendar's.
  const ownWeekday = (hit: DateHit) =>
    hit.weekday !== undefined &&
    !allowed.dates.some((a) => sameDay(a, hit) && a.weekday === hit.weekday) &&
    !hit.keys.some((key) => weekdayOf(key) === hit.weekday);
  const strayDate = has.dates.find((hit) => !allowed.dates.some((a) => sameWrittenDay(a, hit)) || ownWeekday(hit));
  const strayTime = has.times.find((hit) => !allowed.times.some((a) => sameWrittenTime(a, hit)));
  const strayNumber = has.numbers.find((hit) => !allowed.numbers.some((a) => a.value === hit.value));
  const stray = strayDate?.text ?? strayTime?.text ?? strayNumber?.text;
  if (stray) return stray.trim();

  const spans = [...has.dates, ...has.times, ...has.numbers];
  const inside = (start: number, end: number) => spans.some((span) => start >= span.start && end <= span.end);
  for (const match of line.matchAll(DIGIT_TOKEN_RE)) {
    const start = match.index ?? 0;
    if (inside(start, start + match[0].length)) continue;
    if (!sourceDigitTokens.has(match[0].toLowerCase())) return match[0];
  }
  const written = [...has.dates, ...has.times];
  let first = true;
  for (const match of line.matchAll(WORD_RE)) {
    const word = match[0];
    const start = match.index ?? 0;
    const wasFirst = first;
    first = false;
    const initial = word[0] ?? "";
    if (wasFirst || word.length < 2 || initial === initial.toLowerCase()) continue;
    // A month or weekday inside a date code has already compared, "pm" inside a time.
    if (written.some((span) => start >= span.start && start < span.end)) continue;
    // After a colon or an opening quote a capital starts a clause, as it starts a sentence.
    if (/[:;(“"‘]\s*$/.test(line.slice(0, start))) continue;
    if (ANSWER_STOP.has(word.toLowerCase()) || sourceWords.has(foldWord(word))) continue;
    return word;
  }
  return null;
}

/**
 * Does a line turn its fact round? A word filter, not a reading of the sentence: it only looks
 * for a negating word ("not", "no", "never", "without", "cannot", "n't" and the like).
 *
 * - A line that has one where neither the question nor the answer does is refused: "The clinic
 *   does not open on 1 March" for "When does the clinic open?".
 * - A line that has none where the question or the answer does is refused too: "The pool is open
 *   on 5 March" for "When is the pool not open?".
 *
 * Returns what is wrong, or null. It does not catch a line that moves the "not" to another word,
 * or says the opposite without one ("closed" for "open").
 */
export function negationSlip(line: string, facts: readonly Fact[]): string | null {
  const negated = facts.find((fact) => hasNegation(`${fact.question} ${fact.answer}`));
  if (hasNegation(line) && !negated) {
    return `"${line}" says "${negationIn(line)}", which its question and answer do not.`;
  }
  if (!hasNegation(line) && negated) {
    return `"${line}" leaves out the "${negationIn(`${negated.question} ${negated.answer}`)}" of its question.`;
  }
  return null;
}

/**
 * Checks the lines the model wrote for the top of the notice.
 *
 * - Each fact value must be in a line: the same day (and weekday, if written), the same minute,
 *   the same number, a phone number as a number of its own, a text value word for word.
 * - The values must come in the order of the questions, and a line must use a word of the
 *   question it answers: an answer that sits with another question is refused.
 * - A line may not be a question or a bare value, may not hold a name or a numbered thing that is
 *   in neither the notice nor the facts, and may hold no date, time or number but its own answer
 *   and what the subject and the questions say.
 * - A line must keep its fact's negation and add none (see `negationSlip`).
 *
 * Lines that hold no fact are dropped. Any failure refuses the whole reply. What is not checked:
 * the other words of a line. Code does not know whether the sentence around a value is true.
 */
export function checkLines(reply: string, valueFacts: readonly Fact[], notice: Notice, today: Day): LineCheck {
  const candidates = reply
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map(cleanLine)
    .filter(Boolean)
    .flatMap((line) => sentencesOf(line))
    .map((sentence) => sentence.trim())
    .filter(Boolean);
  if (candidates.length === 0) return { ok: false, problem: "The reply was empty." };

  const wordsAt = candidates.map(foldedWords);
  const linked = (at: number, fact: Fact) => {
    const keys = keyWordsOf(fact.question);
    return keys.length === 0 || keys.some((key) => wordsAt[at]?.has(key));
  };
  const holders = new Map<string, Fact[]>();
  const missing: Fact[] = [];
  let latest = -1;
  let outOfOrder = false;
  for (const fact of valueFacts) {
    const held = candidates.flatMap((candidate, at) => (holdsValue(candidate, fact.answer, today, true) ? [at] : []));
    // An answer's line is the one that holds it and uses its question's words; failing that, the
    // first that holds it.
    const at = held.find((index) => linked(index, fact)) ?? held[0];
    const line = at === undefined ? undefined : candidates[at];
    if (at === undefined || line === undefined) {
      missing.push(fact);
      continue;
    }
    // A line that comes before an earlier answer's line means the answers were shuffled, and a
    // shuffled answer may sit with another question.
    if (at < latest) outOfOrder = true;
    latest = Math.max(latest, at);
    holders.set(line, [...(holders.get(line) ?? []), fact]);
  }
  if (missing.length > 0) {
    return {
      ok: false,
      problem: `The reply left out or changed ${missing.map((fact) => `"${fact.answer.trim()}"`).join(" and ")}.`,
    };
  }
  if (outOfOrder) {
    return { ok: false, problem: "The answers are not in the order of the questions, so one may sit with the wrong question." };
  }

  // What the model was given (subject, questions, answers) and what the notice itself says.
  const source = [
    notice.subject,
    stripMarkup(notice.body),
    ...valueFacts.flatMap((fact) => [fact.question, fact.answer]),
  ].join("\n");
  const given = [notice.subject, ...valueFacts.map((fact) => fact.question)].join("\n");
  const allowed = valuesIn(source, today);
  const sourceWords = foldedWords(source);
  const sourceDigitTokens = new Set(source.toLowerCase().match(DIGIT_TOKEN_RE) ?? []);
  const lines: CheckedLine[] = [];
  for (const candidate of candidates) {
    const facts = holders.get(candidate);
    if (!facts || lines.some((line) => line.text === candidate)) continue;
    const count = wordsOf(candidate).length;
    if (count < 4) return { ok: false, problem: `"${candidate}" is not a full sentence.` };
    if (count > 30) return { ok: false, problem: `One line runs to ${count} words: too long for a top line.` };
    if (candidate.endsWith("?")) return { ok: false, problem: `"${candidate}" is a question, not a statement.` };
    const added = addedTo(candidate, allowed, sourceWords, sourceDigitTokens, today);
    if (added) return { ok: false, problem: `The reply adds "${added}", which is not in the notice.` };
    // The model saw the subject, the questions and the answers, not the notice. A date, time or
    // number in a line that is not that line's own answer came from another fact or from nowhere.
    const own = valuesIn([given, ...facts.map((fact) => fact.answer)].join("\n"), today);
    const has = valuesIn(candidate, today);
    const other =
      has.dates.find((hit) => !own.dates.some((a) => sameWrittenDay(a, hit)))?.text ??
      has.times.find((hit) => !own.times.some((a) => sameWrittenTime(a, hit)))?.text ??
      has.numbers.find((hit) => !own.numbers.some((a) => a.value === hit.value))?.text;
    if (other) {
      return { ok: false, problem: `"${other.trim()}" is not the answer to its line's question: a line may hold only its own answer.` };
    }
    const slip = negationSlip(candidate, facts);
    if (slip) return { ok: false, problem: slip };
    const at = candidates.indexOf(candidate);
    if (!facts.some((fact) => linked(at, fact))) {
      return { ok: false, problem: `"${candidate}" does not use the words of its question.` };
    }
    lines.push({ text: /[.!]$/.test(candidate) ? candidate : `${candidate}.`, factIds: facts.map((fact) => fact.id) });
  }
  return { ok: true, lines, dropped: candidates.filter((candidate) => !holders.has(candidate)) };
}

export type BlockLine = { text: string; by: "model" | "code"; factIds: string[] };

/** The new top lines, in the author's fact order: the model's checked lines and code's moved sentences. */
export function assembleBlock(facts: readonly Fact[], lines: readonly CheckedLine[], lifts: readonly Lift[]): BlockLine[] {
  const block: BlockLine[] = [];
  for (const fact of facts) {
    const line = lines.find((candidate) => candidate.factIds.includes(fact.id));
    if (line) {
      if (!block.some((entry) => entry.text === line.text)) block.push({ text: line.text, by: "model", factIds: line.factIds });
      continue;
    }
    const lift = lifts.find((candidate) => candidate.factId === fact.id);
    if (lift && !block.some((entry) => entry.text === lift.sentence)) {
      block.push({ text: lift.sentence, by: "code", factIds: [fact.id] });
    }
  }
  return block;
}

function isGreeting(paragraph: Paragraph): boolean {
  const plain = paragraph.plain.trim();
  if (paragraph.words > 6 || plain.includes("\n")) return false;
  return /^(dear|hello|hi|hey|good (morning|afternoon|evening)|to (all|our|everyone))\b/i.test(plain) || /[,:]$/.test(plain);
}

/**
 * The rewritten notice: the block's lines in bold, each its own paragraph, on top (after a
 * greeting, if there is one). The original text below is not touched.
 */
export function buildRewrite(notice: Notice, block: readonly BlockLine[]): Notice {
  const paragraphs = paragraphsOf(notice.body);
  // A line that is already a paragraph of its own (a notice rewritten before) is not added twice.
  const top = block
    .filter((line) => !paragraphs.some((paragraph) => paragraph.plain === line.text))
    .map((line) => `**${line.text}**`);
  const first = paragraphs[0];
  const parts =
    first && isGreeting(first)
      ? [first.raw, ...top, ...paragraphs.slice(1).map((paragraph) => paragraph.raw)]
      : [...top, ...paragraphs.map((paragraph) => paragraph.raw)];
  return { subject: notice.subject, body: parts.join("\n\n") };
}

export type RewriteCheck = { ok: true } | { ok: false; problem: string };

/**
 * The last word on a rewrite, on the finished text: the subject is the same, every original
 * paragraph is still there in order and unchanged, every fact value is still in the notice, every
 * sentence code moved is there word for word (so its "no" or "not" is too), and no line the model
 * wrote adds a negating word or drops the one its question or answer has.
 */
export function verifyRewrite(
  original: Notice,
  rewritten: Notice,
  facts: readonly Fact[],
  block: readonly BlockLine[],
  today: Day,
): RewriteCheck {
  if (original.subject !== rewritten.subject) return { ok: false, problem: "The subject was changed." };
  const before = paragraphsOf(original.body).map((paragraph) => paragraph.raw);
  const after = paragraphsOf(rewritten.body);
  let at = 0;
  for (const paragraph of after) {
    if (at < before.length && paragraph.raw === before[at]) at += 1;
  }
  if (at < before.length) return { ok: false, problem: "A paragraph of the original was lost or changed." };
  const plain = after.map((paragraph) => paragraph.plain).join("\n\n");
  for (const fact of facts) {
    if (kindOf(fact.answer, today) === "yesno") continue;
    const wasThere = paragraphsOf(original.body).some((p) => holdsValue(p.plain, fact.answer, today, true));
    const inBlock = block.some((line) => line.factIds.includes(fact.id));
    if ((wasThere || inBlock) && !holdsValue(plain, fact.answer, today, true)) {
      return { ok: false, problem: `"${fact.answer.trim()}" is no longer in the notice.` };
    }
  }
  // What code may move: a whole sentence of the original, or a whole short paragraph. A part of a
  // sentence is not enough, because "need to rebook" is a part of "do not need to rebook".
  const movable = new Set<string>();
  for (const paragraph of paragraphsOf(original.body)) {
    for (const sentence of liftCandidates(paragraph)) movable.add(sentence);
    const whole = wholeParagraph(paragraph);
    if (whole) movable.add(whole);
  }
  for (const line of block) {
    if (!plain.includes(line.text)) return { ok: false, problem: "A top line is missing from the finished notice." };
    if (line.by === "code" && !movable.has(line.text)) {
      return { ok: false, problem: "A moved sentence is not word for word from the original." };
    }
    if (line.by === "model") {
      const slip = negationSlip(line.text, facts.filter((fact) => line.factIds.includes(fact.id)));
      if (slip) return { ok: false, problem: slip };
    }
  }
  return { ok: true };
}
