/**
 * Streaming tolerance (spec §7, critique render#11 and MISSING IDEA 3): every prefix of every
 * fixture, in 1–5 character steps, renders with `streaming: true` without throwing, in under 50 ms,
 * with exactly one caret that is never inside code, a code block or a chip, without leaked model
 * markup, and without a heading that the finished reply does not have.
 *
 * 50 ms is for an idle machine. The full suite runs test files in parallel, which can slow a render
 * two to three times, so a render fails only past twice that (`BUSY_FACTOR`), or four times on CI,
 * whose shared runners are slower per core, as in markdown-perf.
 *
 * This file does not call `preloadMarkdownExtras()`, so it also checks what shows before the lazy
 * highlight.js / KaTeX chunks arrive.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown, type MarkdownProps } from "../src/components/markdown/Markdown";
import { normalizeModelMarkdown } from "../src/components/markdown/normalize";
import { I18nProvider } from "../src/i18n/I18nProvider";
import { FIXTURE_FILE_NAMES, MARKDOWN_FIXTURES } from "./fixtures/markdown";

const KNOWN = [...FIXTURE_FILE_NAMES];
const PREFIX_BUDGET_MS = 50;
/** Head-room for a machine busy with other test files, and more on CI (see the file comment). */
const BUSY_FACTOR = import.meta.env.CI ? 4 : 2;
const PREFIX_LIMIT_MS = PREFIX_BUDGET_MS * BUSY_FACTOR;
/**
 * Each fixture renders every one of its prefixes, hundreds of renders in all: on a busy machine the
 * whole test can pass vitest's default 5 s although every render stays within PREFIX_LIMIT_MS. The
 * speed check is the per-prefix limit, not this timeout.
 */
const STREAM_TEST_TIMEOUT_MS = 30_000;
const noop = (): void => undefined;

function render(text: string, props: Partial<MarkdownProps> = {}): string {
  return renderToStaticMarkup(
    <I18nProvider initialLocale="en">
      <Markdown text={text} {...props} />
    </I18nProvider>,
  );
}

function count(html: string, needle: string): number {
  return html.split(needle).length - 1;
}

/** Prefixes in deterministic 1–5 character steps (the last one is the whole text). */
function prefixesOf(text: string): string[] {
  const out: string[] = [];
  let seed = 20_260_314;
  for (let end = 0; end < text.length; ) {
    seed = (seed * 48_271) % 2_147_483_647;
    end = Math.min(text.length, end + 1 + (seed % 5));
    out.push(text.slice(0, end));
  }
  return out;
}

/** Text of every h1 / h2 (tags removed). */
function headings(html: string): string[] {
  return [...html.matchAll(/<h([12])\b[^>]*>([\s\S]*?)<\/h\1>/g)].map((m) => m[2]!.replace(/<[^>]+>/g, "").trim());
}

/** The HTML outside code blocks and inline code. */
function outsideCode(html: string): string {
  return html.replace(/<pre\b[\s\S]*?<\/pre>/g, "").replace(/<code\b[\s\S]*?<\/code>/g, "");
}

const LEAKED_MARKUP = /&lt;\/?(?:tool_call|tool_response|think)|&lt;\||&lt;｜/;

const fixtures = MARKDOWN_FIXTURES.map(({ file, text }) => ({ file, text: text.replace(/\s+$/, "") }));

