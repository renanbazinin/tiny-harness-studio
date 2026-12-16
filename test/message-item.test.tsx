/**
 * MessageItem and the thinking panel rendered on the server: user bubbles, assistant
 * replies with activity, every error kind, stopped / length-cut / empty replies, the waiting state,
 * Hebrew and Arabic text, compact density, header variants and the metrics grid.
 *
 * The Markdown renderer and the normaliser are replaced here by small stand-ins, so these tests
 * check MessageItem's own contract (what it passes and shows around the body) and do not depend on
 * the Markdown pipeline.
 */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { InlineEditor } from "../src/components/message/InlineEditor";
import { formatElapsed } from "../src/components/message/LiveTimer";
import { MessageItem, type MessageItemProps } from "../src/components/message/MessageItem";
import { buildMetricRows } from "../src/components/message/MetricsGrid";
import { ThinkingPanel } from "../src/components/message/ThinkingPanel";
import {
  citationSummaryOf,
  droppedMessageCount,
  editorKeyAction,
  editSubmitOutcome,
  errorViewOf,
  finishTagOf,
  footerModelLabel,
  isAnswerVisible,
  replyDurationMs,
  replyEndAnnouncement,
} from "../src/components/message/messageLogic";
import { claimReplyFocus, focusWithinOrLost, REPLY_FOCUS_TTL_MS, requestReplyFocus } from "../src/components/message/replyFocus";
import type { ToolStepRecord } from "keyhole-harness";
import { ALL_CHAT_ERROR_CODES } from "../src/hooks/studioLogic";
import { createFormatters } from "../src/i18n/format";
import { I18nProvider } from "../src/i18n/I18nProvider";
import type { Locale } from "../src/i18n/locales";
import { createTranslator } from "../src/i18n/translate";
import type { ActivityStep, ChatErrorCode, ChatUiMessage, EvidenceFile, MessageEvidence, MessageMetrics } from "../src/state/types";
import { all, buttonNamed, click, mount, query, useFakeDom } from "./helpers/fakeDom";
import { MOCK_MESSAGES, MOCK_NOW } from "./helpers/mockStudioState";

vi.mock("../src/components/markdown/Markdown", () => ({
  Markdown: (props: { text: string; variant?: string; streaming?: boolean; truncated?: boolean; idPrefix?: string }) => (
    <div
      className="md-stand-in"
      dir="auto"
      data-variant={props.variant ?? "default"}
      data-streaming={String(props.streaming === true)}
      data-truncated={String(props.truncated === true)}
      data-id-prefix={props.idPrefix}
    >
      {props.text}
    </div>
  ),
  preloadMarkdownExtras: () => Promise.resolve(),
}));

vi.mock("../src/components/markdown/normalize", () => ({
  normalizeModelMarkdown: (text: string) => text.replace(/<think>[\s\S]*?<\/think>/g, "").trim(),
}));

vi.mock("../src/components/markdown/CodeBlock", () => ({
  CodeBlock: (props: { code: string }) => <pre className="code-stand-in">{props.code}</pre>,
}));

const noop = (): void => undefined;
const en = createTranslator("en");
/** First-strong isolate / pop directional isolate (what `isolate()` wraps technical names in). */
const FSI = "⁨";
const PDI = "⁩";

type RenderProps = Partial<MessageItemProps> & { message: ChatUiMessage };

function render(node: ReactNode, locale: Locale = "en"): string {
  return renderToStaticMarkup(<I18nProvider initialLocale={locale}>{node}</I18nProvider>);
}

function renderMessage(props: RenderProps, locale: Locale = "en"): string {
  return render(<MessageItem isLastAssistant={false} busy={false} {...props} />, locale);
}

