/**
 * From the cells of a workbook to the text the model reads.
 *
 * A sheet is a grid of cell texts. Exports are rarely one clean table: a bank statement has a
 * title, an account number and a period above the table, a total and a disclaimer below it, and a
 * credit-card export has one table per section. So each sheet is cut into blocks:
 *
 * - Empty rows separate blocks.
 * - Inside a block, rows at the top or the bottom with one filled cell (a title, a note) or labels
 *   and their values ("Account:", "12-345", "Period:", "March") are text lines; labels side by
 *   side ("Name:", "Phone:") are a header's cells, and labels with nothing under them at the bottom
 *   ("Signature:", "Date:") are a sign-off, a text line. Under a title, the few rows above a wider
 *   row of words with a number or a date under it are text lines too, when none of them can be a
 *   header (narrower, or holding a number, a date, a "label:" or a "#" comment: "Account number",
 *   "12-345"; "Region", "North"). Under a later section's caption only "label:" rows and narrower
 *   rows that do not fit the table above's columns are: a row that does is one of its rows. The
 *   rows between are a table when there are at least two (one row alone is a text line), unless
 *   no row is a header and each row is a label and a value ("Opening balance", "5,000"): those are
 *   text lines too, even under a caption in a table of two columns ("March", then "Ink", "5.00"
 *   under "Item", "Amount"). Rows there that start with a date or a number ("February", then
 *   "05/02/26", "120.00" under "Date", "Amount") are more rows of the table, under a copy of its
 *   header.
 * - At the top of a sheet, a one-cell row whose only cell is in the last column, over a row that
 *   starts further left, is a header with a blank corner (pandas' or R's index column, a pivot's
 *   row labels), not a title, unless that row is a row of words over more than one column of
 *   values ("Name", "City", "Phone" under "Phone list") or with numbers, emails, phone numbers or
 *   links under it ("Name", "Phone" under "Phone list" in column B; in a CSV, only numbers).
 * - A header alone before an empty row heads the rows after it when they fit its columns, below
 *   one or two captions of one cell after the empty row ("Income"; "March"), so that it heads each
 *   section.
 * - After an empty row, the table above continues (a blank row between months is not a new
 *   table) when the next row repeats its header (the copy is dropped), holds data filling at least
 *   half its columns (a placeholder such as "n/a", "TBD" or "ERR" counted, though no header holds
 *   one), or is a row of words as wide as it, with no numbers under it and no words where the
 *   table above holds numbers. Rows that are each a label and an amount, the label where the table
 *   holds numbers or dates ("Opening balance", "", "1,000.00"), are text lines. A sparser row (a
 *   contact with no city, a balance brought forward) continues it too when its cells fit the
 *   table's columns and the row after it continues it. Any other row of words is the header of a
 *   new table, and so is a row that repeats the header's years, dates or signs with other words
 *   ("Expenses, 2025, 2026" under "Income, 2025, 2026"), or a heading of other times, years, dates
 *   or coded numbers that shares a word with it ("Sensor", "18:00" under "Sensor", "06:00";
 *   "Student", "CAD 201" under "Student", "CAD 101"). Under a table of one row, one number makes
 *   its column one of numbers. More of its rows
 *   after its total lines (a subtotal) get a table of their own under a copy of its header, so
 *   that each total stays under its rows (joined again when written, see below); so do rows like the table's (in its columns, with an
 *   amount, a date or an email in them) after text under it (a note, a page footer, a closing
 *   balance) or under a caption (a caption over a row of words, years or signs heads a table of
 *   its own).
 * - A text row inside a table is a section caption (a text line, and the words under it start a
 *   new table) when the row under it repeats the table's header, is shaped like it, or is a
 *   heading that shares some of its words in the same columns (a row of words, or one with times,
 *   years or dates: "Sensor", "18:00"); when the row of words under it has numbers under it; or
 *   (right under a total row) when that row has words where the table holds numbers. So is a
 *   narrow row right above a copy of the header: one cell, or a label beside its value ("Card
 *   ending", "5678"), not a row named like a row of the table above it ("Omer", "QA") nor a sparse
 *   record ("02/03/26", "", "20.00"); a subtotal there becomes a total line. At the top of a later
 *   section such a row is a caption too ("Customer", "10045"), unless it starts with a number or a
 *   date, or a copy of the header heads it (a page break). A subtotal amid the rows (numbers,
 *   perhaps with durations or a count: "15:30", "2 items"; or durations alone), adding up over the
 *   rows since the last total (an empty row amid them aside), with rows of data after it, even
 *   one, splits the table there: the rows after it get a table of their own under a copy of its
 *   header. Rows narrower than the table after it are its footer ("VAT 17%"), unless a total
 *   labelled like it closes them as a group of their own ("Total housing", then "Total food"; not
 *   "Total", then "Total paid"), with no rate among them.
 * - A total row ("Total", "סה״כ", "Итого", "الإجمالي"… and numbers) at the bottom of a table, or
 *   at the top of a block under it, becomes a text line that names each value's column ("סה״כ ·
 *   חובה: 1,200.00"), so a sum over the column does not count it twice. Placeholders among its
 *   values ("-" for zero, "#DIV/0!") count as neither numbers nor words in that test; its line
 *   keeps them ("Mar: -"). Words among the values only when one of its cells is left empty
 *   ("Total", "", "370.00", "ILS"), as the unit every row above has ("ILS") or a count ("3 items")
 *   next to the total word alone, or when a value adds up: so a data row whose name only starts
 *   with a total word, with every cell filled ("Total Wine", "Groceries", "45.00"), or an agenda's
 *   last item ("סיכום", "דנה", "10:40") is not one. Durations ("03:45" under "01:30" and "02:15"),
 *   perhaps with a count ("3 tasks"), only when they add up; amounts with a currency sign or a
 *   common code ("3 700,00 ₽", "CHF 495.00", "Rs. 1,200.00") and with a Unicode minus count as
 *   numbers. A row with an email, a link or a phone number among its values ("+44 20 7946 0003")
 *   is a record, never a total; after the total word alone, a number with dashes is an id every
 *   row holds (an account, a card, a season: "Total", "2025-2026", "900.00"). Under a total that
 *   adds up, a footer of up to twelve rows (more totals; a label and an amount, or a label and a
 *   word, narrower than the table: "VAT 17%", "Closing balance", "Payment method"; text) becomes
 *   text lines too. A footer line names its values' columns when it is a total or holds amounts,
 *   not a date or a word ("Due date · 15/04/2026").
 * - A table's columns that are empty in every row of it (spacer columns) are dropped.
 *
 * Notes under a table, section captions and total rows are told from data only in a sheet that
 * shows a layout ({@link hasLayout}): its first row is text (a title, a "label:" row), an empty row
 * stands between filled ones, a total row comes last (notes, a sign-off or summary lines under it
 * aside: "VAT 17%", "Payment method"), notes
 * come last ("* …", "Source: …", a "label:" row, labels with nothing under them, words in a column
 * of numbers, a sentence under a table of three columns or more), or a caption stands over a copy
 * of the first row or a heading like it. In any other sheet a row with one filled cell is a row of
 * the table, with empty cells (a contact with no phone), not a note or a caption.
 *
 * Known limits. These rules guess a row's role from its text, and exports that defeat them
 * include (made-up examples from the reviews):
 * - Totals that stay rows, so a sum counts them twice: named after their group ("North Total"); of
 *   counts, dashes or durations in words alone ("Total", "3 items"; "1h 30m"); over one row (a
 *   one-item invoice's Subtotal and VAT); next to an email, a link or a number read as a phone
 *   ("+1 250 000.00", a dotted date range); under a subtotal that did not add up. A footer stops
 *   at a contact or sign-off row, and the Subtotal, VAT and Total above it stay rows.
 * - Rows read as totals, notes or captions: a last record named with a total word, with only
 *   numbers or an empty cell among its values ("Total Wine", "Groceries", "", "45.00"), in a sheet
 *   laid out for another reason; a long last record of a few words in a table of three columns or
 *   more (a task with no owner yet); a record of one cell, or a label and a value, right above a
 *   copy of the header (a page break).
 * - Rows after the totals ("Average", "Net Income", charges after a group's subtotal: "Shipping",
 *   "Total tax") are rows of a table.
 * - Headings that go on as rows of the table above: years or times after an empty row under a
 *   table of amounts ("Sensor", "06:00" under "Item", "Qty"); a heading right under a subtotal or
 *   the rows, with no empty row or caption; a caption over a table of words or over a header with
 *   years, with no empty row before it, unless the two headers share words.
 * - Headers misread: whole numbers from 1900 to 2099 in a later section's first row (read as
 *   years); currency codes with numbers ("EUR 2025", "CAD 101", "COP 26", read as amounts); a header
 *   of numbers ("Student", "1", "2") under a caption in the columns of the table above (it gets that
 *   table's header). Two preamble rows of a later section ("Customer", "Date") above a copy of the
 *   header, three one-cell captions between a header and its rows, pairs under a caption after an
 *   empty row, labels with no colon and no wider header under them ("Prepared by", "Dana"), and
 *   records after a note and an empty row under a table of words, with no copy of its header, make
 *   a record or a pair a header. A row of one cell in the table's last column reads as a header
 *   with a blank corner, and the table goes in without its own header: a sheet's first row (a
 *   date at the top right) or, in a CSV, any text row above the header (",,Report" under a title).
 * - Untitled sheets: a one-cell row under a table of two columns is a row of it ("Closing
 *   balance"); a header with a colon in every other cell ("From:", "Subject", "To:", "Date") reads
 *   as labels and values; a date alone in column B of a two-column sheet heads the rows of words
 *   under it; sections under headings in a currency code ("THB 2025"), or under a caption over a
 *   heading that shares one of three words, read as one table.
 * - Sections ({@link mergeParts}): a title alone right above the first part names its Section
 *   ("Statement 2026"), and a page footer right above a copy of the header, or standing alone
 *   between empty rows, names the next part's ("Page 1 of 2"). Headings between empty rows that
 *   cannot label every part (two lines: "Card ending 5678" over "Cardholder: Omer"; or a total line
 *   over the next heading) head nothing: the parts join, the first part's heading over all their
 *   rows and the others left as text under them. Parts that mean different things under one header
 *   (income and expenses) are one table, told apart only by their Section. Tables under one header
 *   on different sheets stay apart.
 * - Lists: a title above a one-column list's header, or a line under it ("Total: 3 guests"), is
 *   read as its header or as one of its records; a one-column list in a workbook with a table on
 *   another sheet is text, so a count reads the other sheet's table.
 *
 * Then, per sheet, the tables under the same header (parts cut at captions, subtotals or page
 * breaks) become one table at the first one's place, so that one `aggregate_table` call reads all
 * their rows ({@link mergeParts}). When each part has a caption of its own right above it ("Card
 * ending 1234"), a first column, "Section", holds it, and a part's own lines (its total) come after
 * the table under its caption again; a grand total stands alone. A heading with an empty row under
 * it, as over each table of an HTML export, is such a caption when every part has one, each of one
 * line and none the same; else it heads nothing. Parts with no caption join as they are; a part
 * with no caption among captioned ones, captions that repeat or a caption of two lines keep the
 * tables apart. A sheet of one column (a list of emails) is one table, its first cell the header,
 * in a workbook with no other table. Then:
 * - One table and nothing else in the whole workbook → **CSV** (RFC 4180). The file gets a CSV
 *   profile, and `aggregate_table` and the CSV features read it.
 * - Anything more (text around the table, tables under different headers, several sheets) →
 *   **Markdown**: text lines as they are, each table as a pipe table, `## <sheet name>` per sheet
 *   when there are several, and `### Table N` before each table when there are several, so the
 *   model knows which number to pass to `aggregate_table`. CSV cannot carry a title: its first line
 *   is the header.
 */

import { removeInvisible } from "keyhole-harness";
import { parseNumber } from "keyhole-harness/files";

export type Sheet = { name: string; rows: string[][] };

export type Block = { kind: "text"; lines: string[] } | { kind: "table"; rows: string[][] };

export type WorkbookText = {
  text: string;
  format: "csv" | "markdown";
  /** Sheets with content. */
  sheets: number;
  tables: number;
};

/**
 * Append `items` to `target` one by one: `target.push(...items)` throws a RangeError past roughly
 * 100,000 items (a big sheet has more rows than that).
 */
export function append<T>(target: T[], items: readonly T[]): T[] {
  for (const item of items) target.push(item);
  return target;
}

/**
 * Whitespace to collapse (a run of two, one that is not a plain space, one at an edge), or a
 * character keyhole drops when it reads a file (`removeInvisible`: controls, zero-width and
 * direction marks, a soft hyphen).
 */
const MESSY = /\s\s|[^\S ]|^\s|\s$|[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\xAD​‪-‮⁠-⁤⁦-⁯]/;

/**
 * Cell text on one line, as keyhole will read it: invisible characters dropped, whitespace
 * (newlines, tabs, no-break spaces) collapsed, trimmed.
 */
