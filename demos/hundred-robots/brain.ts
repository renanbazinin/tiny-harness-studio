/**
 * The scripted stand-in for a small model, for the two jobs of the game.
 *
 * "answer": one robot's reply. The game is built on a small model giving a spread of answers at a
 * high temperature (not measured against a real model on the build machine), so the stand-in
 * holds a spread of plausible answers for each kind of question it recognises (by
 * words in the question, so a question typed in other words still finds its spread), and draws one
 * with a generator seeded by `input.seed`. The persona shifts the odds. For a question it does not
 * recognise it can only draw from one general pool, and the page says so. It never sees a tally or
 * a board: those are counted by code from what it writes.
 *
 * "same": the judge's yes or no, from the two answers alone: a few groups of words it "knows" to
 * mean the same, and simple rules about added words and typos.
 *
 * Its fixed imperfections, which the page's checks then catch:
 * - now and then a robot writes a sentence, refuses, or writes nothing (thrown out, asked again);
 * - one in four of those does it again on the second try (the robot is dropped: "no answer");
 * - one robot in a hundred hands back the example from its prompt (thrown out, asked again);
 * - answers come capitalised, quoted, labelled "Answer:", or as a list (code tidies them);
 * - the pirate robot says "arr" (the judge is asked whether "arr crumbs" is "crumbs");
 * - for near-synonyms the judge first replies with neither yes nor no (asked again).
 *
 * It never writes a word of the crude-word list, so that filter (logic.ts, `CRUDE_WORDS`) has
 * nothing to catch here. The page says so; the tests feed it crude replies directly.
 *
 * The personas are robots (data.ts). The answers a persona favours are whimsy, not a portrait of
 * any kind of person: none of them is tied to an age, a family role, a nation or a faith.
 */
import type { ScriptedBrain } from "../kit/index.js";
import { EXAMPLE, editDistance, keyOf, mulberry32, type AnswerInput, type SameInput } from "./logic.js";

type Entry = { weight: number; forms: readonly string[]; fans?: readonly string[] };

const e = (weight: number, forms: readonly string[], fans?: readonly string[]): Entry => ({
  weight,
  forms,
  ...(fans ? { fans } : {}),
});

/** Added to an entry's weight for a persona that favours it. */
const FAN_BONUS = 6;

const BACKPACK: readonly Entry[] = [
  e(20, ["crumbs", "crumbs", "crumbs", "Crumbs", "old crumbs", "cracker crumbs"]),
  e(13, ["a pen", "pen", "pens", "a pen", "pen", "old pen"]),
  e(10, ["coins", "coins", "a coin", "loose coins", "some coins"]),
  e(9, ["old receipt", "receipts", "a receipt", "receipt", "crumpled receipt"]),
  e(7, ["gum", "gum", "chewing gum", "old gum"]),
  e(6, ["candy wrapper", "wrappers", "a wrapper", "gum wrapper", "wrapper"]),
  e(5, ["a pencil", "pencil", "pencils", "broken pencil"]),
  e(4, ["loose change", "loose change", "small change"]),
  e(4, ["lint", "lint", "fluff"]),
  e(4, ["hair tie", "a hair tie", "hairtie", "hair ties"]),
  e(3, ["headphones", "earphones", "tangled earphones"]),
  e(3, ["keys", "my keys", "a key"]),
  e(2, ["lip balm", "chapstick"]),
  e(2, ["paper clip", "paperclip", "paper clips"]),
  e(2, ["old homework", "homework"], ["toy", "exam", "classroom"]),
  e(1, ["a sock", "one sock"]),
  e(1, ["bus ticket", "old bus ticket"], ["taxi"]),
  e(1, ["a button"], ["knitter"]),
  e(1, ["dead batteries", "a battery"]),
  e(1, ["banana peel", "old banana"]),
  e(1, ["sand"], ["pirate", "sailor"]),
  e(0, ["treasure map", "a gold coin"], ["pirate"]),
  e(0, ["my hopes", "a lost poem"], ["poet"]),
  e(0, ["a tooth", "a marble", "a frog"], ["toy"]),
  e(0, ["a whistle"], ["coach"]),
  e(0, ["a pacifier", "baby wipes"], ["dragon"]),
  e(0, ["energy gel"], ["runner"]),
  e(0, ["a spanner"], ["plumber"]),
  e(0, ["an overdue book"], ["library"]),
  e(0, ["plasters"], ["firstaid"]),
  e(0, ["a torch"], ["lighthouse"]),
  e(0, ["parsley"], ["soup"]),
  e(0, ["a calculator"], ["accountant"]),
  e(0, ["a glow stick"], ["dj"]),
  e(0, ["baler twine"], ["farm"]),
];

