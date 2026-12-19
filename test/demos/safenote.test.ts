import { describe, expect, it } from "vitest";
import { estimateTokens } from "keyhole-harness";
import { createScriptedEngine, isAbort, type ScriptedBrain } from "../../demos/kit/engine.js";
import { parseJson } from "../../demos/kit/parse.js";
import { brain } from "../../demos/safenote/brain.js";
import { FIRST_SAMPLE, SAMPLES, SAMPLE_TODAY } from "../../demos/safenote/data.js";
import {
  MATCH_SYSTEM,
  MAX_CANDIDATES,
  NO_APPROVALS,
  SLOT_SYSTEM,
  addDays,
  anchorsHit,
  approvalKey,
  assembleNote,
  backRendering,
  candidatesFor,
  checkMatch,
  checkPhrasebook,
  checkSlots,
  copyGate,
  COPY_MARK,
  copyText,
  dayNotes,
  dayPhrase,
  dayProblem,
  describePhrase,
  findDetails,
  formatClock,
  formatDate,
  formatMoney,
  isApproved,
  isIsoDate,
  leftOut,
  lineNotes,
  matchPrompt,
  namedCue,
  noWords,
  parseTemplate,
  plain,
  polarityProblem,
  readMatch,
  renderPhrase,
  repeatsOf,
  repliesFor,
  resolveDay,
  rowNotes,
  saidDayForm,
  saidTimeLead,
  saysNo,
  serverNotice,
  setApproval,
  shareDetail,
  slotPlan,
  slotPrompt,
  slotsOf,
  splitNote,
  splitSentences,
  tally,
  tenseProblem,
  timePhrase,
  unlistedPlace,
  weekdayOf,
  wordsOf,
  type Approvals,
  type CopyState,
  type NoteLine,
  type Part,
  type Row,
  type SentRow,
  type SlotValues,
} from "../../demos/safenote/logic.js";
import {
  BOOK,
  DEMO_WARNING,
  DEMO_WARNING_SHORT,
  LANGS,
  PHRASES,
  PLACES,
  REPLIES,
  type AnyLang,
  type Lang,
  type Phrase,
} from "../../demos/safenote/phrasebook.js";
import { checkNote, checkPart, type CallNote } from "../../demos/safenote/run.js";

const TODAY = SAMPLE_TODAY; // Saturday 19 December 2026
const ALL_LANGS: AnyLang[] = ["en", "he", "ar", "ru"];

const phrase = (name: string): Phrase => {
  const found = PHRASES.find((candidate) => candidate.name === name);
  if (!found) throw new Error(`No phrase named "${name}".`);
  return found;
};
const part = (text: string, id = 1): Part => ({ id, text, sentence: 0, of: 1 });
const dayOf = (text: string) => {
  const day = findDetails(text).days[0];
  if (!day) throw new Error(`No day in "${text}".`);
  return day;
};
const sent = (row: Row): SentRow => {
  if (row.status !== "sent") throw new Error(`Row ${row.part.id} was held: ${row.reason}`);
  return row;
};
const scripted = (stand: ScriptedBrain = brain) => createScriptedEngine({ brain: () => stand });
const run = async (text: string, stand: ScriptedBrain = brain) => {
  const calls: CallNote[] = [];
  const rows = await checkNote(scripted(stand), splitNote(text), { onCall: (note) => calls.push(note) });
  return { rows, calls };
};

describe("safenote: the phrasebook", () => {
  it("is sound: unique names, the same slots in every language, known replies", () => {
    expect(checkPhrasebook()).toEqual([]);
    expect(PHRASES.length).toBeGreaterThanOrEqual(30);
    expect(LANGS.map((lang) => lang.id)).toEqual(["he", "ar", "ru"]);
  });

  it("reports a phrase that loses a slot in one language", () => {
    const broken: Phrase = {
      ...phrase("send money"),
      text: { ...phrase("send money").text, ru: "Пожалуйста, передайте деньги[ {day.by}]." },
    };
    expect(checkPhrasebook({ ...BOOK, phrases: [broken] }).join(" ")).toContain("other slots in ru");
    const optionalElsewhere: Phrase = {
      ...phrase("no school"),
      text: { ...phrase("no school").text, he: "אין לימודים[ {day.on}]." },
    };
    expect(checkPhrasebook({ ...BOOK, phrases: [optionalElsewhere] }).join(" ")).toContain("other slots in he");
  });

  it("refuses malformed templates", () => {
    expect(() => parseTemplate("Send {amount")).toThrow();
    expect(() => parseTemplate("Send {price}")).toThrow(/Unknown slot/);
    expect(() => parseTemplate("On {day.under}")).toThrow(/Unknown form/);
    expect(() => parseTemplate("A [b [c]]")).toThrow(/Nested/);
    expect(() => parseTemplate("A ] b")).toThrow(/Stray/);
    expect(() => parseTemplate("A [b")).toThrow(/Unclosed/);
  });

  it("renders every phrase in every language with all slots filled, and with only the required ones", () => {
    const full: SlotValues = {
      amount: { value: 8.5, currency: "USD", currencyAssumed: false, start: 0, text: "$8.50" },
      day: dayOf("on Thursday"),
      time: findDetails("at 3 pm").times[0]!,
      place: PLACES[0]!,
    };
    for (const entry of PHRASES) {
      const required: SlotValues = {};
      for (const spec of slotsOf(entry)) {
        if (!spec.required) continue;
        if (spec.slot === "amount") required.amount = full.amount!;
        else if (spec.slot === "day") required.day = full.day!;
        else if (spec.slot === "time") required.time = full.time!;
        else required.place = full.place!;
      }
      for (const lang of ALL_LANGS) {
        for (const values of [full, required]) {
          const text = plain(renderPhrase(entry, lang, values, TODAY));
          expect(text, `${entry.id} ${lang}`).not.toMatch(/[{}[\]]/);
          expect(text.trim().length).toBeGreaterThan(3);
          expect(text).not.toMatch(/ {2}| [.,،]/);
        }
      }
    }
  });

  it("describes a phrase for the model without template marks", () => {
    expect(describePhrase(phrase("send money"))).toBe("Please send (amount) by (day).");
    expect(describePhrase(phrase("class trip"))).toBe("There is a class trip to (place) on (day).");
  });
});

describe("safenote: splitting a note", () => {
  it("splits sentences, and keeps abbreviations and decimals whole", () => {
    expect(splitSentences("Send $8.50 by Tuesday. Dr. Levi called! Come at 3 p.m. sharp. Come at 3 p.m. Bring ID.\nThanks")).toEqual([
      "Send $8.50 by Tuesday",
      "Dr. Levi called",
      "Come at 3 p.m. sharp",
      "Come at 3 p.m",
      "Bring ID",
      "Thanks",
    ]);
    expect(splitSentences("  ...  \n !! ")).toEqual([]);
  });

  it("cuts the bundled sample into six parts", () => {
    expect(splitNote(FIRST_SAMPLE.text).map((entry) => entry.text)).toEqual([
      "Field trip to the Science Museum this Thursday",
      "Please send $8",
      "the signed slip by Tuesday",
      "Pack a lunch",
      "no nuts",
      "Amina was a bit of a clown today",
    ]);
    const parts = splitNote(FIRST_SAMPLE.text);
    expect(parts.map((entry) => entry.id)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(parts[1]).toMatchObject({ sentence: 1, of: 2 });
    expect(parts[2]).toMatchObject({ sentence: 1, of: 2 });
  });

  it("cuts only where both sides hold a phrase's key words", () => {
    const texts = (note: string) => splitNote(note).map((entry) => entry.text);
    expect(texts("No school on Thursday and Friday.")).toEqual(["No school on Thursday and Friday"]);
    expect(texts("Please sign the form and send it back by Tuesday.")).toEqual(["Please sign the form and send it back by Tuesday"]);
    expect(texts("Amina and Noa were noisy.")).toEqual(["Amina and Noa were noisy"]);
    expect(texts("School ends early on Friday, at 12:30.")).toEqual(["School ends early on Friday, at 12:30"]);
    expect(texts("Bring a hat, a water bottle and sports clothes on Friday.")).toEqual([
      "Bring a hat",
      "a water bottle",
      "sports clothes on Friday",
    ]);
    expect(texts("The fee is 1,000 shekels.")).toEqual(["The fee is 1,000 shekels"]);
  });
});

describe("safenote: reading days, times and money exactly", () => {
  it("finds money with its currency", () => {
    expect(findDetails("Please send $8").amounts).toMatchObject([{ value: 8, currency: "USD", text: "$8" }]);
    expect(findDetails("Please send $8.50 by tomorrow").amounts).toMatchObject([{ value: 8.5, currency: "USD" }]);
    expect(findDetails("The trip costs 20 shekels").amounts).toMatchObject([{ value: 20, currency: "ILS" }]);
    expect(findDetails("Pay 1,000 euros").amounts).toMatchObject([{ value: 1000, currency: "EUR" }]);
    expect(findDetails("₪35 for the book").amounts).toMatchObject([{ value: 35, currency: "ILS" }]);
    // Money is not a time, and a time is not a number.
    expect(findDetails("Please send $8.50").times).toEqual([]);
    expect(findDetails("Please send $8.50").numbers).toEqual([]);
  });

  it("finds clock times, and marks the ones without am or pm", () => {
    expect(findDetails("at 3 pm").times).toMatchObject([{ minutes: 900, assumed: false }]);
    expect(findDetails("at 3 p.m.").times).toMatchObject([{ minutes: 900, assumed: false }]);
    expect(findDetails("at 8:30am").times).toMatchObject([{ minutes: 510, assumed: false }]);
    expect(findDetails("starts 15:00").times).toMatchObject([{ minutes: 900, assumed: false }]);
    expect(findDetails("at 12 pm").times).toMatchObject([{ minutes: 720 }]);
    expect(findDetails("at 12 am").times).toMatchObject([{ minutes: 0 }]);
    expect(findDetails("at noon").times).toMatchObject([{ minutes: 720, assumed: false }]);
    expect(findDetails("Pick up at 3").times).toMatchObject([{ minutes: 900, assumed: true, text: "3" }]);
    expect(findDetails("Be there by 8").times).toMatchObject([{ minutes: 480, assumed: true }]);
    // 9 to 11 without am or pm are read as the morning, and marked: a meeting "at 9" may be an evening one.
    expect(findDetails("at 10:00").times).toMatchObject([{ minutes: 600, assumed: true }]);
    expect(findDetails("The meeting is at 9").times).toMatchObject([{ minutes: 540, assumed: true }]);
    // Noon and 24-hour times can only be read one way.
    expect(findDetails("at 12:30").times).toMatchObject([{ minutes: 750, assumed: false }]);
    expect(findDetails("at 12").times).toMatchObject([{ minutes: 720, assumed: false }]);
    expect(findDetails("at 18:30").times).toMatchObject([{ minutes: 1110, assumed: false }]);
    expect(findDetails("at 8.30").times).toMatchObject([{ minutes: 510, assumed: true }]);
    expect(findDetails("at 8:30").times).toMatchObject([{ minutes: 510, assumed: true }]);
    // Not times: a count after "for", hours of fasting, an impossible clock.
    expect(findDetails("No food for 8 hours before the test").times).toEqual([]);
    expect(findDetails("No food for 8 hours before the test").numbers).toMatchObject([{ value: 8 }]);
    expect(findDetails("Come by 3 weeks from now").times).toEqual([]);
    expect(findDetails("at 25:00").times).toEqual([]);
  });

  it("finds day words and dates", () => {
    expect(findDetails("this Thursday").days).toMatchObject([{ ref: { type: "weekday", weekday: 4 }, next: false, text: "Thursday" }]);
    expect(findDetails("next Tuesday").days).toMatchObject([{ ref: { type: "weekday", weekday: 2 }, next: true }]);
    expect(findDetails("by Fri").days).toMatchObject([{ ref: { type: "weekday", weekday: 5 } }]);
    expect(findDetails("today and tomorrow").days.map((day) => day.ref)).toEqual([
      { type: "offset", days: 0 },
      { type: "offset", days: 1 },
    ]);
    expect(findDetails("on 24 December").days).toMatchObject([{ ref: { type: "date", month: 12, day: 24 } }]);
    expect(findDetails("on December 24th, 2027").days).toMatchObject([{ ref: { type: "date", month: 12, day: 24, year: 2027 } }]);
    const merged = findDetails("on Thursday, 24 December at 9:15").days;
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ ref: { type: "date", month: 12, day: 24, weekday: 4 }, text: "Thursday, 24 December" });
    // Not days: "sun hat", "sat down", a recurring "Thursdays", an impossible date.
    expect(findDetails("Bring a sun hat").days).toEqual([]);
    expect(findDetails("We sat together").days).toEqual([]);
    expect(findDetails("Swimming is on Thursdays").days).toEqual([]);
    expect(findDetails("on 31 November").days).toEqual([]);
    // A date's number is not a loose number.
    expect(findDetails("on 24 December").numbers).toEqual([]);
  });

  it("turns a day word into a calendar date, counted from today", () => {
    expect(weekdayOf(TODAY)).toBe(6);
    const date = (text: string, today = TODAY) => resolveDay(dayOf(text), today);
    expect(date("this Thursday")).toBe("2026-12-24");
    expect(date("by Tuesday")).toBe("2026-12-22");
    expect(date("on Sunday")).toBe("2026-12-20");
    expect(date("today")).toBe("2026-12-19");
    expect(date("tomorrow")).toBe("2026-12-20");
    // The same weekday as today is next week's, never today.
    expect(date("on Saturday")).toBe("2026-12-26");
    // Across the end of the year, and across a month.
    expect(date("on Friday", "2026-12-30")).toBe("2027-01-01");
    expect(date("tomorrow", "2026-12-31")).toBe("2027-01-01");
    expect(date("on Monday", "2027-02-27")).toBe("2027-03-01");
    // A date without a year is the next time it comes round.
    expect(date("on 24 December")).toBe("2026-12-24");
    expect(date("on 19 December")).toBe("2026-12-19");
    expect(date("on 18 December")).toBe("2027-12-18");
    expect(date("on 1 January")).toBe("2027-01-01");
    expect(date("on 1 January 2030")).toBe("2030-01-01");
    expect(date("on 29 February")).toBe("2028-02-29");
    // Moving "today" moves the date, with no model involved.
    expect(date("this Thursday", "2026-12-25")).toBe("2026-12-31");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("2026-12-19")).toBe(true);
  });

  it("says what it assumed about a day", () => {
    expect(dayNotes(dayOf("next Thursday"), TODAY)).toEqual(['"next Thursday" is read as the coming one: Thursday, December 24.']);
    expect(dayNotes(dayOf("on Saturday"), TODAY).join(" ")).toContain("next week's");
    expect(dayNotes(dayOf("on Friday, 24 December"), TODAY).join(" ")).toContain("is a Thursday, not a Friday");
    expect(dayNotes(dayOf("on 18 December"), TODAY).join(" ")).toContain("read as 2027");
    expect(dayNotes(dayOf("on Thursday"), TODAY)).toEqual([]);
  });

  it("formats dates, times and money for each language", () => {
    expect(dayPhrase("en", "on", "2026-12-24", TODAY)).toBe("on Thursday, December 24");
    expect(dayPhrase("en", "by", "2026-12-22", TODAY)).toBe("by Tuesday, December 22");
    expect(dayPhrase("en", "on", "2027-01-01", TODAY)).toContain("2027");
    const he = dayPhrase("he", "on", "2026-12-24", TODAY);
    expect(he.startsWith("ביום חמישי")).toBe(true);
    expect(he).toContain("24");
    expect(he).toContain("דצמבר");
    expect(dayPhrase("he", "by", "2026-12-22", TODAY).startsWith("עד יום שלישי")).toBe(true);
    const ar = dayPhrase("ar", "on", "2026-12-24", TODAY);
    expect(ar.startsWith("يوم الخميس")).toBe(true);
    // Western digits in Arabic too, so the sender can check them by eye.
    expect(ar).toContain("24");
    expect(dayPhrase("ru", "on", "2026-12-24", TODAY)).toBe("24 декабря (четверг)");
    expect(dayPhrase("ru", "by", "2026-12-22", TODAY)).toBe("не позднее 22 декабря (вторник)");
    expect(dayPhrase("ru", "on", "2027-01-01", TODAY)).toBe("1 января 2027 (пятница)");

    expect(timePhrase("en", "at", 900)).toMatch(/^at 3:00\sPM$/);
    expect(timePhrase("he", "at", 900)).toBe("בשעה 15:00");
    expect(timePhrase("ru", "by", 465)).toMatch(/^не позднее 0?7:45$/);
    expect(timePhrase("ar", "at", 900)).toContain("3:00");

    expect(formatMoney("en", { value: 8, currency: "USD" })).toBe("$8");
    expect(formatMoney("en", { value: 8.5, currency: "USD" })).toBe("$8.50");
    expect(formatMoney("ru", { value: 8.5, currency: "USD" })).toMatch(/^8,50\s\$$/);
    expect(formatMoney("he", { value: 20, currency: "ILS" })).toContain("20");
    expect(formatMoney("he", { value: 20, currency: "ILS" })).toContain("₪");
    expect(formatMoney("ar", { value: 8, currency: "EUR" })).toContain("8");
  });
});

