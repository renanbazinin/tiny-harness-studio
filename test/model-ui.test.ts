import { afterEach, describe, expect, it } from "vitest";
import {
  FEATURED_WEBLLM_PRESETS,
  VISIBLE_WEBLLM_PRESETS,
  WEBLLM_PRESETS,
  fitForVramMB,
  getWebLlmPreset,
  type CachedModelInfo,
  type WebGpuSupport,
  type WebLlmPreset,
} from "../src/adapters";
import {
  confirmLargeDownloads,
  forgetLoadAttempt,
  largeDownloadConfirmed,
  recallLoadAttempt,
  rememberLoadAttempt,
} from "../src/components/model/modelHooks";
import {
  CONTEXT_TOKEN_OPTIONS,
  LARGE_DOWNLOAD_MB,
  actionDownloadMB,
  barStartLabelKey,
  cardIdFor,
  connectErrorField,
  connectHints,
  continuePresetId,
  crashRulesOut,
  crashedPresetId,
  defaultSelectedPresetId,
  downloadedModels,
  effectiveVramMB,
  errorAllowsRetry,
  errorSuggestsSmaller,
  failedPresetIdFor,
  gpuState,
  isLocalHostname,
  isLocalServerUrl,
  isMeteredConnection,
  isRetiredPreset,
  isSelectable,
  latestFailedToastModel,
  launcherView,
  lightestPresetId,
  listedPresets,
  matchServerModel,
  modelBarView,
  needsDownloadConfirm,
  needsParallelLoadConfirm,
  ollamaCommands,
  otherTabModelName,
  presetFit,
  presetName,
  presetSize,
  primaryActionFor,
  primaryActionLabelKey,
  remainingMB,
  serverHost,
  smallerPresetId,
  startsNewLoad,
  totalDownloadedBytes,
  usesF32Build,
  withCurrentOption,
  type ModelChoiceInput,
  type PrimaryAction,
  type SelectionInput,
} from "../src/components/model/modelUi";
import { SUPPORTED_LOCALES, createTranslator, type MessageKey } from "../src/i18n";
import { model as modelMessages } from "../src/i18n/messages/model";
import { settings as settingsMessages } from "../src/i18n/messages/settings";
import { GEMMA_2B, QWEN_08B, QWEN_2B } from "./helpers/mockStudioState";

const MIB = 1024 * 1024;
const GEMMA3_1B = "gemma3-1b-it-q4f16_1-MLC";
const LLAMA_3B = "Llama-3.2-3B-Instruct-q4f16_1-MLC";

const F16: WebGpuSupport = { supported: true, hasShaderF16: true };
const NO_F16: WebGpuSupport = { supported: true, hasShaderF16: false };
const NO_WEBGPU: WebGpuSupport = { supported: false, reason: "navigator.gpu is not available" };

function preset(id: string): WebLlmPreset {
  const found = getWebLlmPreset(id);
  if (!found) throw new Error(`no preset ${id}`);
  return found;
}

function cache(entries: Record<string, CachedModelInfo> = {}): Record<string, CachedModelInfo> {
  const out: Record<string, CachedModelInfo> = {};
  for (const p of WEBLLM_PRESETS) out[p.id] = entries[p.id] ?? { cached: false };
  return out;
}

const downloaded = (id: string): CachedModelInfo => ({ cached: true, bytes: preset(id).downloadMB * MIB, totalBytes: preset(id).downloadMB * MIB });

function choice(overrides: Partial<ModelChoiceInput> = {}): ModelChoiceInput {
  return { support: F16, cachedModels: cache(), loadedPresetId: null, loadingPresetId: null, backendTab: "webgpu", ...overrides };
}

function selection(overrides: Partial<SelectionInput> = {}): SelectionInput {
  return {
    support: F16,
    cachedModels: cache(),
    recommendedPresetId: GEMMA_2B,
    lastLoadedPresetId: null,
    loadedPresetId: null,
    loadingPresetId: null,
    lastLoadCrashed: false,
    errorCode: null,
    failedPresetId: null,
    ...overrides,
  };
}

afterEach(() => {
  forgetLoadAttempt();
});

describe("per-preset copy", () => {
  it("has a role line for every listed preset and labels for every feature and fit, in every locale", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const t = createTranslator(locale);
      for (const p of VISIBLE_WEBLLM_PRESETS) {
        expect(t.has(`model.role.${p.id}`), `${locale} model.role.${p.id}`).toBe(true);
        expect(t(`model.fit.${p.fit}`)).not.toMatch(/^model\./);
        for (const feature of p.features) expect(t(`model.feature.${feature}`)).not.toMatch(/^model\./);
      }
    }
  });

  it("lists exactly the three featured picks first and never a hidden build", () => {
    expect(FEATURED_WEBLLM_PRESETS.map((p) => p.id)).toEqual([GEMMA_2B, QWEN_2B, GEMMA3_1B]);
    expect(VISIBLE_WEBLLM_PRESETS.some((p) => p.hidden)).toBe(false);
    // A hidden FP32 build of a listed preset (none is in the catalog today) never has a card.
    const hiddenBuild = { ...preset(QWEN_2B), id: "Qwen3.5-2B-q4f32_1-MLC", hidden: true };
    expect(isSelectable(hiddenBuild, F16)).toBe(false);
  });
});

describe("GPU and fit", () => {
  it("reads the WebGPU probe", () => {
    expect(gpuState(null)).toBe("checking");
    expect(gpuState(undefined)).toBe("checking");
    expect(gpuState(NO_WEBGPU)).toBe("unsupported");
    expect(gpuState(F16)).toBe("ready");
  });

  it("shows the FP32 build's memory and fit on GPUs without shader-f16", () => {
    const gemma = preset(GEMMA_2B);
    expect(usesF32Build(gemma, F16)).toBe(false);
    expect(effectiveVramMB(gemma, F16)).toBe(gemma.vramMB);
    expect(presetFit(gemma, F16)).toBe(gemma.fit);
    expect(usesF32Build(gemma, NO_F16)).toBe(true);
    expect(gemma.f32VramMB).toBeGreaterThan(gemma.vramMB);
    expect(effectiveVramMB(gemma, NO_F16)).toBe(gemma.f32VramMB);
    expect(presetFit(gemma, NO_F16)).toBe(fitForVramMB(gemma.f32VramMB ?? 0));
    // Unknown f16 support (null) counts as f16.
    expect(effectiveVramMB(gemma, { supported: true })).toBe(gemma.vramMB);
  });

  it("disables only models without a build for this GPU (checking still selectable)", () => {
    expect(isSelectable(preset(GEMMA3_1B), NO_F16)).toBe(false);
    expect(isSelectable(preset(GEMMA_2B), NO_F16)).toBe(true);
    expect(isSelectable(preset(GEMMA3_1B), null)).toBe(true);
    expect(isSelectable(preset(GEMMA_2B), NO_WEBGPU)).toBe(false);
    expect(isSelectable(undefined, F16)).toBe(false);
  });

  it("finds the lightest and a smaller model", () => {
    expect(lightestPresetId(F16, FEATURED_WEBLLM_PRESETS)).toBe(GEMMA3_1B);
    expect(lightestPresetId(F16)).toBe(GEMMA3_1B);
    expect(lightestPresetId(NO_F16)).not.toBe(GEMMA3_1B);
    expect(lightestPresetId(NO_WEBGPU)).toBeNull();
    expect(smallerPresetId(GEMMA_2B, F16)).toBe(GEMMA3_1B);
    expect(smallerPresetId(QWEN_2B, F16)).toBe(GEMMA3_1B);
    // A retired model (still loadable from storage) that ran out of memory: the lightest smaller one.
    expect(smallerPresetId(QWEN_08B, F16)).toBe(GEMMA3_1B);
    expect(smallerPresetId(GEMMA3_1B, F16)).toBeNull();
    expect(smallerPresetId(null, F16)).toBe(GEMMA3_1B);
    expect(errorSuggestsSmaller("out-of-memory")).toBe(true);
    expect(errorSuggestsSmaller("device-lost")).toBe(true);
    expect(errorSuggestsSmaller("network")).toBe(false);
    expect(errorSuggestsSmaller("unreachable")).toBe(false);
    expect(errorSuggestsSmaller(null)).toBe(false);
    expect(errorAllowsRetry("network")).toBe(true);
    expect(errorAllowsRetry("unreachable")).toBe(true);
    expect(errorAllowsRetry("shader-f16-unsupported")).toBe(false);
    expect(errorAllowsRetry("webgpu-unsupported")).toBe(false);
  });
});

