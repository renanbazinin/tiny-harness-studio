/**
 * What citation chips read at render time. Rendered blocks are cached by their Markdown source, so
 * anything that changes without the source changing (the citation report arriving when the reply
 * ends, a new jump handler) reaches the chips through this context instead of through props.
 */
import { createContext } from "react";
import type { CitationReport } from "keyhole-harness";

/**
 * A citation chip's target: open the cited lines of a file. `documentId`, when the caller knows the
 * exact file (the basis line's Sources row, an instant report's finding), wins over the name: the
 * library may hold several files of that name. `kind: "read"` marks lines the reply was shown but
 * did not cite (marked as read, not as cited).
 */
export type CitationJumpTarget = {
  documentName: string;
  line: number;
  endLine?: number;
  documentId?: string;
  kind?: "cited" | "read";
};

export type CitationContextValue = {
  report: CitationReport | undefined;
  /** Whether chips are buttons (a jump handler was given). */
  canJump: boolean;
  /** Stable: calls the latest `onJumpToCitation`. */
  jump: (target: CitationJumpTarget) => void;
};

export const CitationContext = createContext<CitationContextValue>({
  report: undefined,
  canJump: false,
  jump: () => undefined,
});
