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
import { ExecutionTimeline, type ActiveToolCall } from "./ExecutionTimeline";
import { TokenBudgetMeter } from "./TokenBudgetMeter";
import { DocumentHeatmap, type LineJumpTarget } from "./DocumentHeatmap";
import { EventTrace } from "./EventTrace";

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
}: VisualizerPaneProps) {
  const nonDeltaCount = events.filter((e) => e.type !== "text_delta").length;

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <div className="viz-tabs" role="tablist" aria-label="Harness Visualizer Tabs">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "timeline"}
          className={`viz-tab ${activeTab === "timeline" ? "active" : ""}`}
          onClick={() => onSelectTab("timeline")}
        >
          <Activity size={13} />
          <span>Execution Flow</span>
          {steps.length > 0 && <span className="badge badge-muted mono">{steps.length}</span>}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "budget"}
          className={`viz-tab ${activeTab === "budget" ? "active" : ""}`}
          onClick={() => onSelectTab("budget")}
        >
          <Gauge size={13} />
          <span>Context & Savings</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "heatmap"}
          className={`viz-tab ${activeTab === "heatmap" ? "active" : ""}`}
          onClick={() => onSelectTab("heatmap")}
        >
          <FileSearch size={13} />
          <span>Document Heatmap</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "trace"}
          className={`viz-tab ${activeTab === "trace" ? "active" : ""}`}
          onClick={() => onSelectTab("trace")}
        >
          <Terminal size={13} />
          <span>Event Trace</span>
          {nonDeltaCount > 0 && <span className="badge badge-muted mono">{nonDeltaCount}</span>}
        </button>
      </div>

      <div className="viz-body">
        {activeTab === "timeline" && (
          <ExecutionTimeline
            events={events}
            steps={steps}
            activeCalls={activeCalls}
            isRunning={isRunning}
            bypassHarness={bypassHarness}
          />
        )}

        {activeTab === "budget" && (
          <TokenBudgetMeter
            snapshots={snapshots}
            plan={plan}
            budget={budget}
            lastResult={lastResult}
            bypassHarness={bypassHarness}
          />
        )}

        {activeTab === "heatmap" && (
          <DocumentHeatmap
            documents={documents}
            coverage={coverage}
            plan={plan}
            store={store}
            jumpTarget={jumpTarget}
          />
        )}

        {activeTab === "trace" && <EventTrace events={events} />}
      </div>
    </div>
  );
}