/** Visible text of rendered markup (tags removed, entities decoded). */
function textOf(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** Accessible names of the rendered buttons. */
function buttonLabels(html: string): string[] {
  return [...html.matchAll(/<button[^>]*aria-label="([^"]*)"/g)].map((m) => textOf(m[1] ?? ""));
}

const BASE_METRICS: MessageMetrics = {
  modelLabel: "Qwen 3.5 2B",
  backend: "webgpu",
  startedAt: MOCK_NOW - 10_000,
  firstTextAt: MOCK_NOW - 8_000,
  endedAt: MOCK_NOW - 5_800,
  finishReason: "stop",
};

function reply(overrides: Partial<ChatUiMessage> = {}): ChatUiMessage {
  return { id: "r1", role: "assistant", text: "Here is the answer.", createdAt: MOCK_NOW - 10_000, metrics: BASE_METRICS, ...overrides };
}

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
// User messages
// ---------------------------------------------------------------------------

describe("user message", () => {
  it("renders a bubble with automatic direction and Edit / Copy actions", () => {
    const html = renderMessage({ message: MOCK_MESSAGES.userQuestion, onEditAndResend: noop });
    expect(html).toContain('<article class="msg-item msg-item--user msg-item--settled" data-message-id="msg-1">');
    expect(html).toContain('<h3 class="sr-only">You said</h3>');
    expect(html).toContain('<div class="msg-user__text" dir="auto">What caused the outage in prod-outage.log? Cite the lines.</div>');
    expect(buttonLabels(html)).toEqual(["Edit", "Copy"]);
  });

  it("hides Edit without a handler and disables it while a reply is generating", () => {
    expect(buttonLabels(renderMessage({ message: MOCK_MESSAGES.userQuestion }))).toEqual(["Copy"]);
    const busy = renderMessage({ message: MOCK_MESSAGES.userQuestion, onEditAndResend: noop, busy: true });
    expect(busy).toMatch(/<button disabled=""[^>]*aria-label="Edit"/);
  });

  it("keeps Hebrew and Arabic text in their own direction, in any UI language", () => {
    const hebrew = renderMessage({ message: MOCK_MESSAGES.hebrewUser, onEditAndResend: noop });
    expect(hebrew).toContain('<div class="msg-user__text" dir="auto">תוכל לסכם את זה בעברית? שלוש נקודות בבקשה.</div>');
    const arabic: ChatUiMessage = { id: "u-ar", role: "user", text: "لخّص الملف في ثلاث نقاط من فضلك.", createdAt: MOCK_NOW };
    const html = renderMessage({ message: arabic, onEditAndResend: noop }, "ar");
    expect(html).toContain('<div class="msg-user__text" dir="auto">لخّص الملف في ثلاث نقاط من فضلك.</div>');
    expect(buttonLabels(html)).toEqual([createTranslator("ar")("common.edit"), createTranslator("ar")("common.copy")]);
    expect(html).toContain(`<h3 class="sr-only">${createTranslator("ar")("message.author.user")}</h3>`);
  });

  it("uses the compact density class", () => {
    expect(renderMessage({ message: MOCK_MESSAGES.userQuestion, density: "compact" })).toContain("msg-item--compact");
  });
});

// ---------------------------------------------------------------------------
// Assistant messages
// ---------------------------------------------------------------------------

describe("assistant message with activity", () => {
  const message = MOCK_MESSAGES.assistantWithTools;

  it("shows the closed panel with a one-line summary, the body and the footer", () => {
    const html = renderMessage({ message, isLastAssistant: true, onRegenerate: noop, currentModelLabel: "Gemma 2 2B" });
    const text = textOf(html);
    expect(html).toContain('<h3 class="sr-only">Assistant replied</h3>');
    expect(html).toContain('data-panel-state="closed"');
    expect(html).toContain('aria-expanded="false"');
    expect(text).toContain("Worked for 9.1s · 1 tool");
    expect(html).not.toContain("tp-body");
    // Body: wrapped with automatic direction, stable id prefix, not streaming.
    expect(html).toContain('<div class="msg-body" dir="auto"><div class="md-stand-in" dir="auto" data-variant="default" data-streaming="false" data-truncated="false" data-id-prefix="msg-2-">');
    expect(text).toContain("The outage was caused by **database connection pool exhaustion**");
    // Footer: no info button (the panel holds the metrics), Regenerate on the last reply.
    expect(buttonLabels(html)).toEqual(["Copy", "Regenerate", "View source"]);
    expect(html).toContain('aria-pressed="false"');
    // Metadata: duration, a model that differs from the current one, citations (one unsupported).
    expect(html).toContain('<span class="msg-meta-item" title="Total reply time">15s</span>');
    const model = message.metrics?.modelLabel ?? "";
    expect(html).toContain(`title="Answered by ${FSI}${model}${PDI}"><bdi dir="ltr">${model}</bdi></span>`);
    expect(html).toContain('class="msg-meta-item msg-cited msg-cited--partial" title="Citations found in the attached files: 2 of 3"');
    expect(text).toContain("2/3 cited");
    expect(html).not.toContain("msg-tag");
  });

  it("offers Regenerate only on the last reply and hides the model when it is the current one", () => {
    const older = renderMessage({ message, isLastAssistant: false, onRegenerate: noop, currentModelLabel: message.metrics?.modelLabel });
    expect(buttonLabels(older)).toEqual(["Copy", "View source"]);
    expect(older).not.toContain("Answered by");
    expect(older).not.toContain("msg-item--last");
  });

  it("names a demo reply with the translated demo label, not as a technical id", () => {
    const html = renderMessage({ message: reply({ metrics: { ...BASE_METRICS, backend: "demo", modelLabel: "Demo" } }), currentModelLabel: "Gemma 2 2B" }, "he");
    const he = createTranslator("he");
    expect(html).toContain(`title="${he("message.answeredBy", { model: he("app.model.demo") })}">${he("app.model.demo")}</span>`);
    expect(renderMessage({ message: reply({ metrics: { ...BASE_METRICS, backend: "demo" } }), currentModelLabel: "Demo" })).not.toContain("Answered by");
  });

  it("disables Regenerate while a reply is generating", () => {
    const html = renderMessage({ message, isLastAssistant: true, onRegenerate: noop, busy: true });
    expect(html).toMatch(/<button disabled=""[^>]*aria-label="Regenerate"/);
  });

  it("renders a Hebrew reply with automatic direction and full citations", () => {
    const html = renderMessage({ message: MOCK_MESSAGES.hebrewAssistant, currentModelLabel: "Qwen 3.5 2B" });
    expect(html).toContain('<div class="msg-body" dir="auto">');
    expect(textOf(html)).toContain("סיכום התקלה");
    expect(html).toContain("msg-cited");
    expect(html).not.toContain("msg-cited--partial");
    expect(textOf(html)).toContain("2/2 cited");
    // No panel: the metrics sit behind the info button.
    expect(html).not.toContain("tp-panel");
    expect(buttonLabels(html)).toEqual(["Copy", "View source", "Reply details"]);
    expect(html).toContain('aria-haspopup="dialog"');
  });

  it("renders an Arabic reply in the Arabic UI without English UI strings", () => {
    const ar = createTranslator("ar");
    const message: ChatUiMessage = reply({ id: "r-ar", text: "الإجابة: انقطع الاتصال بقاعدة البيانات عند الساعة 14:02." });
    const html = renderMessage({ message, isLastAssistant: true, onRegenerate: noop, currentModelLabel: "Qwen 3.5 2B" }, "ar");
    expect(html).toContain('<div class="msg-body" dir="auto">');
    expect(buttonLabels(html)).toEqual([ar("common.copy"), ar("common.regenerate"), ar("message.viewSource"), ar("message.details")]);
    expect(html).toContain(`<h3 class="sr-only">${ar("message.author.assistant")}</h3>`);
    expect(textOf(html)).not.toMatch(/Copy|Regenerate|View source|Total reply time/);
  });

  it("uses the compact density class", () => {
    expect(renderMessage({ message, density: "compact" })).toContain("msg-item--compact");
  });

  it("shows old messages' reasoning and stored tool records in the panel", () => {
    const record: ToolStepRecord = {
      id: "call_1",
      turn: 1,
      name: "read_document",
      args: { document: "notes.md", start_line: 1, end_line: 40 },
      describe: "Read notes.md L1-40",
      summary: "40 lines",
      startedAt: MOCK_NOW - 60_000,
      durationMs: 300,
      resultChars: 900,
      resultTokens: 220,
    };
    const legacy: ChatUiMessage = { id: "old", role: "assistant", text: "Old answer.", thinking: "Old reasoning.", toolSteps: [record] };
    const html = renderMessage({ message: legacy });
    expect(html).toContain('data-panel-state="closed"');
    expect(textOf(html)).toContain("Worked for 0.3s · 1 tool");
  });
});

describe("streaming assistant message", () => {
  it("auto-opens the panel on live reasoning with a ticking header and no footer", () => {
    const html = renderMessage({ message: MOCK_MESSAGES.streamingAssistant, isLastAssistant: true, onRegenerate: noop });
    expect(html).toContain("msg-item--streaming");
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('data-panel-state="open"');
    expect(html).toContain('aria-expanded="true"');
    expect(textOf(html)).toContain("Thinking… 4s");
    expect(html).toContain('class="tp-reasoning tp-reasoning--live" dir="auto" role="region"');
    expect(html).not.toContain("msg-foot");
    expect(html).not.toContain("msg-waiting");
  });

  it("shows pulsing dots before the first token, then 'Reading your message… 3s'", () => {
    const metrics: MessageMetrics = { modelLabel: "Gemma 2 2B", backend: "webgpu", startedAt: MOCK_NOW - 1_000 };
    const waiting: ChatUiMessage = { id: "w", role: "assistant", text: "", streaming: true, createdAt: MOCK_NOW - 1_000, metrics };
    const early = renderMessage({ message: waiting, isLastAssistant: true });
    expect(early).toContain('<span class="msg-dots" aria-hidden="true">');
    expect(early).toContain('<span class="sr-only">Generating a reply…</span>');
    expect(early).not.toContain("Reading your message");

    const later = renderMessage({ message: { ...waiting, metrics: { ...metrics, startedAt: MOCK_NOW - 3_200 } }, isLastAssistant: true });
    expect(textOf(later)).toContain("Reading your message… 3s");
  });

  it("passes the streaming flag to the Markdown body once text arrives", () => {
    const html = renderMessage({ message: reply({ streaming: true, text: "Partial", metrics: { ...BASE_METRICS, endedAt: undefined } }) });
    expect(html).toContain('data-streaming="true"');
    expect(html).not.toContain("msg-foot");
  });
});

// ---------------------------------------------------------------------------
// Errors, stopped, empty
// ---------------------------------------------------------------------------

const REGENERATE_ERRORS = new Set<ChatErrorCode>(["interrupted", "stopped-before-answer", "repetition", "no-answer"]);

describe("error callout", () => {
  // Every code: the list comes from a typed record, so a new code cannot be left out. "app-updated"
  // offers Reload page only while this page is out of date, a page-wide flag no test here sets: Retry.
  it.each(ALL_CHAT_ERROR_CODES)("shows the translated headline for %s with the right action", (code) => {
    const message = reply({ text: "", errorCode: code, metrics: { ...BASE_METRICS, finishReason: "error" } });
    const html = renderMessage({ message, isLastAssistant: true, onRegenerate: noop });
    expect(textOf(html)).toContain(en(`errors.chat.${code}`));
    const action = REGENERATE_ERRORS.has(code) ? "Regenerate" : "Retry";
    expect(textOf(html)).toContain(action);
    expect(html).not.toContain("<details");
    expect(html).not.toContain('role="alert"');
    // Not the last reply: no action.
    const older = renderMessage({ message, isLastAssistant: false, onRegenerate: noop });
    expect(older).not.toContain("msg-btn--solid");
  });

  it("shows the raw detail behind Details, left to right", () => {
    const html = renderMessage({ message: MOCK_MESSAGES.erroredAssistant, isLastAssistant: true, onRegenerate: noop });
    expect(html).toContain("msg-callout msg-callout--error");
    expect(textOf(html)).toContain(en("errors.chat.context-overflow"));
    expect(html).toContain('<summary class="msg-details__summary">Details</summary>');
    expect(html).toContain('<div class="msg-details__body" dir="ltr">Prompt tokens exceed context window size');
    expect(textOf(html)).toContain("Retry");
    // The notice-only timeline shows as quiet notes, not as a panel.
    expect(html).toContain('<ul class="tp-notes" aria-label="Notes">');
    expect(textOf(html)).toContain("The context window was full, so tool results were shortened.");
    expect(html).not.toContain("No answer text");
  });

  it("offers Regenerate for an interrupted reply and keeps its partial text", () => {
    const html = renderMessage({ message: reply({ errorCode: "interrupted", text: "Partial answer" }), isLastAssistant: true, onRegenerate: noop });
    expect(html).toContain("msg-callout--warn");
    expect(textOf(html)).toContain("This reply was interrupted");
    expect(textOf(html)).toContain("Partial answer");
    // The callout carries the action; the footer does not repeat it.
    expect(buttonLabels(html)).toEqual(["Copy", "View source", "Reply details"]);
    expect((textOf(html).match(/Regenerate/g) ?? []).length).toBe(1);
  });

  it("shows legacy messages with only a raw error as 'unknown' plus Details", () => {
    const legacy: ChatUiMessage = { id: "legacy", role: "assistant", text: "", error: "TypeError: Failed to fetch" };
    const html = renderMessage({ message: legacy, isLastAssistant: true, onRegenerate: noop });
    expect(textOf(html)).toContain(en("errors.chat.unknown"));
    expect(html).toContain('<div class="msg-details__body" dir="ltr">TypeError: Failed to fetch</div>');
    expect(errorViewOf(legacy)).toEqual({ code: "unknown", detail: "TypeError: Failed to fetch", tone: "error", action: "retry" });
  });

  it("translates the callout in Hebrew", () => {
    const he = createTranslator("he");
    const html = renderMessage({ message: MOCK_MESSAGES.erroredAssistant, isLastAssistant: true, onRegenerate: noop }, "he");
    expect(textOf(html)).toContain(he("errors.chat.context-overflow"));
    expect(textOf(html)).toContain(he("common.details"));
    expect(textOf(html)).toContain(he("common.retry"));
  });
});

describe("stopped, cut-off and empty replies", () => {
  it("tags a stopped reply quietly and heals its tail", () => {
    const html = renderMessage({ message: reply({ metrics: { ...BASE_METRICS, stopped: true } }), isLastAssistant: true, onRegenerate: noop });
    expect(html).toContain('<span class="msg-tag">Stopped</span>');
    expect(html).toContain('data-truncated="true"');
    expect(buttonLabels(html)).toEqual(["Copy", "Regenerate", "View source", "Reply details"]);
  });

  it("tags a reply cut at the length limit", () => {
    const html = renderMessage({ message: reply({ metrics: { ...BASE_METRICS, finishReason: "length" } }) });
    expect(html).toContain('<span class="msg-tag">Cut off at the length limit</span>');
  });

  it("says 'No answer text' with the finish reason and Regenerate when nothing is left after normalising", () => {
    const empty = reply({ text: "<think>Only reasoning.</think>\n\n", metrics: { ...BASE_METRICS, finishReason: "length" } });
    const html = renderMessage({ message: empty, isLastAssistant: true, onRegenerate: noop });
    expect(html).toContain('<span class="msg-empty__text">No answer text</span>');
    expect(html).toContain('<span class="msg-tag">Cut off at the length limit</span>');
    expect(textOf(html)).toContain("Regenerate");
    // Nothing to copy or view; the info button still shows the metrics.
    expect(buttonLabels(html)).toEqual(["Reply details"]);
    expect(renderMessage({ message: empty })).not.toContain("Regenerate");
  });

  it("notes earlier messages that were not sent", () => {
    const html = renderMessage({ message: reply({ metrics: { ...BASE_METRICS, droppedHistoryPairs: 2 } }) });
    expect(textOf(html)).toContain("4 earlier messages weren't sent (they didn't fit)");
    expect(textOf(renderMessage({ message: reply({ metrics: { ...BASE_METRICS, droppedHistoryPairs: 2 } }) }, "ru"))).toContain(
      "4 предыдущих сообщения не отправлены",
    );
  });
});

// ---------------------------------------------------------------------------
// Thinking panel header variants
// ---------------------------------------------------------------------------

const START = MOCK_NOW - 20_000;

function panel(activity: ActivityStep[], opts: { live?: boolean; answerVisible?: boolean; metrics?: MessageMetrics } = {}, locale: Locale = "en"): string {
  return render(
    <ThinkingPanel
      messageId="m"
      activity={activity}
      live={opts.live ?? false}
      answerVisible={opts.answerVisible ?? !(opts.live ?? false)}
      metrics={opts.metrics}
    />,
    locale,
  );
}

function headerText(html: string): string {
  const match = /<span class="tp-header__label">([\s\S]*?)<\/span><svg/.exec(html);
  return textOf(match?.[1] ?? "");
}

const runningTool: ActivityStep = {
  kind: "tool",
  id: "t1",
  turn: 1,
  callId: "call_1",
  name: "search_document",
  describe: 'Search prod-outage.log (keywords) for "ERROR|timeout"',
  args: { document_id: "prod-outage.log-1a2b3c4d", query: "ERROR|timeout" },
  startedAt: MOCK_NOW - 2_000,
  status: "running",
};

describe("thinking panel header", () => {
  it("live: thinking, a running tool, writing the answer, reading results", () => {
    const thinking: ActivityStep = { kind: "thinking", id: "a", turn: 1, text: "Hmm.", startedAt: MOCK_NOW - 4_000, lastDeltaAt: MOCK_NOW - 50 };
    expect(headerText(panel([thinking], { live: true }))).toBe("Thinking… 4s");
    expect(headerText(panel([runningTool], { live: true }))).toBe("Searching prod-outage.log for “ERROR|timeout”… 2s");
    const finishedTool: ActivityStep = { ...runningTool, status: "done", endedAt: MOCK_NOW - 1_000 };
    expect(headerText(panel([finishedTool], { live: true, answerVisible: false }))).toBe("Reading the results… 1s");
    expect(headerText(panel([finishedTool], { live: true, answerVisible: true }))).toBe("Writing the answer…");
  });

  it("done: thought for, worked for with tools, bulk reasoning", () => {
    const r1: ActivityStep = { kind: "thinking", id: "a", turn: 1, text: "One.", startedAt: START, lastDeltaAt: START + 2_000, endedAt: START + 2_000 };
    const r2: ActivityStep = { kind: "thinking", id: "b", turn: 2, text: "Two.", startedAt: START + 3_000, lastDeltaAt: START + 4_200, endedAt: START + 4_200 };
    expect(headerText(panel([r1, r2]))).toBe("Thought for 3.2s");

    const tool: ActivityStep = { ...runningTool, status: "done", startedAt: START + 2_100, endedAt: START + 2_400 };
    const metrics: MessageMetrics = { modelLabel: "Qwen 3.5 2B", backend: "webgpu", startedAt: START, firstTextAt: START + 9_100, endedAt: START + 12_000 };
    expect(headerText(panel([r1, tool, r2], { metrics }))).toBe("Worked for 9.1s · 1 tool");

    const bulk: ActivityStep = { kind: "thinking", id: "c", turn: 1, text: "x ".repeat(200), startedAt: START, lastDeltaAt: START, endedAt: START };
    expect(headerText(panel([bulk]))).toMatch(/^Reasoning · ~\d+ tokens$/);
  });

  it("translates the header", () => {
    const thinking: ActivityStep = { kind: "thinking", id: "a", turn: 1, text: "Hmm.", startedAt: MOCK_NOW - 4_000, lastDeltaAt: MOCK_NOW };
    expect(headerText(panel([thinking], { live: true }, "he"))).toMatch(/^חשיבה… /);
    expect(headerText(panel([thinking], { live: true }, "ru"))).toMatch(/^Размышляет… /);
    const tool: ActivityStep = { ...runningTool, status: "done", startedAt: START, endedAt: START + 300 };
    const metrics: MessageMetrics = { modelLabel: "Qwen 3.5 2B", backend: "webgpu", startedAt: START, firstTextAt: START + 9_100 };
    expect(headerText(panel([tool], { metrics }, "ar"))).toMatch(/^عمل لمدة .+ · أداة واحدة$/);
  });

  it("is a button with aria-expanded; the open panel lists the steps with stable keys", () => {
    const html = panel(MOCK_MESSAGES.assistantWithTools.activity ?? [], { live: true, answerVisible: false });
    expect(html).toContain('<button type="button" class="tp-header tp-header--live" aria-expanded="false">');
    const open = panel([{ kind: "thinking", id: "a", turn: 1, text: "Live.", startedAt: MOCK_NOW - 1_000, lastDeltaAt: MOCK_NOW }], { live: true });
    expect(open).toMatch(/aria-expanded="true" aria-controls="[^"]+"/);
    expect(open).toContain('<ol class="tp-timeline" aria-label="Reasoning and steps">');
  });

  it("renders nothing without activity or reasoning", () => {
    expect(panel([])).toBe("");
  });
});

describe("thinking panel reasoning", () => {
  it("shows the live reasoning text in the open panel", () => {
    const thinking: ActivityStep = { kind: "thinking", id: "a", turn: 1, text: "Working through the numbers.", startedAt: MOCK_NOW - 1_000, lastDeltaAt: MOCK_NOW };
    const html = panel([thinking], { live: true });
    expect(html).toContain('data-panel-state="open"');
    expect(html).toMatch(/<div class="tp-reasoning tp-reasoning--live"[^>]*>Working through the numbers\.<\/div>/);
  });

  it("shows an old message's flat reasoning closed, and nothing for blank text", () => {
    const html = render(<ThinkingPanel messageId="m" thinking="Done thinking about it." live={false} answerVisible />);
    expect(html).toContain('data-panel-state="closed"');
    expect(headerText(html)).toMatch(/^Reasoning · ~\d+ tokens?$/);
    expect(render(<ThinkingPanel messageId="m" thinking="   " live answerVisible={false} />)).toBe("");
  });
});

describe("notices of the harness's stops", () => {
  it("words a stopped thinking by the params saved with it, in every language", () => {
    const at = MOCK_NOW - 5_000;
    // As a saved chat gives them back: plain JSON.
    const saved = JSON.parse(
      JSON.stringify([
        { kind: "notice", id: "n1", turn: 1, tone: "warn", text: "English fallback.", at, code: "thinking-stopped", params: { reason: "loop", answerStep: 0 } },
        { kind: "notice", id: "n2", turn: 2, tone: "warn", text: "English fallback.", at, code: "answer-loop-stopped" },
      ]),
    ) as ActivityStep[];
    for (const locale of ["en", "ru", "he", "ar"] as const) {
      const t = createTranslator(locale);
      const text = textOf(renderMessage({ message: reply({ activity: saved }) }, locale));
      expect(text, locale).toContain(t("notices.thinking-stopped.loop.stopped"));
      expect(text, locale).toContain(t("notices.answer-loop-stopped"));
      expect(text, locale).not.toContain("English fallback.");
    }
    expect(textOf(renderMessage({ message: reply({ activity: saved }) }))).toContain(
      "Thinking started repeating itself, so it was stopped.",
    );
    // Saved without the params this version reads: the plain message.
    const plain = [{ kind: "notice", id: "n3", turn: 1, tone: "warn", text: "English fallback.", at, code: "thinking-stopped", params: { reason: "other" } }] as ActivityStep[];
    expect(textOf(renderMessage({ message: reply({ activity: plain }) }))).toContain("Thinking was stopped.");
  });
});

// ---------------------------------------------------------------------------
// Metrics and pure helpers
// ---------------------------------------------------------------------------

describe("metrics grid", () => {
  const fmt = createFormatters("en");

  it("lists reported and estimated values, never the WebLLM input tokens as context", () => {
    const metrics = MOCK_MESSAGES.assistantWithTools.metrics as MessageMetrics;
    const rows = buildMetricRows(metrics, en, fmt);
    expect(rows.map((r) => [r.id, r.value])).toEqual([
      ["ttft", "0.2s"],
      ["speed", "18.6 tok/s"],
      ["outputTokens", "212"],
      ["reasoningTokens", "~156"],
      ["context", "~83%"],
      ["turns", "2"],
      ["requests", "2"],
      ["model", metrics.modelLabel],
      ["outcome", "Completed"],
    ]);
    expect(rows.find((r) => r.id === "speed")?.title).toBeUndefined();
    expect(rows.find((r) => r.id === "reasoningTokens")?.title).toBe(en("thinking.metrics.tokensEstimated"));
    expect(rows.find((r) => r.id === "context")?.title).toBe("Estimated: ~3,420 of 4,096 tokens of the context window");
    expect(rows.find((r) => r.id === "model")?.ltr).toBe(true);
  });

  it("marks an estimated speed with '~' and a tooltip, translates the demo model, skips the outcome while live", () => {
    const rows = buildMetricRows(
      { modelLabel: "scripted", backend: "demo", startedAt: 0, decodeTps: 42.25, decodeTpsEstimated: true, outputTokens: 10, outputTokensEstimated: true },
      en,
      fmt,
    );
    expect(rows.find((r) => r.id === "speed")).toEqual({ id: "speed", label: "Speed", value: "~42.3 tok/s", title: en("thinking.metrics.speedEstimated") });
    expect(rows.find((r) => r.id === "model")).toEqual({ id: "model", label: "Model", value: "Demo", ltr: false });
    expect(rows.find((r) => r.id === "outputTokens")?.value).toBe("~10");
    expect(rows.some((r) => r.id === "outcome")).toBe(false);
  });
});

describe("message helpers", () => {
  it("decides when the answer counts as visible", () => {
    expect(isAnswerVisible("Answer", false)).toBe(true);
    expect(isAnswerVisible("  \n ", false)).toBe(false);
    expect(isAnswerVisible("Narration before a tool", true)).toBe(false);
  });

  it("names the model only when it differs from the current one; demo is translated", () => {
    expect(footerModelLabel(BASE_METRICS, "Qwen 3.5 2B", "Demo")).toBeUndefined();
    expect(footerModelLabel(BASE_METRICS, "Gemma 2 2B", "Demo")).toBe("Qwen 3.5 2B");
    expect(footerModelLabel(BASE_METRICS, undefined, "Demo")).toBe("Qwen 3.5 2B");
    expect(footerModelLabel({ ...BASE_METRICS, backend: "demo" }, "Demo", "Demo")).toBeUndefined();
    expect(footerModelLabel({ ...BASE_METRICS, backend: "demo" }, "Gemma 2 2B", "הדגמה")).toBe("הדגמה");
  });

  it("summarises citations, dropped history, finish tags and duration", () => {
    expect(citationSummaryOf(undefined)).toBeNull();
    expect(citationSummaryOf({ checked: 0, supported: 0, unchecked: 2, unsupported: [], citations: [] })).toBeNull();
    expect(citationSummaryOf({ checked: 3, supported: 2, unchecked: 0, unsupported: [], citations: [] })).toEqual({
      supported: 2,
      checked: 3,
      allSupported: false,
    });
    expect(droppedMessageCount({ ...BASE_METRICS, droppedHistoryPairs: 3 })).toBe(6);
    expect(droppedMessageCount(BASE_METRICS)).toBe(0);
    expect(finishTagOf({ metrics: { ...BASE_METRICS, stopped: true } }, false)).toBe("stopped");
    expect(finishTagOf({ metrics: { ...BASE_METRICS, stopped: true } }, true)).toBeUndefined();
    expect(finishTagOf({ metrics: { ...BASE_METRICS, finishReason: "length" } }, true)).toBe("length");
    expect(finishTagOf({ metrics: { ...BASE_METRICS, finishReason: "length" }, streaming: true }, false)).toBeUndefined();
    expect(replyDurationMs(BASE_METRICS)).toBe(4_200);
    expect(replyDurationMs({ ...BASE_METRICS, endedAt: undefined })).toBeUndefined();
  });

  it("formats live elapsed time in whole seconds, then as a duration", () => {
    expect(formatElapsed(3_900, createFormatters("en"))).toBe("3s");
    expect(formatElapsed(-5, createFormatters("en"))).toBe("0s");
    expect(formatElapsed(75_000, createFormatters("en"))).toBe("1m 15s");
  });
});

// ---------------------------------------------------------------------------
// Edit → Send, focus hand-off, status announcements, bidi in tooltips
// ---------------------------------------------------------------------------

describe("edit and resend", () => {
  it("keeps the editor open with the text unless the edit was taken", () => {
    expect(editSubmitOutcome("sent")).toEqual({ close: true, notice: null, focusReply: true });
    expect(editSubmitOutcome("queued")).toEqual({ close: true, notice: null, focusReply: false });
    // No model ready (none, loading or failed): the rewrite must not be thrown away.
    expect(editSubmitOutcome("needs-model")).toEqual({ close: false, notice: "needs-model", focusReply: false });
    expect(editSubmitOutcome("busy")).toEqual({ close: false, notice: null, focusReply: false });
    // The message is gone, or a handler that returns nothing: close, as before.
    expect(editSubmitOutcome("empty")).toEqual({ close: true, notice: null, focusReply: false });
    expect(editSubmitOutcome(undefined)).toEqual({ close: true, notice: null, focusReply: false });
  });

  it("says why Send did not go through in a status line that is always mounted", () => {
    const quiet = render(<InlineEditor initialText="Edited question" busy={false} onCancel={noop} onSubmit={noop} />);
    expect(quiet).toMatch(/<p id="[^"]+" class="sr-only" role="status"><\/p>/);
    expect(quiet).not.toContain("msg-editor__hint");

    const notice = { code: "needs-model", attempt: 1 } as const;
    const html = render(<InlineEditor initialText="Edited question" busy={false} onCancel={noop} onSubmit={noop} notice={notice} />);
    const hint = /<p id="([^"]+)" class="msg-editor__hint" role="status"><span>([^<]+)<\/span><\/p>/.exec(html);
    expect(hint?.[2]).toBe(en("message.edit.needsModel"));
    // The rewrite stays in the editor, and the hint describes it next to the "replaced" note.
    expect(html).toContain(">Edited question</textarea>");
    const describedBy = /aria-describedby="([^"]+)"/.exec(html)?.[1]?.split(" ") ?? [];
    expect(describedBy).toHaveLength(2);
    expect(describedBy).toContain(hint?.[1]);

    for (const locale of ["ru", "he", "ar"] as const) {
      const local = render(<InlineEditor initialText="x" busy={false} onCancel={noop} onSubmit={noop} notice={notice} />, locale);
      expect(textOf(local)).toContain(createTranslator(locale)("message.edit.needsModel"));
    }
  });
});

