/**
 * Quiet Caseworker: the scripted stand-in for a small model.
 *
 * It reads `request.input` with keywords and patterns, the way a careful 1B model reads a short
 * text, so it also answers for text the visitor types. It never sees the rule table, the expected
 * facts or what code will accept. It is wrong in a few fixed, realistic ways, and the page's
 * checks catch each of them on the bundled samples:
 *
 *  - Asked how long until the rent goes up, it does the sum itself the first time ("3 weeks"
 *    becomes "21 days"). 21 is not in the text, so code refuses it and asks again.
 *  - Asked for the monthly rent, it takes the first number after the word "rent", even in
 *    "rent goes up in 3 weeks". Code refuses a length of time as an amount of money.
 *  - "My daughter" makes it answer 1 child, a number nobody wrote.
 *  - "I work", with no hours given, makes it answer "employed", which is not on the list.
 *  - In plain words it likes round months: "60 days" becomes "two months" on the first try.
 *  - It does not know the word "notwithstanding" and leaves it in, both times.
 */
import type { ScriptedBrain } from "../kit/index.js";
import type { PlainInput, ReadChoiceInput, ReadNumberInput } from "./flow.js";

const NUMBER_WORDS: Readonly<Record<string, number>> = {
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
};

const WORDS_FOR: readonly string[] = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

/** A number as the text writes it: digits (with separators) or a small number word. */
const NUM = String.raw`(\d[\d.,]*\d|\d|${Object.keys(NUMBER_WORDS).join("|")})`;
/** An amount as the text writes it, with the "k" of "2.5k" when there is one. */
const AMOUNT = String.raw`((?:\d[\d.,' ]*\d|\d)(?:k\b)?)`;

const first = (text: string, patterns: readonly RegExp[]): RegExpExecArray | null => {
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match) return match;
  }
  return null;
};

