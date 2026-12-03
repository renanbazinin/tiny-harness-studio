import { ModelRequestError } from "../harness/errors.js";
import {
  createThinkStreamFilter,
  extractThinkingAndText,
  stripThinkTags,
} from "../harness/thinking.js";
import { parseToolCallsFromText } from "../harness/tool-parser.js";

export { stripThinkTags };
import type {
  GenerateText,
  ModelAdapter,
  ModelCapabilities,
  ModelReply,
  ModelRequest,
  ModelUsage,
  SendHooks,
  ToolCall,
  ToolDeclaration,
} from "../harness/types.js";

export type WebLlmPreset = {
  id: string;
  label: string;
  tag: string;
  vramLabel: string;
  sizeLabel: string;
  vramMB: number;
  contextTokens: number;
  lowResource: boolean;
  recommended?: boolean;
  description: string;
};

/**
 * Default browser model: Google Gemma 2 2B (256K multilingual vocabulary, strong Hebrew & English,
 * no Chinese drift, light ~1.9 GB VRAM with _cs1k WebGPU chunks).
 */
export const DEFAULT_WEBLLM_MODEL = "gemma-2-2b-it-q4f16_1-MLC";

/**
 * Curated presets verified against `@mlc-ai/web-llm` `prebuiltAppConfig.model_list`.
 * All models run in a dedicated Web Worker with a safe 4,096 KV-cache ceiling.
 */
export const WEBLLM_PRESETS: readonly WebLlmPreset[] = [
  {
    id: "gemma-2-2b-it-q4f16_1-MLC",
    label: "Gemma 2 2B Instruct (Recommended)",
    tag: "Hebrew + EN",
    vramLabel: "~1.9 GB VRAM",
    sizeLabel: "~1.4 GB download",
    vramMB: 1895,
    contextTokens: 4096,
    lowResource: true,
    recommended: true,
    description: "256K multilingual vocab: strong Hebrew & English with zero Chinese drift.",
  },
  {
    id: "gemma3-1b-it-q4f16_1-MLC",
    label: "Gemma 3 1B Instruct (Ultra-Light)",
    tag: "Ultra-Light 0.7GB",
    vramLabel: "~0.7 GB VRAM",
    sizeLabel: "~0.6 GB download",
    vramMB: 711,
    contextTokens: 4096,
    lowResource: true,
    description: "Fastest load and smoothest inference on laptops or integrated GPUs.",
  },
  {
    id: "Qwen3.5-0.8B-q4f16_1-MLC",
    label: "Qwen 3.5 0.8B (Ultra-Light Thinking)",
    tag: "Thinking 0.8B",
    vramLabel: "~1.6 GB VRAM",
    sizeLabel: "~0.6 GB download",
    vramMB: 1629,
    contextTokens: 4096,
    lowResource: true,
    description: "Tiny Qwen 3.5 reasoning model with live <think> trace (language-locked by harness).",
  },
  {
    id: "Qwen3.5-0.8B-q4f32_1-MLC",
    label: "Qwen 3.5 0.8B (No-FP16 GPU)",
    tag: "f32 Compat",
    vramLabel: "~1.9 GB VRAM",
    sizeLabel: "~0.6 GB download",
    vramMB: 1894,
    contextTokens: 4096,
    lowResource: true,
    description: "FP32-shader Qwen 3.5 0.8B for older GPUs without WebGPU shader-f16 support.",
  },
  {
    id: "Qwen3.5-2B-q4f16_1-MLC",
    label: "Qwen 3.5 2B (Compact Thinking)",
    tag: "Thinking 2B",
    vramLabel: "~2.2 GB VRAM",
    sizeLabel: "~1.4 GB download",
    vramMB: 2245,
    contextTokens: 4096,
    lowResource: false,
    description: "Compact Qwen 3.5 2B reasoning model with live <think> stream.",
  },
  {
    id: "Hermes-3-Llama-3.2-3B-q4f16_1-MLC",
    label: "Hermes 3 Llama 3.2 3B (Tools)",
    tag: "Tool Calling",
    vramLabel: "~2.3 GB VRAM",
    sizeLabel: "~1.8 GB download",
    vramMB: 2264,
    contextTokens: 4096,
    lowResource: true,
    description: "Tuned for <tool_call> JSON schemas and harness tool loops without Chinese drift.",
  },
  {
    id: "gemma-4-E2B-it-q4f16_1-MLC",
    label: "Gemma 4 E2B Instruct (Edge)",
    tag: "Gemma 4 Edge",
    vramLabel: "~3.4 GB VRAM",
    sizeLabel: "~2.3 GB download",
    vramMB: 3387,
    contextTokens: 4096,
    lowResource: false,
    description: "Newer Gemma 4 edge model with strong multilingual reasoning (_cs512 safe chunks).",
  },
  {
    id: "Llama-3.2-3B-Instruct-q4f16_1-MLC",
    label: "Llama 3.2 3B Instruct",
    tag: "English Chat",
    vramLabel: "~2.3 GB VRAM",
    sizeLabel: "~1.8 GB download",
    vramMB: 2264,
    contextTokens: 4096,
    lowResource: true,
    description: "Meta compact 3B model with crisp English instruction following and low latency.",
  },
  {
    id: "Qwen3-4B-q4f16_1-MLC",
    label: "Qwen 3 4B (Coding & Logic)",
    tag: "Coding + Logic",
    vramLabel: "~3.4 GB VRAM",
    sizeLabel: "~2.4 GB download",
    vramMB: 3432,
    contextTokens: 4096,
    lowResource: true,
    description: "Strong 4B coding/logic model (thinking disabled & language-locked by harness).",
  },
  {
    id: "Hermes-3-Llama-3.1-8B-q4f16_1-MLC",
    label: "Hermes 3 Llama 3.1 8B (Pro)",
    tag: "Native Tools 8B",
    vramLabel: "~4.9 GB VRAM",
    sizeLabel: "~4.3 GB download",
    vramMB: 4876,
    contextTokens: 4096,
    lowResource: false,
    description: "Native function calling 8B model for >= 6 GB discrete or Apple Silicon GPUs.",
  },
  {
    id: "Qwen2.5-Coder-3B-Instruct-q4f16_1-MLC",
    label: "Qwen 2.5 Coder 3B Instruct",
    tag: "Code & Logs",
    vramLabel: "~2.5 GB VRAM",
    sizeLabel: "~1.9 GB download",
    vramMB: 2505,
    contextTokens: 4096,
    lowResource: true,
    description: "Code, regex, and structured log specialist (language-locked by harness).",
  },
];

