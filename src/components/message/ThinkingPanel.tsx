/**
 * The "thinking bubble": a quiet collapsible header with the live status or a
 * one-line summary, and a timeline of reasoning, tool calls, narration and notices with the
 * reply's metrics underneath. Open / closed behaviour is the pure state machine in
 * thinkingPanelState.ts; live counters are leaf <LiveTimer>s.
 */
import { TriangleAlert, Brain, Check, ChevronDown, Copy, Info, MessageSquareQuote, ScanSearch, Wrench } from "lucide-react";
import { memo, useEffect, useId, useMemo, useRef, useState, type FocusEvent, type JSX, type ReactNode } from "react";
import { estimateTokens } from "keyhole-harness";
import { Auto, useI18n } from "../../i18n";
import { useCopyFeedback } from "../../lib/clipboard";
import { noticeMessageKey, reasoningTextOf } from "../../state/activity";
import type { ActivityStep, MessageMetrics } from "../../state/types";
import { Markdown } from "../markdown/Markdown";
import { normalizeModelMarkdown } from "../markdown/normalize";
import { Spinner } from "../ui";
import { cx, useIsoLayoutEffect } from "../ui/utils";
import { LiveTimer } from "./LiveTimer";
import { MetricsGrid } from "./MetricsGrid";
import {
  collapseDelayMs,
  createPanelState,
  isBulkReasoning,
  isPanelOpen,
  isTrackingInteractions,
  panelContentOf,
  panelHeaderOf,
  panelInputsEqual,
  panelReducer,
  summaryOf,
  timelineStepsOf,
  type PanelEvent,
  type PanelHeader,
  type PanelInputs,
  type PanelState,
} from "./thinkingPanelState";
import { ToolLabelText, ToolStepItem } from "./ToolStep";
import "./message.css";
import "./thinking.css";

export type ThinkingPanelProps = {
  /** Stable per message (DOM ids, footnote prefixes). */
  messageId: string;
  activity?: ActivityStep[];
  /** Flat reasoning text of old messages without `activity`. */
  thinking?: string;
  /** The reply is still generating. */
  live: boolean;
  /** The message shows non-whitespace answer text and no tool is running. */
  answerVisible: boolean;
  metrics?: MessageMetrics;
  /** "Inspect in Nerd Mode" (hidden when not given). */
  onInspect?: () => void;
  /**
   * The visible answer is past about one line (≥ 80 characters or a line break): the moment the
   * panel collapses by itself. Optional; defaults to `answerVisible`. MessageItem passes it.
   */
  answerPastFirstLine?: boolean;
};

type NoticeStep = Extract<ActivityStep, { kind: "notice" }>;
type ThinkingStep = Extract<ActivityStep, { kind: "thinking" }>;
type NarrationStep = Extract<ActivityStep, { kind: "narration" }>;

/** Stick-to-bottom threshold of the live reasoning scroller. */
const STICK_THRESHOLD_PX = 24;

function useNoticeText(): (step: NoticeStep) => { text: string; translated: boolean } {
  const { t } = useI18n();
  return (step) => {
    if (step.code) {
      const key = noticeMessageKey(step.code, step.params);
      if (t.has(key)) return { text: t(key, step.params), translated: true };
    }
    return { text: step.text, translated: false };
  };
}

// ---------------------------------------------------------------------------
// Timeline steps
// ---------------------------------------------------------------------------

type LiveReasoningTextProps = {
  text: string;
  label: string;
  onUserScroll: () => void;
  /** Stable: this region had keyboard focus when it went away (the reasoning ended). */
  onFocusLost: () => void;
};

function LiveReasoningText({ text, label, onUserScroll, onFocusLost }: LiveReasoningTextProps): JSX.Element {
  const ref = useRef<HTMLDivElement | null>(null);
  const stick = useRef(true);
  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [text]);
  // When the reasoning ends this region is swapped for the rendered text. The cleanup runs while
  // the element is still in the document, so it can tell whether it had focus.
  useIsoLayoutEffect(() => {
    const el = ref.current;
    return () => {
      if (el && el.ownerDocument.activeElement === el) onFocusLost();
    };
  }, [onFocusLost]);
  return (
    <div
      ref={ref}
      className="tp-reasoning tp-reasoning--live"
      dir="auto"
      role="region"
      aria-label={label}
      tabIndex={0}
      onScroll={() => {
        const el = ref.current;
        if (!el) return;
        const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_THRESHOLD_PX;
        stick.current = atBottom;
        if (!atBottom) onUserScroll();
      }}
    >
      {text}
    </div>
  );
}

