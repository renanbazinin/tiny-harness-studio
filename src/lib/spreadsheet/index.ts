/**
 * Spreadsheet exports, read in the browser at upload time, so the model gets rows rather than
 * Office markup or a refusal. No server: the readers here plus the browser's own `TextDecoder` and
 * `DecompressionStream`, and SheetJS for binary `.xls` only, loaded the first time one is added.
 *
 * | What the file is | How it is recognized | Reader |
 * | --- | --- | --- |
 * | `.xlsx` / `.xlsm` | a ZIP holding a workbook | {@link xlsxSheets} |
 * | Excel 2003 XML (any name) | `<?mso-application progid="Excel.Sheet"?>` or the SpreadsheetML namespace | {@link spreadsheetMlSheets} |
 * | HTML saved as `.xls` (bank and broker exports) | `.xls` whose text is HTML; `.htm(l)` only when Excel wrote it | {@link htmlSheet} |
 * | Tab-, comma- or semicolon-separated text saved as `.xls` | `.xls` whose lines share a separator | {@link delimitedSheet} |
 * | Excel 97–2003 (and 5.0/95) binary `.xls` | the OLE signature | {@link biffSheets} (SheetJS); `legacy-excel` when it cannot read the file |
 *
 * Text is decoded from its byte order mark, its declared charset, UTF-8, or Hebrew Windows-1255
 * (see `textDecoding.ts`). Then `workbookText` joins the parts of a sheet under one header into
 * one table, and writes CSV for one clean table, Markdown otherwise.
 *
 * A plain CSV or TSV file is already a table, and goes in as it is, unless it clearly shows the
 * layout of a sheet ({@link delimitedLayout}): a title or "label:" rows above its table's header,
 * a total row last that adds up (notes under it aside), or tables under headers of their own
 * between empty rows. Then it is laid out the same way, so its first line (a title) is not read
 * as its header. A file that starts with Excel's "sep=;" line loses that line, and unless it is
 * laid out it is written again as comma-separated CSV.
 */
import { normalizeText, removeInvisible, splitLines, wrapLongLines } from "keyhole-harness";
import { csvSeparator } from "keyhole-harness/files";
import { decodeText } from "../textDecoding";
import { biffSheets } from "./biff";
import { htmlSheet } from "./html";
import { cleanCell, cutSheet, laidText, layoutProbe, separateTables, toCsv, totalAddsUp, workbookText, writtenBlocks, type Sheet, type WorkbookText } from "./layout";
import { spreadsheetMlSheets } from "./xml2003";
import { xlsxSheets } from "./xlsx";
import { isZip } from "./zip";

export { workbookText, sheetBlocks, type Sheet, type WorkbookText } from "./layout";

export type SpreadsheetSource = "xlsx" | "spreadsheetml" | "html" | "delimited" | "biff";

export type SpreadsheetImport =
  | ({ kind: "converted"; source: SpreadsheetSource } & WorkbookText)
  /** A binary `.xls` that cannot be read: password-protected, damaged, or no workbook inside. */
  | { kind: "legacy-excel" };

/** Names a binary Excel 97–2003 workbook, an HTML export or a text export may have. */
const LEGACY_EXTENSIONS = new Set(["xls", "xlt"]);
const OOXML_EXTENSIONS = new Set(["xlsx", "xlsm", "xltx", "xltm"]);
const HTML_EXTENSIONS = new Set(["htm", "html", "xhtml", "mht", "mhtml"]);
/** Names Excel 2003 XML may have: only these are read for its marker, so a text file that quotes it stays text. */
const SPREADSHEET_ML_EXTENSIONS = new Set(["xls", "xlt", "xml"]);

const OLE_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

const extensionOf = (name: string): string => /\.([^./\\]+)$/.exec(name)?.[1]?.toLowerCase() ?? "";

const isOle = (bytes: Uint8Array): boolean => OLE_SIGNATURE.every((byte, at) => bytes[at] === byte);

/** The first bytes as text, for spotting markers and declarations (UTF-16 when it has a byte order mark). */
function head(bytes: Uint8Array, length = 16384): string {
  const part = bytes.subarray(0, length);
  if (part[0] === 0xff && part[1] === 0xfe) return new TextDecoder("utf-16le").decode(part);
  if (part[0] === 0xfe && part[1] === 0xff) return new TextDecoder("utf-16be").decode(part);
  return new TextDecoder("latin1").decode(part);
}

