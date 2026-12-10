/**
 * "Ask about this" on a file report finding (src/components/shell/fileReportAsk.ts): the lines its
 * pin reads, the question in every language (no raw key or placeholder, the file and its lines
 * named with plain line numbers, the finding quoted, the values written in the file isolated in
 * every language, a first letter in the UI's direction whatever the file's name), and what the
 * "lines" recipe makes of the pin on the real sample log (code reads the finding's lines as turn 1).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { ingestDocument, type StoredDocument } from "keyhole-harness";
import {
  ASK_CONTEXT_AFTER,
  ASK_CONTEXT_BEFORE,
  findingAskRange,
  findingLinesLabel,
  findingQuestion,
  findingText,
} from "../src/components/shell/fileReportAsk";
import { localeDirection, SUPPORTED_LOCALES, type TextDirection } from "../src/i18n/locales";
import { createTranslator } from "../src/i18n/translate";
import { buildSampleFiles } from "../src/samples";
import { buildFileReport, type Finding, type LogReport } from "../src/state/fileReport";
import { recipeFirstCalls, type PlacementPlan } from "../src/state/recipes";

const FSI = "⁨";
const PDI = "⁩";
const ISOLATES = /[⁦-⁩]/g;

/**
 * The direction `dir="auto"` gives `text`: that of its first letter (digits and punctuation are
 * weak). Chromium does not skip isolated text there (the Unicode rule P2 would), so both readings
 * are checked: `skipIsolates` drops what sits between FSI and PDI first.
 */
function autoDirection(text: string, skipIsolates: boolean): TextDirection | null {
  const scanned = skipIsolates ? text.replace(/⁨[^⁩]*⁩/g, "") : text.replace(ISOLATES, "");
  const letter = /\p{L}/u.exec(scanned)?.[0];
  if (letter === undefined) return null;
  return /[\p{Script=Hebrew}\p{Script=Arabic}]/u.test(letter) ? "rtl" : "ltr";
}

let logDoc: StoredDocument;
let logReport: LogReport;

beforeAll(async () => {
  const [log] = buildSampleFiles();
  logDoc = await ingestDocument({ id: log!.id, name: log!.name, mimeType: log!.mimeType, text: log!.text });
  logReport = (await buildFileReport(logDoc)) as LogReport;
});

const notNumbers: Finding = {
  code: "not-numbers",
  severity: "warn",
  params: { column: "", position: 4, count: 2, example: "n/a" },
  line: 12,
};

const spikeOf = (): Finding => logReport.findings.find((finding) => finding.code === "spike")!;

describe("findingAskRange", () => {
  it("reads a finding's own range as it is", () => {
    expect(findingAskRange({ line: 40, endLine: 52 })).toEqual([40, 52]);
  });

  it("reads a few lines around a one-line finding, never before line 1", () => {
    expect(findingAskRange({ line: 30 })).toEqual([30 - ASK_CONTEXT_BEFORE, 30 + ASK_CONTEXT_AFTER]);
    expect(findingAskRange({ line: 2 })).toEqual([1, 2 + ASK_CONTEXT_AFTER]);
  });

  it("gives nothing for a finding without a usable line", () => {
    expect(findingAskRange({})).toBeNull();
    expect(findingAskRange({ line: 0 })).toBeNull();
    expect(findingAskRange({ line: 2.5 })).toBeNull();
    // A broken end falls back to the context around the line.
    expect(findingAskRange({ line: 20, endLine: 10 })).toEqual([20 - ASK_CONTEXT_BEFORE, 20 + ASK_CONTEXT_AFTER]);
  });
});

