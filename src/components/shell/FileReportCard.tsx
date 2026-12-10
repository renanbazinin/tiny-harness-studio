/**
 * Instant file report cards (src/state/fileReport.ts), shown in the empty chat for each attached log
 * or CSV, before any model is loaded.
 *
 * - Header: the file name with lines and time span (logs) or rows and columns (CSVs). With several
 *   files the header is a disclosure button and only the first card starts open.
 * - Logs: the level mix, an errors-per-minute sparkline with its unusual minutes marked (decorative;
 *   the caption says the range and the peak), then the findings.
 * - CSVs: column names and types, value ranges of number and date columns, then the findings. The
 *   range of a column whose sum means nothing (an id, a code, a year, a rating: `notSummed` in
 *   src/state/recipes.ts) is not grouped as quantities are ("2019 to 2026", not "2,019") and keeps
 *   every decimal, still in the locale's form (ru "от 1,5 до 4,5").
 * - Up to six findings. One that points at lines is a button that opens the line preview
 *   (`onJumpToCitation`, as a citation does); `onAsk`, when given, adds "Ask about this" next to it.
 *   Line numbers are plain digits, as the preview writes them ("lines 18220–18259",
 *   `findingLinesLabel`).
 * - A large file waits for "Analyze file"; when that button goes away with focus, focus moves to the
 *   card's heading, and a polite status says when the report the user asked for is ready.
 * - Each card is an article named after its file (not a landmark: a chat with many files would
 *   flood the landmark list); the list is one labelled region.
 * - The list may be mounted again elsewhere (the empty chat's launcher, greeting and demo each place
 *   it): with a {@link ReportListMemory} the cards keep whether they are open, focus comes back to
 *   the control that had it, and a line preview opened from a finding gives focus back to that
 *   finding even when the list was replaced meanwhile (ChatView).
 *
 * File names, column names and cells are isolated (`dir="auto"`); times, levels and log lines stay
 * left-to-right. The sparkline runs in the reading direction (mirrored in right-to-left pages).
 */
import { ChevronDown, Info, MessageCircleQuestion, ScrollText, Sheet, TriangleAlert, Zap } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type JSX,
  type MouseEvent,
  type ReactNode,
  type RefCallback,
  type RefObject,
} from "react";
import { Auto, Ltr, useI18n } from "../../i18n";
import { isolate } from "../../lib/bidi";
import { isModalOpen } from "../../lib/modal";
import type { CsvColumnFacts, CsvReport, ErrorTimeline, Finding, LogReport } from "../../state/fileReport";
import { notSummed } from "../../state/recipes";
import type { CitationJumpTarget } from "../markdown/context";
import { focusIsLost, useFocusDeparture } from "../model/modelHooks";
import { Spinner } from "../ui";
import { cx, useIsoLayoutEffect } from "../ui/utils";
import { findingLinesLabel } from "./fileReportAsk";
import type { FileReportEntry } from "./useFileReports";
import "./FileReportCard.css";

/** Column chips shown before "+N more". */
const MAX_COLUMN_CHIPS = 10;
/** Value ranges shown. */
const MAX_RANGES = 4;
const SPARK_HEIGHT = 28;

export type FileReportCardProps = {
  entry: FileReportEntry;
  /** Opens the line preview of a finding's lines. */
  onJumpToCitation: (target: CitationJumpTarget) => void;
  /** "Analyze file" of a file that waits for it (no button without it). */
  onAnalyze?: (documentId: string) => void;
  /** "Ask about this" on each finding that points at lines (no button without it). */
  onAsk?: (finding: Finding, documentId: string) => void;
  /** The header opens and closes the body (several cards). */
  collapsible?: boolean;
  /** Open at first, when collapsible (and `open` is not given). */
  defaultOpen?: boolean;
  /** Whether the body is open, when collapsible and the parent keeps it (with `onOpenChange`). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
};

export type FileReportListProps = {
  entries: readonly FileReportEntry[];
  onJumpToCitation: (target: CitationJumpTarget) => void;
  onAnalyze: (documentId: string) => void;
  onAsk?: (finding: Finding, documentId: string) => void;
  /** Kept by a parent that outlives the list ({@link useReportListMemory}); the list's own otherwise. */
  memory?: ReportListMemory;
};

