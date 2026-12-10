/**
 * From the cells of a workbook to the text the model reads.
 *
 * A sheet is a grid of cell texts. Exports are rarely one clean table: a bank statement has a
 * title, an account number and a period above the table, a total and a disclaimer below it, and a
 * credit-card export has one table per section. So each sheet is cut into blocks:
 *
 * - Empty rows separate blocks.
 * - Inside a block, rows at the top or the bottom with one filled cell (a title, a note) or a
 *   "label:" and its value are text lines. The rows between them are a table when there are at
 *   least two (one row alone is a text line), unless no row is a header and each row is a label
 *   and a value ("Opening balance", "5,000"): those are text lines too.
 * - Data rows right after an empty row that fill at least half of the table above it continue
 *   that table (a blank row between months is not a new table).
 * - A one-cell row followed by a row of labels, inside a table, is a section caption: a text line,
 *   and the labels start a new table.
 * - A total row at the bottom of a table ("Total", "סה״כ", "Итого", "الإجمالي"…) becomes a text
 *   line that names each value's column ("סה״כ · חובה: 1,200.00"), so a sum over the column does
 *   not count it twice.
 * - A table's columns that are empty in every row of it (spacer columns) are dropped.
 *
 * Then:
 * - One table and nothing else in the whole workbook → **CSV** (RFC 4180). The file gets a CSV
 *   profile, and `aggregate_table` and the CSV features read it.
 * - Anything more (text around the table, several tables, several sheets) → **Markdown**: text
 *   lines as they are, each table as a pipe table, `## <sheet name>` per sheet when there are
 *   several, and `### Table N` before each table when there are several, so the model knows which
 *   number to pass to `aggregate_table`. CSV cannot carry a title: its first line is the header.
 */

export type Sheet = { name: string; rows: string[][] };

export type Block = { kind: "text"; lines: string[] } | { kind: "table"; rows: string[][] };

export type WorkbookText = {
  text: string;
  format: "csv" | "markdown";
  /** Sheets with content. */
  sheets: number;
  tables: number;
};

/** Cell text on one line: whitespace (newlines, tabs, no-break spaces) collapsed, trimmed. */
export function cleanCell(value: string): string {
  return value.replace(/\s+/g, " ").trim(); // \s includes no-break spaces
}

const filled = (row: readonly string[]): number => row.reduce((n, cell) => (cell ? n + 1 : n), 0);

const firstFilled = (row: readonly string[]): string => row.find(Boolean) ?? "";

/** "Account:" / "חשבון:" and its value, nothing else. */
const isLabelRow = (row: readonly string[]): boolean => filled(row) === 2 && /[:：]$/.test(firstFilled(row));

const isTextRow = (row: readonly string[]): boolean => filled(row) <= 1 || isLabelRow(row);

