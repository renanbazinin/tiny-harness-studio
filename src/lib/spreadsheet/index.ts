/**
 * Spreadsheet exports, read in the browser at upload time, so the model gets rows rather than
 * Office markup or a refusal. No library and no server: the readers here plus the browser's own
 * `TextDecoder` and `DecompressionStream`.
 *
 * | What the file is | How it is recognized | Reader |
 * | --- | --- | --- |
 * | `.xlsx` / `.xlsm` | a ZIP holding a workbook | {@link xlsxSheets} |
 * | Excel 2003 XML (any name) | `<?mso-application progid="Excel.Sheet"?>` or the SpreadsheetML namespace | {@link spreadsheetMlSheets} |
 * | HTML saved as `.xls` (bank and broker exports) | `.xls` whose text is HTML; `.htm(l)` only when Excel wrote it | {@link htmlSheet} |
 * | Tab-, comma- or semicolon-separated text saved as `.xls` | `.xls` whose lines share a separator | {@link delimitedSheet} |
 * | Excel 97–2003 binary (`.xls`, OLE) | the OLE signature | none yet: `legacy-excel` |
 *
 * Text is decoded from its byte order mark, its declared charset, UTF-8, or Hebrew Windows-1255
 * (see `textDecoding.ts`). Then `workbookText` writes CSV for one clean table, Markdown otherwise.
 */
import { decodeText } from "../textDecoding";
import { htmlSheet } from "./html";
import { workbookText, type Sheet, type WorkbookText } from "./layout";
import { spreadsheetMlSheets } from "./xml2003";
import { xlsxSheets } from "./xlsx";
import { isZip } from "./zip";

export { workbookText, sheetBlocks, type Sheet, type WorkbookText } from "./layout";

export type SpreadsheetSource = "xlsx" | "spreadsheetml" | "html" | "delimited";

export type SpreadsheetImport =
  | ({ kind: "converted"; source: SpreadsheetSource } & WorkbookText)
  /** An Excel 97–2003 binary workbook: not readable yet. */
  | { kind: "legacy-excel" };

/** Names a binary Excel 97–2003 workbook, an HTML export or a text export may have. */
const LEGACY_EXTENSIONS = new Set(["xls", "xlt"]);
const OOXML_EXTENSIONS = new Set(["xlsx", "xlsm", "xltx", "xltm"]);
const HTML_EXTENSIONS = new Set(["htm", "html", "xhtml", "mht", "mhtml"]);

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
/** What Excel writes into a page it saves: the Office namespaces or `ProgId=Excel.Sheet`. */
const EXCEL_HTML = /urn:schemas-microsoft-com:office:excel|ProgId[^>]*Excel\.Sheet|<x:ExcelWorkbook/i;

const htmlCharset = (text: string): string | undefined => /<meta\b[^>]*charset\s*=\s*["']?\s*([\w.:-]+)/i.exec(text)?.[1];
const xmlEncoding = (text: string): string | undefined => /^\s*<\?xml\b[^>]*encoding\s*=\s*["']([\w.:-]+)["']/i.exec(text)?.[1];

/** The separator most of the first non-empty lines contain (tab, ";" or ","), if one does. */
function separatorOf(text: string): string | undefined {
  const lines = text.split(/\r\n?|\n/).filter((line) => line.trim()).slice(0, 50);
  if (lines.length === 0) return undefined;
  let best: { separator: string; lines: number } | undefined;
  for (const separator of ["\t", ";", ","]) {
    const count = lines.filter((line) => line.includes(separator)).length;
    if (count * 2 >= lines.length && (!best || count > best.lines)) best = { separator, lines: count };
  }
  return best?.separator;
}

/** Delimited text (quoted fields may hold separators, quotes and line breaks) → one sheet. */
export function delimitedSheet(text: string, separator: string, name = "Sheet1"): Sheet {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let at = 0; at < text.length; at += 1) {
    const character = text[at];
    if (quoted) {
      if (character === '"') {
        if (text[at + 1] === '"') {
          field += '"';
          at += 1;
        } else quoted = false;
      } else field += character;
    } else if (character === '"' && field.trim() === "") {
      quoted = true;
      field = "";
    } else if (character === separator) {
      row.push(field);
      field = "";
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && text[at + 1] === "\n") at += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += character;
  }
  if (field || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return { name, rows };
}

const converted = (sheets: readonly Sheet[], source: SpreadsheetSource): SpreadsheetImport => ({
  kind: "converted",
  source,
  ...workbookText(sheets),
});

/**
 * Read a spreadsheet export into CSV or Markdown text (see the module comment). Undefined when the
 * file is not one: the caller adds it as it would any other file. Throws when the file is a
 * workbook that cannot be read (a broken `.xlsx`); a RangeError when it is too large to unpack.
 */
export async function readSpreadsheet(name: string, bytes: Uint8Array): Promise<SpreadsheetImport | undefined> {
  const extension = extensionOf(name);
  if (isOle(bytes)) return LEGACY_EXTENSIONS.has(extension) ? { kind: "legacy-excel" } : undefined;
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
  if (SPREADSHEET_ML.test(start)) return converted(spreadsheetMlSheets(decodeText(bytes, xmlEncoding(start))), "spreadsheetml");
  const legacyName = LEGACY_EXTENSIONS.has(extension);
  if ((legacyName && HTML_MARKUP.test(start)) || (HTML_EXTENSIONS.has(extension) && EXCEL_HTML.test(start))) {
    return converted([htmlSheet(decodeText(bytes, htmlCharset(start)))], "html");
  }
  if (legacyName) {
    const text = decodeText(bytes);
    const separator = separatorOf(text);
    if (separator) return converted([delimitedSheet(text, separator)], "delimited");
  }
  return undefined;
}
