/**
 * A formula (spec §7, critique render#4): typeset by the lazily loaded KaTeX (cached output,
 * `trust: false`), shown as its TeX source in code style until KaTeX has loaded, and as code when it
 * is longer than 4K characters. Always left-to-right and isolated, also inside Hebrew / Arabic text.
 */
import { useEffect, useMemo, type JSX } from "react";
import { CodeBlockView } from "./CodeBlock";
import { getKatex, loadKatex, useMarkdownExtras } from "./extras";
import { MAX_TEX_CHARS } from "./math";

export function MathView({ tex, display }: { tex: string; display: boolean }): JSX.Element {
  const version = useMarkdownExtras();
  const source = tex.trim();
  const tooLong = source.length > MAX_TEX_CHARS;
  useEffect(() => {
    if (!tooLong) void loadKatex();
  }, [tooLong]);
  const html = useMemo(() => {
    if (tooLong) return null;
    const katex = getKatex();
    return katex ? katex.renderTex(source, display) || null : null;
    // `version` changes when KaTeX finishes loading.
  }, [source, display, tooLong, version]);

  if (tooLong) {
    return display ? (
      <CodeBlockView code={source} language="tex" />
    ) : (
      <code className="md-icode" dir="ltr">
        {source}
      </code>
    );
  }
  if (html === null) {
    return display ? (
      <div className="md-math md-math--display md-math--pending" dir="ltr">
        <code>{source}</code>
      </div>
    ) : (
      <code className="md-math md-math--pending" dir="ltr">
        {source}
      </code>
    );
  }
  // KaTeX output (trust: false, escaped by KaTeX).
  return display ? (
    <div className="md-math md-math--display" dir="ltr" dangerouslySetInnerHTML={{ __html: html }} />
  ) : (
    <span className="md-math" dir="ltr" dangerouslySetInnerHTML={{ __html: html }} />
  );
}
