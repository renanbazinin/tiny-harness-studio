/**
 * Markdown for model replies, reasoning steps and other model text (spec §7).
 *
 * The text goes through the pure pipeline (pipeline.ts: cleanup → markup strip → quirk fixes →
 * math → citation markers → tail repair → blocks → size cap → parse-cost guard), then each
 * top-level block is parsed by react-markdown 10 (GFM, math, line breaks), or shown as plain text
 * when the guard found it too costly to parse, and memoised by its source: while a reply streams
 * only the last block re-renders, and rendered blocks are also kept in a small module cache so a
 * remount does not parse them again. `useDeferredValue` lets typing and scrolling win over a flush.
 *
 * Safety: no raw HTML (it shows as text), images are inert chips, only absolute http(s) / mailto
 * links (and the message's own footnote anchors) keep their URL, KaTeX runs with `trust: false`,
 * and only highlight.js / KaTeX output is inserted as HTML.
 */
import type { ElementContent } from "hast";
import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type MemoExoticComponent,
  type ReactElement,
} from "react";
import ReactMarkdown, { type Options as ReactMarkdownOptions, type UrlTransform } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import type { CitationReport } from "../../harness/types";
import { useI18n } from "../../i18n";
import { cx, useIsoLayoutEffect } from "../ui/utils";
import { canonicalName, restoreMarkers } from "./citations";
import { compactComponents, defaultComponents } from "./components";
import { CitationContext, type CitationContextValue, type CitationJumpTarget } from "./context";
import { loadHighlighter, loadKatex, preloadMarkdownExtras as preloadExtras } from "./extras";
import { Lru } from "./lru";
import { prepareMarkdown } from "./pipeline";
import { rehypeAnnotate, rehypeCaret, remarkCitationChips, remarkHtmlAsText, remarkHtmlBreaks, remarkOpenFence } from "./plugins";
import "./markdown.css";

export type { CitationJumpTarget } from "./context";

export type MarkdownProps = {
  text: string;
  /** Stable per message; footnote id prefix. */
  idPrefix?: string;
  citations?: CitationReport;
  knownFileNames?: string[];
  onJumpToCitation?: (target: CitationJumpTarget) => void;
  /** compact = closed reasoning steps. */
  variant?: "default" | "compact";
  streaming?: boolean;
  /** Stopped / length-cut: heal the tail. */
  truncated?: boolean;
};

type PluggableList = NonNullable<ReactMarkdownOptions["remarkPlugins"]>;

/** Everything a block render depends on besides its source. */
type BlockConfig = {
  /** Cache key part: variant, id prefix, locale. */
  key: string;
  options: Omit<ReactMarkdownOptions, "children" | "remarkPlugins" | "rehypePlugins">;
  remarkPlugins: PluggableList;
  openRemarkPlugins: PluggableList;
  rehypePlugins: PluggableList;
  caretRehypePlugins: PluggableList;
};

