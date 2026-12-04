/**
 * The Markdown fixtures, loaded through Vite (`import.meta.glob`, as the `?md-fixtures` dev page
 * does), so the tests need no Node APIs.
 */
const files = import.meta.glob<string>("./*.md", { query: "?raw", import: "default", eager: true });

export type MarkdownFixture = { file: string; text: string };

/** Every fixture (file name and text), sorted by file name. */
export const MARKDOWN_FIXTURES: readonly MarkdownFixture[] = Object.entries(files)
  .map(([path, text]) => ({ file: path.slice(path.lastIndexOf("/") + 1), text }))
  .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));

/** The text of one fixture (throws for an unknown file name). */
export function fixtureText(file: string): string {
  const found = MARKDOWN_FIXTURES.find((fixture) => fixture.file === file);
  if (!found) throw new Error(`Unknown Markdown fixture: ${file}`);
  return found.text;
}

/** The file names the fixtures cite. */
export const FIXTURE_FILE_NAMES: readonly string[] = [
  "prod-outage.log",
  "architecture-handbook.md",
  "sales-2026.csv",
  "tiny-note.txt",
  "Q3 report.csv",
  "__init__.py",
  "דוח-רבעוני.csv",
];
