/**
 * A code block (spec §7): header with the language and a Copy button (check-mark feedback),
 * horizontal scrolling, always left-to-right. Colours come from the lazily loaded highlight.js
 * (cached; never for an unclosed fence while streaming or for code over 20K characters). Every
 * fallback renders the code as a text child; only highlight.js output is inserted as HTML.
 */
import { Check, Copy } from "lucide-react";
import { useEffect, useMemo, type JSX } from "react";
import { useI18n } from "../../i18n";
import { useCopyFeedback } from "../../lib/clipboard";
import { IconButton } from "../ui";
import { cx } from "../ui/utils";
import { getHighlighter, loadHighlighter, useMarkdownExtras } from "./extras";
import { isHighlightable } from "./languages";
import "./markdown.css";

export type CodeBlockProps = { code: string; language?: string; maxHeight?: number; showHeader?: boolean };

export type CodeBlockViewProps = CodeBlockProps & {
  /** The fence is still open while streaming: no colours yet. */
  open?: boolean;
};

/** Language label as written ("tsx", "c#"), trimmed and lower-cased; undefined when none. */
function languageOf(language: string | undefined): string | undefined {
  const lang = language?.trim().toLowerCase();
  return lang ? lang : undefined;
}

/** Code block with an `open` flag (used by the Markdown renderer). */
export function CodeBlockView({ code, language, maxHeight, showHeader = true, open = false }: CodeBlockViewProps): JSX.Element {
  const { t } = useI18n();
  const [copied, copy] = useCopyFeedback();
  const version = useMarkdownExtras();
  const lang = languageOf(language);
  const colour = !open && isHighlightable(lang);
  useEffect(() => {
    if (colour) void loadHighlighter();
  }, [colour]);
  const html = useMemo(() => {
    if (!colour) return null;
    return getHighlighter()?.highlightCode(code, lang) ?? null;
    // `version` changes when the highlighter finishes loading.
  }, [code, lang, colour, version]);
  const copyLabel = copied ? t("common.copied") : t("markdown.code.copy");

  return (
    <div className={cx("md-codeblock", open && "md-codeblock--open", !showHeader && "md-codeblock--bare")} dir="ltr" data-language={lang}>
      {showHeader ? (
        <div className="md-codeblock__head">
          <span className="md-codeblock__lang">{lang ?? t("markdown.code.untitled")}</span>
          <IconButton
            size="sm"
            className={cx("md-codeblock__copy", copied && "md-codeblock__copy--done")}
            label={copyLabel}
            icon={copied ? <Check size={14} /> : <Copy size={14} />}
            onClick={() => void copy(code)}
          />
          <span className="md-sr-only" aria-live="polite">
            {copied ? t("common.copied") : ""}
          </span>
        </div>
      ) : null}
      <pre className="md-codeblock__pre" tabIndex={0} style={maxHeight !== undefined ? { maxBlockSize: maxHeight } : undefined}>
        {html !== null ? (
          <code className={cx("hljs", lang && `language-${lang}`)} dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <code className={lang ? `language-${lang}` : undefined}>{code}</code>
        )}
      </pre>
    </div>
  );
}

/** A code block, always left-to-right. */
export function CodeBlock(props: CodeBlockProps): JSX.Element {
  return <CodeBlockView {...props} />;
}
