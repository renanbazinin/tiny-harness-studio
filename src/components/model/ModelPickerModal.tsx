import { Settings } from "lucide-react";
import { useEffect, useId, useRef, useState, type JSX } from "react";
import type { StudioState } from "../../hooks/useStudioState";
import { useI18n } from "../../i18n";
import { Dialog, Tabs, tabDomId, tabPanelProps } from "../ui";
import { DownloadedModels } from "./DownloadedModels";
import { LauncherBody } from "./ModelLauncher";
import { ServerConnectForm } from "./ServerConnectForm";
import "./model.css";

type PickerTab = "device" | "server";

/**
 * The model picker dialog (spec §4.8): "On this device" (the launcher in its modal variant plus
 * downloaded-model management) and "Server or API" (the server form). A load started here keeps
 * the dialog open with progress (closing it lets the load continue; the pill shows the percent)
 * and closes it when the model is ready. Footer: "See the demo" and Settings.
 */
export function ModelPickerModal({
  studio,
  initialTab = "device",
  onClose,
}: {
  studio: StudioState;
  initialTab?: "device" | "server";
  onClose: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const prefix = useId();
  const [tab, setTab] = useState<PickerTab>(initialTab);
  const { refreshCachedModels, refreshStorageEstimate } = studio;
  const focusTab = useRef(false);

  // "Use a local server…" switches tabs: move focus to the selected tab (the link is gone).
  useEffect(() => {
    if (!focusTab.current) return;
    focusTab.current = false;
    document.getElementById(tabDomId(prefix, tab))?.focus();
  }, [tab, prefix]);

  // Fresh cache and storage numbers each time the picker opens.
  useEffect(() => {
    void refreshCachedModels();
    void refreshStorageEstimate();
  }, [refreshCachedModels, refreshStorageEstimate]);

  const openServerTab = (): void => {
    focusTab.current = true;
    setTab("server");
  };

  const footer = (
    <div className="ml-picker__footer">
      <button
        type="button"
        className="ml-link ml-link--muted"
        onClick={() => {
          void studio.switchToDemo();
          onClose();
        }}
      >
        {t("model.seeDemo")}
      </button>
      <button
        type="button"
        className="ml-btn ml-btn--ghost"
        onClick={() => {
          onClose();
          studio.setSettingsOpen(true);
        }}
      >
        <Settings size={14} aria-hidden="true" />
        <span>{t("common.settings")}</span>
      </button>
    </div>
  );

  return (
    <Dialog open onClose={onClose} title={t("model.pickerTitle")} size="lg" className="ml-picker" footer={footer}>
      <Tabs<PickerTab>
        ariaLabel={t("model.pickerTitle")}
        idPrefix={prefix}
        value={tab}
        onChange={setTab}
        fitted
        tabs={[
          { id: "device", label: t("common.onThisDevice") },
          { id: "server", label: t("model.server.tab") },
        ]}
      />
      <div {...tabPanelProps(prefix, tab)} className="ml-picker__panel">
        {tab === "device" ? (
          <>
            <LauncherBody studio={studio} variant="modal" onDone={onClose} onUseServer={openServerTab} />
            <DownloadedModels studio={studio} />
          </>
        ) : (
          <ServerConnectForm studio={studio} onConnected={onClose} intro />
        )}
      </div>
    </Dialog>
  );
}
