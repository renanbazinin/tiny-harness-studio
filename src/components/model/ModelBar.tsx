import { ChevronsUpDown, Play } from "lucide-react";
import { useCallback, useEffect, useRef, type JSX } from "react";
import type { StudioState } from "../../hooks/useStudioState";
import { Ltr, useI18n } from "../../i18n";
import { isModalOpen } from "../../lib/modal";
import { cx, useIsoLayoutEffect } from "../ui/utils";
import { LoadErrorView } from "./LoadErrorView";
import { LoadProgressView } from "./LoadProgressView";
import {
  focusIsLost,
  hasFocusWithin,
  recallLoadAttempt,
  rememberLoadAttempt,
  useAttentionFocus,
  useAttentionPulse,
  useFocusDeparture,
  useFocusDepartures,
  useIsNew,
  useLoadConfirm,
  useMergedRefs,
  useRememberLoadAttempt,
} from "./modelHooks";
import {
  barStartLabelKey,
  errorSuggestsSmaller,
  failedPresetIdFor,
  gpuState,
  latestFailedToastModel,
  modelBarView,
  needsParallelLoadConfirm,
  presetName,
  smallerPresetId,
  startsNewLoad,
} from "./modelUi";
import { OtherTabConfirm, OtherTabNote } from "./OtherTabNote";
import "./model.css";

/**
 * Bar above the composer in a non-empty chat while no model is ready:
 * "Continue with Gemma 2 2B · on this device [Start]" (or "Start & send" with a draft), else
 * "No model loaded [Choose model]"; compact progress with Cancel while loading (also while the
 * demo answers meanwhile); the error with Try again / Back to … / Details after a failure. Pulses
 * when `modelAttention` changes and moves focus to what answers it: the Start / Choose button, the
 * error's first action, or the progress (never the Cancel button). A load started here moves focus
 * to the progress too. When the view changes under the control that has focus, focus lands on what
 * replaced it (see the departure effect below). Hidden when a model is ready; when it goes away with
 * focus in it (on the progress or its Cancel as the load ends), `onFocusLost` lets the host place
 * focus (the composer), instead of leaving it on <body>.
 * While another tab loads a model, a line above says so (a second load can run out of GPU memory),
 * and Start, Try again and Back to … ask first, in place ("Load here anyway" / Cancel).
 * Below 600 px each view is one row where it fits: the text at the inline start (two lines at most,
 * the model name whole), the buttons at the inline end (model.css).
 * `onScreen` is false while the bar's column is hidden (Nerd Mode on narrow screens with another
 * pane picked): a load error then shows here quietly, and the setup column announces it.
 */
