/**
 * Code regions of Markdown source (spec §7): fenced blocks (``` and ~~~, including one left open at
 * the end, inside list items and block quotes, 4-backtick fences that contain ``` lines), indented
 * code blocks and inline code spans of any backtick length. Every text transform of the pipeline
 * (markup strip, quirk fixes, math, citations, tail repair) leaves these regions alone, so a user
 * who asks how to parse `<think>` tags or `$HOME` still gets their code back verbatim.
 *
 * Indented code follows CommonMark, conservatively: lines indented 4+ columns past the content
 * column of the list item (or footnote) they belong to, after a blank line or the start of the
 * text, plus the lines (and blank lines) that continue them. A list item's continuation paragraph
 * ("1. Step" then a blank line and "    More text") is not code, and neither is a lazy paragraph
 * continuation or anything inside a block quote.
 *
 * Pure and linear-time (one pass over the lines, one pass over the backtick runs).
 */

export type CodeRegion = {
  /** Inclusive start offset. */
  start: number;
  /** Exclusive end offset (fences: end of the closing line, without its newline; indented code: end of its last line). */
  end: number;
  kind: "fence" | "indented" | "inline";
  /** Fences: first word of the info string, lower-cased ("" when none). */
  lang?: string;
  /** Fences: no closing fence, so the block runs to the end of the text. */
  open?: boolean;
  /** Fences: offset of the first body line. */
  bodyStart?: number;
  /** Fences: offset where the body ends (start of the closing line, or the end of the text). */
  bodyEnd?: number;
};

const BACKTICK = 96;
const TILDE = 126;
const SPACE = 32;
const TAB = 9;
const GT = 62;

function isBlankRange(text: string, start: number, end: number): boolean {
  for (let i = start; i < end; i++) {
    const c = text.charCodeAt(i);
    if (c !== SPACE && c !== TAB) return false;
  }
  return true;
}

/** Offset after leading spaces / tabs and block-quote markers (`>`), from `start` to `end`. */
function afterQuotePrefix(text: string, start: number, end: number): number {
  let i = start;
  for (;;) {
    while (i < end && (text.charCodeAt(i) === SPACE || text.charCodeAt(i) === TAB)) i++;
    if (i < end && text.charCodeAt(i) === GT) {
      i++;
      continue;
    }
    return i;
  }
}

/** Offset after an optional list marker (`-`, `*`, `+`, `1.`, `1)`) and the spaces after it. */
function afterListMarker(text: string, start: number, end: number): number {
  let i = start;
  const c = text.charCodeAt(i);
  if (c === 45 || c === 42 || c === 43) {
    i++;
  } else {
    let digits = 0;
    while (i < end && digits < 10 && text.charCodeAt(i) >= 48 && text.charCodeAt(i) <= 57) {
      i++;
      digits++;
    }
    if (digits === 0 || i >= end || (text.charCodeAt(i) !== 46 && text.charCodeAt(i) !== 41)) return start;
    i++;
  }
  if (i >= end || (text.charCodeAt(i) !== SPACE && text.charCodeAt(i) !== TAB)) return start;
  while (i < end && (text.charCodeAt(i) === SPACE || text.charCodeAt(i) === TAB)) i++;
  return i;
}

function runLength(text: string, start: number, end: number, code: number): number {
  let i = start;
  while (i < end && text.charCodeAt(i) === code) i++;
  return i - start;
}

type OpenFence = { start: number; char: number; length: number; lang: string; bodyStart: number };

