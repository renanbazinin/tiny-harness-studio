/**
 * Show Only What They Asked For: every rule the page keeps lives here. Pure code: no React, no
 * DOM, no clock and no randomness, so all of it is tested.
 *
 * The model's part is one word per merchant, asked twice in two different wordings. The rest is
 * code:
 *   - a reply counts only when it names exactly one label of the list; the description, when the
 *     model repeats it whole, is taken out of the reply before the reply is read;
 *   - a label counts only when both readings name the same label, the label is on the list, it is
 *     not "other", and it fits the direction of the money (no "income" on money going out);
 *   - anything else stays hidden and goes to the review tray (fail closed);
 *   - the redacted copy is built again from the data: a hidden line leaves no description, no
 *     date and no amount in it, only a count, and no line has a balance after it;
 *   - the reconciliation check re-adds the copy from what the copy itself says, and is left out
 *     when it would give a single hidden amount away;
 *   - the figures a reader asks for are computed in whole cents;
 *   - a copy can be exported only after the person ticked that very copy as read.
 *
 * What none of this can do: tell whether two readings that agree are right, or whether the file
 * that was loaded came from a bank.
 */
import { csvSeparator, parseNumber } from "keyhole-harness";
import type { askChoice, Engine, TaskRequest } from "../kit/index.js";

/* ------------------------------------------------------------------ money */

const MINUS = "\u2212";

/** 115000 -> "1,150.00"; a negative amount gets a real minus sign. Whole cents, no rounding. */
export function formatMoney(cents: number, options: { plus?: boolean } = {}): string {
  const abs = Math.abs(Math.trunc(cents));
  const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const text = `${whole}.${String(abs % 100).padStart(2, "0")}`;
  if (cents < 0) return `${MINUS}${text}`;
  return options.plus && cents > 0 ? `+${text}` : text;
}

