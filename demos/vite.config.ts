import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const here = dirname(fileURLToPath(import.meta.url));

/**
 * The demos' own Vite app (npm run demos). Its root is this folder; packages come from the
 * Studio's node_modules one level up. `base: "./"` lets the build be served from any static path.
 */
export default defineConfig({
  root: here,
  base: "./",
  plugins: [react()],
  worker: { format: "es" },
  // As in the Studio: the harness starts its WebGPU worker from its own file, which the dev
  // server's dependency bundling would break.
  optimizeDeps: { exclude: ["@mlc-ai/web-llm", "keyhole-harness"] },
  server: {
    port: 5199,
    fs: { allow: [resolve(here, "..")] },
  },
  preview: { port: 5199 },
  build: {
    target: "es2022",
    outDir: resolve(here, "../dist-demos"),
    emptyOutDir: true,
  },
});
