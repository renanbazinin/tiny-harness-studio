/**
 * Pure pipeline steps (spec §7, critique render MISSING IDEA 1): cleanup, code regions, markup
 * strip, quirk fixes, math, tail repair, block splitting, direction and grapheme helpers. All of
 * them must leave code alone.
 */
import { describe, expect, it } from "vitest";
import { splitBlocks } from "../src/components/markdown/blocks";
import { inlineCost, MAX_BLOCK_COST, MAX_NESTING, MAX_NODES, MAX_REPLY_COST, measureBlock } from "../src/components/markdown/budget";
import { detectDir, firstStrongDir } from "../src/components/markdown/dir";
import { truncateGraphemes } from "../src/components/markdown/graphemes";
import { healTail } from "../src/components/markdown/heal";
import { isHighlightable, resolveLanguage } from "../src/components/markdown/languages";
import { normalizeMath } from "../src/components/markdown/math";
import {
  cleanupText,
  endsInOpenFence,
  fixMarkdownQuirks,
  hideStreamingTail,
  normalizeModelMarkdown,
  stripModelMarkup,
  stripTerminalTokens,
} from "../src/components/markdown/normalize";
import { MAX_MARKDOWN_LINES, prepareMarkdown } from "../src/components/markdown/pipeline";
import { inCode, scanCodeRegions } from "../src/components/markdown/regions";
import { MARKDOWN_FIXTURES } from "./fixtures/markdown";

const n = (text: string, streaming = false) => normalizeModelMarkdown(text, { streaming });
const math = (text: string) => normalizeMath(text).text;

describe("scanCodeRegions", () => {
  it("finds fences (``` and ~~~), an unclosed one at the end, and 4-backtick nesting", () => {
    const text = "a\n````md\n```js\nx\n```\n````\nb\n~~~\ny\n~~~\n```py\nopen";
    const fences = scanCodeRegions(text).filter((r) => r.kind === "fence");
    expect(fences).toHaveLength(3);
    expect(text.slice(fences[0]!.start, fences[0]!.end)).toBe("````md\n```js\nx\n```\n````");
    expect(fences[0]!.lang).toBe("md");
    expect(fences[2]!.open).toBe(true);
    expect(endsInOpenFence(text)).toBe(true);
  });

  it("finds indented code where Markdown has it, not in list items, lazy lines, quotes or footnotes", () => {
    const indented = (text: string) => scanCodeRegions(text).filter((r) => r.kind === "indented").map((r) => text.slice(r.start, r.end));
    expect(indented("    code")).toEqual(["    code"]);
    expect(indented("Add this:\n\n    export A=1\n    export B=2\n\nThen restart.")).toEqual(["    export A=1\n    export B=2"]);
    expect(indented("Text\n\n\tcode")).toEqual(["\tcode"]);
    expect(indented("Text\n\n    a\n\n    b")).toEqual(["    a\n\n    b"]);
    expect(indented("- item\n\n      code")).toEqual(["      code"]);
    expect(indented("1. item\n\n       code")).toEqual(["       code"]);
    // Not code: a lazy paragraph line, list item paragraphs, bullets, quotes and footnote text.
    expect(indented("Text\n    more text")).toEqual([]);
    expect(indented("- item\n\n    more of the item")).toEqual([]);
    expect(indented("1. item\n\n    more of the item")).toEqual([]);
    expect(indented("- a\n  - b\n\n      more of b")).toEqual([]);
    expect(indented("• item\n\n    more of the item")).toEqual([]);
    expect(indented("> quote\n\n    code")).toEqual(["    code"]);
    expect(indented("> quote\n>     still the quote")).toEqual([]);
    expect(indented("[^1]: A note\n\n    more of the note")).toEqual([]);
    expect(indented("```\n    fenced\n```")).toEqual([]);
  });

  it("finds multi-backtick inline spans and fences inside list items and quotes", () => {
    const text = "Use ``a ` b`` and `c`.\n\n- item\n  ```js\n  code\n  ```\n> ```\n> q\n> ```";
    const regions = scanCodeRegions(text);
    expect(regions.filter((r) => r.kind === "inline").map((r) => text.slice(r.start, r.end))).toEqual(["``a ` b``", "`c`"]);
    expect(regions.filter((r) => r.kind === "fence")).toHaveLength(2);
    expect(inCode(regions, text.indexOf("code"))).toBe(true);
  });
});

