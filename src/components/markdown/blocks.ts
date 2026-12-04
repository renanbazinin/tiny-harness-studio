/**
 * Top-level block splitting for per-block memoisation (spec §7 Performance, critique render#7):
 * the prepared Markdown is cut at blank lines that CommonMark also treats as block boundaries, so
 * each block parses to the same output on its own and, while a reply streams, only the last block
 * changes and re-renders.
 *
 * A blank line is a boundary only when it is outside code fences and `$$` math, and the next line
 * starts in column 0 and does not continue a list of the same kind. Link / footnote definitions
 * and multi-line raw HTML (comments, <pre>, <script>…) need the whole text: no split then.
 */
import { inCode, linesInFence, scanCodeRegions, type CodeRegion } from "./regions";

export type MarkdownBlock = {
  /** The block's Markdown (no surrounding blank lines). */
  source: string;
  /** Offset of the block in the split text. */
  start: number;
  /** Offset after the block. */
  end: number;
  /** Number of lines in `source`. */
  lines: number;
  /** Too costly to parse (budget.ts): shown as plain text. */
  plain?: boolean;
};

const DEFINITION = /^ {0,3}\[[^\]\n]{1,999}\]:/gm;
const RAW_HTML_BLOCK = /^ {0,3}<(?:!--|\?|![A-Za-z]|!\[CDATA\[|(?:pre|script|style|textarea)(?:[\s>]|$))/gim;

/** Whether `pattern` (global, multiline) matches somewhere outside code. */
function matchesOutsideCode(text: string, pattern: RegExp, regions: readonly CodeRegion[]): boolean {
  pattern.lastIndex = 0;
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    if (!inCode(regions, m.index)) return true;
    if (m[0].length === 0) pattern.lastIndex++;
  }
  return false;
}
const LIST_ITEM = /^(?:([-*+])|\d{1,9}([.)]))(?:[ \t]|$)/;
const MATH_FENCE = /^[ \t]*(?:>[ \t]?)*[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?\$\$[ \t]*$/;
const NON_LIST_BLOCK = /^(?:#{1,6}(?:[ \t]|$)|>|```|~~~|\||(?:[-*_][ \t]*){3,}$)/;

/** "-", "*", "+" for bullet items, "." or ")" for ordered items, else null. */
function listKind(line: string): string | null {
  const m = LIST_ITEM.exec(line);
  if (!m) return null;
  return m[1] ?? m[2] ?? null;
}

function isBlank(line: string): boolean {
  return line.trim() === "";
}

function countLines(text: string): number {
  let n = 1;
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) n++;
  return n;
}

function block(text: string, start: number, end: number): MarkdownBlock {
  const source = text.slice(start, end);
  return { source, start, end, lines: countLines(source) };
}

/** Split prepared Markdown into independently renderable top-level blocks. */
export function splitBlocks(text: string): MarkdownBlock[] {
  if (!text.trim()) return [];
  const regions = scanCodeRegions(text);
  if (
    (text.includes("]:") && matchesOutsideCode(text, DEFINITION, regions)) ||
    (text.includes("<") && matchesOutsideCode(text, RAW_HTML_BLOCK, regions))
  ) {
    return [block(text, 0, text.length)];
  }

  const lines = text.split("\n");
  const fenced = linesInFence(text, regions);
  const fenceStarts = new Set(regions.filter((r) => r.kind === "fence").map((r) => r.start));
  const blocks: MarkdownBlock[] = [];
  let offset = 0;
  let blockStart = -1; // offset of the current block's first line
  let blockEnd = 0; // offset after the current block's last non-blank line
  let mathOpen = false;
  let listType: string | null = null; // kind of the list the current block ends in
  let pendingBlank = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const lineStart = offset;
    offset += line.length + 1;
    const inFence = fenced[i] === true;
    if (!inFence && isBlank(line)) {
      if (blockStart !== -1) pendingBlank = true;
      continue;
    }
    const atColumnZero = !/^[ \t]/.test(line);
    // Inside a fence only its opening line can start a block (a fence at column 0 after a blank).
    const fenceOpening = inFence && fenceStarts.has(lineStart);
    const kind = atColumnZero && (!inFence || fenceOpening) ? listKind(line) : null;
    if (blockStart === -1) {
      blockStart = lineStart;
    } else if (pendingBlank && !mathOpen && atColumnZero && (!inFence || fenceOpening)) {
      const continuesList = kind !== null && kind === listType;
      if (!continuesList) {
        blocks.push(block(text, blockStart, blockEnd));
        blockStart = lineStart;
        listType = null;
      }
    }
    pendingBlank = false;
    blockEnd = lineStart + line.length;
    if (inFence && !fenceOpening) continue;
    if (!inFence && MATH_FENCE.test(line)) mathOpen = !mathOpen;
    if (atColumnZero) {
      if (kind !== null) listType = kind;
      else if (NON_LIST_BLOCK.test(line)) listType = null;
    }
  }
  if (blockStart !== -1) blocks.push(block(text, blockStart, blockEnd));
  return blocks;
}
