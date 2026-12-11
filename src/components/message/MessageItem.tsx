/**
 * One chat message.
 *
 * - User: a bubble on the inline-end side (automatic text direction, pre-wrap), with Edit (inline
 *   editor) and Copy under it.
 * - Assistant: no bubble. Thinking panel (when there is activity) → error callout → Markdown body
 *   (caret while streaming) → basis line with a collapsed Sources row (AnswerBasis: what the reply
 *   was based on, for replies that carry evidence) → footer (Copy, Regenerate on the last reply only,
 *   View source, details popover when there is no panel; duration, a model name that differs from
 *   the current one, "✓ 2/2 cited"). Waiting dots before the first token; "No answer text" for an
 *   empty finished reply.
 *
 * `MessageItem` is memoised: pass stable handlers (the hook's are) and a stable `knownFileNames`
 * array so finished rows never re-render while another reply streams. The Markdown body and the
 * thinking panel each sit in their own ErrorBoundary that falls back to the raw text, so one bad
 * message never blanks the chat.
 *
 * Accessibility: a reply that generates while its chat is open says so in a polite status region
 * ("Generating a reply…", then "Reply ready" / "Stopped" / …; errors use the callout's alert), and
 * Regenerate, Retry and Edit → Send hand focus to the reply they start (replyFocus.ts) instead of
 * dropping it to <body> when their own control goes away.
 */
import { Check, Code, Copy, Info, Pencil, RefreshCw, TriangleAlert } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState, type JSX, type MemoExoticComponent } from "react";
import type { SendResult } from "../../hooks/studioLogic";
import { Ltr, useI18n, type Translator } from "../../i18n";
import { useCopyFeedback } from "../../lib/clipboard";
import { reasoningTextOf } from "../../state/activity";
import type { ChatUiMessage } from "../../state/types";
import { ErrorBoundary } from "../ErrorBoundary";
import { Markdown, type CitationJumpTarget } from "../markdown/Markdown";
import { normalizeModelMarkdown } from "../markdown/normalize";
import { isolate } from "../shell/logic";
import { IconButton, Popover } from "../ui";
import { cx, useIsoLayoutEffect } from "../ui/utils";
import { AnswerBasis } from "./AnswerBasis";
import { ErrorCallout } from "./ErrorCallout";
import { InlineEditor, type InlineEditorNotice } from "./InlineEditor";
import { WaitingIndicator } from "./LiveTimer";
import {
  citationSummaryOf,
  droppedMessageCount,
  editSubmitOutcome,
  errorViewOf,
  finishTagOf,
  footerModelLabel,
  isAnswerVisible,
  isTruncatedReply,
  replyDurationMs,
  replyEndAnnouncement,
  type ReplyAnnouncement,
} from "./messageLogic";
import { buildMetricRows, MetricsGrid } from "./MetricsGrid";
import { claimReplyFocus, focusWithinOrLost, requestReplyFocus } from "./replyFocus";
import { ThinkingPanel } from "./ThinkingPanel";
import { isPastFirstLine, panelContentOf, summaryOf, timelineStepsOf } from "./thinkingPanelState";
import "./message.css";

/** Delay before a new reply's status region first speaks, so the empty region is registered first. */
export const ANNOUNCE_DELAY_MS = 300;

/** A spoken status is cleared after this long, so it is not read again when browsing the chat. */
export const ANNOUNCE_CLEAR_MS = 5_000;

