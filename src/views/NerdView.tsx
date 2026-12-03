import { useState } from "react";
import { Activity, Cpu, Layers, MessageSquare, Sliders, Sparkles, Terminal } from "lucide-react";
import type { StudioState } from "../hooks/useStudioState";
import { ChatPane } from "../components/ChatPane";
import { Sidebar } from "../components/Sidebar";
import { VisualizerPane } from "../components/VisualizerPane";

type MobilePane = "sidebar" | "chat" | "viz";

type NerdViewProps = {
  studio: StudioState;
};

export function NerdView({ studio }: NerdViewProps) {
  const {
    uiMode,
    setUiMode,
    vizTab,
    setVizTab,
    store,
    documents,
    config,
    setConfig,
    customTools,
    addCustomTool,
    toggleCustomTool,
    deleteCustomTool,
    backendTab,
    setBackendTab,
    webGpuSupport,
    selectedWebLlmModel,
    setSelectedWebLlmModel,
    webLlmStatus,
    webLlmProgress,
    webLlmError,
    handleLoadWebLlm,
    handleUnloadWebLlm,
    openAiConfig,
    setOpenAiConfig,
    activeModelLabel,
    resolvedBudget,
    livePlan,
    messages,
    inputText,
    setInputText,
    isRunning,
    events,
    steps,
    activeCalls,
    snapshots,
    coverage,
    lastResult,
    jumpTarget,
    handleUploadFiles,
    handlePasteDocument,
    handleLoadSamples,
    handleDeleteDocument,
    handleClearDocuments,
    handleSend,
    handleStop,
    handleClearChat,
    handleResetConfig,
    handleExportConfigJson,
    handleImportConfigJson,
  } = studio;

  const [mobilePane, setMobilePane] = useState<MobilePane>("chat");

  const inlineCount = livePlan?.inline.length ?? 0;
  const cardCount = livePlan?.searchable.length ?? 0;

  return (
    <div className="studio-shell">
      {/* Top Bar */}
      <header className="studio-topbar">
        <div className="brand-group">
          <div className="brand-logo">
            <Layers size={16} />
          </div>
          <div>
            <div className="brand-title">
              <span>TinyHarness Studio</span>
              <span className="badge badge-cyan mono">
                {config.inlineTokens.toLocaleString()} tok threshold
              </span>
            </div>
          </div>
          <span className="brand-subtitle">Nerd Workbench</span>
        </div>

        <div className="topbar-right">
          {documents.length > 0 && (
            <span className="badge badge-muted mono">
              {inlineCount} inline · {cardCount} card+tools
            </span>
          )}
          <span className={`badge ${config.bypassHarness ? "badge-rose" : "badge-emerald"}`}>
            <Cpu size={11} /> {config.bypassHarness ? "Raw Truncation" : "Harness ON"}
          </span>

          <div className="mode-switcher" role="group" aria-label="Interface Mode">
            <button
              type="button"
              className={`mode-btn ${uiMode === "minimal" ? "active" : ""}`}
              onClick={() => setUiMode("minimal")}
            >
              <Sparkles size={11} /> Minimal
            </button>
            <button
              type="button"
              className={`mode-btn ${uiMode === "nerd" ? "active" : ""}`}
              onClick={() => setUiMode("nerd")}
            >
              <Terminal size={11} /> Nerd Mode
            </button>
          </div>
        </div>
      </header>

      {/* Narrow Viewport Switcher */}
      <div className="mobile-pane-switcher">
        <button
          type="button"
          className={`segmented-btn ${mobilePane === "sidebar" ? "active" : ""}`}
          onClick={() => setMobilePane("sidebar")}
        >
          <Sliders size={12} /> Setup &amp; Files
        </button>
        <button
          type="button"
          className={`segmented-btn ${mobilePane === "chat" ? "active" : ""}`}
          onClick={() => setMobilePane("chat")}
        >
          <MessageSquare size={12} /> Chat
        </button>
        <button
          type="button"
          className={`segmented-btn ${mobilePane === "viz" ? "active" : ""}`}
          onClick={() => setMobilePane("viz")}
        >
          <Activity size={12} /> Visualizer
        </button>
      </div>

      {/* 3-Pane Studio Workspace */}
      <main className="studio-grid">
        <aside className={`pane ${mobilePane !== "sidebar" ? "mobile-hidden" : ""}`}>
          <Sidebar
            backendTab={backendTab}
            onChangeBackendTab={setBackendTab}
            webGpuSupport={webGpuSupport}
            selectedWebLlmModel={selectedWebLlmModel}
            onChangeWebLlmModel={setSelectedWebLlmModel}
            webLlmStatus={webLlmStatus}
            webLlmProgress={webLlmProgress}
            webLlmError={webLlmError}
            onLoadWebLlm={handleLoadWebLlm}
            onUnloadWebLlm={handleUnloadWebLlm}
            openAiConfig={openAiConfig}
            onChangeOpenAiConfig={setOpenAiConfig}
            config={config}
            onChangeConfig={setConfig}
            customTools={customTools}
            onAddCustomTool={addCustomTool}
            onToggleCustomTool={toggleCustomTool}
            onDeleteCustomTool={deleteCustomTool}
            onResetConfig={handleResetConfig}
            onExportConfigJson={handleExportConfigJson}
            onImportConfigJson={handleImportConfigJson}
            documents={documents}
            plan={livePlan}
            onUploadFiles={handleUploadFiles}
            onPasteDocument={handlePasteDocument}
            onLoadSamples={handleLoadSamples}
            onDeleteDocument={handleDeleteDocument}
            onClearDocuments={handleClearDocuments}
            isBusy={isRunning}
          />
        </aside>

        <section className={`pane pane-center ${mobilePane !== "chat" ? "mobile-hidden" : ""}`}>
          <ChatPane
            messages={messages}
            documents={documents}
            modelLabel={activeModelLabel}
            backendTab={backendTab}
            showThinking={config.showThinking}
            bypassHarness={config.bypassHarness}
            isRunning={isRunning}
            inputText={inputText}
            onChangeInput={setInputText}
            onSend={handleSend}
            onStop={handleStop}
            onClearChat={handleClearChat}
            onLoadSamples={handleLoadSamples}
            onSwitchToWebGpu={() => {
              setBackendTab("webgpu");
              setMobilePane("sidebar");
            }}
            onJumpToCitation={(target) => {
              studio.handleJumpToCitation(target);
              setMobilePane("viz");
            }}
          />
        </section>

        <section className={`pane ${mobilePane !== "viz" ? "mobile-hidden" : ""}`}>
          <VisualizerPane
            activeTab={vizTab}
            onSelectTab={setVizTab}
            events={events}
            steps={steps}
            activeCalls={activeCalls}
            snapshots={snapshots}
            documents={documents}
            coverage={coverage}
            plan={livePlan}
            budget={resolvedBudget}
            store={store}
            lastResult={lastResult}
            isRunning={isRunning}
            bypassHarness={config.bypassHarness}
            jumpTarget={jumpTarget}
          />
        </section>
      </main>
    </div>
  );
}
