/**
 * Grapheme-safe truncation (critique render MISSING IDEA 10): cutting a string by UTF-16 units can
 * split an emoji, a ZWJ sequence or a letter with its combining marks. Uses `Intl.Segmenter` when
 * the runtime has it, else whole code points.
 */

type Segmenter = { segment(input: string): Iterable<{ segment: string }> };

let segmenter: Segmenter | null | undefined;

function getSegmenter(): Segmenter | null {
  if (segmenter !== undefined) return segmenter;
  try {
    const Ctor = (Intl as unknown as { Segmenter?: new (locale?: string, options?: { granularity: string }) => Segmenter }).Segmenter;
    segmenter = Ctor ? new Ctor(undefined, { granularity: "grapheme" }) : null;
  } catch {
    segmenter = null;
  }
  return segmenter;
}

/** The user-perceived characters of `text` (graphemes; code points without `Intl.Segmenter`). */
export function graphemesOf(text: string, limit = Number.POSITIVE_INFINITY): string[] {
  const out: string[] = [];
  const seg = getSegmenter();
  if (seg) {
    for (const { segment } of seg.segment(text)) {
      if (out.length >= limit) break;
      out.push(segment);
    }
    return out;
  }
  for (const ch of text) {
    if (out.length >= limit) break;
    out.push(ch);
  }
  return out;
}

/**
 * `text` cut to at most `max` graphemes, ending with `ellipsis` when it was cut (the ellipsis counts
 * as one of the `max`). Trailing spaces before the ellipsis are removed.
 */
export function truncateGraphemes(text: string, max: number, ellipsis = "…"): string {
  if (max <= 0) return "";
  // A string never has more graphemes than UTF-16 units.
  if (text.length <= max) return text;
  const parts = graphemesOf(text, max + 1);
  if (parts.length <= max) return text;
  return parts.slice(0, Math.max(0, max - 1)).join("").trimEnd() + ellipsis;
}

const SPACE = /^\s/u;

/**
 * {@link truncateGraphemes} that does not cut a word in half: when the cut would fall inside a
 * word, it moves back to the space before that word, as long as at least half of the text is kept
 * (one long token such as a URL or a hash is still cut where it is). For quoted log lines and
 * passages, so "…3 consecutive interv" never happens.
 */
export function truncateAtWord(text: string, max: number, ellipsis = "…"): string {
  if (max <= 0) return "";
  if (text.length <= max) return text;
  const parts = graphemesOf(text, max + 1);
  if (parts.length <= max) return text;
  let end = Math.max(0, max - 1);
  // parts[end] is the first grapheme dropped: a space there means the cut already falls between words.
  if (!SPACE.test(parts[end]!)) {
    let start = end;
    while (start > 0 && !SPACE.test(parts[start - 1]!)) start -= 1;
    if (start >= Math.ceil(end / 2)) end = start;
  }
  return parts.slice(0, end).join("").trimEnd() + ellipsis;
}
