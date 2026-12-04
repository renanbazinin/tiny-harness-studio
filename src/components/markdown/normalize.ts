/**
 * Model-output normalisation (spec §7, critique render#2 / render#10): the first stages of the
 * Markdown pipeline, also used on their own for Copy / export and for the "empty answer" check.
 *
 *   1. cleanup        CRLF → LF, U+2028/2029, NUL, a BOM, invisible characters before block markers
 *   2. markup strip   (code-aware) think tags like `extractThinkingAndText` (reasoning dropped),
 *                     complete and unclosed <tool_call> / <tool_response> blocks, cut at an invented
 *                     next turn (<|im_start|>, <start_of_turn>, …), strip special tokens
 *                     (<|…|>, <end_of_turn>, </s>, <eos>…); while streaming also hide a trailing
 *                     partial tag and a trailing tool-call fence / raw JSON tool object
 *   3. quirk fixes    •●▪ bullets → "- "; a blank line before ---, *** or ___ after a text line (so it
 *                     is a rule, not a heading) and before a table that follows a text line;
 *                     delimiter cells padded / trimmed to the header; literal "\n" → newline when
 *                     the reply has no real newline and at least two of them
 *
 * Every step leaves code (fences, inline spans) untouched. The result is idempotent:
 * `normalizeModelMarkdown(normalizeModelMarkdown(x)) === normalizeModelMarkdown(x)`.
 */
import { inCode, linesInFence, openTrailingFence, scanCodeRegions, type CodeRegion } from "./regions";

export type NormalizeOptions = {
  /** The text is still streaming: also hide a trailing partial tag / tool-call payload. */
  streaming?: boolean;
};

/**
 * Clean model output before rendering / copying: strips tool-call markup, special tokens and think
 * tags (outside code) and fixes common small-model Markdown quirks. Leading blank lines and
 * trailing whitespace are removed.
 */
export function normalizeModelMarkdown(text: string, opts?: NormalizeOptions): string {
  if (!text) return "";
  let s = cleanupText(text);
  s = stripModelMarkup(s, { streaming: opts?.streaming === true });
  s = fixMarkdownQuirks(s);
  return trimOuter(s);
}

/** Remove leading blank lines and trailing whitespace. */
export function trimOuter(text: string): string {
  return text.replace(/^(?:[ \t]*\n)+/, "").trimEnd();
}

// ---------------------------------------------------------------------------
// 1. cleanup
// ---------------------------------------------------------------------------

const INVISIBLE = /[\u200b-\u200f\u2060\ufeff\u061c\u202a-\u202e\u2066-\u2069]/g;
const LEADING_INVISIBLE = /^[ \t\u00a0\u200b-\u200f\u2060\ufeff\u061c\u202a-\u202e\u2066-\u2069]+(?=[^\s\u00a0\u200b-\u200f\u2060\ufeff\u061c\u202a-\u202e\u2066-\u2069])/gm;
/** What may follow line-start invisibles for us to drop them: block markers. */
const BLOCK_MARKER = /^[-*+>#|•●▪◦‣∙`~\d]/;

/**
 * CRLF / CR → LF, U+2028 → LF, U+2029 → blank line, drop NUL and a leading BOM; in leading
 * indentation NBSP becomes a space, and zero-width / bidi marks before a block marker (`- `, `1.`,
 * `#`, `>`, `|`, a fence, a bullet) are dropped so the list / heading / table still parses.
 */
export function cleanupText(text: string): string {
  let s = text;
  if (s.includes("\r")) s = s.replace(/\r\n?/g, "\n");
  if (s.includes("\u2028") || s.includes("\u2029")) s = s.replace(/\u2029/g, "\n\n").replace(/\u2028/g, "\n");
  if (s.includes("\0")) s = s.replace(/\0/g, "");
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  if (/[\u00a0\u200b-\u200f\u2060\ufeff\u061c\u202a-\u202e\u2066-\u2069]/.test(s)) {
    s = s.replace(LEADING_INVISIBLE, (lead: string, offset: number, whole: string) => {
      const next = whole.charAt(offset + lead.length);
      const spaced = lead.replace(/\u00a0/g, " ");
      return BLOCK_MARKER.test(next) ? spaced.replace(INVISIBLE, "") : spaced;
    });
  }
  return s;
}

// ---------------------------------------------------------------------------
// 2. markup strip
// ---------------------------------------------------------------------------

/** First match of a global, case-insensitive pattern at or after `from` that is outside code. */
function nextOutside(text: string, pattern: RegExp, regions: readonly CodeRegion[], from: number): RegExpExecArray | null {
  pattern.lastIndex = from;
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    if (!inCode(regions, m.index)) return m;
    if (m[0].length === 0) pattern.lastIndex++;
  }
  return null;
}