describe("sizes", () => {
  it("says downloaded, partly downloaded or the download size", () => {
    const gemma = preset(GEMMA_2B);
    expect(presetSize(gemma, undefined)).toEqual({ kind: "download", mb: 1400 });
    expect(presetSize(gemma, { cached: false })).toEqual({ kind: "download", mb: 1400 });
    expect(presetSize(gemma, downloaded(GEMMA_2B))).toEqual({ kind: "downloaded", bytes: 1400 * MIB });
    expect(presetSize(gemma, { cached: true })).toEqual({ kind: "downloaded" });
    const partial = presetSize(gemma, { cached: false, partialBytes: 412 * MIB, totalBytes: 1400 * MIB });
    expect(partial).toEqual({ kind: "partial", savedBytes: 412 * MIB, totalBytes: 1400 * MIB });
    expect(remainingMB(partial)).toBe(988);
    // Without the total, the preset's download size stands in.
    expect(presetSize(gemma, { cached: false, partialBytes: 100 * MIB })).toEqual({
      kind: "partial",
      savedBytes: 100 * MIB,
      totalBytes: 1400 * MIB,
    });
    expect(remainingMB({ kind: "downloaded" })).toBe(0);
    expect(remainingMB({ kind: "download", mb: 600 })).toBe(600);
  });

  it("lists downloaded and partial models and their total", () => {
    const list = downloadedModels(
      cache({
        [GEMMA_2B]: downloaded(GEMMA_2B),
        [QWEN_2B]: { cached: false, partialBytes: 200 * MIB, totalBytes: 1400 * MIB },
      }),
    );
    expect(list.map((m) => [m.preset.id, m.partial])).toEqual([
      [GEMMA_2B, false],
      [QWEN_2B, true],
    ]);
    expect(totalDownloadedBytes(list)).toBe(1600 * MIB);
    expect(downloadedModels(cache())).toEqual([]);
  });
});

describe("launcher selection and primary button", () => {
  it("highlights loading → smaller after OOM → lightest after a crash → loaded → last → recommended", () => {
    expect(defaultSelectedPresetId(selection())).toBe(GEMMA_2B);
    expect(defaultSelectedPresetId(selection({ recommendedPresetId: GEMMA3_1B }))).toBe(GEMMA3_1B);
    expect(defaultSelectedPresetId(selection({ lastLoadedPresetId: LLAMA_3B }))).toBe(LLAMA_3B);
    // A saved FP32 build maps back to its listed preset.
    expect(defaultSelectedPresetId(selection({ lastLoadedPresetId: "Qwen3.5-2B-q4f32_1-MLC" }))).toBe(QWEN_2B);
    expect(defaultSelectedPresetId(selection({ lastLoadedPresetId: LLAMA_3B, loadedPresetId: QWEN_2B }))).toBe(QWEN_2B);
    expect(defaultSelectedPresetId(selection({ lastLoadCrashed: true, lastLoadedPresetId: GEMMA_2B }))).toBe(GEMMA3_1B);
    expect(
      defaultSelectedPresetId(selection({ errorCode: "out-of-memory", failedPresetId: GEMMA_2B, lastLoadedPresetId: GEMMA_2B })),
    ).toBe(GEMMA3_1B);
    expect(defaultSelectedPresetId(selection({ errorCode: "network", failedPresetId: QWEN_2B }))).toBe(GEMMA_2B);
    expect(defaultSelectedPresetId(selection({ errorCode: "unreachable", failedPresetId: QWEN_2B }))).toBe(GEMMA_2B);
    expect(defaultSelectedPresetId(selection({ loadingPresetId: QWEN_2B, lastLoadCrashed: true }))).toBe(QWEN_2B);
    // A last model this GPU cannot run is skipped.
    expect(defaultSelectedPresetId(selection({ support: NO_F16, lastLoadedPresetId: GEMMA3_1B }))).toBe(GEMMA_2B);
  });

  it("chooses the primary action and its label", () => {
    const gemma = preset(GEMMA_2B);
    const cases: Array<[PrimaryAction, string]> = [
      [primaryActionFor(gemma, choice({ support: null })), "model.checkingGpu"],
      [primaryActionFor(gemma, choice({ support: NO_WEBGPU })), "model.action.noWebGpu"],
      [primaryActionFor(preset(GEMMA3_1B), choice({ support: NO_F16 })), "model.notSupported"],
      [primaryActionFor(gemma, choice()), "model.action.download"],
      [primaryActionFor(gemma, choice({ cachedModels: cache({ [GEMMA_2B]: downloaded(GEMMA_2B) }) })), "model.start"],
      [
        primaryActionFor(gemma, choice({ cachedModels: cache({ [GEMMA_2B]: { cached: false, partialBytes: 412 * MIB, totalBytes: 1400 * MIB } }) })),
        "model.action.resume",
      ],
      [primaryActionFor(gemma, choice({ loadedPresetId: QWEN_2B })), "model.action.switchDownload"],
      [
        primaryActionFor(gemma, choice({ loadedPresetId: QWEN_2B, cachedModels: cache({ [GEMMA_2B]: downloaded(GEMMA_2B) }) })),
        "model.action.switch",
      ],
      [
        primaryActionFor(
          gemma,
          choice({ loadingPresetId: QWEN_2B, cachedModels: cache({ [GEMMA_2B]: { cached: false, partialBytes: MIB, totalBytes: 1400 * MIB } }) }),
        ),
        "model.action.switchResume",
      ],
      [primaryActionFor(gemma, choice({ loadingPresetId: GEMMA_2B })), "common.loading"],
      [primaryActionFor(gemma, choice({ loadedPresetId: GEMMA_2B })), "model.inUse"],
      [primaryActionFor(gemma, choice({ loadedPresetId: GEMMA_2B, backendTab: "demo" })), "model.action.use"],
    ];
    for (const [action, key] of cases) expect(primaryActionLabelKey(action), action.kind).toBe(key);

    expect(primaryActionFor(gemma, choice())).toEqual({ kind: "download", switching: false, mb: 1400 });
    expect(actionDownloadMB(primaryActionFor(gemma, choice()))).toBe(1400);
    expect(
      actionDownloadMB(
        primaryActionFor(gemma, choice({ cachedModels: cache({ [GEMMA_2B]: { cached: false, partialBytes: 400 * MIB, totalBytes: 1400 * MIB } }) })),
      ),
    ).toBe(1000);
    expect(actionDownloadMB({ kind: "start", switching: false })).toBe(0);
  });

  it("labels the model bar's start button by the draft", () => {
    expect(barStartLabelKey("")).toBe("model.bar.start");
    expect(barStartLabelKey("   ")).toBe("model.bar.start");
    expect(barStartLabelKey("Summarize the log")).toBe("model.bar.startAndSend");
  });

  it("offers 'Continue with …' for a downloaded last model, or a loaded model on another backend", () => {
    const cached = cache({ [GEMMA_2B]: downloaded(GEMMA_2B) });
    expect(continuePresetId({ ...choice({ cachedModels: cached }), lastLoadedPresetId: GEMMA_2B })).toBe(GEMMA_2B);
    expect(continuePresetId({ ...choice({ cachedModels: cached, support: null }), lastLoadedPresetId: GEMMA_2B })).toBe(GEMMA_2B);
    expect(continuePresetId({ ...choice(), lastLoadedPresetId: GEMMA_2B })).toBeNull();
    expect(continuePresetId({ ...choice({ cachedModels: cached, support: NO_WEBGPU }), lastLoadedPresetId: GEMMA_2B })).toBeNull();
    expect(continuePresetId({ ...choice({ cachedModels: cached, loadingPresetId: QWEN_2B }), lastLoadedPresetId: GEMMA_2B })).toBeNull();
    expect(continuePresetId({ ...choice({ loadedPresetId: QWEN_2B, backendTab: "openai" }), lastLoadedPresetId: null })).toBe(QWEN_2B);
    expect(continuePresetId({ ...choice({ loadedPresetId: QWEN_2B }), lastLoadedPresetId: QWEN_2B })).toBeNull();
  });
});

