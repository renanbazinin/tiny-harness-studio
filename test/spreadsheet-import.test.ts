/**
 * Spreadsheet exports read at upload time (src/lib/spreadsheet, src/lib/textDecoding.ts and
 * `uploadIngestInput`): the fixtures in test/fixtures/spreadsheets are one broker tax query
 * ("שאילתת מס", 22 rows, made-up companies and numbers) saved in every form a bank or broker hands
 * out: CSV (UTF-8 and Windows-1255), HTML named .xls (UTF-8 and Windows-1255), Excel 2003 XML,
 * .xlsx and binary .xls (the last two written by LibreOffice). statement.xlsx is a made-up bank
 * statement with a title, a period, a total row and a note.
 */
import { aggregateTable, ingestDocument, planDocuments, resolveBudget } from "keyhole-harness/files";
import { describe, expect, it } from "vitest";
import { uploadIngestInput } from "../src/hooks/studioLogic";
import { htmlSheet } from "../src/lib/spreadsheet/html";
import { delimitedSheet, readSpreadsheet, workbookText, type Sheet } from "../src/lib/spreadsheet";
import { sheetBlocks } from "../src/lib/spreadsheet/layout";
import { decodeEntities } from "../src/lib/spreadsheet/markup";
import { columnIndex, formatKind, numberText, serialDate, xlsxSheets } from "../src/lib/spreadsheet/xlsx";
import { isoDateTime, spreadsheetMlSheets } from "../src/lib/spreadsheet/xml2003";
import { decodeText, decodeUploadText, looksLikeHebrew } from "../src/lib/textDecoding";

/** Node's fs, without Node's types in the project (as test/safe-areas.test.ts does). */
type Fs = { readFileSync(path: URL): Uint8Array; readFileSync(path: URL, encoding: "utf8"): string };
const { readFileSync } = (globalThis as unknown as { process: { getBuiltinModule(id: "node:fs"): Fs } }).process.getBuiltinModule("node:fs");

const FIXTURES = new URL("./fixtures/spreadsheets/", import.meta.url);
const bytesOf = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(name, FIXTURES)));
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

/** tax.csv as the converters write it (LF line ends; the fixture has CRLF). */
const TAX_CSV = readFileSync(new URL("tax.csv", FIXTURES), "utf8").replace(/\r\n/g, "\n");
/** The same table with its "06/01/26" dates as the dates they are (the .xlsx stores real dates). */
const TAX_CSV_ISO_DATES = TAX_CSV.replace(/(\d{2})\/(\d{2})\/(\d{2})/g, "20$3-$2-$1");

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

  it("names a binary Excel 97–2003 workbook, and leaves a plain CSV alone", async () => {
    expect(await readSpreadsheet("tax-biff.xls", bytesOf("tax-biff.xls"))).toEqual({ kind: "legacy-excel" });
    expect(await uploadIngestInput("tax-biff.xls", "application/vnd.ms-excel", bytesOf("tax-biff.xls"))).toBe("legacy-excel");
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
    const excel = `<html xmlns:x="urn:schemas-microsoft-com:office:excel">${page.slice(6)}`;
    expect((await converted("book.htm", utf8(excel))).text).toBe("a,b\n1,2\n");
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
  });

  it("reads the XML under any name, in the encoding it declares", async () => {
    const xml = workbook('<Worksheet ss:Name="S"><Table><Row><Cell><Data ss:Type="String">a</Data></Cell><Cell><Data ss:Type="String">b</Data></Cell></Row><Row><Cell><Data ss:Type="Number">1</Data></Cell><Cell><Data ss:Type="Number">2</Data></Cell></Row></Table></Worksheet>');
    expect((await converted("export.xml", utf8(xml))).text).toBe("a,b\n1,2\n");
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
    expect(serialDate(1.5, "time")).toBe("36:00");
    expect(serialDate(-1, "date")).toBeUndefined();
  });

  it("tells date, time, percent and plain number formats apart", () => {
    expect(formatKind("dd/mm/yyyy")).toBe("date");
    expect(formatKind("[$-he-IL]dd/mm/yy")).toBe("date");
    expect(formatKind("mmm-yy")).toBe("date");
    expect(formatKind("h:mm")).toBe("time");
    expect(formatKind("mm:ss")).toBe("time");
    expect(formatKind("[h]:mm:ss")).toBe("time");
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
  });

  it("decodes the character references of XML and HTML", () => {
    expect(decodeEntities("&quot;a&quot; &amp;amp; &#x27;b&#39; &copy; &bogus;")).toBe("\"a\" &amp; 'b' © &bogus;");
  });
});
