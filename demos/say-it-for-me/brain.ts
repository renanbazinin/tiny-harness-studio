/**
 * The scripted stand-in for a model.
 *
 * It is hand-written rules, not a model, and nothing here was learned from one: it sorts the given
 * words into people, actions, things, places, times, body parts and feelings with a word list of its
 * own, and puts them into a sentence frame chosen by the intent and by which of the three options is
 * asked for.
 * It works from the words it is given, so it also answers for words the visitor types. It never
 * looks at the sample data, the "about me" card or the code's check.
 *
 * It is imperfect on purpose, in four fixed places, each on a first try only. Code catches every
 * one of them, and the page says that they are staged (`sendLine` in parts.tsx):
 *
 * 1. "clock"   Want, second option, a call or a visit with a day: it adds "at 5 pm".
 * 2. "forgot"  NOT is on, first option: it forgets the "not".
 * 3. "day"     Ask, third option, a person and no day: it adds "on Sunday".
 * 4. "hurts"   Tell, third option, a pain in a body part: it writes "hurts" and drops "pain".
 */
import type { ScriptedBrain } from "../kit/index.js";
import type { Intent, SentenceInput } from "./logic.js";

const set = (words: string) => new Set(words.split(" "));

const PERSON_VERBS = set("call visit help phone see tell ask find thank hug meet wake");
const SELF_VERBS = set(
  "eat drink sleep walk sit rest go wash read watch shower stay leave stand lie pray play listen talk swim cook shave dress",
);
const OTHER_VERBS = set(
  "come bring open close stop wait give take turn get show fix clean move hold lift buy make change carry drive push pull",
);
/** Verbs that go somewhere: "go home", "come to the garden". The others happen "at home". */
const MOTION = set("go come walk bring take move drive carry call phone get");
const APPOINTMENT_VERBS = set("call visit come phone bring");

const ROLES = new Map(
  Object.entries({
    doctor: "the doctor",
    nurse: "the nurse",
    daughter: "my daughter",
    son: "my son",
    wife: "my wife",
    husband: "my husband",
    grandson: "my grandson",
    granddaughter: "my granddaughter",
    brother: "my brother",
    sister: "my sister",
    friend: "my friend",
    neighbour: "my neighbour",
    carer: "my carer",
    family: "my family",
  }),
);

const BARE_TIMES = set("now today tomorrow tonight later soon yesterday");
const IN_TIMES = set("morning afternoon evening");
const WEEKDAYS = set("monday tuesday wednesday thursday friday saturday sunday");
const BODY = set(
  "leg arm head back hand foot stomach chest knee eye tooth mouth neck shoulder throat ear hip finger toe skin heart",
);
const PAINS = set("pain ache cramp itch");
const FEELINGS = set(
  "tired cold hot hungry thirsty sad happy dizzy sick sore scared worried bored fine better worse good bad warm lonely angry confused sleepy weak ill upset ready wet full afraid",
);
/** Feelings that can also be said of a thing: "the tea is hot". The others are only a person's. */
const QUALITIES = set("cold hot warm good bad wet ready fine full better worse");
/** Things said without "the": "I want tea". */
const MASS = set("tea coffee water food soup bread music milk juice sugar fruit rice toast breakfast lunch dinner supper physio");
/** Things that are the speaker's own: "my glasses". */
const MINE = set(
  "medicine glasses phone blanket pills book newspaper shoes slippers keys coat bag wallet chair stick walker tablet pillow cup",
);
const PLURALS = set("glasses pills shoes slippers keys clothes tablets");

