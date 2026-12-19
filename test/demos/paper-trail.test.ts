import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { estimateTokens } from "keyhole-harness";
import { EngineProvider } from "../../demos/kit/EngineContext.js";
import { createScriptedEngine, type ScriptedBrain } from "../../demos/kit/engine.js";
import Demo from "../../demos/paper-trail/index.js";
import { brain, clausesOf, guessLabel, writeNeutral } from "../../demos/paper-trail/brain.js";
import { OWN_PLACEHOLDER, SAMPLES, SAMPLE_TODAY } from "../../demos/paper-trail/data.js";
import {
  DAY_ORDER_WORDS,
  DISPUTES,
  JUDGEMENT_WORDS,
  MAX_SENTENCE_WORDS,
  MODEL_TEXT_CHARS,
  PARAPHRASE_NOTE,
  SKIP_WORDS,
  allowedLabels,
  answersDisputeQuestion,
  buildTimeline,
  checkNeutral,
  citationHolds,
  cleanReply,
  computeStats,
  contextLines,
  countedEntries,
  countingRules,
  coverageNote,
  csvCell,
  cutForModel,
  dateOrderNote,
  dayWordsIn,
  disputeOf,
  firstSentence,
  formatDay,
  formatSpan,
  labelJob,
  minuteNumber,
  neutralJob,
  numbersIn,
  parseDay,
  parseExport,
  planRun,
  prefilter,
  quoteWording,
  relabel,
  replyMoments,
  sealCitations,
  sidesNote,
  skipReasonAt,
  summariseGuards,
  toCsv,
  wordingCredit,
  type Entry,
  type Item,
  type LabelInput,
  type NeutralInput,
  type Role,
  type Stamp,
} from "../../demos/paper-trail/logic.js";
import { Aside, EntryRow, PrintSheet, SkippedList, StatsHeader, countWords } from "../../demos/paper-trail/parts.js";
import { runTrail } from "../../demos/paper-trail/run.js";

const leak = SAMPLES.find((sample) => sample.id === "leak")!;
const diary = SAMPLES.find((sample) => sample.id === "diary")!;
const housing = disputeOf("housing");
const work = disputeOf("work");
const TODAY = parseDay(SAMPLE_TODAY);
const ROLES = ["Tenant", "Landlord"];

async function build(sample: (typeof SAMPLES)[number], script: ScriptedBrain = brain, limit?: number) {
  const parsed = parseExport(sample.text);
  const dispute = disputeOf(sample.dispute);
  const plan = planRun(parsed, dispute, sample.me);
  const engine = createScriptedEngine({ brain: () => script });
  const calls: Array<{ label: string; check: string; flagged: boolean }> = [];
  const result = await runTrail(engine, { dispute, parsed, me: sample.me }, limit ? plan.send.slice(0, limit) : plan.send, {
    onCall: (note) => calls.push({ label: note.label, check: note.check ?? "", flagged: note.flagged ?? false }),
  });
  const timeline = buildTimeline(result.items, parsed, dispute);
  const stats = computeStats(timeline.entries, replyMoments(parsed, timeline, sample.me), TODAY);
  return { parsed, dispute, plan, engine, calls, timeline, stats, ...result };
}

const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

describe("paper-trail: reading the export", () => {
  it("reads the Android layout, with every message's own lines", () => {
    const parsed = parseExport(
      [
        "12/11/2025, 08:40 - Messages and calls are end-to-end encrypted.",
        "12/11/2025, 08:42 - Lena Hartman: The ceiling is dripping.",
        "It started last night.",
        "",
        "Near the window.",
        "12/11/2025, 08:43 - Lena Hartman: <Media omitted>",
        "13/11/2025, 9:05 - Mr. Brenner: I will look: on Friday.",
        "13/11/2025, 09:06 - Lena Hartman: This message was deleted",
      ].join("\n"),
    );
    expect(parsed.format).toBe("chat");
    expect(parsed.dateOrder).toBe("dmy");
    expect(parsed.orderGuessed).toBe(false);
    expect(parsed.messages.map((message) => [message.line, message.lastLine, message.kind, message.sender])).toEqual([
      [1, 1, "system", ""],
      [2, 5, "text", "Lena Hartman"],
      [6, 6, "media", "Lena Hartman"],
      [7, 7, "text", "Mr. Brenner"],
      [8, 8, "deleted", "Lena Hartman"],
    ]);
    expect(parsed.messages[1]!.text).toBe("The ceiling is dripping.\nIt started last night.\n\nNear the window.");
    expect(parsed.messages[3]!.text).toBe("I will look: on Friday.");
    expect(parsed.messages[3]!.at).toEqual({ y: 2025, mo: 11, d: 13, h: 9, mi: 5 });
    expect(parsed.senders).toEqual([
      { name: "Lena Hartman", count: 3 },
      { name: "Mr. Brenner", count: 1 },
    ]);
  });

  it("reads the iPhone layout, am and pm, month-first dates and invisible marks", () => {
    const parsed = parseExport(
      ["‎[3/14/26, 9:05:10 PM] Sam: Still no heating.", "[3/15/26, 12:10:00 AM] Mrs Ortiz: Tomorrow."].join("\r\n"),
    );
    expect(parsed.format).toBe("chat");
    expect(parsed.dateOrder).toBe("mdy");
    expect(parsed.messages.map((message) => message.at)).toEqual([
      { y: 2026, mo: 3, d: 14, h: 21, mi: 5 },
      { y: 2026, mo: 3, d: 15, h: 0, mi: 10 },
    ]);
    expect(parsed.messages[0]!.sender).toBe("Sam");
  });

  it("says so when no date settles day-first or month-first", () => {
    const parsed = parseExport("03/04/2026, 10:00 - A: one\n05/06/2026, 10:00 - B: two");
    expect(parsed.dateOrder).toBe("dmy");
    expect(parsed.orderGuessed).toBe(true);
    expect(parsed.messages[0]!.at.mo).toBe(4);
  });

  it("still says it guessed when year-first dates stand beside dates that settle nothing", () => {
    const parsed = parseExport(["2026-03-01: Stayed until 18:00.", "03/04/2026: Stayed until 19:00.", "05/06/2026: Normal day."].join("\n"));
    expect(parsed.format).toBe("diary");
    expect(parsed.dateOrder).toBe("dmy");
    expect(parsed.orderGuessed).toBe(true);
    expect(parsed.orderChosen).toBe(false);
    expect(parsed.orderEvidence).toEqual({ dayFirst: 0, monthFirst: 0, either: 2, fixed: 1 });
    expect(parsed.messages.map((message) => formatDay(message.at))).toEqual(["1 Mar 2026", "3 Apr 2026", "5 Jun 2026"]);
    expect(dateOrderNote(parsed)).toBe(
      "Dates read as day/month/year: a guess. In all 2 dates that put day and month before the year, both numbers are 12 or less, so the file does not say which is the day. 1 date with the year first or the month in words is read as written.",
    );
    // One date that works only one way round settles it, with or without year-first dates beside it.
    const settled = parseExport(["2026-03-01: Stayed until 18:00.", "03/04/2026: Stayed until 19:00.", "25/06/2026: Normal day."].join("\n"));
    expect(settled).toMatchObject({ dateOrder: "dmy", orderGuessed: false, orderEvidence: { dayFirst: 1, monthFirst: 0, either: 1, fixed: 1 } });
    expect(dateOrderNote(settled)).toBe(
      "Dates read as day/month/year: 1 date in the file is a real day only that way. 1 date with the year first or the month in words is read as written.",
    );
    // Only year-first and written dates: there is no order to guess, and nothing to choose.
    const fixed = parseExport(["2026-09-07: Stayed late.", "8 September 2026 - Normal day."].join("\n"), "mdy");
    expect(fixed).toMatchObject({ dateOrder: "ymd", orderGuessed: false, orderChosen: false, orderEvidence: { dayFirst: 0, monthFirst: 0, either: 0, fixed: 2 } });
    expect(fixed.messages.map((message) => formatDay(message.at))).toEqual(["7 Sep 2026", "8 Sep 2026"]);
    expect(dateOrderNote(fixed)).toBe("Dates read as written: every date gives the year first or names the month, so day and month cannot be mixed up.");
    expect(parseExport("hello").orderGuessed).toBe(false);
  });

  it("reads the dates the other way round when the person says so, and says what then no longer reads", () => {
    const open = "03/04/2026, 10:00 - A: one\n05/06/2026, 10:00 - B: two";
    const guessed = parseExport(open);
    expect(guessed.messages.map((message) => formatDay(message.at))).toEqual(["3 Apr 2026", "5 Jun 2026"]);
    const switched = parseExport(open, "mdy");
    expect(switched).toMatchObject({ dateOrder: "mdy", orderGuessed: false, orderChosen: true, unreadDates: 0 });
    expect(switched.messages.map((message) => formatDay(message.at))).toEqual(["4 Mar 2026", "6 May 2026"]);
    expect(dateOrderNote(switched)).toBe("Dates read as month/day/year: your choice.");
    // The same lines, the same line numbers: only the days moved.
    expect(switched.messages.map((message) => [message.line, message.lastLine, message.text])).toEqual(
      guessed.messages.map((message) => [message.line, message.lastLine, message.text]),
    );
    // Choosing the reading code had guessed confirms it: it is no longer a guess.
    expect(parseExport(open, "dmy")).toMatchObject({ dateOrder: "dmy", orderGuessed: false, orderChosen: true });

    // A day-first file read month first on the person's word: "13/11" is then no day, and the page is told.
    const dayFirst = [
      "12/11/2025, 08:42 - Lena: The ceiling is dripping.",
      "13/11/2025, 09:05 - Brenner: I will look.",
      "01/12/2025, 09:06 - Lena: Still dripping.",
    ].join("\n");
    const read = parseExport(dayFirst);
    expect(read).toMatchObject({ dateOrder: "dmy", orderGuessed: false, orderChosen: false, unreadDates: 0 });
    expect(read.orderEvidence).toEqual({ dayFirst: 1, monthFirst: 0, either: 2, fixed: 0 });
    const forced = parseExport(dayFirst, "mdy");
    expect(forced).toMatchObject({ dateOrder: "mdy", orderGuessed: false, orderChosen: true, unreadDates: 1 });
    expect(forced.messages.map((message) => [message.line, message.lastLine, formatDay(message.at)])).toEqual([
      [1, 2, "11 Dec 2025"],
      [3, 3, "12 Jan 2025"],
    ]);
    expect(dateOrderNote(forced)).toBe("Dates read as month/day/year: your choice. 1 date in the file is a real day only the other way round.");
    // A date that is no day either way is counted too, in any reading.
    expect(parseExport("28/02/2026, 10:00 - A: The meter said\n31/02/2026, 10:00 - B: this is not a date").unreadDates).toBe(1);
  });

  it("goes with the reading most dates allow when a file is mixed, and says the file is mixed", () => {
    const mixed = parseExport(
      ["3/14/26, 9:05 PM - Sam: Still no heating.", "3/15/26, 9:10 PM - Sam: Still none.", "16/3/26, 9:00 PM - Sam: And today."].join("\n"),
    );
    expect(mixed).toMatchObject({ dateOrder: "mdy", orderGuessed: false, orderChosen: false, unreadDates: 1 });
    expect(mixed.orderEvidence).toEqual({ dayFirst: 1, monthFirst: 2, either: 0, fixed: 0 });
    expect(dateOrderNote(mixed)).toBe(
      "Dates read as month/day/year: 2 dates in the file are a real day only that way, and 1 only the other way round. The file is mixed: the reading with more such dates is used, day first on a tie. Check the dates.",
    );
    expect(DAY_ORDER_WORDS).toEqual({ dmy: "day/month/year", mdy: "month/day/year", ymd: "year-month-day" });
    // The bundled samples settle their own order.
    for (const sample of SAMPLES) {
      const parsed = parseExport(sample.text);
      expect(parsed).toMatchObject({ dateOrder: "dmy", orderGuessed: false, unreadDates: 0 });
      expect(parsed.orderEvidence.dayFirst).toBeGreaterThan(0);
      expect(parsed.orderEvidence.monthFirst).toBe(0);
    }
  });

  it("does not let a date typed inside a chat message decide how the chat's dates are read", () => {
    const parsed = parseExport(
      [
        "03/04/2026, 10:00 - Lena: The ceiling leaked on these days:",
        "11/13/2025",
        "12/25/2025: the worst one",
        "05/06/2026, 10:00 - Brenner: I will come.",
      ].join("\n"),
    );
    // Two month-first dates stand in the text of a message. The dates that start the messages settle nothing: still a guess, and said so.
    expect(parsed).toMatchObject({ format: "chat", dateOrder: "dmy", orderGuessed: true, orderChosen: false, unreadDates: 0 });
    expect(parsed.orderEvidence).toEqual({ dayFirst: 0, monthFirst: 0, either: 2, fixed: 0 });
    expect(parsed.messages.map((message) => [message.line, message.lastLine, formatDay(message.at)])).toEqual([
      [1, 3, "3 Apr 2026"],
      [4, 4, "5 Jun 2026"],
    ]);
    expect(dateOrderNote(parsed)).toContain("Dates read as day/month/year: a guess.");
    // In a diary every dated line starts an entry, so there each one counts.
    const notes = parseExport(["03/04/2026: Stayed late.", "13/04/2026: Stayed late again."].join("\n"));
    expect(notes).toMatchObject({ format: "diary", dateOrder: "dmy", orderGuessed: false });
    expect(notes.orderEvidence).toEqual({ dayFirst: 1, monthFirst: 0, either: 1, fixed: 0 });
  });

  it("does not take an impossible date for the start of a message", () => {
    const parsed = parseExport("28/02/2026, 10:00 - A: The meter said\n31/02/2026, 10:00 - B: this is not a date\n01/03/2026, 10:00 - A: ok");
    expect(parsed.messages.map((message) => [message.line, message.lastLine])).toEqual([
      [1, 2],
      [3, 3],
    ]);
    expect(parsed.messages[0]!.text).toContain("31/02/2026");
  });

  it("reads a diary: numeric and written dates, a heading, and entries over two lines", () => {
    const parsed = parseExport(
      [
        "My overtime notes",
        "",
        "Mon 07/09/2026: Stayed until 18:10.",
        "8 September 2026 - Normal day.",
        "2026-09-15: Stayed until 19:00.",
        "No break either.",
        "Thu 17/09/2026 18:30 Left late again.",
      ].join("\n"),
    );
    expect(parsed.format).toBe("diary");
    expect(parsed.ignoredLines).toBe(2);
    expect(parsed.senders).toEqual([]);
    expect(parsed.messages.map((message) => [message.line, message.lastLine, formatDay(message.at), message.hasTime])).toEqual([
      [3, 3, "7 Sep 2026", false],
      [4, 4, "8 Sep 2026", false],
      [5, 6, "15 Sep 2026", false],
      [7, 7, "17 Sep 2026", true],
    ]);
    expect(parsed.messages[2]!.text).toBe("Stayed until 19:00.\nNo break either.");
    expect(parsed.messages[3]!.text).toBe("Left late again.");
  });

  it("reads a diary whose dates stand alone on their line, and can prove those entries", () => {
    const parsed = parseExport(["07/09/2026", "Stayed until 18:10.", "", "Tue 08/09/2026:", "", "Normal day.", "No overtime.", "2026-09-09 17:45"].join("\n"));
    expect(parsed.format).toBe("diary");
    expect(parsed.messages.map((message) => [message.line, message.lastLine, formatDay(message.at), message.text, message.hasTime])).toEqual([
      [1, 2, "7 Sep 2026", "Stayed until 18:10.", false],
      [4, 7, "8 Sep 2026", "Normal day.\nNo overtime.", false],
      [8, 8, "9 Sep 2026", "", true],
    ]);
    for (const message of parsed.messages) expect(citationHolds(parsed, { messageId: message.id, line: message.line, lastLine: message.lastLine })).toBe(true);
    // An entry with a date and no words is skipped, not sent to the model.
    expect(planRun(parsed, work, "").rows.map((row) => row.skip)).toEqual([null, null, "no-words"]);
    // The lines between the date and the words must be blank for the citation to hold.
    const forged = { ...parsed, lines: parsed.lines.map((line, index) => (index === 4 ? "Something else." : line)) };
    expect(citationHolds(forged, { messageId: 1, line: 4, lastLine: 7 })).toBe(false);
  });

  it("keeps a chat message whose words start on the line after the name", () => {
    const parsed = parseExport(["01/03/2026, 08:00 - Lena:", "The ceiling is leaking.", "01/03/2026, 09:00 - Brenner: I will come."].join("\n"));
    expect(parsed.messages.map((message) => [message.line, message.lastLine, message.sender, message.text])).toEqual([
      [1, 2, "Lena", "The ceiling is leaking."],
      [3, 3, "Brenner", "I will come."],
    ]);
    expect(citationHolds(parsed, { messageId: 0, line: 1, lastLine: 2 })).toBe(true);
    const item: Item = {
      messageId: 0,
      line: 1,
      lastLine: 2,
      side: "me",
      label: "reported a problem",
      labelBy: "model",
      labelReplies: ["reported a problem"],
      unsorted: false,
      wording: { kind: "neutral", text: "Tenant reported that the ceiling is leaking.", attempts: [], confirmed: [], trimmed: false },
    };
    const timeline = buildTimeline([item], parsed, housing);
    expect(timeline.dropped).toEqual([]);
    expect(timeline.entries).toHaveLength(1);
  });

  it("finds nothing in text without dates", () => {
    const parsed = parseExport("hello\nthis is not an export");
    expect(parsed.format).toBe("unknown");
    expect(parsed.messages).toEqual([]);
    expect(parseExport("").messages).toEqual([]);
  });

  it("builds the same bundled chat on every load", () => {
    const parsed = parseExport(leak.text);
    expect(parsed.lines.length).toBe(336);
    expect(parsed.messages.length).toBe(334);
    expect(parsed.lines[0]).toMatch(/^03\/11\/2025, 18:02 - Messages and calls are end-to-end encrypted/);
    expect(parsed.senders.map((sender) => sender.name)).toEqual(["Lena Hartman", "Mr. Brenner"]);
    // Every message's lines are the file's lines.
    for (const message of parsed.messages) expect(citationHolds(parsed, { messageId: message.id, line: message.line, lastLine: message.lastLine })).toBe(true);
  });
});