export function cleanCell(value: string): string {
  return value && MESSY.test(value) ? removeInvisible(value).replace(/\s+/g, " ").trim() : value; // \s includes no-break spaces
}

const filled = (row: readonly string[]): number => row.reduce((n, cell) => (cell ? n + 1 : n), 0);

const firstFilled = (row: readonly string[]): string => row.find(Boolean) ?? "";

/** Columns up to the row's last filled cell. */
function extent(row: readonly string[]): number {
  let width = row.length;
  while (width > 0 && !row[width - 1]) width -= 1;
  return width;
}

/**
 * Whether `cell` is empty once cleaned (see {@link cleanCell}). Whitespace alone always is, so it
 * is told without cleaning: an export can end every row in thousands of padding cells.
 */
const emptyOnceCleaned = (cell: string): boolean => cell.trim() === "" || cleanCell(cell) === "";

/** Columns up to the row's last cell that is filled once cleaned, as {@link layoutProbe} counts them. */
function cleanExtent(row: readonly string[]): number {
  let width = row.length;
  while (width > 0 && emptyOnceCleaned(row[width - 1] ?? "")) width -= 1;
  return width;
}

const LABEL = /[:：]$/;

/**
 * Labels and their values, nothing else: "Account:", "12-345" (and "Period:", "March"…), or labels
 * whose values are left empty ("Signature:", "", "Date:"). Labels side by side ("Name:", "Phone:")
 * are a header's cells.
 */
const isLabelRow = (row: readonly string[]): boolean => {
  let cells = 0;
  /** The column of the label still waiting for its value. */
  let label = -1;
  for (let column = 0; column < row.length; column += 1) {
    const cell = row[column];
    if (!cell) continue;
    cells += 1;
    if (LABEL.test(cell)) {
      if (label !== -1 && column === label + 1) return false;
      label = column;
    } else if (label === -1) return false;
    else label = -1;
  }
  return cells >= 2;
};

const isTextRow = (row: readonly string[]): boolean => filled(row) <= 1 || isLabelRow(row);

/**
 * Labels whose values are all left empty, side by side or not ("Signature:", "Date:"). With no
 * rows under them they head nothing: under a table, a sign-off line, not a row of it.
 */
const isLabelsOnly = (row: readonly string[]): boolean => filled(row) >= 2 && row.every((cell) => !cell || LABEL.test(cell));

/** A row under a table that is not a row of it: text ({@link isTextRow}), or labels with nothing under them. */
const isTailRow = (row: readonly string[]): boolean => isTextRow(row) || isLabelsOnly(row);

const TOTAL_WORDS = [
  "grand totals?",
  "sub[- ]?totals?",
  "totals?",
  "sum",
  "סה(?:[\"״”“'׳]|''|׳׳)?כ",
  "סך הכו?ל",
  "סיכום",
  "общий итог",
  "итого",
  "итог",
  "всего",
  "(?:ال)?مجموع",
  "(?:ال)?[إا]جمال[يى]",
].join("|");

/** A total word, alone or followed by more words ("Total", "Total debits", "סה״כ לתקופה"). */
const TOTAL = new RegExp(`^(?:${TOTAL_WORDS})(?:\\s|[:：]|$)`, "i");

/**
 * The total word alone, perhaps with a unit and a colon ("Total", "סה״כ:", "Total (₪)"), or with
 * what it sums after a colon ("Total: Account").
 */
const BARE_TOTAL = new RegExp(`^(?:${TOTAL_WORDS})\\s*(?:\\([^)]*\\)\\s*)?(?:[:：].*)?$`, "i");

