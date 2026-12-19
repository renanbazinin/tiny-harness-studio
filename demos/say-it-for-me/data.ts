/**
 * The bundled sample. David and everyone on his card are made up.
 *
 * The scripted brain never reads this file: it builds its sentences from the words it is given.
 */
import { shiftStamp, type HistoryEntry, type Intent } from "./logic.js";

export const PERSON = {
  name: "David",
  about:
    "David is 71 and made up. He knows what he wants to say, but full sentences are hard for him to type or say. Single words come out: “Maya… call… leg.”",
};

export type CardPerson = { word: string; role: string };

/** David's "about me" card: his people and his routines. It stays on the device. */
export const ABOUT_ME: { people: readonly CardPerson[]; routines: readonly string[] } = {
  people: [
    { word: "Maya", role: "daughter" },
    { word: "Ruth", role: "wife" },
    { word: "Ben", role: "grandson" },
    { word: "Dr Levi", role: "doctor" },
    { word: "Anna", role: "home nurse" },
    { word: "Milo", role: "the dog" },
  ],
  routines: ["tea at breakfast", "a walk after lunch", "physio with Anna", "the TV news in the evening"],
};

/** The names code refuses in a sentence unless they were entered. Titles are not names. */
export const CARD_NAMES: readonly string[] = ["Maya", "Ruth", "Ben", "Levi", "Anna", "Milo"];

export type WordGroup = { id: string; label: string; words: readonly string[] };

/** The board under the people: everyday words, one tap each. */
export const BOARD: readonly WordGroup[] = [
  {
    id: "do",
    label: "Do",
    words: ["call", "visit", "come", "help", "bring", "eat", "drink", "sleep", "walk", "go", "open", "close", "stop"],
  },
  {
    id: "feel",
    label: "Body and feelings",
    words: ["leg", "arm", "head", "back", "pain", "tired", "cold", "hot", "hungry", "thirsty", "dizzy", "sad", "happy"],
  },
  {
    id: "things",
    label: "Things",
    words: ["tea", "coffee", "water", "medicine", "glasses", "phone", "blanket", "TV", "window", "physio"],
  },
  { id: "places", label: "Places", words: ["home", "outside", "garden", "kitchen", "toilet", "bed"] },
  { id: "when", label: "When", words: ["now", "today", "tomorrow", "tonight", "later", "morning", "evening"] },
];

/** What David taps in the sketch: five words and "want". */
export const SAMPLE: { words: readonly string[]; intent: Intent; not: boolean } = {
  words: ["Maya", "call", "tomorrow", "leg", "pain"],
  intent: "want",
  not: false,
};

/** One thing the check cannot catch, with sentences for David's five sample words that pass it. */
export type Limit = {
  id: string;
  title: string;
  /** Why, in one or two sentences. */
  note: string;
  /** Sentences that the check accepts for `SAMPLE.words` and "want", although they show the limit. */
  passes: readonly string[];
  /** True when the sentences are for NOT on. */
  not?: boolean;
};

/**
 * The page's list "What the check cannot catch". A test runs every sentence here through the
 * check and expects it to pass, so the list cannot claim a gap that code has since closed, and it
 * cannot hide one behind an example that would in fact be refused.
 */
