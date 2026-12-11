import { useId, useRef, type JSX, type KeyboardEvent, type RefCallback } from "react";
import {
  presetAvailability,
  type CachedModelInfo,
  type WebGpuSupport,
  type WebLlmPreset,
} from "../../adapters";
import { Ltr, useI18n } from "../../i18n";
import type { ModelBackendTab } from "../../state/types";
import { nextRovingIndex } from "../ui/roving";
import { cx, isRtl } from "../ui/utils";
import { effectiveVramMB, presetFit, presetSize } from "./modelUi";
// ui.css defines .ui-visually-hidden (used here without any other primitive).
import "../ui/ui.css";
import "./model.css";

export type PresetChoicesProps = {
  presets: readonly WebLlmPreset[];
  /** The highlighted preset (local launcher state; may belong to another group). */
  selectedId: string | null;
  onSelect: (presetId: string) => void;
  /** cards = featured cards with role line and feature tags; rows = compact rows ("All models"). */
  layout: "cards" | "rows";
  /** Accessible name of the radio group (translated). */
  label: string;
  support: WebGpuSupport | null;
  cachedModels: Readonly<Record<string, CachedModelInfo | undefined>>;
  recommendedPresetId: string;
  loadedPresetId: string | null;
  loadingPresetId: string | null;
  backendTab: ModelBackendTab;
  /**
   * Given each card's element, to tell whether focus went down with a card that left the list (a
   * retired model removed meanwhile): `useFocusDepartures().ref`.
   */
  departureRef?: RefCallback<HTMLElement>;
};

/**
 * Model choices as a radio group: name, "Recommended for this device", role
 * line, feature tags, download size (or "Downloaded" / "412 MB of 1.4 GB saved · Resume"), and a
 * plain fit label with the GPU memory in a tooltip. Selecting only highlights; the launcher's
 * primary button commits. Roving tabindex: arrows move and select (Left / Right follow the visual
 * direction in RTL), Home / End jump; models this GPU cannot run are skipped.
 */
