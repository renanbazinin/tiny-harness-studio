/**
 * The Paper Trail: every guarantee, as pure code. No React, no DOM, no clock ("today" is an
 * argument).
 *
 * The model does two small jobs per message: it picks one label from a short list, and it rewrites
 * a relevant message as one neutral sentence. Everything else is here:
 *
 *   - reading the export: dates, senders and the exact line numbers of every message, and saying
 *     whether day or month was read first, and whether that was the file's word, a guess or a choice;
 *   - skipping obvious chit-chat before any model call, and keeping what was skipped out of every prompt;
 *   - the list of labels a message may get, which depends on who wrote it;
 *   - checking the neutral sentence against the message (numbers, dates, person, strong words,
 *     names), and quoting the original when it fails twice;
 *   - checking that an entry's citation points at the real lines;
 *   - merging, numbering and counting: reports, promises, the longest silence after a report, and
 *     which entries stand behind each of those numbers.
 */
import { checkCitations } from "keyhole-harness";

// ---------------------------------------------------------------------------------------------
// Days and clock times. An export carries wall-clock times with no time zone, so none is used.
// ---------------------------------------------------------------------------------------------

export type Stamp = { y: number; mo: number; d: number; h: number; mi: number };

const DAY_MS = 86_400_000;
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** Whole days since 1 January 1970, for day arithmetic. */
export function dayNumber(at: Pick<Stamp, "y" | "mo" | "d">): number {
  return Math.floor(Date.UTC(at.y, at.mo - 1, at.d) / DAY_MS);
}

/** Minutes since 1 January 1970, for time arithmetic. */
export function minuteNumber(at: Stamp): number {
  return dayNumber(at) * 1440 + at.h * 60 + at.mi;
}

export function isRealDay(y: number, mo: number, d: number): boolean {
  if (!Number.isInteger(y) || !Number.isInteger(mo) || !Number.isInteger(d)) return false;
  if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const made = new Date(Date.UTC(y, mo - 1, d));
  return made.getUTCFullYear() === y && made.getUTCMonth() === mo - 1 && made.getUTCDate() === d;
}

/** "2026-12-19" as a stamp at 00:00. Throws on anything that is not a real day. */
export function parseDay(iso: string): Stamp {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  const y = Number(match?.[1]);
  const mo = Number(match?.[2]);
  const d = Number(match?.[3]);
  if (!match || !isRealDay(y, mo, d)) throw new Error(`"${iso}" is not a day (expected YYYY-MM-DD).`);
  return { y, mo, d, h: 0, mi: 0 };
}

/** "12 Nov 2025". */
export function formatDay(at: Pick<Stamp, "y" | "mo" | "d">): string {
  return `${at.d} ${MONTH_NAMES[at.mo - 1] ?? "?"} ${at.y}`;
}

/** "08:42". */
export function formatClock(at: Pick<Stamp, "h" | "mi">): string {
  return `${String(at.h).padStart(2, "0")}:${String(at.mi).padStart(2, "0")}`;
}

