/**
 * Spreadsheet exports read at upload time (src/lib/spreadsheet, src/lib/textDecoding.ts and
 * `uploadIngestInput`): the fixtures in test/fixtures/spreadsheets are one broker tax query
 * ("שאילתת מס", 22 rows, made-up companies and numbers) saved in every form a bank or broker hands
 * out: CSV (UTF-8 and Windows-1255), HTML named .xls (UTF-8 and Windows-1255), Excel 2003 XML,
 * .xlsx and binary .xls (the last two written by LibreOffice), and that binary .xls with a password
 * (tax-biff-password.xls). statement.csv (UTF-8 and Windows-1255) is a made-up bank statement
 * with a title, a period, a total row and a note; statement.xlsx is the same sheet saved by
 * LibreOffice. cell-types.xlsx, cell-types-biff.xls and cell-types-1904-biff.xls are one made-up
 * workbook (LibreOffice 24.2) with a cell of every kind, a hidden sheet and a second sheet; the
 * last one counts its dates from 1904. sections.xlsx and sections-biff.xls are three made-up cards
 * (LibreOffice 24.2), each under a merged caption of its own and a copy of the same header row;
 * statement-biff.xls is statement.xlsx saved again as Excel 97 by LibreOffice.
 * total-formatted-column.xlsx and total-merged-header.xlsx (LibreOffice) are a table under a
 * header with a blank corner and a total row, with a formatted empty column or a merged header
 * cell right of it.
 * total-formatted-column-biff.xls and total-merged-header-biff.xls are those two sheets saved
 * again as Excel 97 by LibreOffice.
 */
import { aggregateTable, ingestDocument, planDocuments, resolveBudget } from "keyhole-harness/files";
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { uploadIngestInput } from "../src/hooks/studioLogic";
import { biffSheets } from "../src/lib/spreadsheet/biff";
import { htmlSheet } from "../src/lib/spreadsheet/html";
import { delimitedLayout, delimitedSheet, readSpreadsheet, workbookText, type Sheet } from "../src/lib/spreadsheet";
import { amountOf, hasLayout, sheetBlocks } from "../src/lib/spreadsheet/layout";
import { decodeEntities } from "../src/lib/spreadsheet/markup";
import { columnIndex, formatKind, numberText, serialDate, xlsxSheets } from "../src/lib/spreadsheet/xlsx";
import { isoDateTime, spreadsheetMlSheets } from "../src/lib/spreadsheet/xml2003";
import { decodeText, decodeUploadText, looksLikeHebrew } from "../src/lib/textDecoding";

/** Node's fs, without Node's types in the project (as test/safe-areas.test.ts does). */
type Fs = {
  readFileSync(path: URL): Uint8Array;
  readFileSync(path: URL, encoding: "utf8"): string;
  readdirSync(path: URL, options: { encoding: "utf8"; recursive: true }): string[];
};
const { readFileSync, readdirSync } = (globalThis as unknown as { process: { getBuiltinModule(id: "node:fs"): Fs } }).process.getBuiltinModule("node:fs");

const FIXTURES = new URL("./fixtures/spreadsheets/", import.meta.url);
const bytesOf = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(name, FIXTURES)));
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

/** tax.csv as the converters write it (LF line ends; the fixture has CRLF). */
const TAX_CSV = readFileSync(new URL("tax.csv", FIXTURES), "utf8").replace(/\r\n/g, "\n");
/** The same table with its "06/01/26" dates as the dates they are (the .xlsx stores real dates). */
const TAX_CSV_ISO_DATES = TAX_CSV.replace(/(\d{2})\/(\d{2})\/(\d{2})/g, "20$3-$2-$1");

/** An `aggregate_table` request: over table `table` (the first when undefined), over the rows of one `section` only when given. */
const aggregate = (metrics: string[], table?: number, section?: string) => ({
  metrics,
  ...(table === undefined ? {} : { table }),
  ...(section === undefined ? {} : { filters: [{ column: "Section", op: "=" as const, value: section }] }),
});

async function converted(name: string, bytes = bytesOf(name)) {
  const result = await readSpreadsheet(name, bytes);
  if (result?.kind !== "converted") throw new Error(`${name} was not converted: ${JSON.stringify(result)}`);
  return result;
}

// ---------------------------------------------------------------------------
// A minimal ZIP writer (stored entries) for hand-made .xlsx packages
// ---------------------------------------------------------------------------

function zip(files: Record<string, string>): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBytes = utf8(name);
    const data = utf8(content);
    const local = new Uint8Array(30 + nameBytes.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(data, 30 + nameBytes.length);
    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const centralSize = centrals.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, centrals.length, true);
  ev.setUint16(10, centrals.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + centralSize + 22);
  let at = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** A workbook package: sheets as `<sheetData>` XML, plus shared strings and styles. */
function xlsx(options: {
  sheets: Array<{ name: string; data: string; state?: string; chart?: boolean }>;
  strings?: string[];
  styles?: string;
  date1904?: boolean;
}): Uint8Array {
  const files: Record<string, string> = {
    "_rels/.rels": `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<?xml version="1.0"?><workbook xmlns:r="${REL}">${options.date1904 ? '<workbookPr date1904="1"/>' : ""}<sheets>${options.sheets
      .map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}"${s.state ? ` state="${s.state}"` : ""} r:id="rId${i + 1}"/>`)
      .join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0"?><Relationships>${options.sheets
      .map((s, i) =>
        s.chart
          ? `<Relationship Id="rId${i + 1}" Type="${REL}/chartsheet" Target="chartsheets/sheet${i + 1}.xml"/>`
          : // An absolute target, as some writers use.
            `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="/xl/worksheets/sheet${i + 1}.xml"/>`,
      )
      .join("")}<Relationship Id="rS" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rT" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    "xl/sharedStrings.xml": `<sst>${(options.strings ?? []).map((s) => `<si>${s.startsWith("<") ? s : `<t>${s}</t>`}</si>`).join("")}</sst>`,
    "xl/styles.xml": options.styles ?? "<styleSheet/>",
  };
  options.sheets.forEach((s, i) => {
    files[s.chart ? `xl/chartsheets/sheet${i + 1}.xml` : `xl/worksheets/sheet${i + 1}.xml`] = `<worksheet><sheetData>${s.data}</sheetData></worksheet>`;
  });
  return zip(files);
}

// ---------------------------------------------------------------------------
// OLE containers for hand-made binary .xls files (SheetJS's own writers)
// ---------------------------------------------------------------------------

/** An OLE container holding the given streams. */
function ole(streams: Record<string, Uint8Array>): Uint8Array {
  const container = XLSX.CFB.utils.cfb_new();
  for (const [path, content] of Object.entries(streams)) XLSX.CFB.utils.cfb_add(container, path, content);
  return new Uint8Array(XLSX.CFB.write(container, { type: "array" }));
}

const latin1 = (text: string): number[] => Array.from(text, (c) => c.charCodeAt(0));
/** Hebrew letters and spaces in Windows-1255 (א…ת are 0xE0…0xFA). */
const windows1255 = (text: string): number[] => Array.from(text, (c) => (c === " " ? 0x20 : c.charCodeAt(0) - 0x5d0 + 0xe0));

/**
 * An Excel 5.0/95 workbook (BIFF5) whose text is Hebrew in Windows-1255. SheetJS writes BIFF5 text
 * as ASCII and its code page as 1252, so ASCII placeholders of the same length are swapped for the
 * Windows-1255 bytes, and the CODEPAGE record's 1252 for 1255, in its "Book" stream.
 */
function hebrewExcel95(): Uint8Array {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["XHEADERX", "Count"], ["XXVALUEXX", 3]]), "XNAMX");
  const container = XLSX.CFB.read(new Uint8Array(XLSX.write(book, { bookType: "biff5", type: "array" })), { type: "array" });
  const stream: Uint8Array = XLSX.CFB.find(container, "/Book").content;
  const swap = (from: readonly number[], to: readonly number[]): void => {
    const at = stream.findIndex((_, start) => from.every((byte, k) => stream[start + k] === byte));
    if (at < 0 || from.length !== to.length) throw new Error(`cannot swap ${from.join(" ")} in the Book stream`);
    stream.set(to, at);
  };
  swap(latin1("XHEADERX"), windows1255("שם החברה"));
  swap(latin1("XXVALUEXX"), windows1255("שלום עולם"));
  swap(latin1("XNAMX"), windows1255("דוחות"));
  swap([0x42, 0x00, 0x02, 0x00, 0xe4, 0x04], [0x42, 0x00, 0x02, 0x00, 0xe7, 0x04]); // 0x04E4 = 1252, 0x04E7 = 1255
  return new Uint8Array(XLSX.CFB.write(container, { type: "array" }));
}

// ---------------------------------------------------------------------------
// The fixtures
// ---------------------------------------------------------------------------

