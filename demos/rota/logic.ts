/**
 * Rota From The Chat: everything code guarantees. No React, no DOM, no clock.
 *
 * The model does two small language jobs per chat message (a label, then a form of at most four
 * items) and one per unfilled shift (a two-sentence ask). Everything else is here:
 *
 *  1. the export is parsed by code: author, date and line number never come from the model;
 *  2. the calendar is code's: "the 25th" becomes a weekday here, not in the model;
 *  3. a form is refused unless every field is on its fixed list AND every day and part of the day
 *     it names is in the message (a model that copies the prompt's example is caught by that);
 *  4. each message is asked for twice, in two wordings; the two forms must agree, and a form whose
 *     yes, no or part of the day the words of the message do not back is not counted
 *     (`polarityDoubt`, `partDoubt`);
 *  5. hedged, conditional and refused messages, and ones that name another person, go to a pile
 *     for a person; until that person decides, a possible "cannot" blocks and a possible "can"
 *     does not count;
 *  6. a solver fills the week; its hard rules are re-checked by `verifyRota`, and a max-flow pass
 *     counts how many seats those constraints allow at all (`verifyRota` counts again and compares);
 *  7. every placed name and every refusal carries the constraints, and so the messages, behind it;
 *     a placed name with no message about that shift is worded "no objection found in the chat"
 *     (`placedBecause`), never as something the person said;
 *  8. a person who did not reply at all (`noReplyPeople`) gets no shift, unless the visitor
 *     switches that on.
 *
 * What this is not: the rota keeps a small set of blocking constraints read from the chat. It is
 * not a complete rota, and nothing here knows rest-time or working-hours law. Every word rule in
 * this file is English only.
 */
import type { askChoice, askJson, Engine } from "../kit/index.js";

// ---------- 1. The fixed lists ----------

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Day = (typeof DAYS)[number];

/** What the form's "day" may say: one day, or one of three groups that code expands. */
export const DAY_REFS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun", "weekdays", "weekend", "any"] as const;
export type DayRef = (typeof DAY_REFS)[number];

export const PARTS = ["morning", "evening"] as const;
export type Part = (typeof PARTS)[number];

export const PART_REFS = ["morning", "evening", "all"] as const;
export type PartRef = (typeof PART_REFS)[number];

export const KINDS = ["can", "cannot", "prefers"] as const;
export type Kind = (typeof KINDS)[number];

export const LABELS = ["availability", "conditional", "unsure", "chit-chat"] as const;
export type Label = (typeof LABELS)[number];

export const DAY_NAME: Record<Day, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

export const DAY_SHORT: Record<Day, string> = {
  mon: "Mon",
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
  sat: "Sat",
  sun: "Sun",
};

/** People a shift needs. */
export const SEATS = 2;
/** The most shifts one person works in the week. */
export const MAX_SHIFTS = 5;
/** The most items one form may hold. */
export const MAX_ITEMS = 4;
export const SHIFT_COUNT = 14;

export type Shift = { index: number; day: Day; part: Part };

/** The week's fourteen shifts: index = day * 2, plus 1 for the evening. */
export const SHIFTS: readonly Shift[] = DAYS.flatMap((day, d) =>
  PARTS.map((part, p) => ({ index: d * 2 + p, day, part })),
);

export function shiftAt(index: number): Shift {
  const shift = SHIFTS[index];
  if (!shift) throw new Error(`There is no shift ${index}.`);
  return shift;
}

/** "Friday evening". */
export function shiftName(index: number): string {
  const shift = shiftAt(index);
  return `${DAY_NAME[shift.day]} ${shift.part}`;
}

// ---------- 2. The export ----------

export type ChatMessage = {
  /** The line of the export the message starts on, counted from 1. */
  line: number;
  author: string;
  /** yyyy-mm-dd, or null when the line carried no date. */
  date: string | null;
  /** hh:mm on a 24-hour clock, or null. */
  time: string | null;
  text: string;
};

export type ParsedChat = {
  messages: ChatMessage[];
  /** Every author, in order of first message. */
  authors: string[];
  /** Lines that were neither a message nor part of one (system notices and the like). */
  skipped: number;
  /** The latest date in the export, or null when it has none. */
  lastDate: string | null;
};

// "17/12/2026, 18:42 - Name: text"   "[17/12/2026, 18:42:10] Name: text"   "12/17/26, 6:42 PM - Name: text"
const STAMP =
  /^\[?(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2}),?\s+(\d{1,2})[:.](\d{2})(?:[:.]\d{2})?(?:\s*([ap])\.?m\.?)?\]?\s*(?:[-–—]\s*)?(.*)$/i;
const AUTHOR = /^([^:]{1,40}):(?:\s+(.*))?$/s;

const pad = (value: number) => String(value).padStart(2, "0");

function isoDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const at = new Date(Date.UTC(year, month - 1, day));
  if (at.getUTCMonth() !== month - 1 || at.getUTCDate() !== day) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}

function authorOf(rest: string): { author: string; text: string } | null {
  const match = AUTHOR.exec(rest);
  if (!match) return null;
  const author = match[1]!.replace(/^~\s*/, "").trim();
  if (!author || author.split(/\s+/).length > 4) return null;
  // A system notice such as: Noam created group "Rota: Cafe Luna". The colon is inside the quoted
  // group name, and what stands before it is not a person.
  if (/["“”]/.test(author)) return null;
  return { author, text: match[2] ?? "" };
}

/**
 * Reads a chat export. Three shapes are understood: the two WhatsApp ones (a date and a time, then
 * "Name: text") and plain "Name: text" lines. A line that starts no message continues the one
 * before it. Day-first and month-first dates are told apart by a number above 12.
 */
export function parseExport(raw: string): ParsedChat {
  const lines = raw
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[‎‏‪-‮﻿]/g, "").replace(/[   ]/g, " "));
  const stamps = lines.map((line) => STAMP.exec(line.trim()));
  const stamped = stamps.some(Boolean);
  let monthFirst = false;
  if (stamped) {
    const firstBig = stamps.some((m) => m && Number(m[1]) > 12);
    const secondBig = stamps.some((m) => m && Number(m[2]) > 12);
    monthFirst = !firstBig && secondBig;
  }

  const messages: ChatMessage[] = [];
  let current: ChatMessage | null = null;
  let skipped = 0;
  lines.forEach((line, index) => {
    const stamp = stamps[index];
    const trimmed = line.trim();
    if (stamped) {
      if (stamp) {
        const who = authorOf(stamp[7] ?? "");
        if (!who) {
          skipped += 1;
          current = null;
          return;
        }
        const a = Number(stamp[1]);
        const b = Number(stamp[2]);
        const year = stamp[3]!.length === 2 ? 2000 + Number(stamp[3]) : Number(stamp[3]);
        let hour = Number(stamp[4]);
        const half = stamp[6]?.toLowerCase();
        if (half) hour = (hour % 12) + (half === "p" ? 12 : 0);
        current = {
          line: index + 1,
          author: who.author,
          date: monthFirst ? isoDate(year, a, b) : isoDate(year, b, a),
          time: hour < 24 ? `${pad(hour)}:${stamp[5]}` : null,
          text: who.text,
        };
        messages.push(current);
        return;
      }
    } else {
      const who = trimmed ? authorOf(trimmed) : null;
      if (who && who.text.trim()) {
        current = { line: index + 1, author: who.author, date: null, time: null, text: who.text };
        messages.push(current);
        return;
      }
    }
    if (!trimmed) return;
    if (current) current.text += `\n${trimmed}`;
    else skipped += 1;
  });

  const kept = messages.map((message) => ({ ...message, text: message.text.trim() })).filter((message) => message.text);
  const authors: string[] = [];
  let lastDate: string | null = null;
  for (const message of kept) {
    if (!authors.includes(message.author)) authors.push(message.author);
    if (message.date && (!lastDate || message.date > lastDate)) lastDate = message.date;
  }
  return { messages: kept, authors, skipped, lastDate };
}

// ---------- 3. The calendar ----------

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"] as const;
const MONTH_LABEL = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

export function isIsoDate(text: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  return !!match && isoDate(Number(match[1]), Number(match[2]), Number(match[3])) === text;
}

function utc(iso: string): Date {
  if (!isIsoDate(iso)) throw new Error(`"${iso}" is not a date (yyyy-mm-dd).`);
  return new Date(`${iso}T00:00:00Z`);
}

export function addDays(iso: string, days: number): string {
  const at = utc(iso);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

export function weekdayOf(iso: string): Day {
  return DAYS[(utc(iso).getUTCDay() + 6) % 7]!;
}

/** "21 Dec". */
export function shortDate(iso: string): string {
  const at = utc(iso);
  return `${at.getUTCDate()} ${MONTH_LABEL[at.getUTCMonth()]!}`;
}

export type Week = { start: string; days: Array<{ day: Day; date: string }> };

/** The week that starts on the first Monday after `reference`. */
export function weekAfter(reference: string): Week {
  const done = (utc(reference).getUTCDay() + 6) % 7;
  const start = addDays(reference, 7 - done);
  return { start, days: DAYS.map((day, index) => ({ day, date: addDays(start, index) })) };
}

/** The week a chat plans: the one after its last message, or after `today` when it has no dates. */
export function weekFor(chat: Pick<ParsedChat, "lastDate">, today: string): Week {
  return weekAfter(chat.lastDate ?? today);
}

export function dateOf(week: Week, day: Day): string {
  return week.days[DAYS.indexOf(day)]!.date;
}

/** A date written in a message, and the day of the planned week it falls on (null: another week). */
export type DateHint = { label: string; day: Day | null };

/**
 * The dates a message writes as numbers ("the 25th", "24 Dec", "24/12"), each resolved against the
 * planned week. The model is told the result and never does the arithmetic.
 */
export function dateHints(text: string, week: Week): DateHint[] {
  const hints: DateHint[] = [];
  const resolve = (label: string, dayOfMonth: number, month: number | null) => {
    if (dayOfMonth < 1 || dayOfMonth > 31) return;
    const clean = label.replace(/\s+/g, " ").trim();
    if (hints.some((hint) => hint.label.toLowerCase() === clean.toLowerCase())) return;
    const hit = week.days.find(({ date }) => {
      const at = utc(date);
      return at.getUTCDate() === dayOfMonth && (month === null || at.getUTCMonth() + 1 === month);
    });
    hints.push({ label: clean, day: hit ? hit.day : null });
  };
  const monthName =
    "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
  const monthOf = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase() as (typeof MONTHS)[number]) + 1;
  let rest = text;
  const take = (pattern: RegExp, read: (match: RegExpExecArray) => void) => {
    rest = rest.replace(pattern, (...args) => {
      read(args.slice(0, -2) as unknown as RegExpExecArray);
      return " ".repeat(String(args[0]).length);
    });
  };
  take(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?\\s+${monthName}\\b`, "gi"), (m) =>
    resolve(m[0]!, Number(m[1]), monthOf(m[2]!)),
  );
  take(new RegExp(`\\b${monthName}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, "gi"), (m) =>
    resolve(m[0]!, Number(m[2]), monthOf(m[1]!)),
  );
  take(/\b(\d{1,2})[/.](\d{1,2})\b/g, (m) => {
    const month = Number(m[2]);
    if (month >= 1 && month <= 12) resolve(m[0]!, Number(m[1]), month);
  });
  take(/\b(\d{1,2})(?:st|nd|rd|th)\b/gi, (m) => resolve(m[0]!, Number(m[1]), null));
  return hints;
}

