/**
 * Pure helpers of the Nerd Mode event trace (src/components/EventTrace.tsx): safe JSON, the event
 * guard, the row view (badge, summary, time) and the filter groups. Kept out of the .tsx so that
 * module exports only components and Vite's React Fast Refresh can update it in place. The chat
 * column and the execution flow use `safeJsonStringify` for tool arguments and results.
 */
import type { HarnessEvent } from "keyhole-harness";
import { createFormatters, type Formatters } from "../i18n/format";
import { LOCALE_INFO, type Locale } from "../i18n/locales";
import { createTranslator, type Translator } from "../i18n/translate";

/**
 * `JSON.stringify` that never throws. A value that is its own ancestor (a cycle) becomes
 * "[Circular]" (shared, non-cyclic references are kept), BigInt becomes its decimal string, and
 * anything else that cannot be serialized (throwing getters / toJSON) falls back to `String(value)`
 * or "[Unserializable]". Top-level values JSON cannot represent (undefined, functions, symbols)
 * give "".
 */
export function safeJsonStringify(value: unknown, space?: number): string {
  const ancestors: object[] = [];
  try {
    const json: string | undefined = JSON.stringify(
      value,
      function (this: unknown, _key: string, current: unknown): unknown {
        if (typeof current === "bigint") return current.toString();
        if (typeof current !== "object" || current === null) return current;
        // `this` is the object that holds `current`: drop ancestors that are no longer on the path.
        while (ancestors.length > 0 && ancestors[ancestors.length - 1] !== this) ancestors.pop();
        if (ancestors.includes(current)) return "[Circular]";
        ancestors.push(current);
        return current;
      },
      space,
    );
    return json ?? "";
  } catch {
    try {
      return String(value);
    } catch {
      return "[Unserializable]";
    }
  }
}

/** `value[name]` without trusting the object: a throwing getter or proxy trap reads as undefined. */
function readField(value: unknown, name: "type" | "timestamp"): unknown {
  if (typeof value !== "object" || value === null) return undefined;
  try {
    return (value as Record<string, unknown>)[name];
  } catch {
    return undefined;
  }
}

/** True for values shaped like a harness event (an object with a string `type`). */
export function isTraceEvent(value: unknown): value is HarnessEvent {
  return typeof readField(value, "type") === "string";
}

/** Filter chips of the trace ("all" also names an event that belongs to no group). */
export type TraceFilter = "all" | "plan" | "tools" | "resilience" | "budget" | "citations";

/** The filter group of an event ("all" when it belongs to none). */
export function classifyFilter(ev: HarnessEvent): TraceFilter {
  switch (readField(ev, "type")) {
    case "plan":
      return "plan";
    case "tool_call_start":
    case "tool_call_end":
    case "skill_run":
      return "tools";
    case "masking_applied":
    case "nudge_retry":
    case "overflow_recovery":
    case "thinking_stopped":
    case "answer_stopped":
    case "error":
      return "resilience";
    case "token_budget":
      return "budget";
    case "citations_verified":
    case "coverage_update":
      return "citations";
    default:
      return "all";
  }
}

/** What one trace row shows. */
export type TraceRowView = { cls: string; label: string; summary: string; time: string };

/** Translator and formatters for {@link describeTraceEvent} (English when omitted). */
export type TraceI18n = { t: Translator; fmt: Formatters };

let englishI18n: TraceI18n | null = null;

function defaultI18n(): TraceI18n {
  englishI18n ??= { t: createTranslator("en"), fmt: createFormatters("en") };
  return englishI18n;
}

/**
 * Badge, one-line summary and clock time of an event. Never throws: malformed events (missing
 * nested fields, bad timestamps) get a neutral badge and an empty summary / time.
 *
 * Badge labels are technical identifiers and stay English ("TURN 2", "TOOL END"); summaries are
 * translated with `i18n` (English by default), with tool names, arguments and raw details as data.
 */
