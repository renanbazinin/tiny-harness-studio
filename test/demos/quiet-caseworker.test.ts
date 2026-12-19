import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EngineProvider } from "../../demos/kit/EngineContext.js";
import { createScriptedEngine, isAbort, type ScriptedBrain } from "../../demos/kit/engine.js";
import { brain } from "../../demos/quiet-caseworker/brain.js";
import {
  COUNTING_LINES,
  LETTER_SUPPORT,
  MAX_TEXT,
  ORDINANCE,
  ORDINANCE_AS_OF,
  RULES,
  SAMPLES,
  TODAY,
} from "../../demos/quiet-caseworker/data.js";
import {
  emptyNotes,
  explainRule,
  hedges,
  plainPrompt,
  readPrompt,
  readSituation,
  type CallRecord,
  type FactNote,
} from "../../demos/quiet-caseworker/flow.js";
import QuietCaseworker from "../../demos/quiet-caseworker/index.js";
import { meta } from "../../demos/quiet-caseworker/meta.js";
import {
  CLAIM_WORDS,
  CLOSE_HEADLINE,
  CLOSE_NOTE,
  CLOSE_PERCENT,
  DRAFT_NOTE,
  FACTS,
  FACT_ORDER,
  MISSING,
  NOT_APPLICABLE,
  WORK,
  addDays,
  atomsOf,
  checkLetterCitations,
  checkLetterTone,
  checkNumberReply,
  checkPlain,
  cleanState,
  closeCalls,
  convertDuration,
  decide,
  describeCond,
  describeSays,
  draftDateNote,
  draftLetters,
  emptyFacts,
  factsIn,
  figuresOf,
  fillPoint,
  fillSays,
  formatDate,
  formatMonths,
  inSeason,
  known,
  lineOf,
  nextQuestion,
  notWorthAsking,
  numbersIn,
  ordinanceFrom,
  percent,
  periodRead,
  screen,
  standingOf,
  stillOpen,
  tally,
  truthOf,
  verifyCitation,
  verifyCounting,
  verifyLine,
  weigh,
  withFact,
  withinClose,
  type Cond,
  type FactId,
  type FactState,
  type Facts,
  type Rule,
} from "../../demos/quiet-caseworker/logic.js";
import {
  AuditPanel,
  FactChip,
  FollowUp,
  LetterCaution,
  LetterView,
  MarkedText,
  RuleRow,
  Settled,
  type PlainView,
} from "../../demos/quiet-caseworker/parts.js";

const AMIRA = SAMPLES[0]!.text;
const rule = (id: string): Rule => RULES.find((candidate) => candidate.id === id)!;
const facts = (given: Partial<Record<FactId, FactState>>): Facts => ({ ...emptyFacts(), ...given });
const outcomes = (given: Facts) => Object.fromEntries(screen(RULES, given, ORDINANCE, TODAY).map((r) => [r.rule.id, r.outcome]));

/** What Amira's paragraph says, as checked facts. */
const AMIRA_FACTS = facts({
  age: known(34),
  children: known(2),
  income: known(5800),
  renting: known(true),
  work: known("part time"),
  noticeDays: known(21),
});

describe("quiet-caseworker: numbers written in a text", () => {
  it("finds digits, grouped amounts, number words and the unit of time after them", () => {
    const tokens = numbersIn(AMIRA);
    expect(tokens.map((token) => [token.raw, token.value, token.unit])).toEqual([
      ["34", 34, null],
      ["two", 2, null],
      ["5,800", 5800, null],
      ["3", 3, "week"],
    ]);
    expect(AMIRA.slice(tokens[3]!.start, tokens[3]!.unitEnd)).toBe("3 weeks");
  });

  it("reads other ways people write numbers", () => {
    const values = (text: string) => numbersIn(text).map((token) => token.value);
    expect(values("I earn 5.800, or 5 800, or 5800.50, or 5.8k")).toEqual([5800, 5800, 5801, 5800]);
    expect(values("thirty-four years old with no kids")).toEqual([34, 0]);
    expect(numbersIn("the rent goes up in a month")[0]).toMatchObject({ value: 1, unit: "month", written: "word" });
    expect(values("someone, none of them, B12 and mp3")).toEqual([]);
    expect(numbersIn("22 years old")[0]).toMatchObject({ value: 22, unit: "year" });
  });

  it("converts units itself, by the ordinance's own counting", () => {
    expect(convertDuration(3, "week", "days")).toMatchObject({ value: 21, sum: "3 weeks × 7 = 21 days" });
    expect(convertDuration(2, "month", "days")).toMatchObject({ value: 60, sum: "2 months × 30 = 60 days" });
    expect(convertDuration(45, "day", "days")).toEqual({ value: 45, sum: null, used: [] });
    expect(convertDuration(22, "year", "months")).toMatchObject({ value: 264, sum: "22 years × 12 = 264 months" });
    expect(convertDuration(6, "week", "months").value).toBe(1);
    const counting = verifyCounting(ORDINANCE, COUNTING_LINES);
    expect([counting.week.ok, counting.month.ok, counting.year.ok]).toEqual([true, true, true]);
    expect(verifyCounting(ORDINANCE, { week: 19, month: 19, year: 20 }).week.ok).toBe(false);
  });
});

describe("quiet-caseworker: a number is kept only if the visitor wrote it", () => {
  const tokens = numbersIn(AMIRA);
  const none = new Map<number, FactId>();

  it("keeps a number that is in the text, and converts a length of time", () => {
    expect(checkNumberReply("34", "age", tokens, none)).toMatchObject({ kind: "kept", value: 34, tokenIndex: 0 });
    expect(checkNumberReply("The person has two kids.", "children", tokens, none)).toMatchObject({ kind: "kept", value: 2 });
    expect(checkNumberReply("about 5800 a month", "income", tokens, none)).toMatchObject({ kind: "kept", value: 5800 });
    expect(checkNumberReply("3 weeks", "noticeDays", tokens, none)).toMatchObject({
      kind: "kept",
      value: 21,
      said: "3 weeks",
      sum: "3 weeks × 7 = 21 days",
    });
  });

  it("refuses a number the model made up, also when it did the sum itself", () => {
    expect(checkNumberReply("6,000", "income", tokens, none)).toEqual({
      kind: "refused",
      problem: '"6,000" is not written in the text.',
    });
    expect(checkNumberReply("21 days", "noticeDays", tokens, none)).toEqual({
      kind: "refused",
      problem: '"21 days" is not written in the text.',
    });
    expect(checkNumberReply("3 months", "noticeDays", tokens, none).kind).toBe("refused");
    expect(checkNumberReply("3", "noticeDays", tokens, none)).toMatchObject({ kind: "refused" });
    expect(checkNumberReply("soon", "noticeDays", tokens, none)).toEqual({
      kind: "refused",
      problem: "The reply held no number.",
    });
  });

  it("refuses a length of time as money or as a count", () => {
    expect(checkNumberReply("3", "rent", tokens, none)).toEqual({
      kind: "refused",
      problem: '"3" stands in the text as "3 weeks", a length of time.',
    });
    expect(checkNumberReply("3", "children", tokens, none).kind).toBe("refused");
  });

  it("never lets one written number serve two facts", () => {
    const claims = new Map<number, FactId>([[0, "age"]]);
    expect(checkNumberReply("34", "children", tokens, claims)).toEqual({
      kind: "refused",
      problem: '"34" is already used for "Age".',
    });
    // Two written 2s can serve two facts, each its own.
    const twice = numbersIn("2 kids, and I have lived here for 2 years");
    const first = checkNumberReply("2 years", "tenancyMonths", twice, none);
    expect(first).toMatchObject({ kind: "kept", value: 24, tokenIndex: 1 });
    expect(checkNumberReply("2", "children", twice, new Map([[1, "tenancyMonths"]]))).toMatchObject({
      kind: "kept",
      tokenIndex: 0,
    });
  });

  it("refuses a number that cannot be right for the fact, and reads 'not said'", () => {
    const text = numbersIn("I'm 34 and I owe 9 crowns");
    expect(checkNumberReply("9", "age", text, none)).toMatchObject({ kind: "refused" });
    expect(checkNumberReply("NONE", "age", text, none)).toEqual({ kind: "not-said" });
    expect(checkNumberReply("The text does not say.", "rent", text, none)).toEqual({ kind: "not-said" });
    expect(checkNumberReply("", "rent", text, none)).toEqual({ kind: "not-said" });
    // NONE is the answer; a number in the chatter after it is not taken for the fact.
    expect(checkNumberReply("NONE. The text only gives 34, the person's age.", "rent", text, none)).toEqual({ kind: "not-said" });
    expect(checkNumberReply('"None" (9 crowns is a debt, not rent)', "rent", text, none)).toEqual({ kind: "not-said" });
    expect(checkNumberReply("a month", "noticeDays", numbersIn("rent goes up in a month"), none)).toMatchObject({
      kind: "kept",
      value: 30,
    });
  });

  it("accepts only legal states from the form", () => {
    expect(cleanState("age", known(34.4))).toEqual(known(34));
    expect(cleanState("age", known(500))).toEqual(MISSING);
    expect(cleanState("age", known(-1))).toEqual(MISSING);
    expect(cleanState("work", known("astronaut" as never))).toEqual(MISSING);
    expect(cleanState("renting", known(1))).toEqual(MISSING);
    expect(cleanState("age", NOT_APPLICABLE)).toEqual(MISSING);
    expect(cleanState("rent", NOT_APPLICABLE)).toEqual(NOT_APPLICABLE);
    expect(withFact(emptyFacts(), "children", known(2)).children).toEqual(known(2));
  });
});

describe("quiet-caseworker: the rule table and the ordinance", () => {
  it("has twelve rules, each resting on a line that holds its figures", () => {
    expect(RULES).toHaveLength(12);
    expect(new Set(RULES.map((r) => r.id)).size).toBe(12);
    for (const r of RULES) {
      const check = verifyCitation(r, ORDINANCE);
      expect(check, `${r.id} cites L${r.line}`).toMatchObject({ ok: true, missing: [] });
      expect(check.text.length).toBeGreaterThan(20);
    }
    expect(rule("R1").line).toBe(41);
    expect(lineOf(ORDINANCE, 41)).toContain("no fewer than 60 days' written notice");
    expect(rule("R4").line).toBe(88);
    expect(lineOf(ORDINANCE, 88)).toContain("7,200 crowns");
    expect(figuresOf(rule("R2"))).toEqual(["60", "90"]);
    expect(figuresOf(rule("R10"))).toEqual(["full time", "part time", "1", "6,500"]);
    expect(figuresOf(rule("R12"))).toEqual(["1", "65", "28", "1 December", "28 February"]);
  });

  it("withholds a result whose citation fails: no such line, a blank line, or the wrong figure", () => {
    const base = rule("R1");
    const noLine = screen([{ ...base, line: 400 }], AMIRA_FACTS, ORDINANCE, TODAY)[0]!;
    expect(noLine.outcome).toBe("withheld");
    expect(noLine.citation.problem).toBe("The ordinance has no line 400.");

    expect(verifyCitation({ ...base, line: 40 }, ORDINANCE)).toMatchObject({ ok: false, missing: ["60"] });
    expect(verifyCitation({ ...base, line: 39 }, ORDINANCE).problem).toBe("Line 39 is blank.");
    expect(verifyLine(ORDINANCE, 0, []).ok).toBe(false);
    expect(verifyLine(ORDINANCE, 1.5, []).ok).toBe(false);

    // A lawyer changes the threshold but not the ordinance: the citation no longer holds.
    const edited: Rule = { ...base, when: { all: [{ renting: true }, { fact: "noticeDays", op: "<", value: 45 }] } };
    expect(screen([edited], AMIRA_FACTS, ORDINANCE, TODAY)[0]).toMatchObject({
      outcome: "withheld",
      citation: { ok: false, missing: ["45"] },
    });
    // The ordinance changes under the rule.
    const changed = ordinanceFrom("Riverbend Housing Ordinance", ORDINANCE.lines.join("\n").replace("60 days' written", "30 days' written"));
    expect(screen([base], AMIRA_FACTS, changed, TODAY)[0]!.outcome).toBe("withheld");
    // A verdict or a letter sentence may not state a figure the line lacks either.
    expect(verifyCitation({ ...base, met: "Notice not valid: 75 days required" }, ORDINANCE).missing).toEqual(["75"]);
    // A withheld rule asks for nothing and counts as no result.
    const held = screen([{ ...base, line: 400 }], emptyFacts(), ORDINANCE, TODAY);
    expect(nextQuestion(held)).toBeNull();
    expect(tally(held)).toMatchObject({ withheld: 1, met: 0, cited: 0 });
  });

  it("describes a condition in words for the audit table", () => {
    expect(describeCond(rule("R1").when)).toBe("renting and notice under 60 days");
    expect(describeCond(rule("R3").when)).toBe("renting and time in the home under 12 months and a notice was received");
    expect(describeCond(rule("R7").when)).toBe("renting and income at most 4,000 crowns and rent over 40% of income");
    expect(describeCond(rule("R12").when)).toBe("renting and (children at least 1 or age at least 65)");
    expect(factsIn(rule("R12").when)).toEqual(["age", "children", "renting"]);
  });
});

