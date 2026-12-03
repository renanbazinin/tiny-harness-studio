import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertCircle,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Cpu,
  FileText,
  Layers,
  PackageOpen,
  Paperclip,
  Plus,
  Settings,
  Sparkles,
  Square,
  Terminal,
  Wrench,
  X,
} from "lucide-react";
import type { StudioState } from "../hooks/useStudioState";
import { LinePreviewModal } from "../components/LinePreviewModal";
import { MarkdownWithCitations } from "../components/MarkdownWithCitations";
import { MinimalSettingsModal } from "../components/MinimalSettingsModal";
import { ThinkingBlock } from "../components/ThinkingBlock";

type MinimalViewProps = {
  studio: StudioState;
};

export function MinimalView({ studio }: MinimalViewProps) {
  const {
    uiMode,
    setUiMode,
    settingsOpen,
    setSettingsOpen,
    documents,
    livePlan,
    config,
    backendTab,
    setBackendTab,
    activeModelLabel,
    messages,
    inputText,
    setInputText,
    isRunning,
    handleUploadFiles,
    handleLoadSamples,
    handleDeleteDocument,
    handleSend,
    handleStop,
    handleClearChat,
    handleJumpToCitation,
    store,
  } = studio;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [previewTarget, setPreviewTarget] = useState<{
    documentName: string;
    line: number;
    endLine?: number;
  } | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length]);

  useEffect(() => {
    if (isRunning) {
      endRef.current?.scrollIntoView({ behavior: "auto", block: "end" });
    }
  }, [isRunning, messages[messages.length - 1]?.text, messages[messages.length - 1]?.thinking]);

  const starterPrompts = useMemo(() => {
    const names = new Set(documents.map((d) => d.name));
    const chips: string[] = [];
    if (names.has("prod-outage.log")) {
      chips.push("Root cause & lines of prod-outage.log");
    }
    if (names.has("sales-2026.csv")) {
      chips.push("Sum Q1-Q4 revenue by region in sales-2026.csv");
    }
    if (names.has("tiny-note.txt")) {
      chips.push("What does tiny-note.txt say?");
    }
    if (names.has("architecture-handbook.md")) {
      chips.push("Check SLO limits in architecture-handbook.md");
    }
    return chips;
  }, [documents]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!isRunning && inputText.trim()) {
        handleSend();
      }
    }
  };

  return (
    <div
      className={`minimal-shell ${dragging ? "dragging" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (e.dataTransfer.files?.length) {
          handleUploadFiles(e.dataTransfer.files);
        }
      }}
    >
      {/* Minimal Top Header */}
      <header className="minimal-header">
        <div className="brand-group">
          <div className="brand-logo">
            <Layers size={15} />
          </div>
          <span style={{ fontWeight: 700, fontSize: 14.5 }}>TinyHarness</span>
          <button
            type="button"
            className="model-pill"
            onClick={() => setSettingsOpen(true)}
            title="Change model or essential settings"
          >
            <Cpu size={11} style={{ color: "var(--accent)" }} />
            <span>{activeModelLabel}</span>
          </button>
        </div>

        <div className="minimal-header-actions">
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

          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setSettingsOpen(true)}
            aria-label="Settings"
          >
            <Settings size={13} /> Settings
          </button>

          {messages.length > 0 && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={isRunning}
              onClick={handleClearChat}
              title="Start a new chat"
            >
              <Plus size={13} /> New Chat
            </button>
          )}
        </div>
      </header>

      {/* Main Centered Chat */}
      <main className="minimal-main">
        <div className="minimal-scroll">
          <div className="minimal-container">
            {messages.length === 0 ? (
              <div className="minimal-welcome">
                <div className="minimal-hero-icon">
                  <Sparkles size={20} />
                </div>
                <h1 className="minimal-hero-title">Small-Model Chat, Large-File Ready</h1>
                <p className="minimal-hero-sub">
                  Chat normally or attach logs, CSVs, and docs. Files up to{" "}
                  <span className="mono" style={{ color: "#34d399" }}>
                    {config.inlineTokens.toLocaleString()} tok
                  </span>{" "}
                  stay inline; larger files use compact harness cards &amp; exact tools.
                </p>

                <div className="minimal-quick-actions">
                  {documents.length === 0 && (
                    <button
                      type="button"
                      className="btn btn-emerald btn-sm"
                      onClick={handleLoadSamples}
                    >
                      <PackageOpen size={13} /> Load 4 Sample Files
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Paperclip size={13} /> Attach Files
                  </button>
                  {backendTab === "demo" && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setBackendTab("webgpu");
                        setSettingsOpen(true);
                      }}
                    >
                      <Cpu size={13} /> Use Real WebGPU Model
                    </button>
                  )}
                </div>

                {starterPrompts.length > 0 && (
                  <div className="minimal-starter-grid">
                    {starterPrompts.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        className="starter-chip"
                        disabled={isRunning}
                        onClick={() => handleSend(prompt)}
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="minimal-thread">
                {messages.map((msg) => {
                  const toolsOpen = expandedTools[msg.id] === true;
                  return (
                    <div key={msg.id} className={`msg-row ${msg.role}`}>
                      <div className="msg-meta">
                        <span style={{ fontWeight: 600, color: "var(--text-secondary)" }}>
                          {msg.role === "user" ? "You" : "TinyHarness"}
                        </span>
                        {msg.role === "assistant" &&
                          msg.citations &&
                          msg.citations.checked > 0 && (
                            <span
                              className={`badge ${
                                msg.citations.unsupported.length === 0
                                  ? "badge-emerald"
                                  : "badge-amber"
                              } mono`}
                            >
                              {msg.citations.supported}/{msg.citations.checked} cited
                            </span>
                          )}
                      </div>

                      <div className="msg-bubble minimal-bubble">
                        {msg.role === "assistant" &&
                          msg.toolSteps &&
                          msg.toolSteps.length > 0 && (
                            <div style={{ marginBottom: 8 }}>
                              <button
                                type="button"
                                className="tool-pill"
                                onClick={() =>
                                  setExpandedTools((prev) => ({
                                    ...prev,
                                    [msg.id]: !toolsOpen,
                                  }))
                                }
                              >
                                {toolsOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                                <Wrench size={11} style={{ color: "var(--cyan)" }} />
                                <span>
                                  {msg.toolSteps.length} tool{msg.toolSteps.length === 1 ? "" : "s"}
                                  {msg.savingsPercent !== undefined &&
                                  (msg.rawDocumentsTokens ?? 0) > 0
                                    ? ` · ${msg.savingsPercent.toFixed(0)}% context saved`
                                    : ""}
                                </span>
                              </button>

                              {toolsOpen && (
                                <div className="tool-pill-detail">
                                  {msg.toolSteps.map((s) => (
                                    <div key={s.id} style={{ marginBottom: 4 }}>
                                      <span style={{ color: "var(--accent)" }}>{s.name}</span>{" "}
                                      ({s.durationMs}ms) — {s.summary}
                                    </div>
                                  ))}
                                  <button
                                    type="button"
                                    className="btn btn-xs"
                                    style={{ marginTop: 4 }}
                                    onClick={() => setUiMode("nerd")}
                                  >
                                    <Activity size={11} /> Inspect in Nerd Mode
                                  </button>
                                </div>
                              )}
                            </div>
                          )}

                        {msg.error && (
                          <div className="error-inline">
                            <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                            <span>{msg.error}</span>
                          </div>
                        )}

                        {msg.role === "assistant" && config.showThinking && msg.thinking && (
                          <ThinkingBlock thinking={msg.thinking} isThinking={msg.isThinking} />
                        )}

                        {msg.text ? (
                          msg.role === "user" ? (
                            <div dir="auto" style={{ whiteSpace: "pre-wrap" }}>
                              {msg.text}
                            </div>
                          ) : (
                            <MarkdownWithCitations
                              text={msg.text}
                              citations={msg.citations}
                              onJumpToCitation={(t) => setPreviewTarget(t)}
                            />
                          )
                        ) : msg.streaming && !msg.isThinking ? (
                          <span style={{ color: "var(--text-muted)" }}>Thinking...</span>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
                <div ref={endRef} />
              </div>
            )}
          </div>
        </div>

        {/* Floating Minimalist Composer */}
        <div className="minimal-composer-wrap">
          <div className="minimal-container">
            {documents.length > 0 && (
              <div className="minimal-file-chips">
                {documents.map((doc) => {
                  const decision = livePlan?.decisions.find((d) => d.documentId === doc.id);
                  const isInline = decision
                    ? decision.placement === "inline"
                    : doc.estimatedTokens <= config.inlineTokens;
                  return (
                    <span
                      key={doc.id}
                      className="minimal-file-chip"
                      title={`${doc.estimatedTokens.toLocaleString()} tok · ${decision?.reason ?? ""}`}
                    >
                      <FileText
                        size={11}
                        style={{ color: isInline ? "var(--emerald)" : "var(--amber)" }}
                      />
                      <span className="mono">{doc.name}</span>
                      <span
                        className="mono"
                        style={{
                          fontSize: 10,
                          color: isInline ? "#34d399" : "#fbbf24",
                        }}
                      >
                        {isInline ? "INLINE" : "CARD"}
                      </span>
                      <button
                        type="button"
                        className="chip-remove"
                        disabled={isRunning}
                        onClick={() => handleDeleteDocument(doc.id)}
                        aria-label={`Remove ${doc.name}`}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}

            <div className="composer-box minimal-composer">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                style={{ display: "none" }}
                onChange={(e) => {
                  if (e.target.files?.length) {
                    handleUploadFiles(e.target.files);
                    e.target.value = "";
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                disabled={isRunning}
                onClick={() => fileInputRef.current?.click()}
                title="Attach files"
                aria-label="Attach files"
              >
                <Paperclip size={15} />
              </button>

              <textarea
                className="composer-input"
                dir="auto"
                rows={1}
                placeholder="Message TinyHarness or drop files here... (Enter to send)"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={handleKeyDown}
              />

              {isRunning ? (
                <button type="button" className="btn btn-sm" onClick={handleStop}>
                  <Square size={12} /> Stop
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={!inputText.trim()}
                  onClick={() => handleSend()}
                >
                  <ArrowUp size={13} /> Send
                </button>
              )}
            </div>
          </div>
        </div>
      </main>

      {settingsOpen && (
        <MinimalSettingsModal studio={studio} onClose={() => setSettingsOpen(false)} />
      )}

      <LinePreviewModal
        target={previewTarget}
        documents={documents}
        store={store}
        onClose={() => setPreviewTarget(null)}
        onInspectInNerd={(t) => handleJumpToCitation(t)}
      />
    </div>
  );
}
