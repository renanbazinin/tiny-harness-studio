/**
 * Announcements and focus of the Nerd Mode setup column (src/components/Sidebar.tsx), rendered with
 * react-dom/client into the fake DOM of test/helpers/fakeDom.ts (the project has no jsdom): a load
 * error is announced (role="alert") only when nothing else on screen shows it (the chat column's
 * model bar, an open model picker; on narrow screens the bar counts only while the Chat pane is
 * picked) and only when it appears, not when the column mounts again; a failed settings import is
 * announced each time. Unload goes away once the model is unloaded (or lost): focus that was on it
 * moves to Change model instead of dropping to <body>, and nothing else is moved.
 *
 * Where else focus goes in Nerd Mode (the chat column's composer, the setup column's rows,
 * confirmations and loads) is tested in test/focus-effects.test.tsx.
 */
import { act, useState, type Dispatch, type JSX, type ReactNode, type SetStateAction } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getWebLlmPreset } from "../src/adapters";
import { Sidebar } from "../src/components/Sidebar";
import type { StudioState } from "../src/hooks/useStudioState";
import { createTranslator } from "../src/i18n";
import { NerdView } from "../src/views/NerdView";
import {
  all,
  buttonNamed,
  click,
  dispatch,
  expectFocusLost,
  expectFocusOn,
  focus,
  hasButton,
  inAct,
  mount,
  pressKey,
  query,
  rerender,
  setUpFakeDom,
  tick,
  unmount,
  useFakeDom,
  type FakeElement,
} from "./helpers/fakeDom";
import { GEMMA_2B, loadFailed, mockModelFields, mockStudioState, QWEN_08B, QWEN_2B } from "./helpers/mockStudioState";

vi.mock("../src/components/markdown/Markdown", () => ({
  Markdown: (props: { text: string }) => <div className="md-stand-in">{props.text}</div>,
  preloadMarkdownExtras: () => Promise.resolve(),
}));

vi.mock("../src/components/markdown/normalize", () => ({
  normalizeModelMarkdown: (text: string) => text,
}));

vi.mock("../src/components/markdown/CodeBlock", () => ({
  CodeBlock: (props: { code: string }) => <pre>{props.code}</pre>,
}));

const t = createTranslator("en");

useFakeDom();

/** Texts of the elements that are announced as alerts. */
function alerts(): string[] {
  return all()
    .filter((e) => e.getAttribute("role") === "alert")
    .map((e) => e.textContent);
}

/** The message paragraph of the setup column's error box that says `text`. */
function errorMessage(text: string): FakeElement {
  const found = all().find((e) => e.localName === "p" && e.parentElement?.getAttribute("class") === "nerd-alert" && e.textContent === text);
  if (!found) throw new Error(`no error box saying ${JSON.stringify(text)}`);
  return found;
}

// ---------------------------------------------------------------------------
// Setup column: load errors
// ---------------------------------------------------------------------------

