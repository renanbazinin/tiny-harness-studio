import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EngineProvider } from "../../demos/kit/EngineContext.js";
import { createScriptedEngine, isAbort, type ScriptedBrain, type TaskRequest } from "../../demos/kit/engine.js";
import Demo from "../../demos/skim-test/index.js";
import { meta } from "../../demos/skim-test/meta.js";
import { Attempts, Detail, GridCard, NoticeView, costLine, readerLine, type Pick, type Run } from "../../demos/skim-test/parts.js";
import { brain, keyStems, readValue, readYesNo, statementFor } from "../../demos/skim-test/brain.js";
import { SAMPLES, TODAY } from "../../demos/skim-test/data.js";
import {
  BLANK_TEXT,
  CONDITIONS,
  MASK,
  MAX_LIFT_WORDS,
  MAX_SNIPPET_WORDS,
  MAX_YES_NO_WORDS,
  PREVIEW_CHARS,
  YES_NO_RETRY_LINE,
  assembleBlock,
  buildGrid,
  buildRewrite,
  cellOf,
  checkLines,
  controlAsks,
  checkReply,
  checkSetup,
  checkYesNoReply,
  compareAnswer,
  findDates,
  findTimes,
  holdsValue,
  keyWordsOf,
  kindOf,
  liftCandidates,
  maskLongWords,
  negationSlip,
  paragraphsOf,
  planRun,
  readPrompt,
  runCost,
  runSize,
  sentencesOf,
  snippetFor,
  verifyRewrite,
  weekdayOf,
  wordsOf,
  type BlockLine,
  type Fact,
  type Grid,
  type Notice,
  type Plan,
  type Reading,
} from "../../demos/skim-test/logic.js";
import { rewriteForSkimmers, runReadings, type CallNote } from "../../demos/skim-test/run.js";

const clinic = SAMPLES.find((sample) => sample.id === "clinic")!;
const trip = SAMPLES.find((sample) => sample.id === "trip")!;
const water = SAMPLES.find((sample) => sample.id === "water")!;

const MARCH_1 = 20270301;

function states(grid: Grid, facts: readonly Fact[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const condition of CONDITIONS) {
    out[condition.id] = facts.map((fact) => cellOf(grid, fact.id, condition.id)?.state ?? "?").join(" ");
  }
  return out;
}

async function test(engine: ReturnType<typeof createScriptedEngine>, notice: Notice, facts: readonly Fact[]) {
  const plan = planRun(notice, facts, TODAY);
  const readings = await runReadings(engine, plan, facts, TODAY);
  return { plan, readings, grid: buildGrid(plan, facts, readings) };
}

describe("skim-test: dates, times and numbers are read as values", () => {
  it("reads one day from many spellings, and resolves a missing year from today", () => {
    for (const text of ["Monday 1 March", "1 March 2027", "March 1st", "Mon, the 1st of March", "2027-03-01", "1.3.2027"]) {
      expect(findDates(text, TODAY).map((hit) => hit.keys), text).toEqual([[MARCH_1]]);
    }
    // Day first or month first: both readings are kept.
    expect(findDates("01/03/2027", TODAY)[0]?.keys).toEqual([MARCH_1, 20270103]);
    // Today is 19 December 2026: 19 December is this year, 18 December the next one.
    expect(findDates("19 December", TODAY)[0]?.keys).toEqual([20261219]);
    expect(findDates("18 December", TODAY)[0]?.keys).toEqual([20271218]);
    expect(findDates("30 February", TODAY)).toEqual([]);
    expect(findDates("in March 2027, or 24/7, or half 1/2", TODAY)).toEqual([]);
    // The full stop that ends a sentence is not part of the date.
    expect(findDates("Our last day is Friday 26 February. We move.", TODAY)[0]?.text).toBe("Friday 26 February");
  });

  it("reads clock times, and does not take a price for one", () => {
    expect(findTimes("at 8:45, 9 am, 3.30pm, noon and 15:00").map((hit) => hit.minutes)).toEqual([525, 540, 930, 720, 900]);
    expect(findTimes("It costs £14.50 and 8.30 is not a time without am or pm")).toEqual([]);
    expect(findTimes("25:00 and 9:75")).toEqual([]);
  });

  it("names the kind of an author's answer", () => {
    expect(kindOf("Monday 1 March", TODAY)).toBe("date");
    expect(kindOf("9:00", TODAY)).toBe("time");
    expect(kindOf("£14.50", TODAY)).toBe("number");
    expect(kindOf("020 7946 0143", TODAY)).toBe("digits");
    expect(kindOf("14 Harbour Road", TODAY)).toBe("text");
    expect(kindOf("6 hours", TODAY)).toBe("text");
    expect(kindOf("No", TODAY)).toBe("yesno");
    expect(kindOf("no parking", TODAY)).toBe("text");
  });
});

describe("skim-test: dates that are not dates, and weekdays", () => {
  it("does not take the verb 'may' for the month", () => {
    expect(findDates("Children aged 7 may bring a toy. Groups of 10 may enter together. Up to 12 may attend.", TODAY)).toEqual([]);
    // The numbers are then numbers again, so an answer of "7" is found in that sentence.
    expect(holdsValue("Children aged 7 may bring a toy.", "7", TODAY)).toBe(true);
    expect(compareAnswer("10", "10 may enter", TODAY).status).toBe("right");
    for (const text of ["1 May", "on 1 may.", "1 may 2027", "1 may at noon", "we open on 1 may as planned", "sat 1 may only", "May 1st"]) {
      expect(findDates(text, TODAY).map((hit) => hit.keys), text).toEqual([[20270501]]);
    }
  });

  it("knows the weekday a date is written with, and the calendar's", () => {
    expect(findDates("Mon 1 March, Tuesday 2 March, 3 March and March 4th", TODAY).map((hit) => hit.weekday)).toEqual([
      1,
      2,
      undefined,
      undefined,
    ]);
    // The demo's own day, 19 December 2026, is a Saturday; every weekday in the samples is the calendar's.
    expect(weekdayOf(20261219)).toBe(6);
    expect(weekdayOf(20270301)).toBe(1);
    expect(weekdayOf(20280229)).toBe(2);
    for (const sample of SAMPLES) {
      const text = [sample.notice.body, ...sample.facts.map((fact) => fact.answer)].join("\n");
      const dated = findDates(text, TODAY).filter((hit) => hit.weekday !== undefined);
      expect(dated.length, sample.id).toBeGreaterThan(0);
      for (const hit of dated) expect(weekdayOf(hit.keys[0]!), `${sample.id}: ${hit.text}`).toBe(hit.weekday);
    }
  });
});

