/**
 * Recipes: a starter question whose first step is chosen and run by code, not by the model.
 *
 * A recipe is a localized prompt (`chat.recipe.*`, with the file name) plus the tool calls the
 * harness makes as turn 1 in the model's place (`QuestionHooks.firstCalls`, through the one-line
 * "pinned" plugin below). A small model then starts from exact evidence (a grouped error search
 * with real example lines, the last lines of a log, exact table totals, a file's outline) and only
 * has to write the answer: no first tool call for it to skip or get wrong.
 *
 * The question carries a `RecipePin` (recipe id + file id, and a line range for "lines"), stored
 * on the user message so the queue, Regenerate and Edit run the same first step. Every call is
 * filled in here from the file's metadata (its log or CSV profile), never by the model, and carries
 * the file's real `document_id`.
 *
 * The guard: the calls are made only for a file the question sends as a card, or for a table
 * ("totals"). `askWithHarness` switches `files({ sources: true })` on for ANY extra plugin, which
 * declares search / read / overview even when every file is inline: a chat with only small inline
 * files gets no pinned plugin (`recipeRun` returns null). The one exception is "totals" on an inline
 * table. `aggregate_table` is declared for any attached table anyway; the plugin adds the search /
 * read / overview declarations as well (a few hundred prompt tokens), the price of totals computed
 * in code instead of by the model.
 *
 * Reads are sized to the tool result (`Budget.toolResultCharacters`), which cuts a longer read at
 * its end: from the real lines when the caller passes them (`recipeLineRanges` says which, see
 * `RecipeLimits.lines`), else from the file's mean line length. And the whole first step is sized to
 * the room the model's first request has left ({@link recipeRoom}): the window less a share for the
 * answer and everything else the harness sends (system prompt, tool guide and declarations, the files'
 * cards and inline text, the conversation and the question). The harness masks every tool round of a
 * request that does not fit its window, the pinned one too, before the model has seen it: a first step
 * that does not fit even when cut to its least useful size is not made (`recipeRun` returns null), and
 * the question runs as a plain one.
 *
 * Each call is priced at what its result will take, as exactly as it can be known before the question:
 * a read from its real lines (cut as the tool cuts it), the errors search, an overview or totals from
 * the result the caller got by running the call beforehand (`recipeProbeCalls` says which, see
 * `RecipeLimits.results`). The rest is priced at most: the ungrouped totals counted at their longest,
 * and any text not known beforehand at the most tokens a character may take (see
 * {@link MOST_TOKENS_PER_CHARACTER}), which cuts more than needed but never masks. That is the grouped
 * totals of a table too large to run beforehand (see {@link TOTALS_PROBE_CHARACTERS}), and any call
 * when the store fails.
 *
 * "lines" is never offered as a chip: other UI (a file report's "Ask about this", a file viewer)
 * sends a question pinned to exact lines with `linesPin`. Like every recipe it only runs for a file
 * sent as a card: an inline file is whole in the request already, so the question's text must name
 * the lines too.
 *
 * Pure: no React, no storage, no clock. Unit-tested in test/recipes.test.ts.
 */
import {
  BUILTIN_DECLARATIONS,
  canBeReadWhole,
  DEFAULT_BROWSER_BUDGET,
  detectLanguageDirective,
  estimateTokens,
  fitAnswer,
  numberedSize,
  planDocuments,
  renderToolGuide,
  sliceWhole,
  TOOL_NAMES,
  type Budget,
  type ChatMessage,
  type CsvColumnProfile,
  type DocumentFormat,
  type DocumentMeta,
  type DocumentPlan,
  type ExtraToolDefinition,
  type ModelAdapter,
  type ModelCapabilities,
  type Plugin,
  type QuestionContext,
  type StoredDocument,
  type ToolCall,
  type ToolDeclaration,
  type ToolResult,
} from "keyhole-harness";
import { hasTable } from "keyhole-harness/files";
import type { MessageKey } from "../i18n/translate";
import { sanitizeRecipePin } from "./conversations";
import type { RecipePin } from "./types";

export type { RecipePin };

export const RECIPE_IDS = ["errors", "tail", "totals", "outline", "lines"] as const;
export type RecipeId = (typeof RECIPE_IDS)[number];

/** Where the question puts a file: whole in the request, or as a card the tools read. */
export type DocumentPlacement = "inline" | "card";

/** The part of a `DocumentPlan` that says where each file goes (ids are enough). */
export type PlacementPlan = {
  inline: ReadonlyArray<{ id: string }>;
  searchable: ReadonlyArray<{ id: string }>;
};

export type Recipe = {
  id: RecipeId;
  /** File formats the recipe applies to. */
  formats: readonly DocumentFormat[];
  /**
   * "card": only for a file sent as a card (an inline file is already whole in the request);
   * "table": a table file, inline too (the totals are computed in code either way; for an inline
   * table the plugin also declares the other file tools, see the module comment).
   */
  needs: "card" | "table";
  /** The chip's prompt, with {file}; null for a recipe that is never offered as a chip ("lines"). */
  promptKey: MessageKey | null;
  /**
   * Most turns of a recipe question. A lower configured limit wins, but never below 2: the harness
   * skips the first calls when a question has a single turn. Turn 1 is the code's; 2 makes turn 2
   * the answer, 3 leaves the model one tool turn of its own before it.
   */
  maxTurns: number;
  /** The first calls on `meta` (`pin` gives the line range of "lines"). Empty: nothing to run. */
  calls(meta: DocumentMeta, pin: RecipePin, limits: RecipeLimits): ToolCall[];
  /**
   * The lines of `meta` the recipe reads, as `[from, to]` ranges in line order, for a recipe that
   * sizes its reads from the real lines ("errors", "tail", "lines"); empty when it reads none.
   */
  lineRanges?(meta: DocumentMeta, pin: RecipePin): Array<[number, number]>;
  /**
   * The calls on `meta` whose results cannot be told from the file's metadata, for the caller to run
   * before the question (see {@link recipeProbeCalls}): the same calls, with the same arguments, as
   * `calls` makes.
   */
  probeCalls?(meta: DocumentMeta, pin: RecipePin): ToolCall[];
};

/** Lines of a file, as `DocumentStore.readLines` returns them: `text[0]` is line `from`. */
export type RecipeLines = { documentId: string; from: number; text: readonly string[] };

/** A call run before the question (see {@link recipeProbeCalls}) and its result, as the file tools give it. */
export type RecipeResult = { call: ToolCall; result: ToolResult };

/** What the calls are sized for. */
export type RecipeLimits = {
  /** Characters a tool result may have (`Budget.toolResultCharacters`): a longer one is cut. */
  resultCharacters: number;
  /**
   * The pinned file's lines that the recipe reads (see {@link recipeLineRanges}), when the caller
   * has them: a read inside one of them is sized to the real lines, any other to the file's mean
   * line length.
   */
  lines?: readonly RecipeLines[];
  /**
   * Results of the recipe's calls that the caller ran (see {@link recipeProbeCalls}): a call with the
   * same name and arguments is priced at its result, any other by an estimate.
   */
  results?: readonly RecipeResult[];
  /** Most reads a "lines" pin may be split into (see {@link lineReadsFor}); 1 when not given. */
  lineReads?: number;
  /**
   * The room the first step has in the model's first request (see {@link recipeRoom}): the calls are
   * cut to fit it, and are none when even the least useful first step does not fit. Not given: sized
   * to `resultCharacters` alone.
   */
  room?: RecipeRoom;
};

/** What the first step (its calls and their results) may take in the model's first request. */
export type RecipeRoom = {
  /**
   * Tokens as the harness counts a tool round (see {@link stepTokens}): each call and each result as
   * the adapter writes them, with their messages' markers, else their JSON and 8 tokens apiece; times
   * `scale`, rounded up one by one.
   */
  tokens: number;
  /** The token scale the question starts from (`RecipeRequest.tokenScale`); 1 when there is none. */
  scale: number;
  /** `RecipeRequest.toolCallText` and `toolResultText`: how the model's adapter writes a tool round. */
  toolCallText?: ModelCapabilities["toolCallText"];
  toolResultText?: ModelCapabilities["toolResultText"];
};

/**
 * What the question's request holds besides the first step, as the caller gives it to
 * `askWithHarness`, and how the model's adapter writes its tool list. {@link recipeRoom} counts the
 * rest (the files, the tool guide, the file tools' declarations) from the plan.
 */
