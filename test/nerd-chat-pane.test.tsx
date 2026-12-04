/**
 * Nerd Mode chat column (src/components/ChatPane.tsx) rendered with react-dom/server: messages
 * through the shared MessageItem in compact density with the Nerd strip under replies, the empty
 * states, the demo banner, the composer notes and buttons, Hebrew chrome, the composer keys and
 * the Escape rule of spec §3.3.
 *
 * Workstream A's Markdown renderer and normaliser are replaced by small stand-ins (as in
 * test/message-item.test.tsx), so these tests only check the chat column's own markup.
 */
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { ChatPane, type ChatPaneProps } from "../src/components/ChatPane";
import { escapeStopsReply } from "../src/components/chatPaneLogic";
import type { DocumentMeta, ToolStepRecord } from "../src/harness/types";
import { createFormatters } from "../src/i18n/format";
import { I18nProvider } from "../src/i18n/I18nProvider";
import type { Locale } from "../src/i18n/locales";
import { createTranslator, type MessageKey, type TranslateVars } from "../src/i18n/translate";
import type { ChatUiMessage } from "../src/state/types";
import { MOCK_DOCUMENTS, MOCK_MESSAGES, MOCK_NOW } from "./helpers/mockStudioState";

vi.mock("../src/components/markdown/Markdown", () => ({
  Markdown: (props: { text: string }) => (
    <div className="md-stand-in" dir="auto">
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

const noop = (): void => undefined;

function props(overrides: Partial<ChatPaneProps> = {}): ChatPaneProps {
  return {
    messages: [],
    documents: [],
    modelLabel: "Qwen 3.5 2B",
    backendTab: "webgpu",
    bypassHarness: false,
    isRunning: false,
    inputText: "",
    onChangeInput: noop,
    onSend: noop,
    onStop: noop,
    onClearChat: noop,
    onLoadSamples: noop,
    onJumpToCitation: noop,
    ...overrides,
  };
}

function render(overrides: Partial<ChatPaneProps> = {}, locale: Locale = "en"): string {
  return renderToStaticMarkup(
    <I18nProvider initialLocale={locale}>
      <ChatPane {...props(overrides)} />
    </I18nProvider>,
  );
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

type AnyElement = ReactElement<Record<string, unknown>>;

/** First element in a rendered tree (host elements and their children only) that matches. */
function findElement(node: ReactNode, match: (el: AnyElement) => boolean): AnyElement | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child as ReactNode, match);
      if (found) return found;
    }
    return undefined;
  }
  if (!isValidElement(node)) return undefined;
  const el = node as AnyElement;
  if (match(el)) return el;
  return findElement(el.props.children as ReactNode, match);
}

/**
 * ChatPane's element tree, captured by calling it inside a server render (so its hooks run), for
 * calling handlers that a static render cannot reach.
 */
function probe(overrides: Partial<ChatPaneProps> = {}): AnyElement {
  const captured: { tree?: AnyElement } = {};
  const paneProps = props(overrides);
  function Probe(): ReactElement {
    const tree = ChatPane(paneProps) as AnyElement;
    captured.tree = tree;
    return tree;
  }
  renderToStaticMarkup(
    <I18nProvider initialLocale="en">
      <Probe />
    </I18nProvider>,
  );
  if (!captured.tree) throw new Error("ChatPane did not render");
  return captured.tree;
}

type KeyInit = { key: string; shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; isComposing?: boolean; keyCode?: number };

/** Presses a key in the composer; returns whether the default action was prevented. */
function pressKey(tree: AnyElement, init: KeyInit): boolean {
  const textarea = findElement(tree, (el) => el.type === "textarea");
  const onKeyDown = textarea?.props.onKeyDown;
  if (typeof onKeyDown !== "function") throw new Error("composer textarea not found");
  let prevented = false;
  onKeyDown({
    key: init.key,
    shiftKey: init.shiftKey ?? false,
    ctrlKey: init.ctrlKey ?? false,
    metaKey: init.metaKey ?? false,
    altKey: init.altKey ?? false,
    nativeEvent: { isComposing: init.isComposing ?? false, keyCode: init.keyCode ?? (init.key === "Enter" ? 13 : 0) },
    preventDefault: () => {
      prevented = true;
    },
  });
  return prevented;
}

const CONVERSATION: ChatUiMessage[] = [
  MOCK_MESSAGES.userQuestion,
  MOCK_MESSAGES.assistantWithTools,
  MOCK_MESSAGES.hebrewUser,
  MOCK_MESSAGES.hebrewAssistant,
  MOCK_MESSAGES.userFollowUp,
  MOCK_MESSAGES.erroredAssistant,
];

const SAMPLE_DOCS: DocumentMeta[] = Object.values(MOCK_DOCUMENTS);

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

describe("messages", () => {
  it("renders every message with the shared MessageItem in compact density", () => {
    const html = render({ messages: CONVERSATION, documents: SAMPLE_DOCS, title: "Outage root cause" });
    expect(html).toContain(`<ol class="nerd-chat__list" aria-label="${tr("en", "nerd.chat.messages")}">`);
    expect(count(html, /<li class="nerd-chat__item nerd-chat__item--user">/)).toBe(3);
    expect(count(html, /<li class="nerd-chat__item nerd-chat__item--assistant">/)).toBe(3);
    expect(count(html, /msg-item--compact/)).toBe(6);
    // Message bodies (user text and the stand-in Markdown) follow their own direction.
    expect(html).toContain(esc(MOCK_MESSAGES.hebrewUser.text));
    expect(html).toContain('<div class="md-stand-in" dir="auto">');
    // No untranslated keys anywhere.
    expect(html).not.toMatch(/\b(?:nerd|common|app|message)\.[a-z][a-zA-Z]*\.?[a-zA-Z]*(?=[<"])/);
    expect(html).toContain('<h2 class="nerd-chat__title" dir="auto">Outage root cause</h2>');
  });

  it("shows the Nerd strip under replies with harness details only", () => {
    const html = render({ messages: CONVERSATION, documents: SAMPLE_DOCS });
    const fmt = createFormatters("en");
    expect(count(html, /<div class="nerd-strip">/)).toBe(1);
    expect(html).toContain(tr("en", "nerd.strip.saved", { percent: fmt.percent(0.72, 1) }));
    expect(html).toContain("72% saved");
    expect(html).toContain("3,420 tokens sent");
    // One tool pill per step, with the tool name as code and its duration.
    expect(count(html, /class="tool-pill"/)).toBe(1);
    expect(html).toContain("<code>search_document</code>");
    expect(html).toContain(fmt.duration(120));
    expect(html).toContain(`aria-label="${tr("en", "common.toolCalls", { count: 1 })}"`);
    expect(html).toMatch(/<button type="button" class="tool-pill" aria-expanded="false">/);
  });

  it("marks harness-off replies and keeps repeated step ids apart", () => {
    const steps: ToolStepRecord[] = [
      { ...(MOCK_MESSAGES.assistantWithTools.toolSteps?.[0] as ToolStepRecord) },
      { ...(MOCK_MESSAGES.assistantWithTools.toolSteps?.[0] as ToolStepRecord), deduped: true },
      { ...(MOCK_MESSAGES.assistantWithTools.toolSteps?.[0] as ToolStepRecord), name: "read_lines", error: "Range out of bounds" },
    ];
    const reply: ChatUiMessage = { id: "r-raw", role: "assistant", text: "Raw answer", bypassed: true, toolSteps: steps };
    const html = render({ messages: [MOCK_MESSAGES.userQuestion, reply] });
    expect(count(html, /class="tool-pill"/)).toBe(3);
    expect(html).toMatch(/<span class="badge badge-rose">[\s\S]*?Raw truncation<\/span>/);
    expect(html).toContain("nerd-tone-rose");
  });

  it("shows the header actions only for a chat with messages", () => {
    const withMessages = render({ messages: CONVERSATION });
    expect(withMessages).toContain(`${tr("en", "common.newChat")}</button>`);
    const empty = render();
    expect(empty).not.toContain(`${tr("en", "common.newChat")}</button>`);
    expect(empty).toContain(`<h2 class="nerd-chat__title" dir="auto">${tr("en", "common.newChat")}</h2>`);
  });

  it("names the harness state and the model in the header", () => {
    const on = render();
    expect(on).toContain(tr("en", "nerd.chat.harnessOn"));
    expect(on).toContain('<bdi dir="auto">Qwen 3.5 2B</bdi>');
    const off = render({ bypassHarness: true });
    expect(off).toContain(tr("en", "nerd.chat.harnessOff"));
    expect(off).not.toContain(tr("en", "nerd.chat.harnessOn"));
  });
});

// ---------------------------------------------------------------------------
// Empty states and banners
// ---------------------------------------------------------------------------

describe("empty chat", () => {
  it("offers the sample files when the chat has no files", () => {
    const html = render();
    expect(html).toContain(tr("en", "nerd.chat.emptyTitle"));
    expect(html).toContain(tr("en", "nerd.chat.emptyNoFiles"));
    expect(html).toContain(tr("en", "nerd.files.loadSamples"));
    expect(html).not.toContain('class="nerd-starters"');
    expect(html).toContain(`placeholder="${tr("en", "nerd.chat.placeholder")}"`);
  });

  it("suggests questions about the sample files", () => {
    const html = render({ documents: SAMPLE_DOCS });
    expect(html).toContain(`<ul class="nerd-starters" aria-label="${tr("en", "nerd.chat.starters")}">`);
    expect(count(html, /<button type="button" class="nerd-starter" dir="auto">/)).toBe(5);
    expect(html).toContain(tr("en", "nerd.starter.outage", { file: "prod-outage.log" }));
    expect(html).toContain(tr("en", "nerd.starter.sales", { file: "sales-2026.csv" }));
    expect(html).not.toContain(tr("en", "nerd.files.loadSamples"));
    expect(html).toContain(`placeholder="${tr("en", "nerd.chat.placeholderFiles")}"`);
  });

  it("suggests generic questions about other files", () => {
    const own: DocumentMeta = { ...MOCK_DOCUMENTS.salesCsv, id: "own-1", name: "q3-orders.csv" };
    const html = render({ documents: [own] });
    expect(count(html, /class="nerd-starter"/)).toBe(1);
    expect(html).toContain(tr("en", "nerd.starter.csv", { file: "q3-orders.csv" }));
  });

  it("isolates the file name in Hebrew and Arabic starters, as the chat view's chips do", () => {
    for (const locale of ["he", "ar"] as const) {
      const html = render({ documents: SAMPLE_DOCS }, locale);
      expect(html).toContain(tr(locale, "nerd.starter.sales", { file: "\u2068sales-2026.csv\u2069" }));
      expect(html).not.toContain(tr(locale, "nerd.starter.sales", { file: "sales-2026.csv" }));
    }
    // Left-to-right languages keep the plain name.
    expect(render({ documents: SAMPLE_DOCS }, "ru")).toContain(tr("ru", "nerd.starter.sales", { file: "sales-2026.csv" }));
  });

  it("disables the starters while a reply is generating", () => {
    const html = render({ documents: SAMPLE_DOCS, isRunning: true });
    expect(count(html, /<button type="button" class="nerd-starter" dir="auto" disabled="">/)).toBe(5);
  });

  it("sends a starter prompt when it is clicked", () => {
    const onSend = vi.fn();
    const tree = probe({ documents: SAMPLE_DOCS, onSend });
    const starter = findElement(tree, (el) => el.props.className === "nerd-starter");
    const onClick = starter?.props.onClick;
    if (typeof onClick !== "function") throw new Error("starter not found");
    onClick();
    expect(onSend).toHaveBeenCalledWith(createTranslator("en")("nerd.starter.outage", { file: "prod-outage.log" }));
  });

  it("shows the demo banner with a way to load a real model", () => {
    const html = render({ backendTab: "demo", onOpenModelPicker: noop });
    expect(html).toContain('<div class="nerd-banner" role="note">');
    expect(html).toContain(tr("en", "nerd.chat.demoBanner"));
    const button = `<button type="button" class="btn btn-sm">${tr("en", "nerd.chat.loadRealModel")}</button>`;
    expect(html).toContain(button);
    expect(render({ backendTab: "demo" })).not.toContain(button);
    expect(render({ backendTab: "webgpu" })).not.toContain("nerd-banner");
  });
});

// ---------------------------------------------------------------------------
// Composer
// ---------------------------------------------------------------------------

describe("composer", () => {
  it("labels the input, follows the text direction and shows the key hint", () => {
    const html = render({ inputText: "hello" });
    const textarea = html.match(/<textarea[^>]*>/)?.[0] ?? "";
    expect(textarea).toContain('dir="auto"');
    expect(textarea).toContain(`aria-label="${tr("en", "nerd.chat.inputLabel")}"`);
    expect(html).toContain("<kbd>Enter</kbd>");
    expect(html).toContain("<kbd>Shift+Enter</kbd>");
    expect(html).toMatch(/<button type="button" class="btn btn-primary nerd-composer__send">/);
  });

  it("gives an empty text box the page direction, and dir auto once it has text", () => {
    // An empty dir="auto" field is left-to-right: the he/ar placeholder would sit on the left.
    const textarea = (html: string): string => html.match(/<textarea[^>]*>/)?.[0] ?? "";
    expect(textarea(render())).toContain('dir="ltr"');
    expect(textarea(render({}, "he"))).toContain('dir="rtl"');
    expect(textarea(render({ inputText: "42" }, "ar"))).toContain('dir="rtl"');
    expect(textarea(render({ inputText: "hello" }, "he"))).toContain('dir="auto"');
  });

  it("disables Send for an empty message", () => {
    expect(render()).toMatch(/<button type="button" class="btn btn-primary nerd-composer__send" disabled="">/);
    expect(render({ inputText: "   " })).toMatch(/class="btn btn-primary nerd-composer__send" disabled=""/);
  });

  it("shows Stop (Esc) while this chat's reply is generating", () => {
    const html = render({ messages: [MOCK_MESSAGES.runningUser, MOCK_MESSAGES.streamingAssistant], isRunning: true });
    expect(html).toMatch(/<button type="button" class="btn nerd-composer__send" aria-keyshortcuts="Escape">/);
    expect(html).toContain(tr("en", "common.stop"));
    expect(html).not.toContain("nerd-composer__send\" disabled");
  });

  it("shows where a reply is running instead of Stop when another chat is generating", () => {
    const onView = vi.fn();
    const html = render({ isRunning: true, runningElsewhere: { title: "Q3 revenue by region", onView } });
    // The visible note is not a live region: the always-mounted status region reads it.
    expect(html).toContain('<div class="nerd-composer__note">');
    expect(html).toContain("Answering in “<bdi dir=\"auto\">Q3 revenue by region</bdi>”");
    expect(html).toContain(tr("en", "nerd.chat.view"));
    expect(html).not.toContain('aria-keyshortcuts="Escape"');

    const tree = probe({ isRunning: true, runningElsewhere: { title: "", onView } });
    const view = findElement(tree, (el) => el.type === "button" && el.props.children === createTranslator("en")("nerd.chat.view"));
    const onViewClick = view?.props.onClick;
    if (typeof onViewClick !== "function") throw new Error("View not found");
    onViewClick();
    expect(onView).toHaveBeenCalledTimes(1);
    const untitled = render({ isRunning: true, runningElsewhere: { title: "", onView } });
    expect(untitled).toContain(`<bdi dir="auto">${tr("en", "common.newChat")}</bdi>`);
  });

  it("shows the queued-send note with Cancel only while something is queued", () => {
    const onCancelQueued = vi.fn();
    const html = render({ queuedText: "Summarize the log", queuedModelLabel: "Gemma 2 2B", onCancelQueued });
    expect(html).toContain("Sends when <bdi dir=\"ltr\">Gemma 2 2B</bdi> is ready");
    expect(html).toContain(`${tr("en", "common.cancel")}</button>`);
    expect(render({ queuedText: null })).not.toContain("Sends when");

    const tree = probe({ queuedText: "Summarize the log", queuedModelLabel: "Gemma 2 2B", onCancelQueued });
    const cancel = findElement(tree, (el) => el.type === "button" && el.props.children === createTranslator("en")("common.cancel"));
    const onCancelClick = cancel?.props.onClick;
    if (typeof onCancelClick !== "function") throw new Error("Cancel not found");
    onCancelClick();
    expect(onCancelQueued).toHaveBeenCalledTimes(1);
  });

  it("announces the notes through one status region that is always mounted", () => {
    const region = (html: string): string =>
      html.match(/<div class="sr-only" role="status" aria-live="polite">(.*?)<\/div>/)?.[1] ?? "missing";
    expect(region(render())).toBe("");
    const queued = render({ queuedText: "Summarize the log", queuedModelLabel: "Gemma 2 2B", onCancelQueued: noop });
    expect(region(queued)).toBe(`<p>${tr("en", "app.queue.waiting", { model: "Gemma 2 2B" })}</p>`);
    const elsewhere = render({ isRunning: true, runningElsewhere: { title: "Q3 revenue by region", onView: noop } });
    expect(region(elsewhere)).toBe(`<p>${tr("en", "nerd.chat.runningElsewhere", { title: "Q3 revenue by region" })}</p>`);
    const untitled = render({ isRunning: true, runningElsewhere: { title: "", onView: noop } }, "he");
    expect(region(untitled)).toBe(`<p>${tr("he", "nerd.chat.runningElsewhere", { title: createTranslator("he")("common.newChat") })}</p>`);
  });

  it("wraps the model bar above the composer", () => {
    const html = render({ modelBar: <span className="bar-stand-in">bar</span> });
    expect(html).toContain('<div class="nerd-chat__modelbar"><span class="bar-stand-in">bar</span></div>');
    expect(render()).not.toContain("nerd-chat__modelbar");
  });

  it("sends with Enter and Ctrl/Cmd+Enter, never with Shift/Alt+Enter or during IME composition", () => {
    const onSend = vi.fn();
    const tree = probe({ inputText: "What failed?", onSend });

    expect(pressKey(tree, { key: "Enter" })).toBe(true);
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenLastCalledWith();
    expect(pressKey(tree, { key: "Enter", ctrlKey: true })).toBe(true);
    expect(pressKey(tree, { key: "Enter", metaKey: true })).toBe(true);
    expect(onSend).toHaveBeenCalledTimes(3);

    expect(pressKey(tree, { key: "Enter", shiftKey: true })).toBe(false);
    expect(pressKey(tree, { key: "Enter", altKey: true })).toBe(false);
    expect(pressKey(tree, { key: "Enter", isComposing: true })).toBe(false);
    expect(pressKey(tree, { key: "Enter", keyCode: 229 })).toBe(false);
    expect(pressKey(tree, { key: "a" })).toBe(false);
    expect(onSend).toHaveBeenCalledTimes(3);
  });

  it("does not send an empty message or while a reply is generating", () => {
    const onSend = vi.fn();
    pressKey(probe({ inputText: "  ", onSend }), { key: "Enter" });
    pressKey(probe({ inputText: "Next question", isRunning: true, onSend }), { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Escape (spec §3.3)
// ---------------------------------------------------------------------------

describe("escapeStopsReply", () => {
  const base = { key: "Escape", defaultPrevented: false, modalOpen: false, focusInColumn: true };

  it("stops the reply when nothing else used the key", () => {
    expect(escapeStopsReply(base)).toBe(true);
  });

  it("leaves the key to menus, dialogs and other columns", () => {
    expect(escapeStopsReply({ ...base, defaultPrevented: true })).toBe(false);
    expect(escapeStopsReply({ ...base, modalOpen: true })).toBe(false);
    expect(escapeStopsReply({ ...base, focusInColumn: false })).toBe(false);
    expect(escapeStopsReply({ ...base, key: "Enter" })).toBe(false);
    expect(escapeStopsReply({ ...base, key: "Esc" })).toBe(false);
  });

  it("ignores Esc with a modifier or during an IME composition", () => {
    expect(escapeStopsReply({ ...base, modified: true })).toBe(false);
    expect(escapeStopsReply({ ...base, composing: true })).toBe(false);
    expect(escapeStopsReply({ ...base, modified: false, composing: false })).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Languages
// ---------------------------------------------------------------------------

describe("languages", () => {
  for (const locale of ["ru", "he", "ar"] as const) {
    it(`translates the chat chrome (${locale})`, () => {
      const html = render({ messages: CONVERSATION, documents: SAMPLE_DOCS, inputText: "x" }, locale);
      expect(html).toContain(`aria-label="${tr(locale, "nerd.chat.inputLabel")}"`);
      expect(html).toContain(`placeholder="${tr(locale, "nerd.chat.placeholderFiles")}"`);
      expect(html).toContain(tr(locale, "nerd.chat.harnessOn"));
      expect(html).toContain(tr(locale, "common.send"));
      expect(html).not.toContain(">Harness on<");
      expect(html).not.toMatch(/>nerd\.[a-z]/);
      // Tool names stay as code; user text keeps its own direction.
      expect(html).toContain("<code>search_document</code>");
      expect(html).toContain(esc(MOCK_MESSAGES.hebrewUser.text));
    });
  }

  it("isolates the other chat's title in an RTL sentence", () => {
    const html = render({ isRunning: true, runningElsewhere: { title: "Q3 revenue by region", onView: noop } }, "he");
    expect(html).toContain('<bdi dir="auto">Q3 revenue by region</bdi>');
    expect(html).not.toContain("Answering in");
  });
});