describe("spreadsheet exports (the tax query fixtures)", () => {
  it("reads an HTML table saved as .xls, in Windows-1255 and in UTF-8, as the same CSV", async () => {
    for (const name of ["tax-html-1255.xls", "tax-html-utf8.xls"]) {
      const result = await converted(name);
      expect(result, name).toMatchObject({ source: "html", format: "csv", sheets: 1, tables: 1 });
      expect(result.text, name).toBe(TAX_CSV);
    }
  });

  it("keeps the Hebrew of the Windows-1255 export (its <meta> charset), with no replacement characters", async () => {
    const { text } = await converted("tax-html-1255.xls");
    expect(text).not.toContain("\ufffd");
    expect(text.split("\n")[0]).toBe('אסמכתא,מס\' בורסה,תאריך ביצוע,"שם נ""ע"');
    expect(text).toContain("תעשיות דוגמה");
  });

  it("reads Excel 2003 XML as the same CSV", async () => {
    const result = await converted("tax-xml2003.xls");
    expect(result).toMatchObject({ source: "spreadsheetml", format: "csv" });
    expect(result.text).toBe(TAX_CSV);
  });

  it("reads an .xlsx (deflated) as the same CSV, its date cells as ISO dates", async () => {
    const result = await converted("tax.xlsx");
    expect(result).toMatchObject({ source: "xlsx", format: "csv", sheets: 1 });
    expect(result.text).toBe(TAX_CSV_ISO_DATES);
  });

  it("reads a binary Excel 97–2003 .xls (OLE, BIFF8) as the same CSV, its date cells as ISO dates", async () => {
    const result = await converted("tax-biff.xls");
    expect(result).toMatchObject({ source: "biff", format: "csv", sheets: 1, tables: 1 });
    expect(result.text).toBe(TAX_CSV_ISO_DATES);
  });

  it("names a binary .xls it cannot read (a password), and leaves other OLE files and a plain CSV alone", async () => {
    expect(await readSpreadsheet("tax-biff-password.xls", bytesOf("tax-biff-password.xls"))).toEqual({ kind: "legacy-excel" });
    expect(await uploadIngestInput("tax-biff-password.xls", "application/vnd.ms-excel", bytesOf("tax-biff-password.xls"))).toBe("legacy-excel");
    // The same OLE container under another name (a .doc) is no spreadsheet: binary, as before.
    expect(await readSpreadsheet("letter.doc", bytesOf("tax-biff.xls"))).toBeUndefined();
    expect(await uploadIngestInput("letter.doc", undefined, bytesOf("tax-biff.xls"))).toBe("unsupported");
    expect(await readSpreadsheet("tax.csv", bytesOf("tax.csv"))).toBeUndefined();
  });

  it("decodes a Windows-1255 CSV as Hebrew (UTF-8 would give replacement characters)", async () => {
    const bytes = bytesOf("tax-1255.csv");
    expect(new TextDecoder().decode(bytes)).toContain("\ufffd");
    expect(decodeUploadText(bytes)?.replace(/\r\n/g, "\n")).toBe(TAX_CSV);
    // A UTF-8 file is left to the harness.
    expect(decodeUploadText(bytesOf("tax.csv"))).toBeUndefined();
  });

  it("ingests every readable form as a CSV table that is sent whole to a 4K-context model", async () => {
    const budget = resolveBudget({ contextTokens: 4096 });
    const forms: Array<[string, string]> = [
      ["tax.csv", "text/csv"],
      ["tax-1255.csv", "text/csv"],
      ["tax-html-1255.xls", "application/vnd.ms-excel"],
      ["tax-html-utf8.xls", "application/vnd.ms-excel"],
      ["tax-xml2003.xls", "application/vnd.ms-excel"],
      ["tax.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
      ["tax-biff.xls", "application/vnd.ms-excel"],
    ];
    for (const [name, type] of forms) {
      const input = await uploadIngestInput(name, type, bytesOf(name));
      if (typeof input === "string") throw new Error(`${name}: ${input}`);
      const doc = await ingestDocument(input);
      expect(doc.meta.name, name).toBe(name);
      expect(doc.meta.format, name).toBe("csv");
      expect(doc.meta.csvProfile, name).toMatchObject({ rowCount: 22, columnCount: 4 });
      expect(doc.meta.csvProfile?.columns.map((c) => c.name), name).toEqual(["אסמכתא", "מס' בורסה", "תאריך ביצוע", 'שם נ"ע']);
      expect(doc.text, name).not.toContain("\ufffd");
      expect(doc.meta.estimatedTokens, name).toBeLessThan(budget.inlineTokens);
      const plan = planDocuments([doc], budget);
      expect(plan.inline.map((m) => m.name), name).toEqual([name]);
    }
  });
});

describe("binary .xls (SheetJS)", () => {
  /** cell-types-biff.xls: every kind of cell on "Summary", a hidden sheet, then "Second". */
  const CELL_TYPES = [
    "## Summary",
    "",
    "### Table 1",
    "",
    "| Item | Value |",
    "| --- | --- |",
    "| Plain number | 1234.5 |",
    "| Float sum | 0.3 |",
    "| Percent | 5% |",
    "| Date | 2026-01-06 |",
    "| Date and time | 2026-01-06 13:45 |",
    "| Time | 13:45 |",
    "| Boolean | TRUE |",
    "| Error | #DIV/0! |",
    "| Text formula | abcd |",
    "| Hebrew | שלום עולם |",
    "| Large | 123456789012346000 |",
    "| Currency | 1234.5 |",
    "| Negative | -42 |",
    "",
    "## Second",
    "",
    "### Table 2",
    "",
    "| Name | Count |",
    "| --- | --- |",
    "| alpha | 1 |",
    "| beta | 2 |",
    "",
  ].join("\n");

  it("writes each kind of cell as the .xlsx reader does, and skips the hidden sheet", async () => {
    const xls = await converted("cell-types-biff.xls");
    expect(xls).toMatchObject({ source: "biff", format: "markdown", sheets: 2, tables: 2 });
    expect(xls.text).toBe(CELL_TYPES);
    // The same workbook saved as .xlsx.
    expect((await converted("cell-types.xlsx")).text).toBe(CELL_TYPES);
  });

  it("reads the dates of a workbook that counts them from 1904", async () => {
    expect((await converted("cell-types-1904-biff.xls")).text).toBe(CELL_TYPES);
  });

  it("lays a sheet out as the same sheet saved as .xlsx: cards under one header become one CSV table with a Section column", async () => {
    const SECTIONS = [
      "Section,Date,Merchant,Amount",
      "Card ending 1234,2026-03-01,Cafe,4.5",
      "Card ending 1234,2026-03-02,Books,48",
      "Card ending 5678,2026-03-03,Fuel,68",
      "Card ending 9012,2026-03-04,Pharmacy,23.9",
      "Card ending 9012,2026-03-05,Electronics,1250",
      "",
    ].join("\n");
    expect(await converted("sections-biff.xls")).toEqual({ kind: "converted", source: "biff", format: "csv", sheets: 1, tables: 1, text: SECTIONS });
    expect(await converted("sections.xlsx")).toEqual({ kind: "converted", source: "xlsx", format: "csv", sheets: 1, tables: 1, text: SECTIONS });
    // One aggregate_table call reads every card; a Section filter reads one.
    const input = await uploadIngestInput("sections-biff.xls", "application/vnd.ms-excel", bytesOf("sections-biff.xls"));
    if (typeof input === "string") throw new Error(input);
    const doc = await ingestDocument(input);
    expect(doc.meta.format).toBe("csv");
    expect((await aggregateTable(doc, aggregate(["count", "sum:Amount"]))).groups[0]?.values).toEqual({ count: 5, "sum:Amount": 1394.4 });
    expect((await aggregateTable(doc, aggregate(["count", "sum:Amount"], undefined, "Card ending 9012"))).groups[0]?.values).toEqual({ count: 2, "sum:Amount": 1273.9 });
    // A title, a period, a total row and a note (statement.xlsx saved again as .xls): the same Markdown.
    const statement = await converted("statement-biff.xls");
    expect(statement).toMatchObject({ source: "biff", format: "markdown", sheets: 1, tables: 1 });
    expect(statement.text).toBe((await converted("statement.xlsx")).text);
  });

  it("keeps a total a line under its table as the same sheet saved as .xlsx does, with a formatted empty column or a merged header cell right of it", async () => {
    for (const name of ["total-formatted-column", "total-merged-header"]) {
      const xls = await converted(`${name}-biff.xls`);
      expect(xls, name).toMatchObject({ source: "biff", format: "markdown", sheets: 1, tables: 1 });
      expect(xls.text, name).toBe((await converted(`${name}.xlsx`)).text);
      expect(xls.text, name).toMatch(/\n\nTotal · all · Amount: 250\n$/);
      const input = await uploadIngestInput(`${name}-biff.xls`, "application/vnd.ms-excel", bytesOf(`${name}-biff.xls`));
      if (typeof input === "string") throw new Error(`${name}: ${input}`);
      const doc = await ingestDocument(input);
      expect((await aggregateTable(doc, aggregate(["count", "sum:Amount"]))).groups[0]?.values, name).toEqual({ count: 2, "sum:Amount": 250 });
    }
  });

  it("decodes Excel 5.0/95 text with the workbook's code page (Hebrew in Windows-1255)", async () => {
    expect(await biffSheets(hebrewExcel95())).toEqual([{ name: "דוחות", rows: [["שם החברה", "Count"], ["שלום עולם", "3"]] }]);
  });

  it("names a damaged .xls, or an OLE file with no workbook in it, as one it cannot read", async () => {
    const tax = bytesOf("tax-biff.xls");
    expect(await readSpreadsheet("cut.xls", tax.slice(0, 4096))).toEqual({ kind: "legacy-excel" });
    const blanked = tax.slice();
    blanked.fill(0, 1536, 4000); // the workbook stream's records: SheetJS finds no sheet
    expect(await readSpreadsheet("blanked.xls", blanked)).toEqual({ kind: "legacy-excel" });
    expect(await readSpreadsheet("letter.xls", ole({ "/WordDocument": new Uint8Array(600).fill(7) }))).toEqual({ kind: "legacy-excel" });
    // An .xlsx with a password is an OLE file too.
    expect(await readSpreadsheet("budget.xlsx", bytesOf("tax-biff-password.xls"))).toEqual({ kind: "legacy-excel" });
  });

  it("loads SheetJS with import() only, so the app's bundle does not carry it", () => {
    const SRC = new URL("../src/", import.meta.url);
    const files = readdirSync(SRC, { encoding: "utf8", recursive: true })
      .map((file) => file.replaceAll("\\", "/")) // Windows gives back-slashes
      .filter((file) => /\.tsx?$/.test(file));
    expect(files).toContain("lib/spreadsheet/biff.ts");
    for (const file of files) {
      const source = readFileSync(new URL(file, SRC), "utf8");
      // `import type … from "xlsx"` is erased; any other static import would bundle SheetJS.
      expect(source, file).not.toMatch(/^\s*(?:import(?!\s+type\b)|export)\b[^;]*?\bfrom\s*["']xlsx["']|^\s*import\s*["']xlsx["']/m);
    }
    expect(readFileSync(new URL("lib/spreadsheet/biff.ts", SRC), "utf8")).toContain('importAppChunk(() => import("xlsx"))');
  });
});

describe("a sheet with text around its table (statement.xlsx)", () => {
  it("keeps the title, the period, the total and the note as text, and the table as a Markdown table", async () => {
    const result = await converted("statement.xlsx");
    expect(result).toMatchObject({ source: "xlsx", format: "markdown", sheets: 1, tables: 1 });
    expect(result.text).toBe(
      [
        "פירוט תנועות בחשבון 12-345-678",
        "תקופה: 01/01/26 - 31/03/26",
        "",
        "| תאריך | תיאור | חובה | זכות | יתרה |",
        "| --- | --- | --- | --- | --- |",
        "| 2026-01-01 | משכורת |  | 12500 | 15000 |",
        "| 2026-01-05 | שכר דירה | 5200 |  | 9800 |",
        "| 2026-01-10 | סופר | 430.5 |  | 9369.5 |",
        "",
        'סה"כ · חובה: 5630.5 · זכות: 12500',
        "* הנתונים אינם מהווים אישור רשמי",
        "",
      ].join("\n"),
    );
  });

  it("lets aggregate_table sum the table without counting the total row twice", async () => {
    const input = await uploadIngestInput("statement.xlsx", undefined, bytesOf("statement.xlsx"));
    if (typeof input === "string") throw new Error(input);
    const doc = await ingestDocument(input);
    expect(doc.meta.format).toBe("markdown");
    const result = await aggregateTable(doc, { metrics: ["count", "sum:חובה", "sum:זכות"] });
    expect(result.columns).toEqual(["תאריך", "תיאור", "חובה", "זכות", "יתרה"]);
    expect(result.groups[0]?.values).toEqual({ count: 3, "sum:חובה": 5630.5, "sum:זכות": 12500 });
  });
});

// ---------------------------------------------------------------------------
// Layout: CSV for one clean table, Markdown for anything more
// ---------------------------------------------------------------------------

describe("workbookText", () => {
  const sheet = (rows: string[][], name = "Sheet1"): Sheet => ({ name, rows });

  /** aggregate_table's values for table `table` of one sheet as workbookText writes it. */
  async function sheetSums(rows: string[][], metrics: string[], table?: number, section?: string) {
    const { text, format } = workbookText([sheet(rows)]);
    const doc = await ingestDocument({ name: `sheet.${format === "csv" ? "csv" : "md"}`, text, format, mimeType: format === "csv" ? "text/csv" : "text/markdown" });
    return (await aggregateTable(doc, aggregate(metrics, table, section))).groups[0]?.values;
  }

  it("writes one clean table as RFC 4180 CSV, without spacer columns, continuing it across an empty row", () => {
    const result = workbookText([
      sheet([
        ["", "Name", "", "Amount", ""],
        ["", "Smith, J.", "", "1,200.00", ""],
        [],
        ["", ' Dana "D"\n Cohen ', "", "30", "", ""],
      ]),
    ]);
    expect(result).toEqual({ format: "csv", sheets: 1, tables: 1, text: 'Name,Amount\n"Smith, J.","1,200.00"\n"Dana ""D"" Cohen",30\n' });
  });

  it("writes the parts of a sheet under one header as one table, each row's caption in a Section column", async () => {
    const header = ["Date", "Merchant", "Amount"];
    // Two cards: each total a line under its card's caption.
    const cards = [["Card ending 1234"], header, ["01/03/26", "Cafe", "4.50"], ["02/03/26", "Books", "48.00"], ["Total", "", "52.50"], ["Card ending 5678"], header, ["03/03/26", "Fuel", "68.00"], ["Total", "", "68.00"]];
    expect(workbookText([sheet(cards)]).text).toBe(
      [
        "| Section | Date | Merchant | Amount |",
        "| --- | --- | --- | --- |",
        "| Card ending 1234 | 01/03/26 | Cafe | 4.50 |",
        "| Card ending 1234 | 02/03/26 | Books | 48.00 |",
        "| Card ending 5678 | 03/03/26 | Fuel | 68.00 |",
        "",
        "Card ending 1234",
        "Total · Amount: 52.50",
        "",
        "Card ending 5678",
        "Total · Amount: 68.00",
        "",
      ].join("\n"),
    );
    expect(await sheetSums(cards, ["count", "sum:Amount"])).toEqual({ count: 3, "sum:Amount": 120.5 });
    expect(await sheetSums(cards, ["count", "sum:Amount"], undefined, "Card ending 5678")).toEqual({ count: 1, "sum:Amount": 68 });
    // Captions and nothing else: one CSV table.
    expect(workbookText([sheet([["Income"], ["Date", "Amount"], ["01/03/26", "100"], ["Expenses"], ["Date", "Amount"], ["02/03/26", "40"]])])).toEqual({
      format: "csv",
      sheets: 1,
      tables: 1,
      text: "Section,Date,Amount\nIncome,01/03/26,100\nExpenses,02/03/26,40\n",
    });
    // A table with a column named Section: the captions go in "Part".
    expect(workbookText([sheet([["North"], ["Section", "Amount"], ["A", "1"], ["South"], ["Section", "Amount"], ["B", "2"]])]).text).toBe("Part,Section,Amount\nNorth,A,1\nSouth,B,2\n");
    // A caption that repeats: tables of their own, as a column could not tell the parts apart.
    expect(workbookText([sheet([["Domestic"], header, ["01/03/26", "Cafe", "4.50"], ["Domestic"], header, ["03/03/26", "Fuel", "68.00"]])]).tables).toBe(2);
    // Each sheet on its own: the same header on two sheets is a table on each.
    expect(workbookText([{ name: "March", rows: [header, ["01/03/26", "Cafe", "4.50"]] }, { name: "April", rows: [header, ["03/04/26", "Fuel", "68.00"]] }]).tables).toBe(2);
  });

  it("reads a heading between empty rows as its part's caption, and keeps a grand total or the next table's title out of the last part's lines", async () => {
    const header = ["Date", "Merchant", "Amount"];
    // A heading, an empty row, its table: as htmlSheet writes <h3>Card ending 1234</h3><table>, or a sheet laid out by hand.
    const classes = [["Class A"], [], ["Student", "Grade"], ["Dana", "90"], ["Omer", "80"], [], ["Class B"], [], ["Student", "Grade"], ["Noa", "70"], ["Tal", "60"]];
    expect(workbookText([sheet(classes)]).text).toBe("Section,Student,Grade\nClass A,Dana,90\nClass A,Omer,80\nClass B,Noa,70\nClass B,Tal,60\n");
    expect(await sheetSums(classes, ["count", "avg:Grade"], undefined, "Class A")).toEqual({ count: 2, "avg:Grade": 85 });
    const budget = [["January"], [], ["Item", "Amount"], ["Rent", "1,000.00"], ["Food", "400.00"], ["Total", "1,400.00"], [], ["February"], [], ["Item", "Amount"], ["Rent", "1,000.00"], ["Food", "350.00"], ["Total", "1,350.00"]];
    expect(workbookText([sheet(budget)]).text).toContain("| February | Food | 350.00 |\n\nJanuary\nTotal · Amount: 1,400.00\n\nFebruary\nTotal · Amount: 1,350.00\n");
    expect(await sheetSums(budget, ["sum:Amount"], undefined, "February")).toEqual({ "sum:Amount": 1350 });
    // The grand total under the last card stands alone, as the cards above had no lines of their own.
    const cards = [["Card ending 1234"], header, ["01/03/26", "Cafe", "4.50"], ["Card ending 5678"], header, ["03/03/26", "Fuel", "68.00"]];
    expect(workbookText([sheet([...cards, [], ["Total", "", "72.50"]])]).text).toMatch(/\| Card ending 5678 \| 03\/03\/26 \| Fuel \| 68\.00 \|\n\nTotal · Amount: 72\.50\n$/);
    // With a total under each card, only the last card's own total goes under its caption.
    const totals = [["Card ending 1234"], header, ["01/03/26", "Cafe", "4.50"], ["Total", "", "4.50"], ["Card ending 5678"], header, ["03/03/26", "Fuel", "68.00"], ["Total", "", "68.00"], ["Grand total", "", "72.50"]];
    expect(workbookText([sheet(totals)]).text).toMatch(/\nCard ending 5678\nTotal · Amount: 68\.00\n\nGrand total · Amount: 72\.50\n$/);
    // The title of the next table is that table's, not the last card's.
    const payments = workbookText([sheet([...cards, [], ["Payments received"], ["Date", "Method", "Paid"], ["05/03/26", "Transfer", "100.00"]])]).text;
    expect(payments).toContain("| Card ending 5678 | 03/03/26 | Fuel | 68.00 |\n\nPayments received\n\n### Table 2\n");
    // Headings between empty rows that cannot label every part (the same page header over each page) head nothing: the pages join.
    const pageHeader = ["Example Bank - Account statement"];
    const pages = [pageHeader, [], header, ["01/03/26", "Cafe", "4.50"], ["02/03/26", "Books", "48.00"], [], pageHeader, [], header, ["03/03/26", "Fuel", "68.00"], [], pageHeader, [], header, ["05/03/26", "Rent", "1,000.00"]];
    expect(workbookText([sheet(pages)])).toMatchObject({ format: "markdown", tables: 1 });
    expect(await sheetSums(pages, ["count", "sum:Amount"])).toEqual({ count: 4, "sum:Amount": 1120.5 });
  });

  it("reads a total under a header with a blank corner the same when empty cells stand right of the table", async () => {
    // As an .xlsx writes a formatted empty cell or a merged header cell ("") right of the table, and a CSV a trailing comma or space.
    const pad = (rows: string[][], cells: Record<number, string[]>): string[][] => rows.map((row, at) => [...row, ...(cells[at] ?? [])]);
    const cases: Array<{ rows: string[][]; metric: string; values: Record<string, number>; pads: Array<Record<number, string[]>> }> = [
      {
        rows: [["", "", "Amount"], ["North", "retail", "100"], ["South", "online", "150"], ["Total", "all", "250"]],
        metric: "sum:Amount",
        values: { count: 2, "sum:Amount": 250 },
        pads: [{ 0: [""] }, { 3: [""] }, { 1: [""] }, { 0: ["", ""], 1: [""], 2: [""], 3: [""] }, { 0: [" "] }, { 3: ["\u00a0"] }],
      },
      {
        rows: [["", "", "Amount"], ["North", "retail", "100"], ["South", "online", "150"], ["East", "retail", "30"], ["West", "online", "20"], ["Total", "all", "300"]],
        metric: "sum:Amount",
        values: { count: 4, "sum:Amount": 300 },
        pads: [{ 0: [""] }],
      },
      // A spacer column first.
      {
        rows: [["", "", "", "Amount"], ["", "North", "retail", "100"], ["", "South", "online", "150"], ["", "Total", "all", "250"]],
        metric: "sum:Amount",
        values: { count: 2, "sum:Amount": 250 },
        pads: [{ 0: [""] }],
      },
      {
        rows: [["", "", "סכום"], ["צפון", "קמעונאי", "100"], ["דרום", "מקוון", "150"], ['סה"כ', "הכל", "250"]],
        metric: "sum:סכום",
        values: { count: 2, "sum:סכום": 250 },
        pads: [{ 0: [""] }],
      },
      {
        rows: [["", "", "סכום"], ["צפון", "קמעונאי", "100"], ["דרום", "מקוון", "150"], ["סה״כ", "הכל", "250"]],
        metric: "sum:סכום",
        values: { count: 2, "sum:סכום": 250 },
        pads: [{ 3: [""] }],
      },
      // Headers that never had a blank corner to lose: the same either way.
      {
        rows: [["Region", "Channel", "Amount"], ["North", "retail", "100"], ["South", "online", "150"], ["Total", "all", "250"]],
        metric: "sum:Amount",
        values: { count: 2, "sum:Amount": 250 },
        pads: [{ 0: [""] }],
      },
      {
        rows: [["", "Channel", "Amount"], ["North", "retail", "100"], ["South", "online", "150"], ["Total", "all", "250"]],
        metric: "sum:Amount",
        values: { count: 2, "sum:Amount": 250 },
        pads: [{ 0: [""] }],
      },
      {
        rows: [["", "Amount"], ["North", "100"], ["South", "150"], ["Total", "250"]],
        metric: "sum:Amount",
        values: { count: 2, "sum:Amount": 250 },
        pads: [{ 0: [""] }],
      },
    ];
    for (const { rows, metric, values, pads } of cases) {
      const expected = workbookText([sheet(rows)]).text;
      expect(expected).toMatch(/\n\n(Total|סה"כ|סה״כ) · .*: (250|300)\n$/);
      expect(await sheetSums(rows, ["count", metric])).toEqual(values);
      for (const cells of pads) {
        const padded = pad(rows, cells);
        expect(workbookText([sheet(padded)]).text, JSON.stringify(padded)).toBe(expected);
        expect(await sheetSums(padded, ["count", metric]), JSON.stringify(padded)).toEqual(values);
      }
    }
  });

  it("reads a sheet of one column as one table, its first cell the header", async () => {
    const emails = [["Email"], ["dana@example.com"], [], ["omer@example.com"], ["noa@example.com"]];
    expect(workbookText([sheet(emails)])).toEqual({ format: "csv", sheets: 1, tables: 1, text: "Email\ndana@example.com\nomer@example.com\nnoa@example.com\n" });
    expect(await sheetSums(emails, ["count"])).toEqual({ count: 3 });
    expect(workbookText([sheet([["", "Guests"], ["", " Dana "], ["", "Omer"]])]).text).toBe("Guests\nDana\nOmer\n");
    // One cell alone is a text line.
    expect(workbookText([sheet([["Only a note"]])])).toMatchObject({ format: "markdown", tables: 0 });
    // A read-me sheet before the data stays text, so that table 1 is the data.
    const readMe = { name: "Read me", rows: [["Family budget 2026"], [], ["Enter each expense on the Expenses sheet."], ["Amounts are in ILS."]] };
    const expenses = { name: "Expenses", rows: [["Date", "Item", "Amount"], ["01/03/2026", "Groceries", "320.50"], ["02/03/2026", "Fuel", "250.00"]] };
    expect(workbookText([readMe, expenses])).toMatchObject({ format: "markdown", tables: 1 });
    expect(workbookText([readMe, expenses]).text).toContain("## Read me\n\nFamily budget 2026\n\nEnter each expense on the Expenses sheet.\nAmounts are in ILS.\n");
  });

  it("reads balances and a lone total under a table as text, the total naming its columns", () => {
    expect(
      sheetBlocks([
        ["Date", "Description", "Debit", "Credit"],
        ["01/01/26", "Salary", "", "12,500.00"],
        ["05/01/26", "Rent", "5,200.00", ""],
        [],
        ["Total", "", "5,200.00", "12,500.00"],
        [],
        ["Opening balance", "2,500.00"],
        ["Closing balance", "9,800.00"],
      ]),
    ).toEqual([
      { kind: "table", rows: [["Date", "Description", "Debit", "Credit"], ["01/01/26", "Salary", "", "12,500.00"], ["05/01/26", "Rent", "5,200.00", ""]] },
      { kind: "text", lines: ["Total · Debit: 5,200.00 · Credit: 12,500.00"] },
      { kind: "text", lines: ["Opening balance · 2,500.00", "Closing balance · 9,800.00"] },
    ]);
  });

  it("cuts a credit-card export into one table per section, numbered for aggregate_table", () => {
    const result = workbookText([
      sheet([
        ["עסקאות בארץ"],
        ["תאריך", "בית עסק", "סכום"],
        ["01/02/26", "סופר", "120.00"],
        ["03/02/26", "דלק", "250.00"],
        ["עסקאות בחו״ל"],
        ["תאריך", "בית עסק", "סכום", "מטבע"],
        ["05/02/26", "AMAZON", "30.00", "USD"],
        ["06/02/26", "APPLE", "9.90", "USD"],
      ]),
    ]);
    expect(result.format).toBe("markdown");
    expect(result.tables).toBe(2);
    expect(result.text).toBe(
      [
        "עסקאות בארץ",
        "",
        "### Table 1",
        "",
        "| תאריך | בית עסק | סכום |",
        "| --- | --- | --- |",
        "| 01/02/26 | סופר | 120.00 |",
        "| 03/02/26 | דלק | 250.00 |",
        "",
        "עסקאות בחו״ל",
        "",
        "### Table 2",
        "",
        "| תאריך | בית עסק | סכום | מטבע |",
        "| --- | --- | --- | --- |",
        "| 05/02/26 | AMAZON | 30.00 | USD |",
        "| 06/02/26 | APPLE | 9.90 | USD |",
        "",
      ].join("\n"),
    );
  });

  it("gives each sheet a heading when there are several, and skips empty ones", () => {
    const result = workbookText([
      sheet([["a", "b"], ["1", "2"]], "Data"),
      sheet([], "Empty"),
      sheet([["Notes about the data"]], "Read me"),
    ]);
    expect(result).toMatchObject({ format: "markdown", sheets: 2, tables: 1 });
    expect(result.text).toBe("## Data\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n## Read me\n\nNotes about the data\n");
  });

  it("escapes pipes in cells and text lines that would read as Markdown structure", () => {
    const result = workbookText([sheet([["# 1 title"], ["| not a table |"], [], ["a|b", "c"], ["1", "2"]])]);
    expect(result.text).toBe("\\# 1 title\n\\| not a table |\n\n| a\\|b | c |\n| --- | --- |\n| 1 | 2 |\n");
  });

  it("reads a lone row, label rows and a total row as text", () => {
    expect(sheetBlocks([["Account:", "12-345"], ["Owner:", "Dana"], [], ["Only", "one", "row"]])).toEqual([
      { kind: "text", lines: ["Account: 12-345", "Owner: Dana"] },
      { kind: "text", lines: ["Only · one · row"] },
    ]);
    expect(
      sheetBlocks([
        ["Item", "Qty", "Price"],
        ["Pen", "2", "3.50"],
        ["Total", "", "7.00"],
      ]),
    ).toEqual([
      { kind: "table", rows: [["Item", "Qty", "Price"], ["Pen", "2", "3.50"]] },
      { kind: "text", lines: ["Total · Price: 7.00"] },
    ]);
  });

  it("goes on with the table above after an empty row, unless the next rows are a different table", () => {
    // A copy of the header (a page break) is dropped; a text table goes on across a blank row.
    expect(sheetBlocks([["Name", "City"], ["Dana", "Haifa"], [], ["Name", "City"], ["Omer", "Eilat"], [], ["Noa", "Akko"]])).toEqual([
      { kind: "table", rows: [["Name", "City"], ["Dana", "Haifa"], ["Omer", "Eilat"], ["Noa", "Akko"]] },
    ]);
    // Words where the table above holds numbers: the header of a new table.
    expect(
      sheetBlocks([
        ["Category", "Count", "Total"],
        ["Food", "12", "830.00"],
        ["Fuel", "3", "610.00"],
        [],
        ["Date", "Description", "Amount"],
        ["01/02/26", "Super", "120.00"],
      ]),
    ).toEqual([
      { kind: "table", rows: [["Category", "Count", "Total"], ["Food", "12", "830.00"], ["Fuel", "3", "610.00"]] },
      { kind: "table", rows: [["Date", "Description", "Amount"], ["01/02/26", "Super", "120.00"]] },
    ]);
    // After a note under the table, only rows like its rows go on with it: a heading of years over
    // numbers, or a row of words over rows of words, heads a table of its own.
    expect(workbookText([sheet([["Report"], ["Item", "Units", "Price"], ["Pens", "100", "3.50"], ["Pads", "50", "4.00"], ["Prices include VAT"], [], ["Region", "2025", "2026"], ["North", "80", "90"]])]).text).toContain(
      "Prices include VAT\n\n### Table 2\n\n| Region | 2025 | 2026 |\n| --- | --- | --- |\n| North | 80 | 90 |\n",
    );
    const team = [["Team"], ["Name", "Role", "City"], ["Dana", "Lead", "Haifa"], ["Omer", "Dev", "Eilat"], ["Updated weekly by HR"], [], ["Region", "Manager", "Office"], ["North", "Noa", "Akko"], ["South", "Lior", "Eilat"]];
    expect(workbookText([sheet(team)]).text).toContain("Updated weekly by HR\n\n### Table 2\n\n| Region | Manager | Office |\n| --- | --- | --- |\n| North | Noa | Akko |\n");
  });

  it("starts a new table after an empty row when its header has numbers under it", () => {
    // One row above is too few to say what its columns hold; the rows under the header say it.
    expect(
      sheetBlocks([["Category", "Count", "Total"], ["Food", "12", "830.00"], [], ["Date", "Description", "Amount"], ["01/02/26", "Super", "120.00"]]),
    ).toEqual([
      { kind: "table", rows: [["Category", "Count", "Total"], ["Food", "12", "830.00"]] },
      { kind: "table", rows: [["Date", "Description", "Amount"], ["01/02/26", "Super", "120.00"]] },
    ]);
  });

  it("splits sections only at a header that repeats the table's or has numbers under it", () => {
    const office = (name: string, rows: string[][]): string[][] => [[name], ["Name", "Role"], ...rows];
    expect(sheetBlocks([...office("Haifa office", [["Dana", "Manager"], ["Omer", "Clerk"]]), ...office("Eilat office", [["Noa", "Manager"], ["Lior", "Clerk"]])])).toEqual([
      { kind: "text", lines: ["Haifa office"] },
      { kind: "table", rows: [["Name", "Role"], ["Dana", "Manager"], ["Omer", "Clerk"]] },
      { kind: "text", lines: ["Eilat office"] },
      { kind: "table", rows: [["Name", "Role"], ["Noa", "Manager"], ["Lior", "Clerk"]] },
    ]);
    // A contact with only a name, then more contacts: rows of the table, not a caption.
    const contacts = [["Name", "City", "Notes"], ["Dana", "Haifa", ""], ["Omer", "", ""], ["Noa", "Akko", "friend"], ["Lior", "Eilat", ""]];
    expect(sheetBlocks([["Contacts"], ...contacts])).toEqual([
      { kind: "text", lines: ["Contacts"] },
      { kind: "table", rows: contacts },
    ]);
  });

  it("reads totals under a table as text, whatever follows them", () => {
    const table = [["Date", "Description", "Debit", "Credit"], ["01/03/26", "Salary", "", "12,500.00"], ["05/03/26", "Rent", "5,200.00", ""]];
    const rows = table.slice(0, 3);
    // After an empty row: a total and a note, two totals, a total and a balance.
    expect(sheetBlocks([...table, [], ["Total", "", "5,200.00", "12,500.00"], ["* Not an official document"]])).toEqual([
      { kind: "table", rows },
      { kind: "text", lines: ["Total · Debit: 5,200.00 · Credit: 12,500.00", "* Not an official document"] },
    ]);
    // Balances after an empty row, each a label and an amount: text lines, not rows to sum.
    expect(sheetBlocks([["Statement"], ...table, [], ["Opening balance", "", "1,000.00"], ["Closing balance", "", "", "8,300.00"]])).toEqual([
      { kind: "text", lines: ["Statement"] },
      { kind: "table", rows },
      { kind: "text", lines: ["Opening balance · 1,000.00", "Closing balance · 8,300.00"] },
    ]);
    expect(sheetBlocks([...table, [], ["Total debits", "", "5,200.00"], ["Total credits", "", "", "12,500.00"], ["Closing balance", "", "", "9,800.00"]])).toEqual([
      { kind: "table", rows },
      { kind: "text", lines: ["Total debits · Debit: 5,200.00", "Total credits · Credit: 12,500.00", "Closing balance · 9,800.00"] },
    ]);
    // With no title and no empty row: a total, then a note or a "label:" row.
    for (const note of [["Generated 31/03/26"], ["Closing balance:", "9,800.00"]]) {
      expect(sheetBlocks([...table, ["Total", "", "5,200.00", "12,500.00"], note])).toEqual([
        { kind: "table", rows },
        { kind: "text", lines: ["Total · Debit: 5,200.00 · Credit: 12,500.00", note.join(" ")] },
      ]);
    }
    // More rows after a subtotal: a table of their own under a copy of the header, so the subtotal stays under its rows.
    expect(sheetBlocks([...table, [], ["Total January", "", "5,200.00", "12,500.00"], ["02/03/26", "Super", "430.50", ""]])).toEqual([
      { kind: "table", rows },
      { kind: "text", lines: ["Total January · Debit: 5,200.00 · Credit: 12,500.00"] },
      { kind: "table", rows: [table[0], ["02/03/26", "Super", "430.50", ""]] },
    ]);
  });

  it("keeps a data row named after a total word in its table", () => {
    const agenda = [["סדר יום"], ["נושא", "מציג", "שעה"], ["פתיחה", "דנה", "10:00"], ["תקציב", "עומר", "10:05"], ["סיכום", "דנה", "10:40"]];
    expect(sheetBlocks(agenda)).toEqual([
      { kind: "text", lines: ["סדר יום"] },
      { kind: "table", rows: agenda.slice(1) },
    ]);
    const purchases = [["Merchant", "Category", "Amount"], ["Cafe", "Food", "4.50"], ["Total Wine", "Groceries", "45.00"]];
    expect(hasLayout(purchases)).toBe(false);
    expect(sheetBlocks(purchases)).toEqual([{ kind: "table", rows: purchases }]);
    // A total with a currency column after an empty cell is still a total.
    expect(sheetBlocks([["Item", "Qty", "Amount", "Currency"], ["Pen", "2", "3.50", "ILS"], ["Total", "", "3.50", "ILS"]])).toEqual([
      { kind: "table", rows: [["Item", "Qty", "Amount", "Currency"], ["Pen", "2", "3.50", "ILS"]] },
      { kind: "text", lines: ["Total · Amount: 3.50 · Currency: ILS"] },
    ]);
  });

  it("splits a section under a total row when its header has words where the table holds numbers", () => {
    const rows = [["Expense report"], ["Date", "Description", "Amount"], ["2026-01-05", "Taxi", "45"], ["2026-01-07", "Hotel", "450"], ["Total", "", "495"], ["Approvals"], ["Approver", "Role", "Status"], ["Dana", "Manager", "Approved"], ["Omer", "Finance", "Pending"]];
    expect(sheetBlocks(rows)).toEqual([
      { kind: "text", lines: ["Expense report"] },
      { kind: "table", rows: rows.slice(1, 4) },
      { kind: "text", lines: ["Total · Amount: 495", "Approvals"] },
      { kind: "table", rows: rows.slice(6) },
    ]);
  });

  it("tells each section by its own rows, and splits at labels and values too", () => {
    const rows = [
      ["Card statement 1234"],
      ["Date", "Description", "Amount"],
      ["2026-02-01", "Super", "120"],
      ["2026-02-03", "Fuel", "250"],
      ["Foreign transactions"],
      ["Date", "Merchant", "Amount", "Currency"],
      ["2026-02-05", "AMAZON", "30", "USD"],
      ["Card:", "5678"],
      ["Merchant", "Card", "Status", "Amount"],
      ["Super", "5678", "Pending", "45"],
      ["Fuel", "5678", "Pending", "80"],
      ["Pharmacy", "5678", "Pending", "12"],
    ];
    expect(sheetBlocks(rows)).toEqual([
      { kind: "text", lines: ["Card statement 1234"] },
      { kind: "table", rows: rows.slice(1, 4) },
      { kind: "text", lines: ["Foreign transactions"] },
      { kind: "table", rows: rows.slice(5, 7) },
      { kind: "text", lines: ["Card: 5678"] },
      { kind: "table", rows: rows.slice(8) },
    ]);
  });

  it("starts a new table at a header with the same years or signs and other words", () => {
    const income = [["Income", "2025", "2026"], ["Sales", "120,000", "135,000"]];
    const expenses = [["Expenses", "2025", "2026"], ["Rent", "60,000", "62,400"]];
    expect(sheetBlocks([["Annual report"], [], ...income, [], ...expenses])).toEqual([
      { kind: "text", lines: ["Annual report"] },
      { kind: "table", rows: income },
      { kind: "table", rows: expenses },
    ]);
    const brands = [["Brand", "Units", "%"], ["Alpha", "120", "60%"]];
    expect(sheetBlocks([["Market share"], ...brands, ["By region"], ["Region", "Units", "%"], ["North", "150", "75%"], ["South", "50", "25%"]])).toEqual([
      { kind: "text", lines: ["Market share"] },
      { kind: "table", rows: brands },
      { kind: "text", lines: ["By region"] },
      { kind: "table", rows: [["Region", "Units", "%"], ["North", "150", "75%"], ["South", "50", "25%"]] },
    ]);
  });

  it("gives rows under a caption a copy of the header above, and keeps a sparse row in its table", () => {
    const header = ["Date", "Description", "Amount"];
    expect(sheetBlocks([["Transactions"], header, ["01/01/26", "Salary", "12,500.00"], [], ["February"], ["01/02/26", "Salary", "12,500.00"], ["05/02/26", "Rent", "-5,200.00"]])).toEqual([
      { kind: "text", lines: ["Transactions"] },
      { kind: "table", rows: [header, ["01/01/26", "Salary", "12,500.00"]] },
      { kind: "text", lines: ["February"] },
      { kind: "table", rows: [header, ["01/02/26", "Salary", "12,500.00"], ["05/02/26", "Rent", "-5,200.00"]] },
    ]);
    // A balance brought forward, and an order with only a customer, after an empty row.
    const statement = [["Date", "Description", "Debit", "Balance"], ["01/03/26", "Salary", "", "13,500.00"]];
    expect(sheetBlocks([["Statement"], ...statement, [], ["", "Balance brought forward", "", "13,500.00"], ["10/03/26", "Super", "430.50", "13,069.50"]])).toEqual([
      { kind: "text", lines: ["Statement"] },
      { kind: "table", rows: [...statement, ["", "Balance brought forward", "", "13,500.00"], ["10/03/26", "Super", "430.50", "13,069.50"]] },
    ]);
    const orders = [["Order", "Customer", "Item", "Qty"], ["1001", "Dana", "Pen", "2"], ["1002", "Omer", "Pad", "1"]];
    expect(sheetBlocks([["Orders"], ...orders, ["", "", "", ""], ["1003", "Noa"], ["1004", "Lior", "Ink", "3"]])).toEqual([
      { kind: "text", lines: ["Orders"] },
      { kind: "table", rows: [...orders, ["1003", "Noa", "", ""], ["1004", "Lior", "Ink", "3"]] },
    ]);
  });

  it("reads a header with a blank corner (an index column, a pivot) as a header, not a title", () => {
    const series = [["", "temp_c"], ["2026-01-01", "14.2"], ["2026-01-02", ""], ["2026-01-03", "15.0"]];
    expect(hasLayout(series)).toBe(false);
    expect(workbookText([sheet(series)])).toEqual({ format: "csv", sheets: 1, tables: 1, text: ",temp_c\n2026-01-01,14.2\n2026-01-02,\n2026-01-03,15.0\n" });
    const pivot = [["", "Sessions"], ["Organic", "120"], ["Direct", ""], ["Referral", "40"], ["Grand Total", "160"]];
    expect(sheetBlocks(pivot)).toEqual([
      { kind: "table", rows: pivot.slice(0, 4) },
      { kind: "text", lines: ["Grand Total · Sessions: 160"] },
    ]);
    // A title in the last column, above a header with numbers under it, is still a title.
    expect(sheetBlocks([["", "", "Report"], ["Date", "Item", "Amount"], ["01/03/26", "Pen", "3"]])).toEqual([
      { kind: "text", lines: ["Report"] },
      { kind: "table", rows: [["Date", "Item", "Amount"], ["01/03/26", "Pen", "3"]] },
    ]);
  });

  it("tells a title in the last column from a header with a blank corner", () => {
    // Over a row of words with more than one column of values: a title.
    expect(workbookText([sheet([["", "", "Phone list"], ["Name", "City", "Phone"], ["Dana", "Haifa", "050-1111111"], ["Omer", "Eilat", "052-2222222"]])]).text).toBe(
      "Phone list\n\n| Name | City | Phone |\n| --- | --- | --- |\n| Dana | Haifa | 050-1111111 |\n| Omer | Eilat | 052-2222222 |\n",
    );
    // Below a table: a caption, whatever its column.
    expect(workbookText([sheet([["Name", "Role"], ["Dana", "Manager"], ["Omer", "Clerk"], [], ["", "Vendors"], ["Company", "Contact"], ["Acme Ltd", "Noa"], ["Globex", "Lior"]])]).text).toContain(
      "Vendors\n\n### Table 2\n\n| Company | Contact |\n| --- | --- |\n| Acme Ltd | Noa |",
    );
    // In two columns, over a header with phone numbers, emails or links under it: a title too.
    expect(workbookText([sheet([["", "Phone list"], ["Name", "Phone"], ["Dana", "050-1111111"], ["Omer", "052-2222222"]])]).text).toBe(
      "Phone list\n\n| Name | Phone |\n| --- | --- |\n| Dana | 050-1111111 |\n| Omer | 052-2222222 |\n",
    );
    expect(workbookText([sheet([["", "Mailing list"], ["Name", "Email"], ["Dana", "dana@example.com"], ["Omer", "omer@example.com"]])]).text).toContain("Mailing list\n\n| Name | Email |");
    // Over names and phone numbers themselves: a header with a blank corner.
    expect(workbookText([sheet([["", "Phone"], ["Dana", "050-1111111"], ["Omer", "052-2222222"]])])).toMatchObject({ format: "csv", text: ",Phone\nDana,050-1111111\nOmer,052-2222222\n" });
    // Over a header of three columns or more, whatever is under it: a title.
    expect(workbookText([sheet([["", "", "Staff"], ["Name", "City", "Role"], ["Dana", "Haifa", "Manager"], ["Omer", "Eilat", "Clerk"]])]).text).toBe(
      "Staff\n\n| Name | City | Role |\n| --- | --- | --- |\n| Dana | Haifa | Manager |\n| Omer | Eilat | Clerk |\n",
    );
  });

  it("reads a header alone before an empty row as the header of the contacts after it", () => {
    expect(workbookText([sheet([["Name", "Phone"], [], ["Dana", "050-1111111"], ["Omer", "052-2222222"]])])).toMatchObject({ format: "csv", text: "Name,Phone\nDana,050-1111111\nOmer,052-2222222\n" });
    expect(workbookText([sheet([["Site", "URL"], [], ["Example", "https://example.com"], ["Sample", "https://example.org"]])]).format).toBe("csv");
  });

  it("reads a total row whose values carry a unit, a count, a currency or a placeholder", () => {
    const text = (rows: string[][]): string => workbookText([sheet(rows)]).text;
    // A unit every row has ("ILS"), as at the bank; a count; a dash for zero; an amount with its currency.
    expect(text([["Petty cash"], ["Item", "Amount", "Currency"], ["Pens", "3.50", "ILS"], ["Paper", "7.00", "ILS"], ["Total", "10.50", "ILS"]])).toBe(
      "Petty cash\n\n| Item | Amount | Currency |\n| --- | --- | --- |\n| Pens | 3.50 | ILS |\n| Paper | 7.00 | ILS |\n\nTotal · Amount: 10.50 · Currency: ILS\n",
    );
    expect(text([["Item", "Count", "Amount"], ["Pens", "1 item", "3.50"], ["Pads", "2 items", "39.00"], ["Total", "3 items", "42.50"]])).toContain("\n\nTotal · Count: 3 items · Amount: 42.50\n");
    expect(text([["Expenses 2026"], ["Category", "Jan", "Feb", "Mar"], ["Rent", "5,200.00", "5,200.00", "-"], ["Gifts", "-", "300.00", "-"], ["Total", "5,200.00", "5,500.00", "-"]])).toContain(
      "\n\nTotal · Jan: 5,200.00 · Feb: 5,500.00 · Mar: -\n",
    );
    expect(text([["Card 1234"], ["Date", "Description", "Amount"], ["01/03/26", "Refund", "₪ -12.50"], ["02/03/26", "Fee", "₪ -48.00"], ["Total", "", "₪ -60.50"]])).toContain("\n\nTotal · Amount: ₪ -60.50\n");
    // The label in the second column, as the bank writes it.
    expect(text([["Statement 12-345-678"], ["Date", "Description", "Amount", "Currency"], ["01/03/26", "Coffee", "12.50", "ILS"], ["02/03/26", "Taxi", "48.00", "ILS"], ["", "Total", "60.50", "ILS"]])).toContain(
      "\n\nTotal · Amount: 60.50 · Currency: ILS\n",
    );
    // More spellings: two apostrophes for a gershayim, an alif maqsura.
    expect(text([["דף חשבון"], ["תאריך", "תיאור", "חובה"], ["01/03/26", "שכירות", "5,200.00"], ["02/03/26", "סופר", "430.50"], ["סה''כ", "", "5,630.50"]])).toContain("\n\nסה''כ · חובה: 5,630.50\n");
    expect(text([["Date", "Item", "Amount"], ["01/03/26", "A", "1,000.00"], ["02/03/26", "B", "2,926.00"], ["الإجمالى", "", "3,926.00"]])).toContain("\n\nالإجمالى · Amount: 3,926.00\n");
    // With one row above (a sum needs two values), only the rule decides: a unit, a count, a dash.
    expect(text([["Petty cash"], ["Item", "Amount", "Currency"], ["Pens", "3.50", "ILS"], ["Total", "3.50", "ILS"]])).toContain("\n\nTotal · Amount: 3.50 · Currency: ILS\n");
    expect(text([["Item", "Qty", "Amount"], ["Pens", "2", "3.50"], ["Total", "2 items", "3.50"]])).toContain("\n\nTotal · Qty: 2 items · Amount: 3.50\n");
    expect(text([["Expenses"], ["Category", "Jan", "Feb"], ["Rent", "5,200.00", ""], ["Total", "5,200.00", "-"]])).toContain("\n\nTotal · Jan: 5,200.00 · Feb: -\n");
    // A label that is more than the total word (so no unit rule): only the sum decides.
    expect(text([["Statement 12-345-678"], ["Date", "Description", "Amount", "Currency"], ["01/03/26", "Coffee", "12.50", "ILS"], ["02/03/26", "Taxi", "48.00", "ILS"], ["", "Total debits", "60.50", "ILS"]])).toContain(
      "\n\nTotal debits · Amount: 60.50 · Currency: ILS\n",
    );
  });

  it("reads totals of durations only when they add up, and of amounts in currencies keyhole does not read", () => {
    const text = (rows: string[][]): string => workbookText([sheet(rows)]).text;
    // An h:mm column, as a timesheet sums it, titled or not.
    expect(text([["Timesheet March 2026"], ["Date", "Project", "Hours"], ["2026-03-01", "Alpha", "01:30"], ["2026-03-02", "Beta", "02:15"], ["Total", "", "03:45"]])).toContain("\n\nTotal · Hours: 03:45\n");
    expect(text([["Date", "Project", "Duration"], ["2026-03-01", "Alpha", "01:30"], ["2026-03-02", "Beta", "02:15"], ["Total", "", "03:45"]])).toContain("\n\nTotal · Duration: 03:45\n");
    expect(text([["Timesheet"], ["Date", "Project", "Duration", "Billable"], ["2026-03-01", "Alpha", "01:30", "150.00"], ["2026-03-02", "Beta", "02:15", "225.00"], ["Total", "", "03:45", "375.00"]])).toContain(
      "\n\nTotal · Duration: 03:45 · Billable: 375.00\n",
    );
    // A minute off for each value added is still a sum; more is not. A count beside the durations is no word.
    const hours = [["Date", "Project", "Hours"], ["2026-03-01", "Alpha", "01:30"], ["2026-03-02", "Beta", "02:15"]];
    expect(text([...hours, ["Total", "", "03:46"]])).toContain("\n\nTotal · Hours: 03:46\n");
    expect(workbookText([sheet([...hours, ["Total", "", "03:50"]])]).format).toBe("csv");
    expect(text([["Task", "Count", "Duration"], ["Design", "1", "01:30"], ["Build", "2", "02:15"], ["Total", "3 tasks", "03:45"]])).toContain("\n\nTotal · Count: 3 tasks · Duration: 03:45\n");
    // An agenda's last time is no total.
    expect(workbookText([sheet([["Topic", "Speaker", "Time"], ["Opening", "Dana", "10:00"], ["Talk", "Omer", "10:20"], ["סיכום", "דנה", "10:40"]])]).format).toBe("csv");
    expect(workbookText([sheet([["Topic", "Time"], ["Opening", "10:00"], ["Talk", "10:20"], ["Sum up", "10:40"]])]).format).toBe("csv");
    // Any currency sign or code, before or after the amount, and a Unicode minus.
    expect(text([["Дата", "Описание", "Сумма"], ["01.03.2026", "Продукты", "1 200,00 ₽"], ["02.03.2026", "Бензин", "2 500,00 ₽"], ["Итого", "", "3 700,00 ₽"]])).toContain("\n\nИтого · Сумма: 3 700,00 ₽\n");
    for (const [a, b, total] of [
      ["CHF 200.00", "CHF 295.00", "CHF 495.00"],
      ["AED 170.00", "AED 200.00", "AED 370.00"],
      ["R$ 245,50", "R$ 1.000,00", "R$ 1.245,50"],
      ["245,50 kr.", "1.000,00 kr.", "1.245,50 kr."],
      ["170.00 ر.س", "200.00 ر.س", "370.00 ر.س"],
      ["THB 1,000.00", "THB 200.00", "THB 1,200.00"],
      ["US$1,000.00", "US$200.00", "US$1,200.00"],
      ["Rs. 1,000.00", "Rs. 200.00", "Rs. 1,200.00"],
      ["1 000,00 лв", "200,00 лв", "1 200,00 лв"],
      ["1 000,00 грн", "200,00 грн", "1 200,00 грн"],
      ["−5,000.00", "−212.00", "−5,212.00"],
    ]) {
      expect(text([["Date", "Item", "Amount"], ["01/03/26", "A", a ?? ""], ["02/03/26", "B", b ?? ""], ["Total", "", total ?? ""]]), total).toContain(`\n\nTotal · Amount: ${total}\n`);
    }
  });

  it("keeps a row with an email, a link or a phone number in its table, whatever its first word", async () => {
    const contacts = [["Name", "Company", "Phone", "Email", "Amount"], ["Dana", "Acme", "050-1111111", "d@example.com", "10.00"], ["Omer", "Globex", "050-2222222", "o@example.com", "20.00"]];
    expect(workbookText([sheet([...contacts, ["Total Fitness Studio", "Total Fitness LLC", "", "billing@example.com", "320.00"]])]).format).toBe("csv");
    // An amount with spaces between its thousands is no phone number.
    expect(workbookText([sheet([["Товар", "Сумма"], ["Ручка", "1 200 000"], ["Блокнот", "34 567"], ["Итого", "1 234 567"]])]).text).toContain("\n\nИтого · Сумма: 1 234 567\n");
    // A phone number in groups is one, though it reads as a number with spaces between its thousands.
    for (const phone of ["+44 20 7946 000", "020 7946 000", "01 23 45 67 8"]) {
      expect(workbookText([sheet([["Name", "Phone"], ["Acme Ltd", `${phone}1`], ["Globex", `${phone}2`], ["Total Fitness", `${phone}3`]])]), phone).toMatchObject({ format: "csv", tables: 1 });
    }
    expect(await sheetSums([["Name", "Phone", "Amount"], ["Dana", "+44 20 7946 0001", "10.00"], ["Omer", "+44 20 7946 0002", "20.00"], ["Total Fitness", "+44 20 7946 0003", "320.00"]], ["count", "sum:Amount"])).toEqual({
      count: 3,
      "sum:Amount": 350,
    });
    expect(await sheetSums([["Gyms"], ["Name", "Phone", "Visits"], ["Gold Gym", "03-5551234", "1"], ["Fit Club", "03-5554321", "1"], ["Total Fitness", "03-5559876", "2"]], ["count"])).toEqual({ count: 3 });
  });

  it("reads an account, a card or a season after the total word alone as the total's unit, not a phone number", () => {
    const text = (rows: string[][]): string => workbookText([sheet(rows)]).text;
    expect(text([["Club fees"], ["Member", "Season", "Fee"], ["Dana", "2025-2026", "450.00"], ["Omer", "2025-2026", "450.00"], ["Total", "2025-2026", "900.00"]])).toContain(
      "| Omer | 2025-2026 | 450.00 |\n\nTotal · Season: 2025-2026 · Fee: 900.00\n",
    );
    expect(text([["Statement"], ["Account", "Description", "Amount"], ["12-345678", "Cafe", "4.50"], ["12-345678", "Super", "20.00"], ["Total", "12-345678", "24.50"]])).toContain(
      "\n\nTotal · Description: 12-345678 · Amount: 24.50\n",
    );
    expect(text([["Phone bill March 2026"], ["Line", "Item", "Amount"], ["054-1234567", "Calls", "10.00"], ["054-1234567", "SMS", "2.00"], ["Total", "054-1234567", "12.00"]])).toContain(
      "\n\nTotal · Item: 054-1234567 · Amount: 12.00\n",
    );
  });

  it("reads notes under a table as text, a note that starts with a total word too", () => {
    expect(workbookText([sheet([["Item", "Amount"], ["Pen", "3.00"], ["Pad", "4.00"], ["Total", "7.00"], ["Total includes VAT"]])]).text).toBe(
      "| Item | Amount |\n| --- | --- |\n| Pen | 3.00 |\n| Pad | 4.00 |\n\nTotal · Amount: 7.00\nTotal includes VAT\n",
    );
    // With no title, empty row or total: a note, or balances as "label:" rows.
    expect(workbookText([sheet([["Date", "Description", "Amount"], ["2026-01-01", "Salary", "12500"], ["2026-01-05", "Rent", "-5200"], ["Opening balance:", "2500"], ["Closing balance:", "9800"]])]).text).toContain(
      "| 2026-01-05 | Rent | -5200 |\n\nOpening balance: 2500\nClosing balance: 9800\n",
    );
    expect(workbookText([sheet([["Country", "Population"], ["Alpha", "1,200,000"], ["Beta", "800,000"], ["Source: made-up census 2026"]])]).text).toContain("| Beta | 800,000 |\n\nSource: made-up census 2026\n");
  });

  it("reads a sentence under an untitled table of three columns or more as a note, and a sparse record as a row", () => {
    expect(workbookText([sheet([["Item", "Qty", "Price"], ["Pen", "2", "3.50"], ["Pad", "1", "4.00"], ["Prices include VAT"]])]).text).toBe(
      "| Item | Qty | Price |\n| --- | --- | --- |\n| Pen | 2 | 3.50 |\n| Pad | 1 | 4.00 |\n\nPrices include VAT\n",
    );
    expect(workbookText([sheet([["Name", "City", "Phone"], ["Dana Levi", "Haifa", "050-1111111"], ["Omer Ben David", "", ""]])]).format).toBe("csv");
    // Under two columns, a sentence is no sign: a record may be a single cell.
    expect(workbookText([sheet([["Name", "Phone"], ["Dana", "050-1111111"], ["Omer", "050-2222222"], ["Total records: 2"]])]).format).toBe("csv");
  });

  it("reads a sign-off under a total as text, so the total leaves the table", async () => {
    const rows = [["Date", "Item", "Amount"], ["01/03/26", "Taxi", "45.00"], ["02/03/26", "Hotel", "450.00"], ["Total", "", "495.00"]];
    expect(workbookText([sheet([["Expense report"], ...rows, ["Employee signature:", "Date:"]])]).text).toContain("\n\nTotal · Amount: 495.00\nEmployee signature: Date:\n");
    const untitled = workbookText([sheet([...rows, ["Signature:", "Date:"]])]);
    expect(untitled.text).toContain("\n\nTotal · Amount: 495.00\nSignature: Date:\n");
    const doc = await ingestDocument({ name: "report.md", text: untitled.text, format: "markdown", mimeType: "text/markdown" });
    expect((await aggregateTable(doc, { metrics: ["count", "sum:Amount"] })).groups[0]?.values).toEqual({ count: 2, "sum:Amount": 495 });
  });

  it("reads a header whose cells end with a colon as a header, not as labels", () => {
    expect(workbookText([sheet([["Name:", "City:", "Phone:"], ["Dana", "Haifa", "050-1111111"], ["Omer", "Eilat", "052-2222222"]])])).toEqual({
      format: "csv",
      sheets: 1,
      tables: 1,
      text: "Name:,City:,Phone:\nDana,Haifa,050-1111111\nOmer,Eilat,052-2222222\n",
    });
  });

  it("starts a table of its own at a caption over a header of years, of words, or sharing columns", () => {
    const text = (rows: string[][]): string => workbookText([sheet(rows)]).text;
    // After an empty row: the header is the new table's own, though it holds years or only words.
    expect(text([["Summary"], ["Item", "Amount"], ["Pens", "12"], ["Pads", "30"], [], ["Sales by year"], ["Category", "2025", "2026"], ["Food", "100", "120"], ["Fuel", "50", "60"]])).toContain(
      "Sales by year\n\n### Table 2\n\n| Category | 2025 | 2026 |\n| --- | --- | --- |\n| Food | 100 | 120 |",
    );
    expect(text([["Report"], ["Region", "Units"], ["North", "120"], ["South", "80"], [], ["Grades"], ["Student", "1", "2", "3"], ["Dana", "90", "80", "70"]])).toContain(
      "Grades\n\n### Table 2\n\n| Student | 1 | 2 | 3 |\n| --- | --- | --- | --- |\n| Dana | 90 | 80 | 70 |",
    );
    expect(text([["Project plan"], ["Task", "Owner", "Status"], ["Plan", "Dana", "Done"], ["Build", "Omer", "Open"], [], ["Risks"], ["Risk", "Impact", "Mitigation"], ["Delay", "High", "Buffer"]])).toContain(
      "Risks\n\n### Table 2\n\n| Risk | Impact | Mitigation |\n| --- | --- | --- |\n| Delay | High | Buffer |",
    );
    // With no empty row: a header that shares columns with the table's.
    const roster = [["Team roster"], ["Name", "Role", "Email"], ["Dana", "Lead", "dana@example.com"], ["Omer", "Developer", "omer@example.com"], ["Contractors"], ["Name", "Company", "Email"], ["Noa", "Example Ltd", "noa@example.com"]];
    expect(text(roster)).toContain("Contractors\n\n### Table 2\n\n| Name | Company | Email |\n| --- | --- | --- |\n| Noa | Example Ltd | noa@example.com |");
    // A short row right above a copy of the header: a caption too, here of a part of the same table.
    const cards = [["Card statement"], ["Card ending", "1234"], ["Date", "Merchant", "Amount"], ["01/03/26", "Cafe", "4.50"], ["Card ending", "5678"], ["Date", "Merchant", "Amount"], ["03/03/26", "Books", "30.00"]];
    expect(text(cards)).toBe(
      [
        "Card statement",
        "",
        "| Section | Date | Merchant | Amount |",
        "| --- | --- | --- | --- |",
        "| Card ending · 1234 | 01/03/26 | Cafe | 4.50 |",
        "| Card ending · 5678 | 03/03/26 | Books | 30.00 |",
        "",
      ].join("\n"),
    );
  });

  it("starts a table of its own at a caption over a copy of the header in an untitled sheet", async () => {
    const card = workbookText([sheet([["Date", "Merchant", "Amount"], ["01/02/26", "Super", "120.00"], ["03/02/26", "Fuel", "250.00"], ["Total", "", "370.00"], ["Card 5678"], ["Date", "Merchant", "Amount"], ["05/02/26", "Books", "30.00"], ["06/02/26", "Cafe", "9.90"]])]);
    expect(card.text).toContain("| 03/02/26 | Fuel | 250.00 |\n\nTotal · Amount: 370.00\nCard 5678\n\n### Table 2\n\n| Date | Merchant | Amount |");
    const summary = workbookText([sheet([["Date", "Category", "Amount"], ["2026-02-01", "Food", "120"], ["2026-02-03", "Fuel", "250"], ["2026-02-05", "Food", "30"], ["Summary by category"], ["Category", "Count", "Amount"], ["Food", "2", "150"], ["Fuel", "1", "250"]])]);
    const doc = await ingestDocument({ name: "summary.md", text: summary.text, format: "markdown", mimeType: "text/markdown" });
    expect((await aggregateTable(doc, { metrics: ["count", "sum:Amount"], table: 1 })).groups[0]?.values).toEqual({ count: 3, "sum:Amount": 400 });
    expect((await aggregateTable(doc, { metrics: ["count", "sum:Amount"], table: 2 })).groups[0]?.values).toEqual({ count: 2, "sum:Amount": 400 });
    // Only for a workbook: a CSV goes in as it is (see delimitedLayout).
    expect(hasLayout([["Date", "Merchant", "Amount"], ["01/02/26", "Super", "120.00"], ["Card 5678"], ["Date", "Merchant", "Amount"], ["05/02/26", "Books", "30.00"]], { clear: true })).toBe(false);
    // A label and its value over the copy, with no total above; a heading of other times sharing a word.
    const ending = [["Date", "Merchant", "Amount"], ["01/02/26", "Super", "120.00"], ["03/02/26", "Fuel", "250.00"], ["Card ending", "5678"], ["Date", "Merchant", "Amount"], ["05/02/26", "Books", "30.00"], ["06/02/26", "Cafe", "9.90"]];
    expect(await sheetSums(ending, ["count", "sum:Amount"], 1)).toEqual({ count: 2, "sum:Amount": 370 });
    const sensors = [["Sensor", "06:00", "09:00"], ["T1", "14.2", "13.8"], ["T2", "15.0", "14.1"], ["Evening"], ["Sensor", "18:00", "21:00"], ["T1", "17.1", "16.0"], ["T2", "17.5", "16.2"]];
    expect(workbookText([sheet(sensors)]).text).toContain("| T2 | 15.0 | 14.1 |\n\nEvening\n\n### Table 2\n\n| Sensor | 18:00 | 21:00 |");
  });

  it("reads a caption over a header of times, years or dates as a section: of the same table under the same header, else of a table of its own", () => {
    const text = (rows: string[][]): string => workbookText([sheet(rows)]).text;
    const times = ["Sensor", "00:00", "06:00", "12:00", "18:00"];
    expect(text([["Readings"], ["Monday"], times, ["T1", "14.2", "13.8", "19.5", "17.1"], ["Tuesday"], times, ["T1", "14.0", "13.5", "19.0", "17.0"]])).toBe(
      "Readings\n\n| Section | Sensor | 00:00 | 06:00 | 12:00 | 18:00 |\n| --- | --- | --- | --- | --- | --- |\n| Monday | T1 | 14.2 | 13.8 | 19.5 | 17.1 |\n| Tuesday | T1 | 14.0 | 13.5 | 19.0 | 17.0 |\n",
    );
    const years = ["Product", "2025", "2026"];
    expect(text([["Sales"], ["North"], years, ["Pens", "100", "120"], ["Pads", "50", "60"], ["South"], years, ["Pens", "80", "90"]])).toContain("| North | Pads | 50 | 60 |\n| South | Pens | 80 | 90 |");
    // A heading of other times that shares a word, after an empty row or not: a table of its own.
    expect(text([["Readings"], ["Morning"], ["Sensor", "06:00", "09:00"], ["T1", "14.2", "13.8"], [], ["Evening"], ["Sensor", "18:00", "21:00"], ["T1", "17.1", "16.0"]])).toContain(
      "Evening\n\n### Table 2\n\n| Sensor | 18:00 | 21:00 |",
    );
    expect(text([["Readings"], ["Morning"], ["Sensor", "06:00", "09:00"], ["T1", "14.2", "13.8"], ["Evening"], ["Sensor", "18:00", "21:00"], ["T1", "17.1", "16.0"]])).toContain(
      "| T1 | 14.2 | 13.8 |\n\nEvening\n\n### Table 2\n\n| Sensor | 18:00 | 21:00 |",
    );
  });

  it("reads a heading of coded numbers under a caption as a heading of its own (\"CAD 201\" under \"CAD 101\")", async () => {
    const term = (caption: string, codes: string[], rows: string[][]): string[][] => [[caption], ["Student", ...codes], ...rows];
    const grades = [["Grades"], ...term("Term 1", ["CAD 101", "CAD 102"], [["Omer", "85", "86"], ["Dana", "80", "95"]]), ...term("Term 2", ["CAD 201", "CAD 202"], [["Yael", "71", "53"], ["Tal", "89", "56"]])];
    expect(await sheetSums(grades, ["count", "sum:CAD 101"], 1)).toEqual({ count: 2, "sum:CAD 101": 165 });
    expect(await sheetSums(grades, ["count", "sum:CAD 201"], 2)).toEqual({ count: 2, "sum:CAD 201": 160 });
    const budget = [["Budget"], ["Marketing"], ["Item", "USD 2025", "USD 2026"], ["Ads", "1000", "1200"], ["Events", "500", "700"], ["Forecast"], ["Item", "USD 2027", "USD 2028"], ["Ads", "1300", "1400"], ["Events", "800", "900"]];
    expect(await sheetSums(budget, ["count", "sum:USD 2027"], 2)).toEqual({ count: 2, "sum:USD 2027": 2100 });
  });

  it("starts a table of its own after an empty row at words under a table of one row", async () => {
    expect(await sheetSums([["Report"], ["Item", "Qty", "Amount"], ["Ink", "3", "22.00"], [], ["Name", "Role", "Team"], ["Dana", "Dev", "Core"], ["Gal", "QA", "Data"]], ["count"], 2)).toEqual({ count: 2 });
  });

  it("keeps a list with no header as one table, a one-cell row among its rows", () => {
    for (const rows of [
      [["Mon", "Lior", "Evening"], ["Wed", "Avi", "Morning"], ["Thu", "Omer", "Morning"], ["Tue"], ["Wed", "Tal", "Evening"], ["Mon", "Tal", "Morning"]],
      [["Plan", "Lior", "2026-03-20"], ["Ship", "Ron", "2026-03-28"], ["Design"], ["Plan", "Avi", "2026-03-01"], ["Test", "Omer", "2026-03-19"]],
      [["Milk", "Dairy", "Super"], ["Bread", "Bakery", "Market"], ["Eggs"], ["Rice", "Dry", "Super"], ["Tea", "Dry", "Market"]],
    ]) {
      expect(workbookText([sheet(rows)]), JSON.stringify(rows)).toMatchObject({ format: "csv", tables: 1 });
    }
    // A caption over a heading like the first row's, its words not a record's: sections.
    expect(workbookText([sheet([["Name", "Role", "Team"], ["Dana", "Dev", "Core"], ["Gal", "QA", "Data"], ["Contractors"], ["Name", "Company", "Team"], ["Omer", "Acme", "Core"], ["Tal", "Initech", "Data"]])]).tables).toBe(2);
  });

  it("keeps a sparse record, or one named like a row above, in its table right above a copy of the header", async () => {
    const header = ["Date", "Merchant", "Amount"];
    const pages = [header, ["01/03/26", "Cafe", "4.50"], ["02/03/26", "", "20.00"], header, ["03/03/26", "Books", "30.00"], ["04/03/26", "Fuel", "50.00"]];
    expect(await sheetSums(pages, ["count", "sum:Amount"])).toEqual({ count: 4, "sum:Amount": 104.5 });
    expect(await sheetSums([["Statement March"], ...pages], ["count", "sum:Amount"])).toEqual({ count: 4, "sum:Amount": 104.5 });
    // At the top of a page (after an empty row), under a copy of the header or over one.
    const staff = [["Name", "Role", "Team"], ["Omer", "Ops", "Core"], ["Dana", "Design", "Web"], ["Lior", "QA", "Mobile"], [], ["Omer", "QA", ""], ["Name", "Role", "Team"], ["Dana", "PM", "Core"], ["Omer", "Dev", "Core"]];
    expect(workbookText([sheet(staff)])).toMatchObject({ format: "csv", tables: 1 });
    const april = [["Statement"], header, ["01/03/26", "Cafe", "4.50"], ["02/03/26", "Books", "30.00"], [], ["01/04/26", "", "12.00"], header, ["03/04/26", "Grocer", "40.00"]];
    expect(await sheetSums(april, ["count", "sum:Amount"])).toEqual({ count: 4, "sum:Amount": 86.5 });
    // Narrow there too: a record starting with a number, or right under a copy of the header.
    const noted = [["Statement"], ["Date", "Amount", "Note"], ["01/03/26", "4.50", "Cafe"], ["02/03/26", "30.00", ""], [], ["01/04/26", "12.00", ""], ["Date", "Amount", "Note"], ["03/04/26", "40.00", "Grocer"]];
    expect(await sheetSums(noted, ["count", "sum:Amount"])).toEqual({ count: 4, "sum:Amount": 86.5 });
    const roles = ["Name", "Role", "Team"];
    expect(await sheetSums([["Staff"], roles, ["Omer", "Ops", "Core"], ["Dana", "Design", "Web"], ["Lior", "QA", "Mobile"], [], roles, ["Noa", "QA", ""], roles, ["Tal", "PM", "Core"]], ["count"])).toEqual({ count: 5 });
  });

  it("reads totals under an untitled table as its total, a summary line or a label and a word under them", async () => {
    const statement = [
      ["Date", "Description", "Debit", "Credit", "Balance"],
      ["01/03/2026", "Salary", "", "12,500.00", "15,000.00"],
      ["05/03/2026", "Rent", "5,200.00", "", "9,800.00"],
      ["10/03/2026", "Grocer", "430.50", "", "9,369.50"],
      ["Total debits", "", "5,630.50", "", ""],
      ["Total credits", "", "", "12,500.00", ""],
      ["Closing balance", "", "", "", "9,369.50"],
    ];
    expect(await sheetSums(statement, ["count", "sum:Debit", "sum:Credit"])).toEqual({ count: 3, "sum:Debit": 5630.5, "sum:Credit": 12500 });
    const invoice = [["Item", "Qty", "Unit price", "Amount"], ["Pen", "2", "3.50", "7.00"], ["Pad", "1", "4.00", "4.00"], ["Ink", "3", "2.00", "6.00"], ["Total", "", "", "17.00"]];
    expect(await sheetSums([...invoice, ["VAT 17%", "", "", "2.89"]], ["count", "sum:Amount"])).toEqual({ count: 3, "sum:Amount": 17 });
    expect(await sheetSums([...invoice, ["Payment method", "", "", "Credit card"]], ["count", "sum:Amount"])).toEqual({ count: 3, "sum:Amount": 17 });
    // A record after the total is no summary line: the sheet stays one table.
    expect(workbookText([sheet([["Region", "Units", "Amount"], ["North", "2", "100"], ["South", "3", "200"], ["Total", "5", "300"], ["East", "1", "50"]])]).format).toBe("csv");
  });

  it("reads rows of a date and an amount under a caption as more rows of a table of two columns", async () => {
    const payments = [["Payments 2026"], ["Date", "Amount"], ["05/01/26", "120.00"], ["20/01/26", "80.00"], []];
    const february = [...payments, ["February"], ["05/02/26", "120.00"], ["20/02/26", "95.00"]];
    expect(await sheetSums(february, ["count", "sum:Amount"], undefined, "February")).toEqual({ count: 2, "sum:Amount": 215 });
    expect(await sheetSums(february, ["count", "sum:Amount"])).toEqual({ count: 4, "sum:Amount": 415 });
    // Labels and values there are text lines.
    expect(workbookText([sheet([...payments, ["Balances"], ["Opening balance", "120.00"], ["Closing balance", "95.00"]])]).text).toContain("\n\nBalances\nOpening balance · 120.00\nClosing balance · 95.00\n");
  });

  it("reads a sheet with no layout as one table, its one-cell rows included", () => {
    const rows = [["Name", "Phone"], ["Dana", "050-1234567"], ["Omer", ""]];
    expect(hasLayout(rows)).toBe(false);
    expect(workbookText([sheet(rows)])).toEqual({ format: "csv", sheets: 1, tables: 1, text: "Name,Phone\nDana,050-1234567\nOmer,\n" });
    // Each sign of a layout: a title, an empty row between filled ones, a total row last.
    expect(hasLayout([["Phone list"], ...rows])).toBe(true);
    expect(hasLayout([["Account:", "12-345"], ...rows])).toBe(true);
    expect(hasLayout([["Account:", "12-345", "Period:", "March"], ...rows])).toBe(true);
    expect(hasLayout([...rows.slice(0, 2), [" ", ""], ...rows.slice(2)])).toBe(true);
    expect(hasLayout([...rows, ["Total", "2"]])).toBe(true);
    expect(hasLayout([...rows, ["Total", "2"], ["* A note"]])).toBe(true);
    // A total word that may name a data row is a sign only for a workbook, not for a CSV.
    expect(hasLayout([...rows, ["Total contacts", "2"]])).toBe(true);
    expect(hasLayout([...rows, ["Total contacts", "2"]], { clear: true })).toBe(false);
    expect(hasLayout([...rows, ["Total contacts", "", "2"]], { clear: true })).toBe(true);
    const counts = [["Category", "Count"], ["Food", "2"], ["Fuel", "3"]];
    expect(hasLayout([...counts, ["Total", "5"]], { clear: true })).toBe(true);
    expect(hasLayout([...counts, ["Total", "6"]], { clear: true })).toBe(false);
    expect(hasLayout([...counts, ["Total", "6"]])).toBe(true);
    // Empty rows at the edges are not a layout.
    expect(hasLayout([[], ["", " "], ...rows, [], [""]])).toBe(false);
    expect(hasLayout([])).toBe(false);
  });

  it("reads every sheet with no layout as one table or as text, all its rows kept (2,000 random grids)", () => {
    // mulberry32: the same grids on every run.
    let seed = 20261210;
    const random = (): number => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const CELLS = ["", "", " ", "Total", "סה״כ", "Account:", "Name", "City", "a b", "12", "1,200.00", "01/02/26", "x"];
    const pick = (): string => CELLS[Math.floor(random() * CELLS.length)] ?? "";
    let plain = 0;
    for (let n = 0; n < 2000; n += 1) {
      const rows = Array.from({ length: 1 + Math.floor(random() * 6) }, () => Array.from({ length: 1 + Math.floor(random() * 4) }, pick));
      if (hasLayout(rows)) continue;
      plain += 1;
      const blocks = sheetBlocks(rows);
      const filledRows = rows.filter((row) => row.some((cell) => cell.trim())).length;
      const only = blocks[0];
      if (filledRows === 0) expect(blocks).toEqual([]);
      else {
        expect(blocks.length, JSON.stringify(rows)).toBe(1);
        expect(only?.kind === "table" ? only.rows.length : only?.lines.length, JSON.stringify(rows)).toBe(filledRows);
      }
    }
    expect(plain).toBeGreaterThan(200);
  });

  it("writes an empty workbook as empty text", () => {
    expect(workbookText([sheet([[""], []])])).toEqual({ text: "", format: "markdown", sheets: 0, tables: 0 });
  });
});

// ---------------------------------------------------------------------------
// HTML tables
// ---------------------------------------------------------------------------

describe("htmlSheet", () => {
  it("keeps headings and notes outside the table as rows, in page order", () => {
    const { rows } = htmlSheet(`<html><head><title>Export</title><style>td{color:red}</style></head><body>
      <h1>Statement &amp; balance</h1><p>Account 12-345</p>
      <table><tr><th>Date</th><th>Amount</th></tr><tr><td>01/01/26</td><td>1,200.00</td></tr></table>
      <p>Generated by the bank</p></body></html>`);
    expect(workbookText([{ name: "S", rows }]).text).toBe(
      "Statement & balance\nAccount 12-345\n\n| Date | Amount |\n| --- | --- |\n| 01/01/26 | 1,200.00 |\n\nGenerated by the bank\n",
    );
  });

  it("keeps columns in place across colspan and rowspan, and reads cells left open", () => {
    const { rows } = htmlSheet(`<table>
      <tr><td rowspan=2>A<td colspan="2">B
      <tr><td>c1<td>c2
      <tr><td>d0<td>d1<td>d2
    </table>`);
    expect(rows.filter((r) => r.length > 0)).toEqual([
      ["A", "B", ""],
      ["", "c1", "c2"],
      ["d0", "d1", "d2"],
    ]);
  });

  it("joins lines inside a cell, decodes entities and skips Office conditional comments", () => {
    const { rows } = htmlSheet(`<!--[if gte mso 9]><xml><x:Name>Sheet1</x:Name></xml><![endif]-->
      <table><![if !supportMisc]><tr><td x:str>line one<br>line&nbsp;two</td><td>&#1488;&#x5D1; &lt;3 &unknown;</td></tr><![endif]></table>`);
    expect(rows.filter((r) => r.length > 0)).toEqual([["line one line two", "אב <3 &unknown;"]]);
  });

  it("reads a nested table as its own rows", () => {
    const { rows } = htmlSheet("<table><tr><td>outer<table><tr><td>in1</td><td>in2</td></tr></table></td></tr></table>");
    expect(rows.filter((r) => r.length > 0)).toEqual([["in1", "in2"], ["outer"]]);
  });

  it("converts .htm only when Excel wrote it", async () => {
    const page = "<html><body><table><tr><td>a</td><td>b</td></tr><tr><td>1</td><td>2</td></tr></table></body></html>";
    expect(await readSpreadsheet("page.html", utf8(page))).toBeUndefined();
    // Outlook and Word declare Excel's namespace too: only Excel's ProgId or workbook block counts.
    expect(await readSpreadsheet("email.htm", utf8(`<html xmlns:x="urn:schemas-microsoft-com:office:excel">${page.slice(6)}`))).toBeUndefined();
    const excel = `<html><head><meta name=ProgId content=Excel.Sheet></head>${page.slice(6)}`;
    expect((await converted("book.htm", utf8(excel))).text).toBe("a,b\n1,2\n");
    // A page may leave out </head> and <body>.
    expect((await converted("export.xls", utf8("<html><head><meta charset=utf-8><table><tr><td>a</td></tr><tr><td>1</td></tr></table>"))).text).toBe("a\n1\n");
  });
});

// ---------------------------------------------------------------------------
// Excel 2003 XML
// ---------------------------------------------------------------------------

describe("spreadsheetMlSheets", () => {
  const workbook = (worksheets: string): string =>
    `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">${worksheets}</Workbook>`;

  it("honours ss:Index gaps, merges, types and comments, and skips hidden sheets", () => {
    const sheets = spreadsheetMlSheets(
      workbook(`
      <Worksheet ss:Name="Data"><Table>
        <Row><Cell ss:MergeAcross="1"><Data ss:Type="String">Title</Data></Cell><Cell><Data ss:Type="String">x</Data></Cell></Row>
        <Row ss:Index="3"><Cell ss:Index="2"><Data ss:Type="Number">12.5</Data></Cell>
          <Cell><Data ss:Type="DateTime">2026-01-06T00:00:00.000</Data><Comment><Data>not a value</Data></Comment></Cell>
          <Cell ss:MergeDown="1"><Data ss:Type="Boolean">1</Data></Cell></Row>
        <Row><Cell><Data ss:Type="String"><B>bold</B> text</Data></Cell><Cell><Data ss:Type="DateTime">2026-01-06T13:45:00.000</Data></Cell><Cell/><Cell><Data ss:Type="String">after merge</Data></Cell></Row>
      </Table></Worksheet>
      <Worksheet ss:Name="Hidden"><Table><Row><Cell><Data ss:Type="String">secret</Data></Cell></Row></Table>
        <WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><Visible>SheetHidden</Visible></WorksheetOptions></Worksheet>
      <Worksheet ss:Name="Second"><Table><Row><Cell><Data ss:Type="String">more</Data></Cell></Row></Table></Worksheet>`),
    );
    expect(sheets.map((s) => s.name)).toEqual(["Data", "Second"]);
    expect(sheets[0]?.rows).toEqual([
      ["Title", "", "x"],
      [],
      ["", "12.5", "2026-01-06", "TRUE"],
      ["bold text", "2026-01-06 13:45", "", "", "after merge"],
    ]);
    // Rows left out with ss:Index use up a cell merged down over them.
    const merged = spreadsheetMlSheets(workbook(`<Worksheet ss:Name="S"><Table>
      <Row><Cell ss:MergeAcross="2" ss:MergeDown="2"><Data ss:Type="String">Title</Data></Cell></Row>
      <Row ss:Index="4"><Cell><Data ss:Type="String">Date</Data></Cell><Cell><Data ss:Type="String">Amount</Data></Cell></Row>
    </Table></Worksheet>`));
    expect(merged[0]?.rows.at(-1)).toEqual(["Date", "Amount"]);
    // A row past Excel's own size is "too large", not millions of empty rows.
    expect(() => spreadsheetMlSheets(workbook('<Worksheet ss:Name="S"><Table><Row ss:Index="100000000"/></Table></Worksheet>'))).toThrow(RangeError);
  });

  it("reads the XML under an Excel or .xml name only, in the encoding it declares", async () => {
    const xml = workbook('<Worksheet ss:Name="S"><Table><Row><Cell><Data ss:Type="String">a</Data></Cell><Cell><Data ss:Type="String">b</Data></Cell></Row><Row><Cell><Data ss:Type="Number">1</Data></Cell><Cell><Data ss:Type="Number">2</Data></Cell></Row></Table></Worksheet>');
    expect((await converted("export.xml", utf8(xml))).text).toBe("a,b\n1,2\n");
    // Notes or code that quote the marker stay text.
    expect(await readSpreadsheet("notes.md", utf8(xml))).toBeUndefined();
  });

  it("writes DateTime values as dates, times or both", () => {
    expect(isoDateTime("2026-01-06T00:00:00.000")).toBe("2026-01-06");
    expect(isoDateTime("2026-01-06T13:45:30.000")).toBe("2026-01-06 13:45:30");
    expect(isoDateTime("1899-12-31T08:30:00.000")).toBe("08:30");
    expect(isoDateTime("soon")).toBe("soon");
  });
});

// ---------------------------------------------------------------------------
// .xlsx
// ---------------------------------------------------------------------------

describe("xlsxSheets", () => {
  const styles = `<styleSheet><numFmts count="3"><numFmt numFmtId="164" formatCode="dd/mm/yyyy\\ hh:mm"/><numFmt numFmtId="165" formatCode="#,##0.00\\ &quot;₪&quot;"/><numFmt numFmtId="166" formatCode="[$-he-IL]h:mm"/></numFmts>
    <cellStyleXfs count="1"><xf numFmtId="14"/></cellStyleXfs>
    <cellXfs count="6"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="10"/><xf numFmtId="166"/></cellXfs></styleSheet>`;

  it("reads shared and inline strings, numbers, dates, booleans and errors, cell by reference", async () => {
    const sheets = await xlsxSheets(
      xlsx({
        strings: ["Name", "<r><rPr><b/></rPr><t>Ri</t></r><r><t xml:space=\"preserve\">ch </t></r><rPh><t>phonetic</t></rPh>", "דנה"],
        styles,
        sheets: [
          {
            name: "Data",
            data: `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Inline</t></is></c></row>
              <row r="3"><c r="A3" t="s"><v>2</v></c><c r="B3" s="1"><v>45000</v></c><c r="C3" s="2"><v>45000.75</v></c>
                <c r="D3" s="3"><v>1234.5</v></c><c r="E3" s="4"><v>0.075</v></c><c r="F3" s="5"><v>0.5</v></c></row>
              <row r="4"><c r="A4" t="s"><v>1</v></c><c r="B4"><f>0.1+0.2</f><v>0.30000000000000004</v></c><c r="C4" t="b"><v>1</v></c><c r="D4" t="e"><v>#DIV/0!</v></c><c r="E4" t="str"><f>A1</f><v>Name</v></c></row>`,
          },
          { name: "Hidden", state: "hidden", data: `<row r="1"><c r="A1" t="inlineStr"><is><t>secret</t></is></c></row>` },
          { name: "Chart", chart: true, data: "" },
        ],
      }),
    );
    expect(sheets?.map((s) => s.name)).toEqual(["Data"]);
    expect(sheets?.[0]?.rows).toEqual([
      ["Name", "", "Inline"],
      [],
      ["דנה", "2023-03-15", "2023-03-15 18:00", "1234.5", "7.5%", "12:00"],
      // Raw text: the layout step trims cells ("Rich ").
      ["Rich ", "0.3", "TRUE", "#DIV/0!", "Name"],
    ]);
  });

  it("keeps a total a line under its table when a formatted empty column or a merged header cell stands right of it", async () => {
    for (const name of ["total-formatted-column.xlsx", "total-merged-header.xlsx"]) {
      const result = await converted(name);
      expect(result.format, name).toBe("markdown");
      expect(result.text, name).toMatch(/\n\nTotal · all · Amount: 250\n$/);
      const doc = await ingestDocument({ name: "sheet.md", text: result.text, format: "markdown", mimeType: "text/markdown" });
      expect((await aggregateTable(doc, { metrics: ["count", "sum:Amount"] })).groups[0]?.values, name).toEqual({ count: 2, "sum:Amount": 250 });
    }
  });

  it("counts dates from 1904 when the workbook says so", async () => {
    const sheets = await xlsxSheets(
      xlsx({ date1904: true, styles, sheets: [{ name: "S", data: '<row r="1"><c r="A1" s="1"><v>0</v></c></row>' }] }),
    );
    expect(sheets?.[0]?.rows).toEqual([["1904-01-01"]]);
  });

  it("is undefined for a ZIP that holds no workbook, and throws for a broken .xlsx", async () => {
    const docx = zip({ "word/document.xml": "<w:document/>" });
    expect(await xlsxSheets(docx)).toBeUndefined();
    expect(await readSpreadsheet("letter.xlsx", docx)).toBeUndefined();
    expect(await readSpreadsheet("archive.zip", docx)).toBeUndefined();
    const broken = bytesOf("tax.xlsx").slice(0, 2000);
    await expect(readSpreadsheet("tax.xlsx", broken)).rejects.toThrow();
    expect(await readSpreadsheet("tax.zip", broken)).toBeUndefined();
  });

  it("converts Excel serial dates, including Excel's 1900 leap day", () => {
    expect(serialDate(1, "date")).toBe("1900-01-01");
    expect(serialDate(59, "date")).toBe("1900-02-28");
    expect(serialDate(60, "date")).toBe("1900-02-29");
    expect(serialDate(61, "date")).toBe("1900-03-01");
    expect(serialDate(45000, "date")).toBe("2023-03-15");
    expect(serialDate(45000.5, "date")).toBe("2023-03-15");
    expect(serialDate(45000.999999, "datetime")).toBe("2023-03-16");
    expect(serialDate(1.5, "time")).toBe("12:00"); // h:mm is the time of day
    expect(serialDate(1.5, "duration")).toBe("36:00"); // [h]:mm counts past 24
    expect(serialDate(-1, "date")).toBeUndefined();
  });

  it("tells date, time, percent and plain number formats apart", () => {
    expect(formatKind("dd/mm/yyyy")).toBe("date");
    expect(formatKind("[$-he-IL]dd/mm/yy")).toBe("date");
    expect(formatKind("mmm-yy")).toBe("date");
    expect(formatKind("h:mm")).toBe("time");
    expect(formatKind("mm:ss")).toBe("time");
    expect(formatKind("[h]:mm:ss")).toBe("duration");
    expect(formatKind("yyyy-mm-dd hh:mm")).toBe("datetime");
    expect(formatKind('#,##0.00 "₪"')).toBe("number");
    expect(formatKind('"day" 0')).toBe("number");
    expect(formatKind("[Red]0.00;[Blue]-0.00")).toBe("number");
    expect(formatKind("General")).toBe("number");
    expect(formatKind("0.00%")).toBe("percent");
    expect(numberText("1.0000000000000002")).toBe("1");
    expect(numberText("90000002026")).toBe("90000002026");
    expect(columnIndex("A1")).toBe(0);
    expect(columnIndex("AB12")).toBe(27);
  });
});

// ---------------------------------------------------------------------------
// Delimited text named .xls, and decoding
// ---------------------------------------------------------------------------

describe("plain CSV uploads", () => {
  const STATEMENT_MARKDOWN = [
    "פירוט תנועות בחשבון 12-345-678",
    "תקופה: 01/01/26 - 31/03/26",
    "",
    "| תאריך | תיאור | חובה | זכות | יתרה |",
    "| --- | --- | --- | --- | --- |",
    "| 01/01/26 | משכורת |  | 12,500.00 | 15,000.00 |",
    "| 05/01/26 | שכר דירה | 5,200.00 |  | 9,800.00 |",
    "| 10/01/26 | סופר | 430.50 |  | 9,369.50 |",
    "",
    'סה"כ · חובה: 5,630.50 · זכות: 12,500.00',
    "* הנתונים אינם מהווים אישור רשמי",
    "",
  ].join("\n");

  /** What `uploadIngestInput` makes of a CSV, as text when it laid it out. */
  async function upload(name: string, bytes: Uint8Array, type = "text/csv") {
    const input = await uploadIngestInput(name, type, bytes);
    if (typeof input === "string") throw new Error(`${name}: ${input}`);
    return input;
  }

  it("lays out a CSV with a title, a total and a note like the sheet it came from, in UTF-8 and Windows-1255", async () => {
    for (const name of ["statement.csv", "statement-1255.csv"]) {
      const input = await upload(name, bytesOf(name));
      expect(input, name).toEqual({ name, text: STATEMENT_MARKDOWN, format: "markdown", mimeType: "text/markdown" });
    }
    const doc = await ingestDocument(await upload("statement.csv", bytesOf("statement.csv")));
    expect(doc.meta).toMatchObject({ name: "statement.csv", format: "markdown" });
    const totals = await aggregateTable(doc, { metrics: ["sum:חובה", "sum:זכות"] });
    expect(totals.groups[0]?.values).toEqual({ "sum:חובה": 5630.5, "sum:זכות": 12500 });
  });

  it("lays out a total under a header with a blank corner the same with trailing commas, spaces or no-break spaces", async () => {
    const plain = ",,Amount\nNorth,retail,100\nSouth,online,150\nTotal,all,250\n";
    const laid = delimitedLayout(plain);
    expect(laid?.text).toMatch(/\n\nTotal · all · Amount: 250\n$/);
    expect(await sums(plain, ["count", "sum:Amount"])).toEqual({ count: 2, "sum:Amount": 250 });
    for (const text of [
      ",,Amount,\nNorth,retail,100\nSouth,online,150\nTotal,all,250\n",
      ",,Amount\nNorth,retail,100,\nSouth,online,150\nTotal,all,250\n",
      ",,Amount,\nNorth,retail,100,\nSouth,online,150,\nTotal,all,250,\n",
      // A cell of a space or a no-break space, as is or quoted, is empty too.
      ",,Amount, \nNorth,retail,100\nSouth,online,150\nTotal,all,250\n",
      ',,Amount," "\nNorth,retail,100\nSouth,online,150\nTotal,all,250\n',
      ",,Amount\nNorth,retail,100\nSouth,online,150\nTotal,all,250, \n",
      ",,Amount,\u00a0\nNorth,retail,100,\u00a0\nSouth,online,150,\u00a0\nTotal,all,250,\u00a0\n",
      ',,Amount,"\u00a0"\nNorth,retail,100\nSouth,online,150\nTotal,all,250\n',
    ]) {
      expect(delimitedLayout(text)?.text, text).toBe(laid?.text);
      expect(await sums(text, ["count", "sum:Amount"]), text).toEqual({ count: 2, "sum:Amount": 250 });
    }
  });

  it("leaves a plain table as it is: the same bytes, or the decoded Hebrew text", async () => {
    const bytes = bytesOf("tax.csv");
    const input = await upload("tax.csv", bytes);
    expect(input).toEqual({ name: "tax.csv", mimeType: "text/csv", bytes });
    expect(input.bytes).toBe(bytes);
    const hebrew = await upload("tax-1255.csv", bytesOf("tax-1255.csv"));
    expect(hebrew.format).toBeUndefined();
    expect(hebrew.text?.replace(/\r\n/g, "\n")).toBe(TAX_CSV);
  });

  it("leaves alone CSVs that are one table or no table at all", () => {
    // A copy of the header after an empty row is no sign of a layout: the table goes on (a page break).
    expect(hasLayout([["Date", "Amount"], ["01/02/26", "10"], [], ["Date", "Amount"], ["02/02/26", "20"]], { clear: true })).toBe(false);
    const plain = [
      "email\na@example.com\nb@example.com\n", // one column
      "color;blue\nsize;12\n", // labels and values
      "Name,City\nDana,Haifa\n\nOmer,Eilat\n", // a blank line inside a text table
      "Date,Amount\n01/02/26,10\n\nDate,Amount\n02/02/26,20\n", // a header repeated after a page break
      "Name,,City,\nDana,,Haifa,\nOmer,,Eilat,\n", // spacer columns
      'Name,Note\nDana,"two\nlines"\nOmer,"say ""hi"""\n', // quoted fields
      "a,b\n1,2\n\n\n", // blank lines at the end
      "Name,City,Phone\nDana,Haifa,050-1234567\nOmer,,\n", // a last row with one filled cell
      "Name,City\nDana,Haifa\nOmer,\nNoa,Akko\nLior,Eilat\n", // one inside a table of words
      "Account,Note\nA1,Total: see below\n", // a total word in a cell, not a total row
      // A last row named after a total word: data, not a total.
      "נושא,מציג,שעה,דקות\nפתיחה,דנה,10:00,5\nתקציב,עומר,10:05,20\nסיכום,דנה,10:40,5\n",
      "Merchant,Category,Amount\nCafe Nero,Food,4.50\nTotal Wine,Groceries,45.00\n",
      "Merchant,Amount\nCafe Nero,4.50\nTotal Wine,45.00\n",
      "Review,Stars,Date\nGreat,5,2026-11-01\nTotal waste of money,1,2026-11-03\n",
      // The total word alone with values that do not add up: summary statistics, a data row.
      "metric,value\nmean,5.2\nmedian,4.0\nsum,104\n",
      "Category,Amount\nFood,100\nRent,200\nTotal,301\n",
      // No header, and a first record with one filled cell: not a title.
      "Omer Cohen,,,\nDana Levi,Acme,050-1111111,dana@example.com\nNoa Akko,Globex,052-2222222,noa@example.com\n",
      "1,,,,\n2,42,https://example.com/a,google,spring\n3,42,,direct,\n",
      // A header with a blank corner (pandas, R, a pivot), with a value missing.
      ",temp_c\n2026-01-01,14.2\n2026-01-02,\n2026-01-03,15.0\n",
      '"","comment"\n"1","good service"\n"2",""\n"3","ok"\n',
      "\tSessions\nOrganic\t120\nDirect\t\nReferral\t40\n",
      // A blank or cleared row inside one table, whatever row comes after it.
      "Order,Customer,Item,Qty\n1001,Dana,Pen,2\n,,,\n1003,Noa,,\n1004,Lior,Ink,3\n",
      "Name,City,Email\nDana,Haifa,d@example.com\n\nNoa,,n@example.com\nLior,Akko,l@example.com\n",
      "Date,Payee,Amount\n\n01/12/26,Grocer,12.50\n02/12/26,Taxi,48.00\n",
      "Name,City,Email\nDana,Haifa,d@example.com\n\nOmer,,\n",
      // After a blank row, a row with a placeholder ("n/a", "TBD", "ERR") or a time in it.
      "Name,Department,Salary\nDana Levi,R&D,18000\nOmer Cohen,Sales,15000\n,,\nNoa Peretz,HR,N/A\nLior Ben,Support,12000\n",
      "Date,Milestone,Owner\n2026-03-01,Beta,Dana\n2026-04-01,GA,Omer\n\nTBD,Mobile app,Noa\n2026-06-01,v2,Lior\n",
      "time,temp_c,humidity\n10:00,21.5,40\n10:01,21.6,40\n\n10:05,ERR,ERR\n10:06,21.7,41\n",
      // A last row named after a total word, with an empty cell: data unless its values add up.
      "נושא,מציג,שעה,דקות\nפתיחה,דנה,10:00,5\nתקציב,עומר,10:05,20\nסיכום,,10:25,5\n",
      "Merchant,Category,Transactions,Amount\nCafe Nero,Food,3,13.50\nCity Parking,Transport,2,8.00\nTotal Wine & More,,1,45.67\n",
      "Artist,Album,Year,Copies\nBlink-182,Enema of the State,1999,3\nGreen Day,Dookie,1994,5\nSum 41,,2001,2\n",
      // Statistics: a "sum" row over a column of zeros adds up to nothing.
      ",price,qty,returns\nmin,2.5,1,0\nmax,16.0,6,0\nsum,30.5,12,0\n",
      ",a,b,c\nmean,1.5,,2\nsum,13.5,,6\n",
      // A header whose cells end with a colon.
      "Name:,Phone:\nDana Levi,050-1111111\nOmer Cohen,052-2222222\n",
      "Q1:,Q2:,Q3:\n10,20,30\n40,50,60\n",
      // A one-cell first row over rows that hold no data under a header: words, years, dates.
      "Word,,\napple,תפוח,noun\nrun,לרוץ,verb\nblue,כחול,adjective\n",
      "Inception,,\nDune,Villeneuve,2021\nHer,Jonze,2013\nArrival,Villeneuve,2016\n",
      "Dana Levi,,\nOmer Cohen,15/03/2026,Haifa\nNoa Mizrahi,16/03/2026,Akko\n",
      "01/03/2026,,,\n02/03/2026,Dana,login,ok\n03/03/2026,Omer,logout,ok\n",
      "Opening,,\nBudget,Omer,10:05\nSummary,Dana,10:40\n",
      "city\nDana\tHaifa\nOmer\tEilat\nNoa\tAkko\n",
      "comment\nGreat app\nSlow, but works\nNice, fast\n",
      // A database client's frame, not a title.
      "+----+------------+--------+\n| id | name       | amount |\n+----+------------+--------+\n|  1 | Dana Levi  |  12.50 |\n|  2 | Omer Cohen |   7.25 |\n+----+------------+--------+\n",
      "",
    ];
    for (const text of plain) expect(delimitedLayout(text), JSON.stringify(text)).toBeUndefined();
  });

  it("lays out rows between a title and a wider header, a header with a blank corner, and a header over an empty row", () => {
    expect(delimitedLayout("Bank statement,,\nRegion,North\nDate,Description,Amount\n01/03/2026,Salary,12500.00\n02/03/2026,Rent,-5200.00\n")?.text).toBe(
      "Bank statement\nRegion · North\n\n| Date | Description | Amount |\n| --- | --- | --- |\n| 01/03/2026 | Salary | 12500.00 |\n| 02/03/2026 | Rent | -5200.00 |\n",
    );
    const statement = 'Northwind Bank - Statement,,,\nAccount number,123-456789,,\nDate,Description,Amount,Balance\n02/03/2026,Salary,"5,800.00","10,050.00"\n03/03/2026,Rent,"-1,950.00","8,100.00"\nTotal,,"3,850.00",\n';
    expect(delimitedLayout(statement)?.text).toBe(
      "Northwind Bank - Statement\nAccount number · 123-456789\n\n| Date | Description | Amount | Balance |\n| --- | --- | --- | --- |\n| 02/03/2026 | Salary | 5,800.00 | 10,050.00 |\n| 03/03/2026 | Rent | -1,950.00 | 8,100.00 |\n\nTotal · Amount: 3,850.00\n",
    );
    expect(delimitedLayout("Budget 2026\n,Amount\nRent,5200\nFood,\nFuel,800\nTotal,6000\n")?.text).toBe(
      "Budget 2026\n\n|  | Amount |\n| --- | --- |\n| Rent | 5200 |\n| Food |  |\n| Fuel | 800 |\n\nTotal · Amount: 6000\n",
    );
    expect(delimitedLayout("Statement December 2026\nDate,Payee,Amount\n\n01/12/26,Grocer,12.50\n02/12/26,Taxi,48.00\n")?.text).toBe(
      "Statement December 2026\n\n| Date | Payee | Amount |\n| --- | --- | --- |\n| 01/12/26 | Grocer | 12.50 |\n| 02/12/26 | Taxi | 48.00 |\n",
    );
    expect(delimitedLayout("Date,Payee,Amount\n\n01/12/26,Grocer,12.50\n02/12/26,Taxi,48.00\nTotal,,60.50\n")?.text).toBe(
      "| Date | Payee | Amount |\n| --- | --- | --- |\n| 01/12/26 | Grocer | 12.50 |\n| 02/12/26 | Taxi | 48.00 |\n\nTotal · Amount: 60.50\n",
    );
  });

  it("reads rows after a subtotal and an empty row as more rows of the table, each total a line under it", () => {
    const text = "Statement 12-345,,,\nDate,Description,Debit,Credit\n01/01/26,Salary,,12500.00\n05/01/26,Rent,5200.00,\nTotal January,,5200.00,12500.00\n,,,\n01/02/26,Salary,,12500.00\n09/02/26,Super,430.50,\nTotal February,,430.50,12500.00\n";
    expect(delimitedLayout(text)?.text).toBe(
      [
        "Statement 12-345",
        "",
        "| Date | Description | Debit | Credit |",
        "| --- | --- | --- | --- |",
        "| 01/01/26 | Salary |  | 12500.00 |",
        "| 05/01/26 | Rent | 5200.00 |  |",
        "| 01/02/26 | Salary |  | 12500.00 |",
        "| 09/02/26 | Super | 430.50 |  |",
        "",
        "Total January · Debit: 5200.00 · Credit: 12500.00",
        "",
        "Total February · Debit: 430.50 · Credit: 12500.00",
        "",
      ].join("\n"),
    );
  });

  it("keeps the total sign when a note under the total starts with a total word", () => {
    expect(delimitedLayout('תיאור,כמות,סכום\nעט,1,3.00\nמחברת,2,4.00\nסה"כ,,7.00\nסה"כ כולל מע"מ\n')?.text).toBe(
      '| תיאור | כמות | סכום |\n| --- | --- | --- |\n| עט | 1 | 3.00 |\n| מחברת | 2 | 4.00 |\n\nסה"כ · סכום: 7.00\nסה"כ כולל מע"מ\n',
    );
  });

  it("reads cells as keyhole will: without the invisible characters it drops, a quote opened after any whitespace", () => {
    // A zero-width space after each amount (copied from a web page): still amounts, and the total adds up.
    expect(delimitedLayout("Statement March 2026\r\nDate,Description,Amount\r\n2026-03-01,Rent,800.00\u200b\r\n2026-03-02,Groceries,45.30\u200b\r\nTotal,,845.30\u200b\r\n")?.text).toBe(
      "Statement March 2026\n\n| Date | Description | Amount |\n| --- | --- | --- |\n| 2026-03-01 | Rent | 800.00 |\n| 2026-03-02 | Groceries | 45.30 |\n\nTotal · Amount: 845.30\n",
    );
    expect(delimitedLayout('Customer list\r\nName,City,Amount\r\n\u00a0"Levi, Dana",Haifa,10\r\n"Cohen, Omer",Eilat,20\r\n')?.text).toBe(
      "Customer list\n\n| Name | City | Amount |\n| --- | --- | --- |\n| Levi, Dana | Haifa | 10 |\n| Cohen, Omer | Eilat | 20 |\n",
    );
    expect(delimitedSheet('\ufeff"Levi, Dana",Haifa\n', ",").rows).toEqual([["Levi, Dana", "Haifa"]]);
  });

  it("chooses the separator as keyhole does, and leaves a file as it is when its records say otherwise", () => {
    // Tab-separated tickets whose quoted bodies hold line breaks and commas: keyhole picks the tab
    // from its first 15 lines, though the bodies' lines are more; it reads the file right as it is.
    const lines = ["Hello team,", "the printer on floor 2 stops after one page.", "I tried turning it off and on again, but nothing changed.", "It shows error 0x51, sometimes 0x53.", "Could someone look today?", "We need it for invoices, payroll and reports.", "Thanks,", "Dana"];
    const quick = Array.from({ length: 10 }, (_, i) => `${100 + i}\t2026-03-0${(i % 9) + 1}\tPassword reset\tDone\t0.5`);
    const long = Array.from({ length: 10 }, (_, i) => `${200 + i}\t2026-03-1${i}\tPrinter\t"${lines.slice(0, 5 + (i % 4)).join("\n")}"\t${(i % 3) + 1}`);
    const tickets = ["Id\tCreated\tSubject\tBody\tHours", ...quick, ...long, ""].join("\n");
    expect(delimitedLayout(tickets)).toBeUndefined();
    expect(delimitedLayout(`Tickets\n\n${tickets}`)).toBeUndefined();
    // When the records agree, a quoted cell's line break is a space in its row.
    expect(delimitedLayout('Report\n\nId\tBody\tHours\n1\t"Short\nnote"\t2\n2\tDone\t1\n')?.text).toBe("Report\n\n| Id | Body | Hours |\n| --- | --- | --- |\n| 1 | Short note | 2 |\n| 2 | Done | 1 |\n");
  });

  it("reads every kind of line end alike: CR LF, Python's CR CR LF on Windows, CR alone", async () => {
    const statement = readFileSync(new URL("statement.csv", FIXTURES), "utf8");
    for (const end of ["\n", "\r\r\n", "\r"]) {
      expect(delimitedLayout(statement.replace(/\r\n/g, end))?.text, JSON.stringify(end)).toBe(STATEMENT_MARKDOWN);
      // A quoted header (נ"ע), then plain rows: still one plain table.
      const tax = TAX_CSV.replace(/\n/g, end);
      expect(await upload("tax.csv", utf8(tax)), JSON.stringify(end)).toEqual({ name: "tax.csv", mimeType: "text/csv", bytes: utf8(tax) });
    }
    expect(delimitedSheet('a,"b, c"\r\r\nd,e\r\r\nf,g\r\r\n', ",").rows).toEqual([["a", "b, c"], ["d", "e"], ["f", "g"]]);
    expect(delimitedLayout("sep=;\r\r\nDate;Amount\r\r\n01/03/26;12,50\r\r\n")?.text).toBe('Date,Amount\n01/03/26,"12,50"\n');
    // Mac CR lines with a line break inside a cell (an LF): one row per CR.
    const mac = ["Expenses report", "", "Date,Item,Amount", '01/03/26,"Desk\nwith drawers",250.00', "02/03/26,Chair,80.00", "03/03/26,Lamp,25.00"].join("\r");
    expect(delimitedLayout(`${mac}\r`)?.text).toBe("Expenses report\n\n| Date | Item | Amount |\n| --- | --- | --- |\n| 01/03/26 | Desk with drawers | 250.00 |\n| 02/03/26 | Chair | 80.00 |\n| 03/03/26 | Lamp | 25.00 |\n");
    // A run of 30,000 empty CR lines, then a row: in one pass too (it once took seconds).
    const start = performance.now();
    expect(delimitedSheet(`Name,Amount\rDana,10\r${"\r".repeat(30_000)}Omer,20\r`, ",").rows.filter((row) => row.some(Boolean))).toEqual([["Name", "Amount"], ["Dana", "10"], ["Omer", "20"]]);
    expect(performance.now() - start).toBeLessThan(1000);
    // In one pass: 100,000 CR lines and an LF at the end used to take a minute.
    const rows = Array.from({ length: 100_000 }, (_, i) => `2026-03-${String((i % 28) + 1).padStart(2, "0")},"Payee ${i}",${i % 997}.50`);
    expect(delimitedLayout(`Date,Payee,Amount\r${rows.join("\r")}\n`)).toBeUndefined();
  });

  it("reads a quote that nothing closes as text, so the rows after it stay rows", () => {
    expect(delimitedLayout('Orders\n\nDate,Item,Amount\n01/03/26,"Deluxe box,5.00\n02/03/26,Lamp,25.00\n')?.text).toBe(
      'Orders\n\n| Date | Item | Amount |\n| --- | --- | --- |\n| 01/03/26 | "Deluxe box | 5.00 |\n| 02/03/26 | Lamp | 25.00 |\n',
    );
  });

  it("leaves a CSV as it is when a row of its Markdown would be too long for keyhole to keep whole", async () => {
    const notes = Array.from({ length: 300 }, (_, i) => `word${i}`).join(" ");
    const text = `Orders report\n\nDate,Item,Amount\n01/03/26,"${notes}",1.00\n02/03/26,Pen,2.00\n`;
    expect(delimitedLayout(text)).toBeUndefined();
    expect(delimitedLayout(text.replace(notes, "Desk"))?.format).toBe("markdown");
  });

  it("lays out labels and values side by side above the table, and leaves a 100,000-cell row under a title as it is", () => {
    expect(delimitedLayout("Account:,12-345-678,Period:,March 2026\nDate,Description,Amount,Balance\n01/03/26,Salary,12500,13500\n")?.text).toBe(
      "Account: 12-345-678 · Period: March 2026\n\n| Date | Description | Amount | Balance |\n| --- | --- | --- | --- |\n| 01/03/26 | Salary | 12500 | 13500 |\n",
    );
    // A title over a header, and a row too long for keyhole to keep whole: as it is, at once (this once
    // took a minute). Narrow, the same file is laid out.
    const header = Array.from({ length: 100_000 }, (_, i) => `S${i}`).join(",");
    const values = Array.from({ length: 100_000 }, (_, i) => String(i % 997)).join(",");
    expect(delimitedLayout(`Sensor readings\n${header}\n${values}\n`)).toBeUndefined();
    expect(delimitedLayout("Sensor readings\nS0,S1,S2\n1,2,3\n")?.format).toBe("markdown");
  });

  it("lays out a CSV split by empty rows only into tables under headers of their own (500 random files)", () => {
    // mulberry32: the same files on every run.
    let seed = 20261211;
    const random = (): number => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const WORDS = ["Name", "City", "Dana", "Omer", "Haifa", "Pending", "Total Wine", "a b"];
    const VALUES = ["12", "1,200.00", "01/02/26", "-5", ""];
    const pick = (list: readonly string[]): string => list[Math.floor(random() * list.length)] ?? "";
    /** A cell of a column of values (`numeric`) or of words: one in ten of the other kind. */
    const cell = (numeric = random() < 0.5): string => pick(random() < 0.9 === numeric ? VALUES : WORDS);
    let laid = 0;
    for (let n = 0; n < 500; n += 1) {
      const width = 2 + Math.floor(random() * 3);
      // Every other file is two or three sections, each under a header of other words, its values
      // in other columns than the section above's; the rest are cells at random.
      const sections = n % 2 === 0 ? 2 + Math.floor(random() * 2) : 1;
      const rows: string[][] = [];
      for (let section = 0; section < sections; section += 1) {
        if (section > 0) rows.push([]);
        rows.push(Array.from({ length: width }, (_, i) => WORDS[(n + 3 * section + i) % WORDS.length] ?? ""));
        for (let r = 0; r < 2 + Math.floor(random() * 8); r += 1) {
          rows.push(random() < 0.15 ? [] : Array.from({ length: width }, (_, i) => (sections === 1 ? cell() : cell((i + section) % 2 === 1))));
        }
      }
      const text = rows.map((row) => row.map((value) => (value.includes(",") ? `"${value}"` : value)).join(",")).join("\n");
      const result = delimitedLayout(text);
      if (!result) continue;
      laid += 1;
      // Laid out by its empty rows alone: tables only, and every cell is still there.
      expect(result.text, text).not.toMatch(/^[^|#\n]/m);
      for (const value of rows.flat().filter(Boolean)) expect(result.text, text).toContain(value);
      // Each table under a header of the file: its first row, or a row right after an empty row, in order.
      const starts = rows.filter((row, i) => row.some(Boolean) && (i === 0 || !rows[i - 1]?.some(Boolean))).map((row) => row.filter(Boolean).join("\u0001"));
      const heads = result.text
        .split("\n")
        .filter((_, i, lines) => lines[i + 1]?.startsWith("| ---"))
        .map((line) => line.slice(2, -2).split(" | ").map((cell) => cell.trim()).filter(Boolean).join("\u0001"));
      let from = 0;
      for (const head of heads) {
        from = starts.indexOf(head, from) + 1;
        expect(from, text).toBeGreaterThan(0);
      }
    }
    // About a quarter of the files are laid out, so the checks above run on many.
    expect(laid).toBeGreaterThan(100);
  });

  it("takes Excel's sep= line off, and reads the rest with the separator it names", async () => {
    expect(delimitedLayout("sep=;\r\nDate;Amount\r\n01/03/26;12,50\r\n")).toEqual({ format: "csv", sheets: 1, tables: 1, text: 'Date,Amount\n01/03/26,"12,50"\n' });
    expect(delimitedLayout('"sep=,"\nReport\nDate,Amount\n01/03/26,5\n')?.text).toBe("Report\n\n| Date | Amount |\n| --- | --- |\n| 01/03/26 | 5 |\n");
    expect(await upload("export.csv", utf8("sep=;\nDate;Amount\n01/03/26;5\n"))).toEqual({ name: "export.csv", text: "Date,Amount\n01/03/26,5\n", format: "csv", mimeType: "text/csv" });
    // As other programs pass the line on: padded with separators, quoted, indented, after a second byte order mark.
    for (const hint of ["sep=;;;", '"sep=;";;', " sep=;", "\ufeff\ufeffsep=;"]) {
      expect(delimitedLayout(`${hint}\r\nDate;Item;Amount\r\n01/03/26;Coffee, large;12,50\r\n`)?.text, hint).toBe('Date,Item,Amount\n01/03/26,"Coffee, large","12,50"\n');
    }
    // A file that is only the line stays as it is.
    expect(delimitedLayout("sep=;\r\n")).toBeUndefined();
  });

  it("lays out a title above the header, whatever the separator", () => {
    expect(delimitedLayout("Report for March;;\nDate;Amount;Note\n01/03/26;12,50;x\n")?.text).toBe(
      "Report for March\n\n| Date | Amount | Note |\n| --- | --- | --- |\n| 01/03/26 | 12,50 | x |\n",
    );
    expect(delimitedLayout("Report\n\nDate\tAmount\n01/03/26\t5\n")?.text).toBe("Report\n\n| Date | Amount |\n| --- | --- |\n| 01/03/26 | 5 |\n");
  });

  it("keeps comment lines above an export as escaped text", () => {
    const text = "# ----------------------------------------\n# Sessions report\n# ----------------------------------------\n\nPage,Views\n/home,120\n/about,30\n";
    expect(delimitedLayout(text)?.text).toBe(
      "\\# ----------------------------------------\n\\# Sessions report\n\\# ----------------------------------------\n\n| Page | Views |\n| --- | --- |\n| /home | 120 |\n| /about | 30 |\n",
    );
  });

  it("lays out a CSV whose only sign of a layout is a total row last", () => {
    expect(delimitedLayout("Item,Qty,Price\nPen,2,3.50\nPad,1,3.50\nTotal,,7.00\n")?.text).toBe(
      "| Item | Qty | Price |\n| --- | --- | --- |\n| Pen | 2 | 3.50 |\n| Pad | 1 | 3.50 |\n\nTotal · Price: 7.00\n",
    );
    // A total that does not add up may be a row of the table: the file goes in as it is.
    expect(delimitedLayout("Item,Qty,Price\nPen,2,3.50\nTotal,,7.00\n")).toBeUndefined();
    // The total word alone, with every value filled: only when they add up, whatever the number format.
    expect(delimitedLayout("Category,Amount\nFood,100\nRent,200\nTotal,300\n")?.text).toBe("| Category | Amount |\n| --- | --- |\n| Food | 100 |\n| Rent | 200 |\n\nTotal · Amount: 300\n");
    expect(delimitedLayout('Month;Amount\nJanuary;1.200,50\nFebruary;1.100,25\nסה"כ;2.300,75\n* Not an official document\n')?.text).toBe(
      '| Month | Amount |\n| --- | --- |\n| January | 1.200,50 |\n| February | 1.100,25 |\n\nסה"כ · Amount: 2.300,75\n* Not an official document\n',
    );
    expect(delimitedLayout("Month,Amount\nJan,1200\nFeb,1100\n\nTotal,2300\n")?.text).toBe("| Month | Amount |\n| --- | --- |\n| Jan | 1200 |\n| Feb | 1100 |\n\nTotal · Amount: 2300\n");
    // A year alone above the header is a title; a phone list's title too, though its rows hold no number.
    expect(delimitedLayout("2026,,\nMonth,Amount,\nJan,100,\nFeb,200,\n")?.text).toBe("2026\n\n| Month | Amount |\n| --- | --- |\n| Jan | 100 |\n| Feb | 200 |\n");
    expect(delimitedLayout("Phone list,,\nName,Phone,Email\nDana,050-1111111,dana@example.com\n")?.format).toBe("markdown");
  });

  it("reads amounts in the formats sheets write them", () => {
    const amounts: [string, number | undefined][] = [
      ["1,234.56", 1234.56], ["1.234,56", 1234.56], ["1'234.50", 1234.5], ["1.234.567", 1234567], ["12,500", 12500], ["12,50", 12.5],
      ["(500)", -500], ["1,234.56-", -1234.56], ["- 5", -5], ["+5", 5], ["₪ 5", 5], ["12%", 12], ["0,250", 0.25], ["0,125 ₽", 0.125],
      ["3 700,00 ₽", 3700], ["CHF 495.00", 495], ["R$ 1.245,50", 1245.5], ["1.245,50 kr.", 1245.5], ["370.00 ر.س", 370], ["−5,212.00", -5212], ["AED -12.50", -12.5],
      ["01/03/2026", undefined], ["2026-03-01", undefined], ["1,2,3", undefined], [".", undefined], ["%", undefined], ["-", undefined], ["", undefined],
    ];
    for (const [cell, value] of amounts) expect(amountOf(cell), cell).toBe(value);
  });

  it("numbers two tables in one CSV", () => {
    const text = "Category,Count,Total\nFood,12,830.00\nFuel,3,610.00\n\nDate,Description,Amount\n01/02/26,Super,120.00\n";
    expect(delimitedLayout(text)).toMatchObject({ format: "markdown", tables: 2 });
    expect(delimitedLayout(text)?.text).toContain("### Table 2\n\n| Date | Description | Amount |");
  });

  /** aggregate_table's values for table `table` of a CSV upload. */
  async function sums(text: string, metrics: string[], table?: number, section?: string) {
    const doc = await ingestDocument(await upload("upload.csv", utf8(text)));
    return (await aggregateTable(doc, aggregate(metrics, table, section))).groups[0]?.values;
  }

  it("leaves a CSV as it is when a record after an empty row holds a word where the table holds numbers", () => {
    for (const text of [
      "Name,Department,Salary\nDana Levi,R&D,18000\nOmer Cohen,Sales,15000\n,,\nNoa Peretz,HR,pending\nLior Ben,Support,12000\n",
      "Student,Quiz 1,Quiz 2\nDana,90,85\nOmer,78,88\n\nNoa,absent,absent\nLior,95,91\nTamar,82,79\n",
      "Plan,Price,Users\nBasic,9.99,1\nTeam,29.99,5\n\nCommunity,Free,unlimited\nEnterprise,499.00,100\n",
      "Runner,Club,Time\nDana,Haifa RC,0:45:12\nOmer,Eilat RC,0:47:30\n\nNoa,Akko RC,DNF\nLior,Haifa RC,0:51:02\n",
      "Site,Pollutant,Value\nNorth,PM10,34\nSouth,PM10,41\n\nEast,PM10,<5\nWest,PM10,29\n",
      "שם,כיתה,ציון\nדנה,ח1,90\nעומר,ח1,85\n,,\nנועה,ח2,פטור\nליאור,ח2,77\nתמר,ח2,88\n",
      "Name\tTeam\tDays\nDana\tA\t3\nOmer\tB\t5\n\nNoa\tA\tsick\nLior\tB\t2\n",
      // A column left empty after the record, or a status word above or below it.
      "Student,Quiz 1,Quiz 2\nDana,90,85\nOmer,78,88\n\nNoa,absent,absent\nLior,95,\n",
      "Name,Department,Salary,Bonus\nDana Levi,R&D,18000,2000\nOmer Cohen,Sales,15000,1500\n,,,\nNoa Peretz,HR,pending,pending\nLior Ben,Support,12000,\n",
      "Name,Department,Salary\nDana Levi,R&D,18000\nOmer Cohen,Sales,on leave\nNoa Peretz,HR,15000\nTal Mor,Ops,14000\n,,\nLior Ben,Support,pending\nAvi Dor,Support,12000\n",
      "Student,Quiz 1,Quiz 2\nDana,90,85\nOmer,78,88\nNoa,absent,80\nTal,66,70\n\nLior,absent,absent\nTamar,95,91\nAvi,82,79\nElla,88,90\n",
    ]) {
      expect(delimitedLayout(text), text).toBeUndefined();
    }
    // Tables that share header words, or hold other kinds of values, still split: words where the
    // table above holds numbers, or numbers in fewer columns under a narrower header.
    expect(delimitedLayout("Region,Rep,Q1\nNorth,Dana,100\nSouth,Omer,80\n\nRegion,Rep,Q2\nNorth,Dana,120\nSouth,Omer,90\n")?.tables).toBe(2);
    expect(delimitedLayout("Name,Q1,Q2\nDana,90,85\nOmer,78,88\n\nRegion,Code,Units\nNorth,N1,120\nSouth,S1,80\n")?.tables).toBe(2);
    expect(delimitedLayout("Student,Quiz 1,Quiz 2\nDana,90,85\nOmer,78,88\nNoa,80,70\n\nStatistic,Value\nMean,84\nMax,90\n")?.tables).toBe(2);
    expect(delimitedLayout("Item,Qty,Price\nPen,2,3.50\nPad,5,4.00\nInk,1,9.90\n\nCurrency,Rate\nUSD,3.7\nEUR,4.0\n")?.tables).toBe(2);
  });

  it("leaves a CSV as it is when its last row adds up only by chance", () => {
    for (const text of [
      // A category named Total amid a long table starts no section.
      "Answer,Wave,Respondents\nNo,1,40\nYes,1,60\nTotal,1,100\nNo,2,45\nYes,2,55\nTotal,2,100\n",
      'מין,שנה,מספר\nגברים,2025,490\nנשים,2025,510\nסה"כ,2025,1000\nגברים,2026,500\nנשים,2026,520\nסה"כ,2026,1020\n',
      // A name that starts with a total word, and two values that happen to add up.
      "Merchant,Category,Transactions,Amount\nCafe Nero,Food,1,13.50\nCity Parking,Transport,1,8.00\nTotal Wine & More,,2,45.67\n",
      "Artist,Album,Year,Copies\nBlink-182,Enema of the State,1999,1\nGreen Day,Dookie,1994,1\nSum 41,,2001,2\n",
      "Title,Director,Rating\nAlien,Scott,3.5\nBrazil,Gilliam,3.9\nTotal Recall,Verhoeven,7.5\n",
      // A record with an email in it.
      "Name,Email,Notes\nDana,dana@example.com,\nOmer,omer@example.com,\nTotal Fitness,info@example.com,2\n",
      // A count of the rows beside a word: a record, not a total that counts them.
      "Name,City,Notes\nDana,Haifa,\nOmer,Eilat,\nTotal Fitness,Akko,2\n",
      "Title,Director,Notes\nAlien,Scott,\nBrazil,Gilliam,\nTotal Recall,Verhoeven,2\n",
    ]) {
      expect(delimitedLayout(text), text).toBeUndefined();
    }
    // A count of the rows in a column they leave empty, and two values that add up.
    expect(delimitedLayout("Name,Phone\nDana,050-1234567\nOmer,\nTotal contacts,,2\n")?.text).toContain("\n\nTotal contacts · 2\n");
    expect(delimitedLayout("Date,Item,Qty,Amount\n01/03,A,1,1.00\n02/03,B,2,2.00\nTotal for March,,3,3.00\n")?.text).toContain("\n\nTotal for March · Qty: 3 · Amount: 3.00\n");
    // Real totals: three values or more, or a subtotal above that adds up too.
    expect(delimitedLayout("Date,Item,Amount\n01/03,A,1.00\n02/03,B,2.00\n03/03,C,3.00\nTotal for March,,6.00\n")?.text).toContain("\n\nTotal for March · Amount: 6.00\n");
    expect(delimitedLayout("Date,Item,Amount\n05/01/2026,Taxi,45.00\n12/01/2026,Hotel,450.00\n,,\nTotal January,,495.00\n,,\n03/02/2026,Train,30.00\n18/02/2026,Dinner,85.50\n,,\nTotal February,,115.50\n")?.text).toContain(
      "\n\nTotal February · Amount: 115.50\n",
    );
  });

  it("leaves a CSV as it is when the title rule would take a record for the header", () => {
    for (const text of [
      "Time:,Event\nTBD,Welcome\n09:30,Keynote\n10:30,Break\n11:00,Workshop\n",
      "Name:,Phone\nDana Levi,N/A\nOmer Cohen,050-1111111\nNoa Peretz,054-3333333\n",
      "Dana Levi,,\nOmer Cohen,N/A,Haifa\nNoa Mizrahi,16/03/2026,Akko\nLior Ben,17/03/2026,Eilat\n",
      "comment\nGreat app\nSlow, but works\nNice, fast\nWorth it, 10\nLove it\n",
      // A pandas Series with a named index: its first record is no header under a title in column B.
      ",email\nDana,missing\nOmer,omer@example.com\nNoa,noa@example.com\n",
      ",phone\nDana,ask reception\nOmer,050-1111111\nNoa,052-2222222\n",
    ]) {
      expect(delimitedLayout(text), text).toBeUndefined();
    }
    expect(delimitedLayout("Phone list,\nName,Phone\nDana Levi,N/A\nOmer Cohen,050-1111111\nNoa Peretz,054-3333333\n")?.text).toContain("Phone list\n\n| Name | Phone |");
    // A title in column B over numbers is one.
    expect(delimitedLayout(",Prices\nItem,Price\nPen,3.50\nPad,4.00\n")?.text).toBe("Prices\n\n| Item | Price |\n| --- | --- |\n| Pen | 3.50 |\n| Pad | 4.00 |\n");
  });

  it("reads the footer under a total as text: debits and credits, a closing balance, VAT, a print date", async () => {
    const statement =
      'Northwind Bank - Statement March 2026,,,,\nDate,Description,Debit,Credit,Balance\n01/03/2026,Salary,,"12,500.00","15,000.00"\n05/03/2026,Rent,"5,200.00",,"9,800.00"\n10/03/2026,Grocer,430.50,,"9,369.50"\nTotal debits,,"5,630.50",,\nTotal credits,,,"12,500.00",\nClosing balance,,,,"9,369.50"\n';
    expect(delimitedLayout(statement)?.text).toContain("\n\nTotal debits · Debit: 5,630.50\nTotal credits · Credit: 12,500.00\nClosing balance · Balance: 9,369.50\n");
    expect(await sums(statement, ["count", "sum:Debit", "sum:Credit"])).toEqual({ count: 3, "sum:Debit": 5630.5, "sum:Credit": 12500 });
    const invoice = "Invoice 2026-0042,,,\nItem,Qty,Unit price,Amount\nPen,2,3.50,7.00\nPad,1,4.00,4.00\nInk,3,2.00,6.00\nSubtotal,,,17.00\nVAT 17%,,,2.89\nTotal,,,19.89\n";
    expect(await sums(invoice, ["count", "sum:Amount"])).toEqual({ count: 3, "sum:Amount": 17 });
    expect(await sums(invoice.slice(invoice.indexOf("\n") + 1), ["count", "sum:Amount"])).toEqual({ count: 3, "sum:Amount": 17 });
    expect(await sums("Receipts March 2026,,\nDate,Item,Amount\n01/03/2026,Coffee,4.50\n02/03/2026,Lunch,60.00\nTotal,,64.50\nPrinted on,01/04/2026,\n", ["count", "sum:Amount"])).toEqual({ count: 2, "sum:Amount": 64.5 });
    // A label and a word, a long footer, a sign-off; a date names no column.
    const paid = "Invoice 2026-0043,,,\nItem,Qty,Unit price,Amount\nPen,2,3.50,7.00\nPad,1,4.00,4.00\nSubtotal,,,11.00\nVAT 17%,,,1.87\nTotal,,,12.87\n";
    expect(delimitedLayout(`${paid}Payment method,,,Credit card\n`)?.text).toContain("\n\nSubtotal · Amount: 11.00\nVAT 17% · Amount: 1.87\nTotal · Amount: 12.87\nPayment method · Credit card\n");
    expect(delimitedLayout(`${paid}Due date,,,15/04/2026\n`)?.text).toContain("\nTotal · Amount: 12.87\nDue date · 15/04/2026\n");
    expect(await sums('Statement March 2026,,,\nDate,Description,Amount,Balance\n01/03/2026,Salary,"12,500.00","15,000.00"\n05/03/2026,Rent,"-5,200.00","9,800.00"\nTotal,,"7,300.00",\nCurrency,,ILS,\n', ["count", "sum:Amount"])).toEqual({
      count: 2,
      "sum:Amount": 7300,
    });
    const quote = "Quote Q-19,,,\nItem,Qty,Unit price,Amount\nDesk,1,400.00,400.00\nChair,2,50.00,100.00\nSubtotal,,,500.00\nDiscount,,,-50.00\nShipping,,,10.00\nHandling,,,5.00\nInsurance,,,3.00\nVAT 17%,,,79.39\nTotal,,,547.39\nPaid,,,100.00\nBalance due,,,447.39\n";
    expect(await sums(quote, ["count", "sum:Amount"])).toEqual({ count: 2, "sum:Amount": 500 });
    expect(await sums("Date,Item,Amount\n01/03/26,Taxi,45.00\n02/03/26,Hotel,450.00\nTotal,,495.00\nSignature:,Date:,\n", ["count", "sum:Amount"])).toEqual({ count: 2, "sum:Amount": 495 });
  });

  it("reads the rows after a subtotal amid a table as more of its rows, each total a line under it", async () => {
    const months =
      "Expense report 2026,,\nDate,Item,Amount\n05/01/2026,Taxi,45.00\n12/01/2026,Hotel,450.00\nTotal January,,495.00\n03/02/2026,Train,30.00\n18/02/2026,Dinner,85.50\nTotal February,,115.50\nGrand total,,610.50\n";
    expect(await sums(months, ["count", "sum:Amount"])).toEqual({ count: 4, "sum:Amount": 610.5 });
    expect(delimitedLayout(months)?.text).toContain("| 18/02/2026 | Dinner | 85.50 |\n\nTotal January · Amount: 495.00\n\nTotal February · Amount: 115.50\nGrand total · Amount: 610.50\n");
    // Right above a copy of the header, a subtotal names its columns; the copy is dropped.
    const copies = "Statement 2026,,\nDate,Item,Amount\n05/01/2026,Taxi,45.00\n12/01/2026,Hotel,450.00\nTotal January,,495.00\nDate,Item,Amount\n03/02/2026,Train,30.00\n18/02/2026,Dinner,85.50\nTotal February,,115.50\n";
    expect(delimitedLayout(copies)).toMatchObject({ tables: 1, text: expect.stringContaining("| 18/02/2026 | Dinner | 85.50 |\n\nTotal January · Amount: 495.00\n\nTotal February · Amount: 115.50\n") });
    const credits = "Statement 2026,,,\nDate,Item,Debit,Credit\n05/01/2026,Taxi,45.00,\n12/01/2026,Salary,,1000.00\nTotal January,,45.00,1000.00\nDate,Item,Debit,Credit\n03/02/2026,Train,30.00,\n18/02/2026,Refund,,85.50\n";
    expect(delimitedLayout(credits)?.text).toContain("\n\nTotal January · Debit: 45.00 · Credit: 1000.00\n");
    expect(await sums(credits, ["count", "sum:Debit"])).toEqual({ count: 4, "sum:Debit": 75 });
  });

  it("reads the rows of each group after its subtotal as more rows of the table, narrower than it or not, and keeps a footer as text", async () => {
    const budget = "Category,Budget,Actual,Notes\nRent,5200,5200,\nUtilities,400,380,\nTotal housing,5600,5580,\nGroceries,1500,1620,\nDining out,400,350,\nTotal food,1900,1970,\nTotal,7500,7550,\n";
    expect(await sums(budget, ["count", "sum:Budget"])).toEqual({ count: 4, "sum:Budget": 7500 });
    expect(delimitedLayout(budget)?.text).toContain("\n\nTotal housing · Budget: 5600 · Actual: 5580\n\nTotal food · Budget: 1900 · Actual: 1970\nTotal · Budget: 7500 · Actual: 7550\n");
    const quote = "Quote Q-18,,,\nItem,Qty,Unit price,Amount\nDesk,1,400.00,400.00\nChair,2,50.00,100.00\nSubtotal furniture,,,500.00\nInstallation,,,80.00\nDelivery,,,20.00\nSubtotal services,,,100.00\nTotal,,,600.00\n";
    expect(await sums(quote, ["count", "sum:Amount"])).toEqual({ count: 4, "sum:Amount": 600 });
    const hours = "Hours by team,,,\nEmployee,Jan,Feb,Mar\nDana,10,12,8\nOmer,6,,9\nTotal team A,16,12,17\nNoa,5,7,\nLior,,4,3\nTotal team B,5,11,3\nTotal,21,23,20\n";
    expect(await sums(hours, ["count", "sum:Feb"])).toEqual({ count: 4, "sum:Feb": 23 });
    // Taxes, charges and payments after a total: its footer, though a total closes them.
    for (const text of [
      "Invoice 7,,,\nItem,Qty,Unit price,Amount\nDesk,1,400.00,400.00\nChair,2,50.00,100.00\nSubtotal,,,500.00\nGST 5%,,,25.00\nPST 7%,,,35.00\nTotal tax,,,60.00\nTotal,,,560.00\n",
      "Facture 9,,,\nArticle,Qte,Prix,Montant\nBureau,1,400.00,400.00\nChaise,2,50.00,100.00\nTotal HT,,,500.00\nTVA 5.5%,,,5.50\nTVA 20%,,,80.00\nTotal TVA,,,85.50\nTotal TTC,,,585.50\n",
      "Receipt 7,,,\nItem,Qty,Unit price,Amount\nDesk,1,400.00,400.00\nChair,2,50.00,100.00\nTotal,,,500.00\nPaid cash,,,300.00\nPaid card,,,200.00\nTotal paid,,,500.00\n",
    ]) {
      expect(delimitedLayout(text)?.tables, text).toBe(1);
      expect(await sums(text, ["count"]), text).toEqual({ count: 2 });
    }
  });

  it("reads subtotals of durations, perhaps with a count, and a subtotal over the last row as lines under the table", async () => {
    const weeks = "Timesheet March 2026,,,\nDate,Project,Hours,Pay\n02/03/2026,Apollo,8:00,400.00\n03/03/2026,Apollo,7:30,375.00\nTotal week 10,,15:30,775.00\n09/03/2026,Zeus,8:00,400.00\n10/03/2026,Zeus,6:45,337.50\nTotal week 11,,14:45,737.50\n";
    expect(await sums(weeks, ["count", "sum:Pay"])).toEqual({ count: 4, "sum:Pay": 1512.5 });
    const hours = "Timesheet March 2026,,,\nDate,Project,Hours,Notes\n02/03/2026,Apollo,8:00,\n03/03/2026,Apollo,7:30,\nTotal week 10,,15:30,\n09/03/2026,Zeus,8:00,\n10/03/2026,Zeus,6:45,\nTotal week 11,,14:45,\nTotal,,30:15,\n";
    expect(delimitedLayout(hours)?.text).toContain("| 10/03/2026 | Zeus | 6:45 |  |\n\nTotal week 10 · Hours: 15:30\n\nTotal week 11 · Hours: 14:45\nTotal · Hours: 30:15\n");
    expect(await sums(hours, ["count"])).toEqual({ count: 4 });
    const items = "Expense report 2026,,,\nDate,Item,Count,Amount\n05/01/2026,Taxi,,45.00\n12/01/2026,Hotel,,450.00\nTotal January,,2 items,495.00\n03/02/2026,Train,,30.00\n18/02/2026,Dinner,,85.50\nTotal February,,2 items,115.50\n";
    expect(await sums(items, ["count", "sum:Amount"])).toEqual({ count: 4, "sum:Amount": 610.5 });
    // One row after the last subtotal: one more row of the table.
    const last = "Expense report 2026,,\nDate,Item,Amount\n05/01/2026,Taxi,45.00\n12/01/2026,Hotel,450.00\nTotal January,,495.00\n03/02/2026,Train,30.00\n";
    expect(await sums(last, ["count", "sum:Amount"])).toEqual({ count: 3, "sum:Amount": 525 });
    // An agenda's "Sum up" adds nothing up: one table.
    expect(await sums("Agenda,,\nItem,Owner,Time\nOpening,Dana,0:30\nBudget,Omer,0:45\nSum up,,0:20\nOpening,Noa,0:30\nBudget,Tal,0:45\nSum up,,0:20\n", ["count"])).toEqual({ count: 6 });
  });

  it("sums a section across an empty row amid it (a page break) at its subtotal", async () => {
    const months = "Expense report 2026,,\nDate,Item,Amount\n05/01/2026,Taxi,45.00\n12/01/2026,Hotel,450.00\n,,\n20/01/2026,Lunch,15.00\nTotal January,,510.00\n03/02/2026,Train,30.00\n18/02/2026,Dinner,85.50\nTotal February,,115.50\n";
    expect(await sums(months, ["count", "sum:Amount"])).toEqual({ count: 5, "sum:Amount": 625.5 });
    expect(delimitedLayout(months)?.text).toContain("\n\nTotal January · Amount: 510.00\n\nTotal February · Amount: 115.50\n");
  });

  it("reads a label and its value above a copy of the header, at the top of a later section, as text", async () => {
    const orders = "Orders March 2026,,\nOrder 1,,\nCustomer,10044,\nItem,Qty,Amount\nPen,2,7.00\nPad,1,4.00\n,,\nOrder 2,,\nCustomer,10045,\nItem,Qty,Amount\nInk,3,6.00\nTape,1,2.00\n";
    expect(delimitedLayout(orders)?.text).toContain("\n\nOrder 2\nCustomer · 10045\n\n### Table 2\n\n| Item | Qty | Amount |\n| --- | --- | --- |\n| Ink | 3 | 6.00 |");
    expect(await sums(orders, ["count", "sum:Qty"], 2)).toEqual({ count: 2, "sum:Qty": 4 });
    const accounts = "Statement 2026,,\nAccount 1,,\nAccount number,1234567,\nCategory,Count,Amount\nFood,2,16.50\nFuel,1,50.00\n,,\nAccount 2,,\nAccount number,7654321,\nCategory,Count,Amount\nRent,1,5200.00\nPhone,1,45.00\n";
    expect(await sums(accounts, ["count", "sum:Count"], 2)).toEqual({ count: 2, "sum:Count": 2 });
    // One line each ("Order", "1001"): sections of one table.
    for (const total of ["Total,,11.00\n", ""]) {
      const order = `Orders March 2026,,\nOrder,1001,\nItem,Qty,Amount\nPen,2,7.00\nPad,1,4.00\n${total},,\nOrder,1002,\nItem,Qty,Amount\nInk,3,6.00\nTape,1,2.00\n`;
      expect(await sums(order, ["count", "sum:Qty"], undefined, "Order · 1002"), order).toEqual({ count: 2, "sum:Qty": 4 });
    }
    // Amid the rows too, a card's number and its brand over a copy of the header; each total stays
    // under its section's caption.
    const card = "Statement 2026,,\nDate,Merchant,Amount\n02/03/2026,Cafe,4.50\n05/03/2026,Pharmacy,12.00\nTotal,,16.50\n5678,Visa\nDate,Merchant,Amount\n03/03/2026,Books,30.00\n09/03/2026,Parking,8.00\nTotal,,38.00\n";
    expect(delimitedLayout(card)?.text).toContain("| 5678 · Visa | 09/03/2026 | Parking | 8.00 |\n\nStatement 2026\nTotal · Amount: 16.50\n\n5678 · Visa\nTotal · Amount: 38.00\n");
    expect(await sums(card, ["count", "sum:Amount"])).toEqual({ count: 4, "sum:Amount": 54.5 });
  });

  it("lays out a header over an empty row and one-cell captions as the header of each section", async () => {
    const budget = 'Budget 2026,,\n,Jan,Feb\n,,\nIncome,,\nSales,"1,000.00","1,200.00"\nServices,500.00,400.00\nTotal Income,"1,500.00","1,600.00"\n,,\nExpenses,,\nRent,800.00,800.00\nSupplies,100.00,150.00\nTotal Expenses,900.00,950.00\n,,\nNet Income,600.00,650.00\n';
    expect(await sums(budget, ["count", "sum:Jan"], 1)).toEqual({ count: 2, "sum:Jan": 1500 });
    expect(await sums(budget, ["count", "sum:Jan"], 2)).toEqual({ count: 2, "sum:Jan": 900 });
    expect(await sums("Budget 2026,,\n,Planned,Actual\n,,\nExpenses,,\nRent,800.00,800.00\nSupplies,100.00,150.00\nFuel,50.00,70.00\n", ["count", "sum:Planned"])).toEqual({ count: 3, "sum:Planned": 950 });
    const months = 'Statement 2026,,\nDate,Description,Amount\n,,\nMarch,,\n01/03/2026,Salary,"12,500.00"\n05/03/2026,Rent,"-5,200.00"\n,,\nApril,,\n01/04/2026,Salary,"12,500.00"\n05/04/2026,Rent,"-5,200.00"\n';
    expect(await sums(months, ["count", "sum:Amount"], undefined, "April")).toEqual({ count: 2, "sum:Amount": 7300 });
  });

  it("lays out a title over a header of times of day", async () => {
    expect(await sums("Sensor log 2026,,\nSensor,06:00,07:00\nA,1.5,2.0\nB,3.0,4.5\nC,2.5,3.5\n", ["count", "sum:06:00"])).toEqual({ count: 3, "sum:06:00": 7 });
    const shifts = "Sensor log 2026,,\nMorning,,\nSensor,06:00,07:00\nA,1.5,2.0\nB,3.0,4.5\n,,\nEvening,,\nSensor,18:00,19:00\nA,5.0,6.0\nB,7.0,8.5\n";
    expect(await sums(shifts, ["count", "sum:18:00"], 2)).toEqual({ count: 2, "sum:18:00": 12 });
  });

  it("reads rows after a note, a page footer or a balance line and an empty row as more rows of the table above", async () => {
    const pages =
      "Statement March 2026,,\nDate,Description,Amount\n01/03/2026,Coffee,4.50\n02/03/2026,Lunch,12.00\n03/03/2026,Taxi,48.00\nPage 1 of 2,,\n,,\n04/03/2026,Books,30.00\n05/03/2026,Cinema,40.00\n06/03/2026,Bakery,9.90\nPage 2 of 2,,\n";
    expect(await sums(pages, ["count", "sum:Amount"])).toEqual({ count: 6, "sum:Amount": 144.4 });
    expect(delimitedLayout(pages)?.text).toContain("| 06/03/2026 | Bakery | 9.90 |\n\nPage 1 of 2\n\nPage 2 of 2\n");
    const balances =
      'Statement 2026,,,\nDate,Description,Amount,Balance\n01/01/2026,Salary,"12,500.00","15,000.00"\n05/01/2026,Rent,"-5,200.00","9,800.00"\nClosing balance:,"9,800.00",,\n,,,\n01/02/2026,Salary,"12,500.00","22,300.00"\n05/02/2026,Rent,"-5,200.00","17,100.00"\n09/02/2026,Grocer,-430.50,"16,669.50"\nClosing balance:,"16,669.50",,\n';
    expect(await sums(balances, ["count", "sum:Amount"])).toEqual({ count: 5, "sum:Amount": 14169.5 });
  });

  it("lays out a title over a header with a blank corner, or over a row of labels wider than the table", async () => {
    expect(await sums("Sessions by channel,,\n,Sessions,Users\nOrganic,120,100\nDirect,,\nReferral,40,35\n", ["sum:Sessions", "sum:Users"])).toEqual({ "sum:Sessions": 160, "sum:Users": 135 });
    expect(await sums("Sales 2026,,,\n,,Jan,Feb\nNorth,Haifa,100,120\nNorth,Akko,80,90\nSouth,Eilat,50,60\n", ["sum:Jan"])).toEqual({ "sum:Jan": 230 });
    const wide =
      'Account statement,,,,,\nAccount:,12-345-678,Period:,March 2026,Currency:,ILS\nDate,Description,Amount,Balance,,\n01/03/2026,Salary,"12,500.00","15,000.00",,\n05/03/2026,Rent,"-5,200.00","9,800.00",,\n10/03/2026,Grocer,-430.50,"9,369.50",,\n';
    expect(await sums(wide, ["count", "sum:Amount"])).toEqual({ count: 3, "sum:Amount": 6869.5 });
  });

  it("reads the rows between a later section's caption and its header as text, not as its header", async () => {
    const cards = "Card statement,,\nCard ending 1234,,\nPeriod:,01/03/2026,31/03/2026\nDate,Merchant,Amount\n02/03/2026,Corner Cafe,4.50\n05/03/2026,City Pharmacy,12.00\n,,\nCard ending 5678,,\nPeriod:,01/03/2026,31/03/2026\nDate,Merchant,Amount\n03/03/2026,Book Depot,30.00\n09/03/2026,City Parking,8.00\n";
    expect(delimitedLayout(cards)?.text).toContain("Card ending 5678\nPeriod: 01/03/2026 · 31/03/2026\n\n### Table 2\n\n| Date | Merchant | Amount |");
    expect(await sums(cards, ["count", "sum:Amount"], 2)).toEqual({ count: 2, "sum:Amount": 38 });
    // A row like the table above's under a caption is a row of its own table.
    expect(await sums("Expenses 2026,,\nItem,Category,Amount\nPen,Office,3.00\nPad,Office,4.00\n,,\nApril,,\nDesk,Office,250.00\nGift,Other,-\nLamp,Office,25.00\n", ["count"], undefined, "April")).toEqual({ count: 3 });
  });

  it("lays out long files at once: many sections, a note far to the right, page breaks", () => {
    // Agenda days ending in "Sum up", which adds nothing up: each is tested against its table's running sums.
    const who = ["Dana", "Omer", "Noa", "Lior"];
    const agenda = ["Conference agenda 2026", "Topic,Speaker,Time,Minutes"];
    for (let day = 0; day < 2000; day += 1) agenda.push(`Opening,${who[day % 4]},09:00,5`, `Budget,${who[(day + 1) % 4]},09:05,20`, `Sum up,${who[(day + 3) % 4]},09:40,5`, "");
    expect(delimitedLayout(agenda.join("\n"))?.format).toBe("markdown");
    // One cell far to the right in one row of 50,000.
    const statement = ["Account statement 12-345", "Date,Description,Amount"];
    for (let i = 0; i < 50_000; i += 1) statement.push(`${String((i % 28) + 1).padStart(2, "0")}/03/26,Payee ${i},${(i % 97) + 1}.50${i === 5 ? `${",".repeat(16_381)}see note` : ""}`);
    expect(delimitedLayout(statement.join("\n"))?.format).toBe("markdown");
    // Copies of the header after each empty row (a printout's page breaks): one table, as it is.
    const pages: string[] = [];
    for (let page = 0; pages.length < 100_000; page += 1) {
      pages.push("Date,Item,Amount");
      for (let i = 0; i < 20; i += 1) pages.push(`2026-03-${String((i % 28) + 1).padStart(2, "0")},Item ${page},${(i % 9) + 1}.25`);
      pages.push("");
    }
    expect(delimitedLayout(pages.join("\n"))).toBeUndefined();
  });

  it("tests a subtotal of hours only against the rows since the last one, so a long timesheet is laid out at once", () => {
    // Weekly totals typed by hand that do not add up: each is tested against its own week's rows.
    const weeks = ["Timesheet 2026", "Date,Project,Hours,Notes"];
    for (let week = 0; week < 5000; week += 1) weeks.push("02/03/2026,Apollo,8:00,", "03/03/2026,Zeus,7:30,", `Total week ${week},,16:00,`);
    expect(delimitedLayout(weeks.join("\n"))).toMatchObject({ format: "markdown", tables: 1 });
  });

  it("lays out only files named or typed as CSV or TSV", async () => {
    const titled = utf8("Report\n\nDate,Amount\n01/03/26,5\n");
    expect((await upload("report.csv", titled, "")).format).toBe("markdown");
    expect((await upload("report.tsv", utf8("Report\n\nDate\tAmount\n01/03/26\t5\n"), "")).format).toBe("markdown");
    expect((await upload("report", titled, "text/csv")).format).toBe("markdown");
    expect(await upload("report.txt", titled, "text/plain")).toEqual({ name: "report.txt", mimeType: "text/plain", bytes: titled });
  });
});

describe("delimited text saved as .xls", () => {
  const utf16le = (text: string): Uint8Array => {
    const out = new Uint8Array(2 + text.length * 2);
    out.set([0xff, 0xfe]);
    for (let i = 0; i < text.length; i += 1) new DataView(out.buffer).setUint16(2 + i * 2, text.charCodeAt(i), true);
    return out;
  };

  it("reads Excel's UTF-16 'Unicode text' (tab-separated) as CSV", async () => {
    const result = await converted("report.xls", utf16le("שם\tסכום\r\nדנה\t1,200.00\r\n"));
    expect(result).toMatchObject({ source: "delimited", format: "csv", text: 'שם,סכום\nדנה,"1,200.00"\n' });
  });

  it("parses quoted fields with separators, quotes and line breaks", () => {
    expect(delimitedSheet('a;"b;c"\r\n"say ""hi""";"two\nlines"\n', ";").rows).toEqual([
      ["a", "b;c"],
      ['say "hi"', "two\nlines"],
    ]);
  });

  it("leaves an .xls that is plain prose to the text path", async () => {
    expect(await readSpreadsheet("notes.xls", utf8("Just a note.\nNothing tabular here.\n"))).toBeUndefined();
  });

  it("prefers tab and ';' to ',' as the separator, which decimal and thousands commas would tie", async () => {
    expect((await converted("export.xls", utf8("01.03.2026;-12,50;1234,56\n02.03.2026;-3,75;1230,81\n"))).text).toBe('01.03.2026,"-12,50","1234,56"\n02.03.2026,"-3,75","1230,81"\n');
    // Names and amounts with no header: labels and values, each a text line.
    expect((await converted("report.xls", utf16le("דנה\t1,200.00\r\nעומר\t3,400.00\r\n"))).text).toBe("דנה · 1,200.00\nעומר · 3,400.00\n");
  });

  it("reads Mac CR lines with a line break inside a cell", async () => {
    const result = await converted("report.xls", utf8('Date\tItem\tAmount\r01/03/26\t"Desk\nwith drawers"\t250.00\r02/03/26\tChair\t80.00\r'));
    expect(result.text).toBe("Date,Item,Amount\n01/03/26,Desk with drawers,250.00\n02/03/26,Chair,80.00\n");
  });
});

describe("text decoding", () => {
  const latin1 = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0));

  it("does not read Latin-1 accents as Hebrew", () => {
    const french = latin1("Crème brûlée, café au lait, déjà vu\n");
    expect(looksLikeHebrew(new TextDecoder("windows-1255").decode(french))).toBe(false);
    expect(decodeUploadText(french)).toBeUndefined();
  });

  it("uses a byte order mark, then a declared charset, then UTF-8, then Windows-1255", () => {
    expect(decodeUploadText(Uint8Array.from([0xff, 0xfe, 0x61, 0x00, 0xd0, 0x05]))).toBe("aא");
    expect(decodeText(Uint8Array.from([0xef, 0xbb, 0xbf, 0x61]))).toBe("a");
    expect(decodeText(Uint8Array.from([0xe0, 0xe1]), "windows-1255")).toBe("אב");
    // A label the browser does not know falls back to the content.
    expect(decodeText(utf8("שלום"), "x-unknown-charset")).toBe("שלום");
    expect(decodeText(Uint8Array.from([0xf9, 0xec, 0xe5, 0xed]))).toBe("שלום");
    expect(decodeText(Uint8Array.from([0x61, 0xff]))).toBe("a\ufffd");
    // "unicode" is a UTF-16 label too: without a byte order mark it was read as ASCII.
    expect(decodeText(utf8("שלום"), "unicode")).toBe("שלום");
  });

  it("decodes the character references of XML and HTML", () => {
    expect(decodeEntities("&quot;a&quot; &amp;amp; &#x27;b&#39; &copy; &bogus;")).toBe("\"a\" &amp; 'b' © &bogus;");
  });
});