export type WebGpuSupport = {
  supported: boolean;
  reason?: string;
  adapterName?: string;
  hasShaderF16?: boolean;
};

/**
 * Checks whether WebGPU is available in the current environment (`navigator.gpu`).
 * Safe to call in Node/SSR where `navigator` is undefined.
 */
export async function checkWebGpuSupport(): Promise<WebGpuSupport> {
  if (typeof navigator === "undefined" || !("gpu" in navigator) || !navigator.gpu) {
    return {
      supported: false,
      reason: "navigator.gpu is unavailable. Use Chrome/Edge 113+ with WebGPU enabled, or switch to Instant Demo / Local API.",
    };
  }
  try {
    const gpu = navigator.gpu as {
      requestAdapter?: () => Promise<{
        info?: { description?: string; vendor?: string; architecture?: string };
        features?: Set<string>;
      } | null>;
    };
    if (typeof gpu.requestAdapter !== "function") {
      return { supported: true };
    }
    const adapter = await gpu.requestAdapter();
    if (!adapter) {
      return {
        supported: false,
        reason: "No WebGPU graphics adapter was returned by the browser.",
      };
    }
    const info = adapter.info;
    const adapterName = [info?.vendor, info?.architecture, info?.description].filter(Boolean).join(" ").trim() || undefined;
    const hasShaderF16 = adapter.features?.has("shader-f16") ?? undefined;
    return {
      supported: true,
      ...(adapterName ? { adapterName } : {}),
      ...(hasShaderF16 !== undefined ? { hasShaderF16 } : {}),
    };
  } catch (err) {
    return {
      supported: false,
      reason: err instanceof Error ? err.message : "Failed to query WebGPU adapter.",
    };
  }
}

