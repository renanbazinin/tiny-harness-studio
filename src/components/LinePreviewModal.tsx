import { useEffect, useRef, useState, type JSX } from "react";
import { Activity } from "lucide-react";
import type { DocumentMeta, DocumentStore } from "keyhole-harness";
import { useI18n } from "../i18n/I18nProvider";
import { findPreviewDocument, previewRangeEnd, type LinePreviewTarget } from "./linePreviewLogic";
import { isolate } from "./shell/logic";
import { Dialog } from "./ui";

type LinePreviewModalProps = {
  target: LinePreviewTarget | null;
  documents: DocumentMeta[];
  store: DocumentStore;
  onClose: () => void;
  onInspectInNerd: (target: LinePreviewTarget) => void;
};

type PreviewState =
  | { status: "loading" }
  | { status: "missing"; for: LinePreviewTarget }
  | { status: "ready"; for: LinePreviewTarget; doc: DocumentMeta; start: number; lines: string[] };

/** Lines of context shown above and below the cited range. */
const BEFORE = 10;
const AFTER = 12;

/**
 * Citation preview: the cited lines of a file with some context, in a dialog. "Inspect in Nerd
 * Mode" hands the target to the caller (the dialog closes first). A `kind: "read"` target (a range
 * the reply was shown, from the basis line's Sources) marks its lines as read, not cited, and loads
 * at most its first `READ_PREVIEW_LINES` lines (src/components/linePreviewLogic.ts).
 *
 * Focus starts on Close, the primary action of this read-only dialog, and never on "Inspect in Nerd
 * Mode", where Enter would leave the chat view. The lines are a labelled region in the tab order
 * (present while they load too), so they can be scrolled from the keyboard.
 */
export function LinePreviewModal({ target, documents, store, onClose, onInspectInNerd }: LinePreviewModalProps): JSX.Element | null {
  const { t } = useI18n();
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const [loaded, setPreview] = useState<PreviewState>({ status: "loading" });
  // A result for an earlier target counts as still loading (no flash of the previous file).
  const preview: PreviewState = loaded.status !== "loading" && loaded.for === target ? loaded : { status: "loading" };

  useEffect(() => {
    if (!target) return;
    const doc = findPreviewDocument(documents, target);
    if (!doc) {
      setPreview({ status: "missing", for: target });
      return;
    }
    let cancelled = false;
    const start = Math.max(1, target.line - BEFORE);
    const end = Math.max(start, Math.min(doc.lines, previewRangeEnd(target) + AFTER));
    store
      .readLines(doc.id, start, end)
      .then((lines) => {
        if (cancelled) return;
        setPreview(
          Array.isArray(lines) && lines.length > 0
            ? { status: "ready", for: target, doc, start, lines }
            : { status: "missing", for: target },
        );
      })
      .catch(() => {
        if (!cancelled) setPreview({ status: "missing", for: target });
      });
    return () => {
      cancelled = true;
    };
  }, [target, documents, store]);

  if (!target) return null;

  const endTarget = Math.max(target.endLine ?? target.line, target.line);
  const markEnd = previewRangeEnd(target);
  const markClass = target.kind === "read" ? " is-read" : " is-cited";
  const rangeText =
    endTarget !== target.line
      ? t("nerd.heatmap.range", { from: String(target.line), to: String(endTarget) })
      : t("nerd.heatmap.line", { line: String(target.line) });
  const name = preview.status === "ready" ? preview.doc.name : target.documentName;

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      className="nerd-preview"
      initialFocusRef={closeRef}
      title={
        <span className="nerd-file-name" dir="auto">
          {name}
        </span>
      }
      description={rangeText}
      footer={
        <>
          <button
            type="button"
            className="btn"
            onClick={() => {
              onClose();
              onInspectInNerd(target);
            }}
          >
            <Activity size={14} aria-hidden /> {t("nerd.preview.inspect")}
          </button>
          <button ref={closeRef} type="button" className="btn btn-primary" onClick={onClose}>
            {t("common.close")}
          </button>
        </>
      }
    >
      <div
        className="nerd-lines nerd-lines--preview"
        dir="ltr"
        role="region"
        tabIndex={0}
        aria-label={t("nerd.heatmap.viewerLabel", { name: isolate(name) })}
      >
        {preview.status === "ready" ? (
          preview.lines.map((lineText, idx) => {
            const ln = preview.start + idx;
            const marked = ln >= target.line && ln <= markEnd;
            return (
              <div key={ln} className={`nerd-line${marked ? markClass : ""}`}>
                <span className="nerd-line__no">{ln}</span>
                <span className="nerd-line__text" dir="auto">
                  {lineText || " "}
                </span>
              </div>
            );
          })
        ) : (
          <p className="nerd-empty" dir="auto">
            {preview.status === "loading" ? t("common.loading") : t("nerd.preview.unavailable")}
          </p>
        )}
      </div>
    </Dialog>
  );
}
