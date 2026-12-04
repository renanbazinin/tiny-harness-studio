/**
 * Math delimiters → remark-math syntax (spec §7, critique render#4). remark-math runs with
 * `singleDollarTextMath: false`, so inline math must be written `$$x$$` and display math as a
 * `$$` fenced block:
 *
 *   a line that is only $$x$$     → display block; `$$x … y$$` over several lines → block
 *   \(x\)                         → $$x$$ (inline, even when it fills a list item or a paragraph)
 *   \[x\] on its own line(s)      → $$ / x / $$ block (inside list items and quotes too)
 *   \[x\] in the middle of a line → $$\displaystyle x$$, only when it looks like TeX
 *   $x$ (Pandoc rules: no space inside the delimiters, closing $ not before a digit, one line,
 *        ≤ 300 chars) → $$x$$, only when it looks like TeX, so "$5 and $10", "$HOME" stay text
 *
 * Not math: `\(` / `\[` glued to a word (Markdown-escaped brackets as in "arr\[0\]", "f\(x\)"),
 * a `$…$` span whose closing `$` starts a word ("$PATH=$HOME", "A=$B+$C"; "$n$th" and "$n$s" are
 * math) or whose content ends in an operator ("$PATH=$"). `$$` lines are converted before `\(`
 * and `\[`, so only formulas written with `$$` become display blocks.
 *
 * Code (fences, inline spans) is never touched. With `heal` (streaming, stopped, cut off) an
 * unclosed trailing `$$` is escaped so it stays text instead of flashing a KaTeX error; unclosed
 * `\[` / `\(` are left as written. All passes are linear (delimiter positions are precomputed).
 */
import { inCode, scanCodeRegions, type CodeRegion } from "./regions";

export type MathResult = { text: string; hasMath: boolean };

/** Formulas longer than this are shown as code instead of being typeset. */
export const MAX_TEX_CHARS = 4_000;

const MAX_INLINE = 2_000;
const MAX_DISPLAY = 8_000;
const MAX_DOLLAR = 300;

/** Container prefix of a line: indentation, block-quote markers, a list marker. */
const PREFIX = /^([ \t]*(?:>[ \t]?)*[ \t]*)((?:[-*+]|\d{1,9}[.)])[ \t]+)?/;
/** An ASCII word character (CJK and other scripts often glue inline math to the text before it). */
const WORD_CHAR = /^[A-Za-z0-9_]$/;

function isEscaped(text: string, pos: number): boolean {
  let n = 0;
  for (let i = pos - 1; i >= 0 && text.charCodeAt(i) === 92; i--) n++;
  return n % 2 === 1;
}

/**
 * Line starts of a text, found once and binary-searched, so per-formula lookups do not rescan a
 * long line (a 1 MB one-line reply full of `$a$` would otherwise take quadratic time).
 */
type LineIndex = { readonly text: string; starts: number[] | null };

function lineIndexOf(text: string): LineIndex {
  return { text, starts: null };
}

function startsOf(index: LineIndex): number[] {
  if (index.starts === null) {
    const starts = [0];
    for (let i = index.text.indexOf("\n"); i !== -1; i = index.text.indexOf("\n", i + 1)) starts.push(i + 1);
    index.starts = starts;
  }
  return index.starts;
}

/** Start of the line that contains `pos`. */
function lineStartOf(index: LineIndex, pos: number): number {
  const starts = startsOf(index);
  return starts[firstAfter(starts, pos) - 1] ?? 0;
}

/** End of the line that contains `pos` (its "\n", or the end of the text). */
function lineEndOf(index: LineIndex, pos: number): number {
  const starts = startsOf(index);
  const next = starts[firstAfter(starts, pos)];
  return next === undefined ? index.text.length : next - 1;
}

/** Sorted positions of `needle` in `text` (outside code, not escaped). */
function positionsOf(text: string, needle: string, regions: readonly CodeRegion[]): number[] {
  const out: number[] = [];
  for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + needle.length)) {
    if (!isEscaped(text, i) && !inCode(regions, i)) out.push(i);
  }
  return out;
}