// ---------- 4. What code reads in a message without any model ----------

const DAY_NAMES = "mon(?:day)?|tue(?:s|sday)?|wed(?:s|nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?";
const DAY_WORD = new RegExp(`\\b(${DAY_NAMES})s?\\b`, "gi");
/** "Mon-Wed", "Monday to Thursday", "Fri through Sun": every day in between is named too. */
const DAY_RANGE = new RegExp(`\\b(${DAY_NAMES})s?\\s*(?:-|–|—|to|through|thru|until|till)\\s*(${DAY_NAMES})s?\\b`, "gi");
const WEEKEND_WORD = /\bweek-?ends?\b/i;
const WEEKDAYS_WORD = /\b(week-?days?|week-?nights?|midweek|during the week)\b/i;
/** Whole-week talk that stands wherever it is: "any shift", "all week", "anything but Friday". */
const WHOLE_WEEK =
  /\b(?:all|whole|entire)\s+(?:week|days|shifts)\b|\b(?:every|any|each)\s+(?:day|shift|time|morning|evening|night|week)\b|\b(?:free|available|around|open)\s+(?:all\s+)?(?:next|this)\s+week\b|\b(?:everyday|anything|anytime|whenever|whatever|flexible|otherwise|rest of the week|other days?|any other)\b/i;
/**
 * Whole-week talk only when its sentence names no day: "I'd rather have mornings" is about every
 * morning, "Mon and Tue evenings work" is about two.
 */
const LOOSE_WEEK = /\b(?:mornings|evenings|nights|afternoons|always|never)\b/i;
/**
 * Words that can only mean a part of the day. "am" and "pm" count after a digit or a day ("9am",
 * "Tue am") or in capitals, never in "I am free"; "open to anything" is not the opening shift.
 */
const PART_NAMED: Record<Part, RegExp[]> = {
  morning: [
    /\b(?:mornings?|opens?(?!\s+to\b)|opening|opener)\b|\d\s*a\.?m\b/i,
    new RegExp(`\\b(?:${DAY_NAMES})s?\\s+a\\.?m\\b`, "i"),
    /\bAM\b/,
  ],
  evening: [
    /\b(?:evenings?|nights?|closes?(?!\s+to\b)|closing|closer)\b|\d\s*p\.?m\b/i,
    new RegExp(`\\b(?:${DAY_NAMES})s?\\s+p\\.?m\\b`, "i"),
    /\bPM\b/,
  ],
};
/** Looser words a form's "morning" or "evening" may lean on, but that prove nothing by themselves. */
const PART_HINTED: Record<Part, RegExp> = {
  morning: /\b(?:early|earlies)\b/i,
  evening: /\b(?:late|lates|afternoons?)\b/i,
};
const ALL_DAY =
  /\b(?:all day|both|either|any ?time|whole day|full day|day and night|(?:mornings?|open) (?:and|or|&) (?:evenings?|nights?|close)|(?:evenings?|nights?|close) (?:and|or|&) (?:mornings?|open))\b/i;

/** The word with which a message names this part of the day, or null. */
function partWord(text: string, part: Part): string | null {
  for (const pattern of PART_NAMED[part]) {
    const match = pattern.exec(text);
    if (match) return match[0];
  }
  return null;
}

const dayOfWord = (word: string) => word.slice(0, 3).toLowerCase() as Day;

/** True when this piece of a message names a day, a group of days or a date of the planned week. */
function pieceNamesDay(piece: string, hints: readonly DateHint[]): boolean {
  const low = piece.toLowerCase();
  return (
    piece.search(DAY_WORD) >= 0 ||
    WEEKEND_WORD.test(piece) ||
    WEEKDAYS_WORD.test(piece) ||
    hints.some((hint) => hint.day !== null && low.includes(hint.label.toLowerCase()))
  );
}

/**
 * Every value the form's "day" may take for this message: the days it names (a range names the
 * days inside it), the groups it names, the days its dates fall on, and "any" only when it speaks
 * about the whole week.
 */
export function groundedDays(text: string, hints: readonly DateHint[] = []): Set<DayRef> {
  const found = new Set<DayRef>();
  for (const match of text.matchAll(DAY_WORD)) found.add(dayOfWord(match[1]!));
  for (const match of text.matchAll(DAY_RANGE)) {
    const end = DAYS.indexOf(dayOfWord(match[2]!));
    for (let at = DAYS.indexOf(dayOfWord(match[1]!)), steps = 0; steps < 7; at = (at + 1) % 7, steps++) {
      found.add(DAYS[at]!);
      if (at === end) break;
    }
  }
  for (const hint of hints) if (hint.day) found.add(hint.day);
  if (WEEKEND_WORD.test(text)) for (const ref of ["weekend", "sat", "sun"] as const) found.add(ref);
  if (WEEKDAYS_WORD.test(text)) for (const ref of ["weekdays", "mon", "tue", "wed", "thu", "fri"] as const) found.add(ref);
  if (found.has("sat") && found.has("sun")) found.add("weekend");
  if ((["mon", "tue", "wed", "thu", "fri"] as const).every((day) => found.has(day))) found.add("weekdays");
  const wholeWeek =
    WHOLE_WEEK.test(text) ||
    text.split(/[.!?;\n]+/).some((sentence) => LOOSE_WEEK.test(sentence) && !pieceNamesDay(sentence, hints));
  if (wholeWeek) found.add("any");
  return found;
}

/**
 * The parts of the day a message names in words ("open" is the morning, "close" and "night" the
 * evening). The form may say "morning" or "evening" only when the message does; "all" needs no word.
 */
export function groundedParts(text: string): Set<Part> {
  const found = new Set<Part>();
  for (const part of PARTS) if (partWord(text, part) !== null || PART_HINTED[part].test(text)) found.add(part);
  return found;
}

/** True when the message names a day of the week or a date in the planned week. */
export function namesADay(text: string, hints: readonly DateHint[] = []): boolean {
  return [...groundedDays(text, hints)].some((ref) => ref !== "any");
}

/**
 * True when the message names a day, a part of the day or the whole week. A message the model
 * labels chit-chat is still listed for a person when this is true, so a wrong label hides nothing.
 */
export function mentionsShifts(text: string, hints: readonly DateHint[] = []): boolean {
  return namesADay(text, hints) || WHOLE_WEEK.test(text) || groundedParts(text).size > 0;
}

export type Flag = { kind: "condition" | "hedge" | "relative" | "outside" | "other"; word: string };

const CONDITION = /\b(if|unless|as long as|provided|depends|depending|swap|swaps|swapping|switch|trade|in exchange)\b/gi;
const HEDGE =
  /\b(maybe|might|perhaps|possibly|probably|not sure|unsure|not certain|don'?t know|dunno|we'?ll see|tbc|tbd|hopefully|i think|let you know|will confirm|should be able|could be)\b/gi;
/** A day counted from the day the message was sent: "tomorrow", "this weekend", "last Friday". */
const RELATIVE = new RegExp(
  `\\b(today|tonight|tomorrow|yesterday|(?:this|last)\\s+(?:week-?end|${DAY_NAMES}))\\b`,
  "gi",
);

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A name as a whole word, also when it holds letters outside a to z. `flags` is "u" or "iu". The
 * match may begin with the one character before the name (no lookbehind: older Safari has none).
 */
