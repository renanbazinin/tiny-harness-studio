/**
 * Fence languages → highlight.js grammars (critique render MISSING IDEA 9). This map lives in the
 * main chunk so the pipeline can decide whether to load the highlighter at all; the grammars
 * themselves are in the lazy `highlight.ts` chunk. `plaintext` means "known, nothing to colour".
 */

/** Grammars registered by the lazy highlighter. */
export const HIGHLIGHT_LANGUAGES = [
  "bash",
  "c",
  "cpp",
  "csharp",
  "css",
  "diff",
  "go",
  "java",
  "javascript",
  "json",
  "markdown",
  "plaintext",
  "python",
  "rust",
  "sql",
  "typescript",
  "xml",
  "yaml",
] as const;

export type HighlightLanguage = (typeof HIGHLIGHT_LANGUAGES)[number];

const ALIASES: Readonly<Record<string, HighlightLanguage>> = {
  bash: "bash",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  console: "bash",
  shellsession: "bash",
  terminal: "bash",
  ksh: "bash",
  c: "c",
  h: "c",
  cpp: "cpp",
  "c++": "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  hh: "cpp",
  hxx: "cpp",
  csharp: "csharp",
  "c#": "csharp",
  cs: "csharp",
  css: "css",
  scss: "css",
  less: "css",
  diff: "diff",
  patch: "diff",
  go: "go",
  golang: "go",
  java: "java",
  javascript: "javascript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  node: "javascript",
  json: "json",
  json5: "json",
  jsonc: "json",
  jsonl: "json",
  ndjson: "json",
  geojson: "json",
  markdown: "markdown",
  md: "markdown",
  mdx: "markdown",
  plaintext: "plaintext",
  text: "plaintext",
  txt: "plaintext",
  plain: "plaintext",
  log: "plaintext",
  csv: "plaintext",
  tsv: "plaintext",
  ps1: "plaintext",
  powershell: "plaintext",
  pwsh: "plaintext",
  bat: "plaintext",
  cmd: "plaintext",
  python: "python",
  py: "python",
  py3: "python",
  python3: "python",
  ipython: "python",
  rust: "rust",
  rs: "rust",
  sql: "sql",
  mysql: "sql",
  postgres: "sql",
  postgresql: "sql",
  psql: "sql",
  sqlite: "sql",
  plsql: "sql",
  tsql: "sql",
  typescript: "typescript",
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  xml: "xml",
  html: "xml",
  htm: "xml",
  xhtml: "xml",
  svg: "xml",
  vue: "xml",
  svelte: "xml",
  yaml: "yaml",
  yml: "yaml",
};

/** The grammar for a fence language (alias-aware, case-insensitive), or null when unknown. */
export function resolveLanguage(language: string | null | undefined): HighlightLanguage | null {
  if (!language) return null;
  const key = language.trim().toLowerCase();
  if (!key) return null;
  return Object.prototype.hasOwnProperty.call(ALIASES, key) ? ALIASES[key]! : null;
}

/** True when the fence language has a grammar with something to colour. */
export function isHighlightable(language: string | null | undefined): boolean {
  const resolved = resolveLanguage(language);
  return resolved !== null && resolved !== "plaintext";
}