export type MessageItemProps = {
  message: ChatUiMessage;
  /** Regenerate + always-visible actions only here. */
  isLastAssistant: boolean;
  /** A reply is generating anywhere: disable regenerate / edit. */
  busy: boolean;
  /** The footer shows the model only if it differs. */
  currentModelLabel?: string;
  density?: "comfortable" | "compact";
  knownFileNames?: string[];
  onJumpToCitation?: (target: CitationJumpTarget) => void;
  /**
   * Also the error callout's Retry. Return the hook's SendResult: on "sent" the new reply takes
   * focus from the button that goes away.
   */
  onRegenerate?: (assistantId: string) => SendResult | void;
  /**
   * Return the hook's SendResult: the editor closes only when the edit was taken ("sent" /
   * "queued"); on "needs-model" it stays open with the text and a hint. A handler that returns
   * nothing closes it.
   */
  onEditAndResend?: (userId: string, text: string) => SendResult | void;
  /** "Inspect in Nerd Mode". */
  onInspect?: () => void;
  /**
   * User messages: replies come after this one, so the inline editor warns that they will be
   * replaced. Default true.
   */
  hasLaterMessages?: boolean;
};

function textOf(message: ChatUiMessage): string {
  return typeof message.text === "string" ? message.text : "";
}

/** Plain-text fallback for a crashed Markdown body / thinking panel. */
function RawText({ text, className }: { text: string; className?: string }): JSX.Element | null {
  if (!text.trim()) return null;
  return (
    <div className={cx("msg-raw", className)} dir="auto">
      {text}
    </div>
  );
}

// ---------------------------------------------------------------------------
// User
// ---------------------------------------------------------------------------

function UserMessage({ message, busy, density, onEditAndResend, hasLaterMessages }: MessageItemProps): JSX.Element {
  const { t } = useI18n();
  const text = textOf(message);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<InlineEditorNotice | null>(null);
  const [copied, copy] = useCopyFeedback();
  const articleRef = useRef<HTMLElement | null>(null);
  const editButtonRef = useRef<HTMLButtonElement | null>(null);
  const restoreFocus = useRef(false);

  useEffect(() => {
    if (!editing && restoreFocus.current) {
      restoreFocus.current = false;
      editButtonRef.current?.focus();
    }
  }, [editing]);

  const openEditor = (): void => {
    setNotice(null);
    setEditing(true);
  };

  const closeEditor = (): void => {
    restoreFocus.current = true;
    setNotice(null);
    setEditing(false);
  };

  // The edited text lives only in the editor: close it only when the edit was taken.
  const submitEdit = (next: string): void => {
    if (!onEditAndResend) return;
    const handOff = focusWithinOrLost(articleRef.current);
    const outcome = editSubmitOutcome(onEditAndResend(message.id, next));
    if (!outcome.close) {
      setNotice(outcome.notice ? { code: outcome.notice, attempt: (notice?.attempt ?? 0) + 1 } : null);
      return;
    }
    setNotice(null);
    setEditing(false);
    // A reply started: Edit stays disabled while it runs, so the new reply takes focus.
    if (outcome.focusReply) {
      if (handOff) requestReplyFocus(Date.now());
    } else {
      restoreFocus.current = true;
    }
  };

  return (
    <article
      ref={articleRef}
      className={cx("msg-item", "msg-item--user", "msg-item--settled", density === "compact" && "msg-item--compact", editing && "msg-item--editing")}
      data-message-id={message.id}
    >
      <h3 className="sr-only">{t("message.author.user")}</h3>
      {editing ? (
        <InlineEditor
          initialText={text}
          busy={busy}
          showReplaceNote={hasLaterMessages !== false}
          notice={notice}
          onCancel={closeEditor}
          onSubmit={submitEdit}
        />
      ) : (
        <>
          <div className="msg-user__bubble">
            <div className="msg-user__text" dir="auto">
              {text}
            </div>
          </div>
          <div className="msg-actions msg-actions--user">
            {onEditAndResend ? (
              <IconButton
                ref={editButtonRef}
                size="sm"
                label={t("common.edit")}
                icon={<Pencil size={14} />}
                disabled={busy}
                onClick={openEditor}
              />
            ) : null}
            <IconButton
              size="sm"
              label={copied ? t("common.copied") : t("common.copy")}
              icon={copied ? <Check size={14} /> : <Copy size={14} />}
              onClick={() => void copy(text)}
            />
            <span className="sr-only" role="status">
              {copied ? t("common.copied") : ""}
            </span>
          </div>
        </>
      )}
    </article>
  );
}

