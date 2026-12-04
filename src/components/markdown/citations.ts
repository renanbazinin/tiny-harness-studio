/**
 * Citation chips (spec §7, critique render#5). Citations are found on the normalised Markdown
 * *before* parsing, so forms that Markdown would split across nodes still match: a backticked or
 * bold file name, `__init__.py`, names with spaces (from `knownFileNames`), RLM / LRM marks around a
 * name. Each citation group is replaced with private-use markers that a remark plugin turns into
 * chip nodes (or back into the literal text inside links).
 *
 * Grammar (mirrors src/harness/citations.ts):
 *   group     = "(" [lead-in] ref ( sep ref )* ")"     — or "[ … ]" not followed by "(" / "["
 *   lead-in   = see · see also · cf. · source: · from · in · per · ראו · ראה · מקור: · בקובץ · מקובץ ·
 *               בגיליון · انظر · راجع · المصدر: · في · من · см. · источник: · из · в
 *   sep       = , · ; · & · / · and · и · و · ו (a Hebrew prefix: "ו-5", "ושורה 6")
 *   ref       = name [","|":"|"#"] locator                — "app.log L12", "app.log#L12"
 *             | locator [connector name]                  — "L12 in app.log", "שורה 4 בקובץ דוח.csv"
 *             | number                                    — after a ref: "lines 12, 15", "L12,15"
 *   connector = in · of · from · בקובץ · מקובץ · בגיליון · של · في · من · в · из, or a Hebrew prefix letter
 *   name      = known file name | file.ext, after optional Hebrew prefix letters ("ב-דוח.csv"),
 *               optionally wrapped in ` ** __ * _ " ' “” ‘’ «» „“
 *   locator   = L12 · L 12 · L10–L25 · L10-25 · line(s) 3-5 · row(s) 4 · שורה 4 · שורות 3 עד 5
 *   numbers   = 1-9 digits or 1,234 groups; dashes - – — \u05be; ranges may be reversed (min / max kept)
 * A reference takes the last name before it in the group. The ones before the group's first name
 * take that name, else a known file name written right before the group ("app.log (L12)"), else the
 * only known file; a group with no name at all is not a citation.
 *
 * All scanning is bounded (a group is at most 300 characters) and skips code, math, link
 * destinations and bare URLs, so hostile input stays linear.
 */
import type { CitationReport } from "../../harness/types";
import { doubleDollarRanges } from "./math";
import { inCode, scanCodeRegions, type CodeRegion } from "./regions";

/** One citation (one chip). */
export type CitationRef = {
  /** File name (the known file it resolves to, else as written, bidi marks removed); null when none. */
  name: string | null;
  from: number;
  to: number;
  form: "line" | "row";
  /** Chip label: the reference as written, without wrappers or bidi marks ("app.log L12", "L9"). */
  label: string;
};

/** A citation group found in text: its source range and the chips it becomes. */
export type CitationGroup = { start: number; end: number; refs: CitationRef[] };

/** Data carried by a marker: the chip, plus the group's literal text on the group's first marker. */
export type CitationMarkerData = CitationRef & { literal: string };

export type CitationOptions = {
  /** Names of the files the model could cite (lets names with spaces / no extension match). */
  knownFileNames?: readonly string[];
};

export const MARKER_OPEN = "\ue000";
export const MARKER_CLOSE = "\ue001";
/** A whole marker: its payload is ASCII JSON, each character shifted to U+E100 + code (U+E100–U+E17F). */
export const MARKER_PATTERN = /\ue000([\ue100-\ue17f]*)\ue001/g;

const PAYLOAD_BASE = 0xe100;
const MAX_GROUP = 300;
const BIDI_MARKS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const HEBREW_POINTS = /[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7]/g;

// ---------------------------------------------------------------------------
// marker encoding
// ---------------------------------------------------------------------------

/** `String.fromCharCode` over an array (in chunks, under the argument limit). */
function fromCodes(codes: number[]): string {
  if (codes.length <= 8_192) return String.fromCharCode(...codes);
  let out = "";
  for (let i = 0; i < codes.length; i += 8_192) out += String.fromCharCode(...codes.slice(i, i + 8_192));
  return out;
}

const ESCAPE_U = `${String.fromCharCode(92)}u`;

/** `json` with every non-ASCII UTF-16 unit written as an escape (so each character fits the payload range). */
function asciiJson(json: string): string {
  let i = 0;
  while (i < json.length && json.charCodeAt(i) < 0x80) i++;
  if (i === json.length) return json;
  let out = json.slice(0, i);
  for (; i < json.length; i++) {
    const c = json.charCodeAt(i);
    out += c < 0x80 ? json.charAt(i) : ESCAPE_U + c.toString(16).padStart(4, "0");
  }
  return out;
}