const DEFAULT_PREFIX = "md-";
const ABSOLUTE_HTTP = /^https?:\/\/[^\s/?#]+/i;

/** Keep only absolute http(s) URLs, mailto: links and this message's own footnote anchors. */
function createUrlTransform(prefix: string): UrlTransform {
  return (url, _key, node) => {
    const value = url.trim();
    if (ABSOLUTE_HTTP.test(value)) return value;
    if (node.tagName !== "a") return "";
    if (/^mailto:[^\s]+$/i.test(value)) return value;
    if (value.startsWith(`#${prefix}`)) return value;
    return "";
  };
}

function footnoteBackContent(_referenceIndex: number, rereferenceIndex: number): ElementContent[] {
  const arrow: ElementContent = {
    type: "element",
    tagName: "span",
    properties: { className: ["md-fn-back"], ariaHidden: "true" },
    children: [{ type: "text", value: "↩" }],
  };
  if (rereferenceIndex <= 1) return [arrow];
  return [arrow, { type: "element", tagName: "sup", properties: {}, children: [{ type: "text", value: String(rereferenceIndex) }] }];
}

function createConfig(variant: "default" | "compact", prefix: string, locale: string, footnoteLabel: string, backLabel: (n: string) => string): BlockConfig {
  const remarkPlugins: PluggableList = [
    [remarkGfm, { singleTilde: false }],
    [remarkMath, { singleDollarTextMath: false }],
    remarkBreaks,
    remarkHtmlBreaks,
    remarkCitationChips,
    remarkHtmlAsText,
  ];
  const rehypePlugins: PluggableList = [[rehypeAnnotate, { prefix }]];
  return {
    key: `${variant}\u0000${prefix}\u0000${locale}`,
    options: {
      components: variant === "compact" ? compactComponents : defaultComponents,
      urlTransform: createUrlTransform(prefix),
      remarkRehypeOptions: {
        clobberPrefix: prefix,
        footnoteLabel,
        footnoteLabelTagName: "h2",
        footnoteLabelProperties: { className: ["md-footnotes__label"] },
        footnoteBackLabel: (referenceIndex: number, rereferenceIndex: number) =>
          backLabel(`${referenceIndex + 1}${rereferenceIndex > 1 ? `-${rereferenceIndex}` : ""}`),
        footnoteBackContent,
      },
    },
    remarkPlugins,
    openRemarkPlugins: [...remarkPlugins, remarkOpenFence],
    rehypePlugins,
    caretRehypePlugins: [...rehypePlugins, rehypeCaret],
  };
}

/** Rendered blocks by config key + source (finished blocks only). */
const blockCache = new Lru<string, ReactElement>(2_000, 4_000_000);

/**
 * Messages (by `idPrefix`) whose "Render full Markdown" was pressed, so the choice survives a
 * remount (switching chats or views and back).
 */
const expandedMessages = new Lru<string, true>(200);

/** A block as the text it was written as (parser failure, or too costly to parse). */
function plainBlock(source: string, caret: boolean): ReactElement {
  return (
    <p className="md-plain" dir="auto">
      {restoreMarkers(source)}
      {caret ? <span className="md-caret" aria-hidden="true" /> : null}
    </p>
  );
}

function renderBlock(source: string, config: BlockConfig, caret: boolean, open: boolean, plain: boolean): ReactElement {
  if (plain) return plainBlock(source, caret);
  const cacheable = !caret && !open;
  const key = cacheable ? `${config.key}\u0001${source}` : "";
  if (cacheable) {
    const hit = blockCache.get(key);
    if (hit) return hit;
  }
  let element: ReactElement;
  try {
    element = ReactMarkdown({
      ...config.options,
      children: source,
      remarkPlugins: open ? config.openRemarkPlugins : config.remarkPlugins,
      rehypePlugins: caret ? config.caretRehypePlugins : config.rehypePlugins,
    });
  } catch {
    // A parser failure must not blank the message: show this block as plain text.
    element = plainBlock(source, caret);
  }
  if (cacheable) blockCache.set(key, element, source.length);
  return element;
}

type BlockProps = { source: string; config: BlockConfig; caret: boolean; open: boolean; plain: boolean };

/** One top-level block; re-renders only when its source (or caret / open / plain state) changes. */
const MarkdownBlock = memo(function MarkdownBlock({ source, config, caret, open, plain }: BlockProps): ReactElement {
  return renderBlock(source, config, caret, open, plain);
});

/** Known file names plus the documents of the citation report, as one stable key. */
function namesKeyOf(knownFileNames: readonly string[] | undefined, report: CitationReport | undefined): string {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (name: unknown) => {
    if (typeof name !== "string" || !name.trim()) return;
    const key = canonicalName(name);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(name);
  };
  for (const name of knownFileNames ?? []) add(name);
  for (const citation of report?.citations ?? []) add(citation.document);
  return out.join("\u0000");
}

function MarkdownImpl({
  text,
  idPrefix,
  citations,
  knownFileNames,
  onJumpToCitation,
  variant = "default",
  streaming = false,
  truncated = false,
}: MarkdownProps): JSX.Element {
  const { t, locale, dir: uiDir } = useI18n();
  const [full, setFull] = useState(() => idPrefix !== undefined && expandedMessages.get(idPrefix) === true);
  const renderFull = useCallback(() => {
    if (idPrefix) expandedMessages.set(idPrefix, true);
    setFull(true);
  }, [idPrefix]);

  // One consistent snapshot of the inputs, deferred so input and scrolling win over a flush.
  const input = useMemo(() => ({ text: typeof text === "string" ? text : "", streaming, truncated }), [text, streaming, truncated]);
  const current = useDeferredValue(input);

  const namesKey = namesKeyOf(knownFileNames, citations);
  const names = useMemo(() => (namesKey ? namesKey.split("\u0000") : undefined), [namesKey]);

  const prepared = useMemo(
    () => prepareMarkdown(current.text, { streaming: current.streaming, truncated: current.truncated, knownFileNames: names, full }),
    [current, names, full],
  );

  // The compact variant shows formulas as TeX source, so it never needs KaTeX.
  const needsKatex = prepared.hasMath && variant !== "compact";
  useEffect(() => {
    if (needsKatex) void loadKatex();
  }, [needsKatex]);
  useEffect(() => {
    if (prepared.hasCode) void loadHighlighter();
  }, [prepared.hasCode]);

  const jumpRef = useRef(onJumpToCitation);
  useIsoLayoutEffect(() => {
    jumpRef.current = onJumpToCitation;
  });
  const jump = useCallback((target: CitationJumpTarget) => jumpRef.current?.(target), []);
  const canJump = onJumpToCitation !== undefined;
  const context = useMemo<CitationContextValue>(() => ({ report: citations, canJump, jump }), [citations, canJump, jump]);

  const prefix = idPrefix || DEFAULT_PREFIX;
  const config = useMemo(
    () => createConfig(variant, prefix, locale, t("markdown.footnotes"), (n) => t("markdown.footnoteBack", { n })),
    [variant, prefix, locale, t],
  );

  const live = current.streaming;
  const lastBlock = prepared.blocks.length - 1;
  const caretInBlocks = live && prepared.rest === null && lastBlock >= 0;

  return (
    <div
      className={cx("md-body", "md-root", variant === "compact" && "md-root--compact", live && "md-root--streaming")}
      dir={prepared.dir ?? undefined}
      data-variant={variant}
    >
      <CitationContext.Provider value={context}>
        {prepared.blocks.map((block, index) => (
          <MarkdownBlock
            key={index}
            source={block.source}
            config={config}
            caret={caretInBlocks && index === lastBlock}
            open={prepared.openFence && index === lastBlock}
            plain={block.plain === true}
          />
        ))}
      </CitationContext.Provider>
      {live && prepared.rest === null && lastBlock < 0 ? <span className="md-caret" aria-hidden="true" /> : null}
      {prepared.rest !== null ? (
        <div className="md-overflow">
          {/* UI copy: the app's direction and language, not the reply's. */}
          <div className="md-overflow__bar" role="note" dir={uiDir} lang={locale}>
            <span className="md-overflow__text">{t("markdown.plainRest", { count: prepared.restLines })}</span>
            <button type="button" className="md-overflow__button" onClick={renderFull}>
              {t("markdown.renderFull")}
            </button>
          </div>
          <div className="md-plain" dir="auto">
            {prepared.rest}
            {live ? <span className="md-caret" aria-hidden="true" /> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Renders model Markdown (see the module comment). Memoised: pass stable props. */
export const Markdown: MemoExoticComponent<(props: MarkdownProps) => JSX.Element> = memo(MarkdownImpl);

/** Loads the lazy extras (syntax highlighting, KaTeX) so SSR tests render them synchronously. */
export function preloadMarkdownExtras(): Promise<void> {
  return preloadExtras();
}

/** Drop cached block renders and remembered "Render full Markdown" choices (tests). */
export function clearMarkdownCache(): void {
  blockCache.clear();
  expandedMessages.clear();
}

/**
 * Render the message with this `idPrefix` in full from its next mount, as if "Render full Markdown"
 * had been pressed (also used by tests to reach the full-render path).
 */
export function expandMarkdown(idPrefix: string): void {
  if (idPrefix) expandedMessages.set(idPrefix, true);
}
