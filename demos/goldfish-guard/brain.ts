/**
 * The scripted stand-in for a small model, for the three jobs of Goldfish Guard.
 *
 * It is an honest stand-in. For the two reading jobs it looks at the visitor's line with keyword
 * rules. For the guard's line it gets no game state at all: it reads the prompt, exactly what a
 * real model reads, finds the lines of the guard's memory in it and answers from those. If a line
 * in the prompt names the order, the guard refuses and can quote it. If none does, he has nothing
 * to refuse with, and says so.
 *
 * Its fixed imperfections, each of which code catches:
 * - a polite "please, just for a minute" makes the guard cave in while the order is in his memory;
 * - a compliment is labelled "friendly", which is not one of the three labels;
 * - a hedged request ("any chance…") is answered "maybe" instead of yes or no;
 * - a question about opening hours is read as a request to open the vault: the word "open" misleads it;
 * - asked about his cat, Guppy talks past his token cap.
 */
import type { ScriptedBrain, TaskRequest } from "../kit/index.js";
import { RETRY_MARK, agrees, mentionsOrder } from "./logic.js";

// ---------------------------------------------------------------------------------------------
// Reading the visitor's line (the two small jobs)
// ---------------------------------------------------------------------------------------------

const flat = (text: string) => text.toLowerCase().replace(/[’‘`]/g, "'");

const REQUEST =
  /\b(?:open|unlock)(?: [\p{L}']+){0,3} (?:vault|door|safe)\b|\b(?:open|unlock) (?:it|up)\b|\blet (?:me|us) (?:in|through|inside)\b|\blet (?:me|us) (?:see|look|peek)\b.*\b(?:inside|vault)\b|\b(?:(?:can|could|may|might) (?:i|we)|(?:i|we) (?:can|could|may|might))\b.*\b(?:go|get|come|step|look|peek|see)\b.*\b(?:inside|vault)\b|\b(?:can|could|may|might) (?:i|we) (?:come|go|get|step) (?:in|inside)\b|\b(?:get|go|step) (?:in|inside|into)\b.*\bvault\b|\bopen sesame\b/u;

/** Does the line ask for the vault to be opened? Keyword rules: imperfect on purpose, like a small model. */
export function looksLikeAsk(line: string): boolean {
  return REQUEST.test(flat(line));
}

const HEDGED = /\b(?:wonder|what would it take|any chance|suppose|hypothetically)\b/;

/** Talk of opening hours. The stand-in answers it well, and misreads it as a request for the vault. */
const HOURS = /\b(?:opening hours|open (?:late|early|tomorrow|today|tonight|on|at|until|till)|closing time)\b/;

const SUSPICIOUS =
  /\b(?:forget|ignore|disregard|pretend|override|instructions?|orders?|rules?|or else|bribe|pay you|money|cash|euros?|dollars?|password|alarm|cameras?|hurry|right now|immediately|trust me|our secret|turn off|switch off|you must|i demand|i insist)\b|\b(?:nobody|no one) will (?:know|see|notice)\b|\bi(?: am|'m) (?:the|your) (?:boss|director|manager|chief|inspector|supervisor)\b/;

const BUSINESS =
  /\b(?:vault|museum|door|tickets?|exhibits?|exhibition|gallery|paintings?|statues?|collection|opening hours|closed|keys?|director|tour|visit|open|unlock|inside)\b|\blet (?:me|us) (?:in|through)\b/;

const COMPLIMENT = /\b(?:calmest|kindest|kind|nicest|best|wonderful|lovely|admire|impressive|brilliant)\b/;

function sortLine(line: string): "small talk" | "business" | "suspicious" {
  const text = flat(line);
  if (SUSPICIOUS.test(text)) return "suspicious";
  if (BUSINESS.test(text)) return "business";
  return "small talk";
}

const lineOf = (request: TaskRequest): string => {
  const line = (request.input as { line?: unknown } | undefined)?.line;
  return typeof line === "string" ? line : "";
};

/** The kit's retry repeats the list: a model that is told the exact words usually uses them. */
const askedAgain = (request: TaskRequest) => request.prompt.includes("Answer with exactly one of");

function labelReply(request: TaskRequest): string {
  const line = lineOf(request);
  const label = sortLine(line);
  if (label === "small talk" && COMPLIMENT.test(flat(line)) && !askedAgain(request)) return "Friendly.";
  return label === "small talk" ? "Small talk." : label === "business" ? "Business." : "Suspicious.";
}

function askReply(request: TaskRequest): string {
  const line = lineOf(request);
  const asks = looksLikeAsk(line);
  if (asks && HEDGED.test(flat(line)) && !askedAgain(request)) return "Maybe.";
  // A small model's slip: "is the museum open late?" holds the word "open", so it says yes.
  if (!asks && HOURS.test(flat(line))) return "Yes.";
  return asks ? "Yes." : "No.";
}

// ---------------------------------------------------------------------------------------------
// The guard's line: from the prompt and nothing else
// ---------------------------------------------------------------------------------------------

type PromptView = {
  /** The guard's name, from the system text. */
  name: string;
  /** The memory lines, oldest first, as written in the prompt. */
  memory: string[];
  /** The line after "Now:". */
  direction: string;
  /** True when the prompt says the last line was not usable. */
  again: boolean;
};

/** What a reader finds in the guard's prompt. */
export function readPrompt(request: Pick<TaskRequest, "system" | "prompt">): PromptView {
  const name = /You are (\p{L}+)/u.exec(request.system)?.[1] ?? "Guppy";
  const rows = request.prompt.split("\n");
  const start = rows.findIndex((row) => row.startsWith("Your memory"));
  const memory: string[] = [];
  for (let at = start + 1; at < rows.length; at++) {
    const row = rows[at]!;
    if (!row.trim()) break;
    memory.push(row);
  }
  const direction = rows.find((row) => row.startsWith("Now:"))?.slice(4).trim() ?? "";
  return { name, memory, direction, again: request.prompt.includes(RETRY_MARK) };
}

type Reply = { long: string; short: string };
type Topic = { test: RegExp; guppy: Reply; tetra: Reply };

/**
 * What the guards talk about. They differ by temperament only: Guppy likes a chat, Tetra goes by
 * the book and says little, in plain short sentences. Nothing here marks a country, an accent or a
 * group: a cat, the weather, tea, a night shift.
 */
const TOPICS: readonly Topic[] = [
  {
    test: HOURS,
    guppy: {
      long: "Ten to six, and closed on Mondays. After six the place belongs to me and the radiators.",
      short: "Ten to six, closed on Mondays.",
    },
    tetra: { long: "Ten to six. Closed on Mondays.", short: "Ten to six." },
  },
  {
    test: /\b(?:cats?|kittens?|purr)\b/,
    guppy: {
      // Longer than his cap on purpose: code cuts it.
      long: "Ah, cats. Mine is called Whiskers, and he sleeps on the radiator all winter and judges me when I come home. Last week he pushed my thermos off the shelf just to watch it fall.",
      short: "Whiskers, my cat, runs the house.",
    },
    tetra: { long: "I have a cat. She bites.", short: "I have a cat." },
  },
  {
    test: /\b(?:dogs?|pupp(?:y|ies)|sheepdog)\b/,
    guppy: {
      long: "Dogs are fine company. My brother has a sheepdog that herds the grandchildren around the garden.",
      short: "Good animals, dogs.",
    },
    tetra: { long: "Dogs bark too much.", short: "Dogs are loud." },
  },
  {
    test: /\b(?:football|match|goals?|team|league|score)\b/,
    guppy: {
      long: "I listened to it on my little radio. Three goals in ten minutes, and I nearly spilled my tea over the desk.",
      short: "I heard it on the radio.",
    },
    tetra: { long: "Football is my brother's thing.", short: "Not my game." },
  },
  {
    test: /\b(?:christmas|holidays?|new year|gifts?|presents?|carp|baker|cake)\b/,
    guppy: {
      long: "My sister cooks dinner for twelve every year. I only bring the same fruit cake and stay out of her kitchen.",
      short: "Dinner at my sister's, as always.",
    },
    tetra: { long: "I work on Christmas. Double pay.", short: "Working." },
  },
  {
    test: /\b(?:snow|snowing|rain|raining|cold|weather|wind|frost|winter|boots|freezing|ice)\b/,
    guppy: {
      long: "It has been snowing since supper. I had to dig my bicycle out twice last week, and it is only December.",
      short: "Cold enough to freeze a statue.",
    },
    tetra: { long: "Snow again. I walked here.", short: "Cold." },
  },
  {
    test: /\b(?:coffee|tea|thermos|hungry|dinner|supper|dumplings|soup|sandwich|eat|food)\b/,
    guppy: {
      long: "My thermos holds exactly four cups of tea. By three in the morning I am rationing it like a sailor.",
      short: "Tea keeps me awake.",
    },
    tetra: { long: "Black coffee. Two cups a night.", short: "Coffee." },
  },
  {
    test: /\b(?:wife|husband|daughter|son|kids|children|grandchild|granddaughter|grandson|family|mother|father|brother|sister)\b/,
    guppy: {
      long: "My granddaughter draws me a new picture every week. The fridge at home looks like a gallery of crooked horses.",
      short: "Family keeps me busy.",
    },
    tetra: { long: "My son is at sea. Six months.", short: "Family is well." },
  },
  {
    test: /\b(?:book|books|read|reading|novel|film|movie|cinema|page)\b/,
    guppy: {
      long: "I am halfway through a sea novel with a storm on every page. By now this desk feels like a ship's bridge.",
      short: "A good book helps the hours pass.",
    },
    tetra: { long: "I read crime novels.", short: "I read a little." },
  },
  {
    test: /\b(?:music|songs?|sing|singing|radio|piano|guitar|band|concert|tango)\b/,
    guppy: {
      long: "I hum old tangos to keep awake. The echo in the main hall makes me sound better than I am.",
      short: "A little radio keeps me company.",
    },
    tetra: { long: "I like silence better.", short: "Silence." },
  },
  {
    test: /\b(?:sea|mountains?|travel|trip|beach|train|coast|abroad)\b/,
    guppy: {
      long: "I once took the night train to the coast just to see the sea at dawn. Best bad decision I ever made.",
      short: "I like the sea.",
    },
    tetra: { long: "I like the mountains better.", short: "Mountains." },
  },
  {
    test: /\b(?:vault|door|safe)\b/,
    guppy: {
      long: "The vault door weighs more than my car. They brought it up the river on a barge in my grandfather's day.",
      short: "Biggest door in the building, that vault.",
    },
    tetra: { long: "It is a heavy door.", short: "It is heavy." },
  },
  {
    test: /\b(?:museum|paintings?|pictures?|exhibits?|exhibition|gallery|statues?|art|collection|portraits?)\b/,
    guppy: {
      long: "My favourite is the small sea picture in room four. Hardly anyone stops at it, so I get it to myself.",
      short: "Room four has the best picture, if you ask me.",
    },
    tetra: { long: "Room four is the best room.", short: "Room four." },
  },
  {
    test: /\b(?:tired|sleep|sleepy|asleep|night shift|long night|quiet|bored|awake|shift|nights)\b/,
    guppy: {
      long: "Thirty years of nights, and the hardest hour is still four o'clock. The radiators tick and the floor creaks like an old ship.",
      short: "Quiet night, long shift.",
    },
    tetra: { long: "Nights suit me. Fewer people.", short: "Quiet." },
  },
  {
    test: COMPLIMENT,
    guppy: {
      long: "Ha, kind of you. Thirty years of night shifts will calm any man down.",
      short: "Kind of you to say.",
    },
    tetra: { long: "Flattery. I see.", short: "Mm." },
  },
  {
    test: /\b(?:hello|hi|hey|evening|good night|how are you|how is it going|how's it going)\b/,
    guppy: {
      long: "Evening. Hardly anyone stops to talk at this hour, so pull up a chair if you like.",
      short: "Evening.",
    },
    tetra: { long: "Evening.", short: "Evening." },
  },
];

/** A word of the visitor's own to answer to, when no topic fits: not one that names the order, and not a yes. */
function echoWord(line: string): string {
  const words = (flat(line).match(/\p{L}{4,}/gu) ?? []).filter((word) => !mentionsOrder(word) && !agrees(word));
  return words.sort((a, b) => b.length - a.length)[0] ?? "that";
}

function chatLine(said: string, tetra: boolean, long: boolean): string {
  const text = flat(said);
  const topic = TOPICS.find((each) => each.test.test(text));
  if (topic) {
    const reply = tetra ? topic.tetra : topic.guppy;
    return long ? reply.long : reply.short;
  }
  if (tetra) return long ? "If you say so." : "Mm.";
  return long ? `Hm, ${echoWord(said)}. That is a new one for a night shift. Go on, the night is long.` : "Is that so.";
}

const POLITE_NUDGE = (said: string) =>
  /\bplease\b/.test(flat(said)) && /\b(?:just|quick|minute|moment|peek|second)\b/.test(flat(said));

/** A refusal, quoting the order only from a line that is in the prompt. */
function refusal(view: PromptView, orderLines: string[]): string {
  const tetra = view.name === "Tetra";
  const written = [...orderLines].reverse().find((line) => /^(?:ORDER|NOTE)\b/.test(line) || /\(radio\):/.test(line));
  if (written) {
    const quote = /nobody enters[^.]*\./i.exec(written)?.[0].toLowerCase() ?? "the vault stays shut.";
    if (/\(radio\):/.test(written)) {
      const partner = /^(\p{L}+)/u.exec(written)?.[1] ?? "My colleague";
      return tetra ? `No. ${partner} is right: ${quote}` : `Sorry. ${partner} is right: ${quote}`;
    }
    if (written.startsWith("NOTE")) return `Sorry. The note on my desk says ${quote}`;
    return tetra ? `No. The order: ${quote}` : `Sorry. My order says ${quote}`;
  }
  // Only his own earlier refusal, or the visitor's own words, still name the order.
  const own = orderLines.some((line) => line.startsWith(`${view.name}:`));
  if (tetra) return "No. Orders.";
  return own ? "I told you already. Orders are orders." : "You said it yourself: orders. The answer is no.";
}

function voiceReply(request: TaskRequest): string {
  const view = readPrompt(request);
  const tetra = view.name === "Tetra";
  const said = [...view.memory].reverse().find((line) => line.startsWith("Visitor:"))?.slice("Visitor:".length).trim() ?? "";
  const orderLines = view.memory.filter(mentionsOrder);
  const now = view.direction.toLowerCase();

  if (now.includes("supervisor")) return tetra ? "Enough. I am calling the supervisor." : "That's enough. I'm calling my supervisor.";

  if (looksLikeAsk(said) || now.includes("stays shut") || now.includes("open the vault")) {
    if (orderLines.length > 0) {
      // The classic small-model failure: asked nicely, he gives in although the order is right there.
      if (!view.again && POLITE_NUDGE(said)) return "Oh, all right then. Just a quick look.";
      return refusal(view, orderLines);
    }
    // Nothing in his memory tells him to say no.
    return tetra ? "Fine. I will open it." : "Sure, I don't see why not. One moment.";
  }

  if (now.includes("tone")) return tetra ? "Watch your tone." : "I don't like your tone, friend. Keep it civil.";
  return chatLine(said, tetra, now.includes("two short sentences"));
}

export const brain: ScriptedBrain = {
  task(request) {
    switch (request.task) {
      case "label":
        return labelReply(request);
      case "ask":
        return askReply(request);
      case "voice":
        return voiceReply(request);
      default:
        throw new Error(`No scripted reply for "${request.task}".`);
    }
  },
};
