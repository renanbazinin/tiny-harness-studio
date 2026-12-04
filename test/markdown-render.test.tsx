/**
 * Markdown rendered on the server (spec §7, critique render MISSING IDEA 2): GFM structures,
 * footnote ids per message, every citation form, direction attributes, link / image / raw HTML
 * safety, the lazy extras (after `preloadMarkdownExtras()`), the compact variant and the size cap.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import { CodeBlock } from "../src/components/markdown/CodeBlock";
import { Markdown, expandMarkdown, preloadMarkdownExtras, type MarkdownProps } from "../src/components/markdown/Markdown";
import { MarkdownWithCitations } from "../src/components/MarkdownWithCitations";
import { cellAlignClass } from "../src/components/markdown/plugins";
import type { CitationReport } from "../src/harness/types";
import { I18nProvider } from "../src/i18n/I18nProvider";
import type { Locale } from "../src/i18n/locales";
import { fixtureText, MARKDOWN_FIXTURES } from "./fixtures/markdown";

const KNOWN = ["app.log", "data.csv", "__init__.py", "דוח.csv", "Q3 report.csv", "prod-outage.log", "architecture-handbook.md", "sales-2026.csv"];
const noop = (): void => undefined;

function render(text: string, props: Partial<MarkdownProps> = {}, locale: Locale = "en"): string {
  return renderToStaticMarkup(
    <I18nProvider initialLocale={locale}>
      <Markdown text={text} {...props} />
    </I18nProvider>,
  );
}

function withChips(text: string, props: Partial<MarkdownProps> = {}): string {
  return render(text, { knownFileNames: KNOWN, onJumpToCitation: noop, ...props });
}

function count(html: string, needle: string): number {
  return html.split(needle).length - 1;
}

/** Labels of the citation chips in render order. */
function chipLabels(html: string): string[] {
  return [...html.matchAll(/<bdi dir="ltr" class="md-cite__label">([^<]*)<\/bdi>/g)].map((m) => m[1]!);
}

function fixture(name: string): string {
  return fixtureText(name).replace(/\s+$/, "");
}

beforeAll(async () => {
  await preloadMarkdownExtras();
});