const THINK_TAG = /<\/?think\s*>/gi;
const THINK_CLOSE = /<\/think\s*>/gi;

/** Think tags handled like `extractThinkingAndText`, but code-aware; reasoning is dropped. */
export function stripThinkTags(text: string): string {
  if (!/<\/?think/i.test(text)) return text;
  let s = text;
  let regions = scanCodeRegions(s);
  // "reasoning</think>answer": a closing tag before any opening one closes an implicit block.
  const first = nextOutside(s, THINK_TAG, regions, 0);
  if (first && first[0].charAt(1) === "/") {
    s = s.slice(first.index + first[0].length).replace(/^\s+/, "");
    regions = scanCodeRegions(s);
  }
  let out = "";
  let pos = 0;
  for (let m = nextOutside(s, THINK_TAG, regions, 0); m; m = nextOutside(s, THINK_TAG, regions, pos)) {
    out += s.slice(pos, m.index);
    const end = m.index + m[0].length;
    if (m[0].charAt(1) === "/") {
      pos = end; // stray closing tag
      continue;
    }
    THINK_CLOSE.lastIndex = end;
    const close = THINK_CLOSE.exec(s);
    if (!close) {
      pos = s.length; // unclosed: the rest is reasoning
      break;
    }
    pos = close.index + close[0].length;
    // Drop the whitespace after the block so the answer does not start with a blank line.
    while (pos < s.length && /\s/.test(s.charAt(pos))) pos++;
  }
  return out + s.slice(pos);
}

const TOOL_OPEN = /<(tool_call|tool_response)(?=[\s>/]|$)/gi;
const TOOL_STRAY_CLOSE = /<\/(?:tool_call|tool_response)\s*>/gi;

/** Complete and unclosed <tool_call> / <tool_response> blocks (outside code), and stray closing tags. */
export function stripToolBlocks(text: string): string {
  if (!/<\/?tool_(?:call|response)/i.test(text)) return text;
  const regions = scanCodeRegions(text);
  let out = "";
  let pos = 0;
  for (let m = nextOutside(text, TOOL_OPEN, regions, 0); m; m = nextOutside(text, TOOL_OPEN, regions, pos)) {
    out += text.slice(pos, m.index);
    const name = (m[1] ?? "tool_call").toLowerCase();
    const afterName = m.index + m[0].length;
    const gt = text.indexOf(">", afterName);
    const lt = text.indexOf("<", afterName);
    if (gt === -1 || gt - afterName > 400 || (lt !== -1 && lt < gt)) {
      pos = text.length; // `<tool_call` with no end of tag: everything after it is the payload
      break;
    }
    if (text.charAt(gt - 1) === "/") {
      pos = gt + 1; // self-closing
      continue;
    }
    const close = new RegExp(`</${name}\\s*>`, "gi");
    close.lastIndex = gt + 1;
    const closing = close.exec(text);
    if (!closing) {
      pos = text.length;
      break;
    }
    pos = closing.index + closing[0].length;
  }
  out += text.slice(pos);
  if (!/<\/(?:tool_call|tool_response)/i.test(out)) return out;
  const rest = scanCodeRegions(out);
  return out.replace(TOOL_STRAY_CLOSE, (tag: string, offset: number) => (inCode(rest, offset) ? tag : ""));
}