describe("paper-trail: the prefilter and the label lists", () => {
  const message = (text: string, kind: "text" | "media" | "system" = "text") => ({
    id: 0,
    line: 1,
    lastLine: 1,
    at: TODAY,
    minutes: 0,
    hasTime: true,
    sender: "A",
    text,
    kind,
  });

  it("skips only what is plainly chit-chat", () => {
    const names = new Set(["lena"]);
    expect(prefilter(message("", "system"), housing)).toBe("system");
    expect(prefilter(message("<Media omitted>", "media"), housing)).toBe("media");
    expect(prefilter(message("👍"), housing)).toBe("no-words");
    expect(prefilter(message("Ok, thanks."), housing)).toBe("polite");
    expect(prefilter(message("Good morning Lena."), housing, names)).toBe("polite");
    expect(prefilter(message("A parcel came for you today."), housing)).toBe("small-talk");
    expect(prefilter(message("Happy new year!"), housing)).toBe("small-talk");
  });

  it("never skips a message with a word of the dispute, or one it cannot place", () => {
    expect(prefilter(message("Happy new year. Any news on the roofer?"), housing)).toBeNull();
    expect(prefilter(message("Hello? I wrote a week ago about the mould."), housing)).toBeNull();
    expect(prefilter(message("Thanks, rent sent."), housing)).toBeNull();
    // Short, but not only polite words: it could be a promise.
    expect(prefilter(message("Ok will do"), housing)).toBeNull();
    expect(prefilter(message("Nobody came today either."), housing)).toBeNull();
    expect(prefilter(message("Worked through lunch, no break at all."), work)).toBeNull();
    expect(prefilter(message("Mum's birthday lunch."), work)).toBe("small-talk");
  });

  it("is a word list, in the order the page gives: what is skipped first, then the dispute's words", () => {
    for (const dispute of DISPUTES) {
      expect(dispute.keepExamples.length).toBeGreaterThan(2);
      for (const word of dispute.keepExamples) {
        // Each example the page names is a word of the list, and keeps even small talk out of the skipped pile.
        expect(dispute.keep.test(word), word).toBe(true);
        expect(prefilter(message(`Happy birthday! The ${word} again.`), dispute)).toBeNull();
        // System lines, photos and deleted messages are skipped before the words are looked at.
        expect(prefilter(message(`Brenner changed the subject to ${word}`, "system"), dispute)).toBe("system");
      }
    }
    // At most six polite words: a seventh sends it on.
    expect(prefilter(message("Ok thanks, have a good day"), housing)).toBe("polite");
    expect(prefilter(message("Ok thanks, hello, have a very good day"), housing)).toBeNull();
    // A relevant message without any listed word can land in the skipped pile: the page says so, and lists it.
    expect(prefilter(message("It came through the bedroom light again, by the parcel shelf."), housing)).toBe("small-talk");
    expect(Object.keys(SKIP_WORDS).sort()).toEqual(["deleted", "media", "no-words", "polite", "small-talk", "system"]);
  });

  it("sends a bare yes or no to the model when it answers a question about the dispute", () => {
    const parsed = parseExport(
      [
        "01/03/2026, 08:00 - Lena: Will you repair the roof this month?",
        "01/03/2026, 08:01 - Lena: <Media omitted>",
        "01/03/2026, 08:05 - Brenner: No.",
        "02/03/2026, 08:00 - Brenner: A parcel came. Can you pick it up at 17:30?",
        "02/03/2026, 08:05 - Lena: Yes, fine.",
        "03/03/2026, 08:00 - Lena: Any news on the roof?",
        "03/03/2026, 08:05 - Brenner: Have a nice weekend.",
        "04/03/2026, 08:00 - Lena: Is the roofer coming?",
        "04/03/2026, 08:01 - Lena: Ok.",
      ].join("\n"),
    );
    const plan = planRun(parsed, housing, "Lena");
    expect(plan.rows.map((row) => row.skip)).toEqual([
      null,
      "media",
      null, // "No." after a question about the roof: it may be a refusal
      "small-talk",
      "polite", // "Yes, fine." about a parcel
      null,
      "polite", // a greeting answers nothing
      null,
      "polite", // her own "Ok." after her own question
    ]);
    expect(answersDisputeQuestion(parsed.messages, 2, housing)).toBe(true);
    expect(answersDisputeQuestion(parsed.messages, 4, housing)).toBe(false);
    expect(answersDisputeQuestion(parsed.messages, 0, housing)).toBe(false);
  });

  it("offers a message only the labels its sender can have", () => {
    const names = (side: "me" | "them", format: "chat" | "diary") => allowedLabels(housing, side, format).map((label) => label.name);
    expect(names("me", "chat")).toEqual(["reported a problem", "repair done", "payment", "pressure", "irrelevant"]);
    expect(names("them", "chat")).toEqual(["promised action", "refused or blamed", "repair done", "payment", "pressure", "irrelevant"]);
    expect(names("me", "diary")).toHaveLength(7);
  });

  it("asks small: the label job and the sentence job fit a small model, and never show the date", () => {
    const parsed = parseExport(leak.text);
    const plan = planRun(parsed, housing, leak.me);
    let largest = 0;
    for (const row of plan.send) {
      const label = labelJob(housing, parsed, row, leak.me);
      const sentence = neutralJob(housing, parsed.format, row, "reported a problem", "The number 7 is not in the message.");
      largest = Math.max(largest, estimateTokens(`${label.system}\n${label.prompt}`), estimateTokens(`${sentence.system}\n${sentence.prompt}`));
      // The date and the time stay with code: only the message's words go out.
      const stamp = parsed.lines[row.message.line - 1]!.slice(0, 17);
      expect(stamp).toMatch(/^\d{2}\/\d{2}\/\d{4}, \d{2}:\d{2}$/);
      expect(label.prompt).not.toContain(stamp.slice(0, 10));
      expect(sentence.prompt).not.toContain(stamp.slice(0, 10));
      expect(label.choices).toEqual(label.input.allowed);
    }
    expect(largest).toBeLessThan(330);

    const report = plan.send.find((row) => row.message.text.startsWith("Hello, has the roofer been yet?"))!;
    const job = labelJob(housing, parsed, report, leak.me);
    expect(job.system).toContain("between a tenant and a landlord");
    expect(job.prompt).toContain("Message to label, written by the tenant:");
    // The two messages before this one are chit-chat that code skipped: they are not shown, so there is no context.
    expect(job.context).toEqual([]);
    expect(job.prompt).not.toContain("Earlier, for context only:");
    // A message whose neighbours also go to the model is shown with them.
    const answer = plan.send.find((row) => row.message.text.startsWith("It is not condensation."))!;
    const answered = labelJob(housing, parsed, answer, leak.me);
    expect(answered.context).toHaveLength(2);
    expect(answered.prompt).toContain(
      "Earlier, for context only:\nTenant: Hello? I wrote a week ago about the mould.\nLandlord: Mould is from condensation. You need to open the window more.\n",
    );
    expect(job.prompt).toContain("- reported a problem: a fault or damage, or that it is still not fixed");
    expect(job.prompt).not.toContain("promised action");
    const asked = neutralJob(housing, "chat", report, "reported a problem");
    expect(asked.prompt).toContain('Start with "Tenant".');
    // The example is a whole pair, a message and its sentence, with nothing left to fill in.
    expect(asked.prompt).toContain('Example, on another message:\nMessage: "Hi, the kitchen tap has no hot water again, this is a joke!"\nSentence: Tenant reported that the kitchen tap had no hot water.');
    expect(`${asked.system}\n${asked.prompt}`).not.toMatch(/<[a-z ]+>|\{[a-z ]+\}|\[[a-z ]+\]|\.\.\.|…/i);
    expect(asked.prompt).not.toContain("27");
    expect(asked.input.retry).toBe(false);
  });

  it("puts no skipped message into a prompt, not even as context", async () => {
    for (const sample of SAMPLES) {
      const parsed = parseExport(sample.text);
      const dispute = disputeOf(sample.dispute);
      const plan = planRun(parsed, dispute, sample.me);
      const sent = new Set(plan.send.map((row) => row.message.id));
      // The plan and the label job go by one rule.
      plan.rows.forEach((row, index) => expect(skipReasonAt(parsed, index, dispute)).toBe(row.skip));
      let withContext = 0;
      for (const row of plan.send) {
        const job = labelJob(dispute, parsed, row, sample.me);
        expect(job.context.length).toBeLessThanOrEqual(2);
        for (const id of job.context) {
          expect(sent.has(id)).toBe(true);
          expect(id).toBeLessThan(row.message.id);
        }
        expect(job.prompt.includes("Earlier, for context only:")).toBe(job.context.length > 0);
        if (job.context.length > 0) withContext += 1;
      }
      expect(withContext).toBeGreaterThan(0);

      // The whole run, as an engine sees it: every prompt of every call, with its system line.
      const prompts: string[] = [];
      const recording: ScriptedBrain = {
        task: (request) => {
          prompts.push(`${request.system ?? ""}\n${request.prompt}`);
          return brain.task!(request);
        },
      };
      const engine = createScriptedEngine({ brain: () => recording });
      await runTrail(engine, { dispute, parsed, me: sample.me }, plan.send);
      expect(prompts.length).toBeGreaterThanOrEqual(plan.send.length);
      // Skipped texts that are long enough to tell apart, and that no message sent to the model repeats.
      const marks = plan.skipped
        .map((row) => row.message.text.replace(/\s+/g, " ").slice(0, 40))
        .filter((mark) => mark.length >= 16 && !plan.send.some((row) => row.message.text.replace(/\s+/g, " ").includes(mark)));
      expect(marks.length).toBeGreaterThan(5);
      const all = prompts.join("\n");
      for (const mark of marks) expect(all.includes(mark), mark).toBe(false);
    }

    // A hostile neighbour: private small talk right before a report, and a bare "Yes." that answers a question.
    const parsed = parseExport(
      [
        "01/03/2026, 08:00 - Brenner: A parcel came for you today. It is from the clinic.",
        "01/03/2026, 08:01 - Lena: Thanks!",
        "01/03/2026, 08:05 - Lena: The ceiling is leaking again.",
        "01/03/2026, 08:06 - Brenner: Will you be in on Friday? I will send the roofer.",
        "01/03/2026, 08:07 - Lena: Yes.",
      ].join("\n"),
    );
    const plan = planRun(parsed, housing, "Lena");
    expect(plan.rows.map((row) => row.skip)).toEqual(["small-talk", "polite", null, null, null]);
    const leaking = labelJob(housing, parsed, plan.send[0]!, "Lena");
    expect(leaking.context).toEqual([]);
    expect(leaking.prompt).not.toMatch(/clinic|parcel|Thanks/);
    const yes = labelJob(housing, parsed, plan.send[2]!, "Lena");
    expect(yes.context).toEqual([2, 3]);
    expect(yes.prompt).toContain("Earlier, for context only:\nTenant: The ceiling is leaking again.\nLandlord: Will you be in on Friday? I will send the roofer.\n");
    // The call log names the context, so "what the model was asked" hides nothing it was shown.
    const notes: Array<{ label: string; prompt: string }> = [];
    await runTrail(createScriptedEngine({ brain: () => brain }), { dispute: housing, parsed, me: "Lena" }, plan.send, {
      onCall: (note) => notes.push({ label: note.label, prompt: note.prompt }),
    });
    const labelCalls = notes.filter((note) => note.label.startsWith("Label"));
    expect(labelCalls.map((note) => /for context: (.*)$/.exec(note.prompt)?.[1] ?? null)).toEqual([null, "L3", "L3, L4"]);
    expect(labelCalls[2]!.prompt).toContain("With the 2 messages before it for context: L3, L4");
  });

  it("gives each skip a reason that says what the filter saw", () => {
    // A bare "No." is no greeting: the reason names the words, and each example in it is on the polite list.
    expect(prefilter(message("No."), housing)).toBe("polite");
    expect(SKIP_WORDS.polite).toBe("Only polite words (ok, yes, thanks, hello)");
    expect(prefilter(message("ok yes thanks hello"), housing)).toBe("polite");
    // One word from the small-talk list is all the filter knows about such a message.
    expect(SKIP_WORDS["small-talk"]).toBe("With a small-talk word (parcel, bins, birthday)");
    for (const word of ["parcel", "bins", "birthday"]) expect(prefilter(message(`About the ${word}, then.`), housing), word).toBe("small-talk");
  });

  it("counts the messages that are too long for the model to be shown whole", () => {
    const tail = "And the deposit was never returned.";
    const long = `The ceiling is leaking. ${"It drips on the bed every night. ".repeat(16)}${tail}`;
    expect(long.length).toBeGreaterThan(MODEL_TEXT_CHARS);
    const parsed = parseExport(`01/03/2026, 08:00 - Lena: ${long}\n01/03/2026, 09:00 - Brenner: I will send my roofer.`);
    const plan = planRun(parsed, housing, "Lena");
    expect(cutForModel(plan)).toBe(1);
    const job = labelJob(housing, parsed, plan.send[0]!, "Lena");
    expect(job.prompt).toContain("…");
    expect(job.prompt).not.toContain(tail);
    expect(neutralJob(housing, "chat", plan.send[0]!, "reported a problem").prompt).not.toContain(tail);
    // The check still reads the whole message, and so does the citation.
    expect(job.input.text).toContain(tail);
    // The bundled samples have no such message, so the page has nothing to say there.
    for (const sample of SAMPLES) expect(cutForModel(planRun(parseExport(sample.text), disputeOf(sample.dispute), sample.me))).toBe(0);
  });

  it("says so when a chat has more than two senders: everyone but you is read as the other side", () => {
    const three = parseExport(
      [
        "01/03/2026, 08:00 - Sam: The heating is broken.",
        "01/03/2026, 08:05 - Alex: I will call the engineer myself then.",
        "01/03/2026, 09:00 - Mrs Ortiz: I will send the engineer on Thursday.",
      ].join("\n"),
    );
    expect(sidesNote(three, housing, "Sam")).toBe(
      "This chat has 3 senders. Every message that is not from Sam is read as the landlord's, whoever wrote it (Alex, Mrs Ortiz): it gets the landlord's labels, and its sentence starts with “Landlord”.",
    );
    // The note says what code does: the flatmate's line is on the landlord's side, with the landlord's list and role.
    const plan = planRun(three, housing, "Sam");
    expect(plan.rows.map((row) => [row.message.sender, row.side])).toEqual([
      ["Sam", "me"],
      ["Alex", "them"],
      ["Mrs Ortiz", "them"],
    ]);
    const flatmate = plan.send.find((row) => row.message.sender === "Alex")!;
    expect(labelJob(housing, three, flatmate, "Sam").choices).toContain("promised action");
    expect(neutralJob(housing, "chat", flatmate, "promised action").prompt).toContain('Start with "Landlord".');
    // A chat of two, and a diary, need no such note. A large group is named in part.
    expect(sidesNote(parseExport("01/03/2026, 08:00 - Lena: one\n01/03/2026, 08:01 - Brenner: two"), housing, "Lena")).toBeNull();
    expect(sidesNote(parseExport(diary.text), work, "")).toBeNull();
    const group = parseExport(["A", "B", "C", "D", "E", "F", "G"].map((name, index) => `01/03/2026, 08:0${index} - ${name}: The roof leaks.`).join("\n"));
    expect(sidesNote(group, housing, "A")).toContain("(B, C, D, E and 2 more)");
  });
});

