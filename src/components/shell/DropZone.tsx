/**
 * Drag and drop of files onto the chat column (spec §6.1): `useFileDrop` gives the handlers for the
 * drop target and whether files are being dragged over it; `DropOverlay` is the "Drop files to
 * attach" cover. Only drags that carry files react (not text or links), and never while a dialog
 * is open. `usePreventFileNavigation` stops the browser from opening a file dropped elsewhere.
 */
import { FileUp } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type DragEvent, type JSX } from "react";
import { useI18n } from "../../i18n";
import { isModalOpen } from "../../lib/modal";
import "./DropZone.css";

function carriesFiles(dataTransfer: DataTransfer | null): boolean {
  if (!dataTransfer) return false;
  return Array.from(dataTransfer.types ?? []).includes("Files");
}

/** Spread on the drop target. */
export type FileDropHandlers = {
  onDragEnter: (event: DragEvent<HTMLElement>) => void;
  onDragOver: (event: DragEvent<HTMLElement>) => void;
  onDragLeave: (event: DragEvent<HTMLElement>) => void;
  onDrop: (event: DragEvent<HTMLElement>) => void;
};

/**
 * Drop target state. `onFiles` receives the dropped files. Events from portals rendered elsewhere
 * in the page (dialogs) are ignored: React bubbles them through the component tree, not the DOM.
 */
export function useFileDrop(onFiles: (files: File[]) => void): { dragging: boolean; handlers: FileDropHandlers } {
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  const onFilesRef = useRef(onFiles);
  onFilesRef.current = onFiles;

  // A drag that ends outside the window (or is cancelled with Esc) never sends dragleave / drop here.
  useEffect(() => {
    if (!dragging) return undefined;
    const reset = (): void => {
      depth.current = 0;
      setDragging(false);
    };
    window.addEventListener("dragend", reset);
    window.addEventListener("drop", reset);
    return () => {
      window.removeEventListener("dragend", reset);
      window.removeEventListener("drop", reset);
    };
  }, [dragging]);

  const inside = (event: DragEvent<HTMLElement>): boolean =>
    event.target instanceof Node && event.currentTarget.contains(event.target);

  const onDragEnter = useCallback((event: DragEvent<HTMLElement>) => {
    if (!carriesFiles(event.dataTransfer) || !inside(event) || isModalOpen()) return;
    event.preventDefault();
    depth.current += 1;
    setDragging(true);
  }, []);

  const onDragOver = useCallback((event: DragEvent<HTMLElement>) => {
    if (!carriesFiles(event.dataTransfer) || !inside(event) || isModalOpen()) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }, []);

  const onDragLeave = useCallback((event: DragEvent<HTMLElement>) => {
    if (!carriesFiles(event.dataTransfer) || !inside(event)) return;
    depth.current = Math.max(0, depth.current - 1);
    if (depth.current === 0) setDragging(false);
  }, []);

  const onDrop = useCallback((event: DragEvent<HTMLElement>) => {
    if (!carriesFiles(event.dataTransfer) || !inside(event)) return;
    event.preventDefault();
    depth.current = 0;
    setDragging(false);
    if (isModalOpen()) return;
    const files = Array.from(event.dataTransfer.files ?? []);
    if (files.length > 0) onFilesRef.current(files);
  }, []);

  return { dragging, handlers: { onDragEnter, onDragOver, onDragLeave, onDrop } };
}

/** Keep the browser from navigating to a file that is dropped outside the drop target. */
export function usePreventFileNavigation(): void {
  useEffect(() => {
    const prevent = (event: globalThis.DragEvent): void => {
      if (carriesFiles(event.dataTransfer)) event.preventDefault();
    };
    window.addEventListener("dragover", prevent);
    window.addEventListener("drop", prevent);
    return () => {
      window.removeEventListener("dragover", prevent);
      window.removeEventListener("drop", prevent);
    };
  }, []);
}

/** The cover shown while files are dragged over the chat column. */
export function DropOverlay(): JSX.Element {
  const { t } = useI18n();
  return (
    <div className="cv-drop" aria-hidden="true">
      <div className="cv-drop__card">
        <FileUp size={28} className="cv-drop__icon" />
        <p className="cv-drop__title">{t("chat.dropTitle")}</p>
        <p className="cv-drop__hint">{t("chat.dropHint")}</p>
      </div>
    </div>
  );
}
