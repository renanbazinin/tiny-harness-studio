import { ChevronDown } from "lucide-react";
import type { JSX, ReactNode } from "react";
import { getWebLlmPreset } from "../../adapters";
import type { StudioState } from "../../hooks/useStudioState";
import { Ltr, useI18n } from "../../i18n";
import { loadProgressDisplay } from "../../state/loadProgress";
import { cx } from "../ui/utils";
import { useAttentionPulse, useRememberLoadAttempt } from "./modelHooks";
// ui.css defines .ui-visually-hidden (used here without any other primitive).
import "../ui/ui.css";
import "./model.css";

/**
 * Header pill (spec §3.1): status dot + the current model; opens the model picker.
 * none → grey "Choose model" · loading → amber pulsing "Gemma 2 2B · 34%" · ready → green name ·
 * unverified (server not tested) → amber name, "Not tested yet" · error → red "Load failed" ·
 * demo → blue "Demo" ("Demo · Gemma 2 2B 34%", pulsing, while a model loads in the background).
 * Shows `pillPresetId` (loading ?? loaded) and pulses when `modelAttention` changes.
 */
export function ModelPill({ studio, onClick }: { studio: StudioState; onClick: () => void }): JSX.Element {
  const { t, fmt, rich } = useI18n();
  const pulse = useAttentionPulse(studio.modelAttention);
  // The pill is always mounted: it remembers which preset a load was for ("Try again" after a failure).
  useRememberLoadAttempt(studio.loadingPresetId);

  const status = studio.modelStatus;
  const preset = studio.pillPresetId ? getWebLlmPreset(studio.pillPresetId) : undefined;
  const modelName = studio.backendTab === "webgpu" && preset ? preset.shortName : studio.modelShortLabel;
  const percentText = (): string => fmt.percent((studio.loadProgress ? loadProgressDisplay(studio.loadProgress).percent : 0) / 100);
  // "Try the demo while you wait": the demo answers, the download goes on.
  const loadingPreset = studio.loadingPresetId ? getWebLlmPreset(studio.loadingPresetId) : undefined;
  const backgroundLoad = status === "demo" && loadingPreset !== undefined;

  let label: ReactNode;
  let statusText: string | null = null;
  switch (status) {
    case "none":
      label = t("model.choose");
      break;
    case "loading":
      label = rich("model.pill.loading", { model: <Ltr>{modelName}</Ltr>, percent: percentText() });
      break;
    case "ready":
      label = <Ltr>{modelName}</Ltr>;
      statusText = t("model.status.ready");
      break;
    case "unverified":
      label = <Ltr>{modelName}</Ltr>;
      statusText = t("model.status.unverified");
      break;
    case "error":
      label = t("model.status.error");
      break;
    case "demo":
      if (loadingPreset) {
        label = rich("model.pill.demoLoading", { model: <Ltr>{loadingPreset.shortName}</Ltr>, percent: percentText() });
        statusText = t("common.loading");
      } else {
        label = t("app.model.demo");
      }
      break;
  }

  return (
    <button
      type="button"
      className={cx("ml-pill", pulse !== 0 && `ml-pill--pulse-${pulse}`)}
      data-status={status}
      aria-haspopup="dialog"
      title={status === "unverified" ? t("model.status.unverified") : t("model.pill.change")}
      onClick={onClick}
    >
      <span className="ml-dot" data-status={status} data-busy={backgroundLoad || undefined} aria-hidden="true" />
      <span className="ml-pill__label">{label}</span>
      {statusText ? <span className="ui-visually-hidden"> {statusText}</span> : null}
      <ChevronDown className="ml-pill__chevron" size={14} aria-hidden="true" />
    </button>
  );
}
