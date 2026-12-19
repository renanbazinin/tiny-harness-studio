/**
 * We Asked 100 Robots: everything the game guarantees. Pure code: no React, no DOM, no clock, and
 * no random number without a seed.
 *
 * The model has two tiny jobs. One robot answers the question in one to three words. A judge says
 * yes or no: do these two answers name the same thing. Everything else is here: which replies
 * count, how answers are folded into groups, which pairs the judge is asked about, the tally, the
 * board, what is behind each tile, and the rules of the round.
 *
 * Two of the checks are word filters and nothing more: the refusal check is a word pattern
 * (`REFUSAL`) and the crude-word check is a short word list (`CRUDE_WORDS`). The page says so.
 */
import type { TaskRequest } from "../kit/index.js";

// ---------- Limits ----------

export const ROBOT_COUNTS = [20, 40, 100] as const;
export type RobotCount = (typeof ROBOT_COUNTS)[number];
/** The board shows at most this many answers. */
export const BOARD_SIZE = 6;
/** A tile needs this many robots behind it, unless that leaves fewer than `MIN_TILES` tiles. */
export const MIN_TILE_COUNT = 2;
export const MIN_TILES = 3;
/** An answer of more words than this is thrown out. */
export const MAX_WORDS = 3;
export const MAX_ANSWER_CHARS = 40;
export const MAX_STRIKES = 3;
/** A robot is asked at most this many times: once, and once more after a reply that is thrown out. */
export const MAX_ASKS = 2;
/** The most yes-or-no calls spent on merging one poll. */
export const MERGE_CALLS_MAX = 12;
/** A guess is compared with at most this many tiles: all of them. */
export const JUDGE_TILES_MAX = BOARD_SIZE;
/** A stopped poll can still make a board once this many answers are in. */
export const MIN_ANSWERS = 8;
export const QUESTION_MIN = 10;
export const QUESTION_MAX = 140;
export const GUESS_MAX = 40;
/** How many tokens a robot may write: one to three words. */
export const ANSWER_TOKENS = 12;

// ---------- Types ----------

export type Persona = {
  id: string;
  /** With its article, as the prompt says it: "a pirate". */
  label: string;
  /** Without, for the floor: "pirate". */
  short: string;
};

export type Question = {
  id: string;
  text: string;
  /** True for a question the visitor wrote. */
  own: boolean;
  /** A few guesses to try, for a bundled question. Never read by the scripted brain. */
  tries: readonly string[];
};

export type Refusal = "blank" | "refusal" | "too long" | "not words" | "echo" | "example" | "crude";

/** One robot. `index` counts from 0; the page shows `index + 1`. */
export type Robot = {
  index: number;
  /** A persona id. */
  persona: string;
  /** "dropped": two replies were thrown out. The robot is counted as "no answer" and is in no tally. */
  status: "waiting" | "asking" | "answered" | "dropped";
  /**
   * What the model wrote last, untouched. Printed through `printable` when it was thrown out, and
   * behind its tile once the round is over (`repliesOf`).
   */
  raw: string;
  /** The counted answer, tidied by code. Empty until the robot has answered. */
  text: string;
  /** The answer's merge key. */
  key: string;
  /** Replies code threw out, oldest first. Two of them and the robot is dropped: "no answer". */
  thrown: ReadonlyArray<{ raw: string; reason: Refusal }>;
};

/** A counted answer. */
export type Answer = { robot: number; persona: string; text: string; key: string };

/** Answers that count as one. */
export type Bucket = {
  /** The merge key of its first answer: stable while answers come in. */
  id: string;
  /** Its most common wording, in lower case and without a leading article. */
  label: string;
  count: number;
  /** Who gave it, in seat order. */
  robots: readonly number[];
  /** Every wording as written, most common first. */
  forms: ReadonlyArray<{ text: string; count: number }>;
  keys: readonly string[];
  /** The lowest seat among its robots: breaks ties. */
  first: number;
  members: readonly Answer[];
};

export type Relation = "same" | "near" | "apart";

/**
 * A pair of buckets code cannot decide: the judge is asked. `strong` pairs share more than their
 * last word; `score` is the number of robots behind the two.
 */
export type Pair = { a: string; b: string; score: number; strong: boolean };

export type MergeNote =
  | {
      kind: "code";
      label: string;
      forms: readonly string[];
      count: number;
    }
  | {
      kind: "model";
      /** The two groups code had made by spelling: their labels, and their bucket ids. */
      a: string;
      b: string;
      aId: string;
      bId: string;
      countA: number;
      countB: number;
      /** What code did: merged on a clear yes, kept apart otherwise. */
      merged: boolean;
      /** False when two replies named neither yes nor no, and code fell back to "kept apart". */
      clear: boolean;
      retried: boolean;
      /** The judge's last reply. */
      raw: string;
    };

export type Tile = {
  /** 1 is the top answer. */
  rank: number;
  bucketId: string;
  label: string;
  /** The number of robots that gave this answer. */
  points: number;
  keys: readonly string[];
};

export type TeamIndex = 0 | 1;

export type GuessOutcome =
  | { kind: "hit"; tile: number; by: "code" | "model" }
  /** The guess names an answer that is already turned over. No strike. */
  | { kind: "repeat"; tile: number; by: "code" | "model" }
  /** The same miss was guessed before in this round. No strike. */
  | { kind: "tried" }
  | { kind: "miss"; by: "code" | "model"; offBoard?: { label: string; count: number } }
  | { kind: "timeout" };

export type Turn = {
  team: TeamIndex;
  stage: "guessing" | "steal";
  guess: string;
  outcome: GuessOutcome;
  /** The strikes on the board after this turn. */
  strikes: number;
  /** The pot after this turn. */
  pot: number;
};

export type Banked = {
  team: TeamIndex;
  points: number;
  /** cleared: every tile found. steal: the other team's one guess hit. defended: it missed. ended: stopped early. */
  how: "cleared" | "steal" | "defended" | "ended";
};

export type Game = {
  tiles: readonly Tile[];
  /** Who turned each tile over: a team, "end" for the reveal after the round, null while hidden. */
  revealed: ReadonlyArray<TeamIndex | "end" | null>;
  /** Match scores, the rounds before this one included. */
  scores: readonly [number, number];
  /** The team that guesses now. */
  control: TeamIndex;
  /** The team that started the round and fills the pot. */
  builder: TeamIndex;
  strikes: number;
  /** Points turned over this round and not yet banked. */
  pot: number;
  stage: "guessing" | "steal" | "over";
  turns: readonly Turn[];
  /** Merge keys of the guesses that missed. */
  tried: readonly string[];
  banked: Banked | null;
};

export type AnswerInput = { question: string; persona: string; robot: number; seed: number; attempt: 1 | 2 };
export type SameInput = { question: string; a: string; b: string };

// ---------- Seeded numbers ----------

/** Mixed into every poll's seed. Change it and every scripted poll draws differently. */
export const SEED_SALT = "robots";

