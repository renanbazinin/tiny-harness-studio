import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import indexHtml from "../index.html?raw";
import {
  applyLocaleToDocument,
  localeFromStorageEvent,
  readStoredLocale,
  writeStoredLocale,
  type LocaleStorage,
} from "../src/i18n/browser";
import { createFormatters, LTR_ISOLATE, MISSING_VALUE, POP_ISOLATE } from "../src/i18n/format";
import { Auto, I18nProvider, Ltr, useI18n, type I18nContextValue } from "../src/i18n/I18nProvider";
import {
  LOCALE_INFO,
  LOCALE_STORAGE_KEY,
  SUPPORTED_LOCALES,
  detectLocale,
  initialLocaleFrom,
  isLocale,
  localeDirection,
  matchLocale,
  type Locale,
} from "../src/i18n/locales";
import { MESSAGES, NAMESPACES, findDuplicateKeys, findMisplacedKeys, type MessageKey } from "../src/i18n/messages";
import { defineMessages, prefixed, type CodeMessages, type MessageValue } from "../src/i18n/messages/define";
import type { ProviderHintPresetId } from "../src/i18n/messages/errors";
import type { DateGroupId } from "../src/i18n/messages/time";
import {
  createTranslator,
  createTranslatorFor,
  has,
  interpolate,
  selectMessage,
  splitTemplate,
} from "../src/i18n/translate";
import {
  finishReasonCode,
  formatClock,
  formatDuration,
  formatMegabytes,
  formatTokens,
  timeToFirstTokenMs,
  tokensPerSecond,
  type FinishReasonCode,
} from "../src/state/format";
import type { HarnessEvent } from "keyhole-harness";
import { applyHarnessEvent, noticeMessageKey } from "../src/state/activity";
import type {
  ChatErrorCode,
  ConnectErrorCode,
  LoadErrorCode,
  MessageMetrics,
  NoticeCode,
  ToastCode,
  UploadErrorCode,
} from "../src/state/types";

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/** The key of a notice's message, as the thinking panel picks it (`noticeMessageKey`); throws when no catalog has it. */
function noticeKey(code: NoticeCode, params?: Readonly<Record<string, string | number>>): MessageKey {
  const key = noticeMessageKey(code, params);
  if (!has(key)) throw new Error(`no message ${key}`);
  return key;
}
const PLURAL_FIELDS = new Set(["by", "zero", "one", "two", "few", "many", "other"]);
const RTL_LETTER = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const STRONG_LETTER = /[A-Za-z\u00C0-\u024F\u0400-\u04FF\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const NON_LATIN_DIGIT = /[٠-٩۰-۹]/;

function placeholders(text: string): Set<string> {
  return new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1] ?? ""));
}

/** Every text form of a message: the string itself, or each plural form (not `by`). */
function forms(value: MessageValue): Array<[form: string, text: string]> {
  if (typeof value === "string") return [["text", value]];
  const out: Array<[string, string]> = [];
  for (const [form, text] of Object.entries(value)) {
    if (form !== "by" && typeof text === "string") out.push([form, text]);
  }
  return out;
}

function selectorOf(value: MessageValue): string | undefined {
  return typeof value === "string" ? undefined : (value.by ?? "count");
}

function allEntries(): Array<{ namespace: string; locale: Locale; key: string; value: MessageValue }> {
  const out: Array<{ namespace: string; locale: Locale; key: string; value: MessageValue }> = [];
  for (const [namespace, catalog] of Object.entries(NAMESPACES)) {
    for (const locale of SUPPORTED_LOCALES) {
      const dict: Readonly<Record<string, MessageValue>> = catalog[locale];
      for (const [key, value] of Object.entries(dict)) out.push({ namespace, locale, key, value });
    }
  }
  return out;
}

const englishOf = (key: string): MessageValue | undefined =>
  (MESSAGES.en as Readonly<Record<string, MessageValue | undefined>>)[key];

/** Exhaustive code lists: `satisfies Record<Code, true>` fails to compile when a code is missing. */
const LOAD_CODES = Object.keys({
  "webgpu-unsupported": true,
  "shader-f16-unsupported": true,
  "out-of-memory": true,
  "device-lost": true,
  network: true,
  unreachable: true,
  "storage-full": true,
  "worker-failed": true,
  "app-updated": true,
  unknown: true,
} satisfies Record<LoadErrorCode, true>) as LoadErrorCode[];

const CONNECT_CODES = Object.keys({
  "missing-url": true,
  "missing-key": true,
  unreachable: true,
  unauthorized: true,
  "not-found": true,
  timeout: true,
  "bad-response": true,
  "no-models": true,
  http: true,
} satisfies Record<ConnectErrorCode, true>) as ConnectErrorCode[];

const CHAT_CODES = Object.keys({
  "not-ready": true,
  "stopped-before-answer": true,
  "no-answer": true,
  interrupted: true,
  "context-overflow": true,
  unreachable: true,
  unauthorized: true,
  quota: true,
  "rate-limited": true,
  timeout: true,
  server: true,
  "gpu-lost": true,
  "invalid-request": true,
  repetition: true,
  "app-updated": true,
  unknown: true,
} satisfies Record<ChatErrorCode, true>) as ChatErrorCode[];

const UPLOAD_CODES = Object.keys({
  "too-large": true,
  unreadable: true,
  "storage-full": true,
  unsupported: true,
  "legacy-excel": true,
} satisfies Record<UploadErrorCode, true>) as UploadErrorCode[];

const NOTICE_CODES = Object.keys({
  "nudge-empty": true,
  "nudge-malformed": true,
  "nudge-no-text": true,
  masking: true,
  "overflow-recovery": true,
  "request-retry": true,
  "repetition-stopped": true,
  "history-trimmed": true,
  "thinking-stopped": true,
  "answer-loop-stopped": true,
  "skill-form": true,
} satisfies Record<NoticeCode, true>) as NoticeCode[];

/** The params of every case of a "skill-form" notice (see NoticeCode). */
const SKILL_FORM_PARAMS: ReadonlyArray<Record<string, string>> = [
  ...["sum", "average", "min", "max", "count"].flatMap((operation): Array<Record<string, string>> => [
    { outcome: "ran", operation, column: "revenue" },
    { outcome: "ran", operation, column: "revenue", values: "Europe, HarnessPro" },
  ]),
  { outcome: "none" },
  ...["missed twice", "unreadable", "cut off", "too long", "error"].map((reason) => ({ outcome: "skipped", reason })),
];

const TOAST_CODES = Object.keys({
  "model-ready": true,
  "storage-trimmed": true,
  "storage-full": true,
  "load-cancelled": true,
  "load-failed": true,
  "synced-from-other-tab": true,
  "library-attached": true,
} satisfies Record<ToastCode, true>) as ToastCode[];

const FINISH_CODES = Object.keys({
  stopped: true,
  length: true,
  filtered: true,
  error: true,
} satisfies Record<FinishReasonCode, true>) as FinishReasonCode[];

const DATE_GROUPS = Object.keys({
  today: true,
  yesterday: true,
  previous7: true,
  previous30: true,
  older: true,
} satisfies Record<DateGroupId, true>) as DateGroupId[];

const LOCAL_PRESETS = Object.keys({
  lmstudio: true,
  llamacpp: true,
} satisfies Record<ProviderHintPresetId, true>) as ProviderHintPresetId[];

// ---------------------------------------------------------------------------
// catalogs
// ---------------------------------------------------------------------------

