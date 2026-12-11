/**
 * The instant file report cards (src/components/shell/FileReportCard.tsx) and their hook
 * (useFileReports.ts), with the sample files' real reports:
 *
 * - rendered on the server in every language: no raw key or placeholder, file names isolated, the
 *   sparkline decorative with a text caption, several cards collapsed but the first, "Ask about this"
 *   only with `onAsk`, no card (nor an empty item) for a report with nothing to show, a column
 *   without a name named by its number, cards that are articles inside one region, line numbers
 *   as plain digits, the ranges of id, year and code columns not grouped and those of rating and
 *   latitude columns with the locale's decimal separator;
 * - in the fake DOM (test/helpers/fakeDom.ts): a finding opens the line preview with its lines (of
 *   that very file), "Ask about this" hands over the finding, a card's header opens and closes it,
 *   "Analyze file" hands focus to the heading when it goes away and says when the report is ready,
 *   a header that repeats a column name renders without key warnings;
 * - the hook: computed after a yield, once per file, empty files and reports with nothing to show
 *   left out;
 * - in the chat view: the cards appear in the empty chat (greeting, demo intro, under the launcher)
 *   once the reports are computed, a finding opens the LinePreviewModal on that line, nothing is
 *   computed while the chat has messages, a result that lands after the chat changed updates
 *   nothing; when the launcher gives way to the greeting, the cards stay open or closed and focus
 *   stays on the same control, also back from a line preview opened before; with two library files
 *   of the same name the preview shows the finding's own; "Ask about this" sends a question naming
 *   the lines with a "lines" pin on them (src/components/shell/fileReportAsk.ts), or puts the text in
 *   the draft while another chat is answering, and under the launcher (no model yet), where focus
 *   stays on the launcher's main button and the composer sends the draft once there is a model.
 */
import { act, useEffect, useState, type JSX, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ingestDocument, MemoryDocumentStore, type DocumentMeta, type StoredDocument } from "keyhole-harness";
import { FileReportCard, FileReportList } from "../src/components/shell/FileReportCard";
import * as fileReportModule from "../src/state/fileReport";
import { forgetFileReports, useFileReports, type FileReportEntry } from "../src/components/shell/useFileReports";
import type { StudioState } from "../src/hooks/useStudioState";
import { I18nProvider } from "../src/i18n/I18nProvider";
import { SUPPORTED_LOCALES, type Locale } from "../src/i18n/locales";
import { createTranslator } from "../src/i18n/translate";
import { buildSampleFiles } from "../src/samples";
import { buildFileReport, type CsvReport, type Finding, type LogReport } from "../src/state/fileReport";
import { ChatView } from "../src/views/ChatView";
import { all, buttonNamed, click, describeNode, active, expectFocusOn, focus, hasButton, inAct, mount, pressKey, query, rerender, tick, unmount, useFakeDom, type FakeElement } from "./helpers/fakeDom";
import { GEMMA_2B, MOCK_CONVERSATIONS, mockConversationFields, mockFileFields, mockModelFields, mockStudioState } from "./helpers/mockStudioState";

vi.mock("../src/components/markdown/Markdown", () => ({
  Markdown: (props: { text: string }) => <div className="md-stand-in">{props.text}</div>,
  preloadMarkdownExtras: () => Promise.resolve(),
}));

vi.mock("../src/components/markdown/CodeBlock", () => ({
  CodeBlock: (props: { code: string }) => <pre>{props.code}</pre>,
}));

const en = createTranslator("en");
const noop = (): void => undefined;

let logDoc: StoredDocument;
let csvDoc: StoredDocument;
let logReport: LogReport;
let csvReport: CsvReport;

beforeAll(async () => {
  const [log, csv] = buildSampleFiles();
  logDoc = await ingestDocument({ id: log!.id, name: log!.name, mimeType: log!.mimeType, text: log!.text });
  csvDoc = await ingestDocument({ id: csv!.id, name: csv!.name, mimeType: csv!.mimeType, text: csv!.text });
  logReport = (await buildFileReport(logDoc)) as LogReport;
  csvReport = (await buildFileReport(csvDoc)) as CsvReport;
});

const ready = (doc: StoredDocument, report: fileReportModule.FileReport): FileReportEntry => ({ status: "ready", meta: doc.meta, report });

async function csvCard(name: string, text: string): Promise<FileReportEntry> {
  const doc = await ingestDocument({ name, text });
  return ready(doc, await buildFileReport(doc));
}

function html(node: ReactElement, locale: Locale = "en"): string {
  return renderToStaticMarkup(<I18nProvider initialLocale={locale}>{node}</I18nProvider>);
}

/** The text of server markup (tags dropped, entities decoded, spaces collapsed). */
const textOf = (markup: string): string =>
  markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+([,.:])/g, "$1")
    .replace(/\s+/g, " ");

// ---------------------------------------------------------------------------
// Server render
// ---------------------------------------------------------------------------

