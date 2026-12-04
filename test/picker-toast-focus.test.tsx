/**
 * Focus after the control that had it went away, outside the components' own hand-offs (spec §3.3:
 * focus is never dropped to the page), rendered with react-dom/client into the fake DOM of
 * test/helpers/fakeDom.ts (focus falls back to <body>, with no event, when the focused element is
 * removed or disabled):
 *
 * - the model picker, opened by a control that is gone when it closes ("Load a real model" in the
 *   chat view's demo intro or the Nerd chat column's demo banner once a load starts in the picker;
 *   the load-failed toast's "Choose a model"; Settings opened from the picker): focus goes to the
 *   load the picker started (the launcher hero's or the model bar's progress; in Nerd Mode the chat
 *   column's bar, the setup column's progress bar, or the model pill), else where the view places
 *   lost focus (the composer; the greeting's heading on touch screens; in Nerd Mode on narrow
 *   screens, the picked pane's button). Once, never on mount, and only while focus is lost. A
 *   picker the model bar opened is the bar's (test/focus-effects.test.tsx).
 * - the toast stack: a toast that goes away with focus in it (Close, its action, pushed out or
 *   replaced by a newer toast) hands focus to the close button of the toast now in its place, else
 *   to the view's placement; never focus the user put elsewhere. The timers stop while focus is in
 *   the stack (a timeout cannot take focus down), and start again once focus has left it, also
 *   without a blur event (an action that opened a dialog).
 */
import { act, useState, type Dispatch, type JSX, type ReactNode, type SetStateAction } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetLoadAttempt } from "../src/components/model/modelHooks";
import type { StudioState } from "../src/hooks/useStudioState";
import { createTranslator } from "../src/i18n";
import type { StudioToast } from "../src/state/types";
import { ChatView } from "../src/views/ChatView";
import { NerdView } from "../src/views/NerdView";
import {
  active,
  all,
  buttonNamed,
  click,
  dom,
  expectFocusLost,
  expectFocusOn,
  focus,
  inAct,
  mount,
  pressKey,
  query,
  setUpFakeDom,
  useFakeDom,
  type FakeElement,
} from "./helpers/fakeDom";
import {
  chatWithMessages,
  demo,
  GEMMA_2B,
  loadFailed,
  loading,
  MOCK_NOW,
  mockModelFields,
  QWEN_08B,
} from "./helpers/mockStudioState";

vi.mock("../src/components/ui/utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/components/ui/utils")>();
  const react = await import("react");
  return { ...actual, useIsoLayoutEffect: react.useLayoutEffect };
});

vi.mock("../src/components/markdown/Markdown", () => ({
  Markdown: (props: { text: string }) => <div className="md-stand-in">{props.text}</div>,
  preloadMarkdownExtras: () => Promise.resolve(),
}));

vi.mock("../src/components/markdown/CodeBlock", () => ({
  CodeBlock: (props: { code: string }) => <pre>{props.code}</pre>,
}));

const t = createTranslator("en");

useFakeDom();

beforeEach(() => forgetLoadAttempt());
afterEach(() => forgetLoadAttempt());

// ---------------------------------------------------------------------------
// A studio whose handlers change the state the views read, as the hook's do
// ---------------------------------------------------------------------------

let setLiveStudio: Dispatch<SetStateAction<StudioState>> = () => undefined;

function Live({ initial, render }: { initial: StudioState; render: (studio: StudioState) => ReactNode }): JSX.Element {
  const [studio, set] = useState(initial);
  setLiveStudio = set;
  return <>{render(studio)}</>;
}

function patch(update: (prev: StudioState) => Partial<StudioState>): void {
  setLiveStudio((prev) => ({ ...prev, ...update(prev) }));
}

/** `state` with a picker, Settings and toasts that open, close and go away, then `overrides`. */
function live(state: StudioState, overrides: Partial<StudioState> = {}): StudioState {
  return {
    ...state,
    openModelPicker: () => patch(() => ({ modelPicker: "webgpu" })),
    closeModelPicker: () => patch(() => ({ modelPicker: null })),
    setSettingsOpen: (open) => patch((prev) => ({ settingsOpen: typeof open === "function" ? open(prev.settingsOpen) : open })),
    dismissToast: (id) => patch((prev) => ({ toasts: prev.toasts.filter((toast) => toast.id !== id) })),
    ...overrides,
  };
}

