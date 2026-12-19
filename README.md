# TinyHarness Studio

**Live App:** https://renanbazinin.github.io/tiny-harness-studio/

A browser-native chat app for small LLMs, built on the [`llm-large-files`](https://github.com/renanbazinin/llm-large-files) harness. Models run on your GPU inside a Web Worker (WebGPU via `@mlc-ai/web-llm`), or on a local server or API (Ollama, LM Studio, any OpenAI-compatible endpoint). Files up to **5,000 tokens** are sent in full; larger files become short cards that the model searches with exact tools.

**Short guide** to the models, how they differ, and when they think: [English](docs/guide/en.md), [Русский](docs/guide/ru.md), [עברית](docs/guide/he.md), [العربية](docs/guide/ar.md). The app shows the same text in **Settings → Guide**.

---

## The app

### Chat (default)

- A calm, centred chat. Saved conversations sit in the sidebar (search, rename, export as Markdown, delete). Replies can be copied or regenerated, and your own messages edited and resent.
- A **thinking panel** shows reasoning, tool calls and notices step by step while the reply is written, with timing and token metrics. Citations such as `(prod-outage.log L1204)` open a line preview.
- **Files belong to a chat.** Attach them with **+** (upload, paste text, or the file library) or drop them on the chat. A new chat starts with no files.
- **Spreadsheets are read in the browser** when you add them, so the model gets rows rather than Office markup. Nothing is uploaded anywhere.
  - `.xlsx`, binary `.xls` (Excel 97–2003), Excel 2003 XML, and the HTML tables or tab-separated text that banks and brokers save as `.xls` (UTF-8, UTF-16 or Windows-1255 Hebrew) become a table under the file's own name. Numbers keep their stored value; dates become `2026-01-06`.
  - The parts of a sheet under the same header (two cards, months split by subtotals, pages) become one table, so one `aggregate_table` call reads every row. When each part has a caption of its own ("Card ending 1234"), a first column, `Section`, says which part a row came from. A sheet of one column (a list of emails) is a table too, unless another sheet holds one.
  - One clean table becomes **CSV**: `aggregate_table` and the file's CSV profile see its real column names. A sheet with titles, notes, totals or tables under different headers becomes **Markdown**: the text stays as lines, each table becomes a Markdown table (`### Table N` when there are several, `## <sheet name>` per sheet), and a total row becomes a line under its table that names its columns, so a sum does not count it twice.
  - A CSV or TSV file that is one table goes in as it is. One that was clearly saved from such a sheet is laid out the same way, so its title isn't read as the header: a title or `label:` rows above the table, a total row at the bottom whose values add up, or tables under headers of their own between empty rows. When in doubt (a headerless file, a last row that only looks like a total, a record after an empty row), it goes in as it is. Excel's `sep=;` first line is taken off; a file that isn't laid out is then written again as plain comma-separated CSV.
  - Binary `.xls` workbooks are read with [SheetJS](https://sheetjs.com/), which the app loads the first time you add one; Excel 5.0/95 files work too, their text decoded from the workbook's code page. A password-protected or damaged `.xls` can't be read: save it as CSV UTF-8 or `.xlsx` without a password and add it again.
  - Plain CSV and text files in Windows-1255 (older Hebrew exports) are decoded as Hebrew instead of turning into `�`.
- **Recipe chips** for an attached file that is sent as a card: *errors* and *what happened at the end* for a log, *totals* for a table (also a small one), an *outline* for Markdown, text or code. The app makes the first tool call itself (a grouped error search with real example lines, the last lines, exact table totals, the file's outline), so the model starts from exact evidence and only writes the answer. Regenerate runs the same first step again. Not offered for the sample files, in the scripted demo, or with the file harness off.
- **Settings** (sidebar footer, or from the model picker): language, model (unload, load the last model at startup), chat (think before answering, custom instructions, web access), data, a **Guide** tab (the models, when they think, and when you can read the thinking), and an **Advanced** section (file harness, inline threshold, context window, Nerd Mode).
- **Web access** (Settings → Chat, off by default) gives the model `web_search` and `web_fetch`, straight from the browser with no server of ours:
  - *Free public sources:* searches Wikipedia, Hacker News and GitHub; the browser fetches pages itself, so sites that refuse cross-origin reads give a clear error (Wikipedia articles and GitHub READMEs go through their open APIs).
  - *Tavily* or *Exa* with your own API key (kept only for the browser session, never exported): searches go to that service; pages are read through [Jina Reader](https://jina.ai/reader/), which sees each address. Without a key, search falls back to the free sources.
  - Every page asks first: a dialog shows the whole address, and only **Allow** fetches it. Web text reaches the model marked as untrusted, and long pages become a card the model searches like a large file.

### Apps and appearance

Choose **Apps** in the header or sidebar to search and filter the [ten apps](demos/README.md).
Each app has a link such as `#/apps/rota`. Returning to Chat keeps your draft and loaded model.
Use the sun or moon in the header to switch themes. The browser remembers your choice.

Apps use a ready WebGPU model from Studio, or scripted replies for a quick trial without a model.
To use a server, connect through the Studio picker and choose **Send app inputs to** the displayed host.
That choice applies across apps until you switch back, leave Apps, or change server configuration.
Each app shows which mode is active. The gallery and app content are in English.

### Nerd Mode

The developer view. Open it from the sidebar footer, from Settings → Advanced, or with **Inspect in Nerd Mode** in a reply's thinking panel. **Back to chat** returns to the chat view. Both views share the same chats, model, model picker and settings.

- **Setup:** model and runtime, files of this chat versus the library (attach / detach), harness settings, and custom JavaScript tools that run in a sandbox.
- **Chat:** the same messages in a compact layout. Under each reply you see tokens sent, savings and every tool call with its arguments and result.
- **Inspector:** execution flow (pipeline and tool calls), context and savings (context-window breakdown, per-turn sparkline), document heatmap (searched / read / cited lines with a line viewer), and the event trace (filters, raw JSON, export).
- On screens narrower than 1,180 px, a switcher shows one pane at a time.

## Models

1. **First visit:** the launcher suggests three models: **Gemma 2 2B** (an all-rounder that works best in English), **Qwen 3.5 2B** (shows its thinking) and **Gemma 3 1B** (lightest, for older laptops and phones). A GPU check marks the one *recommended for this device*. **Download & start** downloads the model once into browser storage. **All models** lists the other presets.
2. **Return visits** start from the device: **Continue with Gemma 2 2B**, or automatically when *Load the last model at startup* is on.
3. **While a model loads** you can type and send. The message waits and goes out when the model is ready (cancel it in the composer). Stopping a download keeps the parts already downloaded.
4. **The model pill** in the header opens the model picker:
   - **On this device:** every model, plus downloaded models with their size and *Remove*.
   - **Server or API:** presets for Ollama, LM Studio, llama.cpp, OpenRouter, DeepSeek and OpenAI. *Connect* tests the server and lists its models. API keys are kept only for the browser session.
5. **If loading fails** (for example, the GPU runs out of memory), the error offers *Try again*, *Try a smaller model*, or *Back to* the last model that worked, with the raw details behind a disclosure.
6. **Scripted demo:** in **Settings → Chat → Advanced** (and in Nerd Mode). It needs no download, attaches sample files and runs real harness tools on them. The replies follow a script and do not come from a real model.

Browser models (4,096-token context in the browser): Gemma 2 2B, Gemma 3 1B, Qwen 3.5 2B, Gemma 4 E2B, Llama 3.2 3B, Hermes 3 (Llama 3.2 3B and Llama 3.1 8B), Qwen 3.5 4B and Qwen2.5 Coder 3B. Two models are no longer listed: Qwen 3 4B, which Qwen 3.5 4B replaced, and Qwen 3.5 0.8B, which in tests mostly thought until its token limit without answering. A downloaded copy of either still shows in **All models** and **Downloaded models**, so it can be started or removed.

## Languages

English, Russian (Русский), Hebrew (עברית) and Arabic (العربية).

- The language is detected from the browser on the first visit. You can change it at any time from the globe menu (sidebar footer, launcher, Nerd Mode top bar) or in Settings. The choice is saved in this browser and applies right away.
- Hebrew and Arabic mirror the whole layout. Messages, file names and code keep their own direction: a Hebrew question in the English UI reads right to left, and an English answer in the Arabic UI reads left to right.
- Numbers, sizes, durations and dates follow the language. Arabic uses Latin digits.
- Suggested prompts are written in the UI language, and the model replies in the language you write in.
- The browser models are small and trained mostly on English. They are weak in Hebrew: expect mistakes and awkward wording. For Hebrew, a larger model under **Server or API** works better.

## Keyboard shortcuts

| Keys | Action |
|---|---|
| Enter | Send the message |
| Shift+Enter | New line |
| Ctrl+Enter / ⌘+Enter | Send. On touch screens, Enter inserts a new line, so use this or the Send button. |
| Esc | Closes the innermost open thing: the message editor, then a menu or popover, then a dialog, then the sidebar drawer. With nothing open and focus in the chat, it stops the reply being written. |
| Shift+Esc | Move focus to the message box (chat view) |
| Ctrl+Shift+O / ⌘+Shift+O | New chat (chat view) |
| Arrow keys | Move through menus, tabs and option groups (mirrored in Hebrew and Arabic) |

## How the harness helps small models

- **5,000-token split (`DEFAULT_BROWSER_BUDGET`):** files up to 5,000 tokens stay inline. Larger files become ~200–350 token cards paired with exact tools (`search_document`, `read_document`, `get_document_overview`, `aggregate_table`, `analyze_whole_document`).
- **Exact counting and math in code:** `group_by` (`shape`, `hour`, `minute`, `day`, `capture`) and `aggregate_table` (`count`, `sum`, `avg`, `min`, `max`, `count_distinct`) compute results in TypeScript, so the model does not have to guess sums.
- **Small-model resilience:** a lenient `<tool_call>` and JSON repair parser, stand-in masking of older tool rounds (`keepFullRounds: 2`), deduplication of repeated calls, one retry nudge for empty or malformed replies, a language-lock directive, and verification of `(filename L123)` citations.
- **Sandbox (`run_js_sandbox`):** model scripts and custom tools run in an isolated Blob Web Worker with network and storage blocked and a 2-second timeout.

## Local development

Needs Node.js 20.16+ or 22.3+ (the deploy workflow uses Node 22).

```bash
npm install
npm run dev
```

### Checks and production build

```bash
npm run typecheck
npm test
npm run build
```

To build for a subpath (for example GitHub Pages):

```bash
VITE_BASE_PATH="/tiny-harness-studio/" npm run build
```

## License

[MIT](LICENSE). Binary `.xls` files are read with [SheetJS Community Edition](https://sheetjs.com/) (Apache-2.0), installed from SheetJS's own CDN (`cdn.sheetjs.com`): the npm registry's `xlsx` stopped at 0.18.5, which has known vulnerabilities.