const PLACES = new Map(
  Object.entries({
    home: { to: "home", at: "at home" },
    outside: { to: "outside", at: "outside" },
    upstairs: { to: "upstairs", at: "upstairs" },
    downstairs: { to: "downstairs", at: "downstairs" },
    garden: { to: "to the garden", at: "in the garden" },
    kitchen: { to: "to the kitchen", at: "in the kitchen" },
    bathroom: { to: "to the bathroom", at: "in the bathroom" },
    bedroom: { to: "to the bedroom", at: "in the bedroom" },
    hospital: { to: "to the hospital", at: "in the hospital" },
    shop: { to: "to the shop", at: "in the shop" },
    park: { to: "to the park", at: "in the park" },
    church: { to: "to church", at: "in church" },
    toilet: { to: "to the toilet", at: "in the toilet" },
    bed: { to: "to bed", at: "in bed" },
  }),
);

type Parts = {
  people: string[];
  actions: string[];
  things: string[];
  places: string[];
  times: string[];
  body: string[];
  pains: string[];
  feelings: string[];
};

function isAction(lower: string): boolean {
  return PERSON_VERBS.has(lower) || SELF_VERBS.has(lower) || OTHER_VERBS.has(lower);
}

function isTime(lower: string): boolean {
  return BARE_TIMES.has(lower) || IN_TIMES.has(lower) || WEEKDAYS.has(lower) || lower === "night" || lower === "weekend";
}

/** Sorts the words. A word the list does not know is a person when it has a capital, else a thing. */
function sortWords(words: readonly string[]): Parts {
  const parts: Parts = { people: [], actions: [], things: [], places: [], times: [], body: [], pains: [], feelings: [] };
  for (const word of words) {
    const lower = word.toLowerCase();
    if (ROLES.has(lower)) parts.people.push(word);
    else if (isAction(lower)) parts.actions.push(word);
    else if (isTime(lower)) parts.times.push(word);
    else if (BODY.has(lower)) parts.body.push(word);
    else if (PAINS.has(lower)) parts.pains.push(word);
    else if (FEELINGS.has(lower)) parts.feelings.push(word);
    else if (PLACES.has(lower)) parts.places.push(word);
    else if (MASS.has(lower) || MINE.has(lower)) parts.things.push(word);
    else if (/^\p{Lu}\p{Ll}/u.test(word)) parts.people.push(word);
    else parts.things.push(word);
  }
  return parts;
}

function joinAnd(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

const cap = (text: string) => text.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());

const personNp = (word: string) => ROLES.get(word.toLowerCase()) ?? word;

function thingNp(word: string): string {
  const lower = word.toLowerCase();
  if (MASS.has(lower)) return word;
  return MINE.has(lower) ? `my ${word}` : `the ${word}`;
}

const theThing = (word: string) => (MINE.has(word.toLowerCase()) ? `my ${word}` : `the ${word}`);
const placeTo = (word: string) => PLACES.get(word.toLowerCase())?.to ?? `to the ${word}`;
const placeAt = (word: string) => PLACES.get(word.toLowerCase())?.at ?? `in the ${word}`;

function timePhrase(word: string): string {
  const lower = word.toLowerCase();
  if (IN_TIMES.has(lower)) return `in the ${word}`;
  if (lower === "night") return "at night";
  if (lower === "weekend") return "at the weekend";
  if (WEEKDAYS.has(lower)) return `on ${word}`;
  return word;
}

type Took = "body" | "pains" | "feelings";
type Frame = { text: string; question: boolean; took: Took[] };

const say = (text: string, took: Took[] = []): Frame => ({ text, question: false, took });
const ask = (text: string, took: Took[] = []): Frame => ({ text, question: true, took });

const SORE: Took[] = ["body", "pains"];
const SORE_FELT: Took[] = ["body", "pains", "feelings"];
const FELT: Took[] = ["feelings"];

