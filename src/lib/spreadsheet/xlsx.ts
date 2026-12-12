/**
 * An Excel workbook (`.xlsx`, `.xlsm`: Office Open XML in a ZIP) → its worksheets as rows.
 *
 * Reads the package relationships to find the workbook, the workbook's sheet list and relationships,
 * the shared strings, the number formats of `styles.xml`, then each visible worksheet's
 * `sheetData`: cell references (a skipped row is an empty row), shared strings (`t="s"`), inline
 * strings, formula results (the cached value), booleans, errors and numbers. Numbers keep up to 15
 * significant digits, as Excel shows them; a number with a date or time format becomes
 * "2026-01-06", "2026-01-06 13:45" or "13:45"; a percent format becomes "5%". Chart sheets and
 * hidden sheets are skipped.
 */
import type { Sheet } from "./layout";
import { scanMarkup, withinSheet } from "./markup";
import { readZipEntry, zipEntries, type ZipEntry } from "./zip";

type Relationship = { type: string; target: string };

/** Decode an XML part (UTF-8, or UTF-16 with a byte order mark). */
function xmlText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  return new TextDecoder("utf-8").decode(bytes);
}

/** `xl/` + `worksheets/sheet1.xml` → `xl/worksheets/sheet1.xml`; "/xl/…" is from the package root. */
function resolvePath(baseDirectory: string, target: string): string {
  const parts = target.startsWith("/") ? target.slice(1).split("/") : [...baseDirectory.split("/"), ...target.split("/")];
  const out: string[] = [];
  for (const part of parts) {
    if (part === "..") out.pop();
    else if (part && part !== ".") out.push(part);
  }
  return out.join("/");
}

const directoryOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));

function relationships(xml: string, baseDirectory: string): Map<string, Relationship> {
  const found = new Map<string, Relationship>();
  scanMarkup(xml, {
    open(tag, attributes) {
      if (tag !== "relationship" || /^external$/i.test(attributes.get("targetmode") ?? "")) return;
      const id = attributes.get("id");
      const target = attributes.get("target");
      if (id && target) found.set(id, { type: attributes.get("type") ?? "", target: resolvePath(baseDirectory, target) });
    },
  });
  return found;
}

/** "AB12" → 27 (0-based column). */
export function columnIndex(reference: string): number | undefined {
  const letters = /^\$?([A-Za-z]{1,3})/.exec(reference)?.[1];
  if (!letters) return undefined;
  let n = 0;
  for (const letter of letters.toUpperCase()) n = n * 26 + (letter.charCodeAt(0) - 64);
  return n - 1;
}

const rowOf = (reference: string): number | undefined => {
  const n = Number.parseInt(/\d+$/.exec(reference)?.[0] ?? "", 10);
  return Number.isFinite(n) && n >= 1 ? n : undefined;
};

/** Text of `<si>` items (shared strings) or of one `<is>`: the `<t>` runs, without phonetic `<rPh>` runs. */
function sharedStrings(xml: string): string[] {
  const strings: string[] = [];
  let current: string | undefined;
  let inT = false;
  let phonetic = 0;
  scanMarkup(xml, {
    open(tag, _attributes, selfClosing) {
      if (tag === "si") current = "";
      else if (tag === "rph" && !selfClosing) phonetic += 1;
      else if (tag === "t" && !selfClosing) inT = true;
    },
    close(tag) {
      if (tag === "si") {
        strings.push(current ?? "");
        current = undefined;
      } else if (tag === "rph") phonetic = Math.max(0, phonetic - 1);
      else if (tag === "t") inT = false;
    },
    text(text) {
      if (current !== undefined && inT && phonetic === 0) current += text;
    },
  });
  return strings;
}

/** "time" is a clock time of day (h:mm); "duration" counts hours past 24 ([h]:mm), as Excel shows them. */
export type FormatKind = "date" | "time" | "duration" | "datetime" | "percent" | "number";

const BUILT_IN_FORMATS: Record<number, FormatKind> = {
  9: "percent",
  10: "percent",
  14: "date",
  15: "date",
  16: "date",
  17: "date",
  18: "time",
  19: "time",
  20: "time",
  21: "time",
  22: "datetime",
  45: "time",
  46: "duration",
  47: "time",
};
// East Asian built-in date formats.
for (const id of [27, 28, 29, 30, 31, 34, 35, 36, 50, 51, 52, 53, 54, 57, 58]) BUILT_IN_FORMATS[id] = "date";
for (const id of [32, 33, 55, 56]) BUILT_IN_FORMATS[id] = "time";