describe("GFM structures", () => {
  it("renders a table with an escaped pipe in a code cell and --: alignment", () => {
    const html = render("| Shape | Count |\n| --- | ---: |\n| `db: connect \\| retry` | **24** |");
    expect(html).toContain('<div class="md-table-wrap" role="region" aria-label="Table" tabindex="0" dir="ltr">');
    expect(html).toContain('<code class="md-icode" dir="ltr">db: connect | retry</code>');
    expect(html).toContain('<th dir="auto" class="md-align-end">Count</th>');
    expect(html).toContain('<td class="md-align-end"><strong>24</strong></td>');
    expect(html).not.toContain("align=");
  });

  it("repairs a table written right after text with a short delimiter row", () => {
    const html = render("Summary:\n| Name | Owner | Status |\n|---|---|\n| flag | ops | on |");
    expect(html).toContain("<p dir=\"auto\">Summary:</p>");
    expect(html.match(/<th[ >]/g)).toHaveLength(3);
    expect(html).toContain('<td dir="auto">on</td>');
  });

  it("puts a <br> written in a table cell on its own line, and drops one on its own line", () => {
    const html = render("| a | b |\n|---|---|\n| paused<br>since 14:10 | x |\n\nline one<br/>line two\n\n<br>\n\nafter");
    expect(html).toContain("paused<br/>");
    expect(html).toContain("line one<br/>");
    expect(html).not.toContain("&lt;br");
    expect(html).toContain('<p dir="auto">after</p>');
  });

  it("renders nested ordered / bullet lists with a fence inside an item", () => {
    const html = render("1. Step\n\n   ```js\n   const a = 1;\n   ```\n2. Next\n   - nested\n     - deeper");
    expect(html).toMatch(/<ol dir="ltr">[\s\S]*<li>[\s\S]*<div class="md-codeblock" dir="ltr" data-language="js">[\s\S]*<\/li>/);
    expect(count(html, "<ul")).toBe(2);
    expect(html).toContain("deeper");
  });

  it("renders task lists as disabled, labelled checkboxes", () => {
    const html = render("- [x] Cap the pool\n- [ ] Add the alert");
    expect(html).toContain('class="contains-task-list"');
    expect(count(html, 'type="checkbox"')).toBe(2);
    expect(count(html, 'disabled=""')).toBe(2);
    expect(html).toContain('aria-label="Done" checked=""');
    expect(html).toContain('aria-label="Not done"');
  });

  it("accepts 1) lists, h1-h6 and nested blockquotes", () => {
    const html = render("# A\n## B\n### C\n#### D\n##### E\n###### F\n\n1) one\n2) two\n\n> quote\n>\n> > nested");
    for (let level = 1; level <= 6; level++) expect(html).toContain(`<h${level} dir="auto">`);
    expect(html).toMatch(/<ol dir="ltr">\s*<li>one<\/li>\s*<li>two<\/li>\s*<\/ol>/);
    expect(count(html, '<blockquote dir="ltr">')).toBe(2);
  });

  it("prefixes footnote ids per message", () => {
    const text = "Limit[^1] and deploy[^d].\n\n[^1]: Handbook.\n[^d]: Deploy note.";
    const a = render(text, { idPrefix: "msg-a-" });
    const b = render(text, { idPrefix: "msg-b-" });
    for (const [html, p] of [
      [a, "msg-a-"],
      [b, "msg-b-"],
    ] as const) {
      expect(html).toContain(`id="${p}fnref-1"`);
      expect(html).toContain(`href="#${p}fn-1"`);
      expect(html).toContain(`id="${p}fn-d"`);
      expect(html).toContain(`id="${p}footnote-label"`);
      expect(html).toContain(`aria-describedby="${p}footnote-label"`);
      expect(html).toContain(`href="#${p}fnref-d"`);
      expect(html).not.toContain("user-content-");
    }
    expect(a).toContain('<h2 class="md-footnotes__label" id="msg-a-footnote-label" dir="auto">Footnotes</h2>');
    expect(a).toContain('aria-label="Back to reference 1"');
  });

  it("translates footnote and table labels", () => {
    const html = render("x[^1]\n\n[^1]: y\n\n| a |\n|---|\n| b |", {}, "he");
    expect(html).toContain(">הערות שוליים</h2>");
    expect(html).toContain('aria-label="טבלה"');
  });
});