describe("normalizeModelMarkdown: cleanup", () => {
  it("normalises CRLF / CR and drops NUL and a BOM", () => {
    expect(n("\ufeffa\r\nb\rc\0")).toBe("a\nb\nc");
  });

  it("drops zero-width and bidi marks before list markers, turns NBSP indentation into spaces", () => {
    expect(cleanupText("\u200b- item\n\u200f1. one\n\u00a0\u00a0- nested")).toBe("- item\n1. one\n  - nested");
    // Marks in running text stay.
    expect(cleanupText("a\u200bb")).toBe("a\u200bb");
  });
});

describe("normalizeModelMarkdown: markup strip", () => {
  it("drops think blocks like extractThinkingAndText, including an implicit opening tag", () => {
    expect(n("<think>r</think>a")).toBe("a");
    expect(n("r</think>a")).toBe("a");
    expect(n("<think>still reasoning")).toBe("");
    expect(n("Answer</think>")).toBe("");
    expect(n("a <think>x</think> b")).toBe("a b");
  });

  it("keeps think tags inside code", () => {
    const fenced = "Parse it like this:\n\n```xml\n<think>r</think>a\n```";
    expect(n(fenced)).toBe(fenced);
    expect(n("Strip `<think>` tags first.")).toBe("Strip `<think>` tags first.");
  });

  it("removes complete and unclosed tool_call / tool_response blocks", () => {
    expect(n('Let me check.\n<tool_call>{"name":"read","arguments":{}}</tool_call>\nDone.')).toBe("Let me check.\n\nDone.");
    expect(n('Checking <tool_call>{"name": "search", "argu')).toBe("Checking");
    expect(n('A<tool_response name="read">{"lines":[1]}</tool_response>B')).toBe("AB");
    expect(n("text</tool_call> more")).toBe("text more");
    expect(n("`<tool_call>` is the tag")).toBe("`<tool_call>` is the tag");
  });

  it("strips special tokens and cuts at an invented next turn", () => {
    expect(n("Hi<|im_end|>")).toBe("Hi");
    expect(n("A<|im_start|>user\nB")).toBe("A");
    expect(n("Done<end_of_turn>\n<start_of_turn>user\nmore")).toBe("Done");
    expect(n("<|im_start|>assistant\nHello")).toBe("Hello");
    expect(n("x</s>")).toBe("x");
    expect(n("Sure.<|eot_id|>")).toBe("Sure.");
    expect(n('<|python_tag|>{"name": "f", "parameters": {}}The result')).toBe("The result");
    expect(n("Use `<|im_end|>` to stop.")).toBe("Use `<|im_end|>` to stop.");
  });

  it("strips end-of-turn tokens glued to a closing fence or to the end of the reply", () => {
    expect(stripTerminalTokens("```py\nprint(1)\n```<|eot_id|>")).toBe("```py\nprint(1)\n```");
    expect(stripTerminalTokens("```\nx\n~~~ <end_of_turn>")).toBe("```\nx\n~~~");
    expect(stripTerminalTokens("Done.<|eot_id|><|end_of_text|>")).toBe("Done.");
    expect(stripTerminalTokens("Done.</s> <eos>")).toBe("Done.");
    expect(stripTerminalTokens("Keep <b>tags</b>")).toBe("Keep <b>tags</b>");
    expect(n("```py\nprint(1)\n```<|eot_id|>")).toBe("```py\nprint(1)\n```");
  });

  it("hides partial tags and tool payloads only while streaming", () => {
    expect(n("Hello <tool_", true)).toBe("Hello");
    expect(n("Hello <|im_", true)).toBe("Hello");
    expect(n("Hello </thi", true)).toBe("Hello");
    expect(n("Hello <", true)).toBe("Hello");
    expect(n("a < b", true)).toBe("a < b");
    expect(n('Let me look.\n```json\n{"name": "search_document", "arg', true)).toBe("Let me look.");
    expect(n('Let me look.\n```json\n{"na', true)).toBe("Let me look.");
    expect(n('Let me look.\n{"name": "read_lines", "arguments": {"start": 1', true)).toBe("Let me look.");
    // A finished reply keeps an ordinary JSON example.
    const example = 'Example:\n```json\n{"name": "Ada", "age": 36}\n```';
    expect(n(example)).toBe(example);
    expect(n(example, true)).toBe(example);
    expect(n('Let me look.\n```json\n{"name": "search", "arguments": {"q": "x"}}\n```', true)).toBe("Let me look.");
    expect(n('Let me look.\n{"name": "search", "arguments": {"q": "x"}}', true)).toBe("Let me look.");
    expect(n('Result: {"name": "Ada", "age": 36}', true)).toBe('Result: {"name": "Ada", "age": 36}');
    expect(hideStreamingTail("plain")).toBe("plain");
    expect(stripModelMarkup("x <think>y</think>", { streaming: true })).toBe("x ");
  });
});

