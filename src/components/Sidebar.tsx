import { useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Database,
  Download,
  Eye,
  FilePlus2,
  FileText,
  Globe,
  HardDrive,
  Loader2,
  PackageOpen,
  Plus,
  RotateCcw,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  Wrench,
  X,
} from "lucide-react";
import type { DocumentMeta, DocumentPlan } from "../harness/types";
import {
  OPENAI_PROVIDER_PRESETS,
  WEBLLM_PRESETS,
  type OpenAiProviderPresetId,
  type WebGpuSupport,
  type WebLlmInitProgress,
} from "../adapters";
import { isValidCustomToolName } from "../sandbox/custom-tools";
import {
  CUSTOM_TOOL_TEMPLATES,
  type CustomToolSpec,
  type HarnessUiConfig,
  type ModelBackendTab,
  type OpenAiUiConfig,
} from "../state/types";

export type { HarnessUiConfig, ModelBackendTab, OpenAiUiConfig };

type SidebarProps = {
  backendTab: ModelBackendTab;
  onChangeBackendTab: (tab: ModelBackendTab) => void;
  webGpuSupport: WebGpuSupport | null;
  selectedWebLlmModel: string;
  onChangeWebLlmModel: (modelId: string) => void;
  webLlmStatus: "idle" | "loading" | "ready" | "error";
  webLlmProgress: WebLlmInitProgress | null;
  webLlmError: string | null;
  onLoadWebLlm: () => void;
  onUnloadWebLlm: () => void;
  openAiConfig: OpenAiUiConfig;
  onChangeOpenAiConfig: (next: OpenAiUiConfig) => void;
  config: HarnessUiConfig;
  onChangeConfig: (next: HarnessUiConfig) => void;
  customTools: CustomToolSpec[];
  onAddCustomTool: (tool: Omit<CustomToolSpec, "id">) => void;
  onToggleCustomTool: (id: string) => void;
  onDeleteCustomTool: (id: string) => void;
  onResetConfig: () => void;
  onExportConfigJson: () => string;
  onImportConfigJson: (raw: string) => { ok: boolean; error?: string };
  documents: DocumentMeta[];
  plan: DocumentPlan | null;
  onUploadFiles: (files: FileList | File[]) => void;
  onPasteDocument: (name: string, text: string) => void;
  onLoadSamples: () => void;
  onDeleteDocument: (id: string) => void;
  onClearDocuments: () => void;
  isBusy: boolean;
};

function formatThresholdShort(tokens: number): string {
  if (tokens % 1000 === 0) return `${tokens / 1000}K`;
  return `${(tokens / 1000).toFixed(1)}K`;
}