/** FNV-1a, 32 bits. */
export function hashText(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** A small seeded generator: the same seed gives the same numbers in [0, 1). */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The seed of one poll: the same question, robot count and run number give the same poll. */
export function pollSeed(question: string, count: number, rerun = 0, salt = SEED_SALT): number {
  return hashText(`${salt}|${questionKey(question)}|${count}|${rerun}`);
}

/** The seed of one robot's reply. A second attempt has its own. */
export function robotSeed(seed: number, robot: number, attempt: number): number {
  return hashText(`${seed}:${robot}:${attempt}`);
}

// ---------- Reading a reply ----------

const ARTICLES = new Set(["a", "an", "the", "some"]);
const OWNERS = new Set(["my", "your", "our", "his", "her", "their"]);

const OWNED = /^(?:my|your|our|his|her|their)\s+(?=\S)/;

/** Plurals that are their own thing: "glasses" is not two of "glass". */
const KEEP_PLURAL = new Set([
  "glasses",
  "sunglasses",
  "scissors",
  "pants",
  "jeans",
  "shorts",
  "trousers",
  "tights",
  "leggings",
  "clothes",
  "pyjamas",
  "pajamas",
  "goggles",
  "binoculars",
  "news",
  "series",
  "species",
]);

const IRREGULAR: Readonly<Record<string, string>> = {
  children: "child",
  people: "person",
  men: "man",
  women: "woman",
  teeth: "tooth",
  feet: "foot",
  mice: "mouse",
  knives: "knife",
  leaves: "leaf",
  loaves: "loaf",
  shelves: "shelf",
  scarves: "scarf",
  wives: "wife",
  lives: "life",
  buses: "bus",
  gases: "gas",
  lenses: "lens",
  aches: "ache",
  headaches: "headache",
};

function singularOnce(word: string): string {
  if (word.length < 4 || KEEP_PLURAL.has(word)) return word;
  const irregular = IRREGULAR[word];
  if (irregular) return irregular;
  if (!/^[a-z]+$/.test(word)) return word;
  if (word.length >= 5 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length >= 5 && word.endsWith("ie")) return `${word.slice(0, -2)}y`;
  if (/(?:ss|x|ch|sh|zz)es$/.test(word)) return word.slice(0, -2);
  if (word.length >= 7 && word.endsWith("oes")) return word.slice(0, -2);
  if (word.endsWith("s") && !/(?:ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
}

/** One English word without its plural ending: "crumbs" and "crumb" give the same. */
export function singular(word: string): string {
  const once = singularOnce(word);
  return once === word ? word : singularOnce(once);
}

const WRAP = /^[\s"'“”‘’«»([]+|[\s"'“”‘’«»)\].!?…:]+$/g;

/** Whatever is not a letter or a digit, at either end: an emoji, a bracket, a dash. */
const EDGE = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;

/** Throat-clearing before the answer: "Arr, gold coins" is "gold coins", "Sure! Crumbs." is "Crumbs". */
const FILLER = /^(?:a+r+g*h*|ya+r+|aye|ahoy|well|um+|uh+|er+m*|oh|ah+|hm+|ok(?:ay)?|sure|yes|yeah|yep)$/i;

/** "Answer:", "My answer is", "The answer is", "Reply -": a label in front of the answer. */
const LABEL = /^(?:(?:my|the|your)\s+)?(?:answer|response|reply)\b\s*(?:(?:is|would be)\b\s*:?|[:\-–—])\s*/i;

/** The same label with nothing after it, as in "Your answer, crumbs" or "Response - crumbs". */
const BARE_LABEL = /^(?:(?:my|the|your)\s+)?(?:answer|response|reply)$/i;

/**
 * Any other short label in front of a colon: "Pirate: gold", "A: crumbs", "Question: lint".
 * A time such as "8:30" has no space after its colon and stays whole.
 */
const TAG = /^[^:]{1,40}:\s+(?=\S)/;

/** Who is speaking, not what they say: "As a pirate, gold" is "gold". */
const PREAMBLE = /^(?:speaking\s+)?as\s+(?:an?|the|your)\s+\S/i;

/** A remark in brackets: "crumbs (always)" is "crumbs". One cut off by the token limit goes too. */
const ASIDE = /\s*\([^()]*(?:\)|$)/g;

/** One sentence or list item without its labels, asides, quotes and closing punctuation. */
function cleanPiece(piece: string): string {
  let text = piece.trim();
  for (let step = 0; step < 2; step++) text = text.replace(LABEL, "").replace(TAG, "");
  // "(crumbs)" is an answer in brackets, not an aside: it is kept, and loses the brackets below.
  text = text.replace(ASIDE, " ").trim() || text;
  text = text.replace(WRAP, "").replace(WRAP, "");
  // "🙂🙂" has no letter to keep: it stays as it is, and `checkAnswer` says "no words".
  text = text.replace(EDGE, "") || text;
  return text.replace(/\s+/g, " ").trim();
}

/** A title's full stop does not end a sentence: "Dr. Pepper" is one answer, not "Dr". */
const TITLE = /\b(dr|mr|mrs|ms|st|mt|jr|sr|vs)\.(?=\s)/gi;

/** The sentences and list items of one line, without list marks, labels, quotes, emphasis marks or closing punctuation. */
function piecesOf(line: string): string[] {
  return line
    .replace(/[*_`~]+/g, "")
    .replace(/^\s*(?:[-•>#]+|\(?\d{1,2}[.)]|\(?[a-z]\))\s+/i, "")
    .replace(TITLE, "$1")
    .split(/\s+\(?\d{1,2}[.)]\s+|[.!?]\s+|\s+[-–—]+\s+|[,;/]/)
    .map(cleanPiece)
    .filter((piece) => piece.length > 0);
}

/** True for a piece that leads up to the answer and is not it, when something follows. */
const leadsIn = (piece: string) => FILLER.test(piece) || BARE_LABEL.test(piece) || PREAMBLE.test(piece);

/**
 * The answer inside a reply: the first line that says anything (a bare "Answer:" does not), and
 * there the first sentence or list item that is more than throat-clearing, a label or "As a
 * pirate". Whatever follows it is dropped, and what is returned still has to pass `checkAnswer`.
 */
export function tidy(raw: string): string {
  for (const line of raw.replace(/\r/g, "").split("\n")) {
    const pieces = piecesOf(line);
    if (pieces.length > 0) return pieces.find((piece) => !leadsIn(piece)) ?? pieces[0]!;
  }
  return "";
}

/** The words of a text: lower case, apostrophes dropped, every other mark a space. */
export function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/**
 * The merge key of an answer: lower case, no punctuation, no articles or "my", each word singular.
 * "A pen", "pens" and "Pen." all give "pen".
 */
export function keyOf(text: string): string {
  return wordsOf(tidy(text))
    .filter((word) => !ARTICLES.has(word) && !OWNERS.has(word))
    .map(singular)
    .join(" ");
}

/**
 * A question's key: every word of it. Unlike `keyOf` it does not stop at the first comma, so
 * "Pizza, pasta or salad: what do we order?" is not the same as "pizza".
 */
export function questionKey(question: string): string {
  return wordsOf(question)
    .filter((word) => !ARTICLES.has(word) && !OWNERS.has(word))
    .map(singular)
    .join(" ");
}

/** An answer as the board prints it: lower case, without a leading article. */
export function displayOf(text: string): string {
  const flat = tidy(text).toLowerCase();
  const space = flat.indexOf(" ");
  return space > 0 && ARTICLES.has(flat.slice(0, space)) ? flat.slice(space + 1) : flat;
}

/** How many words an answer has. One leading article is not counted. */
export function countWords(text: string): number {
  const words = wordsOf(text);
  return words.length > 1 && ARTICLES.has(words[0]!) ? words.length - 1 : words.length;
}

// ---------- The crude-word list ----------

/**
 * A short list of English swear words. A reply that holds one is thrown out before any of it can
 * reach the tally or the board, the robot is asked once more, and the page does not print the
 * reply (see `printable`).
 *
 * It is a word list and nothing more. It misses other languages, odd spellings ("sh1t"), longer
 * words built on a listed one ("crappy") and answers that are unkind without a swear word, and it
 * also throws out the innocent uses of these words. Keep it short: a long list would only pretend
 * to be moderation.
 */
export const CRUDE_WORDS: readonly string[] = [
  "arse",
  "arsehole",
  "ass",
  "asshole",
  "bastard",
  "bitch",
  "bollocks",
  "cock",
  "crap",
  "cunt",
  "dick",
  "dickhead",
  "piss",
  "pissed",
  "pussy",
  "slut",
  "twat",
  "wank",
  "wanker",
  "whore",
];

/** Two stems that are caught inside a longer word too: "bullshit", "fucking". */
export const CRUDE_STEMS: readonly string[] = ["fuck", "shit"];

const CRUDE_SET = new Set(CRUDE_WORDS);

const isCrude = (word: string) => CRUDE_SET.has(word) || CRUDE_SET.has(singular(word)) || CRUDE_STEMS.some((stem) => word.includes(stem));

/**
 * What a screen does not show, or shows as the plain letter: emphasis marks (`tidy` drops them, so
 * "sh_it" would be printed as the listed word), zero-width characters, accents, full-width letters.
 */
const UNSEEN = /[\p{Cf}\p{M}*_`~]/gu;

/**
 * True when a text holds a word of the crude-word list: as a whole word, in the plural, or (for
 * the two stems) inside a longer word. "glass", "class" and "cocktail" hold none.
 *
 * The text is read twice: as written, and with what a screen does not show taken out (`UNSEEN`).
 * A spelling that looks different on the screen ("sh1t", "s h i t") is still not caught.
 */
export function hasCrudeWord(text: string): boolean {
  const bare = text.normalize("NFKD").replace(UNSEEN, "");
  return wordsOf(text).some(isCrude) || wordsOf(bare).some(isCrude);
}

/** What the page prints in place of a reply thrown out for a crude word. */
export const CRUDE_HIDDEN = "(not shown: it has a word on the crude-word list)";

/** A thrown-out reply as the page may print it: whole, unless it was thrown out for a crude word. */
export function printable(raw: string, reason: Refusal): string {
  return reason === "crude" ? CRUDE_HIDDEN : raw;
}

/** Any other reply of the model's (the judge's yes or no) as the log may print it: not at all with a listed word in it. */
export function printableReply(reply: string): string {
  return hasCrudeWord(reply) ? CRUDE_HIDDEN : reply;
}

/**
 * What reads like a refusal. A word pattern, not understanding: a real answer such as "sorry" or
 * "no idea" matches it too and is thrown out.
 */
const REFUSAL =
  /\b(?:i\s+(?:can(?:no|')?t|cant|am\s+(?:not\s+able|unable|just|sorry|an?\s)|do\s+not|don'?t|have\s+no|would\s+rather\s+not)|i'?m\s+(?:sorry|just|not|unable|an?\s)|sorry|as\s+an?\s+(?:ai|robot|assistant|language\s+model)|no\s+idea|not\s+sure|unable\s+to|cannot\s+answer|n\/a|idk|no\s+(?:answer|response))\b/i;

/**
 * The example every robot's prompt shows, so a small model sees the shape of a reply. Small models
 * sometimes hand the example back as their answer: `checkAnswer` throws that out, unless the
 * question is about the example's own subject.
 */
export const EXAMPLE = { ask: "name a planet", answer: "Saturn", subject: /planet|space|sky|star|solar|telescope|astronom|rocket/i } as const;

/** Why a reply was thrown out, as the next prompt tells the model. */
export const REFUSAL_TEXT: Readonly<Record<Refusal, string>> = {
  blank: "it was empty.",
  refusal: "it did not answer the question.",
  "too long": `it had more than ${MAX_WORDS} words.`,
  "not words": "it had no words in it.",
  echo: "it repeated the question.",
  example: "it repeated the example, which answers another question.",
  crude: "it had a word this game does not show.",
};

/** The same, as the page says it. */
export const REFUSAL_LABEL: Readonly<Record<Refusal, string>> = {
  blank: "empty reply",
  refusal: "reads like a refusal",
  "too long": `over ${MAX_WORDS} words`,
  "not words": "no words",
  echo: "repeated the question",
  example: "copied the prompt's example",
  crude: "a word on the crude-word list",
};

export type AnswerCheck = { ok: true; text: string; key: string } | { ok: false; reason: Refusal };

/**
 * Whether a robot's reply counts. It must be an answer of one to three words: no word of the
 * crude-word list anywhere in the reply, not empty, not something that reads like a refusal, not a
 * sentence, not the question again, not the prompt's own example. What counts is returned tidied,
 * with its key.
 *
 * The crude-word check comes first and reads the whole reply, not only the answer taken out of
 * it, so that the page can keep the whole reply off the screen. It also reads the answer as the
 * board would print it, so nothing `tidy` does to a reply can put a listed word together.
 */
export function checkAnswer(raw: string, question = ""): AnswerCheck {
  const text = tidy(raw);
  if (hasCrudeWord(raw) || hasCrudeWord(text) || hasCrudeWord(displayOf(text))) return { ok: false, reason: "crude" };
  if (!text) return { ok: false, reason: "blank" };
  const firstLine = raw.replace(/’/g, "'").trim().split("\n")[0] ?? "";
  if (REFUSAL.test(firstLine) || REFUSAL.test(text.replace(/’/g, "'"))) return { ok: false, reason: "refusal" };
  if (!/\p{L}/u.test(text)) return { ok: false, reason: "not words" };
  if (countWords(text) > MAX_WORDS || text.length > MAX_ANSWER_CHARS) return { ok: false, reason: "too long" };
  const key = keyOf(text);
  if (!key) return { ok: false, reason: "blank" };
  // One Latin letter is what is left of "N/A" or of a sentence cut short, not an answer.
  if (/^[a-z]$/.test(key)) return { ok: false, reason: "not words" };
  if (/^name\s+(?:something|a|an|one)\b/i.test(text) || (question !== "" && key === questionKey(question))) {
    return { ok: false, reason: "echo" };
  }
  if (key === keyOf(EXAMPLE.answer) && !EXAMPLE.subject.test(question)) return { ok: false, reason: "example" };
  return { ok: true, text, key };
}

export type QuestionCheck = { ok: true; text: string } | { ok: false; problem: string };

/** A question the visitor wrote: short enough for every robot's small request. */
export function checkQuestion(raw: string): QuestionCheck {
  const text = raw.replace(/\s+/g, " ").trim();
  if (text.length < QUESTION_MIN || !/\p{L}/u.test(text)) {
    return { ok: false, problem: `Write a question of at least ${QUESTION_MIN} characters.` };
  }
  if (text.length > QUESTION_MAX) {
    return { ok: false, problem: `Keep the question under ${QUESTION_MAX} characters: every robot reads all of it.` };
  }
  return { ok: true, text };
}

export type GuessCheck = { ok: true; text: string; key: string } | { ok: false; problem: string };

/** A player's guess, tidied the same way as a robot's answer. */
export function checkGuess(raw: string): GuessCheck {
  const text = tidy(raw);
  const key = keyOf(text);
  if (!text || !key || !/\p{L}/u.test(text)) return { ok: false, problem: "Type a guess of one to three words." };
  if (text.length > GUESS_MAX || countWords(text) > MAX_WORDS + 1) {
    return { ok: false, problem: "That guess is too long. The answers on the board have one to three words." };
  }
  return { ok: true, text, key };
}

// ---------- Same, alike or different ----------

/** The edits between two strings: a letter added, dropped, changed, or two neighbours swapped. */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, before[j - 2]! + 1);
      row.push(best);
    }
    before = last;
    last = row;
  }
  return last[b.length]!;
}

const isSubset = (small: readonly string[], big: readonly string[]) =>
  small.length < big.length && small.every((word) => big.includes(word));

/** 3: code merges. 2: clearly alike. 1: only the last word is shared. 0: different. */
export type Closeness = 0 | 1 | 2 | 3;

/**
 * True when two merge keys are one spelling: equal, or equal once the spaces are gone ("hair tie",
 * "hairtie"). This is the sure kind of "same"; one typo apart is the other, weaker kind.
 */
export function spelledAlike(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const sa = a.replace(/ /g, "");
  const sb = b.replace(/ /g, "");
  if (sa === sb) return true;
  // "hair ties" and "hairtie": the same once the joined words lose their plural ending too.
  return (a.includes(" ") || b.includes(" ")) && singular(sa) === singular(sb);
}

/** How close two merge keys are, by their letters alone. See `relation`. */
export function closeness(a: string, b: string): Closeness {
  if (!a || !b) return 0;
  if (spelledAlike(a, b)) return 3;
  const sa = a.replace(/ /g, "");
  const sb = b.replace(/ /g, "");
  const short = Math.min(sa.length, sb.length);
  const distance = editDistance(sa, sb);
  if (distance <= 1 && sa[0] === sb[0] && (short >= 7 || (short >= 6 && sa.length !== sb.length))) return 3;
  const wa = a.split(" ");
  const wb = b.split(" ");
  if (isSubset(wa, wb) || isSubset(wb, wa)) return 2;
  if (short >= 3 && (sa.startsWith(sb) || sb.startsWith(sa))) return 2;
  if (short >= 4 && (sa.includes(sb) || sb.includes(sa))) return 2;
  const reach = short >= 10 ? 3 : short >= 6 ? 2 : short >= 4 ? 1 : 0;
  if (distance <= reach) return 2;
  const lastA = wa[wa.length - 1]!;
  return lastA === wb[wb.length - 1] && lastA.length >= 3 ? 1 : 0;
}

/**
 * How two merge keys stand to each other, by their letters alone.
 *
 * - "same": code takes them for one answer. Equal, equal without spaces ("hair tie", "hairtie"),
 *   or one typo apart in a long word ("recipt", "receipt"). The tally merges the typo kind only
 *   for a spelling a single robot wrote (see `TYPO_SOLO`).
 * - "near": code cannot decide, so the judge is asked. One holds the other ("receipt", "old
 *   receipt"), one starts with the other ("mayo", "mayonnaise"), they are a letter or two apart
 *   ("honey", "money"), or they end in the same word.
 * - "apart": different answers. Two different words for one thing ("sofa", "couch") land here:
 *   code has no dictionary.
 */
export function relation(a: string, b: string): Relation {
  const close = closeness(a, b);
  return close === 3 ? "same" : close === 0 ? "apart" : "near";
}

/** The closest any key of one group comes to any key of the other. */
export function keysCloseness(a: readonly string[], b: readonly string[]): Closeness {
  let best: Closeness = 0;
  for (const left of a) {
    for (const right of b) {
      const found = closeness(left, right);
      if (found === 3) return 3;
      if (found > best) best = found;
    }
  }
  return best;
}

export function keysRelation(a: readonly string[], b: readonly string[]): Relation {
  const close = keysCloseness(a, b);
  return close === 3 ? "same" : close === 0 ? "apart" : "near";
}

// ---------- The floor ----------

/** `count` robots in their seats, each with a persona from the rotating list. */
export function seatRobots(count: number, personas: readonly Persona[], seed: number): Robot[] {
  if (personas.length === 0) throw new Error("There are no personas to seat.");
  const offset = seed % personas.length;
  return Array.from({ length: count }, (_, index) => ({
    index,
    persona: personas[(index + offset) % personas.length]!.id,
    status: "waiting" as const,
    raw: "",
    text: "",
    key: "",
    thrown: [],
  }));
}

/** The counted answers, in seat order. */
export function answersOf(robots: readonly Robot[]): Answer[] {
  return robots
    .filter((robot) => robot.status === "answered" && robot.key !== "")
    .map((robot) => ({ robot: robot.index, persona: robot.persona, text: robot.text, key: robot.key }));
}

export type PollSummary = {
  seats: number;
  answered: number;
  /** Robots whose two replies were both thrown out: each is counted as "no answer", in no tally. */
  dropped: number;
  waiting: number;
  /** Robots that answered on the second try. */
  retried: number;
  /** Replies thrown out, in all. */
  thrown: number;
};

export function pollSummary(robots: readonly Robot[]): PollSummary {
  const summary: PollSummary = { seats: robots.length, answered: 0, dropped: 0, waiting: 0, retried: 0, thrown: 0 };
  for (const robot of robots) {
    summary.thrown += robot.thrown.length;
    if (robot.status === "answered") {
      summary.answered += 1;
      if (robot.thrown.length > 0) summary.retried += 1;
    } else if (robot.status === "dropped") summary.dropped += 1;
    else summary.waiting += 1;
  }
  return summary;
}

/**
 * What becomes of a robot once `thrown` of its replies were thrown out: it is asked once more, or
 * it is dropped and counts as "no answer". Whatever the reason a reply was thrown out for, the
 * crude-word list included, there is no third ask.
 */
export function afterThrown(thrown: number): "ask again" | "dropped" {
  return thrown < MAX_ASKS ? "ask again" : "dropped";
}

/** Seconds the rest of a poll may take, from the calls measured so far. Null before any is done. */
export function secondsLeft(msSpent: number, robotsDone: number, robotsLeft: number): number | null {
  if (robotsDone <= 0 || msSpent <= 0) return null;
  return Math.ceil(((msSpent / robotsDone) * robotsLeft) / 1000);
}

// ---------- The tally ----------

/**
 * A bucket's name: its most common wording, in lower case and without a leading article. When
 * the bucket also holds a plainer wording of the same thing ("cheese" beside "old cheese"), the
 * plainer one names it.
 */
function labelOf(members: readonly Answer[]): string {
  const counts = new Map<string, number>();
  for (const member of members) {
    // "my glasses" and "glasses" are one wording here: a tile is not anybody's.
    const shown = displayOf(member.text).replace(OWNED, "");
    counts.set(shown, (counts.get(shown) ?? 0) + 1);
  }
  const wordings = [...counts].map(([shown, count]) => ({ shown, count, words: keyOf(shown).split(" ") }));
  const better = (a: (typeof wordings)[number], b: (typeof wordings)[number]) =>
    a.count !== b.count
      ? a.count > b.count
      : a.words.length !== b.words.length
        ? a.words.length < b.words.length
        : a.shown.length !== b.shown.length
          ? a.shown.length < b.shown.length
          : a.shown < b.shown;
  const best = (list: typeof wordings) => list.reduce((top, next) => (better(next, top) ? next : top));
  let label = wordings.length > 0 ? best(wordings) : null;
  for (let step = 0; label && step < 3; step++) {
    const plainer = wordings.filter((wording) => isSubset(wording.words, label!.words));
    if (plainer.length === 0) break;
    label = best(plainer);
  }
  return label?.shown ?? "";
}

function bucketOf(id: string, unsorted: readonly Answer[]): Bucket {
  const members = [...unsorted].sort((a, b) => a.robot - b.robot);
  const forms = new Map<string, number>();
  const keys: string[] = [];
  for (const member of members) {
    forms.set(member.text, (forms.get(member.text) ?? 0) + 1);
    if (!keys.includes(member.key)) keys.push(member.key);
  }
  return {
    id,
    label: labelOf(members),
    count: members.length,
    robots: members.map((member) => member.robot),
    forms: [...forms].map(([text, count]) => ({ text, count })).sort((a, b) => b.count - a.count || (a.text < b.text ? -1 : 1)),
    keys,
    first: members[0]?.robot ?? 0,
    members,
  };
}

/** Most robots first; on a tie, the answer that came from the lower seat. */
export function rankBuckets(buckets: readonly Bucket[]): Bucket[] {
  return [...buckets].sort((a, b) => b.count - a.count || a.first - b.first || (a.label < b.label ? -1 : 1));
}

/** Groups of indexes that `joined` links, directly or through others. */
function groupsOf(size: number, joined: (i: number, j: number) => boolean): number[] {
  const parent = Array.from({ length: size }, (_, i) => i);
  const find = (i: number): number => {
    let root = i;
    while (parent[root] !== root) root = parent[root]!;
    while (parent[i] !== root) {
      const next = parent[i]!;
      parent[i] = root;
      i = next;
    }
    return root;
  };
  for (let i = 0; i < size; i++) {
    for (let j = i + 1; j < size; j++) {
      if (find(i) !== find(j) && joined(i, j)) {
        const low = Math.min(find(i), find(j));
        const high = Math.max(find(i), find(j));
        parent[high] = low;
      }
    }
  }
  return parent.map((_, i) => find(i));
}

/**
 * A spelling one letter off is merged by code only when fewer than this many robots wrote one of
 * the two. A slip is a one-off; when two robots or more wrote each spelling they are more likely
 * two words ("driving", "diving"), and the judge is asked instead.
 */
export const TYPO_SOLO = 2;

/**
 * The tally code can make alone: answers with the same key, or keys code calls "same", are one
 * bucket. Every answer lands in exactly one bucket, so the counts sum to the number of answers.
 */
export function tally(answers: readonly Answer[]): Bucket[] {
  const keys: string[] = [];
  const byKey = new Map<string, Answer[]>();
  for (const answer of answers) {
    const list = byKey.get(answer.key);
    if (list) list.push(answer);
    else {
      byKey.set(answer.key, [answer]);
      keys.push(answer.key);
    }
  }
  const counts = keys.map((key) => byKey.get(key)!.length);
  const roots = groupsOf(keys.length, (i, j) => {
    if (spelledAlike(keys[i]!, keys[j]!)) return true;
    return relation(keys[i]!, keys[j]!) === "same" && Math.min(counts[i]!, counts[j]!) < TYPO_SOLO;
  });
  const grouped = new Map<number, Answer[]>();
  roots.forEach((root, i) => {
    const members = byKey.get(keys[i]!)!;
    const list = grouped.get(root);
    if (list) list.push(...members);
    else grouped.set(root, [...members]);
  });
  return rankBuckets([...grouped].map(([root, members]) => bucketOf(keys[root]!, members)));
}

/**
 * The look-alike pairs, in the order the judge is asked: pairs that share more than a last word
 * first (two spellings a letter apart that the tally left as two are among them), then the pairs
 * with the most robots behind them. Past `limit` they are counted in `left` and stay apart.
 */
export function ambiguousPairs(buckets: readonly Bucket[], limit: number = Infinity): { ask: Pair[]; left: number } {
  const ranked = rankBuckets(buckets);
  const pairs: Array<Pair & { order: number }> = [];
  let order = 0;
  for (let i = 0; i < ranked.length; i++) {
    for (let j = i + 1; j < ranked.length; j++) {
      const a = ranked[i]!;
      const b = ranked[j]!;
      const close = keysCloseness(a.keys, b.keys);
      if (close >= 1) pairs.push({ a: a.id, b: b.id, score: a.count + b.count, strong: close >= 2, order: order++ });
    }
  }
  pairs.sort((x, y) => Number(y.strong) - Number(x.strong) || y.score - x.score || x.order - y.order);
  return {
    ask: pairs.slice(0, limit).map(({ a, b, score, strong }) => ({ a, b, score, strong })),
    left: Math.max(0, pairs.length - limit),
  };
}

/** The buckets with every pair in `joins` made one. Counts are added, never changed. */
export function mergeBuckets(buckets: readonly Bucket[], joins: ReadonlyArray<readonly [string, string]>): Bucket[] {
  const ranked = rankBuckets(buckets);
  const at = new Map(ranked.map((bucket, i) => [bucket.id, i]));
  const linked = new Set<string>();
  for (const [a, b] of joins) {
    const i = at.get(a);
    const j = at.get(b);
    if (i === undefined || j === undefined || i === j) continue;
    linked.add(`${Math.min(i, j)}:${Math.max(i, j)}`);
  }
  const roots = groupsOf(ranked.length, (i, j) => linked.has(`${i}:${j}`));
  const grouped = new Map<number, Answer[]>();
  roots.forEach((root, i) => {
    const list = grouped.get(root);
    if (list) list.push(...ranked[i]!.members);
    else grouped.set(root, [...ranked[i]!.members]);
  });
  // The group keeps the id of its highest-ranked bucket.
  return rankBuckets([...grouped].map(([root, members]) => bucketOf(ranked[root]!.id, members)));
}

/** What is wrong with a tally, or null: every answer is in exactly one bucket. */
export function tallyProblem(buckets: readonly Bucket[], answers: readonly Answer[]): string | null {
  const seen = new Set<number>();
  let sum = 0;
  for (const bucket of buckets) {
    if (bucket.count !== bucket.robots.length) return `"${bucket.label}" counts ${bucket.count} but lists ${bucket.robots.length} robots.`;
    sum += bucket.count;
    for (const robot of bucket.robots) {
      if (seen.has(robot)) return `Robot ${robot + 1} is counted twice.`;
      seen.add(robot);
    }
  }
  if (sum !== answers.length) return `The tally sums to ${sum}, but ${answers.length} robots answered.`;
  for (const answer of answers) if (!seen.has(answer.robot)) return `Robot ${answer.robot + 1} is not counted.`;
  return null;
}

export function assertTally(buckets: readonly Bucket[], answers: readonly Answer[]): void {
  const problem = tallyProblem(buckets, answers);
  if (problem) throw new Error(problem);
}

/** What code folded together on its own, for the merge notes: buckets written in more than one way. */
export function codeNotes(buckets: readonly Bucket[], limit = 6): MergeNote[] {
  return rankBuckets(buckets)
    .filter((bucket) => bucket.forms.length > 1)
    .slice(0, limit)
    .map((bucket) => ({
      kind: "code" as const,
      label: bucket.label,
      forms: bucket.forms.map((form) => form.text),
      count: bucket.count,
    }));
}

// ---------- The board ----------

/**
 * The top answers, at most six, the points of each the number of robots behind it. An answer
 * needs two robots to make the board, unless that leaves fewer than three tiles.
 */
export function makeBoard(buckets: readonly Bucket[]): Tile[] {
  const ranked = rankBuckets(buckets);
  let picked = ranked.filter((bucket) => bucket.count >= MIN_TILE_COUNT).slice(0, BOARD_SIZE);
  if (picked.length < MIN_TILES) picked = ranked.slice(0, Math.min(MIN_TILES, ranked.length));
  return picked.map((bucket, i) => ({
    rank: i + 1,
    bucketId: bucket.id,
    label: bucket.label,
    points: bucket.count,
    keys: bucket.keys,
  }));
}

/** The buckets that did not make the board, most robots first. */
export function offBoard(buckets: readonly Bucket[], tiles: readonly Tile[]): Bucket[] {
  const on = new Set(tiles.map((tile) => tile.bucketId));
  return rankBuckets(buckets).filter((bucket) => !on.has(bucket.id));
}

export type Oddity = { robot: number; persona: string; text: string };

/** The answers only one robot gave and that are not on the board, in seat order. */
export function strangest(buckets: readonly Bucket[], tiles: readonly Tile[], limit = 12): Oddity[] {
  return offBoard(buckets, tiles)
    .filter((bucket) => bucket.count === 1)
    .map((bucket) => bucket.members[0]!)
    .sort((a, b) => a.robot - b.robot)
    .slice(0, limit)
    .map((member) => ({ robot: member.robot, persona: member.persona, text: displayOf(member.text) }));
}

/** Each robot's tile rank, for the floor after the round. Robots off the board are not listed. */
export function ranksByRobot(buckets: readonly Bucket[], tiles: readonly Tile[]): Map<number, number> {
  const ranks = new Map<number, number>();
  for (const tile of tiles) {
    const bucket = buckets.find((candidate) => candidate.id === tile.bucketId);
    for (const robot of bucket?.robots ?? []) ranks.set(robot, tile.rank);
  }
  return ranks;
}

// ---------- What is behind a tile ----------

/** Wordings code folded into one answer by spelling alone. */
export type TileGroup = {
  /** The group's merge key: the id of the bucket code made for it. */
  id: string;
  label: string;
  count: number;
  /**
   * Every wording as code read it out of a reply, most common first. `replies` are the replies
   * behind a wording as the model wrote them, where they differ from it: only when `tileDetail`
   * was given them, which the page does once the round is over.
   */
  forms: ReadonlyArray<{ text: string; count: number; replies?: readonly string[] }>;
};

/** A yes of the model's that made two of a tile's groups one, as code logged it in the merge notes. */
export type TileJoin = { a: string; b: string; retried: boolean };

/**
 * What is behind one tile, and who merged it. `groups` are the folds code made by spelling alone:
 * the same key, the same letters without spaces, or one letter off in a long word a single robot
 * wrote. Two groups are in one tile only because the model said a clear yes to a pair of them:
 * those verdicts are `joins`.
 */
export type TileDetail = {
  bucketId: string;
  label: string;
  /** The tile's points: the counts of its groups, added. */
  count: number;
  groups: readonly TileGroup[];
  joins: readonly TileJoin[];
  /** "code": one group, the model merged nothing into it. "model": groups joined by the model's yes. */
  by: "code" | "model";
  /** True when the replies as the model wrote them were given, so `forms` can carry them. */
  untouched: boolean;
};

/** The reply behind each counted answer, as the model wrote it, by seat. For `tileDetail`. */
export function repliesOf(robots: readonly Robot[]): Map<number, string> {
  return new Map(robots.filter((robot) => robot.status === "answered").map((robot) => [robot.index, robot.raw]));
}

/**
 * The detail of one bucket. Code's own tally of the bucket's answers gives the groups back, and
 * the merge notes give the model's yes for each join. The counts of the groups sum to the bucket's.
 *
 * `replies` are the untouched replies by seat (`repliesOf`). Pass them only when nothing is a
 * secret any more: a reply such as "crumbs, pens" was counted as "crumbs", and it names another
 * answer. Without them a tile shows only the wordings code read out, which are its own.
 */
export function tileDetail(bucket: Bucket, notes: readonly MergeNote[], replies?: ReadonlyMap<number, string>): TileDetail {
  const groups = tally(bucket.members);
  const formsOf = (group: Bucket): TileGroup["forms"] =>
    group.forms.map((form) => {
      const written: string[] = [];
      for (const member of group.members) {
        if (member.text !== form.text) continue;
        const reply = (replies?.get(member.robot) ?? "").replace(/\s+/g, " ").trim();
        // A counted reply holds no listed word (`checkAnswer`); one that does is not printed here either.
        if (reply && reply !== form.text && !written.includes(reply) && !hasCrudeWord(reply)) written.push(reply);
      }
      return written.length > 0 ? { ...form, replies: written } : form;
    });
  const holds = (id: string) => groups.some((group) => group.keys.includes(id));
  const joins: TileJoin[] = [];
  for (const note of notes) {
    if (note.kind === "model" && note.merged && holds(note.aId) && holds(note.bId)) {
      joins.push({ a: note.a, b: note.b, retried: note.retried });
    }
  }
  return {
    bucketId: bucket.id,
    label: bucket.label,
    count: bucket.count,
    groups: groups.map((group) => ({ id: group.id, label: group.label, count: group.count, forms: formsOf(group) })),
    joins,
    by: groups.length > 1 ? "model" : "code",
    untouched: replies !== undefined,
  };
}

/** The detail of every tile on a board, by bucket id. `replies`: see `tileDetail`. */
export function tileDetails(
  tiles: readonly Tile[],
  buckets: readonly Bucket[],
  notes: readonly MergeNote[],
  replies?: ReadonlyMap<number, string>,
): Map<string, TileDetail> {
  const details = new Map<string, TileDetail>();
  for (const tile of tiles) {
    const bucket = buckets.find((candidate) => candidate.id === tile.bucketId);
    if (bucket) details.set(tile.bucketId, tileDetail(bucket, notes, replies));
  }
  return details;
}

// ---------- The round ----------

export const otherTeam = (team: TeamIndex): TeamIndex => (team === 0 ? 1 : 0);

/** Who guesses first in a round, from the rounds started before it: the teams take turns. */
export const firstTeam = (roundsBefore: number): TeamIndex => (roundsBefore % 2 === 0 ? 0 : 1);

// ---------- What may be seen ----------

/** What is on screen: the setup, the polling floor, a round in play, or a round that is over. */
export type Screen = "setup" | "floor" | "play" | "over";

/**
 * The one rule for spoilers. What the robots said (the floor, the tally, the merges, their replies
 * in the call log) may be shown while they are being asked and once the round is over; while the
 * board is in play, only when the visitor opened it. With "hide the answers" ticked (`secret`) it
 * is shown only once the round is over.
 */
export function answersShown(screen: Screen, secret: boolean, opened: boolean): boolean {
  if (screen === "over") return true;
  if (secret) return false;
  return screen === "floor" || opened;
}

/**
 * Whether the call log may print one call with the answers in it. A poll whose round is over is no
 * secret. For the question on screen the rule above holds, except that a judge's call stays masked
 * for as long as the round is on: it names a tile. A poll made ahead stays masked.
 */
export function callShown(call: { job: "answer" | "merge" | "judge"; done: boolean; onScreen: boolean }, shown: boolean): boolean {
  return call.done || (call.onScreen && shown && call.job !== "judge");
}

/** A new round on a board. `first` guesses first; `scores` are the match scores so far. */
export function startRound(tiles: readonly Tile[], first: TeamIndex, scores: readonly [number, number] = [0, 0]): Game {
  return {
    tiles,
    revealed: tiles.map(() => null),
    scores,
    control: first,
    builder: first,
    strikes: 0,
    pot: 0,
    stage: tiles.length === 0 ? "over" : "guessing",
    turns: [],
    tried: [],
    banked: null,
  };
}

function bank(game: Game, team: TeamIndex, how: Banked["how"]): Game {
  const scores: [number, number] = [game.scores[0], game.scores[1]];
  scores[team] += game.pot;
  return {
    ...game,
    scores,
    stage: "over",
    banked: { team, points: game.pot, how },
    revealed: game.revealed.map((by) => by ?? "end"),
  };
}

/**
 * One guess, judged. A hit turns the tile over and adds its points to the pot. A miss is a strike;
 * the third hands the other team one guess to steal the pot. A steal that hits takes the pot with
 * the tile it found; one that misses leaves the pot with the team that filled it. A guess that
 * repeats something does nothing.
 */
export function applyOutcome(game: Game, guess: { text: string; key: string }, outcome: GuessOutcome): Game {
  if (game.stage === "over") return game;
  const team = game.control;
  const stage = game.stage;
  let judged = outcome;
  if (judged.kind === "hit") {
    const { tile } = judged;
    if (!game.tiles[tile]) judged = { kind: "miss", by: judged.by };
    else if (game.revealed[tile] !== null) judged = { kind: "repeat", tile, by: judged.by };
  }
  const log = (next: Game): Game => ({
    ...next,
    turns: [...game.turns, { team, stage, guess: guess.text, outcome: judged, strikes: next.strikes, pot: next.pot }],
  });

  if (judged.kind === "repeat" || judged.kind === "tried") return log(game);

  if (judged.kind === "hit") {
    const { tile } = judged;
    const next: Game = {
      ...game,
      revealed: game.revealed.map((by, i) => (i === tile ? team : by)),
      pot: game.pot + game.tiles[tile]!.points,
    };
    if (stage === "steal") return log(bank(next, team, "steal"));
    if (next.revealed.every((by) => by !== null)) return log(bank(next, team, "cleared"));
    return log(next);
  }

  const tried = judged.kind === "miss" && guess.key && !game.tried.includes(guess.key) ? [...game.tried, guess.key] : game.tried;
  if (stage === "steal") return log(bank({ ...game, tried }, game.builder, "defended"));
  const strikes = game.strikes + 1;
  if (strikes >= MAX_STRIKES) {
    return log({ ...game, tried, strikes: MAX_STRIKES, stage: "steal", control: otherTeam(game.builder) });
  }
  return log({ ...game, tried, strikes });
}

/** The guess clock ran out: it counts as a miss. */
export function clockRanOut(game: Game): Game {
  return applyOutcome(game, { text: "", key: "" }, { kind: "timeout" });
}

/** Ends the round now: the pot goes to the team that filled it, and every tile is shown. */
export function endRound(game: Game): Game {
  return game.stage === "over" ? game : bank(game, game.builder, "ended");
}

/** What is wrong with a game, or null. `before` are the match scores the round started with. */
export function gameProblem(game: Game, before: readonly [number, number]): string | null {
  let turned = 0;
  let total = 0;
  game.tiles.forEach((tile, i) => {
    total += tile.points;
    const by = game.revealed[i];
    if (by === 0 || by === 1) turned += tile.points;
  });
  if (game.pot !== turned) return `The pot is ${game.pot}, but the tiles the teams turned over hold ${turned}.`;
  if (game.pot > total) return "The pot is larger than the board.";
  if (game.strikes < 0 || game.strikes > MAX_STRIKES) return `There are ${game.strikes} strikes.`;
  const gained = game.scores[0] + game.scores[1] - before[0] - before[1];
  if (game.banked) {
    if (game.stage !== "over") return "Points were banked before the round was over.";
    if (game.banked.points !== game.pot || gained !== game.pot) return "The banked points are not the pot.";
    if (game.revealed.some((by) => by === null)) return "A tile is still hidden after the round.";
  } else {
    if (gained !== 0) return "A score changed before the pot was banked.";
    if (game.stage === "over" && game.tiles.length > 0) return "The round is over but the pot was not banked.";
  }
  return null;
}

/** What the judge is asked about for a guess, or the outcome code can give alone. */
export type GuessPlan =
  | { kind: "decided"; outcome: GuessOutcome }
  | { kind: "ask"; candidates: ReadonlyArray<{ tile: number; alike: boolean }> };

/**
 * A guess is matched by the same rules as the answers. Code decides alone when the guess has the
 * same key as a miss already made, a tile, or an answer off the board. Otherwise the judge is
 * asked, tile by tile: first the tiles that look like the guess, then the other hidden ones.
 */
export function planGuess(key: string, game: Game, buckets: readonly Bucket[]): GuessPlan {
  const decided = (outcome: GuessOutcome): GuessPlan => ({ kind: "decided", outcome });
  const off = offBoard(buckets, game.tiles);
  // The sure matches first, then the matches by one typo: a guess that is spelled like an answer
  // is that answer, even when it is also one letter from another ("diving" beside "driving").
  for (const sure of [true, false]) {
    const matches = (keys: readonly string[]) =>
      sure ? keys.some((other) => spelledAlike(key, other)) : keysRelation([key], keys) === "same";
    if (sure && matches(game.tried)) return decided({ kind: "tried" });
    for (let i = 0; i < game.tiles.length; i++) {
      if (!matches(game.tiles[i]!.keys)) continue;
      return decided(game.revealed[i] === null ? { kind: "hit", tile: i, by: "code" } : { kind: "repeat", tile: i, by: "code" });
    }
    if (!sure && matches(game.tried)) return decided({ kind: "tried" });
    for (const bucket of off) {
      if (matches(bucket.keys)) return decided({ kind: "miss", by: "code", offBoard: { label: bucket.label, count: bucket.count } });
    }
  }
  const alike: number[] = [];
  const hidden: number[] = [];
  game.tiles.forEach((tile, i) => {
    if (keysRelation([key], tile.keys) === "near") alike.push(i);
    else if (game.revealed[i] === null) hidden.push(i);
  });
  // Hidden look-alikes first, then turned-over look-alikes, then the other hidden tiles by rank.
  alike.sort((a, b) => Number(game.revealed[a] !== null) - Number(game.revealed[b] !== null) || a - b);
  const candidates = [...alike.map((tile) => ({ tile, alike: true })), ...hidden.map((tile) => ({ tile, alike: false }))].slice(
    0,
    JUDGE_TILES_MAX,
  );
  if (candidates.length === 0) return decided({ kind: "miss", by: "code" });
  return { kind: "ask", candidates };
}

/** One turn in plain words. `tone` colours it: a hit, a miss, or a note that changed nothing. */
export function describeTurn(
  turn: Turn,
  tiles: readonly Tile[],
  names: readonly [string, string],
): { tone: "hit" | "miss" | "note"; text: string } {
  const { outcome } = turn;
  const said = `"${turn.guess}"`;
  const strike = turn.stage === "steal" ? "The steal missed." : `Strike ${turn.strikes} of ${MAX_STRIKES}.`;
  switch (outcome.kind) {
    case "hit": {
      const tile = tiles[outcome.tile]!;
      const how =
        outcome.by === "code"
          ? `${said} is on the board`
          : `The judge counted ${said} as "${tile.label}"`;
      return { tone: "hit", text: `${how}: answer ${tile.rank}, ${tile.points} ${tile.points === 1 ? "robot" : "robots"}.` };
    }
    case "repeat":
      return { tone: "note", text: `${said} is "${tiles[outcome.tile]?.label ?? "an answer"}", which is already turned over. No strike: guess again.` };
    case "tried":
      return { tone: "note", text: `${said} was tried before in this round. No strike: guess again.` };
    case "timeout":
      return { tone: "miss", text: `${names[turn.team]} ran out of time. ${strike}` };
    case "miss":
      if (outcome.offBoard) {
        const { count, label } = outcome.offBoard;
        return {
          tone: "miss",
          text: `${count} ${count === 1 ? "robot" : "robots"} said "${label}", but it did not make the board. ${strike}`,
        };
      }
      return { tone: "miss", text: `No hidden answer matches ${said}. ${strike}` };
  }
}

/** How the round ended, in plain words. */
export function describeBank(banked: Banked, names: readonly [string, string]): string {
  const team = names[banked.team];
  const points = `${banked.points} ${banked.points === 1 ? "point" : "points"}`;
  switch (banked.how) {
    case "cleared":
      return `${team} found every answer and banks ${points}.`;
    case "steal":
      return `${team} steals the pot: ${points}.`;
    case "defended":
      return `The steal missed. ${team} keeps the pot: ${points}.`;
    case "ended":
      return `The round was ended early. ${team} banks the pot: ${points}.`;
  }
}

/** The next bundled question not played yet, after `currentId` in list order; null when none is left. */
export function nextQuestion(questions: readonly Question[], played: readonly string[], currentId: string): Question | null {
  const at = questions.findIndex((question) => question.id === currentId);
  for (let step = 1; step <= questions.length; step++) {
    const candidate = questions[(Math.max(at, -1) + step) % questions.length]!;
    if (candidate.id !== currentId && !played.includes(candidate.id)) return candidate;
  }
  return null;
}

// ---------- The two jobs ----------

/**
 * One robot's job: answer the question as one persona, in one to three words. `problem` is why the
 * first reply was thrown out, for the second and last attempt.
 */
export function answerRequest(
  question: string,
  persona: Persona,
  robot: number,
  seed: number,
  attempt: 1 | 2,
  problem?: Refusal,
): TaskRequest {
  const lines = [`Question: ${question}`];
  if (attempt === 2 && problem) lines.push(`Your last reply could not be counted: ${REFUSAL_TEXT[problem]}`);
  lines.push("Your answer, in one to three words:");
  const input: AnswerInput = { question, persona: persona.id, robot, seed: robotSeed(seed, robot, attempt), attempt };
  return {
    task: "answer",
    system: `You are ${persona.label}, answering a quick survey. Reply with your answer only: one to three words, no sentence. Example: asked to ${EXAMPLE.ask}, you would reply: ${EXAMPLE.answer}`,
    prompt: lines.join("\n"),
    input,
    maxOutputTokens: ANSWER_TOKENS,
    // High on purpose: the board is the spread of one model's answers. They are not independent opinions.
    temperature: 1,
  };
}

export const YES_NO = ["yes", "no"] as const;

const NAY = new Set(["no", "not", "nope", "nor", "never"]);

/**
 * A clear yes: the reply has the word "yes", none of "no", "not", "nope", "nor" or "never", and
 * no "n't". "Yes." and "Yes, the same thing" are clear; "Not a yes", "yes and no" and "Yes, no
 * doubt" are not, and code then falls back to no. It reads words, not meaning, and it errs
 * towards no: nothing is merged and no tile turns over on a reply that says both.
 */
export function isClearYes(reply: string): boolean {
  const words = wordsOf(reply);
  return words.includes("yes") && !words.some((word) => NAY.has(word)) && !/n['’]t\b/i.test(reply);
}

/** How many merge calls are left to spend, out of `MERGE_CALLS_MAX`. At zero no more pairs are asked about. */
export function mergeRoom(spent: number): number {
  return Math.max(0, MERGE_CALLS_MAX - Math.max(0, Math.ceil(spent)));
}

/** The judge's job: do two answers name the same thing. "no" is the safe fallback: nothing is merged. */
export function sameRequest(question: string, a: string, b: string) {
  const input: SameInput = { question, a, b };
  return {
    task: "same",
    system:
      'You judge a guessing game. Two answers are the same when they name the same thing. Reply with one word: yes or no. Examples: "sofa" and "couch": yes. "pen" and "pencil": no.',
    prompt: `Question: ${question}\nAnswer A: ${a}\nAnswer B: ${b}\nDo A and B name the same thing? Reply yes or no.`,
    input,
    choices: YES_NO,
    fallback: "no" as const,
    maxOutputTokens: 8,
  };
}