describe("normalizeModelMarkdown: quirk fixes", () => {
  it("turns bullet characters into list items", () => {
    expect(n("• a\n• b\n  ● c")).toBe("- a\n- b\n  - c");
  });

  it("keeps --- after a text line a rule, not a setext heading", () => {
    expect(n("Text\n---\nMore")).toBe("Text\n\n---\nMore");
    expect(n("| a |\n|---|")).toBe("| a |\n|---|");
  });

  it("separates a table from the text above it and fixes the delimiter cell count", () => {
    expect(n("Results:\n| a | b | c |\n|---|---|\n| 1 | 2 | 3 |")).toBe("Results:\n\n| a | b | c |\n| --- | --- | --- |\n| 1 | 2 | 3 |");
    expect(n("| a | b |\n|---|---|---|\n| 1 | 2 |")).toBe("| a | b |\n| --- | --- |\n| 1 | 2 |");
  });

  it("expands literal \\n only in a one-line reply with two or more of them, outside code", () => {
    expect(n("Line one\\nLine two\\nLine three")).toBe("Line one\nLine two\nLine three");
    expect(n("Use printf('\\n') here")).toBe("Use printf('\\n') here");
    expect(n("`printf('\\n')` and `puts('\\n')`")).toBe("`printf('\\n')` and `puts('\\n')`");
    expect(n("a\\nb `x\\ny` c\\nd")).toBe("a\nb `x\\ny` c\nd");
  });

  it("collapses runs of blank lines outside fences and is idempotent", () => {
    const text = "a\n\n\n\nb\n```\n\n\n\n```";
    expect(fixMarkdownQuirks(text)).toBe("a\n\nb\n```\n\n\n\n```");
    const messy = "<think>x</think>Intro:\n• one\n• two\nTitle\n---\n| a | b |\n|---|\nDone<|im_end|>";
    expect(n(n(messy))).toBe(n(messy));
  });
});