/** A number, an amount ("(1,200.00)", "₪ 5", "1,234.56-", "12%") or a date. */
const NUMBER_LIKE = /^[-+(]?[\d.,'\s%₪$€£]+[)-]?$|^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}/;

/** A currency keyhole's `parseNumber` reads around an amount ("USD 12.50", "12.50 ש"ח", "¥1,234", "₪ -5"). */
const CURRENCY = /[¥₹₪$€£]|USD|EUR|GBP|ILS|NIS|ש["״]ח/i;

/**
 * A currency sign or code: any sign ("₽", "R$", "US$"), a common code ("CHF", "AED", "THB"), an
 * abbreviation ("руб.", "kr.", "Rs.", "ر.س"). Codes that are also words or abbreviations ("PEN",
 * "PHP", "RM", "TL") are left out, so an amount marked with one reads as a word.
 */
const MONEY_MARK = String.raw`(?:R\$|US\$|\p{Sc}|руб\.?|р\.|kr\.?|zł|Kč|Ft|Rs\.?|лв\.?|грн\.?|ر\.س|د\.إ|ج\.م|ש["״]ח|(?:USD|EUR|GBP|ILS|NIS|CHF|AED|SAR|QAR|KWD|BHD|OMR|JOD|EGP|JPY|CNY|RUB|UAH|BYN|KZT|PLN|CZK|HUF|RON|SEK|NOK|DKK|CAD|AUD|NZD|BRL|MXN|INR|TRY|ZAR|HKD|SGD|KRW|THB|MYR|IDR|VND|TWD|BGN|ARS|CLP|COP|NGN|KES|PKR|BDT)(?![A-Za-z]))`;

/** An amount with a currency mark before or after it, perhaps after a minus sign ("3 700,00 ₽", "CHF 495.00", "−5,212.00"). */
const MONEY = new RegExp(String.raw`^(${MONEY_MARK})?\s?([-−+]?)\s?(${MONEY_MARK})?\s?(\d(?:[\d.,'’\s]*\d)?)\s?(${MONEY_MARK})?$`, "u");

/** A time of day or a duration ("10:05", "9:30 PM", "1:02:03.5"): a value, not a word, though no amount. */
const TIME_LIKE = /^\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:\s?[AaPp]\.?[Mm]\.?)?$/;

/**
 * A number, an amount, a date (see `NUMBER_LIKE`) or a time, an amount `aggregate_table` sums
 * though it carries its currency, or one in a currency it does not read ({@link moneyOf}).
 */
const isNumber = (cell: string): boolean =>
  NUMBER_LIKE.test(cell) || TIME_LIKE.test(cell) || (CURRENCY.test(cell) && parseNumber(cell) !== undefined) || moneyOf(cell) !== undefined;

/** A number with thousands and decimal separators, signs and parentheses taken off ("1,234.56", "1.234,56", "12,50", "1200"): its value. */
function numberOf(text: string): number | undefined {
  const comma = text.lastIndexOf(",");
  const dot = text.lastIndexOf(".");
  if (comma !== -1 && dot !== -1) text = comma > dot ? text.replace(/\./g, "").replace(",", ".") : text.replace(/,/g, "");
  // Numbers grouped in thousands never start with 0, so "0,250" has a decimal comma.
  else if (comma !== -1) text = /^[1-9]\d{0,2}(?:,\d{3})+$/.test(text) ? text.replace(/,/g, "") : text.replace(",", ".");
  else if (text.indexOf(".") !== dot) text = text.replace(/\./g, "");
  const value = text === "" ? Number.NaN : Number(text);
  return Number.isFinite(value) ? value : undefined;
}

/**
 * The value of an amount with one currency mark (see {@link MONEY}: "3 700,00 ₽", "R$ 1.245,50",
 * "1.245,50 kr.", "CHF 495.00"), or of one after a minus sign (U+2212: "−5,212.00").
 */
function moneyOf(cell: string): number | undefined {
  const match = MONEY.exec(cell);
  if (!match) return undefined;
  const [, before, sign = "", between, digits = "", after] = match;
  const marks = [before, between, after].filter(Boolean).length;
  if (marks > 1 || (marks === 0 && sign !== "−")) return undefined;
  const value = numberOf(digits.replace(/[\s'’]/g, ""));
  return value === undefined ? undefined : sign === "-" || sign === "−" ? -value : value;
}

/** A duration as a sheet shows an h:mm or [h]:mm cell ("01:30", "119:45", "1:02:03"): its seconds. */
function secondsOf(cell: string): number | undefined {
  const match = /^(\d{1,6}):([0-5]\d)(?::([0-5]\d(?:[.,]\d+)?))?$/.exec(cell);
  return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number((match[3] ?? "0").replace(",", ".")) : undefined;
}

/** A cell that stands for no value: dashes, "?", "n/a", "TBD", "unknown", an Excel error ("#N/A"). */
const PLACEHOLDER =
  /^(?:[-–—‒―]+|\?+|n\.?\/?a\.?|nan|null|none|nil|tb[acd]|unknown|err(?:or)?|\\N|#(?:N\/A|VALUE!|DIV\/0!|REF!|NAME\?|NUM!|NULL!|SPILL!|CALC!)|לא ידוע|н\/д|غير معروف)$/i;

/** A count with its unit ("3 items", "2 transactions"): what a total row may hold among its sums. */
const COUNT = /^\d+\s+\p{L}/u;

type TotalParts = { label: string; numbers: number; words: { column: number; cell: string }[]; gap: boolean };

/** A phone number in groups ("+44 20 7946 0003", "020 7946 0003", "01.23.45.67.89"), which reads as a number with spaces as thousands separators. */
const SPACED_PHONE = /^(?:\+\d{1,3}|0\d{1,4})(?:[ .-]\d{2,4}){2,}$/;

/** Whether `cell` is a phone number in groups ({@link SPACED_PHONE}): nine digits or more, so a date ("01.03.2026") is none. */
const isSpacedPhone = (cell: string): boolean => SPACED_PHONE.test(cell) && cell.replace(/\D/g, "").length >= 9;

/**
 * What follows a total word in a row: how many of its values are numbers, which are words (a time
 * among them: "סיכום", "דנה", "10:40" ends an agenda), and whether a cell is left empty among them.
 * Placeholders ("-", "n/a", "#DIV/0!") are none of these. Undefined for a row with an email, a
 * link or a phone number among its values: a record ("Total Fitness", "info@example.com", "2"), as
 * no total holds one. Under the total word alone, a number with dashes is a word, not a phone: an
 * account, a card or a season every row holds ("Total", "2025-2026", "900.00"), a unit of the total.
 */
function totalParts(row: readonly string[]): TotalParts | undefined {
  const at = row.findIndex(Boolean);
  const label = row[at] ?? "";
  if (at === -1 || !TOTAL.test(label)) return undefined;
  const last = extent(row) - 1;
  let numbers = 0;
  const words: TotalParts["words"] = [];
  let gap = false;
  let bare: boolean | undefined;
  /** A contact among the values: a record, but under the total word alone an id that reads as a phone number. */
  const recordOf = (cell: string): boolean => !/^\+?\(?\d/.test(cell) || !(bare ??= BARE_TOTAL.test(label));
  for (let column = at + 1; column <= last; column += 1) {
    const cell = row[column] ?? "";
    if (!cell) gap = true;
    else if (PLACEHOLDER.test(cell)) continue;
    else if (isSpacedPhone(cell)) {
      if (recordOf(cell)) return undefined;
      words.push({ column, cell });
    } else if (isNumber(cell) && !TIME_LIKE.test(cell)) numbers += 1;
    else if (CONTACT.test(cell)) {
      if (recordOf(cell)) return undefined;
      words.push({ column, cell });
    } else words.push({ column, cell });
  }
  return { label, numbers, words, gap };
}

/**
 * Durations and nothing else after the total word, but a count ("Total", "", "03:45" under "01:30"
 * and "02:15"; "Total", "3 tasks", "03:45"): a total only when one adds up (see {@link addsUp}), so
 * an agenda's last time ("סיכום", "10:40") is not one.
 */
const durationsOnly = (parts: TotalParts): boolean =>
  parts.numbers === 0 && parts.words.some(({ cell }) => secondsOf(cell) !== undefined) && parts.words.every(({ cell }) => secondsOf(cell) !== undefined || COUNT.test(cell));

/**
 * Whether the word `cell` in a total row is a unit: a count ("3 items"), or what every row above
 * holds in its column (a currency column: "ILS"). The rows above are `rows`, after the data rows of
 * `table` when given ({@link SAMPLE_ROWS} of them at most).
 */
function isUnit(cell: string, column: number, rows: readonly (readonly string[])[], table?: TableBlock): boolean {
  if (COUNT.test(cell)) return true;
  let seen = 0;
  for (const [part, first] of [[rows, 0], [table?.rows ?? [], 1]] as const) {
    for (let at = part.length - 1; at >= first && seen < SAMPLE_ROWS; at -= 1) {
      const value = part[at]?.[column] ?? "";
      if (!value) continue;
      if (value !== cell) return false;
      seen += 1;
    }
  }
  return seen > 0;
}

/**
 * A total row: a total word, then numbers. Words among the values only when one of them is left
 * empty ("Total", "", "370.00", "ILS"), as the units of a total word alone ("Total", "10.50", "ILS" under
 * rows in ILS; "Total", "3 items", "42.50"), or when one of its values adds up (see
 * {@link addsUp}): so a data row named "Total Wine" ("Groceries", "45.00") or an agenda's last item
 * ("סיכום", "דנה", "10:40", "5") is not one. Durations alone only when they add up. `rowsOf` gives
 * the table's data rows above it (after those of `table`, when given), which all but the first tests
 * need; without it only those are made.
 */
function isTotalRow(row: readonly string[], rowsOf?: () => readonly (readonly string[])[], table?: TableBlock): boolean {
  const parts = totalParts(row);
  if (parts === undefined) return false;
  if (parts.numbers === 0) return durationsOnly(parts) && rowsOf !== undefined && addsUp(row, rowsOf(), { table });
  if (parts.words.length === 0 || parts.gap) return true;
  if (rowsOf === undefined) return false;
  const rows = rowsOf();
  if (BARE_TOTAL.test(parts.label) && parts.words.every(({ column, cell }) => isUnit(cell, column, rows, table))) return true;
  return addsUp(row, rows, { table });
}

const DATE_LIKE = /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}/;

/** A plain decimal ("12.50", "-3", "1200"): what the rules of {@link amountOf} read as `Number` does. */
const PLAIN_NUMBER = /^-?\d+(?:\.\d+)?$/;

/**
 * The value of an amount ("1,234.56", "1.234,56", "(500)", "₪ 5", "1,234.56-", "12%", "USD 12.50",
 * "3 700,00 ₽"), or undefined for a date, a time or anything else. A comma after one to three digits
 * and followed by groups of three is a thousands comma ("12,500"); any other single comma is a
 * decimal comma ("12,50", "1234,567").
 */
export function amountOf(cell: string): number | undefined {
  if (PLAIN_NUMBER.test(cell)) return Number(cell); // most cells of a long column
  if (!isNumber(cell) || DATE_LIKE.test(cell) || TIME_LIKE.test(cell)) return undefined;
  let text = cell.replace(/[\s'%₪$€£]/g, "");
  let negative = false;
  if (text.startsWith("(") && text.endsWith(")")) {
    negative = true;
    text = text.slice(1, -1);
  }
  if (text.startsWith("-")) {
    negative = !negative;
    text = text.slice(1);
  } else if (text.startsWith("+")) text = text.slice(1);
  if (text.endsWith("-")) {
    negative = !negative;
    text = text.slice(0, -1);
  }
  const value = numberOf(text);
  if (value !== undefined) return negative ? -value : value;
  // A currency code or a sign after the minus ("USD 12.50", "$-1,234.56"), a currency keyhole does not read ("3 700,00 ₽").
  return parseNumber(cell) ?? moneyOf(cell);
}

/** The decimals an amount is shown with ("42.08": 2), when it has one or two (three are thousands). */
const decimalsOf = (cell: string): number => /\d[.,](\d{1,2})(?!\d)\D*$/.exec(cell)?.[1]?.length ?? 0;

type Sum = { sum: number; count: number };

/**
 * Data rows summed: by key, the sums of their values over all of them and since the last total
 * among them; the columns they fill; how many there are; how many totals among them end a
 * section and add up over it (with `clear`, see {@link sumRows}). An amount's key is its column, a
 * duration's (in seconds) -1 - its column.
 */
type Sums = { all: Map<number, Sum>; section: Map<number, Sum>; used: Set<number>; records: number; confirmed: number };

const noSums = (): Sums => ({ all: new Map(), section: new Map(), used: new Set(), records: 0, confirmed: 0 });

function copySums(sums: Sums): Sums {
  const copy = (map: Map<number, Sum>): Map<number, Sum> => new Map([...map].map(([key, sum]) => [key, { ...sum }]));
  return { all: copy(sums.all), section: copy(sums.section), used: new Set(sums.used), records: sums.records, confirmed: sums.confirmed };
}

/**
 * Whether `value`, read from the cell `cell` of a total under `key` in `column`, is the sum of two
 * values or more `sum`. Shown values are rounded, so each value may put it off by half a unit of an
 * amount's last decimal, or by a minute of a duration shown without seconds (ten values' worth at
 * most).
 */
function isSumOf(value: number, cell: string, key: number, column: number, sum: Sum | undefined): boolean {
  if (sum === undefined || sum.count < 2) return false;
  const decimals = key === column ? decimalsOf(cell) : 0;
  const unit = key !== column ? (/:\d+:/.test(cell) ? 1 : 60) : decimals > 0 ? 0.5 * 10 ** -decimals : 0;
  return Math.abs(value - sum.sum) <= Math.max(0.005, Math.abs(sum.sum) * 1e-9, Math.min(sum.count, 10) * unit);
}

/** A cell's value and its key in {@link Sums}: an amount, or else a duration. */
function valueOf(cell: string, column: number): { key: number; value: number } | undefined {
  const amount = amountOf(cell);
  if (amount !== undefined) return { key: column, value: amount };
  const seconds = secondsOf(cell);
  return seconds === undefined ? undefined : { key: -1 - column, value: seconds };
}

/** A cell's value and key in {@link Sums} ({@link valueOf}): null when it has none, false when the cell is empty. */
type CellValue = { key: number; value: number } | null | false;

/**
 * What a sum reads of a row, kept once a row (a row is read again for each total under it): its
 * first filled cell, cleaned; whether it is a total sure from the row alone ({@link isTotalRow});
 * its cells' values, each read when first asked for ({@link cellValue}).
 */
type RowFacts = { label: string; total: boolean; values: CellValue[] };

const ROW_FACTS = new WeakMap<readonly string[], RowFacts>();

/** What a sum reads of `row` ({@link RowFacts}), kept for the next sum unless `keep` is false (a row read once). */
function rowFacts(row: readonly string[], keep = true): RowFacts {
  let facts = ROW_FACTS.get(row);
  if (facts === undefined) {
    let label = "";
    for (const cell of row) {
      label = cell ? cleanCell(cell) : "";
      if (label) break;
    }
    facts = { label, total: label !== "" && TOTAL.test(label) && isTotalRow(row.map(cleanCell)), values: [] };
    if (keep) ROW_FACTS.set(row, facts);
  }
  return facts;
}

/** The value of `row`'s cell in `column`, read once (see {@link RowFacts}). */
function cellValue(row: readonly string[], facts: RowFacts, column: number): CellValue {
  let value = facts.values[column];
  if (value === undefined) {
    const text = cleanCell(row[column] ?? "");
    value = text ? (valueOf(text, column) ?? null) : false;
    facts.values[column] = value;
  }
  return value;
}

/**
 * Add the data rows `rows` to `sums`: the cells of the `columns` given, or all. Rows may come as
 * parsed (cells are cleaned where they are read). A total among them (sure from the row alone) is
 * no data row, and starts a new section; with `clear`, only where its table ends (an empty or text
 * row after it): amid the rows it is a category, not a subtotal ("Total", "1", "100" between "Yes",
 * "1", "60" and "No", "2", "45" in a long table). With `clear`, such a total that adds up over its
 * section is counted in `confirmed`.
 */
function sumRows(rows: readonly (readonly string[])[], sums: Sums, columns?: readonly number[], clear = false): Sums {
  const add = (row: readonly string[], facts: RowFacts, column: number): void => {
    const found = cellValue(row, facts, column);
    if (found === false) return;
    sums.used.add(column);
    if (found === null) return;
    for (const map of [sums.all, sums.section]) {
      const sum = map.get(found.key) ?? { sum: 0, count: 0 };
      sum.sum += found.value;
      sum.count += 1;
      map.set(found.key, sum);
    }
  };
  for (let at = 0; at < rows.length; at += 1) {
    const row = rows[at] ?? [];
    // With `clear` the rows are a CSV's raw rows, summed once (see totalAddsUp): their facts are not kept.
    const facts = rowFacts(row, !clear);
    if (!facts.label) continue;
    if (facts.total) {
      if (!clear || isTextRow((rows[at + 1] ?? []).map(cleanCell))) {
        if (clear && sectionAddsUp(row.map(cleanCell), sums.section, columns)) sums.confirmed += 1;
        sums.section = new Map();
      }
      continue;
    }
    sums.records += 1;
    if (columns) for (const column of columns) add(row, facts, column);
    else for (let column = 0; column < row.length; column += 1) if (row[column]) add(row, facts, column);
  }
  return sums;
}

/** Whether a value of the total row `total` (in the `columns` given, or any) is the sum `section` holds for its column. */
function sectionAddsUp(total: readonly string[], section: Map<number, Sum>, columns?: readonly number[]): boolean {
  const label = total.findIndex(Boolean);
  return (columns ?? total.map((_, column) => column)).some((column) => {
    const cell = total[column] ?? "";
    if (column <= label || !cell) return false;
    const found = valueOf(cell, column);
    return found !== undefined && found.value !== 0 && isSumOf(found.value, cell, found.key, column, section.get(found.key));
  });
}

/** Each table's sums of its data rows, kept up to date as rows are added to it (see {@link tableSums}). */
const SUMS = new WeakMap<TableBlock, { rows: number; sums: Sums }>();

/** The sums of a table's data rows: each row summed once, however often a total under it is tested. */
function tableSums(table: TableBlock): Sums {
  let known = SUMS.get(table);
  if (!known) {
    known = { rows: 1, sums: noSums() };
    SUMS.set(table, known);
  }
  if (known.rows < table.rows.length) {
    sumRows(table.rows.slice(known.rows), known.sums);
    known.rows = table.rows.length;
  }
  return known.sums;
}

/**
 * Whether a value of the total row `total` adds up over `rows`, the data rows of its table above
 * it (after those of `table`, when given). The value is not zero, and is either the sum of two
 * values or more in its column (amounts, or durations: "03:45" over "01:30" and "02:15"; see
 * {@link isSumOf}), or the count of the rows in a column they leave empty ("Total contacts", "",
 * "2"). The sum is over all the rows, or over those since the last total among them (a subtotal).
 * `clear`, for a CSV (which goes in as it is otherwise): a total amid the rows starts no section
 * (see {@link sumRows}), and a label that is more than a total word ("Total Wine & More", "Sum 41")
 * needs more than chance: a sum of three values or more, two values that add up, or a total above
 * that ends its section and adds up too ("Total January" over two rows, then "Total February").
 */
function addsUp(total: readonly string[], rows: readonly (readonly string[])[], options: { table?: TableBlock; clear?: boolean } = {}): boolean {
  const { table, clear = false } = options;
  const label = total.findIndex(Boolean);
  /** The total's values other than zero: only their columns are read. */
  const values: { column: number; key: number; value: number; cell: string }[] = [];
  total.forEach((cell, column) => {
    if (column <= label || !cell) return;
    const found = valueOf(cell, column);
    if (found !== undefined && found.value !== 0) values.push({ column, cell, ...found });
  });
  if (values.length === 0) return false;
  const sums = table
    ? sumRows(rows, copySums(tableSums(table)))
    : sumRows(
        rows,
        noSums(),
        values.map(({ column }) => column),
        clear,
      );
  const strong = !clear || BARE_TOTAL.test(total[label] ?? "") || sums.confirmed > 0;
  /** A word among the total's values other than `column` ("Total Fitness", "Akko", "2"): a record that counts no rows. */
  const wordAmong = (column: number): boolean =>
    total.some((cell, at) => {
      if (at <= label || at === column) return false;
      const clean = cleanCell(cell);
      return clean !== "" && !PLACEHOLDER.test(clean) && valueOf(clean, at) === undefined;
    });
  let weak = 0;
  return values.some(({ column, key, value, cell }) => {
    if (key === column && value === sums.records && sums.records >= 2 && !sums.used.has(column) && !(clear && !strong && wordAmong(column))) return true;
    let most = 0;
    for (const map of [sums.all, sums.section]) {
      const sum = map.get(key);
      if (isSumOf(value, cell, key, column, sum)) most = Math.max(most, sum?.count ?? 0);
    }
    if (most === 0) return false;
    if (strong || most >= 3) return true;
    weak += 1;
    return weak >= 2;
  });
}

/**
 * What a subtotal holds after its total word: numbers, perhaps with durations or a count ("15:30",
 * "775.00"; "2 items", "495.00"), or durations alone (see {@link durationsOnly}). Whether it adds up
 * is for {@link addsUp} to tell.
 */
const subtotalParts = (parts: TotalParts): boolean =>
  parts.numbers > 0 ? parts.words.every(({ cell }) => secondsOf(cell) !== undefined || COUNT.test(cell)) : durationsOnly(parts);

/** A total word with at least one number after it, or durations alone: a row that may be a total. */
const mayBeTotal = (row: readonly string[]): boolean => {
  const parts = totalParts(row);
  return parts !== undefined && (parts.numbers > 0 || durationsOnly(parts));
};

/**
 * Whether the row that ends `rows` (empty rows and notes under it aside) is a total of the table
 * above it. With `clear`, only when one of its values adds up ({@link addsUp}: "Total", "300" under
 * "100" and "200"; not "sum", "104" under "mean", "5.2"); otherwise by every test of
 * {@link isTotalRow}. The table's rows are those under its header: the first row that is not text,
 * or a header with a blank corner.
 */
export function totalAddsUp(rows: readonly (readonly string[])[], clear = true): boolean {
  const clean = (at: number): string[] => (rows[at] ?? []).map(cleanCell);
  let end = rows.length - 1;
  let total = clean(end);
  while (end > 0 && (filled(total) === 0 || (isTailRow(total) && !mayBeTotal(total)))) {
    end -= 1;
    total = clean(end);
  }
  if (!mayBeTotal(total)) return false;
  // Up to the last filled cell: an empty cell right of the table (formatted in an .xlsx; a trailing
  // comma or space in a CSV) makes it no wider.
  const width = rows.reduce((w, row) => Math.max(w, cleanExtent(row)), 0);
  let header = 0;
  while (header < end && filled(clean(header)) === 0) header += 1;
  while (header < end && isTextRow(clean(header))) {
    const row = clean(header);
    const below = (): string[][] => rows.slice(header + 2, Math.min(end, header + 2 + SAMPLE_ROWS)).map((r) => r.map(cleanCell));
    if (filled(row) === 1 && isBlankCorner(row, clean(header + 1), width, below)) break;
    header += 1;
  }
  // With `clear` the rows go as they are: addsUp cleans only the cells it reads.
  if (clear) return addsUp(total, rows.slice(header + 1, end), { clear: true });
  const data: string[][] = [];
  for (let at = header + 1; at < end; at += 1) data.push(clean(at));
  return isTotalRow(total, () => data);
}

/** Years and year ranges, dates and a lone sign: header words that look like numbers ("Income", "2025", "2026"). */
const HEADER_MARK = /^(?:19|20)\d{2}$|^(?:19|20)\d{2} ?[-–/] ?(?:(?:19|20)?\d{2})$|^[%₪$€£]$|^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}$/;

/** A header row: at least `least` filled cells (and two), none of them a number, a date or a time. */
function isHeaderRow(row: readonly string[], least: number): boolean {
  const cells = row.filter(Boolean);
  return cells.length >= Math.max(2, least) && cells.every((cell) => !isNumber(cell));
}

/** A row as one text line: the filled cells, "Label: value" or joined with " · ". */
export function rowAsLine(row: readonly string[]): string {
  // The line so far ends with the previous cell: test that, not the whole line (a row of 100,000
  // cells would take minutes).
  let line = "";
  let previous = "";
  for (const cell of row) {
    if (!cell) continue;
    line = line === "" ? cell : `${line}${LABEL.test(previous) ? " " : " · "}${cell}`;
    previous = cell;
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
  // The columns in use, in one pass over the cells: asking each column of every row would take
  // width × rows (a note far to the right in one row of 100,000: seconds).
  const width = rows.reduce((w, row) => Math.max(w, row.length), 0);
  const used = new Uint8Array(width);
  for (const row of rows) {
    for (let column = 0; column < row.length; column += 1) if (row[column]) used[column] = 1;
  }
  const keep: number[] = [];
  for (let column = 0; column < width; column += 1) if (used[column]) keep.push(column);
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

/** Filled cells of each header row, counted once (a note far to a header's right makes it thousands of cells wide). */
const HEADER_CELLS = new WeakMap<readonly string[], number>();

/** Filled cells of the header row `header`, counted once however many sections it heads. */
function headerWidth(header: readonly string[]): number {
  let cells = HEADER_CELLS.get(header);
  if (cells === undefined) {
    cells = filled(header);
    HEADER_CELLS.set(header, cells);
  }
  return cells;
}

/** Filled cells of the table's header row: how wide the table is. */
const tableWidth = (table: TableBlock): number => headerWidth(table.rows[0] ?? []);

const sameRow = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((cell, i) => cell === b[i]);

/** Rows to look at when judging what a column holds: enough to tell, and quick on long tables. */
const SAMPLE_ROWS = 200;

type Tally = Map<number, { numbers: number; cells: number }>;

/** Count each column's filled cells, and how many of them are numbers or dates; placeholders ("n/a", "-") left out. */
function tally(rows: readonly (readonly string[])[], into: Tally = new Map()): Tally {
  for (const row of rows) {
    row.forEach((cell, column) => {
      if (!cell || PLACEHOLDER.test(cell)) return;
      const count = into.get(column) ?? { numbers: 0, cells: 0 };
      count.cells += 1;
      if (isNumber(cell)) count.numbers += 1;
      into.set(column, count);
    });
  }
  return into;
}

/** Columns where most of the data cells (`least` at least) are numbers or dates. */
const numericOf = (counts: Tally, least: number): Set<number> =>
  new Set([...counts].filter(([, c]) => c.cells >= least && c.numbers >= c.cells * 0.8).map(([column]) => column));

const numericColumns = (rows: readonly (readonly string[])[], least: number): Set<number> => numericOf(tally(rows), least);

/** Each table's tally of its data rows, kept up to date as rows are added to it (see {@link tableTally}). */
const TALLIES = new WeakMap<TableBlock, { rows: number; counts: Tally }>();

/** What each column of a table's data rows holds: counted once per row however often it is asked. */
function tableTally(table: TableBlock): Tally {
  let known = TALLIES.get(table);
  if (!known) {
    known = { rows: 1, counts: new Map() };
    TALLIES.set(table, known);
  }
  if (known.rows < table.rows.length) {
    tally(table.rows.slice(known.rows), known.counts);
    known.rows = table.rows.length;
  }
  return known.counts;
}

/** Whether `row` has a filled cell in one of the `numeric` columns. */
const overNumbers = (row: readonly string[], numeric: ReadonlySet<number>): boolean => row.some((cell, column) => cell !== "" && numeric.has(column));

/**
 * Whether `rows` (the first rows under it, {@link SAMPLE_ROWS} at most) hold numbers or dates in a
 * column where the row of words `header` has a word.
 */
function headsNumbers(header: readonly string[], rows: readonly (readonly string[])[]): boolean {
  return overNumbers(header, numericColumns(rows, 1));
}

/**
 * Whether `row` is the header of another table shaped like the one `header` heads: filled in the
 * same columns, words in place of its words, and the same years, dates or signs ("Expenses",
 * "2025", "2026" under "Income", "2025", "2026").
 */
function sameShape(row: readonly string[], header: readonly string[]): boolean {
  // Filled in the same columns, so their last filled cells are in the same column (a note far to the right of the header: no walk across it).
  if (extent(row) !== extent(header)) return false;
  let marks = 0;
  let differs = false;
  for (let column = 0; column < Math.max(row.length, header.length); column += 1) {
    const cell = row[column] ?? "";
    const top = header[column] ?? "";
    if (Boolean(cell) !== Boolean(top)) return false;
    if (!cell) continue;
    if (cell === top) {
      if (HEADER_MARK.test(cell)) marks += 1;
    } else if (isNumber(cell) || isNumber(top)) return false;
    else differs = true;
  }
  return marks > 0 && differs;
}

/**
 * The rows of `rows` from `from` (up to `to`, {@link SAMPLE_ROWS} at most) that belong to the
 * section starting there: up to a text row over a row of words, where a new section may begin.
 */
function sectionRows(rows: readonly string[][], from: number, to: number): string[][] {
  const stop = Math.min(to, from + SAMPLE_ROWS);
  for (let at = from; at < stop; at += 1) {
    if (isTextRow(rows[at] ?? []) && isHeaderRow(rows[at + 1] ?? [], 2)) return rows.slice(from, at);
  }
  return rows.slice(from, stop);
}

/**
 * Whether each filled cell of `row` fits a column of the table: one with a header word or with
 * data, a number where its data holds numbers (or nothing yet) and a word where it does not hold
 * mostly numbers. A placeholder ("n/a", "TBD", "-") fits any column.
 */
function fits(table: TableBlock, row: readonly string[]): boolean {
  const header = table.rows[0] ?? [];
  const counts = tableTally(table);
  return row.every((cell, column) => {
    if (!cell) return true;
    const count = counts.get(column);
    if (!count || count.cells === 0) return Boolean(header[column]);
    if (PLACEHOLDER.test(cell)) return true;
    return isNumber(cell) ? count.numbers > 0 : count.numbers < count.cells * 0.8;
  });
}

/**
 * Whether `row` goes on with the table on its own: data filling at least half its columns, or a
 * row of words as wide as it, with no numbers under it and no words where the table holds numbers.
 */
function goesOn(table: TableBlock, row: readonly string[], below: readonly (readonly string[])[]): boolean {
  const width = tableWidth(table);
  if (!isHeaderRow(row, 2)) return filled(row) >= Math.max(2, Math.ceil(width / 2));
  if (filled(row) !== width || headsNumbers(row, below)) return false;
  // Under a table of one row, one number makes a column numeric.
  return !overNumbers(row, numericOf(tableTally(table), table.rows.length <= 2 ? 1 : 2));
}

/**
 * A label and an amount, the label in a column where the table holds numbers or dates: "Opening
 * balance", "", "1,000.00" under "Date", "Description", "Amount". A line about the table, not a
 * row of it.
 */
function isBalanceLine(table: TableBlock, row: readonly string[]): boolean {
  if (filled(row) !== 2) return false;
  const at = row.findIndex(Boolean);
  const label = row[at] ?? "";
  const amount = row.slice(at + 1).find(Boolean) ?? "";
  const count = tableTally(table).get(at);
  return !isNumber(label) && isNumber(amount) && count !== undefined && count.cells > 0 && count.numbers >= count.cells * 0.8;
}

/**
 * Whether `first`, the first row after an empty row, with `rows` under it, continues the table
 * above (see the module comment): "repeat" for a copy of its header, "rows" for more of its rows,
 * undefined for something else.
 */
function continuation(above: TableBlock, first: readonly string[], rows: readonly string[][]): "repeat" | "rows" | undefined {
  const header = above.rows[0] ?? [];
  if (sameRow(first, header)) return "repeat";
  if (sameShape(first, header)) return undefined;
  // A heading of its own with times, years or dates, sharing a word with the table's ("Sensor", "18:00" under "Sensor", "06:00").
  if (!isHeaderRow(first, 2) && sharesHeading(first, header)) return undefined;
  // A placeholder is no word of a header ("Noa", "HR", "n/a" under "Name", "Dept", "Salary").
  const blank = (row: readonly string[]): string[] => row.map((cell) => (PLACEHOLDER.test(cell) ? "" : cell));
  const row = blank(first);
  const below = rows.map(blank);
  // Balances under the table, each a label and an amount: text lines.
  if (isBalanceLine(above, row) && below.every((next) => isBalanceLine(above, next))) return undefined;
  // Data filling at least half its columns, placeholders counted ("10:05", "ERR", "ERR"): more of its rows.
  if (!isHeaderRow(row, 2) && filled(first) >= Math.max(2, Math.ceil(tableWidth(above) / 2))) return "rows";
  if (goesOn(above, row, below)) return "rows";
  if (isHeaderRow(row, 2) && headsNumbers(row, below)) return undefined;
  // A sparse row: more of the table when it fits its columns and the next row goes on with it.
  const next = below[0];
  return filled(row) >= 2 && next !== undefined && fits(above, row) && fits(above, next) && goesOn(above, next, below.slice(1)) ? "rows" : undefined;
}

/**
 * Whether the one-cell `row` is a header with a blank corner (pandas' or R's index column, a
 * pivot's row labels) rather than a title: its cell is in the last of the `width` columns, and
 * `next` starts further left. Not when `next` is a row of words: with more than one column of
 * values ("Name", "City", "Phone" under "Phone list"), or with numbers, emails, phone numbers or
 * links under it ("Name", "Phone" over "Dana", "050-1111111"), that is a header and the cell a
 * title above it. Without `contacts`, emails, phone numbers and links under it are no such sign: a
 * pandas Series of emails with a named index is shaped the same (",email", then "Dana", "missing").
 */
function isBlankCorner(row: readonly string[], next: readonly string[] | undefined, width: number, below: () => readonly (readonly string[])[], contacts = true): boolean {
  if (next === undefined || filled(row) !== 1) return false;
  const at = row.findIndex(Boolean);
  const nextAt = next.findIndex(Boolean);
  if (nextAt === -1 || nextAt >= at || at !== width - 1) return false;
  if (!isHeaderRow(next, 2)) return true;
  if (width > 2) return false;
  const rows = below();
  return !(headsNumbers(next, rows) || (contacts && !next.some((cell) => cell !== "" && isDataCell(cell)) && headsContacts(next, rows)));
}

/** Whether most cells under a word of `header` in `rows` (placeholders aside) are emails, phone numbers or links. */
function headsContacts(header: readonly string[], rows: readonly (readonly string[])[]): boolean {
  return header.some((top, column) => {
    if (top === "") return false;
    let cells = 0;
    let contacts = 0;
    for (const row of rows) {
      const cell = row[column] ?? "";
      if (cell === "" || PLACEHOLDER.test(cell)) continue;
      cells += 1;
      if (CONTACT.test(cell)) contacts += 1;
    }
    return contacts > 0 && contacts >= cells * 0.8;
  });
}

/** Where a sheet's blocks so far leave its last table, for the next segment (see {@link segmentBlocks}). */
type Open = {
  /** The sheet's last table, when nothing but its total lines comes after it, or `noted`. */
  table?: TableBlock;
  /** Total lines came after it: more of its rows make a table of their own, under a copy of its header. */
  closed: boolean;
  /**
   * Text came after it (a note, a footer, a closing balance): only rows like its rows ({@link
   * likeRows}) make a table of their own, under a copy of its header; other rows are laid out anew.
   */
  noted?: boolean;
};

/** A row that cannot be a table's header: narrower than it, holding a number, a date or a "label:", or a "#" comment. */
const cannotHead = (row: readonly string[], width: number): boolean =>
  filled(row) < width || row.some((cell) => cell !== "" && (isNumber(cell) || LABEL.test(cell))) || firstFilled(row).startsWith("#");

/** Whether the row of words `top` heads `next` as data: `next` is no row of words, and has data under one of its words. */
const headsData = (top: readonly string[], next: readonly string[]): boolean =>
  isHeaderRow(top, 2) && !isHeaderRow(next, 2) && next.some((cell, column) => cell !== "" && Boolean(top[column]) && isDataCell(cell));

/** Two cells or more, none of them data ({@link isDataCell}) but times: a heading that may hold years, dates, signs or times. */
const headingLike = (row: readonly string[]): boolean => filled(row) >= 2 && row.every((cell) => cell === "" || !isDataCell(cell) || TIME_LIKE.test(cell));

/**
 * Whether `row` is a heading ({@link headingLike}) that shares a word with `header` in the same
 * column ("Sensor", "18:00" under "Sensor", "06:00"). A code and a number under one with the same
 * code is a heading's cell too ("CAD 201" under "CAD 101"; {@link codedHeading}).
 */
const sharesHeading = (row: readonly string[], header: readonly string[]): boolean =>
  filled(row) >= 2 &&
  row.every((cell, column) => cell === "" || !isDataCell(cell) || TIME_LIKE.test(cell) || codedHeading(cell, header[column] ?? "")) &&
  row.some((cell, column) => cell !== "" && !isNumber(cell) && cell === header[column]);

/** A code of three capitals and a whole number ("CAD 201", "USD 2027"), the code that of `top` ("CAD 101", "USD 2025"): a heading's cell, though it reads as an amount. */
const CODED = /^([A-Z]{3}) ?\d{1,4}$/;
function codedHeading(cell: string, top: string): boolean {
  const code = CODED.exec(cell)?.[1];
  return code !== undefined && code === CODED.exec(top)?.[1];
}

/** Rows like the rows of `table`: in its columns, with an amount, a date or an email in them, not a total or a header of words, years or signs. */
const likeRows = (table: TableBlock, row: readonly string[]): boolean =>
  !isTotalRow(row) && fits(table, row) && row.some((cell) => cell !== "" && (isDataCell(cell) || DATE_LIKE.test(cell)));

/**
 * A label and amounts (or a date), narrower than a table `width` cells wide: "VAT 17%", "", "",
 * "2.89"; "Closing balance", "", "", "", "9,369.50"; "Printed on", "01/04/2026". A line of a table's
 * footer, under its total.
 */
function isSummaryLine(row: readonly string[], width: number): boolean {
  const cells = row.filter(Boolean);
  const label = cells[0] ?? "";
  return cells.length >= 2 && cells.length < width && !isNumber(label) && !PLACEHOLDER.test(label) && cells.slice(1).every((cell) => isNumber(cell) || PLACEHOLDER.test(cell));
}

/** A label and one word (no number), narrower than a table `width` cells wide: "Payment method", "Credit card"; "Currency", "ILS". */
function isWordLine(row: readonly string[], width: number): boolean {
  const cells = row.filter(Boolean);
  return cells.length === 2 && cells.length < width && cells.every((cell) => !isNumber(cell) && !PLACEHOLDER.test(cell) && !CONTACT.test(cell));
}

/** Rows a table's footer may have, from its first total on (see {@link footerStart}). */
const FOOTER_ROWS = 12;

/** Total rows a table may end with ("Subtotal", "VAT", "Total", "Total debits"…): more are rows of it. */
const TOTAL_ROWS = 32;

/**
 * Where the footer of a table's `rows` starts, above `end` (the rows under it are text already):
 * at a total that adds up ({@link addsUp}: "Subtotal", "Total debits"), when every row from it to
 * `end` is a total, a text row, a summary line ({@link isSummaryLine}: "VAT 17%", "Closing
 * balance") or a label and a word ({@link isWordLine}: "Payment method", "Credit card"). `end` when
 * there is none. `data(at)` gives the table's data rows above row `at` (after
 * those of `table`); `least` rows stay in the table.
 */
function footerStart(rows: readonly string[][], end: number, least: number, data: (at: number) => () => string[][], width: number, table?: TableBlock): number {
  let at = end;
  while (at > least && end - at < FOOTER_ROWS) {
    const row = rows[at - 1] ?? [];
    if (!(isTailRow(row) || isSummaryLine(row, width) || isWordLine(row, width) || isTotalRow(row, data(at - 1), table))) break;
    at -= 1;
  }
  for (let first = at; first < end; first += 1) {
    const row = rows[first] ?? [];
    if (mayBeTotal(row) && isTotalRow(row, data(first), table) && addsUp(row, data(first)(), { table })) return first;
  }
  return end;
}

/**
 * Where the table starts under a title: at `start`, or a few rows down at a row of words with a
 * number or a date right under one of its words, when every row before it cannot be a header (see
 * {@link cannotHead}) and none heads data (a narrower table's header): a period ("Period:",
 * "01/03/2026", "31/03/2026"), an account number ("Account number", "12-345"), a filter ("Region",
 * "North").
 */
function headerAfterPreamble(part: readonly string[][], start: number, end: number): number {
  for (let at = start + 1; at <= start + 5 && at + 1 < end; at += 1) {
    const row = part[at] ?? [];
    if (!isHeaderRow(row, 2) || !headsNumbers(row, part.slice(at + 1, at + 2))) continue;
    const width = filled(row);
    const before = part.slice(start, at);
    return before.every((above, index) => cannotHead(above, width) && !headsData(above, before[index + 1] ?? row)) ? at : start;
  }
  return start;
}

/**
 * The blocks of one segment (rows between empty rows), and where they leave the last table.
 * `open.table` is the table the sheet's previous blocks end with (see {@link Open}): rows at the
 * top of this segment may continue it. `laidOut`: the sheet shows a layout ({@link hasLayout}), so
 * rows under the table may be notes, a text row inside it a section caption, and a total row a
 * total. `top`: no table comes before in the sheet, so a one-cell row may be a header with a blank
 * corner, and rows above the header a preamble.
 */
function segmentBlocks(part: readonly string[][], open: Open, laidOut: boolean, top: boolean): { blocks: Block[]; open: Open } {
  const above = open.table;
  const blocks: Block[] = [];
  let tail: Open = { closed: false };
  const addText = (lines: readonly string[]): void => {
    if (lines.length === 0) return;
    const last = blocks[blocks.length - 1];
    if (last?.kind === "text") append(last.lines, lines);
    else blocks.push({ kind: "text", lines: [...lines] });
    tail = { closed: false };
  };
  /**
   * Rows of a table (header first), or more rows of `into`. Total rows at its end become text, and
   * so does a footer under a total that adds up ({@link footerStart}).
   */
  const addTable = (rows: readonly string[][], into?: TableBlock): void => {
    const least = into ? 1 : 2;
    const own = into ? 0 : 1;
    let end = rows.length;
    // The table's data rows above row `at` (after those of `into`), for a total with words among its values.
    const data = (at: number) => (): string[][] => rows.slice(own, at);
    // Total rows at its end, a footer's worth at most (each may sum the rows above it).
    while (laidOut && end > least && rows.length - end < TOTAL_ROWS && isTotalRow(rows[end - 1] ?? [], data(end - 1), into)) end -= 1;
    if (laidOut) end = footerStart(rows, end, least, data, headerWidth(into?.rows[0] ?? rows[0] ?? []), into);
    if (end < least) {
      addText(rows.map(rowAsLine));
      return;
    }
    const table = into ?? { kind: "table" as const, rows: [] };
    append(table.rows, rows.slice(0, end));
    if (!into) blocks.push(table);
    // A footer line names its values' columns when it is a total or holds amounts ("VAT 17% · Amount:
    // 2.89"), not when it holds a date or a word ("Due date · 15/04/2026").
    const named = (row: readonly string[]): boolean => {
      if (isTextRow(row)) return false;
      if (TOTAL.test(firstFilled(row))) return true;
      const label = row.findIndex(Boolean);
      return row.every((cell, column) => column <= label || !cell || amountOf(cell) !== undefined || secondsOf(cell) !== undefined || PLACEHOLDER.test(cell));
    };
    addText(rows.slice(end).map((row) => (named(row) ? totalAsLine(row, table.rows[0] ?? []) : rowAsLine(row))));
    tail = { table, closed: end < rows.length };
  };

  if (above) {
    // Totals at the top, under the table above: text lines naming its columns. After them,
    // balances or averages (labels and values) are text too; other rows are laid out as usual.
    const none = (): string[][] => [];
    let totals = 0;
    while (totals < part.length && isTotalRow(part[totals] ?? [], none, above)) totals += 1;
    if (totals > 0) {
      addText(part.slice(0, totals).map((row) => totalAsLine(row, above.rows[0] ?? [])));
      tail = { table: above, closed: true };
      const rest = part.slice(totals);
      if (rest.length > 0 && !isHeaderRow(rest[0] ?? [], 2) && rest.every((row) => filled(row) === 2)) addText(rest.map(rowAsLine));
      else if (rest.length > 0) {
        const inner = segmentBlocks(rest, tail, laidOut, false);
        for (const block of inner.blocks) {
          if (block.kind === "text") addText(block.lines);
          else blocks.push(block);
        }
        tail = inner.open;
      }
      return { blocks, open: tail };
    }
  }

  const width = part.reduce((w, row) => Math.max(w, row.length), 0);
  /** A header with a blank corner at `at` (see {@link isBlankCorner}): the cheap tests first. */
  const cornerAt = (at: number): boolean => {
    const row = part[at] ?? [];
    if (!top || filled(row) !== 1 || !row[width - 1]) return false;
    return isBlankCorner(row, part[at + 1], width, () => part.slice(at + 2, at + 2 + SAMPLE_ROWS));
  };
  let start = 0;
  let end = part.length;
  while (start < end && isTextRow(part[start] ?? []) && !cornerAt(start)) start += 1;
  while (laidOut && end > start && isTailRow(part[end - 1] ?? [])) end -= 1;
  if (laidOut && start > 0) {
    const at = headerAfterPreamble(part, start, end);
    // Under a later section's caption, a row of the table above is no preamble: only a row with a
    // "label:" ("Period:", "01/03/2026", "31/03/2026"), or a narrower one that does not fit the table
    // above's columns ("Account number", "67-890").
    const preamble = (row: readonly string[]): boolean =>
      row.some((cell) => LABEL.test(cell)) || (filled(row) < filled(part[at] ?? []) && !(above !== undefined && fits(above, row)));
    if (top || part.slice(start, at).every(preamble)) start = at;
  }
  addText(part.slice(0, start).map(rowAsLine));
  const middle = part.slice(start, end);
  const first = middle[0] ?? [];
  let continues = above !== undefined && middle.length > 0 ? continuation(above, first, sectionRows(middle, 1, middle.length)) : undefined;
  // After text under the table, only rows like its rows go on with it (under a copy of its header).
  if (above && open.noted && !(continues === "rows" && likeRows(above, first))) continues = undefined;
  // Under a caption, rows of two cells that go on with the table above and start with a date or a
  // number ("05/02/26", "120.00" under "Date", "Amount") are its rows, not labels and values.
  const labels = !continues || (start > 0 && !middle.some((row) => isNumber(firstFilled(row))));
  if (labels && middle.length > 0 && !isHeaderRow(first, 2) && middle.every((row) => filled(row) === 2)) {
    // Labels and values with no header row ("Opening balance", "5,000"): text, not a table.
    addText(middle.map(rowAsLine));
    addText(part.slice(end).map(rowAsLine));
    return { blocks, open: tail };
  }
  let tableStart = start;
  let into: TableBlock | undefined;
  // A header row is shared, not copied: rows are never changed in place, and a wide one costs its width per copy.
  const copy = (): TableBlock => ({ kind: "table", rows: [above?.rows[0] ?? []] });
  if (above && continues && start === 0) {
    if (!open.closed) {
      // More of the table above; a copy of its header (a page break) is dropped.
      into = above;
      if (continues === "repeat") tableStart += 1;
    } else if (continues === "rows") {
      // More rows after its totals: a table of their own, under a copy of its header, so each total stays under its rows.
      into = copy();
      blocks.push(into);
    }
  } else if (above && continues === "rows" && likeRows(above, first)) {
    // A caption, then rows like the table above's: a table of their own, under a copy of its header.
    into = copy();
    blocks.push(into);
  }
  let header = into?.rows[0] ?? part[tableStart] ?? [];
  /** Filled cells of `header`, counted once (not once a row: a note far to its right would make that width × rows). */
  let headerCells = headerWidth(header);
  /** The data rows of the table being read, before `at` (the last {@link SAMPLE_ROWS}), totals left out. */
  const tableRows = (at: number): string[][] => {
    const from = into ? tableStart : tableStart + 1;
    const own = part.slice(Math.max(from, at - SAMPLE_ROWS), at);
    const rows = into ? [...into.rows.slice(Math.max(1, into.rows.length - SAMPLE_ROWS)), ...own] : own;
    return rows.filter((row) => !rowFacts(row).total);
  };
  /**
   * A row that ends a section of the table: a total sure from the row alone, or a subtotal that only
   * adding up makes a total ({@link subtotalParts}: "Total week 10", "", "15:30"; "Total", "2 items",
   * "495.00").
   */
  const endsSection = (row: readonly string[]): boolean => {
    const facts = rowFacts(row);
    if (facts.total) return true;
    if (!TOTAL.test(facts.label)) return false;
    const parts = totalParts(row);
    return parts !== undefined && subtotalParts(parts);
  };
  /** The rows of the table being read in this segment before `at`, since its last total row: what a subtotal at `at` sums. */
  const sectionBefore = (at: number): string[][] => {
    const from = into ? tableStart : tableStart + 1;
    let first = at;
    while (first > from && !endsSection(part[first - 1] ?? [])) first -= 1;
    return part.slice(first, at);
  };
  /**
   * Whether the rows after the subtotal at `at` are a group of their own, not its footer: two rows
   * or more, then a total labelled like it ("Total housing", then "Total food"; "Subtotal
   * furniture", then "Subtotal services"; not "Total", then "Total paid") that adds up over them,
   * with no rate among them ("GST 5%", "TVA 20%") and no text.
   */
  const groupAfter = (at: number): boolean => {
    const label = firstFilled(part[at] ?? []);
    const word = (text: string): string => text.toLowerCase().split(" ")[0] ?? "";
    for (let after = at + 1; after < end && after <= at + SAMPLE_ROWS; after += 1) {
      const row = part[after] ?? [];
      const name = firstFilled(row);
      if (isTailRow(row) || name.includes("%")) return false;
      if (!mayBeTotal(row)) continue;
      return after - at > 2 && word(name) === word(label) && BARE_TOTAL.test(name) === BARE_TOTAL.test(label) && addsUp(row, part.slice(at + 1, after));
    }
    return false;
  };
  /**
   * The segment's first row, when its rows go into a table already and no copy of its header heads
   * them: a caption there only when it starts with no number ("Customer", "10045"; not "01/04/26",
   * "12.00"). Under a copy of the header (a page break), the first row is a row of the table.
   */
  const opening = into !== undefined && tableStart === start ? tableStart : -1;
  for (let at = opening === -1 ? tableStart + 1 : tableStart; laidOut && at + 1 < end; at += 1) {
    const row = part[at] ?? [];
    const next = part[at + 1] ?? [];
    // A subtotal (numbers, perhaps with durations or a count: "15:30", "2 items"; or durations
    // alone), adding up over the rows since the last total, then rows of data like the table's:
    // they get a table of their own under a copy of its header, as after a subtotal and an empty
    // row, so each total stays under its rows. Rows narrower than the table after it are its
    // footer ("VAT 17%"), unless a total like it closes them as a group of their own.
    const parts = totalParts(row);
    const subtotal = parts !== undefined && subtotalParts(parts);
    if (subtotal && !mayBeTotal(next) && !isTailRow(next) && !isHeaderRow(next, 2) && (!isSummaryLine(next, headerCells) || groupAfter(at))) {
      const section = sectionBefore(at);
      // A section from the top of the segment may begin above it: after an empty row amid a section
      // (a page break), its rows above went into the table already.
      const sums = (): boolean => addsUp(row, section) || (into !== undefined && section.length === at - tableStart && addsUp(row, section, { table: into }));
      if (sums() && fits({ kind: "table", rows: [header, ...section] }, next)) {
        addTable(part.slice(tableStart, at + 1), into);
        into = { kind: "table", rows: [header] };
        blocks.push(into);
        tableStart = at + 1;
        continue;
      }
    }
    // A caption needs a header and a row under it.
    if (at + 2 >= end) continue;
    // A text row; or right above a copy of the header a subtotal, or a narrow row ("Card ending",
    // "5678"): one cell or a label beside its value, or a row that does not fit the table (a
    // sparse record does: "02/03/26", "", "20.00"). A row named like a row of the table is one
    // of its rows ("Omer", "QA" under "Omer", "Ops", "Core").
    const total = (): boolean => isTotalRow(row, () => tableRows(at));
    const narrow = (): boolean => {
      if (filled(row) > 2 || filled(row) >= headerCells) return false;
      const first = row.findIndex(Boolean);
      const rows = tableRows(at);
      if (rows.some((above) => above[first] === row[first])) return false;
      return filled(row) === 1 || Boolean(row[first + 1]) || !fits({ kind: "table", rows: [header, ...rows] }, row);
    };
    if (!isTextRow(row) && !(sameRow(next, header) && (narrow() || total()))) continue;
    if (at === opening && !isTextRow(row) && isNumber(firstFilled(row))) continue;
    // A copy of the header, or a heading of its own: shaped like it, sharing a word with it, or
    // a row of words with numbers under it, or where a total above it has none.
    const caption =
      sameRow(next, header) ||
      sameShape(next, header) ||
      sharesHeading(next, header) ||
      (isHeaderRow(next, 2) &&
        (headsNumbers(next, sectionRows(part, at + 2, end)) ||
          (isTotalRow(part[at - 1] ?? [], () => tableRows(at - 1)) && overNumbers(next, numericColumns(tableRows(at - 1), 1)))));
    if (!caption) continue;
    // A copy of the header with no rows yet (made at the top of the segment, or at a subtotal right above) is dropped, not left an empty table.
    if (into !== undefined && into !== above && at === tableStart && into.rows.length === 1) blocks.splice(blocks.indexOf(into), 1);
    else addTable(part.slice(tableStart, at), into);
    into = undefined;
    // A subtotal right above a copy of the header totals the rows above it: a line naming its columns.
    addText([!isTextRow(row) && total() ? totalAsLine(row, header) : rowAsLine(row)]);
    tableStart = at + 1;
    header = next;
    headerCells = headerWidth(next);
  }
  addTable(part.slice(tableStart, end), into);
  addText(part.slice(end).map(rowAsLine));
  return { blocks, open: tail };
}

/** Which signs of a layout a sheet shows (see {@link hasLayout}). */
export type LayoutSigns = {
  /**
   * Its first filled row is text: a title, labels and values (with `clear`, only above a header
   * that heads data: {@link titleOverHeader}).
   */
  titled: boolean;
  /**
   * An empty row stands between filled rows. With `clear`, only one followed by a row of words
   * with more rows under it (the header a table of its own may have: see `separateTables`), and
   * not when every empty row comes before a copy of the first row (a page break).
   */
  gapped: boolean;
  /** A total row comes last (notes under it aside), sure from the row alone. Never with `clear`. */
  total: boolean;
  /** A row that may be a total comes last (notes under it aside): one if {@link totalAddsUp} says so. */
  maybeTotal: boolean;
  /** A row has two filled cells or more: there may be a table. */
  table: boolean;
  /**
   * A caption stands over a copy of the first row, or over a heading like it, with rows under that
   * ({@link captionOver}): sections of one table. Never with `clear`.
   */
  captioned: boolean;
};

export type LayoutProbe = {
  /** The sheet's next row. */
  add(row: readonly string[]): void;
  /** The signs of a layout the rows so far show. */
  readonly signs: LayoutSigns;
};

/**
 * Options for telling a sheet's layout. `clear`, for a CSV, which goes in as it is otherwise:
 * count only signs that a file with no layout does not show as well. A total row only when it
 * adds up ({@link totalAddsUp}); a text first row as a title only above a header that heads data
 * ({@link titleOverHeader}); an empty row only before the header of another table (and
 * `delimitedLayout` checks that it is one: `separateTables`).
 */
export type LayoutOptions = { clear?: boolean };

/**
 * An email address, a web address, a phone number. The lookahead says first what an address's
 * domain holds to its end (no space, no "@"), so a long cell that is no address fails at once
 * rather than retrying each dot ("admin@10.0.0.1,10.0.0.2,… (all hosts)").
 */
const CONTACT = /^[^\s@]+@(?=[^\s@]+$)[^\s@]+\.[^\s@]+$|^(?:https?:\/\/|www\.)\S+$|^\+?\(?\d[\d ().-]{5,}\d$/i;

/**
 * A cell that no header holds: a number (not a year, a date or a sign: {@link HEADER_MARK}), an
 * email address, a web address, a phone number.
 */
const isDataCell = (cell: string): boolean => !HEADER_MARK.test(cell) && (isNumber(cell) || CONTACT.test(cell));

/**
 * Whether the header cell `top` heads `cell`, a value under it: `cell` is data ({@link isDataCell}),
 * or a year or a date under a word ("Year" over "2021"; a year over a year, a date over a date, are
 * records).
 */
const headsValue = (top: string, cell: string): boolean =>
  cell !== "" && !PLACEHOLDER.test(top) && (isDataCell(cell) || (HEADER_MARK.test(cell) && !HEADER_MARK.test(top) && !isNumber(top)));

/**
 * Whether `row` is a header with a blank corner over row labels, its cells running on to its last
 * one from further right than `next` starts (",Sessions,Users" over "Organic,120,100").
 */
function cornered(row: readonly string[], next: readonly string[] | undefined): boolean {
  const start = row.findIndex(Boolean);
  const nextStart = next?.findIndex(Boolean) ?? -1;
  return start > 0 && nextStart !== -1 && nextStart < start && filled(row) === extent(row) - start && extent(row) >= extent(next ?? []);
}

/**
 * With `clear`: whether the text row `first` (a title, "label:" rows) stands above a header, rather
 * than being the first record of a file with no header. Its cell is not data, and the header (the
 * first row under it nearly as wide as the widest that is not text, or a header with a blank
 * corner) holds no data but heads some: most of the cells under one of its words are values it
 * heads ({@link headsValue}: "Phone" over "050-1111111", "2025" over "100"; not "TBD" over "09:30",
 * nor "but works" over "fast" and "10"). A file of words only shows no header, and goes in as it is.
 */
function titleOverHeader(first: readonly string[], below: readonly (readonly string[] | undefined)[], width: number): boolean {
  if (filled(first) === 1 && isDataCell(firstFilled(first))) return false;
  const rows = below.filter((row): row is readonly string[] => row !== undefined);
  // The widest row that can be a table's: a "label:" row wider than the table is not one.
  const widest = rows.reduce((w, row) => (isTextRow(row) ? w : Math.max(w, filled(row))), 0);
  const at = rows.findIndex(
    (row, index) =>
      (!isTextRow(row) && (filled(row) >= Math.max(2, Math.ceil(widest * 0.75)) || cornered(row, rows[index + 1]))) ||
      (filled(row) === 1 && Boolean(row[width - 1]) && isBlankCorner(row, rows[index + 1], width, () => rows.slice(index + 2))),
  );
  const header = rows[at];
  // A time of day heads a column of other numbers ("Sensor", "06:00", "07:00" over "A", "1.5", "2.0").
  const headsOther = (column: number): boolean =>
    rows.slice(at + 1, at + 1 + SAMPLE_ROWS).some((row) => {
      const cell = row[column] ?? "";
      return cell !== "" && isDataCell(cell) && !TIME_LIKE.test(cell);
    });
  if (header === undefined || header.some((cell, column) => cell !== "" && isDataCell(cell) && !(TIME_LIKE.test(cell) && headsOther(column)))) return false;
  // Words or numbers above it, not only a rule ("+----+-------+", as a database client draws a table's frame).
  if (![first, ...rows.slice(0, at)].some((row) => row.some((cell) => /[\p{L}\p{N}]/u.test(cell)))) return false;
  const data = rows.slice(at + 1);
  return header.some((top, column) => {
    if (top === "") return false;
    let cells = 0;
    let values = 0;
    for (const row of data) {
      const cell = row[column] ?? "";
      if (cell === "" || PLACEHOLDER.test(cell)) continue;
      cells += 1;
      if (headsValue(top, cell)) values += 1;
    }
    return values > 0 && values * 2 > cells;
  });
}

/** What a cell holds, as a heading or a record tells: a year, a date or a time ("h"), a number, a contact, a word; "" when empty. */
function kindOf(cell: string): string {
  if (cell === "") return "";
  if (HEADER_MARK.test(cell) || TIME_LIKE.test(cell)) return "h";
  if (isNumber(cell)) return "n";
  return CONTACT.test(cell) ? "c" : "w";
}

/** Whether two rows hold cells of the same kinds ({@link kindOf}) in every column. */
function sameKinds(a: readonly string[], b: readonly string[]): boolean {
  for (let column = 0; column < Math.max(a.length, b.length); column += 1) if (kindOf(a[column] ?? "") !== kindOf(b[column] ?? "")) return false;
  return true;
}

/** Whether two rows hold the same cells, empty cells at their ends aside. */
function sameCells(a: readonly string[], b: readonly string[]): boolean {
  const width = extent(a);
  if (width !== extent(b)) return false;
  for (let column = 0; column < width; column += 1) if ((a[column] ?? "") !== (b[column] ?? "")) return false;
  return true;
}

/**
 * Whether `row`, right above `next`, is a section caption under the sheet's first row `header`, by
 * the surest of {@link segmentBlocks}'s tests: a text row ("Card 5678", "Summary by category") over
 * a copy of the header, a heading shaped like it ({@link sameShape}) or one sharing a word with it
 * in the same column; or a short row ("Card ending", "5678") over a copy of the header.
 */
function captionOver(row: readonly string[], next: readonly string[], header: readonly string[]): boolean {
  if (!next.some((cell, column) => cell !== "" && cell === header[column])) return false;
  if (sameCells(next, header)) return isTextRow(row) || (filled(row) <= 2 && filled(row) < filled(header));
  return isTextRow(row) && (isHeaderRow(next, 2) || sameShape(next, header) || headingLike(next));
}

/**
 * {@link hasLayout} for rows that go by one at a time, holding only what it needs (the first rows
 * and a few flags): a file too large to hold as a grid of cells as well can still be judged.
 */
export function layoutProbe(options: LayoutOptions = {}): LayoutProbe {
  const clear = options.clear === true;
  let first: string[] | undefined;
  let firstCells = 0;
  let second: string[] | undefined;
  /** The rows after the second, while the first is text: a title above a header, a blank corner. */
  const head: string[][] = [];
  let width = 0;
  let table = false;
  /** An empty row came since the last filled row. */
  let empty = false;
  let gapped = false;
  /** With `clear`: the last row, right after an empty row, was a row of words. */
  let wordsAfterGap = false;
  /** With `clear`: every empty row so far comes before a copy of the first row (a page break: the table goes on). */
  let copiesOnly = true;
  let total: "sure" | "maybe" | undefined;
  /** Without `clear`: the last filled row, when it has one cell, or two in a wider table (a caption perhaps). */
  let short: readonly string[] | undefined;
  /** Without `clear`: the last row was a heading under a caption ({@link captionOver}). */
  let section = false;
  let captioned = false;
  /** Without `clear`: the last row that was not short (the first row to begin with), as it came. */
  let full: readonly string[] | undefined;
  const signs = (): LayoutSigns => {
    if (!first) return { titled: false, gapped: false, total: false, maybeTotal: false, table: false, captioned: false };
    // In a CSV, contacts under a header in column B are no sign of a title over it (see isBlankCorner).
    let titled = isTextRow(first) && !isBlankCorner(first, second, width, () => head, !clear);
    if (titled && clear) titled = titleOverHeader(first, [second, ...head], width);
    return {
      titled,
      gapped: gapped && !(clear && copiesOnly),
      total: !clear && total === "sure",
      maybeTotal: total !== undefined && (clear || total === "maybe"),
      table,
      captioned,
    };
  };
  return {
    add(row) {
      let label = -1;
      let last = -1;
      let count = 0;
      for (let column = 0; column < row.length; column += 1) {
        const cell = row[column] ?? "";
        if (cell === "" || cleanCell(cell) === "") continue;
        if (label === -1) label = column;
        last = column;
        count += 1;
      }
      if (label === -1) {
        if (first) empty = true;
        return;
      }
      let cells: string[] | undefined;
      const cleaned = (): string[] => (cells ??= row.map(cleanCell));
      if (count >= 2) table = true;
      if (empty) {
        if (!clear) gapped = true;
        else {
          if (first === undefined || !sameCells(cleaned(), first)) copiesOnly = false;
          wordsAfterGap = isHeaderRow(cleaned(), 2);
        }
      } else if (wordsAfterGap) {
        gapped = true;
        wordsAfterGap = false;
      }
      empty = false;
      width = Math.max(width, last + 1);
      // A caption over a copy of the first row (or a heading like it), with rows under that: sections.
      if (!clear && !captioned && first !== undefined) {
        const top = first;
        if (section) captioned = true;
        else if (short !== undefined && count >= 2 && row.some((cell, column) => cell !== "" && cleanCell(cell) === top[column])) {
          // In a list with no header, a record under a one-cell row may repeat a cell of the first
          // record ("Wed", "Tal", "Evening" under "Mon", "Lior", "Evening"): a heading not copied from
          // the first row is one only when its cells are not those of a record (kinds unlike the
          // last full row's) or most of them are the first row's.
          const next = cleaned();
          const shared = next.reduce((n, cell, column) => (cell !== "" && cell === top[column] ? n + 1 : n), 0);
          section =
            captionOver(short.map(cleanCell), next, top) && (sameCells(next, top) || full === undefined || !sameKinds(next, full.map(cleanCell)) || shared * 2 > filled(next));
        }
        short = count === 1 || (count === 2 && count < firstCells) ? row : undefined;
        if (count > 2 || (count === 2 && count >= firstCells)) full = row;
      }
      if (!first) {
        first = cleaned();
        firstCells = filled(first);
        full = first;
      }
      else if (!second) second = cleaned();
      else if (head.length < SAMPLE_ROWS && isTextRow(first)) head.push(cleaned());
      // A total row, then nothing but notes ("Total includes VAT" among them): a total under its table.
      if (TOTAL.test(cleanCell(row[label] ?? ""))) {
        const parts = totalParts(cleaned());
        if (parts !== undefined && parts.numbers > 0) total = parts.words.length === 0 || parts.gap ? "sure" : "maybe";
        else if (parts !== undefined && durationsOnly(parts)) total = "maybe";
        else if (!isTextRow(cleaned())) total = undefined;
      } else if (total && count >= 2 && !isTailRow(cleaned())) {
        // Lines under a total ("VAT 17%", "", "1.87"; "Payment method", "", "Credit card") leave it the table's total.
        const wide = Math.max(width, firstCells);
        if (!isSummaryLine(cleaned(), wide) && !isWordLine(cleaned(), wide)) total = undefined;
      }
    },
    get signs() {
      return signs();
    },
  };
}

/** What a note under a table starts with: a mark ("*", "(1)"), "Note", "Source", "Printed"… */
const NOTE = /^(?:[*†‡]|\(\d+\)|(?:notes?|sources?|generated|printed|prepared|הערה|הערות|מקור|הופק|הודפס|примечание|источник|ملاحظة|ملاحظات|المصدر)(?=[\s:：.,;-]|$))/i;

/** How many words a cell holds (cells are cleaned: one space between words). */
const wordsOf = (cell: string): number => (cell === "" ? 0 : cell.split(" ").length);

/**
 * Whether the rows at the bottom of a sheet are notes, not rows of its table: one-cell or "label:"
 * rows (or labels with nothing under them) under a header and a data row at least, one of them a
 * "label:" row, labels alone ("Signature:", "Date:"), a note ({@link NOTE}), words in a column of
 * numbers or dates ("* Not an official document" under the dates), or a sentence under a table three
 * columns wide or more: three words or more, and twice as many as any cell of its column holds
 * ("Prices include VAT" under "Pen", "Pad"; not a record with empty cells, "Omer", "", "").
 */
function notedTail(rows: readonly (readonly string[])[]): boolean {
  const clean = (at: number): string[] => (rows[at] ?? []).map(cleanCell);
  let end = rows.length;
  while (end > 0 && filled(clean(end - 1)) === 0) end -= 1;
  let start = end;
  while (start > 0 && filled(clean(start - 1)) > 0 && isTailRow(clean(start - 1))) start -= 1;
  if (start === end) return false;
  const above: string[][] = [];
  for (let at = Math.max(0, start - SAMPLE_ROWS); at < start; at += 1) {
    const row = clean(at);
    if (filled(row) > 0) above.push(row);
  }
  if (above.length < 2) return false;
  const counts = tally(above.slice(1));
  const width = above.reduce((w, row) => Math.max(w, filled(row)), 0);
  /** The most words a data cell above holds in a column, counted once a column. */
  const most = new Map<number, number>();
  const mostWords = (column: number): number => {
    let words = most.get(column);
    if (words === undefined) {
      words = above.slice(1).reduce((count, row) => Math.max(count, wordsOf(row[column] ?? "")), 0);
      most.set(column, words);
    }
    return words;
  };
  for (let at = start; at < end; at += 1) {
    const row = clean(at);
    if (isLabelRow(row) || isLabelsOnly(row)) return true;
    const column = row.findIndex(Boolean);
    const cell = row[column] ?? "";
    if (NOTE.test(cell)) return true;
    const count = counts.get(column);
    if (count && count.cells >= 2 && count.numbers >= count.cells * 0.8 && !isNumber(cell) && !PLACEHOLDER.test(cell)) return true;
    if (width >= 3 && filled(row) === 1) {
      const words = wordsOf(cell);
      if (words >= 3 && words >= 2 * mostWords(column)) return true;
    }
  }
  return false;
}

/**
 * Whether a sheet shows a layout around its tables: its first filled row is text (a title,
 * labels and values, not a header with a blank corner), an empty row stands between filled ones,
 * a total row comes last (notes under it aside), or (in a workbook) notes come last or a caption
 * stands over a copy of the first row or a heading like it. Without one,
 * the sheet is a single table (or labels and values): see the module comment. `clear`: see
 * {@link LayoutOptions}.
 */
export function hasLayout(rows: readonly (readonly string[])[], options: LayoutOptions = {}): boolean {
  const clear = options.clear === true;
  const probe = layoutProbe(options);
  for (const row of rows) probe.add(row);
  const { titled, gapped, total, maybeTotal, captioned } = probe.signs;
  return titled || gapped || total || captioned || (maybeTotal && totalAddsUp(rows, clear)) || (!clear && notedTail(rows));
}

/** A table block without its spacer columns (other blocks as they are). */
export const compactBlock = (block: Block): Block => (block.kind === "table" ? { kind: "table", rows: compactColumns(block.rows) } : block);

/**
 * Whether the header row `header`, the last before an empty row, heads `row`, the first after it: a
 * row of data (numbers, dates, an email, a phone number) within its columns.
 */
const headerOver = (header: readonly string[], row: readonly string[] | undefined): boolean =>
  row !== undefined &&
  isHeaderRow(header, 2) &&
  !isTextRow(row) &&
  (!isHeaderRow(row, 2) || row.some((cell) => cell !== "" && CONTACT.test(cell))) &&
  extent(row) <= extent(header);

/**
 * A sheet's blocks, and those that open a run of rows after an empty row (or the sheet): no text
 * above such a block is its caption (see {@link mergeParts}).
 */
export type SheetCut = { blocks: Block[]; opening: ReadonlySet<Block> };

/**
 * Cut one sheet's rows into text and table blocks (see the module comment), spacer columns kept.
 * `laidOut` says whether the sheet shows a layout, for a caller that has told already (else
 * {@link hasLayout}).
 */
export function cutSheet(rows: readonly (readonly string[])[], options: { laidOut?: boolean } = {}): SheetCut {
  const laidOut = options.laidOut ?? hasLayout(rows);
  const blocks: Block[] = [];
  const opening = new Set<Block>();
  const segments = segmentsOf(rows);
  let open: Open = { closed: false };
  /** The sheet's last table so far. */
  let lastTable: TableBlock | undefined;
  let top = true;
  for (let index = 0; index < segments.length; index += 1) {
    let part = segments[index] ?? [];
    const next = segments[index + 1];
    // A header (under a title perhaps), an empty row, then its rows: one table. Under one or two
    // captions of one cell ("Income"; "March"), the header goes under them, as it heads each section.
    const last = part[part.length - 1] ?? [];
    let captions = 0;
    while (next !== undefined && captions < 2 && captions + 1 < next.length && filled(next[captions] ?? []) === 1) captions += 1;
    if (next !== undefined && headerOver(last, next[captions]) && part.slice(0, -1).every(isTextRow)) {
      segments[index + 1] = [...next.slice(0, captions), last, ...next.slice(captions)];
      if (part.length === 1) continue;
      part = part.slice(0, -1);
    }
    const into = open.table;
    const had = into?.rows.length ?? 0;
    const laid = segmentBlocks(part, open, laidOut, top);
    // The run's first block, unless the run went on with the table above first.
    const first = laid.blocks[0];
    if (first && !(into && into.rows.length > had)) opening.add(first);
    append(blocks, laid.blocks);
    for (const block of laid.blocks) if (block.kind === "table") lastTable = block;
    // Text after the last table (a note, a page footer, a closing balance): rows like its rows after
    // an empty row still get a table of their own, under a copy of its header.
    open = laid.open.table || !lastTable ? laid.open : { table: lastTable, closed: true, noted: true };
    if (top && laid.blocks.some((block) => block.kind === "table")) top = false;
  }
  return { blocks, opening };
}

/**
 * Cut one sheet's rows into text and table blocks (see {@link cutSheet}). Spacer columns go once a
 * table has all its rows; `compact: false` keeps them.
 */
export function sheetBlocks(rows: readonly (readonly string[])[], options: { compact?: boolean; laidOut?: boolean } = {}): Block[] {
  const { blocks } = cutSheet(rows, options);
  return options.compact === false ? blocks : blocks.map(compactBlock);
}

/**
 * Whether `blocks` are tables only, each after the first under a header of its own: one that
 * repeats the first table's, is shaped like it ({@link sameShape}), or is a row of words with
 * numbers under it that is no record of the table above. A record holds a word where the table
 * holds numbers ("Noa", "HR", "pending" over more salaries; "absent", "DNF", "<5"), so such a row is
 * a header only when it shares a word with the first table's header in the same column, or the rows
 * under it are not like the table's: numbers in a column where it holds mostly words, mostly words
 * where it holds numbers ("North", "N1", "120" under "Q1", "Q2"), numbers in fewer or other
 * columns under a narrower header ("Statistic", "Value"), or a cell in a column it lacks. A status
 * word here and there ("absent", "on leave") and a column left empty are no such sign. How a sheet
 * split by empty rows alone must look to be several tables, rather than one table with blank or
 * cleared rows in it.
 */
export function separateTables(blocks: readonly Block[]): boolean {
  const first = blocks[0];
  if (first?.kind !== "table") return false;
  const top = first.rows[0] ?? [];
  return blocks.every((block, index) => {
    if (block.kind !== "table") return false;
    if (index === 0) return true;
    const header = block.rows[0] ?? [];
    if (sameRow(header, top) || sameShape(header, top)) return true;
    const rows = block.rows.slice(1, 1 + SAMPLE_ROWS);
    const under = numericColumns(rows, 1);
    if (!isHeaderRow(header, 2) || !overNumbers(header, under)) return false;
    if (header.some((cell, column) => cell !== "" && cell === top[column])) return true;
    const above = blocks[index - 1];
    if (above?.kind !== "table") return false;
    const counts = tableTally(above);
    const below = tally(rows);
    /** Columns where at least half the cells are numbers: a status word or two among them leaves a column of numbers one. */
    const half = (of: Tally): Set<number> => new Set([...of].filter(([, c]) => c.cells > 0 && c.numbers * 2 >= c.cells).map(([column]) => column));
    const halfAbove = half(counts);
    const halfBelow = half(below);
    if ([...under].some((column) => !halfAbove.has(column))) return true;
    const before = numericOf(counts, 1);
    if ([...before].some((column) => (below.get(column)?.cells ?? 0) > 0 && !halfBelow.has(column))) return true;
    if (under.size !== before.size && filled(header) < tableWidth(above)) return true;
    return rows.some((row) => row.some((cell, column) => cell !== "" && !counts.has(column) && !above.rows[0]?.[column]));
  });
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

/** A header as a key: its cells up to the last filled one. */
function headerKey(row: readonly string[]): string {
  return JSON.stringify(row.slice(0, extent(row)));
}

/**
 * The caption of the table at `index`, the `first` of its header's parts or a later one: the last
 * line of the text right above it, unless that is a total line ("" for no caption). The text is in
 * the table's run of rows, or, when `gapped`, stands alone between empty rows (a heading over each
 * table of an HTML export); a footer under the part above, then an empty row, heads nothing. A
 * later part's caption stands alone, or right under the part above's total line ("Total · Amount:
 * 16.50", "Card ending 5678"); undefined when the text above is more than that ("Order 2",
 * "Customer · 10045"), which one column cannot hold.
 */
function captionOf(blocks: readonly Block[], index: number, opening: ReadonlySet<Block>, first: boolean, gapped = true): string | undefined {
  const table = blocks[index];
  const above = blocks[index - 1];
  if (!table || above?.kind !== "text" || (opening.has(table) && (!gapped || !opening.has(above)))) return "";
  const { lines } = above;
  const line = lines[lines.length - 1] ?? "";
  if (TOTAL.test(line)) return "";
  if (first || lines.length === 1) return line;
  return !opening.has(above) && TOTAL.test(lines[lines.length - 2] ?? "") ? line : undefined;
}

/**
 * How many lines of the text right under the table at `index` are its own: all of them but a last
 * line that heads the table under them ("Card ending 5678", "Payments").
 */
function ownLines(blocks: readonly Block[], index: number, opening: ReadonlySet<Block>): number {
  const below = blocks[index + 1];
  if (below?.kind !== "text") return 0;
  return below.lines.length - (blocks[index + 2]?.kind === "table" && captionOf(blocks, index + 2, opening, true) ? 1 : 0);
}

/**
 * Whether `captions` (one per part, see {@link captionOf}) can lay the parts out: none unclear,
 * and, when a later part has one, every part one of its own.
 */
function captionsFit(captions: readonly (string | undefined)[]): captions is string[] {
  const rest = captions.slice(1);
  if (rest.includes(undefined)) return false;
  return !rest.some(Boolean) || (captions.every(Boolean) && new Set(captions).size === captions.length);
}

/** The name of the column of captions: "Section", unless the table has a column named so. */
const sectionName = (header: readonly string[]): string => ["Section", "Part", "Group"].find((name) => !header.includes(name)) ?? "Section ·";

/**
 * The tables of one sheet under the same header, as one table at the first one's place (see the
 * module comment), so that one `aggregate_table` call reads all their rows:
 * - parts with no caption (after a subtotal, after a page footer and an empty row) join as they
 *   are, the text untouched;
 * - parts that each have a caption of their own ("Card ending 1234", "Card ending 5678"): a first
 *   column, "Section", holds each row's caption, which leaves the text; it comes back only before
 *   the lines right under its part that are its own ("Card ending 1234", "Total · Amount: 52.50"),
 *   under the last part only as many as the parts above had, as a grand total, a note or a
 *   sign-off there is the whole sheet's;
 * - anything else (a part with no caption among captioned ones, captions that repeat, a caption of
 *   two lines) stays tables of their own. Headings between empty rows count as captions only when
 *   they label every part; else they head nothing.
 * Copies of the header among the rows are dropped. `opening` as in {@link SheetCut}.
 */
export function mergeParts(blocks: readonly Block[], opening: ReadonlySet<Block> = new Set()): Block[] {
  const parts = new Map<string, number[]>();
  blocks.forEach((block, index) => {
    if (block.kind !== "table") return;
    const key = headerKey(block.rows[0] ?? []);
    const list = parts.get(key);
    if (list) list.push(index);
    else parts.set(key, [index]);
  });
  const merged = new Map<number, Block>();
  const later = new Set<number>();
  /** Text blocks whose last line is a caption now in a Section column. */
  const taken = new Set<number>();
  /** Text blocks right under a part: the part's caption, and how many of their first lines are the part's own. */
  const under = new Map<number, { caption: string; count: number }>();
  for (const [key, indexes] of parts) {
    if (indexes.length < 2) continue;
    // Headings between empty rows that cannot label every part (a page header over each page, a
    // heading of two lines) head nothing, so that the parts join as they are.
    const captions = [true, false].map((gapped) => indexes.map((index, part) => captionOf(blocks, index, opening, part === 0, gapped))).find(captionsFit);
    if (!captions) continue;
    const labelled = captions.slice(1).some(Boolean);
    const header = (blocks[indexes[0] ?? 0] as TableBlock).rows[0] ?? [];
    const rows: string[][] = [labelled ? [sectionName(header), ...header] : [...header]];
    const own = indexes.map((index) => ownLines(blocks, index, opening));
    const most = Math.max(0, ...own.slice(0, -1));
    indexes.forEach((index, part) => {
      const caption = captions[part] ?? "";
      for (const row of (blocks[index] as TableBlock).rows.slice(1)) {
        if (headerKey(row) !== key) rows.push(labelled ? [caption, ...row] : row);
      }
      if (part > 0) later.add(index);
      if (labelled) {
        taken.add(index - 1);
        const count = part === indexes.length - 1 ? Math.min(own[part] ?? 0, most) : (own[part] ?? 0);
        if (count > 0) under.set(index + 1, { caption, count });
      }
    });
    merged.set(indexes[0] ?? 0, { kind: "table", rows });
  }
  if (merged.size === 0) return [...blocks];
  const out: Block[] = [];
  blocks.forEach((block, index) => {
    if (later.has(index)) return;
    if (block.kind === "table") {
      out.push(merged.get(index) ?? block);
      return;
    }
    const lines = taken.has(index) ? block.lines.slice(0, -1) : block.lines;
    const context = under.get(index);
    const count = context ? Math.min(context.count, lines.length) : 0;
    if (context && count > 0) out.push({ kind: "text", lines: [context.caption, ...lines.slice(0, count)] });
    if (lines.length > count) out.push({ kind: "text", lines: lines.slice(count) });
  });
  return out;
}

/**
 * A sheet of one column (a list of emails, of names) as one table, its first cell the header, as
 * the sheet saved as CSV reads; undefined for any other sheet. See {@link layoutSheets} for when.
 */
function listTable(rows: readonly (readonly string[])[]): Block | undefined {
  let column = -1;
  const cells: string[][] = [];
  for (const row of rows) {
    let at = -1;
    for (let index = 0; index < row.length; index += 1) {
      if (!row[index] || !cleanCell(row[index] ?? "")) continue;
      if (at !== -1) return undefined;
      at = index;
    }
    if (at === -1) continue;
    if (column === -1) column = at;
    else if (at !== column) return undefined;
    cells.push([cleanCell(row[at] ?? "")]);
  }
  return cells.length >= 2 ? { kind: "table", rows: cells } : undefined;
}

/** A sheet's blocks as written (see the module comment): parts under one header merged, spacer columns dropped. */
export const writtenBlocks = (cut: SheetCut): Block[] => mergeParts(cut.blocks, cut.opening).map(compactBlock);

/** A sheet cut into blocks; sheets with no content are left out. */
export type LaidSheet = { name: string; blocks: Block[] };

function layoutSheets(sheets: readonly Sheet[]): LaidSheet[] {
  const cut = sheets.map((sheet) => writtenBlocks(cutSheet(sheet.rows)));
  // A sheet of one column is a table only in a workbook with no other: a read-me or a cover sheet
  // before the data stays text, so that table 1 is the data.
  const tables = cut.some((blocks) => blocks.some((block) => block.kind === "table"));
  return sheets
    .map((sheet, index) => {
      const list = tables ? undefined : listTable(sheet.rows);
      return { name: cleanCell(sheet.name), blocks: list ? [list] : (cut[index] ?? []) };
    })
    .filter((s) => s.blocks.length > 0);
}

/** How many tables the laid-out sheets hold. */
const tableCount = (laid: readonly LaidSheet[]): number =>
  laid.reduce((n, sheet) => n + sheet.blocks.filter((b) => b.kind === "table").length, 0);

/** The laid-out workbook as Markdown (see the module comment). */
export function markdownText(laid: readonly LaidSheet[]): WorkbookText {
  const tables = tableCount(laid);
  const out: string[] = [];
  let tableNumber = 0;
  laid.forEach((sheet, index) => {
    if (laid.length > 1) out.push(`## ${sheet.name || `Sheet ${index + 1}`}`, "");
    for (const block of sheet.blocks) {
      if (block.kind === "text") {
        append(out, block.lines.map(textLine)).push("");
        continue;
      }
      tableNumber += 1;
      if (tables > 1) out.push(`### Table ${tableNumber}`, "");
      append(out, markdownTable(block.rows)).push("");
    }
  });
  while (out[out.length - 1] === "") out.pop();
  return { text: out.length > 0 ? `${out.join("\n")}\n` : "", format: "markdown", sheets: laid.length, tables };
}

/** Laid-out sheets as CSV (one table and nothing else in the whole workbook) or as Markdown. */
export function laidText(laid: readonly LaidSheet[]): WorkbookText {
  const only = laid.length === 1 && laid[0]?.blocks.length === 1 ? laid[0].blocks[0] : undefined;
  if (only?.kind === "table") return { text: toCsv(only.rows), format: "csv", sheets: 1, tables: 1 };
  return markdownText(laid);
}

/** The workbook as CSV (one table, nothing else) or as Markdown (see the module comment). */
export function workbookText(sheets: readonly Sheet[]): WorkbookText {
  return laidText(layoutSheets(sheets));
}