/** Change the live studio (as the hook would), inside act. */
async function updateStudio(change: Partial<StudioState>): Promise<void> {
  await act(async () => setLiveStudio((prev) => ({ ...prev, ...change })));
}

/** Elements matching `selector`, in document order. */
function queryAll(selector: string): FakeElement[] {
  return all().filter((element) => element.matches(selector));
}

/** A handleLoadWebLlm whose load shows at once (as the hook's, which leaves the demo) and ends when `finish` is called. */
function pendingLoad(): { handleLoadWebLlm: StudioState["handleLoadWebLlm"]; finish: (result: "ready") => void } {
  let resolve: (result: "ready") => void = () => undefined;
  const handleLoadWebLlm = vi.fn<StudioState["handleLoadWebLlm"]>((presetId) => {
    patch(() => ({
      ...mockModelFields({ backendTab: "webgpu", loadingPresetId: presetId, lastLoadedPresetId: presetId }),
      webLlmError: null,
      loadProgress: loading.loadProgress,
      loadStartedAt: loading.loadStartedAt,
    }));
    return new Promise((done) => {
      resolve = done;
    });
  });
  return { handleLoadWebLlm, finish: (result) => resolve(result) };
}

const pickerOpen = (): boolean => queryAll('[aria-modal="true"]').length > 0;

/** Start the picker's highlighted model with Enter (the picker is open). */
async function loadInPicker(): Promise<void> {
  expect(pickerOpen()).toBe(true);
  await focus(query('[aria-modal="true"] .ml-primary__button'));
  await pressKey(null, "Enter");
}

/** From `opener`, open the picker with Enter, then start its highlighted model with Enter. */
async function loadFromPicker(opener: FakeElement): Promise<void> {
  await focus(opener);
  await pressKey(null, "Enter");
  await loadInPicker();
}

const ready = mockModelFields({ backendTab: "webgpu", loadedPresetId: GEMMA_2B });

function toast(id: string, code: StudioToast["code"], at: number, params?: StudioToast["params"]): StudioToast {
  const tone: StudioToast["tone"] = code === "model-ready" ? "success" : code === "load-failed" ? "error" : code === "storage-trimmed" ? "warn" : "info";
  return { id, code, tone, at, ...(params ? { params } : {}) };
}

const closeButtons = (): FakeElement[] => queryAll(".cv-toast__close");

// ---------------------------------------------------------------------------
// Chat view: the model picker
// ---------------------------------------------------------------------------

