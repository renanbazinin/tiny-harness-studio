/**
 * File library (spec §6.3, §6.4, [ux#6]): every stored file, with "Attach to this chat" / "Remove from
 * this chat" and delete from the library (inline confirm). Opened from the sidebar footer "Files (n)"
 * and the attach menu's "From library (n)". The chat itself only ever shows its own files.
 * Mount it only while open.
 *
 * Focus (spec §3.3): a button busy with its own action (Delete while the file is deleted, Load
 * sample files while they load) looks disabled (aria-disabled) but keeps focus. When the action
 * ends, focus that went down with its button moves on: to the row that took the deleted row's
 * place (else Upload), or to Done once the samples are in the chat; a failed delete gives it back
 * to the row's trash button. Focus the user moved elsewhere meanwhile stays there.
 */
import { FileText, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type JSX, type KeyboardEvent } from "react";
import type { DocumentMeta } from "../../harness/types";
import { useI18n } from "../../i18n";
import { focusIsLost, useFocusDeparture } from "../model/modelHooks";
import { Dialog, IconButton, Spinner } from "../ui";
import { hasAllSamples, isolate } from "./logic";
import type { PushToast } from "./Toasts";
import "./shell.css";
import "./LibraryDialog.css";

export type LibraryDialogProps = {
  onClose: () => void;
  /** All stored files (`studio.documents`). */
  documents: readonly DocumentMeta[];
  /** Files of the open chat (`studio.chatDocumentIds`). */
  attachedIds: readonly string[];
  onAttach: (id: string) => void;
  onDetach: (id: string) => void;
  /** Delete from the library and from every chat. */
  onDelete: (id: string) => Promise<void>;
  /** Open the file picker. */
  onUpload: () => void;
  onLoadSamples: () => void;
  samplesBusy: boolean;
  onToast: PushToast;
};

type RowProps = {
  doc: DocumentMeta;
  attached: boolean;
  onToggle: (id: string, attached: boolean) => void;
  onDelete: (id: string) => Promise<void>;
};

function LibraryRow({ doc, attached, onToggle, onDelete }: RowProps): JSX.Element {
  const { t, fmt } = useI18n();
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const trashRef = useRef<HTMLButtonElement | null>(null);
  const restoreTrash = useRef(false);

  useEffect(() => {
    if (confirming) cancelRef.current?.focus();
    else if (restoreTrash.current) {
      restoreTrash.current = false;
      // Focus went down with the confirm buttons (Cancel, Esc, a failed delete), unless the user
      // moved it on while the file was being deleted.
      if (focusIsLost()) trashRef.current?.focus();
    }
  }, [confirming]);

  const cancel = (): void => {
    restoreTrash.current = true;
    setConfirming(false);
  };

  const confirm = async (): Promise<void> => {
    if (deleting) return;
    setDeleting(true);
    try {
      await onDelete(doc.id);
    } catch {
      cancel();
    } finally {
      // On success the row is usually gone already (React ignores updates after unmount).
      setDeleting(false);
    }
  };

  const onConfirmKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
    // Esc cancels the confirm, not the dialog (spec §3.3); once the delete runs there is nothing to cancel.
    event.preventDefault();
    event.stopPropagation();
    if (!deleting) cancel();
  };

  return (
    <li className="cv-lib__row" data-lib-row="">
      <FileText size={16} className="cv-lib__icon" aria-hidden="true" />
      <div className="cv-lib__main">
        <span className="cv-lib__name" dir="auto">
          {doc.name}
        </span>
        <span className="cv-lib__meta">
          <span>{fmt.bytes(doc.bytes)}</span>
          <span aria-hidden="true">·</span>
          <span>{t("sidebar.library.lines", { count: doc.lines })}</span>
          {attached ? <span className="cv-lib__badge">{t("app.files.inChat")}</span> : null}
        </span>
      </div>
      {confirming ? (
        <div className="cv-lib__confirm" role="group" aria-label={doc.name} onKeyDown={onConfirmKeyDown}>
          <span className="cv-lib__confirm-text">{t("sidebar.library.deleteConfirm")}</span>
          {/* aria-disabled, not disabled, while the file is deleted: the focused button keeps focus. */}
          <button
            ref={cancelRef}
            type="button"
            className="cv-btn cv-btn--sm cv-btn--ghost"
            onClick={() => {
              if (!deleting) cancel();
            }}
            aria-disabled={deleting || undefined}
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className="cv-btn cv-btn--sm cv-btn--danger"
            onClick={() => void confirm()}
            aria-disabled={deleting || undefined}
            aria-busy={deleting || undefined}
          >
            {deleting ? <Spinner size={12} label="" /> : null}
            {t("common.delete")}
          </button>
        </div>
      ) : (
        <div className="cv-lib__actions">
          <button
            type="button"
            className={attached ? "cv-btn cv-btn--sm cv-btn--ghost" : "cv-btn cv-btn--sm"}
            data-lib-primary=""
            onClick={() => onToggle(doc.id, attached)}
          >
            {attached ? t("app.files.detach") : t("app.files.attach")}
          </button>
          <IconButton
            ref={trashRef}
            size="sm"
            tone="danger"
            label={t("sidebar.library.delete", { name: isolate(doc.name) })}
            icon={<Trash2 size={14} />}
            onClick={() => setConfirming(true)}
          />
        </div>
      )}
    </li>
  );
}