describe("report cards on the server", () => {
  it("render in every language without raw keys or placeholders", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const markup = html(
        <FileReportList entries={[ready(logDoc, logReport), ready(csvDoc, csvReport)]} onJumpToCitation={noop} onAnalyze={noop} onAsk={noop} />,
        locale,
      );
      const text = textOf(markup);
      expect(text, locale).not.toMatch(/\breport\.[a-z]/);
      expect(text, locale).not.toMatch(/\{[a-zA-Z]+\}/);
      expect(text, locale).not.toMatch(/\bundefined\b|\bNaN\b|\[object Object\]/);
      expect(markup, locale).toContain(createTranslator(locale)("report.heading"));
    }
  });

  it("shows a log's facts, levels, a decorative sparkline with a caption, and its findings", () => {
    const markup = html(<FileReportCard entry={ready(logDoc, logReport)} onJumpToCitation={noop} />);
    expect(markup).toContain('<span class="fr-card__name" dir="auto">prod-outage.log</span>');
    expect(markup).toContain(en("report.lines", { count: 560 }));
    expect(markup).toContain("over 28m 00s");
    expect(markup).toContain('<bdi class="fr-level__name" dir="ltr">FATAL</bdi>');
    expect(markup).toMatch(/<svg class="fr-spark__chart"[^>]*aria-hidden="true"/);
    expect(markup).toContain("fr-spark__bar--spike");
    expect(textOf(markup)).toContain("Errors per minute from 02:00 to 02:28, peak 11 at 02:17");
    const findings = markup.match(/class="fr-finding /g) ?? [];
    expect(findings.length).toBe(logReport.findings.length);
    // The template shows its real first line, not the placeholders.
    expect(markup).toContain("lost quorum");
    // A warning says so to screen readers too.
    expect(markup).toContain(`<span class="sr-only">${en("report.warning")} </span>`);
    // One card: no disclosure button.
    expect(markup).not.toContain("aria-expanded");
  });

  it("shows a CSV's rows, columns with their types and value ranges", () => {
    const markup = html(<FileReportCard entry={ready(csvDoc, csvReport)} onJumpToCitation={noop} />);
    expect(markup).toContain("1,220 rows");
    expect(markup).toContain("7 columns");
    expect(markup).toContain('<bdi class="fr-col__name" dir="auto">revenue</bdi><span class="fr-col__type">number</span>');
    expect(textOf(markup)).toContain("revenue 180 to 9,100");
    expect(markup).toContain(en("report.finding.clean"));
  });

  it("writes the ranges of id, year and code columns as plain digits, and quantities grouped", async () => {
    const rows = ["order_id,year,zip,amount"];
    for (let at = 0; at < 20; at++) rows.push(`${100001 + at},${2019 + (at % 8)},${10001 + at * 37},${1000 + at * 250}.50`);
    const entry = await csvCard("orders.csv", rows.join("\n"));
    const text = textOf(html(<FileReportCard entry={entry} onJumpToCitation={noop} />));
    expect(text).toContain("order_id 100001 to 100020");
    expect(text).toContain("year 2019 to 2026");
    expect(text).toContain("zip 10001 to 10704");
    expect(text).toContain("amount 1,000.5 to 5,750.5");
    const ru = textOf(html(<FileReportCard entry={entry} onJumpToCitation={noop} />, "ru"));
    expect(ru).toContain("year от 2019 до 2026");
    // (textOf turns the no-break spaces of the grouping into plain ones.)
    expect(ru).toContain("amount от 1 000,5 до 5 750,5");
    // Plain digits stay left to right in a right-to-left page.
    expect(html(<FileReportCard entry={entry} onJumpToCitation={noop} />, "he")).toContain('<bdi dir="ltr">2019</bdi>');
  });

  it("writes the decimals of rating and latitude columns in the locale's form, every digit kept", async () => {
    const rows = ["rating,latitude,score,year"];
    for (let at = 0; at < 20; at++) {
      rows.push(`${(1.5 + (at % 7) * 0.5).toFixed(1)},${(55.7558 + at * 0.21).toFixed(4)},${(0.125 + at * 0.01).toFixed(3)},${2019 + (at % 8)}`);
    }
    const entry = await csvCard("places.csv", rows.join("\n"));
    const text = textOf(html(<FileReportCard entry={entry} onJumpToCitation={noop} />));
    expect(text).toContain("rating 1.5 to 4.5");
    expect(text).toContain("latitude 55.7558 to 59.7458");
    expect(text).toContain("score 0.125 to 0.315");
    // One card, one decimal separator: the identifiers' too (not "1.5" beside "1 234,5").
    const ru = textOf(html(<FileReportCard entry={entry} onJumpToCitation={noop} />, "ru"));
    expect(ru).toContain("rating от 1,5 до 4,5");
    expect(ru).toContain("latitude от 55,7558 до 59,7458");
    expect(ru).toContain("score от 0,125 до 0,315");
    expect(ru).toContain("year от 2019 до 2026");
    // Arabic keeps Latin digits and the point; the digits stay left to right.
    expect(html(<FileReportCard entry={entry} onJumpToCitation={noop} />, "ar")).toContain('<bdi dir="ltr">55.7558</bdi>');
  });

  it("writes line numbers as plain digits: the same lines the preview and the file number", () => {
    const far: LogReport = {
      ...logReport,
      findings: [
        { code: "spike", severity: "warn", params: { time: "14:03", minute: "", count: 40, median: 2 }, line: 18220, endLine: 18259 },
        {
          code: "template",
          severity: "warn",
          params: { level: "ERROR", count: 1200, template: "x <n>", example: "x 1", lastLine: 18300 },
          line: 12001,
        },
      ],
    };
    const duplicates: CsvReport = {
      ...csvReport,
      findings: [{ code: "duplicates", severity: "warn", params: { count: 1200, of: 10400 }, line: 12000 }],
    };
    const en = textOf(html(<FileReportList entries={[ready(logDoc, far), ready(csvDoc, duplicates)]} onJumpToCitation={noop} onAnalyze={noop} />));
    expect(en).toContain("lines 18220–18259");
    expect(en).toContain("line 12001");
    expect(en).toContain("Same ERROR seen 1,200 times");
    expect(en).toContain("1,200 rows repeat earlier rows exactly, e.g. line 12000 copies line 10400");
    const ru = textOf(html(<FileReportList entries={[ready(logDoc, far), ready(csvDoc, duplicates)]} onJumpToCitation={noop} onAnalyze={noop} />, "ru"));
    expect(ru).toContain("строки 18220–18259");
    expect(ru).toContain("строка 12000 повторяет строку 10400");
  });

  it("collapses every card but the first when there are several", () => {
    const markup = html(<FileReportList entries={[ready(logDoc, logReport), ready(csvDoc, csvReport)]} onJumpToCitation={noop} onAnalyze={noop} />);
    const toggles = markup.match(/<button[^>]*aria-expanded="(true|false)"[^>]*>/g) ?? [];
    expect(toggles.map((tag) => /aria-expanded="true"/.test(tag))).toEqual([true, false]);
    expect(markup.match(/class="fr-card__body"( hidden="")?/g)).toEqual(['class="fr-card__body"', 'class="fr-card__body" hidden=""']);
  });

  it("offers Ask about this only with onAsk, and only on findings that point at lines", () => {
    const without = html(<FileReportCard entry={ready(logDoc, logReport)} onJumpToCitation={noop} />);
    expect(without).not.toContain(en("report.ask"));
    const withAsk = html(<FileReportCard entry={ready(logDoc, logReport)} onJumpToCitation={noop} onAsk={noop} />);
    const withLines = logReport.findings.filter((finding) => finding.line !== undefined).length;
    expect(withAsk.match(/fr-finding__ask/g)?.length).toBe(withLines);
    // A CSV with nothing to report has no finding with lines: no button.
    expect(html(<FileReportCard entry={ready(csvDoc, csvReport)} onJumpToCitation={noop} onAsk={noop} />)).not.toContain("fr-finding__ask");
  });

  it("says when a file is being read, waits for Analyze file or could not be read", () => {
    const meta: DocumentMeta = { ...logDoc.meta, textBytes: 12 * 1024 * 1024 };
    expect(html(<FileReportCard entry={{ status: "pending", meta }} onJumpToCitation={noop} />)).toContain(en("report.pending"));
    const gated = html(<FileReportCard entry={{ status: "gated", meta }} onJumpToCitation={noop} onAnalyze={noop} />);
    expect(gated).toContain(en("report.large", { size: "12 MB" }));
    expect(gated).toContain(en("report.analyze"));
    expect(textOf(html(<FileReportCard entry={{ status: "failed", meta }} onJumpToCitation={noop} />))).toContain(en("report.failed"));
    expect(html(<FileReportList entries={[]} onJumpToCitation={noop} onAnalyze={noop} />)).toBe("");
  });

  it("leaves out a report with nothing to show: no empty item, and the card shown first is open", async () => {
    const blank = await ingestDocument({ name: "blank.csv", text: "\n \n" });
    const none = await buildFileReport(blank);
    expect(none.kind).toBe("none");
    const markup = html(<FileReportList entries={[ready(blank, none), ready(logDoc, logReport)]} onJumpToCitation={noop} onAnalyze={noop} />);
    expect(markup.match(/class="fr-list__item"/g)).toHaveLength(1);
    expect(markup).not.toContain("aria-expanded");
    expect(markup).not.toContain('hidden=""');
    expect(html(<FileReportList entries={[ready(blank, none)]} onJumpToCitation={noop} onAnalyze={noop} />)).toBe("");
  });

  it("makes each card an article inside one labelled region (not a landmark per card)", () => {
    const markup = html(<FileReportList entries={[ready(logDoc, logReport), ready(csvDoc, csvReport)]} onJumpToCitation={noop} onAnalyze={noop} />);
    expect(markup.match(/<section/g)).toHaveLength(1);
    expect(markup.match(/<article class="fr-card" aria-label="[^"]+"/g)).toHaveLength(2);
  });

  it("names a column without a name by its number, in every language", async () => {
    const rows = ["a,b,c,"];
    for (let at = 1; at <= 20; at++) rows.push(`${at},x,y,${at % 5 === 0 ? "" : at}`);
    const entry = await csvCard("unnamed.csv", rows.join("\n"));
    const en = textOf(html(<FileReportCard entry={entry} onJumpToCitation={noop} />));
    expect(en).toContain("Column 4 number");
    expect(en).toContain("4 empty cells in column 4");
    expect(en).not.toContain("Column 4 empty cells");
    const ru = html(<FileReportCard entry={entry} onJumpToCitation={noop} />, "ru");
    expect(ru).toContain("в столбце №\u00a04");
    expect(textOf(ru)).toContain("Столбец 4 число");
    expect(textOf(ru)).toContain("Пустых ячеек в столбце № 4: 4");
    for (const locale of SUPPORTED_LOCALES) {
      const text = textOf(html(<FileReportCard entry={entry} onJumpToCitation={noop} />, locale));
      expect(text, locale).not.toMatch(/\{[a-zA-Z]+\}|report\./);
      if (locale !== "en") expect(text, locale).not.toContain("Column");
    }
  });
});

