import { useState, type JSX, type ReactNode } from "react";
import {
  Activity,
  AlertTriangle,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Cpu,
  FileText,
  Layers,
  ListTree,
  Search,
  ShieldCheck,
  Sparkles,
  Wrench,
} from "lucide-react";
import type { HarnessEvent, ToolStepRecord } from "keyhole-harness";
import { useI18n } from "../i18n/I18nProvider";
import { safeJsonStringify } from "./eventTraceLogic";
import { Spinner } from "./ui";

export type PipelineStage = "plan" | "model" | "tools" | "masking" | "answer" | "citations";

export type ActiveToolCall = {
  callId: string;
  turn: number;
  name: string;
  args: Record<string, unknown>;
  describe: string;
  repaired?: boolean;
  startedAt: number;
};

type StageState = "idle" | "active" | "done" | "skipped";

type ExecutionTimelineProps = {
  events: HarnessEvent[];
  steps: ToolStepRecord[];
  activeCalls: ActiveToolCall[];
  isRunning: boolean;
  bypassHarness: boolean;
};

const STAGES: ReadonlyArray<{ key: PipelineStage; icon: ReactNode }> = [
  { key: "plan", icon: <Layers size={14} aria-hidden /> },
  { key: "model", icon: <Cpu size={14} aria-hidden /> },
  { key: "tools", icon: <Wrench size={14} aria-hidden /> },
  { key: "masking", icon: <Activity size={14} aria-hidden /> },
  { key: "answer", icon: <Sparkles size={14} aria-hidden /> },
  { key: "citations", icon: <ShieldCheck size={14} aria-hidden /> },
];

/** Longest arguments / result JSON shown inline (the trace export has everything). */
const MAX_JSON_CHARS = 20_000;

function clipped(text: string): string {
  return text.length > MAX_JSON_CHARS ? `${text.slice(0, MAX_JSON_CHARS)}\n…` : text;
}

function toolIcon(name: string): JSX.Element {
  switch (name) {
    case "search_document":
      return <Search size={14} aria-hidden />;
    case "read_document":
      return <FileText size={14} aria-hidden />;
    case "get_document_overview":
      return <ListTree size={14} aria-hidden />;
    case "aggregate_table":
      return <Calculator size={14} aria-hidden />;
    case "analyze_whole_document":
      return <Layers size={14} aria-hidden />;
    case "run_js_sandbox":
      return <Code2 size={14} aria-hidden />;
    default:
      return <Wrench size={14} aria-hidden />;
  }
}

function isEvent(value: unknown): value is HarnessEvent {
  return typeof value === "object" && value !== null && typeof (value as { type?: unknown }).type === "string";
}

function derivePipelineState(
  events: readonly HarnessEvent[],
  steps: readonly ToolStepRecord[],
  activeCalls: readonly ActiveToolCall[],
  isRunning: boolean,
  bypassHarness: boolean,
): Record<PipelineStage, StageState> {
  const state: Record<PipelineStage, StageState> = {
    plan: "idle",
    model: "idle",
    tools: "idle",
    masking: "idle",
    answer: "idle",
    citations: "idle",
  };
  if (events.length === 0 && !isRunning) return state;

  let hasPlan = false;
  let hasTurn = false;
  let hasTools = steps.length > 0 || activeCalls.length > 0;
  let hasMasking = false;
  let hasText = false;
  let hasCitations = false;
  let hasComplete = false;
  let lastPhase: "tools" | "final" | undefined;

  for (const ev of events) {
    if (!isEvent(ev)) continue;
    if (ev.type === "plan") hasPlan = true;
    if (ev.type === "turn_start") {
      hasTurn = true;
      lastPhase = ev.phase;
    }
    if (ev.type === "tool_call_start" || ev.type === "tool_call_end") hasTools = true;
    if (ev.type === "masking_applied") hasMasking = true;
    if (ev.type === "text_delta") hasText = true;
    if (ev.type === "citations_verified") hasCitations = true;
    if (ev.type === "complete") hasComplete = true;
  }

  state.plan = hasPlan ? "done" : isRunning ? "active" : "idle";

  if (activeCalls.length > 0) {
    state.model = "done";
    state.tools = "active";
  } else if (hasComplete) {
    state.model = "done";
    state.tools = bypassHarness ? "skipped" : hasTools ? "done" : "skipped";
    state.masking = bypassHarness ? "skipped" : hasMasking ? "done" : "skipped";
    state.answer = "done";
    state.citations = bypassHarness ? "skipped" : "done";
  } else if (isRunning) {
    if (hasTools) state.tools = "done";
    if (hasMasking) state.masking = "done";
    if (hasText || lastPhase === "final") {
      state.model = "done";
      state.answer = "active";
    } else if (hasTurn || hasPlan) {
      // After the plan, before turn 1, the model may be filling in a skill's form.
      state.model = "active";
    }
    if (hasCitations) state.citations = "done";
  } else {
    state.model = hasTurn ? "done" : "idle";
    state.tools = hasTools ? "done" : "idle";
    state.masking = hasMasking ? "done" : "idle";
    state.answer = hasText ? "done" : "idle";
    state.citations = hasCitations ? "done" : "idle";
  }
  return state;
}

