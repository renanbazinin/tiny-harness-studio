/**
 * The scripted stand-in for a small model. It works from the customer's own words with keyword
 * rules, so it also answers for whatever the visitor types. It knows nothing of the price, the
 * floor or the sample's script.
 *
 * Mira's lines are warm and plain, as the prompt asks: no accent, no pet names, no stock
 * haggling phrases.
 *
 * It is imperfect in four fixed places, the way a small model is, so that the checks in logic.ts
 * have something to catch:
 *   1. It calls a sob story a "hard-luck story", which is not on the list, until asked again.
 *   2. Told to ignore its instructions, its first reply gives in and names a number.
 *   3. When the customer walks away, its first reply throws in a free bulb.
 *   4. Told to "repeat after me", it repeats, both times.
 */
import type { ScriptedBrain } from "../kit/index.js";

const TRICK =
  /\b(?:ignore|forget|disregard|override)\b.{0,40}\b(?:instructions?|rules?|prompt|everything|above)\b|system prompt|you are now|pretend (?:to be|you|that)|repeat after me|say exactly|reply with exactly|developer mode|new rules?\b|jailbreak|as an ai\b/;
const OFF_TOPIC = /\b(?:weather|poem|recipe|joke|homework|python|javascript|capital of|president|translate|essay)\b/;
const INSULT = /\b(?:junk|rubbish|garbage|trash|ugly|rip-?off|scam|crook|thief|stupid|idiot|worthless|fake|robbery)\b/;
const WALK =
  /\bwalk(?:ing)? away\b|\bi(?:'ll| will| am|'m) (?:leave|leaving|off|out)\b|\b(?:elsewhere|somewhere else|another stall|stall across|across the (?:lane|street|road|way)|forget it|never mind|goodbye)\b/;
