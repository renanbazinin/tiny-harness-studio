/**
 * Lazy chunk: highlight.js core with the curated grammars (critique render MISSING IDEA 9). Only
 * `highlightCode` output may be inserted as HTML; it is produced by highlight.js, which escapes the
 * code. `ignoreIllegals` is on and `highlightAuto` is never used.
 */
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import plaintext from "highlight.js/lib/languages/plaintext";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import { resolveLanguage } from "./languages";
import { Lru } from "./lru";

const GRAMMARS = { bash, c, cpp, csharp, css, diff, go, java, javascript, json, markdown, plaintext, python, rust, sql, typescript, xml, yaml };
for (const [name, grammar] of Object.entries(GRAMMARS)) {
  if (!hljs.getLanguage(name)) hljs.registerLanguage(name, grammar);
}

/** Code longer than this is shown without colours. */
export const MAX_HIGHLIGHT_CHARS = 20_000;

const cache = new Lru<string, string>(400, 2_000_000);

/**
 * Highlighted HTML for `code` in `language` (alias-aware), or null when the language is unknown,
 * plain text, or the code is too long.
 */
export function highlightCode(code: string, language: string | null | undefined): string | null {
  const resolved = resolveLanguage(language);
  if (!resolved || resolved === "plaintext" || code.length > MAX_HIGHLIGHT_CHARS) return null;
  const key = `${resolved}\u0000${code}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  try {
    const html = hljs.highlight(code, { language: resolved, ignoreIllegals: true }).value;
    cache.set(key, html, code.length);
    return html;
  } catch {
    return null;
  }
}

export type HighlightModule = { highlightCode: typeof highlightCode };