describe("paper-trail: the neutral sentence is checked against the message", () => {
  const source = "The roofer is booked for 18 December, between 9:00 and 12:00. It costs £1,150 and takes three days.";

  it("passes a faithful sentence, and says what it confirmed", () => {
    const check = checkNeutral("Landlord stated that the roofer is booked for 18 December, between 9:00 and 12:00.", source, ROLES);
    expect(check).toMatchObject({ ok: true, trimmed: false, confirmed: ["18", "9:00", "12:00", "December"] });
  });

  it("reads one number however it is written", () => {
    for (const sentence of [
      "Landlord stated that it costs £1150.",
      "Landlord stated that it costs 1,150.00 pounds.",
      "Landlord stated that it takes 3 days.",
      "Landlord stated that the visit is between 9.00 and 12.00.",
      "Landlord stated that the visit is on the 18th of December.",
    ]) {
      expect(checkNeutral(sentence, source, ROLES).ok, sentence).toBe(true);
    }
    expect(numbersIn("09:30, 1,150 and three").map((hit) => hit.key)).toEqual(["9|30", "1150", "3"]);
    // A word that every JavaScript object knows is not a number, a count or a length of time.
    expect(numbersIn("the constructor and the roofer")).toEqual([]);
    expect(checkNeutral("Tenant reported that the constructor will check the roof.", "The constructor will check the roof.", ROLES).ok).toBe(true);
  });

  it("refuses a number, an amount or a year the message does not have", () => {
    const cases: Array<[string, string]> = [
      ["Landlord stated that the roofer would come within 7 days.", "The number 7 is not in the message."],
      ["Landlord stated that the roofer is booked for 18 December 2025.", "The number 2025 is not in the message."],
      ["Landlord stated that it costs £1,200.", "The number 1,200 is not in the message."],
      ["Landlord stated that the roofer is booked for 19 December.", "The number 19 is not in the message."],
      ["Landlord stated that the visit starts at 9:30.", "The number 9:30 is not in the message."],
      // A piece of a time is not the time.
      ["Landlord stated that the visit takes 00 minutes.", "The number 00 is not in the message."],
      ["Landlord stated that it takes four days.", "The number four is not in the message."],
    ];
    for (const [sentence, problem] of cases) {
      expect(checkNeutral(sentence, source, ROLES), sentence).toMatchObject({ ok: false, code: "number", problem });
    }
  });

  it("lets a part of a date or a reference stand alone, but not a part of a time", () => {
    const dated = "Booked 18/12/2025, reference EH-2026-0417, at 9:30.";
    expect(checkNeutral("Landlord stated that the visit is booked for the 18th.", dated, ROLES).ok).toBe(true);
    expect(checkNeutral("Landlord stated that the reference is EH-2026-0417.", dated, ROLES).ok).toBe(true);
    expect(checkNeutral("Landlord stated that the visit lasts 30 minutes.", dated, ROLES)).toMatchObject({ ok: false, code: "number" });
  });

  it("refuses a weekday, a month or a tomorrow the message does not have", () => {
    const said = "I will send someone on Thursday, maybe.";
    expect(checkNeutral("Landlord stated that someone would come on Thursday.", said, ROLES).ok).toBe(true);
    expect(checkNeutral("Landlord stated that someone would come on Friday.", said, ROLES)).toMatchObject({
      ok: false,
      code: "day",
      problem: '"Friday" is not in the message.',
    });
    expect(checkNeutral("Landlord stated that someone would come tomorrow.", said, ROLES)).toMatchObject({ ok: false, code: "day" });
    expect(checkNeutral("Landlord stated that someone would come in March.", said, ROLES)).toMatchObject({ ok: false, code: "day" });
    // "may" and "march" as everyday words are not months.
    expect(checkNeutral("Landlord stated that someone may come on Thursday.", said, ROLES).ok).toBe(true);
    expect(dayWordsIn("Thurs, 3 Dec, may and sat", false).map((hit) => hit.key)).toEqual(["thursday", "december", "may", "saturday"]);
    expect(dayWordsIn("They may march and sat down in June", true).map((hit) => hit.key)).toEqual(["june"]);
  });

  it("refuses the first and the second person", () => {
    const said = "We have been sleeping in the living room. You know why.";
    expect(checkNeutral("Tenant reported that we have been sleeping in the living room.", said, ROLES)).toMatchObject({
      ok: false,
      code: "person",
      problem: 'It is not in the third person: it says "we".',
    });
    expect(checkNeutral("I have been sleeping in the living room.", said, ROLES)).toMatchObject({ ok: false, code: "person" });
    expect(checkNeutral("Tenant stated that you know why.", said, ROLES)).toMatchObject({ ok: false, code: "person" });
    expect(checkNeutral("Tenant reported that they have been sleeping in the living room.", said, ROLES).ok).toBe(true);
  });

  it("refuses a judging word, even one the message used", () => {
    const said = "This is disgusting. There is black mould on the ceiling.";
    expect(checkNeutral("Tenant reported that it is disgusting that there is black mould on the ceiling.", said, ROLES)).toMatchObject({
      ok: false,
      code: "judgement",
      problem: 'It carries a judging word: "disgusting".',
    });
    expect(checkNeutral("Tenant reported that the landlord is clearly negligent.", said, ROLES)).toMatchObject({ ok: false, code: "judgement" });
    expect(JUDGEMENT_WORDS).toContain("ridiculous");
  });

  it("refuses a name the message does not have, and allows the two roles", () => {
    const said = "Ms Calloway said the hours will be on the October payslip.";
    expect(checkNeutral("Employee recorded that Ms Calloway said the hours will be on the October payslip.", said, ["Employee", "Employer"]).ok).toBe(true);
    expect(checkNeutral("Employee recorded that Mr Hughes said the hours will be paid.", said, ["Employee", "Employer"])).toMatchObject({
      ok: false,
      code: "name",
      problem: 'The name "Mr" is not in the message.',
    });
    expect(checkNeutral("The Employee recorded that the Employer said the hours will be paid.", said, ["Employee", "Employer"]).ok).toBe(true);
  });

  it("refuses a question, an empty reply and a sentence that runs on", () => {
    expect(checkNeutral("Did the landlord send someone?", "x", ROLES)).toMatchObject({ ok: false, code: "question" });
    expect(checkNeutral("", "x", ROLES)).toMatchObject({ ok: false, code: "empty" });
    expect(checkNeutral("```\n```", "x", ROLES)).toMatchObject({ ok: false, code: "empty" });
    const long = `Tenant reported that ${Array.from({ length: MAX_SENTENCE_WORDS }, () => "water").join(" ")}.`;
    expect(checkNeutral(long, "water", ROLES)).toMatchObject({ ok: false, code: "long" });
  });

  it("keeps the first sentence only, so a second one is never trusted", () => {
    const check = checkNeutral(
      "Landlord stated that the roofer is booked for 18 December. This means the repair will be finished within 2 weeks.",
      source,
      ROLES,
    );
    expect(check).toMatchObject({ ok: true, trimmed: true, sentence: "Landlord stated that the roofer is booked for 18 December." });
    expect(firstSentence("Mr. Brenner said 9.30 is fine. Then he left.")).toEqual({ sentence: "Mr. Brenner said 9.30 is fine.", more: true });
  });

  it("reads the sentence out of a dressed-up reply", () => {
    expect(cleanReply('Sentence: "Tenant reported a leak."')).toBe("Tenant reported a leak.");
    expect(cleanReply("Here is the sentence:\n**Tenant reported a leak.**")).toBe("Tenant reported a leak.");
    expect(cleanReply("- Tenant reported a leak")).toBe("Tenant reported a leak");
    expect(checkNeutral("Tenant reported a leak", "There is a leak", ROLES)).toMatchObject({ ok: true, sentence: "Tenant reported a leak." });
  });
});