describe("launcher and model bar states", () => {
  const base = { variant: "hero" as const, lastLoadedPresetId: null, lastLoadCrashed: false, hasError: false };

  it("checking the GPU: cards shown, nothing collapsed", () => {
    const view = launcherView({ ...choice({ support: null }), ...base });
    expect(view).toMatchObject({ gpu: "checking", chooserHidden: false, chooserCollapsed: false, showUnsupported: false });
  });

  it("no WebGPU: callout, no cards, server form open", () => {
    const view = launcherView({ ...choice({ support: NO_WEBGPU }), ...base });
    expect(view).toMatchObject({ showUnsupported: true, chooserHidden: true, serverExpanded: true, continuePresetId: null });
  });

  it("return visit: the hero shows the continue row first with the cards behind 'Choose another model'", () => {
    const input = { ...choice({ cachedModels: cache({ [GEMMA_2B]: downloaded(GEMMA_2B) }) }), ...base, lastLoadedPresetId: GEMMA_2B };
    expect(launcherView(input)).toMatchObject({ continuePresetId: GEMMA_2B, chooserCollapsed: true });
    // The picker shows the cards (that model highlighted, "Start Gemma 2 2B") instead of a second Start row.
    expect(launcherView({ ...input, variant: "modal" })).toMatchObject({ continuePresetId: null, chooserCollapsed: false });
  });

  it("loading and error", () => {
    expect(launcherView({ ...choice({ loadingPresetId: GEMMA_2B }), ...base, lastLoadCrashed: true })).toMatchObject({
      showProgress: true,
      showCrash: false,
      chooserCollapsed: true,
      continuePresetId: null,
    });
    expect(
      launcherView({ ...choice({ cachedModels: cache({ [QWEN_08B]: downloaded(QWEN_08B) }) }), ...base, lastLoadedPresetId: QWEN_08B, hasError: true }),
    ).toMatchObject({ showError: true, continuePresetId: null, chooserCollapsed: false });
    expect(launcherView({ ...choice(), ...base, lastLoadCrashed: true })).toMatchObject({ showCrash: true });
    expect(launcherView({ ...choice({ backendTab: "openai" }), ...base })).toMatchObject({ serverExpanded: true });
  });

  it("model bar: hidden when ready, else loading / error / continue / choose", () => {
    const bar = (overrides: Partial<Parameters<typeof modelBarView>[0]>) =>
      modelBarView({
        ...choice(),
        modelReady: false,
        modelStatus: "none",
        errorCode: null,
        lastLoadedPresetId: null,
        ...overrides,
      });
    expect(bar({ modelReady: true, modelStatus: "ready" })).toEqual({ kind: "hidden" });
    expect(bar({ loadingPresetId: GEMMA_2B, modelStatus: "loading" })).toEqual({ kind: "loading" });
    expect(bar({ modelStatus: "error", errorCode: "out-of-memory" })).toEqual({ kind: "error", code: "out-of-memory" });
    expect(bar({ lastLoadedPresetId: GEMMA_2B, cachedModels: cache({ [GEMMA_2B]: downloaded(GEMMA_2B) }) })).toEqual({
      kind: "continue",
      presetId: GEMMA_2B,
    });
    expect(bar({ lastLoadedPresetId: GEMMA_2B })).toEqual({ kind: "choose" });
  });

  it("after a crashed load: no 'Continue with' the model that crashed; the cards stay open with the lightest highlighted", () => {
    const cached = choice({ cachedModels: cache({ [GEMMA_2B]: downloaded(GEMMA_2B) }) });
    const crash = { ...cached, ...base, lastLoadedPresetId: GEMMA_2B };
    expect(launcherView({ ...crash, lastLoadCrashed: true })).toMatchObject({
      showCrash: true,
      continuePresetId: null,
      chooserCollapsed: false,
    });
    // Dismissing the warning keeps the layout the launcher opened with.
    expect(launcherView({ ...crash, lastLoadCrashed: false, afterCrash: true })).toMatchObject({
      showCrash: false,
      continuePresetId: null,
      chooserCollapsed: false,
    });
    expect(launcherView({ ...crash, lastLoadCrashed: false })).toMatchObject({ continuePresetId: GEMMA_2B, chooserCollapsed: true });
    expect(defaultSelectedPresetId(selection({ lastLoadCrashed: true, lastLoadedPresetId: GEMMA_2B }))).toBe(GEMMA3_1B);

    const bar = modelBarView({
      ...cached,
      modelReady: false,
      modelStatus: "none",
      errorCode: null,
      lastLoadedPresetId: GEMMA_2B,
      lastLoadCrashed: true,
    });
    expect(bar).toEqual({ kind: "choose" });
  });

  it("model bar: keeps the download in sight while the demo (or a server) answers meanwhile", () => {
    const answering = { modelReady: true, errorCode: null, lastLoadedPresetId: null } as const;
    expect(modelBarView({ ...choice({ backendTab: "demo", loadingPresetId: GEMMA_2B }), ...answering, modelStatus: "demo" })).toEqual({
      kind: "loading",
    });
    expect(modelBarView({ ...choice({ backendTab: "openai", loadingPresetId: GEMMA_2B }), ...answering, modelStatus: "ready" })).toEqual({
      kind: "loading",
    });
    expect(modelBarView({ ...choice({ backendTab: "demo" }), ...answering, modelStatus: "demo" })).toEqual({ kind: "hidden" });
  });
});