function firstAfter(sorted: readonly number[], value: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid]! <= value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Offsets of blank lines (their "\n" before), to reject spans that cross a paragraph break. */
function blankLineStarts(text: string): number[] {
  const out: number[] = [];
  const re = /\n[ \t]*\n/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    out.push(m.index);
    re.lastIndex = m.index + 1;
  }
  return out;
}

function crossesBlank(blanks: readonly number[], from: number, to: number): boolean {
  const i = firstAfter(blanks, from - 1);
  return i < blanks.length && blanks[i]! < to;
}

/** Continuation prefix for the lines after a line with `prefix`: list markers become spaces. */
function continuationOf(quote: string, marker: string | undefined): string {
  return quote + (marker ? " ".repeat(marker.length) : "");
}

/** `content` as a display block: `$$`, the lines, `$$`, each continuation line prefixed. */
function displayBlock(firstPrefix: string, cont: string, content: string): string {
  const lines = content
    .split("\n")
    .map((line) => stripContinuation(line, cont).trimEnd())
    .filter((line, index, all) => !(line.trim() === "" && (index === 0 || index === all.length - 1)));
  const body = lines.map((line) => cont + line.trim()).join("\n");
  return `${firstPrefix}$$\n${body}\n${cont}$$`;
}

/** Remove a continuation prefix (or an equivalent amount of indentation) from a content line. */
function stripContinuation(line: string, cont: string): string {
  if (!cont) return line;
  if (line.startsWith(cont)) return line.slice(cont.length);
  const quote = cont.replace(/[ \t]+$/, "");
  if (quote && line.startsWith(quote)) return line.slice(quote.length);
  return line.replace(/^[ \t]+/, "");
}

/**
 * Math inside a table row: GFM splits cells at `|` before math is parsed, so `|` (and `\|`, which
 * models write to escape the pipe for the table) becomes `\vert{}`.
 */
function tableSafe(tex: string, row: boolean): string {
  return row ? tex.replace(/\\?\|/g, "\\vert{}") : tex;
}

function isTableRow(index: LineIndex, pos: number): boolean {
  const start = lineStartOf(index, pos);
  return /^[ \t]*\|/.test(index.text.slice(start, Math.min(index.text.length, start + 64)));
}

// ---------------------------------------------------------------------------
// pass 1: \[ … \] and \( … \)
// ---------------------------------------------------------------------------