const SPREADSHEET_ML = /<\?mso-application[^>]*progid\s*=\s*["']Excel\.Sheet|<(?:\w+:)?Workbook\b[^>]*urn:schemas-microsoft-com:office:spreadsheet/i;
const HTML_MARKUP = /<(?:!doctype\s+html|html|head|body|meta|style|table|tr|td)[\s>/]/i;
/** What Excel writes into a page it saves: `ProgId=Excel.Sheet` or its workbook block (Outlook and Word declare the namespace too). */
const EXCEL_HTML = /ProgId[^>]*Excel\.Sheet|<x:ExcelWorkbook/i;

const htmlCharset = (text: string): string | undefined => /<meta\b[^>]*charset\s*=\s*["']?\s*([\w.:-]+)/i.exec(text)?.[1];
const xmlEncoding = (text: string): string | undefined => /^\s*<\?xml\b[^>]*encoding\s*=\s*["']([\w.:-]+)["']/i.exec(text)?.[1];

/** The first non-empty lines, for choosing a separator. */
const sampleLines = (text: string): string[] => text.slice(0, 64 * 1024).split(/\r\n?|\n/).filter((line) => line.trim()).slice(0, 50);

/**
 * The separator of text saved as `.xls`: the one most of its first lines contain (tab, then ";",
 * then ","), if most do, since such a file may be prose. ";" before "," because amounts in a
 * ";"-separated export have decimal commas.
 */
function xlsSeparator(text: string): string | undefined {
  const lines = sampleLines(text);
  let best: { separator: string; lines: number } | undefined;
  for (const separator of ["\t", ";", ","]) {
    const count = lines.filter((line) => line.includes(separator)).length;
    if (count > 0 && count * 2 >= lines.length && (!best || count > best.lines)) best = { separator, lines: count };
  }
  return best?.separator;
}

/** How much of a CSV upload's text its separator is chosen from. */
const SEPARATOR_SAMPLE = 64 * 1024;

/** The most frequent of `values`, the first to get there on a tie (as keyhole's `csvSeparator` counts). */
function mode(values: readonly number[]): number {
  const counts = new Map<number, number>();
  let best = values[0] ?? 0;
  for (const value of values) {
    const count = (counts.get(value) ?? 0) + 1;
    counts.set(value, count);
    if (count > (counts.get(best) ?? 0)) best = value;
  }
  return best;
}

/**
 * The separator the records of `sample` agree on, scored as keyhole's `csvSeparator` scores lines
 * (the most records with the most common count of separators), but over records: with the right
 * separator, a quoted cell's line breaks stay inside its record.
 */
function recordSeparator(sample: string): string {
  let best = ",";
  let bestScore = -1;
  for (const separator of [",", ";", "\t", "|"]) {
    const counts: number[] = [];
    forEachRecord(sample, separator, (row) => {
      if (row.length > 1) counts.push(row.length - 1);
    });
    if (counts.length === 0) continue;
    const common = mode(counts);
    const score = counts.filter((count) => count === common).length * 1000 + common;
    if (score > bestScore) {
      best = separator;
      bestScore = score;
    }
  }
  return best;
}

/**
 * The separator of a CSV upload: the one keyhole picks for `aggregate_table` (`csvSeparator` over
 * the first 15 lines of the text as it stores it), so that the file is judged as keyhole reads it,
 * when its records agree ({@link recordSeparator}). Undefined when they do not (quoted cells whose
 * lines hold another separator): the file goes in as it is.
 */
function csvSeparatorOf(text: string): string | undefined {
  const sample = text.slice(0, SEPARATOR_SAMPLE);
  const lines = splitLines(wrapLongLines(normalizeText(sample)).text)
    .slice(0, 15)
    .filter((line) => line.trim().length > 0);
  if (lines.length === 0) return undefined;
  const separator = csvSeparator(lines);
  return recordSeparator(sample) === separator ? separator : undefined;
}

/**
 * Where the line break at `at` ends: LF, CR LF, or CR alone (old Mac files). CR CR LF is one break
 * too: Python's csv module writes that on Windows.
 */
function breakEnd(text: string, at: number): number {
  if (text.charCodeAt(at) !== 13) return at + 1;
  if (text.charCodeAt(at + 1) === 10) return at + 2;
  return text.charCodeAt(at + 1) === 13 && text.charCodeAt(at + 2) === 10 ? at + 3 : at + 1;
}

/**
 * A quoted field's text, from just after its opening quote ("" is a quote), and where it ends.
 * Undefined when no quote closes it.
 */
function quotedField(text: string, from: number): { field: string; end: number } | undefined {
  let field = "";
  for (;;) {
    const quote = text.indexOf('"', from);
    if (quote === -1) return undefined;
    field += text.slice(from, quote);
    if (text[quote + 1] !== '"') return { field, end: quote + 1 };
    field += '"';
    from = quote + 2;
  }
}

/** Whitespace a quoted field may start after: any but a line break (a no-break space, a byte order mark). */
const BLANK = /[^\S\r\n]/;

/**
 * One record that has a quote in it, from `at`: quoted fields may hold separators, quotes ("")
 * and line breaks. A quote opens a quoted field only at its start (after whitespace, as keyhole
 * reads it), and only when a quote closes it; anywhere else it is text. Returns the record's
 * fields and where the next record starts.
 */
function quotedRecord(text: string, at: number, separator: string): { row: string[]; next: number } {
  const row: string[] = [];
  for (;;) {
    let field = "";
    let from = at;
    while (from < text.length && text[from] !== separator && BLANK.test(text[from] ?? "")) from += 1;
    const quoted = text[from] === '"' ? quotedField(text, from + 1) : undefined;
    if (quoted) {
      field = quoted.field;
      from = quoted.end;
    } else from = at; // unquoted: its leading blanks (and a quote no quote closes) are part of it
    let end = from;
    while (end < text.length && text[end] !== separator && text[end] !== "\n" && text[end] !== "\r") end += 1;
    row.push(field + text.slice(from, end));
    if (end >= text.length) return { row, next: text.length };
    if (text[end] === separator) {
      at = end + 1;
      continue;
    }
    return { row, next: breakEnd(text, end) };
  }
}

/**
 * Each record of delimited text, in order, to `visit`. A line with no quote in it is split as it
 * is (fast, and most lines are like that); a record with quotes is read by {@link quotedRecord}.
 * Lines end at LF, CR LF or CR (see {@link breakEnd}), in one pass over the text.
 */
function forEachRecord(text: string, separator: string, visit: (row: string[]) => void): void {
  const next = (character: string, from: number): number => {
    const found = text.indexOf(character, from);
    return found === -1 ? text.length : found;
  };
  let at = 0;
  // The next LF and CR at or after `at` (text.length when there is none), found again only once
  // passed: a file of CR lines with one LF at its end is still read in one pass.
  let lf = -1;
  let cr = -1;
  while (at < text.length) {
    if (lf < at) lf = next("\n", at);
    if (cr < at) cr = next("\r", at);
    const lineEnd = Math.min(lf, cr);
    const line = text.slice(at, lineEnd);
    if (line.includes('"')) {
      const record = quotedRecord(text, at, separator);
      visit(record.row);
      at = record.next;
    } else {
      visit(line.split(separator));
      at = lineEnd < text.length ? breakEnd(text, lineEnd) : text.length;
    }
  }
}

/** Delimited text → one sheet (see {@link forEachRecord}). */
export function delimitedSheet(source: string, separator: string, name = "Sheet1"): Sheet {
  const rows: string[][] = [];
  forEachRecord(source, separator, (row) => rows.push(row));
  return { name, rows };
}

const converted = (sheets: readonly Sheet[], source: SpreadsheetSource): SpreadsheetImport => ({
  kind: "converted",
  source,
  ...workbookText(sheets),
});

/**
 * Read a spreadsheet export into CSV or Markdown text (see the module comment). Undefined when the
 * file is not one: the caller adds it as it would any other file. `legacy-excel` for a binary `.xls`
 * SheetJS cannot read. Throws when the file is a workbook that cannot be read (a broken `.xlsx`), or
 * when SheetJS cannot be loaded; a RangeError when the file is too large to unpack.
 */
export async function readSpreadsheet(name: string, bytes: Uint8Array): Promise<SpreadsheetImport | undefined> {
  const extension = extensionOf(name);
  if (isOle(bytes)) {
    // Only under an Excel name: an OLE file is also a .doc, a .msg, a .ppt… An .xlsx with a password is one too.
    if (!LEGACY_EXTENSIONS.has(extension) && !OOXML_EXTENSIONS.has(extension)) return undefined;
    const sheets = await biffSheets(bytes);
    return sheets ? converted(sheets, "biff") : { kind: "legacy-excel" };
  }
  if (isZip(bytes)) {
    if (OOXML_EXTENSIONS.has(extension)) {
      const sheets = await xlsxSheets(bytes);
      return sheets ? converted(sheets, "xlsx") : undefined;
    }
    // Another name (a download renamed, ".zip"): a workbook if it reads as one, else not ours.
    try {
      const sheets = await xlsxSheets(bytes);
      return sheets ? converted(sheets, "xlsx") : undefined;
    } catch {
      return undefined;
    }
  }
  const start = head(bytes);
  if (start.includes("\u0000")) return undefined;
  if (SPREADSHEET_ML_EXTENSIONS.has(extension) && SPREADSHEET_ML.test(start)) return converted(spreadsheetMlSheets(decodeText(bytes, xmlEncoding(start))), "spreadsheetml");
  const legacyName = LEGACY_EXTENSIONS.has(extension);
  if ((legacyName && HTML_MARKUP.test(start)) || (HTML_EXTENSIONS.has(extension) && EXCEL_HTML.test(start))) {
    return converted([htmlSheet(decodeText(bytes, htmlCharset(start)))], "html");
  }
  if (legacyName) {
    // Without the characters keyhole drops, so that a quote after one still opens a quoted field.
    const text = removeInvisible(decodeText(bytes));
    const separator = xlsSeparator(text);
    if (separator) return converted([delimitedSheet(text, separator)], "delimited");
  }
  return undefined;
}

/** A CSV or TSV upload, by its name or its type (as the harness decides a file is CSV). */
export const isDelimitedFile = (name: string, mimeType?: string): boolean =>
  /\.(?:csv|tsv)$/i.test(name) || mimeType === "text/csv" || mimeType === "text/tab-separated-values";

/**
 * Excel's first line naming a CSV file's separator ("sep=;"), and the line break after it. Also
 * as other programs pass it on: indented, quoted, or padded with separators ("sep=;;;", "\"sep=;\";;").
 */
const SEPARATOR_HINT = /^[ \t]*"?sep=([^"\r\n])"?[ \t";,|]*(?:\r*\n|\r|$)/i;