describe("another tab's load", () => {
  const idle = { loadingPresetId: null, loadedPresetId: null };
  const other = { presetId: QWEN_2B };

  it("asks only while another tab loads, and only when the press starts a new load here", () => {
    expect(startsNewLoad(GEMMA_2B, idle)).toBe(true);
    expect(startsNewLoad(GEMMA_2B, { loadingPresetId: QWEN_2B, loadedPresetId: QWEN_08B })).toBe(true);
    // The model loading here (the press joins that load) or loaded here (it only switches back).
    expect(startsNewLoad(GEMMA_2B, { loadingPresetId: GEMMA_2B, loadedPresetId: null })).toBe(false);
    expect(startsNewLoad(GEMMA_2B, { loadingPresetId: null, loadedPresetId: GEMMA_2B })).toBe(false);

    expect(needsParallelLoadConfirm(GEMMA_2B, { ...idle, otherTabLoading: other })).toBe(true);
    expect(needsParallelLoadConfirm(GEMMA_2B, { ...idle, otherTabLoading: { presetId: null } })).toBe(true);
    // Even for the same model as the other tab's: this tab would load its own copy.
    expect(needsParallelLoadConfirm(QWEN_2B, { ...idle, otherTabLoading: other })).toBe(true);
    expect(needsParallelLoadConfirm(GEMMA_2B, { ...idle, otherTabLoading: null })).toBe(false);
    expect(needsParallelLoadConfirm(GEMMA_2B, { ...idle, otherTabLoading: undefined })).toBe(false);
    expect(needsParallelLoadConfirm(GEMMA_2B, { loadingPresetId: GEMMA_2B, loadedPresetId: null, otherTabLoading: other })).toBe(false);
    expect(needsParallelLoadConfirm(GEMMA_2B, { loadingPresetId: null, loadedPresetId: GEMMA_2B, otherTabLoading: other })).toBe(false);
  });

  it("names the other tab's model as its card does, or not at all", () => {
    expect(otherTabModelName(other)).toBe(preset(QWEN_2B).shortName);
    // A hidden FP32 build reads as its card; an unknown id as itself.
    expect(otherTabModelName({ presetId: "Qwen3.5-0.8B-q4f32_1-MLC" })).toBe(preset(QWEN_08B).shortName);
    expect(otherTabModelName({ presetId: "my-own-model" })).toBe("my-own-model");
    expect(otherTabModelName({ presetId: null })).toBeNull();
    expect(otherTabModelName({ presetId: "  " })).toBeNull();
    expect(otherTabModelName(null)).toBeNull();
    expect(otherTabModelName(undefined)).toBeNull();
    expect(presetName(GEMMA_2B)).toBe(preset(GEMMA_2B).shortName);
  });
});

describe("crashed loads", () => {
  const base = { variant: "hero" as const, lastLoadCrashed: false, hasError: false };
  const cached = choice({ cachedModels: cache({ [GEMMA_2B]: downloaded(GEMMA_2B) }) });

  it("rules out the model that crashed, or every model when that one is unknown", () => {
    expect(crashRulesOut(GEMMA_2B, { lastLoadCrashed: false, lastLoadCrashedPresetId: GEMMA_2B })).toBe(false);
    expect(crashRulesOut(GEMMA_2B, { lastLoadCrashed: true, lastLoadCrashedPresetId: GEMMA_2B })).toBe(true);
    expect(crashRulesOut(GEMMA_2B, { lastLoadCrashed: true, lastLoadCrashedPresetId: QWEN_2B })).toBe(false);
    expect(crashRulesOut(GEMMA_2B, { lastLoadCrashed: true, lastLoadCrashedPresetId: null })).toBe(true);
    expect(crashRulesOut(GEMMA_2B, { lastLoadCrashed: true, lastLoadCrashedPresetId: "" })).toBe(true);
    expect(crashRulesOut(GEMMA_2B, { lastLoadCrashed: true })).toBe(true);
    // A card and its hidden FP32 build are the same model.
    expect(crashRulesOut(QWEN_08B, { lastLoadCrashed: true, lastLoadCrashedPresetId: "Qwen3.5-0.8B-q4f32_1-MLC" })).toBe(true);

    expect(crashedPresetId({ lastLoadCrashed: true, lastLoadCrashedPresetId: QWEN_2B })).toBe(QWEN_2B);
    expect(crashedPresetId({ lastLoadCrashed: false, lastLoadCrashedPresetId: QWEN_2B })).toBeNull();
    expect(crashedPresetId({ lastLoadCrashed: true, lastLoadCrashedPresetId: null })).toBeNull();
  });

  it("launcher: still offers 'Continue with' another model, and the warning names the one that crashed", () => {
    const input = { ...cached, ...base, lastLoadedPresetId: GEMMA_2B, lastLoadCrashed: true };
    expect(launcherView({ ...input, lastLoadCrashedPresetId: QWEN_2B })).toMatchObject({
      showCrash: true,
      crashPresetId: QWEN_2B,
      continuePresetId: GEMMA_2B,
      chooserCollapsed: true,
    });
    expect(launcherView({ ...input, lastLoadCrashedPresetId: GEMMA_2B })).toMatchObject({
      showCrash: true,
      crashPresetId: GEMMA_2B,
      continuePresetId: null,
      chooserCollapsed: false,
    });
    expect(launcherView({ ...input, lastLoadCrashedPresetId: null })).toMatchObject({
      showCrash: true,
      crashPresetId: null,
      continuePresetId: null,
    });
    // Dismissed: the crash the launcher opened with still decides; no warning, so no name.
    expect(
      launcherView({ ...input, lastLoadCrashed: false, afterCrash: true, lastLoadCrashedPresetId: GEMMA_2B }),
    ).toMatchObject({ showCrash: false, crashPresetId: null, continuePresetId: null, chooserCollapsed: false });
    expect(
      launcherView({ ...input, lastLoadCrashed: false, afterCrash: true, lastLoadCrashedPresetId: QWEN_2B }),
    ).toMatchObject({ showCrash: false, continuePresetId: GEMMA_2B });
    // No warning while a load runs.
    expect(launcherView({ ...input, loadingPresetId: QWEN_08B, lastLoadCrashedPresetId: QWEN_2B })).toMatchObject({
      showCrash: false,
      crashPresetId: null,
    });
  });

  it("model bar: Continue with another model; Choose model after that model (or an unknown one) crashed", () => {
    const bar = (crashedId: string | null, crashedFlag = true) =>
      modelBarView({
        ...cached,
        modelReady: false,
        modelStatus: "none",
        errorCode: null,
        lastLoadedPresetId: GEMMA_2B,
        lastLoadCrashed: crashedFlag,
        lastLoadCrashedPresetId: crashedId,
      });
    expect(bar(QWEN_2B)).toEqual({ kind: "continue", presetId: GEMMA_2B });
    expect(bar(GEMMA_2B)).toEqual({ kind: "choose" });
    expect(bar(null)).toEqual({ kind: "choose" });
    expect(bar(null, false)).toEqual({ kind: "continue", presetId: GEMMA_2B });
  });

  it("highlights a model lighter than the one that crashed", () => {
    const after = (crashedId: string | null) =>
      defaultSelectedPresetId(selection({ lastLoadCrashed: true, lastLoadCrashedPresetId: crashedId, lastLoadedPresetId: GEMMA_2B }));
    const vram = (id: string): number => effectiveVramMB(preset(id), F16);
    expect(after(GEMMA_2B)).toBe(smallerPresetId(GEMMA_2B, F16));
    expect(after(LLAMA_3B)).toBe(smallerPresetId(LLAMA_3B, F16));
    expect(vram(after(LLAMA_3B))).toBeLessThan(vram(LLAMA_3B));
    expect(vram(after(GEMMA_2B))).toBeLessThan(vram(GEMMA_2B));
    // Unknown: the lightest suggested model.
    expect(after(null)).toBe(GEMMA3_1B);
    // Not after the crash is forgotten.
    expect(defaultSelectedPresetId(selection({ lastLoadCrashedPresetId: GEMMA_2B, lastLoadedPresetId: GEMMA_2B }))).toBe(GEMMA_2B);
  });
});

