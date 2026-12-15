/**
 * The files the scenarios attach, and the answers expected from them, computed from the files
 * themselves: the sample files of src/samples and the spreadsheets of test/fixtures/spreadsheets,
 * read through the app's own upload path (`uploadIngestInput`, which converts spreadsheets with
 * src/lib/spreadsheet, then the harness's `ingestDocument`). No answer is written down here: the
 * questions supply the names ("Europe", "HarnessPro", "UMBRELLA INC"), the files supply the numbers.
 */
import { ingestDocument } from "keyhole-harness/files";
import { uploadIngestInput } from "../src/hooks/studioLogic";
import { delimitedSheet } from "../src/lib/spreadsheet";
import { buildSampleFiles } from "../src/samples";

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** A file a scenario attaches: a sample file's text or a spreadsheet fixture's bytes, under a name of its own. */
export type ScenarioFile = {
  name: string;
  type: string;
  /** A sample file id (src/samples) or a file name in test/fixtures/spreadsheets. */
  from: { sample: string } | { fixture: string };
};

/**
 * The scenario files. Samples go in under other names than the app's sample loader gives them, so
 * the app treats them as uploads (recipe chips, no sample prompts), as the live runs did.
 */
export const FILES = {
  note: { name: "release-note.txt", type: "text/plain", from: { sample: "sample-tiny-note" } },
  log: { name: "outage.log", type: "text/plain", from: { sample: "sample-prod-outage" } },
  sales: { name: "sales.csv", type: "text/csv", from: { sample: "sample-sales-2026" } },
  handbook: { name: "handbook.md", type: "text/markdown", from: { sample: "sample-arch-handbook" } },
  tax: { name: "broker-tax-2025.xls", type: "application/vnd.ms-excel", from: { fixture: "tax-html-1255.xls" } },
  statement: { name: "bank-statement.xlsx", type: XLSX_TYPE, from: { fixture: "statement.xlsx" } },
  cards: { name: "cards.xlsx", type: XLSX_TYPE, from: { fixture: "sections.xlsx" } },
} satisfies Record<string, ScenarioFile>;

export type FileKey = keyof typeof FILES;

/** A scenario file with its bytes and the text the app stores for it. */
export type LoadedFile = ScenarioFile & { bytes: Uint8Array; text: string };

let samples: Map<string, string> | undefined;

/** The UTF-8 bytes of a sample file's text. */
export function sampleBytes(id: string): Uint8Array {
  samples ??= new Map(buildSampleFiles().map((f) => [f.id, f.text]));
  const text = samples.get(id);
  if (text === undefined) throw new Error(`No sample file "${id}".`);
  return new TextEncoder().encode(text);
}

/** The text the app stores for a file it is given: the upload reader's input, then the harness's ingest. */
export async function ingestedText(file: ScenarioFile, bytes: Uint8Array): Promise<string> {
  const input = await uploadIngestInput(file.name, file.type, bytes);
  if (typeof input === "string") throw new Error(`${file.name} could not be read: ${input}`);
  return (await ingestDocument(input)).text;
}

/**
 * Every scenario file, loaded and read. `readFixture` gives a fixture's bytes by file name (the
 * tests read the disk, the in-page runner fetches it from the dev server).
 */
export async function loadFiles(readFixture: (name: string) => Promise<Uint8Array>): Promise<Record<FileKey, LoadedFile>> {
  const out: Partial<Record<FileKey, LoadedFile>> = {};
  for (const key of Object.keys(FILES) as FileKey[]) {
    const file: ScenarioFile = FILES[key];
    const bytes = "sample" in file.from ? sampleBytes(file.from.sample) : await readFixture(file.from.fixture);
    out[key] = { ...file, bytes, text: await ingestedText(file, bytes) };
  }
  return out as Record<FileKey, LoadedFile>;
}

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

/** A table: its header row and its data rows, cells as text. */
export type Table = { header: string[]; rows: string[][] };

/** A cell's number ("1,250.00", "₪430.5"), or undefined when it holds none. */
export function cellNumber(cell: string | undefined): number | undefined {
  const text = (cell ?? "").replace(/[\s,$€₪£‎‏]/g, "").replace("−", "-");
  return /^-?\d+(?:\.\d+)?$/.test(text) ? Number(text) : undefined;
}