function shiftIn(ascii: string): string {
  const codes = new Array<number>(ascii.length);
  for (let i = 0; i < ascii.length; i++) codes[i] = PAYLOAD_BASE + ascii.charCodeAt(i);
  return fromCodes(codes);
}

/** Markers by their JSON: a streaming reply is prepared again on every flush, with the same citations. */
const encoded = new Map<string, string>();

/** Encode `data` as a marker (see MARKER_PATTERN): private-use characters only, so Markdown leaves it alone. */
export function encodeMarker(data: CitationMarkerData): string {
  const json = JSON.stringify([data.name, data.from, data.to, data.form === "row" ? 1 : 0, data.label, data.literal]);
  const hit = encoded.get(json);
  if (hit !== undefined) return hit;
  const marker = MARKER_OPEN + shiftIn(asciiJson(json)) + MARKER_CLOSE;
  if (encoded.size >= 2_000) encoded.clear();
  encoded.set(json, marker);
  return marker;
}

/** Decode a marker payload (the part between the delimiters); null when it is not one of ours. */
export function decodeMarkerPayload(payload: string): CitationMarkerData | null {
  if (payload.length < 2) return null;
  const codes = new Array<number>(payload.length);
  for (let i = 0; i < payload.length; i++) {
    const c = payload.charCodeAt(i) - PAYLOAD_BASE;
    if (c < 0 || c > 0x7f) return null;
    codes[i] = c;
  }
  try {
    const value: unknown = JSON.parse(fromCodes(codes));
    if (!Array.isArray(value) || value.length !== 6) return null;
    const [name, from, to, row, label, literal] = value as unknown[];
    if ((name !== null && typeof name !== "string") || typeof from !== "number" || typeof to !== "number") return null;
    if (typeof label !== "string" || typeof literal !== "string") return null;
    return { name: name as string | null, from, to, form: row === 1 ? "row" : "line", label, literal };
  } catch {
    return null;
  }
}

/** A marker with the space `markCitations` puts before each later marker of a group. */
const SPACED_MARKER = / ?\ue000([\ue100-\ue17f]*)\ue001/g;
/** A later marker of a group: its payload is a JSON list that ends with an empty literal (`…,""]`). */
const LIST_START = PAYLOAD_BASE + 0x5b;
const LATER_MARKER_END = shiftIn(',""]');

/**
 * Replace every marker in `text` with the literal text of its group (for places chips cannot go):
 * the group's first marker carries the literal, the later ones (and the spaces before them) go.
 * Private-use text that is not one of our markers stays as it is.
 */
export function restoreMarkers(text: string): string {
  if (!text.includes(MARKER_OPEN)) return text;
  return text.replace(SPACED_MARKER, (whole: string, payload: string) => {
    if (payload.charCodeAt(0) === LIST_START && payload.endsWith(LATER_MARKER_END)) return "";
    const data = decodeMarkerPayload(payload);
    if (!data) return whole;
    return (whole.charAt(0) === " " ? " " : "") + data.literal;
  });
}

// ---------------------------------------------------------------------------
// grammar
// ---------------------------------------------------------------------------

const NUMBER = String.raw`(\d{1,3}(?:,\d{3}){1,2}|\d{1,9})`;
const RANGE_END = String.raw`(?:[ \t\u00a0]*[-–—\u05be][ \t\u00a0]*|[ \t\u00a0]+(?:to|עד)[ \t\u00a0]+)`;
const EDGE_AFTER = String.raw`(?![\p{L}\p{N}_])`;

