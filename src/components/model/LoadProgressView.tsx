import { Square, X } from "lucide-react";
import { useId, type JSX, type Ref } from "react";
import { getWebLlmPreset } from "../../adapters";
import type { StudioState } from "../../hooks/useStudioState";
import { Ltr, useI18n } from "../../i18n";
import { loadProgressDisplay, type LoadProgressDisplay } from "../../state/loadProgress";
import { cx } from "../ui/utils";
import { useNow } from "./modelHooks";
// ui.css defines .ui-visually-hidden (used here without any other primitive).
import "../ui/ui.css";
import "./model.css";

export type LoadProgressViewProps = {
  studio: StudioState;
  /** full = launcher card (title, bar, status, actions); compact = one row for the model bar. */
  variant: "full" | "compact";
  /** Offer "Try the demo while you wait" during the download (hero only). */
  showDemoLink?: boolean;
  /** The region (focusable with tabIndex -1), so a launcher can move focus here after "Start". */
  regionRef?: Ref<HTMLDivElement>;
  /**
   * Receives each control that comes and goes while the view stays ("Try the demo while you wait"
   * goes once the download is done), so the host can tell whether focus went down with it.
   */
  partRef?: Ref<HTMLButtonElement>;
};

/**
 * Progress of the in-browser model load (spec §4.2, [ux#5]): one bar that only moves forward,
 * "Downloading · 512 MB of 1.4 GB · ~2 min left" / "Loading into GPU memory…" / "Preparing GPU…",
 * elapsed time, and "Stop download" (parts are kept) or Cancel. Renders nothing when no model loads.
 * Owns its 1 s ticker so only this component re-renders every second.
 */
export function LoadProgressView({ studio, variant, showDemoLink = false, regionRef, partRef }: LoadProgressViewProps): JSX.Element | null {
  const { t, fmt, rich } = useI18n();
  const id = useId();
  const presetId = studio.loadingPresetId;
  const now = useNow(1_000, presetId !== null);
  if (presetId === null) return null;

  const name = getWebLlmPreset(presetId)?.shortName ?? presetId;
  const display: LoadProgressDisplay = studio.loadProgress
    ? loadProgressDisplay(studio.loadProgress, now)
    : {
        code: "checking",
        percent: 0,
        params: { elapsedSec: studio.loadStartedAt ? Math.max(0, Math.floor((now - studio.loadStartedAt) / 1_000)) : 0 },
      };
  const { code, percent, params } = display;
  const downloading = code === "downloading";

  const phase =
    code === "checking"
      ? t("model.progress.checking")
      : code === "downloading"
        ? t("model.progress.downloading")
        : code === "loading"
          ? studio.loadProgress?.cached
            ? t("model.progress.loadingCached")
            : t("model.progress.loadingGpu")
          : code === "preparing"
            ? t("model.progress.preparing")
            : t("model.status.ready");

  const segments: string[] = [phase];
  if (downloading) {
    if (params.doneMB !== undefined && params.totalMB !== undefined) {
      segments.push(t("model.progress.amount", { done: fmt.megabytes(params.doneMB), total: fmt.megabytes(params.totalMB) }));
    } else if (params.doneMB !== undefined) {
      segments.push(fmt.megabytes(params.doneMB));
    }
    if (params.etaSec !== undefined) segments.push(t("time.left", { duration: fmt.duration(params.etaSec * 1_000) }));
  }
  const elapsed = params.elapsedSec > 0 ? t("model.progress.elapsed", { duration: fmt.duration(params.elapsedSec * 1_000) }) : null;
  if (variant === "full" && elapsed) segments.push(elapsed);

  const percentText = fmt.percent(percent / 100);
  const titleId = `${id}-title`;
  const statusId = `${id}-status`;
  const title = rich("model.progress.label", { model: <Ltr>{name}</Ltr> });

  const bar = (
    <div
      className="ml-progress__track"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-valuetext={percentText}
      aria-labelledby={titleId}
      aria-describedby={statusId}
    >
      <div className="ml-progress__fill" style={{ inlineSize: `${percent}%` }} />
    </div>
  );

  const cancelLabel = downloading ? t("model.progress.stopDownload") : t("common.cancel");
  // The model bar's button folds into its icon below 600 px (model.css): the tooltip names it there.
  const cancel =
    variant === "compact" ? (
      <button
        type="button"
        className="ml-btn ml-btn--sm ml-progress__cancel"
        title={downloading ? t("model.progress.stopDownloadHint") : cancelLabel}
        onClick={studio.handleCancelLoad}
      >
        {downloading ? (
          <Square className="ml-progress__cancel-icon" size={12} fill="currentColor" aria-hidden="true" />
        ) : (
          <X className="ml-progress__cancel-icon" size={16} aria-hidden="true" />
        )}
        <span className="ml-progress__cancel-label">{cancelLabel}</span>
      </button>
    ) : (
      <button type="button" className="ml-btn ml-btn--sm" onClick={studio.handleCancelLoad}>
        {cancelLabel}
      </button>
    );

  const status = (
    <p id={statusId} className="ml-progress__status">
      {segments.map((text, index) => (
        <span key={index} className="ml-seg">
          {text}
        </span>
      ))}
    </p>
  );

  // Announce phase changes only (not every tick).
  const live = (
    <span className="ui-visually-hidden" aria-live="polite">
      {phase}
    </span>
  );

  if (variant === "compact") {
    // Title and status share a block: one wrapping line on wide screens; below 600 px two short
    // lines, each cut with an ellipsis, beside the percent and the button (model.css).
    return (
      <div ref={regionRef} tabIndex={-1} role="group" aria-labelledby={titleId} className="ml-progress ml-progress--compact">
        <div className="ml-progress__row">
          <div className="ml-progress__summary">
            <span id={titleId} className="ml-progress__title">
              {title}
            </span>
            {status}
          </div>
          <span className="ml-progress__percent" aria-hidden="true">
            {percentText}
          </span>
          {cancel}
        </div>
        {bar}
        {live}
      </div>
    );
  }

  return (
    <div ref={regionRef} tabIndex={-1} role="group" aria-labelledby={titleId} className={cx("ml-progress", "ml-progress--full")}>
      <div className="ml-progress__head">
        <span id={titleId} className="ml-progress__title">
          {title}
        </span>
        <span className="ml-progress__percent" aria-hidden="true">
          {percentText}
        </span>
      </div>
      {bar}
      {status}
      <div className="ml-actions">
        {cancel}
        {downloading ? <span className="ml-muted">{t("model.progress.partsKept")}</span> : null}
        {showDemoLink && downloading && studio.backendTab !== "demo" ? (
          <button ref={partRef} type="button" className="ml-link ml-progress__demo" onClick={() => void studio.switchToDemo()}>
            {t("model.demoWhileWaiting")}
          </button>
        ) : null}
      </div>
      {live}
    </div>
  );
}