describe("normalizeMath", () => {
  it("converts \\( \\) to inline $$ math and \\[ \\] to display blocks", () => {
    expect(math("Let \\(a_1\\) be")).toBe("Let $$a_1$$ be");
    expect(math("\\[\nx^2 + y^2\n= z^2\n\\]")).toBe("$$\nx^2 + y^2\n= z^2\n$$");
    expect(math("\\[ E = mc^2 \\]")).toBe("$$\nE = mc^2\n$$");
    expect(math("so \\[x\\] inline")).toBe("so $$\\displaystyle x$$ inline");
    expect(math("- \\[ a \\]")).toBe("- $$\n  a\n  $$");
  });

  it("turns a lone-line $$x$$ into a display block and keeps inline $$ in text", () => {
    expect(math("$$x^2$$")).toBe("$$\nx^2\n$$");
    expect(math("see $$x$$ here")).toBe("see $$x$$ here");
    expect(math("$$\na\n$$")).toBe("$$\na\n$$");
  });

  it("converts $…$ only under Pandoc rules and when it looks like TeX", () => {
    expect(math("Area $x^2$ grows")).toBe("Area $$x^2$$ grows");
    expect(math("$5 and $10")).toBe("$5 and $10");
    expect(math("echo $HOME")).toBe("echo $HOME");
    expect(math("$3.50 vs $4")).toBe("$3.50 vs $4");
    expect(math("costs $5 $")).toBe("costs $5 $");
    expect(math("Let $n$ be")).toBe("Let $$n$$ be");
  });

  it("leaves shell variables, escaped brackets and calls alone, and keeps \\( \\) inline", () => {
    expect(math("set $PATH=$HOME/bin now")).toBe("set $PATH=$HOME/bin now");
    expect(math("A=$B+$C")).toBe("A=$B+$C");
    expect(math("arr\\[0\\] and see \\[1\\]")).toBe("arr\\[0\\] and see \\[1\\]");
    expect(math("f\\(x\\) is a call")).toBe("f\\(x\\) is a call");
    expect(math("- \\(x = 1\\)")).toBe("- $$x = 1$$");
    expect(math("\\(x^2\\)")).toBe("$$x^2$$");
    expect(math("the $n$th term, $AB=CD$")).toBe("the $$n$$th term, $$AB=CD$$");
    expect(math("so \\[x^2\\] inline")).toBe("so $$\\displaystyle x^2$$ inline");
  });

  it("leaves math syntax in code alone", () => {
    expect(math("`\\(a\\)` and `$x^2$`")).toBe("`\\(a\\)` and `$x^2$`");
    const fence = "```tex\n\\[ x \\]\n$y^2$\n```";
    expect(math(fence)).toBe(fence);
  });

  it("escapes an unclosed $$ so it stays text", () => {
    expect(math("$$\nx^2")).toBe("\\$$\nx^2");
    expect(normalizeMath("a $$x", { heal: true }).text).toBe("a \\$$x");
    expect(normalizeMath("$$x$$").hasMath).toBe(true);
    expect(normalizeMath("$5").hasMath).toBe(false);
  });

  it("escapes pipes inside math in table rows", () => {
    expect(math("| $|x^2|$ | b |")).toBe("| $$\\vert{}x^2\\vert{}$$ | b |");
    expect(math("| \\(a \\| b\\) | c |")).toBe("| $$a \\vert{} b$$ | c |");
  });
});

