/**
 * Message composer (spec §6.1, §6.2, §3.2, [ux#7], [ux#9], [ux#10], [ux#13]).
 *
 * - Autosizing textarea (1–10 rows); its direction follows the typed text and is the UI direction
 *   while there is none (so he/ar placeholders read right to left); Enter sends on fine pointers, Shift+Enter is a
 *   newline, touch keyboards insert a newline (Ctrl/Cmd+Enter sends); Enter during IME composition
 *   never sends. The draft is per chat (the hook keeps it).
 * - "+" attach menu; file chips with size and a "Sent in full" / "Searched with tools" tooltip; a
 *   paste over 4,000 characters offers "Attach as a file instead".
 * - Think toggle only for models that can reason; Send ↔ Stop (Stop only for a reply in this chat).
 * - Send results: queued → "Sends when … is ready · Cancel" chip; needs-model → the model bar /
 *   launcher gets focus (ChatView) and the message waits ("this message sends as soon as it's
 *   ready"); busy → "Answering in “…” · View", Send disabled, no Stop. Enter with no model at all
 *   starts the last-used model when it is already downloaded.
 * - Hint under the box: where messages go, the Enter keys (fine pointers) and the context meter.
 * - Notices are announced through one live region that is always mounted (a status region that is
 *   inserted together with its text is often not read). When a control that has focus goes away
 *   (Cancel, a removed file chip, Stop turning back into Send) focus stays in the composer.
 */
