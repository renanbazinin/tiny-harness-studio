/**
 * Pure decisions behind the model UI (launcher, model bar, cards, server form, downloads). No React,
 * no DOM, no clock: components pass everything in, so these are unit-tested directly
 * (test/model-ui.test.ts).
 */
import {
  FEATURED_WEBLLM_PRESETS,
  OPENAI_PROVIDER_PRESETS,
  VISIBLE_WEBLLM_PRESETS,
  WEBLLM_PRESETS,
  fitForVramMB,
  getWebLlmPreset,
  presetAvailability,
  visiblePresetIdFor,
  type CachedModelInfo,
  type OpenAiProviderPresetId,
  type WebGpuSupport,
  type WebLlmPreset,
  type WebLlmPresetFit,
} from "../../adapters";
import type { MessageKey } from "../../i18n/translate";
import type { ConnectErrorCode, LoadErrorCode, ModelBackendTab, ModelStatus } from "../../state/types";

const MIB = 1024 * 1024;

type Support = WebGpuSupport | null | undefined;
type CachedModels = Readonly<Record<string, CachedModelInfo | undefined>>;

// ---------------------------------------------------------------------------
// GPU and presets
// ---------------------------------------------------------------------------

/** What the WebGPU probe found: still "checking", "ready" (some build can run) or "unsupported". */
export type GpuState = "checking" | "ready" | "unsupported";

export function gpuState(support: Support): GpuState {
  if (!support) return "checking";
  return support.supported ? "ready" : "unsupported";
}

/** This GPU lacks WebGPU `shader-f16`, so `preset` loads its FP32 build. */
export function usesF32Build(preset: WebLlmPreset, support: Support): boolean {
  return Boolean(support?.supported && support.hasShaderF16 === false && preset.f32VariantId);
}

/** GPU memory (MB) the build this GPU loads needs: the FP32 numbers on GPUs without `shader-f16`. */
export function effectiveVramMB(preset: WebLlmPreset, support: Support): number {
  return usesF32Build(preset, support) && preset.f32VramMB ? preset.f32VramMB : preset.vramMB;
}

/** Hardware fit of the build this GPU loads. */
export function presetFit(preset: WebLlmPreset, support: Support): WebLlmPresetFit {
  return usesF32Build(preset, support) && preset.f32VramMB ? fitForVramMB(preset.f32VramMB) : preset.fit;
}

/**
 * A preset the library no longer lists: hidden, and not the FP32 build of a listed preset. It is
 * kept so a saved or downloaded copy still loads (Qwen 3 4B, which Qwen 3.5 4B replaced). It has a
 * card while it is in browser storage or in use (see `listedPresets`), so it can be started again
 * and removed.
 */
export function isRetiredPreset(preset: WebLlmPreset | undefined): preset is WebLlmPreset {
  return preset !== undefined && preset.hidden === true && visiblePresetIdFor(preset.id) === undefined;
}

/**
 * The card a model id is shown as: its listed preset (a hidden FP32 build maps to its card), or a
 * retired preset (or its FP32 build) as itself. Undefined for an unknown id.
 */
export function cardIdFor(id: string): string | undefined {
  const listed = visiblePresetIdFor(id);
  if (listed) return listed;
  const preset = getWebLlmPreset(id);
  return isRetiredPreset(preset) ? preset.id : undefined;
}

/** What decides whether a retired preset has a card. */
export type ListedInput = {
  cachedModels: CachedModels;
  loadedPresetId: string | null;
  loadingPresetId: string | null;
};

/** A retired preset keeps its card while its weights are stored (all or part) or it is loading or loaded. */
function retiredShown(preset: WebLlmPreset, input: ListedInput): boolean {
  const info = input.cachedModels[preset.id];
  if (info?.cached === true || (typeof info?.partialBytes === "number" && info.partialBytes > 0)) return true;
  const inUse = (id: string | null): boolean => id !== null && cardIdFor(id) === preset.id;
  return inUse(input.loadingPresetId) || inUse(input.loadedPresetId);
}

/** The presets with a card, in catalog order: every listed preset, and a retired one while it is stored or in use. */
export function listedPresets(input: ListedInput): WebLlmPreset[] {
  return WEBLLM_PRESETS.filter((p) => !p.hidden || (isRetiredPreset(p) && retiredShown(p, input)));
}