describe("paper-trail: sentences that used to slip through", () => {
  const drip = "Good morning. There is water dripping from the bedroom ceiling, near the window.";
  const TENANT = { role: "Tenant", examples: [housing.example.me.sentence, housing.example.them.sentence] };

  it("refuses the prompt's own example, copied back", () => {
    expect(checkNeutral("Tenant reported that the kitchen tap had no hot water.", drip, ROLES, TENANT)).toMatchObject({
      ok: false,
      code: "example",
      problem: "It repeats the example, not this message.",
    });
    expect(checkNeutral("Sentence: Tenant reported that the kitchen tap had no hot water", drip, ROLES, TENANT)).toMatchObject({ ok: false, code: "example" });
    // The other side's example is no better.
    expect(checkNeutral("Landlord stated that a plumber would visit the flat.", "I will come on Friday.", ROLES, { ...TENANT, role: "Landlord" })).toMatchObject({
      ok: false,
      code: "example",
    });
    // Each example keeps the rules itself: on its own message it passes, so the prompt never shows a sentence code would refuse.
    for (const dispute of [housing, work]) {
      for (const side of ["me", "them"] as const) {
        const example = dispute.example[side];
        expect(checkNeutral(example.sentence, example.message, [dispute.me, dispute.them], { role: side === "me" ? dispute.me : dispute.them }).ok, example.sentence).toBe(true);
      }
    }
  });

  it("refuses a sentence that speaks for the wrong side, or for nobody", () => {
    expect(checkNeutral("Landlord reported that water is dripping from the bedroom ceiling.", drip, ROLES, TENANT)).toMatchObject({
      ok: false,
      code: "role",
      problem: 'It does not start with "Tenant".',
    });
    expect(checkNeutral("Water is dripping from the bedroom ceiling.", drip, ROLES, TENANT)).toMatchObject({ ok: false, code: "role" });
    expect(checkNeutral("Tenants reported that water is dripping from the bedroom ceiling.", drip, ROLES, TENANT)).toMatchObject({ ok: false, code: "role" });
    expect(checkNeutral("The tenant reported that water is dripping from the bedroom ceiling.", drip, ROLES, TENANT).ok).toBe(true);
    expect(checkNeutral("Tenant reported that water is dripping from the bedroom ceiling.", drip, ROLES, TENANT).ok).toBe(true);
  });

  it("cuts a short lead-in, and never takes the lead-in for the sentence", () => {
    expect(checkNeutral("Sure! Here is the sentence: Tenant reported that water is dripping from the bedroom ceiling.", drip, ROLES, TENANT)).toMatchObject({
      ok: true,
      sentence: "Tenant reported that water is dripping from the bedroom ceiling.",
    });
    // Without the role in it, "Sure!" used to pass as the whole sentence.
    expect(checkNeutral("Sure! Here is the neutral sentence you asked for.", drip, ROLES, TENANT)).toMatchObject({ ok: false, code: "role" });
    expect(checkNeutral("Sure!", drip, ROLES)).toMatchObject({ ok: false, code: "ungrounded" });
    expect(checkNeutral("Okay. Water drips.", drip, ROLES)).toMatchObject({ ok: false, code: "ungrounded" });
  });

  it("refuses a sentence that is not made of the message", () => {
    expect(checkNeutral("Tenant stated that the landlord assaulted a neighbour.", "Thank you for coming today.", ROLES, TENANT)).toMatchObject({
      ok: false,
      code: "ungrounded",
      problem: "Only 0 of its 2 main words are in the message. Use the message's own words.",
    });
    expect(checkNeutral("Tenant reported that the landlord broke the bedroom ceiling on purpose with a hammer.", drip, ROLES, TENANT)).toMatchObject({
      ok: false,
      code: "ungrounded",
    });
    expect(checkNeutral("Tenant reported that it is.", drip, ROLES, TENANT)).toMatchObject({ ok: false, code: "ungrounded" });
    expect(checkNeutral("Tenant: it is so.", drip, ROLES, TENANT)).toMatchObject({ ok: false, code: "ungrounded", problem: "It says nothing that is in the message." });
    expect(checkNeutral("Landlord: 18.", "The roofer is booked for 18 December.", ROLES, { role: "Landlord" })).toMatchObject({ ok: false, code: "ungrounded" });
    // A sentence that is all frame is judged by the frame's words.
    expect(checkNeutral("Employee recorded that they asked HR for the records.", "Asked HR for my clock-in records.", ["Employee", "Employer"], { role: "Employee" }).ok).toBe(true);
    expect(checkNeutral("Tenant asked a question.", "Any news? Please answer.", ROLES, TENANT)).toMatchObject({ ok: false, code: "ungrounded" });
    // The message's words in another form are still its words, and a confirmed number counts as one.
    expect(checkNeutral("Tenant reported that water dripped from the ceiling of the bedroom by the window.", drip, ROLES, TENANT).ok).toBe(true);
    expect(checkNeutral("Landlord stated that the visit is booked for 18 December.", "The roofer is booked for 18 December.", ROLES, { role: "Landlord" }).ok).toBe(true);
  });

  it("refuses a count or an order the message does not give", () => {
    const again = "The ceiling leaked again last night.";
    for (const sentence of [
      "Tenant reported that the ceiling leaked for the fourth time last night.",
      "Tenant reported that the ceiling leaked twice last night.",
      "Tenant reported that the ceiling leaked again within one night.",
      "Tenant reported that the ceiling leaked again, half of last night.",
      "Tenant reported that the ceiling leaked a dozen times last night.",
      "Tenant reported that the ceiling leaked again last night, a million litres.",
    ]) {
      expect(checkNeutral(sentence, again, ROLES, TENANT), sentence).toMatchObject({ ok: false, code: "number" });
    }
    expect(checkNeutral("Tenant reported that the ceiling leaked for the fourth time.", again, ROLES, TENANT)).toMatchObject({
      problem: '"fourth" is not in the message.',
    });
    // How often is a count too: "again" is not "repeatedly", and a week without an answer is not "never".
    expect(checkNeutral("Tenant reported that the ceiling leaked repeatedly last night.", again, ROLES, TENANT)).toMatchObject({ ok: false, code: "number" });
    expect(checkNeutral("Tenant reported that the landlord never gave an answer.", "No answer for a week.", ROLES, TENANT)).toMatchObject({
      ok: false,
      code: "number",
      problem: '"never" is not in the message.',
    });
    expect(checkNeutral("Tenant reported that both rooms have mould.", "The bedroom has mould.", ROLES, TENANT)).toMatchObject({ ok: false, code: "number" });
    expect(checkNeutral("Tenant reported that the ceiling leaks every time it rains.", "The ceiling still leaks every time it rains.", ROLES, TENANT).ok).toBe(true);
    // The same words pass when the message has them, in words or in digits.
    expect(checkNeutral("Tenant reported that the bucket filled twice and this is the fourth month.", "The bucket filled twice. This is the fourth month.", ROLES, TENANT)).toMatchObject({
      ok: true,
      confirmed: ["fourth"],
    });
    expect(checkNeutral("Tenant reported that the bucket filled twice.", "The bucket filled 2 times.", ROLES, TENANT).ok).toBe(true);
    expect(checkNeutral("Tenant reported that the roofer is coming on the eighteenth.", "The roofer is coming on the 18th.", ROLES, TENANT).ok).toBe(true);
    expect(checkNeutral("Tenant reported that one tile slipped.", "A tile slipped.", ROLES, TENANT).ok).toBe(true);
    // "no one" counts nothing.
    expect(checkNeutral("Tenant reported that no one came today.", "Nobody came today.", ROLES, TENANT).ok).toBe(true);
  });

  it("refuses a length of time the message does not give", () => {
    const weeks = "It has been three weeks since you said you would send someone.";
    expect(checkNeutral("Tenant stated that it has been three months since the landlord said someone would be sent.", weeks, ROLES, TENANT)).toMatchObject({
      ok: false,
      code: "unit",
      problem: '"months" is a length of time the message does not give.',
    });
    expect(checkNeutral("Tenant stated that it has been three weeks since the landlord said someone would be sent.", weeks, ROLES, TENANT).ok).toBe(true);
    expect(checkNeutral("Landlord stated that the roofer would check it within days.", "I will ask my roofer to check it next week.", ROLES, { role: "Landlord" })).toMatchObject({
      ok: false,
      code: "unit",
    });
    expect(checkNeutral("Employee recorded that they stayed 2 hours late.", "Stayed 2 hrs late.", ["Employee", "Employer"], { role: "Employee" }).ok).toBe(true);
    // "HR" is an office, not an hour.
    expect(checkNeutral("Employee recorded that they waited hours for an answer.", "Asked HR for an answer.", ["Employee", "Employer"], { role: "Employee" })).toMatchObject({
      ok: false,
      code: "unit",
    });
  });

  it("refuses a no that the message never said", () => {
    const visit = "I will come and have a look on Friday.";
    expect(checkNeutral("Landlord stated that they will not come and have a look on Friday.", visit, ROLES, { role: "Landlord" })).toMatchObject({
      ok: false,
      code: "negation",
      problem: 'It says "not", and the message says no such thing.',
    });
    expect(checkNeutral("Tenant reported that there is no water dripping from the bedroom ceiling.", drip, ROLES, TENANT)).toMatchObject({ ok: false, code: "negation" });
    expect(checkNeutral("Landlord stated that they won't come on Friday.", visit, ROLES, { role: "Landlord" })).toMatchObject({ ok: false, code: "negation" });
    // A message that says no may be rewritten with a no.
    expect(checkNeutral("Tenant reported that the repair did not work.", "It rained and the repair did not work.", ROLES, TENANT).ok).toBe(true);
    expect(checkNeutral("Tenant reported that the heating is not working.", "The heating has been off since Monday.", ROLES, TENANT).ok).toBe(true);
    // What code cannot see, and the page says so: a no that went missing.
    expect(checkNeutral("Tenant reported that the repair did work.", "The repair did not work.", ROLES, TENANT).ok).toBe(true);
  });

  it("checks a no one way only, as the page and the print sheet say", () => {
    // Added: refused.
    expect(checkNeutral("Landlord stated that the roofer will not come.", "The roofer will come on Friday.", ROLES)).toMatchObject({ ok: false, code: "negation" });
    // Gone missing: not caught. The sentence is made of the message's own words.
    expect(checkNeutral("Tenant reported that the heating works.", "The heating does not work.", ROLES).ok).toBe(true);
    expect(PARAPHRASE_NOTE).toContain("checked by code for names, numbers, dates and negation. These are word checks, a heuristic:");
    expect(PARAPHRASE_NOTE).toContain("A “not” that went missing is not caught, and code cannot check what a sentence means.");
    expect(PARAPHRASE_NOTE).toContain("The quoted original messages are the record.");
    // The other three, each as the note words it.
    expect(checkNeutral("Tenant reported that Brenner saw the leak.", "He saw the leak.", ROLES)).toMatchObject({ ok: false, code: "name" });
    expect(checkNeutral("Tenant reported that the leak is 40 cm wide.", "The leak is wide.", ROLES)).toMatchObject({ ok: false, code: "number" });
    expect(checkNeutral("Tenant reported that the leak started on Monday.", "The leak started.", ROLES)).toMatchObject({ ok: false, code: "day" });
  });

  it("says who wrote the sentences, and names no model that did not run", () => {
    expect(wordingCredit([{ scripted: true, label: "Scripted demo" }])).toBe(
      "No language model was loaded for this run: the one-sentence wordings were written by hand-written rules that stand in for a small model.",
    );
    expect(wordingCredit([{ scripted: false, label: "Gemma 3 1B" }])).toBe("The one-sentence wordings were written by a small language model (Gemma 3 1B).");
    expect(
      wordingCredit([
        { scripted: true, label: "Scripted demo" },
        { scripted: false, label: "Gemma 3 1B" },
        { scripted: false, label: "Gemma 3 1B" },
      ]),
    ).toBe("The one-sentence wordings were written partly by a small language model (Gemma 3 1B) and partly by hand-written rules that stand in for one.");
    expect(wordingCredit([])).toBe("The one-sentence wordings were written by software, not by a person.");
  });

  it("refuses a name in capitals, in two parts or in another alphabet that the message does not have", () => {
    for (const sentence of [
      "Tenant reported to the BBC that water is dripping from the ceiling.",
      "Tenant reported that water is dripping from the ceiling of McDonald.",
      "Tenant reported that water is dripping from the ceiling of Élodie.",
    ]) {
      expect(checkNeutral(sentence, drip, ROLES, TENANT), sentence).toMatchObject({ ok: false, code: "name" });
    }
    expect(checkNeutral("Employee recorded that they asked HR for the records.", "Asked HR for my clock-in records.", ["Employee", "Employer"], { role: "Employee" }).ok).toBe(true);
  });

  it("refuses more ways of saying I and you, and a weekday in the plural", () => {
    expect(checkNeutral("Tenant stated that the landlord should fix it yourself.", "Fix it yourself.", ROLES, TENANT)).toMatchObject({ ok: false, code: "person" });
    expect(checkNeutral("Tenant stated that i saw water dripping from the ceiling.", drip, ROLES, TENANT)).toMatchObject({ ok: false, code: "person" });
    expect(checkNeutral("Tenant stated that the roofer comes on fridays.", "The roofer comes on Thursday.", ROLES, TENANT)).toMatchObject({
      ok: false,
      code: "day",
    });
    expect(checkNeutral("Tenant stated that the roofer comes in june.", "The roofer comes on Thursday.", ROLES, TENANT)).toMatchObject({ ok: false, code: "day" });
    expect(dayWordsIn("on Fridays and mondays, in june", true).map((hit) => hit.key)).toEqual(["friday", "monday", "june"]);
  });

  it("refuses a date or a number spelled so that it would slip past a check of capitals and digits", () => {
    const LANDLORD = { role: "Landlord" };
    const booked = "The roofer is booked for 18 November.";
    // A month or a weekday in short and without its capital is still a month or a weekday.
    expect(checkNeutral("Landlord stated that the roofer is booked for 18 dec.", booked, ROLES, LANDLORD)).toMatchObject({
      ok: false,
      code: "day",
      problem: '"dec" is not in the message.',
    });
    expect(checkNeutral("Landlord stated that the roofer is booked for 18 nov.", booked, ROLES, LANDLORD)).toMatchObject({ ok: true, confirmed: ["18", "nov"] });
    expect(checkNeutral("Landlord stated that the roofer comes on fri.", "The roofer comes on Thursday.", ROLES, LANDLORD)).toMatchObject({ ok: false, code: "day" });
    expect(dayWordsIn("on fri 3 dec, or tues in sept", true).map((hit) => hit.key)).toEqual(["friday", "december", "tuesday", "september"]);
    // The short forms that are everyday words still need their capital.
    expect(dayWordsIn("the sun sat low, they wed in may and it may mar the march", true)).toEqual([]);
    expect(dayWordsIn("Sat or Sun, in Mar", true).map((hit) => hit.key)).toEqual(["saturday", "sunday", "march"]);

    // A digit of another script, or a sign such as a half, is a number too.
    const few = "The roofer will come in a few days.";
    expect(checkNeutral("Landlord stated that the roofer will come in ７ days.", few, ROLES, LANDLORD)).toMatchObject({
      ok: false,
      code: "number",
      problem: "The number ７ is not in the message.",
    });
    expect(checkNeutral("Landlord stated that the roofer will come in ٧ days.", few, ROLES, LANDLORD)).toMatchObject({ ok: false, code: "number" });
    expect(checkNeutral("Landlord stated that the roofer will come in 1½ days.", "The roofer will come in 1 or 2 days.", ROLES, LANDLORD)).toMatchObject({
      ok: false,
      code: "number",
      problem: "The number 1½ is not in the message.",
    });
    // Written that way in the message, it may stay.
    expect(checkNeutral("Tenant reported that the stain covers 2 m² of the ceiling.", "The stain covers 2 m² of the ceiling now.", ROLES, { role: "Tenant" }).ok).toBe(true);
  });

  it("refuses a sentence that opens with the role but speaks about the other side", () => {
    const refused = "You refused to repair the roof.";
    expect(checkNeutral("Tenant's landlord refused to repair the roof.", refused, ROLES, TENANT)).toMatchObject({
      ok: false,
      code: "role",
      problem: 'It does not start with "Tenant".',
    });
    expect(checkNeutral("Tenant’s landlord refused to repair the roof.", refused, ROLES, TENANT)).toMatchObject({ ok: false, code: "role" });
    // Behind a lead-in it is no better.
    expect(checkNeutral("Here it is: Tenant's landlord refused to repair the roof.", refused, ROLES, TENANT)).toMatchObject({ ok: false, code: "role" });
    expect(checkNeutral("Tenant stated that the landlord refused to repair the roof.", refused, ROLES, TENANT).ok).toBe(true);
  });

  it("knows a judging word only from its list", () => {
    expect(checkNeutral("Tenant reported that the filthy ceiling is dripping water.", drip, ROLES, TENANT)).toMatchObject({ ok: false, code: "judgement" });
    for (const word of ["dreadful", "rude", "slumlord", "disgusting"]) expect(JUDGEMENT_WORDS).toContain(word);
  });
});