/** A length of time in plain words: "20 min", "5 h 10 min", "3 days 4 h". */
export function formatSpan(minutes: number): string {
  const whole = Math.max(0, Math.round(minutes));
  if (whole < 60) return `${whole} min`;
  const hours = Math.floor(whole / 60);
  if (hours < 24) {
    const rest = whole % 60;
    return rest ? `${hours} h ${rest} min` : `${hours} h`;
  }
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  const dayWord = days === 1 ? "day" : "days";
  return restHours ? `${days} ${dayWord} ${restHours} h` : `${days} ${dayWord}`;
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

// ---------------------------------------------------------------------------------------------
// Reading the export
// ---------------------------------------------------------------------------------------------

export type MessageKind = "text" | "media" | "deleted" | "system";

export type Message = {
  /** Its index in `Parsed.messages`. */
  id: number;
  /** The first and last line of the message in the file, counted from 1. */
  line: number;
  lastLine: number;
  at: Stamp;
  minutes: number;
  /** False for a diary entry that gives a day and no time. */
  hasTime: boolean;
  /** The name as the export wrote it; "" for a system line and for a diary entry. */
  sender: string;
  /** The message's own words (a message over several lines keeps its line breaks). */
  text: string;
  kind: MessageKind;
};

export type ExportFormat = "chat" | "diary" | "unknown";

/** The two ways to read "03/04/2026": day first (3 April) or month first (4 March). */
export type DayOrder = "dmy" | "mdy";

/** What the file's own dates say about the order of day and month. */
export type OrderEvidence = {
  /** Dates that are a real day only when read day first ("13/11/2025"). */
  dayFirst: number;
  /** Dates that are a real day only when read month first ("11/13/2025"). */
  monthFirst: number;
  /** Dates that are a real day either way ("03/04/2026"): they settle nothing. */
  either: number;
  /** Dates that give the year first ("2026-04-03") or name the month ("3 April 2026"): nothing to guess. */
  fixed: number;
};

export type Parsed = {
  format: ExportFormat;
  /**
   * How the dates were read. "ymd" only when every date gives the year first or names the month, so
   * that day and month cannot be mixed up.
   */
  dateOrder: DayOrder | "ymd";
  /**
   * True when the file has day/month dates, none of them settles which number is the day, and the
   * person has not chosen: day first is then a guess. Year-first dates beside them change nothing.
   */
  orderGuessed: boolean;
  /** True when the order was given to `parseExport` and the file has dates it applies to. */
  orderChosen: boolean;
  orderEvidence: OrderEvidence;
  /**
   * Lines that start like a dated message but are no real day in this reading ("13/11/2025" read
   * month first, "31/02/2026"). Each was read as an ordinary line, not as the start of a message.
   */
  unreadDates: number;
  /** The file's lines as they are; line N is `lines[N - 1]`. */
  lines: string[];
  messages: Message[];
  /** Who wrote, most messages first. Empty for a diary. */
  senders: Array<{ name: string; count: number }>;
  /** Lines before the first dated line: they belong to no message. */
  ignoredLines: number;
};

const INVISIBLE = /[‎‏‪-‮⁦-⁩﻿]/g;
const tidy = (line: string) => line.replace(INVISIBLE, "").replace(/[  ]/g, " ");

const DATE = String.raw`(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})`;
const CLOCK = String.raw`(\d{1,2})[:.](\d{2})(?:[:.]\d{2})?(?:\s*([AaPp])\.?\s?[Mm]\.?)?`;
/** Android: "12/11/2025, 08:42 - Name: text". */
const CHAT_DASH = new RegExp(String.raw`^${DATE},?\s+${CLOCK}\s+[-–]\s(.*)$`);
/** iPhone: "[12/11/2025, 08:42:10] Name: text". */
const CHAT_BRACKET = new RegExp(String.raw`^\[${DATE},?\s+${CLOCK}\]\s?(.*)$`);
const WEEKDAY = String.raw`(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+)?`;
/** After a diary date: an optional time, then the text on the same line, or nothing (the text follows below). */
const AFTER_DATE = String.raw`(?:,?\s+(\d{1,2})[:.](\d{2}))?(?:\s*[:–—-]?\s*$|\s*(?:[:–—-]\s*|\s+)(\S.*)$)`;
/** Diary: "Mon 07/09/2026: text" or "2026-09-07 - text", or the date alone on its line. */
const DIARY_NUMBERS = new RegExp(String.raw`^${WEEKDAY}${DATE}${AFTER_DATE}`, "i");
/** Diary: "7 September 2026: text". */
const DIARY_WORDS = new RegExp(
  String.raw`^${WEEKDAY}(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+(\d{4})${AFTER_DATE}`,
  "i",
);
const MEDIA = /^(?:<[^>]*(?:omitted|attached)[^>]*>|(?:image|video|audio|sticker|gif|document|contact card) omitted)$/i;
const DELETED = /^(?:this message was deleted|you deleted this message)\.?$/i;

type Head = { a: string; b: string; c: string; h: number; mi: number; hasTime: boolean; rest: string; chat: boolean };

function clockOf(hour: string | undefined, minute: string | undefined, half: string | undefined): { h: number; mi: number } | null {
  if (hour === undefined || minute === undefined) return null;
  let h = Number(hour);
  const mi = Number(minute);
  if (half) {
    const pm = half.toLowerCase() === "p";
    if (h < 1 || h > 12) return null;
    if (pm && h < 12) h += 12;
    if (!pm && h === 12) h = 0;
  }
  return h < 24 && mi < 60 ? { h, mi } : null;
}

function chatHead(line: string): Head | null {
  const match = CHAT_DASH.exec(line) ?? CHAT_BRACKET.exec(line);
  if (!match) return null;
  const clock = clockOf(match[4], match[5], match[6]);
  if (!clock) return null;
  return { a: match[1]!, b: match[2]!, c: match[3]!, ...clock, hasTime: true, rest: match[7] ?? "", chat: true };
}

function diaryHead(line: string): Head | null {
  const numbers = DIARY_NUMBERS.exec(line);
  if (numbers) {
    const clock = clockOf(numbers[4], numbers[5], undefined);
    return {
      a: numbers[1]!,
      b: numbers[2]!,
      c: numbers[3]!,
      h: clock?.h ?? 0,
      mi: clock?.mi ?? 0,
      hasTime: clock !== null,
      rest: numbers[6] ?? "",
      chat: false,
    };
  }
  const words = DIARY_WORDS.exec(line);
  if (!words) return null;
  const month = MONTH_NAMES.findIndex((name) => name.toLowerCase() === words[2]!.slice(0, 3).toLowerCase()) + 1;
  const clock = clockOf(words[4], words[5], undefined);
  // Written as year-month-day, so that the day order of the file does not matter for it.
  return {
    a: words[3]!,
    b: String(month),
    c: words[1]!,
    h: clock?.h ?? 0,
    mi: clock?.mi ?? 0,
    hasTime: clock !== null,
    rest: words[6] ?? "",
    chat: false,
  };
}

function dateOf(head: Head, order: Parsed["dateOrder"]): { y: number; mo: number; d: number } | null {
  let y: number;
  let mo: number;
  let d: number;
  if (head.a.length === 4) {
    y = Number(head.a);
    mo = Number(head.b);
    d = Number(head.c);
  } else {
    if (head.c.length !== 2 && head.c.length !== 4) return null;
    y = Number(head.c) + (head.c.length === 2 ? 2000 : 0);
    if (order === "mdy") {
      mo = Number(head.a);
      d = Number(head.b);
    } else {
      d = Number(head.a);
      mo = Number(head.b);
    }
  }
  return isRealDay(y, mo, d) ? { y, mo, d } : null;
}

/**
 * Reads a WhatsApp export (Android or iPhone layout, 24-hour or am/pm) or a dated diary. Every
 * message keeps the numbers of the lines it came from; nothing is reordered or dropped.
 *
 * Day and month: an export writes "03/04/2026" the way the phone was set, and the file does not say
 * which way that was. Code counts what the dates themselves allow (`orderEvidence`): a date that is
 * a real day only one way round settles it, and the reading with more such dates is used (day first
 * on a tie). When none settles it, day first is a guess and `orderGuessed` says so. `order` is the
 * person's own choice: it overrules both, for every date that does not give the year first.
 */
export function parseExport(source: string, order?: DayOrder): Parsed {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  const clean = lines.map(tidy);

  // First pass: which layout is it, and are the dates day-first or month-first?
  let chatHeads = 0;
  let chatWithSender = 0;
  let diaryHeads = 0;
  // Counted apart: in a chat, a line that only looks like a diary date is the inside of a message
  // ("11/13/2025" in a list of dates somebody typed), and must not decide how the chat's dates are read.
  const chatEvidence: OrderEvidence = { dayFirst: 0, monthFirst: 0, either: 0, fixed: 0 };
  const diaryEvidence: OrderEvidence = { dayFirst: 0, monthFirst: 0, either: 0, fixed: 0 };
  for (const line of clean) {
    const head = chatHead(line) ?? diaryHead(line);
    if (!head) continue;
    if (head.chat) {
      chatHeads += 1;
      if (/^[^:]{1,48}:(?:\s|$)/.test(head.rest)) chatWithSender += 1;
    } else {
      diaryHeads += 1;
    }
    const evidence = head.chat ? chatEvidence : diaryEvidence;
    const asDayFirst = dateOf(head, "dmy") !== null;
    if (head.a.length === 4) {
      if (asDayFirst) evidence.fixed += 1;
      continue;
    }
    const asMonthFirst = dateOf(head, "mdy") !== null;
    if (asDayFirst && asMonthFirst) evidence.either += 1;
    else if (asDayFirst) evidence.dayFirst += 1;
    else if (asMonthFirst) evidence.monthFirst += 1;
  }
  // A chat line also reads as a diary line, so a chat is told by its senders.
  const format: ExportFormat =
    chatWithSender > 0 && chatWithSender * 2 >= chatHeads ? "chat" : chatHeads + diaryHeads > 0 ? "diary" : "unknown";
  // The dates that start a message in this layout: a chat's own heads, or every dated line of a diary.
  const orderEvidence: OrderEvidence =
    format === "chat"
      ? chatEvidence
      : {
          dayFirst: chatEvidence.dayFirst + diaryEvidence.dayFirst,
          monthFirst: chatEvidence.monthFirst + diaryEvidence.monthFirst,
          either: chatEvidence.either + diaryEvidence.either,
          fixed: chatEvidence.fixed + diaryEvidence.fixed,
        };
  // Dates in which day and month could change places. Without any, there is no order to choose.
  const openDates = orderEvidence.dayFirst + orderEvidence.monthFirst + orderEvidence.either;
  const orderChosen = order !== undefined && openDates > 0;
  const detected: DayOrder = orderEvidence.monthFirst > orderEvidence.dayFirst ? "mdy" : "dmy";
  const dateOrder: Parsed["dateOrder"] = openDates > 0 ? (order ?? detected) : orderEvidence.fixed > 0 ? "ymd" : "dmy";
  const orderGuessed = !orderChosen && openDates > 0 && orderEvidence.dayFirst === 0 && orderEvidence.monthFirst === 0;

  const messages: Message[] = [];
  let ignoredLines = 0;
  let unreadDates = 0;
  let open: Message | null = null;
  const close = () => {
    if (!open) return;
    // Blank lines at the end of a message belong to the gap after it.
    const parts = open.text.split("\n");
    while (parts.length > 1 && parts[parts.length - 1]!.trim() === "") {
      parts.pop();
      open.lastLine -= 1;
    }
    open.text = parts.join("\n").trim();
    if (open.kind === "text") {
      if (MEDIA.test(open.text)) open.kind = "media";
      else if (DELETED.test(open.text)) open.kind = "deleted";
    }
    messages.push(open);
    open = null;
  };

  for (let index = 0; index < clean.length; index++) {
    const line = clean[index]!;
    const head = format === "chat" ? chatHead(line) : format === "diary" ? (diaryHead(line) ?? chatHead(line)) : null;
    const date = head ? dateOf(head, dateOrder) : null;
    if (!head || !date) {
      // Not the start of a message: the next line of the one before, or a line before the first.
      if (head) unreadDates += 1;
      const before = open as Message | null;
      if (before) {
        before.text += `\n${line}`;
        before.lastLine = index + 1;
      } else {
        ignoredLines += 1;
      }
      continue;
    }
    close();
    const at: Stamp = { ...date, h: head.h, mi: head.mi };
    let sender = "";
    let text = head.rest;
    let kind: MessageKind = "text";
    if (format === "chat") {
      const named = /^([^:]{1,48}):(?:\s(.*))?$/s.exec(head.rest);
      if (named) {
        sender = named[1]!.trim();
        text = named[2] ?? "";
      } else {
        kind = "system";
      }
    }
    open = {
      id: messages.length,
      line: index + 1,
      lastLine: index + 1,
      at,
      minutes: minuteNumber(at),
      hasTime: head.hasTime,
      sender,
      text,
      kind,
    };
  }
  close();

  const counts = new Map<string, number>();
  for (const message of messages) {
    if (message.sender) counts.set(message.sender, (counts.get(message.sender) ?? 0) + 1);
  }
  const senders = [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);

  return {
    format: messages.length > 0 ? format : "unknown",
    dateOrder,
    orderGuessed,
    orderChosen,
    orderEvidence,
    unreadDates,
    lines,
    messages,
    senders,
    ignoredLines,
  };
}

/** The reading of the dates in the page's words. */
export const DAY_ORDER_WORDS: Record<Parsed["dateOrder"], string> = {
  dmy: "day/month/year",
  mdy: "month/day/year",
  ymd: "year-month-day",
};

/**
 * How the dates were read and how sure that is, for the page and the print sheet: "Dates read as
 * day/month/year", then whether the file settled it, the person chose it, or code guessed. The page
 * puts its switch beside this.
 */
export function dateOrderNote(parsed: Parsed): string {
  const { dayFirst, monthFirst, either, fixed } = parsed.orderEvidence;
  if (parsed.dateOrder === "ymd") {
    return "Dates read as written: every date gives the year first or names the month, so day and month cannot be mixed up.";
  }
  const own = parsed.dateOrder === "dmy" ? dayFirst : monthFirst;
  const against = parsed.dateOrder === "dmy" ? monthFirst : dayFirst;
  const are = (count: number) => (count === 1 ? "is" : "are");
  const parts = [`Dates read as ${DAY_ORDER_WORDS[parsed.dateOrder]}:`];
  if (parsed.orderChosen) {
    parts.push("your choice.");
    if (against > 0) parts.push(`${plural(against, "date")} in the file ${are(against)} a real day only the other way round.`);
  } else if (parsed.orderGuessed) {
    parts.push(
      `a guess. In ${either === 1 ? "the one date that puts" : `all ${either} dates that put`} day and month before the year, both numbers are 12 or less, so the file does not say which is the day.`,
    );
  } else if (against > 0) {
    parts.push(
      `${plural(own, "date")} in the file ${are(own)} a real day only that way, and ${against} only the other way round. The file is mixed: the reading with more such dates is used, day first on a tie. Check the dates.`,
    );
  } else {
    parts.push(`${plural(own, "date")} in the file ${are(own)} a real day only that way.`);
  }
  if (fixed > 0) parts.push(`${plural(fixed, "date")} with the year first or the month in words ${are(fixed)} read as written.`);
  return parts.join(" ");
}

// ---------------------------------------------------------------------------------------------
// The disputes: a short, fixed list of labels each
// ---------------------------------------------------------------------------------------------

export type Side = "me" | "them";

/** What a label means to the counting code. */
export type Role = "report" | "promise" | "refusal" | "resolved" | "money" | "pressure" | "incident" | "irrelevant";

export type LabelDef = {
  /** The words the model answers with. */
  name: string;
  role: Role;
  /** Who can have written a message with this label. */
  by: Side | "either";
  /** One line for the model, and for the person. */
  hint: string;
};

export type DisputeId = "housing" | "work";

export type Dispute = {
  id: DisputeId;
  name: string;
  /** "a leak that was not repaired": goes into the model's instructions. */
  topic: string;
  /** How the two sides are called in a neutral sentence. */
  me: string;
  them: string;
  labels: readonly LabelDef[];
  /** A written message with one of these words goes to the model, whatever else it says. */
  keep: RegExp;
  /** A few of the words in `keep`, for telling the person what the filter looks for. */
  keepExamples: readonly string[];
  /** Another message and its neutral sentence, as a pattern for the model. Code refuses a reply that repeats it. */
  example: Record<Side, { message: string; sentence: string }>;
  /** The header's numbers, in order: a role and the words for its count. */
  counts: ReadonlyArray<{ role: Role; label: string }>;
  /** "after a report", "after asking about pay". */
  afterReport: string;
  reportWord: string;
};

export const DISPUTES: readonly Dispute[] = [
  {
    id: "housing",
    name: "Housing repair",
    topic: "a repair in a rented home",
    me: "Tenant",
    them: "Landlord",
    labels: [
      { name: "reported a problem", role: "report", by: "me", hint: "a fault or damage, or that it is still not fixed" },
      { name: "promised action", role: "promise", by: "them", hint: "says a visit or a repair will happen" },
      { name: "refused or blamed", role: "refusal", by: "them", hint: "says no, or blames the tenant" },
      { name: "repair done", role: "resolved", by: "either", hint: "says a repair was carried out" },
      { name: "payment", role: "money", by: "either", hint: "rent, deposit or other money" },
      { name: "pressure", role: "pressure", by: "either", hint: "a threat, a warning, or going to an authority" },
      { name: "irrelevant", role: "irrelevant", by: "either", hint: "none of these" },
    ],
    keep: /(?:£|\b(?:leak\w*|drip\w*|water|damp|mou?ld\w*|stain\w*|ceiling|roof\w*|plumb\w*|repair\w*|fix\w*|rent|deposit|pay\w*|paid|council|tribunal|landlord|tenan\w+|contract|evict\w*|inspect\w*|lawyer|solicitor|plaster|carpet|bucket|smell\w*|heating|boiler|broken)\b)/i,
    keepExamples: ["leak", "mould", "repair", "rent"],
    example: {
      me: { message: "Hi, the kitchen tap has no hot water again, this is a joke!", sentence: "Tenant reported that the kitchen tap had no hot water." },
      them: { message: "Ok ok, I will get a plumber to visit the flat.", sentence: "Landlord stated that a plumber would visit the flat." },
    },
    counts: [
      { role: "report", label: "Reports" },
      { role: "promise", label: "Promises" },
      { role: "refusal", label: "Refusals" },
      { role: "resolved", label: "Repairs done" },
    ],
    afterReport: "after a report",
    reportWord: "report",
  },
  {
    id: "work",
    name: "Unpaid overtime",
    topic: "extra hours at work that were not paid",
    me: "Employee",
    them: "Employer",
    labels: [
      { name: "worked extra hours", role: "incident", by: "me", hint: "time worked beyond the contract" },
      { name: "asked about pay", role: "report", by: "me", hint: "asked the employer about the hours or the pay" },
      { name: "promised to pay", role: "promise", by: "them", hint: "the employer says the pay will come" },
      { name: "refused or blamed", role: "refusal", by: "them", hint: "the employer says no, or blames the employee" },
      { name: "overtime paid", role: "resolved", by: "either", hint: "the extra hours were paid" },
      { name: "pressure", role: "pressure", by: "either", hint: "a threat or a warning" },
      { name: "irrelevant", role: "irrelevant", by: "either", hint: "none of these" },
    ],
    keep: /(?:£|\b(?:overtime|hours?|payslip\w*|pay|paid|payroll|shifts?|rota|break|stayed|worked|until|contract|approved|hr|clock\w*|unpaid|wages?|salary|manager|warning)\b)/i,
    keepExamples: ["overtime", "hours", "pay", "shift"],
    example: {
      me: { message: "Worked until 19:00 on the delivery again, I am so tired.", sentence: "Employee recorded that they worked until 19:00 on the delivery." },
      them: { message: "Fine, I will have the hours checked.", sentence: "Employer stated that the hours would be checked." },
    },
    counts: [
      { role: "incident", label: "Days with extra hours" },
      { role: "report", label: "Times asked about pay" },
      { role: "promise", label: "Promises" },
      { role: "refusal", label: "Refusals" },
      { role: "resolved", label: "Times paid" },
    ],
    afterReport: "after asking",
    reportWord: "question",
  },
];

export function disputeOf(id: DisputeId): Dispute {
  return DISPUTES.find((dispute) => dispute.id === id) ?? DISPUTES[0]!;
}

export function labelOf(dispute: Dispute, name: string): LabelDef | undefined {
  return dispute.labels.find((label) => label.name === name);
}

/**
 * The labels a message may get. In a chat, code knows who wrote each message, so a tenant's message
 * can never be "promised action": the model is not even offered it. A diary has one writer who
 * records both sides, so every label is open.
 */
export function allowedLabels(dispute: Dispute, side: Side, format: ExportFormat): LabelDef[] {
  if (format !== "chat") return [...dispute.labels];
  return dispute.labels.filter((label) => label.by === "either" || label.by === side);
}

// ---------------------------------------------------------------------------------------------
// The prefilter: obvious chit-chat never reaches the model
// ---------------------------------------------------------------------------------------------

export type SkipReason = "system" | "media" | "deleted" | "no-words" | "polite" | "small-talk";

/**
 * The reason for a skip, as the page lists it. Each says what the filter saw, not what the message
 * is: "No." is skipped for its polite words, and a line with "parcel" in it for that one word.
 */
export const SKIP_WORDS: Record<SkipReason, string> = {
  system: "System line",
  media: "Photo or file without text",
  deleted: "Deleted message",
  "no-words": "No words (an emoji, a full stop)",
  polite: "Only polite words (ok, yes, thanks, hello)",
  "small-talk": "With a small-talk word (parcel, bins, birthday)",
};

const POLITE = new Set(
  (
    "ok okay k yes yep yeah no sure fine great perfect lovely nice good super thanks thank thx you u too cheers hello hi hey " +
    "morning evening afternoon night bye goodbye see soon later welcome problem worries noted received got it very much so a " +
    "lot and the to for of dear mr mrs ms happy merry have day weekend alright all right sorry that is"
  ).split(" "),
);

/** The polite words that are also an answer: after a question about the dispute they go to the model. */
const ANSWER_WORDS = new Set("yes yep yeah no ok okay k sure fine alright sorry noted".split(" "));

const SMALL_TALK =
  /\b(?:parcels?|packages?|courier|delivery|postman|bins?|recycling|meter reading|park(?:s|ing|ed)?|merry christmas|happy (?:new year|easter|birthday|holidays?)|have a (?:nice|good|lovely|great) (?:day|weekend|evening|holiday|trip)|cat|football|pub|quiz|birthday|dentist|swimming|gym|lunch|dinner|mot)\b/i;

const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu) ?? [];