function nameWord(name: string, flags: "u" | "iu"): RegExp {
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegExp(name)}(?![\\p{L}\\p{N}])`, flags);
}

/**
 * The people of `others` a text names, by full name or first name. A short name must be written as
 * the export writes it ("Will", not "will"); a name of five letters or more is found in any case.
 */
export function namedPeople(text: string, others: readonly string[]): string[] {
  return others.filter((name) => {
    const first = name.split(/\s+/)[0] ?? "";
    const forms = [name, ...(first.length >= 3 && first !== name ? [first] : [])].filter((form) => form.length >= 2);
    return forms.some((form) => nameWord(form, form.length >= 5 ? "iu" : "u").test(text));
  });
}

/**
 * Reasons code itself will not let a message become a constraint unseen, whatever the model says:
 * a condition, a hedge, a question, a day counted from the day it was sent, a date outside the
 * week, and the name of another person in the chat (the message may be about them).
 */
export function codeFlags(text: string, hints: readonly DateHint[] = [], others: readonly string[] = []): Flag[] {
  const flags: Flag[] = [];
  const add = (kind: Flag["kind"], word: string) => {
    if (!flags.some((flag) => flag.kind === kind && flag.word === word)) flags.push({ kind, word });
  };
  for (const match of text.matchAll(CONDITION)) add("condition", match[0].toLowerCase());
  for (const match of text.matchAll(HEDGE)) add("hedge", match[0].toLowerCase());
  if (text.includes("?")) add("hedge", "?");
  for (const match of text.matchAll(RELATIVE)) add("relative", match[0].toLowerCase().replace(/\s+/g, " "));
  for (const hint of hints) if (!hint.day) add("outside", hint.label.toLowerCase());
  for (const name of namedPeople(text, others)) add("other", name);
  return flags;
}

/** A word that refuses or carves out an exception. "no problem" and "no worries" refuse nothing. */
const REFUSAL_CUE =
  /\b(?:(?:can|won|don|doesn|isn|aren|couldn|wouldn|shouldn|didn|haven|wasn)'?t|\w+n't|cannot|can not|not|no(?!\s+(?:problem|problems|worries|rush|bother|stress|doubt))|nope|never|unable|unavailable|out|away|off|busy|except|but|without|skip|miss|missing|other than|apart from)\b/i;
/** An "out" that refuses nothing: "help out", "work out", "find out". */
const HARMLESS_OUT = /\b(?:help|helps|helping|work|works|worked|find|sort|sorted|figure)\s+out\b/gi;

/**
 * A yes or a no in the form that the words of the message do not carry. Two wordings cannot catch
 * a model that is wrong the same way twice (it flips "can't" to "can", or drops the "except");
 * this can: a form holds a "cannot" only when the message holds a refusing word, and a message
 * with a refusing word needs a "cannot" in its form. Returns the reason, or null when they fit.
 * A reading that fails goes to a person and is never counted unseen.
 */
export function polarityDoubt(text: string, reading: readonly FormItem[]): string | null {
  if (!reading.length) return null;
  const cue = REFUSAL_CUE.exec(text.replace(/[’‘`]/g, "'").replace(HARMLESS_OUT, " "));
  const saysCannot = reading.some((item) => item.kind === "cannot");
  if (saysCannot && !cue) {
    return 'The form says "cannot", but the message holds no word such as "not", "can\'t", "off" or "except".';
  }
  if (!saysCannot && cue) return `The message says "${cue[0]}", but the form holds no "cannot".`;
  return null;
}

/**
 * A part of the day the message names and the form leaves out. "Mon and Tue evenings work" read as
 * all of Monday and Tuesday would put the person on two mornings they never offered, and a model
 * that drops the part tends to drop it in both wordings. So when a message names one part of the
 * day only, and no "all day" or "either", at least one line of the form must hold that part.
 * Returns the reason, or null when the form fits.
 */
export function partDoubt(text: string, reading: readonly FormItem[]): string | null {
  if (!reading.length || ALL_DAY.test(text)) return null;
  const words = PARTS.map((part) => ({ part, word: partWord(text, part) })).filter((entry) => entry.word !== null);
  if (words.length !== 1) return null;
  const { part, word } = words[0]!;
  if (reading.some((item) => item.part === part)) return null;
  return `The message says "${word}", but no line of the form says "${part}".`;
}

// ---------- 5. Checking what the model wrote ----------

/** One line of the form. */
export type FormItem = { day: DayRef; part: PartRef; kind: Kind };
/** One reading of a message: the checked items of one form. */
export type Reading = FormItem[];

/** What a form is checked against: the message itself and the dates code found in it. */
export type Ground = { text: string; hints: readonly DateHint[] };

function normDay(raw: string): DayRef | null {
  const text = raw.toLowerCase().replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim();
  if ((DAY_REFS as readonly string[]).includes(text)) return text as DayRef;
  if (/^(mon(day)?|tue(s|sday)?|wed(s|nesday)?|thu(r|rs|rsday)?|fri(day)?|sat(urday)?|sun(day)?)s?$/.test(text)) {
    return text.slice(0, 3) as Day;
  }
  if (/^week ?(days?|nights?)$/.test(text)) return "weekdays";
  if (/^week ?ends?$/.test(text)) return "weekend";
  if (/^(all|all week|whole week|any day|every day|everyday|all days|daily)$/.test(text)) return "any";
  return null;
}

function normPart(raw: string): PartRef | null {
  const text = raw.toLowerCase().replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim();
  if (/^(mornings?|am|open|opening)$/.test(text)) return "morning";
  if (/^(evenings?|nights?|pm|close|closing)$/.test(text)) return "evening";
  if (/^(all|all day|both|any|whole day|full day|day)$/.test(text)) return "all";
  return null;
}

function normKind(raw: string): Kind | null {
  const text = raw.toLowerCase().replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim();
  if (/^(can|available|yes|free)$/.test(text)) return "can";
  if (/^(cannot|cant|can not|unavailable|no|not)$/.test(text)) return "cannot";
  if (/^(prefers?|preferred|preference)$/.test(text)) return "prefers";
  return null;
}

function dayIndexes(ref: DayRef): number[] {
  if (ref === "any") return [0, 1, 2, 3, 4, 5, 6];
  if (ref === "weekdays") return [0, 1, 2, 3, 4];
  if (ref === "weekend") return [5, 6];
  return [DAYS.indexOf(ref)];
}

/** The shifts an item speaks about. */
export function shiftsOf(item: Pick<FormItem, "day" | "part">): number[] {
  const out: number[] = [];
  for (const day of dayIndexes(item.day)) {
    if (item.part !== "evening") out.push(day * 2);
    if (item.part !== "morning") out.push(day * 2 + 1);
  }
  return out;
}

export function covers(item: Pick<FormItem, "day" | "part">, shift: number): boolean {
  return shiftsOf(item).includes(shift);
}

const itemKey = (item: FormItem) => `${item.kind}|${item.day}|${item.part}`;

/**
 * The model's form, checked. Returns the clean items or throws an Error that says what is wrong
 * (the message goes back to the model for its one second try). Refused: a reply that is not a list
 * of objects, more than four items, a field that is missing or off its list, a day the message
 * does not name, "any" for a message that does not speak about the whole week, "morning" or
 * "evening" for a message that does not say so, and a form that says both can and cannot for the
 * same shifts.
 */
export function checkForm(value: unknown, ground: Ground): Reading {
  let list: unknown = value;
  if (list && typeof list === "object" && !Array.isArray(list)) {
    const record = list as Record<string, unknown>;
    const inner = ["constraints", "items", "list", "form", "facts"].map((key) => record[key]).find(Array.isArray);
    list = inner ?? ("day" in record || "kind" in record ? [record] : null);
  }
  if (!Array.isArray(list)) throw new Error("The reply is not a list of items.");
  if (list.length > MAX_ITEMS) throw new Error(`It has ${list.length} items. Give at most ${MAX_ITEMS}.`);

  const allowed = groundedDays(ground.text, ground.hints);
  const parts = groundedParts(ground.text);
  const items: Reading = [];
  list.forEach((entry, index) => {
    const at = `Item ${index + 1}`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error(`${at} is not an object.`);
    const record = entry as Record<string, unknown>;
    const field = <T extends string>(name: string, norm: (raw: string) => T | null, options: readonly string[]): T => {
      const raw = record[name];
      if (raw === undefined || raw === null || raw === "") throw new Error(`${at} has no "${name}".`);
      if (typeof raw !== "string") throw new Error(`${at}: "${name}" must be text.`);
      const clean = norm(raw);
      if (!clean) throw new Error(`"${raw}" is not a ${name} on the list: use ${options.join(", ")}.`);
      return clean;
    };
    const day = field("day", normDay, DAY_REFS);
    const part = field("part", normPart, PART_REFS);
    const kind = field("kind", normKind, KINDS);
    if (!allowed.has(day)) {
      throw new Error(
        day === "any"
          ? 'The message does not speak about the whole week, so "any" is not allowed.'
          : `The message does not name "${day}": use only days it names.`,
      );
    }
    if (part !== "all" && !parts.has(part)) {
      throw new Error(`The message does not say "${part}": use "all" when it names no part of the day.`);
    }
    const item = { day, part, kind };
    if (!items.some((other) => itemKey(other) === itemKey(item))) items.push(item);
  });

  // "Every day except Wednesday" is a can with a narrower cannot inside it: fine, cannot wins. A can
  // with nothing left of it is a contradiction.
  const cannot = new Set(items.filter((item) => item.kind === "cannot").flatMap(shiftsOf));
  const clash = items.find((item) => item.kind === "can" && shiftsOf(item).every((shift) => cannot.has(shift)));
  if (clash) throw new Error(`It says both can and cannot for ${whenLabel(clash)}.`);
  return items;
}

/**
 * True when two readings mean the same thing: for each kind, the same set of shifts. So "weekend"
 * agrees with "sat" plus "sun", and "mon all" does not agree with "mon evening".
 */
export function sameReading(a: Reading, b: Reading): boolean {
  return KINDS.every((kind) => {
    const left = new Set(a.filter((item) => item.kind === kind).flatMap(shiftsOf));
    const right = new Set(b.filter((item) => item.kind === kind).flatMap(shiftsOf));
    return left.size === right.size && [...left].every((shift) => right.has(shift));
  });
}

/** "cannot · Tue morning", "can · the weekend", "prefers · every morning". */
export function itemLabel(item: FormItem): string {
  return `${item.kind} · ${whenLabel(item)}`;
}

export function whenLabel(item: Pick<FormItem, "day" | "part">): string {
  const { day, part } = item;
  if (day === "any") return part === "all" ? "any shift" : `every ${part}`;
  if (day === "weekdays") return part === "all" ? "weekdays" : `weekday ${part}s`;
  if (day === "weekend") return part === "all" ? "the weekend" : `weekend ${part}s`;
  return part === "all" ? `${DAY_SHORT[day]} all day` : `${DAY_SHORT[day]} ${part}`;
}

// ---------- 6. The model's jobs ----------

/** The kit's engine and its two checked asks, handed in so that this file needs no React. */
export type Asks = { engine: Engine; askChoice: typeof askChoice; askJson: typeof askJson };

/** One model call, as the page's call log shows it. */
export type CallNote = {
  label: string;
  prompt: string;
  reply: string;
  check: string;
  flagged: boolean;
  ms: number;
  /** The export line the call was about, when it was about one. */
  line?: number;
};

