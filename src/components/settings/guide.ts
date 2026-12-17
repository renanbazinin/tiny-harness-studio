/**
 * The guide of Settings → Guide: docs/guide/<language>.md, the same files GitHub shows. Each
 * language is a chunk of its own that loads when the tab first opens in that language, so the
 * guides add nothing to the first load. A loaded text is kept for the life of the page. A chunk
 * that a newer deploy removed marks the page out of date (`importAppChunk`).
 *
 * test/guide.test.ts holds the files to the app: one per language, the same sections in each, a
 * model table that matches the model list, and button names as the interface writes them.
 */
import type { Locale } from "../../i18n";
import { importAppChunk } from "../../lib/appUpdate";

const loaders = import.meta.glob<string>("../../../docs/guide/*.md", { query: "?raw", import: "default" });

const texts = new Map<Locale, string>();
const pending = new Map<Locale, Promise<string>>();

/** The guide in `locale` when it is already loaded, else null. */
export function guideText(locale: Locale): string | null {
  return texts.get(locale) ?? null;
}

/** Load the guide in `locale` once (safe to call often; a failed load is tried again on the next call). */
export function loadGuide(locale: Locale): Promise<string> {
  const ready = texts.get(locale);
  if (ready !== undefined) return Promise.resolve(ready);
  let promise = pending.get(locale);
  if (!promise) {
    const loader = loaders[`../../../docs/guide/${locale}.md`];
    promise = (loader ? importAppChunk(loader) : Promise.reject(new Error(`No guide in "${locale}".`))).then(
      (text) => {
        texts.set(locale, text);
        pending.delete(locale);
        return text;
      },
      (error: unknown) => {
        pending.delete(locale);
        throw error;
      },
    );
    pending.set(locale, promise);
  }
  return promise;
}
