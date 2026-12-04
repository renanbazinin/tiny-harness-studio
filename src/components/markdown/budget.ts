/**
 * Parse-cost guard (spec §7 Performance). The 80K-character / 3K-line cap limits a reply's size,
 * not what it costs to parse. micromark is quadratic on some inputs: an emphasis closer walks back
 * over the paragraph's events to its opener (to the start when there is none), so does "]" to its
 * "[", and an unclosed code span, `$$` math span or `<!--` scans to the end of the paragraph. Deep
 * nesting costs more per level, and GFM pads every table row to the header's width. "*a_ " ×
 * 20,000 takes over a minute, a 6 KB reply can become a table of a million cells, and "- " × 8 on
 * each of 2,000 lines is 16,000 nested list items (over 2 s).
 *
 * So each block's cost is estimated in one linear pass before it is parsed, and a block over budget
 * is shown as plain text (the same fallback as a parser error):
 *
 *   inline   per paragraph (list item, heading, table row), the steps of those walks and scans,
 *            simulated with the same pairing (matched pairs are cheap); summed per block
 *            (MAX_BLOCK_COST) and over the reply in order (MAX_REPLY_COST);
 *   nesting  block quotes plus list items, from each line's markers and indentation (MAX_NESTING);
 *   nodes    table cells (header cells × rows, as GFM pads short rows) plus the list items and
 *            block quotes each line opens, over the reply in order (MAX_NODES).
 *
 * Code blocks are skipped (their text is not parsed inline), except a fence whose opener is
 * indented 4+ columns right after a text line: Markdown reads that as more paragraph text.
 * Real replies stay far below the limits; only adversarial text reaches them.
 */
import type { MarkdownBlock } from "./blocks";
import { isDelimiterRow, tableCells } from "./normalize";
import type { CodeRegion } from "./regions";

/**
 * Most estimated parse steps in one block. A step is 5 to 50 ns of micromark time for a walk (most
 * often about 10) and about 130 ns for an HTML scan, so this is at most a quarter of a second.
 */
export const MAX_BLOCK_COST = 2_000_000;
/** Most estimated parse steps over all blocks rendered as Markdown. */
export const MAX_REPLY_COST = 8_000_000;
/** Deepest block-quote and list nesting. */
export const MAX_NESTING = 32;
/** Most table cells and opened containers over all blocks rendered as Markdown (about 1 s of rendering). */
export const MAX_NODES = 12_000;

const SPACE = 32;
const TAB = 9;
const NEWLINE = 10;

export type BlockCost = {
  /** Estimated inline parse steps. */
  cost: number;
  /** Deepest nesting of block quotes and list items (an upper bound). */
  depth: number;
  /**
   * Table cells (header cells × rows) plus containers opened per line: a list item or a block quote
   * counts 1, and one nested inside another opened on the same line 2 (a new list and its item).
   */
  nodes: number;
};

// ---------------------------------------------------------------------------
// inline cost of one paragraph
// ---------------------------------------------------------------------------

function isWhitespace(code: number): boolean {
  return code === SPACE || code === TAB || code === NEWLINE || Number.isNaN(code);
}

/** ASCII punctuation (CommonMark's flanking rules; other scripts count as letters). */
function isPunctuation(code: number): boolean {
  return (code >= 33 && code <= 47) || (code >= 58 && code <= 64) || (code >= 91 && code <= 96) || (code >= 123 && code <= 126);
}

function isTagChar(code: number): boolean {
  return (
    (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) ||
    code === 45 || code === 95 || code === 58 || code === 46 || code === 61 || code === 47 || isWhitespace(code)
  );
}

function isLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isAlphanumeric(code: number): boolean {
  return isLetter(code) || (code >= 48 && code <= 57);
}

/** "*", "_" or "~": micromark lets a run open before (close after) another one of these. */
function isAttentionMarker(code: number): boolean {
  return code === 42 || code === 95 || code === 126;
}

/** An emphasis or strikethrough run that may still open: its event index and unused length. */
type Opener = { pos: number; len: number; canClose: boolean };

/** Openers per marker ("*", "_", "~") and per (length mod 3, can close): 6 buckets each. */
function bucketOf(marker: number, len: number, canClose: boolean): number {
  return (marker === 42 ? 0 : marker === 95 ? 6 : 12) + (len % 3) * 2 + (canClose ? 1 : 0);
}

