import { Gauge, TrendingDown } from "lucide-react";
import type { AskResult, Budget, DocumentPlan, TurnBudgetSnapshot } from "../harness/types";

type TokenBudgetMeterProps = {
  snapshots: TurnBudgetSnapshot[];
  plan: DocumentPlan | null;
  budget: Budget;
  lastResult: AskResult | null;
  bypassHarness: boolean;
};

type SegmentDef = {
  key: string;
  label: string;
  tokens: number;
  color: string;
};

export function TokenBudgetMeter({
  snapshots,
  plan,
  budget,
  lastResult,
  bypassHarness,
}: TokenBudgetMeterProps) {
  const latest = snapshots.length > 0 ? snapshots[snapshots.length - 1] : undefined;

  const contextTokens = latest?.contextTokens ?? budget.contextTokens;
  const rawDocsTokens =
    latest?.rawDocumentsTokens ??
    lastResult?.rawDocumentsTokens ??
    plan?.totalDocumentTokens ??
    0;

  // Fallback pre-run breakdown derived from the live DocumentPlan
  const fallbackInline = bypassHarness
    ? Math.min(rawDocsTokens, Math.max(0, contextTokens - 700))
    : plan?.inlineTokens ?? 0;
  const fallbackCards = bypassHarness
    ? 0
    : plan
      ? plan.searchable.length * 240
      : 0;
  const systemTokens = latest?.systemTokens ?? (plan ? 420 : 0);
  const inlineDocsTokens = latest?.inlineDocsTokens ?? fallbackInline;
  const docCardsTokens = latest?.docCardsTokens ?? fallbackCards;
  const historyTokens = latest?.historyTokens ?? 0;
  const activeToolsTokens = latest?.activeToolsTokens ?? 0;
  const standInsTokens = latest?.standInsTokens ?? 0;

  const totalSent =
    latest?.totalSentTokens ??
    systemTokens + inlineDocsTokens + docCardsTokens + historyTokens + activeToolsTokens + standInsTokens;

  const freeTokens =
    latest?.freeTokens ?? Math.max(0, contextTokens - totalSent);

  const savingsPercent =
    latest?.savingsPercent ??
    lastResult?.savingsPercent ??
    (rawDocsTokens > 0
      ? Math.max(0, Math.round(((rawDocsTokens - totalSent) / rawDocsTokens) * 1000) / 10)
      : 0);

  const segments: SegmentDef[] = [
    { key: "system", label: "System", tokens: systemTokens, color: "#64748b" },
    { key: "inline", label: "Inline Docs", tokens: inlineDocsTokens, color: "#10b981" },
    { key: "cards", label: "Doc Cards", tokens: docCardsTokens, color: "#f59e0b" },
    { key: "history", label: "History", tokens: historyTokens, color: "#38bdf8" },
    { key: "tools", label: "Active Tools", tokens: activeToolsTokens, color: "#06b6d4" },
    { key: "standins", label: "Stand-ins", tokens: standInsTokens, color: "#a78bfa" },
    { key: "free", label: "Free Room", tokens: freeTokens, color: "#1e293b" },
  ];

  const denom = Math.max(contextTokens, totalSent, 1);

  // Sparkline geometry
  const sparkWidth = 360;
  const sparkHeight = 76;
  const padX = 12;
  const padY = 10;
  const plotW = sparkWidth - padX * 2;
  const plotH = sparkHeight - padY * 2;

  const points = snapshots.map((s, idx) => {
    const x =
      snapshots.length === 1
        ? padX + plotW / 2
        : padX + (idx / (snapshots.length - 1)) * plotW;
    const ratio = Math.min(1, s.totalSentTokens / Math.max(s.contextTokens, 1));
    const y = padY + plotH - ratio * plotH;
    return { x, y, snap: s };
  });

  const polyline = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* Compression KPI */}
      <div
        className="kpi-card"
        style={
          bypassHarness
            ? {
                background: "linear-gradient(135deg, rgba(244, 63, 94, 0.14), rgba(245, 158, 11, 0.08))",
                borderColor: "rgba(244, 63, 94, 0.35)",
              }
            : undefined
        }
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              letterSpacing: "0.06em",
              textTransform: "uppercase",
              color: bypassHarness ? "#fda4af" : "#6ee7b7",
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <TrendingDown size={13} />
            {bypassHarness ? "Raw Truncation Baseline" : "Token Compression KPI"}
          </span>
          <span className="badge badge-muted mono">
            {latest ? `Turn ${latest.turn}` : "Plan Estimate"}
          </span>
        </div>

        <div className="kpi-value mono">
          Raw {rawDocsTokens.toLocaleString()} tok {"->"} Sent {totalSent.toLocaleString()} tok ·{" "}
          <span style={{ color: bypassHarness ? "#fb7185" : "#34d399" }}>
            {savingsPercent.toFixed(1)}% saved
          </span>
        </div>

        <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
          {plan ? (
            <>
              Threshold{" "}
              <span className="mono" style={{ color: "var(--text-primary)" }}>
                {plan.inlineThreshold.toLocaleString()} tok
              </span>
              : {plan.inline.length} inline, {plan.searchable.length} card+tools
              {latest?.reportedInputTokens !== undefined && (
                <>
                  {" · "}Model reported{" "}
                  <span className="mono">{latest.reportedInputTokens.toLocaleString()}</span> in tok
                </>
              )}
            </>
          ) : (
            "Load files to compute inline vs card token budget."
          )}
        </div>
      </div>

      {/* Stacked Context Window Bar */}
      <div
        style={{
          background: "var(--bg-elevated)",
          border: "1px solid var(--border-subtle)",
          borderRadius: "var(--radius-md)",
          padding: 11,
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <div className="section-header">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <Gauge size={13} /> Context Window Breakdown
          </span>
          <span className="mono" style={{ color: "var(--text-primary)" }}>
            {totalSent.toLocaleString()} / {contextTokens.toLocaleString()} tok (
            {Math.min(100, Math.round((totalSent / Math.max(contextTokens, 1)) * 100))}%)
          </span>
        </div>

        <div className="stacked-bar" title={`Total sent ${totalSent} of ${contextTokens} context tokens`}>
          {segments.map((seg) => {
            if (seg.tokens <= 0) return null;
            const pct = (seg.tokens / denom) * 100;
            return (
              <div
                key={seg.key}
                className="stacked-seg"
                style={{ width: `${pct}%`, background: seg.color }}
                title={`${seg.label}: ${seg.tokens.toLocaleString()} tok (${pct.toFixed(1)}%)`}
              />
            );
          })}
        </div>

        <div className="legend-grid">
          {segments.map((seg) => (
            <div key={seg.key} className="legend-item">
              <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
                <span className="swatch" style={{ background: seg.color }} />
                <span style={{ color: "var(--text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {seg.label}
                </span>
              </div>
              <span className="mono" style={{ fontWeight: 600, fontSize: 11 }}>
                {seg.tokens.toLocaleString()}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Per-turn Sparkline */}
      <div
        style={{
          background: "var(--bg-elevated)",
          border: "1px solid var(--border-subtle)",
          borderRadius: "var(--radius-md)",
          padding: 11,
          display: "flex",
          flexDirection: "column",
          gap: 8,
        }}
      >
        <div className="section-header">
          <span>Per-Turn Prompt Usage</span>
          <span className="mono" style={{ color: "var(--text-muted)" }}>
            {snapshots.length} turn{snapshots.length === 1 ? "" : "s"}
          </span>
        </div>

        {snapshots.length === 0 ? (
          <div style={{ fontSize: 11.5, color: "var(--text-muted)", padding: "12px 0", textAlign: "center" }}>
            Run a query to record per-turn context usage & masking curves.
          </div>
        ) : (
          <>
            <svg
              viewBox={`0 0 ${sparkWidth} ${sparkHeight}`}
              style={{
                width: "100%",
                height: 76,
                background: "var(--bg-input)",
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              {/* 80% warning line */}
              <line
                x1={padX}
                y1={padY + plotH * 0.2}
                x2={sparkWidth - padX}
                y2={padY + plotH * 0.2}
                stroke="rgba(245, 158, 11, 0.28)"
                strokeDasharray="3 3"
              />
              {points.length > 1 && (
                <polyline
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={polyline}
                />
              )}
              {points.map((p) => (
                <g key={p.snap.turn}>
                  <circle cx={p.x} cy={p.y} r={3.5} fill="#10b981" stroke="#080c12" strokeWidth="1.5">
                    <title>
                      Turn {p.snap.turn}: {p.snap.totalSentTokens.toLocaleString()} /{" "}
                      {p.snap.contextTokens.toLocaleString()} tok
                    </title>
                  </circle>
                </g>
              ))}
            </svg>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {snapshots.map((s) => (
                <span key={s.turn} className="badge badge-muted mono">
                  T{s.turn}: {s.totalSentTokens.toLocaleString()} tok
                  {s.standInsTokens > 0 ? ` (${s.standInsTokens} mask)` : ""}
                </span>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