describe("quiet-caseworker: deciding rules with facts missing", () => {
  it("decides Amira's case and asks only for the fact that can still change a result", () => {
    const results = screen(RULES, AMIRA_FACTS, ORDINANCE, TODAY);
    expect(Object.fromEntries(results.map((r) => [r.rule.id, r.outcome]))).toEqual({
      R1: "met",
      R2: "open",
      R3: "open",
      R4: "met",
      R5: "not-met",
      R6: "not-met",
      R7: "not-met",
      R8: "not-met",
      R9: "not-met",
      R10: "met",
      R11: "not-met",
      R12: "met",
    });
    const question = nextQuestion(results)!;
    expect(question.fact).toBe("tenancyMonths");
    expect(question.rules.map((r) => r.id)).toEqual(["R2", "R3"]);
    // The rent is missing too, but with an income of 5,800 no rent could change anything.
    expect(notWorthAsking(results, AMIRA_FACTS)).toEqual(["rent"]);
    expect(tally(results)).toEqual({ met: 4, "not-met": 6, open: 2, withheld: 0, close: 0, cited: 12 });
    expect(results.find((r) => r.rule.id === "R12")!.inForceToday).toBe(true);

    const eight = withFact(AMIRA_FACTS, "tenancyMonths", known(8));
    expect(outcomes(eight)).toMatchObject({ R2: "not-met", R3: "met" });
    expect(nextQuestion(screen(RULES, eight, ORDINANCE, TODAY))).toBeNull();
    const sixYears = withFact(AMIRA_FACTS, "tenancyMonths", known(72));
    expect(outcomes(sixYears)).toMatchObject({ R2: "met", R3: "not-met" });
  });

  it("asks for the rent only once the income makes it matter", () => {
    const poorer = withFact(withFact(AMIRA_FACTS, "income", known(3500)), "tenancyMonths", known(30));
    const results = screen(RULES, poorer, ORDINANCE, TODAY);
    expect(nextQuestion(results)).toMatchObject({ fact: "rent" });
    expect(outcomes(withFact(poorer, "rent", known(1400)))).toMatchObject({ R7: "not-met" });
    expect(outcomes(withFact(poorer, "rent", known(1401)))).toMatchObject({ R7: "met" });
    expect(outcomes(withFact(poorer, "rent", NOT_APPLICABLE))).toMatchObject({ R7: "not-met" });
  });

  it("settles a rule that quick logic leaves open when no answer could change it", () => {
    // Rent 0 can never be over 40% of any income: decided, though the income is missing.
    const given = facts({ renting: known(true), rent: known(0) });
    expect(truthOf(rule("R7").when, given)).toBeNull();
    expect(decide(rule("R7").when, given)).toEqual({ truth: false, dependsOn: [] });
    // With a real rent, the income decides.
    expect(decide(rule("R7").when, facts({ renting: known(true), rent: known(1000) }))).toEqual({
      truth: null,
      dependsOn: ["income"],
    });
  });

  it("treats 'does not apply' as a fact: no notice means no notice rule", () => {
    const noNotice = withFact(withFact(AMIRA_FACTS, "noticeDays", NOT_APPLICABLE), "tenancyMonths", known(5));
    expect(outcomes(noNotice)).toMatchObject({ R1: "not-met", R2: "not-met", R3: "not-met" });
    // A missing notice keeps the first-year freeze open: "none" is one of the answers tried.
    const unknownNotice = withFact(withFact(AMIRA_FACTS, "noticeDays", MISSING), "tenancyMonths", known(5));
    const r3 = screen(RULES, unknownNotice, ORDINANCE, TODAY).find((r) => r.rule.id === "R3")!;
    expect(r3).toMatchObject({ outcome: "open", dependsOn: ["noticeDays"] });
  });

  it("lets the visitor skip a question: the next one is asked, and the skipped fact's rules stay open", () => {
    const renter = facts({ renting: known(true) });
    const results = screen(RULES, renter, ORDINANCE, TODAY);
    const first = nextQuestion(results)!;
    expect(first.fact).toBe("income");
    // Someone who will not type their income is still asked about everything else.
    const skipped = new Set<FactId>(["income"]);
    const second = nextQuestion(results, skipped)!;
    expect(second.fact).not.toBe("income");
    expect(stillOpen(results, skipped)).toEqual(["income"]);
    // Skipping every question ends the asking without claiming that nothing could change.
    const all = new Set<FactId>(FACT_ORDER);
    expect(nextQuestion(results, all)).toBeNull();
    expect(stillOpen(results, all).length).toBeGreaterThan(0);
    // A skipped fact that no longer matters is not held against the result.
    const owner = facts({ renting: known(false), work: known("retired") });
    expect(stillOpen(screen(RULES, owner, ORDINANCE, TODAY), all)).toEqual([]);
  });

  it("starts by asking whether you rent, and stops asking when nothing can change", () => {
    expect(nextQuestion(screen(RULES, emptyFacts(), ORDINANCE, TODAY))!.fact).toBe("renting");
    const owner = facts({ renting: known(false), work: known("retired") });
    const results = screen(RULES, owner, ORDINANCE, TODAY);
    expect(results.every((r) => r.outcome === "not-met")).toBe(true);
    expect(nextQuestion(results)).toBeNull();
    expect(notWorthAsking(results, owner)).toEqual(["age", "children", "income", "rent", "noticeDays", "tenancyMonths"]);
  });

  it("agrees with brute force over a wide grid of answers, for every rule", () => {
    // A small seeded generator: the same cases every run.
    let seed = 20261219;
    const random = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;

    const thresholds = RULES.flatMap((r) => atomsOf(r.when)).flatMap(({ atom }) => ("fact" in atom ? [atom.value] : []));
    const baseGrid = [...new Set([0, 1, 2, 7, 30, 400, 1000, 2500, 5000, 20000, ...thresholds.flatMap((t) => [t - 1, t, t + 1])])];

    const gridFor = (id: FactId, given: Facts): FactState[] => {
      const kind = FACTS[id].kind;
      if (kind === "yesno") return [known(true), known(false)];
      if (kind === "work") return WORK.map((value) => known(value));
      const values = new Set(baseGrid);
      // The points where a share of a known amount flips.
      for (const other of ["rent", "income"] as const) {
        const state = given[other];
        if (state.state !== "known") continue;
        const amount = state.value as number;
        for (const edge of [Math.floor((amount * 40) / 100), Math.floor((amount * 100) / 40)]) {
          for (const near of [edge - 1, edge, edge + 1]) if (near >= 0) values.add(near);
        }
      }
      const out = [...values].map((value) => known(value));
      if (FACTS[id].skip) out.push(NOT_APPLICABLE);
      return out;
    };

    // Every combination of the grid, by its own walk: the truth when they all agree, and the
    // facts for which two answers give two outcomes while the others stay put.
    const brute = (cond: Cond, given: Facts) => {
      const missing = factsIn(cond).filter((id) => given[id].state === "missing");
      const grids = missing.map((id) => gridFor(id, given));
      const total = grids.reduce((product, grid) => product * grid.length, 1);
      const strides = grids.map((_, slot) => grids.slice(0, slot).reduce((product, grid) => product * grid.length, 1));
      const outcome: boolean[] = [];
      for (let index = 0; index < total; index++) {
        const tried: Record<FactId, FactState> = { ...given };
        missing.forEach((id, slot) => {
          tried[id] = grids[slot]![Math.floor(index / strides[slot]!) % grids[slot]!.length]!;
        });
        outcome.push(truthOf(cond, tried) === true);
      }
      const agree = outcome.every((value) => value === outcome[0]);
      const dependsOn = agree
        ? []
        : missing.filter((_, slot) => {
            const size = grids[slot]!.length;
            for (let index = 0; index < total; index++) {
              const digit = Math.floor(index / strides[slot]!) % size;
              if (digit !== 0 && outcome[index] !== outcome[index - digit * strides[slot]!]) return true;
            }
            return false;
          });
      return { truth: agree ? outcome[0]! : null, dependsOn };
    };

    let cases = 0;
    let settledEarly = 0;
    for (const r of RULES) {
      for (let round = 0; round < 25; round++) {
        const given: Record<FactId, FactState> = { ...emptyFacts() };
        for (const id of FACT_ORDER) {
          const roll = random();
          if (roll < 0.45) continue;
          if (roll < 0.55 && FACTS[id].skip) given[id] = NOT_APPLICABLE;
          else given[id] = pick(gridFor(id, emptyFacts()).filter((state) => state.state === "known"));
        }
        const exact = brute(r.when, given);
        const mine = decide(r.when, given);
        expect(mine, `${r.id} with ${JSON.stringify(given)}`).toEqual(exact);
        cases += 1;
        if (mine.truth !== null && truthOf(r.when, given) === null) settledEarly += 1;
      }
    }
    expect(cases).toBe(300);

    // The share rule, where two facts meet in one comparison: every pairing of a known rent or
    // income with the other one missing.
    const share = rule("R7").when;
    for (const amount of [0, 1, 2, 999, 1000, 1600, 1601, 3999, 4000, 4001, 20000]) {
      for (const rentingState of [known(true), MISSING]) {
        for (const knownFact of ["rent", "income"] as const) {
          const given = facts({ renting: rentingState, [knownFact]: known(amount) });
          const mine = decide(share, given);
          expect(mine, `${knownFact} ${amount}`).toEqual(brute(share, given));
          if (mine.truth !== null && truthOf(share, given) === null) settledEarly += 1;
        }
      }
    }
    // Some of those are cases quick three-valued logic leaves open and the exact way settles.
    expect(settledEarly).toBeGreaterThan(0);
  });
});

describe("quiet-caseworker: plain words are checked, figure by figure", () => {
  const line = lineOf(ORDINANCE, 41)!;

  it("keeps a rewrite that changes no figure", () => {
    const good = "A landlord must tell the tenant in writing at least 60 days before the rent goes up. A shorter notice does not count.";
    expect(checkPlain(good, line)).toEqual({ ok: true, text: good });
    expect(checkPlain(`Plain version: "${good}"`, line)).toEqual({ ok: true, text: good });
    expect(checkPlain(`Sure! Here is the rewrite: **${good}**`, line)).toEqual({ ok: true, text: good });
    // "at least 1 child" may become "a child", and "one" is an everyday word.
    expect(
      checkPlain("A tenant with a child at home whose household gets 7,200 crowns or less a month can get the child housing supplement. One form is enough.", lineOf(ORDINANCE, 88)!).ok,
    ).toBe(true);
  });

  it("refuses a rewrite that turns 60 days into two months, drops the figure or adds one", () => {
    expect(checkPlain("A landlord must give at least two months' written notice before a rent increase.", line)).toEqual({
      ok: false,
      problem: 'It says "two", a number the law does not have.',
    });
    expect(checkPlain("A landlord must give you plenty of written notice before a rent increase.", line)).toEqual({
      ok: false,
      problem: "It leaves out the number 60.",
    });
    expect(checkPlain("A landlord must give 60 days' notice, or pay you 500 crowns.", line)).toMatchObject({ ok: false });
    expect(checkPlain("A landlord must give 90 days' written notice.", line)).toMatchObject({ ok: false });
  });

  it("refuses legal words, an echo of the law, an empty reply and a long one", () => {
    expect(checkPlain("The lessor must give 60 days' notice.", line)).toEqual({
      ok: false,
      problem: 'It keeps the legal word "lessor".',
    });
    expect(checkPlain(line, line)).toEqual({ ok: false, problem: "It repeats the law word for word." });
    expect(checkPlain("   ", line)).toEqual({ ok: false, problem: "The reply was empty." });
    expect(checkPlain(`${"A landlord must give 60 days' notice. ".repeat(12)}`, line)).toMatchObject({ ok: false });
  });
});

