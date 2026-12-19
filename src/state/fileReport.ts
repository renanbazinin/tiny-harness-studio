/**
 * Instant file report (model-free): what an attached log or CSV holds, computed in code from its
 * text and from the profiles ingest already built (`meta.logProfile`, `meta.csvProfile`). The empty
 * chat shows it as a card as soon as the file is attached (src/components/shell/FileReportCard.tsx),
 * before any model exists.
 *
 * Findings are codes with parameters, not sentences: the card words them in the UI language
 * (`report.finding.<code>`, src/i18n/messages/report.ts). Each one that points at lines carries
 * `line` (and `endLine`), which opens the line preview; a later "Ask about this" can map a finding to
 * the tool calls that show the same evidence to a model.
 *
 * - Logs ({@link buildLogReport}): one pass over the lines with each line's timestamp
 *   ({@link lineStamp}: its first stamp, the minute by the library's `timeKey`) and `levelOf(line)`:
 *   ERROR / FATAL lines per minute (a sparkline), unusual minutes by a robust z-score
 *   ({@link robustSpikes}: median and MAD, never "incident"), the longest silence (from the latest
 *   time seen so far to the next stamped line, so that a line written out of order makes none), and
 *   the top problem templates of `logProfile.topIssues`, each with the real text of its first line
 *   (a template alone shows `<n>`, `<s>` where the message was). A log without a recognised
 *   timestamp gets a `no-timeline` finding instead of a blank card. Slashed dates are read in one
 *   order for the whole file ({@link slashedDateOrder}); stamps without a year count on into the
 *   next one when the log runs past New Year.
 * - CSVs ({@link buildCsvReport}): column names and types from `csvProfile` (which reads every row);
 *   rows, irregular rows, repeated header rows and cells that are not numbers from one exact
 *   `aggregateTable` pass over every row; duplicate rows (a capped set of record texts), empty cells
 *   and numbers written another way than most of their column ("1 234" next to "1234", "12.50" next
 *   to "12,50"; see {@link numberForm}) from a pass that mirrors `aggregateTable`'s record reading
 *   and gives each the line it is first seen on. Row counts come from `aggregateTable`, never from a
 *   description of the file.
 *
 * Pure: no React, no DOM, no clock. Times are the file's own clock as written (never converted to the
 * reader's time zone).
 */
import {
  aggregateTable,
  buildCsvProfile,
  buildLogProfile,
  composed,
  csvSeparator,
  extractTimestamp,
  foldCase,
  levelOf,
  parseNumber,
  sliceWhole,
  splitLines,
  timeKey,
  type AggregateResult,
  type CsvColumnProfile,
  type CsvProfile,
  type DocumentMeta,
  type LogProfile,
  type StoredDocument,
} from "keyhole-harness";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** At most this many findings per report (the card stays compact). */
export const MAX_FINDINGS = 6;

/**
 * Files with more text than this (bytes) wait for "Analyze file" instead of running at once, on the
 * main thread. A log costs about 15 ms per MB; a CSV about 80 ms per MB for the scan (up to about
 * 120 when every number has group marks) plus 170 to 330 ms per MB for `aggregateTable`, hence its
 * lower limit.
 */
export const REPORT_AUTO_BYTES: Readonly<Record<"log" | "csv", number>> = {
  log: 10 * 1024 * 1024,
  csv: 2 * 1024 * 1024,
};

export type FindingSeverity = "info" | "warn";

/** A column type, as `csvProfile` gives it. */
export type CsvColumnType = CsvColumnProfile["type"];

/**
 * The parameters of each finding code. Times (`time`, `from`, `to`) are clock labels as written in
 * the file ("02:16", or "2026-11-18 02:16" when the log spans several days); `minute` is the full
 * minute key; `durationMs` a duration; `column` a column name as written in the header ("" for a
 * column without a name: the card then names it by `position`, its number counted from 1);
 * `example` a cell or line as written (clipped); every other number is a count, a line number or a
 * cell count.
 */
export type FindingParamsByCode = {
  /** No line of the log has a recognised timestamp: no timeline, no spikes, no silences. */
  "no-timeline": Record<string, never>;
  /** One minute with unusually many ERROR / FATAL lines (`median`: a typical minute's count). */
  spike: { time: string; minute: string; count: number; median: number };
  /** A problem line seen `count` times (variable parts as placeholders); `example` is its first line. */
  template: { level: string; count: number; template: string; example: string; lastLine: number };
  /**
   * The longest stretch without a stamped line, from the line `line` (the latest time so far) to
   * the line `endLine`. A line stamped earlier than one before it neither ends nor starts one.
   */
  gap: { durationMs: number; from: string; to: string };
  /** Log levels were found, but no ERROR or FATAL line. */
  "no-errors": Record<string, never>;
  /** No line has a log level. */
  "no-levels": Record<string, never>;
  /** The header row comes back `count` times inside the data. */
  "repeated-headers": { count: number };
  /** `count` rows do not have the header's `expected` number of cells (the first one has `found`). */
  "irregular-rows": { count: number; expected: number; found: number };
  /** `count` non-empty cells of a number column that are not numbers (sums and averages skip them). */
  "not-numbers": { column: string; position: number; count: number; example: string };
  /** `count` cells of a number column read as numbers but written another way ("1 234", "1,5"). */
  "mixed-format": { column: string; position: number; count: number; example: string };
  /** `count` rows that repeat an earlier row exactly; the first one repeats the line `of`. */
  duplicates: { count: number; of: number };
  /** `count` empty cells in a column. */
  "empty-cells": { column: string; position: number; count: number };
  /** None of the CSV checks found anything. */
  clean: Record<string, never>;
};

export type FindingCode = keyof FindingParamsByCode;

/** Every finding code (for exhaustive checks: message catalogs, tests). */
export const FINDING_CODES = Object.keys({
  "no-timeline": true,
  spike: true,
  template: true,
  gap: true,
  "no-errors": true,
  "no-levels": true,
  "repeated-headers": true,
  "irregular-rows": true,
  "not-numbers": true,
  "mixed-format": true,
  duplicates: true,
  "empty-cells": true,
  clean: true,
} satisfies Record<FindingCode, true>) as FindingCode[];

/**
 * One finding of a report: a code and its parameters (never a sentence). `line` / `endLine` are the
 * 1-based lines it points at, as the line preview and the file tools number them.
 */
export type Finding = {
  [C in FindingCode]: {
    readonly code: C;
    readonly severity: FindingSeverity;
    readonly params: Readonly<FindingParamsByCode[C]>;
    readonly line?: number;
    readonly endLine?: number;
  };
}[FindingCode];

