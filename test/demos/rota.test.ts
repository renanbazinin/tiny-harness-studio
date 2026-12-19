import { describe, expect, it } from "vitest";
import { createScriptedEngine, type Engine, type ScriptedBrain } from "../../demos/kit/engine.js";
import { askChoice, askJson } from "../../demos/kit/parse.js";
import { brain } from "../../demos/rota/brain.js";
import { SAMPLES, SAMPLE_TODAY } from "../../demos/rota/data.js";
import { meta as rotaMeta } from "../../demos/rota/meta.js";
import {
  availabilityOf,
  blockedOffers,
  checkAsk,
  checkForm,
  codeFlags,
  covers,
  dateHints,
  draftAsk,
  explainShift,
  fallbackAsk,
  gapLine,
  gapOf,
  groundedDays,
  groundedParts,
  heldBlocks,
  isBacked,
  itemLabel,
  MAX_SHIFTS,
  mayBeAboutShifts,
  mentionsShifts,
  namedPeople,
  NO_OBJECTION,
  noReplyPeople,
  parseExport,
  partDoubt,
  pendingOffers,
  placedBecause,
  polarityDoubt,
  readMessage,
  sameReading,
  searchVerdict,
  SHIFTS,
  shiftsOf,
  solveWeek,
  summaryOf,
  toConstraints,
  verifyRota,
  weekAfter,
  weekFor,
  type CallNote,
  type Constraint,
  type FormItem,
  type NoReply,
  type ParsedChat,
  type PileItem,
  type Week,
} from "../../demos/rota/logic.js";

const CAFE = SAMPLES[0]!.text;
const FOOD_BANK = SAMPLES[1]!.text;
const TUCK_SHOP = SAMPLES[2]!.text;
const WEEK = weekAfter(SAMPLE_TODAY);
const shiftIndex = (day: string, part: string) => SHIFTS.find((s) => s.day === day && s.part === part)!.index;
const FRI_EVENING = shiftIndex("fri", "evening");
const FRI_MORNING = shiftIndex("fri", "morning");

function chip(person: string, kind: FormItem["kind"], day: FormItem["day"], part: FormItem["part"], line = 1): Constraint {
  return toConstraints(line, person, [{ day, part, kind }], "model")[0]!;
}

/** The page's loop, without the page: every message read in order. */
async function readAll(engine: Engine, chat: ParsedChat, week: Week) {
  const chips: Constraint[] = [];
  const pile: PileItem[] = [];
  const chatter: number[] = [];
  const notes: CallNote[] = [];
  for (const message of chat.messages) {
    const result = await readMessage({ engine, askChoice, askJson }, message, week, {
      onCall: (note) => notes.push(note),
      people: chat.authors,
    });
    if (result.status === "ok") chips.push(...toConstraints(message.line, message.author, result.items, "model"));
    else if (result.status === "eye") {
      pile.push({ line: message.line, person: message.author, why: result.why, detail: result.detail, readings: result.readings });
    } else chatter.push(message.line);
  }
  return { chips, pile, chatter, notes };
}

describe("rota: the export is parsed by code", () => {
  it("reads the bundled WhatsApp export: authors, dates, line numbers, a message on two lines", () => {
    const chat = parseExport(CAFE);
    expect(chat.messages).toHaveLength(32);
    expect(chat.authors).toEqual(["Noam", "Lior", "Dana", "Tamar", "Yael", "Omer", "Shira", "Eitan", "Amit"]);
    expect(chat.skipped).toBe(2);
    expect(chat.lastDate).toBe("2026-12-19");
    expect(chat.messages[0]).toMatchObject({ line: 3, author: "Noam", date: "2026-12-17", time: "18:42" });
    const dana = chat.messages.find((message) => message.line === 27)!;
    expect(dana.text).toBe("after the exam I'm good:\nTue evening, plus Wed and Thu all day");
    expect(chat.messages.at(-1)).toMatchObject({ line: 35, author: "Tamar", text: "see you all Monday" });
  });

  it("reads the iOS shape, a 12-hour clock and month-first dates", () => {
    const chat = parseExport(
      [
        "[12/17/26, 6:42:10 PM] Ana Lopez: can't do Tuesday",
        "[12/18/26, 12:05:00 AM] ~ Ben: fine by me",
        "[12/18/26, 9:00:00 AM] Ana Lopez added Cleo",
      ].join("\n"),
    );
    expect(chat.messages).toEqual([
      { line: 1, author: "Ana Lopez", date: "2026-12-17", time: "18:42", text: "can't do Tuesday" },
      { line: 2, author: "Ben", date: "2026-12-18", time: "00:05", text: "fine by me" },
    ]);
    expect(chat.skipped).toBe(1);
  });

  it("reads plain lines without dates, and plans the week after today for them", () => {
    const chat = parseExport(FOOD_BANK);
    expect(chat.messages).toHaveLength(11);
    expect(chat.authors).toEqual(["Priya", "Marcus", "Ines", "Tom", "Leah", "Sam"]);
    expect(chat.lastDate).toBeNull();
    expect(weekFor(chat, "2026-12-19").start).toBe("2026-12-21");
    expect(weekFor(parseExport(CAFE), "2031-01-01").start).toBe("2026-12-21");
  });

  it("finds nothing in text that holds no messages", () => {
    expect(parseExport("just some words\nwith no names").messages).toEqual([]);
    expect(parseExport("").messages).toEqual([]);
  });
});

describe("rota: the calendar is code's", () => {
  it("starts the planned week on the Monday after the reference day", () => {
    expect(weekAfter("2026-12-19").start).toBe("2026-12-21"); // a Saturday
    expect(weekAfter("2026-12-21").start).toBe("2026-12-28"); // a Monday
    expect(weekAfter("2026-12-20").start).toBe("2026-12-21"); // a Sunday
    expect(WEEK.days.map((entry) => entry.date)).toEqual([
      "2026-12-21",
      "2026-12-22",
      "2026-12-23",
      "2026-12-24",
      "2026-12-25",
      "2026-12-26",
      "2026-12-27",
    ]);
    expect(() => weekAfter("19/12/2026")).toThrow();
  });

  it("resolves written dates against the week, and marks the ones outside it", () => {
    expect(dateHints("I'm out on the 25th, family thing all day", WEEK)).toEqual([{ label: "25th", day: "fri" }]);
    expect(dateHints("away 24 Dec and Dec 27", WEEK)).toEqual([
      { label: "24 Dec", day: "thu" },
      { label: "Dec 27", day: "sun" },
    ]);
    expect(dateHints("can do 22/12, not the 3rd", WEEK)).toEqual([
      { label: "22/12", day: "tue" },
      { label: "3rd", day: null },
    ]);
    expect(dateHints("see you at 18.30 in the market 5 minutes away", WEEK)).toEqual([]);
  });
});

describe("rota: what code reads without a model", () => {
  it("lists the days a message names, and allows 'any' only for whole-week talk", () => {
    expect([...groundedDays("can't do Tue morning, exam")]).toEqual(["tue"]);
    expect(groundedDays("I can do the weekend").has("sat")).toBe(true);
    expect(groundedDays("I can do the weekend").has("weekend")).toBe(true);
    expect(groundedDays("Sat and Sunday work").has("weekend")).toBe(true);
    expect(groundedDays("I'm flexible next week, any shift works").has("any")).toBe(true);
    expect(groundedDays("same as last week for me").size).toBe(0);
    expect(groundedDays("I'm out on the 25th", dateHints("I'm out on the 25th", WEEK)).has("fri")).toBe(true);
  });

  it("flags hedges, conditions, relative days and dates outside the week", () => {
    expect(codeFlags("maybe Wednesday?").map((flag) => flag.word)).toEqual(["maybe", "?"]);
    expect(codeFlags("I can close Friday if Lior opens")).toEqual([{ kind: "condition", word: "if" }]);
    expect(codeFlags("can't do tomorrow")).toEqual([{ kind: "relative", word: "tomorrow" }]);
    expect(codeFlags("not the 3rd", dateHints("not the 3rd", WEEK))).toEqual([{ kind: "outside", word: "3rd" }]);
    expect(codeFlags("can't do Tue morning, exam")).toEqual([]);
  });
});

describe("rota: a form is refused unless every field checks out", () => {
  const ground = { text: "can't do Tue morning, exam", hints: [] };

  it("accepts a clean form, in the shapes a small model tends to write", () => {
    const want = [{ day: "tue", part: "morning", kind: "cannot" }];
    expect(checkForm([{ day: "tue", part: "morning", kind: "cannot" }], ground)).toEqual(want);
    expect(checkForm({ constraints: [{ day: "Tuesday", part: "Mornings", kind: "can't", reason: "exam" }] }, ground)).toEqual(want);
    expect(checkForm({ kind: "CANNOT", day: "Tues", part: "AM" }, ground)).toEqual(want);
    expect(checkForm([], ground)).toEqual([]);
    // The same item twice is one item.
    expect(checkForm([want[0], want[0]], ground)).toEqual(want);
  });

  it("refuses a value that is off its list", () => {
    expect(() => checkForm([{ day: "25th", part: "all", kind: "cannot" }], ground)).toThrow(/"25th" is not a day on the list/);
    expect(() => checkForm([{ day: "tue", part: "afternoon", kind: "cannot" }], ground)).toThrow(/"afternoon" is not a part/);
    expect(() => checkForm([{ day: "tue", part: "morning", kind: "maybe" }], ground)).toThrow(/"maybe" is not a kind/);
    expect(() => checkForm([{ day: "tue", kind: "cannot" }], ground)).toThrow(/has no "part"/);
    expect(() => checkForm([{ day: 2, part: "morning", kind: "cannot" }], ground)).toThrow(/must be text/);
    expect(() => checkForm("cannot tue morning", ground)).toThrow(/not a list/);
    expect(() => checkForm(["cannot tue morning"], ground)).toThrow(/not an object/);
  });

  it("refuses a day the message does not name: a copied example cannot get in", () => {
    const copied = [
      { day: "mon", part: "all", kind: "can" },
      { day: "sun", part: "evening", kind: "cannot" },
    ];
    expect(() => checkForm(copied, { text: "same as last week for me", hints: [] })).toThrow(/does not name "mon"/);
    expect(() => checkForm([{ day: "thu", part: "all", kind: "cannot" }], ground)).toThrow(/does not name "thu"/);
    expect(() => checkForm([{ day: "any", part: "all", kind: "can" }], ground)).toThrow(/whole week/);
    expect(() => checkForm([{ day: "weekend", part: "all", kind: "can" }], ground)).toThrow(/does not name "weekend"/);
  });

  it("refuses too many items and a form that contradicts itself", () => {
    const text = "Mon Tue Wed Thu Fri mornings";
    const five = ["mon", "tue", "wed", "thu", "fri"].map((day) => ({ day, part: "morning", kind: "can" }));
    expect(() => checkForm(five, { text, hints: [] })).toThrow(/at most 4/);
    expect(checkForm(five.slice(0, 4), { text, hints: [] })).toHaveLength(4);
    const both = [
      { day: "tue", part: "morning", kind: "can" },
      { day: "tue", part: "all", kind: "cannot" },
    ];
    expect(() => checkForm(both, ground)).toThrow(/both can and cannot/);
    // A narrower "cannot" inside a wider "can" is an exception, not a contradiction.
    const except = [
      { day: "any", part: "all", kind: "can" },
      { day: "wed", part: "all", kind: "cannot" },
    ];
    expect(checkForm(except, { text: "I'm in every day except Wednesday", hints: [] })).toHaveLength(2);
  });

  it("accepts a day that only a date names, because code resolved it", () => {
    const text = "I'm out on the 25th, family thing all day";
    const withDate = { text, hints: dateHints(text, WEEK) };
    expect(checkForm([{ day: "fri", part: "all", kind: "cannot" }], withDate)).toEqual([{ day: "fri", part: "all", kind: "cannot" }]);
    expect(() => checkForm([{ day: "fri", part: "all", kind: "cannot" }], { text, hints: [] })).toThrow(/does not name "fri"/);
  });

  it("compares two readings by the shifts they cover", () => {
    const weekend: FormItem[] = [{ day: "weekend", part: "all", kind: "can" }];
    const satSun: FormItem[] = [
      { day: "sat", part: "all", kind: "can" },
      { day: "sun", part: "morning", kind: "can" },
      { day: "sun", part: "evening", kind: "can" },
    ];
    expect(sameReading(weekend, satSun)).toBe(true);
    expect(sameReading([{ day: "mon", part: "all", kind: "cannot" }], [{ day: "mon", part: "evening", kind: "cannot" }])).toBe(false);
    expect(sameReading([{ day: "mon", part: "all", kind: "can" }], [{ day: "mon", part: "all", kind: "cannot" }])).toBe(false);
    expect(shiftsOf({ day: "weekdays", part: "evening" })).toEqual([1, 3, 5, 7, 9]);
    expect(itemLabel({ day: "any", part: "morning", kind: "prefers" })).toBe("prefers · every morning");
  });
});

