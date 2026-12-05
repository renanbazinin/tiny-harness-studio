/**
 * "The app was updated" (src/lib/appUpdate.ts): after a deploy the chunks an open page loads on
 * demand are gone, and the page says so, with "Reload page", instead of blaming the network.
 *
 * - isChunkLoadError: Chrome, Firefox, Safari and Vite wording, in the message or the cause chain;
 *   other network failures are not it. isStaleChunkError: the same, but never while offline
 *   (isOffline: `navigator.onLine` false), when browsers word a chunk they could not fetch alike.
 *   keyhole-harness reads its own copy of the wording (classifyLoadError): the same list goes
 *   through both copies.
 * - The page-wide flag: set once, the banner's dismissal kept apart from it, listeners,
 *   noteAppUpdateError and importAppChunk; never set offline.
 * - installAppUpdateListener: Vite's "vite:preloadError" on any EventTarget, never cancelled.
 * - The banner: in the chat view and Nerd Mode below the header (every language, an always-present
 *   status region), Reload page (disabled while a reply is generating) and Close (keyboard, focus
 *   handed to the view), its stylesheet.
 * - "Reload page" in place of "Try again" (LoadErrorView), of Retry / Regenerate (ErrorCallout) and
 *   of Choose a model (the load-failed toast).
 *
 * The flag is page-wide module state and `navigator` a global: both are reset after every test.
 */
import type { JSX } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyLoadError } from "../src/adapters";
import { StudioViews } from "../src/App";
import { ErrorCallout } from "../src/components/message/ErrorCallout";
import { errorViewOf } from "../src/components/message/messageLogic";
import { LoadErrorView } from "../src/components/model/LoadErrorView";
import { errorAllowsRetry } from "../src/components/model/modelUi";
import { AppUpdateBanner } from "../src/components/shell/AppUpdateBanner";
import { useStudioToastViews } from "../src/components/shell/studioToasts";
import { Toasts } from "../src/components/shell/Toasts";
import type { StudioState } from "../src/hooks/useStudioState";
import { createTranslator } from "../src/i18n";
import { I18nProvider } from "../src/i18n/I18nProvider";
import { SUPPORTED_LOCALES, type Locale } from "../src/i18n/locales";
import {
  dismissAppUpdateBanner,
  importAppChunk,
  installAppUpdateListener,
  isAppUpdateBannerShown,
  isAppUpdated,
  isChunkLoadError,
  isOffline,
  isStaleChunkError,
  markAppUpdated,
  noteAppUpdateError,
  PRELOAD_ERROR_EVENT,
  resetAppUpdate,
  subscribeAppUpdate,
} from "../src/lib/appUpdate";
import {
  all,
  buttonNamed,
  click,
  dom,
  expectFocusLost,
  expectFocusOn,
  hasButton,
  inAct,
  mount,
  pressKey,
  query,
  rerender,
  useFakeDom,
} from "./helpers/fakeDom";
import { GEMMA_2B, loadFailed, MOCK_NOW, mockStudioState, otherChatRunning, readyEmpty } from "./helpers/mockStudioState";
import { stubOnLine } from "./helpers/offline";

const t = createTranslator("en");

const CHROME = "Failed to fetch dynamically imported module: https://example.test/tiny-harness-studio/assets/demo-Ab12Cd.js";
const FIREFOX = "error loading dynamically imported module: https://example.test/tiny-harness-studio/assets/demo-Ab12Cd.js";
const SAFARI = "Importing a module script failed.";

/** Vite's event for a lazy chunk (or its stylesheet) that failed, with the error as `payload`. */
const preloadError = (payload: unknown): Event =>
  Object.assign(new Event(PRELOAD_ERROR_EVENT, { cancelable: true }), { payload });

