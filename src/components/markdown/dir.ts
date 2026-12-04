/**
 * Text direction for Markdown (spec §7 RTL, critique render#12): the direction of the first strong
 * character, skipping code, math, citation chips and the caret. Used for the explicit `dir` of
 * lists, tables and block quotes (whose items would otherwise each pick their own side), for the
 * `dir="auto"` decision on paragraphs, headings and cells, and for plain-text fallbacks.
 */
import type { Element as HastElement, ElementContent, Root as HastRoot } from "hast";
import { doubleDollarRanges } from "./math";
import { scanCodeRegions } from "./regions";

export type TextDir = "ltr" | "rtl";

const LETTER_OR_MARK = /[\p{L}\u200e\u200f\u061c]/gu;

/** Direction of one strong character (a letter, LRM, RLM or ALM), or null when it is not strong. */
export function strongDirOf(code: number): TextDir | null {
  if (code === 0x200e) return "ltr";
  if (code === 0x200f || code === 0x061c) return "rtl";
  if (code < 0x0590) return "ltr";
  if (
    (code >= 0x0590 && code <= 0x08ff) || // Hebrew, Arabic, Syriac, Thaana, NKo, Samaritan, Mandaic, Arabic ext.
    (code >= 0xfb1d && code <= 0xfdff) || // Hebrew / Arabic presentation forms A
    (code >= 0xfe70 && code <= 0xfeff) || // Arabic presentation forms B
    (code >= 0x10800 && code <= 0x10fff) || // historic RTL scripts
    (code >= 0x1e800 && code <= 0x1efff) // Adlam, Mende Kikakui, Arabic math
  ) {
    return "rtl";
  }
  return "ltr";
}

/** Direction of the first strong character of `text` in [from, to), or null. */
export function firstStrongDir(text: string, from = 0, to = text.length): TextDir | null {
  LETTER_OR_MARK.lastIndex = from;
  const m = LETTER_OR_MARK.exec(text);
  if (!m || m.index >= to) return null;
  return strongDirOf(m[0].codePointAt(0) ?? 0);
}

// Link syntax patterns (sticky). Every repeat that can fail after a long run is bounded, so a
// failed check reads at most a few KB.
/** A link or image destination with an optional title, after its "](": `url)`, `<url> "title")`. */
const DESTINATION =
  /[ \t]{0,64}(?:<[^<>\n]{0,2048}>|[^\s()]{0,2048}(?:\([^\s()]{0,2048}\)[^\s()]{0,2048}){0,8})(?:[ \t]{1,64}(?:"[^"\n]{0,512}"|'[^'\n]{0,512}'|\([^()\n]{0,512}\)))?[ \t]{0,64}\)/y;
/** An image's alt text from its first letter through the "](" (then a destination follows). */
const ALT_REST = /[^\]\n]{0,1000}\]\(/y;
/** From its "<": an autolink (`<https://…>`, `<a@b.example>`) or a `<br>` tag (a line break). */
const ANGLE = /<(?:[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]{0,2048}|[^\s<>@]{1,256}@[^\s<>]{1,256}|\/?br[ \t]{0,8}\/?)>/iy;
/** A bare URL (a GFM autolink literal), from its first letter. */
const BARE_URL = /(?:https?:\/\/|www\.|mailto:)[^\s<]*/iy;
/** The rest of a footnote label (`[^note]`), from its first letter through the "]". */
const FOOTNOTE_REST = /[^\]\s]{0,256}\]/y;
/** Link syntax skipped before the first letter decides anyway (bounds the work on hostile text). */
const MAX_SKIPS = 128;

function matchEnd(re: RegExp, text: string, from: number): number {
  re.lastIndex = from;
  return re.test(text) ? re.lastIndex : -1;
}

/**
 * End of the link syntax that holds the letter at `at`, or -1 when the letter is text: a link or
 * image destination and its title, a whole image (rendered as a chip), an autolink, a bare URL or
 * a footnote label. Link text is text. [gapStart, at) holds no letters, so the checks look at the
 * stretch since the previous letter plus a bounded distance ahead.
 */
