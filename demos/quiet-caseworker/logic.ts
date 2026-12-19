/**
 * Quiet Caseworker: every guarantee the page makes. Pure code: no React, no DOM, no clock and no
 * model. A model proposes a fact or a sentence; the functions here decide what is kept.
 *
 *  1. A number is kept only when it is written in what the visitor typed, and one written number
 *     never serves two facts (`checkNumberReply`). Units are converted here, never by the model.
 *     A decimal is never rounded to a whole number ("1.5 years" is not "2 years"), an amount with
 *     a listed period word other than a monthly one next to it ("15 an hour", "400 a week",
 *     "30,000 a year") is not taken for a monthly one, and one part of "2 years and 3 months" is
 *     never taken for the whole: such a number is refused and the visitor is asked. The period is
 *     read with a short word list, so an amount with no listed word next to it is counted as
 *     monthly and the page says that it was (`periodRead`).
 *  2. Rules are a table of conditions (`Cond`). `decide` tries every way the missing facts could
 *     turn out, so a rule is "open" only when a missing fact can really change it, and
 *     `nextQuestion` asks for nothing else.
 *  3. A result is shown only when its cited line is found in the ordinance text and holds the
 *     rule's own figures (`verifyCitation`). That is a check of the line, not of the law: nothing
 *     here knows whether a rule reads its line correctly.
 *  4. A result is a sentence of information: what the ordinance line gives, then the visitor's
 *     own figure (`screen` fills `says`). It never names a conclusion about the visitor's case.
 *     When an amount of money lies within 5% of the figure that decides a rule, the result is
 *     filed as "close to the line" in place of a yes or a no (`closeCalls`, `standingOf`).
 *  5. A plain-words rewrite is kept only when it adds no number, keeps the line's numbers,
 *     drops the listed legal words and does not speak to the reader (`checkPlain`). That
 *     compares figures, units and words, not meaning. Otherwise the page shows the ordinance
 *     line itself.
 *  6. The letter is a template filled here. Its citations are re-read from the finished text
 *     with keyhole-harness's `checkCitations`, and a word list (`CLAIM_WORDS`) is run over it so
 *     that a draft which holds one of those words is withheld. The word list is a filter, not a
 *     reader. The warnings travel with the copied text: the draft note, the note that its dates
 *     are counted from the demo's fixed day, and a mark after a point that rests on an amount
 *     close to the line's figure.
 */
import { checkCitations } from "keyhole-harness";

/* ---------- Facts ---------- */

export const WORK = ["full time", "part time", "self-employed", "unemployed", "student", "retired"] as const;
export type Work = (typeof WORK)[number];

export type NumberFactId = "age" | "children" | "income" | "rent" | "noticeDays" | "tenancyMonths";
export type FactId = NumberFactId | "renting" | "work";

/** The order the chips are shown in. */
export const FACT_ORDER: readonly FactId[] = [
  "age",
  "children",
  "income",
  "rent",
  "renting",
  "work",
  "noticeDays",
  "tenancyMonths",
];

export type FactValue = number | boolean | Work;

/** "missing": not known yet. "na": the visitor said it does not apply (no rent, no notice). */
export type FactState =
  | { readonly state: "missing" }
  | { readonly state: "na" }
  | { readonly state: "known"; readonly value: FactValue };

export type Facts = Readonly<Record<FactId, FactState>>;

export const MISSING: FactState = { state: "missing" };
export const NOT_APPLICABLE: FactState = { state: "na" };
export const known = (value: FactValue): FactState => ({ state: "known", value });

export type FactKind = "count" | "money" | "days" | "months" | "yesno" | "work";

export type FactSpec = {
  id: FactId;
  label: string;
  /** A short name for conditions: "notice under 60 days". */
  short: string;
  kind: FactKind;
  /** The largest number the form accepts (number facts). */
  max: number;
  /** What a model's reply must lie within to be believed (number facts). */
  likely: readonly [number, number];
  /** The follow-up question, as the page asks the visitor. */
  question: string;
  /** The answer "this does not apply to me", for the facts that have one, and its short form for a chip. */
  skip?: string;
  skipShort?: string;
};

export const FACTS: Readonly<Record<FactId, FactSpec>> = {
  age: {
    id: "age",
    label: "Age",
    short: "age",
    kind: "count",
    max: 120,
    likely: [16, 120],
    question: "How old are you?",
  },
  children: {
    id: "children",
    label: "Children at home",
    short: "children",
    kind: "count",
    max: 15,
    likely: [0, 15],
    question: "How many children under 18 live with you?",
  },
  income: {
    id: "income",
    label: "Household income a month",
    short: "income",
    kind: "money",
    max: 1_000_000,
    likely: [0, 1_000_000],
    question: "How much money does your household get in a month, before tax?",
  },
  rent: {
    id: "rent",
    label: "Rent a month",
    short: "rent",
    kind: "money",
    max: 1_000_000,
    likely: [0, 1_000_000],
    question: "How much rent do you pay a month?",
    skip: "I pay no rent",
    skipShort: "no rent",
  },
  renting: {
    id: "renting",
    label: "Renting",
    short: "renting",
    kind: "yesno",
    max: 0,
    likely: [0, 0],
    question: "Do you rent the home you live in?",
  },
  work: {
    id: "work",
    label: "Work",
    short: "work",
    kind: "work",
    max: 0,
    likely: [0, 0],
    question: "What is your work situation?",
  },
  noticeDays: {
    id: "noticeDays",
    label: "Notice of rent increase",
    short: "notice",
    kind: "days",
    max: 3650,
    likely: [0, 730],
    question: "How long did the rent increase notice give you before the new rent starts?",
    skip: "I have no rent increase notice",
    skipShort: "no notice",
  },
  tenancyMonths: {
    id: "tenancyMonths",
    label: "Time in this home",
    short: "time in the home",
    kind: "months",
    max: 1200,
    likely: [0, 1200],
    question: "How long have you lived in this home?",
  },
};

export function isNumberFact(id: FactId): id is NumberFactId {
  return id !== "renting" && id !== "work";
}

export function emptyFacts(): Facts {
  return {
    age: MISSING,
    children: MISSING,
    income: MISSING,
    rent: MISSING,
    renting: MISSING,
    work: MISSING,
    noticeDays: MISSING,
    tenancyMonths: MISSING,
  };
}

/** `state` if it is a legal state for this fact, otherwise "missing". The form goes through here. */
export function cleanState(id: FactId, state: FactState): FactState {
  const spec = FACTS[id];
  if (state.state === "missing") return MISSING;
  if (state.state === "na") return spec.skip ? NOT_APPLICABLE : MISSING;
  const value = state.value;
  if (spec.kind === "yesno") return typeof value === "boolean" ? known(value) : MISSING;
  if (spec.kind === "work") return (WORK as readonly unknown[]).includes(value) ? known(value) : MISSING;
  if (typeof value !== "number" || !Number.isFinite(value)) return MISSING;
  const whole = Math.round(value);
  return whole >= 0 && whole <= spec.max ? known(whole) : MISSING;
}

export function withFact(facts: Facts, id: FactId, state: FactState): Facts {
  return { ...facts, [id]: cleanState(id, state) };
}