describe("failed preset", () => {
  it("uses the remembered load, then the failure toast, then the last model unless it is the fallback", () => {
    const input = { recalled: null, failedToastModel: null, lastLoadedPresetId: QWEN_08B, fallbackPresetId: QWEN_08B, recommendedPresetId: GEMMA_2B };
    expect(failedPresetIdFor({ ...input, recalled: QWEN_2B, failedToastModel: "Gemma 2 2B" })).toBe(QWEN_2B);
    expect(failedPresetIdFor({ ...input, failedToastModel: "Qwen 3.5 2B" })).toBe(QWEN_2B);
    expect(failedPresetIdFor(input)).toBe(GEMMA_2B);
    expect(failedPresetIdFor({ ...input, fallbackPresetId: null })).toBe(QWEN_08B);
    // The hook's own `failedPresetId` wins over every guess; null or absent falls back to them.
    expect(failedPresetIdFor({ ...input, reported: QWEN_08B, recalled: QWEN_2B, failedToastModel: "Gemma 2 2B" })).toBe(QWEN_08B);
    expect(failedPresetIdFor({ ...input, reported: null, recalled: QWEN_2B })).toBe(QWEN_2B);
    expect(failedPresetIdFor({ ...input, reported: "not-a-preset", recalled: QWEN_2B })).toBe(QWEN_2B);
    expect(
      latestFailedToastModel([
        { code: "load-failed", params: { model: "Gemma 2 2B" } },
        { code: "model-ready", params: { model: "Qwen 3.5 2B", seconds: 4 } },
        { code: "load-failed", params: { model: "Qwen 3.5 0.8B" } },
      ]),
    ).toBe("Qwen 3.5 0.8B");
    expect(latestFailedToastModel([{ code: "load-cancelled" }])).toBeNull();
  });

  it("remembers the last load attempt for the session", () => {
    expect(recallLoadAttempt()).toBeNull();
    rememberLoadAttempt(GEMMA_2B);
    rememberLoadAttempt(null);
    expect(recallLoadAttempt()).toBe(GEMMA_2B);
    forgetLoadAttempt();
    expect(recallLoadAttempt()).toBeNull();
  });
});

describe("retired presets (Qwen 3 4B, replaced by Qwen 3.5 4B; Qwen 3.5 0.8B, dropped)", () => {
  const QWEN3_4B = "Qwen3-4B-q4f16_1-MLC";
  const QWEN3_4B_F32 = "Qwen3-4B-q4f32_1-MLC";
  const QWEN35_4B = "Qwen3.5-4B-q4f16_1-MLC";
  const QWEN_08B_F32 = "Qwen3.5-0.8B-q4f32_1-MLC";
  const stored = cache({ [QWEN3_4B]: downloaded(QWEN3_4B) });
  const partly = cache({ [QWEN3_4B]: { cached: false, partialBytes: 300 * MIB, totalBytes: 2158 * MIB } });

  it("tells a retired preset from a listed one, and shows each id (an FP32 build too) as its card", () => {
    expect(WEBLLM_PRESETS.filter(isRetiredPreset).map((p) => p.id)).toEqual([QWEN_08B, QWEN3_4B]);
    expect(isRetiredPreset(preset(QWEN3_4B))).toBe(true);
    expect(isRetiredPreset(preset(QWEN_08B))).toBe(true);
    expect(isRetiredPreset(preset(QWEN35_4B))).toBe(false);
    expect(isRetiredPreset(undefined)).toBe(false);
    expect(cardIdFor(QWEN3_4B)).toBe(QWEN3_4B);
    expect(cardIdFor(QWEN3_4B_F32)).toBe(QWEN3_4B);
    expect(cardIdFor(QWEN_08B_F32)).toBe(QWEN_08B);
    expect(cardIdFor(GEMMA_2B)).toBe(GEMMA_2B);
    expect(cardIdFor("not-a-model")).toBeUndefined();
    expect(presetName(QWEN3_4B_F32)).toBe("Qwen 3 4B");
    expect(isSelectable(preset(QWEN3_4B), F16)).toBe(true);
  });

  it("has a card only while it is stored (all or part) or in use", () => {
    const ids = (input: Partial<ModelChoiceInput>): string[] => listedPresets(choice(input)).map((p) => p.id);
    const visible = VISIBLE_WEBLLM_PRESETS.map((p) => p.id);
    expect(ids({})).toEqual(visible);
    expect(ids({ cachedModels: stored })).toContain(QWEN3_4B);
    expect(ids({ cachedModels: partly })).toContain(QWEN3_4B);
    expect(ids({ loadingPresetId: QWEN3_4B })).toContain(QWEN3_4B);
    expect(ids({ loadedPresetId: QWEN3_4B_F32 })).toContain(QWEN3_4B);
    expect(ids({ cachedModels: stored })).toHaveLength(visible.length + 1);
    expect(ids({ cachedModels: cache({ [QWEN_08B]: downloaded(QWEN_08B) }) })).toEqual([...visible.slice(0, 2), QWEN_08B, ...visible.slice(2)]);
  });

  it("lists a stored copy in Downloaded models with its size, so it can be removed", () => {
    const list = downloadedModels(cache({ [GEMMA_2B]: downloaded(GEMMA_2B), [QWEN3_4B]: downloaded(QWEN3_4B) }));
    expect(list.map((m) => [m.preset.id, m.partial])).toEqual(
      WEBLLM_PRESETS.filter((p) => p.id === GEMMA_2B || p.id === QWEN3_4B).map((p) => [p.id, false]),
    );
    expect(totalDownloadedBytes(list)).toBe((preset(GEMMA_2B).downloadMB + preset(QWEN3_4B).downloadMB) * MIB);
    expect(downloadedModels(partly).map((m) => [m.preset.id, m.partial, m.bytes])).toEqual([[QWEN3_4B, true, 300 * MIB]]);
  });

  it("offers to continue with it when it was loaded last and is downloaded", () => {
    expect(continuePresetId({ ...choice({ cachedModels: stored }), lastLoadedPresetId: QWEN3_4B })).toBe(QWEN3_4B);
    expect(continuePresetId({ ...choice({ cachedModels: stored }), lastLoadedPresetId: QWEN3_4B_F32 })).toBe(QWEN3_4B);
    expect(continuePresetId({ ...choice({ cachedModels: partly }), lastLoadedPresetId: QWEN3_4B })).toBeNull();
    expect(continuePresetId({ ...choice(), lastLoadedPresetId: QWEN3_4B })).toBeNull();
    expect(
      continuePresetId({ ...choice({ cachedModels: stored, loadedPresetId: QWEN3_4B, backendTab: "openai" }), lastLoadedPresetId: QWEN3_4B }),
    ).toBe(QWEN3_4B);
    const bar = { modelReady: false, modelStatus: "none" as const, errorCode: null, lastLoadedPresetId: QWEN3_4B };
    expect(modelBarView({ ...choice({ cachedModels: stored }), ...bar })).toEqual({ kind: "continue", presetId: QWEN3_4B });
    expect(modelBarView({ ...choice(), ...bar })).toEqual({ kind: "choose" });
    const hero = { variant: "hero" as const, lastLoadedPresetId: QWEN3_4B, lastLoadCrashed: false, hasError: false };
    expect(launcherView({ ...choice({ cachedModels: stored }), ...hero }).continuePresetId).toBe(QWEN3_4B);
  });

  it("highlights it while it loads or when it was loaded last and is stored, never once it is gone", () => {
    expect(defaultSelectedPresetId(selection({ cachedModels: stored, lastLoadedPresetId: QWEN3_4B }))).toBe(QWEN3_4B);
    expect(defaultSelectedPresetId(selection({ loadingPresetId: QWEN3_4B }))).toBe(QWEN3_4B);
    expect(defaultSelectedPresetId(selection({ loadedPresetId: QWEN3_4B_F32 }))).toBe(QWEN3_4B);
    expect(defaultSelectedPresetId(selection({ lastLoadedPresetId: QWEN3_4B }))).toBe(GEMMA_2B);
  });

  it("names it when its load fails or it loses the GPU, so Try again reloads it", () => {
    const input = {
      recalled: null,
      failedToastModel: null,
      lastLoadedPresetId: null,
      fallbackPresetId: null,
      recommendedPresetId: GEMMA_2B,
    };
    expect(failedPresetIdFor({ ...input, reported: QWEN3_4B })).toBe(QWEN3_4B);
    expect(failedPresetIdFor({ ...input, reported: QWEN3_4B_F32 })).toBe(QWEN3_4B);
    expect(failedPresetIdFor({ ...input, recalled: QWEN3_4B })).toBe(QWEN3_4B);
    expect(failedPresetIdFor({ ...input, failedToastModel: "Qwen 3 4B" })).toBe(QWEN3_4B);
    expect(failedPresetIdFor({ ...input, lastLoadedPresetId: QWEN3_4B })).toBe(QWEN3_4B);
    // The same short name of a listed preset still wins.
    expect(failedPresetIdFor({ ...input, failedToastModel: "Qwen 3.5 4B" })).toBe(QWEN35_4B);
    const smaller = smallerPresetId(QWEN3_4B, F16);
    expect(smaller).not.toBeNull();
    expect(effectiveVramMB(preset(smaller ?? ""), F16)).toBeLessThan(preset(QWEN3_4B).vramMB);
    expect(crashRulesOut(QWEN3_4B, { lastLoadCrashed: true, lastLoadCrashedPresetId: QWEN3_4B_F32 })).toBe(true);
  });
});