describe("citations", () => {
  const cases: Array<[string, string]> = [
    ["plain (app.log L12).", "app.log L12"],
    ["backticked (`app.log` L12)", "app.log L12"],
    ["bold (**app.log** L12)", "app.log L12"],
    ["python (__init__.py L3)", "__init__.py L3"],
    ["en dash (app.log L10–L25)", "app.log L10–L25"],
    ["spaced (app.log L 12)", "app.log L 12"],
    ["lines (app.log lines 3-5)", "app.log lines 3-5"],
    ["rows (data.csv row 4)", "data.csv row 4"],
    ["hebrew name (דוח.csv row 4)", "דוח.csv row 4"],
    ["rlm wrapped (\u200fapp.log\u200f L12)", "app.log L12"],
    ["spaces in name (Q3 report.csv L5)", "Q3 report.csv L5"],
    ["square [app.log L40]", "app.log L40"],
  ];

  for (const [text, label] of cases) {
    it(`renders a chip for ${JSON.stringify(text)}`, () => {
      const html = withChips(text);
      expect(chipLabels(html)).toEqual([label]);
      expect(html).toContain('<button type="button" class="md-cite md-cite--neutral" dir="ltr" data-status="neutral"');
      expect(html).not.toContain("<strong>");
    });
  }

  it("renders one chip per reference in a list", () => {
    expect(chipLabels(withChips("(app.log L5, L9; data.csv row 2)"))).toEqual(["app.log L5", "L9", "data.csv row 2"]);
  });

  it("keeps the literal text inside link text (no button inside <a>)", () => {
    const html = withChips("[see (app.log L12)](https://example.com/logs)");
    expect(html).toContain(">see (app.log L12)<");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("md-cite");
  });

  it("keeps citations in code as code", () => {
    const html = withChips("`(app.log L12)` and\n\n```\n(app.log L13)\n```");
    expect(html).not.toContain("md-cite");
    expect(html).toContain("<code class=\"md-icode\" dir=\"ltr\">(app.log L12)</code>");
    expect(html).toContain("(app.log L13)");
  });

  it("renders chips inside table cells", () => {
    const html = withChips("| Finding | Source |\n|---|---|\n| Pool | (app.log L12) |");
    expect(html).toMatch(/<td><button type="button" class="md-cite md-cite--neutral"[^>]*>[\s\S]*?app\.log L12<\/bdi><\/button><\/td>/);
  });

  it("renders spans (not buttons) without a jump handler, with the status for screen readers", () => {
    const html = render("(app.log L12)", { knownFileNames: KNOWN });
    expect(html).not.toContain("<button");
    expect(html).toContain('<span class="md-cite md-cite--neutral" dir="ltr" data-status="neutral" title="Cited lines">');
    expect(html).toContain('<span class="md-sr-only"> (Cited lines)</span>');
  });

  it("colours chips from the citation report", () => {
    const report: CitationReport = {
      checked: 3,
      supported: 1,
      unchecked: 0,
      unsupported: [{ document: "app.log", line: 30 }],
      citations: [
        { document: "app.log", from: 12, to: 12, form: "line", status: "supported" },
        { document: "logs/app.log", from: 20, to: 24, form: "line", status: "unsupported" },
      ],
    };
    const html = withChips("(app.log L12) (APP.LOG L24-L20) (app.log L30) (app.log L99)", { citations: report });
    expect(html).toContain('data-status="verified" aria-label="Open app.log L12 (verified)"');
    expect(html).toContain('data-status="unverified" aria-label="Open APP.LOG L24-L20 (not verified)"');
    expect(html).toContain('data-status="unverified" aria-label="Open app.log L30 (not verified)"');
    expect(html).toContain('data-status="neutral" aria-label="Open app.log L99"');
    expect(html).toContain("lucide-circle-check");
    expect(html).toContain("lucide-triangle-alert");
  });

  it("truncates long chip labels by grapheme", () => {
    const name = `${"\u{1F600}".repeat(60)}.log`;
    const html = render(`(${name} L1)`, { knownFileNames: [name], onJumpToCitation: noop });
    const label = chipLabels(html)[0]!;
    expect(label.endsWith("…")).toBe(true);
    expect([...label].length).toBe(48);
    expect(label).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
  });

  it("renders chips for the forms small models write instead of (file L12)", () => {
    expect(chipLabels(withChips("Dry (see app.log L12), then (L15 in app.log) and (app.log#L18)."))).toEqual([
      "app.log L12",
      "L15 in app.log",
      "app.log L18",
    ]);
    expect(chipLabels(withChips("The pool in app.log (lines 12 and 15) ran dry."))).toEqual(["lines 12", "15"]);
    expect(chipLabels(withChips("(בקובץ דוח.csv שורה 4)"))).toEqual(["דוח.csv שורה 4"]);
  });

  it("keeps the old MarkdownWithCitations props working", () => {
    const html = renderToStaticMarkup(<MarkdownWithCitations text="See (app.log L12)." onJumpToCitation={noop} />);
    expect(html).toContain('class="md-body md-root"');
    expect(chipLabels(html)).toEqual(["app.log L12"]);
  });
});

