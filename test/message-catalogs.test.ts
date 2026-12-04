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

  it("has short, distinct status announcements in every language", () => {
    for (const t of [createTranslator("en"), ru, he, ar]) {
      const done = t("message.status.done");
      expect(done).not.toBe(t("message.generating"));
      expect(done.length).toBeLessThan(24);
      expect(t("message.edit.needsModel")).not.toBe(t("message.edit.note"));
    }
  });
});
