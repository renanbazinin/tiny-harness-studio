/**
 * An HTML page saved as a spreadsheet (Excel's "Web page" format, and many bank and broker exports
 * that are an HTML `<table>` named `.xls`) → one sheet of rows.
 *
 * Every table row becomes a row; `colspan` and `rowspan` keep the columns in place. Text outside
 * tables (a heading above the table, a note below it) becomes rows of one cell, in page order. Each
 * table starts and ends with an empty row, so the layout step sees where tables begin and end.
 * Nested tables are read as their own rows; the outer cell keeps only its own text.
 */
import { append, cleanCell, type Sheet } from "./layout";
import { scanMarkup } from "./markup";

/** Elements that end a line of text outside a table, or a line inside a cell. */
const BREAKS = new Set(["br", "p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "li", "tr", "hr", "caption", "pre", "blockquote", "section", "header", "footer"]);

type TableState = {
  /** Rows finished so far (they are pushed to the sheet when the table closes). */
  rows: string[][];
  row: string[] | undefined;
  cell: { text: string; colspan: number; rowspan: number } | undefined;
  /** Column → rows (this one included) still covered by a cell above (`rowspan`). */
  covered: Map<number, number>;
  /** Spans that start in this row: they cover the rows below it. */
  starting: Map<number, number>;
};

/** A cell's span attribute, between 1 and `max` (Excel's own limits keep real ones small). */
function span(value: string | undefined, max: number): number {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) && n > 1 ? Math.min(n, max) : 1;
}

export function htmlSheet(source: string, name = "Sheet1"): Sheet {
  const rows: string[][] = [];
  const stack: TableState[] = [];
  let loose = "";
  let inHead = false;

  const flushLoose = (): void => {
    const line = cleanCell(loose);
    if (line) rows.push([line]);
    loose = "";
  };
  const current = (): TableState | undefined => stack[stack.length - 1];

  /** Skip the columns a rowspan from above still covers. */
  const skipCovered = (table: TableState, row: string[]): void => {
    while (table.covered.has(row.length)) row.push("");
  };
  const endCell = (table: TableState): void => {
    const cell = table.cell;
    if (!cell) return;
    table.cell = undefined;
    if (!table.row) table.row = [];
    const row = table.row;
    skipCovered(table, row);
    const column = row.length;
    row.push(cleanCell(cell.text));
    for (let extra = 1; extra < cell.colspan; extra += 1) row.push("");
    if (cell.rowspan > 1) {
      for (let c = column; c < column + cell.colspan; c += 1) table.starting.set(c, cell.rowspan - 1);
    }
  };
  const endRow = (table: TableState): void => {
    endCell(table);
    const row = table.row;
    if (!row) return;
    table.row = undefined;
    // Columns covered at the end of the row.
    for (const column of [...table.covered.keys()].sort((a, b) => a - b)) {
      while (row.length <= column) row.push("");
    }
    for (const [column, left] of [...table.covered]) {
      if (left <= 1) table.covered.delete(column);
      else table.covered.set(column, left - 1);
    }
    for (const [column, rowsBelow] of table.starting) table.covered.set(column, rowsBelow);
    table.starting.clear();
    table.rows.push(row);
  };

  scanMarkup(
    source,
    {
      open(tag, attributes) {
        if (tag === "head") inHead = true;
        else if (tag === "body" || tag === "table") inHead = false; // HTML may leave out </head> and <body>
        if (inHead) return;
        const table = current();
        if (tag === "table") {
          if (!table) flushLoose();
          rows.push([]);
          stack.push({ rows: [], row: undefined, cell: undefined, covered: new Map(), starting: new Map() });
          return;
        }
        if (!table) {
          if (BREAKS.has(tag)) flushLoose();
          return;
        }
        if (tag === "tr") {
          endRow(table);
          table.row = [];
        } else if (tag === "td" || tag === "th") {
          endCell(table);
          if (!table.row) table.row = [];
          table.cell = { text: "", colspan: span(attributes.get("colspan"), 256), rowspan: span(attributes.get("rowspan"), 1000) };
        } else if (table.cell && BREAKS.has(tag)) {
          table.cell.text += " ";
        }
      },
      close(tag) {
        if (tag === "head") {
          inHead = false;
          return;
        }
        if (inHead) return;
        const table = current();
        if (tag === "table" && table) {
          endRow(table);
          stack.pop();
          append(rows, table.rows).push([]);
          return;
        }
        if (!table) {
          if (BREAKS.has(tag)) flushLoose();
          return;
        }
        if (tag === "tr") endRow(table);
        else if (tag === "td" || tag === "th") endCell(table);
        else if (table.cell && BREAKS.has(tag)) table.cell.text += " ";
      },
      text(text) {
        if (inHead) return;
        const table = current();
        if (!table) loose += text;
        else if (table.cell) table.cell.text += text;
      },
    },
    { html: true },
  );
  while (stack.length > 0) {
    const table = stack.pop();
    if (table) {
      endRow(table);
      append(rows, table.rows).push([]);
    }
  }
  flushLoose();
  return { name, rows };
}