describe("skim-test: comparing a reply with the author's answer", () => {
  const judge = (expected: string, reply: string) => compareAnswer(expected, reply, TODAY).status;

  it("matches a date by its day, however it is written", () => {
    expect(judge("Monday 1 March", "1 March")).toBe("right");
    expect(judge("Monday 1 March", "March 1st, 2027")).toBe("right");
    expect(judge("Monday 1 March", "On 01/03/2027.")).toBe("right");
    expect(judge("Monday 1 March", "Answer: **Monday 1 March**")).toBe("right");
    expect(judge("Monday 1 March", "5 October")).toBe("wrong");
    expect(judge("Monday 1 March", "1 March 2028")).toBe("wrong");
    expect(judge("Monday 1 March", "next Monday")).toBe("wrong");
    // Two dates is not an answer to "when": the wrong one is in there.
    expect(judge("Monday 1 March", "26 February or 1 March")).toBe("wrong");
    expect(compareAnswer("Monday 1 March", "5 October", TODAY).why).toBe("Read 5 October; the author's answer is 1 March.");
  });

  it("matches times as times and numbers as numbers", () => {
    expect(judge("9:00", "9 am")).toBe("right");
    expect(judge("9:00", "at 09:00")).toBe("right");
    expect(judge("9 am", "9 pm")).toBe("wrong");
    expect(judge("9:00", "8:00")).toBe("wrong");
    expect(judge("9:00", "8:00 or 9:00")).toBe("wrong");
    expect(judge("£14.50", "14.5 pounds")).toBe("right");
    expect(judge("£14.50", "£14.50 for each child")).toBe("right");
    expect(judge("£14.50", "£14")).toBe("wrong");
    expect(judge("£14.50", "£145.0")).toBe("wrong");
    expect(judge("£14.50", "£14.50 or £18")).toBe("wrong");
    expect(judge("6 hours", "about six hours")).toBe("right");
    expect(judge("6 hours", "6 days")).toBe("wrong");
    expect(judge("020 7946 0143", "02079460143")).toBe("right");
    expect(judge("020 7946 0143", "020 7946 0134")).toBe("wrong");
  });

  it("matches short text word by word, numbers included", () => {
    expect(judge("14 Harbour Road", "14 Harbour Road, Portmere")).toBe("right");
    expect(judge("14 Harbour Road", "at 14 harbour road.")).toBe("right");
    expect(judge("14 Harbour Road", "Harbour Road")).toBe("wrong");
    expect(judge("14 Harbour Road", "41 Harbour Road")).toBe("wrong");
    expect(judge("a packed lunch", "packed lunches")).toBe("right");
    expect(judge("a packed lunch", "a waterproof coat")).toBe("wrong");
  });

  it("counts 'not stated' as a miss, whatever else the reply says", () => {
    expect(judge("Monday 1 March", "not stated")).toBe("not-stated");
    expect(judge("Monday 1 March", "Not stated, but probably Monday 1 March")).toBe("not-stated");
    expect(judge("Monday 1 March", "The text doesn't say.")).toBe("not-stated");
    expect(judge("no", "No information")).toBe("not-stated");
    expect(judge("yes", "unknown")).toBe("not-stated");
  });

  it("maps yes and no, and refuses a reply that is neither", () => {
    expect(judge("no", "No.")).toBe("right");
    expect(judge("no", "No, they do not")).toBe("right");
    expect(judge("no", "Yes")).toBe("wrong");
    expect(judge("yes", "yes!")).toBe("right");
    expect(judge("yes", "maybe")).toBe("invalid");
  });

  it("does not take a ramble that contains yes or no for a yes or a no", () => {
    expect(MAX_YES_NO_WORDS).toBe(6);
    expect(checkYesNoReply("No.")).toEqual({ ok: true, said: "no" });
    expect(checkYesNoReply("Answer: **Yes**, they do")).toEqual({ ok: true, said: "yes" });
    expect(checkYesNoReply("There is no mention of that.")).toEqual({ ok: true, said: "not stated" });
    // Six words still count; the seventh makes it a ramble, whatever it says.
    expect(checkYesNoReply("No, they do not need to")).toEqual({ ok: true, said: "no" });
    expect(checkYesNoReply("No, they do not need to rebook")).toEqual({
      ok: false,
      why: "The reply ran to 7 words: that is not a plain yes or no.",
    });
    const ramble = "I have read the text and I think the answer is yes";
    expect(checkYesNoReply(ramble)).toEqual({ ok: false, why: "The reply ran to 12 words: that is not a plain yes or no." });
    expect(checkYesNoReply("maybe")).toEqual({ ok: false, why: "The reply said neither yes nor no." });
    expect(checkYesNoReply("  ")).toEqual({ ok: false, why: "The reply was empty." });
    // The verdict follows: the ramble is right for nobody, although "yes" is in it.
    expect(judge("yes", ramble)).toBe("invalid");
    expect(judge("no", ramble)).toBe("invalid");
    expect(judge("yes", "Yes, it is")).toBe("right");
    // Length comes first, even for a long way of saying "not stated" (eight words here).
    expect(judge("no", "The text I was given does not say")).toBe("invalid");
  });

  it("does not take both, or a yes with a 'not' in it, for a plain yes or no", () => {
    // The question's own choices handed back, a contradiction, a yes that leads into a no.
    for (const reply of ["Yes or no", "yes/no", "Yes and no", "No, yes", "Yes, no need to rebook", "Correct, no need"]) {
      expect(checkYesNoReply(reply), reply).toEqual({ ok: false, why: "The reply said both yes and no." });
      expect(judge("yes", reply), reply).toBe("invalid");
      expect(judge("no", reply), reply).toBe("invalid");
    }
    expect(checkYesNoReply("Yes, not affected")).toEqual({
      ok: false,
      why: 'The reply said yes and "not": that is not a plain yes.',
    });
    expect(checkYesNoReply("Not yes")).toMatchObject({ ok: false });
    expect(checkYesNoReply("Yes, it isn't")).toMatchObject({ ok: false });
    expect(judge("yes", "Yes, not affected")).toBe("invalid");
    // A no that goes on to say "not" is the same answer twice, and a plain yes stays a yes.
    expect(checkYesNoReply("No, they do not")).toEqual({ ok: true, said: "no" });
    expect(checkYesNoReply("Yes, they do")).toEqual({ ok: true, said: "yes" });
  });

  it("does not pass a date, a time, a number or a phone number that the reply negates, or money in another currency", () => {
    expect(judge("Monday 1 March", "not on 1 March")).toBe("wrong");
    expect(judge("Monday 1 March", "never on 1 March")).toBe("wrong");
    expect(judge("9:00", "not at 9:00")).toBe("wrong");
    expect(judge("£14.50", "not £14.50")).toBe("wrong");
    expect(judge("020 7946 0143", "not 020 7946 0143")).toBe("wrong");
    expect(compareAnswer("Monday 1 March", "not on 1 March", TODAY).why).toBe(
      'The reply says "not"; the author\'s answer ("Monday 1 March") does not.',
    );
    // The author's own "not" is not held against the reader.
    expect(judge("not before 9:00", "not before 9:00")).toBe("right");
    // The same number in another currency is not the author's answer; with no currency named it still is.
    expect(judge("£14.50", "$14.50")).toBe("wrong");
    expect(judge("£14.50", "14.50 euros")).toBe("wrong");
    expect(judge("£14.50", "14.50")).toBe("right");
    expect(judge("£14.50", "14.50 pounds")).toBe("right");
    expect(compareAnswer("£14.50", "$14.50", TODAY).why).toBe('Not the currency or unit of the author\'s answer ("£14.50").');
  });

  it("refuses a reply that is not a short answer, even when the answer is somewhere in it", () => {
    const recital = "We will spend that weekend relocating the equipment, and we open at the new address on Monday 1 March";
    expect(checkReply(recital).ok).toBe(false);
    expect(judge("Monday 1 March", recital)).toBe("invalid");
    expect(judge("Monday 1 March", "   ")).toBe("invalid");
    // A model's own claim of success is not an answer.
    expect(judge("Monday 1 March", "I found it and it is correct")).toBe("wrong");
    expect(judge("no", "The answer is correct")).toBe("invalid");
  });

  it("does not pass a reply that holds the answer's words and says the opposite", () => {
    expect(judge("free", "free")).toBe("right");
    expect(judge("free", "not free")).toBe("wrong");
    expect(judge("free", "It isn't free")).toBe("wrong");
    expect(judge("a packed lunch", "no packed lunch needed")).toBe("wrong");
    expect(compareAnswer("free", "no longer free", TODAY).why).toBe('The reply says "no"; the author\'s answer ("free") does not.');
    // The author's own "not" is not held against the reader, and "No. 14" is a house number.
    expect(judge("not needed", "not needed")).toBe("right");
    expect(judge("14 Harbour Road", "No. 14 Harbour Road")).toBe("right");
  });

  it("does not pass a hedge of two numbers", () => {
    expect(judge("6 hours", "6 or 8 hours")).toBe("wrong");
    expect(judge("14 Harbour Road", "14 or 41 Harbour Road")).toBe("wrong");
    expect(judge("14 Harbour Road", "41 or 14 Harbour Road")).toBe("wrong");
    expect(compareAnswer("6 hours", "6 or 8 hours", TODAY).why).toBe("The reply gives another number too: 8.");
  });

  it("reads the many ways of saying 'it is not there' as not stated", () => {
    for (const reply of ["None", "Nothing stated", "No date given", "No time is mentioned", "Not sure", "no info", "I have no idea"]) {
      expect(judge("Monday 1 March", reply), reply).toBe("not-stated");
    }
    // Inside an answer, "nothing" is not a refusal to answer; and an author's own "nothing" can land.
    expect(judge("no", "No, nothing changes")).toBe("right");
    expect(judge("nothing", "Nothing")).toBe("right");
    expect(judge("nothing", "a packed lunch")).toBe("wrong");
  });

  it("never passes an answer it has nothing to compare with", () => {
    expect(judge("?", "anything at all")).toBe("wrong");
    expect(judge("on it", "it is on it")).toBe("right");
    expect(judge("on it", "under the table")).toBe("wrong");
    expect(holdsValue("Any text will do.", "?", TODAY)).toBe(false);
    expect(holdsValue("", "—", TODAY, false)).toBe(false);
    expect(checkSetup({ subject: "S", body: "Some text." }, [{ id: "a", question: "Q?", answer: "?!" }], TODAY).problems).toEqual([
      "Fact 1: the answer needs at least a word or a number.",
    ]);
  });

  it("knows whether a text holds a value", () => {
    const paragraph = "We open at the new address, 14 Harbour Road, on Mon 1st March. Call 020-7946-0143.";
    expect(holdsValue(paragraph, "Monday 1 March", TODAY)).toBe(true);
    expect(holdsValue(paragraph, "2 March", TODAY)).toBe(false);
    expect(holdsValue(paragraph, "14 Harbour Road", TODAY)).toBe(true);
    expect(holdsValue(paragraph, "Harbour Road 14", TODAY)).toBe(false);
    expect(holdsValue(paragraph, "Harbour Road 14", TODAY, false)).toBe(true);
    expect(holdsValue(paragraph, "020 7946 0143", TODAY)).toBe(true);
    expect(holdsValue(paragraph, "no", TODAY)).toBe(false);
  });

  it("holds a value word for word only when nothing about it changed", () => {
    // Another weekday's name on the right date.
    expect(holdsValue("We open on Tuesday 1 March.", "Monday 1 March", TODAY)).toBe(false);
    // A numeric date that reads two ways (1 March or 3 January) is not the author's "1 March", unless the author wrote it so.
    expect(holdsValue("We open on 01/03/2027.", "Monday 1 March", TODAY)).toBe(false);
    expect(holdsValue("We open on 01/03/2027.", "01/03/2027", TODAY)).toBe(true);
    expect(holdsValue("We open on 2027-03-01.", "Monday 1 March", TODAY)).toBe(true);
    expect(holdsValue("We open on 01/03/2027.", "Monday 1 March", TODAY, false)).toBe(true);
    expect(holdsValue("We open on 1 March.", "Monday 1 March", TODAY)).toBe(true);
    // A reader may find the day there all the same.
    expect(holdsValue("We open on Tuesday 1 March.", "Monday 1 March", TODAY, false)).toBe(true);
    // "9:00" is not "9 pm"; "9 am" is.
    expect(holdsValue("The water goes off at 9 pm.", "9:00", TODAY)).toBe(false);
    expect(holdsValue("The water goes off at 9 am.", "9:00", TODAY)).toBe(true);
    expect(holdsValue("The water goes off at 9 pm.", "9:00", TODAY, false)).toBe(true);
    // A phone number is a number of its own, not the start or the end of a longer one.
    expect(holdsValue("Call 020 7946 0143 0143.", "020 7946 0143", TODAY)).toBe(false);
    expect(holdsValue("Call 1020 7946 0143.", "020 7946 0143", TODAY)).toBe(false);
    expect(holdsValue("Call (020) 7946-0143. 14 lines are open.", "020 7946 0143", TODAY)).toBe(true);
    expect(holdsValue("Call 020.7946.0143 before 5 pm.", "020 7946 0143", TODAY)).toBe(true);
    // A number keeps the currency or per cent sign the author gave it, and gains none.
    expect(holdsValue("The trip costs £14.50 for each child.", "£14.50", TODAY)).toBe(true);
    expect(holdsValue("The trip costs 14.50 pounds for each child.", "£14.50", TODAY)).toBe(true);
    expect(holdsValue("The trip costs $14.50 for each child.", "£14.50", TODAY)).toBe(false);
    expect(holdsValue("The trip costs 14.50 for each child.", "£14.50", TODAY)).toBe(false);
    expect(holdsValue("The trip costs £14.50 for each child.", "14.50", TODAY)).toBe(false);
    expect(holdsValue("The fee is 120 ¥ a term.", "¥120", TODAY)).toBe(true);
    expect(holdsValue("The fee is 120 € a term.", "¥120", TODAY)).toBe(false);
    expect(holdsValue("Attendance was 95% last term.", "95%", TODAY)).toBe(true);
    expect(holdsValue("Attendance was 95 last term.", "95%", TODAY)).toBe(false);
    // A reader may find the number there all the same.
    expect(holdsValue("The trip costs $14.50 for each child.", "£14.50", TODAY, false)).toBe(true);
  });
});