describe("inline editor keys", () => {
  const fine = { coarsePointer: false };
  const touch = { coarsePointer: true };

  it("sends on Enter, adds a line with Shift or Alt, and cancels on Esc", () => {
    expect(editorKeyAction({ key: "Enter" }, fine)).toBe("send");
    expect(editorKeyAction({ key: "Enter", shiftKey: true }, fine)).toBe("default");
    expect(editorKeyAction({ key: "Enter", altKey: true }, fine)).toBe("default");
    expect(editorKeyAction({ key: "Escape" }, fine)).toBe("cancel");
    expect(editorKeyAction({ key: "a" }, fine)).toBe("default");
  });

  it("adds a line on Enter on touch screens and sends on Ctrl/Cmd+Enter", () => {
    expect(editorKeyAction({ key: "Enter" }, touch)).toBe("default");
    expect(editorKeyAction({ key: "Enter", ctrlKey: true }, touch)).toBe("send");
    expect(editorKeyAction({ key: "Enter", metaKey: true }, touch)).toBe("send");
  });

  it("never sends or cancels while an IME composition is open, including Safari's keyCode 229", () => {
    expect(editorKeyAction({ key: "Enter", isComposing: true }, fine)).toBe("default");
    // Safari: the Enter that commits a candidate has isComposing false and keyCode 229.
    expect(editorKeyAction({ key: "Enter", isComposing: false, keyCode: 229 }, fine)).toBe("default");
    expect(editorKeyAction({ key: "Enter", ctrlKey: true, keyCode: 229 }, touch)).toBe("default");
    expect(editorKeyAction({ key: "Escape", isComposing: true }, fine)).toBe("default");
    expect(editorKeyAction({ key: "Escape", keyCode: 229 }, fine)).toBe("default");
    expect(editorKeyAction({ key: "Enter", keyCode: 13 }, fine)).toBe("send");
  });
});