/**
 * A card can be highlighted: the preset can run here, or the GPU check has not finished yet. Hidden
 * FP32 builds have no card; a retired preset has one only while `listedPresets` lists it, which the
 * caller checks.
 */
export function isSelectable(preset: WebLlmPreset | undefined, support: Support): boolean {
  if (!preset || (preset.hidden && !isRetiredPreset(preset))) return false;
  const availability = presetAvailability(preset, support);
  return availability.ok || availability.reason === "checking";
}

/** The lightest selectable preset of `pool` (by the GPU memory of the build this GPU loads). */
export function lightestPresetId(support: Support, pool: readonly WebLlmPreset[] = VISIBLE_WEBLLM_PRESETS): string | null {
  let best: WebLlmPreset | null = null;
  for (const preset of pool) {
    if (!isSelectable(preset, support)) continue;
    if (!best || effectiveVramMB(preset, support) < effectiveVramMB(best, support)) best = preset;
  }
  return best ? best.id : null;
}

/**
 * "Try a smaller model" after `failedId` ran out of GPU memory: the lightest featured preset that
 * needs less memory, else the lightest listed one. Null when nothing smaller can run.
 */
export function smallerPresetId(failedId: string | null, support: Support): string | null {
  const failed = failedId ? getWebLlmPreset(failedId) : undefined;
  if (!failed) return lightestPresetId(support, FEATURED_WEBLLM_PRESETS) ?? lightestPresetId(support);
  const limit = effectiveVramMB(failed, support);
  const smaller = (pool: readonly WebLlmPreset[]): WebLlmPreset[] =>
    pool.filter((p) => p.id !== failed.id && effectiveVramMB(p, support) < limit);
  return lightestPresetId(support, smaller(FEATURED_WEBLLM_PRESETS)) ?? lightestPresetId(support, smaller(VISIBLE_WEBLLM_PRESETS));
}

/** Load errors after which a smaller model is the useful suggestion. */
export function errorSuggestsSmaller(code: LoadErrorCode | null | undefined): boolean {
  return code === "out-of-memory" || code === "device-lost";
}

/**
 * Load errors a plain retry cannot fix: the browser or GPU cannot run the build at all, or the app
 * was updated and only a reload of the page brings back the code that loads models.
 */
export function errorAllowsRetry(code: LoadErrorCode | null | undefined): boolean {
  return code !== "webgpu-unsupported" && code !== "shader-f16-unsupported" && code !== "app-updated";
}

/** A preset id worth comparing: null for a missing or blank one. */
function knownId(id: string | null | undefined): string | null {
  return typeof id === "string" && id.trim() !== "" ? id : null;
}

/** The card an id loads (a hidden FP32 build maps to its card; see `cardIdFor`), else the id itself. */
function listedId(id: string): string {
  return cardIdFor(id) ?? id;
}

/**
 * A model's short name for messages ("Gemma 2 2B"): the listed preset's name (a hidden FP32 build
 * reads as its card), else the id itself.
 */
export function presetName(id: string): string {
  return getWebLlmPreset(listedId(id))?.shortName ?? id;
}

// ---------------------------------------------------------------------------
// Loads in another tab, crashed loads
// ---------------------------------------------------------------------------

/** A model load running in another tab of this app right now (`studio.otherTabLoading`); `presetId` null when unnamed. */
export type OtherTabLoadInfo = Readonly<{ presetId: string | null }> | null;

/** The model another tab is loading, for "{model} is loading in another tab"; null when that tab did not name it. */
export function otherTabModelName(load: OtherTabLoadInfo | undefined): string | null {
  const id = knownId(load?.presetId);
  return id ? presetName(id) : null;
}

/** Which in-browser model is loading and which is loaded in this tab. */
export type LocalLoadState = { loadingPresetId: string | null; loadedPresetId: string | null };

/**
 * Whether a control that loads `presetId` (`handleLoadWebLlm`) starts a new in-browser load: not
 * when that model is already loading here (the press joins that load) or loaded here (the press
 * only switches back to it). Ids compare as the hook compares them.
 */
