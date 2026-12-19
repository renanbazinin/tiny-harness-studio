/**
 * SafeNote's guarantees. Pure code: no React, no DOM, no clock ("today" is always an argument).
 *
 * The model does two small jobs per sentence: name the phrase that says the same thing (or
 * "none"), and point at the day, time, amount and place in the sentence. Everything here decides
 * what happens to those replies:
 *
 * - a phrase is used only if the reply names exactly one phrase on the list, its key words are in
 *   the sentence, and the sentence and the phrase agree about "no" (`checkMatch`);
 * - a detail is used only if it is written in the sentence (`checkSlots`); the date, the clock time
 *   and the money are then worked out and formatted by code (`resolveDay`, `renderPhrase`);
 * - a number, day, time or place in the sentence that found no place in the note is reported
 *   (`leftOut`);
 * - the note is put together from the phrasebook's own text (`assembleNote`). No word the model
 *   wrote is ever copied into it;
 * - nothing is handed out for copying until the sender has approved every line (`copyGate`,
 *   `copyText`), and an approval stands only for the note, the phrase and the English it was
 *   given for.
 *
 * The checks on a phrase are word filters: lists of key words and of words that say no. They do
 * not understand a sentence. Whether a phrase that passes them really says what the sentence
 * means is the model's call, and code cannot check it. That is what the approval step is for: the
 * sender reads what each line says, in English built by code, and ticks it or does not.
 */
import { clip } from "../kit/index.js";
import {
  BOOK,
  LOCALE,
  type AnyLang,
  type Phrase,
  type Phrasebook,
  type Place,
  type Reply,
  type SlotKind,
} from "./phrasebook.js";

// ---------- Words ----------

const fold = (text: string) => text.toLowerCase().replace(/[‘’`]/g, "'");

/** Words in "-ing" that are things, not doings: "meeting" must not become "meet", nor "outing" "out". */
const WHOLE = new Set(["meeting", "outing", "evening", "morning", "during", "nothing", "something", "anything", "everything", "building", "clothing", "wedding"]);

/** A rough stem, the same on both sides of every comparison: "nuts" and "nut", "signed" and "sign". */
export function stem(word: string): string {
  let w = word;
  if (WHOLE.has(w)) return w;
  if (w.length > 4 && w.endsWith("ies")) w = `${w.slice(0, -3)}y`;
  else if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !/(?:ss|us|is)$/.test(w)) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith("e")) w = w.slice(0, -1);
  return w;
}

/**
 * The text's words, lower case and stemmed. Apostrophes vanish: "don't" is "dont". The short
 * endings go first, so that "I'll" is not the word "ill" and "I'd" is not "id".
 */
export function wordsOf(text: string): string[] {
  return fold(text)
    .replace(/\bp\.e\./g, "pe")
    .replace(/'(?:ll|d|ve|re|m|s)\b/g, " ")
    .replace(/'/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(stem);
}

type Probe = { words: string[]; joined: string; hasAmount: boolean };

function probeOf(text: string): Probe {
  const words = wordsOf(text);
  return { words, joined: ` ${words.join(" ")} `, hasAmount: findDetails(text).amounts.length > 0 };
}

function termHit(probe: Probe, term: string): boolean {
  if (term === "#amount") return probe.hasAmount;
  if (term.endsWith("*")) {
    const prefix = term.slice(0, -1);
    return probe.words.some((word) => word.startsWith(prefix));
  }
  const words = wordsOf(term);
  if (words.length === 1) return probe.words.includes(words[0]!);
  return words.length > 0 && probe.joined.includes(` ${words.join(" ")} `);
}

// ---------- Templates ----------

export type Piece =
  | { kind: "text"; text: string; optional: number | null }
  | { kind: "slot"; slot: SlotKind; form: string; optional: number | null };

const FORMS: Record<SlotKind, readonly string[]> = {
  amount: [""],
  day: ["on", "by"],
  time: ["at", "by"],
  place: ["to", "at"],
};

/** Reads a template: plain text, `{slot.form}` and `[optional pieces]`. Throws on a malformed one. */
export function parseTemplate(template: string): Piece[] {
  const pieces: Piece[] = [];
  let group: number | null = null;
  let groups = 0;
  let text = "";
  const flush = () => {
    if (text) pieces.push({ kind: "text", text, optional: group });
    text = "";
  };
  for (let i = 0; i < template.length; i++) {
    const ch = template[i]!;
    if (ch === "[") {
      if (group !== null) throw new Error(`Nested "[" in "${template}".`);
      flush();
      group = groups++;
    } else if (ch === "]") {
      if (group === null) throw new Error(`Stray "]" in "${template}".`);
      flush();
      group = null;
    } else if (ch === "{") {
      const close = template.indexOf("}", i);
      if (close < 0) throw new Error(`Unclosed "{" in "${template}".`);
      const [slot = "", form = ""] = template.slice(i + 1, close).split(".");
      if (!(slot in FORMS)) throw new Error(`Unknown slot "${slot}" in "${template}".`);
      if (!FORMS[slot as SlotKind].includes(form)) throw new Error(`Unknown form "${slot}.${form}" in "${template}".`);
      flush();
      pieces.push({ kind: "slot", slot: slot as SlotKind, form, optional: group });
      i = close;
    } else {
      text += ch;
    }
  }
  if (group !== null) throw new Error(`Unclosed "[" in "${template}".`);
  flush();
  return pieces;
}

export type SlotSpec = { slot: SlotKind; required: boolean };

const SLOT_CACHE = new Map<string, SlotSpec[]>();

function slotSpecs(template: string): SlotSpec[] {
  return parseTemplate(template)
    .filter((piece): piece is Extract<Piece, { kind: "slot" }> => piece.kind === "slot")
    .map((piece) => ({ slot: piece.slot, required: piece.optional === null }));
}

/** The phrase's slots, from its English template. A slot outside `[ ]` is required. */
export function slotsOf(phrase: Phrase): SlotSpec[] {
  let specs = SLOT_CACHE.get(phrase.id);
  if (!specs) {
    specs = slotSpecs(phrase.text.en);
    SLOT_CACHE.set(phrase.id, specs);
  }
  return specs;
}

const SLOT_WORD: Record<SlotKind, string> = { amount: "(amount)", day: "(day)", time: "(time)", place: "(place)" };

/** The phrase in English with its slots as plain words, for the model and for the phrasebook table. */
export function describePhrase(phrase: Phrase, lang: AnyLang = "en"): string {
  return parseTemplate(phrase.text[lang])
    .map((piece) => {
      if (piece.kind === "text") return piece.text;
      if (lang !== "en") return SLOT_WORD[piece.slot];
      return piece.form ? `${piece.form} ${SLOT_WORD[piece.slot]}` : SLOT_WORD[piece.slot];
    })
    .join("");
}

/** What is wrong with a phrasebook, in words; empty when it is sound. Tests run it on the real one. */
export function checkPhrasebook(book: Phrasebook = BOOK): string[] {
  const problems: string[] = [];
  const langs: AnyLang[] = ["en", "he", "ar", "ru"];
  const ids = new Set<string>();
  const names = new Set<string>();
  const replyIds = new Set(book.replies.map((reply) => reply.id));
  for (const phrase of book.phrases) {
    if (ids.has(phrase.id)) problems.push(`${phrase.id} is used twice.`);
    if (names.has(phrase.name)) problems.push(`The name "${phrase.name}" is used twice.`);
    if (phrase.name === "none") problems.push(`${phrase.id} cannot be named "none".`);
    ids.add(phrase.id);
    names.add(phrase.name);
    if (phrase.anchors.length === 0 || phrase.anchors.some((group) => group.length === 0)) {
      problems.push(`${phrase.id} has an empty group of key words.`);
    }
    let english: string | null = null;
    for (const lang of langs) {
      try {
        const pieces = parseTemplate(phrase.text[lang]);
        if (!pieces.some((piece) => piece.kind === "text" && piece.text.trim())) {
          problems.push(`${phrase.id} has no words in ${lang}.`);
        }
        const groups = new Map<number, number>();
        const seen = new Set<SlotKind>();
        for (const piece of pieces) {
          if (piece.kind !== "slot") continue;
          if (seen.has(piece.slot)) problems.push(`${phrase.id} uses "${piece.slot}" twice in ${lang}.`);
          seen.add(piece.slot);
          if (piece.optional !== null) groups.set(piece.optional, (groups.get(piece.optional) ?? 0) + 1);
        }
        for (const piece of pieces) {
          if (piece.optional !== null && !groups.has(piece.optional)) {
            problems.push(`${phrase.id} has an optional piece without a slot in ${lang}.`);
            break;
          }
        }
        if ([...groups.values()].some((count) => count !== 1)) {
          problems.push(`${phrase.id} has an optional piece with more than one slot in ${lang}.`);
        }
        // A slot stands on its own, so that what code puts in never has to agree with a word it touches.
        const touches = (piece: Piece | undefined, edge: "start" | "end") => {
          if (!piece) return false;
          if (piece.kind === "slot") return true;
          const letters = Array.from(piece.text);
          return /[\p{L}\p{N}]/u.test((edge === "end" ? letters.at(-1) : letters[0]) ?? "");
        };
        if (pieces.some((piece, at) => piece.kind === "slot" && (touches(pieces[at - 1], "end") || touches(pieces[at + 1], "start")))) {
          problems.push(`${phrase.id} joins a slot to a word in ${lang}: a slot stands on its own.`);
        }
        // The amount is the one slot that is a count. A word right after it ("8 dollars", "8 рублей")
        // would have to change with the number, so only a sign from Intl may carry the currency.
        const counted = pieces.some((piece, at) => {
          const next = pieces[at + 1];
          return piece.kind === "slot" && piece.slot === "amount" && next?.kind === "text" && /^\s*[\p{L}\p{N}]/u.test(next.text);
        });
        if (counted) problems.push(`${phrase.id} puts a word after the amount in ${lang}: it would have to change with the number.`);
        const shape = slotSpecs(phrase.text[lang])
          .map((spec) => `${spec.slot}${spec.required ? "!" : "?"}`)
          .sort()
          .join(" ");
        if (english === null) english = shape;
        else if (shape !== english) problems.push(`${phrase.id} has other slots in ${lang} than in English.`);
      } catch (error) {
        problems.push(`${phrase.id} (${lang}): ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    for (const reply of phrase.replies ?? []) {
      if (!replyIds.has(reply)) problems.push(`${phrase.id} offers the unknown reply ${reply}.`);
    }
    if (phrase.ownNo !== undefined) {
      try {
        new RegExp(phrase.ownNo, "g");
      } catch {
        problems.push(`${phrase.id} has an own-no pattern that is not a pattern.`);
      }
      if (phrase.polarity !== "plain") problems.push(`${phrase.id} has an own-no pattern, which only a plain phrase uses.`);
    }
  }
  for (const place of book.places) {
    for (const lang of langs) {
      if (!place.to[lang].trim() || !place.at[lang].trim()) problems.push(`The place "${place.name}" lacks ${lang}.`);
    }
    if (place.cues.length === 0) problems.push(`The place "${place.name}" has no cue.`);
  }
  for (const reply of book.replies) {
    for (const lang of langs) if (!reply.text[lang].trim()) problems.push(`${reply.id} lacks ${lang}.`);
  }
  return problems;
}

