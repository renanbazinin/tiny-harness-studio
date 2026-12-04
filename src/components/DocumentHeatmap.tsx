import { useEffect, useRef, useState, type JSX, type MouseEvent } from "react";
import { ChevronLeft, ChevronRight, Eye, FileText } from "lucide-react";
import type { CoverageFileEntry, CoverageMap, DocumentMeta, DocumentPlan, DocumentStore, NumberRange } from "../harness/types";
import { useI18n } from "../i18n/I18nProvider";
import { isolate } from "./shell/logic";
import { IconButton } from "./ui";
import { isRtl } from "./ui/utils";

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

type BandKind = "search" | "read" | "cited";

/** Lines shown at once in the viewer, and how far Previous / Next move. */
const PAGE_LINES = 80;
const PAGE_STEP = 60;

function isLineInRanges(line: number, ranges: readonly NumberRange[] | undefined): boolean {
  if (!ranges) return false;
  for (const [from, to] of ranges) {
    if (line >= from && line <= to) return true;
  }
  return false;
}

/** "L3, L10-12 +4": technical line ranges (always LTR). */
function formatRanges(ranges: readonly NumberRange[]): string {
  const head = ranges
    .slice(0, 6)
    .map(([a, b]) => (a === b ? `L${a}` : `L${a}-${b}`))
    .join(", ");
  return ranges.length > 6 ? `${head} +${ranges.length - 6}` : head;
}

function sameName(a: string, b: string): boolean {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x === y || x.endsWith(`/${y}`) || y.endsWith(`/${x}`);
}

