import { StudioMark } from "../shell/StudioNav";
import { ArrowUpRight, LayoutGrid, Check, ChevronDown, Play, Server, TriangleAlert, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type JSX, type ReactNode } from "react";
import { FEATURED_WEBLLM_PRESETS, getWebLlmPreset, type WebLlmPreset } from "../../adapters";
import type { StudioState } from "../../hooks/useStudioState";
import { Ltr, useI18n } from "../../i18n";
import { getTabbable, IconButton, LanguageMenu, Spinner } from "../ui";
import { cx } from "../ui/utils";
import { InlineConfirm } from "./InlineConfirm";
import { LoadErrorView } from "./LoadErrorView";
import { LoadProgressView } from "./LoadProgressView";
import { OtherTabConfirm, OtherTabNote } from "./OtherTabNote";
import {
  confirmLargeDownloads,
  focusIsLost,
  largeDownloadConfirmed,
  recallLoadAttempt,
  rememberLoadAttempt,
  useFocusDepartures,
  useIsNew,
  useLoadConfirm,
  useMergedRefs,
  useMeteredConnection,
  useMountedRef,
  useRememberLoadAttempt,
} from "./modelHooks";
import {
  actionDownloadMB,
  defaultSelectedPresetId,
  errorSuggestsSmaller,
  failedPresetIdFor,
  isSelectable,
  latestFailedToastModel,
  launcherView,
  listedPresets,
  needsDownloadConfirm,
  needsParallelLoadConfirm,
  presetName,
  primaryActionFor,
  primaryActionLabelKey,
  smallerPresetId,
  startsNewLoad,
  type ModelChoiceInput,
  type PrimaryAction,
} from "./modelUi";
import { PresetChoices } from "./PresetChoices";
import { ServerConnectForm } from "./ServerConnectForm";
import "./model.css";

/**
 * Model chooser: the empty-chat hero and the "On this device" tab of the model picker.
 * See {@link LauncherBody}.
 */
export function ModelLauncher({
  studio,
  variant,
  onDone,
}: {
  studio: StudioState;
  variant: "hero" | "modal";
  onDone?: () => void;
}): JSX.Element {
  return <LauncherBody studio={studio} variant={variant} onDone={onDone} />;
}

export type LauncherBodyProps = {
  studio: StudioState;
  variant: "hero" | "modal";
  /** Called once a model started from here is ready (the picker closes itself). */
  onDone?: () => void;
  /** Replaces the inline server form with a link (the picker switches to its "Server or API" tab). */
  onUseServer?: () => void;
};

const FEATURED_IDS: ReadonlySet<string> = new Set(FEATURED_WEBLLM_PRESETS.map((p) => p.id));

/**
 * The launcher (hero or picker tab), top to bottom: title (hero); crash warning (naming the model
 * whose load crashed, when known); another tab's load; no-WebGPU callout; load progress; load
 * error; "Continue with {model} · on this device [Start]" (hero); the model cards (three featured +
 * "All models"), with the primary button that commits; the server link / form; the language menu
 * (hero). The scripted demo is not offered here: it starts from Settings (Chat → Advanced).
 *
 * The highlighted card is local state; only the primary button calls `handleLoadWebLlm`.
 * The Continue and primary buttons carry `data-attention-target`: the chat view focuses the first
 * enabled one when a send needed a model (`modelAttention`). Before they start a load
 * they ask in place, Cancel focused: "Load here anyway?" while another tab loads a model, then
 * "This downloads 1.4 GB. Continue?" on a metered connection. Cancel gives focus back to the button.
 * A load started here moves focus to its progress; when a block goes away with focus in it while the
 * launcher stays (the load ends, the warning is dismissed…), focus lands in the launcher (see
 * `landing`) instead of on <body>.
 */