/**
 * The longest line keyhole keeps whole (its `MAX_LINE_CHARACTERS`, after it normalizes text to
 * NFC): it wraps a longer one, and `aggregate_table` reads a wrapped table row as the table's end.
 */
const KEYHOLE_LINE = 2000;

/** Whether Markdown text, or CSV (`csv`, every line a row), has a table row keyhole would wrap (see {@link KEYHOLE_LINE}). */
function wrapsTableRow(text: string, csv = false): boolean {
  for (let at = 0; at < text.length; ) {
    const newline = text.indexOf("\n", at);
    const end = newline === -1 ? text.length : newline;
    // NFC can make a line up to three times as long; only such a line is worth normalizing.
    if ((csv || text[at] === "|") && end - at > KEYHOLE_LINE / 3) {
      const line = text.slice(at, end);
      if (line.length > KEYHOLE_LINE || line.normalize("NFC").length > KEYHOLE_LINE) return true;
    }
    at = end + 1;
  }
  return false;
}

/**
 * Whether a row would be a table row too long for keyhole to keep whole (see {@link KEYHOLE_LINE}):
 * three cells or more, and more characters than that in Markdown. Most rows are told by their
 * length alone.
 */
function wideRow(row: readonly string[]): boolean {
  if (row.length < 3) return false;
  let most = 1;
  for (const cell of row) most += cell.length + 3;
  if (most <= KEYHOLE_LINE) return false;
  let length = 1;
  let cells = 0;
  for (const cell of row) {
    const clean = cleanCell(cell);
    if (!clean) continue;
    length += clean.length + 3;
    cells += 1;
  }
  return cells >= 3 && length > KEYHOLE_LINE;
}