describe("chat view: the model picker closes after the control that opened it went away", () => {
  const mountChat = (initial: StudioState): Promise<void> => mount(<Live initial={initial} render={(studio) => <ChatView studio={studio} />} />);
  const textBox = (): FakeElement => query("textarea.cv-composer__input");
  const heroProgress = (): FakeElement => query(".cv-hero .ml-progress");
  /** The scripted demo in an empty chat: "Load a real model" opens the picker. */
  const demoChat = (overrides: Partial<StudioState> = {}): StudioState => live(demo, overrides);

  describe("Load a real model (the demo intro, gone once a load starts in the picker)", () => {
    it("Esc: focus goes to the launcher's progress, which shows the load the picker started", async () => {
      const { handleLoadWebLlm } = pendingLoad();
      await mountChat(demoChat({ handleLoadWebLlm }));
      // Nothing is moved on mount.
      expectFocusLost();
      const opener = buttonNamed(t("chat.demo.loadModel"));
      await loadFromPicker(opener);
      expect(handleLoadWebLlm).toHaveBeenCalledTimes(1);
      expect(opener.isConnected).toBe(false);
      await pressKey(null, "Escape");
      expect(pickerOpen()).toBe(false);
      expectFocusOn(heroProgress());
    });

    it("the model becomes ready: the picker closes itself and focus continues in the composer", async () => {
      const { handleLoadWebLlm, finish } = pendingLoad();
      await mountChat(demoChat({ handleLoadWebLlm }));
      await loadFromPicker(buttonNamed(t("chat.demo.loadModel")));
      await act(async () => {
        patch(() => ready);
        finish("ready");
      });
      expect(pickerOpen()).toBe(false);
      expect(queryAll("[data-empty-heading]")).toHaveLength(1);
      expectFocusOn(textBox());
    });

    it("Esc without a load: the picker gives focus back to the button, which is still there", async () => {
      await mountChat(demoChat());
      const opener = buttonNamed(t("chat.demo.loadModel"));
      await focus(opener);
      await pressKey(null, "Enter");
      expect(pickerOpen()).toBe(true);
      await pressKey(null, "Escape");
      expect(pickerOpen()).toBe(false);
      expectFocusOn(opener);
    });

    it("hands focus on once: a later update leaves focus where the user put it", async () => {
      const { handleLoadWebLlm } = pendingLoad();
      await mountChat(demoChat({ handleLoadWebLlm }));
      await loadFromPicker(buttonNamed(t("chat.demo.loadModel")));
      await pressKey(null, "Escape");
      expectFocusOn(heroProgress());
      // The user clicks somewhere with nothing to focus; the load goes on.
      await inAct(() => heroProgress().blur());
      await updateStudio({ loadProgress: loading.loadProgress, loadStartedAt: MOCK_NOW });
      await updateStudio({ modelAttention: 0 });
      expectFocusLost();
    });

    it("Settings opened from the picker, then closed: focus goes to the load's progress", async () => {
      const { handleLoadWebLlm } = pendingLoad();
      await mountChat(demoChat({ handleLoadWebLlm }));
      await loadFromPicker(buttonNamed(t("chat.demo.loadModel")));
      await click(query('[aria-modal="true"] .ml-picker__footer .ml-btn--ghost'));
      // Settings replaced the picker: focus is in Settings, nothing moved it out.
      expect(pickerOpen()).toBe(true);
      expect(queryAll(".ml-picker")).toHaveLength(0);
      expect(query('[aria-modal="true"]').contains(active())).toBe(true);
      await pressKey(null, "Escape");
      expect(pickerOpen()).toBe(false);
      expectFocusOn(heroProgress());
    });

    describe("on touch screens", () => {
      beforeEach(() => setUpFakeDom({ coarsePointer: true }));

      it("the model becomes ready: focus goes to the greeting's heading (the on-screen keyboard stays closed)", async () => {
        const { handleLoadWebLlm, finish } = pendingLoad();
        await mountChat(demoChat({ handleLoadWebLlm }));
        await loadFromPicker(buttonNamed(t("chat.demo.loadModel")));
        await act(async () => {
          patch(() => ready);
          finish("ready");
        });
        expect(pickerOpen()).toBe(false);
        const heading = query("[data-empty-heading]");
        expect(heading.localName).toBe("h1");
        expectFocusOn(heading);
      });
    });
  });

  describe("the load-failed toast's Choose a model (the toast goes away as the picker opens)", () => {
    const chooseModel = (): FakeElement => query(".cv-toast__action");

    it("Esc without a load: focus goes to the composer", async () => {
      await mountChat(live(loadFailed));
      await focus(chooseModel());
      await pressKey(null, "Enter");
      expect(pickerOpen()).toBe(true);
      expect(queryAll(".cv-toast")).toHaveLength(0);
      await pressKey(null, "Escape");
      expect(pickerOpen()).toBe(false);
      expectFocusOn(textBox());
    });

    it("a load started in the picker, then Esc: focus goes to the launcher's progress", async () => {
      const { handleLoadWebLlm } = pendingLoad();
      await mountChat(live(loadFailed, { handleLoadWebLlm }));
      await loadFromPicker(chooseModel());
      expect(handleLoadWebLlm).toHaveBeenCalledTimes(1);
      await pressKey(null, "Escape");
      expect(pickerOpen()).toBe(false);
      expectFocusOn(heroProgress());
    });

    it("in a chat with messages: focus goes to the model bar's progress", async () => {
      const { handleLoadWebLlm } = pendingLoad();
      const failedInChat = live(chatWithMessages, {
        ...mockModelFields({ backendTab: "webgpu", webLlmStatus: "error", lastLoadedPresetId: QWEN_08B }),
        webLlmError: loadFailed.webLlmError,
        failedPresetId: loadFailed.failedPresetId,
        toasts: loadFailed.toasts,
        handleLoadWebLlm,
      });
      await mountChat(failedInChat);
      await loadFromPicker(chooseModel());
      await pressKey(null, "Escape");
      expect(pickerOpen()).toBe(false);
      expectFocusOn(query(".cv-modelbar .ml-progress"));
    });
  });

  it("a picker opened by a control that stays (the model pill) while a load runs: focus goes back to that control, not to the load", async () => {
    await mountChat(live(loading));
    const pill = query(".ml-pill");
    await focus(pill);
    await pressKey(null, "Enter");
    expect(pickerOpen()).toBe(true);
    await pressKey(null, "Escape");
    expect(pickerOpen()).toBe(false);
    expect(queryAll(".cv-hero .ml-progress")).toHaveLength(1);
    expectFocusOn(pill);
  });
});

