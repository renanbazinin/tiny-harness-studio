/**
 * App smoke test: the views as the app mounts them (`StudioViews` from src/App.tsx, each inside its
 * error boundary), rendered with react-dom/server inside <I18nProvider> for every language and every
 * ready-made state of test/helpers/mockStudioState.ts, in the chat view and in Nerd Mode, with and
 * without the shared dialogs. Nothing is mocked: real Markdown, message, model and settings
 * components.
 *
 * A render fails when it throws, has the wrong direction or language on the view root, shows a raw
 * message key, an unfilled {placeholder}, "undefined", "NaN" or "[object Object]", shows an English
 * UI message in another language, or logs anything through console.error / console.warn (React key
 * and prop warnings, missing translations).
 */
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { DEMOS } from "../demos/registry";
import { appRoute, StudioViews } from "../src/App";
import type { StudioState } from "../src/hooks/useStudioState";
import { I18nProvider } from "../src/i18n/I18nProvider";
import { localeDirection, SUPPORTED_LOCALES, type Locale } from "../src/i18n/locales";
import { MESSAGES, NAMESPACES } from "../src/i18n/messages";
import type { MessageValue } from "../src/i18n/messages/define";
import type { StudioToast, ToastCode } from "../src/state/types";
import {
  GEMMA_2B,
  MOCK_CONVERSATIONS,
  MOCK_DOCUMENTS,
  MOCK_NOW,
  mockConversationFields,
  mockFileFields,
  mockModelFields,
  mockStates,
  mockStudioState,
  QWEN_2B,
} from "./helpers/mockStudioState";

let errorSpy: MockInstance<typeof console.error>;
let warnSpy: MockInstance<typeof console.warn>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(MOCK_NOW);
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  const logged = [...errorSpy.mock.calls, ...warnSpy.mock.calls].map((args) => args.map(String).join(" "));
  vi.restoreAllMocks();
  vi.useRealTimers();
  // React key / prop warnings, missing translations, anything else a render logged.
  expect(logged).toEqual([]);
});

// ---------------------------------------------------------------------------
// Extra states (beyond the helper's ready-made ones)
// ---------------------------------------------------------------------------

const ALL_DOCS = Object.values(MOCK_DOCUMENTS);

function toast(id: string, code: ToastCode, tone: StudioToast["tone"], params?: StudioToast["params"]): StudioToast {
  return { id, code, tone, at: MOCK_NOW - 1_000, ...(params ? { params } : {}) };
}

/** A reply is generating in the open chat: live reasoning, no answer text yet, Stop in the composer. */
const streamingHere: StudioState = mockStudioState({
  ...mockModelFields({ backendTab: "webgpu", loadedPresetId: QWEN_2B }),
  ...mockConversationFields(
    [MOCK_CONVERSATIONS.running, MOCK_CONVERSATIONS.outage],
    MOCK_CONVERSATIONS.running.id,
    MOCK_CONVERSATIONS.running.id,
  ),
  ...mockFileFields(ALL_DOCS, MOCK_CONVERSATIONS.running.documentIds ?? []),
});

/** Every toast code the state layer raises (the stack shows the newest three, so two states). */
const toastsA: StudioState = mockStudioState({
  ...mockModelFields({ backendTab: "demo" }),
  toasts: [
    toast("t-ready", "model-ready", "success", { model: "Gemma 2 2B", seconds: 41 }),
    toast("t-trimmed", "storage-trimmed", "warn", { count: 3 }),
    toast("t-full", "storage-full", "error"),
  ],
});

const toastsB: StudioState = mockStudioState({
  toasts: [
    toast("t-cancelled", "load-cancelled", "info"),
    toast("t-failed", "load-failed", "error", { model: "Gemma 2 2B" }),
    toast("t-synced", "synced-from-other-tab", "info"),
  ],
});

/** Sending needed a model: the launcher / model bar pulse and take focus. */
const needsModel: StudioState = mockStudioState({
  ...mockModelFields({ backendTab: "webgpu", lastLoadedPresetId: GEMMA_2B }),
  ...mockConversationFields([MOCK_CONVERSATIONS.outage], MOCK_CONVERSATIONS.outage.id),
  modelAttention: 2,
});

const STATES: Readonly<Record<string, StudioState>> = {
  ...mockStates,
  streamingHere,
  toastsA,
  toastsB,
  needsModel,
};

