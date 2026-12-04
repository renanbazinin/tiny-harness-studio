/**
 * The chat shell rendered with react-dom/server (src/views/ChatView.tsx and src/components/shell):
 * the empty states (launcher hero, greeting, demo intro), the composer's chips and notices, the
 * sidebar, the library and paste dialogs and the toast stack, in all four languages.
 * Assertions only look at the shell's own markup (cv-*), not at the message / model components.
 */
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Composer, FOCUS_COMPOSER_SHORTCUT } from "../src/components/shell/Composer";
import { endpointHost, fieldDir } from "../src/components/shell/logic";
import { DropOverlay } from "../src/components/shell/DropZone";
import { Header, NEW_CHAT_SHORTCUT } from "../src/components/shell/Header";
import { LibraryDialog } from "../src/components/shell/LibraryDialog";
import { PasteTextDialog } from "../src/components/shell/PasteTextDialog";
import { Toasts, type ToastView } from "../src/components/shell/Toasts";
import type { StudioState } from "../src/hooks/useStudioState";
import {
  createFormatters,
  createTranslator,
  localeDirection,
  SUPPORTED_LOCALES,
  type Locale,
  type MessageKey,
  type TranslateVars,
} from "../src/i18n";
import { I18nProvider } from "../src/i18n/I18nProvider";
import { advanceLoadProgress, createLoadProgress, loadProgressDisplay, type LoadProgressState } from "../src/state/loadProgress";
import { ChatView } from "../src/views/ChatView";
import {
  chatWithMessages,
  demo,
  demoLoadFailed,
  demoLoading,
  firstVisit,
  GEMMA_2B,
  loadFailed,
  loading,
  MOCK_CONVERSATIONS,
  MOCK_DOCUMENTS,
  MOCK_NOW,
  mockModelFields,
  mockStates,
  mockStudioState,
  otherChatRunning,
  QWEN_08B,
  readyEmpty,
  returnVisit,
  serverUnverified,
} from "./helpers/mockStudioState";

beforeAll(() => {
  vi.useFakeTimers();
  vi.setSystemTime(MOCK_NOW);
});

afterAll(() => {
  vi.useRealTimers();
});

function html(node: ReactElement, locale: Locale = "en"): string {
  return renderToStaticMarkup(<I18nProvider initialLocale={locale}>{node}</I18nProvider>);
}