export function PresetChoices({
  presets,
  selectedId,
  onSelect,
  layout,
  label,
  support,
  cachedModels,
  recommendedPresetId,
  loadedPresetId,
  loadingPresetId,
  backendTab,
  departureRef,
}: PresetChoicesProps): JSX.Element {
  const { t, fmt } = useI18n();
  const baseId = useId();
  const items = useRef(new Map<string, HTMLDivElement>());

  const disabledOf = (preset: WebLlmPreset): boolean => {
    const availability = presetAvailability(preset, support);
    return !availability.ok && availability.reason !== "checking";
  };
  // The GPU adapter name only as a tooltip on the recommendation.
  const gpuName = support?.supported ? support.adapterName?.trim() : undefined;
  const enabled = presets.filter((p) => !disabledOf(p));
  const selectedHere = enabled.some((p) => p.id === selectedId);
  const tabStopId = selectedHere ? selectedId : (enabled[0]?.id ?? null);

  const moveTo = (preset: WebLlmPreset | undefined): void => {
    if (!preset) return;
    items.current.get(preset.id)?.focus();
    onSelect(preset.id);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-preset-id]");
    const currentId = target?.getAttribute("data-preset-id") ?? null;
    const index = enabled.findIndex((p) => p.id === currentId);
    if (event.key === " " || event.key === "Enter") {
      const current = enabled[index];
      if (current) {
        event.preventDefault();
        onSelect(current.id);
      }
      return;
    }
    let next: number | null;
    if (event.key === "ArrowDown") next = index < 0 ? 0 : (index + 1) % enabled.length;
    else if (event.key === "ArrowUp") next = index < 0 ? enabled.length - 1 : (index - 1 + enabled.length) % enabled.length;
    else next = nextRovingIndex(index, enabled.length, event.key, isRtl(event.currentTarget));
    if (next === null || enabled.length === 0) return;
    event.preventDefault();
    moveTo(enabled[next]);
  };

  return (
    <div role="radiogroup" aria-label={label} className={layout === "cards" ? "ml-cards" : "ml-rows"} onKeyDown={onKeyDown}>
      {presets.map((preset, index) => {
        const disabled = disabledOf(preset);
        const checked = preset.id === selectedId;
        const nameId = `${baseId}-${index}-name`;
        const descId = `${baseId}-${index}-desc`;
        const badgeId = `${baseId}-${index}-badge`;
        const stateId = `${baseId}-${index}-state`;
        const roleKey = `model.role.${preset.id}`;
        const size = presetSize(preset, cachedModels[preset.id]);
        const sizeText =
          size.kind === "downloaded"
            ? t("model.size.downloaded")
            : size.kind === "partial"
              ? t("model.size.partial", { saved: fmt.bytes(size.savedBytes), total: fmt.bytes(size.totalBytes) })
              : t("model.size.download", { size: fmt.megabytes(size.mb) });
        const vramText = t("model.fitVram", { size: fmt.megabytes(effectiveVramMB(preset, support)) });
        const isLoading = loadingPresetId === preset.id;
        const inUse = !isLoading && loadedPresetId === preset.id && backendTab === "webgpu";
        const recommended = preset.id === recommendedPresetId && !disabled;
        // A radio's children are presentational: the badges reach screen readers only through these ids.
        const describedBy = [recommended ? badgeId : null, isLoading || inUse ? stateId : null, descId].filter(Boolean).join(" ");
        return (
          <div
            key={preset.id}
            ref={(el) => {
              if (!el) return undefined;
              items.current.set(preset.id, el);
              const departed = departureRef?.(el);
              return () => {
                if (items.current.get(preset.id) === el) items.current.delete(preset.id);
                if (typeof departed === "function") departed();
              };
            }}
            role="radio"
            aria-checked={checked}
            aria-disabled={disabled || undefined}
            aria-labelledby={nameId}
            aria-describedby={describedBy}
            tabIndex={preset.id === tabStopId ? 0 : -1}
            data-preset-id={preset.id}
            className={cx("ml-card", layout === "rows" && "ml-card--row")}
            onClick={() => {
              if (!disabled) onSelect(preset.id);
            }}
          >
            <span className="ml-card__radio" aria-hidden="true" />
            <span className="ml-card__main">
              <span className="ml-card__head">
                <span id={nameId} className="ml-card__name">
                  <Ltr>{preset.shortName}</Ltr>
                </span>
                {recommended ? (
                  <span id={badgeId} className="ml-badge" title={gpuName ? t("model.gpu", { name: gpuName }) : undefined}>
                    {t("model.recommended")}
                  </span>
                ) : null}
                {isLoading ? (
                  <span id={stateId} className="ml-badge ml-badge--warn">
                    {t("common.loading")}
                  </span>
                ) : null}
                {inUse ? (
                  <span id={stateId} className="ml-badge ml-badge--ok">
                    {t("model.inUse")}
                  </span>
                ) : null}
              </span>
              <span id={descId} className="ml-card__desc">
                {t.has(roleKey) ? <span className="ml-card__role">{t(roleKey)}</span> : null}
                {layout === "cards" && preset.features.length > 0 ? (
                  <span className="ml-tags">
                    {preset.features.map((feature) => (
                      <span key={feature} className="ml-tag">
                        {t(`model.feature.${feature}`)}
                      </span>
                    ))}
                  </span>
                ) : null}
                <span className="ml-card__meta">
                  <span className={cx("ml-seg", "ml-card__size", size.kind === "downloaded" && "ml-card__size--ok")}>{sizeText}</span>
                  {/* The fit stays the last segment (no separator after it); the memory is its tooltip and screen-reader text. */}
                  <span className="ml-seg ml-card__fit" title={vramText}>
                    {t(`model.fit.${presetFit(preset, support)}`)}
                    <span className="ui-visually-hidden"> {vramText}</span>
                  </span>
                </span>
                {disabled ? <span className="ml-card__unsupported">{t("model.notSupported")}</span> : null}
              </span>
            </span>
          </div>
        );
      })}
    </div>
  );
}
