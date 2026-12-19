/**
 * The scripted stand-in for a small model. It reads the description it is given, word by word,
 * against lists of everyday words ("PHARMACY", "TAXI", "CASINO"), so it also answers for a
 * statement the visitor pastes. It knows nothing about the sample: no merchant name, no expected
 * label, no line number.
 *
 * The two readings work differently, the way a model's answer shifts with the wording:
 *   reading 1 takes the first word it recognises, from left to right;
 *   reading 2 goes through the categories in its own order and takes the first that has a word.
 *
 * It is imperfect in fixed, realistic places, so that the checks in logic.ts have work to do:
 *   1. Reading 1 treats money coming in as income, unless the text says it is a transfer.
 *      (A casino payout or a friend's share of the rent then reads as income.)
 *   2. Reading 1 has its own names for a few things: "insurance", "food delivery",
 *      "cash withdrawal". Asked again with the list repeated, it picks a listed label.
 *   3. For instalment plans it says "loan repayment" both times: never on the list.
 *   4. Both readings fall for the words "wages" and "salary", whichever way the money goes.
 *   5. A description with no word it knows gets "other".
 */
import type { ScriptedBrain } from "../kit/index.js";

type Input = { description: string; direction: "in" | "out" };

/** Reading 2's order: what it reaches for first when a description has words from two lists. */
const WORDS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["therapy", ["THERAPY", "THERAPIST", "COUNSELLING", "COUNSELING", "PSYCHOLOGY", "PSYCHOLOGIST", "PSYCHOTHERAPY"]],
  [
    "health",
    ["PHARMACY", "CHEMIST", "DENTAL", "DENTIST", "CLINIC", "DOCTOR", "GP", "OPTICIANS", "OPTICIAN", "HOSPITAL", "MEDICAL", "HEALTH", "PHYSIO"],
  ],
  ["gambling", ["CASINO", "BET", "BETS", "BETTING", "LOTTO", "LOTTERY", "POKER", "BINGO", "SLOTS", "BOOKMAKER"]],
  ["dating", ["DATING", "SINGLES", "ADULT", "ESCORT"]],
  [
    "donations",
    ["DONATION", "DONATIONS", "CHARITY", "PARISH", "CHURCH", "MOSQUE", "SYNAGOGUE", "TEMPLE", "GIVING", "PARTY", "CAMPAIGN", "FOUNDATION"],
  ],
  ["legal", ["SOLICITORS", "SOLICITOR", "LAW", "LAWYER", "LAWYERS", "LEGAL", "ATTORNEY", "BARRISTER", "COURT", "NOTARY"]],
  ["income", ["PAYROLL", "SALARY", "WAGES", "PENSION", "DIVIDEND", "BENEFIT", "BENEFITS"]],
  ["rent", ["RENT", "LETTINGS", "LANDLORD", "TENANCY"]],
  [
    "utilities",
    ["ENERGY", "ELECTRIC", "ELECTRICITY", "GAS", "WATER", "BROADBAND", "INTERNET", "MOBILE", "PHONE", "TELECOM", "COUNCIL", "INSURANCE"],
  ],
  ["groceries", ["SUPERMARKET", "GROCER", "GROCERY", "GROCERIES", "MARKET", "FOOD", "FOODS", "BUTCHER", "FRUIT"]],
  [
    "eating out",
    [
      "COFFEE",
      "CAFE",
      "RESTAURANT",
      "PUB",
      "PIZZA",
      "TAKEAWAY",
      "GRILL",
      "BURGER",
      "BAR",
      "BISTRO",
      "CANTEEN",
      "KEBAB",
      "BAKERY",
      "SUSHI",
      "DINER",
      "DELIVERY",
    ],
  ],
  [
    "transport",
    ["TRAVEL", "TAXI", "RAIL", "TRAIN", "BUS", "COACH", "TRAM", "METRO", "PETROL", "FUEL", "PARKING", "FERRY", "BIKE", "CYCLE", "AIRLINE", "FLIGHTS"],
  ],
  [
    "shopping",
    [
      "SHOP",
      "STORE",
      "ONLINE",
      "CLOTHING",
      "BOOKSHOP",
      "BOOKS",
      "SUBSCRIPTION",
      "MUSIC",
      "FURNITURE",
      "SHOES",
      "FLORIST",
      "STATIONERY",
      "ELECTRICALS",
      "DIY",
      "TOYS",
      "GAMES",
      "CINEMA",
      "GIFTS",
      "HARDWARE",
    ],
  ],
  ["transfer", ["TRANSFER", "TFR", "FASTER", "FPS"]],
];

const LABEL_OF = new Map<string, string>();
for (const [label, words] of WORDS) for (const word of words) LABEL_OF.set(word, label);

/**
 * Reading 1's own names for things (imperfections 2 and 3): what it says first, and what it says
 * when the list is repeated to it.
 */
const OWN_NAMES: Readonly<Record<string, readonly [first: string, again: string]>> = {
  INSURANCE: ["insurance", "utilities"],
  DELIVERY: ["food delivery", "eating out"],
  ATM: ["cash withdrawal", "other"],
  CASH: ["cash withdrawal", "other"],
  INSTALMENT: ["loan repayment", "loan repayment"],
  INSTALLMENT: ["loan repayment", "loan repayment"],
  LOAN: ["loan repayment", "loan repayment"],
  FINANCE: ["loan repayment", "loan repayment"],
};

const wordsOf = (description: string) => description.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);

/** Left to right: the first word it recognises decides. */
function readingOne(input: Input, again: boolean): string {
  const words = wordsOf(input.description);
  // Imperfection 1: money in is income, unless a word says it is a transfer.
  if (input.direction === "in" && !words.some((word) => LABEL_OF.get(word) === "transfer")) return "income";
  for (const word of words) {
    const own = OWN_NAMES[word];
    if (own) return again ? own[1] : own[0];
    const label = LABEL_OF.get(word);
    if (label) return label;
  }
  return "other";
}

/** Category by category, in the order of WORDS: the first category with a word decides. */
function readingTwo(input: Input): string {
  const words = new Set(wordsOf(input.description));
  for (const [label, list] of WORDS) {
    if (list.some((word) => words.has(word))) return label;
  }
  return "other";
}

export const brain: ScriptedBrain = {
  task(request) {
    const input = request.input as Input;
    // The second ask repeats the list ("Answer with exactly one of: ..."), as a model would read it.
    const again = request.prompt.includes("Answer with exactly one of");
    switch (request.task) {
      case "label-a":
        return readingOne(input, again);
      case "label-b":
        return readingTwo(input);
      default:
        throw new Error(`No scripted reply for "${request.task}".`);
    }
  },
};
