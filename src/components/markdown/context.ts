/**
 * What citation chips read at render time. Rendered blocks are cached by their Markdown source, so
 * anything that changes without the source changing (the citation report arriving when the reply
 * ends, a new jump handler) reaches the chips through this context instead of through props.
 */
import { createContext } from "react";
import type { CitationReport } from "../../harness/types";

/** A citation chip's target: open the cited lines of a file. */
export type CitationJumpTarget = { documentName: string; line: number; endLine?: number };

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