/**
 * The next offset of `needle` at or after a position. Remembers its last answer, so increasing
 * queries over a whole reply search it once (linear) instead of once per paragraph.
 */
class NextIndex {
  private readonly text: string;
  private readonly needle: string;
  private from = -1;
  private at = -1;
  constructor(text: string, needle: string) {
    this.text = text;
    this.needle = needle;
  }
  find(from: number): number {
    // No occurrence in [this.from, this.at), so the answer holds for any `from` up to it.
    if (this.from !== -1 && from >= this.from && (this.at === -1 || from <= this.at)) return this.at;
    this.from = from;
    this.at = this.text.indexOf(this.needle, from);
    return this.at;
  }
}

type Finders = {
  tick: NextIndex;
  dollars: NextIndex;
  commentEnd: NextIndex;
  piEnd: NextIndex;
  cdataEnd: NextIndex;
  gt: NextIndex;
  dquote: NextIndex;
  squote: NextIndex;
};

function findersFor(text: string): Finders {
  return {
    tick: new NextIndex(text, "`"),
    dollars: new NextIndex(text, "$$"),
    commentEnd: new NextIndex(text, "-->"),
    piEnd: new NextIndex(text, "?>"),
    cdataEnd: new NextIndex(text, "]]>"),
    gt: new NextIndex(text, ">"),
    dquote: new NextIndex(text, '"'),
    squote: new NextIndex(text, "'"),
  };
}

/** Runs of `code` (length ≥ `min`) in [from, to), and for each the index of the next run of the same length. */
function runsOf(text: string, from: number, to: number, code: number, min: number): { pos: number[]; len: number[]; next: number[] } {
  const pos: number[] = [];
  const len: number[] = [];
  for (let i = from; i < to; ) {
    if (text.charCodeAt(i) !== code) {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < to && text.charCodeAt(j) === code) j++;
    if (j - i >= min) {
      pos.push(i);
      len.push(j - i);
    }
    i = j;
  }
  const next: number[] = new Array<number>(pos.length).fill(-1);
  const lastOfLength = new Map<number, number>();
  for (let k = pos.length - 1; k >= 0; k--) {
    next[k] = lastOfLength.get(len[k]!) ?? -1;
    lastOfLength.set(len[k]!, k);
  }
  return { pos, len, next };
}

/**
 * Estimated parse steps for one paragraph's inline content text[from, to): emphasis, strikethrough
 * and label closers walk back over the events to their opener (all of them when there is none);
 * an unclosed code span, `$$` span, comment, processing instruction or quoted attribute scans to
 * the end. Runs pair as in micromark: the nearest usable opener of the same marker, skipping those
 * the rule of three rules out; a match drops the openers inside it, and a run that pairs again
 * walks back over the spans it already made. So ordinary formatting costs a few steps per
 * delimiter. Events: 2 per run, word, line ending or other token, 8 more per span. Linear time.
 */