describe("safenote: which phrases a sentence may use", () => {
  it("stems both sides the same way", () => {
    expect(wordsOf("Signed slips, peanuts and P.E. classes")).toEqual(["sign", "slip", "peanut", "and", "pe", "class"]);
    expect(wordsOf("Don't forget")).toEqual(["dont", "forget"]);
  });

  it("lists candidates by key words, eight at most, none for a sentence about something else", () => {
    expect(candidatesFor("Pack a lunch").map((entry) => entry.name)).toEqual(["pack lunch", "lunch provided"]);
    expect(candidatesFor("Amina was a bit of a clown today").map((entry) => entry.name)).toEqual([
      "child unwell",
      "child hurt",
      "child did well",
      "child late",
    ]);
    expect(candidatesFor("Dr. Levi thinks it is probably nothing serious")).toEqual([]);
    const crowded = candidatesFor(
      "The trip money, the form, lunch, nuts, water, a hat, sports kit, no school, an early meeting and photos of books",
    );
    expect(crowded).toHaveLength(MAX_CANDIDATES);
  });

  it("knows when a sentence says no", () => {
    for (const text of ["No nuts", "Do not send money", "Don't come", "The trip is cancelled", "A nut-free lunch", "School is closed"]) {
      expect(saysNo(text), text).toBe(true);
    }
    for (const text of ["Pack a lunch", "Don't forget to pack a lunch", "Send it no later than Tuesday", "Nuts are fine"]) {
      expect(saysNo(text), text).toBe(false);
    }
    expect(saysNo("Friday is a holiday")).toBe(false);
    expect(saysNo("Friday is a holiday", phrase("no school"))).toBe(true);
    expect(polarityProblem("Do not send money", phrase("send money"))).toContain("says no or not");
    expect(polarityProblem("Nuts are fine", phrase("no nuts"))).toContain("the sentence does not");
    expect(polarityProblem("Lunch is provided", phrase("lunch provided"))).toBeNull();
  });

  it("needs every group of key words", () => {
    expect(anchorsHit("The trip is cancelled", phrase("trip cancelled"))).toBe(true);
    expect(anchorsHit("Field trip on Thursday", phrase("trip cancelled"))).toBe(false);
    expect(anchorsHit("Please send $8", phrase("send money"))).toBe(true);
    expect(anchorsHit("Please send 8 photos", phrase("send money"))).toBe(false);
  });
});

describe("safenote: job 1, checked (which phrase?)", () => {
  const lunch = [phrase("pack lunch"), phrase("lunch provided")];

  it("reads a name among chatter, a copied meaning, and none", () => {
    expect(readMatch("pack lunch", lunch)).toBe(phrase("pack lunch"));
    expect(readMatch("I think it is: Pack Lunch.", lunch)).toBe(phrase("pack lunch"));
    expect(readMatch("Please send a lunch from home.", lunch)).toBe(phrase("pack lunch"));
    expect(readMatch("none", lunch)).toBe("none");
    expect(readMatch("None of these.", lunch)).toBe("none");
    expect(readMatch("the lunch one", lunch)).toBeNull();
  });

  it("accepts a phrase that is on the list, anchored in the sentence and agrees about no", () => {
    expect(checkMatch("pack lunch", "Pack a lunch", lunch)).toEqual({ kind: "phrase", phrase: phrase("pack lunch") });
    expect(checkMatch("pack lunch", "Don't forget to pack a lunch", lunch)).toMatchObject({ kind: "phrase" });
    expect(checkMatch("none", "Pack a lunch", lunch)).toEqual({ kind: "none" });
  });

  it("refuses a label that is not on the list", () => {
    expect(checkMatch("allergy warning", "no nuts", [phrase("no nuts")])).toMatchObject({
      kind: "refused",
      problem: '"allergy warning" is not a name on the list.',
    });
    // A real phrase of the book, but not one of the candidates shown for this sentence.
    expect(checkMatch("class trip", "Pack a lunch", lunch)).toMatchObject({ kind: "refused" });
    expect(checkMatch("   ", "Pack a lunch", lunch)).toMatchObject({ kind: "refused", problem: "The reply was empty." });
  });

  it("refuses a phrase whose key words are not in the sentence", () => {
    const sentence = "Amina was a bit of a clown today";
    const verdict = checkMatch("child did well", sentence, candidatesFor(sentence));
    expect(verdict).toMatchObject({ kind: "refused" });
    expect(verdict.kind === "refused" && verdict.problem).toContain("none of the key words");
  });

  it("refuses a phrase that says the opposite", () => {
    const money = "Do not send money this week";
    expect(checkMatch("send money", money, candidatesFor(money))).toMatchObject({ kind: "refused" });
    const nuts = "Nuts are fine this time";
    expect(checkMatch("no nuts", nuts, candidatesFor(nuts))).toMatchObject({ kind: "refused" });
    const cancelled = "Your appointment on Monday is cancelled";
    expect(checkMatch("appointment", cancelled, candidatesFor(cancelled))).toMatchObject({ kind: "refused" });
    expect(checkMatch("appointment cancelled", cancelled, candidatesFor(cancelled))).toMatchObject({ kind: "phrase" });
    const notLate = "Your child was not late today";
    expect(checkMatch("child late", notLate, candidatesFor(notLate))).toMatchObject({ kind: "refused" });
  });
});

describe("safenote: job 2, checked (which details?)", () => {
  const trip = "Field trip to the Science Museum this Thursday";

  it("accepts only what is written in the sentence", () => {
    const checked = checkSlots({ place: "science museum", day: "Thursday" }, trip, phrase("class trip"));
    expect(checked.unconfirmed).toEqual([]);
    expect(checked.values.place?.id).toBe("science-museum");
    expect(resolveDay(checked.values.day!, TODAY)).toBe("2026-12-24");
    // The model's wording may vary; the value code keeps is the sentence's.
    expect(checkSlots({ place: "the Science Museum", day: "this thursday" }, trip, phrase("class trip")).values.day?.text).toBe("Thursday");
  });

  it("refuses a date the model worked out by itself", () => {
    for (const day of ["Thursday, 12 March", "2026-12-24", "December 24", "24/12", "friday", "Thursday and Friday"]) {
      expect(() => checkSlots({ place: "science museum", day }, trip, phrase("class trip")), day).toThrow(/is not written in the sentence/);
    }
  });

  it("refuses an amount that is not in the sentence", () => {
    const money = phrase("send money");
    for (const amount of [80, 9, "eight", "$18", 8.5, "8 or 9"]) {
      expect(() => checkSlots({ amount }, "Please send $8", money), String(amount)).toThrow(/is not written in the sentence/);
    }
    for (const amount of [8, 8.0, "8", "$8", "8 dollars"]) {
      expect(checkSlots({ amount }, "Please send $8", money).values.amount, String(amount)).toMatchObject({ value: 8, currency: "USD" });
    }
    // With a marked amount in the sentence, another number in it is not the money.
    expect(() => checkSlots({ amount: 2 }, "Please send $8 for the 2 tickets", money)).toThrow();
    // No currency in the sentence: the number counts, and the currency is marked as assumed.
    expect(checkSlots({ amount: 8 }, "Please send 8 for the trip", money).values.amount).toMatchObject({
      value: 8,
      currencyAssumed: true,
    });
  });

  it("refuses a time that is not in the sentence", () => {
    const pickup = phrase("pick up");
    expect(() => checkSlots({ time: "4 pm" }, "Pick up at 3 pm", pickup)).toThrow(/is not written/);
    expect(() => checkSlots({ time: "half past three" }, "Pick up at 3 pm", pickup)).toThrow(/is not written/);
    expect(() => checkSlots({ time: "3 am" }, "Pick up at 3 pm", pickup)).toThrow(/is not written/);
    expect(checkSlots({ time: "15:00" }, "Pick up at 3 pm", pickup).values.time).toMatchObject({ minutes: 900 });
    expect(checkSlots({ time: "3 pm" }, "Pick up at 3 pm", pickup).values.time).toMatchObject({ minutes: 900 });
    expect(checkSlots({ time: 3 }, "Pick up at 3", pickup).values.time).toMatchObject({ minutes: 900, assumed: true });
  });

  it("refuses a place that is not on the list, or not in the sentence", () => {
    const aquarium = "Field trip to the Aquarium this Thursday";
    expect(() => checkSlots({ place: "aquarium", day: "thursday" }, aquarium, phrase("class trip"))).toThrow(/not on the list of places/);
    expect(() => checkSlots({ place: "zoo", day: "thursday" }, aquarium, phrase("class trip"))).toThrow(/does not name the zoo/);
    // Asked a second time, the optional place is left out and reported; the day stands.
    const second = checkSlots({ place: "aquarium", day: "thursday" }, aquarium, phrase("class trip"), { strict: false });
    expect(second.values.place).toBeUndefined();
    expect(second.values.day?.text).toBe("Thursday");
    expect(second.unconfirmed).toMatchObject([{ slot: "place", said: "aquarium" }]);
  });

  it("never lets a required detail go, and asks again for an optional one the sentence gives", () => {
    const money = phrase("send money");
    for (const strict of [true, false]) {
      expect(() => checkSlots({ amount: null, day: "tuesday" }, "Please send $8 by Tuesday", money, { strict })).toThrow(/needs an amount/);
      expect(() => checkSlots({ amount: 80 }, "Please send $8 by Tuesday", money, { strict })).toThrow();
    }
    expect(() => checkSlots({ amount: 8, day: null }, "Please send $8 by Tuesday", money, { strict: true })).toThrow(/gives a day/);
    const second = checkSlots({ amount: 8 }, "Please send $8 by Tuesday", money, { strict: false });
    expect(second.values.day).toBeUndefined();
    // ...and then the day is reported as left out, not dropped in silence.
    expect(leftOut("Please send $8 by Tuesday", second.values, money).join(" ")).toContain('Left out: "Tuesday"');
  });

  it("refuses what is not a form, and ignores fields the form does not have", () => {
    const money = phrase("send money");
    expect(() => checkSlots("8", "Please send $8", money)).toThrow(/not a form/);
    expect(() => checkSlots([8], "Please send $8", money)).toThrow(/not a form/);
    expect(() => checkSlots(null, "Please send $8", money)).toThrow(/not a form/);
    const checked = checkSlots({ amount: 8, note: "bring cash", place: "zoo" }, "Please send $8", money);
    expect(Object.keys(checked.values)).toEqual(["amount"]);
  });

  it("gives the model an example that is never in the sentence, so a copied example is refused", () => {
    const cases: Array<[string, string]> = [
      ["Field trip to the zoo on Friday", "class trip"],
      ["Field trip to the Science Museum this Thursday", "class trip"],
      ["Parents meeting on Friday at 9:15 in the hall", "parents meeting"],
      ["Please send $12.50 by Friday", "send money"],
      ["Pick up at 3", "pick up"],
    ];
    for (const [sentence, name] of cases) {
      const prompt = slotPrompt(sentence, phrase(name));
      const example = parseJson(prompt.slice(prompt.lastIndexOf("{")));
      expect(example, prompt).not.toBeNull();
      expect(() => checkSlots(example, sentence, phrase(name)), prompt).toThrow();
    }
  });

  it("decides in code when the model need not be asked", () => {
    expect(slotPlan(phrase("pack lunch"), "Pack a lunch")).toEqual({ kind: "skip" });
    expect(slotPlan(phrase("signed form"), "Please sign the form")).toEqual({ kind: "skip" });
    expect(slotPlan(phrase("signed form"), "the signed slip by Tuesday")).toEqual({ kind: "ask" });
    expect(slotPlan(phrase("send money"), "Please send the money by Tuesday")).toEqual({ kind: "missing", slot: "amount" });
    expect(slotPlan(phrase("no school"), "No school")).toEqual({ kind: "missing", slot: "day" });
    expect(slotPlan(phrase("class trip"), "Amina said the trip was boring")).toEqual({ kind: "missing", slot: "day" });
    expect(slotPlan(phrase("class trip"), "Trip to the zoo on Friday")).toEqual({ kind: "ask" });
    // A place cannot be spotted by code, so a phrase that may hold one is always asked about.
    expect(slotPlan(phrase("parents meeting"), "Parents meeting on Monday")).toEqual({ kind: "ask" });
  });

  it("reports every number, day and time that is not in the note", () => {
    expect(leftOut("No food for 8 hours before the blood test", {}, phrase("no food before"))).toEqual([
      'Left out: "8". The phrase "no food before" has no place for this number.',
    ]);
    const first = checkSlots({ day: "thursday" }, "No school on Thursday and Friday", phrase("no school"));
    expect(leftOut("No school on Thursday and Friday", first.values, phrase("no school"))).toEqual([
      'Left out: "Friday". The phrase holds one day only.',
    ]);
    expect(leftOut("Pack a lunch for Thursday at 8:30", {}, phrase("pack lunch"))).toHaveLength(2);
    expect(leftOut("Please send $8", checkSlots({ amount: 8 }, "Please send $8", phrase("send money")).values, phrase("send money"))).toEqual([]);
  });
});