function linkSyntaxEnd(text: string, at: number, gapStart: number): number {
  const gap = text.slice(gapStart, at);
  const dest = gap.lastIndexOf("](");
  if (dest !== -1) {
    const end = matchEnd(DESTINATION, text, gapStart + dest + 2);
    if (end > at) return end;
  }
  const image = gap.lastIndexOf("![");
  if (image !== -1 && !gap.includes("]", image)) {
    const alt = matchEnd(ALT_REST, text, at);
    if (alt !== -1) {
      const end = matchEnd(DESTINATION, text, alt);
      if (end !== -1) return end;
    }
  }
  const angle = gap.lastIndexOf("<");
  if (angle !== -1) {
    const end = matchEnd(ANGLE, text, gapStart + angle);
    if (end > at) return end;
  }
  const footnote = gap.lastIndexOf("[^");
  if (footnote !== -1 && !/[\]\s]/.test(gap.slice(footnote + 2))) {
    const end = matchEnd(FOOTNOTE_REST, text, at);
    if (end !== -1) return end;
  }
  if (!/[A-Za-z0-9]/.test(text.charAt(at - 1))) {
    const end = matchEnd(BARE_URL, text, at);
    if (end !== -1) return end;
  }
  return -1;
}

/**
 * Direction of Markdown source: the first strong character outside code (fences, inline spans),
 * `$$` math, citation markers (private-use characters, never letters), task-list boxes (`[x]`) and
 * link syntax (destinations, images, autolinks, bare URLs, footnote labels), so a Hebrew reply that
 * starts with "[1](https://…)" or an image is still RTL.
 */
export function detectDir(text: string): TextDir | null {
  if (!text) return null;
  const regions = scanCodeRegions(text);
  const math = text.includes("$$") ? doubleDollarRanges(text, regions) : [];
  let r = 0;
  let k = 0;
  // Start of the letter-free stretch before the current letter.
  let gapStart = 0;
  let skips = 0;
  LETTER_OR_MARK.lastIndex = 0;
  for (let m = LETTER_OR_MARK.exec(text); m; m = LETTER_OR_MARK.exec(text)) {
    const at = m.index;
    while (r < regions.length && regions[r]!.end <= at) r++;
    if (r < regions.length && regions[r]!.start <= at) {
      LETTER_OR_MARK.lastIndex = gapStart = regions[r]!.end;
      continue;
    }
    while (k < math.length && math[k]![1] <= at) k++;
    if (k < math.length && math[k]![0] <= at) {
      LETTER_OR_MARK.lastIndex = gapStart = math[k]![1];
      continue;
    }
    if ((m[0] === "x" || m[0] === "X") && text.charAt(at - 1) === "[" && text.charAt(at + 1) === "]") {
      gapStart = at + 1;
      continue;
    }
    const skip = skips < MAX_SKIPS ? linkSyntaxEnd(text, at, gapStart) : -1;
    if (skip > at) {
      skips++;
      LETTER_OR_MARK.lastIndex = gapStart = skip;
      continue;
    }
    return strongDirOf(m[0].codePointAt(0) ?? 0);
  }
  return null;
}

function classList(node: HastElement): readonly string[] {
  // Typed as string[], but be lenient with plugins that set a string.
  const value: unknown = node.properties.className;
  return Array.isArray(value) ? value.map(String) : typeof value === "string" ? value.split(/\s+/) : [];
}

/** Elements whose text never decides the direction: code, math, chips, the caret, images, inputs. */
function isSkipped(node: HastElement): boolean {
  const tag = node.tagName;
  if (tag === "pre" || tag === "code" || tag === "img" || tag === "input" || tag === "kbd" || tag === "samp") return true;
  if (tag === "span") {
    const classes = classList(node);
    return classes.includes("md-cite-marker") || classes.includes("md-caret") || classes.includes("katex");
  }
  return false;
}

function walk(nodes: readonly ElementContent[]): TextDir | null {
  for (const node of nodes) {
    if (node.type === "text") {
      const dir = firstStrongDir(node.value);
      if (dir) return dir;
    } else if (node.type === "element" && !isSkipped(node)) {
      const dir = walk(node.children);
      if (dir) return dir;
    }
  }
  return null;
}

/** Direction of the first strong character in a hast subtree (skipping code, math, chips), or null. */
export function hastDir(node: HastElement | HastRoot): TextDir | null {
  return walk(node.children as ElementContent[]);
}