/** Shared dialogs, opened from the hook's state (both views render them). */
const DIALOGS: ReadonlyArray<readonly [string, Partial<StudioState>]> = [
  ["model picker (this device)", { modelPicker: "webgpu" }],
  ["model picker (server)", { modelPicker: "openai" }],
  ["model picker (demo)", { modelPicker: "demo" }],
  ["settings", { settingsOpen: true }],
];

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

function render(studio: StudioState, locale: Locale): string {
  return renderToStaticMarkup(
    <I18nProvider initialLocale={locale}>
      <StudioViews studio={studio} />
    </I18nProvider>,
  );
}

function unescapeHtml(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

/**
 * What people read or hear: text nodes and the labelling attributes. Code (<pre>, <code>) and
 * <textarea> contents are left out: they hold model output and user input, not UI strings.
 */
function readable(markup: string): string[] {
  const out: string[] = [];
  for (const match of markup.matchAll(/\s(?:aria-label|aria-description|aria-valuetext|aria-roledescription|placeholder|title|alt)="([^"]*)"/g)) {
    out.push(unescapeHtml(match[1] ?? ""));
  }
  const text = markup
    .replace(/<pre\b[\s\S]*?<\/pre>/g, " ")
    .replace(/<code\b[\s\S]*?<\/code>/g, " ")
    .replace(/<textarea\b[\s\S]*?<\/textarea>/g, " ")
    .replace(/<[^>]+>/g, "\n");
  for (const line of text.split("\n")) {
    const trimmed = unescapeHtml(line).trim();
    if (trimmed !== "") out.push(trimmed);
  }
  return out;
}

const RAW_KEY = new RegExp(`(?:^|[\\s"'(«„“])(?:${Object.keys(NAMESPACES).join("|")})\\.[a-z][a-zA-Z0-9-]*(?:\\.[a-zA-Z0-9-]+)*`);
const PLACEHOLDER = /\{[a-zA-Z][a-zA-Z0-9]*\}/;
const BAD_VALUE = /\bundefined\b|\bNaN\b|\[object Object\]/;

function textOf(value: MessageValue): string {
  return typeof value === "string" ? value : (value.other ?? "");
}

/**
 * Example prompts: sending one makes it chat content, and the mock chats hold English messages
 * (the same text as the English chips), so they are not UI text for this check.
 */
const PROMPT_KEY = /^(?:chat\.suggest\.|nerd\.starter\.)/;

/**
 * English UI messages that must not show up in another language: whole messages without
 * placeholders, at least two words and 12 characters, whose translation differs.
 */
function englishOnly(locale: Locale): string[] {
  const en = MESSAGES.en as Readonly<Record<string, MessageValue>>;
  const other = MESSAGES[locale] as Readonly<Record<string, MessageValue>>;
  const out = new Set<string>();
  for (const [key, value] of Object.entries(en)) {
    if (PROMPT_KEY.test(key)) continue;
    const english = textOf(value);
    const translated = other[key];
    if (translated === undefined || textOf(translated) === english) continue;
    if (english.includes("{") || english.length < 12 || !/\S\s+\S/.test(english)) continue;
    out.add(english);
  }
  return [...out];
}

const ENGLISH_ONLY: Readonly<Record<Locale, readonly string[]>> = {
  en: [],
  ru: englishOnly("ru"),
  he: englishOnly("he"),
  ar: englishOnly("ar"),
};

/** The opening tag of the view root (chat view or Nerd Mode). */
function rootTag(markup: string): string {
  return markup.match(/<div class="(?:cv-app|nerd-shell)\b[^"]*"[^>]*>/)?.[0] ?? "";
}