export function Sidebar({
  backendTab,
  onChangeBackendTab,
  webGpuSupport,
  selectedWebLlmModel,
  onChangeWebLlmModel,
  webLlmStatus,
  webLlmProgress,
  webLlmError,
  onLoadWebLlm,
  onUnloadWebLlm,
  openAiConfig,
  onChangeOpenAiConfig,
  config,
  onChangeConfig,
  customTools,
  onAddCustomTool,
  onToggleCustomTool,
  onDeleteCustomTool,
  onResetConfig,
  onExportConfigJson,
  onImportConfigJson,
  documents,
  plan,
  onUploadFiles,
  onPasteDocument,
  onLoadSamples,
  onDeleteDocument,
  onClearDocuments,
  isBusy,
}: SidebarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const importConfigRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteName, setPasteName] = useState("pasted-snippet.txt");
  const [pasteText, setPasteText] = useState("");
  const [viewCardDocId, setViewCardDocId] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  // Add Custom Tool modal state
  const [toolModalOpen, setToolModalOpen] = useState(false);
  const [toolName, setToolName] = useState("calc_expression");
  const [toolDesc, setToolDesc] = useState(CUSTOM_TOOL_TEMPLATES[0]!.description);
  const [toolArgName, setToolArgName] = useState(CUSTOM_TOOL_TEMPLATES[0]!.argName);
  const [toolArgDesc, setToolArgDesc] = useState(CUSTOM_TOOL_TEMPLATES[0]!.argDescription);
  const [toolCode, setToolCode] = useState(CUSTOM_TOOL_TEMPLATES[0]!.code);
  const [toolError, setToolError] = useState<string | null>(null);

  const handleDownloadConfig = () => {
    const json = onExportConfigJson();
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `tiny-harness-config-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleAddToolSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = toolName.trim();
    if (!isValidCustomToolName(cleanName)) {
      setToolError("Name must be lowercase letters/digits/underscores (2-41 chars, e.g. my_tool).");
      return;
    }
    if (!toolCode.trim()) {
      setToolError("Tool JavaScript code cannot be empty.");
      return;
    }
    setToolError(null);
    onAddCustomTool({
      name: cleanName,
      description: toolDesc.trim() || `Custom tool ${cleanName}`,
      argName: toolArgName.trim() || "input",
      argDescription: toolArgDesc.trim() || "Input string passed as `input`.",
      code: toolCode,
      enabled: true,
    });
    setToolModalOpen(false);
  };

  const selectedPreset =
    WEBLLM_PRESETS.find((p) => p.id === selectedWebLlmModel) ?? WEBLLM_PRESETS[0];

  const viewedDoc = viewCardDocId ? documents.find((d) => d.id === viewCardDocId) : null;
  const viewedDecision = viewCardDocId
    ? plan?.decisions.find((d) => d.documentId === viewCardDocId)
    : null;
  const viewedCardText = viewCardDocId ? plan?.cards[viewCardDocId] ?? "" : "";

  const thresholdLabel = formatThresholdShort(config.inlineTokens);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onUploadFiles(e.dataTransfer.files);
    }
  };

  const handlePasteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pasteText.trim()) return;
    onPasteDocument(pasteName.trim() || "pasted-text.txt", pasteText);
    setPasteText("");
    setPasteOpen(false);
  };

  const contextOptions = [4096, 8192, 16384, 32768, 65536, 131072];

  return (
    <div className="sidebar-scroll">
      {/* 1. Model Backend Section */}
      <section className="sidebar-section">
        <div className="section-header">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <Cpu size={13} /> Model Runtime
          </span>
          {webGpuSupport && (
            <span
              className={`badge ${webGpuSupport.supported ? "badge-emerald" : "badge-muted"}`}
              title={webGpuSupport.adapterName || webGpuSupport.reason}
            >
              {webGpuSupport.supported ? "WebGPU Ready" : "No WebGPU"}
            </span>
          )}
        </div>

        <div className="segmented" role="tablist" aria-label="Model Runtime">
          <button
            type="button"
            className={`segmented-btn ${backendTab === "demo" ? "active" : ""}`}
            onClick={() => onChangeBackendTab("demo")}
          >
            <Sparkles size={11} /> Instant Demo
          </button>
          <button
            type="button"
            className={`segmented-btn ${backendTab === "webgpu" ? "active" : ""}`}
            onClick={() => onChangeBackendTab("webgpu")}
          >
            <HardDrive size={11} /> WebGPU
          </button>
          <button
            type="button"
            className={`segmented-btn ${backendTab === "openai" ? "active" : ""}`}
            onClick={() => onChangeBackendTab("openai")}
          >
            <Globe size={11} /> Local/API
          </button>
        </div>

        {backendTab === "demo" && (
          <div style={{ fontSize: 11.5, color: "var(--text-secondary)", lineHeight: 1.45 }}>
            Deterministic <strong style={{ color: "var(--text-primary)" }}>Instant Harness Simulator</strong>:
            issues real tool calls against your loaded files with zero download or API key.
          </div>
        )}

        {backendTab === "webgpu" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {webGpuSupport && !webGpuSupport.supported && (
              <div
                style={{
                  fontSize: 11,
                  padding: "6px 8px",
                  borderRadius: "var(--radius-sm)",
                  background: "var(--amber-dim)",
                  border: "1px solid rgba(245, 158, 11, 0.32)",
                  color: "#fcd34d",
                }}
              >
                {webGpuSupport.reason ?? "WebGPU is unavailable in this browser."}
              </div>
            )}

            <label className="field-label" style={{ flexDirection: "column", alignItems: "stretch", gap: 4 }}>
              <span>WebLLM Model (In-Browser)</span>
              <select
                className="select"
                value={selectedWebLlmModel}
                disabled={webLlmStatus === "loading"}
                onChange={(e) => onChangeWebLlmModel(e.target.value)}
              >
                {WEBLLM_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label} · {preset.tag} ({preset.vramLabel})
                  </option>
                ))}
              </select>
            </label>

            {selectedPreset && (
              <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                <span className="mono" style={{ color: "var(--text-secondary)" }}>
                  {selectedPreset.sizeLabel} · {selectedPreset.vramLabel} · {selectedPreset.tag}
                </span>
                <div>{selectedPreset.description} (Dedicated Web Worker, 4K KV cache)</div>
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
                <div style={{ fontSize: 10.5, color: "var(--text-secondary)" }}>
                  {Math.round((webLlmProgress.progress || 0) * 100)}% · {webLlmProgress.text}
                </div>
              </div>
            )}

            {webLlmError && (
              <div style={{ fontSize: 11, color: "#fda4af" }}>{webLlmError}</div>
            )}

            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                style={{ flex: 1 }}
                disabled={webLlmStatus === "loading" || !webGpuSupport?.supported}
                onClick={onLoadWebLlm}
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
                  "Load Model"
                )}
              </button>
              {webLlmStatus === "ready" && (
                <button type="button" className="btn btn-sm" onClick={onUnloadWebLlm}>
                  Unload
                </button>
              )}
            </div>
          </div>
        )}

        {backendTab === "openai" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
            <label className="field-label" style={{ flexDirection: "column", alignItems: "stretch", gap: 3 }}>
              <span>Provider Preset</span>
              <select
                className="select"
                value={openAiConfig.presetId}
                onChange={(e) => {
                  const id = e.target.value as OpenAiProviderPresetId;
                  const preset = OPENAI_PROVIDER_PRESETS.find((p) => p.id === id);
                  if (preset) {
                    onChangeOpenAiConfig({
                      ...openAiConfig,
                      presetId: id,
                      baseUrl: preset.baseUrl,
                      model: preset.defaultModel,
                    });
                  } else {
                    onChangeOpenAiConfig({ ...openAiConfig, presetId: id });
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
            </label>

            <label className="field-label" style={{ flexDirection: "column", alignItems: "stretch", gap: 3 }}>
              <span>Base Endpoint URL</span>
              <input
                className="input mono"
                value={openAiConfig.baseUrl}
                placeholder="http://localhost:11434/v1"
                onChange={(e) =>
                  onChangeOpenAiConfig({ ...openAiConfig, baseUrl: e.target.value })
                }
              />
            </label>

            <div className="config-grid-2">
              <label className="field-label" style={{ flexDirection: "column", alignItems: "stretch", gap: 3 }}>
                <span>Model ID</span>
                <input
                  className="input mono"
                  value={openAiConfig.model}
                  placeholder="qwen2.5:3b"
                  onChange={(e) =>
                    onChangeOpenAiConfig({ ...openAiConfig, model: e.target.value })
                  }
                />
              </label>

              <label className="field-label" style={{ flexDirection: "column", alignItems: "stretch", gap: 3 }}>
                <span>API Key (opt)</span>
                <input
                  type="password"
                  className="input mono"
                  value={openAiConfig.apiKey}
                  placeholder="sk-..."
                  onChange={(e) =>
                    onChangeOpenAiConfig({ ...openAiConfig, apiKey: e.target.value })
                  }
                />
              </label>
            </div>
          </div>
        )}
      </section>

      {/* 2. Harness Configuration */}
      <section className="sidebar-section">
        <div className="section-header">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <Sliders size={13} /> Harness Config
          </span>
          <span className={`badge ${config.bypassHarness ? "badge-rose" : "badge-emerald"}`}>
            {config.bypassHarness ? "Raw Truncation" : "Harness ON"}
          </span>
        </div>

        {/* Inline Threshold */}
        <div className="threshold-highlight">
          <div className="field-label">
            <span style={{ fontWeight: 600, color: "var(--text-primary)" }}>
              Inline Threshold
            </span>
            <span className="mono" style={{ color: "var(--accent)", fontWeight: 700 }}>
              {config.inlineTokens.toLocaleString()} tok
            </span>
          </div>
          <div className="threshold-input-row">
            <input
              type="range"
              aria-label="Inline Threshold Slider"
              min={1000}
              max={64000}
              step={500}
              value={config.inlineTokens}
              onChange={(e) =>
                onChangeConfig({
                  ...config,
                  inlineTokens: Math.max(1000, Math.min(64000, Number(e.target.value) || 5000)),
                })
              }
            />
            <input
              type="number"
              aria-label="Inline Threshold Numeric"
              className="input threshold-num"
              min={1000}
              max={64000}
              step={500}
              value={config.inlineTokens}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isFinite(n)) {
                  onChangeConfig({
                    ...config,
                    inlineTokens: Math.max(500, Math.min(64000, Math.trunc(n))),
                  });
                }
              }}
            />
          </div>
          <div style={{ fontSize: 10.5, color: "var(--text-secondary)" }}>
            Docs &le; {thresholdLabel} tok stay inline; docs &gt; {thresholdLabel} tok become compact cards + tools.
          </div>
        </div>

        {/* Context Window & Max Turns */}
        <div className="config-grid-2">
          <label className="field-label" style={{ flexDirection: "column", alignItems: "stretch", gap: 3 }}>
            <span>Context Window</span>
            <select
              className="select mono"
              value={config.contextTokens}
              onChange={(e) =>
                onChangeConfig({ ...config, contextTokens: Number(e.target.value) })
              }
            >
              {contextOptions.map((ctx) => (
                <option key={ctx} value={ctx}>
                  {ctx.toLocaleString()} tok
                </option>
              ))}
            </select>
          </label>

          <label className="field-label" style={{ flexDirection: "column", alignItems: "stretch", gap: 3 }}>
            <span>Max Tool Turns</span>
            <input
              type="number"
              className="input mono"
              min={1}
              max={20}
              value={config.maxTurns}
              onChange={(e) =>
                onChangeConfig({
                  ...config,
                  maxTurns: Math.max(1, Math.min(20, Number(e.target.value) || 8)),
                })
              }
            />
          </label>
        </div>

        <label className="field-label">
          <span>Keep Full Tool Rounds</span>
          <input
            type="number"
            className="input mono"
            style={{ width: 70, textAlign: "right" }}
            min={0}
            max={8}
            value={config.keepFullRounds}
            onChange={(e) =>
              onChangeConfig({
                ...config,
                keepFullRounds: Math.max(0, Math.min(8, Number(e.target.value) || 0)),
              })
            }
          />
        </label>

        {/* Toggles */}
        <div className="switch-row">
          <div>
            <div style={{ fontSize: 12, fontWeight: 500 }}>Show Thinking</div>
            <div style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
              Stream live `&lt;think&gt;` &amp; SSE reasoning
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Toggle Show Thinking"
            aria-checked={config.showThinking}
            className={`switch ${config.showThinking ? "on" : ""}`}
            onClick={() =>
              onChangeConfig({ ...config, showThinking: !config.showThinking })
            }
          >
            <span className="switch-knob" />
          </button>
        </div>

        <div className="switch-row">
          <div>
            <div style={{ fontSize: 12, fontWeight: 500 }}>JS Sandbox Tool</div>
            <div style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
              Isolated Web Worker (`run_js_sandbox`)
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={config.jsSandboxEnabled}
            className={`switch ${config.jsSandboxEnabled ? "on" : ""}`}
            onClick={() =>
              onChangeConfig({ ...config, jsSandboxEnabled: !config.jsSandboxEnabled })
            }
          >
            <span className="switch-knob" />
          </button>
        </div>

        <div className="switch-row">
          <div>
            <div style={{ fontSize: 12, fontWeight: 500 }}>
              {config.bypassHarness ? "Mode: Raw Truncation" : "Mode: Harness ON"}
            </div>
            <div style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
              Compare 5K card+tools vs raw truncation
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Toggle Harness ON vs Raw Truncation"
            aria-checked={!config.bypassHarness}
            className={`switch ${!config.bypassHarness ? "on" : "switch-amber on"}`}
            onClick={() =>
              onChangeConfig({ ...config, bypassHarness: !config.bypassHarness })
            }
          >
            <span className="switch-knob" />
          </button>
        </div>

        {/* Nerd Mode Advanced Tweaks */}
        <button
          type="button"
          className="advanced-toggle-btn"
          onClick={() => setAdvancedOpen((v) => !v)}
          aria-expanded={advancedOpen}
        >
          <span>Advanced Tweaks</span>
          {advancedOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>

        {advancedOpen && (
          <div className="advanced-panel">
            <div className="config-grid-2">
              <label className="field-label" style={{ flexDirection: "column", alignItems: "stretch", gap: 3 }}>
                <span>Tool Result Cap</span>
                <input
                  type="number"
                  className="input mono"
                  min={600}
                  max={24000}
                  step={200}
                  value={config.toolResultCharacters}
                  onChange={(e) =>
                    onChangeConfig({
                      ...config,
                      toolResultCharacters: Math.max(
                        600,
                        Math.min(24000, Number(e.target.value) || 3200),
                      ),
                    })
                  }
                />
              </label>

              <label className="field-label" style={{ flexDirection: "column", alignItems: "stretch", gap: 3 }}>
                <span>Reserved Tokens</span>
                <input
                  type="number"
                  className="input mono"
                  min={512}
                  max={32768}
                  step={256}
                  value={config.reservedTokens}
                  onChange={(e) =>
                    onChangeConfig({
                      ...config,
                      reservedTokens: Math.max(
                        512,
                        Math.min(32768, Number(e.target.value) || 2048),
                      ),
                    })
                  }
                />
              </label>
            </div>

            <label className="field-label">
              <span>Max Calls / Turn</span>
              <input
                type="number"
                className="input mono"
                style={{ width: 70, textAlign: "right" }}
                min={1}
                max={16}
                value={config.callsPerTurn}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    callsPerTurn: Math.max(1, Math.min(16, Number(e.target.value) || 8)),
                  })
                }
              />
            </label>

            <div className="switch-row">
              <div>
                <div style={{ fontSize: 11.5, fontWeight: 500 }}>Whole-Doc Map-Reduce</div>
                <div style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                  Offer `analyze_whole_document`
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={config.wholeDocumentAnalysis}
                className={`switch ${config.wholeDocumentAnalysis ? "on" : ""}`}
                onClick={() =>
                  onChangeConfig({
                    ...config,
                    wholeDocumentAnalysis: !config.wholeDocumentAnalysis,
                  })
                }
              >
                <span className="switch-knob" />
              </button>
            </div>

            <label className="field-label" style={{ flexDirection: "column", alignItems: "stretch", gap: 4 }}>
              <span>Custom System Prompt (optional)</span>
              <textarea
                className="textarea"
                rows={3}
                value={config.customSystemPrompt}
                placeholder="Override default assistant instruction..."
                onChange={(e) =>
                  onChangeConfig({ ...config, customSystemPrompt: e.target.value })
                }
              />
            </label>

            {importError && (
              <div style={{ fontSize: 11, color: "#fda4af" }}>{importError}</div>
            )}

            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <button type="button" className="btn btn-xs" onClick={handleDownloadConfig}>
                <Download size={11} /> Export JSON
              </button>
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => importConfigRef.current?.click()}
              >
                <Upload size={11} /> Import
              </button>
              <input
                ref={importConfigRef}
                type="file"
                accept="application/json,.json"
                style={{ display: "none" }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  file.text().then((raw) => {
                    const res = onImportConfigJson(raw);
                    setImportError(res.ok ? null : res.error ?? "Invalid config JSON");
                  });
                  e.target.value = "";
                }}
              />
              <button type="button" className="btn btn-xs btn-ghost" onClick={onResetConfig}>
                <RotateCcw size={11} /> Reset
              </button>
            </div>
          </div>
        )}
      </section>

      {/* 2b. Custom Tools (Add More Things) */}
      <section className="sidebar-section">
        <div className="section-header">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <Wrench size={13} /> Custom Tools ({customTools.filter((t) => t.enabled).length})
          </span>
          <button
            type="button"
            className="btn btn-xs btn-emerald"
            onClick={() => {
              setToolError(null);
              setToolModalOpen(true);
            }}
          >
            <Plus size={11} /> Add Tool
          </button>
        </div>

        {customTools.length === 0 ? (
          <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
            Add custom sandboxed JS tools that the model can invoke alongside the harness tools.
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {customTools.map((t) => (
              <div key={t.id} className="custom-tool-item">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="mono" style={{ fontSize: 11.5, fontWeight: 600 }}>
                    {t.name}
                  </div>
                  <div
                    style={{
                      fontSize: 10.5,
                      color: "var(--text-muted)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                    title={t.description}
                  >
                    {t.description}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={t.enabled}
                  className={`switch ${t.enabled ? "on" : ""}`}
                  onClick={() => onToggleCustomTool(t.id)}
                >
                  <span className="switch-knob" />
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-ghost"
                  onClick={() => onDeleteCustomTool(t.id)}
                  aria-label={`Delete ${t.name}`}
                >
                  <Trash2 size={11} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 3. Documents Panel */}
      <section className="sidebar-section">
        <div className="section-header">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <Database size={13} /> Workspace Files ({documents.length})
          </span>
          {documents.length > 0 && (
            <button
              type="button"
              className="btn btn-xs btn-ghost"
              disabled={isBusy}
              onClick={onClearDocuments}
            >
              Clear
            </button>
          )}
        </div>

        <div style={{ display: "flex", gap: 6 }}>
          <button
            type="button"
            className="btn btn-emerald btn-sm"
            style={{ flex: 1 }}
            disabled={isBusy}
            onClick={onLoadSamples}
          >
            <PackageOpen size={13} /> Load 4 Sample Files
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={isBusy}
            onClick={() => setPasteOpen(true)}
          >
            <FilePlus2 size={13} /> Paste
          </button>
        </div>

        <div
          className={`dropzone ${dragging ? "dragging" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            style={{ display: "none" }}
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onUploadFiles(e.target.files);
                e.target.value = "";
              }
            }}
          />
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11.5 }}>
            <Upload size={13} /> Drop files or click to upload
          </div>
          <div style={{ fontSize: 10.5, color: "var(--text-muted)", marginTop: 2 }}>
            Logs, CSV, Markdown, JSON, Code, TXT
          </div>
        </div>

        {/* File list */}
        <div className="file-list">
          {documents.map((doc) => {
            const decision = plan?.decisions.find((d) => d.documentId === doc.id);
            const isInline = decision
              ? decision.placement === "inline"
              : doc.estimatedTokens <= config.inlineTokens;

            return (
              <div key={doc.id} className="file-item">
                <div className="file-item-top">
                  <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                    <FileText
                      size={13}
                      style={{ color: isInline ? "var(--emerald)" : "var(--amber)", flexShrink: 0 }}
                    />
                    <span className="file-name" title={doc.name}>
                      {doc.name}
                    </span>
                  </div>
                  <span
                    className={`badge ${isInline ? "badge-emerald" : "badge-amber"}`}
                    title={decision?.reason}
                  >
                    {isInline
                      ? `INLINE (<=${thresholdLabel})`
                      : `CARD + TOOLS (>${thresholdLabel})`}
                  </span>
                </div>

                <div className="file-meta-row">
                  <span className="mono">
                    {doc.estimatedTokens.toLocaleString()} tok · {doc.lines.toLocaleString()} lines ·{" "}
                    {doc.format}
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    <button
                      type="button"
                      className="btn btn-xs"
                      onClick={() => setViewCardDocId(doc.id)}
                      title="Inspect rendered card / prompt block"
                    >
                      <Eye size={10} /> View Card
                    </button>
                    <button
                      type="button"
                      className="btn btn-xs btn-ghost"
                      disabled={isBusy}
                      onClick={() => onDeleteDocument(doc.id)}
                      title="Remove document"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Paste Text Modal */}
      {pasteOpen && (
        <div className="modal-backdrop" onClick={() => setPasteOpen(false)}>
          <form
            className="modal-panel"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handlePasteSubmit}
          >
            <div className="modal-header">
              <span style={{ fontWeight: 700, fontSize: 14 }}>Paste Document Text</span>
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                onClick={() => setPasteOpen(false)}
              >
                <X size={14} />
              </button>
            </div>
            <div className="modal-body">
              <label className="field-label" style={{ flexDirection: "column", alignItems: "stretch", gap: 4 }}>
                <span>Filename (used for format detection & citations)</span>
                <input
                  className="input mono"
                  value={pasteName}
                  onChange={(e) => setPasteName(e.target.value)}
                  placeholder="service-errors.log"
                />
              </label>
              <label className="field-label" style={{ flexDirection: "column", alignItems: "stretch", gap: 4 }}>
                <span>Content</span>
                <textarea
                  className="textarea"
                  rows={12}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder="Paste log lines, CSV rows, JSON, code, or Markdown..."
                />
              </label>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn" onClick={() => setPasteOpen(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={!pasteText.trim()}>
                Ingest Document
              </button>
            </div>
          </form>
        </div>
      )}

      {/* View Card Modal */}
      {viewedDoc && (
        <div className="modal-backdrop" onClick={() => setViewCardDocId(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
                  {viewedDoc.name}
                </span>
                <span
                  className={`badge ${
                    viewedDecision?.placement === "inline" ? "badge-emerald" : "badge-amber"
                  }`}
                >
                  {viewedDecision?.placement === "inline" ? "INLINE PROMPT BLOCK" : "HARNESS CARD"}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                onClick={() => setViewCardDocId(null)}
              >
                <X size={14} />
              </button>
            </div>
            <div className="modal-body">
              <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                Planner decision:{" "}
                <span className="mono" style={{ color: "var(--text-primary)" }}>
                  {viewedDecision?.reason ?? "N/A"}
                </span>
              </div>
              <pre className="code-pre" style={{ maxHeight: 420 }}>
                {viewedCardText || "(No card rendered)"}
              </pre>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-primary" onClick={() => setViewCardDocId(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Custom Tool Modal */}
      {toolModalOpen && (
        <div className="modal-backdrop" onClick={() => setToolModalOpen(false)}>
          <form
            className="modal-panel"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleAddToolSubmit}
          >
            <div className="modal-header">
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Wrench size={14} style={{ color: "var(--emerald)" }} />
                <span style={{ fontWeight: 700, fontSize: 14 }}>Add Custom Sandbox Tool</span>
              </div>
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                onClick={() => setToolModalOpen(false)}
              >
                <X size={14} />
              </button>
            </div>

            <div className="modal-body">
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>Templates:</span>
                {CUSTOM_TOOL_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.name}
                    type="button"
                    className="btn btn-xs"
                    onClick={() => {
                      setToolName(tpl.name);
                      setToolDesc(tpl.description);
                      setToolArgName(tpl.argName);
                      setToolArgDesc(tpl.argDescription);
                      setToolCode(tpl.code);
                      setToolError(null);
                    }}
                  >
                    {tpl.name}
                  </button>
                ))}
              </div>

              <div className="config-grid-2">
                <label className="field-label" style={{ flexDirection: "column", alignItems: "stretch", gap: 4 }}>
                  <span>Tool Name (snake_case)</span>
                  <input
                    className="input mono"
                    value={toolName}
                    onChange={(e) => setToolName(e.target.value)}
                    placeholder="my_custom_tool"
                  />
                </label>
                <label className="field-label" style={{ flexDirection: "column", alignItems: "stretch", gap: 4 }}>
                  <span>Argument Name</span>
                  <input
                    className="input mono"
                    value={toolArgName}
                    onChange={(e) => setToolArgName(e.target.value)}
                    placeholder="input"
                  />
                </label>
              </div>

              <label className="field-label" style={{ flexDirection: "column", alignItems: "stretch", gap: 4 }}>
                <span>Description (shown to the LLM)</span>
                <input
                  className="input"
                  value={toolDesc}
                  onChange={(e) => setToolDesc(e.target.value)}
                />
              </label>

              <label className="field-label" style={{ flexDirection: "column", alignItems: "stretch", gap: 4 }}>
                <span>Argument Description</span>
                <input
                  className="input"
                  value={toolArgDesc}
                  onChange={(e) => setToolArgDesc(e.target.value)}
                />
              </label>

              <label className="field-label" style={{ flexDirection: "column", alignItems: "stretch", gap: 4 }}>
                <span>JavaScript Body (runs in isolated Web Worker; `input` and `args` provided)</span>
                <textarea
                  className="textarea"
                  rows={7}
                  value={toolCode}
                  onChange={(e) => setToolCode(e.target.value)}
                />
              </label>

              {toolError && <div style={{ fontSize: 11.5, color: "#fda4af" }}>{toolError}</div>}
            </div>

            <div className="modal-footer">
              <button type="button" className="btn" onClick={() => setToolModalOpen(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-emerald">
                <Plus size={13} /> Save Tool
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