export type LevelCount = { readonly level: string; readonly count: number };

/** ERROR / FATAL lines per minute, ready for a sparkline. */
export type ErrorTimeline = {
  /**
   * The busiest minute of each bar, oldest first: one bar per `bucketMinutes` minutes (at most
   * {@link MAX_BARS} bars).
   */
  readonly bars: readonly number[];
  readonly bucketMinutes: number;
  /** Indexes in `bars` that hold an unusual minute. */
  readonly spikeBars: readonly number[];
  /** The first and last stamped minute, as clock labels. */
  readonly start: string;
  readonly end: string;
  /** The minute with the most ERROR / FATAL lines. */
  readonly peak: { readonly count: number; readonly time: string };
  /**
   * True when the bars cover every minute from `start` to `end`. False for a log that spans too long:
   * the bars then follow only the minutes that have lines.
   */
  readonly continuous: boolean;
};

export type LogFacts = {
  readonly lines: number;
  /** Lines per level, most severe first. */
  readonly levels: readonly LevelCount[];
  /** First and last timestamp of the log, as written (the profile's: of its first and last stamped line). */
  readonly firstTimestamp?: string;
  readonly lastTimestamp?: string;
  /**
   * Time from the earliest timestamp to the latest one, in whatever order the lines are written (a
   * log written newest first spans as long as the same log written in order), so no silence is
   * longer. In a log written in order, first to last.
   */
  readonly spanMs?: number;
  /** ERROR and FATAL lines. */
  readonly errorLines: number;
  /** Absent when no ERROR / FATAL line has a timestamp. */
  readonly timeline?: ErrorTimeline;
};

export type CsvColumnFacts = {
  /** As written in the header: "" for a column without a name (named by `position` on the card). */
  readonly name: string;
  /** The column's number, counted from 1. */
  readonly position: number;
  readonly type: CsvColumnType;
  /** Empty cells over every row. */
  readonly empty: number;
  /** Exact smallest and largest value over every row (number and date columns). */
  readonly min?: number | string;
  readonly max?: number | string;
};

export type CsvFacts = {
  /** Data rows, as `aggregateTable` counts them (repeated header rows left out). */
  readonly rows: number;
  readonly columns: readonly CsvColumnFacts[];
};

type ReportBase = { readonly documentId: string; readonly documentName: string; readonly findings: readonly Finding[] };

export type LogReport = ReportBase & { readonly kind: "log"; readonly facts: LogFacts };
export type CsvReport = ReportBase & { readonly kind: "csv"; readonly facts: CsvFacts };
export type NoReport = ReportBase & { readonly kind: "none"; readonly facts: Readonly<Record<string, never>> };

/** The report of one file: a log, a CSV, or nothing to report (other formats). */
export type FileReport = LogReport | CsvReport | NoReport;

export type FileReportKind = FileReport["kind"];

// ---------------------------------------------------------------------------
// Which files get a report
// ---------------------------------------------------------------------------

/** "log" for a log (also a JSON-lines log: it has a log profile), "csv" for a CSV / TSV, else "none". */
export function reportKindOf(meta: Pick<DocumentMeta, "format" | "logProfile">): FileReportKind {
  if (meta.format === "csv") return "csv";
  if (meta.format === "log" || meta.logProfile !== undefined) return "log";
  return "none";
}

/** Whether the file is large enough to wait for "Analyze file" ({@link REPORT_AUTO_BYTES}). */
export function needsAnalyzeButton(meta: Pick<DocumentMeta, "format" | "logProfile" | "textBytes">): boolean {
  const kind = reportKindOf(meta);
  return kind !== "none" && meta.textBytes > REPORT_AUTO_BYTES[kind];
}

export type ReportOptions = {
  /**
   * Awaited between the long steps of a report (a CSV's scan and its `aggregateTable` pass), so the
   * page can paint and respond in between.
   */
  readonly pause?: () => Promise<void>;
};

/** The report of `doc`: a log report, a CSV report, or `kind: "none"`. Rejects only on a library error. */
export async function buildFileReport(doc: StoredDocument, options: ReportOptions = {}): Promise<FileReport> {
  const kind = reportKindOf(doc.meta);
  if (kind === "log") return buildLogReport(doc);
  if (kind === "csv") return buildCsvReport(doc, options);
  return { kind: "none", documentId: doc.meta.id, documentName: doc.meta.name, facts: {}, findings: [] };
}

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------

const MINUTE_MS = 60_000;

/** Calendar parts → epoch milliseconds (UTC), or undefined when a part is out of range. */
function utcMs(year: number, month: number, day: number, hour: number, minute: number, second = 0, ms = 0): number | undefined {
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 60) return undefined;
  const value = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  return Number.isFinite(value) ? value : undefined;
}

/** Year assumed for a stamp without one (syslog, glog): a leap year, so "Feb 29" stays valid. */
const NO_YEAR = 2000;

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

const KEY_YMD = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/;
const KEY_MD = /^(\d{2})-(\d{2}) (\d{2}):(\d{2})$/;
const KEY_SLASHED = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/;

/** How a file writes its slashed dates: "05/11/2026" day first ("dmy") or month first ("mdy"). */
export type SlashedOrder = "dmy" | "mdy";

export type MinuteKeyOptions = {
  /**
   * The order of the file's slashed dates ({@link slashedDateOrder}). Without it a key is read on
   * its own: day first, month first when that is the only valid reading.
   */
  readonly order?: SlashedOrder;
  /** The year of a key without one (default {@link NO_YEAR}). */
  readonly year?: number;
};

/**
 * A minute key of `timeKey(…, "minute")` ("2026-11-18 02:16", "11-18 02:16" without a year,
 * "18/11/2026 02:16" as written) → minutes since the epoch, on the file's own clock. A slashed date
 * is read in `options.order` (undefined when it is not a date in that order).
 */
export function parseMinuteKey(key: string, options: MinuteKeyOptions = {}): number | undefined {
  let ms: number | undefined;
  let match = KEY_YMD.exec(key);
  if (match) {
    ms = utcMs(Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4]), Number(match[5]));
  } else if ((match = KEY_MD.exec(key))) {
    ms = utcMs(options.year ?? NO_YEAR, Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4]));
  } else if ((match = KEY_SLASHED.exec(key))) {
    const [first, second, year, hour, minute] = [1, 2, 3, 4, 5].map((at) => Number(match![at])) as [number, number, number, number, number];
    const dayFirst = (): number | undefined => utcMs(year, second, first, hour, minute);
    const monthFirst = (): number | undefined => utcMs(year, first, second, hour, minute);
    ms = options.order === "dmy" ? dayFirst() : options.order === "mdy" ? monthFirst() : (dayFirst() ?? monthFirst());
  }
  return ms === undefined ? undefined : Math.floor(ms / MINUTE_MS);
}