/**
 * What a CSV or TSV upload should become, or undefined to add it as it is. A CSV that goes in as
 * it is already works, so it changes only when it clearly is a laid-out sheet with a table and
 * more (`hasLayout` in layout.ts, with `clear`), and is then written as a spreadsheet is (Markdown,
 * or CSV when its parts make one table with nothing around it; see `workbookText`):
 * - its first row is text (a title, "label:" rows) above a header that heads data: most cells under
 *   one of its words are values it heads, "Amount" over "12.50", "Phone" over "050-1111111", a time
 *   of day over other numbers, "06:00" over "1.5" (not a header with a blank corner, nor the first
 *   record of a file with no header: "TBD" over "09:30"; a one-cell title in column B counts only
 *   over numbers, as a pandas Series of emails with a named index looks the same);
 * - or a total row ends it (notes under it aside) and adds up: "Total", "", "7.00" under "3.50"
 *   and "3.50" (not "sum", "104" under "mean", "5.2"), or counts the rows in a column they leave
 *   empty ("Total contacts", "", "2"). A total amid the rows starts a section only where an empty
 *   or text row follows it, and a label that is more than the total word ("Total Wine & More",
 *   "Sum 41") needs a sum of three values or more, two values that add up, or a subtotal above it
 *   that adds up too; it counts no rows when another of its values is a word ("Total Fitness",
 *   "Akko", "2");
 * - or empty rows split it into tables, each under a header of its own that is no record of the
 *   table above: it shares a word with the first header, or the rows under it are unlike the
 *   table's (numbers in a column where it holds mostly words, mostly words where it holds numbers,
 *   numbers in fewer or other columns under a narrower header, or a cell in a column it lacks). A
 *   blank or cleared row inside one table is not a sign, nor are copies of the header after empty
 *   rows, nor a record such as "Noa", "HR", "pending" after one, with a status word here and there
 *   ("absent", "on leave") or a column left empty under it.
 *
 * Otherwise it goes in as it is: one table, no table (a single column, labels and values), a
 * separator that this reader and keyhole would choose differently (see {@link csvSeparatorOf}), or
 * a table row too long for keyhole to keep whole. A "sep=" first line still comes off, and then
 * the rows of a file that is not laid out are written again as plain CSV. Cells are read as
 * keyhole will read them, without the invisible characters it drops.
 *
 * Known limits: two tables between empty rows whose headers share no word and whose rows hold
 * numbers in the same columns ("Employee", "Department", "Salary", then "Contractor", "Agency",
 * "Rate") go in as one table, as they are. A list of notes under a one-cell first line, with a
 * comma in a line ("Buy milk, eggs") over a line with a number ("Pay rent, 5200"), reads as a title
 * over a table. After an empty row, a record with its last column left empty ("Noa", "HR", "") is
 * read as the header of a table of its own. A total of "+"-signed amounts in groups of three
 * ("+1 250 000.00", read as phone numbers) is no total, and a heading like "COP 28" reads as an
 * amount, not a header: such files go in as they are.
 */
