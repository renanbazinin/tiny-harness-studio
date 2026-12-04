/**
 * No hangs (spec §7 Performance, critique render#7 and MISSING IDEA 4): hostile 100K-character
 * replies render in about 1.5 s or less (capped, streaming and "Render full Markdown"); the
 * citation and math preprocessors handle 1 MB of hostile input in under 200 ms (putting the
 * citation text back too), and the other text steps (markup strip, tail repair, block split,
 * direction) together in under 400 ms.
 *
 * Those times are for an idle machine. The full suite runs test files in parallel, which slows a
 * single render about three times, so each check fails only past twice its time (`BUSY_FACTOR`),
 * and a render test may take longer than vitest's default 5 s (`RENDER_TEST_TIMEOUT_MS`). On CI
 * (the `CI` environment variable, which GitHub Actions sets) the factor is four: shared runners are
 * slower per core than a developer machine, and the deploy workflow runs this suite before it
 * publishes the site. A hang (a quadratic or explosive parse) is still caught: it is many times
 * slower than that.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import { splitBlocks } from "../src/components/markdown/blocks";
import { markCitations, restoreMarkers } from "../src/components/markdown/citations";
import { detectDir } from "../src/components/markdown/dir";
import { healTail } from "../src/components/markdown/heal";
import { Markdown, clearMarkdownCache, expandMarkdown, preloadMarkdownExtras, type MarkdownProps } from "../src/components/markdown/Markdown";
import { normalizeMath } from "../src/components/markdown/math";
import { normalizeModelMarkdown } from "../src/components/markdown/normalize";
import { prepareMarkdown } from "../src/components/markdown/pipeline";
import { scanCodeRegions } from "../src/components/markdown/regions";
import { I18nProvider } from "../src/i18n/I18nProvider";

const RENDER_BUDGET_MS = 1_500;
const PREPROCESS_BUDGET_MS = 200;
/** Head-room for a machine busy with other test files, and more on CI (see the file comment). */
const BUSY_FACTOR = import.meta.env.CI ? 4 : 2;
const RENDER_LIMIT_MS = RENDER_BUDGET_MS * BUSY_FACTOR;
const PREPROCESS_LIMIT_MS = PREPROCESS_BUDGET_MS * BUSY_FACTOR;
/**
 * How long one hostile render test may take. Three timed renders of up to three runs each come to
 * nine times RENDER_LIMIT_MS when every run is near the limit; this adds head-room. vitest's
 * default 5 s is too short on a busy machine (three renders at three times their idle time take
 * about that long), and vitest fails a test that returns after its timeout even when every check
 * passed.
 */
const RENDER_TEST_TIMEOUT_MS = 10 * RENDER_LIMIT_MS;
const KNOWN = ["app.log", "data.csv", "a.a"];

function render(text: string, props: Partial<MarkdownProps> = {}): string {
  return renderToStaticMarkup(
    <I18nProvider initialLocale="en">
      <Markdown text={text} {...props} />
    </I18nProvider>,
  );
}

/**
 * Best of up to three runs, run again only while not under `limit`, the time the check allows (a
 * GC pause should not fail it). One run under the limit passes the check whatever the others would
 * take, so running again below it would only make a busy machine busier.
 */
function timed(run: () => unknown, limit: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (let attempt = 0; attempt < 3 && best >= limit; attempt++) {
    clearMarkdownCache();
    const started = performance.now();
    run();
    best = Math.min(best, performance.now() - started);
  }
  return best;
}

const lines = (n: number, line: (i: number) => string): string => Array.from({ length: n }, (_, i) => line(i)).join("\n");