describe("metered downloads", () => {
  it("asks once before a download over 1 GB on data saver or a slow connection", () => {
    expect(isMeteredConnection(undefined)).toBe(false);
    expect(isMeteredConnection({ effectiveType: "4g" })).toBe(false);
    expect(isMeteredConnection({ effectiveType: "3g" })).toBe(true);
    expect(isMeteredConnection({ saveData: true, effectiveType: "4g" })).toBe(true);
    expect(needsDownloadConfirm(1400, true, false)).toBe(true);
    expect(needsDownloadConfirm(LARGE_DOWNLOAD_MB, true, false)).toBe(false);
    expect(needsDownloadConfirm(1400, false, false)).toBe(false);
    expect(needsDownloadConfirm(1400, true, true)).toBe(false);
    expect(largeDownloadConfirmed()).toBe(false);
    confirmLargeDownloads();
    expect(largeDownloadConfirmed()).toBe(true);
  });
});

describe("servers", () => {
  it("reads hosts and tells local servers from remote ones", () => {
    expect(serverHost("http://localhost:11434/v1")).toBe("localhost:11434");
    expect(serverHost("  https://openrouter.ai/api/v1 ")).toBe("openrouter.ai");
    expect(serverHost("not a url")).toBeNull();
    expect(serverHost("")).toBeNull();
    for (const host of ["localhost", "127.0.0.1", "[::1]", "192.168.1.20", "10.0.0.5", "172.20.1.1", "box.local", "app.localhost"]) {
      expect(isLocalHostname(host), host).toBe(true);
    }
    for (const host of ["openrouter.ai", "172.32.0.1", "8.8.8.8", "api.openai.com"]) expect(isLocalHostname(host), host).toBe(false);
    expect(isLocalServerUrl("http://localhost:1234/v1")).toBe(true);
    expect(isLocalServerUrl("https://api.deepseek.com/v1")).toBe(false);
    expect(isLocalServerUrl("??")).toBe(false);
  });

  it("gives the provider's fix only when the server could not be reached", () => {
    expect(connectHints("unreachable", "ollama", "http://localhost:11434/v1")).toEqual(["ollama", "localNetwork"]);
    expect(connectHints("timeout", "lmstudio", "http://localhost:1234/v1")).toEqual(["lmstudio", "localNetwork"]);
    expect(connectHints("unreachable", "custom", "http://localhost:9000/v1")).toEqual(["cors", "localNetwork"]);
    expect(connectHints("unreachable", "custom", "https://example.com/v1")).toEqual([]);
    expect(connectHints("unreachable", "ollama", "http://gpu-box.example.com:11434/v1")).toEqual(["ollama"]);
    expect(connectHints("unauthorized", "openai", "https://api.openai.com/v1")).toEqual([]);
    expect(connectHints("http", "ollama", "http://localhost:11434/v1")).toEqual([]);
  });

  it("points a failed connection at the field to fix", () => {
    expect(connectErrorField("missing-url", true)).toBe("url");
    expect(connectErrorField("not-found", false)).toBe("url");
    expect(connectErrorField("missing-key", true)).toBe("key");
    expect(connectErrorField("unauthorized", true)).toBe("key");
    // No key field on the form: nothing to focus there.
    expect(connectErrorField("unauthorized", false)).toBeNull();
    for (const code of ["unreachable", "timeout", "bad-response", "no-models", "http"] as const) {
      expect(connectErrorField(code, true), code).toBeNull();
    }
    expect(connectErrorField(null, true)).toBeNull();
    expect(connectErrorField(undefined, true)).toBeNull();
  });

  it("writes the whole Ollama command for each shell, the reader's own first", () => {
    const origin = "http://localhost:5180";
    const unix = { shell: "unix", command: 'OLLAMA_ORIGINS="http://localhost:5180" ollama serve' };
    const windows = { shell: "windows", command: '$env:OLLAMA_ORIGINS="http://localhost:5180"; ollama serve' };
    expect(ollamaCommands(origin, false)).toEqual([unix, windows]);
    expect(ollamaCommands(origin, true)).toEqual([windows, unix]);
  });

  it("matches the requested model to a served one", () => {
    const served = ["llama3.2:3b", "qwen2.5:latest", "qwen2.5:7b"];
    expect(matchServerModel("llama3.2:3b", served)).toBe("llama3.2:3b");
    expect(matchServerModel("LLAMA3.2:3B", served)).toBe("llama3.2:3b");
    expect(matchServerModel("qwen2.5", served)).toBe("qwen2.5:latest");
    expect(matchServerModel("qwen2.5", ["qwen2.5:7b"])).toBe("qwen2.5:7b");
    expect(matchServerModel("mistral", served)).toBe("llama3.2:3b");
    expect(matchServerModel("", served)).toBe("llama3.2:3b");
    expect(matchServerModel("x", [])).toBeNull();
  });
});

