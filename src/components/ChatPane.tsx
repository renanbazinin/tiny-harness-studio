import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type JSX,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Cpu,
  FlaskConical,
  MessageSquare,
  PackageOpen,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  SquarePen,
  Wrench,
} from "lucide-react";
import type { DocumentMeta, ToolStepRecord } from "../harness/types";
import { Auto, Ltr, useI18n } from "../i18n/I18nProvider";
import type { MessageKey } from "../i18n/translate";
import { isModalOpen } from "../lib/modal";
import { usePointerCoarse } from "../lib/useMediaQuery";
import type { ChatUiMessage, ModelBackendTab } from "../state/types";
import type { CitationJumpTarget } from "./markdown/Markdown";
import { MessageItem, type MessageItemProps } from "./message/MessageItem";
import { composerKeyAction, fieldDir, isolate } from "./shell/logic";
import { useRunChangeFocus } from "./shell/runChangeFocus";
import { escapeStopsReply } from "./chatPaneLogic";
import { ErrorBoundary } from "./ErrorBoundary";
import { safeJsonStringify } from "./eventTraceLogic";
import { focusIsLost, useFocusDeparture } from "./model/modelHooks";

export type { ChatUiMessage };

export type ChatPaneProps = {
  messages: ChatUiMessage[];
  /** Files of this chat (what the next message sends). */
  documents: DocumentMeta[];
  /** Model of the current backend, shown in the header and compared with each reply's model. */
  modelLabel: string;
  backendTab?: ModelBackendTab;
  bypassHarness: boolean;
  /** A reply is generating (in this chat, or in another one when `runningElsewhere` is set). */
  isRunning: boolean;
  inputText: string;
  onChangeInput: (val: string) => void;
  onSend: (promptOverride?: string) => void;
  onStop: () => void;
  /** Start a new chat. */
  onClearChat: () => void;
  onLoadSamples: () => void;
  onJumpToCitation: (target: CitationJumpTarget) => void;
  /** Prompt waiting for the model to finish loading (null / undefined = nothing queued). */
  queuedText?: string | null;
  /** Short model name shown in the queued-send chip. */
  queuedModelLabel?: string;
  /** Cancel the queued send (the text goes back to the composer). */
  onCancelQueued?: () => void;
  /** Conversation title; "" or undefined shows "New chat". */
  title?: string;
  /** Another chat is generating: no Stop here, sending waits ("Answering in “{title}” · View"). */
  runningElsewhere?: { title: string; onView: () => void } | null;
  /** Inline threshold in tokens, for the empty state. */
  inlineThreshold?: number;
  /** Opens the model picker (demo banner). */
  onOpenModelPicker?: () => void;
  /** Their result (sent, queued, needs a model…) reaches the message: an edit that was not sent stays open. */
  onRegenerate?: MessageItemProps["onRegenerate"];
  onEditAndResend?: MessageItemProps["onEditAndResend"];
  /** "Inspect in Nerd Mode" from a message's reasoning panel. */
  onInspect?: () => void;
  /**
   * Rendered above the composer (the model bar). A function receives the bar's `onFocusLost`: the
   * bar went away with focus in it (a model became ready), and focus continues in the composer
   * (see refocus) instead of dropping to <body>.
   */
  modelBar?: ReactNode | ((onFocusLost: () => void) => ReactNode);
  /** For the view (Nerd Mode): place focus that went down outside this column, see ChatPaneHandle. */
  handleRef?: Ref<ChatPaneHandle>;
};

export type ChatPaneHandle = {
  /**
   * Focus went down with something outside this column (a toast, the control that opened the model
   * picker): continue in the composer, as after Stop (touch screens: Send, else the composer group).
   * Only while focus is lost (on <body>) and no dialog is open.
   */
  placeLostFocus: () => void;
};

/** Distance from the bottom (px) that still counts as "following the reply". */
const STICK_DISTANCE = 80;