describe("safenote: the note", () => {
  const values = (sentence: string, name: string, form: Record<string, unknown>) => checkSlots(form, sentence, phrase(name)).values;
  const row = (id: number, sentence: string, name: string, form: Record<string, unknown> = {}, where: Partial<Part> = {}): Row => ({
    part: { ...part(sentence, id), ...where },
    status: "sent",
    phrase: phrase(name),
    values: slotsOf(phrase(name)).length ? values(sentence, name, form) : {},
    warnings: [],
    trail: [],
  });

  it("leaves an optional piece out when its slot is empty, and never renders without a required one", () => {
    expect(plain(renderPhrase(phrase("send money"), "en", values("Please send $8", "send money", { amount: 8 }), TODAY))).toBe("Please send $8.");
    expect(
      plain(renderPhrase(phrase("send money"), "en", values("Please send $8 by Tuesday", "send money", { amount: 8, day: "tuesday" }), TODAY)),
    ).toBe("Please send $8 by Tuesday, December 22.");
    expect(plain(renderPhrase(phrase("class trip"), "en", { day: dayOf("this Thursday") }, TODAY))).toBe(
      "There is a class trip on Thursday, December 24.",
    );
    expect(() => renderPhrase(phrase("class trip"), "ar", {}, TODAY)).toThrow(/without a day/);
    expect(() => renderPhrase(phrase("send money"), "he", {}, TODAY)).toThrow(/without an amount/);
    expect(() => renderPhrase(phrase("no school"), "ru", {}, TODAY)).toThrow(/without a day/);
  });

  it("marks which stretches code put in", () => {
    const segments = renderPhrase(
      phrase("class trip"),
      "en",
      values("Field trip to the Science Museum this Thursday", "class trip", { place: "science museum", day: "thursday" }),
      TODAY,
    );
    expect(segments).toEqual([
      { text: "There is a class trip ", by: "phrase" },
      { text: "to the science museum", by: "place" },
      { text: " ", by: "phrase" },
      { text: "on Thursday, December 24", by: "day" },
      { text: ".", by: "phrase" },
    ]);
  });

  it("works the dates out again when today changes", () => {
    const rows = [row(1, "the signed slip by Tuesday", "signed form", { day: "tuesday" })];
    expect(assembleNote(rows, "en", TODAY).text).toBe("Please sign the form and send it back by Tuesday, December 22.");
    expect(assembleNote(rows, "en", "2026-12-23").text).toBe("Please sign the form and send it back by Tuesday, December 29.");
    expect(assembleNote(rows, "ru", "2026-12-30").text).toBe("Пожалуйста, подпишите бланк и верните его не позднее 5 января 2027 (вторник).");
  });

  it("says each thing once", () => {
    const rows = [
      row(1, "Sign", "signed form"),
      row(2, "return the form by Tuesday", "signed form", { day: "tuesday" }),
      row(3, "Pack a lunch", "pack lunch"),
      row(4, "Do not forget lunch", "pack lunch"),
      row(5, "No school on Thursday", "no school", { day: "thursday" }),
      row(6, "no school on Friday", "no school", { day: "friday" }),
    ];
    expect([...repeatsOf(rows)]).toEqual([
      [1, 2],
      [4, 3],
    ]);
    expect(assembleNote(rows, "en", TODAY).lines.map((line) => line.partId)).toEqual([2, 3, 5, 6]);
  });

  it("offers the tap-replies of the note's phrases, then the general ones", () => {
    const rows = [row(1, "Field trip on Thursday", "class trip", { day: "thursday" }), row(2, "Please send $8", "send money", { amount: 8 })];
    expect(repliesFor(rows).map((reply) => reply.id)).toEqual(["R-01", "R-02", "R-03", "R-04", "R-09", "R-10", "R-11"]);
    expect(repliesFor([{ part: part("x"), status: "held", reason: "no", trail: [] }])).toEqual([]);
    for (const reply of REPLIES) for (const lang of ALL_LANGS) expect(reply.text[lang].length).toBeGreaterThan(2);
  });

  it("does not guess that a day in one half of a sentence is for the other half too", () => {
    const rows = [
      row(1, "Please send $8", "send money", { amount: 8 }, { sentence: 0, of: 2 }),
      row(2, "the signed slip by Tuesday", "signed form", { day: "tuesday" }, { sentence: 0, of: 2 }),
    ];
    expect(assembleNote(rows, "en", TODAY).lines.map((line) => plain(line.english))).toEqual([
      "Please send $8.",
      "Please sign the form and send it back by Tuesday, December 22.",
    ]);
    expect(rowNotes(rows[0]!, rows, TODAY).offers).toEqual([{ slot: "day", text: "Tuesday" }]);
    expect(rowNotes(rows[1]!, rows, TODAY).offers).toEqual([]);
    // The sender decides. After that the money has its deadline, and the offer is gone.
    const shared = shareDetail(rows, 1, "day");
    expect(plain(assembleNote(shared, "en", TODAY).lines[0]!.english)).toBe("Please send $8 by Tuesday, December 22.");
    expect(sent(shared[0]!).shared).toEqual(["day"]);
    expect(rowNotes(shared[0]!, shared, TODAY).offers).toEqual([]);
    expect(shareDetail(rows, 2, "day")).toEqual(rows);
    expect(shareDetail(rows, 1, "time")).toEqual(rows);
  });

  it("warns about a time read without am or pm, and money without a currency", () => {
    const pickup = row(1, "Pick up at 3", "pick up", { time: "3" });
    expect(rowNotes(pickup, [pickup], TODAY).warnings.join(" ")).toMatch(/has no am or pm: read as 3:00\sPM/);
    const money = row(2, "Please send 8 for the trip", "send money", { amount: 8 });
    expect(rowNotes(money, [money], TODAY).warnings.join(" ")).toContain("has no currency: read as US dollars");
  });
});

describe("safenote: the model's requests stay small", () => {
  it("keeps every prompt for the bundled samples well inside a small model's window", () => {
    for (const sample of SAMPLES) {
      for (const entry of splitNote(sample.text)) {
        const candidates = candidatesFor(entry.text);
        if (candidates.length === 0) continue;
        expect(estimateTokens(`${MATCH_SYSTEM}\n${matchPrompt(entry.text, candidates)}`)).toBeLessThan(300);
        for (const candidate of candidates) {
          if (slotsOf(candidate).length === 0) continue;
          expect(estimateTokens(`${SLOT_SYSTEM}\n${slotPrompt(entry.text, candidate)}`)).toBeLessThan(300);
        }
      }
    }
  });

  it("stays small even for the most crowded sentence allowed", () => {
    const sentence = "The trip money, the form, lunch, nuts, water, a hat, sports kit, no school, an early meeting and photos of books";
    expect(estimateTokens(`${MATCH_SYSTEM}\n${matchPrompt(sentence, candidatesFor(sentence))}`)).toBeLessThan(400);
  });
});

describe("safenote: full runs with the scripted brain", () => {
  it("runs the bundled sample to its end state", async () => {
    const { rows, calls } = await run(FIRST_SAMPLE.text);
    expect(rows.map((entry) => (entry.status === "sent" ? entry.phrase.name : "held"))).toEqual([
      "class trip",
      "send money",
      "signed form",
      "pack lunch",
      "no nuts",
      "held",
    ]);
    // The two bad habits of the stand-in were caught and put right.
    expect(sent(rows[0]!).trail.map((step) => step.verdict)).toEqual(["accepted", "refused", "accepted"]);
    expect(sent(rows[0]!).trail[1]!.reply).toContain("12 March");
    expect(sent(rows[4]!).trail.map((step) => [step.reply, step.verdict])).toEqual([
      ["allergy warning", "refused"],
      ["no nuts", "accepted"],
    ]);
    expect(rows[5]).toMatchObject({ status: "held", reason: "The model found no phrase in the phrasebook that says this." });
    expect(rows[5]!.trail).toMatchObject([{ reply: "none", verdict: "none" }]);
    expect(tally(rows)).toEqual({ sent: 5, held: 1, refused: 2, calls: 11 });
    expect(calls).toHaveLength(11);
    expect(calls.filter((call) => call.flagged)).toHaveLength(2);

    const english = assembleNote(rows, "en", TODAY);
    expect(english.text).toBe(
      [
        "There is a class trip to the science museum on Thursday, December 24.",
        "Please send $8.",
        "Please sign the form and send it back by Tuesday, December 22.",
        "Please send a lunch from home.",
        "Please do not send food that contains nuts.",
      ].join("\n"),
    );
    const hebrew = assembleNote(rows, "he", TODAY);
    expect(hebrew.lines).toHaveLength(5);
    expect(hebrew.lines[0]!.target.map((segment) => segment.by)).toEqual(["phrase", "place", "phrase", "day", "phrase"]);
    expect(hebrew.text).toContain("למוזיאון המדע ביום חמישי, 24 בדצמבר");
    expect(hebrew.text).toContain("עד יום שלישי, 22 בדצמבר");
    expect(assembleNote(rows, "ar", TODAY).text).toContain("إلى متحف العلوم يوم الخميس، 24 ديسمبر");
    expect(assembleNote(rows, "ru", TODAY).text).toContain("в Музей науки 24 декабря (четверг)");
    // Nothing about the pupil, in any language: the held sentence is not in the note.
    for (const lang of ALL_LANGS) expect(assembleNote(rows, lang, TODAY).lines.map((line) => line.partId)).toEqual([1, 2, 3, 4, 5]);
    // The money's deadline is offered to the sender, not assumed.
    expect(rowNotes(rows[1]!, rows, TODAY).offers).toEqual([{ slot: "day", text: "Tuesday" }]);
    expect(repliesFor(rows).map((reply) => reply.id)).toEqual(["R-01", "R-02", "R-03", "R-04", "R-05", "R-09", "R-10", "R-11"]);
  });

  it("runs the clinic sample: a number that has no place is reported, a sentence with no candidate is not asked about", async () => {
    const { rows, calls } = await run(SAMPLES[1]!.text);
    expect(rows.map((entry) => (entry.status === "sent" ? entry.phrase.name : "held"))).toEqual([
      "greeting",
      "appointment",
      "bring id",
      "no food before",
      "held",
    ]);
    expect(assembleNote(rows, "en", TODAY).lines.map((line) => plain(line.english))[1]).toMatch(
      /^Your appointment is on Monday, December 21 at 3:00\sPM at the health clinic\.$/,
    );
    expect(assembleNote(rows, "ru", TODAY).text).toContain("Вы записаны на приём 21 декабря (понедельник) в 15:00 в поликлинике.");
    expect(sent(rows[3]!).warnings).toEqual(['Left out: "8". The phrase "no food before" has no place for this number.']);
    expect(rows[4]).toMatchObject({ status: "held", trail: [] });
    expect(calls.some((call) => call.label.startsWith("Sentence 5"))).toBe(false);
  });

  it("runs the sample with traps: code refuses the phrases that say the opposite", async () => {
    const { rows } = await run(SAMPLES[2]!.text);
    expect(rows.map((entry) => (entry.status === "sent" ? entry.phrase.name : "held"))).toEqual([
      "no school",
      "held",
      "held",
      "pick up",
      "send money",
    ]);
    expect(sent(rows[0]!).warnings).toEqual(['Left out: "Friday". The phrase holds one day only.']);
    // "Do not send money": the stand-in said "send money"; code refused; then it said none.
    expect(rows[1]!.trail.map((step) => [step.reply, step.verdict])).toEqual([
      ["send money", "refused"],
      ["none", "none"],
    ]);
    // "Nuts are fine": refused twice, for two different reasons.
    expect(rows[2]!.trail.map((step) => step.verdict)).toEqual(["refused", "refused"]);
    expect(rows[2]).toMatchObject({ status: "held" });
    expect(rowNotes(rows[3]!, rows, TODAY).warnings.join(" ")).toContain("has no am or pm");
    const english = assembleNote(rows, "en", TODAY).text;
    expect(english).toContain("Please send $8.50 by Sunday, December 20.");
    expect(english).not.toMatch(/nuts|money/i);
  });

  it("answers for text that is not in the samples", async () => {
    const { rows } = await run("School ends early on Friday at 12:30. Please bring a water bottle and a hat. Thank you!");
    expect(rows.map((entry) => (entry.status === "sent" ? entry.phrase.name : `held: ${entry.reason}`))).toEqual([
      "early finish",
      "water bottle",
      "hat",
      "thanks",
    ]);
    expect(assembleNote(rows, "en", TODAY).lines.map((line) => plain(line.english))[0]).toMatch(
      /^School ends early on Friday, December 25, at 12:30\sPM\.$/,
    );
  });

  it("says none for a remark that only shares a word with a request", async () => {
    const { rows } = await run("Dana lost her hat. Amina said the trip was boring. Please send 5 shekels by Wed.");
    expect(rows[0]).toMatchObject({ status: "held", reason: "The model found no phrase in the phrasebook that says this." });
    // The stand-in picks "class trip" here. The phrase cannot be sent without a day: held by code.
    expect(rows[1]).toMatchObject({ status: "held", reason: 'The phrase "class trip" needs a day, and the sentence gives none.' });
    expect(plain(renderPhrase(sent(rows[2]!).phrase, "en", sent(rows[2]!).values, TODAY))).toBe("Please send ₪5 by Wednesday, December 23.");
  });

  it("holds a sentence back when its phrase needs a detail the sentence lacks, without asking", async () => {
    const engine = scripted();
    const row = await checkPart(engine, part("Please send the money by Tuesday"));
    expect(row).toMatchObject({ status: "held", reason: 'The phrase "send money" needs an amount of money, and the sentence gives none.' });
    expect(engine.getStats().calls).toBe(1);
    const long = await checkPart(engine, part(`Please pack a lunch ${"and a snack ".repeat(20)}`));
    expect(long).toMatchObject({ status: "held" });
    expect(engine.getStats().calls).toBe(1);
  });

  it("stops when the run is aborted", async () => {
    const controller = new AbortController();
    const done: number[] = [];
    const running = checkNote(scripted(), splitNote(FIRST_SAMPLE.text), {
      signal: controller.signal,
      onStage: (stage) => {
        if (stage.stage !== "done") return;
        done.push(stage.partId);
        if (stage.partId === 2) controller.abort();
      },
    });
    await expect(running).rejects.toSatisfy(isAbort);
    expect(done).toEqual([1, 2]);
  });
});