describe("quiet-caseworker: dates and the letter", () => {
  it("does date sums without a clock", () => {
    expect(addDays("2026-12-19", 61)).toBe("2027-02-18");
    expect(addDays("2026-12-19", 91)).toBe("2027-03-20");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(formatDate("2026-12-19")).toBe("19 December 2026");
    expect(inSeason("2026-12-19", [12, 1], [2, 28])).toBe(true);
    expect(inSeason("2027-02-28", [12, 1], [2, 28])).toBe(true);
    expect(inSeason("2027-03-01", [12, 1], [2, 28])).toBe(false);
    expect(inSeason("2026-11-30", [12, 1], [2, 28])).toBe(false);
    expect(() => addDays("19/12/2026", 1)).toThrow();
    expect(formatMonths(8)).toBe("8 months");
    expect(formatMonths(264)).toBe("22 years");
    expect(formatMonths(75)).toBe("6 years 3 months");
  });

  it("fills the letters from the rule table and re-reads every citation", () => {
    const results = screen(RULES, AMIRA_FACTS, ORDINANCE, TODAY);
    const letters = draftLetters(results, AMIRA_FACTS, ORDINANCE, LETTER_SUPPORT, TODAY);
    expect(letters.map((letter) => letter.id)).toEqual(["landlord", "office"]);

    const landlord = letters[0]!;
    expect(landlord.text).toContain("Riverbend, 19 December 2026");
    expect(landlord.text).toContain("1. Your notice gives me 21 days.");
    expect(landlord.text).toContain("(Riverbend Housing Ordinance L41)");
    expect(landlord.text).toContain(
      "The ordinance also has a line about continuing to pay the present rent (Riverbend Housing Ordinance L45). Until we have settled this, do you agree that I keep paying the present rent?",
    );
    expect(landlord.text).toContain(
      "60 days from a notice received today, 19 December 2026, end on 17 February 2027, and the day after that is 18 February 2027. Is that also your count?",
    );
    expect(landlord.cites).toEqual([41, 45, 21]);
    expect(landlord.check).toEqual({ written: 3, found: 3, supported: 3, unsupported: [], ok: true });

    const office = letters[1]!;
    expect(office.text).toContain("1. Child housing supplement. Children in my household: 2. Monthly household income: 5,800 crowns");
    expect(office.text).toContain("2. Working parent top-up. My work: part time.");
    expect(office.check).toMatchObject({ written: 4, supported: 4, ok: true });
    expect(office.text).not.toContain("L56");
  });

  it("writes 90 days for a long tenancy and no date at all under the first-year freeze", () => {
    const long = withFact(AMIRA_FACTS, "tenancyMonths", known(72));
    const ninety = draftLetters(screen(RULES, long, ORDINANCE, TODAY), long, ORDINANCE, LETTER_SUPPORT, TODAY)[0]!;
    expect(ninety.text).toContain("I have lived in this home for 6 years, and your notice gives me 21 days.");
    expect(ninety.text).toContain(
      "90 days from a notice received today, 19 December 2026, end on 19 March 2027, and the day after that is 20 March 2027. Is that also your count?",
    );
    expect(ninety.check.ok).toBe(true);

    const short = withFact(AMIRA_FACTS, "tenancyMonths", known(8));
    const frozen = draftLetters(screen(RULES, short, ORDINANCE, TODAY), short, ORDINANCE, LETTER_SUPPORT, TODAY)[0]!;
    expect(frozen.text).toContain(
      "The ordinance has a line about a notice of an increase in rent that is given during the first 12 months of a tenancy. Could you tell me how your notice fits with that line? (Riverbend Housing Ordinance L43)",
    );
    // No count of days and no date: the first-year line is not about how long a notice is.
    expect(frozen.text).not.toContain("Is that also your count?");
    expect(frozen.text).not.toContain("2027");
  });

  it("catches a citation that points at a line no met rule names, and drops a sentence whose line fails", () => {
    const letter = draftLetters(screen(RULES, AMIRA_FACTS, ORDINANCE, TODAY), AMIRA_FACTS, ORDINANCE, LETTER_SUPPORT, TODAY)[0]!;
    const tampered = letter.text.replace("L41)", "L44)");
    expect(checkLetterCitations(tampered, letter.cites, ORDINANCE, 3)).toMatchObject({ ok: false, unsupported: [44] });
    const extra = `${letter.text}\nSee also (Riverbend Housing Ordinance L99).`;
    expect(checkLetterCitations(extra, letter.cites, ORDINANCE, 3).ok).toBe(false);

    const badSupport = { ...LETTER_SUPPORT, keepPaying: { line: 46, needs: ["present rent"] } };
    const without = draftLetters(screen(RULES, AMIRA_FACTS, ORDINANCE, TODAY), AMIRA_FACTS, ORDINANCE, badSupport, TODAY)[0]!;
    expect(without.text).not.toContain("present rent");
    expect(without.check.ok).toBe(true);

    expect(draftLetters(screen(RULES, emptyFacts(), ORDINANCE, TODAY), emptyFacts(), ORDINANCE, LETTER_SUPPORT, TODAY)).toEqual([]);
    expect(() => fillPoint("I am {age}.", emptyFacts())).toThrow(/not known/);
    expect(() => fillPoint("I am {shoeSize}.", AMIRA_FACTS)).toThrow(/not a fact/);
  });

  it("can fill every rule's letter sentence whenever that rule is met", () => {
    const everyone = [
      AMIRA_FACTS,
      facts({ age: known(71), children: known(0), income: known(3100), rent: known(1450), renting: known(true), work: known("retired"), noticeDays: known(60), tenancyMonths: known(264) }),
      facts({ age: known(22), children: known(0), income: known(2400), rent: known(1100), renting: known(true), work: known("student"), noticeDays: NOT_APPLICABLE, tenancyMonths: known(5) }),
      facts({ age: known(40), children: known(4), income: known(3000), rent: known(900), renting: known(true), work: known("unemployed"), noticeDays: known(10), tenancyMonths: known(7) }),
    ];
    const metSomewhere = new Set<string>();
    for (const given of everyone) {
      const results = screen(RULES, given, ORDINANCE, TODAY);
      for (const r of results) if (r.outcome === "met") metSomewhere.add(r.rule.id);
      for (const letter of draftLetters(results, given, ORDINANCE, LETTER_SUPPORT, TODAY)) {
        expect(letter.check.ok, letter.text).toBe(true);
        expect(letter.text).not.toMatch(/\{\w+\}/);
      }
    }
    expect([...metSomewhere].sort()).toEqual(RULES.map((r) => r.id).sort());
  });
});

describe("quiet-caseworker: the scripted run, end to end", () => {
  it("reads Amira's paragraph, catches the model's slips, asks one question and drafts the letter", async () => {
    const engine = createScriptedEngine({ brain: () => brain });
    const calls: CallRecord[] = [];
    const intake = await readSituation(engine, AMIRA, MAX_TEXT, { onCall: (call) => calls.push(call) });

    expect(intake.facts).toEqual({ ...AMIRA_FACTS, rent: MISSING, tenancyMonths: MISSING });
    expect(engine.getStats().calls).toBe(10);
    // The model did the sum itself; code refused 21 (not in the text), then converted "3 weeks".
    expect(calls[0]).toMatchObject({ reply: "21 days", flagged: true });
    expect(calls[0]!.check).toContain('"21 days" is not written in the text.');
    expect(calls[1]).toMatchObject({ reply: "3 weeks", flagged: false });
    expect(intake.notes.noticeDays).toMatchObject({
      source: "text",
      said: "3 weeks",
      sum: "3 weeks × 7 = 21 days",
      firstProblem: '"21 days" is not written in the text.',
    });
    const noticeNote = intake.notes.noticeDays;
    expect(noticeNote.source === "text" && AMIRA.slice(noticeNote.span[0], noticeNote.span[1])).toBe("3 weeks");
    // The model took the 3 of "3 weeks" for the monthly rent; code refused it and the fact stays empty.
    expect(intake.notes.rent).toEqual({ source: "not-said", refused: '"3" stands in the text as "3 weeks", a length of time.' });
    expect(intake.notes.children).toMatchObject({ source: "text", said: "2" });
    expect(intake.notes.renting).toEqual({ source: "model", said: "yes", retried: false });
    expect(intake.notes.work).toEqual({ source: "model", said: "part time", retried: false });
    expect([...intake.claims.values()].sort()).toEqual(["age", "children", "income", "noticeDays"]);

    const results = screen(RULES, intake.facts, ORDINANCE, TODAY);
    expect(results.filter((r) => r.outcome === "met").map((r) => r.rule.id)).toEqual(["R1", "R4", "R10", "R12"]);
    expect(nextQuestion(results)!.fact).toBe("tenancyMonths");

    // Plain words for the rules that apply.
    const plain = new Map<string, Awaited<ReturnType<typeof explainRule>>>();
    for (const result of results.filter((r) => r.outcome === "met")) {
      plain.set(result.rule.id, await explainRule(engine, result.rule, result.citation.text, { onCall: (call) => calls.push(call) }));
    }
    expect(plain.get("R1")).toEqual({
      by: "model",
      text: "A landlord must give the tenant at least 60 days' written notice before an increase in rent starts. A shorter notice does not count.",
      retried: true,
      firstProblem: 'It says "two", a number the law does not have.',
    });
    expect(plain.get("R4")).toMatchObject({ by: "model", retried: false });
    expect(plain.get("R10")).toMatchObject({ by: "model", retried: false });
    // It kept "notwithstanding" twice: the page shows the ordinance line itself.
    expect(plain.get("R12")).toEqual({
      by: "ordinance",
      text: lineOf(ORDINANCE, 56),
      problems: ['It keeps the legal word "notwithstanding".', 'It keeps the legal word "notwithstanding".'],
    });
    expect(engine.getStats().calls).toBe(16);
    expect(calls.filter((call) => call.flagged)).toHaveLength(5);

    // The visitor answers the one follow-up question; no model call is needed.
    const answered = withFact(intake.facts, "tenancyMonths", known(8));
    const after = screen(RULES, answered, ORDINANCE, TODAY);
    expect(after.filter((r) => r.outcome === "met").map((r) => r.rule.id)).toEqual(["R1", "R3", "R4", "R10", "R12"]);
    expect(nextQuestion(after)).toBeNull();
    expect(notWorthAsking(after, answered)).toEqual(["rent"]);
    const letters = draftLetters(after, answered, ORDINANCE, LETTER_SUPPORT, TODAY);
    expect(letters.map((letter) => [letter.id, letter.check.ok])).toEqual([
      ["landlord", true],
      ["office", true],
    ]);
    expect(letters[0]!.text).toContain("2. I have lived in this home for 8 months.");
    expect(engine.getStats().calls).toBe(16);
  });

  it("reads the other three samples", async () => {
    const read = async (id: string) => {
      const engine = createScriptedEngine({ brain: () => brain });
      return readSituation(engine, SAMPLES.find((sample) => sample.id === id)!.text, MAX_TEXT);
    };

    const tomas = await read("tomas");
    expect(tomas.facts).toEqual(
      facts({ age: known(71), income: known(3100), rent: known(1450), renting: known(true), work: known("retired"), noticeDays: known(60), tenancyMonths: known(264) }),
    );
    expect(tomas.notes.noticeDays).toMatchObject({ sum: "2 months × 30 = 60 days", used: ["month"] });
    expect(outcomes(tomas.facts)).toMatchObject({ R1: "not-met", R2: "met", R4: "open", R6: "met", R7: "met", R12: "met" });
    expect(nextQuestion(screen(RULES, tomas.facts, ORDINANCE, TODAY))).toMatchObject({ fact: "children" });

    const mina = await read("mina");
    expect(mina.facts).toEqual(
      facts({ age: known(22), children: known(0), income: known(2400), renting: known(true), work: known("student"), tenancyMonths: known(5) }),
    );
    expect(outcomes(mina.facts)).toMatchObject({ R1: "open", R3: "open", R7: "open", R8: "met", R11: "met" });
    expect(nextQuestion(screen(RULES, mina.facts, ORDINANCE, TODAY))).toMatchObject({ fact: "noticeDays" });
    const noNotice = withFact(mina.facts, "noticeDays", NOT_APPLICABLE);
    expect(nextQuestion(screen(RULES, noNotice, ORDINANCE, TODAY))).toMatchObject({ fact: "rent" });

    const dana = await read("dana");
    expect(dana.facts).toEqual(facts({ age: known(41), children: known(3), income: known(6200), renting: known(false), work: known("full time") }));
    const results = screen(RULES, dana.facts, ORDINANCE, TODAY);
    expect(results.filter((r) => r.outcome === "met").map((r) => r.rule.id)).toEqual(["R10"]);
    expect(nextQuestion(results)).toBeNull();
  });

  it("puts every rule's line in plain words, or falls back to the line", async () => {
    const engine = createScriptedEngine({ brain: () => brain });
    for (const r of RULES) {
      const line = lineOf(ORDINANCE, r.line)!;
      const outcome = await explainRule(engine, r, line);
      if (r.id === "R12") expect(outcome.by).toBe("ordinance");
      else {
        expect(outcome.by, `${r.id}: ${JSON.stringify(outcome)}`).toBe("model");
        expect(checkPlain(outcome.text, line).ok).toBe(true);
      }
    }
  });
});

describe("quiet-caseworker: hostile models", () => {
  const hostile = (task: ScriptedBrain["task"]) => createScriptedEngine({ brain: () => ({ task }) });

  it("keeps nothing from a model that invents every answer", async () => {
    const engine = hostile((request) => (request.task === "read-number" ? "9,999 weeks" : "banana"));
    const calls: CallRecord[] = [];
    const intake = await readSituation(engine, AMIRA, MAX_TEXT, { onCall: (call) => calls.push(call) });
    expect(intake.facts).toEqual(emptyFacts());
    expect(intake.notes.income).toMatchObject({ source: "refused", problem: '"9,999" is not written in the text.' });
    // A label off the list, twice: the chip says so in amber and the fact stays empty.
    expect(intake.notes.renting).toEqual({ source: "refused", reply: "banana", problem: "The model named nothing on the list, twice." });
    expect(intake.claims.size).toBe(0);
    // Every fact was asked for twice, then left empty.
    expect(engine.getStats().calls).toBe(16);
    expect(calls.every((call) => call.flagged)).toBe(true);
    expect(nextQuestion(screen(RULES, intake.facts, ORDINANCE, TODAY))!.fact).toBe("renting");
  });

  it("lets a model that answers 34 to everything fill one fact only", async () => {
    const engine = hostile((request) => (request.task === "read-number" ? "34" : "yes"));
    const intake = await readSituation(engine, AMIRA, MAX_TEXT);
    expect(intake.facts.age).toEqual(known(34));
    for (const id of ["children", "income", "rent", "noticeDays", "tenancyMonths"] as const) {
      expect(intake.facts[id], id).toEqual(MISSING);
    }
    expect(intake.notes.children).toMatchObject({ source: "refused", problem: '"34" is already used for "Age".' });
    expect(intake.facts.renting).toEqual(known(true));
    // "yes" is not a work situation.
    expect(intake.facts.work).toEqual(MISSING);
  });

  it("falls back to the ordinance line when a rewrite changes the law", async () => {
    const line = lineOf(ORDINANCE, 41)!;
    const engine = hostile(() => "Your landlord can raise the rent after 30 days' notice.");
    const drafts: string[] = [];
    const outcome = await explainRule(engine, rule("R1"), line, { onDraft: (draft) => drafts.push(draft) });
    expect(outcome).toEqual({
      by: "ordinance",
      text: line,
      problems: ['It says "30", a number the law does not have.', 'It says "30", a number the law does not have.'],
    });
    expect(drafts.filter((draft) => draft === "")).toHaveLength(2);
    expect(engine.getStats().calls).toBe(2);
  });

  it("sends the problem back with the second request", async () => {
    const prompts: string[] = [];
    const engine = hostile((request) => {
      prompts.push(request.prompt);
      return prompts.length === 1 ? "21 days" : "3 weeks";
    });
    const intake = await readSituation(engine, AMIRA, MAX_TEXT);
    expect(intake.facts.noticeDays).toEqual(known(21));
    expect(prompts[1]).toContain('Your last reply was not usable: "21 days" is not written in the text.');
    // Every request stays small: the text is cut to the limit before it is sent.
    const long = await readSituation(hostile(() => "NONE"), "word ".repeat(600), MAX_TEXT);
    expect(long.text.length).toBeLessThanOrEqual(MAX_TEXT);
  });

  it("stops when the run is aborted", async () => {
    const controller = new AbortController();
    const engine = createScriptedEngine({ brain: () => brain });
    const seen: FactId[] = [];
    const run = readSituation(engine, AMIRA, MAX_TEXT, {
      signal: controller.signal,
      onRead: (read) => {
        seen.push(read.fact);
        if (seen.length === 2) controller.abort();
      },
    });
    const error = await run.then(
      () => null,
      (reason: unknown) => reason,
    );
    // Either the next call rejects with an abort, or the loop sees the signal and stops.
    if (error !== null) expect(isAbort(error)).toBe(true);
    expect(seen).toEqual(["noticeDays", "tenancyMonths"]);
  });
});