const LOCATORS: Array<{ pattern: RegExp; form: "line" | "row" }> = [
  { pattern: new RegExp(String.raw`[Ll][ \u00a0]?${NUMBER}(?:${RANGE_END}(?:[Ll][ \u00a0]?)?${NUMBER})?${EDGE_AFTER}`, "uy"), form: "line" },
  { pattern: new RegExp(String.raw`[Ll]ines?[ \t\u00a0]+${NUMBER}(?:${RANGE_END}${NUMBER})?${EDGE_AFTER}`, "uy"), form: "line" },
  { pattern: new RegExp(String.raw`[Rr]ows?[ \t\u00a0]+${NUMBER}(?:${RANGE_END}${NUMBER})?${EDGE_AFTER}`, "uy"), form: "row" },
  {
    pattern: new RegExp(
      String.raw`[בלמוהכש]{0,2}שור(?:ה|ות)[ \t\u00a0]+(?:(?:מס['׳]?|מספר)[ \t\u00a0]*)?${NUMBER}(?:${RANGE_END}${NUMBER})?${EDGE_AFTER}`,
      "uy",
    ),
    form: "row",
  },
];
/** Characters a locator can start with. */
const LOCATOR_START = /[LlRrבלמוהכש]/;
/** Quick test: could `text` contain a citation at all? */
const ANY_LOCATOR = /[Ll][ \u00a0]?\d|[Ll]ines?[ \t\u00a0]+\d|[Rr]ows?[ \t\u00a0]+\d|שור(?:ה|ות)/;

/** A number continuing the previous reference's locator ("lines 12, 15", "L12,15", "rows 3 and 5-7"). */
const BARE_NUMBER = new RegExp(String.raw`${NUMBER}(?:${RANGE_END}${NUMBER})?${EDGE_AFTER}`, "uy");
/** Words that may open a group before its first reference ("see app.log L12", "בקובץ דוח.csv שורה 4"). */
const LEAD_IN =
  /(?:see(?:[ \t\u00a0]+also)?|cf\.?|sources?:|from|in|per|ראו|ראה|מקור:|בקובץ|מקובץ|בגיליון|انظر|راجع|المصدر:|في|من|см\.?|источник:|из|в)(?=[ \t\u00a0])/iuy;
/** Words between a locator and the name after it ("L12 in app.log", "שורה 4 בקובץ דוח.csv"). */
const CONNECTOR = /(?:in|of|from|בקובץ|מקובץ|בגיליון|של|في|من|в|из)(?=[ \t\u00a0])/iuy;
/** "and" between references, in every UI language ("ו" is a prefix, handled on its own). */
const AND_WORD = /(?:and|и|و)(?=[ \t\u00a0])/iuy;
/** Hebrew prefix letters ("in", "from", "and"…) that are written onto the next word. */
const PREFIX_LETTERS = "בלמוהכש";
/** Spaces between a name and the group after it. */
const SPACE_BEFORE = /[ \t\u00a0]/;

/** A file name with an extension that has a letter: app.log, __init__.py, דוח.csv, logs/a-1.txt. */
const GENERIC_NAME = /[\p{L}\p{N}_][\p{L}\p{N}_.\-/\\]*\.(?=[A-Za-z0-9]{0,7}[A-Za-z])[A-Za-z0-9]{1,8}(?![\p{L}\p{N}_])/uy;
/** Wrappers around a name: Markdown emphasis or code, and quotes (opening, closing). */
const WRAPPERS: ReadonlyArray<readonly [string, string]> = [
  ["**", "**"],
  ["__", "__"],
  ["`", "`"],
  ["*", "*"],
  ["_", "_"],
  ['"', '"'],
  ["'", "'"],
  ["\u201c", "\u201d"],
  ["\u2018", "\u2019"],
  ["\u00ab", "\u00bb"],
  ["\u201e", "\u201c"],
];

function numberOf(written: string): number {
  return Number(written.includes(",") ? written.replace(/,/g, "") : written);
}

function isIgnorable(code: number): boolean {
  return code === 0x061c || code === 0x200e || code === 0x200f || (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069);
}

function skipMarks(text: string, i: number, end = text.length): number {
  while (i < end && isIgnorable(text.charCodeAt(i))) i++;
  return i;
}

function skipSpace(text: string, i: number, end = text.length): number {
  for (;;) {
    const c = text.charCodeAt(i);
    if (i < end && (c === 32 || c === 9 || c === 0xa0 || isIgnorable(c))) i++;
    else return i;
  }
}

/** Plain form of a name for comparison: bidi marks and Hebrew points removed, lower case, "/" separators. */
export function canonicalName(name: string): string {
  return name.replace(BIDI_MARKS, "").replace(HEBREW_POINTS, "").replace(/\\/g, "/").trim().toLocaleLowerCase();
}