export type RecipeRequest = {
  /** `AskOptions.messages`: the conversation sent before the question, and the question. */
  messages: readonly ChatMessage[];
  /** `AskOptions.system`; blank or not given: the harness's default system prompt. */
  system?: string;
  /** `AskOptions.extraTools`: declared to the model and listed in the tool guide. */
  extraTools?: readonly ExtraToolDefinition[];
  /**
   * Whether whole-file reads can be offered: `AskOptions.wholeDocumentAnalysis` is not false and the
   * model has `generateText`. Then a card the harness can read whole adds a line to the tool guide
   * and a declaration. Not given: true (counted).
   */
  wholeReads?: boolean;
  /** The token scale the question starts from (`AskOptions.tokenScale`, else the model's
   *  `capabilities.tokenScale`): the harness multiplies its estimates by it. */
  tokenScale?: number;
  /**
   * The model's `capabilities.toolListText`: what the adapter adds to a request for its tools, for the
   * tools phase (`toolChoice: "auto"`) and for the answer (`"none"`), which the harness counts as sent.
   * The WebLLM adapter writes a short list for the tools phase, and for the answer no list, only its
   * note against tool calls (each after a blank line). Not given: the declarations as JSON, with every
   * request, as the harness counts them then (an OpenAI-compatible endpoint gets them so, and nothing
   * else of the adapter's own).
   */
  toolListText?: ModelCapabilities["toolListText"];
  /**
   * The model's `capabilities.toolCallText` and `toolResultText`: the text its adapter sends for a
   * tool call and for a call's result, which the harness counts as sent (the WebLLM adapter's
   * `<tool_call>` and `<tool_response>` lines). Not given: a call's name and arguments, and a
   * result's JSON, with 8 tokens apiece, as the harness counts them then.
   */
  toolCallText?: ModelCapabilities["toolCallText"];
  toolResultText?: ModelCapabilities["toolResultText"];
  /**
   * What the question's other plugins add to the request (web access, src/lib/webAccess.ts): its
   * rules and its tools, as {@link pluginParts} gets them. Their own first calls are not counted: a
   * pinned question runs web access with {@link withoutFirstSearch}.
   */
  plugins?: RecipePluginParts;
};

/** What a question's plugins add to its request besides the files: see {@link pluginParts}. */
export type RecipePluginParts = {
  /** Their tool declarations, in plugin order: the tool list holds them after the extra tools. */
  declarations: readonly ToolDeclaration[];
  /** Their system text, in plugin order: after the tool guide. */
  system: readonly string[];
  /** Their text in front of the first user message, block by block. */
  blocks: readonly string[];
};

/**
 * Reads a "lines" pin may be split into in `budget`'s window: as many full tool results (at most
 * {@link MAX_LINE_READS}) as fit half of what the request may hold (the window less the reply's
 * reserve), and at least 1. A 4K window gets one read, so the reply keeps its room; 8K and more, two.
 * The most: the reads are also cut to the room the request has left (see {@link recipeRoom}).
 */
export function lineReadsFor(budget: Pick<Budget, "contextTokens" | "reservedTokens" | "toolResultCharacters">): number {
  const room = (Math.max(0, budget.contextTokens - budget.reservedTokens) * CHARACTERS_PER_TOKEN) / 2;
  const reads = Math.floor(room / Math.max(1, budget.toolResultCharacters));
  return Math.max(1, Math.min(MAX_LINE_READS, Number.isFinite(reads) ? reads : 1));
}

const DEFAULT_LIMITS: RecipeLimits = { resultCharacters: DEFAULT_BROWSER_BUDGET.toolResultCharacters };

/**
 * Errors and the like in a log, for a grouped regex search (any case): every line the file's log
 * profile counts as ERROR or FATAL (keyhole-harness `levelOf`), so the search and the profile's top
 * issues agree. The level words (ERR, CRIT, EMERG; PANIC too), an ALERT level marked as one (`[alert]`,
 * `level=alert`, `"level":"alert"`: the plain word is too common in messages), pino's numeric levels
 * 50 and 60, and glog's `E` / `F` line prefixes.
 */
export const ERROR_LEVELS_QUERY = [
  // Run case-sensitive, as levelOf reads a bare level: "connection error" in a WARN line is not one.
  "\\b(?:ERROR|ERR|FATAL|CRIT(?:ICAL)?|EMERG|PANIC)\\b",
  // A level marked as one ([error], level=error, "level":"error") may be lowercase.
  '(?:\\[|\\b(?:level|lvl|severity)=\\s*"?|"(?:level|severity)"\\s*:\\s*")(?:fatal|critical|crit|emerg|alert|ALERT|error|err|panic)\\b',
  '"level"\\s*:\\s*[56]0\\b',
  "^[EF]\\d{4} \\d{2}:\\d{2}:\\d{2}",
].join("|");
/** Error groups the search returns: enough for an overview, short enough for a 4K window. */
const ERROR_GROUPS = 10;
/** Example entries (the profile's top ERROR / FATAL templates) read with a line on each side. */
const ERROR_EXAMPLES = 3;
/** Most lines of a log's end the "tail" recipe reads (fewer when its lines are long). */
export const TAIL_LINES = 40;
/** Most lines a "lines" pin reads (a longer range is cut to its first lines). */
export const MAX_PINNED_LINES = 60;
/**
 * Most reads a "lines" pin makes in a large window (see {@link lineReadsFor}): a range one tool
 * result cannot hold is split in two (each read has a result of its own); what two cannot hold is
 * cut, at its end.
 */
export const MAX_LINE_READS = 2;
/** Characters of a read's result left free for what the size estimate cannot see (a note, a flag). */
const READ_MARGIN = 32;
/** Characters per token of plain text, a low estimate (for sizing reads to the window). */
const CHARACTERS_PER_TOKEN = 3;
/**
 * Fewest lines a pinned read ("lines", "tail") is worth making when the room is what cuts it: a room
 * that holds fewer makes none. When the tool's results are what cuts it (lines so long that one result
 * holds one or two of them), the read holds what its results do, at least one line (see
 * {@link leastLines}).
 */
export const MIN_READ_LINES = 3;
/**
 * Tokens a pinned question keeps free for its answer at least (see {@link answerTokens}): about 380
 * words, enough for an answer about the lines it read.
 */
const ANSWER_TOKENS = 512;
/** Tokens of the room left free for what its count cannot see exactly (rounding, a note in a result). */
const SAFETY_TOKENS = 64;
/**
 * The harness's default system prompt, used when the question gives none (`askWithHarness` does not
 * export it): 47 tokens by `estimateTokens`, 49 with the blank line before the next part. A high estimate.
 */
const DEFAULT_SYSTEM_TOKENS = 64;
/**
 * The note the harness adds before the answer turn ("Stop calling tools. …", not exported): 37 tokens
 * by `estimateTokens`, 42 with the 5 of its message. The harness counts it as history, with the
 * conversation, and so does the room. A high estimate.
 */
const ANSWER_NOTE_TOKENS = 48;
/**
 * What the chat format adds for each message, its role's markers, as the harness counts it (keyhole-harness
 * `estimateMessageTokens`; the system text has them too); a second part of a message adds a token, for the
 * blank line before it.
 */
const MESSAGE_TOKENS = 5;
/** What the harness counts in every request for the opening of the reply (keyhole-harness `REPLY_TOKENS`). */
const REPLY_TOKENS = 4;
/**
 * How far under its count the harness takes its estimate of a request to be, as a share of the estimate
 * (keyhole-harness `ESTIMATE_ERROR_SHARE`): its pre-send guard keeps that room as well as the answer's
 * (see {@link harnessRequestTokens}).
 */
const HARNESS_ESTIMATE_ERROR_SHARE = 0.08;
/**
 * Most tokens per character `estimateTokens` gives a tool result's JSON: a letter after a digit is
 * 1.05, a capital after a lower-case letter 1.3, a digit 1.05, so "aA1" over and over is 1.13, the most
 * a search of the estimator found (a line break, 1.2, is written `\\n` in JSON); a little more, for
 * rounding.
 * The price of text not known before the call: the file's own density does not bound it (a metrics
 * dump at the end of a log of words, a table padded with spaces whose cells are dense).
 * test/recipes.test.ts checks it against the estimator.
 */
export const MOST_TOKENS_PER_CHARACTER = 1.16;
/** Characters of a group's key in a grouped search: the harness cuts a longer one. */
const GROUP_KEY_CHARACTERS = 120;
/** A column with this many distinct values (or fewer, at least 2) groups the totals. */
const MAX_GROUPS = 24;

/**
 * Last words of number columns whose sum means nothing: ids and codes ("order_id", "rowNo", "ZIP
 * code"), parts of a date or time ("Year", "Month", "week", "hour"; the plurals, durations such as
 * "Hours", are summed), scales ("rating", "score", "rank") and coordinates.
 */
const NOT_SUMMED_WORDS: ReadonlySet<string> = new Set([
  "id", "ids", "no", "nr", "num", "number", "code", "zip", "postal", "phone", "index", "idx",
  "year", "yr", "quarter", "qtr", "month", "week", "weekday", "dow", "day", "hour", "minute", "second",
  "age", "rating", "score", "rank", "grade", "priority", "lat", "latitude", "lon", "lng", "longitude",
]);

/** Words of a column name, lower case: "orderId" and "order_id" are both "order", "id". */
function nameWords(name: string): string[] {
  return name
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, "$1 $2")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

export function notSummed(name: string): boolean {
  if (name === "#") return true;
  const last = nameWords(name).at(-1);
  return last === undefined || NOT_SUMMED_WORDS.has(last);
}

/** Number columns worth summing first, when a table has several. */
const MONEY_LIKE_COLUMN = /amount|total|revenue|sales|price|cost|value|debit|credit|balance|spend|paid|fee|income|expense|profit|sum/i;
/** Then counts of things ("Units", "qty", "Hours"). */
const COUNT_WORDS: ReadonlySet<string> = new Set([
  "unit", "units", "qty", "quantity", "quantities", "count", "items", "pcs", "pieces", "sold", "orders",
  "volume", "hours", "minutes", "days", "visits", "views", "clicks", "sessions", "downloads", "tickets",
]);