type ReasoningStepProps = {
  step: ThinkingStep;
  live: boolean;
  idPrefix: string;
  onUserScroll: () => void;
  onFocusLost: () => void;
};

function ReasoningStepImpl({ step, live, idPrefix, onUserScroll, onFocusLost }: ReasoningStepProps): JSX.Element {
  const { t, fmt } = useI18n();
  const tokens = useMemo(() => estimateTokens(step.text), [step.text]);
  const bulk = isBulkReasoning(step);
  const durationMs = !live && !bulk && step.endedAt !== undefined ? Math.max(0, step.endedAt - step.startedAt) : undefined;
  return (
    <li className={cx("tp-step", "tp-step--reasoning", live && "tp-step--live")}>
      <span className="tp-step__rail" aria-hidden="true">
        <span className={cx("tp-dot", live && "tp-dot--live")} />
      </span>
      <div className="tp-step__content">
        <div className="tp-step__head">
          <span className="tp-step__title">{t("thinking.step.reasoning")}</span>
          {live ? (
            <LiveTimer since={step.startedAt} className="tp-step__meta" />
          ) : durationMs !== undefined ? (
            <span className="tp-step__meta">{fmt.duration(durationMs)}</span>
          ) : null}
          {tokens > 0 ? <span className="tp-step__meta">{t("common.tokensApprox", { count: tokens })}</span> : null}
        </div>
        {live ? (
          <LiveReasoningText
            text={step.text}
            label={t("thinking.step.reasoning")}
            onUserScroll={onUserScroll}
            onFocusLost={onFocusLost}
          />
        ) : (
          <div className="tp-reasoning">
            <Markdown text={step.text} variant="compact" idPrefix={idPrefix} />
          </div>
        )}
      </div>
    </li>
  );
}

const ReasoningStep = memo(ReasoningStepImpl);

function NarrationStepImpl({ step, idPrefix }: { step: NarrationStep; idPrefix: string }): JSX.Element {
  const { t } = useI18n();
  const text = useMemo(() => normalizeModelMarkdown(step.text), [step.text]);
  return (
    <li className="tp-step tp-step--narration">
      <span className="tp-step__rail" aria-hidden="true">
        <MessageSquareQuote size={13} className="tp-rail-icon" />
      </span>
      <div className="tp-step__content">
        <div className="tp-step__head">
          <span className="tp-step__title">{t("thinking.step.narration")}</span>
        </div>
        <div className="tp-narration">
          <Markdown text={text} variant="compact" idPrefix={idPrefix} />
        </div>
      </div>
    </li>
  );
}

const NarrationStepItem = memo(NarrationStepImpl);

function NoticeStepImpl({ step }: { step: NoticeStep }): JSX.Element {
  const noticeText = useNoticeText();
  const { text, translated } = noticeText(step);
  const warn = step.tone === "warn";
  return (
    <li className={cx("tp-step", "tp-step--notice", warn && "tp-step--warn")}>
      <span className="tp-step__rail" aria-hidden="true">
        {warn ? <TriangleAlert size={13} className="tp-rail-icon tp-rail-icon--warn" /> : <Info size={13} className="tp-rail-icon" />}
      </span>
      <div className="tp-step__content">
        <p className="tp-notice" dir={translated ? undefined : "auto"}>
          {text}
        </p>
      </div>
    </li>
  );
}

const NoticeStepItem = memo(NoticeStepImpl);

/** React keys: ActivityStep.id only; a repeated id (corrupt data) gets its index appended. */
function stepKeys(steps: ActivityStep[]): string[] {
  const seen = new Set<string>();
  return steps.map((step, index) => {
    const key = seen.has(step.id) ? `${step.id}#${index}` : step.id;
    seen.add(key);
    return key;
  });
}

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------

function HeaderIcon({ header }: { header: PanelHeader }): JSX.Element {
  switch (header.kind) {
    case "thinking":
      return <Brain size={15} className="tp-header__icon tp-header__icon--pulse" aria-hidden="true" />;
    case "tool":
    case "waiting":
    case "answering":
      return <Spinner size={14} label="" className="tp-header__icon tp-header__icon--spin" />;
    case "worked":
      return header.tools > 0 ? (
        <Wrench size={14} className="tp-header__icon" aria-hidden="true" />
      ) : (
        <Brain size={15} className="tp-header__icon" aria-hidden="true" />
      );
    default:
      return <Brain size={15} className="tp-header__icon" aria-hidden="true" />;
  }
}

