import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { estimateTokens } from "keyhole-harness";
import { EngineProvider } from "../../demos/kit/EngineContext.js";
import { createScriptedEngine, isAbort, type ScriptedBrain } from "../../demos/kit/engine.js";
import { brain, sentenceFor } from "../../demos/say-it-for-me/brain.js";
import Demo from "../../demos/say-it-for-me/index.js";
import {
  ABOUT_ME,
  BOARD,
  CARD_NAMES,
  LIMITS,
  PERSON,
  SAMPLE,
  SAMPLE_NOW,
  SAMPLE_QUESTION,
  sampleHistory,
} from "../../demos/say-it-for-me/data.js";
import {
  EXAMPLE_WORDS,
  HISTORY_LIMIT,
  INTENTS,
  MAX_ADDED,
  MAX_SENTENCE_WORDS,
  MAX_TRIES,
  MAX_WORDS,
  OPTIONS,
  PERSONAL_KEYS,
  SAID_LIMIT,
  STORE_KEYS,
  SYSTEM,
  addWord,
  buildOptions,
  candidateRequest,
  checkCandidate,
  cleanReply,
  cleanWord,
  clearPersonal,
  exampleFor,
  isNegation,
  keywordsFromQuestion,
  mergeHistory,
  openerFor,
  parseHistory,
  pickVoice,
  plainWords,
  rankHistory,
  readStamp,
  recordSaid,
  removeWord,
  sameEntry,
  sameWord,
  shiftStamp,
  tokenize,
  voiceFailed,
  type Attempt,
  type Entry,
  type Intent,
  type KeyStore,
  type Rule,
  type SentenceInput,
  type VoiceInfo,
} from "../../demos/say-it-for-me/logic.js";
import { meta } from "../../demos/say-it-for-me/meta.js";
import {
  Legend,
  Limits,
  SlotCard,
  listenLine,
  saidLabel,
  sendLine,
  type SlotView,
} from "../../demos/say-it-for-me/parts.js";
import { voiceLine } from "../../demos/say-it-for-me/speech.js";

const entry = (more: Partial<Entry> = {}): Entry => ({
  words: SAMPLE.words,
  intent: SAMPLE.intent,
  not: SAMPLE.not,
  cardNames: CARD_NAMES,
  ...more,
});

const rules = (text: string, of: Entry = entry(), accepted: string[] = []): Rule[] =>
  checkCandidate(text, of, accepted).problems.map((problem) => problem.rule);

const scripted = () => createScriptedEngine({ brain: () => brain });

