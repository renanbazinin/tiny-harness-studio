/**
 * The instant reports of the chat's logs and CSVs (src/state/fileReport.ts), for the empty chat's
 * report cards (FileReportCard.tsx).
 *
 * - Each file is computed once, into a module-level cache keyed by its id (and its creation time and
 *   size, so a file added again under the same id is computed again): other chats, or the same chat
 *   opened again, show it at once.
 * - Work starts after a yield to the page (the next animation frame, then a task: the paint comes
 *   first, which a timeout alone does not promise), one file at a time, and a CSV yields again
 *   between its scan and its `aggregateTable` pass, so attaching a file paints first and the page
 *   responds between the long steps. Each step still runs on the main thread (a worker comes with
 *   C21); in a background tab the work waits for the tab to be shown (no animation frames there).
 * - A result that lands after the chat changed (or the view went away) updates nothing: the effect
 *   that asked for it was cleaned up. The result is still cached; the next render reads the cache.
 * - Files over the size limit (`needsAnalyzeButton`: 10 MB of log, 2 MB of CSV) wait for
 *   `analyze(id)`, the card's "Analyze file".
 *
 * Only non-empty files whose stored text is loaded (`storedDocsMap`) are listed, at most
 * `MAX_REPORTED_FILES` of them; other formats have no report, and a file whose report found nothing
 * to report on (`kind: "none"`: a CSV without a header row) leaves the list once it is computed.
 */
import { useCallback, useEffect, useReducer, useState } from "react";
import type { DocumentMeta, StoredDocument } from "keyhole-harness";
import { buildFileReport, needsAnalyzeButton, reportKindOf, type FileReport } from "../../state/fileReport";

/** One file of the chat and where its report is. */
export type FileReportEntry =
  | { readonly status: "pending"; readonly meta: DocumentMeta }
  | { readonly status: "gated"; readonly meta: DocumentMeta }
  | { readonly status: "ready"; readonly meta: DocumentMeta; readonly report: FileReport }
  | { readonly status: "failed"; readonly meta: DocumentMeta };

export type FileReports = {
  /** The chat's logs and CSVs, in the chat's order. */
  readonly entries: readonly FileReportEntry[];
  /** Start the report of a file that waits for "Analyze file". */
  readonly analyze: (documentId: string) => void;
};

type Cached = { readonly status: "ready"; readonly report: FileReport } | { readonly status: "failed" };

/** Reports kept for this many files (the least recently shown go first). */
const MAX_CACHED = 128;
/** Files of one chat with a card (well under MAX_CACHED, so the cards shown never push each other out). */
export const MAX_REPORTED_FILES = 32;
const cache = new Map<string, Cached>();
const running = new Map<string, Promise<void>>();

/** The cache key of a file: its id, creation time and size. */
export function reportCacheKey(meta: Pick<DocumentMeta, "id" | "createdAt" | "textBytes">): string {
  return `${meta.id}\u0000${meta.createdAt}\u0000${meta.textBytes}`;
}

function remember(key: string, value: Cached): void {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > MAX_CACHED) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** Forget every cached report (tests). */
export function forgetFileReports(): void {
  cache.clear();
  running.clear();
}

/** Resolves after the page has had a chance to paint: the next animation frame, then a task. */
const yieldToPage = (): Promise<void> =>
  new Promise((resolve) => {
    const task = (): void => void setTimeout(resolve, 0);
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(task);
    else task();
  });

/** Compute the report of `doc` into the cache (once: a second caller waits for the same work). */
function computeReport(doc: StoredDocument): Promise<void> {
  const key = reportCacheKey(doc.meta);
  if (cache.has(key)) return Promise.resolve();
  let job = running.get(key);
  if (!job) {
    job = (async () => {
      await yieldToPage();
      try {
        remember(key, { status: "ready", report: await buildFileReport(doc, { pause: yieldToPage }) });
      } catch {
        remember(key, { status: "failed" });
      } finally {
        running.delete(key);
      }
    })();
    running.set(key, job);
  }
  return job;
}

function entryOf(meta: DocumentMeta, unlocked: ReadonlySet<string>): FileReportEntry {
  const key = reportCacheKey(meta);
  const cached = cache.get(key);
  if (cached) remember(key, cached); // Shown again: the most recent.
  if (cached?.status === "ready") return { status: "ready", meta, report: cached.report };
  if (cached?.status === "failed") return { status: "failed", meta };
  if (needsAnalyzeButton(meta) && !unlocked.has(key)) return { status: "gated", meta };
  return { status: "pending", meta };
}

/**
 * The reports of `chatDocuments` (pass an empty list while they are not shown: nothing is computed
 * then). `storedDocsMap` holds the files' text.
 */
export function useFileReports(
  chatDocuments: readonly DocumentMeta[],
  storedDocsMap: Readonly<Record<string, StoredDocument>>,
): FileReports {
  const [, refresh] = useReducer((count: number) => count + 1, 0);
  const [unlocked, setUnlocked] = useState<ReadonlySet<string>>(() => new Set());

  // The stored document's metadata (the text the report reads), in the chat's order.
  const docs = chatDocuments
    .flatMap((meta) => {
      const doc = storedDocsMap[meta.id];
      return doc && doc.meta.textBytes > 0 && reportKindOf(doc.meta) !== "none" ? [doc] : [];
    })
    .slice(0, MAX_REPORTED_FILES);
  // A report with nothing to show leaves the list (no empty card, no card counted for nothing).
  const entries = docs
    .map((doc) => entryOf(doc.meta, unlocked))
    .filter((entry) => entry.status !== "ready" || entry.report.kind !== "none");
  const pendingKey = entries
    .filter((entry) => entry.status === "pending")
    .map((entry) => entry.meta.id)
    .join("\u0000");

  useEffect(() => {
    if (!pendingKey) return undefined;
    const waiting = pendingKey
      .split("\u0000")
      .map((id) => storedDocsMap[id])
      .filter((doc): doc is StoredDocument => doc !== undefined);
    let cancelled = false;
    void (async () => {
      for (const doc of waiting) {
        if (cancelled) return;
        await computeReport(doc);
        if (!cancelled) refresh();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pendingKey, storedDocsMap]);

  const analyze = useCallback(
    (documentId: string) => {
      const doc = storedDocsMap[documentId];
      if (!doc) return;
      const key = reportCacheKey(doc.meta);
      setUnlocked((previous) => (previous.has(key) ? previous : new Set(previous).add(key)));
    },
    [storedDocsMap],
  );

  return { entries, analyze };
}
