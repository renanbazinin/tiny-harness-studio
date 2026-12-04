/**
 * Safe-area insets on the sides of the screen. index.html sets viewport-fit=cover, so on a phone in
 * landscape the page runs under the notch and the rounded corners, and each rule along a side edge pads
 * itself clear of them. The insets are left and right, not start and end: the left side takes
 * env(safe-area-inset-left) and the right side env(safe-area-inset-right), in left-to-right and
 * right-to-left pages alike. What meets only the inline-start edge (the sidebar, the skip link) pads
 * that side, left or right with the direction, by the larger inset and leaves the other side alone.
 * Each rule keeps its old padding as the minimum, so nothing moves where the insets are 0 (desktops,
 * phones in portrait). No other rule uses the side insets: a parent or a child of one of these that
 * cleared them as well would pad twice.
 */
import { describe, expect, it } from "vitest";

/**
 * Node's fs, typed just enough to find and read the stylesheets (Vite's `?raw` returns "" for CSS under
 * vitest).
 */
type Fs = {
  readFileSync(path: URL, encoding: "utf8"): string;
  readdirSync(path: URL, options: { encoding: "utf8"; recursive: true }): string[];
};
const nodeFs = (globalThis as unknown as { process: { getBuiltinModule(id: "node:fs"): Fs } }).process.getBuiltinModule("node:fs");

const SRC = new URL("../src/", import.meta.url);

const SHEETS = [
  "styles.css",
  "components/shell/shell.css",
  "components/shell/Header.css",
  "components/shell/AppUpdateBanner.css",
  "components/shell/ChatLayout.css",
  "components/shell/ConversationSidebar.css",
  "components/ui/ui.css",
] as const;
type Sheet = (typeof SHEETS)[number];

/** A stylesheet, by its path under src ("components/ui/ui.css"). */
const read = (sheet: string): string => nodeFs.readFileSync(new URL(sheet, SRC), "utf8").replace(/\r\n/g, "\n");

/** Every stylesheet under src, by its path from there with forward slashes, as `read` takes it. */
const allSheets = (): string[] =>
  nodeFs
    .readdirSync(SRC, { encoding: "utf8", recursive: true })
    .map((path) => path.replace(/\\/g, "/"))
    .filter((path) => path.endsWith(".css"))
    .sort();

const isSpace = (char: string): boolean => /\s/.test(char);

/** `text` cut at each separator outside parentheses and brackets, trimmed, without empty parts. */
function splitOutside(text: string, isSeparator: (char: string) => boolean): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let at = 0; at < text.length; at += 1) {
    const char = text.charAt(at);
    if (char === "(" || char === "[") depth += 1;
    else if (char === ")" || char === "]") depth -= 1;
    else if (depth === 0 && isSeparator(char)) {
      parts.push(text.slice(from, at));
      from = at + 1;
    }
  }
  parts.push(text.slice(from));
  return parts.map((part) => part.trim()).filter((part) => part !== "");
}

type Rule = {
  /** The at-rules around the rule, such as "@media (pointer: coarse)"; "" at the top level. */
  media: string;
  selectors: string[];
  body: string;
};