function baseName(canonical: string): string {
  const slash = canonical.lastIndexOf("/");
  return slash === -1 ? canonical : canonical.slice(slash + 1);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A known name (or its base name / stem): its matcher, the full name it resolves to, and that name's canonical forms. */
type KnownName = {
  pattern: RegExp;
  name: string;
  first: string;
  /** The name as written, in lower case (to find it before a group). */
  lower: string;
  /** A stem without its extension ("app" for "app.log"). */
  stem: boolean;
  target: string;
  targetBase: string;
};

const knownCache = new Map<string, KnownName[]>();

/** Known names and their stems (≥ 3 chars, like the harness's aliases), longest first. */
function knownNamesOf(names: readonly string[] | undefined): KnownName[] {
  if (!names || names.length === 0) return [];
  const key = names.join("\u0000");
  const cached = knownCache.get(key);
  if (cached) return cached;
  const out: KnownName[] = [];
  const seen = new Set<string>();
  const add = (written: string, full: string, stem: boolean) => {
    const plain = written.replace(BIDI_MARKS, "").trim();
    const lower = plain.toLocaleLowerCase();
    if (!plain || seen.has(lower)) return;
    seen.add(lower);
    const target = canonicalName(full);
    out.push({
      pattern: new RegExp(`${escapeRegExp(plain)}(?![\\p{L}\\p{N}_])`, "iuy"),
      name: full,
      first: plain.charAt(0).toLocaleLowerCase(),
      lower,
      stem,
      target,
      targetBase: baseName(target),
    });
  };
  for (const name of names) {
    if (typeof name !== "string" || !name.trim()) continue;
    const clean = name.replace(BIDI_MARKS, "").trim();
    add(clean, clean, false);
    const base = baseName(clean.replace(/\\/g, "/"));
    if (base !== clean) add(base, clean, false);
    const dot = base.lastIndexOf(".");
    if (dot >= 3) add(base.slice(0, dot), clean, true);
  }
  out.sort((a, b) => b.pattern.source.length - a.pattern.source.length);
  if (knownCache.size > 32) knownCache.clear();
  knownCache.set(key, out);
  return out;
}

/** A name match; `known`: it is a known file's name (already resolved), else a name as written. */
type NameMatch = { name: string; end: number; known: boolean };
/**
 * A name in a group: it starts at `start` (its wrapper or Hebrew prefix letters), the name itself is
 * `[labelStart, labelEnd)`, and `lead` holds the prefix letters as written ("ב", "ב-"; else "").
 */
type NameHit = NameMatch & { start: number; labelStart: number; labelEnd: number; lead: string };

// The group parser works on a window of at most MAX_GROUP characters (`w`), so every regex and
// scan below is bounded no matter how long or hostile the text is.

function matchKnown(w: string, i: number, known: readonly KnownName[]): NameMatch | null {
  if (known.length === 0 || i >= w.length) return null;
  const first = w.charAt(i).toLocaleLowerCase();
  for (const k of known) {
    if (k.first !== first) continue;
    k.pattern.lastIndex = i;
    const m = k.pattern.exec(w);
    if (m) return { name: k.name, end: i + m[0].length, known: true };
  }
  return null;
}

function matchGeneric(w: string, i: number): NameMatch | null {
  GENERIC_NAME.lastIndex = i;
  const m = GENERIC_NAME.exec(w);
  return m ? { name: m[0], end: i + m[0].length, known: false } : null;
}

/** Longest name looked for inside a wrapper. */
const MAX_NAME = 160;

/** Letters, digits and "_": a closing wrapper is not followed by one. */
function isWordUnit(code: number): boolean {
  if (code < 128) return (code >= 48 && code <= 57) || ((code | 32) >= 97 && (code | 32) <= 122) || code === 95;
  return REF_START.test(String.fromCharCode(code));
}

/** The closing `wrapper` of a name that starts at `inner`, or -1. */
function closingWrapper(w: string, inner: number, wrapper: string): number {
  const limit = Math.min(w.length, inner + MAX_NAME);
  for (let c = w.indexOf(wrapper, inner + 1); c !== -1 && c < limit; c = w.indexOf(wrapper, c + 1)) {
    if (!isWordUnit(w.charCodeAt(skipMarks(w, c + wrapper.length)))) return c;
  }
  return -1;
}

/** A known or generic name filling exactly `w[inner, end)`. */
function nameIn(w: string, inner: number, end: number, known: readonly KnownName[]): NameMatch | null {
  if (end <= inner) return null;
  const sub = w.slice(0, end);
  const hit = matchKnown(sub, inner, known);
  if (hit && hit.end === end) return hit;
  const generic = matchGeneric(sub, inner);
  return generic && generic.end === end ? generic : null;
}

/** A file name at `i`, bare or wrapped. */
function bareOrWrappedName(w: string, i: number, known: readonly KnownName[]): NameHit | null {
  const bare = matchKnown(w, i, known) ?? matchGeneric(w, i);
  if (bare) return { ...bare, start: i, labelStart: i, labelEnd: bare.end, lead: "" };
  for (const [opening, closing] of WRAPPERS) {
    if (!w.startsWith(opening, i)) continue;
    const inner = skipMarks(w, i + opening.length);
    // The name ends at the closing wrapper (so `_app.log_` works although "_" can be part of a name).
    const close = closingWrapper(w, inner, closing);
    if (close === -1) continue;
    let end = close;
    while (end > inner && isIgnorable(w.charCodeAt(end - 1))) end--;
    const hit = nameIn(w, inner, end, known);
    if (!hit) continue;
    return { name: hit.name, known: hit.known, end: close + closing.length, start: i, labelStart: inner, labelEnd: hit.end, lead: "" };
  }
  return null;
}

/**
 * A file name at `i`: a known name, then one after Hebrew prefix letters (a known name right after
 * them, "בדוח.csv", or any name after a hyphen or maqaf, "ב-report.csv"), then any bare or wrapped name.
 */
function parseName(w: string, i: number, known: readonly KnownName[]): NameHit | null {
  const exact = matchKnown(w, i, known);
  if (exact) return { ...exact, start: i, labelStart: i, labelEnd: exact.end, lead: "" };
  for (let n = 1; n <= 2 && i + n <= w.length && PREFIX_LETTERS.includes(w.charAt(i + n - 1)); n++) {
    const hyphen = w.charAt(i + n) === "-" || w.charAt(i + n) === "\u05be";
    const after = i + n + (hyphen ? 1 : 0);
    const lead = w.slice(i, after);
    const prefixed = matchKnown(w, after, known);
    if (prefixed) return { ...prefixed, start: i, labelStart: after, labelEnd: prefixed.end, lead };
    const named = hyphen ? bareOrWrappedName(w, after, known) : null;
    if (named) return { ...named, start: i, lead };
  }
  return bareOrWrappedName(w, i, known);
}

type LocatorHit = { from: number; to: number; form: "line" | "row"; end: number };

function rangeOf(m: RegExpExecArray, i: number, form: "line" | "row"): LocatorHit | null {
  const a = numberOf(m[1]!);
  const b = m[2] === undefined ? a : numberOf(m[2]);
  if (a < 1 || b < 1) return null;
  return { from: Math.min(a, b), to: Math.max(a, b), form, end: i + m[0].length };
}

function parseLocator(w: string, i: number): LocatorHit | null {
  if (!LOCATOR_START.test(w.charAt(i))) return null;
  for (const { pattern, form } of LOCATORS) {
    pattern.lastIndex = i;
    const m = pattern.exec(w);
    if (m) return rangeOf(m, i, form);
  }
  return null;
}

/** A bare number (or range) at `i` that continues a locator of this `form` ("lines 12, 15"). */
function parseNumber(w: string, i: number, form: "line" | "row"): LocatorHit | null {
  BARE_NUMBER.lastIndex = i;
  const m = BARE_NUMBER.exec(w);
  return m ? rangeOf(m, i, form) : null;
}

/**
 * The name written after a locator that ends at `i`: after a connector ("in app.log", "בקובץ
 * דוח.csv", "في app.log") or as a known name with Hebrew prefix letters ("בדוח.csv"), else null.
 */
function nameAfter(w: string, i: number, known: readonly KnownName[]): NameHit | null {
  const k = skipSpace(w, i);
  // Connectors and prefix letters are letters (so is the first character of most names).
  if (k === i || !REF_START.test(w.charAt(k))) return null;
  CONNECTOR.lastIndex = k;
  if (CONNECTOR.test(w)) return parseName(w, skipSpace(w, CONNECTOR.lastIndex), known);
  const hit = parseName(w, k, known);
  return hit && hit.lead !== "" ? hit : null;
}

/** The known file a name written in the text refers to (same path first, then same base name), else the name. */
function resolveName(written: string, known: readonly KnownName[]): string {
  const canonical = canonicalName(written);
  for (const k of known) if (canonical === k.target) return k.name;
  const base = baseName(canonical);
  for (const k of known) if (base === k.targetBase) return k.name;
  return written.replace(BIDI_MARKS, "");
}

function resolved(name: NameHit, known: readonly KnownName[]): string {
  return name.known ? name.name : resolveName(name.name, known);
}

/** What makes a label need cleaning: bidi marks, whitespace other than single inner spaces. */
const LABEL_DIRTY = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]|[^\S ]| {2}|^ | $/;