describe("quiet-caseworker: replies a review found slipping through", () => {
  const none = new Map<number, FactId>();
  const hostile = (task: ScriptedBrain["task"]) => createScriptedEngine({ brain: () => ({ task }) });

  it("never rounds a fact: 1.5 years is not 2 years", () => {
    const text = numbersIn("I have lived here for 1.5 years and pay 1,450.50 a month");
    expect(text[0]).toMatchObject({ value: 2, exact: 1.5, unit: "year" });
    expect(checkNumberReply("1.5 years", "tenancyMonths", text, none)).toEqual({
      kind: "refused",
      problem: '"1.5 years" is not a whole number, and code does not round a fact.',
    });
    // Nor may the model round for the visitor, up or down.
    expect(checkNumberReply("2 years", "tenancyMonths", text, none)).toEqual({
      kind: "refused",
      problem: '"2 years" is not written in the text.',
    });
    expect(checkNumberReply("1 year", "tenancyMonths", text, none).kind).toBe("refused");
    expect(checkNumberReply("1,451", "rent", text, none).kind).toBe("refused");
    expect(checkNumberReply("1,450", "rent", text, none).kind).toBe("refused");
    expect(checkNumberReply("1,450.50", "rent", text, none).kind).toBe("refused");
    // Cents of zero are a whole amount.
    expect(checkNumberReply("1,450", "rent", numbersIn("the rent is 1,450.00 a month"), none)).toMatchObject({
      kind: "kept",
      value: 1450,
    });
    // "4.5 years" used to become 5 years: 60 months, and the 90-day rule with it.
    const almost = numbersIn("We rent and have been here 4.5 years. The rent goes up in 70 days.");
    expect(checkNumberReply("4.5 years", "tenancyMonths", almost, none).kind).toBe("refused");
    expect(checkNumberReply("5 years", "tenancyMonths", almost, none).kind).toBe("refused");
  });

  it("does not take one part of a longer time for the whole", () => {
    const half = numbersIn("I've lived here for a year and a half and the rent goes up in 8 weeks and 5 days");
    expect(half.map((token) => [token.raw, token.unit, token.partial])).toEqual([
      ["a", "year", true],
      ["8", "week", true],
      ["5", "day", true],
    ]);
    // 12 months for 18, and 56 days for 61: the second would have made a valid notice look short.
    expect(checkNumberReply("1 year", "tenancyMonths", half, none)).toEqual({
      kind: "refused",
      problem: '"1 year" is only part of a longer time in the text, and code does not add the parts up.',
    });
    expect(checkNumberReply("8 weeks", "noticeDays", half, none).kind).toBe("refused");
    expect(checkNumberReply("5 days", "noticeDays", half, none).kind).toBe("refused");
    expect(checkNumberReply("2 years", "tenancyMonths", numbersIn("we have been here 2 years and a month"), none).kind).toBe("refused");
    // Two separate lengths of time joined by "and" in a sentence are not one.
    const apart = numbersIn("I have lived here for 2 years and the rent goes up in 3 weeks");
    expect(apart.map((token) => token.partial)).toEqual([false, false]);
    expect(checkNumberReply("2 years", "tenancyMonths", apart, none)).toMatchObject({ kind: "kept", value: 24 });
  });

  it("reads 'two thousand' as 2,000, not as 2", () => {
    const values = (text: string) => numbersIn(text).map((token) => token.exact);
    expect(values("I earn two thousand a month")).toEqual([2000]);
    expect(values("two thousand five hundred and fifty")).toEqual([2550]);
    expect(values("9 hundred, 5 thousand, 1.5 thousand, fifteen hundred, 5 grand")).toEqual([900, 5000, 1500, 1500, 5000]);
    expect(values("two thousand, three kids")).toEqual([2000, 3]);
    expect(numbersIn("about two thousand a month")[0]).toMatchObject({ raw: "two thousand", value: 2000, per: "month" });

    const text = numbersIn("I earn about two thousand a month and have two kids");
    expect(checkNumberReply("two thousand", "income", text, none)).toMatchObject({ kind: "kept", value: 2000, tokenIndex: 0 });
    expect(checkNumberReply("2,000", "income", text, none)).toMatchObject({ kind: "kept", value: 2000 });
    // The 2 of "two kids" is the children's; "two thousand" no longer offers a second 2.
    expect(checkNumberReply("2", "income", text, new Map([[1, "children"]]))).toEqual({
      kind: "refused",
      problem: '"2" is already used for "Children at home".',
    });
  });

  it("does not take a weekly or a yearly amount for a monthly one", () => {
    const weekly = numbersIn("I earn 400 a week and pay 900 a month in rent");
    expect(weekly.map((token) => token.per)).toEqual(["week", "month"]);
    expect(checkNumberReply("400", "income", weekly, none)).toEqual({
      kind: "refused",
      problem: '"400" is a weekly amount in the text, not a monthly one, and code does not convert it.',
    });
    expect(checkNumberReply("400", "rent", weekly, none).kind).toBe("refused");
    expect(checkNumberReply("900", "rent", weekly, none)).toMatchObject({ kind: "kept", value: 900 });

    const per = (text: string) => numbersIn(text).map((token) => token.per);
    expect(per("My salary is 30,000 a year")).toEqual(["year"]);
    expect(per("my weekly wage is 450")).toEqual(["week"]);
    expect(per("our annual income is about 41,000")).toEqual(["year"]);
    expect(numbersIn("I get 800 every two weeks")[0]!.per).toBe("fortnight");
    expect(per("1,200 per month, 60/day, 5,800 crowns a month, 300 monthly")).toEqual(["month", "day", "month", "month"]);
    // Nothing in the bundled sample is mistaken for a period.
    expect(per(AMIRA)).toEqual([null, null, "month", null]);
    expect(checkNumberReply("30,000", "income", numbersIn("My salary is 30,000 a year"), none)).toMatchObject({
      kind: "refused",
      problem: '"30,000" is a yearly amount in the text, not a monthly one, and code does not convert it.',
    });
  });

  it("keeps 'no kids' for the children, and 'no one' for nobody", () => {
    const text = numbersIn("No one told me. I'm a student with no kids and one of my flatmates left.");
    expect(text.map((token) => [token.raw, token.exact, token.only])).toEqual([["no kids", 0, "children"]]);
    expect(checkNumberReply("0", "rent", text, none)).toEqual({
      kind: "refused",
      problem: '"0" stands in the text as "no kids", which is about children.',
    });
    expect(checkNumberReply("0", "income", text, none).kind).toBe("refused");
    expect(checkNumberReply("0", "children", text, none)).toMatchObject({ kind: "kept", value: 0 });
    // An invented "1 child" finds no "one" to lean on.
    expect(checkNumberReply("1", "children", text, none)).toEqual({
      kind: "refused",
      problem: '"1" is not written in the text.',
    });
    expect(numbersIn("I have one child and one hundred crowns").map((token) => token.exact)).toEqual([1, 100]);
  });

  it("refuses a rewrite that changes a unit, slips in a decimal or hides a figure in words", () => {
    const l41 = lineOf(ORDINANCE, 41)!;
    expect(checkPlain("A landlord must give at least 60 months' written notice before a rent increase.", l41)).toEqual({
      ok: false,
      problem: 'It says "60 months", and the law says "60 days".',
    });
    expect(checkPlain("A landlord must give at least 60.5 days' written notice before a rent increase.", l41)).toMatchObject({ ok: false });
    expect(checkPlain("A landlord must give at least sixty thousand days' notice.", l41)).toMatchObject({ ok: false });
    // Both figures of line 42 kept, each on the other's unit.
    expect(
      checkPlain("If you have rented for 90 months or longer, the landlord must give at least 60 days' notice.", lineOf(ORDINANCE, 42)!),
    ).toEqual({ ok: false, problem: 'It says "90 months", and the law says "90 days".' });
    // A unit the law leaves unsaid may be said: "aged 65 or over" is "65 years old or older".
    expect(
      checkPlain(
        "A tenant who is 65 years old or older and whose household gets 6,000 crowns or less a month can get the senior rent discount.",
        lineOf(ORDINANCE, 79)!,
      ).ok,
    ).toBe(true);
    // A list mark in front of the sentence is not a figure.
    expect(checkPlain("1. A landlord must tell the tenant in writing at least 60 days before the rent goes up.", l41)).toEqual({
      ok: true,
      text: "A landlord must tell the tenant in writing at least 60 days before the rent goes up.",
    });
  });

  it("ties the letter's notice period and a rule's season to the cited line", () => {
    expect(verifyCitation({ ...rule("R1"), increase: { days: 75 } }, ORDINANCE)).toMatchObject({ ok: false, missing: ["75"] });
    const winter: Rule = { ...rule("R12"), quote: [] };
    expect(figuresOf(winter)).toEqual(["1", "65", "28", "1 December", "28 February"]);
    expect(verifyCitation(winter, ORDINANCE).ok).toBe(true);
    expect(verifyCitation({ ...winter, season: { from: [11, 1], to: [3, 31] } }, ORDINANCE)).toMatchObject({
      ok: false,
      missing: ["1 November", "31 March"],
    });
  });

  it("matches rule R3 to its line: a notice given in the first 12 months is void, however long it is", () => {
    expect(lineOf(ORDINANCE, 43)).toBe("A notice of an increase in rent that is given during the first 12 months of a tenancy is void.");
    expect(lineOf(ORDINANCE, 42)).toContain("no fewer than 90 days; a shorter notice is void");
    // Five months in, with a whole year of notice: the 60-day rule is kept, the first-year rule is not.
    const given = facts({ renting: known(true), tenancyMonths: known(5), noticeDays: known(360) });
    const results = screen(RULES, given, ORDINANCE, TODAY);
    expect(Object.fromEntries(results.map((r) => [r.rule.id, r.outcome]))).toMatchObject({ R1: "not-met", R2: "not-met", R3: "met" });
    const [letter] = draftLetters(results, given, ORDINANCE, LETTER_SUPPORT, TODAY);
    expect(letter!.text).toContain(
      "1. I have lived in this home for 5 months. The ordinance has a line about a notice of an increase in rent that is given during the first 12 months of a tenancy. Could you tell me how your notice fits with that line? (Riverbend Housing Ordinance L43)",
    );
    expect(letter!.text).not.toContain("Is that also your count?");
    // The lines a letter may cite are worked out apart from its template: line 21 is allowed
    // here and not used, and the letter still checks out.
    expect(letter!.cites).toEqual([43, 45, 21]);
    expect(letter!.check).toEqual({ written: 2, found: 2, supported: 2, unsupported: [], ok: true });
  });

  it("says 'about' when a share was rounded, so 40.03% never reads as a plain 40%", () => {
    expect(percent(1400, 3500)).toBe("40%");
    expect(percent(1401, 3500)).toBe("about 40%");
    expect(percent(1450, 3100)).toBe("about 46.8%");
    expect(percent(0, 0)).toBe("nothing");
    expect(percent(5, 0)).toBe("more than all of it");
    const result = screen([rule("R7")], facts({ renting: known(true), income: known(3500), rent: known(1401) }), ORDINANCE, TODAY)[0]!;
    expect(result.outcome).toBe("met");
    expect(result.trace[2]).toMatchObject({
      have: "about 40% (1,401 of 3,500)",
      need: "over 40%",
      truth: true,
      facts: ["rent", "income"],
    });
  });

  it("keeps no label from a reply that also says the text does not say", async () => {
    expect(hedges("No, the text does not say whether they rent.")).toBe(true);
    expect(hedges("It isn't mentioned if they are a student")).toBe(true);
    expect(hedges("Unclear, maybe part time")).toBe(true);
    for (const plain of ["yes", "No.", "part time", "unemployed, not working", "self-employed"]) {
      expect(hedges(plain), plain).toBe(false);
    }
    const engine = hostile((request) => {
      if (request.task !== "read-choice") return "NONE";
      return (request.input as { fact: string }).fact === "renting"
        ? "No, the text does not say."
        : "It is not mentioned whether the person is a student.";
    });
    const calls: CallRecord[] = [];
    const intake = await readSituation(engine, "Hello, I need some help with my home.", MAX_TEXT, { onCall: (call) => calls.push(call) });
    expect(intake.facts.renting).toEqual(MISSING);
    expect(intake.facts.work).toEqual(MISSING);
    expect(calls.find((call) => call.label === "Read: renting")).toMatchObject({ flagged: true });
    expect(calls.find((call) => call.label === "Read: work")!.check).toContain('names "student" and also says the text does not say');
  });

  it("catches the scripted model on a typed text: a weekly wage, half a year, and a child nobody counted", async () => {
    const engine = createScriptedEngine({ brain: () => brain });
    const typed =
      "I'm 29, I rent, I earn 400 a week and have lived here for 1.5 years. No one told me about the increase; my daughter is 4.";
    const intake = await readSituation(engine, typed, MAX_TEXT);
    expect(intake.facts).toEqual(facts({ age: known(29), renting: known(true) }));
    expect(intake.notes.income).toEqual({
      source: "not-said",
      refused: '"400" is a weekly amount in the text, not a monthly one, and code does not convert it.',
    });
    expect(intake.notes.tenancyMonths).toEqual({
      source: "not-said",
      refused: '"1.5 years" is not a whole number, and code does not round a fact.',
    });
    expect(intake.notes.children).toEqual({ source: "not-said", refused: '"1" is not written in the text.' });
    // What is missing and matters is asked for; nothing is guessed.
    expect(nextQuestion(screen(RULES, intake.facts, ORDINANCE, TODAY))).not.toBeNull();
  });

  it("lets the scripted model copy an amount written with a k", async () => {
    const engine = createScriptedEngine({ brain: () => brain });
    const intake = await readSituation(engine, "I'm 26 and self-employed, earning roughly 2.5k a month. We rent.", MAX_TEXT);
    expect(intake.facts.income).toEqual(known(2500));
    expect(intake.notes.income).toMatchObject({ source: "text", said: "2,500" });
  });

  it("keeps every request small, with no fill-in placeholder a model might copy", () => {
    const longest = "x".repeat(MAX_TEXT);
    for (const fact of FACT_ORDER) {
      const prompt = readPrompt(fact, longest);
      expect(prompt.length, fact).toBeLessThan(MAX_TEXT + 330);
      expect(prompt, fact).not.toMatch(/<[a-z ]+>|\{[a-z ]+\}|\[[a-z ]+\]|\.\.\./i);
    }
    for (const r of RULES) {
      const prompt = plainPrompt(lineOf(ORDINANCE, r.line)!);
      expect(prompt.length, r.id).toBeLessThan(700);
      expect(prompt).toContain("Say landlord for lessor, tenant for lessee");
      expect(prompt, r.id).not.toMatch(/<[a-z ]+>|\{[a-z ]+\}|\[[a-z ]+\]/i);
    }
  });
});