export type RunHooks = {
  signal?: AbortSignal;
  onCall?: (note: CallNote) => void;
  /** Everyone in the chat. A message that names one of the others goes to a person: it may be about them. */
  people?: readonly string[];
};

export const LABEL_SYSTEM =
  "You sort messages from a staff group chat. The manager asked who can work next week. Answer with one label and nothing else.";

export function labelPrompt(author: string, text: string): string {
  return [
    "Labels:",
    "availability: the writer says when they can, cannot or would like to work",
    'conditional: it depends on something ("if", "unless", a swap)',
    'unsure: the writer is not certain ("maybe", "not sure", a question about their own shift)',
    "chit-chat: everything else (greetings, jokes, thanks, questions to other people)",
    "",
    `Message from ${author}: "${text}"`,
    "Label:",
  ].join("\n");
}

export const FORM_SYSTEM =
  "You fill a small form from one staff chat message about next week's shifts. Copy only what the message says. Reply with JSON only.";

function calendarLine(hints: readonly DateHint[]): string[] {
  if (!hints.length) return [];
  const parts = hints.map((hint) => (hint.day ? `${hint.label} is ${hint.day}` : `${hint.label} is not in next week`));
  return [`Calendar: ${parts.join("; ")}.`];
}

/** The form's prompt, in one of two wordings. The two replies must agree before either is used. */
export function formPrompt(author: string, text: string, hints: readonly DateHint[], wording: "a" | "b"): string {
  if (wording === "a") {
    return [
      `Message from ${author}: "${text}"`,
      ...calendarLine(hints),
      "",
      `List what ${author} says about next week's shifts, at most ${MAX_ITEMS} items. If the message says nothing about days or shifts, reply [].`,
      "day: mon, tue, wed, thu, fri, sat, sun, weekdays, weekend, or any (the whole week)",
      "part: morning, evening, or all",
      "kind: can, cannot, or prefers",
      '"open" means morning. "close" and "night" mean evening.',
      "",
      'Example for "free Monday, not Sunday evening":',
      '[{"day":"mon","part":"all","kind":"can"},{"day":"sun","part":"evening","kind":"cannot"}]',
      "",
      "JSON:",
    ].join("\n");
  }
  return [
    "Read this staff message one fact at a time.",
    `${author} wrote: "${text}"`,
    ...calendarLine(hints),
    "",
    `For each day or shift ${author} mentions, write one object with kind, day and part. At most ${MAX_ITEMS} objects; [] if there is none.`,
    "kind is one of: cannot (not able to work), can (able to work), prefers (would like to)",
    "day is one of: mon, tue, wed, thu, fri, sat, sun, weekdays, weekend, any",
    "part is one of: morning (opening), evening (closing or night), all (the whole day)",
    "",
    'Shape: [{"kind":"cannot","day":"sat","part":"all"}]',
    "",
    "JSON:",
  ].join("\n");
}

/** A message's text on one line, cut to what one small job should read. */
export function flat(text: string, max = 400): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length <= max ? one : `${one.slice(0, max).trimEnd()}…`;
}

export type EyeWhy =
  | "condition"
  | "hedge"
  | "other"
  | "doubt"
  | "refused"
  | "disagree"
  | "unconfirmed"
  | "empty"
  | "moved";

export type ReadResult =
  /** `mentions`: the message names a day, a part of the day or the whole week, whatever its label says. */
  | { status: "chat"; label: Label; mentions: boolean }
  | { status: "ok"; label: Label; items: Reading }
  | { status: "eye"; label: Label; why: EyeWhy; detail: string; readings: Reading[] };

const quoted = (words: string[]) => words.map((word) => `"${word}"`).join(", ");
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** An engine that also keeps each call it made, so that the caller can report every attempt. */
function recording(engine: Engine) {
  const calls: Array<{ text: string; ms: number }> = [];
  const wrapped: Engine = {
    kind: engine.kind,
    label: engine.label,
    where: engine.where,
    adapter: engine.adapter,
    getStats: engine.getStats,
    subscribe: engine.subscribe,
    resetStats: engine.resetStats,
    run: async (request) => {
      const result = await engine.run(request);
      calls.push({ text: result.text, ms: result.ms });
      return result;
    },
  };
  return { engine: wrapped, calls };
}

/**
 * Reads one chat message: a label, then the form in two wordings. Nothing becomes a constraint
 * unless the label says availability, code found no hedge, condition or other person's name, both
 * forms passed `checkForm`, the form's yes, no and part of the day fit the words of the message,
 * and the two forms agree. Everything else goes to a person, with the reason.
 */
export async function readMessage(
  asks: Asks,
  message: ChatMessage,
  week: Week,
  hooks: RunHooks = {},
): Promise<ReadResult> {
  const text = flat(message.text);
  const hints = dateHints(text, week);
  const ground: Ground = { text, hints };
  const others = (hooks.people ?? []).filter((person) => person !== message.author);
  const flags = codeFlags(text, hints, others);
  const where = `line ${message.line}, ${message.author}`;
  const shown = `${message.author}: "${text}"`;
  const { signal } = hooks;

  // 1. The label.
  const labelRun = recording(asks.engine);
  const labelled = await asks.askChoice(labelRun.engine, {
    task: "label",
    system: LABEL_SYSTEM,
    prompt: labelPrompt(message.author, text),
    input: { author: message.author, text, hints },
    choices: LABELS,
    fallback: "unsure",
    maxOutputTokens: 16,
    ...(signal ? { signal } : {}),
  });
  labelRun.calls.forEach((call, index) => {
    const last = index === labelRun.calls.length - 1;
    const accepted = last && labelled.ok;
    hooks.onCall?.({
      label: `Label (${where})`,
      prompt: `${shown}\nOne of: ${LABELS.join(" | ")}`,
      reply: call.text,
      check: accepted
        ? `accepted: ${labelled.choice}`
        : last
          ? "refused: no label from the list, twice. Treated as unsure."
          : "refused: no label from the list. Asked again.",
      flagged: !accepted,
      ms: call.ms,
      line: message.line,
    });
  });
  const label = labelled.choice;
  if (label === "chit-chat") return { status: "chat", label, mentions: mentionsShifts(text, hints) };

  // 2. The form, once per wording.
  const form = async (wording: "a" | "b"): Promise<{ value: Reading | null; problem: string }> => {
    const run = recording(asks.engine);
    const problems: string[] = [];
    const outcome = await asks.askJson(run.engine, {
      task: "form",
      system: FORM_SYSTEM,
      prompt: formPrompt(message.author, text, hints, wording),
      input: { author: message.author, text, hints, wording },
      maxOutputTokens: 110,
      ...(signal ? { signal } : {}),
      check: (value) => {
        try {
          return checkForm(value, ground);
        } catch (error) {
          problems[run.calls.length - 1] = reason(error);
          throw error;
        }
      },
    });
    run.calls.forEach((call, index) => {
      const last = index === run.calls.length - 1;
      const accepted = last && outcome.value !== null;
      const problem = problems[index] ?? "The reply held no JSON.";
      hooks.onCall?.({
        label: `Form, ${wording === "a" ? "first" : "second"} wording (${where})`,
        prompt: `${shown}${hints.length ? `\n${calendarLine(hints)[0]!}` : ""}\nUp to ${MAX_ITEMS} items of day, part, kind`,
        reply: call.text,
        check: accepted
          ? `accepted: ${outcome.value!.length ? outcome.value!.map(itemLabel).join("; ") : "an empty form"}`
          : `refused: ${problem} ${last ? "Second refusal: left to a person." : "Asked again."}`,
        flagged: !accepted,
        ms: call.ms,
        line: message.line,
      });
    });
    return { value: outcome.value, problem: outcome.problem ?? problems[problems.length - 1] ?? "" };
  };

  const first = await form("a");
  if (first.value === null) {
    return {
      status: "eye",
      label,
      why: "refused",
      detail: `Code refused the model's form twice. ${first.problem}`,
      readings: [],
    };
  }
  const suggestion = first.value.length ? [first.value] : [];

  const conditions = flags.filter((flag) => flag.kind === "condition").map((flag) => flag.word);
  const hedges = flags.filter((flag) => flag.kind === "hedge").map((flag) => flag.word);
  const relative = flags.filter((flag) => flag.kind === "relative").map((flag) => flag.word);
  const outside = flags.filter((flag) => flag.kind === "outside").map((flag) => flag.word);
  if (conditions.length || label === "conditional") {
    return {
      status: "eye",
      label,
      why: "condition",
      detail: conditions.length
        ? `It depends on something: code found ${quoted(conditions)}.`
        : "The model labelled it conditional: it depends on something.",
      readings: suggestion,
    };
  }
  if (hedges.length || relative.length || outside.length || label === "unsure") {
    const parts: string[] = [];
    if (hedges.length) parts.push(`It is not certain: code found ${quoted(hedges)}.`);
    if (relative.length) {
      parts.push(`It says ${quoted(relative)}, which is counted from the day it was sent: it may not be in the planned week.`);
    }
    if (outside.length) parts.push(`It names a date outside the planned week: ${quoted(outside)}.`);
    if (!parts.length) {
      parts.push(labelled.ok ? "The model labelled it unsure." : "The model named no label from the list, twice.");
    }
    return { status: "eye", label, why: "hedge", detail: parts.join(" "), readings: suggestion };
  }
  const named = flags.filter((flag) => flag.kind === "other").map((flag) => flag.word);
  if (named.length) {
    return {
      status: "eye",
      label,
      why: "other",
      detail: `It names ${named.join(" and ")}, so it may be about them or depend on them. Code only knows who sent it: ${message.author}.`,
      readings: suggestion,
    };
  }
  const doubt = polarityDoubt(text, first.value) ?? partDoubt(text, first.value);
  if (doubt) {
    return {
      status: "eye",
      label,
      why: "doubt",
      detail: `${doubt} Code does not count a form that the words of the message do not back.`,
      readings: suggestion,
    };
  }

  const second = await form("b");
  if (second.value === null) {
    return {
      status: "eye",
      label,
      why: "unconfirmed",
      detail: `The second wording gave no usable form, so the first could not be confirmed. ${second.problem}`,
      readings: suggestion,
    };
  }
  if (!sameReading(first.value, second.value)) {
    return {
      status: "eye",
      label,
      why: "disagree",
      detail: "The same question in two wordings gave two different forms.",
      readings: [first.value, second.value].filter((reading) => reading.length > 0),
    };
  }
  if (first.value.length === 0) {
    return {
      status: "eye",
      label,
      why: "empty",
      detail: "The model called it availability, but found nothing to put in the form.",
      readings: [],
    };
  }
  return { status: "ok", label, items: first.value };
}

