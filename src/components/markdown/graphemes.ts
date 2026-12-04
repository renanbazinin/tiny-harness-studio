/**
 * Grapheme-safe truncation for Markdown chips. The implementation lives in src/lib/graphemes.ts so
 * pure state code (chat titles) can share it without importing UI modules.
 */
export { graphemesOf, truncateGraphemes } from "../../lib/graphemes";