const HOSTILE_RENDERS: Array<[string, string]> = [
  ["*a repeated", "*a ".repeat(30_000)],
  ["underscores", "_".repeat(100_000)],
  ["open brackets", "[".repeat(20_000)],
  ["pipe-only lines", lines(10_000, () => "|")],
  ["pipe rows without a delimiter", lines(10_000, () => "| a | b |")],
  ["5K-line fence", `\`\`\`js\n${lines(5_000, (i) => `const v${i} = ${i};`)}\n\`\`\``],
  ["single 200K-character line", "word ".repeat(40_000)],
  ["2K-row table", `| a | b | c |\n|---|---:|:-:|\n${lines(2_000, (i) => `| row ${i} | ${i} | **${i % 7}** |`)}`],
  ["1K formulas", lines(1_000, (i) => `Step ${i}: $$x_{${i}}^2 + \\frac{${i}}{2}$$`)],
  ["nested quotes and lists", lines(3_000, (i) => `${">".repeat(i % 20)} ${"  ".repeat(i % 10)}- item ${i}`)],
  ["backtick runs", "`a``b```c````d".repeat(8_000)],
  ["citations everywhere", "(app.log L1, L2; data.csv row 3) ".repeat(3_000)],
  ["link soup", "[a](https://x.example/".repeat(5_000)],
  ["emphasis soup", "**a __b ~~c ".repeat(8_000)],
  // Quadratic or explosive for the parser (review findings): shown as plain text by the cost guard.
  ["unpaired emphasis", "*a_ ".repeat(20_000)],
  ["unpaired labels", "[ a_".repeat(20_000)],
  ["one star run closing another", `${"*".repeat(20_000)}a${"*".repeat(20_000)}`],
  ["comment openers", `</${"<!--".repeat(10_000)}`],
  ["closing brackets", "a]".repeat(20_000)],
  ["rule of three", "**a*b* ".repeat(11_000)],
  ["deep nesting", `${"- ".repeat(4_000)}x`],
  ["nested lists on every line", lines(2_000, () => `${"- ".repeat(8)}x`)],
  ["1M-cell table", `|${"a|".repeat(1_000)}\n|-|\n${lines(1_000, () => "|x|")}`],
  ["38 padded tables", Array.from({ length: 38 }, () => `|${"a|".repeat(1_000)}\n|-|\n${lines(19, () => "|x|")}`).join("\n\n")],
  ["many costly blocks", Array.from({ length: 40 }, () => "*a_ ".repeat(500)).join("\n\n")],
];

beforeAll(async () => {
  await preloadMarkdownExtras();
});

describe("hostile replies render without hanging", () => {
  for (const [name, text] of HOSTILE_RENDERS) {
    it(`${name} (${text.length.toLocaleString("en")} chars)`, () => {
      const props: Partial<MarkdownProps> = { knownFileNames: KNOWN, onJumpToCitation: () => undefined };
      let html = "";
      const finished = timed(() => {
        html = render(text, props);
      }, RENDER_LIMIT_MS);
      expect(html.startsWith('<div class="md-body md-root')).toBe(true);
      expect(finished, "finished render (ms)").toBeLessThan(RENDER_LIMIT_MS);

      const streaming = timed(() => render(text, { ...props, streaming: true }), RENDER_LIMIT_MS);
      expect(streaming, "streaming render (ms)").toBeLessThan(RENDER_LIMIT_MS);

      const full = timed(() => {
        expandMarkdown("perf-full-");
        render(text, { ...props, idPrefix: "perf-full-" });
      }, RENDER_LIMIT_MS);
      expect(full, "full render (ms)").toBeLessThan(RENDER_LIMIT_MS);
    }, RENDER_TEST_TIMEOUT_MS);
  }

  it("caps very long replies: the rest is plain text", () => {
    const text = lines(5_000, (i) => `Line **${i}**`);
    const prepared = prepareMarkdown(text);
    expect(prepared.rest).not.toBeNull();
    expect(prepared.blocks.reduce((sum, block) => sum + block.lines, 0)).toBeLessThanOrEqual(3_000);
    expect(prepareMarkdown(text, { full: true }).rest).toBeNull();
    const wide = prepareMarkdown("word ".repeat(40_000));
    expect(wide.blocks).toHaveLength(0);
    expect(wide.rest?.length).toBe(199_999);
  });
});