/** What an ask is about. `others`: the rest of the chat's people, whom the ask must not name. */
export type AskNeed = { to: string; day: Day; part: Part; short: number; others?: readonly string[] };

export const ASK_SYSTEM =
  "You write short, friendly chat messages for the person who plans a team's shifts. Two sentences at most. Never mention a time or any number.";

export function askPrompt(need: AskNeed): string {
  const when = `${DAY_NAME[need.day]} ${need.part}`;
  return [
    `Write a message to ${need.to}.`,
    `Ask whether ${need.to} could work the ${when} shift next week. It is ${need.short === 1 ? "one person" : "two people"} short.`,
    `Make it easy to say no. Use the name ${need.to} and the words "${when}".`,
    "Message:",
  ].join("\n");
}

const PART_SAID: Record<Part, RegExp> = {
  morning: /\bmornings?\b/i,
  evening: /\b(?:evenings?|nights?)\b/i,
};
const GREETING = /\bgood\s+(?:morning|afternoon|evening|night)\b/gi;
const BLANK = /\[[^\]]*\]|\{[^}]*\}|<[^>]*>|_{3,}|\b(?:your name|my name|name here)\b/i;
const CLOCK =
  /\b(?:three|four|five|six|seven|eight|nine|ten|eleven|twelve|noon|midday|midnight|o'?clock|half past|quarter (?:to|past)|hours?|minutes?|mins?)\b|\b(?:at|from|until|till|by|around|before|after)\s+(?:one|two)\b(?!\s+(?:person|people|more|of|seats?))/i;
const REWARD = /\b(?:pay|paid|payment|bonus|overtime|wages?|money|cash|tips?|double time|time and a half)\b|[$£€]/i;
const FROM_TODAY = /\b(?:today|tonight|tomorrow|yesterday)\b/i;

/**
 * The drafted ask, checked: it must name the person, the day and the part of the day, and name no
 * other day, no other part of the day and nobody else from the chat. It must hold no number, no
 * time in words, no pay or reward (the model was given none, so each would be invented), no blank
 * left to fill in and no "tomorrow", and stay short. Returns the clean text or throws an Error
 * that says what is wrong.
 */
export function checkAsk(text: string, need: AskNeed): string {
  const clean = text.replace(/\s+/g, " ").replace(/^["'“”\s]+|["'“”\s]+$/g, "").trim();
  if (clean.length < 20) throw new Error("It is too short to be an ask.");
  if (clean.length > 300) throw new Error("It is longer than 300 characters.");
  const blank = BLANK.exec(clean);
  if (blank) throw new Error(`It leaves a blank to fill in ("${blank[0]}").`);
  const name = nameWord(need.to, "iu");
  // The person's own name and a greeting are taken out before the rest is read: a person called Sun
  // is not a day, a contact saved as a phone number is not a time, "Good morning" is not a shift.
  const body = clean.replace(new RegExp(name.source, "giu"), " ").replace(GREETING, " ");
  const digits = /\d[\d:.,]*\s*(?:am|pm)?/i.exec(body);
  if (digits) throw new Error(`It contains a number ("${digits[0].trim()}"). No times or numbers are allowed.`);
  if (!name.test(clean)) throw new Error(`It does not use the name ${need.to}.`);
  const stranger = namedPeople(body, (need.others ?? []).filter((person) => person !== need.to))[0];
  if (stranger) throw new Error(`It names another person (${stranger}). Write to ${need.to} only.`);
  const named = new Set<Day>();
  for (const match of body.matchAll(DAY_WORD)) named.add(dayOfWord(match[1]!));
  if (!named.has(need.day)) throw new Error(`It does not say ${DAY_NAME[need.day]}.`);
  const other = [...named].find((day) => day !== need.day);
  if (other) throw new Error(`It names another day (${DAY_NAME[other]}).`);
  if (!PART_SAID[need.part].test(body)) throw new Error(`It does not say "${need.part}".`);
  const wrongPart = need.part === "morning" ? "evening" : "morning";
  if (PART_SAID[wrongPart].test(body)) throw new Error(`It says "${wrongPart}", and the shift is the ${need.part}.`);
  const sentences = clean.split(/[.!?]+(?:\s+|$)/).filter((piece) => piece.trim()).length;
  if (sentences > 3) throw new Error("It is longer than three sentences.");
  const clock = CLOCK.exec(body);
  if (clock) throw new Error(`It mentions a time or a length ("${clock[0]}"). Nobody gave one.`);
  const reward = REWARD.exec(body);
  if (reward) throw new Error(`It promises pay or a reward ("${reward[0]}"). Nobody offered one.`);
  const fromToday = FROM_TODAY.exec(body);
  if (fromToday) throw new Error(`It says "${fromToday[0]}", and the shift is next week.`);
  return clean;
}

/** The ask code writes itself when the model's draft fails twice. */
export function fallbackAsk(need: AskNeed): string {
  return `Hi ${need.to}, ${DAY_NAME[need.day]} ${need.part} next week is still ${
    need.short === 1 ? "one person" : "two people"
  } short. Could you take it? No problem at all if not.`;
}

export type AskDraft = {
  text: string;
  /** "code" when both drafts were refused and the fixed sentence was used. */
  by: "model" | "code";
  /** Each refused draft and why. */
  refused: Array<{ text: string; problem: string }>;
};

/** Drafts the ask: at most two tries, each checked by `checkAsk`, then code's own sentence. */
export async function draftAsk(
  engine: Engine,
  need: AskNeed,
  hooks: RunHooks & { onText?: (delta: string) => void; onRetry?: () => void } = {},
): Promise<AskDraft> {
  const refused: AskDraft["refused"] = [];
  const base = askPrompt(need);
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) hooks.onRetry?.();
    const last = refused[refused.length - 1];
    const result = await engine.run({
      task: "ask",
      system: ASK_SYSTEM,
      prompt: last ? `${base}\n\nYour last reply was not usable: ${last.problem} Write it again.` : base,
      input: need,
      maxOutputTokens: 80,
      temperature: 0.3,
      ...(hooks.onText ? { onText: hooks.onText } : {}),
      ...(hooks.signal ? { signal: hooks.signal } : {}),
    });
    const label = `Ask ${need.to} about ${DAY_NAME[need.day]} ${need.part}`;
    const prompt = `To ${need.to}: could you work ${DAY_NAME[need.day]} ${need.part}? Two sentences, no numbers.`;
    try {
      const text = checkAsk(result.text, need);
      hooks.onCall?.({
        label,
        prompt,
        reply: result.text,
        check:
          "accepted: names the person, the day and the part of the day; no other day or person, no digit, and none of code's listed words for a time or pay",
        flagged: false,
        ms: result.ms,
      });
      return { text, by: "model", refused };
    } catch (error) {
      const problem = reason(error);
      refused.push({ text: result.text, problem });
      hooks.onCall?.({
        label,
        prompt,
        reply: result.text,
        check: `refused: ${problem} ${attempt === 0 ? "Asked again." : "Second refusal: code wrote the ask itself."}`,
        flagged: true,
        ms: result.ms,
      });
    }
  }
  return { text: fallbackAsk(need), by: "code", refused };
}

// ---------- 7. Constraints ----------

export type Origin =
  /** Read by the model, passed every check. */
  | "model"
  /** A reading the model offered for a waiting message, accepted by the person using the page. */
  | "picked"
  /** Typed in by the person using the page. */
  | "hand"
  /** A possible "cannot" from a message still waiting for a person: it blocks until they decide. */
  | "held"
  /** A yes to one asked-for shift: it adds that shift and changes nothing else. */
  | "asked";

export type Constraint = FormItem & {
  id: string;
  person: string;
  /** The export line of the message it came from; 0 when it came from no message. */
  line: number;
  origin: Origin;
  on: boolean;
};

export function toConstraints(line: number, person: string, items: Reading, origin: Origin): Constraint[] {
  return items.map((item) => ({
    ...item,
    id: `${origin}:${line}:${person}:${itemKey(item)}`,
    person,
    line,
    origin,
    on: true,
  }));
}

/** A message that waits for a person, with the readings the model offered (none, one or two). */
export type PileItem = { line: number; person: string; why: EyeWhy; detail: string; readings: Reading[] };

/**
 * The safe side of every waiting message: each "cannot" that any of its readings holds. A possible
 * "can" is not counted until a person accepts it.
 */
export function heldBlocks(pile: readonly PileItem[]): Constraint[] {
  const out: Constraint[] = [];
  for (const item of pile) {
    const cannot = item.readings.flat().filter((entry) => entry.kind === "cannot");
    for (const constraint of toConstraints(item.line, item.person, cannot, "held")) {
      if (!out.some((other) => other.id === constraint.id)) out.push(constraint);
    }
  }
  return out;
}

/** The people whose waiting message may offer this shift ("can" or "prefers" in any reading). */
export function pendingOffers(pile: readonly PileItem[], shift: number): Set<string> {
  const out = new Set<string>();
  for (const item of pile) {
    if (item.readings.flat().some((entry) => entry.kind !== "cannot" && covers(entry, shift))) out.add(item.person);
  }
  return out;
}

/**
 * Words that may be a no for the whole week without naming a day: "can't next week", "I'm away",
 * "on holiday". A word list, English only. It keeps a person off the no-reply list; it decides
 * nothing else.
 */
const ABSENCE =
  /\b(?:can'?t|cannot|can not|won'?t|unable|unavailable|away|off|busy|holidays?|vacation|sick|ill|abroad|out of town|not (?:around|available|free|here|in)|count me out|(?:next|this|all|the whole) week|shifts?|rota)\b/i;

/**
 * True when a message may be about shifts, by code's word rules alone: it names a day, a date, a
 * part of the day or the whole week, or holds an absence word. Wide on purpose. It decides who did
 * NOT reply (a person wrongly kept off that list is merely not scheduled), and the page lists every
 * message for which it is true and which the model labelled chit-chat, so that a refusal with no
 * day in it ("can't next week") is not dropped unseen because of a wrong label.
 */
export function mayBeAboutShifts(text: string, week: Week): boolean {
  const one = flat(text).replace(/[’‘`]/g, "'");
  const hints = dateHints(one, week);
  return hints.length > 0 || mentionsShifts(one, hints) || ABSENCE.test(one);
}

/**
 * The people who did not reply at all, in chat order. A person is on this list only when all of
 * this holds: no constraint carries their name (read, accepted, typed in or a yes; switched on or
 * off), no message of theirs waits for a person, none of their messages is still unread, and none
 * of their messages may be about shifts by `mayBeAboutShifts`. So the author of "can't do Tuesday"
 * with a wrong "chit-chat" label is not a person who did not reply. The rule is a list of English
 * words, not understanding: a refusal it has no word for is not caught.
 *
 * The page only knows people who wrote in the chat: a group member with no message is not in
 * `people` and is never scheduled.
 */
export function noReplyPeople(input: {
  people: readonly string[];
  messages: readonly Pick<ChatMessage, "line" | "author" | "text">[];
  /** Every constraint, switched on or off. */
  constraints: readonly Pick<Constraint, "person">[];
  pile: readonly Pick<PileItem, "person">[];
  week: Week;
  /** The lines not read yet. */
  unread?: ReadonlySet<number>;
}): string[] {
  const { people, messages, constraints, pile, week, unread } = input;
  return people.filter((person) => {
    if (constraints.some((constraint) => constraint.person === person)) return false;
    if (pile.some((item) => item.person === person)) return false;
    return messages.every(
      (message) =>
        message.author !== person || (!unread?.has(message.line) && !mayBeAboutShifts(message.text, week)),
    );
  });
}

/**
 * Who did not reply (from `noReplyPeople`), and whether the visitor chose to schedule them anyway.
 * The default everywhere is `NOBODY`: nobody is scheduled without an answer.
 */
export type NoReply = { people: ReadonlySet<string>; schedule: boolean };
export const NOBODY: NoReply = { people: new Set<string>(), schedule: false };

export type Availability = {
  /**
   * cannot: a "cannot" covers the shift. offered: a "can" covers it. not-offered: the person listed
   * what they can do and this is not on the list. free: the person said only what they cannot do
   * or would like, and none of it rules this out. silent: nothing confirmed from this person.
   * no-reply: the person did not reply at all, and is not scheduled. unanswered: the person did not
   * reply at all and the visitor chose to schedule such people: open, with no message behind it.
   */
  status: "cannot" | "offered" | "not-offered" | "free" | "silent" | "no-reply" | "unanswered";
  /** The constraints behind the status. */
  sources: Constraint[];
  /** "cannot" constraints that an asked-for yes overrides. */
  overridden: Constraint[];
};

/**
 * May this person work this shift, and which constraints say so? The rules, in order: a yes to an
 * asked-for shift wins; then any "cannot"; then a "can" that covers the shift; a person who listed
 * shifts they can do is not placed outside that list; a person who only said what they cannot do
 * is free elsewhere; a person with nothing confirmed is not placed. A held "cannot" (from a
 * message that still waits for a person) blocks its shifts and opens none: it is not yet something
 * they said. A person on the no-reply list is placed only when `noReply.schedule` is true, and
 * only while no constraint of theirs is active.
 */
export function availabilityOf(
  person: string,
  shift: number,
  active: readonly Constraint[],
  noReply: NoReply = NOBODY,
): Availability {
  const mine = active.filter((constraint) => constraint.on && constraint.person === person);
  const here = mine.filter((constraint) => covers(constraint, shift));
  const blockers = here.filter((constraint) => constraint.kind === "cannot");
  const yes = here.filter((constraint) => constraint.origin === "asked");
  if (yes.length) return { status: "offered", sources: yes, overridden: blockers };
  if (blockers.length) return { status: "cannot", sources: blockers, overridden: [] };
  const offers = here.filter((constraint) => constraint.kind === "can");
  if (offers.length) return { status: "offered", sources: offers, overridden: [] };
  const said = mine.filter((constraint) => constraint.origin !== "asked" && constraint.origin !== "held");
  const list = said.filter((constraint) => constraint.kind === "can");
  if (list.length) return { status: "not-offered", sources: list, overridden: [] };
  if (said.length) return { status: "free", sources: said, overridden: [] };
  if (!mine.length && noReply.people.has(person)) {
    return { status: noReply.schedule ? "unanswered" : "no-reply", sources: [], overridden: [] };
  }
  return { status: "silent", sources: [], overridden: [] };
}

const isOpen = (availability: Availability) =>
  availability.status === "offered" || availability.status === "free" || availability.status === "unanswered";

/**
 * How a person answered: a list of shifts, only exceptions, only a yes the visitor recorded for
 * single shifts ("asked": those shifts are open to them and nothing else is), no reply at all, or
 * nothing confirmed; and how many shifts are open to them.
 */
export function summaryOf(
  person: string,
  active: readonly Constraint[],
  noReply: NoReply = NOBODY,
): { mode: "list" | "exceptions" | "asked" | "no-reply" | "silent"; open: number } {
  const all = active.filter((c) => c.on && c.person === person);
  const mine = all.filter((c) => c.origin !== "asked" && c.origin !== "held");
  let open = 0;
  for (let shift = 0; shift < SHIFT_COUNT; shift++) if (isOpen(availabilityOf(person, shift, active, noReply))) open += 1;
  const mode = mine.some((c) => c.kind === "can")
    ? "list"
    : mine.length
      ? "exceptions"
      : all.some((c) => c.origin === "asked")
        ? "asked"
        : !all.length && noReply.people.has(person)
          ? "no-reply"
          : "silent";
  return { mode, open };
}

/** A "can" that changes nothing, and the "cannot" constraints that cover every shift it offers. */
export type BlockedOffer = { can: Constraint; by: Constraint[] };

/**
 * A person's "can" constraints of which nothing is left, because "cannot" wins: each shift the
 * "can" offers is covered by a "cannot" of the same person (an earlier message, a held one, or one
 * added by hand). The page names them, so that a yes which has no effect is never a silent dead end.
 * A wide "can" with a narrow "cannot" inside it ("any shift, except Friday evening") is not listed.
 */
export function blockedOffers(person: string, active: readonly Constraint[]): BlockedOffer[] {
  const mine = active.filter((c) => c.on && c.person === person);
  const cannot = mine.filter((c) => c.kind === "cannot");
  const out: BlockedOffer[] = [];
  for (const can of mine) {
    if (can.kind !== "can" || can.origin === "asked") continue;
    const shifts = shiftsOf(can);
    if (!shifts.every((shift) => cannot.some((c) => covers(c, shift)))) continue;
    out.push({ can, by: cannot.filter((c) => shifts.some((shift) => covers(c, shift))) });
  }
  return out;
}

// ---------- 8. The solver ----------

const WEIGHT = { empty: 10_000, rest: 12, double: 8, unliked: 3 } as const;

export type RotaShift = Shift & { people: string[]; short: number };

export type RotaWarning = { kind: "rest" | "double"; person: string; first: number; second: number };

export type Rota = {
  shifts: RotaShift[];
  /** Shifts per person. */
  load: Record<string, number>;
  filled: number;
  seats: number;
  /** The most seats any arrangement could fill, proved by a max-flow pass. Always equals `filled`. */
  mostPossible: number;
  /** Soft rules the best arrangement still bends. */
  warnings: RotaWarning[];
  /** Assignments to a shift the person did not ask for, among people who stated a preference. */
  unliked: number;
  /** True when the search ended by itself: no arrangement scores better. False: best found in the budget. */
  proved: boolean;
  /** Search steps taken. */
  steps: number;
};

type Table = { open: boolean[][]; liked: boolean[][]; picky: boolean[] };

function tableOf(people: readonly string[], active: readonly Constraint[], noReply: NoReply): Table {
  const open = people.map((person) =>
    SHIFTS.map((shift) => isOpen(availabilityOf(person, shift.index, active, noReply))),
  );
  const liked = people.map((person) =>
    SHIFTS.map((shift) =>
      active.some((c) => c.on && c.person === person && c.kind === "prefers" && covers(c, shift.index)),
    ),
  );
  return { open, liked, picky: liked.map((row) => row.some(Boolean)) };
}

/** The most seats that can be filled at all (people limited to `cap` shifts): a small max flow. */
function maxFill(open: boolean[][], cap: number): number[][] {
  const count = open.length;
  const source = 0;
  const sink = count + SHIFT_COUNT + 1;
  const head: number[][] = Array.from({ length: sink + 1 }, () => []);
  const to: number[] = [];
  const left: number[] = [];
  const link = (from: number, target: number, room: number) => {
    head[from]!.push(to.length);
    to.push(target);
    left.push(room);
    head[target]!.push(to.length);
    to.push(from);
    left.push(0);
  };
  const seatEdges: Array<{ person: number; shift: number; edge: number }> = [];
  for (let person = 0; person < count; person++) link(source, 1 + person, cap);
  for (let person = 0; person < count; person++) {
    for (let shift = 0; shift < SHIFT_COUNT; shift++) {
      if (!open[person]![shift]) continue;
      seatEdges.push({ person, shift, edge: to.length });
      link(1 + person, 1 + count + shift, 1);
    }
  }
  for (let shift = 0; shift < SHIFT_COUNT; shift++) link(1 + count + shift, sink, SEATS);
  const push = (node: number, seen: boolean[]): boolean => {
    if (node === sink) return true;
    seen[node] = true;
    for (const edge of head[node]!) {
      const next = to[edge]!;
      if (left[edge]! > 0 && !seen[next] && push(next, seen)) {
        left[edge] = left[edge]! - 1;
        left[edge ^ 1] = left[edge ^ 1]! + 1;
        return true;
      }
    }
    return false;
  };
  while (push(source, new Array<boolean>(sink + 1).fill(false))) {
    // one more seat filled
  }
  const seats: number[][] = SHIFTS.map(() => []);
  for (const { person, shift, edge } of seatEdges) if (left[edge] === 0) seats[shift]!.push(person);
  return seats;
}

/** What adding `person` to `shift` costs, given who is already placed. Never negative. */
function stepCost(person: number, shift: number, seats: number[][], load: number[], table: Table): number {
  let cost = 2 * load[person]! + 1; // the growth of the sum of squares: an even spread costs least
  if (table.picky[person] && !table.liked[person]![shift]) cost += WEIGHT.unliked;
  if (seats[shift ^ 1]!.includes(person)) cost += WEIGHT.double;
  const evening = shift % 2 === 1;
  if (evening && shift + 1 < SHIFT_COUNT && seats[shift + 1]!.includes(person)) cost += WEIGHT.rest;
  if (!evening && shift > 0 && seats[shift - 1]!.includes(person)) cost += WEIGHT.rest;
  return cost;
}

function totalCost(seats: number[][], table: Table): number {
  const placed: number[][] = SHIFTS.map(() => []);
  const load = table.open.map(() => 0);
  let cost = 0;
  seats.forEach((people, shift) => {
    cost += (SEATS - people.length) * WEIGHT.empty;
    for (const person of people) {
      cost += stepCost(person, shift, placed, load, table);
      placed[shift]!.push(person);
      load[person] = load[person]! + 1;
    }
  });
  return cost;
}

/**
 * Fills the week. Hard rules, never broken: nobody on a shift a "cannot" covers, nobody outside the
 * list they gave, nobody with nothing confirmed, nobody twice on one shift, nobody above
 * `MAX_SHIFTS`. A person who did not reply at all is placed only when `noReply.schedule` is true;
 * by default (`NOBODY`) such a person gets no shift.
 * A max-flow pass first counts how many seats can be filled; then a bounded backtracking search
 * looks for the arrangement that fills as many and costs least: an even spread of shifts, no
 * evening followed by the next morning, no double shift, and the shifts people asked for.
 * When the search runs into `budget`, the result is the best found so far, not proved best
 * (`proved` is false). The same input always gives the same rota.
 */
export function solveWeek(
  people: readonly string[],
  active: readonly Constraint[],
  budget = 15_000,
  noReply: NoReply = NOBODY,
): Rota {
  const table = tableOf(people, active, noReply);
  const count = people.length;

  let best = maxFill(table.open, MAX_SHIFTS);
  const mostPossible = best.reduce((sum, seat) => sum + seat.length, 0);
  let bestCost = totalCost(best, table);

  const openCount = SHIFTS.map((shift) => table.open.filter((row) => row[shift.index]).length);
  const order = SHIFTS.map((shift) => shift.index).sort((a, b) => openCount[a]! - openCount[b]! || a - b);
  // From position k of `order` on: the seats the shifts can still fill, and the shifts open to each person.
  const fillable: number[] = new Array<number>(SHIFT_COUNT + 1).fill(0);
  const later: number[][] = Array.from({ length: SHIFT_COUNT + 1 }, () => people.map(() => 0));
  for (let k = SHIFT_COUNT - 1; k >= 0; k--) {
    const shift = order[k]!;
    fillable[k] = fillable[k + 1]! + Math.min(SEATS, openCount[shift]!);
    for (let person = 0; person < count; person++) {
      later[k]![person] = later[k + 1]![person]! + (table.open[person]![shift] ? 1 : 0);
    }
  }

  const seats: number[][] = SHIFTS.map(() => []);
  const load = people.map(() => 0);
  let steps = 0;
  let exhausted = false;

  /**
   * The least the shifts from position k on can still cost, whatever is chosen: the seats that
   * must stay empty, plus the most even way to hand out the rest (always to the person with the
   * fewest shifts who still has room).
   */
  const room: number[] = people.map(() => 0);
  const trial: number[] = people.map(() => 0);
  const floorAt = (k: number): number => {
    let total = 0;
    for (let person = 0; person < count; person++) {
      room[person] = Math.min(MAX_SHIFTS - load[person]!, later[k]![person]!);
      trial[person] = load[person]!;
      total += room[person]!;
    }
    const fill = Math.min(fillable[k]!, total);
    let cost = ((SHIFT_COUNT - k) * SEATS - fill) * WEIGHT.empty;
    for (let seat = 0; seat < fill; seat++) {
      let pick = -1;
      for (let person = 0; person < count; person++) {
        if (room[person]! > 0 && (pick < 0 || trial[person]! < trial[pick]!)) pick = person;
      }
      cost += 2 * trial[pick]! + 1;
      trial[pick] = trial[pick]! + 1;
      room[pick] = room[pick]! - 1;
    }
    return cost;
  };

  const search = (k: number, cost: number) => {
    if (k === SHIFT_COUNT) {
      if (cost < bestCost) {
        bestCost = cost;
        best = seats.map((seat) => [...seat]);
      }
      return;
    }
    if (cost + floorAt(k) >= bestCost) return;
    steps += 1;
    if (steps > budget) {
      exhausted = true;
      return;
    }
    const shift = order[k]!;
    const able: number[] = [];
    for (let person = 0; person < count; person++) {
      if (table.open[person]![shift] && load[person]! < MAX_SHIFTS) able.push(person);
    }
    const single = able.map((person) => stepCost(person, shift, seats, load, table));
    const options: Array<{ people: number[]; cost: number }> = [];
    for (let i = 0; i < able.length; i++) {
      for (let j = i + 1; j < able.length; j++) {
        options.push({ people: [able[i]!, able[j]!], cost: single[i]! + single[j]! });
      }
    }
    for (let i = 0; i < able.length; i++) options.push({ people: [able[i]!], cost: single[i]! + WEIGHT.empty });
    options.push({ people: [], cost: SEATS * WEIGHT.empty });
    options.sort((a, b) => a.cost - b.cost); // stable: ties keep the order of the people
    for (const option of options) {
      if (cost + option.cost >= bestCost) break;
      for (const person of option.people) {
        seats[shift]!.push(person);
        load[person] = load[person]! + 1;
      }
      search(k + 1, cost + option.cost);
      for (const person of option.people) load[person] = load[person]! - 1;
      seats[shift]!.length = 0;
      if (exhausted) return;
    }
  };
  search(0, 0);

  const shifts: RotaShift[] = SHIFTS.map((shift) => {
    const placed = [...best[shift.index]!].sort((a, b) => a - b).map((person) => people[person]!);
    return { ...shift, people: placed, short: SEATS - placed.length };
  });
  const loadOf: Record<string, number> = {};
  for (const person of people) loadOf[person] = 0;
  for (const shift of shifts) for (const person of shift.people) loadOf[person] = (loadOf[person] ?? 0) + 1;

  const warnings: RotaWarning[] = [];
  let unliked = 0;
  people.forEach((person, index) => {
    for (let day = 0; day < 7; day++) {
      const morning = shifts[day * 2]!.people.includes(person);
      const evening = shifts[day * 2 + 1]!.people.includes(person);
      if (morning && evening) warnings.push({ kind: "double", person, first: day * 2, second: day * 2 + 1 });
      if (evening && day < 6 && shifts[day * 2 + 2]!.people.includes(person)) {
        warnings.push({ kind: "rest", person, first: day * 2 + 1, second: day * 2 + 2 });
      }
    }
    if (table.picky[index]) {
      for (const shift of shifts) if (shift.people.includes(person) && !table.liked[index]![shift.index]) unliked += 1;
    }
  });

  const filled = shifts.reduce((sum, shift) => sum + shift.people.length, 0);
  return {
    shifts,
    load: loadOf,
    filled,
    seats: SHIFT_COUNT * SEATS,
    mostPossible,
    warnings,
    unliked,
    proved: !exhausted,
    steps,
  };
}

/**
 * The hard rules, checked again on a finished rota. This shares `availabilityOf` and the max-flow
 * count with `solveWeek`, and nothing of its search. It also counts again how many seats the
 * constraints allow and compares: a rota that fills fewer is reported, so the page's "the most these
 * constraints allow" is checked each time and not assumed. An empty list means nothing is broken.
 */
export function verifyRota(
  rota: Rota,
  people: readonly string[],
  active: readonly Constraint[],
  noReply: NoReply = NOBODY,
): string[] {
  const broken: string[] = [];
  const load = new Map<string, number>();
  for (const shift of rota.shifts) {
    const name = shiftName(shift.index);
    if (shift.people.length > SEATS) broken.push(`${name} has more than ${SEATS} people.`);
    if (new Set(shift.people).size !== shift.people.length) broken.push(`${name} has the same person twice.`);
    if (shift.short !== SEATS - shift.people.length) broken.push(`${name} miscounts its empty seats.`);
    for (const person of shift.people) {
      if (!people.includes(person)) broken.push(`${person} is not in the chat.`);
      const status = availabilityOf(person, shift.index, active, noReply).status;
      if (status === "cannot") broken.push(`${person} cannot work ${name}.`);
      if (status === "not-offered") broken.push(`${person} did not offer ${name}.`);
      if (status === "silent") broken.push(`${person} said nothing and is on ${name}.`);
      if (status === "no-reply") broken.push(`${person} did not reply and is on ${name}.`);
      load.set(person, (load.get(person) ?? 0) + 1);
    }
  }
  for (const [person, shifts] of load) {
    if (shifts > MAX_SHIFTS) broken.push(`${person} has ${shifts} shifts, above the limit of ${MAX_SHIFTS}.`);
  }
  const filled = rota.shifts.reduce((sum, shift) => sum + shift.people.length, 0);
  if (filled !== rota.filled) broken.push("The filled seats are miscounted.");
  const most = maxFill(tableOf(people, active, noReply).open, MAX_SHIFTS).reduce((sum, seat) => sum + seat.length, 0);
  if (filled < most) broken.push(`${filled} seats are filled, and the separate count says ${most} can be.`);
  return broken;
}

// ---------- 9. Why a cell is what it is ----------

/**
 * Why a shift is open to a person. offered: a "can" covers it. free: they said only what they
 * cannot do or would like, and none of it covers this shift. unanswered: they did not reply at all
 * and the visitor chose to schedule such people. Only "offered" has a message about the shift.
 */
export type Basis = "offered" | "free" | "unanswered";

export type PersonRow =
  | {
      person: string;
      status: "on";
      basis: Basis;
      sources: Constraint[];
      overridden: Constraint[];
      liked: boolean;
      warnings: RotaWarning[];
    }
  | { person: string; status: "cannot"; sources: Constraint[]; load: number }
  | { person: string; status: "not-offered"; sources: Constraint[]; load: number }
  /** Wrote something, and nothing of it is confirmed: not placed. */
  | { person: string; status: "silent"; load: number }
  /** Did not reply at all: not placed, because the visitor did not switch that on. */
  | { person: string; status: "no-reply"; load: number }
  | { person: string; status: "spare"; basis: Basis; sources: Constraint[]; load: number; atLimit: boolean };

const basisOf = (status: Availability["status"]): Basis =>
  status === "free" ? "free" : status === "unanswered" ? "unanswered" : "offered";

export type ShiftExplanation = {
  shift: RotaShift;
  /** One row per person in the chat, in chat order. */
  rows: PersonRow[];
  /** When the shift is short: who to ask, best first. Empty when the shift is full. */
  askOrder: string[];
};

/**
 * Every person against one shift: on it (and the constraints that allow it), ruled out (and the
 * constraints that rule them out), or free but not needed. When the shift is short, `askOrder`
 * ranks who to ask: first a person whose waiting message may already offer it, then people who
 * simply did not list it, then people with nothing confirmed or no reply, last people who said no;
 * within a group, people it would not cost a rest first, then the fewest shifts.
 */
export function explainShift(
  rota: Rota,
  index: number,
  people: readonly string[],
  active: readonly Constraint[],
  pending: ReadonlySet<string> = new Set(),
  noReply: NoReply = NOBODY,
): ShiftExplanation {
  const shift = rota.shifts[index];
  if (!shift) throw new Error(`There is no shift ${index}.`);
  const rows: PersonRow[] = people.map((person) => {
    const availability = availabilityOf(person, index, active, noReply);
    const load = rota.load[person] ?? 0;
    if (shift.people.includes(person)) {
      return {
        person,
        status: "on",
        basis: basisOf(availability.status),
        sources: availability.sources,
        overridden: availability.overridden,
        liked: active.some((c) => c.on && c.person === person && c.kind === "prefers" && covers(c, index)),
        warnings: rota.warnings.filter((w) => w.person === person && (w.first === index || w.second === index)),
      };
    }
    if (availability.status === "cannot") return { person, status: "cannot", sources: availability.sources, load };
    if (availability.status === "not-offered") {
      return { person, status: "not-offered", sources: availability.sources, load };
    }
    if (availability.status === "silent") return { person, status: "silent", load };
    if (availability.status === "no-reply") return { person, status: "no-reply", load };
    return {
      person,
      status: "spare",
      basis: basisOf(availability.status),
      sources: availability.sources,
      load,
      atLimit: load >= MAX_SHIFTS,
    };
  });

  let askOrder: string[] = [];
  if (shift.short > 0) {
    const onShift = (other: number, person: string) => rota.shifts[other]?.people.includes(person) ?? false;
    const strain = (person: string) => {
      const evening = index % 2 === 1;
      const twin = onShift(index ^ 1, person);
      const rest = evening ? onShift(index + 1, person) : index > 0 && onShift(index - 1, person);
      return twin || rest ? 1 : 0;
    };
    const group = (row: PersonRow) => {
      if (pending.has(row.person)) return 0;
      if (row.status === "not-offered") return 1;
      if (row.status === "silent" || row.status === "no-reply") return 2;
      if (row.status === "cannot") return row.sources.every((c) => c.origin === "held") ? 3 : 4;
      return 5;
    };
    askOrder = rows
      .filter((row) => row.status !== "on" && row.status !== "spare" && row.load < MAX_SHIFTS)
      .map((row, position) => ({ row, position }))
      .sort(
        (a, b) =>
          group(a.row) - group(b.row) ||
          strain(a.row.person) - strain(b.row.person) ||
          (rota.load[a.row.person] ?? 0) - (rota.load[b.row.person] ?? 0) ||
          a.position - b.position,
      )
      .map(({ row }) => row.person);
  }
  return { shift, rows, askOrder };
}

// ---------- 10. The page's words for what code knows ----------

/** The words for a placed name that no message of theirs asked for. Not "is available", not "agreed". */
export const NO_OBJECTION = "no objection found in the chat";

type OnRow = Extract<PersonRow, { status: "on" }>;

/** True when a constraint is about this very shift: a "can" or a "prefers" of the person covers it. */
export function isBacked(row: OnRow): boolean {
  return row.basis === "offered" || row.liked;
}

/**
 * Why a placed person is on the shift, in the page's words. Only a "can" or a "prefers" that covers
 * the shift is called a message, and only as "read as": the reading may be wrong. A name with no
 * message about this shift behind it (`isBacked` is false) reads "no objection found in the chat":
 * the page found nothing against it, which is not the person saying yes.
 */
export function placedBecause(row: OnRow): string {
  if (row.basis === "unanswered") {
    return `${NO_OBJECTION}. No reply about shifts from them, and you chose to schedule people who did not reply.`;
  }
  if (row.basis === "free") {
    return row.liked
      ? 'a "prefers" covers this shift. They gave only exceptions and wishes:'
      : `${NO_OBJECTION}. They gave only exceptions or wishes, and none of them covers this shift:`;
  }
  if (row.sources.some((source) => source.origin === "asked")) return "you recorded a yes for this shift:";
  if (row.sources.length && row.sources.every((source) => source.line === 0)) {
    return 'a "can" you added by hand covers this shift:';
  }
  return 'a message read as "can" covers this shift:';
}

/**
 * How the search ended, in the page's words. When it ran into its step limit the week shown is the
 * best found in the time allowed, not proved best, and the page says so in a full sentence.
 */
export function searchVerdict(rota: Pick<Rota, "proved" | "steps">): {
  value: "finished" | "best found";
  hint: string;
  /** The sentence the page shows when the search did not finish; null when it did. */
  note: string | null;
} {
  const count = (steps: number) => steps.toLocaleString("en");
  if (rota.proved) {
    return {
      value: "finished",
      hint: `no arrangement scores better by the solver's own scoring (${count(rota.steps)} steps)`,
      note: null,
    };
  }
  const limit = count(rota.steps - 1);
  return {
    value: "best found",
    hint: `in the time allowed (${limit} steps), not proved best`,
    note:
      `The search stopped at its limit of ${limit} steps. This week is the best found in the time allowed, not proved best: ` +
      "a week with a more even spread of shifts, or with fewer soft rules bent, may exist. " +
      "The count of seats filled comes from a separate pass and the hard rules are checked again after solving, " +
      "so neither depends on the search finishing.",
  };
}

/** Why a short shift is short: how many people each reason keeps off it. */
export type Gap = {
  shift: number;
  /** Empty seats. */
  short: number;
  /** People with a "cannot" for it from a counted constraint. */
  saidNo: number;
  /** People kept off it only by a held "cannot" from a message that waits for a person. */
  heldNo: number;
  /** People who listed the shifts they can do, without this one. */
  notListed: number;
  /** People who did not reply at all and are not scheduled. */
  noReply: number;
  /** People who wrote something, with nothing confirmed. */
  unconfirmed: number;
  /** People the shift is open to who already have `MAX_SHIFTS` shifts. */
  atLimit: number;
};

/** The reasons behind a short shift, counted from its explanation; null when the shift is full. */
export function gapOf(explained: ShiftExplanation): Gap | null {
  const { shift, rows } = explained;
  if (shift.short <= 0) return null;
  const gap: Gap = { shift: shift.index, short: shift.short, saidNo: 0, heldNo: 0, notListed: 0, noReply: 0, unconfirmed: 0, atLimit: 0 };
  for (const row of rows) {
    if (row.status === "cannot") {
      if (row.sources.every((source) => source.origin === "held")) gap.heldNo += 1;
      else gap.saidNo += 1;
    } else if (row.status === "not-offered") gap.notListed += 1;
    else if (row.status === "no-reply") gap.noReply += 1;
    else if (row.status === "silent") gap.unconfirmed += 1;
    else if (row.status === "spare" && row.atLimit) gap.atLimit += 1;
  }
  return gap;
}

/** 'Friday evening: 1 seat empty. 2 ruled out by a "cannot", 6 did not list it.' */
export function gapLine(gap: Gap): string {
  const parts: string[] = [];
  if (gap.saidNo) parts.push(`${gap.saidNo} ruled out by a "cannot"`);
  if (gap.heldNo) parts.push(`${gap.heldNo} held back by a message that waits for you`);
  if (gap.notListed) parts.push(`${gap.notListed} did not list it`);
  if (gap.noReply) parts.push(`${gap.noReply} did not reply and ${gap.noReply === 1 ? "is" : "are"} not scheduled`);
  if (gap.unconfirmed) parts.push(`${gap.unconfirmed} with nothing confirmed`);
  if (gap.atLimit) parts.push(`${gap.atLimit} already at the limit of ${MAX_SHIFTS} shifts`);
  const seats = gap.short === 1 ? "1 seat" : `${gap.short} seats`;
  return `${shiftName(gap.shift)}: ${seats} empty. ${parts.length ? `${parts.join(", ")}.` : "Nobody else wrote in the chat."}`;
}
