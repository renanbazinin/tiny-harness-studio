/**
 * "Paste text" from the attach menu (spec §6.1): a file name and a text area; Attach saves the text
 * as a file in the library and attaches it to the open chat. Mount it only while open (fresh state).
 * While the text saves, Attach looks disabled but keeps focus; a failed save leaves the dialog open
 * with focus there, to try again.
 */
import { useId, useRef, useState, type FormEvent, type JSX } from "react";
import { useI18n } from "../../i18n";
import { Dialog } from "../ui";
import { fieldDir, pastedFileName } from "./logic";
import "./shell.css";
import "./PasteTextDialog.css";

export type PasteTextDialogProps = {
  onClose: () => void;
  /** Save and attach. Reject to keep the dialog open (the caller reports the error). */
  onSubmit: (name: string, text: string) => Promise<void>;
};

export function PasteTextDialog({ onClose, onSubmit }: PasteTextDialogProps): JSX.Element {
  const { t, dir } = useI18n();
  const id = useId();
  const [defaultName] = useState(() => pastedFileName(new Date()));
  const [name, setName] = useState(defaultName);
  const [text, setText] = useState("");
  const [showError, setShowError] = useState(false);
  const [busy, setBusy] = useState(false);
  const textRef = useRef<HTMLTextAreaElement | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busy) return;
    if (!text.trim()) {
      setShowError(true);
      textRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      await onSubmit(name.trim() || defaultName, text);
      onClose();
    } catch {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={t("composer.paste.dialogTitle")}
      description={t("composer.paste.dialogDescription")}
      size="md"
      initialFocusRef={textRef}
      footer={
        <>
          <button type="button" className="cv-btn cv-btn--ghost" onClick={onClose}>
            {t("common.cancel")}
          </button>
          {/* aria-disabled, not disabled, while the text saves: Attach keeps focus, also when the save
              fails and the dialog stays open (`submit` ignores presses meanwhile). */}
          <button
            type="submit"
            form={`${id}-form`}
            className="cv-btn cv-btn--primary"
            aria-disabled={busy || undefined}
            aria-busy={busy || undefined}
          >
            {t("composer.paste.submit")}
          </button>
        </>
      }
    >
      <form id={`${id}-form`} className="cv-paste" onSubmit={(event) => void submit(event)}>
        <label className="cv-paste__field">
          <span className="cv-paste__label">{t("composer.paste.name")}</span>
          <input
            className="cv-paste__input"
            value={name}
            dir={fieldDir(name, dir)}
            spellCheck={false}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="cv-paste__field">
          <span className="cv-paste__label">{t("composer.paste.text")}</span>
          <textarea
            ref={textRef}
            className="cv-paste__text"
            value={text}
            dir={fieldDir(text, dir)}
            rows={10}
            placeholder={t("composer.paste.placeholder")}
            aria-invalid={showError || undefined}
            aria-describedby={showError ? `${id}-error` : undefined}
            onChange={(event) => {
              setText(event.target.value);
              if (showError && event.target.value.trim()) setShowError(false);
            }}
          />
        </label>
        {showError ? (
          <p id={`${id}-error`} className="cv-paste__error" role="alert">
            {t("composer.paste.empty")}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}
