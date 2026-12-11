/**
 * "Ask about this" on a file report's finding (FileReportCard.tsx): the question it sends, in the
 * UI language, and the lines code reads before the model answers (a "lines" pin, see
 * src/state/recipes.ts). The question names the file and the finding's lines and quotes the
 * finding, so it still makes sense when the pin does nothing (a small file sent whole, a raw run,
 * the demo). Also the finding's line label the card shows. Pure: no React, no store.
 *
 * Bidi: the question starts with a word of the UI language (`report.askPrompt`), because the user
 * bubble and the draft take the direction of their first letter (`dir="auto"`, which does not skip
 * isolated text in Chromium). The values written in the file (its name, times, levels, column
 * names, cells) are wrapped in Unicode isolates in every language, as the card isolates them, so a
 * Hebrew file name cannot reorder an English question, nor a Latin one a Hebrew question.
 */
import type { Finding } from "../../state/fileReport";
import { linesPin } from "../../state/recipes";
import type { RecipePin } from "../../state/types";
import { createFormatters } from "../../i18n/format";
import type { Locale } from "../../i18n/locales";
import { createTranslator, type Translator } from "../../i18n/translate";
import { isolate } from "../../lib/bidi";

/** Lines of context read before and after a one-line finding (a range is read as it is). */
export const ASK_CONTEXT_BEFORE = 5;
export const ASK_CONTEXT_AFTER = 10;

/** What "Ask about this" sends. `pin` is missing only for a range `linesPin` refuses. */
export type FindingQuestion = { text: string; pin?: RecipePin };

/**
 * The lines the pin reads for `finding`, `[from, to]` (1-based, inclusive): its own range, or a
 * few lines around a one-line finding. Null for a finding without a line (no button then). The
 * recipe cuts the range to the file and to its own limit.
 */
export function findingAskRange(finding: Pick<Finding, "line" | "endLine">): [number, number] | null {
  const { line, endLine } = finding;
  if (line === undefined || !Number.isInteger(line) || line < 1) return null;
  if (endLine !== undefined && Number.isInteger(endLine) && endLine >= line) return [line, endLine];
  return [Math.max(1, line - ASK_CONTEXT_BEFORE), line + ASK_CONTEXT_AFTER];
}

/**
 * "line 12" or "lines 40–52" in the language of `t`: a finding's lines, on the card and in the
 * question. Line numbers are identifiers, so they are plain digits ("lines 18220–18259", not
 * "18,220"), as the line preview, the Sources row and the file's own numbering write them.
 */
export function findingLinesLabel(t: Translator, line: number, endLine: number | undefined): string {
  return endLine !== undefined && endLine > line
    ? t("report.lineRange", { line: String(line), endLine: String(endLine) })
    : t("report.line", { line: String(line) });
}

/**
 * The finding as one plain sentence in `locale`: the same `report.finding.<code>` message the card
 * shows, with the values written in the file (times, levels, column names, cells) wrapped in
 * Unicode isolates.
 */
export function findingText(finding: Finding, locale: Locale): string {
  const t = createTranslator(locale);
  const fmt = createFormatters(locale);
  const column = (name: string, position: number): string =>
    name ? isolate(name) : t("report.unnamedColumnInSentence", { position });
  switch (finding.code) {
    case "spike": {
      const { time, count, median } = finding.params;
      return t("report.finding.spike", { time: isolate(time), count, median });
    }
    case "template": {
      const { level, count } = finding.params;
      return t("report.finding.template", { level: isolate(level), count });
    }
    case "gap": {
      const { durationMs, from, to } = finding.params;
      return t("report.finding.gap", { duration: fmt.duration(durationMs), from: isolate(from), to: isolate(to) });
    }
    case "repeated-headers":
      return t("report.finding.repeated-headers", { count: finding.params.count });
    case "irregular-rows": {
      const { count, expected } = finding.params;
      return t("report.finding.irregular-rows", { count, expected });
    }
    case "not-numbers":
    case "mixed-format": {
      const { column: name, position, count, example } = finding.params;
      return t(`report.finding.${finding.code}`, { column: column(name, position), count, example: isolate(example) });
    }
    case "duplicates": {
      const { count, of } = finding.params;
      // Line numbers as digit strings (see findingLinesLabel); the plural follows {count}.
      return t("report.finding.duplicates", { count, line: String(finding.line ?? of), of: String(of) });
    }
    case "empty-cells": {
      const { column: name, position, count } = finding.params;
      return t("report.finding.empty-cells", { column: column(name, position), count });
    }
    default:
      return t(`report.finding.${finding.code}`);
  }
}

/**
 * The question "Ask about this" sends for `finding` of the file `documentId` / `documentName`, in
 * `locale`, with a pin that reads the finding's lines (see {@link findingAskRange}). Null for a
 * finding without a line. The file name is isolated in every language (see the file comment).
 */
export function findingQuestion(
  finding: Finding,
  documentId: string,
  documentName: string,
  locale: Locale,
): FindingQuestion | null {
  const range = findingAskRange(finding);
  if (!range || finding.line === undefined) return null;
  const t = createTranslator(locale);
  const lines = findingLinesLabel(t, finding.line, finding.endLine);
  const text = t("report.askPrompt", { name: isolate(documentName), lines, finding: findingText(finding, locale) });
  const pin = linesPin(documentId, range[0], range[1]);
  return pin ? { text, pin } : { text };
}