/** Every style rule of a stylesheet, in source order, with the at-rules around it. */
function styleRules(css: string): Rule[] {
  const rules: Rule[] = [];
  const walk = (text: string, media: string): void => {
    let at = 0;
    for (let open = text.indexOf("{"); open >= 0; open = text.indexOf("{", at)) {
      let depth = 0;
      let close = open;
      do {
        const char = text.charAt(close);
        if (char === "") throw new Error("unbalanced braces");
        if (char === "{") depth += 1;
        else if (char === "}") depth -= 1;
        close += 1;
      } while (depth > 0);
      const prelude = text.slice(at, open).replace(/\s+/g, " ").trim();
      const inner = text.slice(open + 1, close - 1);
      if (prelude.startsWith("@")) walk(inner, `${media} ${prelude}`.trim());
      else rules.push({ media, selectors: splitOutside(prelude, (char) => char === ","), body: inner });
      at = close;
    }
  };
  walk(css.replace(/\/\*[\s\S]*?\*\//g, ""), "");
  return rules;
}

type Side = "left" | "right";
type Dir = "ltr" | "rtl";
type Sides = Partial<Record<Side, string>>;
type Box = "padding" | "margin" | "inset";

/**
 * What a rule gives the left and right sides of its padding, margin or inset in a page of direction
 * `dir`. Logical and physical properties set the same sides, and the later declaration wins, as in the
 * browser.
 */
function horizontal(body: string, box: Box, dir: Dir): Sides {
  const start: Side = dir === "ltr" ? "left" : "right";
  const end: Side = dir === "ltr" ? "right" : "left";
  const sides: Sides = {};
  for (const declaration of splitOutside(body, (char) => char === ";")) {
    const colon = declaration.indexOf(":");
    const property = declaration.slice(0, colon).trim();
    const value = declaration.slice(colon + 1).replace(/\s+/g, " ").trim();
    if (property === box) {
      // top, right, bottom, left
      const [top, right = top, , left = right] = splitOutside(value, isSpace);
      sides.left = left;
      sides.right = right;
    } else if (property === `${box}-inline`) {
      const [first, second = first] = splitOutside(value, isSpace);
      sides[start] = first;
      sides[end] = second;
    } else if (property === `${box}-inline-start`) {
      sides[start] = value;
    } else if (property === `${box}-inline-end`) {
      sides[end] = value;
    } else if (property === (box === "inset" ? "left" : `${box}-left`)) {
      sides.left = value;
    } else if (property === (box === "inset" ? "right" : `${box}-right`)) {
      sides.right = value;
    }
  }
  return sides;
}

const inset = (side: Side): string => `env(safe-area-inset-${side})`;

/** Whether a rule body or a value uses the left or the right inset. */
const usesSideInset = (text: string): boolean => /env\(\s*safe-area-inset-(?:left|right)\s*[,)]/.test(text);

/**
 * Both sides meet the screen edges: each clears the inset on its own side and keeps `old`. Without
 * `old` the rule has no spacing of its own there: each side is just the inset, 0 where there is none.
 */
const bothEdges =
  (old?: string) =>
  (): Sides =>
    old === undefined
      ? { left: inset("left"), right: inset("right") }
      : { left: `max(${old}, ${inset("left")})`, right: `max(${old}, ${inset("right")})` };

/**
 * Only the inline-start side meets a screen edge, the left one or the right one with the direction: it
 * clears the larger inset (an iPhone in landscape has the same on both sides) and keeps `old`. The
 * inline-end side keeps `end`.
 */
const startEdge =
  (old: string, end?: string) =>
  (dir: Dir): Sides => {
    const edge = `max(${old}, ${inset("left")}, ${inset("right")})`;
    return dir === "ltr" ? { left: edge, right: end } : { left: end, right: edge };
  };

/** The inline-start side is away from the screen edge: `old`, no inset. */
const startAwayFromEdge =
  (old: string) =>
  (dir: Dir): Sides =>
    dir === "ltr" ? { left: old } : { right: old };

type Case = {
  sheet: Sheet;
  selector: string;
  box: Box;
  /** What each rule for `selector` that sets those sides gives them, by the at-rules around it. */
  sides: Record<string, (dir: Dir) => Sides>;
};

const CASES: Case[] = [
  // Chat view: header, the "This page is out of date" banner below it, the scroller of the messages and
  // the empty states, the "Jump to latest" row over them, the skip link and the sidebar (a column, or a
  // drawer on narrow screens). Next to the sidebar column, the inline-start side of the header, the
  // banner and the scroller is away from the screen edge.
  {
    sheet: "components/shell/Header.css",
    selector: ".cv-header",
    box: "padding",
    sides: { "": bothEdges("10px"), "@media (pointer: coarse)": bothEdges("6px") },
  },
  {
    sheet: "components/shell/Header.css",
    selector: ".cv-app--sidebar .cv-header",
    box: "padding",
    sides: { "": startAwayFromEdge("10px"), "@media (pointer: coarse)": startAwayFromEdge("6px") },
  },
  { sheet: "components/shell/AppUpdateBanner.css", selector: ".cv-update", box: "margin", sides: { "": bothEdges("12px") } },
  {
    sheet: "components/shell/AppUpdateBanner.css",
    selector: ".cv-app--sidebar .cv-update",
    box: "margin",
    sides: { "": startAwayFromEdge("12px") },
  },
  // The scroller pads itself, not the column around it, so a swipe at the screen edge still scrolls.
  { sheet: "components/shell/shell.css", selector: ".cv-scroll", box: "padding", sides: { "": bothEdges() } },
  { sheet: "components/shell/shell.css", selector: ".cv-app--sidebar .cv-scroll", box: "padding", sides: { "": startAwayFromEdge("0") } },
  {
    sheet: "components/shell/ChatLayout.css",
    selector: ".cv-float",
    box: "padding",
    sides: { "": bothEdges("16px"), "@media (max-width: 599.98px)": bothEdges("10px") },
  },
  // Next to the sidebar column the composer and "Jump to latest" start where the messages do.
  { sheet: "components/shell/ChatLayout.css", selector: ".cv-app--sidebar .cv-dock", box: "padding", sides: { "": startAwayFromEdge("16px") } },
  { sheet: "components/shell/ChatLayout.css", selector: ".cv-app--sidebar .cv-float", box: "padding", sides: { "": startAwayFromEdge("16px") } },
  { sheet: "components/shell/ChatLayout.css", selector: ".cv-skip", box: "inset", sides: { "": startEdge("8px") } },
  { sheet: "components/shell/ConversationSidebar.css", selector: ".cv-side__top", box: "padding", sides: { "": startEdge("10px", "10px") } },
  { sheet: "components/shell/ConversationSidebar.css", selector: ".cv-side__search", box: "margin", sides: { "": startEdge("10px", "10px") } },
  { sheet: "components/shell/ConversationSidebar.css", selector: ".cv-side__list", box: "padding", sides: { "": startEdge("8px", "8px") } },
  { sheet: "components/shell/ConversationSidebar.css", selector: ".cv-side__footer", box: "padding", sides: { "": startEdge("8px", "8px") } },
  // Nerd Mode: top bar, pane switcher (narrow screens) and panes.
  {
    sheet: "styles.css",
    selector: ".nerd-topbar",
    box: "padding",
    sides: { "": bothEdges("12px"), "@media (max-width: 599.98px)": bothEdges("8px") },
  },
  { sheet: "styles.css", selector: ".nerd-pane-switcher", box: "margin", sides: { "@media (max-width: 1179.98px)": bothEdges("12px") } },
  { sheet: "styles.css", selector: ".nerd-pane", box: "padding", sides: { "": bothEdges() } },
  // Dialogs. Below 600px a dialog is a full-screen sheet: a phone in portrait, with no side insets.
  {
    sheet: "components/ui/ui.css",
    selector: ".ui-dialog-root",
    box: "padding",
    sides: { "": bothEdges("16px"), "@media (max-width: 599.98px)": () => ({ left: "0", right: "0" }) },
  },
];

/** Rules that use the side insets but have no case above. */
const OTHER_INSET_RULES: { sheet: Sheet; selector: string }[] = [
  // The dock pads both sides by the larger inset.
  { sheet: "components/shell/ChatLayout.css", selector: ".cv-dock" },
];

/** Whether a case expects the side insets, rather than only a side without one. */
const expectsSideInset = ({ sides }: Case): boolean =>
  Object.values(sides).some((expected) =>
    (["ltr", "rtl"] as const).some((dir) => Object.values(expected(dir)).some((value) => usesSideInset(value ?? ""))),
  );

describe("safe-area insets on the sides of the screen", () => {
  it.each(CASES)("$sheet: $selector", ({ sheet, selector, box, sides }) => {
    const rules = styleRules(read(sheet)).filter(
      (rule) => rule.selectors.includes(selector) && Object.keys(horizontal(rule.body, box, "ltr")).length > 0,
    );
    // Every variant (narrow screens, touch screens) is listed, so none drops the insets unnoticed.
    expect(rules.map((rule) => rule.media)).toEqual(Object.keys(sides));
    for (const rule of rules) {
      const expected = sides[rule.media];
      if (!expected) continue;
      for (const dir of ["ltr", "rtl"] as const) {
        expect(horizontal(rule.body, box, dir), `${rule.media || "top level"}, ${dir}`).toEqual(expected(dir));
      }
    }
  });

  it("never gives a side only the inset of the opposite side, in either direction", () => {
    const crossed: string[] = [];
    for (const sheet of SHEETS) {
      for (const rule of styleRules(read(sheet))) {
        for (const box of ["padding", "margin", "inset"] as const) {
          for (const dir of ["ltr", "rtl"] as const) {
            const { left = "", right = "" } = horizontal(rule.body, box, dir);
            const where = `${sheet} ${rule.media} ${rule.selectors.join(", ")} (${box}, ${dir})`.replace(/\s+/g, " ");
            if (left.includes(inset("right")) && !left.includes(inset("left"))) crossed.push(`${where}: left ${left}`);
            if (right.includes(inset("left")) && !right.includes(inset("right"))) crossed.push(`${where}: right ${right}`);
          }
        }
      }
    }
    expect(crossed).toEqual([]);
  });

  it("uses the side insets only in the rules above, so no parent or child of one clears them twice", () => {
    // Every stylesheet under src, not only SHEETS: a rule that starts clearing the insets as well fails
    // here until it is looked at, and then gets a case or a place in OTHER_INSET_RULES.
    const using = new Set<string>();
    for (const sheet of allSheets()) {
      for (const rule of styleRules(read(sheet))) {
        if (usesSideInset(rule.body)) for (const selector of rule.selectors) using.add(`${sheet}: ${selector}`);
      }
    }
    // A case that only takes an inset away (next to the sidebar column) is about a rule without one.
    const listed = [...CASES.filter(expectsSideInset), ...OTHER_INSET_RULES].map(({ sheet, selector }) => `${sheet}: ${selector}`);
    expect([...using].sort()).toEqual([...new Set(listed)].sort());
  });
});