/** What a number format code shows: a date, a time, both, a percentage, or a plain number. */
export function formatKind(code: string): FormatKind {
  // The first section (positive numbers), without literal text, escapes, colours and locales.
  const section = (code.split(";")[0] ?? "")
    .replace(/"[^"]*"/g, "")
    .replace(/\\./g, "")
    .replace(/\[(?![hms]+\])[^\]]*\]/gi, "")
    .toLowerCase();
  if (section.includes("%")) return "percent";
  const time = /[hs]|am\/pm|a\/p|\[[hms]+\]/.test(section);
  const date = /[dy]/.test(section) || (/m/.test(section) && !time);
  if (date && time) return "datetime";
  if (date) return "date";
  if (time) return /\[[hms]+\]/.test(section) ? "duration" : "time";
  return "number";
}

function styleKinds(xml: string): FormatKind[] {
  const codes = new Map<number, string>();
  const kinds: FormatKind[] = [];
  let inCellXfs = false;
  scanMarkup(xml, {
    open(tag, attributes) {
      if (tag === "numfmt") {
        const id = Number.parseInt(attributes.get("numfmtid") ?? "", 10);
        if (Number.isFinite(id)) codes.set(id, attributes.get("formatcode") ?? "");
      } else if (tag === "cellxfs") inCellXfs = true;
      else if (tag === "xf" && inCellXfs) {
        const id = Number.parseInt(attributes.get("numfmtid") ?? "0", 10) || 0;
        const code = codes.get(id);
        kinds.push(code !== undefined ? formatKind(code) : (BUILT_IN_FORMATS[id] ?? "number"));
      }
    },
    close(tag) {
      if (tag === "cellxfs") inCellXfs = false;
    },
  });
  return kinds;
}

/** A stored number as Excel shows it: at most 15 significant digits (0.1 + 0.2 → "0.3"). */
export function numberText(raw: string): string {
  const n = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(n)) return raw;
  return String(Number(n.toPrecision(15)));
}

const pad = (n: number): string => String(n).padStart(2, "0");

/** An Excel serial date (days since 1899-12-30, or since 1904-01-01) as text of the given kind. */
export function serialDate(serial: number, kind: "date" | "time" | "duration" | "datetime", date1904 = false): string | undefined {
  if (!Number.isFinite(serial) || serial < 0 || serial >= 2958466) return undefined;
  let days = Math.floor(serial);
  let seconds = Math.round((serial - days) * 86400);
  if (seconds >= 86400) {
    days += 1;
    seconds -= 86400;
  }
  const clock = (hours: number): string => {
    const rest = seconds % 3600;
    const hm = `${pad(hours)}:${pad(Math.floor(rest / 60))}`;
    return rest % 60 ? `${hm}:${pad(rest % 60)}` : hm;
  };
  if (kind === "duration") return clock(days * 24 + Math.floor(seconds / 3600));
  if (kind === "time") return clock(Math.floor(seconds / 3600));
  let date: string;
  if (!date1904 && days === 60) date = "1900-02-29"; // Excel's own leap day, kept as Excel shows it
  else {
    // Excel counts 1900-02-29, which never was: serials before it are one day off.
    const sinceEpoch = date1904 ? days + 1462 - 25569 : days < 60 ? days - 25568 : days - 25569;
    date = new Date(sinceEpoch * 86400000).toISOString().slice(0, 10);
  }
  return kind === "datetime" && seconds > 0 ? `${date} ${clock(Math.floor(seconds / 3600))}` : date;
}

/**
 * A stored number as text, by what its number format shows: a date, a time or both (see
 * {@link serialDate}), a percentage ("5%"), or the number (see {@link numberText}). The binary
 * `.xls` reader writes its numbers with this too.
 */
export function numberCell(raw: string, kind: FormatKind, date1904: boolean): string {
  if (kind === "number") return numberText(raw);
  const n = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(n)) return raw;
  if (kind === "percent") return `${numberText(String(n * 100))}%`;
  return serialDate(n, kind, date1904) ?? numberText(raw);
}

function cellText(type: string, raw: string, kind: FormatKind, strings: readonly string[], date1904: boolean): string {
  switch (type) {
    case "s":
      return strings[Number.parseInt(raw, 10)] ?? "";
    case "inlineStr":
    case "str":
    case "e":
      return raw;
    case "b":
      return raw.trim() === "1" ? "TRUE" : raw.trim() === "0" ? "FALSE" : raw;
    case "d":
      return raw.replace(/T00:00:00(?:\.0+)?Z?$/, "").replace("T", " ");
    default:
      return numberCell(raw, kind, date1904);
  }
}