/** The page's pieces, rendered to a string: no DOM, no clicks, only "does every state draw". */
describe("quiet-caseworker: what the page shows", () => {
  const counting = verifyCounting(ORDINANCE, COUNTING_LINES);
  const nothing = () => undefined;
  const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/\s+/g, " ");

  it("opens with the sample loaded, one primary button and the notice that all of it is fictional", () => {
    const html = renderToStaticMarkup(createElement(EngineProvider, null, createElement(QuietCaseworker)));
    expect(html).toContain("Riverbend is invented.");
    expect(text(html)).toContain("This is a screening demo, not legal advice.");
    expect(html).toContain("two kids, I work part time");
    expect(html.match(/btn-primary/g)).toHaveLength(1);
    expect(text(html)).toContain("Read my situation");
    expect(text(html)).toContain("Audit the rules");
    expect(text(html)).toContain("No model calls yet.");
  });

  it("draws every kind of fact chip", () => {
    const chip = (id: FactId, state: FactState, note: FactNote, reading = false) =>
      text(
        renderToStaticMarkup(
          createElement(FactChip, { id, state, note, reading, disabled: false, counting, onChange: nothing }),
        ),
      );
    expect(
      chip("noticeDays", known(21), {
        source: "text",
        said: "3 weeks",
        span: [0, 7],
        sum: "3 weeks × 7 = 21 days",
        used: ["week"],
        firstProblem: '"21 days" is not written in the text.',
      }),
    ).toContain("in your text “3 weeks”: 3 weeks × 7 = 21 days (L18) first reply refused");
    const read = chip("work", known("part time"), { source: "model", said: "part time", retried: false });
    expect(read).toContain("model's reading code cannot check a label against your text Yes, that is right");
    // A reading the visitor agrees with can be confirmed, not only changed.
    expect(read).toContain("Yes, that is right");
    expect(chip("work", known("part time"), { source: "you" })).not.toContain("Yes, that is right");
    expect(chip("rent", MISSING, { source: "not-said", refused: "It is a length of time." })).toContain("refused It is a length of time.");
    expect(chip("children", MISSING, { source: "refused", reply: "1", problem: '"1" is not written in the text.' })).toContain("refused");
    expect(chip("rent", NOT_APPLICABLE, { source: "you" })).toContain("you said: no rent undo");
    expect(chip("tenancyMonths", known(264), { source: "you" })).toContain("you set this 22 years");
    expect(chip("age", MISSING, { source: "empty" }, true)).toContain("the model is reading");
    expect(chip("renting", MISSING, { source: "empty" })).toContain("not known yet");
  });

  it("draws the follow-up question for every kind of fact", () => {
    const ask = (fact: FactId) =>
      text(
        renderToStaticMarkup(
          createElement(FollowUp, {
            question: { fact, rules: [rule("R2"), rule("R3")] },
            disabled: false,
            counting,
            autoFocus: false,
            onAnswer: nothing,
            onSkip: nothing,
          }),
        ),
      );
    expect(ask("tenancyMonths")).toContain("How long have you lived in this home?");
    expect(ask("tenancyMonths")).toContain("Asked because the answer can still change: Longer notice for long tenancies, Notice given in the first year.");
    expect(ask("noticeDays")).toContain("I have no rent increase notice");
    expect(ask("renting")).toContain("Yes No");
    expect(ask("work")).toContain("self-employed");
    expect(ask("income")).toContain("crowns");
    expect(ask("income")).toContain("Skip this question");
  });

  it("draws a result in each state, with its citation and who wrote what", () => {
    const eight = withFact(AMIRA_FACTS, "tenancyMonths", MISSING);
    const results = screen(RULES, eight, ORDINANCE, TODAY);
    const row = (id: string, plain?: PlainView, busy = false) =>
      text(
        renderToStaticMarkup(
          createElement(RuleRow, {
            result: results.find((r) => r.rule.id === id)!,
            plain,
            today: TODAY,
            busy,
            onExplain: nothing,
            onShowLine: nothing,
          }),
        ),
      );
    const met = row("R1", {
      status: "done",
      engine: "Scripted demo",
      outcome: { by: "model", text: "A landlord must give at least 60 days' written notice.", retried: true, firstProblem: "It says two." },
    });
    expect(met).toContain(
      "The ordinance asks for no fewer than 60 days' written notice before a rent increase starts (line 41). Your notice gives 21 days.",
    );
    expect(met).not.toContain("Notice not valid");
    expect(met).toContain("Notice of rent increase: 21 days (rule: under 60 days)");
    expect(met).toContain("Ordinance L41 line found and holds the figure");
    expect(met).not.toMatch(/citation checked|verified|legally correct/i);
    expect(met).toContain("model wrote figures and units compared A landlord must give at least 60 days' written notice.");
    expect(met).toContain("It did not check the meaning");
    expect(met).toContain("The first try was refused and asked for again. It says two.");

    expect(row("R1")).toContain("Put this rule in plain words");
    expect(row("R1", undefined, true)).not.toContain("Put this rule in plain words");
    expect(row("R1", { status: "writing", draft: "A landlord" })).toContain("model is writing A landlord");
    const fallback = row("R12", {
      status: "done",
      engine: "Scripted demo",
      outcome: { by: "ordinance", text: lineOf(ORDINANCE, 56)!, problems: ["First.", 'It keeps the legal word "notwithstanding".'] },
    });
    expect(fallback).toContain(
      "The line names the days from 1 December to 28 February. This demo's fixed date, 19 December 2026, is inside them.",
    );
    expect(fallback).toContain('refused twice It keeps the legal word "notwithstanding". So no rewrite is shown here');
    expect(fallback).toContain("either Children at home: 2 (rule: at least 1)");

    // A result that rests on a label the model chose says so.
    const resting = text(
      renderToStaticMarkup(
        createElement(RuleRow, {
          result: results.find((r) => r.rule.id === "R10")!,
          plain: undefined,
          today: TODAY,
          busy: false,
          unchecked: new Set<FactId>(["work"]),
          onExplain: nothing,
          onShowLine: nothing,
        }),
      ),
    );
    expect(resting).toContain("Work: part time (rule: full time or part time) model's reading, not checked");
    expect(resting).not.toContain("Children at home: 2 (rule: at least 1) model's reading");
    expect(row("R10")).not.toContain("model's reading, not checked");
    const settled = (skipped: FactId[]) =>
      text(renderToStaticMarkup(createElement(Settled, { focus: false, skipped, onAskAgain: nothing })));
    expect(settled([])).toContain("nothing left to ask No missing fact could change a result.");
    // With a question skipped, the page does not claim that nothing could change.
    expect(settled(["income"])).toContain("You skipped household income a month. The results that need it stay open");
    expect(settled(["income"])).not.toContain("No missing fact could change a result");
    expect(settled(["income"])).toContain("Ask me again");

    expect(row("R3")).toContain("Cannot tell yet: it depends on time in this home");
    expect(row("R6")).toContain("Age: 34. This rule looks for: at least 65 (it cites line 79).");
    expect(row("R6")).not.toContain("eligible");
    const held = screen([{ ...rule("R1"), line: 44 }], AMIRA_FACTS, ORDINANCE, TODAY)[0]!;
    const withheld = text(
      renderToStaticMarkup(
        createElement(RuleRow, { result: held, plain: undefined, today: TODAY, busy: false, onExplain: nothing, onShowLine: nothing }),
      ),
    );
    expect(withheld).toContain('Result withheld');
    expect(withheld).toContain('line check failed Line 44 does not say "60".');
    expect(withheld).not.toContain("Put this rule in plain words");
  });

  it("draws the marked text, the letters and the audit", () => {
    const at = AMIRA.indexOf("3 weeks");
    const notes = { ...emptyNotes(), noticeDays: { source: "text", said: "3 weeks", span: [at, at + 7], sum: null, used: [] } as FactNote };
    const marked = renderToStaticMarkup(createElement(MarkedText, { text: AMIRA, notes }));
    expect(marked).toContain('<mark class="quiet-caseworker-mark">3 weeks<span class="quiet-caseworker-mark-tag">notice</span></mark>');
    expect(text(marked)).toContain("I'm 34, two kids");

    const results = screen(RULES, AMIRA_FACTS, ORDINANCE, TODAY);
    const [landlord] = draftLetters(results, AMIRA_FACTS, ORDINANCE, LETTER_SUPPORT, TODAY);
    const letter = text(renderToStaticMarkup(createElement(LetterView, { letter: landlord! })));
    expect(letter).toContain("Draft letter to your landlord 3 of 3 cited lines found, each holding the figures or words it is cited for");
    expect(letter).toContain("Subject: Your notice of a rent increase");
    const bad = text(
      renderToStaticMarkup(
        createElement(LetterView, { letter: { ...landlord!, check: { written: 3, found: 3, supported: 2, unsupported: [44], ok: false } } }),
      ),
    );
    expect(bad).toContain("This draft is withheld: it cites line 44");
    expect(bad).not.toContain("Subject:");

    const audit = (broken: boolean) => {
      const rules = broken ? RULES.map((r) => (r.id === "R1" ? { ...r, line: 44 } : r)) : RULES;
      return text(
        renderToStaticMarkup(
          createElement(AuditPanel, {
            rules,
            results: screen(rules, AMIRA_FACTS, ORDINANCE, TODAY),
            ordinance: ORDINANCE,
            support: new Map([[18, "counting time"]]),
            focus: { line: 41, tick: 1 },
            broken,
            onBreak: nothing,
          }),
        ),
      );
    };
    expect(audit(false)).toContain(
      "R1 Rent increase notice renting and notice under 60 days The ordinance asks for no fewer than 60 days' written notice before a rent increase starts (line 41). Your notice gives [notice]. L41 line found and holds \"60\"",
    );
    expect(audit(false)).toContain("It does not show that a rule reads its line correctly");
    expect(audit(false)).toContain("105 This ordinance enters into force on 1 July 2026.");
    expect(audit(false)).toContain("counted as 7 days for each week. counting time");
    expect(audit(true)).toContain('L44 Line 44 does not say "60".');
  });
});