/**
 * Whether a message is skipped without a model call, and why. The rule leans towards the model: a
 * message with any word of the dispute goes through, and so does anything this cannot place.
 */
export function prefilter(message: Message, dispute: Dispute, names: ReadonlySet<string> = new Set()): SkipReason | null {
  if (message.kind === "system") return "system";
  if (message.kind === "media") return "media";
  if (message.kind === "deleted") return "deleted";
  const words = wordsOf(message.text);
  if (words.length === 0) return "no-words";
  if (dispute.keep.test(message.text)) return null;
  if (words.length <= 6 && words.every((word) => POLITE.has(word) || names.has(word))) return "polite";
  if (SMALL_TALK.test(message.text)) return "small-talk";
  return null;
}

export type Planned = { message: Message; side: Side; skip: SkipReason | null };

export type Plan = {
  rows: Planned[];
  /** The messages that go to the model, oldest first. */
  send: Planned[];
  skipped: Planned[];
  skipCounts: Array<{ reason: SkipReason; count: number }>;
};

/**
 * Whether a short polite message answers a question about the dispute: it holds a yes, a no or an
 * ok, and the message before it (photos and system lines aside) is from somebody else, asks
 * something, and has a word of the dispute. A bare "No." after "Will you repair the roof?" is a
 * refusal, not a greeting, so it is never skipped as one.
 */
export function answersDisputeQuestion(messages: readonly Message[], index: number, dispute: Dispute): boolean {
  const message = messages[index];
  if (!message || !wordsOf(message.text).some((word) => ANSWER_WORDS.has(word))) return false;
  for (let at = index - 1; at >= 0; at--) {
    const before = messages[at]!;
    if (before.kind !== "text") continue;
    return before.sender !== message.sender && before.text.includes("?") && dispute.keep.test(before.text);
  }
  return false;
}

/** The words of the senders' names: "Good morning Lena." is still only a greeting. */
function senderWords(parsed: Parsed): Set<string> {
  const names = new Set<string>();
  for (const sender of parsed.senders) for (const word of wordsOf(sender.name)) names.add(word);
  return names;
}

/**
 * Why the message at `index` is skipped without a model call, or null when it goes to the model.
 * The one rule for the whole file: the plan uses it, and so does the label job, which puts no
 * skipped message into a prompt.
 */
export function skipReasonAt(
  parsed: Parsed,
  index: number,
  dispute: Dispute,
  names: ReadonlySet<string> = senderWords(parsed),
): SkipReason | null {
  const message = parsed.messages[index];
  if (!message) return null;
  const skip = prefilter(message, dispute, names);
  return skip === "polite" && answersDisputeQuestion(parsed.messages, index, dispute) ? null : skip;
}

/** Sorts every message of the file into "skip" (with the reason) or "send to the model". */
export function planRun(parsed: Parsed, dispute: Dispute, me: string): Plan {
  const names = senderWords(parsed);
  const rows = parsed.messages.map((message, index): Planned => {
    const side: Side = parsed.format === "chat" && message.sender !== me ? "them" : "me";
    return { message, side, skip: skipReasonAt(parsed, index, dispute, names) };
  });
  const tally = new Map<SkipReason, number>();
  for (const row of rows) if (row.skip) tally.set(row.skip, (tally.get(row.skip) ?? 0) + 1);
  return {
    rows,
    send: rows.filter((row) => row.skip === null),
    skipped: rows.filter((row) => row.skip !== null),
    skipCounts: [...tally].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
  };
}

/**
 * A chat has two sides here: the person the timeline is for, and everybody else. With more than two
 * senders the page and the print sheet say so, in these words: a flatmate's or an agent's message is
 * read as the other side's. Null for a diary and for a chat of two.
 */
export function sidesNote(parsed: Parsed, dispute: Dispute, me: string): string | null {
  if (parsed.format !== "chat" || parsed.senders.length <= 2) return null;
  const others = parsed.senders.filter((sender) => sender.name !== me).map((sender) => sender.name);
  const named = others.length > 4 ? `${others.slice(0, 4).join(", ")} and ${others.length - 4} more` : others.join(", ");
  const them = dispute.them.toLowerCase();
  return (
    `This chat has ${parsed.senders.length} senders. Every message that is not from ${me} is read as the ${them}'s, ` +
    `whoever wrote it (${named}): it gets the ${them}'s labels, and its sentence starts with “${dispute.them}”.`
  );
}