/** Turn starts that mean the model invented the next message: everything from here is dropped. */
const TURN_START = /<\|im_start\|>|<start_of_turn>|<\|start_header_id\|>|<\|(?:user|system)\|>|<｜(?:User|System)｜>/gi;
/** Special tokens removed wherever they appear outside code. */
const SPECIAL_TOKEN = /<\|[A-Za-z0-9_.:-]{1,40}\|>|<｜[^｜<>\n]{1,40}｜>|<\/?end_of_turn>|<\/s>|<eos>|<bos>/gi;
/** A turn start at the very beginning, with its role word ("assistant", "model"). */
const LEADING_TURN = /^\s*(?:<\|im_start\|>|<start_of_turn>|<\|start_header_id\|>)[ \t]*(?:assistant|model|ai)?[ \t]*(?:<\|end_header_id\|>)?[ \t]*\n?/i;
const PYTHON_TAG = /<\|python_tag\|>/gi;

/** End of the JSON value starting at `start` (string-aware), or -1 while it is still open. */
export function jsonValueEnd(text: string, start: number): number {
  let depth = 0;
  let quote: string | null = null;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text.charAt(i);
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"') quote = ch;
    else if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") {
      depth--;
      if (depth <= 0) return i + 1;
    }
  }
  return -1;
}

/** Cut at an invented next turn, drop a leading turn header, strip special tokens (outside code). */
export function stripSpecialTokens(text: string): string {
  if (!text.includes("<")) return text;
  let s = text;
  // A leaked header at the start ("<|im_start|>assistant\n…") is dropped, not cut at.
  for (let guard = 0; guard < 4 && LEADING_TURN.test(s); guard++) s = s.replace(LEADING_TURN, "");
  let regions = scanCodeRegions(s);
  const turn = nextOutside(s, TURN_START, regions, 0);
  if (turn) {
    s = s.slice(0, turn.index);
    regions = scanCodeRegions(s);
  }
  // Llama's <|python_tag|> introduces a tool call: drop the JSON object that follows it.
  if (/<\|python_tag\|>/i.test(s)) {
    let out = "";
    let pos = 0;
    for (let m = nextOutside(s, PYTHON_TAG, regions, 0); m; m = nextOutside(s, PYTHON_TAG, regions, pos)) {
      out += s.slice(pos, m.index);
      let j = m.index + m[0].length;
      while (j < s.length && /\s/.test(s.charAt(j))) j++;
      if (s.charAt(j) === "{" || s.charAt(j) === "[") {
        const end = jsonValueEnd(s, j);
        pos = end === -1 ? s.length : end;
      } else {
        pos = m.index + m[0].length;
      }
    }
    s = out + s.slice(pos);
    regions = scanCodeRegions(s);
  }
  if (!/<\|[A-Za-z0-9_.:-]{1,40}\|>|<｜|<\/?end_of_turn>|<\/s>|<eos>|<bos>/i.test(s)) return s;
  let out = "";
  let pos = 0;
  for (let m = nextOutside(s, SPECIAL_TOKEN, regions, 0); m; m = nextOutside(s, SPECIAL_TOKEN, regions, pos)) {
    out += s.slice(pos, m.index);
    pos = m.index + m[0].length;
  }
  return out + s.slice(pos);
}

// --- streaming tail -------------------------------------------------------

const PARTIAL_TAGS = [
  "<think>",
  "</think>",
  "<tool_call",
  "</tool_call>",
  "<tool_response",
  "</tool_response>",
  "<start_of_turn>",
  "<end_of_turn>",
  "</end_of_turn>",
  "</s>",
  "<eos>",
  "<bos>",
];

/** `<tool_`, `</thi`, `<|im_`, `<｜end`: the start of a tag that is still streaming. */
function isPartialTag(tail: string): boolean {
  if (tail.length < 1 || tail.length > 48 || /[\s>]/.test(tail.slice(1))) return false;
  const lower = tail.toLowerCase();
  if (PARTIAL_TAGS.some((tag) => tag.length > lower.length && tag.startsWith(lower))) return true;
  if (/^<\|[a-z0-9_.:-]*\|?$/i.test(tail)) return true;
  if (/^<｜[^｜<>\n]*$/.test(tail)) return true;
  return false;
}