/** The three frames for these words: the same content, said three ways. */
function frames(p: Parts, intent: Intent, neg: boolean, when: string): [Frame, Frame, Frame] {
  const who = joinAnd(p.people.map(personNp));
  const Who = cap(who);
  const many = p.people.length > 1;
  const whoIs = many ? "are" : "is";
  const act = joinAnd(p.actions);
  const verb = (p.actions[0] ?? "").toLowerCase();
  const obj = joinAnd(p.things.map(thingNp));
  const theObj = joinAnd(p.things.map(theThing));
  const objIs = p.things.length > 1 || PLURALS.has((p.things[0] ?? "").toLowerCase()) ? "are" : "is";
  const to = joinAnd(p.places.map(placeTo));
  const at = joinAnd(p.places.map(placeAt));
  const where = MOTION.has(verb) ? to : at;
  const about = obj ? `about ${obj}` : "";
  const feel = joinAnd(p.feelings);
  const body = joinAnd(p.body);
  const bodyIs = p.body.length > 1 ? "are" : "is";
  const pain = joinAnd(p.pains);
  const not = neg ? "not " : "";
  const dont = neg ? "do not " : "";
  const toPerson = PERSON_VERBS.has(verb);
  const bySelf = SELF_VERBS.has(verb);
  /** True when the feeling can be the thing's: "tea, hot" but not "medicine, dizzy". */
  const objFeels = obj !== "" && feel !== "" && p.feelings.every((word) => QUALITIES.has(word.toLowerCase()));

  if (intent === "want") {
    const want = neg ? "do not want" : "want";
    if (act && who) {
      if (toPerson) {
        return [
          say(`I ${want} ${who} to ${act} ${where} ${when} ${about}`),
          say(`Please ${dont}${act} ${who} ${where} ${when} ${about}`),
          ask(`Can ${who} ${not}${act} me ${where} ${when} ${about}`),
        ];
      }
      if (bySelf) {
        return [
          say(`I ${want} to ${act} ${obj} ${where} with ${who} ${when}`),
          say(`Please ${neg ? "do not make me" : "let me"} ${act} ${obj} ${where} with ${who} ${when}`),
          ask(`Can ${who} ${not}${act} ${obj} ${where} with me ${when}`),
        ];
      }
      return [
        say(`I ${want} ${who} to ${act} ${obj} ${where} ${when}`),
        say(`Please ${neg ? "tell" : "ask"} ${who} ${not}to ${act} ${obj} ${where} ${when}`),
        ask(`Can ${who} ${not}${act} ${obj} ${where} ${when}`),
      ];
    }
    if (act) {
      if (bySelf) {
        return [
          say(`I ${want} to ${act} ${obj} ${where} ${when}`),
          say(`Please ${neg ? "do not make me" : "help me"} ${act} ${obj} ${where} ${when}`),
          ask(`Can I ${not}${act} ${obj} ${where} ${when}`),
        ];
      }
      if (toPerson) {
        return [
          say(`I ${want} to ${act} ${where} ${when} ${about}`),
          say(`Please ${dont}${act} ${where || "me"} ${when} ${about}`),
          ask(`Can you ${not}${act} ${where || "me"} ${when} ${about}`),
        ];
      }
      return [
        say(`I ${want} you to ${act} ${obj} ${where} ${when}`),
        say(`Please ${dont}${act} ${obj} ${where} ${when}`),
        ask(`Can you ${not}${act} ${obj} ${where} ${when}`),
      ];
    }
    if (who && obj) {
      return [
        say(`I ${want} ${obj} with ${who} ${at} ${when}`),
        say(`Please ${dont}give ${who} ${obj} ${at} ${when}`),
        ask(`Can ${who} ${not}bring me ${obj} ${at} ${when}`),
      ];
    }
    if (obj) {
      // "tea, hot" may be hot tea, or tea for someone who is hot: the options take both readings.
      const kind = objFeels ? `${feel} ` : "";
      const wanted = joinAnd(p.things.map((word) => thingNp(word).replace(/^(my |the )?/, `$1${kind}`)));
      const took = objFeels ? FELT : [];
      return [
        say(`I ${want} ${wanted} ${at} ${when}`, took),
        say(neg ? `Please, no ${joinAnd(p.things)} ${at} ${when}` : `Please bring me ${obj} ${at} ${when}`),
        ask(`Can I ${not}have ${wanted} ${at} ${when}`, took),
      ];
    }
    if (who) {
      return [
        say(`I ${want} to see ${who} ${at} ${when}`),
        say(`Please ${dont}get ${who} ${at} ${when}`),
        ask(`Can ${who} ${not}come ${to} ${when}`),
      ];
    }
    if (to) {
      return [
        say(`I ${want} to go ${to} ${when}`),
        say(`Please ${dont}take me ${to} ${when}`),
        ask(`Can we ${not}go ${to} ${when}`),
      ];
    }
    return [say(`I ${want} help ${when}`), say(`Please ${dont}help me ${when}`), ask(`Can you ${not}help me ${when}`)];
  }

  if (intent === "ask") {
    if (act && who) {
      if (toPerson) {
        return [
          ask(`Can ${who} ${not}${act} me ${where} ${when} ${about}`),
          ask(`Will ${who} ${not}${act} ${where} ${when} ${about}`),
          ask(`Should I ${not}${act} ${who} ${where} ${when} ${about}`),
        ];
      }
      if (bySelf) {
        return [
          ask(`Can I ${not}${act} ${obj} ${where} with ${who} ${when}`),
          ask(`Will ${who} ${not}${act} ${obj} ${where} with me ${when}`),
          ask(`Should ${who} and I ${not}${act} ${obj} ${where} ${when}`),
        ];
      }
      return [
        ask(`Can ${who} ${not}${act} ${obj} ${where} ${when}`),
        ask(`Will ${who} ${not}${act} ${obj} ${where} ${when}`),
        ask(`${cap(whoIs)} ${who} ${not}going to ${act} ${obj} ${where} ${when}`),
      ];
    }
    if (act) {
      if (bySelf) {
        return [
          ask(`Can I ${not}${act} ${obj} ${where} ${when}`),
          ask(`Will we ${not}${act} ${obj} ${where} ${when}`),
          ask(`Should I ${not}${act} ${obj} ${where} ${when}`),
        ];
      }
      if (toPerson) {
        return [
          ask(`Can you ${not}${act} ${where || "me"} ${when} ${about}`),
          ask(`Will you ${not}${act} ${where || "me"} ${when} ${about}`),
          ask(`Should I ${not}${act} ${where} ${when} ${about}`),
        ];
      }
      return [
        ask(`Can you ${not}${act} ${obj} ${where} ${when}`),
        ask(`Will you ${not}${act} ${obj} ${where} ${when}`),
        ask(`Should I ${not}${act} ${obj} ${where} ${when}`),
      ];
    }
    if (who && obj) {
      return [
        ask(`Can ${who} ${not}have ${obj} ${at} ${when}`),
        ask(`Will ${who} ${not}bring ${obj} ${at} ${when}`),
        ask(`Should I ${not}give ${who} ${obj} ${at} ${when}`),
      ];
    }
    if (objFeels) {
      return [
        ask(`${cap(objIs)} ${theObj} ${not}${feel} ${at} ${when}`, FELT),
        ask(`Do you ${not}think ${theObj} ${objIs} ${feel} ${at} ${when}`, FELT),
        ask(`Are you ${not}${feel}, do you want ${obj} ${at} ${when}`, FELT),
      ];
    }
    if (obj) {
      return [
        ask(`Can I ${not}have ${obj} ${at} ${when}`),
        ask(`${cap(objIs)} ${theObj} ${not}here ${at} ${when}`),
        ask(neg ? `Why ${objIs} ${theObj} not here ${at} ${when}` : `Where ${objIs} ${theObj} ${at} ${when}`),
      ];
    }
    if (who && feel) {
      return [
        ask(`${cap(whoIs)} ${who} ${not}${feel} ${at} ${when}`, FELT),
        ask(`${many ? "Do" : "Does"} ${who} ${not}know I am ${feel} ${at} ${when}`, FELT),
        ask(`Should I ${not}tell ${who} I am ${feel} ${at} ${when}`, FELT),
      ];
    }
    if (who) {
      return [
        ask(`Can ${who} ${not}come ${to} ${when}`),
        ask(`${cap(whoIs)} ${who} ${not}coming ${to} ${when}`),
        ask(neg ? `Why ${whoIs} ${who} not here ${at} ${when}` : `Where ${whoIs} ${who} ${at} ${when}`),
      ];
    }
    if (to) {
      return [
        ask(`Can we ${not}go ${to} ${when}`),
        ask(`Are we ${not}going ${to} ${when}`),
        ask(`Should I ${not}go ${to} ${when}`),
      ];
    }
    if (body && feel && !pain) {
      return [
        ask(`${cap(bodyIs)} my ${body} ${not}${feel} ${when}`, SORE_FELT),
        ask(`Do you ${not}think my ${body} ${bodyIs} ${feel} ${when}`, SORE_FELT),
        ask(`Should my ${body} ${not}feel ${feel} ${when}`, SORE_FELT),
      ];
    }
    if (feel) {
      return [
        ask(`Are you ${not}${feel} ${when}`, FELT),
        ask(`Do I ${not}look ${feel} ${when}`, FELT),
        ask(`Am I ${not}${feel} ${when}`, FELT),
      ];
    }
    if (body || pain) {
      const sore = pain && body ? `my ${body} ${pain}` : pain ? `the ${pain}` : `my ${body}`;
      const soreLong = pain && body ? `the ${pain} in my ${body}` : sore;
      return [
        ask(`Can you ${not}help with ${sore} ${when}`, SORE),
        ask(`Will ${soreLong} ${not}get better ${when}`, SORE),
        ask(`Should I ${not}worry about ${soreLong} ${when}`, SORE),
      ];
    }
    return [
      ask(`Can we ${not}talk about it ${when}`),
      ask(`Is it ${not}${when || "time"}`),
      ask(neg ? `What does not happen ${when}` : `What happens ${when}`),
    ];
  }

  const will = neg ? "will not" : "will";
  if (act && who) {
    if (toPerson) {
      return [
        say(`I ${will} ${act} ${who} ${where} ${when} ${about}`),
        say(`${Who} ${will} ${act} me ${where} ${when} ${about}`),
        say(`${Who} ${whoIs} ${not}going to ${act} ${where} ${when} ${about}`),
      ];
    }
    if (bySelf) {
      return [
        say(`I ${will} ${act} ${obj} ${where} with ${who} ${when}`),
        say(`${Who} ${will} ${act} ${obj} ${where} with me ${when}`),
        say(`${Who} and I are ${not}going to ${act} ${obj} ${where} ${when}`),
      ];
    }
    return [
      say(`I ${neg ? "do not think" : "think"} ${who} will ${act} ${obj} ${where} ${when}`),
      say(`${Who} ${will} ${act} ${obj} ${where} ${when}`),
      say(`${Who} ${whoIs} ${not}going to ${act} ${obj} ${where} ${when}`),
    ];
  }
  if (act) {
    const rest = toPerson ? `${where} ${when} ${about}` : `${obj} ${where} ${when}`;
    return [
      say(`I ${will} ${act} ${rest}`),
      say(`I am ${not}going to ${act} ${rest}`),
      say(`I ${neg ? "do not need" : "need"} to ${act} ${rest}`),
    ];
  }
  if (who && obj) {
    const has = many ? (neg ? "do not have" : "have") : neg ? "does not have" : "has";
    return [
      say(`I ${neg ? "do not have" : "have"} ${obj} for ${who} ${at} ${when}`),
      say(`${Who} ${has} ${obj} ${at} ${when}`),
      say(`${cap(theObj)} ${objIs} ${not}for ${who} ${at} ${when}`),
    ];
  }
  if (objFeels) {
    return [
      say(`${cap(theObj)} ${objIs} ${not}${feel} ${at} ${when}`, FELT),
      say(`I ${neg ? "do not think" : "think"} ${theObj} ${objIs} ${feel} ${at} ${when}`, FELT),
      say(`I am ${not}${feel} and I have ${obj} ${at} ${when}`, FELT),
    ];
  }
  if (obj) {
    return [
      say(`I ${neg ? "do not have" : "have"} ${obj} ${at} ${when}`),
      say(`${cap(theObj)} ${objIs} ${not}here ${at} ${when}`),
      say(`I ${neg ? "cannot" : "can"} see ${theObj} ${at} ${when}`),
    ];
  }
  if (who && feel) {
    return [
      say(`${Who} ${whoIs} ${not}${feel} ${at} ${when}`, FELT),
      say(`I am ${not}${feel}, tell ${who} ${at} ${when}`, FELT),
      say(`${Who} and I are ${not}${feel} ${at} ${when}`, FELT),
    ];
  }
  if (who) {
    return [
      say(`${Who} ${whoIs} ${not}here ${at} ${when}`),
      say(`I ${neg ? "do not miss" : "miss"} ${who} ${at} ${when}`),
      say(`I am ${not}thinking about ${who} ${at} ${when}`),
    ];
  }
  if (to) {
    return [say(`I ${will} go ${to} ${when}`), say(`I am ${not}${at} ${when}`), say(`We are ${not}going ${to} ${when}`)];
  }
  if (body && feel && !pain) {
    return [
      say(`My ${body} ${bodyIs} ${not}${feel} ${when}`, SORE_FELT),
      say(`I ${neg ? "do not have" : "have"} a ${feel} ${body} ${when}`, SORE_FELT),
      say(`I ${neg ? "do not think" : "think"} my ${body} ${bodyIs} ${feel} ${when}`, SORE_FELT),
    ];
  }
  if (feel) {
    return [
      say(`I am ${not}${feel} ${when}`, FELT),
      say(`I ${neg ? "do not feel" : "feel"} ${feel} ${when}`, FELT),
      say(`I am ${not}feeling ${feel} ${when}`, FELT),
    ];
  }
  if (body && pain) {
    return [
      say(`I ${neg ? "have no" : "have"} ${pain} in my ${body} ${when}`, SORE),
      say(`The ${pain} ${neg ? "is not" : "is"} in my ${body} ${when}`, SORE),
      say(`There ${neg ? "is no" : "is"} ${pain} in my ${body} ${when}`, SORE),
    ];
  }
  if (pain) {
    return [
      say(`I ${neg ? "have no" : "have"} ${pain} ${when}`, SORE),
      say(`The ${pain} ${neg ? "is not" : "is"} bad ${when}`, SORE),
      say(`There ${neg ? "is no" : "is"} ${pain} ${when}`, SORE),
    ];
  }
  if (body) {
    return [
      say(`It ${neg ? "is not" : "is"} my ${body} ${when}`, SORE),
      say(`My ${body} ${neg ? "does not feel" : "feels"} wrong ${when}`, SORE),
      say(`Something ${neg ? "is not" : "is"} wrong with my ${body} ${when}`, SORE),
    ];
  }
  return [
    say(`It ${neg ? "is not" : "is"} ${when || "time"}`),
    say(`I ${neg ? "do not mean" : "mean"} ${when || "this"}`),
    say(`I am ${not}thinking about ${when || "it"}`),
  ];
}

