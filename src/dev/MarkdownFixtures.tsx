/**
 * Dev-only Markdown fixtures page (`?md-fixtures`, spec §3 / §7, critique render MISSING IDEA 6):
 * every file in test/fixtures/markdown rendered the way the chat renders replies, for the manual QA
 * pass. "Simulate streaming" replays each fixture in small chunks (like the 40 ms flushes of a live
 * reply), "Compact" shows the reasoning-step variant and "Simulate a citation report" marks the
 * citations verified / not verified so the chip states can be checked. App loads this page lazily
 * and only in development.
 */
import { RotateCcw } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useState, type JSX } from "react";
import { normalizeModelMarkdown } from "../components/markdown/normalize";
import { findCitations } from "../components/markdown/citations";
import { Markdown, type CitationJumpTarget } from "../components/markdown/Markdown";
import { LanguageMenu, Switch } from "../components/ui";
import type { CitationReport, LineCitation } from "../harness/types";
import { Ltr, useI18n } from "../i18n";
import "../components/markdown/dev.css";

const FIXTURE_DIR = "test/fixtures/markdown";

/** File names the fixtures cite (names with spaces and Hebrew names only match when known). */
const KNOWN_FILES = [
  "prod-outage.log",
  "architecture-handbook.md",
  "sales-2026.csv",
  "tiny-note.txt",
  "Q3 report.csv",
  "__init__.py",
  "דוח-רבעוני.csv",
];

const STREAM_TICK_MS = 40;

type Fixture = { name: string; text: string };

const modules = import.meta.glob<string>("../../test/fixtures/markdown/*.md", { query: "?raw", import: "default", eager: true });

const FIXTURES: Fixture[] = Object.entries(modules)
  .map(([path, text]) => ({ name: path.slice(path.lastIndexOf("/") + 1), text: String(text).replace(/\s+$/, "") }))
  .sort((a, b) => a.name.localeCompare(b.name));

/** A made-up report: two of every three citations verified, the third not. */
function simulatedReport(text: string): CitationReport {
  const refs = findCitations(normalizeModelMarkdown(text), { knownFileNames: KNOWN_FILES }).flatMap((group) => group.refs);
  const citations: LineCitation[] = refs.map((ref, index) => ({
    document: ref.name ?? undefined,
    from: ref.from,
    to: ref.to,
    form: ref.form,
    status: index % 3 === 2 ? "unsupported" : "supported",
  }));
  const unsupported = citations
    .filter((c) => c.status === "unsupported" && c.document !== undefined)
    .map((c) => ({ document: c.document ?? "", line: c.from }));
  return {
    checked: citations.length,
    supported: citations.filter((c) => c.status === "supported").length,
    unchecked: 0,
    unsupported,
    citations,
  };
}

/** Deterministic chunk sizes (1–12 characters), so a replay looks the same every time. */
function chunkSize(step: number): number {
  return 1 + ((step * 7919 + 13) % 12);
}

/** The visible part of `text` while a simulated stream runs; the whole text otherwise. */
function useSimulatedStream(text: string, enabled: boolean, run: number): { shown: string; live: boolean } {
  const [length, setLength] = useState(enabled ? 0 : text.length);
  useEffect(() => {
    if (!enabled) {
      setLength(text.length);
      return undefined;
    }
    setLength(0);
    let step = 0;
    let current = 0;
    const timer = window.setInterval(() => {
      current = Math.min(text.length, current + chunkSize(step++));
      setLength(current);
      if (current >= text.length) window.clearInterval(timer);
    }, STREAM_TICK_MS);
    return () => window.clearInterval(timer);
  }, [text, enabled, run]);
  const shown = enabled ? text.slice(0, length) : text;
  return { shown, live: enabled && length < text.length };
}

type CardProps = {
  fixture: Fixture;
  streaming: boolean;
  compact: boolean;
  withReport: boolean;
  run: number;
  onJump: (target: CitationJumpTarget) => void;
};