// ---------------------------------------------------------------------------
// Nerd view: the model picker
// ---------------------------------------------------------------------------

describe("Nerd view: the model picker closes after the control that opened it went away", () => {
  const mountNerd = (initial: StudioState): Promise<void> => mount(<Live initial={initial} render={(studio) => <NerdView studio={studio} />} />);
  const textBox = (): FakeElement => query("textarea.nerd-composer__input");
  const paneButton = (pane: "setup" | "chat" | "inspect"): FakeElement => {
    const found = queryAll(".nerd-pane-switcher__btn").find((button) => button.textContent.trim() === t(`nerd.panes.${pane}`));
    if (!found) throw new Error(`no ${pane} pane button`);
    return found;
  };

  describe("the chat column's demo banner: Load a real model", () => {
    it("Esc after a load started in the picker (the banner is gone): focus goes to the chat column's model bar progress", async () => {
      const { handleLoadWebLlm } = pendingLoad();
      await mountNerd(live(demo, { handleLoadWebLlm }));
      expectFocusLost();
      const opener = buttonNamed(t("nerd.chat.loadRealModel"));
      await loadFromPicker(opener);
      expect(opener.isConnected).toBe(false);
      await pressKey(null, "Escape");
      expect(pickerOpen()).toBe(false);
      expectFocusOn(query(".nerd-chat__modelbar .ml-progress"));
    });

    it("the model becomes ready: the picker closes itself and focus continues in the composer", async () => {
      const { handleLoadWebLlm, finish } = pendingLoad();
      await mountNerd(live(demo, { handleLoadWebLlm }));
      await loadFromPicker(buttonNamed(t("nerd.chat.loadRealModel")));
      await act(async () => {
        patch(() => ready);
        finish("ready");
      });
      expect(pickerOpen()).toBe(false);
      expectFocusOn(textBox());
    });

    it("Esc without a load: the picker gives focus back to the banner's button", async () => {
      await mountNerd(live(demo));
      const opener = buttonNamed(t("nerd.chat.loadRealModel"));
      await focus(opener);
      await pressKey(null, "Enter");
      await pressKey(null, "Escape");
      expect(pickerOpen()).toBe(false);
      expectFocusOn(opener);
    });
  });

  it("a picker opened by a control that stays (the model pill) while a load runs: focus goes back to that control, not to the load", async () => {
    await mountNerd(live(loading));
    const pill = query(".nerd-topbar .ml-pill");
    await focus(pill);
    await pressKey(null, "Enter");
    expect(pickerOpen()).toBe(true);
    await pressKey(null, "Escape");
    expect(pickerOpen()).toBe(false);
    expect(queryAll(".nerd-chat__modelbar .ml-progress")).toHaveLength(1);
    expectFocusOn(pill);
  });

  describe("one pane at a time (narrow screens): the load-failed toast's Choose a model", () => {
    beforeEach(() => setUpFakeDom({ media: ["(max-width: 1179.98px)"] }));

    it("Setup picked, a load started in the picker: Esc puts focus on the setup column's progress bar", async () => {
      const { handleLoadWebLlm } = pendingLoad();
      await mountNerd(live(loadFailed, { handleLoadWebLlm }));
      await click(paneButton("setup"));
      await loadFromPicker(query(".cv-toast__action"));
      await pressKey(null, "Escape");
      expect(pickerOpen()).toBe(false);
      expectFocusOn(query('.nerd-pane--setup .nerd-progress[role="progressbar"]'));
    });

    it("Inspect picked, a load started in the picker: Esc puts focus on the model pill, which shows the percent", async () => {
      const { handleLoadWebLlm } = pendingLoad();
      await mountNerd(live(loadFailed, { handleLoadWebLlm }));
      await click(paneButton("inspect"));
      await loadFromPicker(query(".cv-toast__action"));
      await pressKey(null, "Escape");
      expectFocusOn(query(".nerd-topbar .ml-pill"));
    });

    it("Setup picked, Esc without a load: focus goes to the Setup pane button", async () => {
      await mountNerd(live(loadFailed));
      await click(paneButton("setup"));
      await focus(query(".cv-toast__action"));
      await pressKey(null, "Enter");
      expect(pickerOpen()).toBe(true);
      await pressKey(null, "Escape");
      expect(pickerOpen()).toBe(false);
      expectFocusOn(paneButton("setup"));
    });

    it("Chat picked, Esc without a load: focus goes to the composer", async () => {
      await mountNerd(live(loadFailed));
      await focus(query(".cv-toast__action"));
      await pressKey(null, "Enter");
      await pressKey(null, "Escape");
      expectFocusOn(textBox());
    });
  });
});