/** 5800 as "5,800". */
export function group(value: number): string {
  const whole = Math.trunc(Math.abs(value));
  return `${value < 0 ? "-" : ""}${String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
}

const count = (value: number, one: string, many: string) => `${group(value)} ${value === 1 ? one : many}`;

export function formatMonths(months: number): string {
  if (months < 24) return count(months, "month", "months");
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return rest === 0 ? count(years, "year", "years") : `${count(years, "year", "years")} ${count(rest, "month", "months")}`;
}

function formatNumber(kind: FactKind, value: number): string {
  if (kind === "money") return `${group(value)} crowns`;
  if (kind === "days") return count(value, "day", "days");
  if (kind === "months") return formatMonths(value);
  return group(value);
}

export function formatValue(id: FactId, value: FactValue): string {
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "string") return value;
  return formatNumber(FACTS[id].kind, value);
}

export function formatState(id: FactId, state: FactState): string {
  if (state.state === "known") return formatValue(id, state.value);
  return state.state === "na" ? "none" : "not known";
}

/* ---------- Numbers in a text ---------- */

export type DurationUnit = "day" | "week" | "month" | "year";

/**
 * What an amount of money is counted by, when one of the listed period words stands next to it.
 * A short word list, not a reading of the sentence: "400 each Friday" has no word on the list.
 */
export type Period = "hour" | "day" | "week" | "fortnight" | "month" | "quarter" | "year";

export type NumberToken = {
  /** The number, rounded to a whole one. It is the written number only when `exact` equals it. */
  value: number;
  /** The number exactly as written: 1.5 for "1.5 years", 2000 for "two thousand". */
  exact: number;
  /** Where it stands in the text. */
  start: number;
  end: number;
  raw: string;
  /** The unit of time written right after it, if any ("3 weeks"). */
  unit: DurationUnit | null;
  /** The end of that unit word, or `end` when there is none. */
  unitEnd: number;
  /** A word-number ("two", "no kids", "a" in "in a month") or digits. */
  written: "digits" | "word";
  /** What the amount is counted by, when the text says so: "400 a week", "my yearly pay is 30,000". */
  per: Period | null;
  /** The one fact a phrase can be about: "no kids" counts children and is never an amount. */
  only: FactId | null;
  /** One part of a longer length of time: the "1 year" of "a year and a half", the "2 years" of "2 years and 3 months". */
  partial: boolean;
};

const ONES: Readonly<Record<string, number>> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};

const TENS: Readonly<Record<string, number>> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

const SMALL_ONES = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const NOT_IN_A_WORD = String.raw`(?<![\p{L}\d])`;

const NUMBER_PATTERN = new RegExp(
  [
    // 5.8k, 6k
    String.raw`${NOT_IN_A_WORD}(?<kilo>\d+(?:[.,]\d+)?)\s?k\b`,
    // 5,800 / 5.800 / 5 800, with optional cents
    String.raw`${NOT_IN_A_WORD}(?<grouped>\d{1,3}(?:[,.'\u00a0\u202f ]\d{3})+)(?<groupedCents>[.,]\d{1,2})?(?!\d)`,
    // 34 / 5800 / 5800.50
    String.raw`${NOT_IN_A_WORD}(?<plain>\d+)(?<plainCents>[.,]\d{1,2})?(?!\d)`,
    // "no kids" is a written zero
    String.raw`\b(?<none>no\s+(?:kids?|child(?:ren)?|dependa?nts?))\b`,
    // "in a month", "for a year"
    String.raw`(?<=\b(?:in|within|for|after)\s+)(?<article>an?)(?=\s+(?:day|week|month|year)s?\b)`,
    // twenty, thirty-four
    String.raw`\b(?<tens>${Object.keys(TENS).join("|")})(?:[\s-](?<ones>${SMALL_ONES.join("|")}))?\b`,
    // zero to nineteen
    String.raw`\b(?<word>${Object.keys(ONES).join("|")})\b`,
  ].join("|"),
  "giu",
);

const UNIT_AFTER = /^[\s-]{0,2}(day|week|wk|month|year|yr)s?\b/i;
const UNIT_NAMES: Readonly<Record<string, DurationUnit>> = {
  day: "day",
  week: "week",
  wk: "week",
  month: "month",
  year: "year",
  yr: "year",
};

const decimal = (digits: string, cents: string | undefined) =>
  Number(`${digits}${cents ? `.${cents.slice(1)}` : ""}`);

/** "two thousand", "9 hundred", "5 grand": the word after a number that multiplies it. */
const MAGNITUDE_AFTER = /^[\s-]{1,2}(hundred|thousand|grand|million)\b/i;
const MAGNITUDES: Readonly<Record<string, number>> = { hundred: 100, thousand: 1000, grand: 1000, million: 1_000_000 };

/** "no one", "the one", "one of them": the word "one" that is not a count. */
const PRONOUN_BEFORE = /\b(?:no|any|every|some|each|the|this|that|which)\s+$/i;
const OF_AFTER = /^\s+of\b/i;

const PER_AFTER =
  /^\s{0,2}(?:crowns?\s{1,2})?(?:(?:a|an|per|each|every)\s{1,2}|\/\s?)(hour|hr|day|week|wk|fortnight|month|quarter|year|yr|annum)\b|^\s{0,2}(?:crowns?\s{1,2})?(hourly|daily|weekly|biweekly|bi-weekly|fortnightly|monthly|quarterly|yearly|annually)\b/i;
const EVERY_TWO_WEEKS = /^\s{0,2}(?:crowns?\s{1,2})?every\s{1,2}(?:other|second|two|2)\s{1,2}weeks?\b/i;
const PER_BEFORE =
  /\b(hourly|daily|weekly|biweekly|bi-weekly|fortnightly|monthly|quarterly|yearly|annual|annually)\b[^.;!?\d]{0,24}$/i;
const PERIODS: Readonly<Record<string, Period>> = {
  // An hourly wage is the commonest way part-time pay is written: "15 an hour" is not 15 a month.
  hour: "hour",
  hr: "hour",
  hourly: "hour",
  day: "day",
  daily: "day",
  week: "week",
  wk: "week",
  weekly: "week",
  fortnight: "fortnight",
  fortnightly: "fortnight",
  biweekly: "fortnight",
  "bi-weekly": "fortnight",
  month: "month",
  monthly: "month",
  quarter: "quarter",
  quarterly: "quarter",
  year: "year",
  yr: "year",
  annum: "year",
  yearly: "year",
  annual: "year",
  annually: "year",
};

function periodOf(text: string, start: number, end: number): Period | null {
  const after = text.slice(end, end + 30);
  const stated = PER_AFTER.exec(after);
  if (stated) return PERIODS[(stated[1] ?? stated[2] ?? "").toLowerCase()] ?? null;
  if (EVERY_TWO_WEEKS.test(after)) return "fortnight";
  const before = PER_BEFORE.exec(text.slice(Math.max(0, start - 40), start));
  return before ? (PERIODS[before[1]!.toLowerCase()] ?? null) : null;
}

/** After a length of time: "and a half", "and a month". Between two lengths of time: "and", "plus", "&". */
const AND_A_HALF = /^\s*(?:,\s*)?(?:and|&|plus)\s+(?:a\s+half|an?\s+(?:day|week|month|year))\b/i;
const AND_MORE = /^\s*(?:,\s*)?(?:and|&|plus)\s+$/i;

/** Three decimals are plenty for what people write, and they keep 5.8 × 1000 at 5800. */
const tidyNumber = (value: number) => Math.round(value * 1000) / 1000;

/**
 * Every number written in `text`, as digits or as words, with the unit of time after it. A number
 * keeps its exact value ("1.5" stays 1.5), a multiplier word is applied ("two thousand five
 * hundred" is 2,500, not 2), and "one" as a pronoun ("no one") is not a number.
 */
export function numbersIn(text: string): NumberToken[] {
  type Found = { exact: number; start: number; end: number; written: NumberToken["written"]; only: FactId | null; scale: number | null };
  const found: Found[] = [];
  for (const match of text.matchAll(NUMBER_PATTERN)) {
    const groups = match.groups ?? {};
    const start = match.index ?? 0;
    let end = start + match[0].length;
    let exact: number;
    let written: NumberToken["written"] = "digits";
    let only: FactId | null = null;
    let scalable = true;
    let pronoun = false;
    if (groups.kilo !== undefined) {
      exact = Number(groups.kilo.replace(",", ".")) * 1000;
      scalable = false;
    } else if (groups.grouped !== undefined) exact = decimal(groups.grouped.replace(/\D/g, ""), groups.groupedCents);
    else if (groups.plain !== undefined) exact = decimal(groups.plain, groups.plainCents);
    else {
      written = "word";
      if (groups.none !== undefined) {
        exact = 0;
        only = "children";
        scalable = false;
      } else if (groups.article !== undefined) {
        exact = 1;
        scalable = false;
      } else if (groups.tens !== undefined) {
        exact = (TENS[groups.tens.toLowerCase()] ?? 0) + (groups.ones ? (ONES[groups.ones.toLowerCase()] ?? 0) : 0);
      } else {
        const word = (groups.word ?? "").toLowerCase();
        exact = ONES[word] ?? Number.NaN;
        pronoun = word === "one" && (PRONOUN_BEFORE.test(text.slice(Math.max(0, start - 8), start)) || OF_AFTER.test(text.slice(end, end + 5)));
      }
    }
    if (!Number.isFinite(exact)) continue;
    let scale: number | null = null;
    const big = scalable ? MAGNITUDE_AFTER.exec(text.slice(end, end + 12)) : null;
    if (big) {
      scale = MAGNITUDES[big[1]!.toLowerCase()] ?? 1;
      exact *= scale;
      end += big[0].length;
    }
    if (pronoun && scale === null) continue;
    exact = tidyNumber(exact);

    // "two thousand" + "five hundred" + "fifty": the parts of one number.
    const last = found[found.length - 1];
    if (
      last &&
      last.scale !== null &&
      only === null &&
      Number.isInteger(exact) &&
      exact < last.scale &&
      /^[\s-]{1,2}(?:and[\s-]{1,2})?$/i.test(text.slice(last.end, start))
    ) {
      last.exact += exact;
      last.end = end;
      last.scale = scale;
      continue;
    }
    found.push({ exact, start, end, written, only, scale });
  }

  const tokens = found.map(({ exact, start, end, written, only }): NumberToken => {
    const after = UNIT_AFTER.exec(text.slice(end, end + 12));
    const unitEnd = after ? end + after[0].length : end;
    return {
      value: Math.round(exact),
      exact,
      start,
      end,
      raw: text.slice(start, end),
      unit: after ? (UNIT_NAMES[after[1]!.toLowerCase()] ?? null) : null,
      unitEnd,
      written,
      per: periodOf(text, start, end),
      only,
      partial: after !== null && AND_A_HALF.test(text.slice(unitEnd, unitEnd + 20)),
    };
  });
  // "2 years and 3 months": neither part alone is the length of time the text gives.
  for (let index = 0; index + 1 < tokens.length; index++) {
    const here = tokens[index]!;
    const next = tokens[index + 1]!;
    if (here.unit !== null && next.unit !== null && AND_MORE.test(text.slice(here.unitEnd, next.start))) {
      here.partial = true;
      next.partial = true;
    }
  }
  return tokens;
}

/* ---------- Units: converted by code ---------- */

export const DAYS_IN_A_WEEK = 7;
export const DAYS_IN_A_MONTH = 30;
export const MONTHS_IN_A_YEAR = 12;

export type Converted = {
  value: number;
  /** The sum as the page shows it ("3 weeks × 7 = 21 days"), or null when nothing was converted. */
  sum: string | null;
  /** Which counting rules of the ordinance the sum used. */
  used: ReadonlyArray<"week" | "month" | "year">;
};

/** A length of time in the unit a fact is stored in: days for a notice, months for a tenancy. */
export function convertDuration(amount: number, unit: DurationUnit, into: "days" | "months"): Converted {
  const said = count(amount, unit, `${unit}s`);
  if (into === "days") {
    if (unit === "day") return { value: amount, sum: null, used: [] };
    if (unit === "week") {
      const value = amount * DAYS_IN_A_WEEK;
      return { value, sum: `${said} × ${DAYS_IN_A_WEEK} = ${count(value, "day", "days")}`, used: ["week"] };
    }
    if (unit === "month") {
      const value = amount * DAYS_IN_A_MONTH;
      return { value, sum: `${said} × ${DAYS_IN_A_MONTH} = ${count(value, "day", "days")}`, used: ["month"] };
    }
    const value = amount * MONTHS_IN_A_YEAR * DAYS_IN_A_MONTH;
    return {
      value,
      sum: `${said} × ${MONTHS_IN_A_YEAR} × ${DAYS_IN_A_MONTH} = ${count(value, "day", "days")}`,
      used: ["year", "month"],
    };
  }
  if (unit === "month") return { value: amount, sum: null, used: [] };
  if (unit === "year") {
    const value = amount * MONTHS_IN_A_YEAR;
    return { value, sum: `${said} × ${MONTHS_IN_A_YEAR} = ${count(value, "month", "months")}`, used: ["year"] };
  }
  const days = unit === "week" ? amount * DAYS_IN_A_WEEK : amount;
  const value = Math.floor(days / DAYS_IN_A_MONTH);
  return {
    value,
    sum:
      unit === "week"
        ? `${said} × ${DAYS_IN_A_WEEK} ÷ ${DAYS_IN_A_MONTH} = ${count(value, "month", "months")}, rounded down`
        : `${said} ÷ ${DAYS_IN_A_MONTH} = ${count(value, "month", "months")}, rounded down`,
    used: unit === "week" ? ["week", "month"] : ["month"],
  };
}

/* ---------- A model's reply about a number: kept only if it is in the text ---------- */

/**
 * For an amount of money that was kept: "written" when a monthly period word stands next to it
 * ("5,800 a month"), "assumed" when code found no period word next to it. The page then counts
 * the amount as monthly and says so on the chip, so the visitor can correct it. "Assumed" means
 * the word list found nothing, not that the text gives no period: "400 each Friday" is assumed.
 */
export type PeriodRead = "written" | "assumed";

export function periodRead(token: NumberToken): PeriodRead {
  return token.per === null ? "assumed" : "written";
}

export type ReplyCheck =
  | {
      kind: "kept";
      value: number;
      /** For an amount of money: whether the text gives its period. */
      period?: PeriodRead;
      /** Which number of the text it is: no other fact may take it. */
      tokenIndex: number;
      token: NumberToken;
      /** The reply as understood: "3 weeks". */
      said: string;
      sum: string | null;
      used: ReadonlyArray<"week" | "month" | "year">;
    }
  | { kind: "not-said" }
  | { kind: "refused"; problem: string };

const SAYS_NOTHING = /\b(?:no|not|none|nothing|unknown|unclear|null)\b|n\/a|doesn't/i;
/** The answer the prompt asks for when the text does not say. What follows it is chatter, not a fact. */
const STARTS_WITH_NONE = /^[\s"'“‘*([]*none\b/i;
const ONE_UNIT = /\b(?:an?|one)\s+(day|week|wk|month|year|yr)s?\b/i;
const PERIOD_WORDS: Readonly<Record<Period, string>> = {
  hour: "an hourly",
  day: "a daily",
  week: "a weekly",
  fortnight: "a fortnightly",
  month: "a monthly",
  quarter: "a quarterly",
  year: "a yearly",
};

/**
 * Checks what a model answered for a number fact against the numbers the visitor wrote.
 * `tokens` are `numbersIn(text)`; `claims` says which of them other facts already took.
 */
export function checkNumberReply(
  reply: string,
  fact: NumberFactId,
  tokens: readonly NumberToken[],
  claims: ReadonlyMap<number, FactId>,
): ReplyCheck {
  const spec = FACTS[fact];
  const duration = spec.kind === "days" || spec.kind === "months";
  // "NONE. The text only gives 5,800, as income." says none: the number after it is not an answer.
  if (STARTS_WITH_NONE.test(reply)) return { kind: "not-said" };
  const said = numbersIn(reply);
  let value: number;
  let unit: DurationUnit | null;
  const first = said[0];
  if (first) {
    if (first.exact !== first.value) {
      // "1.5 years" is not "2 years": a fact is the written number or nothing.
      return {
        kind: "refused",
        problem: `"${reply.slice(first.start, first.unitEnd).trim()}" is not a whole number, and code does not round a fact.`,
      };
    }
    value = first.value;
    unit = first.unit;
  } else {
    const one = duration ? ONE_UNIT.exec(reply) : null;
    if (!one) {
      if (reply.trim() === "" || SAYS_NOTHING.test(reply)) return { kind: "not-said" };
      return { kind: "refused", problem: "The reply held no number." };
    }
    value = 1;
    unit = UNIT_NAMES[one[1]!.toLowerCase()] ?? null;
  }

  if (duration && !unit) {
    return { kind: "refused", problem: `"${group(value)}" has no unit (days, weeks, months or years).` };
  }
  const shown = duration && unit ? count(value, unit, `${unit}s`) : group(value);

  // A length of time must match number and unit. An age may be "22 years old". A count of
  // children or an amount of money is never a number that the text gives as a length of time,
  // and "no kids" is a count of children and nothing else. Only a number written whole counts:
  // "1.5" in the text is neither 1 nor 2. And a number with a period word next to it ("40 an
  // hour", "5,800 a month") is an amount of money: never an age or a count of children.
  const asAmount = (token: NumberToken) => token.per !== null && spec.kind !== "money";
  const fits = (token: NumberToken) => {
    if (token.only !== null && token.only !== fact) return false;
    if (asAmount(token)) return false;
    return duration ? token.unit === unit : token.unit === null || (fact === "age" && token.unit === "year");
  };
  const written = tokens.map((token, index) => ({ token, index })).filter(({ token }) => token.exact === value);
  let same = written.filter(({ token }) => fits(token));
  if (same.length === 0) {
    const asTime = duration ? undefined : written.find(({ token }) => token.unit !== null)?.token;
    const about = written.find(({ token }) => token.only !== null && token.only !== fact)?.token;
    const amount = duration ? undefined : written.find(({ token }) => asAmount(token))?.token;
    return {
      kind: "refused",
      problem: asTime
        ? `"${shown}" stands in the text as "${count(asTime.value, asTime.unit!, `${asTime.unit!}s`)}", a length of time.`
        : about
          ? `"${shown}" stands in the text as "${about.raw}", which is about ${FACTS[about.only!].short}.`
          : amount
            ? `"${shown}" has a period word next to it in the text, so code takes it for an amount of money, not for ${spec.short}.`
            : `"${shown}" is not written in the text.`,
    };
  }

  // Income and rent are counted by the month. "400 a week" is written, but it is not a monthly
  // amount, and turning it into one is a sum nobody asked code to guess at.
  if (spec.kind === "money") {
    const monthly = same.filter(({ token }) => token.per === null || token.per === "month");
    if (monthly.length === 0) {
      return {
        kind: "refused",
        problem: `"${shown}" is ${PERIOD_WORDS[same[0]!.token.per!]} amount in the text, not a monthly one, and code does not convert it.`,
      };
    }
    same = monthly;
  }

  // "a year and a half" is not "1 year", and adding the parts up is not a sum code was given.
  if (duration) {
    const whole = same.filter(({ token }) => !token.partial);
    if (whole.length === 0) {
      return {
        kind: "refused",
        problem: `"${shown}" is only part of a longer time in the text, and code does not add the parts up.`,
      };
    }
    same = whole;
  }

  const free = same.filter(({ index }) => !claims.has(index));
  if (free.length === 0) {
    const taker = claims.get(same[0]!.index)!;
    return { kind: "refused", problem: `"${shown}" is already used for "${FACTS[taker].label}".` };
  }
  const pick = free.find(({ token }) => token.unit === null) ?? free[0]!;

  const converted: Converted =
    duration && unit
      ? convertDuration(value, unit, spec.kind === "days" ? "days" : "months")
      : { value, sum: null, used: [] };
  const [low, high] = spec.likely;
  if (converted.value < low || converted.value > high) {
    return {
      kind: "refused",
      problem: `"${shown}" is outside the range this page accepts for "${spec.label}" (${group(low)} to ${group(high)}).`,
    };
  }
  return {
    kind: "kept",
    value: converted.value,
    ...(spec.kind === "money" ? { period: periodRead(pick.token) } : {}),
    tokenIndex: pick.index,
    token: pick.token,
    said: shown,
    sum: converted.sum,
    used: converted.used,
  };
}

/* ---------- Rules: a table of conditions ---------- */

export type Compare = "<" | "<=" | ">" | ">=";

export type Atom =
  | { readonly fact: NumberFactId; readonly op: Compare; readonly value: number }
  | { readonly renting: boolean }
  | { readonly work: readonly Work[] }
  /** The visitor has this at all (a rent increase notice was received). */
  | { readonly given: FactId }
  /** The first fact is more than `over` percent of the second. */
  | { readonly share: readonly [NumberFactId, NumberFactId]; readonly over: number };

export type Cond = { readonly all: readonly Cond[] } | { readonly any: readonly Cond[] } | Atom;

export type Rule = {
  id: string;
  name: string;
  when: Cond;
  /** The line of the ordinance the rule rests on. */
  line: number;
  /** Words the cited line must hold, beyond the figures of `when`. */
  quote?: readonly string[];
  /**
   * What the page says when `when` holds: what the ordinance line gives, then the visitor's own
   * figures. Information, never a conclusion about the visitor's case ("you qualify", "the notice
   * is invalid"). `{line}` and `{fact}` are filled by code; every number written here must stand
   * in the cited line. When `when` does not hold, code builds the sentence from the comparison
   * that failed (`screen`).
   */
  met: string;
  /**
   * Who a letter goes to when the rule is met, and the sentences it adds; `{fact}` is filled by
   * code. A point states a fact and, to a landlord, ends in a question. It claims nothing.
   */
  letter?: { readonly to: "landlord" | "office"; readonly point: string };
  /** A rule about a rent increase: `days` is the notice it requires, `freeze` bars any increase for now. */
  increase?: { readonly days: number } | { readonly freeze: true };
  /** The days of the year (month, day) between which the rule is in force. */
  season?: { readonly from: readonly [number, number]; readonly to: readonly [number, number] };
};

export type Truth = boolean | null;

const isAll = (cond: Cond): cond is { readonly all: readonly Cond[] } => "all" in cond;
const isAny = (cond: Cond): cond is { readonly any: readonly Cond[] } => "any" in cond;

/** The atoms of a condition, in order; `either` marks those inside an "any". */
export function atomsOf(cond: Cond, either = false): Array<{ atom: Atom; either: boolean }> {
  if (isAll(cond)) return cond.all.flatMap((part) => atomsOf(part, either));
  if (isAny(cond)) return cond.any.flatMap((part) => atomsOf(part, true));
  return [{ atom: cond, either }];
}

function factsOfAtom(atom: Atom): FactId[] {
  if ("fact" in atom) return [atom.fact];
  if ("renting" in atom) return ["renting"];
  if ("work" in atom) return ["work"];
  if ("given" in atom) return [atom.given];
  return [...atom.share];
}

/** The facts a condition reads, each once, in chip order. */
export function factsIn(cond: Cond): FactId[] {
  const seen = new Set(atomsOf(cond).flatMap(({ atom }) => factsOfAtom(atom)));
  return FACT_ORDER.filter((id) => seen.has(id));
}

function compare(left: number, op: Compare, right: number): boolean {
  if (op === "<") return left < right;
  if (op === "<=") return left <= right;
  if (op === ">") return left > right;
  return left >= right;
}

/** An atom's truth: null while a fact it reads is missing. A fact that does not apply fails it. */
export function truthOfAtom(atom: Atom, facts: Facts): Truth {
  if ("share" in atom) {
    const top = facts[atom.share[0]];
    const bottom = facts[atom.share[1]];
    if (top.state === "na" || bottom.state === "na") return false;
    if (top.state === "missing" || bottom.state === "missing") return null;
    // Whole numbers only: no division, no rounding.
    return (top.value as number) * 100 > atom.over * (bottom.value as number);
  }
  const id = factsOfAtom(atom)[0]!;
  const state = facts[id];
  if (state.state === "na") return false;
  if (state.state === "missing") return null;
  if ("fact" in atom) return compare(state.value as number, atom.op, atom.value);
  if ("renting" in atom) return state.value === atom.renting;
  if ("work" in atom) return (atom.work as readonly FactValue[]).includes(state.value);
  return true;
}

/**
 * Three-valued truth: decided as soon as the known facts settle it, null otherwise. `flipped`
 * names atoms (the objects themselves) whose comparison is taken the other way: that is how
 * `weigh` asks whether an amount close to the line's figure is what decides the rule.
 */
export function truthOf(cond: Cond, facts: Facts, flipped?: ReadonlySet<Atom>): Truth {
  if (isAll(cond)) {
    let open = false;
    for (const part of cond.all) {
      const truth = truthOf(part, facts, flipped);
      if (truth === false) return false;
      if (truth === null) open = true;
    }
    return open ? null : true;
  }
  if (isAny(cond)) {
    let open = false;
    for (const part of cond.any) {
      const truth = truthOf(part, facts, flipped);
      if (truth === true) return true;
      if (truth === null) open = true;
    }
    return open ? null : false;
  }
  const truth = truthOfAtom(cond, facts);
  return truth !== null && flipped?.has(cond) ? !truth : truth;
}

const FAR = 1_000_000_000;

function thresholdProbes(cond: Cond, fact: FactId): number[] {
  const out = new Set<number>([0, FAR]);
  for (const { atom } of atomsOf(cond)) {
    if (!("fact" in atom) || atom.fact !== fact) continue;
    for (const value of [atom.value - 1, atom.value, atom.value + 1]) if (value >= 0) out.add(value);
  }
  return [...out];
}

/**
 * The values worth trying for a missing fact: one on each side of every point where an atom of
 * this condition flips, and "does not apply" where the fact allows it. No other value could give
 * the condition an outcome these do not.
 */
function probesFor(cond: Cond, fact: FactId, facts: Facts): FactState[] {
  const spec = FACTS[fact];
  if (spec.kind === "yesno") return [known(true), known(false)];
  if (spec.kind === "work") return WORK.map((value) => known(value));
  const values = new Set(thresholdProbes(cond, fact));
  for (const { atom } of atomsOf(cond)) {
    if (!("share" in atom)) continue;
    const [top, bottom] = atom.share;
    if (fact !== top && fact !== bottom) continue;
    const other = facts[fact === top ? bottom : top];
    const others = other.state === "known" ? [other.value as number] : thresholdProbes(cond, fact === top ? bottom : top);
    for (const value of others) {
      const edge = fact === top ? Math.floor((atom.over * value) / 100) : Math.floor((100 * value) / atom.over);
      for (const near of [edge - 1, edge, edge + 1]) if (near >= 0) values.add(near);
    }
  }
  const out = [...values].map((value) => known(value));
  if (spec.skip) out.push(NOT_APPLICABLE);
  return out;
}

const MAX_COMBINATIONS = 250_000;

export type Decision = {
  /** true or false when no answer to the missing facts could change it; null while one could. */
  truth: Truth;
  /** The missing facts whose answer could change the outcome. */
  dependsOn: FactId[];
};

/**
 * Decides a condition exactly. Where quick three-valued logic leaves it open, this tries every
 * combination of the values worth trying for the missing facts. If they all agree, the condition
 * is decided although a fact is missing. If not, `dependsOn` lists the facts that can tip it.
 * `flipped` is passed on to `truthOf`.
 */
export function decide(cond: Cond, facts: Facts, flipped?: ReadonlySet<Atom>): Decision {
  const quick = truthOf(cond, facts, flipped);
  if (quick !== null) return { truth: quick, dependsOn: [] };
  const missing = factsIn(cond).filter((id) => facts[id].state === "missing");
  const choices = missing.map((id) => probesFor(cond, id, facts));
  const total = choices.reduce((product, list) => product * list.length, 1);
  if (missing.length === 0 || total > MAX_COMBINATIONS) return { truth: null, dependsOn: missing };

  const strides: number[] = [];
  let stride = 1;
  for (const list of choices) {
    strides.push(stride);
    stride *= list.length;
  }
  const outcomes: boolean[] = [];
  for (let index = 0; index < total; index++) {
    const tried: Record<FactId, FactState> = { ...facts };
    missing.forEach((id, slot) => {
      const list = choices[slot]!;
      tried[id] = list[Math.floor(index / strides[slot]!) % list.length]!;
    });
    outcomes.push(truthOf(cond, tried, flipped) === true);
  }
  const firstOutcome = outcomes[0]!;
  if (outcomes.every((outcome) => outcome === firstOutcome)) return { truth: firstOutcome, dependsOn: [] };

  const dependsOn = missing.filter((_, slot) => {
    const size = choices[slot]!.length;
    const step = strides[slot]!;
    for (let index = 0; index < total; index++) {
      if (Math.floor(index / step) % size !== 0) continue;
      for (let other = 1; other < size; other++) {
        if (outcomes[index + other * step] !== outcomes[index]) return true;
      }
    }
    return false;
  });
  return { truth: null, dependsOn };
}

/* ---------- The ordinance, and citations checked against it ---------- */

export type Ordinance = { readonly name: string; readonly lines: readonly string[] };

export function ordinanceFrom(name: string, text: string): Ordinance {
  return { name, lines: text.split("\n") };
}

/** Line `line` of the ordinance (the first line is 1), or null when there is no such line. */
export function lineOf(ordinance: Ordinance, line: number): string | null {
  if (!Number.isInteger(line) || line < 1 || line > ordinance.lines.length) return null;
  return ordinance.lines[line - 1] ?? null;
}

const fold = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export type CitationCheck = {
  ok: boolean;
  line: number;
  /** The line's text, or "" when the line does not exist. */
  text: string;
  /** What the line had to hold, and what of that it does not. */
  needs: string[];
  missing: string[];
  /** Why the citation failed, in plain words. */
  problem?: string;
};

const digitsIn = (text: string) =>
  numbersIn(text)
    .filter((token) => token.written === "digits")
    .map((token) => group(token.value));

/** A template without its `{line}` and `{fact}` marks: what is left is what the rule itself states. */
const withoutMarks = (template: string) => template.replace(/\{\w+\}/g, " ");

/**
 * Everything a rule states as fact: the figures and work labels of its condition, the numbers in
 * its result sentence and in its letter sentences, the notice it tells the letter to count, the
 * days its season runs between, and its `quote`. The cited line has to hold every one, so a rule
 * cannot say "60 days" over a line that says 30.
 */
export function figuresOf(rule: Rule): string[] {
  const needs: string[] = [];
  for (const { atom } of atomsOf(rule.when)) {
    if ("fact" in atom) needs.push(group(atom.value));
    else if ("share" in atom) needs.push(String(atom.over));
    else if ("work" in atom) needs.push(...atom.work);
  }
  needs.push(...digitsIn(withoutMarks(rule.met)), ...digitsIn(withoutMarks(rule.letter?.point ?? "")));
  if (rule.increase && "days" in rule.increase) needs.push(group(rule.increase.days));
  if (rule.season) needs.push(formatDayOfYear(rule.season.from), formatDayOfYear(rule.season.to));
  needs.push(...(rule.quote ?? []));
  return [...new Set(needs)];
}

export type CountingLines = Readonly<Record<"week" | "month" | "year", number>>;

/** Checks that the lines named for the counting of time hold the very factors `convertDuration` uses. */
export function verifyCounting(
  ordinance: Ordinance,
  lines: CountingLines,
): Record<"week" | "month" | "year", CitationCheck> {
  return {
    week: verifyLine(ordinance, lines.week, [String(DAYS_IN_A_WEEK), "week"]),
    month: verifyLine(ordinance, lines.month, [String(DAYS_IN_A_MONTH), "month"]),
    year: verifyLine(ordinance, lines.year, [String(MONTHS_IN_A_YEAR), "year"]),
  };
}

/** Checks that `line` exists, is not blank, and holds every one of `needs`. */
export function verifyLine(ordinance: Ordinance, line: number, needs: readonly string[]): CitationCheck {
  const text = lineOf(ordinance, line);
  if (text === null) {
    return {
      ok: false,
      line,
      text: "",
      needs: [...needs],
      missing: [...needs],
      problem: `The ordinance has no line ${line}.`,
    };
  }
  if (text.trim() === "") {
    return { ok: false, line, text, needs: [...needs], missing: [...needs], problem: `Line ${line} is blank.` };
  }
  const numbers = new Set(numbersIn(text).map((token) => token.exact));
  const folded = ` ${fold(text)} `;
  const missing = needs.filter((need) => {
    const asNumber = numbersIn(need);
    const only = asNumber[0];
    if (asNumber.length === 1 && only && only.raw.length === need.trim().length) return !numbers.has(only.exact);
    return !folded.includes(` ${fold(need)} `);
  });
  return {
    ok: missing.length === 0,
    line,
    text,
    needs: [...needs],
    missing,
    ...(missing.length > 0
      ? { problem: `Line ${line} does not say ${missing.map((need) => `"${need}"`).join(" or ")}.` }
      : {}),
  };
}

export function verifyCitation(rule: Rule, ordinance: Ordinance): CitationCheck {
  return verifyLine(ordinance, rule.line, figuresOf(rule));
}

/* ---------- Dates: given, never read from a clock ---------- */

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

function parseDay(iso: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) throw new Error(`"${iso}" is not a date like 2026-12-19.`);
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

/** `iso` plus `days`, as an ISO date. */
export function addDays(iso: string, days: number): string {
  const { year, month, day } = parseDay(iso);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** 2026-12-19 as "19 December 2026". */
export function formatDate(iso: string): string {
  const { year, month, day } = parseDay(iso);
  return `${day} ${MONTH_NAMES[month - 1] ?? "?"} ${year}`;
}

/** A day of the year, (month, day), as "1 December". */
export function formatDayOfYear(day: readonly [number, number]): string {
  return `${day[1]} ${MONTH_NAMES[day[0] - 1] ?? "?"}`;
}

/** Whether the day lies between two days of the year (month, day), also across New Year. */
export function inSeason(iso: string, from: readonly [number, number], to: readonly [number, number]): boolean {
  const { month, day } = parseDay(iso);
  const at = month * 100 + day;
  const start = from[0] * 100 + from[1];
  const end = to[0] * 100 + to[1];
  return start <= end ? at >= start && at <= end : at >= start || at <= end;
}

/* ---------- Screening: the whole table against the facts ---------- */

export type Outcome = "met" | "not-met" | "open" | "withheld";

/** One atom as the page shows it: what the visitor has, what the rule looks for, and whether it holds. */
export type TraceItem = {
  label: string;
  have: string;
  need: string;
  truth: Truth;
  /** One of several alternatives: any one of them is enough. */
  either: boolean;
  /** The facts this line reads, so the page can say when one of them is only the model's reading. */
  facts: FactId[];
  /** An amount within 5% of the ordinance's figure, where that comparison decides the rule. */
  close: boolean;
};

/**
 * A money figure that lies close to the figure of the ordinance line, in a comparison that
 * decides the rule: were it to fall on the other side, the page would say something else.
 */
export type CloseCall = {
  /** Which atom of the rule's condition, in `atomsOf` order: the same place in the trace. */
  atom: number;
  /** The amounts compared: one fact, or the two of a share. */
  facts: NumberFactId[];
  /** What is compared, the visitor's figure and the figure of the ordinance line, as the page shows them. */
  label: string;
  have: string;
  limit: string;
};

export type RuleResult = {
  rule: Rule;
  /**
   * Whether the condition holds for the facts as given. "open" while a missing fact could change
   * what the page says, which includes whether an amount close to the line's figure matters.
   */
  outcome: Outcome;
  /** For an open rule: the missing facts that could decide it. */
  dependsOn: FactId[];
  trace: TraceItem[];
  citation: CitationCheck;
  /** Amounts within 5% of a deciding figure. Not empty: the page gives no plain yes or no (`standingOf`). */
  close: CloseCall[];
  /** The result as the page words it: what the ordinance line gives, then the visitor's figures. */
  says: string;
  /** For a rule with a season: whether `today` lies in it. */
  inForceToday?: boolean;
};

/** How the page files a result: "close" takes the place of a plain "met" or "not-met". */
export type Standing = Outcome | "close";

export function standingOf(result: Pick<RuleResult, "outcome" | "close">): Standing {
  return result.close.length > 0 ? "close" : result.outcome;
}

const COMPARE_WORDS: Readonly<Record<Compare, string>> = {
  "<": "under",
  "<=": "at most",
  ">": "over",
  ">=": "at least",
};

/** A share for the page, to one decimal. "about" when it was rounded, so 40.03% never reads as "40%". */
export function percent(top: number, bottom: number): string {
  if (bottom <= 0) return top > 0 ? "more than all of it" : "nothing";
  const tenths = Math.round((top * 1000) / bottom);
  const rounded = (top * 1000) % bottom !== 0;
  return `${rounded ? "about " : ""}${group(Math.floor(tenths / 10))}${tenths % 10 === 0 ? "" : `.${tenths % 10}`}%`;
}

function traceOf(atom: Atom, either: boolean, facts: Facts): Omit<TraceItem, "close"> {
  const truth = truthOfAtom(atom, facts);
  if ("share" in atom) {
    const [top, bottom] = atom.share;
    const a = facts[top];
    const b = facts[bottom];
    const have =
      a.state === "known" && b.state === "known"
        ? `${percent(a.value as number, b.value as number)} (${group(a.value as number)} of ${group(b.value as number)})`
        : a.state === "na" || b.state === "na"
          ? "none"
          : "not known";
    return {
      label: `${FACTS[top].label} as a share of ${FACTS[bottom].short}`,
      have,
      need: `over ${atom.over}%`,
      truth,
      either,
      facts: [top, bottom],
    };
  }
  if ("given" in atom) {
    const state = facts[atom.given];
    return {
      label: FACTS[atom.given].label,
      have: state.state === "known" ? "received" : state.state === "na" ? "none" : "not known",
      need: "received",
      truth,
      either,
      facts: [atom.given],
    };
  }
  const id = factsOfAtom(atom)[0]!;
  const need =
    "fact" in atom
      ? `${COMPARE_WORDS[atom.op]} ${formatNumber(FACTS[id].kind, atom.value)}`
      : "renting" in atom
        ? atom.renting
          ? "yes"
          : "no"
        : atom.work.join(" or ");
  return { label: FACTS[id].label, have: formatState(id, facts[id]), need, truth, either, facts: [id] };
}

/** A condition in words, for the audit table: "renting and notice under 60 days". */
export function describeCond(cond: Cond, nested = false): string {
  if (isAll(cond)) {
    const text = cond.all.map((part) => describeCond(part, true)).join(" and ");
    return nested && cond.all.length > 1 ? `(${text})` : text;
  }
  if (isAny(cond)) {
    const text = cond.any.map((part) => describeCond(part, true)).join(" or ");
    return nested && cond.any.length > 1 ? `(${text})` : text;
  }
  if ("share" in cond) return `${FACTS[cond.share[0]].short} over ${cond.over}% of ${FACTS[cond.share[1]].short}`;
  if ("given" in cond) return `a ${FACTS[cond.given].short} was received`;
  if ("renting" in cond) return cond.renting ? "renting" : "not renting";
  if ("work" in cond) return `work is ${cond.work.join(" or ")}`;
  return `${FACTS[cond.fact].short} ${COMPARE_WORDS[cond.op]} ${formatNumber(FACTS[cond.fact].kind, cond.value)}`;
}

/* ---------- Close to the line: an amount within 5% of the figure that decides a rule ---------- */

/** An amount of money counts as close to the ordinance's figure when it lies within this many percent of it. */
export const CLOSE_PERCENT = 5;

/** Whether `figure` lies within `CLOSE_PERCENT` percent of `limit`. Whole numbers only: no division. */
export function withinClose(figure: number, limit: number): boolean {
  return limit > 0 && Math.abs(figure - limit) * 100 <= CLOSE_PERCENT * limit;
}

const isMoney = (id: NumberFactId) => FACTS[id].kind === "money";

/** The comparisons in which a known amount of money lies within 5% of the ordinance's figure. */
function nearAtoms(cond: Cond, facts: Facts): Array<{ atom: Atom; index: number; either: boolean; limit: string }> {
  const near: Array<{ atom: Atom; index: number; either: boolean; limit: string }> = [];
  atomsOf(cond).forEach(({ atom, either }, index) => {
    if ("fact" in atom && isMoney(atom.fact)) {
      const state = facts[atom.fact];
      if (state.state === "known" && withinClose(state.value as number, atom.value)) {
        near.push({ atom, index, either, limit: formatNumber("money", atom.value) });
      }
    } else if ("share" in atom && isMoney(atom.share[0]) && isMoney(atom.share[1])) {
      const top = facts[atom.share[0]];
      const bottom = facts[atom.share[1]];
      if (
        top.state === "known" &&
        bottom.state === "known" &&
        withinClose((top.value as number) * 100, atom.over * (bottom.value as number))
      ) {
        near.push({ atom, index, either, limit: `${atom.over}%` });
      }
    }
  });
  return near;
}

/** A condition as the page files it: `decide`, and what the amounts close to a line's figure add. */
export type Weighed = {
  /** Null while an answer to a missing fact could change what the page says. */
  truth: Truth;
  dependsOn: FactId[];
  /** For a decided condition: the close amounts that decide it. */
  close: CloseCall[];
};

/**
 * Decides a condition the way the page files it. `decide` takes every comparison as the figures
 * give it. Here each comparison in which an amount of money lies within 5% of the ordinance's
 * figure is also tried the other way round, alone and together with the others:
 *
 *  - If some way of taking them leaves the condition open, it is open, and `dependsOn` holds the
 *    missing facts that decide it. So "no answer could change a result" stays true: a missing
 *    age is asked for when it decides whether a close income matters.
 *  - If every way is decided and one gives the other outcome, the condition is close to the
 *    line: `close` lists the comparisons that tip it. A close amount in a rule that fails for
 *    another reason tips nothing and is not listed.
 *
 * Why a margin: "about 5,800", a rounded number, pay counted after tax where the line means
 * before tax. Near the figure of the line such a slip is enough to turn the result round, so the
 * page gives no plain yes or no there. The 5% itself is a choice made for this demo, not a
 * figure from any source.
 */
export function weigh(cond: Cond, facts: Facts): Weighed {
  const exact = decide(cond, facts);
  const near = nearAtoms(cond, facts);
  if (near.length === 0) return { ...exact, close: [] };

  // Every way of taking the close comparisons: bit n of `mask` flips the n-th of them.
  const ways = 1 << near.length;
  const flippedOf = (mask: number) => new Set(near.filter((_, bit) => (mask >> bit) & 1).map(({ atom }) => atom));
  const decisions = [exact];
  for (let mask = 1; mask < ways; mask++) decisions.push(decide(cond, facts, flippedOf(mask)));

  const open = decisions.filter((decision) => decision.truth === null);
  if (open.length > 0) {
    const wanted = new Set(open.flatMap((decision) => decision.dependsOn));
    return { truth: null, dependsOn: FACT_ORDER.filter((id) => wanted.has(id)), close: [] };
  }
  // A close comparison tips the outcome when flipping it, in some company, is what changes it.
  const tips = (bit: number) => {
    for (let mask = 1; mask < ways; mask++) {
      if (!((mask >> bit) & 1)) continue;
      if (decisions[mask]!.truth !== exact.truth && decisions[mask & ~(1 << bit)]!.truth === exact.truth) return true;
    }
    return false;
  };
  const close = near
    .filter((_, bit) => tips(bit))
    .map(({ atom, index, either, limit }): CloseCall => {
      const item = traceOf(atom, either, facts);
      return { atom: index, facts: item.facts as NumberFactId[], label: item.label, have: item.have, limit };
    });
  return { truth: exact.truth, dependsOn: [], close };
}

/** The close amounts that decide a condition (`weigh`): empty while it is open, or when none tips it. */
export function closeCalls(cond: Cond, facts: Facts): CloseCall[] {
  return weigh(cond, facts).close;
}

/* ---------- What the page says about a rule: information, not a conclusion ---------- */

/**
 * Fills a rule's result sentence: `{line}` with the line it cites, `{fact}` with the visitor's
 * fact as the page shows it ("21 days", "5,800 crowns", "not known").
 */
export function fillSays(template: string, facts: Facts, line: number): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => {
    if (name === "line") return String(line);
    return name in FACTS ? formatState(name as FactId, facts[name as FactId]) : whole;
  });
}

/** A rule's result sentence for the audit table: the line number filled in, each fact shown as [its short name]. */
export function describeSays(rule: Rule): string {
  return rule.met.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name === "line" ? String(rule.line) : name in FACTS ? `[${FACTS[name as FactId].short}]` : whole,
  );
}

/**
 * For a condition that does not hold: the comparison that failed, with the visitor's figure first.
 * `near` holds the places of the amounts within 5% of the line's figure. Such a comparison is
 * named only when nothing else failed: a plain "does not hold" rests on a clear miss.
 */
function saysNotMet(trace: ReadonlyArray<Omit<TraceItem, "close">>, line: number, near: ReadonlySet<number>): string {
  const everyMiss = trace.map((item, index) => ({ item, index })).filter(({ item }) => item.truth === false);
  const clear = everyMiss.filter(({ index }) => !near.has(index));
  const failed = (clear.length > 0 ? clear : everyMiss).map(({ item }) => item);
  const alone = failed.find((item) => !item.either);
  if (alone) return `${alone.label}: ${alone.have}. This rule looks for: ${alone.need} (it cites line ${line}).`;
  if (failed.length > 0) {
    return `${failed.map((item) => `${item.label}: ${item.have}`).join("; ")}. This rule looks for one of: ${failed
      .map((item) => item.need)
      .join("; ")} (it cites line ${line}).`;
  }
  return `No answer to the missing facts could meet this rule's conditions (it cites line ${line}).`;
}

/** The headline of a result that is close to the line. The page shows it in place of a yes or a no. */
export const CLOSE_HEADLINE = "Close to the line: check the exact figure.";

function saysClose(close: readonly CloseCall[], line: number): string {
  return `${CLOSE_HEADLINE} ${close
    .map((call) => `${call.label}: ${call.have}. The ordinance line gives ${call.limit} (line ${line}).`)
    .join(" ")}`;
}

/**
 * Runs every rule. A rule whose citation fails the check is withheld, whatever the facts say.
 * `says` is the result in words: what the ordinance line gives and the visitor's own figure
 * beside it, never a conclusion about the visitor's case.
 */
export function screen(rules: readonly Rule[], facts: Facts, ordinance: Ordinance, today: string): RuleResult[] {
  return rules.map((rule) => {
    const citation = verifyCitation(rule, ordinance);
    const plain = atomsOf(rule.when).map(({ atom, either }) => traceOf(atom, either, facts));
    const season = rule.season ? { inForceToday: inSeason(today, rule.season.from, rule.season.to) } : {};
    if (!citation.ok) {
      const trace = plain.map((item) => ({ ...item, close: false }));
      const says = "Result withheld: the cited line failed its check.";
      return { rule, outcome: "withheld", dependsOn: [], trace, citation, close: [], says, ...season };
    }
    const decision = weigh(rule.when, facts);
    const outcome: Outcome = decision.truth === null ? "open" : decision.truth ? "met" : "not-met";
    const close = decision.close;
    const trace = plain.map((item, index) => ({ ...item, close: close.some((call) => call.atom === index) }));
    const says =
      close.length > 0
        ? saysClose(close, rule.line)
        : outcome === "open"
          ? `Cannot tell yet: it depends on ${decision.dependsOn.map((id) => FACTS[id].label.toLowerCase()).join(" and ")}.`
          : outcome === "met"
            ? fillSays(rule.met, facts, rule.line)
            : saysNotMet(plain, rule.line, new Set(nearAtoms(rule.when, facts).map(({ index }) => index)));
    return { rule, outcome, dependsOn: decision.dependsOn, trace, citation, close, says, ...season };
  });
}

export type Question = {
  fact: FactId;
  /** The open rules this fact could decide. */
  rules: Rule[];
};

/**
 * The one fact worth asking for now: the missing fact that could change the most open rules
 * (the earlier chip wins a tie). Null when no answer could change any outcome. A fact the visitor
 * chose not to answer (`skipped`) is not asked again; the rules that need it stay open.
 */
export function nextQuestion(results: readonly RuleResult[], skipped: ReadonlySet<FactId> = new Set()): Question | null {
  let best: Question | null = null;
  for (const fact of FACT_ORDER) {
    if (skipped.has(fact)) continue;
    const rules = results.filter((result) => result.outcome === "open" && result.dependsOn.includes(fact)).map((r) => r.rule);
    if (rules.length > 0 && (!best || rules.length > best.rules.length)) best = { fact, rules };
  }
  return best;
}

/** The skipped facts that an open rule still waits for, in chip order. */
export function stillOpen(results: readonly RuleResult[], skipped: ReadonlySet<FactId>): FactId[] {
  const wanted = new Set(results.filter((result) => result.outcome === "open").flatMap((result) => result.dependsOn));
  return FACT_ORDER.filter((id) => skipped.has(id) && wanted.has(id));
}

/** The missing facts that no open rule depends on: asking for them would change nothing. */
export function notWorthAsking(results: readonly RuleResult[], facts: Facts): FactId[] {
  const wanted = new Set(results.filter((result) => result.outcome === "open").flatMap((result) => result.dependsOn));
  return FACT_ORDER.filter((id) => facts[id].state === "missing" && !wanted.has(id));
}

/** How many results stand where (`standingOf`), and how many cited lines passed their check. */
export function tally(results: readonly RuleResult[]): Record<Standing, number> & { cited: number } {
  const out = { met: 0, "not-met": 0, open: 0, withheld: 0, close: 0, cited: 0 };
  for (const result of results) {
    out[standingOf(result)] += 1;
    if (result.citation.ok) out.cited += 1;
  }
  return out;
}

/* ---------- Plain words: a rewrite is kept only if it changes no figure ---------- */

export const JARGON = [
  "lessor",
  "lessee",
  "shall",
  "herein",
  "hereinafter",
  "hereby",
  "thereof",
  "therein",
  "thereto",
  "pursuant",
  "notwithstanding",
  "aforementioned",
  "aforesaid",
  "forthwith",
  "dwelling",
] as const;

export const PLAIN_MAX_WORDS = 60;

/**
 * Words that speak to the reader. A rewrite that holds one is refused, so a rewrite does not
 * address the visitor ("you can get this"). A word list and no more: a rewrite that draws a
 * conclusion without these words ("so this notice is invalid") passes, which is why the page
 * labels every rewrite as the model's and says that its meaning was not checked.
 */
export const READER_WORDS = ["you", "your", "yours", "yourself"] as const;

export type PlainCheck = { ok: true; text: string } | { ok: false; problem: string };

const LEAD_IN =
  /^(?:(?:sure|okay|ok|certainly|of course)[!,.]?\s+)?(?:(?:plain|simple|rewritten)\s+(?:version|words|english|text)|rewrite|answer|here(?:'s| is)[^:]{0,40}):\s*/i;

/** A reply without the chatter a small model wraps around it: a lead-in, a list mark, bold marks, quotes. */
function tidy(reply: string): string {
  let text = reply
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(LEAD_IN, "")
    // "1. Your landlord must…" or "- Your landlord must…": the mark is not part of the sentence.
    .replace(/^(?:[-*•]|\d{1,2}[.)])\s+(?=\p{L})/u, "");
  const quoted = /^["'“‘](.*)["'”’]$/.exec(text);
  if (quoted) text = quoted[1]!.trim();
  return text;
}

/**
 * Checks a model's plain-words rewrite of one ordinance line. It must not be the line again, must
 * be short, must drop the legal words, may hold no number the line lacks, may not put another
 * unit of time on a number ("60 days" is not "60 months"), must keep every number of 2 or
 * more that the line has ("at least 1 child" may become "a child"), and may not speak to the
 * reader ("you", "your").
 *
 * It checks figures, not meaning: a rewrite that keeps every number and turns "at least" into
 * "at most" passes. That is why the page shows the ordinance line next to every rewrite and
 * labels the rewrite as the model's.
 */
export function checkPlain(reply: string, lineText: string): PlainCheck {
  const text = tidy(reply);
  if (!text) return { ok: false, problem: "The reply was empty." };
  if (fold(text) === fold(lineText)) return { ok: false, problem: "It repeats the law word for word." };
  const words = text.split(/\s+/).length;
  if (words > PLAIN_MAX_WORDS) {
    return { ok: false, problem: `It is too long: ${words} words, and ${PLAIN_MAX_WORDS} is the most.` };
  }
  const folded = ` ${fold(text)} `;
  const legal = JARGON.find((word) => folded.includes(` ${word} `));
  if (legal) return { ok: false, problem: `It keeps the legal word "${legal}".` };

  // Numbers are compared exactly as written: "60.4 days" is not the law's 60.
  const inLaw = numbersIn(lineText);
  const allowed = new Set(inLaw.map((token) => token.exact));
  const written = numbersIn(text);
  // "one" and "a" are everyday words, not figures.
  const added = written.find((token) => !(token.written === "word" && token.exact <= 1) && !allowed.has(token.exact));
  if (added) return { ok: false, problem: `It says "${added.raw}", a number the law does not have.` };

  // A number the law gives as a length of time keeps its unit.
  for (const token of written) {
    if (token.unit === null) continue;
    const twins = inLaw.filter((law) => law.exact === token.exact);
    if (twins.length === 0 || twins.some((law) => law.unit === null || law.unit === token.unit)) continue;
    const law = twins[0]!;
    return {
      ok: false,
      problem: `It says "${count(token.value, token.unit, `${token.unit}s`)}", and the law says "${count(law.value, law.unit!, `${law.unit!}s`)}".`,
    };
  }

  const kept = new Set(written.map((token) => token.exact));
  const dropped = inLaw.find((token) => token.written === "digits" && token.exact >= 2 && !kept.has(token.exact));
  if (dropped) return { ok: false, problem: `It leaves out the number ${dropped.raw}.` };

  // The rewrite is about the line, not about the reader: "you can get the supplement" under a
  // visitor's result would read as a finding about that visitor.
  const personal = READER_WORDS.find((word) => folded.includes(` ${word} `));
  if (personal) {
    return { ok: false, problem: `It says "${personal}". Write about a tenant and a landlord, not about the reader.` };
  }
  return { ok: true, text };
}

/* ---------- The letter: a template filled by code ---------- */

export type SupportLine = { readonly line: number; readonly needs: readonly string[] };

/** The lines the letters lean on besides the rules' own. A line that fails its check is left out. */
export type LetterSupport = {
  /** A void notice: the present rent goes on. */
  keepPaying: SupportLine;
  /** How a period of notice is counted. */
  noticeRuns: SupportLine;
  /** How long the office has to decide. */
  decision: SupportLine;
  /** The proof the office may ask for. */
  proof: SupportLine;
};

export type LetterCheck = {
  /** Citations the builder wrote into the letter. */
  written: number;
  /** Citations found again by reading the finished text, and how many point at an allowed line. */
  found: number;
  supported: number;
  /** Cited lines that no met rule or support line names. */
  unsupported: number[];
  ok: boolean;
};

/**
 * Words a draft letter may not hold: each one claims a right, a duty or a breach. A draft states
 * facts and asks questions. This is a word list run over the finished text, not a reading of
 * what the text means: it catches these words and nothing else.
 */
export const CLAIM_WORDS = [
  "must",
  "shall",
  "void",
  "invalid",
  "illegal",
  "unlawful",
  "entitled",
  "right",
  "rights",
  "demand",
  "insist",
  "cannot",
  "breach",
  "violation",
  // The same claims in their other forms: a word list matches whole words only.
  "require",
  "requires",
  "required",
  "obliged",
  "owe",
  "owes",
  "entitlement",
  "illegally",
  "unlawfully",
  "breached",
  "breaches",
  "violate",
  "violates",
  "violated",
] as const;

export type LetterTone = {
  /** The words of `CLAIM_WORDS` found in the text. */
  claims: string[];
  /** How many questions the text asks (question marks). */
  questions: number;
  /** No claim word, and at least one question. */
  ok: boolean;
};

/** Runs the word list over a finished letter and counts its questions. */
export function checkLetterTone(text: string): LetterTone {
  const folded = ` ${fold(text)} `;
  const claims = CLAIM_WORDS.filter((word) => folded.includes(` ${word} `));
  const questions = (text.match(/\?/g) ?? []).length;
  return { claims, questions, ok: claims.length === 0 && questions > 0 };
}

/** The first line of every draft, so the warning travels with the copied text. */
export const DRAFT_NOTE =
  "[Draft from a demo. Riverbend and its ordinance are invented. Check a real letter with a tenant advice service before you send it.]";

/**
 * The second line of every draft. The page's "today" is a fixed, made-up day, and a draft is dated
 * with it and counts its notice dates from it: the copied text has to say so itself.
 */
export function draftDateNote(today: string): string {
  return `[The dates in this draft are counted from the demo's fixed day, ${formatDate(today)}, not from the calendar.]`;
}

/**
 * Stands after a point of a draft that rests on an amount within 5% of the line's figure, so
 * "close to the line" travels with the copied text and the point does not read as a plain yes.
 */
export const CLOSE_NOTE = "[Close to the line: check the exact figure before you send this.]";

export type Letter = {
  id: "landlord" | "office";
  title: string;
  text: string;
  /** The word filter over the finished text. A draft that fails it is not shown. */
  tone: LetterTone;
  /**
   * The lines the letter may cite: those of the met rules it lists and the support lines that
   * passed their check. Worked out apart from the template, so a template that cited anything
   * else would fail `check`.
   */
  cites: number[];
  check: LetterCheck;
};

/**
 * Reads the citations back out of a finished letter with keyhole-harness's `checkCitations` and
 * checks each against the lines the letter is allowed to cite.
 */
export function checkLetterCitations(
  text: string,
  allowed: readonly number[],
  ordinance: Ordinance,
  written: number,
): LetterCheck {
  const report = checkCitations(
    text,
    [
      {
        tool: "rule-table",
        documentId: "ordinance",
        document: ordinance.name,
        lines: allowed.map((line): [number, number] => [line, line]),
      },
    ],
    { ordinance: ordinance.name },
  );
  const unsupported = report.unsupported.map((entry) => entry.line);
  return {
    written,
    found: report.citations.length,
    supported: report.supported,
    unsupported,
    ok: unsupported.length === 0 && report.unchecked === 0 && report.supported === written,
  };
}

/** Fills `{fact}` in a rule's sentence with the visitor's facts. Throws on a fact that is not known. */
export function fillPoint(point: string, facts: Facts): string {
  return point.replace(/\{(\w+)\}/g, (_, name: string) => {
    if (!(name in FACTS)) throw new Error(`The letter names "${name}", which is not a fact.`);
    const id = name as FactId;
    const state = facts[id];
    if (state.state !== "known") throw new Error(`The letter needs "${FACTS[id].label}", which is not known.`);
    return formatValue(id, state.value);
  });
}

/**
 * The drafts the met rules call for: one to the landlord, one to the housing office. Every
 * sentence comes from the rule table or from here; no model writes any of it. A draft states the
 * visitor's facts, says which ordinance line it is looking at and asks questions. It claims no
 * right: `checkLetterTone` runs over the finished text.
 */
export function draftLetters(
  results: readonly RuleResult[],
  facts: Facts,
  ordinance: Ordinance,
  support: LetterSupport,
  today: string,
): Letter[] {
  const letters: Letter[] = [];
  const met = results.filter((result) => result.outcome === "met" && result.citation.ok && result.rule.letter);

  const holds = (line: SupportLine) => verifyLine(ordinance, line.line, line.needs).ok;
  const build = (
    id: Letter["id"],
    title: string,
    leansOn: readonly SupportLine[],
    write: (cite: (line: number) => string) => string[],
  ) => {
    const cites = [
      ...new Set([
        ...met.filter((result) => result.rule.letter!.to === id).map((result) => result.rule.line),
        ...leansOn.filter(holds).map((line) => line.line),
      ]),
    ];
    let written = 0;
    const cite = (line: number) => {
      written += 1;
      return `(${ordinance.name} L${line})`;
    };
    const text = [DRAFT_NOTE, draftDateNote(today), "", ...write(cite)].join("\n");
    letters.push({
      id,
      title,
      text,
      tone: checkLetterTone(text),
      cites,
      check: checkLetterCitations(text, cites, ordinance, written),
    });
  };
  const points = (to: "landlord" | "office", cite: (line: number) => string) =>
    met
      .filter((result) => result.rule.letter!.to === to)
      .map(
        (result, index) =>
          `${index + 1}. ${fillPoint(result.rule.letter!.point, facts)} ${cite(result.rule.line)}${result.close.length > 0 ? ` ${CLOSE_NOTE}` : ""}`,
      );

  const toLandlord = met.filter((result) => result.rule.letter!.to === "landlord");
  if (toLandlord.length > 0) {
    const increase = toLandlord.filter((result) => result.rule.increase);
    const frozen = increase.some((result) => "freeze" in result.rule.increase!);
    const days = Math.max(0, ...increase.map((result) => ("days" in result.rule.increase! ? result.rule.increase!.days : 0)));
    build("landlord", "Draft letter to your landlord", [support.keepPaying, support.noticeRuns], (cite) => {
      const lines = [
        "[Your name]",
        "[Your address]",
        `Riverbend, ${formatDate(today)}`,
        "",
        "To: [Your landlord's name]",
        "",
        increase.length > 0 ? "Subject: Your notice of a rent increase" : "Subject: Questions about my tenancy",
        "",
        "Dear [Your landlord's name],",
        "",
        increase.length > 0
          ? `I have received your notice of a rent increase. I have read the ${ordinance.name} and would like to ask you about the following:`
          : `I am your tenant. I have read the ${ordinance.name} and would like to ask you about the following:`,
        "",
        ...points("landlord", cite),
      ];
      if (increase.length > 0 && holds(support.keepPaying)) {
        lines.push(
          "",
          `The ordinance also has a line about continuing to pay the present rent ${cite(support.keepPaying.line)}. Until we have settled this, do you agree that I keep paying the present rent?`,
        );
      }
      if (!frozen && days > 0 && holds(support.noticeRuns)) {
        lines.push(
          `The ordinance counts a period of notice from the day after the tenant receives it ${cite(support.noticeRuns.line)}. Counted that way, ${days} days from a notice received today, ${formatDate(today)}, end on ${formatDate(addDays(today, days))}, and the day after that is ${formatDate(addDays(today, days + 1))}. Is that also your count?`,
        );
      }
      lines.push("", "Please answer in writing.", "", "Yours sincerely,", "[Your name]");
      return lines;
    });
  }

  if (met.some((result) => result.rule.letter!.to === "office")) {
    build("office", "Draft application to the housing office", [support.decision, support.proof], (cite) => {
      const lines = [
        "[Your name]",
        "[Your address]",
        `Riverbend, ${formatDate(today)}`,
        "",
        "To: Riverbend Housing Office",
        "",
        "Subject: Application for housing supplements",
        "",
        "Dear Housing Office,",
        "",
        `I would like to apply for the following under the ${ordinance.name}. Could you tell me whether my household meets the conditions? These are my facts:`,
        "",
        ...points("office", cite),
      ];
      const closing: string[] = [];
      if (holds(support.decision)) {
        closing.push(`The ordinance gives 30 days for deciding an application ${cite(support.decision.line)}. When can I expect your answer?`);
      }
      if (holds(support.proof)) closing.push(`Which proof do you need from me ${cite(support.proof.line)}?`);
      if (closing.length > 0) lines.push("", closing.join(" "));
      lines.push("", "Yours sincerely,", "[Your name]");
      return lines;
    });
  }
  return letters;
}
