/**
 * The message, thinking and tools namespaces follow the catalog rules of
 * test/i18n.test.ts and the glossary: the same keys in every language, every placeholder kept,
 * Russian plural forms keep the number, Hebrew / Arabic messages start with a right-to-left letter.
 */
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES, LOCALE_INFO, type Locale } from "../src/i18n/locales";
import type { Catalog, MessageValue } from "../src/i18n/messages/define";
import { message } from "../src/i18n/messages/message";
import { thinking } from "../src/i18n/messages/thinking";
import { tools } from "../src/i18n/messages/tools";
import { createTranslator } from "../src/i18n/translate";

const NAMESPACES: Record<string, Catalog> = { message, thinking, tools };
const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
const RTL_LETTER = /[֐-ࣿיִ-﷿ﹰ-﻿]/;
const STRONG_LETTER = /[A-Za-zÀ-ɏЀ-ӿ֐-ࣿיִ-﷿ﹰ-﻿]/;

function forms(value: MessageValue): Array<[string, string]> {
  if (typeof value === "string") return [["text", value]];
  return Object.entries(value).filter((entry): entry is [string, string] => entry[0] !== "by" && typeof entry[1] === "string");
}

function placeholders(text: string): Set<string> {
  return new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1] ?? ""));
}

function entries(): Array<{ ns: string; locale: Locale; key: string; value: MessageValue; english: MessageValue }> {
  const out: Array<{ ns: string; locale: Locale; key: string; value: MessageValue; english: MessageValue }> = [];
  for (const [ns, catalog] of Object.entries(NAMESPACES)) {
    for (const locale of SUPPORTED_LOCALES) {
      const dict: Readonly<Record<string, MessageValue>> = catalog[locale];
      for (const [key, value] of Object.entries(dict)) {
        const english = (catalog.en as Readonly<Record<string, MessageValue>>)[key];
        if (english !== undefined) out.push({ ns, locale, key, value, english });
      }
    }
  }
  return out;
}

describe("message, thinking and tool catalogs", () => {
  it("have the English keys in every language, all prefixed with their namespace", () => {
    for (const [ns, catalog] of Object.entries(NAMESPACES)) {
      const keys = Object.keys(catalog.en).sort();
      expect(keys.length).toBeGreaterThan(0);
      for (const key of keys) expect(key.startsWith(`${ns}.`), key).toBe(true);
      for (const locale of SUPPORTED_LOCALES) expect(Object.keys(catalog[locale]).sort(), `${ns}/${locale}`).toEqual(keys);
    }
  });

  it("use well-formed text and keep every placeholder", () => {
    for (const { locale, key, value, english } of entries()) {
      const where = `${locale} ${key}`;
      const englishNames = new Set(forms(english).flatMap(([, text]) => [...placeholders(text)]));
      const selector = typeof english === "string" ? undefined : (english.by ?? "count");
      if (typeof value !== "string") expect(value.by ?? "count", where).toBe(selector);
      for (const [form, text] of forms(value)) {
        expect(text.trim(), `${where}.${form}`).toBe(text);
        expect(text.length, `${where}.${form}`).toBeGreaterThan(0);
        const used = placeholders(text);
        for (const name of used) expect(englishNames.has(name), `${where}.${form} uses {${name}}`).toBe(true);
        for (const name of englishNames) if (name !== selector) expect(used.has(name), `${where}.${form} drops {${name}}`).toBe(true);
        if (locale === "ru" && selector) expect(used.has(selector), `${where}.${form} must show the number`).toBe(true);
      }
      if (typeof value !== "string" && selector && typeof english !== "string" && placeholders(english.other).has(selector)) {
        expect(placeholders(value.other).has(selector), `${where}.other`).toBe(true);
      }
    }
  });

  it("start Hebrew and Arabic messages with a right-to-left letter", () => {
    for (const { locale, key, value } of entries()) {
      if (LOCALE_INFO[locale].dir !== "rtl") continue;
      for (const [form, text] of forms(value)) {
        if (!RTL_LETTER.test(text)) continue;
        const first = text.replace(PLACEHOLDER, "").match(STRONG_LETTER)?.[0] ?? "";
        expect(RTL_LETTER.test(first), `${locale} ${key}.${form} starts with "${first}"`).toBe(true);
      }
    }
  });

  it("pick the right plural forms", () => {
    const en = createTranslator("en");
    const ru = createTranslator("ru");
    const he = createTranslator("he");
    const ar = createTranslator("ar");
    expect(en("thinking.header.workedTools", { duration: "9.1s", count: 3 })).toBe("Worked for 9.1s · 3 tools");
    expect(en("thinking.header.workedTools", { duration: "9.1s", count: 1 })).toBe("Worked for 9.1s · 1 tool");
    expect(ru("thinking.header.bulk", { count: 22 })).toBe("Рассуждения · ~22 токена");
    expect(he("thinking.header.workedTools", { duration: "9.1 שנ׳", count: 2 })).toBe("זמן עבודה: 9.1 שנ׳ · שני כלים");
    expect(ar("message.historyDropped", { count: 4 })).toBe("لم تُرسل 4 رسائل سابقة (لم تتّسع)");
    expect(en("message.historyDropped", { count: 2 })).toBe("2 earlier messages weren't sent (they didn't fit)");
  });

  it("quote with typographic marks, never ASCII double quotes", () => {
    for (const { locale, key, value } of entries()) {
      for (const [form, text] of forms(value)) expect(text, `${locale} ${key}.${form}`).not.toContain('"');
    }
  });
});

