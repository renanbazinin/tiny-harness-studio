/**
 * remark (mdast) and rehype (hast) plugins of the Markdown pipeline (spec §7):
 *
 *   remarkHtmlBreaks     `<br>` written as raw HTML (common in table cells) → a line break
 *   remarkCitationChips  citation markers → `span.md-cite-marker[data-cite]` (rendered as chips);
 *                        inside links, link definitions, code, math and raw HTML the group's
 *                        literal text is put back instead (no button inside <a>)
 *   remarkOpenFence      marks the last code block as still open (`data-open`), so it is not
 *                        highlighted until its fence closes
 *   rehypeAnnotate       direction: `dir="auto"` on p / h* / td / th that have a strong letter,
 *                        an explicit `dir` on ul / ol / table / blockquote; logical cell alignment;
 *                        footnote label ids prefixed per message; images inside links → inert text
 *   rehypeCaret          one `span.md-caret` after the last text that is not code / math, else
 *                        after the last block
 */
import type { Element, ElementContent, Root as HastRoot, Text as HastText } from "hast";
import type { Code, Nodes as MdNodes, PhrasingContent, Root as MdRoot } from "mdast";
import { findAndReplace } from "mdast-util-find-and-replace";
import { SKIP, visit } from "unist-util-visit";
import { decodeMarkerPayload, MARKER_OPEN, MARKER_PATTERN, restoreMarkers } from "./citations";
import { hastDir, type TextDir } from "./dir";

// ---------------------------------------------------------------------------
// remark
// ---------------------------------------------------------------------------

const BR_TAG = /^<br\s*\/?>$/i;
const PHRASING_PARENTS = new Set(["paragraph", "heading", "tableCell", "emphasis", "strong", "delete", "link", "linkReference"]);

/** `<br>` / `<br/>` raw HTML → a hard line break (inside phrasing) or nothing (on its own line). */
export function remarkHtmlBreaks() {
  return (tree: MdRoot): void => {
    visit(tree, "html", (node, index, parent) => {
      if (!parent || index === undefined || !BR_TAG.test(node.value.trim())) return undefined;
      if (PHRASING_PARENTS.has(parent.type)) {
        (parent.children as MdNodes[]).splice(index, 1, { type: "break" });
      } else {
        (parent.children as MdNodes[]).splice(index, 1);
        return [SKIP, index];
      }
      return [SKIP, index + 1];
    });
  };
}

/**
 * Raw HTML is never rendered (spec §7 Safety): every remaining `html` node becomes plain text, in a
 * paragraph when it stands on its own line, so it is escaped, wraps and gets a direction like prose.
 * Runs after `remarkHtmlBreaks` and `remarkCitationChips` (which restores citation text inside it).
 */
export function remarkHtmlAsText() {
  return (tree: MdRoot): void => {
    visit(tree, "html", (node, index, parent) => {
      if (!parent || index === undefined) return undefined;
      const text: PhrasingContent = { type: "text", value: node.value };
      if (PHRASING_PARENTS.has(parent.type)) {
        (parent.children as MdNodes[]).splice(index, 1, text);
      } else {
        (parent.children as MdNodes[]).splice(index, 1, { type: "paragraph", children: [text] });
      }
      return [SKIP, index + 1];
    });
  };
}

/** Put back the literal citation text everywhere inside `node` (values, alt, url, title). */
function restoreAll(node: MdNodes): void {
  visit(node, (child) => {
    const record = child as unknown as Record<string, unknown>;
    for (const field of ["value", "alt", "url", "title"] as const) {
      const value = record[field];
      if (typeof value === "string" && value.includes(MARKER_OPEN)) record[field] = restoreMarkers(value);
    }
  });
}

/** Data a chip needs, serialised into `data-cite`. */
export type ChipData = { name: string | null; from: number; to: number; form: "line" | "row"; label: string };

/** Parse a `data-cite` attribute, or null when it is malformed. */
export function parseChipData(value: unknown): ChipData | null {
  if (typeof value !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed) || parsed.length !== 5) return null;
    const [name, from, to, form, label] = parsed as unknown[];
    if ((name !== null && typeof name !== "string") || typeof from !== "number" || typeof to !== "number") return null;
    if ((form !== "line" && form !== "row") || typeof label !== "string") return null;
    return { name: name as string | null, from, to, form, label };
  } catch {
    return null;
  }
}

