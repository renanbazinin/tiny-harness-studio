/**
 * Focus and announcements of the model and settings UI, rendered with react-dom/client into the fake
 * DOM of test/helpers/fakeDom.ts (the project has no jsdom): where focus goes when a send needs a
 * model while the model bar shows a load error, after "Delete all chats" / "Remove all models"
 * disable their own buttons, and while and after a server connection fails; that a load error is
 * announced (role="alert") only when it appears, not each time a view shows it again; and that a
 * load started while another tab loads a model asks first, in place (Cancel focused, Cancel / Esc
 * give focus back to the button, the question closes by itself when that other load ends, giving
 * focus back without scrolling only when focus went down with it); and where focus lands when the
 * model bar or the launcher stays while its view changes under the focused control (Stop download
 * or Cancel, a load that fails or ends, a warning dismissed, a link or a disclosure that goes):
 * on what replaced it, only when focus went down with the control, once, never on mount.
 */
import { act, StrictMode, useState, type Dispatch, type JSX, type ReactNode, type SetStateAction } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getWebLlmPreset } from "../src/adapters";
import { ModelBar } from "../src/components/model/ModelBar";
import { forgetLargeDownloads, forgetLoadAttempt } from "../src/components/model/modelHooks";
import { ModelLauncher } from "../src/components/model/ModelLauncher";
import { ServerConnectForm } from "../src/components/model/ServerConnectForm";
import { SettingsData } from "../src/components/settings/SettingsModal";
import type { ConnectOpenAiResult } from "../src/hooks/studioLogic";
import type { StudioState } from "../src/hooks/useStudioState";
import { createTranslator } from "../src/i18n";
import type { LoadProgressState } from "../src/state/loadProgress";
import type { ConnectErrorCode, OpenAiUiConfig } from "../src/state/types";
import {
  active,
  all,
  buttonNamed,
  byId,
  click,
  dom,
  expectFocusLost,
  expectFocusOn,
  FakeElement,
  focus,
  hasButton,
  inAct,
  mount,
  pressKey,
  query,
  rerender,
  tick,
  unmount,
  useFakeDom,
} from "./helpers/fakeDom";
import {
  firstVisit,
  GEMMA_2B,
  loadFailed,
  loading,
  mockModelFields,
  mockStudioState,
  noWebGpu,
  QWEN_08B,
  QWEN_2B,
  readyEmpty,
  returnVisit,
} from "./helpers/mockStudioState";

const t = createTranslator("en");

useFakeDom();
beforeEach(() => forgetLoadAttempt());
afterEach(() => forgetLoadAttempt());