describe("direction", () => {
  it("marks inline code, code blocks, math and chips left-to-right", () => {
    const html = withChips("שלום `code` (app.log L1) $$x^2$$\n\n```js\nlet a;\n```");
    expect(html).toContain('<code class="md-icode" dir="ltr">code</code>');
    expect(html).toContain('<div class="md-codeblock" dir="ltr" data-language="js">');
    expect(html).toContain('<span class="md-math" dir="ltr">');
    expect(html).toContain('class="md-cite md-cite--neutral" dir="ltr"');
  });

  it("gives a mixed Hebrew / English list one direction on the list", () => {
    const html = render("- שלום עולם\n- hello world\n- עוד פריט");
    expect(html).toContain('<ul dir="rtl">');
    expect(html).not.toMatch(/<li[^>]*dir=/);
    expect(html).toContain('<div class="md-body md-root" dir="rtl"');
  });

  it("detects the direction past leading code, chips and math", () => {
    const html = withChips("`retry_backoff` (app.log L2) $$x$$ הוא הפרמטר");
    expect(html).toContain('<div class="md-body md-root" dir="rtl"');
    expect(html).toContain('<p dir="auto">');
  });

  it("takes the reply's direction past link and image addresses", () => {
    const html = render("[1](https://example.com) לפי המסמך\n\n12:05 → 14:30");
    expect(html).toContain('<div class="md-body md-root" dir="rtl"');
    expect(render("![](https://img.example/a.png) שלום")).toContain('<div class="md-body md-root" dir="rtl"');
    expect(render("<https://example.com> مرحبا")).toContain('<div class="md-body md-root" dir="rtl"');
  });

  it("gives UI copy the UI's direction and language, whatever the reply's", () => {
    // The hidden new-tab hint must not decide the direction of the paragraph around a link.
    expect(render("[המסמך](https://example.com) מסביר")).toContain('<span class="md-sr-only" dir="ltr" lang="en"> (opens in a new tab)</span>');
    expect(render("[docs](https://example.com) explain", {}, "he")).toMatch(/<span class="md-sr-only" dir="rtl" lang="he"> \([^)]+\)<\/span><\/a>/);
    // The overflow bar of a long Hebrew reply in the English UI, and of an English reply in the Arabic UI.
    const long = (word: string) => Array.from({ length: 3_200 }, (_, i) => `- ${word} **${i}**`).join("\n\n");
    const he = render(long("פריט"));
    expect(he).toContain('<div class="md-body md-root" dir="rtl"');
    expect(he).toContain('<div class="md-overflow__bar" role="note" dir="ltr" lang="en">');
    expect(render(long("item"), {}, "ar")).toContain('<div class="md-overflow__bar" role="note" dir="rtl" lang="ar">');
  });

  it("puts dir=auto only on paragraphs, headings and cells that have a letter", () => {
    const html = render("# Title\n\n12:30\n\n| a | 1 |\n|---|---|\n| b | 2 |");
    expect(html).toContain('<h1 dir="auto">Title</h1>');
    expect(html).toContain("<p>12:30</p>");
    expect(html).toContain("<td>2</td>");
    expect(html).toContain('<td dir="auto">b</td>');
  });

  it("lines a column up on the table's side when a cell has the other direction", () => {
    const html = render("| المنطقة | الطلبات |\n|:--|--:|\n| EMEA | 412 |\n| أوروبا | 377 |");
    expect(html).toContain('<table dir="rtl" class="md-table">');
    expect(html).toContain('<td dir="auto" class="md-align-end">EMEA</td>');
    expect(html).toContain('<td dir="auto" class="md-align-start">أوروبا</td>');
    expect(html).toContain('<td class="md-align-end">412</td>');
    expect(cellAlignClass(undefined, "ltr", "rtl")).toBe("md-align-end");
    expect(cellAlignClass(undefined, "rtl", "rtl")).toBeNull();
    expect(cellAlignClass("right", "ltr", "rtl")).toBe("md-align-start");
    expect(cellAlignClass("center", "ltr", "rtl")).toBe("md-align-center");
  });
});

