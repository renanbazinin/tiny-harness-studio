import { useState, type ReactNode } from "react";
import {
  Activity,
  AlertTriangle,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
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
import type { HarnessEvent, ToolStepRecord } from "../harness/types";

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

type ExecutionTimelineProps = {
  events: HarnessEvent[];
  steps: ToolStepRecord[];
  activeCalls: ActiveToolCall[];
  isRunning: boolean;
  bypassHarness: boolean;
};

function toolIcon(name: string) {
  switch (name) {
    case "search_document":
      return <Search size={13} />;
    case "read_document":
      return <FileText size={13} />;
    case "get_document_overview":
      return <ListTree size={13} />;
    case "aggregate_table":
      return <Calculator size={13} />;
    case "analyze_whole_document":
      return <Layers size={13} />;
    case "run_js_sandbox":
      return <Code2 size={13} />;
    default:
      return <Wrench size={13} />;
  }
}

function derivePipelineState(
  events: HarnessEvent[],
  steps: ToolStepRecord[],
  activeCalls: ActiveToolCall[],
  isRunning: boolean,
  bypassHarness: boolean,
): Record<PipelineStage, "idle" | "active" | "done" | "skipped"> {
  const state: Record<PipelineStage, "idle" | "active" | "done" | "skipped"> = {
    plan: "idle",
    model: "idle",
    tools: "idle",
    masking: "idle",
    answer: "idle",
    citations: "idle",
  };

  if (events.length === 0 && !isRunning) {
    return state;
  }

  let hasPlan = false;
  let hasTurn = false;
  let hasTools = steps.length > 0 || activeCalls.length > 0;
  let hasMasking = false;
  let hasText = false;
  let hasCitations = false;
  let hasComplete = false;
  let lastPhase: "tools" | "final" | undefined;

  for (const ev of events) {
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
    state.citations = bypassHarness ? "skipped" : hasCitations ? "done" : "done";
  } else if (isRunning) {
    if (hasTools) state.tools = "done";
    if (hasMasking) state.masking = "done";
    if (hasText || lastPhase === "final") {
      state.model = "done";
      state.answer = "active";
    } else if (hasTurn) {
      state.model = "active";
    }
    if (hasCitations) state.citations = "done";
  } else if (events.length > 0) {
    state.model = hasTurn ? "done" : "idle";
    state.tools = hasTools ? "done" : "idle";
    state.masking = hasMasking ? "done" : "idle";
    state.answer = hasText ? "done" : "idle";
    state.citations = hasCitations ? "done" : "idle";
  }

  return state;
}

export function ExecutionTimeline({
  events,
  steps,
  activeCalls,
  isRunning,
  bypassHarness,
}: ExecutionTimelineProps) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const stageState = derivePipelineState(events, steps, activeCalls, isRunning, bypassHarness);

  const stages: Array<{ key: PipelineStage; label: string; icon: ReactNode }> = [
    { key: "plan", label: "Plan 5K Split", icon: <Layers size={12} /> },
    { key: "model", label: "Model Turn", icon: <Cpu size={12} /> },
    { key: "tools", label: "Tool Calls", icon: <Wrench size={12} /> },
    { key: "masking", label: "Masking", icon: <Activity size={12} /> },
    { key: "answer", label: "Answer", icon: <Sparkles size={12} /> },
    { key: "citations", label: "Citation Check", icon: <ShieldCheck size={12} /> },
  ];

  const nudgeCount = events.filter((e) => e.type === "nudge_retry").length;
  const overflowCount = events.filter((e) => e.type === "overflow_recovery").length;
  const maskEvents = events.filter((e) => e.type === "masking_applied");
  const totalMaskedTokens = maskEvents.reduce(
    (sum, e) => (e.type === "masking_applied" ? sum + e.tokensFreed : sum),
    0,
  );

  const toggle = (id: string) => {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* Pipeline Strip */}
      <div>
        <div className="section-header" style={{ marginBottom: 7 }}>
          <span>Execution Pipeline</span>
          {isRunning ? (
            <span className="badge badge-cyan">Running</span>
          ) : events.length > 0 ? (
            <span className="badge badge-emerald">Ready</span>
          ) : (
            <span className="badge badge-muted">Idle</span>
          )}
        </div>
        <div className="pipeline-strip">
          {stages.map((s) => {
            const st = stageState[s.key];
            return (
              <div key={s.key} className={`pipeline-node ${st}`}>
                {s.icon}
                <span>{s.label}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Harness Resilience Summary */}
      {(nudgeCount > 0 || overflowCount > 0 || maskEvents.length > 0) && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {maskEvents.length > 0 && (
            <span className="badge badge-violet">
              Masking: {maskEvents.length} pass ({totalMaskedTokens.toLocaleString()} tok freed)
            </span>
          )}
          {nudgeCount > 0 && (
            <span className="badge badge-amber">Small-Model Nudge: {nudgeCount}x</span>
          )}
          {overflowCount > 0 && (
            <span className="badge badge-rose">Overflow Recovery: {overflowCount}x</span>
          )}
        </div>
      )}

      {/* Active in-flight calls */}
      {activeCalls.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div className="section-header">
            <span>In-Flight Tool Calls</span>
            <span className="badge badge-cyan">{activeCalls.length} active</span>
          </div>
          {activeCalls.map((call) => (
            <div key={call.callId} className="waterfall-card" style={{ borderColor: "rgba(56,189,248,0.45)" }}>
              <div className="waterfall-head">
                <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                  <span style={{ color: "var(--accent)" }}>{toolIcon(call.name)}</span>
                  <span className="mono" style={{ fontWeight: 600, fontSize: 12 }}>
                    {call.name}
                  </span>
                  <span className="badge badge-cyan">Turn {call.turn}</span>
                  {call.repaired && <span className="badge badge-amber">REPAIRED</span>}
                </div>
                <span className="badge badge-muted">executing...</span>
              </div>
              <div className="waterfall-body">
                <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>{call.describe}</div>
                <pre className="code-pre">{JSON.stringify(call.args, null, 2)}</pre>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Completed tool call waterfall */}
      <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
        <div className="section-header">
          <span>Tool Execution Waterfall</span>
          <span className="mono" style={{ color: "var(--text-muted)" }}>
            {steps.length} call{steps.length === 1 ? "" : "s"}
          </span>
        </div>

        {steps.length === 0 && activeCalls.length === 0 ? (
          <div
            style={{
              padding: 18,
              borderRadius: "var(--radius-md)",
              border: "1px dashed var(--border-default)",
              textAlign: "center",
              color: "var(--text-muted)",
              fontSize: 12,
            }}
          >
            {bypassHarness
              ? "Raw Truncation mode disables harness tools — toggle Harness ON to see tool calls."
              : "Ask a question to watch the harness split >5K docs into cards, call tools in parallel, and verify citations."}
          </div>
        ) : (
          steps.map((step, index) => {
            const isOpen = !!expanded[step.id];
            return (
              <div key={step.id} className="waterfall-card">
                <div className="waterfall-head" onClick={() => toggle(step.id)}>
                  <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
                    {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    <span style={{ color: step.error ? "var(--rose)" : "var(--cyan)" }}>
                      {toolIcon(step.name)}
                    </span>
                    <span className="mono" style={{ fontWeight: 600, fontSize: 12 }}>
                      #{index + 1} {step.name}
                    </span>
                    <span className="badge badge-muted">T{step.turn}</span>
                    {step.deduped && <span className="badge badge-amber">DEDUP</span>}
                    {step.masked && <span className="badge badge-violet">MASKED</span>}
                    {step.repaired && <span className="badge badge-amber">REPAIRED</span>}
                    {step.error && (
                      <span className="badge badge-rose">
                        <AlertTriangle size={10} /> ERROR
                      </span>
                    )}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                    <span className="mono" style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                      {step.resultTokens.toLocaleString()} tok · {step.resultChars.toLocaleString()} ch
                    </span>
                    <span className="badge badge-muted mono">
                      <Clock size={10} /> {step.durationMs}ms
                    </span>
                  </div>
                </div>

                <div
                  style={{
                    padding: "0 11px 8px 30px",
                    fontSize: 11.5,
                    color: "var(--text-secondary)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {step.describe || step.summary}
                  </span>
                  {!step.error && (
                    <span style={{ color: "var(--emerald)", display: "inline-flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                      <CheckCircle2 size={11} />
                      <span style={{ fontSize: 10.5 }}>{step.summary}</span>
                    </span>
                  )}
                </div>

                {isOpen && (
                  <div className="waterfall-body">
                    <div>
                      <div style={{ fontSize: 10.5, fontWeight: 700, color: "var(--text-muted)", marginBottom: 4 }}>
                        ARGUMENTS
                      </div>
                      <pre className="code-pre">{JSON.stringify(step.args, null, 2)}</pre>
                    </div>
                    <div>
                      <div style={{ fontSize: 10.5, fontWeight: 700, color: "var(--text-muted)", marginBottom: 4 }}>
                        {step.error ? "ERROR" : "RESULT"}
                      </div>
                      <pre className="code-pre">
                        {step.error
                          ? step.error
                          : JSON.stringify(step.result ?? { summary: step.summary }, null, 2)}
                      </pre>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