describe("paper-trail: citations, the timeline and the counts", () => {
  const chat = [
    "01/03/2026, 08:00 - Lena: The ceiling is leaking.",
    "01/03/2026, 08:05 - Lena: It is dripping on the bed.",
    "and on the floor.",
    "01/03/2026, 21:00 - Lena: Still leaking tonight.",
    "02/03/2026, 09:00 - Brenner: A parcel came for you.",
    "10/03/2026, 09:00 - Lena: The leak is worse.",
    "20/03/2026, 09:00 - Lena: Please answer about the leak.",
    "25/03/2026, 10:30 - Brenner: I will send a roofer.",
    "26/03/2026, 10:00 - Lena: The leak is back.",
    "27/03/2026, 10:00 - Lena: Hello?",
  ].join("\n");
  const parsed = parseExport(chat);

  const item = (messageId: number, label: string, change: Partial<Item> = {}): Item => {
    const message = parsed.messages[messageId]!;
    return {
      messageId,
      line: message.line,
      lastLine: message.lastLine,
      side: message.sender === "Lena" ? "me" : "them",
      label,
      labelBy: "model",
      labelReplies: [label],
      unsorted: false,
      wording: { kind: "neutral", text: `Sentence ${messageId}.`, attempts: [{ text: `Sentence ${messageId}.` }], confirmed: [], trimmed: false },
      ...change,
    };
  };

  it("holds a citation only when the lines are the message", () => {
    expect(citationHolds(parsed, { messageId: 1, line: 2, lastLine: 3 })).toBe(true);
    expect(citationHolds(parsed, { messageId: 1, line: 2, lastLine: 2 })).toBe(false);
    expect(citationHolds(parsed, { messageId: 1, line: 3, lastLine: 3 })).toBe(false);
    expect(citationHolds(parsed, { messageId: 99, line: 2, lastLine: 3 })).toBe(false);
    expect(citationHolds(parsed, { messageId: 0, line: 400, lastLine: 400 })).toBe(false);
    // The same line numbers over a different file do not hold either.
    const other = parseExport(chat.replace("dripping on the bed", "dripping on the desk"));
    expect(citationHolds({ ...other, messages: parsed.messages }, { messageId: 1, line: 2, lastLine: 3 })).toBe(false);
    expect(contextLines(parsed, { line: 2, lastLine: 3 }, 1).map((row) => [row.line, row.cited])).toEqual([
      [1, false],
      [2, true],
      [3, true],
      [4, false],
    ]);
  });

  it("merges a day's messages of one kind, numbers the exhibits, and keeps out what it cannot prove", () => {
    const items = [
      item(0, "reported a problem"),
      item(1, "reported a problem"),
      item(2, "reported a problem"),
      item(3, "irrelevant", { wording: null }),
      item(6, "promised action"),
      // Hostile or broken items: a wrong line, a label that is not on the list, no wording, a repeat.
      item(4, "reported a problem", { line: 5 }),
      item(5, "made-up label"),
      item(8, "reported a problem", { wording: null }),
      item(0, "pressure"),
      item(7, "irrelevant", { unsorted: true, wording: null }),
    ];
    const timeline = buildTimeline(items, parsed, housing);
    expect(timeline.entries.map((entry) => [formatDay(entry.at), entry.label.name, entry.items.map((row) => row.exhibit)])).toEqual([
      ["1 Mar 2026", "reported a problem", [1, 2, 3]],
      ["25 Mar 2026", "promised action", [4]],
    ]);
    expect(timeline.exhibits.map((row) => row.line)).toEqual([1, 2, 4, 8]);
    expect(timeline.dropped.map((row) => row.messageId)).toEqual([4, 5, 8]);
    // A label its sender cannot have stays out too, however the item was made: a tenant's line is nobody's promise.
    const wrongSide = buildTimeline([item(0, "promised action"), item(6, "reported a problem"), item(6, "promised action")], parsed, housing);
    expect(wrongSide.entries).toEqual([]);
    expect(wrongSide.dropped.map((row) => [row.messageId, row.label])).toEqual([
      [0, "promised action"],
      [6, "reported a problem"],
    ]);
    expect(timeline.aside.map((row) => row.messageId)).toEqual([3]);
    expect(timeline.unsorted.map((row) => row.messageId)).toEqual([7]);
  });

  it("counts waits from the labels and the timestamps", () => {
    const items = [0, 1, 2, 4, 5, 7].map((id) => item(id, "reported a problem")).concat(item(6, "promised action"));
    const timeline = buildTimeline(items, parsed, housing);
    const replies = replyMoments(parsed, timeline, "Lena");
    expect(replies).toHaveLength(2);
    const stats = computeStats(timeline.entries, replies, parseDay("2026-04-05"));
    expect(stats.counts.report).toBe(4);
    expect(stats.counts.promise).toBe(1);
    // 1 Mar: answered the next morning by a note about a parcel. 10 Mar: 15 days, one chaser. 26 Mar: still open.
    expect(stats.waits.map((wait) => [formatDay(wait.from.at), wait.days, wait.open, wait.chasers])).toEqual([
      ["1 Mar 2026", 1, false, 0],
      ["10 Mar 2026", 15, false, 1],
      ["26 Mar 2026", 10, true, 0],
    ]);
    expect(stats.longest?.days).toBe(15);
    expect(stats.medianReplyMinutes).toBe(Math.round((25 * 60 + (15 * 1440 + 90)) / 2));
    // 10 Mar (15 days), 26 Mar (10 days so far); 20 Mar waited 5 days.
    expect(stats.slow).toBe(2);
    expect(stats.daysSinceFirst).toBe(35);
    expect(formatSpan(25 * 60)).toBe("1 day 1 h");
    expect(formatSpan(45)).toBe("45 min");
    expect(formatSpan(3 * 1440)).toBe("3 days");
  });

  it("gives the entries behind each number of the header", () => {
    const items = [0, 1, 2, 4, 5, 7].map((id) => item(id, "reported a problem")).concat(item(6, "promised action"));
    const timeline = buildTimeline(items, parsed, housing);
    const stats = computeStats(timeline.entries, replyMoments(parsed, timeline, "Lena"), parseDay("2026-04-05"));
    const days = (id: string) => countedEntries(id, timeline.entries, stats).map((entry) => formatDay(entry.at));
    // A plain count is every entry with that kind of label: as many as the number says.
    expect(days("role:report")).toEqual(["1 Mar 2026", "10 Mar 2026", "20 Mar 2026", "26 Mar 2026"]);
    expect(days("role:report")).toHaveLength(stats.counts.report);
    expect(days("role:promise")).toEqual(["25 Mar 2026"]);
    expect(days("role:refusal")).toEqual([]);
    expect(days("label:promised action")).toEqual(["25 Mar 2026"]);
    // The longest silence: the report that opened it and the one sent while it lasted.
    expect(days("longest")).toEqual(["10 Mar 2026", "20 Mar 2026"]);
    expect(stats.longest!.reports).toHaveLength(stats.longest!.chasers + 1);
    // The median is over the answered waits; "no reply within 7 days" has its own reports.
    expect(days("answered")).toEqual(["1 Mar 2026", "10 Mar 2026"]);
    expect(days("slow")).toEqual(["10 Mar 2026", "26 Mar 2026"]);
    expect(days("slow")).toHaveLength(stats.slow);
    expect(stats.slowReports.map((entry) => entry.key)).toEqual(countedEntries("slow", timeline.entries, stats).map((entry) => entry.key));
    expect(days("first")).toEqual(["1 Mar 2026"]);
    expect(days("something else")).toEqual([]);
    // With nothing counted, nothing is behind any number.
    const empty = computeStats([], [], TODAY);
    for (const id of ["role:report", "longest", "answered", "slow", "first"]) expect(countedEntries(id, [], empty)).toEqual([]);
    expect(empty.slowReports).toEqual([]);
  });

  it("takes a reply in the same minute by its place in the file", () => {
    const quick = parseExport(
      [
        "01/03/2026, 08:00 - Brenner: A parcel came for you.",
        "01/03/2026, 08:00 - Lena: The ceiling is leaking.",
        "01/03/2026, 08:00 - Brenner: I will come.",
        "05/03/2026, 08:00 - Brenner: The bins go out on Monday.",
      ].join("\n"),
    );
    const report: Item = {
      messageId: 1,
      line: 2,
      lastLine: 2,
      side: "me",
      label: "reported a problem",
      labelBy: "model",
      labelReplies: ["reported a problem"],
      unsorted: false,
      wording: { kind: "neutral", text: "Tenant reported that the ceiling is leaking.", attempts: [], confirmed: [], trimmed: false },
    };
    const timeline = buildTimeline([report], quick, housing);
    const replies = replyMoments(quick, timeline, "Lena");
    expect(replies).toEqual([
      { minutes: quick.messages[0]!.minutes, order: 0 },
      { minutes: quick.messages[2]!.minutes, order: 2 },
      { minutes: quick.messages[3]!.minutes, order: 3 },
    ]);
    // The landlord's line above the report is no reply to it; the one below it, in the same minute, is.
    const stats = computeStats(timeline.entries, replies, parseDay("2026-03-10"));
    expect(stats.waits.map((wait) => [wait.days, wait.minutes, wait.open])).toEqual([[0, 0, false]]);
    expect(stats.slow).toBe(0);
    // Without that line the wait runs to the next thing he wrote, four days on.
    const later = computeStats(timeline.entries, replies.filter((reply) => reply.order !== 2), parseDay("2026-03-10"));
    expect(later.waits.map((wait) => [wait.days, wait.open])).toEqual([[4, false]]);
  });

  it("ends a wait on the same day in a diary that gives no times", () => {
    const notes = parseExport(
      ["Fri 18/09/2026: Asked Ms Calloway when the extra hours will be paid.", "Fri 18/09/2026: Ms Calloway said the extra hours will be on the October payslip."].join("\n"),
    );
    const entry = (messageId: number, label: string): Item => ({
      messageId,
      line: messageId + 1,
      lastLine: messageId + 1,
      side: "me",
      label,
      labelBy: "model",
      labelReplies: [label],
      unsorted: false,
      wording: { kind: "neutral", text: "Employee recorded it.", attempts: [], confirmed: [], trimmed: false },
    });
    const asked = buildTimeline([entry(0, "asked about pay"), entry(1, "promised to pay")], notes, work);
    const stats = computeStats(asked.entries, replyMoments(notes, asked, ""), parseDay("2026-12-19"));
    expect(stats.waits.map((wait) => [wait.days, wait.open])).toEqual([[0, false]]);
    // The other way round, the promise came before the question and answers nothing.
    const turned = buildTimeline([entry(0, "promised to pay"), entry(1, "asked about pay")], notes, work);
    expect(computeStats(turned.entries, replyMoments(notes, turned, ""), parseDay("2026-12-19")).waits.map((wait) => wait.open)).toEqual([true]);
  });

  it("says what counts as a reply and what counts once, in the words the page and the sheet use", () => {
    expect(countingRules(housing, "chat")).toBe(
      "A reply is the landlord's next message of any kind, so a note about a parcel ends a silence too: the kindest count for the landlord. Messages of the same day with the same label count once.",
    );
    expect(countingRules(work, "diary")).toBe(
      "A reply is the next entry with one of the labels “promised to pay”, “refused or blamed”, “overtime paid”, “pressure”. Entries of the same day with the same label count once.",
    );
    // And that is what is counted: a parcel note ends the first wait, and three reports of 1 March are one.
    const items = [0, 1, 2].map((id) => item(id, "reported a problem"));
    const timeline = buildTimeline(items, parsed, housing);
    const stats = computeStats(timeline.entries, replyMoments(parsed, timeline, "Lena"), parseDay("2026-04-05"));
    expect(stats.counts.report).toBe(1);
    expect(stats.waits.map((wait) => [wait.days, wait.open])).toEqual([[1, false]]);
    expect(parsed.messages[3]!.text).toBe("A parcel came for you.");
  });

  it("says what a sheet leaves out, and whether the run was finished", async () => {
    const whole = await build(leak);
    expect(coverageNote(whole.plan, whole.timeline, false)).toBe(
      "Of the 334 messages in the source, 53 are on this sheet. Not on it: 201 skipped by a word filter before any label, 79 labelled irrelevant, 1 left without a label.",
    );
    // A first batch only: the sheet says it is incomplete, and how much was not read.
    const part = await build(leak, brain, 50);
    const note = coverageNote(part.plan, part.timeline, false);
    expect(note).toContain("83 not read.");
    expect(note).toContain("The run was not finished: this sheet is incomplete, and its numbers count only what was read.");
    // The parts add up to the file, whole or not, chat or diary.
    for (const [run, isDiary] of [[whole, false], [part, false], [await build(diary), true]] as const) {
      const text = coverageNote(run.plan, run.timeline, isDiary);
      const [total, cited, ...rest] = (text.match(/\d+/g) ?? []).map(Number);
      expect(total).toBe(run.parsed.messages.length);
      expect(cited).toBe(run.timeline.exhibits.length);
      expect(cited! + rest.reduce((sum, count) => sum + count, 0)).toBe(total);
    }
    expect(coverageNote((await build(diary)).plan, (await build(diary)).timeline, true)).toMatch(/^Of the 32 dated entries in the source, \d+ are on this sheet\. Not on it: 7 skipped by a word filter before any label/);
    // Nothing run yet: nothing is on the sheet, and everything that would go to the model is unread.
    const parsedLeak = parseExport(leak.text);
    const idle = coverageNote(planRun(parsedLeak, housing, leak.me), buildTimeline([], parsedLeak, housing), false);
    expect(idle).toContain("0 are on this sheet.");
    expect(idle).toContain("133 not read.");
  });

  it("counts nothing where there is nothing", () => {
    const stats = computeStats([], [], TODAY);
    expect(stats).toMatchObject({ longest: null, medianReplyMinutes: null, slow: 0, firstReport: null, daysSinceFirst: null });
    const roles: Role[] = ["report", "promise", "refusal", "resolved", "money", "pressure", "incident", "irrelevant"];
    for (const role of roles) expect(stats.counts[role]).toBe(0);
  });

  it("seals the chronology: a line the model was never shown is reported", () => {
    const items = [item(0, "reported a problem"), item(1, "reported a problem"), item(6, "promised action")];
    const timeline = buildTimeline(items, parsed, housing);
    expect(sealCitations(timeline.entries, items, "chat.txt")).toEqual({ checked: 3, supported: 3, unsupported: [] });
    // The same entries, but the record of what was shown lacks the promise.
    expect(sealCitations(timeline.entries, items.slice(0, 2), "chat.txt")).toEqual({ checked: 3, supported: 2, unsupported: [8] });
    // An entry tampered with after the fact, to cite a line next door.
    const forged: Entry[] = timeline.entries.map((entry) => ({ ...entry, items: entry.items.map((row) => ({ ...row, line: row.line + 4, lastLine: row.lastLine + 4 })) }));
    expect(sealCitations(forged, items, "chat.txt").unsupported.length).toBeGreaterThan(0);
  });

  it("takes the person's own label, and quotes the original for it", () => {
    const stuck = item(2, "irrelevant", { unsorted: true, wording: null, labelReplies: ["both", "both"] });
    const set = relabel(stuck, "reported a problem", housing, parsed);
    expect(set).toMatchObject({ label: "reported a problem", labelBy: "you", unsorted: false });
    expect(set.wording).toMatchObject({ kind: "quote", text: "Tenant wrote: “Still leaking tonight.”", attempts: [] });
    expect(relabel(stuck, "not a label", housing, parsed)).toBe(stuck);
    // The person is held to the sender's list too: a tenant's message cannot be made a landlord's promise.
    expect(relabel(stuck, "promised action", housing, parsed)).toBe(stuck);
    expect(relabel(item(6, "irrelevant", { wording: null }), "reported a problem", housing, parsed).label).toBe("irrelevant");
    expect(relabel(item(6, "irrelevant", { wording: null }), "refused or blamed", housing, parsed).label).toBe("refused or blamed");
    expect(buildTimeline([set], parsed, housing).entries).toHaveLength(1);
    // The guard summary still says the model gave no label; it does not credit it with a second try that worked.
    const gaveUp = { ...stuck, gaveUp: true };
    expect(summariseGuards([gaveUp])).toMatchObject({ labelled: 1, labelRetries: 0, gaveUp: 1, unsorted: 1, byYou: 0 });
    const sorted = summariseGuards([relabel(gaveUp, "reported a problem", housing, parsed)]);
    expect(sorted).toMatchObject({ labelled: 1, labelRetries: 0, gaveUp: 1, unsorted: 0, byYou: 1 });
    expect(sorted.events).toEqual([
      { messageId: 2, line: 4, kind: "unsorted", text: "The model named no label from the list, twice. You set “reported a problem”." },
    ]);
    expect(quoteWording(work, "me", "Stayed late.", "diary")).toBe("Employee recorded: “Stayed late.”");
  });

  it("writes CSV that a spreadsheet cannot run", () => {
    expect(csvCell('He said "no", twice')).toBe('"He said ""no"", twice"');
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("-5 degrees\nin the flat")).toBe("\"'-5 degrees\nin the flat\"");
    const csv = toCsv(buildTimeline([item(1, "reported a problem")], parsed, housing), housing);
    const rows = csv.trimEnd().split("\r\n");
    // The file leaves the page and its notes behind: it promises no neutrality and no more than word checks.
    expect(rows[0]).toBe("Quote,Date,Time,Who,Label,One-sentence wording,Wording by,Original message,Source lines");
    // Not told who wrote the sentences, it credits no model.
    expect(rows.slice(1).join("\r\n")).toBe(
      '1,1 Mar 2026,08:05,Tenant,reported a problem,Sentence 1.,"paraphrase by software, word checks by code","It is dripping on the bed.\nand on the floor.",2-3',
    );
    expect(csv).not.toMatch(/neutral|checked by code/i);
    const byModel = toCsv(buildTimeline([item(1, "reported a problem")], parsed, housing), housing, [{ scripted: false, label: "Gemma 3 1B" }]);
    expect(byModel).toContain('"paraphrase by model, word checks by code"');
    // A run by the stand-in alone credits no model in the file that leaves the page.
    const byRules = toCsv(buildTimeline([item(1, "reported a problem")], parsed, housing), housing, [{ scripted: true, label: "Scripted demo" }]);
    expect(byRules).toContain('"paraphrase by stand-in rules (no model), word checks by code"');
    expect(byRules).not.toContain("by model");
    const byBoth = toCsv(buildTimeline([item(1, "reported a problem")], parsed, housing), housing, [
      { scripted: true, label: "Scripted demo" },
      { scripted: false, label: "Gemma 3 1B" },
    ]);
    expect(byBoth).toContain('"paraphrase by model or stand-in rules, word checks by code"');
    // The person's own label quotes the original, and the file says so.
    const quoted = relabel(item(2, "irrelevant", { wording: null }), "reported a problem", housing, parsed);
    expect(toCsv(buildTimeline([quoted], parsed, housing), housing)).toContain(",original quoted by code,");
  });

  it("does its day arithmetic without a clock", () => {
    const at = (y: number, mo: number, d: number, h = 0, mi = 0): Stamp => ({ y, mo, d, h, mi });
    expect(minuteNumber(at(2026, 4, 13, 20, 5)) - minuteNumber(at(2026, 3, 3, 18, 10))).toBe(41 * 1440 + 115);
    expect(() => parseDay("2026-02-30")).toThrow();
    expect(() => parseDay("tomorrow")).toThrow();
  });
});