// ---------- Details in a sentence: days, times, money, other numbers ----------

export type Currency = "USD" | "ILS" | "EUR" | "GBP";

/** The currency of an amount written without one. A real school sets it once. */
export const DEFAULT_CURRENCY: Currency = "USD";

const CURRENCY_OF: Record<string, Currency> = {
  $: "USD",
  dollar: "USD",
  dollars: "USD",
  usd: "USD",
  bucks: "USD",
  "₪": "ILS",
  shekel: "ILS",
  shekels: "ILS",
  nis: "ILS",
  ils: "ILS",
  "€": "EUR",
  euro: "EUR",
  euros: "EUR",
  eur: "EUR",
  "£": "GBP",
  pound: "GBP",
  pounds: "GBP",
  gbp: "GBP",
};

export const CURRENCY_NAME: Record<Currency, string> = {
  USD: "US dollars",
  ILS: "shekels",
  EUR: "euros",
  GBP: "pounds",
};

type Span = { start: number; end: number; text: string };

export type AmountDetail = Span & { value: number; currency: Currency };
export type NumberDetail = Span & { value: number };
/** `assumed`: the sentence gave no am or pm (and no 24-hour time), so code chose the school-day half. */
export type TimeDetail = Span & { minutes: number; assumed: boolean };
export type DayRef =
  | { type: "weekday"; weekday: number }
  | { type: "offset"; days: number }
  | { type: "date"; month: number; day: number; year?: number; weekday?: number };
/**
 * `next` and `last`: the sentence says "next Thursday" or "last Thursday". `past`: code set it,
 * because the phrase that holds the day tells what happened, so the day is counted backwards.
 */
export type DayDetail = Span & { ref: DayRef; next: boolean; last?: true; past?: true };

export type Details = {
  amounts: AmountDetail[];
  times: TimeDetail[];
  days: DayDetail[];
  /** Numbers that are not money, a time or a date. */
  numbers: NumberDetail[];
};

const NUM = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:[.,]\d{1,2})?`;
/** A number written the way money is: whole, or with one or two decimals. "1.000" and "22nd" are not. */
const MONEY_TEXT = new RegExp(`^(?:${NUM})$`);
/** An amount is a whole number, never a piece cut out of a longer one: not the "000 €" of "1.000 €". */
const NOT_INSIDE_BEFORE = String.raw`(?<!\d[.,]?)`;
const NOT_INSIDE_AFTER = String.raw`(?![.,]?\d)`;

function toNumber(text: string): number {
  if (/^\d{1,3}(?:,\d{3})+/.test(text)) return Number.parseFloat(text.replace(/,/g, ""));
  return Number.parseFloat(text.replace(",", "."));
}

const MONTHS: Record<string, number> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sept: 9,
  sep: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};
const MONTH_RE =
  "january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec";
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const MAY_VERB =
  /^\s+(?:not|also|still|only|come|bring|go|be|have|leave|join|attend|enter|stay|need|wear|use|take|want|wish|choose|pick|collect|park|visit|eat|pay|send|sign|return|arrive|help|get|watch)\b/;

const WEEKDAYS: Record<string, number> = {
  sunday: 0,
  monday: 1,
  mon: 1,
  tuesday: 2,
  tues: 2,
  tue: 2,
  wednesday: 3,
  wed: 3,
  thursday: 4,
  thurs: 4,
  thur: 4,
  thu: 4,
  friday: 5,
  fri: 5,
  saturday: 6,
};
export const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/**
 * Minutes after midnight. Without am or pm, an hour from 1 to 11 could be either half of the day:
 * 1 to 6 is read as the afternoon, 7 to 11 as the morning, and all of them are marked as assumed
 * so that the sender is told. 12 is noon, and 0 or 13 to 23 can only be read one way.
 */
function clock(hour: number, minute: number, half: string | undefined): { minutes: number; assumed: boolean } | null {
  if (minute > 59) return null;
  if (half) {
    if (hour < 1 || hour > 12) return null;
    return { minutes: ((hour % 12) + (half === "p" ? 12 : 0)) * 60 + minute, assumed: false };
  }
  if (hour > 23) return null;
  if (hour === 0 || hour >= 12) return { minutes: hour * 60 + minute, assumed: false };
  return { minutes: (hour <= 6 ? hour + 12 : hour) * 60 + minute, assumed: true };
}

const TIME_WORDS = "at|by|before|until|till|from|around|after";
const NOT_A_TIME =
  "%|percent|hours?|hrs?|minutes?|mins?|days?|weeks?|months?|years?|children|kids|people|pupils|students|tickets?|photos?|items?|pages?|dollars?|shekels?|euros?|pounds?";

/** Every match of `pattern`, with where it starts and ends. */
function* scan(text: string, pattern: RegExp): Generator<{ at: number; end: number; m: RegExpMatchArray }> {
  for (const m of text.matchAll(pattern)) {
    const at = m.index ?? 0;
    yield { at, end: at + m[0].length, m };
  }
}

/** Finds what code can read exactly in a sentence. Each stretch of text is one detail at most. */
export function findDetails(text: string): Details {
  const lowered = fold(text);
  // Lower-casing can change a string's length for a few letters; then slices come from `lowered`.
  const source = lowered.length === text.length ? text : lowered;
  const taken: Array<{ start: number; end: number }> = [];
  const free = (start: number, end: number) => !taken.some((span) => start < span.end && end > span.start);
  const span = (start: number, end: number): Span => {
    taken.push({ start, end });
    return { start, end, text: source.slice(start, end).trim() };
  };
  const details: Details = { amounts: [], times: [], days: [], numbers: [] };

  // Money: a currency sign before the number, or a currency sign or word after it.
  for (const { at, end, m } of scan(lowered, new RegExp(`([$₪€£])\\s?(${NUM})${NOT_INSIDE_AFTER}`, "g"))) {
    if (!free(at, end)) continue;
    details.amounts.push({ ...span(at, end), value: toNumber(m[2]!), currency: CURRENCY_OF[m[1]!]! });
  }
  for (const { at, end, m } of scan(
    lowered,
    new RegExp(`${NOT_INSIDE_BEFORE}(${NUM})\\s?(dollars?|usd|bucks|shekels?|nis|ils|euros?|eur|pounds?|gbp|[$₪€£])(?![a-z])`, "g"),
  )) {
    if (!free(at, end)) continue;
    details.amounts.push({ ...span(at, end), value: toNumber(m[1]!), currency: CURRENCY_OF[m[2]!]! });
  }

  // Times that say so themselves: 8:30, 8.30am, 3 pm, noon.
  const addTime = (start: number, end: number, hour: number, minute: number, half?: string) => {
    if (!free(start, end)) return;
    const read = clock(hour, minute, half);
    if (read) details.times.push({ ...span(start, end), ...read });
  };
  for (const { at, end, m } of scan(lowered, /\b(\d{1,2}):(\d{2})(?!\d)(?:\s*([ap])\.?m\b\.?)?/g)) {
    addTime(at, end, Number(m[1]), Number(m[2]), m[3]);
  }
  for (const { at, end, m } of scan(lowered, /\b(\d{1,2})\.(\d{2})\s*([ap])\.?m\b\.?/g)) {
    addTime(at, end, Number(m[1]), Number(m[2]), m[3]);
  }
  for (const { at, end, m } of scan(lowered, /\b(\d{1,2})\s*([ap])\.?m\b\.?/g)) {
    addTime(at, end, Number(m[1]), 0, m[2]);
  }
  // "at 8.30": a dot between hour and minutes counts only after a word that announces a time.
  for (const { end, m } of scan(lowered, new RegExp(`\\b(?:${TIME_WORDS})\\s+(\\d{1,2})\\.(\\d{2})\\b(?![.,]?\\d)`, "g"))) {
    addTime(end - m[1]!.length - m[2]!.length - 1, end, Number(m[1]), Number(m[2]));
  }
  for (const { at, end } of scan(lowered, /\b(?:noon|midday)\b/g)) {
    if (free(at, end)) details.times.push({ ...span(at, end), minutes: 720, assumed: false });
  }

  // Dates with a month name: "24 December", "December 24th", with or without a year.
  const addDate = (start: number, end: number, day: number, monthName: string, year: string | undefined) => {
    const month = MONTHS[monthName]!;
    if (day < 1 || day > MONTH_DAYS[month - 1]! || !free(start, end)) return;
    details.days.push({
      ...span(start, end),
      ref: { type: "date", month, day, ...(year ? { year: Number(year) } : {}) },
      next: false,
    });
  };
  for (const { at, end, m } of scan(
    lowered,
    new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_RE})\\b(?:,?\\s+(\\d{4})\\b)?`, "g"),
  )) {
    // "Only 2 may come": a verb after "may" means it is not the month.
    if (m[2] === "may" && MAY_VERB.test(lowered.slice(end))) continue;
    addDate(at, end, Number(m[1]), m[2]!, m[3]);
  }
  for (const { at, end, m } of scan(
    lowered,
    new RegExp(`\\b(${MONTH_RE})\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4})\\b)?`, "g"),
  )) {
    addDate(at, end, Number(m[2]), m[1]!, m[3]);
  }

  // Weekdays, today, tomorrow. A weekday right before a date is one detail: "Thursday, 24 December".
  for (const { at, end, m } of scan(
    lowered,
    /\b(?:(next|last)\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday|mon|tues|tue|wed|thurs|thur|thu|fri)\b/g,
  )) {
    if (!free(at, end)) continue;
    const weekday = WEEKDAYS[m[2]!]!;
    const date = details.days.find(
      (day) => day.ref.type === "date" && day.start >= end && /^[\s,]*(?:the\s+)?$/.test(lowered.slice(end, day.start)),
    );
    if (date && date.ref.type === "date") {
      taken.push({ start: at, end: date.start });
      date.ref = { ...date.ref, weekday };
      date.start = at;
      date.text = source.slice(at, date.end).trim();
    } else {
      details.days.push({
        ...span(at, end),
        ref: { type: "weekday", weekday },
        next: m[1] === "next",
        ...(m[1] === "last" ? { last: true as const } : {}),
      });
    }
  }
  for (const { at, end, m } of scan(lowered, /\b(today|tonight|tomorrow|yesterday)\b/g)) {
    if (free(at, end)) {
      const days = m[1] === "tomorrow" ? 1 : m[1] === "yesterday" ? -1 : 0;
      details.days.push({ ...span(at, end), ref: { type: "offset", days }, next: false });
    }
  }

  // A bare hour after "at", "by" and the like: "pick up at 3".
  for (const { end, m } of scan(
    lowered,
    new RegExp(`\\b(?:${TIME_WORDS})\\s+(\\d{1,2})\\b(?![:.,]\\d)(?!\\s*(?:${NOT_A_TIME})\\b)`, "g"),
  )) {
    const hour = Number(m[1]);
    if (hour >= 1 && hour <= 12) addTime(end - m[1]!.length, end, hour, 0);
  }

  // Every other number. One that lies only partly in a detail read above was cut by it, and
  // still counts: no digit of the sentence goes missing without a report.
  for (const { at, end, m } of scan(lowered, /\d+(?:[.,]\d+)?(?:st|nd|rd|th)?/g)) {
    const inside = taken.some((other) => at >= other.start && end <= other.end);
    if (!inside) details.numbers.push({ ...span(at, end), value: toNumber(m[0]) });
  }

  const byStart = (a: Span, b: Span) => a.start - b.start;
  details.amounts.sort(byStart);
  details.times.sort(byStart);
  details.days.sort(byStart);
  details.numbers.sort(byStart);
  return details;
}