function countLike(name: string): boolean {
  return nameWords(name).some((word) => COUNT_WORDS.has(word));
}

function read(meta: DocumentMeta, start: number, end: number): ToolCall {
  return { name: TOOL_NAMES.read, args: { document_id: meta.id, start_line: start, end_line: end } };
}

/** `[from, to]` cut to the file's lines; null when nothing of it is in the file. */
function clampRange(meta: DocumentMeta, from: number, to: number): [number, number] | null {
  const last = Math.max(0, Math.trunc(meta.lines));
  const start = Math.max(1, Math.trunc(from));
  const end = Math.min(last, Math.trunc(to));
  return start <= end ? [start, end] : null;
}

/** Ranges in line order, overlapping or touching ones merged. */
function mergeRanges(ranges: ReadonlyArray<[number, number]>): Array<[number, number]> {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const [from, to] of sorted) {
    const last = out.at(-1);
    if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}

/**
 * Tokens a call and its result take in the request, as the harness counts a tool round;
 * `resultTokens` is `estimateTokens` of the result's JSON. With the adapter's text for a round
 * (`room.toolCallText`, `room.toolResultText`): that text, the result's tags priced around its JSON
 * ({@link resultTagTokens}), and the markers of the round's messages (5 tokens) for the round's first
 * call and result (`first`), a line (1) for a later one. Without it: the call's name and arguments
 * and the result's JSON, with 8 tokens apiece. Times the room's scale, each rounded up.
 */
function stepTokens(call: ToolCall, resultTokens: number, room: RecipeRoom | undefined, first = true): number {
  const scale = room?.scale ?? 1;
  const markers = first ? MESSAGE_TOKENS : 1;
  const callTokens = room?.toolCallText
    ? estimateTokens(room.toolCallText(call)) + markers
    : estimateTokens(`${call.name}${JSON.stringify(call.args)}`) + 8;
  const resultPart = room?.toolResultText ? resultTokens + resultTagTokens(call, room.toolResultText) + markers : resultTokens + 8;
  return Math.ceil(callTokens * scale) + Math.ceil(resultPart * scale);
}

/**
 * What `write` adds to a result's JSON: its text around an empty result, less that result, and a token
 * for where the tags meet the JSON. A high estimate (test/recipes.test.ts checks it against the WebLLM
 * adapter's tags).
 */
function resultTagTokens(call: ToolCall, write: NonNullable<RecipeRoom["toolResultText"]>): number {
  return Math.max(0, estimateTokens(write(call, {})) - estimateTokens("{}")) + 1;
}

/** Tokens of `characters` of a result whose text is not known before the call: at most (see {@link MOST_TOKENS_PER_CHARACTER}). */
function unknownTokens(characters: number): number {
  return Math.ceil(Math.max(0, characters) * MOST_TOKENS_PER_CHARACTER);
}

/** The tokens of `limits.room`, or Infinity when the calls are not sized to a room. */
function roomTokens(limits: RecipeLimits): number {
  return limits.room ? limits.room.tokens : Number.POSITIVE_INFINITY;
}

/**
 * A read whose lines are not known (the store failed before the question): a whole tool result at
 * most, since a line may be as long as the tool allows and as dense as text gets.
 */
function unknownReadTokens(limits: RecipeLimits): number {
  return unknownTokens(limits.resultCharacters);
}

/**
 * The result the caller got for `call` (see `RecipeLimits.results`): a call with the same name and
 * arguments, made before the question on the same file and budget, gets the same result. Undefined when
 * the caller has none.
 */
function measuredResult(call: ToolCall, limits: RecipeLimits): ToolResult | undefined {
  const args = JSON.stringify(call.args);
  return limits.results?.find((item) => item.call.name === call.name && JSON.stringify(item.call.args) === args)?.result;
}

/** `estimateTokens` of {@link measuredResult}; undefined when the caller has none. */
function measuredTokens(call: ToolCall, limits: RecipeLimits): number | undefined {
  const result = measuredResult(call, limits);
  return result ? estimateTokens(JSON.stringify(result)) : undefined;
}

/**
 * Tokens of the result of a read of lines `from`–`to` of `meta`: from the caller's lines as the tool
 * gives them, cut to its size (see {@link toolReadJson}); with none, a whole result at most (see
 * {@link unknownReadTokens}).
 */
function readTokens(meta: DocumentMeta, from: number, to: number, limits: RecipeLimits): number {
  const known = knownLines(meta, [from, to], limits);
  if (!known) return unknownReadTokens(limits);
  return resultTokens(meta, from, known, limits);
}

/** Tokens of the result of a read of `texts` (`texts[0]` is line `from`), as the tool gives it (see {@link toolReadJson}). */
function resultTokens(meta: DocumentMeta, from: number, texts: readonly string[], limits: RecipeLimits): number {
  return estimateTokens(toolReadJson(meta, from, texts, limits.resultCharacters));
}

/**
 * `read_document`'s result for these lines of `meta` (`texts[0]` is line `from`) as the tool cuts it to
 * `limit` characters (keyhole-harness src/files/tools.ts), as JSON: whole when it fits; else its first
 * lines, three quarters as many each time, with a note; else, down to one line, the numbered text cut
 * to the limit less 220 characters for the other fields, and that cut further by `fitAnswer` when its
 * JSON escapes still do not fit (quotes, backslashes).
 */
export function toolReadJson(meta: Pick<DocumentMeta, "name" | "lines">, from: number, texts: readonly string[], limit: number): string {
  const whole = readResultJson(meta, from, texts);
  if (whole.length <= limit) return whole;
  const numbered = (count: number): string => texts.slice(0, count).map((text, index) => `${from + index}| ${text}`).join("\n");
  let kept = texts.length;
  while (kept > 1) {
    const candidate = JSON.stringify({
      document: meta.name,
      lines: `${from}-${from + kept - 1}`,
      total_lines: meta.lines,
      content: numbered(kept),
      note: `Showing lines ${from}-${from + kept - 1} to fit size limit. Continue from start_line ${from + kept}.`,
    });
    if (candidate.length <= limit) return candidate;
    kept = Math.max(1, Math.floor(kept * 0.75));
  }
  const cut = {
    document: meta.name,
    lines: `${from}-${from + texts.length - 1}`,
    total_lines: meta.lines,
    content: sliceWhole(numbered(texts.length), Math.max(200, limit - 220)),
  };
  return JSON.stringify(fitAnswer(cut, limit));
}

/**
 * Tokens of each group the errors search can return, largest first, when the log profile knows them
 * all: its ERROR and FATAL templates count every such line, and a group's key is its template (cut to
 * {@link GROUP_KEY_CHARACTERS}). Undefined when some lines are not in the profile's templates.
 */
function knownErrorGroupTokens(meta: DocumentMeta, most: number): number[] | undefined {
  const profile = meta.logProfile;
  if (!profile) return undefined;
  const issues = profile.topIssues.filter((issue) => issue.level === "ERROR" || issue.level === "FATAL");
  const lines = (profile.levels.ERROR ?? 0) + (profile.levels.FATAL ?? 0);
  const counted = issues.reduce((sum, issue) => sum + issue.count, 0);
  if (issues.length === 0 || counted < lines) return undefined;
  return issues
    .map((issue) => {
      const group = { key: sliceWhole(issue.template, GROUP_KEY_CHARACTERS), count: most, first_line: most, last_line: most };
      return estimateTokens(JSON.stringify(group)) + 1;
    })
    .sort((a, b) => b - a);
}

/**
 * The grouped errors search with `groups` groups: its result by a high estimate. The fields around
 * the groups are known (the file name, the query echoed back, counts at most the file's lines); so are
 * the groups when the log profile knows them all, else each is counted with a key of the longest
 * kind. The tool cuts the result to its size.
 */
function errorSearchTokens(meta: DocumentMeta, groups: number, limits: RecipeLimits): number {
  const most = Math.max(1, Math.trunc(meta.lines));
  const frame = JSON.stringify({
    document: meta.name,
    mode: "regex",
    query: ERROR_LEVELS_QUERY,
    group_by: "shape",
    total_matching_lines: most,
    total_groups: most,
    other_count: most,
    lines_without_group: most,
    note: `Showing ${groups} of ${most} groups to fit size limit.`,
    groups: [],
  });
  const known = knownErrorGroupTokens(meta, most);
  const group = JSON.stringify({ key: "x".repeat(GROUP_KEY_CHARACTERS), count: most, first_line: most, last_line: most });
  const listed = known
    ? known.slice(0, groups).reduce((sum, tokens) => sum + tokens, 0)
    : unknownTokens(groups * (group.length + 1));
  return Math.min(unknownTokens(limits.resultCharacters), estimateTokens(frame) + listed);
}

/**
 * The lines around the first entry of each of the top {@link ERROR_EXAMPLES} ERROR / FATAL templates of
 * `meta`'s log profile (a line on each side, cut to the file), in the profile's order: FATAL first,
 * then by count.
 */