// ---------------------------------------------------------------------------
// Assistant
// ---------------------------------------------------------------------------

function announcementText(status: ReplyAnnouncement, t: Translator): string {
  switch (status.kind) {
    case "started":
      return t("message.generating");
    case "done":
      return t("message.status.done");
    case "finish":
      return t(`common.finish.${status.code}`);
    case "empty":
      return t("message.noAnswer");
    default:
      return "";
  }
}

function AssistantMessage({
  message,
  isLastAssistant,
  busy,
  currentModelLabel,
  density,
  knownFileNames,
  onJumpToCitation,
  onRegenerate,
  onInspect,
}: MessageItemProps): JSX.Element {
  const { t, fmt } = useI18n();
  const streaming = message.streaming === true;
  const rawText = textOf(message);
  const text = useMemo(() => normalizeModelMarkdown(rawText, { streaming }), [rawText, streaming]);
  const hasText = text.trim() !== "";

  // Old messages without a timeline: flat `thinking` + stored tool records.
  const steps = timelineStepsOf(message.activity, message.thinking, message.toolSteps);
  const summary = summaryOf(steps);
  const panelContent = useMemo(() => panelContentOf(steps), [steps]);
  const toolRunning = streaming && summary.live?.kind === "tool";
  const answerVisible = isAnswerVisible(text, toolRunning);

  const error = errorViewOf(message);
  const [showSource, setShowSource] = useState(false);
  const [copied, copy] = useCopyFeedback();
  const articleRef = useRef<HTMLElement | null>(null);

  const hasError = error !== null;
  const metrics = message.metrics;
  const finishTag = finishTagOf(message, hasError);
  const durationMs = replyDurationMs(metrics);
  const modelLabel = footerModelLabel(metrics, currentModelLabel, t("app.model.demo"));
  const cited = citationSummaryOf(message.citations);
  const dropped = droppedMessageCount(metrics);
  const emptyAnswer = !streaming && !hasText && error === null;

  // Status announcements (WCAG 4.1.3) for a reply that generates while its chat is open; the region
  // exists only on such rows, empty at first, so the first status counts as a change.
  const [announces] = useState(streaming);
  const [status, setStatus] = useState<ReplyAnnouncement | null>(null);
  const [announceError, setAnnounceError] = useState(false);
  const endAnnouncement = useMemo(() => replyEndAnnouncement({ hasError, emptyAnswer, finishTag }), [hasError, emptyAnswer, finishTag]);
  const wasStreaming = useRef(streaming);
  useEffect(() => {
    if (!streaming) return undefined;
    const id = setTimeout(() => setStatus({ kind: "started" }), ANNOUNCE_DELAY_MS);
    return () => clearTimeout(id);
  }, [streaming]);
  // The reply ended in front of the user: say how (an error alerts through its callout instead).
  // Old replies in a reopened chat stay quiet.
  useEffect(() => {
    if (wasStreaming.current && !streaming) {
      if (hasError) setAnnounceError(true);
      setStatus(endAnnouncement);
    }
    wasStreaming.current = streaming;
  }, [streaming, hasError, endAnnouncement]);
  useEffect(() => {
    if (status === null) return undefined;
    const id = setTimeout(() => setStatus(null), ANNOUNCE_CLEAR_MS);
    return () => clearTimeout(id);
  }, [status]);

  // A reply started by Regenerate / Retry / Edit → Send takes focus from the control that went away.
  // Mount only: it is claimed in the same commit as the action that requested it.
  const [focusTarget, setFocusTarget] = useState(false);
  useIsoLayoutEffect(() => {
    if (!streaming || !claimReplyFocus(Date.now())) return;
    setFocusTarget(true);
    const el = articleRef.current;
    if (!el) return;
    el.tabIndex = -1;
    el.focus({ preventScroll: true });
  }, []);

  const canRegenerate = isLastAssistant && onRegenerate !== undefined;
  const regenerate = (): void => {
    if (!onRegenerate) return;
    // The button is about to go away with this row: if it (or nothing) had focus, the new reply takes it.
    const handOff = focusWithinOrLost(articleRef.current);
    if (onRegenerate(message.id) === "sent" && handOff) requestReplyFocus(Date.now());
  };

  let body: JSX.Element | null = null;
  if (showSource && !streaming && rawText.trim() !== "") {
    body = (
      <div className="msg-source" dir="auto" role="region" aria-label={t("message.source")} tabIndex={0}>
        {rawText}
      </div>
    );
  } else if (hasText) {
    body = (
      <div className="msg-body" dir="auto">
        <ErrorBoundary resetKeys={[message.id, message.text]} fallback={() => <RawText text={rawText} />}>
          <Markdown
            text={text}
            idPrefix={`${message.id}-`}
            citations={message.citations}
            knownFileNames={knownFileNames}
            onJumpToCitation={onJumpToCitation}
            streaming={streaming}
            truncated={isTruncatedReply(message)}
          />
        </ErrorBoundary>
      </div>
    );
  } else if (streaming && panelContent !== "panel") {
    body = <WaitingIndicator since={metrics?.startedAt ?? message.createdAt ?? Date.now()} />;
  } else if (emptyAnswer) {
    body = (
      <div className="msg-empty">
        <span className="msg-empty__text">{t("message.noAnswer")}</span>
        {finishTag ? <span className="msg-tag">{t(`common.finish.${finishTag}`)}</span> : null}
        {canRegenerate ? (
          <button type="button" className="msg-btn" onClick={regenerate} disabled={busy}>
            <RefreshCw size={14} aria-hidden="true" />
            <span>{t("common.regenerate")}</span>
          </button>
        ) : null}
      </div>
    );
  }

  // The callout and the empty state carry their own Regenerate; the footer does not repeat it.
  const footerRegenerate = canRegenerate && error === null && !emptyAnswer;
  // Without a thinking panel the metrics grid sits behind the info button.
  const showInfo = useMemo(
    () => !streaming && metrics !== undefined && panelContent !== "panel" && buildMetricRows(metrics, t, fmt).length > 0,
    [streaming, metrics, panelContent, t, fmt],
  );
  const hasActions = hasText || footerRegenerate || showInfo;
  const hasMeta = (finishTag !== undefined && !emptyAnswer) || durationMs !== undefined || modelLabel !== undefined || cited !== null;
  // Technical names (preset, server model id) keep their own direction inside a translated tooltip.
  const modelTitleName = modelLabel === undefined ? "" : metrics?.backend === "demo" ? modelLabel : isolate(modelLabel);

  const article = (
    <article
      ref={articleRef}
      className={cx(
        "msg-item",
        "msg-item--assistant",
        isLastAssistant && "msg-item--last",
        streaming ? "msg-item--streaming" : "msg-item--settled",
        density === "compact" && "msg-item--compact",
      )}
      data-message-id={message.id}
      aria-busy={streaming || undefined}
      tabIndex={focusTarget ? -1 : undefined}
    >
      <h3 className="sr-only">{t("message.author.assistant")}</h3>
      {panelContent !== "none" ? (
        <ErrorBoundary
          resetKeys={[message.id, message.text]}
          fallback={() => <RawText text={reasoningTextOf(steps) || message.thinking || ""} className="msg-raw--reasoning" />}
        >
          <ThinkingPanel
            messageId={message.id}
            activity={steps}
            thinking={message.thinking}
            live={streaming}
            answerVisible={answerVisible}
            answerPastFirstLine={answerVisible && isPastFirstLine(text)}
            metrics={metrics}
            onInspect={onInspect}
          />
        </ErrorBoundary>
      ) : null}
      {error ? <ErrorCallout view={error} onAction={canRegenerate ? regenerate : undefined} busy={busy} announce={announceError} /> : null}
      {body}
      {!streaming && hasText && message.evidence ? (
        <ErrorBoundary resetKeys={[message.id, message.evidence]} fallback={() => null}>
          <AnswerBasis evidence={message.evidence} onJumpToCitation={onJumpToCitation} />
        </ErrorBoundary>
      ) : null}
      {!streaming && dropped > 0 ? (
        <p className="msg-note">
          <Info size={13} aria-hidden="true" />
          <span>{t("message.historyDropped", { count: dropped })}</span>
        </p>
      ) : null}
      {!streaming && (hasActions || hasMeta) ? (
        <div className="msg-foot">
          {hasActions ? (
            <div className="msg-actions">
              {hasText ? (
                <IconButton
                  size="sm"
                  label={copied ? t("common.copied") : t("common.copy")}
                  icon={copied ? <Check size={14} /> : <Copy size={14} />}
                  onClick={() => void copy(normalizeModelMarkdown(rawText))}
                />
              ) : null}
              {footerRegenerate ? (
                <IconButton size="sm" label={t("common.regenerate")} icon={<RefreshCw size={14} />} disabled={busy} onClick={regenerate} />
              ) : null}
              {hasText ? (
                <IconButton
                  size="sm"
                  label={t("message.viewSource")}
                  icon={<Code size={14} />}
                  pressed={showSource}
                  onClick={() => setShowSource((on) => !on)}
                />
              ) : null}
              {showInfo && metrics ? (
                <Popover
                  label={t("message.details")}
                  trigger={(triggerProps) => <IconButton {...triggerProps} size="sm" label={t("message.details")} icon={<Info size={14} />} />}
                >
                  <MetricsGrid metrics={metrics} className="tp-metrics--popover" />
                </Popover>
              ) : null}
              <span className="sr-only" role="status">
                {copied ? t("common.copied") : ""}
              </span>
            </div>
          ) : null}
          {hasMeta ? (
            <div className="msg-meta-line">
              {finishTag !== undefined && !emptyAnswer ? <span className="msg-tag">{t(`common.finish.${finishTag}`)}</span> : null}
              {durationMs !== undefined ? (
                <span className="msg-meta-item" title={t("message.totalTime")}>
                  {fmt.duration(durationMs)}
                </span>
              ) : null}
              {modelLabel !== undefined ? (
                <span className="msg-meta-item" title={t("message.answeredBy", { model: modelTitleName })}>
                  {metrics?.backend === "demo" ? modelLabel : <Ltr>{modelLabel}</Ltr>}
                </span>
              ) : null}
              {cited ? (
                <span className={cx("msg-meta-item", "msg-cited", !cited.allSupported && "msg-cited--partial")} title={t("message.citedTitle", { supported: cited.supported, checked: cited.checked })}>
                  {cited.allSupported ? <Check size={13} aria-hidden="true" /> : <TriangleAlert size={13} aria-hidden="true" />}
                  <span>{t("message.cited", { supported: cited.supported, checked: cited.checked })}</span>
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </article>
  );

  if (!announces) return article;
  // Outside the article: it is aria-busy while the reply streams, which may hold back updates inside it.
  return (
    <>
      {article}
      <p className="msg-status sr-only" role="status">
        {status ? announcementText(status, t) : ""}
      </p>
    </>
  );
}

// ---------------------------------------------------------------------------
// Entry
// ---------------------------------------------------------------------------

function MessageItemImpl(props: MessageItemProps): JSX.Element {
  return props.message.role === "user" ? <UserMessage {...props} /> : <AssistantMessage {...props} />;
}

/** One chat message, user or assistant (memoised; see the module comment). */
export const MessageItem: MemoExoticComponent<(props: MessageItemProps) => JSX.Element> = memo(MessageItemImpl);
