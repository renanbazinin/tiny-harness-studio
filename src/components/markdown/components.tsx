/**
 * react-markdown component overrides (spec §7, critique render#1 / render#6). Each one drops the
 * `node` prop before spreading. `pre` handles code blocks and display math (remark-math's
 * `code.language-math`), `code` only inline code and inline math. Links open in a new tab, or render
 * as a span when the URL was removed; images are inert chips; spans carry citation chips and the
 * caret; tables scroll inside a labelled region.
 */
import type { Element } from "hast";
import type { ComponentPropsWithoutRef, JSX, MouseEvent, ReactNode } from "react";
import type { Components, ExtraProps } from "react-markdown";
import { useI18n } from "../../i18n";
import { cx } from "../ui/utils";
import { CitationChip } from "./CitationChip";
import { CodeBlockView } from "./CodeBlock";
import { ImageChip } from "./ImageChip";
import { MathView } from "./MathView";
import { hastText, parseChipData } from "./plugins";

type Props<T extends keyof JSX.IntrinsicElements> = ComponentPropsWithoutRef<T> & ExtraProps;

function classList(className: unknown): string[] {
  return typeof className === "string" ? className.split(/\s+/).filter(Boolean) : [];
}

function textOf(children: ReactNode): string {
  if (typeof children === "string") return children;
  if (typeof children === "number") return String(children);
  if (Array.isArray(children)) return children.map((child: ReactNode) => textOf(child)).join("");
  return "";
}