const TOTAL = /^(?:total|grand total|sub-?total|sum|סה["״]?כ|סך הכו?ל|סיכום|итого|всего|المجموع|الإجمالي|إجمالي|اجمالي)(?:\s|:|$)/i;

const isTotalRow = (row: readonly string[]): boolean => TOTAL.test(firstFilled(row));

const NUMBER_LIKE = /^[-+(]?[\d.,'\s%₪$€£]+\)?$|^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}/;

/** A header row: at least `least` filled cells (and two), none of them a number or a date. */
function isHeaderRow(row: readonly string[], least: number): boolean {
  const cells = row.filter(Boolean);
  return cells.length >= Math.max(2, least) && cells.every((cell) => !NUMBER_LIKE.test(cell));
}

/** A row as one text line: the filled cells, "Label: value" or joined with " · ". */
export function rowAsLine(row: readonly string[]): string {
  let line = "";
  for (const cell of row) {
    if (!cell) continue;
    line = line === "" ? cell : `${line}${/[:：]$/.test(line) ? " " : " · "}${cell}`;
  }
  return line;
}

/** A total row as a text line that names each value's column: "Total · Amount: 1,200.00". */
function totalAsLine(row: readonly string[], header: readonly string[]): string {
  const label = firstFilled(row);
  const at = row.indexOf(label);
  const values = row
    .map((cell, column) => (column > at && cell ? (header[column] ? `${header[column]}: ${cell}` : cell) : ""))
    .filter(Boolean);
  return [label.replace(/[:：]$/, ""), ...values].join(" · ");
}

/** Drop the columns that are empty in every row, and pad the rows to the same width. */
function compactColumns(rows: readonly string[][]): string[][] {
  const width = rows.reduce((w, row) => Math.max(w, row.length), 0);
  const keep: number[] = [];
  for (let column = 0; column < width; column += 1) {
    if (rows.some((row) => row[column])) keep.push(column);
  }
  return rows.map((row) => keep.map((column) => row[column] ?? ""));
}

/** Rows of one sheet, cleaned (see {@link cleanCell}) and cut at empty rows. */
function segmentsOf(rows: readonly (readonly string[])[]): string[][][] {
  const segments: string[][][] = [];
  let segment: string[][] = [];
  for (const raw of rows) {
    const row = raw.map(cleanCell);
    while (row.length > 0 && !row[row.length - 1]) row.pop();
    if (row.length === 0) {
      if (segment.length > 0) segments.push(segment);
      segment = [];
    } else {
      segment.push(row);
    }
  }
  if (segment.length > 0) segments.push(segment);
  return segments;
}

type TableBlock = Extract<Block, { kind: "table" }>;

/** Filled cells of the table's header row: how wide the table is. */
const tableWidth = (table: TableBlock): number => filled(table.rows[0] ?? []);

/**
 * The blocks of one segment (rows between empty rows). `above` is the table the sheet's previous
 * block is, if it is one: data rows at the top of this segment may continue it.
 */
function segmentBlocks(part: readonly string[][], above: TableBlock | undefined): Block[] {
  const blocks: Block[] = [];
  const addText = (lines: readonly string[]): void => {
    if (lines.length === 0) return;
    const last = blocks[blocks.length - 1];
    if (last?.kind === "text") last.lines.push(...lines);
    else blocks.push({ kind: "text", lines: [...lines] });
  };
  /** Rows of a table (header first), or more rows of `into`. Trailing total rows become text. */
  const addTable = (rows: readonly string[][], into?: TableBlock): void => {
    const least = into ? 1 : 2;
    let end = rows.length;
    while (end > least && isTotalRow(rows[end - 1] ?? [])) end -= 1;
    if (end < least) {
      addText(rows.map(rowAsLine));
      return;
    }
    const table = into ?? { kind: "table" as const, rows: [] };
    table.rows.push(...rows.slice(0, end));
    if (!into) blocks.push(table);
    addText(rows.slice(end).map((row) => totalAsLine(row, table.rows[0] ?? [])));
  };

  let start = 0;
  let end = part.length;
  while (start < end && isTextRow(part[start] ?? [])) start += 1;
  while (end > start && isTextRow(part[end - 1] ?? [])) end -= 1;
  // A lone total row under a table: name its columns from that table's header.
  if (above && part.length === 1 && isTotalRow(part[0] ?? [])) return [{ kind: "text", lines: [totalAsLine(part[0] ?? [], above.rows[0] ?? [])] }];
  addText(part.slice(0, start).map(rowAsLine));
  const middle = part.slice(start, end);
  const first = middle[0] ?? [];
  const widest = middle.reduce((w, row) => Math.max(w, filled(row)), 0);
  const continues =
    above !== undefined && start === 0 && middle.length > 0 && !isHeaderRow(first, 2) && filled(first) >= Math.max(2, Math.ceil(tableWidth(above) / 2));
  if (!continues && middle.length > 0 && !isHeaderRow(first, 2) && middle.every((row) => filled(row) === 2)) {
    // Labels and values with no header row ("Opening balance", "5,000"): text, not a table.
    addText(middle.map(rowAsLine));
    addText(part.slice(end).map(rowAsLine));
    return blocks;
  }
  let tableStart = start;
  let into = continues ? above : undefined;
  for (let at = start + 1; at + 2 < end; at += 1) {
    const row = part[at] ?? [];
    if (filled(row) === 1 && isHeaderRow(part[at + 1] ?? [], Math.ceil(widest * 0.6))) {
      addTable(part.slice(tableStart, at), into);
      into = undefined;
      addText([rowAsLine(row)]);
      tableStart = at + 1;
    }
  }
  addTable(part.slice(tableStart, end), into);
  addText(part.slice(end).map(rowAsLine));
  return blocks;
}

/** Cut one sheet's rows into text and table blocks (see the module comment). */
export function sheetBlocks(rows: readonly (readonly string[])[]): Block[] {
  const blocks: Block[] = [];
  for (const part of segmentsOf(rows)) {
    const previous = blocks[blocks.length - 1];
    blocks.push(...segmentBlocks(part, previous?.kind === "table" ? previous : undefined));
  }
  // Spacer columns go once a table has all its rows.
  return blocks.map((block) => (block.kind === "table" ? { kind: "table", rows: compactColumns(block.rows) } : block));
}

/** One CSV field (RFC 4180): quoted when it holds a comma, a quote, a line break or edge spaces. */
export function csvField(value: string): string {
  return /[",\r\n]|^\s|\s$/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function toCsv(rows: readonly (readonly string[])[]): string {
  return `${rows.map((row) => row.map(csvField).join(",")).join("\n")}\n`;
}

const pipeCell = (value: string): string => value.replace(/\|/g, "\\|");

function markdownTable(rows: readonly (readonly string[])[]): string[] {
  const width = rows[0]?.length ?? 0;
  const line = (row: readonly string[]): string => `| ${row.map(pipeCell).join(" | ")} |`;
  return [line(rows[0] ?? []), `| ${Array.from({ length: width }, () => "---").join(" | ")} |`, ...rows.slice(1).map(line)];
}

/** A text line that Markdown or `aggregate_table` would read as structure ("# …", "| … |") is escaped. */
const textLine = (line: string): string => (/^[#|>]/.test(line) ? `\\${line}` : line);

/** The workbook as CSV (one table, nothing else) or as Markdown (see the module comment). */
export function workbookText(sheets: readonly Sheet[]): WorkbookText {
  const laid = sheets.map((sheet) => ({ name: cleanCell(sheet.name), blocks: sheetBlocks(sheet.rows) })).filter((s) => s.blocks.length > 0);
  const tables = laid.reduce((n, sheet) => n + sheet.blocks.filter((b) => b.kind === "table").length, 0);
  const only = laid.length === 1 ? laid[0]?.blocks : undefined;
  if (only?.length === 1 && only[0]?.kind === "table") {
    return { text: toCsv(only[0].rows), format: "csv", sheets: 1, tables: 1 };
  }
  const out: string[] = [];
  let tableNumber = 0;
  laid.forEach((sheet, index) => {
    if (laid.length > 1) out.push(`## ${sheet.name || `Sheet ${index + 1}`}`, "");
    for (const block of sheet.blocks) {
      if (block.kind === "text") {
        out.push(...block.lines.map(textLine), "");
        continue;
      }
      tableNumber += 1;
      if (tables > 1) out.push(`### Table ${tableNumber}`, "");
      out.push(...markdownTable(block.rows), "");
    }
  });
  while (out[out.length - 1] === "") out.pop();
  return { text: out.length > 0 ? `${out.join("\n")}\n` : "", format: "markdown", sheets: laid.length, tables };
}