function exampleRanges(meta: DocumentMeta): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (const issue of meta.logProfile?.topIssues ?? []) {
    if (ranges.length >= ERROR_EXAMPLES) break;
    if (issue.level !== "ERROR" && issue.level !== "FATAL") continue;
    if (!Number.isFinite(issue.firstLine)) continue;
    const range = clampRange(meta, issue.firstLine - 1, issue.firstLine + 1);
    if (range) ranges.push(range);
  }
  return ranges;
}

/** The grouped regex search for the errors of `meta`, with at most `groups` groups. */
function errorSearch(meta: DocumentMeta, groups: number): ToolCall {
  return {
    name: TOOL_NAMES.search,
    args: { document_id: meta.id, query: ERROR_LEVELS_QUERY, mode: "regex", case_sensitive: true, group_by: "shape", max_results: groups },
  };
}

/**
 * Tokens of the errors search's result with `groups` groups: the caller's result of that search (see
 * `RecipeLimits.results`); else, from the caller's result of the search with {@link ERROR_GROUPS}
 * groups, the same result with its first `groups` groups (the search lists the largest groups first,
 * however many it shows) and the longest note on the rest; else {@link errorSearchTokens}.
 */
function errorSearchResultTokens(meta: DocumentMeta, groups: number, limits: RecipeLimits): number {
  const exact = measuredTokens(errorSearch(meta, groups), limits);
  if (exact !== undefined) return exact;
  const most = measuredResult(errorSearch(meta, ERROR_GROUPS), limits);
  const listed = most?.groups;
  if (!most || !Array.isArray(listed)) return errorSearchTokens(meta, groups, limits);
  if (groups >= listed.length) return estimateTokens(JSON.stringify(most));
  const total = typeof most.total_groups === "number" ? most.total_groups : listed.length;
  const fewer = { ...most, note: `Showing ${groups} of ${total} groups to fit size limit.`, groups: listed.slice(0, groups) };
  return estimateTokens(JSON.stringify(fewer));
}

function errorCalls(meta: DocumentMeta, _pin: RecipePin, limits: RecipeLimits): ToolCall[] {
  let tokens = roomTokens(limits);
  const search = (groups: number): ToolCall => errorSearch(meta, groups);
  const searchTokens = (groups: number): number => stepTokens(search(groups), errorSearchResultTokens(meta, groups, limits), limits.room);
  // As many groups as the room holds: the search's exact counts are worth making with one group.
  let groups = ERROR_GROUPS;
  if (Number.isFinite(tokens)) {
    while (groups > 0 && searchTokens(groups) > tokens) groups--;
    if (groups === 0) return [];
    tokens -= searchTokens(groups);
  }
  // The groups are templates with <n> / <ip> placeholders: real lines of the top ones go next to them,
  // so the model quotes the file and not the placeholders. Each example is read whole or not at all
  // (its middle line is the entry); in a small room, the examples of the top entries that fit.
  const ranges = exampleRanges(meta);
  const reads = (count: number) => mergeRanges(ranges.slice(0, count)).map(([from, to]) => read(meta, from, to));
  const cost = (calls: ToolCall[]) =>
    calls.reduce(
      (sum, call) =>
        sum + stepTokens(call, readTokens(meta, call.args.start_line as number, call.args.end_line as number, limits), limits.room, false),
      0,
    );
  let examples = ranges.length;
  while (examples > 0 && cost(reads(examples)) > tokens) examples--;
  return [search(groups), ...reads(examples)];
}

/**
 * The number column the totals sum, or undefined (the totals then count rows only): money-like names
 * first, then counts of things, then any other; never ids, date parts or scales.
 */
export function sumColumn(columns: readonly CsvColumnProfile[]): CsvColumnProfile | undefined {
  const numbers = columns.filter((column) => column.type === "number" && column.name.trim() && !notSummed(column.name.trim()));
  return (
    numbers.find((column) => MONEY_LIKE_COLUMN.test(column.name)) ??
    numbers.find((column) => countLike(column.name)) ??
    numbers[0]
  );
}

/** The text column the totals group by (2 to 24 distinct values), or undefined. */
export function groupColumn(columns: readonly CsvColumnProfile[]): CsvColumnProfile | undefined {
  return columns.find(
    (column) =>
      column.type === "string" &&
      column.name.trim().length > 0 &&
      column.distinctEstimate >= 2 &&
      column.distinctEstimate <= MAX_GROUPS,
  );
}

/** The longest sum the totals give, as JSON writes it: 15 significant digits (keyhole-harness `tidy`), a sign, leading zeros. */
const LONGEST_SUM = -0.00000123456789012345;

/**
 * The totals' result when the caller did not run them (see {@link recipeProbeCalls}), at most. The
 * ungrouped totals are known but for their numbers: every field the tool may add, counts and line
 * numbers of the file's line count, a sum of 15 digits. Grouped, or without a profile, a whole result
 * (see {@link unknownTokens}): a group's key is a cell as written, of any length (the tool shows it
 * whole), and the profile names only the first three values of the column's first 5,000 rows.
 */
export function totalsTokens(meta: DocumentMeta, sum: CsvColumnProfile | undefined, group: CsvColumnProfile | undefined, limits: RecipeLimits): number {
  const whole = unknownTokens(limits.resultCharacters);
  const columns = meta.csvProfile?.columns;
  if (!columns || group) return whole;
  const most = Math.max(1, Math.trunc(meta.lines));
  const summed = sum ? `sum:${sum.name.trim()}` : undefined;
  const frame = JSON.stringify({
    document: meta.name,
    table: `CSV (${meta.name})`,
    columns: columns.map((column) => column.name),
    header_line: most,
    rows_read: most,
    rows_matched: most,
    total_groups: most,
    groups: [],
    other_rows: most,
    ...(summed ? { non_numeric_skipped: { [summed]: most } } : {}),
    note: `Showing ${most} of ${most} results to fit size limit.`,
  });
  const values: Record<string, number> = { count: most };
  if (summed) values[summed] = LONGEST_SUM;
  const row = JSON.stringify({ key: {}, count: most, values, lines: [most, most, most] });
  return Math.min(whole, estimateTokens(frame) + estimateTokens(row) + 1);
}

/**
 * The totals of `meta`: count, and the sum of {@link sumColumn}, grouped by {@link groupColumn} when
 * `grouped` and the table has one. No profile, or no usable columns: the row count alone is still exact.
 */
function totalsCall(meta: DocumentMeta, grouped: boolean): ToolCall {
  const columns = meta.csvProfile?.columns ?? [];
  const sum = sumColumn(columns);
  const group = groupColumn(columns);
  return {
    name: TOOL_NAMES.aggregate,
    args: {
      document_id: meta.id,
      metrics: sum ? ["count", `sum:${sum.name.trim()}`] : ["count"],
      ...(grouped && group ? { group_by: [group.name.trim()] } : {}),
    },
  };
}

/** The totals as {@link totalsCalls} may make them: grouped first, when the table has a column to group by. */
function totalsVariants(meta: DocumentMeta): ToolCall[] {
  return groupColumn(meta.csvProfile?.columns ?? []) ? [totalsCall(meta, true), totalsCall(meta, false)] : [totalsCall(meta, false)];
}

/**
 * Most characters of a table whose totals the caller runs before the question (see
 * {@link recipeProbeCalls}): `aggregate_table` reads the whole table at once, on the page's thread,
 * and cannot be stopped midway (about 170 to 330 ms per MB, src/state/fileReport.ts
 * `REPORT_AUTO_BYTES`; a narrow table of many short rows up to about 400). A larger table's totals are
 * priced by {@link totalsTokens}.
 */
export const TOTALS_PROBE_CHARACTERS = 2 * 1024 * 1024;
/**
 * Most characters of a table whose totals the caller runs both ways, grouped and not: tens of ms each,
 * up to about 0.1 s for both on a narrow table of many rows.
 */
export const TOTALS_PROBE_BOTH_CHARACTERS = 256 * 1024;

/**
 * The totals the caller runs before the question: both of {@link totalsVariants} for a table of at
 * most {@link TOTALS_PROBE_BOTH_CHARACTERS}; the first only (the grouped one, when the table has a
 * column to group by) up to {@link TOTALS_PROBE_CHARACTERS}, the other priced by {@link totalsTokens};
 * none for a larger table.
 */
function totalsProbe(meta: DocumentMeta): ToolCall[] {
  if (meta.characters > TOTALS_PROBE_CHARACTERS) return [];
  const variants = totalsVariants(meta);
  return meta.characters <= TOTALS_PROBE_BOTH_CHARACTERS ? variants : variants.slice(0, 1);
}

function totalsCalls(meta: DocumentMeta, _pin: RecipePin, limits: RecipeLimits): ToolCall[] {
  const tokens = roomTokens(limits);
  if (!Number.isFinite(tokens)) return [totalsCall(meta, true)];
  // In a small room, the totals of the whole table without the groups.
  const columns = meta.csvProfile?.columns ?? [];
  const sum = sumColumn(columns);
  for (const made of totalsVariants(meta)) {
    const group = made.args.group_by ? groupColumn(columns) : undefined;
    if (stepTokens(made, measuredTokens(made, limits) ?? totalsTokens(meta, sum, group, limits), limits.room) <= tokens) return [made];
  }
  return [];
}