// ---------------------------------------------------------------------------------------------
// The two jobs, as the model is asked
// ---------------------------------------------------------------------------------------------

function flat(text: string, max: number): string {
  const one = text.replace(/\s+/g, " ").trim();
  if (one.length <= max) return one;
  const cut = one.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${cut.slice(0, space > max * 0.6 ? space : max).trimEnd()}…`;
}

export type LabelInput = {
  text: string;
  side: Side;
  dispute: DisputeId;
  format: ExportFormat;
  /** The names of the labels this message may get. */
  allowed: string[];
};

export type LabelJob = {
  system: string;
  prompt: string;
  choices: string[];
  input: LabelInput;
  /** The ids of the earlier messages the prompt shows for context, oldest first: none, one or two. */
  context: number[];
};

const roleOf = (dispute: Dispute, side: Side) => (side === "me" ? dispute.me : dispute.them);

/** The most of a message the model is shown. A longer one is cut there, at a word. */
export const MODEL_TEXT_CHARS = 480;

/** How many of the messages that go to the model are longer than it is shown: it reads only their start. */
export function cutForModel(plan: Plan): number {
  return plan.send.filter((row) => row.message.text.replace(/\s+/g, " ").trim().length > MODEL_TEXT_CHARS).length;
}

/**
 * The label job for one message: the message, its list, and for context the two written messages
 * just before it. A message the filter skipped is left out of that context, so that "skipped" means
 * what the page says: it is put in no prompt, and with a server engine it is sent nowhere.
 */
export function labelJob(dispute: Dispute, parsed: Parsed, planned: Planned, me: string): LabelJob {
  const { message, side } = planned;
  const diary = parsed.format !== "chat";
  const labels = allowedLabels(dispute, side, parsed.format);
  const names = senderWords(parsed);
  const earlier: string[] = [];
  const context: number[] = [];
  let near = 0;
  for (let id = message.id - 1; id >= 0 && near < 2; id--) {
    const before = parsed.messages[id]!;
    if (before.kind !== "text") continue;
    near += 1;
    if (skipReasonAt(parsed, id, dispute, names) !== null) continue;
    const who = diary ? "Entry" : roleOf(dispute, before.sender === me ? "me" : "them");
    earlier.unshift(`${who}: ${flat(before.text, 110)}`);
    context.unshift(id);
  }
  const system = diary
    ? `You sort entries of a private diary kept by the ${dispute.me.toLowerCase()} for a timeline about ${dispute.topic}. Read the one entry and answer with one label from the list. Answer with the label only.`
    : `You sort chat messages between a ${dispute.me.toLowerCase()} and a ${dispute.them.toLowerCase()} for a timeline about ${dispute.topic}. Read the one message and answer with one label from the list. Answer with the label only.`;
  const prompt = [
    earlier.length ? `Earlier, for context only:\n${earlier.join("\n")}\n` : "",
    diary ? "Entry to label:" : `Message to label, written by the ${roleOf(dispute, side).toLowerCase()}:`,
    `"${flat(message.text, MODEL_TEXT_CHARS)}"`,
    "",
    "Labels:",
    ...labels.map((label) => `- ${label.name}: ${label.hint}`),
    "",
    "Answer with one label.",
  ]
    .filter((line, index) => index !== 0 || line !== "")
    .join("\n");
  return {
    system,
    prompt,
    choices: labels.map((label) => label.name),
    input: { text: message.text, side, dispute: dispute.id, format: parsed.format, allowed: labels.map((label) => label.name) },
    context,
  };
}

export type NeutralInput = {
  text: string;
  side: Side;
  dispute: DisputeId;
  format: ExportFormat;
  label: string;
  /** True on the second ask, after code refused the first sentence. */
  retry: boolean;
};

export type NeutralJob = { system: string; prompt: string; input: NeutralInput };

/** The sentence job. The model is never shown the message's date: the date column is code's. */
export function neutralJob(
  dispute: Dispute,
  format: ExportFormat,
  planned: Planned,
  label: string,
  problem?: string,
): NeutralJob {
  const { message, side } = planned;
  const diary = format !== "chat";
  const role = roleOf(dispute, side);
  const system =
    `You rewrite one ${diary ? "diary entry" : "chat message"} as one neutral sentence for a dated timeline of a dispute. ` +
    "Third person. Say only what it says: no opinions, no feelings, no strong words. " +
    "Copy every number, date and time exactly as written, and add none. One sentence, nothing else.";
  const kind = diary ? "Entry" : "Message";
  const example = dispute.example[side];
  const prompt = [
    `Example, on another ${kind.toLowerCase()}:`,
    `${kind}: "${example.message}"`,
    `Sentence: ${example.sentence}`,
    "",
    `Now this ${kind.toLowerCase()}:`,
    `Written by: the ${role.toLowerCase()}`,
    `Label: ${label}`,
    `${kind}: "${flat(message.text, MODEL_TEXT_CHARS)}"`,
    "",
    `Write the one sentence, in the ${kind.toLowerCase()}'s own words where you can. Start with "${role}".`,
    ...(problem ? ["", `Your last sentence was not usable: ${problem} Write the one sentence again.`] : []),
  ].join("\n");
  return {
    system,
    prompt,
    input: { text: message.text, side, dispute: dispute.id, format, label, retry: problem !== undefined },
  };
}

// ---------------------------------------------------------------------------------------------
// Checking the neutral sentence against the message
// ---------------------------------------------------------------------------------------------

/** A table's own entry for a word. A plain `table[word]` would also find "constructor", which every object has. */
function lookUp<T>(table: Record<string, T>, word: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(table, word) ? table[word] : undefined;
}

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
  thirteen: "13",
  fourteen: "14",
  fifteen: "15",
  sixteen: "16",
  seventeen: "17",
  eighteen: "18",
  nineteen: "19",
  twenty: "20",
  thirty: "30",
  forty: "40",
  fifty: "50",
  sixty: "60",
  seventy: "70",
  eighty: "80",
  ninety: "90",
  hundred: "100",
  thousand: "1000",
};

/** One written number, in a form that compares: "1,150" and "1150", "09:30" and "9.30". */
function canonicalNumber(written: string): string {
  let text = written;
  // Thousands: 1,150 or 12,400,000.
  if (/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(text)) text = text.replaceAll(",", "");
  // Pence that say nothing: 450.00 (not a time: 9.00 stays).
  text = text.replace(/^(\d{3,})\.00$/, "$1");
  return text
    .split(/[.,:/-]/)
    .map((group) => group.replace(/^0+(?=\d)/, ""))
    .join("|");
}

/** Words that order. In a sentence each needs the same word, or its number, in the message. */
const ORDINAL_WORDS: Record<string, string> = {
  first: "1",
  second: "2",
  third: "3",
  fourth: "4",
  fifth: "5",
  sixth: "6",
  seventh: "7",
  eighth: "8",
  ninth: "9",
  tenth: "10",
  eleventh: "11",
  twelfth: "12",
  thirteenth: "13",
  fourteenth: "14",
  fifteenth: "15",
  sixteenth: "16",
  seventeenth: "17",
  eighteenth: "18",
  nineteenth: "19",
  twentieth: "20",
  thirtieth: "30",
  hundredth: "100",
};

/**
 * Other words that count or say how often, and what in the message backs each: one of these words,
 * or one of these numbers. "It leaked again" must not come back as "it leaked repeatedly", and "no
 * answer for a week" must not come back as "never answered".
 */
const COUNT_WORDS: Record<string, readonly string[]> = {
  zero: ["zero", "0", "no", "none", "nothing"],
  one: ["one", "1", "a", "an", "once", "single"],
  both: ["both", "2"],
  several: ["several"],
  multiple: ["multiple"],
  numerous: ["numerous"],
  many: ["many"],
  repeatedly: ["repeatedly"],
  constantly: ["constantly"],
  always: ["always"],
  never: ["never"],
  every: ["every", "each"],
  twice: ["twice", "2", "double"],
  thrice: ["thrice", "3"],
  couple: ["couple", "2"],
  double: ["double", "twice"],
  triple: ["triple"],
  half: ["half"],
  quarter: ["quarter"],
  dozen: ["dozen", "12"],
  dozens: ["dozens"],
  hundreds: ["hundreds"],
  thousands: ["thousands"],
  million: ["million"],
  millions: ["millions"],
  billion: ["billion"],
};

const NOT_A_COUNT_BEFORE_ONE = /\b(?:no|any|every|some|each|the|this|that|which|another)\s+$/i;

/** Lengths of time. "three weeks" must not come back as "three months". */
const TIME_UNITS: Record<string, string> = {
  minute: "minute",
  minutes: "minute",
  min: "minute",
  mins: "minute",
  hour: "hour",
  hours: "hour",
  hrs: "hour",
  day: "day",
  days: "day",
  week: "week",
  weeks: "week",
  wk: "week",
  wks: "week",
  weekend: "weekend",
  weekends: "weekend",
  fortnight: "fortnight",
  fortnights: "fortnight",
  month: "month",
  months: "month",
  year: "year",
  years: "year",
  yr: "year",
  yrs: "year",
  daily: "daily",
  weekly: "weekly",
  monthly: "monthly",
  yearly: "yearly",
  annual: "yearly",
  annually: "yearly",
};

export type NumberHit = { written: string; key: string };

/** Every number in a text: digits (with their separators) and the number words two to thousand. */
export function numbersIn(text: string): NumberHit[] {
  const hits: NumberHit[] = [];
  for (const match of text.matchAll(/\d+(?:[.,:/-]\d+)*/g)) {
    hits.push({ written: match[0], key: canonicalNumber(match[0]) });
  }
  for (const match of text.matchAll(/[A-Za-z]+/g)) {
    const key = lookUp(NUMBER_WORDS, match[0].toLowerCase());
    if (key) hits.push({ written: match[0], key });
  }
  return hits;
}

