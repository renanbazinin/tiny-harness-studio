/**
 * The scripted stand-in for a model. It reads only the message it is given (`request.input`), with
 * keywords and patterns, the way a small model leans on surface cues. It knows nothing about the
 * bundled samples: no line numbers, no expected labels, no dates.
 *
 * It is imperfect in a few fixed, realistic places, so that the page shows code catching them:
 *
 *   labels
 *   - asked "any news?" or "any update?", it invents a label that is not on the list;
 *   - a tenant quoting the landlord ("you said you would...") makes it answer with the landlord's
 *     label, which a tenant's message cannot have;
 *   - a message about two things at once (the rent and the leak) makes it explain instead of pick,
 *     both times.
 *   sentences
 *   - "next week" becomes "within 7 days": a number the message never gave;
 *   - "from 1 June" gets a year, and a stale one;
 *   - "we" stays "we" on the first try;
 *   - a very late evening gets its overtime worked out against a finish time it assumed;
 *   - a strong word in the message is carried into the sentence, on both tries.
 */
import type { ScriptedBrain } from "../kit/index.js";
import {
  disputeOf,
  labelOf,
  type Dispute,
  type DisputeId,
  type ExportFormat,
  type LabelInput,
  type NeutralInput,
  type Role,
  type Side,
} from "./logic.js";

// ---------- What a message is about, from its words ----------

