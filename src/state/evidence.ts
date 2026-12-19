/**
 * What a reply was based on: the record behind the "Based on" line and the Sources row under a
 * reply (src/components/message/AnswerBasis.tsx).
 *
 * - `buildMessageEvidence(result, context)` turns the harness result into a compact
 *   {@link MessageEvidence} at run end (zero tokens, no model call): per attached file the lines it
 *   was shown (read, matched by a search, cited) and whether the question or answer points at it,
 *   the values a tool computed exactly, and the limits the run hit.
 * - `answerBasis(evidence)` gives the ordered basis items the UI shows, as codes with a tone.
 * - `sanitizeEvidence(raw)` checks a stored record (load side) and caps it again (save side).
 *
 * Pure: no React, no clock, no user-facing text (codes, not sentences).
 *
 * Wording rules the codes follow: reading a small share of a big file is how the tools work, so
 * it is "info", never a warning. Warnings are only for an answer written without looking inside a
 * file that was only a preview in the prompt ("not-opened": only when the reply used no file at all
 * and is about that one, or when the question or answer names it), a run that hit the turn limit
 * while still calling tools ("out-of-steps"), and older results cut down because the context window
 * ran short ("hidden-before-answer", approximate). Masking the rounds older than the "keep full
 * rounds" setting is routine and says nothing.
 */
import type { AskResult, ToolStepRecord } from "keyhole-harness";
import type { EvidenceExact, EvidenceFile, LineRange, MessageEvidence } from "./types";

/** Most ranges kept per list (read, matched, cited) of a file. */
export const MAX_EVIDENCE_RANGES = 40;
/** Most files kept per reply. */
export const MAX_EVIDENCE_FILES = 8;
/** Most exact computations kept per reply. */
export const MAX_EVIDENCE_EXACT = 8;

/** Evidence entries the harness adds by itself (not a tool call on the file). */
const NON_CALL_EVIDENCE: ReadonlySet<string> = new Set(["inline", "raw_truncated"]);
const ANALYZE_TOOL = "analyze_whole_document";
const AGGREGATE_TOOL = "aggregate_table";
const SEARCH_TOOL = "search_document";
/** Shorter file names are not looked for in the answer text (they would match ordinary words). */
const MIN_NAMED_LENGTH = 3;
/** The harness's own default for `keepFullRounds` (rounds kept in full before stand-ins). */
const DEFAULT_KEEP_FULL_ROUNDS = 2;
/** Shortest word that counts as a term of a file's content. */
const MIN_TERM_LENGTH = 4;
/** Shortest word of a file name (and of a question or an answer) that counts: "log", "csv", "app". */
const MIN_NAME_TERM_LENGTH = 3;
/** Shared terms the answer needs with a file's preview to count as about it (the question needs one). */
const ANSWER_TERMS_FOR_RELATED = 2;
/**
 * Words too common to tie a question or an answer to a file (English function words, words of a
 * request such as "explain" or "summarize", and the words of the card template: labels, column
 * types, "file", "line", "status"). Compared as written and with a plural "s" cut.
 */
const COMMON_WORDS: ReadonlySet<string> = new Set(
  (
    "the and for you are was not but can how why who has had its our out all any one two new use get " +
    "see set put say may own few via per etc yes row col " +
    "about above after again also among another anything because been before being below between both " +
    "came come could did does doing done down during each either else even ever every first from further " +
    "gave give given going gone good have having help here hers herself himself however into itself just " +
    "keep know last least less like look made make many maybe more most much must myself need never next " +
    "none nothing once only other ours over please same seem should show since some something such sure " +
    "take tell than thank thanks that their theirs them themselves then there these they thing think this " +
    "those though through thus today under unless until upon used using very want well were what whatever " +
    "when where whether which while whom whose will with within without would write your yours yourself " +
    "file line document text level span issue outline preview column cols string number date boolean empty " +
    "large context tool token read search analyze explain describe summarize summarise summary simple " +
    "word short long list find answer question example status"
  ).split(" "),
);

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** A whole number ≥ 0 (a fraction is cut), else `fallback`. */
function count(value: unknown, fallback: number): number {
  return isFiniteNumber(value) && value >= 0 ? Math.floor(value) : fallback;
}

// ---------------------------------------------------------------------------
// Ranges
// ---------------------------------------------------------------------------

