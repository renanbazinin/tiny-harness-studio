# TinyHarness Studio

**Live App:** https://renanbazinin.github.io/tiny-harness-studio/

A 100% browser-native small-LLM chatbot & large-file workbench built on the [`llm-large-files`](https://github.com/renanbazinin/llm-large-files) harness architecture — running **1B–8B WebGPU models** directly in a browser Web Worker (or Ollama / OpenAI-compatible APIs) with a **5,000-token default inline threshold** and a live **Harness Tool & Context Visualizer**.

---

## Why TinyHarness?

Small and local LLMs degrade quickly when flooded with huge logs, CSVs, or unformatted tool dumps. TinyHarness solves this in the browser with zero backend required:

- **5,000-Token Smart Split (`DEFAULT_BROWSER_BUDGET`):** Files `<= 5,000` tokens stay inline; larger files automatically turn into compact ~200–350 token **Cards** paired with exact tools (`search_document`, `read_document`, `get_document_overview`, `aggregate_table`, `analyze_whole_document`).
- **Exact Code-Side Counting & Math:** `group_by` (`shape`, `hour`, `minute`, `day`, `capture`) and `aggregate_table` (`count`, `sum`, `avg`, `min`, `max`, `count_distinct`) compute exact results in TypeScript instead of letting tiny models hallucinate sums.
- **Small-Model Resilience:** Resilient `<tool_call>` + lenient JSON repair parser, deterministic stand-in masking (`keepFullRounds: 2`), repeated-call pointer deduplication (`same_as_tool_turn`), empty/malformed 1-retry nudges, automatic language-lock directive (prevents Chinese drift on Hebrew/English), and `(filename L123)` citation verification.
- **Isolated JS Sandbox (`run_js_sandbox`):** Runs model scripts & custom Nerd-Mode tools inside an isolated Blob Web Worker with network/storage globals blocked and a 2s hard timeout.

---

## Two UI Modes

1. **Minimalist Mode (default):** Calm centered chat with drag-and-drop file chips, RTL/LTR auto-direction (`dir="auto"`), clickable `(filename L123)` line-preview modal, and a dedicated **Settings** button with only essential controls (AI Model, 5K Threshold, Context Window, Harness/Sandbox toggles).
2. **Nerd Mode:** Full 3-pane developer studio featuring:
   - **Execution Flow:** Live pipeline & expandable tool waterfall cards.
   - **Context & Savings:** Stacked context-window breakdown, token compression KPI, and per-turn SVG sparkline.
   - **Document Heatmap:** Visual searched/read/cited line minimaps + numbered Line Viewer.
   - **Event Trace:** Filterable harness decision log + JSON export.
   - **Advanced Tweaks & Custom Tools:** Tune tool result caps, reserved tokens, custom system prompt, import/export config JSON, and add custom sandboxed JS tools.

---

## Runtimes & Models

- **Instant Demo Simulator:** Zero-download deterministic simulator that executes real harness tools against loaded files (great for testing the 5K split and visualizer immediately).
- **WebGPU (In-Browser via `@mlc-ai/web-llm`):** Runs in a dedicated Web Worker with a safe 4,096 KV-cache ceiling:
  - `gemma-2-2b-it-q4f16_1-MLC` *(Default — multilingual/Hebrew + English, ~1.9 GB VRAM)*
  - `gemma3-1b-it-q4f16_1-MLC` *(Ultra-light ~0.7 GB VRAM)*
  - `Hermes-3-Llama-3.2-3B-q4f16_1-MLC` *(Tool-calling tuned, ~2.3 GB VRAM)*
  - `gemma-4-E2B-it-q4f16_1-MLC`, `Llama-3.2-3B-Instruct-q4f16_1-MLC`, `Qwen3-4B-q4f16_1-MLC`, `Hermes-3-Llama-3.1-8B-q4f16_1-MLC`, `Qwen2.5-Coder-3B-Instruct-q4f16_1-MLC`
- **Local / API:** Connect Ollama (`http://localhost:11434/v1`), LM Studio, llama.cpp, OpenRouter, DeepSeek, or OpenAI.

---

## Local Development

```bash
npm install
npm run dev
```

### Checks & Production Build

```bash
npm run typecheck
npm test
npm run build
```

To build with a subpath (e.g. GitHub Pages):

```bash
VITE_BASE_PATH="/tiny-harness-studio/" npm run build
```

## License

[MIT](LICENSE)