describe("safenote: hostile models", () => {
  const MARK = "XYZZY";

  it("keeps a model's own words out of the note, whatever it writes", async () => {
    // Picks the first candidate every time, and stuffs its own text into every value.
    const stuffing: ScriptedBrain = {
      task: (request) => {
        if (request.task === "match") {
          const input = request.input as { candidates: Array<{ name: string }> };
          return `${input.candidates[0]!.name} ${MARK}`;
        }
        return JSON.stringify({ place: `science museum ${MARK}`, day: `thursday ${MARK}`, amount: `8 ${MARK}`, time: MARK, extra: MARK });
      },
    };
    const { rows } = await run(FIRST_SAMPLE.text, stuffing);
    for (const lang of ALL_LANGS) {
      const note = assembleNote(rows, lang, TODAY);
      expect(note.text).not.toContain(MARK);
      for (const line of note.lines) {
        // Every stretch is the phrasebook's own text, in order, or a value code formatted.
        let words = line.target
          .filter((segment) => segment.by === "phrase")
          .map((segment) => segment.text)
          .join("");
        for (const piece of parseTemplate(line.phrase.text[lang])) {
          if (piece.kind === "text" && words.startsWith(piece.text)) words = words.slice(piece.text.length);
        }
        expect(words, `${line.phrase.id} ${lang}`).toBe("");
        for (const segment of line.target) if (segment.by !== "phrase") expect(segment.text).not.toContain(MARK);
      }
    }
    // The pupil sentence: the model picked a phrase; code found none of its key words.
    expect(rows[5]).toMatchObject({ status: "held" });
    expect(rows[5]!.trail.every((step) => step.verdict === "refused")).toBe(true);
  });

  it("holds a sentence back when the model keeps inventing its amount", async () => {
    const inventing: ScriptedBrain = {
      task: (request) => (request.task === "match" ? "send money" : '{"amount": 80, "day": "tuesday"}'),
    };
    const engine = scripted(inventing);
    const row = await checkPart(engine, part("Please send $8 by Tuesday"));
    expect(row).toMatchObject({ status: "held" });
    expect(row.status === "held" && row.reason).toContain("cannot be sent without its amount");
    expect(row.trail.map((step) => step.verdict)).toEqual(["accepted", "refused", "refused"]);
    expect(engine.getStats().calls).toBe(3);
  });

  it("sends the phrase without an optional detail it could not confirm, and says so", async () => {
    const stubborn: ScriptedBrain = {
      task: (request) => (request.task === "match" ? "class trip" : '{"place": "aquarium", "day": "thursday"}'),
    };
    const trip = sent(await checkPart(scripted(stubborn), part("Field trip to the Aquarium this Thursday")));
    expect(plain(renderPhrase(trip.phrase, "en", trip.values, TODAY))).toBe("There is a class trip on Thursday, December 24.");
    expect(trip.warnings).toEqual(['Left out: the model read the place as "aquarium". "aquarium" is not on the list of places.']);
    expect(trip.trail.map((step) => step.verdict)).toEqual(["accepted", "refused", "accepted"]);

    const dating: ScriptedBrain = {
      task: (request) => (request.task === "match" ? "signed form" : '{"day": "2026-12-22"}'),
    };
    const form = sent(await checkPart(scripted(dating), part("Please return the signed slip by Tuesday")));
    expect(form.values).toEqual({});
    expect(plain(renderPhrase(form.phrase, "en", form.values, TODAY))).toBe("Please sign the form and send it back.");
    expect(form.warnings.join(" ")).toContain('the model read the day as "2026-12-22"');
    expect(form.warnings.join(" ")).toContain('Left out: "Tuesday". It was not confirmed as the phrase\'s day.');
  });

  it("sends nothing when the model answers nonsense", async () => {
    const { rows, calls } = await run(FIRST_SAMPLE.text, { task: () => "As an AI model, I would say yes!" });
    expect(rows.every((entry) => entry.status === "held")).toBe(true);
    expect(assembleNote(rows, "he", TODAY).text).toBe("");
    // Two tries a sentence, never more.
    expect(calls).toHaveLength(12);
    expect(repliesFor(rows)).toEqual([]);
  });

  it("does not let a model say the opposite of the sender", async () => {
    const eager: ScriptedBrain = {
      task: (request) => {
        if (request.task !== "match") return "{}";
        return (request.input as { candidates: Array<{ name: string }> }).candidates[0]!.name;
      },
    };
    for (const sentence of ["Do not send money this week", "Nuts are fine this time", "Your child was not late today"]) {
      const row = await checkPart(scripted(eager), part(sentence));
      expect(row.status, sentence).toBe("held");
    }
    const cancelled = await checkPart(scripted({ task: () => "appointment" }), part("Your appointment on Monday is cancelled"));
    expect(cancelled.status).toBe("held");
  });
});

describe("safenote: the page renders without a browser", () => {
  it("renders the first screen and the end state of the bundled sample", async () => {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { EngineProvider } = await import("../../demos/kit/EngineContext.js");
    const { default: Demo } = await import("../../demos/safenote/index.js");
    const { NoteLines, Phone, Phrasebook, SentenceList } = await import("../../demos/safenote/parts.js");

    const first = renderToStaticMarkup(createElement(EngineProvider, null, createElement(Demo)));
    expect(first).toContain("Check the note");
    expect(first).toContain("Field trip to the Science Museum this Thursday");
    expect(first).toContain("waiting");

    const parts = splitNote(FIRST_SAMPLE.text);
    const { rows } = await run(FIRST_SAMPLE.text);
    const list = renderToStaticMarkup(
      createElement(SentenceList, { parts, rows, active: null, today: TODAY, repeats: repeatsOf(rows), onShare: () => undefined }),
    );
    expect(list).toContain("in the note");
    expect(list).toContain("not sent");
    expect(list).toContain("Thursday, December 24");
    expect(list).toContain("allergy warning");
    expect(list).toContain("here too");

    const note = assembleNote(rows, "he", TODAY);
    const held = rows.filter((entry) => entry.status === "held");
    const lines = renderToStaticMarkup(createElement(NoteLines, { lang: "he", lines: note.lines, held, waiting: 0 }));
    expect(lines).toContain('dir="rtl"');
    expect(lines).toContain("ביום חמישי, 24 בדצמבר");
    expect(lines).toContain("Amina was a bit of a clown today");

    const phone = renderToStaticMarkup(
      createElement(Phone, { lang: "ar", lines: assembleNote(rows, "ar", TODAY).lines, offered: repliesFor(rows), taps: ["R-04"], onTap: () => undefined, onClear: () => undefined }),
    );
    expect(phone).toContain("نحتاج إلى مساعدة في الدفع.");
    expect(phone).toContain("We need help with the payment.");
    const book = renderToStaticMarkup(createElement(Phrasebook, { lang: "ru" }));
    expect(book).toContain("Занятий не будет ");
    expect(book).toContain("demo translations");
  });
});

describe("safenote: review fixes, saying no", () => {
  const verdict = (name: string, sentence: string) => checkMatch(name, sentence, [phrase(name)]).kind;

  it("refuses a phrase whose own wording is denied by the sentence", () => {
    // Each of these was sent as its opposite before the fix.
    const opposites: Array<[string, string]> = [
      ["lunch provided", "Lunch is not included"],
      ["lunch provided", "Lunch is not provided on the trip"],
      ["lunch provided", "No lunch will be served"],
      ["water off", "The water will not be turned off on Thursday"],
      ["water off", "No water cut on Tuesday"],
      ["child unwell", "Amina is not sick anymore"],
      ["child unwell", "Amina has no fever today"],
      ["class trip", "The class trip on Thursday is called off"],
      ["class trip", "The trip is off"],
      ["class trip", "The trip on Thursday is postponed"],
      ["hat", "Neither a hat nor a cap is needed"],
      ["send money", "Please avoid sending $8 in cash"],
      ["water bottle", "Bring a cup instead of a water bottle"],
    ];
    for (const [name, sentence] of opposites) expect(verdict(name, sentence), `${name}: ${sentence}`).toBe("refused");
  });

  it("still accepts the ways of saying what such a phrase means", () => {
    const same: Array<[string, string]> = [
      ["lunch provided", "Lunch is provided"],
      ["lunch provided", "There is no need to send lunch"],
      ["lunch provided", "You don't need to pack a lunch: lunch is included"],
      ["lunch provided", "Do not send lunch"],
      ["water off", "There will be no water on Tuesday"],
      ["water off", "The water will be off on Tuesday"],
      ["child unwell", "Amina did not feel well today"],
      ["child unwell", "Amina wasn’t feeling well today"],
      ["child unwell", "Amina was sick today"],
      ["trip cancelled", "The class trip on Thursday is called off"],
      ["signed form", "Don’t forget the signed slip"],
    ];
    for (const [name, sentence] of same) expect(verdict(name, sentence), `${name}: ${sentence}`).toBe("phrase");
    expect(checkPhrasebook({ ...BOOK, phrases: [{ ...phrase("lunch provided"), ownNo: "(" }] }).join(" ")).toContain("not a pattern");
  });

  it("refuses a phrase that says no when the sentence says no twice", () => {
    const twice: Array<[string, string]> = [
      ["trip cancelled", "The trip is not cancelled"],
      ["no school", "Friday is not a holiday at school"],
      ["no school", "School is not closed on Friday"],
      ["no food before", "Do not skip breakfast before the appointment"],
      ["no food before", "You do not need to fast"],
      ["appointment cancelled", "Your appointment is not cancelled"],
      ["no nuts", "It is not true that there are no nuts"],
    ];
    for (const [name, sentence] of twice) {
      const result = checkMatch(name, sentence, [phrase(name)]);
      expect(result.kind, `${name}: ${sentence}`).toBe("refused");
      expect(result.kind === "refused" && result.problem, sentence).toContain("more than once");
    }
    // Once is what the phrase needs: by a word that flips, or by words that say no themselves.
    for (const [name, sentence] of [
      ["no school", "No school on Friday"],
      ["no school", "School is closed on Thursday because of the holiday"],
      ["no food before", "Please skip breakfast before the appointment"],
      ["no nuts", "Please avoid nuts"],
      ["no nuts", "Nuts are not allowed"],
    ] as const) {
      expect(verdict(name, sentence), `${name}: ${sentence}`).toBe("phrase");
    }
    expect(noWords("The trip is not cancelled")).toEqual({ flips: ["not"], offs: ["cancelled"] });
    expect(noWords("Friday is not a holiday", phrase("no school"))).toEqual({ flips: ["not"], offs: ["holiday"] });
    // Words that hold a "no" and do not say no.
    for (const text of ["Meet at the bus stop", "The trip is free of charge", "No problem"]) expect(saysNo(text), text).toBe(false);
  });

  it("does not use a phrase about what happened for a sentence that looks ahead", () => {
    expect(tenseProblem("Amina will be late on Thursday", phrase("child late"))).toContain("looks ahead");
    expect(tenseProblem("She’ll be late", phrase("child late"))).toContain("looks ahead");
    expect(tenseProblem("Amina was late on Thursday", phrase("child late"))).toBeNull();
    expect(tenseProblem("There will be a trip", phrase("class trip"))).toBeNull();
    expect(verdict("child late", "Amina will be late tomorrow")).toBe("refused");
  });

  it("does not cut a sentence where the cut would lose what a no covers", () => {
    const texts = (note: string) => splitNote(note).map((entry) => entry.text);
    // The "no" before covers the piece after it.
    expect(texts("Do not send a hat and a water bottle.")).toEqual(["Do not send a hat and a water bottle"]);
    expect(texts("Please don’t bring money, a hat or sports kit.")).toEqual(["Please don’t bring money, a hat or sports kit"]);
    expect(texts("Do not send $8 and the signed slip by Tuesday.")).toEqual(["Do not send $8 and the signed slip by Tuesday"]);
    // The "no" after covers the pieces before it.
    expect(texts("A hat and a water bottle are not needed.")).toEqual(["A hat and a water bottle are not needed"]);
    expect(texts("A hat, a water bottle and sports clothes are not needed on Friday.")).toHaveLength(1);
    // A piece with a clause of its own, or its own no, is still cut off.
    expect(texts("Pack a lunch, no nuts.")).toEqual(["Pack a lunch", "no nuts"]);
    expect(texts("No nuts, pack a lunch.")).toEqual(["No nuts", "pack a lunch"]);
    expect(texts("Bring a hat, a water bottle, no nuts.")).toEqual(["Bring a hat", "a water bottle", "no nuts"]);
    expect(texts("No school on Thursday but there is a trip on Friday.")).toEqual(["No school on Thursday", "there is a trip on Friday"]);
    expect(texts("Field trip on Thursday and school is closed on Friday.")).toEqual(["Field trip on Thursday", "school is closed on Friday"]);
    expect(texts("Do not send a hat and bring a water bottle.")).toEqual(["Do not send a hat", "bring a water bottle"]);
  });

  it("sends none of the opposites with the scripted brain", async () => {
    const { rows } = await run(
      "Lunch is not included. Do not send a hat and a water bottle. A hat and a water bottle are not needed. Please don't bring money, a hat or sports kit. The trip is not cancelled.",
    );
    expect(rows).toHaveLength(5);
    expect(rows.map((entry) => entry.status)).toEqual(["held", "held", "held", "held", "held"]);
    expect(assembleNote(rows, "en", TODAY).text).toBe("");
    const called = await run("The class trip on Thursday is called off.");
    expect(assembleNote(called.rows, "en", TODAY).text).toBe("The class trip is cancelled.");
  });
});

