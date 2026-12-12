/**
 * Pure helpers behind LinePreviewModal (kept out of the .tsx so it only exports a component, for
 * Fast Refresh): which document a target opens and how much of its range is marked.
 */
import type { DocumentMeta } from "keyhole-harness";

/** What the line preview opens: a citation chip's target, or a range from a reply's Sources row. */
export type LinePreviewTarget = {
  documentName: string;
  line: number;
  endLine?: number;
  /** Preferred over the name when it is still in the library (two files can share a name). */
  documentId?: string;
  /** "read": lines the reply was shown but did not cite (marked as read). Default "cited". */
  kind?: "cited" | "read";
};

/** Most lines of a "read" range loaded and marked (a raw run's prefix can be thousands of lines). */
export const READ_PREVIEW_LINES = 200;

/**
 * The document a target opens: by id when it has one (none once that file was removed: a newer file
 * with its name is another file), else by name.
 */
export function findPreviewDocument(documents: readonly DocumentMeta[], target: LinePreviewTarget): DocumentMeta | undefined {
  if (target.documentId) return documents.find((d) => d.id === target.documentId);
  const lower = target.documentName.toLowerCase();
  return documents.find((d) => {
    const own = d.name.toLowerCase();
    return own === lower || own.endsWith(`/${lower}`) || lower.endsWith(`/${own}`);
  });
}

/** Last marked line of the target's range (a "read" range is cut to {@link READ_PREVIEW_LINES} lines). */
export function previewRangeEnd(target: LinePreviewTarget): number {
  const end = Math.max(target.endLine ?? target.line, target.line);
  return target.kind === "read" ? Math.min(end, target.line + READ_PREVIEW_LINES - 1) : end;
}