export function describeTraceEvent(ev: HarnessEvent, i18n?: TraceI18n): TraceRowView {
  const { t, fmt } = i18n ?? defaultI18n();
  let badge: { cls: string; label: string };
  try {
    badge = badgeForEvent(ev);
  } catch {
    const type = readField(ev, "type");
    badge = { cls: "badge-muted", label: typeof type === "string" ? type.toUpperCase() : "EVENT" };
  }
  let summary = "";
  try {
    summary = summarizeEvent(ev, t, fmt);
  } catch {
    summary = "";
  }
  return { ...badge, summary, time: formatEventTime(readField(ev, "timestamp"), t.locale) };
}

const timeFormats = new Map<Locale, Intl.DateTimeFormat>();

function formatEventTime(timestamp: unknown, locale: Locale): string {
  if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) return "";
  try {
    let format = timeFormats.get(locale);
    if (!format) {
      format = new Intl.DateTimeFormat(LOCALE_INFO[locale]?.intl ?? "en", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      });
      timeFormats.set(locale, format);
    }
    return format.format(new Date(timestamp));
  } catch {
    return "";
  }
}

function thresholdShort(tokens: unknown): string {
  if (typeof tokens !== "number" || !Number.isFinite(tokens) || tokens <= 0) return "5K";
  if (tokens % 1000 === 0) return `${tokens / 1000}K`;
  return `${(tokens / 1000).toFixed(1)}K`;
}

function badgeForEvent(ev: HarnessEvent): { cls: string; label: string } {
  switch (ev.type) {
    case "plan":
      return { cls: "badge-emerald", label: `PLAN ${thresholdShort(ev.plan?.inlineThreshold)}` };
    case "turn_start":
      return { cls: "badge-muted", label: `TURN ${need(ev.turn)}` };
    case "token_budget":
      return { cls: "badge-cyan", label: "BUDGET" };
    case "tool_call_start":
      return { cls: "badge-cyan", label: "TOOL START" };
    case "tool_call_end":
      return { cls: ev.step.error ? "badge-rose" : "badge-emerald", label: "TOOL END" };
    case "masking_applied":
      return { cls: "badge-violet", label: "MASKING" };
    case "nudge_retry":
      return { cls: "badge-amber", label: "NUDGE" };
    case "overflow_recovery":
      return { cls: "badge-rose", label: "OVERFLOW" };
    case "thinking_stopped":
      return { cls: "badge-amber", label: "THINKING STOP" };
    case "answer_stopped":
      return { cls: "badge-amber", label: "ANSWER CUT" };
    case "skill_run":
      return {
        cls: ev.outcome === "ran" ? "badge-emerald" : ev.outcome === "skipped" ? "badge-amber" : "badge-muted",
        label: "SKILL",
      };
    case "coverage_update":
      return { cls: "badge-cyan", label: "COVERAGE" };
    case "citations_verified":
      return { cls: "badge-emerald", label: "CITATIONS" };
    case "complete":
      return { cls: "badge-emerald", label: "COMPLETE" };
    case "error":
      return { cls: "badge-rose", label: "ERROR" };
    default:
      return { cls: "badge-muted", label: String((ev as { type: string }).type).toUpperCase() };
  }
}

/** The value, or a throw when it is missing (so a malformed event gets an empty summary, not "undefined"). */
function need<T>(value: T | null | undefined): T {
  if (value === undefined || value === null || (typeof value === "number" && !Number.isFinite(value))) {
    throw new TypeError("missing field");
  }
  return value;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : String(need(value));
}

/** A skill form's answers as read: "field: value; field: value, value". */
function picksText(picks: unknown): string {
  if (!picks || typeof picks !== "object") return "";
  return Object.entries(picks)
    .flatMap(([field, value]) => {
      const answer = Array.isArray(value) ? value.filter((v) => typeof v === "string").join(", ") : value;
      return typeof answer === "string" && answer !== "" ? [`${field}: ${answer}`] : [];
    })
    .join("; ");
}

