/**
 * The guide (docs/guide/<language>.md, shown in Settings → Guide) held to the app, so that it cannot
 * go stale without a test failing:
 *
 * - one file per interface language, and each has the same sections, tables and lists as English;
 * - the model table is the app's model list: every listed model, in the picker's order, with the
 *   sizes the picker shows, whether it thinks, and the line the picker says about it;
 * - buttons, settings and notices are named as the interface writes them in that language;
 * - the text is written for the app's Markdown: one line per paragraph (a line break in a
 *   paragraph is shown as one), and in Hebrew and Arabic no line starts with a Latin word (it
 *   would turn left-to-right; table rows start with a model's name and are cells of their own);
 * - the Guide tab renders the file of the interface language, once it is loaded.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { isThinkingModelId, VISIBLE_WEBLLM_PRESETS } from "../src/adapters";
import { guideText, loadGuide } from "../src/components/settings/guide";
import { SettingsGuide } from "../src/components/settings/SettingsModal";
import { createFormatters, createTranslator, LOCALE_INFO, SUPPORTED_LOCALES, type Locale, type MessageKey } from "../src/i18n";
import { I18nProvider } from "../src/i18n/I18nProvider";

const files = import.meta.glob<string>("../docs/guide/*.md", { query: "?raw", import: "default", eager: true });

/** "Yes" and "No" of the model table's "Thinks" column. */
const YES_NO: Record<Locale, readonly [string, string]> = {
  en: ["Yes", "No"],
  ru: ["Да", "Нет"],
  he: ["כן", "לא"],
  ar: ["نعم", "لا"],
};

const BIDI_MARKS = /[‎‏؜‪-‮⁦-⁩]/g;
const RTL_LETTER = /[֐-ࣿיִ-﷿ﹰ-﻿]/;

/** Text as it reads: no bidi marks, every kind of space a plain one. */
function plain(text: string): string {
  return text.replace(BIDI_MARKS, "").replace(/[  ]/g, " ").trim();
}

function guide(locale: Locale): string {
  const text = files[`../docs/guide/${locale}.md`];
  if (text === undefined) throw new Error(`No guide in "${locale}"`);
  return text.replace(/\r\n?/g, "\n");
}

type LineKind = "blank" | "h1" | "h2" | "h3" | "bullet" | "divider" | "row" | "text";

function kindOf(line: string): LineKind {
  if (line.trim() === "") return "blank";
  if (line.startsWith("# ")) return "h1";
  if (line.startsWith("## ")) return "h2";
  if (line.startsWith("### ")) return "h3";
  if (line.startsWith("- ")) return "bullet";
  if (/^\|(?: --- \|)+$/.test(line)) return "divider";
  if (line.startsWith("|")) return "row";
  return "text";
}

/** The cells of a table row. */
function cells(row: string): string[] {
  return row
    .replace(/^\|/, "")
    .replace(/\|\s*$/, "")
    .split("|")
    .map((cell) => plain(cell));
}

/** The body rows of every table, in order. */
function tables(text: string): string[][][] {
  const out: string[][][] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (kindOf(lines[i] ?? "") !== "divider") continue;
    const rows: string[][] = [];
    for (let j = i + 1; kindOf(lines[j] ?? "") === "row"; j++) rows.push(cells(lines[j] ?? ""));
    out.push(rows);
  }
  return out;
}

describe("the guide files", () => {
  it("are one per interface language", () => {
    expect(Object.keys(files).sort()).toEqual(SUPPORTED_LOCALES.map((locale) => `../docs/guide/${locale}.md`).sort());
  });

  it("have the same sections, tables and lists in every language", () => {
    const shape = (locale: Locale): LineKind[] => guide(locale).split("\n").map(kindOf);
    const english = shape("en");
    expect(english.filter((kind) => kind === "h1")).toHaveLength(1);
    expect(english.filter((kind) => kind === "h2").length).toBeGreaterThan(2);
    for (const locale of SUPPORTED_LOCALES) expect(shape(locale), locale).toEqual(english);
  });

  it.each(SUPPORTED_LOCALES)("%s: one line per paragraph, and nothing the app's Markdown would change", (locale) => {
    const lines = guide(locale).split("\n");
    lines.forEach((line, index) => {
      const where = `${locale} line ${index + 1}`;
      expect(line, where).toBe(line.trimEnd());
      const kind = kindOf(line);
      const next = kindOf(lines[index + 1] ?? "");
      // Headings and paragraphs stand alone; a list or a table is a run of its own lines.
      if (kind === "text" || kind === "h1" || kind === "h2" || kind === "h3") expect(next, where).toBe("blank");
      if (kind === "bullet") expect(["bullet", "blank"], where).toContain(next);
      // Raw HTML is shown as text, and only absolute links keep their address.
      expect(line, where).not.toMatch(/<\/?[a-z][^>]*>/i);
      for (const link of line.matchAll(/\]\(([^)]*)\)/g)) expect(link[1], where).toMatch(/^https:\/\//);
    });
  });

  it.each(SUPPORTED_LOCALES.filter((locale) => LOCALE_INFO[locale].dir === "rtl"))(
    "%s: no heading, paragraph or list item starts with a Latin word",
    (locale) => {
      guide(locale)
        .split("\n")
        .forEach((line, index) => {
          const kind = kindOf(line);
          if (kind === "blank" || kind === "divider" || kind === "row") return;
          const first = line.match(/\p{L}/u)?.[0] ?? "";
          expect(RTL_LETTER.test(first), `${locale} line ${index + 1}: ${line.slice(0, 40)}`).toBe(true);
        });
    },
  );
});