import { ArrowUp, ClipboardPaste, Clock, FileText, Lightbulb, Square, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type FocusEvent,
  type JSX,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { getWebLlmPreset } from "../../adapters";
import { estimateTokens } from "../../harness/tokens";
import type { StudioState } from "../../hooks/useStudioState";
import { Auto, Ltr, useI18n } from "../../i18n";
import { buildHistory } from "../../state/history";
import { IconButton, Spinner } from "../ui";
import { useIsoLayoutEffect } from "../ui/utils";
import { AttachMenu } from "./AttachMenu";
import {
  autoSendDecision,
  backendHint,
  chatKeyOf,
  composerKeyAction,
  composerPlaceholder,
  contextLevel,
  contextUsage,
  contextWindowTokens,
  documentPromptTokens,
  fieldDir,
  focusIndexAfterRemoval,
  hasAllSamples,
  isLongPaste,
  isolate,
  normalizeNewlines,
  pastedFileName,
  queuedModelName,
  quickStartPresetId,
  removePastedText,
  sendCommitted,
  shouldArmAutoSend,
  showContextMeter,
  type ArmedSend,
  type BackendHint,
  type RunPlace,
} from "./logic";
import type { PushToast } from "./Toasts";
import "./shell.css";
import "./Composer.css";

const MAX_ROWS = 10;

/** Keyboard shortcut that focuses the message box (handled globally by ChatView). */
export const FOCUS_COMPOSER_SHORTCUT = "Shift+Escape";

/** Grow the textarea with its content up to MAX_ROWS lines, then scroll inside. */
function autosize(el: HTMLTextAreaElement | null): void {
  if (!el) return;
  const style = window.getComputedStyle(el);
  const line = Number.parseFloat(style.lineHeight) || 22;
  const padding = (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0);
  const border = (Number.parseFloat(style.borderTopWidth) || 0) + (Number.parseFloat(style.borderBottomWidth) || 0);
  const max = line * MAX_ROWS + padding + border;
  el.style.height = "auto";
  const wanted = el.scrollHeight + border;
  el.style.height = `${Math.min(wanted, max)}px`;
  el.style.overflowY = wanted > max ? "auto" : "hidden";
}

export type ComposerProps = {
  studio: StudioState;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  /** DOM id of the text box (the "Skip to message box" link points at it). */
  inputId?: string;
  place: RunPlace;
  coarsePointer: boolean;
  /** Open the file picker. */
  onUploadFiles: () => void;
  /** Files pasted into the box (screenshots or copied files). */
  onFiles: (files: File[]) => void;
  onPasteText: () => void;
  onOpenLibrary: () => void;
  onLoadSamples: () => void;
  onToast: PushToast;
};

function HintText({ hint }: { hint: BackendHint }): ReactNode {
  const { t, rich } = useI18n();
  switch (hint.kind) {
    case "device":
      return t("composer.hint.device");
    case "demo":
      return t("composer.hint.demo");
    case "local":
      return rich("composer.hint.local", { host: <Ltr>{hint.host}</Ltr> });
    case "remote":
      return rich("composer.hint.remote", { host: <Ltr>{hint.host}</Ltr> });
  }
}

/** Small ring that fills with the share of the context window in use. */
function ContextRing({ fraction, label }: { fraction: number; label: string }): JSX.Element {
  const radius = 6;
  const circumference = 2 * Math.PI * radius;
  const shown = Math.min(1, Math.max(0, fraction));
  return (
    <span className={`cv-ctx cv-ctx--${contextLevel(fraction)}`} role="img" aria-label={label} title={label}>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r={radius} className="cv-ctx__track" />
        <circle
          cx="8"
          cy="8"
          r={radius}
          className="cv-ctx__arc"
          strokeDasharray={`${circumference * shown} ${circumference}`}
          transform="rotate(-90 8 8)"
        />
      </svg>
    </span>
  );
}

export function Composer({
  studio,
  inputRef,
  inputId,
  place,
  coarsePointer,
  onUploadFiles,
  onFiles,
  onPasteText,
  onOpenLibrary,
  onLoadSamples,
  onToast,
}: ComposerProps): JSX.Element {
  const { t, rich, fmt, dir } = useI18n();
  const hintId = useId();
  const {
    inputText,
    setInputText,
    handleSend,
    modelStatus,
    backendTab,
    chatDocuments,
    livePlan,
    queuedPrompt,
    activeConversationId,
  } = studio;
  const chatKey = chatKeyOf(activeConversationId);
  const [armed, setArmed] = useState<ArmedSend | null>(null);
  const [pasteOffer, setPasteOffer] = useState<{ text: string; chatKey: string } | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const filesRef = useRef<HTMLUListElement | null>(null);

  // Send when ready: a message typed with no model goes out once a model starts (spec §6.2).
  useEffect(() => {
    if (!armed) return;
    const decision = autoSendDecision({ armed, chatKey, inputText, modelStatus, place });
    if (decision === "wait") return;
    setArmed(null);
    if (decision === "send") handleSend();
  }, [armed, chatKey, inputText, modelStatus, place, handleSend]);

  /**
   * Keep keyboard focus in the composer when the control that had it goes away (a notice's Cancel,
   * a removed file chip, Stop turning back into Send). Touch screens get the attach button instead
   * of the text box, so the on-screen keyboard does not pop up.
   */
  const refocus = useCallback((): void => {
    if (!coarsePointer) {
      inputRef.current?.focus({ preventScroll: true });
      return;
    }
    formRef.current?.querySelector<HTMLElement>(".cv-composer__attach")?.focus({ preventScroll: true });
  }, [coarsePointer, inputRef]);

  // Stop and Send are the same button. When the reply ends while it has focus (a keyboard user on
  // Stop), it turns into Send — disabled for an empty box, or a Send that a late Enter would press.
  const actionFocused = useRef(false);
  const onActionFocus = (): void => {
    actionFocused.current = true;
  };
  const onActionBlur = (event: FocusEvent<HTMLButtonElement>): void => {
    // A focused button that becomes disabled loses focus without the user moving it.
    if (!event.currentTarget.disabled) actionFocused.current = false;
  };
  const wasAnswering = useRef(place === "here");
  useIsoLayoutEffect(() => {
    const was = wasAnswering.current;
    wasAnswering.current = place === "here";
    if (!was || place === "here" || !actionFocused.current) return;
    actionFocused.current = false;
    refocus();
  }, [place, refocus]);

  // A removed file chip hands focus to the chip that took its place (else the previous one, else
  // the composer), instead of dropping it to <body>.
  const chipFocus = useRef<{ id: string; index: number } | null>(null);
  const removeFile = (id: string, index: number): void => {
    chipFocus.current = { id, index };
    studio.detachDocument(id);
  };
  useIsoLayoutEffect(() => {
    const pending = chipFocus.current;
    if (!pending) return;
    chipFocus.current = null;
    // Still attached: nothing was removed (no focus change).
    if (chatDocuments.some((doc) => doc.id === pending.id)) return;
    const buttons = Array.from(filesRef.current?.querySelectorAll<HTMLButtonElement>(".cv-file__remove") ?? []);
    const next = focusIndexAfterRemoval(pending.index, buttons.length);
    const target = next === null ? undefined : buttons[next];
    if (target) target.focus({ preventScroll: true });
    else refocus();
  });

  useIsoLayoutEffect(() => {
    autosize(inputRef.current);
  }, [inputText, inputRef]);

  useEffect(() => {
    const onResize = (): void => autosize(inputRef.current);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [inputRef]);

  const quickStart = quickStartPresetId({
    backendTab,
    modelStatus,
    lastLoadedPresetId: studio.lastLoadedPresetId,
    cachedModels: studio.cachedModels,
    lastLoadCrashed: studio.lastLoadCrashed,
    webGpuSupported: studio.webGpuSupport?.supported === true,
    otherTabLoading: studio.otherTabLoading !== null,
  });

  const send = (): void => {
    if (place === "elsewhere") return;
    const text = inputText;
    if (!text.trim()) return;
    const result = quickStart ? studio.queueSendAndLoad(quickStart) : handleSend();
    if (sendCommitted(result)) {
      setArmed(null);
      setPasteOffer(null);
    } else if (shouldArmAutoSend(result)) {
      setArmed({ text, chatKey });
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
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
    send();
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>): void => {
    const data = event.clipboardData;
    const text = data.getData("text/plain");
    const files = Array.from(data.files ?? []);
    if (!text && files.length > 0) {
      event.preventDefault();
      onFiles(files);
      return;
    }
    if (isLongPaste(text)) setPasteOffer({ text: normalizeNewlines(text), chatKey });
  };

  const offer =
    pasteOffer && pasteOffer.chatKey === chatKey && inputText.includes(pasteOffer.text) ? pasteOffer : null;
  const attachPasteAsFile = async (): Promise<void> => {
    if (!offer) return;
    const { text } = offer;
    setPasteOffer(null);
    refocus();
    try {
      await studio.handlePasteDocument(pastedFileName(new Date()), text);
      setInputText((prev) => removePastedText(prev, text) ?? prev);
    } catch {
      onToast("error", "chat.toast.pasteFailed");
    }
  };
  const dismissPasteOffer = (): void => {
    setPasteOffer(null);
    refocus();
  };
  const cancelArmed = (): void => {
    setArmed(null);
    refocus();
  };
  const cancelQueued = (): void => {
    studio.cancelQueuedSend();
    refocus();
  };
  const viewRunningChat = (): void => {
    if (studio.runningConversationId) studio.selectConversation(studio.runningConversationId);
    refocus();
  };

  const armedVisible = armed !== null && armed.chatKey === chatKey && inputText.trim() === armed.text.trim();

  // File chips: where each file goes in the prompt (from the plan), without INLINE / CARD jargon.
  const placement = useMemo(() => {
    const map = new Map<string, "inline" | "searchable">();
    if (livePlan) {
      for (const doc of livePlan.inline) map.set(doc.id, "inline");
      for (const doc of livePlan.searchable) map.set(doc.id, "searchable");
    }
    return map;
  }, [livePlan]);

  const queued = queuedPrompt && queuedPrompt.conversationId === activeConversationId ? queuedPrompt : null;
  const queuedName = queued
    ? queuedModelName({
        queuedPresetId: queued.presetId,
        pillPresetId: studio.pillPresetId,
        fallback: studio.modelShortLabel,
        shortNameOf: (id) => getWebLlmPreset(id)?.shortName,
      })
    : "";

  const runningTitle =
    place === "elsewhere"
      ? studio.conversationSummaries.find((summary) => summary.id === studio.runningConversationId)?.title ||
        t("common.newChat")
      : "";

  // Context meter (estimated): history that will be sent + the chat's files + the draft.
  const meterPresetId = studio.pillPresetId ?? studio.lastLoadedPresetId;
  const preset = meterPresetId ? getWebLlmPreset(meterPresetId) : undefined;
  const contextTokens = contextWindowTokens({
    backendTab,
    configuredTokens: studio.config.contextTokens,
    presetTokens: preset?.contextTokens,
  });
  const settled = place !== "here" && backendTab !== "demo";
  const history = useMemo(
    () => (settled ? buildHistory(studio.messages, { contextTokens }) : null),
    [settled, studio.messages, contextTokens],
  );
  const documentTokens = useMemo(() => documentPromptTokens(livePlan), [livePlan]);
  const inputTokens = useMemo(() => estimateTokens(inputText), [inputText]);
  const usage = history
    ? contextUsage({
        historyTokens: history.tokens,
        droppedPairs: history.droppedPairs,
        documentTokens,
        inputTokens,
        contextTokens,
      })
    : null;
  const meterShown = usage !== null && showContextMeter(usage);

  const placeholder = composerPlaceholder({ backendTab, modelStatus, modelName: isolate(studio.modelShortLabel) });
  const hint = backendHint(backendTab, studio.openAiConfig.baseUrl);
  const draftEmpty = inputText.trim() === "";
  const hasChips = queued !== null || offer !== null || chatDocuments.length > 0;
  const samplesAttached = hasAllSamples(studio.chatDocumentIds);

  return (
    <div className="cv-composer-wrap">
      {place === "elsewhere" ? (
        <div className="cv-notice">
          <Spinner size={14} label="" />
          <span className="cv-notice__text">{rich("composer.busy", { title: <Auto>{runningTitle}</Auto> })}</span>
          <button type="button" className="cv-link" onClick={viewRunningChat}>
            {t("composer.busyView")}
          </button>
        </div>
      ) : null}
      {armedVisible ? (
        <div className="cv-notice">
          <Clock size={14} aria-hidden="true" />
          <span className="cv-notice__text">{t("composer.armed")}</span>
          <button type="button" className="cv-link" onClick={cancelArmed}>
            {t("common.cancel")}
          </button>
        </div>
      ) : null}

      <form
        ref={formRef}
        className="cv-composer"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        {hasChips ? (
          <div className="cv-composer__chips">
            {queued ? (
              <div className="cv-queued">
                <Clock size={14} className="cv-queued__icon" aria-hidden="true" />
                <span className="cv-queued__label">{rich("app.queue.waiting", { model: <Ltr>{queuedName}</Ltr> })}</span>
                <span className="cv-queued__text" dir="auto" title={queued.text}>
                  {queued.text}
                </span>
                <button type="button" className="cv-link" onClick={cancelQueued}>
                  {t("common.cancel")}
                </button>
              </div>
            ) : null}
            {offer ? (
              <div className="cv-offer">
                <ClipboardPaste size={14} className="cv-offer__icon" aria-hidden="true" />
                <span className="cv-offer__text">{t("composer.paste.notice", { count: offer.text.length })}</span>
                <button type="button" className="cv-link" onClick={() => void attachPasteAsFile()}>
                  {t("composer.paste.asFile")}
                </button>
                <IconButton size="sm" label={t("common.close")} icon={<X size={14} />} onClick={dismissPasteOffer} />
              </div>
            ) : null}
            {chatDocuments.length > 0 ? (
              <ul ref={filesRef} className="cv-files" aria-label={t("composer.files")}>
                {chatDocuments.map((doc, index) => {
                  const where = placement.get(doc.id);
                  const whereText =
                    where === "inline" ? t("composer.file.inline") : where === "searchable" ? t("composer.file.searchable") : "";
                  return (
                    <li key={doc.id} className="cv-file" title={whereText || undefined}>
                      <FileText size={14} className="cv-file__icon" aria-hidden="true" />
                      <span className="cv-file__name" dir="auto">
                        {doc.name}
                      </span>
                      <span className="cv-file__size">{fmt.bytes(doc.bytes)}</span>
                      {whereText ? <span className="sr-only">{whereText}</span> : null}
                      <IconButton
                        size="sm"
                        className="cv-file__remove"
                        label={t("composer.file.remove", { name: isolate(doc.name) })}
                        icon={<X size={12} />}
                        onClick={() => removeFile(doc.id, index)}
                      />
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        ) : null}

        <div className="cv-composer__row">
          <AttachMenu
            libraryCount={studio.documents.length}
            samplesAttached={samplesAttached}
            onUpload={onUploadFiles}
            onPaste={onPasteText}
            onSamples={onLoadSamples}
            onLibrary={onOpenLibrary}
          />
          <textarea
            ref={inputRef}
            id={inputId}
            className="cv-composer__input"
            rows={1}
            dir={fieldDir(inputText, dir)}
            value={inputText}
            aria-label={t("composer.label")}
            aria-describedby={hintId}
            aria-keyshortcuts={FOCUS_COMPOSER_SHORTCUT}
            placeholder={t(placeholder.key, placeholder.vars)}
            enterKeyHint={coarsePointer ? "enter" : "send"}
            onChange={(event) => setInputText(event.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
          />
          <div className="cv-composer__actions">
            {studio.modelSupportsThinking ? (
              // Locked while a reply runs (it never changes the running engine): aria-disabled, not
              // disabled, so a toggle that has focus as a reply starts keeps it. The reason goes on a
              // line of its own in the tooltip: the hint has no final full stop in any language.
              <button
                type="button"
                className="cv-think"
                aria-pressed={studio.config.showThinking}
                aria-disabled={studio.isRunning || undefined}
                title={studio.isRunning ? `${t("composer.thinkHint")}\n${t("settings.chat.thinkBusy")}` : t("composer.thinkHint")}
                onClick={() => {
                  if (!studio.isRunning) studio.setConfig((prev) => ({ ...prev, showThinking: !prev.showThinking }));
                }}
              >
                <Lightbulb size={16} aria-hidden="true" />
                <span className="cv-think__label">{t("composer.think")}</span>
              </button>
            ) : null}
            {place === "here" ? (
              <IconButton
                label={t("common.stop")}
                icon={<Square size={12} fill="currentColor" />}
                className="cv-send cv-send--stop"
                aria-keyshortcuts="Escape"
                onClick={studio.handleStop}
                onFocus={onActionFocus}
                onBlur={onActionBlur}
              />
            ) : (
              // Disabled for an empty box; aria-disabled while another chat answers (send() waits;
              // the notice above says why), so a Send that has focus as that reply starts keeps it.
              <IconButton
                type="submit"
                label={t("common.send")}
                icon={<ArrowUp size={16} />}
                className="cv-send"
                disabled={draftEmpty}
                aria-disabled={!draftEmpty && place === "elsewhere" ? true : undefined}
                onFocus={onActionFocus}
                onBlur={onActionBlur}
              />
            )}
          </div>
        </div>
      </form>

      <div id={hintId} className="cv-hint">
        {hint ? (
          <span className="cv-hint__item">
            <HintText hint={hint} />
          </span>
        ) : null}
        {coarsePointer ? null : (
          <span className="cv-hint__item cv-hint__keys">
            {rich("composer.hint.keys", { enter: <kbd dir="ltr">Enter</kbd>, shiftEnter: <kbd dir="ltr">Shift+Enter</kbd> })}
          </span>
        )}
        {meterShown && usage ? (
          <span className="cv-hint__item cv-hint__context">
            <ContextRing
              fraction={usage.fraction}
              label={t("composer.context.used", { percent: fmt.percent(Math.min(usage.fraction, 9.99)) })}
            />
            {usage.droppedPairs > 0 ? (
              <span className="cv-hint__dropped">{t("composer.context.dropped", { count: usage.droppedPairs * 2 })}</span>
            ) : null}
          </span>
        ) : null}
      </div>

      {/* Announcements for the notices above: this region is always mounted, so a notice that
          appears is read; the visible notices themselves are not live regions. */}
      <div className="sr-only" role="status" aria-live="polite">
        {place === "elsewhere" ? <p>{t("composer.busy", { title: runningTitle })}</p> : null}
        {armedVisible ? <p>{t("composer.armed")}</p> : null}
        {queued ? <p>{t("app.queue.waiting", { model: queuedName })}</p> : null}
        {offer ? <p>{t("composer.paste.notice", { count: offer.text.length })}</p> : null}
        {offer ? <p>{t("composer.paste.asFile")}</p> : null}
      </div>
    </div>
  );
}