/** A chip for a marker; `false` keeps private-use text that is not one of our markers as it is. */
function chipNode(payload: string): PhrasingContent | false {
  const data = decodeMarkerPayload(payload);
  if (!data) return false;
  const chip: ChipData = { name: data.name, from: data.from, to: data.to, form: data.form, label: data.label };
  return {
    type: "emphasis",
    children: [{ type: "text", value: data.label }],
    data: {
      hName: "span",
      hProperties: { className: ["md-cite-marker"], dataCite: JSON.stringify([chip.name, chip.from, chip.to, chip.form, chip.label]) },
    },
  };
}

const NO_CHIP_TYPES = new Set(["link", "linkReference", "definition", "image", "imageReference", "code", "inlineCode", "math", "inlineMath", "html"]);

/** Citation markers → chip nodes, or back to their literal text where a chip cannot go. */
export function remarkCitationChips() {
  return (tree: MdRoot): void => {
    let found = false;
    visit(tree, (node) => {
      if (NO_CHIP_TYPES.has(node.type)) {
        restoreAll(node);
        return SKIP;
      }
      if (node.type === "text" && node.value.includes(MARKER_OPEN)) found = true;
      return undefined;
    });
    if (!found) return;
    findAndReplace(tree, [new RegExp(MARKER_PATTERN.source, "g"), (_match: string, payload: string) => chipNode(payload)]);
  };
}

/** Mark the last code block as open (its fence has not closed yet while streaming). */
export function remarkOpenFence() {
  return (tree: MdRoot): void => {
    let last: Code | undefined;
    visit(tree, "code", (node) => {
      last = node;
    });
    if (!last) return;
    const code: Code = last;
    code.data = { ...code.data, hProperties: { ...(code.data?.hProperties ?? {}), dataOpen: "true" } };
  };
}

// ---------------------------------------------------------------------------
// rehype
// ---------------------------------------------------------------------------

const AUTO_DIR = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6"]);
const EXPLICIT_DIR = new Set(["ul", "ol", "table", "blockquote"]);

function classesOf(node: Element): string[] {
  // Typed as string[], but be lenient with plugins that set a string.
  const value: unknown = node.properties.className;
  return Array.isArray(value) ? value.map(String) : typeof value === "string" ? value.split(/\s+/) : [];
}

function textOfHast(node: Element | HastText | ElementContent): string {
  if (node.type === "text") return node.value;
  if (node.type !== "element") return "";
  return node.children.map((child) => textOfHast(child)).join("");
}

function prefixIds(node: Element, prefix: string): void {
  if (node.properties.id === "footnote-label") node.properties.id = `${prefix}footnote-label`;
  const describedBy = node.properties.ariaDescribedBy;
  if (Array.isArray(describedBy) && describedBy.includes("footnote-label")) {
    node.properties.ariaDescribedBy = describedBy.map((id) => (id === "footnote-label" ? `${prefix}footnote-label` : id));
  }
}

/**
 * Alignment class of a table cell. Markdown's `:--` / `--:` mean the table's start / end (no marker:
 * start). A cell whose own direction (`dir="auto"`) differs from the table's gets the opposite
 * logical side, so a column lines up on the same edge whatever each cell's language is.
 */
export function cellAlignClass(align: unknown, cellDir: TextDir | null, tableDir: TextDir | null): string | null {
  if (align === "center") return "md-align-center";
  const flipped = tableDir !== null && cellDir !== null && cellDir !== tableDir;
  const end = (align === "right") !== flipped;
  if (end) return "md-align-end";
  return align === "left" || flipped ? "md-align-start" : null;
}

type AnnotateContext = { inLink: boolean; prefix: string; tableDir: TextDir | null };