export function startsNewLoad(presetId: string, local: LocalLoadState): boolean {
  return presetId !== local.loadingPresetId && presetId !== local.loadedPresetId;
}

/**
 * Ask in place before a control starts an in-browser load (or download) while another tab of this
 * app is loading a model: two loads at once can run out of GPU memory. Pressing what is already
 * loading or loaded here loads nothing new and does not ask; server connections never ask.
 */
export function needsParallelLoadConfirm(
  presetId: string,
  input: LocalLoadState & { otherTabLoading: OtherTabLoadInfo | undefined },
): boolean {
  return input.otherTabLoading != null && startsNewLoad(presetId, input);
}

/** What the UI knows about a load that crashed the tab last time. */
export type CrashInput = {
  /** `studio.lastLoadCrashed` (or, in the launcher, "it had crashed when the launcher opened"). */
  lastLoadCrashed: boolean;
  /** `studio.lastLoadCrashedPresetId`: the preset whose load crashed; null (or absent) when unknown. */
  lastLoadCrashedPresetId?: string | null;
};

/** The preset whose load crashed the tab last time, when known (null otherwise, or without a crash). */
export function crashedPresetId(crash: CrashInput): string | null {
  return crash.lastLoadCrashed ? knownId(crash.lastLoadCrashedPresetId) : null;
}

/**
 * After a load crashed the tab, "Continue with {model}" is not offered for the model that crashed,
 * nor for any model when the crashed one is unknown: the cards, with a lighter model highlighted,
 * come first instead. Another model that loaded fine before is still offered.
 */
export function crashRulesOut(presetId: string, crash: CrashInput): boolean {
  if (!crash.lastLoadCrashed) return false;
  const crashed = crashedPresetId(crash);
  return crashed === null || listedId(crashed) === listedId(presetId);
}

// ---------------------------------------------------------------------------
// Sizes
// ---------------------------------------------------------------------------

/** What a card says about the download. */
export type PresetSize =
  | { kind: "downloaded"; bytes?: number }
  | { kind: "partial"; savedBytes: number; totalBytes: number }
  | { kind: "download"; mb: number };

/** Downloaded, partly downloaded (resumes) or still to download, from the cache probe. */
export function presetSize(preset: WebLlmPreset, info: CachedModelInfo | undefined): PresetSize {
  if (info?.cached) {
    const bytes = info.bytes ?? info.totalBytes;
    return typeof bytes === "number" && bytes > 0 ? { kind: "downloaded", bytes } : { kind: "downloaded" };
  }
  if (info && typeof info.partialBytes === "number" && info.partialBytes > 0) {
    const totalBytes =
      typeof info.totalBytes === "number" && info.totalBytes >= info.partialBytes ? info.totalBytes : preset.downloadMB * MIB;
    return { kind: "partial", savedBytes: info.partialBytes, totalBytes: Math.max(totalBytes, info.partialBytes) };
  }
  return { kind: "download", mb: preset.downloadMB };
}

/** Megabytes still to download (0 when downloaded). */
export function remainingMB(size: PresetSize): number {
  if (size.kind === "download") return size.mb;
  if (size.kind === "partial") return Math.max(0, (size.totalBytes - size.savedBytes) / MIB);
  return 0;
}

// ---------------------------------------------------------------------------
// Launcher
// ---------------------------------------------------------------------------

/** Inputs for the launcher's default highlighted card. */
export type SelectionInput = CrashInput & {
  support: Support;
  /** Decides whether a retired preset has a card to highlight (see `listedPresets`). */
  cachedModels: CachedModels;
  recommendedPresetId: string;
  lastLoadedPresetId: string | null;
  loadedPresetId: string | null;
  loadingPresetId: string | null;
  errorCode: LoadErrorCode | null;
  failedPresetId: string | null;
};

/**
 * The card highlighted until the user picks one: the model loading; after an
 * out-of-memory / lost-GPU failure a smaller one; after a crashed load a model smaller than the one
 * that crashed (the lightest suggested one when that is unknown); else the loaded model, the last
 * loaded one, the recommendation, then the first featured preset that can run.
 */