describe("healTail", () => {
  it("hides lines that would flash a wrong block while streaming", () => {
    expect(healTail("Hello\n-", { streaming: true })).toBe("Hello");
    expect(healTail("Hello\n==", { streaming: true })).toBe("Hello");
    expect(healTail("Hello\n#", { streaming: true })).toBe("Hello");
    expect(healTail("Hello\n>", { streaming: true })).toBe("Hello");
    expect(healTail("Hello\n1.", { streaming: true })).toBe("Hello");
    expect(healTail("Hello\n``", { streaming: true })).toBe("Hello");
    expect(healTail("Intro\n\n| a | b |", { streaming: true })).toBe("Intro");
    expect(healTail("| a | b |\n|--", { streaming: true })).toBe("| a | b |\n|--");
    // Not while stopped / cut off.
    expect(healTail("Hello\n-")).toBe("Hello\n-");
  });

  it("closes unmatched emphasis, strikethrough and code, innermost first", () => {
    expect(healTail("Some **bold")).toBe("Some **bold**");
    expect(healTail("Some __init__ and __strong")).toBe("Some __init__ and __strong__");
    expect(healTail("~~gone")).toBe("~~gone~~");
    expect(healTail("Run `npm ins")).toBe("Run `npm ins`");
    expect(healTail("**bold `code")).toBe("**bold `code`**");
    expect(healTail("a **")).toBe("a");
    expect(healTail("snake__case")).toBe("snake__case");
    expect(healTail("| **x |")).toBe("| **x** |");
  });

  it("hides a table header until its delimiter row can form the table", () => {
    const head = "Intro\n\n| Name | Count |";
    for (const tail of ["\n|", "\n| ", "\n:", "\n|:", "\n| :"]) {
      expect(healTail(head + tail, { streaming: true }), JSON.stringify(tail)).toBe("Intro");
    }
    // A partial delimiter row whose cells are complete so far forms the table now.
    expect(healTail(`${head}\n| --- | :`, { streaming: true })).toBe(`${head}\n| --- | --- |`);
    expect(healTail(`${head}\n|---|:`, { streaming: true })).toBe(`${head}\n| --- | --- |`);
    expect(healTail(`${head}\n|---|-`, { streaming: true })).toBe(`${head}\n|---|-`);
    // A complete table, and its body rows, stay as written.
    expect(healTail("| a | b |\n|---|:-:|", { streaming: true })).toBe("| a | b |\n|---|:-:|");
    expect(healTail("| a | b |\n|---|:-:|\n| 1 | 2", { streaming: true })).toBe("| a | b |\n|---|:-:|\n| 1 | 2");
    // Not a table: text that starts with a pipe stays.
    expect(healTail("| not a table\n| still text", { streaming: true })).toBe("| not a table\n| still text");
  });

  it("reduces an unfinished link or image to its text", () => {
    expect(healTail("See [the docs](https://exa")).toBe("See the docs");
    expect(healTail("See [docs](")).toBe("See docs");
    expect(healTail("![chart](htt")).toBe("chart");
    expect(healTail("See [docs](https://example.com)")).toBe("See [docs](https://example.com)");
  });

  it("never touches code", () => {
    expect(healTail("```js\nconst a = '**")).toBe("```js\nconst a = '**");
    expect(healTail("Use `**` for bold")).toBe("Use `**` for bold");
    expect(healTail("**a** and **b**")).toBe("**a** and **b**");
  });
});

describe("splitBlocks", () => {
  it("splits at blank lines that end a top-level block", () => {
    const blocks = splitBlocks("# Title\n\nPara one\nline two\n\n- a\n- b\n\nEnd");
    expect(blocks.map((b) => b.source)).toEqual(["# Title", "Para one\nline two", "- a\n- b", "End"]);
  });

  it("keeps fences, math, indented continuations and loose lists together", () => {
    const text = "```\na\n\nb\n```\n\n$$\nx\n\ny\n$$\n\n1. one\n\n   more\n2. two\n\n3. three\n\nafter";
    expect(splitBlocks(text).map((b) => b.source)).toEqual(["```\na\n\nb\n```", "$$\nx\n\ny\n$$", "1. one\n\n   more\n2. two\n\n3. three", "after"]);
  });

  it("keeps the whole text in one block when it has definitions or footnotes", () => {
    expect(splitBlocks("See [x][1].\n\nMore[^a].\n\n[1]: https://example.com\n[^a]: Note")).toHaveLength(1);
    expect(splitBlocks("```\n[1]: x\n```\n\npara")).toHaveLength(2);
  });
});

