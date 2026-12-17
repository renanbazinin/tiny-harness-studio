/**
 * The model and settings UI rendered with react-dom/server in every locale (en, ru, he, ar): the
 * launcher hero in each state (first visit, checking the GPU, no WebGPU, downloaded, partly
 * downloaded, downloading, loading a downloaded model, a failed load with a fallback, a crashed
 * load, named or not, of the model to continue with or of another), the model picker tabs, the
 * header pill, the model bar, the settings sections and the inline confirmation rows (a large
 * download, a load while another tab loads a model).
 *
 * Expected text is built with the app's own translator and formatters for the locale, so these tests
 * check which message and which numbers each state shows, not the wording. Every render must also
 * be clean: no console output, no unfilled {placeholder}, no "undefined" / "NaN", and model names
 * isolated with <bdi dir="ltr">.
 */
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { FEATURED_WEBLLM_PRESETS, getWebLlmPreset, VISIBLE_WEBLLM_PRESETS } from "../src/adapters";
import { InlineConfirm } from "../src/components/model/InlineConfirm";
import { ModelBar } from "../src/components/model/ModelBar";
import { ModelLauncher } from "../src/components/model/ModelLauncher";
import { ModelPickerModal } from "../src/components/model/ModelPickerModal";
import { ModelPill } from "../src/components/model/ModelPill";
import { OtherTabConfirm } from "../src/components/model/OtherTabNote";
import { forgetLoadAttempt, rememberLoadAttempt } from "../src/components/model/modelHooks";
import { serverHost } from "../src/components/model/modelUi";
import { OllamaSetupHint } from "../src/components/model/ServerConnectForm";
import { SettingsChat, SettingsData, SettingsModal, SettingsModel } from "../src/components/settings/SettingsModal";
import type { StudioState } from "../src/hooks/useStudioState";
import {
  createFormatters,
  createTranslator,
  LOCALE_INFO,
  splitTemplate,
  SUPPORTED_LOCALES,
  type Locale,
  type MessageKey,
} from "../src/i18n";
import { I18nProvider } from "../src/i18n/I18nProvider";
import { isolate } from "../src/lib/bidi";
import { advanceLoadProgress, createLoadProgress, loadProgressDisplay } from "../src/state/loadProgress";
import {
  chatWithMessages,
  checkingGpu,
  demo,
  firstVisit,
  GEMMA_2B,
  loadFailed,
  loading,
  MOCK_NOW,
  mockModelFields,
  mockStudioState,
  noWebGpu,
  QWEN_08B,
  QWEN_2B,
  readyEmpty,
  returnVisit,
  serverUnverified,
} from "./helpers/mockStudioState";

const MIB = 1024 * 1024;
const GEMMA3_1B = "gemma3-1b-it-q4f16_1-MLC";
const noop = (): void => undefined;

const FEATURED_IDS = new Set(FEATURED_WEBLLM_PRESETS.map((p) => p.id));
const OTHER_COUNT = VISIBLE_WEBLLM_PRESETS.filter((p) => !FEATURED_IDS.has(p.id)).length;

/** Gemma 2 2B partly downloaded (412 MB of 1400 MB saved), nothing else. */
const partial: StudioState = mockStudioState({
  cachedModels: { ...firstVisit.cachedModels, [GEMMA_2B]: { cached: false, partialBytes: 412 * MIB, totalBytes: 1400 * MIB } },
});

const QWEN3_4B = "Qwen3-4B-q4f16_1-MLC";
const QWEN3_4B_BYTES = 2158 * MIB;

/** Qwen 3 4B, no longer listed (Qwen 3.5 4B took its place), downloaded and loaded last time. */
const retiredReturn: StudioState = mockStudioState({
  ...mockModelFields({ backendTab: "webgpu", lastLoadedPresetId: QWEN3_4B }),
  autoLoadLastModel: false,
  cachedModels: { ...firstVisit.cachedModels, [QWEN3_4B]: { cached: true, bytes: QWEN3_4B_BYTES, totalBytes: QWEN3_4B_BYTES } },
});

/** As above, after it was removed: nothing downloaded, the last model still Qwen 3 4B. */
const retiredGone: StudioState = mockStudioState({
  ...mockModelFields({ backendTab: "webgpu", lastLoadedPresetId: QWEN3_4B }),
  autoLoadLastModel: false,
  cachedModels: firstVisit.cachedModels,
});

/** Qwen 3 4B lost the GPU during a reply (the hook names it). */
const retiredGpuLost: StudioState = mockStudioState({
  ...mockModelFields({ backendTab: "webgpu", webLlmStatus: "error", lastLoadedPresetId: QWEN3_4B }),
  webLlmError: { code: "device-lost", detail: "GPU device was lost." },
  failedPresetId: QWEN3_4B,
  fallbackPresetId: QWEN3_4B,
  cachedModels: retiredReturn.cachedModels,
});

/** The last load crashed the tab (the hook noticed at startup). */
const crashed: StudioState = mockStudioState({ lastLoadCrashed: true });

/** The tab crashed while loading Gemma 2 2B again, which is downloaded and was loaded before. */
const crashedReturn: StudioState = { ...returnVisit, lastLoadCrashed: true };

/** As above, the hook knowing it was Gemma 2 2B that crashed. */
const crashedReturnNamed: StudioState = mockStudioState({ ...returnVisit, lastLoadCrashed: true, lastLoadCrashedPresetId: GEMMA_2B });

/** Qwen 3.5 2B crashed the tab; Gemma 2 2B (downloaded) loaded fine before. */
const crashedOther: StudioState = mockStudioState({ ...returnVisit, lastLoadCrashed: true, lastLoadCrashedPresetId: QWEN_2B });

/** Gemma 2 2B was loaded and the GPU was lost during a reply: the hook offers it as the fallback. */
const gpuLost: StudioState = mockStudioState({
  ...mockModelFields({ backendTab: "webgpu", webLlmStatus: "error", lastLoadedPresetId: GEMMA_2B }),
  webLlmError: { code: "device-lost", detail: "GPU device was lost." },
  fallbackPresetId: GEMMA_2B,
  cachedModels: returnVisit.cachedModels,
});

/** The demo (opened from Settings) answers while Gemma 2 2B keeps downloading. */
const demoWhileLoading: StudioState = {
  ...loading,
  ...mockModelFields({ backendTab: "demo", loadingPresetId: GEMMA_2B }),
};

/** Qwen 3.5 0.8B (downloaded) loading from the browser cache, 20 s in. */
const loadingCached: StudioState = (() => {
  const startedAt = MOCK_NOW - 20_000;
  let progress = createLoadProgress({ startedAt, totalMB: 600, cachedHint: true });
  progress = advanceLoadProgress(progress, { progress: 0.5, text: "Loading model from cache[15/30]: 300MB loaded. 50% completed" }, MOCK_NOW - 5_000);
  return mockStudioState({
    ...mockModelFields({ backendTab: "webgpu", loadingPresetId: QWEN_08B }),
    loadProgress: progress,
    loadStartedAt: startedAt,
  });
})();

// ---------------------------------------------------------------------------
// Markup helpers
// ---------------------------------------------------------------------------

