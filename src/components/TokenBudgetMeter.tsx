import type { JSX } from "react";
import { Gauge, TrendingDown } from "lucide-react";
import type { AskResult, Budget, DocumentPlan, TurnBudgetSnapshot } from "keyhole-harness";
import { useI18n } from "../i18n/I18nProvider";

type TokenBudgetMeterProps = {
  snapshots: TurnBudgetSnapshot[];
  plan: DocumentPlan | null;
  budget: Budget;
  lastResult: AskResult | null;
  bypassHarness: boolean;
};

type SegmentKey = "system" | "toolList" | "inline" | "cards" | "history" | "tools" | "standins" | "free";

type SegmentDef = { key: SegmentKey; tokens: number; color: string };

function finite(n: unknown, fallback = 0): number {
  return typeof n === "number" && Number.isFinite(n) ? n : fallback;
}

/** Context window use of the latest turn (or the plan estimate before sending), and per-turn usage. */
export function TokenBudgetMeter({ snapshots, plan, budget, lastResult, bypassHarness }: TokenBudgetMeterProps): JSX.Element {
  const { t, fmt, dir } = useI18n();
  const turns = Array.isArray(snapshots) ? snapshots : [];
  const latest = turns.length > 0 ? turns[turns.length - 1] : undefined;

  const contextTokens = finite(latest?.contextTokens, finite(budget.contextTokens));
  const rawDocsTokens = finite(latest?.rawDocumentsTokens, finite(lastResult?.rawDocumentsTokens, finite(plan?.totalDocumentTokens)));

  // Before the first turn: an estimate from the live plan.
  const fallbackInline = bypassHarness ? Math.min(rawDocsTokens, Math.max(0, contextTokens - 700)) : finite(plan?.inlineTokens);
  const fallbackCards = bypassHarness ? 0 : plan ? plan.searchable.length * 240 : 0;
  const systemTokens = finite(latest?.systemTokens, plan ? 420 : 0);
  const inlineDocsTokens = finite(latest?.inlineDocsTokens, fallbackInline);
  const docCardsTokens = finite(latest?.docCardsTokens, fallbackCards);
  const historyTokens = finite(latest?.historyTokens);
  const activeToolsTokens = finite(latest?.activeToolsTokens);
  const standInsTokens = finite(latest?.standInsTokens);
  // The tool list the request sends, as the adapter writes it: part of what the harness counts as sent.
  const toolListTokens = finite(latest?.toolListTokens);

  const totalSent = finite(
    latest?.totalSentTokens,
    systemTokens + toolListTokens + inlineDocsTokens + docCardsTokens + historyTokens + activeToolsTokens + standInsTokens,
  );
  const freeTokens = finite(latest?.freeTokens, Math.max(0, contextTokens - totalSent));
  // What the latest request let the model write, and the thinking share of it: 0, the request asked
  // for no thinking; none, no share applies (the adapter cannot switch thinking off, so the loop does
  // not hold thinking to one, and the model may still think).
  const outputTokens = typeof latest?.outputTokens === "number" && Number.isFinite(latest.outputTokens) ? latest.outputTokens : undefined;
  const thinkingBudgetTokens =
    typeof latest?.thinkingBudgetTokens === "number" && Number.isFinite(latest.thinkingBudgetTokens)
      ? latest.thinkingBudgetTokens
      : undefined;
  const savingsPercent = finite(
    latest?.savingsPercent,
    finite(
      lastResult?.savingsPercent,
      rawDocsTokens > 0 ? Math.max(0, Math.round(((rawDocsTokens - totalSent) / rawDocsTokens) * 1000) / 10) : 0,
    ),
  );

  const segments: SegmentDef[] = [
    { key: "system", tokens: systemTokens, color: "var(--ink-3)" },
    { key: "toolList", tokens: toolListTokens, color: "var(--ink-2)" },
    { key: "inline", tokens: inlineDocsTokens, color: "var(--emerald)" },
    { key: "cards", tokens: docCardsTokens, color: "var(--amber)" },
    { key: "history", tokens: historyTokens, color: "var(--accent)" },
    { key: "tools", tokens: activeToolsTokens, color: "var(--cyan)" },
    { key: "standins", tokens: standInsTokens, color: "var(--violet)" },
    { key: "free", tokens: freeTokens, color: "var(--surface-3)" },
  ];
  const denom = Math.max(contextTokens, totalSent, 1);
  const usedFraction = Math.min(1, totalSent / Math.max(contextTokens, 1));

  // Sparkline: time runs in the reading direction (mirrored in RTL).
  const sparkWidth = 360;
  const sparkHeight = 76;
  const padX = 12;
  const padY = 10;
  const plotW = sparkWidth - padX * 2;
  const plotH = sparkHeight - padY * 2;
  const points = turns.map((s, idx) => {
    const along = turns.length === 1 ? plotW / 2 : (idx / (turns.length - 1)) * plotW;
    const x = dir === "rtl" ? sparkWidth - padX - along : padX + along;
    const ratio = Math.min(1, finite(s.totalSentTokens) / Math.max(finite(s.contextTokens), 1));
    return { x, y: padY + plotH - ratio * plotH, snap: s };
  });
  const polyline = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");

  return (
    <div className="nerd-budget">
      <section className={`nerd-card nerd-kpi${bypassHarness ? " nerd-kpi--raw" : ""}`}>
        <div className="nerd-section-head">
          <h3 className="nerd-heading">
            <TrendingDown size={14} aria-hidden /> {bypassHarness ? t("nerd.budget.rawTitle") : t("nerd.budget.title")}
          </h3>
          <span className="badge badge-muted">
            {latest ? t("nerd.flow.turn", { turn: latest.turn }) : t("nerd.budget.estimate")}
          </span>
        </div>
        <dl className="nerd-kpi__figures">
          <div>
            <dt>{t("nerd.budget.inFiles")}</dt>
            <dd className="mono">{fmt.number(rawDocsTokens)}</dd>
          </div>
          <div>
            <dt>{t("nerd.budget.sent")}</dt>
            <dd className="mono">{fmt.number(totalSent)}</dd>
          </div>
          <div>
            <dt>{t("nerd.budget.saved")}</dt>
            <dd className="mono nerd-kpi__saved">{fmt.percent(savingsPercent / 100, 1)}</dd>
          </div>
        </dl>
        {plan ? (
          <ul className="nerd-kpi__notes">
            <li>{t("nerd.budget.threshold", { count: plan.inlineThreshold })}</li>
            <li>{t("nerd.budget.inlineFiles", { count: plan.inline.length })}</li>
            <li>{t("nerd.budget.cardFiles", { count: plan.searchable.length })}</li>
            {latest?.reportedInputTokens !== undefined ? (
              <li>{t("nerd.budget.reported", { count: latest.reportedInputTokens })}</li>
            ) : null}
          </ul>
        ) : (
          <p className="nerd-muted">{t("nerd.budget.noPlan")}</p>
        )}
      </section>

      <section className="nerd-card">
        <div className="nerd-section-head">
          <h3 className="nerd-heading">
            <Gauge size={14} aria-hidden /> {t("nerd.budget.window")}
          </h3>
          <span className="nerd-muted mono">
            {t("nerd.budget.usage", {
              used: fmt.number(totalSent),
              total: fmt.number(contextTokens),
              percent: fmt.percent(usedFraction),
            })}
          </span>
        </div>
        <div
          className="nerd-stacked"
          role="img"
          aria-label={t("nerd.budget.usage", {
            used: fmt.number(totalSent),
            total: fmt.number(contextTokens),
            percent: fmt.percent(usedFraction),
          })}
        >
          {segments.map((seg) =>
            seg.tokens > 0 ? (
              <div
                key={seg.key}
                className="nerd-stacked__seg"
                style={{ inlineSize: `${(seg.tokens / denom) * 100}%`, background: seg.color }}
                title={`${t(`nerd.budget.seg.${seg.key}`)} · ${fmt.number(seg.tokens)} · ${fmt.percent(seg.tokens / denom, 1)}`}
              />
            ) : null,
          )}
        </div>
        <ul className="nerd-legend">
          {segments.map((seg) => (
            <li key={seg.key} className="nerd-legend__item">
              <span className="nerd-swatch" style={{ background: seg.color }} aria-hidden />
              <span className="nerd-legend__label">{t(`nerd.budget.seg.${seg.key}`)}</span>
              <span className="nerd-legend__value mono">{fmt.number(seg.tokens)}</span>
            </li>
          ))}
        </ul>
        {outputTokens !== undefined ? (
          <p className="nerd-muted">
            {thinkingBudgetTokens === undefined
              ? t("nerd.budget.outputOnly", { output: fmt.number(outputTokens) })
              : thinkingBudgetTokens > 0
                ? t("nerd.budget.output", { output: fmt.number(outputTokens), thinking: fmt.number(thinkingBudgetTokens) })
                : t("nerd.budget.outputNoThinking", { output: fmt.number(outputTokens) })}
          </p>
        ) : null}
      </section>

      <section className="nerd-card">
        <div className="nerd-section-head">
          <h3 className="nerd-heading">{t("nerd.budget.perTurn")}</h3>
          <span className="nerd-muted">{t("nerd.budget.turns", { count: turns.length })}</span>
        </div>
        {turns.length === 0 ? (
          <p className="nerd-empty">{t("nerd.budget.noTurns")}</p>
        ) : (
          <>
            <svg
              className="nerd-spark"
              viewBox={`0 0 ${sparkWidth} ${sparkHeight}`}
              role="img"
              aria-label={t("nerd.budget.chartLabel")}
              preserveAspectRatio="none"
            >
              <line
                x1={padX}
                y1={padY + plotH * 0.2}
                x2={sparkWidth - padX}
                y2={padY + plotH * 0.2}
                className="nerd-spark__limit"
                strokeDasharray="3 3"
              />
              {points.length > 1 ? (
                <polyline className="nerd-spark__line" fill="none" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" points={polyline} />
              ) : null}
              {points.map((p, index) => (
                <circle key={index} className="nerd-spark__dot" cx={p.x} cy={p.y} r={3.5} strokeWidth="1.5">
                  <title>
                    {t("nerd.budget.turnUsage", {
                      turn: p.snap.turn,
                      used: fmt.number(p.snap.totalSentTokens),
                      total: fmt.number(p.snap.contextTokens),
                    })}
                  </title>
                </circle>
              ))}
            </svg>
            <ul className="nerd-badges">
              {turns.map((s, index) => (
                <li key={index} className="badge badge-muted">
                  {t("nerd.budget.turnUsage", {
                    turn: s.turn,
                    used: fmt.number(s.totalSentTokens),
                    total: fmt.number(s.contextTokens),
                  })}
                  {s.standInsTokens > 0 ? ` · ${t("nerd.budget.masked", { count: s.standInsTokens })}` : ""}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