afterEach(() => {
  resetAppUpdate();
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// Recognising a missing chunk
// ---------------------------------------------------------------------------

describe("isChunkLoadError and isStaleChunkError", () => {
  const chunkErrors: Array<[string, unknown]> = [
    ["Chrome and Edge", new TypeError(CHROME)],
    ["Firefox", new TypeError(FIREFOX)],
    ["Safari", new TypeError(SAFARI)],
    ["Vite's stylesheet preload", new Error("Unable to preload CSS for /tiny-harness-studio/assets/katexRender-Ef56.css")],
    ["a wrapper's message", new Error(`Loading Gemma 2 2B failed: TypeError: ${CHROME}`)],
    ["the cause of a cause", new Error("Reply failed", { cause: new Error("Engine failed", { cause: new TypeError(SAFARI) }) })],
    ["a harness error event", { message: CHROME, kind: "invalid" }],
    ["a string", FIREFOX],
  ];

  it.each(chunkErrors)("recognise %s", (_label, error) => {
    expect(isChunkLoadError(error)).toBe(true);
    expect(isStaleChunkError(error)).toBe(true);
    expect(classifyLoadError(error).code).toBe("app-updated");
  });

  it.each<[string, unknown]>([
    ["a failed fetch", new TypeError("Failed to fetch")],
    ["Firefox's failed fetch", new TypeError("NetworkError when attempting to fetch resource.")],
    ["Safari's failed fetch", new TypeError("Load failed")],
    ["an error thrown by the chunk's own code", new SyntaxError("Unexpected token '<'")],
    ["nothing", undefined],
    ["null", null],
    ["a number", 42],
    ["an object without a message", { reason: CHROME }],
  ])("do not take %s for it", (_label, error) => {
    expect(isChunkLoadError(error)).toBe(false);
    expect(isStaleChunkError(error)).toBe(false);
    expect(classifyLoadError(error).code).not.toBe("app-updated");
  });

  it("offline, still see a chunk that could not be loaded, but never an update", () => {
    stubOnLine(false);
    for (const [label, error] of chunkErrors) {
      expect(isChunkLoadError(error), label).toBe(true);
      expect(isStaleChunkError(error), label).toBe(false);
    }
  });

  it("never throw, and stop on a cause that loops", () => {
    const looping: { message: string; cause?: unknown } = { message: "Reply failed" };
    looping.cause = looping;
    expect(isChunkLoadError(looping)).toBe(false);
    expect(isStaleChunkError(looping)).toBe(false);
    const hostile = {
      get message(): string {
        throw new Error("no access");
      },
    };
    expect(isChunkLoadError(hostile)).toBe(false);
    expect(isStaleChunkError(hostile)).toBe(false);
  });
});

describe("isOffline", () => {
  it("is true only when the browser says navigator.onLine is false", () => {
    // Node's navigator has no onLine: unknown counts as online.
    expect(isOffline()).toBe(false);
    stubOnLine(true);
    expect(isOffline()).toBe(false);
    const userAgent = (globalThis as { navigator?: Navigator }).navigator?.userAgent;
    stubOnLine(false);
    expect(isOffline()).toBe(true);
    // The stub keeps the rest of Node's navigator.
    expect(navigator.userAgent).toBe(userAgent);
    vi.stubGlobal("navigator", undefined);
    expect(isOffline()).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// The flag
// ---------------------------------------------------------------------------

describe("the app-updated flag", () => {
  it("is set once, tells listeners once, and keeps the banner's dismissal apart", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeAppUpdate(listener);
    expect(isAppUpdated()).toBe(false);
    expect(isAppUpdateBannerShown()).toBe(false);
    // Nothing to dismiss yet.
    dismissAppUpdateBanner();
    expect(listener).not.toHaveBeenCalled();

    markAppUpdated();
    markAppUpdated();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(isAppUpdated()).toBe(true);
    expect(isAppUpdateBannerShown()).toBe(true);

    dismissAppUpdateBanner();
    dismissAppUpdateBanner();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(isAppUpdateBannerShown()).toBe(false);
    // Error messages about the update still offer the reload.
    expect(isAppUpdated()).toBe(true);

    unsubscribe();
    resetAppUpdate();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(isAppUpdated()).toBe(false);
  });

  it("is set by noteAppUpdateError only for a failed load of the app's own code", () => {
    expect(noteAppUpdateError(new TypeError("Failed to fetch"))).toBe(false);
    expect(isAppUpdated()).toBe(false);
    expect(noteAppUpdateError(new TypeError(SAFARI))).toBe(true);
    expect(isAppUpdated()).toBe(true);
  });

  it("is set by importAppChunk for a missing chunk; the import's value and errors pass through", async () => {
    await expect(importAppChunk(async () => ({ answer: 42 }))).resolves.toEqual({ answer: 42 });
    const ownCode = new SyntaxError("Unexpected token '<'");
    await expect(importAppChunk(() => Promise.reject(ownCode))).rejects.toBe(ownCode);
    expect(isAppUpdated()).toBe(false);
    const missing = new TypeError(FIREFOX);
    await expect(importAppChunk(() => Promise.reject(missing))).rejects.toBe(missing);
    expect(isAppUpdated()).toBe(true);
  });
});

describe("installAppUpdateListener", () => {
  it("sets the flag when Vite reports a chunk it could not fetch, and never cancels the event", () => {
    const target = new EventTarget();
    const uninstall = installAppUpdateListener(target);

    const ownCode = preloadError(new SyntaxError("Unexpected token '<'"));
    expect(target.dispatchEvent(ownCode)).toBe(true);
    expect(isAppUpdated()).toBe(false);

    // Not cancelled: Vite then rethrows to the code that asked for the chunk, whose error path runs.
    const missing = preloadError(new Error("Unable to preload CSS for /tiny-harness-studio/assets/katexRender-Ef56.css"));
    expect(target.dispatchEvent(missing)).toBe(true);
    expect(missing.defaultPrevented).toBe(false);
    expect(isAppUpdated()).toBe(true);
    uninstall();
  });

  it("stops listening once uninstalled, and does nothing without a window", () => {
    const target = new EventTarget();
    installAppUpdateListener(target)();
    target.dispatchEvent(preloadError(new TypeError(CHROME)));
    expect(isAppUpdated()).toBe(false);
    // Node has no window: nothing to listen to.
    expect(() => installAppUpdateListener()()).not.toThrow();
  });
});

describe("offline", () => {
  // The app works offline (a downloaded model needs no network), and each chunk loads at its first
  // use: a code block, math, the demo, the WebLLM runtime. A chunk the browser could not fetch then
  // is no update, and a reload would only show the browser's offline page.
  it("a chunk that could not be fetched leaves the flag unset: noteAppUpdateError, importAppChunk, the listener", async () => {
    const target = new EventTarget();
    const uninstall = installAppUpdateListener(target);
    stubOnLine(false);
    for (const missing of [new TypeError(CHROME), new TypeError(FIREFOX), new TypeError(SAFARI)]) {
      expect(noteAppUpdateError(missing)).toBe(false);
      await expect(importAppChunk(() => Promise.reject(missing))).rejects.toBe(missing);
      expect(isAppUpdated()).toBe(false);
      expect(target.dispatchEvent(preloadError(missing))).toBe(true);
      expect(isAppUpdated()).toBe(false);
    }
    expect(isAppUpdateBannerShown()).toBe(false);

    // Back online, the same failure means a newer deploy removed the chunk.
    stubOnLine(true);
    target.dispatchEvent(preloadError(new TypeError(SAFARI)));
    expect(isAppUpdated()).toBe(true);
    uninstall();
  });
});

// ---------------------------------------------------------------------------
// The banner in the views (server render, as the smoke test renders them)
// ---------------------------------------------------------------------------

describe("the banner in the views", () => {
  const render = (studio: StudioState, locale: Locale): string =>
    renderToStaticMarkup(
      <I18nProvider initialLocale={locale}>
        <StudioViews studio={studio} />
      </I18nProvider>,
    );

  for (const view of ["chat", "nerd"] as const) {
    it(`${view === "chat" ? "chat view" : "Nerd Mode"}: a status region below the header, filled once the app was updated`, () => {
      const studio: StudioState = { ...readyEmpty, uiMode: view === "nerd" ? "nerd" : "minimal" };
      const next = view === "nerd" ? 'class="nerd-pane-switcher"' : 'class="cv-body"';
      // Always there, so the message is announced when it appears; empty until then.
      expect(render(studio, "en")).toContain('</header><div class="cv-update-region" role="status"></div>');

      markAppUpdated();
      for (const locale of SUPPORTED_LOCALES) {
        const tr = createTranslator(locale);
        const markup = render(studio, locale);
        const at = markup.indexOf('<div class="cv-update-region" role="status">');
        expect(at, locale).toBeGreaterThan(markup.indexOf("</header>"));
        const region = markup.slice(at, markup.indexOf(next));
        expect(region, locale).toContain(`<p class="cv-update__message">${tr("app.update.banner")}</p>`);
        expect(region, locale).toContain(`>${tr("common.reloadPage")}</button>`);
        expect(region, locale).toContain(`aria-label="${tr("common.close")}"`);
      }
    });
  }

  it("both views disable Reload page while a reply is generating (it would cut the reply off)", () => {
    markAppUpdated();
    const reload = (disabled: boolean): string =>
      `<button type="button" class="btn btn-sm btn-primary cv-update__reload"${disabled ? ' aria-disabled="true"' : ""}>${t("common.reloadPage")}</button>`;
    expect(otherChatRunning.isRunning).toBe(true);
    for (const uiMode of ["minimal", "nerd"] as const) {
      expect(render({ ...otherChatRunning, uiMode }, "en"), uiMode).toContain(reload(true));
      expect(render({ ...readyEmpty, uiMode }, "en"), uiMode).toContain(reload(false));
    }
  });

  it("is styled with logical properties, except the side margins that clear the safe-area insets", () => {
    type ReadFile = { readFileSync(path: URL, encoding: "utf8"): string };
    const nodeFs = (globalThis as unknown as { process: { getBuiltinModule(id: "node:fs"): ReadFile } }).process.getBuiltinModule(
      "node:fs",
    );
    const css = nodeFs.readFileSync(new URL("../src/components/shell/AppUpdateBanner.css", import.meta.url), "utf8");
    const physical =
      css.match(
        /^\s*(?:width|height|min-width|max-width|min-height|max-height|left|right|top|bottom|float|(?:margin|padding|border|inset)-(?:left|right|top|bottom)[a-z-]*)\s*:[^;]*;/gm,
      ) ?? [];
    // The left side takes the left inset and the right side the right one, in both directions.
    expect(physical.map((line) => line.trim())).toEqual([
      "margin-left: max(12px, env(safe-area-inset-left));",
      "margin-right: max(12px, env(safe-area-inset-right));",
    ]);
    expect(css).not.toMatch(/text-align:\s*(?:left|right)/);
    // Next to the chat view's sidebar column, the start side is away from the screen edge.
    expect(css).toMatch(/\.cv-app--sidebar \.cv-update \{\s*margin-inline-start: 12px;\s*\}/);
  });
});

// ---------------------------------------------------------------------------
// On screen: the banner, the load-failed toast, the load error and the reply error
// ---------------------------------------------------------------------------

describe("on screen", () => {
  useFakeDom();

  /** A `window.location.reload` that records its calls (the fake window has no location). */
  function stubReload() {
    const reload = vi.fn();
    Object.defineProperty(dom().win, "location", { configurable: true, value: { reload } });
    return reload;
  }

  const buttonNames = (): string[] =>
    all()
      .filter((element) => element.localName === "button")
      .map((button) => button.textContent.trim() || (button.getAttribute("aria-label") ?? ""));

  it("the banner stays empty until the app was updated, then offers Reload page and Close", async () => {
    const reload = stubReload();
    await mount(<AppUpdateBanner />);
    const region = query('[role="status"]');
    expect(region.textContent).toBe("");
    expect(buttonNames()).toEqual([]);

    await inAct(() => markAppUpdated());
    expect(region.textContent).toContain(t("app.update.banner"));
    expect(buttonNames()).toEqual([t("common.reloadPage"), t("common.close")]);
    await click(buttonNamed(t("common.reloadPage")));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("Close, from the keyboard, hides the banner for good and hands focus to the view; the flag stays", async () => {
    const onFocusLost = vi.fn();
    await mount(<AppUpdateBanner onFocusLost={onFocusLost} />);
    await inAct(() => markAppUpdated());
    expect(onFocusLost).not.toHaveBeenCalled();

    // Tab reaches Reload page, then Close; Enter closes.
    await pressKey(null, "Tab");
    await pressKey(null, "Tab");
    expect(dom().doc.activeElement.getAttribute("aria-label")).toBe(t("common.close"));
    await pressKey(null, "Enter");

    expect(query('[role="status"]').textContent).toBe("");
    expect(isAppUpdateBannerShown()).toBe(false);
    expect(isAppUpdated()).toBe(true);
    expectFocusLost();
    expect(onFocusLost).toHaveBeenCalledTimes(1);
    // Another failed chunk does not bring it back.
    await inAct(() => markAppUpdated());
    expect(query('[role="status"]').textContent).toBe("");
    expect(onFocusLost).toHaveBeenCalledTimes(1);
  });

  it("while a reply is generating, the banner's Reload page looks disabled, keeps focus and does nothing; Close works", async () => {
    const reload = stubReload();
    await mount(<AppUpdateBanner busy />);
    await inAct(() => markAppUpdated());
    const reloadButton = buttonNamed(t("common.reloadPage"));
    // aria-disabled, not disabled: the app's way for a busy button, which keeps focus.
    expect(reloadButton.getAttribute("aria-disabled")).toBe("true");
    expect(reloadButton.hasAttribute("disabled")).toBe(false);
    await click(reloadButton);
    expectFocusOn(reloadButton);
    await pressKey(null, "Enter");
    expect(reload).not.toHaveBeenCalled();
    expect(buttonNamed(t("common.close")).hasAttribute("aria-disabled")).toBe(false);

    // The reply has ended: the reload works.
    await rerender(<AppUpdateBanner busy={false} />);
    expect(reloadButton.hasAttribute("aria-disabled")).toBe(false);
    await pressKey(null, "Enter");
    expect(reload).toHaveBeenCalledTimes(1);

    // Close is never disabled.
    await rerender(<AppUpdateBanner busy />);
    await click(buttonNamed(t("common.close")));
    expect(query('[role="status"]').textContent).toBe("");
    expect(isAppUpdateBannerShown()).toBe(false);
  });

  it("a model load that failed because of it raises a toast offering Reload page, not another model", async () => {
    const reload = stubReload();
    const openModelPicker = vi.fn();
    const studio = mockStudioState({
      ...loadFailed,
      webLlmError: { code: "app-updated", detail: `TypeError: ${CHROME}` },
      toasts: [{ id: "t-1", code: "load-failed", tone: "error", at: MOCK_NOW, params: { model: "Gemma 2 2B", code: "app-updated" } }],
      openModelPicker,
    });
    function ToastStack(): JSX.Element {
      return <Toasts items={useStudioToastViews(studio, [], () => undefined)} />;
    }
    await mount(<ToastStack />);
    expect(buttonNames()).toEqual([t("common.reloadPage"), t("common.close")]);
    await click(buttonNamed(t("common.reloadPage")));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(openModelPicker).not.toHaveBeenCalled();
  });

  it("a failed load offers Reload page only: no Try again, no going back to another model", async () => {
    expect(errorAllowsRetry("app-updated")).toBe(false);
    const reload = stubReload();
    const studio = mockStudioState({
      ...loadFailed,
      webLlmError: { code: "app-updated", detail: `TypeError: ${CHROME}` },
    });
    // The fixture would offer "Back to" its fallback model for any other error.
    expect(studio.fallbackPresetId).not.toBeNull();
    await mount(<LoadErrorView studio={studio} variant="full" failedPresetId={GEMMA_2B} />);
    expect(query(".ml-error__message").textContent).toBe(t("errors.load.app-updated"));
    expect(buttonNames()).toEqual([t("common.reloadPage")]);
    await click(buttonNamed(t("common.reloadPage")));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("a reply that failed because of it offers Reload page while the page is out of date, else Retry", async () => {
    const view = errorViewOf({ role: "assistant", errorCode: "app-updated", error: CHROME });
    expect(view).toEqual({ code: "app-updated", detail: CHROME, tone: "error", action: "reload" });
    expect(errorViewOf({ role: "assistant", errorCode: "unreachable", error: "Failed to fetch" })?.action).toBe("retry");
    if (!view) throw new Error("no error view");
    const reload = stubReload();
    const onAction = vi.fn();
    await mount(<ErrorCallout view={view} onAction={onAction} />);
    expect(query(".msg-callout__title").textContent).toBe(t("errors.chat.app-updated"));

    // A page reloaded since (the flag unset) has the new code: the reply can simply be tried again.
    expect(hasButton(t("common.reloadPage"))).toBe(false);
    await click(buttonNamed(t("common.retry")));
    expect(onAction).toHaveBeenCalledTimes(1);

    await inAct(() => markAppUpdated());
    expect(hasButton(t("common.retry"))).toBe(false);
    await click(buttonNamed(t("common.reloadPage")));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledTimes(1);
  });
});
