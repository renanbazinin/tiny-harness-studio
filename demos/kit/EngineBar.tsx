/**
 * The engine pill and its panel: which model answers (none, one in this tab, one on the visitor's
 * own server), and what it has cost so far (calls and tokens; never money, never a byte sent to us).
 */
import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Clapperboard, Cpu, Download, Server, X } from "lucide-react";
import { OPENAI_PROVIDER_PRESETS } from "keyhole-harness/openai";
import {
  FEATURED_WEBLLM_PRESETS,
  presetAvailability,
  probeModelCache,
  VISIBLE_WEBLLM_PRESETS,
  type WebLlmPreset,
} from "keyhole-harness/webllm";
import { useAppSession, useEngineApi, useEngineStats } from "./EngineContext.js";
import type { Engine } from "./engine.js";

const LOCAL_SERVERS = OPENAI_PROVIDER_PRESETS.filter((preset) => !preset.requiresApiKey);

const whole = new Intl.NumberFormat("en");

function isLocalHost(where: string): boolean {
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(where) || /\.(localhost|local|lan)(:\d+)?$/i.test(where);
}

/** Where the text of a call goes, in a few words. */
export function privacyLine(engine: Engine): string {
  if (engine.kind === "scripted") return "no model, nothing sent";
  if (engine.kind === "webgpu") return "nothing leaves this tab";
  return isLocalHost(engine.where) ? `stays on ${engine.where}` : `sent to ${engine.where}`;
}

function EngineIcon({ engine }: { engine: Engine }) {
  if (engine.kind === "webgpu") return <Cpu size={14} aria-hidden />;
  if (engine.kind === "server") return <Server size={14} aria-hidden />;
  return <Clapperboard size={14} aria-hidden />;
}

/** The live counters of the active engine, as one quiet line. */
export function EngineMeter({ className }: { className?: string }) {
  const { engine } = useAppSession();
  const stats = useEngineStats(engine);
  const tokens = stats.inputTokens + stats.outputTokens;
  return (
    <span
      className={`kit-meter mono ${className ?? ""}`}
      title="Model calls and tokens since this page opened. Tokens are estimated by code unless the model reports its own count."
    >
      {whole.format(stats.calls)} {stats.calls === 1 ? "call" : "calls"} · {whole.format(tokens)}{" "}
      {engine.kind === "scripted" ? "estimated tokens" : "tokens"} · {privacyLine(engine)}
    </span>
  );
}

function PresetRow({ preset, cached }: { preset: WebLlmPreset; cached: boolean }) {
  const api = useEngineApi();
  const availability = presetAvailability(preset, api.webgpu);
  const loaded = api.gpuPresetId === preset.id;
  const loadingThis = api.loading?.presetId === preset.id;
  return (
    <li className="kit-preset">
      <div className="kit-preset-text">
        <span className="kit-preset-name">{preset.shortName}</span>
        <span className="kit-preset-meta">
          {cached ? "downloaded" : `${whole.format(preset.downloadMB)} MB download`} ·{" "}
          {preset.fit === "light" ? "phones, older laptops" : preset.fit === "standard" ? "most laptops" : "strong GPU"}
        </span>
      </div>
      {loaded ? (
        <span className="badge badge-emerald">
          <Check size={12} aria-hidden /> loaded
        </span>
      ) : loadingThis ? (
        <button type="button" className="btn btn-sm" onClick={api.cancelLoad}>
          Cancel
        </button>
      ) : (
        <button
          type="button"
          className="btn btn-sm"
          disabled={!availability.ok || api.loading !== null}
          onClick={() => void api.loadWebGpu(preset.id)}
        >
          {cached ? null : <Download size={12} aria-hidden />}
          {cached ? "Load" : "Download"}
        </button>
      )}
    </li>
  );
}

function BrowserSection() {
  const api = useEngineApi();
  const [all, setAll] = useState(false);
  const [cached, setCached] = useState<Record<string, boolean>>({});
  const presets = all ? VISIBLE_WEBLLM_PRESETS : FEATURED_WEBLLM_PRESETS;

  useEffect(() => {
    let live = true;
    void probeModelCache(VISIBLE_WEBLLM_PRESETS.flatMap((p) => (p.f32VariantId ? [p.id, p.f32VariantId] : [p.id]))).then(
      (found) => {
        if (!live) return;
        const next: Record<string, boolean> = {};
        for (const preset of VISIBLE_WEBLLM_PRESETS) {
          next[preset.id] = Boolean(
            found[preset.id]?.cached || (preset.f32VariantId && found[preset.f32VariantId]?.cached),
          );
        }
        setCached(next);
      },
    );
    return () => {
      live = false;
    };
  }, [api.gpuPresetId]);

  const support = api.webgpu;
  return (
    <section className="kit-engine-section">
      <header>
        <Cpu size={15} aria-hidden />
        <h3>In this browser</h3>
        {api.gpuEngine ? (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-pressed={api.engine === api.gpuEngine}
            onClick={() => api.activate("webgpu")}
          >
            {api.engine === api.gpuEngine ? "In use" : "Use"}
          </button>
        ) : null}
      </header>
      <p>
        A small model on your GPU (WebGPU), downloaded once into the browser's storage. After that it runs
        offline, and nothing you type leaves the tab.
      </p>
      {support === null ? (
        <p className="kit-note">Checking the GPU…</p>
      ) : !support.supported ? (
        <p className="kit-note kit-note-warn">
          No usable WebGPU in this browser{support.reason ? ` (${support.reason})` : ""}. Use the scripted demo, or a
          local server.
        </p>
      ) : (
        <>
          <ul className="kit-presets">
            {presets.map((preset) => (
              <PresetRow key={preset.id} preset={preset} cached={cached[preset.id] === true} />
            ))}
          </ul>
          <button type="button" className="kit-link" onClick={() => setAll((value) => !value)}>
            {all ? "Fewer models" : "All models"}
          </button>
        </>
      )}
      {api.loading ? (
        <div className="kit-load" role="status">
          <div className="kit-load-bar">
            <span style={{ inlineSize: `${Math.round(api.loading.fraction * 100)}%` }} />
          </div>
          <span>
            {api.loading.label} · {Math.round(api.loading.fraction * 100)}%
          </span>
        </div>
      ) : null}
      {api.gpuEngine ? (
        <button type="button" className="kit-link" onClick={() => void api.unloadWebGpu()}>
          Unload {api.gpuEngine.label} and free the GPU
        </button>
      ) : null}
    </section>
  );
}

