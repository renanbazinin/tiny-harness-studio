import { memo, useCallback, useMemo, useState, type JSX } from "react";
import { Braces, Download, ListFilter } from "lucide-react";
import type { HarnessEvent } from "../harness/types";
import { useI18n } from "../i18n/I18nProvider";
import type { Locale } from "../i18n/locales";
import { downloadText } from "../lib/clipboard";
import {
  classifyFilter,
  describeTraceEvent,
  isTraceEvent,
  safeJsonStringify,
  type TraceFilter,
  type TraceI18n,
  type TraceRowView,
} from "./eventTraceLogic";
import { IconButton } from "./ui";

type EventTraceProps = {
  events: HarnessEvent[];
  /** Start with every visible row in JSON form (tests, deep links). Default false. */
  initialShowJson?: boolean;
};

const FILTERS: readonly TraceFilter[] = ["all", "plan", "tools", "resilience", "budget", "citations"];

/** Rows rendered at first; older rows are behind "Show earlier events". */
const WINDOW = 200;
/** Rows added per "Show earlier events" click. */
const WINDOW_STEP = 500;
/** Longest JSON shown for one event; the export always has everything. */
const JSON_PREVIEW_CHARS = 12_000;

/** Pretty JSON of an event, cut to {@link JSON_PREVIEW_CHARS}, cached per event object. */
const jsonCache = new WeakMap<object, string>();

function eventJson(ev: HarnessEvent): string {
  const cached = jsonCache.get(ev);
  if (cached !== undefined) return cached;
  const full = safeJsonStringify(ev, 2);
  const shown = full.length > JSON_PREVIEW_CHARS ? `${full.slice(0, JSON_PREVIEW_CHARS)}\n…` : full;
  jsonCache.set(ev, shown);
  return shown;
}

/** Row views per locale, cached per event object (rows re-render on every new event while a reply runs). */
const viewCache = new Map<Locale, WeakMap<object, TraceRowView>>();

function cachedView(ev: HarnessEvent, i18n: TraceI18n): TraceRowView {
  let perLocale = viewCache.get(i18n.t.locale);
  if (!perLocale) {
    perLocale = new WeakMap();
    viewCache.set(i18n.t.locale, perLocale);
  }
  let view = perLocale.get(ev);
  if (!view) {
    view = describeTraceEvent(ev, i18n);
    perLocale.set(ev, view);
  }
  return view;
}

type TraceRowProps = {
  ev: HarnessEvent;
  view: TraceRowView;
  open: boolean;
  showLabel: string;
  hideLabel: string;
  onToggle: (ev: HarnessEvent) => void;
};

const TraceRow = memo(function TraceRow({ ev, view, open, showLabel, hideLabel, onToggle }: TraceRowProps): JSX.Element {
  return (
    <li className="nerd-trace__row">
      <div className="nerd-trace__row-head">
        <span className={`badge ${view.cls}`} dir="ltr">
          {view.label}
        </span>
        <span className="nerd-trace__time mono" dir="ltr">
          {view.time}
        </span>
        <IconButton
          size="sm"
          className="nerd-trace__json-toggle"
          label={open ? hideLabel : showLabel}
          aria-expanded={open}
          icon={<Braces size={14} aria-hidden />}
          onClick={() => onToggle(ev)}
        />
      </div>
      {view.summary !== "" ? (
        <p className="nerd-trace__summary" dir="auto">
          {view.summary}
        </p>
      ) : null}
      {open ? (
        <pre className="nerd-code" dir="ltr">
          {eventJson(ev)}
        </pre>
      ) : null}
    </li>
  );
});

/**
 * Harness event log: filter chips, newest {@link WINDOW} rows (older rows on demand), per-row or
 * global JSON, and an export of every event. Never throws on malformed or self-referencing events.
 */
