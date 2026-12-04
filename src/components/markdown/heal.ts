/**
 * Tail repair (spec §7, critique render#11) for text that ends mid-syntax: a reply that is still
 * streaming, or one that was stopped or cut at the length limit. Only the last paragraph is
 * touched, and never code.
 *
 *   while streaming only: hide a trailing line that would flash the wrong block for a moment —
 *     a lone `-` / `=` (setext heading), `#` (empty heading), `*`, `+`, `|`, `>`, `1.`, `` ` ``,
 *     `~`, an empty task box, and a table header that has no delimiter row yet;
 *   always: reduce an unfinished `[text](…` link (or image) to its text, close an unmatched inline
 *     code span, `**`, `__` and `~~` (a delimiter with nothing after it is removed instead).
 */
import { doubleDollarRanges } from "./math";
import { fixDelimiterCells, isDelimiterRow, tableCells } from "./normalize";
import { inCode, linesInFence, openTrailingFence, scanCodeRegions, type CodeRegion } from "./regions";

export type HealOptions = {
  /** Still streaming: also hide a trailing line that only starts a block. */
  streaming?: boolean;
};

/** A line that only starts a construct (checked on the last line while streaming). */
const LONE_LINE =
  /^[ \t]*(?:>[ \t]*)*(?:[-=]{1,2}|#{1,6}|[*+|>~`]{1,2}|\d{1,9}[.)]|[-*+][ \t]+\[[ xX]?\]?|[-*+][ \t]+\d{1,9}[.)]?)?[ \t]*$/;
/** A table row: `| …` after an optional quote prefix. */
const PIPE_ROW = /^[ \t]*(?:>[ \t]*)*\|/;
/** An unfinished link or image at the end: `[text](htt`, `![alt](`, `[text](url "tit`. */
const LINK_TAIL = /(!?)\[([^[\]\n]{0,500})\]\(([^()\s]{0,2000})(?:[ \t]+(?:"[^"\n]{0,500}"?|'[^'\n]{0,500}'?))?[ \t]*$/;

const WORD_CHAR = /[\p{L}\p{N}]/u;

function isWordChar(ch: string): boolean {
  return ch !== "" && WORD_CHAR.test(ch);
}

function trailingBlankLines(lines: string[]): void {
  while (lines.length > 0 && lines[lines.length - 1]!.trim() === "") lines.pop();
}

/** Whether `pos` lies in one of the sorted, non-overlapping `ranges`. */
function inRanges(ranges: ReadonlyArray<readonly [number, number]>, pos: number): boolean {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const [start, end] = ranges[mid]!;
    if (pos < start) hi = mid - 1;
    else if (pos >= end) lo = mid + 1;
    else return true;
  }
  return false;
}

/** A line that starts a block of its own: list item, heading, quote, table row. */
const BLOCK_START = /^[ \t]*(?:>[ \t]*)*(?:[-*+][ \t]|\d{1,9}[.)][ \t]|#{1,6}(?:[ \t]|$)|\|)/;

/**
 * Offset where the last paragraph starts: after the last blank or fenced line, or at the last line
 * that starts a block (a list item, heading, quote or table row), so delimiters are only balanced
 * within the block that is still being written. -1 when the text ends in code.
 */
function lastParagraphStart(text: string, regions: readonly CodeRegion[]): number {
  const lines = text.split("\n");
  const fenced = linesInFence(text, regions);
  let end = text.length; // end of line i
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    const lineStart = end - line.length;
    if (fenced[i]) return i === lines.length - 1 ? -1 : Math.min(end + 1, text.length);
    if (line.trim() === "") return Math.min(end + 1, text.length);
    if (BLOCK_START.test(line)) return lineStart;
    end = lineStart - 1;
  }
  return 0;
}

/** A delimiter row that may still be being typed: only pipes, colons, dashes and spaces. */
const PARTIAL_DELIMITER = /^[ \t]*[|:-][|: \t-]*$/;
/** A delimiter cell: dashes with optional colons. */
const DELIMITER_CELL = /^:?-+:?$/;

/**
 * A delimiter row being typed under a lone header row ("| --- | :", "|---|:", "|:", ":"): its
 * complete cells padded to the header's cell count ("| --- | --- |"), so the table shows at once
 * and stays (alignment colons apply when their cell is done); "" when no cell is complete yet,
 * and null when the line is not such a row (it is complete, or a cell before the last is broken).
 */
function healDelimiterRow(line: string, header: string): string | null {
  if (!PARTIAL_DELIMITER.test(line) || !/^[ \t]*\|/.test(header) || isDelimiterRow(line, header)) return null;
  const cells = tableCells(line).map((cell) => cell.trim());
  if (!DELIMITER_CELL.test(cells[cells.length - 1] ?? "")) cells.pop();
  if (!cells.every((cell) => DELIMITER_CELL.test(cell))) return null;
  if (cells.length === 0) return "";
  return fixDelimiterCells(`| ${cells.join(" | ")} |`, tableCells(header).length);
}

/**
 * Drop a trailing line that only starts a block (streaming). A table header row stays hidden
 * until its delimiter row has a complete cell (also after a lone `|` under it is dropped), and a
 * delimiter row being typed is shown as its complete cells, so the table never flashes as raw
 * pipe text on its way.
 */
function dropLoneTail(text: string, regions: readonly CodeRegion[]): string {
  const lines = text.split("\n");
  trailingBlankLines(lines);
  if (lines.length === 0) return "";
  const fenced = linesInFence(lines.join("\n"), regions);
  const isRow = (i: number) => i >= 0 && i < lines.length && !fenced[i] && PIPE_ROW.test(lines[i]!);
  // Two rounds: dropping a lone "|" can leave a lone header row.
  for (let round = 0; round < 2 && lines.length > 0; round++) {
    const lastIndex = lines.length - 1;
    if (fenced[lastIndex]) break;
    const last = lines[lastIndex]!;
    const prevIsRow = isRow(lastIndex - 1);
    if (LONE_LINE.test(last) || (PIPE_ROW.test(last) && !prevIsRow)) {
      lines.pop();
      trailingBlankLines(lines);
      continue;
    }
    if (prevIsRow && !isRow(lastIndex - 2)) {
      const healed = healDelimiterRow(last, lines[lastIndex - 1]!);
      if (healed === "") {
        lines.length = lastIndex - 1; // the header waits for its first complete delimiter cell
        trailingBlankLines(lines);
      } else if (healed !== null) {
        lines[lastIndex] = healed;
      }
    }
    break;
  }
  return lines.join("\n");
}

/** `[text](htt` → `text` on the last line (outside code). */
function reduceLinkTail(text: string, regions: readonly CodeRegion[]): string {
  const lineStart = text.lastIndexOf("\n") + 1;
  const m = LINK_TAIL.exec(text.slice(lineStart));
  if (!m) return text;
  const at = lineStart + m.index;
  if (inCode(regions, at)) return text;
  return text.slice(0, at) + (m[2] ?? "");
}

type Closer = { at: number; close: string; remove: boolean; length: number };

/** Unmatched backtick run in [start, end) outside inline spans: the last one, or null. */
function unmatchedBacktick(text: string, start: number, regions: readonly CodeRegion[]): Closer | null {
  let found: Closer | null = null;
  for (let i = text.indexOf("`", start); i !== -1; ) {
    let run = 1;
    while (text.charAt(i + run) === "`") run++;
    if (!inCode(regions, i)) found = { at: i, close: "`".repeat(run), remove: false, length: run };
    i = text.indexOf("`", i + run);
  }
  if (!found) return null;
  found.remove = text.slice(found.at + found.length).trim() === "";
  return found;
}

/** The unmatched occurrence of a two-character delimiter in [start, limit), or null. */
function unmatchedDelimiter(
  text: string,
  start: number,
  limit: number,
  delimiter: "**" | "__" | "~~",
  skip: (pos: number) => boolean,
): Closer | null {
  let count = 0;
  let last = -1;
  for (let i = text.indexOf(delimiter, start); i !== -1 && i < limit; i = text.indexOf(delimiter, i + 2)) {
    if (skip(i)) continue;
    if (delimiter === "__" && isWordChar(text.charAt(i - 1)) && isWordChar(text.charAt(i + 2))) continue;
    count++;
    last = i;
  }
  if (count % 2 === 0 || last === -1) return null;
  const after = text.slice(last + 2, limit);
  return { at: last, close: delimiter, remove: after.trim() === "", length: 2 };
}

/**
 * Repair the end of `text` (see the module comment). Code is never changed; a text that ends
 * inside an unclosed fence is returned as it is.
 */
export function healTail(text: string, opts: HealOptions = {}): string {
  return healOnce(text, opts, 0);
}

/** Bound on re-runs after a removal leaves a lone line (keeps hostile input linear). */
const MAX_HEAL_PASSES = 3;

function healOnce(text: string, opts: HealOptions, pass: number): string {
  if (!text) return text;
  let s = text.replace(/\s+$/, "");
  let regions = scanCodeRegions(s);
  if (openTrailingFence(regions)) return s;

  if (opts.streaming) {
    const dropped = dropLoneTail(s, regions);
    if (dropped !== s) {
      s = dropped;
      regions = scanCodeRegions(s);
      if (openTrailingFence(regions)) return s;
    }
  }
  if (!s) return s;

  const reduced = reduceLinkTail(s, regions);
  if (reduced !== s) {
    s = reduced.replace(/\s+$/, "");
    regions = scanCodeRegions(s);
  }

  const start = lastParagraphStart(s, regions);
  if (start < 0 || start >= s.length) return s;

  const math = s.includes("$$") ? doubleDollarRanges(s, regions) : [];
  const skip = (pos: number) => inCode(regions, pos) || inRanges(math, pos);

  const closers: Closer[] = [];
  const tick = unmatchedBacktick(s, start, regions);
  const limit = tick && !tick.remove ? tick.at : s.length;
  if (tick) closers.push(tick);
  for (const delimiter of ["**", "__", "~~"] as const) {
    const closer = unmatchedDelimiter(s, start, limit, delimiter, skip);
    if (closer) closers.push(closer);
  }
  if (closers.length === 0) return s;

  // Remove delimiters that have nothing after them (from the end, so offsets stay valid).
  const removals = closers.filter((c) => c.remove).sort((a, b) => b.at - a.at);
  for (const r of removals) s = s.slice(0, r.at) + s.slice(r.at + r.length);
  s = s.replace(/\s+$/, "");
  // A removal can leave a line that only starts a block ("- `" → "-", a setext underline): drop
  // it and repair the (shorter) text again.
  if (removals.length > 0) {
    const dropped = dropLoneTail(s, scanCodeRegions(s));
    if (dropped !== s) return pass < MAX_HEAL_PASSES ? healOnce(dropped, opts, pass + 1) : dropped;
  }
  const closing = closers
    .filter((c) => !c.remove)
    .sort((a, b) => b.at - a.at)
    .map((c) => c.close)
    .join("");
  if (!closing) return s;

  // A trailing backslash would escape the closer; a table row keeps its last pipe.
  let end = s.length;
  const lineStart = s.lastIndexOf("\n") + 1;
  if (PIPE_ROW.test(s.slice(lineStart)) && s.endsWith("|") && !s.endsWith("\\|")) {
    end = s.length - 1;
    while (end > lineStart && /[ \t]/.test(s.charAt(end - 1))) end--;
  }
  let head = s.slice(0, end);
  let backslashes = 0;
  for (let i = head.length - 1; i >= 0 && head.charAt(i) === "\\"; i--) backslashes++;
  if (backslashes % 2 === 1) head = head.slice(0, -1);
  return head + closing + s.slice(end);
}
