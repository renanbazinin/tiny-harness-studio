/**
 * Leaf timers for live replies (spec §5.4: "Live timers use a leaf <LiveTimer since />"). Each one
 * owns a 250 ms interval and re-renders only itself, so the Markdown body and the timeline above it
 * never re-render because a clock ticked.
 */
import { useEffect, useState, type JSX } from "react";
import { useI18n, type Formatters } from "../../i18n";
import "./message.css";

/** Ticking clock (ms since epoch), updated every `intervalMs` while mounted. */
export function useNow(intervalMs = 250): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

/**
 * Elapsed time for a live counter: whole seconds below a minute ("3s", "3 с", "3 שנ׳", "3 ث"),
 * then the regular duration format ("1m 05s"). Negative or missing values count as 0.
 */
export function formatElapsed(ms: number, fmt: Formatters): string {
  const seconds = Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 1000)) : 0;
  if (seconds < 60) return fmt.number(seconds, { style: "unit", unit: "second", unitDisplay: "narrow", maximumFractionDigits: 0 });
  return fmt.duration(seconds * 1000);
}

export type LiveTimerProps = {
  /** Start time (ms since epoch). */
  since: number;
  className?: string;
};

/** "3s" since `since`, ticking. */
export function LiveTimer({ since, className }: LiveTimerProps): JSX.Element {
  const { fmt } = useI18n();
  const now = useNow();
  return <span className={className ? `msg-timer ${className}` : "msg-timer"}>{formatElapsed(now - since, fmt)}</span>;
}

/** After this long without a first token, the waiting dots also say what is happening. */
export const WAITING_TEXT_AFTER_MS = 2_000;

export type WaitingIndicatorProps = {
  /** When the user sent the message. */
  since: number;
};

/**
 * Pulsing dots while a model that does not reason prepares its first token; after 2 s also
 * "Reading your message… 3s" (ux#7).
 */
export function WaitingIndicator({ since }: WaitingIndicatorProps): JSX.Element {
  const { t, rich, fmt } = useI18n();
  const now = useNow();
  const elapsed = now - since;
  return (
    <div className="msg-waiting">
      <span className="msg-dots" aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
      {elapsed >= WAITING_TEXT_AFTER_MS ? (
        <span className="msg-waiting__text">
          {rich("message.waiting", { time: <span className="msg-timer">{formatElapsed(elapsed, fmt)}</span> })}
        </span>
      ) : (
        <span className="sr-only">{t("message.generating")}</span>
      )}
    </div>
  );
}