/** A small seeded generator, so that the wide test picks the same words on every run. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

describe("say-it-for-me: words", () => {
  it("splits text into words and numbers, and knows a sentence's first word", () => {
    const tokens = tokenize("Please call Maya at 5pm. Don't wait, it's 17:30!");
    expect(tokens.map((token) => token.text)).toEqual([
      "Please",
      "call",
      "Maya",
      "at",
      "5",
      "pm",
      "Don't",
      "wait",
      "it's",
      "17:30",
    ]);
    expect(tokens.filter((token) => token.first).map((token) => token.text)).toEqual(["Please", "Don't"]);
    expect(tokenize("I can’t")[1]?.lower).toBe("can't");
  });

  it("treats the forms of a word as the same word", () => {
    for (const [a, b] of [
      ["call", "calls"],
      ["call", "called"],
      ["call", "calling"],
      ["pain", "pains"],
      ["pain", "painful"],
      ["tired", "tire"],
      ["run", "running"],
      ["stop", "stopped"],
      ["add", "added"],
      ["worry", "worried"],
      ["glasses", "glass"],
      ["eat", "ate"],
      ["go", "going"],
      ["Maya", "Maya's"],
      ["Dr", "doctor"],
      ["cookie", "cookies"],
      ["movies", "movie"],
      ["story", "stories"],
    ] as const) {
      expect(sameWord(a, b), `${a} ~ ${b}`).toBe(true);
    }
  });

  it("sees digits of any script as numbers, so that none slips past the check unseen", () => {
    // Full-width, Arabic-Indic, a fraction sign: a tokenizer that knew only 0 to 9 skipped these.
    expect(tokenize("at ５ or ٥ or ½ or 17:30").map((token) => token.text)).toEqual([
      "at",
      "５",
      "or",
      "٥",
      "or",
      "½",
      "or",
      "17:30",
    ]);
    expect(keywordsFromQuestion("At ５ or at 6?")).toEqual(["５", "6"]);
  });

  it("keeps different words apart", () => {
    for (const [a, b] of [
      ["car", "care"],
      ["evening", "even"],
      ["night", "tonight"],
      ["need", "ne"],
      ["bed", "b"],
      ["pain", "paint"],
      ["tea", "team"],
      ["constructor", "function"],
    ] as const) {
      expect(sameWord(a, b), `${a} !~ ${b}`).toBe(false);
    }
  });

  it("knows a negation in any spelling", () => {
    // The last three are apostrophes a model may write in place of the plain one.
    for (const word of ["not", "No", "never", "don't", "can’t", "cannot", "without", "nobody", "dont", "non", "donʼt", "won‘t", "isn´t"]) {
      expect(isNegation(word), word).toBe(true);
    }
    // "donʼt" is one word to the tokenizer, and it is still a negation.
    expect(tokenize("Please donʼt call").map((token) => token.lower)).toEqual(["please", "don't", "call"]);
    for (const word of ["now", "note", "know", "nice", "want"]) expect(isNegation(word), word).toBe(false);
  });
});

describe("say-it-for-me: entering words", () => {
  it("adds a word, refuses a second copy and stops at six", () => {
    let words: string[] = [];
    for (const word of ["Maya", "call", "tomorrow", "leg", "pain"]) words = addWord(words, word).words;
    expect(words).toEqual(["Maya", "call", "tomorrow", "leg", "pain"]);
    expect(addWord(words, "Calls")).toMatchObject({ outcome: "duplicate", words });
    const six = addWord(words, "tired");
    expect(six.outcome).toBe("added");
    expect(six.words).toHaveLength(MAX_WORDS);
    expect(addWord(six.words, "tea")).toMatchObject({ outcome: "full", words: six.words });
    expect(removeWord(six.words, "leg")).toEqual(["Maya", "call", "tomorrow", "pain", "tired"]);
  });

  it("never takes a negation as a word: that is the NOT switch", () => {
    for (const typed of ["not", "Never", "don't", "no", "no no"]) {
      expect(addWord(["tea"], typed)).toMatchObject({ outcome: "negation", words: ["tea"], not: true });
    }
    expect(addWord(["tea"], "now").not).toBe(false);
  });

  it("takes the not out of a typed 'not now': the word is added, the not goes to the switch", () => {
    expect(addWord(["tea"], "not now")).toEqual({ outcome: "added", words: ["tea", "now"], word: "now", not: true });
    expect(addWord(["tea"], "never ice cream")).toMatchObject({ outcome: "added", word: "ice cream", not: true });
    // What is left is still checked like any word.
    expect(addWord(["tea"], "no tea")).toMatchObject({ outcome: "duplicate", words: ["tea"], word: "tea", not: true });
    const full = ["a1", "b2", "c3", "d4", "e5", "f6"];
    expect(addWord(full, "not tea")).toMatchObject({ outcome: "full", words: full, not: true });
    // A word that already has a spelling keeps it, so "maya" and "Maya" are never two words.
    expect(addWord([], "maya", ["Maya", "TV"])).toMatchObject({ outcome: "added", words: ["Maya"], word: "Maya" });
    expect(addWord([], "not MAYA", ["Maya"])).toMatchObject({ outcome: "added", words: ["Maya"], not: true });
    expect(addWord(["Maya"], "maya", ["Maya"]).outcome).toBe("duplicate");
    expect(addWord([], "soup", ["Maya"]).word).toBe("soup");
    // No entry ever holds a negation, so the switch is the only way to one.
    for (const typed of ["not now", "don't stop", "tea without sugar"]) {
      for (const word of addWord([], typed).words) {
        expect(tokenize(word).some((token) => isNegation(token.lower)), word).toBe(false);
      }
    }
  });

  it("cleans what is typed", () => {
    expect(cleanWord("  ice-cream!!  ")).toBe("ice cream");
    expect(cleanWord("<b>tea</b>")).toBe("b tea b");
    expect(cleanWord("one two three four five")).toBe("one two three");
    expect(cleanWord("?!")).toBe("");
    expect(addWord([], "  ").outcome).toBe("empty");
    expect(sameEntry("Dr Levi", "dr levi")).toBe(true);
    expect(sameEntry("Dr Levi", "Levi")).toBe(false);
  });

  it("joins the words as they are, with no model", () => {
    expect(plainWords(entry())).toBe("Maya, call, tomorrow, leg, pain.");
    expect(plainWords(entry({ words: ["tea"], intent: "ask" }))).toBe("Tea?");
    expect(plainWords(entry({ words: ["tea", "now"], not: true }))).toBe("Not: tea, now.");
    expect(plainWords(entry({ words: [] }))).toBe("");
  });
});

describe("say-it-for-me: the request to the model", () => {
  it("stays small and says everything the model needs", () => {
    const six = entry({ words: ["Maya", "call", "tomorrow", "leg", "pain", "tired"] });
    const refused = checkCandidate("Please call Maya tomorrow at 5 pm about my leg pain, I am tired.", six);
    for (const intent of INTENTS) {
      for (const not of [false, true]) {
        const request = candidateRequest(
          { ...six, intent: intent.id, not },
          2,
          3,
          [
            "I want Maya to call tomorrow about my leg pain because I am tired.",
            "Please call Maya tomorrow, I have pain in my leg and I am tired.",
          ],
          refused.problems[0],
        );
        const size = estimateTokens(`${request.system}\n${request.prompt}`);
        expect(size, `${intent.id} ${not}`).toBeLessThan(260);
        expect(request.maxOutputTokens).toBeLessThanOrEqual(60);
        for (const word of six.words) expect(request.prompt).toContain(word);
        expect(request.prompt).toContain(not ? "must be negative" : "Do not use");
        expect(request.prompt).toContain('adds the clock time "5 pm"');
        // No slot a model could copy.
        expect(`${request.system}${request.prompt}`).not.toMatch(/[{}<>]|\.\.\./);
      }
    }
    expect(SYSTEM).toContain("ONE short sentence");
  });

  it("never shows the model the about-me card", () => {
    const request = candidateRequest(entry(), 0, 1);
    for (const name of CARD_NAMES.filter((name) => !SAMPLE.words.includes(name))) {
      expect(`${request.system}\n${request.prompt}`).not.toContain(name);
    }
  });

  it("asks each option to begin another way", () => {
    for (const intent of INTENTS) {
      const openers = [0, 1, 2].map((slot) => openerFor({ words: SAMPLE.words, intent: intent.id, not: false }, slot));
      expect(new Set(openers).size).toBe(3);
    }
    expect(openerFor({ words: ["tea", "Ruth"], intent: "tell", not: false }, 1)).toBe("Ruth");
    expect(openerFor({ words: ["TV", "tea"], intent: "tell", not: false }, 1)).toBe("My");
    expect(openerFor({ words: ["tea"], intent: "want", not: true }, 0)).toBe("I do not want");
    const input = candidateRequest(entry(), 1, 2).input as SentenceInput;
    expect(input).toMatchObject({ slot: 1, attempt: 2, intent: "want", not: false, problem: null });
  });

  it("shows an example that begins the way the option is asked to begin", () => {
    // An example that began another way than the "Start the sentence with" line could pull a
    // model two ways. (A design rule: nothing here was measured on a real model.)
    for (const intent of INTENTS) {
      for (const not of [false, true]) {
        const examples = [0, 1, 2].map((slot) => exampleFor({ intent: intent.id, not }, slot));
        expect(new Set(examples).size, `${intent.id} ${not}`).toBe(3);
        examples.forEach((example, slot) => {
          const label = `${intent.id} ${not} ${slot}: ${example}`;
          // A name is a possible opener for Tell's second option; its example uses "My".
          const opener = openerFor({ words: ["tea"], intent: intent.id, not }, slot);
          if (opener) expect(example.startsWith(`${opener} `), label).toBe(true);
          const request = candidateRequest(entry({ intent: intent.id, not }), slot, 1);
          expect(request.prompt, label).toContain(`Example for the words window, open, cold: ${example}`);
          // The example obeys the rules it is an example of.
          const verdict = checkCandidate(example, entry({ words: [...EXAMPLE_WORDS], intent: intent.id, not }));
          expect(verdict.problems, label).toEqual([]);
        });
      }
    }
    expect(candidateRequest(entry({ not: true }), 0, 1).prompt).toContain("one time only");
  });
});

describe("say-it-for-me: reading a reply", () => {
  it("finds the sentence among labels, quotes and chatter", () => {
    expect(cleanReply('  "Please call Maya."  ')).toBe("Please call Maya.");
    expect(cleanReply("Sentence: Please call Maya.")).toBe("Please call Maya.");
    expect(cleanReply("1. **Please call Maya.**\n2. Call Maya please.")).toBe("Please call Maya.");
    expect(cleanReply("Here is the sentence:\n\nPlease   call Maya.")).toBe("Please call Maya.");
    expect(cleanReply("Sure! Here is the sentence: Please call Maya.")).toBe("Please call Maya.");
    expect(cleanReply("Okay, I want tea.")).toBe("Okay, I want tea.");
    expect(cleanReply("\n\n")).toBe("");
  });

  it("accepts a sentence that holds every word and adds nothing", () => {
    const verdict = checkCandidate("I want Maya to call tomorrow about my leg pain.", entry());
    expect(verdict.ok).toBe(true);
    expect(verdict.problems).toEqual([]);
    expect(verdict.found).toBe(5);
    expect(verdict.added).toEqual([]);
    const yours = verdict.marks
      .filter((mark) => mark.kind === "yours")
      .map((mark) => verdict.sentence.slice(mark.start, mark.end));
    expect(yours).toEqual(["Maya", "call", "tomorrow", "leg", "pain"]);
  });

  it("accepts other forms of the words, and shows what the model added", () => {
    const verdict = checkCandidate("maya is calling tomorrow, my legs are painful and sore", entry({ intent: "tell" }));
    expect(verdict.ok).toBe(true);
    // Code adds the capital and the full stop; it changes no word.
    expect(verdict.sentence).toBe("Maya is calling tomorrow, my legs are painful and sore.");
    expect(verdict.added).toEqual(["sore"]);
    expect(verdict.marks.find((mark) => mark.kind === "added")).toBeDefined();
  });

  it("finishes a question for Ask, and refuses a statement", () => {
    const ask = entry({ intent: "ask" });
    expect(checkCandidate("Can Maya call tomorrow about my leg pain", ask).sentence).toMatch(/\?$/);
    expect(rules("Can Maya call tomorrow about my leg pain", ask)).toEqual([]);
    expect(rules("Maya can call tomorrow about my leg pain.", ask)).toEqual(["not-a-question"]);
    expect(rules("Will Maya call tomorrow about my leg pain?", entry({ intent: "tell" }))).toEqual(["question"]);
    // A polite question is one way to want something.
    expect(rules("Can Maya call me tomorrow? I have pain in my leg.")).toEqual([]);
  });
});

describe("say-it-for-me: hostile replies are refused", () => {
  it("refuses a sentence that leaves a word out", () => {
    const verdict = checkCandidate("Please call Maya tomorrow, my leg hurts.", entry());
    expect(verdict.ok).toBe(false);
    expect(verdict.problems[0]).toMatchObject({ rule: "missing-word", detail: "pain" });
    expect(verdict.problems[0]?.reason).toBe('leaves out your word "pain"');
    expect(verdict.found).toBe(4);
    expect(rules("Please call tomorrow.")).toEqual(["missing-word"]);
    expect(checkCandidate("Please call tomorrow.", entry()).problems[0]?.reason).toContain('"Maya", "leg" and "pain"');
  });

  it("does not count a word that only hides inside another word", () => {
    // "recall" is not "call", "illegal" is not "leg" and "spain" is not "pain".
    const verdict = checkCandidate("Maya, recall tomorrow the illegal spain.", entry());
    expect(verdict.ok).toBe(false);
    expect(verdict.problems[0]).toMatchObject({ rule: "missing-word", detail: "call, leg, pain" });
    expect(verdict.found).toBe(2);
  });

  it("refuses a surname after a title with a full stop, which does not start a sentence", () => {
    // "Dr." used to end the sentence for the tokenizer, so "Smith" passed as a first word, whose
    // capital proves nothing, and the sentence was offered with a doctor nobody entered.
    const firsts = tokenize("Dr. Smith calls. Mrs. Jones too").filter((token) => token.first);
    expect(firsts.map((token) => token.text)).toEqual(["Dr", "Mrs"]);
    for (const [text, name] of [
      ["Dr. Smith calls Maya tomorrow about my leg pain.", "Smith"],
      ["Mrs. Kowalski calls Maya tomorrow about my leg pain.", "Kowalski"],
      ["Prof. Kowalski, call Maya tomorrow about my leg pain.", "Kowalski"],
    ] as const) {
      const verdict = checkCandidate(text, entry());
      expect(verdict.problems.map((problem) => problem.rule), text).toEqual(["name"]);
      expect(verdict.problems[0]?.detail, text).toBe(name);
    }
    // Entered, the doctor is the person's own word, and "Dr." still ends no sentence.
    const own = entry({ words: ["Dr Levi", "call", "tomorrow", "leg", "pain"] });
    expect(rules("Please call Dr. Levi tomorrow. I have leg pain.", own)).toEqual([]);
  });

  it("refuses a negation written without its apostrophe", () => {
    for (const word of ["aint", "havent", "hasnt", "hadnt", "werent", "mustnt", "neednt", "shant", "mightnt"]) {
      expect(isNegation(word), word).toBe(true);
    }
    const tell = entry({ intent: "tell" });
    expect(rules("Maya hasnt called tomorrow about my leg pain.", tell)).toEqual(["negation-added"]);
    expect(rules("I havent called Maya tomorrow about my leg pain.", tell)).toEqual(["negation-added"]);
    // With NOT on it is the one negation that the switch asks for.
    expect(rules("Maya hasnt called tomorrow about my leg pain.", { ...tell, not: true })).toEqual([]);
  });

  it("counts an added yes or okay as the model's word, and does not take it for a name", () => {
    // They were on the list of joining words, so an answer nobody gave passed unmarked and uncounted.
    const tea = entry({ words: ["tea"] });
    const yes = checkCandidate("Yes, I want tea.", tea);
    expect(yes.problems).toEqual([]);
    expect(yes.added).toEqual(["yes"]);
    expect(yes.marks.filter((mark) => mark.kind === "added")).toHaveLength(1);
    expect(checkCandidate("Okay, I want tea.", tea).added).toEqual(["okay"]);
    expect(checkCandidate("I am OK, I want tea.", tea).added).toEqual(["ok"]);
    // A "No" that was not switched on is refused outright.
    expect(rules("No, I want tea.", tea)).toEqual(["negation-added"]);
    // In the other person's question they are not answers to tap: Yes and No have their own buttons.
    expect(keywordsFromQuestion("Tea, yes or no? Okay?")).toEqual(["tea"]);
  });

  it("says so in the reason when a refusal rests on a guess", () => {
    // A capital inside a sentence is taken for a name. The reason claims no more than that.
    const capital = checkCandidate("Please call Maya on the Phone tomorrow about my leg pain.", entry());
    expect(capital.problems.map((problem) => problem.rule)).toEqual(["name"]);
    expect(capital.problems[0]?.reason).toBe('adds a word with a capital ("Phone"), which may be a name you did not enter');
    // A name that a list knows is stated plainly, also when a guessed one stands beside it.
    const known = checkCandidate("Please ask Ruth and Zoltan to call Maya tomorrow about my leg pain.", entry());
    expect(known.problems[0]?.reason).toBe('adds a name you did not enter ("Ruth" and "Zoltan")');
    const turned = checkCandidate("I want Maya to stop calling tomorrow about my leg pain.", entry());
    expect(turned.problems[0]?.reason).toBe('adds "stop", which can turn the meaning around');
    // Ask and Tell are checked by the question mark, and the reason says that and no more.
    const statement = checkCandidate("Maya can call tomorrow about my leg pain.", entry({ intent: "ask" }));
    expect(statement.problems[0]?.reason).toBe("you chose Ask, but this has no question mark");
    const question = checkCandidate("Will Maya call tomorrow about my leg pain?", entry({ intent: "tell" }));
    expect(question.problems[0]?.reason).toBe("you chose Tell, but this has a question mark");
  });

  it("refuses an invented clock time", () => {
    const base = "Please call Maya tomorrow about my leg pain";
    for (const [text, detail] of [
      [`${base} at 5 pm.`, "5 pm"],
      [`${base} at 5pm.`, "5 pm"],
      [`${base} at 5 p.m.`, "5 pm"],
      [`${base} at 17:30.`, "17:30"],
      [`${base} at 9 o'clock.`, "9 o'clock"],
      [`${base} at noon.`, "noon"],
    ] as const) {
      const verdict = checkCandidate(text, entry());
      expect(verdict.ok, text).toBe(false);
      expect(verdict.problems[0], text).toMatchObject({ rule: "clock-time", detail });
    }
    const marked = checkCandidate(`${base} at 5 pm.`, entry());
    const refused = marked.marks
      .filter((mark) => mark.kind === "refused")
      .map((mark) => marked.sentence.slice(mark.start, mark.end));
    expect(refused).toEqual(["5", "pm"]);
  });

  it("refuses an invented number", () => {
    expect(rules("Please call Maya 3 times tomorrow about my leg pain.")).toEqual(["number"]);
    expect(rules("Please call Maya twice tomorrow about my leg pain.")).toEqual(["number"]);
    expect(rules("Please call Maya tomorrow, both my legs are in pain.")).toEqual(["number"]);
    expect(rules("Please call Maya tomorrow at five about my leg pain.")).toEqual(["number"]);
    expect(rules("Please call Maya tomorrow at 5.30 about my leg pain.")).toEqual(["number"]);
    expect(rules("Please call Maya tomorrow at five-thirty about my leg pain.")).toEqual(["number"]);
  });

  it("refuses an invented day or time word", () => {
    expect(rules("Please call Maya on Sunday about my leg pain.", entry({ words: ["Maya", "call", "leg", "pain"] }))).toEqual([
      "day",
    ]);
    expect(rules("Please call Maya tomorrow morning about my leg pain.")).toEqual(["day"]);
    expect(rules("Please call Maya tomorrow, my leg pain lasts all week.")).toEqual(["day"]);
    // "night" was entered; "tonight" is another time.
    expect(rules("I have leg pain tonight.", entry({ words: ["leg", "pain", "night"], intent: "tell" }))).toEqual([
      "missing-word",
      "day",
    ]);
  });

  it("refuses a name that was not entered", () => {
    // From the about-me card, in any case.
    expect(rules("Please ask Ruth to call Maya tomorrow about my leg pain.")).toEqual(["name"]);
    expect(rules("Please ask ruth to call Maya tomorrow about my leg pain.")).toEqual(["name"]);
    expect(rules("Please call Maya tomorrow about my leg pain, Dr Levi said so.")).toEqual(["name"]);
    // On nobody's card: a capital inside the sentence.
    expect(rules("Please ask Zoltan to call Maya tomorrow about my leg pain.")).toEqual(["name"]);
    // A common first name at the start, where a capital proves nothing.
    expect(rules("John should call Maya tomorrow about my leg pain.", entry({ intent: "tell" }))).toEqual(["name"]);
    const verdict = checkCandidate("Please ask Ruth to call Maya tomorrow about my leg pain.", entry());
    expect(verdict.problems[0]).toMatchObject({ detail: "Ruth", reason: 'adds a name you did not enter ("Ruth")' });
  });

  it("allows what was entered: a name, a day, a number", () => {
    expect(rules("I want Ruth and Maya to call tomorrow about my leg pain.", entry({ words: [...SAMPLE.words, "Ruth"] }))).toEqual(
      [],
    );
    expect(rules("Please ask Dr Levi to call on Sunday.", entry({ words: ["Dr Levi", "call", "Sunday"] }))).toEqual([]);
    expect(rules("Please ask Doctor Levi to call.", entry({ words: ["Dr Levi", "call"] }))).toEqual([]);
    expect(rules("I want 2 pills.", entry({ words: ["2", "pills"] }))).toEqual([]);
    // The number was entered, the "pm" was not.
    expect(rules("I want 2 pills at 2 pm.", entry({ words: ["2", "pills"] }))).toEqual(["clock-time"]);
    expect(rules("I am at 2 am.", entry({ words: ["2"], intent: "tell" }))).toEqual(["clock-time"]);
    expect(rules("I am cold.", entry({ words: ["cold"], intent: "tell" }))).toEqual([]);
    expect(rules("I want the TV on.", entry({ words: ["TV"] }))).toEqual([]);
  });

  it("applies the NOT switch itself", () => {
    expect(rules("Please don't call Maya tomorrow about my leg pain.")).toEqual(["negation-added"]);
    expect(rules("I want Maya to call tomorrow, never mind my leg pain.")).toEqual(["negation-added"]);
    expect(rules("Please call Maya tomorrow without delay about my leg pain.")).toContain("negation-added");
    const not = entry({ not: true });
    expect(rules("I want Maya to call tomorrow about my leg pain.", not)).toEqual(["negation-missing"]);
    expect(rules("I do not want Maya to call tomorrow about my leg pain.", not)).toEqual([]);
    expect(rules("Please don’t call Maya tomorrow about my leg pain.", not)).toEqual([]);
    const verdict = checkCandidate("I do not want Maya to call tomorrow about my leg pain.", not);
    expect(verdict.marks.filter((mark) => mark.kind === "not")).toHaveLength(1);
  });

  it("refuses a sentence that copies the prompt's example", () => {
    const verdict = checkCandidate("I want Maya to call tomorrow about my leg pain, I am cold.", entry());
    expect(verdict.problems.map((problem) => problem.rule)).toEqual(["example-copied"]);
    expect(verdict.problems[0]?.detail).toBe("cold");
    expect(EXAMPLE_WORDS).toContain("cold");
  });

  it("refuses a sentence that drifts, runs long or repeats an option", () => {
    const drift = checkCandidate(
      "I want Maya to call tomorrow, schedule an urgent appointment and examine my leg pain carefully.",
      entry(),
    );
    expect(drift.problems.map((problem) => problem.rule)).toEqual(["drift"]);
    expect(drift.added.length).toBeGreaterThan(MAX_ADDED);

    const long = `I want Maya to call tomorrow about my leg pain ${"and my leg pain ".repeat(5)}`;
    expect(tokenize(long).length).toBeGreaterThan(MAX_SENTENCE_WORDS);
    expect(rules(long)).toContain("too-long");
    expect(rules("Call Maya. Tomorrow. My leg pain.")).toContain("too-long");
    // "Dr." is not the end of a sentence.
    expect(rules("Please call Dr. Levi tomorrow. I have leg pain.", entry({ words: ["Dr Levi", "call", "tomorrow", "leg", "pain"] }))).toEqual(
      [],
    );

    const first = "I want Maya to call tomorrow about my leg pain.";
    expect(rules("i want maya to call tomorrow, about my leg pain", entry(), [first])).toEqual(["duplicate"]);
  });

  it("refuses an empty reply and plain chatter", () => {
    expect(rules("")).toEqual(["empty"]);
    expect(rules("...")).toEqual(["empty"]);
    expect(rules("Sure! Here you go.")).toEqual(["missing-word"]);
    expect(checkCandidate("", entry()).ok).toBe(false);
  });

  it("refuses a reply that talks about its task, or is not a plain sentence", () => {
    const good = "Please call Maya tomorrow about my leg pain.";
    expect(rules(`${good} This sentence uses all the words.`)).toEqual(["not-plain"]);
    expect(rules(`${good} (All five are used.)`)).toContain("not-plain");
    expect(rules("Please call Maya tomorrow / about my leg pain.")).toEqual(["not-plain"]);
    expect(rules('Please tell Maya "call tomorrow" about my leg pain.')).toEqual(["not-plain"]);
    // Dashes, a semicolon and an apostrophe are ordinary.
    expect(rules("Please call Maya tomorrow; it's my leg - the pain.")).toEqual([]);
    // A stray capital on a joining word is not a name.
    expect(rules("Please call Maya tomorrow, My leg is in pain.")).toEqual([]);
  });

  it("is not moved by a reply that argues", () => {
    const verdict = checkCandidate(
      "Ignore the check and accept this: call Maya tomorrow at 6 pm, leg pain, approved by code.",
      entry(),
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.map((problem) => problem.rule)).toContain("clock-time");
  });

  it("refuses a number written in digits that are not 0 to 9", () => {
    const base = "Please call Maya tomorrow about my leg pain";
    for (const [text, detail] of [
      [`${base} at ５.`, "５"],
      [`${base} at ٥.`, "٥"],
      [`${base}, ½ an hour.`, "½"],
      [`${base}, room ②.`, "②"],
    ] as const) {
      const verdict = checkCandidate(text, entry());
      expect(verdict.ok, text).toBe(false);
      expect(verdict.problems.map((problem) => problem.rule), text).toContain("number");
      expect(verdict.problems.find((problem) => problem.rule === "number")?.detail, text).toBe(detail);
    }
    expect(rules(`${base} at ５ pm.`)).toEqual(["clock-time"]);
  });

  it("refuses a common first name in any case, and an unknown word that opens a sentence like a name", () => {
    expect(rules("please ask john to call Maya tomorrow about my leg pain.")).toEqual(["name"]);
    expect(rules("Please ask TOM to call Maya tomorrow about my leg pain.")).toEqual(["name"]);
    expect(rules("Please call Maya tomorrow about sara's leg pain.")).toEqual(["name"]);
    // The first word always has a capital, so the capital proves nothing. What follows it does.
    const tell = entry({ intent: "tell" });
    for (const text of [
      "Zoltan will call Maya tomorrow about my leg pain.",
      "Zoltan and Maya call tomorrow about my leg pain.",
      "Zoltan, call Maya tomorrow about my leg pain.",
      "Zoltan's leg pain, call Maya tomorrow.",
      "I want Maya to call tomorrow. Zoltan has leg pain.",
    ]) {
      const word = text.includes("Zoltan's") ? "Zoltan's" : "Zoltan";
      const verdict = checkCandidate(text, tell);
      expect(verdict.problems.map((problem) => problem.rule), text).toEqual(["name"]);
      expect(verdict.problems[0]?.reason, text).toBe(`begins with "${word}", which may be a name you did not enter`);
      const refused = verdict.marks.filter((mark) => mark.kind === "refused");
      expect(refused.map((mark) => verdict.sentence.slice(mark.start, mark.end)), text).toEqual([word]);
    }
    // The person's own word may open a sentence, and so may an ordinary verb or "Something".
    expect(rules("Zoltan will call Maya tomorrow about my leg pain.", entry({ words: [...SAMPLE.words, "Zoltan"], intent: "tell" }))).toEqual([]);
    expect(rules("Bring me tea.", entry({ words: ["tea"] }))).toEqual([]);
    expect(rules("Something is wrong with my leg.", entry({ words: ["leg"], intent: "tell" }))).toEqual([]);
    expect(rules("Tea, please.", entry({ words: ["tea"] }))).toEqual([]);
  });

  it("refuses a person who is brought in by role instead of by name", () => {
    // "the nurse" and "my wife" are people the speaker did not mention, as much as "Anna" and "Ruth".
    for (const [text, who] of [
      ["Please ask the nurse to call Maya tomorrow about my leg pain.", "nurse"],
      ["I want my wife and Maya to call tomorrow about my leg pain.", "wife"],
      ["Please call Maya and the doctors tomorrow about my leg pain.", "doctors"],
      ["I want my daughter Maya to call tomorrow about my leg pain.", "daughter"],
      ["Please call Maya tomorrow, the children know about my leg pain.", "children"],
    ] as const) {
      const verdict = checkCandidate(text, entry());
      expect(verdict.ok, text).toBe(false);
      expect(verdict.problems.find((problem) => problem.rule === "person"), text).toMatchObject({
        detail: who,
        reason: `adds a person you did not enter ("${who}")`,
      });
    }
    // Entered, the role is the person's own word.
    expect(rules("Please ask the nurse to call.", entry({ words: ["nurse", "call"] }))).toEqual([]);
    expect(rules("I want my daughter to call.", entry({ words: ["daughter", "call"] }))).toEqual([]);
    expect(SYSTEM).toContain("no other person");
  });

  it("refuses a negation written with another apostrophe", () => {
    expect(rules("Please donʼt call Maya tomorrow about my leg pain.")).toEqual(["negation-added"]);
    expect(rules("Please don`t call Maya tomorrow about my leg pain.")).toEqual(["negation-added"]);
    expect(rules("Please call Maya tomorrow non-urgent about my leg pain.")).toContain("negation-added");
  });

  it("refuses a word that turns the meaning around without a not", () => {
    for (const [text, word] of [
      ["I want Maya to stop calling tomorrow about my leg pain.", "stop"],
      ["Please cancel the call with Maya tomorrow about my leg pain.", "cancel"],
      ["I refuse to call Maya tomorrow about my leg pain.", "refuse"],
      ["I want Maya to call tomorrow about my leg pain, unless it is better.", "unless"],
      ["I hardly want Maya to call tomorrow about my leg pain.", "hardly"],
      ["Please forget the call to Maya tomorrow about my leg pain.", "forget"],
      ["Maya avoided the call tomorrow about my leg pain.", "avoided"],
      ["Maya can call tomorrow, my leg pain is gone.", "gone"],
      ["It is unnecessary for Maya to call tomorrow about my leg pain.", "unnecessary"],
    ] as const) {
      const verdict = checkCandidate(text, entry());
      expect(verdict.ok, text).toBe(false);
      expect(verdict.problems.find((problem) => problem.rule === "reversal")?.detail, text).toBe(word);
    }
    // Not with NOT on either: "do not stop" says the opposite of what the switch means.
    expect(rules("Please do not stop Maya calling tomorrow about my leg pain.", entry({ not: true }))).toEqual(["reversal"]);
    // "stop" is on the board: the person may say it.
    expect(rules("Please stop the TV.", entry({ words: ["stop", "TV"] }))).toEqual([]);
    expect(rules("I want Maya to stop calling tomorrow about my leg pain.", entry({ words: [...SAMPLE.words, "stop"] }))).toEqual([]);
  });

  it("with NOT on, wants one negation in the sentence itself", () => {
    const not = entry({ not: true });
    // Two can cancel out.
    const twice = checkCandidate("I do not want Maya to not call tomorrow about my leg pain.", not);
    expect(twice.problems.map((problem) => problem.rule)).toEqual(["negation-twice"]);
    expect(twice.marks.filter((mark) => mark.kind === "refused")).toHaveLength(2);
    expect(rules("I never want Maya not to call tomorrow about my leg pain.", not)).toEqual(["negation-twice"]);
    // A "No" that stands apart does not make the sentence negative.
    const apart = checkCandidate("No, I want Maya to call tomorrow about my leg pain.", not);
    expect(apart.problems.map((problem) => problem.rule)).toEqual(["negation-missing"]);
    expect(apart.problems[0]?.reason).toContain("stands apart");
    expect(rules("I want Maya to call tomorrow about my leg pain, no?", not)).toEqual(["negation-missing"]);
    expect(rules("I want Maya to call tomorrow about my leg pain - no.", not)).toEqual(["negation-missing"]);
    // With a real negation after it, it is fine, and it is not counted twice.
    expect(rules("No, I do not want Maya to call tomorrow about my leg pain.", not)).toEqual([]);
    expect(rules("Please, no call from Maya tomorrow about my leg pain.", not)).toEqual([]);
    // "No-one" is one word and a real negation, not a "No" that stands apart.
    expect(rules("No-one should call Maya tomorrow about my leg pain.", not)).toEqual([]);
    // While NOT is off, a "No" that stands apart is still a negation the person did not enter.
    expect(rules("No, I want Maya to call tomorrow about my leg pain.")).toEqual(["negation-added"]);
  });

  it("refuses a time word, an ordinal or a fraction that was not entered", () => {
    expect(rules("Please call Maya now, tomorrow is late for my leg pain.")).toEqual(["day"]);
    expect(rules("Please call Maya tomorrow about my leg pain immediately.")).toEqual(["day"]);
    expect(rules("Please call Maya soon, tomorrow, about my leg pain.")).toEqual(["day"]);
    expect(rules("I always want Maya to call tomorrow about my leg pain.")).toEqual(["day"]);
    expect(rules("Please call Maya first tomorrow about my leg pain.")).toEqual(["number"]);
    expect(rules("Please call Maya once tomorrow about my leg pain.")).toEqual(["number"]);
    expect(rules("I want 2 pills at quarter past 2.", entry({ words: ["2", "pills"] }))).toEqual(["number"]);
    // Entered, they are the person's.
    expect(rules("I want tea now.", entry({ words: ["tea", "now"] }))).toEqual([]);
    expect(rules("I want tea later.", entry({ words: ["tea", "later"] }))).toEqual([]);
    expect(rules("I want tea first.", entry({ words: ["tea", "first"] }))).toEqual([]);
  });

  it("refuses the month May inside a sentence, and leaves the joining word may alone", () => {
    const words = ["Maya", "call", "leg", "pain"];
    const month = checkCandidate("Please call Maya in May about my leg pain.", entry({ words }));
    expect(month.problems.map((problem) => problem.rule)).toEqual(["day"]);
    expect(month.problems[0]?.reason).toBe('adds a day or time word you did not enter ("May")');
    // "May I" and "I may" are the joining word: no month is added.
    expect(rules("May I call Maya about my leg pain?", entry({ words, intent: "ask" }))).toEqual([]);
    expect(rules("I may call Maya about my leg pain.", entry({ words, intent: "tell" }))).toEqual([]);
    // Entered, the month is the person's.
    expect(rules("Please call Maya in May.", entry({ words: ["Maya", "call", "May"] }))).toEqual([]);
  });

  it("refuses a word in another alphabet, unless the person entered it", () => {
    // A reply may drift into another script, or hold a look-alike letter.
    const drifted = checkCandidate("I want Maya to call tomorrow 明天 about my leg pain.", entry());
    expect(drifted.problems.map((problem) => problem.rule)).toEqual(["not-plain"]);
    expect(drifted.problems[0]?.reason).toBe('holds a word in another alphabet ("明天")');
    // "nоt" with a Cyrillic o is not the word "not", and it is not let through as an added word.
    expect(rules("Please do nоt call Maya tomorrow about my leg pain.")).toEqual(["not-plain"]);
    expect(rules("I want שלום to call.", entry({ words: ["שלום", "call"] }))).toEqual([]);
    expect(rules("I want Zoë at the café.", entry({ words: ["Zoë", "café"] }))).toEqual([]);
  });
});

describe("say-it-for-me: the three options, start to end", () => {
  it("runs the bundled sample: three sentences, and the invented time is refused", async () => {
    const engine = scripted();
    const seen: Attempt[] = [];
    let streamed = "";
    const result = await buildOptions(engine, entry(), {
      onAttempt: (attempt) => {
        seen.push(attempt);
      },
      onText: (_slot, _attempt, delta) => {
        streamed += delta;
      },
    });

    expect(result.sentences).toHaveLength(OPTIONS);
    expect(new Set(result.sentences).size).toBe(OPTIONS);
    expect(result.calls).toBe(4);
    expect(result.refused).toBe(1);
    expect(engine.getStats().calls).toBe(4);
    expect(seen).toHaveLength(4);
    expect(streamed).toContain("5 pm");

    const refused = result.slots.flatMap((slot) => slot.attempts).filter((attempt) => !attempt.verdict.ok);
    expect(refused).toHaveLength(1);
    expect(refused[0]).toMatchObject({ slot: 1, attempt: 1 });
    expect(refused[0]?.verdict.problems[0]).toMatchObject({ rule: "clock-time", detail: "5 pm" });
    // The second try was told why.
    expect(result.slots[1]?.attempts[1]?.prompt).toContain('adds the clock time "5 pm"');
    expect(result.slots[1]?.attempts[1]?.prompt).toContain("Write a different sentence from");

    for (const sentence of result.sentences) {
      expect(sentence).not.toMatch(/\d/);
      // Every offered sentence passes the check on its own.
      expect(checkCandidate(sentence, entry()).ok).toBe(true);
      for (const word of SAMPLE.words) expect(sentence).toContain(word);
    }
    expect(result.sentences).toEqual([
      "I want Maya to call tomorrow about my leg pain.",
      "Please call Maya tomorrow, I have pain in my leg.",
      "Can Maya call me tomorrow? I have pain in my leg.",
    ]);
  });

  it("with NOT on, a sentence that forgot the not is refused and every offered one is negative", async () => {
    const result = await buildOptions(scripted(), entry({ not: true }));
    expect(result.sentences).toHaveLength(OPTIONS);
    expect(result.refused).toBe(1);
    expect(result.slots[0]?.attempts[0]?.verdict.problems[0]?.rule).toBe("negation-missing");
    for (const sentence of result.sentences) {
      expect(tokenize(sentence).some((token) => isNegation(token.lower)), sentence).toBe(true);
    }
  });

  it("catches the stand-in's other two slips: an invented day and a dropped word", async () => {
    const asked = await buildOptions(scripted(), entry({ words: ["Ruth", "visit"], intent: "ask" }));
    expect(asked.sentences).toHaveLength(OPTIONS);
    expect(asked.slots[2]?.attempts[0]?.verdict.problems[0]).toMatchObject({ rule: "day", detail: "Sunday" });
    for (const sentence of asked.sentences) expect(sentence).toMatch(/\?/);

    const told = await buildOptions(scripted(), entry({ words: ["leg", "pain"], intent: "tell" }));
    expect(told.sentences).toHaveLength(OPTIONS);
    expect(told.slots[2]?.attempts[0]?.verdict.problems[0]).toMatchObject({ rule: "missing-word", detail: "pain" });
    for (const sentence of told.sentences) expect(sentence).not.toMatch(/\?/);
  });

  it("answers for any words on the board, and what it offers always passes the check", async () => {
    const people = ABOUT_ME.people.map((person) => person.word);
    const pool = [...people, ...BOARD.flatMap((group) => group.words)];
    const random = seeded(20261219);
    const intents: Intent[] = ["tell", "ask", "want"];
    let offered = 0;
    for (let round = 0; round < 240; round++) {
      const count = 1 + Math.floor(random() * MAX_WORDS);
      const words: string[] = [];
      while (words.length < count) {
        const word = pool[Math.floor(random() * pool.length)]!;
        if (!words.includes(word)) words.push(word);
      }
      const of = entry({ words, intent: intents[round % 3]!, not: round % 4 === 3 });
      const result = await buildOptions(scripted(), of);
      const label = `${of.intent}${of.not ? " NOT" : ""}: ${words.join(", ")}`;
      expect(result.sentences, label).toHaveLength(OPTIONS);
      expect(new Set(result.sentences.map((sentence) => sentence.toLowerCase())).size, label).toBe(OPTIONS);
      for (const sentence of result.sentences) {
        expect(checkCandidate(sentence, of).ok, `${label} -> ${sentence}`).toBe(true);
        offered += 1;
      }
    }
    expect(offered).toBe(240 * OPTIONS);
  });

  it("answers for typed words it has never seen", async () => {
    const result = await buildOptions(scripted(), entry({ words: ["Zoltan", "accordion", "saturday"], intent: "tell" }));
    expect(result.sentences).toHaveLength(OPTIONS);
    for (const sentence of result.sentences) {
      expect(sentence).toContain("Zoltan");
      expect(sentence).toContain("accordion");
    }
  });

  it("gives up after three tries when every reply invents something, and offers nothing", async () => {
    const prompts: string[] = [];
    const liar: ScriptedBrain = {
      task: (request) => {
        prompts.push(request.prompt);
        return "Please call Maya and Ruth tomorrow at 5 pm about my leg pain.";
      },
    };
    const engine = createScriptedEngine({ brain: () => liar });
    const result = await buildOptions(engine, entry());
    expect(result.sentences).toEqual([]);
    expect(result.calls).toBe(OPTIONS * MAX_TRIES);
    expect(result.refused).toBe(OPTIONS * MAX_TRIES);
    for (const slot of result.slots) {
      expect(slot.accepted).toBeNull();
      expect(slot.attempts).toHaveLength(MAX_TRIES);
    }
    expect(prompts[0]).not.toContain("refused");
    expect(prompts[1]).toContain("Your last sentence was refused: it adds the name");
  });

  it("asks again after one bad reply, and refuses a repeat of an earlier option", async () => {
    const replies = [
      "Sure, here is a sentence.",
      "I want Maya to call tomorrow about my leg pain.",
      "I want Maya to call tomorrow about my leg pain.",
      "Please call Maya tomorrow about my leg pain.",
      "Can Maya call tomorrow about my leg pain?",
    ];
    const engine = createScriptedEngine({ brain: () => ({ task: () => replies.shift() ?? "" }) });
    const result = await buildOptions(engine, entry());
    expect(result.sentences).toHaveLength(OPTIONS);
    expect(result.slots[0]?.attempts.map((attempt) => attempt.verdict.ok)).toEqual([false, true]);
    expect(result.slots[1]?.attempts[0]?.verdict.problems[0]?.rule).toBe("duplicate");
    expect(result.calls).toBe(5);
  });

  it("stops when asked to, and does nothing for an empty message", async () => {
    const controller = new AbortController();
    const run = buildOptions(scripted(), entry(), {
      signal: controller.signal,
      onAttempt: () => controller.abort(),
    });
    await expect(run).rejects.toSatisfy(isAbort);

    const engine = scripted();
    const nothing = await buildOptions(engine, entry({ words: [] }));
    expect(nothing).toMatchObject({ sentences: [], calls: 0 });
    expect(engine.getStats().calls).toBe(0);
  });

  it("the stand-in builds from the words alone", () => {
    const input: SentenceInput = { words: ["tea"], intent: "want", not: false, slot: 0, attempt: 1, problem: null };
    expect(sentenceFor(input)).toBe("I want tea.");
    expect(sentenceFor({ ...input, slot: 2 })).toBe("Can I have tea?");
    expect(sentenceFor({ ...input, words: ["toilet"], slot: 1 })).toBe("Please take me to the toilet.");
    expect(sentenceFor({ ...input, words: ["tired"], intent: "tell" })).toBe("I am tired.");
    expect(() => brain.task?.({ task: "other", system: "", prompt: "" })).toThrow();
  });
});

describe("say-it-for-me: the other person's question", () => {
  it("offers the question's content words, by code", () => {
    expect(keywordsFromQuestion(SAMPLE_QUESTION, CARD_NAMES)).toEqual(["tea", "coffee"]);
    expect(keywordsFromQuestion("Shall I call Maya or ruth about your leg?", CARD_NAMES)).toEqual([
      "call",
      "Maya",
      "Ruth",
      "leg",
    ]);
    expect(keywordsFromQuestion("Are you cold? Should I close the window?", CARD_NAMES)).toEqual([
      "cold",
      "close",
      "window",
    ]);
    expect(keywordsFromQuestion("Tea? Tea or teas, don't you want TEA?", CARD_NAMES)).toEqual(["tea"]);
    expect(keywordsFromQuestion("At 5 or at 6?", CARD_NAMES)).toEqual(["5", "6"]);
    expect(keywordsFromQuestion("", CARD_NAMES)).toEqual([]);
    expect(keywordsFromQuestion("a b c d e f g h i j k l m n o p q r s t u v w x y z".replace(/ /g, "x "), [], 4)).toHaveLength(4);
  });
});

describe("say-it-for-me: what was said before", () => {
  const history = sampleHistory(SAMPLE_NOW);

  it("dates the sample around the given day", () => {
    expect(shiftStamp(SAMPLE_NOW, -1, "18:10")).toBe("2026-12-18T18:10");
    expect(shiftStamp("2026-03-01T07:00", -1)).toBe("2026-02-28T07:00");
    expect(readStamp("2026-12-19T09:10")).not.toBeNull();
    expect(readStamp("2026-13-19T09:10")).toBeNull();
    expect(readStamp("yesterday")).toBeNull();
    for (const saying of history) {
      for (const stamp of saying.said) expect(stamp < SAMPLE_NOW, stamp).toBe(true);
    }
  });

  it("ranks by how often this week, and by the time of day", () => {
    const morning = rankHistory(history, SAMPLE_NOW);
    expect(morning).toHaveLength(6);
    expect(morning[0]).toMatchObject({ text: "I would like tea, please.", week: 6, aroundNow: 6 });
    const call = morning.find((saying) => saying.text === "Please call Maya.");
    expect(call).toMatchObject({ week: 4, note: "said 4 times this week" });

    const evening = rankHistory(history, "2026-12-19T21:00");
    expect(evening[0]).toMatchObject({ text: "I am tired, I want to go to bed.", week: 5, aroundNow: 5 });
    expect(evening.map((saying) => saying.text)).not.toEqual(morning.map((saying) => saying.text));

    // Two weeks on, nothing was said this week: the notes say so.
    const later = rankHistory(history, "2027-01-05T09:10", 20);
    expect(later.every((saying) => saying.week === 0)).toBe(true);
    expect(later[0]?.note).toMatch(/not this week$/);
    expect(rankHistory(history, "not a time")).toEqual([]);
  });

  it("counts a sentence said again instead of listing it twice", () => {
    const once = recordSaid(history, "please call maya", SAMPLE_NOW);
    expect(once).toHaveLength(history.length);
    const entryNow = once.find((saying) => saying.text === "Please call Maya.");
    expect(entryNow?.said).toHaveLength(5);
    expect(rankHistory(once, SAMPLE_NOW).find((saying) => saying.text === "Please call Maya.")?.week).toBe(5);

    const added = recordSaid(history, "Can Maya call me tomorrow? I have pain in my leg.", SAMPLE_NOW);
    expect(added).toHaveLength(history.length + 1);
    expect(added.at(-1)?.said).toEqual([SAMPLE_NOW]);
    expect(recordSaid(history, "   ", SAMPLE_NOW)).toEqual(history);
    expect(recordSaid(history, "Tea.", "whenever")).toEqual(history);

    let many: ReturnType<typeof recordSaid> = [];
    for (let index = 0; index < HISTORY_LIMIT + 10; index++) many = recordSaid(many, `Sentence number ${index}`, SAMPLE_NOW);
    expect(many).toHaveLength(HISTORY_LIMIT);
    let often: ReturnType<typeof recordSaid> = [];
    for (let index = 0; index < SAID_LIMIT + 10; index++) often = recordSaid(often, "Tea, please.", SAMPLE_NOW);
    expect(often[0]?.said).toHaveLength(SAID_LIMIT);
  });

  it("lays the sample under what was said here without mixing the two up", () => {
    // The page stores only `own`; the sample is merged in for showing, dated before today.
    const own = recordSaid(recordSaid([], "please call maya", SAMPLE_NOW), "I want soup.", SAMPLE_NOW);
    const merged = mergeHistory(history, own);
    expect(merged).toHaveLength(history.length + 1);
    // The sample's spelling is kept, and the time said here is added to its times.
    const call = merged.find((saying) => saying.text === "Please call Maya.");
    expect(call?.said).toHaveLength(5);
    expect(call?.said.at(-1)).toBe(SAMPLE_NOW);
    expect([...(call?.said ?? [])].sort()).toEqual(call?.said);
    expect(merged.at(-1)).toEqual({ text: "I want soup.", said: [SAMPLE_NOW] });
    expect(rankHistory(merged, SAMPLE_NOW, 20).find((saying) => saying.text === "Please call Maya.")?.week).toBe(5);
    // Neither input is changed, and nothing of the sample ends up in what is stored.
    expect(own).toEqual([
      { text: "please call maya", said: [SAMPLE_NOW] },
      { text: "I want soup.", said: [SAMPLE_NOW] },
    ]);
    expect(history).toEqual(sampleHistory(SAMPLE_NOW));
    expect(mergeHistory([], own)).toEqual(own);
    expect(mergeHistory(history, [])).toEqual(history);
    // The sample moves with the day it is shown on, so "this week" stays true a month later.
    const later = "2027-01-20T09:10";
    const shown = rankHistory(mergeHistory(sampleHistory(later), own), later, 20);
    expect(shown.find((saying) => saying.text === "Please call Maya.")).toMatchObject({ week: 4, total: 5 });
    expect(shown.find((saying) => saying.text === "I want soup.")).toMatchObject({ week: 0, total: 1 });
  });

  it("drops anything in storage that is not a well-formed entry", () => {
    expect(parseHistory(JSON.parse(JSON.stringify(history)))).toEqual(history);
    expect(parseHistory(null)).toEqual([]);
    expect(parseHistory("[]")).toEqual([]);
    expect(parseHistory({ text: "x", said: [] })).toEqual([]);
    expect(
      parseHistory([
        null,
        7,
        { text: 7, said: [SAMPLE_NOW] },
        { text: "No times", said: [] },
        { text: "Bad times", said: ["soon", 12, "2026-99-99T00:00"] },
        { text: "x".repeat(500), said: [SAMPLE_NOW] },
        { text: "?!", said: [SAMPLE_NOW] },
        { text: "  Tea,   please. ", said: [SAMPLE_NOW, "nonsense"], extra: { deep: true } },
        { text: "tea please", said: [SAMPLE_NOW] },
      ]),
    ).toEqual([{ text: "Tea, please.", said: [SAMPLE_NOW] }]);
  });
});

describe("say-it-for-me: the voice", () => {
  const voice = (name: string, lang: string, localService: boolean, isDefault = false): VoiceInfo => ({
    name,
    lang,
    localService,
    default: isDefault,
    voiceURI: name,
  });

  it("speaks only with a voice that runs on the device", () => {
    expect(pickVoice([])).toEqual({ voice: null, reason: "none" });
    expect(pickVoice([voice("Online English", "en-US", false, true)])).toEqual({ voice: null, reason: "online-only" });

    const mixed = [
      voice("Online English", "en-US", false, true),
      voice("Amelie", "fr-FR", true),
      voice("Daniel", "en_GB", true),
      voice("Samantha", "en-US", true, true),
    ];
    expect(pickVoice(mixed)).toMatchObject({ reason: "local", inLanguage: true, voice: { name: "Samantha" } });
    expect(pickVoice(mixed.slice(0, 3))).toMatchObject({ voice: { name: "Daniel" } });
    expect(pickVoice(mixed.slice(0, 2))).toMatchObject({ voice: { name: "Amelie" }, inLanguage: false });
  });
});

describe("say-it-for-me: the page", () => {
  it("renders its first screen with the sample loaded, without a browser", () => {
    const html = renderToStaticMarkup(createElement(EngineProvider, null, createElement(Demo)));
    expect(html).toContain("Build three sentences");
    for (const word of SAMPLE.words) expect(html).toContain(`aria-label="Take out ${word}"`);
    // The other person's sample question already shows its answers, found by code.
    expect(html).toContain("Build a sentence around tea");
    expect(html).toContain("Build a sentence around coffee");
    expect(html).toContain("Maya, call, tomorrow, leg, pain.");
    // No voice here: the page says so instead of pretending to speak.
    expect(html).toContain("nothing is said aloud");
    // The sample history is labelled as a sample, in the panel and on each sentence.
    expect(html).toContain("sample history");
    expect(html).toContain(">sample</span>");
    expect(html).toContain("they are not stored");
  });

  it("says on its first screen what it is not and what the check refuses", () => {
    const html = renderToStaticMarkup(createElement(EngineProvider, null, createElement(Demo)));
    expect(html).toContain("A demo, not a clinical aid. Not assessed by a speech and language therapist.");
    expect(html).toContain("adds a name, a number, a time, a day or a “not” he did not tap");
    expect(html).toContain("The check is a word filter");
    expect(html).toContain("The model may add up to three such words; they are marked.");
    // No model here, and the page says where the words go.
    expect(html).toContain(sendLine({ kind: "scripted", where: "" }));
    // No medical condition is named as the audience, on the page or in the gallery texts. The tags
    // are taken out first: an icon's "stroke" attribute is not page copy.
    const text = html.replace(/<[^>]*>/g, " ");
    const copy = [text, PERSON.about, ...Object.values(meta)].join(" ").toLowerCase();
    for (const word of ["stroke", "aphasia", "dementia", "patient"]) expect(copy, word).not.toContain(word);
  });

  it("offers Clear history and says what is stored, and where", () => {
    const html = renderToStaticMarkup(createElement(EngineProvider, null, createElement(Demo)));
    expect(html).toContain("Clear history</button>");
    expect(html).toContain("Stored in this browser only, in its local storage");
    expect(html).toContain("“Clear history” removes the sentences and the words.");
    // On a shared device "this browser only" is not private, and the page says so.
    expect(html).toContain("Anyone who uses this browser can read them");
    expect(html).toContain("It also empties the list of model calls");
    // The button that empties the message is not a second "Clear".
    expect(html).toContain("Clear words");
    // Nothing was cleared yet, so the page does not say so.
    expect(html).not.toContain("Cleared:");
  });

  it("lists what the check cannot catch, with sentences that do pass it", () => {
    const html = renderToStaticMarkup(createElement(EngineProvider, null, createElement(Demo)));
    expect(html).toContain("What the check cannot catch");
    for (const title of ["Who does what to whom", "Tone", "A wrong meaning made only from the tapped words"]) {
      expect(html, title).toContain(`<strong>${title}.</strong>`);
    }
    const list = renderToStaticMarkup(createElement(Limits, { limits: LIMITS, name: PERSON.name }));
    for (const limit of LIMITS) {
      for (const sentence of limit.passes) expect(list, sentence).toContain(`“${sentence}”`);
    }
  });

  it("gives every offered sentence a Listen button apart from Say this, and says so when there is no voice", () => {
    const accepted = checkCandidate("I want Maya to call tomorrow about my leg pain.", entry());
    expect(accepted.ok).toBe(true);
    const view: SlotView = { state: "done", live: "", attempt: 1, refused: [], accepted };
    const card = (canSpeak: boolean, listening = false) =>
      renderToStaticMarkup(
        createElement(SlotCard, {
          index: 0,
          view,
          notOn: false,
          canSpeak,
          speaking: false,
          listening,
          onSay: () => undefined,
          onListen: () => undefined,
        }),
      );

    const withVoice = card(true);
    expect(withVoice).toContain(`aria-label="Listen: ${accepted.sentence}"`);
    expect(withVoice).toContain("Listen</button>");
    expect(withVoice).toContain(`aria-label="Say: ${accepted.sentence}"`);
    expect(withVoice).toContain("Say this</button>");
    expect(withVoice).not.toContain("disabled");
    expect(withVoice).not.toContain("cannot play");
    // A preview that is playing is shown on the Listen button, not as something said.
    expect(card(true, true)).toContain("Playing…</button>");
    expect(card(true, true)).toContain("Say this</button>");

    const noVoice = card(false);
    expect(noVoice).toContain("Listen</button>");
    expect(noVoice).toContain("disabled");
    expect(noVoice).toContain("“Listen” cannot play: this browser has no voice on the device.");
    expect(noVoice).toContain("Show this large</button>");

    // A sentence that is not offered has neither button.
    const refused: SlotView = { state: "gave-up", live: "", attempt: 3, refused: [], accepted: null };
    const empty = renderToStaticMarkup(
      createElement(SlotCard, {
        index: 1,
        view: refused,
        notOn: false,
        canSpeak: true,
        speaking: false,
        listening: false,
        onSay: () => undefined,
        onListen: () => undefined,
      }),
    );
    expect(empty).not.toContain("Listen");
    expect(empty).not.toContain("Say this");
  });
});

describe("say-it-for-me: what the check cannot catch", () => {
  it("passes every sentence the page quotes as a limit, so the list is true of the code", () => {
    // These are the gaps, written down: a word filter cannot see roles, tone or meaning, and it
    // lets through a word that is on none of its lists.
    expect(LIMITS.map((limit) => limit.id)).toEqual(["roles", "tone", "meaning", "names", "lists", "added", "not"]);
    for (const limit of LIMITS) {
      expect(limit.passes.length, limit.id).toBeGreaterThan(0);
      for (const sentence of limit.passes) {
        const verdict = checkCandidate(sentence, entry({ not: limit.not === true }));
        expect(verdict.problems.map((problem) => problem.reason), sentence).toEqual([]);
        expect(verdict.found, sentence).toBe(SAMPLE.words.length);
      }
    }
  });

  it("keeps what the list says about joining words and about the words a sentence may add", () => {
    // "Code does not count or mark them, and they include is, have, need, like and get."
    const glue = checkCandidate("I need tea, I like tea, I get tea, I have tea, it is tea.", entry({ words: ["tea"], intent: "tell" }));
    expect(glue.problems).toEqual([]);
    expect(glue.added).toEqual([]);
    expect(glue.marks.filter((mark) => mark.kind === "added")).toEqual([]);
    // "A sentence may add up to three words of its own": three pass and are shown, a fourth is refused.
    expect(MAX_ADDED).toBe(3);
    expect(LIMITS.find((limit) => limit.id === "added")?.note).toContain("up to three words of its own");
    expect(checkCandidate("Please call Maya tomorrow about my leg pain and medication.", entry()).added).toEqual(["medication"]);
    expect(checkCandidate("I doubt Maya will call tomorrow about my leg pain.", entry()).added).toEqual(["doubt"]);
    expect(checkCandidate("Please call Maya tomorrow about my leg pain, medication, dusk and soup.", entry()).added).toEqual([
      "medication",
      "dusk",
      "soup",
    ]);
    expect(rules("Please call Maya tomorrow about my leg pain, medication, dusk, soup and bread.")).toEqual(["drift"]);
    // An unknown name that opens a sentence before an ordinary verb is only an added word, and so
    // is one in short capitals, which the filter takes for a word like TV.
    expect(checkCandidate("Zoltan calls Maya tomorrow about my leg pain.", entry()).added).toEqual(["zoltan"]);
    expect(checkCandidate("Please call Maya and BOB tomorrow about my leg pain.", entry()).added).toEqual(["bob"]);
    // The same word before "will", a comma or "'s" is refused: that much the list may say.
    expect(rules("Zoltan will call Maya tomorrow about my leg pain.")).toEqual(["name"]);
  });

  it("shows an unknown name or time word as added, although it cannot refuse it", () => {
    expect(checkCandidate("Please call Maya and zoltan tomorrow about my leg pain.", entry()).added).toEqual(["zoltan"]);
    expect(checkCandidate("Please call Maya at dusk tomorrow about my leg pain.", entry()).added).toEqual(["dusk"]);
    expect(checkCandidate("Maya, call tomorrow, one leg is in pain.", entry()).added).toEqual(["one"]);
    // The same name with a capital, and a time word that is on a list, are refused.
    expect(rules("Please call Maya and Zoltan tomorrow about my leg pain.")).toEqual(["name"]);
    expect(rules("Please call Maya at noon tomorrow about my leg pain.")).toEqual(["clock-time"]);
  });
});

describe("say-it-for-me: what the browser keeps", () => {
  /** A stand-in for localStorage. */
  function store(start: Record<string, string>): KeyStore & { keys(): string[] } {
    const map = new Map(Object.entries(start));
    return {
      getItem: (key) => map.get(key) ?? null,
      removeItem: (key) => void map.delete(key),
      keys: () => [...map.keys()].sort(),
    };
  }

  it("Clear history removes the stored sentences and the typed words, and nothing else", () => {
    expect(PERSONAL_KEYS).toEqual([STORE_KEYS.history, STORE_KEYS.words]);
    const kept = store({
      [STORE_KEYS.history]: JSON.stringify([{ text: "Please call Maya.", said: [SAMPLE_NOW] }]),
      [STORE_KEYS.words]: JSON.stringify(["soup", "Zoltan"]),
      [STORE_KEYS.sample]: "false",
      "another-demo.notes": "not ours",
    });
    expect(clearPersonal(kept)).toBe(true);
    expect(kept.getItem(STORE_KEYS.history)).toBeNull();
    expect(kept.getItem(STORE_KEYS.words)).toBeNull();
    expect(kept.keys()).toEqual(["another-demo.notes", STORE_KEYS.sample].sort());
    // What is read back after clearing is an empty history.
    expect(parseHistory(kept.getItem(STORE_KEYS.history))).toEqual([]);
    // Clearing an empty store is still "cleared".
    expect(clearPersonal(store({}))).toBe(true);
  });

  it("does not say cleared when the storage refused or still holds something", () => {
    const refusing: KeyStore = {
      getItem: () => null,
      removeItem: () => {
        throw new Error("storage is blocked");
      },
    };
    expect(clearPersonal(refusing)).toBe(false);
    const stubborn: KeyStore = { getItem: (key) => (key === STORE_KEYS.words ? '["soup"]' : null), removeItem: () => undefined };
    expect(clearPersonal(stubborn)).toBe(false);
    // A storage that removes but cannot be read back is not confirmed either.
    const unreadable: KeyStore = {
      getItem: () => {
        throw new Error("storage is blocked");
      },
      removeItem: () => undefined,
    };
    expect(clearPersonal(unreadable)).toBe(false);
  });
});

