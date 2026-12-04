/**
 * Supported UI languages. Hebrew and Arabic are right-to-left.
 *
 * Arabic uses Latin digits in formatted numbers (`ar-u-nu-latn`): the UI is full of
 * technical figures next to Latin model names ("Qwen 3.5 2B · 1.4 GB · 38 tok/s"), and
 * mixing digit systems on one line reads worse than consistent Western digits.
 */
export type Locale = "en" | "ru" | "he" | "ar";

export type TextDirection = "ltr" | "rtl";

export type LocaleInfo = {
  id: Locale;
  /** Name in its own language, for the language menu. */
  nativeName: string;
  englishName: string;
  dir: TextDirection;
  /** BCP 47 tag handed to Intl APIs. */
  intl: string;
};

export const SUPPORTED_LOCALES: readonly Locale[] = ["en", "ru", "he", "ar"];

export const DEFAULT_LOCALE: Locale = "en";

export const LOCALE_INFO: Record<Locale, LocaleInfo> = {
  en: { id: "en", nativeName: "English", englishName: "English", dir: "ltr", intl: "en" },
  ru: { id: "ru", nativeName: "Русский", englishName: "Russian", dir: "ltr", intl: "ru" },
  he: { id: "he", nativeName: "עברית", englishName: "Hebrew", dir: "rtl", intl: "he" },
  ar: { id: "ar", nativeName: "العربية", englishName: "Arabic", dir: "rtl", intl: "ar-u-nu-latn" },
};

/** localStorage key holding the chosen Locale. index.html reads it before first paint. */
export const LOCALE_STORAGE_KEY = "tiny-harness.locale.v1";

/** True for a supported locale id ("en" | "ru" | "he" | "ar"). */
export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

/** Map a BCP 47 tag ("he-IL", "iw", "ar-EG", "ru-RU", "en-GB") to a supported Locale. */
export function matchLocale(tag: string | null | undefined): Locale | null {
  if (!tag) return null;
  const primary = tag.trim().toLowerCase().split(/[-_]/)[0] ?? "";
  if (primary === "iw") return "he";
  return isLocale(primary) ? primary : null;
}

/** First supported language in the browser's preference list, else English. */
export function detectLocale(preferred: readonly string[] | null | undefined): Locale {
  for (const tag of preferred ?? []) {
    const match = matchLocale(tag);
    if (match) return match;
  }
  return DEFAULT_LOCALE;
}

/** "rtl" for Hebrew and Arabic, else "ltr". */
export function localeDirection(locale: Locale): TextDirection {
  return LOCALE_INFO[locale].dir;
}

/**
 * Startup locale: the saved choice when it is valid, else the first supported browser language,
 * else English. Pure (the caller reads storage and `navigator.languages`); the inline script in
 * index.html applies the same rules before first paint.
 */
export function initialLocaleFrom(
  stored: string | null | undefined,
  preferred: readonly string[] | null | undefined,
): Locale {
  return isLocale(stored) ? stored : detectLocale(preferred);
}