describe("settings options", () => {
  it("keeps a value set elsewhere among the choices", () => {
    expect(withCurrentOption([2000, 5000], 5000)).toEqual([2000, 5000]);
    expect(withCurrentOption([2000, 5000], 3000)).toEqual([2000, 3000, 5000]);
    expect(withCurrentOption([2000], Number.NaN)).toEqual([2000]);
    expect(CONTEXT_TOKEN_OPTIONS[0]).toBe(4096);
  });
});

describe("model and settings wording", () => {
  const ru = createTranslator("ru");
  const he = createTranslator("he");
  const ar = createTranslator("ar");
  const HERMES_8B = "Hermes-3-Llama-3.1-8B-q4f16_1-MLC";

  it("uses the glossary terms (sample files, citations as on replies)", () => {
    expect(ru("settings.advanced.demoHint")).toContain("Файлы-примеры");
    // The setting names what replies show: "Ссылки" in Russian, "ציטוטים" in Hebrew, "الاستشهادات" in Arabic.
    expect(ru("settings.advanced.harnessHint")).toContain("ссылки на строки");
    expect(ru("message.cited", { supported: 1, checked: 1 })).toContain("Ссылки");
    expect(he("settings.advanced.harnessHint")).toContain("ציטוטים");
    expect(he("message.cited", { supported: 1, checked: 1 })).toContain("ציטוטים");
    expect(ar("settings.advanced.harnessHint")).toContain("الاستشهادات");
  });

  it("states the GPU need of the largest model once (the fit line), not again in its role line", () => {
    const heavy = getWebLlmPreset(HERMES_8B);
    expect(heavy).toBeDefined();
    expect(presetFit(preset(HERMES_8B), F16)).toBe("heavy");
    for (const locale of SUPPORTED_LOCALES) {
      const t = createTranslator(locale);
      const role = t(`model.role.${HERMES_8B}` as MessageKey);
      expect(role, locale).not.toBe(t("model.fit.heavy"));
    }
    expect(ru(`model.role.${HERMES_8B}` as MessageKey)).not.toMatch(/видеокарт/);
    expect(createTranslator("en")(`model.role.${HERMES_8B}` as MessageKey)).not.toMatch(/GPU/);
  });

  it("addresses Hebrew readers without gendered imperatives and with one kind of dash", () => {
    // "המשך עם …" reads as the masculine imperative.
    expect(he("model.continue", { model: "Gemma 2 2B" })).toBe("אפשר להמשיך עם Gemma 2 2B · במכשיר הזה");
    // "נשמר" can read as "was saved": the hint names the action.
    expect(he("settings.data.exportHint")).toBe("שמירת הצ׳אט הפתוח כקובץ Markdown.");
    for (const [key, text] of [...Object.entries(modelMessages.he), ...Object.entries(settingsMessages.he)]) {
      const forms = typeof text === "string" ? [text] : Object.values(text as Record<string, string>);
      for (const form of forms) expect(form, key).not.toContain("—");
    }
  });

  it("keeps Arabic sentences unambiguous", () => {
    // "تستخدم هذا…" reads as "you use this".
    expect(ar("settings.chat.thinkHint")).toMatch(/^يعمل هذا الخيار مع نماذج التفكير فقط/);
    // "يشغل" (takes up) next to "تشغيله" (running it) reads as "runs".
    const confirm = ar("model.downloaded.confirm", { model: "Gemma 2 2B", size: "1.4 GB" });
    expect(confirm).not.toMatch(/يشغل/);
    expect(confirm).toContain("1.4 GB");
  });

  it("has the new Think-while-running note, Ollama setup and shell labels in every language", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const t = createTranslator(locale);
      for (const key of ["settings.chat.thinkBusy", "model.server.ollamaHint", "model.server.shell.unix", "model.server.shell.windows"] as const) {
        expect(t(key), `${locale} ${key}`).not.toBe(key);
      }
      expect(t("model.server.shell.unix"), locale).toContain("macOS");
      expect(t("model.server.shell.windows"), locale).toContain("PowerShell");
      // The sentence no longer carries the command: it comes next, whole, as code.
      expect(t("model.server.ollamaHint"), locale).not.toContain("OLLAMA_ORIGINS");
      expect(t("model.pill.demoLoading", { model: "Gemma 2 2B", percent: "34%" }), locale).toContain("Gemma 2 2B");
    }
  });

  it("names the model in the crash warning and the other-tab question, and says why the question is asked", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const t = createTranslator(locale);
      const model = "Gemma 2 2B";
      expect(t("model.crashWarningNamed", { model }), locale).toContain(model);
      expect(t("model.otherTabConfirm", { model }), locale).toContain(model);
      // The question differs from the note above it (it is about loading here too) and from its generic form.
      expect(t("model.otherTabConfirm", { model }), locale).not.toBe(t("model.otherTab", { model }));
      expect(t("model.otherTabConfirmUnknown"), locale).not.toContain("{");
      // The action says what it does, not just "OK".
      expect(t("model.loadAnyway"), locale).not.toBe(t("common.download"));
      expect(t("model.progress.stopDownloadHint"), locale).toContain(t("model.progress.stopDownload"));
    }
    expect(createTranslator("en")("model.crashWarningNamed", { model: "Gemma 2 2B" })).toBe(
      "Loading Gemma 2 2B stopped this page last time, probably out of memory. Try a smaller model.",
    );
    expect(createTranslator("en")("model.otherTabConfirm", { model: "Gemma 2 2B" })).toBe(
      "Gemma 2 2B is loading in another tab. Loading here too can run out of GPU memory.",
    );
    expect(createTranslator("en")("model.loadAnyway")).toBe("Load here anyway");
  });
});

/** Node's fs, typed just enough to read a stylesheet (Vite's `?raw` returns "" for CSS under vitest). */
type ReadFile = { readFileSync(path: URL, encoding: "utf8"): string };
const nodeFs = (globalThis as unknown as { process: { getBuiltinModule(id: "node:fs"): ReadFile } }).process.getBuiltinModule("node:fs");