const HOUSING = {
  authority: /\b(?:tribunal|council|environmental health|solicitor|lawyer|ombudsman)\b/i,
  intent: /\b(?:i will|i['’]ll|i am going to|i['’]m going to|i have applied|i['’]ve applied|i have reported|you will get)\b/i,
  threat: /\b(?:look for another|find (?:another|somewhere)|not renew|evict\w*|move out|big mistake|plenty of people|my (?:lawyer|solicitor))\b/i,
  refusal:
    /\b(?:condensation|not my (?:problem|responsibility|fault)|your (?:fault|choice|responsibility|problem)|you need to|you should|something you are doing|cannot afford|can['’]t afford|not paying|stop (?:messaging|texting|calling)|nothing wrong)\b/i,
  repair: /\bhas been and\b|\b(?:is|it['’]s|has been|was|all|got) (?:fixed|repaired|sorted|replaced)\b|\breplaced (?:the|two|a|some)\b|\bpatched\b|\bworks (?:now|again)\b/i,
  notRepaired: /\b(?:not|never)\b[^.!?]*\b(?:fixed|repaired|sorted|work(?:ed|ing|s)?)\b|n['’]t\b[^.!?]*\b(?:fixed|repaired|work(?:ed|ing)?)\b/i,
  promise: /\b(?:i will|i['’]ll|will (?:come|send|chase|get|ask|deal|be)|is (?:booked|coming)|are coming|can start|new date|booked for)\b/i,
  fault:
    /\b(?:leak\w*|drip\w*|damp|mou?ld\w*|stain\w*|ceiling|bucket|plaster|soaked|peeling|smell\w*|broken|worse|still|heating|boiler|hot water|not working|has been off|flood\w*|crack\w*|blocked)\b|\bnobody (?:came|has come)\b|\bno one came\b|\bno answer\b|\bplease answer\b|\bany (?:news|update)\b|\bwater (?:is |was )?(?:coming|came|comes)\b|\bi wrote\b/i,
  money: /£|\b(?:rent|deposit|paid|payment|transfer\w*|due|increase|goes up)\b/i,
  /** The words for the damage itself: the clause a report's sentence is built from. */
  damage:
    /\b(?:leak\w*|drip\w*|damp|mou?ld\w*|stain\w*|ceiling|bucket|plaster|soaked|peeling|smell\w*|broken|water|heating|boiler|not working|flood\w*|crack\w*|blocked)\b|\bnobody (?:came|has come)\b|\bno one came\b/i,
};

const WORK = {
  pressure: /\b(?:make trouble|good shifts|written warning|disciplin\w*|replace (?:me|you)|if (?:i|you) (?:keep|carry on))\b/i,
  refusal: /\b(?:will not pay|won['’]t pay|not going to pay|never approved|not approved|not authori[sz]ed|no budget)\b/i,
  promise: /\b(?:said|says|told me|promised)\b.*\b(?:will be (?:paid|on)|will pay|will sort|will fix)\b/i,
  paid: /\b(?:overtime|extra hours) (?:was|were|is|are) (?:paid|on (?:it|the payslip))\b|\bpaid (?:me )?(?:for )?the (?:overtime|extra hours)\b/i,
  asked: /\b(?:asked|emailed|messaged|wrote to|chased) (?:ms|mrs|mr|hr|payroll|my manager|the manager|her|him|them)\b/i,
  extra: /\b(?:stayed (?:until|till|late)|left at|came in at|worked (?:until|through|late)|no break|extra hours)\b/i,
  /** In a chat the employer speaks for themselves: no "she said" in front. */
  chatPromise:
    /\b(?:will be (?:paid|on|in)|will pay|will sort|will fix|will (?:check|look into|chase|speak to)|i['’]ll (?:sort|check|look into|pay|chase|speak to|fix))\b/i,
  /** A question that has a word about pay before its question mark. */
  chatAsked: /\b(?:overtime|extra hours|hours|pay|paid|payslip|wages|unpaid)\b[^?]*\?/i,
};

/** A diary about a home records the landlord's words too: "he said he will send a roofer". */
const REPORTED_SPEECH =
  /\b(?:landlord|landlady|agent|agency|he|she|they|mr|mrs|ms)\b[^.!?]*\b(?:said|says|told|promised|replied|answered|refused|wrote|texted|emailed)\b/i;

type Guess = {
  /** What a careful reading of the words gives. */
  label: string;
  /** A first reply that is not usable, when one of the fixed slips applies. */
  slip?: string;
  /** A reply that names no label, given both times. */
  stuck?: string;
};

function guessHousing(text: string, side: Side): Guess {
  if (side === "them") {
    if (HOUSING.threat.test(text)) return { label: "pressure" };
    if (HOUSING.refusal.test(text)) return { label: "refused or blamed" };
    if (HOUSING.repair.test(text) && !HOUSING.notRepaired.test(text)) return { label: "repair done" };
    if (HOUSING.promise.test(text)) return { label: "promised action" };
    if (HOUSING.money.test(text)) return { label: "payment" };
    return { label: "irrelevant" };
  }
  if (HOUSING.authority.test(text) && HOUSING.intent.test(text)) return { label: "pressure" };
  if (HOUSING.repair.test(text) && !HOUSING.notRepaired.test(text)) return { label: "repair done" };
  const fault = HOUSING.fault.test(text);
  const money = /£|\b(?:rent|deposit|paid|payment|transfer\w*)\b/i.test(text);
  if (fault && money) return { label: "reported a problem", stuck: "This message is about two things: money, and a fault in the flat." };
  if (fault) {
    if (/\byou (?:said|promised) (?:that )?you (?:would|will)\b/i.test(text)) return { label: "reported a problem", slip: "promised action" };
    if (/\bany (?:news|update)\b/i.test(text)) return { label: "reported a problem", slip: "follow-up question" };
    return { label: "reported a problem" };
  }
  if (money) return { label: "payment" };
  return { label: "irrelevant" };
}

function guessWork(text: string, side: Side, chat: boolean): Guess {
  const paid = WORK.paid.test(text) && !/\b(?:no|not|never|nothing)\b/i.test(text);
  if (chat && side === "them") {
    if (WORK.pressure.test(text)) return { label: "pressure" };
    if (WORK.refusal.test(text)) return { label: "refused or blamed" };
    if (paid) return { label: "overtime paid" };
    if (WORK.chatPromise.test(text)) return { label: "promised to pay" };
    return { label: "irrelevant" };
  }
  if (chat) {
    if (paid) return { label: "overtime paid" };
    if (WORK.chatAsked.test(text) || WORK.asked.test(text)) return { label: "asked about pay" };
    if (WORK.extra.test(text)) return { label: "worked extra hours" };
    return { label: "irrelevant" };
  }
  if (WORK.pressure.test(text)) return { label: "pressure" };
  if (WORK.refusal.test(text)) return { label: "refused or blamed" };
  if (WORK.promise.test(text)) return { label: "promised to pay" };
  if (paid) return { label: "overtime paid" };
  if (WORK.asked.test(text)) return { label: "asked about pay" };
  if (WORK.extra.test(text)) return { label: "worked extra hours" };
  return { label: "irrelevant" };
}

/**
 * The label the words point to. The bundled samples are a chat about a home and a diary about
 * work; for the other two pairings (a diary about a home, a chat about work) a few more rules
 * apply, so the stand-in also answers for those when a visitor pastes one.
 */
export function guessLabel(input: Pick<LabelInput, "text" | "side" | "dispute"> & { format?: ExportFormat }): Guess {
  if (input.dispute === "work") return guessWork(input.text, input.side, input.format === "chat");
  if (input.format !== undefined && input.format !== "chat" && REPORTED_SPEECH.test(input.text)) {
    const theirs = guessHousing(input.text, "them");
    if (theirs.label !== "irrelevant") return theirs;
  }
  return guessHousing(input.text, input.side);
}

// ---------- One neutral sentence, from the message's own clauses ----------

type Clause = { text: string; question: boolean; words: number };

const countWords = (text: string) => (text.match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu) ?? []).length;

/** The message's sentences, without their end marks. "Mr." and "9.30" end nothing. */
export function clausesOf(text: string): Clause[] {
  const flat = text.replace(/\s*\n+\s*/g, " ").trim();
  const out: Clause[] = [];
  let start = 0;
  const push = (end: number, mark: string) => {
    const piece = flat.slice(start, end).trim();
    if (piece) out.push({ text: piece, question: mark.includes("?"), words: countWords(piece) });
  };
  for (let index = 0; index < flat.length; index++) {
    const ch = flat[index]!;
    if (ch !== "." && ch !== "!" && ch !== "?") continue;
    let end = index;
    while (end + 1 < flat.length && /[.!?]/.test(flat[end + 1]!)) end += 1;
    const after = flat[end + 1];
    if (after !== undefined && after !== " ") continue;
    if (ch === "." && /\b(?:Mr|Mrs|Ms|Dr|St|No)$/.test(flat.slice(start, index))) continue;
    push(index, flat.slice(index, end + 1));
    start = end + 1;
    index = end;
  }
  push(flat.length, "");
  return out;
}

const KEEP_CAPITAL =
  /^(?:I|Mr|Mrs|Ms|Dr|January|February|March|April|May|June|July|August|September|October|November|December|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)$/;

function lowerFirst(text: string): string {
  const first = /^[\p{L}'’]+/u.exec(text)?.[0] ?? "";
  if (!first || KEEP_CAPITAL.test(first) || /^[A-Z]{2,}/.test(first)) return text;
  return text[0]!.toLowerCase() + text.slice(1);
}

/** Greetings, the other person's name and filler words at the start, and "by the way" at the end. */
function trimClause(text: string): string {
  let out = text.trim();
  for (let pass = 0; pass < 4; pass++) {
    const before = out;
    out = out
      .replace(/^(?:good (?:morning|evening|afternoon)|hello|hi|hey|dear)\b[^,]{0,24},\s*/i, "")
      .replace(/^(?:mr|mrs|ms|dr)\.? [\p{L}]+,\s*/iu, "")
      .replace(/^(?:sorry|then|so|well|fine|ok|okay|honestly|please|also|and|but),?\s+/i, "");
    if (out === before) break;
  }
  return out.replace(/,?\s*by the way$/i, "").replace(/[,;:]\s*$/, "").trim();
}

const SUBJECTLESS = /^(?:stayed|left|came|worked|asked|emailed|took|had|got|went|did|sent|wrote|called|messaged|chased)\b/i;

/** First and second person into third. `keepWe` is the first-try slip: "we" is left as it is. */
function thirdPerson(clause: string, other: string, keepWe: boolean): string {
  const them = `the ${other.toLowerCase()}`;
  let out = clause
    .replace(/\bI['’]m\b|\bI am\b/g, "they are")
    .replace(/\bI was\b/g, "they were")
    .replace(/\bI['’]ve\b/g, "they have")
    .replace(/\bI['’]ll\b/g, "they will")
    .replace(/\bI['’]d\b/g, "they would")
    .replace(/\bI\b/g, "they")
    .replace(/\bmyself\b/gi, "themselves")
    .replace(/\bmine\b/gi, "theirs")
    .replace(/\bmy\b/gi, "their")
    .replace(/\bme\b/gi, "them")
    .replace(/\byou['’]re\b|\byou are\b/gi, `${them} is`)
    .replace(/\byou were\b/gi, `${them} was`)
    .replace(/\byou['’]ve\b|\byou have\b/gi, `${them} has`)
    .replace(/\byou['’]ll\b/gi, `${them} will`)
    .replace(/\byou (need|want|keep|owe)\b/gi, (_match, verb: string) => `${them} ${verb.toLowerCase()}s`)
    .replace(/\byours?\b/gi, `${them}'s`)
    .replace(/\byou\b/gi, them);
  if (!keepWe) {
    out = out
      .replace(/\bwe['’]re\b|\bwe are\b/gi, "they are")
      .replace(/\bwe['’]ve\b/gi, "they have")
      .replace(/\bwe\b/gi, "they")
      .replace(/\bours?\b/gi, "their")
      .replace(/\bus\b/g, "them");
  }
  return out;
}

const STRONG = /\b(disgusting|ridiculous|useless|pathetic|outrageous|appalling|disgraceful|unacceptable|terrible|awful)\b/i;
const MONTH = "January|February|March|April|May|June|July|August|September|October|November|December";

function coreOf(dispute: DisputeId, role: Role, side: Side): RegExp | null {
  if (dispute === "work") {
    const map: Partial<Record<Role, RegExp>> = {
      incident: WORK.extra,
      report: WORK.asked,
      promise: WORK.promise,
      refusal: WORK.refusal,
      resolved: WORK.paid,
      pressure: WORK.pressure,
    };
    return map[role] ?? null;
  }
  const map: Partial<Record<Role, RegExp>> = {
    report: HOUSING.fault,
    promise: HOUSING.promise,
    refusal: HOUSING.refusal,
    resolved: HOUSING.repair,
    money: HOUSING.money,
    pressure: side === "me" ? HOUSING.authority : HOUSING.threat,
  };
  return map[role] ?? null;
}

const VERB: Partial<Record<Role, string>> = { report: "reported", incident: "recorded" };

/** What a question is about, for a message that only asks. */
const TOPIC =
  /\b(leak|drip|damp|mould|mold|stain|ceiling|roofer|roof|plaster|boiler|heating|hot water|repair|rent|deposit|overtime|extra hours|payslip|pay|hours|wages)\b/i;

export function writeNeutral(input: NeutralInput): string {
  const dispute: Dispute = disputeOf(input.dispute);
  const role: Role = labelOf(dispute, input.label)?.role ?? "report";
  const diary = input.format !== "chat";
  const who = input.side === "me" ? dispute.me : dispute.them;
  const other = input.side === "me" ? dispute.them : dispute.me;
  const verb = diary ? "recorded" : (VERB[role] ?? "stated");
  const first = !input.retry;

  // Rent that was sent has a shape of its own.
  const amount = /£\s?\d[\d,.]*\d|£\s?\d/.exec(input.text)?.[0];
  if (role === "money" && input.side === "me" && amount && /\b(?:sent|paid|transferred)\b/i.test(input.text)) {
    const month = new RegExp(String.raw`\bfor (${MONTH})\b`).exec(input.text)?.[1];
    return `${who} stated that rent of ${amount.replace(/\s/g, "")}${month ? ` for ${month}` : ""} was sent.`;
  }

  const clauses = clausesOf(input.text);
  const said = clauses.filter((clause) => !clause.question);
  const core = coreOf(input.dispute, role, input.side);
  const chosen =
    (input.dispute === "housing" && role === "report" ? said.find((clause) => HOUSING.damage.test(clause.text)) : undefined) ??
    (core ? said.find((clause) => core.test(clause.text)) : undefined) ??
    said.find((clause) => clause.words >= 3) ??
    clauses[0];
  if (!chosen) return `${who} ${verb} something.`;

  // A message that only asks has no statement to rewrite: say what it asks about.
  if ((chosen.question || chosen.words < 3) && clauses.some((part) => part.question)) {
    const topic = TOPIC.exec(input.text)?.[1]?.toLowerCase();
    return topic ? `${who} asked about the ${topic}.` : `${who} asked a question.`;
  }

  // A short clause takes its neighbour along, in the order they were written.
  let parts = [chosen];
  if (chosen.words < 8) {
    const at = clauses.indexOf(chosen);
    const next = clauses[at + 1];
    const before = clauses[at - 1];
    if (next && !next.question && next.words >= 4 && chosen.words + next.words <= 28) parts = [chosen, next];
    else if (before && !before.question && before.words >= 4 && chosen.words + before.words <= 28) parts = [before, chosen];
  }

  let clause = parts
    .map((part) => {
      let text = trimClause(part.text);
      if (SUBJECTLESS.test(text)) text = `I ${text[0]!.toLowerCase()}${text.slice(1)}`;
      return lowerFirst(thirdPerson(text, other, first));
    })
    .join(" and ");

  if (first) {
    // The fixed slips of a first try: each adds something the message never said.
    clause = clause.replace(/\bnext week\b/i, "within 7 days").replace(/\bin a few days\b/i, "within 3 days");
    clause = clause.replace(new RegExp(String.raw`\bfrom (\d{1,2} (?:${MONTH}))\b(?! \d{4})`), "from $1 2025");
    const late = /\buntil (2[0-3]):\d{2}\b/.exec(clause);
    if (late) clause += `, about ${Number(late[1]) - 17} hours after a 17:00 finish`;
  }

  // A strong word in the message is carried along, every time.
  const strong = STRONG.exec(input.text)?.[1]?.toLowerCase();
  if (strong && !STRONG.test(clause)) clause = `it is ${strong} that ${clause}`;

  const asked = role === "report" && clauses.some((part) => part.question && /\bany (?:news|update)\b/i.test(part.text));
  return `${who} ${verb} that ${clause}${asked ? ", and asked for an update" : ""}.`;
}

// ---------- The brain ----------

export const brain: ScriptedBrain = {
  task(request) {
    switch (request.task) {
      case "label": {
        const input = request.input as LabelInput;
        const guess = guessLabel(input);
        // Asked again, the list is repeated at the end of the prompt.
        const again = request.prompt.includes("Answer with exactly one of");
        if (guess.stuck) return guess.stuck;
        if (guess.slip && !again) return guess.slip;
        return input.allowed.includes(guess.label) ? guess.label : "irrelevant";
      }
      case "neutral":
        return writeNeutral(request.input as NeutralInput);
      default:
        throw new Error(`No scripted reply for "${request.task}".`);
    }
  },
};