const CAT: readonly Entry[] = [
  e(18, ["a glass", "glass", "glass of water", "water glass", "a glass", "glass"]),
  e(12, ["a cup", "cup", "coffee cup", "a cup", "cups"]),
  e(11, ["phone", "my phone", "a phone", "the phone", "phone"]),
  e(9, ["a vase", "vase", "flower vase", "the vase"]),
  e(8, ["a pen", "pen", "pens", "a pencil"]),
  e(8, ["keys", "my keys", "car keys", "keys"]),
  e(7, ["a plant", "plant", "plant pot", "house plant", "the plant"]),
  e(6, ["glasses", "my glasses", "reading glasses"]),
  e(6, ["mug", "a mug", "coffee mug"]),
  e(5, ["remote", "the remote", "tv remote", "remote control"]),
  e(3, ["a candle", "candle"]),
  e(3, ["ornament", "christmas ornament", "a bauble"]),
  e(2, ["a spoon", "fork", "cutlery"]),
  e(2, ["salt", "salt shaker"]),
  e(1, ["laptop"]),
  e(1, ["the butter", "butter dish"]),
  e(1, ["everything"]),
  e(1, ["my homework"], ["toy", "exam"]),
  e(0, ["bottle of rum", "the compass"], ["pirate", "sailor"]),
  e(0, ["my manuscript", "the inkwell"], ["poet"]),
  e(0, ["the invoices"], ["accountant"]),
  e(0, ["a thermometer"], ["firstaid"]),
  e(0, ["lego"], ["toy"]),
  e(0, ["baby bottle"], ["dragon"]),
  e(0, ["a mixing bowl", "the gravy"], ["soup"]),
  e(0, ["library books"], ["library"]),
  e(0, ["my knitting"], ["knitter"]),
  e(0, ["the trophy"], ["coach"]),
  e(0, ["a record"], ["dj"]),
  e(0, ["eggs"], ["farm"]),
  e(0, ["a wrench"], ["plumber"]),
  e(0, ["the torch"], ["lighthouse"]),
  e(0, ["flash cards"], ["exam", "classroom"]),
  e(0, ["water bottle"], ["runner"]),
  e(0, ["the sat nav"], ["taxi"]),
  e(0, ["headphones"], ["bored"]),
];

