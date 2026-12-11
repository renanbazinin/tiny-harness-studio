/**
 * Pure helpers behind AnswerBasis (kept out of the .tsx so it only exports a component, for Fast
 * Refresh): range labels and the line-preview target of a Sources range.
 */
import type { EvidenceFile, LineRange } from "../../state/types";
import type { CitationJumpTarget } from "../markdown/context";

/** Basis items shown in the line itself; the rest are listed under Sources. */
export const BASIS_LINE_ITEMS = 2;

/** "L118" or "L100–180" (technical, left to right, digits as written). */
export function rangeLabel([from, to]: LineRange): string {
  return from === to ? `L${from}` : `L${from}–${to}`;
}

/**
 * The line-preview target of a Sources range of `file`: by document id (two files can share a
 * name) and name; a range the reply was shown but did not cite is a "read" target, so the preview
 * marks it as read, not as cited.
 */
export function rangeTarget(file: Pick<EvidenceFile, "id" | "name">, [from, to]: LineRange, kind: "cited" | "read"): CitationJumpTarget {
  return {
    documentName: file.name,
    documentId: file.id,
    line: from,
    ...(to !== from ? { endLine: to } : {}),
    ...(kind === "read" ? { kind } : {}),
  };
}