/** An opening fence on the line [lineStart, lineEnd), or null. */
function openingFence(text: string, lineStart: number, lineEnd: number): Omit<OpenFence, "bodyStart"> | null {
  let i = afterQuotePrefix(text, lineStart, lineEnd);
  i = afterListMarker(text, i, lineEnd);
  i = afterQuotePrefix(text, i, lineEnd);
  const char = text.charCodeAt(i);
  if (char !== BACKTICK && char !== TILDE) return null;
  const length = runLength(text, i, lineEnd, char);
  if (length < 3) return null;
  const info = text.slice(i + length, lineEnd);
  if (char === BACKTICK && info.includes("`")) return null;
  const lang = (/^[\s{.]*([^\s{}.,;]+)/.exec(info)?.[1] ?? "").toLowerCase();
  return { start: lineStart, char, length, lang };
}

function isClosingFence(text: string, lineStart: number, lineEnd: number, fence: OpenFence): boolean {
  const i = afterQuotePrefix(text, lineStart, lineEnd);
  if (text.charCodeAt(i) !== fence.char) return false;
  const length = runLength(text, i, lineEnd, fence.char);
  return length >= fence.length && isBlankRange(text, i + length, lineEnd);
}

/** Inline code spans inside [start, end) (no fences there), split at blank lines (paragraphs). */
function scanInline(text: string, start: number, end: number, out: CodeRegion[]): void {
  // Next backtick at or after the current paragraph; only moves forward (linear overall).
  let tick = text.indexOf("`", start);
  if (tick === -1 || tick >= end) return;
  let paragraphStart = start;
  let i = start;
  while (i <= end) {
    // A paragraph ends at a blank line or at `end`.
    const nl = i < end ? text.indexOf("\n", i) : -1;
    const lineEnd = nl === -1 || nl >= end ? end : nl;
    const lineBlank = isBlankRange(text, i, lineEnd);
    if (lineBlank || lineEnd >= end) {
      const paragraphEnd = lineBlank ? i : end;
      if (paragraphEnd > paragraphStart && tick !== -1 && tick < paragraphEnd) {
        scanSpans(text, paragraphStart, paragraphEnd, out);
      }
      paragraphStart = lineEnd + 1;
      if (tick !== -1 && tick < paragraphStart) {
        tick = paragraphStart < end ? text.indexOf("`", paragraphStart) : -1;
        if (tick >= end) tick = -1;
        if (tick === -1) return;
      }
    }
    if (lineEnd >= end) break;
    i = lineEnd + 1;
  }
}

/** Match backtick runs of equal length inside one paragraph [start, end). */
function scanSpans(text: string, start: number, end: number, out: CodeRegion[]): void {
  const runs: Array<{ pos: number; len: number }> = [];
  let i = text.indexOf("`", start);
  while (i !== -1 && i < end) {
    const len = runLength(text, i, end, BACKTICK);
    runs.push({ pos: i, len });
    i = text.indexOf("`", i + len);
  }
  if (runs.length < 2) return;
  const byLength = new Map<number, number[]>();
  runs.forEach((run, index) => {
    const list = byLength.get(run.len);
    if (list) list.push(index);
    else byLength.set(run.len, [index]);
  });
  const cursor = new Map<number, number>();
  let k = 0;
  while (k < runs.length) {
    const run = runs[k]!;
    const list = byLength.get(run.len)!;
    let p = cursor.get(run.len) ?? 0;
    while (p < list.length && list[p]! <= k) p++;
    cursor.set(run.len, p);
    if (p < list.length) {
      const close = runs[list[p]!]!;
      out.push({ start: run.pos, end: close.pos + close.len, kind: "inline" });
      k = list[p]! + 1;
    } else {
      k++;
    }
  }
}

/** Some line starts with 4+ columns of indentation (it may be indented code). */
const INDENTED_LINE = /(?:^|\n)(?: {4}| {0,3}\t)/;
/** Bullet characters the quirk fixes turn into "-" list markers. */
const BULLETS = "•●▪◦‣∙";
/** A thematic break (`---`, `* * *`): a block start, not a list item. */
const THEMATIC_BREAK = /^(?:[-*_][ \t]*){3,}$/;
/** An ATX heading start. */
const HEADING = /^#{1,6}(?:[ \t]|$)/;
/** A footnote definition (`[^note]:`): its content continues 4 columns in, like a list item. */
const FOOTNOTE_DEFINITION = /^\[\^[^\]\s]{1,100}\]:/;

/**
 * Update the open list items (content columns, innermost last) for a line that is not code, whose
 * first non-space character is at `first` (column `cols`, less than 4 past the current item). A
 * list marker closes the items it is not indented into and opens one (several for "- - item"); a
 * footnote definition opens a 4-column container; a block quote, heading, rule or fence closes the
 * items it is not indented into. Any other line may be a lazy paragraph continuation: no change.
 */