describe("focus hand-off to the reply an action starts", () => {
  it("is claimed once, by the next reply row, within a short time", () => {
    expect(claimReplyFocus(1_000)).toBe(false);
    requestReplyFocus(1_000);
    expect(claimReplyFocus(1_010)).toBe(true);
    // One-shot: a later reply (another send) does not take focus.
    expect(claimReplyFocus(1_020)).toBe(false);
    // A request nothing claimed in time expires, and the late claim still consumes it.
    requestReplyFocus(5_000);
    expect(claimReplyFocus(5_000 + REPLY_FOCUS_TTL_MS + 1)).toBe(false);
    expect(claimReplyFocus(5_010)).toBe(false);
  });

  it("moves only focus that was inside the replaced row, or already lost", () => {
    const body = { name: "body" };
    const regenerateButton = { name: "regenerate" };
    const composer = { name: "composer" };
    const row = { contains: (node: unknown) => node === regenerateButton } as unknown as Element;
    const doc = (active: unknown): Document => ({ activeElement: active, body }) as unknown as Document;
    expect(focusWithinOrLost(row, doc(regenerateButton))).toBe(true);
    expect(focusWithinOrLost(row, doc(body))).toBe(true);
    expect(focusWithinOrLost(row, doc(null))).toBe(true);
    // Safari does not focus a clicked button: never take focus from the composer.
    expect(focusWithinOrLost(row, doc(composer))).toBe(false);
    expect(focusWithinOrLost(null, doc(composer))).toBe(false);
  });
});