describe.each(SUPPORTED_LOCALES)("the guide and the app (%s)", (locale) => {
  const t = createTranslator(locale);
  const fmt = createFormatters(locale);
  const text = plain(guide(locale));
  const arrow = LOCALE_INFO[locale].dir === "rtl" ? " ← " : " → ";

  it("lists the app's models as the model picker shows them", () => {
    const [yes, no] = YES_NO[locale];
    const expected = VISIBLE_WEBLLM_PRESETS.map((preset) => [
      preset.shortName,
      isThinkingModelId(preset.id) ? yes : no,
      plain(fmt.megabytes(preset.downloadMB)),
      plain(fmt.megabytes(preset.vramMB)),
      plain(t(`model.role.${preset.id}` as MessageKey)),
    ]);
    expect(tables(guide(locale))[0]).toEqual(expected);
  });

  it("names buttons, settings and notices as the interface does", () => {
    const think = t("composer.think");
    expect(text).toContain(`**${think}**`);
    expect(text).toContain(`**${[t("common.settings"), t("settings.chat"), t("settings.chat.think")].join(arrow)}**`);
    expect(text).toContain(
      `**${[t("common.settings"), t("settings.chat"), t("settings.advanced"), t("settings.advanced.context")].join(arrow)}**`,
    );
    expect(text).toContain(`### ${t("model.server.tab")}\n`);
    expect(text).toContain(`**${t("thinking.inspect")}**`);
    expect(text).toContain(t("notices.thinking-stopped.budget.answered"));
    expect(text).toContain(plain(t("thinking.thoughtFor", { duration: fmt.duration(6_200) })));
    expect(text).toContain(plain(t("thinking.header.workedTools", { duration: fmt.duration(9_100), count: 3 })));
  });

  it("gives the browser window's size as the app formats it", () => {
    // Russian writes a four-digit number without a group separator; the others as `fmt.number` does.
    expect(text).toContain(locale === "ru" ? "4096" : plain(fmt.number(4_096)));
  });
});

describe.each(SUPPORTED_LOCALES)("the Guide tab (%s)", (locale) => {
  const t = createTranslator(locale);
  const render = (): string =>
    renderToStaticMarkup(
      <I18nProvider initialLocale={locale}>
        <SettingsGuide />
      </I18nProvider>,
    );

  it("says it is loading, then shows the guide of the interface language", async () => {
    expect(guideText(locale)).toBeNull();
    const waiting = render();
    expect(waiting).toContain('role="status"');
    expect(waiting).toContain(t("common.loading"));

    const loaded = await loadGuide(locale);
    expect(loaded.replace(/\r\n?/g, "\n")).toBe(guide(locale));
    expect(guideText(locale)).toBe(loaded);

    const html = render();
    expect(html).not.toContain(t("common.loading"));
    expect(html).toContain(`<div class="st-guide" lang="${locale}">`);
    // The whole file as Markdown: its title, every section, every table row, no plain-text rest.
    const lines = guide(locale).split("\n").map(kindOf);
    expect(html.split("<h1").length - 1).toBe(1);
    expect(html.split("<h2").length - 1).toBe(lines.filter((kind) => kind === "h2").length);
    expect(html.split("<h3").length - 1).toBe(lines.filter((kind) => kind === "h3").length);
    expect(html.split("<tr").length - 1).toBe(lines.filter((kind) => kind === "row").length);
    expect(html).not.toContain("md-plain");
    expect(html).not.toContain("md-overflow");
    for (const preset of VISIBLE_WEBLLM_PRESETS) expect(html).toContain(preset.shortName);
    if (LOCALE_INFO[locale].dir === "rtl") expect(html).toMatch(/class="md-body md-root" dir="rtl"/);
    // Links leave the app in a new tab.
    expect(html).toContain('href="https://github.com/renanbazinin/tiny-harness-studio/blob/main/docs/CHANGELOG.md"');
    expect(html.split('target="_blank"').length - 1).toBe(3);
  });
});

describe("loadGuide", () => {
  it("gives the same text on a second call, and fails for a language with no guide", async () => {
    const first = await loadGuide("en");
    expect(await loadGuide("en")).toBe(first);
    await expect(loadGuide("xx" as Locale)).rejects.toThrow(/No guide/);
    expect(guideText("xx" as Locale)).toBeNull();
  });
});