export function defaultSelectedPresetId(input: SelectionInput): string {
  const { support } = input;
  const usable = (id: string | null | undefined): string | null => {
    const card = id ? cardIdFor(id) : undefined;
    const preset = card ? getWebLlmPreset(card) : undefined;
    if (!preset || !isSelectable(preset, support)) return null;
    return !isRetiredPreset(preset) || retiredShown(preset, input) ? preset.id : null;
  };
  const loading = usable(input.loadingPresetId);
  if (loading) return loading;
  if (errorSuggestsSmaller(input.errorCode) && input.failedPresetId) {
    const smaller = smallerPresetId(input.failedPresetId, support);
    if (smaller) return smaller;
  }
  if (input.lastLoadCrashed) {
    const crashed = crashedPresetId(input);
    const lighter =
      (crashed ? smallerPresetId(crashed, support) : null) ??
      lightestPresetId(support, FEATURED_WEBLLM_PRESETS) ??
      lightestPresetId(support);
    if (lighter) return lighter;
  }
  const candidates = [
    input.loadedPresetId,
    input.lastLoadedPresetId,
    input.recommendedPresetId,
    ...FEATURED_WEBLLM_PRESETS.map((p) => p.id),
    ...VISIBLE_WEBLLM_PRESETS.map((p) => p.id),
  ];
  for (const id of candidates) {
    const found = usable(id);
    if (found) return found;
  }
  return FEATURED_WEBLLM_PRESETS[0]?.id ?? VISIBLE_WEBLLM_PRESETS[0]?.id ?? input.recommendedPresetId;
}

/** Facts the primary button and the "Continue with …" row depend on. */
export type ModelChoiceInput = {
  support: Support;
  cachedModels: CachedModels;
  loadedPresetId: string | null;
  loadingPresetId: string | null;
  backendTab: ModelBackendTab;
};

/**
 * What the launcher's primary button does for the highlighted preset:
 * - "checking" / "no-webgpu" / "no-f16": disabled (GPU unknown, no WebGPU, no build for this GPU);
 * - "loading": this preset is loading (progress is shown); "in-use": loaded and active;
 * - "use": loaded but another backend is active (`handleLoadWebLlm` switches back at once);
 * - "start" (downloaded), "resume" (partly downloaded), "download": `switching` when another model
 *   is loaded or loading, so the label says "Switch to …".
 */
export type PrimaryAction =
  | { kind: "checking" }
  | { kind: "no-webgpu" }
  | { kind: "no-f16" }
  | { kind: "loading" }
  | { kind: "in-use" }
  | { kind: "use" }
  | { kind: "start"; switching: boolean }
  | { kind: "resume"; switching: boolean; size: Extract<PresetSize, { kind: "partial" }> }
  | { kind: "download"; switching: boolean; mb: number };

export function primaryActionFor(preset: WebLlmPreset, input: ModelChoiceInput): PrimaryAction {
  const availability = presetAvailability(preset, input.support);
  if (!availability.ok) return { kind: availability.reason };
  if (input.loadingPresetId === preset.id) return { kind: "loading" };
  if (input.loadedPresetId === preset.id) return input.backendTab === "webgpu" ? { kind: "in-use" } : { kind: "use" };
  const switching = input.loadedPresetId !== null || input.loadingPresetId !== null;
  const size = presetSize(preset, input.cachedModels[preset.id]);
  if (size.kind === "downloaded") return { kind: "start", switching };
  if (size.kind === "partial") return { kind: "resume", switching, size };
  return { kind: "download", switching, mb: size.mb };
}

/**
 * Message for the primary button. Placeholders: {model} (the highlighted preset's short name) and
 * {size} (download size, or what is left of a partial download).
 * "Download & start · 1.4 GB" · "Start Gemma 2 2B" · "Resume & start · 988 MB left" ·
 * "Switch to Qwen 3.5 2B" (+ "· 1.4 GB download" / "· 988 MB left to download") · "Use …".
 */
export function primaryActionLabelKey(action: PrimaryAction): MessageKey {
  switch (action.kind) {
    case "checking":
      return "model.checkingGpu";
    case "no-webgpu":
      return "model.action.noWebGpu";
    case "no-f16":
      return "model.notSupported";
    case "loading":
      return "common.loading";
    case "in-use":
      return "model.inUse";
    case "use":
      return "model.action.use";
    case "start":
      return action.switching ? "model.action.switch" : "model.start";
    case "resume":
      return action.switching ? "model.action.switchResume" : "model.action.resume";
    case "download":
      return action.switching ? "model.action.switchDownload" : "model.action.download";
  }
}