describe("reply status announcements", () => {
  it("say how a reply ended, and leave errors to the callout's alert", () => {
    expect(replyEndAnnouncement({ hasError: false, emptyAnswer: false, finishTag: undefined })).toEqual({ kind: "done" });
    expect(replyEndAnnouncement({ hasError: false, emptyAnswer: false, finishTag: "stopped" })).toEqual({ kind: "finish", code: "stopped" });
    expect(replyEndAnnouncement({ hasError: false, emptyAnswer: false, finishTag: "length" })).toEqual({ kind: "finish", code: "length" });
    expect(replyEndAnnouncement({ hasError: false, emptyAnswer: true, finishTag: "length" })).toEqual({ kind: "empty" });
    expect(replyEndAnnouncement({ hasError: true, emptyAnswer: false, finishTag: undefined })).toBeNull();
  });

  it("mount an empty polite region next to a generating reply, outside its busy article", () => {
    const html = renderMessage({ message: MOCK_MESSAGES.streamingAssistant, isLastAssistant: true });
    expect(html).toContain('aria-busy="true"');
    expect(html).toMatch(/<\/article><p class="msg-status sr-only" role="status"><\/p>$/);
    // Replies that were already finished (a reopened chat) have nothing to announce.
    expect(renderMessage({ message: reply(), isLastAssistant: true })).not.toContain("msg-status");
    expect(renderMessage({ message: MOCK_MESSAGES.userQuestion })).not.toContain("msg-status");
  });
});

