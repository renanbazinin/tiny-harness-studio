/**
 * Pure translation (no React): message lookup with English fallback, CLDR plural selection and
 * `{name}` interpolation with locale-formatted numbers.
 *
 * ```ts
 * const t = createTranslator("ru");
 * t("common.tokens", { count: 1234 });          // "1 234 токена"
 * t(`errors.load.${code}`);                      // code: LoadErrorCode, no cast needed
 * t(`notices.${step.code}`, step.params);        // plural picked by the message's `by` variable
 * ```
 */
import { DEFAULT_LOCALE, LOCALE_INFO, isLocale, type Locale } from "./locales";
import { MESSAGES, type MessageKey } from "./messages";
import type { MessageValue, PluralCategory } from "./messages/define";

export type { MessageKey } from "./messages";

/** A value for a `{name}` placeholder. `null` / `undefined` leave the placeholder as written. */
export type TranslateValue = string | number | null | undefined;

/** Placeholder values for `t`, by placeholder name. */
export type TranslateVars = Readonly<Record<string, TranslateValue>>;

/**
 * `t(key, vars?)`: the message for `key` in the translator's locale, falling back to English,
 * then to the key itself. Numbers in `vars` are formatted for the locale (ru "1 234", ar Latin
 * digits, NaN → "—"); pass identifiers such as ports, years or HTTP codes as strings.
 */
export type Translator = {
  (key: MessageKey, vars?: TranslateVars): string;
  readonly locale: Locale;
  /** True when `key` is a known message key (type guard for keys built at runtime). */
  has(key: string): key is MessageKey;
  /**
   * The message after locale fallback and plural selection, before interpolation (placeholders
   * still in place). Used by `rich()`; plural selection reads numbers from `vars`.
   */
  template(key: MessageKey, vars?: Readonly<Record<string, unknown>>): string;
};

/** Piece of a message template: literal text, or a placeholder to fill. */
export type TemplatePart = string | { readonly name: string };

const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

const englishMessages: Readonly<Record<string, MessageValue | undefined>> = MESSAGES.en;

/** True when `key` is a message key (all locales share English's keys). */
export function has(key: string): key is MessageKey {
  return typeof key === "string" && Object.prototype.hasOwnProperty.call(englishMessages, key);
}

function ownValue<T>(record: Readonly<Record<string, T>> | undefined, name: string): T | undefined {
  return record && Object.prototype.hasOwnProperty.call(record, name) ? record[name] : undefined;
}

const warned = new Set<string>();

function isDev(): boolean {
  try {
    return Boolean(import.meta.env?.DEV);
  } catch {
    return false;
  }
}

function warnMissing(locale: Locale, key: string, fellBackTo: string): void {
  if (!isDev()) return;
  const id = `${locale}\u0000${key}`;
  if (warned.has(id)) return;
  warned.add(id);
  console.warn(`[i18n] Missing message "${key}" for "${locale}"; using ${fellBackTo}.`);
}

const pluralRules = new Map<Locale, Intl.PluralRules>();

function pluralRulesFor(locale: Locale): Intl.PluralRules {
  let rules = pluralRules.get(locale);
  if (!rules) {
    rules = new Intl.PluralRules(LOCALE_INFO[locale].intl);
    pluralRules.set(locale, rules);
  }
  return rules;
}