export function EventTrace({ events, initialShowJson = false }: EventTraceProps): JSX.Element {
  const { t, fmt } = useI18n();
  const [filter, setFilter] = useState<TraceFilter>("all");
  const [showJson, setShowJson] = useState<boolean>(initialShowJson);
  const [limit, setLimit] = useState<number>(WINDOW);
  const [openRows, setOpenRows] = useState<ReadonlySet<HarnessEvent>>(() => new Set());

  const i18n = useMemo<TraceI18n>(() => ({ t, fmt }), [t, fmt]);

  const traceEvents = useMemo(
    () =>
      (Array.isArray(events) ? events : []).filter(
        (e) => isTraceEvent(e) && e.type !== "text_delta" && e.type !== "thinking_delta",
      ),
    [events],
  );

  const counts = useMemo(() => {
    const out: Record<TraceFilter, number> = { all: traceEvents.length, plan: 0, tools: 0, resilience: 0, budget: 0, citations: 0 };
    for (const ev of traceEvents) {
      const kind = classifyFilter(ev);
      if (kind !== "all") out[kind] += 1;
    }
    return out;
  }, [traceEvents]);

  const visibleEvents = useMemo(
    () => (filter === "all" ? traceEvents : traceEvents.filter((e) => classifyFilter(e) === filter)),
    [traceEvents, filter],
  );

  const shown = visibleEvents.length > limit ? visibleEvents.slice(visibleEvents.length - limit) : visibleEvents;
  const hidden = visibleEvents.length - shown.length;

  const toggleRow = useCallback((ev: HarnessEvent) => {
    setOpenRows((prev) => {
      const next = new Set(prev);
      if (next.has(ev)) next.delete(ev);
      else next.add(ev);
      return next;
    });
  }, []);

  const selectFilter = (next: TraceFilter): void => {
    setFilter(next);
    setLimit(WINDOW);
  };

  const handleExport = (): void => {
    downloadText(
      `tinyharness-trace-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
      safeJsonStringify(traceEvents, 2),
      "application/json",
    );
  };

  const showLabel = t("nerd.trace.rowJsonShow");
  const hideLabel = t("nerd.trace.rowJsonHide");

  return (
    <div className="nerd-trace">
      <div className="nerd-section-head">
        <h3 className="nerd-heading">{t("nerd.trace.heading")}</h3>
        <span className="nerd-muted">{t("nerd.trace.count", { count: traceEvents.length })}</span>
        <div className="nerd-section-head__actions">
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-pressed={showJson}
            disabled={traceEvents.length === 0}
            onClick={() => {
              setShowJson((v) => !v);
              setOpenRows(new Set());
            }}
          >
            <Braces size={14} aria-hidden /> {t("nerd.trace.showJson")}
          </button>
          <button type="button" className="btn btn-sm" disabled={traceEvents.length === 0} onClick={handleExport}>
            <Download size={14} aria-hidden /> {t("nerd.trace.export")}
          </button>
        </div>
      </div>

      <div className="nerd-chips" role="group" aria-label={t("nerd.trace.filter.label")}>
        <ListFilter size={14} aria-hidden className="nerd-chips__icon" />
        {FILTERS.map((id) => (
          <button
            key={id}
            type="button"
            className="nerd-chip"
            aria-pressed={filter === id}
            disabled={id !== "all" && counts[id] === 0 && filter !== id}
            onClick={() => selectFilter(id)}
          >
            {t(`nerd.trace.filter.${id}`)}
            <span className="nerd-chip__count mono">{fmt.number(counts[id])}</span>
          </button>
        ))}
      </div>

      {visibleEvents.length === 0 ? (
        <p className="nerd-empty">{traceEvents.length === 0 ? t("nerd.trace.empty") : t("nerd.trace.emptyFilter")}</p>
      ) : (
        <>
          {hidden > 0 ? (
            <button type="button" className="btn btn-sm btn-ghost nerd-trace__earlier" onClick={() => setLimit((n) => n + WINDOW_STEP)}>
              {t("nerd.trace.showEarlier", { count: Math.min(hidden, WINDOW_STEP) })}
            </button>
          ) : null}
          <ol className="nerd-trace__list">
            {shown.map((ev, index) => (
              <TraceRow
                key={`${hidden + index}`}
                ev={ev}
                view={cachedView(ev, i18n)}
                open={showJson !== openRows.has(ev)}
                showLabel={showLabel}
                hideLabel={hideLabel}
                onToggle={toggleRow}
              />
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