function convertBackslashDelimiters(text: string): { text: string; changed: boolean } {
  if (!text.includes("\\[") && !text.includes("\\(")) return { text, changed: false };
  const regions = scanCodeRegions(text);
  const opensDisplay = positionsOf(text, "\\[", regions);
  const closesDisplay = positionsOf(text, "\\]", regions);
  const opensInline = positionsOf(text, "\\(", regions);
  const closesInline = positionsOf(text, "\\)", regions);
  if ((opensDisplay.length === 0 || closesDisplay.length === 0) && (opensInline.length === 0 || closesInline.length === 0)) {
    return { text, changed: false };
  }
  const blanks = blankLineStarts(text);
  const lineIndex = lineIndexOf(text);
  type Hit = { start: number; end: number; replacement: string };
  const hits: Hit[] = [];
  const opens = [
    ...opensDisplay.map((pos) => ({ pos, display: true })),
    ...opensInline.map((pos) => ({ pos, display: false })),
  ].sort((a, b) => a.pos - b.pos);

  let cursor = 0;
  for (const open of opens) {
    if (open.pos < cursor) continue;
    // "arr\[0\]", "f\(x\)": Markdown-escaped brackets glued to a word, not a formula.
    if (WORD_CHAR.test(text.charAt(open.pos - 1))) continue;
    const closes = open.display ? closesDisplay : closesInline;
    const max = open.display ? MAX_DISPLAY : MAX_INLINE;
    const ci = firstAfter(closes, open.pos + 1);
    const close = closes[ci];
    if (close === undefined || close - open.pos > max || crossesBlank(blanks, open.pos, close)) continue;
    const content = text.slice(open.pos + 2, close);
    if (!content.trim()) continue;
    const end = close + 2;
    if (!open.display) {
      hits.push({ start: open.pos, end, replacement: `$$${tableSafe(content.replace(/\s*\n\s*/g, " ").trim(), isTableRow(lineIndex, open.pos))}$$` });
      cursor = end;
      continue;
    }
    const lineStart = lineStartOf(lineIndex, open.pos);
    const before = text.slice(lineStart, open.pos);
    const lineEnd = lineEndOf(lineIndex, end);
    const after = text.slice(end, lineEnd);
    const prefix = PREFIX.exec(before);
    const ownLine = prefix !== null && prefix[0].length === before.length && /^[ \t]*[.,;:]?[ \t]*$/.test(after);
    if (ownLine) {
      const quote = prefix[1] ?? "";
      const marker = prefix[2];
      const cont = continuationOf(quote, marker);
      const punctuation = after.trim();
      const tex = content + (punctuation ? ` ${punctuation}` : "");
      hits.push({ start: lineStart, end: lineEnd, replacement: displayBlock(before, cont, tex) });
      cursor = lineEnd;
    } else {
      const tex = content.replace(/\s*\n\s*/g, " ").trim();
      // "see \[1\]" is an escaped reference in prose; "\[x^2\]" is a formula.
      if (!looksLikeTex(tex)) continue;
      hits.push({ start: open.pos, end, replacement: `$$\\displaystyle ${tableSafe(tex, isTableRow(lineIndex, open.pos))}$$` });
      cursor = end;
    }
  }
  if (hits.length === 0) return { text, changed: false };
  let out = "";
  let pos = 0;
  for (const hit of hits) {
    out += text.slice(pos, hit.start) + hit.replacement;
    pos = hit.end;
  }
  return { text: out + text.slice(pos), changed: true };
}

// ---------------------------------------------------------------------------
// pass 2: $$ on lines (lone-line $$x$$, multi-line $$x … y$$, unclosed openers)
// ---------------------------------------------------------------------------

/** " ." from trailing punctuation captured after a closing delimiter, or "". */
function punctuationSuffix(captured: string | undefined): string {
  const p = (captured ?? "").trim();
  return p ? ` ${p}` : "";
}

const CLOSES_LINE = /^(.*?)\$\$([ \t]*[.,;:]?[ \t]*)$/;

