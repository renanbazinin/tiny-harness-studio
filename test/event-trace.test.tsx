import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChatPane } from "../src/components/ChatPane";
import { EventTrace } from "../src/components/EventTrace";
import { describeTraceEvent, isTraceEvent, safeJsonStringify } from "../src/components/eventTraceLogic";
import type { HarnessEvent, ToolStepRecord } from "../src/harness/types";
import { I18nProvider } from "../src/i18n/I18nProvider";
import type { ChatUiMessage } from "../src/state/types";

describe("safeJsonStringify", () => {
  it("matches JSON.stringify for plain data", () => {
    const value = { a: 1, b: ["x", null, true], c: { d: "e" } };
    expect(safeJsonStringify(value)).toBe(JSON.stringify(value));
    expect(safeJsonStringify(value, 2)).toBe(JSON.stringify(value, null, 2));
    expect(safeJsonStringify("text")).toBe('"text"');
    expect(safeJsonStringify(null)).toBe("null");
  });

  it("replaces cycles but keeps shared references", () => {
    const self: Record<string, unknown> = { name: "self" };
    self.me = self;
    expect(safeJsonStringify(self)).toBe('{"name":"self","me":"[Circular]"}');

    const outer: { inner: { back?: unknown; n: number } } = { inner: { n: 1 } };
    outer.inner.back = outer;
    expect(safeJsonStringify(outer)).toBe('{"inner":{"n":1,"back":"[Circular]"}}');

    const list: unknown[] = [1];
    list.push(list);
    expect(safeJsonStringify(list)).toBe('[1,"[Circular]"]');

    const shared = { v: 1 };
    expect(safeJsonStringify({ x: shared, y: [shared, shared] })).toBe('{"x":{"v":1},"y":[{"v":1},{"v":1}]}');
  });

  it("serializes a self-referencing harness event", () => {
    const events: unknown[] = [];
    const complete = { type: "complete", timestamp: 1, result: { text: "hi", events } };
    events.push(complete);
    expect(() => JSON.stringify(complete)).toThrow();
    expect(safeJsonStringify(complete)).toBe('{"type":"complete","timestamp":1,"result":{"text":"hi","events":["[Circular]"]}}');
  });

  it("turns BigInt into a string", () => {
    expect(safeJsonStringify({ n: BigInt(12) })).toBe('{"n":"12"}');
  });

  it("never throws", () => {
    const throwingGetter = {
      get boom(): string {
        throw new Error("getter");
      },
    };
    expect(safeJsonStringify(throwingGetter)).toBe("[object Object]");
    expect(safeJsonStringify({ toJSON: () => {
      throw new Error("toJSON");
    } })).toBe("[object Object]");
    const hostile = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(hostile, "x", {
      enumerable: true,
      get() {
        throw new Error("x");
      },
    });
    expect(safeJsonStringify(hostile)).toBe("[Unserializable]");
  });

  it("gives an empty string for values JSON cannot represent", () => {
    expect(safeJsonStringify(undefined)).toBe("");
    expect(safeJsonStringify(() => 1)).toBe("");
    expect(safeJsonStringify(Symbol("s"))).toBe("");
  });
});

describe("trace rows", () => {
  it("recognizes event-shaped values", () => {
    expect(isTraceEvent(null)).toBe(false);
    expect(isTraceEvent(undefined)).toBe(false);
    expect(isTraceEvent("plan")).toBe(false);
    expect(isTraceEvent({})).toBe(false);
    expect(isTraceEvent({ type: 1 })).toBe(false);
    expect(isTraceEvent({ type: "plan" })).toBe(true);
  });

  it("describes a well-formed event", () => {
    const row = describeTraceEvent({ type: "turn_start", timestamp: 0, turn: 2, maxTurns: 4, phase: "tools" });
    expect(row.label).toBe("TURN 2");
    expect(row.summary).toBe("Started turn 2/4 (tools)");
    expect(row.time).not.toBe("");
  });

  it("survives malformed events", () => {
    const broken = { type: "tool_call_end", timestamp: Number.NaN } as unknown as HarnessEvent;
    const row = describeTraceEvent(broken);
    expect(row).toEqual({ cls: "badge-muted", label: "TOOL_CALL_END", summary: "", time: "" });
    const plan = { type: "plan", timestamp: "soon", plan: null, bypassHarness: false } as unknown as HarnessEvent;
    expect(describeTraceEvent(plan)).toMatchObject({ label: "PLAN 5K", summary: "", time: "" });
  });

  it("renders a trace with junk entries without crashing", () => {
    const events = [
      null,
      { type: "tool_call_end", timestamp: 1 },
      { type: "text_delta", timestamp: 2, turn: 1, delta: "streamed-delta-text" },
      { type: "turn_start", timestamp: 3, turn: 1, maxTurns: 2, phase: "final" },
    ] as unknown as HarnessEvent[];
    const html = renderToStaticMarkup(<EventTrace events={events} />);
    expect(html).toContain("TURN 1");
    expect(html).toContain("TOOL_CALL_END");
    // Streaming deltas are not trace rows (decorative icons still carry aria-hidden, so match the text).
    expect(html).not.toContain("streamed-delta-text");
    expect(html).not.toContain("TEXT_DELTA");
  });
});

function step(id: string, name: string): ToolStepRecord {
  return {
    id,
    turn: 1,
    name,
    args: {},
    describe: name,
    summary: "ok",
    startedAt: 0,
    durationMs: 12,
    resultChars: 10,
    resultTokens: 3,
  };
}

function renderChat(messages: ChatUiMessage[], extra: { queuedText?: string | null; locale?: "en" | "he" } = {}) {
  return renderToStaticMarkup(
    <I18nProvider initialLocale={extra.locale ?? "en"}>
      <ChatPane
        messages={messages}
        documents={[]}
        modelLabel="Gemma"
        bypassHarness={false}
        isRunning={false}
        inputText=""
        onChangeInput={() => {}}
        onSend={() => {}}
        onStop={() => {}}
        onClearChat={() => {}}
        onLoadSamples={() => {}}
        onJumpToCitation={() => {}}
        queuedText={extra.queuedText}
        queuedModelLabel="Gemma 2 2B"
        onCancelQueued={() => {}}
      />
    </I18nProvider>,
  );
}

describe("ChatPane", () => {
  it("shows a translated error headline with the raw detail", () => {
    const html = renderChat([
      { id: "u", role: "user", text: "hi" },
      { id: "a", role: "assistant", text: "", errorCode: "timeout", error: "AbortError: deadline" },
    ]);
    expect(html).toContain("The model took too long to respond.");
    expect(html).toContain("AbortError: deadline");
    const he = renderChat([{ id: "a", role: "assistant", text: "", errorCode: "timeout" }], { locale: "he" });
    expect(he).not.toContain("The model took too long");
  });

  it("still shows a legacy raw error", () => {
    expect(renderChat([{ id: "a", role: "assistant", text: "", error: "Old failure" }])).toContain("Old failure");
  });

  it("renders every tool step, including repeated ids", () => {
    const html = renderChat([
      { id: "a", role: "assistant", text: "", toolSteps: [step("s1", "search"), step("s1", "search"), step("s2", "read")] },
    ]);
    expect(html.match(/class="tool-pill"/g)).toHaveLength(3);
  });

  it("shows the queued-send chip only while something is queued", () => {
    expect(renderChat([], { queuedText: "hello" })).toContain("Sends when <bdi dir=\"ltr\">Gemma 2 2B</bdi> is ready");
    expect(renderChat([], { queuedText: null })).not.toContain("Sends when");
  });
});
