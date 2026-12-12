/**
 * Excel 2003 XML ("XML Spreadsheet", SpreadsheetML; `<?mso-application progid="Excel.Sheet"?>`)
 * → its worksheets as rows.
 *
 * Walks Workbook / Worksheet / Table / Row / Cell / Data. `ss:Index` on a row or a cell skips
 * rows or columns (a skipped row is an empty row, which the layout step reads as a break);
 * `ss:MergeAcross` and `ss:MergeDown` keep the columns in place. Numbers are written as stored,
 * a DateTime as "2026-01-06" (with the time when it is not midnight), a Boolean as TRUE / FALSE.
 * Cell comments are not cell text. Hidden worksheets are skipped.
 */
import type { Sheet } from "./layout";
import { scanMarkup, withinSheet } from "./markup";

/** "2026-01-06T00:00:00.000" → "2026-01-06"; "2026-01-06T13:45:00.000" → "2026-01-06 13:45". */
export function isoDateTime(value: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2})(:\d{2})?(?:\.\d+)?)?/.exec(value.trim());
  if (!match) return value;
  const [, date, hm, seconds] = match;
  if (!hm || (hm === "00:00" && (!seconds || seconds === ":00"))) return date ?? value;
  // A time-only value is stored on Excel's day zero.
  const time = seconds && seconds !== ":00" ? `${hm}${seconds}` : hm;
  return date === "1899-12-31" ? time : `${date} ${time}`;
}

function cellValue(type: string, raw: string): string {
  switch (type.toLowerCase()) {
    case "datetime":
      return isoDateTime(raw);
    case "boolean":
      return raw.trim() === "1" ? "TRUE" : raw.trim() === "0" ? "FALSE" : raw;
    default:
      return raw;
  }
}

const index = (value: string | undefined): number | undefined => {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) && n >= 1 ? n : undefined;
};

export function spreadsheetMlSheets(source: string): Sheet[] {
  const sheets: Array<Sheet & { hidden: boolean }> = [];
  let sheet: (Sheet & { hidden: boolean }) | undefined;
  let row: string[] | undefined;
  /** Row number (1-based) of the current row. */
  let rowNumber = 0;
  /** Column (0-based) the next cell without `ss:Index` goes to. */
  let nextColumn = 0;
  /** Column → rows (this one included) still covered by a `ss:MergeDown` from above. */
  const mergedDown = new Map<number, number>();
  /** `ss:MergeDown` spans that start in this row. */
  const startingDown = new Map<number, number>();
  let cell: { column: number; across: number; down: number; type: string; text: string } | undefined;
  let inData = false;
  let commentDepth = 0;
  let visibleText: string | undefined;

  const setCell = (column: number, value: string): void => {
    if (!row) return;
    while (row.length < column) row.push("");
    row[column] = value;
  };

  scanMarkup(source, {
    open(tag, attributes, selfClosing) {
      if (tag === "comment") {
        if (!selfClosing) commentDepth += 1;
        return;
      }
      if (commentDepth > 0) return;
      switch (tag) {
        case "worksheet":
          sheet = { name: attributes.get("name") ?? `Sheet${sheets.length + 1}`, rows: [], hidden: false };
          rowNumber = 0;
          mergedDown.clear();
          startingDown.clear();
          break;
        case "row": {
          if (!sheet) break;
          const at = index(attributes.get("index"));
          const target = at ?? rowNumber + 1;
          withinSheet(target);
          // Rows left out (ss:Index) still use up a cell merged down from above.
          const skipped = target - rowNumber - 1;
          for (const [column, left] of [...mergedDown]) {
            if (skipped <= 0) break;
            if (left <= skipped) mergedDown.delete(column);
            else mergedDown.set(column, left - skipped);
          }
          while (sheet.rows.length < target - 1) sheet.rows.push([]);
          rowNumber = target;
          row = [];
          nextColumn = 0;
          break;
        }
        case "cell": {
          if (!row) break;
          const given = index(attributes.get("index"));
          let column = given === undefined ? nextColumn : given - 1;
          if (given === undefined) while (mergedDown.has(column)) column += 1;
          withinSheet(rowNumber, column);
          cell = {
            column,
            across: Math.min(Number.parseInt(attributes.get("mergeacross") ?? "0", 10) || 0, 255),
            down: Math.min(Number.parseInt(attributes.get("mergedown") ?? "0", 10) || 0, 1000),
            type: "",
            text: "",
          };
          break;
        }
        case "data":
          if (cell) {
            inData = !selfClosing;
            cell.type = attributes.get("type") ?? "";
          }
          break;
        case "visible":
          if (sheet) visibleText = "";
          break;
        default:
          break;
      }
    },
    close(tag) {
      if (tag === "comment") {
        commentDepth = Math.max(0, commentDepth - 1);
        return;
      }
      if (commentDepth > 0) return;
      switch (tag) {
        case "data":
          inData = false;
          break;
        case "cell":
          if (cell && row) {
            setCell(cell.column, cellValue(cell.type, cell.text));
            for (let extra = 1; extra <= cell.across; extra += 1) setCell(cell.column + extra, "");
            nextColumn = cell.column + cell.across + 1;
            if (cell.down > 0) {
              for (let c = cell.column; c <= cell.column + cell.across; c += 1) startingDown.set(c, cell.down);
            }
          }
          cell = undefined;
          break;
        case "row":
          if (sheet && row) sheet.rows.push(row);
          row = undefined;
          for (const [column, left] of [...mergedDown]) {
            if (left <= 1) mergedDown.delete(column);
            else mergedDown.set(column, left - 1);
          }
          for (const [column, rowsBelow] of startingDown) mergedDown.set(column, rowsBelow);
          startingDown.clear();
          break;
        case "visible":
          if (sheet && /hidden/i.test(visibleText ?? "")) sheet.hidden = true;
          visibleText = undefined;
          break;
        case "worksheet":
          if (sheet) sheets.push(sheet);
          sheet = undefined;
          break;
        default:
          break;
      }
    },
    text(text) {
      if (commentDepth > 0) return;
      if (inData && cell) cell.text += text;
      else if (visibleText !== undefined) visibleText += text;
    },
  });
  return sheets.filter((s) => !s.hidden).map(({ name, rows }) => ({ name, rows }));
}