/** Text as react-dom escapes it. */
function esc(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

/** A technical string isolated with <Ltr>. */
function ltr(text: string): string {
  return `<bdi dir="ltr">${esc(text)}</bdi>`;
}

function shortName(presetId: string): string {
  const preset = getWebLlmPreset(presetId);
  if (!preset) throw new Error(`unknown preset ${presetId}`);
  return preset.shortName;
}

function occurrences(html: string, needle: string): number {
  return html.split(needle).length - 1;
}

function decode(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

type Tag = { name: string; attrs: Record<string, string> };

/** Every start tag with its (decoded) attributes, in document order. */
function tags(html: string): Tag[] {
  const out: Tag[] = [];
  for (const match of html.matchAll(/<([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>/g)) {
    const attrs: Record<string, string> = {};
    for (const attr of (match[2] ?? "").matchAll(/([^\s=/]+)(?:="([^"]*)")?/g)) {
      const name = attr[1];
      if (name) attrs[name] = decode(attr[2] ?? "");
    }
    out.push({ name: (match[1] ?? "").toLowerCase(), attrs });
  }
  return out;
}

function radios(html: string): Tag[] {
  return tags(html).filter((tag) => tag.attrs.role === "radio");
}

type Button = { attrs: Record<string, string>; inner: string };

/** Every <button> with its attributes and inner markup (buttons never nest). */
function buttons(html: string): Button[] {
  const out: Button[] = [];
  for (const match of html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)) {
    const tag = tags(`<button${match[1] ?? ""}>`)[0];
    out.push({ attrs: tag?.attrs ?? {}, inner: match[2] ?? "" });
  }
  return out;
}

/** The button whose markup contains `needle` (fails the test when there is none). */
function button(html: string, needle: string): Button {
  const found = buttons(html).find((b) => b.inner.includes(needle));
  if (!found) throw new Error(`no button containing ${JSON.stringify(needle)}`);
  return found;
}

/** Text content (tags stripped) of the element with this id, up to its first closing tag of the same name. */
function textOfId(html: string, id: string): string {
  const start = html.search(new RegExp(`<([a-z0-9]+)[^>]* id="${esc(id).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
  if (start < 0) throw new Error(`no element with id ${id}`);
  const name = /^<([a-z0-9]+)/.exec(html.slice(start))?.[1] ?? "";
  const end = html.indexOf(`</${name}>`, start);
  return decode(html.slice(start, end).replace(/<[^>]*>/g, ""));
}

/** The launcher's primary (commit) button. */
function primaryButton(html: string): Button | undefined {
  return buttons(html).find((b) => (b.attrs.class ?? "").split(" ").includes("ml-primary__button"));
}

function render(locale: Locale, node: ReactElement): string {
  const html = renderToStaticMarkup(<I18nProvider initialLocale={locale}>{node}</I18nProvider>);
  expect(html, "unfilled placeholder").not.toMatch(/\{[A-Za-z_][A-Za-z0-9_]*\}/);
  expect(html).not.toMatch(/\bundefined\b|\bNaN\b/);
  return html;
}

/** Translator, formatters and expected markup for one locale. */
function kit(locale: Locale) {
  const t = createTranslator(locale);
  const fmt = createFormatters(locale);
  /** `t(key, vars)` as rendered text. */
  const text = (key: MessageKey, vars?: Record<string, string | number>): string => esc(t(key, vars));
  /** The markup `rich(key, nodes)` renders: literal parts escaped, each placeholder replaced by `html[name]`. */
  const rich = (key: MessageKey, html: Record<string, string>): string =>
    splitTemplate(t.template(key))
      .map((part) => (typeof part === "string" ? esc(part) : (html[part.name] ?? `{${part.name}}`)))
      .join("");
  return { t, fmt, text, rich };
}

// ---------------------------------------------------------------------------
// Setup: fixed clock, no console output
// ---------------------------------------------------------------------------

let errorSpy: MockInstance<typeof console.error>;
let warnSpy: MockInstance<typeof console.warn>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(MOCK_NOW);
  forgetLoadAttempt();
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  const errors = errorSpy.mock.calls.map((call) => call.map(String).join(" "));
  const warnings = warnSpy.mock.calls.map((call) => call.map(String).join(" "));
  vi.restoreAllMocks();
  vi.useRealTimers();
  forgetLoadAttempt();
  expect(errors, "console.error").toEqual([]);
  expect(warnings, "console.warn").toEqual([]);
});

// ---------------------------------------------------------------------------
// Launcher hero
// ---------------------------------------------------------------------------

describe.each(SUPPORTED_LOCALES)("launcher hero (%s)", (locale) => {
  const { t, fmt, text, rich } = kit(locale);
  const hero = (studio: StudioState): string => render(locale, <ModelLauncher studio={studio} variant="hero" />);
  const gemma = shortName(GEMMA_2B);
  const qwenSmall = shortName(QWEN_08B);

  it("another tab is loading a model: a callout names it before the choice", () => {
    const html = hero({ ...firstVisit, otherTabLoading: { presetId: QWEN_2B } });
    expect(html).toContain('<div class="ml-callout ml-callout--warn" role="note">');
    expect(html).toContain(rich("model.otherTab", { model: ltr(shortName(QWEN_2B)) }));
    expect(html.indexOf(rich("model.otherTab", { model: ltr(shortName(QWEN_2B)) }))).toBeLessThan(html.indexOf('role="radio"'));
    expect(hero({ ...firstVisit, otherTabLoading: { presetId: null } })).toContain(text("model.otherTabUnknown"));
    expect(hero(firstVisit)).not.toContain('role="note"');
  });

  it("first visit: title, the suggested models with the recommendation highlighted, Download & start", () => {
    const html = hero(firstVisit);
    expect(html).toMatch(/<h1 [^>]*>/);
    expect(html).toContain(text("model.heroTitle"));
    expect(html).toContain(text("model.heroSubtitle"));

    const cards = radios(html);
    expect(cards.map((c) => c.attrs["data-preset-id"])).toEqual(FEATURED_WEBLLM_PRESETS.map((p) => p.id));
    expect(cards.filter((c) => c.attrs["aria-checked"] === "true").map((c) => c.attrs["data-preset-id"])).toEqual([GEMMA_2B]);
    expect(cards.filter((c) => c.attrs.tabindex === "0").map((c) => c.attrs["data-preset-id"])).toEqual([GEMMA_2B]);
    expect(occurrences(html, text("model.recommended"))).toBe(1);
    // The GPU adapter name only appears as the recommendation's tooltip.
    const adapter = firstVisit.webGpuSupport?.adapterName ?? "";
    expect(adapter).not.toBe("");
    expect(html).toContain(`title="${text("model.gpu", { name: adapter })}"`);
    expect(occurrences(html, esc(adapter))).toBe(1);

    for (const preset of FEATURED_WEBLLM_PRESETS) {
      expect(html).toContain(ltr(preset.shortName));
      expect(html).toContain(text(`model.role.${preset.id}` as MessageKey));
      expect(html).toContain(text("model.size.download", { size: fmt.megabytes(preset.downloadMB) }));
      expect(html).toContain(text(`model.fit.${preset.fit}`));
      expect(html).toContain(`title="${text("model.fitVram", { size: fmt.megabytes(preset.vramMB) })}"`);
      for (const feature of preset.features) expect(html).toContain(text(`model.feature.${feature}`));
    }

    const primary = primaryButton(html);
    expect(primary?.attrs.disabled).toBeUndefined();
    expect(primary?.inner).toContain(rich("model.action.download", { size: esc(fmt.megabytes(1400)) }));

    const all = button(html, text("model.allModels"));
    expect(all.attrs["aria-expanded"]).toBe("false");
    expect(all.inner).toContain(`>${esc(fmt.number(OTHER_COUNT))}</span>`);
    expect(button(html, text("model.serverLink")).attrs["aria-expanded"]).toBe("false");
    // The scripted demo starts from Settings only.
    expect(html).not.toMatch(/demo/i);
    expect(html).not.toContain('role="progressbar"');
    expect(html).not.toContain('role="alert"');
  });

  it("checking the GPU: status line, cards selectable, the primary button waits (disabled)", () => {
    const html = hero(checkingGpu);
    expect(html).toMatch(new RegExp(`role="status"[^>]*>(?:(?!</p>)[\\s\\S])*${text("model.checkingGpu")}`));
    const cards = radios(html);
    expect(cards).toHaveLength(FEATURED_WEBLLM_PRESETS.length);
    expect(cards.some((c) => c.attrs["aria-disabled"] !== undefined)).toBe(false);
    const primary = primaryButton(html);
    expect(primary?.attrs.disabled).toBe("");
    expect(primary?.inner).toContain(rich("model.action.download", { size: esc(fmt.megabytes(1400)) }));
  });

  it("no WebGPU: explanation with details, no cards, the server form open, no demo", () => {
    const html = hero(noWebGpu);
    expect(html).toContain(text("errors.load.webgpu-unsupported"));
    expect(html).toContain(`<pre dir="ltr">${esc("navigator.gpu is not available in this browser.")}</pre>`);
    expect(radios(html)).toHaveLength(0);
    expect(primaryButton(html)).toBeUndefined();

    expect(button(html, text("model.serverLink")).attrs["aria-expanded"]).toBe("true");
    expect(html).toContain("<form");
    for (const key of ["model.server.provider", "model.server.url", "model.server.model"] as const) {
      expect(html).toContain(`>${text(key)}</label>`);
    }
    const url = tags(html).find((tag) => tag.name === "input" && tag.attrs.type === "url");
    expect(url?.attrs.dir).toBe("ltr");
    const host = serverHost(noWebGpu.openAiConfig.baseUrl);
    expect(host).not.toBeNull();
    expect(html).toContain(rich("model.server.runsOn", { host: ltr(host ?? "") }));

    // The scripted demo starts from Settings only.
    expect(html).not.toMatch(/demo/i);
  });

  it("downloaded before: Continue with the last model, the cards behind Choose another model", () => {
    const html = hero(returnVisit);
    expect(html).toContain(rich("model.continue", { model: ltr(gemma) }));
    const start = button(html, text("model.bar.start"));
    expect(start.attrs.disabled).toBeUndefined();
    expect(button(html, text("model.chooseAnother")).attrs["aria-expanded"]).toBe("false");
    expect(radios(html)).toHaveLength(0);
    expect(primaryButton(html)).toBeUndefined();
  });

  it("partly downloaded: saved / total on the card and Resume & start with what is left", () => {
    const html = hero(partial);
    expect(html).toContain(text("model.size.partial", { saved: fmt.bytes(412 * MIB), total: fmt.bytes(1400 * MIB) }));
    expect(primaryButton(html)?.inner).toContain(rich("model.action.resume", { size: esc(fmt.bytes(988 * MIB)) }));
    expect(html).not.toContain(rich("model.continue", { model: ltr(gemma) }));
  });

  it("loading: one progress bar with amounts, time left and elapsed, Stop download, no demo link", () => {
    const progress = loading.loadProgress;
    if (!progress) throw new Error("the loading mock has no progress");
    const display = loadProgressDisplay(progress, MOCK_NOW);
    expect(display.code).toBe("downloading");
    const html = hero(loading);

    const bar = tags(html).find((tag) => tag.attrs.role === "progressbar");
    expect(bar?.attrs["aria-valuenow"]).toBe(String(display.percent));
    expect(bar?.attrs["aria-valuetext"]).toBe(fmt.percent(display.percent / 100));
    expect(bar?.attrs["aria-valuemin"]).toBe("0");
    expect(bar?.attrs["aria-valuemax"]).toBe("100");

    expect(html).toContain(rich("model.progress.label", { model: ltr(gemma) }));
    expect(html).toContain(text("model.progress.downloading"));
    const { doneMB, totalMB, etaSec } = display.params;
    expect(doneMB).toBeDefined();
    expect(totalMB).toBeDefined();
    expect(html).toContain(text("model.progress.amount", { done: fmt.megabytes(doneMB), total: fmt.megabytes(totalMB) }));
    if (etaSec !== undefined) expect(html).toContain(text("time.left", { duration: fmt.duration(etaSec * 1_000) }));
    expect(html).toContain(text("model.progress.elapsed", { duration: fmt.duration(display.params.elapsedSec * 1_000) }));

    expect(button(html, text("model.progress.stopDownload")).attrs.type).toBe("button");
    expect(html).toContain(text("model.progress.partsKept"));
    // The scripted demo starts from Settings only.
    expect(html).not.toMatch(/demo/i);
    expect(button(html, text("model.chooseAnother")).attrs["aria-expanded"]).toBe("false");
    expect(radios(html)).toHaveLength(0);
  });

  it("loading a downloaded model: Loading from this device, Cancel (nothing to keep), no demo link", () => {
    const progress = loadingCached.loadProgress;
    if (!progress) throw new Error("no progress");
    const display = loadProgressDisplay(progress, MOCK_NOW);
    expect(display.code).toBe("loading");
    const html = hero(loadingCached);
    expect(html).toContain(rich("model.progress.label", { model: ltr(qwenSmall) }));
    expect(html).toContain(text("model.progress.loadingCached"));
    expect(html).not.toContain(text("model.progress.downloading"));
    expect(tags(html).find((tag) => tag.attrs.role === "progressbar")?.attrs["aria-valuenow"]).toBe(String(display.percent));
    expect(button(html, text("common.cancel")).attrs.type).toBe("button");
    expect(html).not.toContain(text("model.progress.stopDownload"));
    expect(html).not.toContain(text("model.progress.partsKept"));
    // The scripted demo starts from Settings only.
    expect(html).not.toMatch(/demo/i);
  });

  it("load failed: the error with Try again, Back to the previous model, a smaller model highlighted", () => {
    const html = hero(loadFailed);
    // Already there when the launcher opens (another chat, a reload): shown, not announced again.
    expect(html).not.toContain('role="alert"');
    const group = tags(html).find((tag) => tag.attrs.role === "group" && tag.attrs["aria-labelledby"] !== undefined);
    expect(textOfId(html, group?.attrs["aria-labelledby"] ?? "")).toBe(t("errors.load.out-of-memory"));
    expect(html).toContain(rich("model.error.title", { model: ltr(gemma) }));
    expect(html).toContain(text("errors.load.out-of-memory"));
    expect(html).toContain(text("app.error.tryAgain"));
    const back = button(html, rich("model.error.backTo", { model: ltr(qwenSmall) }));
    expect(back.inner).toMatch(/class="[^"]*flip-rtl/);
    expect(html).toContain(text("model.error.smaller"));
    expect(html).toContain(`<pre dir="ltr">${esc(loadFailed.webLlmError?.detail ?? "")}</pre>`);

    // The model loaded before is retired: a smaller listed one is highlighted, to download.
    const checked = radios(html).filter((c) => c.attrs["aria-checked"] === "true");
    expect(checked.map((c) => c.attrs["data-preset-id"])).toEqual([GEMMA3_1B]);
    const primary = primaryButton(html);
    expect(primary?.attrs.disabled).toBeUndefined();
    expect(primary?.inner).toContain(rich("model.action.download", { size: esc(fmt.megabytes(getWebLlmPreset(GEMMA3_1B)?.downloadMB ?? 0)) }));
    expect(html).not.toContain(rich("model.continue", { model: ltr(qwenSmall) }));
  });

  it("after a crashed load: the warning (dismissable) and the lightest suggested model highlighted", () => {
    const html = hero(crashed);
    expect(html).toContain(text("model.crashWarning"));
    expect(tags(html).some((tag) => tag.name === "button" && tag.attrs["aria-label"] === t("common.close"))).toBe(true);
    const checked = radios(html).filter((c) => c.attrs["aria-checked"] === "true");
    expect(checked.map((c) => c.attrs["data-preset-id"])).toEqual([GEMMA3_1B]);
  });

  it("after a crashed load of a downloaded model: no 'Continue with' it; the cards open, the lightest highlighted", () => {
    const html = hero(crashedReturn);
    expect(html).toContain(text("model.crashWarning"));
    expect(html).not.toContain(rich("model.continue", { model: ltr(gemma) }));
    expect(html).not.toContain('class="ml-continue"');
    expect(buttons(html).some((b) => b.attrs["aria-expanded"] !== undefined && b.inner.includes(text("model.chooseAnother")))).toBe(false);
    const cards = radios(html);
    expect(cards).toHaveLength(FEATURED_WEBLLM_PRESETS.length);
    expect(cards.filter((c) => c.attrs["aria-checked"] === "true").map((c) => c.attrs["data-preset-id"])).toEqual([GEMMA3_1B]);
    const lightest = getWebLlmPreset(GEMMA3_1B);
    expect(primaryButton(html)?.inner).toContain(rich("model.action.download", { size: esc(fmt.megabytes(lightest?.downloadMB ?? 0)) }));
  });

  it("after a crashed load the hook can name: the warning names that model", () => {
    const html = hero(crashedReturnNamed);
    expect(html).toContain(rich("model.crashWarningNamed", { model: ltr(gemma) }));
    expect(html).not.toContain(text("model.crashWarning"));
    expect(html).not.toContain(rich("model.continue", { model: ltr(gemma) }));
    expect(tags(html).some((tag) => tag.name === "button" && tag.attrs["aria-label"] === t("common.close"))).toBe(true);
    // A model lighter than the one that crashed is highlighted.
    expect(radios(html).filter((c) => c.attrs["aria-checked"] === "true").map((c) => c.attrs["data-preset-id"])).toEqual([GEMMA3_1B]);
  });

  it("after another model crashed: Continue with the model that loaded fine before, the warning naming the other", () => {
    const html = hero(crashedOther);
    expect(html).toContain(rich("model.crashWarningNamed", { model: ltr(shortName(QWEN_2B)) }));
    expect(html).toContain(rich("model.continue", { model: ltr(gemma) }));
    expect(html).toContain('class="ml-continue"');
    expect(html.indexOf(rich("model.crashWarningNamed", { model: ltr(shortName(QWEN_2B)) }))).toBeLessThan(html.indexOf('class="ml-continue"'));
    // The cards wait behind "Choose another model", as on any return visit.
    expect(button(html, text("model.chooseAnother")).attrs["aria-expanded"]).toBe("false");
  });

  it("GPU lost during a reply: Try again reloads the model; no second 'Back to' the same model", () => {
    rememberLoadAttempt(GEMMA_2B);
    const html = hero(gpuLost);
    expect(html).toContain(rich("model.error.title", { model: ltr(gemma) }));
    expect(html).toContain(text("errors.load.device-lost"));
    expect(html).toContain(text("app.error.tryAgain"));
    expect(html).not.toContain(rich("model.error.backTo", { model: ltr(gemma) }));
    expect(html).toContain(text("model.error.smaller"));
  });

  it("download server out of reach: says so (not 'interrupted') and offers Try again", () => {
    const html = hero({ ...gpuLost, webLlmError: { code: "unreachable", detail: "Loading x failed: TypeError: Failed to fetch" } });
    expect(html).toContain(rich("model.error.title", { model: ltr(gemma) }));
    expect(html).toContain(text("errors.load.unreachable"));
    expect(html).not.toContain(text("errors.load.network"));
    expect(html).toContain(text("app.error.tryAgain"));
    expect(html).not.toContain(text("model.error.smaller"));
  });

  it("names the locale's own text, not English (except English itself)", () => {
    const html = hero(firstVisit);
    const english = createTranslator("en");
    if (locale === "en") return;
    expect(html).not.toContain(esc(english("model.heroTitle")));
    expect(html).not.toContain(esc(english("model.featured")));
  });
});

// ---------------------------------------------------------------------------
// Model picker
// ---------------------------------------------------------------------------

describe.each(SUPPORTED_LOCALES)("model picker (%s)", (locale) => {
  const { t, fmt, text, rich } = kit(locale);
  const picker = (studio: StudioState, initialTab?: "device" | "server"): string =>
    render(locale, <ModelPickerModal studio={studio} initialTab={initialTab} onClose={noop} />);

  it("On this device: the launcher without the hero, a server link, downloads, storage and the footer", () => {
    const html = picker(firstVisit);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toMatch(new RegExp(`<h2 [^>]*>${text("model.pickerTitle")}</h2>`));
    expect(html).not.toMatch(/<h1[\s>]/);

    const tabList = tags(html).filter((tag) => tag.attrs.role === "tab");
    expect(tabList).toHaveLength(2);
    expect(tabList.map((tab) => tab.attrs["aria-selected"])).toEqual(["true", "false"]);
    expect(button(html, text("common.onThisDevice")).attrs["aria-selected"]).toBe("true");
    expect(button(html, text("model.server.tab")).attrs["aria-selected"]).toBe("false");

    expect(html).toMatch(new RegExp(`<h3 [^>]*>${text("model.featured")}</h3>`));
    expect(radios(html)).toHaveLength(FEATURED_WEBLLM_PRESETS.length);
    expect(button(html, text("model.serverLink")).attrs["aria-expanded"]).toBeUndefined();
    expect(html).not.toContain("<form");

    expect(html).toContain(text("model.downloaded.title"));
    expect(html).toContain(text("model.downloaded.empty"));
    const storage = firstVisit.storageEstimate;
    expect(storage).not.toBeNull();
    expect(html).toContain(text("model.storage", { used: fmt.bytes(storage?.usage), quota: fmt.bytes(storage?.quota) }));
    // The scripted demo starts from Settings only.
    expect(html).not.toMatch(/demo/i);
    expect(html).toContain(text("common.settings"));
  });

  it("model cards: the recommendation and Loading / In use reach screen readers through aria-describedby", () => {
    const describedBy = (html: string, presetId: string): string[] => {
      const card = radios(html).find((c) => c.attrs["data-preset-id"] === presetId);
      if (!card) throw new Error(`no card for ${presetId}`);
      return (card.attrs["aria-describedby"] ?? "").split(" ");
    };
    const texts = (html: string, presetId: string): string[] => describedBy(html, presetId).map((id) => textOfId(html, id));

    const first = picker(firstVisit);
    const recommended = texts(first, GEMMA_2B);
    expect(recommended[0]).toBe(t("model.recommended"));
    expect(recommended).toHaveLength(2);
    expect(recommended[1]).toContain(t(`model.role.${GEMMA_2B}` as MessageKey));
    expect(describedBy(first, GEMMA3_1B)).toHaveLength(1);

    expect(texts(picker(loading), GEMMA_2B).slice(0, 2)).toEqual([t("model.recommended"), t("common.loading")]);
    expect(texts(picker(readyEmpty), GEMMA_2B).slice(0, 2)).toEqual([t("model.recommended"), t("model.inUse")]);
  });

  it("model cards: the fit is the last segment, with the GPU memory in its tooltip and for screen readers", () => {
    const html = picker(firstVisit);
    const preset = getWebLlmPreset(GEMMA_2B);
    if (!preset) throw new Error("no Gemma preset");
    const vram = text("model.fitVram", { size: fmt.megabytes(preset.vramMB) });
    expect(html).toContain(
      `<span class="ml-seg ml-card__fit" title="${vram}">${text(`model.fit.${preset.fit}`)}<span class="ui-visually-hidden"> ${vram}</span></span></span>`,
    );
  });

  it("Server or API: the form with its introduction", () => {
    const html = picker(firstVisit, "server");
    expect(button(html, text("model.server.tab")).attrs["aria-selected"]).toBe("true");
    expect(html).toContain("<form");
    expect(html).toContain(text("model.server.intro"));
    expect(html).toContain(text("common.connect"));
    expect(radios(html)).toHaveLength(0);
  });

  it("no WebGPU: Connect a server instead is the main action", () => {
    const html = picker(noWebGpu);
    expect(button(html, text("model.useServerInstead")).attrs.class).toContain("ml-btn--primary");
    expect(radios(html)).toHaveLength(0);
  });

  it("downloaded model: highlighted with Start (no second Continue row), listed with its size and Remove", () => {
    const html = picker(returnVisit);
    const gemma = shortName(GEMMA_2B);
    expect(html).not.toContain(rich("model.continue", { model: ltr(gemma) }));
    const cards = radios(html);
    expect(cards).toHaveLength(FEATURED_WEBLLM_PRESETS.length);
    expect(cards.filter((c) => c.attrs["aria-checked"] === "true").map((c) => c.attrs["data-preset-id"])).toEqual([GEMMA_2B]);
    expect(primaryButton(html)?.inner).toContain(rich("model.start", { model: ltr(gemma) }));
    expect(html).toContain(text("model.size.downloaded"));
    const bytes = returnVisit.cachedModels[GEMMA_2B]?.bytes;
    expect(bytes).toBeGreaterThan(0);
    expect(html).toContain(`>${esc(fmt.bytes(bytes))}</span>`);
    const remove = tags(html).find((tag) => tag.attrs["aria-label"] === t("model.downloaded.remove", { model: isolate(gemma) }));
    expect(remove).toBeDefined();
    expect(remove?.attrs.disabled).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Header pill
// ---------------------------------------------------------------------------

describe.each(SUPPORTED_LOCALES)("model pill (%s)", (locale) => {
  const { fmt, text, rich } = kit(locale);
  const pill = (studio: StudioState): { html: string; attrs: Record<string, string> } => {
    const html = render(locale, <ModelPill studio={studio} onClick={noop} />);
    const tag = tags(html)[0];
    expect(tag?.name).toBe("button");
    return { html, attrs: tag?.attrs ?? {} };
  };

  it("no model: Choose model, opens a dialog", () => {
    const { html, attrs } = pill(firstVisit);
    expect(attrs["data-status"]).toBe("none");
    expect(attrs["aria-haspopup"]).toBe("dialog");
    expect(attrs.title).toBe(decode(text("model.pill.change")));
    expect(html).toContain(text("model.choose"));
  });

  it("loading: the model and the percentage", () => {
    const progress = loading.loadProgress;
    if (!progress) throw new Error("the loading mock has no progress");
    const percent = loadProgressDisplay(progress).percent;
    const { html, attrs } = pill(loading);
    expect(attrs["data-status"]).toBe("loading");
    expect(html).toContain(rich("model.pill.loading", { model: ltr(shortName(GEMMA_2B)), percent: esc(fmt.percent(percent / 100)) }));
  });

  it("ready: the model name, with Ready for screen readers", () => {
    const { html, attrs } = pill(readyEmpty);
    expect(attrs["data-status"]).toBe("ready");
    expect(html).toContain(ltr(shortName(GEMMA_2B)));
    expect(html).toMatch(new RegExp(`class="ui-visually-hidden"> ${text("model.status.ready")}</span>`));
  });

  it("server not tested yet: the model with Not tested yet", () => {
    const { html, attrs } = pill(serverUnverified);
    expect(attrs["data-status"]).toBe("unverified");
    expect(attrs.title).toBe(decode(text("model.status.unverified")));
    expect(html).toContain(ltr(serverUnverified.modelShortLabel));
  });

  it("load failed and demo", () => {
    const failed = pill(loadFailed);
    expect(failed.attrs["data-status"]).toBe("error");
    expect(failed.html).toContain(text("model.status.error"));
    const scripted = pill(demo);
    expect(scripted.attrs["data-status"]).toBe("demo");
    expect(scripted.html).toContain(text("app.model.demo"));
    expect(scripted.html).not.toContain("data-busy");
  });

  it("demo while a model downloads: Demo · the model and its percentage, with a busy dot", () => {
    const progress = demoWhileLoading.loadProgress;
    if (!progress) throw new Error("no progress");
    const percent = loadProgressDisplay(progress).percent;
    const { html, attrs } = pill(demoWhileLoading);
    expect(attrs["data-status"]).toBe("demo");
    expect(html).toContain(rich("model.pill.demoLoading", { model: ltr(shortName(GEMMA_2B)), percent: esc(fmt.percent(percent / 100)) }));
    expect(tags(html).find((tag) => (tag.attrs.class ?? "").includes("ml-dot"))?.attrs["data-busy"]).toBe("true");
    expect(html).toMatch(new RegExp(`class="ui-visually-hidden"> ${text("common.loading")}</span>`));
  });
});

// ---------------------------------------------------------------------------
// Model bar
// ---------------------------------------------------------------------------

describe.each(SUPPORTED_LOCALES)("model bar (%s)", (locale) => {
  const { t, text, rich } = kit(locale);
  const bar = (studio: StudioState): string => render(locale, <ModelBar studio={studio} onOpenPicker={noop} />);

  it("downloaded model: Continue with it [Start], or Start & send with a draft", () => {
    const html = bar(returnVisit);
    expect(html).toContain('data-kind="continue"');
    expect(html).toContain(rich("model.continue", { model: ltr(shortName(GEMMA_2B)) }));
    expect(button(html, text("model.bar.start")).attrs.class).toContain("ml-btn--primary");
    // "Choose another model" folds into its icon below 600 px: the label stays for screen readers, the title names it.
    const another = button(html, text("model.chooseAnother"));
    expect(another.attrs.title).toBe(t("model.chooseAnother"));
    expect(another.inner).toContain(`<span class="ml-bar__another-label">${text("model.chooseAnother")}</span>`);
    expect(another.inner).toMatch(/<svg[^>]*class="[^"]*ml-bar__another-icon[^"]*"[^>]*aria-hidden="true"/);
    // The text (cut with an ellipsis below 600 px), then the buttons.
    expect(html).toContain(`<p class="ml-bar__text">${rich("model.continue", { model: ltr(shortName(GEMMA_2B)) })}</p>`);
    expect(html).toContain('<div class="ml-actions ml-bar__actions">');

    const withDraft = bar({ ...returnVisit, inputText: "Hello" });
    expect(withDraft).toContain(text("model.bar.startAndSend"));
  });

  it("loading: compact progress with Stop download (its icon below 600 px, the tooltip saying the parts are kept)", () => {
    const html = bar(loading);
    expect(html).toContain('data-kind="loading"');
    expect(html).toContain('role="progressbar"');
    const stop = button(html, text("model.progress.stopDownload"));
    expect(stop.attrs.title).toBe(t("model.progress.stopDownloadHint"));
    expect(stop.attrs.class).toContain("ml-progress__cancel");
    expect(stop.inner).toContain(`<span class="ml-progress__cancel-label">${text("model.progress.stopDownload")}</span>`);
    expect(stop.inner).toMatch(/<svg[^>]*class="[^"]*ml-progress__cancel-icon[^"]*"[^>]*aria-hidden="true"/);
    // The title over the status in one block, then the percent, then the button.
    const summary = html.indexOf('<div class="ml-progress__summary">');
    expect(summary).toBeGreaterThan(0);
    expect(html.indexOf(rich("model.progress.label", { model: ltr(shortName(GEMMA_2B)) }))).toBeGreaterThan(summary);
    expect(html.indexOf('class="ml-progress__percent"')).toBeGreaterThan(html.indexOf('class="ml-progress__status"'));
    expect(html.indexOf("ml-progress__cancel")).toBeGreaterThan(html.indexOf('class="ml-progress__percent"'));

    // A downloaded model loading: Cancel, named the same way.
    const cancel = button(bar(loadingCached), text("common.cancel"));
    expect(cancel.attrs.title).toBe(t("common.cancel"));
    expect(cancel.inner).toContain(`<span class="ml-progress__cancel-label">${text("common.cancel")}</span>`);
  });

  it("load failed: the error and its actions, without the launcher title", () => {
    const html = bar(loadFailed);
    expect(html).toContain('data-kind="error"');
    expect(html).not.toContain('role="alert"');
    const group = tags(html).find((tag) => tag.attrs.role === "group" && tag.attrs["aria-labelledby"] !== undefined);
    expect(textOfId(html, group?.attrs["aria-labelledby"] ?? "")).toBe(t("errors.load.out-of-memory"));
    expect(html).toContain(text("errors.load.out-of-memory"));
    expect(html).not.toContain(rich("model.error.title", { model: ltr(shortName(GEMMA_2B)) }));
    expect(html).toContain(text("app.error.tryAgain"));
    expect(html).toContain(rich("model.error.backTo", { model: ltr(shortName(QWEN_08B)) }));
    expect(html).toContain(text("model.error.smaller"));
  });

  it("GPU lost: Try again (no 'Back to' the same model) and a smaller model", () => {
    rememberLoadAttempt(GEMMA_2B);
    const html = bar(gpuLost);
    expect(html).toContain(text("errors.load.device-lost"));
    expect(buttons(html).map((b) => decode(b.inner))).toEqual([t("app.error.tryAgain"), t("model.error.smaller")]);
  });

  it("out of memory or GPU lost on the lightest model: no smaller model to offer", () => {
    // Gemma 3 1B is the lightest listed model (the pick for phones): the picker would open on it again.
    for (const state of [{ ...loadFailed, failedPresetId: GEMMA3_1B }, { ...gpuLost, failedPresetId: GEMMA3_1B }]) {
      const labels = buttons(bar(state)).map((b) => decode(b.inner));
      expect(labels).toContain(t("app.error.tryAgain"));
      expect(labels).not.toContain(t("model.error.smaller"));
    }
  });

  it("GPU lost: the model the hook names wins over the UI's memory of the last load", () => {
    rememberLoadAttempt(QWEN_2B);
    const html = bar({ ...gpuLost, failedPresetId: GEMMA_2B });
    expect(buttons(html).map((b) => decode(b.inner))).toEqual([t("app.error.tryAgain"), t("model.error.smaller")]);
    // Without it the guess (Qwen 3.5 2B) would offer a second way back to Gemma.
    expect(bar({ ...gpuLost, failedPresetId: null })).toContain(rich("model.error.backTo", { model: ltr(shortName(GEMMA_2B)) }));
  });

  it("demo while a model downloads: the compact progress stays in sight", () => {
    const html = bar(demoWhileLoading);
    expect(html).toContain('data-kind="loading"');
    expect(html).toContain('role="progressbar"');
    expect(html).toContain(rich("model.progress.label", { model: ltr(shortName(GEMMA_2B)) }));
  });

  it("after a crashed load: Choose model rather than Continue with the model that crashed", () => {
    for (const studio of [crashedReturn, crashedReturnNamed]) {
      const html = bar(studio);
      expect(html).toContain('data-kind="choose"');
      expect(html).not.toContain(rich("model.continue", { model: ltr(shortName(GEMMA_2B)) }));
    }
  });

  it("after another model crashed: Continue with the model that loaded fine before", () => {
    const html = bar(crashedOther);
    expect(html).toContain('data-kind="continue"');
    expect(html).toContain(rich("model.continue", { model: ltr(shortName(GEMMA_2B)) }));
  });

  it("another tab is loading a model: a line names it, whatever the bar offers", () => {
    const elsewhere = { otherTabLoading: { presetId: QWEN_2B } };
    for (const [kind, studio] of [["continue", returnVisit], ["choose", firstVisit], ["error", loadFailed]] as const) {
      const html = bar({ ...studio, ...elsewhere });
      expect(html, kind).toContain(`data-kind="${kind}"`);
      expect(html, kind).toContain(`<p class="ml-bar__note" role="note">`);
      expect(html, kind).toContain(rich("model.otherTab", { model: ltr(shortName(QWEN_2B)) }));
    }
    expect(bar({ ...returnVisit, otherTabLoading: { presetId: null } })).toContain(text("model.otherTabUnknown"));
    expect(bar(returnVisit)).not.toContain("ml-bar__note");
  });

  it("nothing downloaded: No model loaded [Choose model]; hidden when a model is ready", () => {
    const html = bar(firstVisit);
    expect(html).toContain('data-kind="choose"');
    expect(html).toContain(text("model.noModel"));
    expect(button(html, text("model.choose")).attrs.class).toContain("ml-btn--primary");
    expect(bar(chatWithMessages)).toBe("");
  });
});

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

describe.each(SUPPORTED_LOCALES)("settings (%s)", (locale) => {
  const { t, fmt, text } = kit(locale);

  it("dialog: five tabs, General first with the languages in their own names", () => {
    const html = render(locale, <SettingsModal studio={firstVisit} onClose={noop} onOpenModelPicker={noop} />);
    expect(html).toContain('role="dialog"');
    expect(html).toMatch(new RegExp(`<h2 [^>]*>${text("common.settings")}</h2>`));
    const tabList = tags(html).filter((tag) => tag.attrs.role === "tab");
    expect(tabList.map((tab) => tab.attrs["aria-selected"])).toEqual(["true", "false", "false", "false", "false"]);
    for (const key of ["settings.general", "settings.model", "settings.chat", "settings.data", "settings.guide"] as const) {
      expect(html).toContain(text(key));
    }
    const options = tags(html).filter((tag) => tag.name === "option" && tag.attrs.lang !== undefined);
    expect(options.map((o) => o.attrs.value)).toEqual([...SUPPORTED_LOCALES]);
    for (const code of SUPPORTED_LOCALES) {
      const option = options.find((o) => o.attrs.value === code);
      expect(option?.attrs.dir).toBe(LOCALE_INFO[code].dir);
      expect(html).toContain(`>${esc(LOCALE_INFO[code].nativeName)}</option>`);
    }
    expect(options.find((o) => o.attrs.selected !== undefined)?.attrs.value).toBe(locale);
    expect(html).toContain(text("settings.language.hint"));
    expect(html).toContain(text("common.done"));
  });

  it("model: the loaded model with Unload and Change, auto-load, the download in use", () => {
    const html = render(locale, <SettingsModel studio={readyEmpty} onOpenModelPicker={noop} />);
    const gemma = shortName(GEMMA_2B);
    expect(html).toContain(ltr(gemma));
    expect(html).toContain(text("model.status.ready"));
    expect(html).toContain(text("common.onThisDevice"));
    expect(html).toContain(text("settings.model.unload"));
    expect(html).toContain(text("model.pill.change"));
    expect(html).toContain(text("settings.model.unloadHint"));
    const autoLoad = tags(html).find((tag) => tag.attrs.role === "switch");
    expect(autoLoad?.attrs["aria-checked"]).toBe("true");
    expect(html).toContain(text("settings.model.autoLoad"));
    expect(html).toContain(text("model.inUse"));
    const remove = tags(html).find((tag) => tag.attrs["aria-label"] === t("model.downloaded.remove", { model: isolate(gemma) }));
    expect(remove?.attrs.disabled).toBe("");
  });

  it("model: Stop loading while a model loads; the server and its host otherwise", () => {
    const loadingHtml = render(locale, <SettingsModel studio={loading} onOpenModelPicker={noop} />);
    expect(loadingHtml).toContain(text("settings.model.stopLoading"));
    const percent = loading.loadProgress ? loadProgressDisplay(loading.loadProgress).percent : 0;
    expect(loadingHtml).toContain(text("model.status.loading", { percent: fmt.percent(percent / 100) }));

    const serverHtml = render(locale, <SettingsModel studio={serverUnverified} onOpenModelPicker={noop} />);
    expect(serverHtml).toContain(text("model.status.unverified"));
    expect(serverHtml).toContain(ltr(serverHost(serverUnverified.openAiConfig.baseUrl) ?? ""));
    expect(serverHtml).not.toContain(text("settings.model.unload"));
  });

  it("chat: Think, custom instructions (UI direction while empty, then auto) and Advanced collapsed", () => {
    const html = render(locale, <SettingsChat studio={firstVisit} onClose={noop} />);
    expect(html).toContain(text("settings.chat.think"));
    expect(html).toContain(text("settings.chat.thinkHint"));
    const textarea = tags(html).find((tag) => tag.name === "textarea");
    // An empty dir="auto" field is left-to-right: the he/ar placeholder would sit on the left.
    expect(textarea?.attrs.dir).toBe(LOCALE_INFO[locale].dir);
    expect(textarea?.attrs.placeholder).toBe(t("settings.chat.instructionsPlaceholder"));
    const written = mockStudioState({ config: { ...firstVisit.config, customSystemPrompt: "Answer briefly." } });
    const filled = tags(render(locale, <SettingsChat studio={written} onClose={noop} />)).find((tag) => tag.name === "textarea");
    expect(filled?.attrs.dir).toBe("auto");
    expect(button(html, text("settings.advanced")).attrs["aria-expanded"]).toBe("false");
    expect(html).not.toContain(text("settings.advanced.nerd"));
  });

  it("chat: Think is locked while a reply runs (it would change the running engine), and says why", () => {
    const thinkSwitch = (html: string): Record<string, string> | undefined =>
      tags(html).find((tag) => tag.attrs.role === "switch" && textOfId(html, tag.attrs["aria-labelledby"] ?? "") === t("settings.chat.think"))
        ?.attrs;
    const idle = render(locale, <SettingsChat studio={firstVisit} onClose={noop} />);
    expect(thinkSwitch(idle)?.disabled).toBeUndefined();
    expect(idle).not.toContain(text("settings.chat.thinkBusy"));

    const running = render(locale, <SettingsChat studio={{ ...chatWithMessages, isRunning: true }} onClose={noop} />);
    const attrs = thinkSwitch(running);
    expect(attrs?.disabled).toBe("");
    expect(textOfId(running, attrs?.["aria-describedby"] ?? "")).toBe(`${t("settings.chat.thinkHint")} ${t("settings.chat.thinkBusy")}`);
  });

  it("data: the row titles can take focus when their button is disabled after the action", () => {
    const html = render(locale, <SettingsData studio={returnVisit} />);
    const titles = tags(html).filter((tag) => tag.name === "h3" && tag.attrs.class === "st-item__title" && tag.attrs.tabindex === "-1");
    expect(titles).toHaveLength(2);
    expect(html).toContain(`>${text("settings.data.deleteChats")}</h3>`);
    expect(html).toContain(`>${text("settings.data.removeModels")}</h3>`);
  });

  it("data: export, delete all chats (counted) and remove models (blocked while one is loaded)", () => {
    const html = render(locale, <SettingsData studio={chatWithMessages} />);
    expect(button(html, text("common.export")).attrs.disabled).toBeUndefined();
    expect(html).toContain(text("settings.data.exportHint"));
    expect(html).toContain(text("settings.data.chatCount", { count: chatWithMessages.conversations.length }));
    expect(button(html, text("common.delete")).attrs.disabled).toBeUndefined();
    expect(html).toContain(text("settings.data.unloadFirst"));
    expect(button(html, text("common.remove")).attrs.disabled).toBe("");

    const empty = render(locale, <SettingsData studio={firstVisit} />);
    expect(button(empty, text("common.export")).attrs.disabled).toBe("");
    expect(empty).toContain(text("settings.data.exportNone"));
    expect(empty).toContain(text("settings.data.noChats"));
    expect(button(empty, text("common.delete")).attrs.disabled).toBe("");
    expect(empty).toContain(text("model.downloaded.empty"));
  });

  it("data: the size of the downloads when nothing is loaded", () => {
    const html = render(locale, <SettingsData studio={returnVisit} />);
    const bytes = returnVisit.cachedModels[GEMMA_2B]?.bytes ?? 0;
    expect(html).toContain(text("settings.data.modelsSize", { size: fmt.bytes(bytes) }));
    expect(button(html, text("common.remove")).attrs.disabled).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// A retired model (Qwen 3 4B)
// ---------------------------------------------------------------------------

describe.each(SUPPORTED_LOCALES)("a retired model still downloaded (%s)", (locale) => {
  const { t, fmt, text, rich } = kit(locale);
  const name = shortName(QWEN3_4B);
  const hero = (studio: StudioState): string => render(locale, <ModelLauncher studio={studio} variant="hero" />);
  const picker = (studio: StudioState): string =>
    render(locale, <ModelPickerModal studio={studio} initialTab="device" onClose={noop} />);
  const bar = (studio: StudioState): string => render(locale, <ModelBar studio={studio} onOpenPicker={noop} />);
  const count = (n: number): string => `<span class="ml-count">${esc(fmt.number(n))}</span>`;

  it("launcher: Continue with it [Start]", () => {
    const html = hero(retiredReturn);
    expect(html).toContain(rich("model.continue", { model: ltr(name) }));
    expect(button(html, text("model.bar.start")).attrs.disabled).toBeUndefined();
  });

  it("picker: highlighted in All models (one more) with Start, and in Downloaded models with its size and Remove", () => {
    const html = picker(retiredReturn);
    expect(html).toContain(count(OTHER_COUNT + 1));
    const cards = radios(html);
    expect(cards.map((c) => c.attrs["data-preset-id"])).toContain(QWEN3_4B);
    expect(cards.filter((c) => c.attrs["aria-checked"] === "true").map((c) => c.attrs["data-preset-id"])).toEqual([QWEN3_4B]);
    expect(primaryButton(html)?.inner).toContain(rich("model.start", { model: ltr(name) }));
    expect(html).toContain(`>${esc(fmt.bytes(QWEN3_4B_BYTES))}</span>`);
    const remove = tags(html).find((tag) => tag.attrs["aria-label"] === t("model.downloaded.remove", { model: isolate(name) }));
    expect(remove?.attrs.disabled).toBeUndefined();
  });

  it("removed: no card, no Continue, the recommendation highlighted", () => {
    const html = picker(retiredGone);
    expect(html).toContain(count(OTHER_COUNT));
    expect(radios(html).map((c) => c.attrs["data-preset-id"])).not.toContain(QWEN3_4B);
    expect(html).not.toContain(ltr(name));
    expect(hero(retiredGone)).not.toContain(rich("model.continue", { model: ltr(name) }));
    expect(bar(retiredGone)).toContain('data-kind="choose"');
  });

  it("model bar: Continue with it", () => {
    const html = bar(retiredReturn);
    expect(html).toContain('data-kind="continue"');
    expect(html).toContain(rich("model.continue", { model: ltr(name) }));
  });

  it("GPU lost: the error names it; Try again (no 'Back to' it) and a smaller model", () => {
    const html = hero(retiredGpuLost);
    expect(html).toContain(rich("model.error.title", { model: ltr(name) }));
    expect(html).toContain(text("app.error.tryAgain"));
    expect(html).not.toContain(rich("model.error.backTo", { model: ltr(name) }));
    expect(html).toContain(text("model.error.smaller"));
    expect(buttons(bar(retiredGpuLost)).map((b) => decode(b.inner))).toEqual([t("app.error.tryAgain"), t("model.error.smaller")]);
  });

  it("data: counts its size, and Remove downloaded models is enabled", () => {
    const html = render(locale, <SettingsData studio={retiredReturn} />);
    expect(html).toContain(text("settings.data.modelsSize", { size: fmt.bytes(QWEN3_4B_BYTES) }));
    expect(button(html, text("common.remove")).attrs.disabled).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Inline confirmation
// ---------------------------------------------------------------------------

describe.each(SUPPORTED_LOCALES)("inline confirmation (%s)", (locale) => {
  const { t, fmt, text } = kit(locale);

  it("a group named by its question, with the action and Cancel", () => {
    const question = t("model.metered", { size: fmt.megabytes(1400) });
    const html = render(
      locale,
      <InlineConfirm tone="primary" message={question} confirmLabel={t("common.download")} onConfirm={noop} onCancel={noop} />,
    );
    const group = tags(html).find((tag) => tag.attrs.role === "group");
    const labelId = group?.attrs["aria-labelledby"];
    expect(labelId).toBeTruthy();
    expect(html).toContain(`<p id="${esc(labelId ?? "")}" class="ml-confirm__text">${esc(question)}</p>`);
    expect(button(html, text("common.download")).attrs.class).toContain("ml-btn--primary");
    expect(button(html, text("common.cancel")).attrs.type).toBe("button");
  });

  it("another tab loads a model: names it (isolated), Load here anyway and Cancel", () => {
    const { rich } = kit(locale);
    const html = render(locale, <OtherTabConfirm load={{ presetId: QWEN_2B }} onConfirm={noop} onCancel={noop} />);
    const group = tags(html).find((tag) => tag.attrs.role === "group");
    const labelId = group?.attrs["aria-labelledby"] ?? "";
    expect(labelId).not.toBe("");
    expect(html).toContain(
      `<p id="${esc(labelId)}" class="ml-confirm__text">${rich("model.otherTabConfirm", { model: ltr(shortName(QWEN_2B)) })}</p>`,
    );
    expect(textOfId(html, labelId)).toBe(t("model.otherTabConfirm", { model: shortName(QWEN_2B) }));
    const anyway = button(html, text("model.loadAnyway"));
    expect(anyway.attrs.class).toContain("ml-btn--primary");
    expect(buttons(html).map((b) => decode(b.inner))).toEqual([t("model.loadAnyway"), t("common.cancel")]);
  });

  it("another tab loads an unnamed model (or just finished): the same question without a name", () => {
    for (const load of [{ presetId: null }, null]) {
      const html = render(locale, <OtherTabConfirm load={load} onConfirm={noop} onCancel={noop} className="ml-bar__confirm" />);
      expect(html).toContain(text("model.otherTabConfirmUnknown"));
      expect(html).toContain('class="ml-confirm ml-bar__confirm"');
      expect(html).not.toContain("<bdi");
    }
  });
});

// ---------------------------------------------------------------------------
// Ollama setup hint
// ---------------------------------------------------------------------------

describe.each(SUPPORTED_LOCALES)("Ollama setup hint (%s)", (locale) => {
  const { t, text } = kit(locale);
  const origin = "http://localhost:5180";

  it("says what to do, then each shell's whole command as copyable left-to-right code", () => {
    const html = render(locale, <OllamaSetupHint origin={origin} windowsFirst={false} />);
    expect(html).toContain(`<p>${text("model.server.ollamaHint")}</p>`);
    const groups = tags(html).filter((tag) => tag.attrs.role === "group");
    expect(groups.map((g) => textOfId(html, g.attrs["aria-labelledby"] ?? ""))).toEqual([
      t("model.server.shell.unix"),
      t("model.server.shell.windows"),
    ]);
    expect(html).toContain(`<code class="ml-command__code" dir="ltr">${esc(`OLLAMA_ORIGINS="${origin}" ollama serve`)}</code>`);
    expect(html).toContain(`<code class="ml-command__code" dir="ltr">${esc(`$env:OLLAMA_ORIGINS="${origin}"; ollama serve`)}</code>`);
    expect(tags(html).filter((tag) => tag.name === "button" && tag.attrs["aria-label"] === t("common.copy"))).toHaveLength(2);
  });

  it("lists PowerShell first on Windows", () => {
    const html = render(locale, <OllamaSetupHint origin={origin} windowsFirst />);
    const groups = tags(html).filter((tag) => tag.attrs.role === "group");
    expect(textOfId(html, groups[0]?.attrs["aria-labelledby"] ?? "")).toBe(t("model.server.shell.windows"));
  });
});