// ---------- Calendar ----------

export function isIsoDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const time = Date.parse(`${text}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === text;
}

function utc(iso: string): Date {
  return new Date(`${iso}T00:00:00Z`);
}

export function addDays(iso: string, days: number): string {
  const date = utc(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** 0 is Sunday. */
export function weekdayOf(iso: string): number {
  return utc(iso).getUTCDay();
}

function isoOf(year: number, month: number, day: number): string | null {
  const iso = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return isIsoDate(iso) ? iso : null;
}

/**
 * The calendar date a day word means, counted from `today`. A weekday is the next one after today
 * (never today itself); a date without a year is the next time it comes round. A day that looks
 * back ("last Thursday", or any day in a phrase that tells what happened) is counted the other
 * way: the last such weekday before today, the last time the date came round.
 */
export function resolveDay(day: DayDetail, today: string): string {
  const ref = day.ref;
  const back = day.past === true || day.last === true;
  if (ref.type === "offset") return addDays(today, ref.days);
  if (ref.type === "weekday") {
    if (back) {
      const ago = (weekdayOf(today) - ref.weekday + 7) % 7;
      return addDays(today, ago === 0 ? -7 : -ago);
    }
    const ahead = (ref.weekday - weekdayOf(today) + 7) % 7;
    return addDays(today, ahead === 0 ? 7 : ahead);
  }
  const first = ref.year ?? Number(today.slice(0, 4));
  // 29 February only exists in some years: look for the nearest year that has the date.
  for (let step = 0; step < 9; step++) {
    const iso = isoOf(back ? first - step : first + step, ref.month, ref.day);
    if (iso && (ref.year !== undefined || (back ? iso <= today : iso >= today))) return iso;
  }
  return today;
}

/** What code assumed when it read the day, for the sender to check. */
export function dayNotes(day: DayDetail, today: string): string[] {
  const notes: string[] = [];
  const ref = day.ref;
  const iso = resolveDay(day, today);
  const back = day.past === true || day.last === true;
  if (ref.type === "weekday") {
    if (back) {
      if (ref.weekday === weekdayOf(today)) {
        notes.push(`Today is a ${WEEKDAY_NAMES[ref.weekday]}: "${day.text}" is read as last week's.`);
      } else if (!day.last) {
        notes.push(`The phrase tells what happened, so "${day.text}" is read as the last one: ${formatDate("en", iso, today)}.`);
      }
    } else if (day.next) notes.push(`"${day.text}" is read as the coming one: ${formatDate("en", iso, today)}.`);
    else if (ref.weekday === weekdayOf(today)) {
      notes.push(`Today is a ${WEEKDAY_NAMES[ref.weekday]}: "${day.text}" is read as next week's.`);
    }
  } else if (ref.type === "date") {
    if (ref.weekday !== undefined && ref.weekday !== weekdayOf(iso)) {
      notes.push(
        `${formatDate("en", iso, today)} is a ${WEEKDAY_NAMES[weekdayOf(iso)]}, not a ${WEEKDAY_NAMES[ref.weekday]}. The note uses the date.`,
      );
    }
    if (ref.year === undefined && iso.slice(0, 4) !== today.slice(0, 4)) {
      notes.push(
        back
          ? `"${day.text}" has not come yet this year: read as ${iso.slice(0, 4)}.`
          : `"${day.text}" has passed this year: read as ${iso.slice(0, 4)}.`,
      );
    }
    if (!back && iso < today) notes.push(`${formatDate("en", iso, today)} has already passed.`);
    if (back && iso > today) notes.push(`${formatDate("en", iso, today)} has not come yet.`);
  }
  return notes;
}

// ---------- Formatting for each language (Intl) ----------

function dateParts(lang: AnyLang, iso: string, withYear: boolean): Record<string, string> {
  const parts = new Intl.DateTimeFormat(LOCALE[lang], {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(withYear ? { year: "numeric" as const } : {}),
    timeZone: "UTC",
  }).formatToParts(utc(iso));
  const out: Record<string, string> = {};
  for (const part of parts) if (part.type !== "literal") out[part.type] = part.value;
  return out;
}

/** The date in the language's own words. The year is given only when it is not today's year. */
export function formatDate(lang: AnyLang, iso: string, today: string): string {
  const withYear = iso.slice(0, 4) !== today.slice(0, 4);
  if (lang === "ru") {
    // Day and month first, weekday in brackets: correct after any Russian preposition.
    const p = dateParts(lang, iso, withYear);
    return `${p.day} ${p.month}${withYear ? ` ${p.year}` : ""} (${p.weekday})`;
  }
  return new Intl.DateTimeFormat(LOCALE[lang], {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(withYear ? { year: "numeric" as const } : {}),
    timeZone: "UTC",
  }).format(utc(iso));
}

/** "on Thursday, December 24" or "by ...", with each language's own little word. */
export function dayPhrase(lang: AnyLang, form: string, iso: string, today: string): string {
  const date = formatDate(lang, iso, today);
  const by = form === "by";
  switch (lang) {
    case "en":
      return `${by ? "by" : "on"} ${date}`;
    case "he":
      return by ? `עד ${date}` : `ב${date}`;
    case "ar":
      return by ? `حتى يوم ${date}` : `يوم ${date}`;
    case "ru":
      return by ? `не позднее ${date}` : date;
  }
}