function prefersReducedMotion(): boolean {
  try {
    return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

/** In-message anchors (footnotes): scroll without touching the page URL, and move focus there. */
function jumpToFragment(event: MouseEvent<HTMLAnchorElement>, href: string): void {
  if (typeof document === "undefined") return;
  let id = href.slice(1);
  try {
    id = decodeURIComponent(id);
  } catch {
    // keep the raw id
  }
  const target = document.getElementById(id);
  if (!target) return;
  event.preventDefault();
  target.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
  target.focus({ preventScroll: true });
}

function MarkdownLink({ node: _node, href, children, className, ...rest }: Props<"a">): JSX.Element {
  const { t, dir, locale } = useI18n();
  if (!href) {
    return (
      <span className="md-link md-link--inert" title={t("markdown.link.blocked")}>
        {children}
      </span>
    );
  }
  if (href.startsWith("#")) {
    return (
      <a {...rest} href={href} className={cx("md-link", "md-link--internal", className)} onClick={(event) => jumpToFragment(event, href)}>
        {children}
      </a>
    );
  }
  if (/^mailto:/i.test(href)) {
    return (
      <a {...rest} href={href} className="md-link" rel="noopener noreferrer">
        {children}
      </a>
    );
  }
  // The hint is UI copy: its own `dir` keeps it out of the `dir="auto"` guess of the paragraph or
  // cell around the link (a reply in Hebrew must not turn LTR because of an English hint).
  return (
    <a {...rest} href={href} className="md-link" target="_blank" rel="noopener noreferrer">
      {children}
      <span className="md-sr-only" dir={dir} lang={locale}>{` ${t("markdown.link.newTab")}`}</span>
    </a>
  );
}

function MarkdownImage({ node: _node, src, alt }: Props<"img">): JSX.Element {
  return <ImageChip src={typeof src === "string" ? src : undefined} alt={typeof alt === "string" ? alt : undefined} />;
}

/** Compact variant: no images at all, not even a link to one; the alt text only. */
function CompactImage({ node: _node, alt }: Props<"img">): JSX.Element {
  return <ImageChip alt={typeof alt === "string" ? alt : undefined} />;
}

/** The `language-*` classes of a hast `code` element. */
function codeClasses(code: Element): string[] {
  const value: unknown = code.properties.className;
  return Array.isArray(value) ? value.map(String) : classList(value);
}

/** Formula source shown as code (compact variant: no math rendering). */
function MathSource({ tex, display }: { tex: string; display: boolean }): JSX.Element {
  return display ? (
    <div className="md-math md-math--display md-math--source" dir="ltr">
      <code>{tex}</code>
    </div>
  ) : (
    <code className="md-icode md-math--source" dir="ltr">
      {tex}
    </code>
  );
}

function makePre(renderMath: boolean) {
  return function PreBlock({ node, children }: Props<"pre">): JSX.Element {
    const code = node?.children.find((child): child is Element => child.type === "element" && child.tagName === "code");
    if (!code) {
      return (
        <pre className="md-pre" dir="ltr">
          {children}
        </pre>
      );
    }
    const classes = codeClasses(code);
    const text = hastText(code).replace(/\n$/, "");
    if (classes.includes("language-math")) {
      return renderMath ? <MathView tex={text} display /> : <MathSource tex={text.trim()} display />;
    }
    const language = classes.find((c) => c.startsWith("language-"))?.slice("language-".length);
    const open = code.properties.dataOpen === "true" || code.properties.dataOpen === true;
    return <CodeBlockView code={text} language={language} open={open} />;
  };
}

function makeInlineCode(renderMath: boolean) {
  return function InlineCode({ node: _node, className, children, ...rest }: Props<"code">): JSX.Element {
    if (classList(className).includes("language-math")) {
      const tex = textOf(children);
      return renderMath ? <MathView tex={tex} display={false} /> : <MathSource tex={tex.trim()} display={false} />;
    }
    return (
      <code {...rest} className="md-icode" dir="ltr">
        {children}
      </code>
    );
  };
}

function SpanView({ node: _node, className, children, ...rest }: Props<"span">): JSX.Element {
  const classes = classList(className);
  if (classes.includes("md-cite-marker")) {
    const data = parseChipData((rest as Record<string, unknown>)["data-cite"]);
    if (data) return <CitationChip data={data} />;
    return <span>{children}</span>;
  }
  if (classes.includes("md-caret")) return <span className="md-caret" aria-hidden="true" />;
  return (
    <span {...rest} className={className}>
      {children}
    </span>
  );
}

function TableView({ node: _node, children, ...rest }: Props<"table">): JSX.Element {
  const { t } = useI18n();
  return (
    <div className="md-table-wrap" role="region" aria-label={t("markdown.table")} tabIndex={0} dir={rest.dir}>
      <table {...rest} className="md-table">
        {children}
      </table>
    </div>
  );
}

function TaskBox({ node: _node, type, checked }: Props<"input">): JSX.Element | null {
  const { t } = useI18n();
  if (type !== "checkbox") return null;
  return (
    <input
      type="checkbox"
      className="md-task"
      checked={checked === true}
      disabled
      readOnly
      aria-label={t(checked === true ? "markdown.task.done" : "markdown.task.todo")}
    />
  );
}

function DemotedHeading({ node, children, className, ...rest }: Props<"h1">): JSX.Element {
  return (
    <p {...rest} className={cx("md-hd", className)} data-level={node?.tagName.slice(1)}>
      {children}
    </p>
  );
}

const shared: Components = {
  a: MarkdownLink,
  span: SpanView,
  table: TableView,
  input: TaskBox,
};

/** Overrides for chat replies. */
export const defaultComponents: Components = {
  ...shared,
  img: MarkdownImage,
  pre: makePre(true),
  code: makeInlineCode(true),
};

/**
 * Overrides for compact Markdown (closed reasoning steps): every heading becomes a bold line,
 * images show only their alt text and formulas stay as TeX source.
 */
export const compactComponents: Components = {
  ...shared,
  img: CompactImage,
  pre: makePre(false),
  code: makeInlineCode(false),
  h1: DemotedHeading,
  h2: DemotedHeading,
  h3: DemotedHeading,
  h4: DemotedHeading,
  h5: DemotedHeading,
  h6: DemotedHeading,
};
