// The demo's code (./demo.ts) is loaded on demand: never import it statically from here, or it
// lands back in the entry chunk.
export {
  createDemoHarnessAdapter,
  preloadDemoAdapter,
  type DemoAdapterOptions,
} from "./demo-loader.js";

export {
  createOpenAiAdapter,
  listOpenAiModels,
  OPENAI_PROVIDER_PRESETS,
  type OpenAiModelListResult,
  type OpenAiAdapterOptions,
  type OpenAiProviderPreset,
  type OpenAiProviderPresetId,
} from "keyhole-harness/openai";

import { importAppChunk } from "../lib/appUpdate.js";
import {
  createWebLlmAdapter as createPackageWebLlmAdapter,
  deleteModelFromCache as deletePackageModelFromCache,
  importWebLlmRuntime,
  type WebLlmAdapter,
  type WebLlmAdapterOptions,
} from "keyhole-harness/webllm";

// The package loads the web-llm runtime with a plain import. Here it goes through `importAppChunk`,
// so a runtime chunk that a newer deploy removed marks the page out of date.
export function createWebLlmAdapter(options: WebLlmAdapterOptions = {}): WebLlmAdapter {
  return createPackageWebLlmAdapter({
    ...options,
    loadRuntime: options.loadRuntime ?? (() => importAppChunk(importWebLlmRuntime)),
  });
}

export function deleteModelFromCache(modelId: string): Promise<void> {
  return importAppChunk(() => deletePackageModelFromCache(modelId));
}

export {
  checkWebGpuSupport,
  classifyLoadError,
  DEFAULT_WEBLLM_MODEL,
  FEATURED_WEBLLM_PRESET_IDS,
  FEATURED_WEBLLM_PRESETS,
  fitForVramMB,
  getWebLlmPreset,
  isAbortError,
  isThinkingModelId,
  isWebGpuDeviceLost,
  parseWebLlmProgressText,
  presetAvailability,
  probeModelCache,
  readWebLlmSpeed,
  recommendPreset,
  resolveLoadableModelId,
  stripThinkTags,
  visiblePresetIdFor,
  WEBGPU_ADAPTER_TIMEOUT_MS,
  WEBGPU_ADAPTER_TIMEOUT_REASON,
  VISIBLE_WEBLLM_PRESETS,
  WEBLLM_PRESETS,
  WebLlmLoadError,
  type CachedModelInfo,
  type CacheStorageLike,
  type ParsedWebLlmProgress,
  type PresetAvailability,
  type WebLlmDeviceHints,
  type WebLlmEngineConfig,
  type WebLlmModelFeature,
  type WebLlmPresetFit,
  type WebLlmProgressPhase,
  type WebLlmRequestSpeed,
  type WebLlmRuntime,
  type WebLlmUsageReport,
  type WebGpuSupport,
  type WebLlmAdapter,
  type WebLlmAdapterOptions,
  type WebLlmEngineLike,
  type WebLlmInitProgress,
  type WebLlmPreset,
} from "keyhole-harness/webllm";