/**
 * The well-formed ranges of `value` (pairs of finite numbers with 1 ≤ from ≤ to; fractions cut),
 * sorted and merged where they overlap or touch. Anything else in the list is dropped.
 */
export function mergeLineRanges(value: unknown): LineRange[] {
  if (!Array.isArray(value)) return [];
  const valid: LineRange[] = [];
  for (const item of value) {
    if (!Array.isArray(item) || item.length < 2) continue;
    const [a, b] = item as unknown[];
    if (!isFiniteNumber(a) || !isFiniteNumber(b)) continue;
    const from = Math.floor(a);
    const to = Math.floor(b);
    if (from < 1 || to < from) continue;
    valid.push([from, to]);
  }
  valid.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const merged: LineRange[] = [];
  for (const [from, to] of valid) {
    const last = merged[merged.length - 1];
    if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  return merged;
}

/**
 * At most `max` sorted, disjoint ranges whose union covers every line of `ranges`: the ranges are
 * merged, then the smallest gaps between neighbours are closed (the earlier gap first on a tie)
 * until the list fits. Closing a gap can add the few lines in it; the count of lines shown is kept
 * apart (`EvidenceFile.seen`).
 */
export function capRanges(ranges: unknown, max: number = MAX_EVIDENCE_RANGES): LineRange[] {
  const merged = mergeLineRanges(ranges);
  const limit = Math.max(1, Math.floor(isFiniteNumber(max) ? max : MAX_EVIDENCE_RANGES));
  if (merged.length <= limit) return merged;
  const gaps: Array<{ index: number; size: number }> = [];
  for (let i = 1; i < merged.length; i++) {
    gaps.push({ index: i - 1, size: (merged[i] as LineRange)[0] - (merged[i - 1] as LineRange)[1] });
  }
  gaps.sort((a, b) => a.size - b.size || a.index - b.index);
  const close = new Set(gaps.slice(0, merged.length - limit).map((gap) => gap.index));
  const first = merged[0] as LineRange;
  const out: LineRange[] = [];
  let current: LineRange = [first[0], first[1]];
  for (let i = 1; i < merged.length; i++) {
    const next = merged[i] as LineRange;
    if (close.has(i - 1)) {
      current[1] = next[1];
    } else {
      out.push(current);
      current = [next[0], next[1]];
    }
  }
  out.push(current);
  return out;
}

/** Number of distinct lines in `ranges`. */
export function lineCount(ranges: unknown): number {
  let total = 0;
  for (const [from, to] of mergeLineRanges(ranges)) total += to - from + 1;
  return total;
}

/** `ranges` (merged) cut to a file of `totalLines` lines; unchanged when the length is unknown (0). */
function clampRanges(ranges: LineRange[], totalLines: number): LineRange[] {
  if (totalLines <= 0) return ranges;
  const out: LineRange[] = [];
  for (const [from, to] of ranges) {
    if (from > totalLines) break;
    out.push([from, Math.min(to, totalLines)]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Names and terms
// ---------------------------------------------------------------------------

const NAME_EDGE = /[\p{L}\p{M}\p{N}_.-]/u;
const NAME_CONTINUES = /[\p{L}\p{M}\p{N}_-]/u;

/**
 * True when `text` (lower case) holds the file name `name` (lower case) as a whole name: not inside
 * a longer one ("data.csv" is not named by "old-data.csv" or "data.csv.bak"). A sentence's full stop
 * after the name still counts.
 */
export function mentionsName(text: string, name: string): boolean {
  if (name.trim().length < MIN_NAMED_LENGTH) return false;
  let from = 0;
  while (from <= text.length - name.length) {
    const at = text.indexOf(name, from);
    if (at < 0) return false;
    const before = at > 0 ? text.charAt(at - 1) : "";
    const after = text.charAt(at + name.length);
    const afterNext = text.charAt(at + name.length + 1);
    const startsClean = before === "" || !NAME_EDGE.test(before);
    const endsClean = after === "" || (after === "." ? afterNext === "" || !NAME_CONTINUES.test(afterNext) : !NAME_EDGE.test(after));
    if (startsClean && endsClean) return true;
    from = at + 1;
  }
  return false;
}

/**
 * The distinctive words of `text`: lower case, letters only (a word with a digit, such as an id, a
 * hash or a timestamp, is left out), at least `minLength` of them, a plural "s" cut, common words
 * left out. Language-neutral (Unicode letters); approximate by design.
 */
export function termsOf(text: string, minLength: number = MIN_TERM_LENGTH): Set<string> {
  const out = new Set<string>();
  for (const match of text.toLowerCase().matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
    let word = match[0];
    if (/\p{N}/u.test(word) || [...word].length < minLength || COMMON_WORDS.has(word)) continue;
    if (word.length >= 4 && word.endsWith("s") && !word.endsWith("ss")) word = word.slice(0, -1);
    if (COMMON_WORDS.has(word)) continue;
    out.add(word);
  }
  return out;
}

/**
 * The terms of a file: the words of its name and of the card the prompt held (log levels and top
 * issues, CSV columns and samples, outline, preview lines), without the card's own header and footer.
 */
function fileTermsOf(name: string, card: string | undefined): Set<string> {
  const lines = typeof card === "string" ? card.split("\n") : [];
  // Header: "--- Large file: … ---", format and size, "NOT in context. …"; footer: "--- End file card: … ---".
  const body = lines.slice(3).filter((line) => !line.startsWith("--- End"));
  const terms = termsOf(body.join("\n"));
  for (const term of termsOf(name, MIN_NAME_TERM_LENGTH)) terms.add(term);
  return terms;
}

function sharedCount(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let shared = 0;
  for (const term of a) if (b.has(term)) shared++;
  return shared;
}

// ---------------------------------------------------------------------------
// Build (run end)
// ---------------------------------------------------------------------------

/** What the run's caller knows that the result does not carry. */
export type EvidenceContext = {
  /** The user's message the reply answers (tells which files the question was about). */
  question?: string;
  /** The "keep full rounds" setting of the run (default: the harness default, 2). */
  keepFullRounds?: number;
};

function documentIdOf(step: ToolStepRecord): string {
  const id = step.args?.document_id;
  return typeof id === "string" ? id.trim() : "";
}

/** Exact computations of the run: aggregate_table calls and grouped searches that worked (`partial` when a search stopped early). */
export function exactOf(steps: readonly ToolStepRecord[] | undefined, fileIds: ReadonlySet<string>): EvidenceExact[] {
  const byKey = new Map<string, EvidenceExact>();
  for (const step of steps ?? []) {
    if (step.error !== undefined || step.deduped === true) continue;
    const documentId = documentIdOf(step);
    if (!fileIds.has(documentId)) continue;
    const result = isRecord(step.result) ? step.result : {};
    if (typeof result.error === "string") continue;
    let entry: EvidenceExact;
    if (step.name === AGGREGATE_TOOL) {
      const rows = count(result.rows_read, -1);
      entry = { tool: step.name, documentId, ...(rows >= 0 ? { rows } : {}) };
    } else if (step.name === SEARCH_TOOL && typeof result.group_by === "string" && result.group_by !== "") {
      const matches = count(result.total_matching_lines, -1);
      // A search that stopped early counted only part of the file: no count to show as exact.
      entry = result.stopped_early === true ? { tool: step.name, documentId, partial: true } : { tool: step.name, documentId, ...(matches >= 0 ? { matches } : {}) };
    } else {
      continue;
    }
    const key = `${entry.tool}\u0000${documentId}`;
    const earlier = byKey.get(key);
    if (!earlier) {
      byKey.set(key, entry);
      continue;
    }
    // The same computation again on the same file: one entry with the largest count.
    const rows = Math.max(earlier.rows ?? -1, entry.rows ?? -1);
    const matches = Math.max(earlier.matches ?? -1, entry.matches ?? -1);
    const partial = earlier.partial === true && entry.partial === true;
    byKey.set(key, { tool: entry.tool, documentId, ...(rows >= 0 ? { rows } : {}), ...(matches >= 0 ? { matches } : {}), ...(partial ? { partial } : {}) });
  }
  return [...byKey.values()].slice(0, MAX_EVIDENCE_EXACT);
}

/**
 * True when the run hit its turn limit right after a turn in which the model called tools (it had
 * to stop). A turn whose calls code made instead (a recipe's first calls, src/state/recipes.ts, or
 * a skill's call from its form) does not count: no request went to the model in it, and a recipe
 * that allows 2 turns means the answer to come right after its own reads. A skill's form is a
 * request but no turn.
 */
function outOfStepsOf(result: AskResult): { outOfSteps: boolean; maxTurns?: number } {
  const steps = result.steps ?? [];
  const events = result.events ?? [];
  // Turns in which a request went to the model (each turn's request is preceded by its budget
  // snapshot; a form has none).
  const modelTurns = new Set<number>();
  for (const event of events) if (event.type === "token_budget") modelTurns.add(event.snapshot.turn);
  for (const event of events) {
    if (event.type !== "turn_start" || event.phase !== "final") continue;
    if (event.turn !== event.maxTurns || event.turn < 2) continue;
    const previous = event.turn - 1;
    if (modelTurns.has(previous) && steps.some((step) => step.turn === previous)) {
      return { outOfSteps: true, maxTurns: event.maxTurns };
    }
  }
  return { outOfSteps: false };
}

/** Tool rounds shown as stand-ins in the request(s) of the turn that wrote the answer. */
function maskedRoundsOf(result: AskResult): number {
  const finalTurn = result.turns;
  let masked = 0;
  for (const event of result.events ?? []) {
    if (event.type === "masking_applied" && event.turn === finalTurn) masked = Math.max(masked, count(event.roundsMasked, 0));
  }
  return masked;
}

/**
 * True when the context window ran short for the request that wrote the answer: the harness masked
 * with fewer full rounds than the setting (its pre-send step-down, or an overflow recovery, lasts for
 * the rest of the run), or recovered from an overflow in that turn (rounds re-masked or results
 * halved). Routine masking of rounds older than the setting is not counted.
 */
function trimmedToFitOf(result: AskResult, keepFullRounds: number): boolean {
  const finalTurn = result.turns;
  for (const event of result.events ?? []) {
    if (event.type === "overflow_recovery" && event.turn === finalTurn) return true;
    if (event.type === "masking_applied" && event.turn === finalTurn && count(event.keepFullRounds, keepFullRounds) < keepFullRounds) {
      return true;
    }
  }
  return false;
}

/** A file's priority for the 8 kept: cited, then used, named or asked about, then inline, then related, then the rest. */
function keepRank(file: EvidenceFile, exactIds: ReadonlySet<string>): number {
  if (file.cited.length > 0) return 0;
  if (fileLooked(file, exactIds) || pointedAt(file)) return 1;
  if (file.placement === "inline") return 2;
  return file.related ? 3 : 4;
}

/**
 * The evidence record of a finished run, or undefined when the run had no attached files (a chat
 * without files shows no basis line). Ranges come from `result.coverage`, tool calls per file from
 * `result.evidence`, exact computations from `result.steps`, limits from `result.events`, the card
 * each file had in the prompt from `result.plan`. `context.question` tells which files the user
 * asked about, `context.keepFullRounds` which masking was routine. A raw (bypass) run is marked
 * `raw`: its `read` ranges are the start of each file, sent as is.
 */
export function buildMessageEvidence(result: AskResult, context: EvidenceContext = {}): MessageEvidence | undefined {
  const coverage = isRecord(result.coverage) ? Object.values(result.coverage) : [];
  if (coverage.length === 0) return undefined;

  const calls = new Map<string, number>();
  const summarized = new Set<string>();
  for (const entry of result.evidence ?? []) {
    if (NON_CALL_EVIDENCE.has(entry.tool)) continue;
    const id = entry.documentId.trim();
    calls.set(id, (calls.get(id) ?? 0) + 1);
    if (entry.tool === ANALYZE_TOOL && entry.whole === true) summarized.add(id);
  }

  const text = typeof result.text === "string" ? result.text.toLowerCase() : "";
  const question = typeof context.question === "string" ? context.question.toLowerCase() : "";
  const questionTerms = termsOf(question, MIN_NAME_TERM_LENGTH);
  const answerTerms = termsOf(text, MIN_NAME_TERM_LENGTH);
  const cards = isRecord(result.plan) && isRecord(result.plan.cards) ? result.plan.cards : {};
  const citedIds = new Set<string>();
  const citedNames = new Set<string>();
  for (const citation of result.citations?.citations ?? []) {
    if (citation.documentId) citedIds.add(citation.documentId);
    if (citation.document) citedNames.add(citation.document.toLowerCase());
  }
  for (const missing of result.citations?.unsupported ?? []) citedNames.add(missing.document.toLowerCase());

  const files: EvidenceFile[] = [];
  const seenIds = new Set<string>();
  for (const entry of coverage) {
    if (!isRecord(entry) || typeof entry.documentId !== "string" || seenIds.has(entry.documentId)) continue;
    seenIds.add(entry.documentId);
    const id = entry.documentId;
    const name = typeof entry.name === "string" && entry.name.trim() ? entry.name : id;
    const totalLines = count(entry.totalLines, 0);
    const read = clampRanges(mergeLineRanges(entry.readLines), totalLines);
    const matched = clampRanges(mergeLineRanges(entry.matchedLines), totalLines);
    const cited = clampRanges(mergeLineRanges(entry.citedLines), totalLines);
    const lower = name.toLowerCase();
    const placement = entry.placement === "inline" ? "inline" : "card";
    const named = citedIds.has(id) || citedNames.has(lower) || mentionsName(text, lower);
    const asked = mentionsName(question, lower);
    const card = placement === "card" ? cards[id] : undefined;
    // The card's preview lines ("  12| text"): what the model saw of the file without a tool.
    const preview = typeof card === "string" ? (card.match(/^\s*\d+\| /gm) ?? []).length : 0;
    let related = false;
    if (placement === "card" && !named && !asked) {
      const terms = fileTermsOf(name, typeof card === "string" ? card : undefined);
      related = sharedCount(questionTerms, terms) >= 1 || sharedCount(answerTerms, terms) >= ANSWER_TERMS_FOR_RELATED;
    }
    files.push({
      id,
      name,
      placement,
      totalLines,
      read: capRanges(read),
      matched: capRanges(matched),
      cited: capRanges(cited),
      seen: lineCount([...read, ...matched]),
      calls: calls.get(id) ?? 0,
      ...(summarized.has(id) ? { summarized: true as const } : {}),
      ...(named ? { named: true as const } : {}),
      ...(asked ? { asked: true as const } : {}),
      ...(related ? { related: true as const } : {}),
      ...(preview > 0 ? { preview } : {}),
    });
  }
  if (files.length === 0) return undefined;

  const exact = exactOf(result.steps, seenIds);
  const exactIds = new Set(exact.map((e) => e.documentId));
  const kept =
    files.length <= MAX_EVIDENCE_FILES
      ? files
      : files
          .map((file, index) => ({ file, index, rank: keepRank(file, exactIds) }))
          .sort((a, b) => a.rank - b.rank || a.index - b.index)
          .slice(0, MAX_EVIDENCE_FILES)
          .sort((a, b) => a.index - b.index)
          .map((item) => item.file);
  const keptIds = new Set(kept.map((file) => file.id));
  const steps = outOfStepsOf(result);
  const keepFullRounds = isFiniteNumber(context.keepFullRounds)
    ? Math.max(0, Math.trunc(context.keepFullRounds))
    : DEFAULT_KEEP_FULL_ROUNDS;

  return {
    v: 1,
    files: kept,
    exact: exact.filter((e) => keptIds.has(e.documentId)),
    maskedRounds: maskedRoundsOf(result),
    ...(trimmedToFitOf(result, keepFullRounds) ? { trimmedToFit: true as const } : {}),
    outOfSteps: steps.outOfSteps,
    ...(steps.maxTurns !== undefined ? { maxTurns: steps.maxTurns } : {}),
    toolCalls: result.steps?.length ?? 0,
    ...(result.bypassed === true ? { raw: true as const } : {}),
  };
}

// ---------------------------------------------------------------------------
// Basis items (what the UI shows)
// ---------------------------------------------------------------------------

export type BasisTone = "ok" | "info" | "warn";

/**
 * - "not-opened" (warn): a file that was only a preview in the prompt and that no tool looked at,
 *   while the reply is about it (`count` of `total` lines: what the preview showed, when known;
 *   `others`: more such files).
 * - "out-of-steps" (warn): the turn limit (`count`) stopped the tool calls.
 * - "hidden-before-answer" (warn, approximate): the context window ran short and older results were
 *   cut down; `count` (when known) older tool rounds were stand-ins when it answered.
 * - "exact-rows" / "exact-matches" / "exact" (ok): a tool computed over the file (`count` rows / matching lines).
 * - "partial-count" (warn): a grouped search stopped early, so it counted only part of the file.
 * - "read-fraction" (info): `count` of the file's `total` lines were shown (no `total` when the
 *   length is unknown). Normal for big files.
 * - "read-all" (info): every line of a file it read with tools.
 * - "summarized" (info): a whole-file pass in parts (not exact).
 * - "no-match" (info): the tools looked at the file but showed no lines (e.g. a search found nothing).
 * - "raw-prefix" (info): a raw run sent only the first `count` of `total` lines (no `total` when unknown).
 * - "raw-not-sent" (info): a raw run had no room left for this file (`others`: more such files).
 * - "whole-file" (info): the whole file was in the prompt.
 */
export type BasisCode =
  | "not-opened"
  | "out-of-steps"
  | "hidden-before-answer"
  | "exact-rows"
  | "exact-matches"
  | "exact"
  | "partial-count"
  | "read-fraction"
  | "read-all"
  | "summarized"
  | "no-match"
  | "raw-prefix"
  | "raw-not-sent"
  | "whole-file";

export type BasisParams = {
  /** File name (user-chosen). */
  file?: string;
  count?: number;
  total?: number;
  /** "not-opened" / "raw-not-sent": more files like this one. */
  others?: number;
};

export type BasisItem = { code: BasisCode; tone: BasisTone; params: BasisParams };

/** The tools (or a raw run's prefix, or an exact computation) showed or used this file. */
function fileLooked(file: EvidenceFile, exactIds: ReadonlySet<string>): boolean {
  return file.calls > 0 || file.read.length > 0 || file.matched.length > 0 || file.summarized === true || exactIds.has(file.id);
}

/** The answer or the question names the file. */
function pointedAt(file: EvidenceFile): boolean {
  return file.named === true || file.asked === true;
}

/** The lines shown of `file`, never more than its length (when known). */
function seenOf(file: EvidenceFile): number {
  return file.totalLines > 0 ? Math.min(file.seen, file.totalLines) : file.seen;
}

/** `{ count, total }` for a share of a file; `total` only when the length is known. */
function shareParams(file: EvidenceFile, seen: number): BasisParams {
  return file.totalLines > 0 ? { file: file.name, count: seen, total: file.totalLines } : { file: file.name, count: seen };
}

/**
 * A raw (bypass) run: no tools, the start of each file as is. How much of each file was sent (named
 * files first), then the files there was no room for. Never a warning: raw mode is a comparison.
 */
function rawBasis(files: readonly EvidenceFile[]): BasisItem[] {
  const items: BasisItem[] = [];
  const unsent: EvidenceFile[] = [];
  const ordered = files
    .map((file, index) => ({ file, index }))
    .sort((a, b) => Number(pointedAt(b.file)) - Number(pointedAt(a.file)) || a.index - b.index);
  for (const { file } of ordered) {
    const seen = seenOf(file);
    if (seen <= 0) {
      if (file.read.length === 0) unsent.push(file);
      continue;
    }
    if (file.totalLines > 0 && seen >= file.totalLines) items.push({ code: "whole-file", tone: "info", params: { file: file.name } });
    else items.push({ code: "raw-prefix", tone: "info", params: shareParams(file, seen) });
  }
  const firstUnsent = unsent[0];
  if (firstUnsent) items.push({ code: "raw-not-sent", tone: "info", params: { file: firstUnsent.name, others: unsent.length - 1 } });
  return items;
}

/**
 * The basis of a reply, most important first: warnings, exact computations, what was read of each
 * file the tools used (cited and named files first, then by lines seen), then whole files that were
 * in the prompt (only those the answer refers to, unless nothing else applies). Empty for a reply
 * without evidence or without files. The UI shows the first one or two in the basis line.
 *
 * "not-opened" flags a preview-only file no tool looked at when the answer or the question names
 * it, or, when the reply used no file at all (no tool result, no cited or named inline file, no
 * exact value), when it is about that file (`related`). A greeting, a general question or a sandbox
 * reply in a chat with files therefore says nothing.
 */
export function answerBasis(evidence: MessageEvidence | undefined | null): BasisItem[] {
  if (!evidence || evidence.v !== 1 || !Array.isArray(evidence.files) || evidence.files.length === 0) return [];
  const files = evidence.files;
  if (evidence.raw) return rawBasis(files);
  const exact = Array.isArray(evidence.exact) ? evidence.exact : [];
  const exactIds = new Set(exact.map((e) => e.documentId));
  const byId = new Map(files.map((file) => [file.id, file]));
  const items: BasisItem[] = [];

  // Warnings.
  const cards = files.filter((file) => file.placement === "card");
  const inline = files.filter((file) => file.placement === "inline");
  const referenced = inline.filter((file) => file.cited.length > 0 || pointedAt(file));
  const usedAFile = cards.some((file) => fileLooked(file, exactIds)) || referenced.length > 0 || exact.length > 0;
  const unopened = cards.filter((file) => !fileLooked(file, exactIds));
  const pointed = unopened.filter(pointedAt);
  // The reply used a file: only the unopened ones the question or answer names were needed. It used
  // none: the ones it is about too (a greeting or a general question is about none of them).
  const flagged = usedAFile ? pointed : [...pointed, ...unopened.filter((file) => !pointedAt(file) && file.related === true)];
  const firstFlagged = flagged[0];
  if (firstFlagged) {
    const shown = firstFlagged.preview ?? 0;
    const preview = shown > 0 && firstFlagged.totalLines > 0 ? { count: shown, total: firstFlagged.totalLines } : {};
    items.push({ code: "not-opened", tone: "warn", params: { file: firstFlagged.name, others: flagged.length - 1, ...preview } });
  }
  if (evidence.outOfSteps) {
    items.push({ code: "out-of-steps", tone: "warn", params: evidence.maxTurns !== undefined ? { count: evidence.maxTurns } : {} });
  }
  if (evidence.trimmedToFit === true && evidence.toolCalls > 0) {
    items.push({ code: "hidden-before-answer", tone: "warn", params: evidence.maskedRounds > 0 ? { count: evidence.maskedRounds } : {} });
  }

  // Exact computations.
  for (const entry of exact) {
    const file = byId.get(entry.documentId);
    if (!file) continue;
    if (entry.partial === true) items.push({ code: "partial-count", tone: "warn", params: { file: file.name } });
    else if (entry.rows !== undefined) items.push({ code: "exact-rows", tone: "ok", params: { file: file.name, count: entry.rows } });
    else if (entry.matches !== undefined) items.push({ code: "exact-matches", tone: "ok", params: { file: file.name, count: entry.matches } });
    else items.push({ code: "exact", tone: "ok", params: { file: file.name } });
  }

  // What the tools showed of each file they used.
  const used = cards
    .map((file, index) => ({ file, index }))
    .filter(({ file }) => fileLooked(file, exactIds))
    .sort(
      (a, b) =>
        Number(b.file.cited.length > 0) - Number(a.file.cited.length > 0) ||
        Number(pointedAt(b.file)) - Number(pointedAt(a.file)) ||
        b.file.seen - a.file.seen ||
        a.index - b.index,
    );
  for (const { file } of used) {
    const seen = seenOf(file);
    if (file.summarized) {
      items.push({ code: "summarized", tone: "info", params: { file: file.name } });
    } else if (exactIds.has(file.id)) {
      // The exact item says it; the header and sample rows it showed are not "reading".
      continue;
    } else if (seen > 0 && file.totalLines > 0 && seen >= file.totalLines) {
      items.push({ code: "read-all", tone: "info", params: { file: file.name } });
    } else if (seen > 0) {
      items.push({ code: "read-fraction", tone: "info", params: shareParams(file, seen) });
    } else {
      items.push({ code: "no-match", tone: "info", params: { file: file.name } });
    }
  }

  // Whole files in the prompt.
  for (const file of items.length === 0 ? inline : referenced) {
    items.push({ code: "whole-file", tone: "info", params: { file: file.name } });
  }
  return items;
}

/** One file of the Sources row: the lines it was shown and cited, as ranges that open the line preview. */
export type EvidenceSource = {
  file: EvidenceFile;
  /** Lines read or matched by a search, merged and capped. */
  shown: LineRange[];
  cited: LineRange[];
  /** A tool (or the prompt) showed or used the file. False for a preview-only file never looked at. */
  opened: boolean;
};

/**
 * The Sources row of a reply: cited files first, then files with lines shown, then the rest (each in
 * order). A whole file in the prompt is listed only when the answer cites or names it (it is "read"
 * whole on every reply, used or not).
 */
export function evidenceSources(evidence: MessageEvidence | undefined | null): EvidenceSource[] {
  if (!evidence || evidence.v !== 1 || !Array.isArray(evidence.files)) return [];
  const exactIds = new Set((Array.isArray(evidence.exact) ? evidence.exact : []).map((e) => e.documentId));
  return evidence.files
    .filter((file) => file.placement !== "inline" || file.cited.length > 0 || pointedAt(file))
    .map((file, index) => {
      const shown = capRanges([...file.read, ...file.matched]);
      const source: EvidenceSource = {
        file,
        shown,
        cited: capRanges(file.cited),
        opened: file.placement === "inline" || fileLooked(file, exactIds),
      };
      const rank = file.cited.length > 0 ? 0 : shown.length > 0 ? 1 : 2;
      return { source, index, rank };
    })
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((item) => item.source);
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

function sanitizeFile(raw: unknown): EvidenceFile | null {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === "string" ? raw.id : "";
  if (!id.trim()) return null;
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name : id;
  const totalLines = count(raw.totalLines, 0);
  const read = clampRanges(mergeLineRanges(raw.read), totalLines);
  const matched = clampRanges(mergeLineRanges(raw.matched), totalLines);
  const cited = clampRanges(mergeLineRanges(raw.cited), totalLines);
  const storedSeen = count(raw.seen, -1);
  const seen = storedSeen >= 0 ? storedSeen : lineCount([...read, ...matched]);
  return {
    id,
    name,
    placement: raw.placement === "inline" ? "inline" : "card",
    totalLines,
    read: capRanges(read),
    matched: capRanges(matched),
    cited: capRanges(cited),
    seen: totalLines > 0 ? Math.min(seen, totalLines) : seen,
    calls: count(raw.calls, 0),
    ...(raw.summarized === true ? { summarized: true as const } : {}),
    ...(raw.named === true ? { named: true as const } : {}),
    ...(raw.asked === true ? { asked: true as const } : {}),
    ...(raw.related === true ? { related: true as const } : {}),
    ...(count(raw.preview, 0) > 0 ? { preview: count(raw.preview, 0) } : {}),
  };
}

function sanitizeExact(raw: unknown, fileIds: ReadonlySet<string>): EvidenceExact | null {
  if (!isRecord(raw)) return null;
  const tool = typeof raw.tool === "string" ? raw.tool.trim() : "";
  const documentId = typeof raw.documentId === "string" ? raw.documentId : "";
  if (!tool || !fileIds.has(documentId)) return null;
  const rows = count(raw.rows, -1);
  const matches = count(raw.matches, -1);
  return { tool, documentId, ...(rows >= 0 ? { rows } : {}), ...(matches >= 0 ? { matches } : {}), ...(raw.partial === true ? { partial: true as const } : {}) };
}

/**
 * A stored evidence record made safe to use, or undefined: anything but a v1 record, and a record
 * without a usable file, is dropped (the reply then shows no basis line, like an old one). Malformed
 * files, ranges and exact entries are dropped one by one, the rest is kept; ranges are merged, cut
 * to the file's length and capped again, files to 8. Used on save too, so a stored record never
 * grows past the caps.
 */
export function sanitizeEvidence(raw: unknown): MessageEvidence | undefined {
  if (!isRecord(raw) || raw.v !== 1 || !Array.isArray(raw.files)) return undefined;
  const files: EvidenceFile[] = [];
  const ids = new Set<string>();
  for (const item of raw.files) {
    if (files.length >= MAX_EVIDENCE_FILES) break;
    const file = sanitizeFile(item);
    if (!file || ids.has(file.id)) continue;
    ids.add(file.id);
    files.push(file);
  }
  if (files.length === 0) return undefined;
  const exact: EvidenceExact[] = [];
  for (const item of Array.isArray(raw.exact) ? raw.exact : []) {
    if (exact.length >= MAX_EVIDENCE_EXACT) break;
    const entry = sanitizeExact(item, ids);
    if (entry) exact.push(entry);
  }
  const outOfSteps = raw.outOfSteps === true;
  const maxTurns = count(raw.maxTurns, 0);
  return {
    v: 1,
    files,
    exact,
    maskedRounds: count(raw.maskedRounds, 0),
    ...(raw.trimmedToFit === true ? { trimmedToFit: true as const } : {}),
    outOfSteps,
    ...(outOfSteps && maxTurns > 0 ? { maxTurns } : {}),
    toolCalls: count(raw.toolCalls, 0),
    ...(raw.raw === true ? { raw: true as const } : {}),
  };
}
