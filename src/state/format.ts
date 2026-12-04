import { createFormatters } from "../i18n/format";
import type { Locale } from "../i18n/locales";
import type { MessageMetrics } from "./types";

/**
 * Human duration: 0.4s · 4.2s · 42s · 1m 05s · 1h 02m (English; other locales via `Intl`).
 * Missing, NaN or negative → "—".
 */
export function formatDuration(ms: number | undefined, locale: Locale = "en"): string {
  return createFormatters(locale).duration(ms);
}

/** Compact token count: 245 · 1.2K · 12K · 1.3M (English). Missing / NaN → "—", negative → "0". */
export function formatTokens(n: number | undefined, locale: Locale = "en"): string {
  return createFormatters(locale).compact(n);
}

/** Megabytes to a friendly size: 640 MB · 1.4 GB (English). Missing / NaN / negative → "—". */
export function formatMegabytes(mb: number | undefined, locale: Locale = "en"): string {
  return createFormatters(locale).megabytes(mb);
}

/**
 * Time of day when `ts` is on the same local day as `now` ("3:04 PM"), otherwise a short date
 * ("Dec 3", with the year when it differs). Missing / NaN → "".
 * Pass `now` explicitly from rendering code; the default only keeps older callers working.
 */
export function formatClock(ts: number | undefined, now: number = Date.now(), locale: Locale = "en"): string {
  return createFormatters(locale).clock(ts, now);
}

/** Total wall time of a finished (or live, given `now`) assistant message. */
export function messageDurationMs(metrics: MessageMetrics | undefined, now?: number): number | undefined {
  if (!metrics) return undefined;
  const end = metrics.endedAt ?? now;
  if (end === undefined) return undefined;
  return Math.max(0, end - metrics.startedAt);
}

function finitePositive(n: number | undefined): n is number {
  return typeof n === "number" && Number.isFinite(n) && n > 0;
}

/**
 * Time to the first streamed token (reasoning or answer), in ms. Prefers the measured
 * `metrics.ttftMs`; otherwise derives it from the first reasoning / answer timestamps.
 */
export function timeToFirstTokenMs(metrics: MessageMetrics | undefined): number | undefined {
  if (!metrics) return undefined;
  if (typeof metrics.ttftMs === "number" && Number.isFinite(metrics.ttftMs) && metrics.ttftMs >= 0) {
    return metrics.ttftMs;
  }
  const first = [metrics.firstThinkingAt, metrics.firstTextAt]
    .filter((v): v is number => typeof v === "number")
    .sort((a, b) => a - b)[0];
  return first === undefined ? undefined : Math.max(0, first - metrics.startedAt);
}

/**
 * Generation speed in tokens/second. Prefers `metrics.decodeTps` (exact when the provider reports
 * it, else measured per request). Fallback: output tokens over the time from the first generated
 * token to the end of the run, or undefined when there is not enough signal (no tokens, or less
 * than 0.25 s of generation).
 */
export function tokensPerSecond(metrics: MessageMetrics | undefined): number | undefined {
  if (!metrics) return undefined;
  if (finitePositive(metrics.decodeTps)) return metrics.decodeTps;
  if (!metrics.endedAt || !metrics.outputTokens || metrics.outputTokens <= 0) return undefined;
  const firstToken = [metrics.firstThinkingAt, metrics.firstTextAt]
    .filter((v): v is number => typeof v === "number")
    .sort((a, b) => a - b)[0];
  const from = firstToken ?? metrics.startedAt;
  const seconds = (metrics.endedAt - from) / 1000;
  if (seconds < 0.25) return undefined;
  return metrics.outputTokens / seconds;
}

/** Percentage of the context window used by the final request (0-100), if known. */
export function contextUsedPercent(metrics: MessageMetrics | undefined): number | undefined {
  if (!metrics?.contextTokens || !metrics.finalSentTokens) return undefined;
  return Math.min(100, Math.max(0, (metrics.finalSentTokens / metrics.contextTokens) * 100));
}

/** Why a reply ended, when it is worth showing. Translate with ``t(`common.finish.${code}`)``. */
export type FinishReasonCode = "stopped" | "length" | "filtered" | "error";

/**
 * Finish reason worth showing next to a reply, or undefined for a normal end ("stop",
 * "tool_calls", unknown provider values). The user pressing Stop wins over any provider reason.
 */
export function finishReasonCode(metrics: MessageMetrics | undefined): FinishReasonCode | undefined {
  if (!metrics) return undefined;
  if (metrics.stopped) return "stopped";
  const reason = metrics.finishReason?.trim().toLowerCase();
  if (!reason) return undefined;
  switch (reason) {
    case "aborted":
    case "abort":
    case "cancelled":
      return "stopped";
    case "length":
    case "max_tokens":
    case "max_length":
      return "length";
    case "content_filter":
    case "filtered":
    case "safety":
      return "filtered";
    case "error":
      return "error";
    default:
      return undefined;
  }
}