export type WebLlmInitProgress = {
  progress: number;
  timeElapsed: number;
  text: string;
};

export type WebLlmEngineLike = {
  chat: {
    completions: {
      create(request: Record<string, unknown>): Promise<unknown>;
    };
  };
  unload?(): Promise<void>;
  interruptGenerate?(): void | Promise<void>;
};

export type WebLlmAdapterOptions = {
  modelId?: string;
  contextTokens?: number;
  /** Defaults to true. Refuses to block main thread when Web Worker fails unless explicitly false. */
  useWorker?: boolean;
  createWorker?: () => Worker;
  initProgressCallback?: (report: WebLlmInitProgress) => void;
  temperature?: number;
  maxOutputTokens?: number;
  repetitionPenalty?: number;
  /** Enable `<think>` reasoning output on thinking-capable models (`Qwen3`, `Qwen3.5`, `SmolLM3`). Defaults to true. */
  enableThinking?: boolean;
  /** Optional pre-built or mock engine for testing. */
  engine?: WebLlmEngineLike;
  /** Optional list of model IDs supporting native OpenAI `tools` parameter. */
  nativeFunctionCallingModels?: readonly string[];
};

export interface WebLlmAdapter extends ModelAdapter {
  load(): Promise<void>;
  unload(): Promise<void>;
  isLoaded(): boolean;
  getModelId(): string;
  setEnableThinking(enabled: boolean): void;
}

type WebLlmMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
};

function compactToolBlock(tools: readonly ToolDeclaration[]): string {
  const specs = tools.map((t) => {
    const props = t.parameters.properties ?? {};
    const required = new Set(t.parameters.required ?? []);
    const fields = Object.entries(props)
      .map(([k, v]) => `${k} (${v.type}${v.enum ? `:${v.enum.join("|")}` : ""}${required.has(k) ? ", required" : ""})`)
      .join(", ");
    return `- ${t.name}(${fields}): ${t.description}`;
  });
  const exampleName = tools[0]?.name ?? "search_document";
  return [
    "Available tools:",
    ...specs,
    `Only call a tool when needed, using valid JSON: <tool_call>{"name": "${exampleName}", "arguments": {...}}</tool_call>`,
    "You may emit multiple <tool_call> blocks if needed, otherwise answer directly in plain text.",
  ].join("\n");
}

function buildMessages(
  request: ModelRequest,
  useNativeTools: boolean,
): WebLlmMessage[] {
  const out: WebLlmMessage[] = [];
  const hasTools = Boolean(request.tools && request.tools.length > 0 && request.toolChoice !== "none");
  const systemText =
    !useNativeTools && hasTools && request.tools
      ? [request.system, compactToolBlock(request.tools)].filter(Boolean).join("\n\n")
      : request.system;

  if (systemText) {
    out.push({ role: "system", content: systemText });
  }

  let roundNum = 0;
  for (const msg of request.messages) {
    if (msg.role !== "tools") {
      const text = msg.parts.map((p) => p.text).filter(Boolean).join("\n\n").trim();
      if (!text) continue;
      const last = out[out.length - 1];
      if (last && last.role === msg.role && !last.tool_calls) {
        last.content = [last.content ?? "", text].filter(Boolean).join("\n\n");
      } else {
        out.push({ role: msg.role, content: text });
      }
      continue;
    }

    roundNum += 1;
    if (useNativeTools) {
      out.push({
        role: "assistant",
        content: null,
        tool_calls: msg.calls.map((c, idx) => ({
          id: c.id ?? `wcall_${roundNum}_${idx + 1}`,
          type: "function",
          function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) },
        })),
      });
      for (let idx = 0; idx < msg.answers.length; idx++) {
        const ans = msg.answers[idx]!;
        out.push({
          role: "tool",
          tool_call_id: ans.call.id ?? `wcall_${roundNum}_${idx + 1}`,
          content: JSON.stringify(ans.result),
        });
      }
    } else {
      const callText = msg.calls
        .map((c) => `<tool_call>${JSON.stringify({ name: c.name, arguments: c.args ?? {} })}</tool_call>`)
        .join("\n");
      out.push({ role: "assistant", content: callText });

      const resultText = msg.answers
        .map((a) => `<tool_response name="${a.call.name}">\n${JSON.stringify(a.result)}\n</tool_response>`)
        .join("\n");
      const last = out[out.length - 1];
      if (last && last.role === "user") {
        last.content = [last.content ?? "", resultText].filter(Boolean).join("\n\n");
      } else {
        out.push({ role: "user", content: resultText });
      }
    }
  }

  if (request.toolChoice === "none") {
    const instruction = "Do not call any tools. Write your final grounded answer now with (filename Lnnn) citations.";
    const last = out[out.length - 1];
    if (last && last.role === "user") {
      last.content = [last.content ?? "", instruction].filter(Boolean).join("\n\n");
    } else {
      out.push({ role: "user", content: instruction });
    }
  }

  return out;
}