/**
 * The order of a file's slashed dates, from all its minute keys, so that every line is read the same
 * way (key by key, a two-hour US log from "11/05/2026 23:00" to "11/06/2026 00:59" would run from
 * 11 May to 11 June). Day first when a first part is over 12; else month first when a second part is;
 * else the part that changes more often from one date to the next is the day; day first on a tie.
 */
export function slashedDateOrder(keys: Iterable<string | undefined>): SlashedOrder {
  let monthFirst = false;
  let firstChanges = 0;
  let secondChanges = 0;
  let previous: readonly [number, number] | undefined;
  for (const key of keys) {
    const match = key === undefined ? null : KEY_SLASHED.exec(key);
    if (!match) continue;
    const first = Number(match[1]);
    const second = Number(match[2]);
    if (first > 12) return "dmy";
    if (second > 12) monthFirst = true;
    if (previous) {
      if (first !== previous[0]) firstChanges++;
      if (second !== previous[1]) secondChanges++;
    }
    previous = [first, second];
  }
  if (monthFirst) return "mdy";
  return secondChanges > firstChanges ? "mdy" : "dmy";
}

const ISO_STAMP = /^(\d{4})[-/](\d{2})[-/](\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:[.,](\d+))?(Z|[+-]\d{2}:?\d{2})?$/;
const CLF_STAMP = /^(\d{2})\/([A-Z][a-z]{2})\/(\d{4}):(\d{2}):(\d{2}):(\d{2})(?: ([+-]\d{4}))?$/;
const SYSLOG_STAMP = /^([A-Z][a-z]{2}) {1,2}(\d{1,2}) (\d{2}):(\d{2}):(\d{2})$/;

/** "Z", "+02:00", "-0530" → minutes east of UTC. */
function zoneMinutes(zone: string | undefined): number {
  if (!zone || zone === "Z") return 0;
  const digits = zone.replace(":", "");
  const sign = digits.startsWith("-") ? -1 : 1;
  return sign * (Number(digits.slice(1, 3)) * 60 + Number(digits.slice(3, 5)));
}

/**
 * A timestamp as `extractTimestamp` finds it (ISO 8601 with or without a zone, "2026/11/18
 * 02:00:01", the access-log "18/Nov/2026:02:00:01 +0000", syslog "Nov 18 02:00:01") → epoch
 * milliseconds. A stamp without a zone is read as UTC: only differences within one file matter. A
 * syslog stamp has no year: it is read in `year` (default {@link NO_YEAR}).
 */
export function stampMs(raw: string, year = NO_YEAR): number | undefined {
  let match = ISO_STAMP.exec(raw);
  if (match) {
    const ms = match[7] ? Number(match[7].slice(0, 3).padEnd(3, "0")) : 0;
    const base = utcMs(Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6]), ms);
    return base === undefined ? undefined : base - zoneMinutes(match[8]) * MINUTE_MS;
  }
  if ((match = CLF_STAMP.exec(raw))) {
    const month = MONTHS[match[2]!.toLowerCase()];
    if (month === undefined) return undefined;
    const base = utcMs(Number(match[3]), month, Number(match[1]), Number(match[4]), Number(match[5]), Number(match[6]));
    return base === undefined ? undefined : base - zoneMinutes(match[7]) * MINUTE_MS;
  }
  if ((match = SYSLOG_STAMP.exec(raw))) {
    const month = MONTHS[match[1]!.toLowerCase()];
    if (month === undefined) return undefined;
    return utcMs(year, month, Number(match[2]), Number(match[3]), Number(match[4]), Number(match[5]));
  }
  return undefined;
}

/**
 * Every stamp `timeKey` reads and `extractTimestamp` does not has four digits in a row (a year,
 * glog's month and day, epoch seconds): the text before a line's stamp is read only when it has them.
 */
const FOUR_DIGITS = /\d{4}/;

/** The timestamp of one log line: its minute key, and the stamp as written when it has seconds. */
export type LineStamp = { readonly key: string; readonly raw?: string };

/**
 * The timestamp of a log line, from its first stamp only, so that the minute a line counts in and
 * the seconds it is measured by never come from two different stamps. `raw` is that stamp as
 * `extractTimestamp` finds it (the leftmost one, as in the profile's first and last timestamps)
 * and `key` its minute (`timeKey(raw, "minute")`): a syslog line that carries the app's own ISO
 * stamp ("Nov 18 02:20:10 host app: 2026-11-18T02:20:10Z ...") counts by the syslog stamp, as the
 * daemons' lines around it do, not by `timeKey(line, "minute")`, which takes an ISO date anywhere in
 * the line first. A stamp left of that one that only `timeKey` reads (glog, a slashed date, epoch
 * seconds) is the line's own: `key` alone, without seconds. Undefined for a line without a stamp.
 */
export function lineStamp(line: string): LineStamp | undefined {
  const raw = extractTimestamp(line);
  if (raw !== undefined) {
    const at = line.indexOf(raw);
    const prefix = at > 0 ? line.slice(0, at) : "";
    const before = FOUR_DIGITS.test(prefix) ? timeKey(prefix, "minute") : undefined;
    if (before !== undefined) return { key: before };
    const key = timeKey(raw, "minute");
    if (key !== undefined) return { key, raw };
  }
  const key = timeKey(line, "minute");
  return key === undefined ? undefined : { key };
}

/**
 * A log without years that goes back this far from one stamped line to the next has run past New
 * Year ("Dec 31 23:59" then "Jan  1 00:00"): later lines count in the next year.
 */
const NEW_YEAR_BACKSTEP_MINUTES = 180 * 24 * 60;

/** The date part of a minute key ("2026-11-18" of "2026-11-18 02:16"). */
function datePart(key: string): string {
  const space = key.lastIndexOf(" ");
  return space === -1 ? "" : key.slice(0, space);
}

/** A minute key as a clock label: "02:16" when the whole log is on one day, else the whole key. */
function clockLabel(key: string, sameDay: boolean): string {
  if (!sameDay) return key;
  const space = key.lastIndexOf(" ");
  return space === -1 ? key : key.slice(space + 1);
}

