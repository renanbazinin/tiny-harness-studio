/**
 * A tool call in the thinking panel's timeline (spec §5.4): status (spinner / ✓ / ✗), translated
 * label, duration, the harness's result summary and flags; expands to the arguments and result as
 * pretty JSON, stringified only while expanded (memoised per object, capped ~20K characters).
 */
import { Check, ChevronDown, X } from "lucide-react";
import { memo, useId, useMemo, useState, type JSX, type ReactNode } from "react";
import { Auto, Ltr, useI18n } from "../../i18n";
import { CodeBlock } from "../markdown/CodeBlock";
import { Spinner } from "../ui";
import { LiveTimer } from "./LiveTimer";
import { prettyJson, toolLabelOf, type ToolActivityStep, type ToolLabelSource } from "./toolLabels";
import "./thinking.css";

export type ToolLabelTextProps = {
  step: ToolLabelSource;
  /** Use the running form ("Searching …") instead of the finished one ("Searched …"). */
  live?: boolean;
};

/**
 * The translated label of a tool step, with the file name and query as isolated runs (a Hebrew file
 * name stays right-to-left in an English sentence and vice versa; regex patterns are code).
 */
export function ToolLabelText({ step, live = false }: ToolLabelTextProps): JSX.Element {
  const { t, rich, fmt } = useI18n();
  const label = useMemo(() => toolLabelOf(step), [step]);
  if (label.kind === "fallback") {
    if (live) {
      return <>{rich("tools.live.unknown", { name: <Ltr><code className="tp-code">{label.name}</code></Ltr> })}</>;
    }
    return <Ltr className="tp-tool__describe">{label.text}</Ltr>;
  }
  const { file, query, from, to, count } = label.vars;
  const nodes: Record<string, ReactNode> = {};
  if (file !== undefined) nodes.file = <Auto className="tp-file">{file}</Auto>;
  if (query !== undefined) {
    nodes.query = label.queryIsPattern ? (
      <Ltr>
        <code className="tp-code">{query}</code>
      </Ltr>
    ) : (
      <Auto className="tp-query">{query}</Auto>
    );
  }
  if (from !== undefined && to !== undefined) {
    nodes.range = <Ltr>{`${fmt.number(from)}–${fmt.number(to)}`}</Ltr>;
  }
  if (from !== undefined) nodes.from = from;
  if (count !== undefined) nodes.count = count;
  // `t` keeps the plain-string path cheap for labels without placeholders.
  const key = live ? label.liveKey : label.doneKey;
  return <>{Object.keys(nodes).length > 0 ? rich(key, nodes) : t(key)}</>;
}

/** Duration of a tool step in ms (the harness record when present, else the step's own times). */
export function toolStepDurationMs(step: ToolActivityStep): number | undefined {
  const recorded = step.step?.durationMs;
  if (typeof recorded === "number" && Number.isFinite(recorded) && recorded >= 0) return recorded;
  if (step.endedAt !== undefined && Number.isFinite(step.endedAt)) return Math.max(0, step.endedAt - step.startedAt);
  return undefined;
}

function StatusIcon({ status }: { status: ToolActivityStep["status"] }): JSX.Element {
  const { t } = useI18n();
  if (status === "running") return <Spinner size={14} label={t("tools.status.running")} className="tp-status tp-status--running" />;
  const label = t(status === "error" ? "tools.status.error" : "tools.status.done");
  return (
    <span className={`tp-status tp-status--${status}`} role="img" aria-label={label} title={label}>
      {status === "error" ? <X size={11} strokeWidth={3} aria-hidden="true" /> : <Check size={11} strokeWidth={3} aria-hidden="true" />}
    </span>
  );
}

function ToolDetails({ step }: { step: ToolActivityStep }): JSX.Element {
  const { t } = useI18n();
  const args = useMemo(() => prettyJson(step.args ?? {}), [step.args]);
  const result = step.step?.result;
  const pretty = useMemo(() => (result === undefined ? null : prettyJson(result)), [result]);
  const errorText = step.step?.error;
  return (
    <div className="tp-tool__details">
      <div className="tp-tool__section">
        <div className="tp-tool__section-title">{t("tools.detail.args")}</div>
        <CodeBlock code={args.text} language="json" maxHeight={240} showHeader={false} />
        {args.truncated ? <p className="tp-tool__note">{t("tools.detail.truncated")}</p> : null}
      </div>
      <div className="tp-tool__section">
        <div className="tp-tool__section-title">{t("tools.detail.result")}</div>
        {pretty ? (
          <>
            <CodeBlock code={pretty.text} language="json" maxHeight={320} showHeader={false} />
            {pretty.truncated ? <p className="tp-tool__note">{t("tools.detail.truncated")}</p> : null}
          </>
        ) : errorText ? (
          <div className="tp-tool__error" dir="ltr">
            {errorText}
          </div>
        ) : (
          <p className="tp-tool__note">{t("tools.detail.noResult")}</p>
        )}
      </div>
    </div>
  );
}

export type ToolStepItemProps = {
  step: ToolActivityStep;
};

function ToolStepItemImpl({ step }: ToolStepItemProps): JSX.Element {
  const { t, fmt } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const running = step.status === "running";
  const record = step.step;
  const durationMs = running ? undefined : toolStepDurationMs(step);
  const summary = record?.summary?.trim();
  const flags: Array<{ id: string; label: string; title: string }> = [];
  if (record?.deduped) flags.push({ id: "deduped", label: t("tools.flag.deduped"), title: t("tools.flag.dedupedTitle") });
  if (record?.masked) flags.push({ id: "masked", label: t("tools.flag.masked"), title: t("tools.flag.maskedTitle") });
  if (record?.repaired) flags.push({ id: "repaired", label: t("tools.flag.repaired"), title: t("tools.flag.repairedTitle") });

  return (
    <li className={`tp-step tp-step--tool tp-step--${step.status}`}>
      <span className="tp-step__rail">
        <StatusIcon status={step.status} />
      </span>
      <div className="tp-step__content">
        <button
          type="button"
          className="tp-tool__row"
          aria-expanded={expanded}
          aria-controls={expanded ? detailsId : undefined}
          onClick={() => setExpanded((open) => !open)}
        >
          <span className="tp-tool__label">
            <ToolLabelText step={step} live={running} />
          </span>
          <span className="tp-tool__meta">
            {running ? <LiveTimer since={step.startedAt} /> : durationMs !== undefined ? fmt.duration(durationMs) : null}
          </span>
          <ChevronDown size={14} className="tp-tool__chevron" aria-hidden="true" />
        </button>
        {summary || flags.length > 0 ? (
          <div className="tp-tool__sub">
            {summary ? (
              <span className="tp-tool__summary" dir="auto">
                {summary}
              </span>
            ) : null}
            {flags.map((flag) => (
              <span key={flag.id} className="tp-flag" title={flag.title}>
                {flag.label}
              </span>
            ))}
          </div>
        ) : null}
        {expanded ? (
          <div id={detailsId}>
            <ToolDetails step={step} />
          </div>
        ) : null}
      </div>
    </li>
  );
}

/** One tool step (memoised: unchanged steps keep their object identity while a reply streams). */
export const ToolStepItem = memo(ToolStepItemImpl);