describe("safenote: review fixes, words and names", () => {
  it("does not take a short ending for a key word", () => {
    expect(wordsOf("I'll call. I’d like Amina's hat, we've met")).toEqual(["i", "call", "i", "like", "amina", "hat", "we", "met"]);
    expect(candidatesFor("I'll call you tomorrow").map((entry) => entry.name)).not.toContain("child unwell");
    expect(candidatesFor("I'd like to talk about Amina").map((entry) => entry.name)).not.toContain("bring id");
    expect(anchorsHit("Please bring your ID card", phrase("bring id"))).toBe(true);
  });

  it("keeps things in -ing whole, so a doing is not taken for them", () => {
    expect(wordsOf("meeting meetings outing evening")).toEqual(["meeting", "meeting", "outing", "evening"]);
    expect(anchorsHit("Meet at the bus stop at 8 on Monday", phrase("parents meeting"))).toBe(false);
    expect(anchorsHit("Please fill out the form", phrase("class trip"))).toBe(false);
    expect(anchorsHit("Parents meeting on Monday", phrase("parents meeting"))).toBe(true);
    expect(anchorsHit("Class outing on Friday", phrase("class trip"))).toBe(true);
  });

  it("refuses a reply that names more than one answer", () => {
    const lunch = [phrase("pack lunch"), phrase("lunch provided")];
    expect(readMatch("pack lunch, lunch provided", lunch)).toBe("several");
    expect(readMatch("pack lunch = Please send a lunch from home.\nlunch provided = There is no need to send lunch", lunch)).toBe("several");
    expect(readMatch("not pack lunch. none", lunch)).toBe("several");
    expect(readMatch("pack lunch. pack lunch", lunch)).toBe(phrase("pack lunch"));
    // A name inside a longer name is one answer.
    const visits = [phrase("appointment"), phrase("appointment cancelled")];
    expect(readMatch("appointment cancelled", visits)).toBe(phrase("appointment cancelled"));
    expect(readMatch("appointment", visits)).toBe(phrase("appointment"));
    expect(readMatch("appointment, or appointment cancelled", visits)).toBe("several");
    const echoed = checkMatch("pack lunch, lunch provided", "Pack a lunch", lunch);
    expect(echoed).toMatchObject({ kind: "refused" });
    expect(echoed.kind === "refused" && echoed.problem).toContain("more than one answer");
  });

  it("holds the sentence back when the model echoes the list", async () => {
    const echo: ScriptedBrain = {
      task: (request) => (request.input as { candidates: Array<{ name: string }> }).candidates.map((entry) => entry.name).join(", "),
    };
    const row = await checkPart(scripted(echo), part("Lunch is provided, pack a snack"));
    expect(row.status).toBe("held");
    expect(row.trail.map((step) => step.verdict)).toEqual(["refused", "refused"]);
  });
});

describe("safenote: review fixes, days", () => {
  const late = phrase("child late");

  it("reads yesterday and last Thursday, and no date in \"2 may come\"", () => {
    expect(findDetails("Amina fell yesterday").days).toMatchObject([{ ref: { type: "offset", days: -1 }, text: "yesterday" }]);
    expect(findDetails("late last Thursday").days).toMatchObject([{ ref: { type: "weekday", weekday: 4 }, last: true, next: false, text: "last Thursday" }]);
    expect(findDetails("Only 2 may come to the meeting").days).toEqual([]);
    expect(findDetails("Only 2 may come to the meeting").numbers).toMatchObject([{ value: 2 }]);
    expect(findDetails("on 2 May at 9").days).toMatchObject([{ ref: { type: "date", month: 5, day: 2 } }]);
  });

  it("counts a day backwards for a phrase that tells what happened", () => {
    const day = (sentence: string) => checkSlots({ day: findDetails(sentence).days[0]!.text }, sentence, late).values.day!;
    // Before the fix this was Thursday 24 December: a day that had not come yet.
    expect(resolveDay(day("Your child was late on Thursday"), TODAY)).toBe("2026-12-17");
    expect(resolveDay(day("Amina was late last Thursday"), TODAY)).toBe("2026-12-17");
    expect(resolveDay(day("Amina was late yesterday"), TODAY)).toBe("2026-12-18");
    expect(resolveDay(day("Amina was late today"), TODAY)).toBe("2026-12-19");
    expect(resolveDay(day("Amina was late on Saturday"), TODAY)).toBe("2026-12-12");
    expect(resolveDay(day("Amina was late on 24 December"), TODAY)).toBe("2025-12-24");
    expect(resolveDay(day("Amina was late on 18 December"), TODAY)).toBe("2026-12-18");
    expect(resolveDay(day("Amina was late on 29 February"), TODAY)).toBe("2024-02-29");
    expect(resolveDay(day("Amina was late on Monday"), "2027-01-02")).toBe("2026-12-28");
    // The sender is told how the day was read.
    expect(dayNotes(day("Your child was late on Thursday"), TODAY)).toEqual([
      'The phrase tells what happened, so "Thursday" is read as the last one: Thursday, December 17.',
    ]);
    expect(dayNotes(day("Amina was late last Thursday"), TODAY)).toEqual([]);
    expect(dayNotes(day("Amina was late on Saturday"), TODAY).join(" ")).toContain("last week's");
    expect(dayNotes(day("Amina was late on 24 December"), TODAY).join(" ")).toContain("has not come yet this year: read as 2025");
    // A phrase about a coming day still counts forwards.
    expect(resolveDay(checkSlots({ day: "thursday" }, "No school on Thursday", phrase("no school")).values.day!, TODAY)).toBe("2026-12-24");
    expect(dayNotes(dayOf("on 1 January 2020"), TODAY).join(" ")).toContain("has already passed");
    // A written year wins over the phrase's tense, and the sender is told when the two disagree.
    const ahead = day("Amina was late on 24 December 2027");
    expect(resolveDay(ahead, TODAY)).toBe("2027-12-24");
    expect(dayNotes(ahead, TODAY).join(" ")).toContain("has not come yet");
  });

  it("does not put a day that has passed into a phrase about a coming day, nor the other way round", () => {
    const trip = phrase("class trip");
    expect(dayProblem(dayOf("last Thursday"), "There was a class trip last Thursday", trip)).toContain("has passed");
    expect(dayProblem(dayOf("yesterday"), "No school yesterday", phrase("no school"))).toContain("has passed");
    expect(dayProblem(dayOf("tomorrow"), "Amina fell, she can rest tomorrow", phrase("child hurt"))).toContain("has not come yet");
    expect(dayProblem(dayOf("next Thursday"), "late next Thursday", late)).toContain("has not come yet");
    expect(dayProblem(dayOf("this Thursday"), "Field trip this Thursday", trip)).toBeNull();
    // A required day: the phrase is stopped, without a model call when no other day is there.
    expect(slotPlan(trip, "There was a class trip last Thursday")).toMatchObject({ kind: "missing", slot: "day" });
    expect(() => checkSlots({ day: "thursday" }, "There was a trip last Thursday and one more this Friday", trip)).toThrow(/has passed/);
    expect(checkSlots({ day: "friday" }, "There was a trip last Thursday and one more this Friday", trip).values.day?.text).toBe("Friday");
    // An optional day: left out, and the sender is told why.
    const form = checkSlots({ day: "last Tuesday" }, "Please sign the slip I sent last Tuesday", phrase("signed form"));
    expect(form.values.day).toBeUndefined();
    expect(leftOut("Please sign the slip I sent last Tuesday", form.values, phrase("signed form"))).toEqual([
      'Left out: "last Tuesday". "last Tuesday" has passed, and the phrase "signed form" tells of a coming day.',
    ]);
  });

  it("does not turn a last day into the day itself", () => {
    const form = (sentence: string) => saidDayForm(sentence, dayOf(sentence));
    expect(form("No school until Thursday")).toBe("by");
    expect(form("Send it by next Thursday")).toBe("by");
    expect(form("The slip is due on Friday")).toBe("by");
    expect(form("Trip on Thursday")).toBe("on");
    expect(form("Trip this Thursday")).toBeNull();
    // "by Thursday" is not "on Thursday": before the fix this became "There is a class trip on Thursday".
    const due = "Trip forms are due by Thursday";
    expect(slotPlan(phrase("class trip"), due)).toMatchObject({ kind: "missing", slot: "day" });
    expect(() => checkSlots({ place: null, day: "thursday" }, due, phrase("class trip"))).toThrow(/as a last day/);
    expect(() => checkSlots({ day: "thursday" }, "No school until Thursday", phrase("no school"))).toThrow(/as a last day/);
    // The other way round is weaker, not wrong: accepted, and the sender is told.
    const rent = "Please pay the rent on Friday";
    const row: Row = {
      part: part(rent),
      status: "sent",
      phrase: phrase("rent due"),
      values: checkSlots({ day: "friday" }, rent, phrase("rent due")).values,
      warnings: [],
      trail: [],
    };
    expect(rowNotes(row, [row], TODAY).warnings).toEqual(['The sentence says "on Friday", and the phrase says "by". Check the English line.']);
  });

  it("offers a day from the other half only where it means the same", () => {
    const row = (id: number, sentence: string, name: string, form: Record<string, unknown>): Row => ({
      part: { id, text: sentence, sentence: 0, of: 2 },
      status: "sent",
      phrase: phrase(name),
      values: slotsOf(phrase(name)).length ? checkSlots(form, sentence, phrase(name)).values : {},
      warnings: [],
      trail: [],
    });
    // "by Tuesday" is not offered to a phrase that says "on".
    const kit = [row(1, "Bring sports kit", "sports clothes", { day: null }), row(2, "the signed slip by Tuesday", "signed form", { day: "tuesday" })];
    expect(rowNotes(kit[0]!, kit, TODAY).offers).toEqual([]);
    expect(shareDetail(kit, 1, "day")).toEqual(kit);
    // A coming day is not offered to a phrase about what happened.
    const mixed = [row(1, "Amina was sick", "child unwell", { day: null }), row(2, "no school on Friday", "no school", { day: "friday" })];
    expect(rowNotes(mixed[0]!, mixed, TODAY).offers).toEqual([]);
  });

  it("runs sentences about what happened to the right dates with the scripted brain", async () => {
    const { rows } = await run("Your child was late on Thursday. Amina fell yesterday. There was a class trip last Thursday.");
    expect(assembleNote(rows, "en", TODAY).text).toBe(
      ["Your child arrived late at school on Thursday, December 17.", "Your child was slightly hurt at school on Friday, December 18."].join("\n"),
    );
    expect(rows[2]).toMatchObject({ status: "held" });
    expect(rows[2]!.status === "held" && rows[2]!.reason).toContain("has passed");
    // Held without a second call: code knew before asking for the details.
    expect(rows[2]!.trail).toHaveLength(1);
    const may = await run("Only 2 may come to the meeting on Monday.");
    expect(assembleNote(may.rows, "en", TODAY).text).toContain("on Monday, December 21");
    expect(sent(may.rows[0]!).warnings.join(" ")).toContain('Left out: "2"');
  });
});