describe("message catalogs", () => {
  it("has exactly the English keys in every locale of every namespace", () => {
    for (const [namespace, catalog] of Object.entries(NAMESPACES)) {
      const english = Object.keys(catalog.en).sort();
      expect(english.length, namespace).toBeGreaterThan(0);
      for (const locale of SUPPORTED_LOCALES) {
        expect(Object.keys(catalog[locale]).sort(), `${namespace}/${locale}`).toEqual(english);
      }
    }
    const merged = Object.keys(MESSAGES.en).sort();
    for (const locale of SUPPORTED_LOCALES) expect(Object.keys(MESSAGES[locale]).sort(), locale).toEqual(merged);
    expect(merged.length).toBeGreaterThan(80);
    expect(allEntries()).toHaveLength(SUPPORTED_LOCALES.length * merged.length);
  });

  it("defines each key in exactly one namespace, prefixed with the namespace name", () => {
    expect(findDuplicateKeys()).toEqual([]);
    expect(findMisplacedKeys()).toEqual([]);
    const total = Object.values(NAMESPACES).reduce((sum, catalog) => sum + Object.keys(catalog.en).length, 0);
    expect(Object.keys(MESSAGES.en)).toHaveLength(total);
  });

  it("detects duplicate and misplaced keys", () => {
    const strings = { "a.only": "x", "shared.key": "y" };
    const a = defineMessages({ en: strings, ru: strings, he: strings, ar: strings });
    const other = { "shared.key": "z" };
    const b = defineMessages({ en: other, ru: other, he: other, ar: other });
    expect(findDuplicateKeys({ a, b })).toEqual([{ key: "shared.key", namespaces: ["a", "b"] }]);
    expect(findMisplacedKeys({ a, b })).toEqual(["a: shared.key", "b: shared.key"]);
  });

  it("uses well-formed, non-empty messages and plural objects with an `other` form", () => {
    for (const { locale, key, value } of allEntries()) {
      const where = `${locale} ${key}`;
      if (typeof value !== "string") {
        expect(typeof value.other, where).toBe("string");
        for (const field of Object.keys(value)) expect(PLURAL_FIELDS.has(field), `${where}: ${field}`).toBe(true);
        const english = englishOf(key);
        expect(selectorOf(value), `${where}: plural selector must match English`).toBe(
          english !== undefined && typeof english !== "string" ? selectorOf(english) : selectorOf(value),
        );
      }
      for (const [form, text] of forms(value)) {
        expect(text.trim().length, `${where}.${form}`).toBeGreaterThan(0);
        expect(text, `${where}.${form}: no surrounding whitespace`).toBe(text.trim());
        expect(text, `${where}.${form}: unbalanced braces`).not.toMatch(/\{[^}]*$|^[^{]*\}/);
      }
    }
  });

  it("only uses placeholders that exist in English and keeps every non-selector placeholder", () => {
    for (const { locale, key, value } of allEntries()) {
      const english = englishOf(key);
      expect(english, key).toBeDefined();
      if (english === undefined) continue;
      const englishNames = new Set(forms(english).flatMap(([, text]) => [...placeholders(text)]));
      const selector = selectorOf(english) ?? selectorOf(value);
      for (const [form, text] of forms(value)) {
        const used = placeholders(text);
        for (const name of used) expect(englishNames.has(name), `${locale} ${key}.${form} uses unknown {${name}}`).toBe(true);
        for (const name of englishNames) {
          if (name === selector) continue;
          expect(used.has(name), `${locale} ${key}.${form} drops {${name}}`).toBe(true);
        }
      }
      if (typeof value !== "string" && selector && typeof english !== "string" && placeholders(english.other).has(selector)) {
        expect(placeholders(value.other).has(selector), `${locale} ${key}.other must show {${selector}}`).toBe(true);
      }
    }
  });

  it("keeps the number in every Russian plural form (Russian 'one' also covers 21, 31, …)", () => {
    for (const { locale, key, value } of allEntries()) {
      if (locale !== "ru" || typeof value === "string") continue;
      const selector = selectorOf(value) ?? "count";
      for (const [form, text] of forms(value)) expect(placeholders(text).has(selector), `${key}.${form}`).toBe(true);
    }
  });

  it("starts Hebrew and Arabic messages with a right-to-left letter", () => {
    for (const { locale, key, value } of allEntries()) {
      if (LOCALE_INFO[locale].dir !== "rtl") continue;
      for (const [form, text] of forms(value)) {
        if (!RTL_LETTER.test(text)) continue;
        const first = text.replace(PLACEHOLDER, "").match(STRONG_LETTER)?.[0] ?? "";
        expect(RTL_LETTER.test(first), `${locale} ${key}.${form} starts with "${first}"`).toBe(true);
      }
    }
  });

  // In a right-to-left paragraph a comma between two Latin words joins them into one left-to-right
  // run, so "Chrome, Edge" reads Edge first. A right-to-left mark after the comma (RLM in Hebrew,
  // ALM in Arabic: errors.ts, chat.ts, sidebar.ts) splits the run and keeps the list's order.
  it("splits Latin list items of Hebrew and Arabic messages with a right-to-left mark", () => {
    // A comma with Latin letters on both sides and no letter or mark between them.
    const LATIN_COMMA_LATIN = /[A-Za-z][^\p{L}‏؜]*[,،][^\p{L}‏؜]*[A-Za-z]/u;
    expect("Chrome, Edge").toMatch(LATIN_COMMA_LATIN);
    expect("Chrome, ‏Edge").not.toMatch(LATIN_COMMA_LATIN);
    expect("Chrome، ؜Edge").not.toMatch(LATIN_COMMA_LATIN);
    for (const { locale, key, value } of allEntries()) {
      if (LOCALE_INFO[locale].dir !== "rtl") continue;
      for (const [form, text] of forms(value)) {
        expect(text.replace(PLACEHOLDER, "￼"), `${locale} ${key}.${form}`).not.toMatch(LATIN_COMMA_LATIN);
      }
    }
  });

  it("translates every code of every code union in every locale", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const t = createTranslator(locale);
      const keys: string[] = [];
      for (const code of LOAD_CODES) keys.push(t(`errors.load.${code}`));
      for (const code of CONNECT_CODES) keys.push(t(`errors.connect.${code}`, { status: "503" }));
      for (const code of CHAT_CODES) keys.push(t(`errors.chat.${code}`));
      for (const code of UPLOAD_CODES) keys.push(t(`errors.upload.${code}`, { name: "report.pdf" }));
      for (const code of NOTICE_CODES) keys.push(t(`notices.${code}`, { rounds: 2, tokens: 1840, attempt: 2, pairs: 3 }));
      for (const reason of ["budget", "loop"]) {
        for (const answerStep of [0, 1]) keys.push(t(noticeKey("thinking-stopped", { reason, answerStep })));
      }
      for (const params of SKILL_FORM_PARAMS) keys.push(t(noticeKey("skill-form", params), params));
      for (const code of TOAST_CODES) keys.push(t(`toasts.${code}`, { model: "Gemma 2 2B", seconds: 41, duration: "41s", count: 3 }));
      for (const code of FINISH_CODES) keys.push(t(`common.finish.${code}`));
      for (const group of DATE_GROUPS) keys.push(t(`time.group.${group}`));
      for (const preset of LOCAL_PRESETS) keys.push(t(`errors.connect.hint.${preset}`, { origin: "https://example.test" }));
      for (const text of keys) {
        expect(text, locale).not.toMatch(/^(errors|notices|toasts|common|time)\./);
        expect(text, locale).not.toMatch(PLACEHOLDER);
      }
    }
  });

  it("writes the shader-f16 and WebGPU errors without browser flags or version numbers", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const t = createTranslator(locale);
      for (const text of [t("errors.load.shader-f16-unsupported"), t("errors.load.webgpu-unsupported")]) {
        expect(text, locale).not.toMatch(/flag|canary|chrome:\/\/|113/i);
      }
    }
    expect(createTranslator("en")("errors.load.webgpu-unsupported")).toBe(
      "This browser can't run models on your GPU. Try a recent Chrome, Edge or Safari, or connect a local server.",
    );
  });

  // The shader-f16 error used to tell people to pick a model "marked as compatible",
  // a tag the model picker never shows. It now quotes the picker's real tag.
  it("names the picker's real “not supported” tag in the shader-f16 error", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const t = createTranslator(locale);
      expect(t("errors.load.shader-f16-unsupported"), locale).toContain(t("model.notSupported"));
    }
  });

  it("keeps the reviewed Russian, Hebrew and Arabic wording", () => {
    const ru = createTranslator("ru");
    const he = createTranslator("he");
    const ar = createTranslator("ar");
    // Download server out of reach: Russian "connect" as in errors.connect.unreachable; Hebrew
    // objects after "את" are all definite (ה־VPN, חומת האש).
    expect(ru("errors.load.unreachable")).toMatch(/^Не удалось подключиться к серверу, /);
    expect(he("errors.load.unreachable")).toContain("את החיבור לאינטרנט, ה־VPN או חומת האש");
    // Glossary: a download is скачивание / تنزيل, never загрузка / تحميل (those load a model).
    for (const key of ["errors.load.network", "errors.load.unreachable"] as const) {
      expect(ru(key), key).toMatch(/скач/);
      expect(ru(key), key).not.toMatch(/загруз/i);
      expect(ar(key), key).toContain("التنزيل");
      expect(ar(key), key).not.toContain("تحميل");
    }
    // Russian has no "K" for thousands.
    expect(ru("app.documentTitle")).not.toMatch(/\dK\b/);
    expect(ru("app.documentTitle")).toContain("5\u00A0тыс.");
    // Hebrew: "stopped" is הופסק (glossary); a tool call is "decoded", not "called a call".
    expect(he("errors.chat.stopped-before-answer")).toMatch(/^הופסק /);
    expect(he("notices.nudge-malformed")).not.toContain("לקרוא קריאה");
    for (const { locale, key, value } of allEntries()) {
      for (const [form, text] of forms(value)) {
        // Downloaded parts "הורדו" (were downloaded), not "ירדו" (went down).
        if (locale === "he") expect(text, `${key}.${form}`).not.toMatch(/(^|[\s־])ירדו/);
        // Free up space: "حرّر", not "أفرغ" (empty out).
        if (locale === "ar") expect(text, `${key}.${form}`).not.toContain("أفرغ");
      }
    }
  });

  // "… TinyHarness Studio · 3.12.2026" in Hebrew and Arabic used to put the date's digits
  // after a Latin word, so they joined its left-to-right run and the line came out scrambled.
  it("puts a right-to-left word right before the export date in Hebrew and Arabic", () => {
    for (const locale of ["he", "ar"] as const) {
      const template = createTranslator(locale).template("app.export.exportedOn");
      const beforeDate = template.slice(0, template.indexOf("{date}"));
      const strong = beforeDate.match(new RegExp(STRONG_LETTER.source, "g")) ?? [];
      expect(RTL_LETTER.test(strong[strong.length - 1] ?? ""), `${locale}: ${template}`).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// translator
// ---------------------------------------------------------------------------

describe("translator", () => {
  it("looks up messages per locale and caches translators", () => {
    expect(createTranslator("en")("common.copy")).toBe("Copy");
    expect(createTranslator("ru")("common.copy")).toBe("Копировать");
    expect(createTranslator("he")("common.copy")).toBe("העתקה");
    expect(createTranslator("ar")("common.copy")).toBe("نسخ");
    expect(createTranslator("ru")).toBe(createTranslator("ru"));
    expect(createTranslator("he").locale).toBe("he");
    expect(createTranslator("xx" as Locale)("common.copy")).toBe("Copy");
  });

  it("falls back from the locale to English to the key, warning once per missing key", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const table = {
        en: { "demo.hello": "Hello", "demo.onlyEnglish": "Only English" },
        ru: { "demo.hello": "Привет" },
      };
      const ru = createTranslatorFor("ru", table);
      expect(ru("demo.hello" as MessageKey)).toBe("Привет");
      expect(ru("demo.onlyEnglish" as MessageKey)).toBe("Only English");
      expect(ru("demo.onlyEnglish" as MessageKey)).toBe("Only English");
      expect(ru("demo.absent" as MessageKey)).toBe("demo.absent");
      expect(ru("demo.absent" as MessageKey)).toBe("demo.absent");
      expect(ru.has("demo.onlyEnglish")).toBe(true);
      expect(ru.has("demo.absent")).toBe(false);
      // Vitest runs with import.meta.env.DEV = true: one warning per missing key.
      expect(warn).toHaveBeenCalledTimes(import.meta.env.DEV ? 2 : 0);

      const he = createTranslatorFor("he", table);
      expect(he("demo.hello" as MessageKey)).toBe("Hello");
      expect(createTranslator("en")("missing.key.for.test" as MessageKey)).toBe("missing.key.for.test");
    } finally {
      warn.mockRestore();
    }
  });

  it("interpolates placeholders, formats numbers per locale and keeps unknown ones", () => {
    expect(createTranslator("en")("errors.connect.http", { status: "404" })).toBe("The server returned an error (HTTP 404).");
    expect(createTranslator("en")("toasts.load-failed", { model: "Qwen 3.5 2B" })).toBe("Couldn't load Qwen 3.5 2B.");
    expect(createTranslator("en")("toasts.load-failed")).toBe("Couldn't load {model}.");
    expect(createTranslator("en")("toasts.load-failed", { model: undefined })).toBe("Couldn't load {model}.");
    expect(createTranslator("en")("common.tokPerSec", { value: 1234.5 })).toBe("1,234.5 tok/s");
    expect(createTranslator("ru")("common.tokPerSec", { value: 1234.5 })).toMatch(/^1\s234,5 ток\/с$/);
    const arabic = createTranslator("ar")("common.tokPerSec", { value: 1234.5 });
    expect(arabic).toBe("1,234.5 رمز/ث");
    expect(arabic).not.toMatch(NON_LATIN_DIGIT);
    expect(interpolate("Hi {name}, {missing} {toString}", { name: "Ada" }, "en")).toBe("Hi Ada, {missing} {toString}");
    expect(interpolate("{a}{b}", { a: 1, b: "2" }, "en")).toBe("12");
    expect(interpolate("{n}", { n: Number.NaN }, "en")).toBe("—");
    expect(interpolate("{n}", { n: null }, "en")).toBe("{n}");
    expect(interpolate("no placeholders", { n: 1 }, "en")).toBe("no placeholders");
  });

  it("picks Russian plural forms (1 / 2 / 5 / 21 / fractions)", () => {
    const t = createTranslator("ru");
    expect(t("common.tokens", { count: 1 })).toBe("1 токен");
    expect(t("common.tokens", { count: 2 })).toBe("2 токена");
    expect(t("common.tokens", { count: 5 })).toBe("5 токенов");
    expect(t("common.tokens", { count: 11 })).toBe("11 токенов");
    expect(t("common.tokens", { count: 21 })).toBe("21 токен");
    expect(t("common.tokens", { count: 1.5 })).toBe("1,5 токена");
    expect(t("common.tokens", { count: 1234 })).toMatch(/^1\s234 токена$/);
  });

  it("picks Arabic plural forms (0 / 1 / 2 / 3 / 11 / 100)", () => {
    const t = createTranslator("ar");
    expect(t("common.tokens", { count: 0 })).toBe("لا رموز");
    expect(t("common.tokens", { count: 1 })).toBe("رمز واحد");
    expect(t("common.tokens", { count: 2 })).toBe("رمزان");
    expect(t("common.tokens", { count: 3 })).toBe("3 رموز");
    expect(t("common.tokens", { count: 11 })).toBe("11 رمزًا");
    expect(t("common.tokens", { count: 100 })).toBe("100 رمز");
    expect(t("common.files", { count: 10 })).toBe("10 ملفات");
    expect(t("common.files", { count: 1000 })).toBe("1,000 ملف");
  });

  it("picks Hebrew plural forms (1 / 2 / many)", () => {
    const t = createTranslator("he");
    expect(t("common.tokens", { count: 1 })).toBe("טוקן אחד");
    expect(t("common.tokens", { count: 2 })).toBe("2 טוקנים");
    expect(t("common.tokens", { count: 20 })).toBe("20 טוקנים");
    expect(t("common.files", { count: 1 })).toBe("קובץ אחד");
    expect(t("common.files", { count: 7 })).toBe("7 קבצים");
  });

  it("picks English plural forms and falls back to `other` without a usable count", () => {
    const t = createTranslator("en");
    expect(t("common.tokens", { count: 1 })).toBe("1 token");
    expect(t("common.tokens", { count: 0 })).toBe("0 tokens");
    expect(t("common.tokens", { count: 12_400 })).toBe("12,400 tokens");
    expect(t("common.tokens", { count: "1" })).toBe("1 token");
    expect(t("common.tokens", { count: "many" })).toBe("many tokens");
    expect(t("common.tokens")).toBe("{count} tokens");
  });

  it("words a thinking-stopped notice by its params: the reason, and whether the model answered without thinking", () => {
    const en = createTranslator("en");
    expect(noticeMessageKey("thinking-stopped", { reason: "budget", answerStep: 1 })).toBe("notices.thinking-stopped.budget.answered");
    expect(noticeMessageKey("thinking-stopped", { reason: "loop", answerStep: 0 })).toBe("notices.thinking-stopped.loop.stopped");
    // Without its params, or with a reason this version does not know: the plain message.
    expect(noticeMessageKey("thinking-stopped")).toBe("notices.thinking-stopped");
    expect(noticeMessageKey("thinking-stopped", { reason: "other", answerStep: 1 })).toBe("notices.thinking-stopped");
    expect(noticeMessageKey("answer-loop-stopped", { reason: "loop" })).toBe("notices.answer-loop-stopped");
    expect(noticeMessageKey("masking", { rounds: 2, tokens: 10 })).toBe("notices.masking");
    // The run stores the English message as the notice's fallback text.
    const events = [
      ...(["budget", "loop"] as const).flatMap((reason) =>
        [true, false].map((answerStep) => ({
          type: "thinking_stopped" as const,
          timestamp: 1,
          turn: 1,
          reason,
          thinkingTokens: 900,
          budgetTokens: 880,
          answerStep,
        })),
      ),
      { type: "answer_stopped" as const, timestamp: 1, turn: 1, reason: "loop" as const, keptCharacters: 40 },
    ];
    for (const event of events) {
      const [notice] = applyHarnessEvent([], event);
      if (notice?.kind !== "notice" || notice.code === undefined) throw new Error(`no coded notice for ${event.type}`);
      expect(notice.text, JSON.stringify(event)).toBe(en(noticeKey(notice.code, notice.params), notice.params));
    }
  });

  it("words a skill's form notice by its params: what code computed, no fit, or why the form was skipped", () => {
    const en = createTranslator("en");
    expect(noticeMessageKey("skill-form", { outcome: "ran", operation: "sum", column: "revenue", values: "Europe" })).toBe(
      "notices.skill-form.ran.sum.values",
    );
    expect(noticeMessageKey("skill-form", { outcome: "ran", operation: "count" })).toBe("notices.skill-form.ran.count");
    expect(noticeMessageKey("skill-form", { outcome: "none" })).toBe("notices.skill-form.none");
    expect(noticeMessageKey("skill-form", { outcome: "skipped", reason: "too long" })).toBe("notices.skill-form.skipped.too-long");
    // Params this version does not know, or a sum without its column: the plain message.
    expect(noticeMessageKey("skill-form", { outcome: "skipped", reason: "other" })).toBe("notices.skill-form");
    expect(noticeMessageKey("skill-form", { outcome: "ran", operation: "sum" })).toBe("notices.skill-form");
    expect(noticeMessageKey("skill-form")).toBe("notices.skill-form");
    expect(en(noticeKey("skill-form", { outcome: "ran", operation: "sum", column: "revenue", values: "Europe" }), {
      column: "revenue",
      values: "Europe",
    })).toBe("Table form: sum of revenue, Europe");
    // The run stores the English message as the notice's fallback text: from the harness's skill_run event.
    const run = (
      call: Record<string, unknown> | undefined,
      extra: { outcome?: "skipped"; reason?: string; asks?: 0 | 1 | 2 } = {},
    ): Extract<HarnessEvent, { type: "skill_run" }> => ({
      type: "skill_run",
      timestamp: 1,
      skill: "table-number",
      picks: {},
      asks: 1,
      outcome: call ? "ran" : "none",
      misses: [],
      ...(call ? { call: { id: "skill_1", name: "aggregate_table", args: call } } : {}),
      ...extra,
    });
    const events = [
      run({ document_id: "sales", metrics: ["sum:revenue"], filters: [{ column: "region", op: "=", value: "Europe" }] }),
      run({ document_id: "sales", metrics: ["avg:revenue"] }),
      run({
        document_id: "cards",
        metrics: ["count"],
        filters: [
          { column: "Section", op: "=", value: "Card ending 9012" },
          { column: "Amount", op: "not_empty" },
          { column: "Section", op: "!=", value: "Total" },
        ],
      }),
      run(undefined),
      ...["missed twice", "unreadable", "cut off", "too long", "error"].map((reason) =>
        run(undefined, { outcome: "skipped" as const, reason, asks: reason === "too long" ? 0 : 2 }),
      ),
    ];
    const texts: string[] = [];
    for (const event of events) {
      const [notice] = applyHarnessEvent([], event);
      if (notice?.kind !== "notice" || notice.code !== "skill-form") throw new Error(`no skill-form notice for ${JSON.stringify(event)}`);
      expect(notice.turn).toBe(0);
      expect(notice.tone).toBe(event.outcome === "skipped" ? "warn" : "info");
      expect(notice.text, JSON.stringify(event)).toBe(en(noticeKey(notice.code, notice.params), notice.params));
      texts.push(notice.text);
    }
    expect(texts.slice(0, 4)).toEqual([
      "Table form: sum of revenue, Europe",
      "Table form: average of revenue",
      "Table form: count of rows, Card ending 9012",
      "Table form: no number from the table fit the question.",
    ]);
    expect(texts.at(-2)).toBe("Table form skipped: it didn't fit in the context window.");
  });

  it("selects plurals by the message's own variable (`by`)", () => {
    const en = createTranslator("en");
    expect(en("notices.masking", { rounds: 1, tokens: 900 })).toBe("Collapsed tool results from 1 earlier step to free ~900 tokens");
    expect(en("notices.masking", { rounds: 2, tokens: 1840 })).toBe("Collapsed tool results from 2 earlier steps to free ~1,840 tokens");
    expect(en("notices.history-trimmed", { pairs: 1 })).toBe("Left out 1 earlier exchange that didn't fit in the context window");
    const ru = createTranslator("ru");
    expect(ru("notices.masking", { rounds: 2, tokens: 1840 })).toMatch(/за 2 предыдущих шага, освобождено токенов: ~1\s840$/);
    expect(ru("notices.masking", { rounds: 5, tokens: 10 })).toContain("5 предыдущих шагов");
    expect(createTranslator("ar")("notices.masking", { rounds: 2, tokens: 1840 })).toContain("خطوتين سابقتين");
    expect(selectMessage({ by: "n", one: "one {n}", other: "other {n}" }, "en", { n: 1, count: 5 })).toBe("one {n}");
    expect(selectMessage({ one: "one", other: "other" }, "en", {})).toBe("other");
    expect(selectMessage({ one: "one", other: "other" }, "en", { count: Number.POSITIVE_INFINITY })).toBe("other");
    expect(selectMessage("plain", "ar", { count: 2 })).toBe("plain");
  });

  it("type-checks keys built from codes and guards runtime keys with has()", () => {
    const code: LoadErrorCode = "out-of-memory";
    const t = createTranslator("en");
    expect(t(`errors.load.${code}`)).toMatch(/GPU memory/);
    expect(has("common.copy")).toBe(true);
    expect(has("common.nope")).toBe(false);
    expect(has("toString")).toBe(false);
    expect(has("__proto__")).toBe(false);
    const presets: string[] = ["ollama", "lmstudio", "llamacpp", "openrouter", "openai", "custom"];
    const withHints = presets.filter((preset) => t.has(`errors.connect.hint.${preset}`));
    // Ollama's hint is the OllamaSetupHint component (commands to copy), not a message.
    expect(withHints).toEqual(["lmstudio", "llamacpp"]);
    const hintKey = `errors.connect.hint.${"cors"}`;
    expect(has(hintKey)).toBe(true);
    if (has(hintKey)) {
      expect(t(hintKey, { origin: "https://renan.example" })).toContain("https://renan.example");
    }
  });

  it("splits templates into text and placeholders", () => {
    expect(splitTemplate("Run {cmd} now")).toEqual(["Run ", { name: "cmd" }, " now"]);
    expect(splitTemplate("{a}{b}")).toEqual([{ name: "a" }, { name: "b" }]);
    expect(splitTemplate("plain")).toEqual(["plain"]);
    expect(splitTemplate("")).toEqual([]);
    expect(splitTemplate("{ not a placeholder }")).toEqual(["{ not a placeholder }"]);
    expect(splitTemplate("Run {cmd} now")).toBe(splitTemplate("Run {cmd} now"));
  });

  it("returns the selected template for rich rendering", () => {
    const he = createTranslator("he");
    expect(he.template("common.tokens", { count: 1 })).toBe("טוקן אחד");
    expect(he.template("common.tokens", { count: 3 })).toBe("{count} טוקנים");
  });
});

// ---------------------------------------------------------------------------
// formatters
// ---------------------------------------------------------------------------

describe("formatters", () => {
  const en = createFormatters("en");
  const ru = createFormatters("ru");
  const he = createFormatters("he");
  const ar = createFormatters("ar");

  it("caches one formatter set per locale and falls back to English", () => {
    expect(createFormatters("ru")).toBe(ru);
    expect(createFormatters("xx" as Locale).locale).toBe("en");
  });

  it("formats English compact counts exactly", () => {
    expect([0, 245, 999, 1000, 1200, 9_949, 9_960, 12_400, 999_499, 999_500, 1_300_000, 12_345_678, 2_000_000_000].map(en.compact)).toEqual([
      "0",
      "245",
      "999",
      "1K",
      "1.2K",
      "9.9K",
      "10K",
      "12K",
      "999K",
      "1M",
      "1.3M",
      "12.3M",
      "2B",
    ]);
    expect(en.compact(-5)).toBe("0");
    expect(en.compact(Number.NaN)).toBe(MISSING_VALUE);
    expect(en.compact(undefined)).toBe("—");
    expect(en.compact(null)).toBe("—");
  });

  it("formats English durations exactly", () => {
    expect([0, 420, 4210, 9_960, 42_000, 59_600, 65_000, 3_720_000, 90_000_000].map(en.duration)).toEqual([
      "0.0s",
      "0.4s",
      "4.2s",
      "10s",
      "42s",
      "1m 00s",
      "1m 05s",
      "1h 02m",
      "25h 00m",
    ]);
    expect(en.duration(-1)).toBe("—");
    expect(en.duration(Number.NaN)).toBe("—");
    expect(en.duration(Number.POSITIVE_INFINITY)).toBe("—");
    expect(en.duration(undefined)).toBe("—");
  });

  it("formats English sizes exactly", () => {
    expect(en.megabytes(512)).toBe("512 MB");
    expect(en.megabytes(640)).toBe("640 MB");
    expect(en.megabytes(999.4)).toBe("999 MB");
    expect(en.megabytes(1434)).toBe("1.4 GB");
    expect(en.megabytes(1024)).toBe("1 GB");
    expect(en.megabytes(-1)).toBe("—");
    expect(en.megabytes(undefined)).toBe("—");
    expect(en.bytes(512)).toBe("512 B");
    expect(en.bytes(3_500)).toBe("3.4 KB");
    expect(en.bytes(640_000)).toBe("625 KB");
    expect(en.bytes(1_500_000)).toBe("1.4 MB");
    expect(en.bytes(1_500_000_000)).toBe("1.4 GB");
    expect(en.bytes(-1)).toBe("—");
    expect(en.bytes(Number.NaN)).toBe("—");
  });

  it("formats English numbers, percentages and lists", () => {
    expect(en.number(1234.5)).toBe("1,234.5");
    expect(en.number(-1234)).toBe("-1,234");
    expect(en.number(1234.5, { maximumFractionDigits: 0 })).toBe("1,235");
    expect(en.number(1234.5, { maximumFractionDigits: 999 })).toBe("1,234.5");
    expect(en.number(Number.POSITIVE_INFINITY)).toBe("—");
    expect(en.number(undefined)).toBe("—");
    expect(en.percent(0.5)).toBe("50%");
    expect(en.percent(0.1234, 1)).toBe("12.3%");
    expect(en.percent(-0.05)).toBe("-5%");
    expect(en.percent(Number.NaN)).toBe("—");
    expect(en.list(["a", "b", "c"])).toBe("a, b, and c");
    expect(en.list(["a"])).toBe("a");
    expect(en.list([])).toBe("");
  });

  it("formats English clock times, dates and relative times", () => {
    const now = new Date(2026, 11, 3, 18, 0, 0).getTime();
    const sameDay = new Date(2026, 11, 3, 15, 4, 0).getTime();
    expect(en.clock(sameDay, now)).toMatch(/^3:04\sPM$/);
    expect(en.clock(new Date(2026, 2, 4, 9, 0).getTime(), now)).toBe("Mar 4");
    expect(en.clock(new Date(2025, 2, 4, 9, 0).getTime(), now)).toBe("Mar 4, 2025");
    expect(en.clock(sameDay, Number.NaN)).toBe("Dec 3, 2026");
    expect(en.clock(Number.NaN, now)).toBe("");
    expect(en.clock(undefined, now)).toBe("");
    expect(en.clock(9e15, now)).toBe("");
    expect(en.date(sameDay)).toBe("Dec 3, 2026");
    expect(en.dateTime(sameDay)).toMatch(/^Dec 3, 2026, 3:04\sPM$/);
    expect(en.date(Number.NaN)).toBe("");
    expect(en.dateTime(undefined)).toBe("");

    const s = 1000;
    const h = 3600 * s;
    const d = 24 * h;
    expect(en.relative(now - 10 * s, now)).toBe("now");
    expect(en.relative(now - 5 * 60 * s, now)).toBe("5 minutes ago");
    expect(en.relative(now - 3 * h, now)).toBe("3 hours ago");
    expect(en.relative(now - d, now)).toBe("yesterday");
    expect(en.relative(now + 2 * d, now)).toBe("in 2 days");
    expect(en.relative(now - 10 * d, now)).toBe("last week");
    expect(en.relative(now - 90 * d, now)).toBe("3 months ago");
    expect(en.relative(now - 400 * d, now)).toBe("last year");
    expect(en.relative(Number.NaN, now)).toBe("");
    expect(en.relative(now, Number.NaN)).toBe("");
  });

  it("uses Latin digits and Arabic units in Arabic", () => {
    const now = new Date(2026, 11, 3, 18, 0, 0).getTime();
    const ts = new Date(2026, 11, 3, 15, 4, 0).getTime();
    const outputs = [
      ar.number(1_234_567),
      ar.compact(1200),
      ar.compact(12_400),
      ar.percent(0.5),
      ar.duration(4200),
      ar.duration(65_000),
      ar.duration(3_720_000),
      ar.megabytes(640),
      ar.megabytes(1434),
      ar.bytes(3_500),
      ar.clock(ts, now),
      ar.date(ts),
      ar.dateTime(ts),
      ar.relative(now - 3 * 3_600_000, now),
    ];
    for (const out of outputs) {
      expect(out.length, out).toBeGreaterThan(0);
      expect(out, out).not.toMatch(NON_LATIN_DIGIT);
      expect(out, out).toMatch(/[0-9]/);
    }
    expect(ar.number(1_234_567)).toBe("1,234,567");
    expect(ar.compact(1200)).toMatch(/^1\.2\s\S+/);
    expect(ar.duration(4200)).toMatch(/^4\.2\s/);
    expect(ar.duration(65_000)).toMatch(/1.*5/);
    expect(ar.megabytes(1434)).toMatch(/^1\.4\s/);
    expect(ar.clock(ts, now)).toMatch(/3:04/);
    for (const out of [ar.compact(1200), ar.duration(4200), ar.megabytes(640)]) expect(out).toMatch(RTL_LETTER);
    expect(ar.compact(-1)).toBe("0");
    expect(ar.duration(undefined)).toBe("—");
    expect(ar.relative(undefined, now)).toBe("");
  });

  it("produces sane Russian and Hebrew output", () => {
    const now = new Date(2026, 11, 3, 18, 0, 0).getTime();
    const ts = new Date(2026, 11, 3, 15, 4, 0).getTime();
    expect(ru.number(1234)).toMatch(/^1\s234$/);
    expect(ru.compact(1200)).toMatch(/^1,2\s\S+/);
    expect(ru.compact(12_400)).toMatch(/^12\s\S+/);
    expect(ru.duration(4200)).toMatch(/^4,2\s\S+$/);
    expect(ru.duration(65_000)).toMatch(/^1\s\S+\s5\s\S+$/);
    expect(ru.duration(120_000)).toMatch(/^2\s\S+$/);
    expect(ru.megabytes(1434)).toMatch(/^1,4\s\S+$/);
    expect(ru.clock(ts, now)).toBe("15:04");
    expect(ru.list(["a", "b", "c"])).toBe("a, b и c");
    expect(he.clock(ts, now)).toBe("15:04");
    for (const out of [
      ru.percent(0.5),
      ru.bytes(3_500),
      ru.date(ts),
      ru.relative(now - 86_400_000, now),
      he.number(1234),
      he.compact(12_400),
      he.duration(4200),
      he.duration(65_000),
      he.megabytes(640),
      he.date(ts),
      he.relative(now - 86_400_000, now),
      he.list(["a", "b"]),
    ]) {
      expect(out.trim().length, out).toBeGreaterThan(0);
      expect(out, out).not.toMatch(/NaN|undefined|Invalid/);
    }
    expect(he.duration(4200)).toMatch(RTL_LETTER);
    expect(he.relative(now - 86_400_000, now)).toBe("אתמול");
    expect(ru.relative(now - 86_400_000, now)).toBe("вчера");
  });

  // Hebrew sizes such as "1.4 GB" used to show as "GB 1.4" because the number and its
  // Latin unit were separate runs inside right-to-left text. Such outputs are now one isolated
  // left-to-right run, wherever they are placed.
  it("isolates Hebrew outputs that carry Latin units as one left-to-right run", () => {
    const isolated = (text: string): string => `${LTR_ISOLATE}${text}${POP_ISOLATE}`;
    expect(LTR_ISOLATE).toBe("\u2066");
    expect(POP_ISOLATE).toBe("\u2069");
    expect(he.megabytes(1434)).toBe(isolated("1.4 GB"));
    expect(he.megabytes(640)).toBe(isolated("640 MB"));
    for (const out of [he.bytes(3_500), he.bytes(1_500_000_000), he.compact(12_400)]) {
      expect(out, out).toMatch(/^\u2066\d[^\u2066\u2069]*[A-Za-z][^\u2066\u2069]*\u2069$/);
    }
    // Output without Latin letters stays as it is.
    expect(he.number(1234)).toBe("1,234");
    expect(he.percent(0.5)).toBe("50%");
    expect(he.compact(245)).toBe("245");
    expect(he.megabytes(undefined)).toBe("—");
    expect(he.duration(4200)).not.toMatch(/[\u2066-\u2069]/);
    // Arabic writes its units in Arabic, and left-to-right locales need no isolates.
    for (const out of [ar.megabytes(1434), ar.bytes(3_500), ar.compact(1200), ru.megabytes(1434), en.compact(1200)]) {
      expect(out, out).not.toMatch(/[\u2066-\u2069]/);
    }
    expect(en.megabytes(1434)).toBe("1.4 GB");
  });
});

// ---------------------------------------------------------------------------
// state/format.ts (locale-aware wrappers + metrics helpers)
// ---------------------------------------------------------------------------

describe("state/format", () => {
  it("keeps English defaults and accepts a locale", () => {
    expect(formatDuration(65_000)).toBe("1m 05s");
    expect(formatTokens(12_400)).toBe("12K");
    expect(formatMegabytes(1434)).toBe("1.4 GB");
    expect(formatDuration(4200, "ru")).toBe(createFormatters("ru").duration(4200));
    expect(formatTokens(1200, "ar")).toBe(createFormatters("ar").compact(1200));
    expect(formatMegabytes(640, "he")).toBe(createFormatters("he").megabytes(640));
    const now = new Date(2026, 11, 3, 18, 0, 0).getTime();
    const ts = new Date(2026, 11, 3, 15, 4, 0).getTime();
    expect(formatClock(ts, now)).toMatch(/^3:04\sPM$/);
    expect(formatClock(ts, now, "he")).toBe("15:04");
    expect(formatClock(undefined, now)).toBe("");
  });

  it("maps finish reasons to codes", () => {
    const base: MessageMetrics = { modelLabel: "m", backend: "webgpu", startedAt: 0 };
    expect(finishReasonCode(undefined)).toBeUndefined();
    expect(finishReasonCode(base)).toBeUndefined();
    expect(finishReasonCode({ ...base, stopped: true, finishReason: "length" })).toBe("stopped");
    expect(finishReasonCode({ ...base, finishReason: "aborted" })).toBe("stopped");
    expect(finishReasonCode({ ...base, finishReason: "length" })).toBe("length");
    expect(finishReasonCode({ ...base, finishReason: " LENGTH " })).toBe("length");
    expect(finishReasonCode({ ...base, finishReason: "max_tokens" })).toBe("length");
    expect(finishReasonCode({ ...base, finishReason: "content_filter" })).toBe("filtered");
    expect(finishReasonCode({ ...base, finishReason: "error" })).toBe("error");
    expect(finishReasonCode({ ...base, finishReason: "stop" })).toBeUndefined();
    expect(finishReasonCode({ ...base, finishReason: "tool_calls" })).toBeUndefined();
    expect(createTranslator("en")(`common.finish.${"length" satisfies FinishReasonCode}`)).toBe("Cut off at the length limit");
  });

  it("prefers exact decode speed and measured time to first token", () => {
    const base: MessageMetrics = {
      modelLabel: "m",
      backend: "webgpu",
      startedAt: 0,
      firstThinkingAt: 400,
      firstTextAt: 900,
      endedAt: 2400,
      outputTokens: 100,
    };
    expect(tokensPerSecond(base)).toBeCloseTo(50, 5);
    expect(tokensPerSecond({ ...base, decodeTps: 42.5 })).toBe(42.5);
    expect(tokensPerSecond({ ...base, decodeTps: 0 })).toBeCloseTo(50, 5);
    expect(tokensPerSecond({ ...base, decodeTps: Number.NaN })).toBeCloseTo(50, 5);
    expect(tokensPerSecond({ ...base, outputTokens: 0, decodeTps: 12 })).toBe(12);
    expect(tokensPerSecond(undefined)).toBeUndefined();
    expect(timeToFirstTokenMs(base)).toBe(400);
    expect(timeToFirstTokenMs({ ...base, ttftMs: 350 })).toBe(350);
    expect(timeToFirstTokenMs({ ...base, ttftMs: 0 })).toBe(0);
    expect(timeToFirstTokenMs({ ...base, ttftMs: -5 })).toBe(400);
    expect(timeToFirstTokenMs({ modelLabel: "m", backend: "demo", startedAt: 0 })).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// locales + browser helpers + index.html
// ---------------------------------------------------------------------------

describe("locale detection", () => {
  it("matches BCP 47 tags to supported locales", () => {
    expect(matchLocale("he-IL")).toBe("he");
    expect(matchLocale("iw")).toBe("he");
    expect(matchLocale("iw-IL")).toBe("he");
    expect(matchLocale("ar-EG")).toBe("ar");
    expect(matchLocale("AR_sa")).toBe("ar");
    expect(matchLocale("ru-RU")).toBe("ru");
    expect(matchLocale("en-GB")).toBe("en");
    expect(matchLocale("  ru  ")).toBe("ru");
    expect(matchLocale("fr-FR")).toBeNull();
    expect(matchLocale("")).toBeNull();
    expect(matchLocale(null)).toBeNull();
    expect(matchLocale(undefined)).toBeNull();
  });

  it("detects the first supported browser language, else English", () => {
    expect(detectLocale(["fr-FR", "ar-SA", "en-US"])).toBe("ar");
    expect(detectLocale(["de", "iw"])).toBe("he");
    expect(detectLocale(["de", "fr"])).toBe("en");
    expect(detectLocale([])).toBe("en");
    expect(detectLocale(undefined)).toBe("en");
    expect(detectLocale(null)).toBe("en");
  });

  it("prefers a valid saved locale at startup", () => {
    expect(initialLocaleFrom("ru", ["he-IL"])).toBe("ru");
    expect(initialLocaleFrom("xx", ["he-IL"])).toBe("he");
    expect(initialLocaleFrom(null, ["ar"])).toBe("ar");
    expect(initialLocaleFrom(undefined, undefined)).toBe("en");
    expect(isLocale("he")).toBe(true);
    expect(isLocale("iw")).toBe(false);
    expect(localeDirection("ar")).toBe("rtl");
    expect(localeDirection("ru")).toBe("ltr");
  });
});

describe("browser helpers", () => {
  const storageWith = (value: string | null): LocaleStorage & { saved: Array<[string, string]> } => {
    const saved: Array<[string, string]> = [];
    return {
      saved,
      getItem: (key) => (key === LOCALE_STORAGE_KEY ? value : null),
      setItem: (key, v) => {
        saved.push([key, v]);
      },
    };
  };
  const broken: LocaleStorage = {
    getItem: () => {
      throw new Error("SecurityError");
    },
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
  };

  it("reads and writes the saved locale defensively", () => {
    expect(readStoredLocale(storageWith("he"))).toBe("he");
    expect(readStoredLocale(storageWith("xx"))).toBeNull();
    expect(readStoredLocale(storageWith(null))).toBeNull();
    expect(readStoredLocale(broken)).toBeNull();
    expect(readStoredLocale(null)).toBeNull();
    const storage = storageWith(null);
    writeStoredLocale("ar", storage);
    expect(storage.saved).toEqual([[LOCALE_STORAGE_KEY, "ar"]]);
    expect(() => writeStoredLocale("ru", broken)).not.toThrow();
    expect(() => writeStoredLocale("ru", null)).not.toThrow();
  });

  it("sets lang and dir on the document element", () => {
    const root = { lang: "en", dir: "" };
    applyLocaleToDocument("ar", root);
    expect(root).toEqual({ lang: "ar", dir: "rtl" });
    applyLocaleToDocument("ru", root);
    expect(root).toEqual({ lang: "ru", dir: "ltr" });
    expect(() => applyLocaleToDocument("he", null)).not.toThrow();
  });

  it("follows locale changes from other tabs only", () => {
    expect(localeFromStorageEvent({ key: LOCALE_STORAGE_KEY, newValue: "he" })).toBe("he");
    expect(localeFromStorageEvent({ key: LOCALE_STORAGE_KEY, newValue: "xx" })).toBeNull();
    expect(localeFromStorageEvent({ key: LOCALE_STORAGE_KEY, newValue: null })).toBeNull();
    expect(localeFromStorageEvent({ key: "other", newValue: "he" })).toBeNull();
    expect(localeFromStorageEvent({ key: null, newValue: null })).toBeNull();
  });
});

describe("index.html", () => {
  const html = indexHtml;
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "";
  // The inline script only touches `window` and `document`; run it against fakes.
  const runInlineScript = new Function("window", "document", script) as (window: unknown, document: unknown) => void;

  type Boot = { stored?: string | null; storageThrows?: boolean; languages?: string[]; language?: string; noNavigator?: boolean };
  const boot = (options: Boot): { lang: string; dir: string } => {
    const documentElement = { lang: "en", dir: "" };
    const localStorage = {
      getItem: (key: string): string | null => {
        if (options.storageThrows) throw new Error("SecurityError");
        return key === LOCALE_STORAGE_KEY ? (options.stored ?? null) : null;
      },
    };
    const navigator = options.noNavigator ? undefined : { languages: options.languages, language: options.language };
    runInlineScript({ localStorage, navigator }, { documentElement });
    return documentElement;
  };

  it("keeps the default dark theme, title and a mobile-friendly viewport", () => {
    expect(html).toMatch(/<html lang="en" data-theme="dark">/);
    expect(html).toContain("<title>TinyHarness Studio — 5K-Token Browser LLM Harness</title>");
    expect(html).toMatch(/width=device-width, initial-scale=1, interactive-widget=resizes-content, viewport-fit=cover/);
    expect(html.indexOf("<script>")).toBeLessThan(html.indexOf('name="viewport"'));
    expect(script).toContain(LOCALE_STORAGE_KEY);
  });

  it("restores light mode before first paint alongside the locale", () => {
    const documentElement = { dataset: { theme: "dark" }, lang: "", dir: "" };
    runInlineScript({ localStorage: { getItem: (key: string) => key === "tiny-harness.theme.v1" ? "light" : "he" } }, { documentElement });
    expect(documentElement).toEqual({ dataset: { theme: "light" }, lang: "he", dir: "rtl" });
  });

  it("sets lang and dir before first paint with the same rules as initialLocaleFrom", () => {
    const storedValues = [null, "ar", "ru", "xx"];
    const languageLists = [undefined, [], ["iw-IL"], ["fr-FR", "ru-RU"], ["AR_eg"], ["he"], ["de", "en-GB"]];
    for (const stored of storedValues) {
      for (const languages of languageLists) {
        const expected = initialLocaleFrom(stored, languages);
        expect(boot({ stored, languages }), `${stored} ${JSON.stringify(languages)}`).toEqual({
          lang: expected,
          dir: LOCALE_INFO[expected].dir,
        });
      }
    }
    expect(boot({ storageThrows: true, languages: ["he-IL"] })).toEqual({ lang: "he", dir: "rtl" });
    expect(boot({ languages: [], language: "ar-EG" })).toEqual({ lang: "ar", dir: "rtl" });
    expect(boot({ noNavigator: true })).toEqual({ lang: "en", dir: "ltr" });
    expect(boot({ stored: "toString" })).toEqual({ lang: "en", dir: "ltr" });
  });
});

// ---------------------------------------------------------------------------
// React binding (server-rendered: effects do not run)
// ---------------------------------------------------------------------------

describe("I18nProvider / useI18n", () => {
  function Probe(): ReactNode {
    const { t, fmt, dir, locale, rich } = useI18n();
    return createElement(
      "p",
      { dir, lang: locale },
      t("common.copy"),
      " | ",
      fmt.compact(1200),
      " | ",
      rich("errors.connect.hint.cors", { origin: createElement(Ltr, null, "http://localhost:5173") }),
    );
  }

  const capture = (initialLocale?: Locale): I18nContextValue => {
    let captured: I18nContextValue | null = null;
    function Capture(): null {
      captured = useI18n();
      return null;
    }
    renderToStaticMarkup(
      initialLocale ? createElement(I18nProvider, { initialLocale }, createElement(Capture)) : createElement(Capture),
    );
    if (!captured) throw new Error("context not captured");
    return captured;
  };

  it("works in English without a provider", () => {
    const html = renderToStaticMarkup(createElement(Probe));
    expect(html).toContain('<p dir="ltr" lang="en">Copy | 1.2K | ');
    expect(html).toContain('<bdi dir="ltr">http://localhost:5173</bdi>');
    const ctx = capture();
    expect(ctx.locale).toBe("en");
    expect(ctx.info).toBe(LOCALE_INFO.en);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(() => ctx.setLocale("he")).not.toThrow();
    } finally {
      warn.mockRestore();
    }
  });

  it("renders the initial locale with its direction", () => {
    const html = renderToStaticMarkup(createElement(I18nProvider, { initialLocale: "he" }, createElement(Probe)));
    expect(html).toContain('<p dir="rtl" lang="he">העתקה | ');
    expect(html).toContain('<bdi dir="ltr">http://localhost:5173</bdi>');
    expect(html).toContain("(CORS)");
    const ar = capture("ar");
    expect(ar.dir).toBe("rtl");
    expect(ar.t).toBe(createTranslator("ar"));
    expect(ar.fmt).toBe(createFormatters("ar"));
    expect(capture("ar").rich).toBe(ar.rich);
  });

  it("rich() replaces placeholders with nodes and formats numbers", () => {
    const ru = capture("ru");
    expect(ru.rich("common.copy")).toBe("Копировать");
    const tokens = renderToStaticMarkup(createElement("span", null, ru.rich("common.tokens", { count: 1234 })));
    expect(tokens).toMatch(/^<span>1\s234 токена<\/span>$/);
    const en = capture("en");
    const node = en.rich("toasts.model-ready", { model: createElement("b", null, "Gemma 2 2B"), duration: en.fmt.duration(41_000) });
    expect(renderToStaticMarkup(createElement("span", null, node))).toBe("<span><b>Gemma 2 2B</b> is ready · loaded in 41s</span>");
    const missing = en.rich("toasts.model-ready", { model: "X" });
    expect(renderToStaticMarkup(createElement("span", null, missing))).toBe("<span>X is ready · loaded in {duration}</span>");
    const plural = en.rich("notices.masking", { rounds: 1, tokens: createElement("i", null, "900") });
    expect(renderToStaticMarkup(createElement("span", null, plural))).toBe(
      "<span>Collapsed tool results from 1 earlier step to free ~<i>900</i> tokens</span>",
    );
  });

  it("isolates left-to-right and automatic-direction runs", () => {
    expect(renderToStaticMarkup(createElement(Ltr, { className: "model-id" }, "gemma-2-2b-it"))).toBe(
      '<bdi class="model-id" dir="ltr">gemma-2-2b-it</bdi>',
    );
    expect(renderToStaticMarkup(createElement(Auto, null, "שלום"))).toBe('<bdi dir="auto">שלום</bdi>');
    // A `dir` smuggled past the types still cannot override the isolate's direction.
    const sneaky = { dir: "rtl" } as Record<string, string>;
    expect(renderToStaticMarkup(createElement(Ltr, sneaky, "x"))).toBe('<bdi dir="ltr">x</bdi>');
  });
});

describe("catalog typing (checked by tsc via @ts-expect-error)", () => {
  it("prefixes every key", () => {
    expect(prefixed("errors.load.", { a: "A", "b-c": { one: "1", other: "n" } })).toEqual({
      "errors.load.a": "A",
      "errors.load.b-c": { one: "1", other: "n" },
    });
  });

  it("rejects missing or extra translation keys, missing codes and unknown message keys", () => {
    const en = { "x.a": "A", "x.b": "B" };
    // @ts-expect-error -- "x.b" is missing from ru
    defineMessages({ en, ru: { "x.a": "А" }, he: en, ar: en });
    // @ts-expect-error -- "x.c" is not an English key
    defineMessages({ en, ru: { "x.a": "А", "x.b": "Б", "x.c": "В" }, he: en, ar: en });
    const separate = { "x.a": "A", "x.b": "B", "x.extra": "E" };
    // @ts-expect-error -- extra keys are caught for non-literal objects too
    defineMessages({ en, ru: en, he: en, ar: separate });
    // @ts-expect-error -- LoadErrorCode "unknown" (and others) have no message
    prefixed("errors.load.", { network: "N" } satisfies CodeMessages<LoadErrorCode>);
    const t = createTranslator("en");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    // @ts-expect-error -- not a message key
    expect(t("common.nope")).toBe("common.nope");
    warn.mockRestore();
    const code = "out-of-memory" as string;
    // @ts-expect-error -- a plain string is not a key; narrow it with has() first
    expect(t(`errors.load.${code}`)).toMatch(/GPU memory/);
    const ok = defineMessages({ en, ru: en, he: { "x.a": "א", "x.b": { one: "ב", other: "{count} ב" } }, ar: en });
    expect(Object.keys(ok.he)).toEqual(["x.a", "x.b"]);
  });
});