describe("model name in the footer tooltip", () => {
  it("is an isolated run inside a right-to-left sentence, so its parentheses stay in place", () => {
    const message = reply({ metrics: { ...BASE_METRICS, modelLabel: "Qwen 3.5 0.8B (f32)" } });
    const he = createTranslator("he");
    const hebrew = renderMessage({ message, currentModelLabel: "Gemma 2 2B" }, "he");
    expect(hebrew).toContain(`title="${he("message.answeredBy", { model: `${FSI}Qwen 3.5 0.8B (f32)${PDI}` })}"`);
    const arabic = renderMessage({ message, currentModelLabel: "Gemma 2 2B" }, "ar");
    expect(arabic).toContain(`title="الرد من ${FSI}Qwen 3.5 0.8B (f32)${PDI}"`);
    // A server model id that starts with neutral characters keeps them with the name.
    const server = reply({ metrics: { ...BASE_METRICS, backend: "openai", modelLabel: "./models/x.gguf" } });
    expect(renderMessage({ message: server, currentModelLabel: "Gemma 2 2B" }, "he")).toContain(`${FSI}./models/x.gguf${PDI}"`);
  });
});

// ---------------------------------------------------------------------------
// Basis line and Sources (AnswerBasis)
// ---------------------------------------------------------------------------