describe("safenote: review fixes, places and fallbacks", () => {
  const hall = PLACES.find((place) => place.id === "school-hall")!;
  const meeting = phrase("parents meeting");

  it("takes a place only when the sentence names that place", () => {
    expect(namedCue("Parents meeting in the school hall", hall)).toBe("school hall");
    expect(namedCue("Parents meeting in the hall", hall)).toBe("hall");
    expect(namedCue("Parents meeting in the auditorium", hall)).toBe("auditorium");
    // Another word in front makes it another place.
    expect(namedCue("Parents meeting in the town hall", hall)).toBeNull();
    expect(namedCue("Trip to the car park", PLACES.find((place) => place.id === "city-park")!)).toBeNull();
    const town = "Parents meeting on Monday in the town hall";
    // Before the fix both of these put "in the school hall" into the note.
    expect(() => checkSlots({ day: "monday", time: null, place: "town hall" }, town, meeting)).toThrow(/not on the list of places/);
    expect(() => checkSlots({ day: "monday", time: null, place: "school hall" }, town, meeting)).toThrow(/does not name the school hall/);
    const second = checkSlots({ day: "monday", time: null, place: "school hall" }, town, meeting, { strict: false });
    expect(second.values.place).toBeUndefined();
    expect(second.unconfirmed).toMatchObject([{ slot: "place" }]);
    // The model's value is a name from the list and nothing more.
    expect(() => checkSlots({ day: "monday", place: "school hall XYZZY" }, "Parents meeting on Monday in the school hall", meeting)).toThrow(
      /not on the list of places/,
    );
    expect(checkSlots({ day: "monday", place: "in the School Hall." }, "Parents meeting on Monday in the school hall", meeting).values.place).toBe(hall);
  });

  it("tells the sender when a short word was read as a longer place name", () => {
    const sentence = "Parents meeting on Monday in the hall";
    const row: Row = {
      part: part(sentence),
      status: "sent",
      phrase: meeting,
      values: checkSlots({ day: "monday", time: null, place: "hall" }, sentence, meeting).values,
      warnings: [],
      trail: [],
    };
    expect(rowNotes(row, [row], TODAY).warnings).toEqual(['The sentence says "hall": read as the school hall. If it is another hall, rephrase.']);
    const full = "Parents meeting on Monday in the school hall";
    const exact: Row = { ...row, part: part(full), values: checkSlots({ day: "monday", place: "school hall" }, full, meeting).values };
    expect(rowNotes(exact, [exact], TODAY).warnings).toEqual([]);
  });

  it("does not drop a place without a word", () => {
    const trip = phrase("class trip");
    const museum = "Field trip to the Science Museum this Thursday";
    // A place on the list that the model left empty is asked for once more, then reported.
    expect(() => checkSlots({ place: null, day: "thursday" }, museum, trip)).toThrow(/gives a place \("science museum"\)/);
    const second = checkSlots({ place: null, day: "thursday" }, museum, trip, { strict: false });
    expect(leftOut(museum, second.values, trip)).toEqual(['Left out: "science museum". It was not confirmed as the phrase\'s place.']);
    // A place that is not on the list, which the model did not mention either.
    const aquarium = "Trip to the Aquarium on Thursday";
    expect(unlistedPlace(aquarium)).toBe("to the Aquarium");
    const quiet = checkSlots({ place: null, day: "thursday" }, aquarium, trip);
    expect(leftOut(aquarium, quiet.values, trip)).toEqual([
      'Left out: "to the Aquarium" looks like a place. A note can only name a place from the phrasebook\'s list.',
    ]);
    // Not places: a time of day, and nothing after "the" but a day.
    expect(unlistedPlace("Parents meeting on Monday at 6 pm in the evening")).toBeNull();
    expect(unlistedPlace("Trip on the last Friday of term")).toBeNull();
    // Said once, not twice, when the model named the place itself.
    expect(leftOut(aquarium, quiet.values, trip, ["place"])).toEqual([]);
  });

  it("sends a phrase bare when only optional details could not be read, and says so", async () => {
    const mute: ScriptedBrain = { task: (request) => (request.task === "match" ? "signed form" : "I cannot fill forms.") };
    const row = sent(await checkPart(scripted(mute), part("Please return the signed slip by Tuesday")));
    expect(plain(renderPhrase(row.phrase, "en", row.values, TODAY))).toBe("Please sign the form and send it back.");
    expect(row.warnings).toEqual([
      "Code could not read the model's form twice, so the phrase is sent without details.",
      'Left out: "Tuesday". It was not confirmed as the phrase\'s day.',
    ]);
    // A phrase with a required detail is held, and the reason names the detail.
    const held = await checkPart(scripted({ task: (request) => (request.task === "match" ? "no school" : "nope") }), part("No school on Friday"));
    expect(held).toMatchObject({ status: "held" });
    expect(held.status === "held" && held.reason).toContain("cannot be sent without its day");
  });

  it("flags a meeting at 9 and reports the town hall with the scripted brain", async () => {
    const { rows } = await run("Parents meeting on Monday at 9 in the town hall. I'll call you tomorrow. We received your $8.");
    const row = sent(rows[0]!);
    expect(plain(renderPhrase(row.phrase, "en", row.values, TODAY))).toMatch(/^There is a parents' meeting on Monday, December 21 at 9:00\sAM\.$/);
    const notes = rowNotes(row, rows, TODAY).warnings.join(" ");
    expect(notes).toContain('the model read the place as "town hall"');
    expect(notes).toContain('"9" has no am or pm');
    // The writer speaking of what they will do, or of what happened, asks the family for nothing.
    expect(rows[1]).toMatchObject({ status: "held" });
    expect(rows[2]).toMatchObject({ status: "held" });
  });

  it("holds typed sentences that only share a word with a phrase", async () => {
    // "Meet" is not a "meeting", a late arrival that has not happened is not one that has,
    // and a no that is denied is not a no.
    const { rows } = await run(
      "Meet at the bus stop at 8 on Monday. Amina will be late on Thursday. Friday is not a holiday. The water will not be turned off on Thursday. Amina is not sick anymore.",
    );
    expect(rows.map((entry) => entry.status)).toEqual(["held", "held", "held", "held", "held"]);
    expect(assembleNote(rows, "he", TODAY).text).toBe("");
  });
});

describe("safenote: review fixes, a part of a longer sentence", () => {
  it("shows the model the whole sentence with a part of it", () => {
    const parts = splitNote("Dana lost her hat and her water bottle. Pack a lunch.");
    expect(parts.map((entry) => [entry.text, entry.whole])).toEqual([
      ["Dana lost her hat", "Dana lost her hat and her water bottle"],
      ["her water bottle", "Dana lost her hat and her water bottle"],
      ["Pack a lunch", undefined],
    ]);
    const prompt = matchPrompt(parts[1]!.text, candidatesFor(parts[1]!.text), parts[1]!.whole);
    expect(prompt).toContain('Sentence: "her water bottle"\nIt is one part of this longer sentence: "Dana lost her hat and her water bottle"');
    expect(matchPrompt("Pack a lunch", candidatesFor("Pack a lunch"))).not.toContain("longer sentence");
    // A very long sentence is cut short in the prompt: the request stays small.
    const long = `Bring a hat, ${"a very warm coat and ".repeat(40)}a water bottle`;
    const last = splitNote(long).at(-1)!;
    expect(estimateTokens(`${MATCH_SYSTEM}\n${matchPrompt(last.text, candidatesFor(last.text), last.whole)}`)).toBeLessThan(300);
  });

  it("does not ask for a thing because half a sentence names it", async () => {
    // Before the fix, "her water bottle" on its own became "Please send a water bottle."
    const lost = await run("Dana lost her hat and her water bottle.");
    expect(lost.rows.map((entry) => entry.status)).toEqual(["held", "held"]);
    expect(lost.calls[1]!.prompt).toContain("It is one part of this longer sentence");
    // A part with a request of its own is still read as one.
    const kit = await run("Amina forgot her kit, please send sports clothes on Monday.");
    expect(kit.rows.map((entry) => (entry.status === "sent" ? entry.phrase.name : "held"))).toEqual(["held", "sports clothes"]);
    const bring = await run("Bring a hat, a water bottle and sports clothes on Friday.");
    expect(bring.rows.map((entry) => (entry.status === "sent" ? entry.phrase.name : "held"))).toEqual(["hat", "water bottle", "sports clothes"]);
  });

  it("still checks the part alone, whatever the whole sentence holds", async () => {
    // A model that answers for the other half is refused: the key words must be in the part itself.
    const other: ScriptedBrain = { task: (request) => (request.task === "match" ? "hat" : "{}") };
    const rows = await checkNote(scripted(other), splitNote("Bring a hat and a water bottle."));
    expect(rows.map((entry) => (entry.status === "sent" ? entry.phrase.name : "held"))).toEqual(["hat", "held"]);
    expect(rows[1]!.trail.every((step) => step.verdict === "refused")).toBe(true);
  });
});

describe("safenote: the sender approves every line before anything is copied", () => {
  const NOTE = FIRST_SAMPLE.text;
  const state = (note: string, more: Partial<CopyState> = {}): CopyState => ({ note, unchecked: 0, ...more });
  const approveAll = (lines: readonly NoteLine[], note: string): Approvals =>
    lines.reduce((approvals, line) => setApproval(approvals, note, line, true), NO_APPROVALS);

  it("builds what a line says in code, from the phrase and its filled slots", async () => {
    const { rows } = await run(NOTE);
    const lines = assembleNote(rows, "he", TODAY).lines;
    expect(lines.map(backRendering)).toEqual([
      "This line says: There is a class trip to the science museum on Thursday, December 24.",
      "This line says: Please send $8.",
      "This line says: Please sign the form and send it back by Tuesday, December 22.",
      "This line says: Please send a lunch from home.",
      "This line says: Please do not send food that contains nuts.",
    ]);
    expect(lines.map((line) => line.said)).toEqual([
      "Field trip to the Science Museum this Thursday",
      "Please send $8",
      "the signed slip by Tuesday",
      "Pack a lunch",
      "no nuts",
    ]);
    // The same phrasebook entry and the same values as the family's line, in every language.
    for (const lang of LANGS) {
      const other = assembleNote(rows, lang.id, TODAY).lines;
      expect(other.map(backRendering)).toEqual(lines.map(backRendering));
      for (const line of other) {
        const row = sent(rows[line.partId - 1]!);
        expect(line.phrase).toBe(row.phrase);
        expect(plain(line.english)).toBe(plain(renderPhrase(row.phrase, "en", row.values, TODAY)));
        expect(plain(line.target)).toBe(plain(renderPhrase(row.phrase, lang.id, row.values, TODAY)));
      }
    }
  });

  it("keeps Copy off until the sender has approved every line", async () => {
    const { rows } = await run(NOTE);
    const note = assembleNote(rows, "he", TODAY);
    const lines = note.lines;
    const here = state(NOTE);
    expect(copyGate(lines, NO_APPROVALS, here)).toMatchObject({ open: false, approved: 0, total: 5, pending: [1, 2, 3, 4, 5] });
    expect(copyText(lines, NO_APPROVALS, here)).toBeNull();

    let approvals = NO_APPROVALS;
    for (const line of lines.slice(0, 4)) {
      approvals = setApproval(approvals, NOTE, line, true);
      expect(isApproved(approvals, NOTE, line)).toBe(true);
      expect(copyText(lines, approvals, here)).toBeNull();
    }
    expect(copyGate(lines, approvals, here)).toEqual({
      open: false,
      approved: 4,
      total: 5,
      pending: [5],
      why: "You approved 4 of 5 lines. Copy stays off until you approve every line.",
    });

    approvals = setApproval(approvals, NOTE, lines[4]!, true);
    expect(copyGate(lines, approvals, here)).toEqual({ open: true, approved: 5, total: 5, pending: [], why: "You approved all 5 lines." });
    expect(copyText(lines, approvals, here)).toBe(`${COPY_MARK}\n${note.text}`);
    expect(note.text.split("\n")).toHaveLength(5);

    // One tick taken back closes it again.
    const back = setApproval(approvals, NOTE, lines[2]!, false);
    expect(copyGate(lines, back, here)).toMatchObject({ open: false, approved: 4, pending: [3] });
    expect(copyText(lines, back, here)).toBeNull();

    // The tick is for what the line says, so it holds in each language of the phrasebook.
    for (const lang of LANGS) {
      const other = assembleNote(rows, lang.id, TODAY);
      expect(copyText(other.lines, approvals, here)).toBe(`${COPY_MARK}\n${other.text}`);
    }
  });

  it("clears the approvals when the note is edited", async () => {
    const { rows } = await run(NOTE);
    const lines = assembleNote(rows, "ar", TODAY).lines;
    const approvals = approveAll(lines, NOTE);
    expect(copyGate(lines, approvals, state(NOTE)).open).toBe(true);

    // One more sentence in the note: even the very same lines count as not approved.
    const edited = `${NOTE} Thank you.`;
    expect(lines.some((line) => isApproved(approvals, edited, line))).toBe(false);
    expect(copyGate(lines, approvals, state(edited))).toMatchObject({ open: false, approved: 0, pending: [1, 2, 3, 4, 5] });
    expect(copyText(lines, approvals, state(edited))).toBeNull();

    // A tick given after the edit starts from nothing: the old ticks do not come back with it.
    const again = setApproval(approvals, edited, lines[0]!, true);
    expect(again.note).toBe(edited);
    expect([...again.keys]).toEqual([approvalKey(lines[0]!)]);
    expect(copyGate(lines, again, state(edited))).toMatchObject({ open: false, approved: 1, pending: [2, 3, 4, 5] });
    // Taking the edit back does not bring them back either.
    expect(copyGate(lines, again, state(NOTE))).toMatchObject({ open: false, approved: 0 });
  });

  it("asks for the tick again when what a line says changes", async () => {
    const { rows } = await run(NOTE);
    const lines = assembleNote(rows, "ru", TODAY).lines;
    const approvals = approveAll(lines, NOTE);

    // Another "today": the two lines with a date say something else now.
    const later = assembleNote(rows, "ru", "2026-12-26").lines;
    expect(backRendering(later[0]!)).toBe("This line says: There is a class trip to the science museum on Thursday, December 31.");
    expect(copyGate(later, approvals, state(NOTE))).toMatchObject({ open: false, approved: 3, pending: [1, 3] });
    expect(copyText(later, approvals, state(NOTE))).toBeNull();

    // The sender takes "Tuesday" over for the money: that line says more than what was approved.
    const shared = assembleNote(shareDetail(rows, 2, "day"), "ru", TODAY).lines;
    expect(backRendering(shared[1]!)).toBe("This line says: Please send $8 by Tuesday, December 22.");
    expect(copyGate(shared, approvals, state(NOTE))).toMatchObject({ open: false, pending: [2] });

    // Another phrase for the same sentence is another line, and so is the same phrase for other words.
    const swapped = lines.map((line) => (line.partId === 4 ? { ...line, phrase: phrase("lunch provided") } : line));
    expect(copyGate(swapped, approvals, state(NOTE))).toMatchObject({ open: false, pending: [4] });
    const reworded = lines.map((line) => (line.partId === 5 ? { ...line, said: "nuts are fine" } : line));
    expect(copyGate(reworded, approvals, state(NOTE))).toMatchObject({ open: false, pending: [5] });
  });

  it("keeps Copy off while the note is being checked, was not checked whole, or has no line", async () => {
    const { rows } = await run(NOTE);
    const lines = assembleNote(rows, "he", TODAY).lines;
    const approvals = approveAll(lines, NOTE);
    expect(copyGate(lines, approvals, state(NOTE, { busy: true }))).toMatchObject({ open: false, why: "The note is still being checked." });
    expect(copyText(lines, approvals, state(NOTE, { busy: true }))).toBeNull();
    expect(copyGate(lines, approvals, state(NOTE, { unchecked: 1 }))).toMatchObject({
      open: false,
      approved: 5,
      why: "1 part of the note has not been checked. Copy stays off until the whole note is checked.",
    });
    expect(copyText(lines, approvals, state(NOTE, { unchecked: 3 }))).toBeNull();
    expect(copyGate([], approvals, state(NOTE))).toMatchObject({ open: false, total: 0, why: "There is no line to copy." });
    expect(copyText([], NO_APPROVALS, state(""))).toBeNull();

    // A model that answers nonsense leaves only held sentences: nothing to approve, nothing to copy.
    const nonsense = await run(NOTE, { task: () => "As an AI model, I would say yes!" });
    expect(copyText(assembleNote(nonsense.rows, "he", TODAY).lines, NO_APPROVALS, state(NOTE))).toBeNull();
  });
});

describe("safenote: a slot needs no agreement with the words around it", () => {
  const TARGETS: Lang[] = ["he", "ar", "ru"];
  // Every sixth day of a year: each weekday and each month comes up, with and without a year.
  const DAYS = Array.from({ length: 61 }, (_, at) => addDays("2026-12-20", at * 6));

  it("has four kinds of slot, and none for a name or a counted thing", () => {
    const kinds = new Set<string>();
    for (const entry of PHRASES) {
      for (const lang of ALL_LANGS) {
        for (const piece of parseTemplate(entry.text[lang])) if (piece.kind === "slot") kinds.add(`${piece.slot}.${piece.form}`);
      }
    }
    expect([...kinds].sort()).toEqual(["amount.", "day.by", "day.on", "place.at", "place.to", "time.at", "time.by"]);
    expect(() => parseTemplate("Dear parents of {name},")).toThrow(/Unknown slot/);
    expect(() => parseTemplate("Please send {count} photos.")).toThrow(/Unknown slot/);
    // The lines about one child say "your child": no name, and no slot but the day.
    for (const name of ["child unwell", "child hurt", "child did well", "child late"]) {
      expect(phrase(name).text.en).toMatch(/^Your child /);
      expect(slotsOf(phrase(name))).toEqual([{ slot: "day", required: false }]);
    }
  });

  it("refuses a slot that is glued to a word", () => {
    const pickUp = phrase("pick up");
    const glued = (lang: AnyLang, text: string) =>
      checkPhrasebook({ ...BOOK, phrases: [{ ...pickUp, text: { ...pickUp.text, [lang]: text } }] }).join(" ");
    // A Hebrew "at" stuck to the time as a prefix, a Russian word stuck after the day, two slots in a row.
    expect(glued("he", "נא לאסוף את הילדים ב{time.at}[ {day.on}].")).toContain("joins a slot to a word in he");
    expect(glued("ru", "Пожалуйста, заберите детей {time.at}[ {day.on}]числа.")).toContain("joins a slot to a word in ru");
    expect(glued("ar", "الرجاء استلام الأطفال {time.at}[{day.on}].")).toContain("joins a slot to a word in ar");
    expect(glued("en", pickUp.text.en)).toBe("");
    expect(checkPhrasebook().join(" ")).not.toContain("joins a slot");
  });

  it("writes money as digits and a sign that does not change with the number", () => {
    const amounts = [1, 2, 3, 4, 5, 8, 11, 21, 22, 100, 101, 1000, 8.5];
    for (const lang of TARGETS) {
      for (const currency of ["USD", "ILS", "EUR", "GBP"] as const) {
        const signs = new Set(amounts.map((value) => formatMoney(lang, { value, currency }).replace(/[\d.,\s]/g, "")));
        expect([...signs], `${lang} ${currency}`).toHaveLength(1);
        // A sign, not a word of the language that would have to agree with the number.
        expect([...signs][0]).not.toMatch(/[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Cyrillic}]/u);
        expect(formatMoney(lang, { value: 8, currency })).toMatch(/8/);
      }
    }
  });

  it("puts the same fixed word before every date and every time", () => {
    for (const lang of TARGETS) {
      for (const form of ["on", "by"]) {
        const leads = new Set(
          DAYS.map((iso) => {
            const said = dayPhrase(lang, form, iso, TODAY);
            const date = formatDate(lang, iso, TODAY);
            expect(said.endsWith(date), `${lang} ${form} ${iso}`).toBe(true);
            return said.slice(0, said.length - date.length);
          }),
        );
        expect([...leads], `${lang} day.${form}`).toHaveLength(1);
      }
      for (const form of ["at", "by"]) {
        const leads = new Set(
          Array.from({ length: 32 }, (_, at) => at * 45).map((minutes) => {
            const said = timePhrase(lang, form, minutes);
            const time = formatClock(lang, minutes);
            expect(said.endsWith(time), `${lang} ${form} ${minutes}`).toBe(true);
            return said.slice(0, said.length - time.length);
          }),
        );
        expect([...leads], `${lang} time.${form}`).toHaveLength(1);
      }
    }
    // Russian: day and month first, the weekday in brackets, so no little word has to bend it.
    for (const iso of DAYS) expect(formatDate("ru", iso, TODAY), iso).toMatch(/^\d{1,2} \p{L}+(?: \d{4})? \(\p{L}+\)$/u);
    expect(new Set(DAYS.map((iso) => weekdayOf(iso))).size).toBe(7);
    expect(new Set(DAYS.map((iso) => iso.slice(5, 7))).size).toBe(12);
  });

  it("takes a place from the list only, in the form written out for each language", () => {
    const day = dayOf("on Thursday");
    for (const place of PLACES) {
      for (const lang of ALL_LANGS) {
        const trip = renderPhrase(phrase("class trip"), lang, { place, day }, TODAY);
        expect(trip.find((segment) => segment.by === "place")?.text, `${place.id} ${lang}`).toBe(place.to[lang]);
        const meeting = renderPhrase(phrase("parents meeting"), lang, { place, day }, TODAY);
        expect(meeting.find((segment) => segment.by === "place")?.text, `${place.id} ${lang}`).toBe(place.at[lang]);
      }
    }
    const sentence = "Field trip to the aquarium on Thursday";
    expect(() => checkSlots({ place: "aquarium", day: "thursday" }, sentence, phrase("class trip"))).toThrow(/not on the list/);
  });
});

