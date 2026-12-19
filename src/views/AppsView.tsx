import { ArrowLeft, Clapperboard, Cpu, MessageSquare, PanelLeft, Server, Settings, X } from "lucide-react";
import { Suspense, useEffect, useRef, useState } from "react";
import { Gallery } from "../../demos/gallery";
import { DEMOS } from "../../demos/registry";
import { DemoShell } from "../../demos/kit/DemoShell";
import { StudioSession } from "../../demos/kit/EngineContext";
import { createModelEngine, type Engine } from "../../demos/kit/engine";
import { ThemeToggle } from "../../demos/kit/ThemeToggle";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { ModelPickerModal } from "../components/model/ModelPickerModal";
import { ModelPill } from "../components/model/ModelPill";
import { SettingsModal } from "../components/settings/SettingsModal";
import { SidebarDrawer } from "../components/shell/ConversationSidebar";
import { AppMenu, StudioBrand } from "../components/shell/StudioNav";
import { IconButton, LanguageMenu, Spinner } from "../components/ui";
import type { StudioState } from "../hooks/useStudioState";
import { useI18n } from "../i18n";
import { useMediaQuery } from "../lib/useMediaQuery";
import "../../demos/kit/kit.css";

function host(url: string) {
  try { return new URL(url).host; } catch { return ""; }
}

// Keep the app's counters across routes. Never send app inputs to a server
// merely because it was previously selected for Chat.
function useStudioEngine(studio: StudioState) {
  const { backendTab, loadedPresetId, modelReady, isRunning, appAdapter, modelShortLabel, openAiConfig } = studio;
  const server = backendTab === "openai";
  const address = server ? host(openAiConfig.baseUrl) : "";
  const [approved, setApproved] = useState<typeof openAiConfig | null>(null);
  const [paused, setPaused] = useState(false);
  const [live, setLive] = useState<{ key: string; engine: Engine } | null>(null);
  const available = modelReady && backendTab !== "demo" && !isRunning;
  const key = server ? JSON.stringify([openAiConfig.baseUrl, openAiConfig.model]) : loadedPresetId ?? "";
  const enabled = available && (!server || (!!address && approved === openAiConfig));
  useEffect(() => {
    if (!enabled) { setLive(null); return; }
    const adapter = appAdapter();
    setLive(adapter ? { key, engine: createModelEngine({
      adapter, kind: server ? "server" : "webgpu", label: modelShortLabel, where: server ? address : "in this tab",
    }) } : null);
  }, [enabled, key, server, appAdapter, address, modelShortLabel]);
  useEffect(() => { setPaused(false); }, [key]);
  const model = enabled && live?.key === key && !paused ? live.engine : null;
  return { model, available, address, switchMode: () => {
    if (model) setPaused(true);
    else {
      if (server) setApproved(openAiConfig);
      setPaused(false);
    }
  } };
}

export default function AppsView({ studio, slug }: { studio: StudioState; slug: string }) {
  const { t } = useI18n();
  const entry = DEMOS.find(({meta}) => meta.slug === slug);
  const { model, available, address, switchMode } = useStudioEngine(studio);
  const narrow = useMediaQuery("(max-width: 1164px)");
  const [drawer, setDrawer] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  const back = entry ? "#/apps" : "#/";
  const label = entry ? t("sidebar.apps") : studio.uiMode === "nerd" ? t("sidebar.nerdMode") : t("sidebar.chat");
  const close = () => setDrawer(false);
  useEffect(() => {
    document.title = (entry?.meta.title ?? t("sidebar.apps")) + " · TinyHarness Studio";
    setDrawer(false);
    content.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [entry, t]);
  useEffect(() => { if (!narrow) setDrawer(false); }, [narrow]);
  const menu = <div className="studio-app-nav">
    <div className="studio-app-brand"><StudioBrand />
      {narrow && <IconButton label={t("sidebar.close")} icon={<X size={16} />} onClick={close} />}
    </div>
    <a className="studio-chat-link" href="#/" onClick={() => studio.setUiMode("minimal")}>
      <MessageSquare size={16} aria-hidden />{t("sidebar.chat")}
    </a>
    <AppMenu current={entry?.meta.slug ?? ""} onNavigate={close} />
    <div className="studio-app-settings">
      <button type="button" className="cv-side__foot-btn" onClick={() => { close(); studio.setSettingsOpen(true); }}>
        <Settings size={16} aria-hidden />{t("common.settings")}
      </button>
      <LanguageMenu compact align="end" />
    </div>
  </div>;
  const ModeIcon = model ? model.kind === "server" ? Server : Cpu : Clapperboard;
  const shown = narrow ? drawer : !collapsed;
  return <StudioSession model={model}>
    <div className="studio-workspace">
      {!narrow && !collapsed && <aside>{menu}</aside>}
      {narrow && drawer && <SidebarDrawer id="apps-drawer" label={t("sidebar.apps")} onClose={close}>{menu}</SidebarDrawer>}
      <div className="studio-app-body">
        <header className="studio-bar">
          <IconButton label={shown ? t("sidebar.close") : t("sidebar.open")} aria-expanded={shown}
            icon={<PanelLeft size={17} className="flip-rtl" />}
            onClick={() => narrow ? setDrawer(!drawer) : setCollapsed(!collapsed)} />
          <a href={back}><ArrowLeft className="flip-rtl" size={16} aria-hidden />{label}</a>
          <div className="cv-header__pill"><ModelPill studio={studio} onClick={() => studio.openModelPicker()} /></div>
          <ThemeToggle light={t("sidebar.light")} dark={t("sidebar.dark")} />
        </header>
        <div className="studio-mode" dir="ltr" lang="en">
          <ModeIcon size={15} aria-hidden />
          <span role="status">{model ? model.kind === "server" ? "Sending to " + address : "Running on this device"
            : studio.isRunning ? "Scripted while Chat is busy" : available ? "Scripted replies" : "Scripted replies · Choose a model above for live AI"}</span>
          {available && <button type="button" onClick={switchMode}>
            {model ? "Use scripted replies" : address ? "Send app inputs to " + address : "Use Studio model"}
          </button>}
        </div>
        <div tabIndex={-1} ref={content} className="studio-content" dir="ltr" lang="en">
          {entry ? <DemoShell meta={entry.meta} embedded key={entry.meta.slug}>
            <ErrorBoundary>
              <Suspense fallback={<Spinner label={t("common.loading")} />}><entry.Component /></Suspense>
            </ErrorBoundary>
          </DemoShell> : <Gallery embedded />}
        </div>
      </div>
      {studio.modelPicker !== null && <ModelPickerModal studio={studio}
        initialTab={studio.modelPicker === "openai" ? "server" : "device"} onClose={studio.closeModelPicker} />}
      {studio.settingsOpen && <SettingsModal studio={studio} onClose={() => studio.setSettingsOpen(false)}
        onOpenModelPicker={() => { studio.setSettingsOpen(false); studio.openModelPicker(); }} />}
    </div>
  </StudioSession>;
}
