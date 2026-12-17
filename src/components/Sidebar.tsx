import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  type JSX,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import {
  ClipboardPaste,
  Cpu,
  Download,
  Eye,
  FileText,
  FileUp,
  Globe,
  HardDrive,
  Link2,
  Link2Off,
  PackageOpen,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Wrench,
} from "lucide-react";
import { getWebLlmPreset } from "../adapters";
import { TOOL_NAMES } from "keyhole-harness";
import type { DocumentMeta, DocumentPlan } from "keyhole-harness";
import { effectiveContextTokens } from "../hooks/studioLogic";
import type { StudioState } from "../hooks/useStudioState";
import { Auto, Ltr, useI18n } from "../i18n/I18nProvider";
import { downloadText } from "../lib/clipboard";
import { isValidCustomToolName } from "keyhole-harness/sandbox";
import { loadProgressDisplay, type LoadProgressState } from "../state/loadProgress";
import {
  CUSTOM_TOOL_TEMPLATES,
  type HarnessUiConfig,
  type ModelBackendTab,
  type OpenAiUiConfig,
} from "../state/types";
import { fieldDir, isolate } from "../lib/bidi";
import { focusIsLost, useFocusDeparture, useIsNew, useLoadConfirm } from "./model/modelHooks";
import { modelBarView, needsParallelLoadConfirm, startsNewLoad } from "./model/modelUi";
import { OtherTabConfirm } from "./model/OtherTabNote";
import { nerdFileActions } from "./nerdFileActions";
import { focusIndexAfterRemoval, pastedFileName } from "./shell/logic";
import { useRunChangeFocus } from "./shell/runChangeFocus";
import type { PushToast } from "./shell/Toasts";
import { Dialog, IconButton, Switch } from "./ui";

export type { HarnessUiConfig, ModelBackendTab, OpenAiUiConfig };

export type SidebarProps = {
  studio: StudioState;
  /** Raises a toast in Nerd Mode's stack (file actions report their failures here). */
  onToast: PushToast;
  /**
   * The chat column, with its model bar, is on screen (default true). False on narrow screens while
   * another pane is picked: a load error the bar would announce is then announced here.
   */
  chatOnScreen?: boolean;
};

/** Props of the sections that need only the hook. */
type SectionProps = {
  studio: StudioState;
};

const CONTEXT_OPTIONS = [4096, 8192, 16384, 32768, 65536, 131072] as const;
/** Context window of in-browser models when the preset does not say. */
const BROWSER_CONTEXT_CAP = 4096;
const BUILT_IN_TOOL_NAMES: ReadonlySet<string> = new Set([
  ...Object.values(TOOL_NAMES),
  "run_js_sandbox",
  "web_search",
  "web_fetch",
]);

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// ---------------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------------

/** What a row button does, for handing focus to the same button of the next row. */
type RowAction = "delete" | "move";

/**
 * Before a row leaves its list (deleted, attached or detached), keyboard focus on one of its
 * buttons moves to the same action of the row that takes its place (else the previous row), or to
 * `fallback` when the list empties, instead of dropping to the page with the row. Rows carry
 * `data-row-id`, their buttons `data-row-action`.
 */
function handOffRowFocus(rowId: string, action: RowAction, fallback: HTMLElement | null): void {
  if (typeof document === "undefined") return;
  const row = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-row-id]");
  if (!row || row.dataset.rowId !== rowId) return;
  const rows = Array.from(row.parentElement?.children ?? []) as HTMLElement[];
  const others = rows.filter((el) => el !== row);
  const next = focusIndexAfterRemoval(rows.indexOf(row), others.length);
  const target = next === null ? null : others[next]?.querySelector<HTMLElement>(`[data-row-action="${action}"]:not(:disabled)`);
  (target ?? fallback)?.focus({ preventScroll: true });
}

type InlineConfirmProps = {
  /** The question, also the group's name. */
  text: string;
  confirmLabel: string;
  /** The confirming button looks disabled and ignores presses (aria-disabled: it keeps focus). */
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

/**
 * A confirmation that replaces the button that asked for it: Cancel takes focus when it appears (the
 * button that had it is gone) and Esc cancels. The section puts focus back when it closes.
 */
function InlineConfirm({ text, confirmLabel, confirmDisabled, onConfirm, onCancel }: InlineConfirmProps): JSX.Element {
  const { t } = useI18n();
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    onCancel();
  };
  return (
    <div className="nerd-confirm" role="group" aria-label={text} onKeyDown={onKeyDown}>
      <span>{text}</span>
      {/* aria-disabled, not disabled, while locked (a reply runs): it keeps focus. */}
      <button
        type="button"
        className="btn btn-sm btn-danger"
        aria-disabled={confirmDisabled || undefined}
        onClick={() => {
          if (!confirmDisabled) onConfirm();
        }}
      >
        {confirmLabel}
      </button>
      <button type="button" className="btn btn-sm btn-ghost" autoFocus onClick={onCancel}>
        {t("common.cancel")}
      </button>
    </div>
  );
}

/**
 * Where focus goes when an inline confirmation closes: back to the button it replaced, or to
 * another control when that button will not come back (e.g. Delete all once the files are gone).
 */
function useConfirmFocus(open: boolean): {
  /** Close the confirmation and focus `target` once it is gone. */
  closeTo: (target: () => HTMLElement | null) => void;
} {
  const pending = useRef<(() => HTMLElement | null) | null>(null);
  useLayoutEffect(() => {
    const target = pending.current;
    if (open || target === null) return;
    pending.current = null;
    target()?.focus({ preventScroll: true });
  }, [open]);
  return {
    closeTo: (target) => {
      pending.current = target;
    },
  };
}

const objectKeys = new WeakMap<object, number>();
let lastObjectKey = 0;

/** A React key for an object (an error, an import result) that stays the same while the object lives. */
function keyOf(value: object): number {
  let key = objectKeys.get(value);
  if (key === undefined) {
    key = ++lastObjectKey;
    objectKeys.set(value, key);
  }
  return key;
}

