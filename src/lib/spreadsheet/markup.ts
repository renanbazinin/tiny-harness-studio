/**
 * A small, forgiving scanner for the markup inside spreadsheet exports: HTML tables saved as
 * `.xls`, Excel 2003 XML (SpreadsheetML) and the XML parts of an `.xlsx`. It walks the text once
 * and reports open tags, close tags and text (entities decoded) to a handler; it builds no tree.
 *
 * Why not `DOMParser`: the same code then runs in the browser and in the unit tests (Node has no
 * DOM), and it tolerates what real exports contain: unquoted attributes, `<td>` and `<tr>` left
 * open, Office conditional comments (`<!--[if gte mso 9]>…<![endif]-->`, `<![if …]>`).
 *
 * Tag and attribute names are reported lowercased and without a namespace prefix (`ss:Index` →
 * `index`, `<x:Name>` → `name`), which is all the readers need.
 */

export type MarkupAttributes = ReadonlyMap<string, string>;

/**
 * Throws a RangeError (shown as "too large") for a row or column past Excel's own sheet size: a few
 * bytes naming row 100,000,000 would otherwise fill memory with empty rows.
 */
export function withinSheet(row: number, column = 0): void {
  if (row > 1_048_576 || column >= 16_384) throw new RangeError("The sheet is larger than Excel allows.");
}

export type MarkupHandler = {
  open?(name: string, attributes: MarkupAttributes, selfClosing: boolean): void;
  close?(name: string): void;
  text?(text: string): void;
};

/** HTML elements whose content is raw text to skip (never cell text). */
const RAW_TEXT_ELEMENTS = new Set(["script", "style", "title", "textarea", "xml"]);

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  shy: "",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  laquo: "«",
  raquo: "»",
  bull: "•",
  middot: "·",
  euro: "€",
  pound: "£",
  yen: "¥",
  cent: "¢",
  copy: "©",
  reg: "®",
  trade: "™",
  deg: "°",
  times: "×",
  divide: "÷",
  plusmn: "±",
  sect: "§",
  para: "¶",
  frac12: "½",
  frac14: "¼",
  frac34: "¾",
  lrm: "\u200e",
  rlm: "\u200f",
  zwj: "\u200d",
  zwnj: "\u200c",
};

/** Decode character references (`&#1488;`, `&#x5D0;`) and the common named ones; others stay as written. */
export function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[body] ?? NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/** `ss:Index` → `index`, `<x:Name>` → `name`. */
function localName(name: string): string {
  const colon = name.lastIndexOf(":");
  return (colon === -1 ? name : name.slice(colon + 1)).toLowerCase();
}

const ATTRIBUTE = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/g;

function parseAttributes(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  ATTRIBUTE.lastIndex = 0;
  for (let match = ATTRIBUTE.exec(source); match; match = ATTRIBUTE.exec(source)) {
    const name = localName(match[1] ?? "");
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    // The first one wins, as in HTML; a namespaced duplicate (`ss:Index` beside `Index`) is the same value.
    if (name && !attributes.has(name)) attributes.set(name, decodeEntities(value));
  }
  return attributes;
}

/**
 * Scan `source` and report its tags and text. `html` turns on the HTML rules: the content of
 * `<script>`, `<style>`, `<title>`, `<textarea>` and `<xml>` is skipped. Comments, processing
 * instructions and declarations are skipped; CDATA is text.
 */
export function scanMarkup(source: string, handler: MarkupHandler, options: { html?: boolean } = {}): void {
  const html = options.html === true;
  const length = source.length;
  let at = 0;
  while (at < length) {
    const lt = source.indexOf("<", at);
    const textEnd = lt === -1 ? length : lt;
    if (textEnd > at) handler.text?.(decodeEntities(source.slice(at, textEnd)));
    if (lt === -1) return;
    const next = source[lt + 1];
    if (source.startsWith("<!--", lt)) {
      const end = source.indexOf("-->", lt + 4);
      at = end === -1 ? length : end + 3;
      continue;
    }
    if (source.startsWith("<![CDATA[", lt)) {
      const end = source.indexOf("]]>", lt + 9);
      handler.text?.(source.slice(lt + 9, end === -1 ? length : end));
      at = end === -1 ? length : end + 3;
      continue;
    }
    if (next === "!" || next === "?") {
      // <!DOCTYPE …>, <![if !supportMisc]>, <![endif]>, <?xml …?>, <?mso-application …?>
      const end = source.indexOf(">", lt + 2);
      at = end === -1 ? length : end + 1;
      continue;
    }
    const closing = next === "/";
    const nameStart = closing ? lt + 2 : lt + 1;
    const first = source[nameStart];
    if (first === undefined || !/[A-Za-z_]/.test(first)) {
      // A bare "<" in text ("a < b").
      handler.text?.("<");
      at = lt + 1;
      continue;
    }
    const end = tagEnd(source, nameStart);
    const inner = source.slice(nameStart, end === -1 ? length : end);
    at = end === -1 ? length : end + 1;
    const nameMatch = /^[^\s/>]+/.exec(inner);
    const name = localName(nameMatch ? nameMatch[0] : inner);
    if (closing) {
      handler.close?.(name);
      continue;
    }
    const selfClosing = inner.endsWith("/");
    const attributeSource = inner.slice(nameMatch ? nameMatch[0].length : inner.length, selfClosing ? -1 : undefined);
    handler.open?.(name, parseAttributes(attributeSource), selfClosing);
    if (selfClosing) handler.close?.(name);
    else if (html && RAW_TEXT_ELEMENTS.has(name)) {
      // Search from here (lastIndex), without copying the rest of the page for each element.
      const close = new RegExp(`</(?:[\\w-]+:)?${name}\\s*>`, "gi");
      close.lastIndex = at;
      const found = close.exec(source);
      at = found ? found.index + found[0].length : length;
      handler.close?.(name);
    }
  }
}

/** Index of the ">" that ends the tag whose name starts at `from`, skipping quoted attribute values. */
function tagEnd(source: string, from: number): number {
  let quote: string | undefined;
  for (let at = from; at < source.length; at += 1) {
    const character = source[at];
    if (quote) {
      if (character === quote) quote = undefined;
    } else if (character === '"' || character === "'") {
      // A quote only opens a value right after "=" (an apostrophe in an unquoted value is text).
      if (/=\s*$/.test(source.slice(Math.max(from, at - 8), at))) quote = character;
    } else if (character === ">") {
      return at;
    }
  }
  return -1;
}