describe("safenote: what the page says", () => {
  it("shows the warning above everything, and its short form next to the Copy button", async () => {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { EngineProvider } = await import("../../demos/kit/EngineContext.js");
    const { default: Demo } = await import("../../demos/safenote/index.js");
    const { CopyBar, NoteLines, Phone } = await import("../../demos/safenote/parts.js");

    expect(DEMO_WARNING).toBe(
      "Demo phrasebook. The Hebrew, Arabic and Russian lines were not reviewed by a native speaker. Do not send them to real families.",
    );
    const first = renderToStaticMarkup(createElement(EngineProvider, null, createElement(Demo)));
    expect(first).toContain(DEMO_WARNING);
    expect(first.indexOf(DEMO_WARNING)).toBeLessThan(first.indexOf("1. The sender writes"));
    // No line yet, so no Copy button yet.
    expect(first).not.toContain("Copy the");

    const note = FIRST_SAMPLE.text;
    const { rows } = await run(note);
    const lines = assembleNote(rows, "he", TODAY).lines;
    const state: CopyState = { note, unchecked: 0 };
    const bar = (approvals: Approvals) =>
      renderToStaticMarkup(createElement(CopyBar, { lang: "he", gate: copyGate(lines, approvals, state), copied: null, onCopy: () => undefined }));
    const closed = bar(NO_APPROVALS);
    expect(closed).toContain('disabled=""');
    expect(closed).toContain("Hebrew");
    expect(closed).toContain(DEMO_WARNING_SHORT);
    expect(closed).toContain("You approved 0 of 5 lines. Copy stays off until you approve every line.");
    const all = lines.reduce((approvals, line) => setApproval(approvals, note, line, true), NO_APPROVALS);
    const open = bar(all);
    expect(open).not.toContain('disabled=""');
    expect(open).toContain(DEMO_WARNING_SHORT);

    // Each line: what it says, what the sender wrote, and a tick.
    const view = renderToStaticMarkup(
      createElement(NoteLines, { lang: "he", lines, held: [], waiting: 0, approved: (line: NoteLine) => line.partId === 1, onApprove: () => undefined }),
    );
    expect(view.match(/This line says:/g)).toHaveLength(5);
    expect(view.match(/You wrote:/g)).toHaveLength(5);
    expect(view.match(/type="checkbox"/g)).toHaveLength(5);
    expect(view.match(/checked=""/g)).toHaveLength(1);
    expect(view).toContain("There is a class trip");

    // The phone preview waits for the same gate.
    const phone = (approved: boolean) =>
      renderToStaticMarkup(
        createElement(Phone, { lang: "he", lines, offered: repliesFor(rows), taps: [], approved, onTap: () => undefined, onClear: () => undefined }),
      );
    expect(phone(false)).toContain("approved every line");
    expect(phone(false)).not.toContain("נא לשלוח");
    expect(phone(true)).toContain("נא לשלוח");
  });

  it("claims no more in its meta texts than the search for prior art found", async () => {
    const { meta } = await import("../../demos/safenote/meta.js");
    expect(meta).toMatchObject({ slug: "safenote", title: "SafeNote", audience: "access", icon: "Languages", status: "works" });
    expect(meta.tagline).toContain("can only say phrases that are in its phrasebook");
    expect(meta.tagline).toContain("held back and shown to the sender in English");
    expect(meta.newHere).toContain("BabelDr");
    expect(meta.newHere).toContain("TalkingPoints");
    expect(meta.newHere).toContain("browser tab");
    expect(meta.newHere).toContain("We found no");
    expect(meta.whyLocal).toContain("Your own server");
    // Nothing here was run against a real model, and the page says so where it speaks of one.
    expect(meta.whyLocal).toContain("was not run against a real model");
    expect(meta.newHere).toContain("a mainstream product");
    expect(meta.newHere).not.toContain("the mainstream product");
    // The tagline names what code fills in: a date or an amount is not "in the phrasebook".
    expect(meta.tagline).toContain("a date, a time, an amount or a listed place that code fills in");
    expect(meta.codeJob).toContain("dropped without a mark");
    for (const text of [meta.tagline, meta.modelJob, meta.codeJob, meta.whyLocal, meta.newHere, DEMO_WARNING, DEMO_WARNING_SHORT]) {
      expect(text).not.toMatch(/[\u2013\u2014]/);
      expect(text).not.toMatch(/\b(?:nobody|does not exist|the first|revolutionary|is new|guarantee[sd]?|never|always)\b/i);
    }
  });
});

