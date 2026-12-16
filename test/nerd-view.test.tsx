/**
 * Nerd Mode (src/views/NerdView.tsx and the setup column in src/components/Sidebar.tsx) rendered
 * with react-dom/server in every mock state and language: the top bar with Back to chat, the pane
 * switcher, the shared model picker and settings dialogs driven by the hook's state, and the files
 * of the current chat versus the library (attach / detach).
 *
 * Handlers that a static render cannot reach are called on the element trees the components
 * return, captured inside a server render so their hooks run ("probes").
 */
import { isValidElement, type ReactElement, type ReactNode } from "react";
import type { Budget, TurnBudgetSnapshot } from "keyhole-harness";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { ChatPane } from "../src/components/ChatPane";
import { ModelPickerModal } from "../src/components/model/ModelPickerModal";
import { ModelPill } from "../src/components/model/ModelPill";
import { SettingsModal } from "../src/components/settings/SettingsModal";
import type { PushToast } from "../src/components/shell/Toasts";
import { nerdFileActions } from "../src/components/nerdFileActions";
import { Sidebar } from "../src/components/Sidebar";
import { TokenBudgetMeter } from "../src/components/TokenBudgetMeter";
import type { StudioState } from "../src/hooks/useStudioState";
import { createFormatters } from "../src/i18n/format";
import { I18nProvider } from "../src/i18n/I18nProvider";
import { localeDirection, SUPPORTED_LOCALES, type Locale } from "../src/i18n/locales";
import { createTranslator, type MessageKey, type TranslateVars } from "../src/i18n/translate";
import { NerdView } from "../src/views/NerdView";
import {
  chatWithMessages,
  demo,
  loading,
  MOCK_DOCUMENTS,
  MOCK_NOW,
  mockStates,
  mockStudioState,
  otherChatRunning,
} from "./helpers/mockStudioState";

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

type AnyElement = ReactElement<Record<string, unknown>>;