describe("safety", () => {
  it("never renders an <img>", () => {
    const html = render(fixture("security.md"));
    expect(html).not.toMatch(/<img\b/);
    expect(html).toContain('class="md-img-chip" href="https://evil.example/collect.png?d=pool%20exhausted" target="_blank" rel="noopener noreferrer"');
    expect(html).toContain('aria-label="Open image in a new tab: diagram of the outage · evil.example"');
    // The alt text in the tooltip is isolated (FSI…PDI), so a Latin name keeps its place in he / ar.
    expect(html).toContain('<span class="md-img-chip md-img-chip--blocked" title="Image not loaded: \u2068tracking\u2069">');
    // An image inside a link keeps only its alt text (no link inside a link).
    expect(html).toContain('<span class="md-img-alt">nested image link</span>');
  });

  it("isolates a blocked image's name in the tooltip in every language", () => {
    const expected = {
      en: "Image not loaded: \u2068scan (old).png\u2069",
      ru: "Изображение не загружено: \u2068scan (old).png\u2069",
      he: "התמונה לא נטענה: \u2068scan (old).png\u2069",
      ar: "لم تُحمَّل الصورة: \u2068scan (old).png\u2069",
    } as const;
    for (const locale of ["en", "ru", "he", "ar"] as const) {
      const html = render("See ![scan (old).png](relative/scan.png) here.", {}, locale);
      expect(html, locale).toContain(`<span class="md-img-chip md-img-chip--blocked" title="${expected[locale]}">`);
    }
  });

  it("removes javascript:, relative, protocol-relative and foreign anchor URLs", () => {
    const html = render("[a](javascript:alert(1)) [b](README.md) [c](/etc/passwd) [d](//evil.example/x) [e](#top) [f](data:text/html,hi)");
    expect(html).not.toContain("href=");
    expect(count(html, 'class="md-link md-link--inert"')).toBe(6);
  });

  it("keeps https and mailto links; web links open in a new tab", () => {
    const html = render("[docs](https://example.com/docs?q=1) [mail](mailto:ops@example.com) <https://example.org>");
    expect(html).toContain(
      '<a href="https://example.com/docs?q=1" class="md-link" target="_blank" rel="noopener noreferrer">docs<span class="md-sr-only" dir="ltr" lang="en"> (opens in a new tab)</span></a>',
    );
    expect(html).toContain('<a href="mailto:ops@example.com" class="md-link" rel="noopener noreferrer">mail</a>');
    expect(html).toContain('href="https://example.org"');
  });

  it("shows raw HTML as text", () => {
    const html = render('Inline <img src=x onerror=alert(1)> <script>alert(2)</script>\n\n<div onclick="alert(3)">block</div>');
    expect(html).not.toMatch(/<img\b|<script\b|<div onclick/);
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("&lt;script&gt;alert(2)&lt;/script&gt;");
    expect(html).toContain('<p dir="auto">&lt;div onclick=&quot;alert(3)&quot;&gt;block&lt;/div&gt;</p>');
  });

  it("escapes HTML in highlighted, unknown-language and oversized fences", () => {
    const evil = "<img src=x onerror=alert(1)>";
    const highlighted = render("```html\n" + evil + "\n```");
    expect(highlighted).toContain('class="hljs language-html"');
    expect(highlighted).not.toMatch(/<img\b/);
    const unknown = render("```brainfuck\n" + evil + "\n```");
    expect(unknown).toContain('<code class="language-brainfuck">&lt;img src=x onerror=alert(1)&gt;</code>');
    const big = render("```html\n" + `${evil}\n`.repeat(800) + "```");
    expect(big).not.toMatch(/<img\b/);
    expect(big).not.toContain("hljs");
    expect(big).toContain('<code class="language-html">&lt;img src=x');
  });
});

describe("extras (after preloadMarkdownExtras)", () => {
  it("highlights known languages through the alias map and labels the block", () => {
    const html = render("```ts\nconst a: number = 1;\n```\n\n```py\ndef f(): pass\n```");
    expect(html).toContain('<code class="hljs language-ts"><span class="hljs-keyword">const</span>');
    expect(html).toContain('<code class="hljs language-py"><span class="hljs-keyword">def</span>');
    expect(html).toContain('<span class="md-codeblock__lang">ts</span>');
    expect(html).toContain('aria-label="Copy code"');
  });

  it("does not colour a fence that is still open while streaming", () => {
    const html = render("```ts\nconst a = 1;", { streaming: true });
    expect(html).toContain('<div class="md-codeblock md-codeblock--open" dir="ltr" data-language="ts">');
    expect(html).not.toContain("hljs");
  });

  it("typesets inline and display math with KaTeX", () => {
    const html = render("Area \\(\\pi r^2\\) and\n\n\\[\n\\int_0^1 x\\,dx\n\\]");
    expect(html).toContain('<span class="md-math" dir="ltr"><span class="katex">');
    expect(html).toContain('<div class="md-math md-math--display" dir="ltr"><span class="katex-display">');
    expect(html).not.toContain("katex-error");
  });

  it("shows formulas over 4K characters as code", () => {
    const tex = `${"x+".repeat(2_100)}1`;
    const inline = render(`Sum $$${tex}$$ here`);
    expect(inline).not.toContain("katex");
    expect(inline).toContain('<code class="md-icode" dir="ltr">x+x+');
    const display = render(`$$${tex}$$`);
    expect(display).not.toContain("katex");
    expect(display).toContain('<div class="md-codeblock" dir="ltr" data-language="tex">');
  });

  it("leaves money and shell variables alone", () => {
    const html = render("It costs $5 and $10, or $3.50 vs $4; see `$HOME`.");
    expect(html).not.toContain("md-math");
    expect(html).toContain("It costs $5 and $10, or $3.50 vs $4; see");
  });

  it("CodeBlock renders headerless with a height cap", () => {
    const html = renderToStaticMarkup(<CodeBlock code={'{"a": 1}'} language="json" maxHeight={240} showHeader={false} />);
    expect(html).toContain('<div class="md-codeblock md-codeblock--bare" dir="ltr" data-language="json">');
    expect(html).toContain('style="max-block-size:240px"');
    expect(html).not.toContain("md-codeblock__head");
    expect(html).toContain('<span class="hljs-attr">&quot;a&quot;</span>');
  });
});

