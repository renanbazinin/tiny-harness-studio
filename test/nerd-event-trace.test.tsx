/**
 * Nerd Mode event trace (src/components/EventTrace.tsx) rendered with react-dom/server: complete
 * and error events (one of them referencing itself), thousands of events (only the newest rows are
 * rendered), junk and hostile entries, the filter chips, and the translated chrome around badges
 * that stay English.
 */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { EventTrace } from "../src/components/EventTrace";
import { classifyFilter, describeTraceEvent, isTraceEvent } from "../src/components/eventTraceLogic";
import type { AskResult, HarnessEvent, ToolStepRecord, TurnBudgetSnapshot } from "keyhole-harness";
import { createFormatters } from "../src/i18n/format";
import { I18nProvider } from "../src/i18n/I18nProvider";
import type { Locale } from "../src/i18n/locales";
import { createTranslator, type MessageKey, type TranslateVars } from "../src/i18n/translate";
import { MOCK_NOW } from "./helpers/mockStudioState";

let errorSpy: MockInstance<typeof console.error>;
let warnSpy: MockInstance<typeof console.warn>;

beforeEach(() => {
  vi.setSystemTime(MOCK_NOW);
  errorSpy = vi.spyOn(console, "error");
  warnSpy = vi.spyOn(console, "warn");
});