function convertDollarLines(text: string): { text: string; changed: boolean } {
  if (!text.includes("$$")) return { text, changed: false };
  const regions = scanCodeRegions(text);
  const lines = text.split("\n");
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  const out: string[] = [];
  let changed = false;
  // For (c): the next line that closes with "$$" and the next blank line, from each line on
  // (built once, on first use, so many openers do not rescan the lines after them).
  let nextCloser: Int32Array | null = null;
  let nextBlank: Int32Array | null = null;
  const closingLineAfter = (i: number): number => {
    if (nextCloser === null || nextBlank === null) {
      const n = lines.length;
      nextCloser = new Int32Array(n + 1).fill(n);
      nextBlank = new Int32Array(n + 1).fill(n);
      for (let k = n - 1; k >= 0; k--) {
        const candidate = lines[k]!;
        nextCloser[k] = CLOSES_LINE.test(candidate) ? k : nextCloser[k + 1]!;
        nextBlank[k] = candidate.trim() === "" ? k : nextBlank[k + 1]!;
      }
    }
    const close = nextCloser[i + 1]!;
    return close < lines.length && close < nextBlank[i + 1]! && close - i <= 200 ? close : -1;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const prefix = PREFIX.exec(line);
    const head = prefix?.[0] ?? "";
    const rest = line.slice(head.length);
    if (!rest.startsWith("$$") || inCode(regions, starts[i]! + head.length) || isEscaped(line, head.length)) {
      out.push(line);
      continue;
    }
    const cont = continuationOf(prefix?.[1] ?? "", prefix?.[2]);
    const inner = rest.slice(2);

    // (a) A one-line $$x$$ (only punctuation after it): display block. (Plain string search: a
    // regex with two lazy groups is quadratic on a long line.)
    const closeAt = inner.indexOf("$$");
    if (closeAt !== -1) {
      const tex = inner.slice(0, closeAt);
      const tail = inner.slice(closeAt + 2);
      if (/[^$\s]/.test(tex) && /^[ \t]*[.,;:]?[ \t]*$/.test(tail)) {
        out.push(displayBlock(head, cont, tex + punctuationSuffix(tail)));
        changed = true;
        continue;
      }
    }

    // (b) "$$" alone opens a math fence: find its closing line (a "content$$" line is split).
    if (inner.trim() === "") {
      let j = i + 1;
      for (; j < lines.length; j++) {
        const next = lines[j]!;
        const body = next.slice((PREFIX.exec(next)?.[0] ?? "").length).trim();
        if (body === "$$" || next.trim() === "$$") break;
        const m = /^(.*[^$\s])\$\$([ \t]*[.,;:]?[ \t]*)$/.exec(next);
        if (m && !inCode(regions, starts[j]!)) {
          lines[j] = `${m[1]!}${punctuationSuffix(m[2])}\n${cont}$$`;
          changed = true;
          break;
        }
      }
      if (j >= lines.length) {
        // Never closed: keep it text so it does not swallow the rest of the reply.
        out.push(`${head}\\$$`);
        changed = true;
        continue;
      }
      for (let k = i; k <= j; k++) out.push(lines[k]!);
      i = j;
      continue;
    }

    // (c) "$$x + y" starting a line and closing "… z$$" on a later line before a blank line.
    if (inner.includes("$$")) {
      out.push(line); // inline text math followed by more text
      continue;
    }
    const closeLine = closingLineAfter(i);
    if (closeLine === -1) {
      out.push(line);
      continue;
    }
    const m = CLOSES_LINE.exec(lines[closeLine]!)!;
    const content = [inner, ...lines.slice(i + 1, closeLine), m[1]!].join("\n");
    out.push(displayBlock(head, cont, content + punctuationSuffix(m[2])));
    changed = true;
    i = closeLine;
  }
  if (!changed) return { text, changed: false };
  return { text: out.join("\n"), changed: true };
}

// ---------------------------------------------------------------------------
// pass 3: $x$ under Pandoc rules
// ---------------------------------------------------------------------------

const TEX_LIKE = /[\\^_{}=<>+]/;
const SINGLE_LETTER = /^[A-Za-z][′']*$/;

function looksLikeTex(content: string): boolean {
  return TEX_LIKE.test(content) || SINGLE_LETTER.test(content);
}

function isSpace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "";
}

/** Word endings a formula may carry: "$n$th", "$k$s". */
const ORDINAL_SUFFIX = /^(?:th|st|nd|rd|s)(?![A-Za-z0-9_])/;
const ENDS_IN_OPERATOR = /[=+\-*/<>]$/;

/**
 * Whether `$content$` (closing `$` at `close`) reads as a formula and not as shell or spreadsheet
 * text: the closing `$` must not start a word ("$PATH=$HOME", "A=$B+$C"), and a formula does not
 * end in an operator ("PATH=", "B+").
 */
function isFormulaSpan(text: string, close: number, content: string): boolean {
  if (/[A-Za-z_]/.test(text.charAt(close + 1)) && !ORDINAL_SUFFIX.test(text.slice(close + 1, close + 4))) return false;
  const tex = content.trim();
  return !(tex.length >= 2 && ENDS_IN_OPERATOR.test(tex));
}

/** Ranges already inside $$…$$ (pairs of `$$` outside code). */
export function doubleDollarRanges(text: string, regions: readonly CodeRegion[]): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  let open = -1;
  for (let i = text.indexOf("$$"); i !== -1; i = text.indexOf("$$", i)) {
    let run = 2;
    while (text.charAt(i + run) === "$") run++;
    if (isEscaped(text, i) || inCode(regions, i)) {
      i += run;
      continue;
    }
    if (open === -1) {
      open = i;
    } else {
      ranges.push([open, i + run]);
      open = -1;
    }
    i += run;
  }
  return ranges;
}