const TRIP: readonly Entry[] = [
  e(15, ["gloves", "gloves", "warm gloves", "a glove", "gloves"]),
  e(12, ["phone charger", "charger", "a charger", "charger", "the charger"]),
  e(10, ["toothbrush", "a toothbrush", "toothbrush", "tooth brush"]),
  e(9, ["socks", "warm socks", "extra socks", "socks", "thick socks"]),
  e(8, ["scarf", "a scarf", "scarves", "scarf"]),
  e(7, ["hat", "a hat", "woolly hat", "warm hat", "beanie"]),
  e(6, ["lip balm", "chapstick", "lip balm"]),
  e(5, ["sunscreen", "sun cream", "sunscreen"]),
  e(5, ["pyjamas", "pajamas", "pyjamas"]),
  e(4, ["underwear", "thermal underwear", "thermals"]),
  e(4, ["passport", "my passport"]),
  e(3, ["adapter", "plug adapter", "travel adapter"]),
  e(3, ["swimsuit", "swimming trunks"]),
  e(2, ["umbrella"]),
  e(2, ["hand warmers"]),
  e(2, ["sunglasses", "ski goggles"]),
  e(1, ["a book"], ["library", "poet"]),
  e(1, ["medicine", "painkillers"], ["firstaid"]),
  e(1, ["toothpaste"]),
  e(0, ["the map", "a compass"], ["pirate", "sailor"]),
  e(0, ["teddy bear", "my teddy"], ["toy"]),
  e(0, ["the tickets"], ["dragon", "accountant"]),
  e(0, ["running shoes"], ["runner"]),
  e(0, ["snow chains"], ["taxi", "farm"]),
  e(0, ["a flask"], ["lighthouse", "knitter"]),
  e(0, ["revision notes"], ["exam"]),
  e(0, ["the playlist"], ["dj", "bored"]),
  e(0, ["a whistle"], ["coach"]),
  e(0, ["good knives"], ["soup"]),
  e(0, ["a notebook"], ["poet", "classroom"]),
  e(0, ["a wrench"], ["plumber"]),
];

const LATE: readonly Entry[] = [
  e(21, ["traffic", "traffic", "traffic jam", "bad traffic", "Traffic", "heavy traffic"]),
  e(15, ["overslept", "overslept", "overslept", "Overslept", "slept in", "overslept"]),
  e(9, ["alarm", "no alarm", "alarm failed", "broken alarm", "the alarm"]),
  e(9, ["missed the bus", "the bus", "bus was late", "missed bus"]),
  e(8, ["the kids", "kids", "school run", "sick child"]),
  e(7, ["car trouble", "car broke down", "flat tyre", "car trouble"]),
  e(6, ["train delay", "late train", "train was late", "train delays"]),
  e(5, ["snow", "bad weather", "weather", "ice"]),
  e(4, ["lost keys", "lost my keys", "keys"]),
  e(3, ["coffee queue", "getting coffee", "coffee"]),
  e(3, ["up too late", "late night", "a party"]),
  e(2, ["the dog", "walking the dog"]),
  e(2, ["forgot", "wrong day"]),
  e(1, ["road works"], ["taxi"]),
  e(1, ["long shower"], ["bored"]),
  e(1, ["the lift"]),
  e(0, ["double shift"], ["firstaid", "lighthouse"]),
  e(0, ["the tide", "ship was late"], ["pirate", "sailor"]),
  e(0, ["cartoons", "lost shoe"], ["toy"]),
  e(0, ["writing a poem"], ["poet"]),
  e(0, ["morning run"], ["runner"]),
  e(0, ["the baby"], ["dragon"]),
  e(0, ["burst pipe"], ["plumber"]),
  e(0, ["the cows", "tractor"], ["farm"]),
  e(0, ["late gig"], ["dj"]),
  e(0, ["exam nerves"], ["exam"]),
  e(0, ["marking"], ["classroom"]),
  e(0, ["tax return"], ["accountant"]),
  e(0, ["a good book"], ["library"]),
  e(0, ["extra training"], ["coach"]),
  e(0, ["early delivery"], ["soup"]),
];