/** The numbers a sentence may use for a source: each one whole, and the parts of a date or a reference. */
function numberKeysOf(source: string): Set<string> {
  const keys = new Set<string>();
  for (const hit of numbersIn(source)) {
    keys.add(hit.key);
    // "18/12/2025" or "EH-2026-0417": a part may stand alone. Not so for a time or a decimal.
    if (/^\d+(?:[/-]\d+)+$/.test(hit.written)) for (const part of hit.key.split("|")) keys.add(part);
  }
  return keys;
}

const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const MONTHS_LONG = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
const RELATIVE_DAYS = ["today", "tonight", "tomorrow", "yesterday"];

export type DayWord = { written: string; key: string };

/** Short forms of a weekday or a month that are also everyday words: "sat down", "the sun", "to wed", "to mar". */
const EVERYDAY_SHORT = new Set(["sat", "sun", "wed", "mar"]);

/**
 * The day words of a text: weekdays, months, and today, tomorrow, yesterday. `strict` is for the
 * model's sentence: a word that is also an everyday word ("may", "march", "sat", "sun") counts only
 * with a capital. Every other form counts however it is written, "dec" and "fri" included. Without
 * `strict` (the source), every form counts.
 */
export function dayWordsIn(text: string, strict: boolean): DayWord[] {
  const hits: DayWord[] = [];
  for (const match of text.matchAll(/[A-Za-z]+/g)) {
    const written = match[0];
    const lower = written.toLowerCase();
    const capital = written[0] !== written[0]!.toLowerCase();
    if (RELATIVE_DAYS.includes(lower)) {
      hits.push({ written, key: lower });
      continue;
    }
    // "Fridays" is Friday.
    const single = lower.length > 6 && lower.endsWith("s") ? lower.slice(0, -1) : lower;
    const weekday = WEEKDAYS.find((day) => day === single || (lower.length >= 3 && lower.length <= 5 && day.startsWith(lower)));
    if (weekday) {
      if (!strict || capital || !EVERYDAY_SHORT.has(lower)) hits.push({ written, key: weekday });
      continue;
    }
    const month = MONTHS_LONG.find(
      (name) => name === lower || (lower.length === 3 && name.startsWith(lower)) || (lower === "sept" && name === "september"),
    );
    if (month) {
      // The two months that are also everyday words, and "mar", count only with a capital.
      const everyday = lower === "may" || lower === "march" || EVERYDAY_SHORT.has(lower);
      if (!strict || !everyday || capital) hits.push({ written, key: month });
    }
  }
  return hits;
}

/**
 * Words that judge. A neutral sentence carries none of them, whether or not the message did. It is
 * a fixed list, not an understanding of tone: a judging word that is not here gets through.
 */
export const JUDGEMENT_WORDS: readonly string[] = [
  "dreadful",
  "filthy",
  "rude",
  "nasty",
  "careless",
  "selfish",
  "cruel",
  "dishonest",
  "irresponsible",
  "absurd",
  "inexcusable",
  "unbelievable",
  "vile",
  "atrocious",
  "shameless",
  "heartless",
  "slumlord",
  "crook",
  "disgusting",
  "disgraceful",
  "appalling",
  "outrageous",
  "ridiculous",
  "pathetic",
  "useless",
  "lazy",
  "liar",
  "lying",
  "lied",
  "shameful",
  "terrible",
  "awful",
  "horrible",
  "horrendous",
  "unacceptable",
  "incompetent",
  "negligent",
  "greedy",
  "stupid",
  "idiot",
  "nightmare",
  "scandalous",
  "shocking",
  "obviously",
  "clearly",
  "blatantly",
  "deliberately",
  "unfortunately",
  "sadly",
  "frankly",
  "honestly",
];

const NOT_A_SENTENCE_END = /(?:\b(?:Mr|Mrs|Ms|Dr|St|No|approx|etc|vs)|\b[A-Za-z])\.$/;