function trackContainers(
  text: string,
  first: number,
  lineEnd: number,
  cols: number,
  fence: boolean,
  columns: number[],
  popTo: (col: number) => void,
): void {
  const c = text.charCodeAt(first);
  const short = () => text.slice(first, Math.min(lineEnd, first + 128));
  if ((c === 45 || c === 42 || c === 95) && THEMATIC_BREAK.test(text.slice(first, lineEnd))) {
    popTo(cols);
    return;
  }
  if (c === 91 /* [ */ && FOOTNOTE_DEFINITION.test(short())) {
    popTo(cols);
    columns.push(cols + 4);
    return;
  }
  // List markers, several on one line for nested items ("- - item", "1. - item").
  let p = first;
  let col = cols;
  let markers = 0;
  for (; markers < 32 && p < lineEnd; markers++) {
    const contentCol = listContentColumn(text, p, lineEnd, col);
    if (contentCol === -1) break;
    popTo(col);
    columns.push(contentCol);
    // On to the first character of the item's content.
    while (p < lineEnd && col < contentCol) col = advance(col, text.charCodeAt(p++));
  }
  if (markers > 0) return;
  if (c === GT || fence || (c === 35 /* # */ && HEADING.test(short()))) popTo(cols);
}

function isDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

/** Column after `code` at column `col` (tabs stop at multiples of 4). */
function advance(col: number, code: number): number {
  return code === TAB ? col + 4 - (col % 4) : col + 1;
}

/**
 * Content column of a list item whose marker starts at offset `p` (column `col`), or -1 when no
 * marker starts there. A marker followed by 5+ columns of space starts with indented code, so its
 * content column is one past the marker (CommonMark).
 */
function listContentColumn(text: string, p: number, lineEnd: number, col: number): number {
  let i = p;
  const c = text.charCodeAt(i);
  if (c === 45 || c === 42 || c === 43 || BULLETS.includes(text.charAt(i))) {
    i++;
  } else {
    while (i < lineEnd && i - p < 10 && isDigit(text.charCodeAt(i))) i++;
    const digits = i - p;
    if (digits === 0 || digits > 9 || i >= lineEnd || (text.charCodeAt(i) !== 46 && text.charCodeAt(i) !== 41)) return -1;
    i++;
  }
  const markerEnd = col + (i - p);
  if (i >= lineEnd) return markerEnd + 1;
  if (text.charCodeAt(i) !== SPACE && text.charCodeAt(i) !== TAB) return -1;
  let cols = markerEnd;
  while (i < lineEnd && (text.charCodeAt(i) === SPACE || text.charCodeAt(i) === TAB)) cols = advance(cols, text.charCodeAt(i++));
  return i >= lineEnd || cols - markerEnd > 4 ? markerEnd + 1 : cols;
}

/**
 * Every code region of `text`, sorted by start, non-overlapping. Fences are found per line (any
 * indentation, after block-quote markers and a list marker, so fences inside list items count);
 * indented code per line with the list items it sits in (see the module comment); inline spans
 * are matched per paragraph between the blocks.
 */