function html(node: ReactElement, locale: Locale = "en"): string {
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

function findOne(node: ReactNode, match: (el: AnyElement) => boolean): AnyElement {
  const found = findAll(node, match)[0];
  if (!found) throw new Error("element not found");
  return found;
}

/** Element of a function component with this name. */
function ofComponent(name: string): (el: AnyElement) => boolean {
  return (el) => typeof el.type === "function" && el.type.name === name;
}

/** Calls `render` inside a server render (so hooks work) and returns the tree it produced. */
function probe(render: () => ReactNode, locale: Locale = "en"): AnyElement {
  const captured: { tree?: AnyElement } = {};
  function Probe(): ReactElement {
    const tree = render() as AnyElement;
    captured.tree = tree;
    return tree;
  }
  html(<Probe />, locale);
  if (!captured.tree) throw new Error("nothing rendered");
  return captured.tree;
}

/** The tree a component element renders (one level down). */
function expand(el: AnyElement): AnyElement {
  const component = el.type as (props: Record<string, unknown>) => ReactNode;
  return probe(() => component(el.props));
}

function call(el: AnyElement, prop: string, ...args: unknown[]): void {
  const handler = el.props[prop];
  if (typeof handler !== "function") throw new Error(`${prop} is not a function`);
  handler(...args);
}

const RAW_KEY = /(?:^|[\s>"'(])(?:nerd|common|app)\.[a-z][a-zA-Z]*(?:\.[a-zA-Z]+)*/;

const noToast: PushToast = () => undefined;

// ---------------------------------------------------------------------------
// Every state, every language
// ---------------------------------------------------------------------------

describe("NerdView in every state and language", () => {
  for (const [name, studio] of Object.entries(mockStates)) {
    for (const locale of SUPPORTED_LOCALES) {
      it(`${name} (${locale}) renders without raw message keys`, () => {
        const markup = html(<NerdView studio={{ ...studio, uiMode: "nerd" }} />, locale);
        expect(markup).toContain(`<div class="nerd-shell" data-pane="chat" dir="${localeDirection(locale)}" lang="${locale}">`);
        expect(markup).not.toMatch(RAW_KEY);
        expect(markup).toContain(tr(locale, "nerd.backToChat"));
        expect(markup).toContain(`<h1 class="nerd-topbar__title">${tr(locale, "nerd.title")}</h1>`);
        const textarea = markup.match(/<textarea class="nerd-composer__input"[^>]*>/)?.[0] ?? "";
        // The page direction while the box is empty (an empty dir="auto" field is left-to-right).
        expect(textarea).toContain(`dir="${/\p{L}/u.test(studio.inputText) ? "auto" : localeDirection(locale)}"`);
        expect(textarea).toContain(`aria-label="${tr(locale, "nerd.chat.inputLabel")}"`);
        // Three panes, each labelled.
        for (const pane of ["setup", "chat", "inspect"] as const) {
          expect(markup).toContain(`aria-label="${tr(locale, `nerd.panes.${pane}`)}"`);
        }
      });
    }
  }
});

// ---------------------------------------------------------------------------
// Top bar and panes
// ---------------------------------------------------------------------------

describe("top bar", () => {
  it("goes back to the chat view", () => {
    const setUiMode = vi.fn();
    const tree = probe(() => NerdView({ studio: mockStudioState({ uiMode: "nerd", setUiMode }) }));
    const back = findOne(tree, (el) => el.type === "button" && el.props.className === "btn btn-sm nerd-topbar__back");
    call(back, "onClick");
    expect(setUiMode).toHaveBeenCalledWith("minimal");
  });

  it("mirrors the back arrow in RTL and keeps the product name LTR", () => {
    const markup = html(<NerdView studio={chatWithMessages} />, "he");
    const back = markup.slice(markup.indexOf('class="btn btn-sm nerd-topbar__back"'));
    expect(back).toMatch(/^[^>]*><svg[^>]*class="[^"]*flip-rtl/);
    expect(markup).toContain('<span class="nerd-topbar__product" dir="ltr">TinyHarness Studio</span>');
  });

  it("opens settings and the model picker", () => {
    const setSettingsOpen = vi.fn();
    const openModelPicker = vi.fn();
    const tree = probe(() => NerdView({ studio: mockStudioState({ setSettingsOpen, openModelPicker }) }));
    const settings = findOne(tree, (el) => el.props.label === createTranslator("en")("common.settings"));
    call(settings, "onClick");
    expect(setSettingsOpen).toHaveBeenCalledWith(true);
    const pill = findOne(tree, (el) => el.type === ModelPill);
    call(pill, "onClick");
    expect(openModelPicker).toHaveBeenCalledTimes(1);
  });

  it("switches panes on narrow screens with pressed buttons", () => {
    const markup = html(<NerdView studio={chatWithMessages} />);
    expect(markup).toContain(`<div class="nerd-pane-switcher" role="group" aria-label="${tr("en", "nerd.panes.label")}">`);
    expect(count(markup, /class="nerd-pane-switcher__btn"/)).toBe(3);
    const switcher = markup.slice(markup.indexOf('class="nerd-pane-switcher"'), markup.indexOf('<main class="nerd-grid">'));
    expect(count(switcher, /class="nerd-pane-switcher__btn" aria-pressed="true"/)).toBe(1);
    expect(count(switcher, /class="nerd-pane-switcher__btn" aria-pressed="false"/)).toBe(2);
    expect(switcher).toMatch(/aria-pressed="true"><svg[^>]*>[\s\S]*?<\/svg><span>Chat<\/span><\/button>/);
  });
});

// ---------------------------------------------------------------------------
// Shared dialogs
// ---------------------------------------------------------------------------

describe("shared dialogs", () => {
  it("shows no dialog by default", () => {
    const tree = probe(() => NerdView({ studio: chatWithMessages }));
    expect(findAll(tree, (el) => el.type === ModelPickerModal)).toHaveLength(0);
    expect(findAll(tree, (el) => el.type === SettingsModal)).toHaveLength(0);
  });

  it("opens the model picker on the tab the hook asks for", () => {
    const closeModelPicker = vi.fn();
    const cases: Array<[StudioState["modelPicker"], string]> = [
      ["webgpu", "device"],
      ["demo", "device"],
      ["openai", "server"],
    ];
    for (const [modelPicker, tab] of cases) {
      const tree = probe(() => NerdView({ studio: mockStudioState({ modelPicker, closeModelPicker }) }));
      const picker = findOne(tree, (el) => el.type === ModelPickerModal);
      expect(picker.props.initialTab).toBe(tab);
      call(picker, "onClose");
    }
    expect(closeModelPicker).toHaveBeenCalledTimes(3);
  });

  it("opens settings, which can hand over to the model picker", () => {
    const setSettingsOpen = vi.fn();
    const openModelPicker = vi.fn();
    const tree = probe(() => NerdView({ studio: mockStudioState({ settingsOpen: true, setSettingsOpen, openModelPicker }) }));
    const settings = findOne(tree, (el) => el.type === SettingsModal);
    call(settings, "onClose");
    expect(setSettingsOpen).toHaveBeenLastCalledWith(false);
    call(settings, "onOpenModelPicker");
    expect(setSettingsOpen).toHaveBeenCalledTimes(2);
    expect(openModelPicker).toHaveBeenCalledTimes(1);
    expect(openModelPicker).toHaveBeenCalledWith();
  });

  it("renders both dialogs on the server", () => {
    const markup = html(<NerdView studio={mockStudioState({ uiMode: "nerd", modelPicker: "webgpu", settingsOpen: true })} />);
    expect(count(markup, /role="dialog"/)).toBeGreaterThanOrEqual(2);
  });
});

// ---------------------------------------------------------------------------
// The chat column inside Nerd Mode
// ---------------------------------------------------------------------------

describe("chat column", () => {
  it("shows the active chat with its files and the model bar", () => {
    const markup = html(<NerdView studio={chatWithMessages} />);
    expect(markup).toContain('<h2 class="nerd-chat__title" dir="auto">Outage root cause</h2>');
    expect(count(markup, /msg-item--compact/)).toBe(chatWithMessages.messages.length);
    expect(markup).toContain(`placeholder="${tr("en", "nerd.chat.placeholderFiles")}"`);
    expect(markup).toContain('class="nerd-chat__modelbar"');
  });

  it("shows the queued message of the new-chat draft", () => {
    const markup = html(<NerdView studio={loading} />);
    expect(markup).toContain("Sends when <bdi dir=\"ltr\">Gemma 2 2B</bdi> is ready");
  });

  it("points to the chat that is generating", () => {
    const markup = html(<NerdView studio={otherChatRunning} />);
    expect(markup).toContain('Answering in “<bdi dir="auto">Q3 revenue by region</bdi>”');
    expect(markup).not.toContain('aria-keyshortcuts="Escape"');
  });

  it("shows the demo banner in the demo", () => {
    const markup = html(<NerdView studio={demo} />);
    expect(markup).toContain(`<button type="button" class="btn btn-sm">${tr("en", "nerd.chat.loadRealModel")}</button>`);
  });

  it("opens the inspector timeline from a reply", () => {
    const setVizTab = vi.fn();
    const tree = probe(() => NerdView({ studio: mockStudioState({ ...chatWithMessages, setVizTab }) }));
    const pane = findOne(tree, (el) => el.type === ChatPane);
    call(pane, "onInspect");
    expect(setVizTab).toHaveBeenCalledWith("timeline");
  });
});

// ---------------------------------------------------------------------------
// Files: this chat versus the library
// ---------------------------------------------------------------------------

describe("files in the setup column", () => {
  it("lists this chat's files apart from the library", () => {
    const markup = html(<Sidebar studio={chatWithMessages} onToast={noToast} />);
    const libraryAt = markup.indexOf(`${tr("en", "nerd.files.library")} <span`);
    expect(libraryAt).toBeGreaterThan(0);
    const inChat = markup.slice(markup.indexOf(`${tr("en", "app.files.inChat")} <span`), libraryAt);
    const library = markup.slice(libraryAt);

    expect(inChat).toContain(MOCK_DOCUMENTS.outageLog.name);
    expect(inChat).toContain(MOCK_DOCUMENTS.salesCsv.name);
    expect(inChat).not.toContain(MOCK_DOCUMENTS.handbook.name);
    expect(count(inChat, new RegExp(`aria-label="${tr("en", "app.files.detach")}"`))).toBe(2);
    expect(inChat).not.toContain(`${tr("en", "app.files.attach")}</button>`);

    expect(library).toContain(MOCK_DOCUMENTS.handbook.name);
    expect(library).toContain(MOCK_DOCUMENTS.tinyNote.name);
    expect(library).not.toContain(`>${MOCK_DOCUMENTS.outageLog.name}<`);
    expect(count(library, new RegExp(`${tr("en", "app.files.attach")}</button>`))).toBe(2);

    // File names follow their own direction; delete buttons name the file, isolated.
    expect(markup).toContain(`<span class="nerd-file-name" dir="auto" title="${MOCK_DOCUMENTS.outageLog.name}">`);
    expect(markup).toContain(`aria-label="${tr("en", "nerd.files.delete", { name: `⁨${MOCK_DOCUMENTS.outageLog.name}⁩` })}"`);
  });

  it("attaches library files and detaches this chat's files", () => {
    const attachDocument = vi.fn();
    const detachDocument = vi.fn();
    const studio = mockStudioState({ ...chatWithMessages, attachDocument, detachDocument });
    const sidebar = probe(() => Sidebar({ studio, onToast: noToast }));
    const files = expand(findOne(sidebar, ofComponent("FilesSection")));
    const rows = findAll(files, ofComponent("FileRow"));
    expect(rows.map((row) => [(row.props.doc as { name: string }).name, row.props.inChat])).toEqual([
      [MOCK_DOCUMENTS.outageLog.name, true],
      [MOCK_DOCUMENTS.salesCsv.name, true],
      [MOCK_DOCUMENTS.handbook.name, false],
      [MOCK_DOCUMENTS.tinyNote.name, false],
    ]);

    const inChatRow = expand(rows[0] as AnyElement);
    call(findOne(inChatRow, (el) => el.props.label === createTranslator("en")("app.files.detach")), "onClick");
    expect(detachDocument).toHaveBeenCalledWith(MOCK_DOCUMENTS.outageLog.id);

    const libraryRow = expand(rows[2] as AnyElement);
    const attach = findOne(libraryRow, (el) => el.type === "button" && el.props.className === "btn btn-sm");
    call(attach, "onClick");
    expect(attachDocument).toHaveBeenCalledWith(MOCK_DOCUMENTS.handbook.id);
  });

  it("locks the file actions while a reply is generating", () => {
    const attach = (disabled: boolean): RegExp =>
      new RegExp(
        `<button type="button" class="btn btn-sm"${disabled ? ' disabled=""' : ""} data-row-action="move"><svg[^>]*>[\\s\\S]*?</svg> ${tr("en", "app.files.attach")}</button>`,
        "g",
      );
    const markup = html(<Sidebar studio={{ ...chatWithMessages, isRunning: true }} onToast={noToast} />);
    expect(count(markup, attach(true))).toBe(2);
    expect(markup).not.toMatch(attach(false));
    const idle = html(<Sidebar studio={chatWithMessages} onToast={noToast} />);
    expect(count(idle, attach(false))).toBe(2);
  });

  it("marks the rows and their buttons, so focus can move to the next row when one leaves its list", () => {
    const markup = html(<Sidebar studio={chatWithMessages} onToast={noToast} />);
    for (const doc of [MOCK_DOCUMENTS.outageLog, MOCK_DOCUMENTS.salesCsv, MOCK_DOCUMENTS.handbook, MOCK_DOCUMENTS.tinyNote]) {
      expect(markup).toContain(`<li class="nerd-file" data-row-id="${doc.id}">`);
    }
    expect(count(markup, /data-row-action="delete"/)).toBe(4);
    // Detach (two files in this chat) and Attach (two in the library).
    expect(count(markup, /data-row-action="move"/)).toBe(4);
  });

  it("explains an empty library and an empty chat", () => {
    const markup = html(<Sidebar studio={mockStudioState()} onToast={noToast} />);
    expect(markup).toContain(tr("en", "nerd.files.chatEmpty"));
    expect(markup).toContain(tr("en", "nerd.files.libraryEmpty"));
    const allInChat = html(<Sidebar studio={demo} onToast={noToast} />);
    expect(allInChat).toContain(tr("en", "nerd.files.libraryAllInChat"));
  });
});

// ---------------------------------------------------------------------------
// File actions report their failures (as in the chat view)
// ---------------------------------------------------------------------------

describe("failed file actions in the setup column", () => {
  const failure = new Error("QuotaExceededError");
  const file = (name: string): File => new File(["2026-03-14 ERROR x"], name, { type: "text/plain" });

  function failingStudio(): StudioState {
    const fail = async (): Promise<never> => {
      throw failure;
    };
    return mockStudioState({
      ...chatWithMessages,
      addFiles: vi.fn(fail),
      handlePasteDocument: vi.fn(fail),
      handleLoadSamples: vi.fn(fail),
      handleDeleteDocument: vi.fn(fail),
      handleClearDocuments: vi.fn(fail),
    });
  }

  it("show the chat view's toasts, and only paste rejects (its dialog stays open with the text)", async () => {
    const onToast = vi.fn<PushToast>();
    const actions = nerdFileActions(failingStudio(), onToast);
    await expect(actions.upload([file("a.log")])).resolves.toBeUndefined();
    await expect(actions.loadSamples()).resolves.toBeUndefined();
    await expect(actions.remove(MOCK_DOCUMENTS.outageLog.id)).resolves.toBeUndefined();
    await expect(actions.clear()).resolves.toBeUndefined();
    await expect(actions.paste("note.txt", "hello")).rejects.toBe(failure);
    expect(onToast.mock.calls).toEqual([
      ["error", "chat.toast.uploadFailed"],
      ["error", "chat.toast.samplesFailed"],
      ["error", "chat.toast.deleteFailed"],
      ["error", "nerd.files.deleteAllFailed"],
      ["error", "chat.toast.pasteFailed"],
    ]);
    // Every toast is translated in every language.
    for (const locale of ["en", "ru", "he", "ar"] as const) {
      expect(createTranslator(locale)("nerd.files.deleteAllFailed")).not.toBe("nerd.files.deleteAllFailed");
    }
  });

  it("warn when only some files could be added, and stay quiet when everything works", async () => {
    const onToast = vi.fn<PushToast>();
    const partial = vi.fn(async () => ({
      added: ["doc-a"],
      failed: [
        { name: "b.log", code: "unreadable" as const },
        { name: "c.log", code: "unreadable" as const },
      ],
    }));
    await nerdFileActions(mockStudioState({ addFiles: partial }), onToast).upload([file("a.log"), file("b.log"), file("c.log")]);
    expect(onToast).toHaveBeenCalledTimes(1);
    expect(onToast).toHaveBeenCalledWith("warn", "chat.toast.someFailed", { count: 2 });

    // One file that could not be added is named, with the reason (as in the chat view).
    onToast.mockClear();
    const single = vi.fn(async () => ({ added: [], failed: [{ name: "scan.pdf", code: "unsupported" as const }] }));
    await nerdFileActions(mockStudioState({ addFiles: single }), onToast).upload([file("scan.pdf")]);
    expect(onToast.mock.calls).toEqual([["error", "errors.upload.unsupported", { name: "\u2068scan.pdf\u2069" }]]);

    onToast.mockClear();
    const upload = vi.fn(async (files: FileList | File[]) => ({ added: Array.from(files, (_, i) => `doc-${i}`), failed: [] }));
    const ok = nerdFileActions(mockStudioState({ addFiles: upload }), onToast);
    await ok.upload([]);
    expect(upload).not.toHaveBeenCalled();
    await ok.upload([file("a.log"), file("b.log")]);
    await ok.paste("note.txt", "hello");
    await ok.loadSamples();
    await ok.remove(MOCK_DOCUMENTS.outageLog.id);
    await ok.clear();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(onToast).not.toHaveBeenCalled();
  });

  it("are what the drop zone, the file picker, Load sample files and Delete use", async () => {
    const onToast = vi.fn<PushToast>();
    const studio = failingStudio();
    const sidebar = probe(() => Sidebar({ studio, onToast }));
    const files = expand(findOne(sidebar, ofComponent("FilesSection")));

    const zone = findOne(files, (el) => el.type === "button" && String(el.props.className).startsWith("nerd-dropzone"));
    const dropped = [file("dropped.log")];
    call(zone, "onDrop", { preventDefault: () => undefined, dataTransfer: { files: dropped } });
    expect(studio.addFiles).toHaveBeenLastCalledWith(dropped);

    // The picker's list is copied before the input is cleared.
    const input = findOne(files, (el) => el.type === "input" && el.props.type === "file");
    const picked = [file("b.log"), file("c.log")];
    const target = { files: picked, value: "C:\fakepath\b.log" };
    call(input, "onChange", { target });
    expect(target.value).toBe("");
    expect(studio.addFiles).toHaveBeenLastCalledWith(picked);

    const loadSamples = createTranslator("en")("nerd.files.loadSamples");
    const samples = findOne(files, (el) => el.type === "button" && Array.isArray(el.props.children) && el.props.children.includes(loadSamples));
    call(samples, "onClick");

    const row = findAll(files, ofComponent("FileRow"))[0] as AnyElement;
    call(row, "onDelete", MOCK_DOCUMENTS.outageLog.id);
    expect(studio.handleDeleteDocument).toHaveBeenCalledWith(MOCK_DOCUMENTS.outageLog.id);

    await vi.waitFor(() =>
      expect(onToast.mock.calls).toEqual([
        ["error", "chat.toast.uploadFailed"],
        ["error", "chat.toast.uploadFailed"],
        ["error", "chat.toast.samplesFailed"],
        ["error", "chat.toast.deleteFailed"],
      ]),
    );
  });

  it("get Nerd Mode's toast stack from the view", () => {
    const tree = probe(() => NerdView({ studio: chatWithMessages }));
    const sidebar = findOne(tree, (el) => el.type === Sidebar);
    expect(typeof sidebar.props.onToast).toBe("function");
  });
});

// ---------------------------------------------------------------------------
// Wording shared with the chat view
// ---------------------------------------------------------------------------

describe("setup column wording", () => {
  it("calls a file searched with tools the same way as the chat view's file chip in Hebrew", () => {
    const he = createTranslator("he");
    const chip = he("composer.file.searchable");
    expect(he("nerd.files.placement.card")).toBe(chip);
    expect(he("nerd.budget.cardFiles", { count: 1 })).toContain(chip);
    expect(he("nerd.budget.cardFiles", { count: 3 })).toContain(chip);
    const markup = html(<Sidebar studio={chatWithMessages} onToast={noToast} />, "he");
    expect(markup).toContain(`<span class="badge badge-amber">${esc(chip)}</span>`);
  });
});

describe("context meter", () => {
  const budget: Budget = {
    contextTokens: 4_096,
    maxRequestBytes: 1_000_000,
    inlineTokens: 1_200,
    reservedTokens: 512,
    mapChunkTokens: 1_000,
    maxMapChunks: 8,
    toolResultCharacters: 3_200,
  };
  // A tools request: its parts, the tool list as the adapter wrote it among them, add up to what was sent.
  const snapshot: TurnBudgetSnapshot = {
    turn: 2,
    contextTokens: 4_096,
    systemTokens: 610,
    inlineDocsTokens: 0,
    docCardsTokens: 240,
    historyTokens: 120,
    activeToolsTokens: 900,
    standInsTokens: 0,
    toolListTokens: 373,
    totalSentTokens: 2_243,
    freeTokens: 1_853,
    rawDocumentsTokens: 9_000,
    savingsPercent: 80,
    tokenScale: 1.05,
    outputTokens: 1_771,
    thinkingBudgetTokens: 1_259,
  };
  const meter = (snapshots: TurnBudgetSnapshot[]): string =>
    html(<TokenBudgetMeter snapshots={snapshots} plan={null} budget={budget} lastResult={null} bypassHarness={false} />);
  const legend = (markup: string): number[] =>
    [...markup.matchAll(/<span class="nerd-legend__value mono">([^<]*)<\/span>/g)].map((m) => Number((m[1] ?? "").replace(/,/g, "")));

  it("shows the tool list the request sent, so the parts and the free room fill the window", () => {
    const markup = meter([snapshot]);
    expect(markup).toContain(`<span class="nerd-legend__label">${tr("en", "nerd.budget.seg.toolList")}</span>`);
    expect(legend(markup)).toEqual([610, 373, 0, 240, 120, 900, 0, 1_853]);
    expect(legend(markup).reduce((sum, tokens) => sum + tokens, 0)).toBe(4_096);
  });

  it("shows the room the latest request left the model to write, and its thinking share", () => {
    expect(meter([snapshot])).toContain(tr("en", "nerd.budget.output", { output: "1,771", thinking: "1,259" }));
    expect(meter([{ ...snapshot, thinkingBudgetTokens: 0 }])).toContain(tr("en", "nerd.budget.outputNoThinking", { output: "1,771" }));
    // A snapshot from before these numbers: no tool list, no line.
    const { toolListTokens: _list, outputTokens: _output, thinkingBudgetTokens: _thinking, ...older } = snapshot;
    const markup = meter([{ ...older, totalSentTokens: 1_870, freeTokens: 2_226 }]);
    expect(legend(markup)).toEqual([610, 0, 0, 240, 120, 900, 0, 2_226]);
    expect(markup).not.toContain("Room for the reply");
    for (const locale of SUPPORTED_LOCALES) {
      const local = html(<TokenBudgetMeter snapshots={[snapshot]} plan={null} budget={budget} lastResult={null} bypassHarness={false} />, locale);
      expect(local, locale).not.toMatch(RAW_KEY);
    }
  });

  it("says no thinking only when the request asked for none, and only the room when no thinking share applies", () => {
    // No share in the snapshot: the adapter cannot switch thinking off (an OpenAI-compatible endpoint,
    // a WebLLM model that is not a thinking one), so the loop holds thinking to no share, and the model
    // may still think.
    const { thinkingBudgetTokens: _thinking, ...unheld } = snapshot;
    for (const locale of SUPPORTED_LOCALES) {
      const fmt = createFormatters(locale);
      const output = fmt.number(1_771);
      // The line under the window's parts (the other muted line says there are no files).
      const line = (s: TurnBudgetSnapshot): string => {
        const markup = html(<TokenBudgetMeter snapshots={[s]} plan={null} budget={budget} lastResult={null} bypassHarness={false} />, locale);
        expect(markup, locale).not.toMatch(RAW_KEY);
        const lines = [...markup.matchAll(/<p class="nerd-muted">([^<]*)<\/p>/g)].map((m) => m[1]);
        return lines.filter((text) => text !== tr(locale, "nerd.budget.noPlan")).join(" | ");
      };
      expect(line(unheld), locale).toBe(tr(locale, "nerd.budget.outputOnly", { output }));
      expect(line({ ...snapshot, thinkingBudgetTokens: 0 }), locale).toBe(tr(locale, "nerd.budget.outputNoThinking", { output }));
      expect(line(snapshot), locale).toBe(tr(locale, "nerd.budget.output", { output, thinking: fmt.number(1_259) }));
      expect(tr(locale, "nerd.budget.outputOnly", { output }), locale).not.toBe(tr(locale, "nerd.budget.outputNoThinking", { output }));
    }
  });
});