// ---------------------------------------------------------------------------
// Fake DOM
// ---------------------------------------------------------------------------

describe("report cards in the page", () => {
  useFakeDom();

  const findingButtons = (): FakeElement[] => all().filter((element) => element.matches("button.fr-finding__main"));

  it("opens the line preview of a finding", async () => {
    const onJump = vi.fn();
    await mount(<FileReportCard entry={ready(logDoc, logReport)} onJumpToCitation={onJump} />);
    const buttons = findingButtons();
    expect(buttons).toHaveLength(logReport.findings.filter((finding) => finding.line !== undefined).length);
    await click(buttons[0]!);
    const first = logReport.findings[0]!;
    // The exact file, by id (the library may hold another of the same name).
    expect(onJump).toHaveBeenCalledWith({
      documentId: "sample-prod-outage",
      documentName: "prod-outage.log",
      line: first.line,
      ...(first.endLine ? { endLine: first.endLine } : {}),
    });
    const template = logReport.findings.findIndex((finding) => finding.code === "template");
    await click(buttons[template]!);
    expect(onJump).toHaveBeenLastCalledWith({ documentId: "sample-prod-outage", documentName: "prod-outage.log", line: logReport.findings[template]!.line });
  });

  it("hands the finding and the document to onAsk", async () => {
    const onAsk = vi.fn<(finding: Finding, documentId: string) => void>();
    const onJump = vi.fn();
    await mount(<FileReportCard entry={ready(logDoc, logReport)} onJumpToCitation={onJump} onAsk={onAsk} />);
    const ask = all().filter((element) => element.matches("button.fr-finding__ask"));
    expect(ask[0]?.getAttribute("aria-describedby")).toBe(findingButtons()[0]?.getAttribute("id"));
    await click(ask[1]!);
    expect(onAsk).toHaveBeenCalledWith(logReport.findings[1], "sample-prod-outage");
    expect(onJump).not.toHaveBeenCalled();
  });

  it("opens and closes a card from its header", async () => {
    await mount(<FileReportList entries={[ready(logDoc, logReport), ready(csvDoc, csvReport)]} onJumpToCitation={noop} onAnalyze={noop} />);
    const toggles = all().filter((element) => element.matches("button.fr-card__toggle"));
    const bodyOf = (toggle: FakeElement): FakeElement => query(`#${toggle.getAttribute("aria-controls")!.replace(/:/g, "\\:")}`);
    expect(toggles.map((toggle) => toggle.getAttribute("aria-expanded"))).toEqual(["true", "false"]);
    expect(bodyOf(toggles[1]!).hasAttribute("hidden")).toBe(true);
    await click(toggles[1]!);
    expect(toggles[1]!.getAttribute("aria-expanded")).toBe("true");
    expect(bodyOf(toggles[1]!).hasAttribute("hidden")).toBe(false);
    await click(toggles[0]!);
    expect(toggles[0]!.getAttribute("aria-expanded")).toBe("false");
  });

  it("moves focus to the card's heading when Analyze file goes away", async () => {
    const meta: DocumentMeta = { ...logDoc.meta, textBytes: 12 * 1024 * 1024 };
    const onAnalyze = vi.fn();
    await mount(<FileReportCard entry={{ status: "gated", meta }} onJumpToCitation={noop} onAnalyze={onAnalyze} />);
    const analyze = buttonNamed(en("report.analyze"));
    await focus(analyze);
    await click(analyze);
    expect(onAnalyze).toHaveBeenCalledWith("sample-prod-outage");
    await rerender(<FileReportCard entry={{ status: "pending", meta }} onJumpToCitation={noop} onAnalyze={onAnalyze} />);
    expect(hasButton(en("report.analyze"))).toBe(false);
    expectFocusOn(query("h3.fr-card__title"));
  });

  it("says politely when the report asked for with Analyze file is ready", async () => {
    const meta: DocumentMeta = { ...logDoc.meta, textBytes: 12 * 1024 * 1024 };
    await mount(<FileReportCard entry={{ status: "gated", meta }} onJumpToCitation={noop} onAnalyze={noop} />);
    // The live region is there before its text changes.
    const status = query('.fr-card [role="status"]');
    expect(status.textContent).toBe("");
    await click(buttonNamed(en("report.analyze")));
    await rerender(<FileReportCard entry={{ status: "pending", meta }} onJumpToCitation={noop} onAnalyze={noop} />);
    expect(query('.fr-card [role="status"]').textContent).toBe("");
    await rerender(<FileReportCard entry={{ status: "ready", meta, report: logReport }} onJumpToCitation={noop} onAnalyze={noop} />);
    expect(query('.fr-card [role="status"]').textContent).toBe(en("report.ready", { name: "\u2068prod-outage.log\u2069" }));
    // A report nobody asked for appears without a word.
    await unmount();
    await mount(<FileReportCard entry={ready(logDoc, logReport)} onJumpToCitation={noop} />);
    expect(all().some((element) => element.matches('[role="status"]'))).toBe(false);
  });

  it("renders a header that repeats a column name without key warnings", async () => {
    const rows = ["amount,amount,city"];
    for (let at = 1; at <= 20; at++) rows.push(`${at},${at * 2},Haifa`);
    const entry = await csvCard("twice.csv", rows.join("\n"));
    await mount(<FileReportCard entry={entry} onJumpToCitation={noop} />);
    // Both ranges shown (console.error, e.g. a duplicate key, would fail the test).
    expect(all().filter((element) => element.matches(".fr-range"))).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// The hook
// ---------------------------------------------------------------------------

describe("useFileReports", () => {
  useFakeDom();
  beforeEach(() => forgetFileReports());
  afterEach(() => forgetFileReports());

  let setDocs: (docs: readonly DocumentMeta[]) => void = noop;
  let latest: ReturnType<typeof useFileReports> | null = null;
  /** The statuses of every render, in order. */
  let seen: string[] = [];
  /** Reports built so far, as each commit of the probe saw it (right after the hook's effect started its work). */
  let builtAtCommit: number[] = [];
  /** How many reports were built so far (a test with a spy sets it). */
  let countBuilds: () => number = () => 0;

  type ProbeProps = {
    initial: readonly DocumentMeta[];
    stored: Record<string, StoredDocument>;
    /** Switch to a chat without files in an effect after the hook's own (its work has started). */
    leaveOnMount?: boolean;
  };

  function Probe({ initial, stored, leaveOnMount = false }: ProbeProps): JSX.Element {
    const [docs, set] = useState(initial);
    setDocs = set;
    latest = useFileReports(docs, stored);
    const statusLine = latest.entries.map((entry) => entry.status).join(",");
    seen.push(statusLine);
    // Runs after the hook's own effects of the same commit.
    useEffect(() => {
      builtAtCommit.push(countBuilds());
    });
    useEffect(() => {
      if (leaveOnMount) set([]);
    }, [leaveOnMount]);
    return <p>{statusLine}</p>;
  }

  beforeEach(() => {
    seen = [];
    latest = null;
    builtAtCommit = [];
    countBuilds = () => 0;
  });

  const statuses = (): string[] => latest?.entries.map((entry) => entry.status) ?? [];

  /** Lets the reports finish (each yields to the page, a CSV twice). */
  const settleHook = async (): Promise<void> => {
    for (let round = 0; round < 20 && statuses().includes("pending"); round++) await inAct(noop);
  };

  /** Another view of the same files at the same time (its work joins the first one's). */
  function Twin({ docs, stored }: { docs: readonly DocumentMeta[]; stored: Record<string, StoredDocument> }): JSX.Element {
    const reports = useFileReports(docs, stored);
    return <p>{reports.entries.map((entry) => entry.status).join(",")}</p>;
  }

  it("computes after a yield, once, and only for non-empty logs and CSVs whose text is loaded", async () => {
    const build = vi.spyOn(fileReportModule, "buildFileReport");
    countBuilds = () => build.mock.calls.length;
    const note = await ingestDocument({ name: "note.txt", text: "hello" });
    const empty = await ingestDocument({ name: "empty.log", text: "" });
    const stored = { [logDoc.meta.id]: logDoc, [csvDoc.meta.id]: csvDoc, [note.meta.id]: note, [empty.meta.id]: empty };
    const missing: DocumentMeta = { ...logDoc.meta, id: "not-loaded" };
    const docs = [logDoc.meta, note.meta, missing, empty.meta, csvDoc.meta];
    await mount(
      <>
        <Probe initial={docs} stored={stored} />
        <Twin docs={docs} stored={stored} />
      </>,
    );
    // Never computed while rendering: the first render shows both as pending. Nor in the effect
    // itself: the work waits for a yield to the page, so the first commit ends with nothing built.
    // (Checked at the commit, not after mount: act's own wait and the yield are both macrotasks,
    // and Node runs a setTimeout(0) and a setImmediate in either order.)
    expect(seen[0]).toBe("pending,pending");
    expect(builtAtCommit[0]).toBe(0);
    await settleHook();
    expect(statuses()).toEqual(["ready", "ready"]);
    expect(latest?.entries.map((entry) => entry.meta.id)).toEqual(["sample-prod-outage", "sample-sales-2026"]);
    // Once per file, for both views.
    expect(build.mock.calls.map(([doc]) => doc.meta.id)).toEqual(["sample-prod-outage", "sample-sales-2026"]);
    // Cached: another chat with the same file shows it at once.
    seen = [];
    await inAct(() => setDocs([csvDoc.meta]));
    expect(seen).toEqual(["ready"]);
    expect(build).toHaveBeenCalledTimes(2);
  });

  it("drops a file whose report has nothing to show once it is computed", async () => {
    const blank = await ingestDocument({ name: "blank.csv", text: "\n \n" });
    await mount(<Probe initial={[blank.meta, logDoc.meta]} stored={{ [blank.meta.id]: blank, [logDoc.meta.id]: logDoc }} />);
    expect(seen[0]).toBe("pending,pending");
    await settleHook();
    expect(latest?.entries.map((entry) => `${entry.meta.name}:${entry.status}`)).toEqual(["prod-outage.log:ready"]);
  });

  it("waits for analyze() above the size limit", async () => {
    const big: StoredDocument = { ...logDoc, meta: { ...logDoc.meta, id: "big-log", textBytes: 11 * 1024 * 1024 } };
    await mount(<Probe initial={[big.meta]} stored={{ [big.meta.id]: big }} />);
    await inAct(noop);
    await inAct(noop);
    expect(seen.every((line) => line === "gated")).toBe(true);
    await inAct(() => latest!.analyze("big-log"));
    await settleHook();
    expect(statuses()).toEqual(["ready"]);
    expect(seen.filter((line, at) => line !== seen[at - 1])).toEqual(["gated", "pending", "ready"]);
  });

  it("updates nothing when the chat changed before the result landed (and keeps the result)", async () => {
    // The hook's effect starts the work, then the chat changes before the yield ran.
    await mount(<Probe initial={[logDoc.meta]} stored={{ [logDoc.meta.id]: logDoc }} leaveOnMount />);
    await inAct(noop);
    await inAct(noop);
    expect(statuses()).toEqual([]);
    expect(seen.filter((line, at) => line !== seen[at - 1])).toEqual(["pending", ""]);
    // The report was kept: back in a chat with the file, it shows at once.
    seen = [];
    await inAct(() => setDocs([logDoc.meta]));
    expect(seen).toEqual(["ready"]);
  });

  it("drops the work of an unmounted view without warnings", async () => {
    await mount(<Probe initial={[logDoc.meta, csvDoc.meta]} stored={{ [logDoc.meta.id]: logDoc, [csvDoc.meta.id]: csvDoc }} />);
    await unmount();
    // The reports finish after the unmount (console.error would fail the test).
    await act(async () => {
      await tick();
      await tick();
    });
  });
});

// ---------------------------------------------------------------------------
// The chat view
// ---------------------------------------------------------------------------

describe("report cards in the chat view", () => {
  useFakeDom();
  beforeEach(() => forgetFileReports());
  afterEach(() => forgetFileReports());

  async function studioWith(overrides: Partial<StudioState>): Promise<StudioState> {
    const store = new MemoryDocumentStore();
    await store.put(logDoc);
    await store.put(csvDoc);
    return mockStudioState({
      ...mockFileFields([logDoc.meta, csvDoc.meta], [logDoc.meta.id, csvDoc.meta.id], { draft: true }),
      storedDocsMap: { [logDoc.meta.id]: logDoc, [csvDoc.meta.id]: csvDoc },
      // The line preview reads the text through the DocumentStore interface only.
      store: store as unknown as StudioState["store"],
      ...overrides,
    });
  }

  /** Lets the reports (and the line preview's read) finish: until no card says it is reading. */
  const settle = async (): Promise<void> => {
    const reading = en("report.pending");
    for (let round = 0; round < 50; round++) {
      await inAct(noop);
      if (round >= 2 && !all().some((element) => element.matches(".fr-card__status") && element.textContent.includes(reading))) return;
    }
  };

  it("shows the outage log's card in the greeting; a finding opens the line preview on its line", async () => {
    const studio = await studioWith(mockModelFields({ backendTab: "webgpu", loadedPresetId: GEMMA_2B }));
    await mount(<ChatView studio={studio} />);
    await settle();
    const card = query(".cv-greeting .fr-card");
    expect(card.getAttribute("aria-label")).toBe(en("report.card", { name: "⁨prod-outage.log⁩" }));
    const spike = logReport.findings.find((finding) => finding.code === "spike")!;
    const range = en("report.lineRange", { line: spike.line!, endLine: spike.endLine! });
    const button = all().find((element) => element.matches(".cv-greeting button.fr-finding__main") && element.textContent.includes(range))!;
    expect(button.textContent).toContain("Unusual spike at 02:17");
    await click(button);
    await settle();
    const dialog = query('[aria-modal="true"]');
    expect(dialog.textContent).toContain("prod-outage.log");
    const cited = all().filter((element) => element.matches(".nerd-line.is-cited"));
    expect(cited.length).toBeGreaterThan(0);
    expect(cited.map((element) => Number(element.querySelector(".nerd-line__no")!.textContent))).toEqual(
      Array.from({ length: spike.endLine! - spike.line! + 1 }, (_, at) => spike.line! + at),
    );
  });

  it("shows the cards with the demo and under the launcher, never in a chat with messages", async () => {
    await mount(<ChatView studio={await studioWith(mockModelFields({ backendTab: "demo" }))} />);
    await settle();
    expect(all().filter((element) => element.matches(".cv-demo .fr-card"))).toHaveLength(2);

    await rerender(<ChatView studio={await studioWith({})} />);
    await settle();
    expect(all().filter((element) => element.matches(".fr-after-hero .fr-card"))).toHaveLength(2);

    forgetFileReports();
    await rerender(
      <ChatView
        studio={await studioWith({
          ...mockModelFields({ backendTab: "webgpu", loadedPresetId: GEMMA_2B }),
          ...mockConversationFields([MOCK_CONVERSATIONS.outage], MOCK_CONVERSATIONS.outage.id),
        })}
      />,
    );
    await settle();
    expect(all().some((element) => element.matches(".fr-region"))).toBe(false);
    await tick();
  });

  const readyModel = (): Partial<StudioState> => mockModelFields({ backendTab: "webgpu", loadedPresetId: GEMMA_2B });
  const findingsIn = (scope: string): FakeElement[] => all().filter((element) => element.matches(`${scope} button.fr-finding__main`));
  const toggles = (): FakeElement[] => all().filter((element) => element.matches("button.fr-card__toggle"));

  it("keeps the cards open or closed, and focus on the same finding, when the launcher gives way to the greeting", async () => {
    await mount(<ChatView studio={await studioWith({})} />);
    await settle();
    expect(toggles().map((toggle) => toggle.getAttribute("aria-expanded"))).toEqual(["true", "false"]);
    await click(toggles()[1]!);
    const before = findingsIn(".fr-after-hero");
    expect(before.length).toBeGreaterThan(1);
    await focus(before[1]!);
    // The model becomes ready (a download finished): the launcher hero and its cards go away.
    await rerender(<ChatView studio={await studioWith(readyModel())} />);
    await settle();
    const after = findingsIn(".cv-greeting");
    expect(after).toHaveLength(before.length);
    expect(before[1]!.isConnected).toBe(false);
    expect(describeNode(active())).toBe(describeNode(after[1]!));
    expectFocusOn(after[1]!);
    expect(toggles().map((toggle) => toggle.getAttribute("aria-expanded"))).toEqual(["true", "true"]);
  });

  it("moves focus from a card's toggle to the same toggle in the greeting", async () => {
    await mount(<ChatView studio={await studioWith({})} />);
    await settle();
    await focus(toggles()[1]!);
    await rerender(<ChatView studio={await studioWith(readyModel())} />);
    await settle();
    expect(query(".cv-greeting").contains(active())).toBe(true);
    expectFocusOn(toggles()[1]!);
  });

  it("gives focus back to the finding when its preview closes after the launcher gave way", async () => {
    await mount(<ChatView studio={await studioWith({})} />);
    await settle();
    const finding = findingsIn(".fr-after-hero")[0]!;
    await focus(finding);
    await click(finding);
    await settle();
    expect(query('[aria-modal="true"]').textContent).toContain("prod-outage.log");
    // The model becomes ready while the preview is open.
    await rerender(<ChatView studio={await studioWith(readyModel())} />);
    await settle();
    expect(finding.isConnected).toBe(false);
    await click(buttonNamed(en("common.close")));
    await settle();
    expect(all().some((element) => element.matches('[aria-modal="true"]'))).toBe(false);
    expectFocusOn(findingsIn(".cv-greeting")[0]!);
  });

  it("previews the finding's own file when the library holds another of the same name", async () => {
    const oldText = Array.from({ length: 40 }, (_, at) => `2026-03-14T09:${String(at).padStart(2, "0")}:00Z INFO OLD FILE line ${at + 1}`).join("\n");
    const newLines = Array.from({ length: 30 }, (_, at) => `2026-03-14T10:${String(at).padStart(2, "0")}:00Z INFO NEW FILE ok`);
    newLines.push("2026-03-14T10:30:00Z ERROR NEW FILE boom");
    // The older upload comes first in the library (ids in IndexedDB order).
    const older = await ingestDocument({ id: "app-aaaa", name: "app.log", text: oldText });
    const newer = await ingestDocument({ id: "app-zzzz", name: "app.log", text: newLines.join("\n") });
    const store = new MemoryDocumentStore();
    await store.put(older);
    await store.put(newer);
    await mount(
      <ChatView
        studio={mockStudioState({
          ...mockFileFields([older.meta, newer.meta], [newer.meta.id], { draft: true }),
          storedDocsMap: { [older.meta.id]: older, [newer.meta.id]: newer },
          store: store as unknown as StudioState["store"],
          ...readyModel(),
        })}
      />,
    );
    await settle();
    const finding = findingsIn(".cv-greeting").find((element) => element.textContent.includes(en("report.line", { line: 31 })))!;
    await click(finding);
    await settle();
    const cited = all().filter((element) => element.matches(".nerd-line.is-cited"));
    expect(cited.map((element) => element.textContent)).toEqual(["31" + "2026-03-14T10:30:00Z ERROR NEW FILE boom"]);
  });

  it("sends Ask about this as a question naming the lines, pinned to those lines of the finding's file", async () => {
    const handleSend = vi.fn<StudioState["handleSend"]>(() => "sent");
    await mount(<ChatView studio={await studioWith({ ...readyModel(), handleSend })} />);
    await settle();
    const spikeIndex = logReport.findings.findIndex((finding) => finding.code === "spike");
    const spike = logReport.findings[spikeIndex]!;
    const asks = all().filter((element) => element.matches(".cv-greeting .fr-card button.fr-finding__ask"));
    // The log's card is the first and open; its findings come first.
    await click(asks[spikeIndex]!);
    expect(handleSend).toHaveBeenCalledTimes(1);
    const [text, pin] = handleSend.mock.calls[0]!;
    expect(text).toContain("In \u2068prod-outage.log\u2069");
    expect(text).toContain(en("report.lineRange", { line: String(spike.line), endLine: String(spike.endLine) }));
    expect(text).toContain("Unusual spike at \u206802:17\u2069");
    expect(pin).toEqual({ recipeId: "lines", documentId: logDoc.meta.id, startLine: spike.line, endLine: spike.endLine });
  });

  it("puts the question in the draft, without a pin, while another chat is answering", async () => {
    const handleSend = vi.fn<StudioState["handleSend"]>(() => "busy");
    const setInputText = vi.fn<StudioState["setInputText"]>();
    await mount(<ChatView studio={await studioWith({ ...readyModel(), handleSend, setInputText })} />);
    await settle();
    const ask = all().find((element) => element.matches(".cv-greeting .fr-card button.fr-finding__ask"))!;
    await click(ask);
    expect(handleSend).toHaveBeenCalledTimes(1);
    const update = setInputText.mock.calls.at(-1)?.[0];
    const drafted = typeof update === "function" ? update("") : update;
    expect(drafted).toBe(handleSend.mock.calls[0]![0]);
  });

  /**
   * Under the launcher no model is ready or loading: `handleSend` asks for one (it bumps
   * `modelAttention`, as the hook does) and returns "needs-model". The draft and the attention
   * live in state here, so the composer and the focus effect see them change.
   */
  describe("under the launcher (no model yet)", () => {
    let setLive: (update: (prev: StudioState) => StudioState) => void = () => undefined;
    function Live({ initial, render }: { initial: StudioState; render: (studio: StudioState) => ReactNode }): JSX.Element {
      const [studio, set] = useState(initial);
      setLive = set;
      return <>{render(studio)}</>;
    }
    const patch = (change: (prev: StudioState) => Partial<StudioState>): void => setLive((prev) => ({ ...prev, ...change(prev) }));
    const update = (change: Partial<StudioState>): Promise<void> => act(async () => patch(() => change));
    const needsModel = vi.fn<StudioState["handleSend"]>(() => {
      patch((prev) => ({ modelAttention: prev.modelAttention + 1 }));
      return "needs-model";
    });
    // A block body: a function returned from beforeEach would run as its cleanup.
    beforeEach(() => {
      needsModel.mockClear();
    });

    async function mountLauncher(inputText = ""): Promise<void> {
      const studio = await studioWith({
        handleSend: needsModel,
        inputText,
        setInputText: (action) => patch((prev) => ({ inputText: typeof action === "function" ? action(prev.inputText) : action })),
      });
      await mount(<Live initial={studio} render={(live) => <ChatView studio={live} />} />);
      await settle();
    }
    const textBox = (): FakeElement => query("textarea.cv-composer__input");
    const firstAsk = (): FakeElement => all().find((element) => element.matches(".fr-after-hero .fr-card button.fr-finding__ask"))!;

    it("puts the question in the draft and leaves focus on the launcher's main button", async () => {
      await mountLauncher();
      await focus(firstAsk());
      await click(firstAsk());
      expect(needsModel).toHaveBeenCalledTimes(1);
      const [question, pin] = needsModel.mock.calls[0]!;
      expect(pin?.recipeId).toBe("lines");
      expect(textBox().value).toBe(question);
      expectFocusOn(query(".cv-hero [data-attention-target]"));
    });

    it("keeps a draft the user already typed", async () => {
      await mountLauncher("my own question");
      await click(firstAsk());
      expect(needsModel).toHaveBeenCalledTimes(1);
      expect(textBox().value).toBe("my own question");
    });

    it("sends the drafted question from the composer once a model is ready (the text, without the pin)", async () => {
      await mountLauncher();
      await click(firstAsk());
      const question = needsModel.mock.calls[0]![0]!;
      const sent = vi.fn<StudioState["handleSend"]>(() => "sent");
      // The model becomes ready (loaded from the launcher): the launcher gives way to the greeting.
      await update({ ...readyModel(), handleSend: sent });
      await settle();
      expect(all().some((element) => element.matches(".cv-hero"))).toBe(false);
      expect(textBox().value).toBe(question);
      await focus(textBox());
      await pressKey(textBox(), "Enter");
      // The composer sends the open chat's draft: no override, no pin.
      expect(sent).toHaveBeenCalledTimes(1);
      expect(sent.mock.calls[0]).toEqual([]);
    });

    it("sends it by itself once a model starts when Send was pressed before", async () => {
      await mountLauncher();
      await click(firstAsk());
      await focus(textBox());
      await pressKey(textBox(), "Enter");
      // No model yet: the composer keeps the message and waits for one.
      expect(needsModel).toHaveBeenCalledTimes(2);
      expect(needsModel.mock.calls[1]).toEqual([]);
      expect(textBox().value).toBe(needsModel.mock.calls[0]![0]);
      const sent = vi.fn<StudioState["handleSend"]>(() => "sent");
      await update({ ...readyModel(), handleSend: sent });
      await settle();
      expect(sent).toHaveBeenCalledTimes(1);
      expect(sent.mock.calls[0]).toEqual([]);
    });
  });
});