function ServerSection() {
  const api = useEngineApi();
  const [baseUrl, setBaseUrl] = useState(api.serverConfig?.baseUrl ?? LOCAL_SERVERS[0]?.baseUrl ?? "");
  const [model, setModel] = useState(api.serverConfig?.model ?? "");
  const [models, setModels] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const find = async () => {
    setBusy(true);
    setProblem(null);
    const listed = await api.listServerModels(baseUrl.trim());
    setBusy(false);
    setModels(listed.models);
    if (listed.error) setProblem(listed.error);
    else if (listed.models.length === 0) setProblem("The server lists no models. Pull one first.");
    else if (!listed.models.includes(model)) setModel(listed.models[0]!);
  };

  return (
    <section className="kit-engine-section">
      <header>
        <Server size={15} aria-hidden />
        <h3>Your own server</h3>
        {api.serverEngine ? (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-pressed={api.engine === api.serverEngine}
            onClick={() => api.activate("server")}
          >
            {api.engine === api.serverEngine ? "In use" : "Use"}
          </button>
        ) : null}
      </header>
      <p>Ollama, LM Studio or llama.cpp on this computer: any server that speaks the OpenAI API.</p>
      <div className="kit-chips">
        {LOCAL_SERVERS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className="kit-chip"
            aria-pressed={baseUrl === preset.baseUrl}
            onClick={() => {
              setBaseUrl(preset.baseUrl);
              setModels([]);
              setProblem(null);
            }}
          >
            {preset.label.replace(/\s*\(Local\)/, "")}
          </button>
        ))}
      </div>
      <label className="kit-field">
        <span>Address</span>
        <input
          className="kit-input mono"
          value={baseUrl}
          spellCheck={false}
          onChange={(event) => setBaseUrl(event.target.value)}
        />
      </label>
      <div className="kit-row">
        <button type="button" className="btn btn-sm" disabled={busy || !baseUrl.trim()} onClick={() => void find()}>
          {busy ? "Looking…" : "Find models"}
        </button>
        {models.length > 0 ? (
          <select className="kit-input" value={model} onChange={(event) => setModel(event.target.value)}>
            {models.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        ) : (
          <input
            className="kit-input mono"
            placeholder="model name"
            value={model}
            spellCheck={false}
            onChange={(event) => setModel(event.target.value)}
          />
        )}
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={!baseUrl.trim() || !model.trim()}
          onClick={() => api.connectServer({ baseUrl: baseUrl.trim().replace(/\/+$/, ""), model: model.trim() })}
        >
          Use
        </button>
      </div>
      {problem ? <p className="kit-note kit-note-warn">{problem}</p> : null}
    </section>
  );
}

export function EngineBar() {
  const api = useEngineApi();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="kit-engine" ref={root}>
      <button
        type="button"
        className={`kit-pill kit-pill-${api.engine.kind}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((value) => !value)}
      >
        <EngineIcon engine={api.engine} />
        <span className="kit-pill-label">{api.engine.label}</span>
        <span className="kit-pill-where">{api.engine.where}</span>
        <ChevronDown size={14} aria-hidden />
      </button>
      {open ? (
        <div className="kit-engine-panel" role="dialog" aria-label="Choose what answers">
          <div className="kit-engine-head">
            <strong>What answers in these demos</strong>
            <button type="button" className="btn btn-sm btn-ghost" aria-label="Close" onClick={() => setOpen(false)}>
              <X size={14} aria-hidden />
            </button>
          </div>
          <section className="kit-engine-section">
            <header>
              <Clapperboard size={15} aria-hidden />
              <h3>Scripted demo</h3>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                aria-pressed={api.engine === api.scripted}
                onClick={() => api.activate("scripted")}
              >
                {api.engine === api.scripted ? "In use" : "Use"}
              </button>
            </header>
            <p>
              No model and no download. Simple hand-written rules stand in for the model's replies; every step
              that code does (sums, checks, solvers, file tools) runs for real.
            </p>
          </section>
          <BrowserSection />
          <ServerSection />
          {api.error ? <p className="kit-note kit-note-warn">{api.error}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