describe("prepareMarkdown", () => {
  it("runs the steps in order and reports what to load", () => {
    const prepared = prepareMarkdown("<think>x</think>Area \\(a^2\\) (app.log L5)\n\n```python\nprint(1)\n```", {
      knownFileNames: ["app.log"],
    });
    expect(prepared.hasMath).toBe(true);
    expect(prepared.hasCode).toBe(true);
    expect(prepared.citations).toBe(1);
    expect(prepared.blocks).toHaveLength(2);
    expect(prepared.markdown.startsWith("Area $$a^2$$ \ue000")).toBe(true);
  });

  it("leaves indented code exactly as written", () => {
    const code = [
      "    export PATH=$HOME_DIR/bin:$PATH",
      "    echo <|eot_id|> </s> <think>x</think> <tool_call>{}",
      "    • not a bullet",
      "    $x^2$ and \\(a\\) (app.log L1)",
      "",
      "",
      "",
      "    after three blank lines",
    ].join("\n");
    const text = `Add this to your profile:\n\n${code}\n\nThen restart.`;
    const prepared = prepareMarkdown(text, { knownFileNames: ["app.log"] });
    expect(prepared.markdown).toBe(text);
    expect(prepared.citations).toBe(0);
    expect(prepared.hasMath).toBe(false);
    expect(prepareMarkdown(text, { streaming: true, knownFileNames: ["app.log"] }).markdown).toBe(text);
  });

  it("does not highlight a fence that is still open while streaming", () => {
    const prepared = prepareMarkdown("Code:\n\n```js\nconst a = 1;", { streaming: true });
    expect(prepared.openFence).toBe(true);
    expect(prepared.hasCode).toBe(false);
  });

  it("caps very long replies and keeps the rest as plain text", () => {
    const long = Array.from({ length: MAX_MARKDOWN_LINES + 500 }, (_, i) => `Line ${i}\n`).join("\n");
    const prepared = prepareMarkdown(long);
    expect(prepared.rest).not.toBeNull();
    expect(prepared.blocks.reduce((sum, b) => sum + b.lines, 0)).toBeLessThanOrEqual(MAX_MARKDOWN_LINES);
    expect(prepareMarkdown(long, { full: true }).rest).toBeNull();
    expect(prepareMarkdown("x".repeat(200_000)).blocks).toHaveLength(0);
  });

  it("marks citations in the rendered head of a capped reply and shows the rest as written", () => {
    const line = (i: number) => `Step ${i} failed (app.log L${i}, L${i + 1}).`;
    const lines = Array.from({ length: 4_000 }, (_, i) => line(i + 1));
    const text = `${lines.join("\n\n")}\n\nThe pool was **exhausted`;
    const opts = { knownFileNames: ["app.log"] };
    const capped = prepareMarkdown(text, { ...opts, truncated: true });
    expect(capped.rest).not.toBeNull();
    // Chips in the rendered blocks only; the plain rest is the original text (no tail repair).
    expect(capped.citations).toBeGreaterThan(0);
    expect(capped.citations).toBeLessThan(8_000);
    expect(capped.blocks.every((block) => !block.source.includes("(app.log"))).toBe(true);
    expect(capped.rest!.endsWith("The pool was **exhausted")).toBe(true);
    expect(capped.rest!.includes("\ue000")).toBe(false);
    expect(text.endsWith(capped.rest!)).toBe(true);
    const full = prepareMarkdown(text, { ...opts, truncated: true, full: true });
    expect(full.rest).toBeNull();
    expect(full.citations).toBe(8_000);
    expect(full.markdown.endsWith("The pool was **exhausted**")).toBe(true);
  });
});