function worksheetRows(xml: string, strings: readonly string[], kinds: readonly FormatKind[], date1904: boolean): string[][] {
  const rows: string[][] = [];
  let row: string[] | undefined;
  let rowNumber = 0;
  let nextColumn = 0;
  let cell: { column: number; type: string; style: number; value: string } | undefined;
  /** Inside `<v>`, or inside a `<t>` of an inline string (and not of a phonetic run). */
  let capture = false;
  let inInline = false;
  let phonetic = 0;
  scanMarkup(xml, {
    open(tag, attributes, selfClosing) {
      switch (tag) {
        case "row": {
          const target = rowOf(attributes.get("r") ?? "") ?? rowNumber + 1;
          withinSheet(target);
          while (rows.length < target - 1) rows.push([]);
          rowNumber = target;
          row = [];
          nextColumn = 0;
          break;
        }
        case "c":
          if (!row) break;
          cell = {
            column: columnIndex(attributes.get("r") ?? "") ?? nextColumn,
            type: attributes.get("t") ?? "n",
            style: Number.parseInt(attributes.get("s") ?? "0", 10) || 0,
            value: "",
          };
          break;
        case "v":
          if (cell && !inInline && !selfClosing) capture = true;
          break;
        case "is":
          if (cell) inInline = true;
          break;
        case "rph":
          if (!selfClosing) phonetic += 1;
          break;
        case "t":
          if (cell && inInline && phonetic === 0 && !selfClosing) capture = true;
          break;
        default:
          break;
      }
    },
    close(tag) {
      switch (tag) {
        case "v":
        case "t":
          capture = false;
          break;
        case "is":
          inInline = false;
          break;
        case "rph":
          phonetic = Math.max(0, phonetic - 1);
          break;
        case "c":
          if (cell && row) {
            const text = cellText(cell.type, cell.value, kinds[cell.style] ?? "number", strings, date1904);
            while (row.length < cell.column) row.push("");
            row[cell.column] = text;
            nextColumn = cell.column + 1;
          }
          cell = undefined;
          capture = false;
          inInline = false;
          break;
        case "row":
          if (row) rows.push(row);
          row = undefined;
          break;
        default:
          break;
      }
    },
    text(text) {
      if (capture && cell) cell.value += text;
    },
  });
  return rows;
}

/**
 * The visible worksheets of an `.xlsx`, in workbook order. Undefined when the ZIP holds no
 * workbook (a `.docx`, a plain archive): the caller treats it as any other file.
 */
export async function xlsxSheets(bytes: Uint8Array): Promise<Sheet[] | undefined> {
  const entries = zipEntries(bytes);
  const byLowerName = new Map<string, ZipEntry>();
  for (const [name, entry] of entries) byLowerName.set(name.toLowerCase(), entry);
  const read = async (path: string): Promise<string | undefined> => {
    const entry = entries.get(path) ?? byLowerName.get(path.toLowerCase());
    return entry ? xmlText(await readZipEntry(bytes, entry)) : undefined;
  };

  const packageRels = await read("_rels/.rels");
  const officeDocument = packageRels
    ? [...relationships(packageRels, "").values()].find((r) => /\/officeDocument$/.test(r.type))?.target
    : undefined;
  const workbookPath = officeDocument ?? "xl/workbook.xml";
  const workbookXml = await read(workbookPath);
  if (workbookXml === undefined || !/<(?:\w+:)?workbook[\s>]/i.test(workbookXml)) return undefined;
  const directory = directoryOf(workbookPath);
  const fileName = workbookPath.slice(directory.length + (directory ? 1 : 0));
  const workbookRels = relationships((await read(`${directory ? `${directory}/` : ""}_rels/${fileName}.rels`)) ?? "", directory);

  const listed: Array<{ name: string; id: string; hidden: boolean }> = [];
  let date1904 = false;
  scanMarkup(workbookXml, {
    open(tag, attributes) {
      if (tag === "sheet") {
        listed.push({
          name: attributes.get("name") ?? `Sheet${listed.length + 1}`,
          id: attributes.get("id") ?? "",
          hidden: /hidden/i.test(attributes.get("state") ?? ""),
        });
      } else if (tag === "workbookpr") {
        date1904 = /^(?:1|true)$/i.test(attributes.get("date1904") ?? "");
      }
    },
  });

  const relOfType = (suffix: RegExp): string | undefined => [...workbookRels.values()].find((r) => suffix.test(r.type))?.target;
  const stringsXml = await read(relOfType(/\/sharedStrings$/) ?? resolvePath(directory, "sharedStrings.xml"));
  const stylesXml = await read(relOfType(/\/styles$/) ?? resolvePath(directory, "styles.xml"));
  const strings = stringsXml ? sharedStrings(stringsXml) : [];
  const kinds = stylesXml ? styleKinds(stylesXml) : [];

  const sheets: Sheet[] = [];
  for (const sheet of listed) {
    if (sheet.hidden) continue;
    const rel = workbookRels.get(sheet.id);
    if (rel && !/\/worksheet$/.test(rel.type)) continue; // a chart sheet or a dialog sheet
    const xml = await read(rel?.target ?? resolvePath(directory, `worksheets/sheet${sheets.length + 1}.xml`));
    if (xml === undefined) continue;
    sheets.push({ name: sheet.name, rows: worksheetRows(xml, strings, kinds, date1904) });
  }
  return sheets;
}
