/**
 * Tool steps in the thinking panel (spec §5.4): translated labels with the file name and query,
 * the fallback to the harness's English description, pretty JSON details, and the rendered step.
 */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { ToolLabelText, ToolStepItem, toolStepDurationMs } from "../src/components/message/ToolStep";
import {
  MAX_DETAIL_CHARS,
  prettyJson,
  toolFileName,
  toolLabelOf,
  truncateGraphemes,
  type ToolActivityStep,
  type ToolLabelSource,
} from "../src/components/message/toolLabels";
import type { ToolStepRecord } from "../src/harness/types";
import { I18nProvider } from "../src/i18n/I18nProvider";
import type { Locale } from "../src/i18n/locales";

function render(node: ReactNode, locale: Locale = "en"): string {
  return renderToStaticMarkup(<I18nProvider initialLocale={locale}>{node}</I18nProvider>);
}

/** Visible text of rendered markup (tags removed, entities decoded). */
function textOf(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function source(name: string, args: Record<string, unknown>, describe = "", result?: Record<string, unknown>): ToolLabelSource {
  const step: ToolStepRecord | undefined = result
    ? { id: "call_1", turn: 1, name, args, describe, summary: "", startedAt: 0, durationMs: 0, resultChars: 0, resultTokens: 0, result }
    : undefined;
  return step ? { name, args, describe, step } : { name, args, describe };
}

const SEARCH = source("search_document", { document_id: "prod-outage.log-1a2b3c4d", query: "timeout" }, 'Search prod-outage.log (keywords) for "timeout"');

let errorSpy: MockInstance<typeof console.error>;
let warnSpy: MockInstance<typeof console.warn>;

beforeEach(() => {
  errorSpy = vi.spyOn(console, "error");
  warnSpy = vi.spyOn(console, "warn");
});

afterEach(() => {
  // No React key warnings, no missing translations.
  expect(errorSpy).not.toHaveBeenCalled();
  expect(warnSpy).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

describe("toolFileName", () => {
  it("prefers the result's document, then a document argument, then the describe line, then the id", () => {
    expect(toolFileName(source("search_document", { document_id: "x-1a2b3c4d" }, "", { document: "From result.csv" }))).toBe("From result.csv");
    expect(toolFileName(source("search_document", { document: "arg-name.log", document_id: "x-1a2b3c4d" }))).toBe("arg-name.log");
    expect(toolFileName(SEARCH)).toBe("prod-outage.log");
    expect(toolFileName(source("read_document", { document_id: "id-only" }, "Read report (final).md L1-40"))).toBe("report (final).md");
    expect(toolFileName(source("get_document_overview", { document_id: "x" }, "Overview of דוח רבעוני.csv"))).toBe("דוח רבעוני.csv");
    expect(toolFileName(source("aggregate_table", { document_id: "sales-2026.csv-0f1e2d3c" }))).toBe("sales-2026.csv");
    expect(toolFileName(source("aggregate_table", {}))).toBeUndefined();
  });
});

describe("toolLabelOf", () => {
  it("labels searches with the file and query; regex queries are code", () => {
    expect(toolLabelOf(SEARCH)).toEqual({
      kind: "message",
      doneKey: "tools.search_document",
      liveKey: "tools.live.search_document",
      vars: { file: "prod-outage.log", query: "timeout" },
    });
    const regex = toolLabelOf(source("search_document", { document_id: "a.log-1a2b3c4d", query: "ERROR|WARN", mode: "regex" }));
    expect(regex.kind === "message" && regex.queryIsPattern).toBe(true);
    // Older describe lines without the "(mode)" part.
    const old = toolLabelOf(source("search_document", { query: "x" }, 'Search old name.txt for "x"'));
    expect(old.kind === "message" ? old.vars.file : null).toBe("old name.txt");
  });

  it("picks the read variant from the line range", () => {
    const range = toolLabelOf(source("read_document", { document_id: "a.log-1a2b3c4d", start_line: 1200, end_line: 1260 }));
    expect(range).toMatchObject({ doneKey: "tools.read_document", vars: { file: "a.log", from: 1200, to: 1260 } });
    const from = toolLabelOf(source("read_document", { document_id: "a.log-1a2b3c4d", start_line: "30" }));
    expect(from).toMatchObject({ doneKey: "tools.read_document.from", vars: { from: 30 } });
    const backwards = toolLabelOf(source("read_document", { document_id: "a.log-1a2b3c4d", start_line: 50, end_line: 10 }));
    expect(backwards).toMatchObject({ doneKey: "tools.read_document.from", vars: { from: 50 } });
    const tail = toolLabelOf(source("read_document", { document_id: "a.log-1a2b3c4d", start_line: -50 }));
    expect(tail).toMatchObject({ doneKey: "tools.read_document.tail", liveKey: "tools.live.read_document.tail", vars: { count: 50 } });
  });

  it("labels the other built-in tools", () => {
    for (const name of ["get_document_overview", "aggregate_table", "analyze_whole_document"]) {
      expect(toolLabelOf(source(name, { document_id: "sales-2026.csv-0f1e2d3c" }))).toEqual({
        kind: "message",
        doneKey: `tools.${name}`,
        liveKey: `tools.live.${name}`,
        vars: { file: "sales-2026.csv" },
      });
    }
    expect(toolLabelOf(source("run_js_sandbox", { code: "1+1" }))).toMatchObject({ doneKey: "tools.run_js_sandbox", vars: {} });
  });

  it("falls back to the English describe line for unknown tools and unusable arguments", () => {
    expect(toolLabelOf(source("calc_expression", { expression: "2+2" }, "calc_expression"))).toEqual({
      kind: "fallback",
      text: "calc_expression",
      name: "calc_expression",
    });
    expect(toolLabelOf(source("search_document", { document_id: "a.log-1a2b3c4d" }, 'Search a.log (keywords) for ""'))).toMatchObject({
      kind: "fallback",
      text: 'Search a.log (keywords) for ""',
    });
    expect(toolLabelOf(source("aggregate_table", {}, "Aggregate  \n"))).toEqual({ kind: "fallback", text: "Aggregate", name: "aggregate_table" });
    expect(toolLabelOf(source("", {}, ""))).toEqual({ kind: "fallback", text: "tool", name: "tool" });
  });

  it("shortens long file names and queries without splitting characters", () => {
    const long = "q".repeat(200);
    const label = toolLabelOf(source("search_document", { document: "f".repeat(100) + ".log", query: long }));
    expect(label.kind === "message" ? [...(label.vars.file ?? "")].length : 0).toBe(48);
    expect(label.kind === "message" ? label.vars.query?.endsWith("…") : false).toBe(true);
  });
});

describe("truncateGraphemes", () => {
  it("keeps short text, collapses whitespace and never splits emoji", () => {
    expect(truncateGraphemes("  short \n text ", 20)).toBe("short text");
    expect(truncateGraphemes("abcdefghij", 5)).toBe("abcd…");
    const family = "👨‍👩‍👧";
    expect(truncateGraphemes(`${family}${family}${family}`, 2)).toBe(`${family}…`);
  });
});

describe("prettyJson", () => {
  it("pretty-prints, memoises per object and caps the size", () => {
    const args = { query: "timeout", maxResults: 20 };
    const first = prettyJson(args);
    expect(first).toEqual({ text: '{\n  "query": "timeout",\n  "maxResults": 20\n}', truncated: false });
    expect(prettyJson(args)).toBe(first);
    const big = prettyJson({ text: "x".repeat(MAX_DETAIL_CHARS * 2) });
    expect(big.truncated).toBe(true);
    expect(big.text.length).toBeLessThanOrEqual(MAX_DETAIL_CHARS + 2);
  });

  it("never throws", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(prettyJson(cyclic).text).toBe("[object Object]");
    expect(prettyJson(10n).text).toBe("10");
    expect(prettyJson(undefined).text).toBe("undefined");
  });
});

describe("ToolLabelText", () => {
  it("renders translated labels with the file and query isolated", () => {
    const html = render(<ToolLabelText step={SEARCH} />);
    expect(textOf(html)).toBe("Searched prod-outage.log for “timeout”");
    expect(html).toContain('<bdi class="tp-file" dir="auto">prod-outage.log</bdi>');
    expect(html).toContain('<bdi class="tp-query" dir="auto">timeout</bdi>');
    expect(textOf(render(<ToolLabelText step={SEARCH} live />))).toBe("Searching prod-outage.log for “timeout”");
  });

  it("renders regex queries as left-to-right code", () => {
    const html = render(<ToolLabelText step={source("search_document", { document: "a.log", query: "ERROR|WARN", mode: "regex" })} />);
    expect(html).toContain('<bdi dir="ltr"><code class="tp-code">ERROR|WARN</code></bdi>');
  });

  it("formats line numbers and plural forms per language", () => {
    const range = source("read_document", { document_id: "prod-outage.log-1a2b3c4d", start_line: 1200, end_line: 1260 });
    expect(textOf(render(<ToolLabelText step={range} />))).toBe("Read prod-outage.log, lines 1,200–1,260");
    expect(textOf(render(<ToolLabelText step={range} />, "he"))).toBe("קריאת prod-outage.log, שורות 1,200–1,260");
    expect(textOf(render(<ToolLabelText step={range} />, "ar"))).toBe("قراءة prod-outage.log، الأسطر 1,200–1,260");

    const tail = (n: number) => source("read_document", { document: "a.log", start_line: -n });
    expect(textOf(render(<ToolLabelText step={tail(1)} />))).toBe("Read the last line of a.log");
    expect(textOf(render(<ToolLabelText step={tail(50)} />))).toBe("Read the last 50 lines of a.log");
    // Russian "one" also covers 21, 31, 101…: the count stands after the noun phrase, so it agrees.
    expect(textOf(render(<ToolLabelText step={tail(1)} />, "ru"))).toBe("Чтение конца файла a.log: 1 строка");
    expect(textOf(render(<ToolLabelText step={tail(21)} />, "ru"))).toBe("Чтение конца файла a.log: 21 строка");
    expect(textOf(render(<ToolLabelText step={tail(101)} live />, "ru"))).toBe("Читает конец файла a.log: 101 строка");
    expect(textOf(render(<ToolLabelText step={tail(3)} live />, "ru"))).toBe("Читает конец файла a.log: 3 строки");
    expect(textOf(render(<ToolLabelText step={tail(25)} />, "ru"))).toBe("Чтение конца файла a.log: 25 строк");
    expect(textOf(render(<ToolLabelText step={tail(2)} />, "he"))).toBe("קריאת שתי השורות האחרונות ב־a.log");
  });

  it("quotes the search text with Hebrew quotation marks", () => {
    const html = render(<ToolLabelText step={SEARCH} />, "he");
    expect(textOf(html)).toBe("חיפוש „timeout” ב־prod-outage.log");
    expect(html).toContain('„<bdi class="tp-query" dir="auto">timeout</bdi>”');
    expect(textOf(render(<ToolLabelText step={SEARCH} live />, "he"))).not.toContain('"');
  });

  it("keeps a right-to-left file name isolated inside an English sentence", () => {
    const html = render(<ToolLabelText step={source("get_document_overview", { document: "דוח רבעוני.csv" })} />);
    expect(html).toBe('Got an overview of <bdi class="tp-file" dir="auto">דוח רבעוני.csv</bdi>');
  });

  it("falls back to the English describe line, isolated left to right", () => {
    const custom = source("calc_expression", { expression: "2+2" }, "calc_expression (2+2)");
    expect(render(<ToolLabelText step={custom} />, "he")).toBe('<bdi class="tp-tool__describe" dir="ltr">calc_expression (2+2)</bdi>');
    expect(textOf(render(<ToolLabelText step={custom} live />))).toBe("Running calc_expression");
    expect(render(<ToolLabelText step={custom} live />, "ar")).toContain('<code class="tp-code">calc_expression</code>');
  });
});

describe("ToolStepItem", () => {
  const record: ToolStepRecord = {
    id: "call_1",
    turn: 1,
    name: "search_document",
    args: { document_id: "prod-outage.log-1a2b3c4d", query: "timeout" },
    describe: 'Search prod-outage.log (keywords) for "timeout"',
    summary: "20 matches in prod-outage.log",
    startedAt: 1_000,
    durationMs: 120,
    resultChars: 2_840,
    resultTokens: 710,
    deduped: true,
    masked: true,
  };
  const done: ToolActivityStep = {
    kind: "tool",
    id: "act-2",
    turn: 1,
    callId: "call_1",
    name: record.name,
    describe: record.describe,
    args: record.args,
    startedAt: 1_000,
    endedAt: 1_150,
    status: "done",
    step: record,
  };

  it("shows status, label, duration, summary and flags, collapsed", () => {
    const html = render(<ToolStepItem step={done} />);
    expect(html).toContain('role="img" aria-label="Done"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("0.1s");
    expect(html).toContain('<span class="tp-tool__summary" dir="auto">20 matches in prod-outage.log</span>');
    expect(html).toContain('title="Same call as before: the earlier result was reused">Repeated</span>');
    expect(html).toContain(">Hidden later</span>");
    expect(html).not.toContain("tp-tool__details");
    expect(toolStepDurationMs(done)).toBe(120);
    expect(toolStepDurationMs({ ...done, step: undefined })).toBe(150);
  });

  it("tags a deduped call in Hebrew with a word that does not also mean 'Back'", () => {
    const html = render(<ToolStepItem step={done} />, "he");
    expect(html).toContain('title="אותה קריאה כמו קודם: נעשה שימוש בתוצאה הקודמת">כפילות</span>');
    expect(html).not.toContain(">חזרה</span>");
  });

  it("marks failures and running steps", () => {
    const failed = render(<ToolStepItem step={{ ...done, status: "error", step: { ...record, error: "No such file" } }} />, "ru");
    expect(failed).toContain('aria-label="Ошибка"');
    const running = render(<ToolStepItem step={{ ...done, status: "running", endedAt: undefined, step: undefined }} />);
    expect(running).toContain('role="status"');
    expect(textOf(running)).toContain("Searching prod-outage.log for “timeout”");
    expect(toolStepDurationMs({ ...done, endedAt: undefined, step: undefined })).toBeUndefined();
  });
});