export function scanCodeRegions(text: string): CodeRegion[] {
  const regions: CodeRegion[] = [];
  if (!text) return regions;
  const hasFenceChars = text.includes("```") || text.includes("~~~");
  const hasBacktick = text.includes("`");
  if (!hasFenceChars && !INDENTED_LINE.test(text)) {
    if (hasBacktick) scanInline(text, 0, text.length, regions);
    return regions;
  }

  let open: OpenFence | null = null;
  let segmentStart = 0;
  let lineStart = 0;
  const n = text.length;
  // Content columns of the open list items and footnote definitions, innermost last.
  const columns: number[] = [];
  // After a blank line (or at the start): indented code may start here.
  let afterBlank = true;
  // The indented code block being read: [start, end of its last line).
  let codeStart = -1;
  let codeEnd = -1;
  const closeCode = () => {
    regions.push({ start: codeStart, end: codeEnd, kind: "indented" });
    segmentStart = codeEnd + 1;
    codeStart = -1;
  };
  const popTo = (col: number) => {
    while (columns.length > 0 && columns[columns.length - 1]! > col) columns.pop();
  };

  while (lineStart <= n) {
    const nl = text.indexOf("\n", lineStart);
    const lineEnd = nl === -1 ? n : nl;
    if (open) {
      if (isClosingFence(text, lineStart, lineEnd, open)) {
        regions.push({
          start: open.start,
          end: lineEnd,
          kind: "fence",
          lang: open.lang,
          bodyStart: open.bodyStart,
          bodyEnd: lineStart,
        });
        open = null;
        segmentStart = lineEnd + 1;
        afterBlank = false;
      }
    } else {
      let first = lineStart;
      let cols = 0;
      while (first < lineEnd && (text.charCodeAt(first) === SPACE || text.charCodeAt(first) === TAB)) cols = advance(cols, text.charCodeAt(first++));
      if (first >= lineEnd) {
        afterBlank = true;
      } else {
        if (afterBlank) popTo(cols);
        const base = columns.length > 0 ? columns[columns.length - 1]! : 0;
        if (cols >= base + 4 && (afterBlank || codeStart !== -1)) {
          // Indented code (a lazy paragraph line or a block-quote line never gets here).
          if (codeStart === -1) {
            if (hasBacktick && lineStart > segmentStart) scanInline(text, segmentStart, lineStart, regions);
            codeStart = lineStart;
          }
          codeEnd = lineEnd;
        } else {
          if (codeStart !== -1) closeCode();
          const fence = openingFence(text, lineStart, lineEnd);
          if (cols < base + 4) trackContainers(text, first, lineEnd, cols, fence !== null, columns, popTo);
          if (fence) {
            if (hasBacktick && fence.start > segmentStart) scanInline(text, segmentStart, fence.start, regions);
            open = { ...fence, bodyStart: Math.min(lineEnd + 1, n) };
          }
        }
        afterBlank = false;
      }
    }
    if (nl === -1) break;
    lineStart = nl + 1;
  }
  if (open) {
    regions.push({ start: open.start, end: n, kind: "fence", lang: open.lang, open: true, bodyStart: open.bodyStart, bodyEnd: n });
  } else {
    if (codeStart !== -1) closeCode();
    if (hasBacktick && segmentStart < n) scanInline(text, segmentStart, n, regions);
  }
  regions.sort((a, b) => a.start - b.start);
  return regions;
}

/** Index of the region containing `pos` (start ≤ pos < end), or -1. Binary search. */
export function regionAt(regions: readonly CodeRegion[], pos: number): number {
  let lo = 0;
  let hi = regions.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const r = regions[mid]!;
    if (pos < r.start) hi = mid - 1;
    else if (pos >= r.end) lo = mid + 1;
    else return mid;
  }
  return -1;
}

/** True when `pos` lies inside a code region. */
export function inCode(regions: readonly CodeRegion[], pos: number): boolean {
  return regionAt(regions, pos) !== -1;
}

/**
 * Rebuild `text` with `transform` applied to every stretch outside the regions (code is copied
 * verbatim). `transform` gets the stretch and its offset in `text`.
 */
export function mapOutside(
  text: string,
  regions: readonly CodeRegion[],
  transform: (segment: string, offset: number) => string,
): string {
  if (regions.length === 0) return transform(text, 0);
  let out = "";
  let pos = 0;
  for (const region of regions) {
    if (region.start > pos) out += transform(text.slice(pos, region.start), pos);
    out += text.slice(Math.max(pos, region.start), region.end);
    pos = Math.max(pos, region.end);
  }
  if (pos < text.length) out += transform(text.slice(pos), pos);
  return out;
}

/** Fence regions only. */
export function fenceRegions(regions: readonly CodeRegion[]): CodeRegion[] {
  return regions.filter((r) => r.kind === "fence");
}

/** The last fence when it is still open at the end of the text, else null. */
export function openTrailingFence(regions: readonly CodeRegion[]): CodeRegion | null {
  for (let i = regions.length - 1; i >= 0; i--) {
    const r = regions[i]!;
    if (r.kind === "fence") return r.open ? r : null;
  }
  return null;
}

/**
 * For each line of `text` (split on "\n"), whether any part of it belongs to a code block: a fence
 * (opening and closing lines included) or indented code (blank lines between its lines included).
 */
export function linesInFence(text: string, regions: readonly CodeRegion[]): boolean[] {
  const flags: boolean[] = [];
  const fences = regions.filter((r) => r.kind !== "inline");
  let f = 0;
  let lineStart = 0;
  for (;;) {
    const nl = text.indexOf("\n", lineStart);
    // Code blocks start at line starts and end at the end of their last line.
    while (f < fences.length && !fences[f]!.open && fences[f]!.end <= lineStart) f++;
    const fence = fences[f];
    flags.push(fence !== undefined && fence.start <= lineStart && (lineStart < fence.end || fence.open === true));
    if (nl === -1) break;
    lineStart = nl + 1;
  }
  return flags;
}
