/**
 * Compatibility wrapper for the old renderer's props. New code should use `<Markdown>` from
 * `./markdown/Markdown` directly (it also takes `idPrefix`, `streaming`, `truncated`, `variant` and
 * `knownFileNames`).
 */
import type { JSX } from "react";
import type { CitationReport } from "../harness/types";
import { Markdown, type CitationJumpTarget } from "./markdown/Markdown";

export type MarkdownWithCitationsProps = {
  text: string;
  citations?: CitationReport;
  onJumpToCitation: (target: CitationJumpTarget) => void;
};

/** @deprecated Use `<Markdown>`. */
export function MarkdownWithCitations({ text, citations, onJumpToCitation }: MarkdownWithCitationsProps): JSX.Element {
  return <Markdown text={text} citations={citations} onJumpToCitation={onJumpToCitation} />;
}