export function LibraryDialog({
  onClose,
  documents,
  attachedIds,
  onAttach,
  onDetach,
  onDelete,
  onUpload,
  onLoadSamples,
  samplesBusy,
  onToast,
}: LibraryDialogProps): JSX.Element {
  const { t } = useI18n();
  const listRef = useRef<HTMLUListElement | null>(null);
  const uploadRef = useRef<HTMLButtonElement | null>(null);
  const doneRef = useRef<HTMLButtonElement | null>(null);
  const samples = useFocusDeparture();
  const [focusRow, setFocusRow] = useState<number | null>(null);
  const attached = new Set(attachedIds);

  // After a delete, focus the row that took its place (or the one before; else Upload), unless the
  // user moved focus on while the file was deleted.
  useEffect(() => {
    if (focusRow === null) return;
    setFocusRow(null);
    if (!focusIsLost()) return;
    const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>("[data-lib-primary]");
    const target = buttons && buttons.length > 0 ? buttons[Math.min(focusRow, buttons.length - 1)] : undefined;
    (target ?? uploadRef.current)?.focus();
  }, [focusRow, documents]);

  // "Load sample files" goes away once the samples are in the chat: focus that went down with it
  // moves to Done.
  useEffect(() => {
    if (!samples.focusWentDown.current) return;
    samples.focusWentDown.current = false;
    if (focusIsLost()) doneRef.current?.focus({ preventScroll: true });
  });

  const remove = async (id: string): Promise<void> => {
    const index = documents.findIndex((doc) => doc.id === id);
    try {
      await onDelete(id);
      setFocusRow(Math.max(0, index));
    } catch (error) {
      onToast("error", "chat.toast.deleteFailed");
      throw error;
    }
  };

  const toggle = (id: string, isAttached: boolean): void => {
    if (isAttached) onDetach(id);
    else onAttach(id);
  };

  const samplesDone = hasAllSamples(attachedIds);

  return (
    <Dialog
      open
      onClose={onClose}
      title={t("sidebar.library.title")}
      description={t("sidebar.library.description")}
      size="md"
      footer={
        <>
          <button ref={uploadRef} type="button" className="cv-btn" onClick={onUpload}>
            {t("composer.attach.upload")}
          </button>
          {samplesDone ? null : (
            // aria-disabled, not disabled, while the samples load: the button keeps focus.
            <button
              ref={samples.ref}
              type="button"
              className="cv-btn cv-btn--ghost"
              onClick={() => {
                if (!samplesBusy) onLoadSamples();
              }}
              aria-disabled={samplesBusy || undefined}
              aria-busy={samplesBusy || undefined}
            >
              {samplesBusy ? <Spinner size={12} label="" /> : null}
              {t("chat.loadSamples")}
            </button>
          )}
          <span className="cv-lib__spacer" />
          <button ref={doneRef} type="button" className="cv-btn cv-btn--primary" onClick={onClose}>
            {t("common.done")}
          </button>
        </>
      }
    >
      {documents.length === 0 ? (
        <div className="cv-lib__empty">
          <p className="cv-lib__empty-title">{t("sidebar.library.empty")}</p>
          <p className="cv-lib__empty-hint">{t("sidebar.library.emptyHint")}</p>
        </div>
      ) : (
        <ul ref={listRef} className="cv-lib" aria-label={t("sidebar.library.title")}>
          {documents.map((doc) => (
            <LibraryRow key={doc.id} doc={doc} attached={attached.has(doc.id)} onToggle={toggle} onDelete={remove} />
          ))}
        </ul>
      )}
    </Dialog>
  );
}
