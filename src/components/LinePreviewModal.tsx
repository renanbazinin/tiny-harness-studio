import { useEffect, useState } from "react";
import { Activity, FileText, X } from "lucide-react";
import type { DocumentMeta, DocumentStore } from "../harness/types";

type LinePreviewModalProps = {
  target: { documentName: string; line: number; endLine?: number } | null;
  documents: DocumentMeta[];
  store: DocumentStore;
  onClose: () => void;
  onInspectInNerd: (target: { documentName: string; line: number; endLine?: number }) => void;
};

export function LinePreviewModal({
  target,
  documents,
  store,
  onClose,
  onInspectInNerd,
}: LinePreviewModalProps) {
  const [lines, setLines] = useState<string[]>([]);
  const [startLine, setStartLine] = useState(1);
  const [docMeta, setDocMeta] = useState<DocumentMeta | null>(null);

  useEffect(() => {
    if (!target) return;
    const lower = target.documentName.toLowerCase();
    const matched = documents.find(
      (d) =>
        d.name.toLowerCase() === lower ||
        d.name.toLowerCase().endsWith(`/${lower}`) ||
        lower.endsWith(`/${d.name.toLowerCase()}`),
    );
    if (!matched) {
      setDocMeta(null);
      setLines([]);
      return;
    }
    setDocMeta(matched);

    let cancelled = false;
    const start = Math.max(1, target.line - 10);
    const end = Math.min(matched.lines, (target.endLine ?? target.line) + 12);
    setStartLine(start);

    store.readLines(matched.id, start, end).then((res) => {
      if (!cancelled) setLines(res);
    });

    return () => {
      cancelled = true;
    };
  }, [target, documents, store]);

  if (!target) return null;

  const endTarget = target.endLine ?? target.line;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            <FileText size={14} style={{ color: "var(--emerald)" }} />
            <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
              {docMeta?.name ?? target.documentName}
            </span>
            <span className="badge badge-emerald mono">
              L{target.line}
              {endTarget !== target.line ? `–L${endTarget}` : ""}
            </span>
          </div>
          <button type="button" className="btn btn-xs btn-ghost" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div className="modal-body" style={{ padding: 0 }}>
          {lines.length === 0 ? (
            <div style={{ padding: 20, color: "var(--text-muted)", fontSize: 12 }}>
              Line preview unavailable for this file.
            </div>
          ) : (
            <div className="line-viewer-body" style={{ maxHeight: 380 }}>
              {lines.map((lineText, idx) => {
                const ln = startLine + idx;
                const isTarget = ln >= target.line && ln <= endTarget;
                return (
                  <div key={ln} className={`code-line ${isTarget ? "highlight-cited" : ""}`}>
                    <span className="code-ln">{ln}</span>
                    <span className="code-txt">{lineText || " "}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="modal-footer" style={{ justifyContent: "space-between" }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              onClose();
              onInspectInNerd(target);
            }}
          >
            <Activity size={13} /> Inspect in Nerd Heatmap
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
