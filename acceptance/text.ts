/**
 * Text helpers for the acceptance graders: the numbers an answer states, scripts, word runs shared
 * with the prompt, written calculations and file citations. Pure functions: no DOM, no app state.
 */

/** Bidi controls and marks that RTL text and copied numbers carry. */
const BIDI_MARKS = /[‎‏‪-‮⁦-⁩؜]/g;
/** No-break, narrow no-break and thin spaces between digit groups ("909 530"). */
const GROUP_SPACE = /(\d)[   ](?=\d{3}(?!\d))/g;

/** The text without bidi marks, with digit groups split by special spaces joined ("909 530" → "909530"). */
export function plainText(text: string): string {
  return text.replace(BIDI_MARKS, "").replace(GROUP_SPACE, "$1");
}

/** Same length as `text`, so positions found in the result hold in `text` too. */
function blank(text: string): string {
  return " ".repeat(text.length);
}

/**
 * A number as an answer states it: "909,530", "1,273.90", "$8", "420ms", "×24". Not a number:
 * digits inside a word, a name or an id ("pg-prod-eu-01", "L368", "sess_993468"), a date or a
 * time ("2025-03-12", "03:00"), or a list marker at the start of a line ("1. ").
 */
const ANSWER_NUMBER = /(?<![\p{L}\p{N}_.,:/\\#-])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?![\p{N}:/]|[.,]\d|-\d)/gu;

/** One number the text states, and where. */
export type StatedNumber = { value: number; index: number; raw: string };

/** The numbers the text states (see `ANSWER_NUMBER`), in order. */
export function statedNumbers(text: string): StatedNumber[] {
  const prepared = plainText(text)
    // A list marker is not a number the answer gives.
    .replace(/^(\s*)(\d{1,2}[.)])(?=\s)/gm, (_all, space: string, marker: string) => space + blank(marker))
    // "x24" / "X24" as a count: the x is not part of a word.
    .replace(/(?<![\p{L}\p{N}])[xX](?=\d)/gu, " ")
    // A Hebrew prefix letter joined by a hyphen ("ב-5,630.5").
    .replace(/(?<=[א-ת])-(?=\d)/g, " ");
  const out: StatedNumber[] = [];
  for (const match of prepared.matchAll(ANSWER_NUMBER)) {
    const whole = (match[1] ?? "").replace(/,/g, "");
    const value = Number(match[2] === undefined ? whole : `${whole}.${match[2]}`);
    if (Number.isFinite(value)) out.push({ value, index: match.index ?? 0, raw: match[0] });
  }
  return out;
}

/** True when two amounts are the same to the cent (and to a millionth of large ones). */
export function sameNumber(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(0.005, Math.abs(b) * 1e-9);
}

const COUNT_WORDS = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty",
];

/** True when the text states `value`: as a number, or for a whole number up to 20 also as an English word. */
export function statesNumber(text: string, value: number): boolean {
  if (statedNumbers(text).some((n) => sameNumber(n.value, value))) return true;
  const word = Number.isInteger(value) ? COUNT_WORDS[value] : undefined;
  return word !== undefined && new RegExp(`(?<![\\p{L}])${word}(?![\\p{L}])`, "iu").test(text);
}

/**
 * Every run of digits in the text, read loosely (thousands commas and decimals kept): what a source
 * shows, ids, line numbers and JSON values included. For "where did this number appear".
 */
export function numbersIn(text: string): number[] {
  const out: number[] = [];
  for (const match of plainText(text).matchAll(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g)) {
    const value = Number(match[0].replace(/,/g, ""));
    if (Number.isFinite(value)) out.push(value);
  }
  return out;
}

/** True when `source` shows `value`: a number (see `numbersIn`) or, for a string, the text itself (any case). */
export function shows(source: string, value: number | string): boolean {
  if (typeof value === "number") return numbersIn(source).some((n) => sameNumber(n, value));
  return plainText(source).toLowerCase().includes(value.toLowerCase());
}

// ---------------------------------------------------------------------------
// Scripts
// ---------------------------------------------------------------------------

const HEBREW_LETTER = /[א-תװ-ײיִ-ﭏ]/gu;
const LATIN_LETTER = /[A-Za-zÀ-ɏ]/g;
const ANY_LETTER = /\p{L}/gu;

/** The scripts the graders tell apart. */
export type Script = "hebrew" | "latin";

const count = (text: string, re: RegExp): number => text.match(re)?.length ?? 0;

/** The share of the text's letters that are in `script` (0 when it has no letters). */
export function scriptShare(text: string, script: Script): number {
  const all = count(text, ANY_LETTER);
  if (all === 0) return 0;
  return count(text, script === "hebrew" ? HEBREW_LETTER : LATIN_LETTER) / all;
}

/** The script most of the text's letters are in, or undefined when it has none of either. */
export function scriptOf(text: string): Script | undefined {
  const hebrew = count(text, HEBREW_LETTER);
  const latin = count(text, LATIN_LETTER);
  if (hebrew === 0 && latin === 0) return undefined;
  return hebrew > latin ? "hebrew" : "latin";
}

// ---------------------------------------------------------------------------
// Citations
// ---------------------------------------------------------------------------

/** "(name L12)", "(name L12-L20)", "(name L3, L9)", "( name L12 )": the citation form the harness asks for. */
const CITATION = /\(\s*([^()\s]+)\s+L\d+[^()]*\)/g;

/** A line reference such as "L3" or "L3-L9": "(L3, L462)" lists lines, and names no file. */
const LINE_REFERENCE = /^L\d+(?:-L?\d+)?$/i;