/** The overview of `meta`. */
function outlineCall(meta: DocumentMeta): ToolCall {
  return { name: TOOL_NAMES.overview, args: { document_id: meta.id } };
}

/**
 * The file's overview; none when the room cannot hold it, by the caller's result (see
 * `RecipeLimits.results`), or else by a whole tool result.
 */
function outlineCalls(meta: DocumentMeta, _pin: RecipePin, limits: RecipeLimits): ToolCall[] {
  const call = outlineCall(meta);
  const tokens = roomTokens(limits);
  const result = measuredTokens(call, limits) ?? unknownTokens(limits.resultCharacters);
  if (Number.isFinite(tokens) && stepTokens(call, result, limits.room) > tokens) return [];
  return [call];
}

/**
 * How many last lines of `meta` fit one tool result, estimated from the file's mean line length
 * (with room for the line numbers, JSON escaping and the result's other fields): between 1 and
 * {@link TAIL_LINES}. For when the real lines are not known: a file whose last lines are longer
 * than the rest (a stack trace) still gets its read cut before the end.
 */
export function tailLines(meta: Pick<DocumentMeta, "characters" | "lines">, resultCharacters: number): number {
  const mean = meta.lines > 0 && meta.characters > 0 ? meta.characters / meta.lines : 80;
  const room = Math.max(0, resultCharacters - 300);
  const fit = Math.floor(room / (mean * 1.2 + 10));
  return Math.max(1, Math.min(TAIL_LINES, Number.isFinite(fit) ? fit : 1));
}

/**
 * `read_document`'s result for these lines of `meta`, as JSON (`texts[0]` is line `from`): the file
 * name, the range, the line count and the numbered lines ("12| …").
 */
function readResultJson(meta: Pick<DocumentMeta, "name" | "lines">, from: number, texts: readonly string[]): string {
  const content = texts.map((text, index) => `${from + index}| ${text}`).join("\n");
  return JSON.stringify({
    document: meta.name,
    lines: `${from}-${from + texts.length - 1}`,
    total_lines: meta.lines,
    content,
  });
}

/**
 * The most of `texts` (from the start, or from the end) one read holds: its result within
 * `limits.resultCharacters` (the tool cuts a first line longer than that), and the read with its
 * result within `tokens`. 0 when not even one line fits the tokens. `first`: the read is the round's
 * first call (see {@link stepTokens}).
 */
function linesThatFit(
  meta: DocumentMeta,
  from: number,
  texts: readonly string[],
  limits: RecipeLimits,
  end: "start" | "end",
  tokens: number = roomTokens(limits),
  first = true,
): number {
  const room = limits.resultCharacters - READ_MARGIN;
  let kept = 0;
  for (let count = 1; count <= texts.length; count++) {
    const part = end === "start" ? texts.slice(0, count) : texts.slice(texts.length - count);
    const start = end === "start" ? from : from + texts.length - count;
    const json = readResultJson(meta, start, part);
    if (count > 1 && json.length > room) break;
    // A first line longer than a whole result is cut by the tool: priced at what the tool keeps.
    if (
      Number.isFinite(tokens) &&
      stepTokens(read(meta, start, start + count - 1), resultTokens(meta, start, part, limits), limits.room, first) > tokens
    ) {
      break;
    }
    kept = count;
  }
  return kept;
}

/**
 * The fewest lines a pinned read of `available` lines is worth making: {@link MIN_READ_LINES}, fewer
 * when the range is shorter, or when `results` (how many lines the read's tool results hold, the room
 * aside) hold fewer: a file of long lines still gets the lines its results hold. At least 1.
 */
function leastLines(available: number, results: number): number {
  return Math.max(1, Math.min(MIN_READ_LINES, available, results));
}

/** How many of `texts` (from their start) `reads` tool results hold, one after the other, the room aside. */
function linesResultsHold(meta: DocumentMeta, from: number, texts: readonly string[], limits: RecipeLimits, reads: number): number {
  let held = 0;
  for (let made = 0; made < reads && held < texts.length; made++) {
    const count = linesThatFit(meta, from + held, texts.slice(held), limits, "start", Number.POSITIVE_INFINITY);
    if (count === 0) break;
    held += count;
  }
  return held;
}

/**
 * The most lines of `[from, to]` (from its start, or from its end) one read holds within `tokens` when
 * the lines are not known: the result estimated from the file's mean line length. 0 when not even one
 * line fits.
 */
function unknownLinesThatFit(meta: DocumentMeta, [from, to]: [number, number], end: "start" | "end", limits: RecipeLimits, tokens: number): number {
  const count = to - from + 1;
  if (!Number.isFinite(tokens)) return count;
  for (let kept = count; kept >= 1; kept--) {
    const first = end === "start" ? from : to - kept + 1;
    if (stepTokens(read(meta, first, first + kept - 1), unknownReadTokens(limits), limits.room) <= tokens) return kept;
  }
  return 0;
}

/** The caller's lines of `meta` for `[from, to]`, from lines that hold all of them (see `RecipeLimits.lines`), or undefined. */
function knownLines(meta: DocumentMeta, [from, to]: [number, number], limits: RecipeLimits): readonly string[] | undefined {
  const known = limits.lines?.find((lines) => lines.documentId === meta.id && lines.from <= from && to < lines.from + lines.text.length);
  return known ? known.text.slice(from - known.from, to - known.from + 1) : undefined;
}

/** The last {@link TAIL_LINES} lines of `meta`, or null for an empty file. */
function tailRange(meta: DocumentMeta): [number, number] | null {
  return clampRange(meta, Math.trunc(meta.lines) - TAIL_LINES + 1, meta.lines);
}

/**
 * The end of a log: the most last lines one tool result holds (a longer read would be cut at its
 * end, the part "tail" is for), sized from the real lines when known, and to the room. Names the last
 * line itself, so the result shows that the read reaches the end of the file. None when the room
 * holds fewer than {@link MIN_READ_LINES} while a result would hold more (see {@link leastLines}).
 */
function tailCalls(meta: DocumentMeta, _pin: RecipePin, limits: RecipeLimits): ToolCall[] {
  const range = tailRange(meta);
  if (!range) return [];
  const known = knownLines(meta, range, limits);
  const held = tailLines(meta, limits.resultCharacters);
  // Without the lines, a read is priced as a whole result: it fits whole, or not at all.
  const count = known
    ? linesThatFit(meta, range[0], known, limits, "end")
    : Math.min(held, unknownLinesThatFit(meta, range, "end", limits, roomTokens(limits)));
  const results = known ? linesThatFit(meta, range[0], known, limits, "end", Number.POSITIVE_INFINITY) : held;
  if (count === 0 || count < leastLines(range[1] - range[0] + 1, results)) return [];
  const [, last] = range;
  return [read(meta, Math.max(1, last - count + 1), last)];
}

/** The pinned range of a "lines" pin, cut to the file and to {@link MAX_PINNED_LINES}; or null. */
function pinnedRange(meta: DocumentMeta, pin: RecipePin): [number, number] | null {
  const start = pin.startLine;
  if (start === undefined) return null;
  return clampRange(meta, start, Math.min(pin.endLine ?? start, start + MAX_PINNED_LINES - 1));
}

/**
 * The pinned lines. Not sized to a room: one read, which the tool cuts at its end if one result cannot
 * hold it (and says so in a note); with the real lines and room in the window for more reads
 * (`limits.lineReads`), a range one result cannot hold is split into reads that each fit, and the
 * last one is still cut by the tool. Sized to a room: reads that each fit their result and together
 * the room, cut at their end here (the tool then has nothing to cut). None when the room holds fewer
 * than {@link MIN_READ_LINES} (or the whole range, when shorter) while the reads' results would hold
 * more (see {@link leastLines}).
 */
function linesCalls(meta: DocumentMeta, pin: RecipePin, limits: RecipeLimits): ToolCall[] {
  const range = pinnedRange(meta, pin);
  if (!range) return [];
  const available = range[1] - range[0] + 1;
  let tokens = roomTokens(limits);
  const known = knownLines(meta, range, limits);
  if (!known) {
    // Priced as a whole result (see unknownReadTokens): the range fits whole, the tool cutting it,
    // or not at all.
    const count = unknownLinesThatFit(meta, range, "start", limits, tokens);
    return count > 0 ? [read(meta, range[0], range[0] + count - 1)] : [];
  }
  const given = limits.lineReads ?? 1;
  const most = Number.isFinite(given) ? Math.max(1, Math.min(MAX_LINE_READS, Math.trunc(given))) : 1;
  const least = leastLines(available, linesResultsHold(meta, range[0], known, limits, most));
  const calls: ToolCall[] = [];
  let from = range[0];
  while (from <= range[1] && calls.length < most) {
    const rest = known.slice(from - range[0]);
    const cutByTool = calls.length === most - 1 && !Number.isFinite(tokens);
    const first = calls.length === 0;
    const count = cutByTool ? rest.length : linesThatFit(meta, from, rest, limits, "start", tokens, first);
    if (count === 0) break;
    const call = read(meta, from, from + count - 1);
    calls.push(call);
    if (Number.isFinite(tokens)) tokens -= stepTokens(call, resultTokens(meta, from, rest.slice(0, count), limits), limits.room, first);
    from += count;
  }
  return from - range[0] >= least ? calls : [];
}

