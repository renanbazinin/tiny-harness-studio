/**
 * Message registry: merges every namespace into one dictionary per locale.
 *
 * To add a namespace: create `./<name>.ts` exporting `defineMessages({ en, ru, he, ar })` with keys
 * that all start with `<name>.`, import it here and add it to {@link NAMESPACES}. That is the only
 * shared line to touch; `MessageKey` and `MESSAGES` pick it up automatically, and
 * test/i18n.test.ts checks every registered namespace (keys, plurals, placeholders, duplicates).
 */
import { SUPPORTED_LOCALES, type Locale } from "../locales";
import { app } from "./app";
import { chat } from "./chat";
import { common } from "./common";
import { composer } from "./composer";
import type { Catalog, CatalogKey, MessageValue } from "./define";
import { errors } from "./errors";
import { markdown } from "./markdown";
import { message } from "./message";
import { model } from "./model";
import { nerd } from "./nerd";
import { notices } from "./notices";
import { report } from "./report";
import { settings } from "./settings";
import { sidebar } from "./sidebar";
import { thinking } from "./thinking";
import { time } from "./time";
import { toasts } from "./toasts";
import { tools } from "./tools";
import { ui } from "./ui";
import { web } from "./web";

/**
 * Every namespace, by name. The name must equal the first segment of each of its keys.
 *
 * How the catalogs are split: ui = shared primitives; markdown = Markdown rendering; message,
 * thinking, tools = chat messages and the thinking panel; model, settings = the model UI and the
 * settings dialog; chat, composer, sidebar = the chat shell; report = the instant file reports of
 * the empty chat; nerd = Nerd Mode; web = approving a page the model asks to fetch. app, common,
 * errors, notices, time and toasts hold what several of these share.
 */
export const NAMESPACES = {
  app,
  chat,
  common,
  composer,
  errors,
  markdown,
  message,
  model,
  nerd,
  notices,
  report,
  settings,
  sidebar,
  thinking,
  time,
  toasts,
  tools,
  ui,
  web,
} as const satisfies Readonly<Record<string, Catalog>>;

/** Registered namespace names ("common", "errors", …). */
export type NamespaceName = keyof typeof NAMESPACES;

/** Every translatable key, e.g. "common.copy" | "errors.load.out-of-memory" | … */
export type MessageKey = { [N in NamespaceName]: CatalogKey<(typeof NAMESPACES)[N]> }[NamespaceName];

/** All messages of one locale. */
export type LocaleMessages = { readonly [K in MessageKey]: MessageValue };

function mergeNamespaces(namespaces: Readonly<Record<string, Catalog>>): Readonly<Record<Locale, Readonly<Record<string, MessageValue>>>> {
  const merged = {} as Record<Locale, Readonly<Record<string, MessageValue>>>;
  for (const locale of SUPPORTED_LOCALES) {
    const dict: Record<string, MessageValue> = {};
    for (const catalog of Object.values(namespaces)) Object.assign(dict, catalog[locale]);
    merged[locale] = Object.freeze(dict);
  }
  return Object.freeze(merged);
}

/** Every message, per locale (namespaces merged). */
export const MESSAGES = mergeNamespaces(NAMESPACES) as Readonly<Record<Locale, LocaleMessages>>;

/** A key and the namespaces that define it. */
export type DuplicateKey = { key: string; namespaces: string[] };

/**
 * Keys defined by more than one namespace (in any locale). The registry merges namespaces with
 * later ones winning, so a duplicate would silently replace a message; tests assert this is empty.
 */
export function findDuplicateKeys(namespaces: Readonly<Record<string, Catalog>> = NAMESPACES): DuplicateKey[] {
  const owners = new Map<string, Set<string>>();
  for (const [name, catalog] of Object.entries(namespaces)) {
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of Object.keys(catalog[locale])) {
        let set = owners.get(key);
        if (!set) {
          set = new Set();
          owners.set(key, set);
        }
        set.add(name);
      }
    }
  }
  const duplicates: DuplicateKey[] = [];
  for (const [key, set] of owners) {
    if (set.size > 1) duplicates.push({ key, namespaces: [...set].sort() });
  }
  return duplicates.sort((a, b) => a.key.localeCompare(b.key));
}

/** Keys that do not start with `<namespace name>.`, as "<namespace>: <key>" (tests assert empty). */
export function findMisplacedKeys(namespaces: Readonly<Record<string, Catalog>> = NAMESPACES): string[] {
  const misplaced: string[] = [];
  for (const [name, catalog] of Object.entries(namespaces)) {
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of Object.keys(catalog[locale])) {
        if (!key.startsWith(`${name}.`)) misplaced.push(`${name}: ${key}`);
      }
    }
  }
  return [...new Set(misplaced)].sort();
}