function HeaderText({ header, stepCount }: { header: PanelHeader; stepCount: number }): ReactNode {
  const { t, rich, fmt } = useI18n();
  switch (header.kind) {
    case "thinking":
      return rich("thinking.header.thinking", { time: <LiveTimer since={header.since} /> });
    case "tool":
      return rich("thinking.header.tool", {
        tool: <ToolLabelText step={header.step} live />,
        time: <LiveTimer since={header.since} />,
      });
    case "answering":
      return t("thinking.header.answering");
    case "waiting":
      return rich(header.afterTool ? "thinking.header.readingResults" : "thinking.header.waiting", {
        time: <LiveTimer since={header.since} />,
      });
    case "thought":
      return t("thinking.thoughtFor", { duration: fmt.duration(header.ms) });
    case "bulk":
      return t("thinking.header.bulk", { count: header.tokens });
    case "worked":
      if (header.ms === undefined) {
        return header.tools > 0 ? t("common.toolCalls", { count: header.tools }) : t("common.steps", { count: stepCount });
      }
      return header.tools > 0
        ? t("thinking.header.workedTools", { duration: fmt.duration(header.ms), count: header.tools })
        : t("thinking.header.workedFor", { duration: fmt.duration(header.ms) });
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Footer
// ---------------------------------------------------------------------------

function PanelFooter({ steps, metrics, onInspect }: { steps: ActivityStep[]; metrics?: MessageMetrics; onInspect?: () => void }): JSX.Element | null {
  const { t } = useI18n();
  const [copied, copy] = useCopyFeedback();
  const reasoning = reasoningTextOf(steps);
  if (!metrics && !reasoning && !onInspect) return null;
  return (
    <div className="tp-footer">
      {metrics ? <MetricsGrid metrics={metrics} /> : null}
      {reasoning || onInspect ? (
        <div className="tp-actions">
          {reasoning ? (
            <button type="button" className="msg-btn" onClick={() => void copy(reasoning)}>
              {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
              <span>{copied ? t("common.copied") : t("thinking.copyReasoning")}</span>
            </button>
          ) : null}
          {onInspect ? (
            <button type="button" className="msg-btn" onClick={onInspect}>
              <ScanSearch size={14} aria-hidden="true" />
              <span>{t("thinking.inspect")}</span>
            </button>
          ) : null}
          <span className="sr-only" role="status">
            {copied ? t("common.copied") : ""}
          </span>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Notes only (no reasoning, tools or narration)
// ---------------------------------------------------------------------------

function NotesOnly({ steps }: { steps: ActivityStep[] }): JSX.Element {
  const { t } = useI18n();
  const noticeText = useNoticeText();
  const keys = stepKeys(steps);
  return (
    <ul className="tp-notes" aria-label={t("thinking.notes")}>
      {steps.map((step, index) => {
        if (step.kind !== "notice") return null;
        const { text, translated } = noticeText(step);
        const warn = step.tone === "warn";
        return (
          <li key={keys[index]} className={cx("tp-note", warn && "tp-note--warn")}>
            {warn ? <TriangleAlert size={13} className="tp-note__icon" aria-hidden="true" /> : <Info size={13} className="tp-note__icon" aria-hidden="true" />}
            {translated ? <span>{text}</span> : <Auto>{text}</Auto>}
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------

/** The thinking panel of one assistant message, or null when the message has no activity. */
export function ThinkingPanel({
  messageId,
  activity,
  thinking,
  live,
  answerVisible,
  metrics,
  onInspect,
  answerPastFirstLine,
}: ThinkingPanelProps): JSX.Element | null {
  const { t } = useI18n();
  const bodyId = useId();
  const steps = timelineStepsOf(activity, thinking);
  const summary = summaryOf(steps);
  const content = useMemo(() => panelContentOf(steps), [steps]);

  const inputs: PanelInputs = {
    live,
    liveReasoning: live && summary.live?.kind === "thinking",
    answerVisible,
    answerPastLine: answerPastFirstLine ?? answerVisible,
  };
  const [state, setState] = useState<PanelState>(() => createPanelState(inputs, Date.now()));
  // Keep the machine in step with the message during render (no frame with a stale open state).
  let current = state;
  if (!panelInputsEqual(state.inputs, inputs)) {
    current = panelReducer(state, { type: "sync", inputs, now: Date.now() });
    setState(current);
  }
  const dispatch = useRef((event: PanelEvent) => setState((s) => panelReducer(s, event))).current;

  // A postponed automatic collapse (the user was reading inside the panel): re-check when it is due.
  useEffect(() => {
    const delay = collapseDelayMs(state, Date.now());
    if (delay === null) return undefined;
    const id = setTimeout(() => dispatch({ type: "tick", now: Date.now() }), delay + 16);
    return () => clearTimeout(id);
  }, [state, dispatch]);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const open = isPanelOpen(current);
  const header = panelHeaderOf({ steps, summary, live, answerVisible, metrics });
  const keys = useMemo(() => stepKeys(steps), [steps]);
  const onUserScroll = useRef(() => dispatch({ type: "interact", now: Date.now() })).current;

  // The live reasoning region had keyboard focus when the reasoning ended and it was replaced:
  // focus moves to the header button instead of dropping to the page.
  const headerRef = useRef<HTMLButtonElement | null>(null);
  const refocusHeader = useRef(false);
  const onLiveFocusLost = useRef(() => {
    refocusHeader.current = true;
  }).current;
  useIsoLayoutEffect(() => {
    if (!refocusHeader.current) return;
    refocusHeader.current = false;
    const active = document.activeElement;
    if (active === null || active === document.body) headerRef.current?.focus({ preventScroll: true });
  });

  if (content === "none") return null;
  if (content === "notes") return <NotesOnly steps={steps} />;

  // Interactions matter only while an automatic collapse is still possible.
  const tracking = isTrackingInteractions(current);
  const lastIndex = steps.length - 1;
  const idPrefix = `${messageId}-tp-`;

  return (
    <div
      ref={rootRef}
      className={cx("tp-panel", open && "tp-panel--open", live && "tp-panel--live")}
      data-panel-state={open ? "open" : "closed"}
      onPointerEnter={tracking ? () => dispatch({ type: "pointer", inside: true, now: Date.now() }) : undefined}
      onPointerLeave={tracking ? () => dispatch({ type: "pointer", inside: false, now: Date.now() }) : undefined}
      onFocus={tracking && !current.focusInside ? () => dispatch({ type: "focus", inside: true, now: Date.now() }) : undefined}
      onBlur={
        tracking
          ? (event: FocusEvent<HTMLDivElement>) => {
              const next = event.relatedTarget as Node | null;
              if (next && rootRef.current?.contains(next)) return;
              dispatch({ type: "focus", inside: false, now: Date.now() });
            }
          : undefined
      }
      onWheel={tracking ? onUserScroll : undefined}
      onTouchMove={tracking ? onUserScroll : undefined}
    >
      <button
        ref={headerRef}
        type="button"
        className={cx("tp-header", live && "tp-header--live")}
        aria-expanded={open}
        aria-controls={open ? bodyId : undefined}
        onClick={() => dispatch({ type: "toggle", now: Date.now() })}
      >
        <HeaderIcon header={header} />
        <span className="tp-header__label">
          <HeaderText header={header} stepCount={steps.length} />
        </span>
        <ChevronDown size={14} className="tp-header__chevron" aria-hidden="true" />
      </button>
      {open ? (
        <div id={bodyId} className="tp-body">
          <ol className="tp-timeline" aria-label={t("thinking.panelLabel")}>
            {steps.map((step, index) => {
              const key = keys[index] ?? step.id;
              switch (step.kind) {
                case "thinking":
                  return (
                    <ReasoningStep
                      key={key}
                      step={step}
                      live={live && index === lastIndex && step.endedAt === undefined}
                      idPrefix={`${idPrefix}${key}-`}
                      onUserScroll={onUserScroll}
                      onFocusLost={onLiveFocusLost}
                    />
                  );
                case "tool":
                  return <ToolStepItem key={key} step={step} />;
                case "narration":
                  return <NarrationStepItem key={key} step={step} idPrefix={`${idPrefix}${key}-`} />;
                case "notice":
                  return <NoticeStepItem key={key} step={step} />;
                default:
                  return null;
              }
            })}
          </ol>
          {live ? null : <PanelFooter steps={steps} metrics={metrics} onInspect={onInspect} />}
        </div>
      ) : null}
    </div>
  );
}