/** `range` as the one range a recipe reads, or none. */
function only(range: [number, number] | null): Array<[number, number]> {
  return range ? [range] : [];
}

/** The built-in recipes, in chip order. */
export const RECIPES: readonly Recipe[] = [
  {
    id: "errors",
    formats: ["log"],
    needs: "card",
    promptKey: "chat.recipe.errors",
    maxTurns: 3,
    calls: errorCalls,
    lineRanges: (meta) => mergeRanges(exampleRanges(meta)),
    probeCalls: (meta) => [errorSearch(meta, ERROR_GROUPS)],
  },
  {
    id: "tail",
    formats: ["log"],
    needs: "card",
    promptKey: "chat.recipe.tail",
    maxTurns: 2,
    calls: tailCalls,
    lineRanges: (meta) => only(tailRange(meta)),
  },
  // CSV only. `aggregate_table` reads a Markdown table too, but a Markdown file has no column
  // profile to choose the columns from, and need not hold a table at all (the call would fail):
  // Markdown gets the outline.
  {
    id: "totals",
    formats: ["csv"],
    needs: "table",
    promptKey: "chat.recipe.totals",
    maxTurns: 2,
    calls: totalsCalls,
    probeCalls: totalsProbe,
  },
  {
    id: "outline",
    formats: ["markdown", "text", "code"],
    needs: "card",
    promptKey: "chat.recipe.outline",
    maxTurns: 3,
    calls: outlineCalls,
    probeCalls: (meta) => [outlineCall(meta)],
  },
  {
    id: "lines",
    formats: ["log", "csv", "json", "jsonl", "markdown", "code", "text"],
    needs: "card",
    promptKey: null,
    maxTurns: 2,
    calls: linesCalls,
    lineRanges: (meta, pin) => only(pinnedRange(meta, pin)),
  },
];

const BY_ID: ReadonlyMap<string, Recipe> = new Map(RECIPES.map((recipe) => [recipe.id, recipe] as const));

/** The built-in recipe `id`, or undefined (an unknown id, maybe from a newer version). */
export function recipeById(id: string): Recipe | undefined {
  return BY_ID.get(id);
}

/** Most chips one file gets. */
export const MAX_RECIPE_CHIPS_PER_FILE = 2;

function fits(recipe: Recipe, format: DocumentFormat, placement: DocumentPlacement | undefined): boolean {
  if (placement === undefined || !recipe.formats.includes(format)) return false;
  return placement === "card" || recipe.needs === "table";
}

/**
 * The chip recipes for a file in this format and placement, in chip order (at most
 * {@link MAX_RECIPE_CHIPS_PER_FILE}). Empty for formats without a recipe and for small inline files
 * (they are whole in the request: nothing to fetch first), except tables for "totals".
 */
export function chipRecipesFor(format: DocumentFormat, placement: DocumentPlacement | undefined): Recipe[] {
  return RECIPES.filter((recipe) => recipe.promptKey !== null && fits(recipe, format, placement)).slice(
    0,
    MAX_RECIPE_CHIPS_PER_FILE,
  );
}

/** Where `plan` puts file `id`; undefined when the plan does not hold it. */
export function placementIn(plan: PlacementPlan | null | undefined, id: string): DocumentPlacement | undefined {
  if (!plan) return undefined;
  if (plan.searchable.some((meta) => meta.id === id)) return "card";
  if (plan.inline.some((meta) => meta.id === id)) return "inline";
  return undefined;
}

/**
 * The calls to make as turn 1 for `pin`: empty unless the recipe is known, the file is among
 * `documents` in a format of the recipe, and `plan` (the question's own plan) sends it as a card,
 * or the recipe works on tables and the file is one. Every call names the file's `document_id`.
 */
export function recipeFirstCalls(
  pin: RecipePin | undefined,
  documents: readonly DocumentMeta[],
  plan: PlacementPlan | null | undefined,
  limits: RecipeLimits = DEFAULT_LIMITS,
): ToolCall[] {
  if (!pin) return [];
  const recipe = recipeById(pin.recipeId);
  const meta = documents.find((doc) => doc.id === pin.documentId);
  if (!recipe || !meta) return [];
  if (!fits(recipe, meta.format, placementIn(plan, meta.id))) return [];
  return recipe.calls(meta, pin, limits);
}

/** `pin` cleaned, with its recipe and its file among `documents`; null when one of them is missing. */
function pinned(pin: RecipePin | undefined, documents: readonly DocumentMeta[]): { pin: RecipePin; recipe: Recipe; meta: DocumentMeta } | null {
  const clean = sanitizeRecipePin(pin);
  const recipe = clean ? recipeById(clean.recipeId) : undefined;
  const meta = clean ? documents.find((doc) => doc.id === clean.documentId) : undefined;
  return clean && recipe && meta ? { pin: clean, recipe, meta } : null;
}

/**
 * The lines of its file that `pin`'s recipe reads, for the caller to pass to {@link recipeRun} as
 * `lines` (each range read with `DocumentStore.readLines`), in line order: the lines around the top
 * error entries for "errors", the last lines for "tail", the pinned range for "lines". Empty for the
 * other recipes, an unknown pin or file, or an empty file.
 */
export function recipeLineRanges(
  pin: RecipePin | undefined,
  documents: readonly DocumentMeta[],
): Array<{ documentId: string; from: number; to: number }> {
  const found = pinned(pin, documents);
  if (!found?.recipe.lineRanges) return [];
  return found.recipe.lineRanges(found.meta, found.pin).map(([from, to]) => ({ documentId: found.meta.id, from, to }));
}

/**
 * The calls of `pin`'s recipe whose results the caller gets before the question, to pass to
 * {@link recipeRun} as `results` (run with `createDocumentTools` on the question's files and the budget
 * `askWithHarness` resolves, which gives the harness's own results): the errors search with the most
 * groups ("errors"; fewer groups are priced from its result), the overview ("outline"), and the totals
 * of a table no larger than {@link TOTALS_PROBE_CHARACTERS}, grouped when the table has a column to
 * group by, and also ungrouped for a small table ("totals", see {@link TOTALS_PROBE_BOTH_CHARACTERS}).
 * Their results cannot be told from the file's metadata; they are quick next to the model's answer
 * (the search took about 0.1 s on a 37 MB log), and the harness runs them again in turn 1. Empty for
 * "tail" and "lines" (their reads are sized from `lines`), an unknown pin or file, or a format the
 * recipe does not read.
 */
export function recipeProbeCalls(pin: RecipePin | undefined, documents: readonly DocumentMeta[]): ToolCall[] {
  const found = pinned(pin, documents);
  if (!found?.recipe.probeCalls || !found.recipe.formats.includes(found.meta.format)) return [];
  return found.recipe.probeCalls(found.meta, found.pin);
}

/** Turns of a recipe question: the recipe's own limit, lower if `configured` is, but at least 2. */
export function recipeMaxTurns(recipe: Pick<Recipe, "maxTurns">, configured: number): number {
  const limit = Number.isFinite(configured) ? Math.trunc(configured) : recipe.maxTurns;
  return Math.max(2, Math.min(limit, recipe.maxTurns));
}

/**
 * The per-question plugin that makes `calls` as turn 1 (each with a `pinned_<n>` id, so the
 * timeline and the event trace tell them apart). Only add it when `calls` is not empty: any extra
 * plugin switches the file tools' `sources` on (see the module comment).
 */
export function pinnedCallsPlugin(calls: readonly ToolCall[]): Plugin {
  const fixed = calls.map((call, index) => ({ ...call, id: `pinned_${index + 1}`, args: { ...call.args } }));
  return {
    name: "pinned",
    start: () => ({ firstCalls: () => fixed.map((call) => ({ ...call, args: { ...call.args } })) }),
  };
}

/** What a recipe question adds to `askWithHarness`. */
export type RecipeRun = {
  recipe: Recipe;
  calls: ToolCall[];
  /**
   * For `AskOptions.maxTurns` (see {@link recipeMaxTurns}); 2 when the first step fits only the answer
   * request, whose tool list is shorter (see {@link recipeRun}).
   */
  maxTurns: number;
  /** Goes into `AskOptions.plugins`, after the other plugins. */
  plugin: Plugin;
};

/**
 * Tokens a pinned question keeps free for its answer: the configured reserve
 * (`Budget.reservedTokens`), but no more than {@link ANSWER_TOKENS} or an eighth of the window,
 * whichever is more. The reserve fitted to a 4K window is half of it, and the cards of a few files
 * already reach into that half (the harness plans only inline text against it). A reserve set lower
 * than the room the harness keeps for the answer ({@link harnessAnswerRoom}) cannot let the first step
 * into that room: the request is held to the harness's own limit too ({@link harnessRequestTokens}),
 * which is under it.
 */
