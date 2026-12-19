/**
 * The score card: what one acceptance run of one model scored. The in-page runner returns it and
 * posts it to the dev server, which saves it as acceptance/scores/<model-slug>/<ISO time>.json and
 * as latest.json next to it (vite.config.ts). No imports at run time: vite.config.ts uses this too.
 */
import type { HarnessEvent, SkillRun } from "keyhole-harness";
import type { Provenance } from "./graders";

/** Times and sizes from the reply's own metrics (never the runner's wait). */
export type ReplyMetrics = {
  /** Run start → first streamed token of any kind (thinking or answer). */
  ttftMs?: number;
  /** Run start → first answer token. */
  firstAnswerMs?: number;
  /** Run start → end of the reply: the whole generation, tool turns included. */
  generationMs?: number;
  /** Time spent thinking. */
  thinkingMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  thoughtTokens?: number;
  /** Generation speed, tokens per second. */
  decodeTps?: number;
  prefillTps?: number;
  /** Model requests of the reply (chat turns, forms, whole-document passes) and its harness turns
   *  (a form is no turn). */
  requests?: number;
  turns?: number;
  /** The window, and the tokens the last request sent. */
  contextTokens?: number;
  finalSentTokens?: number;
};

/** A skill asked for in a reply: what its form got (the harness's SkillRun, without the misses' choices). */
export type SkillScore = {
  skill: string;
  /** "ran": code made `call`. "none": no operation fit the question. "skipped": given up (see `reason`). */
  outcome: string;
  /** Form requests sent: 0 when the form was too long for the window, 2 after a missed pick. */
  asks: number;
  /** The answers read, as written. */
  picks: Record<string, string | string[]>;
  /** Answers the harness refused, by ask. */
  misses: Array<{ ask: number; field: string; value: string; reason: string }>;
  /** Why it was skipped: "unreadable", "cut off", "missed twice", "too long" or "error". */
  reason?: string;
  /** The args of the call code made, when it ran. */
  call?: Record<string, unknown>;
};

/** A skill run as the score card keeps it: the misses without their choices, the call as its args. */
export function skillScore(run: SkillRun): SkillScore {
  return {
    skill: run.skill,
    outcome: run.outcome,
    asks: run.asks,
    picks: run.picks,
    misses: run.misses.map(({ ask, field, value, reason }) => ({ ask, field, value, reason })),
    ...(run.reason !== undefined ? { reason: run.reason } : {}),
    ...(run.call ? { call: run.call.args } : {}),
  };
}

/** The skill runs of a reply, from its run's events: kept however the run ended, stopped or failed too. */
export function skillScoresOf(events: readonly HarnessEvent[]): SkillScore[] {
  return events.flatMap((event) => (event.type === "skill_run" ? [skillScore(event)] : []));
}

/** One scenario's result. */
export type ScenarioScore = {
  id: string;
  pass: boolean;
  /** Why it failed (notes starting "fail:") and what else the grader saw. */
  notes: string[];
  /** The graded reply, clipped. */
  answer: string;
  /** The reply's finish reason ("stop" is a normal end, "length" a cut at the token limit). */
  finish?: string;
  errorCode?: string;
  metrics: ReplyMetrics;
  /** For each expected value: stated or not, and where the model had been shown it. */
  provenance: Provenance[];
  /** The skills asked for in the last reply (only when there was one). */
  skills?: SkillScore[];
};

/** The skills' forms over all scenarios. */
export type FormTotals = {
  /** Scenarios with a skill run that sent a form (a form too long for the window is never sent). */
  asked: number;
  /** Skill runs by outcome: code made the call; no operation fit; given up (too long included). */
  ran: number;
  none: number;
  skipped: number;
  /** Skill runs that asked a second time, after a missed pick. */
  secondAsks: number;
  /** Skill runs whose form was too long for the window: never sent (asks 0). */
  tooLong: number;
};

export type Totals = {
  scenarios: number;
  passed: number;
  failed: number;
  /** Medians over the scenarios that have the metric. */
  medianTtftMs?: number;
  medianGenerationMs?: number;
  /** Only when some scenario asked for a skill. */
  forms?: FormTotals;
};

