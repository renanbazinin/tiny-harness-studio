/**
 * The two wrappers in src/adapters/index.ts: `createWebLlmAdapter` and `deleteModelFromCache` send
 * the package's import of the web-llm runtime through `importAppChunk`, as the Studio's own adapter
 * did before it moved to keyhole-harness. The package imports the runtime with a plain import and
 * knows nothing of this app's "out of date" flag.
 *
 * A production build has a second path to the flag: Vite's preload helper reports the failed import
 * with "vite:preloadError", and the page's listener hears it. The wrappers set the flag where that
 * helper is absent, as in these tests.
 *
 * Here the package's two functions that import the runtime fail the way a missing chunk does.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyLoadError, createWebLlmAdapter, deleteModelFromCache } from "../src/adapters";
import { isAppUpdated, resetAppUpdate } from "../src/lib/appUpdate";

function chunkGone(): TypeError {
  return new TypeError(
    "Failed to fetch dynamically imported module: https://example.test/tiny-harness-studio/assets/lib-Ab12Cd.js",
  );
}

vi.mock("keyhole-harness/webllm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("keyhole-harness/webllm")>();
  return {
    ...actual,
    importWebLlmRuntime: () => Promise.reject(chunkGone()),
    deleteModelFromCache: () => Promise.reject(chunkGone()),
  };
});

afterEach(() => {
  resetAppUpdate();
});

describe("a web-llm runtime chunk that a newer deploy removed", () => {
  it("marks the page out of date when a model load asks for it", async () => {
    const adapter = createWebLlmAdapter({ checkWebGpu: async () => ({ supported: true, hasShaderF16: true }) });

    const failure = await adapter.load().catch((error: unknown) => error);

    expect(classifyLoadError(failure).code).toBe("app-updated");
    expect(isAppUpdated()).toBe(true);
  });

  it("marks the page out of date when deleting a downloaded model asks for it", async () => {
    await expect(deleteModelFromCache("Qwen3.5-0.8B-q4f16_1-MLC")).rejects.toThrow(/dynamically imported module/);

    expect(isAppUpdated()).toBe(true);
  });
});
