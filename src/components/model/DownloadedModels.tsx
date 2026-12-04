import { Trash2 } from "lucide-react";
import { useId, useRef, useState, type JSX } from "react";
import { cacheDeleteBlocker } from "../../hooks/studioLogic";
import type { StudioState } from "../../hooks/useStudioState";
import { Ltr, useI18n } from "../../i18n";
import { isolate } from "../../lib/bidi";
import { IconButton } from "../ui";
import { useIsoLayoutEffect } from "../ui/utils";
import { ConfirmButton } from "./InlineConfirm";
import { focusIsLost, useFocusDepartures, useMountedRef } from "./modelHooks";
import { downloadedModels } from "./modelUi";
import "./model.css";

export type DownloadedModelsProps = {
  studio: StudioState;
  /** Heading level of the section title (h3 inside dialogs). Default h3. */
  headingLevel?: "h2" | "h3";
};

/**
 * Downloaded-model management (spec §4.8, [ux MISSING 4, 5]): each downloaded (or partly
 * downloaded) listed model with its size and Remove (asks first; disabled for the model that is
 * loading or loaded), plus the browser storage in use. Announces removals politely. Focus stays on
 * the confirming Remove while the model is removed; when its row goes, focus that went down with it
 * moves to the section's title (focus the user moved elsewhere meanwhile stays there).
 */
export function DownloadedModels({ studio, headingLevel = "h3" }: DownloadedModelsProps): JSX.Element {
  const { t, fmt, rich } = useI18n();
  const id = useId();
  const mounted = useMountedRef();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const [status, setStatus] = useState("");
  const list = downloadedModels(studio.cachedModels);
  const Heading = headingLevel;
  const headingId = `${id}-title`;

  const remove = async (presetId: string, name: string): Promise<void> => {
    const result = await studio.deleteCachedModel(presetId);
    if (!mounted.current) return;
    setStatus(result.ok ? t("model.downloaded.removed", { model: isolate(name) }) : t("model.downloaded.inUse"));
  };

  // A row goes away with focus in it (its model removed while focus stayed on the confirming button,
  // or the list refreshed): the row and its trigger are gone, so focus lands on the section's title,
  // before paint, instead of on <body>. Not when the user moved focus on while the model was removed.
  const rows = useFocusDepartures();
  useIsoLayoutEffect(() => {
    if (rows.take() && focusIsLost()) headingRef.current?.focus();
  });

  return (
    <section className="ml-downloads" aria-labelledby={headingId}>
      <Heading id={headingId} ref={headingRef} tabIndex={-1} className="ml-section-title">
        {t("model.downloaded.title")}
      </Heading>
      {list.length === 0 ? (
        <p className="ml-muted">{t("model.downloaded.empty")}</p>
      ) : (
        <ul className="ml-downloads__list">
          {list.map((item) => {
            const name = item.preset.shortName;
            const blocker = cacheDeleteBlocker(item.preset.id, [studio.loadingPresetId, studio.loadedPresetId]);
            const sizeText = item.partial
              ? t("model.downloaded.partial", {
                  saved: fmt.bytes(item.bytes),
                  total: item.totalBytes !== undefined ? fmt.bytes(item.totalBytes) : fmt.megabytes(item.preset.downloadMB),
                })
              : item.bytes !== undefined
                ? fmt.bytes(item.bytes)
                : fmt.megabytes(item.preset.downloadMB);
            const confirmSize = fmt.bytes(item.bytes ?? item.preset.downloadMB * 1024 * 1024);
            return (
              <li key={item.preset.id} ref={rows.ref} className="ml-downloads__row">
                <ConfirmButton
                  className="ml-downloads__confirm"
                  message={rich("model.downloaded.confirm", { model: <Ltr>{name}</Ltr>, size: confirmSize })}
                  confirmLabel={t("common.remove")}
                  onConfirm={() => remove(item.preset.id, name)}
                  // Refused because the model started loading meanwhile: Remove is now disabled.
                  fallbackFocusRef={headingRef}
                  trigger={(open, ref) => (
                    <>
                      <span className="ml-downloads__name">
                        <Ltr>{name}</Ltr>
                      </span>
                      <span className="ml-downloads__size">{sizeText}</span>
                      {blocker ? <span className="ml-badge ml-badge--ok">{t("model.inUse")}</span> : null}
                      <IconButton
                        ref={ref}
                        size="sm"
                        tone="danger"
                        icon={<Trash2 size={14} />}
                        label={t("model.downloaded.remove", { model: isolate(name) })}
                        title={blocker ? t("model.downloaded.inUse") : undefined}
                        disabled={blocker !== null}
                        onClick={open}
                      />
                    </>
                  )}
                />
              </li>
            );
          })}
        </ul>
      )}
      {studio.storageEstimate ? (
        <p className="ml-muted">
          {t("model.storage", { used: fmt.bytes(studio.storageEstimate.usage), quota: fmt.bytes(studio.storageEstimate.quota) })}
        </p>
      ) : null}
      <p className="ui-visually-hidden" role="status" aria-live="polite">
        {status}
      </p>
    </section>
  );
}
