/**
 * Guarded browser access for the locale (localStorage, navigator.languages, <html lang dir>,
 * cross-tab "storage" events). Every function works without a DOM (tests, SSR) and never throws:
 * storage can be disabled or full, and sandboxed frames throw on `localStorage` access.
 *
 * The inline script in index.html applies the same rules before first paint; keep them in sync.
 */
import { LOCALE_INFO, LOCALE_STORAGE_KEY, initialLocaleFrom, isLocale, type Locale } from "./locales";

/** The part of `Storage` used here (injectable for tests). */
export type LocaleStorage = Pick<Storage, "getItem" | "setItem">;

/** `window.localStorage`, or null when unavailable or blocked. */
export function getLocaleStorage(): LocaleStorage | null {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** The saved locale, or null when nothing valid is stored. */
export function readStoredLocale(storage: LocaleStorage | null = getLocaleStorage()): Locale | null {
  try {
    const value = storage?.getItem(LOCALE_STORAGE_KEY);
    return isLocale(value) ? value : null;
  } catch {
    return null;
  }
}

/** Save the user's choice (ignored when storage is unavailable or full). */
export function writeStoredLocale(locale: Locale, storage: LocaleStorage | null = getLocaleStorage()): void {
  try {
    storage?.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Private mode / quota: the choice just won't survive a reload.
  }
}

/** The browser's preferred languages (`navigator.languages`, else `navigator.language`), or []. */
export function browserLanguages(): readonly string[] {
  try {
    if (typeof navigator === "undefined") return [];
    if (Array.isArray(navigator.languages) && navigator.languages.length > 0) return navigator.languages;
    return navigator.language ? [navigator.language] : [];
  } catch {
    return [];
  }
}

/** Saved locale, else the first supported browser language, else English. */
export function initialBrowserLocale(): Locale {
  return initialLocaleFrom(readStoredLocale(), browserLanguages());
}

/** Something with `lang` and `dir`, i.e. `document.documentElement` (a plain object in tests). */
export type LangDirTarget = { lang: string; dir: string };

/** Set `<html lang dir>` for `locale` (no-op without a DOM). */
export function applyLocaleToDocument(locale: Locale, target: LangDirTarget | null = documentElement()): void {
  if (!target) return;
  const { id, dir } = LOCALE_INFO[locale];
  if (target.lang !== id) target.lang = id;
  if (target.dir !== dir) target.dir = dir;
}

function documentElement(): LangDirTarget | null {
  try {
    return typeof document !== "undefined" ? document.documentElement : null;
  } catch {
    return null;
  }
}

/** The locale another tab saved, when `event` is a change of the locale key; else null. */
export function localeFromStorageEvent(event: { readonly key: string | null; readonly newValue: string | null }): Locale | null {
  return event.key === LOCALE_STORAGE_KEY && isLocale(event.newValue) ? event.newValue : null;
}

/**
 * Call `onChange` when another tab saves a different locale. Returns an unsubscribe function
 * (a no-op without `window`).
 */
export function subscribeToStoredLocale(onChange: (locale: Locale) => void): () => void {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return () => {};
  const handler = (event: StorageEvent): void => {
    const next = localeFromStorageEvent(event);
    if (next) onChange(next);
  };
  window.addEventListener("storage", handler);
  return () => window.removeEventListener("storage", handler);
}
