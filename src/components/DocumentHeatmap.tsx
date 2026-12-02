import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Eye, FileSearch, FileText } from "lucide-react";
import type {
  CoverageFileEntry,
  CoverageMap,
  DocumentMeta,
  DocumentPlan,
  DocumentStore,
  NumberRange,
} from "../harness/types";

export type LineJumpTarget = {
  documentId?: string;
  documentName?: string;
  line: number;
  endLine?: number;
  nonce: number;
};

type DocumentHeatmapProps = {
  documents: DocumentMeta[];
  coverage: CoverageMap;
  plan: DocumentPlan | null;
  store: DocumentStore;
  jumpTarget: LineJumpTarget | null;
};

function isLineInRanges(line: number, ranges: NumberRange[]): boolean {
  for (const [from, to] of ranges) {
    if (line >= from && line <= to) return true;
  }
  return false;
}

function formatRanges(ranges: NumberRange[]): string {
  if (ranges.length === 0) return "none";
  return ranges
    .slice(0, 6)
    .map(([a, b]) => (a === b ? `L${a}` : `L${a}-${b}`))
    .join(", ") + (ranges.length > 6 ? ` +${ranges.length - 6}` : "");
}

export function DocumentHeatmap({
  documents,
  coverage,
  plan,
  store,
  jumpTarget,
}: DocumentHeatmapProps) {
  const [selectedDocId, setSelectedDocId] = useState<string>("");
  const [viewStart, setViewStart] = useState<number>(1);
  const [viewEnd, setViewEnd] = useState<number>(80);
  const [focusLine, setFocusLine] = useState<number | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const focusLineRef = useRef<HTMLDivElement | null>(null);

  // Default to first large/card document, or first document
  useEffect(() => {
    if (documents.length === 0) {
      setSelectedDocId("");
      setLines([]);
      return;
    }
    const stillExists = documents.some((d) => d.id === selectedDocId);
    if (!stillExists) {
      const preferred =
        plan?.searchable[0]?.id ?? documents[0]?.id ?? "";
      setSelectedDocId(preferred);
      setViewStart(1);
      setViewEnd(Math.min(80, documents.find((d) => d.id === preferred)?.lines ?? 80));
      setFocusLine(null);
    }
  }, [documents, plan, selectedDocId]);

  // Respond to citation chip jumps from ChatPane
  useEffect(() => {
    if (!jumpTarget || documents.length === 0) return;
    const match =
      (jumpTarget.documentId && documents.find((d) => d.id === jumpTarget.documentId)) ||
      (jumpTarget.documentName &&
        documents.find(
          (d) =>
            d.name.toLowerCase() === jumpTarget.documentName!.toLowerCase() ||
            d.name.toLowerCase().endsWith(`/${jumpTarget.documentName!.toLowerCase()}`),
        )) ||
      documents[0];
    if (!match) return;

    const targetStart = Math.max(1, jumpTarget.line - 20);
    const targetEnd = Math.min(
      match.lines,
      Math.max(jumpTarget.endLine ?? jumpTarget.line, jumpTarget.line) + 30,
    );
    setSelectedDocId(match.id);
    setViewStart(targetStart);
    setViewEnd(Math.max(targetStart, targetEnd));
    setFocusLine(jumpTarget.line);
  }, [jumpTarget, documents]);

  const selectedMeta = documents.find((d) => d.id === selectedDocId);

  useEffect(() => {
    if (!selectedMeta) return;
    let cancelled = false;
    setLoading(true);
    const clampedStart = Math.max(1, Math.min(viewStart, selectedMeta.lines));
    const clampedEnd = Math.max(clampedStart, Math.min(viewEnd, selectedMeta.lines));

    store
      .readLines(selectedMeta.id, clampedStart, clampedEnd)
      .then((res) => {
        if (!cancelled) {
          setLines(res);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLines([]);
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selectedMeta, viewStart, viewEnd, store]);

  useEffect(() => {
    if (!loading && focusLine !== null && focusLineRef.current) {
      focusLineRef.current.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [loading, focusLine, lines]);

  const openRange = (doc: DocumentMeta, start: number, end: number, focus?: number) => {
    const s = Math.max(1, Math.min(start, doc.lines));
    const e = Math.max(s, Math.min(end, doc.lines));
    setSelectedDocId(doc.id);
    setViewStart(s);
    setViewEnd(e);
    setFocusLine(focus ?? s);
  };

  const handleBarClick = (doc: DocumentMeta, clientX: number, rect: DOMRect) => {
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(rect.width, 1)));
    const approxLine = Math.max(1, Math.min(doc.lines, Math.round(ratio * doc.lines) || 1));
    openRange(doc, Math.max(1, approxLine - 25), Math.min(doc.lines, approxLine + 45), approxLine);
  };

  const selectedCoverage: CoverageFileEntry | undefined = selectedMeta
    ? coverage[selectedMeta.id]
    : undefined;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* Legend */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
        <div className="section-header">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <FileSearch size={13} /> Coverage Heatmap
          </span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 11 }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "#fbbf24" }}>
            <span className="swatch" style={{ background: "var(--amber)" }} /> Searched
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "#22d3ee" }}>
            <span className="swatch" style={{ background: "var(--cyan)" }} /> Read
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "#34d399" }}>
            <span className="swatch" style={{ background: "var(--emerald)" }} /> Cited
          </span>
        </div>
      </div>

      {documents.length === 0 ? (
        <div
          style={{
            padding: 18,
            borderRadius: "var(--radius-md)",
            border: "1px dashed var(--border-default)",
            textAlign: "center",
            color: "var(--text-muted)",
            fontSize: 12,
          }}
        >
          Load documents to inspect line coverage minimaps and jump to verified citations.
        </div>
      ) : (
        <>
          {/* Minimap Cards */}
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {documents.map((doc) => {
              const entry = coverage[doc.id];
              const isCard = plan
                ? plan.searchable.some((d) => d.id === doc.id)
                : doc.estimatedTokens > 5000;
              const isSelected = doc.id === selectedDocId;
              const total = Math.max(doc.lines, 1);

              const renderBands = (
                ranges: NumberRange[],
                kind: "search" | "read" | "cited",
              ) =>
                ranges.map(([from, to], idx) => {
                  const left = ((from - 1) / total) * 100;
                  const width = Math.max(0.8, ((to - from + 1) / total) * 100);
                  return (
                    <button
                      key={`${kind}-${idx}-${from}-${to}`}
                      type="button"
                      className={`minimap-band ${kind}`}
                      style={{ left: `${left}%`, width: `${Math.min(100 - left, width)}%` }}
                      title={`${kind.toUpperCase()} L${from}${to !== from ? `-${to}` : ""} in ${doc.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        openRange(
                          doc,
                          Math.max(1, from - 15),
                          Math.min(doc.lines, to + 35),
                          from,
                        );
                      }}
                    />
                  );
                });

              return (
                <div
                  key={doc.id}
                  className="heatmap-card"
                  style={{
                    borderColor: isSelected ? "rgba(56, 189, 248, 0.5)" : undefined,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
                      <FileText size={13} style={{ color: isCard ? "var(--amber)" : "var(--emerald)", flexShrink: 0 }} />
                      <span className="mono" style={{ fontWeight: 600, fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {doc.name}
                      </span>
                      <span className={`badge ${isCard ? "badge-amber" : "badge-emerald"}`}>
                        {isCard ? "CARD" : "INLINE"}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-xs"
                      onClick={() => openRange(doc, 1, Math.min(80, doc.lines))}
                    >
                      <Eye size={11} /> Inspect
                    </button>
                  </div>

                  <div
                    className="minimap-bar"
                    title={`Click anywhere on ${doc.name} (${doc.lines} lines) to jump`}
                    onClick={(e) => handleBarClick(doc, e.clientX, e.currentTarget.getBoundingClientRect())}
                  >
                    {entry && renderBands(entry.matchedLines, "search")}
                    {entry && renderBands(entry.readLines, "read")}
                    {entry && renderBands(entry.citedLines, "cited")}
                  </div>

                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 11, color: "var(--text-muted)", flexWrap: "wrap" }}>
                    <span className="mono">
                      {doc.lines.toLocaleString()} lines · {doc.estimatedTokens.toLocaleString()} tok
                    </span>
                    {entry ? (
                      <span className="mono">
                        S:{entry.matchedLines.length} · R:{entry.readLines.length} · C:{entry.citedLines.length}
                      </span>
                    ) : (
                      <span>No tool coverage yet</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Line Viewer */}
          {selectedMeta && (
            <div className="line-viewer">
              <div className="line-viewer-head">
                <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                  <span className="mono" style={{ fontWeight: 600, fontSize: 12 }}>
                    {selectedMeta.name}
                  </span>
                  <span className="badge badge-cyan mono">
                    L{viewStart}–{Math.min(viewEnd, selectedMeta.lines)} / {selectedMeta.lines}
                  </span>
                  {focusLine !== null && (
                    <span className="badge badge-emerald mono">Target L{focusLine}</span>
                  )}
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <button
                    type="button"
                    className="btn btn-xs"
                    disabled={viewStart <= 1}
                    onClick={() => {
                      const nextStart = Math.max(1, viewStart - 60);
                      openRange(selectedMeta, nextStart, Math.min(selectedMeta.lines, nextStart + 79));
                    }}
                  >
                    <ChevronLeft size={12} /> Prev
                  </button>
                  <button
                    type="button"
                    className="btn btn-xs"
                    disabled={viewEnd >= selectedMeta.lines}
                    onClick={() => {
                      const nextStart = Math.min(selectedMeta.lines, viewStart + 60);
                      openRange(selectedMeta, nextStart, Math.min(selectedMeta.lines, nextStart + 79));
                    }}
                  >
                    Next <ChevronRight size={12} />
                  </button>
                </div>
              </div>

              {selectedCoverage &&
                (selectedCoverage.citedLines.length > 0 || selectedCoverage.readLines.length > 0) && (
                  <div
                    style={{
                      padding: "5px 11px",
                      borderBottom: "1px solid var(--border-subtle)",
                      background: "rgba(13, 19, 29, 0.7)",
                      fontSize: 10.5,
                      color: "var(--text-secondary)",
                      display: "flex",
                      gap: 10,
                      flexWrap: "wrap",
                    }}
                  >
                    {selectedCoverage.citedLines.length > 0 && (
                      <span className="mono" style={{ color: "#34d399" }}>
                        Cited: {formatRanges(selectedCoverage.citedLines)}
                      </span>
                    )}
                    {selectedCoverage.readLines.length > 0 && (
                      <span className="mono" style={{ color: "#22d3ee" }}>
                        Read: {formatRanges(selectedCoverage.readLines)}
                      </span>
                    )}
                  </div>
                )}

              <div className="line-viewer-body">
                {loading ? (
                  <div style={{ padding: 14, color: "var(--text-muted)" }}>Loading lines...</div>
                ) : lines.length === 0 ? (
                  <div style={{ padding: 14, color: "var(--text-muted)" }}>No lines in range.</div>
                ) : (
                  lines.map((lineText, idx) => {
                    const ln = viewStart + idx;
                    const isCited =
                      (selectedCoverage && isLineInRanges(ln, selectedCoverage.citedLines)) ||
                      ln === focusLine;
                    const isRead =
                      selectedCoverage && isLineInRanges(ln, selectedCoverage.readLines);
                    const isMatch =
                      selectedCoverage && isLineInRanges(ln, selectedCoverage.matchedLines);

                    const cls = isCited
                      ? "highlight-cited"
                      : isMatch
                        ? "highlight-search"
                        : isRead
                          ? "highlight-read"
                          : "";

                    return (
                      <div
                        key={ln}
                        ref={ln === focusLine ? focusLineRef : undefined}
                        className={`code-line ${cls}`}
                      >
                        <span className="code-ln">{ln}</span>
                        <span className="code-txt">{lineText || " "}</span>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