/**
 * The file names the text cites as "(name L12)". A "," ":" or ";" after the name and quotes,
 * backticks or emphasis around it are not part of it: "(`sales.csv`, L2)" cites sales.csv. A list of
 * lines with no name, "(L3, L462)", cites none.
 */
export function citedNames(text: string): string[] {
  return [...plainText(text).matchAll(CITATION)]
    .map((m) => (m[1] ?? "").replace(/[,:;]+$/, "").replace(/^[`"'“”‘’*_]+|[`"'“”‘’*_]+$/g, ""))
    .filter((name) => name !== "" && !LINE_REFERENCE.test(name));
}

/**
 * Whether `cited` is the id the harness gave the file `name`: its name as a slug, "-", then 8
 * characters (as keyhole-harness's `makeDocumentId` in src/files/ingest.ts makes it). Tool results
 * show the model that id, so a citation with it names the right file.
 */
export function isDocumentIdOf(cited: string, name: string): boolean {
  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 28) || "doc";
  const id = cited.toLowerCase();
  return id.startsWith(`${slug}-`) && /^[0-9a-z]{8}$/.test(id.slice(slug.length + 1));
}

/** The text without its "(name L12)" citations and without the given file names. */
export function withoutCitations(text: string, names: readonly string[] = []): string {
  let out = plainText(text).replace(CITATION, " ");
  for (const name of names) if (name) out = out.split(name).join(" ");
  return out;
}

// ---------------------------------------------------------------------------
// Words shared with the prompt
// ---------------------------------------------------------------------------

/** The text's words, lower case: letters and digits, everything else a break. */
export function words(text: string): string[] {
  return plainText(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

function shingles(texts: readonly string[], size: number): Set<string> {
  const out = new Set<string>();
  for (const text of texts) {
    const w = words(text);
    for (let i = 0; i + size <= w.length; i++) out.add(w.slice(i, i + size).join(" "));
  }
  return out;
}

/**
 * The first run of at least `size` words that the reply shares with the prompt texts but not with
 * the allowed texts (the question, the files, the tool results, earlier replies), or undefined.
 * A reply that repeats an instruction the model was sent ("…, then write a direct, helpful final
 * answer.") has one; quoting the file or the question does not.
 */
export function sharedPromptRun(
  reply: string,
  promptTexts: readonly string[],
  allowedTexts: readonly string[],
  size = 6,
): string | undefined {
  const w = words(reply);
  if (w.length < size) return undefined;
  const prompt = shingles(promptTexts, size);
  const allowed = shingles(allowedTexts, size);
  const copied = (i: number): boolean => {
    const key = w.slice(i, i + size).join(" ");
    return prompt.has(key) && !allowed.has(key);
  };
  for (let i = 0; i + size <= w.length; i++) {
    if (!copied(i)) continue;
    let end = i;
    while (end + 1 + size <= w.length && copied(end + 1)) end++;
    return w.slice(i, end + size).join(" ");
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Written calculations
// ---------------------------------------------------------------------------

/** Space within a line: a calculation never runs across a line break, where "- " starts a list item. */
const SPACE = String.raw`[^\S\r\n]`;
const AMOUNT = String.raw`[$€₪£]?${SPACE}?\d[\d,]*(?:\.\d+)?`;
const OPERATOR = String.raw`${SPACE}*[+\-−×x*÷/]${SPACE}*`;
const CALCULATION = new RegExp(String.raw`(?<![\p{L}\p{N}.,])(${AMOUNT}(?:${OPERATOR}${AMOUNT})+)${SPACE}*=${SPACE}*(${AMOUNT})`, "gu");

function amountOf(text: string): number {
  return Number(text.replace(/[$€₪£\s,]/g, ""));
}

/** The value of "a op b op c …" with × and ÷ before + and −, or undefined. */
function evaluate(expression: string): number | undefined {
  const parts = expression.match(/[$€₪£]?\s?\d[\d,]*(?:\.\d+)?|[+\-−×x*÷/]/g) ?? [];
  const terms: number[] = [];
  const signs: number[] = [];
  let sign = 1;
  let op = "";
  let current: number | undefined;
  for (const part of parts) {
    if (/^[+\-−]$/.test(part)) {
      if (current === undefined) return undefined;
      terms.push(current);
      signs.push(sign);
      sign = part === "+" ? 1 : -1;
      current = undefined;
      op = "";
    } else if (/^[×x*÷/]$/.test(part)) {
      op = part;
    } else {
      const value = amountOf(part);
      if (current === undefined) current = value;
      else if (op === "÷" || op === "/") current = current / value;
      else if (op) current = current * value;
      else return undefined;
      op = "";
    }
  }
  if (current === undefined) return undefined;
  terms.push(current);
  signs.push(sign);
  return terms.reduce((sum, term, i) => sum + term * (signs[i] ?? 1), 0);
}

/**
 * The written calculations in the text ("12 ÷ 3 = 2") whose result is wrong. A result rounded to
 * the decimals it is written with ("10 / 3 = 3.33") is right.
 */
export function wrongCalculations(text: string): string[] {
  const out: string[] = [];
  for (const match of plainText(text).matchAll(CALCULATION)) {
    const written = match[2] ?? "";
    const left = evaluate(match[1] ?? "");
    const right = amountOf(written);
    if (left === undefined || !Number.isFinite(left) || !Number.isFinite(right)) continue;
    const factor = 10 ** (written.split(".")[1]?.length ?? 0);
    if (!sameNumber(left, right) && !sameNumber(Math.round(left * factor) / factor, right)) out.push(match[0].trim());
  }
  return out;
}