function classifyWebLlmError(err: unknown): ModelRequestError {
  if (err instanceof ModelRequestError) return err;
  const message = err instanceof Error ? err.message : String(err);
  if (/context|window|exceed|too long|kv cache|token limit/i.test(message)) {
    return new ModelRequestError(message, 400, { kind: "context_overflow", cause: err });
  }
  if (/webgpu|adapter|navigator\.gpu|device lost|oom|out of memory|worker/i.test(message)) {
    return new ModelRequestError(message, 500, { kind: "server", cause: err });
  }
  return new ModelRequestError(message, 500, { kind: "invalid", cause: err });
}

function extractUsage(raw: unknown): Partial<ModelUsage> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const u = raw as Record<string, unknown>;
  const inputTokens = typeof u.prompt_tokens === "number" ? u.prompt_tokens : undefined;
  const outputTokens = typeof u.completion_tokens === "number" ? u.completion_tokens : undefined;
  if (inputTokens === undefined && outputTokens === undefined) return undefined;
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
  };
}

/**
 * Creates a browser-native WebGPU model adapter powered by `@mlc-ai/web-llm`.
 * Runs inside a dedicated Web Worker (`webllm-worker.ts`) so WebGPU never freezes the UI thread.
 */
export function createWebLlmAdapter(options: WebLlmAdapterOptions = {}): WebLlmAdapter {
  const modelId = options.modelId ?? DEFAULT_WEBLLM_MODEL;
  const preset = WEBLLM_PRESETS.find((p) => p.id === modelId);
  const safeMaxContext = preset?.contextTokens ?? 4096;
  const contextTokens = Math.max(
    1024,
    Math.min(options.contextTokens ?? safeMaxContext, safeMaxContext),
  );
  const isQwen35 = /^qwen3\.5/i.test(modelId);
  const isThinkingModel = /qwen3|smollm3/i.test(modelId);
  let enableThinking = options.enableThinking ?? true;

  const samplingFor = (isThinking: boolean, maxOut?: number) => {
    if (isQwen35) {
      return {
        temperature: options.temperature ?? (isThinking ? 0.7 : 0.6),
        top_p: 0.95,
        repetition_penalty: options.repetitionPenalty ?? 1.0,
        presence_penalty: 1.2,
        max_tokens: maxOut ?? options.maxOutputTokens ?? (isThinking ? 1536 : 768),
      };
    }
    if (isThinkingModel) {
      return {
        temperature: options.temperature ?? (isThinking ? 0.6 : 0.3),
        top_p: 0.95,
        repetition_penalty: options.repetitionPenalty ?? 1.05,
        max_tokens: maxOut ?? options.maxOutputTokens ?? (isThinking ? 1536 : 768),
      };
    }
    return {
      temperature: options.temperature ?? 0.2,
      repetition_penalty: options.repetitionPenalty ?? 1.08,
      max_tokens: maxOut ?? options.maxOutputTokens ?? 768,
    };
  };

  let engine: WebLlmEngineLike | null = options.engine ?? null;
  let worker: Worker | null = null;
  let loadPromise: Promise<WebLlmEngineLike> | null = null;
  let nativeFcIds: readonly string[] = options.nativeFunctionCallingModels ?? [];

  const capabilities: ModelCapabilities = {
    contextTokens,
    supportsTools: true,
    supportsStreaming: true,
    tokenScale: 1.05,
  };

  async function ensureLoaded(): Promise<WebLlmEngineLike> {
    if (engine) return engine;
    if (loadPromise) return loadPromise;

    loadPromise = (async () => {
      const support = await checkWebGpuSupport();
      if (!support.supported) {
        throw new ModelRequestError(support.reason ?? "WebGPU is not supported in this browser.", 0, {
          kind: "unreachable",
        });
      }

      const webllm = await import("@mlc-ai/web-llm");
      nativeFcIds = options.nativeFunctionCallingModels ?? webllm.functionCallingModelIds ?? [];

      const prebuiltRecord = webllm.prebuiltAppConfig?.model_list?.find(
        (m: { model_id?: string }) => m.model_id === modelId,
      ) as { overrides?: { conv_config?: Record<string, unknown> } } | undefined;

      const chatOpts: Record<string, unknown> = { context_window_size: contextTokens };
      if (isQwen35) {
        chatOpts.conv_config = {
          ...(prebuiltRecord?.overrides?.conv_config ?? { stop_token_ids: [248046, 248044] }),
          role_empty_sep: "\n<think>\n",
        };
      }
      const engineConfig = {
        initProgressCallback: options.initProgressCallback,
      };

      let created: WebLlmEngineLike;
      if (options.useWorker !== false) {
        if (typeof Worker === "undefined" && !options.createWorker) {
          throw new ModelRequestError(
            "Web Worker is unavailable in this environment; refusing to run WebGPU on the main thread.",
            0,
            { kind: "unreachable" },
          );
        }
        try {
          worker = options.createWorker
            ? options.createWorker()
            : new Worker(new URL("./webllm-worker.ts", import.meta.url), { type: "module" });
          created = (await webllm.CreateWebWorkerMLCEngine(
            worker,
            modelId,
            engineConfig,
            chatOpts,
          )) as unknown as WebLlmEngineLike;
        } catch (err) {
          worker?.terminate?.();
          worker = null;
          throw new ModelRequestError(
            `WebGPU worker failed to initialize ${modelId}: ${err instanceof Error ? err.message : String(err)}`,
            500,
            { kind: "server", cause: err },
          );
        }
      } else {
        created = (await webllm.CreateMLCEngine(modelId, engineConfig, chatOpts)) as unknown as WebLlmEngineLike;
      }

      engine = created;
      return created;
    })().catch((err) => {
      loadPromise = null;
      throw classifyWebLlmError(err);
    });

    return loadPromise;
  }

  async function unload(): Promise<void> {
    loadPromise = null;
    if (engine?.unload) {
      await engine.unload().catch(() => undefined);
    }
    engine = null;
    if (worker) {
      worker.terminate();
      worker = null;
    }
  }

  function supportsNativeTools(): boolean {
    return nativeFcIds.includes(modelId);
  }

  const generateText: GenerateText = async ({ system, prompt, maxOutputTokens, signal, onTruncated, onUsage }) => {
    const active = await ensureLoaded();
    const onAbort = () => {
      void active.interruptGenerate?.();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const sampling = samplingFor(false, Math.min(maxOutputTokens, 768));
      const completion = (await active.chat.completions.create({
        messages: [
          ...(system ? [{ role: "system", content: system }] : []),
          { role: "user", content: prompt },
        ],
        ...sampling,
        ...(isThinkingModel ? { extra_body: { enable_thinking: false } } : {}),
        stream: false,
      })) as {
        choices?: Array<{ message?: { content?: string | null }; finish_reason?: string }>;
        usage?: unknown;
      };
      const first = completion.choices?.[0];
      if (first?.finish_reason === "length") onTruncated?.();
      const usage = extractUsage(completion.usage);
      if (usage) onUsage?.(usage);
      return stripThinkTags(first?.message?.content ?? "");
    } catch (err) {
      if (signal?.aborted) throw err;
      throw classifyWebLlmError(err);
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
  };

  return {
    id: modelId,
    name: preset?.label ?? modelId,
    capabilities,
    generateText,
    load: async () => {
      await ensureLoaded();
    },
    unload,
    isLoaded: () => engine !== null,
    getModelId: () => modelId,
    setEnableThinking: (enabled: boolean) => {
      enableThinking = enabled;
    },

    async send(request: ModelRequest, hooks: SendHooks = {}): Promise<ModelReply> {
      if (hooks.signal?.aborted) {
        throw hooks.signal.reason ?? new DOMException("Aborted", "AbortError");
      }

      const active = await ensureLoaded();
      const useNative = supportsNativeTools() && Boolean(request.tools?.length);
      const thinkGuidance =
        isThinkingModel && enableThinking
          ? "Briefly think step by step (1-4 short sentences) before closing </think>, then write a direct, helpful final answer."
          : "";
      const requestWithThinkGuidance: ModelRequest = thinkGuidance
        ? {
            ...request,
            system: [request.system, thinkGuidance].filter(Boolean).join("\n\n"),
          }
        : request;
      const messages = buildMessages(requestWithThinkGuidance, useNative);
      const declaredNames = new Set((request.tools ?? []).map((t) => t.name));

      const sampling = samplingFor(enableThinking, request.maxOutputTokens);
      const reqBody: Record<string, unknown> = {
        messages,
        ...sampling,
        ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
        ...(isThinkingModel ? { extra_body: { enable_thinking: enableThinking } } : {}),
        ...(useNative && request.tools?.length
          ? {
              tools: request.tools.map((t) => ({ type: "function", function: t })),
              tool_choice: request.toolChoice === "none" ? "none" : "auto",
            }
          : {}),
      };

      const onAbort = () => {
        void active.interruptGenerate?.();
      };
      hooks.signal?.addEventListener("abort", onAbort, { once: true });

      try {
        let rawText = "";
        let thinkingText = "";
        let finishReason: string | undefined;
        let usageRaw: unknown;
        const nativeCalls: ToolCall[] = [];
        const startInsideThink = isQwen35 && enableThinking;

        if (hooks.onText || hooks.onThinking) {
          const stream = (await active.chat.completions.create({
            ...reqBody,
            stream: true,
            stream_options: { include_usage: true },
          })) as AsyncIterable<{
            choices?: Array<{
              delta?: {
                content?: string | null;
                reasoning_content?: string | null;
                reasoning?: string | null;
                thinking?: string | null;
                tool_calls?: Array<{
                  id?: string;
                  function?: { name?: string; arguments?: string };
                }>;
              };
              finish_reason?: string | null;
            }>;
            usage?: unknown;
          }>;

          const thinkFilter = createThinkStreamFilter(
            (textDelta) => {
              rawText += textDelta;
              hooks.onText?.(textDelta);
            },
            (thinkDelta) => {
              thinkingText += thinkDelta;
              if (enableThinking) hooks.onThinking?.(thinkDelta);
            },
            { startInsideThink },
          );

          for await (const chunk of stream) {
            if (hooks.signal?.aborted) {
              throw hooks.signal.reason ?? new DOMException("Aborted", "AbortError");
            }
            if (chunk.usage) usageRaw = chunk.usage;
            const choice = chunk.choices?.[0];
            if (!choice) continue;
            if (choice.finish_reason) finishReason = choice.finish_reason;

            const reasoningPiece =
              typeof choice.delta?.reasoning_content === "string"
                ? choice.delta.reasoning_content
                : typeof choice.delta?.reasoning === "string"
                  ? choice.delta.reasoning
                  : typeof choice.delta?.thinking === "string"
                    ? choice.delta.thinking
                    : "";
            if (reasoningPiece) {
              thinkingText += reasoningPiece;
              if (enableThinking) hooks.onThinking?.(reasoningPiece);
            }

            const delta = choice.delta?.content;
            if (typeof delta === "string" && delta.length > 0) {
              thinkFilter.push(delta);
            }
            if (Array.isArray(choice.delta?.tool_calls)) {
              for (const tc of choice.delta.tool_calls) {
                if (!tc.function?.name) continue;
                let parsedArgs: Record<string, unknown> = {};
                let problem: string | undefined;
                try {
                  parsedArgs = tc.function.arguments ? (JSON.parse(tc.function.arguments) as Record<string, unknown>) : {};
                } catch {
                  problem = "Malformed JSON tool arguments from WebLLM.";
                }
                nativeCalls.push({
                  id: tc.id,
                  name: tc.function.name,
                  args: parsedArgs,
                  source: "native",
                  ...(problem ? { problem } : {}),
                });
              }
            }
          }
          thinkFilter.flush();
          rawText = stripThinkTags(rawText);
        } else {
          const completion = (await active.chat.completions.create({
            ...reqBody,
            stream: false,
          })) as {
            choices?: Array<{
              message?: {
                content?: string | null;
                reasoning_content?: string | null;
                reasoning?: string | null;
                thinking?: string | null;
                tool_calls?: Array<{
                  id?: string;
                  function?: { name?: string; arguments?: string };
                }>;
              };
              finish_reason?: string | null;
            }>;
            usage?: unknown;
          };
          const first = completion.choices?.[0];
          const extracted = extractThinkingAndText(first?.message?.content ?? "", { startInsideThink });
          const explicitReasoning =
            typeof first?.message?.reasoning_content === "string"
              ? first.message.reasoning_content
              : typeof first?.message?.reasoning === "string"
                ? first.message.reasoning
                : typeof first?.message?.thinking === "string"
                  ? first.message.thinking
                  : "";
          thinkingText = [explicitReasoning, extracted.thinking].filter(Boolean).join("\n\n");
          rawText = extracted.text;
          finishReason = first?.finish_reason ?? undefined;
          usageRaw = completion.usage;
          for (const tc of first?.message?.tool_calls ?? []) {
            if (!tc.function?.name) continue;
            let parsedArgs: Record<string, unknown> = {};
            let problem: string | undefined;
            try {
              parsedArgs = tc.function.arguments ? (JSON.parse(tc.function.arguments) as Record<string, unknown>) : {};
            } catch {
              problem = "Malformed JSON tool arguments from WebLLM.";
            }
            nativeCalls.push({
              id: tc.id,
              name: tc.function.name,
              args: parsedArgs,
              source: "native",
              ...(problem ? { problem } : {}),
            });
          }
        }

        const allowTools = request.toolChoice !== "none" && declaredNames.size > 0;
        const parsed = allowTools
          ? parseToolCallsFromText(rawText, nativeCalls.length > 0 ? nativeCalls : undefined)
          : { calls: [], cleanedText: rawText };

        const calls = parsed.calls.filter((c) => c.source !== "raw_json" || declaredNames.has(c.name));
        const finalText = calls.length > 0 ? parsed.cleanedText : rawText;
        const usage = extractUsage(usageRaw);
        const trimmedThinking = enableThinking ? thinkingText.trim() : "";

        const finish: ModelReply["finish"] =
          finishReason === "length"
            ? "cut"
            : finishReason === "content_filter"
              ? "filtered"
              : !finalText && calls.length === 0
                ? "empty"
                : "complete";

        return {
          text: finalText,
          ...(trimmedThinking ? { thinking: trimmedThinking } : {}),
          calls,
          ...(finishReason ? { finishReason } : {}),
          finish,
          ...(usage ? { usage } : {}),
          ...(usageRaw && typeof usageRaw === "object" ? { providerUsage: usageRaw as Record<string, unknown> } : {}),
        };
      } catch (err) {
        if (hooks.signal?.aborted) throw err;
        throw classifyWebLlmError(err);
      } finally {
        hooks.signal?.removeEventListener("abort", onAbort);
      }
    },
  };
}
