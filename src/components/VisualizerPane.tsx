import { useId, useMemo, type JSX, type ReactNode } from "react";
import { Activity, FileSearch, Gauge, Terminal } from "lucide-react";
import type {
  AskResult,
  Budget,
  CoverageMap,
  DocumentMeta,
  DocumentPlan,
  DocumentStore,
  HarnessEvent,
  ToolStepRecord,
  TurnBudgetSnapshot,
} from "../harness/types";
import { useI18n } from "../i18n/I18nProvider";
import { DocumentHeatmap, type LineJumpTarget } from "./DocumentHeatmap";
import { ErrorBoundary } from "./ErrorBoundary";
import { EventTrace } from "./EventTrace";
import { ExecutionTimeline, type ActiveToolCall } from "./ExecutionTimeline";
import { TokenBudgetMeter } from "./TokenBudgetMeter";
import { Tabs, tabPanelProps, type TabItem } from "./ui";

export type VisualizerTab = "timeline" | "budget" | "heatmap" | "trace";

type VisualizerPaneProps = {
  activeTab: VisualizerTab;
  onSelectTab: (tab: VisualizerTab) => void;
  events: HarnessEvent[];
  steps: ToolStepRecord[];
  activeCalls: ActiveToolCall[];
  snapshots: TurnBudgetSnapshot[];
  documents: DocumentMeta[];
  coverage: CoverageMap;
  plan: DocumentPlan | null;
  budget: Budget;
  store: DocumentStore;
  lastResult: AskResult | null;
  isRunning: boolean;
  bypassHarness: boolean;
  jumpTarget: LineJumpTarget | null;
};

function TabLabel({ icon, label, count }: { icon: ReactNode; label: string; count?: string }): JSX.Element {
  return (
    <span className="nerd-viz__tab">
      {icon}
      <span>{label}</span>
      {count !== undefined ? <span className="nerd-viz__count mono">{count}</span> : null}
    </span>
  );
}

/** The inspector: execution flow, context budget, file coverage and the raw event trace, as tabs. */
export function VisualizerPane({
  activeTab,
  onSelectTab,
  events,
  steps,
  activeCalls,
  snapshots,
  documents,
  coverage,
  plan,
  budget,
  store,
  lastResult,
  isRunning,
  bypassHarness,
  jumpTarget,
}: VisualizerPaneProps): JSX.Element {
  const { t, fmt } = useI18n();
  const prefix = useId();

  const traceCount = useMemo(() => {
    let n = 0;
    for (const e of Array.isArray(events) ? events : []) {
      if (e && typeof e === "object" && e.type !== "text_delta" && e.type !== "thinking_delta") n += 1;
    }
    return n;
  }, [events]);

  const toolCount = steps.length + activeCalls.length;
  const tabs: ReadonlyArray<TabItem<VisualizerTab>> = [
    {
      id: "timeline",
      label: (
        <TabLabel
          icon={<Activity size={14} aria-hidden />}
          label={t("nerd.viz.tab.timeline")}
          count={toolCount > 0 ? fmt.number(toolCount) : undefined}
        />
      ),
    },
    { id: "budget", label: <TabLabel icon={<Gauge size={14} aria-hidden />} label={t("nerd.viz.tab.budget")} /> },
    { id: "heatmap", label: <TabLabel icon={<FileSearch size={14} aria-hidden />} label={t("nerd.viz.tab.heatmap")} /> },
    {
      id: "trace",
      label: (
        <TabLabel
          icon={<Terminal size={14} aria-hidden />}
          label={t("nerd.viz.tab.trace")}
          count={traceCount > 0 ? fmt.number(traceCount) : undefined}
        />
      ),
    },
  ];

  return (
    <div className="nerd-viz">
      <Tabs
        tabs={tabs}
        value={activeTab}
        onChange={onSelectTab}
        ariaLabel={t("nerd.viz.label")}
        idPrefix={prefix}
        fitted
        className="nerd-viz__tabs"
      />
      <div {...tabPanelProps(prefix, activeTab)} className="nerd-viz__body">
        <ErrorBoundary resetKeys={[activeTab]}>
          {activeTab === "timeline" ? (
            <ExecutionTimeline
              events={events}
              steps={steps}
              activeCalls={activeCalls}
              isRunning={isRunning}
              bypassHarness={bypassHarness}
            />
          ) : activeTab === "budget" ? (
            <TokenBudgetMeter
              snapshots={snapshots}
              plan={plan}
              budget={budget}
              lastResult={lastResult}
              bypassHarness={bypassHarness}
            />
          ) : activeTab === "heatmap" ? (
            <DocumentHeatmap documents={documents} coverage={coverage} plan={plan} store={store} jumpTarget={jumpTarget} />
          ) : (
            <EventTrace events={events} />
          )}
        </ErrorBoundary>
      </div>
    </div>
  );
}