/** Fence languages the harness parses as tool calls (plus none). */
const TOOL_FENCE_LANGS = ["", "json", "json5", "jsonc", "tool_call", "tool_code", "tool", "javascript", "js"] as const;
const TOOL_JSON_LANGS: ReadonlySet<string> = new Set(TOOL_FENCE_LANGS);
const TOOL_NAME_KEYS = ["name", "tool", "tool_name", "function"];
const NAME_KEY_FIRST = /^\s*(?:\[\s*)?\{\s*["']?(?:name|tool|tool_name|function)["']?\s*:/i;
const NAME_KEY = /["']?(?:name|tool|tool_name|function)["']?\s*:/i;
const ARGS_KEY = /["']?(?:arguments|args|parameters|input)["']?\s*:/i;

/** `{"name": …` / `[{"name": …` or a JSON object with a name and arguments near its start. */
export function looksLikeToolJson(body: string): boolean {
  if (NAME_KEY_FIRST.test(body.slice(0, 200))) return true;
  const head = body.slice(0, 400);
  return /^\s*(?:\[\s*)?\{/.test(head) && NAME_KEY.test(head) && ARGS_KEY.test(head);
}

function isSpaceChar(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n";
}

/** `""`, `{`, `[{"`, `{"na`: the start of what may become `{"name": …` (still streaming). */
export function isToolJsonPrefix(body: string): boolean {
  if (body.length > 64) return false;
  const n = body.length;
  let i = 0;
  while (i < n && isSpaceChar(body.charAt(i))) i++;
  if (body.charAt(i) === "[") {
    i++;
    while (i < n && isSpaceChar(body.charAt(i))) i++;
  }
  if (body.charAt(i) === "{") {
    i++;
    while (i < n && isSpaceChar(body.charAt(i))) i++;
  }
  if (body.charAt(i) === '"' || body.charAt(i) === "'") i++;
  const keyStart = i;
  while (i < n && /[a-z_]/i.test(body.charAt(i))) i++;
  const key = body.slice(keyStart, i).toLowerCase();
  if (body.charAt(i) === '"' || body.charAt(i) === "'") i++;
  while (i < n && isSpaceChar(body.charAt(i))) i++;
  return i === n && TOOL_NAME_KEYS.some((k) => k.startsWith(key));
}

/**
 * Start of a trailing fence (open, or closed and last) holding a JSON tool call, else -1.
 *
 * An open fence stays hidden while it may still become a tool call: its language is a tool language
 * (or one is still being typed: "```", "```j", "```jso") and its body is empty or the start of
 * `{"name": …`. It shows from the first character that rules this out and is hidden again only if
 * it does turn into a tool call, so a fence never shows, hides and shows again as it streams
 * ("```js" shown, "```json" hidden, `{"a` shown).
 */
function trailingToolFence(text: string, regions: readonly CodeRegion[]): number {
  let last: CodeRegion | undefined;
  for (let i = regions.length - 1; i >= 0; i--) {
    if (regions[i]!.kind === "fence") {
      last = regions[i];
      break;
    }
  }
  if (!last) return -1;
  const lang = last.lang ?? "";
  const body = text.slice(last.bodyStart ?? last.end, last.bodyEnd ?? last.end);
  if (last.open) {
    if (TOOL_JSON_LANGS.has(lang) && looksLikeToolJson(body)) return last.start;
    const typingLang = last.bodyStart === text.length && !text.endsWith("\n");
    const mayBeTool = typingLang ? TOOL_FENCE_LANGS.some((l) => l.startsWith(lang)) : TOOL_JSON_LANGS.has(lang);
    return mayBeTool && isToolJsonPrefix(body) ? last.start : -1;
  }
  if (text.slice(last.end).trim()) return -1;
  // A finished fence is only a tool call when it also has arguments, so a JSON example such as
  // {"name": "Ada", "age": 36} does not blink out while the reply streams.
  return TOOL_JSON_LANGS.has(lang) && looksLikeToolJson(body) && ARGS_KEY.test(body.slice(0, 2_000)) ? last.start : -1;
}

/** Start of a trailing raw JSON tool object at a line start (closed or open), or a line that only begins one. */
function trailingRawToolJson(text: string, allRegions: readonly CodeRegion[]): number {
  // An indented tool call is still a tool call: only fences and inline code keep JSON visible.
  const regions = allRegions.some((r) => r.kind === "indented") ? allRegions.filter((r) => r.kind !== "indented") : allRegions;
  const candidate = /(^|\n)[ \t]*(\[\s*)?\{\s*["']?(?:name|tool|tool_name|function)["']?\s*:/gi;
  let found = -1;
  for (let m = candidate.exec(text); m; m = candidate.exec(text)) {
    const at = m.index + (m[1] ?? "").length;
    if (!inCode(regions, at)) found = at;
  }
  if (found !== -1) {
    const brace = text.slice(found).search(/[[{]/);
    const end = brace === -1 ? -1 : jsonValueEnd(text, found + brace);
    if (end === -1) return found; // still streaming the object
    if (!text.slice(end).trim() && ARGS_KEY.test(text.slice(found, Math.min(end, found + 2_000)))) return found;
  }
  const lastNl = text.lastIndexOf("\n");
  const lastLine = text.slice(lastNl + 1);
  const trimmed = lastLine.trimStart();
  if (trimmed && /^[[{]/.test(trimmed) && isToolJsonPrefix(trimmed) && !inCode(regions, lastNl + 1)) return lastNl + 1;
  return -1;
}

/** While streaming: hide a trailing partial tag, a trailing tool-call fence or raw JSON tool object. */
export function hideStreamingTail(text: string): string {
  let s = text;
  let regions = scanCodeRegions(s);
  const lt = s.lastIndexOf("<");
  if (lt !== -1 && s.length - lt <= 48 && isPartialTag(s.slice(lt))) {
    // Outside code, or glued to a fence line ("```<|eo" becomes "```<|eot_id|>").
    const lineStart = s.lastIndexOf("\n", lt) + 1;
    if (!inCode(regions, lt) || /^[ \t]*(?:`{3,}|~{3,})[ \t]*$/.test(s.slice(lineStart, lt))) {
      s = s.slice(0, lt);
      regions = scanCodeRegions(s);
    }
  }
  const fence = trailingToolFence(s, regions);
  if (fence !== -1) return s.slice(0, fence);
  const raw = trailingRawToolJson(s, regions);
  if (raw !== -1) return s.slice(0, raw);
  return s;
}

/** A special token glued to a fence line ("```<|eot_id|>"), which would keep the fence open. */
const FENCE_TOKEN = /^([ \t]*(?:`{3,}|~{3,}))[ \t]*((?:<\|[A-Za-z0-9_.:-]{1,40}\|>|<\/?end_of_turn>|<\/s>|<eos>|<｜[^｜<>\n]{1,40}｜>)[ \t]*)+$/gm;
/** One special token at the very end of the text (checked on a short tail only). */
const TRAILING_TOKEN = /(?:<\|[A-Za-z0-9_.:-]{1,40}\|>|<\/?end_of_turn>|<\/s>|<eos>|<｜[^｜<>\n]{1,40}｜>)$/;

/**
 * End-of-turn tokens that cannot be content: tokens glued to a fence line, and tokens at the very
 * end of the text (also inside a fence the model never closed, as in "print(x)<|eot_id|>").
 */
export function stripTerminalTokens(text: string): string {
  let s = text;
  if (s.includes("```") || s.includes("~~~")) s = s.replace(FENCE_TOKEN, "$1");
  for (let guard = 0; guard < 8; guard++) {
    const trimmed = s.trimEnd();
    const m = TRAILING_TOKEN.exec(trimmed.slice(-48));
    if (!m) break;
    s = trimmed.slice(0, trimmed.length - m[0].length);
  }
  return s;
}

/** Step 2 of the pipeline: think tags, tool blocks, special tokens and (streaming) the partial tail. */
export function stripModelMarkup(text: string, opts: NormalizeOptions = {}): string {
  let s = text;
  if (s.includes("<")) {
    s = stripTerminalTokens(s);
    s = stripThinkTags(s);
    s = stripToolBlocks(s);
    s = stripSpecialTokens(s);
  }
  if (opts.streaming) s = hideStreamingTail(s);
  return s;
}

// ---------------------------------------------------------------------------
// 3. quirk fixes
// ---------------------------------------------------------------------------

const BULLET = /^([ \t]*(?:>[ \t]?)*[ \t]*)[•●▪◦‣∙](?:[ \t]+|$)/;
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const LITERAL_NEWLINE = /(?<!\\)\\n/g;

function isBlank(line: string): boolean {
  return line.trim() === "";
}

function hasPipe(line: string): boolean {
  return line.includes("|");
}

/** Cells of a table row: leading / trailing pipe removed, split on unescaped pipes. */
export function tableCells(row: string): string[] {
  let s = row.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cell = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s.charAt(i);
    if (ch === "\\" && s.charAt(i + 1) === "|") {
      cell += "\\|";
      i++;
    } else if (ch === "|") {
      cells.push(cell);
      cell = "";
    } else {
      cell += ch;
    }
  }
  cells.push(cell);
  return cells;
}

/** A GFM delimiter row (`|---|:--:|`): cells of dashes with optional colons. */
export function isDelimiterRow(line: string | undefined, header?: string): boolean {
  if (line === undefined) return false;
  const trimmed = line.trim();
  if (!trimmed.includes("-") || !/^[|:\-\s]+$/.test(trimmed)) return false;
  const headerHasOuterPipe = header !== undefined && /^\s*\||\|\s*$/.test(header);
  if (!trimmed.includes("|") && !headerHasOuterPipe) return false;
  const cells = tableCells(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-+:?$/.test(c.trim()));
}

/** A delimiter row with exactly `count` cells: extra cells cut, missing ones added as `---`. */
export function fixDelimiterCells(line: string, count: number): string {
  const cells = tableCells(line).map((c) => c.trim());
  if (count < 1 || cells.length === count) return line;
  const fixed = cells.slice(0, count);
  while (fixed.length < count) fixed.push("---");
  const lead = /^\s*\|/.test(line);
  return lead ? `| ${fixed.join(" | ")} |` : fixed.join(" | ");
}

/** Literal "\n" sequences → newlines, only for a one-line reply with at least two of them (outside code). */
export function expandLiteralNewlines(text: string): string {
  if (text.includes("\n") || !text.includes("\\n")) return text;
  const regions = scanCodeRegions(text);
  let hits = 0;
  LITERAL_NEWLINE.lastIndex = 0;
  for (let m = LITERAL_NEWLINE.exec(text); m; m = LITERAL_NEWLINE.exec(text)) {
    if (!inCode(regions, m.index)) hits++;
    if (hits >= 2) break;
  }
  if (hits < 2) return text;
  return text.replace(LITERAL_NEWLINE, (match: string, offset: number) => (inCode(regions, offset) ? match : "\n"));
}

/**
 * Step 3: small-model Markdown quirks (outside fences): bullets, rules after text, tables after
 * text, delimiter cell counts, literal "\n", runs of blank lines collapsed to one.
 */
export function fixMarkdownQuirks(text: string): string {
  const s = expandLiteralNewlines(text);
  const regions = scanCodeRegions(s);
  const lines = s.split("\n");
  const fenced = linesInFence(s, regions);
  const out: string[] = [];
  // Whether the last line pushed to `out` came from a fence.
  let prevFenced = false;
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]!;
    if (fenced[i]) {
      out.push(line);
      prevFenced = true;
      continue;
    }
    const prev = out.length > 0 ? out[out.length - 1] : undefined;
    if (isBlank(line)) {
      if (prev !== undefined && isBlank(prev) && !prevFenced) continue; // collapse blank runs
      out.push(line);
      prevFenced = false;
      continue;
    }
    line = line.replace(BULLET, "$1- ");
    if (prev !== undefined && !isBlank(prev) && !prevFenced && !hasPipe(prev)) {
      if (THEMATIC_BREAK.test(line)) {
        out.push("");
      } else if (hasPipe(line) && !fenced[i + 1] && isDelimiterRow(lines[i + 1], line)) {
        out.push("");
      }
    }
    if (prev !== undefined && !prevFenced && hasPipe(prev) && isDelimiterRow(line, prev)) {
      line = fixDelimiterCells(line, tableCells(prev).length);
    }
    out.push(line);
    prevFenced = false;
  }
  return out.join("\n");
}

/** True when the normalized text ends inside an unclosed fence. */
export function endsInOpenFence(text: string): boolean {
  return openTrailingFence(scanCodeRegions(text)) !== null;
}