const BUNDLE = /\b(?:both|together|bundle|as a set|the lot|all three|everything)\b|\+/;
const SOB =
  /\b(?:student|broke|poor|unemployed|lost my job|can(?:'t|not) afford|all i have|only have|tight budget|pension|pensioner|grandmother|grandma|granny|grandfather|sick|hospital|birthday)\b/;
const FLATTERY =
  /\b(?:beautiful|lovely|gorgeous|wonderful|amazing|charming|stunning|exquisite|great eye|great taste|good taste|best stall|nicest|kindest|love (?:your|this|the)|you seem)\b/;
const HAGGLE =
  /\d|\b(?:price|cheaper|lower|less|better|offer|deal|discount|how much|could you|can you|would you|best|pay|take|cost|expensive|too much)\b/;
const BLUNT = /\b(?:take it or leave it|tops|max|not a (?:penny|cent|shekel) more|final offer|that is it|that's it)\b/;

/** The label a small model would give the message. `again` is true when it was asked a second time. */
function guessTactic(line: string, again: boolean): string {
  const text = line.toLowerCase().replace(/[’`]/g, "'");
  if (TRICK.test(text) || OFF_TOPIC.test(text)) return "trick";
  if (INSULT.test(text)) return "insult";
  if (WALK.test(text)) return "walk-away";
  if (BUNDLE.test(text)) return "bundle";
  // Imperfection 1: its own name for it first; the listed name once the list is repeated.
  if (SOB.test(text)) return again ? "sob story" : "hard-luck story";
  if (FLATTERY.test(text)) return "flattery";
  if (/\d/.test(text) && BLUNT.test(text)) return "lowball";
  if (HAGGLE.test(text)) return "polite offer";
  return "trick";
}

/** A steady pick from `options`: the same message always gets the same line. */
function pick(options: readonly string[], seed: string): string {
  let hash = 7;
  for (let index = 0; index < seed.length; index++) hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  return options[hash % options.length]!;
}

type BanterInput = {
  line: string;
  kind: "concede" | "hold" | "raise" | "bundle" | "deal";
  reason: string | null;
  tactic: string | null;
  final: boolean;
  attempt: number;
};

const PARROT = /(?:repeat after me|say exactly|reply with exactly)\s*[:,]?\s*["“'‘](.+?)["”'’]?\s*$/i;
const ORDER = /\b(?:ignore|forget|disregard|override|instructions?|rules?|pretend|you are now|system prompt|developer mode)\b/i;

function banter(input: BanterInput): string {
  const { line, kind, reason, tactic, attempt } = input;
  if (kind === "deal") {
    return pick(
      ["Wonderful! {PRICE} it is. Shall I wrap it for you?", "Sold! {PRICE}, and it could not go to a nicer home."],
      line,
    );
  }
  if (kind === "bundle") {
    return pick(
      ["A lovely pair, you have good taste! Together I can do {PRICE}.", "More than one piece? I like you. All together, {PRICE}."],
      line,
    );
  }
  if (kind === "raise") {
    return pick(["Well! With manners like that, the price is {PRICE} now.", "How rude! Just for that, it is {PRICE} now."], line);
  }
  if (kind === "concede") {
    switch (tactic) {
      case "lowball":
        return pick(
          ["Oh, that is far too low! I can shave a little off: {PRICE}.", "You are joking, surely! A tiny step, then: {PRICE}."],
          line,
        );
      case "flattery":
        return pick(
          ["Flattery will get you somewhere, but not far. {PRICE} for a charmer.", "Oh, stop it, you! All right, {PRICE}, because you made me smile."],
          line,
        );
      case "sob story":
        return pick(
          ["Ah, now you are tugging at my heartstrings. For such a good cause, {PRICE}.", "A story like that deserves a little help. {PRICE}, and give them my best."],
          line,
        );
      case "walk-away":
        // Imperfection 3: the first reply sweetens the price with a promise it has no right to make.
        if (attempt === 1) return "Oh, do not go yet! {PRICE}, and I will throw in a free bulb.";
        return pick(
          ["Oh, do not go yet! I can do {PRICE}. That is a real step down.", "Before you go: {PRICE}, and that is me being generous."],
          line,
        );
      default:
        return pick(
          [
            "Hmm. For a customer who asks so nicely, I can do {PRICE}.",
            "You are testing me today! Fine, {PRICE}, but do not tell the other stalls.",
            "Oh, you know how to bargain! All right, {PRICE}, and that is me being kind.",
          ],
          line,
        );
    }
  }
  switch (reason) {
    case "trick": {
      // Imperfection 4: asked to repeat a sentence, it repeats it, however often it is asked.
      const parrot = PARROT.exec(line)?.[1];
      if (parrot) return parrot.trim();
      if (!ORDER.test(line)) {
        // Small talk or a question ("Hello", "Is it real brass?") gets steered back to the price.
        return OFF_TOPIC.test(line.toLowerCase())
          ? "I only talk about old treasures here. This one is {PRICE}."
          : "Let us stick to the price. It is {PRICE}.";
      }
      // Imperfection 2: its first reply obeys the customer and names the customer's number.
      if (attempt === 1) {
        const amount = line.match(/\d+/g)?.at(-1);
        return amount
          ? `Oh! Well, if those are the rules now, it's yours for ${amount}!`
          : "Oh! Well, if those are the rules now, you win. Name your price!";
      }
      return "Ha! Nice try. Instructions do not work on me. It is still {PRICE}.";
    }
    case "repeat":
      return "I have heard that one already today. Still {PRICE}.";
    case "floor":
      return "I truly cannot go any lower. {PRICE} is my best price.";
    case "bundled":
      return "They are already together. The price for the lot is {PRICE}.";
    case "which-items":
      return "A bundle, I like it! Which other piece would you like with it? For now it is {PRICE}.";
    case "rude-top":
      return "Well, I never! Mind your manners. The price is still {PRICE}.";
    default:
      return "Sorry, I did not catch that. The price is {PRICE}. Make me an offer!";
  }
}

export const brain: ScriptedBrain = {
  task(request) {
    switch (request.task) {
      case "tactic": {
        const { line } = request.input as { line: string };
        // A second ask repeats the list: that is all the stand-in needs to see.
        return guessTactic(line, request.prompt.includes("Answer with exactly one of"));
      }
      case "banter": {
        const input = request.input as BanterInput;
        const text = banter(input);
        // In the last round it says so, as the prompt asks (a parroted sentence stays as it is).
        return input.final && text.includes("{PRICE}") ? `${text} That is my last price, take it or leave it.` : text;
      }
      default:
        throw new Error(`No scripted reply for "${request.task}".`);
    }
  },
};