export function LauncherBody({ studio, variant, onDone, onUseServer }: LauncherBodyProps): JSX.Element {
  const { t, fmt, rich } = useI18n();
  const id = useId();
  const mounted = useMountedRef();
  const metered = useMeteredConnection();
  useRememberLoadAttempt(studio.loadingPresetId);

  const hero = variant === "hero";
  const SectionHeading = hero ? "h2" : "h3";
  const support = studio.webGpuSupport;
  const error = studio.webLlmError;
  const newError = useIsNew(error);
  // The crash as the launcher opened with it: dismissing the warning (the hook then forgets the
  // crash and its model) keeps the layout and the highlighted card.
  const [crashAtMount] = useState(() => ({ crashed: studio.lastLoadCrashed, presetId: studio.lastLoadCrashedPresetId }));
  const afterCrash = studio.lastLoadCrashed || crashAtMount.crashed;
  const crashedId = studio.lastLoadCrashed ? studio.lastLoadCrashedPresetId : crashAtMount.presetId;

  const choice: ModelChoiceInput = {
    support,
    cachedModels: studio.cachedModels,
    loadedPresetId: studio.loadedPresetId,
    loadingPresetId: studio.loadingPresetId,
    backendTab: studio.backendTab,
  };
  const view = launcherView({
    ...choice,
    variant,
    lastLoadedPresetId: studio.lastLoadedPresetId,
    lastLoadCrashed: studio.lastLoadCrashed,
    afterCrash,
    lastLoadCrashedPresetId: crashedId,
    hasError: error !== null,
  });
  const failedPresetId = error
    ? failedPresetIdFor({
        reported: studio.failedPresetId,
        recalled: recallLoadAttempt(),
        failedToastModel: latestFailedToastModel(studio.toasts),
        lastLoadedPresetId: studio.lastLoadedPresetId,
        fallbackPresetId: studio.fallbackPresetId,
        recommendedPresetId: studio.recommendedPresetId,
      })
    : null;
  const smallerId = error && errorSuggestsSmaller(error.code) ? smallerPresetId(failedPresetId, support) : null;

  const [picked, setPicked] = useState<string | null>(null);
  // "All models": the listed presets not featured, and a retired one while it is stored or in use.
  const otherPresets = listedPresets(choice).filter((p) => !FEATURED_IDS.has(p.id));
  const defaultId = defaultSelectedPresetId({
    support,
    cachedModels: studio.cachedModels,
    recommendedPresetId: studio.recommendedPresetId,
    lastLoadedPresetId: studio.lastLoadedPresetId,
    loadedPresetId: studio.loadedPresetId,
    loadingPresetId: studio.loadingPresetId,
    lastLoadCrashed: afterCrash,
    lastLoadCrashedPresetId: crashedId,
    errorCode: error?.code ?? null,
    failedPresetId,
  });
  const pickedPreset = picked ? getWebLlmPreset(picked) : undefined;
  // A picked card that left the list (a retired model removed meanwhile) gives way to the default.
  const pickedListed =
    pickedPreset !== undefined && (FEATURED_IDS.has(pickedPreset.id) || otherPresets.some((p) => p.id === pickedPreset.id));
  const selected: WebLlmPreset | undefined =
    pickedPreset && pickedListed && isSelectable(pickedPreset, support) ? pickedPreset : getWebLlmPreset(defaultId);
  const selectedInOthers = selected !== undefined && !FEATURED_IDS.has(selected.id);

  const [chooserOpen, setChooserOpen] = useState(false);
  const [allOpen, setAllOpen] = useState(selectedInOthers);
  const [serverOpen, setServerOpen] = useState<boolean | null>(null);
  const serverExpanded = serverOpen ?? view.serverExpanded;
  /** The model "This downloads 1.4 GB. Continue?" is open for, in place of the primary button. */
  const [confirmingFor, setConfirmingFor] = useState<string | null>(null);
  // The question is about the highlighted model: it closes when that model is no longer highlighted
  // (a retired model removed meanwhile leaves the list), so Download never loads another model.
  const confirming = confirmingFor !== null && confirmingFor === selected?.id;
  useEffect(() => {
    if (confirmingFor !== null && !confirming) setConfirmingFor(null);
  }, [confirmingFor, confirming]);

  // Keep the highlighted card visible when it moves into "All models" (e.g. a smaller model).
  useEffect(() => {
    if (selectedInOthers) setAllOpen(true);
  }, [selectedInOthers]);

  const action: PrimaryAction | null = selected ? primaryActionFor(selected, choice) : null;
  const actionable =
    action !== null && (action.kind === "use" || action.kind === "start" || action.kind === "resume" || action.kind === "download");
  // While the GPU check runs, show what the button will do (disabled); the status line says why.
  const labelAction: PrimaryAction | null =
    action?.kind === "checking" && selected ? primaryActionFor(selected, { ...choice, support: { supported: true } }) : action;
  const continuePreset = view.continuePresetId ? getWebLlmPreset(view.continuePresetId) : undefined;

  const progressRef = useRef<HTMLDivElement | null>(null);
  const primaryRef = useRef<HTMLButtonElement | null>(null);
  const continueRef = useRef<HTMLButtonElement | null>(null);
  const pendingFocus = useRef<"progress" | "primary" | null>(null);
  useEffect(() => {
    if (pendingFocus.current === "progress" && progressRef.current) {
      pendingFocus.current = null;
      progressRef.current.focus();
    } else if (pendingFocus.current === "primary" && primaryRef.current) {
      pendingFocus.current = null;
      primaryRef.current.focus();
    }
  });

  // "Load here anyway?" while another tab loads a model, in place of the button that asked.
  const parallel = useLoadConfirm<"primary" | "continue">(
    studio.otherTabLoading !== null,
    (key) => (key === "primary" ? primaryRef.current : continueRef.current),
    (asked) => asked.presetId === (asked.key === "primary" ? (actionable ? selected?.id : undefined) : continuePreset?.id),
  );
  /** The model "Load here anyway" was answered for, until it starts (or another press or card). */
  const parallelAnswered = useRef<string | null>(null);

  // A block goes away with focus in it while the launcher stays: the progress when the load is
  // cancelled, fails or ends (the picker stays open for a load started elsewhere), the crash warning
  // once dismissed, "Choose another model" once the cards come back… Focus lands on what is there
  // now (`landing`) instead of on <body>.
  // Only while focus is lost, once per change; after a load started here (its progress), a question
  // (its control) and the metered Cancel (the button) take focus first, above.
  const parts = useFocusDepartures();
  const sectionRef = useRef<HTMLElement | null>(null);
  const errorActionRef = useRef<HTMLButtonElement | null>(null);
  const chooserRef = useRef<HTMLDivElement | null>(null);
  const disclosureRef = useRef<HTMLButtonElement | null>(null);
  /**
   * The progress; the error's first action (as in the model bar); the highlighted card, not the
   * primary button, where a second Enter would start again the load just cancelled; "Choose another
   * model" while the cards are folded away; else (no WebGPU, so no cards) the first control left:
   * the no-WebGPU warning's Details, or the server link (its form's text boxes come after it).
   */
  const landing = (): HTMLElement | null => {
    if (view.showProgress && progressRef.current) return progressRef.current;
    if (view.showError && errorActionRef.current) return errorActionRef.current;
    const card = chooserRef.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]');
    if (card) return card;
    if (disclosureRef.current) return disclosureRef.current;
    return sectionRef.current ? (getTabbable(sectionRef.current)[0] ?? null) : null;
  };
  useEffect(() => {
    if (!parts.take() || !focusIsLost()) return;
    landing()?.focus();
  });
  const progressRegionRef = useMergedRefs<HTMLDivElement>(progressRef, parts.ref);
  const questionRef = useMergedRefs<HTMLDivElement>(parallel.questionRef, parts.ref);
  const chooserDivRef = useMergedRefs<HTMLDivElement>(chooserRef, parts.ref);
  const disclosureButtonRef = useMergedRefs<HTMLButtonElement>(disclosureRef, parts.ref);

  const start = (presetId: string): void => {
    const willLoad = startsNewLoad(presetId, studio);
    rememberLoadAttempt(presetId);
    setPicked(presetId);
    setConfirmingFor(null);
    parallel.close();
    parallelAnswered.current = null;
    pendingFocus.current = willLoad ? "progress" : null;
    void studio.handleLoadWebLlm(presetId).then((result) => {
      if (!mounted.current) return;
      if (pendingFocus.current === "progress") pendingFocus.current = null;
      if (result === "ready") onDone?.();
    });
  };

  const select = (presetId: string): void => {
    setPicked(presetId);
    setConfirmingFor(null);
    parallel.close();
    parallelAnswered.current = null;
  };

  const asksParallel = (presetId: string): boolean =>
    needsParallelLoadConfirm(presetId, {
      otherTabLoading: studio.otherTabLoading,
      loadingPresetId: studio.loadingPresetId,
      loadedPresetId: studio.loadedPresetId,
    });

  /**
   * The primary button, past the questions already answered: another tab's load first (also when
   * one began while the download question was open), then a large download on a metered
   * connection, then the load.
   */
  const commitPrimary = (presetId: string, downloadMB: number): void => {
    if (parallelAnswered.current !== presetId && asksParallel(presetId)) {
      setConfirmingFor(null);
      parallel.ask("primary", presetId);
      return;
    }
    if (needsDownloadConfirm(downloadMB, metered, largeDownloadConfirmed())) {
      parallel.close();
      setConfirmingFor(presetId);
      return;
    }
    start(presetId);
  };

  const onPrimary = (): void => {
    if (!selected || !action || !actionable) return;
    parallelAnswered.current = null;
    commitPrimary(selected.id, actionDownloadMB(action));
  };

  const onContinue = (presetId: string): void => {
    if (asksParallel(presetId)) parallel.ask("continue", presetId);
    else start(presetId);
  };

  const confirmParallel = (): void => {
    const asked = parallel.pending;
    if (!asked) return;
    if (asked.key === "continue") {
      start(asked.presetId);
      return;
    }
    parallelAnswered.current = asked.presetId;
    commitPrimary(asked.presetId, action ? actionDownloadMB(action) : 0);
  };

  const primaryLabel = (a: PrimaryAction, preset: WebLlmPreset): ReactNode => {
    const size =
      a.kind === "download"
        ? fmt.megabytes(a.mb)
        : a.kind === "resume"
          ? fmt.bytes(Math.max(0, a.size.totalBytes - a.size.savedBytes))
          : undefined;
    const text = rich(primaryActionLabelKey(a), { model: <Ltr>{preset.shortName}</Ltr>, ...(size !== undefined ? { size } : {}) });
    const icon =
      a.kind === "checking" || a.kind === "loading" ? (
        <Spinner size={14} label="" />
      ) : a.kind === "in-use" ? (
        <Check size={14} aria-hidden="true" />
      ) : null;
    return (
      <>
        {icon}
        <span>{text}</span>
      </>
    );
  };

  const parallelConfirm = (
    <OtherTabConfirm
      key="parallel"
      load={studio.otherTabLoading}
      rootRef={questionRef}
      onConfirm={confirmParallel}
      onCancel={parallel.cancel}
    />
  );
  const chooserId = `${id}-chooser`;
  const allId = `${id}-all`;
  const serverId = `${id}-server`;
  const titleId = `${id}-title`;
  const chooserVisible = !view.chooserHidden && (!view.chooserCollapsed || chooserOpen);
  const choiceProps = {
    support,
    cachedModels: studio.cachedModels,
    recommendedPresetId: studio.recommendedPresetId,
    loadedPresetId: studio.loadedPresetId,
    loadingPresetId: studio.loadingPresetId,
    backendTab: studio.backendTab,
    selectedId: selected?.id ?? null,
    onSelect: select,
    departureRef: parts.ref,
  };
  return (
    <section ref={sectionRef} className={cx("ml-launcher", `ml-launcher--${variant}`)} aria-labelledby={hero ? titleId : undefined}>
      {hero ? (
        <header className="ml-launcher__header">
          <StudioMark />
          <h1 id={titleId} className="ml-launcher__title">
            {t("model.heroTitle")}
          </h1>
          <p className="ml-launcher__subtitle">{t(view.showUnsupported ? "model.server.intro" : "model.heroSubtitle")}</p>
        </header>
      ) : null}

      {view.showCrash ? (
        <div ref={parts.ref} className="ml-callout ml-callout--warn" role="status">
          <TriangleAlert className="ml-callout__icon" size={16} aria-hidden="true" />
          <div className="ml-callout__body">
            <p>
              {view.crashPresetId
                ? rich("model.crashWarningNamed", { model: <Ltr>{presetName(view.crashPresetId)}</Ltr> })
                : t("model.crashWarning")}
            </p>
          </div>
          <IconButton
            size="sm"
            className="ml-callout__close"
            label={t("common.close")}
            icon={<X size={14} />}
            onClick={studio.clearLastLoadCrashed}
          />
        </div>
      ) : null}

      <OtherTabNote load={studio.otherTabLoading} />

      {view.showUnsupported ? (
        <div className="ml-callout ml-callout--warn" role="status">
          <TriangleAlert className="ml-callout__icon" size={16} aria-hidden="true" />
          <div className="ml-callout__body">
            <p>{t("errors.load.webgpu-unsupported")}</p>
            {support?.reason ? (
              <details className="ml-details">
                <summary>{t("common.details")}</summary>
                <pre dir="ltr">{support.reason}</pre>
              </details>
            ) : null}
          </div>
        </div>
      ) : null}

      {view.showProgress ? (
        <LoadProgressView studio={studio} variant="full" regionRef={progressRegionRef} />
      ) : null}

      {view.showError ? (
        <LoadErrorView
          studio={studio}
          variant="full"
          failedPresetId={failedPresetId}
          // The hero stays quiet while the picker (in front of it) shows the same error.
          announce={newError && (variant === "modal" || studio.modelPicker === null)}
          // Try again / Back to …: like any start here (focus to the progress, the picker closes when ready).
          onLoad={start}
          actionRef={errorActionRef}
          rootRef={parts.ref}
          onSmaller={
            smallerId
              ? () => {
                  select(smallerId);
                  setChooserOpen(true);
                  pendingFocus.current = "primary";
                }
              : undefined
          }
        />
      ) : null}

      {continuePreset ? (
        parallel.pending?.key === "continue" ? (
          parallelConfirm
        ) : (
          <div ref={parts.ref} className="ml-continue">
            <p className="ml-continue__text">{rich("model.continue", { model: <Ltr>{continuePreset.shortName}</Ltr> })}</p>
            <button
              ref={continueRef}
              type="button"
              className="ml-btn ml-btn--primary"
              disabled={view.gpu === "checking"}
              title={view.gpu === "checking" ? t("model.checkingGpu") : undefined}
              onClick={() => onContinue(continuePreset.id)}
              data-attention-target=""
            >
              <Play size={14} aria-hidden="true" />
              <span>{t("model.bar.start")}</span>
            </button>
          </div>
        )
      ) : null}

      {!view.chooserHidden && view.chooserCollapsed ? (
        <button
          ref={disclosureButtonRef}
          type="button"
          className="ml-disclosure"
          aria-expanded={chooserOpen}
          aria-controls={chooserId}
          onClick={() => setChooserOpen((open) => !open)}
        >
          <ChevronDown className="ml-disclosure__chevron" size={14} aria-hidden="true" />
          <span>{t("model.chooseAnother")}</span>
        </button>
      ) : null}

      {chooserVisible && selected ? (
        <div ref={chooserDivRef} id={chooserId} className="ml-chooser">
          {view.gpu === "checking" ? (
            <p className="ml-status" role="status">
              <Spinner size={14} label="" />
              <span>{t("model.checkingGpu")}</span>
            </p>
          ) : null}
          <SectionHeading className="ml-section-title">{t("model.featured")}</SectionHeading>
          <PresetChoices presets={FEATURED_WEBLLM_PRESETS} layout="cards" label={t("model.featured")} {...choiceProps} />
          {otherPresets.length > 0 ? (
            <div className="ml-all">
              <button
                type="button"
                className="ml-disclosure"
                aria-expanded={allOpen}
                aria-controls={allId}
                onClick={() => setAllOpen((open) => !open)}
              >
                <ChevronDown className="ml-disclosure__chevron" size={14} aria-hidden="true" />
                <span>{t("model.allModels")}</span>
                <span className="ml-count">{fmt.number(otherPresets.length)}</span>
              </button>
              {allOpen ? (
                <div id={allId} className="ml-all__list">
                  <PresetChoices presets={otherPresets} layout="rows" label={t("model.otherModels")} {...choiceProps} />
                </div>
              ) : null}
            </div>
          ) : null}
          <div className="ml-primary">
            {parallel.pending?.key === "primary" ? (
              parallelConfirm
            ) : confirming && action ? (
              <InlineConfirm
                key="metered"
                rootRef={parts.ref}
                tone="primary"
                message={t("model.metered", { size: fmt.megabytes(actionDownloadMB(action)) })}
                confirmLabel={t("common.download")}
                onConfirm={() => {
                  confirmLargeDownloads();
                  commitPrimary(selected.id, actionDownloadMB(action));
                }}
                onCancel={() => {
                  pendingFocus.current = "primary";
                  parallelAnswered.current = null;
                  setConfirmingFor(null);
                }}
              />
            ) : (
              <button
                ref={primaryRef}
                type="button"
                className="ml-btn ml-btn--primary ml-btn--lg ml-primary__button"
                disabled={!actionable}
                onClick={onPrimary}
                data-attention-target=""
              >
                {labelAction ? primaryLabel(labelAction, selected) : null}
              </button>
            )}
          </div>
        </div>
      ) : null}

      {onUseServer ? (
        view.showUnsupported ? (
          <button type="button" className="ml-btn ml-btn--primary" onClick={onUseServer}>
            <Server size={14} aria-hidden="true" />
            <span>{t("model.useServerInstead")}</span>
          </button>
        ) : (
          <button type="button" className="ml-link" onClick={onUseServer}>
            <Server size={14} aria-hidden="true" />
            <span>{t("model.serverLink")}</span>
          </button>
        )
      ) : (
        <div className="ml-server-section">
          <button
            type="button"
            className="ml-disclosure"
            aria-expanded={serverExpanded}
            aria-controls={serverId}
            onClick={() => setServerOpen(!serverExpanded)}
          >
            <ChevronDown className="ml-disclosure__chevron" size={14} aria-hidden="true" />
            <span>{t("model.serverLink")}</span>
          </button>
          {serverExpanded ? (
            <div id={serverId} className="ml-server-panel">
              <ServerConnectForm studio={studio} onConnected={onDone} />
            </div>
          ) : null}
        </div>
      )}

      {hero ? (
        <footer className="ml-launcher__footer">
          <a href="#/apps" className="studio-explore">
            <LayoutGrid size={18} aria-hidden />
            <span><strong>{t("sidebar.explore")}</strong><small>{t("sidebar.sample")}</small></span>
            <ArrowUpRight size={17} aria-hidden />
          </a>
          <LanguageMenu />
        </footer>
      ) : null}
    </section>
  );
}