/** The model bar's Start button: "Start & send" when the composer has a draft (it is queued). */
export function barStartLabelKey(inputText: string): "model.bar.start" | "model.bar.startAndSend" {
  return inputText.trim() !== "" ? "model.bar.startAndSend" : "model.bar.start";
}

/** Megabytes the primary action would download (0 for actions that download nothing). */
export function actionDownloadMB(action: PrimaryAction): number {
  if (action.kind === "download") return action.mb;
  if (action.kind === "resume") return remainingMB(action.size);
  return 0;
}

/**
 * The model for "Continue with {model} · on this device [Start]": the in-browser model
 * that is loaded while another backend is active, else the last loaded model when it is fully
 * downloaded and can run here (also while the GPU check runs; the button waits for it). Null while
 * a model loads.
 */
export function continuePresetId(input: ModelChoiceInput & { lastLoadedPresetId: string | null }): string | null {
  if (input.loadingPresetId !== null) return null;
  if (input.loadedPresetId !== null) {
    return input.backendTab !== "webgpu" ? (cardIdFor(input.loadedPresetId) ?? null) : null;
  }
  const id = input.lastLoadedPresetId ? cardIdFor(input.lastLoadedPresetId) : undefined;
  if (!id) return null;
  const preset = getWebLlmPreset(id);
  if (!preset || !isSelectable(preset, input.support)) return null;
  return input.cachedModels[id]?.cached === true ? id : null;
}

/**
 * The preset a failed load (or a lost GPU) was about: what the hook reports, else a best guess
 * from what the UI saw (see `useRememberLoadAttempt`).
 */
export function failedPresetIdFor(input: {
  /** `studio.failedPresetId`; null (or absent) when the hook does not name one. */
  reported?: string | null;
  /** The last load the UI saw starting (module memory). */
  recalled: string | null;
  /** `params.model` of the newest "load-failed" toast (a preset short name), if any. */
  failedToastModel: string | null;
  lastLoadedPresetId: string | null;
  fallbackPresetId: string | null;
  recommendedPresetId: string;
}): string | null {
  const known = (id: string | null | undefined): string | null => (id ? (cardIdFor(id) ?? null) : null);
  const reported = known(input.reported);
  if (reported) return reported;
  const recalled = known(input.recalled);
  if (recalled) return recalled;
  if (input.failedToastModel) {
    const byName =
      VISIBLE_WEBLLM_PRESETS.find((p) => p.shortName === input.failedToastModel) ??
      WEBLLM_PRESETS.find((p) => isRetiredPreset(p) && p.shortName === input.failedToastModel);
    if (byName) return byName.id;
  }
  const last = known(input.lastLoadedPresetId);
  if (last && last !== known(input.fallbackPresetId)) return last;
  return known(input.recommendedPresetId);
}

/** `params.model` of the newest "load-failed" toast (the hook names the failed preset only there). */
export function latestFailedToastModel(
  toasts: ReadonlyArray<{ code: string; params?: Readonly<Record<string, string | number>> }>,
): string | null {
  for (let i = toasts.length - 1; i >= 0; i -= 1) {
    const toast = toasts[i];
    const model = toast?.code === "load-failed" ? toast.params?.model : undefined;
    if (typeof model === "string" && model) return model;
  }
  return null;
}

/** Inputs for {@link launcherView}. */
export type LauncherInput = ModelChoiceInput & {
  variant: "hero" | "modal";
  lastLoadedPresetId: string | null;
  /** The previous session's load never finished: show the warning. */
  lastLoadCrashed: boolean;
  /**
   * The launcher opened after such a crash (stays true once the warning is dismissed, so the
   * layout does not jump). Default: `lastLoadCrashed`.
   */
  afterCrash?: boolean;
  /**
   * The preset whose load crashed (null or absent: unknown). The launcher keeps the value it opened
   * with after the warning is dismissed, like `afterCrash`.
   */
  lastLoadCrashedPresetId?: string | null;
  hasError: boolean;
};