export function inlineCost(text: string, from: number, to: number, finders: Finders = findersFor(text)): number {
  let cost = 0;
  let events = 0;
  const buckets: Opener[][] = Array.from({ length: 18 }, () => []);
  const labels: number[] = [];
  const firstTick = finders.tick.find(from);
  const firstDollars = finders.dollars.find(from);
  const ticks = firstTick !== -1 && firstTick < to ? runsOf(text, firstTick, to, 96, 1) : null;
  const dollars = firstDollars !== -1 && firstDollars < to ? runsOf(text, firstDollars, to, 36, 2) : null;
  let tick = 0;
  let dollar = 0;

  let i = from;
  while (i < to) {
    const c = text.charCodeAt(i);
    if (isAlphanumeric(c)) {
      // A word is one data token (GFM's autolink literals break text at word starts).
      if (i === from || !isAlphanumeric(text.charCodeAt(i - 1))) events += 2;
      i++;
    } else if (c === 92 /* \ */) {
      i += isPunctuation(text.charCodeAt(i + 1)) ? 2 : 1;
    } else if (c === NEWLINE) {
      events += 2;
      i++;
    } else if ((c === 96 && ticks) || (c === 36 && dollars)) {
      // Code span / inline math: matched with the next run of the same length, else scans to the end.
      const runs = c === 96 ? ticks! : dollars!;
      let k = c === 96 ? tick : dollar;
      while (k < runs.pos.length && runs.pos[k]! < i) k++;
      if (k < runs.pos.length && runs.pos[k] === i) {
        const close = runs.next[k]!;
        if (close !== -1) {
          cost += runs.pos[close]! - i;
          i = runs.pos[close]! + runs.len[close]!;
        } else {
          cost += to - i;
          i += runs.len[k]!;
        }
      } else {
        i++;
      }
      if (c === 96) tick = k;
      else dollar = k;
      events += 2;
    } else if (c === 60 /* < */) {
      i = htmlCost(text, i, to, finders, (steps) => (cost += steps));
      events += 2;
    } else if (c === 42 || c === 95 || c === 126) {
      let j = i + 1;
      while (j < to && text.charCodeAt(j) === c) j++;
      const run = j - i;
      const before = i > from ? text.charCodeAt(i - 1) : Number.NaN;
      const after = j < to ? text.charCodeAt(j) : Number.NaN;
      i = j;
      events += 2;
      if (c === 126 && run !== 2) continue; // "~" alone or "~~~": text
      const left = (!isWhitespace(after) && (!isPunctuation(after) || isWhitespace(before) || isPunctuation(before))) || isAttentionMarker(after);
      const right = (!isWhitespace(before) && (!isPunctuation(before) || isWhitespace(after) || isPunctuation(after))) || isAttentionMarker(before);
      const canOpen = c === 95 ? left && (!right || isWhitespace(before) || isPunctuation(before)) : left;
      const canClose = c === 95 ? right && (!left || isWhitespace(after) || isPunctuation(after)) : right;
      let rest = run;
      while (canClose && rest > 0) {
        // The nearest opener of this marker that the rule of three allows: "~~" pairs with any.
        let best: Opener | undefined;
        let bucket = -1;
        const first = bucketOf(c, 0, false);
        for (let b = first; b < first + 6; b++) {
          const stack = buckets[b]!;
          const top = stack[stack.length - 1];
          if (top === undefined || (best !== undefined && top.pos < best.pos)) continue;
          const mod = (b - first) >> 1;
          if (c !== 126 && ((b & 1) === 1 || canOpen) && rest % 3 !== 0 && (mod + rest) % 3 === 0) continue;
          best = top;
          bucket = b;
        }
        if (best === undefined) {
          cost += events; // walks back to the paragraph's start
          break;
        }
        cost += events - best.pos;
        // The openers after it are inside the new span: none of them can pair any more.
        for (const stack of buckets) {
          while (stack.length > 0 && stack[stack.length - 1]!.pos > best.pos) stack.pop();
        }
        buckets[bucket]!.pop();
        const use = c === 126 || (best.len > 1 && rest > 1) ? 2 : 1;
        best.len -= use;
        rest -= use;
        if (best.len > 0) buckets[bucketOf(c, best.len, best.canClose)]!.push(best);
        events += 8; // the span's group, sequences and text
      }
      if (canOpen && rest > 0) buckets[bucketOf(c, rest, canClose)]!.push({ pos: events, len: rest, canClose });
    } else if (c === 91 /* [ */) {
      labels.push(events);
      events += 2;
      i++;
    } else if (c === 93 /* ] */) {
      const opener = labels.pop();
      cost += opener === undefined ? events : events - opener;
      events += 2;
      i++;
    } else {
      i++;
    }
  }
  return cost;
}