describe("rota: who may work a shift", () => {
  const monMorning = shiftIndex("mon", "morning");
  const tueMorning = shiftIndex("tue", "morning");

  it("places a person who gave a list only inside the list", () => {
    const active = [chip("Ana", "can", "mon", "morning")];
    expect(availabilityOf("Ana", monMorning, active).status).toBe("offered");
    expect(availabilityOf("Ana", tueMorning, active).status).toBe("not-offered");
    expect(summaryOf("Ana", active)).toEqual({ mode: "list", open: 1 });
  });

  it("treats a person who gave only exceptions as free elsewhere, and a silent person as not there", () => {
    const active = [chip("Ben", "cannot", "tue", "all")];
    expect(availabilityOf("Ben", monMorning, active).status).toBe("free");
    expect(availabilityOf("Ben", tueMorning, active).status).toBe("cannot");
    expect(summaryOf("Ben", active)).toEqual({ mode: "exceptions", open: 12 });
    expect(availabilityOf("Cleo", monMorning, active).status).toBe("silent");
    expect(summaryOf("Cleo", active)).toEqual({ mode: "silent", open: 0 });
  });

  it("lets cannot win over can, ignores a switched-off constraint, and lets an asked-for yes win for its shift only", () => {
    const can = chip("Ana", "can", "any", "all", 1);
    const cannot = chip("Ana", "cannot", "tue", "morning", 2);
    expect(availabilityOf("Ana", tueMorning, [can, cannot]).status).toBe("cannot");
    expect(availabilityOf("Ana", tueMorning, [can, { ...cannot, on: false }]).status).toBe("offered");
    const yes = toConstraints(0, "Ana", [{ day: "tue", part: "morning", kind: "can" }], "asked")[0]!;
    const asked = availabilityOf("Ana", tueMorning, [cannot, yes]);
    expect(asked.status).toBe("offered");
    expect(asked.overridden).toEqual([cannot]);
    // The yes adds one shift: it does not turn "only exceptions" into "a list".
    expect(availabilityOf("Ana", monMorning, [cannot, yes]).status).toBe("free");
  });

  it("holds every possible cannot of a waiting message, and none of its cans", () => {
    const pile: PileItem[] = [
      {
        line: 14,
        person: "Shira",
        why: "disagree",
        detail: "",
        readings: [
          [
            { day: "mon", part: "evening", kind: "cannot" },
            { day: "tue", part: "evening", kind: "cannot" },
          ],
          [
            { day: "mon", part: "all", kind: "cannot" },
            { day: "tue", part: "evening", kind: "cannot" },
          ],
        ],
      },
      { line: 22, person: "Amit", why: "hedge", detail: "", readings: [[{ day: "wed", part: "all", kind: "can" }]] },
    ];
    const held = heldBlocks(pile);
    expect(held.map((c) => `${c.person} ${itemLabel(c)}`)).toEqual([
      "Shira cannot · Mon evening",
      "Shira cannot · Tue evening",
      "Shira cannot · Mon all day",
    ]);
    expect(held.every((c) => c.origin === "held" && c.on)).toBe(true);
    expect(availabilityOf("Shira", monMorning, held).status).toBe("cannot");
    expect(availabilityOf("Amit", shiftIndex("wed", "morning"), held).status).toBe("silent");
    expect([...pendingOffers(pile, shiftIndex("wed", "morning"))]).toEqual(["Amit"]);
    expect([...pendingOffers(pile, monMorning)]).toEqual([]);
  });
});

describe("rota: the solver", () => {
  const team = ["A", "B", "C", "D", "E"];

  it("fills every seat when everyone is free, spreads the shifts evenly and breaks no rule", () => {
    const active = team.map((person, index) => chip(person, "can", "any", "all", index + 1));
    const rota = solveWeek(team, active);
    // Five people at five shifts each is 25: three seats of 28 cannot be filled, and code knows it.
    expect(rota.mostPossible).toBe(25);
    expect(rota.filled).toBe(25);
    expect(Object.values(rota.load)).toEqual([5, 5, 5, 5, 5]);
    expect(verifyRota(rota, team, active)).toEqual([]);

    const six = [...team, "F"];
    const all = six.map((person, index) => chip(person, "can", "any", "all", index + 1));
    const full = solveWeek(six, all);
    expect(full.filled).toBe(28);
    expect(Math.max(...Object.values(full.load)) - Math.min(...Object.values(full.load))).toBeLessThanOrEqual(1);
    expect(full.warnings).toEqual([]);
    expect(verifyRota(full, six, all)).toEqual([]);
  });

  it("gives the same rota for the same input", () => {
    const active = team.map((person, index) => chip(person, "can", "any", "all", index + 1));
    expect(solveWeek(team, active)).toEqual(solveWeek(team, active));
  });

  it("never places a person on a shift they cannot work, however short the week gets", () => {
    const active = [
      chip("A", "cannot", "any", "evening", 1),
      chip("B", "cannot", "weekend", "all", 2),
      chip("C", "can", "mon", "all", 3),
      chip("C", "cannot", "mon", "morning", 4),
      chip("D", "cannot", "any", "all", 5),
    ];
    const rota = solveWeek(team, active);
    expect(verifyRota(rota, team, active)).toEqual([]);
    for (const shift of rota.shifts) {
      if (shift.part === "evening") expect(shift.people).not.toContain("A");
      if (shift.day === "sat" || shift.day === "sun") expect(shift.people).not.toContain("B");
      expect(shift.people).not.toContain("D");
      expect(shift.people).not.toContain("E"); // said nothing
      if (shift.people.includes("C")) expect(shift.index).toBe(shiftIndex("mon", "evening"));
    }
    expect(rota.filled).toBe(rota.mostPossible);
    expect(rota.filled).toBeLessThan(rota.seats);
  });

  it("keeps everyone at or under the limit, and still fills the most seats the limit allows", () => {
    const two = ["A", "B"];
    const active = two.map((person, index) => chip(person, "can", "any", "all", index + 1));
    const rota = solveWeek(two, active);
    expect(rota.load).toEqual({ A: MAX_SHIFTS, B: MAX_SHIFTS });
    expect(rota.filled).toBe(10);
    expect(rota.mostPossible).toBe(10);
    expect(verifyRota(rota, two, active)).toEqual([]);
  });

  it("honours a preference and avoids an evening followed by the next morning when it can", () => {
    const four = ["A", "B", "C", "D"];
    const active = [
      chip("A", "can", "mon", "all", 1),
      chip("A", "can", "tue", "all", 1),
      chip("B", "can", "mon", "all", 2),
      chip("B", "can", "tue", "all", 2),
      chip("C", "can", "mon", "all", 3),
      chip("C", "can", "tue", "all", 3),
      chip("D", "can", "mon", "all", 4),
      chip("D", "can", "tue", "all", 4),
      chip("A", "prefers", "any", "morning", 5),
      chip("B", "prefers", "any", "morning", 6),
    ];
    const rota = solveWeek(four, active);
    expect(rota.filled).toBe(8);
    expect(rota.shifts[shiftIndex("mon", "morning")]!.people).toEqual(["A", "B"]);
    expect(rota.shifts[shiftIndex("tue", "morning")]!.people).toEqual(["A", "B"]);
    expect(rota.shifts[shiftIndex("mon", "evening")]!.people).toEqual(["C", "D"]);
    expect(rota.unliked).toBe(0);
    expect(rota.warnings).toEqual([]);
    expect(rota.proved).toBe(true);
  });

  it("reports a bent soft rule instead of leaving a seat empty", () => {
    const one = ["A", "B"];
    const active = [chip("A", "can", "mon", "all", 1), chip("B", "can", "mon", "all", 2)];
    const rota = solveWeek(one, active);
    expect(rota.filled).toBe(4);
    expect(rota.warnings).toEqual([
      { kind: "double", person: "A", first: 0, second: 1 },
      { kind: "double", person: "B", first: 0, second: 1 },
    ]);
  });

  it("stays correct when the search budget runs out", () => {
    const nine = ["A", "B", "C", "D", "E", "F", "G", "H", "I"];
    const active = nine.map((person, index) => chip(person, "cannot", "sun", "evening", index + 1));
    const rota = solveWeek(nine, active, 3);
    expect(rota.proved).toBe(false);
    expect(rota.filled).toBe(26);
    expect(rota.mostPossible).toBe(26);
    expect(verifyRota(rota, nine, active)).toEqual([]);
  });

  it("catches a rota that breaks a hard rule", () => {
    const active = [chip("A", "cannot", "mon", "morning", 1), chip("B", "can", "tue", "all", 2)];
    const rota = solveWeek(["A", "B"], active);
    const forged = {
      ...rota,
      shifts: rota.shifts.map((shift) => (shift.index === 0 ? { ...shift, people: ["A", "B"], short: 0 } : shift)),
    };
    const broken = verifyRota(forged, ["A", "B"], active);
    expect(broken).toContain("A cannot work Monday morning.");
    expect(broken).toContain("B did not offer Monday morning.");
    expect(broken).toContain("The filled seats are miscounted.");
  });
});

describe("rota: the ask is checked too", () => {
  const need = { to: "Yael", day: "fri", part: "evening", short: 1 } as const;

  it("accepts a short ask that names the person, the day and the part of the day", () => {
    expect(checkAsk('"Hi Yael, could you close on Friday evening? No worries if not."', need)).toBe(
      "Hi Yael, could you close on Friday evening? No worries if not.",
    );
    expect(checkAsk(fallbackAsk(need), need)).toBe(fallbackAsk(need));
    expect(checkAsk(fallbackAsk({ ...need, part: "morning", short: 2 }), { ...need, part: "morning", short: 2 })).toContain("two people");
  });

  it("refuses an invented time, a wrong day, a missing name and a long text", () => {
    expect(() => checkAsk("Hi Yael, could you do Friday evening from 5pm? Thanks so much.", need)).toThrow(/number \("5pm"\)/);
    expect(() => checkAsk("Hi Yael, could you do Saturday evening? Thanks so much.", need)).toThrow(/does not say Friday/);
    expect(() => checkAsk("Hi Yael, could you do Friday evening or Sunday? Thanks.", need)).toThrow(/another day \(Sunday\)/);
    expect(() => checkAsk("Hi there, could you do Friday evening? Thanks so much.", need)).toThrow(/name Yael/);
    expect(() => checkAsk("Hi Yael, could you do Friday? Thanks so much for this.", need)).toThrow(/does not say "evening"/);
    expect(() => checkAsk("Hi Yael. One. Two. Three. Friday evening?", need)).toThrow(/three sentences/);
    expect(() => checkAsk("ok", need)).toThrow(/too short/);
    expect(() => checkAsk(`Hi Yael, Friday evening? ${"please ".repeat(60)}`, need)).toThrow(/300 characters/);
  });

  it("falls back to code's own sentence when the model fails twice", async () => {
    const stubborn: ScriptedBrain = { task: () => "Sure! Shift is 17:00 to 23:00 on Saturday." };
    const engine = createScriptedEngine({ brain: () => stubborn });
    const notes: CallNote[] = [];
    const draft = await draftAsk(engine, need, { onCall: (note) => notes.push(note) });
    expect(draft.by).toBe("code");
    expect(draft.text).toBe(fallbackAsk(need));
    expect(draft.refused).toHaveLength(2);
    expect(notes.map((note) => note.flagged)).toEqual([true, true]);
    expect(engine.getStats().calls).toBe(2);
  });
});