function labelOf(w: string, from: number, to: number): string {
  const label = w.slice(from, to);
  return LABEL_DIRTY.test(label) ? label.replace(BIDI_MARKS, "").replace(/\s+/g, " ").trim() : label;
}

/** A reference as parsed: positions only (names and labels are built once the group is complete). */
type RawRef = {
  name: NameHit | null;
  /** The name is written after the locator ("L12 in app.log"). */
  after: boolean;
  at: number;
  locator: LocatorHit;
};

/** The chips of a complete group: each reference takes the last name before it, `lead` until the first. */
function buildRefs(w: string, raw: readonly RawRef[], known: readonly KnownName[], lead: string | null): CitationRef[] {
  let current = lead;
  return raw.map(({ name, after, at, locator }) => {
    const where = labelOf(w, at, locator.end);
    let label = where;
    if (name) {
      current = resolved(name, known);
      const written = labelOf(w, name.labelStart, name.labelEnd);
      // As written, without a lead-in or wrappers: "app.log L12", "L12 in app.log", "שורה 4 בדוח.csv".
      label = after ? `${labelOf(w, at, name.start)} ${name.lead}${written}` : `${written} ${where}`;
    }
    return { name: current, from: locator.from, to: locator.to, form: locator.form, label };
  });
}

/**
 * Parse a citation group opening at `open` ("(" or "["), or null. `nameBefore`: the known file name
 * written right before the group, if any (only asked for when the group starts without a name).
 */