const OUTAGE_EVIDENCE: MessageEvidence = {
  v: 1,
  files: [
    {
      id: "sample-prod-outage",
      name: "prod-outage.log",
      placement: "card",
      totalLines: 4_812,
      read: [[553, 560]],
      matched: [[100, 140]],
      cited: [[118, 118]],
      seen: 49,
      calls: 2,
      named: true,
    },
  ],
  exact: [],
  maskedRounds: 0,
  outOfSteps: false,
  toolCalls: 2,
};

const PREVIEW_ONLY_EVIDENCE: MessageEvidence = {
  v: 1,
  files: [
    { id: "sample-sales-2026", name: "sales-2026.csv", placement: "card", totalLines: 1_221, read: [], matched: [], cited: [], seen: 0, calls: 0, named: true },
  ],
  exact: [],
  maskedRounds: 0,
  outOfSteps: false,
  toolCalls: 0,
};

describe("basis line", () => {
  it("warns when the reply never looked inside a preview-only file, in amber, with the remedy under Sources", () => {
    const html = renderMessage({ message: reply({ evidence: PREVIEW_ONLY_EVIDENCE }) });
    expect(html).toContain('<div class="msg-basis" role="group" aria-label="What this reply is based on">');
    expect(html).toContain('class="msg-basis__item msg-basis__item--warn" data-code="not-opened"');
    expect(textOf(html)).toContain("Answered without opening sales-2026.csv");
    expect(html).toContain('<bdi class="msg-basis__file-name" dir="auto">sales-2026.csv</bdi>');
    expect(html).toContain(`title="${en("message.basis.notOpenedTitle")}"`);
    // No ranges to open, but the explanation and remedy must be reachable without a pointer.
    expect(html).toMatch(/<button type="button" class="msg-basis__toggle" aria-expanded="false"><span>Sources<\/span>/);
    expect(html).not.toContain("msg-basis__panel");
    // When the card's preview size is known, the line says what the model saw of the file.
    const file = { ...PREVIEW_ONLY_EVIDENCE.files[0]!, preview: 9 };
    const shown = renderMessage({ message: reply({ evidence: { ...PREVIEW_ONLY_EVIDENCE, files: [file] } }) });
    expect(shown).toContain('class="msg-basis__item msg-basis__item--warn" data-code="not-opened"');
    expect(textOf(shown)).toContain("Answered from a preview only: the first 9 of 1,221 lines of sales-2026.csv");
  });

  it("calls reading a share of a big file info, not a warning, and keeps Sources collapsed", () => {
    const html = renderMessage({ message: reply({ evidence: OUTAGE_EVIDENCE }), onJumpToCitation: noop });
    expect(html).toContain('class="msg-basis__item msg-basis__item--info" data-code="read-fraction"');
    expect(html).not.toContain("msg-basis__item--warn");
    expect(textOf(html)).toContain("Read 49 of 4,812 lines of prod-outage.log");
    expect(html).toContain(`title="${en("message.basis.readTitle").replace(/'/g, "&#x27;")}"`);
    expect(html).toMatch(/<button type="button" class="msg-basis__toggle" aria-expanded="false"><span>Sources<\/span>/);
    expect(html).not.toContain("msg-basis__panel");
    expect(html).not.toContain("msg-basis__range");
    // Under the body, before the footer.
    expect(html.indexOf("md-stand-in")).toBeLessThan(html.indexOf("msg-basis"));
    expect(html.indexOf("msg-basis")).toBeLessThan(html.indexOf("msg-foot"));
  });

  it("shows an exact computation in green", () => {
    const evidence: MessageEvidence = {
      ...PREVIEW_ONLY_EVIDENCE,
      files: [{ ...(PREVIEW_ONLY_EVIDENCE.files[0] as EvidenceFile), read: [[1, 13]], seen: 13, calls: 1 }],
      exact: [{ tool: "aggregate_table", documentId: "sample-sales-2026", rows: 1_220 }],
      toolCalls: 1,
    };
    const html = renderMessage({ message: reply({ evidence }) });
    expect(html).toContain('class="msg-basis__item msg-basis__item--ok" data-code="exact-rows"');
    expect(textOf(html)).toContain("Computed exactly over 1,220 rows of sales-2026.csv");
  });

  it("words a raw run's cut-off and unsent files as info, and says why results were cut down", () => {
    const raw: MessageEvidence = {
      ...PREVIEW_ONLY_EVIDENCE,
      raw: true,
      files: [
        { id: "log", name: "prod-outage.log", placement: "card", totalLines: 560, read: [[1, 120]], matched: [], cited: [], seen: 120, calls: 0 },
        { id: "csv", name: "sales-2026.csv", placement: "card", totalLines: 1_221, read: [], matched: [], cited: [], seen: 0, calls: 0, named: true },
      ],
    };
    const html = renderMessage({ message: reply({ evidence: raw }) });
    expect(html).not.toContain("msg-basis__item--warn");
    expect(textOf(html)).toContain("Raw truncation: only the first 120 of 560 lines of prod-outage.log were sent");
    expect(textOf(html)).toContain("Raw truncation: sales-2026.csv did not fit and was not sent");

    const trimmed: MessageEvidence = { ...OUTAGE_EVIDENCE, trimmedToFit: true, maskedRounds: 0 };
    const shrunk = renderMessage({ message: reply({ evidence: trimmed }) });
    expect(shrunk).toContain('class="msg-basis__item msg-basis__item--warn" data-code="hidden-before-answer"');
    expect(shrunk).toContain(`title="${en("message.basis.hiddenTitleShrunk")}"`);
    const masked = renderMessage({ message: reply({ evidence: { ...trimmed, maskedRounds: 2 } }) });
    expect(masked).toContain(`title="${en("message.basis.hiddenTitle", { count: 2 })}"`);
    // Routine masking (no trimmedToFit) says nothing.
    expect(renderMessage({ message: reply({ evidence: { ...OUTAGE_EVIDENCE, maskedRounds: 2 } }) })).not.toContain("hidden-before-answer");
  });

  it("renders nothing for old replies without evidence, while streaming, or without answer text", () => {
    expect(renderMessage({ message: reply() })).not.toContain("msg-basis");
    expect(renderMessage({ message: reply({ evidence: OUTAGE_EVIDENCE, streaming: true }) })).not.toContain("msg-basis");
    expect(renderMessage({ message: reply({ evidence: OUTAGE_EVIDENCE, text: "", errorCode: "no-answer" }) })).not.toContain("msg-basis");
    // A record without files has no basis items.
    expect(renderMessage({ message: reply({ evidence: { ...OUTAGE_EVIDENCE, files: [] } }) })).not.toContain("msg-basis");
  });

  it("is translated in Russian, Hebrew and Arabic, with the file name isolated", () => {
    const ru = textOf(renderMessage({ message: reply({ evidence: OUTAGE_EVIDENCE }) }, "ru"));
    expect(ru).toContain(createTranslator("ru")("message.basis.readFraction", { file: "prod-outage.log", count: 49, total: 4_812 }));
    expect(ru).toMatch(/^Ответ ассистента.*Прочитано строк файла prod-outage\.log: 49 из 4\s812/u);
    const he = renderMessage({ message: reply({ evidence: PREVIEW_ONLY_EVIDENCE }) }, "he");
    expect(textOf(he)).toContain("התשובה נכתבה בלי לפתוח את הקובץ sales-2026.csv");
    expect(he).toContain('<bdi class="msg-basis__file-name" dir="auto">sales-2026.csv</bdi>');
    const ar = textOf(renderMessage({ message: reply({ evidence: OUTAGE_EVIDENCE }) }, "ar"));
    // 4,812 takes the "many" form (n % 100 = 12).
    expect(ar).toContain("قُرئ 49 من أصل 4,812 سطرًا في prod-outage.log");
    expect(ar).not.toMatch(/[٠-٩]/);
  });
});

