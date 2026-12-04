/**
 * The Markdown pipeline (spec §7, critique render#10), pure and in this order:
 *
 *   cleanup (CRLF, zero-width) → code regions → markup strip → quirk fixes   (normalizeModelMarkdown)
 *   → math delimiters → citation markers → tail repair (streaming / stopped / cut off)
 *   → top-level blocks → size cap (80K chars / 3K lines; the rest is plain text)
 *   → parse-cost guard (budget.ts: a block too costly to parse is shown as plain text)
 *
 * Every step leaves code alone. The React side parses each block with react-markdown and memoises
 * it by its source, so only the block that is still being written re-renders while streaming.
 */
import { splitBlocks, type MarkdownBlock } from "./blocks";
import { markCostlyBlocks } from "./budget";
import { markCitations, restoreMarkers } from "./citations";
import { detectDir, type TextDir } from "./dir";
import { healTail } from "./heal";
import { isHighlightable } from "./languages";
import { normalizeMath } from "./math";
import { normalizeModelMarkdown } from "./normalize";
import { openTrailingFence, scanCodeRegions } from "./regions";

/** Past this many characters the rest of a reply is shown as plain text (until "Render full Markdown"). */
export const MAX_MARKDOWN_CHARS = 80_000;
/** Past this many lines the rest of a reply is shown as plain text (until "Render full Markdown"). */
export const MAX_MARKDOWN_LINES = 3_000;

export type PrepareOptions = {
  /** The reply is still streaming: hide partial markup, repair the tail, keep an open fence unhighlighted. */
  streaming?: boolean;
  /** The reply was stopped or cut at the length limit: repair the tail. */
  truncated?: boolean;
  /** Files the reply may cite (names with spaces, the single-file "(L12)" form). */
  knownFileNames?: readonly string[];
  /** Ignore the size cap ("Render full Markdown"). */
  full?: boolean;
};

export type PreparedMarkdown = {
  /**
   * The whole prepared Markdown, with citation markers (when the reply is capped, only up to the
   * end of the line at the cap: the rest is shown as plain text anyway).
   */
  markdown: string;
  /** Blocks to render as Markdown. */
  blocks: MarkdownBlock[];
  /** Text past the size cap, as plain text (citations restored), or null. */
  rest: string | null;
  /** Lines in `rest`. */
  restLines: number;
  /** Some `$$…$$` math to typeset (load KaTeX). */
  hasMath: boolean;
  /** Some fence with a language to colour (load the highlighter). */
  hasCode: boolean;
  /** Streaming and the last block ends in an unclosed fence (do not highlight it yet). */
  openFence: boolean;
  /** Direction of the first strong character (null when there is none). */
  dir: TextDir | null;
  /** Number of citation chips. */
  citations: number;
};

function countLines(text: string): number {
  let n = 1;
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) n++;
  return n;
}

/** Run the whole pipeline on raw (or already normalised) model text. */
export function prepareMarkdown(text: string, opts: PrepareOptions = {}): PreparedMarkdown {
  const streaming = opts.streaming === true;
  const heal = streaming || opts.truncated === true;
  let s = normalizeModelMarkdown(text, { streaming });
  const math = normalizeMath(s, { heal });
  s = math.text;
  // Citation groups never span lines, so a reply long enough to be capped only needs markers up to
  // the end of the line at the cap (the cap measures the marked text, which is never shorter).
  let unmarked = "";
  if (!opts.full && s.length > MAX_MARKDOWN_CHARS) {
    const cut = s.indexOf("\n", MAX_MARKDOWN_CHARS);
    if (cut !== -1) {
      unmarked = s.slice(cut);
      s = s.slice(0, cut);
    }
  }
  const marked = markCitations(s, { knownFileNames: opts.knownFileNames });
  const unhealed = marked.text + unmarked;
  s = heal ? healTail(unhealed, { streaming }) : unhealed;

  const regions = scanCodeRegions(s);
  let hasCode = false;
  for (const region of regions) {
    if (region.kind === "fence" && (!region.open || !streaming) && isHighlightable(region.lang)) {
      hasCode = true;
      break;
    }
  }
  const openFence = streaming && openTrailingFence(regions) !== null;

  let blocks = splitBlocks(s);
  let rest: string | null = null;
  let restLines = 0;
  if (!opts.full) {
    let lines = 0;
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i]!;
      lines += b.lines;
      if (b.end > MAX_MARKDOWN_CHARS || lines > MAX_MARKDOWN_LINES) {
        // Plain text as written: tail repair only changes the end, which is part of the rest.
        rest = restoreMarkers(unhealed.slice(b.start));
        restLines = countLines(rest);
        blocks = blocks.slice(0, i);
        break;
      }
    }
  }
  // Also with "Render full Markdown": the guard bounds parse time, not size.
  markCostlyBlocks(s, blocks, regions);

  return {
    markdown: s,
    blocks,
    rest,
    restLines,
    hasMath: math.hasMath,
    hasCode,
    openFence: openFence && rest === null,
    dir: detectDir(s),
    citations: marked.count,
  };
}