/** Per-file minimaps of searched / read / cited lines, and a line viewer that follows citation jumps. */
export function DocumentHeatmap({ documents, coverage, plan, store, jumpTarget }: DocumentHeatmapProps): JSX.Element {
  const { t, fmt } = useI18n();
  const [selectedDocId, setSelectedDocId] = useState<string>("");
  const [viewStart, setViewStart] = useState<number>(1);
  const [viewEnd, setViewEnd] = useState<number>(PAGE_LINES);
  const [focusLine, setFocusLine] = useState<number | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const focusLineRef = useRef<HTMLDivElement | null>(null);

  // Default to the first searchable (card) file, else the first file.
  useEffect(() => {
    if (documents.length === 0) {
      setSelectedDocId("");
      setLines([]);
      return;
    }
    if (documents.some((d) => d.id === selectedDocId)) return;
    const preferred = plan?.searchable[0]?.id ?? documents[0]?.id ?? "";
    setSelectedDocId(preferred);
    setViewStart(1);
    setViewEnd(Math.min(PAGE_LINES, documents.find((d) => d.id === preferred)?.lines ?? PAGE_LINES));
    setFocusLine(null);
  }, [documents, plan, selectedDocId]);

  // Citation jumps from the chat.
  useEffect(() => {
    if (!jumpTarget || documents.length === 0) return;
    const name = jumpTarget.documentName;
    const match =
      (jumpTarget.documentId ? documents.find((d) => d.id === jumpTarget.documentId) : undefined) ??
      (name ? documents.find((d) => sameName(d.name, name)) : undefined) ??
      documents[0];
    if (!match) return;
    const start = Math.max(1, jumpTarget.line - 20);
    const end = Math.min(match.lines, Math.max(jumpTarget.endLine ?? jumpTarget.line, jumpTarget.line) + 30);
    setSelectedDocId(match.id);
    setViewStart(start);
    setViewEnd(Math.max(start, end));
    setFocusLine(jumpTarget.line);
  }, [jumpTarget, documents]);

  const selectedMeta = documents.find((d) => d.id === selectedDocId);

  useEffect(() => {
    if (!selectedMeta) return;
    let cancelled = false;
    setLoading(true);
    const start = Math.max(1, Math.min(viewStart, selectedMeta.lines));
    const end = Math.max(start, Math.min(viewEnd, selectedMeta.lines));
    store
      .readLines(selectedMeta.id, start, end)
      .then((res) => {
        if (cancelled) return;
        setLines(Array.isArray(res) ? res : []);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setLines([]);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedMeta, viewStart, viewEnd, store]);

  useEffect(() => {
    if (loading || focusLine === null || !focusLineRef.current) return;
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    focusLineRef.current.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
  }, [loading, focusLine, lines]);

  const openRange = (doc: DocumentMeta, start: number, end: number, focus?: number): void => {
    const s = Math.max(1, Math.min(start, doc.lines));
    const e = Math.max(s, Math.min(end, doc.lines));
    setSelectedDocId(doc.id);
    setViewStart(s);
    setViewEnd(e);
    setFocusLine(focus ?? s);
  };

  const handleBarClick = (doc: DocumentMeta, event: MouseEvent<HTMLDivElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect();
    const width = Math.max(rect.width, 1);
    // The bar starts at the inline start: the right edge in right-to-left pages.
    const offset = isRtl(event.currentTarget) ? rect.right - event.clientX : event.clientX - rect.left;
    const ratio = Math.max(0, Math.min(1, offset / width));
    const line = Math.max(1, Math.min(doc.lines, Math.round(ratio * doc.lines) || 1));
    openRange(doc, line - 25, line + 45, line);
  };

  const selectedCoverage: CoverageFileEntry | undefined = selectedMeta ? coverage[selectedMeta.id] : undefined;
  const kindLabel = (kind: BandKind): string => t(`nerd.heatmap.legend.${kind}`);
  const rangeLabel = (from: number, to: number): string =>
    from === to ? t("nerd.heatmap.line", { line: String(from) }) : t("nerd.heatmap.range", { from: String(from), to: String(to) });

  return (
    <div className="nerd-heatmap">
      <div className="nerd-section-head">
        <h3 className="nerd-heading">{t("nerd.heatmap.heading")}</h3>
        <ul className="nerd-heatmap__legend">
          {(["search", "read", "cited"] as const).map((kind) => (
            <li key={kind}>
              <span className={`nerd-swatch nerd-swatch--${kind}`} aria-hidden />
              {kindLabel(kind)}
            </li>
          ))}
        </ul>
      </div>

      {documents.length === 0 ? (
        <p className="nerd-empty">{t("nerd.heatmap.empty")}</p>
      ) : (
        <>
          <ul className="nerd-heatmap__files">
            {documents.map((doc) => {
              const entry = coverage[doc.id];
              const isCard = plan ? plan.searchable.some((d) => d.id === doc.id) : doc.estimatedTokens > 5000;
              const total = Math.max(doc.lines, 1);
              const bands = (ranges: readonly NumberRange[] | undefined, kind: BandKind): JSX.Element[] =>
                (ranges ?? []).map(([from, to], idx) => {
                  const start = ((from - 1) / total) * 100;
                  const size = Math.max(0.8, ((to - from + 1) / total) * 100);
                  const label = `${kindLabel(kind)} · ${rangeLabel(from, to)}`;
                  return (
                    <button
                      key={`${kind}-${idx}`}
                      type="button"
                      className={`nerd-band nerd-band--${kind}`}
                      style={{ insetInlineStart: `${start}%`, inlineSize: `${Math.min(100 - start, size)}%` }}
                      aria-label={label}
                      title={label}
                      onClick={(e) => {
                        e.stopPropagation();
                        openRange(doc, from - 15, to + 35, from);
                      }}
                    />
                  );
                });
              return (
                <li key={doc.id} className={`nerd-heatmap__file${doc.id === selectedDocId ? " is-selected" : ""}`}>
                  <div className="nerd-heatmap__file-head">
                    <FileText size={14} aria-hidden className={isCard ? "nerd-tone-amber" : "nerd-tone-emerald"} />
                    <span className="nerd-file-name" dir="auto" title={doc.name}>
                      {doc.name}
                    </span>
                    <span className={`badge ${isCard ? "badge-amber" : "badge-emerald"}`}>
                      {isCard ? t("nerd.files.placement.card") : t("nerd.files.placement.inline")}
                    </span>
                    <span className="nerd-spacer" />
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      aria-pressed={doc.id === selectedDocId}
                      onClick={() => openRange(doc, 1, PAGE_LINES)}
                    >
                      <Eye size={14} aria-hidden /> {t("nerd.heatmap.open")}
                    </button>
                  </div>
                  <div
                    className="nerd-minimap"
                    title={t("nerd.heatmap.barHint", { name: isolate(doc.name) })}
                    onClick={(e) => handleBarClick(doc, e)}
                  >
                    {bands(entry?.matchedLines, "search")}
                    {bands(entry?.readLines, "read")}
                    {bands(entry?.citedLines, "cited")}
                  </div>
                  <div className="nerd-heatmap__file-meta">
                    <span>
                      {t("nerd.files.lines", { count: doc.lines })} · {t("common.tokensApprox", { count: doc.estimatedTokens })}
                    </span>
                    <span>
                      {entry
                        ? t("nerd.heatmap.counts", {
                            searched: entry.matchedLines.length,
                            read: entry.readLines.length,
                            cited: entry.citedLines.length,
                          })
                        : t("nerd.heatmap.noCoverage")}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>

          {selectedMeta ? (
            <section className="nerd-viewer" aria-label={t("nerd.heatmap.viewerLabel", { name: isolate(selectedMeta.name) })}>
              <div className="nerd-viewer__head">
                <span className="nerd-file-name" dir="auto">
                  {selectedMeta.name}
                </span>
                <span className="badge badge-cyan">
                  {t("nerd.heatmap.viewRange", {
                    from: String(viewStart),
                    to: String(Math.min(viewEnd, selectedMeta.lines)),
                    total: String(selectedMeta.lines),
                  })}
                </span>
                {focusLine !== null ? (
                  <span className="badge badge-emerald">{t("nerd.heatmap.target", { line: String(focusLine) })}</span>
                ) : null}
                <span className="nerd-spacer" />
                <IconButton
                  size="sm"
                  label={t("nerd.heatmap.prev")}
                  icon={<ChevronLeft size={14} aria-hidden className="flip-rtl" />}
                  disabled={viewStart <= 1}
                  onClick={() => {
                    const nextStart = Math.max(1, viewStart - PAGE_STEP);
                    openRange(selectedMeta, nextStart, nextStart + PAGE_LINES - 1);
                  }}
                />
                <IconButton
                  size="sm"
                  label={t("nerd.heatmap.next")}
                  icon={<ChevronRight size={14} aria-hidden className="flip-rtl" />}
                  disabled={viewEnd >= selectedMeta.lines}
                  onClick={() => {
                    const nextStart = Math.min(selectedMeta.lines, viewStart + PAGE_STEP);
                    openRange(selectedMeta, nextStart, nextStart + PAGE_LINES - 1);
                  }}
                />
              </div>

              {selectedCoverage && (selectedCoverage.citedLines.length > 0 || selectedCoverage.readLines.length > 0) ? (
                <div className="nerd-viewer__ranges">
                  {selectedCoverage.citedLines.length > 0 ? (
                    <span className="nerd-tone-emerald">
                      {t("nerd.heatmap.citedRanges")} <code dir="ltr">{formatRanges(selectedCoverage.citedLines)}</code>
                    </span>
                  ) : null}
                  {selectedCoverage.readLines.length > 0 ? (
                    <span className="nerd-tone-cyan">
                      {t("nerd.heatmap.readRanges")} <code dir="ltr">{formatRanges(selectedCoverage.readLines)}</code>
                    </span>
                  ) : null}
                </div>
              ) : null}

              <div className="nerd-lines" dir="ltr">
                {loading ? (
                  <p className="nerd-empty" dir="auto">
                    {t("common.loading")}
                  </p>
                ) : lines.length === 0 ? (
                  <p className="nerd-empty" dir="auto">
                    {t("nerd.heatmap.noLines")}
                  </p>
                ) : (
                  lines.map((lineText, idx) => {
                    const ln = viewStart + idx;
                    const cited = isLineInRanges(ln, selectedCoverage?.citedLines) || ln === focusLine;
                    const matched = isLineInRanges(ln, selectedCoverage?.matchedLines);
                    const read = isLineInRanges(ln, selectedCoverage?.readLines);
                    const tone = cited ? " is-cited" : matched ? " is-search" : read ? " is-read" : "";
                    return (
                      <div key={ln} ref={ln === focusLine ? focusLineRef : undefined} className={`nerd-line${tone}`}>
                        <span className="nerd-line__no">{ln}</span>
                        <span className="nerd-line__text" dir="auto">
                          {lineText || " "}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