afterEach(() => {
  // No React key / prop warnings and no missing translations in any render.
  expect(errorSpy).not.toHaveBeenCalled();
  expect(warnSpy).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// Helpers and fixtures
// ---------------------------------------------------------------------------

function render(node: ReactNode, locale: Locale = "en"): string {
  return renderToStaticMarkup(<I18nProvider initialLocale={locale}>{node}</I18nProvider>);
}

/** Text as react-dom/server escapes it. */
function esc(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
}

function tr(locale: Locale, key: MessageKey, vars?: TranslateVars): string {
  return esc(createTranslator(locale)(key, vars));
}

function count(markup: string, pattern: RegExp): number {
  return (markup.match(new RegExp(pattern.source, "g")) ?? []).length;
}

type ChipView = { label: string; count: string; pressed: boolean; disabled: boolean };

/** The filter chips of a rendered trace, in order. */
function chipsOf(markup: string): ChipView[] {
  const out: ChipView[] = [];
  const pattern = /<button type="button" class="nerd-chip"([^>]*)>([^<]*)<span class="nerd-chip__count mono">([^<]*)<\/span><\/button>/g;
  for (const match of markup.matchAll(pattern)) {
    const attrs = match[1] ?? "";
    out.push({
      label: match[2] ?? "",
      count: match[3] ?? "",
      pressed: attrs.includes('aria-pressed="true"'),
      disabled: attrs.includes('disabled=""'),
    });
  }
  return out;
}

function step(overrides: Partial<ToolStepRecord> = {}): ToolStepRecord {
  return {
    id: "call-1",
    turn: 1,
    name: "search_document",
    args: { document: "prod-outage.log", query: "ERROR" },
    describe: 'Search prod-outage.log for "ERROR"',
    summary: "20 matches",
    startedAt: MOCK_NOW,
    durationMs: 120,
    resultChars: 2_840,
    resultTokens: 710,
    ...overrides,
  };
}

function snapshot(turn: number): TurnBudgetSnapshot {
  return {
    turn,
    contextTokens: 8_192,
    systemTokens: 400,
    inlineDocsTokens: 0,
    docCardsTokens: 600,
    historyTokens: 300,
    activeToolsTokens: 710,
    standInsTokens: 0,
    totalSentTokens: 2_010,
    freeTokens: 6_182,
    rawDocumentsTokens: 40_000,
    savingsPercent: 95,
    tokenScale: 1,
  };
}

/** A complete event whose result lists the event itself (as the harness does). */
function completeEvent(): HarnessEvent {
  const events: HarnessEvent[] = [];
  const result = { text: "Done.", turns: 3, finalSentTokens: 1_234, savingsPercent: 42.5, events } as unknown as AskResult;
  const event: HarnessEvent = { type: "complete", timestamp: MOCK_NOW + 5_000, result };
  events.push(event);
  return event;
}

/** An error event with a partial result that references the event (a cycle). */
function errorEvent(): HarnessEvent {
  const events: HarnessEvent[] = [];
  const partial = { text: "", turns: 1, events } as unknown as AskResult;
  const event: HarnessEvent = {
    type: "error",
    timestamp: MOCK_NOW + 6_000,
    message: "Context window exceeded",
    kind: "context_overflow",
    partial,
  };
  events.push(event);
  return event;
}

/** `turns` rounds of turn_start, tool_call_start, tool_call_end and token_budget (4 events each). */
function longRun(turns: number): HarnessEvent[] {
  const out: HarnessEvent[] = [];
  for (let turn = 1; turn <= turns; turn += 1) {
    const at = MOCK_NOW + turn * 1_000;
    out.push({ type: "turn_start", timestamp: at, turn, maxTurns: turns, phase: "tools" });
    out.push({
      type: "tool_call_start",
      timestamp: at + 1,
      turn,
      callId: `call-${turn}`,
      name: "search_document",
      args: { query: `q${turn}` },
      describe: `Search for q${turn}`,
    });
    out.push({ type: "tool_call_end", timestamp: at + 2, step: step({ id: `call-${turn}`, turn }) });
    out.push({ type: "token_budget", timestamp: at + 3, snapshot: snapshot(turn) });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Complete and error events
// ---------------------------------------------------------------------------

describe("complete and error events", () => {
  it("summarizes a self-referencing complete event and a typed error", () => {
    const html = render(<EventTrace events={[completeEvent(), errorEvent()]} />);
    expect(html).toContain(">COMPLETE<");
    expect(html).toContain(">ERROR<");
    expect(html).toContain("Done in 3 turns · tokens sent: 1,234 · saved: 42.5%");
    expect(html).toContain("[context_overflow] Context window exceeded");
    expect(html).toContain(tr("en", "nerd.trace.count", { count: 2 }));
    expect(html).toContain("2 events");
    // Summaries follow their own text direction; badges and times are technical, always LTR.
    expect(html).toMatch(/<p class="nerd-trace__summary" dir="auto">/);
    expect(html).toMatch(/<span class="badge badge-emerald" dir="ltr">COMPLETE<\/span>/);
    expect(html).toMatch(/<span class="badge badge-rose" dir="ltr">ERROR<\/span>/);
  });

  it("shows the JSON of both events, cycles included, when JSON is on", () => {
    const html = render(<EventTrace events={[completeEvent(), errorEvent()]} initialShowJson />);
    expect(count(html, /<pre class="nerd-code" dir="ltr">/)).toBe(2);
    expect(html).toContain("&quot;[Circular]&quot;");
    expect(html).toContain("&quot;type&quot;: &quot;complete&quot;");
    expect(html).toContain("&quot;kind&quot;: &quot;context_overflow&quot;");
    // Each row's JSON toggle says what it does now.
    expect(html).toContain(`aria-label="${tr("en", "nerd.trace.rowJsonHide")}"`);
    expect(html).toContain('aria-expanded="true"');
  });

  it("keeps JSON collapsed by default", () => {
    const html = render(<EventTrace events={[completeEvent()]} />);
    expect(html).not.toContain('<pre class="nerd-code"');
    expect(html).toContain(`aria-label="${tr("en", "nerd.trace.rowJsonShow")}"`);
    expect(html).toContain('aria-expanded="false"');
  });

  it("cuts a very large event's JSON preview", () => {
    const details = "x".repeat(50_000);
    const big: HarnessEvent = { type: "overflow_recovery", timestamp: MOCK_NOW, turn: 2, strategy: "shrink_results", details };
    const html = render(<EventTrace events={[big]} initialShowJson />);
    const pre = html.match(/<pre class="nerd-code" dir="ltr">([\s\S]*?)<\/pre>/)?.[1] ?? "";
    expect(pre.length).toBeGreaterThan(10_000);
    expect(pre.length).toBeLessThan(13_000);
    expect(pre.endsWith("…")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Thousands of events
// ---------------------------------------------------------------------------

describe("long traces", () => {
  it("renders only the newest 200 of 2,000 events", () => {
    const events = longRun(500);
    expect(events).toHaveLength(2_000);
    const html = render(<EventTrace events={events} />);
    expect(count(html, /<li class="nerd-trace__row">/)).toBe(200);
    expect(html).toContain("2,000 events");
    expect(html).toContain(tr("en", "nerd.trace.showEarlier", { count: 500 }));
    expect(html).toContain("Show 500 earlier events");
    // Newest first window: turns 451–500 are shown, older ones are behind the button.
    expect(html).toContain(">TURN 500<");
    expect(html).toContain(">TURN 451<");
    expect(html).not.toContain(">TURN 450<");
    // The chips count every event, not just the rendered ones.
    const chips = chipsOf(html);
    expect(chips.map((c) => c.count)).toEqual(["2,000", "0", "1,000", "0", "500", "0"]);
  });

  it("stays windowed with 20,000 events", () => {
    const events = longRun(5_000);
    const html = render(<EventTrace events={events} />);
    expect(count(html, /<li class="nerd-trace__row">/)).toBe(200);
    expect(html).toContain("20,000 events");
    expect(html).toContain(">TURN 5000<");
  });

  it("offers the remaining count when fewer than 500 rows are hidden", () => {
    const html = render(<EventTrace events={longRun(60)} />);
    expect(count(html, /<li class="nerd-trace__row">/)).toBe(200);
    expect(html).toContain("Show 40 earlier events");
  });

  it("has no earlier-events button for a short trace", () => {
    const html = render(<EventTrace events={longRun(3)} />);
    expect(count(html, /<li class="nerd-trace__row">/)).toBe(12);
    expect(html).not.toContain("earlier event");
  });
});

// ---------------------------------------------------------------------------
// Junk and hostile entries
// ---------------------------------------------------------------------------

describe("malformed events", () => {
  const throwingType = Object.defineProperty({}, "type", {
    enumerable: true,
    get(): never {
      throw new Error("type");
    },
  });
  const throwingTimestamp = Object.defineProperty({ type: "turn_start", turn: 7, maxTurns: 9, phase: "final" }, "timestamp", {
    enumerable: true,
    get(): never {
      throw new Error("timestamp");
    },
  });
  const hostileProxy = new Proxy(
    {},
    {
      get(): never {
        throw new Error("proxy");
      },
    },
  );

  const junk = [
    null,
    undefined,
    42,
    "turn_start",
    {},
    { type: 7 },
    throwingType,
    hostileProxy,
    { type: "tool_call_end", timestamp: 1 },
    { type: "token_budget", timestamp: 2, snapshot: null },
    { type: "complete", timestamp: 3, result: null },
    { type: "citations_verified", timestamp: 4, report: {} },
    { type: "error", timestamp: 5 },
    { type: "plan", timestamp: "soon", plan: { inline: "nope" }, bypassHarness: false },
    { type: "masking_applied", timestamp: Number.POSITIVE_INFINITY, roundsMasked: "two" },
    { type: "custom_event", timestamp: 6 },
    throwingTimestamp,
    { type: "text_delta", timestamp: 7, turn: 1, delta: "secret-text-delta" },
    { type: "thinking_delta", timestamp: 8, turn: 1, delta: "secret-thinking-delta" },
  ] as unknown as HarnessEvent[];

  it("recognizes only objects with a readable string type", () => {
    expect(isTraceEvent(throwingType)).toBe(false);
    expect(isTraceEvent(hostileProxy)).toBe(false);
    expect(isTraceEvent(throwingTimestamp)).toBe(true);
  });

  it("renders every readable event and skips the rest, with and without JSON", () => {
    for (const showJson of [false, true]) {
      const html = render(<EventTrace events={junk} initialShowJson={showJson} />);
      // 9 typed events: tool_call_end, token_budget, complete, citations_verified, error, plan,
      // masking_applied, custom_event and the turn_start with a throwing timestamp.
      expect(count(html, /<li class="nerd-trace__row">/)).toBe(9);
      expect(html).toContain("9 events");
      for (const label of ["TOOL_CALL_END", "BUDGET", "COMPLETE", "CITATIONS", "ERROR", "PLAN 5K", "MASKING", "CUSTOM_EVENT", "TURN 7"]) {
        expect(html).toContain(`>${label}<`);
      }
      expect(html).toContain("Started turn 7/9 (final)");
      expect(html).not.toContain("secret-text-delta");
      expect(html).not.toContain("secret-thinking-delta");
      expect(html).not.toContain("undefined");
      expect(html).not.toContain("NaN");
    }
  });

  it("describes malformed events with an empty summary and time", () => {
    for (const ev of junk.filter(isTraceEvent)) {
      const row = describeTraceEvent(ev);
      expect(typeof row.label).toBe("string");
      expect(row.label).not.toBe("");
      expect(row.summary).not.toContain("undefined");
      expect(row.summary).not.toContain("NaN");
    }
    expect(describeTraceEvent(throwingTimestamp as unknown as HarnessEvent)).toMatchObject({ label: "TURN 7", time: "" });
    expect(describeTraceEvent({ type: "error", timestamp: 5 } as unknown as HarnessEvent)).toMatchObject({ cls: "badge-rose", summary: "" });
  });

  it("tolerates a missing or non-array event list", () => {
    expect(render(<EventTrace events={undefined as unknown as HarnessEvent[]} />)).toContain(tr("en", "nerd.trace.empty"));
    expect(render(<EventTrace events={{ length: 3 } as unknown as HarnessEvent[]} />)).toContain(tr("en", "nerd.trace.empty"));
  });
});

// ---------------------------------------------------------------------------
// Chips, empty state and actions
// ---------------------------------------------------------------------------

describe("filter chips and actions", () => {
  it("presses All and disables the chips with no events", () => {
    const events: HarnessEvent[] = [
      { type: "turn_start", timestamp: MOCK_NOW, turn: 1, maxTurns: 3, phase: "tools" },
      { type: "nudge_retry", timestamp: MOCK_NOW + 1, turn: 1, reason: "malformed_call", attempt: 2 },
      { type: "tool_call_end", timestamp: MOCK_NOW + 2, step: step({ error: "Document not found" }) },
    ];
    const html = render(<EventTrace events={events} />);
    const chips = chipsOf(html);
    expect(chips.map((c) => c.label)).toEqual(["All", "Plan", "Tools", "Recovery", "Budget", "Citations"]);
    expect(chips.map((c) => c.count)).toEqual(["3", "0", "1", "1", "0", "0"]);
    expect(chips.map((c) => c.pressed)).toEqual([true, false, false, false, false, false]);
    expect(chips.map((c) => c.disabled)).toEqual([false, true, false, false, true, true]);
    expect(html).toContain(`role="group" aria-label="${tr("en", "nerd.trace.filter.label")}"`);
    // A failed tool call gets the rose badge; a nudge names its reason.
    expect(html).toMatch(/<span class="badge badge-rose" dir="ltr">TOOL END<\/span>/);
    expect(html).toContain("Retried turn 1 (attempt 2, reason=malformed_call)");
  });

  it("shows the empty state with the actions disabled", () => {
    const html = render(<EventTrace events={[]} />);
    expect(html).toContain(tr("en", "nerd.trace.empty"));
    expect(html).toContain("0 events");
    expect(html).toMatch(/<button type="button" class="btn btn-sm btn-ghost" aria-pressed="false" disabled="">/);
    expect(html).toMatch(/<button type="button" class="btn btn-sm" disabled="">/);
    expect(html).not.toContain('<ol class="nerd-trace__list"');
  });

  it("enables Show JSON and Export once there are events", () => {
    const html = render(<EventTrace events={longRun(1)} />);
    expect(html).toMatch(/<button type="button" class="btn btn-sm btn-ghost" aria-pressed="false">/);
    expect(html).toContain(tr("en", "nerd.trace.export"));
  });
});

// ---------------------------------------------------------------------------
// Languages
// ---------------------------------------------------------------------------

describe("translated chrome", () => {
  const events = [completeEvent(), { type: "turn_start", timestamp: MOCK_NOW, turn: 2, maxTurns: 4, phase: "tools" } as HarnessEvent];

  for (const locale of ["ru", "he", "ar"] as const) {
    it(`renders the ${locale} chrome around English badges`, () => {
      const html = render(<EventTrace events={events} />, locale);
      const fmt = createFormatters(locale);
      expect(html).toContain(tr(locale, "nerd.trace.heading"));
      expect(html).toContain(tr(locale, "nerd.trace.count", { count: 2 }));
      expect(html).toContain(tr(locale, "nerd.trace.filter.all"));
      expect(html).toContain(tr(locale, "nerd.trace.showJson"));
      expect(html).not.toContain(">Event trace<");
      expect(html).toContain(">COMPLETE<");
      expect(html).toContain(">TURN 2<");
      expect(html).toContain(tr(locale, "nerd.trace.sum.turn", { turn: 2, maxTurns: 4, phase: "tools" }));
      expect(html).toContain(
        tr(locale, "nerd.trace.sum.complete", { turns: 3, tokens: fmt.number(1_234), percent: fmt.percent(0.425, 1) }),
      );
      expect(html).not.toMatch(/>nerd\.[a-z]/);
    });
  }

  it("formats numbers in summaries for the locale", () => {
    const ru = { t: createTranslator("ru"), fmt: createFormatters("ru") };
    const row = describeTraceEvent(completeEvent(), ru);
    expect(row.label).toBe("COMPLETE");
    expect(row.summary).toBe(
      ru.t("nerd.trace.sum.complete", { turns: 3, tokens: ru.fmt.number(1_234), percent: ru.fmt.percent(0.425, 1) }),
    );
    expect(row.summary).toContain(ru.fmt.number(1_234));
    expect(ru.fmt.number(1_234)).not.toBe("1,234");
    // English stays the default.
    expect(describeTraceEvent(completeEvent()).summary).toBe("Done in 3 turns · tokens sent: 1,234 · saved: 42.5%");
  });

  it("puts the turn of a recovered overflow in the Russian locative («на 3-м ходу»)", () => {
    const ru = { t: createTranslator("ru"), fmt: createFormatters("ru") };
    const overflow: HarnessEvent = {
      type: "overflow_recovery",
      timestamp: MOCK_NOW,
      turn: 3,
      strategy: "shrink_results",
      details: "results capped at 2400 chars",
    };
    const row = describeTraceEvent(overflow, ru);
    expect(row.summary).toBe("Переполнение на 3-м ходу устранено через shrink_results: results capped at 2400 chars");
    expect(row.summary).not.toContain("ходе");
  });

  it("shows a clock time for valid timestamps only", () => {
    expect(describeTraceEvent(completeEvent()).time).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    expect(describeTraceEvent({ type: "turn_start", timestamp: Number.NaN, turn: 1, maxTurns: 1, phase: "final" }).time).toBe("");
  });
});

describe("the harness's stops", () => {
  const stopped: HarnessEvent = {
    type: "thinking_stopped",
    timestamp: MOCK_NOW,
    turn: 2,
    reason: "budget",
    thinkingTokens: 1_204,
    budgetTokens: 1_180,
    answerStep: true,
  };
  const cut: HarnessEvent = { type: "answer_stopped", timestamp: MOCK_NOW, turn: 3, reason: "loop", keptCharacters: 1_520 };

  it("badges them, files them under resilience and sums them up", () => {
    expect(describeTraceEvent(stopped)).toMatchObject({
      cls: "badge-amber",
      label: "THINKING STOP",
      summary: "Stopped thinking on turn 2 (reason=budget) · thinking tokens: 1,204 · budget: 1,180 · Sent again without thinking",
    });
    expect(describeTraceEvent({ ...stopped, answerStep: false }).summary).toBe(
      "Stopped thinking on turn 2 (reason=budget) · thinking tokens: 1,204 · budget: 1,180",
    );
    expect(describeTraceEvent(cut)).toMatchObject({
      cls: "badge-amber",
      label: "ANSWER CUT",
      summary: "Cut a repeating answer on turn 3 (reason=loop) · characters kept: 1,520",
    });
    expect(classifyFilter(stopped)).toBe("resilience");
    expect(classifyFilter(cut)).toBe("resilience");
    for (const locale of ["ru", "he", "ar"] as const) {
      const i18n = { t: createTranslator(locale), fmt: createFormatters(locale) };
      expect(describeTraceEvent(stopped, i18n).summary, locale).toContain(i18n.t("nerd.trace.sum.answerStep"));
      expect(describeTraceEvent(cut, i18n).summary, locale).toContain(i18n.fmt.number(1_520));
    }
    // Malformed: no summary, no crash.
    expect(describeTraceEvent({ type: "thinking_stopped", timestamp: 1 } as unknown as HarnessEvent)).toMatchObject({
      label: "THINKING STOP",
      summary: "",
    });
  });
});

describe("a skill's form", () => {
  const ran: HarnessEvent = {
    type: "skill_run",
    timestamp: MOCK_NOW,
    skill: "table-number",
    picks: { operation: "sum", column: "revenue", filters: ["Europe", "Asia"], group: "none" },
    asks: 1,
    outcome: "ran",
    misses: [],
    call: { id: "skill_1", name: "aggregate_table", args: { document_id: "sales", metrics: ["sum:revenue"] } },
  };
  const skipped: HarnessEvent = {
    type: "skill_run",
    timestamp: MOCK_NOW,
    skill: "table-number",
    picks: {},
    asks: 0,
    outcome: "skipped",
    misses: [],
    reason: "too long",
  };

  it("badges it by outcome, files it under tools and sums up the form's answers", () => {
    expect(describeTraceEvent(ran)).toMatchObject({
      cls: "badge-emerald",
      label: "SKILL",
      summary: "Skill table-number: ran · form requests: 1 · operation: sum; column: revenue; filters: Europe, Asia; group: none",
    });
    expect(describeTraceEvent(skipped)).toMatchObject({
      cls: "badge-amber",
      label: "SKILL",
      summary: "Skill table-number: skipped (reason=too long) · form requests: 0",
    });
    expect(describeTraceEvent({ ...ran, outcome: "none", call: undefined, picks: { operation: "none" } })).toMatchObject({
      cls: "badge-muted",
      summary: "Skill table-number: none · form requests: 1 · operation: none",
    });
    expect(classifyFilter(ran)).toBe("tools");
    for (const locale of ["ru", "he", "ar"] as const) {
      const i18n = { t: createTranslator(locale), fmt: createFormatters(locale) };
      expect(describeTraceEvent(skipped, i18n).summary, locale).toBe(
        i18n.t("nerd.trace.sum.skillReason", { skill: "table-number", outcome: "skipped", reason: "too long", asks: 0 }),
      );
    }
    // Malformed: no summary, no crash.
    expect(describeTraceEvent({ type: "skill_run", timestamp: 1 } as unknown as HarnessEvent)).toMatchObject({ label: "SKILL", summary: "" });
  });
});