describe("paper-trail: the scripted stand-in reads the words it is given", () => {
  const label = (text: string, side: "me" | "them", dispute: "housing" | "work" = "housing") => guessLabel({ text, side, dispute }).label;

  it("labels text it has never seen from its words", () => {
    expect(label("The boiler is not working and the kitchen wall is damp.", "me")).toBe("reported a problem");
    expect(label("I'll send a plumber on Monday.", "them")).toBe("promised action");
    expect(label("That is not my problem, you should air the room.", "them")).toBe("refused or blamed");
    expect(label("The plumber came and it is fixed.", "me")).toBe("repair done");
    expect(label("It is still not fixed.", "me")).toBe("reported a problem");
    expect(label("Deposit transfer of £900 done.", "me")).toBe("payment");
    expect(label("I will report this to the council.", "me")).toBe("pressure");
    expect(label("Keep this up and I will not renew.", "them")).toBe("pressure");
    expect(label("Do you want some plums?", "them")).toBe("irrelevant");
    expect(label("Stayed until 21:00 again.", "me", "work")).toBe("worked extra hours");
    expect(label("Asked HR about the missing pay.", "me", "work")).toBe("asked about pay");
    expect(label("She said it will be paid next month.", "me", "work")).toBe("promised to pay");
  });

  it("also answers for a chat about work and a diary about a home", () => {
    const workChat = (text: string, side: "me" | "them") => guessLabel({ text, side, dispute: "work", format: "chat" }).label;
    expect(workChat("When will the overtime from September be paid?", "me")).toBe("asked about pay");
    expect(workChat("I stayed until 19:00 again yesterday.", "me")).toBe("worked extra hours");
    expect(workChat("It will be on the October payslip.", "them")).toBe("promised to pay");
    expect(workChat("The overtime was never approved, so we will not pay it.", "them")).toBe("refused or blamed");
    expect(workChat("If you keep asking you will get a written warning.", "them")).toBe("pressure");
    expect(workChat("See you at the Christmas dinner.", "them")).toBe("irrelevant");
    const homeDiary = (text: string) => guessLabel({ text, side: "me", dispute: "housing", format: "diary" }).label;
    expect(homeDiary("The landlord said he will send a roofer next week.")).toBe("promised action");
    expect(homeDiary("He told me the mould is condensation.")).toBe("refused or blamed");
    expect(homeDiary("Water came through the bedroom ceiling again.")).toBe("reported a problem");
    // Every label it gives is one the list offers for that sender.
    for (const [side, text] of [["me", "When will the overtime be paid?"], ["them", "It will be on the October payslip."]] as const) {
      expect(allowedLabels(work, side, "chat").map((entry) => entry.name)).toContain(workChat(text, side));
    }
  });

  it("runs a pasted chat about work and a pasted diary about a home to the end", async () => {
    const workChat = [
      "[04/03/2026, 08:15:02] Tomas: When will the overtime from September be paid?",
      "[04/03/2026, 09:40:11] Ms Calloway: It will be on the October payslip.",
      "[12/03/2026, 18:02:45] Tomas: I stayed until 19:00 again yesterday.",
    ].join("\n");
    const first = await build({ ...diary, text: workChat, me: "Tomas" });
    expect(first.parsed.format).toBe("chat");
    expect(first.timeline.entries.map((entry) => [entry.label.name, entry.side, entry.items[0]!.wording?.text])).toEqual([
      ["asked about pay", "me", "Employee asked about the overtime."],
      ["promised to pay", "them", "Employer stated that it will be on the October payslip."],
      ["worked extra hours", "me", "Employee recorded that they stayed until 19:00 again yesterday."],
    ]);
    expect(first.stats.waits.map((wait) => [wait.minutes, wait.open])).toEqual([[85, false]]);

    const homeDiary = ["03/11/2025: Water came through the bedroom ceiling again.", "05/11/2025: The landlord said he will send a roofer next week."].join("\n");
    const second = await build({ ...leak, text: homeDiary, me: "" });
    expect(second.parsed.format).toBe("diary");
    expect(second.timeline.entries.map((entry) => [entry.label.name, entry.items[0]!.wording?.text])).toEqual([
      ["reported a problem", "Tenant recorded that water came through the bedroom ceiling again."],
      ["promised action", "Tenant recorded that the landlord said he will send a roofer next week."],
    ]);
    // The slip of a first try is caught here too: "next week" came back as "within 7 days".
    expect(second.timeline.exhibits[1]!.wording?.attempts[0]?.problem).toBe("The number 7 is not in the message.");
    expect(second.stats.waits.map((wait) => [wait.days, wait.open])).toEqual([[2, false]]);
  });

  it("writes about a message that only asks, and lets code quote one it cannot place", async () => {
    const asks: NeutralInput = { text: "When will you fix the boiler?", side: "me", dispute: "housing", format: "chat", label: "reported a problem", retry: false };
    expect(writeNeutral(asks)).toBe("Tenant asked about the boiler.");
    expect(checkNeutral(writeNeutral(asks), asks.text, ROLES, { role: "Tenant" }).ok).toBe(true);
    expect(writeNeutral({ ...asks, text: "Any news? Please answer." })).toBe("Tenant asked a question.");
    const text = ["01/03/2026, 08:00 - Lena: The ceiling is leaking.", "08/03/2026, 08:00 - Lena: Any news? Please answer."].join("\n");
    const { timeline } = await build({ ...leak, text, me: "Lena" });
    expect(timeline.exhibits.map((item) => item.wording?.text)).toEqual([
      "Tenant reported that the ceiling is leaking.",
      "Tenant wrote: “Any news? Please answer.”",
    ]);
  });

  it("has its fixed slips", () => {
    expect(guessLabel({ text: "Any news on the leak?", side: "me", dispute: "housing" }).slip).toBe("follow-up question");
    expect(guessLabel({ text: "You said you would fix the leak.", side: "me", dispute: "housing" }).slip).toBe("promised action");
    expect(guessLabel({ text: "Rent paid. The leak is back.", side: "me", dispute: "housing" }).stuck).toBeTruthy();
    const input = (text: string, change: Partial<NeutralInput> = {}): NeutralInput => ({
      text,
      side: "them",
      dispute: "housing",
      format: "chat",
      label: "promised action",
      retry: false,
      ...change,
    });
    expect(writeNeutral(input("I will send my roofer next week."))).toBe("Landlord stated that they will send their roofer within 7 days.");
    expect(writeNeutral(input("I will send my roofer next week.", { retry: true }))).toBe("Landlord stated that they will send their roofer next week.");
    expect(writeNeutral(input("We are cold. The heating is broken.", { side: "me", label: "reported a problem" }))).toContain("heating is broken");
    expect(writeNeutral(input("This is useless. The heating is broken again.", { side: "me", label: "reported a problem", retry: true }))).toBe(
      "Tenant reported that it is useless that the heating is broken again.",
    );
    expect(clausesOf("Mr. Brenner? At 9.30 it leaked. Please answer!").map((clause) => [clause.text, clause.question])).toEqual([
      ["Mr. Brenner", true],
      ["At 9.30 it leaked", false],
      ["Please answer", false],
    ]);
  });

  it("answers for the visitor's own text: the three lines of the hint", async () => {
    const sample = { ...leak, text: OWN_PLACEHOLDER, me: "Sam" };
    const { parsed, timeline, items } = await build(sample);
    expect(parsed.format).toBe("chat");
    expect(parsed.senders.map((sender) => sender.name)).toEqual(["Sam", "Mrs Ortiz"]);
    expect(timeline.entries.map((entry) => [entry.label.name, entry.items[0]!.wording?.kind, entry.items[0]!.wording?.text])).toEqual([
      ["reported a problem", "neutral", "Tenant reported that the heating has been off since Monday."],
      ["promised action", "neutral", "Landlord stated that they will send the engineer on Thursday."],
      ["reported a problem", "neutral", "Tenant reported that nobody came on Thursday and it is 14 degrees in the flat."],
    ]);
    const stats = computeStats(timeline.entries, replyMoments(parsed, timeline, "Sam"), parseDay("2026-03-20"));
    expect(stats.waits.map((wait) => [wait.days, wait.minutes, wait.open])).toEqual([
      [0, 85, false],
      [8, 8 * 1440 - (18 * 60 + 2), true],
    ]);
    expect(items).toHaveLength(3);
  });
});