/** Cost of the HTML-like construct at `i` ("<"); returns the offset to go on from. */
function htmlCost(text: string, i: number, to: number, finders: Finders, add: (steps: number) => void): number {
  const scanTo = (end: number, skip: number): number => {
    if (end !== -1 && end < to) {
      add(end - i);
      return end + skip; // the construct is taken whole
    }
    add(to - i);
    return i + 1;
  };
  if (text.startsWith("<!--", i)) return scanTo(finders.commentEnd.find(i + 4), 3);
  if (text.startsWith("<?", i)) return scanTo(finders.piEnd.find(i + 2), 2);
  if (text.startsWith("<![CDATA[", i)) return scanTo(finders.cdataEnd.find(i + 9), 3);
  if (text.charCodeAt(i + 1) === 33 /* ! */ && isLetter(text.charCodeAt(i + 2))) return scanTo(finders.gt.find(i + 2), 1);
  const start = text.charCodeAt(i + 1) === 47 /* / */ ? i + 2 : i + 1;
  if (!isLetter(text.charCodeAt(start))) return i + 1;
  // A tag or autolink: its name and attributes, quoted values to their closing quote.
  let j = start;
  while (j < to) {
    const code = text.charCodeAt(j);
    if (code === 34 || code === 39) {
      const quote = (code === 34 ? finders.dquote : finders.squote).find(j + 1);
      j = quote === -1 || quote >= to ? to : quote + 1;
    } else if (isTagChar(code)) {
      j++;
    } else {
      break;
    }
  }
  add(j - i);
  return i + 1;
}

// ---------------------------------------------------------------------------
// blocks
// ---------------------------------------------------------------------------

/** Offset after a list marker and one space at `i` ("- ", "* ", "+ ", "12. ", "3) "), or -1. */
function listMarkerEnd(text: string, i: number, lineEnd: number): number {
  let j = i;
  const c = text.charCodeAt(j);
  if (c === 45 || c === 42 || c === 43) {
    j++;
  } else {
    while (j < lineEnd && j - i < 10 && text.charCodeAt(j) >= 48 && text.charCodeAt(j) <= 57) j++;
    if (j === i || j - i > 9 || (text.charCodeAt(j) !== 46 && text.charCodeAt(j) !== 41)) return -1;
    j++;
  }
  if (j >= lineEnd) return j;
  const after = text.charCodeAt(j);
  return after === SPACE || after === TAB ? j + 1 : -1;
}

/**
 * Whether the parser also sees this code region as code: indented code and fences do, except a
 * fence opened 4+ columns in (after block-quote markers) right after a non-blank line, which is a
 * lazy paragraph continuation for Markdown.
 */
function parsedAsCode(text: string, region: CodeRegion): boolean {
  if (region.kind !== "fence") return true;
  let i = region.start;
  let cols = 0;
  for (;;) {
    const c = text.charCodeAt(i);
    if (c === SPACE || c === TAB) {
      cols += c === TAB ? 4 - (cols % 4) : 1;
      i++;
    } else if (c === 62 /* > */) {
      cols = 0;
      i++;
    } else {
      break;
    }
  }
  if (cols < 4 || region.start === 0) return true;
  const prevEnd = region.start - 1;
  const prevStart = text.lastIndexOf("\n", prevEnd - 1) + 1;
  return text.slice(prevStart, prevEnd).trim() === "";
}

const HEADING = /^#{1,6}(?:[ \t]|$)/;
/** First characters of a delimiter row: "|", ":" or "-". */
const DELIMITER_ROW_START: ReadonlySet<number> = new Set([124, 58, 45]);

/**
 * Estimate the parse cost of text[start, end) (one block). `code`: the fence and indented-code
 * regions of the whole text, sorted.
 */