/** The table of a CSV text (the first row is the header; empty rows dropped). */
export function csvTable(text: string): Table {
  const rows = delimitedSheet(text, ",").rows.filter((row) => row.some((cell) => cell.trim() !== ""));
  const [header = [], ...data] = rows;
  return { header: header.map((cell) => cell.trim()), rows: data };
}

function pipeRow(line: string): string[] {
  const inner = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  return inner.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

/** The Markdown `| a | b |` tables of a text, in order (separator rows dropped). */
export function markdownTables(text: string): Table[] {
  const tables: Table[] = [];
  let block: string[][] = [];
  const flush = (): void => {
    const rows = block.filter((row) => !row.every((cell) => /^:?-{2,}:?$/.test(cell)));
    const [header, ...data] = rows;
    if (header && data.length > 0) tables.push({ header, rows: data });
    block = [];
  };
  for (const line of text.split("\n")) {
    if (/^\s*\|/.test(line)) block.push(pipeRow(line));
    else flush();
  }
  flush();
  return tables;
}

/** The index of the column named `name` (any case). Throws when the table has none. */
export function columnIndex(table: Table, name: string): number {
  const index = table.header.findIndex((cell) => cell.trim().toLowerCase() === name.toLowerCase());
  if (index < 0) throw new Error(`No column "${name}" in: ${table.header.join(", ")}.`);
  return index;
}

/** The rows whose `column` holds `value` (any case). */
export function rowsWhere(table: Table, column: string, value: string): string[][] {
  const index = columnIndex(table, column);
  return table.rows.filter((row) => (row[index] ?? "").trim().toLowerCase() === value.toLowerCase());
}

const cents = (value: number): number => Math.round(value * 100) / 100;

/** The sum of a column's numbers over `rows` (all rows by default), to the cent. */
export function sumOf(table: Table, column: string, rows: readonly string[][] = table.rows): number {
  const index = columnIndex(table, column);
  return cents(rows.reduce((sum, row) => sum + (cellNumber(row[index]) ?? 0), 0));
}

/** An `aggregate_table` call's arguments, as the model or a recipe sent them. */
export type AggregateCall = { metrics?: unknown; group_by?: unknown; filters?: unknown };

/** One group of an aggregation: its key cells (none when ungrouped) and each metric's value. */
export type AggregateGroup = { keys: string[]; values: Record<string, number> };

const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

/**
 * Recomputes an `aggregate_table` call over the table, without the harness: count, sum:col,
 * avg:col, min:col, max:col and count_distinct:col, grouped by `group_by`. Undefined when the call
 * has filters or a metric this does not know (then it cannot be graded by recomputing).
 */
export function aggregate(table: Table, call: AggregateCall): AggregateGroup[] | undefined {
  if (Array.isArray(call.filters) && call.filters.length > 0) return undefined;
  const metrics = stringList(call.metrics);
  if (metrics.length === 0) return undefined;
  const groupColumns = stringList(call.group_by).map((name) => columnIndex(table, name));
  const groups = new Map<string, { keys: string[]; rows: string[][] }>();
  for (const row of table.rows) {
    const keys = groupColumns.map((i) => (row[i] ?? "").trim());
    const id = keys.join("\u0000");
    const group = groups.get(id) ?? { keys, rows: [] };
    group.rows.push(row);
    groups.set(id, group);
  }
  const out: AggregateGroup[] = [];
  for (const group of groups.values()) {
    const values: Record<string, number> = {};
    for (const metric of metrics) {
      const [kind = "", column] = metric.split(":");
      if (kind === "count" && column === undefined) {
        values[metric] = group.rows.length;
        continue;
      }
      if (column === undefined) return undefined;
      const index = columnIndex(table, column);
      const cells = group.rows.map((row) => row[index] ?? "");
      const numbers = cells.map(cellNumber).filter((n): n is number => n !== undefined);
      if (kind === "sum") values[metric] = cents(numbers.reduce((a, b) => a + b, 0));
      else if (kind === "avg") values[metric] = numbers.length ? numbers.reduce((a, b) => a + b, 0) / numbers.length : 0;
      else if (kind === "min") values[metric] = Math.min(...numbers);
      else if (kind === "max") values[metric] = Math.max(...numbers);
      else if (kind === "count_distinct") values[metric] = new Set(cells.map((c) => c.trim()).filter(Boolean)).size;
      else return undefined;
    }
    out.push({ keys: group.keys, values });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The log
// ---------------------------------------------------------------------------

/** One kind of ERROR / FATAL line: lines whose message is the same once ids and numbers are masked. */
export type ErrorKind = {
  /** The message with addresses, ids and numbers masked ("Redis read timeout waiting for session key <id>"). */
  message: string;
  /** Words that name the kind in an answer: the message's first word (and its plural). */
  names: string[];
  count: number;
  /** The same lines split by the service that logged them, most first. */
  byService: Array<{ service: string; count: number }>;
};

/** What the log says about its failure and its errors. */
export type LogFacts = {
  /** 1-based line of the first FATAL line. */
  fatalLine: number;
  /** The node that FATAL line names (`node=`). */
  node: string;
  /** The FATAL message's cause: what follows its first ": ". */
  cause: string;
  /**
   * Words of the cause (4+ letters) that no other line of the log has, link words ("caused") left
   * out: naming one names the cause.
   */
  causeWords: string[];
  /** ERROR and FATAL lines by kind, most frequent first. */
  kinds: ErrorKind[];
};

const LOG_LINE = /^\S+\s+(ERROR|FATAL|WARN|INFO|DEBUG|TRACE)\s+\[([^\]]+)\][^"]*?\bmsg="([^"]*)"/;

/**
 * Words that link the parts of a cause but name none of it: an answer that never read the cause
 * uses them too ("pg-prod-eu-01 failed, which caused the outage").
 */
const LINK_WORDS = new Set([
  "after",
  "because",
  "before",
  "cause",
  "caused",
  "causes",
  "causing",
  "during",
  "from",
  "into",
  "leading",
  "since",
  "then",
  "through",
  "triggered",
  "until",
  "when",
  "which",
  "while",
  "with",
  "within",
  "without",
]);

/** A message with addresses, ids (sess_…, ord_…) and numbers masked. */
function maskMessage(message: string): string {
  return message
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, "<ip>")
    .replace(/\b[a-z]+_[A-Za-z0-9]+\b/g, "<id>")
    .replace(/\d+/g, "#");
}

/**
 * The words that name a kind: the message's first word, lower case, and its plural when it ends in
 * a consonant and "y" ("Retry" → "retry", "retries"). Only the first word: names inside the message
 * ("pg-primary-rw") also turn up where an answer talks about something else.
 */
function kindNames(message: string): string[] {
  const first = /\p{L}+/u.exec(message)?.[0]?.toLowerCase();
  if (!first) return [];
  return /[^aeiou]y$/.test(first) ? [first, `${first.slice(0, -1)}ies`] : [first];
}

export function logFacts(text: string): LogFacts {
  const lines = text.split("\n");
  const fatalIndex = lines.findIndex((line) => LOG_LINE.exec(line)?.[1] === "FATAL");
  const fatal = lines[fatalIndex];
  if (fatal === undefined) throw new Error("The log has no FATAL line.");
  const node = /\bnode=(\S+)/.exec(fatal)?.[1];
  const message = LOG_LINE.exec(fatal)?.[3] ?? "";
  if (!node) throw new Error("The FATAL line names no node.");
  const colon = message.indexOf(": ");
  const cause = colon >= 0 ? message.slice(colon + 2) : message;
  const others = lines.filter((_, i) => i !== fatalIndex).join("\n").toLowerCase();
  const causeWords = [...new Set(cause.split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}/]+|[^\p{L}\p{N}]+$/gu, "")))].filter(
    (word) =>
      word.replace(/[^\p{L}]/gu, "").length >= 4 && !LINK_WORDS.has(word.toLowerCase()) && !others.includes(word.toLowerCase()),
  );

  const kinds = new Map<string, { names: string[]; count: number; services: Map<string, number> }>();
  for (const line of lines) {
    const match = LOG_LINE.exec(line);
    if (!match || (match[1] !== "ERROR" && match[1] !== "FATAL")) continue;
    const masked = maskMessage(match[3] ?? "");
    const kind = kinds.get(masked) ?? { names: kindNames(masked), count: 0, services: new Map<string, number>() };
    kind.count++;
    const service = match[2] ?? "";
    kind.services.set(service, (kind.services.get(service) ?? 0) + 1);
    kinds.set(masked, kind);
  }
  return {
    fatalLine: fatalIndex + 1,
    node,
    cause,
    causeWords,
    kinds: [...kinds.entries()]
      .map(([masked, kind]) => ({
        message: masked,
        names: kind.names,
        count: kind.count,
        byService: [...kind.services.entries()]
          .map(([service, n]) => ({ service, count: n }))
          .sort((a, b) => b.count - a.count),
      }))
      .sort((a, b) => b.count - a.count),
  };
}