describe("direction and graphemes", () => {
  it("detects the first strong character outside code, math and task boxes", () => {
    expect(detectDir("`npm i` שלום")).toBe("rtl");
    expect(detectDir("- [x] משימה")).toBe("rtl");
    expect(detectDir("$$x$$ مرحبا")).toBe("rtl");
    expect(detectDir("123 hello")).toBe("ltr");
    expect(detectDir("123 ...")).toBeNull();
    expect(firstStrongDir("\u200f123")).toBe("rtl");
  });

  it("skips link and image addresses, autolinks, bare URLs and footnote labels, not link text", () => {
    expect(detectDir("[1](https://example.com) לפי המסמך")).toBe("rtl");
    expect(detectDir("![](https://img.example/a.png) שלום")).toBe("rtl");
    expect(detectDir('![chart](https://img.example/a.png "Title") שלום')).toBe("rtl");
    expect(detectDir("<https://example.com> שלום")).toBe("rtl");
    expect(detectDir("<ops@example.com> مرحبا")).toBe("rtl");
    expect(detectDir("https://example.com/a?b=c שלום")).toBe("rtl");
    expect(detectDir("www.example.com שלום")).toBe("rtl");
    expect(detectDir("[^note] שלום")).toBe("rtl");
    expect(detectDir("[Docs](https://example.com) שלום")).toBe("ltr");
    expect(detectDir("https://example.com")).toBeNull();
    expect(detectDir("Привет, https://example.com")).toBe("ltr");
  });

  it("truncates by grapheme", () => {
    expect(truncateGraphemes("short", 10)).toBe("short");
    expect(truncateGraphemes("👩\u200d💻👩\u200d💻👩\u200d💻👩\u200d💻", 3)).toBe("👩\u200d💻👩\u200d💻…");
    expect(truncateGraphemes("abcdef", 4)).toBe("abc…");
  });

  it("resolves fence languages through the alias map", () => {
    expect(resolveLanguage("py")).toBe("python");
    expect(resolveLanguage("C++")).toBe("cpp");
    expect(resolveLanguage("vue")).toBe("xml");
    expect(resolveLanguage("ps1")).toBe("plaintext");
    expect(resolveLanguage("klingon")).toBeNull();
    expect(isHighlightable("txt")).toBe(false);
    expect(isHighlightable("tsx")).toBe(true);
  });
});