/** The same amount for a CSV cell: "-1150.00". */
export function plainMoney(cents: number): string {
  const abs = Math.abs(Math.trunc(cents));
  return `${cents < 0 ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/**
 * An amount as typed or exported ("1,150.00", "-€12,40", "(30.00)") in cents; null when it is not
 * one. Nothing is rounded: "1.234" could be 1,234 or 1.23, and "1e3" is not how a bank writes
 * money, so both are refused rather than read one way.
 */
export function toCents(text: string): number | null {
  const value = parseNumber(text);
  if (value === undefined || /\de[-+]?\d/i.test(text)) return null;
  const cents = Math.round(value * 100);
  return Math.abs(value * 100 - cents) < 1e-6 ? cents : null;
}

/* ------------------------------------------------------------------ dates */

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

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

function dateParts(iso: string): { year: number; month: number; day: number } {
  const match = ISO.exec(iso);
  if (!match) throw new Error(`"${iso}" is not a date.`);
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

const two = (value: number) => String(value).padStart(2, "0");

function isoOf(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${two(month)}-${two(day)}`;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** 0 is Sunday, 6 is Saturday. Worked out from the date itself, never from the clock. */
export function weekday(iso: string): number {
  const { year, month, day } = dateParts(iso);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function addDays(iso: string, days: number): string {
  const { year, month, day } = dateParts(iso);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** How many days from `from` to `to`, both counted: 1 September to 30 November is 91. */
export function daysCovered(from: string, to: string): number {
  const start = dateParts(from);
  const end = dateParts(to);
  const ms = Date.UTC(end.year, end.month - 1, end.day) - Date.UTC(start.year, start.month - 1, start.day);
  return Math.round(ms / 86_400_000) + 1;
}

/** "1 Sep" (short), "1 Sep 2026" (medium) or "1 September 2026" (long). */
export function formatDate(iso: string, style: "short" | "medium" | "long" = "long"): string {
  const { year, month, day } = dateParts(iso);
  const name = MONTH_NAMES[month - 1] ?? "";
  if (style === "long") return `${day} ${name} ${year}`;
  return style === "short" ? `${day} ${name.slice(0, 3)}` : `${day} ${name.slice(0, 3)} ${year}`;
}

/** "2026-09" -> "September". */
export function monthName(month: string): string {
  return MONTH_NAMES[Number(month.slice(5, 7)) - 1] ?? month;
}

/** Every calendar month from `from` to `to`, as "2026-09". */
export function monthsCovered(from: string, to: string): string[] {
  const start = dateParts(from);
  const end = dateParts(to);
  const months: string[] = [];
  for (let year = start.year, month = start.month; year < end.year || (year === end.year && month <= end.month); ) {
    months.push(`${String(year).padStart(4, "0")}-${two(month)}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

/** A due day kept between 1 and 31. */
export function clampDueDay(dueDay: number): number {
  return Math.min(31, Math.max(1, Math.trunc(dueDay) || 1));
}

/** "2026-09" -> "2026-09-30". */
function lastDayOf(month: string): string {
  const { year, month: at } = dateParts(`${month}-01`);
  return `${month}-${two(daysInMonth(year, at))}`;
}

/**
 * The last day on which rent for `month` is on time: the due day (the month's last day when the
 * month is shorter), or the next Monday when that day falls on a weekend. Public holidays are not
 * known here.
 */
export function rentDeadline(month: string, dueDay: number): string {
  const last = lastDayOf(month);
  const due = `${month}-${two(clampDueDay(dueDay))}`;
  let date = due > last ? last : due;
  while (weekday(date) === 0 || weekday(date) === 6) date = addDays(date, 1);
  return date;
}

/** A date as banks write it, as year-month-day; null when it cannot be read. */
export function parseDate(text: string, order: "dmy" | "mdy" = "dmy"): string | null {
  const value = text.trim();
  const valid = (year: number, month: number, day: number) =>
    year >= 1900 && year <= 2200 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)
      ? isoOf(year, month, day)
      : null;
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(value);
  if (match) return valid(Number(match[1]), Number(match[2]), Number(match[3]));
  match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(value);
  if (match) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    const year = match[3]!.length === 2 ? 2000 + Number(match[3]) : Number(match[3]);
    return order === "dmy" ? valid(year, second, first) : valid(year, first, second);
  }
  const monthAt = (name: string) => MONTH_NAMES.findIndex((month) => month.slice(0, 3).toLowerCase() === name.slice(0, 3).toLowerCase());
  match = /^(\d{1,2})[ -]([A-Za-z]{3,9})\.?,?[ -](\d{4})$/.exec(value);
  if (match) return valid(Number(match[3]), monthAt(match[2]!) + 1, Number(match[1]));
  match = /^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})$/.exec(value);
  if (match) return valid(Number(match[3]), monthAt(match[1]!) + 1, Number(match[2]));
  return null;
}

/* -------------------------------------------------------------- statement */

/** One line as it comes from a file or from the sample: no id yet. */
export type RawLine = { date: string; description: string; cents: number; balance?: number };

export type Line = {
  /** 1 for the first line. */
  id: number;
  date: string;
  description: string;
  /** Money in is positive, money out negative. Whole cents. */
  cents: number;
  /** The balance after this line, as the bank printed it (or as counted, when it printed none). */
  balance: number;
};

export type Statement = {
  name: string;
  holder: string;
  account: string;
  from: string;
  to: string;
  opening: number;
  closing: number;
  lines: Line[];
  /** True when the balances are the bank's own column, false when this page counted them. */
  statedBalances: boolean;
  /**
   * True when `from` and `to` are a period the statement states itself. False when this page took
   * them from the dates of the lines: they are then the dates of two lines, hidden or not.
   */
  statedPeriod: boolean;
};

export type StatementInput = {
  name: string;
  holder: string;
  account: string;
  opening: number;
  lines: readonly RawLine[];
  from?: string;
  to?: string;
  /** Whether `from` and `to` are the statement's own period. Left out: true when both are given. */
  statedPeriod?: boolean;
};

/** Collapses runs of spaces: descriptions are compared and shown in this form. */
export function cleanDescription(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Lines in the order given (oldest first), numbered, each with a balance. */
export function buildStatement(input: StatementInput): Statement {
  const statedBalances = input.lines.length > 0 && input.lines.every((line) => line.balance !== undefined);
  let running = input.opening;
  const lines: Line[] = input.lines.map((raw, index) => {
    running += raw.cents;
    return {
      id: index + 1,
      date: raw.date,
      description: cleanDescription(raw.description),
      cents: raw.cents,
      balance: statedBalances ? raw.balance! : running,
    };
  });
  const first = lines[0];
  const last = lines[lines.length - 1];
  return {
    name: input.name,
    holder: input.holder,
    account: input.account,
    from: input.from ?? first?.date ?? "1970-01-01",
    to: input.to ?? last?.date ?? "1970-01-01",
    opening: input.opening,
    closing: last ? last.balance : input.opening,
    lines,
    statedBalances,
    statedPeriod: input.statedPeriod ?? (input.from !== undefined && input.to !== undefined),
  };
}

export type StatementCheck = { ok: true } | { ok: false; line: Line; expected: number };

/** Re-adds the statement itself: every balance must be the one before plus the line's amount. */
export function checkStatement(statement: Statement): StatementCheck {
  let running = statement.opening;
  for (const line of statement.lines) {
    running += line.cents;
    if (line.balance !== running) return { ok: false, line, expected: running };
  }
  return { ok: true };
}

/* -------------------------------------------------------------- merchants */

export type Direction = "in" | "out";

/** One distinct description with one direction of money: the unit the model labels, once. */
export type Merchant = {
  key: string;
  description: string;
  direction: Direction;
  lineIds: number[];
  /** The sum of its lines, in cents. */
  net: number;
};

export function directionOf(cents: number): Direction {
  return cents > 0 ? "in" : "out";
}

export function merchantKey(description: string, cents: number): string {
  return `${directionOf(cents)}:${cleanDescription(description).toUpperCase()}`;
}

/** The statement's distinct merchants, in the order they first appear. */
export function merchantsOf(statement: Statement): Merchant[] {
  const byKey = new Map<string, Merchant>();
  for (const line of statement.lines) {
    const key = merchantKey(line.description, line.cents);
    const known = byKey.get(key);
    if (known) {
      known.lineIds.push(line.id);
      known.net += line.cents;
    } else {
      byKey.set(key, {
        key,
        description: line.description,
        direction: directionOf(line.cents),
        lineIds: [line.id],
        net: line.cents,
      });
    }
  }
  return [...byKey.values()];
}

/* ----------------------------------------------------------------- labels */

export const LABELS = [
  "income",
  "rent",
  "utilities",
  "groceries",
  "eating out",
  "transport",
  "shopping",
  "health",
  "therapy",
  "donations",
  "dating",
  "gambling",
  "legal",
  "transfer",
  "other",
] as const;

export type Label = (typeof LABELS)[number];

/** Every label a line can be shown under. "other" is not one of them: it means "nobody knows". */
export const SHOWABLE: readonly Label[] = LABELS.filter((label) => label !== "other");

export function isLabel(value: unknown): value is Label {
  return typeof value === "string" && (LABELS as readonly string[]).includes(value);
}

/** Why a label cannot belong to money moving in this direction, or null when it can. */
export function signProblem(label: Label, direction: Direction): string | null {
  if (label === "income" && direction === "out") return "income, but this is money going out";
  if (label === "rent" && direction === "in") return "rent, but this is money coming in";
  return null;
}

/* ---------------------------------------------------- the two small jobs */

export type Pass = "a" | "b";

/** How much of a description the model is shown. A longer one is not labelled at all: see `tooLong`. */
export const PROMPT_MAX = 120;

const oneLine = (description: string) => cleanDescription(description.replace(/[\u0000-\u001f\u007f]/g, " "));

/**
 * A description made safe to put between quotes in a prompt: one line, no quotes, no arrows, at
 * most `PROMPT_MAX` characters. The arrows go because `readReply` takes what follows an arrow for
 * the answer: a description of "CLINIC -> RENT", repeated by the model, would otherwise read as
 * the answer "rent".
 */
export function promptText(description: string): string {
  return cleanDescription(oneLine(description).replace(/["“”`]/g, "'").replace(/[-=]+>|→/g, " ")).slice(0, PROMPT_MAX);
}

/**
 * True when the model would be shown only the start of this description. A label for the start
 * says nothing about the rest, and the rest would go on show with it, so code does not ask.
 */
export function tooLong(description: string): boolean {
  return oneLine(description).length > PROMPT_MAX;
}

const SYSTEM_A = "You label one line from a bank statement. Reply with one label from the list and nothing else.";

const SYSTEM_B =
  "You sort a person's bank payments by what the money was for. Answer with one category from the list and nothing else. If you cannot tell, answer other.";

/** The second wording lists the labels in the opposite order, each with a few words of help. */
const GLOSSED = [
  "other",
  "transfer: money to or from a private person",
  "legal: lawyers, courts, fines",
  "gambling: betting, casino, lottery",
  "dating: dating or adult services",
  "donations: charity, religion, politics",
  "therapy: counselling, psychotherapy",
  "health: pharmacy, doctor, dentist, clinic",
  "shopping: shops, online orders, subscriptions, leisure",
  "transport: travel, fuel, taxi, parking",
  "eating out: restaurant, cafe, takeaway, pub",
  "groceries: supermarket, food shop",
  "utilities: energy, water, phone, internet, council tax, insurance",
  "rent: rent paid to a landlord",
  "income: salary, pension, benefits",
].join("\n");

export type ReadingRequest = TaskRequest & { choices: readonly Label[]; fallback: Label };

/**
 * Room for a label and a few words around it ("The label is eating out."): a chatty small model
 * is then not cut off before it gets to the label. `readReply` still takes one label or nothing.
 */
export const LABEL_MAX_TOKENS = 24;

/**
 * One reading of one merchant. The two passes ask the same question in different words and with
 * the list in opposite order, so that a model that answers with whatever the list starts with
 * gives two different answers. A model that leans on the same word of the description both times
 * gives the same wrong answer twice, and is not caught here.
 */
export function readingRequest(pass: Pass, merchant: Pick<Merchant, "description" | "direction">): ReadingRequest {
  const text = promptText(merchant.description);
  const input = { description: merchant.description, direction: merchant.direction };
  if (pass === "a") {
    return {
      task: "label-a",
      system: SYSTEM_A,
      prompt: [
        `Labels: ${LABELS.join(", ")}`,
        "",
        '"ACME LTD PAYROLL" (money in) -> income',
        '"CITY WATER DIRECT DEBIT" (money out) -> utilities',
        '"PAYMENT TO SAM LEE" (money out) -> transfer',
        "",
        `"${text}" (money ${merchant.direction}) ->`,
      ].join("\n"),
      input,
      choices: LABELS,
      fallback: "other",
      maxOutputTokens: LABEL_MAX_TOKENS,
    };
  }
  return {
    task: "label-b",
    system: SYSTEM_B,
    prompt: [
      `Money ${merchant.direction === "in" ? "into" : "out of"} the account: "${text}"`,
      "",
      "What was it for? Categories:",
      GLOSSED,
      "",
      "Category:",
    ].join("\n"),
    input,
    choices: LABELS,
    fallback: "other",
    maxOutputTokens: LABEL_MAX_TOKENS,
  };
}

/** What one reading came to. */
export type Reading = {
  pass: Pass;
  /** The label named, or "other" when no reply named one. */
  label: Label;
  /** False when even the second reply named no label on the list. */
  ok: boolean;
  retried: boolean;
  /** Every reply the model wrote for this reading, in order. */
  replies: string[];
};

export type ReviewReason = "off-list" | "disagree" | "other" | "sign" | "long";

/** What code made of the two readings. Only "agreed" can ever put a line on show. */
export type Verdict =
  | { state: "agreed"; label: Label; a: Reading; b: Reading }
  | { state: "review"; reason: ReviewReason; why: string; a: Reading; b: Reading };

const lastReply = (reading: Reading) => (reading.replies[reading.replies.length - 1] ?? "").trim().slice(0, 40);

/* ------------------------------------------------- reading what the model wrote */

const fold = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const FOLDED_LABELS: ReadonlyArray<readonly [Label, string]> = LABELS.map((label) => [label, fold(label)] as const);

/** "not rent", "isn't a rent payment": the label is named only to be ruled out. */
const DENIAL = "(?:not|no|never|nor|neither|isn t|aren t|wasn t|don t|doesn t)";

function labelsNamed(folded: string): Label[] {
  const hay = ` ${folded} `;
  return FOLDED_LABELS.filter(([, name]) => hay.includes(` ${name} `)).map(([label]) => label);
}

export type ReplyReading = {
  /** The one label the reply names, or null when it names none, several, or only rules one out. */
  label: Label | null;
  /** Every label found in the line that was read, for the call log. */
  named: Label[];
};

/** Words that lead up to an answer without being one: a line of nothing else is passed over. */
const FILLER = new Set(
  "a an answer category here in is it label money ok okay out sure that the this".split(" "),
);

/**
 * Reads one reply. Stricter than "the first label named anywhere in it":
 *   - the answer is the first line that says anything (a model that carries on with more example
 *     lines after its answer is read by its answer, not by what it made up next);
 *   - in a line with an arrow, the answer is what follows the last arrow;
 *   - the description, when the model repeats it whole, is taken out first, so a reply of
 *     "RENT A DOCTOR CLINIC is health" is read as health and not as rent;
 *   - an answer that names two labels, or rules a label out ("not rent"), names none.
 * Whatever is unclear gives null, and null is asked again once and then hidden.
 *
 * This is a word filter, with a filter's limits: a reply that repeats only a part of the
 * description ("RENT A DOCTOR") is read like any other reply. One such reading is not enough to
 * show a line, since `settle` wants both readings to name the same label.
 */
export function readReply(reply: string, description: string): ReplyReading {
  const echo = fold(promptText(description));
  // A description that is itself a label word ("RENT") cannot be told from the answer: leave it in.
  const strip = echo !== "" && !FOLDED_LABELS.some(([, name]) => name === echo);
  for (const line of reply.split(/\r?\n/)) {
    const arrow = Math.max(line.lastIndexOf("->"), line.lastIndexOf("=>"), line.lastIndexOf("→"));
    const answer = arrow < 0 ? line : line.slice(arrow + (line[arrow] === "→" ? 1 : 2));
    let folded = ` ${fold(answer)} `;
    if (strip) folded = folded.split(` ${echo} `).join(" ");
    folded = folded.trim();
    const named = labelsNamed(folded);
    // The prompt repeated, or a lead-in such as "Category:": the answer is on a later line.
    if (named.length === 0 && folded.split(" ").every((word) => word === "" || FILLER.has(word))) continue;
    if (named.length !== 1) return { label: null, named };
    const label = named[0]!;
    // "other" is never shown, so there is nothing to gain by reading "no, other" as a denial.
    const denied = label !== "other" && new RegExp(`(?:^| )${DENIAL}(?: [^ ]+){0,2} ${fold(label)}(?: |$)`).test(folded);
    return { label: denied ? null : label, named };
  }
  return { label: null, named: [] };
}

/**
 * Settles two readings of one merchant. A label is accepted only when both readings named it, it
 * is on the list, it is not "other" and it fits the direction of the money. Anything else is a
 * review, which keeps the merchant's lines hidden.
 */
export function settle(a: Reading, b: Reading, direction: Direction): Verdict {
  const review = (reason: ReviewReason, why: string): Verdict => ({ state: "review", reason, why, a, b });
  if (!a.ok || !b.ok || !isLabel(a.label) || !isLabel(b.label)) {
    const bad = !a.ok || !isLabel(a.label) ? a : b;
    return review("off-list", `A reply did not name one label of the list, twice ("${lastReply(bad)}").`);
  }
  if (a.label !== b.label) return review("disagree", `The two readings disagree: ${a.label}, then ${b.label}.`);
  if (a.label === "other") return review("other", 'Both readings said "other": no label fits.');
  const problem = signProblem(a.label, direction);
  if (problem) return review("sign", `Both readings said ${problem}.`);
  return { state: "agreed", label: a.label, a, b };
}

/** One model call, as the page's call log shows it. */
export type CallReport = {
  key: string;
  description: string;
  pass: Pass;
  attempt: number;
  prompt: string;
  reply: string;
  /** What code did with the reply. */
  check: string;
  flagged: boolean;
  ms: number;
};

export type Asks = { engine: Engine; askChoice: typeof askChoice };

export type LabelHooks = {
  signal?: AbortSignal;
  onCall?: (report: CallReport) => void;
};

type SeenCall = { prompt: string; reply: string; ms: number; read: ReplyReading };

/**
 * The engine as `askChoice` gets it: every reply is written down as the model wrote it, and
 * handed on as `readReply` read it (the one label it names, or nothing). So the kit does the
 * asking and the asking again, and the description repeated whole does not pass for the answer.
 */
function watched(engine: Engine, seen: SeenCall[], description: string): Engine {
  return {
    ...engine,
    run: async (request) => {
      const result = await engine.run(request);
      const read = readReply(result.text, description);
      seen.push({ prompt: request.prompt, reply: result.text, ms: result.ms, read });
      return { ...result, text: read.label ?? "" };
    },
  };
}

async function readOnce(asks: Asks, pass: Pass, merchant: Merchant, signal?: AbortSignal) {
  const seen: SeenCall[] = [];
  const outcome = await asks.askChoice(watched(asks.engine, seen, merchant.description), {
    ...readingRequest(pass, merchant),
    ...(signal ? { signal } : {}),
  });
  // Whatever `askChoice` made of it, the label is the one `readReply` found in the last reply.
  const last = seen[seen.length - 1]?.read.label ?? null;
  const ok = outcome.ok && last !== null && outcome.choice === last;
  const reading: Reading = {
    pass,
    label: ok ? last : "other",
    ok,
    retried: outcome.retried,
    replies: seen.map((call) => call.reply),
  };
  return { reading, seen };
}

function reportsOf(merchant: Merchant, reading: Reading, seen: SeenCall[], closing?: string): CallReport[] {
  return seen.map((call, index) => {
    const last = index === seen.length - 1;
    const unclear = call.read.named.length > 1 ? "names more than one label" : call.read.named.length === 1 ? "rules a label out" : "not on the list";
    const own = !last
      ? `${unclear}: asked again`
      : reading.ok
        ? `on the list: ${reading.label}`
        : `${unclear}, twice: treated as unknown`;
    return {
      key: merchant.key,
      description: merchant.description,
      pass: reading.pass,
      attempt: index + 1,
      prompt: call.prompt,
      reply: call.reply,
      check: last && closing ? `${own}. ${closing}` : own,
      flagged: !last || !reading.ok,
      ms: call.ms,
    };
  });
}

/** What the verdict means for the merchant's lines, in the words of the call log. */
export function verdictLine(verdict: Verdict): string {
  return verdict.state === "agreed"
    ? "Both readings agree, so the label is used"
    : `${verdict.why} Hidden, and sent to the review tray`;
}

const unasked = (pass: Pass): Reading => ({ pass, label: "other", ok: false, retried: false, replies: [] });

/**
 * Labels one merchant: two readings, then `settle`. A description longer than the model is shown
 * is not asked about at all, and goes straight to review.
 */
export async function labelMerchant(asks: Asks, merchant: Merchant, hooks: LabelHooks = {}): Promise<Verdict> {
  if (tooLong(merchant.description)) {
    return {
      state: "review",
      reason: "long",
      why: `The description is longer than the ${PROMPT_MAX} characters the model is shown, so a label would rest on its start alone. The model was not asked.`,
      a: unasked("a"),
      b: unasked("b"),
    };
  }
  const first = await readOnce(asks, "a", merchant, hooks.signal);
  for (const report of reportsOf(merchant, first.reading, first.seen)) hooks.onCall?.(report);
  const second = await readOnce(asks, "b", merchant, hooks.signal);
  const verdict = settle(first.reading, second.reading, merchant.direction);
  const reports = reportsOf(merchant, second.reading, second.seen, verdictLine(verdict));
  for (const report of reports) {
    hooks.onCall?.(verdict.state === "review" && report === reports[reports.length - 1] ? { ...report, flagged: true } : report);
  }
  return verdict;
}

export type LabelAllHooks = LabelHooks & {
  /** Verdicts already known: those merchants are not asked about again. */
  known?: Readonly<Record<string, Verdict>>;
  onVerdict?: (merchant: Merchant, verdict: Verdict) => void;
  /** Awaited after each merchant: the page uses it to pace the scripted engine. */
  pause?: () => Promise<void>;
};

/**
 * Labels every merchant once, in order. A stop (the signal) ends the run quietly between
 * merchants; whatever was not labelled has no verdict, and so stays hidden.
 */
export async function labelAll(
  asks: Asks,
  merchants: readonly Merchant[],
  hooks: LabelAllHooks = {},
): Promise<Record<string, Verdict>> {
  const verdicts: Record<string, Verdict> = { ...(hooks.known ?? {}) };
  for (const merchant of merchants) {
    if (hooks.signal?.aborted) break;
    if (verdicts[merchant.key]) continue;
    const verdict = await labelMerchant(asks, merchant, hooks);
    verdicts[merchant.key] = verdict;
    hooks.onVerdict?.(merchant, verdict);
    if (hooks.pause) await hooks.pause();
  }
  return verdicts;
}

/* ------------------------------------------------------ who sees which line */

/**
 * The person's own label for a merchant. Holding a merchant back from the copy is a separate
 * thing (a set of merchant keys), so that hiding a line never changes what it is counted as.
 */
export type Decision = Label;

const NOBODY: ReadonlySet<string> = new Set();

/** The labels a person may give a merchant: every showable one that fits the money's direction. */
export function allowedDecisions(direction: Direction): Label[] {
  return SHOWABLE.filter((label) => signProblem(label, direction) === null);
}

/**
 * The label a merchant's lines carry, and whether the person holds them back. The person's label
 * comes first, but even it cannot be "other" or go against the direction of the money. Without
 * it, only an agreed verdict counts. `held` keeps the lines out of the copy and leaves the label
 * alone, so the figures that rest on labels do not move.
 */
export function effective(
  verdict: Verdict | undefined,
  decision: Decision | undefined,
  direction: Direction,
  held = false,
): { label: Label | null; by: "model" | "you" | null; held: boolean } {
  if (decision !== undefined) {
    const allowed = isLabel(decision) && decision !== "other" && signProblem(decision, direction) === null;
    return allowed ? { label: decision, by: "you", held } : { label: null, by: null, held };
  }
  if (verdict?.state === "agreed") return { label: verdict.label, by: "model", held };
  return { label: null, by: null, held };
}

/** The labels on show, cleaned: only labels on the list, and never "other". */
export function showSet(labels: Iterable<unknown>): Set<Label> {
  const set = new Set<Label>();
  for (const label of labels) if (isLabel(label) && label !== "other") set.add(label);
  return set;
}

export type LineStatus = "waiting" | "shown" | "hidden" | "review";

export type LineView = {
  line: Line;
  key: string;
  status: LineStatus;
  label: Label | null;
  by: "model" | "you" | null;
  /** True when the person holds this merchant back, whatever its label. */
  held: boolean;
};

/**
 * Every line with its fate. A line is shown only when it has a label, that label is on show and
 * the person does not hold it back. Not labelled yet, in review, held back: all of these are hidden.
 */
export function viewLines(
  statement: Statement,
  verdicts: Readonly<Record<string, Verdict>>,
  decisions: Readonly<Record<string, Decision>>,
  show: ReadonlySet<Label>,
  /** The keys of the merchants the person holds back. */
  heldKeys: ReadonlySet<string> = NOBODY,
): LineView[] {
  const clean = showSet(show);
  return statement.lines.map((line) => {
    const key = merchantKey(line.description, line.cents);
    const verdict = Object.hasOwn(verdicts, key) ? verdicts[key] : undefined;
    const decision = Object.hasOwn(decisions, key) ? decisions[key] : undefined;
    const { label, by, held } = effective(verdict, decision, directionOf(line.cents), heldKeys.has(key));
    let status: LineStatus;
    if (held) status = "hidden";
    else if (label !== null) status = clean.has(label) ? "shown" : "hidden";
    else if (verdict === undefined && decision === undefined) status = "waiting";
    else status = "review";
    return { line, key, status, label, by, held };
  });
}

/* ------------------------------------------------------------- purposes */

export type PurposeId = "rental" | "rent-paid" | "income";

export type Purpose = {
  id: PurposeId;
  name: string;
  /** Who gets the copy: "the letting agency". */
  reader: string;
  /** What that reader needs to know, in a sentence. */
  needs: string;
  show: readonly Label[];
};

/**
 * The three purposes this page serves, and no other. Each shows income lines, rent lines or both:
 * lines a reader asks for to see that money came in or that the rent went out. Nothing here is for
 * a reader who is owed the whole statement. The page has no other way to put a label on show: see
 * `showFor`.
 */
export const PURPOSES: readonly Purpose[] = [
  {
    id: "rental",
    name: "Rental application",
    reader: "the letting agency",
    needs: "How income compares with the rent, and whether the rent is paid on time.",
    show: ["income", "rent"],
  },
  {
    id: "rent-paid",
    name: "Proof of rent paid",
    reader: "the new landlord",
    needs: "That the rent was paid each month, and on which day.",
    show: ["rent"],
  },
  {
    id: "income",
    name: "Income only",
    reader: "the reader",
    needs: "How much income came in, and when.",
    show: ["income"],
  },
];

export function purposeOf(id: PurposeId): Purpose {
  return PURPOSES.find((purpose) => purpose.id === id) ?? PURPOSES[0]!;
}

/**
 * The labels the page puts on show: those of the chosen purpose and nothing else. So a copy made
 * on the page shows income lines, rent lines or both, and no line with any other label.
 */
export function showFor(id: PurposeId): Set<Label> {
  return showSet(purposeOf(id).show);
}

/** The purpose whose list of shown labels is exactly `show`, or null when it is none of the three. */
export function matchingPurpose(show: ReadonlySet<Label>): PurposeId | null {
  for (const purpose of PURPOSES) {
    if (purpose.show.length === show.size && purpose.show.every((label) => show.has(label))) return purpose.id;
  }
  return null;
}

/* ------------------------------------------------------- the redacted copy */

/** Printed at the top of the copy and of every exported form of it. */
export const COPY_BANNER = "Redacted copy made by the account holder. Not a bank original.";

/** What the reconciliation check shows and what it does not: printed under it wherever it passes. */
export const CHECK_LIMIT =
  "The reconciliation check shows that this copy adds up to the totals of the file it was made from. It does not show that the file came from a bank.";

export type RedactedRow =
  /** A line on show: its date, description and amount, as in the file. No balance after it. */
  | { kind: "shown"; date: string; description: string; cents: number }
  /** A run of hidden lines: how many, and nothing else. No description, no date, no amount. */
  | { kind: "run"; count: number };

/** The three figures that, with the shown amounts, make up the reconciliation check. */
export type Totals = { opening: number; closing: number; hiddenSum: number };

export type Redacted = {
  holder: string;
  account: string;
  /**
   * The period the statement states itself, or null when it states none (a CSV that was loaded).
   * The earliest and latest date of such a file are dates of lines, and either line can be a
   * hidden one, so the copy prints no period at all.
   */
  period: { from: string; to: string } | null;
  rows: RedactedRow[];
  /** How many lines are hidden in the whole copy. */
  hiddenCount: number;
  /**
   * The file's opening and closing balance, and what all hidden lines add up to. Null when
   * exactly one line is hidden: the hidden total would be that line's amount, and the two
   * balances would let a reader work it out from the shown amounts.
   */
  totals: Totals | null;
};

/**
 * Builds the redacted copy from the statement's data. Nothing of a hidden line is copied: not its
 * description, not its date, not its amount. A run of hidden lines becomes one marker with a
 * count. No row carries a balance, because the balances on either side of a hidden line give its
 * amount away. The hidden lines keep one figure between them, their total, and even that is left
 * out (with both balances) when there is only one of them. The period is copied only when the
 * statement states one: a period counted from the lines would be the dates of two of them.
 */
export function redact(statement: Statement, shownIds: ReadonlySet<number>): Redacted {
  const rows: RedactedRow[] = [];
  let run = 0;
  let hiddenCount = 0;
  let hiddenSum = 0;
  const closeRun = () => {
    if (run > 0) rows.push({ kind: "run", count: run });
    run = 0;
  };
  for (const line of statement.lines) {
    if (shownIds.has(line.id)) {
      closeRun();
      rows.push({ kind: "shown", date: line.date, description: line.description, cents: line.cents });
      continue;
    }
    run += 1;
    hiddenCount += 1;
    hiddenSum += line.cents;
  }
  closeRun();
  return {
    holder: statement.holder,
    account: statement.account,
    period: statement.statedPeriod ? { from: statement.from, to: statement.to } : null,
    rows,
    hiddenCount,
    totals: hiddenCount === 1 ? null : { opening: statement.opening, closing: statement.closing, hiddenSum },
  };
}

/** The outcome of the reconciliation check on one copy. */
export type Reconciliation = {
  shownCount: number;
  shownSum: number;
  hiddenCount: number;
  /** What is wrong with the copy, when something is. */
  problem?: string;
} & (
  | {
      /** The copy carries its totals, and they were re-added. */
      printed: true;
      opening: number;
      hiddenSum: number;
      /** opening + shownSum + hiddenSum. */
      computed: number;
      /** The closing balance the copy states. */
      closing: number;
      ok: boolean;
    }
  /** The copy carries no totals (one line is hidden), so there was nothing to add up. */
  | { printed: false; ok: false }
);

/**
 * The reconciliation check. It re-adds a redacted copy from what the copy itself says and nothing
 * else: opening balance plus every shown amount plus the hidden total must be the closing
 * balance, and the markers must stand for as many hidden lines as the copy states. A reader can
 * re-add the shown amounts; the hidden total is a figure the reader has to take from the account
 * holder. A copy with one hidden line must carry no totals, and is refused when it does.
 */
export function checkCopy(copy: Redacted): Reconciliation {
  let shownCount = 0;
  let shownSum = 0;
  let marked = 0;
  let problem: string | undefined;
  const fail = (text: string) => {
    problem ??= text;
  };
  copy.rows.forEach((row, index) => {
    if (row.kind === "shown") {
      shownCount += 1;
      shownSum += row.cents;
    } else if (!Number.isInteger(row.count) || row.count < 1) {
      fail(`Row ${index + 1}: a marker must stand for at least one hidden line.`);
    } else {
      marked += row.count;
    }
  });
  if (marked !== copy.hiddenCount) {
    fail(`The markers stand for ${plural(marked, "hidden line")}, and the copy says ${copy.hiddenCount}.`);
  }
  const counted = { shownCount, shownSum, hiddenCount: copy.hiddenCount };
  if (copy.totals === null) {
    if (copy.hiddenCount !== 1) fail("The copy has no totals, though it does not have exactly one hidden line.");
    return { ...counted, printed: false, ok: false, ...(problem !== undefined ? { problem } : {}) };
  }
  const { opening, closing, hiddenSum } = copy.totals;
  if (copy.hiddenCount === 1) fail("One line is hidden, so a hidden total would be that line's amount. It must not be in the copy.");
  if (copy.hiddenCount === 0 && hiddenSum !== 0) fail("No line is hidden, so the hidden total must be 0.00.");
  const computed = opening + shownSum + hiddenSum;
  if (computed !== closing) {
    fail(`The lines add up to ${formatMoney(computed)}, not to the closing balance ${formatMoney(closing)}.`);
  }
  return {
    ...counted,
    printed: true,
    opening,
    hiddenSum,
    computed,
    closing,
    ok: problem === undefined,
    ...(problem !== undefined ? { problem } : {}),
  };
}

/* ------------------------------------------------------ before it is exported */

/** One copy as one string: it changes whenever anything in the copy does. */
export function copyKey(copy: Redacted): string {
  return JSON.stringify(copy);
}

/**
 * Whether a copy may be exported (downloaded or printed). Only the very copy the person ticked as
 * read: `confirmedKey` is the key of the copy that was on screen when the box was ticked, so a
 * line added or taken out afterwards takes the tick away. Never while labels are still coming in.
 */
export function exportAllowed(copy: Redacted, confirmedKey: string | null, busy = false): boolean {
  return !busy && confirmedKey !== null && confirmedKey === copyKey(copy);
}

/**
 * The tick after the copy may have changed. It is kept only while it stands for this very copy;
 * otherwise it is gone for good, so going back to the copy that was ticked does not bring it back.
 */
export function keepTick(confirmedKey: string | null, copy: Redacted): string | null {
  return confirmedKey !== null && confirmedKey === copyKey(copy) ? confirmedKey : null;
}

/* ------------------------------------------------------------------ facts */

export type Fact = {
  id: string;
  label: string;
  value: string;
  /** How the figure was reached, in a sentence. */
  basis: string;
  tone: "good" | "warn" | "plain";
  /** True when the figure rests on labels, false when on the dates of the statement alone. */
  fromLabels: boolean;
  /**
   * True when a line counted in the figure has a label the person set by hand in the review
   * tray. Such a figure does not rest on the model's two readings alone, and the page says so.
   */
  byHand: boolean;
};

export type LabelOf = (line: Line) => Label | null;

/** True for a line whose label the person set by hand. */
export type SetByHand = (line: Line) => boolean;

const sum = (lines: readonly Line[]) => lines.reduce((total, line) => total + line.cents, 0);
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

export type RentMonth = { month: string; deadline: string; paidOn: string | null; onTime: boolean };

/** How many days before its deadline a rent payment still counts for that month. */
export const RENT_EARLY_DAYS = 7;

/**
 * How many times the rent the average income is set against, for a rental application. An example
 * figure of this page's own: a reader sets their own rule, and the page says so beside the figure.
 */
export const INCOME_RULE = 3;

/**
 * For every month whose rent deadline falls inside the statement: the date of the rent line that
 * paid it, and whether that was on or before the deadline. A month's payment is the first rent
 * line, not already counted for an earlier month, dated from the start of the month (or up to
 * `RENT_EARLY_DAYS` days before the deadline, when that is earlier) to the end of the month (or
 * to the deadline, when a weekend moved it into the next month). So rent sent on the 30th for
 * the 1st is on time, and one line never pays two months.
 */
export function rentRecord(statement: Statement, labelOf: LabelOf, dueDay: number): RentMonth[] {
  const paid = statement.lines
    .filter((line) => line.cents < 0 && labelOf(line) === "rent")
    .map((line) => line.date)
    .sort();
  const used = new Set<number>();
  const record: RentMonth[] = [];
  for (const month of monthsCovered(statement.from, statement.to)) {
    const deadline = rentDeadline(month, dueDay);
    if (deadline < statement.from || deadline > statement.to) continue;
    const early = addDays(deadline, -RENT_EARLY_DAYS);
    const from = early < `${month}-01` ? early : `${month}-01`;
    const until = deadline > lastDayOf(month) ? deadline : lastDayOf(month);
    const at = paid.findIndex((date, index) => !used.has(index) && date >= from && date <= until);
    if (at >= 0) used.add(at);
    const paidOn = at >= 0 ? paid[at]! : null;
    record.push({ month, deadline, paidOn, onTime: paidOn !== null && paidOn <= deadline });
  }
  return record;
}

/** The rent amount: the amount most rent lines have (the latest one on a tie), as a positive number. */
function usualRent(rentLines: readonly Line[]): number | null {
  const seen = new Map<number, number>();
  let best: number | null = null;
  for (const line of rentLines) {
    const amount = -line.cents;
    const times = (seen.get(amount) ?? 0) + 1;
    seen.set(amount, times);
    if (best === null || times >= (seen.get(best) ?? 0)) best = amount;
  }
  return best;
}

type Income = { fact: Fact; /** All income in cents, or null when no line is labelled income. */ total: number | null; months: number };

function incomeFact(statement: Statement, labelOf: LabelOf, setByHand: SetByHand): Income {
  const months = monthsCovered(statement.from, statement.to).length;
  const lines = statement.lines.filter((line) => line.cents > 0 && labelOf(line) === "income");
  if (lines.length === 0) {
    return {
      total: null,
      months,
      fact: {
        id: "income",
        label: "Average income",
        value: "Not known",
        basis: "No line is labelled income.",
        tone: "plain",
        fromLabels: true,
        byHand: false,
      },
    };
  }
  const total = sum(lines);
  // Rounded down, never up: a figure someone has to meet must not gain half a cent from rounding.
  const average = Math.floor(total / months);
  return {
    total,
    months,
    fact: {
      id: "income",
      label: "Average income",
      value: `${formatMoney(average)} a month`,
      basis: `${plural(lines.length, "income line")}, ${formatMoney(total)} in all, over ${plural(months, "calendar month")}${total % months === 0 ? "" : ", rounded down to the cent"}.`,
      tone: "good",
      fromLabels: true,
      byHand: lines.some(setByHand),
    },
  };
}

/** Rent, rent paid on time and (when `income` is given) income against rent. */
function rentFacts(statement: Statement, labelOf: LabelOf, setByHand: SetByHand, dueDay: number, income: Income | null): Fact[] {
  const rentLines = statement.lines.filter((line) => line.cents < 0 && labelOf(line) === "rent");
  const rent = usualRent(rentLines);
  if (rent === null) {
    const unknown = (id: string, label: string): Fact => ({
      id,
      label,
      value: "Not known",
      basis: "No line is labelled rent.",
      tone: "plain",
      fromLabels: true,
      byHand: false,
    });
    return [
      unknown("rent", "Rent"),
      unknown("on-time", "Rent paid on time"),
      ...(income ? [unknown("multiple", "Income against rent")] : []),
    ];
  }
  const byHand = rentLines.some(setByHand);
  const same = rentLines.every((line) => -line.cents === rent);
  const record = rentRecord(statement, labelOf, dueDay);
  const onTime = record.filter((month) => month.onTime).length;
  const days = record
    .map((month) =>
      month.paidOn === null
        ? `nothing in ${monthName(month.month)}`
        : `${formatDate(month.paidOn, "short")}${month.onTime ? "" : " (late)"}`,
    )
    .join(", ");
  const day = clampDueDay(dueDay);
  const facts: Fact[] = [
    {
      id: "rent",
      label: "Rent",
      value: `${formatMoney(rent)} a month`,
      basis: same
        ? `${plural(rentLines.length, "rent line")}, all the same amount.`
        : `${plural(rentLines.length, "rent line")}; the amounts differ, so the most usual one is given.`,
      tone: "good",
      fromLabels: true,
      byHand,
    },
    {
      id: "on-time",
      label: "Rent paid on time",
      value: record.length === 0 ? "Not known" : `${onTime} of ${plural(record.length, "month")}`,
      basis:
        record.length === 0
          ? "No rent deadline falls inside the statement."
          : `Paid ${days}. Due on day ${day} of the month${day > 28 ? " (the last day of a shorter month)" : ""}, or on the Monday after when that day is in a weekend. Rent sent up to ${RENT_EARLY_DAYS} days early counts for the month it was due.`,
      tone: record.length === 0 ? "plain" : onTime === record.length ? "good" : "warn",
      fromLabels: true,
      byHand,
    },
  ];
  if (income === null) return facts;
  if (income.total === null) {
    facts.push({
      id: "multiple",
      label: "Income against rent",
      value: "Not known",
      basis: "No line is labelled income.",
      tone: "plain",
      fromLabels: true,
      byHand: false,
    });
  } else {
    // From the whole sums, rounded down in hundredths: 3.026 is "3.02 times", never "3.03", and
    // 2.99999 is "2.99 times: not met", never "3.00".
    const hundredths = Math.floor((income.total * 100) / (income.months * rent));
    const met = hundredths >= INCOME_RULE * 100;
    facts.push({
      id: "multiple",
      label: "Income against rent",
      value: `${Math.floor(hundredths / 100)}.${two(hundredths % 100)} times`,
      basis: `Average income divided by the rent, rounded down. Set against ${INCOME_RULE} times the rent, an example rule (a reader sets their own): ${met ? "met" : "not met"}.`,
      tone: met ? "good" : "warn",
      fromLabels: true,
      byHand: byHand || income.fact.byHand,
    });
  }
  return facts;
}

/**
 * The figures a reader asks for, computed from the whole statement (hidden lines included) in
 * whole cents. `labelOf` gives a line's label, or null while it has none; `setByHand` says
 * whether the person set that label, so that a figure can say when it rests on one.
 */
export function factsFor(
  purpose: PurposeId,
  statement: Statement,
  labelOf: LabelOf,
  options: { rentDueDay?: number; setByHand?: SetByHand } = {},
): Fact[] {
  const setByHand = options.setByHand ?? (() => false);
  const dueDay = options.rentDueDay ?? 1;
  if (purpose === "rent-paid") return rentFacts(statement, labelOf, setByHand, dueDay, null);
  const income = incomeFact(statement, labelOf, setByHand);
  if (purpose === "income") {
    return [
      income.fact,
      {
        id: "period",
        label: "Period covered",
        value: plural(daysCovered(statement.from, statement.to), "day"),
        basis: `${formatDate(statement.from)} to ${formatDate(statement.to)}.`,
        tone: "plain",
        fromLabels: false,
        byHand: false,
      },
    ];
  }
  return [income.fact, ...rentFacts(statement, labelOf, setByHand, dueDay, income)];
}

/* ----------------------------------------------------------------- export */

/**
 * One CSV cell. Line breaks are flattened, quotes doubled, and a cell that a spreadsheet would
 * run as a formula (it starts with = + - or @) gets an apostrophe in front.
 */
export function csvCell(value: string): string {
  let text = value.replace(/[\r\n]+/g, " ");
  if (/^[=+\-@\t]/.test(text)) text = `'${text}`;
  return /[",;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** How many lines the copy hides, and (when it may be said) what they add up to. */
export function hiddenSentence(copy: Redacted): string {
  if (copy.hiddenCount === 0) return "No line is hidden.";
  const count = `${plural(copy.hiddenCount, "line")} hidden`;
  if (copy.totals !== null) {
    return `${count} in all. Together they come to ${formatMoney(copy.totals.hiddenSum, { plus: true })}.`;
  }
  if (copy.hiddenCount !== 1) return `${count}. No totals are given.`;
  return `${count}. Its amount is not given. A hidden total and the balances of the file are left out too: with one line hidden, each of them would give that amount away. So this copy has no reconciliation check.`;
}

/** The sentence of the reconciliation check: the three sums and what they come to. */
export function checkSentence(check: Reconciliation): string {
  if (!check.printed) return check.problem ?? "Not done: this copy carries no totals to add up.";
  const base = `Opening balance ${formatMoney(check.opening)}, shown lines ${formatMoney(check.shownSum, { plus: true })}, hidden lines ${formatMoney(check.hiddenSum, { plus: true })}: together ${formatMoney(check.computed)}.`;
  return check.ok
    ? `${base} That is the closing balance.`
    : `${base} ${check.problem ?? "That is not the closing balance."}`;
}

/** The period of the statement as the copy prints it, or null when the copy prints none. */
export function periodSentence(copy: Redacted): string | null {
  return copy.period === null ? null : `${formatDate(copy.period.from)} to ${formatDate(copy.period.to)}`;
}

export type FootLine = { /** Words set in bold before the text, with a colon. */ lead?: string; text: string };

/**
 * The lines under the copy. The page, the print view and the CSV file all take them from here, so
 * each form of the copy says the same and no more.
 */
export function footLines(copy: Redacted, today: string): FootLine[] {
  const check = checkCopy(copy);
  const lines: FootLine[] = [{ text: hiddenSentence(copy) }];
  if (check.printed) {
    lines.push({ lead: check.ok ? "Reconciliation check" : "Does not add up", text: checkSentence(check) });
    if (check.ok) lines.push({ text: CHECK_LIMIT });
  } else if (check.problem !== undefined) {
    lines.push({ lead: "Does not add up", text: check.problem });
  }
  lines.push({ text: `Copy made on ${formatDate(today)}.` });
  return lines;
}

/**
 * The redacted copy as a CSV file. Built from the copy alone, so it holds nothing the copy does
 * not: the banner first, then the shown lines and the markers, then the lines under the copy.
 */
export function toCsv(copy: Redacted, today: string): string {
  const rows: string[] = [`${csvCell(COPY_BANNER)},,`, "Date,Description,Amount"];
  for (const row of copy.rows) {
    rows.push(
      row.kind === "shown"
        ? `${row.date},${csvCell(row.description)},${plainMoney(row.cents)}`
        : `,[${plural(row.count, "line")} hidden],`,
    );
  }
  const period = periodSentence(copy);
  if (period !== null) rows.push(`,${csvCell(`Period of the statement: ${period}.`)},`);
  for (const line of footLines(copy, today)) {
    rows.push(`,${csvCell(line.lead ? `${line.lead}: ${line.text}` : line.text)},`);
  }
  return `${rows.join("\r\n")}\r\n`;
}

/* ------------------------------------------------- reading a person's own file */

export const MAX_LINES = 1000;

export type CsvResult = { ok: true; statement: Statement; notes: string[] } | { ok: false; problem: string };

/** Splits CSV text into rows of cells: quotes, doubled quotes and line breaks inside quotes are respected. */
export function splitCsv(text: string, separator: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let at = 0; at < text.length; at++) {
    const ch = text[at]!;
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[at + 1] === '"') {
        field += '"';
        at += 1;
      } else quoted = false;
    } else if (ch === '"' && field.trim() === "") {
      field = "";
      quoted = true;
    } else if (ch === separator) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[at + 1] === "\n") at += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ""));
}