/** What the prior-art check asked for: information instead of conclusions, and the safety gaps closed. */
describe("quiet-caseworker: after the prior-art check", () => {
  const none = new Map<number, FactId>();
  const nothing = () => undefined;
  const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/\s+/g, " ");
  /** Words that name a conclusion about someone's case. No result and no rule sentence may hold one. */
  const CONCLUSION =
    /\b(?:eligible|eligibility|qualif\w*|entitled|illegal|unlawful|invalid|not valid|protected|your rights?|you may|you can|you must|applies to you)\b/i;

  const TOMAS = facts({ age: known(71), children: known(0), income: known(3100), rent: known(1450), renting: known(true), work: known("retired"), noticeDays: known(60), tenancyMonths: known(264) });
  const MINA = facts({ age: known(22), children: known(0), income: known(2400), rent: known(1100), renting: known(true), work: known("student"), noticeDays: NOT_APPLICABLE, tenancyMonths: known(5) });
  const DANA = facts({ age: known(41), children: known(3), income: known(6200), renting: known(false), work: known("full time") });
  const JOBLESS = facts({ age: known(40), children: known(4), income: known(3000), rent: known(900), renting: known(true), work: known("unemployed"), noticeDays: known(10), tenancyMonths: known(7) });
  const PEOPLE = [AMIRA_FACTS, TOMAS, MINA, DANA, JOBLESS, emptyFacts()];

  it("words every result as information: what the ordinance line gives, then the visitor's figure", () => {
    const r1 = screen(RULES, AMIRA_FACTS, ORDINANCE, TODAY)[0]!;
    expect(r1.says).toBe(
      "The ordinance asks for no fewer than 60 days' written notice before a rent increase starts (line 41). Your notice gives 21 days.",
    );
    for (const r of RULES) {
      // Every rule sentence names its line and at least one fact of the visitor's, and no conclusion.
      expect(r.met, r.id).toContain("(line {line})");
      expect(r.met, r.id).toMatch(/\{(?!line\})\w+\}/);
      expect(r.met, r.id).not.toMatch(CONCLUSION);
      expect(r.name, r.id).not.toMatch(CONCLUSION);
      expect(r.letter?.point ?? "", r.id).not.toMatch(CONCLUSION);
    }
    let seen = 0;
    for (const given of PEOPLE) {
      for (const r of screen(RULES, given, ORDINANCE, TODAY)) {
        expect(r.says, r.rule.id).not.toMatch(CONCLUSION);
        expect(r.says, r.rule.id).not.toMatch(/\{\w+\}/);
        if (r.outcome === "met" || r.outcome === "not-met") expect(r.says, r.rule.id).toContain(`line ${r.rule.line}`);
        seen += 1;
      }
    }
    expect(seen).toBe(72);

    // When the conditions do not hold, code names the comparison that failed, the visitor's figure first.
    const says = (id: string, given: Facts) => screen([rule(id)], given, ORDINANCE, TODAY)[0]!.says;
    expect(says("R6", AMIRA_FACTS)).toBe("Age: 34. This rule looks for: at least 65 (it cites line 79).");
    expect(says("R1", TOMAS)).toBe("Notice of rent increase: 60 days. This rule looks for: under 60 days (it cites line 41).");
    expect(says("R12", MINA)).toBe("Children at home: 0; Age: 22. This rule looks for one of: at least 1; at least 65 (it cites line 56).");
    // Settled although a fact is missing: no comparison failed, and the sentence says why it is settled.
    expect(says("R7", facts({ renting: known(true), rent: known(0) }))).toBe(
      "No answer to the missing facts could meet this rule's conditions (it cites line 48).",
    );
    expect(says("R3", AMIRA_FACTS)).toBe("Cannot tell yet: it depends on time in this home.");
    expect(screen([{ ...rule("R1"), line: 44 }], AMIRA_FACTS, ORDINANCE, TODAY)[0]!.says).toBe(
      "Result withheld: the cited line failed its check.",
    );

    // A fact that is missing is said to be missing, not left as a mark.
    expect(says("R12", TOMAS.children.state === "known" ? withFact(TOMAS, "children", MISSING) : TOMAS)).toContain(
      "Your facts: children at home: not known; age: 71.",
    );
    expect(fillSays("L{line}: {noticeDays}, {rent}, {shoeSize}", withFact(AMIRA_FACTS, "rent", NOT_APPLICABLE), 41)).toBe(
      "L41: 21 days, none, {shoeSize}",
    );
    expect(describeSays(rule("R2"))).toBe(
      "Where a tenancy has lasted 60 months or longer, the ordinance asks for no fewer than 90 days' notice of a rent increase (line 42). Your tenancy has lasted [time in the home] and your notice gives [notice].",
    );
    // A figure in a rule sentence that the cited line lacks still fails the line check.
    expect(verifyCitation({ ...rule("R1"), met: "The ordinance asks for 75 days (line {line}). Your notice gives {noticeDays}." }, ORDINANCE).missing).toEqual(["75"]);
  });

  it("refuses a plain-words rewrite that speaks to the reader, so it cannot read as a finding", async () => {
    const l88 = lineOf(ORDINANCE, 88)!;
    // Every figure right, and still refused: under a visitor's result this would say "you qualify".
    expect(
      checkPlain("If you rent and have a child at home and get 7,200 crowns or less a month, you can get the child housing supplement.", l88),
    ).toEqual({ ok: false, problem: 'It says "you". Write about a tenant and a landlord, not about the reader.' });
    expect(checkPlain("Your landlord must tell you in writing at least 60 days before the rent goes up.", lineOf(ORDINANCE, 41)!)).toMatchObject({
      ok: false,
      problem: 'It says "you". Write about a tenant and a landlord, not about the reader.',
    });
    expect(checkPlain("A landlord must give at least 60 days' written notice. That protects you're home.", lineOf(ORDINANCE, 41)!).ok).toBe(false);
    // The same sentence about any tenant is kept.
    expect(checkPlain("A tenant with a child at home whose household gets 7,200 crowns or less a month can get the child housing supplement.", l88).ok).toBe(true);
    for (const r of RULES) expect(plainPrompt(lineOf(ORDINANCE, r.line)!)).toContain('Write about a tenant and a landlord, not about "you".');

    // A model that keeps saying "you": asked again with the reason, then the ordinance line stands.
    const prompts: string[] = [];
    const engine = createScriptedEngine({
      brain: () => ({
        task: (request) => {
          prompts.push(request.prompt);
          return "If you have a child at home and get 7,200 crowns or less a month, you can get the child housing supplement.";
        },
      }),
    });
    const outcome = await explainRule(engine, rule("R4"), l88);
    expect(outcome).toMatchObject({ by: "ordinance", text: l88 });
    expect(prompts[1]).toContain('Your last reply was not usable: It says "you".');
    // The scripted stand-in never does: its rewrites are about a tenant.
    const scripted = createScriptedEngine({ brain: () => brain });
    for (const r of RULES) {
      const written = await explainRule(scripted, r, lineOf(ORDINANCE, r.line)!);
      expect(written.text, r.id).not.toMatch(/\byou(?:r|rs)?\b/i);
    }
  });

  it("reads the period of an amount, and says so when the text gave none", async () => {
    expect(periodRead(numbersIn("I make 5,800 a month")[0]!)).toBe("written");
    expect(periodRead(numbersIn("I make 5,800")[0]!)).toBe("assumed");
    expect(checkNumberReply("5,800", "income", numbersIn("I make 5,800 a month"), none)).toMatchObject({ kind: "kept", period: "written" });
    expect(checkNumberReply("5,800", "income", numbersIn("I make 5,800"), none)).toMatchObject({ kind: "kept", period: "assumed" });
    expect(checkNumberReply("1,450", "rent", numbersIn("the rent is 1,450"), none)).toMatchObject({ kind: "kept", period: "assumed" });
    // Only an amount of money has a period.
    expect(checkNumberReply("34", "age", numbersIn(AMIRA), none)).not.toHaveProperty("period");
    // A weekly or a yearly amount is read as such and refused: the page asks for the monthly one.
    expect(checkNumberReply("400", "income", numbersIn("I make 400 a week"), none)).toMatchObject({ kind: "refused" });
    expect(FACTS.income.question).toContain("in a month, before tax");
    expect(FACTS.income.label).toBe("Household income a month");

    const calls: CallRecord[] = [];
    const engine = createScriptedEngine({ brain: () => brain });
    const bare = await readSituation(engine, "I'm 40, I rent, two kids, and I make 5,800.", MAX_TEXT, { onCall: (call) => calls.push(call) });
    expect(bare.facts.income).toEqual(known(5800));
    expect(bare.notes.income).toMatchObject({ source: "text", said: "5,800", period: "assumed" });
    expect(calls.find((call) => call.label === "Read: household income a month")!.check).toContain(
      "code found no period word next to it, so it is counted as monthly and the chip says so",
    );
    const amira = await readSituation(createScriptedEngine({ brain: () => brain }), AMIRA, MAX_TEXT);
    expect(amira.notes.income).toMatchObject({ source: "text", period: "written" });
    expect(amira.notes.noticeDays).not.toHaveProperty("period");

    const counting = verifyCounting(ORDINANCE, COUNTING_LINES);
    const chip = (note: FactNote) =>
      text(renderToStaticMarkup(createElement(FactChip, { id: "income", state: known(5800), note, reading: false, disabled: false, counting, onChange: nothing })));
    const assumed = chip(bare.notes.income);
    expect(assumed).toContain("crowns a month, before tax");
    expect(assumed).toContain("Code found no period word (week, month, year) next to this amount. It is counted as a monthly amount: check that.");
    expect(assumed).toContain("Yes, that is a month");
    const written = chip(amira.notes.income);
    expect(written).toContain("your text says: a month");
    expect(written).not.toContain("no period word");
    expect(written).not.toContain("Yes, that is a month");
    expect(chip({ source: "you" })).toContain("you set this counted as a monthly amount");
    const ask = text(
      renderToStaticMarkup(
        createElement(FollowUp, { question: { fact: "income", rules: [rule("R4")] }, disabled: false, counting, autoFocus: false, onAnswer: nothing, onSkip: nothing }),
      ),
    );
    expect(ask).toContain("How much money does your household get in a month, before tax?");
    expect(ask).toContain("If yours is by the week or by the year, work out the monthly amount first: this page does not convert it.");
  });

  it("files a result as close to the line when an amount is within 5% of the figure that decides it", () => {
    expect(CLOSE_PERCENT).toBe(5);
    // 5% of 6,500 is 325.
    expect([withinClose(6175, 6500), withinClose(6174, 6500), withinClose(6825, 6500), withinClose(6826, 6500)]).toEqual([true, false, true, false]);
    expect(withinClose(0, 0)).toBe(false);

    const parent = (income: number) => facts({ renting: known(false), work: known("full time"), children: known(3), income: known(income) });
    const r10 = (income: number) => screen([rule("R10")], parent(income), ORDINANCE, TODAY)[0]!;
    // Under the figure and close: the comparison holds as given, and the page still gives no plain yes.
    const under = r10(6200);
    expect(under).toMatchObject({
      outcome: "met",
      close: [{ atom: 2, facts: ["income"], label: "Household income a month", have: "6,200 crowns", limit: "6,500 crowns" }],
    });
    expect(standingOf(under)).toBe("close");
    expect(under.says).toBe(
      "Close to the line: check the exact figure. Household income a month: 6,200 crowns. The ordinance line gives 6,500 crowns (line 93).",
    );
    expect(under.says.startsWith(CLOSE_HEADLINE)).toBe(true);
    expect(under.trace.map((item) => item.close)).toEqual([false, false, true]);
    // Over the figure and close: no plain no either.
    const over = r10(6600);
    expect(over.outcome).toBe("not-met");
    expect(standingOf(over)).toBe("close");
    expect(over.says).toContain("Household income a month: 6,600 crowns. The ordinance line gives 6,500 crowns (line 93).");
    // Far from the figure, and exactly at the edges of the 5%.
    expect([5800, 6174, 6175, 6500, 6501, 6825, 6826, 7000].map((income) => standingOf(r10(income)))).toEqual([
      "met",
      "met",
      "close",
      "close",
      "close",
      "close",
      "not-met",
      "not-met",
    ]);
    expect(r10(5800).says).toContain("Your facts: work: full time; children at home: 3; household income a month: 5,800 crowns.");

    // A close amount in a rule that fails for another reason is no close call: Amira is 34, and
    // her 5,800 is within 5% of the senior discount's 6,000.
    const senior = screen([rule("R6")], AMIRA_FACTS, ORDINANCE, TODAY)[0]!;
    expect(withinClose(5800, 6000)).toBe(true);
    expect(senior.close).toEqual([]);
    expect(standingOf(senior)).toBe("not-met");
    expect(closeCalls(rule("R6").when, withFact(AMIRA_FACTS, "age", known(70)))).toHaveLength(1);

    // The share of rent in income is a figure of the line too.
    const burden = (rent: number) => screen([rule("R7")], facts({ renting: known(true), income: known(3500), rent: known(rent) }), ORDINANCE, TODAY)[0]!;
    expect([900, 1400, 1401, 2000].map((rent) => [burden(rent).outcome, standingOf(burden(rent))])).toEqual([
      ["not-met", "not-met"],
      ["not-met", "close"],
      ["met", "close"],
      ["met", "met"],
    ]);
    expect(burden(1401).says).toBe(
      "Close to the line: check the exact figure. Rent a month as a share of income: about 40% (1,401 of 3,500). The ordinance line gives 40% (line 48).",
    );

    // Only amounts of money: a notice of 58 days is a count of days, not "about" anything.
    const notice = screen([rule("R1")], facts({ renting: known(true), noticeDays: known(58) }), ORDINANCE, TODAY)[0]!;
    expect(notice.close).toEqual([]);
    expect(standingOf(notice)).toBe("met");
    // A rule that still waits for a fact is open, not close.
    const open = screen([rule("R10")], facts({ work: known("full time"), income: known(6200) }), ORDINANCE, TODAY)[0]!;
    expect(open).toMatchObject({ outcome: "open", close: [] });
    // Whether a close amount matters can hang on a fact that is missing. By the figures alone
    // 6,100 is over 6,000 whatever the age, but for someone of 70 the page would say "close", so
    // the rule stays open and the age is asked for: "no answer could change a result" stays true.
    const ageless = facts({ renting: known(true), income: known(6100) });
    expect(decide(rule("R6").when, ageless)).toEqual({ truth: false, dependsOn: [] });
    expect(weigh(rule("R6").when, ageless)).toEqual({ truth: null, dependsOn: ["age"], close: [] });
    const waiting = screen([rule("R6")], ageless, ORDINANCE, TODAY);
    expect(waiting[0]).toMatchObject({ outcome: "open", dependsOn: ["age"], says: "Cannot tell yet: it depends on age." });
    expect(nextQuestion(waiting)).toMatchObject({ fact: "age" });
    expect(notWorthAsking(waiting, ageless)).not.toContain("age");
    const aged = (age: number) => screen([rule("R6")], withFact(ageless, "age", known(age)), ORDINANCE, TODAY)[0]!;
    expect([standingOf(aged(70)), standingOf(aged(30))]).toEqual(["close", "not-met"]);
    expect(aged(30).says).toBe("Age: 30. This rule looks for: at least 65 (it cites line 79).");
    // Two close amounts that tip the result only together are both named.
    const both = screen([rule("R7")], facts({ renting: known(true), income: known(4100), rent: known(1620) }), ORDINANCE, TODAY)[0]!;
    expect(both.outcome).toBe("not-met");
    expect(both.close.map((call) => call.atom)).toEqual([1, 2]);
    expect(both.says).toBe(
      "Close to the line: check the exact figure. Household income a month: 4,100 crowns. The ordinance line gives 4,000 crowns (line 48). Rent a month as a share of income: about 39.5% (1,620 of 4,100). The ordinance line gives 40% (line 48).",
    );
    // A close amount beside a clear miss: the result is a plain one, and it names the clear miss.
    const clearMiss = screen([rule("R7")], facts({ renting: known(true), income: known(4100), rent: known(800) }), ORDINANCE, TODAY)[0]!;
    expect(standingOf(clearMiss)).toBe("not-met");
    expect(clearMiss.says).toBe(
      "Rent a month as a share of income: about 19.5% (800 of 4,100). This rule looks for: over 40% (it cites line 48).",
    );
    // With no amount near a figure, weighing is deciding.
    for (const r of RULES) expect(weigh(r.when, AMIRA_FACTS), r.id).toEqual({ ...decide(r.when, AMIRA_FACTS), close: [] });
    // A withheld rule says nothing about the facts at all.
    expect(screen([{ ...rule("R10"), line: 400 }], parent(6200), ORDINANCE, TODAY)[0]).toMatchObject({ outcome: "withheld", close: [] });

    // The bundled sample of Dana shows it: 6,200 against 6,500.
    const dana = screen(RULES, DANA, ORDINANCE, TODAY);
    expect(tally(dana)).toEqual({ met: 0, "not-met": 11, open: 0, withheld: 0, close: 1, cited: 12 });
    expect(dana.filter((r) => standingOf(r) === "close").map((r) => r.rule.id)).toEqual(["R10"]);

    const row = renderToStaticMarkup(
      createElement(RuleRow, { result: under, plain: undefined, today: TODAY, busy: false, onExplain: nothing, onShowLine: nothing }),
    );
    expect(text(row)).toContain("Close to the line: check the exact figure.");
    expect(text(row)).toContain("within 5% of the figure in the ordinance line, so this page gives no yes or no here");
    expect(text(row)).toContain("Household income a month: 6,200 crowns (rule: at most 6,500 crowns) within 5% of the line");
    // The close comparison gets neither a tick nor a cross, and the row is not drawn as a plain yes.
    expect(row).toContain('aria-label="close to the line"');
    expect(row.match(/aria-label="holds"/g)).toHaveLength(2);
    expect(row).toContain("quiet-caseworker-rule-wait");
    expect(row).not.toContain("quiet-caseworker-rule-met");
    const overRow = renderToStaticMarkup(
      createElement(RuleRow, { result: over, plain: undefined, today: TODAY, busy: false, onExplain: nothing, onShowLine: nothing }),
    );
    // Not folded away with the plain "not met" rows.
    expect(overRow).not.toContain("<details");
    expect(overRow).not.toContain('aria-label="does not hold"');
  });

  it("drafts letters that state facts and ask questions, and withholds one that claims a right", () => {
    expect(CLAIM_WORDS).toEqual(expect.arrayContaining(["must", "void", "illegal", "entitled", "right", "rights", "cannot"]));
    expect(checkLetterTone("A landlord must give 60 days. Is that so?")).toEqual({ claims: ["must"], questions: 1, ok: false });
    expect(checkLetterTone("I would like to use that right.")).toEqual({ claims: ["right"], questions: 0, ok: false });
    // Facts alone are not a draft either: it has to ask.
    expect(checkLetterTone("Your notice gives me 21 days.")).toEqual({ claims: [], questions: 0, ok: false });
    // Whole words only: "writing" is not "right".
    expect(checkLetterTone("Could you answer in writing?")).toEqual({ claims: [], questions: 1, ok: true });

    let drafts = 0;
    for (const given of PEOPLE) {
      for (const letter of draftLetters(screen(RULES, given, ORDINANCE, TODAY), given, ORDINANCE, LETTER_SUPPORT, TODAY)) {
        drafts += 1;
        expect(letter.tone, letter.text).toMatchObject({ claims: [], ok: true });
        expect(letter.check.ok, letter.text).toBe(true);
        // The warning travels with the copied text, and the title says what this is.
        expect(letter.text.startsWith(DRAFT_NOTE)).toBe(true);
        expect(letter.title).toMatch(/^Draft /);
        expect(letter.text).not.toMatch(/\b(?:must|shall|void|illegal|entitled|rights?|cannot|valid|invalid)\b/i);
        const points = letter.text.split("\n").filter((line) => /^\d+\. /.test(line));
        expect(points.length).toBeGreaterThan(0);
        // To a landlord, every point ends in a question, then its citation.
        if (letter.id === "landlord") {
          for (const point of points) expect(point).toMatch(/\? \(Riverbend Housing Ordinance L\d+\)$/);
        }
      }
    }
    expect(drafts).toBe(9);
    expect(DRAFT_NOTE).toContain("Riverbend and its ordinance are invented");
    expect(DRAFT_NOTE).toContain("tenant advice service");

    // Someone edits the rule table so that a point claims a duty: the draft is withheld.
    const claiming = RULES.map((r) =>
      r.id === "R1"
        ? { ...r, letter: { to: "landlord" as const, point: "Your notice gives me {noticeDays}. A landlord must give no fewer than 60 days' written notice. Is that right?" } }
        : r,
    );
    const [bad] = draftLetters(screen(claiming, AMIRA_FACTS, ORDINANCE, TODAY), AMIRA_FACTS, ORDINANCE, LETTER_SUPPORT, TODAY);
    expect(bad!.check.ok).toBe(true);
    expect(bad!.tone).toEqual({ claims: ["must", "right"], questions: 3, ok: false });
    const stopped = text(renderToStaticMarkup(createElement(LetterView, { letter: bad! })));
    expect(stopped).toContain('This draft is withheld: it holds "must", "right", and a draft here states facts and asks questions.');
    expect(stopped).not.toContain("Subject:");

    const [good] = draftLetters(screen(RULES, AMIRA_FACTS, ORDINANCE, TODAY), AMIRA_FACTS, ORDINANCE, LETTER_SUPPORT, TODAY);
    const shown = text(renderToStaticMarkup(createElement(LetterView, { letter: good! })));
    expect(shown).toContain(`Word filter: none of ${CLAIM_WORDS.length} claiming words (must, shall, void, invalid and the like) is in this draft, and it asks 3 questions. A word list does not read meaning.`);
    expect(shown).toContain("[Draft from a demo.");

    // The caution the page puts above every draft.
    const caution = text(renderToStaticMarkup(createElement(LetterCaution)));
    expect(caution).toContain("A starting point, not a letter to send as it is.");
    expect(caution).toContain("Check it with a tenant advice service before you send anything");
    expect(caution).toContain("A word filter keeps a list of words that claim a right, such as “must”, out of it.");
    // The draft is dated with the page's made-up day, and the caution says so.
    expect(caution).toContain("it is dated with this demo's fixed day, not with today's date");
  });

  it("opens under a notice that cannot be scrolled past unseen: invented city, made-up dates, not legal advice", () => {
    const html = renderToStaticMarkup(createElement(EngineProvider, null, createElement(QuietCaseworker)));
    const page = text(html);
    // The notice is the first thing the demo draws.
    expect(html.startsWith('<div class="quiet-caseworker-banner')).toBe(true);
    expect(page).toContain("Riverbend is invented. This is a screening demo, not legal advice.");
    expect(page).toContain("were made up for this demo. No real law stands behind any result.");
    expect(page).toContain("The rules carry a made-up date: the ordinance text says “in force on 1 July 2026”, and the page's “today” is fixed at 19 December 2026.");
    expect(page).toContain("It does not say what your rights are.");
    expect(page).toContain("A real version would need rules written and kept current by a legal aid office.");
    // The dates in the notice are the ones the data carries.
    expect(formatDate(ORDINANCE_AS_OF)).toBe("1 July 2026");
    expect(lineOf(ORDINANCE, 2)).toContain(`in force on ${formatDate(ORDINANCE_AS_OF)}`);
    expect(lineOf(ORDINANCE, 2)).toContain("A fictional text");
    expect(formatDate(TODAY)).toBe("19 December 2026");
    // Where the text goes, said for the engine in use. The scripted stand-in uploads nothing.
    // (Node reports no network state, so the page draws its offline wording here.)
    expect(page).toContain("nothing you type is uploaded");
    // No label claims more than a line check.
    expect(page).not.toMatch(/verified|legally correct|citation checked|guarantee/i);
    expect(page).not.toContain("—");
  });

  it("claims no more in its texts than the prior-art check supports", () => {
    expect(meta).toMatchObject({ slug: "quiet-caseworker", title: "Quiet Caseworker", audience: "personal", icon: "Scale", status: "works" });
    expect(meta.tagline).toContain("invented city");
    expect(meta.tagline).toContain("not legal advice");
    // The closest existing things are named, and the claim is "we found no", not "there is none".
    for (const name of ["Missouri", "18F", "Publicodes"]) expect(meta.newHere).toContain(name);
    expect(meta.newHere).toContain("What differs here is");
    expect(meta.newHere).toContain("We found no page that combines these.");
    expect(meta.newHere).toContain("not legal advice");
    // Where the text goes, for both kinds of engine.
    expect(meta.whyLocal).toContain("With the model in the tab, nothing typed is uploaded.");
    expect(meta.whyLocal).toContain('With the "your own server" engine, the text goes to that server.');
    // No real model was run on this page, and the texts say so.
    expect(meta.modelJob).toContain("built and tested with the scripted stand-in only");
    // The two limits the review left open are stated, not hidden.
    expect(meta.codeJob).toContain("It can still file a written number under the wrong fact");
    expect(meta.codeJob).toContain("does not check its meaning");
    expect(meta.codeJob).toContain("a check of the line, not of the law");
    for (const copy of [meta.tagline, meta.modelJob, meta.codeJob, meta.whyLocal, meta.newHere, DRAFT_NOTE, CLOSE_HEADLINE]) {
      expect(copy).not.toMatch(/—|–/);
      expect(copy).not.toMatch(/nobody|does not exist|the first\b|revolution|guarantee|verified|always/i);
    }
  });
});