const SAMPLE_STARTERS: ReadonlyArray<{ file: string; keys: readonly MessageKey[] }> = [
  { file: "prod-outage.log", keys: ["nerd.starter.outage", "nerd.starter.errorCount"] },
  { file: "sales-2026.csv", keys: ["nerd.starter.sales"] },
  { file: "architecture-handbook.md", keys: ["nerd.starter.handbook"] },
  { file: "tiny-note.txt", keys: ["nerd.starter.note"] },
];

/** Nerd details under a reply: harness / raw badge, savings, tokens sent and the tool calls. */
const NerdStrip = memo(function NerdStrip({ message }: { message: ChatUiMessage }): JSX.Element | null {
  const { t, fmt } = useI18n();
  // Open tool call by position (step ids repeat when a call is deduped or repaired).
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const steps: readonly ToolStepRecord[] = Array.isArray(message.toolSteps) ? message.toolSteps : [];
  const showSavings =
    typeof message.savingsPercent === "number" &&
    Number.isFinite(message.savingsPercent) &&
    typeof message.rawDocumentsTokens === "number" &&
    message.rawDocumentsTokens > 0;
  const showSent = typeof message.finalSentTokens === "number" && Number.isFinite(message.finalSentTokens) && message.finalSentTokens > 0;
  if (message.bypassed === undefined && !showSavings && !showSent && steps.length === 0) return null;
  const active = openIndex === null ? undefined : steps[openIndex];

  return (
    <div className="nerd-strip">
      {message.bypassed !== undefined || showSavings || showSent ? (
        <div className="nerd-strip__badges">
          {message.bypassed !== undefined ? (
            <span className={`badge ${message.bypassed ? "badge-rose" : "badge-emerald"}`}>
              {message.bypassed ? <ShieldAlert size={12} aria-hidden /> : <ShieldCheck size={12} aria-hidden />}
              {message.bypassed ? t("nerd.chat.harnessOff") : t("nerd.strip.harness")}
            </span>
          ) : null}
          {showSavings ? (
            <span className="badge badge-cyan">{t("nerd.strip.saved", { percent: fmt.percent((message.savingsPercent ?? 0) / 100, 1) })}</span>
          ) : null}
          {showSent ? <span className="badge badge-muted">{t("nerd.strip.sent", { count: message.finalSentTokens ?? 0 })}</span> : null}
        </div>
      ) : null}
      {steps.length > 0 ? (
        <div className="nerd-strip__tools" role="group" aria-label={t("common.toolCalls", { count: steps.length })}>
          {steps.map((step, index) => {
            const isOpen = openIndex === index;
            return (
              <button
                key={index}
                type="button"
                className="tool-pill"
                aria-expanded={isOpen}
                onClick={() => setOpenIndex(isOpen ? null : index)}
              >
                {isOpen ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden className="flip-rtl" />}
                <Wrench size={12} aria-hidden className={step.error ? "nerd-tone-rose" : "nerd-tone-cyan"} />
                <code>{step.name}</code>
                <span className="nerd-muted">{fmt.duration(step.durationMs)}</span>
              </button>
            );
          })}
        </div>
      ) : null}
      {active ? (
        <div className="nerd-strip__detail">
          <p className="nerd-strip__describe">
            <span dir="auto">{active.describe || active.summary}</span>
            <span className="nerd-muted"> · {t("common.tokens", { count: active.resultTokens })}</span>
          </p>
          <div className="nerd-label">{t("nerd.flow.args")}</div>
          <pre className="nerd-code" dir="ltr">
            {safeJsonStringify(active.args, 2)}
          </pre>
          <div className="nerd-label">{active.error ? t("nerd.flow.error") : t("nerd.flow.result")}</div>
          <pre className="nerd-code" dir="ltr">
            {active.error ? active.error : safeJsonStringify(active.result ?? { summary: active.summary }, 2)}
          </pre>
        </div>
      ) : null}
    </div>
  );
});