function convertSingleDollars(text: string): { text: string; changed: boolean } {
  if (!/(?:^|[^$])\$(?!\$)/.test(text)) return { text, changed: false };
  const regions = scanCodeRegions(text);
  const doubles = doubleDollarRanges(text, regions);
  const lineIndex = lineIndexOf(text);
  let d = 0;
  const hits: Array<[number, number]> = [];
  let i = text.indexOf("$");
  while (i !== -1) {
    while (d < doubles.length && doubles[d]![1] <= i) d++;
    const inDouble = d < doubles.length && doubles[d]![0] <= i;
    const single = text.charAt(i - 1) !== "$" && text.charAt(i + 1) !== "$";
    if (inDouble || !single || isEscaped(text, i) || inCode(regions, i) || isSpace(text.charAt(i + 1))) {
      i = text.indexOf("$", i + 1);
      continue;
    }
    // Find the closing $ on the same line within MAX_DOLLAR chars.
    let j = i + 1;
    let close = -1;
    const limit = Math.min(text.length, i + 1 + MAX_DOLLAR);
    for (; j < limit; j++) {
      const ch = text.charAt(j);
      if (ch === "\n") break;
      if (ch === "$") {
        if (text.charAt(j + 1) === "$" || isEscaped(text, j)) break;
        if (!isSpace(text.charAt(j - 1)) && !/\d/.test(text.charAt(j + 1))) close = j;
        break;
      }
    }
    if (close === -1) {
      // This $ cannot open; the next $ (if any) may.
      i = j < text.length && text.charAt(j) === "$" ? j : text.indexOf("$", j);
      continue;
    }
    const content = text.slice(i + 1, close);
    if (looksLikeTex(content) && isFormulaSpan(text, close, content) && !inCode(regions, close)) {
      hits.push([i, close]);
      i = text.indexOf("$", close + 1);
    } else {
      i = close; // the closing $ may open the next span
    }
  }
  if (hits.length === 0) return { text, changed: false };
  let out = "";
  let pos = 0;
  for (const [start, close] of hits) {
    const content = text.slice(start + 1, close);
    out += `${text.slice(pos, start)}$$${tableSafe(content, isTableRow(lineIndex, start))}$$`;
    pos = close + 1;
  }
  return { text: out + text.slice(pos), changed: true };
}

// ---------------------------------------------------------------------------
// pass 4: heal an unclosed trailing $$
// ---------------------------------------------------------------------------

function healTrailingDollars(text: string): string {
  if (!text.includes("$$")) return text;
  const regions = scanCodeRegions(text);
  let open = -1;
  for (let i = text.indexOf("$$"); i !== -1; ) {
    let run = 2;
    while (text.charAt(i + run) === "$") run++;
    if (!isEscaped(text, i) && !inCode(regions, i)) open = open === -1 ? i : -1;
    i = text.indexOf("$$", i + run);
  }
  if (open === -1) return text;
  return `${text.slice(0, open)}\\${text.slice(open)}`;
}

/**
 * Normalise math delimiters (see the module comment). `heal`: the text may end mid-formula
 * (streaming, stopped, cut off), so an unclosed trailing `$$` stays text.
 */
export function normalizeMath(text: string, opts: { heal?: boolean } = {}): MathResult {
  if (!text.includes("$") && !text.includes("\\[") && !text.includes("\\(")) return { text, hasMath: false };
  let s = text;
  // `$$` lines first: a `\(x\)` that fills a line becomes `$$x$$` below and must stay inline.
  s = convertDollarLines(s).text;
  s = convertBackslashDelimiters(s).text;
  s = convertSingleDollars(s).text;
  if (opts.heal) s = healTrailingDollars(s);
  const hasMath = s.includes("$$") && doubleDollarRanges(s, scanCodeRegions(s)).length > 0;
  return { text: s, hasMath };
}
