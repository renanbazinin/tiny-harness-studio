import { useMemo, useState } from "react";
import { Download, Filter, Terminal } from "lucide-react";
import type { HarnessEvent } from "../harness/types";

type EventTraceProps = {
  events: HarnessEvent[];
};

type TraceFilter = "all" | "plan" | "tools" | "resilience" | "budget" | "citations";

function classifyFilter(ev: HarnessEvent): TraceFilter {
  switch (ev.type) {
    case "plan":
      return "plan";
    case "tool_call_start":
    case "tool_call_end":
      return "tools";
    case "masking_applied":
    case "nudge_retry":
    case "overflow_recovery":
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

function badgeForEvent(ev: HarnessEvent): { cls: string; label: string } {
  switch (ev.type) {
    case "plan":
      return { cls: "badge-emerald", label: "PLAN 5K" };
    case "turn_start":
      return { cls: "badge-muted", label: `TURN ${ev.turn}` };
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
    case "coverage_update":
      return { cls: "badge-cyan", label: "COVERAGE" };
    case "citations_verified":
      return { cls: "badge-emerald", label: "CITATIONS" };
    case "complete":
      return { cls: "badge-emerald", label: "COMPLETE" };
    case "error":
      return { cls: "badge-rose", label: "ERROR" };
    default:
      return { cls: "badge-muted", label: ev.type.toUpperCase() };
  }
}

function summarizeEvent(ev: HarnessEvent): string {
  switch (ev.type) {
    case "plan": {
      const inlineCount = ev.plan.inline.length;
      const cardCount = ev.plan.searchable.length;
      const reasons = ev.plan.decisions
        .map((d) => `${d.name}->${d.placement.toUpperCase()} (${d.estimatedTokens}t: ${d.reason})`)
        .join("; ");
      return ev.bypassHarness
        ? `Bypassed harness (Raw Truncation mode)`
        : `Threshold ${ev.plan.inlineThreshold.toLocaleString()} tok: ${inlineCount} inline, ${cardCount} card+tools. ${reasons}`;
    }
    case "turn_start":
      return `Started turn ${ev.turn}/${ev.maxTurns} (${ev.phase})`;
    case "token_budget":
      return `Sent ${ev.snapshot.totalSentTokens.toLocaleString()} / ${ev.snapshot.contextTokens.toLocaleString()} tok (${ev.snapshot.savingsPercent.toFixed(1)}% saved vs raw)`;
    case "tool_call_start":
      return `${ev.name}${ev.repaired ? " [REPAIRED]" : ""}: ${ev.describe}`;
    case "tool_call_end":
      return `${ev.step.name} finished in ${ev.step.durationMs}ms (${ev.step.resultTokens} tok)${ev.step.deduped ? " [DEDUP]" : ""}${ev.step.repaired ? " [REPAIRED]" : ""} — ${ev.step.summary}`;
    case "masking_applied":
      return `Masked ${ev.roundsMasked} older round(s) beyond keepFullRounds=${ev.keepFullRounds}, freed ${ev.tokensFreed.toLocaleString()} tok`;
    case "nudge_retry":
      return `Retried turn ${ev.turn} (attempt ${ev.attempt}, reason=${ev.reason})`;
    case "overflow_recovery":
      return `Recovered overflow on turn ${ev.turn} via ${ev.strategy}: ${ev.details}`;
    case "coverage_update":
      return `Updated coverage across ${Object.keys(ev.coverage).length} document(s)`;
    case "citations_verified":
      return `Verified ${ev.report.supported}/${ev.report.checked} citations (${ev.report.unsupported.length} unsupported, ${ev.report.unchecked} unchecked)`;
    case "complete":
      return `Completed in ${ev.result.turns} turn(s), ${ev.result.finalSentTokens.toLocaleString()} final tok (${ev.result.savingsPercent.toFixed(1)}% saved)`;
    case "error":
      return `${ev.kind ? `[${ev.kind}] ` : ""}${ev.message}`;
    default:
      return "";
  }
}

export function EventTrace({ events }: EventTraceProps) {
  const [filter, setFilter] = useState<TraceFilter>("all");
  const [showJson, setShowJson] = useState<boolean>(false);

  const visibleEvents = useMemo(() => {
    const nonDelta = events.filter((e) => e.type !== "text_delta");
    if (filter === "all") return nonDelta;
    return nonDelta.filter((e) => classifyFilter(e) === filter);
  }, [events, filter]);

  const handleExport = () => {
    const payload = JSON.stringify(events.filter((e) => e.type !== "text_delta"), null, 2);
    const blob = new Blob([payload], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `tinyharness-trace-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filters: Array<{ id: TraceFilter; label: string }> = [
    { id: "all", label: "All" },
    { id: "plan", label: "5K Split" },
    { id: "tools", label: "Tools" },
    { id: "resilience", label: "Resilience" },
    { id: "budget", label: "Budget" },
    { id: "citations", label: "Citations" },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <div className="section-header">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <Terminal size={13} /> Harness Event Trace
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button
            type="button"
            className={`btn btn-xs ${showJson ? "btn-primary" : ""}`}
            onClick={() => setShowJson((v) => !v)}
          >
            {showJson ? "Human View" : "JSON View"}
          </button>
          <button
            type="button"
            className="btn btn-xs"
            disabled={events.length === 0}
            onClick={handleExport}
          >
            <Download size={11} /> Export JSON
          </button>
        </div>
      </div>

      {/* Filter Pills */}
      <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
        <Filter size={12} style={{ color: "var(--text-muted)" }} />
        {filters.map((f) => (
          <button
            key={f.id}
            type="button"
            className={`btn btn-xs ${filter === f.id ? "btn-primary" : ""}`}
            onClick={() => setFilter(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {visibleEvents.length === 0 ? (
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
          No trace events matching this filter yet.
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {visibleEvents.map((ev, idx) => {
            const b = badgeForEvent(ev);
            const time = new Date(ev.timestamp).toLocaleTimeString([], {
              hour12: false,
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
            });
            return (
              <div key={`${ev.type}-${ev.timestamp}-${idx}`} className="trace-row">
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <span className={`badge ${b.cls}`}>{b.label}</span>
                  <span className="mono" style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                    {time}
                  </span>
                </div>
                {showJson ? (
                  <pre className="code-pre" style={{ maxHeight: 140 }}>
                    {JSON.stringify(ev, null, 2)}
                  </pre>
                ) : (
                  <div style={{ fontSize: 11.5, color: "var(--text-secondary)", wordBreak: "break-word" }}>
                    {summarizeEvent(ev)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