type TailStyle = "about" | "about-long" | "comma" | "apart";

/** The body, pain and feeling words the frame did not use, as the reason that follows it. */
function reasonTail(p: Parts, took: readonly Took[], style: TailStyle, hurts: boolean): string {
  const body = took.includes("body") ? "" : joinAnd(p.body);
  const pain = took.includes("pains") ? "" : joinAnd(p.pains);
  const feel = took.includes("feelings") ? "" : joinAnd(p.feelings);
  if (hurts && body) {
    return [`because my ${body} hurts`, feel ? `I am ${feel}` : ""].filter(Boolean).join(" and ");
  }
  if (style === "about" || style === "about-long") {
    const sore =
      pain && body
        ? style === "about"
          ? `about my ${body} ${pain}`
          : `about the ${pain} in my ${body}`
        : pain
          ? `about the ${pain}`
          : body
            ? `for my ${body}`
            : "";
    return [sore, feel ? `because I am ${feel}` : ""].filter(Boolean).join(" and ");
  }
  const sore = pain && body ? `I have ${pain} in my ${body}` : pain ? `I have ${pain}` : body ? `it is my ${body}` : "";
  return [sore, feel ? `I am ${feel}` : ""].filter(Boolean).join(" and ");
}

type Slip = "clock" | "forgot" | "day" | "hurts" | null;