export const LIMITS: readonly Limit[] = [
  {
    id: "roles",
    title: "Who does what to whom",
    note: "The same words fit both ways round.",
    passes: ["I want to call Maya tomorrow about my leg pain.", "I want Maya to call tomorrow about my leg pain."],
  },
  {
    id: "tone",
    title: "Tone",
    note: "Code does not judge how a sentence sounds.",
    passes: ["Maya must call tomorrow, leg pain!"],
  },
  {
    id: "meaning",
    title: "A wrong meaning made only from the tapped words",
    note:
      "Small joining words can turn them into something else. Code does not count or mark them, and they " +
      "include “is”, “have”, “need”, “like” and “get”.",
    passes: ["Maya is a pain in the leg, call tomorrow."],
  },
  {
    id: "names",
    title: "A name it does not know",
    note:
      "Code knows the names on the card, a list of common first names and words like “wife” or “nurse”, and it " +
      "takes a capital inside a sentence for a name (short all-capital words such as TV pass). A name on none " +
      "of these counts as an added word when it " +
      "has no capital, or when it opens a sentence and no comma, “’s”, “and” or verb such as “will” or “has” " +
      "follows it.",
    passes: ["Please call Maya and zoltan tomorrow about my leg pain.", "Zoltan calls Maya tomorrow about my leg pain."],
  },
  {
    id: "lists",
    title: "A number word or a time word that is on none of its lists",
    note:
      "Digits are found by pattern. Number, day and time words are found only when a list has them: “dusk” is on " +
      "none, and “one” is left off because it is also a pronoun (“the other one”). They count as added words.",
    passes: ["Please call Maya at dusk tomorrow about my leg pain.", "Maya, call tomorrow, one leg is in pain."],
  },
  {
    id: "added",
    title: "Any other word the model adds",
    note:
      "A sentence may add up to three words of its own, not counting small joining words, and they are marked " +
      "as added. Code refuses an added word only when a list or a pattern finds it. “medication” is on no list, " +
      "and “doubt” is not on the list of words that turn the meaning around (“stop”, “cancel”, “unless”).",
    passes: [
      "Please call Maya tomorrow about my leg pain and medication.",
      "I doubt Maya will call tomorrow about my leg pain.",
    ],
  },
  {
    id: "not",
    title: "What a “not” is about",
    note:
      "With NOT on, code checks that one “not” is there. It does not check which word the “not” turns around, " +
      "or whether it turns anything around.",
    passes: [
      "I want Maya to call tomorrow, not about my leg pain.",
      "Why not have Maya call tomorrow about my leg pain?",
    ],
    not: true,
  },
];

/** What the other person asks in the sketch. */
export const SAMPLE_QUESTION = "Do you want tea or coffee?";

/** The sample's "now", for the tests. The page uses the visitor's own clock. */
export const SAMPLE_NOW = "2026-12-19T09:10";

/** Each sentence with the times it was said: days before today, and the time of day. */
const SAID_BEFORE: ReadonlyArray<{ text: string; said: ReadonlyArray<readonly [number, string]> }> = [
  {
    text: "I would like tea, please.",
    said: [
      [6, "08:35"],
      [5, "08:20"],
      [4, "08:40"],
      [3, "08:30"],
      [2, "08:25"],
      [1, "08:45"],
    ],
  },
  {
    text: "Please call Maya.",
    said: [
      [6, "11:00"],
      [4, "18:30"],
      [2, "17:50"],
      [1, "18:10"],
    ],
  },
  {
    text: "I am tired, I want to go to bed.",
    said: [
      [6, "21:20"],
      [5, "21:05"],
      [3, "20:50"],
      [2, "21:30"],
      [1, "21:10"],
    ],
  },
  {
    text: "I need the toilet.",
    said: [
      [6, "12:30"],
      [5, "22:10"],
      [4, "07:05"],
      [3, "16:40"],
      [2, "07:20"],
      [1, "07:10"],
      [1, "13:00"],
    ],
  },
  {
    text: "Where are my glasses?",
    said: [
      [12, "10:40"],
      [9, "09:05"],
      [4, "10:15"],
      [2, "09:30"],
    ],
  },
  {
    text: "Please turn the TV on.",
    said: [
      [3, "19:20"],
      [2, "19:40"],
      [1, "19:30"],
    ],
  },
  {
    text: "My leg is in pain.",
    said: [
      [5, "15:20"],
      [3, "03:10"],
      [1, "14:00"],
    ],
  },
];

/**
 * David's history, dated in the days before `now` so that "this week" is true on any day the page
 * is opened. With `SAMPLE_NOW` the last entries fall on 18 December 2026.
 */
export function sampleHistory(now: string): HistoryEntry[] {
  return SAID_BEFORE.map((entry) => ({
    text: entry.text,
    said: entry.said.map(([daysAgo, time]) => shiftStamp(now, -daysAgo, time)),
  }));
}
