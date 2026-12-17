/**
 * Nerd Mode inspector pieces rendered with react-dom/server: the execution flow's screen-reader
 * status for tool calls in flight and its stages (src/components/ExecutionTimeline.tsx), and the
 * citation line preview dialog (src/components/LinePreviewModal.tsx): where focus starts and how its
 * lines are exposed to keyboard and screen-reader users.
 */
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { ExecutionTimeline, type ActiveToolCall } from "../src/components/ExecutionTimeline";
import { LinePreviewModal } from "../src/components/LinePreviewModal";
import { findPreviewDocument, previewRangeEnd, READ_PREVIEW_LINES } from "../src/components/linePreviewLogic";
import { Dialog } from "../src/components/ui";
import type { DocumentStore, HarnessEvent } from "keyhole-harness";
import { I18nProvider } from "../src/i18n/I18nProvider";
import { SUPPORTED_LOCALES, type Locale } from "../src/i18n/locales";
import { createTranslator, type MessageKey, type TranslateVars } from "../src/i18n/translate";
import { MOCK_DOCUMENTS, MOCK_NOW } from "./helpers/mockStudioState";

let errorSpy: MockInstance<typeof console.error>;
let warnSpy: MockInstance<typeof console.warn>;

beforeEach(() => {
  vi.setSystemTime(MOCK_NOW);
  errorSpy = vi.spyOn(console, "error");
  warnSpy = vi.spyOn(console, "warn");
});