// ---------------------------------------------------------------------------
// Unusual minutes
// ---------------------------------------------------------------------------

/** A minute is unusual when its robust z-score is above this… */
export const SPIKE_Z = 4;
/** …and it has at least this many ERROR / FATAL lines. */
export const SPIKE_MIN_COUNT = 5;
/** Shorter series have no baseline to compare with. */
export const SPIKE_MIN_MINUTES = 10;

function middle(sorted: Float64Array): number {
  const half = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2;
}

/**
 * Unusual values of `series` (ERROR / FATAL lines per minute): those with at least `minCount` and a
 * robust z-score z = (x − median) / (1.4826 · MAD) above `threshold`. When more than half of the
 * minutes equal the median (MAD = 0, e.g. a mostly quiet log), the scale falls back to the mean
 * absolute deviation (1.2533 · mean |x − median|); a flat series has no unusual value at all.
 * Returns the indexes, in order, and the median.
 */
export function robustSpikes(
  series: ArrayLike<number>,
  options: { threshold?: number; minCount?: number; minLength?: number } = {},
): { indexes: number[]; median: number } {
  const { threshold = SPIKE_Z, minCount = SPIKE_MIN_COUNT, minLength = SPIKE_MIN_MINUTES } = options;
  const length = series.length;
  if (length === 0) return { indexes: [], median: 0 };
  const sorted = Float64Array.from(series as ArrayLike<number>).sort();
  const median = middle(sorted);
  if (length < minLength) return { indexes: [], median };
  const deviations = sorted.map((value) => Math.abs(value - median)).sort();
  let scale = 1.4826 * middle(deviations);
  if (scale === 0) {
    let sum = 0;
    for (const deviation of deviations) sum += deviation;
    scale = 1.2533 * (sum / length);
  }
  if (scale === 0) return { indexes: [], median };
  const indexes: number[] = [];
  for (let at = 0; at < length; at++) {
    const value = series[at]!;
    if (value >= minCount && (value - median) / scale > threshold) indexes.push(at);
  }
  return { indexes, median };
}

// ---------------------------------------------------------------------------
// Logs
// ---------------------------------------------------------------------------

/** Most bars in the sparkline (longer series are bucketed; each bar shows its busiest minute). */
export const MAX_BARS = 120;
/** Spans up to this many minutes are drawn minute by minute (zero-filled); longer ones by stamped minute. */
const MAX_CONTINUOUS_MINUTES = 50_000;
const MAX_SPIKE_FINDINGS = 2;
const MAX_TEMPLATE_FINDINGS = 3;
/** A silence is reported from 5 minutes, and only when it is 10 times the log's mean interval. */
const MIN_GAP_MS = 5 * MINUTE_MS;
const GAP_TO_MEAN = 10;
/** A silence needs this many stamped lines around it to mean anything. */
const MIN_STAMPED_FOR_GAP = 20;
/** `endLine` only when the range stays this short (the preview reads the whole range). */
const MAX_RANGE_LINES = 40;
/** A line or cell shown on the card is clipped to this many characters. */
const EXAMPLE_CHARS = 200;
const CELL_CHARS = 60;

const LEVEL_ORDER = ["FATAL", "ERROR", "WARN", "INFO", "DEBUG", "TRACE"];

function clip(text: string, max: number): string {
  const trimmed = text.trim();
  return trimmed.length > max ? `${sliceWhole(trimmed, max - 1).trimEnd()}…` : trimmed;
}

function levelCounts(levels: Readonly<Record<string, number>>): LevelCount[] {
  const rank = (level: string): number => {
    const at = LEVEL_ORDER.indexOf(level);
    return at === -1 ? LEVEL_ORDER.length : at;
  };
  return Object.entries(levels)
    .filter(([, count]) => count > 0)
    .map(([level, count]) => ({ level, count }))
    .sort((a, b) => rank(a.level) - rank(b.level) || a.level.localeCompare(b.level));
}

type MinuteErrors = { count: number; first: number; last: number };

/** `series` in at most {@link MAX_BARS} bars (each the largest value of its bucket). */
function toBars(series: ArrayLike<number>): { bars: number[]; bucket: number } {
  const bucket = Math.max(1, Math.ceil(series.length / MAX_BARS));
  const bars: number[] = [];
  for (let from = 0; from < series.length; from += bucket) {
    let peak = 0;
    for (let at = from; at < Math.min(series.length, from + bucket); at++) peak = Math.max(peak, series[at]!);
    bars.push(peak);
  }
  return { bars, bucket };
}

/**
 * The report of a log (also a JSON-lines log with a log profile). Synchronous: the timestamp of
 * each line first ({@link lineStamp}, so that one order is chosen for the file's slashed dates),
 * then one pass over the lines.
 */