describe("safenote: audit fixes", () => {
  const state = (note: string, more: Partial<CopyState> = {}): CopyState => ({ note, unchecked: 0, ...more });

  it("reports a listed place that the line does not say, also for a phrase that cannot hold a place", async () => {
    // Before the fix this line said "at school" and the health clinic went without a word.
    const jab = phrase("vaccination day");
    const clinic = "Vaccinations at the health clinic on Monday";
    const values = checkSlots({ day: "monday" }, clinic, jab).values;
    expect(plain(renderPhrase(jab, "en", values, TODAY))).toBe("Vaccinations will be given at school on Monday, December 21.");
    expect(leftOut(clinic, values, jab)).toEqual(['Left out: "health clinic". The phrase "vaccination day" does not name a place.']);
    // A word the phrase's own wording has is not left out.
    expect(leftOut("Please return the library books", {}, phrase("library books"))).toEqual([]);
    expect(leftOut("No school on Thursday", checkSlots({ day: "thursday" }, "No school on Thursday", phrase("no school")).values, phrase("no school"))).toEqual([]);
    // A second place, for a phrase that holds one.
    const trip = phrase("class trip");
    const two = "Trip to the zoo and the library on Thursday";
    const zoo = checkSlots({ place: "zoo", day: "thursday" }, two, trip).values;
    expect(zoo.place?.id).toBe("zoo");
    expect(leftOut(two, zoo, trip)).toEqual(['Left out: "library". The phrase holds one place only.']);
    // Two listed places and none confirmed: both are named, and no guess is added.
    const none = checkSlots({ place: null, day: "thursday" }, two, trip, { strict: false }).values;
    expect(leftOut(two, none, trip)).toEqual([
      'Left out: "zoo". It was not confirmed as the phrase\'s place.',
      'Left out: "library". It was not confirmed as the phrase\'s place.',
    ]);
    // Another hall is not the school hall, so there is nothing on the list to report.
    expect(leftOut("Class photos in the town hall", {}, phrase("class photos"))).toEqual([]);

    // The whole way, with the scripted stand-in: the note has no zoo, and the sender is told.
    const { rows } = await run("Pick up at 3 at the zoo. Sports kit for the pool on Monday.");
    expect(plain(renderPhrase(sent(rows[0]!).phrase, "en", sent(rows[0]!).values, TODAY))).toMatch(/^Please pick up the children at 3:00\sPM\.$/);
    expect(sent(rows[0]!).warnings).toEqual(['Left out: "zoo". The phrase "pick up" does not name a place.']);
    expect(sent(rows[1]!).warnings).toEqual(['Left out: "pool". The phrase "sports clothes" does not name a place.']);
    // The bundled samples get no new note from this.
    for (const sample of SAMPLES) {
      const done = await run(sample.text);
      expect(done.rows.flatMap((row) => (row.status === "sent" ? row.warnings : [])).join(" "), sample.id).not.toContain("does not name a place");
    }
  });

  it("keeps Copy off for a count of unchecked parts that makes no sense", async () => {
    const note = FIRST_SAMPLE.text;
    const { rows } = await run(note);
    const lines = assembleNote(rows, "he", TODAY).lines;
    const all = lines.reduce((approvals, line) => setApproval(approvals, note, line, true), NO_APPROVALS);
    expect(copyGate(lines, all, state(note)).open).toBe(true);
    for (const unchecked of [-1, Number.NaN, 0.5]) {
      expect(copyGate(lines, all, state(note, { unchecked })).open, String(unchecked)).toBe(false);
      expect(copyText(lines, all, state(note, { unchecked })), String(unchecked)).toBeNull();
    }
    // A change of one space is an edit: every tick is gone.
    expect(copyGate(lines, all, state(`${note} `))).toMatchObject({ open: false, approved: 0 });
    expect(copyText(lines, all, state(` ${note}`))).toBeNull();
    // Ticks given for the lines of another note do not carry over, even for a sentence both notes have.
    const other = "Please send $8. Thank you.";
    const otherLines = assembleNote((await run(other)).rows, "he", TODAY).lines;
    const otherAll = otherLines.reduce((approvals, line) => setApproval(approvals, other, line, true), NO_APPROVALS);
    expect(copyGate(otherLines, otherAll, state(other)).open).toBe(true);
    expect(copyGate(lines, otherAll, state(note))).toMatchObject({ open: false, approved: 0 });
    expect(copyGate(lines, otherAll, state(other))).toMatchObject({ open: false });
  });

  it("refuses a phrase that puts a counted word after the amount", () => {
    const money = phrase("send money");
    const after = (lang: AnyLang, text: string) =>
      checkPhrasebook({ ...BOOK, phrases: [{ ...money, text: { ...money.text, [lang]: text } }] }).join(" ");
    // "8 рублей", "1 рубль", "2 рубля": the word would have to change with the number.
    expect(after("ru", "Пожалуйста, передайте {amount} рублей[ {day.by}].")).toContain("puts a word after the amount in ru");
    expect(after("he", "נא לשלוח {amount} שקלים[ {day.by}].")).toContain("puts a word after the amount in he");
    expect(after("ar", "الرجاء إرسال {amount} دولارات[ {day.by}].")).toContain("puts a word after the amount in ar");
    expect(after("en", "Please send {amount} dollars[ {day.by}].")).toContain("puts a word after the amount in en");
    expect(after("ru", money.text.ru)).toBe("");
    expect(checkPhrasebook().join(" ")).not.toContain("after the amount");
  });

  it("says in every language what the English of a tap-reply says about the child", () => {
    // Hebrew has no one word for a child of either sex: both forms are written out, as in the phrases.
    for (const reply of REPLIES.filter((entry) => /\bour child\b/i.test(entry.text.en))) {
      expect(reply.text.he, reply.id).toContain("ילדנו/ילדתנו");
      expect(reply.text.ar, reply.id).toContain("طفلنا");
      expect(reply.text.ru, reply.id).toContain("ребёнок");
    }
    expect(REPLIES.filter((entry) => /\bour child\b/i.test(entry.text.en)).map((entry) => entry.id)).toEqual(["R-01", "R-02"]);
  });

  it("does not say that nothing matched while parts of the note are still unchecked", async () => {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { NoteLines, Phrasebook } = await import("../../demos/safenote/parts.js");
    const { rows } = await run("Dana lost her hat. Please bring a water bottle.");
    const held = rows.filter((entry) => entry.status === "held");
    expect(held).toHaveLength(1);
    // Stopped after the first sentence: one held row, one part not checked.
    const early = renderToStaticMarkup(createElement(NoteLines, { lang: "he", lines: [], held, waiting: 1 }));
    expect(early).not.toContain("No sentence of this note matched");
    expect(early).toContain("Not every part of the note has been checked yet.");
    expect(early).toContain("Dana lost her hat");
    const done = renderToStaticMarkup(createElement(NoteLines, { lang: "he", lines: [], held, waiting: 0 }));
    expect(done).toContain("No sentence of this note matched");

    // The phrasebook panel names what else a reviewer would have to sign off, and what is reported about places.
    const book = renderToStaticMarkup(createElement(Phrasebook, { lang: "he" }));
    expect(book).toContain("fixed words that code puts before a date");
    expect(book).not.toContain("the one thing people translate");
    expect(book).toContain("the sentence&#x27;s row in step 2 reports it");
    expect(book).not.toMatch(/[\u2013\u2014]/);
  });

  it("puts what was left out of a line, or assumed for it, right above its tick", async () => {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { NoteLines } = await import("../../demos/safenote/parts.js");

    const traps = (await run(SAMPLES[2]!.text)).rows;
    const lines = assembleNote(traps, "ru", TODAY).lines;
    expect(lines.map((line) => line.partId)).toEqual([1, 4, 5]);
    // "No school on Thursday and Friday": the line has Thursday only, and says so where it is approved.
    expect(lineNotes(lines[0]!, traps, TODAY)).toEqual(['Left out: "Friday". The phrase holds one day only.']);
    expect(lineNotes(lines[1]!, traps, TODAY).join(" ")).toContain('"3" has no am or pm: read as 3:00');
    expect(lineNotes(lines[2]!, traps, TODAY)).toEqual([]);
    // The same words as in the sentence's own row.
    for (const line of lines) {
      expect(lineNotes(line, traps, TODAY)).toEqual(rowNotes(traps[line.partId - 1]!, traps, TODAY).warnings);
    }
    const view = renderToStaticMarkup(
      createElement(NoteLines, { lang: "ru", lines, held: [], waiting: 0, notes: (line: NoteLine) => lineNotes(line, traps, TODAY) }),
    );
    expect(view).toContain("Left out: &quot;Friday&quot;. The phrase holds one day only.");
    expect(view.indexOf("Left out: &quot;Friday&quot;")).toBeLessThan(view.indexOf("Approve: this is what I mean"));

    // "Please send $8 and the signed slip by Tuesday": the money's line has no deadline, and says so.
    const trip = (await run(FIRST_SAMPLE.text)).rows;
    const money = assembleNote(trip, "he", TODAY).lines[1]!;
    expect(backRendering(money)).toBe("This line says: Please send $8.");
    expect(lineNotes(money, trip, TODAY)).toEqual(['"Tuesday" is in the other half of your sentence and not in this line. You can add it in step 2.']);
    // Once the sender takes it over, the line says it and the note is gone.
    const shared = shareDetail(trip, 2, "day");
    const after = assembleNote(shared, "he", TODAY).lines[1]!;
    expect(backRendering(after)).toBe("This line says: Please send $8 by Tuesday, December 22.");
    expect(lineNotes(after, shared, TODAY)).toEqual([]);
    // A line that is not in these rows gets nothing, and no error.
    expect(lineNotes({ ...money, partId: 99 }, trip, TODAY)).toEqual([]);
  });

  it("does not cut an amount out of a longer number", async () => {
    // Before the fix "1.000 €" was read as "000 €": the note said "Please send €0", and nothing was reported.
    expect(findDetails("The fee is 1.000 €").amounts).toEqual([]);
    expect(findDetails("The fee is 1.000 €").numbers).toMatchObject([{ text: "1.000" }]);
    expect(findDetails("Please send 1.000 shekels").amounts).toEqual([]);
    expect(findDetails("Please send $8.505").amounts).toEqual([]);
    expect(findDetails("Please send $8.505").numbers).toMatchObject([{ text: "8.505" }]);
    // What is written as money is still read, also right before a full stop or a comma.
    expect(findDetails("The fee is 1,000 shekels.").amounts).toMatchObject([{ value: 1000, currency: "ILS" }]);
    expect(findDetails("Please send $8.50.").amounts).toMatchObject([{ value: 8.5, text: "$8.50" }]);
    expect(findDetails("Please send $8, and a hat").amounts).toMatchObject([{ value: 8, text: "$8" }]);
    expect(findDetails("Send 8,50 € by Friday").amounts).toMatchObject([{ value: 8.5, currency: "EUR" }]);
    expect(findDetails("Please send $1,234.50 by Friday").amounts).toMatchObject([{ value: 1234.5 }]);

    // A number without a currency is money only when it is written like money: not "1.000", not "22nd".
    const money = phrase("send money");
    expect(() => checkSlots({ amount: 1 }, "The fee is 1.000 €", money)).toThrow(/not written as an amount of money/);
    expect(() => checkSlots({ amount: 0 }, "The fee is 1.000 €", money)).toThrow(/not written in the sentence/);
    expect(() => checkSlots({ amount: 1000 }, "The fee is 1.000 €", money)).toThrow(/not written in the sentence/);
    expect(() => checkSlots({ amount: 22 }, "Please pay the fee by the 22nd", money)).toThrow(/not written as an amount of money/);
    expect(slotPlan(money, "Please pay the fee by the 22nd")).toEqual({ kind: "missing", slot: "amount" });
    expect(slotPlan(money, "The fee is 1.000 €")).toEqual({ kind: "missing", slot: "amount" });
    expect(checkSlots({ amount: 8 }, "Please pay 8 by Friday", money, { strict: false }).values.amount).toMatchObject({ value: 8, currencyAssumed: true });

    // The whole way, with a model that answers whatever would have passed before: nothing reaches the note.
    const greedy: ScriptedBrain = { task: (request) => (request.task === "match" ? "send money" : '{"amount": 0, "day": null}') };
    for (const sentence of ["The fee is 1.000 €", "Please send $8.505", "Please pay the fee by the 22nd"]) {
      const row = await checkPart(scripted(greedy), part(sentence));
      expect(row.status, sentence).toBe("held");
    }

    // A time with a digit too many is no time, and its digits are still reported as numbers.
    expect(findDetails("Pick up at 8:305").times).toEqual([]);
    expect(findDetails("Pick up at 8:305").numbers.map((entry) => entry.text)).toEqual(["8", "305"]);
    expect(leftOut("Pick up at 8:305", {}, phrase("pack lunch"))).toHaveLength(2);
  });

  it("says so when the sentence leads up to a time with another word than the phrase", async () => {
    const lead = (sentence: string) => saidTimeLead(sentence, findDetails(sentence).times[0]!);
    expect(lead("Pick up at 3")).toBe("at");
    expect(lead("Pick up after 3 pm")).toBe("after");
    expect(lead("Pick up 3 pm")).toBeNull();
    const notes = async (sentence: string) => {
      const { rows } = await run(sentence);
      const row = sent(rows[0]!);
      return { english: plain(renderPhrase(row.phrase, "en", row.values, TODAY)), warnings: rowNotes(row, rows, TODAY).warnings };
    };
    // Before the fix "after 2 pm" became "at 2:00 PM" with no note at all.
    const repair = await notes("The repair worker will come on Monday after 2 pm.");
    expect(repair.english).toMatch(/^A repair worker will come to your home on Monday, December 21 at 2:00\sPM\.$/);
    expect(repair.warnings).toEqual(['The sentence says "after 2 pm", and the phrase says "at". Check the English line.']);
    const before = await notes("Pick up before 3 pm.");
    expect(before.warnings).toEqual(['The sentence says "before 3 pm", and the phrase says "at". Check the English line.']);
    // The same little word, or one that means the same, gets no note.
    expect((await notes("Pick up at 3 pm.")).warnings).toEqual([]);
    expect((await notes("Please be at school by 8:30 am.")).warnings).toEqual([]);
    expect((await notes("Please arrive before 8:30 am.")).warnings).toEqual([]);
    expect((await notes("Please arrive after 8:30 am.")).warnings).toEqual([
      'The sentence says "after 8:30 am", and the phrase says "by". Check the English line.',
    ]);
  });

  it("says on the page that the sentences go to a server, only when one is the engine", async () => {
    const notice = serverNotice({ kind: "server", where: "localhost:11434" });
    expect(notice).toContain("goes to that server (localhost:11434)");
    expect(notice).toContain("Your own server");
    expect(serverNotice({ kind: "scripted", where: "in this tab" })).toBeNull();
    expect(serverNotice({ kind: "webgpu", where: "in this tab" })).toBeNull();
    // The first screen runs the scripted stand-in: no such line, and no claim about uploads in the page body.
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { EngineProvider } = await import("../../demos/kit/EngineContext.js");
    const { default: Demo } = await import("../../demos/safenote/index.js");
    const first = renderToStaticMarkup(createElement(EngineProvider, null, createElement(Demo)));
    expect(first).not.toContain("goes to that server");
    expect(first).toContain("3. What the family would read");
    expect(first).not.toMatch(/[\u2013\u2014]/);
    // The page body, phrasebook panel included, promises nothing with these words.
    expect(first).not.toMatch(/\b(?:never|always|guaranteed?|proof|proves?|verified|nobody|revolutionary)\b/i);
  });
});