export function measureBlock(text: string, start: number, end: number, code: readonly CodeRegion[], finders: Finders = findersFor(text)): BlockCost {
  let cost = 0;
  let depth = 0;
  let nodes = 0;
  // Block quotes before the first list marker on the previous line (this line continues them).
  let prevLead = 0;
  // The paragraph being read: from its first content character to the end of its last line.
  let chunkStart = -1;
  let chunkEnd = -1;
  const endChunk = () => {
    if (chunkStart !== -1) cost += inlineCost(text, chunkStart, chunkEnd, finders);
    chunkStart = -1;
  };
  const addToChunk = (from: number, to: number) => {
    if (chunkStart === -1) chunkStart = from;
    chunkEnd = to;
  };
  let r = 0;
  while (r < code.length && !code[r]!.open && code[r]!.end <= start) r++;
  let trusted = -1;
  let trust = true;
  // The open table's header cells (0: none), and the previous line's content (a header row).
  let tableColumns = 0;
  let prevContentStart = -1;
  let prevContentEnd = -1;

  let lineStart = start;
  while (lineStart <= end) {
    const nl = text.indexOf("\n", lineStart);
    const lineEnd = nl === -1 || nl > end ? end : nl;

    while (r < code.length && !code[r]!.open && code[r]!.end <= lineStart) r++;
    const region = code[r];
    if (region && region.start <= lineStart && (region.open || lineStart < region.end)) {
      if (trusted !== r) {
        trusted = r;
        trust = parsedAsCode(text, region);
      }
      if (trust) {
        endChunk();
        tableColumns = 0;
        prevContentStart = -1;
        prevLead = 0;
        if (lineEnd >= end) break;
        lineStart = lineEnd + 1;
        continue;
      }
    }

    // Container prefix: indentation, block-quote markers, list markers.
    let i = lineStart;
    let columns = 0;
    let quotes = 0;
    let lead = 0;
    let markers = 0;
    while (i < lineEnd) {
      const c = text.charCodeAt(i);
      if (c === SPACE || c === TAB) {
        columns += c === TAB ? 4 : 1;
        i++;
      } else if (c === 62 /* > */) {
        quotes++;
        if (markers === 0) lead++;
        i++;
        // The optional space after ">" belongs to the marker, not to the indentation.
        if (text.charCodeAt(i) === SPACE) i++;
      } else {
        const after = listMarkerEnd(text, i, lineEnd);
        if (after === -1) break;
        markers++;
        i = after;
      }
    }
    // An upper bound on the nesting: every list level is indented at least two columns.
    depth = Math.max(depth, quotes + markers + (columns >> 1));
    // Every list marker starts an item; leading quotes continue the previous line's.
    const opened = quotes + markers - Math.min(lead, prevLead);
    if (opened > 0) nodes += 2 * opened - 1;
    prevLead = lead;

    if (i >= lineEnd) {
      // Blank (or only container markers): the paragraph ends, and so does a table.
      endChunk();
      tableColumns = 0;
      prevContentStart = -1;
    } else if (tableColumns > 0 && markers === 0) {
      // A table row (as wide as the header): its own inline content.
      nodes += tableColumns;
      endChunk();
      addToChunk(i, lineEnd);
      endChunk();
    } else if (
      prevContentStart !== -1 &&
      markers === 0 &&
      DELIMITER_ROW_START.has(text.charCodeAt(i)) &&
      isDelimiterRow(text.slice(i, lineEnd), text.slice(prevContentStart, prevContentEnd)) &&
      text.slice(prevContentStart, prevContentEnd).includes("|")
    ) {
      // The delimiter row under a header row: a table starts (the header was read as text).
      tableColumns = tableCells(text.slice(prevContentStart, prevContentEnd)).length;
      nodes += tableColumns;
      endChunk();
    } else {
      tableColumns = 0;
      const heading = text.charCodeAt(i) === 35 && HEADING.test(text.slice(i, Math.min(lineEnd, i + 8)));
      if (markers > 0 || heading) endChunk(); // a list item or heading starts a new paragraph
      addToChunk(i, lineEnd);
      if (heading) endChunk();
    }
    if (i < lineEnd) {
      prevContentStart = i;
      prevContentEnd = lineEnd;
    }
    if (lineEnd >= end) break;
    lineStart = lineEnd + 1;
  }
  endChunk();
  return { cost, depth, nodes };
}

/** Whether one block alone is over the limits. */
export function overBudget(measure: BlockCost): boolean {
  return measure.cost > MAX_BLOCK_COST || measure.depth > MAX_NESTING || measure.nodes > MAX_NODES;
}

/**
 * Mark the blocks to show as plain text: each block over the block limits, and every costly block
 * once the reply's budget is spent (in order, so a block's choice never depends on a later one and
 * stays put while the reply streams). `regions`: the code regions of `text`.
 */
export function markCostlyBlocks(text: string, blocks: MarkdownBlock[], regions: readonly CodeRegion[]): void {
  const code = regions.filter((region) => region.kind !== "inline");
  const finders = findersFor(text);
  let spent = 0;
  let spentNodes = 0;
  for (const block of blocks) {
    const measure = measureBlock(text, block.start, block.end, code, finders);
    if (overBudget(measure) || spent + measure.cost > MAX_REPLY_COST || spentNodes + measure.nodes > MAX_NODES) {
      block.plain = true;
    } else {
      spent += measure.cost;
      spentNodes += measure.nodes;
    }
  }
}