export function ModelBar({
  studio,
  onOpenPicker,
  onScreen = true,
  onFocusLost,
}: {
  studio: StudioState;
  onOpenPicker: () => void;
  onScreen?: boolean;
  /**
   * Focus went down with the bar, and nothing has focus now: the bar went away (a model became
   * ready) with focus in it; the picker it opened closed after the bar went away; or what replaced
   * the focused control has nothing to focus (an error without actions). Not called when focus had
   * moved on: out of the bar before it went, or to another element since.
   */
  onFocusLost?: () => void;
}): JSX.Element | null {
  const { t, rich } = useI18n();
  const pulse = useAttentionPulse(studio.modelAttention);
  const focusTarget = useRef<HTMLElement | null>(null);
  const setFocusTarget = useCallback((element: HTMLElement | null): void => {
    focusTarget.current = element;
  }, []);
  useAttentionFocus(studio.modelAttention, focusTarget);
  useRememberLoadAttempt(studio.loadingPresetId);
  const newError = useIsNew(studio.webLlmError);

  const view = modelBarView({
    support: studio.webGpuSupport,
    cachedModels: studio.cachedModels,
    loadedPresetId: studio.loadedPresetId,
    loadingPresetId: studio.loadingPresetId,
    backendTab: studio.backendTab,
    modelReady: studio.modelReady,
    modelStatus: studio.modelStatus,
    errorCode: studio.webLlmError?.code ?? null,
    lastLoadedPresetId: studio.lastLoadedPresetId,
    lastLoadCrashed: studio.lastLoadCrashed,
    lastLoadCrashedPresetId: studio.lastLoadCrashedPresetId,
  });
  const continueId = view.kind === "continue" ? view.presetId : null;

  const startRef = useRef<HTMLButtonElement | null>(null);
  const confirm = useLoadConfirm<"start">(
    studio.otherTabLoading !== null,
    () => startRef.current,
    (asked) => asked.presetId === continueId,
  );

  // A load started here: focus follows it to the progress (the button that started it is gone).
  const focusProgress = useRef(false);
  useEffect(() => {
    if (!focusProgress.current) return;
    if (view.kind === "loading" && focusTarget.current) {
      focusProgress.current = false;
      focusTarget.current.focus();
    } else if (view.kind === "hidden") {
      focusProgress.current = false;
    }
  });

  const load = (presetId: string): void => {
    rememberLoadAttempt(presetId);
    focusProgress.current = startsNewLoad(presetId, studio);
    void studio.handleLoadWebLlm(presetId).then(() => {
      focusProgress.current = false;
    });
  };

  // The bar goes away (the model became ready) while focus is in it, say on the progress or its
  // Cancel: the host places focus, before paint, instead of leaving it on <body>. Every view's root
  // is the same <div>, so its ref lets go only when the bar hides. Not when focus had moved on: out
  // of the bar before it went, or to another element since.
  const root = useFocusDeparture();
  /** The picker was opened from a control of the bar that had focus: the picker gives focus back to it. */
  const pickerFromBar = useRef(false);
  useIsoLayoutEffect(() => {
    if (!root.focusWentDown.current) return;
    root.focusWentDown.current = false;
    // The host is asked once (the picker that gave focus back to the bar closed in this commit).
    pickerFromBar.current = false;
    if (focusIsLost()) onFocusLost?.();
  });

  // The view changes while the bar stays, taking the control that had focus with it: Cancel or Stop
  // download once the load is cancelled, the progress when the load fails, Start or Choose … when a
  // load starts elsewhere. Focus lands on what replaced it instead of on <body>: the progress; the
  // error's first action (as when a send needs a model); Choose another, not Start, where a second
  // Enter would load again the model just cancelled (as Cancel in the Nerd setup column goes to
  // Change model); Choose model. The picker opened here gives focus back to its opener when it
  // closes; when that button has gone meanwhile (a load started in the picker, so the bar shows its
  // progress), focus lands in the bar the same way, or with the bar gone the host places it. Only
  // while focus is lost and no dialog is open, once per change: a question that opens focuses its
  // Cancel, and after a question, Start (see useLoadConfirm) and after a load started here, the
  // progress (above) come first.
  const parts = useFocusDepartures();
  const anotherRef = useRef<HTMLButtonElement | null>(null);
  const pickerOpen = studio.modelPicker !== null;
  const pickerWasOpen = useRef(pickerOpen);
  useEffect(() => {
    const replaced = parts.take();
    const pickerClosed = pickerWasOpen.current && !pickerOpen;
    pickerWasOpen.current = pickerOpen;
    const backFromPicker = pickerClosed && pickerFromBar.current;
    if (pickerClosed) pickerFromBar.current = false;
    if ((!replaced && !backFromPicker) || !focusIsLost() || isModalOpen()) return;
    if (view.kind === "hidden") {
      // Gone with focus in it: the root's departure has asked the host already.
      if (backFromPicker) onFocusLost?.();
      return;
    }
    const target = view.kind === "continue" ? anotherRef.current : focusTarget.current;
    if (target) target.focus({ preventScroll: true });
    else onFocusLost?.();
  });
  const openPicker = (): void => {
    pickerFromBar.current = hasFocusWithin(root.element.current);
    onOpenPicker();
  };

  const checking = gpuState(studio.webGpuSupport) === "checking";
  const regionRef = useMergedRefs<HTMLDivElement>(setFocusTarget, parts.ref);
  const questionRef = useMergedRefs<HTMLDivElement>(confirm.questionRef, parts.ref);
  // Start waits for the GPU check: the attention focus goes to Choose another meanwhile.
  const anotherButtonRef = useMergedRefs<HTMLButtonElement>(anotherRef, checking ? setFocusTarget : undefined);
  const chooseRef = useMergedRefs<HTMLButtonElement>(setFocusTarget, parts.ref);

  if (view.kind === "hidden") return null;

  const className = cx("ml-bar", pulse !== 0 && `ml-bar--pulse-${pulse}`);

  if (view.kind === "loading") {
    return (
      <div ref={root.ref} className={className} data-kind="loading">
        <LoadProgressView studio={studio} variant="compact" regionRef={regionRef} />
      </div>
    );
  }

  if (view.kind === "error") {
    const failedPresetId = failedPresetIdFor({
      reported: studio.failedPresetId,
      recalled: recallLoadAttempt(),
      failedToastModel: latestFailedToastModel(studio.toasts),
      lastLoadedPresetId: studio.lastLoadedPresetId,
      fallbackPresetId: studio.fallbackPresetId,
      recommendedPresetId: studio.recommendedPresetId,
    });
    return (
      <div ref={root.ref} className={cx(className, "ml-bar--plain")} data-kind="error">
        <OtherTabNote load={studio.otherTabLoading} compact />
        <LoadErrorView
          studio={studio}
          variant="compact"
          failedPresetId={failedPresetId}
          // As the launcher does: no "Try a smaller model" when nothing smaller can run here.
          onSmaller={
            errorSuggestsSmaller(view.code) && smallerPresetId(failedPresetId, studio.webGpuSupport) !== null
              ? openPicker
              : undefined
          }
          onLoad={load}
          // An open picker shows (and announces) the same error in front of this bar; off screen,
          // the Nerd setup column does.
          announce={newError && onScreen && studio.modelPicker === null}
          actionRef={setFocusTarget}
          rootRef={parts.ref}
        />
      </div>
    );
  }

  if (view.kind === "continue") {
    const presetId = view.presetId;
    const hasDraft = studio.inputText.trim() !== "";
    const begin = (): void => {
      if (!hasDraft) {
        load(presetId);
        return;
      }
      rememberLoadAttempt(presetId);
      const result = studio.queueSendAndLoad(presetId);
      // A reply running elsewhere ("busy") cannot queue: still start the model.
      if (result === "busy" || result === "empty") {
        load(presetId);
        return;
      }
      focusProgress.current = result === "queued" && startsNewLoad(presetId, studio);
    };
    const start = (): void => {
      const ask = needsParallelLoadConfirm(presetId, {
        otherTabLoading: studio.otherTabLoading,
        loadingPresetId: studio.loadingPresetId,
        loadedPresetId: studio.loadedPresetId,
      });
      if (ask) confirm.ask("start", presetId);
      else begin();
    };

    if (confirm.pending) {
      // The question says what the note above it would: it stands alone.
      return (
        <div ref={root.ref} className={className} data-kind="continue">
          <OtherTabConfirm
            className="ml-bar__confirm"
            load={studio.otherTabLoading}
            rootRef={questionRef}
            onConfirm={() => {
              confirm.close();
              begin();
            }}
            onCancel={confirm.cancel}
          />
        </div>
      );
    }

    const another = t("model.chooseAnother");
    return (
      <div ref={root.ref} className={className} data-kind="continue">
        <OtherTabNote load={studio.otherTabLoading} compact />
        <p className="ml-bar__text">{rich("model.continue", { model: <Ltr>{presetName(presetId)}</Ltr> })}</p>
        <div ref={parts.ref} className="ml-actions ml-bar__actions">
          <button
            ref={(element) => {
              startRef.current = element;
              // Start waits for the GPU check: focus goes to the other button meanwhile.
              if (!checking) setFocusTarget(element);
            }}
            type="button"
            className="ml-btn ml-btn--primary ml-btn--sm"
            disabled={checking}
            title={checking ? t("model.checkingGpu") : undefined}
            onClick={start}
          >
            <Play size={14} aria-hidden="true" />
            <span>{t(barStartLabelKey(studio.inputText))}</span>
          </button>
          <button
            ref={anotherButtonRef}
            type="button"
            className="ml-btn ml-btn--ghost ml-btn--sm ml-bar__another"
            // The label folds into the icon below 600 px: the tooltip names the button there.
            title={another}
            onClick={openPicker}
          >
            <ChevronsUpDown className="ml-bar__another-icon" size={16} aria-hidden="true" />
            <span className="ml-bar__another-label">{another}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div ref={root.ref} className={className} data-kind="choose">
      <OtherTabNote load={studio.otherTabLoading} compact />
      <span className="ml-dot" data-status="none" aria-hidden="true" />
      <p className="ml-bar__text">{t("model.noModel")}</p>
      <button ref={chooseRef} type="button" className="ml-btn ml-btn--primary ml-btn--sm" onClick={openPicker}>
        {t("model.choose")}
      </button>
    </div>
  );
}