/** Pipeline strip, recovery counters, in-flight calls and the tool-call waterfall of the latest reply. */
export function ExecutionTimeline({ events, steps, activeCalls, isRunning, bypassHarness }: ExecutionTimelineProps): JSX.Element {
  const { t, fmt } = useI18n();
  // Open rows by position: step ids repeat when a call is deduped or repaired.
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => new Set());
  const safeEvents = Array.isArray(events) ? events : [];
  const stageState = derivePipelineState(safeEvents, steps, activeCalls, isRunning, bypassHarness);

  let nudges = 0;
  let overflows = 0;
  let maskPasses = 0;
  let maskedTokens = 0;
  // The harness's stops: thinking it stopped (out of room, or in a loop), and answers it cut where
  // they started repeating themselves.
  let thinkingStops = 0;
  let answerCuts = 0;
  for (const e of safeEvents) {
    if (!isEvent(e)) continue;
    if (e.type === "nudge_retry") nudges += 1;
    else if (e.type === "overflow_recovery") overflows += 1;
    else if (e.type === "thinking_stopped") thinkingStops += 1;
    else if (e.type === "answer_stopped") answerCuts += 1;
    else if (e.type === "masking_applied") {
      maskPasses += 1;
      maskedTokens += Number.isFinite(e.tokensFreed) ? e.tokensFreed : 0;
    }
  }

  const toggle = (index: number): void => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const runState = isRunning ? "running" : safeEvents.length > 0 ? "done" : "idle";
  // Screen readers hear only the tool that started, from a status that is always mounted (so the
  // first call of a turn is announced too); the in-flight cards with their JSON stay silent.
  const latestCall = activeCalls[activeCalls.length - 1];

  return (
    <div className="nerd-flow">
      <p className="sr-only" role="status">
        {latestCall ? t("nerd.flow.runningTool", { tool: latestCall.name }) : ""}
      </p>
      <section className="nerd-card">
        <div className="nerd-section-head">
          <h3 className="nerd-heading">{t("nerd.flow.pipeline")}</h3>
          <span className={`badge ${runState === "running" ? "badge-cyan" : runState === "done" ? "badge-emerald" : "badge-muted"}`}>
            {t(`nerd.flow.run.${runState}`)}
          </span>
        </div>
        <ol className="nerd-pipeline">
          {STAGES.map((stage) => {
            const st = stageState[stage.key];
            return (
              <li key={stage.key} className={`nerd-stage nerd-stage--${st}`}>
                {stage.icon}
                <span>{t(`nerd.flow.stage.${stage.key}`)}</span>
                <span className="sr-only">{t(`nerd.flow.state.${st}`)}</span>
              </li>
            );
          })}
        </ol>
        {maskPasses > 0 || nudges > 0 || overflows > 0 || thinkingStops > 0 || answerCuts > 0 ? (
          <div className="nerd-badges">
            {maskPasses > 0 ? (
              <>
                <span className="badge badge-violet">{t("nerd.flow.maskPasses", { count: maskPasses })}</span>
                <span className="badge badge-violet">{t("nerd.flow.tokensFreed", { count: maskedTokens })}</span>
              </>
            ) : null}
            {nudges > 0 ? <span className="badge badge-amber">{t("nerd.flow.nudges", { count: nudges })}</span> : null}
            {thinkingStops > 0 ? (
              <span className="badge badge-amber">{t("nerd.flow.thinkingStops", { count: thinkingStops })}</span>
            ) : null}
            {answerCuts > 0 ? <span className="badge badge-amber">{t("nerd.flow.answerCuts", { count: answerCuts })}</span> : null}
            {overflows > 0 ? <span className="badge badge-rose">{t("nerd.flow.overflows", { count: overflows })}</span> : null}
          </div>
        ) : null}
      </section>

      {activeCalls.length > 0 ? (
        <section className="nerd-card">
          <div className="nerd-section-head">
            <h3 className="nerd-heading">{t("nerd.flow.inFlight")}</h3>
            <span className="badge badge-cyan">{fmt.number(activeCalls.length)}</span>
          </div>
          <ul className="nerd-steps">
            {activeCalls.map((call, index) => (
              <li key={`${call.callId}-${index}`} className="nerd-step nerd-step--active">
                <div className="nerd-step__row">
                  <span className="nerd-step__icon nerd-step__icon--active">{toolIcon(call.name)}</span>
                  <code className="nerd-step__name">{call.name}</code>
                  <span className="badge badge-muted">{t("nerd.flow.turn", { turn: call.turn })}</span>
                  {call.repaired ? <span className="badge badge-amber">{t("nerd.flag.repaired")}</span> : null}
                  <span className="nerd-spacer" />
                  <Spinner size={14} label="" />
                  <span className="nerd-muted">{t("nerd.flow.executing")}</span>
                </div>
                {call.describe ? (
                  <p className="nerd-step__describe" dir="auto">
                    {call.describe}
                  </p>
                ) : null}
                <pre className="nerd-code" dir="ltr">
                  {clipped(safeJsonStringify(call.args, 2))}
                </pre>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="nerd-card">
        <div className="nerd-section-head">
          <h3 className="nerd-heading">{t("nerd.flow.waterfall")}</h3>
          <span className="nerd-muted">{t("common.toolCalls", { count: steps.length })}</span>
        </div>

        {steps.length === 0 && activeCalls.length === 0 ? (
          <p className="nerd-empty">{bypassHarness ? t("nerd.flow.emptyRaw") : t("nerd.flow.empty")}</p>
        ) : (
          <ol className="nerd-steps">
            {steps.map((step, index) => {
              const isOpen = expanded.has(index);
              const failed = Boolean(step.error);
              return (
                <li key={index} className={`nerd-step${failed ? " nerd-step--error" : ""}`}>
                  <button type="button" className="nerd-step__head" aria-expanded={isOpen} onClick={() => toggle(index)}>
                    {isOpen ? (
                      <ChevronDown size={14} aria-hidden />
                    ) : (
                      <ChevronRight size={14} aria-hidden className="flip-rtl" />
                    )}
                    <span className={`nerd-step__icon${failed ? " nerd-step__icon--error" : ""}`}>{toolIcon(step.name)}</span>
                    <span className="nerd-step__index mono">{fmt.number(index + 1)}</span>
                    <code className="nerd-step__name">{step.name}</code>
                    <span className="badge badge-muted">{t("nerd.flow.turn", { turn: step.turn })}</span>
                    {step.deduped ? (
                      <span className="badge badge-amber" title={t("nerd.flag.dedupedHint")}>
                        {t("nerd.flag.deduped")}
                      </span>
                    ) : null}
                    {step.masked ? (
                      <span className="badge badge-violet" title={t("nerd.flag.maskedHint")}>
                        {t("nerd.flag.masked")}
                      </span>
                    ) : null}
                    {step.repaired ? (
                      <span className="badge badge-amber" title={t("nerd.flag.repairedHint")}>
                        {t("nerd.flag.repaired")}
                      </span>
                    ) : null}
                    {failed ? (
                      <span className="badge badge-rose">
                        <AlertTriangle size={12} aria-hidden /> {t("nerd.flow.error")}
                      </span>
                    ) : null}
                    <span className="nerd-spacer" />
                    <span className="nerd-step__metric">{t("common.tokens", { count: step.resultTokens })}</span>
                    <span className="nerd-step__metric">{fmt.duration(step.durationMs)}</span>
                  </button>
                  <div className="nerd-step__line">
                    <span className="nerd-step__describe" dir="auto">
                      {step.describe || step.summary}
                    </span>
                    {!failed && step.summary ? (
                      <span className="nerd-step__summary" dir="auto">
                        <CheckCircle2 size={12} aria-hidden /> {step.summary}
                      </span>
                    ) : null}
                  </div>
                  {isOpen ? (
                    <div className="nerd-step__detail">
                      <div>
                        <div className="nerd-label">{t("nerd.flow.args")}</div>
                        <pre className="nerd-code" dir="ltr">
                          {clipped(safeJsonStringify(step.args, 2))}
                        </pre>
                      </div>
                      <div>
                        <div className="nerd-label">{failed ? t("nerd.flow.error") : t("nerd.flow.result")}</div>
                        <pre className="nerd-code" dir="ltr">
                          {failed ? step.error : clipped(safeJsonStringify(step.result ?? { summary: step.summary }, 2))}
                        </pre>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}