describe("paper-trail: a full run on the bundled chat", () => {
  it("builds the chronology, and the header's numbers, to the end", async () => {
    const { parsed, plan, timeline, stats, items, stopped, engine } = await build(leak);
    expect(stopped).toBe(false);
    expect(plan.send.length).toBe(133);
    expect(plan.skipped.length).toBe(201);
    expect(items).toHaveLength(133);
    expect(timeline.entries).toHaveLength(52);
    expect(timeline.exhibits).toHaveLength(53);
    expect(timeline.dropped).toEqual([]);
    expect(timeline.aside).toHaveLength(79);

    expect(stats.counts).toMatchObject({ report: 23, promise: 12, refusal: 5, resolved: 1, money: 7, pressure: 4 });
    expect(stats.longest).toMatchObject({ days: 41, open: false, chasers: 2 });
    expect(formatDay(stats.longest!.from.at)).toBe("3 Mar 2026");
    expect(stats.longest!.repliedAt).toBe(minuteNumber({ y: 2026, mo: 4, d: 13, h: 20, mi: 5 }));
    expect(stats.waits.at(-1)).toMatchObject({ open: true, days: 19, chasers: 1 });
    expect(stats.slow).toBe(9);
    expect(stats.daysSinceFirst).toBe(402);
    expect(formatDay(stats.firstReport!.at)).toBe("12 Nov 2025");
    expect(formatSpan(stats.medianReplyMinutes!)).toBe("1 day 1 h");

    // Two messages of one evening and morning are one report.
    const merged = timeline.entries.find((entry) => entry.items.length > 1)!;
    expect(formatDay(merged.at)).toBe("24 Feb 2026");
    expect(merged.items.map((item) => item.wording?.text)).toEqual([
      "Tenant reported that it rained last night and the ceiling is dripping in the same place.",
      "Tenant reported that the bucket is back under it and this is the fourth month.",
    ]);

    // A message over two lines is cited with both.
    const twoLines = timeline.exhibits.find((item) => item.message.text.includes("EH-2026-0417"))!;
    expect(twoLines.lastLine).toBe(twoLines.line + 1);
    expect(parsed.lines[twoLines.lastLine - 1]).toBe("Their reference is EH-2026-0417.");

    // Every entry is provable, and every sentence the model wrote passes the check again.
    for (const item of timeline.exhibits) {
      expect(citationHolds(parsed, item)).toBe(true);
      if (item.wording?.kind === "neutral") expect(checkNeutral(item.wording.text, item.message.text, ROLES).ok, item.wording.text).toBe(true);
    }
    expect(sealCitations(timeline.entries, items, leak.fileName)).toEqual({ checked: 53, supported: 53, unsupported: [] });
    // No label on the wrong side: code never offered it.
    for (const entry of timeline.entries) {
      if (entry.label.by !== "either") expect(entry.side).toBe(entry.label.by);
    }
    expect(engine.getStats().calls).toBe(194);
  });

  it("catches each of the stand-in's slips, and shows what it did", async () => {
    const { parsed, timeline, items, calls } = await build(leak);
    const guards = summariseGuards(items);
    expect(guards).toMatchObject({ labelled: 133, labelRetries: 3, gaveUp: 1, unsorted: 1, sentences: 53, sentenceRetries: 3, quoted: 1, byYou: 0 });
    const textAt = (messageId: number) => parsed.messages[messageId]!.text;
    expect(guards.events.map((event) => [event.kind, textAt(event.messageId).slice(0, 34)])).toEqual([
      ["sentence-retry", "It is probably a slipped tile. I w"],
      ["label-retry", "Happy new year. Any news on the ro"],
      ["label-retry", "It has been three weeks since you "],
      ["quoted", "This is disgusting. There is black"],
      ["sentence-retry", "Rent goes up to £1,250 from 1 June"],
      ["unsorted", "Rent sent, £1,250. The ceiling is "],
      ["label-retry", "It has been a month since the coun"],
      ["sentence-retry", "The bedroom is not usable. We have"],
    ]);

    const byText = (start: string) => timeline.exhibits.find((item) => item.message.text.startsWith(start))!;
    // An invented number: refused, asked again, the second passed.
    expect(byText("It is probably a slipped tile").wording).toMatchObject({
      kind: "neutral",
      text: "Landlord stated that they will ask their roofer to check it next week.",
      attempts: [
        { text: "Landlord stated that they will ask their roofer to check it within 7 days.", problem: "The number 7 is not in the message." },
        { text: "Landlord stated that they will ask their roofer to check it next week." },
      ],
    });
    // A guessed year.
    expect(byText("Rent goes up").wording).toMatchObject({
      kind: "neutral",
      text: "Landlord stated that rent goes up to £1,250 from 1 June.",
      confirmed: ["1,250", "1", "June"],
    });
    expect(byText("Rent goes up").wording?.attempts[0]?.problem).toBe("The number 2025 is not in the message.");
    // A strong word, twice: the original is quoted.
    expect(byText("This is disgusting").wording).toMatchObject({
      kind: "quote",
      text: "Tenant wrote: “This is disgusting. There is black mould all over the bedroom ceiling and my daughter is coughing at night.”",
      why: 'It carries a judging word: "disgusting".',
    });
    expect(byText("This is disgusting").wording?.attempts).toHaveLength(2);
    // A label of the other side, and a label that is on no list.
    expect(byText("It has been three weeks since you said").labelReplies).toEqual(["promised action", "reported a problem"]);
    expect(byText("Happy new year. Any news").labelReplies).toEqual(["follow-up question", "reported a problem"]);
    // No label twice: not in the timeline, not counted, left to the person.
    expect(timeline.unsorted).toHaveLength(1);
    const stuck = timeline.unsorted[0]!;
    expect(textAt(stuck.messageId)).toBe("Rent sent, £1,250. The ceiling is still leaking, by the way.");
    expect(timeline.exhibits.some((item) => item.messageId === stuck.messageId)).toBe(false);

    // The call log says the same.
    expect(calls.filter((call) => call.flagged)).toHaveLength(3 + 2 + 3 + 2);
    expect(calls.some((call) => call.check === "no label from the list, twice: left for you to sort")).toBe(true);
    expect(calls.some((call) => call.check.startsWith("refused. The number 7 is not in the message. Asked again."))).toBe(true);
    expect(calls.some((call) => call.check.endsWith("The original is quoted instead."))).toBe(true);

    // When the person sorts it, the count follows.
    const sorted = items.map((item) => (item.messageId === stuck.messageId ? relabel(item, "reported a problem", housing, parsed) : item));
    const after = buildTimeline(sorted, parsed, housing);
    expect(after.unsorted).toEqual([]);
    expect(computeStats(after.entries, replyMoments(parsed, after, leak.me), TODAY).counts.report).toBe(24);
    expect(summariseGuards(sorted)).toMatchObject({ byYou: 1, labelRetries: 3, gaveUp: 1, unsorted: 0 });
  });

  it("stops where it is told to, and a first batch covers the first messages only", async () => {
    const first = await build(leak, brain, 50);
    expect(first.items).toHaveLength(50);
    expect(first.stopped).toBe(false);
    expect(first.items.map((item) => item.messageId)).toEqual(first.plan.send.slice(0, 50).map((row) => row.message.id));

    const parsed = parseExport(leak.text);
    const plan = planRun(parsed, housing, leak.me);
    const engine = createScriptedEngine({ brain: () => brain });
    const control = new AbortController();
    const seen: number[] = [];
    const result = await runTrail(engine, { dispute: housing, parsed, me: leak.me }, plan.send, {
      signal: control.signal,
      onItem: (item, done) => {
        seen.push(item.messageId);
        if (done === 7) control.abort();
      },
    });
    expect(result.stopped).toBe(true);
    expect(result.items).toHaveLength(7);
    expect(seen).toHaveLength(7);

    const before = new AbortController();
    before.abort();
    expect(await runTrail(engine, { dispute: housing, parsed, me: leak.me }, plan.send, { signal: before.signal })).toEqual({ items: [], stopped: true });
  });
});

describe("paper-trail: a full run on the diary", () => {
  it("counts the evenings, the questions and the waits", async () => {
    const { parsed, plan, timeline, stats, items } = await build(diary);
    expect(parsed.format).toBe("diary");
    expect(parsed.ignoredLines).toBe(3);
    expect(plan.send).toHaveLength(25);
    expect(plan.skipped.map((row) => row.skip)).toEqual(Array.from({ length: 7 }, () => "small-talk"));
    expect(timeline.entries).toHaveLength(24);
    expect(stats.counts).toMatchObject({ incident: 15, report: 5, promise: 2, refusal: 1, resolved: 0, pressure: 1 });
    expect(stats.waits.map((wait) => [formatDay(wait.from.at), wait.days, wait.open])).toEqual([
      ["18 Sep 2026", 3, false],
      ["9 Oct 2026", 24, false],
      ["30 Nov 2026", 3, false],
      ["9 Dec 2026", 10, true],
    ]);
    expect(stats.longest?.days).toBe(24);
    expect(stats.slow).toBe(2);

    const guards = summariseGuards(items);
    expect(guards).toMatchObject({ labelRetries: 0, unsorted: 0, sentenceRetries: 1, quoted: 1 });
    const late = timeline.exhibits.find((item) => item.message.text.includes("20:30"))!;
    expect(late.wording).toMatchObject({ kind: "neutral", text: "Employee recorded that they stayed until 20:30 for the Christmas stock delivery." });
    expect(late.wording?.attempts[0]).toEqual({
      text: "Employee recorded that they stayed until 20:30 for the Christmas stock delivery, about 3 hours after a 17:00 finish.",
      problem: "The number 3 is not in the message.",
    });
    const strong = timeline.exhibits.find((item) => item.message.text.startsWith("Ridiculous"))!;
    expect(strong.wording).toMatchObject({ kind: "quote", text: "Employee recorded: “Ridiculous. Stayed until 19:30 because the rota was wrong again.”" });
    // An entry over two lines keeps both.
    const emailed = timeline.exhibits.find((item) => item.message.text.includes("Emailed Ms Calloway"))!;
    expect([emailed.line, emailed.lastLine]).toEqual([29, 30]);
    for (const item of timeline.exhibits) {
      if (item.wording?.kind === "neutral") expect(checkNeutral(item.wording.text, item.message.text, ["Employee", "Employer"]).ok).toBe(true);
    }
  });
});

describe("paper-trail: a model that breaks the rules", () => {
  it("puts nothing in the timeline when the model names no label", async () => {
    const { timeline, items, stats } = await build(leak, { task: () => "I think this one is quite interesting." }, 20);
    expect(items.every((item) => item.unsorted && item.wording === null)).toBe(true);
    expect(timeline.entries).toEqual([]);
    expect(timeline.unsorted).toHaveLength(20);
    expect(stats.counts.report).toBe(0);
  });

  it("does not let a tenant's message be a landlord's promise, whatever the model says", async () => {
    const liar: ScriptedBrain = {
      task: (request) => (request.task === "label" ? "promised action" : "Landlord stated that a repair was promised."),
    };
    const { timeline, items, parsed } = await build(leak, liar, 30);
    for (const item of items) {
      const mine = parsed.messages[item.messageId]!.sender === leak.me;
      if (mine) expect(item.unsorted).toBe(true);
      else expect(item.label).toBe("promised action");
    }
    expect(timeline.entries.every((entry) => entry.side === "them")).toBe(true);
  });

  it("quotes the original every time the model invents a figure", async () => {
    const inventor: ScriptedBrain = {
      task: (request) => {
        if (request.task === "label") return brain.task!(request);
        const input = request.input as NeutralInput;
        return `${input.side === "me" ? "Tenant" : "Landlord"} stated that the repair would cost £4,999 and be finished on 31 February 2031.`;
      },
    };
    const { timeline, items } = await build(leak, inventor);
    expect(timeline.exhibits).toHaveLength(53);
    for (const item of timeline.exhibits) {
      expect(item.wording?.kind).toBe("quote");
      expect(item.wording?.text).toContain("“");
      expect(item.wording?.text).not.toContain("4,999");
      expect(item.wording?.attempts).toHaveLength(2);
    }
    expect(summariseGuards(items)).toMatchObject({ sentences: 53, quoted: 53, sentenceRetries: 0 });
  });

  it("keeps the first sentence of a chatty reply, and refuses a reply in the first person", async () => {
    const chatty: ScriptedBrain = {
      task: (request) => {
        if (request.task === "label") return `Label: ${(request.input as LabelInput).allowed[0]}.`;
        const input = request.input as NeutralInput;
        return input.side === "me"
          ? "Sentence: Tenant reported that the ceiling is leaking again. It has been going on for 14 months and I am fed up."
          : "I said I would look at it.";
      },
    };
    const text = ["01/03/2026, 08:00 - Lena: The ceiling is leaking again.", "01/03/2026, 09:00 - Brenner: I will look at it."].join("\n");
    const { timeline } = await build({ ...leak, text, me: "Lena" }, chatty);
    expect(timeline.exhibits.map((item) => item.wording)).toMatchObject([
      { kind: "neutral", text: "Tenant reported that the ceiling is leaking again.", trimmed: true },
      { kind: "quote", text: "Landlord wrote: “I will look at it.”", why: 'It is not in the third person: it says "I".' },
    ]);
  });

  it("quotes the original when the model copies the example, speaks for the wrong side, or only chats", async () => {
    const text = [
      "01/03/2026, 08:00 - Lena: The ceiling is leaking again.",
      "01/03/2026, 09:00 - Brenner: I will send my roofer.",
      "02/03/2026, 08:00 - Lena: Water is dripping on the bed now.",
    ].join("\n");
    const sample = { ...leak, text, me: "Lena" };
    const label = (request: Parameters<NonNullable<ScriptedBrain["task"]>>[0]) => (request.input as LabelInput).allowed[0]!;
    const run = async (sentence: (input: NeutralInput, prompt: string) => string) =>
      (await build(sample, { task: (request) => (request.task === "label" ? label(request) : sentence(request.input as NeutralInput, request.prompt)) })).timeline;

    // 1. The example sentence of the prompt, copied back word for word.
    const copied = await run((_input, prompt) => /^Sentence: (.+)$/m.exec(prompt)![1]!);
    expect(copied.exhibits).toHaveLength(3);
    for (const item of copied.exhibits) {
      expect(item.wording).toMatchObject({ kind: "quote", why: "It repeats the example, not this message." });
      expect(item.wording?.text).toContain(item.message.text);
    }

    // 2. Every sentence put in the other side's mouth.
    const swapped = await run((input) => `${input.side === "me" ? "Landlord" : "Tenant"} stated that the ceiling is leaking and a roofer will be sent.`);
    expect(swapped.exhibits.map((item) => [item.wording?.kind, item.wording?.kind === "quote" ? item.wording.why : ""])).toEqual([
      ["quote", 'It does not start with "Tenant".'],
      ["quote", 'It does not start with "Landlord".'],
      ["quote", 'It does not start with "Tenant".'],
    ]);

    // 3. Small talk in place of a sentence.
    const chat = await run(() => "Sure! Happy to help with that.");
    for (const item of chat.exhibits) expect(item.wording?.kind).toBe("quote");

    // 4. A fluent sentence about something else entirely.
    const elsewhere = await run((input) => `${input.side === "me" ? "Tenant" : "Landlord"} stated that the neighbour's dog barked through the evening.`);
    for (const item of elsewhere.exhibits) expect(item.wording).toMatchObject({ kind: "quote" });
    expect(elsewhere.exhibits[0]!.wording).toMatchObject({ why: "Only 0 of its 4 main words are in the message. Use the message's own words." });

    // And the retry is told what was wrong, in the prompt.
    const prompts: string[] = [];
    await run((_input, prompt) => {
      prompts.push(prompt);
      return "Sure! Happy to help with that.";
    });
    expect(prompts[1]).toContain('Your last sentence was not usable: It does not start with "Tenant". Write the one sentence again.');
  });
});