/** Which blocks the launcher shows (top to bottom). */
export type LauncherView = {
  gpu: GpuState;
  /**
   * The crash warning: "Loading {model} stopped this page last time, probably out of memory. Try a
   * smaller model." (`crashPresetId`), or "Last time the model didn't finish loading — try a
   * smaller one." when the model is unknown.
   */
  showCrash: boolean;
  /** The model the crash warning names (only while it shows); null for the unnamed warning. */
  crashPresetId: string | null;
  /** The WebGPU-unsupported callout; the server form and demo become primary. */
  showUnsupported: boolean;
  showProgress: boolean;
  showError: boolean;
  /**
   * "Continue with {model} · on this device [Start]" (hero only: in the picker the cards are always
   * shown with that model highlighted, so the primary button already says "Start {model}"). After a
   * crashed load, not for the model that crashed, nor for any model when that one is unknown (see
   * {@link crashRulesOut}): the cards (a lighter model highlighted) stay in view instead.
   */
  continuePresetId: string | null;
  /** The model cards are not shown at all (no WebGPU). */
  chooserHidden: boolean;
  /** The cards sit behind "Choose another model" until opened (hero with a continue row or progress). */
  chooserCollapsed: boolean;
  /** The server form starts expanded (no WebGPU, or the server backend is active). */
  serverExpanded: boolean;
};

export function launcherView(input: LauncherInput): LauncherView {
  const gpu = gpuState(input.support);
  const showProgress = input.loadingPresetId !== null;
  const showError = input.hasError && !showProgress;
  const crash: CrashInput = {
    lastLoadCrashed: input.afterCrash ?? input.lastLoadCrashed,
    lastLoadCrashedPresetId: input.lastLoadCrashedPresetId,
  };
  const candidate = showError ? null : continuePresetId(input);
  const continueId = candidate !== null && crashRulesOut(candidate, crash) ? null : candidate;
  const unsupported = gpu === "unsupported";
  const showCrash = input.lastLoadCrashed && !showProgress;
  return {
    gpu,
    showCrash,
    crashPresetId: showCrash ? crashedPresetId(crash) : null,
    showUnsupported: unsupported,
    showProgress,
    showError,
    continuePresetId: unsupported || input.variant === "modal" ? null : continueId,
    chooserHidden: unsupported,
    chooserCollapsed: input.variant === "hero" && !unsupported && (continueId !== null || showProgress),
    serverExpanded: unsupported || input.backendTab === "openai",
  };
}

// ---------------------------------------------------------------------------
// Model bar
// ---------------------------------------------------------------------------

export type ModelBarView =
  | { kind: "hidden" }
  | { kind: "loading" }
  | { kind: "error"; code: LoadErrorCode }
  | { kind: "continue"; presetId: string }
  | { kind: "choose" };

/**
 * What the bar above the composer shows in a non-empty chat: the progress while an
 * in-browser model loads — also while another backend answers meanwhile ("Try the demo while you
 * wait"), so the download stays in sight — else hidden when a model is ready, the load error,
 * "Continue with …" (after a crashed load, not with the model that crashed, nor with any model
 * when that one is unknown: the picker suggests a lighter model) or "Choose".
 */
export function modelBarView(
  input: ModelChoiceInput &
    Partial<CrashInput> & {
      modelReady: boolean;
      modelStatus: ModelStatus;
      errorCode: LoadErrorCode | null;
      lastLoadedPresetId: string | null;
    },
): ModelBarView {
  if (input.loadingPresetId !== null) return { kind: "loading" };
  if (input.modelReady) return { kind: "hidden" };
  if (input.modelStatus === "loading") return { kind: "loading" };
  if (input.errorCode && input.backendTab === "webgpu") return { kind: "error", code: input.errorCode };
  const candidate = continuePresetId(input);
  const crash: CrashInput = { lastLoadCrashed: input.lastLoadCrashed === true, lastLoadCrashedPresetId: input.lastLoadCrashedPresetId };
  const id = candidate !== null && crashRulesOut(candidate, crash) ? null : candidate;
  return id ? { kind: "continue", presetId: id } : { kind: "choose" };
}