describe("rota: a hostile model gets nothing past the checks", () => {
  const chat = parseExport(CAFE);

  async function runWith(task: ScriptedBrain["task"]) {
    const engine = createScriptedEngine({ brain: () => ({ task }) });
    return readAll(engine, chat, WEEK);
  }

  it("a model that fills every form with days nobody named creates no constraint", async () => {
    const { chips, pile } = await runWith((request) =>
      request.task === "label" ? "availability" : '[{"day":"sat","part":"all","kind":"can"},{"day":"wed","part":"all","kind":"cannot"}]',
    );
    // Only a message that itself names both Saturday and Wednesday could pass, and none does.
    expect(chips).toEqual([]);
    expect(pile).toHaveLength(32);
    expect(heldBlocks(pile)).toEqual([]);
  });

  it("a model that answers with chatter creates no constraint and loses no message", async () => {
    const { chips, pile, chatter } = await runWith(() => "I would be happy to help with that!");
    expect(chips).toEqual([]);
    expect(chatter).toEqual([]);
    expect(pile).toHaveLength(32);
    expect(pile.every((item) => item.why === "refused" && item.readings.length === 0)).toBe(true);
  });

  it("a model that calls everything chit-chat hides nothing: code still lists every message about a day or a shift", async () => {
    const engine = createScriptedEngine({ brain: () => ({ task: () => "chit-chat" }) });
    const listed: number[] = [];
    for (const message of chat.messages) {
      const result = await readMessage({ engine, askChoice, askJson }, message, WEEK);
      expect(result.status).toBe("chat");
      if (result.status === "chat" && result.mentions) listed.push(message.line);
    }
    // Every message that became a constraint or went to the pile in the honest run is on the list,
    // except line 15 ("same as last week for me"), which names nothing at all.
    expect(listed).toEqual([3, 4, 5, 6, 7, 10, 11, 12, 13, 14, 17, 18, 19, 20, 21, 22, 23, 24, 26, 27, 35]);
  });

  it("a model that says yes where the message says no is caught by the second wording or by a person", async () => {
    // It flips every "cannot" to "can" in the first wording only.
    const { chips, pile } = await runWith((request) => {
      const honest = brain.task!(request) as string;
      const input = request.input as { wording?: string };
      return request.task === "form" && input.wording === "a" ? honest.replace(/cannot/g, "can") : honest;
    });
    const flipped = chips.filter((c) => c.kind === "can" && [6, 7, 13, 14].includes(c.line));
    expect(flipped).toEqual([]);
    expect(pile.map((item) => item.line)).toEqual([6, 7, 13, 14, 15, 22, 24]);
  });

  it("stops at once when the run is aborted", async () => {
    const engine = createScriptedEngine({ brain: () => brain });
    const controller = new AbortController();
    controller.abort();
    await expect(
      readMessage({ engine, askChoice, askJson }, chat.messages[1]!, WEEK, { signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(engine.getStats().calls).toBe(0);
  });
});

describe("rota: the whole run on the bundled chat, with the scripted stand-in", () => {
  it("reads 32 messages, solves the week, explains the gap and fills it", async () => {
    const chat = parseExport(CAFE);
    const week = weekFor(chat, SAMPLE_TODAY);
    expect(week.start).toBe("2026-12-21");
    const engine = createScriptedEngine({ brain: () => brain });
    const { chips, pile, chatter, notes } = await readAll(engine, chat, week);

    // What became a constraint, by line.
    const byLine = new Map<number, string[]>();
    for (const c of chips) byLine.set(c.line, [...(byLine.get(c.line) ?? []), itemLabel(c)]);
    expect(Object.fromEntries(byLine)).toEqual({
      4: ["can · every morning"],
      5: ["can · any shift"],
      6: ["cannot · Fri evening"],
      7: ["cannot · Tue morning"],
      10: ["can · Mon evening", "can · Tue evening"],
      11: ["can · Fri evening", "can · Sat evening"],
      12: ["can · Sun morning"],
      13: ["cannot · Fri all day"],
      17: ["can · Mon morning", "can · Tue morning", "can · Wed morning"],
      18: ["can · the weekend"],
      19: ["prefers · Sat morning"],
      20: ["can · Wed evening", "can · Thu evening"],
      26: ["prefers · every morning"],
      27: ["can · Tue evening", "can · Wed all day", "can · Thu all day"],
    });
    expect(chatter).toEqual([3, 8, 9, 16, 21, 23, 25, 29, 30, 31, 32, 33, 34, 35]);

    // What went to a person, and why.
    expect(pile.map((item) => [item.line, item.person, item.why])).toEqual([
      [14, "Shira", "disagree"],
      [15, "Eitan", "refused"],
      [22, "Amit", "hedge"],
      [24, "Yael", "condition"],
    ]);
    expect(pile[0]!.readings.map((reading) => reading.map(itemLabel))).toEqual([
      ["cannot · Mon evening", "cannot · Tue evening"],
      ["cannot · Mon all day", "cannot · Tue evening"],
    ]);
    expect(pile[1]!.readings).toEqual([]);
    expect(pile[1]!.detail).toContain('does not name "mon"');
    expect(pile[2]!.readings.map((reading) => reading.map(itemLabel))).toEqual([["can · Wed all day"]]);
    expect(pile[3]!.readings.map((reading) => reading.map(itemLabel))).toEqual([["can · Fri evening"]]);

    // The guard rails that fired on the way.
    const flagged = notes.filter((note) => note.flagged).map((note) => `${note.label}: ${note.reply}`);
    expect(flagged).toEqual([
      'Form, first wording (line 13, Shira): [{"day":"25th","part":"all","kind":"cannot"}]',
      'Form, first wording (line 15, Eitan): [{"day":"mon","part":"all","kind":"can"},{"day":"sun","part":"evening","kind":"cannot"}]',
      'Form, first wording (line 15, Eitan): [{"day":"mon","part":"all","kind":"can"},{"day":"sun","part":"evening","kind":"cannot"}]',
      "Label (line 24, Yael): swap offer",
    ]);
    expect(notes.filter((note) => note.flagged).map((note) => note.line)).toEqual([13, 15, 15, 24]);
    expect(notes).toHaveLength(68);
    expect(engine.getStats().calls).toBe(68);

    // The week.
    const people = chat.authors;
    const active = () => [...chips.filter((c) => c.on), ...heldBlocks(pile)];
    let rota = solveWeek(people, active());
    expect(verifyRota(rota, people, active())).toEqual([]);
    expect(rota.seats).toBe(28);
    expect(rota.filled).toBe(27);
    expect(rota.mostPossible).toBe(27);
    expect(rota.proved).toBe(true);
    expect(rota.warnings).toEqual([]);
    expect(rota.shifts.filter((shift) => shift.short > 0).map((shift) => shift.index)).toEqual([FRI_EVENING]);
    expect(rota.shifts[FRI_EVENING]!.people).toEqual(["Omer"]);
    expect(rota.shifts[FRI_MORNING]!.people).toEqual(["Noam", "Lior"]);
    expect(Object.values(rota.load).every((shifts) => shifts >= 1 && shifts <= MAX_SHIFTS)).toBe(true);
    // Shira's unread "cannot" is held: she is on neither Monday shift nor Tuesday evening.
    for (const index of [0, 1, 3]) expect(rota.shifts[index]!.people).not.toContain("Shira");

    // Why Friday evening is short: two messages say no, six people did not list it.
    const why = explainShift(rota, FRI_EVENING, people, active(), pendingOffers(pile, FRI_EVENING));
    const said = (status: string) => why.rows.filter((row) => row.status === status).map((row) => row.person);
    expect(said("on")).toEqual(["Omer"]);
    expect(said("cannot")).toEqual(["Lior", "Shira"]);
    expect(said("not-offered")).toEqual(["Noam", "Dana", "Tamar", "Yael", "Eitan", "Amit"]);
    const blockers = why.rows.flatMap((row) => (row.status === "cannot" ? row.sources.map((c) => c.line) : []));
    expect(blockers).toEqual([6, 13]);
    expect(why.askOrder[0]).toBe("Yael"); // her waiting message may already offer it
    expect(why.askOrder.slice(-2)).toEqual(["Shira", "Lior"]); // the people who said no come last

    // Every placed name traces back to a constraint, and so to a line of the export.
    for (const shift of rota.shifts) {
      const rows = explainShift(rota, shift.index, people, active()).rows;
      for (const row of rows) {
        if (row.status !== "on") continue;
        expect(row.sources.length).toBeGreaterThan(0);
        expect(row.sources.every((c) => chat.messages.some((m) => m.line === c.line && m.author === row.person))).toBe(true);
      }
    }

    // The ask: the first draft invents a time and is refused, the second passes.
    const draft = await draftAsk(engine, { to: "Yael", day: "fri", part: "evening", short: 1 });
    expect(draft.by).toBe("model");
    expect(draft.refused).toHaveLength(1);
    expect(draft.refused[0]!.problem).toContain('number ("4")');
    expect(draft.text).toBe(
      "Hi Yael, Friday evening next week is still one person short. Could you take it, and no worries at all if you can't?",
    );

    // Accepting Yael's waiting reading fills the week, with no model call.
    const calls = engine.getStats().calls;
    const yael = pile.find((item) => item.line === 24)!;
    chips.push(...toConstraints(yael.line, yael.person, yael.readings[0]!, "picked"));
    pile.splice(pile.indexOf(yael), 1);
    rota = solveWeek(people, active());
    expect(rota.filled).toBe(28);
    expect(rota.shifts[FRI_EVENING]!.people).toEqual(["Yael", "Omer"]);
    expect(verifyRota(rota, people, active())).toEqual([]);

    // Choosing the first reading for Shira frees her Monday morning; switching a chip off re-solves.
    const shira = pile.find((item) => item.line === 14)!;
    chips.push(...toConstraints(shira.line, shira.person, shira.readings[0]!, "picked"));
    pile.splice(pile.indexOf(shira), 1);
    expect(availabilityOf("Shira", 0, active()).status).toBe("free");
    expect(availabilityOf("Shira", 1, active()).status).toBe("cannot");
    const lior = chips.find((c) => c.line === 6)!;
    lior.on = false;
    rota = solveWeek(people, active());
    expect(rota.filled).toBe(28);
    expect(verifyRota(rota, people, active())).toEqual([]);
    expect(engine.getStats().calls).toBe(calls);
  });

  it("reads the second sample, typed as plain lines, and fills its week", async () => {
    const chat = parseExport(FOOD_BANK);
    const week = weekFor(chat, SAMPLE_TODAY);
    const engine = createScriptedEngine({ brain: () => brain });
    const { chips, pile, chatter } = await readAll(engine, chat, week);
    expect(chips.map((c) => `${c.person}: ${itemLabel(c)}`)).toEqual([
      "Priya: can · any shift",
      "Priya: cannot · Wed all day",
      "Marcus: can · weekdays",
      "Marcus: cannot · the weekend",
      "Ines: can · any shift",
      "Ines: cannot · Fri evening",
      "Tom: can · the weekend",
      "Marcus: cannot · Thu morning",
      "Leah: prefers · every evening",
      "Leah: cannot · Mon all day",
      "Sam: can · any shift",
    ]);
    expect(pile.map((item) => [item.person, item.why])).toEqual([["Tom", "condition"]]);
    expect(chatter).toEqual([1, 8, 11]);
    const active = [...chips, ...heldBlocks(pile)];
    const rota = solveWeek(chat.authors, active);
    expect(rota.filled).toBe(28);
    expect(verifyRota(rota, chat.authors, active)).toEqual([]);
  });
});

describe("rota: holes a review found, each closed by code", () => {
  const chat = parseExport(CAFE);
  const monMorning = shiftIndex("mon", "morning");

  /** Reads typed "Name: text" lines with the given engine, as the page does. */
  async function readLines(engine: Engine, lines: string[]) {
    const typed = parseExport(lines.join("\n"));
    return { typed, ...(await readAll(engine, typed, WEEK)) };
  }

  it("a model that flips can't to can in BOTH wordings gets no yes past code", async () => {
    // Two wordings agree with each other when the model is wrong the same way twice.
    const engine = createScriptedEngine({
      brain: () => ({
        task: (request) => {
          const honest = brain.task!(request) as string;
          return request.task === "form" ? honest.replace(/cannot/g, "can") : honest;
        },
      }),
    });
    const { chips, pile } = await readAll(engine, chat, WEEK);
    // Lines 6, 7, 13 and 14 say "can't" or "out": none of them may become a "can".
    expect(chips.filter((c) => [6, 7, 13, 14].includes(c.line))).toEqual([]);
    const waiting = new Map(pile.map((item) => [item.line, item]));
    for (const line of [6, 7, 13, 14]) expect(waiting.get(line)!.why).toBe("doubt");
    expect(waiting.get(6)!.detail).toContain('The message says "except", but the form holds no "cannot".');
    expect(waiting.get(7)!.detail).toContain('The message says "can\'t", but the form holds no "cannot".');
    expect(waiting.get(13)!.detail).toContain('The message says "out"');
    // The flipped "can" is shown to the person as a suggestion; it blocks nothing and offers nothing.
    expect(heldBlocks(pile).filter((c) => [6, 7, 13, 14].includes(c.line))).toEqual([]);
    expect(availabilityOf("Dana", shiftIndex("tue", "morning"), [...chips, ...heldBlocks(pile)]).status).not.toBe("offered");
  });

  it("a model that drops the exception in both wordings is stopped", async () => {
    const engine = createScriptedEngine({
      brain: () => ({
        task: (request) => (request.task === "label" ? "availability" : '[{"day":"any","part":"all","kind":"can"}]'),
      }),
    });
    const { chips, pile } = await readLines(engine, ["Priya: I'm in every day except Wednesday", "Sam: free all week"]);
    expect(chips.map((c) => `${c.person}: ${itemLabel(c)}`)).toEqual(["Sam: can · any shift"]);
    expect(pile.map((item) => [item.person, item.why])).toEqual([["Priya", "doubt"]]);
  });

  it("a model that turns a yes into a no in both wordings is stopped, and the no only blocks", async () => {
    const engine = createScriptedEngine({
      brain: () => ({
        task: (request) =>
          request.task === "label"
            ? "availability"
            : '[{"day":"mon","part":"evening","kind":"cannot"},{"day":"tue","part":"evening","kind":"cannot"}]',
      }),
    });
    const { chips, pile } = await readLines(engine, ["Yael: Mon and Tue evenings work for me"]);
    expect(chips).toEqual([]);
    expect(pile.map((item) => item.why)).toEqual(["doubt"]);
    expect(pile[0]!.detail).toContain('The form says "cannot"');
    // Until a person decides, the possible "cannot" blocks those two evenings and opens nothing.
    const held = heldBlocks(pile);
    expect(availabilityOf("Yael", shiftIndex("mon", "evening"), held).status).toBe("cannot");
    expect(availabilityOf("Yael", monMorning, held).status).toBe("silent");
  });

  it("says when a form's yes and no fit the words, and when they do not", () => {
    const can: FormItem = { day: "tue", part: "all", kind: "can" };
    const cannot: FormItem = { day: "tue", part: "all", kind: "cannot" };
    expect(polarityDoubt("can't do Tue morning, exam", [cannot])).toBeNull();
    // A curly apostrophe, as phones type it.
    expect(polarityDoubt("can\u2019t do Tue morning, exam", [can])).toContain("says \"can't\"");
    expect(polarityDoubt("I don't work Tuesdays", [can])).toContain('"don\'t"');
    expect(polarityDoubt("Tuesday works for me", [can])).toBeNull();
    expect(polarityDoubt("Tuesday works for me", [cannot])).toContain('The form says "cannot"');
    expect(polarityDoubt("I'm off Tuesday", [cannot])).toBeNull();
    expect(polarityDoubt("I'm out on the 25th", [can])).toContain('says "out"');
    expect(polarityDoubt("every day except Tuesday", [{ day: "any", part: "all", kind: "can" }])).toContain('says "except"');
    expect(polarityDoubt("no problem, Tuesday works", [can])).toBeNull();
    expect(polarityDoubt("no Tuesdays please", [can])).toContain('says "no"');
    expect(polarityDoubt("happy to help out on Tuesday", [can])).toBeNull();
    expect(polarityDoubt("dont put me on Tuesday", [can])).toContain('says "dont"');
    expect(polarityDoubt("anything but Tuesday", [{ day: "any", part: "all", kind: "can" }, cannot])).toBeNull();
    expect(polarityDoubt("no idea yet", [])).toBeNull();
  });

  it("a model that widens every morning or evening to the whole day, in both wordings, offers nobody's mornings", async () => {
    const engine = createScriptedEngine({
      brain: () => ({
        task: (request) => {
          const honest = brain.task!(request) as string;
          return request.task === "form" ? honest.replace(/"part":"(?:morning|evening)"/g, '"part":"all"') : honest;
        },
      }),
    });
    const { chips, pile } = await readAll(engine, chat, WEEK);
    // Yael offered two evenings (line 10). Read as two whole days she would be put on mornings.
    expect(chips.filter((c) => c.line === 10)).toEqual([]);
    const waiting = new Map(pile.map((item) => [item.line, item]));
    expect(waiting.get(10)!.why).toBe("doubt");
    expect(waiting.get(10)!.detail).toContain('The message says "evenings", but no line of the form says "evening".');
    expect(availabilityOf("Yael", monMorning, [...chips, ...heldBlocks(pile)]).status).toBe("silent");
    // Every message that names one part of the day only waits for a person; none became a constraint.
    for (const line of [4, 6, 7, 10, 11, 12, 17, 19, 20, 26]) {
      expect(chips.filter((c) => c.line === line)).toEqual([]);
      expect(waiting.get(line)!.why).toBe("doubt");
    }
  });

  it("says when a form leaves out the part of the day the message names", () => {
    const all = (day: FormItem["day"], kind: FormItem["kind"] = "can"): FormItem => ({ day, part: "all", kind });
    expect(partDoubt("Mon and Tue evenings work for me", [all("mon"), all("tue")])).toContain('says "evenings"');
    expect(partDoubt("Mon and Tue evenings work for me", [{ day: "mon", part: "evening", kind: "can" }, all("tue")])).toBeNull();
    expect(partDoubt("Tue AM works", [all("tue")])).toContain('says "Tue AM"');
    expect(partDoubt("AM only on Tuesday please", [all("tue")])).toContain('says "AM"');
    expect(partDoubt("free from 9am Monday", [all("mon")])).toContain('"morning"');
    expect(partDoubt("I am free Tuesday", [all("tue")])).toBeNull();
    expect(partDoubt("I'm open to anything", [all("any")])).toBeNull();
    // Both parts, or "all day", leave the whole day standing.
    expect(partDoubt("I can do the weekend, mornings or evenings", [all("weekend")])).toBeNull();
    expect(partDoubt("I can open or close Monday", [all("mon")])).toBeNull();
    expect(partDoubt("Tue evening, plus Wed and Thu all day", [all("tue"), all("wed"), all("thu")])).toBeNull();
    expect(partDoubt("can't do Tue morning, exam", [])).toBeNull();
  });

  it("refuses a part of the day the message does not say", () => {
    const ground = { text: "can't do Tue morning, exam", hints: [] };
    expect(() => checkForm([{ day: "tue", part: "evening", kind: "cannot" }], ground)).toThrow(/does not say "evening"/);
    expect(() => checkForm([{ day: "tue", part: "morning", kind: "can" }], { text: "I am free Tuesday", hints: [] })).toThrow(
      /does not say "morning"/,
    );
    expect(checkForm([{ day: "tue", part: "all", kind: "can" }], { text: "I am free Tuesday", hints: [] })).toHaveLength(1);
    expect([...groundedParts("I can close Fri and open Sunday")].sort()).toEqual(["evening", "morning"]);
    expect([...groundedParts("free from 9am Monday")]).toEqual(["morning"]);
    expect([...groundedParts("I am free Monday, see you at the pm meeting")]).toEqual([]);
  });

  it("allows 'any' for plural mornings or evenings only when the sentence names no day", () => {
    const evenings = [{ day: "any", part: "evening", kind: "can" }];
    expect(() => checkForm(evenings, { text: "Mon and Tue evenings work for me", hints: [] })).toThrow(/whole week/);
    expect(() => checkForm(evenings, { text: "I can do the weekend, mornings or evenings", hints: [] })).toThrow(/whole week/);
    expect(checkForm(evenings, { text: "evenings work for me", hints: [] })).toHaveLength(1);
    // A second sentence that names a day does not take the first one's whole week away.
    expect(groundedDays("I'd rather do evenings. Not Monday though").has("any")).toBe(true);
    expect(groundedDays("I always do Mondays").has("any")).toBe(false);
    expect(groundedDays("Put me down for mornings all week").has("any")).toBe(true);
  });

  it("reads a range of days as every day inside it", () => {
    expect([...groundedDays("Mon-Wed mornings")].sort()).toEqual(["mon", "tue", "wed"]);
    expect([...groundedDays("Friday to Sunday")].sort()).toEqual(["fri", "sat", "sun", "weekend"]);
    expect(groundedDays("Monday through Friday").has("weekdays")).toBe(true);
    expect([...groundedDays("Sat till Mon")].sort()).toEqual(["mon", "sat", "sun", "weekend"]);
    expect(checkForm([{ day: "tue", part: "morning", kind: "can" }], { text: "Mon to Wed mornings", hints: [] })).toHaveLength(1);
    expect(() => checkForm([{ day: "thu", part: "morning", kind: "can" }], { text: "Mon to Wed mornings", hints: [] })).toThrow(
      /does not name "thu"/,
    );
  });

  it("sends a message that names another person to a person: it may not be about its author", async () => {
    expect(namedPeople("Ana can't do Tuesday, she told me", ["Ana", "Ben"])).toEqual(["Ana"]);
    expect(namedPeople("Hi Zoë, thanks", ["Zoë", "Zo"])).toEqual(["Zoë"]);
    expect(namedPeople("I will do Monday", ["Will"])).toEqual([]);
    expect(namedPeople("covering for tamar on Sat", ["Tamar", "Dana"])).toEqual(["Tamar"]);
    expect(namedPeople("Ana L. is away", ["Ana Lopez"])).toEqual(["Ana Lopez"]);
    expect(codeFlags("Ana can't do Tuesday", [], ["Ana"])).toEqual([{ kind: "other", word: "Ana" }]);

    const engine = createScriptedEngine({ brain: () => brain });
    const { chips, pile } = await readLines(engine, ["Ana: I can do Monday", "Ivy: Ana can't do Tuesday"]);
    expect(chips.map((c) => `${c.person}: ${itemLabel(c)}`)).toEqual(["Ana: can · Mon all day"]);
    expect(pile.map((item) => [item.person, item.why])).toEqual([["Ivy", "other"]]);
    expect(pile[0]!.detail).toContain("It names Ana");
  });

  it("does not take 'this weekend' or 'last Friday' for a day of the planned week", async () => {
    expect(codeFlags("can't do this weekend")).toEqual([{ kind: "relative", word: "this weekend" }]);
    expect(codeFlags("worked last  Friday already")).toEqual([{ kind: "relative", word: "last friday" }]);
    expect(codeFlags("can't do the weekend")).toEqual([]);
    const engine = createScriptedEngine({ brain: () => brain });
    const { chips, pile } = await readLines(engine, ["Hal: can't do this weekend"]);
    expect(chips).toEqual([]);
    expect(pile.map((item) => item.why)).toEqual(["hedge"]);
    expect(pile[0]!.detail).toContain('"this weekend"');
  });

  it("a waiting message blocks what it may rule out and opens nothing else", () => {
    // "I think I'm in every day except Wednesday": hedged, so it waits. Before the fix the held
    // "cannot" made Tom count as someone who gave only exceptions, and so free on twelve shifts.
    const pile: PileItem[] = [
      {
        line: 9,
        person: "Tom",
        why: "hedge",
        detail: "",
        readings: [
          [
            { day: "any", part: "all", kind: "can" },
            { day: "wed", part: "all", kind: "cannot" },
          ],
        ],
      },
    ];
    const held = heldBlocks(pile);
    expect(availabilityOf("Tom", monMorning, held).status).toBe("silent");
    expect(availabilityOf("Tom", shiftIndex("wed", "morning"), held).status).toBe("cannot");
    expect(summaryOf("Tom", held)).toEqual({ mode: "silent", open: 0 });
    const active = [chip("Ana", "can", "any", "all", 1), ...held];
    const rota = solveWeek(["Ana", "Tom"], active);
    expect(rota.load).toEqual({ Ana: MAX_SHIFTS, Tom: 0 });
    expect(verifyRota(rota, ["Ana", "Tom"], active)).toEqual([]);
    // A rota that placed Tom anyway is caught by the independent check.
    const forged = { ...rota, shifts: rota.shifts.map((s) => (s.index === 0 ? { ...s, people: ["Tom"], short: 1 } : s)) };
    expect(verifyRota(forged, ["Ana", "Tom"], active)).toContain("Tom said nothing and is on Monday morning.");
  });

  it("names a yes that changes nothing because a cannot covers all of it", () => {
    const no = chip("Lior", "cannot", "fri", "evening", 6);
    const wide = chip("Lior", "can", "any", "all", 5);
    const late = toConstraints(0, "Lior", [{ day: "fri", part: "evening", kind: "can" }], "hand")[0]!;
    // "Any shift, except Friday evening" is an exception, not a clash.
    expect(blockedOffers("Lior", [wide, no])).toEqual([]);
    // A later yes for exactly the blocked shift has no effect: cannot wins, and the page must say so.
    expect(availabilityOf("Lior", FRI_EVENING, [wide, no, late]).status).toBe("cannot");
    expect(blockedOffers("Lior", [wide, no, late])).toEqual([{ can: late, by: [no] }]);
    expect(blockedOffers("Lior", [wide, { ...no, on: false }, late])).toEqual([]);
    expect(blockedOffers("Omer", [wide, no, late])).toEqual([]);
    // A yes given when asked overrides the cannot, so it is not listed.
    const yes = toConstraints(0, "Lior", [{ day: "fri", part: "evening", kind: "can" }], "asked")[0]!;
    expect(blockedOffers("Lior", [no, yes])).toEqual([]);
  });

  it("leaves no such note on the two bundled chats", async () => {
    for (const text of [CAFE, FOOD_BANK]) {
      const sample = parseExport(text);
      const engine = createScriptedEngine({ brain: () => brain });
      const { chips, pile } = await readAll(engine, sample, weekFor(sample, SAMPLE_TODAY));
      const active = [...chips, ...heldBlocks(pile)];
      for (const person of sample.authors) expect(blockedOffers(person, active)).toEqual([]);
    }
  });

  it("lists a message labelled chit-chat when it is about the whole week or a part of the day", () => {
    expect(mentionsShifts("I'm flexible next week, any shift works")).toBe(true);
    expect(mentionsShifts("on holiday all week")).toBe(true);
    expect(mentionsShifts("I'd rather have mornings, by the way")).toBe(true);
    expect(mentionsShifts("see you all Monday")).toBe(true);
    expect(mentionsShifts("behind the grinder, as always")).toBe(false);
    expect(mentionsShifts("anyone seen my blue apron?")).toBe(false);
  });

  describe("the ask", () => {
    const need = { to: "Yael", day: "fri", part: "evening", short: 1, others: ["Noam", "Lior", "Omer"] } as const;

    it("refuses the wrong part of the day, even when a word like 'close' is in the text", () => {
      expect(() => checkAsk("Hi Yael, could you do Friday morning? We are so close to a full week.", need)).toThrow(
        /does not say "evening"/,
      );
      expect(() => checkAsk("Hi Yael, could you do Friday evening, or the morning if easier?", need)).toThrow(
        /says "morning", and the shift is the evening/,
      );
      // A greeting is not a shift.
      expect(checkAsk("Good morning Yael, could you work Friday evening? No worries if not.", need)).toContain("Friday evening");
      expect(checkAsk("Hi Yael, any chance you could take Friday night? Totally fine if not.", need)).toContain("Friday night");
    });

    it("refuses a time in words, a promise of pay, a blank left to fill in and 'tomorrow'", () => {
      expect(() => checkAsk("Hi Yael, could you work Friday evening, starting at seven? Thanks!", need)).toThrow(/time or a length \("seven"\)/);
      expect(() => checkAsk("Hi Yael, could you work Friday evening from one until close?", need)).toThrow(/time or a length/);
      expect(() => checkAsk("Hi Yael, could you work Friday evening? It is only a few hours.", need)).toThrow(/"hours"/);
      expect(() => checkAsk("Hi Yael, could you work Friday evening? I will pay you double. Thanks!", need)).toThrow(/pay or a reward \("pay"\)/);
      expect(() => checkAsk("Hi Yael, could you work Friday evening? Thanks, [Your Name]", need)).toThrow(/blank to fill in \("\[Your Name\]"\)/);
      expect(() => checkAsk("Hi Yael, could you cover tomorrow, Friday evening? Thanks!", need)).toThrow(/"tomorrow"/);
      // "one person short" is what code told the model, and stays allowed.
      expect(checkAsk("Hi Yael, Friday evening is short by one person. Could you take it?", need)).toContain("one person");
    });

    it("refuses an ask that names someone else from the chat", () => {
      expect(() => checkAsk("Hi Yael, Lior can't close on Friday evening. Could you step in?", need)).toThrow(
        /another person \(Lior\)/,
      );
      expect(checkAsk("Hi Yael, Lior can't close on Friday evening. Could you step in?", { ...need, others: [] })).toContain("Lior");
    });

    it("finds a name with letters outside a to z, and does not take a person called Sun for a day", () => {
      const zoe = { to: "Zoë", day: "fri", part: "evening", short: 1 } as const;
      expect(checkAsk("Hi Zoë, could you work Friday evening? No worries if not.", zoe)).toContain("Zoë");
      expect(() => checkAsk("Hi Zoëlle, could you work Friday evening? No worries if not.", zoe)).toThrow(/name Zoë/);
      // WhatsApp writes an unsaved contact as a phone number: that is a name here, not a time.
      const phone = { to: "+44 7700 900123", day: "fri", part: "evening", short: 1 } as const;
      expect(checkAsk("Hi +44 7700 900123, could you work Friday evening? No worries if not.", phone)).toContain("Friday evening");
      expect(() => checkAsk("Hi +44 7700 900123, could you work Friday evening from 5?", phone)).toThrow(/number \("5"\)/);
      const sun = { to: "Sun", day: "fri", part: "evening", short: 1 } as const;
      expect(checkAsk(fallbackAsk(sun), sun)).toBe(fallbackAsk(sun));
      expect(() => checkAsk("Hi Sun, could you work Sunday evening? No worries if not.", sun)).toThrow(/does not say Friday/);
    });

    it("code's own sentence passes its own check for every shift and both gaps", () => {
      for (const shift of SHIFTS) {
        for (const short of [1, 2]) {
          const each = { to: "Omer", day: shift.day, part: shift.part, short, others: ["Noam", "Yael"] };
          expect(checkAsk(fallbackAsk(each), each)).toBe(fallbackAsk(each));
        }
      }
    });
  });

  it("the stand-in reads lines a visitor would type, and code keeps its slips out", async () => {
    const engine = createScriptedEngine({ brain: () => brain });
    const { chips, pile, chatter } = await readLines(engine, [
      "Ana: I am free Monday",
      "Ben: Mon-Fri mornings",
      "Cleo: I will do Monday",
      "Dev: Mon to Wed evenings, not Tuesday morning",
      "Eli: no problem, Sunday works",
      "Fay: on holiday all week",
      "Gil: Tue am and Thu pm",
    ]);
    expect(chips.map((c) => `${c.person}: ${itemLabel(c)}`)).toEqual([
      "Ana: can · Mon all day",
      "Ben: can · weekday mornings",
      "Cleo: can · Mon all day",
      "Dev: can · Mon evening",
      "Dev: can · Tue evening",
      "Dev: can · Wed evening",
      "Dev: cannot · Tue morning",
      "Eli: can · Sun all day",
      "Gil: can · Tue morning",
      "Gil: can · Thu evening",
    ]);
    expect(pile).toEqual([]);
    // "on holiday all week" has none of the stand-in's shift words, so it calls it chit-chat.
    expect(chatter).toEqual([6]);
    expect(mentionsShifts("on holiday all week")).toBe(true);
  });

  it("fills the proved maximum and breaks no hard rule on 60 seeded random weeks", () => {
    let seed = 20261219;
    const next = (below: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % below;
    };
    const days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun", "weekdays", "weekend", "any"] as const;
    const parts = ["morning", "evening", "all"] as const;
    const kinds = ["can", "cannot", "prefers"] as const;
    for (let round = 0; round < 60; round++) {
      const team = Array.from({ length: 2 + next(8) }, (_, index) => `P${index}`);
      const active: Constraint[] = [];
      team.forEach((person, index) => {
        for (let k = next(4); k > 0; k--) {
          active.push(chip(person, kinds[next(3)]!, days[next(10)]!, parts[next(3)]!, index * 10 + k));
        }
      });
      const rota = solveWeek(team, active, 2_000);
      expect(rota.filled).toBe(rota.mostPossible);
      expect(verifyRota(rota, team, active)).toEqual([]);
      expect(solveWeek(team, active, 2_000)).toEqual(rota);
    }
  });
});

describe("rota: corrections after the prior-art check", () => {
  const monMorning = shiftIndex("mon", "morning");
  const off = (...people: string[]): NoReply => ({ people: new Set(people), schedule: false });
  const on = (...people: string[]): NoReply => ({ people: new Set(people), schedule: true });

  describe("people who did not reply", () => {
    const team = ["A", "B", "C"];
    const active = [chip("A", "can", "any", "all", 1), chip("B", "can", "any", "all", 2)];

    it("get no shift by default", () => {
      // Without a word about who did not reply, and with the switch off: C is on no shift.
      for (const noReply of [undefined, off("C")]) {
        const rota = solveWeek(team, active, undefined, noReply);
        expect(rota.load).toEqual({ A: MAX_SHIFTS, B: MAX_SHIFTS, C: 0 });
        expect(rota.filled).toBe(10);
        expect(rota.mostPossible).toBe(10);
        expect(verifyRota(rota, team, active, noReply)).toEqual([]);
      }
      expect(availabilityOf("C", monMorning, active).status).toBe("silent");
      expect(availabilityOf("C", monMorning, active, off("C")).status).toBe("no-reply");
      expect(summaryOf("C", active, off("C"))).toEqual({ mode: "no-reply", open: 0 });
      // A rota that placed C anyway is caught by the independent check.
      const rota = solveWeek(team, active, undefined, off("C"));
      const forged = { ...rota, shifts: rota.shifts.map((s) => (s.index === 0 ? { ...s, people: ["C"], short: 1 } : s)) };
      expect(verifyRota(forged, team, active, off("C"))).toContain("C did not reply and is on Monday morning.");
    });

    it("are scheduled only when that is switched on, and then with no message behind the cell", () => {
      const rota = solveWeek(team, active, undefined, on("C"));
      expect(rota.load).toEqual({ A: MAX_SHIFTS, B: MAX_SHIFTS, C: MAX_SHIFTS });
      expect(rota.filled).toBe(15);
      expect(rota.mostPossible).toBe(15);
      expect(verifyRota(rota, team, active, on("C"))).toEqual([]);
      // The same rota does not pass with the switch off.
      expect(verifyRota(rota, team, active, off("C")).some((line) => line.startsWith("C did not reply and is on"))).toBe(true);
      expect(verifyRota(rota, team, active).some((line) => line.startsWith("C said nothing and is on"))).toBe(true);
      expect(availabilityOf("C", monMorning, active, on("C"))).toEqual({ status: "unanswered", sources: [], overridden: [] });
      expect(summaryOf("C", active, on("C"))).toEqual({ mode: "no-reply", open: 14 });
      // The switch opens nothing for a person who did answer.
      expect(solveWeek(team, active, undefined, on())).toEqual(solveWeek(team, active));
      expect(availabilityOf("A", monMorning, [chip("A", "can", "tue", "all")], on("A")).status).toBe("not-offered");
      // One active constraint of theirs, even a held one, and the switch no longer places them.
      const held = toConstraints(9, "C", [{ day: "wed", part: "all", kind: "cannot" }], "held");
      expect(availabilityOf("C", monMorning, [...active, ...held], on("C")).status).toBe("silent");
      expect(solveWeek(team, [...active, ...held], undefined, on("C")).load.C).toBe(0);
    });

    it("are found by code: no constraint, no waiting message, nothing unread, no word about shifts", () => {
      const typed = parseExport(
        [
          "Ana: I can do Monday",
          "Ben: nice one, well played",
          "Cleo: can’t next week, sorry",
          "Dov: see you all Monday",
          "Eve: maybe Friday?",
          "Fay: great, thanks",
          "Gus: lovely weather",
          "Hal: I'm on holiday",
          "Ivy: back on the 24th",
        ].join("\n"),
      );
      const base = {
        people: typed.authors,
        messages: typed.messages,
        constraints: [chip("Ana", "can", "mon", "all", 1), { ...chip("Fay", "can", "mon", "all", 6), on: false }],
        pile: [{ person: "Eve" }],
        week: WEEK,
      };
      // Ben and Gus wrote nothing about shifts. Cleo, Dov, Hal and Ivy did, by code's word rules;
      // Eve's message waits; Fay has a constraint, though it is switched off.
      expect(noReplyPeople(base)).toEqual(["Ben", "Gus"]);
      // A message that was not read yet keeps its author off the list.
      expect(noReplyPeople({ ...base, unread: new Set([7]) })).toEqual(["Ben"]);
      expect(mayBeAboutShifts("can’t next week, sorry", WEEK)).toBe(true);
      expect(mayBeAboutShifts("I'm away", WEEK)).toBe(true);
      expect(mayBeAboutShifts("back on the 24th", WEEK)).toBe(true);
      expect(mayBeAboutShifts("back on the 3rd", WEEK)).toBe(true);
      expect(mayBeAboutShifts("nice one, well played", WEEK)).toBe(false);
      // A word list, not understanding: a refusal it has no word for is not caught.
      expect(mayBeAboutShifts("sorry, no chance", WEEK)).toBe(false);
    });
  });

  it("a placed name with no message about the shift reads 'no objection found in the chat'", () => {
    const team = ["Ana", "Ben", "Cleo", "Dov", "Eve", "Fay"];
    const active = [
      chip("Ana", "can", "mon", "all", 1),
      chip("Ben", "cannot", "tue", "all", 2),
      ...toConstraints(0, "Dov", [{ day: "mon", part: "evening", kind: "can" }], "hand"),
      ...toConstraints(0, "Eve", [{ day: "mon", part: "evening", kind: "can" }], "asked"),
      chip("Fay", "prefers", "sun", "all", 6),
    ];
    const noReply = on("Cleo");
    const rota = solveWeek(team, active, undefined, noReply);
    expect(verifyRota(rota, team, active, noReply)).toEqual([]);
    const texts = new Map<string, string>();
    let withoutMessage = 0;
    for (const shift of rota.shifts) {
      for (const row of explainShift(rota, shift.index, team, active, new Set(), noReply).rows) {
        if (row.status !== "on") continue;
        const text = placedBecause(row);
        expect(text).not.toMatch(/available|agreed|said they can/i);
        // Backed: a "can" or a "prefers" of that person covers this very shift.
        const backed = active.some(
          (c) => c.person === row.person && c.kind !== "cannot" && covers(c, shift.index),
        );
        expect(isBacked(row)).toBe(backed);
        expect(text.startsWith(NO_OBJECTION)).toBe(!backed);
        if (!backed) withoutMessage += 1;
        texts.set(`${row.person} ${row.basis}${row.liked ? " liked" : ""}`, text);
      }
    }
    expect(withoutMessage).toBeGreaterThan(0);
    expect(texts.get("Cleo unanswered")).toBe(
      "no objection found in the chat. No reply about shifts from them, and you chose to schedule people who did not reply.",
    );
    expect(texts.get("Ben free")).toBe(
      "no objection found in the chat. They gave only exceptions or wishes, and none of them covers this shift:",
    );
    expect(texts.get("Ana offered")).toBe('a message read as "can" covers this shift:');
    expect(texts.get("Dov offered")).toBe('a "can" you added by hand covers this shift:');
    expect(texts.get("Eve offered")).toBe("you recorded a yes for this shift:");
    // Fay only stated a wish: on a Sunday shift the wish is behind her name, elsewhere nothing is.
    expect(texts.get("Fay free liked")).toBe('a "prefers" covers this shift. They gave only exceptions and wishes:');
    expect(texts.get("Fay free")).toBe(
      "no objection found in the chat. They gave only exceptions or wishes, and none of them covers this shift:",
    );
  });

  it("says in plain words when the search stopped at its limit: best found, not proved best", () => {
    const nine = ["A", "B", "C", "D", "E", "F", "G", "H", "I"];
    const active = nine.map((person, index) => chip(person, "cannot", "sun", "evening", index + 1));
    const cut = searchVerdict(solveWeek(nine, active, 3));
    expect(cut.value).toBe("best found");
    expect(cut.hint).toBe("in the time allowed (3 steps), not proved best");
    expect(cut.note).toContain("The search stopped at its limit of 3 steps.");
    expect(cut.note).toContain("the best found in the time allowed, not proved best");

    const two = [chip("A", "can", "mon", "all", 1), chip("B", "can", "mon", "all", 2)];
    const done = searchVerdict(solveWeek(["A", "B"], two));
    expect(done.value).toBe("finished");
    expect(done.note).toBeNull();
    expect(done.hint).toContain("by the solver's own scoring");
    expect(searchVerdict({ proved: false, steps: 15_001 }).note).toContain("limit of 15,000 steps");
  });

  it("names each empty seat and the reasons behind it", async () => {
    const chat = parseExport(CAFE);
    const engine = createScriptedEngine({ brain: () => brain });
    const { chips, pile } = await readAll(engine, chat, WEEK);
    const active = [...chips, ...heldBlocks(pile)];
    const rota = solveWeek(chat.authors, active);
    const gaps = rota.shifts.map((shift) => gapOf(explainShift(rota, shift.index, chat.authors, active)));
    expect(gaps.filter(Boolean).map((gap) => gapLine(gap!))).toEqual([
      'Friday evening: 1 seat empty. 2 ruled out by a "cannot", 6 did not list it.',
    ]);
    expect(gaps[FRI_MORNING]).toBeNull();
    // Everyone in the cafe chat wrote about shifts, so nobody is marked "no reply".
    expect(noReplyPeople({ people: chat.authors, messages: chat.messages, constraints: chips, pile, week: WEEK })).toEqual([]);
    expect(
      gapLine({ shift: 0, short: 2, saidNo: 0, heldNo: 1, notListed: 0, noReply: 1, unconfirmed: 2, atLimit: 3 }),
    ).toBe(
      "Monday morning: 2 seats empty. 1 held back by a message that waits for you, 1 did not reply and is not scheduled, 2 with nothing confirmed, 3 already at the limit of 5 shifts.",
    );
  });

  it("the third sample: two people did not reply, two seats stay empty, and the switch fills them", async () => {
    const chat = parseExport(TUCK_SHOP);
    const week = weekFor(chat, SAMPLE_TODAY);
    const engine = createScriptedEngine({ brain: () => brain });
    const { chips, pile, chatter } = await readAll(engine, chat, week);
    expect(chat.authors).toEqual(["Carla", "Deniz", "Joan", "Musa", "Aisha", "Lena", "Nico", "Bea", "Pete", "Ruth"]);
    expect(chips.map((c) => `${c.person}: ${itemLabel(c)}`)).toEqual([
      "Carla: can · every morning",
      "Deniz: can · every evening",
      "Joan: can · Mon morning",
      "Joan: can · Tue morning",
      "Joan: can · Wed morning",
      "Musa: can · weekdays",
      "Musa: cannot · the weekend",
      "Aisha: can · Sat morning",
      "Aisha: can · Sun morning",
      "Lena: can · Wed evening",
      "Lena: can · Thu evening",
      "Lena: can · Fri evening",
      "Nico: can · Fri evening",
      "Nico: can · Sat evening",
      "Bea: can · Sun evening",
    ]);
    expect(pile).toEqual([]);
    expect(chatter).toEqual([1, 10, 11, 12]);
    const quiet = noReplyPeople({ people: chat.authors, messages: chat.messages, constraints: chips, pile, week });
    expect(quiet).toEqual(["Pete", "Ruth"]);

    // By default: neither is on a shift, two seats are empty, and the page can say which and why.
    const offNow: NoReply = { people: new Set(quiet), schedule: false };
    const rota = solveWeek(chat.authors, chips, undefined, offNow);
    expect(verifyRota(rota, chat.authors, chips, offNow)).toEqual([]);
    expect(rota.filled).toBe(26);
    expect(rota.mostPossible).toBe(26);
    expect(rota.proved).toBe(true);
    expect(rota.load.Pete).toBe(0);
    expect(rota.load.Ruth).toBe(0);
    // Leaving the list out changes nothing: not scheduling them is the default either way.
    expect(solveWeek(chat.authors, chips)).toEqual(rota);
    const lines = rota.shifts
      .map((shift) => gapOf(explainShift(rota, shift.index, chat.authors, chips, new Set(), offNow)))
      .filter(Boolean)
      .map((gap) => gapLine(gap!));
    expect(lines).toEqual([
      "Wednesday morning: 1 seat empty. 5 did not list it, 2 did not reply and are not scheduled, 2 already at the limit of 5 shifts.",
      "Thursday evening: 1 seat empty. 5 did not list it, 2 did not reply and are not scheduled, 2 already at the limit of 5 shifts.",
    ]);
    const wed = explainShift(rota, shiftIndex("wed", "morning"), chat.authors, chips, new Set(), offNow);
    expect(wed.rows.filter((row) => row.status === "no-reply").map((row) => row.person)).toEqual(["Pete", "Ruth"]);
    expect(wed.askOrder.slice(-2)).toEqual(["Pete", "Ruth"]);

    // Switched on: both are scheduled, every seat is filled, and their cells claim no message.
    const onNow: NoReply = { people: new Set(quiet), schedule: true };
    const full = solveWeek(chat.authors, chips, undefined, onNow);
    expect(verifyRota(full, chat.authors, chips, onNow)).toEqual([]);
    expect(full.filled).toBe(28);
    expect(full.proved).toBe(true);
    expect(full.warnings).toEqual([]);
    expect(full.load.Pete).toBe(3);
    expect(full.load.Ruth).toBe(3);
    let cells = 0;
    for (const shift of full.shifts) {
      for (const row of explainShift(full, shift.index, chat.authors, chips, new Set(), onNow).rows) {
        if (row.status !== "on" || !quiet.includes(row.person)) continue;
        cells += 1;
        expect(row.basis).toBe("unanswered");
        expect(row.sources).toEqual([]);
        expect(isBacked(row)).toBe(false);
        expect(placedBecause(row).startsWith(NO_OBJECTION)).toBe(true);
      }
    }
    expect(cells).toBe(6);
  });

  it("the food bank sample runs into the step limit, and the verdict says so", async () => {
    // A known limit, left open by the review: on this sample the search does not finish. If a
    // better search ever does, this test should change to expect "finished".
    const chat = parseExport(FOOD_BANK);
    const engine = createScriptedEngine({ brain: () => brain });
    const { chips, pile } = await readAll(engine, chat, weekFor(chat, SAMPLE_TODAY));
    const active = [...chips, ...heldBlocks(pile)];
    const rota = solveWeek(chat.authors, active);
    expect(rota.proved).toBe(false);
    const verdict = searchVerdict(rota);
    expect(verdict.value).toBe("best found");
    expect(verdict.note).toContain("limit of 15,000 steps");
    expect(verdict.note).toContain("the best found in the time allowed, not proved best");
    // What does not depend on the search finishing still holds.
    expect(rota.filled).toBe(rota.mostPossible);
    expect(verifyRota(rota, chat.authors, active)).toEqual([]);
  });
});

describe("rota: what an audit of the corrections found", () => {
  const off = (...people: string[]): NoReply => ({ people: new Set(people), schedule: false });
  const on = (...people: string[]): NoReply => ({ people: new Set(people), schedule: true });
  const isOpenStatus = (status: string) => status === "offered" || status === "free" || status === "unanswered";

  /** The most seats any arrangement can fill, by trying every one. Only for small weeks. */
  function bruteMost(team: readonly string[], active: readonly Constraint[], noReply?: NoReply): number {
    const pairs: Array<[number, number]> = [];
    team.forEach((person, p) => {
      for (const shift of SHIFTS) {
        if (isOpenStatus(availabilityOf(person, shift.index, active, noReply).status)) pairs.push([p, shift.index]);
      }
    });
    expect(pairs.length).toBeLessThanOrEqual(18);
    const load = team.map(() => 0);
    const seats = SHIFTS.map(() => 0);
    let best = 0;
    const walk = (at: number, filled: number) => {
      if (filled + (pairs.length - at) <= best) return;
      if (at === pairs.length) {
        best = filled;
        return;
      }
      const [p, s] = pairs[at]!;
      if (load[p]! < MAX_SHIFTS && seats[s]! < 2) {
        load[p] = load[p]! + 1;
        seats[s] = seats[s]! + 1;
        walk(at + 1, filled + 1);
        load[p] = load[p]! - 1;
        seats[s] = seats[s]! - 1;
      }
      walk(at + 1, filled);
    };
    walk(0, 0);
    return best;
  }

  it('"the most these constraints allow" is the true maximum: checked against every arrangement of small weeks', () => {
    // The limit of five binds for A, the two seats bind on Monday.
    const four = ["A", "B", "C", "D"];
    const tight = [
      chip("A", "can", "mon", "all", 1),
      chip("A", "can", "tue", "all", 1),
      chip("A", "can", "wed", "all", 1),
      chip("B", "can", "mon", "all", 2),
      chip("C", "can", "mon", "all", 3),
      chip("D", "can", "mon", "morning", 4),
    ];
    expect(bruteMost(four, tight)).toBe(8);
    expect(solveWeek(four, tight).mostPossible).toBe(8);
    expect(solveWeek(four, tight).filled).toBe(8);

    // A person who did not reply, scheduled by choice: open for all fourteen shifts, and still five at most.
    const pair = ["A", "B"];
    const sat = [chip("A", "can", "sat", "all", 1)];
    expect(bruteMost(pair, sat, on("B"))).toBe(7);
    expect(solveWeek(pair, sat, undefined, on("B")).filled).toBe(7);
    expect(bruteMost(pair, sat, off("B"))).toBe(2);
    expect(solveWeek(pair, sat, undefined, off("B")).filled).toBe(2);

    // Seeded small weeks.
    let seed = 7;
    const next = (below: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % below;
    };
    const days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
    const parts = ["morning", "evening", "all"] as const;
    for (let round = 0; round < 40; round++) {
      const team = ["P0", "P1", "P2", "P3"];
      const active: Constraint[] = [];
      team.forEach((person, index) => {
        for (let k = 1 + next(2); k > 0; k--) {
          active.push(chip(person, "can", days[next(3)]!, parts[next(3)]!, index * 10 + k));
        }
        if (next(3) === 0) active.push(chip(person, "cannot", days[next(3)]!, parts[next(3)]!, index * 10 + 9));
      });
      const rota = solveWeek(team, active);
      expect(rota.mostPossible).toBe(bruteMost(team, active));
      expect(rota.filled).toBe(rota.mostPossible);
      expect(verifyRota(rota, team, active)).toEqual([]);
    }
  });

  it('"finished" is true to its hint: on tiny weeks no arrangement scores better by the same scoring', () => {
    // The scoring, written out again here and not taken from logic.ts: an empty seat 10,000; for each
    // person the square of their shifts; 3 for a shift a person with wishes did not ask for; 8 for
    // both shifts of one day; 12 for an evening followed by the next morning.
    const score = (week: readonly string[][], active: readonly Constraint[]) => {
      let cost = 0;
      const load = new Map<string, number>();
      week.forEach((people, index) => {
        cost += (2 - people.length) * 10_000;
        for (const person of people) {
          load.set(person, (load.get(person) ?? 0) + 1);
          const wishes = active.filter((c) => c.person === person && c.kind === "prefers");
          if (wishes.length && !wishes.some((c) => covers(c, index))) cost += 3;
          if (index % 2 === 1 && week[index - 1]!.includes(person)) cost += 8;
          if (index % 2 === 1 && index + 1 < week.length && week[index + 1]!.includes(person)) cost += 12;
        }
      });
      for (const shifts of load.values()) cost += shifts * shifts;
      return cost;
    };
    let seed = 4242;
    const next = (below: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % below;
    };
    const two = ["mon", "tue"] as const;
    const parts = ["morning", "evening", "all"] as const;
    const halves = ["morning", "evening"] as const;
    let bent = 0;
    for (let round = 0; round < 25; round++) {
      // Everyone gives a list inside Monday and Tuesday, so only four shifts are open to anyone.
      const team = Array.from({ length: 3 + next(2) }, (_, index) => `P${index}`);
      const active: Constraint[] = [];
      team.forEach((person, index) => {
        for (let k = 1 + next(3); k > 0; k--) active.push(chip(person, "can", two[next(2)]!, parts[next(3)]!, index * 10 + k));
        if (next(2) === 0) active.push(chip(person, "prefers", two[next(2)]!, halves[next(2)]!, index * 10 + 8));
        if (next(4) === 0) active.push(chip(person, "cannot", two[next(2)]!, halves[next(2)]!, index * 10 + 9));
      });
      const rota = solveWeek(team, active);
      expect(rota.proved).toBe(true);
      expect(searchVerdict(rota).value).toBe("finished");
      expect(verifyRota(rota, team, active)).toEqual([]);

      const options = [0, 1, 2, 3].map((shift) => {
        const able = team.filter((person) => isOpenStatus(availabilityOf(person, shift, active).status));
        const sets: string[][] = [[]];
        able.forEach((a, i) => {
          sets.push([a]);
          for (const b of able.slice(i + 1)) sets.push([a, b]);
        });
        return sets;
      });
      for (let shift = 4; shift < SHIFTS.length; shift++) {
        expect(team.some((person) => isOpenStatus(availabilityOf(person, shift, active).status))).toBe(false);
      }
      const rest: string[][] = Array.from({ length: SHIFTS.length - 4 }, () => []);
      let least = Infinity;
      for (const a of options[0]!) {
        for (const b of options[1]!) {
          for (const c of options[2]!) {
            for (const d of options[3]!) least = Math.min(least, score([a, b, c, d, ...rest], active));
          }
        }
      }
      expect(score(rota.shifts.map((shift) => shift.people), active)).toBe(least);
      bent += rota.warnings.length + rota.unliked;
    }
    // The weeks were not all easy: soft rules had to be bent in some.
    expect(bent).toBeGreaterThan(0);
  });

  it("a rota that fills fewer seats than the separate count allows does not pass the check", () => {
    const team = ["A", "B", "C"];
    const active = team.map((person, index) => chip(person, "can", "any", "all", index + 1));
    const rota = solveWeek(team, active);
    expect(rota.filled).toBe(15);
    expect(verifyRota(rota, team, active)).toEqual([]);
    const at = rota.shifts.findIndex((shift) => shift.people.length > 0);
    const thinner = {
      ...rota,
      filled: rota.filled - 1,
      shifts: rota.shifts.map((shift) =>
        shift.index === at ? { ...shift, people: shift.people.slice(1), short: shift.short + 1 } : shift,
      ),
    };
    // Every hard rule holds and every count adds up; only the maximum is missed.
    expect(verifyRota(thinner, team, active)).toEqual(["14 seats are filled, and the separate count says 15 can be."]);
  });

  it("a yes recorded for one shift is not 'nothing confirmed', and the switch cannot widen it", () => {
    const team = ["A", "B", "C"];
    const yes = toConstraints(0, "C", [{ day: "fri", part: "evening", kind: "can" }], "asked");
    const active = [chip("A", "can", "any", "all", 1), chip("B", "can", "any", "all", 2), ...yes];
    // Once a constraint carries the name, the person is off the no-reply list.
    expect(
      noReplyPeople({
        people: team,
        messages: [{ line: 3, author: "C", text: "lovely weather" }],
        constraints: active,
        pile: [],
        week: WEEK,
      }),
    ).toEqual([]);
    // A stale list that still names C opens nothing more, with the switch off or on.
    for (const noReply of [undefined, off("C"), on("C")]) {
      expect(summaryOf("C", active, noReply)).toEqual({ mode: "asked", open: 1 });
      const rota = solveWeek(team, active, undefined, noReply);
      expect(verifyRota(rota, team, active, noReply)).toEqual([]);
      expect(rota.load.C).toBe(1);
      expect(rota.shifts[FRI_EVENING]!.people).toContain("C");
      expect(availabilityOf("C", FRI_MORNING, active, noReply).status).toBe("silent");
    }
    // A held "cannot" alone is still nothing confirmed, and a yes next to it is still only a yes.
    const held = toConstraints(9, "C", [{ day: "wed", part: "all", kind: "cannot" }], "held");
    expect(summaryOf("C", held)).toEqual({ mode: "silent", open: 0 });
    expect(summaryOf("C", [...held, ...yes])).toEqual({ mode: "asked", open: 1 });
  });

  it("no placed name claims a message that is not there, on seeded weeks with every kind of constraint", () => {
    let seed = 99;
    const next = (below: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % below;
    };
    const days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun", "weekdays", "weekend", "any"] as const;
    const single = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
    const parts = ["morning", "evening", "all"] as const;
    const halves = ["morning", "evening"] as const;
    const kinds = ["can", "cannot", "prefers"] as const;
    const origins = ["model", "picked", "hand"] as const;
    let placed = 0;
    let bare = 0;
    for (let round = 0; round < 40; round++) {
      const team = Array.from({ length: 3 + next(6) }, (_, index) => `P${index}`);
      const active: Constraint[] = [];
      const quiet: string[] = [];
      team.forEach((person, index) => {
        const count = next(4);
        if (count === 0) {
          quiet.push(person);
          return;
        }
        for (let k = count; k > 0; k--) {
          const item = { day: days[next(10)]!, part: parts[next(3)]!, kind: kinds[next(3)]! };
          active.push(...toConstraints(index * 10 + k, person, [item], origins[next(3)]!));
        }
        if (next(4) === 0) {
          active.push(...toConstraints(0, person, [{ day: single[next(7)]!, part: halves[next(2)]!, kind: "can" }], "asked"));
        }
        if (next(4) === 0) {
          active.push(...toConstraints(index * 10 + 9, person, [{ day: single[next(7)]!, part: "all", kind: "cannot" }], "held"));
        }
      });
      const noReply: NoReply = { people: new Set(quiet), schedule: round % 2 === 0 };
      const rota = solveWeek(team, active, 2_000, noReply);
      expect(verifyRota(rota, team, active, noReply)).toEqual([]);
      for (const shift of rota.shifts) {
        for (const row of explainShift(rota, shift.index, team, active, new Set(), noReply).rows) {
          if (row.status !== "on") continue;
          placed += 1;
          const text = placedBecause(row);
          expect(text).not.toMatch(/available|agreed|said they can/i);
          // A "can", a "prefers" or a recorded yes of that very person covers that very shift, or the
          // text says that nothing does.
          const backed = active.some((c) => c.person === row.person && c.kind !== "cannot" && covers(c, shift.index));
          expect(text.startsWith(NO_OBJECTION)).toBe(!backed);
          expect(isBacked(row)).toBe(backed);
          if (!backed) bare += 1;
          // Nobody without a reply is placed unless that was switched on.
          if (quiet.includes(row.person)) expect(noReply.schedule).toBe(true);
        }
      }
    }
    expect(placed).toBeGreaterThan(300);
    expect(bare).toBeGreaterThan(50);
  });

  it("a search cut at once still says best found, and never finished", () => {
    const nine = ["A", "B", "C", "D", "E", "F", "G", "H", "I"];
    const active = nine.map((person, index) => chip(person, "cannot", "sun", "evening", index + 1));
    for (const budget of [0, 1, 2, 3]) {
      const rota = solveWeek(nine, active, budget);
      const verdict = searchVerdict(rota);
      expect(rota.proved).toBe(false);
      expect(verdict.value).toBe("best found");
      expect(verdict.hint).toContain("not proved best");
      expect(verdict.note).toContain(`limit of ${budget} steps`);
      expect(verdict.note).toContain("not proved best");
      // What the note says does not depend on the search still holds.
      expect(rota.filled).toBe(rota.mostPossible);
      expect(verifyRota(rota, nine, active)).toEqual([]);
    }
    // The words follow `proved` and nothing else.
    expect(searchVerdict({ proved: true, steps: 15_001 }).value).toBe("finished");
    expect(searchVerdict({ proved: true, steps: 15_001 }).note).toBeNull();
    expect(searchVerdict({ proved: false, steps: 1 }).value).toBe("best found");
  });

  it("a refusal with no day in it is on code's wider list, so a wrong chit-chat label does not drop it unseen", () => {
    // The narrow rule (a day, a part of the day, the whole week) misses these; the wide one does not.
    for (const text of ["actually can't next week, sorry", "count me out", "I'm away", "only two shifts for me please"]) {
      expect(mentionsShifts(text)).toBe(false);
      expect(mayBeAboutShifts(text, WEEK)).toBe(true);
    }
    // The wide rule holds everything the narrow one does, on every bundled message.
    for (const sample of SAMPLES) {
      const chat = parseExport(sample.text);
      const week = weekFor(chat, SAMPLE_TODAY);
      for (const message of chat.messages) {
        if (mentionsShifts(message.text, dateHints(message.text, week))) {
          expect(mayBeAboutShifts(message.text, week)).toBe(true);
        }
      }
    }
    // Still a word list: these are on neither.
    expect(mayBeAboutShifts("sorry, no chance", WEEK)).toBe(false);
    expect(mayBeAboutShifts("lovely weather", WEEK)).toBe(false);
  });

  it("a person whose only message was cut off a long export shows as no reply, and gets no shift by default", () => {
    // A stated limit: the page reads the last messages only, and says so next to the paste box.
    const typed = parseExport(["Old: can't do any day next week", "Ana: any shift works", "Ben: any shift works"].join("\n"));
    const read = typed.messages.slice(-2);
    const active = [chip("Ana", "can", "any", "all", 2), chip("Ben", "can", "any", "all", 3)];
    const quiet = noReplyPeople({ people: typed.authors, messages: read, constraints: active, pile: [], week: WEEK });
    expect(quiet).toEqual(["Old"]);
    const rota = solveWeek(typed.authors, active, undefined, off(...quiet));
    expect(rota.load.Old).toBe(0);
    expect(verifyRota(rota, typed.authors, active, off(...quiet))).toEqual([]);
    // With all three messages read, the same person is not on the list.
    expect(noReplyPeople({ people: typed.authors, messages: typed.messages, constraints: active, pile: [], week: WEEK })).toEqual([]);
  });

  it("does not take a system notice with a colon inside a quoted group name for a person", () => {
    const chat = parseExport(
      [
        '17/12/2026, 18:40 - Noam created group "Rota: Cafe Luna"',
        "17/12/2026, 18:42 - Noam: who can work next week?",
        "17/12/2026, 18:45 - Dana: can do Monday",
      ].join("\n"),
    );
    // Before: a tenth "person" named after the notice, who would show as "no reply".
    expect(chat.authors).toEqual(["Noam", "Dana"]);
    expect(chat.skipped).toBe(1);
    expect(chat.messages.map((message) => message.line)).toEqual([2, 3]);
    // The bundled export still parses as before.
    expect(parseExport(CAFE).authors).toHaveLength(9);
  });

  it("the page's words keep to the corrections: even spread, one line on the law, the switch, no overclaim", async () => {
    // The project has no Node types: the module name is put together so that TypeScript does not look for them.
    const { readFileSync } = (await import(/* @vite-ignore */ `node:${"fs"}`)) as {
      readFileSync(path: URL, encoding: "utf8"): string;
    };
    const here = import.meta.url;
    const source = (name: string) => readFileSync(new URL(`../../demos/rota/${name}`, here), "utf8");
    const page = source("index.tsx");
    const logic = source("logic.ts");
    // Class names aside, the page never says "fair", "optimal", "is available" or "agreed".
    const words = page.replace(/rota-fair[\w-]*/g, "");
    expect(words).not.toMatch(/\bfair|\boptimal|is available|\bagreed\b|guarantee/i);
    expect(page).not.toContain("\u2014");
    expect(page.split("rest-time or working-hours law").length - 1).toBe(1);
    expect(page).toContain("Also schedule people who did not reply");
    expect(page).toContain("a small set of blocking constraints read from the chat");
    expect(page).toContain("even spread of shifts");
    expect(page).toContain("not a complete rota");
    expect(logic).toContain("the best found in the time allowed, not proved best");

    const said = [rotaMeta.tagline, rotaMeta.modelJob, rotaMeta.codeJob, rotaMeta.whyLocal, rotaMeta.newHere];
    for (const text of said) {
      expect(text).not.toMatch(/\bfair|\boptimal|guarantee|\bproves?\b|nobody does|does not exist|the first\b|revolutionary|\u2014/i);
    }
    expect(rotaMeta.codeJob).toContain("a small set of blocking constraints read from the chat");
    expect(rotaMeta.codeJob).toContain("even spread of shifts");
    expect(rotaMeta.codeJob).toContain("at most two people a shift");
    expect(rotaMeta.whyLocal).toContain("goes to that server");
    expect(rotaMeta.whyLocal).toContain("was not measured here");
    expect(rotaMeta.newHere).toContain("MeetMate");
    expect(rotaMeta.newHere).toContain("We found no");
  });
});

describe("rota: the page, drawn without a browser", () => {
  /** The words a visitor reads: the markup without its tags. */
  const textOf = (html: string) =>
    html
      .replace(/<[^>]+>/g, " ")
      .replace(/&quot;/g, '"')
      .replace(/&#x27;/g, "'")
      .replace(/&amp;/g, "&")
      .replace(/\s+/g, " ")
      .trim();
  const OVERCLAIM = /is available|\bagreed\b|\bfair\b|\bfairness\b|\boptimal\b|guarantee|\u2014/i;
  const nothing = () => undefined;
  /** What each of the grid's cells is called for a screen reader. */
  const cellLabels = (html: string) =>
    [...html.matchAll(/class="rota-cell[^"]*" aria-pressed="[^"]*" aria-label="([^"]*)"/g)].map((match) => match[1]!);

  /** Reads a bundled chat with the scripted stand-in, solves it and draws the week as the page does. */
  async function draw(sample: string, schedule: boolean, selected: number | null = null, unread = 0) {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { WeekView } = await import("../../demos/rota/index.js");
    const chat = parseExport(sample);
    const week = weekFor(chat, SAMPLE_TODAY);
    const engine = createScriptedEngine({ brain: () => brain });
    const { chips, pile } = await readAll(engine, chat, week);
    const active = [...chips, ...heldBlocks(pile)];
    const quiet = noReplyPeople({ people: chat.authors, messages: chat.messages, constraints: chips, pile, week });
    const noReply: NoReply = { people: new Set(quiet), schedule };
    const rota = solveWeek(chat.authors, active, undefined, noReply);
    const explained = rota.shifts.map((shift) =>
      explainShift(rota, shift.index, chat.authors, active, pendingOffers(pile, shift.index), noReply),
    );
    const html = renderToStaticMarkup(
      createElement(WeekView, {
        rota,
        explained,
        broken: verifyRota(rota, chat.authors, active, noReply),
        week,
        people: chat.authors,
        active,
        noReply,
        byLine: new Map(chat.messages.map((message) => [message.line, message])),
        selected,
        onSelect: nothing,
        onJump: nothing,
        pile,
        unread,
        asks: {},
        askTo: {},
        copied: null,
        onPickAsk: nothing,
        onWriteAsk: nothing,
        onStopAsk: nothing,
        onSaidYes: nothing,
        onCopy: nothing,
      }),
    );
    return { html, text: textOf(html), rota };
  }

  it("opens with the switch off, the law line once, the draft line and one primary button", async () => {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { EngineProvider } = await import("../../demos/kit/EngineContext.js");
    const { default: Demo } = await import("../../demos/rota/index.js");
    const html = renderToStaticMarkup(createElement(EngineProvider, null, createElement(Demo)));
    const text = textOf(html);
    expect(html.match(/btn-primary/g)?.length).toBe(1);
    expect(text).toContain("Read the chat");
    // The switch is on the page before anything is read, and it is off.
    expect(text).toContain("Also schedule people who did not reply");
    expect(html.match(/type="checkbox"/g)?.length).toBe(1);
    expect(html).not.toContain('checked=""');
    expect(text).toContain("Off by default.");
    expect(text).toContain("a week that satisfies a small set of blocking constraints read from the chat");
    expect(text).toContain("two limits fixed in this demo (at most 2 people a shift, at most 5 shifts each)");
    expect(text).toContain("even spread of shifts");
    expect(text).toContain("It is a draft to check, not a complete rota: a message may have been read wrongly");
    expect(text.split("The page knows nothing about rest-time or working-hours law.").length - 1).toBe(1);
    expect(text).toContain("Fictional.");
    expect(text).not.toMatch(OVERCLAIM);
    // Loading React and the page's modules takes a moment on a busy machine.
  }, 20_000);

  it("the third sample by default: the empty seats are named with their reasons, and nobody without a reply is placed", async () => {
    const { html, text } = await draw(TUCK_SHOP, false, shiftIndex("wed", "morning"));
    expect(text).toContain("26 of 28");
    expect(text).toContain("Empty seats, and why");
    expect(text).toContain(
      "Wednesday morning: 1 seat empty. 5 did not list it, 2 did not reply and are not scheduled, 2 already at the limit of 5 shifts.",
    );
    expect(text).toContain(
      "Thursday evening: 1 seat empty. 5 did not list it, 2 did not reply and are not scheduled, 2 already at the limit of 5 shifts.",
    );
    expect(text).toContain("26 of 28 seats is the most these constraints allow, by a count that is separate from the search.");
    // In the open cell: what may fill the seat here (no waiting message, no "cannot"), who did not reply and why they are not on it.
    expect(text).toContain(
      'One seat is empty. Ways that may fill it: switch on "Also schedule people who did not reply" or record a yes below.',
    );
    expect(text).toContain('Pete and Ruth: not scheduled, because "Also schedule people who did not reply" is off.');
    // Neither name is in any cell of the grid.
    const cells = cellLabels(html);
    expect(cells).toHaveLength(14);
    expect(cells.some((label) => /Pete|Ruth/.test(label))).toBe(false);
    expect(text).toMatch(/Pete\s+0 shifts, no reply/);
    expect(text).not.toMatch(OVERCLAIM);
  }, 20_000);

  it("the third sample with the switch on: such a cell says 'no objection found in the chat' in words, not by its outline alone", async () => {
    const { html, text } = await draw(TUCK_SHOP, true, shiftIndex("mon", "morning"));
    expect(text).toContain("28 of 28");
    expect(text).not.toContain("Empty seats, and why");
    // Six placed names have no message behind them. Each carries the words as a tooltip and in its cell's label.
    expect(html.match(/title="no objection found in the chat"/g)?.length).toBe(6);
    const cells = cellLabels(html);
    expect(cells).toHaveLength(14);
    const named = cells.filter((label) => /Pete|Ruth/.test(label));
    expect(named.length).toBeGreaterThan(0);
    for (const label of named) expect(label).toMatch(/(Pete|Ruth) \(no objection found in the chat\)/);
    expect(cells.filter((label) => label.includes("no objection found in the chat")).join(" ").match(/no objection/g)?.length).toBe(6);
    // The open cell (Monday morning, with Pete on it) says it in a sentence, and claims no message.
    expect(text).toContain(
      "no objection found in the chat. No reply about shifts from them, and you chose to schedule people who did not reply.",
    );
    expect(text).toMatch(/Pete\s+3 shifts, no reply/);
    expect(text).not.toMatch(OVERCLAIM);
  }, 20_000);

  it("the first sample: a name placed with only exceptions behind it says so, and waiting messages are counted out loud", async () => {
    const { text } = await draw(CAFE, false, shiftIndex("tue", "morning"));
    expect(text).toContain("27 of 28");
    expect(text).toContain('Friday evening: 1 seat empty. 2 ruled out by a "cannot", 6 did not list it.');
    expect(text).toContain(
      'Not counted yet: 4 messages that wait in "Needs your eye". Only a "cannot" the model read in a waiting message blocks until you decide. The week may change when they are settled.',
    );
    // Shira only said when she cannot work. On Tuesday morning nothing of hers is about the shift.
    expect(text).toContain(
      "no objection found in the chat. They gave only exceptions or wishes, and none of them covers this shift:",
    );
    expect(text).toContain('A message from Shira still waits in "Needs your eye" (line 14). It may change this.');
    expect(text).toContain('a message read as "can" covers this shift:');
    expect(text).not.toMatch(OVERCLAIM);

    // The short shift, open: who to ask, and what has to change. Unread messages are counted too.
    const short = await draw(CAFE, false, FRI_EVENING, 3);
    expect(short.text).toContain(
      'One seat is empty. Ways that may fill it: decide a waiting message, switch a "cannot" off or record a yes below.',
    );
    expect(short.text).toContain("Who to ask");
    expect(short.text).toContain('Yael has a message waiting in "Needs your eye" that may already offer this shift.');
    expect(short.text).toContain('Not counted yet: 3 messages that are not read and 4 messages that wait in "Needs your eye".');
    expect(short.text).not.toMatch(OVERCLAIM);
  }, 20_000);

  it("the second sample: the search stops at its limit and the page says best found, not proved best", async () => {
    const { text, rota } = await draw(FOOD_BANK, false);
    expect(rota.proved).toBe(false);
    expect(text).toContain("best found");
    expect(text).toContain("in the time allowed (15,000 steps), not proved best");
    expect(text).toContain(
      "The search stopped at its limit of 15,000 steps. This week is the best found in the time allowed, not proved best:",
    );
    expect(text).not.toContain("finished");
    expect(text).not.toContain("no arrangement scores better");
    expect(text).toContain("The search stopped at its step limit, so a week without this may exist.");
    expect(text).toContain('Not counted yet: 1 message that waits in "Needs your eye".');
    expect(text).not.toMatch(OVERCLAIM);
  }, 20_000);
});
