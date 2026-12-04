/**
 * Lazy chunk: KaTeX and its stylesheet (imported here, not from index.html or public/, so Vite
 * rewrites the font URLs for any base path). Output is cached per formula; options follow the
 * critique (render#4): no throwing, no strict-mode warnings (Hebrew letters in math would log one
 * per render), no trusted commands, bounded macro expansion.
 */
import katex from "katex";
import "katex/dist/katex.min.css";
import { Lru } from "./lru";

const cache = new Lru<string, string>(500, 1_000_000);

/** KaTeX HTML for `tex` (cached). Errors are rendered inline by KaTeX, never thrown. */
export function renderTex(tex: string, display: boolean): string {
  const key = `${display ? "D" : "I"}${tex}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  let html: string;
  try {
    html = katex.renderToString(tex, {
      displayMode: display,
      throwOnError: false,
      strict: "ignore",
      trust: false,
      maxExpand: 1000,
      output: "htmlAndMathml",
    });
  } catch {
    html = "";
  }
  cache.set(key, html, tex.length);
  return html;
}

export type KatexModule = { renderTex: typeof renderTex };