afterEach(() => {
  // No React key / prop warnings and no missing translations in any render.
  expect(errorSpy).not.toHaveBeenCalled();
  expect(warnSpy).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type AnyElement = ReactElement<Record<string, unknown>>;

function render(node: ReactNode, locale: Locale = "en"): string {
  return renderToStaticMarkup(<I18nProvider initialLocale={locale}>{node}</I18nProvider>);
}

/** Text as react-dom/server escapes it. */
function esc(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
}

function tr(locale: Locale, key: MessageKey, vars?: TranslateVars): string {
  return esc(createTranslator(locale)(key, vars));
}

function count(markup: string, pattern: RegExp): number {
  return (markup.match(new RegExp(pattern.source, "g")) ?? []).length;
}

/** Every element in a returned tree (host elements, component elements and their children). */
function findAll(node: ReactNode, match: (el: AnyElement) => boolean, out: AnyElement[] = []): AnyElement[] {
  if (Array.isArray(node)) {
    for (const child of node) findAll(child as ReactNode, match, out);
    return out;
  }
  if (!isValidElement(node)) return out;
  const el = node as AnyElement;
  if (match(el)) out.push(el);
  findAll(el.props.children as ReactNode, match, out);
  return out;
}

/** Calls `render` inside a server render (so hooks work) and returns the tree it produced. */
function probe(renderTree: () => ReactNode, locale: Locale = "en"): AnyElement {
  const captured: { tree?: AnyElement } = {};
  function Probe(): ReactElement {
    const tree = renderTree() as AnyElement;
    captured.tree = tree;
    return tree;
  }
  render(<Probe />, locale);
  if (!captured.tree) throw new Error("nothing rendered");
  return captured.tree;
}

/** The screen-reader status of a rendered execution flow (its text, unescaped markup). */
function statusOf(markup: string): string {
  expect(count(markup, /role="status"/)).toBe(1);
  const match = markup.match(/<p class="sr-only" role="status">([^<]*)<\/p>/);
  if (!match) throw new Error("no status");
  return match[1] ?? "";
}

const SECRET = "secretArgument";

function activeCall(overrides: Partial<ActiveToolCall> = {}): ActiveToolCall {
  return {
    callId: "call-1",
    turn: 2,
    name: "run_js_sandbox",
    args: { code: `const ${SECRET} = 41;\nreturn ${SECRET} + 1;` },
    describe: "Run JavaScript",
    startedAt: MOCK_NOW,
    ...overrides,
  };
}

function timeline(activeCalls: ActiveToolCall[], locale: Locale = "en", events: HarnessEvent[] = []): string {
  return render(
    <ExecutionTimeline events={events} steps={[]} activeCalls={activeCalls} isRunning={activeCalls.length > 0} bypassHarness={false} />,
    locale,
  );
}

// ---------------------------------------------------------------------------
// Execution flow: tool calls in flight
// ---------------------------------------------------------------------------

describe("execution flow: calls in flight", () => {
  it("announces only the tool that runs, never its arguments", () => {
    const markup = timeline([activeCall()]);
    // No live region around the cards: their JSON arguments (a whole script here) are not read aloud.
    expect(markup).not.toContain("aria-live");
    expect(statusOf(markup)).toBe(tr("en", "nerd.flow.runningTool", { tool: "run_js_sandbox" }));
    expect(statusOf(markup)).not.toContain(SECRET);
    // The card still shows the arguments on screen.
    expect(markup).toContain(SECRET);
    expect(markup).toContain(`<h3 class="nerd-heading">${tr("en", "nerd.flow.inFlight")}</h3>`);
  });

  it("keeps the status mounted while nothing runs, so the first call of a turn is announced", () => {
    const idle = timeline([]);
    expect(idle.startsWith('<div class="nerd-flow"><p class="sr-only" role="status"></p>')).toBe(true);
    expect(idle).not.toContain(tr("en", "nerd.flow.inFlight"));
    const running = timeline([activeCall()]);
    expect(running.startsWith('<div class="nerd-flow"><p class="sr-only" role="status">')).toBe(true);
  });

  it("names the newest call when several are in flight", () => {
    const markup = timeline([activeCall(), activeCall({ callId: "call-2", name: "search_document", args: { query: SECRET } })]);
    expect(statusOf(markup)).toBe(tr("en", "nerd.flow.runningTool", { tool: "search_document" }));
  });

  it("translates the status in every language", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const status = statusOf(timeline([activeCall()], locale));
      expect(status, locale).toBe(tr(locale, "nerd.flow.runningTool", { tool: "run_js_sandbox" }));
      expect(status, locale).toContain("run_js_sandbox");
    }
    expect(createTranslator("he")("nerd.flow.runningTool", { tool: "run_js_sandbox" })).toBe("בריצה: run_js_sandbox");
  });

  it("counts retries after bad replies with the glossary's word for retry in Arabic", () => {
    const nudge = (attempt: number): HarnessEvent => ({ type: "nudge_retry", timestamp: MOCK_NOW, turn: 1, reason: "malformed_call", attempt });
    const markup = timeline([], "ar", [nudge(1), nudge(2)]);
    const label = createTranslator("ar")("nerd.flow.nudges", { count: 2 });
    expect(label).toContain("إعادة المحاولة");
    expect(markup).toContain(`<span class="badge badge-amber">${esc(label)}</span>`);
  });

  it("counts the harness's stops: thinking it stopped, and repeating answers it cut, in every language", () => {
    const thinkingStopped = (answerStep: boolean): HarnessEvent => ({
      type: "thinking_stopped",
      timestamp: MOCK_NOW,
      turn: 1,
      reason: "loop",
      thinkingTokens: 900,
      budgetTokens: 880,
      answerStep,
    });
    const answerStopped: HarnessEvent = { type: "answer_stopped", timestamp: MOCK_NOW, turn: 2, reason: "loop", keptCharacters: 40 };
    const badges = (markup: string): string[] => [...markup.matchAll(/<span class="badge badge-amber">([^<]*)<\/span>/g)].map((m) => m[1] ?? "");
    // None of them: no counters at all.
    expect(timeline([], "en", [])).not.toContain("nerd-badges");
    for (const locale of SUPPORTED_LOCALES) {
      // With and without the answer step, each stop counts once.
      const markup = timeline([], locale, [thinkingStopped(true), thinkingStopped(false), answerStopped]);
      expect(badges(markup), locale).toEqual([tr(locale, "nerd.flow.thinkingStops", { count: 2 }), tr(locale, "nerd.flow.answerCuts", { count: 1 })]);
      expect(badges(timeline([], locale, [answerStopped])), locale).toEqual([tr(locale, "nerd.flow.answerCuts", { count: 1 })]);
      expect(badges(timeline([], locale, [thinkingStopped(false)])), locale).toEqual([tr(locale, "nerd.flow.thinkingStops", { count: 1 })]);
      for (const count of [1, 2, 5, 21]) {
        expect(tr(locale, "nerd.flow.thinkingStops", { count }), `${locale} ${count}`).not.toBe(tr(locale, "nerd.flow.answerCuts", { count }));
      }
    }
    expect(createTranslator("en")("nerd.flow.thinkingStops", { count: 2 })).toBe("Thinking stopped 2 times");
    expect(createTranslator("en")("nerd.flow.answerCuts", { count: 1 })).toBe("1 repeating answer cut");
  });
});