describe("setup column load error", () => {
  const noToast = (): void => undefined;
  const outOfMemory = t("errors.load.out-of-memory");

  /** Gemma failed to load while Qwen 3.5 0.8B stays loaded: the model is ready, the bar is hidden. */
  const failedSwitch: StudioState = mockStudioState({
    ...mockModelFields({ backendTab: "webgpu", loadedPresetId: QWEN_08B }),
    webLlmError: { code: "out-of-memory", detail: "GPU out of memory while allocating a buffer." },
    failedPresetId: GEMMA_2B,
  });
  const beforeSwitch: StudioState = { ...failedSwitch, webLlmError: null, failedPresetId: null };

  it("is plain text when the chat column's model bar shows (and announces) the same error", async () => {
    await mount(<Sidebar studio={{ ...loadFailed, webLlmError: null }} onToast={noToast} />);
    await rerender(<Sidebar studio={loadFailed} onToast={noToast} />);
    expect(alerts()).toEqual([]);
    expect(errorMessage(outOfMemory).hasAttribute("role")).toBe(false);
    // The raw detail stays behind "Details".
    expect(all().some((e) => e.localName === "summary" && e.textContent === t("common.details"))).toBe(true);
  });

  it("announces an error only it shows when the error appears, and keeps that one alert", async () => {
    await mount(<Sidebar studio={beforeSwitch} onToast={noToast} />);
    expect(alerts()).toEqual([]);
    await rerender(<Sidebar studio={failedSwitch} onToast={noToast} />);
    expect(alerts()).toEqual([outOfMemory]);
    const alert = errorMessage(outOfMemory);
    // Re-renders keep the same alert (nothing new to say).
    await rerender(<Sidebar studio={{ ...failedSwitch, modelAttention: failedSwitch.modelAttention + 1 }} onToast={noToast} />);
    expect(alerts()).toEqual([outOfMemory]);
    expect(errorMessage(outOfMemory)).toBe(alert);
  });

  it("does not announce an error that was already there when the column mounts (Nerd Mode opened again)", async () => {
    await mount(<Sidebar studio={failedSwitch} onToast={noToast} />);
    expect(alerts()).toEqual([]);
    expect(errorMessage(outOfMemory).hasAttribute("role")).toBe(false);
    await unmount();
    await mount(<Sidebar studio={loadFailed} onToast={noToast} />);
    expect(alerts()).toEqual([]);
  });

  it("leaves the announcement to the model picker when the error appears while it is open", async () => {
    await mount(<Sidebar studio={{ ...beforeSwitch, modelPicker: "webgpu" }} onToast={noToast} />);
    await rerender(<Sidebar studio={{ ...failedSwitch, modelPicker: "webgpu" }} onToast={noToast} />);
    expect(alerts()).toEqual([]);
  });

  it("announces a load that failed after a switch to another runtime (the bar is hidden there)", async () => {
    const demo = mockStudioState({ ...mockModelFields({ backendTab: "demo" }) });
    await mount(<Sidebar studio={demo} onToast={noToast} />);
    await rerender(<Sidebar studio={{ ...demo, webLlmError: { code: "out-of-memory" }, failedPresetId: GEMMA_2B }} onToast={noToast} />);
    expect(alerts()).toEqual([outOfMemory]);
  });

  it("announces an error the model bar shows when the chat column is off screen (narrow screens, another pane)", async () => {
    await mount(<Sidebar studio={{ ...loadFailed, webLlmError: null }} onToast={noToast} chatOnScreen={false} />);
    await rerender(<Sidebar studio={loadFailed} onToast={noToast} chatOnScreen={false} />);
    expect(alerts()).toEqual([outOfMemory]);
    // Still not while the picker shows it in front of everything.
    await unmount();
    await mount(<Sidebar studio={{ ...loadFailed, webLlmError: null, modelPicker: "webgpu" }} onToast={noToast} chatOnScreen={false} />);
    await rerender(<Sidebar studio={{ ...loadFailed, modelPicker: "webgpu" }} onToast={noToast} chatOnScreen={false} />);
    expect(alerts()).toEqual([]);
  });

  it("gives a new error a new box, announced only if the model bar does not show it", async () => {
    await mount(<Sidebar studio={beforeSwitch} onToast={noToast} />);
    await rerender(<Sidebar studio={failedSwitch} onToast={noToast} />);
    expect(alerts()).toEqual([outOfMemory]);

    // The model that stayed loaded loses its GPU: no model is ready, so the bar shows the new error.
    const lost: StudioState = mockStudioState({
      ...mockModelFields({ backendTab: "webgpu", webLlmStatus: "error", lastLoadedPresetId: QWEN_08B }),
      webLlmError: { code: "device-lost" },
      failedPresetId: QWEN_08B,
    });
    await rerender(<Sidebar studio={lost} onToast={noToast} />);
    expect(alerts()).toEqual([]);
    expect(all().some((e) => e.textContent === outOfMemory)).toBe(false);
    expect(errorMessage(t("errors.load.device-lost")).hasAttribute("role")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Nerd Mode: which column announces a load error
// ---------------------------------------------------------------------------

describe("Nerd Mode load error announcement", () => {
  const outOfMemory = t("errors.load.out-of-memory");
  const before: StudioState = { ...loadFailed, webLlmError: null };

  /** The alert's place: the setup column's error box or the chat column's model bar. */
  function alertPlaces(): string[] {
    return all()
      .filter((e) => e.getAttribute("role") === "alert" && e.textContent === outOfMemory)
      .map((e) => (e.closest(".nerd-pane--setup") ? "setup" : e.closest(".ml-bar") ? "model bar" : "elsewhere"));
  }

  const paneButton = (pane: "setup" | "chat" | "inspect"): FakeElement => buttonNamed(t(`nerd.panes.${pane}`));

  it("side by side (wide screens): the chat column's model bar announces it", async () => {
    await mount(<NerdView studio={before} />);
    await rerender(<NerdView studio={loadFailed} />);
    expect(alertPlaces()).toEqual(["model bar"]);
  });

  describe("one pane at a time (narrow screens)", () => {
    beforeEach(() => {
      setUpFakeDom({ media: ["(max-width: 1179.98px)"] });
    });

    it("with Setup picked, the setup column announces it (the hidden bar stays quiet, also once shown)", async () => {
      await mount(<NerdView studio={before} />);
      await click(paneButton("setup"));
      await rerender(<NerdView studio={loadFailed} />);
      expect(alertPlaces()).toEqual(["setup"]);
      expect(all().some((e) => e.closest(".ml-bar") !== null && e.textContent === outOfMemory)).toBe(true);

      await click(paneButton("chat"));
      expect(alertPlaces()).toEqual(["setup"]);
    });

    it("with Chat picked, the model bar announces it and the setup column stays quiet", async () => {
      await mount(<NerdView studio={before} />);
      await rerender(<NerdView studio={loadFailed} />);
      expect(alertPlaces()).toEqual(["model bar"]);
      await click(paneButton("setup"));
      expect(alertPlaces()).toEqual(["model bar"]);
    });
  });
});

// ---------------------------------------------------------------------------
// Setup column: settings import
// ---------------------------------------------------------------------------

describe("setup column settings import", () => {
  const invalid = t("app.config.invalid-json");

  /** Chooses a settings file whose text is `contents` in the import file input. */
  async function importFile(contents: string): Promise<void> {
    const input = all().find((e) => e.localName === "input" && e.getAttribute("accept") === "application/json,.json");
    if (!input) throw new Error("no settings file input");
    await act(async () => {
      input.files = [{ name: "settings.json", text: async () => contents }];
      dispatch(input, "change");
      await tick();
    });
  }

  function status(): FakeElement {
    const found = all().find((e) => e.getAttribute("role") === "status" && e.localName === "p");
    if (!found) throw new Error("no import status region");
    return found;
  }

  it("announces each failed import when it appears, with the raw reason behind Details", async () => {
    const handleImportConfigJson = vi.fn((text: string) =>
      text.startsWith("{") ? ({ ok: true } as const) : ({ ok: false, code: "invalid-json", error: `Unexpected token in ${text}` } as const),
    );
    await mount(<Sidebar studio={mockStudioState({ handleImportConfigJson })} onToast={() => undefined} />);
    // Nothing to say yet: no alert, and the status region is mounted empty (so it is read later).
    expect(alerts()).toEqual([]);
    expect(status().textContent).toBe("");

    await importFile("bad");
    expect(alerts()).toEqual([invalid]);
    expect(all().some((e) => e.localName === "code" && e.textContent === "Unexpected token in bad")).toBe(true);
    const first = errorMessage(invalid);

    // The same failure again is a new box, so it is announced again.
    await importFile("still bad");
    expect(alerts()).toEqual([invalid]);
    expect(errorMessage(invalid)).not.toBe(first);

    // Success replaces the error with a status line in the region that was already there.
    const region = status();
    await importFile("{}");
    expect(alerts()).toEqual([]);
    expect(status()).toBe(region);
    expect(region.textContent).toBe(t("nerd.harness.imported"));
    expect(handleImportConfigJson).toHaveBeenCalledTimes(3);
  });
});

// ---------------------------------------------------------------------------
// Setup column: focus after Unload
// ---------------------------------------------------------------------------

describe("setup column Unload", () => {
  const unloadLabel = t("nerd.model.unload");
  const backLabel = t("nerd.model.backTo", { model: getWebLlmPreset(QWEN_2B)?.shortName ?? QWEN_2B });
  const unloadButton = (): FakeElement => buttonNamed(unloadLabel);
  const changeModel = (): FakeElement => buttonNamed(t("nerd.model.change"));

  /** Changes the mounted column's studio, as the hook would. */
  let setStudio: Dispatch<SetStateAction<StudioState>> = () => undefined;

  /** Whatever else a test renders next to the column, from the same studio. */
  type Beside = (studio: StudioState) => ReactNode;

  /** The setup column on a studio that its handlers change, and `beside` it. */
  function LiveSidebar({ initial, beside }: { initial: StudioState; beside?: Beside }): JSX.Element {
    const [studio, set] = useState(initial);
    setStudio = set;
    return (
      <>
        <Sidebar studio={studio} onToast={() => undefined} />
        {beside?.(studio)}
      </>
    );
  }

  /** The hook's state once it has unloaded the model: no model, nothing to go back to. */
  const unloaded = (prev: StudioState): StudioState => ({
    ...prev,
    ...mockModelFields({ backendTab: "webgpu", lastLoadedPresetId: QWEN_2B }),
    loadProgress: null,
    fallbackPresetId: null,
  });

  /** The hook's state once the GPU device is lost under the model: an error, and "Back to …" that loads it again. */
  const deviceLost = (prev: StudioState): StudioState => ({
    ...prev,
    ...mockModelFields({ backendTab: "webgpu", webLlmStatus: "error", lastLoadedPresetId: QWEN_2B }),
    webLlmError: { code: "device-lost" },
    failedPresetId: QWEN_2B,
    fallbackPresetId: QWEN_2B,
  });

  /**
   * Qwen 3.5 2B loaded. Unload works as the hook's: it first stops a reply running on the model,
   * then unloads it. With `replyRunning`, the reply stops only on `replyStopped()`, and Unload stays
   * on screen until then.
   */
  async function mountLoaded({ replyRunning = false, beside }: { replyRunning?: boolean; beside?: Beside } = {}) {
    let stopReply: () => void = () => undefined;
    const handleUnloadWebLlm = vi.fn<StudioState["handleUnloadWebLlm"]>(async () => {
      await new Promise<void>((resolve) => {
        stopReply = resolve;
        if (!replyRunning) resolve();
      });
      setStudio(unloaded);
    });
    const initial = mockStudioState({ ...mockModelFields({ backendTab: "webgpu", loadedPresetId: QWEN_2B }), handleUnloadWebLlm });
    await mount(<LiveSidebar initial={initial} beside={beside} />);
    return { handleUnloadWebLlm, replyStopped: () => inAct(() => stopReply()) };
  }

  it("hands focus to Change model once the model is unloaded (keyboard)", async () => {
    const { handleUnloadWebLlm } = await mountLoaded();
    await focus(unloadButton());
    await pressKey(null, "Enter");
    expect(handleUnloadWebLlm).toHaveBeenCalledTimes(1);
    expect(hasButton(unloadLabel)).toBe(false);
    // Not <body>: Change model stays in the row Unload left.
    expectFocusOn(changeModel());
  });

  it("hands focus on once: a later update leaves it where the user put it", async () => {
    await mountLoaded();
    await focus(unloadButton());
    await pressKey(null, "Enter");
    expectFocusOn(changeModel());
    // A click on the page puts focus on <body>; then the column updates.
    await inAct(() => changeModel().blur());
    await inAct(() => setStudio((prev) => ({ ...prev, modelAttention: prev.modelAttention + 1 })));
    expectFocusLost();
  });

  it("keeps focus on Unload while a reply on the model stops, then hands it to Change model", async () => {
    const { handleUnloadWebLlm, replyStopped } = await mountLoaded({ replyRunning: true });
    await click(unloadButton());
    expect(handleUnloadWebLlm).toHaveBeenCalledTimes(1);
    expectFocusOn(unloadButton());

    await replyStopped();
    expect(hasButton(unloadLabel)).toBe(false);
    expectFocusOn(changeModel());
  });

  it("leaves focus where the user moved it while the model unloads", async () => {
    const { replyStopped } = await mountLoaded({ replyRunning: true });
    await click(unloadButton());
    const runtime = query(".nerd-segmented__btn");
    await focus(runtime);
    await replyStopped();
    expect(hasButton(unloadLabel)).toBe(false);
    expectFocusOn(runtime);
  });

  it("leaves focus on a control that took it as Unload went away", async () => {
    // Takes focus in the update that unloads the model, as a dialog that opens then would.
    const other = "Somewhere else";
    await mountLoaded({
      beside: (studio) =>
        studio.loadedPresetId === null ? (
          <button type="button" autoFocus>
            {other}
          </button>
        ) : null,
    });
    await focus(unloadButton());
    await pressKey(null, "Enter");
    expect(hasButton(unloadLabel)).toBe(false);
    expectFocusOn(buttonNamed(other));
  });

  it("does not take focus when nothing had it (the model unloaded from elsewhere)", async () => {
    await mountLoaded();
    expectFocusLost();
    await inAct(() => setStudio(unloaded));
    expect(hasButton(unloadLabel)).toBe(false);
    expectFocusLost();
  });

  it("hands focus to Change model, not Back to …, when the GPU loses the model under it", async () => {
    await mountLoaded();
    await focus(unloadButton());
    await inAct(() => setStudio(deviceLost));
    expect(hasButton(unloadLabel)).toBe(false);
    expect(hasButton(backLabel)).toBe(true);
    // A second Enter opens the model picker; it must not load the lost model again.
    expectFocusOn(changeModel());
  });
});

// ---------------------------------------------------------------------------
// Runtime switch
// ---------------------------------------------------------------------------

describe("setup column runtime switch", () => {
  /** Changes the mounted column's studio, as the hook would. */
  let setStudio: Dispatch<SetStateAction<StudioState>> = () => undefined;

  function LiveSidebar({ initial }: { initial: StudioState }): JSX.Element {
    const [studio, set] = useState(initial);
    setStudio = set;
    return <Sidebar studio={studio} onToast={() => undefined} />;
  }

  const runtimeLabels = (): string[] => all().filter((e) => e.matches(".nerd-segmented__btn")).map((e) => e.textContent.trim());
  const backend = (tab: StudioState["backendTab"]) => (prev: StudioState): StudioState => ({ ...prev, ...mockModelFields({ backendTab: tab }) });

  it("starts from a model, in the browser or on a server; Demo shows only while the demo is on", async () => {
    await mount(<LiveSidebar initial={mockStudioState(mockModelFields({ backendTab: "webgpu" }))} />);
    expect(runtimeLabels()).toEqual([t("nerd.backend.webgpu"), t("nerd.backend.openai")]);

    // The demo started from Settings: it shows, last, as the runtime in use.
    await inAct(() => setStudio(backend("demo")));
    expect(runtimeLabels()).toEqual([t("nerd.backend.webgpu"), t("nerd.backend.openai"), t("nerd.backend.demo")]);
    expect(buttonNamed(t("nerd.backend.demo")).getAttribute("aria-pressed")).toBe("true");
  });

  it("hands focus to Change model when Demo goes away with it (the demo ended)", async () => {
    await mount(<LiveSidebar initial={mockStudioState(mockModelFields({ backendTab: "demo" }))} />);
    await focus(buttonNamed(t("nerd.backend.demo")));
    await inAct(() => setStudio(backend("webgpu")));
    expect(hasButton(t("nerd.backend.demo"))).toBe(false);
    expectFocusOn(buttonNamed(t("nerd.model.change")));
  });

  it("leaves focus where the user moved it when the demo ends", async () => {
    await mount(<LiveSidebar initial={mockStudioState(mockModelFields({ backendTab: "demo" }))} />);
    const browser = buttonNamed(t("nerd.backend.webgpu"));
    await focus(browser);
    await inAct(() => setStudio(backend("webgpu")));
    expectFocusOn(browser);
  });
});