function describedByTexts(element: FakeElement): string[] {
  return (element.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter(Boolean)
    .map((id) => byId(id)?.textContent ?? `(missing #${id})`);
}

function alerts(): string[] {
  return all()
    .filter((e) => e.getAttribute("role") === "alert")
    .map((e) => e.textContent);
}

// ---------------------------------------------------------------------------
// Model bar
// ---------------------------------------------------------------------------

describe("model bar", () => {
  const noop = (): void => undefined;

  it("moves focus to the error's first action (Try again) when a send needs a model", async () => {
    await mount(<ModelBar studio={loadFailed} onOpenPicker={noop} />);
    expectFocusOn(dom().doc.body);
    await rerender(<ModelBar studio={{ ...loadFailed, modelAttention: loadFailed.modelAttention + 1 }} onOpenPicker={noop} />);
    expect(active().localName).toBe("button");
    expect(active().textContent).toBe(t("app.error.tryAgain"));
  });

  it("moves focus to the progress while a model loads (never to its Cancel button)", async () => {
    await mount(<ModelBar studio={loading} onOpenPicker={noop} />);
    await rerender(<ModelBar studio={{ ...loading, modelAttention: loading.modelAttention + 1 }} onOpenPicker={noop} />);
    expect(active().getAttribute("role")).toBe("group");
    expect(active().getAttribute("tabindex")).toBe("-1");
  });

  it("announces a load error when it appears, not when a view shows the same error again", async () => {
    const before: StudioState = { ...loadFailed, webLlmError: null };

    await mount(<ModelBar studio={before} onOpenPicker={noop} />);
    expect(alerts()).toEqual([]);
    await rerender(<ModelBar studio={loadFailed} onOpenPicker={noop} />);
    expect(alerts()).toEqual([t("errors.load.out-of-memory")]);
    // Re-renders keep the one alert (nothing new to say).
    await rerender(<ModelBar studio={{ ...loadFailed, modelAttention: 1 }} onOpenPicker={noop} />);
    expect(alerts()).toEqual([t("errors.load.out-of-memory")]);

    // Another chat (a new bar) with the same error: shown quietly.
    await unmount();
    await mount(<ModelBar studio={loadFailed} onOpenPicker={noop} />);
    expect(alerts()).toEqual([]);
    expect(all().some((e) => e.textContent === t("errors.load.out-of-memory"))).toBe(true);
  });

  it("leaves the announcement to the picker when the error appears while it is open", async () => {
    const before: StudioState = { ...loadFailed, webLlmError: null, modelPicker: "webgpu" };
    await mount(<ModelBar studio={before} onOpenPicker={noop} />);
    await rerender(<ModelBar studio={{ ...loadFailed, modelPicker: "webgpu" }} onOpenPicker={noop} />);
    expect(alerts()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Loading while another tab loads a model
// ---------------------------------------------------------------------------


describe("loading while another tab loads a model", () => {
  const qwen2b = getWebLlmPreset(QWEN_2B)?.shortName ?? QWEN_2B;
  const question = t("model.otherTabConfirm", { model: qwen2b });
  const elsewhere = { otherTabLoading: { presetId: QWEN_2B } };

  /** `studio` whose handleLoadWebLlm is a spy. */
  function withSpy(studio: StudioState) {
    const load = vi.fn<StudioState["handleLoadWebLlm"]>(async () => "ready");
    return { studio: { ...studio, handleLoadWebLlm: load }, load };
  }

  const questionShown = (text = question): boolean => all().some((e) => e.localName === "p" && e.textContent === text);

  it("model bar: Start asks first, Cancel focused; Cancel and Esc give focus back to Start", async () => {
    const { studio, load } = withSpy({ ...returnVisit, ...elsewhere });
    await mount(<ModelBar studio={studio} onOpenPicker={() => undefined} />);
    // The line above names the other tab's load.
    expect(all().some((e) => e.textContent === t("model.otherTab", { model: qwen2b }))).toBe(true);

    await click(buttonNamed(t("model.bar.start")));
    expect(load).not.toHaveBeenCalled();
    expect(questionShown()).toBe(true);
    expectFocusOn(buttonNamed(t("common.cancel")));
    // The question stands alone: the line saying the same is gone meanwhile.
    expect(all().some((e) => e.textContent === t("model.otherTab", { model: qwen2b }))).toBe(false);

    await click(buttonNamed(t("common.cancel")));
    expect(questionShown()).toBe(false);
    expectFocusOn(buttonNamed(t("model.bar.start")));

    await click(buttonNamed(t("model.bar.start")));
    await pressKey(active(), "Escape");
    expect(questionShown()).toBe(false);
    expectFocusOn(buttonNamed(t("model.bar.start")));
    expect(load).not.toHaveBeenCalled();
  });

  it("model bar: Load here anyway starts the load as Start would", async () => {
    const { studio, load } = withSpy({ ...returnVisit, ...elsewhere });
    await mount(<ModelBar studio={studio} onOpenPicker={() => undefined} />);
    await click(buttonNamed(t("model.bar.start")));
    await click(buttonNamed(t("model.loadAnyway")));
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith(GEMMA_2B);
    expect(questionShown()).toBe(false);
  });

  it("model bar: with a draft, Load here anyway queues the message and starts the load", async () => {
    const queue = vi.fn<StudioState["queueSendAndLoad"]>(() => "queued");
    const { studio, load } = withSpy({ ...returnVisit, ...elsewhere, inputText: "Hello", queueSendAndLoad: queue });
    await mount(<ModelBar studio={studio} onOpenPicker={() => undefined} />);
    await click(buttonNamed(t("model.bar.startAndSend")));
    expect(queue).not.toHaveBeenCalled();
    await click(buttonNamed(t("model.loadAnyway")));
    expect(queue).toHaveBeenCalledWith(GEMMA_2B);
    expect(load).not.toHaveBeenCalled();
  });

  it("model bar: the question closes when the other tab's load ends, focus back on Start, which then just loads", async () => {
    const { studio, load } = withSpy({ ...returnVisit, ...elsewhere });
    await mount(<ModelBar studio={studio} onOpenPicker={() => undefined} />);
    await click(buttonNamed(t("model.bar.start")));
    expect(questionShown()).toBe(true);

    await rerender(<ModelBar studio={{ ...studio, otherTabLoading: null }} onOpenPicker={() => undefined} />);
    expect(questionShown()).toBe(false);
    expectFocusOn(buttonNamed(t("model.bar.start")));
    await click(buttonNamed(t("model.bar.start")));
    expect(load).toHaveBeenCalledWith(GEMMA_2B);
    expect(questionShown()).toBe(false);
  });

  it("model bar: the question closing by itself leaves focus alone once the user has left it (no jump back to Start)", async () => {
    const { studio } = withSpy({ ...returnVisit, ...elsewhere });
    await mount(<ModelBar studio={studio} onOpenPicker={() => undefined} />);
    await click(buttonNamed(t("model.bar.start")));
    expectFocusOn(buttonNamed(t("common.cancel")));
    // A click on the question's text (nothing focusable there) puts focus on <body>.
    const text = all().find((e) => e.localName === "p" && e.textContent === question);
    if (!text) throw new Error("no question text");
    await click(text);
    expectFocusLost();

    await rerender(<ModelBar studio={{ ...studio, otherTabLoading: null }} onOpenPicker={() => undefined} />);
    expect(questionShown()).toBe(false);
    expectFocusLost();
  });

  it("model bar: focus that went down with the question comes back to Start without scrolling the page", async () => {
    const { studio } = withSpy({ ...returnVisit, ...elsewhere });
    await mount(<ModelBar studio={studio} onOpenPicker={() => undefined} />);
    await click(buttonNamed(t("model.bar.start")));
    const focusCalls = vi.spyOn(FakeElement.prototype, "focus");
    await rerender(<ModelBar studio={{ ...studio, otherTabLoading: null }} onOpenPicker={() => undefined} />);
    const start = buttonNamed(t("model.bar.start"));
    expectFocusOn(start);
    const onStart = focusCalls.mock.contexts.flatMap((element, index) => (element === start ? [focusCalls.mock.calls[index]] : []));
    expect(onStart).toEqual([[{ preventScroll: true }]]);
  });

  it("model bar under StrictMode (refs detached and attached again on mount): the same both ways", async () => {
    const { studio } = withSpy({ ...returnVisit, ...elsewhere });
    const bar = (state: StudioState): JSX.Element => (
      <StrictMode>
        <ModelBar studio={state} onOpenPicker={() => undefined} />
      </StrictMode>
    );
    await mount(bar(studio));
    await click(buttonNamed(t("model.bar.start")));
    expectFocusOn(buttonNamed(t("common.cancel")));
    await rerender(bar({ ...studio, otherTabLoading: null }));
    expectFocusOn(buttonNamed(t("model.bar.start")));

    await rerender(bar(studio));
    await click(buttonNamed(t("model.bar.start")));
    const text = all().find((e) => e.localName === "p" && e.textContent === question);
    if (!text) throw new Error("no question text");
    await click(text);
    await rerender(bar({ ...studio, otherTabLoading: null }));
    expectFocusLost();
  });

  it("load error: Try again's question closes by itself with focus in it: focus back on Try again", async () => {
    const { studio } = withSpy({ ...loadFailed, ...elsewhere });
    await mount(<ModelBar studio={studio} onOpenPicker={() => undefined} />);
    await click(buttonNamed(t("app.error.tryAgain")));
    expectFocusOn(buttonNamed(t("common.cancel")));
    await rerender(<ModelBar studio={{ ...studio, otherTabLoading: null }} onOpenPicker={() => undefined} />);
    expect(questionShown()).toBe(false);
    expectFocusOn(buttonNamed(t("app.error.tryAgain")));
  });

  it("launcher: two questions close together; only the one that had focus gives it back", async () => {
    const { studio } = withSpy({ ...loadFailed, ...elsewhere });
    await mount(<ModelLauncher studio={studio} variant="modal" />);
    const primary = (): FakeElement => query(".ml-primary__button");

    // The error's Try again asks first; then the primary button asks too (focus in its question).
    await click(buttonNamed(t("app.error.tryAgain")));
    expect(hasButton(t("app.error.tryAgain"))).toBe(false);
    await click(primary());
    expect(all().filter((e) => e.matches(".ml-confirm"))).toHaveLength(2);
    expect(active().textContent).toBe(t("common.cancel"));
    expect(active().closest(".ml-primary")).not.toBeNull();

    // The other tab's load ends: both close in one commit.
    await rerender(<ModelLauncher studio={{ ...studio, otherTabLoading: null }} variant="modal" />);
    expect(all().some((e) => e.matches(".ml-confirm"))).toBe(false);
    expectFocusOn(primary());
    expect(hasButton(t("app.error.tryAgain"))).toBe(true);
  });

  it("launcher (hero): a click elsewhere, then the other tab's load ends: focus is not pulled back to the button", async () => {
    const { studio } = withSpy({ ...firstVisit, ...elsewhere });
    await mount(<ModelLauncher studio={studio} variant="hero" />);
    await click(query(".ml-primary__button"));
    expect(questionShown()).toBe(true);
    await click(query(".ml-launcher__title"));
    expectFocusLost();

    await rerender(<ModelLauncher studio={{ ...studio, otherTabLoading: null }} variant="hero" />);
    expect(questionShown()).toBe(false);
    expectFocusLost();
  });

  it("model bar: no question while no other tab loads", async () => {
    const { studio, load } = withSpy(returnVisit);
    await mount(<ModelBar studio={studio} onOpenPicker={() => undefined} />);
    await click(buttonNamed(t("model.bar.start")));
    expect(load).toHaveBeenCalledWith(GEMMA_2B);
    expect(all().some((e) => e.textContent === t("model.loadAnyway"))).toBe(false);
  });

  it("load error: Try again and Back to … ask first (generic when the other model is unnamed); a smaller model does not", async () => {
    const generic = t("model.otherTabConfirmUnknown");
    const picker = vi.fn();
    const { studio, load } = withSpy({ ...loadFailed, otherTabLoading: { presetId: null } });
    await mount(<ModelBar studio={studio} onOpenPicker={picker} />);

    await click(buttonNamed(t("app.error.tryAgain")));
    expect(questionShown(generic)).toBe(true);
    expectFocusOn(buttonNamed(t("common.cancel")));
    await click(buttonNamed(t("common.cancel")));
    expectFocusOn(buttonNamed(t("app.error.tryAgain")));

    const back = t("model.error.backTo", { model: getWebLlmPreset(QWEN_08B)?.shortName ?? QWEN_08B });
    await click(buttonNamed(back));
    expect(questionShown(generic)).toBe(true);
    await pressKey(active(), "Escape");
    expectFocusOn(buttonNamed(back));

    await click(buttonNamed(back));
    await click(buttonNamed(t("model.loadAnyway")));
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith(QWEN_08B);

    await click(buttonNamed(t("model.error.smaller")));
    expect(picker).toHaveBeenCalledTimes(1);
    expect(questionShown(generic)).toBe(false);
  });

  it("launcher: the primary button asks first; Esc gives focus back; Load here anyway starts the highlighted model", async () => {
    const { studio, load } = withSpy({ ...firstVisit, ...elsewhere });
    await mount(<ModelLauncher studio={studio} variant="modal" />);
    const primary = (): FakeElement => {
      const found = all().find((e) => e.localName === "button" && (e.getAttribute("class") ?? "").includes("ml-primary__button"));
      if (!found) throw new Error("no primary button");
      return found;
    };
    const highlighted = all().find((e) => e.getAttribute("role") === "radio" && e.getAttribute("aria-checked") === "true");
    const presetId = highlighted?.getAttribute("data-preset-id");
    expect(presetId).toBeTruthy();

    await click(primary());
    expect(questionShown()).toBe(true);
    expectFocusOn(buttonNamed(t("common.cancel")));
    await pressKey(active(), "Escape");
    expect(questionShown()).toBe(false);
    expectFocusOn(primary());
    expect(load).not.toHaveBeenCalled();

    await click(primary());
    await click(buttonNamed(t("model.loadAnyway")));
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith(presetId);
  });

  it("launcher on a metered connection: the other tab first, then the download; and when a tab starts loading meanwhile", async () => {
    vi.stubGlobal("navigator", { connection: { saveData: true } });
    const { studio, load } = withSpy({ ...firstVisit, ...elsewhere });
    await mount(<ModelLauncher studio={studio} variant="modal" />);
    const primary = (): FakeElement => {
      const found = all().find((e) => e.localName === "button" && (e.getAttribute("class") ?? "").includes("ml-primary__button"));
      if (!found) throw new Error("no primary button");
      return found;
    };
    const downloadAsked = (): boolean => all().some((e) => e.localName === "button" && e.textContent === t("common.download"));

    // Two questions in turn, each with Cancel focused.
    await click(primary());
    expect(questionShown()).toBe(true);
    await click(buttonNamed(t("model.loadAnyway")));
    expect(questionShown()).toBe(false);
    expect(downloadAsked()).toBe(true);
    expectFocusOn(buttonNamed(t("common.cancel")));
    await click(buttonNamed(t("common.cancel")));
    expectFocusOn(primary());
    expect(load).not.toHaveBeenCalled();

    // The other tab's load ends: only the download question; then another tab starts one while it is open.
    await rerender(<ModelLauncher studio={{ ...studio, otherTabLoading: null }} variant="modal" />);
    await click(primary());
    expect(questionShown()).toBe(false);
    expect(downloadAsked()).toBe(true);
    await rerender(<ModelLauncher studio={studio} variant="modal" />);
    await click(buttonNamed(t("common.download")));
    expect(load).not.toHaveBeenCalled();
    expect(questionShown()).toBe(true);
    expectFocusOn(buttonNamed(t("common.cancel")));
    await click(buttonNamed(t("model.loadAnyway")));
    expect(load).toHaveBeenCalledTimes(1);
    expect(downloadAsked()).toBe(false);
  });

  it("launcher: Continue with … asks first; Cancel gives focus back to its Start", async () => {
    const { studio, load } = withSpy({ ...returnVisit, ...elsewhere });
    await mount(<ModelLauncher studio={studio} variant="hero" />);
    await click(buttonNamed(t("model.bar.start")));
    expect(questionShown()).toBe(true);
    expectFocusOn(buttonNamed(t("common.cancel")));
    await click(buttonNamed(t("common.cancel")));
    expectFocusOn(buttonNamed(t("model.bar.start")));

    await click(buttonNamed(t("model.bar.start")));
    await click(buttonNamed(t("model.loadAnyway")));
    expect(load).toHaveBeenCalledWith(GEMMA_2B);
  });
});

// ---------------------------------------------------------------------------
// The view changes under the focused control while the bar or the launcher stays
// ---------------------------------------------------------------------------

let setLiveStudio: Dispatch<SetStateAction<StudioState>> = () => undefined;

/** `render(studio)` over a studio that its handlers (and `updateStudio`) change, as the hook's do. */
function Live({ initial, render }: { initial: StudioState; render: (studio: StudioState) => ReactNode }): JSX.Element {
  const [studio, set] = useState(initial);
  setLiveStudio = set;
  return <>{render(studio)}</>;
}

function patch(change: Partial<StudioState>): void {
  setLiveStudio((prev) => ({ ...prev, ...change }));
}

/** Change the live studio as the hook would (a load fails or ends meanwhile), inside act. */
async function updateStudio(change: Partial<StudioState>): Promise<void> {
  await act(async () => patch(change));
}

const QWEN3_4B = "Qwen3-4B-q4f16_1-MLC";

/** Qwen 3 4B (no longer listed: Qwen 3.5 4B took its place), downloaded and loaded last time. */
const retiredStored: StudioState = {
  ...firstVisit,
  ...mockModelFields({ backendTab: "webgpu", lastLoadedPresetId: QWEN3_4B }),
  cachedModels: { ...firstVisit.cachedModels, [QWEN3_4B]: { cached: true, bytes: 2158 * 1024 * 1024, totalBytes: 2158 * 1024 * 1024 } },
};

/** Gemma 2 2B downloading (as in `loading`). */
const downloadingGemma: Partial<StudioState> = {
  ...mockModelFields({ backendTab: "webgpu", loadingPresetId: GEMMA_2B, lastLoadedPresetId: GEMMA_2B }),
  loadProgress: loading.loadProgress,
  loadStartedAt: loading.loadStartedAt,
};

/** The same load past its download, the weights going into GPU memory ("Stop download" is Cancel then). */
function intoGpu(): LoadProgressState {
  const progress = loading.loadProgress;
  if (!progress) throw new Error("no progress in `loading`");
  return { ...progress, phase: "load-cache" };
}

/** Nothing loads any more (the hook's handleCancelLoad); "Continue with …" when that model is downloaded. */
function stopped(lastLoadedPresetId: string | null): Partial<StudioState> {
  return { ...mockModelFields({ backendTab: "webgpu", lastLoadedPresetId }), loadProgress: null, loadStartedAt: null };
}

/** The load ran out of GPU memory (as in `loadFailed`): Try again, Back to Qwen 3.5 0.8B, Try a smaller model. */
const failed: Partial<StudioState> = {
  ...mockModelFields({ backendTab: "webgpu", webLlmStatus: "error", lastLoadedPresetId: QWEN_08B }),
  loadProgress: null,
  loadStartedAt: null,
  webLlmError: loadFailed.webLlmError,
  failedPresetId: loadFailed.failedPresetId,
  fallbackPresetId: loadFailed.fallbackPresetId,
  cachedModels: loadFailed.cachedModels,
};

const spyOnFocus = () => vi.spyOn(FakeElement.prototype, "focus");

/** The arguments of each focus() call `spy` saw on `element`. */
function focusCallsOn(spy: ReturnType<typeof spyOnFocus>, element: FakeElement): unknown[] {
  return spy.mock.contexts.flatMap((context, index) => (context === element ? [spy.mock.calls[index]] : []));
}

describe("model bar: the view changes under the focused control", () => {
  const noop = (): void => undefined;
  const mountBar = (initial: StudioState, onFocusLost?: () => void): Promise<void> =>
    mount(<Live initial={initial} render={(studio) => <ModelBar studio={studio} onOpenPicker={noop} onFocusLost={onFocusLost} />} />);
  const kind = (): string | null => query(".ml-bar").getAttribute("data-kind");
  const region = (): FakeElement => query(".ml-bar .ml-progress");
  const cancel = (): FakeElement => query(".ml-bar .ml-progress__cancel");
  const another = (): FakeElement => query(".ml-bar .ml-bar__another");

  it("Stop download → Continue with …: focus on Choose another (not on Start, where Enter would load it again), once", async () => {
    const onFocusLost = vi.fn();
    await mountBar({ ...returnVisit, ...downloadingGemma, handleCancelLoad: () => patch(stopped(GEMMA_2B)) }, onFocusLost);
    expectFocusLost();
    await focus(cancel());
    expect(cancel().textContent).toBe(t("model.progress.stopDownload"));
    const spy = spyOnFocus();
    await pressKey(null, "Enter");
    expect(kind()).toBe("continue");
    expectFocusOn(another());
    // Without scrolling the page: the button is where the progress was.
    expect(focusCallsOn(spy, another())).toEqual([[{ preventScroll: true }]]);
    expect(onFocusLost).not.toHaveBeenCalled();
  });

  it("Cancel → No model loaded: focus on Choose model", async () => {
    await mountBar({ ...firstVisit, ...downloadingGemma, loadProgress: intoGpu(), handleCancelLoad: () => patch(stopped(null)) });
    await focus(cancel());
    expect(cancel().textContent).toBe(t("common.cancel"));
    await pressKey(null, "Enter");
    expect(kind()).toBe("choose");
    expectFocusOn(buttonNamed(t("model.choose")));
  });

  it("Start (keyboard): focus follows the load to the progress, once; Stop download then hands it to Choose another", async () => {
    const handleLoadWebLlm = vi.fn<StudioState["handleLoadWebLlm"]>(() => {
      patch(downloadingGemma);
      return new Promise(() => undefined);
    });
    await mountBar({ ...returnVisit, handleLoadWebLlm, handleCancelLoad: () => patch(stopped(GEMMA_2B)) });
    await focus(buttonNamed(t("model.bar.start")));
    const spy = spyOnFocus();
    await pressKey(null, "Enter");
    expect(handleLoadWebLlm).toHaveBeenCalledWith(GEMMA_2B);
    expectFocusOn(region());
    expect(focusCallsOn(spy, region())).toHaveLength(1);

    await focus(cancel());
    await pressKey(null, "Enter");
    expect(kind()).toBe("continue");
    expectFocusOn(another());
  });

  it.each([
    { on: "the progress", target: () => region() },
    { on: "Stop download", target: () => cancel() },
  ])("the load fails with focus on $on: focus on the error's first action (Try again)", async ({ target }) => {
    await mountBar({ ...returnVisit, ...downloadingGemma });
    await focus(target());
    await updateStudio(failed);
    expect(kind()).toBe("error");
    expectFocusOn(buttonNamed(t("app.error.tryAgain")));
  });

  it("an error with nothing to press (WebGPU cannot run the build): the host places focus, once", async () => {
    const onFocusLost = vi.fn();
    await mountBar({ ...returnVisit, ...downloadingGemma }, onFocusLost);
    await focus(cancel());
    await updateStudio({ ...failed, webLlmError: { code: "shader-f16-unsupported" }, fallbackPresetId: null });
    expect(kind()).toBe("error");
    expect(all().some((e) => e.localName === "button")).toBe(false);
    expect(onFocusLost).toHaveBeenCalledTimes(1);
    await updateStudio({ toasts: [] });
    expect(onFocusLost).toHaveBeenCalledTimes(1);
  });

  it.each([
    { view: "Continue with … (focus on Choose another)", initial: returnVisit, target: () => another() },
    { view: "No model loaded (focus on Choose model)", initial: firstVisit, target: () => buttonNamed(t("model.choose")) },
    { view: "a failed load (focus on Try again)", initial: loadFailed, target: () => buttonNamed(t("app.error.tryAgain")) },
  ])("a load starts elsewhere under $view: focus on the progress", async ({ initial, target }) => {
    await mountBar(initial);
    await focus(target());
    await updateStudio({ ...downloadingGemma, webLlmError: null });
    expect(kind()).toBe("loading");
    expectFocusOn(region());
  });

  it("Start's question (another tab loads) goes as a load starts here meanwhile: focus on the progress, not on <body>", async () => {
    await mountBar({ ...returnVisit, otherTabLoading: { presetId: QWEN_2B } });
    await click(buttonNamed(t("model.bar.start")));
    expectFocusOn(buttonNamed(t("common.cancel")));
    await updateStudio(downloadingGemma);
    expect(all().some((e) => e.matches(".ml-confirm"))).toBe(false);
    expectFocusOn(region());
  });

  it("goes away with focus in it as the picker it opened closes: the host is asked once", async () => {
    const onFocusLost = vi.fn();
    await mount(
      <Live
        initial={returnVisit}
        render={(studio) => <ModelBar studio={studio} onOpenPicker={() => patch({ modelPicker: "webgpu" })} onFocusLost={onFocusLost} />}
      />,
    );
    await focus(another());
    await pressKey(null, "Enter");
    // No picker is rendered here: focus stays on the button. Then the picker closes and the bar goes
    // (the demo, started from Settings, has none).
    await updateStudio({ ...mockModelFields({ backendTab: "demo" }), modelPicker: null });
    expect(all().some((e) => e.matches(".ml-bar"))).toBe(false);
    expect(onFocusLost).toHaveBeenCalledTimes(1);
  });

  it("leaves focus where it is when it was not in the bar", async () => {
    await mount(
      <Live
        initial={{ ...returnVisit, ...downloadingGemma }}
        render={(studio) => (
          <>
            <button type="button">Elsewhere</button>
            <ModelBar studio={studio} onOpenPicker={noop} />
          </>
        )}
      />,
    );
    await focus(buttonNamed("Elsewhere"));
    await updateStudio(failed);
    expect(kind()).toBe("error");
    expectFocusOn(buttonNamed("Elsewhere"));
  });

  it("does not take focus once it has left the bar, even if nothing has it now", async () => {
    await mountBar({ ...returnVisit, ...downloadingGemma });
    await focus(cancel());
    // A click on the conversation's text, say: focus on <body>.
    await inAct(() => cancel().blur());
    expectFocusLost();
    await updateStudio(failed);
    expectFocusLost();
  });

  it("moves focus once: a later change leaves it where the user put it", async () => {
    await mountBar({ ...returnVisit, ...downloadingGemma, handleCancelLoad: () => patch(stopped(GEMMA_2B)) });
    await focus(cancel());
    await pressKey(null, "Enter");
    expectFocusOn(another());
    await inAct(() => another().blur());
    await updateStudio({ toasts: [] });
    expectFocusLost();
  });

  it("under StrictMode (refs detached and attached again on mount): nothing on mount, the same landing", async () => {
    await mount(
      <StrictMode>
        <Live initial={{ ...returnVisit, ...downloadingGemma }} render={(studio) => <ModelBar studio={studio} onOpenPicker={noop} />} />
      </StrictMode>,
    );
    expectFocusLost();
    await focus(region());
    await updateStudio(failed);
    expectFocusOn(buttonNamed(t("app.error.tryAgain")));
  });
});

describe("launcher: the view changes under the focused control", () => {
  const mountLauncher = (initial: StudioState, variant: "hero" | "modal"): Promise<void> =>
    mount(<Live initial={initial} render={(studio) => <ModelLauncher studio={studio} variant={variant} />} />);
  const region = (): FakeElement => query(".ml-progress");
  /** The progress's Stop download / Cancel. */
  const cancel = (): FakeElement => query(".ml-progress .ml-actions .ml-btn");
  const progressShown = (): boolean => all().some((e) => e.matches(".ml-progress"));
  const cardsShown = (): boolean => all().some((e) => e.matches(".ml-chooser"));
  /** The highlighted model card (the checked radio). */
  const highlighted = (): FakeElement => query('[role="radio"][aria-checked="true"]');

  it("hero: Download & start moves focus to the progress, once (the cards fold away with the button)", async () => {
    const handleLoadWebLlm = vi.fn<StudioState["handleLoadWebLlm"]>((presetId) => {
      patch({ ...downloadingGemma, ...mockModelFields({ backendTab: "webgpu", loadingPresetId: presetId, lastLoadedPresetId: presetId }) });
      return new Promise(() => undefined);
    });
    await mountLauncher({ ...firstVisit, handleLoadWebLlm }, "hero");
    expectFocusLost();
    await focus(query(".ml-primary__button"));
    const spy = spyOnFocus();
    await pressKey(null, "Enter");
    expect(handleLoadWebLlm).toHaveBeenCalledTimes(1);
    expect(cardsShown()).toBe(false);
    expectFocusOn(region());
    expect(focusCallsOn(spy, region())).toHaveLength(1);
  });

  it("hero: Stop download → the cards come back: focus on the highlighted card, not on the button that starts it again", async () => {
    await mountLauncher({ ...firstVisit, ...downloadingGemma, handleCancelLoad: () => patch(stopped(null)) }, "hero");
    expect(cardsShown()).toBe(false);
    await focus(cancel());
    expect(cancel().textContent).toBe(t("model.progress.stopDownload"));
    await pressKey(null, "Enter");
    expect(progressShown()).toBe(false);
    expect(cardsShown()).toBe(true);
    expectFocusOn(highlighted());
  });

  it("hero: Cancel → Continue with …: focus on Choose another model, not on Start", async () => {
    await mountLauncher({ ...returnVisit, ...downloadingGemma, loadProgress: intoGpu(), handleCancelLoad: () => patch(stopped(GEMMA_2B)) }, "hero");
    await focus(cancel());
    expect(cancel().textContent).toBe(t("common.cancel"));
    await pressKey(null, "Enter");
    expect(hasButton(t("model.bar.start"))).toBe(true);
    expectFocusOn(buttonNamed(t("model.chooseAnother")));
  });

  it("picker: Stop download → focus on the highlighted card", async () => {
    await mountLauncher({ ...firstVisit, ...downloadingGemma, handleCancelLoad: () => patch(stopped(null)) }, "modal");
    await focus(cancel());
    await pressKey(null, "Enter");
    expect(progressShown()).toBe(false);
    expectFocusOn(highlighted());
  });

  it.each(["hero", "modal"] as const)("%s: the load fails with focus on the progress: focus on Try again", async (variant) => {
    await mountLauncher({ ...firstVisit, ...downloadingGemma }, variant);
    await focus(region());
    await updateStudio(failed);
    expect(progressShown()).toBe(false);
    expectFocusOn(buttonNamed(t("app.error.tryAgain")));
  });

  it("hero: the load fails with focus on Choose another model (the cards come back): focus on Try again", async () => {
    await mountLauncher({ ...firstVisit, ...downloadingGemma }, "hero");
    await focus(buttonNamed(t("model.chooseAnother")));
    await updateStudio(failed);
    expect(hasButton(t("model.chooseAnother"))).toBe(false);
    expectFocusOn(buttonNamed(t("app.error.tryAgain")));
  });

  it("picker: a retired model's focused card leaves the list (removed elsewhere): focus on the card now highlighted", async () => {
    await mountLauncher(retiredStored, "modal");
    expect(highlighted().getAttribute("data-preset-id")).toBe(QWEN3_4B);
    await focus(highlighted());
    await updateStudio({ cachedModels: firstVisit.cachedModels });
    expect(all().some((e) => e.getAttribute("data-preset-id") === QWEN3_4B)).toBe(false);
    expect(highlighted().getAttribute("data-preset-id")).toBe(GEMMA_2B);
    expectFocusOn(highlighted());
  });

  it("picker on a metered connection: the download question closes when its model leaves the list; nothing else loads", async () => {
    vi.stubGlobal("navigator", { connection: { saveData: true } });
    forgetLargeDownloads();
    const handleLoadWebLlm = vi.fn<StudioState["handleLoadWebLlm"]>(() => new Promise(() => undefined));
    const partly = { cached: false, partialBytes: 300 * 1024 * 1024, totalBytes: 2158 * 1024 * 1024 };
    await mountLauncher(
      { ...retiredStored, cachedModels: { ...firstVisit.cachedModels, [QWEN3_4B]: partly }, handleLoadWebLlm },
      "modal",
    );
    const downloadAsked = (): boolean => all().some((e) => e.localName === "button" && e.textContent === t("common.download"));
    await click(query(".ml-primary__button"));
    expect(downloadAsked()).toBe(true);
    expectFocusOn(buttonNamed(t("common.cancel")));
    await updateStudio({ cachedModels: firstVisit.cachedModels });
    expect(downloadAsked()).toBe(false);
    expect(highlighted().getAttribute("data-preset-id")).toBe(GEMMA_2B);
    expectFocusOn(highlighted());
    expect(handleLoadWebLlm).not.toHaveBeenCalled();
  });

  it("picker: a load started elsewhere ends with focus on its progress: focus on the card of the model now in use", async () => {
    await mountLauncher({ ...firstVisit, ...downloadingGemma }, "modal");
    await focus(cancel());
    await updateStudio({
      ...mockModelFields({ backendTab: "webgpu", loadedPresetId: GEMMA_2B }),
      loadProgress: readyEmpty.loadProgress,
      loadStartedAt: readyEmpty.loadStartedAt,
      cachedModels: readyEmpty.cachedModels,
    });
    expect(progressShown()).toBe(false);
    expect(highlighted().getAttribute("data-preset-id")).toBe(GEMMA_2B);
    expectFocusOn(highlighted());
  });

  it("the crash warning's Close: focus on the highlighted card", async () => {
    await mountLauncher(
      {
        ...firstVisit,
        lastLoadCrashed: true,
        lastLoadCrashedPresetId: QWEN_2B,
        clearLastLoadCrashed: () => patch({ lastLoadCrashed: false, lastLoadCrashedPresetId: null }),
      },
      "hero",
    );
    await focus(buttonNamed(t("common.close")));
    await pressKey(null, "Enter");
    expect(hasButton(t("common.close"))).toBe(false);
    expectFocusOn(highlighted());
  });

  it("hero: the cards fold away under focus (the last model turns out downloaded): focus on Choose another model", async () => {
    // The cache probe has not found the downloaded model yet: no "Continue with …", the cards show.
    await mountLauncher({ ...returnVisit, cachedModels: firstVisit.cachedModels }, "hero");
    expect(cardsShown()).toBe(true);
    await focus(highlighted());
    await updateStudio({ cachedModels: returnVisit.cachedModels });
    expect(cardsShown()).toBe(false);
    expect(hasButton(t("model.bar.start"))).toBe(true);
    expectFocusOn(buttonNamed(t("model.chooseAnother")));
  });

  it("hero: a load starts meanwhile (the last model, by itself) with focus on Continue's Start: focus on the progress", async () => {
    await mountLauncher(returnVisit, "hero");
    await focus(buttonNamed(t("model.bar.start")));
    await updateStudio(downloadingGemma);
    expect(hasButton(t("model.bar.start"))).toBe(false);
    expectFocusOn(region());
  });

  it("hero: Continue's question (another tab loads) goes with its row as a load starts meanwhile: focus on the progress", async () => {
    await mountLauncher({ ...returnVisit, otherTabLoading: { presetId: QWEN_2B } }, "hero");
    await click(buttonNamed(t("model.bar.start")));
    expectFocusOn(buttonNamed(t("common.cancel")));
    await updateStudio(downloadingGemma);
    expect(all().some((e) => e.matches(".ml-confirm"))).toBe(false);
    expectFocusOn(region());
  });

  it("picker: a load starts meanwhile with focus on the error's Try again: focus on the progress", async () => {
    await mountLauncher({ ...firstVisit, ...failed }, "modal");
    await focus(buttonNamed(t("app.error.tryAgain")));
    await updateStudio({ ...downloadingGemma, webLlmError: null });
    expect(hasButton(t("app.error.tryAgain"))).toBe(false);
    expectFocusOn(region());
  });

  it("no WebGPU (no cards): the crash warning's Close: focus on the first control left", async () => {
    await mountLauncher(
      { ...noWebGpu, lastLoadCrashed: true, clearLastLoadCrashed: () => patch({ lastLoadCrashed: false, lastLoadCrashedPresetId: null }) },
      "hero",
    );
    await focus(buttonNamed(t("common.close")));
    await pressKey(null, "Enter");
    expect(hasButton(t("common.close"))).toBe(false);
    // The no-WebGPU warning's Details, before the server form's text boxes.
    expect(active().localName).toBe("summary");
    expect(active().textContent).toBe(t("common.details"));
  });

  it("leaves focus where it is when it was not in the launcher", async () => {
    await mount(
      <Live
        initial={{ ...firstVisit, ...downloadingGemma }}
        render={(studio) => (
          <>
            <button type="button">Elsewhere</button>
            <ModelLauncher studio={studio} variant="modal" />
          </>
        )}
      />,
    );
    await focus(buttonNamed("Elsewhere"));
    await updateStudio(failed);
    expect(progressShown()).toBe(false);
    expectFocusOn(buttonNamed("Elsewhere"));
  });

  it("does not take focus once it has left the launcher, even if nothing has it now", async () => {
    await mountLauncher({ ...firstVisit, ...downloadingGemma }, "modal");
    await focus(cancel());
    await inAct(() => cancel().blur());
    await updateStudio(failed);
    expectFocusLost();
  });

  it("moves focus once: a later change leaves it where the user put it", async () => {
    await mountLauncher({ ...firstVisit, ...downloadingGemma, handleCancelLoad: () => patch(stopped(null)) }, "modal");
    await focus(cancel());
    await pressKey(null, "Enter");
    expectFocusOn(highlighted());
    await inAct(() => highlighted().blur());
    await updateStudio({ toasts: [] });
    expectFocusLost();
  });

  it("under StrictMode (refs detached and attached again on mount): nothing on mount, the same landing", async () => {
    await mount(
      <StrictMode>
        <Live
          initial={{ ...firstVisit, ...downloadingGemma, handleCancelLoad: () => patch(stopped(null)) }}
          render={(studio) => <ModelLauncher studio={studio} variant="modal" />}
        />
      </StrictMode>,
    );
    expectFocusLost();
    await focus(cancel());
    await pressKey(null, "Enter");
    expectFocusOn(highlighted());
  });
});

// ---------------------------------------------------------------------------
// Settings › Data
// ---------------------------------------------------------------------------

describe("settings data", () => {
  /** SettingsData over a studio whose delete actions really empty the lists. */
  function DataHarness({ initial }: { initial: StudioState }): JSX.Element {
    const [studio, setStudio] = useState(initial);
    const live: StudioState = {
      ...studio,
      deleteAllConversations: () => setStudio((prev) => ({ ...prev, conversations: [] })),
      deleteAllCachedModels: async () => {
        setStudio((prev) => ({ ...prev, cachedModels: firstVisit.cachedModels }));
        return { ok: true };
      },
    };
    return <SettingsData studio={live} />;
  }

  it("after deleting every chat, focus lands on the row's title, not on <body>", async () => {
    await mount(<DataHarness initial={returnVisit} />);
    await click(buttonNamed(t("common.delete")));
    // The confirmation opens with Cancel focused (the safe default).
    expect(active().textContent).toBe(t("common.cancel"));
    await click(buttonNamed(t("settings.data.deleteChatsAction")));

    const trigger = buttonNamed(t("common.delete"));
    expect(trigger.hasAttribute("disabled")).toBe(true);
    expect(active().localName).toBe("h3");
    expect(active().textContent).toBe(t("settings.data.deleteChats"));
    expect(all().find((e) => e.getAttribute("role") === "status")?.textContent).toBe(t("settings.data.chatsDeleted"));
  });

  it("returns focus to the trigger after Cancel, and to the title once every model is removed", async () => {
    await mount(<DataHarness initial={returnVisit} />);
    await click(buttonNamed(t("common.remove")));
    await click(buttonNamed(t("common.cancel")));
    expectFocusOn(buttonNamed(t("common.remove")));

    await click(buttonNamed(t("common.remove")));
    await click(buttonNamed(t("settings.data.removeModelsAction")));
    expect(buttonNamed(t("common.remove")).hasAttribute("disabled")).toBe(true);
    expect(active().textContent).toBe(t("settings.data.removeModels"));
  });
});

// ---------------------------------------------------------------------------
// Server connection
// ---------------------------------------------------------------------------

describe("server connect form", () => {
  const custom: OpenAiUiConfig = { presetId: "custom", baseUrl: "http://localhost:9999/v1", model: "", apiKey: "" };

  /** A form whose connection attempt waits until `settle` is called. */
  async function setup() {
    let resolve: (result: ConnectOpenAiResult) => void = () => undefined;
    const connect = vi.fn(
      () =>
        new Promise<ConnectOpenAiResult>((done) => {
          resolve = done;
        }),
    );
    const studio = mockStudioState({
      ...mockModelFields({ backendTab: "openai", openAiConfig: custom }),
      openAiStatus: "unknown",
      connectOpenAi: connect,
    });
    await mount(<ServerConnectForm studio={studio} />);
    const settle = async (code: ConnectErrorCode): Promise<void> => {
      await act(async () => {
        resolve({ ok: false, error: { code } });
        await tick();
      });
    };
    return { settle, connect };
  }

  const submit = (): FakeElement => {
    const found = all().find((e) => e.localName === "button" && e.getAttribute("type") === "submit");
    if (!found) throw new Error("no submit button");
    return found;
  };
  const input = (type: string): FakeElement => {
    const found = all().find((e) => e.localName === "input" && e.type === type);
    if (!found) throw new Error(`no ${type} input`);
    return found;
  };

  it("keeps focus on Connect while connecting (aria-disabled, one attempt at a time)", async () => {
    const { connect } = await setup();
    await click(submit());
    expect(connect).toHaveBeenCalledTimes(1);
    expect(submit().getAttribute("aria-disabled")).toBe("true");
    expect(submit().hasAttribute("disabled")).toBe(false);
    expectFocusOn(submit());
    await click(submit());
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it("a wrong address: focus moves to the address, which is marked invalid and described by the error", async () => {
    const { settle } = await setup();
    await click(submit());
    await settle("not-found");
    const url = input("url");
    expectFocusOn(url);
    expect(url.getAttribute("aria-invalid")).toBe("true");
    expect(describedByTexts(url)[0]).toBe(t("errors.connect.not-found"));
    expect(describedByTexts(url)).toHaveLength(2);
    expect(submit().hasAttribute("aria-disabled")).toBe(false);
    expect(input("password").hasAttribute("aria-invalid")).toBe(false);
  });

  it("a refused key: focus moves to the key, described by the error and the key note", async () => {
    const { settle } = await setup();
    await click(submit());
    await settle("unauthorized");
    const key = input("password");
    expectFocusOn(key);
    expect(key.getAttribute("aria-invalid")).toBe("true");
    expect(describedByTexts(key)).toEqual([t("errors.connect.unauthorized"), t("model.server.keyNote")]);
    expect(input("url").hasAttribute("aria-invalid")).toBe(false);
  });

  it("a server that cannot be reached: focus stays on Connect and the alert explains", async () => {
    const { settle } = await setup();
    await click(submit());
    await settle("unreachable");
    expectFocusOn(submit());
    expect(all().some((e) => e.hasAttribute("aria-invalid"))).toBe(false);
    const alert = all().find((e) => e.getAttribute("role") === "alert");
    expect(alert?.textContent).toContain(t("errors.connect.unreachable"));
  });
});