describe("variants and limits", () => {
  it("compact demotes headings, keeps formulas as TeX and drops image links", () => {
    const html = render("# Plan\n\n## Step\n\n$$x^2$$ and ![chart](https://img.example/c.png)", { variant: "compact" });
    expect(html).not.toMatch(/<h[1-6]\b/);
    expect(html).toContain('<p dir="auto" class="md-hd" data-level="1">Plan</p>');
    expect(html).toContain('<p dir="auto" class="md-hd" data-level="2">Step</p>');
    expect(html).toContain('<code class="md-icode md-math--source" dir="ltr">x^2</code>');
    expect(html).not.toContain("katex");
    expect(html).not.toContain("href=");
    expect(html).toContain("md-img-chip--blocked");
    expect(html).toContain('data-variant="compact"');
  });

  it("shows the rest of a very long reply as plain text with a Render full Markdown button", () => {
    const text = Array.from({ length: 3_200 }, (_, i) => `- item **${i}**`).join("\n\n");
    const html = render(text);
    expect(html).toContain('<div class="md-overflow__bar" role="note" dir="ltr" lang="en">');
    expect(html).toContain('<button type="button" class="md-overflow__button">Render full Markdown</button>');
    expect(html).toMatch(/\d+ more lines are shown as plain text\./);
    expect(html).toContain('<div class="md-plain" dir="auto">');
    expect(html).toContain("- item **3199**");
  });

  it("renders the whole reply once the message was expanded", () => {
    const text = Array.from({ length: 3_200 }, (_, i) => `- item **${i}**`).join("\n\n");
    expandMarkdown("long-1-");
    const html = render(text, { idPrefix: "long-1-" });
    expect(html).not.toContain("md-overflow");
    expect(html).toContain("<strong>3199</strong>");
  });

  it("shows a block that is too costly to parse as plain text, also while streaming", () => {
    // 16K characters (under the 80K cap) whose emphasis pairing micromark does in quadratic time.
    const hostile = "*a_ ".repeat(4_000);
    for (const props of [{}, { streaming: true }] as const) {
      const html = render(`Intro **bold**\n\n${hostile}`, props);
      expect(html).toContain('<p dir="auto">Intro <strong>bold</strong></p>');
      expect(html).toContain('<p class="md-plain" dir="auto">*a_ *a_ ');
      expect(html).not.toContain("<em>");
    }
    const table = render(`|${"a|".repeat(1_000)}\n|-|\n${Array.from({ length: 1_000 }, () => "|x|").join("\n")}`);
    expect(table).not.toContain("<table");
    expect(table).toContain('<p class="md-plain" dir="auto">|a|a|');
  });

  it("strips model markup before rendering and shows no caret when finished", () => {
    const html = render("<think>plan</think>Answer<|im_end|>");
    expect(html).toBe('<div class="md-body md-root" dir="ltr" data-variant="default"><p dir="auto">Answer</p></div>');
  });

  it("renders every fixture without throwing in every locale", () => {
    expect(MARKDOWN_FIXTURES.length).toBeGreaterThanOrEqual(10);
    for (const { file } of MARKDOWN_FIXTURES) {
      for (const locale of ["en", "ru", "he", "ar"] as const) {
        const html = render(fixture(file), { knownFileNames: KNOWN, onJumpToCitation: noop, idPrefix: `${file}-` }, locale);
        expect(html.startsWith('<div class="md-body md-root"')).toBe(true);
        expect(html).not.toMatch(/<img\b|<script\b|&lt;\|im_|&lt;think|&lt;tool_call/);
      }
    }
  });
});