describe("streaming every prefix of every fixture", () => {
  it("has fixtures", () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(10);
  });

  for (const { file, text } of fixtures) {
    it(`streams ${file}`, () => {
      const props: Partial<MarkdownProps> = { knownFileNames: KNOWN, onJumpToCitation: noop, idPrefix: `${file}-` };
      const final = render(text, props);
      const finalHeadings = headings(final);
      expect(outsideCode(final)).not.toMatch(LEAKED_MARKUP);
      let slowest = 0;
      for (const prefix of prefixesOf(text)) {
        const live = { ...props, streaming: true };
        let html = "";
        const started = performance.now();
        expect(() => {
          html = render(prefix, live);
        }, prefix).not.toThrow();
        let ms = performance.now() - started;
        if (ms >= PREFIX_LIMIT_MS) {
          // Re-measure before failing, so one GC pause is not a failure.
          for (let retry = 0; retry < 2 && ms >= PREFIX_LIMIT_MS; retry++) {
            const again = performance.now();
            render(prefix, live);
            ms = Math.min(ms, performance.now() - again);
          }
        }
        slowest = Math.max(slowest, ms);
        expect(ms, `render time of ${JSON.stringify(prefix.slice(-40))}`).toBeLessThan(PREFIX_LIMIT_MS);

        expect(count(html, 'class="md-caret"'), prefix).toBe(1);
        const before = html.slice(0, html.indexOf('class="md-caret"'));
        expect(count(before, "<pre"), `caret inside <pre> for ${JSON.stringify(prefix)}`).toBe(count(before, "</pre>"));
        expect(count(before, "<code"), `caret inside <code> for ${JSON.stringify(prefix)}`).toBe(count(before, "</code>"));
        expect(count(before, "<button"), `caret inside a chip for ${JSON.stringify(prefix)}`).toBe(count(before, "</button>"));

        expect(outsideCode(html), prefix).not.toMatch(LEAKED_MARKUP);
        for (const heading of headings(html)) {
          expect(
            finalHeadings.some((done) => done.startsWith(heading)),
            `heading ${JSON.stringify(heading)} is not in the finished reply (prefix ${JSON.stringify(prefix)})`,
          ).toBe(true);
        }
      }
      expect(slowest).toBeLessThan(PREFIX_LIMIT_MS);
    }, STREAM_TEST_TIMEOUT_MS);
  }

  it("normalises every fixture idempotently", () => {
    for (const { text } of fixtures) {
      const once = normalizeModelMarkdown(text);
      expect(normalizeModelMarkdown(once)).toBe(once);
    }
  });
});