function annotate(parent: Element | HastRoot, context: AnnotateContext): void {
  const children = parent.children as ElementContent[];
  for (let i = 0; i < children.length; i++) {
    const child = children[i]!;
    if (child.type !== "element") continue;
    const tag = child.tagName;
    if (tag === "img" && context.inLink) {
      // A chip link inside a link would nest <a>: keep the alt text only.
      const alt = typeof child.properties.alt === "string" ? child.properties.alt : "";
      children[i] = { type: "element", tagName: "span", properties: { className: ["md-img-alt"] }, children: alt ? [{ type: "text", value: alt }] : [] };
      continue;
    }
    if (tag === "pre" || tag === "code") continue;
    prefixIds(child, context.prefix);
    let next = context;
    if (AUTO_DIR.has(tag)) {
      if (hastDir(child)) child.properties.dir = "auto";
    } else if (tag === "td" || tag === "th") {
      const cellDir = hastDir(child);
      if (cellDir) child.properties.dir = "auto";
      const cls = cellAlignClass(child.properties.align, cellDir, context.tableDir);
      if (cls) child.properties.className = [...classesOf(child), cls];
      delete child.properties.align;
    } else if (EXPLICIT_DIR.has(tag)) {
      const dir = hastDir(child);
      if (dir) child.properties.dir = dir;
      if (tag === "table") next = { ...next, tableDir: dir };
    }
    if (tag === "a" && !context.inLink) next = { ...next, inLink: true };
    annotate(child, next);
  }
}

export type AnnotateOptions = { prefix: string };

/** Direction, alignment, footnote ids and images inside links (see the module comment). */
export function rehypeAnnotate(options: AnnotateOptions) {
  const prefix = options.prefix;
  return (tree: HastRoot): void => {
    annotate(tree, { inLink: false, prefix, tableDir: null });
  };
}

function isLeaf(node: Element): boolean {
  const tag = node.tagName;
  // `sup` only comes from footnote references (raw HTML is text).
  if (tag === "code" || tag === "img" || tag === "input" || tag === "sup") return true;
  if (tag !== "span") return false;
  const classes = classesOf(node);
  return classes.includes("md-cite-marker") || classes.includes("md-img-alt");
}

function isFootnoteBackref(node: Element): boolean {
  return node.tagName === "a" && node.properties.dataFootnoteBackref !== undefined;
}

function isFootnoteSection(node: Element): boolean {
  return node.tagName === "section" && node.properties.dataFootnotes !== undefined;
}

type Spot = { parent: Element; index: number };

function lastSpot(node: Element): Spot | null {
  for (let i = node.children.length - 1; i >= 0; i--) {
    const child = node.children[i]!;
    if (child.type === "text") {
      if (child.value.trim()) return { parent: node, index: i };
      continue;
    }
    if (child.type !== "element" || child.tagName === "pre" || child.tagName === "br" || isFootnoteBackref(child)) continue;
    if (isLeaf(child)) return { parent: node, index: i };
    const inner = lastSpot(child);
    if (inner) return inner;
  }
  return null;
}

function endOffset(node: Element): number {
  return node.position?.end.offset ?? -1;
}

/** Source end of the last footnote definition (the section itself has no position). */
function footnotesEnd(section: Element): number {
  let end = -1;
  visit(section, "element", (node: Element) => {
    if (node.tagName === "li") end = Math.max(end, endOffset(node));
  });
  return end;
}

/** Index of the last top-level element or non-blank text at or before `from`, or -1. */
function lastContentIndex(tree: HastRoot, from: number): number {
  for (let index = from; index >= 0; index--) {
    const node = tree.children[index]!;
    if (node.type === "element" || (node.type === "text" && node.value.trim())) return index;
  }
  return -1;
}

/**
 * The streaming caret: after the last text of the last block (never in code or math, never inside a
 * footnote back link), else after that block. Footnotes are rendered after everything else, so when
 * the text before them was written later (by source position) the caret goes there instead.
 */
export function rehypeCaret() {
  return (tree: HastRoot): void => {
    const caret: Element = {
      type: "element",
      tagName: "span",
      properties: { className: ["md-caret"], ariaHidden: "true" },
      children: [],
    };
    let index = lastContentIndex(tree, tree.children.length - 1);
    if (index < 0) {
      tree.children.push(caret);
      return;
    }
    const lastNode = tree.children[index]!;
    if (lastNode.type === "element" && isFootnoteSection(lastNode)) {
      const before = lastContentIndex(tree, index - 1);
      const previous = before >= 0 ? tree.children[before]! : null;
      if (previous && previous.type === "element" && endOffset(previous) > footnotesEnd(lastNode)) index = before;
    }
    const last = tree.children[index]!;
    if (last.type === "element" && last.tagName !== "pre" && !isLeaf(last)) {
      const spot = lastSpot(last);
      if (spot) {
        spot.parent.children.splice(spot.index + 1, 0, caret);
        return;
      }
    }
    tree.children.splice(index + 1, 0, caret);
  };
}

/** Text content of a hast element (code blocks, math). */
export function hastText(node: Element): string {
  return textOfHast(node);
}