// ---------------------------------------------------------------------------
// Expected answers
// ---------------------------------------------------------------------------

/** When the release note's deployment window is. */
export type NoteFacts = { day: string; start: string; end: string; zone: string };

function noteFacts(text: string): NoteFacts {
  const match = /Deployment Window:\s*(\p{L}+)\s+(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})(?:\s+(\p{Lu}{2,5}))?/u.exec(text);
  if (!match) throw new Error("The note has no deployment window.");
  return { day: match[1] ?? "", start: match[2] ?? "", end: match[3] ?? "", zone: match[4] ?? "" };
}

/** The p99 target in the row of `service` of the handbook's tables ("p99 <= 420ms" → 420 ms). */
function p99Target(text: string, service: string): { value: number; unit: string } {
  for (const table of markdownTables(text)) {
    for (const row of table.rows) {
      if ((row[0] ?? "").trim().toLowerCase() !== service.toLowerCase()) continue;
      const match = /p99\D*?(\d+(?:\.\d+)?)\s*(\p{L}+)?/u.exec(row.find((cell) => /p99/i.test(cell)) ?? "");
      if (match) return { value: Number(match[1]), unit: match[2] ?? "" };
    }
  }
  throw new Error(`The handbook has no p99 target for "${service}".`);
}

/** The answers the scenarios expect, all computed from the files' texts. */
export type Expected = {
  note: NoteFacts;
  log: LogFacts;
  /** sales.csv as a table (the totals chip is graded by recomputing its call over it). */
  sales: Table;
  /** Sum of `revenue` over the rows of region Europe. */
  europeRevenue: number;
  /** Rows (orders) of product HarnessPro. */
  harnessProOrders: number;
  /** The p99 target of "Tier-0 Mutating Write APIs". */
  p99Write: { value: number; unit: string };
  /** Rows of the tax file with a cell "UMBRELLA INC". */
  umbrellaTrades: number;
  /** Sum of the statement's debit column (חובה). */
  statementDebit: number;
  /** Sum of `Amount` over the rows of the card ending 9012. */
  card9012Total: number;
};

/** Computes every expected answer from the files' texts (as `loadFiles` reads them). */
export function expectedAnswers(texts: Record<FileKey, string>): Expected {
  const sales = csvTable(texts.sales);
  const tax = csvTable(texts.tax);
  const cards = csvTable(texts.cards);
  const debit = markdownTables(texts.statement).find((table) => table.header.includes("חובה"));
  if (!debit) throw new Error("The statement has no table with a חובה column.");
  return {
    note: noteFacts(texts.note),
    log: logFacts(texts.log),
    sales,
    europeRevenue: sumOf(sales, "revenue", rowsWhere(sales, "region", "Europe")),
    harnessProOrders: rowsWhere(sales, "product", "HarnessPro").length,
    p99Write: p99Target(texts.handbook, "Tier-0 Mutating Write APIs"),
    umbrellaTrades: tax.rows.filter((row) => row.some((cell) => cell.trim().toUpperCase() === "UMBRELLA INC")).length,
    statementDebit: sumOf(debit, "חובה"),
    card9012Total: sumOf(cards, "Amount", cards.rows.filter((row) => row.some((cell) => cell.includes("9012")))),
  };
}