describe("tail repair while streaming", () => {
  const caret = '<span class="md-caret" aria-hidden="true"></span>';

  it("does not flash a heading for a list or rule that is about to start", () => {
    for (const text of ["Hello\n-", "Hello\n--", "Hello\n=", "Hello\n==", "Hello\n*", "Hello\n#", "Hello\n|", "Hello\n>", "Hello\n   - `", "Hello\n- **"]) {
      const html = render(text, { streaming: true });
      expect(html, JSON.stringify(text)).not.toMatch(/<h[1-6]\b|<hr|<ul|<table|<blockquote/);
      expect(html, JSON.stringify(text)).toContain(`<p dir="auto">Hello${caret}</p>`);
    }
  });

  it("places the caret after the last text of the last block", () => {
    expect(render("- a\n- b", { streaming: true })).toContain(`<li>b${caret}</li>`);
    expect(render("| a | b |\n|---|---|\n| 1 | 2", { streaming: true })).toContain(`<td>2${caret}</td>`);
    expect(render("Para **bo", { streaming: true })).toContain(`<p dir="auto">Para <strong>bo${caret}</strong></p>`);
    expect(render("1. one\n2. two `code", { streaming: true })).toMatch(/<code class="md-icode" dir="ltr">code<\/code><span class="md-caret"/);
    expect(render("", { streaming: true })).toBe(`<div class="md-body md-root md-root--streaming" data-variant="default">${caret}</div>`);
  });

  it("puts the caret after an open code block, never inside it, and does not colour it", () => {
    const html = render("Run:\n\n```js\nconst a = 1;", { streaming: true });
    expect(html).toContain('<div class="md-codeblock md-codeblock--open" dir="ltr" data-language="js">');
    expect(html).toMatch(/<\/pre><\/div><span class="md-caret" aria-hidden="true"><\/span><\/div>$/);
    expect(html).not.toContain("hljs");
  });

  it("closes unfinished emphasis and code, and reduces an unfinished link to its text", () => {
    expect(render("This is **important", { streaming: true })).toContain("<strong>important");
    expect(render("Use `npm ci", { streaming: true })).toContain('<code class="md-icode" dir="ltr">npm ci</code>');
    expect(render("~~old", { streaming: true })).toContain("<del>old");
    const link = render("See [the docs](https://exa", { streaming: true });
    expect(link).toContain(`See the docs${caret}`);
    expect(link).not.toContain("[");
  });

  it("leaves unclosed math delimiters as text while streaming", () => {
    const display = render("Formula:\n\n\\[\nx^2 +", { streaming: true });
    expect(display).not.toContain("md-math");
    const inline = render("Value $$x^", { streaming: true });
    expect(inline).not.toContain("md-math");
    expect(inline).toContain("$$x^");
  });

  it("hides partial tags, special tokens and tool-call JSON at the end", () => {
    for (const text of ["Answer <tool_", "Answer <|im_", "Answer </thi", "Answer\n```json\n{\"name\": \"search", "Answer\n{\"name\": \"read_lines\", \"argu"]) {
      const html = render(text, { streaming: true });
      expect(html, JSON.stringify(text)).toContain(`<p dir="auto">Answer${caret}</p>`);
    }
    // Llama's end-of-turn token glued to a closing fence.
    const closed = render("```py\nprint(1)\n```<|eot_id|>");
    expect(closed).not.toContain("eot_id");
    expect(closed).toContain('<code class="language-py">print(1)</code>');
  });

  it("never shows a table's rows as text before the table forms", () => {
    const reply = "Intro\n\n| Name | Count | Share |\n|---|---:|:--|\n| a | 1 | 2 |\n| b | 3 | 4 |";
    for (let end = 1; end <= reply.length; end++) {
      const html = render(reply.slice(0, end), { streaming: true });
      // A header or delimiter row shown as a paragraph would put its pipes on screen.
      expect(outsideCode(html), JSON.stringify(reply.slice(0, end))).not.toContain("|");
    }
    expect(render(reply)).toContain('<th dir="auto" class="md-align-end">Count</th>');
  });

  it("shows a streaming code block once, never hiding it again", () => {
    const visibility = (reply: string): string[] => {
      const states: string[] = [];
      for (let end = 1; end <= reply.length; end++) {
        const state = render(reply.slice(0, end), { streaming: true }).includes("md-codeblock") ? "shown" : "hidden";
        if (states.at(-1) !== state) states.push(state);
      }
      return states;
    };
    expect(visibility('Example:\n\n```json\n{\n  "region": "EMEA",\n  "orders": 412\n}\n```\n\nDone.')).toEqual(["hidden", "shown"]);
    expect(visibility("Code:\n\n```python\nprint(1)\n```")).toEqual(["hidden", "shown"]);
    // A tool call written as a JSON fence never shows.
    expect(visibility('Let me look.\n\n```json\n{"name": "search_document", "arguments": {"query": "pool"}}\n```')).toEqual(["hidden"]);
  });

  it("heals the tail of a stopped or cut-off reply without a caret", () => {
    const stopped = render("The cause was **the pool", { truncated: true });
    expect(stopped).toContain("<strong>the pool</strong>");
    expect(stopped).not.toContain("md-caret");
    const finished = render("Literal **asterisks");
    expect(finished).toContain("**asterisks");
  });
});

describe("before the lazy extras load", () => {
  it("shows math as its TeX source and code without colours", () => {
    const html = render("Area $$\\pi r^2$$\n\n$$\n\\frac{a}{b}\n$$\n\n```js\nconst a = 1;\n```");
    expect(html).toContain('<code class="md-math md-math--pending" dir="ltr">\\pi r^2</code>');
    expect(html).toContain('<div class="md-math md-math--display md-math--pending" dir="ltr"><code>\\frac{a}{b}</code></div>');
    expect(html).toContain('<code class="language-js">const a = 1;</code>');
    expect(html).not.toContain("katex");
    expect(html).not.toContain("hljs");
  });
});