function checkRender(markup: string, locale: Locale, view: "chat" | "nerd"): void {
  const root = rootTag(markup);
  expect(root, "view root").toContain(view === "nerd" ? 'class="nerd-shell"' : 'class="cv-app');
  expect(root).toContain(`dir="${localeDirection(locale)}"`);
  expect(root).toContain(`lang="${locale}"`);
  const strings = readable(markup);
  expect(strings.length).toBeGreaterThan(0);
  expect(strings.filter((s) => RAW_KEY.test(s)), "raw message keys").toEqual([]);
  expect(strings.filter((s) => PLACEHOLDER.test(s)), "unfilled placeholders").toEqual([]);
  expect(strings.filter((s) => BAD_VALUE.test(s)), "undefined / NaN").toEqual([]);
  const english = ENGLISH_ONLY[locale];
  if (english.length > 0) {
    expect(strings.filter((s) => english.some((message) => s.includes(message))), "English UI text").toEqual([]);
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("app smoke: the checks themselves", () => {
  it("find raw keys, placeholders, bad values and English text, but not code or user input", () => {
    const strings = readable(
      '<p>chat.toast.region</p><button aria-label="Sends when {model} is ready">x</button><span>NaN tok/s</span>' +
        "<code>tools.json {a}</code><pre>undefined</pre><textarea>app.title</textarea>",
    );
    expect(strings.filter((s) => RAW_KEY.test(s))).toEqual(["chat.toast.region"]);
    expect(strings.filter((s) => PLACEHOLDER.test(s))).toEqual(["Sends when {model} is ready"]);
    expect(strings.filter((s) => BAD_VALUE.test(s))).toEqual(["NaN tok/s"]);
    expect(ENGLISH_ONLY.he).toContain(MESSAGES.en["toasts.synced-from-other-tab"]);
    expect(ENGLISH_ONLY.he).not.toContain(MESSAGES.en["chat.suggest.sample.outage"]);
  });
});

describe("app smoke: chat view", () => {
  for (const [name, studio] of Object.entries(STATES)) {
    for (const locale of SUPPORTED_LOCALES) {
      it(`${name} (${locale})`, () => {
        checkRender(render({ ...studio, uiMode: "minimal" }, locale), locale, "chat");
      });
    }
  }
});

describe("app smoke: Nerd Mode", () => {
  for (const [name, studio] of Object.entries(STATES)) {
    for (const locale of SUPPORTED_LOCALES) {
      it(`${name} (${locale})`, () => {
        checkRender(render({ ...studio, uiMode: "nerd" }, locale), locale, "nerd");
      });
    }
  }
});

describe("app smoke: dialogs", () => {
  const bases: ReadonlyArray<readonly [string, StudioState]> = [
    ["first visit", mockStates.firstVisit],
    ["chat", mockStates.chatWithMessages],
    ["load failed", mockStates.loadFailed],
  ];
  for (const [dialog, overrides] of DIALOGS) {
    for (const [baseName, base] of bases) {
      for (const view of ["chat", "nerd"] as const) {
        for (const locale of SUPPORTED_LOCALES) {
          it(`${dialog} over ${baseName}, ${view} view (${locale})`, () => {
            const studio: StudioState = { ...base, ...overrides, uiMode: view === "nerd" ? "nerd" : "minimal" };
            const markup = render(studio, locale);
            checkRender(markup, locale, view);
            expect(markup).toContain('aria-modal="true"');
          });
        }
      }
    }
  }
});

describe("app smoke: the views share the toast stack", () => {
  for (const view of ["chat", "nerd"] as const) {
    it(`${view} view shows the state's toasts with their actions`, () => {
      const markup = render({ ...toastsB, uiMode: view === "nerd" ? "nerd" : "minimal" }, "en");
      expect(markup).toContain('class="cv-toasts"');
      expect(markup.match(/class="cv-toast cv-toast--/g)?.length).toBe(3);
      expect(markup).toContain("Chats were updated in another tab.");
      expect(markup).toContain('<bdi dir="ltr">Gemma 2 2B</bdi>');
    });
  }
});

describe("Studio app navigation", () => {
  it("keeps Chat and unrelated anchors outside Apps", () => {
    for (const hash of ["", "#/", "#heading", "#/apps-extra"]) expect(appRoute(hash)).toBeNull();
    expect(appRoute("#/apps")).toBe("");
    expect(appRoute("#/apps/")).toBe("");
  });

  it("starts with the app list collapsed and keeps every app link available", () => {
    const html = render(mockStudioState({ sidebarOpen: true, uiMode: "minimal" }), "en");
    expect(html).toContain('href="#/apps"');
    expect(html).toMatch(/class="studio-menu-head".*?<button[^>]*aria-expanded="false"/);
    expect(html).toContain('class="studio-menu-list" hidden=""');
    for (const { meta } of DEMOS) {
      const hash = "#/apps/" + meta.slug;
      expect(html).toContain('href="' + hash + '"');
      expect(appRoute(hash)).toBe(meta.slug);
    }
  });
});
