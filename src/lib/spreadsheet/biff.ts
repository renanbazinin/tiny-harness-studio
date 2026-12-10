/**
 * A binary Excel workbook (`.xls`: BIFF records in an OLE container, as Excel 97–2003 and Excel
 * 5.0/95 save them) → its visible worksheets as rows, read by SheetJS. SheetJS is large, so it is
 * loaded with `import()` the first time such a file is added: the app's own bundle does not carry it.
 *
 * Cells come out as the `.xlsx` reader writes them: text as it is, numbers with up to 15
 * significant digits, a number with a date or time format as "2026-01-06", "2026-01-06 13:45" or
 * "13:45" (1904 dates too), a percent format as "5%", TRUE/FALSE, error codes ("#DIV/0!"), and the
 * cached result of a formula. Hidden sheets, chart sheets, macro sheets and dialog sheets are skipped.
 *
 * Excel 5.0/95 keeps text in the Windows code page its CODEPAGE record names. SheetJS without its
 * code page tables gives that text back one character per byte, so it is decoded here (Hebrew 1255,
 * Russian 1251, Arabic 1256…). Excel 97–2003 text is Unicode and needs nothing.
 */
import type { CellObject, ParsingOptions, WorkBook } from "xlsx";
import { importAppChunk } from "../appUpdate";
import type { Sheet } from "./layout";
import { formatKind, numberCell } from "./xlsx";

const READ_OPTIONS: ParsingOptions = {
  type: "array",
  dense: true,
  // Each number keeps its format code (`z`), which says whether it is a date; dates stay serial
  // numbers, read with the workbook's date system. No formatted text (`w`) and no formulas.
  cellNF: true,
  cellDates: false,
  cellText: false,
  cellFormula: false,
  // Keeps the OLE container on the workbook (`cfb`), for the BIFF version and the code page.
  bookFiles: true,
};

/** The error values of cells and formula results ([MS-XLS] 2.5.10 BErr). */
const ERRORS: Readonly<Record<number, string>> = {
  0x00: "#NULL!",
  0x07: "#DIV/0!",
  0x0f: "#VALUE!",
  0x17: "#REF!",
  0x1d: "#NAME?",
  0x24: "#NUM!",
  0x2a: "#N/A",
  0x2b: "#GETTING_DATA",
};

/** Code pages a CODEPAGE record names, other than "windows-125x", as `TextDecoder` labels. */
const CODE_PAGES: Readonly<Record<number, string>> = {
  367: "windows-1252", // US-ASCII
  866: "ibm866",
  874: "windows-874",
  932: "shift_jis",
  936: "gbk",
  949: "euc-kr",
  950: "big5",
  10000: "macintosh",
  10007: "x-mac-cyrillic",
  32768: "macintosh",
  32769: "windows-1252",
};

/** SheetJS's OLE reader (`XLSX.CFB`, untyped): `find` gives a stream of the container. */
type CfbReader = { find(container: unknown, path: string): { content?: ArrayLike<number> } | null | undefined };

/**
 * For an Excel 5.0/95 workbook (BIFF5: its stream starts with a BOF record of version 0x0500), a
 * decoder for the code page of its text: the CODEPAGE record's, Windows-1252 when there is none.
 * Undefined for Excel 97–2003 (Unicode text) and for a code page the browser cannot decode.
 */
function legacyTextDecoder(cfb: CfbReader, container: unknown): TextDecoder | undefined {
  if (!container) return undefined;
  // The stream SheetJS reads.
  const stream = (cfb.find(container, "/Workbook") ?? cfb.find(container, "/Book"))?.content;
  if (!stream) return undefined;
  const u16 = (at: number): number => (stream[at] ?? 0) | ((stream[at + 1] ?? 0) << 8);
  if (u16(0) !== 0x0809 || u16(4) !== 0x0500) return undefined;
  let codePage = 1252;
  for (let at = 0; at + 4 <= stream.length; at += 4 + u16(at + 2)) {
    const type = u16(at);
    if (type === 0x0042 && u16(at + 2) >= 2) {
      codePage = u16(at + 4);
      break;
    }
    if (type === 0x000a) break; // EOF: the end of the workbook globals
  }
  const label = CODE_PAGES[codePage] ?? (codePage >= 1250 && codePage <= 1258 ? `windows-${codePage}` : undefined);
  if (!label) return undefined;
  try {
    return new TextDecoder(label);
  } catch {
    return undefined; // a label this browser does not know
  }
}

function cellText(cell: CellObject, date1904: boolean, text: (value: string) => string): string {
  switch (cell.t) {
    case "s":
      return text(String(cell.v ?? ""));
    case "b":
      return cell.v ? "TRUE" : "FALSE";
    case "e":
      return ERRORS[Number(cell.v)] ?? "#N/A";
    case "n":
      return numberCell(String(cell.v), formatKind(String(cell.z ?? "General")), date1904);
    default:
      return cell.v === undefined || cell.v === null ? "" : String(cell.v);
  }
}

/**
 * The visible worksheets of a binary `.xls`, in workbook order. Undefined when SheetJS cannot read
 * it: password-protected (encrypted), damaged, or an OLE file with no workbook in it. Rejects only
 * when SheetJS itself cannot be loaded: offline, or the app was updated since the page opened
 * (`importAppChunk` then sets the flag behind the "Reload page" banner).
 */
export async function biffSheets(bytes: Uint8Array): Promise<Sheet[] | undefined> {
  const XLSX = await importAppChunk(() => import("xlsx"));
  let workbook: WorkBook & { cfb?: unknown };
  try {
    workbook = XLSX.read(bytes, READ_OPTIONS);
  } catch {
    return undefined;
  }
  if (workbook.SheetNames.length === 0) return undefined;
  const decoder = legacyTextDecoder(XLSX.CFB as CfbReader, workbook.cfb);
  const text = decoder ? (value: string): string => decoder.decode(Uint8Array.from(value, (c) => c.charCodeAt(0))) : (value: string): string => value;
  const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904);
  const sheets: Sheet[] = [];
  workbook.SheetNames.forEach((name, index) => {
    const sheet = workbook.Sheets[name];
    if (!sheet || workbook.Workbook?.Sheets?.[index]?.Hidden) return;
    const type: string | undefined = sheet["!type"];
    if (type && type !== "sheet") return; // a chart, macro or dialog sheet
    // Dense rows and cells: an empty row or cell is a hole.
    const rows = Array.from(sheet["!data"] ?? [], (row) => (row ? Array.from(row, (cell) => (cell ? cellText(cell, date1904, text) : "")) : []));
    sheets.push({ name: text(name), rows });
  });
  return sheets;
}