// ---------------------------------------------------------------------------
// The toast stack
// ---------------------------------------------------------------------------

describe("toast stack: a toast that goes away with focus in it", () => {
  const mountChat = (initial: StudioState): Promise<void> => mount(<Live initial={initial} render={(studio) => <ChatView studio={studio} />} />);
  const textBox = (): FakeElement => query("textarea.cv-composer__input");
  const trimmed = toast("toast-a", "storage-trimmed", MOCK_NOW - 3_000, { count: 2 });
  const synced = toast("toast-b", "synced-from-other-tab", MOCK_NOW - 2_000);
  const cancelled = toast("toast-c", "load-cancelled", MOCK_NOW - 1_000);
  const withToasts = (toasts: StudioToast[], overrides: Partial<StudioState> = {}): StudioState =>
    live(chatWithMessages, { toasts, ...overrides });

  it("Close on a toast: focus goes to the close button of the toast that moved up into its place", async () => {
    await mountChat(withToasts([trimmed, synced, cancelled]));
    const [first, second] = closeButtons();
    if (!first || !second) throw new Error("toasts missing");
    await focus(first);
    await pressKey(null, "Enter");
    expect(closeButtons()).toHaveLength(2);
    expect(first.isConnected).toBe(false);
    expectFocusOn(second);
  });

  it("Close on the middle toast: focus goes to the newer one that moved up into its place", async () => {
    await mountChat(withToasts([trimmed, synced, cancelled]));
    const [, second, third] = closeButtons();
    if (!second || !third) throw new Error("toasts missing");
    await focus(second);
    await pressKey(null, "Enter");
    expect(second.isConnected).toBe(false);
    expectFocusOn(third);
  });

  it("Close on the newest toast: focus goes to the one before it", async () => {
    await mountChat(withToasts([trimmed, synced, cancelled]));
    const [, second, third] = closeButtons();
    if (!second || !third) throw new Error("toasts missing");
    await focus(third);
    await pressKey(null, "Enter");
    expect(third.isConnected).toBe(false);
    expectFocusOn(second);
  });

  it("Close on the last toast: the view places focus (the composer)", async () => {
    await mountChat(withToasts([synced]));
    await focus(query(".cv-toast__close"));
    await pressKey(null, "Enter");
    expect(closeButtons()).toHaveLength(0);
    expectFocusOn(textBox());
  });

  it("a toast pushed out by a newer one while it has focus: the close button of the toast now in its place", async () => {
    await mountChat(withToasts([trimmed, synced, cancelled]));
    const [first, second] = closeButtons();
    if (!first || !second) throw new Error("toasts missing");
    await focus(first);
    await updateStudio({ toasts: [trimmed, synced, cancelled, toast("toast-d", "storage-full", MOCK_NOW)] });
    expect(first.isConnected).toBe(false);
    expectFocusOn(second);
  });

  it("a toast replaced by a newer copy while it has focus: the copy's close button", async () => {
    await mountChat(withToasts([trimmed, synced]));
    await focus(closeButtons()[1] as FakeElement);
    await updateStudio({ toasts: [trimmed, toast("toast-b2", "synced-from-other-tab", MOCK_NOW)] });
    const copy = closeButtons()[1];
    expect(copy?.closest(".cv-toast")?.textContent).toContain(t("toasts.synced-from-other-tab"));
    expectFocusOn(copy as FakeElement);
  });

  it("leaves focus where the user put it: in the composer, or nowhere after leaving the stack", async () => {
    await mountChat(withToasts([trimmed, synced]));
    await focus(textBox());
    await updateStudio({ toasts: [synced] });
    expectFocusOn(textBox());

    // On the toast, then a click on nothing: the toast going away later moves nothing.
    await focus(query(".cv-toast__close"));
    await inAct(() => active().blur());
    await updateStudio({ toasts: [] });
    expectFocusLost();
  });

  it("does not take focus when the toast had none", async () => {
    await mountChat(withToasts([trimmed, synced]));
    expectFocusLost();
    await updateStudio({ toasts: [synced] });
    expectFocusLost();
  });

  describe("Switch on the model-ready toast (the demo is active; the toast goes away as the model takes over)", () => {
    const readyInDemo = (toasts: StudioToast[]): StudioState =>
      live(demo, {
        ...mockModelFields({ backendTab: "demo", loadedPresetId: GEMMA_2B }),
        toasts,
        switchToWebGpu: () => patch(() => mockModelFields({ backendTab: "webgpu", loadedPresetId: GEMMA_2B })),
      });
    const modelReady = toast("toast-r", "model-ready", MOCK_NOW, { model: "Gemma 2 2B", seconds: 41 });

    it("with no other toast: focus goes to the composer", async () => {
      await mountChat(readyInDemo([modelReady]));
      await focus(buttonNamed(t("chat.toast.switch")));
      await pressKey(null, "Enter");
      expect(closeButtons()).toHaveLength(0);
      // The demo intro made way for the greeting.
      expect(queryAll(".cv-greeting")).toHaveLength(1);
      expectFocusOn(textBox());
    });

    it("with another toast: focus goes to its close button", async () => {
      await mountChat(readyInDemo([synced, modelReady]));
      await focus(buttonNamed(t("chat.toast.switch")));
      await pressKey(null, "Enter");
      expect(closeButtons()).toHaveLength(1);
      expectFocusOn(query(".cv-toast__close"));
    });
  });

  describe("timers", () => {
    /** The fake window's timers, recorded: armed and not cleared yet. */
    function recordTimers(): { pending: () => number } {
      const win = dom().win;
      const armed = new Set<number>();
      let next = 0;
      vi.spyOn(win, "setTimeout").mockImplementation(() => {
        next += 1;
        armed.add(next);
        return next;
      });
      vi.spyOn(win, "clearTimeout").mockImplementation((id?: number) => {
        if (id !== undefined) armed.delete(id);
      });
      return { pending: () => armed.size };
    }

    it("stop while focus is in the stack, so a timeout cannot take focus down, and start again when it leaves", async () => {
      const timers = recordTimers();
      await mountChat(withToasts([trimmed, synced]));
      expect(timers.pending()).toBe(2);
      await focus(closeButtons()[0] as FakeElement);
      expect(timers.pending()).toBe(0);
      // Tab on to the next control: a blur that leaves the stack.
      await focus(textBox());
      expect(timers.pending()).toBe(2);
    });

    it("start again after an action took focus out of the stack without a blur event (Choose a model opened the picker)", async () => {
      const timers = recordTimers();
      await mountChat(live(chatWithMessages, { toasts: [synced, ...loadFailed.toasts] }));
      expect(timers.pending()).toBe(2);
      await focus(query(".cv-toast__action"));
      expect(timers.pending()).toBe(0);
      await pressKey(null, "Enter");
      expect(pickerOpen()).toBe(true);
      // The picker has focus; the toast that is left times out again.
      expect(query('[aria-modal="true"]').contains(active())).toBe(true);
      expect(closeButtons()).toHaveLength(1);
      expect(timers.pending()).toBe(1);
    });
  });

  describe("in Nerd Mode", () => {
    const mountNerd = (initial: StudioState): Promise<void> => mount(<Live initial={initial} render={(studio) => <NerdView studio={studio} />} />);

    it("Close on the last toast: the composer of the chat column", async () => {
      await mountNerd(withToasts([synced]));
      await focus(query(".cv-toast__close"));
      await pressKey(null, "Enter");
      expectFocusOn(query("textarea.nerd-composer__input"));
    });

    describe("one pane at a time (narrow screens)", () => {
      beforeEach(() => setUpFakeDom({ media: ["(max-width: 1179.98px)"] }));

      it("Close on the last toast with Setup picked: the Setup pane button (the chat column is hidden)", async () => {
        await mountNerd(withToasts([synced]));
        const setup = queryAll(".nerd-pane-switcher__btn").find((button) => button.textContent.trim() === t("nerd.panes.setup"));
        if (!setup) throw new Error("no Setup pane button");
        await click(setup);
        await focus(query(".cv-toast__close"));
        await pressKey(null, "Enter");
        expectFocusOn(setup);
      });
    });
  });
});
