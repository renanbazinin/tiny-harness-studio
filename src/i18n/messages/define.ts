/**
 * Building blocks for message catalogs.
 *
 * A namespace file (`common.ts`, `errors.ts`, …) exports one `defineMessages({ en, ru, he, ar })`.
 * English is the source of truth: ru / he / ar must have exactly the same keys (a missing or an
 * extra key is a compile error), while each value may independently be a plain string or a
 * plural message.
 *
 * Key conventions: `<namespace>.<camelCaseName>`, dots for grouping
 * (`common.finish.length`), and codes copied verbatim when a key is built from a code union
 * (`errors.load.out-of-memory`, `toasts.model-ready`). Every key starts with its namespace name,
 * so two namespaces can never collide by accident.
 */
import type { Locale } from "../locales";

/** CLDR plural categories, as returned by `Intl.PluralRules#select`. */
export type PluralCategory = "zero" | "one" | "two" | "few" | "many" | "other";

/**
 * A message whose wording depends on a number. The form is chosen with `Intl.PluralRules` for the
 * active locale from `vars[by]` (default `vars.count`); a form the message does not define falls
 * back to `other`.
 *
 * Categories each language actually uses: en one/other · ru one/few/many/other ·
 * he one/two/other · ar zero/one/two/few/many/other. Russian "one" also covers 21, 31, 101…, so
 * Russian forms must keep the number placeholder. Forms other than `other` may leave out the
 * selector placeholder when the wording already says the number ("טוקן אחד", "رمزان").
 */
export type PluralMessage = {
  /** Variable that selects the form. Default: "count". */
  readonly by?: string;
  readonly zero?: string;
  readonly one?: string;
  readonly two?: string;
  readonly few?: string;
  readonly many?: string;
  readonly other: string;
};

/** A message: plain text with optional `{name}` placeholders, or a plural message. */
export type MessageValue = string | PluralMessage;

/** Flat key → message map for one locale. */
export type MessageDict = { readonly [key: string]: MessageValue };

/** Exactly the keys of `En`; each value may be a string or a plural message. */
export type Translations<En> = { readonly [K in keyof En]: MessageValue };

/** Keys of `T` that `En` lacks, typed `never`, so an extra translation key fails to typecheck. */
export type NoExtraKeys<En, T> = { readonly [K in Exclude<keyof T, keyof En>]: never };

/** One namespace: a dictionary per supported locale, all with the keys `K`. */
export type Catalog<K extends string = string> = {
  readonly [L in Locale]: { readonly [P in K]: MessageValue };
};

/** Union of the message keys of a catalog. */
export type CatalogKey<C extends Catalog> = keyof C["en"] & string;

/**
 * Declare a namespace in all four languages.
 *
 * ```ts
 * export const common = defineMessages({
 *   en: { "common.copy": "Copy", "common.tokens": { one: "{count} token", other: "{count} tokens" } },
 *   ru: { "common.copy": "Копировать", "common.tokens": { one: "{count} токен", few: "{count} токена", many: "{count} токенов", other: "{count} токена" } },
 *   he: { … }, ar: { … },
 * });
 * ```
 *
 * A key missing from ru / he / ar, or one that English does not have, is a type error (also when
 * the locale objects are declared as separate constants).
 */
export function defineMessages<
  const En extends MessageDict,
  Ru extends Translations<En>,
  He extends Translations<En>,
  Ar extends Translations<En>,
>(catalog: {
  readonly en: En;
  readonly ru: Ru & NoExtraKeys<En, Ru>;
  readonly he: He & NoExtraKeys<En, He>;
  readonly ar: Ar & NoExtraKeys<En, Ar>;
}): Catalog<keyof En & string> {
  return catalog as unknown as Catalog<keyof En & string>;
}

/** `M` with every key prefixed by `P` (template-literal key remapping). */
export type Prefixed<P extends string, M> = { readonly [K in keyof M & string as `${P}${K}`]: M[K] };

/** Exactly one message per code of the union `C`, for `satisfies` (see {@link prefixed}). */
export type CodeMessages<C extends string> = { readonly [K in C]: MessageValue };

/**
 * Prefix every key of `map`. Combined with `satisfies CodeMessages<Code>` it makes an exhaustive,
 * typed code map, so adding a code to the union without a message fails to typecheck:
 *
 * ```ts
 * ...prefixed("errors.load.", {
 *   "webgpu-unsupported": "…",
 *   // …one entry per LoadErrorCode
 * } satisfies CodeMessages<LoadErrorCode>),
 * ```
 *
 * The result has the keys `errors.load.webgpu-unsupported`, …, so the UI can call
 * ``t(`errors.load.${code}`)`` with `code: LoadErrorCode` and no cast.
 */
export function prefixed<const P extends string, const M extends MessageDict>(prefix: P, map: M): Prefixed<P, M> {
  const out: Record<string, MessageValue> = {};
  for (const key of Object.keys(map)) {
    const value = map[key];
    if (value !== undefined) out[`${prefix}${key}`] = value;
  }
  return out as Prefixed<P, M>;
}