/** Which of the four fixed mistakes this request gets. Only ever on a first try. */
function slipFor(input: SentenceInput, p: Parts): Slip {
  if (input.attempt !== 1) return null;
  if (input.not) return input.slot === 0 ? "forgot" : null;
  const lower = (words: readonly string[]) => words.map((word) => word.toLowerCase());
  if (
    input.intent === "want" &&
    input.slot === 1 &&
    p.times.length > 0 &&
    lower(p.actions).some((verb) => APPOINTMENT_VERBS.has(verb))
  ) {
    return "clock";
  }
  if (input.intent === "ask" && input.slot === 2 && p.people.length > 0 && p.times.length === 0) return "day";
  if (input.intent === "tell" && input.slot === 2 && p.body.length > 0 && lower(p.pains).includes("pain")) return "hurts";
  return null;
}

const tidy = (text: string) =>
  text
    .replace(/\s+/g, " ")
    .replace(/\s+([,.?!])/g, "$1")
    .trim();

const holds = (text: string, word: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu").test(text);

/** One sentence for one option, from the words and the intent. */
export function sentenceFor(input: SentenceInput): string {
  const slot = Math.min(2, Math.max(0, Math.trunc(input.slot)));
  const p = sortWords(input.words);
  const slip = slipFor(input, p);
  const neg = input.not && slip !== "forgot";

  let when = p.times.map(timePhrase).join(" ");
  if (slip === "clock") when = `${when} at 5 pm`;
  if (slip === "day") when = "on Sunday";

  let frame = frames(p, input.intent, neg, when)[slot]!;
  const hurts = slip === "hurts";
  // The frame itself was about the pain: say it with "hurts" instead.
  if (hurts && frame.took.includes("pains")) frame = say(`My ${joinAnd(p.body)} hurts ${when}`, SORE);

  const style: TailStyle =
    slot === 0
      ? "about"
      : slot === 1
        ? frame.question
          ? "apart"
          : "comma"
        : input.intent === "want" && frame.question
          ? "apart"
          : "about-long";
  const tail = reasonTail(p, frame.took, hurts ? "about" : style, hurts);
  const mark = frame.question ? "?" : ".";
  let text = tidy(frame.text);
  if (!tail) text = `${text}${mark}`;
  else if (style === "apart" && !hurts) text = `${text}${mark} ${cap(tail)}.`;
  else if (style === "comma" && !hurts) text = `${text}, ${tail}${mark}`;
  else text = `${text} ${tail}${mark}`;

  // A careful writer reads the words back: any that found no place in the frame is added at the end.
  const left = input.words.filter((word) => !holds(text, word) && !(hurts && PAINS.has(word.toLowerCase())));
  if (left.length > 0) text = `${text.slice(0, -1)}, and ${joinAnd(left)}${text.slice(-1)}`;
  return cap(tidy(text));
}

function isSentenceInput(value: unknown): value is SentenceInput {
  const input = value as Partial<SentenceInput> | null;
  return (
    typeof input === "object" &&
    input !== null &&
    Array.isArray(input.words) &&
    input.words.every((word) => typeof word === "string") &&
    (input.intent === "tell" || input.intent === "ask" || input.intent === "want") &&
    typeof input.slot === "number" &&
    typeof input.attempt === "number"
  );
}

export const brain: ScriptedBrain = {
  task(request) {
    if (request.task !== "sentence" || !isSentenceInput(request.input)) {
      throw new Error(`No scripted reply for "${request.task}".`);
    }
    return sentenceFor(request.input);
  },
};