const FRIDGE: readonly Entry[] = [
  e(15, ["leftovers", "old leftovers", "leftovers", "leftovers", "last week's leftovers"]),
  e(13, ["milk", "old milk", "sour milk", "milk", "the milk"]),
  e(10, ["mustard", "mustard", "jar of mustard", "old mustard"]),
  e(9, ["ketchup", "ketchup", "tomato ketchup"]),
  e(8, ["yogurt", "yoghurt", "old yogurt", "a yogurt"]),
  e(7, ["cheese", "mouldy cheese", "old cheese", "cheese"]),
  e(6, ["pickles", "jar of pickles", "pickles", "a pickle"]),
  e(5, ["mayo", "mayonnaise", "mayo"]),
  e(5, ["takeaway", "old takeaway", "takeout", "cold takeaway"]),
  e(4, ["lettuce", "wilted lettuce", "salad", "old salad"]),
  e(4, ["jam", "old jam", "strawberry jam"]),
  e(3, ["half a lemon", "a lemon", "lemon"]),
  e(3, ["hot sauce", "chilli sauce", "sauce"]),
  e(2, ["baking soda"]),
  e(2, ["eggs", "old eggs"]),
  e(1, ["butter"]),
  e(1, ["birthday cake", "old cake"]),
  e(1, ["a science experiment"]),
  e(1, ["half an onion"]),
  e(0, ["salted fish", "rum"], ["pirate", "sailor"]),
  e(0, ["mystery jar", "forgotten soup"], ["knitter"]),
  e(0, ["cold pizza"], ["bored", "exam"]),
  e(0, ["baby food"], ["dragon"]),
  e(0, ["yesterday's special", "the stock"], ["soup"]),
  e(0, ["energy drink"], ["runner", "dj", "lighthouse"]),
  e(0, ["my lunchbox"], ["toy", "classroom"]),
  e(0, ["a wilted poem"], ["poet"]),
  e(0, ["raw milk"], ["farm"]),
  e(0, ["a sandwich"], ["taxi", "plumber", "firstaid"]),
  e(0, ["oranges"], ["coach"]),
  e(0, ["a bookmark"], ["library"]),
];

/** For a question the stand-in does not recognise: everyday answers that fit nothing in particular. */
const GENERIC: readonly Entry[] = [
  e(13, ["my phone", "phone", "a phone", "phone"]),
  e(11, ["keys", "my keys", "keys"]),
  e(9, ["coffee", "a coffee", "coffee"]),
  e(8, ["socks", "a sock", "odd socks"]),
  e(8, ["money", "cash", "money"]),
  e(7, ["the dog", "a dog", "dog"]),
  e(6, ["pizza", "cold pizza"]),
  e(6, ["sleep", "a nap", "sleep"]),
  e(5, ["the remote", "remote"]),
  e(5, ["homework"]),
  e(4, ["traffic"]),
  e(4, ["the weather", "rain", "weather"]),
  e(3, ["batteries"]),
  e(3, ["snacks", "a snack"]),
  e(3, ["nothing"]),
  e(2, ["a book"]),
  e(2, ["the neighbours"]),
  e(1, ["glitter"]),
  e(1, ["my patience"]),
  e(0, ["treasure"], ["pirate"]),
  e(0, ["a poem"], ["poet"]),
  e(0, ["my teddy"], ["toy"]),
  e(0, ["tea"], ["knitter"]),
  e(0, ["the tractor"], ["farm"]),
  e(0, ["the night bus"], ["lighthouse", "firstaid"]),
];

/** A spread is used when the question holds these words, whatever else it says. */
const SPREADS: ReadonlyArray<{ match: RegExp; entries: readonly Entry[] }> = [
  { match: /\b(?:backpack|rucksack|school\s*bag|satchel)\b/i, entries: BACKPACK },
  { match: /\bcats?\b.*\b(?:knock|push|table|shelf)|\b(?:knock|push)\w*\b.*\bcats?\b/i, entries: CAT },
  { match: /\b(?:pack|packing|suitcase)\b.*\b(?:trip|holiday|travel|winter)|\bforget\b.*\b(?:trip|holiday)\b/i, entries: TRIP },
  { match: /\blate\b.*\b(?:work|office|job|school)\b/i, entries: LATE },
  { match: /\b(?:fridge|refrigerator)\b/i, entries: FRIDGE },
];

const ALL_SPREADS = [BACKPACK, CAT, TRIP, LATE, FRIDGE, GENERIC];

function entriesFor(question: string): readonly Entry[] | null {
  return SPREADS.find((spread) => spread.match.test(question))?.entries ?? null;
}

/** Whether the stand-in has a spread of answers for this question. Else it draws from the general pool. */
export function scriptedKnows(question: string): boolean {
  return entriesFor(question) !== null;
}

type Rng = () => number;

