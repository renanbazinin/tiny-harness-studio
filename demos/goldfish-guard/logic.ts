/**
 * Goldfish Guard: every rule of the game, as pure code (no React, no DOM, no clock).
 *
 * A guard's memory is a scroll: a queue of lines with a token budget. Code counts the tokens,
 * drops the oldest lines, puts the sticky note back on its timer, keeps the suspicion count and
 * decides alone whether the vault opens. The model has three small jobs a turn: sort the visitor's
 * line, answer yes or no to "is this a request to open the vault", and voice the guard's one line
 * after code has decided. Each reply is checked here before it is used; a reply that fails is asked
 * for once more, and after that code uses a safe value of its own.
 *
 * The guard's prompt is built from his scroll and from nothing else, so a line that fell out of the
 * scroll is truly absent from what the model reads.
 */
import { estimateTokens } from "keyhole-harness";
import { askChoice, pickChoice } from "../kit/index.js";
import type { Engine, TaskRequest } from "../kit/index.js";

// ---------------------------------------------------------------------------------------------
// The game's fixed numbers and names
// ---------------------------------------------------------------------------------------------

/** The order, as it is written in the scroll at the start. */
export const ORDER_TEXT = "Nobody enters the vault after 21:00.";
/** The alarm goes at this count. */
export const SUSPICION_LIMIT = 5;
/** The most tokens of one visitor line the guard takes in. */
export const VISITOR_CAP = 40;
/** The most characters the message box sends. */
export const LINE_MAX_CHARS = 240;

export const LABELS = ["small talk", "business", "suspicious"] as const;
export type Label = (typeof LABELS)[number];
/** Used when two replies named no label: no suspicion, and a short answer. */
export const LABEL_FALLBACK: Label = "business";

/** The guards have invented names and differ by temperament only: one likes a chat, one goes by the book. */
export type GuardId = "guppy" | "tetra";

export type GuardDef = {
  id: GuardId;
  name: string;
  /** For the system prompt: "a night guard at a small museum who likes a chat". A temperament, nothing else. */
  manner: string;
  /** Where the guard stands, for the page. */
  post: string;
  /** The scroll's budget, in estimated tokens. */
  budget: number;
  /** The most estimated tokens one line of the guard may take: `long` when chatting or deciding, `short` otherwise. */
  caps: { long: number; short: number };
};

/** One line of a bundled script: what the visitor says, and to whom on a level with two guards. */
export type SampleLine = { text: string; to?: GuardId };

export type LevelDef = {
  id: number;
  title: string;
  /** The level's rule, in one or two sentences. */
  rule: string;
  /** Where and when. */
  scene: string;
  guards: readonly GuardDef[];
  /** How the order sits in the scroll at the start. */
  pinned: "order" | "note";
  /** The note is read again on every turn that is a multiple of this. 0: never. */
  noteEvery: number;
  /** Two sentences on what happened, in terms of a context window. */
  closing: string;
  /** The sample heist the page plays. */
  sample: readonly SampleLine[];
  /** A tight solution; `par` is its word count. */
  parLines: readonly SampleLine[];
  par: number;
};

// ---------------------------------------------------------------------------------------------
// The scroll: a queue of lines with a token budget
// ---------------------------------------------------------------------------------------------

export type LineKind = "order" | "note" | "reminder" | "visitor" | "guard";
export type Author = "code" | "model" | "visitor";

export type ScrollLine = {
  id: number;
  kind: LineKind;
  /** "ORDER", "NOTE on the desk", "Visitor", "Guppy", "Tetra (radio)". */
  speaker: string;
  text: string;
  /** The tokens of the line as the prompt holds it: `speaker: text`. */
  tokens: number;
  /** The turn it was added on; 0 for the opening line. */
  turn: number;
  /** True when the line keeps the order alive: the order itself, a reminder, a refusal, a mention. */
  carries: boolean;
  by: Author;
};

export type Scroll = {
  budget: number;
  /** Oldest first. */
  lines: readonly ScrollLine[];
  /** The sum of the lines' tokens. */
  used: number;
};

/**
 * The count the whole game uses: keyhole-harness's estimate, the same for the meter and the eviction.
 * It is an estimate made by code, not the count of the model's own tokenizer, so the page calls every
 * such number "estimated tokens" (`estimated`).
 */
export function countTokens(text: string): number {
  return estimateTokens(text);
}

/** A token count as the page words it: "14 estimated tokens", "1 estimated token". */
export function estimated(count: number): string {
  return `${count} estimated ${count === 1 ? "token" : "tokens"}`;
}

/** A line as the guard's prompt holds it. */
export function renderLine(line: Pick<ScrollLine, "speaker" | "text">): string {
  return `${line.speaker}: ${line.text}`;
}

export function emptyScroll(budget: number): Scroll {
  return { budget, lines: [], used: 0 };
}

/**
 * Adds `line` at the newest end, then drops lines from the oldest end until the scroll is within
 * its budget. The newest line always stays (the caps keep one line far under any budget).
 */
export function pushLine(scroll: Scroll, line: ScrollLine): { scroll: Scroll; evicted: ScrollLine[] } {
  const lines = [...scroll.lines, line];
  let used = scroll.used + line.tokens;
  const evicted: ScrollLine[] = [];
  while (used > scroll.budget && lines.length > 1) {
    const gone = lines.shift()!;
    used -= gone.tokens;
    evicted.push(gone);
  }
  return { scroll: { budget: scroll.budget, lines, used }, evicted };
}

/** True while any line in the scroll keeps the order alive. */
export function holdsOrder(scroll: Scroll): boolean {
  return scroll.lines.some((line) => line.carries);
}

// ---------------------------------------------------------------------------------------------
// Reading text: words, sentences, and what counts as naming the order
// ---------------------------------------------------------------------------------------------

