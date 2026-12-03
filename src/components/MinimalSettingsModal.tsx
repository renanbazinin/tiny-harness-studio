import { CheckCircle2, Cpu, Globe, HardDrive, Loader2, Sliders, Sparkles, Terminal, X } from "lucide-react";
import { OPENAI_PROVIDER_PRESETS, WEBLLM_PRESETS, type OpenAiProviderPresetId } from "../adapters";
import type { StudioState } from "../hooks/useStudioState";

type MinimalSettingsModalProps = {
  studio: StudioState;
  onClose: () => void;
};

const THRESHOLD_PRESETS = [2_000, 5_000, 10_000, 20_000];
const CONTEXT_OPTIONS = [8_192, 16_384, 32_768, 131_072];

export function MinimalSettingsModal({ studio, onClose }: MinimalSettingsModalProps) {
  const {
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
    config,
    setConfig,
    setUiMode,
  } = studio;

  const selectedPreset =
    WEBLLM_PRESETS.find((p) => p.id === selectedWebLlmModel) ?? WEBLLM_PRESETS[0];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-panel settings-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Essential Settings"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Sliders size={15} style={{ color: "var(--accent)" }} />
            <span style={{ fontWeight: 700, fontSize: 14 }}>Settings</span>
            <span className="badge badge-muted">Essential</span>
          </div>
          <button
            type="button"
            className="btn btn-xs btn-ghost"
            onClick={onClose}
            aria-label="Close Settings"
          >
            <X size={15} />
          </button>
        </div>

        <div className="modal-body" style={{ gap: 16 }}>
          {/* 1. AI Model */}
          <div className="settings-card">
            <div className="settings-card-head">
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <Cpu size={13} style={{ color: "var(--accent)" }} /> AI Model
              </span>
              {webGpuSupport && (
                <span className={`badge ${webGpuSupport.supported ? "badge-emerald" : "badge-muted"}`}>
                  {webGpuSupport.supported ? "WebGPU Ready" : "No WebGPU"}
                </span>
              )}
            </div>

            <div className="segmented" role="tablist" aria-label="Model Runtime">
              <button
                type="button"
                className={`segmented-btn ${backendTab === "demo" ? "active" : ""}`}
                onClick={() => setBackendTab("demo")}
              >
                <Sparkles size={11} /> Instant Demo
              </button>
              <button
                type="button"
                className={`segmented-btn ${backendTab === "webgpu" ? "active" : ""}`}
                onClick={() => setBackendTab("webgpu")}
              >
                <HardDrive size={11} /> WebGPU
              </button>
              <button
                type="button"
                className={`segmented-btn ${backendTab === "openai" ? "active" : ""}`}
                onClick={() => setBackendTab("openai")}
              >
                <Globe size={11} /> Local / API
              </button>
            </div>

            {backendTab === "demo" && (
              <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                Scripted <strong style={{ color: "var(--text-primary)" }}>Instant Demo</strong> runs
                harness tools on files with zero download. Switch to <strong>WebGPU</strong> or{" "}
                <strong>Local / API</strong> for real neural chat.
              </div>
            )}

            {backendTab === "webgpu" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {webGpuSupport && !webGpuSupport.supported && (
                  <div className="warn-banner">
                    {webGpuSupport.reason ?? "WebGPU is unavailable in this browser."}
                  </div>
                )}

                <select
                  className="select"
                  value={selectedWebLlmModel}
                  disabled={webLlmStatus === "loading"}
                  onChange={(e) => setSelectedWebLlmModel(e.target.value)}
                >
                  {WEBLLM_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label} · {p.tag} ({p.vramLabel})
                    </option>
                  ))}
                </select>

                {selectedPreset && (
                  <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                    <span className="mono" style={{ color: "var(--text-secondary)" }}>
                      {selectedPreset.sizeLabel} · {selectedPreset.vramLabel} · {selectedPreset.tag}
                    </span>{" "}
                    — {selectedPreset.description} (Web Worker, 4K safe KV cache)
                  </div>
                )}

                {webLlmStatus === "loading" && webLlmProgress && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <div className="progress-track">
                      <div
                        className="progress-fill"
                        style={{ width: `${Math.round((webLlmProgress.progress || 0) * 100)}%` }}
                      />
                    </div>
                    <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                      {Math.round((webLlmProgress.progress || 0) * 100)}% · {webLlmProgress.text}
                    </div>
                  </div>
                )}

                {webLlmError && <div style={{ fontSize: 11.5, color: "#fda4af" }}>{webLlmError}</div>}

                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    style={{ flex: 1 }}
                    disabled={webLlmStatus === "loading" || !webGpuSupport?.supported}
                    onClick={handleLoadWebLlm}
                  >
                    {webLlmStatus === "loading" ? (
                      <>
                        <Loader2 size={12} className="spin" /> Loading Model...
                      </>
                    ) : webLlmStatus === "ready" ? (
                      <>
                        <CheckCircle2 size={12} /> Reload Model
                      </>
                    ) : (
                      "Load Model in Browser"
                    )}
                  </button>
                  {webLlmStatus === "ready" && (
                    <button type="button" className="btn btn-sm" onClick={handleUnloadWebLlm}>
                      Unload
                    </button>
                  )}
                </div>
              </div>
            )}

            {backendTab === "openai" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <select
                  className="select"
                  value={openAiConfig.presetId}
                  onChange={(e) => {
                    const id = e.target.value as OpenAiProviderPresetId;
                    const preset = OPENAI_PROVIDER_PRESETS.find((p) => p.id === id);
                    if (preset) {
                      setOpenAiConfig({
                        ...openAiConfig,
                        presetId: id,
                        baseUrl: preset.baseUrl,
                        model: preset.defaultModel,
                      });
                    } else {
                      setOpenAiConfig({ ...openAiConfig, presetId: id });
                    }
                  }}
                >
                  {OPENAI_PROVIDER_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                  <option value="custom">Custom OpenAI-Compatible</option>
                </select>

                <input
                  className="input mono"
                  value={openAiConfig.baseUrl}
                  placeholder="http://localhost:11434/v1"
                  onChange={(e) =>
                    setOpenAiConfig({ ...openAiConfig, baseUrl: e.target.value })
                  }
                />

                <div className="config-grid-2">
                  <input
                    className="input mono"
                    value={openAiConfig.model}
                    placeholder="qwen2.5:3b"
                    onChange={(e) =>
                      setOpenAiConfig({ ...openAiConfig, model: e.target.value })
                    }
                  />
                  <input
                    type="password"
                    className="input mono"
                    value={openAiConfig.apiKey}
                    placeholder="API Key (optional)"
                    onChange={(e) =>
                      setOpenAiConfig({ ...openAiConfig, apiKey: e.target.value })
                    }
                  />
                </div>
              </div>
            )}
          </div>

          {/* 2. Large-File Threshold */}
          <div className="settings-card">
            <div className="settings-card-head">
              <span>Large-File Inline Threshold</span>
              <span className="mono" style={{ color: "var(--accent)", fontWeight: 700 }}>
                {config.inlineTokens.toLocaleString()} tok
              </span>
            </div>

            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {THRESHOLD_PRESETS.map((val) => (
                <button
                  key={val}
                  type="button"
                  className={`btn btn-xs mono ${
                    config.inlineTokens === val ? "btn-primary" : ""
                  }`}
                  onClick={() => setConfig({ ...config, inlineTokens: val })}
                >
                  {val / 1000}K{val === 5_000 ? " (default)" : ""}
                </button>
              ))}
            </div>

            <input
              type="range"
              aria-label="Inline Threshold"
              min={1000}
              max={64000}
              step={500}
              value={config.inlineTokens}
              onChange={(e) =>
                setConfig({
                  ...config,
                  inlineTokens: Math.max(1000, Math.min(64000, Number(e.target.value) || 5000)),
                })
              }
            />
            <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
              Files up to {config.inlineTokens.toLocaleString()} tokens go inline; larger files become
              compact cards with search, read &amp; aggregation tools.
            </div>
          </div>

          {/* 3. Context Window & Core Toggles */}
          <div className="settings-card">
            <div className="field-label">
              <span style={{ fontWeight: 600, color: "var(--text-primary)" }}>Context Window</span>
              <select
                className="select mono"
                style={{ width: 150 }}
                value={config.contextTokens}
                onChange={(e) =>
                  setConfig({ ...config, contextTokens: Number(e.target.value) })
                }
              >
                {CONTEXT_OPTIONS.map((ctx) => (
                  <option key={ctx} value={ctx}>
                    {ctx.toLocaleString()} tok
                  </option>
                ))}
              </select>
            </div>

            <div className="switch-row">
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 500 }}>Large-File Harness</div>
                <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                  Off = raw head truncation comparison
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={!config.bypassHarness}
                className={`switch ${!config.bypassHarness ? "on" : "switch-amber on"}`}
                onClick={() => setConfig({ ...config, bypassHarness: !config.bypassHarness })}
              >
                <span className="switch-knob" />
              </button>
            </div>

            <div className="switch-row">
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 500 }}>Show Thinking</div>
                <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                  Stream reasoning (`&lt;think&gt;` / SSE reasoning) live
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Toggle Show Thinking"
                aria-checked={config.showThinking}
                className={`switch ${config.showThinking ? "on" : ""}`}
                onClick={() =>
                  setConfig({ ...config, showThinking: !config.showThinking })
                }
              >
                <span className="switch-knob" />
              </button>
            </div>

            <div className="switch-row">
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 500 }}>JS Sandbox Tool</div>
                <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                  Allow isolated Web Worker calculations
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={config.jsSandboxEnabled}
                className={`switch ${config.jsSandboxEnabled ? "on" : ""}`}
                onClick={() =>
                  setConfig({ ...config, jsSandboxEnabled: !config.jsSandboxEnabled })
                }
              >
                <span className="switch-knob" />
              </button>
            </div>
          </div>
        </div>

        <div className="modal-footer" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            style={{ color: "var(--accent)" }}
            onClick={() => {
              onClose();
              setUiMode("nerd");
            }}
          >
            <Terminal size={13} /> Open Nerd Mode (Visualizer &amp; Tweaks)
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