type ErrorNoteProps = {
  /** The translated message. */
  message: string;
  /** Raw (English) detail, behind a "Details" disclosure. */
  detail?: string;
  /**
   * The message is announced (role="alert"). Read once, when the box mounts, like the model UI's
   * LoadErrorView: a box shown again later (Nerd Mode opened again) or an error another place
   * announces stays plain text. Key the box by its error so a new error gets a new box.
   */
  announce: boolean;
};

/** An error box of the setup column: the message and, behind "Details", the raw detail. */
function ErrorNote({ message, detail, announce }: ErrorNoteProps): JSX.Element {
  const { t } = useI18n();
  const [live] = useState(announce);
  return (
    <div className="nerd-alert">
      <p role={live ? "alert" : undefined}>{message}</p>
      {detail ? (
        <details className="nerd-details">
          <summary>{t("common.details")}</summary>
          <code dir="ltr">{detail}</code>
        </details>
      ) : null}
    </div>
  );
}

type NumberFieldProps = {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  hint?: ReactNode;
  disabled?: boolean;
  onCommit: (value: number) => void;
};

/** Number input that keeps what is typed and commits a clamped value on blur / Enter. */
function NumberField({ label, value, min, max, step = 1, hint, disabled, onCommit }: NumberFieldProps): JSX.Element {
  const id = useId();
  const [draft, setDraft] = useState<string>(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = (): void => {
    const n = Number(draft);
    if (draft.trim() === "" || !Number.isFinite(n)) {
      setDraft(String(value));
      return;
    }
    const next = clamp(Math.round(n), min, max);
    setDraft(String(next));
    if (next !== value) onCommit(next);
  };
  return (
    <div className="nerd-field">
      <label htmlFor={id} className="nerd-field__label">
        {label}
      </label>
      <input
        id={id}
        className="input nerd-field__number"
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step={step}
        value={draft}
        disabled={disabled}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
        }}
      />
      {hint ? (
        <p id={`${id}-hint`} className="nerd-hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

type LoadProgressLineProps = {
  state: LoadProgressState;
  model: string;
  raw?: string;
  /** The progress bar, focusable from script (tabIndex -1): focus follows a load started here. */
  barRef?: Ref<HTMLDivElement>;
};

/** Load progress of the in-browser model; ticks every second on its own (the sidebar does not re-render). */
function LoadProgressLine({ state, model, raw, barRef }: LoadProgressLineProps): JSX.Element {
  const { t, fmt } = useI18n();
  const [now, setNow] = useState<number>(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const display = loadProgressDisplay(state, now);
  const { doneMB, totalMB, etaSec, elapsedSec } = display.params;
  let phase: string;
  switch (display.code) {
    case "checking":
      phase = t("nerd.load.checking");
      break;
    case "downloading":
      phase =
        totalMB === undefined
          ? t("nerd.load.downloadingUnknown", { done: fmt.megabytes(doneMB ?? 0) })
          : etaSec === undefined
            ? t("nerd.load.downloading", { done: fmt.megabytes(doneMB ?? 0), total: fmt.megabytes(totalMB) })
            : t("nerd.load.downloadingEta", {
                done: fmt.megabytes(doneMB ?? 0),
                total: fmt.megabytes(totalMB),
                eta: fmt.duration(etaSec * 1000),
              });
      break;
    case "loading":
      phase = state.cached ? t("nerd.load.fromDevice") : t("nerd.load.intoGpu");
      break;
    case "preparing":
      phase = t("nerd.load.preparing");
      break;
    default:
      phase = t("nerd.load.ready");
  }
  return (
    <div className="nerd-load">
      <div
        ref={barRef}
        tabIndex={-1}
        className="nerd-progress"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={display.percent}
        aria-label={t("nerd.load.label", { model: isolate(model) })}
      >
        <div className="nerd-progress__fill" style={{ inlineSize: `${display.percent}%` }} />
      </div>
      <div className="nerd-load__line">
        <span>{phase}</span>
        <span className="mono">{fmt.percent(display.percent / 100)}</span>
        <span className="nerd-muted">{fmt.duration(elapsedSec * 1000)}</span>
      </div>
      {raw ? (
        <p className="nerd-load__raw" dir="ltr">
          {raw}
        </p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

/**
 * The runtime switch: a model in the browser or on a server. "Demo" shows only while the scripted
 * demo is on (it starts from Settings › Chat › Advanced), so that a model is the way to start.
 */
const BACKENDS: ReadonlyArray<{ id: ModelBackendTab; icon: JSX.Element }> = [
  { id: "webgpu", icon: <HardDrive size={14} aria-hidden /> },
  { id: "openai", icon: <Globe size={14} aria-hidden /> },
  { id: "demo", icon: <Sparkles size={14} aria-hidden /> },
];

function ModelSection({ studio, chatOnScreen }: SectionProps & { chatOnScreen: boolean }): JSX.Element {
  const { t, fmt, rich } = useI18n();
  const headingId = useId();
  const {
    backendTab,
    modelStatus,
    modelShortLabel,
    webGpuSupport,
    webLlmStatus,
    loadProgress,
    webLlmProgress,
    webLlmError,
    loadingPresetId,
    loadedPresetId,
    pillPresetId,
    fallbackPresetId,
    openAiConfig,
    config,
  } = studio;
  const preset = pillPresetId ? getWebLlmPreset(pillPresetId) : undefined;
  const browserCap = preset?.contextTokens ?? BROWSER_CONTEXT_CAP;
  const contextTokens = effectiveContextTokens(config.contextTokens, backendTab === "webgpu" ? browserCap : undefined);
  const fallback = fallbackPresetId ? getWebLlmPreset(fallbackPresetId) : undefined;
  const backShown = fallback !== undefined && fallbackPresetId !== null && webLlmStatus !== "loading";

  // While another tab loads a model, "Back to …" asks first, in its place ("Load here anyway" /
  // Cancel); Cancel and Esc give focus back to it. The question lasts while the button would
  // still load the same model.
  const backRef = useRef<HTMLButtonElement | null>(null);
  const backConfirm = useLoadConfirm<"fallback">(
    studio.otherTabLoading !== null,
    () => backRef.current,
    (asked) => backShown && asked.presetId === fallbackPresetId,
  );

  // "Back to …" (or "Load here anyway" in its question) starts a load and disappears with focus
  // (it is hidden while a model loads): focus follows the load to its progress bar, as in the model
  // bar. When the load ends and its progress bar or Cancel goes away with focus, focus moves to
  // "Change model", which stays. Unload goes away with focus once the model is unloaded (or lost
  // with the GPU): focus moves to "Change model" too, not to "Back to …", where a second Enter
  // would load the model again. "Demo" goes away with focus once the demo ends: to "Change model"
  // too. Neither move takes focus from another control.
  const changeRef = useRef<HTMLButtonElement | null>(null);
  const progressBar = useFocusDeparture();
  const cancelLoad = useFocusDeparture();
  const unload = useFocusDeparture();
  const demoRuntime = useFocusDeparture();
  const focusProgress = useRef(false);
  useEffect(() => {
    const bar = progressBar.element.current;
    if (focusProgress.current && bar) {
      focusProgress.current = false;
      if (focusIsLost()) bar.focus({ preventScroll: true });
    }
    const departures = [progressBar, cancelLoad, unload, demoRuntime];
    if (departures.some((departure) => departure.focusWentDown.current)) {
      for (const departure of departures) departure.focusWentDown.current = false;
      if (focusIsLost()) changeRef.current?.focus({ preventScroll: true });
    }
  });
  const startLoad = (presetId: string): void => {
    focusProgress.current = startsNewLoad(presetId, { loadingPresetId, loadedPresetId });
    void studio.handleLoadWebLlm(presetId).then(() => {
      focusProgress.current = false;
    });
  };
  const goBack = (presetId: string): void => {
    const ask = needsParallelLoadConfirm(presetId, { otherTabLoading: studio.otherTabLoading, loadingPresetId, loadedPresetId });
    if (ask) backConfirm.ask("fallback", presetId);
    else startLoad(presetId);
  };

  // A load error is announced once, where it appears. The chat column's model bar shows (and
  // announces) it while no model is ready, and an open model picker does the same in front of
  // everything: then this box is plain text. It announces an error that nothing on screen shows:
  // one the bar does not show (a switch that failed while the previous model stays loaded, or a
  // failure after a switch to another runtime), or one the bar shows while the chat column is off
  // screen (narrow screens, another pane picked). Only when the error appears, not when this
  // column mounts.
  const newError = useIsNew(webLlmError);
  const modelBarShowsError =
    modelBarView({
      support: webGpuSupport,
      cachedModels: studio.cachedModels,
      loadedPresetId,
      loadingPresetId,
      backendTab,
      modelReady: studio.modelReady,
      modelStatus,
      errorCode: webLlmError?.code ?? null,
      lastLoadedPresetId: studio.lastLoadedPresetId,
      lastLoadCrashed: studio.lastLoadCrashed,
      lastLoadCrashedPresetId: studio.lastLoadCrashedPresetId,
    }).kind === "error";
  const announceError = newError && !(modelBarShowsError && chatOnScreen) && studio.modelPicker === null;

  const selectBackend = (tab: ModelBackendTab): void => {
    if (tab === backendTab) return;
    if (tab === "demo") {
      void studio.switchToDemo();
      return;
    }
    if (tab === "webgpu") {
      studio.switchToWebGpu();
      if (loadedPresetId === null && loadingPresetId === null) studio.openModelPicker("webgpu");
      return;
    }
    studio.switchToOpenAi();
    if (openAiConfig.baseUrl.trim() === "" || openAiConfig.model.trim() === "") studio.openModelPicker("openai");
  };

  return (
    <section className="nerd-card" aria-labelledby={headingId}>
      <div className="nerd-section-head">
        <h3 id={headingId} className="nerd-heading">
          <Cpu size={14} aria-hidden /> {t("nerd.model.heading")}
        </h3>
        <span className={`nerd-status nerd-status--${modelStatus}`}>
          <span className="nerd-status__dot" aria-hidden />
          {t(`nerd.model.status.${modelStatus}`)}
        </span>
      </div>

      <div className="nerd-model__name" dir="auto">
        {modelShortLabel}
      </div>

      <dl className="nerd-facts">
        <div>
          <dt>{t("nerd.model.runtime")}</dt>
          <dd>
            <code>{backendTab}</code>
          </dd>
        </div>
        {backendTab === "webgpu" && pillPresetId ? (
          <div>
            <dt>{t("nerd.model.modelId")}</dt>
            <dd>
              <code>{pillPresetId}</code>
            </dd>
          </div>
        ) : null}
        {backendTab === "openai" && openAiConfig.baseUrl.trim() !== "" ? (
          <div>
            <dt>{t("nerd.model.endpoint")}</dt>
            <dd>
              <code>{openAiConfig.baseUrl}</code>
              {openAiConfig.model ? (
                <>
                  {" · "}
                  <code>{openAiConfig.model}</code>
                </>
              ) : null}
            </dd>
          </div>
        ) : null}
        {backendTab === "webgpu" ? (
          <div>
            <dt>{t("nerd.model.gpu")}</dt>
            <dd>
              {webGpuSupport === null ? (
                t("nerd.model.checkingGpu")
              ) : webGpuSupport.supported ? (
                <>
                  <code>{webGpuSupport.adapterName || "WebGPU"}</code>
                  {webGpuSupport.hasShaderF16 ? (
                    <>
                      {" · "}
                      <code>shader-f16</code>
                    </>
                  ) : null}
                </>
              ) : (
                <span title={webGpuSupport.reason}>{t("nerd.model.noWebGpu")}</span>
              )}
            </dd>
          </div>
        ) : null}
        <div>
          <dt>{t("nerd.model.context")}</dt>
          <dd>{t("common.tokens", { count: contextTokens })}</dd>
        </div>
      </dl>

      {webLlmStatus === "loading" && loadProgress ? (
        <LoadProgressLine
          state={loadProgress}
          model={preset?.shortName ?? pillPresetId ?? ""}
          raw={webLlmProgress?.text}
          barRef={progressBar.ref}
        />
      ) : null}

      {backendTab === "webgpu" && webGpuSupport && !webGpuSupport.supported ? (
        <p className="nerd-alert" role="note">
          {t("errors.load.webgpu-unsupported")}
        </p>
      ) : null}

      {webLlmError ? (
        <ErrorNote
          key={keyOf(webLlmError)}
          message={t(`errors.load.${webLlmError.code}`, webLlmError.params)}
          detail={webLlmError.detail}
          announce={announceError}
        />
      ) : null}

      <div className="nerd-row">
        <button ref={changeRef} type="button" className="btn btn-sm btn-primary" onClick={() => studio.openModelPicker()}>
          {t("nerd.model.change")}
        </button>
        {webLlmStatus === "loading" ? (
          <button ref={cancelLoad.ref} type="button" className="btn btn-sm" onClick={studio.handleCancelLoad}>
            {t("common.cancel")}
          </button>
        ) : null}
        {backendTab === "webgpu" && loadedPresetId !== null && webLlmStatus !== "loading" ? (
          <button ref={unload.ref} type="button" className="btn btn-sm btn-ghost" onClick={() => void studio.handleUnloadWebLlm()}>
            {t("nerd.model.unload")}
          </button>
        ) : null}
        {backShown && fallback && fallbackPresetId ? (
          backConfirm.pending ? (
            <OtherTabConfirm
              load={studio.otherTabLoading}
              rootRef={backConfirm.questionRef}
              onConfirm={() => {
                backConfirm.close();
                startLoad(fallbackPresetId);
              }}
              onCancel={backConfirm.cancel}
            />
          ) : (
            <button ref={backRef} type="button" className="btn btn-sm btn-ghost" onClick={() => goBack(fallbackPresetId)}>
              {rich("nerd.model.backTo", { model: <Ltr>{fallback.shortName}</Ltr> })}
            </button>
          )
        ) : null}
      </div>

      <div className="nerd-segmented" role="group" aria-label={t("nerd.model.runtime")}>
        {BACKENDS.filter((backend) => backend.id !== "demo" || backendTab === "demo").map((backend) => (
          <button
            key={backend.id}
            ref={backend.id === "demo" ? demoRuntime.ref : undefined}
            type="button"
            className="nerd-segmented__btn"
            aria-pressed={backendTab === backend.id}
            onClick={() => selectBackend(backend.id)}
          >
            {backend.icon}
            <span>{t(`nerd.backend.${backend.id}`)}</span>
          </button>
        ))}
      </div>
      {backendTab === "webgpu" && preset ? (
        <p className="nerd-hint">
          {t("nerd.model.presetInfo", { download: fmt.megabytes(preset.downloadMB), memory: fmt.megabytes(preset.vramMB) })}
        </p>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Harness settings
// ---------------------------------------------------------------------------

function HarnessSection({ studio }: SectionProps): JSX.Element {
  const { t, rich, fmt, dir } = useI18n();
  const headingId = useId();
  const thresholdId = useId();
  const contextId = useId();
  const promptId = useId();
  const fileInput = useRef<HTMLInputElement | null>(null);
  const { config, setConfig, backendTab, pillPresetId, lastLoadedPresetId } = studio;
  const [importResult, setImportResult] = useState<{ ok: true } | { ok: false; message: string; detail: string } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const resetRef = useRef<HTMLButtonElement | null>(null);
  const resetFocus = useConfirmFocus(confirmReset);
  const closeReset = (): void => {
    resetFocus.closeTo(() => resetRef.current);
    setConfirmReset(false);
  };

  const update = <K extends keyof HarnessUiConfig>(key: K, value: HarnessUiConfig[K]): void => {
    setConfig((prev) => ({ ...prev, [key]: value }));
  };

  const cap = getWebLlmPreset(pillPresetId ?? lastLoadedPresetId ?? "")?.contextTokens ?? BROWSER_CONTEXT_CAP;
  const contextOptions: number[] = CONTEXT_OPTIONS.includes(config.contextTokens as (typeof CONTEXT_OPTIONS)[number])
    ? [...CONTEXT_OPTIONS]
    : [...CONTEXT_OPTIONS, config.contextTokens].sort((a, b) => a - b);

  const onImportFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    let text = "";
    try {
      text = await file.text();
    } catch (error) {
      setImportResult({ ok: false, message: t("app.config.invalid-json"), detail: String(error) });
      return;
    }
    const result = studio.handleImportConfigJson(text);
    setImportResult(result.ok ? { ok: true } : { ok: false, message: t(`app.config.${result.code}`), detail: result.error });
  };

  return (
    <section className="nerd-card" aria-labelledby={headingId}>
      <div className="nerd-section-head">
        <h3 id={headingId} className="nerd-heading">
          <SlidersHorizontal size={14} aria-hidden /> {t("nerd.harness.heading")}
        </h3>
      </div>

      <div className="nerd-field">
        <div className="nerd-field__row">
          <label htmlFor={thresholdId} className="nerd-field__label">
            {t("nerd.harness.threshold")}
          </label>
          <span className="nerd-field__value">{t("common.tokens", { count: config.inlineTokens })}</span>
        </div>
        <input
          id={thresholdId}
          type="range"
          className="nerd-range"
          min={1000}
          max={64000}
          step={500}
          value={config.inlineTokens}
          aria-describedby={`${thresholdId}-hint`}
          aria-valuetext={t("common.tokens", { count: config.inlineTokens })}
          onChange={(e) => update("inlineTokens", clamp(Number(e.target.value) || 1000, 1000, 64000))}
        />
        <p id={`${thresholdId}-hint`} className="nerd-hint">
          {t("nerd.harness.thresholdHint")}
        </p>
      </div>

      <div className="nerd-field">
        <label htmlFor={contextId} className="nerd-field__label">
          {t("nerd.harness.context")}
        </label>
        <select
          id={contextId}
          className="select"
          value={config.contextTokens}
          aria-describedby={backendTab === "webgpu" ? `${contextId}-hint` : undefined}
          onChange={(e) => update("contextTokens", Number(e.target.value))}
        >
          {contextOptions.map((tokens) => (
            <option key={tokens} value={tokens}>
              {t("common.tokens", { count: tokens })}
            </option>
          ))}
        </select>
        {backendTab === "webgpu" ? (
          <p id={`${contextId}-hint`} className={config.contextTokens > cap ? "nerd-hint nerd-hint--warn" : "nerd-hint"}>
            {t("nerd.harness.contextCap", { count: cap })}
          </p>
        ) : null}
      </div>

      <div className="nerd-grid-2">
        <NumberField
          label={t("nerd.harness.maxTurns")}
          value={config.maxTurns}
          min={1}
          max={20}
          onCommit={(n) => update("maxTurns", n)}
        />
        <NumberField
          label={t("nerd.harness.keepRounds")}
          value={config.keepFullRounds}
          min={0}
          max={8}
          onCommit={(n) => update("keepFullRounds", n)}
        />
      </div>
      <p className="nerd-hint">{t("nerd.harness.keepRoundsHint")}</p>

      <div className="nerd-switches">
        <Switch
          checked={!config.bypassHarness}
          onChange={(on) => update("bypassHarness", !on)}
          label={t("nerd.harness.enabled")}
          description={t("nerd.harness.enabledHint")}
        />
        {/* Like the composer's Think toggle and Settings: locked while a reply runs. */}
        <Switch
          checked={config.showThinking}
          disabled={studio.isRunning}
          focusableWhenDisabled
          onChange={(on) => update("showThinking", on)}
          label={t("nerd.harness.reasoning")}
          description={
            studio.isRunning ? `${t("nerd.harness.reasoningHint")} ${t("settings.chat.thinkBusy")}` : t("nerd.harness.reasoningHint")
          }
        />
        <Switch
          checked={config.jsSandboxEnabled}
          onChange={(on) => update("jsSandboxEnabled", on)}
          label={t("nerd.harness.sandbox")}
          description={rich("nerd.harness.sandboxHint", { tool: <code>run_js_sandbox</code> })}
        />
      </div>

      <details className="nerd-advanced">
        <summary>{t("nerd.harness.advanced")}</summary>
        <div className="nerd-advanced__body">
          <div className="nerd-grid-2">
            <NumberField
              label={t("nerd.harness.toolResultCap")}
              value={config.toolResultCharacters}
              min={600}
              max={24000}
              step={200}
              onCommit={(n) => update("toolResultCharacters", n)}
            />
            <NumberField
              label={t("nerd.harness.reserved")}
              value={config.reservedTokens}
              min={512}
              max={32768}
              step={256}
              onCommit={(n) => update("reservedTokens", n)}
            />
            <NumberField
              label={t("nerd.harness.callsPerTurn")}
              value={config.callsPerTurn}
              min={1}
              max={16}
              onCommit={(n) => update("callsPerTurn", n)}
            />
          </div>
          <Switch
            checked={config.wholeDocumentAnalysis}
            onChange={(on) => update("wholeDocumentAnalysis", on)}
            label={t("nerd.harness.wholeDoc")}
            description={t("nerd.harness.wholeDocHint")}
          />
          <Switch
            checked={config.skills}
            onChange={(on) => update("skills", on)}
            label={t("nerd.harness.skills")}
            description={t("nerd.harness.skillsHint")}
          />
          <div className="nerd-field">
            <label htmlFor={promptId} className="nerd-field__label">
              {t("nerd.harness.systemPrompt")}
            </label>
            <textarea
              id={promptId}
              className="textarea nerd-textarea"
              dir={fieldDir(config.customSystemPrompt, dir)}
              rows={4}
              placeholder={t("nerd.harness.systemPromptPlaceholder")}
              value={config.customSystemPrompt}
              onChange={(e) => update("customSystemPrompt", e.target.value)}
            />
          </div>
          <div className="nerd-row">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => downloadText("tinyharness-settings.json", studio.handleExportConfigJson(), "application/json")}
            >
              <Download size={14} aria-hidden /> {t("nerd.harness.export")}
            </button>
            <button type="button" className="btn btn-sm" onClick={() => fileInput.current?.click()}>
              <FileUp size={14} aria-hidden /> {t("nerd.harness.import")}
            </button>
            <input
              ref={fileInput}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(e) => void onImportFile(e)}
            />
            {confirmReset ? null : (
              <button ref={resetRef} type="button" className="btn btn-sm btn-ghost" onClick={() => setConfirmReset(true)}>
                <RotateCcw size={14} aria-hidden /> {t("nerd.harness.reset")}
              </button>
            )}
          </div>
          {confirmReset ? (
            <InlineConfirm
              text={t("nerd.harness.resetConfirm")}
              confirmLabel={t("nerd.harness.reset")}
              onConfirm={() => {
                studio.handleResetConfig();
                closeReset();
              }}
              onCancel={closeReset}
            />
          ) : null}
          {/* Always mounted, so "Settings imported" is read when it appears (also after a second import). */}
          <p className={importResult?.ok ? "nerd-hint nerd-hint--ok" : "sr-only"} role="status">
            {importResult?.ok ? <span key={keyOf(importResult)}>{t("nerd.harness.imported")}</span> : null}
          </p>
          {importResult && !importResult.ok ? (
            // Only this column shows it, and only after an import: each failed import gets a new
            // box, announced when it appears (this column starts without one).
            <ErrorNote key={keyOf(importResult)} message={importResult.message} detail={importResult.detail} announce />
          ) : null}
          <p className="nerd-hint">
            {t("nerd.harness.budgetLine", {
              inline: fmt.number(studio.resolvedBudget.inlineTokens),
              context: fmt.number(studio.resolvedBudget.contextTokens),
            })}
          </p>
        </div>
      </details>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Custom tools
// ---------------------------------------------------------------------------

type ToolDraft = { name: string; description: string; argName: string; argDescription: string; code: string };

const EMPTY_TOOL: ToolDraft = { name: "", description: "", argName: "input", argDescription: "", code: "" };

function AddToolDialog({ studio, onClose }: SectionProps & { onClose: () => void }): JSX.Element {
  const { t, rich, dir } = useI18n();
  const baseId = useId();
  const [draft, setDraft] = useState<ToolDraft>(EMPTY_TOOL);
  const [template, setTemplate] = useState<string>("");
  const [error, setError] = useState<"missing" | "invalid" | "duplicate" | null>(null);

  const set = (key: keyof ToolDraft) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const value = e.target.value;
    setDraft((prev) => ({ ...prev, [key]: value }));
    setError(null);
  };

  const pickTemplate = (name: string): void => {
    setTemplate(name);
    const found = CUSTOM_TOOL_TEMPLATES.find((tpl) => tpl.name === name);
    setDraft(found ? { ...found } : EMPTY_TOOL);
    setError(null);
  };

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const name = draft.name.trim();
    if (name === "" || draft.description.trim() === "" || draft.code.trim() === "") {
      setError("missing");
      return;
    }
    if (!isValidCustomToolName(name)) {
      setError("invalid");
      return;
    }
    if (BUILT_IN_TOOL_NAMES.has(name) || studio.customTools.some((tool) => tool.name === name)) {
      setError("duplicate");
      return;
    }
    studio.addCustomTool({
      name,
      description: draft.description.trim(),
      argName: draft.argName.trim() || "input",
      argDescription: draft.argDescription.trim(),
      code: draft.code,
      enabled: true,
    });
    onClose();
  };

  const formId = `${baseId}-form`;
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={t("nerd.tools.dialogTitle")}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" form={formId} className="btn btn-primary">
            {t("nerd.tools.add")}
          </button>
        </>
      }
    >
      <form id={formId} className="nerd-form" onSubmit={submit} noValidate>
        <div className="nerd-field">
          <label htmlFor={`${baseId}-tpl`} className="nerd-field__label">
            {t("nerd.tools.template")}
          </label>
          <select id={`${baseId}-tpl`} className="select" value={template} onChange={(e) => pickTemplate(e.target.value)}>
            <option value="">{t("nerd.tools.templateNone")}</option>
            {CUSTOM_TOOL_TEMPLATES.map((tpl) => (
              <option key={tpl.name} value={tpl.name}>
                {tpl.name}
              </option>
            ))}
          </select>
        </div>
        <div className="nerd-grid-2">
          <div className="nerd-field">
            <label htmlFor={`${baseId}-name`} className="nerd-field__label">
              {t("nerd.tools.name")}
            </label>
            <input
              id={`${baseId}-name`}
              className="input mono"
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              value={draft.name}
              aria-describedby={`${baseId}-name-hint`}
              aria-invalid={error === "invalid" || error === "duplicate" || undefined}
              onChange={set("name")}
            />
            <p id={`${baseId}-name-hint`} className="nerd-hint">
              {t("nerd.tools.nameHint")}
            </p>
          </div>
          <div className="nerd-field">
            <label htmlFor={`${baseId}-arg`} className="nerd-field__label">
              {t("nerd.tools.argName")}
            </label>
            <input
              id={`${baseId}-arg`}
              className="input mono"
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              value={draft.argName}
              onChange={set("argName")}
            />
          </div>
        </div>
        <div className="nerd-field">
          <label htmlFor={`${baseId}-desc`} className="nerd-field__label">
            {t("nerd.tools.description")}
          </label>
          <textarea
            id={`${baseId}-desc`}
            className="textarea nerd-textarea"
            dir={fieldDir(draft.description, dir)}
            rows={2}
            value={draft.description}
            onChange={set("description")}
          />
        </div>
        <div className="nerd-field">
          <label htmlFor={`${baseId}-argdesc`} className="nerd-field__label">
            {t("nerd.tools.argDescription")}
          </label>
          <input
            id={`${baseId}-argdesc`}
            className="input"
            dir={fieldDir(draft.argDescription, dir)}
            value={draft.argDescription}
            onChange={set("argDescription")}
          />
        </div>
        <div className="nerd-field">
          <label htmlFor={`${baseId}-code`} className="nerd-field__label">
            {t("nerd.tools.code")}
          </label>
          <textarea
            id={`${baseId}-code`}
            className="textarea nerd-textarea mono"
            dir="ltr"
            rows={8}
            spellCheck={false}
            value={draft.code}
            aria-describedby={`${baseId}-code-hint`}
            onChange={set("code")}
          />
          <p id={`${baseId}-code-hint`} className="nerd-hint">
            {rich("nerd.tools.codeHint", { input: <code>input</code> })}
          </p>
        </div>
        {error ? (
          // Only after Add (the dialog opens without one, and editing clears it): announced when it appears.
          <ErrorNote
            message={
              error === "missing" ? t("nerd.tools.missingFields") : error === "invalid" ? t("nerd.tools.invalidName") : t("nerd.tools.duplicateName")
            }
            announce
          />
        ) : null}
      </form>
    </Dialog>
  );
}

function ToolsSection({ studio }: SectionProps): JSX.Element {
  const { t, fmt } = useI18n();
  const headingId = useId();
  const [adding, setAdding] = useState(false);
  const addRef = useRef<HTMLButtonElement | null>(null);
  const { customTools } = studio;
  const deleteTool = (id: string): void => {
    handOffRowFocus(id, "delete", addRef.current);
    studio.deleteCustomTool(id);
  };
  return (
    <section className="nerd-card" aria-labelledby={headingId}>
      <div className="nerd-section-head">
        <h3 id={headingId} className="nerd-heading">
          <Wrench size={14} aria-hidden /> {t("nerd.tools.heading")}
        </h3>
        {customTools.length > 0 ? <span className="nerd-muted">{fmt.number(customTools.length)}</span> : null}
        <div className="nerd-section-head__actions">
          <button ref={addRef} type="button" className="btn btn-sm" onClick={() => setAdding(true)}>
            <Plus size={14} aria-hidden /> {t("nerd.tools.add")}
          </button>
        </div>
      </div>
      {customTools.length === 0 ? (
        <p className="nerd-hint">{t("nerd.tools.empty")}</p>
      ) : (
        <ul className="nerd-tools">
          {customTools.map((tool) => (
            <li key={tool.id} className="nerd-tools__item" data-row-id={tool.id}>
              <Switch
                className="nerd-tools__switch"
                checked={tool.enabled}
                onChange={() => studio.toggleCustomTool(tool.id)}
                label={<code>{tool.name}</code>}
                description={<span dir="auto">{tool.description}</span>}
              />
              <IconButton
                size="sm"
                tone="danger"
                label={t("nerd.tools.delete", { name: isolate(tool.name) })}
                icon={<Trash2 size={14} aria-hidden />}
                data-row-action="delete"
                onClick={() => deleteTool(tool.id)}
              />
            </li>
          ))}
        </ul>
      )}
      {adding ? <AddToolDialog studio={studio} onClose={() => setAdding(false)} /> : null}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Files: the library, and which files belong to the current chat
// (the actions and their failure toasts are in ./nerdFileActions)
// ---------------------------------------------------------------------------

type FileRowProps = {
  doc: DocumentMeta;
  inChat: boolean;
  plan: DocumentPlan | null;
  /**
   * A reply is generating: the file actions are locked. Remove from this chat and Delete are
   * aria-disabled (they keep focus); Attach is disabled (see FilesSection).
   */
  busy: boolean;
  onAttach: (id: string) => void;
  onDetach: (id: string) => void;
  onDelete: (id: string) => void;
  onViewPrompt: (doc: DocumentMeta) => void;
};

function FileRow({ doc, inChat, plan, busy, onAttach, onDetach, onDelete, onViewPrompt }: FileRowProps): JSX.Element {
  const { t } = useI18n();
  const placement = inChat && plan ? (plan.searchable.some((d) => d.id === doc.id) ? "card" : plan.inline.some((d) => d.id === doc.id) ? "inline" : null) : null;
  return (
    <li className="nerd-file" data-row-id={doc.id}>
      <div className="nerd-file__main">
        <FileText size={14} aria-hidden className={placement === "card" ? "nerd-tone-amber" : placement === "inline" ? "nerd-tone-emerald" : "nerd-muted"} />
        <span className="nerd-file-name" dir="auto" title={doc.name}>
          {doc.name}
        </span>
        {placement ? (
          <span className={`badge ${placement === "card" ? "badge-amber" : "badge-emerald"}`}>{t(`nerd.files.placement.${placement}`)}</span>
        ) : null}
      </div>
      <div className="nerd-file__meta">
        <span>{t("common.tokensApprox", { count: doc.estimatedTokens })}</span>
        <span>{t("nerd.files.lines", { count: doc.lines })}</span>
        <code>{doc.format}</code>
      </div>
      <div className="nerd-file__actions">
        {inChat ? (
          <>
            {plan?.cards[doc.id] ? (
              <IconButton size="sm" label={t("nerd.files.viewPrompt")} icon={<Eye size={14} aria-hidden />} onClick={() => onViewPrompt(doc)} />
            ) : null}
            <IconButton
              size="sm"
              label={t("app.files.detach")}
              icon={<Link2Off size={14} aria-hidden />}
              aria-disabled={busy || undefined}
              data-row-action="move"
              onClick={() => {
                if (!busy) onDetach(doc.id);
              }}
            />
          </>
        ) : (
          // Disabled while busy (it cannot keep focus then): focus on it moves to the drop zone as a
          // reply starts (FilesSection).
          <button type="button" className="btn btn-sm" disabled={busy} data-row-action="move" onClick={() => onAttach(doc.id)}>
            <Link2 size={14} aria-hidden /> {t("app.files.attach")}
          </button>
        )}
        <IconButton
          size="sm"
          tone="danger"
          label={t("nerd.files.delete", { name: isolate(doc.name) })}
          icon={<Trash2 size={14} aria-hidden />}
          aria-disabled={busy || undefined}
          data-row-action="delete"
          onClick={() => {
            if (!busy) onDelete(doc.id);
          }}
        />
      </div>
    </li>
  );
}

type PasteDialogProps = {
  /** Save the text as a file of this chat. Reject to keep the dialog open (the caller reports why). */
  onSubmit: (name: string, text: string) => Promise<void>;
  onClose: () => void;
};

function PasteDialog({ onSubmit, onClose }: PasteDialogProps): JSX.Element {
  const { t, dir } = useI18n();
  const baseId = useId();
  // Same default name as the chat view's paste dialog (dated, so two pastes do not collide).
  const [defaultName] = useState(() => pastedFileName(new Date()));
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const formId = `${baseId}-form`;
  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busy || text.trim() === "") return;
    setBusy(true);
    try {
      await onSubmit(name.trim() || defaultName, text);
      onClose();
    } catch {
      // A toast says what went wrong; the text stays here to try again.
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={t("nerd.files.pasteTitle")}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t("common.cancel")}
          </button>
          {/* aria-disabled, not disabled, while the text saves: Add keeps focus, also when the save
              fails and the dialog stays open (`submit` ignores presses meanwhile). */}
          <button
            type="submit"
            form={formId}
            className="btn btn-primary"
            disabled={text.trim() === ""}
            aria-disabled={busy || undefined}
            aria-busy={busy || undefined}
          >
            {t("nerd.files.pasteAdd")}
          </button>
        </>
      }
    >
      <form id={formId} className="nerd-form" onSubmit={(event) => void submit(event)}>
        <div className="nerd-field">
          <label htmlFor={`${baseId}-name`} className="nerd-field__label">
            {t("nerd.files.pasteName")}
          </label>
          <input
            id={`${baseId}-name`}
            className="input"
            dir="auto"
            placeholder={defaultName}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="nerd-field">
          <label htmlFor={`${baseId}-text`} className="nerd-field__label">
            {t("nerd.files.pasteText")}
          </label>
          <textarea
            id={`${baseId}-text`}
            className="textarea nerd-textarea mono"
            dir={fieldDir(text, dir)}
            rows={12}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
      </form>
    </Dialog>
  );
}

function FilesSection({ studio, onToast }: SidebarProps): JSX.Element {
  const { t, rich } = useI18n();
  const headingId = useId();
  const fileInput = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [prompt, setPrompt] = useState<DocumentMeta | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const dropzoneRef = useRef<HTMLButtonElement | null>(null);
  const clearRef = useRef<HTMLButtonElement | null>(null);
  const clearFocus = useConfirmFocus(confirmClear);
  const { documents, chatDocuments, chatDocumentIds, livePlan, isRunning } = studio;
  const dropActive = dragging && !isRunning;
  const inChat = new Set(chatDocumentIds);
  const library = documents.filter((d) => !inChat.has(d.id));
  const actions = nerdFileActions(studio, onToast);

  const upload = (files: FileList | null): void => {
    // Copied now: the file input is cleared right after this call.
    if (files && files.length > 0) void actions.upload(Array.from(files));
  };

  const onDrop = (event: DragEvent<HTMLButtonElement>): void => {
    event.preventDefault();
    setDragging(false);
    if (!isRunning) upload(event.dataTransfer.files);
  };

  // While a reply is generating the section's actions are locked. Most are aria-disabled, so focus
  // stays on them; a library file's Attach is disabled, and focus on it moves to the drop zone (as
  // when a list empties) when the reply starts, instead of dropping to the page.
  const focusDropzone = useCallback((): void => dropzoneRef.current?.focus(), []);
  const runChange = useRunChangeFocus(isRunning, focusDropzone);

  // A row that leaves its list hands focus to the next row of that list (else the drop zone).
  const rowProps = {
    plan: livePlan,
    busy: isRunning,
    onAttach: (id: string) => {
      handOffRowFocus(id, "move", dropzoneRef.current);
      studio.attachDocument(id);
    },
    onDetach: (id: string) => {
      handOffRowFocus(id, "move", dropzoneRef.current);
      studio.detachDocument(id);
    },
    onDelete: (id: string) => {
      handOffRowFocus(id, "delete", dropzoneRef.current);
      void actions.remove(id);
    },
    onViewPrompt: setPrompt,
  };

  return (
    <section className="nerd-card" aria-labelledby={headingId} onFocus={runChange.onFocus} onBlur={runChange.onBlur}>
      <div className="nerd-section-head">
        <h3 id={headingId} className="nerd-heading">
          <FileText size={14} aria-hidden /> {t("nerd.files.heading")}
        </h3>
        <span className="nerd-muted">{t("common.files", { count: documents.length })}</span>
      </div>
      <p className="nerd-hint">{t("nerd.files.note")}</p>

      <div className="nerd-row">
        <button
          type="button"
          className="btn btn-sm"
          aria-disabled={isRunning || undefined}
          onClick={() => {
            if (!isRunning) void actions.loadSamples();
          }}
        >
          <PackageOpen size={14} aria-hidden /> {t("nerd.files.loadSamples")}
        </button>
        <button
          type="button"
          className="btn btn-sm"
          aria-disabled={isRunning || undefined}
          onClick={() => {
            if (!isRunning) setPasting(true);
          }}
        >
          <ClipboardPaste size={14} aria-hidden /> {t("nerd.files.paste")}
        </button>
      </div>

      <button
        ref={dropzoneRef}
        type="button"
        className={`nerd-dropzone${dropActive ? " is-dragging" : ""}`}
        aria-disabled={isRunning || undefined}
        onClick={() => {
          if (!isRunning) fileInput.current?.click();
        }}
        onDragOver={(e) => {
          // Always handled, so a file dropped here is never opened by the browser instead.
          e.preventDefault();
          if (isRunning) {
            if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
            return;
          }
          if (!dragging) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <Upload size={16} aria-hidden />
        <span>{dropActive ? t("nerd.files.dropActive") : t("nerd.files.drop")}</span>
      </button>
      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          upload(e.target.files);
          e.target.value = "";
        }}
      />

      <div className="nerd-files__group">
        <h4 className="nerd-subheading">
          {t("app.files.inChat")} <span className="nerd-muted">{t("common.files", { count: chatDocuments.length })}</span>
        </h4>
        {chatDocuments.length === 0 ? (
          <p className="nerd-hint">{t("nerd.files.chatEmpty")}</p>
        ) : (
          <ul className="nerd-files">
            {chatDocuments.map((doc) => (
              <FileRow key={doc.id} doc={doc} inChat {...rowProps} />
            ))}
          </ul>
        )}
      </div>

      <div className="nerd-files__group">
        <h4 className="nerd-subheading">
          {t("nerd.files.library")} <span className="nerd-muted">{t("common.files", { count: library.length })}</span>
        </h4>
        {library.length === 0 ? (
          <p className="nerd-hint">{documents.length === 0 ? t("nerd.files.libraryEmpty") : t("nerd.files.libraryAllInChat")}</p>
        ) : (
          <ul className="nerd-files">
            {library.map((doc) => (
              <FileRow key={doc.id} doc={doc} inChat={false} {...rowProps} />
            ))}
          </ul>
        )}
      </div>

      {documents.length > 0 ? (
        confirmClear ? (
          <InlineConfirm
            text={t("nerd.files.deleteAllConfirm")}
            confirmLabel={t("nerd.files.deleteAll")}
            confirmDisabled={isRunning}
            onConfirm={() => {
              void actions.clear();
              // Delete all goes away with the files: focus the drop zone.
              clearFocus.closeTo(() => dropzoneRef.current);
              setConfirmClear(false);
            }}
            onCancel={() => {
              clearFocus.closeTo(() => clearRef.current);
              setConfirmClear(false);
            }}
          />
        ) : (
          <div className="nerd-row">
            <button
              ref={clearRef}
              type="button"
              className="btn btn-sm btn-ghost"
              aria-disabled={isRunning || undefined}
              onClick={() => {
                if (!isRunning) setConfirmClear(true);
              }}
            >
              <Trash2 size={14} aria-hidden /> {t("nerd.files.deleteAll")}
            </button>
          </div>
        )
      ) : null}

      {pasting ? <PasteDialog onSubmit={actions.paste} onClose={() => setPasting(false)} /> : null}
      {prompt ? (
        <Dialog
          open
          onClose={() => setPrompt(null)}
          size="lg"
          title={rich("nerd.files.promptTitle", { name: <Auto>{prompt.name}</Auto> })}
          description={t("nerd.files.promptHint")}
        >
          {livePlan?.cards[prompt.id] ? (
            <pre className="nerd-code nerd-code--tall" dir="ltr">
              {livePlan.cards[prompt.id]}
            </pre>
          ) : (
            <p className="nerd-empty">{t("nerd.files.promptMissing")}</p>
          )}
        </Dialog>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------------------
// The sidebar
// ---------------------------------------------------------------------------

/** Nerd Mode setup column: model, harness settings, custom tools and files. */
export function Sidebar({ studio, onToast, chatOnScreen = true }: SidebarProps): JSX.Element {
  return (
    <div className="nerd-setup">
      <ModelSection studio={studio} chatOnScreen={chatOnScreen} />
      <FilesSection studio={studio} onToast={onToast} />
      <HarnessSection studio={studio} />
      <ToolsSection studio={studio} />
    </div>
  );
}