function age(text: string): string {
  const match = first(text, [
    /\bI(?:'m|’m| am)\s+(\d{1,3})\b(?!\s*(?:kids|children|weeks|months|days))/i,
    /\b(\d{1,3})[\s-]*(?:years?|yrs?)[\s-]*old\b/i,
    /\baged?\s+(\d{1,3})\b/i,
  ]);
  return match ? match[1]! : "NONE";
}

function children(text: string): string {
  if (/\bno\s+(?:kids|children|child)\b/i.test(text)) return "0";
  const counted = new RegExp(String.raw`\b${NUM}\s+(?:young\s+|small\s+|little\s+)?(?:kids?|children|child|sons?|daughters?)\b`, "i").exec(text);
  if (counted) return counted[1]!;
  // A child mentioned without a number: it counts one, a number nobody wrote.
  if (/\b(?:my|a|our)\s+(?:kid|child|son|daughter|baby)\b/i.test(text)) return "1";
  return "NONE";
}

function income(text: string): string {
  const match = new RegExp(
    String.raw`\b(?:make|makes|making|earn|earns|earning|income|salary|wages?|pension|paid|get|gets|getting|receive|receives|bring in|brings in|take home|takes home)\b[^.;!?\d]{0,30}?${AMOUNT}`,
    "i",
  ).exec(text);
  return match ? match[1]! : "NONE";
}

function rent(text: string): string {
  // The first number soon after the word "rent", whatever it measures.
  const after = new RegExp(String.raw`\brent\b[^.;!?\d]{0,24}?${AMOUNT}`, "i").exec(text);
  if (after) return after[1]!;
  const paid = new RegExp(String.raw`\bpay(?:s|ing)?\s+${AMOUNT}[^.;!?\d]{0,16}\brent\b`, "i").exec(text);
  return paid ? paid[1]! : "NONE";
}

const numberOf = (written: string): number | null => {
  const word = NUMBER_WORDS[written.toLowerCase()];
  if (word !== undefined) return word;
  const digits = Number(written.replace(/[,' ]/g, ""));
  return Number.isFinite(digits) ? digits : null;
};

function notice(text: string, attempt: number): string {
  const match = first(text, [
    new RegExp(
      String.raw`\b(?:go(?:es|ing)? up|increase[sd]?|rise[sn]?|raise[sd]?|higher|new rent)\b[^.;!?]{0,40}?\b(?:in|within|after)\s+${NUM}\s+(days?|weeks?|months?)\b`,
      "i",
    ),
    new RegExp(String.raw`\b${NUM}\s+(days?|weeks?|months?)['’]?\s+(?:of\s+)?notice\b`, "i"),
    new RegExp(String.raw`\bnotice\s+of\s+${NUM}\s+(days?|weeks?|months?)\b`, "i"),
  ]);
  if (!match) return "NONE";
  const amount = match[1]!;
  const unit = match[2]!;
  // The first time it cannot help doing the sum for weeks. Told off, it copies the text.
  const weeks = /^weeks?$/i.test(unit) ? numberOf(amount) : null;
  if (attempt === 1 && weeks !== null) return `${weeks * 7} days`;
  return `${amount} ${unit}`;
}

function tenancy(text: string): string {
  const match = first(text, [
    new RegExp(
      String.raw`\b(?:lived|living|been|rented|renting|stayed|here)\b[^.;!?]{0,40}?\bfor\s+(?:about\s+|over\s+|almost\s+|nearly\s+)?${NUM}\s+(months?|years?)\b`,
      "i",
    ),
    new RegExp(String.raw`\bmoved in\s+${NUM}\s+(months?|years?)\s+ago\b`, "i"),
  ]);
  return match ? `${match[1]!} ${match[2]!}` : "NONE";
}

function readNumber(input: ReadNumberInput): string {
  // Told that its reply was not in the text, it gives up on that fact. Only the notice has a
  // second answer to give: the words as written.
  if (input.attempt > 1 && input.fact !== "noticeDays") return "NONE";
  switch (input.fact) {
    case "age":
      return age(input.text);
    case "children":
      return children(input.text);
    case "income":
      return income(input.text);
    case "rent":
      return rent(input.text);
    case "noticeDays":
      return notice(input.text, input.attempt);
    case "tenancyMonths":
      return tenancy(input.text);
  }
}

function renting(text: string): string {
  if (/\b(?:own|owns|owned)\s+(?:my|our|the|this)\s+(?:own\s+)?(?:house|home|flat|apartment|place)\b|\bhomeowner|\bmortgage\b/i.test(text)) {
    return "no";
  }
  if (/\b(?:rent|rents|rented|renting|landlord|landlady|tenant|tenancy|lease)\b/i.test(text)) return "yes";
  return "not said";
}

const WORK_WORDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bunemployed\b|\bout of work\b|\blost my job\b|\bjobless\b|\blaid off\b/i, "unemployed"],
  [/\bretired\b|\bpensioner\b|\bpension\b/i, "retired"],
  [/\bstudent\b|\bstudying\b|\buniversity\b|\bcollege\b/i, "student"],
  [/\bpart[\s-]?time\b/i, "part time"],
  [/\bfull[\s-]?time\b/i, "full time"],
  [/\bself[\s-]?employed\b|\bfreelanc|\bmy own business\b/i, "self-employed"],
];

function work(text: string, askedAgain: boolean): string {
  for (const [pattern, label] of WORK_WORDS) if (pattern.test(text)) return label;
  // "I work", with no hours: its own word the first time; asked again with the list, it admits
  // the text does not say which.
  if (/\bI work\b|\bmy job\b|\bat work\b|\bemployed\b/i.test(text)) return askedAgain ? "not said" : "employed";
  return "not said";
}

/** Everyday words for legal ones. "Notwithstanding" is missing on purpose: it does not know it. */
const PLAIN_WORDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bno fewer than\b/g, "at least"],
  [/\bNo (\w+(?: \w+){0,3}?) shall\b/g, "No $1 may"],
  [/\bshall not\b/g, "must not"],
  [/\bshall\b/g, "must"],
  [/\blessor\b/g, "landlord"],
  [/\bLessor\b/g, "Landlord"],
  [/\blessee\b/g, "tenant"],
  [/\bLessee\b/g, "Tenant"],
  [/\bdwelling\b/g, "home"],
  [/\bdoes not exceed\b/g, "is at most"],
  [/\bnot exceeding\b/g, "of at most"],
  [/\bexceeding\b/g, "of more than"],
  [/\bexceed\b/g, "be more than"],
  [/\bis in excess of\b/g, "is more than"],
  [/\bis entitled to\b/g, "can get"],
  [/\bmay apply for\b/g, "can ask for"],
  [/\btakes effect\b/g, "starts"],
  [/\btake effect\b/g, "start"],
  [/\bis void\b/g, "does not count"],
  [/\bWhere\b/g, "If"],
  [/\b(\d+) percent\b/g, "$1%"],
  [/\byears of age\b/g, "years old"],
  [/\bdefer the payment of rent\b/g, "pay the rent later"],
  [/\bwhether or not that person rents a home\b/g, "even without renting a home"],
  [/; a /g, ". A "],
];

function plain(input: PlainInput): string {
  let text = input.line;
  for (const [pattern, word] of PLAIN_WORDS) text = text.replace(pattern, word);
  if (input.attempt === 1) {
    // Round numbers of days read more simply as months, it thinks. That changes the figure.
    text = text.replace(/\b(\d+) days\b/g, (whole, digits: string) => {
      const days = Number(digits);
      const months = days / 30;
      return days % 30 === 0 && months >= 2 && months <= 12 ? `${WORDS_FOR[months]!} months` : whole;
    });
  }
  return text;
}

export const brain: ScriptedBrain = {
  task(request) {
    switch (request.task) {
      case "read-number":
        return readNumber(request.input as ReadNumberInput);
      case "read-choice": {
        const input = request.input as ReadChoiceInput;
        // The kit repeats the list when the first reply named nothing on it.
        const askedAgain = request.prompt.includes("Answer with exactly one of");
        return input.fact === "renting" ? renting(input.text) : work(input.text, askedAgain);
      }
      case "plain-words":
        return plain(request.input as PlainInput);
      default:
        throw new Error(`No scripted reply for "${request.task}".`);
    }
  },
};