function parseGroup(
  text: string,
  open: number,
  known: readonly KnownName[],
  soleName: string | null,
  nameBefore: () => string | null,
): CitationGroup | null {
  const w = text.slice(open, open + MAX_GROUP);
  const closeChar = w.charAt(0) === "(" ? ")" : "]";
  let i = skipSpace(w, 1);
  LEAD_IN.lastIndex = i;
  if (LEAD_IN.test(w)) i = skipSpace(w, LEAD_IN.lastIndex);
  const raw: RawRef[] = [];
  for (let guard = 0; guard < 32; guard++) {
    let ref: RawRef | null = null;
    const hit = parseName(w, i, known);
    if (hit) {
      // A name is separated from its locator by spaces, ",", ":" or "#".
      let k = skipSpace(w, hit.end);
      const sep = w.charAt(k);
      if (sep === "," || sep === ":" || sep === "#") k = skipSpace(w, k + 1);
      const locator = k > hit.end ? parseLocator(w, k) : null;
      if (locator) ref = { name: hit, after: false, at: k, locator };
    }
    if (!ref) {
      // A locator, or a bare number after one ("lines 12, 15"), maybe with its name after it.
      const previous = raw.length > 0 ? raw[raw.length - 1]!.locator : null;
      const locator = parseLocator(w, i) ?? (previous ? parseNumber(w, i, previous.form) : null);
      if (!locator) return null;
      const name = nameAfter(w, locator.end, known);
      ref = { name, after: name !== null, at: i, locator };
    }
    raw.push(ref);
    i = skipSpace(w, ref.after ? ref.name!.end : ref.locator.end);
    const ch = w.charAt(i);
    if (ch === closeChar) {
      if (closeChar === "]" && /[([:]/.test(text.charAt(open + i + 1))) return null; // a link, not a citation
      let lead: string | null = null;
      if (raw[0]!.name === null) {
        const first = raw.find((r) => r.name !== null)?.name;
        lead = first ? resolved(first, known) : (nameBefore() ?? soleName);
        if (lead === null) return null;
      }
      return { start: open, end: open + i + 1, refs: buildRefs(w, raw, known, lead) };
    }
    if (ch === "," || ch === ";" || ch === "&" || ch === "/") {
      i = skipSpace(w, i + 1);
    } else if (ch === "ו") {
      // Hebrew "and" is written onto the next reference: "ו-5", "ו5", "ושורה 6".
      i += w.charAt(i + 1) === "-" || w.charAt(i + 1) === "\u05be" ? 2 : 1;
    } else {
      AND_WORD.lastIndex = i;
      if (!AND_WORD.test(w)) return null;
      i = skipSpace(w, AND_WORD.lastIndex);
    }
    if (i >= w.length) return null;
  }
  return null;
}

function marksBefore(text: string, i: number): number {
  while (i > 0 && isIgnorable(text.charCodeAt(i - 1))) i--;
  return i;
}

/** A character a file name can contain (so one before a name means the name does not start there). */
function isNameChar(code: number): boolean {
  return isWordUnit(code) || code === 46 || code === 45 || code === 47 || code === 92;
}

/** Whether a name can start at `s`: nothing name-like before it but Hebrew prefix letters ("בדוח.csv", "ב-app.log"). */
function nameStartsAt(text: string, s: number): boolean {
  if (s === 0 || !isNameChar(text.charCodeAt(s - 1))) return true;
  let p = s;
  if (text.charAt(p - 1) === "-") p--;
  let n = 0;
  while (n < 2 && p > 0 && PREFIX_LETTERS.includes(text.charAt(p - 1))) {
    p--;
    n++;
  }
  return n > 0 && (p === 0 || !isNameChar(text.charCodeAt(p - 1)));
}

const NAME_ENDS: ReadonlyArray<readonly [string, string]> = [["", ""], ...WRAPPERS];

/**
 * A known file's full or base name (not a stem) written right before the group at `open`, then
 * one to four spaces: "app.log (L12)", "in `app.log` (lines 12-14)". Else null.
 */
function knownNameBefore(text: string, open: number, known: readonly KnownName[]): string | null {
  if (known.length === 0) return null;
  let end = open;
  while (end > 0 && open - end < 4 && SPACE_BEFORE.test(text.charAt(end - 1))) end--;
  if (end === open) return null;
  end = marksBefore(text, end);
  for (const [opening, closing] of NAME_ENDS) {
    if (!text.endsWith(closing, end)) continue;
    const inner = marksBefore(text, end - closing.length);
    for (const k of known) {
      const start = inner - k.lower.length;
      if (k.stem || start < 0 || text.slice(start, inner).toLocaleLowerCase() !== k.lower) continue;
      if (opening ? text.endsWith(opening, marksBefore(text, start)) : nameStartsAt(text, start)) return k.name;
    }
  }
  return null;
}

/** Ranges where citations are never looked for: math, link destinations, bare URLs (code is separate). */
function protectedRanges(text: string, regions: readonly CodeRegion[]): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  if (text.includes("$$")) ranges.push(...doubleDollarRanges(text, regions));
  // Link destinations "](…)": the next ")" and "\n" are tracked with cursors that only move forward.
  let nextClose = -2;
  let nextNl = -2;
  for (let i = text.indexOf("]("); i !== -1; i = text.indexOf("](", i + 2)) {
    if (nextClose !== -1 && nextClose < i + 2) nextClose = text.indexOf(")", i + 2);
    if (nextNl !== -1 && nextNl < i) nextNl = text.indexOf("\n", i);
    if (nextClose === -1) break;
    if ((nextNl === -1 || nextClose < nextNl) && nextClose - i < 2_000) ranges.push([i + 1, nextClose + 1]);
  }
  const url = /\bhttps?:\/\/[^\s<>()\]]+/gi;
  for (let m = url.exec(text); m; m = url.exec(text)) ranges.push([m.index, m.index + m[0].length]);
  ranges.sort((a, b) => a[0] - b[0]);
  return ranges;
}

