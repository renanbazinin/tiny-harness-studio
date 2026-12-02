import { Fragment, type ReactNode } from "react";
import { CheckCircle2, AlertTriangle, MapPin } from "lucide-react";
import type { CitationReport } from "../harness/types";

type CitationJumpPayload = {
  documentName: string;
  line: number;
  endLine?: number;
};

type MarkdownWithCitationsProps = {
  text: string;
  citations?: CitationReport;
  onJumpToCitation: (target: CitationJumpPayload) => void;
};

// Matches (filename.ext L123), (filename.ext L10-L25), (filename.ext L10-25), (filename.ext row 12)
const CITATION_RE = /\(([A-Za-z0-9_.\-/]+?\.[A-Za-z0-9]+)\s+(?:(L)(\d+)(?:\s*-\s*L?(\d+))?|(rows?)\s+(\d+)(?:\s*-\s*(\d+))?)\)/gi;

function lookupCitationStatus(
  docName: string,
  from: number,
  to: number,
  report?: CitationReport,
): "verified" | "unverified" | "neutral" {
  if (!report) return "neutral";
  const lower = docName.toLowerCase();
  const matches = report.citations.filter((c) => {
    const cName = (c.document ?? "").toLowerCase();
    return (
      (cName === lower || cName.endsWith(`/${lower}`) || lower.endsWith(`/${cName}`)) &&
      c.from === from &&
      c.to === to
    );
  });
  if (matches.some((m) => m.status === "unsupported")) return "unverified";
  if (matches.some((m) => m.status === "supported")) return "verified";

  const unsupportedLine = report.unsupported.some((u) => {
    const uName = u.document.toLowerCase();
    return (uName === lower || uName.endsWith(`/${lower}`)) && u.line >= from && u.line <= to;
  });
  if (unsupportedLine) return "unverified";

  return report.checked > 0 ? "neutral" : "neutral";
}