export function delimitedLayout(source: string): WorkbookText | undefined {
  const text = removeInvisible(source);
  const hint = SEPARATOR_HINT.exec(text);
  const body = hint ? text.slice(hint[0].length) : text;
  // A file that is only a hint stays as it is.
  if (hint && body.trim() === "") return undefined;
  const separator = hint?.[1] ?? csvSeparatorOf(body);
  if (separator === undefined) return undefined;
  // Most CSV files are one table: that is told first, without holding their cells.
  const probe = layoutProbe({ clear: true });
  let wide = false;
  forEachRecord(body, separator, (row) => {
    probe.add(row);
    if (!wide) wide = wideRow(row);
  });
  const signs = probe.signs;
  const shown = signs.table && !wide && (signs.titled || signs.gapped || signs.maybeTotal);
  if (!shown && !hint) return undefined;
  const sheet = delimitedSheet(body, separator);
  const asIs = (): WorkbookText | undefined => (hint ? { text: toCsv(sheet.rows), format: "csv", sheets: 1, tables: 1 } : undefined);
  if (!shown) return asIs();
  // Only asked without a title: a title shows the layout by itself.
  const total = !signs.titled && signs.maybeTotal && totalAddsUp(sheet.rows);
  if (!signs.titled && !signs.gapped && !total) return asIs();
  // Decided on the blocks as found: spacer columns are dropped only for a file that changes.
  const cut = cutSheet(sheet.rows, { laidOut: true });
  const { blocks } = cut;
  const tables = blocks.filter((block) => block.kind === "table").length;
  if (tables === 0 || (tables === 1 && blocks.length === 1)) return asIs();
  // Empty rows alone are a weak sign: a table with a blank or cleared row in it has them too.
  if (!signs.titled && !total && !separateTables(blocks)) return asIs();
  const laid = laidText([{ name: sheet.name, blocks: writtenBlocks(cut) }]);
  return wrapsTableRow(laid.text, laid.format === "csv") ? asIs() : laid;
}