/** A control of a report card: the card's file and the part ("heading", "analyze", "finding:2", "ask:2"). */
export type ReportControl = { readonly documentId: string; readonly part: string };

/**
 * What a card list keeps while it is mounted again elsewhere (the launcher hero gives way to the
 * greeting when a model becomes ready, the demo starts or ends).
 */
export type ReportListMemory = {
  /** Cards the user opened or closed (document id → open); the others start as the list places them. */
  readonly opened: Readonly<Record<string, boolean>>;
  readonly setOpened: (documentId: string, open: boolean) => void;
  /** The control that had focus as the list went away, for the list mounted in the same commit. */
  readonly focus: { current: ReportControl | null };
  /** The finding last pressed (it opened the line preview): where focus goes back when the preview closes. */
  readonly opener: { current: ReportControl | null };
};

/** A {@link ReportListMemory}, for the component that outlives the card list (ChatView). */
export function useReportListMemory(): ReportListMemory {
  const [opened, setOpenedState] = useState<Readonly<Record<string, boolean>>>({});
  const setOpened = useCallback((documentId: string, open: boolean) => {
    setOpenedState((previous) => (previous[documentId] === open ? previous : { ...previous, [documentId]: open }));
  }, []);
  const focus = useRef<ReportControl | null>(null);
  const opener = useRef<ReportControl | null>(null);
  return useMemo(() => ({ opened, setOpened, focus, opener }), [opened, setOpened]);
}

const CARD_ATTRIBUTE = "data-report-doc";
const PART_ATTRIBUTE = "data-report-part";

/** The report control `element` is (or is in), if any. */
function controlOf(element: Element | null | undefined): ReportControl | null {
  const control = element?.closest(`[${PART_ATTRIBUTE}]`);
  const documentId = control?.closest(`[${CARD_ATTRIBUTE}]`)?.getAttribute(CARD_ATTRIBUTE);
  const part = control?.getAttribute(PART_ATTRIBUTE);
  return documentId && part ? { documentId, part } : null;
}

/**
 * Focuses `control` in the card lists under `root`: that control when it is there and shown, else
 * its card's heading (the open / close button when the card has one). Whether focus moved.
 */
export function focusReportControl(root: ParentNode | null | undefined, control: ReportControl): boolean {
  if (!root) return false;
  const card = Array.from(root.querySelectorAll<HTMLElement>(`[${CARD_ATTRIBUTE}]`)).find(
    (element) => element.getAttribute(CARD_ATTRIBUTE) === control.documentId,
  );
  if (!card) return false;
  const parts = Array.from(card.querySelectorAll<HTMLElement>(`[${PART_ATTRIBUTE}]`));
  const heading = parts.find((element) => element.getAttribute(PART_ATTRIBUTE) === "heading");
  const exact = parts.find(
    (element) => element !== heading && element.getAttribute(PART_ATTRIBUTE) === control.part && element.closest("[hidden]") === null,
  );
  const target = exact ?? heading?.querySelector<HTMLElement>("button") ?? heading;
  if (!target) return false;
  target.focus();
  return document.activeElement === target;
}

/**
 * The chat's report cards under one heading ("Quick look, no model needed"); nothing without files.
 * A file whose report found nothing to report on has no card. Several cards: only the first starts
 * open.
 */