const MB = 1_000_000;
const fill = (unit: string): string => unit.repeat(Math.ceil(MB / unit.length)).slice(0, MB);
/** 1 MB of different citations, so nothing can be reused between them. */
function distinctCitations(): string {
  const parts: string[] = [];
  let length = 0;
  for (let i = 1; length < MB; i += 2) {
    const part = `(app.log L${i}, L${i + 1}) `;
    parts.push(part);
    length += part.length;
  }
  return parts.join("").slice(0, MB);
}

const HOSTILE_TEXT: Array<[string, string]> = [
  ["(a.a.a…", `(${fill("a.")} L1)`],
  ["(a.a L1 …", fill("(a.a L1 ")],
  ["(a.a L1, L…", `(a.a ${fill("L1, ")}`],
  ["[[[[ L1", `${fill("[")}L1`],
  ["(L1 (L2 …", fill("(L1 (L2 ")],
  ["(**app.log** L…", fill("(**app.log** L")],
  ["(_a_ …", fill("(_a_ ")],
  ["(`a.log` L…", fill("(`a.log` L")],
  ["(_a_b_c…", `(${fill("_a")}`],
  ["(app.log L1, L2) …", fill("(app.log L1, L2) ")],
  ["distinct citations", distinctCitations()],
  ["link destinations", fill("](a L1 ")],
  ["urls", fill("https://x.example/a.log L1 ")],
  ["dense $", fill("$a$ ")],
  ["dense $ on lines", fill("$a$ $b$\n")],
  ["dollar runs", fill("$$")],
  ["TeX-like $", fill("$x^2 ")],
  ["\\( openers", fill("\\(x ")],
  ["\\(x\\) on one line", fill("\\(x\\) ")],
  ["\\[x\\] on one line", fill("\\[x\\] ")],
  ["\\[ openers", fill("\\[x\n")],
  ["$$ lines", fill("$$\nx\n")],
  ["$$x lines", fill("$$x\n")],
  ["one long $$ line", `$$${fill("a b ")}`],
  ["table rows with $", fill("| $x$ | $y$ |\n")],
  ["backticks", fill("`a``b```c")],
  ["think tags", fill("<think>a</think>")],
  ["tool calls", fill('<tool_call>{"name": "x"')],
  ["special tokens", fill("<|im_end|>")],
  ["pipes", fill("|\n")],
  ["emphasis", fill("**a __b ~~c ")],
  ["neutral characters", fill("1234 5678 ")],
  ["unfinished links on one line", fill("[a](b ")],
  ["angle brackets", fill("<")],
  ["tool JSON objects", fill('{"name": "x", "arguments": {}}\n')],
  ["literal \\n", fill("a\\n")],
  ["bullets", fill("• a\n")],
  ["rules after text", fill("text\n---\n")],
  ["fences", fill("```\n")],
];

describe("preprocessors handle 1 MB of hostile input", () => {
  for (const [name, text] of HOSTILE_TEXT) {
    it(`citations and math: ${name}`, () => {
      // As the pipeline runs them: math, then citation markers.
      let marked = "";
      const ms = timed(() => {
        const math = normalizeMath(text, { heal: true });
        marked = markCitations(math.text, { knownFileNames: KNOWN }).text;
      }, PREPROCESS_LIMIT_MS);
      expect(ms).toBeLessThan(PREPROCESS_LIMIT_MS);
      // Putting the literal text back (the plain-text rest of a capped reply).
      const restore = timed(() => restoreMarkers(marked), PREPROCESS_LIMIT_MS);
      expect(restore, "restoreMarkers (ms)").toBeLessThan(PREPROCESS_LIMIT_MS);
    });

    it(`markup strip, tail repair, blocks and direction: ${name}`, () => {
      const ms = timed(() => {
        scanCodeRegions(text);
        normalizeModelMarkdown(text, { streaming: true });
        healTail(text, { streaming: true });
        splitBlocks(text);
        detectDir(text);
      }, PREPROCESS_LIMIT_MS * 2);
      expect(ms).toBeLessThan(PREPROCESS_LIMIT_MS * 2);
    });
  }
});