/** The first sentence of a text, and whether more followed it. "Mr." and "9.30" end nothing. */
export function firstSentence(text: string): { sentence: string; more: boolean } {
  for (let index = 0; index < text.length; index++) {
    const ch = text[index]!;
    if (ch !== "." && ch !== "!" && ch !== "?") continue;
    let end = index + 1;
    while (end < text.length && /["”’')\]]/.test(text[end]!)) end += 1;
    const rest = text.slice(end);
    if (rest.trim() === "") return { sentence: text.slice(0, end).trim(), more: false };
    if (!/^\s+["“‘(]?[A-Z]/.test(rest)) continue;
    if (ch === "." && NOT_A_SENTENCE_END.test(text.slice(0, index + 1))) continue;
    return { sentence: text.slice(0, end).trim(), more: true };
  }
  return { sentence: text.trim(), more: false };
}

/** A reply as a model sends it, down to the sentence itself: no fence, no "Sentence:", no quotes. */
export function cleanReply(reply: string): string {
  const lines = reply
    .replace(/```[a-z]*/gi, "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  let text = lines[0] ?? "";
  // "Here is the sentence:" on a line of its own, with the sentence on the next.
  if (/:$/.test(text) && lines[1]) text = lines[1];
  text = text
    .replace(/^(?:[-*•>]\s+|\d+[.)]\s+)/, "")
    .replace(/^(?:neutral sentence|sentence|answer|rewrite|output)\s*:\s*/i, "")
    .replace(/\*\*/g, "")
    .trim();
  const quoted = /^["“'‘](.*)["”'’]$/s.exec(text);
  if (quoted) text = quoted[1]!.trim();
  return text;
}

export const MAX_SENTENCE_WORDS = 34;

export type NeutralProblem =
  | "empty"
  | "question"
  | "long"
  | "person"
  | "role"
  | "number"
  | "day"
  | "unit"
  | "negation"
  | "judgement"
  | "name"
  | "example"
  | "ungrounded";

export type NeutralCheck =
  | {
      ok: true;
      sentence: string;
      /** True when the model wrote more than one sentence and code kept the first. */
      trimmed: boolean;
      /** The numbers and day words code found in the sentence, each one also in the message. */
      confirmed: string[];
    }
  | { ok: false; code: NeutralProblem; problem: string; sentence: string };

export type NeutralOptions = {
  /** The role of the message's writer ("Tenant"). The sentence must start with it. */
  role?: string;
  /** The pattern sentences the prompt showed. A reply that repeats one is not about this message. */
  examples?: readonly string[];
};

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A sentence that opens with the role as its subject: "Tenant reported…", "The tenant stated…".
 * "Tenants…" does not, and neither does "Tenant's landlord refused…", which speaks about the other side.
 */
const startsWithRole = (role: string) => new RegExp(String.raw`^["“‘(]?(?:the\s+)?${escapeRegExp(role)}(?![\p{L}\p{N}'’])`, "iu");

/** "Here is the sentence: Tenant reported…" down to "Tenant reported…". Only a short lead-in that ends in a colon is cut. */
function dropLeadIn(text: string, role: string): string {
  const starts = startsWithRole(role);
  if (starts.test(text)) return text;
  const later = new RegExp(String.raw`:\s+["“‘]?((?:the\s+)?${escapeRegExp(role)})(?![\p{L}\p{N}'’])`, "iu").exec(text);
  if (!later) return text;
  const leadIn = text.slice(0, later.index);
  if (wordsOf(leadIn).length > 12) return text;
  return text.slice(later.index + later[0].length - later[1]!.length);
}

/** Words that carry nothing of their own: they are not counted when code asks whose words a sentence uses. */
const FILLER = new Set(
  (
    "the a an and or but that this these those there here it its is are was were be been being has have had having do does " +
    "did done will would can could shall should may might must not no nor so than then too very of in on at to from by for " +
    "with about into onto over under after before since until during between through against without within also both each " +
    "any all some such only own same other another more most less least few much many they them their theirs he him his she " +
    "her hers who whom whose which what when where why how if because as while"
  ).split(" "),
);

/** The frame of a neutral sentence ("Tenant reported that…"): set aside too, unless the sentence has nothing else. */
const FRAME = new Set(
  (
    "said says say stated states reported reports recorded records wrote writes written noted notes mentioned informed told " +
    "asked asks added replied confirmed claimed explained message messages entry"
  ).split(" "),
);

/** A sentence that says no. */
const NEGATES = /\b(?:not|no|never|nobody|nothing|none|neither|nor|cannot)\b|n['’]t\b/i;
/** A message that says no somewhere, in any of the ways a rewrite could fairly turn into "not". */
const SOURCE_NEGATES =
  /\b(?:not|no|never|nobody|nothing|none|neither|nor|cannot|without|nowhere|off|stopp?ed|fail\w*|refus\w*|lack\w*|missing|unpaid|unusable|broken)\b|n['’]t\b/i;

/** "leak" and "leaking", "drip" and "dripped": the same word for the purpose of asking whose words these are. */
function sameStem(a: string, b: string): boolean {
  if (a === b) return true;
  const shorter = Math.min(a.length, b.length);
  if (shorter < 4) return false;
  const need = Math.min(shorter, 5);
  return a.slice(0, need) === b.slice(0, need);
}

/**
 * Checks the model's neutral sentence against the message it rewrites. It passes only when:
 *   - it is a statement of at most 34 words (a second sentence is cut off, not trusted);
 *   - it is in the third person: no I, me, my, we, our, you, your;
 *   - it starts with the role of the message's writer as its subject, when `options.role` gives
 *     it: a tenant's message never comes back as "Landlord stated…" or "Tenant's landlord refused…";
 *   - every number in it is in the message ("1,150" and "1150" are the same number, so are "three"
 *     and "3"; a digit of another script must be in the message as written), and so is every
 *     listed word that counts, orders or says how often ("twice", "fourth", "never"), every
 *     weekday, month, "today", "tomorrow" and "yesterday", and every length of time ("weeks",
 *     "months");
 *   - it says "not", "no" or "never" only when the message says no somewhere too;
 *   - it carries no judging word of the list, even one the message itself used;
 *   - it has no capitalised word (a name, an acronym) the message does not have;
 *   - it is not the example the prompt showed, and at least half of the words that carry it
 *     (fillers aside, confirmed numbers included) are the message's own.
 * `roles` are the words for the two sides, which need not be in the message.
 *
 * What this cannot check is the meaning: a sentence built from the message's own words can still
 * turn it around ("did not work" into "worked"). The page says so, and shows the original beside it.
 */
export function checkNeutral(reply: string, source: string, roles: readonly string[], options: NeutralOptions = {}): NeutralCheck {
  let cleaned = cleanReply(reply);
  if (options.role) cleaned = dropLeadIn(cleaned, options.role);
  const first = firstSentence(cleaned);
  let sentence = first.sentence.replace(/\s+/g, " ").trim();
  const fail = (code: NeutralProblem, problem: string): NeutralCheck => ({ ok: false, code, problem, sentence });

  if (!/[\p{L}]/u.test(sentence)) return fail("empty", "It held no sentence.");
  if (sentence.endsWith("?")) return fail("question", "It is a question, not a statement.");
  if (!/[.!]["”’')\]]*$/.test(sentence)) sentence += ".";

  const words = sentence.match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu) ?? [];
  if (words.length > MAX_SENTENCE_WORDS) {
    return fail("long", `It has ${words.length} words; the limit is ${MAX_SENTENCE_WORDS}.`);
  }

  const person =
    /(?<![\p{L}\p{N}])[Ii](?:['’](?:m|ve|ll|d))?(?![\p{L}\p{N}'’])/u.exec(sentence) ??
    /\b(?:me|my|mine|myself|we|us|our|ours|ourselves|you|your|yours|yourself|yourselves)\b/i.exec(sentence);
  if (person) return fail("person", `It is not in the third person: it says "${person[0]}".`);

  if (options.role && !startsWithRole(options.role).test(sentence)) {
    return fail("role", `It does not start with "${options.role}".`);
  }

  // The example of the prompt, copied back: a common slip of a small model, and a sentence that
  // reads well on a message it has nothing to do with.
  const said = wordsOf(sentence).join(" ");
  if (options.examples?.some((example) => wordsOf(example).join(" ") === said)) {
    return fail("example", "It repeats the example, not this message.");
  }

  const sourceWords = new Set(wordsOf(source).map((word) => word.replace(/['’]s$/, "")));
  const allowedNumbers = numberKeysOf(source);
  const confirmed: string[] = [];
  // Digits of another script ("７", "٧") and signs such as "½" are numbers the comparison below
  // cannot read. One that is not in the message as written is refused, not let through unread.
  for (const run of sentence.match(/\p{N}*[^\P{N}0-9]\p{N}*/gu) ?? []) {
    if (!source.includes(run)) return fail("number", `The number ${run} is not in the message.`);
  }
  const numberHits = numbersIn(sentence);
  for (const hit of numberHits) {
    if (!allowedNumbers.has(hit.key)) return fail("number", `The number ${hit.written} is not in the message.`);
    if (!confirmed.includes(hit.written)) confirmed.push(hit.written);
  }
  const backed = (backers: readonly string[]) => backers.some((backer) => sourceWords.has(backer) || allowedNumbers.has(backer));
  for (const match of sentence.matchAll(/[A-Za-z]+/g)) {
    const written = match[0];
    const lower = written.toLowerCase();
    const ordinal = lookUp(ORDINAL_WORDS, lower);
    const backers = ordinal ? [lower, ordinal] : lookUp(COUNT_WORDS, lower);
    if (!backers) continue;
    // "no one came", "the one in the bedroom": not a count.
    if (lower === "one" && NOT_A_COUNT_BEFORE_ONE.test(sentence.slice(0, match.index))) continue;
    if (!backed(backers)) return fail("number", `"${written}" is not in the message.`);
    if (ordinal && !confirmed.includes(written)) confirmed.push(written);
  }

  const sourceDays = new Set(dayWordsIn(source, false).map((hit) => hit.key));
  for (const hit of dayWordsIn(sentence, true)) {
    if (!sourceDays.has(hit.key)) return fail("day", `"${hit.written}" is not in the message.`);
    if (!confirmed.includes(hit.written)) confirmed.push(hit.written);
  }

  const sourceUnits = new Set<string>();
  for (const word of sourceWords) {
    const unit = lookUp(TIME_UNITS, word);
    if (unit) sourceUnits.add(unit);
  }
  for (const match of sentence.matchAll(/[A-Za-z]+/g)) {
    const unit = lookUp(TIME_UNITS, match[0].toLowerCase());
    if (unit && !sourceUnits.has(unit)) return fail("unit", `"${match[0]}" is a length of time the message does not give.`);
  }

  // "I will come" must not come back as "will not come". The other direction (a "not" that went
  // missing) cannot be told from a sentence about another part of the message, so it is not checked.
  const negation = NEGATES.exec(sentence);
  if (negation && !SOURCE_NEGATES.test(source)) {
    return fail("negation", `It says "${negation[0]}", and the message says no such thing.`);
  }

  const lowerWords = new Set(words.map((word) => word.toLowerCase()));
  const judging = JUDGEMENT_WORDS.find((word) => lowerWords.has(word));
  if (judging) return fail("judgement", `It carries a judging word: "${judging}".`);

  const roleWords = new Set(roles.flatMap((role) => wordsOf(role)));
  // Every word that starts with a capital: a name, an acronym ("HR"), a place.
  const capitals = [...sentence.matchAll(/(?<![\p{L}\p{N}])\p{Lu}[\p{L}]*(?:['’]s)?(?![\p{L}\p{N}])/gu)];
  for (const match of capitals) {
    if (match.index === 0 || /^["“‘(]$/.test(sentence.slice(0, match.index).trim())) continue;
    const word = match[0].replace(/['’]s$/, "");
    const lower = word.toLowerCase();
    if (roleWords.has(lower) || sourceWords.has(lower)) continue;
    // Day words were settled above.
    if (dayWordsIn(word, true).length > 0) continue;
    return fail("name", `The name "${word}" is not in the message.`);
  }

  // Whose words are these? The words that carry the sentence, against the words of the message.
  const sourceList = [...sourceWords];
  const plain = wordsOf(sentence)
    .map((word) => word.replace(/['’]s$/, ""))
    .filter((word) => /\p{L}/u.test(word) && !/\p{N}/u.test(word) && word.length >= 3 && !FILLER.has(word) && !roleWords.has(word));
  const beyondFrame = plain.filter((word) => !FRAME.has(word));
  // "Employee recorded that they asked HR": with nothing beyond the frame, the frame's words are the sentence.
  const carrying = beyondFrame.length > 0 ? beyondFrame : plain;
  const own = carrying.filter((word) => sourceList.some((candidate) => sameStem(word, candidate))).length;
  const total = carrying.length + numberHits.length;
  // A bare number is not a sentence about the message either.
  if (carrying.length === 0) return fail("ungrounded", "It says nothing that is in the message.");
  if ((own + numberHits.length) * 2 < total) {
    return fail(
      "ungrounded",
      `Only ${own} of its ${carrying.length} main words are in the message. Use the message's own words.`,
    );
  }

  return { ok: true, sentence, trimmed: first.more, confirmed };
}

/**
 * What `checkNeutral` does and does not do, in the words the page and the print sheet use. It
 * stands beside the check so that the two stay in step: each clause is one of the steps above.
 */
export const PARAPHRASE_NOTE =
  "They are paraphrases, checked by code for names, numbers, dates and negation. These are word checks, a heuristic: " +
  "a sentence is refused when it has a number, " +
  "or a word with a capital letter (a name, a weekday, a month; the two roles aside), that the message does not have, " +
  "or when it says “not”, “no” or “never” and the message has no negative word from a fixed list. " +
  "A “not” that went missing is not caught, and code cannot check what a sentence means. " +
  "The quoted original messages are the record.";

/** Which engine wrote the sentences of a run. `scripted` is the stand-in: hand-written rules, no model. */
export type Writer = { scripted: boolean; label: string };

/**
 * Who wrote the one-sentence wordings of a run, as one sentence. It names a model only when one
 * ran, and says so when the scripted stand-in wrote them: a printed sheet has no page frame to say it.
 */
export function wordingCredit(writers: readonly Writer[]): string {
  const models = [...new Set(writers.filter((writer) => !writer.scripted).map((writer) => writer.label))];
  const standIn = writers.some((writer) => writer.scripted);
  if (models.length === 0) {
    return standIn
      ? "No language model was loaded for this run: the one-sentence wordings were written by hand-written rules that stand in for a small model."
      : "The one-sentence wordings were written by software, not by a person.";
  }
  const named = `a small language model (${models.join(", ")})`;
  return standIn
    ? `The one-sentence wordings were written partly by ${named} and partly by hand-written rules that stand in for one.`
    : `The one-sentence wordings were written by ${named}.`;
}

// ---------------------------------------------------------------------------------------------
// One processed message, and the timeline built from them
// ---------------------------------------------------------------------------------------------

export type Attempt = { text: string; problem?: string };

export type Wording =
  /** The model wrote it, and it passed `checkNeutral`. */
  | { kind: "neutral"; text: string; attempts: Attempt[]; confirmed: string[]; trimmed: boolean }
  /** Code quoted the original: the model's sentence failed twice, or nobody asked the model. */
  | { kind: "quote"; text: string; attempts: Attempt[]; why: string };

export type Item = {
  messageId: number;
  line: number;
  lastLine: number;
  side: Side;
  /** One of the dispute's label names. */
  label: string;
  labelBy: "model" | "you";
  /** What the model answered when asked for the label: one reply, or two when asked again. */
  labelReplies: string[];
  /** True while a message the model could not label waits for the person: it is in no count. */
  unsorted: boolean;
  /** True when the model named no label from the list, twice. Stays true after the person sets one. */
  gaveUp?: boolean;
  /** Null for an irrelevant or unsorted message. */
  wording: Wording | null;
};

/** The safe fallback for a sentence: the message's own words, in quotes, cut at a word. */
export function quoteWording(dispute: Dispute, side: Side, text: string, format: ExportFormat): string {
  const verb = format === "chat" ? "wrote" : "recorded";
  return `${roleOf(dispute, side)} ${verb}: “${flat(text, 260)}”`;
}

/** The person's own label for a message. A relevant one with no sentence yet quotes the original. */
export function relabel(item: Item, label: string, dispute: Dispute, parsed: Parsed): Item {
  const def = labelOf(dispute, label);
  const message = parsed.messages[item.messageId];
  if (!def || !message) return item;
  // The person is held to the same list as the model: a tenant's message is nobody's promise.
  if (!allowedLabels(dispute, item.side, parsed.format).some((allowed) => allowed.name === def.name)) return item;
  const wording: Wording | null =
    def.role === "irrelevant"
      ? item.wording
      : (item.wording ?? {
          kind: "quote",
          text: quoteWording(dispute, item.side, message.text, parsed.format),
          attempts: [],
          why: "You set the label; the model was not asked for a sentence.",
        });
  return { ...item, label: def.name, labelBy: "you", unsorted: false, wording };
}

/** "L14" or "L14–15", for the page. */
export function citeOf(item: Pick<Item, "line" | "lastLine">): string {
  return item.lastLine > item.line ? `L${item.line}–${item.lastLine}` : `L${item.line}`;
}

/**
 * Whether an item's citation holds: the message exists, the item names its lines, the lines exist
 * in the file, and the file's text at those lines is that message.
 */
export function citationHolds(parsed: Parsed, item: Pick<Item, "messageId" | "line" | "lastLine">): boolean {
  const message = parsed.messages[item.messageId];
  if (!message || message.line !== item.line || message.lastLine !== item.lastLine) return false;
  if (item.line < 1 || item.lastLine < item.line || item.lastLine > parsed.lines.length) return false;
  const textLines = message.text.split("\n");
  const span = item.lastLine - item.line + 1;
  // A first line that holds only the date (and the name) has no words: they start further down,
  // after `lead` lines. Between the first line and the words there may only be blank lines.
  const lead = span - textLines.length;
  if (lead < 0) return false;
  for (let offset = 0; offset < span; offset++) {
    const raw = tidy(parsed.lines[item.line - 1 + offset]!).trim();
    if (offset < lead) {
      if (offset > 0 && raw !== "") return false;
      continue;
    }
    const expected = textLines[offset - lead]!.trim();
    if (offset === 0 ? !raw.endsWith(expected) : raw !== expected) return false;
  }
  return true;
}

export type EntryItem = Item & { exhibit: number; message: Message };

/** One row of the chronology: a day, a label, a side, and the messages behind it. */
export type Entry = {
  key: string;
  at: Stamp;
  minutes: number;
  day: number;
  label: LabelDef;
  side: Side;
  /** One message, or several of the same day, label and side merged into one row. */
  items: EntryItem[];
};

export type Timeline = {
  entries: Entry[];
  /** Every cited message, in exhibit order. */
  exhibits: EntryItem[];
  /** Relevant items whose citation did not hold: they are kept out, never shown as fact. */
  dropped: Item[];
  /** Items the model could not label: for the person to sort. */
  unsorted: Item[];
  /** Items labelled irrelevant. */
  aside: Item[];
};

/**
 * Builds the chronology from the processed messages. An item enters only with a label of the list
 * its sender can have, a wording, and a citation that holds. Messages of the same day, label and
 * side become one row (three "it is still leaking" in one evening are one report). Exhibits are
 * numbered in time order.
 */
export function buildTimeline(items: readonly Item[], parsed: Parsed, dispute: Dispute): Timeline {
  const timeline: Timeline = { entries: [], exhibits: [], dropped: [], unsorted: [], aside: [] };
  const relevant: Array<{ item: Item; message: Message; label: LabelDef }> = [];
  const seen = new Set<number>();
  for (const item of items) {
    if (seen.has(item.messageId)) continue;
    seen.add(item.messageId);
    if (item.unsorted) {
      timeline.unsorted.push(item);
      continue;
    }
    const label = labelOf(dispute, item.label);
    if (!label || label.role === "irrelevant") {
      if (label) timeline.aside.push(item);
      else timeline.dropped.push(item);
      continue;
    }
    const message = parsed.messages[item.messageId];
    if (!message || !item.wording || !citationHolds(parsed, item)) {
      timeline.dropped.push(item);
      continue;
    }
    // The run only offers a sender its own labels. This holds the line here too, whatever built the item.
    if (!allowedLabels(dispute, item.side, parsed.format).some((allowed) => allowed.name === label.name)) {
      timeline.dropped.push(item);
      continue;
    }
    relevant.push({ item, message, label });
  }
  relevant.sort((a, b) => a.message.minutes - b.message.minutes || a.message.id - b.message.id);

  const byKey = new Map<string, Entry>();
  relevant.forEach(({ item, message, label }, index) => {
    const day = dayNumber(message.at);
    const key = `${day}|${label.name}|${item.side}`;
    const withExhibit: EntryItem = { ...item, exhibit: index + 1, message };
    timeline.exhibits.push(withExhibit);
    const entry = byKey.get(key);
    if (entry) {
      entry.items.push(withExhibit);
      return;
    }
    const made: Entry = { key, at: message.at, minutes: message.minutes, day, label, side: item.side, items: [withExhibit] };
    byKey.set(key, made);
    timeline.entries.push(made);
  });
  return timeline;
}

/**
 * What of the file is on a timeline and what is not, for the print sheet: a sheet that leaves the
 * page says what it leaves out, and whether the run was finished. The parts add up to the file's
 * dated messages.
 */
export function coverageNote(plan: Plan, timeline: Timeline, diary: boolean): string {
  const cited = timeline.exhibits.length;
  const read = cited + timeline.aside.length + timeline.unsorted.length + timeline.dropped.length;
  const unread = Math.max(0, plan.send.length - read);
  const left: string[] = [];
  if (plan.skipped.length) left.push(`${plan.skipped.length} skipped by a word filter before any label`);
  if (timeline.aside.length) left.push(`${timeline.aside.length} labelled irrelevant`);
  if (timeline.unsorted.length) left.push(`${timeline.unsorted.length} left without a label`);
  if (timeline.dropped.length) left.push(`${timeline.dropped.length} kept out by code`);
  if (unread) left.push(`${unread} not read`);
  const total = plural(plan.rows.length, diary ? "dated entry" : "message", diary ? "dated entries" : "messages");
  const parts = [`Of the ${total} in the source, ${cited} ${cited === 1 ? "is" : "are"} on this sheet.`];
  if (left.length) parts.push(`Not on it: ${left.join(", ")}.`);
  if (unread) parts.push("The run was not finished: this sheet is incomplete, and its numbers count only what was read.");
  return parts.join(" ");
}

// ---------------------------------------------------------------------------------------------
// The numbers in the header: counted from the labels and the timestamps
// ---------------------------------------------------------------------------------------------

export type Wait = {
  /** The first report that nobody had answered yet. */
  from: Entry;
  /** When the other side next wrote; null while nobody has. */
  repliedAt: number | null;
  /** Whole days from the report to the reply, or to today while it is open. */
  days: number;
  minutes: number;
  open: boolean;
  /** How many more reports were sent while waiting. */
  chasers: number;
  /** The report that opened the wait, then the ones sent while waiting: `chasers + 1` entries. */
  reports: Entry[];
};

export type Stats = {
  counts: Record<Role, number>;
  waits: Wait[];
  longest: Wait | null;
  /** The median wait of the answered reports, in minutes; null when none was answered. */
  medianReplyMinutes: number | null;
  /** Reports with no reply within `SLOW_DAYS` days. */
  slow: number;
  /** Those reports themselves: `slow` of them. */
  slowReports: Entry[];
  firstReport: Entry | null;
  /** Days from the first report to today. */
  daysSinceFirst: number | null;
};

export const SLOW_DAYS = 7;

/**
 * A point in the file: the minute, and the message's place in the file. An export gives minutes
 * only, and a diary often gives no time at all, so two messages can share a minute: then the one
 * further down the file is the later one.
 */
export type Moment = { minutes: number; order: number };

/** In a diary, an entry with a label of one of these roles records what the other side said or did. */
export const REPLY_ROLES: readonly Role[] = ["promise", "refusal", "resolved", "pressure"];

const isAfter = (a: Moment, b: Moment) => a.minutes > b.minutes || (a.minutes === b.minutes && a.order > b.order);

/**
 * The moments the other side replied, oldest first. In a chat: every message of theirs, of any
 * kind (a parcel note breaks a silence too, which is the kindest count for them). In a diary:
 * every entry labelled as something the other side said or did (`REPLY_ROLES`).
 */
export function replyMoments(parsed: Parsed, timeline: Timeline, me: string): Moment[] {
  const moments: Moment[] =
    parsed.format === "chat"
      ? parsed.messages
          .filter((message) => message.sender !== "" && message.sender !== me)
          .map((message) => ({ minutes: message.minutes, order: message.id }))
      : timeline.entries
          .filter((entry) => REPLY_ROLES.includes(entry.label.role))
          .map((entry) => ({ minutes: entry.minutes, order: entry.items[0]?.messageId ?? 0 }));
  return moments.sort((a, b) => a.minutes - b.minutes || a.order - b.order);
}

/**
 * What counts as a reply and what counts once, in the words of the page and of the print sheet.
 * It says what `replyMoments` and `buildTimeline` do, so that a number never stands without its rule.
 */
export function countingRules(dispute: Dispute, format: ExportFormat): string {
  const them = dispute.them.toLowerCase();
  if (format === "chat") {
    return (
      `A reply is the ${them}'s next message of any kind, so a note about a parcel ends a silence too: ` +
      `the kindest count for the ${them}. Messages of the same day with the same label count once.`
    );
  }
  const replyLabels = dispute.labels
    .filter((label) => REPLY_ROLES.includes(label.role))
    .map((label) => `“${label.name}”`)
    .join(", ");
  return `A reply is the next entry with one of the labels ${replyLabels}. Entries of the same day with the same label count once.`;
}

const ROLES: readonly Role[] = ["report", "promise", "refusal", "resolved", "money", "pressure", "incident", "irrelevant"];

/**
 * Counts the chronology. `replies` are the moments the other side wrote, oldest first; `today` ends
 * an open wait. A reply in the same minute as a report counts when it stands after it in the file.
 */
export function computeStats(entries: readonly Entry[], replies: readonly Moment[], today: Stamp): Stats {
  const counts = Object.fromEntries(ROLES.map((role) => [role, 0])) as Record<Role, number>;
  for (const entry of entries) counts[entry.label.role] += 1;

  const momentOf = (entry: Entry): Moment => ({ minutes: entry.minutes, order: entry.items[0]?.messageId ?? 0 });
  const reports = entries
    .filter((entry) => entry.label.role === "report")
    .sort((a, b) => a.minutes - b.minutes || momentOf(a).order - momentOf(b).order);
  const todayDay = dayNumber(today);
  const todayMinutes = todayDay * 1440;
  const nextReply = (after: Moment): Moment | null => {
    for (const reply of replies) if (isAfter(reply, after)) return reply;
    return null;
  };

  const waits: Wait[] = [];
  let waiting = false;
  let waitingUntil: Moment | null = null; // the reply that ends the wait in progress; null while it is open
  for (const report of reports) {
    const at = momentOf(report);
    if (waiting && (waitingUntil === null || isAfter(waitingUntil, at))) {
      const wait = waits[waits.length - 1]!;
      wait.chasers += 1;
      wait.reports.push(report);
      continue;
    }
    const reply = nextReply(at);
    const repliedAt = reply ? reply.minutes : null;
    const end = repliedAt ?? Math.max(todayMinutes, report.minutes);
    waits.push({
      from: report,
      repliedAt,
      days: Math.max(0, (repliedAt === null ? todayDay : Math.floor(repliedAt / 1440)) - report.day),
      minutes: end - report.minutes,
      open: repliedAt === null,
      chasers: 0,
      reports: [report],
    });
    waiting = true;
    waitingUntil = reply;
  }

  let longest: Wait | null = null;
  for (const wait of waits) if (!longest || wait.days > longest.days) longest = wait;

  const answered = waits.filter((wait) => !wait.open).map((wait) => wait.minutes).sort((a, b) => a - b);
  const mid = answered.length >> 1;
  const medianReplyMinutes =
    answered.length === 0 ? null : answered.length % 2 ? answered[mid]! : Math.round((answered[mid - 1]! + answered[mid]!) / 2);

  const slowReports: Entry[] = [];
  for (const report of reports) {
    const reply = nextReply(momentOf(report));
    const waited = (reply ? reply.minutes : todayMinutes) - report.minutes;
    if (waited > SLOW_DAYS * 1440) slowReports.push(report);
  }

  const firstReport = reports[0] ?? null;
  return {
    counts,
    waits,
    longest,
    medianReplyMinutes,
    slow: slowReports.length,
    slowReports,
    firstReport,
    daysSinceFirst: firstReport ? Math.max(0, todayDay - firstReport.day) : null,
  };
}

/**
 * The entries behind one number of the header, in timeline order, so that the page can show exactly
 * what a number counted. `id` names the number:
 *   "role:report"   every entry whose label has that role (the header's plain counts);
 *   "label:payment" every entry with that label (the filter chips);
 *   "longest"       the report that opened the longest silence, and the reports sent while it lasted;
 *   "answered"      the reports whose answered wait goes into the median;
 *   "slow"          the reports with no reply within `SLOW_DAYS` days;
 *   "first"         the first report.
 * An unknown id counts nothing.
 */
export function countedEntries(id: string, entries: readonly Entry[], stats: Stats): Entry[] {
  let counted: readonly Entry[] = [];
  if (id.startsWith("role:")) counted = entries.filter((entry) => `role:${entry.label.role}` === id);
  else if (id.startsWith("label:")) counted = entries.filter((entry) => `label:${entry.label.name}` === id);
  else if (id === "longest") counted = stats.longest?.reports ?? [];
  else if (id === "answered") counted = stats.waits.filter((wait) => !wait.open).map((wait) => wait.from);
  else if (id === "slow") counted = stats.slowReports;
  else if (id === "first") counted = stats.firstReport ? [stats.firstReport] : [];
  const keys = new Set(counted.map((entry) => entry.key));
  return entries.filter((entry) => keys.has(entry.key));
}

// ---------------------------------------------------------------------------------------------
// The seal, the summary of the guard rails, and the exports
// ---------------------------------------------------------------------------------------------

export type Seal = {
  /** Citations checked, and how many point at lines the model was shown as the message to label. */
  checked: number;
  supported: number;
  /** Lines cited without having been shown. Empty on a sound chronology. */
  unsupported: number[];
};

/**
 * A second, independent check of the finished chronology with keyhole-harness's `checkCitations`:
 * every "(L14)" in it must fall inside the lines that were put before the model as a message to
 * label. An entry that cites any other line is reported.
 */
export function sealCitations(entries: readonly Entry[], items: readonly Item[], fileName: string): Seal {
  const text = entries
    .map((entry, index) => {
      const cites = entry.items.map((item) => (item.lastLine > item.line ? `L${item.line}-L${item.lastLine}` : `L${item.line}`));
      return `Entry ${index + 1} (${cites.join(", ")})`;
    })
    .join("\n");
  const shown = items.map((item): [number, number] => [item.line, item.lastLine]);
  const report = checkCitations(text, [{ tool: "label", documentId: "source", document: fileName, lines: shown }], {
    source: fileName,
  });
  return { checked: report.checked, supported: report.supported, unsupported: report.unsupported.map((miss) => miss.line) };
}

export type Guards = {
  labelled: number;
  labelRetries: number;
  /** Messages for which the model named no label from the list, twice. */
  gaveUp: number;
  /** Of those, how many still wait for the person. */
  unsorted: number;
  sentences: number;
  sentenceRetries: number;
  quoted: number;
  byYou: number;
  /** Every time code refused a reply, oldest first. */
  events: Array<{ messageId: number; line: number; kind: "label-retry" | "unsorted" | "sentence-retry" | "quoted"; text: string }>;
};

/** What code did with the model's replies, counted from the items. */
export function summariseGuards(items: readonly Item[]): Guards {
  const guards: Guards = { labelled: 0, labelRetries: 0, gaveUp: 0, unsorted: 0, sentences: 0, sentenceRetries: 0, quoted: 0, byYou: 0, events: [] };
  for (const item of items) {
    guards.labelled += 1;
    if (item.labelBy === "you") guards.byYou += 1;
    const base = { messageId: item.messageId, line: item.line };
    if (item.unsorted || item.gaveUp) {
      guards.gaveUp += 1;
      if (item.unsorted) guards.unsorted += 1;
      guards.events.push({
        ...base,
        kind: "unsorted",
        text: item.unsorted
          ? "The model named no label from the list, twice. Left for you to sort."
          : `The model named no label from the list, twice. You set “${item.label}”.`,
      });
    } else if (item.labelReplies.length > 1) {
      guards.labelRetries += 1;
      guards.events.push({
        ...base,
        kind: "label-retry",
        text: `The reply "${flat(item.labelReplies[0] ?? "", 60)}" names no label this sender can have. Asked again; the second named one.`,
      });
    }
    const wording = item.wording;
    if (!wording || wording.attempts.length === 0) continue;
    guards.sentences += 1;
    const refused = wording.attempts.filter((attempt) => attempt.problem);
    if (wording.kind === "quote") {
      guards.quoted += 1;
      guards.events.push({ ...base, kind: "quoted", text: `Sentence refused twice. ${wording.why} The original is quoted instead.` });
    } else if (refused.length > 0) {
      guards.sentenceRetries += 1;
      guards.events.push({ ...base, kind: "sentence-retry", text: `Sentence refused. ${refused[0]!.problem} Asked again; the second passed.` });
    }
  }
  guards.events.sort((a, b) => a.line - b.line);
  return guards;
}

/** One CSV cell. Quotes are doubled, and a cell that a spreadsheet would run as a formula is defused. */
export function csvCell(value: string | number): string {
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * The chronology as CSV: one row per cited message. `writers` says which engines wrote the run's
 * sentences: the file credits a model only when one ran, and "software" when it is not told. A
 * sentence that passed is called a paraphrase with word checks, since the file leaves the page and
 * its notes behind.
 */
export function toCsv(timeline: Timeline, dispute: Dispute, writers: readonly Writer[] = []): string {
  const standIn = writers.some((writer) => writer.scripted);
  const model = writers.some((writer) => !writer.scripted);
  const wroteIt = standIn ? (model ? "model or stand-in rules" : "stand-in rules (no model)") : model ? "model" : "software";
  const rows: Array<Array<string | number>> = [
    ["Quote", "Date", "Time", "Who", "Label", "One-sentence wording", "Wording by", "Original message", "Source lines"],
  ];
  for (const entry of timeline.entries) {
    for (const item of entry.items) {
      rows.push([
        item.exhibit,
        formatDay(item.message.at),
        item.message.hasTime ? formatClock(item.message.at) : "",
        roleOf(dispute, item.side),
        entry.label.name,
        item.wording?.text ?? "",
        item.wording?.kind === "neutral" ? `paraphrase by ${wroteIt}, word checks by code` : "original quoted by code",
        item.message.text,
        item.lastLine > item.line ? `${item.line}-${item.lastLine}` : String(item.line),
      ]);
    }
  }
  return `${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

/** The lines around a cited message, for showing it in context. */
export function contextLines(parsed: Parsed, item: Pick<Item, "line" | "lastLine">, around = 3): Array<{ line: number; text: string; cited: boolean }> {
  const from = Math.max(1, item.line - around);
  const to = Math.min(parsed.lines.length, item.lastLine + around);
  const out: Array<{ line: number; text: string; cited: boolean }> = [];
  for (let line = from; line <= to; line++) {
    out.push({ line, text: parsed.lines[line - 1] ?? "", cited: line >= item.line && line <= item.lastLine });
  }
  return out;
}

/** The first and last day of the messages, for the summary line. */
export function spanOf(parsed: Parsed): { first: Stamp; last: Stamp } | null {
  let first: Message | null = null;
  let last: Message | null = null;
  for (const message of parsed.messages) {
    if (!first || message.minutes < first.minutes) first = message;
    if (!last || message.minutes > last.minutes) last = message;
  }
  return first && last ? { first: first.at, last: last.at } : null;
}