describe("model and settings CSS", () => {
  const modelCss = nodeFs.readFileSync(new URL("../src/components/model/model.css", import.meta.url), "utf8");
  const settingsCss = nodeFs.readFileSync(new URL("../src/components/settings/settings.css", import.meta.url), "utf8");
  /** The declarations of the first rule whose selector list is exactly `selector`. */
  const rule = (css: string, selector: string): string => {
    const start = css.indexOf(`\n${selector} {`);
    if (start < 0) throw new Error(`no rule ${selector}`);
    return css.slice(start, css.indexOf("}", start));
  };

  it("puts the middle dot at the end of a segment, so a wrapped row never starts with it", () => {
    expect(modelCss).not.toMatch(/\.ml-seg\s*\+\s*\.ml-seg::before/);
    expect(rule(modelCss, ".ml-seg:not(:last-child)::after")).toContain('content: "·"');
  });

  it("lets the recommendation badge wrap inside a narrow card", () => {
    expect(modelCss).toMatch(/\.ml-card__head\s*\{[^}]*flex-wrap:\s*wrap/);
    const badge = rule(modelCss, ".ml-card__head .ml-badge");
    expect(badge).toContain("white-space: normal");
    expect(badge).toContain("max-inline-size: 100%");
  });

  it("shows a focus ring on tab panels and focus targets reached from the keyboard", () => {
    for (const [css, selector] of [
      [settingsCss, ".st-panel:focus-visible"],
      [modelCss, ".ml-picker__panel:focus-visible"],
      [modelCss, ".ml-section-title:focus-visible"],
      [settingsCss, ".st-item__title:focus-visible"],
    ] as const) {
      expect(rule(css, selector), selector).toMatch(/outline:\s*2px solid var\(--accent\)/);
    }
  });

  it("styles aria-disabled buttons like disabled ones and pulses the dot of a background download", () => {
    expect(modelCss).toMatch(/\.ml-btn\[aria-disabled="true"\]\s*\{[^}]*cursor:\s*not-allowed/);
    expect(modelCss).toMatch(/\.ml-dot\[data-busy="true"\]\s*\{[^}]*animation:\s*ml-dot-pulse/);
    // …and not under reduced motion.
    const reduced = modelCss.slice(modelCss.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toMatch(/\.ml-dot\[data-busy="true"\]\s*\{\s*animation:\s*none/);
  });

  it("uses logical properties only", () => {
    for (const css of [modelCss, settingsCss]) {
      expect(css).not.toMatch(
        /^\s*(?:width|height|min-width|max-width|min-height|max-height|left|right|top|bottom|float|(?:margin|padding|border)-(?:left|right|top|bottom)[a-z-]*)\s*:/m,
      );
      expect(css).not.toMatch(/text-align:\s*(?:left|right)/);
      expect(css).not.toMatch(/^\s*(?:margin|padding|inset):\s*[^;(]+\s[^;(]+\s[^;(]+\s[^;(]+;/m);
    }
  });

  it("keeps each model bar view to one row below 600 px: text at the start, 40 px buttons at the end", () => {
    const start = modelCss.indexOf("@media (max-width: 599.98px) {");
    expect(start).toBeGreaterThan(0);
    // The narrow block (up to the first closing brace at the start of a line), whitespace collapsed.
    const end = modelCss.slice(start).search(/\r?\n\}\r?\n/);
    const narrow = modelCss.slice(start, start + end).replace(/\s+/g, " ");
    const inNarrow = (selector: string): string => {
      const at = narrow.indexOf(` ${selector} {`);
      if (at < 0) throw new Error(`no narrow rule ${selector}`);
      return narrow.slice(at, narrow.indexOf("}", at));
    };
    // The other tab's note: one line with an ellipsis, inside the bar. Every flex box around the cut
    // text may shrink below the text's width, else the note runs past the bar, cut mid-word.
    expect(inNarrow(".ml-bar__note-text")).toMatch(/text-overflow: ellipsis/);
    expect(inNarrow(".ml-bar__note-text")).toMatch(/white-space: nowrap/);
    expect(inNarrow(".ml-bar__note-text")).toMatch(/min-inline-size: 0/);
    expect(rule(modelCss, ".ml-bar__note")).toMatch(/min-inline-size: 0/);
    // "Continue with {model}": two lines at most (as tall as the buttons), the model name whole.
    expect(inNarrow(".ml-bar__text")).toMatch(/-webkit-line-clamp: 2/);
    expect(inNarrow(".ml-bar__text")).toMatch(/line-clamp: 2/);
    expect(inNarrow(".ml-bar__text")).not.toMatch(/white-space: nowrap/);
    expect(inNarrow(".ml-bar__text > bdi")).toMatch(/white-space: nowrap/);
    expect(inNarrow(".ml-progress__summary > .ml-progress__title, .ml-progress__summary > .ml-progress__status")).toMatch(
      /text-overflow: ellipsis/,
    );
    // An error's message is the only translated explanation: never cut.
    expect(inNarrow(".ml-error--compact .ml-error__message")).not.toMatch(/line-clamp|overflow: hidden|white-space: nowrap|text-overflow/);
    // Buttons at the inline end, at least 40 px; icon-only ones 40 px wide too.
    expect(inNarrow(".ml-bar .ml-btn")).toMatch(/min-block-size: 40px/);
    expect(inNarrow(".ml-bar__another, .ml-progress__cancel")).toMatch(/min-inline-size: 40px/);
    expect(inNarrow(".ml-bar__actions")).toMatch(/margin-inline-start: auto/);
    expect(inNarrow(".ml-bar__actions")).toMatch(/flex-wrap: nowrap/);
    expect(inNarrow(".ml-progress--compact .ml-progress__row")).toMatch(/flex-wrap: nowrap/);
    expect(inNarrow(".ml-error--compact > .ml-callout__body > .ml-actions")).toMatch(/margin-inline-start: auto/);
    // The labels fold into the icons there (still read by screen readers), and only there.
    expect(inNarrow(".ml-bar__another-label, .ml-progress__cancel-label")).toMatch(/clip-path: inset\(50%\)/);
    expect(inNarrow(".ml-bar__another-icon, .ml-progress__cancel-icon")).toMatch(/display: block/);
    expect(rule(modelCss, ".ml-bar__another-icon")).toMatch(/display: none/);
    expect(rule(modelCss, ".ml-progress__cancel-icon")).toMatch(/display: none/);
    // A question keeps its whole text, its buttons wrap below it at the inline end.
    expect(rule(modelCss, ".ml-bar__confirm")).toMatch(/flex-flow: row wrap/);
    expect(rule(modelCss, ".ml-bar__confirm > .ml-actions")).toMatch(/margin-inline-start: auto/);
    expect(rule(modelCss, ".ml-bar:has(.ml-confirm) > .ml-bar__note")).toMatch(/display: none/);
  });

  it("lines the compact error's icon and first line up with its buttons below 600 px, wrapped or not", () => {
    const start = modelCss.indexOf("@media (max-width: 599.98px) {");
    const end = modelCss.slice(start).search(/\r?\n\}\r?\n/);
    const narrow = modelCss.slice(start, start + end).replace(/\s+/g, " ");
    const inNarrow = (selector: string): string => {
      const at = narrow.indexOf(` ${selector} {`);
      if (at < 0) throw new Error(`no narrow rule ${selector}`);
      return narrow.slice(at, narrow.indexOf("}", at));
    };
    const number = (declarations: string, property: string, unit: "px" | ""): number => {
      const found = new RegExp(`(?:^|[;{\\s])${property}:\\s*([\\d.]+)${unit}\\s*;`).exec(declarations);
      if (!found?.[1]) throw new Error(`no ${property} in ${declarations}`);
      return Number(found[1]);
    };
    // Everything starts at the top of a first row as tall as the buttons, and is centred on it by its
    // top margin: the icon (LoadErrorView draws it 16 px tall) and the message's first line (the
    // callout's text size × line height). Centring on the whole block would put the icon beside a
    // later line of a wrapped message.
    const row = number(inNarrow(".ml-bar .ml-btn"), "min-block-size", "px");
    const callout = rule(modelCss, ".ml-callout");
    const line = number(callout, "font-size", "px") * number(callout, "line-height", "");
    expect(inNarrow(".ml-error--compact")).toMatch(/align-items: flex-start/);
    expect(inNarrow(".ml-error--compact > .ml-callout__body")).toMatch(/align-items: flex-start/);
    expect(number(inNarrow(".ml-error--compact > .ml-callout__icon"), "margin-block-start", "px")).toBe((row - 16) / 2);
    expect(number(inNarrow(".ml-error--compact .ml-error__message"), "margin-block-start", "px")).toBe((row - line) / 2);
  });
});