describe("execution flow: stages", () => {
  it("has the model at work from the plan on: a skill's form runs before turn 1 starts", () => {
    /** Each stage's state, in order: plan, model turn, tool calls, masking, answer, citation check. */
    const stages = (events: HarnessEvent[]): string[] =>
      [
        ...render(<ExecutionTimeline events={events} steps={[]} activeCalls={[]} isRunning bypassHarness={false} />).matchAll(
          /<li class="nerd-stage nerd-stage--(\w+)">/g,
        ),
      ].map((match) => match[1] ?? "");
    const plan = { type: "plan", timestamp: MOCK_NOW, plan: { inline: [], searchable: [], cards: {} }, bypassHarness: false } as unknown as HarnessEvent;
    const turn: HarnessEvent = { type: "turn_start", timestamp: MOCK_NOW, turn: 1, maxTurns: 4, phase: "tools" };
    expect(stages([])).toEqual(["active", "idle", "idle", "idle", "idle", "idle"]);
    expect(stages([plan])).toEqual(["done", "active", "idle", "idle", "idle", "idle"]);
    expect(stages([plan, turn])).toEqual(["done", "active", "idle", "idle", "idle", "idle"]);
  });
});

// ---------------------------------------------------------------------------
// Citation line preview
// ---------------------------------------------------------------------------

describe("citation line preview", () => {
  const doc = MOCK_DOCUMENTS.outageLog;
  const target = { documentName: doc.name, line: 1204, endLine: 1206 };
  // Effects do not run on the server, so the lines are never read here.
  const store = { readLines: vi.fn(() => new Promise<string[]>(() => undefined)) } as unknown as DocumentStore;

  function preview(onClose = vi.fn(), onInspectInNerd = vi.fn()): AnyElement {
    return probe(() => LinePreviewModal({ target, documents: [doc], store, onClose, onInspectInNerd }));
  }

  it("starts on Close, so Enter cannot switch the app to Nerd Mode", () => {
    const onClose = vi.fn();
    const onInspectInNerd = vi.fn();
    const dialog = preview(onClose, onInspectInNerd);
    expect(dialog.type).toBe(Dialog);
    const buttons = findAll(dialog.props.footer as ReactNode, (el) => el.type === "button");
    expect(buttons).toHaveLength(2);
    const [inspect, close] = buttons as [AnyElement, AnyElement];
    expect(close.props.className).toBe("btn btn-primary");
    expect(close.props.ref).toBeDefined();
    expect(dialog.props.initialFocusRef).toBe(close.props.ref);
    expect(inspect.props.ref).toBeUndefined();

    (close.props.onClick as () => void)();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onInspectInNerd).not.toHaveBeenCalled();
    (inspect.props.onClick as () => void)();
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onInspectInNerd).toHaveBeenCalledWith(target);
  });

  it("shows the lines in a labelled region that the keyboard can reach and scroll, in every language", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const markup = render(
        <LinePreviewModal target={target} documents={[doc]} store={store} onClose={vi.fn()} onInspectInNerd={vi.fn()} />,
        locale,
      );
      const label = tr(locale, "nerd.heatmap.viewerLabel", { name: `⁨${doc.name}⁩` });
      expect(markup, locale).toContain(
        `<div class="nerd-lines nerd-lines--preview" dir="ltr" role="region" tabindex="0" aria-label="${label}">`,
      );
      // The loading line follows the UI language inside the left-to-right code box.
      expect(markup, locale).toContain(`<p class="nerd-empty" dir="auto">${tr(locale, "common.loading")}</p>`);
      expect(markup, locale).toContain(`<button type="button" class="btn btn-primary">${tr(locale, "common.close")}</button>`);
    }
  });

  it("renders nothing without a target", () => {
    expect(render(<LinePreviewModal target={null} documents={[doc]} store={store} onClose={vi.fn()} onInspectInNerd={vi.fn()} />)).toBe("");
  });

  it("opens the target's own document when two files share a name, by name only without an id", () => {
    const twin = { ...MOCK_DOCUMENTS.salesCsv, id: "twin", name: doc.name };
    expect(findPreviewDocument([doc, twin], { documentName: doc.name, documentId: "twin", line: 1 })).toBe(twin);
    expect(findPreviewDocument([doc, twin], { documentName: doc.name, line: 1 })).toBe(doc);
    // Its file was removed: a file with the same name is another file.
    expect(findPreviewDocument([doc, twin], { documentName: doc.name, documentId: "gone", line: 1 })).toBeUndefined();
  });

  it("marks a cited range whole and a read range only up to its first lines", () => {
    expect(previewRangeEnd({ documentName: doc.name, line: 1204, endLine: 1206 })).toBe(1206);
    expect(previewRangeEnd({ documentName: doc.name, line: 1, endLine: 5_000 })).toBe(5_000);
    expect(previewRangeEnd({ documentName: doc.name, line: 1, endLine: 5_000, kind: "read" })).toBe(READ_PREVIEW_LINES);
    expect(previewRangeEnd({ documentName: doc.name, line: 30, endLine: 40, kind: "read" })).toBe(40);
  });
});