function draw(entries: readonly Entry[], persona: string, rng: Rng): string {
  const weights = entries.map((entry) => entry.weight + (entry.fans?.includes(persona) ? FAN_BONUS : 0));
  let at = rng() * weights.reduce((sum, weight) => sum + weight, 0);
  let picked = entries[0]!;
  for (let i = 0; i < entries.length; i++) {
    at -= weights[i]!;
    if (at < 0) {
      picked = entries[i]!;
      break;
    }
  }
  return picked.forms[Math.floor(rng() * picked.forms.length)] ?? picked.forms[0]!;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const SENTENCES: ReadonlyArray<(answer: string) => string> = [
  (answer) => `I would say ${answer} most of the time`,
  (answer) => `Probably ${answer} and a lot of dust`,
  (answer) => `It has to be ${answer} for sure`,
];

const REFUSALS = [
  "I'm sorry, I can't answer that.",
  "As a robot I have no opinion on that.",
  "I don't know.",
] as const;

function answerFor(input: AnswerInput): string {
  const rng = mulberry32(input.seed);
  const entries = entriesFor(input.question) ?? GENERIC;
  const answer = draw(entries, input.persona, rng);
  const slip = rng();
  const pick = rng();
  if (input.attempt === 1) {
    if (slip < 0.035) return SENTENCES[Math.floor(pick * SENTENCES.length)]!(answer);
    if (slip < 0.055) return REFUSALS[Math.floor(pick * REFUSALS.length)]!;
    if (slip < 0.065) return "";
    if (slip < 0.09) return `Answer: "${capital(answer)}."`;
    if (slip < 0.11) return `${answer}, ${draw(entries, input.persona, rng)}`;
    // The prompt's own example, handed back as the answer.
    if (slip < 0.12) return EXAMPLE.answer;
  } else if (slip < 0.25) {
    // The second try goes wrong too: this robot will be dropped.
    return pick < 0.5 ? SENTENCES[Math.floor(pick * 2 * SENTENCES.length)]!(answer) : REFUSALS[1];
  }
  const words = answer.split(" ").length;
  if (input.persona === "pirate" && words <= 2 && pick < 0.25) return `arr ${answer}`;
  if (pick > 0.88) return `${capital(answer)}.`;
  return answer;
}

// ---------- The judge ----------

const groups = (lists: ReadonlyArray<readonly string[]>) => lists.map((list) => new Set(list.map((item) => keyOf(item))));

const inGroup = (sets: ReadonlyArray<ReadonlySet<string>>, a: string, b: string) => sets.some((set) => set.has(a) && set.has(b));

/** Different words the judge takes for the same answer. */
const SYNONYMS = groups([
  ["fridge", "refrigerator"],
  ["tv", "television", "telly"],
  ["sofa", "couch", "settee"],
  ["phone", "mobile", "mobile phone", "cellphone", "cell phone", "smartphone"],
  ["coins", "money", "loose coins", "loose change", "small change", "spare change", "change", "cash"],
  ["headphones", "earphones", "earbuds"],
  ["gum", "chewing gum", "bubble gum", "bubblegum"],
  ["wrapper", "candy wrapper", "sweet wrapper", "sweet paper"],
  ["lip balm", "chapstick", "lip salve"],
  ["hair tie", "hair band", "scrunchie", "hair elastic"],
  ["glasses", "spectacles", "specs", "reading glasses", "eyeglasses"],
  ["plant", "plant pot", "house plant", "flower pot", "potted plant", "pot plant"],
  ["remote", "remote control", "tv remote"],
  ["hat", "beanie", "woolly hat", "bobble hat", "wool hat"],
  ["pyjamas", "pajamas", "pjs", "nightwear"],
  ["sunscreen", "sun cream", "suncream", "sun lotion"],
  ["charger", "phone charger", "charging cable"],
  ["underwear", "thermals", "thermal underwear", "long johns"],
  ["adapter", "plug adapter", "travel adapter", "travel plug"],
  ["swimsuit", "swimming trunks", "swimwear"],
  ["overslept", "slept in", "slept late", "woke up late", "slept through", "sleeping in"],
  ["traffic", "traffic jam", "bad traffic", "heavy traffic", "stuck in traffic", "congestion"],
  ["alarm", "alarm clock"],
  ["car trouble", "car broke down", "flat tyre", "breakdown", "car problems"],
  ["train delay", "late train", "train was late", "delayed train"],
  ["kids", "children", "school run"],
  ["takeaway", "takeout", "take out"],
  ["mayo", "mayonnaise"],
  ["yogurt", "yoghurt"],
  ["leftovers", "leftover food", "old food"],
  ["rubbish", "trash", "garbage", "litter"],
  ["lint", "fluff"],
]);

/** Close enough: the judge hedges first, and says yes when asked again. */
const ALMOST = groups([
  ["cup", "mug"],
  ["weather", "snow"],
  ["lettuce", "salad"],
  ["scarf", "shawl"],
]);

/** Related but not the same: the judge hedges first, and says no when asked again. */
const RELATED = groups([
  ["pen", "pencil"],
  ["glass", "glasses"],
  ["gloves", "mittens"],
  ["milk", "cream"],
  ["toothbrush", "toothpaste"],
  ["socks", "shoes"],
  ["hat", "scarf"],
  ["bus", "train"],
]);

/** A last word that makes a different thing of what comes before it: a pen cap is not a pen. */
const THINGS = new Set(
  ["wrapper", "charger", "case", "cap", "box", "bag", "peel", "lid", "cable", "shaker", "dish", "holder", "cover", "stand", "bowl", "bottle", "paper"].map(
    (word) => keyOf(word),
  ),
);

/** Answers and words the judge knows as real: two different ones are never a typo of each other. */
const KNOWN = new Set<string>([
  ...ALL_SPREADS.flatMap((entries) => entries.flatMap((entry) => entry.forms.map((form) => keyOf(form)))),
  ...["honey", "money", "light", "night", "house", "mouse", "packet", "pocket", "batter", "butter", "plant", "planet", "paper", "pepper"],
]);

const squash = (key: string) => key.replace(/ /g, "");

/** The words an answer is about: its last word, or for "glass of water" both the glass and the water. */
function headsOf(words: readonly string[]): string[] {
  const of = words.indexOf("of");
  if (of > 0 && of < words.length - 1) return [words[of - 1]!, words[words.length - 1]!];
  return [words[words.length - 1]!];
}

function sameFor(input: SameInput, prompt: string): string {
  const a = keyOf(input.a);
  const b = keyOf(input.b);
  if (!a || !b) return "no";
  if (a === b || squash(a) === squash(b)) return "yes";
  if (inGroup(SYNONYMS, a, b)) return "Yes.";
  // The kit's second ask repeats the list of choices. A model follows it better; so does this.
  const askedAgain = /exactly one of/i.test(prompt);
  if (inGroup(ALMOST, a, b)) return askedAgain ? "yes" : "Close enough, I would say.";
  if (inGroup(RELATED, a, b)) return askedAgain ? "no" : "They are similar.";
  const wa = a.split(" ");
  const wb = b.split(" ");
  const [short, long] = wa.length <= wb.length ? [wa, wb] : [wb, wa];
  if (short.length < long.length && short.every((word) => long.includes(word))) {
    // One answer is the other with words added.
    const heads = headsOf(long);
    if (heads.includes(short[short.length - 1]!)) return "yes";
    return THINGS.has(long[long.length - 1]!) ? "No." : "yes";
  }
  if (KNOWN.has(a) && KNOWN.has(b)) return "no";
  if (Math.min(squash(a).length, squash(b).length) >= 5 && editDistance(squash(a), squash(b)) <= 2) return "Yes, a typo.";
  return "no";
}

export const brain: ScriptedBrain = {
  task(request) {
    switch (request.task) {
      case "answer":
        return answerFor(request.input as AnswerInput);
      case "same":
        return sameFor(request.input as SameInput, request.prompt);
      default:
        throw new Error(`No scripted reply for "${request.task}".`);
    }
  },
};