describe("message, thinking and tool wording", () => {
  const ru = createTranslator("ru");
  const he = createTranslator("he");
  const ar = createTranslator("ar");

  it("agrees the Russian 'end of file' labels with every count (1, 21, 101 take the 'one' form)", () => {
    const done = (count: number): string => ru("tools.read_document.tail", { file: "app.log", count });
    expect(done(1)).toBe("Чтение конца файла app.log: 1 строка");
    expect(done(21)).toBe("Чтение конца файла app.log: 21 строка");
    expect(done(101)).toBe("Чтение конца файла app.log: 101 строка");
    expect(done(2)).toBe("Чтение конца файла app.log: 2 строки");
    expect(done(22)).toBe("Чтение конца файла app.log: 22 строки");
    expect(done(5)).toBe("Чтение конца файла app.log: 5 строк");
    expect(done(11)).toBe("Чтение конца файла app.log: 11 строк");
    expect(done(25)).toBe("Чтение конца файла app.log: 25 строк");
    expect(done(1.5)).toBe("Чтение конца файла app.log: 1,5 строки");
    expect(ru("tools.live.read_document.tail", { file: "app.log", count: 21 })).toBe("Читает конец файла app.log: 21 строка");
    // No modifier before the number: "последнюю 21 строку" would need the plural for 21, 31, 101….
    for (const key of ["tools.read_document.tail", "tools.live.read_document.tail"] as const) {
      for (const [form, text] of forms(tools.ru[key])) expect(text, `${key}.${form}`).not.toMatch(/последн\S*\s+\{count\}/u);
    }
  });

  it("calls citations line references in Russian, not quotes", () => {
    expect(ru("message.cited", { supported: 3, checked: 4 })).toBe("Ссылки: 3/4");
    expect(ru("message.citedTitle", { supported: 3, checked: 4 })).toBe("Ссылки на строки, найденные в прикреплённых файлах: 3 из 4");
    expect(`${ru("message.cited", { supported: 1, checked: 1 })} ${ru("message.citedTitle", { supported: 1, checked: 1 })}`).not.toMatch(/[Цц]итат/);
  });

  it("labels the Russian outcome row without repeating its value", () => {
    expect(ru("thinking.metrics.outcome")).toBe("Итог");
    expect(ru("thinking.metrics.completed")).toBe("Завершено");
  });

  it("uses Hebrew words that read as the intended status and tag", () => {
    // "בעבודה" is "at work" (the workplace); a status needs the noun form, like "בטעינה…".
    expect(he("thinking.header.waiting", { time: "3 שנ׳" })).toBe("בעיבוד… 3 שנ׳");
    // "חזרה" is the app's "Back" (common.back, nerd.backToChat).
    expect(he("tools.flag.deduped")).toBe("כפילות");
    expect(he("tools.flag.deduped")).not.toBe(he("common.back"));
    expect(he("tools.search_document", { query: "timeout", file: "prod-outage.log" })).toBe("חיפוש „timeout” ב־prod-outage.log");
    expect(he("tools.live.search_document", { query: "timeout", file: "prod-outage.log" })).toBe("חיפוש „timeout” ב־prod-outage.log");
  });

  it("names the model as the reply's source in Arabic (no verb–object–subject reading)", () => {
    expect(ar("message.answeredBy", { model: "Gemma 2 2B" })).toBe("الرد من Gemma 2 2B");
    expect(ar("message.answeredBy", { model: ar("app.model.demo") })).toBe(`الرد من ${ar("app.model.demo")}`);
  });

  it("words the basis line's counts in every language (Russian with the 'noun: number' pattern)", () => {
    const en = createTranslator("en");
    const file = "sales-2026.csv";
    expect(en("message.basis.exactRows", { file, count: 1 })).toBe("Computed exactly over 1 row of sales-2026.csv");
    expect(en("message.basis.exactRows", { file, count: 1_220 })).toBe("Computed exactly over 1,220 rows of sales-2026.csv");
    expect(en("message.basis.readFraction", { file: "app.log", count: 46, total: 4_812 })).toBe("Read 46 of 4,812 lines of app.log");
    expect(en("message.basis.notOpenedMore", { file, count: 2 })).toBe("Answered without opening sales-2026.csv and 2 more files");
    // Russian never agrees a noun with a number here: 1, 21 and 101 read as well as 5.
    for (const count of [1, 21, 101, 5]) {
      expect(ru("message.basis.exactRows", { file, count })).toMatch(/^Точный расчёт по строкам файла sales-2026\.csv: \d/u);
    }
    expect(ru("message.basis.notOpenedMore", { file, count: 21 })).toBe("Ответ написан без чтения файлов: sales-2026.csv и ещё 21");
    expect(he("message.basis.exactRows", { file, count: 2 })).toBe("חישוב מדויק על פני שתי שורות בקובץ sales-2026.csv");
    expect(he("message.basis.notOpenedMore", { file, count: 1 })).toBe("התשובה נכתבה בלי לפתוח את הקובץ sales-2026.csv ועוד קובץ אחד");
    expect(ar("message.basis.exactRows", { file, count: 1_220 })).toBe("حساب دقيق على 1,220 صفًا من sales-2026.csv");
    expect(ar("message.basis.exactRows", { file, count: 1_200 })).toBe("حساب دقيق على 1,200 صف من sales-2026.csv");
    expect(ar("message.basis.exactRows", { file, count: 5 })).toBe("حساب دقيق على 5 صفوف من sales-2026.csv");
    // The plural form follows the total (by: "total"): 560 → many, 600 → other, 8 → few.
    expect(ar("message.basis.readFraction", { file: "app.log", count: 46, total: 560 })).toBe("قُرئ 46 من أصل 560 سطرًا في app.log");
    expect(ar("message.basis.readFraction", { file: "app.log", count: 46, total: 600 })).toBe("قُرئ 46 من أصل 600 سطر في app.log");
    expect(ar("message.basis.readFraction", { file: "app.log", count: 3, total: 8 })).toBe("قُرئ 3 من أصل 8 أسطر في app.log");
    // An answer from the file card's preview says how much of the file that was.
    const shown = { file, count: 8, total: 80 };
    expect(en("message.basis.previewOnly", shown)).toBe("Answered from a preview only: the first 8 of 80 lines of sales-2026.csv");
    expect(ru("message.basis.previewOnly", shown)).toBe("Ответ написан только по превью файла sales-2026.csv: первые строки, 8 из 80");
    expect(he("message.basis.previewOnly", shown)).toBe("התשובה מבוססת רק על תצוגה מקדימה: 8 השורות הראשונות מתוך 80 בקובץ sales-2026.csv");
    expect(ar("message.basis.previewOnly", shown)).toBe("استندت الإجابة إلى معاينة فقط: أول 8 من أصل 80 سطرًا في sales-2026.csv");
    // A grouped search can count 0 matches; Arabic has its own zero form.
    expect(ar("message.basis.exactMatches", { file, count: 0 })).toBe("عدّ دقيق: لا توجد أسطر مطابقة في sales-2026.csv");
    expect(ar("message.basis.exactRows", { file, count: 0 })).toBe("حساب دقيق من sales-2026.csv: لا توجد صفوف");
    expect(en("message.basis.exactMatches", { file, count: 0 })).toBe("Counted exactly: 0 matching lines in sales-2026.csv");
    // A file of unknown length: the count alone, never "of 0 lines".
    expect(en("message.basis.readCount", { file: "app.log", count: 23 })).toBe("Read 23 lines of app.log");
    expect(ru("message.basis.readCount", { file: "app.log", count: 21 })).toBe("Прочитано строк файла app.log: 21");
    expect(ar("message.basis.readCount", { file: "app.log", count: 5 })).toBe("قُرئت 5 أسطر من app.log");
    // Raw mode: what did not fit.
    expect(en("message.basis.rawNotSentMore", { file, count: 2 })).toBe("Raw truncation: sales-2026.csv and 2 more files did not fit and were not sent");
    expect(ru("message.basis.rawNotSentMore", { file, count: 21 })).toBe("Простая обрезка: не поместились и не отправлены файлы: sales-2026.csv и ещё 21");
    expect(he("message.basis.rawNotSentMore", { file, count: 2 })).toBe("חיתוך גולמי: הקובץ sales-2026.csv ועוד שני קבצים לא נכנסו ולא נשלחו");
  });

  it("says why results were cut down only as 'the context window ran short' (routine masking shows nothing)", () => {
    const en = createTranslator("en");
    expect(en("message.basis.hiddenTitle", { count: 2 })).toBe(
      "Approximate: the context window ran short, so older results were cut down; 2 earlier tool rounds reached the model only as short summaries",
    );
    for (const t of [en, ru, he, ar]) {
      expect(t("message.basis.hiddenTitleShrunk")).not.toBe(t("message.basis.hiddenTitle", { count: 1 }));
      expect(t("message.basis.hiddenTitle", { count: 3 })).toMatch(/3/);
    }
  });

  it("never calls a partial read a failure: the read line and its note say it is normal", () => {
    for (const t of [createTranslator("en"), ru, he, ar]) {
      expect(t("message.basis.readTitle")).not.toBe(t("message.basis.note"));
      expect(t("message.basis.readFraction", { file: "a.log", count: 1, total: 9 })).not.toBe(t("message.basis.notOpened", { file: "a.log" }));
    }
    expect(createTranslator("en")("message.basis.readTitle")).toContain("normal");
    expect(createTranslator("en")("message.basis.note")).toContain("normal");
  });

  it("has short, distinct status announcements in every language", () => {
    for (const t of [createTranslator("en"), ru, he, ar]) {
      const done = t("message.status.done");
      expect(done).not.toBe(t("message.generating"));
      expect(done.length).toBeLessThan(24);
      expect(t("message.edit.needsModel")).not.toBe(t("message.edit.note"));
    }
  });
});