export type ScoreCard = {
  /** The model as the app names it. */
  model: string;
  /** A stable id of the model (the in-browser preset id or the server's model name): the folder name. */
  modelId: string;
  /** "webgpu", "openai" or "demo". */
  backend: string;
  /** The keyhole-harness dependency in package.json (the pinned commit). */
  harness: string;
  /** Thinking: "on", "off", or "unsupported" when the model has no thinking switch. */
  think: "on" | "off" | "unsupported";
  /** The Skills setting (Nerd Mode) the run used. */
  skills: "on" | "off";
  /** When the run started (ISO time). */
  date: string;
  /** The context window the model ran with: its replies' own (see `runWindow`), which may be below
   *  the app's setting. */
  contextTokens?: number;
  /** The context window the app was set to. A model may cap it: an in-browser preset's is its largest. */
  configuredContextTokens?: number;
  scenarios: ScenarioScore[];
  totals: Totals;
};

/** The window a run's model ran with: its replies' own (one model's window holds for the whole run),
 *  else the app's setting. */
export function runWindow(scores: readonly ScenarioScore[], configured: number | undefined): number | undefined {
  const used = scores
    .map((s) => s.metrics.contextTokens)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0);
  return used.length > 0 ? Math.max(...used) : configured;
}

function median(values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const value = sorted.length % 2 === 1 ? sorted[mid] : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
  return value === undefined ? undefined : Math.round(value);
}

/** The forms' totals, or undefined when no scenario asked for a skill. */
function formTotals(scores: readonly ScenarioScore[]): FormTotals | undefined {
  const runs = scores.flatMap((s) => s.skills ?? []);
  if (runs.length === 0) return undefined;
  const count = (test: (run: SkillScore) => boolean): number => runs.filter(test).length;
  return {
    asked: scores.filter((s) => (s.skills ?? []).some((run) => run.asks > 0)).length,
    ran: count((run) => run.outcome === "ran"),
    none: count((run) => run.outcome === "none"),
    skipped: count((run) => run.outcome === "skipped"),
    secondAsks: count((run) => run.asks > 1),
    tooLong: count((run) => run.asks === 0),
  };
}

/** The totals of a run's scenario scores. */
export function totalsOf(scores: readonly ScenarioScore[]): Totals {
  const passed = scores.filter((s) => s.pass).length;
  const of = (pick: (m: ReplyMetrics) => number | undefined): number[] =>
    scores.map((s) => pick(s.metrics)).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const forms = formTotals(scores);
  return {
    scenarios: scores.length,
    passed,
    failed: scores.length - passed,
    medianTtftMs: median(of((m) => m.ttftMs)),
    medianGenerationMs: median(of((m) => m.generationMs)),
    ...(forms ? { forms } : {}),
  };
}

/** A model id as a folder name: lower case letters, digits, ".", "_" and "-" ("Qwen3.5-2B-q4f16_1-MLC" → "qwen3.5-2b-q4f16_1-mlc"). */
export function modelSlug(modelId: string): string {
  const slug = modelId
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/-{2,}/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 80)
    .replace(/[.-]+$/, "");
  return slug || "unknown-model";
}

/** The file name of a card made at `date`: its ISO time with ":" and "." as "-" (safe on Windows). */
export function cardFileName(date: string): string {
  const time = new Date(date);
  const iso = Number.isNaN(time.getTime()) ? new Date(0).toISOString() : time.toISOString();
  return `${iso.replace(/[:.]/g, "-")}.json`;
}

/** Where the dev server saves a card, relative to the project root (forward slashes). */
export function cardPaths(card: Pick<ScoreCard, "modelId" | "date">): { dir: string; file: string; latest: string } {
  const dir = `acceptance/scores/${modelSlug(String(card.modelId ?? ""))}`;
  return { dir, file: `${dir}/${cardFileName(String(card.date ?? ""))}`, latest: `${dir}/latest.json` };
}
