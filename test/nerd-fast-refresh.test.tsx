/**
 * Vite's React Fast Refresh updates a .tsx module in place only when every export is a component
 * (or unchanged by the edit); any other export reloads the whole page ("Could not Fast Refresh
 * ("nerdFileActions" export is incompatible)"). The Nerd Mode .tsx files keep their helpers in .ts
 * modules: nerdFileActions, chatPaneLogic and eventTraceLogic.
 */
import { describe, expect, it, vi } from "vitest";
import * as ChatPane from "../src/components/ChatPane";
import * as chatPaneLogic from "../src/components/chatPaneLogic";
import * as DocumentHeatmap from "../src/components/DocumentHeatmap";
import * as EventTrace from "../src/components/EventTrace";
import * as eventTraceLogic from "../src/components/eventTraceLogic";
import * as ExecutionTimeline from "../src/components/ExecutionTimeline";
import * as LinePreviewModal from "../src/components/LinePreviewModal";
import * as MarkdownWithCitations from "../src/components/MarkdownWithCitations";
import * as nerdFileActions from "../src/components/nerdFileActions";
import * as Sidebar from "../src/components/Sidebar";
import * as ThinkingBlock from "../src/components/ThinkingBlock";
import * as TokenBudgetMeter from "../src/components/TokenBudgetMeter";
import * as VisualizerPane from "../src/components/VisualizerPane";
import * as NerdView from "../src/views/NerdView";

vi.mock("../src/components/markdown/Markdown", () => ({
  Markdown: (props: { text: string }) => <div>{props.text}</div>,
  preloadMarkdownExtras: () => Promise.resolve(),
}));

vi.mock("../src/components/markdown/normalize", () => ({
  normalizeModelMarkdown: (text: string) => text,
}));

vi.mock("../src/components/markdown/CodeBlock", () => ({
  CodeBlock: (props: { code: string }) => <pre>{props.code}</pre>,
}));

const MEMO = Symbol.for("react.memo");
const FORWARD_REF = Symbol.for("react.forward_ref");

/** What the refresh runtime takes for a component: a function named in PascalCase, or memo / forwardRef. */
function isLikelyComponent(value: unknown): boolean {
  if (typeof value === "function") return /^[A-Z]/.test(value.name);
  if (typeof value === "object" && value !== null) {
    const kind = (value as { $$typeof?: unknown }).$$typeof;
    return kind === MEMO || kind === FORWARD_REF;
  }
  return false;
}

/** Runtime exports of a module that are not components (types leave no runtime export). */
function nonComponentExports(module: Record<string, unknown>): string[] {
  return Object.keys(module)
    .filter((name) => !isLikelyComponent(module[name]))
    .sort();
}

const COMPONENT_MODULES: Record<string, Record<string, unknown>> = {
  "views/NerdView.tsx": NerdView,
  "components/Sidebar.tsx": Sidebar,
  "components/ChatPane.tsx": ChatPane,
  "components/VisualizerPane.tsx": VisualizerPane,
  "components/ExecutionTimeline.tsx": ExecutionTimeline,
  "components/DocumentHeatmap.tsx": DocumentHeatmap,
  "components/TokenBudgetMeter.tsx": TokenBudgetMeter,
  "components/LinePreviewModal.tsx": LinePreviewModal,
  "components/ThinkingBlock.tsx": ThinkingBlock,
  "components/MarkdownWithCitations.tsx": MarkdownWithCitations,
};

describe("Nerd Mode modules and Fast Refresh", () => {
  it("export only components from the .tsx files", () => {
    for (const [file, module] of Object.entries(COMPONENT_MODULES)) {
      expect(nonComponentExports(module), file).toEqual([]);
      expect(Object.keys(module).length, file).toBeGreaterThan(0);
    }
  });

  it("keep the helpers in .ts modules", () => {
    expect(typeof nerdFileActions.nerdFileActions).toBe("function");
    expect(typeof chatPaneLogic.escapeStopsReply).toBe("function");
    expect(nonComponentExports(eventTraceLogic)).toEqual(["classifyFilter", "describeTraceEvent", "isTraceEvent", "safeJsonStringify"]);
  });

  it("export only the component from EventTrace.tsx (its helpers are imported from eventTraceLogic)", () => {
    expect(nonComponentExports(EventTrace)).toEqual([]);
    expect(isLikelyComponent(EventTrace.EventTrace)).toBe(true);
  });
});