describe("skim-test: the reading conditions are cut by code", () => {
  const notice: Notice = {
    subject: "Hall closed for repairs",
    body: [
      "Hello everyone,",
      "# What is happening\nThe roof of the hall is being repaired. It is a considerable undertaking for the committee.",
      "The hall is closed from **Wednesday 3 February** and the Hollowbrook contractors will be accommodated in the annexe. Dr. Singh has the keys.",
      "Classes move to the library. Nothing else changes.",
    ].join("\n\n"),
  };

  it("splits paragraphs and sentences, and keeps headings and bold apart", () => {
    const paragraphs = paragraphsOf(notice.body);
    expect(paragraphs.map((paragraph) => paragraph.index)).toEqual([1, 2, 3, 4]);
    expect(paragraphs[1]?.marked).toEqual(["What is happening"]);
    expect(paragraphs[2]?.marked).toEqual(["Wednesday 3 February"]);
    expect(paragraphs[2]?.plain).not.toMatch(/[*#]/);
    expect(sentencesOf("Dr. Okafor is at No. 14 until 9:00. Call 020 7946 0143. It costs £14.50. Thanks")).toEqual([
      "Dr. Okafor is at No. 14 until 9:00.",
      "Call 020 7946 0143.",
      "It costs £14.50.",
      "Thanks",
    ]);
  });

  it("builds each view of the notice", () => {
    expect(snippetFor(notice, "preview")).toBe(
      "Subject: Hall closed for repairs\nHello everyone, What is happening The roof of the hall is being repaired. It is a considerable undertaking for the committee. The hall is…",
    );
    expect(snippetFor(notice, "first").split("\n")).toEqual([
      "Hello everyone,",
      "What is happening",
      "The hall is closed from Wednesday 3 February and the Hollowbrook contractors will be accommodated in the annexe.",
      "Classes move to the library.",
    ]);
    expect(snippetFor(notice, "marked").split("\n")).toEqual([
      "Hall closed for repairs",
      "What is happening",
      "Wednesday 3 February",
    ]);
    const body = paragraphsOf(notice.body).map((paragraph) => paragraph.plain).join("\n\n");
    const half = snippetFor(notice, "half");
    expect(half.endsWith("…")).toBe(true);
    expect(wordsOf(half).length).toBe(Math.ceil(wordsOf(body).length / 2));
    expect(body.startsWith(half.slice(0, -1))).toBe(true);
  });

  it("masks long words but not dates, numbers or names", () => {
    const masked = snippetFor(notice, "masked");
    expect(masked).toContain(`It is a ${MASK} ${MASK} for the committee.`);
    expect(masked).toContain(`Wednesday 3 February and the Hollowbrook ${MASK} will be ${MASK} in the annexe`);
    expect(maskLongWords("Considerable effort. Unfortunately so.")).toBe(`${MASK} effort. ${MASK} so.`);
    expect(maskLongWords("See you in September at Featherstonehaugh Hall")).toBe("See you in September at Featherstonehaugh Hall");
  });

  it("never shows a reader more than 120 words or 140 characters of preview", () => {
    const long: Notice = {
      subject: "A long one",
      body: Array.from({ length: 12 }, (_, at) => `Paragraph ${at + 1} starts here and goes on. ${"More words follow in this paragraph. ".repeat(12)}`).join("\n\n"),
    };
    const facts: Fact[] = [{ id: "a", question: "Is it long?", answer: "yes", opposite: "Is it short?" }];
    const plan = planRun(long, facts, TODAY);
    expect(plan.asks.length).toBeGreaterThan(20);
    for (const ask of plan.asks) expect(wordsOf(ask.snippet).length, ask.id).toBeLessThanOrEqual(MAX_SNIPPET_WORDS);
    const preview = snippetFor(long, "preview").split("\n")[1] ?? "";
    expect(preview.length).toBeLessThanOrEqual(PREVIEW_CHARS + 1);
  });
});

describe("skim-test: the plan and the grid", () => {
  it("asks a yes or no fact both ways on the same text, and never puts the answer in the prompt", () => {
    const plan = planRun(clinic.notice, clinic.facts, TODAY);
    const rebook = plan.asks.filter((ask) => ask.factId === "rebook" && ask.condition === "preview");
    expect(rebook.map((ask) => [ask.phrasing, ask.expected])).toEqual([
      ["main", "no"],
      ["opposite", "yes"],
    ]);
    expect(rebook[0]?.snippet).toBe(rebook[1]?.snippet);
    const previewDate = plan.asks.find((ask) => ask.factId === "open" && ask.condition === "preview")!;
    expect(readPrompt(previewDate)).not.toContain("1 March");
    expect(readPrompt(previewDate)).toContain(previewDate.question);
  });

  it("reads a value fact alone only where its value is, and a yes or no in every real paragraph", () => {
    const plan = planRun(clinic.notice, clinic.facts, TODAY);
    const alone = (factId: string) =>
      plan.asks.filter((ask) => ask.condition === "alone" && ask.factId === factId && ask.phrasing === "main").map((ask) => ask.paragraph);
    expect(plan.homes).toEqual({ open: [4], address: [3], phone: [7] });
    expect(alone("open")).toEqual([4]);
    expect(alone("address")).toEqual([3]);
    // Not the greeting (paragraph 1) and not the sign-off (paragraph 8).
    expect(alone("rebook")).toEqual([2, 3, 4, 5, 6, 7]);
  });

  const reading = (askId: string, status: Reading["verdict"]["status"]): Reading => ({
    askId,
    replies: ["x"],
    calls: 1,
    verdict: { status, why: "" },
  });

  it("passes a yes or no cell only when both phrasings are right", () => {
    const facts: Fact[] = [{ id: "f", question: "Is it open?", answer: "yes", opposite: "Is it closed?" }];
    const notice: Notice = { subject: "S", body: "The shop is open all week and it is never closed on a weekday." };
    const plan = planRun(notice, facts, TODAY);
    const ids = plan.asks.filter((ask) => ask.condition === "half").map((ask) => ask.id);
    // On the blank text this reader says "not stated", as it should.
    const control = controlAsks(plan, "f").map((ask) => reading(ask.id, "not-stated"));
    const grid = (a: Reading["verdict"]["status"], b: Reading["verdict"]["status"]) =>
      cellOf(buildGrid(plan, facts, [...control, reading(ids[0]!, a), reading(ids[1]!, b)]), "f", "half")?.state;
    expect(grid("right", "right")).toBe("pass");
    expect(grid("right", "wrong")).toBe("guess");
    expect(grid("wrong", "right")).toBe("guess");
    expect(grid("right", "not-stated")).toBe("miss");
    expect(grid("wrong", "wrong")).toBe("wrong");
    // No clear answer, even when asked twice: its own mark, not "not found".
    expect(grid("invalid", "not-stated")).toBe("unclear");
    expect(grid("invalid", "invalid")).toBe("unclear");
    // A wrong answer or a caught guess says more than an unclear one.
    expect(grid("invalid", "wrong")).toBe("wrong");
    expect(cellOf(buildGrid(plan, facts, [...control, reading(ids[0]!, "invalid"), reading(ids[1]!, "right")]), "f", "half")).toMatchObject({
      state: "unclear",
      reason: "No clear answer, even when asked twice.",
    });
    // One reading in, one to go: the cell is not decided.
    expect(cellOf(buildGrid(plan, facts, [...control, reading(ids[0]!, "right")]), "f", "half")?.state).toBe("pending");
  });

  it("does not count a yes or no that the reader also finds on a blank text", () => {
    const facts: Fact[] = [{ id: "f", question: "Is it open?", answer: "yes", opposite: "Is it closed?" }];
    const notice: Notice = { subject: "S", body: "The shop is open all week and it is never closed on a weekday." };
    const plan = planRun(notice, facts, TODAY);
    // The control is the first thing read, in both phrasings, and shows nothing of the notice.
    expect(plan.asks.slice(0, 2).map((ask) => [ask.condition, ask.phrasing, ask.snippet, ask.expected])).toEqual([
      ["blank", "main", BLANK_TEXT, "yes"],
      ["blank", "opposite", BLANK_TEXT, "no"],
    ]);
    const ids = plan.asks.filter((ask) => ask.condition === "half").map((ask) => ask.id);
    const bothRight = [reading(ids[0]!, "right"), reading(ids[1]!, "right")];
    const control = (a: Reading["verdict"]["status"], b: Reading["verdict"]["status"]) => {
      const asks = controlAsks(plan, "f");
      return buildGrid(plan, facts, [reading(asks[0]!.id, a), reading(asks[1]!.id, b), ...bothRight]);
    };
    // Both of the author's answers with nothing to read: the reader answers the questions, not the text.
    const blind = control("right", "right");
    expect(blind.blind).toEqual(["f"]);
    expect(cellOf(blind, "f", "half")).toMatchObject({
      state: "guess",
      reason: "The reader gives these answers on a blank text too: a guess from the questions, so it does not count.",
    });
    expect(blind.passed).toBe(0);
    // Any other outcome on the blank text leaves the cell to its own readings.
    for (const [a, b] of [["not-stated", "not-stated"], ["right", "wrong"], ["wrong", "right"], ["invalid", "right"]] as const) {
      const grid = control(a, b);
      expect(grid.blind).toEqual([]);
      expect(cellOf(grid, "f", "half")?.state).toBe("pass");
    }
    // Until the control is read, no yes or no cell is decided.
    expect(cellOf(buildGrid(plan, facts, bothRight), "f", "half")?.state).toBe("pending");
    // A fact with a value has no control: nobody guesses a date.
    expect(controlAsks(planRun(clinic.notice, clinic.facts, TODAY), "open")).toEqual([]);
  });

  it("counts the score from verdicts alone", () => {
    const plan = planRun(clinic.notice, clinic.facts, TODAY);
    const none = buildGrid(plan, clinic.facts, []);
    expect([none.passed, none.total, none.percent, none.complete]).toEqual([0, 24, 0, false]);
    const right = (ask: { id: string; condition: string }) => reading(ask.id, ask.condition === "blank" ? "not-stated" : "right");
    const all = buildGrid(plan, clinic.facts, plan.asks.map(right));
    expect([all.passed, all.percent, all.complete]).toEqual([24, 100, true]);
    // "Right" everywhere, the blank text included: the yes or no fact's six cells do not count.
    const everywhere = buildGrid(plan, clinic.facts, plan.asks.map((ask) => reading(ask.id, "right")));
    expect([everywhere.passed, everywhere.percent, everywhere.blind]).toEqual([18, 75, ["rebook"]]);
    const silent = buildGrid(plan, clinic.facts, plan.asks.map((ask) => reading(ask.id, "not-stated")));
    expect([silent.passed, silent.percent, silent.complete]).toEqual([0, 0, true]);
  });

  it("decides without a reading when there is nothing a reader could find", () => {
    const notice: Notice = { subject: "", body: "We are moving soon. More news will follow by post." };
    const facts: Fact[] = [{ id: "when", question: "When is the move?", answer: "1 March" }];
    const plan = planRun(notice, facts, TODAY);
    // No subject, no heading, no bold: that reader has nothing. No paragraph holds the date.
    expect(plan.asks.filter((ask) => ask.condition === "marked" || ask.condition === "alone")).toEqual([]);
    const grid = buildGrid(plan, facts, plan.asks.map((ask) => reading(ask.id, "not-stated")));
    expect(cellOf(grid, "when", "marked")).toMatchObject({ state: "miss", reason: "This reader had nothing to read." });
    expect(cellOf(grid, "when", "alone")?.reason).toContain("No paragraph says this answer");
    expect(checkSetup(notice, facts, TODAY).warnings[0]?.text).toContain('never says "1 March"');
  });

  it("stops a run that cannot be judged fairly", () => {
    const body = "Some text that is long enough to be a notice.";
    const problems = (facts: Fact[], text = body) => checkSetup({ subject: "S", body: text }, facts, TODAY).problems;
    expect(problems([{ id: "a", question: "Is it on?", answer: "yes" }])[0]).toContain("add the opposite question");
    expect(problems([{ id: "a", question: "Is it on?", answer: "yes", opposite: "is it on" }])[0]).toContain("different question");
    expect(problems([{ id: "a", question: "", answer: "x" }])[0]).toContain("needs a question");
    expect(problems([])).toEqual(["Add at least one fact the reader must get."]);
    expect(problems([{ id: "a", question: "Q?", answer: "x" }], "  \n\n ")[0]).toContain("Write or paste a notice");
    expect(problems(clinic.facts, clinic.notice.body)).toEqual([]);
  });

  it("words its set-up messages as what code does, not as a promise about readers", () => {
    const notice: Notice = { subject: "Closed on 1 March", body: "We are moving soon. More news will follow by post." };
    const facts: Fact[] = [{ id: "when", question: "When is the move?", answer: "1 March" }];
    // The subject says it, so a reader of the preview can find it: the warning does not say "every reader".
    expect(checkSetup(notice, facts, TODAY).warnings).toEqual([
      {
        factId: "when",
        text: 'The body of the notice never says "1 March". The one-paragraph reader is not asked for it, and the other readers are unlikely to find it.',
      },
    ]);
    expect(planRun(notice, facts, TODAY).asks.filter((ask) => ask.condition === "alone")).toEqual([]);
    const yesNo: Fact[] = [{ id: "a", question: "Is it on?", answer: "yes" }];
    expect(checkSetup(notice, yesNo, TODAY).problems).toEqual([
      "Fact 1 is a yes or no: add the opposite question, so that a reader who always says yes, or always no, fails.",
    ]);
  });
});

describe("skim-test: the size of a run is counted, not rounded", () => {
  it("counts readers, questions, readings and calls from the plan", () => {
    const sizes = Object.fromEntries(
      SAMPLES.map((sample) => [sample.id, runSize(planRun(sample.notice, sample.facts, TODAY), sample.facts)]),
    );
    expect(sizes).toEqual({
      clinic: { readers: 6, facts: 4, questions: 5, readings: 42, control: 2, calls: 42, maxCalls: 84 },
      trip: { readers: 6, facts: 4, questions: 5, readings: 44, control: 2, calls: 44, maxCalls: 88 },
      water: { readers: 6, facts: 4, questions: 5, readings: 40, control: 2, calls: 40, maxCalls: 80 },
    });
    // The number in the "why local" text is the clinic's, not a round figure.
    expect(meta.whyLocal).toContain(`${sizes.clinic!.calls} small model calls`);
  });

  it("counts a question put twice to the same text as one call", async () => {
    const notice: Notice = { subject: "", body: "The shop is open on Sunday 3 January from 10:00." };
    const facts: Fact[] = [{ id: "day", question: "When is the shop open?", answer: "Sunday 3 January" }];
    const plan = planRun(notice, facts, TODAY);
    expect(runSize(plan, facts)).toEqual({ readers: 6, facts: 1, questions: 1, readings: 5, control: 0, calls: 2, maxCalls: 4 });
    const engine = createScriptedEngine({ brain: () => brain });
    const readings = await runReadings(engine, plan, facts, TODAY);
    expect(runCost(readings)).toEqual({ readings: 5, calls: 2, askedAgain: 0, reused: 3 });
    expect(engine.getStats().calls).toBe(2);
    expect(costLine(readings)).toBe(
      "5 readings took 2 calls to the reader: 3 readings repeated a question already put to the same text and took no new call.",
    );
  });

  it("counts what a run really cost, refused replies included", async () => {
    const engine = createScriptedEngine({ brain: () => brain });
    const plan = planRun(clinic.notice, clinic.facts, TODAY);
    const size = runSize(plan, clinic.facts);
    const readings = await runReadings(engine, plan, clinic.facts, TODAY);
    const cost = runCost(readings);
    expect(cost).toEqual({ readings: 42, calls: 45, askedAgain: 3, reused: 0 });
    expect(cost.calls).toBe(engine.getStats().calls);
    // Never fewer calls than the plan said, never more than twice as many.
    expect(cost.calls).toBeGreaterThanOrEqual(size.calls);
    expect(cost.calls).toBeLessThanOrEqual(size.maxCalls);
    expect(costLine(readings)).toBe("42 readings took 45 calls to the reader: 3 first replies were refused and asked for once more.");
    expect(costLine(readings.slice(0, 1))).toBe("1 reading took 1 call to the reader.");
  });
});

describe("skim-test: checking the lines a model wrote for the top", () => {
  const facts = clinic.facts.filter((fact) => fact.id !== "rebook");
  const check = (reply: string) => checkLines(reply, facts, clinic.notice, TODAY);
  const good = [
    "The clinic opens at the new address on Monday 1 March.",
    "The new address is 14 Harbour Road.",
    "The phone number is 020 7946 0143.",
  ];

  it("accepts lines that hold every answer, tidied of bullets and chatter", () => {
    const result = check(`Here are the sentences:\n1. ${good[0]}\n- **${good[1]}**\n"${good[2]}"\nWe look forward to seeing you!`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.lines.map((line) => line.text)).toEqual(good);
    expect(result.lines.map((line) => line.factIds)).toEqual([["open"], ["address"], ["phone"]]);
    expect(result.dropped).toEqual(["Here are the sentences:", "We look forward to seeing you!"]);
  });

  it("accepts one sentence that carries two answers, and a date written another way", () => {
    const result = check("We open at 14 Harbour Road on 1 March 2027. Our phone number is still 020 7946 0143");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.lines).toEqual([
      { text: "We open at 14 Harbour Road on 1 March 2027.", factIds: ["open", "address"] },
      { text: "Our phone number is still 020 7946 0143.", factIds: ["phone"] },
    ]);
  });

  it("refuses a reply that lost an answer", () => {
    expect(check(good.slice(0, 2).join("\n"))).toEqual({
      ok: false,
      problem: 'The reply left out or changed "020 7946 0143".',
    });
    expect(check("")).toEqual({ ok: false, problem: "The reply was empty." });
  });

  it("refuses a reply that changed a date, a house number or a digit", () => {
    expect(check([good[0]!.replace("1 March", "1 May"), good[1], good[2]].join("\n"))).toMatchObject({
      ok: false,
      problem: 'The reply left out or changed "Monday 1 March".',
    });
    expect(check([good[0], good[1]!.replace("14", "41"), good[2]].join("\n"))).toMatchObject({
      ok: false,
      problem: 'The reply left out or changed "14 Harbour Road".',
    });
    expect(check([good[0], good[1], good[2]!.replace("0143", "0134")].join("\n")).ok).toBe(false);
  });

  it("refuses a reply that adds a date, a time or a number of its own", () => {
    expect(check([`${good[0]!.slice(0, -1)} at 7:30.`, good[1], good[2]].join("\n"))).toEqual({
      ok: false,
      problem: 'The reply adds "7:30", which is not in the notice.',
    });
    expect(check([good[0], `${good[1]!.slice(0, -1)}, 300 metres from the station.`, good[2]].join("\n"))).toMatchObject({
      ok: false,
      problem: 'The reply adds "300", which is not in the notice.',
    });
    expect(check([good[0], good[1], `${good[2]!.slice(0, -1)} until 3 April.`].join("\n"))).toMatchObject({ ok: false });
    // The model never saw the notice. A date that happens to be in it ("since 5 October") is not this line's answer.
    expect(check([good[0], good[1], `${good[2]!.slice(0, -1)}, as it has been since 5 October.`].join("\n"))).toEqual({
      ok: false,
      problem: '"5 October" is not the answer to its line\'s question: a line may hold only its own answer.',
    });
    // Nor is another fact's answer: two dates in one line is a hedge.
    const hedge = "The clinic opens at the new address on Friday 26 February or Monday 1 March.";
    expect(check([hedge, good[1], good[2]].join("\n"))).toMatchObject({ ok: false });
  });

  it("refuses bare values, questions and a line that rambles", () => {
    expect(check("Monday 1 March\n14 Harbour Road\n020 7946 0143")).toMatchObject({
      ok: false,
      problem: '"Monday 1 March" is not a full sentence.',
    });
    expect(check(`Is it true that the clinic opens on Monday 1 March?\n${good[1]}\n${good[2]}`)).toMatchObject({ ok: false });
    const ramble = `${"We are very happy to say that ".repeat(6)}the clinic opens on Monday 1 March.`;
    expect(check(`${ramble}\n${good[1]}\n${good[2]}`)).toMatchObject({ ok: false });
  });

  it("refuses an answer that sits with another question", () => {
    const dates: Fact[] = [
      { id: "form", question: "When is the permission form due?", answer: "Friday 8 January" },
      { id: "visit", question: "When is the visit to the farm?", answer: "Thursday 21 January" },
    ];
    const right = "The permission form is due on Friday 8 January.\nThe visit to the farm is on Thursday 21 January.";
    expect(checkLines(right, dates, trip.notice, TODAY).ok).toBe(true);
    // Both dates are there, each in a full sentence: only their places are swapped.
    const swapped = "The permission form is due on Thursday 21 January.\nThe visit to the farm is on Friday 8 January.";
    expect(checkLines(swapped, dates, trip.notice, TODAY)).toEqual({
      ok: false,
      problem: "The answers are not in the order of the questions, so one may sit with the wrong question.",
    });
    // In order, but each answer under another question's words.
    expect(check("The phone number is Monday 1 March.\nThe clinic opens at 14 Harbour Road.\nThe new address is 020 7946 0143.")).toEqual({
      ok: false,
      problem: '"The phone number is Monday 1 March." does not use the words of its question.',
    });
    // One line with both dates, then the second fact's own line: the first line holds a date that is not its own.
    const both = "The permission form is due on Friday 8 January or Thursday 21 January.\nThe visit to the farm is on Thursday 21 January.";
    expect(checkLines(both, dates, trip.notice, TODAY)).toEqual({
      ok: false,
      problem: '"Thursday 21 January" is not the answer to its line\'s question: a line may hold only its own answer.',
    });
    expect(keyWordsOf("When does the clinic open at the new address?")).toEqual(["clinic", "open", "new", "address"]);
    expect(keyWordsOf("What is it?")).toEqual([]);
  });

  it("refuses a line that turns its fact round", () => {
    expect(check(["The clinic does not open at the new address on Monday 1 March.", good[1], good[2]].join("\n"))).toEqual({
      ok: false,
      problem: '"The clinic does not open at the new address on Monday 1 March." says "not", which its question and answer do not.',
    });
    expect(check([good[0], "The new address isn't 14 Harbour Road.", good[2]].join("\n"))).toMatchObject({ ok: false });
    // A question or an answer that says "not" itself may be answered with one.
    const facts: Fact[] = [{ id: "a", question: "When is the pool not open?", answer: "Friday 5 March" }];
    const notice: Notice = { subject: "Pool", body: "The pool is closed for cleaning on Friday 5 March." };
    expect(checkLines("The pool is not open on Friday 5 March.", facts, notice, TODAY).ok).toBe(true);
  });

  it("refuses a line that gives the answer in another currency, or without its currency", () => {
    const valueFacts = trip.facts.filter((fact) => fact.id !== "uniform");
    const lines = ["The permission form is due on Friday 8 January.", "The trip costs £14.50.", "Children should bring a packed lunch."].join("\n");
    const line = (text: string) => checkLines(text, valueFacts, trip.notice, TODAY);
    expect(line(lines).ok).toBe(true);
    for (const changed of ["$14.50", "14.50 euros", "14.50"]) {
      expect(line(lines.replace("£14.50", changed)), changed).toEqual({
        ok: false,
        problem: 'The reply left out or changed "£14.50".',
      });
    }
    expect(line(lines.replace("£14.50", "14.50 pounds")).ok).toBe(true);
  });

  it("knows more negating words than 'not', with or without an apostrophe", () => {
    for (const line of [
      "Nobody opens the clinic at the new address on Monday 1 March.",
      "Nothing opens at the clinic's new address on Monday 1 March.",
      "The clinic opens nowhere near the new address on Monday 1 March.",
      "The clinic doesnt open at the new address on Monday 1 March.",
      "The clinic doesn’t open at the new address on Monday 1 March.",
      "The clinic wont open at the new address on Monday 1 March.",
    ]) {
      expect(negationSlip(line, clinic.facts.slice(0, 1)), line).toContain("which its question and answer do not");
      expect(check([line, good[1], good[2]].join("\n")).ok, line).toBe(false);
    }
    // Still a word list. What is not on it passes, and the page says the filter is one.
    expect(negationSlip("The clinic fails to open at the new address on Monday 1 March.", clinic.facts.slice(0, 1))).toBeNull();
  });

  it("refuses a line that drops the 'not' of its question", () => {
    const pool: Fact[] = [{ id: "a", question: "When is the pool not open?", answer: "Friday 5 March" }];
    const notice: Notice = { subject: "Pool", body: "The pool is closed for cleaning on Friday 5 March." };
    expect(checkLines("The pool is not open on Friday 5 March.", pool, notice, TODAY).ok).toBe(true);
    expect(checkLines("The pool is open on Friday 5 March.", pool, notice, TODAY)).toEqual({
      ok: false,
      problem: '"The pool is open on Friday 5 March." leaves out the "not" of its question.',
    });
    const bring: Fact[] = [{ id: "b", question: "What should children not bring?", answer: "mobile phones" }];
    const letter: Notice = { subject: "Trip", body: "Children should not bring mobile phones on the trip." };
    expect(checkLines("Children should bring mobile phones.", bring, letter, TODAY)).toEqual({
      ok: false,
      problem: '"Children should bring mobile phones." leaves out the "not" of its question.',
    });
    // Any negating word keeps the turn: "not", "n't", "never".
    for (const line of ["Children should not bring mobile phones.", "Children shouldn't bring mobile phones.", "Children must never bring mobile phones."]) {
      expect(checkLines(line, bring, letter, TODAY).ok, line).toBe(true);
    }
    // A "no" inside the answer is kept by the word-for-word rule.
    const dress: Fact[] = [{ id: "c", question: "What is the dress code?", answer: "no uniform" }];
    const school: Notice = { subject: "Trip", body: "The dress code for the day is no uniform." };
    expect(checkLines("The dress code is no uniform.", dress, school, TODAY).ok).toBe(true);
    expect(checkLines("The dress code is uniform.", dress, school, TODAY)).toEqual({
      ok: false,
      problem: 'The reply left out or changed "no uniform".',
    });

    // The filter itself, both ways round, and what it cannot see.
    expect(negationSlip("The pool is open on Friday 5 March.", pool)).toContain('leaves out the "not"');
    expect(negationSlip("The pool is not open on Friday 5 March.", pool)).toBeNull();
    expect(negationSlip("The clinic never opens on Monday 1 March.", clinic.facts.slice(0, 1))).toBe(
      '"The clinic never opens on Monday 1 March." says "never", which its question and answer do not.',
    );
    // It is a word filter: a "not" moved to another word passes it. The page says so.
    expect(negationSlip("The pool is not closed on Friday 5 March.", pool)).toBeNull();
  });

  it("keeps negations in the finished rewrite: no 'not' added or dropped, and a moved sentence whole", () => {
    const pool: Fact[] = [{ id: "a", question: "When is the pool not open?", answer: "Friday 5 March" }];
    const notice: Notice = { subject: "Pool", body: "Dear swimmers,\n\nThe pool is closed for cleaning on Friday 5 March." };
    const kept: BlockLine[] = [{ text: "The pool is not open on Friday 5 March.", by: "model", factIds: ["a"] }];
    expect(verifyRewrite(notice, buildRewrite(notice, kept), pool, kept, TODAY)).toEqual({ ok: true });
    const dropped: BlockLine[] = [{ text: "The pool is open on Friday 5 March.", by: "model", factIds: ["a"] }];
    expect(verifyRewrite(notice, buildRewrite(notice, dropped), pool, dropped, TODAY)).toEqual({
      ok: false,
      problem: '"The pool is open on Friday 5 March." leaves out the "not" of its question.',
    });
    const added: BlockLine[] = [
      { text: "The clinic does not open at the new address on Monday 1 March.", by: "model", factIds: ["open"] },
    ];
    expect(verifyRewrite(clinic.notice, buildRewrite(clinic.notice, added), clinic.facts, added, TODAY)).toEqual({
      ok: false,
      problem: '"The clinic does not open at the new address on Monday 1 March." says "not", which its question and answer do not.',
    });

    // A yes or no sentence is moved whole. "No need to rebook" cannot come back as "need to rebook":
    // every word of that part is in the original, in order, and it is still refused.
    const whole = "You do not need to rebook: every existing appointment stays as booked, with the same dentist and at the same time.";
    const part = "need to rebook: every existing appointment stays as booked, with the same dentist and at the same time.";
    expect(clinic.notice.body).toContain(part);
    const moved = (text: string): BlockLine[] => [{ text, by: "code", factIds: ["rebook"] }];
    expect(verifyRewrite(clinic.notice, buildRewrite(clinic.notice, moved(whole)), clinic.facts, moved(whole), TODAY)).toEqual({ ok: true });
    expect(verifyRewrite(clinic.notice, buildRewrite(clinic.notice, moved(part)), clinic.facts, moved(part), TODAY)).toEqual({
      ok: false,
      problem: "A moved sentence is not word for word from the original.",
    });
  });

  it("takes no part of a sentence that a line break cut in two for a sentence", () => {
    // A pasted email with hard line breaks: the second line alone has lost its "not".
    const wrapped = paragraphsOf("Some of you asked about this. You do not\nneed to rebook any existing appointment. Thank you to all.")[0]!;
    expect(sentencesOf(wrapped.plain)).toContain("need to rebook any existing appointment.");
    expect(liftCandidates(wrapped)).toEqual(["Some of you asked about this.", "Thank you to all."]);
    // A title at the end of a line is not the end of a sentence.
    expect(liftCandidates(paragraphsOf("Please do not ask Dr.\nSingh to rebook your appointment.")[0]!)).toEqual([]);
    // A heading or a short greeting on the line above does not make the next line a part.
    expect(liftCandidates(paragraphsOf("# Appointments\nYou do not need to rebook.")[0]!)).toEqual(["You do not need to rebook."]);
    expect(liftCandidates(paragraphsOf("Dear patients,\nYou do not need to rebook.")[0]!)).toEqual(["You do not need to rebook."]);
    // The lines of a sign-off are not sentences.
    expect(liftCandidates(paragraphsOf("Kind regards,\nMrs Okafor\nYear 4 class teacher")[0]!)).toEqual([]);
    // The end of the paragraph ends a sentence whose full stop is missing; the end of a line in the middle does not.
    expect(liftCandidates(paragraphsOf("Thank you all. You do not need to rebook")[0]!)).toEqual(["You do not need to rebook"]);
    expect(liftCandidates(paragraphsOf("You do not need to rebook\nYour slot stays as booked.")[0]!)).toEqual([]);
    expect(liftCandidates(paragraphsOf("We will write again soon. You do not\nneed to rebook any appointment")[0]!)).toEqual(["We will write again soon."]);
    // Every sentence of the bundled notices that was a candidate before still is: they end in a full stop.
    for (const sample of SAMPLES) {
      for (const paragraph of paragraphsOf(sample.notice.body)) {
        const before = sentencesOf(paragraph.plain).filter((sentence) => {
          const count = wordsOf(sentence).length;
          return count >= 4 && count <= MAX_LIFT_WORDS && !sentence.endsWith("?");
        });
        const dropped = before.filter((sentence) => !liftCandidates(paragraph).includes(sentence));
        // Only the last line of a sign-off ("The Brightsmile team" is three words; "Year 4 class teacher" is four).
        expect(dropped.every((sentence) => !/[.!]$/.test(sentence)), `${sample.id} ${paragraph.index}`).toBe(true);
      }
    }

    // And the last check refuses the part, although every word of it is in the original, in order.
    const notice: Notice = {
      subject: "Appointments",
      body: "Dear patients,\n\nSome of you asked about your bookings. You do not\nneed to rebook any existing appointment. Every slot stays as booked.",
    };
    const facts: Fact[] = [{ id: "rebook", question: "Do patients need to rebook?", answer: "no", opposite: "Does every slot stay as booked?" }];
    const part = "need to rebook any existing appointment.";
    expect(notice.body).toContain(part);
    const moved: BlockLine[] = [{ text: part, by: "code", factIds: ["rebook"] }];
    expect(verifyRewrite(notice, buildRewrite(notice, moved), facts, moved, TODAY)).toEqual({
      ok: false,
      problem: "A moved sentence is not word for word from the original.",
    });
  });

  it("tests no sentence longer than a moved passage may be", () => {
    const long = `The committee has decided that ${"very ".repeat(MAX_LIFT_WORDS)}little will change.`;
    const paragraph = paragraphsOf(`${long} You do not need to rebook. Is that clear?`)[0]!;
    expect(wordsOf(long).length).toBeGreaterThan(MAX_LIFT_WORDS);
    // Not the long sentence, not the question: so a reader is never shown more than 45 words to test one.
    expect(liftCandidates(paragraph)).toEqual(["You do not need to rebook."]);
    expect(MAX_LIFT_WORDS).toBeLessThanOrEqual(MAX_SNIPPET_WORDS);
  });

  it("refuses a name, a weekday or a numbered thing the notice does not have", () => {
    expect(check([good[0], "The new address is 14 Harbour Road, Springfield.", good[2]].join("\n"))).toEqual({
      ok: false,
      problem: 'The reply adds "Springfield", which is not in the notice.',
    });
    expect(check([good[0], "The new address is 14 Harbour Road on the 3rd floor.", good[2]].join("\n"))).toEqual({
      ok: false,
      problem: 'The reply adds "3rd", which is not in the notice.',
    });
    // The filter cannot tell a name from any other first word, which always has a capital. The page says "after the first".
    expect(check([good[0], "Springfield has the new address, 14 Harbour Road.", good[2]].join("\n")).ok).toBe(true);
    // A name the notice does use is not an addition.
    expect(check([good[0], "The new address is 14 Harbour Road, near Portmere station.", good[2]].join("\n")).ok).toBe(true);

    const facts: Fact[] = [{ id: "a", question: "When does the hall open?", answer: "1 March" }];
    const notice: Notice = { subject: "Hall", body: "The hall opens again on 1 March." };
    const line = (text: string) => checkLines(text, facts, notice, TODAY);
    // 1 March 2027 is a Monday. The author did not say so; the model may, but may not say Tuesday.
    expect(line("The hall opens on Monday 1 March.").ok).toBe(true);
    expect(line("The hall opens on Tuesday 1 March.")).toEqual({
      ok: false,
      problem: 'The reply adds "Tuesday 1 March", which is not in the notice.',
    });
    expect(line("The hall opens on 1 March, not on Tuesday.")).toMatchObject({ ok: false });
  });

  it("refuses a changed weekday, a time moved to the evening and a phone number with digits added", () => {
    expect(check(["The clinic opens at the new address on Tuesday 1 March.", good[1], good[2]].join("\n"))).toEqual({
      ok: false,
      problem: 'The reply left out or changed "Monday 1 March".',
    });
    expect(check([good[0], good[1], "The phone number is 020 7946 0143 0143."].join("\n"))).toEqual({
      ok: false,
      problem: 'The reply left out or changed "020 7946 0143".',
    });
    expect(check([good[0], good[1], "The phone number is 020 7946 0143 14."].join("\n"))).toMatchObject({ ok: false });
    const valueFacts = water.facts.filter((fact) => fact.id !== "heating");
    const lines = ["The water is off on Tuesday 12 January.", "The water goes off at 9:00.", "The water is off for 6 hours."];
    expect(checkLines(lines.join("\n"), valueFacts, water.notice, TODAY).ok).toBe(true);
    expect(checkLines(lines.join("\n").replace("9:00", "9 pm"), valueFacts, water.notice, TODAY)).toEqual({
      ok: false,
      problem: 'The reply left out or changed "9:00".',
    });
    expect(checkLines(lines.join("\n").replace("9:00.", "9:00, not 9 pm."), valueFacts, water.notice, TODAY)).toMatchObject({
      ok: false,
    });
  });

  it("lets a line repeat a number from its own question", () => {
    const facts: Fact[] = [{ id: "a", question: "When does phase 3 start?", answer: "1 March" }];
    const notice: Notice = { subject: "Works", body: "The third phase starts on 1 March." };
    expect(checkLines("Phase 3 starts on 1 March.", facts, notice, TODAY).ok).toBe(true);
    expect(checkLines("Phase 4 starts on 1 March.", facts, notice, TODAY)).toMatchObject({ ok: false });
  });

  it("puts the lines on top, after the greeting, and leaves every original paragraph alone", () => {
    const lines = good.map((text, at) => ({ text, factIds: [facts[at]!.id] }));
    const lift = { factId: "rebook", paragraph: 6, sentence: "You do not need to rebook: every existing appointment stays as booked, with the same dentist and at the same time." };
    const block = assembleBlock(clinic.facts, lines, [lift]);
    // The author's fact order, not the model's.
    expect(block.map((line) => [line.by, line.factIds[0]])).toEqual([
      ["model", "open"],
      ["model", "address"],
      ["code", "rebook"],
      ["model", "phone"],
    ]);
    const rewritten = buildRewrite(clinic.notice, block);
    const after = paragraphsOf(rewritten.body);
    const before = paragraphsOf(clinic.notice.body);
    expect(after[0]?.plain).toBe("Dear patients,");
    expect(after.slice(1, 5).map((paragraph) => paragraph.raw)).toEqual(block.map((line) => `**${line.text}**`));
    expect(after.slice(5).map((paragraph) => paragraph.raw)).toEqual(before.slice(1).map((paragraph) => paragraph.raw));
    expect(verifyRewrite(clinic.notice, rewritten, clinic.facts, block, TODAY)).toEqual({ ok: true });
    // A second rewrite does not stack the same lines again.
    expect(buildRewrite(rewritten, block).body).toBe(rewritten.body);

    // The last check refuses a finished text that lost or changed anything.
    const lost = { ...rewritten, body: rewritten.body.replace(before[4]!.raw, "") };
    expect(verifyRewrite(clinic.notice, lost, clinic.facts, block, TODAY)).toMatchObject({ ok: false });
    const changed = { ...rewritten, body: rewritten.body.replaceAll("020 7946 0143", "020 7946 0000") };
    expect(verifyRewrite(clinic.notice, changed, clinic.facts, block, TODAY)).toMatchObject({ ok: false });
    expect(verifyRewrite(clinic.notice, { ...rewritten, subject: "Big news" }, clinic.facts, block, TODAY)).toMatchObject({ ok: false });
    const reworded = block.map((line) => (line.by === "code" ? { ...line, text: "You need to rebook." } : line));
    expect(verifyRewrite(clinic.notice, buildRewrite(clinic.notice, reworded), clinic.facts, reworded, TODAY)).toEqual({
      ok: false,
      problem: "A moved sentence is not word for word from the original.",
    });
  });
});

describe("skim-test: the scripted reader answers from the snippet alone", () => {
  it("finds a value in the sentence that shares the question's key words, or says not stated", () => {
    expect(keyStems("Do existing appointments stay as booked?")).toEqual(["exist", "appointment", "stay", "book"]);
    const snippet = "The pool closes for cleaning on Friday 5 March. It reopens at 7:30 am. A swim costs £4.20.";
    expect(readValue({ snippet, question: "When does the pool close?" })).toBe("Friday 5 March");
    expect(readValue({ snippet, question: "What time does it reopen?" })).toBe("7:30 am");
    expect(readValue({ snippet, question: "How much does a swim cost?" })).toBe("£4.20");
    expect(readValue({ snippet, question: "When does the sauna open?" })).toBe("not stated");
    expect(readValue({ snippet: "Nothing about it here.", question: "When does the pool close?" })).toBe("not stated");
  });

  it("answers long at first and short when told, takes the first of two times, and says yes to a restated question", () => {
    const bring = "Children should bring a packed lunch and a waterproof coat, as we will be outdoors.";
    expect(readValue({ snippet: bring, question: "What should children bring?" })).toBe(
      "a packed lunch and a waterproof coat, as we will be outdoors",
    );
    expect(readValue({ snippet: bring, question: "What should children bring?", retry: true })).toBe("a packed lunch");
    const times = "Contractors will arrive at 8:00 to set up, and the water will go off at 9:00.";
    expect(readValue({ snippet: times, question: "What time does the water go off?" })).toBe("8:00");
    const asked = "A few of you have asked whether existing appointments need to be rebooked or will stay as booked.";
    expect(readYesNo({ snippet: asked, question: "Do patients need to rebook their appointments?" })).toBe("yes");
    expect(readYesNo({ snippet: `${asked} You do not need to rebook.`, question: "Do patients need to rebook their appointments?" })).toBe("no");
    expect(readYesNo({ snippet: "The café is open.", question: "Do patients need to rebook their appointments?" })).toBe("not stated");
  });

  it("turns a question and an answer into a plain sentence", () => {
    expect(statementFor("When does the clinic open at the new address?", "Monday 1 March")).toBe(
      "The clinic opens at the new address on Monday 1 March.",
    );
    expect(statementFor("What time does the water go off?", "9:00")).toBe("The water goes off at 9:00.");
    expect(statementFor("How long is the water off?", "6 hours")).toBe("The water is off for 6 hours.");
    expect(statementFor("What should children bring?", "a packed lunch")).toBe("Children should bring a packed lunch.");
    expect(statementFor("Why is the hall shut?", "roof repairs")).toBe("Why is the hall shut: roof repairs.");
    // A question's "not" stays, after the helping verb.
    expect(statementFor("When is the pool not open?", "Friday 5 March")).toBe("The pool is not open on Friday 5 March.");
    expect(statementFor("When does the pool not open?", "Friday 5 March")).toBe("The pool does not open on Friday 5 March.");
    expect(statementFor("What should children not bring?", "mobile phones")).toBe("Children should not bring mobile phones.");
  });
});

describe("skim-test: a full run with the scripted engine", () => {
  it("tests the clinic notice, rewrites it under guard, and tests it again", async () => {
    const engine = createScriptedEngine({ brain: () => brain });
    const before = await test(engine, clinic.notice, clinic.facts);

    expect(states(before.grid, clinic.facts)).toEqual({
      preview: "miss miss miss miss",
      first: "miss miss guess miss",
      marked: "miss miss miss miss",
      half: "wrong pass miss miss",
      alone: "pass pass pass pass",
      masked: "wrong pass miss miss",
    });
    expect([before.grid.passed, before.grid.total, before.grid.percent, before.grid.complete]).toEqual([6, 24, 25, true]);
    // 40 readings of the notice and 2 of the blank text (the control of the one yes or no fact).
    expect(before.plan.asks.length).toBe(42);
    expect(before.grid.blind).toEqual([]);
    // Three readings were asked twice because the first reply was not a short answer.
    const beforeCalls = engine.getStats().calls;
    expect(beforeCalls).toBe(45);
    expect(before.readings.filter((reading) => reading.replies.length === 2).map((reading) => reading.askId)).toEqual([
      "half:address:0:main",
      "alone:address:3:main",
      "masked:address:0:main",
    ]);
    // The reader took the earlier date, and code says so.
    expect(cellOf(before.grid, "open", "half")?.reason).toBe(
      "The reader took a wrong answer. Read 5 October; the author's answer is 1 March.",
    );
    // A yes to both phrasings: the opposite phrasing exposes the guess.
    expect(cellOf(before.grid, "rebook", "first")?.reason).toContain("a guess");
    expect(cellOf(before.grid, "rebook", "alone")).toMatchObject({ state: "pass", where: [6] });

    const attempts: string[] = [];
    const outcome = await rewriteForSkimmers(engine, clinic.notice, clinic.facts, before.plan, before.grid, TODAY, {
      onAttempt: (attempt) => attempts.push(attempt.ok ? "accepted" : `refused: ${attempt.problem}`),
    });
    expect(attempts).toEqual(['refused: The reply left out or changed "020 7946 0143".', "accepted"]);
    expect(outcome.status).toBe("accepted");
    expect(outcome.block).toEqual([
      { text: "The clinic opens at the new address on Monday 1 March.", by: "model", factIds: ["open"] },
      { text: "The new address is 14 Harbour Road.", by: "model", factIds: ["address"] },
      {
        // The statement, not the sentence before it that only repeats the question.
        text: "You do not need to rebook: every existing appointment stays as booked, with the same dentist and at the same time.",
        by: "code",
        factIds: ["rebook"],
      },
      { text: "The phone number is 020 7946 0143.", by: "model", factIds: ["phone"] },
    ]);
    expect(clinic.notice.body).toContain(outcome.block[2]!.text);
    expect(outcome.unliftable).toEqual([]);
    for (const paragraph of paragraphsOf(clinic.notice.body)) expect(outcome.notice.body).toContain(paragraph.raw);
    // Two sentences of paragraph 6 tested alone (the first failed on its first phrasing), then two tries at the lines.
    expect(engine.getStats().calls - beforeCalls).toBe(1 + 2 + 2);

    const rewriteCalls = engine.getStats().calls;
    const after = await test(engine, outcome.notice, clinic.facts);
    expect(states(after.grid, clinic.facts)).toEqual({
      // A notification shows 140 characters: the third and fourth fact do not fit.
      preview: "pass pass miss miss",
      first: "pass pass pass pass",
      marked: "pass pass pass pass",
      half: "pass pass pass pass",
      alone: "pass pass pass pass",
      masked: "pass pass pass pass",
    });
    expect([after.grid.passed, after.grid.percent, after.grid.complete]).toEqual([22, 92, true]);
    const afterCalls = engine.getStats().calls - rewriteCalls;
    expect(after.plan.asks.length).toBe(53);
    expect(afterCalls).toBe(54);
    // A run stays within what a small model does in a minute or two.
    for (const calls of [beforeCalls, afterCalls]) {
      expect(calls).toBeGreaterThanOrEqual(30);
      expect(calls).toBeLessThanOrEqual(60);
    }
  });

  it("does the same for the school letter and the water notice", async () => {
    const results: Record<string, unknown> = {};
    for (const sample of [trip, water]) {
      const engine = createScriptedEngine({ brain: () => brain });
      const before = await test(engine, sample.notice, sample.facts);
      const outcome = await rewriteForSkimmers(engine, sample.notice, sample.facts, before.plan, before.grid, TODAY);
      const after = await test(engine, outcome.notice, sample.facts);
      results[sample.id] = {
        before: `${before.grid.passed}/${before.grid.total}`,
        rewrite: outcome.status,
        tries: outcome.attempts.length,
        top: outcome.block.map((line) => `${line.by}: ${line.text}`),
        after: `${after.grid.passed}/${after.grid.total}`,
        stillMissed: after.grid.cells.filter((cell) => cell.state !== "pass").map((cell) => `${cell.condition}:${cell.factId}`),
      };
      if (sample.id === "water") {
        // Two times in one sentence: the reader takes the first, even with the whole paragraph.
        expect(cellOf(before.grid, "start", "alone")).toMatchObject({ state: "wrong" });
        expect(cellOf(after.grid, "start", "alone")).toMatchObject({ state: "pass", where: [3] });
      }
    }
    expect(results).toEqual({
      trip: {
        before: "6/24",
        rewrite: "accepted",
        tries: 2,
        top: [
          "model: The permission form is due on Friday 8 January.",
          "model: The trip costs £14.50.",
          "model: Children should bring a packed lunch.",
          "code: Children do not need to wear school uniform: they can wear their own old clothes and sturdy shoes.",
        ],
        after: "23/24",
        stillMissed: ["preview:uniform"],
      },
      water: {
        before: "7/24",
        rewrite: "accepted",
        tries: 2,
        top: [
          "model: The water is off on Tuesday 12 January.",
          "model: The water goes off at 9:00.",
          "model: The water is off for 6 hours.",
          "code: The heating is not affected: radiators will stay on all day.",
        ],
        after: "23/24",
        stillMissed: ["preview:heating"],
      },
    });
  });

  it("works on a notice it has never seen", async () => {
    const notice: Notice = {
      subject: "Library news",
      body: [
        "Hello readers,",
        "It has been a busy autumn at the library, and we want to thank all our volunteers for their work.",
        "From Monday 4 January the library closes at 6 pm on weekdays. You can still return books through the box by the door: the box is never locked.",
      ].join("\n\n"),
    };
    const facts: Fact[] = [
      { id: "close", question: "What time does the library close?", answer: "6 pm" },
      { id: "box", question: "Is the box locked?", answer: "no", opposite: "Can books be returned through the box?" },
    ];
    expect(checkSetup(notice, facts, TODAY)).toEqual({ problems: [], warnings: [] });
    const engine = createScriptedEngine({ brain: () => brain });
    const before = await test(engine, notice, facts);
    expect(states(before.grid, facts)).toEqual({
      preview: "miss miss",
      first: "pass miss",
      marked: "miss miss",
      half: "miss miss",
      alone: "pass pass",
      masked: "pass pass",
    });
    const outcome = await rewriteForSkimmers(engine, notice, facts, before.plan, before.grid, TODAY);
    expect(outcome.status).toBe("accepted");
    expect(outcome.block.map((line) => `${line.by}: ${line.text}`)).toEqual([
      "model: The library closes at 6 pm.",
      "code: You can still return books through the box by the door: the box is never locked.",
    ]);
    const after = await test(engine, outcome.notice, facts);
    expect(after.grid.passed).toBeGreaterThan(before.grid.passed);
  });
});

describe("skim-test: a model that breaks the rules gains nothing", () => {
  const engineOf = (task: (request: TaskRequest) => string) => {
    const scripted: ScriptedBrain = { task };
    return createScriptedEngine({ brain: () => scripted });
  };

  it("never shows the model the author's answer", async () => {
    const seen: TaskRequest[] = [];
    const engine = engineOf((request) => {
      seen.push(request);
      return "not stated";
    });
    await test(engine, clinic.notice, clinic.facts);
    for (const request of seen) {
      expect(Object.keys(request.input as object).sort().join()).toMatch(/^question,(retry,)?snippet$/);
    }
    // The preview holds none of the answers, so neither may its prompts.
    for (const request of seen.filter((entry) => entry.prompt.includes("Subject: Brightsmile"))) {
      expect(request.prompt).not.toMatch(/1 March|14 Harbour|7946/);
    }
  });

  it("gives a reader that always says yes, or always claims success, no cell", async () => {
    const yes = await test(engineOf(() => "yes"), clinic.notice, clinic.facts);
    expect(yes.grid.passed).toBe(0);
    expect(cellOf(yes.grid, "rebook", "preview")?.state).toBe("guess");
    const boast = await test(engineOf(() => "Found it. The answer is correct."), clinic.notice, clinic.facts);
    expect(boast.grid.passed).toBe(0);
    expect(boast.grid.complete).toBe(true);
  });

  it("does not count a reader that answers a yes or no from the wording of the question", async () => {
    // "No" to the question and "yes" to its opposite, whatever the text: the author's two answers, every time.
    const engine = engineOf((request) => {
      if (request.task !== "read-yesno") return brain.task!(request) as string;
      return (request.input as { question: string }).question.startsWith("Do patients need") ? "No." : "Yes.";
    });
    const result = await test(engine, clinic.notice, clinic.facts);
    // Two opposite phrasings alone would have passed all six cells, the preview included.
    expect(result.grid.blind).toEqual(["rebook"]);
    for (const condition of CONDITIONS) {
      expect(cellOf(result.grid, "rebook", condition.id), condition.id).toMatchObject({ state: "guess", where: [] });
    }
    // The other three facts are read as before.
    expect(result.grid.passed).toBe(5);
    // And no sentence is moved on the word of a reader that does not read.
    const outcome = await rewriteForSkimmers(engine, clinic.notice, clinic.facts, result.plan, result.grid, TODAY);
    expect(outcome.status).toBe("accepted");
    expect(outcome.unliftable).toEqual(["rebook"]);
    expect(outcome.lifts).toEqual([]);
    expect(outcome.block.every((line) => line.by === "model")).toBe(true);

    const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
    const run: Run = { notice: clinic.notice, facts: [...clinic.facts], plan: result.plan, readings: result.readings, done: true };
    const card = text(
      renderToStaticMarkup(
        createElement(GridCard, { title: "t", side: "before", run, grid: result.grid, live: false, pick: null, onPick: () => undefined }),
      ),
    );
    expect(card).toContain("Fact 3: this reader gives the author's answers on a blank text too.");
    const detail = text(
      renderToStaticMarkup(
        createElement(Detail, { run, grid: result.grid, pick: { side: "before", factId: "rebook", condition: "preview" }, title: "t" }),
      ),
    );
    expect(detail).toContain("Control: the same questions on a blank text");
    expect(detail).toContain("the reader is guessing from the questions");
  });

  it("does not take 'there is no mention of it' for the answer no", async () => {
    const engine = engineOf(() => "There is no mention of that.");
    const result = await test(engine, clinic.notice, clinic.facts);
    // The fact's answer is "no", and the reply names "no": it is still a miss.
    const main = result.readings.find((reading) => reading.askId === "alone:rebook:6:main")!;
    expect(main.verdict.status).toBe("not-stated");
    expect(cellOf(result.grid, "rebook", "alone")?.state).toBe("miss");
    expect(result.grid.passed).toBe(0);
  });

  it("asks a reader that recites the text once more, then marks the cell no clear answer", async () => {
    const recite = (request: TaskRequest) => (request.input as { snippet: string }).snippet;
    const engine = engineOf(recite);
    const result = await test(engine, clinic.notice, clinic.facts);
    // It recites the text, answers included, every time: nothing lands.
    expect(result.grid.passed).toBe(0);
    const value = result.readings.find((reading) => reading.askId === "alone:open:4:main")!;
    expect(value).toMatchObject({ calls: 2, verdict: { status: "invalid" } });
    expect(value.replies).toHaveLength(2);
    const yesNo = result.readings.find((reading) => reading.askId === "alone:rebook:6:main")!;
    expect(yesNo).toMatchObject({ calls: 2, verdict: { status: "invalid" } });
    // The cells say so: no clear answer, which is neither a pass nor a plain "not found".
    for (const fact of clinic.facts) {
      expect(cellOf(result.grid, fact.id, "alone"), fact.id).toMatchObject({
        state: "unclear",
        reason: "No clear answer, even when asked twice.",
      });
    }
  });

  it("refuses a yes or no wrapped in a ramble, asks again, then marks the cell no clear answer", async () => {
    // This reader reads as well as the scripted one, but buries its yes or no in a sentence.
    const wrap = (reply: string) => `Having read all of the text above, I would say ${reply}`;
    const wordy = engineOf((request) => {
      const reply = brain.task!(request) as string;
      return request.task === "read-yesno" ? wrap(reply) : reply;
    });
    const notes: CallNote[] = [];
    const plan = planRun(clinic.notice, clinic.facts, TODAY);
    const readings = await runReadings(wordy, plan, clinic.facts, TODAY, { onCall: (note) => notes.push(note) });
    const grid = buildGrid(plan, clinic.facts, readings);

    // Paragraph 6 says "You do not need to rebook", and the reply ends in the right word both times.
    const main = readings.find((reading) => reading.askId === "alone:rebook:6:main")!;
    expect(main.replies).toEqual([wrap("no"), wrap("no")]);
    expect(main).toMatchObject({
      calls: 2,
      verdict: { status: "invalid", why: "The reply ran to 11 words: that is not a plain yes or no." },
    });
    const opposite = readings.find((reading) => reading.askId === "alone:rebook:6:opposite")!;
    expect(opposite.replies).toEqual([wrap("yes"), wrap("yes")]);
    expect(opposite.verdict.status).toBe("invalid");
    for (const condition of CONDITIONS) {
      expect(cellOf(grid, "rebook", condition.id), condition.id).toMatchObject({
        state: "unclear",
        reason: "No clear answer, even when asked twice.",
      });
    }
    // The plain scripted reader passes one cell of this fact (paragraph 6 alone); this one passes none.
    expect(grid.cells.filter((cell) => cell.factId === "rebook" && cell.state === "pass")).toEqual([]);
    expect(grid.passed).toBe(5);
    expect(grid.blind).toEqual([]);

    // The call log shows the refusal and the second try.
    const first = notes.find((note) => note.label === "paragraph 6 alone · fact 3")!;
    expect(first).toMatchObject({
      reply: wrap("no"),
      flagged: true,
      check: "refused. The reply ran to 11 words: that is not a plain yes or no. Asked again.",
    });
    const second = notes.find((note) => note.label === "paragraph 6 alone · fact 3, second try")!;
    expect(second).toMatchObject({
      flagged: true,
      check: "no clear answer. The reply ran to 11 words: that is not a plain yes or no.",
    });

    // And the page: the cell's own word, in the grid and in the opened cell.
    const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
    const run: Run = { notice: clinic.notice, facts: [...clinic.facts], plan, readings, done: true };
    const card = renderToStaticMarkup(
      createElement(GridCard, { title: "t", side: "before", run, grid, live: false, pick: null, onPick: () => undefined }),
    );
    expect(card).toContain("One paragraph alone, fact 3: no clear answer. Show what this reader saw.");
    expect(card.match(/skim-test-cell-unclear/g)).toHaveLength(6);
    const detail = text(
      renderToStaticMarkup(
        createElement(Detail, { run, grid, pick: { side: "before", factId: "rebook", condition: "alone" }, title: "t" }),
      ),
    );
    expect(detail).toContain("no clear answer");
    // A refused yes or no is called what it is: it may be short and still say neither, or both.
    expect(detail).toContain("refused: not a plain yes or no, asked again");
    expect(detail).not.toContain("refused: not a short answer, asked again");
    expect(detail).toContain("code: no clear answer The reply ran to 11 words: that is not a plain yes or no.");
  });

  it("does not take the choices handed back for an answer: 'Yes or no' is no clear answer", async () => {
    const echo = engineOf((request) => (request.task === "read-yesno" ? "Yes or no" : (brain.task!(request) as string)));
    const result = await test(echo, clinic.notice, clinic.facts);
    const main = result.readings.find((reading) => reading.askId === "alone:rebook:6:main")!;
    expect(main).toMatchObject({ calls: 2, verdict: { status: "invalid", why: "The reply said both yes and no." } });
    // Read as a yes, the same replies would have been a caught guess. They are not an answer at all.
    for (const condition of CONDITIONS) {
      expect(cellOf(result.grid, "rebook", condition.id)?.state, condition.id).toBe("unclear");
    }
    expect(result.grid.blind).toEqual([]);
    expect(result.grid.cells.filter((cell) => cell.factId === "rebook" && cell.state === "pass")).toEqual([]);
  });

  it("never gives the model a yes or no fact to restate", async () => {
    const before = await test(createScriptedEngine({ brain: () => brain }), clinic.notice, clinic.facts);
    const seen: TaskRequest[] = [];
    const spy = engineOf((request) => {
      seen.push(request);
      return brain.task!(request) as string;
    });
    const outcome = await rewriteForSkimmers(spy, clinic.notice, clinic.facts, before.plan, before.grid, TODAY);
    expect(outcome.status).toBe("accepted");
    const writes = seen.filter((request) => request.task === "rewrite");
    expect(writes).toHaveLength(2);
    for (const request of writes) {
      expect(`${request.system}\n${request.prompt}`).not.toMatch(/rebook|stay as booked/i);
      expect(JSON.stringify(request.input)).not.toMatch(/rebook|stay as booked/i);
      // Nor the notice itself: the subject, the questions and the answers only.
      expect(request.prompt).not.toContain("Mill Lane");
    }
  });

  it("moves a whole short paragraph, not the line of a wrapped sentence that lost its 'not'", async () => {
    const notice: Notice = {
      subject: "Appointments",
      body: "Dear patients,\n\nSome of you asked about your bookings. You do not\nneed to rebook any existing appointment. Every slot stays as booked.",
    };
    const facts: Fact[] = [{ id: "rebook", question: "Do patients need to rebook?", answer: "no", opposite: "Does every slot stay as booked?" }];
    // A reader that gives the author's two answers for any text with "rebook" in it, the cut line included.
    const eager = engineOf((request) => {
      const { snippet, question } = request.input as { snippet: string; question: string };
      if (!snippet.includes("rebook")) return "not stated";
      return question.startsWith("Do patients need") ? "no" : "yes";
    });
    const before = await test(eager, notice, facts);
    expect(before.grid.blind).toEqual([]);
    expect(cellOf(before.grid, "rebook", "alone")).toMatchObject({ state: "pass", where: [2] });
    const outcome = await rewriteForSkimmers(eager, notice, facts, before.plan, before.grid, TODAY);
    expect(outcome.status).toBe("accepted");
    // Not "need to rebook any existing appointment.", which this reader would have passed.
    expect(outcome.block).toEqual([
      {
        text: "Some of you asked about your bookings. You do not need to rebook any existing appointment. Every slot stays as booked.",
        by: "code",
        factIds: ["rebook"],
      },
    ]);
    expect(paragraphsOf(outcome.notice.body).map((paragraph) => paragraph.plain)).toContain(outcome.block[0]!.text);
  });

  it("counts a yes or no that comes short on the second try", async () => {
    const prompts: string[] = [];
    const slow = engineOf((request) => {
      const reply = brain.task!(request) as string;
      if (request.task !== "read-yesno") return reply;
      prompts.push(request.prompt);
      return (request.input as { retry?: boolean }).retry ? reply : `Having read all of the text above, I would say ${reply}`;
    });
    const plain = await test(createScriptedEngine({ brain: () => brain }), clinic.notice, clinic.facts);
    const result = await test(slow, clinic.notice, clinic.facts);
    // Same grid as the plain reader: the second, short reply is the one that is judged.
    expect(states(result.grid, clinic.facts)).toEqual(states(plain.grid, clinic.facts));
    const main = result.readings.find((reading) => reading.askId === "alone:rebook:6:main")!;
    expect(main).toMatchObject({ calls: 2, verdict: { status: "right" } });
    expect(main.replies).toHaveLength(2);
    // The second request repeats the question and names the three answers that count.
    expect(prompts[1]).toBe(`${prompts[0]}\n\n${YES_NO_RETRY_LINE}`);
    expect(YES_NO_RETRY_LINE).toContain("exactly one of: yes | no | not stated");
  });

  it("refuses a rewrite that changes a date twice, and keeps the original", async () => {
    const good = createScriptedEngine({ brain: () => brain });
    const before = await test(good, clinic.notice, clinic.facts);
    const prompts: string[] = [];
    const bad = engineOf((request) => {
      if (request.task !== "rewrite") return brain.task!(request) as string;
      prompts.push(request.prompt);
      return "The clinic opens at the new address on Monday 8 March.\nThe new address is 14 Harbour Road.\nThe phone number is 020 7946 0143.";
    });
    const outcome = await rewriteForSkimmers(bad, clinic.notice, clinic.facts, before.plan, before.grid, TODAY);
    expect(outcome.status).toBe("refused");
    expect(outcome.problem).toBe('The reply left out or changed "Monday 1 March".');
    expect(outcome.attempts.map((attempt) => attempt.ok)).toEqual([false, false]);
    expect(outcome.notice).toBe(clinic.notice);
    expect(outcome.block).toEqual([]);
    // The second request told the model what was wrong.
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain('Your last reply was not usable: The reply left out or changed "Monday 1 March".');
  });

  it("refuses a rewrite that swaps two dates twice, and keeps the original", async () => {
    const facts: Fact[] = [
      { id: "form", question: "When is the permission form due?", answer: "Friday 8 January" },
      { id: "visit", question: "When is the visit to the farm?", answer: "Thursday 21 January" },
    ];
    const before = await test(createScriptedEngine({ brain: () => brain }), trip.notice, facts);
    const prompts: string[] = [];
    const swapper = engineOf((request) => {
      if (request.task !== "rewrite") return brain.task!(request) as string;
      prompts.push(request.prompt);
      // Every value is there, in a full sentence, and nothing is added: only the dates changed places.
      return "The permission form is due on Thursday 21 January.\nThe visit to the farm is on Friday 8 January.";
    });
    const outcome = await rewriteForSkimmers(swapper, trip.notice, facts, before.plan, before.grid, TODAY);
    expect(outcome.status).toBe("refused");
    expect(outcome.problem).toBe("The answers are not in the order of the questions, so one may sit with the wrong question.");
    expect(outcome.attempts.map((attempt) => attempt.ok)).toEqual([false, false]);
    expect(outcome.notice).toBe(trip.notice);
    expect(outcome.block).toEqual([]);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain("Your last reply was not usable: The answers are not in the order of the questions");
  });

  it("refuses a rewrite whose line says the opposite of its fact", async () => {
    const before = await test(createScriptedEngine({ brain: () => brain }), clinic.notice, clinic.facts);
    const contrary = engineOf((request) => {
      if (request.task !== "rewrite") return brain.task!(request) as string;
      return "The clinic will not open at the new address on Monday 1 March.\nThe new address is 14 Harbour Road.\nThe phone number is 020 7946 0143.";
    });
    const outcome = await rewriteForSkimmers(contrary, clinic.notice, clinic.facts, before.plan, before.grid, TODAY);
    expect(outcome.status).toBe("refused");
    expect(outcome.problem).toContain('says "not"');
    expect(outcome.notice).toBe(clinic.notice);
  });

  it("refuses a rewrite that drops a 'not' twice, and keeps the original", async () => {
    const notice: Notice = {
      subject: "Pool news",
      body: [
        "Dear swimmers,",
        "The filters are being cleaned this spring, and the work needs an empty pool for a day.",
        "The pool is not open on Friday 5 March. Lessons are not affected: they move to the small pool.",
      ].join("\n\n"),
    };
    const facts: Fact[] = [{ id: "shut", question: "When is the pool not open?", answer: "Friday 5 March" }];
    const before = await test(createScriptedEngine({ brain: () => brain }), notice, facts);
    const prompts: string[] = [];
    const dropper = engineOf((request) => {
      if (request.task !== "rewrite") return brain.task!(request) as string;
      prompts.push(request.prompt);
      // The date is right and the question's words are there. Only the "not" is gone.
      return "The pool is open on Friday 5 March.";
    });
    const outcome = await rewriteForSkimmers(dropper, notice, facts, before.plan, before.grid, TODAY);
    expect(outcome.status).toBe("refused");
    expect(outcome.problem).toBe('"The pool is open on Friday 5 March." leaves out the "not" of its question.');
    expect(outcome.attempts.map((attempt) => attempt.ok)).toEqual([false, false]);
    expect(outcome.notice).toBe(notice);
    expect(outcome.block).toEqual([]);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain('Your last reply was not usable: "The pool is open on Friday 5 March." leaves out the "not"');
    // A writer that keeps the "not" is accepted.
    const keeper = engineOf((request) =>
      request.task === "rewrite" ? "The pool is not open on Friday 5 March." : (brain.task!(request) as string),
    );
    const kept = await rewriteForSkimmers(keeper, notice, facts, before.plan, before.grid, TODAY);
    expect(kept.status).toBe("accepted");
    expect(kept.block).toEqual([{ text: "The pool is not open on Friday 5 March.", by: "model", factIds: ["shut"] }]);
  });

  it("adds nothing to a notice that already has the lines on top", async () => {
    const engine = createScriptedEngine({ brain: () => brain });
    const before = await test(engine, clinic.notice, clinic.facts);
    const first = await rewriteForSkimmers(engine, clinic.notice, clinic.facts, before.plan, before.grid, TODAY);
    expect(first.status).toBe("accepted");
    // The rewrite as a visitor might paste it back: other line ends, extra empty lines.
    const pasted: Notice = { subject: first.notice.subject, body: first.notice.body.replace(/\n\n/g, "\r\n\r\n\r\n") };
    const again = await test(engine, pasted, clinic.facts);
    const second = await rewriteForSkimmers(engine, pasted, clinic.facts, again.plan, again.grid, TODAY);
    expect(second.status).toBe("refused");
    expect(second.problem).toBe("These lines are already on top of the notice: there is nothing to add.");
    expect(second.notice).toBe(pasted);
  });

  it("moves no sentence for a yes or no that no paragraph answers alone", async () => {
    const engine = engineOf((request) => (request.task === "rewrite" ? brain.task!(request) as string : "not stated"));
    const silent = await test(engine, clinic.notice, clinic.facts);
    const outcome = await rewriteForSkimmers(engine, clinic.notice, clinic.facts, silent.plan, silent.grid, TODAY);
    expect(outcome.unliftable).toEqual(["rebook"]);
    expect(outcome.block.every((line) => line.by === "model")).toBe(true);
  });
});

describe("skim-test: odd input", () => {
  it("does not fall over on an empty or strange notice", async () => {
    const facts: Fact[] = [
      { id: "a", question: "When (exactly) is it? [date]", answer: "1 March" },
      { id: "b", question: "Is it on?", answer: "Yes.", opposite: "Is it off?" },
    ];
    const empty = planRun({ subject: "", body: " \n\n " }, facts, TODAY);
    expect(empty.asks).toEqual([]);
    const none = buildGrid(empty, facts, []);
    expect([none.passed, none.total, none.complete]).toEqual([0, 12, true]);

    const strange: Notice = {
      subject: "**#** $1 (.*)+ \\d",
      body: "# \n\n****\n\n#### Heading only\n\n" + "x".repeat(400) + " " + "Ünïcödé-wörds… ".repeat(40) + "\n\n???\n\n1/2/3 . . . 99:99 £ 0.0.0",
    };
    const plan = planRun(strange, facts, TODAY);
    for (const ask of plan.asks) expect(wordsOf(ask.snippet).length).toBeLessThanOrEqual(MAX_SNIPPET_WORDS);
    const engine = createScriptedEngine({ brain: () => brain });
    const readings = await runReadings(engine, plan, facts, TODAY);
    const grid = buildGrid(plan, facts, readings);
    expect(grid.complete).toBe(true);
    expect(grid.passed).toBe(0);
    expect(checkLines("**\n- \n1. \n???", facts.slice(0, 1), strange, TODAY)).toMatchObject({ ok: false });
    const outcome = await rewriteForSkimmers(engine, strange, facts, plan, grid, TODAY);
    expect(outcome.status).toBe("accepted");
    expect(outcome.unliftable).toEqual(["b"]);
    expect(outcome.block).toEqual([{ text: "When (exactly) is it? [date]: 1 March.", by: "model", factIds: ["a"] }]);
  });
});

describe("skim-test: running", () => {
  it("reads the same question on the same text once", async () => {
    const notice: Notice = { subject: "", body: "The shop is open on Sunday 3 January from 10:00." };
    const facts: Fact[] = [{ id: "day", question: "When is the shop open?", answer: "Sunday 3 January" }];
    const engine = createScriptedEngine({ brain: () => brain });
    const result = await test(engine, notice, facts);
    // Preview, first sentence, the paragraph alone and the masked view are the same text here.
    expect(result.plan.asks.map((ask) => ask.condition)).toEqual(["preview", "first", "half", "alone", "masked"]);
    expect(result.readings.map((reading) => reading.calls)).toEqual([1, 0, 1, 0, 0]);
    expect(engine.getStats().calls).toBe(2);
    expect(states(result.grid, facts)).toMatchObject({ preview: "pass", first: "pass", half: "miss", alone: "pass", masked: "pass" });
  });

  it("stops when asked, and keeps what was read", async () => {
    const engine = createScriptedEngine({ brain: () => brain });
    const plan: Plan = planRun(clinic.notice, clinic.facts, TODAY);
    const controller = new AbortController();
    const got: Reading[] = [];
    const run = runReadings(engine, plan, clinic.facts, TODAY, {
      signal: controller.signal,
      onReading: (reading, done) => {
        got.push(reading);
        if (done === 7) controller.abort();
      },
    });
    await expect(run).rejects.toSatisfy(isAbort);
    expect(got).toHaveLength(7);
    const partial = buildGrid(plan, clinic.facts, got);
    expect(partial.complete).toBe(false);
    expect(cellOf(partial, "open", "preview")?.state).toBe("miss");
    expect(cellOf(partial, "open", "masked")?.state).toBe("pending");

    const stopped = new AbortController();
    stopped.abort();
    await expect(
      rewriteForSkimmers(engine, clinic.notice, clinic.facts, plan, buildGrid(plan, clinic.facts, []), TODAY, { signal: stopped.signal }),
    ).rejects.toSatisfy(isAbort);
  });
});

describe("skim-test: what the demo says about itself", () => {
  const texts = [meta.tagline, meta.modelJob, meta.codeJob, meta.whyLocal, meta.newHere];

  it("keeps slug, title and status, and claims nothing about real readers", () => {
    expect([meta.slug, meta.title, meta.audience, meta.icon, meta.status]).toEqual(["skim-test", "Skim Test", "business", "ScanEye", "works"]);
    expect(meta.tagline).toContain("smoke test");
    expect(meta.tagline).toContain("machine reader");
    for (const text of texts) {
      expect(text).not.toMatch(/—|nobody|does not exist|revolutionary|your readers will|customers will|stand-in for a distracted reader/i);
    }
    expect(meta.newHere).toMatch(/^Close to Grammarly/);
    expect(meta.newHere).toContain("what differs here is");
    expect(meta.newHere).toContain("We found no tool that does this.");
    expect(meta.newHere).toContain("has not been compared with real readers");
  });

  it("makes the case for local from cost and privacy, and says where the text goes", () => {
    // "No call is billed" is what the code keeps. That many small calls "only make sense" for free is an opinion, and is gone.
    expect(meta.whyLocal).toContain("no call is billed");
    expect(meta.whyLocal).not.toMatch(/only makes sense|costs nothing|sized for a small model/);
    expect(meta.whyLocal).toContain("no backend, no key and no account");
    expect(meta.whyLocal).toContain('With the "your own server" engine, the text goes to that server.');
    expect(meta.whyLocal).toContain(`at most ${MAX_SNIPPET_WORDS} words`);
    expect(meta.modelJob).toContain(`at most ${MAX_SNIPPET_WORDS} words`);
    // The scripted reader is named for what it is, and the filters for what they are.
    expect(meta.modelJob).toContain("a keyword matcher stands in for the model");
    expect(meta.modelJob).toContain("a fixed sentence pattern writes the rewrite lines");
    expect(meta.codeJob).toContain("Those are word filters");
    // The filters read English, and the page says so where it describes them.
    expect(meta.codeJob).toContain("they know English words only");
    expect(meta.codeJob).toContain("says both or neither");
    expect(meta.codeJob).toContain("moved by code, whole and word for word");
  });
});

describe("skim-test: the page's pieces render what code decided (to a string, no DOM)", () => {
  const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");

  it("opens with the bundled notice, its facts and one way forward", () => {
    const page = text(renderToStaticMarkup(createElement(EngineProvider, null, createElement(Demo))));
    expect(page).toContain("Brightsmile Dental is moving");
    expect(page).toContain("When does the clinic open at the new address? Monday 1 March");
    expect(page).toContain("a day, 1 March 2027");
    expect(page).toContain("Run the skim test");
    // The size of the run, from the plan: readers, questions, readings, calls.
    expect(page).toContain(
      "This run: 6 kinds of hurried reader, 5 questions for 4 facts (a yes or no is asked both ways round) and 42 readings, 2 of them on a blank text as a control.",
    );
    expect(page).toContain("That is 42 calls to the reader, or up to 84 if code refuses every first reply and asks once more.");
    // What a green grid is not, said next to where the grid will be.
    expect(page).toContain("A green grid is not evidence that people understood the notice.");
    expect(page).toContain("a weak, hurried machine reader could find each fact");
    expect(page).toContain("a cheap smoke test before real readers, not as a replacement for them");
    // With no model loaded, the reader is named for what it is.
    expect(page).toContain("the reader on this page is a keyword matcher standing in for a small model");
    // Its refused replies are staged, and the page says so.
    expect(page).toContain("A few of its slips are written in on purpose");
    expect(page).toContain("So is a yes or no reply that says both, neither, or yes with a negating word");
    expect(page).toContain("more than 8 words, or more than 6 for a yes or no");
    for (const condition of CONDITIONS) expect(page).toContain(condition.name);
    expect(page).toContain("No model calls yet.");
  });

  it("shows every cell of a real run, before and after the rewrite", async () => {
    const engine = createScriptedEngine({ brain: () => brain });
    const before = await test(engine, clinic.notice, clinic.facts);
    const outcome = await rewriteForSkimmers(engine, clinic.notice, clinic.facts, before.plan, before.grid, TODAY);
    const after = await test(engine, outcome.notice, clinic.facts);
    const runs = {
      before: { notice: clinic.notice, facts: [...clinic.facts], plan: before.plan, readings: before.readings, done: true },
      after: { notice: outcome.notice, facts: [...clinic.facts], plan: after.plan, readings: after.readings, done: true },
    } satisfies Record<string, Run>;
    const grids = { before: before.grid, after: after.grid };
    const noPick = () => undefined;

    for (const side of ["before", "after"] as const) {
      const card = text(
        renderToStaticMarkup(
          createElement(GridCard, { title: side, side, run: runs[side], grid: grids[side], live: false, pick: null, onPick: noPick }),
        ),
      );
      expect(card).toContain(side === "before" ? "25% 6 of 24 cells landed" : "92% 22 of 24 cells landed");
      // What the run cost, from its own readings. No reader was named for this run, so none is claimed.
      expect(card).toContain(
        side === "before"
          ? "42 readings took 45 calls to the reader: 3 first replies were refused and asked for once more."
          : "53 readings took 54 calls to the reader: ",
      );
      expect(card).not.toContain("Read by");
      for (const cell of grids[side].cells) {
        const pick: Pick = { side, factId: cell.factId, condition: cell.condition };
        const detail = text(renderToStaticMarkup(createElement(Detail, { run: runs[side], grid: grids[side], pick, title: side })));
        expect(detail, `${side} ${cell.condition} ${cell.factId}`).toContain(cell.reason);
      }
    }

    const wrong = text(
      renderToStaticMarkup(
        createElement(Detail, { run: runs.before, grid: grids.before, pick: { side: "before", factId: "open", condition: "half" }, title: "in your notice" }),
      ),
    );
    expect(wrong).toContain("wrong answer");
    expect(wrong).toContain("under construction since 5 October");
    expect(wrong).toContain("reader answered 5 October");
    expect(wrong).toContain("Read 5 October; the author's answer is 1 March.");

    const alone = text(
      renderToStaticMarkup(
        createElement(Detail, { run: runs.before, grid: grids.before, pick: { side: "before", factId: "rebook", condition: "alone" }, title: "t" }),
      ),
    );
    expect(alone).toContain("What the reader saw: paragraph 6, alone");
    // The honest reader said "not stated" twice on the blank text, and the page says so.
    expect(alone).toContain("Control: the same questions on a blank text");
    expect(alone).toContain("It did not get the author's answers out of nothing");
    expect(alone).toContain("Paragraphs 2, 3, 4, 5 and 7, each read alone");
    const skipped = text(
      renderToStaticMarkup(
        createElement(Detail, { run: runs.before, grid: grids.before, pick: { side: "before", factId: "open", condition: "alone" }, title: "t" }),
      ),
    );
    expect(skipped).toContain("Not read alone: paragraphs 1, 2, 3, 5, 6, 7 and 8.");
    const retried = text(
      renderToStaticMarkup(
        createElement(Detail, { run: runs.before, grid: grids.before, pick: { side: "before", factId: "address", condition: "half" }, title: "t" }),
      ),
    );
    expect(retried).toContain("refused: not a short answer, asked again");

    const attempts = text(renderToStaticMarkup(createElement(Attempts, { attempts: outcome.attempts })));
    expect(attempts).toContain('code refused The reply left out or changed "020 7946 0143". Asked once more.');
    expect(attempts).toContain("code accepted");

    // Each grid says who read it. The scripted engine is a keyword matcher, and is called one.
    const scripted = text(
      renderToStaticMarkup(
        createElement(GridCard, {
          title: "t",
          side: "before",
          run: { ...runs.before, reader: "scripted" },
          grid: grids.before,
          live: false,
          pick: null,
          onPick: noPick,
        }),
      ),
    );
    expect(scripted).toContain("Read by a keyword matcher standing in for a small model. No model was loaded");
    // The second grid, beside one that has just said so at length, names the keyword matcher again in fewer words.
    const second = text(
      renderToStaticMarkup(
        createElement(GridCard, {
          title: "t",
          side: "after",
          run: { ...runs.after, reader: "scripted" },
          grid: grids.after,
          live: false,
          pick: null,
          onPick: noPick,
          sameReader: true,
        }),
      ),
    );
    expect(second).toContain("Read by the same keyword matcher, not by a model.");
    expect(second).not.toContain("No model was loaded");
    // A model is named in full every time: another one may have been loaded between the two runs.
    expect(readerLine("server", true)).toBe(readerLine("server"));
    expect(readerLine("webgpu", true)).toBe(readerLine("webgpu"));
    expect(readerLine("server")).toContain("sent to that server");
    expect(readerLine("webgpu")).not.toMatch(/keyword|server/);
    // The accepted lines are described as what they passed: word filters.
    expect(attempts).toContain("These are word filters: code does not judge the rest of a line's wording.");

    const marks = new Map(outcome.block.map((line) => [line.text, line.by] as const));
    const rewritten = renderToStaticMarkup(createElement(NoticeView, { notice: outcome.notice, label: "The rewritten notice", marks }));
    expect(rewritten.match(/skim-test-mark-model/g)).toHaveLength(3);
    expect(rewritten.match(/skim-test-mark-code/g)).toHaveLength(1);
    expect(rewritten).toContain("<strong>The new address is 14 Harbour Road.</strong>");
  });
});
