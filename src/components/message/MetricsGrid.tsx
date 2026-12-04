/**
 * The metrics grid of a reply (spec §5.3): time to first token, speed, tokens (reported vs "~"),
 * context used, turns, requests, model, outcome. Shown in the expanded thinking panel, or in the
 * message's info popover when there is no panel. Every estimate starts with "~" and says
 * "estimated" in its tooltip; WebLLM's input tokens are never shown as the context size (render#9).
 */
import type { JSX } from "react";
import { Ltr, useI18n, type Formatters, type Translator } from "../../i18n";
import { contextUsedPercent, finishReasonCode, timeToFirstTokenMs, tokensPerSecond } from "../../state/format";
import type { MessageMetrics } from "../../state/types";
import { replyModelLabel } from "./messageLogic";
import "./thinking.css";

export type MetricRowId = "ttft" | "speed" | "outputTokens" | "reasoningTokens" | "context" | "turns" | "requests" | "model" | "outcome";

export type MetricRow = {
  id: MetricRowId;
  label: string;
  value: string;
  /** Tooltip (estimates say so here). */
  title?: string;
  /** The value is technical Latin text (model id): isolate it left-to-right. */
  ltr?: boolean;
};

function finitePositive(n: number | undefined): n is number {
  return typeof n === "number" && Number.isFinite(n) && n > 0;
}

function finiteCount(n: number | undefined): n is number {
  return typeof n === "number" && Number.isFinite(n) && n >= 0;
}

/**
 * The rows of the grid for `metrics` (pure: translator and formatters come in). Rows without a value
 * are left out; while the reply is live (`endedAt` unset) there is no outcome row.
 */
export function buildMetricRows(metrics: MessageMetrics, t: Translator, fmt: Formatters): MetricRow[] {
  const rows: MetricRow[] = [];

  const ttft = timeToFirstTokenMs(metrics);
  if (ttft !== undefined) rows.push({ id: "ttft", label: t("thinking.metrics.ttft"), value: fmt.duration(ttft) });

  const tps = tokensPerSecond(metrics);
  if (finitePositive(tps)) {
    // Estimated when the hook derived it, or when the fallback (tokens / streaming time) was used.
    const estimated = metrics.decodeTpsEstimated === true || !finitePositive(metrics.decodeTps);
    const value = t("common.tokPerSec", { value: `${estimated ? "~" : ""}${fmt.number(tps, { maximumFractionDigits: 1 })}` });
    rows.push({ id: "speed", label: t("thinking.metrics.speed"), value, ...(estimated ? { title: t("thinking.metrics.speedEstimated") } : {}) });
  }

  if (finitePositive(metrics.outputTokens)) {
    const estimated = metrics.outputTokensEstimated === true;
    rows.push({
      id: "outputTokens",
      label: t("thinking.metrics.outputTokens"),
      value: `${estimated ? "~" : ""}${fmt.number(Math.round(metrics.outputTokens))}`,
      ...(estimated ? { title: t("thinking.metrics.tokensEstimated") } : {}),
    });
  }

  if (finitePositive(metrics.thoughtTokens)) {
    const estimated = metrics.thoughtTokensEstimated === true;
    rows.push({
      id: "reasoningTokens",
      label: t("thinking.metrics.reasoningTokens"),
      value: `${estimated ? "~" : ""}${fmt.number(Math.round(metrics.thoughtTokens))}`,
      ...(estimated ? { title: t("thinking.metrics.tokensEstimated") } : {}),
    });
  }

  const percent = contextUsedPercent(metrics);
  if (percent !== undefined && finitePositive(metrics.contextTokens) && finitePositive(metrics.finalSentTokens)) {
    rows.push({
      id: "context",
      label: t("thinking.metrics.context"),
      value: `~${fmt.percent(percent / 100)}`,
      title: t("thinking.metrics.contextTitle", { sent: Math.round(metrics.finalSentTokens), total: Math.round(metrics.contextTokens) }),
    });
  }

  if (finiteCount(metrics.turns) && metrics.turns > 0) {
    rows.push({ id: "turns", label: t("thinking.metrics.turns"), value: fmt.number(metrics.turns) });
  }
  if (finiteCount(metrics.requests) && metrics.requests > 0) {
    rows.push({ id: "requests", label: t("thinking.metrics.requests"), value: fmt.number(metrics.requests) });
  }

  const model = replyModelLabel(metrics, t("app.model.demo"));
  if (model) rows.push({ id: "model", label: t("thinking.metrics.model"), value: model, ltr: metrics.backend !== "demo" });

  if (metrics.endedAt !== undefined) {
    const code = finishReasonCode(metrics);
    rows.push({
      id: "outcome",
      label: t("thinking.metrics.outcome"),
      value: code ? t(`common.finish.${code}`) : t("thinking.metrics.completed"),
    });
  }
  return rows;
}

export type MetricsGridProps = {
  metrics: MessageMetrics;
  className?: string;
};

/** Definition list of the reply's metrics (two to four columns, depending on the width). */
export function MetricsGrid({ metrics, className }: MetricsGridProps): JSX.Element | null {
  const { t, fmt } = useI18n();
  const rows = buildMetricRows(metrics, t, fmt);
  if (rows.length === 0) return null;
  return (
    <dl className={className ? `tp-metrics ${className}` : "tp-metrics"}>
      {rows.map((row) => (
        <div key={row.id} className="tp-metric" data-metric={row.id}>
          <dt className="tp-metric__label">{row.label}</dt>
          <dd className="tp-metric__value" title={row.title}>
            {row.ltr ? <Ltr>{row.value}</Ltr> : row.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
