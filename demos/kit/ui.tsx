/** Small building blocks shared by the demos. Styles: kit.css. */
import { useCallback, useRef, useState, type ReactNode } from "react";

export function Panel(props: {
  title?: string;
  hint?: string;
  actions?: ReactNode;
  /** No padding around the body (for tables and lists). */
  flush?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`kit-panel ${props.flush ? "kit-panel-flush" : ""} ${props.className ?? ""}`}>
      {props.title || props.actions ? (
        <header className="kit-panel-head">
          {props.title ? <h2>{props.title}</h2> : null}
          {props.hint ? <span className="kit-panel-hint">{props.hint}</span> : null}
          {props.actions ? <div className="kit-panel-actions">{props.actions}</div> : null}
        </header>
      ) : null}
      <div className="kit-panel-body">{props.children}</div>
    </section>
  );
}

export type BadgeTone = "emerald" | "amber" | "rose" | "violet" | "accent" | "quiet";

export function Badge({ tone = "quiet", children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

/** A label that says who produced a value: the model (violet) or code (green). */
export function By({ who, children }: { who: "model" | "code"; children?: ReactNode }) {
  return (
    <span className={`badge ${who === "model" ? "badge-violet" : "badge-emerald"}`}>
      {children ?? (who === "model" ? "model wrote" : "code checked")}
    </span>
  );
}

export function Stat(props: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="kit-stat">
      <span className="kit-stat-label">{props.label}</span>
      <span className="kit-stat-value">{props.value}</span>
      {props.hint ? <span className="kit-stat-hint">{props.hint}</span> : null}
    </div>
  );
}

export function Progress({ done, total, label }: { done: number; total: number; label?: string }) {
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div className="kit-progress">
      <div
        className="kit-progress-bar"
        role="progressbar"
        aria-label={label ?? "Progress"}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={Math.min(done, total)}
      >
        <span style={{ inlineSize: `${percent}%` }} />
      </div>
      <span>
        {label ? `${label} · ` : ""}
        {done} of {total}
      </span>
    </div>
  );
}

/** Text that is being written: a caret blinks at its end while `live`. */
export function Stream({ text, live, className }: { text: string; live?: boolean; className?: string }) {
  return <div className={`kit-stream ${live ? "kit-stream-live" : ""} ${className ?? ""}`}>{text}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="kit-empty">{children}</div>;
}

/** One model call, as the call log shows it. */
export type CallEntry = {
  id: number;
  /** The job's name, in plain words: "Classify row 12". */
  label: string;
  /** What the model was asked (cut short by the caller if long). */
  prompt: string;
  /** What it wrote. */
  reply: string;
  /** What code did with the reply: "accepted: refund", "asked again", "refused: not on the price list". */
  check?: string;
  /** True when code refused or corrected the reply. */
  flagged?: boolean;
  ms?: number;
};

/** Keeps the last `limit` calls for a `CallLog`. `add` returns the entry's id; `patch` updates it. */
export function useCallLog(limit = 60) {
  const [entries, setEntries] = useState<CallEntry[]>([]);
  const serial = useRef(0);
  const add = useCallback(
    (entry: Omit<CallEntry, "id">) => {
      const id = ++serial.current;
      setEntries((list) => [{ ...entry, id }, ...list].slice(0, limit));
      return id;
    },
    [limit],
  );
  const patch = useCallback((id: number, change: Partial<Omit<CallEntry, "id">>) => {
    setEntries((list) => list.map((entry) => (entry.id === id ? { ...entry, ...change } : entry)));
  }, []);
  const clear = useCallback(() => setEntries([]), []);
  return { entries, add, patch, clear };
}

/** "Show the model's work": every call, what it was asked, what it wrote, and what code did next. */
export function CallLog({ entries, title = "What the model was asked" }: { entries: CallEntry[]; title?: string }) {
  return (
    <Panel title={title} hint={entries.length ? `${entries.length} most recent calls, newest first` : undefined} flush>
      {entries.length === 0 ? (
        <Empty>No model calls yet.</Empty>
      ) : (
        <ul className="kit-calls kit-scroll">
          {entries.map((entry) => (
            <li key={entry.id}>
              <div className="kit-call-head">
                <strong>{entry.label}</strong>
                {entry.ms !== undefined ? <span className="kit-call-ms mono">{entry.ms} ms</span> : null}
              </div>
              <div className="kit-call-prompt">{entry.prompt}</div>
              <div className="kit-call-reply">→ {entry.reply || "…"}</div>
              {entry.check ? (
                <div className={entry.flagged ? "kit-call-check-bad" : "kit-call-check"}>
                  {entry.flagged ? "✗" : "✓"} code: {entry.check}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