/**
 * The Nerd Mode chat column: messages (shared MessageItem, compact) with harness details under each
 * reply, starter prompts for the attached files, and the composer.
 */
export function ChatPane({
  messages,
  documents,
  modelLabel,
  backendTab,
  bypassHarness,
  isRunning,
  inputText,
  onChangeInput,
  onSend,
  onStop,
  onClearChat,
  onLoadSamples,
  onJumpToCitation,
  queuedText,
  queuedModelLabel,
  onCancelQueued,
  title,
  runningElsewhere,
  inlineThreshold,
  onOpenModelPicker,
  onRegenerate,
  onEditAndResend,
  onInspect,
  modelBar,
  handleRef,
}: ChatPaneProps): JSX.Element {
  const { t, rich, dir } = useI18n();
  const coarsePointer = usePointerCoarse();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const sendRef = useRef<HTMLButtonElement | null>(null);
  const stickRef = useRef(true);
  const [atBottom, setAtBottom] = useState(true);

  const generatingHere = isRunning && !runningElsewhere;
  const lastMessage = messages[messages.length - 1];

  let lastAssistantId: string | undefined;
  for (const message of messages) if (message.role === "assistant") lastAssistantId = message.id;

  const knownFileNames = useMemo(() => documents.map((d) => d.name), [documents]);

  const starters = useMemo(() => {
    // In a Hebrew or Arabic sentence the file name is isolated (FSI…PDI), as in the chat view's
    // suggestion chips, so names like "2026-03-01.log" or "(old) data.csv" keep their order.
    const file = (name: string): string => (dir === "rtl" ? isolate(name) : name);
    const names = new Set(documents.map((d) => d.name));
    const out: string[] = [];
    for (const sample of SAMPLE_STARTERS) {
      if (names.has(sample.file)) for (const key of sample.keys) out.push(t(key, { file: file(sample.file) }));
    }
    if (out.length === 0) {
      for (const doc of documents.slice(0, 4)) {
        const key: MessageKey = doc.format === "csv" ? "nerd.starter.csv" : doc.format === "log" ? "nerd.starter.log" : "nerd.starter.generic";
        out.push(t(key, { file: file(doc.name) }));
      }
    }
    return out;
  }, [documents, t, dir]);

  // Follow the reply while the user stays near the bottom.
  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_DISTANCE;
    stickRef.current = near;
    setAtBottom(near);
  }, []);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages, lastMessage?.text, lastMessage?.thinking]);

  const jumpToLatest = (): void => {
    const el = scrollRef.current;
    if (!el) return;
    stickRef.current = true;
    setAtBottom(true);
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: el.scrollHeight, behavior: reduce ? "auto" : "smooth" });
  };

  // Spec §3.3: Esc stops this chat's reply (see escapeStopsReply).
  useEffect(() => {
    if (!generatingHere) return;
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      const focused = document.activeElement;
      const focusInColumn = !focused || focused === document.body || Boolean(rootRef.current?.contains(focused));
      const stops = escapeStopsReply({
        key: event.key,
        defaultPrevented: event.defaultPrevented,
        modalOpen: isModalOpen(),
        focusInColumn,
        modified: event.shiftKey || event.ctrlKey || event.altKey || event.metaKey,
        composing: event.isComposing,
      });
      if (!stops) return;
      event.preventDefault();
      onStop();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [generatingHere, onStop]);

  /**
   * Keep keyboard focus in the composer when the control that had it goes away: Stop turning back
   * into Send, or a note's Cancel / View. Fine pointers: the text box. Touch screens: not the text
   * box (that would open the on-screen keyboard) and not <body> either, but Send, or the composer
   * itself (a group with tabIndex -1) while Send is disabled, as the chat view's composer does
   * with its attach button.
   */
  const refocus = useCallback((): void => {
    if (!coarsePointer) {
      inputRef.current?.focus({ preventScroll: true });
      return;
    }
    const send = sendRef.current;
    if (send && !send.disabled) send.focus({ preventScroll: true });
    else composerRef.current?.focus({ preventScroll: true });
  }, [coarsePointer]);

  // Stop and Send are the same button. When this chat's reply ends while it has focus (a keyboard
  // user on Stop), it turns into Send: disabled for an empty box, or a Send that a late Enter would
  // press. Focus goes to the text box instead (on touch screens, see refocus).
  const actionFocused = useRef(false);
  const onActionFocus = (): void => {
    actionFocused.current = true;
  };
  const onActionBlur = (event: FocusEvent<HTMLButtonElement>): void => {
    // A focused button that becomes disabled loses focus without the user moving it.
    if (!event.currentTarget.disabled) actionFocused.current = false;
  };
  const wasGenerating = useRef(generatingHere);
  useLayoutEffect(() => {
    const was = wasGenerating.current;
    wasGenerating.current = generatingHere;
    if (!was || generatingHere || !actionFocused.current) return;
    actionFocused.current = false;
    refocus();
  }, [generatingHere, refocus]);

  // The notes unmount after Cancel / View, taking the focused button with them. Focus moves once
  // the composer shows the result: Cancel puts the queued text back (Send may be enabled by then),
  // View opens the chat that is answering (Stop instead of Send).
  const [refocusRequest, setRefocusRequest] = useState(0);
  const handledRefocus = useRef(refocusRequest);
  useLayoutEffect(() => {
    if (refocusRequest === handledRefocus.current) return;
    handledRefocus.current = refocusRequest;
    refocus();
  }, [refocusRequest, refocus]);
  const cancelQueued = (): void => {
    onCancelQueued?.();
    setRefocusRequest((n) => n + 1);
  };
  const viewRunningChat = (): void => {
    runningElsewhere?.onView();
    setRefocusRequest((n) => n + 1);
  };

  // The model bar went away with focus in it (the load ended with focus on its progress or Cancel):
  // continue in the composer, as after Stop. Only while nothing has focus and no dialog is open.
  const placeLostFocus = useCallback((): void => {
    if (!focusIsLost() || isModalOpen()) return;
    refocus();
  }, [refocus]);
  const bar = typeof modelBar === "function" ? modelBar(placeLostFocus) : modelBar;
  useImperativeHandle(handleRef, () => ({ placeLostFocus }), [placeLostFocus]);

  // A reply starts (here, or in another chat) or ends and takes the control that had focus with it:
  // a starter prompt (disabled meanwhile, or gone with the empty chat once it sent), a message's
  // Edit or Regenerate, an error's Retry; the "answering in another chat" note's View (gone when
  // that reply ends). Focus continues in the composer, as after Stop.
  const runChange = useRunChangeFocus(isRunning, placeLostFocus);

  // "Load sample files" goes away once the files are in the chat (the starters take its place):
  // focus that went down with it moves to the first starter, else the composer, unless something
  // has taken focus since.
  const samples = useFocusDeparture();
  useEffect(() => {
    if (!samples.focusWentDown.current) return;
    samples.focusWentDown.current = false;
    if (!focusIsLost() || isModalOpen()) return;
    const starter = rootRef.current?.querySelector<HTMLElement>(".nerd-starter:not(:disabled)");
    if (starter) starter.focus();
    else refocus();
  });

  const draftEmpty = inputText.trim() === "";
  const canSend = !draftEmpty && !isRunning;
  const submit = (): void => {
    if (canSend) onSend();
  };

  // Same keys as the chat view's composer (spec §6.1): Enter sends, Shift+Enter is a newline;
  // on touch screens Enter is a newline and Ctrl/Cmd+Enter sends; never during IME composition.
  const onComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    const action = composerKeyAction(
      {
        key: event.key,
        shiftKey: event.shiftKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        isComposing: event.nativeEvent.isComposing,
        keyCode: event.nativeEvent.keyCode,
      },
      { coarsePointer },
    );
    if (action !== "send") return;
    event.preventDefault();
    submit();
  };

  const header = (
    <header className="nerd-chat__head">
      <h2 className="nerd-chat__title" dir="auto">
        {title && title.trim() !== "" ? title : t("common.newChat")}
      </h2>
      <span className={`badge ${bypassHarness ? "badge-rose" : "badge-emerald"}`}>
        {bypassHarness ? <ShieldAlert size={12} aria-hidden /> : <ShieldCheck size={12} aria-hidden />}
        {bypassHarness ? t("nerd.chat.harnessOff") : t("nerd.chat.harnessOn")}
      </span>
      <span className="badge badge-muted nerd-chat__model" title={modelLabel}>
        <Cpu size={12} aria-hidden />
        <bdi dir="auto">{modelLabel}</bdi>
      </span>
      <span className="nerd-spacer" />
      {messages.length > 0 ? (
        <button type="button" className="btn btn-sm btn-ghost" onClick={onClearChat}>
          <SquarePen size={14} aria-hidden /> {t("common.newChat")}
        </button>
      ) : null}
    </header>
  );

  const empty = (
    <div className="nerd-chat__empty">
      <div className="nerd-chat__empty-icon" aria-hidden>
        <MessageSquare size={18} />
      </div>
      <h3 className="nerd-chat__empty-title">{t("nerd.chat.emptyTitle")}</h3>
      <p className="nerd-chat__empty-body">{t("nerd.chat.emptyBody", { count: inlineThreshold ?? 5000 })}</p>
      {documents.length === 0 ? (
        <>
          <p className="nerd-muted">{t("nerd.chat.emptyNoFiles")}</p>
          {/* aria-disabled, not disabled, while a reply runs (in another chat): it keeps focus. */}
          <button
            ref={samples.ref}
            type="button"
            className="btn btn-primary"
            aria-disabled={isRunning || undefined}
            onClick={() => {
              if (!isRunning) onLoadSamples();
            }}
          >
            <PackageOpen size={14} aria-hidden /> {t("nerd.files.loadSamples")}
          </button>
        </>
      ) : starters.length > 0 ? (
        <>
          <p className="nerd-muted">{t("nerd.chat.emptyWithFiles")}</p>
          <ul className="nerd-starters" aria-label={t("nerd.chat.starters")}>
            {starters.map((prompt) => (
              <li key={prompt}>
                <button type="button" className="nerd-starter" dir="auto" disabled={isRunning} onClick={() => onSend(prompt)}>
                  <Sparkles size={14} aria-hidden />
                  <span>{prompt}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );

  return (
    <div className="nerd-chat" ref={rootRef} onFocus={runChange.onFocus} onBlur={runChange.onBlur}>
      {header}
      {backendTab === "demo" ? (
        <div className="nerd-banner" role="note">
          <FlaskConical size={14} aria-hidden />
          <span>{t("nerd.chat.demoBanner")}</span>
          {onOpenModelPicker ? (
            <button type="button" className="btn btn-sm" onClick={onOpenModelPicker}>
              {t("nerd.chat.loadRealModel")}
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="nerd-chat__body">
        <div className="nerd-chat__scroll" ref={scrollRef} onScroll={onScroll}>
          {messages.length === 0 ? (
            empty
          ) : (
            <ol className="nerd-chat__list" aria-label={t("nerd.chat.messages")}>
              {messages.map((message, index) => (
                <li key={message.id} className={`nerd-chat__item nerd-chat__item--${message.role}`}>
                  <ErrorBoundary resetKeys={[message.id, message.text]}>
                    <MessageItem
                      message={message}
                      isLastAssistant={message.id === lastAssistantId}
                      busy={isRunning}
                      currentModelLabel={modelLabel}
                      density="compact"
                      knownFileNames={knownFileNames}
                      onJumpToCitation={onJumpToCitation}
                      onRegenerate={onRegenerate}
                      onEditAndResend={onEditAndResend}
                      onInspect={onInspect}
                      hasLaterMessages={message.role === "user" ? index < messages.length - 1 : undefined}
                    />
                    {message.role === "assistant" ? <NerdStrip message={message} /> : null}
                  </ErrorBoundary>
                </li>
              ))}
            </ol>
          )}
        </div>
        {!atBottom && messages.length > 0 ? (
          <button type="button" className="nerd-chat__jump btn btn-sm" onClick={jumpToLatest}>
            <ArrowDown size={14} aria-hidden /> {t("nerd.chat.jumpToLatest")}
          </button>
        ) : null}
      </div>

      {bar ? <div className="nerd-chat__modelbar">{bar}</div> : null}

      {/* Focusable from script only: on touch screens focus lands here when Send cannot take it. */}
      <div className="nerd-composer" ref={composerRef} role="group" aria-label={t("nerd.chat.composer")} tabIndex={-1}>
        {queuedText ? (
          <div className="nerd-composer__note" title={queuedText}>
            <span>{rich("app.queue.waiting", { model: <Ltr>{queuedModelLabel ?? ""}</Ltr> })}</span>
            {onCancelQueued ? (
              <button type="button" className="btn btn-sm btn-ghost" onClick={cancelQueued}>
                {t("common.cancel")}
              </button>
            ) : null}
          </div>
        ) : null}
        {runningElsewhere ? (
          <div className="nerd-composer__note">
            <span>{rich("nerd.chat.runningElsewhere", { title: <Auto>{runningElsewhere.title || t("common.newChat")}</Auto> })}</span>
            <button type="button" className="btn btn-sm btn-ghost" onClick={viewRunningChat}>
              {t("nerd.chat.view")}
            </button>
          </div>
        ) : null}
        <div className="nerd-composer__box">
          <textarea
            ref={inputRef}
            className="nerd-composer__input"
            // An empty dir="auto" field is left-to-right: the he/ar placeholder would sit on the left.
            dir={fieldDir(inputText, dir)}
            rows={2}
            aria-label={t("nerd.chat.inputLabel")}
            placeholder={documents.length === 0 ? t("nerd.chat.placeholder") : t("nerd.chat.placeholderFiles")}
            value={inputText}
            onChange={(e) => onChangeInput(e.target.value)}
            onKeyDown={onComposerKeyDown}
          />
          {generatingHere ? (
            <button
              type="button"
              className="btn nerd-composer__send"
              onClick={onStop}
              aria-keyshortcuts="Escape"
              onFocus={onActionFocus}
              onBlur={onActionBlur}
            >
              <Square size={14} aria-hidden /> {t("common.stop")}
            </button>
          ) : (
            // Disabled for an empty box; aria-disabled while another chat answers, so a Send that had
            // focus keeps it (the note above says why it waits).
            <button
              ref={sendRef}
              type="button"
              className="btn btn-primary nerd-composer__send"
              disabled={draftEmpty}
              aria-disabled={!draftEmpty && isRunning ? true : undefined}
              onClick={submit}
              onFocus={onActionFocus}
              onBlur={onActionBlur}
            >
              <ArrowUp size={14} aria-hidden /> {t("common.send")}
            </button>
          )}
        </div>
        {coarsePointer ? null : (
          <p className="nerd-composer__hint">
            {rich("nerd.chat.hint", { enter: <kbd>Enter</kbd>, newline: <kbd>Shift+Enter</kbd> })}
          </p>
        )}
        {/* Announcements for the notes above: this region is always mounted, so a note that appears
            is read; the visible notes themselves are not live regions. */}
        <div className="sr-only" role="status" aria-live="polite">
          {queuedText ? <p>{t("app.queue.waiting", { model: queuedModelLabel ?? "" })}</p> : null}
          {runningElsewhere ? (
            <p>{t("nerd.chat.runningElsewhere", { title: runningElsewhere.title || t("common.newChat") })}</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