describe("parse-cost guard", () => {
  const NL = "\n";
  const lines = (count: number, line: (i: number) => string): string => Array.from({ length: count }, (_, i) => line(i)).join(NL);
  const plainBlocks = (text: string, full = false) => prepareMarkdown(text, { full }).blocks.filter((block) => block.plain).length;
  const measure = (text: string) => measureBlock(text, 0, text.length, scanCodeRegions(text).filter((r) => r.kind !== "inline"));
  const wideTable = (rows: number) => `|${"a|".repeat(1_000)}${NL}|-|${NL}${lines(rows, () => "|x|")}`;

  it("shows the review's adversarial replies as plain text, capped or full", () => {
    const hostile: Array<[string, string]> = [
      ["*a_ x20000", "*a_ ".repeat(20_000)],
      ["[ a_ x20000", "[ a_".repeat(20_000)],
      ["* run, a, * run", `${"*".repeat(20_000)}a${"*".repeat(20_000)}`],
      ["comment openers", `</${"<!--".repeat(10_000)}`],
      ["a] x20000", "a]".repeat(20_000)],
      ["rule of three", "**a*b* ".repeat(11_000)],
      ["*a* x26000", "*a*".repeat(26_000)],
      ["*a_ x4000 (16K)", "*a_ ".repeat(4_000)],
      ["deep nesting", `${"- ".repeat(2_000)}x`],
      ["nested lists on every line", lines(2_000, () => `${"- ".repeat(8)}x`)],
      ["1M-cell table", wideTable(1_000)],
    ];
    for (const [name, text] of hostile) {
      expect(plainBlocks(text), name).toBe(1);
      expect(plainBlocks(text, true), name).toBe(1);
    }
  });

  it("leaves real replies, big ones and every fixture alone", () => {
    const legit: Array<[string, string]> = [
      ["2K-row table", `| a | b | c |${NL}|---|---:|:-:|${NL}${lines(2_000, (i) => `| row ${i} | ${i} | **${i % 7}** |`)}`],
      ["1K formulas", lines(1_000, (i) => `Step ${i}: $$x_{${i}}^2 + \\frac{${i}}{2}$$`)],
      ["nested quotes and lists", lines(3_000, (i) => `${">".repeat(i % 20)} ${"  ".repeat(i % 10)}- item ${i}`)],
      ["citations everywhere", "(app.log L1, L2; data.csv row 3) ".repeat(3_000)],
      ["emphasis soup", "**a __b ~~c ".repeat(8_000)],
      ["link soup", "[a](https://x.example/".repeat(5_000)],
      ["backtick runs", "`a``b```c````d".repeat(8_000)],
      ["long paragraph", "This is **bold** and `code` and _it_ and [a link](https://x.example). ".repeat(150)],
      ["matched bold", "**a** ".repeat(8_000)],
      ["3,200 loose items", Array.from({ length: 3_200 }, (_, i) => `- item **${i}**`).join(NL + NL)],
      ["pointers in prose", Array.from({ length: 20 }, () => "Use char* p and int* q for buffers, see the notes. ".repeat(60)).join(NL + NL)],
      ["snake_case prose", "the my_var_name and __init__ and _private and a_b_c values ".repeat(1_300)],
      ["code", `\`\`\`${NL}${"*a_ ".repeat(20_000)}${NL}\`\`\``],
      ["indented code", `Code:${NL}${NL}${lines(2_000, () => `    ${"*a_ ".repeat(10)}`)}`],
    ];
    for (const [name, text] of legit) {
      expect(plainBlocks(text, true), name).toBe(0);
    }
    for (const { file, text } of MARKDOWN_FIXTURES) {
      expect(plainBlocks(text, true), file).toBe(0);
    }
  });

  it("counts table cells as GFM pads them, and the containers each line opens", () => {
    expect(measure(`| a | b | c |${NL}|---|---|---|${NL}| 1 |${NL}| 2 | 3 |`).nodes).toBe(9);
    expect(measure(`- a${NL}- b${NL}  - c`).nodes).toBe(3);
    expect(measure("- - - x").nodes).toBe(5);
    expect(measure(`> a${NL}> b${NL}> > c`).nodes).toBe(2);
    expect(measure(`${"- ".repeat(MAX_NESTING + 1)}x`).depth).toBe(MAX_NESTING + 1);
    expect(measure(`${"> ".repeat(MAX_NESTING)}x`).depth).toBe(MAX_NESTING);
  });

  it("prices matched pairs cheaply and unmatched closers by the walk back", () => {
    const cost = (text: string) => inlineCost(text, 0, text.length);
    expect(cost("**a** ".repeat(1_000))).toBeLessThan(10_000);
    expect(cost("*a* *b* _c_ ~~d~~ [e](f) `g` ".repeat(500))).toBeLessThan(100_000);
    expect(cost("a] ".repeat(1_000))).toBeGreaterThan(1_000_000);
    // micromark's rule of three: "*" cannot close "**…" when one of them can both open and close.
    expect(cost("**a*b* ".repeat(1_500))).toBeGreaterThan(MAX_BLOCK_COST);
  });

  it("spends one budget over the whole reply, in order", () => {
    // Tables of 10,000 cells: the first fits, the others would go over MAX_NODES.
    const tables = prepareMarkdown(Array.from({ length: 4 }, () => wideTable(9)).join(`${NL}${NL}Text${NL}${NL}`)).blocks;
    expect(tables.map((block) => block.plain === true)).toEqual([false, false, true, false, true, false, true]);
    expect(MAX_NODES).toBeLessThan(20_000);
    // Blocks of unmatched "]": as many render as fit MAX_REPLY_COST, then the rest is plain text.
    const unit = "a]".repeat(900);
    const blocks = prepareMarkdown(Array.from({ length: 8 }, () => unit).join(NL + NL)).blocks;
    const fits = Math.floor(MAX_REPLY_COST / inlineCost(unit, 0, unit.length));
    expect(fits).toBeGreaterThan(1);
    expect(fits).toBeLessThan(8);
    expect(blocks.map((block) => block.plain === true)).toEqual(Array.from({ length: 8 }, (_, i) => i >= fits));
  });
});