/**
 * Day first unless some date only makes sense month first (13 or more in the second place).
 * `sure` is false when the file has dates in numbers and none of them settles the order.
 */
function dateOrder(cells: readonly string[]): { order: "dmy" | "mdy"; sure: boolean } {
  let monthFirst = false;
  let numeric = false;
  for (const cell of cells) {
    const match = /^(\d{1,2})[/.-](\d{1,2})[/.-]\d{2,4}$/.exec(cell.trim());
    if (!match) continue;
    numeric = true;
    if (Number(match[1]) > 12) return { order: "dmy", sure: true };
    if (Number(match[2]) > 12) monthFirst = true;
  }
  return monthFirst ? { order: "mdy", sure: true } : { order: "dmy", sure: !numeric };
}

/** Column names for the description, best first: "Transaction type" must not win over "Description". */
const TEXT_COLUMNS = [/desc|narrat|detail|particular/, /memo|payee|merchant|name/, /reference|transaction/];

/**
 * Reads a bank's CSV export: a date, a description and an amount (or money in and money out) per
 * row, with or without a balance. Nothing is guessed: a row that cannot be read stops the load
 * and says which row.
 */
export function parseStatementCsv(text: string, options: { opening?: number; name?: string } = {}): CsvResult {
  const source = text.replace(/^\uFEFF/, "");
  if (!source.trim()) return { ok: false, problem: "There is nothing to read yet." };
  const separator = csvSeparator(source.split(/\r?\n/).slice(0, 25));
  const rows = splitCsv(source, separator);
  const head = (rows[0] ?? []).map((cell) => cell.trim().toLowerCase());
  const find = (pattern: RegExp, not: readonly number[] = []) =>
    head.findIndex((name, index) => pattern.test(name) && !not.includes(index));

  let body = rows.slice(1);
  let dateAt = find(/date/);
  let balanceAt = find(/balance/);
  let debitAt = find(/debit|paid out|money out|withdraw/);
  let creditAt = find(/credit|paid in|money in|deposit/);
  // "Value date" is a date, whatever else its name says.
  const dates = head.flatMap((name, index) => (/date/.test(name) ? [index] : []));
  let amountAt = find(/amount|value/, [balanceAt, debitAt, creditAt, ...dates]);
  let textAt = -1;
  for (const pattern of TEXT_COLUMNS) {
    if (textAt < 0) textAt = find(pattern, [balanceAt, debitAt, creditAt, amountAt, ...dates]);
  }
  if (dateAt < 0) {
    // No header: the plainest layout is date, description, amount and perhaps a balance.
    if (parseDate(rows[0]?.[0] ?? "", "dmy") === null && parseDate(rows[0]?.[0] ?? "", "mdy") === null) {
      return {
        ok: false,
        problem: "The first row should name the columns: a date, a description and an amount.",
      };
    }
    body = rows;
    dateAt = 0;
    textAt = 1;
    amountAt = 2;
    balanceAt = (rows[0]?.length ?? 0) > 3 ? 3 : -1;
    debitAt = -1;
    creditAt = -1;
  }
  if (textAt < 0) return { ok: false, problem: "No description column was found." };
  if (amountAt < 0 && (debitAt < 0 || creditAt < 0)) {
    return { ok: false, problem: "No amount column was found (one amount, or money in and money out)." };
  }
  if (body.length === 0) return { ok: false, problem: "The file has a header but no lines." };
  if (body.length > MAX_LINES) {
    return { ok: false, problem: `This demo reads up to ${MAX_LINES} lines; the file has ${body.length}.` };
  }

  const { order, sure } = dateOrder(body.map((cells) => cells[dateAt] ?? ""));
  const lines: RawLine[] = [];
  let withBalance = balanceAt >= 0;
  for (const [index, cells] of body.entries()) {
    const rowNumber = index + (body === rows ? 1 : 2);
    const date = parseDate(cells[dateAt] ?? "", order);
    if (date === null) return { ok: false, problem: `Row ${rowNumber}: "${(cells[dateAt] ?? "").trim()}" is not a date this page can read.` };
    let cents: number | null;
    if (amountAt >= 0) cents = toCents(cells[amountAt] ?? "");
    else {
      const debit = (cells[debitAt] ?? "").trim() === "" ? 0 : toCents(cells[debitAt] ?? "");
      const credit = (cells[creditAt] ?? "").trim() === "" ? 0 : toCents(cells[creditAt] ?? "");
      cents = debit === null || credit === null ? null : Math.abs(credit) - Math.abs(debit);
    }
    if (cents === null) return { ok: false, problem: `Row ${rowNumber}: the amount cannot be read.` };
    const description = cleanDescription(cells[textAt] ?? "");
    if (!description) return { ok: false, problem: `Row ${rowNumber}: the description is empty.` };
    const balance = withBalance ? toCents(cells[balanceAt] ?? "") : null;
    if (withBalance && balance === null) withBalance = false;
    lines.push({ date, description, cents, ...(balance !== null ? { balance } : {}) });
  }

  const notes: string[] = [];
  if (order === "mdy") notes.push("Dates were read month first.");
  if (!sure) {
    notes.push(
      `No date in the file settles whether the day or the month comes first. They were read day first: the first line is dated ${formatDate(lines[0]!.date)}. If that is wrong, do not use this copy.`,
    );
  }
  if (lines.length > 1 && lines[0]!.date > lines[lines.length - 1]!.date) {
    lines.reverse();
    notes.push("The file runs newest first, so it was turned around.");
  }
  if (lines.some((line, index) => index > 0 && line.date < lines[index - 1]!.date)) {
    notes.push("Some lines are not in date order. They are kept in the order of the file.");
  }
  // The direction of the money is read from the sign alone. A file that writes every amount with
  // the same sign and marks money in and out elsewhere would be read wrong, with nothing to show it.
  if (lines.length > 1 && (lines.every((line) => line.cents >= 0) || lines.every((line) => line.cents <= 0))) {
    notes.push(
      `Every amount in the file has the same sign, so every line was read as money ${lines.some((line) => line.cents > 0) ? "in" : "out"}. If your bank marks money in and money out in another column, that reading is wrong: do not use this copy.`,
    );
  }
  const sorted = lines.map((line) => line.date).sort();
  const first = lines[0]!;
  const opening =
    withBalance && first.balance !== undefined ? first.balance - first.cents : Math.trunc(options.opening ?? 0);
  // One unreadable balance and the whole column is set aside: balances are then counted, not half trusted.
  const kept: RawLine[] = withBalance ? lines : lines.map(({ date, description, cents }) => ({ date, description, cents }));
  if (!withBalance) {
    notes.push(`The file has no usable balance column, so balances are counted from an opening balance of ${formatMoney(opening)}.`);
  }
  return {
    ok: true,
    statement: buildStatement({
      name: options.name ?? "Your statement",
      holder: "",
      account: "",
      opening,
      lines: kept,
      from: sorted[0]!,
      to: sorted[sorted.length - 1]!,
      // Counted from the lines, so the redacted copy does not print it.
      statedPeriod: false,
    }),
    notes,
  };
}