describe("basis line Sources (on screen)", () => {
  useFakeDom();

  it("opens a file's lines from the Sources ranges", async () => {
    const onJump = vi.fn();
    await mount(<MessageItem message={reply({ evidence: OUTAGE_EVIDENCE })} isLastAssistant={false} busy={false} onJumpToCitation={onJump} />);
    const toggle = buttonNamed("Sources");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(all().some((el) => el.classList.contains("msg-basis__panel"))).toBe(false);

    await click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const panel = query(".msg-basis__panel");
    expect(panel.getAttribute("role")).toBe("region");
    expect(toggle.getAttribute("aria-controls")).toBe(panel.getAttribute("id"));
    const ranges = all().filter((el) => el.localName === "button" && el.classList.contains("msg-basis__range"));
    expect(ranges.map((el) => el.textContent)).toEqual(["L100–140", "L553–560", "L118"]);
    expect(ranges[2]?.getAttribute("aria-label")).toBe(`Open ${FSI}L118${PDI} of ${FSI}prod-outage.log${PDI}`);
    expect(panel.textContent).toContain(en("message.basis.note"));

    // By document id (two files can share a name); lines it was shown open as "read", not as cited.
    await click(buttonNamed("L118"));
    expect(onJump).toHaveBeenLastCalledWith({ documentName: "prod-outage.log", documentId: "sample-prod-outage", line: 118 });
    await click(buttonNamed("L100–140"));
    expect(onJump).toHaveBeenLastCalledWith({
      documentName: "prod-outage.log",
      documentId: "sample-prod-outage",
      line: 100,
      endLine: 140,
      kind: "read",
    });

    await click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(all().some((el) => el.classList.contains("msg-basis__panel"))).toBe(false);
  });

  it("shows each item's explanation in Sources, for keyboard, touch and screen-reader users", async () => {
    await mount(<MessageItem message={reply({ evidence: PREVIEW_ONLY_EVIDENCE })} isLastAssistant={false} busy={false} onJumpToCitation={noop} />);
    const toggle = buttonNamed("Sources");
    await click(toggle);
    const panel = query(".msg-basis__panel");
    expect(panel.textContent).toContain(en("message.basis.notOpenedTitle"));
    expect(panel.textContent).toContain(`sales-2026.csv${en("message.basis.notRead")}`);
    expect(all().some((el) => el.classList.contains("msg-basis__range"))).toBe(false);
  });

  it("does not list a whole file in the prompt that the answer did not use", async () => {
    const note: EvidenceFile = { id: "sample-tiny-note", name: "tiny-note.txt", placement: "inline", totalLines: 14, read: [[1, 14]], matched: [], cited: [], seen: 14, calls: 0 };
    await mount(
      <MessageItem
        message={reply({ evidence: { ...OUTAGE_EVIDENCE, files: [...OUTAGE_EVIDENCE.files, note] } })}
        isLastAssistant={false}
        busy={false}
        onJumpToCitation={noop}
      />,
    );
    await click(buttonNamed("Sources"));
    expect(query(".msg-basis__panel").textContent).not.toContain("tiny-note.txt");
  });

  it("lists ranges as plain text when nothing can open them", async () => {
    await mount(<MessageItem message={reply({ evidence: OUTAGE_EVIDENCE })} isLastAssistant={false} busy={false} />);
    await click(buttonNamed("Sources"));
    expect(all().filter((el) => el.classList.contains("msg-basis__range")).map((el) => el.localName)).toEqual(["span", "span", "span"]);
  });
});