// ---------------------------------------------------------------------------
// Downloads on metered connections
// ---------------------------------------------------------------------------

/** Downloads above this size ask once on a metered connection. */
export const LARGE_DOWNLOAD_MB = 1000;

/** `navigator.connection`, as far as it is read here. */
export type ConnectionLike = { saveData?: boolean; effectiveType?: string } | null | undefined;

/** Data saver on, or a slow cellular connection. */
export function isMeteredConnection(connection: ConnectionLike): boolean {
  if (!connection) return false;
  if (connection.saveData === true) return true;
  return connection.effectiveType === "slow-2g" || connection.effectiveType === "2g" || connection.effectiveType === "3g";
}

/** Ask "This downloads 1.4 GB. Continue?" before this download. */
export function needsDownloadConfirm(mb: number, metered: boolean, confirmed: boolean): boolean {
  return metered && !confirmed && mb > LARGE_DOWNLOAD_MB;
}

// ---------------------------------------------------------------------------
// Servers
// ---------------------------------------------------------------------------

/** Brand names of the provider presets (not translated); "custom" has a translated label instead. */
export const PROVIDER_NAMES: Readonly<Record<Exclude<OpenAiProviderPresetId, "custom">, string>> = {
  ollama: "Ollama",
  lmstudio: "LM Studio",
  llamacpp: "llama.cpp",
  openrouter: "OpenRouter",
  deepseek: "DeepSeek",
  openai: "OpenAI",
};

/** Provider presets that run on the user's computer (no key) and online services (key). */
export const LOCAL_PROVIDER_IDS: readonly OpenAiProviderPresetId[] = OPENAI_PROVIDER_PRESETS.filter((p) => !p.requiresApiKey).map(
  (p) => p.id,
);
export const CLOUD_PROVIDER_IDS: readonly OpenAiProviderPresetId[] = OPENAI_PROVIDER_PRESETS.filter((p) => p.requiresApiKey).map(
  (p) => p.id,
);

/** `host[:port]` of a server URL, or null when it does not parse. */
export function serverHost(url: string): string | null {
  const trimmed = typeof url === "string" ? url.trim() : "";
  if (!trimmed) return null;
  try {
    const host = new URL(trimmed).host;
    return host || null;
  } catch {
    return null;
  }
}

/** Loopback, `.localhost`, `.local` and private-network (RFC 1918) host names. */
export function isLocalHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h === "::1" || h === "0.0.0.0") return true;
  if (/^127\.\d+\.\d+\.\d+$/.test(h)) return true;
  if (/^10\.\d+\.\d+\.\d+$/.test(h) || /^192\.168\.\d+\.\d+$/.test(h)) return true;
  return /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(h);
}

/** The server runs on this computer or the local network ("Runs on …" instead of "Messages go to …"). */
export function isLocalServerUrl(url: string): boolean {
  try {
    return isLocalHostname(new URL(url.trim()).hostname);
  } catch {
    return false;
  }
}

/** A connection hint: `errors.connect.hint.<key>`, except "ollama" (the OllamaSetupHint component). */
export type ConnectHintKey = "ollama" | "lmstudio" | "llamacpp" | "cors" | "localNetwork";

/**
 * Hints under a failed connection: only when the server could not be reached. The
 * provider's own fix for Ollama / LM Studio / llama.cpp, else the CORS hint for a local server;
 * plus the local-network permission hint for local addresses.
 */
export function connectHints(code: ConnectErrorCode, presetId: string, url: string): ConnectHintKey[] {
  if (code !== "unreachable" && code !== "timeout") return [];
  const local = isLocalServerUrl(url);
  const hints: ConnectHintKey[] = [];
  if (presetId === "ollama" || presetId === "lmstudio" || presetId === "llamacpp") hints.push(presetId);
  else if (local) hints.push("cors");
  if (local) hints.push("localNetwork");
  return hints;
}

/** A form field a failed connection points at. */
export type ConnectField = "url" | "key";

/**
 * The field to fix after a failed connection (marked invalid, described by the error and focused):
 * the address for a missing URL or a 404, the API key for a missing or refused key when the form
 * shows a key field. Null for errors no field can fix (server down, timeout, bad reply…).
 */
