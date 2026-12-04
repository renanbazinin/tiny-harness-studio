/**
 * React binding for i18n: <I18nProvider> holds the active locale, keeps <html lang dir> in sync,
 * persists the user's choice and follows other tabs; `useI18n()` gives components
 * `{ locale, info, dir, setLocale, t, fmt, rich }`.
 *
 * ```tsx
 * const { t, fmt, rich } = useI18n();
 * <span>{t("common.tokens", { count: 245 })}</span>
 * <span>{fmt.duration(metrics.thinkingMs)}</span>
 * <p>{rich("errors.connect.hint.cors", { origin: <Ltr><code>{location.origin}</code></Ltr> })}</p>
 * ```
 */
import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type HTMLAttributes,
  type ReactElement,
  type ReactNode,
} from "react";
import { applyLocaleToDocument, initialBrowserLocale, subscribeToStoredLocale, writeStoredLocale } from "./browser";
import { createFormatters, type Formatters } from "./format";
import { DEFAULT_LOCALE, LOCALE_INFO, isLocale, type Locale, type LocaleInfo, type TextDirection } from "./locales";
import type { MessageKey } from "./messages";
import { createTranslator, formatVarNumber, splitTemplate, type Translator } from "./translate";

/** Nodes for `rich()` placeholders: elements, strings, or numbers (formatted for the locale). */
export type RichNodes = Readonly<Record<string, ReactNode>>;

/**
 * Like `t`, but placeholders are replaced with React nodes (each wrapped in a keyed fragment).
 * Plural forms are picked from numeric nodes, as in `t`. Returns the plain string when the
 * message has no placeholders; placeholders without a node stay as written.
 */
export type RichTranslate = (key: MessageKey, nodes?: RichNodes) => ReactNode;

/** What `useI18n()` returns. Stable per locale: `t`, `fmt` and `rich` are cached per locale. */
export type I18nContextValue = {
  readonly locale: Locale;
  readonly info: LocaleInfo;
  readonly dir: TextDirection;
  /** Switch language: re-renders, saves the choice and updates <html lang dir>. */
  readonly setLocale: (locale: Locale) => void;
  readonly t: Translator;
  readonly fmt: Formatters;
  readonly rich: RichTranslate;
};

function createRich(locale: Locale, t: Translator): RichTranslate {
  return (key, nodes) => {
    const template = t.template(key, nodes);
    const parts = splitTemplate(template);
    if (parts.every((part) => typeof part === "string")) return template;
    const children = parts.map((part, index) => {
      if (typeof part === "string") return part;
      const node = nodes && Object.prototype.hasOwnProperty.call(nodes, part.name) ? nodes[part.name] : undefined;
      if (node === undefined || node === null) return `{${part.name}}`;
      const content = typeof node === "number" ? formatVarNumber(node, locale) : node;
      return <Fragment key={`${part.name}:${index}`}>{content}</Fragment>;
    });
    return <>{children}</>;
  };
}

const richCache = new Map<Locale, RichTranslate>();

function richFor(locale: Locale): RichTranslate {
  let rich = richCache.get(locale);
  if (!rich) {
    rich = createRich(locale, createTranslator(locale));
    richCache.set(locale, rich);
  }
  return rich;
}

function buildValue(locale: Locale, setLocale: (locale: Locale) => void): I18nContextValue {
  const info = LOCALE_INFO[locale];
  return {
    locale,
    info,
    dir: info.dir,
    setLocale,
    t: createTranslator(locale),
    fmt: createFormatters(locale),
    rich: richFor(locale),
  };
}

function setLocaleOutsideProvider(): void {
  if (import.meta.env?.DEV) console.warn("[i18n] setLocale() was called outside <I18nProvider>; ignoring.");
}

/** English, read-only: what `useI18n()` returns outside a provider (tests, isolated renders). */
const FALLBACK_VALUE = buildValue(DEFAULT_LOCALE, setLocaleOutsideProvider);

const I18nContext = createContext<I18nContextValue>(FALLBACK_VALUE);

/** Props of {@link I18nProvider}. */
export type I18nProviderProps = {
  children?: ReactNode;
  /**
   * Start in this locale instead of the saved choice / browser languages (tests, previews).
   * Only read on mount.
   */
  initialLocale?: Locale;
};

/**
 * Provides the active locale. Initial value: `initialLocale`, else the saved choice
 * (localStorage `tiny-harness.locale.v1`), else the first supported `navigator.languages` entry,
 * else English. Wrap the whole app once (src/main.tsx).
 */
export function I18nProvider({ children, initialLocale }: I18nProviderProps): ReactElement {
  const [locale, setLocaleState] = useState<Locale>(() =>
    initialLocale !== undefined && isLocale(initialLocale) ? initialLocale : initialBrowserLocale(),
  );

  const setLocale = useCallback((next: Locale) => {
    if (!isLocale(next)) return;
    setLocaleState(next);
    writeStoredLocale(next);
  }, []);

  useEffect(() => {
    applyLocaleToDocument(locale);
  }, [locale]);

  useEffect(() => subscribeToStoredLocale(setLocaleState), []);

  const value = useMemo(() => buildValue(locale, setLocale), [locale, setLocale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/** The active i18n context; outside a provider, a working English one (never throws). */
export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

/** Props of {@link Ltr} / {@link Auto}: any element attribute except `dir`. */
export type BidiProps = Omit<HTMLAttributes<HTMLElement>, "dir"> & { children?: ReactNode };

/**
 * Isolated left-to-right run for model ids, URLs, file names, commands, numbers with units next
 * to Latin text: `<Ltr>{modelId}</Ltr>` renders `<bdi dir="ltr">`.
 */
export function Ltr({ children, ...rest }: BidiProps): ReactElement {
  return (
    <bdi {...rest} dir="ltr">
      {children}
    </bdi>
  );
}

/**
 * Isolated run whose direction follows its own first strong letter, for user or model text
 * embedded in UI strings (chat titles, file names typed by people): renders `<bdi dir="auto">`.
 */
export function Auto({ children, ...rest }: BidiProps): ReactElement {
  return (
    <bdi {...rest} dir="auto">
      {children}
    </bdi>
  );
}