function view(studio: StudioState, locale: Locale = "en"): string {
  return html(<ChatView studio={studio} />, locale);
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

/** The opening tag of the first element whose class list contains `className`. */
function tagWith(markup: string, className: string): string | undefined {
  const tags = markup.match(/<[a-z]+\b[^>]*>/g) ?? [];
  return tags.find((tag) => new RegExp(`class="[^"]*\\b${className}\\b[^"]*"`).test(tag));
}

const RAW_KEY = /(?:^|[\s>"'(])(?:chat|composer|sidebar)\.[a-z][a-zA-Z]*(?:\.[a-zA-Z]+)*/;

describe("ChatView in every state and language", () => {
  for (const [name, studio] of Object.entries(mockStates)) {
    for (const locale of SUPPORTED_LOCALES) {
      it(`${name} (${locale}) renders without raw message keys`, () => {
        const markup = view(studio, locale);
        expect(markup).toContain('class="cv-app');
        expect(markup).not.toMatch(RAW_KEY);
        const textarea = markup.match(/<textarea[^>]*>/)?.[0] ?? "";
        // Empty: the UI direction (an empty dir="auto" field is LTR, which breaks he/ar placeholders).
        expect(textarea).toContain(`dir="${fieldDir(studio.inputText, localeDirection(locale))}"`);
        expect(textarea).toContain(`aria-label="${tr(locale, "composer.label")}"`);
        expect(textarea).toContain(`aria-keyshortcuts="${FOCUS_COMPOSER_SHORTCUT}"`);
      });
    }
  }
});

describe("first visit", () => {
  it("shows the launcher hero, no sidebar and no greeting", () => {
    const markup = view(firstVisit);
    expect(markup).toContain("cv-hero");
    expect(markup).not.toContain('class="cv-sidebar"');
    expect(markup).not.toContain("cv-greeting");
    expect(markup).toContain(`placeholder="${tr("en", "composer.placeholder.noModel")}"`);
    expect(markup).toContain(tr("en", "composer.hint.device"));
    // No New chat in the header on the empty draft.
    expect(markup).not.toContain(`aria-keyshortcuts="${NEW_CHAT_SHORTCUT}"`);
  });
});

describe("loading with a queued message", () => {
  it("shows the queued chip with the model name, the message and Cancel", () => {
    const markup = view(loading);
    const chip = markup.slice(markup.indexOf('class="cv-queued"'));
    expect(markup).toContain('class="cv-queued"');
    expect(chip).toContain('<bdi dir="ltr">Gemma 2 2B</bdi>');
    expect(chip).toContain(esc(loading.queuedPrompt?.text ?? "missing"));
    expect(chip).toContain(tr("en", "common.cancel"));
  });

  it("shows the chat's file as a chip with its size and a remove button", () => {
    const markup = view(loading);
    expect(markup).toContain('class="cv-file"');
    expect(markup).toContain(MOCK_DOCUMENTS.outageLog.name);
    expect(markup).toContain(esc(createTranslator("en")("composer.file.remove", { name: `⁨${MOCK_DOCUMENTS.outageLog.name}⁩` })));
  });

  it("isolates the model name inside the placeholder in RTL languages", () => {
    const markup = view(loading, "he");
    expect(markup).toContain("⁨Gemma 2 2B⁩");
  });
});

describe("ready, empty chat (greeting)", () => {
  it("shows the greeting, the model and four chips in the UI language", () => {
    const markup = view(readyEmpty);
    expect(markup).toContain(tr("en", "chat.greeting"));
    expect(markup).toContain('<bdi dir="ltr">Gemma 2 2B</bdi>');
    expect(count(markup, /class="cv-chip-btn"/)).toBe(4);
    expect(markup.match(/<button[^>]*class="cv-chip-btn"[^>]*>/g)?.join("")).not.toContain("lang=");
    expect(markup).toContain(tr("en", "chat.suggest.general.rainbow"));
    expect(markup).toContain(`placeholder="${esc(createTranslator("en")("composer.placeholder.ready", { model: "⁨Gemma 2 2B⁩" }))}"`);
  });

  it("writes the chips in the UI language", () => {
    for (const locale of ["ru", "he", "ar"] as const) {
      const markup = view(readyEmpty, locale);
      expect(count(markup, /class="cv-chip-btn"/)).toBe(4);
      // No chip is marked as another language (the view root carries the UI language).
      expect(markup.match(/<button[^>]*class="cv-chip-btn"[^>]*>/g)?.join("")).not.toContain("lang=");
      expect(markup).toContain(`<div class="cv-app" dir="${locale === "ru" ? "ltr" : "rtl"}" lang="${locale}">`);
      expect(markup).toContain(tr(locale, "chat.suggest.general.rainbow"));
    }
  });

  it("shows the model-ready toast in a polite live region", () => {
    const markup = view(readyEmpty);
    expect(markup).toContain('aria-live="polite"');
    expect(markup).toContain("cv-toast cv-toast--success");
    expect(markup).toContain('<bdi dir="ltr">Gemma 2 2B</bdi>');
  });
});

describe("chat with messages", () => {
  it("shows the sidebar with titles, the active chat and the message rows", () => {
    const markup = view(chatWithMessages);
    expect(markup).toContain('class="cv-sidebar"');
    expect(markup).toContain(MOCK_CONVERSATIONS.outage.title);
    expect(markup).toContain(MOCK_CONVERSATIONS.hebrew.title);
    expect(markup).toContain('aria-current="page"');
    expect(count(markup, /class="cv-msg-row/)).toBe(chatWithMessages.messages.length);
    expect(markup).toContain(`<h1 class="sr-only" dir="auto">${esc(MOCK_CONVERSATIONS.outage.title)}</h1>`);
  });

  it("shows Send (not Stop) and the Think toggle for a thinking model", () => {
    const markup = view(chatWithMessages);
    expect(tagWith(markup, "cv-send")).toContain('type="submit"');
    expect(markup).not.toContain('aria-keyshortcuts="Escape"');
    expect(tagWith(markup, "cv-think")).toMatch(/aria-pressed="(true|false)"/);
  });

  it("shows Stop while this chat is answering", () => {
    const running = mockStudioState({ ...chatWithMessages, isRunning: true, runningConversationId: chatWithMessages.activeConversationId });
    const markup = view(running);
    expect(markup).toContain('aria-keyshortcuts="Escape"');
    expect(markup).not.toContain('type="submit" aria-label="Send"');
    expect(tagWith(markup, "cv-think")).toContain("disabled");
  });
});

describe("another chat is answering", () => {
  it("disables Send, hides Stop and says where the reply is", () => {
    const markup = view(otherChatRunning);
    expect(markup).toContain("cv-notice");
    expect(markup).toContain(`<bdi dir="auto">${esc(MOCK_CONVERSATIONS.running.title)}</bdi>`);
    expect(markup).toContain(tr("en", "composer.busyView"));
    expect(markup).not.toContain('aria-keyshortcuts="Escape"');
    expect(tagWith(markup, "cv-send")).toContain('disabled=""');
  });
});

describe("demo", () => {
  it("shows the banner, the sample questions and the demo hint", () => {
    const markup = view(demo);
    expect(markup).toContain("cv-demo__banner");
    expect(markup).toContain(tr("en", "chat.demo.title"));
    expect(markup).toContain("data-attention-target");
    expect(count(markup, /class="cv-chip-btn"/)).toBe(4);
    for (const file of ["prod-outage.log", "sales-2026.csv", "architecture-handbook.md", "tiny-note.txt"]) {
      expect(markup).toContain(file);
    }
    expect(markup).toContain(`placeholder="${tr("en", "composer.placeholder.demo")}"`);
    expect(markup).toContain(tr("en", "composer.hint.demo"));
  });
});

describe("demo while a real model loads or fails", () => {
  /** The demo banner: its <section>, up to the sample questions. */
  function banner(markup: string): string {
    const start = markup.indexOf('<section class="cv-demo__banner"');
    expect(start).toBeGreaterThan(-1);
    return markup.slice(start, markup.indexOf("</section>", start));
  }

  /** `key` as rich() renders it with {model} in <bdi dir="ltr">, escaped like react-dom/server. */
  function withModel(locale: Locale, key: MessageKey, model: string): string {
    const [before = "", after = ""] = createTranslator(locale).template(key).split("{model}");
    return `${esc(before)}<bdi dir="ltr">${esc(model)}</bdi>${esc(after)}`;
  }

  /** The progress line's segments ("·" joins them in CSS), as react-dom/server writes them. */
  function statusLine(segments: readonly string[]): string {
    return `<p class="cv-demo__status">${segments.map((s) => `<span class="cv-demo__seg">${s}</span>`).join("")}</p>`;
  }

  function progressOf(studio: StudioState): LoadProgressState {
    if (!studio.loadProgress) throw new Error("fixture without loadProgress");
    return studio.loadProgress;
  }

  it("names the model, the percent and the downloaded size in English", () => {
    const part = banner(view(demoLoading));
    expect(part).toContain(statusLine(['Downloading <bdi dir="ltr">Gemma 2 2B</bdi>', "34%", "560 MB of 1.4 GB"]));
    expect(part).toContain(
      '<div class="cv-demo__track" aria-hidden="true"><div class="cv-demo__fill" style="inline-size:34%"></div></div>',
    );
  });

  for (const locale of SUPPORTED_LOCALES) {
    it(`shows the download's progress line instead of "Load a real model" (${locale})`, () => {
      const markup = view(demoLoading, locale);
      const part = banner(markup);
      const fmt = createFormatters(locale);
      const { percent, params } = loadProgressDisplay(progressOf(demoLoading));
      const amount = createTranslator(locale)("model.progress.amount", {
        done: fmt.megabytes(params.doneMB),
        total: fmt.megabytes(params.totalMB),
      });
      // Model name isolated (a left-to-right run inside Hebrew and Arabic), then percent and size.
      expect(part).toContain(
        statusLine([withModel(locale, "chat.demo.downloading", "Gemma 2 2B"), esc(fmt.percent(percent / 100)), esc(amount)]),
      );
      expect(part).toContain(`style="inline-size:${percent}%"`);
      // No button in the banner while the model loads; nothing in it is a live region.
      expect(part).not.toContain("<button");
      expect(markup).not.toContain(tr(locale, "chat.demo.loadModel"));
      expect(part).not.toContain("aria-live");
      expect(part).not.toContain('role="status"');
      expect(part).not.toContain("cv-demo__failed");
      // The rest of the demo intro stays.
      expect(part).toContain(tr(locale, "chat.demo.title"));
      expect(count(markup, /class="cv-chip-btn"/)).toBe(4);
      expect(markup).toContain(`<div class="cv-app" dir="${localeDirection(locale)}" lang="${locale}">`);
    });

    it(`says "Loading" without a size once the weights load from this device (${locale})`, () => {
      const startedAt = MOCK_NOW - 8_000;
      const cached = advanceLoadProgress(
        createLoadProgress({ startedAt, totalMB: 1400, cachedHint: true }),
        { progress: 0.5, text: "Loading model from cache[15/30]: 700MB loaded. 50% completed, 4 secs elapsed." },
        MOCK_NOW - 1_000,
      );
      const studio = mockStudioState({ ...demoLoading, loadProgress: cached, loadStartedAt: startedAt, webLlmProgress: null });
      const { code, percent } = loadProgressDisplay(cached);
      expect(code).toBe("loading");
      // Two segments: no size outside the download.
      expect(banner(view(studio, locale))).toContain(
        statusLine([withModel(locale, "chat.demo.loading", "Gemma 2 2B"), esc(createFormatters(locale).percent(percent / 100))]),
      );
    });

    it(`says the load failed in one line and offers to choose a model (${locale})`, () => {
      const markup = view(demoLoadFailed, locale);
      const part = banner(markup);
      expect(part).toContain(`<span>${withModel(locale, "chat.demo.failed", "Gemma 2 2B")}</span></p>`);
      expect(count(part, /<p class="cv-demo__failed">/)).toBe(1);
      const buttons = part.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
      expect(buttons).toHaveLength(1);
      expect(buttons[0]).toContain('class="cv-btn cv-btn--primary"');
      expect(buttons[0]).toContain(`>${tr(locale, "chat.demo.chooseModel")}</button>`);
      // The line comes before its button.
      expect(part.indexOf("cv-demo__failed")).toBeLessThan(part.indexOf("<button"));
      expect(markup).not.toContain(tr(locale, "chat.demo.loadModel"));
      expect(part).not.toContain("cv-demo__progress");
      // The toast says the same and announces it; the banner line stays quiet.
      expect(part).not.toContain('role="alert"');
      expect(markup).toContain("cv-toast cv-toast--error");
    });
  }

  it("falls back to a line without the model name when the hook does not say which model failed", () => {
    const part = banner(view(mockStudioState({ ...demoLoadFailed, failedPresetId: null })));
    expect(part).toContain(`<span>${tr("en", "chat.demo.failedUnknown")}</span>`);
    expect(part).toContain(`>${tr("en", "chat.demo.chooseModel")}</button>`);
  });

  it("still offers the model that is loaded after another one failed", () => {
    const studio = mockStudioState({
      ...demoLoadFailed,
      ...mockModelFields({ backendTab: "demo", loadedPresetId: QWEN_08B }),
    });
    const part = banner(view(studio, "he"));
    const buttons = part.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toContain("cv-btn--primary");
    expect(buttons[0]).toContain(withModel("he", "chat.demo.switchTo", "Qwen 3.5 0.8B"));
    expect(buttons[1]).toContain(`class="cv-btn"`);
    expect(buttons[1]).toContain(tr("he", "chat.demo.chooseModel"));
    expect(part).toContain(withModel("he", "chat.demo.failed", "Gemma 2 2B"));
  });

  it("offers to switch once the model is ready, and to load another", () => {
    const ready = mockStudioState({ ...demo, ...mockModelFields({ backendTab: "demo", loadedPresetId: GEMMA_2B }) });
    const part = banner(view(ready, "ar"));
    expect(part).not.toContain("cv-demo__progress");
    expect(part).not.toContain("cv-demo__failed");
    const buttons = part.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toContain(withModel("ar", "chat.demo.switchTo", "Gemma 2 2B"));
    expect(buttons[1]).toContain(tr("ar", "chat.demo.loadModel"));
  });
});

describe("server and failure states", () => {
  it("says where messages go for a server", () => {
    const markup = view(serverUnverified);
    const endpoint = endpointHost(serverUnverified.openAiConfig.baseUrl);
    expect(endpoint).not.toBeNull();
    const host = endpoint?.host ?? "";
    const hint = endpoint?.local
      ? createTranslator("en")("composer.hint.local", { host: `<bdi dir="ltr">${host}</bdi>` })
      : createTranslator("en")("composer.hint.remote", { host: `<bdi dir="ltr">${host}</bdi>` });
    expect(markup).toContain(hint);
  });

  it("offers to choose a model from the load-failed toast", () => {
    const markup = view(loadFailed);
    expect(markup).toContain("cv-toast cv-toast--error");
    expect(markup).toContain(tr("en", "chat.toast.chooseModel"));
  });

  it("offers Reload page instead when the load failed because the app was updated (no model can load)", () => {
    const [failed] = loadFailed.toasts;
    if (!failed) throw new Error("no load-failed toast");
    const action = (locale: Locale, key: MessageKey): string =>
      `<button type="button" class="cv-toast__action">${tr(locale, key)}</button>`;
    const updated = mockStudioState({
      ...loadFailed,
      webLlmError: { code: "app-updated", detail: "TypeError: Importing a module script failed." },
      toasts: [{ ...failed, params: { ...failed.params, code: "app-updated" } }],
    });
    for (const locale of SUPPORTED_LOCALES) {
      const markup = view(updated, locale);
      expect(markup, locale).toContain(action(locale, "common.reloadPage"));
      expect(markup, locale).not.toContain(action(locale, "chat.toast.chooseModel"));
    }
    // Any other failure (here out of memory): another model may load.
    const outOfMemory = mockStudioState({
      ...loadFailed,
      toasts: [{ ...failed, params: { ...failed.params, code: "out-of-memory" } }],
    });
    expect(view(outOfMemory)).toContain(action("en", "chat.toast.chooseModel"));
  });

  it("opens a return visit with the sidebar but no chat open", () => {
    const markup = view(returnVisit);
    expect(markup).toContain('class="cv-sidebar"');
    expect(markup).not.toContain('aria-current="page"');
  });
});

describe("Composer details", () => {
  const inputRef = { current: null };
  const noop = (): void => undefined;
  const composer = (studio: StudioState, coarsePointer: boolean, locale: Locale = "en"): string =>
    html(
      <Composer
        studio={studio}
        inputRef={inputRef}
        place="idle"
        coarsePointer={coarsePointer}
        onUploadFiles={noop}
        onFiles={noop}
        onPasteText={noop}
        onOpenLibrary={noop}
        onLoadSamples={noop}
        onToast={noop}
      />,
      locale,
    );

  it("shows the Enter hint only on fine pointers", () => {
    expect(composer(chatWithMessages, false)).toContain('<kbd dir="ltr">Enter</kbd>');
    const touch = composer(chatWithMessages, true);
    expect(touch).not.toContain("<kbd>");
    expect(touch).toMatch(/enterkeyhint="enter"/i);
  });

  it("hides Think for models that do not reason", () => {
    expect(composer(readyEmpty, false)).not.toContain("cv-think");
  });

  it("puts the attach menu first", () => {
    const markup = composer(readyEmpty, false);
    expect(markup.indexOf("cv-composer__attach")).toBeLessThan(markup.indexOf("cv-composer__input"));
    expect(markup).toContain(`aria-label="${tr("en", "common.attach")}"`);
  });
});

describe("dialogs, toasts and overlays", () => {
  const noop = (): void => undefined;

  it("lists the library with sizes, line counts and the files of this chat", () => {
    const docs = [MOCK_DOCUMENTS.outageLog, MOCK_DOCUMENTS.salesCsv];
    const markup = html(
      <LibraryDialog
        onClose={noop}
        documents={docs}
        attachedIds={[MOCK_DOCUMENTS.outageLog.id]}
        onAttach={noop}
        onDetach={noop}
        onDelete={async () => undefined}
        onUpload={noop}
        onLoadSamples={noop}
        samplesBusy={false}
        onToast={noop}
      />,
    );
    expect(markup).toContain('aria-modal="true"');
    expect(count(markup, /class="cv-lib__row"/)).toBe(2);
    expect(count(markup, /class="cv-lib__badge"/)).toBe(1);
    expect(markup).toContain(tr("en", "app.files.detach"));
    expect(markup).toContain(tr("en", "app.files.attach"));
    expect(markup).toContain(tr("en", "sidebar.library.lines", { count: MOCK_DOCUMENTS.outageLog.lines }));
    expect(markup).toContain(tr("en", "chat.loadSamples"));
  });

  it("shows an empty library", () => {
    const markup = html(
      <LibraryDialog
        onClose={noop}
        documents={[]}
        attachedIds={[]}
        onAttach={noop}
        onDetach={noop}
        onDelete={async () => undefined}
        onUpload={noop}
        onLoadSamples={noop}
        samplesBusy={false}
        onToast={noop}
      />,
      "ar",
    );
    expect(markup).toContain(tr("ar", "sidebar.library.empty"));
    expect(markup).not.toContain("cv-lib__row");
  });

  it("suggests a file name for pasted text", () => {
    const markup = html(<PasteTextDialog onClose={noop} onSubmit={async () => undefined} />, "ru");
    expect(markup).toMatch(/value="pasted-text-\d{8}-\d{4}\.txt"/);
    expect(markup).toContain(tr("ru", "composer.paste.submit"));
  });

  it("shows at most three toasts", () => {
    const items: ToastView[] = [1, 2, 3, 4, 5].map((n) => ({
      id: `t${n}`,
      tone: "info",
      at: n,
      message: `Toast ${n}`,
      onDismiss: noop,
    }));
    const markup = html(<Toasts items={items} />);
    expect(count(markup, /<li class="cv-toast /)).toBe(3);
    expect(markup).not.toContain("Toast 1<");
    expect(markup).toContain("Toast 5");
  });

  it("describes the drop target", () => {
    expect(html(<DropOverlay />, "he")).toContain(tr("he", "chat.dropTitle"));
  });

  it("labels the sidebar button by its state and controls the sidebar only while it is shown", () => {
    const header = (shown: boolean): string =>
      html(
        <Header
          studio={chatWithMessages}
          sidebarShown={shown}
          sidebarId="side"
          showNewChat
          heading="Chat"
          menuButtonRef={{ current: null }}
          onToggleSidebar={noop}
          onOpenModelPicker={noop}
          onNewChat={noop}
        />,
      );
    expect(header(true)).toContain('aria-controls="side"');
    expect(header(true)).toContain(`aria-label="${tr("en", "sidebar.close")}"`);
    expect(header(false)).not.toContain("aria-controls");
    expect(header(false)).toContain(`aria-label="${tr("en", "sidebar.open")}"`);
    expect(header(false)).toContain(`aria-keyshortcuts="${NEW_CHAT_SHORTCUT}"`);
    expect(header(false)).toContain("flip-rtl");
  });
});

describe("direction of text fields", () => {
  const noop = (): void => undefined;

  it("lays out empty fields in the UI direction and typed text by its own direction", () => {
    const textareaOf = (markup: string): string => markup.match(/<textarea[^>]*>/)?.[0] ?? "";
    expect(textareaOf(view(readyEmpty, "he"))).toContain('dir="rtl"');
    expect(textareaOf(view(readyEmpty, "ar"))).toContain('dir="rtl"');
    expect(textareaOf(view(readyEmpty, "ru"))).toContain('dir="ltr"');
    expect(textareaOf(view(mockStudioState({ ...readyEmpty, inputText: "Hello" }), "he"))).toContain('dir="auto"');
    expect(textareaOf(view(mockStudioState({ ...readyEmpty, inputText: "שלום" }), "en"))).toContain('dir="auto"');
  });

  it("does the same for the sidebar search and the paste dialog", () => {
    const search = tagWith(view(chatWithMessages, "ar"), "cv-side__search-input");
    expect(search).toContain('dir="rtl"');
    const paste = html(<PasteTextDialog onClose={noop} onSubmit={async () => undefined} />, "he");
    expect(tagWith(paste, "cv-paste__text")).toContain('dir="rtl"');
    // The suggested file name has letters: its own direction.
    expect(tagWith(paste, "cv-paste__input")).toContain('dir="auto"');
  });
});

describe("file names inside RTL chip prompts", () => {
  it("isolates a name that starts with digits, on the chip and in the prompt it sends", () => {
    const dated = { ...MOCK_DOCUMENTS.outageLog, id: "user-dated", name: "2026-03-01.log" };
    const studio = mockStudioState({ ...readyEmpty, chatDocuments: [dated], chatDocumentIds: [dated.id] });
    for (const locale of ["he", "ar"] as const) {
      const markup = view(studio, locale);
      const expected = tr(locale, "chat.suggest.file.log", { file: "\u2068" + dated.name + "\u2069" });
      expect(markup, locale).toContain(`dir="auto">${expected}</button>`);
    }
    const english = view(studio, "en");
    expect(english).toContain(`dir="auto">${tr("en", "chat.suggest.file.log", { file: dated.name })}</button>`);
  });
});

describe("Arabic lists of Latin file types", () => {
  it("puts an Arabic letter mark before each Latin item, so the list keeps its order", () => {
    for (const markup of [
      html(<DropOverlay />, "ar"),
      html(
        <LibraryDialog
          onClose={() => undefined}
          documents={[]}
          attachedIds={[]}
          onAttach={() => undefined}
          onDetach={() => undefined}
          onDelete={async () => undefined}
          onUpload={() => undefined}
          onLoadSamples={() => undefined}
          samplesBusy={false}
          onToast={() => undefined}
        />,
        "ar",
      ),
    ]) {
      for (const type of ["CSV", "JSON", "Markdown"]) expect(markup).toContain(`\u061C${type}`);
    }
  });
});

describe("keyboard and screen reader details", () => {
  it("starts with a skip link to the message box that shows the Shift+Esc shortcut", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const markup = view(chatWithMessages, locale);
      const appStart = markup.indexOf('class="cv-app');
      const skip = markup.slice(appStart).match(/<a class="cv-skip" href="#([^"]+)">([\s\S]*?)<\/a>/);
      expect(skip, locale).not.toBeNull();
      // Nothing focusable comes before it inside the view.
      expect(markup.indexOf("<a ", appStart)).toBe(markup.indexOf('<a class="cv-skip"'));
      expect(markup.indexOf("<button", appStart)).toBeGreaterThan(markup.indexOf('<a class="cv-skip"'));
      const [, target = "", content = ""] = skip ?? [];
      expect(content).toContain(tr(locale, "chat.skipToComposer"));
      expect(content).toContain('<kbd class="cv-skip__keys" dir="ltr" aria-hidden="true">Shift+Esc</kbd>');
      expect(markup.match(/<textarea[^>]*>/)?.[0]).toContain(`id="${target}"`);
    }
  });

  it("announces composer notices through one live region that is always there", () => {
    const liveRegion = /<div class="sr-only" role="status" aria-live="polite">([\s\S]*?)<\/div>/;
    const idle = view(readyEmpty);
    expect(idle.match(liveRegion)?.[1]).toBe("");
    const queued = view(loading);
    expect(queued.match(liveRegion)?.[1]).toContain(tr("en", "app.queue.waiting", { model: "Gemma 2 2B" }));
    const busy = view(otherChatRunning);
    expect(busy.match(liveRegion)?.[1]).toContain(tr("en", "composer.busy", { title: MOCK_CONVERSATIONS.running.title }));
    // The visible notices are not live regions themselves.
    for (const markup of [queued, busy]) {
      for (const className of ["cv-notice", "cv-queued", "cv-offer"]) {
        expect(tagWith(markup, className) ?? "").not.toContain('role="status"');
      }
    }
  });

  it("describes the Nerd Mode button without repeating the hint in its name", () => {
    const markup = view(chatWithMessages);
    const described = [...markup.matchAll(/<button[^>]*aria-describedby="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g)];
    const nerd = described.find((match) => (match[2] ?? "").includes(tr("en", "sidebar.nerdMode")));
    expect(nerd).toBeDefined();
    const [, hintId = "", inner = ""] = nerd ?? [];
    expect(inner).toContain(tr("en", "sidebar.nerdMode"));
    expect(inner).not.toContain(tr("en", "sidebar.nerdModeHint"));
    expect(markup).toContain(`<span id="${hintId}" class="sr-only">${tr("en", "sidebar.nerdModeHint")}</span>`);
  });

  it("does not put paint containment on message rows (it would clip focus rings)", () => {
    const markup = view(chatWithMessages);
    expect(markup).not.toContain("cv-msg-row--settled");
    expect(count(markup, /class="cv-msg-row"/)).toBe(chatWithMessages.messages.length);
  });

  it("lets the empty-state headings take focus when the launcher goes away", () => {
    const greeting = view(readyEmpty).match(/<h1 class="cv-greeting__title"[^>]*>/)?.[0] ?? "";
    expect(greeting).toContain('tabindex="-1"');
    expect(greeting).toContain("data-empty-heading");
    const demoTitle = view(demo).match(/<h1 [^>]*class="cv-demo__title"[^>]*>/)?.[0] ?? "";
    expect(demoTitle).toContain('tabindex="-1"');
    expect(demoTitle).toContain("data-empty-heading");
  });
});