function toCount(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

/**
 * The text of `message` for `locale`: a string as-is, or the plural form chosen by
 * `vars[message.by ?? "count"]` (falling back to `other` when the number is missing or the
 * locale's category has no form).
 */
export function selectMessage(message: MessageValue, locale: Locale, vars?: Readonly<Record<string, unknown>>): string {
  if (typeof message === "string") return message;
  const count = toCount(ownValue(vars, message.by ?? "count"));
  if (count === undefined) return message.other;
  const category: PluralCategory = pluralRulesFor(locale).select(count);
  return message[category] ?? message.other;
}

const numberFormats = new Map<Locale, Intl.NumberFormat>();

/** A number as `t` prints it in `locale` (grouping, locale digits; NaN → "—"). */
export function formatVarNumber(value: number, locale: Locale): string {
  if (Number.isNaN(value)) return "—";
  let nf = numberFormats.get(locale);
  if (!nf) {
    nf = new Intl.NumberFormat(LOCALE_INFO[locale].intl);
    numberFormats.set(locale, nf);
  }
  return nf.format(value);
}

/** Replace `{name}` placeholders. Missing / null values and unknown names stay as written. */
export function interpolate(template: string, vars: TranslateVars | undefined, locale: Locale): string {
  if (!vars || template.indexOf("{") === -1) return template;
  return template.replace(PLACEHOLDER, (match, name: string) => {
    const value = ownValue(vars, name);
    if (value === undefined || value === null) return match;
    return typeof value === "number" ? formatVarNumber(value, locale) : String(value);
  });
}

const splitCache = new Map<string, readonly TemplatePart[]>();

/** "Run {cmd} now" → ["Run ", { name: "cmd" }, " now"] (cached per template). */
export function splitTemplate(template: string): readonly TemplatePart[] {
  const cached = splitCache.get(template);
  if (cached) return cached;
  const parts: TemplatePart[] = [];
  let last = 0;
  for (const match of template.matchAll(PLACEHOLDER)) {
    const index = match.index ?? 0;
    if (index > last) parts.push(template.slice(last, index));
    parts.push({ name: match[1] ?? "" });
    last = index + match[0].length;
  }
  if (last < template.length) parts.push(template.slice(last));
  const frozen = Object.freeze(parts);
  if (splitCache.size < 2000) splitCache.set(template, frozen);
  return frozen;
}

/** Messages per locale; locales or keys may be missing (lookups fall back to English, then the key). */
export type MessageTable = Readonly<Partial<Record<Locale, Readonly<Record<string, MessageValue | undefined>>>>>;

/**
 * An uncached translator over an explicit message table (tests, previews). Lookup order: the
 * locale's message, then English (a dev-only warning, once per key), then the key itself.
 * Prefer {@link createTranslator} in app code.
 */
export function createTranslatorFor(locale: Locale, table: MessageTable): Translator {
  const id: Locale = isLocale(locale) ? locale : DEFAULT_LOCALE;
  const own = table[id] ?? {};
  const english = table.en ?? {};

  const lookup = (key: string): MessageValue | undefined => {
    const local = ownValue(own, key);
    if (local !== undefined) return local;
    const fallback = ownValue(english, key);
    if (fallback !== undefined) {
      warnMissing(id, key, "English");
      return fallback;
    }
    warnMissing(id, key, "the key");
    return undefined;
  };

  const hasKey = (key: string): key is MessageKey =>
    typeof key === "string" &&
    (Object.prototype.hasOwnProperty.call(english, key) || Object.prototype.hasOwnProperty.call(own, key));

  const template = (key: MessageKey, vars?: Readonly<Record<string, unknown>>): string => {
    const message = lookup(key);
    return message === undefined ? key : selectMessage(message, id, vars);
  };

  const t = (key: MessageKey, vars?: TranslateVars): string => interpolate(template(key, vars), vars, id);

  return Object.freeze(Object.assign(t, { locale: id, has: hasKey, template }));
}

const translators = new Map<Locale, Translator>();

/**
 * The app translator for `locale`, over every registered namespace. Cached: the same function
 * object per locale, so it is safe in React dependency lists. An unsupported locale falls back
 * to English.
 */
export function createTranslator(locale: Locale): Translator {
  const id: Locale = isLocale(locale) ? locale : DEFAULT_LOCALE;
  let translator = translators.get(id);
  if (!translator) {
    translator = createTranslatorFor(id, MESSAGES);
    translators.set(id, translator);
  }
  return translator;
}