function renderInlineFormatting(
  line: string,
  keyPrefix: string,
  citations: CitationReport | undefined,
  onJumpToCitation: (target: CitationJumpPayload) => void,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  // Split first by inline code `...` so code spans aren't parsed as citations/bold
  const parts = line.split(/(`[^`]+`)/g);

  parts.forEach((part, pIdx) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
      nodes.push(
        <code key={`${keyPrefix}-c-${pIdx}`} className="inline-code">
          {part.slice(1, -1)}
        </code>,
      );
      return;
    }

    // Parse citations inside non-code text
    let lastIndex = 0;
    CITATION_RE.lastIndex = 0;
    let m: RegExpExecArray | null;

    const pushFormattedText = (chunk: string, chunkKey: string) => {
      // Bold **text**
      const boldParts = chunk.split(/(\*\*[^*]+\*\*)/g);
      boldParts.forEach((bp, bIdx) => {
        if (bp.startsWith("**") && bp.endsWith("**") && bp.length > 4) {
          nodes.push(<strong key={`${chunkKey}-b-${bIdx}`}>{bp.slice(2, -2)}</strong>);
        } else if (bp) {
          nodes.push(<Fragment key={`${chunkKey}-t-${bIdx}`}>{bp}</Fragment>);
        }
      });
    };

    while ((m = CITATION_RE.exec(part)) !== null) {
      if (m.index > lastIndex) {
        pushFormattedText(part.slice(lastIndex, m.index), `${keyPrefix}-${pIdx}-pre-${m.index}`);
      }
      const docName = m[1] ?? "";
      const isRow = Boolean(m[5]);
      const from = Number(isRow ? m[6] : m[3]);
      const to = Number((isRow ? m[7] : m[4]) ?? from);
      const status = lookupCitationStatus(docName, from, to, citations);

      nodes.push(
        <button
          key={`${keyPrefix}-${pIdx}-cit-${m.index}`}
          type="button"
          className={`citation-chip ${status}`}
          title={
            status === "verified"
              ? `Verified against tool evidence — jump to ${docName} line ${from}`
              : status === "unverified"
                ? `Unverified line citation — click to inspect ${docName} line ${from}`
                : `Jump to ${docName} line ${from}`
          }
          onClick={() => onJumpToCitation({ documentName: docName, line: from, endLine: to })}
        >
          {status === "verified" ? (
            <CheckCircle2 size={11} />
          ) : status === "unverified" ? (
            <AlertTriangle size={11} />
          ) : (
            <MapPin size={11} />
          )}
          <span>{m[0].slice(1, -1)}</span>
        </button>,
      );

      lastIndex = m.index + m[0].length;
    }

    if (lastIndex < part.length) {
      pushFormattedText(part.slice(lastIndex), `${keyPrefix}-${pIdx}-tail`);
    }
  });

  return nodes;
}

export function MarkdownWithCitations({
  text,
  citations,
  onJumpToCitation,
}: MarkdownWithCitationsProps) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];

  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const raw = lines[i] ?? "";
    const trimmed = raw.trim();

    // Fenced code block
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !(lines[i] ?? "").trim().startsWith("```")) {
        codeLines.push(lines[i] ?? "");
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(
        <pre key={`blk-${blockKey++}`} className="code-block" data-lang={lang || undefined}>
          <code>{codeLines.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    // Blank line
    if (!trimmed) {
      i++;
      continue;
    }

    // Heading
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1]?.length ?? 3;
      const content = renderInlineFormatting(
        headingMatch[2] ?? "",
        `h-${blockKey}`,
        citations,
        onJumpToCitation,
      );
      if (level === 1) blocks.push(<h1 key={`blk-${blockKey++}`} dir="auto">{content}</h1>);
      else if (level === 2) blocks.push(<h2 key={`blk-${blockKey++}`} dir="auto">{content}</h2>);
      else if (level === 3) blocks.push(<h3 key={`blk-${blockKey++}`} dir="auto">{content}</h3>);
      else blocks.push(<h4 key={`blk-${blockKey++}`} dir="auto">{content}</h4>);
      i++;
      continue;
    }

    // Markdown table
    if (
      trimmed.startsWith("|") &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|/.test(lines[i + 1] ?? "")
    ) {
      const parseRow = (row: string) =>
        row
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());

      const headers = parseRow(raw);
      i += 2; // skip header and separator
      const rows: string[][] = [];
      while (i < lines.length && (lines[i] ?? "").trim().startsWith("|")) {
        rows.push(parseRow(lines[i] ?? ""));
        i++;
      }
      blocks.push(
        <div key={`blk-${blockKey++}`} className="md-table-wrap">
          <table>
            <thead>
              <tr>
                {headers.map((h, hIdx) => (
                  <th key={hIdx}>
                    {renderInlineFormatting(h, `th-${blockKey}-${hIdx}`, citations, onJumpToCitation)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, rIdx) => (
                <tr key={rIdx}>
                  {r.map((cell, cIdx) => (
                    <td key={cIdx}>
                      {renderInlineFormatting(
                        cell,
                        `td-${blockKey}-${rIdx}-${cIdx}`,
                        citations,
                        onJumpToCitation,
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i] ?? "")) {
        items.push((lines[i] ?? "").trim().replace(/^[-*•]\s+/, ""));
        i++;
      }
      blocks.push(
        <ul key={`blk-${blockKey++}`}>
          {items.map((item, idx) => (
            <li key={idx} dir="auto">
              {renderInlineFormatting(item, `ul-${blockKey}-${idx}`, citations, onJumpToCitation)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i] ?? "")) {
        items.push((lines[i] ?? "").trim().replace(/^\d+\.\s+/, ""));
        i++;
      }
      blocks.push(
        <ol key={`blk-${blockKey++}`}>
          {items.map((item, idx) => (
            <li key={idx} dir="auto">
              {renderInlineFormatting(item, `ol-${blockKey}-${idx}`, citations, onJumpToCitation)}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph (collect consecutive plain lines)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = (lines[i] ?? "").trim();
      if (
        !cur ||
        cur.startsWith("```") ||
        /^#{1,4}\s+/.test(cur) ||
        /^[-*•]\s+/.test(cur) ||
        /^\d+\.\s+/.test(cur) ||
        cur.startsWith("|")
      ) {
        break;
      }
      paraLines.push(lines[i] ?? "");
      i++;
    }
    blocks.push(
      <p key={`blk-${blockKey++}`} dir="auto">
        {paraLines.map((pl, pIdx) => (
          <Fragment key={pIdx}>
            {pIdx > 0 && <br />}
            {renderInlineFormatting(pl, `p-${blockKey}-${pIdx}`, citations, onJumpToCitation)}
          </Fragment>
        ))}
      </p>,
    );
  }

  return <div className="md-body">{blocks}</div>;
}