describe("findingQuestion", () => {
  it("names the file, the finding's lines and quotes the finding, with a lines pin on that file", () => {
    const spike = spikeOf();
    const question = findingQuestion(spike, logDoc.meta.id, logDoc.meta.name, "en")!;
    const en = createTranslator("en");
    expect(question.text).toBe(
      en("report.askPrompt", {
        name: `${FSI}prod-outage.log${PDI}`,
        lines: en("report.lineRange", { line: String(spike.line), endLine: String(spike.endLine) }),
        finding: findingText(spike, "en"),
      }),
    );
    expect(question.text).toMatch(/^In ⁨prod-outage\.log⁩, lines \d+–\d+: what happened here/);
    expect(question.text).toContain(`Unusual spike at ${FSI}02:17${PDI}`);
    expect(question.pin).toEqual({ recipeId: "lines", documentId: logDoc.meta.id, startLine: spike.line, endLine: spike.endLine });
  });

  it("is null for a finding without a line (no button is shown for it)", () => {
    const noErrors: Finding = { code: "no-errors", severity: "info", params: {} };
    expect(findingQuestion(noErrors, "doc", "a.log", "en")).toBeNull();
  });

  it("reads in every language with no raw key or placeholder left", () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const finding of [...logReport.findings.filter((candidate) => candidate.line !== undefined), notNumbers]) {
        const question = findingQuestion(finding, logDoc.meta.id, logDoc.meta.name, locale)!;
        expect(question.text, `${locale} ${finding.code}`).not.toMatch(/report\.|\{[a-z]+\}/i);
        expect(question.text).toContain("prod-outage.log");
        expect(question.text).toContain(String(finding.line));
      }
    }
  });

  it("isolates the file name and the values written in the file in every language", () => {
    const spike = spikeOf();
    for (const locale of SUPPORTED_LOCALES) {
      const question = findingQuestion(spike, logDoc.meta.id, logDoc.meta.name, locale)!;
      expect(question.text, locale).toContain(`${FSI}prod-outage.log${PDI}`);
      expect(question.text, locale).toContain(`${FSI}02:17${PDI}`);
    }
    // A Hebrew column name inside a Russian question keeps to itself.
    const hebrewColumn: Finding = { ...notNumbers, params: { ...notNumbers.params, column: "סכום" } };
    expect(findingText(hebrewColumn, "ru")).toContain(`${FSI}סכום${PDI}`);
  });

  it("starts with a word of the UI language, so the chat bubble reads in the UI's direction whatever the file is called", () => {
    const spike = spikeOf();
    for (const locale of SUPPORTED_LOCALES) {
      for (const name of ["prod-outage.log", "יומן-שרת.log", "سجل-الخادم.log", "2026-12-09.log"]) {
        const text = findingQuestion(spike, logDoc.meta.id, name, locale)!.text;
        expect(text.startsWith(FSI), `${locale} ${name}`).toBe(false);
        expect(autoDirection(text, false), `${locale} ${name}`).toBe(localeDirection(locale));
        expect(autoDirection(text, true), `${locale} ${name} (isolates skipped)`).toBe(localeDirection(locale));
      }
    }
  });

  it("writes line numbers as plain digits and counts as numbers", () => {
    const en = createTranslator("en");
    const ru = createTranslator("ru");
    expect(findingLinesLabel(en, 18220, 18259)).toBe("lines 18220–18259");
    expect(findingLinesLabel(en, 18220, undefined)).toBe("line 18220");
    expect(findingLinesLabel(ru, 18220, 18259)).toBe("строки 18220–18259");
    const far: Finding = { ...spikeOf(), line: 18220, endLine: 18259 };
    for (const locale of SUPPORTED_LOCALES) {
      const text = findingQuestion(far, "doc", "app.log", locale)!.text;
      expect(text, locale).toContain("18220–18259");
    }
    const duplicates: Finding = { code: "duplicates", severity: "warn", params: { count: 1200, of: 10400 }, line: 18220 };
    expect(findingText(duplicates, "en")).toBe("1,200 rows repeat earlier rows exactly, e.g. line 18220 copies line 10400");
    expect(findingText(duplicates, "ru")).toContain("строка 18220 повторяет строку 10400");
    expect(findingText(duplicates, "ru")).toContain("1\u00a0200");
  });

  it("names a column without a name by its number", () => {
    expect(findingText(notNumbers, "en")).toBe(`2 values in column 4 aren't numbers, e.g. “${FSI}n/a${PDI}”. Sums skip them.`);
    expect(findingText(notNumbers, "he")).toContain("מס׳");
  });

  it("pins context around a one-line finding; the lines recipe reads it only for a file sent as a card", () => {
    const template = logReport.findings.find((finding) => finding.code === "template" && finding.endLine === undefined)!;
    const question = findingQuestion(template, logDoc.meta.id, logDoc.meta.name, "en")!;
    expect(question.text).toContain(`line ${template.line}:`);
    expect(question.pin).toEqual({
      recipeId: "lines",
      documentId: logDoc.meta.id,
      startLine: Math.max(1, template.line! - ASK_CONTEXT_BEFORE),
      endLine: template.line! + ASK_CONTEXT_AFTER,
    });
    // As a card: one read of exactly those lines, made by code as turn 1.
    const asCard: PlacementPlan = { inline: [], searchable: [{ id: logDoc.meta.id }] };
    const calls = recipeFirstCalls(question.pin, [logDoc.meta], asCard);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.name).toBe("read_document");
    expect(calls[0]!.args).toMatchObject({
      document_id: logDoc.meta.id,
      start_line: question.pin!.startLine,
      end_line: question.pin!.endLine,
    });
    // Sent whole (inline), the pin does nothing: the question's own text names the lines.
    expect(recipeFirstCalls(question.pin, [logDoc.meta], { inline: [{ id: logDoc.meta.id }], searchable: [] })).toEqual([]);
  });
});