export function connectErrorField(code: ConnectErrorCode | null | undefined, keyShown: boolean): ConnectField | null {
  if (code === "missing-url" || code === "not-found") return "url";
  if ((code === "missing-key" || code === "unauthorized") && keyShown) return "key";
  return null;
}

/** A terminal command for one family of systems. */
export type ShellCommand = { shell: "unix" | "windows"; command: string };

/**
 * How to start Ollama so this page may call it: `OLLAMA_ORIGINS` set to the page's origin,
 * then `ollama serve` — in sh syntax (macOS, Linux) and PowerShell syntax (Windows), the reader's
 * own system first.
 */
export function ollamaCommands(origin: string, windowsFirst: boolean): ShellCommand[] {
  const unix: ShellCommand = { shell: "unix", command: `OLLAMA_ORIGINS="${origin}" ollama serve` };
  const windows: ShellCommand = { shell: "windows", command: `$env:OLLAMA_ORIGINS="${origin}"; ollama serve` };
  return windowsFirst ? [windows, unix] : [unix, windows];
}

/**
 * The served model to use for `wanted` (what the form said): itself, a case-insensitive match,
 * its ":latest" tag or another tag of it (Ollama), else the first listed model. Null for no models.
 */
export function matchServerModel(wanted: string, models: readonly string[]): string | null {
  if (models.length === 0) return null;
  const w = typeof wanted === "string" ? wanted.trim() : "";
  if (w) {
    if (models.includes(w)) return w;
    const lower = w.toLowerCase();
    const found =
      models.find((m) => m.toLowerCase() === lower) ??
      models.find((m) => m.toLowerCase() === `${lower}:latest`) ??
      models.find((m) => m.toLowerCase().startsWith(`${lower}:`));
    if (found) return found;
  }
  return models[0] ?? null;
}

// ---------------------------------------------------------------------------
// Downloaded models and settings options
// ---------------------------------------------------------------------------

/** A listed or retired preset with weights in browser storage (complete or an interrupted download). */
export type DownloadedModel = {
  preset: WebLlmPreset;
  partial: boolean;
  /** Bytes stored (all of them, or the part saved so far). */
  bytes?: number;
  /** Bytes of the whole model, when known. */
  totalBytes?: number;
};

export function downloadedModels(cachedModels: CachedModels): DownloadedModel[] {
  const out: DownloadedModel[] = [];
  for (const preset of WEBLLM_PRESETS) {
    if (preset.hidden && !isRetiredPreset(preset)) continue;
    const info = cachedModels[preset.id];
    if (!info) continue;
    if (info.cached) {
      const bytes = info.bytes ?? info.totalBytes;
      out.push({ preset, partial: false, ...(typeof bytes === "number" ? { bytes, totalBytes: bytes } : {}) });
    } else if (typeof info.partialBytes === "number" && info.partialBytes > 0) {
      out.push({
        preset,
        partial: true,
        bytes: info.partialBytes,
        ...(typeof info.totalBytes === "number" ? { totalBytes: info.totalBytes } : {}),
      });
    }
  }
  return out;
}

/** Bytes all downloaded models take. */
export function totalDownloadedBytes(models: readonly DownloadedModel[]): number {
  return models.reduce((sum, m) => sum + (typeof m.bytes === "number" && m.bytes > 0 ? m.bytes : 0), 0);
}

/** "Send files in full up to" choices (tokens). */
export const INLINE_TOKEN_OPTIONS: readonly number[] = [2_000, 5_000, 10_000, 20_000];
/** Context window choices (tokens) for servers. */
export const CONTEXT_TOKEN_OPTIONS: readonly number[] = [4_096, 8_192, 16_384, 32_768, 65_536, 131_072];
/** In-browser models run with a 4,096-token context (web-llm presets). */
export const WEBGPU_CONTEXT_TOKENS = 4_096;

/** `options` plus `current` (a value set elsewhere, e.g. Nerd Mode), sorted. */
export function withCurrentOption(options: readonly number[], current: number): number[] {
  const set = new Set(options);
  if (typeof current === "number" && Number.isFinite(current) && current > 0) set.add(current);
  return [...set].sort((a, b) => a - b);
}
