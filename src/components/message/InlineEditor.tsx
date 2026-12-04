/**
 * Inline editor for a user message (spec §5.1): textarea + Cancel / Send, and the note that the
 * replies after it will be replaced (ux#13). Esc cancels and is consumed here first (spec §3.3:
 * inline editor → menu → dialog → drawer → stop). Enter follows the composer's rules
 * (`editorKeyAction`): sends on fine pointers (Shift/Alt+Enter = new line); on touch screens Enter
 * adds a line and Ctrl/Cmd+Enter sends; nothing fires while an IME composition is open.
 *
 * When Send did not go through (no model is ready), the editor stays open with the user's text and
 * says why in a status line, announced to screen readers.
 */
import { useEffect, useId, useRef, useState, type FormEvent, type JSX, type KeyboardEvent } from "react";
import { useI18n, type MessageKey } from "../../i18n";
import { usePointerCoarse } from "../../lib/useMediaQuery";
import { useIsoLayoutEffect } from "../ui/utils";
import { editorKeyAction, type EditNoticeCode } from "./messageLogic";
import "./message.css";

/** Tallest the editor grows before it scrolls. */
const MAX_EDITOR_HEIGHT_PX = 320;

const NOTICE_KEYS: Readonly<Record<EditNoticeCode, MessageKey>> = {
  "needs-model": "message.edit.needsModel",
};

/** Why the last Send did not go through. `attempt` changes on every try, so a repeat is announced again. */
export type InlineEditorNotice = { code: EditNoticeCode; attempt: number };

export type InlineEditorProps = {
  initialText: string;
  /** A reply is generating somewhere: sending is disabled. */
  busy: boolean;
  onCancel: () => void;
  onSubmit: (text: string) => void;
  /** Later messages exist: show "Replies after this will be replaced". Default true. */
  showReplaceNote?: boolean;
  /** The last Send did not go through: show why (the text stays). */
  notice?: InlineEditorNotice | null;
};

export function InlineEditor({ initialText, busy, onCancel, onSubmit, showReplaceNote = true, notice = null }: InlineEditorProps): JSX.Element {
  const { t } = useI18n();
  const coarsePointer = usePointerCoarse();
  const [draft, setDraft] = useState(initialText);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const noteId = useId();
  const hintId = useId();
  const canSend = draft.trim() !== "" && !busy;
  const describedBy = [showReplaceNote ? noteId : null, notice ? hintId : null].filter(Boolean).join(" ");

  useIsoLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_EDITOR_HEIGHT_PX)}px`;
  }, [draft]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const end = el.value.length;
    el.setSelectionRange(end, end);
  }, []);

  const submit = (): void => {
    if (canSend) onSubmit(draft.trim());
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    const action = editorKeyAction(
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
    if (action === "default") return;
    event.preventDefault();
    if (action === "cancel") {
      event.stopPropagation();
      onCancel();
      return;
    }
    submit();
  };

  const onFormSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    submit();
  };

  return (
    <form className="msg-editor" onSubmit={onFormSubmit}>
      <textarea
        ref={inputRef}
        className="msg-editor__input"
        dir="auto"
        rows={1}
        value={draft}
        aria-label={t("message.edit.label")}
        aria-describedby={describedBy || undefined}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {/* Always mounted (visually hidden while empty) so the hint is announced when it appears. */}
      <p id={hintId} className={notice ? "msg-editor__hint" : "sr-only"} role="status">
        {notice ? <span key={notice.attempt}>{t(NOTICE_KEYS[notice.code])}</span> : null}
      </p>
      <div className="msg-editor__bar">
        {showReplaceNote ? (
          <p id={noteId} className="msg-editor__note">
            {t("message.edit.note")}
          </p>
        ) : null}
        <div className="msg-editor__buttons">
          <button type="button" className="msg-btn" onClick={onCancel}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="msg-btn msg-btn--primary" disabled={!canSend}>
            {t("common.send")}
          </button>
        </div>
      </div>
    </form>
  );
}