const REF_START = /[\p{L}\p{N}]/u;

/** Opening quotes that can wrap a name. */
const OPENING_QUOTES = "\u201c\u2018\u00ab\u201e";

/** Whether `ch` can start a file name, a wrapper or a locator (ASCII fast path). */
function canStartRef(ch: string): boolean {
  if (!ch) return false;
  const c = ch.charCodeAt(0);
  if (c < 128) {
    const lower = c | 32;
    return (c >= 48 && c <= 57) || (lower >= 97 && lower <= 122) || c === 95 || c === 96 || c === 42 || c === 34 || c === 39;
  }
  return REF_START.test(ch) || OPENING_QUOTES.includes(ch);
}

function soleNameOf(names: readonly string[] | undefined): string | null {
  if (!names) return null;
  const unique = new Set<string>();
  let first: string | null = null;
  for (const name of names) {
    if (typeof name !== "string" || !name.trim()) continue;
    const clean = name.replace(BIDI_MARKS, "").trim();
    if (!unique.has(canonicalName(clean))) {
      unique.add(canonicalName(clean));
      first ??= clean;
    }
  }
  return unique.size === 1 ? first : null;
}

/**
 * Every citation group in `text` (outside code, math, link destinations and URLs), in order.
 */
export function findCitations(text: string, opts: CitationOptions = {}): CitationGroup[] {
  if (!text || !ANY_LOCATOR.test(text)) return [];
  const regions = scanCodeRegions(text);
  const ranges = protectedRanges(text, regions);
  const known = knownNamesOf(opts.knownFileNames);
  const knownFirst = new Set(known.map((k) => k.first));
  const soleName = soleNameOf(opts.knownFileNames);
  const groups: CitationGroup[] = [];
  let r = 0;
  const candidate = /[([]/g;
  for (let m = candidate.exec(text); m; m = candidate.exec(text)) {
    const at = m.index;
    while (r < ranges.length && ranges[r]![1] <= at) r++;
    if (r < ranges.length && ranges[r]![0] <= at) {
      candidate.lastIndex = Math.max(candidate.lastIndex, ranges[r]![1]);
      continue;
    }
    if (m[0] === "[" && (text.charAt(at - 1) === "!" || text.charAt(at - 1) === "]")) continue;
    // Cheap rejection: what follows must be able to start a name or a locator.
    const next = text.charAt(skipSpace(text, at + 1, Math.min(text.length, at + 8)));
    if (!canStartRef(next) && !knownFirst.has(next.toLocaleLowerCase())) continue;
    if (inCode(regions, at)) continue;
    const group = parseGroup(text, at, known, soleName, () => knownNameBefore(text, at, known));
    if (!group) continue;
    // The group must not run into code or a protected range.
    if (inCode(regions, group.end - 1)) continue;
    if (r < ranges.length && ranges[r]![0] < group.end) continue;
    groups.push(group);
    candidate.lastIndex = group.end;
  }
  return groups;
}

/**
 * Replace each citation group with its chip markers (one per reference, separated by a space).
 * Returns the text unchanged (same string) when there are none.
 */
export function markCitations(text: string, opts: CitationOptions = {}): { text: string; count: number } {
  const groups = findCitations(text, opts);
  if (groups.length === 0) return { text, count: 0 };
  const parts: string[] = [];
  let pos = 0;
  let count = 0;
  for (const group of groups) {
    parts.push(text.slice(pos, group.start));
    group.refs.forEach((ref, index) => {
      if (index > 0) parts.push(" ");
      parts.push(encodeMarker({ ...ref, literal: index === 0 ? text.slice(group.start, group.end) : "" }));
    });
    pos = group.end;
    count += group.refs.length;
  }
  parts.push(text.slice(pos));
  return { text: parts.join(""), count };
}

// ---------------------------------------------------------------------------
// status lookup
// ---------------------------------------------------------------------------

export type CitationStatus = "verified" | "unverified" | "neutral";

function sameFile(a: string, b: string): boolean {
  const x = canonicalName(a);
  const y = canonicalName(b);
  if (!x || !y) return false;
  if (x === y || baseName(x) === baseName(y)) return true;
  const stem = (s: string) => {
    const base = baseName(s);
    const dot = base.lastIndexOf(".");
    return dot >= 3 ? base.slice(0, dot) : base;
  };
  return stem(x) === stem(y) && (x.includes(".") !== y.includes("."));
}

/**
 * How the harness judged a chip's lines: "verified" (the cited lines were in the tool evidence),
 * "unverified" (cited but not supported), or "neutral" (no report, or not checked). Names are
 * compared without bidi marks / case / path; ranges by min–max.
 */
export function citationStatus(
  report: CitationReport | undefined,
  name: string | null,
  from: number,
  to: number,
): CitationStatus {
  if (!report || !Array.isArray(report.citations)) return "neutral";
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const byName = report.citations.filter((c) => typeof c.document === "string" && name !== null && sameFile(c.document, name));
  const exact = byName.filter((c) => Math.min(c.from, c.to) === lo && Math.max(c.from, c.to) === hi);
  if (exact.some((c) => c.status === "unsupported")) return "unverified";
  if (exact.some((c) => c.status === "supported")) return "verified";
  if (
    name !== null &&
    Array.isArray(report.unsupported) &&
    report.unsupported.some((u) => typeof u.document === "string" && sameFile(u.document, name) && u.line >= lo && u.line <= hi)
  ) {
    return "unverified";
  }
  // The harness parsed the same text, so ranges normally match exactly. Otherwise an unsupported
  // overlapping citation marks the chip unverified, and a supported one only counts when it covers
  // every cited line.
  const overlapping = byName.filter((c) => Math.min(c.from, c.to) <= hi && Math.max(c.from, c.to) >= lo);
  if (overlapping.some((c) => c.status === "unsupported")) return "unverified";
  if (overlapping.some((c) => c.status === "supported" && Math.min(c.from, c.to) <= lo && Math.max(c.from, c.to) >= hi)) {
    return "verified";
  }
  return "neutral";
}