export function formatClock(lang: AnyLang, minutes: number): string {
  return new Intl.DateTimeFormat(LOCALE[lang], { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(
    new Date(Date.UTC(2000, 0, 1, Math.floor(minutes / 60), minutes % 60)),
  );
}

export function timePhrase(lang: AnyLang, form: string, minutes: number): string {
  const time = formatClock(lang, minutes);
  const by = form === "by";
  switch (lang) {
    case "en":
      return `${by ? "by" : "at"} ${time}`;
    case "he":
      return by ? `עד השעה ${time}` : `בשעה ${time}`;
    case "ar":
      return by ? `قبل الساعة ${time}` : `الساعة ${time}`;
    case "ru":
      return by ? `не позднее ${time}` : `в ${time}`;
  }
}

export type AmountValue = { value: number; currency: Currency; currencyAssumed: boolean; start: number; text: string };

export function formatMoney(lang: AnyLang, amount: { value: number; currency: Currency }): string {
  const whole = Number.isInteger(amount.value);
  return new Intl.NumberFormat(LOCALE[lang], {
    style: "currency",
    currency: amount.currency,
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount.value);
}

// ---------- Which phrases a sentence may use ----------

export const MAX_CANDIDATES = 8;
/** A longer sentence is not sent to the model: one sentence, one phrase. */
export const MAX_PART_CHARS = 200;
export const MAX_PARTS = 14;
export const MAX_NOTE_CHARS = 1500;

const hitsAll = (probe: Probe, phrase: Phrase) => phrase.anchors.every((group) => group.some((term) => termHit(probe, term)));

/** True when every group of the phrase's key words has a hit in the text. */
export function anchorsHit(text: string, phrase: Phrase): boolean {
  return hitsAll(probeOf(text), phrase);
}

/**
 * The phrases worth showing the model for this sentence: those that share key words with it, best
 * first, eight at most. An empty list means no model call at all.
 */
export function candidatesFor(text: string, book: Phrasebook = BOOK): Phrase[] {
  const probe = probeOf(text);
  return book.phrases
    .map((phrase, index) => {
      const groups = phrase.anchors.filter((group) => group.some((term) => termHit(probe, term))).length;
      const extra = (phrase.keywords ?? []).filter((term) => termHit(probe, term)).length;
      // A phrase with all its key words comes before one with some of them.
      const full = groups === phrase.anchors.length ? 2 : 0;
      return { phrase, index, score: groups * 3 + full + extra };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, MAX_CANDIDATES)
    .map((entry) => entry.phrase);
}

/** Wordings that hold a "no" and do not say no: "don't forget", "no later than", "bus stop". */
const NEUTRAL_NO =
  /\b(?:do not|don't|dont|never|not to) forget\b|\b(?:no|not) later than\b|\bno problem\b|\bbus stops?\b|\bfree of charge\b/g;
/** Words that turn what follows into its opposite: "no", "not", "don't", "without", "avoid"... */
const FLIP_WORDS =
  /\b(?:no|not|never|without|cannot|nobody|nothing|none|neither|nor|unless|except|stop(?:s|ped|ping)?|avoid(?:s|ed|ing)?|skip(?:s|ped|ping)?|refrain(?:s|ed|ing)?|[a-z]+n't|dont|cant|wont|isnt|arent|wasnt|werent|doesnt|didnt|shouldnt|mustnt|neednt|couldnt|wouldnt|hasnt|havent)\b|\binstead of\b|\brather than\b/g;
/** Words that say no by themselves: "cancelled", "closed", "called off", "nut-free"... */
const OFF_WORDS =
  /\b(?:cancel[a-z]*|postpon[a-z]*|closed|forbidden|prohibit[a-z]*|banned)\b|\b[a-z]+-free\b|\bfree of\b|\bcalled off\b|\b(?:is|are|was|were|be) off\b/g;

/**
 * Every way the sentence says no. `flips` turn what follows around ("not"); `offs` say no by
 * themselves ("cancelled", and the phrase's own words such as "holiday" for "no school"). The
 * phrase's own wording of its meaning (`ownNo`) is taken out first.
 */
export function noWords(text: string, phrase?: Phrase): { flips: string[]; offs: string[] } {
  let folded = fold(text).replace(NEUTRAL_NO, " ");
  if (phrase?.ownNo) folded = folded.replace(new RegExp(phrase.ownNo, "g"), " ");
  const flips = [...folded.matchAll(FLIP_WORDS)].map((match) => match[0]);
  const offs = [...folded.matchAll(OFF_WORDS)].map((match) => match[0]);
  if (phrase?.negativeWords) {
    const probe = probeOf(text);
    for (const term of phrase.negativeWords) if (termHit(probe, term)) offs.push(term);
  }
  return { flips, offs };
}

/** True when the sentence says no: "no", "not", "don't", "cancelled", "nut-free"... */
export function saysNo(text: string, phrase?: Phrase): boolean {
  const found = noWords(text, phrase);
  return found.flips.length + found.offs.length > 0;
}

/**
 * Why the sentence and the phrase disagree about "no", or null when they agree. A phrase that
 * says no needs a sentence that says it exactly once: "the trip is not cancelled" says it twice
 * and means the opposite, so it is refused.
 */
export function polarityProblem(text: string, phrase: Phrase): string | null {
  if (phrase.polarity === "either") return null;
  const { flips, offs } = noWords(text, phrase);
  const all = [...flips, ...offs];
  if (phrase.polarity === "plain") {
    return all.length > 0 ? `The sentence says no or not ("${all[0]}"), and the phrase "${phrase.name}" does not.` : null;
  }
  if (all.length === 0) return `The phrase "${phrase.name}" says no, and the sentence does not.`;
  if (flips.length > 1 || (flips.length === 1 && offs.length > 0)) {
    const words = all.map((word) => `"${word}"`).join(", ");
    return `The sentence says no more than once (${words}), so code cannot tell whether "${phrase.name}" is meant.`;
  }
  return null;
}

const LOOKS_AHEAD = /\b(?:will|shall|won't|wont|going to|tomorrow)\b|'ll\b/;

/**
 * Why a phrase that tells what happened ("your child arrived late") cannot stand for this
 * sentence, or null. "Amina will be late tomorrow" has not happened.
 */
export function tenseProblem(text: string, phrase: Phrase): string | null {
  if (!phrase.past) return null;
  const ahead = LOOKS_AHEAD.exec(fold(text));
  return ahead ? `The sentence looks ahead ("${ahead[0]}"), and the phrase "${phrase.name}" tells what happened.` : null;
}

// ---------- Splitting a note ----------

export type Part = {
  /** 1, 2, 3... in reading order. */
  id: number;
  text: string;
  /** The sentence it came from (0, 1, 2...), and how many parts that sentence has. */
  sentence: number;
  of: number;
  /** The whole sentence, when this is one part of several: the model is shown it, to read the part in its place. */
  whole?: string;
};

const ABBREVIATIONS = new Set(["dr", "mr", "mrs", "ms", "prof"]);

/** Sentences end at . ! ? or a new line; "Dr." and "p.m. sharp" do not end one. */
export function splitSentences(note: string): string[] {
  const out: string[] = [];
  for (const line of note.split(/\n+/)) {
    let start = 0;
    for (const { at, end, m } of scan(line, /[.!?]+(?=\s|$)/g)) {
      const word = (/([A-Za-z.]+)$/.exec(line.slice(start, at))?.[1] ?? "").toLowerCase();
      const dotOnly = m[0] === ".";
      if (dotOnly && ABBREVIATIONS.has(word)) continue;
      // "3 p.m. sharp": an abbreviation followed by a small letter goes on.
      if (dotOnly && /^(?:a\.m|p\.m)$/.test(word) && /^\s+[a-z]/.test(line.slice(end))) continue;
      out.push(line.slice(start, at));
      start = end;
    }
    out.push(line.slice(start));
  }
  return out.map((sentence) => sentence.replace(/\s+/g, " ").trim()).filter((sentence) => /[\p{L}\p{N}]/u.test(sentence));
}

/**
 * A piece that starts a clause of its own: "please ...", "there is ...", "we ...", a request
 * ("bring ...") or its own no ("no nuts", "do not ...").
 */
const OPENS_CLAUSE =
  /^(?:please|there|we|you|they|it|he|she|i|no|not|never|do not|don't|dont|without|avoid|skip|stop|send|bring|pack|return|sign|pay|call|come|be|pick|collect|wear|arrive|give|take|remember|meet|drop|keep|use|check)\b/i;
const STARTS_NO = /^(?:please\s+)?(?:no|not|never|do not|don't|dont|without|avoid|skip|stop|cannot|can't|cant|neither)\b/i;
const HAS_VERB = /\b(?:is|are|was|were|will|has|have|had|can|must|should|may|need|needs)\b/i;
const HAS_ADJUNCT = /\b(?:on|at|to|by|for|in|from|until|before|after|this|next|today|tomorrow)\b/i;

/** A stretch of a sentence between two possible cuts, and what code can tell about it. */
type Stretch = {
  start: number;
  end: number;
  /** It holds every key word of some phrase. */
  anchored: boolean;
  /** It says no, and whether it starts with that no ("no nuts") or says it later ("... are not needed"). */
  no: boolean;
  startsNo: boolean;
  opens: boolean;
  verb: boolean;
  /** It has a day or a little word of place or time, so it is more than a bare name: "Field trip on Thursday". */
  adjunct: boolean;
};

/**
 * A note as parts, one phrase's worth each. A sentence is cut at a comma, a semicolon, "and" or
 * "but" only where both sides hold the key words of a phrase: "Pack a lunch, no nuts" is two parts,
 * "no school on Thursday and Friday" stays one.
 *
 * A sentence that says no is cut more carefully, because a cut can lose what the "no" covers.
 * "Do not send a hat and a water bottle" must not leave "a water bottle" on its own, and "A hat
 * and a water bottle are not needed" must not leave "A hat". Where a piece may hang on another
 * piece's "no", the two stay together and every phrase is judged against all of it.
 */
export function splitNote(note: string, book: Phrasebook = BOOK): Part[] {
  const parts: Part[] = [];
  splitSentences(note.slice(0, MAX_NOTE_CHARS)).forEach((sentence, index) => {
    const spans: Array<{ start: number; end: number }> = [];
    let from = 0;
    for (const cut of scan(sentence, /,\s+(?:and\s+|but\s+)?|;\s*|\s+(?:and|but|plus)\s+|\s+&\s+/gi)) {
      spans.push({ start: from, end: cut.at });
      from = cut.end;
    }
    spans.push({ start: from, end: sentence.length });
    const segments: Stretch[] = spans.map((span) => {
      const text = fold(sentence.slice(span.start, span.end)).trim();
      const probe = probeOf(text);
      return {
        ...span,
        anchored: book.phrases.some((phrase) => hitsAll(probe, phrase)),
        no: saysNo(text),
        startsNo: STARTS_NO.test(text),
        opens: OPENS_CLAUSE.test(text),
        verb: HAS_VERB.test(text),
        adjunct: HAS_ADJUNCT.test(text),
      };
    });
    const groups: Stretch[] = [];
    segments.forEach((segment, at) => {
      const last = groups.at(-1);
      let cut = last !== undefined && segment.anchored && last.anchored;
      if (cut && last) {
        // The "no" before may cover this piece: "Do not send a hat | a water bottle".
        if (last.no && !segment.no && !segment.opens && !segment.verb) cut = false;
        // A "no" further on may cover what came before: "A hat | a water bottle are not needed".
        const noAhead = segments.slice(at).some((later) => later.no && !later.startsNo);
        if (noAhead && !last.no && !last.opens && !last.verb && !last.adjunct) cut = false;
      }
      if (!last || cut) {
        groups.push({ ...segment });
      } else {
        last.end = segment.end;
        last.anchored ||= segment.anchored;
        last.no ||= segment.no;
        last.verb ||= segment.verb;
        last.adjunct ||= segment.adjunct;
      }
    });
    const texts = groups.map((group) => sentence.slice(group.start, group.end).trim()).filter(Boolean);
    for (const text of texts) {
      parts.push({ id: parts.length + 1, text, sentence: index, of: texts.length, ...(texts.length > 1 ? { whole: sentence } : {}) });
    }
  });
  return parts;
}

// ---------- Job 1: which phrase? ----------

export const RETRY_MARK = "Your last reply was not usable:";

export const MATCH_SYSTEM =
  "You match one sentence from a short note to a phrase on a list. Answer with the name of the phrase that says the same thing as the sentence. If no phrase on the list says the same thing, answer: none. Answer with the name only.";

const quoted = (text: string) => text.replace(/"/g, "'");

/**
 * The prompt for job 1. A part of a longer sentence is shown with that sentence: "her water
 * bottle" alone asks for nothing, and in "Dana lost her hat and her water bottle" it still does not.
 */
export function matchPrompt(sentence: string, candidates: readonly Phrase[], whole?: string): string {
  const list = candidates.map((phrase) => `${phrase.name} = ${describePhrase(phrase)}`).join("\n");
  const context = whole && whole !== sentence ? `\nIt is one part of this longer sentence: "${quoted(clip(whole, 240))}"` : "";
  return `Sentence: "${quoted(sentence)}"${context}\n\nPhrases, as name = meaning:\n${list}\n\nAnswer with one name from the list, or none.`;
}

export function matchRetry(prompt: string, problem: string): string {
  return `${prompt}\n\n${RETRY_MARK} ${problem} Answer with one name from the list, or none.`;
}

/** What the scripted brain is given for the job (a real model sees only the prompt). */
export type MatchInput = {
  sentence: string;
  /** The longer sentence this one is a part of, when it is. */
  whole?: string;
  candidates: Array<{ name: string; text: string; slots: SlotKind[] }>;
};

export function matchInput(sentence: string, candidates: readonly Phrase[], whole?: string): MatchInput {
  return {
    sentence,
    ...(whole && whole !== sentence ? { whole } : {}),
    candidates: candidates.map((phrase) => ({
      name: phrase.name,
      text: describePhrase(phrase),
      slots: slotsOf(phrase).map((spec) => spec.slot),
    })),
  };
}

const flat = (text: string) => fold(text).replace(/[^a-z0-9]+/g, " ").trim();

const NONE_WORDS = ["none", "no match", "no phrase"];

/**
 * Every choice a reply names, each once. A name inside a longer name that is also there does not
 * count: "appointment cancelled" names one phrase, not two.
 */
function namesIn(reply: string, choices: readonly string[]): string[] {
  const hay = ` ${flat(reply)} `;
  const found: Array<{ name: string; at: number; end: number }> = [];
  for (const name of [...choices].sort((a, b) => b.length - a.length)) {
    const needle = ` ${flat(name)} `;
    for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) {
      const end = at + needle.length;
      if (!found.some((other) => at >= other.at && end <= other.end)) found.push({ name, at, end });
    }
  }
  return [...new Set(found.map((entry) => entry.name))];
}

/**
 * The candidate a reply names, or "none". "several" when it names more than one thing (two
 * phrases, or a phrase and "none": code does not pick for the model), null when it names nothing
 * on the list.
 */
export function readMatch(reply: string, candidates: readonly Phrase[]): Phrase | "none" | "several" | null {
  const named = namesIn(reply, [...candidates.map((phrase) => phrase.name), ...NONE_WORDS]);
  const phrases = candidates.filter((phrase) => named.includes(phrase.name));
  const none = named.some((name) => NONE_WORDS.includes(name));
  if (phrases.length > 1 || (phrases.length === 1 && none)) return "several";
  if (phrases.length === 1) return phrases[0]!;
  if (none) return "none";
  // The model may have copied the meaning in place of the name: accept it when it is exactly one.
  const said = ` ${flat(reply)} `;
  const byMeaning = candidates.filter((phrase) => said.includes(` ${flat(describePhrase(phrase))} `));
  return byMeaning.length === 1 ? byMeaning[0]! : null;
}

export type MatchVerdict =
  | { kind: "phrase"; phrase: Phrase }
  | { kind: "none" }
  | { kind: "refused"; problem: string; named: Phrase | null };

/**
 * Decides what a reply to job 1 is worth. A phrase passes these checks: it is the one candidate
 * the reply names, its key words are in the sentence, both agree about "no", and a phrase that
 * tells what happened is not used for a sentence that looks ahead.
 */
export function checkMatch(reply: string, sentence: string, candidates: readonly Phrase[]): MatchVerdict {
  if (!reply.trim()) return { kind: "refused", problem: "The reply was empty.", named: null };
  const read = readMatch(reply, candidates);
  if (read === "none") return { kind: "none" };
  if (read === "several") {
    return { kind: "refused", problem: `"${clip(reply, 40)}" names more than one answer. Give one name only.`, named: null };
  }
  if (!read) return { kind: "refused", problem: `"${clip(reply, 40)}" is not a name on the list.`, named: null };
  if (!anchorsHit(sentence, read)) {
    return { kind: "refused", problem: `The sentence has none of the key words of "${read.name}".`, named: read };
  }
  const problem = polarityProblem(sentence, read) ?? tenseProblem(sentence, read);
  if (problem) return { kind: "refused", problem, named: read };
  return { kind: "phrase", phrase: read };
}

// ---------- Job 2: which details? ----------

export const SLOT_SYSTEM =
  "You copy details from one sentence into a small form. Copy only what is written in the sentence. Do not work anything out. Reply with JSON only.";

const SLOT_LINE: Record<SlotKind, (book: Phrasebook) => string> = {
  place: (book) => `"place": one of: ${book.places.map((place) => place.name).join(", ")}`,
  day: () => `"day": the day, in the sentence's own words. Do not turn it into a date.`,
  time: () => `"time": the time, in the sentence's own words`,
  amount: () => `"amount": the amount of money, as a number`,
};

/**
 * An example value for the prompt that is never in the sentence itself: a model that copies the
 * example in place of reading the sentence is then always caught by `checkSlots`.
 */
function exampleValue(slot: SlotKind, sentence: string): string {
  const lower = fold(sentence);
  switch (slot) {
    case "place":
      return /\bzoo\b/.test(lower) ? `"library"` : `"zoo"`;
    case "day":
      return /\bfri(?:day)?\b/.test(lower) ? `"monday"` : `"friday"`;
    case "time":
      return /\b9[:.]15\b/.test(lower) ? `"4:45"` : `"9:15"`;
    case "amount":
      return /\b12[.,]5/.test(lower) ? "30" : "12.5";
  }
}

export function slotPrompt(sentence: string, phrase: Phrase, book: Phrasebook = BOOK): string {
  const slots = slotsOf(phrase).map((spec) => spec.slot);
  return [
    `Sentence: "${quoted(sentence)}"`,
    "",
    "Fill the form from this sentence. Use null for a detail the sentence does not give.",
    ...slots.map((slot) => SLOT_LINE[slot](book)),
    "",
    `A filled form for another sentence looks like this: {${slots.map((slot) => `"${slot}": ${exampleValue(slot, sentence)}`).join(", ")}}`,
  ].join("\n");
}

export type SlotsInput = { sentence: string; slots: SlotKind[]; places: string[] };

export function slotsInput(sentence: string, phrase: Phrase, book: Phrasebook = BOOK): SlotsInput {
  return { sentence, slots: slotsOf(phrase).map((spec) => spec.slot), places: book.places.map((place) => place.name) };
}

export type SlotValues = { amount?: AmountValue; day?: DayDetail; time?: TimeDetail; place?: Place };
/** A value the model gave for an optional slot that code could not confirm, and so left out. */
export type Unconfirmed = { slot: SlotKind; said: string; why: string };
export type SlotCheck = { values: SlotValues; unconfirmed: Unconfirmed[] };

const SLOT_NOUN: Record<SlotKind, string> = { amount: "an amount of money", day: "a day", time: "a time", place: "a place" };

function isBlank(raw: unknown): boolean {
  if (raw === null || raw === undefined) return true;
  if (typeof raw !== "string") return false;
  return ["", "null", "none", "n/a", "unknown", "-"].includes(raw.trim().toLowerCase());
}

const show = (raw: unknown) => clip(typeof raw === "string" ? raw : JSON.stringify(raw) ?? String(raw), 40);

function sameDay(a: DayRef, b: DayRef): boolean {
  if (a.type === "weekday") {
    if (b.type === "weekday") return a.weekday === b.weekday;
    // The sentence says "Thursday 24 December" and the model copied "Thursday".
    return b.type === "date" && b.weekday === a.weekday;
  }
  if (a.type === "offset") return b.type === "offset" && a.days === b.days;
  return (
    b.type === "date" &&
    a.month === b.month &&
    a.day === b.day &&
    (a.year === undefined || b.year === undefined || a.year === b.year)
  );
}

/** The day a model's value names, when the value is a day and nothing else. */
function readDay(raw: unknown): DayRef | null {
  if (typeof raw !== "string") return null;
  const days = findDetails(raw).days;
  if (days.length !== 1) return null;
  const day = days[0]!;
  const rest = `${raw.slice(0, day.start)} ${raw.slice(day.end)}`;
  return /^(?:\s|[,.]|\b(?:this|on|by|the|before|until|coming)\b)*$/i.test(rest) ? day.ref : null;
}

/** The time a model's value names, when the value is a time and nothing else. */
function readTime(raw: unknown): TimeDetail | null {
  const text = typeof raw === "number" && Number.isInteger(raw) ? String(raw) : typeof raw === "string" ? raw.trim() : null;
  if (text === null) return null;
  const probe = `at ${text}`;
  const found = findDetails(probe);
  if (found.times.length !== 1 || found.days.length || found.amounts.length || found.numbers.length) return null;
  const time = found.times[0]!;
  const rest = `${probe.slice(2, time.start)} ${probe.slice(time.end)}`;
  return /^(?:\s|[,.]|\b(?:at|by|around|about|o'?clock|sharp)\b)*$/i.test(rest) ? time : null;
}

function sameTime(said: TimeDetail, written: TimeDetail): boolean {
  if (!said.assumed && !written.assumed) return said.minutes === written.minutes;
  // One of the two has no am or pm: they agree when the clock face does.
  return said.minutes % 720 === written.minutes % 720;
}

function readAmount(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== "string") return null;
  const numbers = [...raw.matchAll(new RegExp(NUM, "g"))];
  return numbers.length === 1 ? toNumber(numbers[0]![0]) : null;
}

/**
 * The place a model's value names: a name or a cue from the list, and nothing more. "town hall"
 * is not the "school hall" just because it ends in "hall".
 */
function readPlace(raw: unknown, book: Phrasebook): Place | null {
  if (typeof raw !== "string") return null;
  const said = flat(raw).replace(/^(?:(?:to|at|in) )?(?:(?:the|our|a) )?/, "");
  return book.places.find((place) => [place.name, ...place.cues].some((cue) => flat(cue) === said)) ?? null;
}

/** Words that may stand right before a short cue: "the hall", "to our pool". Any other word makes it another place. */
const BEFORE_PLACE = /^(?:the|a|an|our|your|their|this|that|to|at|in|into|from|near|by|of|and|or)$/;

/**
 * The cue by which the sentence names this place, or null when it does not. A short cue ("hall"
 * for "school hall") counts only when no other word sits in front of it: the "town hall" and the
 * "car park" are other places.
 */
export function namedCue(sentence: string, place: Place): string | null {
  const probe = probeOf(sentence);
  const nameWords = wordsOf(place.name);
  // The longest cue first: "school hall" before "hall".
  for (const cue of [...new Set([place.name, ...place.cues])].sort((a, b) => b.length - a.length)) {
    if (!termHit(probe, cue)) continue;
    const cueWords = wordsOf(cue);
    const short = cueWords.length < nameWords.length && cueWords.every((word) => nameWords.includes(word));
    if (!short) return cue;
    const at = probe.words.findIndex((_, index) => cueWords.every((word, offset) => probe.words[index + offset] === word));
    if (at <= 0 || BEFORE_PLACE.test(probe.words[at - 1]!)) return cue;
  }
  return null;
}

/** The first place on the list that the sentence names, with the words it uses for it. */
function placeIn(sentence: string, book: Phrasebook): { place: Place; cue: string } | null {
  for (const place of book.places) {
    const cue = namedCue(sentence, place);
    if (cue) return { place, cue };
  }
  return null;
}

/** "on" or "by": the little word the phrase puts before its day. */
function dayFormOf(phrase: Phrase): string | null {
  const piece = parseTemplate(phrase.text.en).find((entry) => entry.kind === "slot" && entry.slot === "day");
  return piece && piece.kind === "slot" ? piece.form : null;
}

/** "at" or "by": the little word the phrase puts before its time. */
function timeFormOf(phrase: Phrase): string | null {
  const piece = parseTemplate(phrase.text.en).find((entry) => entry.kind === "slot" && entry.slot === "time");
  return piece && piece.kind === "slot" ? piece.form : null;
}

/** The little word that leads up to a time in the sentence: "after" in "after 3", or null. */
export function saidTimeLead(sentence: string, time: TimeDetail): string | null {
  return /\b(at|by|before|until|till|after|from|around|about)\s+$/.exec(fold(sentence).slice(0, time.start))?.[1] ?? null;
}

/** Leads that do not mean what the phrase's own little word says: "after 3" is not "at 3" nor "by 3". */
const OTHER_TIME_LEAD: Record<string, readonly string[]> = {
  at: ["by", "before", "until", "till", "after", "from", "around", "about"],
  by: ["until", "till", "after", "from", "around", "about"],
};

/** How the sentence leads up to a day: "by Tuesday" is a last day, "on Tuesday" the day itself. */
export function saidDayForm(sentence: string, day: DayDetail): "on" | "by" | null {
  const before = fold(sentence).slice(0, day.start);
  if (/\b(?:by|before|until|till|no later than|not later than)\s+(?:the\s+|this\s+|end\s+of\s+)?$/.test(before)) return "by";
  if (/\bdue\s+(?:back\s+)?(?:on\s+)?(?:the\s+|this\s+)?$/.test(before)) return "by";
  if (/\bon\s+(?:the\s+|this\s+)?$/.test(before)) return "on";
  return null;
}

/**
 * Why a day that is written in the sentence cannot be this phrase's day, or null when it can.
 * A day that has passed does not fit a phrase about a coming day (and the other way round), and
 * "by Thursday" (a last day) does not fit a phrase that names the day itself.
 */
export function dayProblem(day: DayDetail, sentence: string, phrase: Phrase): string | null {
  const offset = day.ref.type === "offset" ? day.ref.days : 0;
  if (phrase.past) {
    if (day.next || offset > 0) return `"${day.text}" has not come yet, and the phrase "${phrase.name}" tells what happened.`;
  } else if (day.last || offset < 0) {
    return `"${day.text}" has passed, and the phrase "${phrase.name}" tells of a coming day.`;
  }
  if (dayFormOf(phrase) === "on" && saidDayForm(sentence, day) === "by") {
    return `The sentence gives "${day.text}" as a last day ("by", "until"), and the phrase "${phrase.name}" names the day itself.`;
  }
  return null;
}

/**
 * Checks the form the model filled for `phrase`, against the sentence. Returns only values that
 * are written in the sentence (the place: on the list and named in the sentence), or throws an
 * Error whose message tells the model what to fix.
 *
 * `strict` is for the first reply: an optional detail may not be wrong, nor missing while the
 * sentence gives one. For the second reply a bad optional detail is left out and listed in
 * `unconfirmed`; a required one still throws.
 */
export function checkSlots(
  value: unknown,
  sentence: string,
  phrase: Phrase,
  options: { strict: boolean; book?: Phrasebook } = { strict: true },
): SlotCheck {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("The reply is not a form.");
  const form = value as Record<string, unknown>;
  const book = options.book ?? BOOK;
  const details = findDetails(sentence);
  const usableDays = details.days.filter((day) => dayProblem(day, sentence, phrase) === null);
  const values: SlotValues = {};
  const unconfirmed: Unconfirmed[] = [];

  for (const { slot, required } of slotsOf(phrase)) {
    const raw = form[slot];
    const fail = (why: string) => {
      if (required || options.strict) throw new Error(why);
      unconfirmed.push({ slot, said: show(raw), why });
    };

    if (isBlank(raw)) {
      if (required) throw new Error(`The phrase "${phrase.name}" needs ${SLOT_NOUN[slot]}. Copy it from the sentence.`);
      // An optional detail the sentence plainly gives is asked for once more, then reported by `leftOut`.
      const given =
        slot === "day"
          ? usableDays[0]?.text
          : slot === "time"
            ? details.times[0]?.text
            : slot === "amount"
              ? details.amounts[0]?.text
              : placeIn(sentence, book)?.place.name;
      if (given && options.strict) throw new Error(`The sentence gives ${SLOT_NOUN[slot]} ("${given}"). Copy it into "${slot}".`);
      continue;
    }

    if (slot === "amount") {
      const said = readAmount(raw);
      const marked = details.amounts.find((amount) => said !== null && Math.abs(amount.value - said) < 0.005);
      const same = details.amounts.length === 0 ? details.numbers.find((n) => said !== null && Math.abs(n.value - said) < 0.005) : undefined;
      // A number without a currency is taken as money only when it is written like money.
      const bare = same && MONEY_TEXT.test(same.text) ? same : undefined;
      if (marked) values.amount = { value: marked.value, currency: marked.currency, currencyAssumed: false, start: marked.start, text: marked.text };
      else if (bare) values.amount = { value: bare.value, currency: DEFAULT_CURRENCY, currencyAssumed: true, start: bare.start, text: bare.text };
      else if (same) fail(`"${same.text}" is not written as an amount of money: code reads a whole number, or one with two decimals.`);
      else fail(`The amount ${show(raw)} is not written in the sentence.`);
    } else if (slot === "day") {
      const said = readDay(raw);
      const written = said ? details.days.filter((day) => sameDay(said, day.ref)) : [];
      const usable = written.find((day) => usableDays.includes(day));
      if (usable) values.day = phrase.past ? { ...usable, past: true } : usable;
      else if (written.length === 0) fail(`The day "${show(raw)}" is not written in the sentence. Copy the day word as it is written.`);
      // Written, but not a day this phrase can hold. Asking again cannot change that: a required
      // day stops the phrase, an optional one is left out (and `leftOut` tells the sender why).
      else if (required) throw new Error(dayProblem(written[0]!, sentence, phrase)!);
    } else if (slot === "time") {
      const said = readTime(raw);
      const written = said ? details.times.find((time) => sameTime(said, time)) : undefined;
      if (written) values.time = written;
      else fail(`The time "${show(raw)}" is not written in the sentence.`);
    } else {
      const place = readPlace(raw, book);
      if (!place) fail(`"${show(raw)}" is not on the list of places.`);
      else if (!namedCue(sentence, place)) fail(`The sentence does not name the ${place.name}.`);
      else values.place = place;
    }
  }
  return { values, unconfirmed };
}

/**
 * Whether job 2 is needed at all. "missing": a required detail is not in the sentence, so the
 * phrase cannot be sent. "skip": the phrase has nothing to fill from this sentence.
 */
export function slotPlan(
  phrase: Phrase,
  sentence: string,
): { kind: "ask" } | { kind: "skip" } | { kind: "missing"; slot: SlotKind; why?: string } {
  const slots = slotsOf(phrase);
  if (slots.length === 0) return { kind: "skip" };
  const details = findDetails(sentence);
  const count: Record<SlotKind, number> = {
    // A bare number counts only when it is written like money: "22nd" and "1.000" are not.
    amount: details.amounts.length + details.numbers.filter((n) => MONEY_TEXT.test(n.text)).length,
    // Only days this phrase can hold: "last Thursday" is no day for a coming trip.
    day: details.days.filter((day) => dayProblem(day, sentence, phrase) === null).length,
    time: details.times.length,
    // Code cannot spot a place it does not know: that is for the model to point at.
    place: 1,
  };
  const missing = slots.find((spec) => spec.required && count[spec.slot] === 0);
  if (missing) {
    const unfit = missing.slot === "day" ? details.days[0] : undefined;
    return { kind: "missing", slot: missing.slot, ...(unfit ? { why: dayProblem(unfit, sentence, phrase)! } : {}) };
  }
  return slots.some((spec) => count[spec.slot] > 0) ? { kind: "ask" } : { kind: "skip" };
}

export function missingReason(phrase: Phrase, slot: SlotKind, why?: string): string {
  if (why) return `The phrase "${phrase.name}" needs ${SLOT_NOUN[slot]}. ${why}`;
  return `The phrase "${phrase.name}" needs ${SLOT_NOUN[slot]}, and the sentence gives none.`;
}

const UNLISTED_PLACE = /\b(?:to|at|in)\s+(?:the|our)\s+([a-z][a-z'-]*(?:\s+[a-z][a-z'-]*){0,2})/gi;
/** Words that end a place name ("to the aquarium this Thursday"), and words that are no place. */
const AFTER_PLACE =
  /^(?:this|next|last|on|by|at|in|for|from|to|of|until|before|after|and|or|with|is|are|will|today|tonight|tomorrow|yesterday|sunday|monday|tuesday|wednesday|thursday|friday|saturday)$/;
const NOT_A_PLACE =
  /^(?:morning|afternoon|evening|night|school|class|home|end|same|usual|moment|meantime|week|weekend|day|month|year|past|future|case|event|way|time|start|beginning|middle|last|first|next|coming|following|children|parents|teacher|doctor|nurse|family)$/;

/**
 * Words that look like a place the phrasebook does not have: "to the aquarium". A guess from the
 * shape of the sentence, so the note it leads to says "looks like".
 */
export function unlistedPlace(sentence: string): string | null {
  for (const match of sentence.matchAll(UNLISTED_PLACE)) {
    const words: string[] = [];
    for (const word of match[1]!.split(/\s+/)) {
      if (AFTER_PLACE.test(word.toLowerCase())) break;
      words.push(word);
    }
    if (words.length === 0 || NOT_A_PLACE.test(words[0]!.toLowerCase())) continue;
    return `${match[0].slice(0, match[0].length - match[1]!.length)}${words.join(" ")}`;
  }
  return null;
}

/**
 * Days, times, amounts, other numbers and places that are in the sentence and not in the note.
 * Nothing of that kind is dropped without a word to the sender. `reported` lists the slots the
 * caller has already told the sender about.
 */
export function leftOut(
  sentence: string,
  values: SlotValues,
  phrase: Phrase,
  reported: readonly SlotKind[] = [],
  book: Phrasebook = BOOK,
): string[] {
  const details = findDetails(sentence);
  const has = new Set(slotsOf(phrase).map((spec) => spec.slot));
  const notes: string[] = [];
  const why = (slot: SlotKind, noun: string) => {
    if (!has.has(slot)) return `The phrase "${phrase.name}" has no place for ${noun === "amount" ? "an amount" : `a ${noun}`}.`;
    return values[slot] === undefined ? `It was not confirmed as the phrase's ${noun}.` : `The phrase holds one ${noun} only.`;
  };
  for (const day of details.days) {
    if (day.start === values.day?.start) continue;
    const unfit = has.has("day") ? dayProblem(day, sentence, phrase) : null;
    notes.push(`Left out: "${day.text}". ${unfit ?? why("day", "day")}`);
  }
  // Every place on the list that the sentence names, in the words it uses for it.
  const listed = book.places.flatMap((place) => {
    const cue = namedCue(sentence, place);
    return cue ? [{ place, cue }] : [];
  });
  if (!has.has("place")) {
    // The phrase cannot hold a place: "Vaccinations at the health clinic" must not turn into "at
    // school" without a word. A cue the phrase's own wording has ("library books") is not left out.
    const own = probeOf(describePhrase(phrase));
    for (const { cue } of listed) {
      if (!termHit(own, cue)) notes.push(`Left out: "${cue}". The phrase "${phrase.name}" does not name a place.`);
    }
  } else if (values.place) {
    for (const { place, cue } of listed) {
      if (place.id !== values.place.id) notes.push(`Left out: "${cue}". The phrase holds one place only.`);
    }
  } else {
    for (const { cue } of listed) notes.push(`Left out: "${cue}". It was not confirmed as the phrase's place.`);
    // A guess from the shape of the sentence, and only when the caller has not named a place already.
    const unlisted = listed.length > 0 || reported.includes("place") ? null : unlistedPlace(sentence);
    if (unlisted) {
      notes.push(`Left out: "${unlisted}" looks like a place. A note can only name a place from the phrasebook's list.`);
    }
  }
  for (const time of details.times) {
    if (time.start !== values.time?.start) notes.push(`Left out: "${time.text}". ${why("time", "time")}`);
  }
  for (const amount of details.amounts) {
    if (amount.start !== values.amount?.start) notes.push(`Left out: "${amount.text}". ${why("amount", "amount")}`);
  }
  for (const n of details.numbers) {
    if (n.start !== values.amount?.start) notes.push(`Left out: "${n.text}". The phrase "${phrase.name}" has no place for this number.`);
  }
  return notes;
}

// ---------- Rows: what became of each part ----------

/** One model reply and what code did with it, kept for the sender to see. */
export type Trail = {
  job: "match" | "slots";
  reply: string;
  verdict: "accepted" | "none" | "refused";
  /** Why it was refused, or what was accepted. */
  note: string;
};

export type Row =
  | {
      part: Part;
      status: "sent";
      phrase: Phrase;
      values: SlotValues;
      warnings: string[];
      trail: Trail[];
      /** Details the sender took over from the other half of a split sentence (`shareDetail`). */
      shared?: Array<"day" | "time">;
    }
  | { part: Part; status: "held"; reason: string; phrase?: Phrase; trail: Trail[] };

export type SentRow = Extract<Row, { status: "sent" }>;

function sameValues(a: SlotValues, b: SlotValues, slot: SlotKind): boolean {
  if (slot === "amount") return a.amount?.value === b.amount?.value && a.amount?.currency === b.amount?.currency;
  if (slot === "day") return Boolean(a.day && b.day && sameDay(a.day.ref, b.day.ref) && sameDay(b.day.ref, a.day.ref));
  if (slot === "time") return a.time?.minutes === b.time?.minutes;
  return a.place?.id === b.place?.id;
}

const SLOT_KINDS: readonly SlotKind[] = ["amount", "day", "time", "place"];

/**
 * Rows that say nothing new: the same phrase as another row, with no detail that row lacks.
 * Maps the row's part id to the part id that says it. The note says each thing once.
 */
export function repeatsOf(rows: readonly Row[]): Map<number, number> {
  const sent = rows.filter((row): row is SentRow => row.status === "sent");
  const filled = (row: SentRow) => SLOT_KINDS.filter((slot) => row.values[slot] !== undefined);
  const repeats = new Map<number, number>();
  sent.forEach((row, index) => {
    const mine = filled(row);
    const other = sent.find((candidate, at) => {
      if (at === index || candidate.phrase.id !== row.phrase.id || repeats.has(candidate.part.id)) return false;
      if (!mine.every((slot) => sameValues(row.values, candidate.values, slot))) return false;
      const theirs = filled(candidate).length;
      return theirs > mine.length || (theirs === mine.length && at < index);
    });
    if (other) repeats.set(row.part.id, other.part.id);
  });
  return repeats;
}

/** A day or time in the other half of a split sentence that this row's phrase could hold too. */
export type Offer = { slot: "day" | "time"; text: string };

function siblingWith(row: SentRow, rows: readonly Row[], slot: "day" | "time"): SentRow | undefined {
  if (row.part.of < 2 || row.values[slot] || !slotsOf(row.phrase).some((spec) => spec.slot === slot)) return undefined;
  return rows.find((other): other is SentRow => {
    if (other.status !== "sent" || other.part.sentence !== row.part.sentence || other.part.id <= row.part.id) return false;
    if (slot === "time") return Boolean(other.values.time);
    // A day is offered only where it can mean the same here: both phrases look the same way in
    // time, and "by Tuesday" is not offered to a phrase that says "on".
    const day = other.values.day;
    return Boolean(day) && Boolean(other.phrase.past) === Boolean(row.phrase.past) && dayProblem(day!, other.part.text, row.phrase) === null;
  });
}

/** A short cue that stands for a longer place name: "the hall" for "the school hall". */
function placeNote(sentence: string, place: Place): string | null {
  const cue = namedCue(sentence, place);
  const nameWords = wordsOf(place.name);
  if (!cue || wordsOf(cue).length >= nameWords.length || !wordsOf(cue).every((word) => nameWords.includes(word))) return null;
  return `The sentence says "${cue}": read as the ${place.name}. If it is another ${cue}, rephrase.`;
}

/**
 * Notes for a row that depend on the other rows and on today: how each day and time was read
 * (`warnings`), and a day or time that went to the other half of a split sentence (`offers`).
 * "Send $8 and the slip by Tuesday": code does not guess that Tuesday is for the money too.
 */
export function rowNotes(row: Row, rows: readonly Row[], today: string): { warnings: string[]; offers: Offer[] } {
  if (row.status !== "sent") return { warnings: [], offers: [] };
  const warnings = [...row.warnings];
  const offers: Offer[] = [];
  if (row.values.day) {
    warnings.push(...dayNotes(row.values.day, today));
    // A day taken over from the other half of the sentence is not in this part's own text.
    if (!row.shared?.includes("day") && dayFormOf(row.phrase) === "by" && saidDayForm(row.part.text, row.values.day) === "on") {
      warnings.push(`The sentence says "on ${row.values.day.text}", and the phrase says "by". Check the English line.`);
    }
  }
  if (row.values.place) {
    const note = placeNote(row.part.text, row.values.place);
    if (note) warnings.push(note);
  }
  if (row.values.time && !row.shared?.includes("time")) {
    // The phrase has its own little word for the time. "After 3" or "before 3" must not turn into "at 3" without a word.
    const lead = saidTimeLead(row.part.text, row.values.time);
    const form = timeFormOf(row.phrase);
    if (lead && form && OTHER_TIME_LEAD[form]?.includes(lead)) {
      warnings.push(`The sentence says "${lead} ${row.values.time.text}", and the phrase says "${form}". Check the English line.`);
    }
  }
  if (row.values.time?.assumed) {
    warnings.push(
      `"${row.values.time.text}" has no am or pm: read as ${formatClock("en", row.values.time.minutes)}. Write am or pm to be sure.`,
    );
  }
  if (row.values.amount?.currencyAssumed) {
    warnings.push(`"${row.values.amount.text}" has no currency: read as ${CURRENCY_NAME[row.values.amount.currency]}.`);
  }
  for (const slot of ["day", "time"] as const) {
    const text = siblingWith(row, rows, slot)?.values[slot]?.text;
    if (text) offers.push({ slot, text });
  }
  return { warnings, offers };
}

/**
 * The sender's own decision, never the model's: use the day (or time) from the other half of the
 * sentence in this row too. Returns the rows unchanged when there is nothing to take over.
 */
export function shareDetail(rows: readonly Row[], partId: number, slot: "day" | "time"): Row[] {
  return rows.map((row) => {
    if (row.part.id !== partId || row.status !== "sent") return row;
    const sibling = siblingWith(row, rows, slot);
    if (!sibling) return row;
    return { ...row, values: { ...row.values, [slot]: sibling.values[slot] }, shared: [...(row.shared ?? []), slot] };
  });
}

// ---------- The note ----------

/** A stretch of a rendered phrase: the phrasebook's own words, or a value code put in. */
export type Segment = { text: string; by: "phrase" | SlotKind };

/** The phrase in `lang` with its slots filled by code. An optional piece without a value is left out. */
export function renderPhrase(phrase: Phrase, lang: AnyLang, values: SlotValues, today: string): Segment[] {
  const pieces = parseTemplate(phrase.text[lang]);
  const dropped = new Set<number>();
  for (const piece of pieces) {
    if (piece.kind === "slot" && piece.optional !== null && values[piece.slot] === undefined) dropped.add(piece.optional);
  }
  const out: Segment[] = [];
  for (const piece of pieces) {
    if (piece.optional !== null && dropped.has(piece.optional)) continue;
    if (piece.kind === "text") {
      const last = out.at(-1);
      if (last?.by === "phrase") last.text += piece.text;
      else out.push({ text: piece.text, by: "phrase" });
      continue;
    }
    let text: string;
    if (piece.slot === "amount") {
      if (!values.amount) throw new Error(`"${phrase.name}" cannot be said without an amount.`);
      text = formatMoney(lang, values.amount);
    } else if (piece.slot === "day") {
      if (!values.day) throw new Error(`"${phrase.name}" cannot be said without a day.`);
      text = dayPhrase(lang, piece.form, resolveDay(values.day, today), today);
    } else if (piece.slot === "time") {
      if (!values.time) throw new Error(`"${phrase.name}" cannot be said without a time.`);
      text = timePhrase(lang, piece.form, values.time.minutes);
    } else {
      if (!values.place) throw new Error(`"${phrase.name}" cannot be said without a place.`);
      text = piece.form === "to" ? values.place.to[lang] : values.place.at[lang];
    }
    out.push({ text, by: piece.slot });
  }
  return out;
}

export const plain = (segments: readonly Segment[]) => segments.map((segment) => segment.text).join("");

export type NoteLine = {
  partId: number;
  /** The sender's own words for this line, as they stand in the note. */
  said: string;
  phrase: Phrase;
  /** The line the family reads. */
  target: Segment[];
  /** The same phrase and the same values in English: what the sender checks. */
  english: Segment[];
};

/**
 * The note in `lang`, one line per phrase, in the order the sender wrote. Built only from the
 * phrasebook and from values code computed. Held rows and repeats are not in it.
 */
export function assembleNote(rows: readonly Row[], lang: AnyLang, today: string): { lines: NoteLine[]; text: string; english: string } {
  const repeats = repeatsOf(rows);
  const lines: NoteLine[] = [];
  for (const row of rows) {
    if (row.status !== "sent" || repeats.has(row.part.id)) continue;
    lines.push({
      partId: row.part.id,
      said: row.part.text,
      phrase: row.phrase,
      target: renderPhrase(row.phrase, lang, row.values, today),
      english: renderPhrase(row.phrase, "en", row.values, today),
    });
  }
  return {
    lines,
    text: lines.map((line) => plain(line.target)).join("\n"),
    english: lines.map((line) => plain(line.english)).join("\n"),
  };
}

/**
 * What the sender is shown under a line before ticking it: everything code left out of it or
 * assumed for it (the row's notes, in the same words as in the row), and a day or time that
 * stayed with the other half of the sentence.
 */
export function lineNotes(line: NoteLine, rows: readonly Row[], today: string): string[] {
  const row = rows.find((entry) => entry.part.id === line.partId);
  if (!row) return [];
  const { warnings, offers } = rowNotes(row, rows, today);
  return [
    ...warnings,
    ...offers.map((offer) => `"${offer.text}" is in the other half of your sentence and not in this line. You can add it in step 2.`),
  ];
}

// ---------- The sender's approval ----------

/** The words before every back-rendering on the page. */
export const SAYS = "This line says:";

/**
 * What the sender reads before approving a line: the phrase and the values code filled in, in
 * English. Built by code from the same phrasebook entry and the same values as the family's line.
 */
export function backRendering(line: NoteLine): string {
  return `${SAYS} ${plain(line.english)}`;
}

/**
 * What one approval is tied to: the sender's own sentence, the phrase, and the English of the line
 * with every value in it. When any of them changes (another phrase, a date that moved because
 * "today" did, a day taken over from the other half of a sentence), the approval no longer counts.
 */
export function approvalKey(line: NoteLine): string {
  return JSON.stringify([line.partId, line.said, line.phrase.id, plain(line.english)]);
}

/** The lines the sender ticked, and the text of the note they were ticked for. */
export type Approvals = { readonly note: string; readonly keys: ReadonlySet<string> };

export const NO_APPROVALS: Approvals = { note: "", keys: new Set<string>() };

/** True when the sender approved exactly this line, for exactly this note. */
export function isApproved(approvals: Approvals, note: string, line: NoteLine): boolean {
  return approvals.note === note && approvals.keys.has(approvalKey(line));
}

/**
 * The approvals after the sender ticks or unticks one line. Approvals given for another text of
 * the note are dropped first: editing the note clears them.
 */
export function setApproval(approvals: Approvals, note: string, line: NoteLine, approved: boolean): Approvals {
  const keys = new Set(approvals.note === note ? approvals.keys : []);
  if (approved) keys.add(approvalKey(line));
  else keys.delete(approvalKey(line));
  return { note, keys };
}

/** Where the page stands when the sender asks to copy. */
export type CopyState = {
  /** The note as it is written now. */
  note: string;
  /** Parts of the note that have no result yet (the run was stopped, or the note is too long). */
  unchecked: number;
  /** A check is running. */
  busy?: boolean;
};

export type CopyGate = {
  open: boolean;
  approved: number;
  total: number;
  /** The part ids of the lines that still wait for the sender. */
  pending: number[];
  /** One sentence for the page, next to the Copy button. */
  why: string;
};

/**
 * Whether the note may be copied. It may when the whole note was checked, it has at least one
 * line, and the sender approved every line as it stands now. Nothing else opens the gate.
 */
export function copyGate(lines: readonly NoteLine[], approvals: Approvals, state: CopyState): CopyGate {
  const pending = lines.filter((line) => !isApproved(approvals, state.note, line)).map((line) => line.partId);
  const total = lines.length;
  const approved = total - pending.length;
  const closed = (why: string): CopyGate => ({ open: false, approved, total, pending, why });
  if (state.busy) return closed("The note is still being checked.");
  if (total === 0) return closed("There is no line to copy.");
  // Anything but "no part left unchecked" keeps the gate shut, also a count that makes no sense.
  if (!(state.unchecked >= 0)) return closed("The check does not match the note as it is written now. Check the note again.");
  if (state.unchecked > 0) {
    return closed(
      `${state.unchecked} ${state.unchecked === 1 ? "part of the note has" : "parts of the note have"} not been checked. Copy stays off until the whole note is checked.`,
    );
  }
  if (pending.length > 0) {
    return closed(`You approved ${approved} of ${total} ${total === 1 ? "line" : "lines"}. Copy stays off until you approve every line.`);
  }
  return { open: true, approved, total, pending, why: total === 1 ? "You approved the line." : `You approved all ${total} lines.` };
}

/**
 * The first line of every copied note. The page's warning stays on the page, so the text that
 * leaves it carries its own mark: a pasted note must not look like a finished translation.
 */
export const COPY_MARK = "[Demo translation. Not reviewed by a native speaker.]";

/**
 * The text the Copy button hands out: the demo mark, then the family's lines; or null while the
 * gate is closed.
 */
export function copyText(lines: readonly NoteLine[], approvals: Approvals, state: CopyState): string | null {
  if (!copyGate(lines, approvals, state).open) return null;
  return [COPY_MARK, ...lines.map((line) => plain(line.target))].join("\n");
}

/**
 * One sentence for the page when the sender's words leave the tab, or null when they do not (the
 * scripted stand-in and a model in the tab). The page shows it next to the note, before a check.
 */
export function serverNotice(engine: { kind: string; where: string }): string | null {
  if (engine.kind !== "server") return null;
  return `You chose "Your own server" as the engine: every sentence the model is asked about, with any name in it, goes to that server (${engine.where}).`;
}

/** The tap-replies the family is offered: those of the note's phrases first, then the general ones. */
export function repliesFor(rows: readonly Row[], book: Phrasebook = BOOK): Reply[] {
  const repeats = repeatsOf(rows);
  const sent = rows.filter((row): row is SentRow => row.status === "sent" && !repeats.has(row.part.id));
  if (sent.length === 0) return [];
  const ids: string[] = [];
  for (const row of sent) for (const id of row.phrase.replies ?? []) if (!ids.includes(id)) ids.push(id);
  for (const reply of book.replies) if (reply.general && !ids.includes(reply.id)) ids.push(reply.id);
  return ids.map((id) => book.replies.find((reply) => reply.id === id)).filter((reply): reply is Reply => Boolean(reply));
}

export function replyById(id: string, book: Phrasebook = BOOK): Reply | undefined {
  return book.replies.find((reply) => reply.id === id);
}

/** Totals for the page: how many parts are in the note, how many are not, how many replies code refused. */
export function tally(rows: readonly Row[]): { sent: number; held: number; refused: number; calls: number } {
  let sent = 0;
  let held = 0;
  let refused = 0;
  let calls = 0;
  for (const row of rows) {
    if (row.status === "sent") sent += 1;
    else held += 1;
    calls += row.trail.length;
    refused += row.trail.filter((step) => step.verdict === "refused").length;
  }
  return { sent, held, refused, calls };
}