function summarizeEvent(ev: HarnessEvent, t: Translator, fmt: Formatters): string {
  switch (ev.type) {
    case "plan": {
      if (ev.bypassHarness) return t("nerd.trace.sum.planBypass");
      const plan = need(ev.plan);
      return t("nerd.trace.sum.plan", {
        threshold: fmt.compact(need(plan.inlineThreshold)),
        inline: need(plan.inline).length,
        cards: need(plan.searchable).length,
      });
    }
    case "turn_start":
      return t("nerd.trace.sum.turn", {
        turn: need(ev.turn),
        maxTurns: need(ev.maxTurns),
        phase: text(ev.phase),
      });
    case "token_budget": {
      const s = need(ev.snapshot);
      return t("nerd.trace.sum.budget", {
        sent: fmt.number(need(s.totalSentTokens)),
        context: fmt.number(need(s.contextTokens)),
        percent: fmt.percent(need(s.savingsPercent) / 100, 1),
      });
    }
    case "tool_call_start":
      return t(ev.repaired ? "nerd.trace.sum.toolStartRepaired" : "nerd.trace.sum.toolStart", {
        name: text(ev.name),
        describe: typeof ev.describe === "string" ? ev.describe : "",
      });
    case "tool_call_end": {
      const step = need(ev.step);
      const main = t("nerd.trace.sum.toolEnd", {
        name: text(step.name),
        duration: fmt.duration(need(step.durationMs)),
        tokens: need(step.resultTokens),
        summary: typeof step.summary === "string" ? step.summary : "",
      });
      const flags = [
        step.deduped ? t("nerd.flag.deduped") : "",
        step.repaired ? t("nerd.flag.repaired") : "",
        step.masked ? t("nerd.flag.masked") : "",
      ].filter((flag) => flag !== "");
      return flags.length > 0 ? `${main} · ${flags.join(" · ")}` : main;
    }
    case "masking_applied":
      return t("nerd.trace.sum.masking", {
        rounds: need(ev.roundsMasked),
        keep: String(need(ev.keepFullRounds)),
        freed: fmt.number(need(ev.tokensFreed)),
      });
    case "nudge_retry":
      return t("nerd.trace.sum.nudge", {
        turn: need(ev.turn),
        attempt: need(ev.attempt),
        reason: text(ev.reason),
      });
    case "overflow_recovery":
      return t("nerd.trace.sum.overflow", {
        turn: need(ev.turn),
        strategy: text(ev.strategy),
        details: typeof ev.details === "string" ? ev.details : "",
      });
    case "thinking_stopped": {
      const main = t("nerd.trace.sum.thinkingStopped", {
        turn: need(ev.turn),
        reason: text(ev.reason),
        tokens: fmt.number(need(ev.thinkingTokens)),
        budget: fmt.number(need(ev.budgetTokens)),
      });
      return ev.answerStep === true ? `${main} · ${t("nerd.trace.sum.answerStep")}` : main;
    }
    case "answer_stopped":
      return t("nerd.trace.sum.answerStopped", {
        turn: need(ev.turn),
        reason: text(ev.reason),
        kept: fmt.number(need(ev.keptCharacters)),
      });
    case "skill_run": {
      const vars = { skill: text(ev.skill), outcome: text(ev.outcome), asks: need(ev.asks) };
      const main =
        typeof ev.reason === "string"
          ? t("nerd.trace.sum.skillReason", { ...vars, reason: ev.reason })
          : t("nerd.trace.sum.skill", vars);
      const picks = picksText(ev.picks);
      return picks ? `${main} · ${picks}` : main;
    }
    case "coverage_update":
      return t("nerd.trace.sum.coverage", { count: Object.keys(need(ev.coverage)).length });
    case "citations_verified": {
      const report = need(ev.report);
      return t("nerd.trace.sum.citations", {
        supported: need(report.supported),
        checked: need(report.checked),
        unsupported: need(report.unsupported).length,
        unchecked: need(report.unchecked),
      });
    }
    case "complete": {
      const result = need(ev.result);
      return t("nerd.trace.sum.complete", {
        turns: need(result.turns),
        tokens: fmt.number(need(result.finalSentTokens)),
        percent: fmt.percent(need(result.savingsPercent) / 100, 1),
      });
    }
    case "error":
      return `${ev.kind ? `[${ev.kind}] ` : ""}${text(ev.message)}`;
    default:
      return "";
  }
}