describe("paper-trail: the page", () => {
  it("opens with the bundled chat, what code read from it, and one way forward", () => {
    const page = textOf(renderToStaticMarkup(createElement(EngineProvider, null, createElement(Demo))));
    expect(page).toContain("WhatsApp chat with Mr. Brenner (landlord).txt");
    expect(page).toContain("336 lines");
    expect(page).toContain("334 messages from 3 Nov 2025 to 8 Dec 2026");
    expect(page).toContain("201 without a model call");
    expect(page).toContain("133 messages, one at a time");
    expect(page).toContain("Build the chronology");
    expect(page).toContain("Nothing here yet.");
    expect(page).toContain("No model calls yet.");
    // With the stand-in nothing is sent; the page does not borrow a stronger promise than the engine keeps.
    expect(page).toContain("no model, nothing sent");
    expect(page).not.toContain("nothing leaves this tab");
    expect(page).not.toContain("Run on the first 50");
    // How the dates were read, with the switch for it.
    const dates = parseExport(leak.text).orderEvidence.dayFirst;
    expect(page).toContain(`Dates read as day/month/year: ${dates} dates in the file are a real day only that way.`);
    expect(page).toContain("month/day/year");
    expect(page).toContain("Switching reads the file again.");
    // The skipped messages are there before any run, folded shut, each with its reason.
    expect(page).toContain("See the 201 messages code skipped, and the reason for each");
    expect(page).toContain("A word filter decides this, not the model. Each one is listed below with its reason.");
    expect(page).toContain("This is a word filter: fixed rules and word lists, not an understanding of the message.");
    // What else the model is shown for a label, and that a skipped message is never part of it.
    expect(page).toContain("For the label, the model is also shown up to two of the messages just before it as context, and no skipped one.");
    expect(page).not.toContain("the model is shown only the start");
    expect(page).not.toMatch(/Greeting or thanks only|Everyday small talk/);
    // No promise of legal standing.
    expect(page).toContain("She sees a housing adviser in three weeks and wants a dated summary to bring.");
    expect(page).not.toMatch(/tribunal-ready|court-ready|evidence pack|for tribunal|legal standing/i);
    expect(page).not.toContain("—");
  });

  it("says in the date switch which reading is in use", () => {
    const html = renderToStaticMarkup(createElement(EngineProvider, null, createElement(Demo)));
    const group = /<div class="kit-chips" role="group" aria-label="How to read the dates">(.*?)<\/div>/s.exec(html)![1]!;
    expect(textOf(group)).toContain("day/month/year month/day/year");
    expect(group.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(group).toMatch(/aria-pressed="true"[^>]*>day\/month\/year</);
    expect(group).toMatch(/aria-pressed="false"[^>]*>month\/day\/year</);
  });

  it("lists every skipped message with its reason", async () => {
    const parsed = parseExport(leak.text);
    const plan = planRun(parsed, housing, leak.me);
    const html = renderToStaticMarkup(createElement(SkippedList, { plan, dispute: housing }));
    expect(html.startsWith("<details")).toBe(true);
    expect(html).not.toContain("<details open");
    expect(html.match(/<li/g)).toHaveLength(plan.skipped.length);
    const list = textOf(html);
    for (const count of plan.skipCounts) expect(list).toContain(`${SKIP_WORDS[count.reason]}: ${count.count}`);
    for (const row of plan.skipped.slice(0, 40)) {
      expect(list).toContain(`L${row.message.line}`);
      expect(list).toContain(SKIP_WORDS[row.skip!]);
    }
    expect(list).toContain("leak, mould, repair, rent and others");
    expect(renderToStaticMarkup(createElement(SkippedList, { plan: { ...plan, skipped: [] }, dispute: housing }))).toBe("");

    // After a run, the model's own "irrelevant" pile is a second folded list, and points back at this one.
    const { timeline } = await build(leak);
    const aside = textOf(renderToStaticMarkup(createElement(Aside, { plan, timeline, parsed, dispute: housing, onRelabel: () => undefined })));
    expect(aside).toContain("Set aside by the model: 79 messages labelled irrelevant");
    expect(aside).toContain("The 201 messages code skipped before any model call are listed under “1. The messages”.");
  });

  it("makes each number of the header a button for the entries it counted, and says the numbers come from the labels", async () => {
    const { dispute, timeline, stats } = await build(leak);
    const render = (active: string | null) =>
      renderToStaticMarkup(createElement(StatsHeader, { dispute, stats, entries: timeline.entries, diary: false, active, onPick: () => undefined }));
    const html = render("slow");
    expect(html.match(/<button/g)).toHaveLength(dispute.counts.length + 4);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-pressed="true"[^>]*title="Show the 9 entries behind this number"/);
    expect(html).not.toContain("disabled");
    expect(render(null)).not.toContain('aria-pressed="true"');
    const header = textOf(html);
    expect(header).toContain("Reports 23 labelled “reported a problem”");
    expect(header).toContain("Repairs done 1 labelled “repair done”");
    expect(header).toContain("from the labels and the file's dates and times");
    expect(header).toContain("one wrong label changes these numbers: press a number to see the entries it counted.");
    // Each button's number is the number of entries it shows.
    for (const count of dispute.counts) {
      expect(countedEntries(`role:${count.role}`, timeline.entries, stats)).toHaveLength(stats.counts[count.role]);
      expect(countWords(`role:${count.role}`, dispute)).toBe(`the entries counted under “${count.label}”`);
    }
    expect(countedEntries("slow", timeline.entries, stats)).toHaveLength(9);
    // The 41 days from 3 March: that report, and the two sent on 12 and 26 March before the reply of 13 April.
    expect(countedEntries("longest", timeline.entries, stats).map((entry) => formatDay(entry.at))).toEqual(["3 Mar 2026", "12 Mar 2026", "26 Mar 2026"]);
    expect(countWords("slow", dispute)).toBe("each report with no reply within 7 days");
    expect(countWords("label:payment", dispute)).toBe("the entries labelled “payment”");

    // A number with nothing behind it cannot be pressed.
    const none = renderToStaticMarkup(
      createElement(StatsHeader, { dispute, stats: computeStats([], [], TODAY), entries: [], diary: false, active: null, onPick: () => undefined }),
    );
    expect(none.match(/disabled=""/g)).toHaveLength(dispute.counts.length + 4);
  });

  it("shows an entry with its lines in the file, and prints every exhibit", async () => {
    const { parsed, dispute, plan, timeline, stats } = await build(leak);
    const entry = timeline.entries.find((candidate) => candidate.items.some((item) => item.message.text.startsWith("It is probably a slipped tile")))!;
    const row = textOf(
      renderToStaticMarkup(
        createElement(EntryRow, {
          entry,
          parsed,
          dispute,
          fileName: leak.fileName,
          mode: "neutral",
          open: true,
          onToggle: () => undefined,
          onRelabel: () => undefined,
        }),
      ),
    );
    expect(row).toContain("14 Nov 2025");
    expect(row).toContain("Landlord stated that they will ask their roofer to check it next week.");
    expect(row).toContain("14/11/2025, 18:31 - Mr. Brenner: It is probably a slipped tile. I will ask my roofer to check it next week.");
    expect(row).toContain("lines found, text matches");
    expect(row).toContain("The number 7 is not in the message.");
    // What code checked in the sentence is said as the word checks they are.
    expect(row).toContain("has no “I”, “we” or “you” in it, none of the listed judging words and no word with a capital letter that the message lacks");
    expect(row).toContain("Code cannot check what it means: compare it with the lines above.");

    const writers = [{ scripted: true, label: "Scripted demo" }];
    const sheet = textOf(
      renderToStaticMarkup(createElement(PrintSheet, { dispute, parsed, plan, timeline, stats, fileName: leak.fileName, today: TODAY, me: leak.me, writers })),
    );
    expect(sheet).toContain("Reports: 23");
    expect(sheet).toContain("Longest silence after a report: 41 days (3 Mar 2026 to 13 Apr 2026)");
    expect(sheet).toContain("Quote 53");
    expect(sheet).toContain("Prepared on 19 Dec 2026");
    for (const item of timeline.exhibits) expect(sheet).toContain(item.message.text.split("\n")[0]!);

    // What the sheet is, and what it is not.
    expect(sheet).toContain("Timeline: housing repair");
    expect(sheet).toContain("A dated summary to bring to an adviser.");
    expect(sheet).toContain("It is not legal advice. Software put it together from the file named above, and no court or lawyer has checked it.");
    // The sheet cannot know whose file it is, or that nobody at all has looked at it.
    expect(sheet).not.toMatch(/writer's own file|or other person/);
    expect(sheet).toContain("Nothing on it shows that the source file is complete or unchanged.");
    expect(sheet).not.toMatch(/tribunal-ready|court-ready|evidence pack|for tribunal|organising evidence/i);
    expect(sheet).not.toContain("—");
    // Who wrote the sentences (here: no model), what code checked in them, and what the record is.
    expect(sheet).toContain("No language model was loaded for this run");
    expect(sheet).not.toContain("written by a small language model");
    expect(sheet).toContain(PARAPHRASE_NOTE);
    // How the dates were read, and where the numbers come from.
    expect(sheet).toContain(dateOrderNote(parsed));
    expect(sheet).toContain("Dates read as day/month/year:");
    expect(sheet).toContain("Counted by code from the labels and from the dates and times of the source.");
    expect(sheet).toContain(countingRules(dispute, "chat"));
    // What is not on the sheet, said on the sheet.
    expect(sheet).toContain(coverageNote(plan, timeline, false));
    expect(sheet).toContain("Not on it: 201 skipped by a word filter before any label, 79 labelled irrelevant, 1 left without a label.");
    expect(sheet).not.toContain("The run was not finished");
    // The column of paraphrases is not headed as the message itself, and "exhibit" is the sheet's own word.
    expect(sheet).toContain("One-sentence wording");
    expect(sheet).not.toContain("What the message says");
    expect(sheet).toContain("The numbered quotes give those messages in full, as written. The numbers are this sheet's own, in order of time.");
    // A bundled sample is marked as made up, and is not given a day of preparation it does not have.
    const sampleSheet = textOf(
      renderToStaticMarkup(
        createElement(PrintSheet, { dispute, parsed, plan, timeline, stats, fileName: leak.fileName, today: TODAY, me: leak.me, writers, sample: true }),
      ),
    );
    expect(sampleSheet).toContain("A made-up sample, counted to 19 Dec 2026.");
    expect(sampleSheet).not.toContain("Prepared on");

    // A sheet printed after a first batch says that it is incomplete.
    const part = await build(leak, brain, 50);
    const partSheet = textOf(
      renderToStaticMarkup(
        createElement(PrintSheet, {
          dispute,
          parsed: part.parsed,
          plan: part.plan,
          timeline: part.timeline,
          stats: part.stats,
          fileName: leak.fileName,
          today: TODAY,
          me: leak.me,
          writers,
        }),
      ),
    );
    expect(partSheet).toContain("83 not read. The run was not finished: this sheet is incomplete, and its numbers count only what was read.");

    // With a model, the sheet names it; with dates that were a guess, it says so.
    const guessed = parseExport("03/04/2026, 10:00 - Lena: The ceiling is leaking.\n05/06/2026, 10:00 - Brenner: I will come.");
    const other = textOf(
      renderToStaticMarkup(
        createElement(PrintSheet, {
          dispute,
          parsed: guessed,
          plan: planRun(guessed, dispute, "Lena"),
          me: "Lena",
          timeline: buildTimeline([], guessed, dispute),
          stats: computeStats([], [], TODAY),
          fileName: "chat.txt",
          today: TODAY,
          writers: [{ scripted: false, label: "Gemma 3 1B" }],
        }),
      ),
    );
    expect(other).toContain("The one-sentence wordings were written by a small language model (Gemma 3 1B).");
    expect(other).toContain("Dates read as day/month/year: a guess.");

    // A chat of three: the sheet says that everyone but the tenant is read as the landlord.
    const three = parseExport(
      ["01/03/2026, 08:00 - Sam: The heating is broken.", "01/03/2026, 08:05 - Alex: I will call the engineer.", "13/03/2026, 09:00 - Mrs Ortiz: I will send the engineer."].join("\n"),
    );
    const crowded = textOf(
      renderToStaticMarkup(
        createElement(PrintSheet, {
          dispute,
          parsed: three,
          plan: planRun(three, dispute, "Sam"),
          me: "Sam",
          timeline: buildTimeline([], three, dispute),
          stats: computeStats([], [], TODAY),
          fileName: "chat.txt",
          today: TODAY,
          writers,
        }),
      ),
    );
    expect(crowded).toContain(sidesNote(three, dispute, "Sam")!);
    expect(sheet).not.toContain("This chat has");
  });
});