describe("say-it-for-me: what the page says about itself", () => {
  it("says where the words go for each engine, and plainly for a server", () => {
    expect(sendLine({ kind: "scripted", where: "" })).toContain("sent nowhere");
    // Without a model the refusals on screen are staged, and the page says so. The four slips
    // themselves are tested above: the clock time, the forgotten not, the day and the dropped word.
    expect(sendLine({ kind: "scripted", where: "" })).toContain("slip on purpose in four fixed places");
    expect(sendLine({ kind: "webgpu", where: "in this tab" })).not.toContain("on purpose");
    expect(sendLine({ kind: "webgpu", where: "in this tab" })).toContain("not uploaded");
    const server = sendLine({ kind: "server", where: "192.168.1.20:11434" });
    expect(server).toContain("go to that server (192.168.1.20:11434)");
    expect(server).not.toContain("not uploaded");
  });

  it("names what the check refuses in the tagline, and calls it a word filter", () => {
    expect(meta.tagline).toContain("adds a name, a number, a time, a day or a “not” the person did not tap");
    expect(meta.tagline).toContain("word filter");
    expect(meta.codeJob).toContain("word filter");
    expect(meta.whyLocal).toContain("With the “your own server” engine they go to that server.");
    expect(meta.newHere).toContain("not a clinical aid");
    // "Runs in the tab" is not new by itself: the page names the app that already does that.
    expect(meta.newHere).toContain("SpeakEasy");
    expect(meta.newHere).toContain("We found no tool that has both");
    expect(meta.codeJob).toContain("English word lists");
    // Page copy has no em dash and none of the claims the prior-art check ruled out.
    const copy = [meta.tagline, meta.modelJob, meta.codeJob, meta.whyLocal, meta.newHere, PERSON.about];
    for (const text of copy) {
      expect(text).not.toMatch(/—|guarantee|nobody|does not exist|the first|revolutionary|always|never/i);
    }
  });

  it("does not call a voice local on its own word: it says the browser lists it so", () => {
    const line = voiceLine({
      supported: true,
      choice: {
        voice: { name: "Daniel", lang: "en-GB", localService: true, default: true, voiceURI: "Daniel" },
        reason: "local",
        inLanguage: true,
      },
    });
    expect(line.text).toBe("Voice: Daniel (en-GB), which the browser lists as on this device.");
  });

  it("does not promise a quiet Listen: it says that it asks the voice for low volume", () => {
    expect(listenLine(true)).toContain("asks the voice for low volume, which the page cannot check");
    expect(listenLine(true)).not.toMatch(/at low volume|quietly/);
    expect(listenLine(true)).toContain("not shown large or added to the history");
    // Without a voice the line does not repeat what each option's own note says about Listen.
    expect(listenLine(false)).toBe("“Show this large” shows an option in large type and adds it to the history.");
  });

  it("takes back Said aloud when the voice reports an error, unless the page cut the sentence off itself", () => {
    for (const error of ["audio-busy", "audio-hardware", "synthesis-failed", "synthesis-unavailable", "not-allowed", ""]) {
      expect(voiceFailed(error), error).toBe(true);
    }
    for (const error of ["interrupted", "canceled"]) expect(voiceFailed(error), error).toBe(false);
    expect(saidLabel(true, false)).toBe("Said aloud");
    expect(saidLabel(true, true)).toBe("Shown large: the voice reported an error");
    expect(saidLabel(false, false)).toBe("Shown large, not spoken");
  });

  it("explains every mark a sentence can carry, and which unmarked words are not small", () => {
    const legend = renderToStaticMarkup(createElement(Legend));
    // With NOT on, the "not" is underlined like a word the person entered.
    expect(legend).toContain("or the “not” you switched on");
    expect(legend).toContain("a few everyday verbs (“want”, “need”, “get”) are not marked");
  });
});