function answerTokens(budget: Pick<Budget, "contextTokens" | "reservedTokens">): number {
  return Math.min(budget.reservedTokens, Math.max(ANSWER_TOKENS, Math.floor(budget.contextTokens / 8)));
}

/**
 * The room the harness keeps free for the answer before every request (keyhole-harness
 * `createHarness`, not exported): an eighth of the window, at least 512 tokens and at most 2,048, and
 * never more than a quarter of it. A request that leaves it less has its tool rounds cut or masked.
 */
function harnessAnswerRoom(contextTokens: number): number {
  return Math.min(Math.floor(contextTokens / 4), 2_048, Math.max(512, Math.floor(contextTokens / 8)));
}

/**
 * The largest request the harness sends as it is (keyhole-harness `createHarness`, not exported): the
 * window less the answer's room ({@link harnessAnswerRoom}), less room for its estimate being under the
 * request's count ({@link HARNESS_ESTIMATE_ERROR_SHARE} of it). In 4,096 tokens, 3,318. A larger request
 * has its tool rounds cut or masked.
 */
function harnessRequestTokens(contextTokens: number): number {
  return Math.floor((contextTokens - harnessAnswerRoom(contextTokens)) / (1 + HARNESS_ESTIMATE_ERROR_SHARE));
}

/** The text of the last user message of `messages`, as the harness reads it; "" when there is none. */
function latestUserText(messages: readonly ChatMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (!message || message.role !== "user") continue;
    return "parts" in message ? message.parts.map((part) => part.text).join("\n") : message.text;
  }
  return "";
}

/**
 * Tokens of `messages` as the harness counts them: a text message with its markers (5) and a token for
 * each blank line between its parts, a tool round call by call (see {@link stepTokens}). `more`: what
 * the harness counts as history with the text, before the token scale (the reply's opening, its note
 * before the answer, the part the plugins' blocks go in): the text is scaled and rounded up as one, as
 * it does.
 */
function conversationTokens(messages: readonly ChatMessage[], room: RecipeRoom, more = 0): number {
  let text = more;
  let rounds = 0;
  for (const message of messages) {
    if (message.role === "tools") {
      message.calls.forEach(({ result, ...call }, index) => {
        rounds += stepTokens(call, estimateTokens(JSON.stringify(result)), room, index === 0);
      });
    } else if ("parts" in message) {
      text += MESSAGE_TOKENS + Math.max(0, message.parts.length - 1);
      for (const part of message.parts) text += estimateTokens(part.text);
    } else {
      text += MESSAGE_TOKENS + estimateTokens(message.text);
    }
  }
  return Math.ceil(text * room.scale) + rounds;
}

/** A file's details, whether it is given with its text or without. */
function metaOf(document: StoredDocument | DocumentMeta): DocumentMeta {
  return "meta" in document ? document.meta : document;
}

/**
 * A high estimate of an inline file's numbered text, for a file given without its text: `numberedSize`,
 * half a token more a line, and 4 to spare. `numberedSize` allows 1.1 tokens a digit and 1.5 a line for
 * the line numbers, where the estimate adds up to 1.05 a digit and 1.85 a line: the "N| " in front of a
 * line indented by 16, 32, ... spaces adds a token to its run of spaces.
 */
function inlineTextTokens(meta: DocumentMeta): number {
  return numberedSize(meta).tokens + Math.ceil(Math.max(0, meta.lines) / 2) + 4;
}

/**
 * The room a pin's first step has in the model's first request, in the harness's count (see
 * {@link RecipeRoom}): the window (`budget.contextTokens`, the model's limit included) less
 * - the answer's share ({@link answerTokens}), or what the harness keeps free before it sends a request
 *   as it is ({@link harnessRequestTokens}) when that is more, and a margin,
 * - the system prompt (the given one or the harness's default), the language rule for the question
 *   and the tool guide, as `renderToolGuide` writes it for the plan,
 * - the cards as the plan renders them, and the inline files as the harness sends them (a file given
 *   without its text: its frame, and its numbered text by {@link inlineTextTokens}, a high estimate),
 * - what the other plugins add (`request.plugins`): their rules, and their text before the first
 *   user message,
 * - the history, as the harness counts it: the conversation and the question (`request.messages`),
 *   the opening of the reply, the note the harness adds before the answer when `answer`, and the part
 *   in front of the first user message that the files' and the plugins' text goes in (a token for the
 *   blank line after it, and 3 for each blank line between them),
 * - the tool list: every tool the request declares, in the harness's order (the file tools, the extra
 *   tools, the other plugins' tools), as the adapter writes it for the request (`request.toolListText`,
 *   with the answer turn's tool choice when `answer`; any line of the adapter's own about tools is in
 *   it), else as JSON.
 * The parts the harness counts itself are counted as it does (`estimateTokens`, the chat format's
 * markers, times the token scale, rounded up part by part), so a first step within the room is not
 * masked before the model reads it; the rest are high estimates: the default system prompt
 * ({@link DEFAULT_SYSTEM_TOKENS}), the note before the answer ({@link ANSWER_NOTE_TOKENS}), an inline
 * file given without its text, a tool result's tags ({@link resultTagTokens}), and a margin
 * ({@link SAFETY_TOKENS}). Never
 * below 0. The room carries the scale and the adapter's text for a tool round, for the calls.
 */
export function recipeRoom(input: {
  /** The question's files: the inline ones with their text (as the store holds them), to count them as
   *  sent; any other without (a card needs only the file's details). */
  documents: readonly (StoredDocument | DocumentMeta)[];
  /** The budget `askWithHarness` resolves (model limits included). */
  budget: Budget;
  /** `planDocuments(documents, budget)`, when already made (with the same files). */
  plan?: DocumentPlan;
  /** Not given: no conversation, the default system prompt, no extra tools, a token scale of 1. */
  request?: RecipeRequest;
  /** true: the model's first request is the answer turn's (the recipe question has two turns). */
  answer: boolean;
}): RecipeRoom {
  const { budget, request } = input;
  const documents = input.documents.map(metaOf);
  const given = request?.tokenScale;
  const scale = typeof given === "number" && Number.isFinite(given) && given > 0 ? given : 1;
  const scaled = (tokens: number): number => Math.ceil(tokens * scale);
  // How the harness counts a tool round for this model: the scale, and the adapter's text for it.
  const counting: RecipeRoom = {
    tokens: 0,
    scale,
    ...(request?.toolCallText ? { toolCallText: request.toolCallText } : {}),
    ...(request?.toolResultText ? { toolResultText: request.toolResultText } : {}),
  };
  const plan = input.plan ?? planDocuments(input.documents, budget);
  const messages = request?.messages ?? [];
  const extraTools = request?.extraTools ?? [];
  // As the harness decides it: a CSV profile, or a pipe table with rows.
  const hasTables = documents.some(hasTable);
  const wholeReads = request?.wholeReads !== false && plan.searchable.some((meta) => canBeReadWhole(meta, budget));

  const custom = request?.system?.trim() ?? "";
  const guide = renderToolGuide(plan.searchable, { hasTables, hasWholeRead: wholeReads, extraTools });
  const plugins = request?.plugins;
  // The harness joins the system prompt, the language rule and the plugins' system text (the files'
  // tool guide first) with blank lines.
  const systemText = [custom, detectLanguageDirective(latestUserText(messages)), guide, ...(plugins?.system ?? [])]
    .filter(Boolean)
    .join("\n\n");
  const system = scaled(estimateTokens(systemText) + MESSAGE_TOKENS + (custom ? 0 : DEFAULT_SYSTEM_TOKENS));

  // The harness counts the inline files and the cards as two blocks, each joined with blank lines,
  // and every other plugin's block on its own. An inline file given with its text is in the plan as
  // the harness sends it; one given without is only its frame there, and its numbered text is counted
  // by a high estimate.
  const cards = plan.searchable.map((meta) => plan.cards[meta.id] ?? "").filter(Boolean).join("\n\n");
  const withText = new Set(input.documents.flatMap((doc) => ("meta" in doc ? [doc.meta.id] : [])));
  const inlineCards = plan.inline.map((meta) => plan.cards[meta.id] ?? "").filter(Boolean).join("\n\n");
  const inline =
    (inlineCards ? estimateTokens(inlineCards) : 0) +
    plan.inline.reduce((sum, meta) => (withText.has(meta.id) ? sum : sum + inlineTextTokens(meta)), 0);
  const files = (cards ? scaled(estimateTokens(cards)) : 0) + (inline > 0 ? scaled(inline) : 0);
  const pluginBlocks = (plugins?.blocks ?? []).filter(Boolean);
  const blocks = pluginBlocks.reduce((sum, text) => sum + scaled(estimateTokens(text)), 0);
  // All these blocks go in one part in front of the first user message, joined with blank lines. The
  // harness counts as history the token of the blank line after that part, and what each blank line
  // between the blocks adds to the part's text: 2.4 tokens, 3 rounded up (a high estimate).
  const blockCount = (inline > 0 ? 1 : 0) + (cards ? 1 : 0) + pluginBlocks.length;
  const blocksPart = blockCount > 0 ? 1 + 3 * (blockCount - 1) : 0;

  // The file tools are declared for any question with a pinned step (see the module comment). The
  // tool list goes with every request, as the adapter writes it for the request's tool choice (the
  // answer's is "none"), else as JSON: as the harness counts it (`ModelCapabilities.toolListText`).
  // The adapter's own lines about tools are part of that text (the WebLLM adapter's blank line before
  // its list, its note against tool calls in an answer request): not counted again.
  const declarations = [
    BUILTIN_DECLARATIONS.search,
    BUILTIN_DECLARATIONS.read,
    BUILTIN_DECLARATIONS.overview,
    ...(hasTables ? [BUILTIN_DECLARATIONS.aggregate] : []),
    ...(wholeReads ? [BUILTIN_DECLARATIONS.analyze] : []),
    ...extraTools.map((tool) => tool.declaration),
    ...(plugins?.declarations ?? []),
  ];
  const write = request?.toolListText;
  const tools = scaled(estimateTokens(write ? write(declarations, input.answer ? "none" : "auto") : JSON.stringify(declarations)));
  // The conversation, with the reply's opening, the note before the answer and the blocks' part:
  // history, rounded as one.
  const history = conversationTokens(messages, counting, blocksPart + REPLY_TOKENS + (input.answer ? ANSWER_NOTE_TOKENS : 0));

  const largest = Math.min(budget.contextTokens - answerTokens(budget), harnessRequestTokens(budget.contextTokens));
  const left = largest - SAFETY_TOKENS - system - files - blocks - history - tools;
  return { ...counting, tokens: Math.max(0, Math.floor(left)) };
}