export function buildLogReport(doc: StoredDocument): LogReport {
  const lines = splitLines(doc.text);
  const profile: LogProfile = doc.meta.logProfile ?? buildLogProfile(lines);
  const stamps = lines.map(lineStamp);
  const order = slashedDateOrder(stamps.map((stamp) => stamp?.key));

  const errorsByMinute = new Map<number, MinuteErrors>();
  /** Stamped lines per minute; its keys are every stamped minute. */
  const stampedByMinute = new Map<number, number>();
  /** The minute key as written, per minute. */
  const keyOf = new Map<number, string>();
  let minMinute = Number.POSITIVE_INFINITY;
  let maxMinute = Number.NEGATIVE_INFINITY;
  let errorLines = 0;
  let stamped = 0;
  /** The earliest time seen so far. */
  let earliestMs: number | undefined;
  /** The latest time seen so far, and the last line stamped at it. */
  let latest: { ms: number; line: number; key: string } | undefined;
  let gap: { ms: number; before: number; after: number; from: string; to: string } | undefined;
  /** The year of the stamps without one: counts on when the log runs past New Year. */
  let year = NO_YEAR;
  let previousYearless: number | undefined;

  for (let index = 0; index < lines.length; index++) {
    const text = lines[index]!;
    const level = levelOf(text);
    const isError = level === "ERROR" || level === "FATAL";
    if (isError) errorLines++;
    const stamp = stamps[index];
    if (stamp === undefined) continue;
    const { key } = stamp;
    let minute = parseMinuteKey(key, { order, year });
    if (minute === undefined) continue;
    if (KEY_MD.test(key)) {
      if (previousYearless !== undefined && previousYearless - minute > NEW_YEAR_BACKSTEP_MINUTES) {
        year++;
        minute = parseMinuteKey(key, { order, year }) ?? minute;
      }
      previousYearless = minute;
    }
    const lineNumber = index + 1;
    stamped++;
    stampedByMinute.set(minute, (stampedByMinute.get(minute) ?? 0) + 1);
    if (!keyOf.has(minute)) keyOf.set(minute, key);
    if (minute < minMinute) minMinute = minute;
    if (minute > maxMinute) maxMinute = minute;
    if (isError) {
      const bucket = errorsByMinute.get(minute);
      if (bucket) {
        bucket.count++;
        bucket.last = lineNumber;
      } else {
        errorsByMinute.set(minute, { count: 1, first: lineNumber, last: lineNumber });
      }
    }
    // Seconds when the stamp has them; the minute otherwise (the same stamp as the minute).
    const ms = (stamp.raw === undefined ? undefined : stampMs(stamp.raw, year)) ?? minute * MINUTE_MS;
    if (earliestMs === undefined || ms < earliestMs) earliestMs = ms;
    // A silence runs from the latest time seen so far: a line stamped earlier than one before it (a
    // buffered or replayed line, a request logged when it ends) neither ends one nor starts the next.
    if (latest && ms - latest.ms > (gap?.ms ?? 0)) {
      gap = { ms: ms - latest.ms, before: latest.line, after: lineNumber, from: latest.key, to: key };
    }
    if (!latest || ms >= latest.ms) latest = { ms, line: lineNumber, key };
  }

  const hasTimeline = stamped > 0;
  const sameDay = hasTimeline && datePart(keyOf.get(minMinute) ?? "") === datePart(keyOf.get(maxMinute) ?? "");
  const label = (minute: number): string => clockLabel(keyOf.get(minute) ?? "", sameDay);

  // Span: from the earliest time to the latest (years count on past New Year), so that a log written
  // newest first, or with a late line first, is not measured from its first line. Every silence
  // lies between the two, and so does the timeline (its first and last stamped minutes).
  const spanMs = earliestMs !== undefined && latest !== undefined ? latest.ms - earliestMs : undefined;

  // Errors per minute, every minute of the span (or each stamped minute of a very long span); none
  // when no ERROR / FATAL line has a timestamp.
  let timeline: ErrorTimeline | undefined;
  const spikeFindings: Finding[] = [];
  if (hasTimeline && errorsByMinute.size > 0) {
    const continuous = maxMinute - minMinute + 1 <= MAX_CONTINUOUS_MINUTES;
    const minutes = continuous
      ? Array.from({ length: maxMinute - minMinute + 1 }, (_, at) => minMinute + at)
      : [...stampedByMinute.keys()].sort((a, b) => a - b);
    const series = Uint32Array.from(minutes, (minute) => errorsByMinute.get(minute)?.count ?? 0);
    const { indexes, median } = robustSpikes(series);
    let peakAt = 0;
    for (let at = 1; at < series.length; at++) if (series[at]! > series[peakAt]!) peakAt = at;
    const { bars, bucket } = toBars(series);
    timeline = {
      bars,
      bucketMinutes: bucket,
      spikeBars: [...new Set(indexes.map((at) => Math.floor(at / bucket)))],
      start: label(minutes[0]!),
      end: label(minutes[minutes.length - 1]!),
      peak: { count: series[peakAt]!, time: label(minutes[peakAt]!) },
      continuous,
    };
    const strongest = [...indexes].sort((a, b) => series[b]! - series[a]! || a - b).slice(0, MAX_SPIKE_FINDINGS);
    for (const at of strongest) {
      const minute = minutes[at]!;
      const bucketOf = errorsByMinute.get(minute)!;
      spikeFindings.push({
        code: "spike",
        severity: "warn",
        params: { time: label(minute), minute: keyOf.get(minute) ?? "", count: bucketOf.count, median },
        line: bucketOf.first,
        ...(bucketOf.last > bucketOf.first && bucketOf.last - bucketOf.first <= MAX_RANGE_LINES ? { endLine: bucketOf.last } : {}),
      });
    }
  }

  const templateFindings: Finding[] = profile.topIssues.slice(0, MAX_TEMPLATE_FINDINGS).map((issue) => ({
    code: "template",
    severity: issue.level === "WARN" ? "info" : "warn",
    params: {
      level: issue.level,
      count: issue.count,
      template: issue.template,
      example: clip(lines[issue.firstLine - 1] ?? "", EXAMPLE_CHARS),
      lastLine: issue.lastLine ?? issue.firstLine,
    },
    line: issue.firstLine,
  }));

  const gapFindings: Finding[] = [];
  if (gap && stamped >= MIN_STAMPED_FOR_GAP && spanMs !== undefined) {
    const meanMs = spanMs / Math.max(1, stamped - 1);
    if (gap.ms >= MIN_GAP_MS && gap.ms >= GAP_TO_MEAN * meanMs) {
      gapFindings.push({
        code: "gap",
        severity: "info",
        params: { durationMs: gap.ms, from: clockLabel(gap.from, sameDay), to: clockLabel(gap.to, sameDay) },
        line: gap.before,
        ...(gap.after - gap.before <= MAX_RANGE_LINES ? { endLine: gap.after } : {}),
      });
    }
  }

  const levels = levelCounts(profile.levels);
  const quiet: Finding[] =
    levels.length === 0
      ? [{ code: "no-levels", severity: "info", params: {} }]
      : errorLines === 0
        ? [{ code: "no-errors", severity: "info", params: {} }]
        : [];
  const noTimeline: Finding[] = hasTimeline ? [] : [{ code: "no-timeline", severity: "info", params: {} }];

  const findings = [...noTimeline, ...spikeFindings, ...templateFindings, ...gapFindings, ...quiet].slice(0, MAX_FINDINGS);

  return {
    kind: "log",
    documentId: doc.meta.id,
    documentName: doc.meta.name,
    facts: {
      lines: doc.meta.lines,
      levels,
      ...(profile.firstTimestamp !== undefined ? { firstTimestamp: profile.firstTimestamp } : {}),
      ...(profile.lastTimestamp !== undefined ? { lastTimestamp: profile.lastTimestamp } : {}),
      ...(spanMs !== undefined ? { spanMs } : {}),
      errorLines,
      ...(timeline ? { timeline } : {}),
    },
    findings,
  };
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

/** Distinct row texts remembered to find duplicates (later rows are still compared with these). */
const MAX_DUPLICATE_KEYS = 100_000;
/** As in `aggregateTable`: a record has at most this many fields and spans at most this many lines. */
const MAX_COLUMNS = 1_024;
const MAX_RECORD_LINES = 1_000;
const MAX_NUMBER_FINDINGS = 2;
const MAX_EMPTY_FINDINGS = 2;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;

/** How a number cell is written, as `parseNumber` reads it: each mark only when the cell shows it. */
type NumberForm = {
  /** A currency or "%" and its place ("$…", "…%", "usd…"); "" without one. */
  unit: string;
  /** How a negative number is written; undefined for one that is not negative. */
  negative: "-" | "()" | undefined;
  /** The decimal mark: the cell's own, else the one its group mark goes with ("." with a "," group, "," with a "."). */
  decimal: "." | "," | undefined;
  /** How the digits before the decimal mark are grouped when there are four or more of them: the mark
   *  between groups of three, or "" for none. Undefined for a shorter number, which shows no grouping. */
  group: string | undefined;
  exponent: boolean;
  /** All of the above, to count the cells of each form. */
  key: string;
};

function formOf(unit: string, negative: NumberForm["negative"], decimal: NumberForm["decimal"], group: string | undefined, exponent: boolean): NumberForm {
  const key = `${unit}|${negative ?? ""}|${decimal ?? ""}|${group === undefined ? "" : `g${group}`}|${exponent ? "e" : ""}`;
  return { unit, negative, decimal, group, exponent, key };
}

const UNIT_BEFORE = /^([-+]?)\s*([$€£¥₪₹]|USD|EUR|GBP|ILS|NIS|ש"ח|ש״ח)\s*/i;
const UNIT_AFTER = /\s*([$€£¥₪₹%]|USD|EUR|GBP|ILS|NIS|ש"ח|ש״ח)$/i;
/** The cells most columns hold: plain numbers ("12", "-3.5", "1234"), and a decimal comma with one or
 *  two decimals ("12,50", which no "," group has). */
const PLAIN_NUMBER = /^-?\d+(?:\.\d+)?$/;
const COMMA_DECIMAL = /^-?\d+,\d{1,2}$/;
/** Their forms, made once: by sign (1), four digits or more (2), and decimal mark ("." 4, "," 8). */
const QUICK_FORMS: readonly NumberForm[] = Array.from({ length: 12 }, (_, at) =>
  formOf("", at & 1 ? "-" : undefined, at & 4 ? "." : at & 8 ? "," : undefined, at & 2 ? "" : undefined, false),
);

/** The form of a cell `parseNumber` reads as a number, read the way it reads it. */
function numberForm(cell: string): NumberForm {
  const plain = PLAIN_NUMBER.test(cell);
  if (plain || COMMA_DECIMAL.test(cell)) {
    const sign = cell.charCodeAt(0) === 45 ? 1 : 0;
    const point = cell.indexOf(plain ? "." : ",");
    const digits = (point === -1 ? cell.length : point) - sign;
    return QUICK_FORMS[sign + (digits >= 4 ? 2 : 0) + (point === -1 ? 0 : plain ? 4 : 8)]!;
  }
  let text = cell.trim();
  let negative: NumberForm["negative"];
  if (/^\(.*\)$/.test(text)) {
    negative = "()";
    text = text.slice(1, -1).trim();
  }
  let before = "";
  let after = "";
  // A unit or an exponent only in a cell with a character other than digits, groups and signs.
  const marked = /[^\d\s.,'+-]/.test(text);
  if (marked) {
    text = text
      .replace(UNIT_BEFORE, (_found, sign: string, mark: string) => {
        before = mark.toLowerCase();
        return sign === "-" ? "-" : "";
      })
      .replace(UNIT_AFTER, (_found, mark: string) => {
        after = mark.toLowerCase();
        return "";
      });
  }
  if (text.startsWith("-")) {
    negative ??= "-";
    text = text.slice(1).trim();
  } else if (text.startsWith("+")) {
    text = text.slice(1).trim();
  }
  let group: string | undefined;
  let decimal: NumberForm["decimal"];
  let whole: string;
  let found: RegExpExecArray | null;
  // As in `parseNumber`, numbers grouped in thousands never start with 0: "0,250" has a decimal comma.
  if ((found = /^([1-9]\d{0,2}(?:[\s']\d{3})+)(?:([.,])\d+)?$/.exec(text))) {
    whole = found[1] ?? "";
    group = whole.includes("'") ? "'" : " ";
    decimal = found[2] as NumberForm["decimal"];
  } else if ((found = /^([1-9]\d{0,2}(?:,\d{3})+)(?:\.\d+)?$/.exec(text))) {
    whole = found[1] ?? "";
    group = ",";
    decimal = ".";
  } else if ((found = /^([1-9]\d{0,2}(?:\.\d{3})+),\d+$/.exec(text))) {
    whole = found[1] ?? "";
    group = ".";
    decimal = ",";
  } else if (/^\d+,\d+$/.test(text)) {
    whole = text.slice(0, text.indexOf(","));
    decimal = ",";
  } else {
    whole = text.split(/[.e]/i)[0] ?? "";
    if (text.includes(".")) decimal = ".";
  }
  const wide = whole.replace(/\D/g, "").length >= 4;
  return formOf(before || after ? `${before}…${after}` : "", negative, decimal, wide ? (group ?? "") : undefined, marked && /e/i.test(text));
}

/** The cells of one form in a column: how many, and the first. */
type FormCount = { form: NumberForm; count: number; first: FirstCell };

/** The most common entry of `counts` by `key` (the first seen on a tie); undefined when none has a key. */
function mostCommon(counts: Iterable<FormCount>, key: (form: NumberForm) => string | undefined): string | undefined {
  const totals = new Map<string, number>();
  for (const { form, count } of counts) {
    const k = key(form);
    if (k !== undefined) totals.set(k, (totals.get(k) ?? 0) + count);
  }
  let best: string | undefined;
  for (const [k, total] of totals) if (best === undefined || total > (totals.get(best) ?? 0)) best = k;
  return best;
}

/**
 * The number cells of a column written another way than most of it: how many, and the first. Each mark
 * is the one most of the cells that show it have (the first seen on a tie): the unit, the exponent, the
 * way to write a negative, the decimal mark ("." when no cell shows one, as in "1234"), and how numbers
 * of four digits or more are grouped, of the ways that go with that decimal mark (none; "," with ".";
 * ".", " " or "'" with ",").
 */
function oddNumbersOf(forms: ReadonlyMap<string, FormCount>): { count: number; first?: FirstCell } {
  const entries = [...forms.values()];
  const unit = mostCommon(entries, (form) => form.unit);
  const exponent = mostCommon(entries, (form) => (form.exponent ? "e" : ""));
  const negative = mostCommon(entries, (form) => form.negative);
  const decimal = mostCommon(entries, (form) => form.decimal) ?? ".";
  const goes = (group: string): boolean => group === "" || (decimal === "." ? group === "," : group !== ",");
  const group = mostCommon(entries, (form) => (form.group !== undefined && goes(form.group) ? form.group : undefined));
  let count = 0;
  let first: FirstCell | undefined;
  for (const { form, count: cells, first: cell } of entries) {
    const fits =
      form.unit === unit &&
      (form.exponent ? "e" : "") === exponent &&
      (form.negative === undefined || form.negative === negative) &&
      (form.decimal === undefined || form.decimal === decimal) &&
      (form.group === undefined || form.group === group);
    if (fits) continue;
    count += cells;
    if (!first || cell.line < first.line) first = cell;
  }
  return { count, ...(first ? { first } : {}) };
}

/** A cell compared the way `aggregateTable` compares header cells. */
function valueKey(value: string): string {
  return sliceWhole(foldCase(composed(value.replace(/\s+/g, " ").trim())), 500);
}

type OpenRecord = { fields: string[]; field: string; line: number; lines: number; raw: string[] };

/** One line of a CSV record, as `aggregateTable` splits it (quotes, a record over several lines). */
function splitRecordLine(
  line: string,
  separator: string,
  carry: { fields: string[]; field: string } | undefined,
): { fields: string[]; open: boolean; field: string } {
  const fields = carry ? [...carry.fields] : [];
  let field = carry ? `${carry.field}\n` : "";
  let quoted = carry !== undefined;
  for (let at = 0; at < line.length; at++) {
    const character = line[at]!;
    if (quoted) {
      if (character === "\"") {
        if (line[at + 1] === "\"") {
          field += "\"";
          at++;
        } else {
          quoted = false;
        }
      } else {
        field += character;
      }
    } else if (character === "\"" && field.trim() === "") {
      quoted = true;
      field = "";
    } else if (character === separator) {
      fields.push(field.trim());
      field = "";
      if (fields.length >= MAX_COLUMNS) return { fields, open: false, field: "" };
    } else {
      field += character;
    }
  }
  if (quoted) return { fields, open: true, field };
  fields.push(field.trim());
  return { fields, open: false, field: "" };
}

/** The records of a CSV (`line` is the line each starts on; `raw` its text), the header first. */
function* csvRecords(lines: readonly string[]): Generator<{ fields: string[]; line: number; raw: string }> {
  const separator = csvSeparator(lines.slice(0, 15).filter((line) => line.trim().length > 0));
  let open: OpenRecord | undefined;
  for (let index = 0; index < lines.length; index++) {
    const text = lines[index]!;
    if (!open && !text.trim()) continue;
    const parsed = splitRecordLine(text, separator, open);
    if (parsed.open) {
      if (!open) open = { fields: parsed.fields, field: parsed.field, line: index + 1, lines: 1, raw: [text] };
      else if (open.lines < MAX_RECORD_LINES) {
        open.fields = parsed.fields;
        open.field = parsed.field;
        open.lines++;
        open.raw.push(text);
      } else {
        open = undefined;
      }
      continue;
    }
    const record = open
      ? { fields: parsed.fields, line: open.line, raw: [...open.raw, text].join("\n") }
      : { fields: parsed.fields, line: index + 1, raw: text };
    open = undefined;
    yield record;
  }
}

type FirstCell = { line: number; example: string };

type ColumnScan = {
  /** As written in the header ("" without a name). */
  name: string;
  /** The name `aggregateTable` resolves ("Column 4" for the fourth column without a name). */
  libraryName: string;
  position: number;
  type: CsvColumnType;
  empty: number;
  firstEmpty?: number;
  notNumbers: number;
  firstNotNumber?: FirstCell;
  /** The number cells by form (`numberForm`); `oddNumbers` and `firstOddNumber` are read from them. */
  forms: Map<string, FormCount>;
  oddNumbers: number;
  firstOddNumber?: FirstCell;
  min?: number | string;
  max?: number | string;
};

type CsvScan = {
  columns: ColumnScan[];
  rows: number;
  irregular: number;
  firstIrregular?: { line: number; found: number };
  repeatedHeaders: number;
  firstRepeatedHeader?: number;
  duplicates: number;
  firstDuplicate?: { line: number; of: number };
};

/** One pass over the records: what `aggregateTable` counts, plus the line where each is first seen. */
function scanCsv(lines: readonly string[], profile: CsvProfile): CsvScan | undefined {
  const scan: CsvScan = { columns: [], rows: 0, irregular: 0, repeatedHeaders: 0, duplicates: 0 };
  let headerKeys: string[] | undefined;
  const seen = new Map<string, number>();
  for (const { fields, line, raw } of csvRecords(lines)) {
    if (!headerKeys) {
      headerKeys = fields.map(valueKey);
      scan.columns = fields.map((cell, at) => ({
        name: cell,
        libraryName: cell || `Column ${at + 1}`,
        position: at + 1,
        type: profile.columns[at]?.type ?? "string",
        empty: 0,
        notNumbers: 0,
        forms: new Map(),
        oddNumbers: 0,
      }));
      continue;
    }
    const width = headerKeys.length;
    if (fields.length !== width) {
      scan.irregular++;
      scan.firstIrregular ??= { line, found: fields.length };
    }
    if (fields.length === width && fields.every((cell, at) => valueKey(cell) === headerKeys![at])) {
      scan.repeatedHeaders++;
      scan.firstRepeatedHeader ??= line;
      continue;
    }
    scan.rows++;
    const text = raw.trim();
    const earlier = seen.get(text);
    if (earlier !== undefined) {
      scan.duplicates++;
      scan.firstDuplicate ??= { line, of: earlier };
    } else if (seen.size < MAX_DUPLICATE_KEYS) {
      seen.set(text, line);
    }
    const cells = Math.min(width, fields.length);
    for (let at = 0; at < cells; at++) {
      const cell = fields[at]!;
      const column = scan.columns[at]!;
      if (cell === "") {
        column.empty++;
        column.firstEmpty ??= line;
        continue;
      }
      if (column.type === "number") {
        const value = parseNumber(cell);
        if (value === undefined) {
          column.notNumbers++;
          column.firstNotNumber ??= { line, example: clip(cell, CELL_CHARS) };
          continue;
        }
        if (column.min === undefined || value < (column.min as number)) column.min = value;
        if (column.max === undefined || value > (column.max as number)) column.max = value;
        const form = numberForm(cell);
        const known = column.forms.get(form.key);
        if (known) known.count++;
        else column.forms.set(form.key, { form, count: 1, first: { line, example: clip(cell, CELL_CHARS) } });
      } else if (column.type === "date" && ISO_DATE.test(cell)) {
        if (column.min === undefined || cell < (column.min as string)) column.min = cell;
        if (column.max === undefined || cell > (column.max as string)) column.max = cell;
      }
    }
  }
  if (!headerKeys) return undefined;
  for (const column of scan.columns) {
    const odd = oddNumbersOf(column.forms);
    column.oddNumbers = odd.count;
    if (odd.first) column.firstOddNumber = odd.first;
  }
  return scan;
}

/**
 * `aggregateTable` over every row: count, plus sum / min / max of each number column whose name
 * `aggregateTable` resolves to exactly that column (unique, no ":"). `measured` holds those names
 * (`libraryName`). Undefined if it fails.
 */
async function aggregateColumns(doc: StoredDocument, columns: readonly ColumnScan[]): Promise<{ result: AggregateResult; measured: Set<string> } | undefined> {
  const keys = columns.map((column) => valueKey(column.libraryName));
  const measured = new Set(
    columns
      .filter(
        (column, at) =>
          column.type === "number" && !column.libraryName.includes(":") && keys.indexOf(keys[at]!) === at && keys.lastIndexOf(keys[at]!) === at,
      )
      .map((column) => column.libraryName),
  );
  const metrics = ["count", ...[...measured].flatMap((name) => [`sum:${name}`, `min:${name}`, `max:${name}`])];
  try {
    return { result: await aggregateTable(doc, { metrics }), measured };
  } catch {
    try {
      return { result: await aggregateTable(doc, { metrics: ["count"] }), measured: new Set() };
    } catch {
      return undefined;
    }
  }
}

/** The report of a CSV / TSV (`options.pause` between the scan and `aggregateTable`). */
export async function buildCsvReport(doc: StoredDocument, options: ReportOptions = {}): Promise<CsvReport | NoReport> {
  const lines = splitLines(doc.text);
  const profile = doc.meta.csvProfile ?? buildCsvProfile(lines);
  const scan = profile ? scanCsv(lines, profile) : undefined;
  if (!profile || !scan) {
    return { kind: "none", documentId: doc.meta.id, documentName: doc.meta.name, facts: {}, findings: [] };
  }
  await options.pause?.();
  const aggregated = await aggregateColumns(doc, scan.columns);
  const result = aggregated?.result;
  const group = result?.groups[0];

  const columns: CsvColumnFacts[] = scan.columns.map((column) => {
    let { min, max } = column;
    const name = column.libraryName;
    if (aggregated?.measured.has(name) && (result?.notNumbers[`sum:${name}`] ?? 0) === 0) {
      // Every cell is a number: aggregateTable's exact minimum and maximum.
      const low = group?.values[`min:${name}`];
      const high = group?.values[`max:${name}`];
      if (typeof low === "number" && typeof high === "number") {
        min = low;
        max = high;
      }
    }
    return {
      name: column.name,
      position: column.position,
      type: column.type,
      empty: column.empty,
      ...(min !== undefined ? { min } : {}),
      ...(max !== undefined ? { max } : {}),
    };
  });

  const findings: Finding[] = [];
  const repeated = result?.repeatedHeaders ?? scan.repeatedHeaders;
  if (repeated > 0) {
    findings.push({
      code: "repeated-headers",
      severity: "warn",
      params: { count: repeated },
      ...(scan.firstRepeatedHeader !== undefined ? { line: scan.firstRepeatedHeader } : {}),
    });
  }
  const irregular = result?.irregularRows ?? scan.irregular;
  if (irregular > 0) {
    findings.push({
      code: "irregular-rows",
      severity: "warn",
      params: { count: irregular, expected: scan.columns.length, found: scan.firstIrregular?.found ?? scan.columns.length },
      ...(scan.firstIrregular ? { line: scan.firstIrregular.line } : {}),
    });
  }
  const notNumbers = scan.columns
    .map((column) => ({
      column,
      count: aggregated?.measured.has(column.libraryName) ? (result?.notNumbers[`sum:${column.libraryName}`] ?? 0) : column.notNumbers,
    }))
    .filter(({ count, column }) => count > 0 && column.firstNotNumber)
    .sort((a, b) => b.count - a.count)
    .slice(0, MAX_NUMBER_FINDINGS);
  for (const { column, count } of notNumbers) {
    findings.push({
      code: "not-numbers",
      severity: "warn",
      params: { column: column.name, position: column.position, count, example: column.firstNotNumber!.example },
      line: column.firstNotNumber!.line,
    });
  }
  if (scan.duplicates > 0 && scan.firstDuplicate) {
    findings.push({
      code: "duplicates",
      severity: "info",
      params: { count: scan.duplicates, of: scan.firstDuplicate.of },
      line: scan.firstDuplicate.line,
    });
  }
  const oddNumbers = scan.columns
    .filter((column) => column.oddNumbers > 0 && column.firstOddNumber)
    .sort((a, b) => b.oddNumbers - a.oddNumbers)
    .slice(0, MAX_NUMBER_FINDINGS);
  for (const column of oddNumbers) {
    findings.push({
      code: "mixed-format",
      severity: "info",
      params: { column: column.name, position: column.position, count: column.oddNumbers, example: column.firstOddNumber!.example },
      line: column.firstOddNumber!.line,
    });
  }
  const empties = scan.columns
    .filter((column) => column.empty > 0 && column.firstEmpty !== undefined)
    .sort((a, b) => b.empty - a.empty)
    .slice(0, MAX_EMPTY_FINDINGS);
  for (const column of empties) {
    findings.push({
      code: "empty-cells",
      severity: "info",
      params: { column: column.name, position: column.position, count: column.empty },
      line: column.firstEmpty!,
    });
  }
  if (findings.length === 0) findings.push({ code: "clean", severity: "info", params: {} });

  return {
    kind: "csv",
    documentId: doc.meta.id,
    documentName: doc.meta.name,
    facts: { rows: result?.rowsRead ?? scan.rows, columns },
    findings: findings.slice(0, MAX_FINDINGS),
  };
}