/** What a second, sceptical pass found: one hostile input for each promise the page makes. */
describe("quiet-caseworker: after the audit", () => {
  const none = new Map<number, FactId>();
  const nothing = () => undefined;
  const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/\s+/g, " ");
  const DANA = facts({ age: known(41), children: known(3), income: known(6200), renting: known(false), work: known("full time") });

  it("does not take an hourly, a fortnightly or a quarterly amount for a monthly one", async () => {
    const per = (written: string) => numbersIn(written).map((token) => token.per);
    expect(per("I earn 15 an hour and pay 900 a month")).toEqual(["hour", "month"]);
    expect(per("I make 12.50/hr")).toEqual(["hour"]);
    expect(per("my hourly rate is 14")).toEqual(["hour"]);
    expect(per("I get 800 biweekly")).toEqual(["fortnight"]);
    expect(per("my bi-weekly pay is 800")).toEqual(["fortnight"]);
    expect(per("the rent is 2,700 a quarter")).toEqual(["quarter"]);
    // "15 an hour" used to be kept as 15 crowns a month, under every income figure in the table.
    expect(checkNumberReply("15", "income", numbersIn("I earn 15 an hour"), none)).toEqual({
      kind: "refused",
      problem: '"15" is an hourly amount in the text, not a monthly one, and code does not convert it.',
    });
    expect(checkNumberReply("2,700", "rent", numbersIn("the rent is 2,700 a quarter"), none)).toEqual({
      kind: "refused",
      problem: '"2,700" is a quarterly amount in the text, not a monthly one, and code does not convert it.',
    });

    const engine = createScriptedEngine({ brain: () => brain });
    const hourly = await readSituation(engine, "I'm 30, I rent, two kids, and I make 15 an hour.", MAX_TEXT);
    expect(hourly.facts.income).toEqual(MISSING);
    expect(hourly.notes.income).toEqual({
      source: "not-said",
      refused: '"15" is an hourly amount in the text, not a monthly one, and code does not convert it.',
    });
    // So no result is filed as met on an income nobody has: the income is asked for.
    const results = screen(RULES, hourly.facts, ORDINANCE, TODAY);
    expect(results.find((r) => r.rule.id === "R4")).toMatchObject({ outcome: "open", dependsOn: ["income"] });
    expect(nextQuestion(results)).toMatchObject({ fact: "income" });

    // An amount with a period word next to it is money and nothing else: a model that answers
    // "40" to every question fills no age and no count of children from "40 an hour".
    const wage = numbersIn("I earn 40 an hour. I am a student and I rent.");
    expect(checkNumberReply("40", "age", wage, none)).toEqual({
      kind: "refused",
      problem: '"40" has a period word next to it in the text, so code takes it for an amount of money, not for age.',
    });
    expect(checkNumberReply("5,800", "children", numbersIn("I make 5,800 a month"), none).kind).toBe("refused");
    const stubborn = createScriptedEngine({ brain: () => ({ task: (request) => (request.task === "read-number" ? "40" : "not said") }) });
    const nothingKept = await readSituation(stubborn, "I earn 40 an hour. I am a student and I rent.", MAX_TEXT);
    expect(nothingKept.facts).toEqual(emptyFacts());
    expect(nothingKept.claims.size).toBe(0);
    // An age that is written as an age is still kept.
    expect(checkNumberReply("40", "age", numbersIn("I am 40 and I earn 40 an hour"), none)).toMatchObject({ kind: "kept", value: 40, tokenIndex: 0 });

    // The limit of a word list, pinned: no listed word next to the amount, so it is counted as
    // monthly, and the chip says that code found no period word, not that the text gives none.
    expect(per("I get 400 each Friday")).toEqual([null]);
    const friday = checkNumberReply("400", "income", numbersIn("I get 400 each Friday"), none);
    expect(friday).toMatchObject({ kind: "kept", value: 400, period: "assumed" });
    const counting = verifyCounting(ORDINANCE, COUNTING_LINES);
    const chip = text(
      renderToStaticMarkup(
        createElement(FactChip, {
          id: "income",
          state: known(400),
          note: { source: "text", said: "400", span: [6, 9], sum: null, used: [], period: "assumed" },
          reading: false,
          disabled: false,
          counting,
          onChange: nothing,
        }),
      ),
    );
    expect(chip).toContain("Code found no period word (week, month, year) next to this amount.");
    expect(chip).not.toContain("Your text gives no period");
  });

  it("lets the warnings travel with a copied draft: the demo's fixed day, and a mark on a point close to the line", () => {
    const [office] = draftLetters(screen(RULES, DANA, ORDINANCE, TODAY), DANA, ORDINANCE, LETTER_SUPPORT, TODAY);
    expect(office!.id).toBe("office");
    const lines = office!.text.split("\n");
    expect(lines[0]).toBe(DRAFT_NOTE);
    expect(lines[1]).toBe("[The dates in this draft are counted from the demo's fixed day, 19 December 2026, not from the calendar.]");
    expect(lines[1]).toBe(draftDateNote(TODAY));
    // 6,200 against 6,500: the result is "close to the line", and so is the point in the draft.
    expect(CLOSE_NOTE).toBe("[Close to the line: check the exact figure before you send this.]");
    expect(office!.text).toContain(
      `Monthly household income: 6,200 crowns, which is not above 6,500 crowns. (Riverbend Housing Ordinance L93) ${CLOSE_NOTE}`,
    );
    // The notes are no citation and hold no claiming word: both checks still pass.
    expect(office!.check).toMatchObject({ written: 3, supported: 3, ok: true });
    expect(office!.tone.ok).toBe(true);

    // Far from the figure, the point carries no mark.
    const far = withFact(DANA, "income", known(5000));
    const [plain] = draftLetters(screen(RULES, far, ORDINANCE, TODAY), far, ORDINANCE, LETTER_SUPPORT, TODAY);
    expect(plain!.text).toContain("Monthly household income: 5,000 crowns, which is not above 6,500 crowns. (Riverbend Housing Ordinance L93)");
    expect(plain!.text).not.toContain("Close to the line");
    for (const letter of draftLetters(screen(RULES, AMIRA_FACTS, ORDINANCE, TODAY), AMIRA_FACTS, ORDINANCE, LETTER_SUPPORT, TODAY)) {
      expect(letter.text).not.toContain("Close to the line");
      expect(letter.text.split("\n")[1]).toBe(draftDateNote(TODAY));
    }
    // The date note names whatever day the draft was counted from.
    const later = draftLetters(screen(RULES, AMIRA_FACTS, ORDINANCE, "2027-03-01"), AMIRA_FACTS, ORDINANCE, LETTER_SUPPORT, "2027-03-01");
    expect(later[0]!.text).toContain("the demo's fixed day, 1 March 2027, not from the calendar");
    expect(later[0]!.text).toContain("Riverbend, 1 March 2027");
  });

  it("does not say in a draft that a deposit was asked for: the deposit line reads the age only", () => {
    const young = facts({ age: known(22), renting: known(true) });
    const results = screen(RULES, young, ORDINANCE, TODAY);
    expect(results.find((r) => r.rule.id === "R8")!.outcome).toBe("met");
    const [landlord] = draftLetters(results, young, ORDINANCE, LETTER_SUPPORT, TODAY);
    expect(landlord!.text).toContain("Could you tell me how the deposit for this home fits with that line? (Riverbend Housing Ordinance L38)");
    expect(landlord!.text).not.toContain("the deposit you ask for");
    expect(landlord!.tone.ok && landlord!.check.ok).toBe(true);
  });

  it("stops a draft that claims a duty in another form of the word, and pins what a word list misses", () => {
    expect(checkLetterTone("The law requires 60 days and you are obliged to comply. Do you agree?")).toEqual({
      claims: ["requires", "obliged"],
      questions: 1,
      ok: false,
    });
    expect(checkLetterTone("You violated the ordinance. Will you pay what you owe?").claims).toEqual(["owe", "violated"]);
    for (const word of ["require", "required", "owes", "entitlement", "illegally", "unlawfully", "breached", "breaches", "violate", "violates"]) {
      expect(checkLetterTone(`Is it so that ${word} holds here?`).ok, word).toBe(false);
    }
    // A word list catches its words and nothing else: this claims a duty with none of them, and
    // passes. The page says "a word list does not read meaning" under every draft.
    expect(checkLetterTone("You have to give me 60 days. Agreed?")).toEqual({ claims: [], questions: 1, ok: true });
    const [good] = draftLetters(screen(RULES, AMIRA_FACTS, ORDINANCE, TODAY), AMIRA_FACTS, ORDINANCE, LETTER_SUPPORT, TODAY);
    expect(text(renderToStaticMarkup(createElement(LetterView, { letter: good! })))).toContain("A word list does not read meaning.");
  });

  it("pins what the plain-words check does not catch, and says so next to every rewrite", () => {
    const l41 = lineOf(ORDINANCE, 41)!;
    // Every number kept and the meaning turned round: the check compares figures, units and words.
    const reversed = "A landlord may give fewer than 60 days' written notice before the rent goes up.";
    expect(checkPlain(reversed, l41)).toEqual({ ok: true, text: reversed });
    // A conclusion without "you" passes the two word lists as well.
    expect(checkPlain("A landlord must give at least 60 days' written notice before a rent increase. So this notice is invalid.", l41).ok).toBe(true);
    // So the block under a result names the model, and says what code did and did not do.
    const result = screen([rule("R1")], AMIRA_FACTS, ORDINANCE, TODAY)[0]!;
    const row = text(
      renderToStaticMarkup(
        createElement(RuleRow, {
          result,
          plain: { status: "done", engine: "Scripted demo", outcome: { by: "model", text: reversed, retried: false } },
          today: TODAY,
          busy: false,
          onExplain: nothing,
          onShowLine: nothing,
        }),
      ),
    );
    expect(row).toContain("The rule in plain words model wrote figures and units compared");
    expect(row).toContain("The model was asked to restate the ordinance line for any tenant. It is not a finding about you.");
    expect(row).toContain("ran two word lists over the rewrite. It did not check the meaning, so read the line itself, quoted above.");
    // The ordinance line itself stands in the same row.
    expect(row).toContain(l41);
  });

  it("words a failed comparison as the rule's condition, not as what the ordinance line asks for", () => {
    // Line 41 asks for no fewer than 60 days. The rule fires on a notice under 60 days. Saying
    // "the ordinance line looks for: under 60 days" would state the invented law the wrong way round.
    const tomas = facts({ age: known(71), children: known(0), income: known(3100), rent: known(1450), renting: known(true), work: known("retired"), noticeDays: known(60), tenancyMonths: known(264) });
    expect(lineOf(ORDINANCE, 41)).toContain("no fewer than 60 days");
    const r1 = screen([rule("R1")], tomas, ORDINANCE, TODAY)[0]!;
    expect(r1.outcome).toBe("not-met");
    expect(r1.says).toBe("Notice of rent increase: 60 days. This rule looks for: under 60 days (it cites line 41).");
    let seen = 0;
    for (const given of [tomas, AMIRA_FACTS, DANA, emptyFacts(), facts({ renting: known(true), rent: known(0) })]) {
      for (const result of screen(RULES, given, ORDINANCE, TODAY)) {
        if (result.outcome !== "not-met" || result.close.length > 0) continue;
        seen += 1;
        expect(result.says, result.rule.id).not.toMatch(/ordinance line looks for|conditions of line/);
        expect(result.says, result.rule.id).toContain(`(it cites line ${result.rule.line})`);
      }
    }
    expect(seen).toBeGreaterThan(20);
    // What the line itself gives is said only where it is the line's own figure.
    const close = screen([rule("R10")], DANA, ORDINANCE, TODAY)[0]!;
    expect(close.says).toContain("The ordinance line gives 6,500 crowns (line 93).");
    expect(lineOf(ORDINANCE, 93)).toContain("6,500 crowns");
  });

  it("says in the call log which reply was off the list when a label was asked for twice", async () => {
    const calls: CallRecord[] = [];
    const engine = createScriptedEngine({ brain: () => brain });
    // "I work", with no hours: the stand-in says "employed", then "not said".
    await readSituation(engine, "I work in a shop and we rent. I'm 30.", MAX_TEXT, { onCall: (call) => calls.push(call) });
    const work = calls.find((call) => call.label === "Read: work")!;
    expect(work).toMatchObject({ reply: "not said", flagged: true });
    expect(work.check).toBe(
      'the first reply, "employed", named nothing on the list, so code asked again. Then: nothing to keep: the fact stays empty',
    );
    // A label kept on the second try: the mark is explained, and the label still waits for the visitor.
    let asked = 0;
    const second = createScriptedEngine({
      brain: () => ({ task: (request) => (request.task !== "read-choice" ? "NONE" : ++asked === 1 ? "banana" : "yes") }),
    });
    const later: CallRecord[] = [];
    const intake = await readSituation(second, "We rent.", MAX_TEXT, { onCall: (call) => later.push(call) });
    expect(intake.notes.renting).toEqual({ source: "model", said: "yes", retried: true });
    expect(later.find((call) => call.label === "Read: renting")).toMatchObject({
      reply: "yes",
      flagged: true,
      check:
        'the first reply, "banana", named nothing on the list, so code asked again. Then: on the list: "yes". Code cannot check a label against the text, so the chip asks you to confirm it',
    });
    // A "none" from the model is shown as the model's answer, which code cannot check.
    const chip = text(
      renderToStaticMarkup(
        createElement(FactChip, {
          id: "age",
          state: MISSING,
          note: { source: "not-said" },
          reading: false,
          disabled: false,
          counting: verifyCounting(ORDINANCE, COUNTING_LINES),
          onChange: nothing,
        }),
      ),
    );
    expect(chip).toContain("the model found none in your text");
  });

  it("holds no network call and no storage in its own files, and words the page's claims as what code does", () => {
    // No `import.meta` here: this file imports a binding called `meta`, and Vite's transform trips over the two.
    type Fs = { readFileSync(path: string, encoding: "utf8"): string; readdirSync(path: string): string[] };
    type Proc = { cwd(): string; getBuiltinModule(id: "node:fs"): Fs };
    const proc = (globalThis as unknown as { process: Proc }).process;
    const fs = proc.getBuiltinModule("node:fs");
    const folder = `${proc.cwd()}/demos/quiet-caseworker`;
    const sources = fs.readdirSync(folder).filter((name) => /\.(?:tsx?|css)$/.test(name));
    expect(sources.length).toBeGreaterThanOrEqual(8);
    for (const name of sources) {
      const source = fs.readFileSync(`${folder}/${name}`, "utf8");
      // "Nothing you type is uploaded" is a claim about what this code does not do.
      expect(source, name).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|localStorage|sessionStorage|indexedDB|document\.cookie|https?:\/\//);
    }

    const html = renderToStaticMarkup(createElement(EngineProvider, null, createElement(QuietCaseworker)));
    const page = text(html);
    expect(page).toContain("nothing you type is uploaded");
    expect(page).not.toMatch(/all the logic there is|the violet lines|press the button again/);
    // One notice at the top, then the first step. Where the text goes is said under the text field.
    const order = ["kept current by a legal aid office.", "1. Say it in your own words", "no name or address needed", "nothing you type is uploaded", "Read my situation"].map((piece) => page.indexOf(piece));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((left, right) => left - right)).toEqual(order);
    expect(html.match(/role="note"/g)).toHaveLength(2);
    // A group of results is named after the rules' conditions: for a notice rule, meeting the
    // rule's condition means falling short of what the line asks for.
    const pageSource = fs.readFileSync(`${folder}/index.tsx`, "utf8");
    expect(pageSource).toContain('title: "Your facts meet the conditions of these rules"');
    expect(pageSource).not.toContain("conditions of these lines");
    const audit = text(
      renderToStaticMarkup(
        createElement(AuditPanel, {
          rules: RULES,
          results: screen(RULES, AMIRA_FACTS, ORDINANCE, TODAY),
          ordinance: ORDINANCE,
          support: new Map(),
          focus: null,
          broken: false,
          onBreak: nothing,
        }),
      ),
    );
    expect(audit).toContain("This table is every rule the results rest on.");
    // What "line found and holds the figure" does not mean, pinned: a rule that reads line 42 the
    // wrong way round (90 months of tenancy, 60 days of notice) still finds its line and both figures.
    const swapped: Rule = {
      ...rule("R2"),
      when: { all: [{ renting: true }, { fact: "tenancyMonths", op: ">=", value: 90 }, { fact: "noticeDays", op: "<", value: 60 }] },
    };
    expect(verifyCitation(swapped, ORDINANCE)).toMatchObject({ ok: true, missing: [] });
    expect(audit).toContain("It does not show that a rule reads its line correctly");
    // The texts above the page: a retry is a second call, a tenancy in weeks is rounded down, and
    // without WebGPU what is left is the form.
    expect(meta.modelJob).toContain("one small call per fact and one more when code refuses the reply");
    expect(meta.codeJob).toContain("says so when it rounds a tenancy down to whole months");
    expect(meta.codeJob).toContain("an amount with no such word next to it is counted as monthly, and its chip says so");
    expect(convertDuration(6, "week", "months")).toMatchObject({ value: 1, sum: "6 weeks × 7 ÷ 30 = 1 month, rounded down" });
    expect(meta.whyLocal).toContain("what is left there is the form");
    expect(meta.whyLocal).not.toContain("gets the form only");
    for (const copy of [meta.tagline, meta.modelJob, meta.codeJob, meta.whyLocal, meta.newHere, CLOSE_NOTE, draftDateNote(TODAY)]) {
      expect(copy).not.toMatch(/—|–/);
      expect(copy).not.toMatch(/nobody|does not exist|the first\b|revolution|guarantee|verified|always/i);
    }
  });
});