function FixtureCard({ fixture, streaming, compact, withReport, run, onJump }: CardProps): JSX.Element {
  const { t } = useI18n();
  const headingId = useId();
  const { shown, live } = useSimulatedStream(fixture.text, streaming, run);
  const report = useMemo(() => (withReport ? simulatedReport(fixture.text) : undefined), [withReport, fixture.text]);
  const idPrefix = `fx-${fixture.name.replace(/[^a-z0-9]+/gi, "-")}-`;
  return (
    <section className="md-dev__card" aria-labelledby={headingId}>
      <header className="md-dev__card-head">
        <h2 id={headingId} className="md-dev__card-title">
          <Ltr>{fixture.name}</Ltr>
        </h2>
        <span className="md-dev__card-meta">{t("markdown.dev.chars", { count: fixture.text.length })}</span>
      </header>
      <div className="md-dev__body">
        <Markdown
          text={shown}
          idPrefix={idPrefix}
          citations={live ? undefined : report}
          knownFileNames={KNOWN_FILES}
          onJumpToCitation={onJump}
          variant={compact ? "compact" : "default"}
          streaming={live}
        />
      </div>
      <details className="md-dev__source">
        <summary>{t("markdown.dev.source")}</summary>
        <pre dir="auto">{fixture.text}</pre>
      </details>
    </section>
  );
}

function describeTarget(target: CitationJumpTarget): string {
  const range = target.endLine !== undefined ? `${target.line}-${target.endLine}` : String(target.line);
  return `${target.documentName} L${range}`;
}

export default function MarkdownFixtures(): JSX.Element {
  const { t, rich, dir } = useI18n();
  const [streaming, setStreaming] = useState(false);
  const [compact, setCompact] = useState(false);
  const [withReport, setWithReport] = useState(true);
  const [run, setRun] = useState(0);
  const [jumped, setJumped] = useState<CitationJumpTarget | null>(null);
  const onJump = useCallback((target: CitationJumpTarget) => setJumped(target), []);
  const replay = useCallback(() => {
    setStreaming(true);
    setRun((n) => n + 1);
  }, []);
  const appHref = typeof window === "undefined" ? "./" : window.location.pathname;

  return (
    <main className="md-dev" dir={dir}>
      <header className="md-dev__header">
        <div className="md-dev__title-row">
          <h1 className="md-dev__title">{t("markdown.dev.title")}</h1>
          <div className="md-dev__title-actions">
            <LanguageMenu align="end" />
            <a className="btn btn-sm btn-ghost md-dev__link" href={appHref}>
              {t("markdown.dev.back")}
            </a>
          </div>
        </div>
        <p className="md-dev__intro">
          {rich("markdown.dev.intro", {
            path: (
              <Ltr>
                <code>{FIXTURE_DIR}</code>
              </Ltr>
            ),
          })}
        </p>
        <div className="md-dev__controls">
          <Switch checked={streaming} onChange={setStreaming} label={t("markdown.dev.streaming")} />
          <Switch checked={compact} onChange={setCompact} label={t("markdown.dev.compact")} />
          <Switch checked={withReport} onChange={setWithReport} label={t("markdown.dev.report")} />
          <button type="button" className="btn btn-sm md-dev__button" onClick={replay}>
            <RotateCcw size={14} aria-hidden="true" className="flip-rtl" />
            <span>{t("markdown.dev.replay")}</span>
          </button>
        </div>
        <p className="md-dev__status" role="status" aria-live="polite">
          {jumped ? rich("markdown.dev.jumped", { target: <Ltr>{describeTarget(jumped)}</Ltr> }) : t("markdown.dev.noJump")}
        </p>
      </header>
      {FIXTURES.length === 0 ? <p className="md-dev__empty">{t("markdown.dev.empty")}</p> : null}
      {FIXTURES.map((fixture) => (
        <FixtureCard
          key={fixture.name}
          fixture={fixture}
          streaming={streaming}
          compact={compact}
          withReport={withReport}
          run={run}
          onJump={onJump}
        />
      ))}
    </main>
  );
}