export function FileReportList({ entries, onJumpToCitation, onAnalyze, onAsk, memory }: FileReportListProps): JSX.Element | null {
  const { t } = useI18n();
  const headingId = useId();
  const own = useReportListMemory();
  const kept = memory ?? own;
  const keptRef = useRef(kept);
  keptRef.current = kept;
  const rootRef = useRef<HTMLElement | null>(null);

  // As the list goes away (React runs this just before removing it), remember the control that has
  // focus there, for a list mounted in the same commit; forgotten after the commit otherwise.
  const regionRef = useCallback<RefCallback<HTMLElement>>((node) => {
    if (node === null) return undefined;
    rootRef.current = node;
    return () => {
      if (rootRef.current === node) rootRef.current = null;
      const active = typeof document === "undefined" ? null : document.activeElement;
      const control = active && node.contains(active) ? controlOf(active) : null;
      if (!control) return;
      const { focus } = keptRef.current;
      focus.current = control;
      queueMicrotask(() => {
        if (focus.current === control) focus.current = null;
      });
    };
  }, []);

  // Mounted in place of a list that had focus: focus goes back to the same control.
  useIsoLayoutEffect(() => {
    const { focus } = keptRef.current;
    const control = focus.current;
    focus.current = null;
    if (!control || !focusIsLost() || isModalOpen()) return;
    focusReportControl(rootRef.current, control);
  }, []);

  // A finding pressed opens the line preview: remember it to give focus back when the preview closes.
  const onClick = (event: MouseEvent<HTMLElement>): void => {
    const control = controlOf(event.target as Element);
    if (control?.part.startsWith("finding:")) kept.opener.current = control;
  };

  const shown = entries.filter((entry) => entry.status !== "ready" || entry.report.kind !== "none");
  if (shown.length === 0) return null;
  const collapsible = shown.length > 1;
  return (
    <section ref={regionRef} className="fr-region" aria-labelledby={headingId} onClick={onClick}>
      <h2 id={headingId} className="fr-region__title">
        <Zap size={13} aria-hidden="true" />
        <span>{t("report.heading")}</span>
      </h2>
      <ul className="fr-list">
        {shown.map((entry, index) => {
          const id = entry.meta.id;
          return (
            <li key={id} className="fr-list__item">
              <FileReportCard
                entry={entry}
                onJumpToCitation={onJumpToCitation}
                onAnalyze={onAnalyze}
                {...(onAsk ? { onAsk } : {})}
                collapsible={collapsible}
                open={kept.opened[id] ?? index === 0}
                onOpenChange={(open) => kept.setOpened(id, open)}
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** One file's card: its report, or that it is being read, waits for "Analyze file" or failed. */
export function FileReportCard({
  entry,
  onJumpToCitation,
  onAnalyze,
  onAsk,
  collapsible = false,
  defaultOpen = true,
  open,
  onOpenChange,
}: FileReportCardProps): JSX.Element | null {
  const { t, fmt } = useI18n();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const analyzeButton = useFocusDeparture();
  // "Analyze file" was pressed: say so when the report is ready (or could not be built).
  const [asked, setAsked] = useState(false);

  // "Analyze file" went away with focus: continue on the card's heading (its toggle when it has one).
  useEffect(() => {
    if (!analyzeButton.focusWentDown.current) return;
    analyzeButton.focusWentDown.current = false;
    if (!focusIsLost()) return;
    const heading = headingRef.current;
    (heading?.querySelector<HTMLElement>("button") ?? heading)?.focus();
  });

  const { meta } = entry;
  const report = entry.status === "ready" ? entry.report : null;
  if (report?.kind === "none") return null;

  let facts: string[];
  if (report?.kind === "log") {
    facts = [t("report.lines", { count: report.facts.lines })];
    if (report.facts.spanMs !== undefined) facts.push(t("report.span", { duration: fmt.duration(report.facts.spanMs) }));
  } else if (report?.kind === "csv") {
    facts = [t("report.rows", { count: report.facts.rows }), t("report.columns", { count: report.facts.columns.length })];
  } else {
    facts = [t("report.lines", { count: meta.lines })];
  }

  let body: ReactNode;
  if (report?.kind === "log") {
    body = <LogBody report={report} onJumpToCitation={onJumpToCitation} onAsk={onAsk} />;
  } else if (report?.kind === "csv") {
    body = <CsvBody report={report} onJumpToCitation={onJumpToCitation} onAsk={onAsk} />;
  } else if (entry.status === "gated") {
    body = (
      <div className="fr-card__gate">
        <p className="fr-card__status">{t("report.large", { size: fmt.bytes(meta.textBytes) })}</p>
        {onAnalyze ? (
          <button
            ref={analyzeButton.ref}
            type="button"
            className="cv-btn"
            data-report-part="analyze"
            onClick={() => {
              setAsked(true);
              onAnalyze(meta.id);
            }}
          >
            {t("report.analyze")}
          </button>
        ) : null}
      </div>
    );
  } else if (entry.status === "failed") {
    body = <p className="fr-card__status">{t("report.failed")}</p>;
  } else {
    body = (
      <p className="fr-card__status">
        <Spinner size={14} label="" />
        <span>{t("report.pending")}</span>
      </p>
    );
  }

  // A polite status, there from the moment the card waits for "Analyze file" (a live region must
  // exist before its text changes to be read out).
  const announcement = !asked
    ? ""
    : entry.status === "ready"
      ? t("report.ready", { name: isolate(meta.name) })
      : entry.status === "failed"
        ? t("report.failed")
        : "";
  const status = asked || entry.status === "gated" ? announcement : undefined;

  return (
    <CardShell
      documentId={meta.id}
      name={meta.name}
      kind={meta.format === "csv" ? "csv" : "log"}
      facts={facts}
      collapsible={collapsible}
      defaultOpen={defaultOpen}
      open={open}
      onOpenChange={onOpenChange}
      headingRef={headingRef}
      status={status}
    >
      {body}
    </CardShell>
  );
}

type CardShellProps = {
  documentId: string;
  name: string;
  kind: "log" | "csv";
  facts: readonly string[];
  collapsible: boolean;
  defaultOpen: boolean;
  open: boolean | undefined;
  onOpenChange: ((open: boolean) => void) | undefined;
  headingRef: RefObject<HTMLHeadingElement | null>;
  /** The text of the card's polite status (no status element when undefined). */
  status: string | undefined;
  children: ReactNode;
};

function CardShell({
  documentId,
  name,
  kind,
  facts,
  collapsible,
  defaultOpen,
  open,
  onOpenChange,
  headingRef,
  status,
  children,
}: CardShellProps): JSX.Element {
  const { t } = useI18n();
  const bodyId = useId();
  const [ownOpen, setOwnOpen] = useState(defaultOpen);
  const isOpen = open ?? ownOpen;
  const expanded = !collapsible || isOpen;
  const Icon = kind === "csv" ? Sheet : ScrollText;
  const title = (
    <>
      <Icon className="fr-card__icon" size={15} aria-hidden="true" />
      <span className="fr-card__name" dir="auto">
        {name}
      </span>
      <span className="fr-card__facts">
        {facts.map((fact, index) => (
          <span key={index} className="fr-card__fact">
            {fact}
          </span>
        ))}
      </span>
    </>
  );
  return (
    <article className="fr-card" aria-label={t("report.card", { name: isolate(name) })} data-report-doc={documentId}>
      <h3 ref={headingRef} className="fr-card__title" tabIndex={-1} data-report-part="heading">
        {collapsible ? (
          <button
            type="button"
            className="fr-card__head fr-card__toggle"
            aria-expanded={expanded}
            aria-controls={bodyId}
            onClick={() => {
              const next = !isOpen;
              if (open === undefined) setOwnOpen(next);
              onOpenChange?.(next);
            }}
          >
            {title}
            <ChevronDown className="fr-card__chevron" size={15} aria-hidden="true" />
          </button>
        ) : (
          <span className="fr-card__head">{title}</span>
        )}
      </h3>
      <div id={bodyId} className="fr-card__body" hidden={!expanded}>
        {children}
      </div>
      {status !== undefined ? (
        <p className="sr-only" role="status">
          {status}
        </p>
      ) : null}
    </article>
  );
}

type BodyProps<R> = {
  report: R;
  onJumpToCitation: (target: CitationJumpTarget) => void;
  onAsk: ((finding: Finding, documentId: string) => void) | undefined;
};

function levelTone(level: string): "error" | "warn" | "info" {
  if (level === "FATAL" || level === "ERROR") return "error";
  return level === "WARN" ? "warn" : "info";
}

function LogBody({ report, onJumpToCitation, onAsk }: BodyProps<LogReport>): JSX.Element {
  const { t, fmt } = useI18n();
  const { levels, timeline } = report.facts;
  return (
    <>
      {levels.length > 0 ? (
        <ul className="fr-levels" aria-label={t("report.levels")}>
          {levels.map(({ level, count }) => (
            <li key={level} className={cx("fr-level", `fr-level--${levelTone(level)}`)}>
              <Ltr className="fr-level__name">{level}</Ltr>
              <span className="fr-level__count">{fmt.number(count)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {timeline ? <Sparkline timeline={timeline} /> : null}
      <Findings report={report} onJumpToCitation={onJumpToCitation} onAsk={onAsk} />
    </>
  );
}

/** ERROR / FATAL lines per minute as bars (unusual minutes highlighted), with a text caption. */
function Sparkline({ timeline }: { timeline: ErrorTimeline }): JSX.Element {
  const { rich } = useI18n();
  const max = Math.max(1, ...timeline.bars);
  const spikes = new Set(timeline.spikeBars);
  return (
    <figure className="fr-spark">
      <svg
        className="fr-spark__chart"
        viewBox={`0 0 ${timeline.bars.length} ${SPARK_HEIGHT}`}
        preserveAspectRatio="none"
        aria-hidden="true"
        focusable="false"
      >
        {timeline.bars.map((value, index) => {
          if (value <= 0) return null;
          const height = Math.max(1.5, (value / max) * SPARK_HEIGHT);
          return (
            <rect
              key={index}
              className={spikes.has(index) ? "fr-spark__bar fr-spark__bar--spike" : "fr-spark__bar"}
              x={index + 0.12}
              y={SPARK_HEIGHT - height}
              width={0.76}
              height={height}
            />
          );
        })}
      </svg>
      <figcaption className="fr-spark__caption">
        {rich("report.chart", {
          start: <Ltr>{timeline.start}</Ltr>,
          end: <Ltr>{timeline.end}</Ltr>,
          count: timeline.peak.count,
          time: <Ltr>{timeline.peak.time}</Ltr>,
        })}
      </figcaption>
    </figure>
  );
}

/**
 * A column's name as written, isolated; one without a name by its number ("Column 4"; `inSentence`:
 * the form that follows "in" inside a finding, "column 4").
 */
function ColumnName({ column, className, inSentence = false }: { column: Pick<CsvColumnFacts, "name" | "position">; className?: string; inSentence?: boolean }): JSX.Element {
  const { t } = useI18n();
  if (column.name) return <Auto className={className}>{column.name}</Auto>;
  const label = t(inSentence ? "report.unnamedColumnInSentence" : "report.unnamedColumn", { position: column.position });
  return className ? <span className={className}>{label}</span> : <>{label}</>;
}

/**
 * A number column whose values name things rather than count them (an id, a code, a year, a
 * rating: the columns the totals recipe never sums). A column without a name is a quantity.
 */
function identifierColumn(column: CsvColumnFacts): boolean {
  const name = column.name.trim();
  return name !== "" && notSummed(name);
}

/**
 * How an identifier column's number is written: no grouping ("2019", not "2,019") and every
 * decimal it has ("55.7558"), in the locale's form (ru "1,5"). `Intl` writes the shortest digits
 * that read back as the same number, so no float noise is added.
 */
const IDENTIFIER_DIGITS: Intl.NumberFormatOptions = { useGrouping: false, maximumFractionDigits: 20 };

function CsvBody({ report, onJumpToCitation, onAsk }: BodyProps<CsvReport>): JSX.Element {
  const { t, fmt, rich } = useI18n();
  const { columns } = report.facts;
  const shown = columns.slice(0, MAX_COLUMN_CHIPS);
  const more = columns.length - shown.length;
  const ranges = columns.filter((column) => column.min !== undefined && column.max !== undefined).slice(0, MAX_RANGES);
  const value = (column: CsvColumnFacts, cell: number | string | undefined): ReactNode => {
    if (typeof cell !== "number") return <Ltr>{cell}</Ltr>;
    return identifierColumn(column) ? <Ltr>{fmt.number(cell, IDENTIFIER_DIGITS)}</Ltr> : fmt.number(cell);
  };
  return (
    <>
      <ul className="fr-cols" aria-label={t("report.columnList")}>
        {shown.map((column) => (
          <li key={column.position} className="fr-col">
            <ColumnName column={column} className="fr-col__name" />
            <span className="fr-col__type">{t(`report.type.${column.type}`)}</span>
          </li>
        ))}
        {more > 0 ? <li className="fr-col fr-col--more">{t("report.moreColumns", { count: more })}</li> : null}
      </ul>
      {ranges.length > 0 ? (
        <ul className="fr-ranges" aria-label={t("report.ranges")}>
          {ranges.map((column) => (
            // Keyed by position: a header may repeat a name.
            <li key={column.position} className="fr-range">
              <ColumnName column={column} className="fr-range__name" />
              <span className="fr-range__value">{rich("report.range", { min: value(column, column.min), max: value(column, column.max) })}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <Findings report={report} onJumpToCitation={onJumpToCitation} onAsk={onAsk} />
    </>
  );
}

function Findings({ report, onJumpToCitation, onAsk }: BodyProps<LogReport | CsvReport>): JSX.Element | null {
  if (report.findings.length === 0) return null;
  return (
    <ul className="fr-findings">
      {report.findings.map((finding, index) => (
        <FindingRow
          key={`${finding.code}:${index}`}
          index={index}
          finding={finding}
          documentId={report.documentId}
          documentName={report.documentName}
          onJumpToCitation={onJumpToCitation}
          onAsk={onAsk}
        />
      ))}
    </ul>
  );
}

type FindingRowProps = {
  /** The finding's place in the report (names its controls for focus to come back to). */
  index: number;
  finding: Finding;
  documentId: string;
  documentName: string;
  onJumpToCitation: (target: CitationJumpTarget) => void;
  onAsk: ((finding: Finding, documentId: string) => void) | undefined;
};

function FindingRow({ index, finding, documentId, documentName, onJumpToCitation, onAsk }: FindingRowProps): JSX.Element {
  const { t } = useI18n();
  const textId = useId();
  const { line, endLine } = finding;
  const warn = finding.severity === "warn";
  const content = (
    <>
      <span className="fr-finding__icon" aria-hidden="true">
        {warn ? <TriangleAlert size={14} /> : <Info size={14} />}
      </span>
      <span className="fr-finding__text">
        {warn ? <span className="sr-only">{t("report.warning")} </span> : null}
        <FindingMessage finding={finding} />
        {finding.code === "template" ? (
          <code className="fr-finding__sample" dir="auto">
            {finding.params.example}
          </code>
        ) : null}
      </span>
      {line !== undefined ? (
        <span className="fr-finding__line">
          {findingLinesLabel(t, line, endLine)}
        </span>
      ) : null}
    </>
  );
  return (
    <li className={cx("fr-finding", `fr-finding--${finding.severity}`)}>
      {line !== undefined ? (
        <button
          type="button"
          id={textId}
          className="fr-finding__main"
          data-report-part={`finding:${index}`}
          // The exact file: the library may hold others of the same name.
          onClick={() => onJumpToCitation({ documentId, documentName, line, ...(endLine !== undefined ? { endLine } : {}) })}
        >
          {content}
        </button>
      ) : (
        <div id={textId} className="fr-finding__main">
          {content}
        </div>
      )}
      {onAsk && line !== undefined ? (
        <button
          type="button"
          className="cv-btn cv-btn--ghost fr-finding__ask"
          aria-describedby={textId}
          data-report-part={`ask:${index}`}
          onClick={() => onAsk(finding, documentId)}
        >
          <MessageCircleQuestion size={14} aria-hidden="true" />
          <span>{t("report.ask")}</span>
        </button>
      ) : null}
    </li>
  );
}

/** A finding in the UI language: its code's message with the parameters filled in. */
function FindingMessage({ finding }: { finding: Finding }): ReactNode {
  const { t, fmt, rich } = useI18n();
  switch (finding.code) {
    case "spike": {
      const { time, count, median } = finding.params;
      return rich("report.finding.spike", { time: <Ltr>{time}</Ltr>, count, median });
    }
    case "template": {
      const { level, count } = finding.params;
      return rich("report.finding.template", { level: <Ltr>{level}</Ltr>, count });
    }
    case "gap": {
      const { durationMs, from, to } = finding.params;
      return rich("report.finding.gap", { duration: fmt.duration(durationMs), from: <Ltr>{from}</Ltr>, to: <Ltr>{to}</Ltr> });
    }
    case "repeated-headers":
      return t("report.finding.repeated-headers", { count: finding.params.count });
    case "irregular-rows": {
      const { count, expected } = finding.params;
      return t("report.finding.irregular-rows", { count, expected });
    }
    case "not-numbers":
    case "mixed-format": {
      const { column, position, count, example } = finding.params;
      return rich(`report.finding.${finding.code}`, {
        column: <ColumnName column={{ name: column, position }} inSentence />,
        count,
        example: <Auto>{example}</Auto>,
      });
    }
    case "duplicates": {
      const { count, of } = finding.params;
      // Line numbers as digit strings (see findingLinesLabel); the plural follows {count}.
      return t("report.finding.duplicates", { count, line: String(finding.line ?? of), of: String(of) });
    }
    case "empty-cells": {
      const { column, position, count } = finding.params;
      return rich("report.finding.empty-cells", { column: <ColumnName column={{ name: column, position }} inSentence />, count });
    }
    default:
      return t(`report.finding.${finding.code}`);
  }
}