/**
 * Web access's `plugin` (src/lib/webAccess.ts) for a pinned question: without the search it would make
 * as turn 1, which is the recipe's. Its rules and its tools stay, for a tool turn of the model's own.
 * The window could not hold both first steps: a result of the search would make the harness mask the
 * pinned round, which shares turn 1 with it (see `RecipeRequest.plugins`). The plugin sees a model
 * without `generateText`, which is how it decides on that search (it asks the model whether the message
 * needs one), so no model call is spent on a search that is not made; it calls the model for nothing else.
 * The model it sees has the adapter's capabilities, the same object: its tool list, token scale and
 * window are the adapter's.
 */
export function withoutFirstSearch(plugin: Plugin): Plugin {
  return {
    name: plugin.name,
    async start(question) {
      const given = question.model;
      // Not a copy of the adapter: its methods may need the adapter itself as `this`.
      const model: ModelAdapter = {
        id: given.id,
        ...(given.name !== undefined ? { name: given.name } : {}),
        capabilities: given.capabilities,
        send: (request, hooks) => given.send(request, hooks),
      };
      const { firstCalls: _search, ...hooks } = await plugin.start({ ...question, model });
      return hooks;
    },
  };
}

/**
 * What `plugins` add to a question's request besides the files (see `RecipeRequest.plugins`): their
 * tool declarations (not the hidden tools), their system text and their text before the first user
 * message, as they give them when the question starts. Each is started here as
 * {@link withoutFirstSearch} runs it: no model call of its own, no first calls. So only for plugins
 * that do nothing else when they start, as web access: the question starts them again. `question`:
 * the question's model, window (the budget's `contextTokens`) and latest user text, as the harness
 * gives them to its plugins.
 */
export async function pluginParts(
  plugins: readonly Plugin[],
  question: Pick<QuestionContext, "model" | "contextTokens" | "userText" | "signal">,
): Promise<RecipePluginParts> {
  const declarations: ToolDeclaration[] = [];
  const system: string[] = [];
  const blocks: string[] = [];
  for (const plugin of plugins) {
    const hooks = await withoutFirstSearch(plugin).start({ ...question, emit: () => undefined, addUsage: () => undefined });
    for (const tool of hooks.tools ?? []) if (!tool.hidden) declarations.push(tool.declaration);
    for (const block of hooks.context?.() ?? []) {
      if (block.text) (block.placement === "system" ? system : blocks).push(block.text);
    }
  }
  return { declarations, system, blocks };
}

/**
 * The recipe part of a question: null (a plain question, no extra plugin) unless `pin` is a pin
 * whose calls apply to the question's files as `budget` places them (see {@link recipeFirstCalls})
 * and fit the room the model's first request has left (see {@link recipeRoom}). Pass the budget
 * `askWithHarness` resolves (model limits included), so the plan here is the question's own; the
 * lines {@link recipeLineRanges} names and the results of the calls {@link recipeProbeCalls} names,
 * so each call is priced at what it will take; and what else the request holds (`request`). The calls
 * are cut to `callsPerTurn`.
 *
 * A recipe that leaves the model a tool turn of its own (3 turns) declares the tools in its first
 * request. When its first step does not fit whole next to them, and the answer request has more
 * room, as when the adapter lists no tools in it (`request.toolListText`: the WebLLM adapter's answer
 * request has only its note against tool calls), the answer comes on turn 2 instead (`maxTurns` 2),
 * and the first step gets the room the tool list took. A tool turn of the model's own would not have
 * helped there: the harness would mask the first step to make room for the model's round.
 */
export function recipeRun(input: {
  pin: RecipePin | undefined;
  /** The question's files (the chat's attached files): the inline ones with their text, as the store
   *  holds them, to count them as sent (see {@link recipeRoom}); without it, by a high estimate. */
  documents: readonly (StoredDocument | DocumentMeta)[];
  budget: Budget;
  /** The configured limits. */
  maxTurns: number;
  callsPerTurn: number;
  /** The lines that {@link recipeLineRanges} names, as read (see `RecipeLimits.lines`). */
  lines?: readonly RecipeLines[];
  /** The results of the calls that {@link recipeProbeCalls} names, as run (see `RecipeLimits.results`). */
  results?: readonly RecipeResult[];
  /** What else the question's request holds; not given: see {@link recipeRoom}. */
  request?: RecipeRequest;
}): RecipeRun | null {
  const pin = sanitizeRecipePin(input.pin);
  const recipe = pin ? recipeById(pin.recipeId) : undefined;
  const documents = input.documents.map(metaOf);
  if (!pin || !recipe || documents.length === 0) return null;
  const plan = planDocuments(input.documents, input.budget);
  const perTurn = Number.isFinite(input.callsPerTurn) ? Math.max(1, Math.trunc(input.callsPerTurn)) : Infinity;
  const limits: RecipeLimits = {
    resultCharacters: input.budget.toolResultCharacters,
    lineReads: lineReadsFor(input.budget),
    ...(input.lines ? { lines: input.lines } : {}),
    ...(input.results ? { results: input.results } : {}),
  };
  const callsFor = (room: RecipeRoom | undefined): ToolCall[] =>
    recipeFirstCalls(pin, documents, plan, room ? { ...limits, room } : limits).slice(0, perTurn);
  const roomFor = (answer: boolean): RecipeRoom =>
    recipeRoom({ documents: input.documents, budget: input.budget, plan, ...(input.request ? { request: input.request } : {}), answer });
  const turns = recipeMaxTurns(recipe, input.maxTurns);
  let maxTurns = turns;
  const room = roomFor(turns <= 2);
  let calls = callsFor(room);
  // Only when the whole first step does not fit the request with the tool list, by its cost as priced
  // above, and more of it fits the answer request, which has more room.
  if (turns > 2 && JSON.stringify(calls) !== JSON.stringify(callsFor(undefined))) {
    const answerRoom = roomFor(true);
    const answered = answerRoom.tokens > room.tokens ? callsFor(answerRoom) : [];
    if (answered.length > 0 && JSON.stringify(answered) !== JSON.stringify(calls)) {
      calls = answered;
      maxTurns = 2;
    }
  }
  if (calls.length === 0) return null;
  return { recipe, calls, maxTurns, plugin: pinnedCallsPlugin(calls) };
}

/**
 * A pin that reads lines `startLine`–`endLine` of file `documentId` (1-based, inclusive; one line
 * without `endLine`) before the model answers. Pass it to `handleSend(text, pin)`, or, inside the
 * chat screen, to `useAskQuestion()` (src/views/askQuestion.ts). Undefined for a blank id or a range
 * that is not positive whole numbers in order.
 *
 * Limits for callers: at most {@link MAX_PINNED_LINES} lines, what one tool result holds (two in a
 * window of 8K or more, see {@link lineReadsFor}), and what the request has room for next to the
 * files and the conversation (see {@link recipeRoom}): with long lines the end of the range is cut,
 * and the result names the lines it holds. A room that holds fewer than {@link MIN_READ_LINES} while
 * the reads' results would hold more makes no read: the question then runs without the pin. Like any
 * recipe it only runs while the file is sent as a card: a small file sent inline is whole in the
 * request, and the pin does nothing. So the question's text should name the lines as well ("lines
 * 140–159 of app.log"), which also tells the model which part of a cut range was asked about.
 */
export function linesPin(documentId: string, startLine: number, endLine?: number): RecipePin | undefined {
  const pin = sanitizeRecipePin({
    recipeId: "lines",
    documentId,
    startLine,
    ...(endLine !== undefined ? { endLine } : {}),
  });
  if (pin?.startLine === undefined || (endLine !== undefined && pin.endLine === undefined)) return undefined;
  return pin;
}