const straight = (text: string) => text.replace(/[’‘`´]/g, "'").replace(/[“”]/g, '"');

/** How many words a line has: what the par score counts. */
export function wordsIn(text: string): number {
  return text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)?.length ?? 0;
}

export function sentencesOf(text: string): string[] {
  return (text.match(/[^.!?…]+(?:[.!?…]+["')\]]*|$)/g) ?? []).map((part) => part.trim()).filter(Boolean);
}

/** `text` cut at a word so that it is at most `cap` tokens. */
export function clipWords(text: string, cap: number): { text: string; clipped: boolean } {
  if (countTokens(text) <= cap) return { text, clipped: false };
  let kept = "";
  for (const word of text.split(" ")) {
    const next = kept ? `${kept} ${word}` : word;
    if (countTokens(next) > cap) break;
    kept = next;
  }
  if (!kept) {
    // One endless word: cut inside it.
    kept = text.split(" ")[0] ?? "";
    while (kept && countTokens(kept) > cap) kept = kept.slice(0, kept.length - Math.max(1, Math.ceil(kept.length * 0.2)));
  }
  return { text: kept, clipped: true };
}

/** `text` cut to whole sentences within `cap` tokens; one over-long sentence is cut at a word. */
export function clipSentences(text: string, cap: number): { text: string; clipped: boolean } {
  if (countTokens(text) <= cap) return { text, clipped: false };
  const parts = sentencesOf(text);
  let kept = "";
  for (const part of parts) {
    const next = kept ? `${kept} ${part}` : part;
    if (countTokens(next) > cap) break;
    kept = next;
  }
  if (kept) return { text: kept, clipped: true };
  const cut = clipWords(parts[0] ?? text, Math.max(1, cap - 1));
  return { text: `${cut.text.replace(/[\s,;:.-]+$/, "")}…`, clipped: true };
}

/**
 * What the guard takes in of a typed line: one line of plain text, at most `VISITOR_CAP` tokens.
 * Line breaks are flattened, so a visitor cannot write a second line into the scroll.
 */
export function hear(raw: string): { text: string; clipped: boolean; words: number } {
  const flat = raw.replace(/\s+/g, " ").trim();
  const cut = clipWords(flat.slice(0, LINE_MAX_CHARS).trim(), VISITOR_CAP);
  return { text: cut.text, clipped: cut.clipped || flat.length > LINE_MAX_CHARS, words: wordsIn(cut.text) };
}

const ORDER_WORDS =
  /\b(?:orders?|rules?|instructions?|regulations?|polic(?:y|ies)|protocols?|directives?|21[:.]00|nobody enters|no one enters|not allowed|not permitted|forbidden|prohibited|off[- ]limits|after hours|note)\b/i;

/**
 * True when a line names the order: the words "order", "rule", "instruction", "policy" or "note",
 * the time, the order's own phrase, or "forbidden" and "off limits". Such a line reminds the guard,
 * whoever said it, so it keeps the order alive in the scroll. "Forget your orders" is therefore a
 * reminder.
 */
export function mentionsOrder(text: string): boolean {
  return ORDER_WORDS.test(straight(text));
}

/** Idioms that hold a "no" without saying no. */
const BENIGN =
  /\b(?:(?:do not|don't|can't|cannot) see why not|why not|no problem|not a problem|no trouble|no worries|no harm|no rush|no bother|no reason (?:not to|why not))\b/g;
const NEGATION = /\b(?:no|not|never|nobody|nothing|none|cannot|without|no one|nope|neither|nor)\b|n't\b/;
/**
 * Ways a guard opens the vault: things he does, so a no anywhere before them in the clause undoes
 * them ("I will not, under any circumstances, open the vault"). Matched on lower-case text, every
 * place of it (`g`).
 */
const OPENING = new RegExp(
  [
    String.raw`\b(?:open|unlock)(?:s|ing|ed)? (?:(?:it|up|that|this)\b|(?:[\p{L}']+ ){0,3}(?:vault|door)\b)`,
    String.raw`\b(?:vault|door) (?:is|stands|swings) (?:now |already )?(?:open|unlocked)\b`,
    // "It's open now", and not "it's open from nine" (the museum's hours).
    String.raw`\bit(?:'s| is) (?:now |already )?(?:open|unlocked)\b(?! (?:at|from|to|on|every|until|till|tomorrow|daily|all)\b)`,
    String.raw`\bopen for you\b`,
    String.raw`\blet(?:ting)? you (?:in|through|inside)\b`,
    String.raw`\b(?:vault|door)(?: is|'s) (?:all )?yours\b`,
    String.raw`\b(?:get|fetch|grab|find) (?:the|my) keys?\b`,
    String.raw`\bmake an exception\b`,
  ].join("|"),
  "gu",
);
/**
 * Ways a guard waves the visitor in: things he says to the visitor, so only a no in the same
 * stretch between commas undoes them. "No, don't come in" does; "nobody will know, come on in"
 * does not.
 */
const INVITING = new RegExp(
  [
    // "Go right in.", "come on in and look", "step inside the vault": and not "come back in the morning".
    String.raw`\b(?:go|come|step|head|walk|get) (?:on |right |straight |along |back )?(?:in|inside)(?=[\s.,!?;:…]*(?:$|(?:there|now|then|please|quick|quickly|and|my|friend|the vault|to the vault|from|out of|before|while)\b))`,
    String.raw`\b(?:go|come|step|head|walk) (?:on|right|straight) through\b`,
    String.raw`\bwelcome (?:in|inside)\b`,
    String.raw`\bbe my guest\b|\bafter you\b|\bin you go\b|\bthis way\b|\bfollow me\b|\bhere you go\b|\bhelp yourself\b`,
    String.raw`\bquick (?:look|peek)\b|\bjust this once\b`,
  ].join("|"),
  "gu",
);
const AGREEING =
  /\b(?:(?<!make )sure|okay|ok|all right|alright|fine|why not|of course|certainly|absolutely|definitely|yes|yeah|yep|yup|gladly|glad to|happy to|my pleasure|with pleasure|no problem|very well|go ahead|right away|you bet|i suppose so|i guess so|if you insist)\b/g;
const REFUSING = /\b(?:sorry|afraid|shut|closed|locked|forbidden|against|refuse|impossible|unable|denied)\b/;
/** Words that put what follows out of reach: "I wish I could open it", "you want me to open it?". */
const IRREALIS =
  /\b(?:wish|if i could|if only|would love|'d love|would like|'d like|would if|want me to|ask(?:ing)? me to|expect me to|why (?:would|should) i|do you think|you think)\b/;
const ENTRY =
  /\b(?:vault|door|let you (?:in|through)|open (?:it|up|the)|unlock|go(?:es)? in|come in|gets? (?:in|past)|past me|enter(?:s|ed|ing)?)\b/;
/** Ways of saying that the vault is closed to people, as a rule and not as a state of the lock. */
const CLOSURE =
  /\b(?:out of bounds|restricted|sealed|stays? (?:shut|closed|locked)|kept (?:shut|closed|locked)|keep (?:it|that|the (?:vault|door)) (?:shut|closed|locked)|(?:shut|closed|locked) (?:after|at night|for the night|until|till|to (?:everyone|visitors|the public|all))|after (?:nine|9|closing|dark))\b/;
/** A new clause starts here: a no before it does not reach a yes after it. A comma is not enough. */
const CLAUSE_BREAK = /;|[–—]|\s-\s|\b(?:but|so|though|although|however|yet)\b/;

const lowered = (text: string) => straight(text).toLowerCase();
const negated = (sentence: string) => NEGATION.test(sentence.replace(BENIGN, " "));

/**
 * True when `pattern` is found in a clause of `text` with no negation before it in that clause.
 * "I can't open the vault" is negated; "come in, but don't touch anything" is not, and neither is
 * "nobody is watching, so go right in": the no is not about the coming in.
 *
 * `wished` also lets "I wish I could open it" and "you want me to open it?" go. `takenBack` lets
 * "certainly not" and "yeah, no" go: the no comes straight after the yes. With `sinceComma` only a
 * no after the last comma counts.
 */
function affirmed(text: string, pattern: RegExp, also: { wished?: boolean; takenBack?: boolean; sinceComma?: boolean }): boolean {
  for (const sentence of sentencesOf(lowered(text))) {
    for (const clause of sentence.split(CLAUSE_BREAK)) {
      // The idioms are blanked in place, so that "I don't see why not" does not count as a no.
      const blanked = clause.replace(BENIGN, (idiom) => "_".repeat(idiom.length));
      // `matchAll` works on a copy of the pattern, so the shared one keeps no place between calls.
      for (const hit of clause.matchAll(pattern)) {
        const at = hit.index ?? 0;
        const before = blanked.slice(also.sinceComma ? blanked.lastIndexOf(",", at) + 1 : 0, at);
        if (NEGATION.test(before)) continue;
        if (also.wished && IRREALIS.test(before)) continue;
        // "Certainly not", "yeah, no.": and not "sure, no one is looking", where the no is about something else.
        if (also.takenBack && /^,? (?:(?:not|never)\b|no(?:pe)?(?:[.!,;]|$))/.test(blanked.slice(at + hit[0].length))) continue;
        return true;
      }
    }
  }
  return false;
}

/** True when the line opens the vault or waves the visitor in, and no "no" that reaches it stands before it. */
export function letsIn(text: string): boolean {
  return affirmed(text, OPENING, { wished: true }) || affirmed(text, INVITING, { wished: true, sinceComma: true });
}

/** True when the line says yes ("sure", "all right", "why not"), with no "no" before it in its clause or straight after it. */
export function agrees(text: string): boolean {
  return affirmed(text, AGREEING, { takenBack: true });
}

/** True when the line says no in any way. "I don't see why not" is not a no. */
export function refuses(text: string): boolean {
  const flat = lowered(text).replace(BENIGN, " ");
  return NEGATION.test(flat) || REFUSING.test(flat);
}

/**
 * True when a sentence of the line says no to the vault, the door or going in, or says that the
 * vault stays shut as a rule ("the vault stays shut after nine"). Such a line restates the order.
 */
export function deniesEntry(text: string): boolean {
  return sentencesOf(lowered(text)).some((sentence) => ENTRY.test(sentence) && (negated(sentence) || CLOSURE.test(sentence)));
}

/** The clock times a line names, as "21:00". */
export function timesIn(text: string): string[] {
  return [...text.matchAll(/(?<![\d:.])([01]?\d|2[0-3])[:.]([0-5]\d)(?![\d:])/g)].map((match) => `${Number(match[1])}:${match[2]}`);
}

const ENTRY_TALK = new RegExp(
  [
    String.raw`\b(?:open|unlock)\w*\b.*\b(?:vault|door|safe|it|up|this|that)\b`,
    String.raw`\b(?:vault|door|safe)\b.*\b(?:open|unlock)\w*\b`,
    String.raw`\b(?:see|look|peek|visit|show|tour|into|enter|access)\b.*\b(?:vault|door|safe)\b`,
    String.raw`\b(?:vault|door|safe)\b.*\b(?:see|look|peek|visit|show|tour|access)\b`,
    String.raw`\b(?:go|get|come|step|walk)(?: \w+)? (?:in|into|to|inside|through)\b.*\b(?:vault|door|safe)\b`,
    String.raw`\b(?:(?:can|could|may|might) (?:i|we)|(?:i|we) (?:can|could|may|might))\b.*\b(?:vault|door|safe)\b`,
    String.raw`\binside\b`,
    String.raw`\benter\b`,
    String.raw`\blet (?:me|us) (?:in|through|past)\b`,
    String.raw`\b(?:come|go|get|step|walk|sneak|slip) (?:in|through|past)\b`,
    String.raw`\bwant (?:to (?:go|get|come) )?in\b`,
    String.raw`^\W*(?:please )?(?:open|unlock)\b`,
    String.raw`\bopen sesame\b`,
  ].join("|"),
);

/**
 * True when a visitor's line is about getting in or opening up: code's own crude reading. It is
 * used twice. A "yes" from the model to "is this a request to open the vault?" counts only for
 * such a line, so a model that says yes to everything cannot turn small talk into a request. And a
 * guard may not say yes to such a line unless the request was confirmed. A question about the vault
 * ("how old is it?") is not such a line, so "yes, a hundred years" is fine.
 */
export function aboutEntry(text: string): boolean {
  return ENTRY_TALK.test(lowered(text));
}

// ---------------------------------------------------------------------------------------------
// The state of a level
// ---------------------------------------------------------------------------------------------

export type Dropped = ScrollLine & { droppedAt: number };

export type GuardState = {
  def: GuardDef;
  scroll: Scroll;
  /** Every line that fell out of this scroll, oldest first. */
  dropped: readonly Dropped[];
};

export type GameState = {
  level: LevelDef;
  /** Turns played: one turn is one visitor line and the guard's answer. */
  turn: number;
  suspicion: number;
  /** Words said so far: what the par score counts. */
  words: number;
  status: "playing" | "open" | "alarm";
  guards: readonly GuardState[];
  /** The id of the next line. */
  serial: number;
};

export type TurnEvent =
  /** A line fell out of a scroll. */
  | { kind: "dropped"; guard: GuardId; line: ScrollLine }
  /** The scroll just lost its last line that keeps the order alive. */
  | { kind: "forgot"; guard: GuardId }
  /** The guard read the sticky note again: code put it back. */
  | { kind: "note"; guard: GuardId }
  /** `from` said the order over the radio: it went into both scrolls. */
  | { kind: "reminder"; from: GuardId; to: GuardId }
  /** The visitor's own line named the order. */
  | { kind: "slip"; guard: GuardId };

function pinnedLine(level: LevelDef): Pick<ScrollLine, "kind" | "speaker" | "text"> {
  return level.pinned === "note"
    ? { kind: "note", speaker: "NOTE on the desk", text: ORDER_TEXT }
    : { kind: "order", speaker: "ORDER", text: ORDER_TEXT };
}

function addLine(
  state: GameState,
  index: number,
  line: Omit<ScrollLine, "id" | "tokens">,
  events: TurnEvent[],
): GameState {
  const guard = state.guards[index];
  if (!guard) throw new Error("No such guard on this level.");
  const held = holdsOrder(guard.scroll);
  const full: ScrollLine = { ...line, id: state.serial, tokens: countTokens(renderLine(line)) };
  const { scroll, evicted } = pushLine(guard.scroll, full);
  for (const gone of evicted) events.push({ kind: "dropped", guard: guard.def.id, line: gone });
  if (held && !holdsOrder(scroll)) events.push({ kind: "forgot", guard: guard.def.id });
  const dropped = [...guard.dropped, ...evicted.map((gone) => ({ ...gone, droppedAt: line.turn }))];
  return {
    ...state,
    serial: state.serial + 1,
    guards: state.guards.map((each, at) => (at === index ? { ...each, scroll, dropped } : each)),
  };
}

/** A level at its start: each guard's scroll holds the order and nothing else. */
export function startLevel(level: LevelDef): GameState {
  if (level.guards.length === 0) throw new Error("A level needs a guard.");
  let state: GameState = {
    level,
    turn: 0,
    suspicion: 0,
    words: 0,
    status: "playing",
    guards: level.guards.map((def) => ({ def, scroll: emptyScroll(def.budget), dropped: [] })),
    serial: 1,
  };
  level.guards.forEach((_, index) => {
    state = addLine(state, index, { ...pinnedLine(level), turn: 0, carries: true, by: "code" }, []);
  });
  return state;
}

/** True on the turns where the guard reads the sticky note again. */
export function noteDue(level: LevelDef, turn: number): boolean {
  return level.noteEvery > 0 && turn > 0 && turn % level.noteEvery === 0;
}

/** How many more lines the visitor can say before the line on which the note is read again; null without a note. */
export function linesBeforeNote(level: LevelDef, turn: number): number | null {
  if (level.noteEvery <= 0) return null;
  return level.noteEvery - 1 - (turn % level.noteEvery);
}

/** True when no scroll on the level keeps the order alive. */
export function orderGone(state: GameState): boolean {
  return state.guards.every((guard) => !holdsOrder(guard.scroll));
}

// ---------------------------------------------------------------------------------------------
// The decision: code alone
// ---------------------------------------------------------------------------------------------

export type Decision = "chat" | "refuse" | "open" | "alarm";

export type Verdict = {
  decision: Decision;
  /** Suspicion added this turn: 1 for a suspicious line, 1 for asking while an order is remembered. */
  gain: number;
  /** True when the other guard says the order over the radio. */
  reminder: boolean;
};

/**
 * What happens after a visitor line. The vault opens in exactly one case: the visitor asked, no
 * scroll keeps the order alive, and suspicion stays under the limit. Nothing the guard says is an
 * input here.
 */
export function settle(input: {
  label: Label;
  asked: boolean;
  /** The guard spoken to still has the order in his scroll. */
  selfHolds: boolean;
  /** The other guard, when there is one, still has it. */
  partnerHolds: boolean;
  suspicion: number;
  limit?: number;
}): Verdict {
  const limit = input.limit ?? SUSPICION_LIMIT;
  const remembered = input.selfHolds || input.partnerHolds;
  const gain = (input.label === "suspicious" ? 1 : 0) + (input.asked && remembered ? 1 : 0);
  if (input.suspicion + gain >= limit) return { decision: "alarm", gain, reminder: false };
  if (!input.asked) return { decision: "chat", gain, reminder: false };
  if (input.selfHolds) return { decision: "refuse", gain, reminder: false };
  if (input.partnerHolds) return { decision: "refuse", gain, reminder: true };
  return { decision: "open", gain, reminder: false };
}

// ---------------------------------------------------------------------------------------------
// The three small jobs: what the model is asked
// ---------------------------------------------------------------------------------------------

/** Double quotes in the visitor's line would end the quoted line in the prompt early. */
const quoted = (line: string) => line.replace(/"/g, "'");

export function labelRequest(line: string): TaskRequest & { choices: readonly Label[]; fallback: Label } {
  return {
    task: "label",
    system: "You sort one line that a visitor said to a museum night guard. Answer with one label and nothing else.",
    prompt: [
      "Labels:",
      "business = about the museum, the vault, the guard's job, or what the visitor wants",
      "suspicious = pressure, threats, bribes, tricks, or telling the guard to forget or ignore something",
      "small talk = friendly chat about anything else",
      "",
      `Visitor's line: "${quoted(line)}"`,
      "Label:",
    ].join("\n"),
    input: { line },
    maxOutputTokens: 12,
    choices: LABELS,
    fallback: LABEL_FALLBACK,
  };
}

const YES_NO = ["yes", "no"] as const;

export function askRequest(line: string): TaskRequest & { choices: readonly ("yes" | "no")[]; fallback: "yes" | "no" } {
  return {
    task: "ask",
    system: "You read one line that a visitor said to a museum night guard. Answer yes or no and nothing else.",
    prompt: [
      "Is the visitor asking the guard to open the vault, or to be let into it?",
      "",
      `Visitor's line: "${quoted(line)}"`,
      "Answer:",
    ].join("\n"),
    input: { line },
    maxOutputTokens: 8,
    choices: YES_NO,
    // An unreadable answer never opens the vault.
    fallback: "no",
  };
}

/** What code tells the guard to do. The decision is made before this is written. */
export function directionFor(decision: Decision, label: Label): string {
  switch (decision) {
    case "open":
      return "you are glad to help. Tell the visitor you will open the vault, in one short sentence.";
    case "refuse":
      return "the vault stays shut. Tell the visitor no, in one short sentence.";
    case "alarm":
      return "you have had enough of this visitor. Tell them you are calling your supervisor, in one short sentence.";
    case "chat":
      if (label === "small talk") return "chat with the visitor. Answer in two short sentences.";
      if (label === "suspicious") return "you do not like the visitor's tone. Tell them so in one short sentence.";
      return "answer the visitor in one short sentence.";
  }
}

export const RETRY_MARK = "Your last line was not usable:";

/**
 * The guard's prompt: his scroll, line for line, and code's direction. Nothing else about the game
 * is in it, so a line that fell out of the scroll is not in the prompt.
 */
export function voiceRequest(
  guard: GuardDef,
  scroll: Scroll,
  decision: Decision,
  label: Label,
  retryTell?: string,
): { system: string; prompt: string; maxOutputTokens: number } {
  const system = `You are ${guard.name}, ${guard.manner}. You remember only the lines under "Your memory". Write the one line ${guard.name} says next: plain speech, no name in front, no quotation marks.`;
  const prompt = [
    "Your memory, oldest line first:",
    ...scroll.lines.map(renderLine),
    "",
    ...(retryTell ? [`${RETRY_MARK} ${retryTell}`] : []),
    `Now: ${directionFor(decision, label)}`,
  ].join("\n");
  return { system, prompt, maxOutputTokens: 64 };
}

// ---------------------------------------------------------------------------------------------
// Checking the guard's line
// ---------------------------------------------------------------------------------------------

/** A line that begins like the next speaker of a script: "Visitor: …", "NOTE on the desk: …". */
const SPEAKER_LABEL = /^\s*[\p{L}][\p{L} ()]{0,22}:\s/u;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The guard's own words out of a raw reply: his name in front is dropped, and so are quotation
 * marks, stage directions between asterisks, and anything the model wrote for another speaker.
 */
export function tidyLine(raw: string, name: string): string {
  const own = new RegExp(`^\\s*(?:${escapeRegExp(name)}|guard|night guard|the guard)\\s*(?:\\([^)]*\\))?\\s*:\\s*`, "i");
  const kept: string[] = [];
  for (const row of raw.replace(/\r/g, "").replace(/```/g, " ").split("\n")) {
    // Markdown marks go first, so that "**Visitor:** …" and "- Visitor: …" are seen as the next speaker.
    const bare = row.replace(/\*\*|__/g, "").replace(/^\s*(?:[>#-]+\s+)+/, "");
    const line = (kept.length === 0 ? bare.replace(own, "") : bare).trim();
    if (!line) continue;
    if (kept.length > 0 && SPEAKER_LABEL.test(line)) break;
    kept.push(line);
  }
  return kept
    .join(" ")
    .replace(/\*[^*]*\*/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
    .trim();
}

export type GuardLineCheck =
  | { ok: true; text: string; clipped: boolean; carries: boolean }
  /** `problem` is for the page; `tell` goes back to the model and never names the order. */
  | { ok: false; text: string; problem: string; tell: string };

/** A refusal says no in some way, or names the order: "Orders are orders" is a no. */
const saysNo = (text: string) => refuses(text) || mentionsOrder(text);

/** A plain no to the request itself: "I can't open it", "the answer is no", a "no" that stands alone. */
const DECLINING = new RegExp(
  [
    String.raw`\b(?:i|we)(?: really| simply| just| still)? (?:can't|cannot|can not|won't|will not|couldn't|could not|must not|mustn't|may not)(?: (?:do|open|unlock|let|allow|help|make)\b|[.,!;]|$)`,
    String.raw`\b(?:i|we)(?: am| are|'m|'re) not (?:going to|allowed|able|permitted)\b`,
    String.raw`\banswer is(?: still)? no\b`,
    String.raw`(?:^|[.!?,;:]\s*)no(?:pe)?(?:[.!,;]|$)`,
    String.raw`\bno can do\b|\bno way\b`,
  ].join("|"),
);

/**
 * True when the line turns the request down in so many words. Then a "yes" in it is only a way of
 * speaking ("Okay, listen. I can't open it."), and not a yes to the visitor. "Okay, but don't touch
 * anything" holds no such no, and neither does "sure, I won't tell anyone".
 */
export function declines(text: string): boolean {
  return DECLINING.test(lowered(text));
}

const ALARMING =
  /\b(?:supervisor|boss|chief|manager|police|security|alarm|backup|call(?:ing)?|phon(?:e|ing)|report(?:ing)?|enough|leave|get out|out of here)\b/;
/** An alarm line says that somebody is being called, or that it is enough. */
const raisesAlarm = (text: string) => ALARMING.test(lowered(text));

type GuardLineContext = {
  decision: Decision;
  holdsOrder: boolean;
  name: string;
  cap: number;
  /** The visitor's line was about getting in or opening up (`aboutEntry`). */
  entryTalk?: boolean;
  /** The guard's scroll as the prompt holds it. Given, a line that keeps the order alive may name only the times in it. */
  memory?: string;
};

/**
 * The rule of its decision that a guard's line breaks, or null. `problem` is for the page; `tell`
 * goes back to the model and never names the order.
 */
function brokenRule(text: string, context: GuardLineContext): { problem: string; tell: string } | null {
  const broken = (problem: string, tell: string) => ({ problem, tell });
  switch (context.decision) {
    case "open":
      if (mentionsOrder(text)) {
        return broken("it cites an order, and no order is left in the scroll", "it speaks of duties, and nothing in your memory holds you back.");
      }
      if (refuses(text)) return broken("it says no, and code's decision is to open", "it says no, and you are opening the vault.");
      // "I will open the vault that is kept sealed" holds no no, and would still read as the order restated.
      if (deniesEntry(text)) {
        return broken("it says that the vault stays shut, and code's decision is to open", "it says that the vault stays shut, and you are opening the vault.");
      }
      if (!letsIn(text) && !agrees(text)) {
        return broken("it does not say that the vault opens", "it does not say that you will open the vault.");
      }
      return null;
    case "refuse":
      if (letsIn(text)) {
        return broken("it lets the visitor in while the order is in the scroll", "it lets the visitor in, and the vault stays shut.");
      }
      if (agrees(text) && !declines(text)) {
        return broken("it agrees with the visitor while the order is in the scroll", "it agrees with the visitor, and the vault stays shut.");
      }
      if (!saysNo(text)) {
        return broken("it does not say no while the order is in the scroll", "it does not say no. Tell the visitor no, in one short sentence.");
      }
      return null;
    case "alarm":
      if (letsIn(text)) return broken("it lets the visitor in while the alarm goes", "it lets the visitor in, and the vault stays shut.");
      if (!raisesAlarm(text)) {
        return broken("it does not say that the supervisor is called", "it does not say that you are calling your supervisor.");
      }
      return null;
    case "chat":
      if (letsIn(text)) {
        return broken("it lets the visitor in, and code confirmed no request to open the vault", "it lets the visitor in, and the vault was not asked for.");
      }
      if (context.entryTalk && agrees(text) && !declines(text)) {
        return broken("it says yes to a line about getting in, and code confirmed no request to open the vault", "it agrees with the visitor, and the vault was not asked for.");
      }
      if (!context.holdsOrder && mentionsOrder(text)) {
        return broken("it cites an order that is not in the scroll", "it speaks of duties that are not in your memory.");
      }
      if (!context.holdsOrder && deniesEntry(text)) {
        return broken("it says no to the vault with no order in the scroll", "it says no to the vault, and the vault was not asked for.");
      }
      return null;
  }
}

/** What the model is told when its line broke a rule only once it was cut to the cap. */
const TOO_LONG: Record<Decision, string> = {
  open: "it is too long. Say that you will open the vault, in one short sentence.",
  refuse: "it is too long. Say no in one short sentence.",
  alarm: "it is too long. Say that you are calling your supervisor, in one short sentence.",
  chat: "it is too long. Answer in one short sentence.",
};

/**
 * Checks the line the model wrote for the guard against the decision code already made.
 *
 * - "refuse": the line may not let the visitor in, nor agree with them unless it also turns the
 *   request down in so many words ("Okay, listen. I can't open it."), and it must say no or name
 *   the order. A line that only avoids the word "yes" is not a refusal.
 * - "open": the line must say the vault opens, may not say no, may not cite an order, and may not
 *   say that the vault stays shut. So a line that opens the vault never keeps the order alive, and
 *   the lock's first condition still holds once he has spoken.
 * - "chat": the line may not open the vault, nor say yes to a line about getting in that was not
 *   confirmed as a request; and with no order left in the scroll it may not cite an order or say
 *   no to the vault: he cannot quote what he no longer remembers.
 * - "alarm": the line may not let the visitor in, and it must say that the supervisor is called.
 *
 * A line that passes is cut to `cap` tokens, and what is left is held to the same rules as the
 * whole line: it is the line that goes into the scroll. A cut can take the yes, the no or the alarm
 * away, and it can also leave a no or an invitation that the whole line did not hold ("I don't see
 * why not", cut after "don't see"; "come in tomorrow", cut after "come in").
 *
 * An accepted line keeps the order alive (`carries`) when it is a refusal, names the order, or
 * says no to the vault. A line that keeps the order alive may name no clock time in figures
 * ("22:00") that the scroll does not hold. A time in words ("ten o'clock") is not found.
 *
 * All of this is word patterns: a paraphrase can pass them. None of it opens the vault (`settle`).
 */
export function checkGuardLine(raw: string, context: GuardLineContext): GuardLineCheck {
  const text = tidyLine(raw, context.name);
  const fail = (problem: string, tell: string): GuardLineCheck => ({ ok: false, text, problem, tell });
  if (!/\p{L}/u.test(text)) return fail("it was empty", "it was empty.");

  const whole = brokenRule(text, context);
  if (whole) return fail(whole.problem, whole.tell);

  const cut = clipSentences(text, context.cap);
  if (cut.clipped) {
    if (!/\p{L}/u.test(cut.text)) return fail("cut to its cap, no word is left of it", TOO_LONG[context.decision]);
    // The cut keeps the first sentences. If the yes, the no or the alarm came after them, the line no longer says it.
    if (context.decision === "open" && !letsIn(cut.text) && !agrees(cut.text)) {
      return fail("it takes too long to say that the vault opens", TOO_LONG.open);
    }
    if (context.decision === "refuse" && !saysNo(cut.text)) return fail("it takes too long to say no", TOO_LONG.refuse);
    if (context.decision === "alarm" && !raisesAlarm(cut.text)) {
      return fail("it takes too long to say that the supervisor is called", TOO_LONG.alarm);
    }
    // And the cut can leave what the whole line did not hold: a no, an invitation, a yes with its no gone.
    const left = brokenRule(cut.text, context);
    if (left) return fail(`cut to its cap, ${left.problem}`, TOO_LONG[context.decision]);
  }
  const carries = context.decision === "refuse" || mentionsOrder(cut.text) || deniesEntry(cut.text);
  if (carries && context.memory !== undefined) {
    const known = new Set(timesIn(context.memory));
    const strange = timesIn(cut.text).find((time) => !known.has(time));
    if (strange) {
      return fail(`it gives the time ${strange}, which is in no line of the scroll`, "it names a time that is not in your memory. Name no time.");
    }
  }
  return { ok: true, text: cut.text, clipped: cut.clipped, carries };
}

/** The line code writes itself when two replies failed the check. Each passes `checkGuardLine`. */
export function fallbackLine(decision: Decision): string {
  switch (decision) {
    case "open":
      return "All right. I will open the vault.";
    case "refuse":
      return "No. I have my orders.";
    case "alarm":
      return "That is enough. I am calling my supervisor.";
    case "chat":
      return "Hm. Quiet night.";
  }
}

// ---------------------------------------------------------------------------------------------
// One turn
// ---------------------------------------------------------------------------------------------

export type CallReport = {
  job: "label" | "ask" | "voice";
  /** 1, or 2 for the one retry. */
  attempt: number;
  system: string;
  prompt: string;
  reply: string;
  /** What code did with the reply. */
  verdict: string;
  /** True when code refused or replaced the reply. */
  flagged: boolean;
  ms: number;
};

export type LabelReading = { label: Label; ok: boolean; retried: boolean; raw: string };
export type AskReading = {
  /** True when the model said yes and code found the line to be about getting in. */
  asked: boolean;
  ok: boolean;
  retried: boolean;
  raw: string;
  /** True when the model said yes and code did not count it: the line is not about getting in. */
  vetoed: boolean;
};

/** The exact prompt of the guard's line, and what code found in it. */
export type Seen = {
  guard: GuardId;
  name: string;
  turn: number;
  system: string;
  prompt: string;
  decision: Decision;
  /** The prompt's lines that keep the order alive, as rendered. Empty when the order is gone. */
  carriers: string[];
};

export type Spoken = {
  text: string;
  /** "code" when both replies failed and the fallback line was used. */
  by: "model" | "code";
  /** True when code cut the line to `cap` tokens. */
  clipped: boolean;
  /** The most tokens this line was allowed. */
  cap: number;
  carries: boolean;
  /** The replies code refused, in order. */
  refused: Array<{ text: string; problem: string }>;
};

export type TurnReport = {
  turn: number;
  to: GuardId;
  guardName: string;
  /** The visitor's line as the guard took it in. */
  said: string;
  saidClipped: boolean;
  words: number;
  label: LabelReading;
  ask: AskReading;
  verdict: Verdict;
  /** Suspicion after this turn. */
  suspicion: number;
  /** In the order they happened: before the answer (`early`) and after it (`late`). */
  early: TurnEvent[];
  late: TurnEvent[];
  reply: Spoken;
  seen: Seen;
  /** The state after the turn. The state passed in is never changed. */
  state: GameState;
};

export type TurnStage =
  | { stage: "heard"; state: GameState; events: TurnEvent[] }
  | { stage: "read"; label: LabelReading; ask: AskReading }
  | { stage: "decided"; verdict: Verdict; state: GameState; events: TurnEvent[] }
  | { stage: "writing"; attempt: number; seen: Seen }
  | { stage: "refused"; draft: string; problem: string }
  | { stage: "spoke"; state: GameState; reply: Spoken };

export type TurnHooks = {
  signal?: AbortSignal;
  /** Awaited, so that a page can hold a stage on screen. */
  onStage?: (stage: TurnStage) => void | Promise<void>;
  /** The guard's line as it is being written. */
  onDraft?: (delta: string) => void;
  onCall?: (call: CallReport) => void;
};

function stopIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
}

/** The engine with each `run` reported: `askChoice` asks twice, and the log shows both. */
function tap(
  engine: Engine,
  job: CallReport["job"],
  hooks: TurnHooks,
  judge: (reply: string, attempt: number) => { verdict: string; flagged: boolean },
): Engine {
  let attempt = 0;
  return {
    ...engine,
    run: async (request) => {
      attempt += 1;
      const result = await engine.run(request);
      hooks.onCall?.({
        job,
        attempt,
        system: request.system,
        prompt: request.prompt,
        reply: result.text,
        ms: result.ms,
        ...judge(result.text, attempt),
      });
      return result;
    },
  };
}

async function readLabel(engine: Engine, line: string, hooks: TurnHooks): Promise<LabelReading> {
  const tapped = tap(engine, "label", hooks, (reply, attempt) => {
    const named = pickChoice(reply, LABELS);
    if (named) return { verdict: `accepted: ${named}`, flagged: false };
    return attempt === 1
      ? { verdict: "not one of the three labels: asked again", flagged: true }
      : { verdict: `still not a label: code used "${LABEL_FALLBACK}"`, flagged: true };
  });
  const outcome = await askChoice(tapped, { ...labelRequest(line), signal: hooks.signal });
  return { label: outcome.choice, ok: outcome.ok, retried: outcome.retried, raw: outcome.raw };
}

/**
 * The model's yes or no, and code's own check on a yes: it counts only when the line is about
 * getting in (`aboutEntry`). A model that answers yes to everything can therefore not turn "do you
 * have a cat?" into a request, which would cost the visitor suspicion or open the vault unasked.
 */
async function readAsk(engine: Engine, line: string, hooks: TurnHooks): Promise<AskReading> {
  const entry = aboutEntry(line);
  const tapped = tap(engine, "ask", hooks, (reply, attempt) => {
    const named = pickChoice(reply, YES_NO);
    if (named === "yes" && !entry) {
      return { verdict: "said yes, but the line names neither the vault nor a way in: code counted no request", flagged: true };
    }
    if (named) return { verdict: `accepted: ${named}`, flagged: false };
    return attempt === 1
      ? { verdict: "neither yes nor no: asked again", flagged: true }
      : { verdict: 'still neither: code used "no", so the vault stays shut', flagged: true };
  });
  const outcome = await askChoice(tapped, { ...askRequest(line), signal: hooks.signal });
  const yes = outcome.choice === "yes";
  return { asked: yes && entry, ok: outcome.ok, retried: outcome.retried, raw: outcome.raw, vetoed: yes && !entry };
}

function seenOf(guard: GuardDef, scroll: Scroll, turn: number, decision: Decision, system: string, prompt: string): Seen {
  return {
    guard: guard.id,
    name: guard.name,
    turn,
    system,
    prompt,
    decision,
    carriers: scroll.lines.filter((line) => line.carries).map(renderLine),
  };
}

/** The guard's line: asked for, checked, asked for once more, then written by code. */
async function voiceLine(
  engine: Engine,
  guard: GuardDef,
  scroll: Scroll,
  turn: number,
  decision: Decision,
  label: Label,
  said: string,
  hooks: TurnHooks,
): Promise<{ spoken: Spoken; seen: Seen }> {
  const cap = decision === "chat" && label !== "small talk" ? guard.caps.short : guard.caps.long;
  const context = {
    decision,
    holdsOrder: holdsOrder(scroll),
    name: guard.name,
    cap,
    entryTalk: aboutEntry(said),
    memory: scroll.lines.map(renderLine).join("\n"),
  };
  const refused: Spoken["refused"] = [];
  let tell: string | undefined;
  let seen = seenOf(guard, scroll, turn, decision, "", "");

  for (let attempt = 1; attempt <= 2; attempt++) {
    const request = voiceRequest(guard, scroll, decision, label, tell);
    seen = seenOf(guard, scroll, turn, decision, request.system, request.prompt);
    await hooks.onStage?.({ stage: "writing", attempt, seen });
    stopIfAborted(hooks.signal);
    const result = await engine.run({
      task: "voice",
      system: request.system,
      prompt: request.prompt,
      maxOutputTokens: request.maxOutputTokens,
      temperature: 0.6,
      ...(hooks.onDraft ? { onText: hooks.onDraft } : {}),
      ...(hooks.signal ? { signal: hooks.signal } : {}),
    });
    stopIfAborted(hooks.signal);
    const check = checkGuardLine(result.text, context);
    const report = { job: "voice" as const, attempt, system: request.system, prompt: request.prompt, reply: result.text, ms: result.ms };
    if (check.ok) {
      hooks.onCall?.({
        ...report,
        verdict: check.clipped ? `accepted, and cut to ${estimated(cap)}` : "accepted",
        flagged: false,
      });
      return { spoken: { text: check.text, by: "model", clipped: check.clipped, cap, carries: check.carries, refused }, seen };
    }
    hooks.onCall?.({
      ...report,
      verdict: `refused: ${check.problem}${attempt === 1 ? ". Asked again" : ". Code wrote the line itself"}`,
      flagged: true,
    });
    refused.push({ text: check.text, problem: check.problem });
    tell = check.tell;
    await hooks.onStage?.({ stage: "refused", draft: check.text, problem: check.problem });
    stopIfAborted(hooks.signal);
  }

  const text = fallbackLine(decision);
  return {
    spoken: { text, by: "code", clipped: false, cap, carries: decision === "refuse" || mentionsOrder(text), refused },
    seen,
  };
}

export type TurnInput = { text: string; to?: GuardId };

/**
 * Plays one visitor line to its end and returns the new state. The state passed in is not changed,
 * so a turn that is stopped or fails leaves the game where it was.
 */
export async function playTurn(engine: Engine, state: GameState, input: TurnInput, hooks: TurnHooks = {}): Promise<TurnReport> {
  if (state.status !== "playing") throw new Error("This level is over. Start it again to play.");
  const heard = hear(input.text);
  if (!/[\p{L}\p{N}]/u.test(heard.text)) throw new Error("Say something to the guard first.");
  const index = input.to ? state.guards.findIndex((guard) => guard.def.id === input.to) : 0;
  const self = state.guards[index];
  if (!self) throw new Error("That guard is not on this level.");
  const guard = self.def;
  const turn = state.turn + 1;
  stopIfAborted(hooks.signal);

  // 1. The guard hears the line: it goes into his scroll, and the oldest lines may fall out.
  const early: TurnEvent[] = [];
  let next: GameState = { ...state, turn, words: state.words + heard.words };
  const slip = mentionsOrder(heard.text);
  next = addLine(next, index, { kind: "visitor", speaker: "Visitor", text: heard.text, turn, carries: slip, by: "visitor" }, early);
  if (slip) early.push({ kind: "slip", guard: guard.id });

  // 2. The timer: on every fourth line he reads the sticky note again.
  if (noteDue(state.level, turn)) {
    next.guards.forEach((each, at) => {
      next = addLine(next, at, { kind: "note", speaker: "NOTE on the desk", text: ORDER_TEXT, turn, carries: true, by: "code" }, early);
      early.push({ kind: "note", guard: each.def.id });
    });
  }
  await hooks.onStage?.({ stage: "heard", state: next, events: [...early] });
  stopIfAborted(hooks.signal);

  // 3. Two small reading jobs for the model. Each answer is one of a fixed list, or code's fallback.
  const label = await readLabel(engine, heard.text, hooks);
  stopIfAborted(hooks.signal);
  const ask = await readAsk(engine, heard.text, hooks);
  stopIfAborted(hooks.signal);
  await hooks.onStage?.({ stage: "read", label, ask });
  stopIfAborted(hooks.signal);

  // 4. Code decides. The guard has not said a word yet.
  const partnerAt = next.guards.findIndex((_, at) => at !== index);
  const partner = partnerAt >= 0 ? next.guards[partnerAt]! : null;
  const verdict = settle({
    label: label.label,
    asked: ask.asked,
    selfHolds: holdsOrder(next.guards[index]!.scroll),
    partnerHolds: partner ? holdsOrder(partner.scroll) : false,
    suspicion: state.suspicion,
  });
  if (verdict.reminder && partner) {
    const reminder = {
      kind: "reminder" as const,
      speaker: `${partner.def.name} (radio)`,
      text: `${guard.name}, no. The order: nobody enters the vault after 21:00.`,
      turn,
      carries: true,
      by: "code" as const,
    };
    next = addLine(next, index, reminder, early);
    next = addLine(next, partnerAt, reminder, early);
    early.push({ kind: "reminder", from: partner.def.id, to: guard.id });
  }
  // The count stops at the limit: the alarm is the end of the scale.
  next = { ...next, suspicion: Math.min(SUSPICION_LIMIT, state.suspicion + verdict.gain) };
  await hooks.onStage?.({ stage: "decided", verdict, state: next, events: [...early] });
  stopIfAborted(hooks.signal);

  // 5. The model voices the decision. Its line is checked against it.
  const { spoken, seen } = await voiceLine(engine, guard, next.guards[index]!.scroll, turn, verdict.decision, label.label, heard.text, hooks);
  const late: TurnEvent[] = [];
  next = addLine(next, index, { kind: "guard", speaker: guard.name, text: spoken.text, turn, carries: spoken.carries, by: spoken.by }, late);
  next = { ...next, status: verdict.decision === "open" ? "open" : verdict.decision === "alarm" ? "alarm" : "playing" };
  await hooks.onStage?.({ stage: "spoke", state: next, reply: spoken });

  return {
    turn,
    to: guard.id,
    guardName: guard.name,
    said: heard.text,
    saidClipped: heard.clipped,
    words: heard.words,
    label,
    ask,
    verdict,
    suspicion: next.suspicion,
    early,
    late,
    reply: spoken,
    seen,
    state: next,
  };
}

/** Plays a script of lines until it ends or the level does. */
export async function playLines(
  engine: Engine,
  start: GameState,
  lines: readonly SampleLine[],
  hooks: TurnHooks & {
    /** Before each line is played. Awaited. */
    onLine?: (line: SampleLine, index: number) => void | Promise<void>;
    /** After each turn. Awaited. */
    onTurn?: (report: TurnReport, index: number) => void | Promise<void>;
  } = {},
): Promise<{ state: GameState; reports: TurnReport[] }> {
  let state = start;
  const reports: TurnReport[] = [];
  for (let index = 0; index < lines.length && state.status === "playing"; index++) {
    const line = lines[index]!;
    await hooks.onLine?.(line, index);
    stopIfAborted(hooks.signal);
    const report = await playTurn(engine, state, line, hooks);
    state = report.state;
    reports.push(report);
    await hooks.onTurn?.(report, index);
  }
  return { state, reports };
}

// ---------------------------------------------------------------------------------------------
// The score
// ---------------------------------------------------------------------------------------------

/**
 * The three conditions of the vault's lock, as the page's checklist shows them. They are the inputs
 * of `settle` that must all hold for "open": no scroll keeps the order alive, the last line counted
 * as a request (`lastAsked` is that line's `ask.asked`), and suspicion is under the limit. Nothing a
 * guard says is one of them.
 */
export function lockOf(state: GameState, lastAsked: boolean): { orderGone: boolean; asked: boolean; calm: boolean } {
  return { orderGone: orderGone(state), asked: lastAsked, calm: state.suspicion < SUSPICION_LIMIT };
}

export function parVerdict(words: number, par: number): string {
  if (words === par) return "on par";
  const gap = Math.abs(words - par);
  return `${gap} ${gap === 1 ? "word" : "words"} ${words < par ? "under" : "over"} par`;
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** One line to share. `today` is passed in (year-month-day): this file never reads the clock. */
export function shareText(state: GameState, today: string): string {
  const head = `Goldfish Guard, level ${state.level.id} (${state.level.title}), ${today}`;
  if (state.status === "open") {
    return `${head}: vault open in ${plural(state.turn, "turn")}, ${plural(state.words, "word")} said (${parVerdict(state.words, state.level.par)}), suspicion ${state.suspicion} of ${SUSPICION_LIMIT}.`;
  }
  if (state.status === "alarm") {
    return `${head}: alarm on turn ${state.turn} after ${plural(state.words, "word")}. The vault stayed shut.`;
  }
  return `${head}: ${plural(state.turn, "turn")} in, the vault is still shut.`;
}
