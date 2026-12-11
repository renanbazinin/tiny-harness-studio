# Changelog

The app is not versioned yet (`package.json` says 0.1.0), so entries are listed by pull request, newest first.

Dates are merge dates (UTC). Every push to `main` runs the typecheck, the tests and the build, then deploys to GitHub Pages. Pull requests have no CI checks.

---

## In review

These pull requests are open and not merged. Nothing in this section is on the live app yet.

### [#12](https://github.com/renanbazinin/tiny-harness-studio/pull/12) Read binary .xls (Excel 97–2003 and 5.0/95) at upload with SheetJS, loaded on first use

Open, not merged. Branch `feat/legacy-xls`, head `a3cba95` (3 commits on #11's `d84d81a`). It is **stacked on #11**: its base is `feat/spreadsheet-import`, not `main`. It does not include #11's newest commit, `0e35773`, yet; a trial merge with it is clean.

- Binary .xls files (Excel 97–2003 and Excel 5.0/95) become tables at upload, the same way as .xlsx: the same text, `Section` column and total lines, including the total fix from #11.
- Excel 95 text is decoded from the file's code page, for example Hebrew in Windows-1255.
- A password-protected or damaged .xls gives a clear message in all four languages: save it as CSV UTF-8 or .xlsx without a password.
- New dependency, approved by the owner: **SheetJS Community Edition 0.20.3** (Apache-2.0). It is installed from the SheetJS CDN tarball with its integrity hash pinned, because npm's `xlsx` 0.18.5 has CVE-2023-30533 and CVE-2024-22363.
- SheetJS loads only when a binary .xls is added, in its own chunk (499.85 kB, 163.09 kB gzip). The main bundle grows by 1.83 kB (0.47 kB gzip), measured against a build of `d84d81a`.

Known limits:

- East Asian built-in date formats (ids 27–36 and 50–58) stay numbers in .xls. The same dates in .xlsx are read correctly.
- If the SheetJS chunk fails to load during an upload, the file is reported as unreadable. The update banner still offers Reload.

Still to do:

- After #11 is squash-merged, rebase onto `main`: `git rebase --onto origin/main <last commit of #11> feat/legacy-xls` (#12 is built on #11's `d84d81a`. #11 has since added `0e35773`, which #12 does not include yet. Either SHA works as `<last commit of #11>`.) Then run the typecheck, tests and build again: #12 has not been tested on top of `0e35773`.
- Check it by hand in a browser.

### [#11](https://github.com/renanbazinin/tiny-harness-studio/pull/11) Read spreadsheet exports as tables at upload: .xlsx, Excel 2003 XML, HTML and text .xls, Windows-1255 Hebrew

Open, not merged. Branch `feat/spreadsheet-import`, base `main`, head `0e35773` (5 commits: `b021e11`, `6190f1c`, `ba154aa`, `d84d81a`, `0e35773`). No new dependency and no keyhole-harness change.

Why: a Hebrew broker tax export named .xls (22 rows) was answered only with "The file is an Excel workbook". The file was really HTML. The Studio read it as text: about 3,400 tokens against 784 as CSV, so the model saw only a preview of Office markup. A Windows-1255 export also turned Hebrew into replacement characters (U+FFFD), and real .xlsx and binary .xls files were refused.

- Spreadsheets become tables in the browser at upload: .xlsx and .xlsm (dates as ISO text, percentages, cached formula values, 1904 dates), Excel 2003 XML with merged cells, HTML tables saved as .xls, and tab, comma or semicolon text saved as .xls (UTF-16 included). Binary .xls gets a clear message to save as CSV UTF-8 or .xlsx (#12 reads it).
- Windows-1255 Hebrew and UTF-16 CSV and text files decode correctly.
- Each sheet is split into tables, text lines and total lines. Total rows become text, so sums don't count them twice. Parts under the same header become one table. When each part has its own caption, a `Section` column holds it. When it isn't clear, the parts stay separate tables.
- One clean table becomes CSV, so the CSV report card and recipe chips from #10 apply to it once #10 is merged. Anything more becomes Markdown with sheet and table headings. A CSV upload changes only on clear signs (a title, a total that adds up, several tables); otherwise it is uploaded byte for byte as before.
- On 11 held-out files with 40 questions, 22 answers were right on the first call, against 12 with one table per part. Silently wrong: 13 against 21. Errors: 5 against 7.
- Fix `d84d81a`: a total row under a blank-corner header was counted as data (count 3 and sum 500 instead of 2 and 250) when an empty formatted or merged cell, or a trailing comma or space, stood right of the table.
- Cleanup `0e35773`: a cell of whitespace alone counts as empty without going through `cleanCell`, with the same results. On 2,000 rows that each end in 2,000 space cells, `totalAddsUp` went from about 1–2.5 s back to tens of milliseconds. The known-limit note now names both cases (a sheet's first row, or in a CSV any text row above the header). The CSV test also covers trailing spaces and no-break spaces.

Known limits (the full list is in the module comment of `src/lib/spreadsheet/layout.ts`; see also [ROADMAP.md](ROADMAP.md#known-limits-and-bugs)):

- Totals named after their group ("North Total"), or a total over one row, stay rows and are summed twice.
- Some headers are misread: whole numbers 1900–2099, currency codes with numbers, and a one-cell row in the table's last column (a date at the top right of a sheet, or in a CSV any text row above the header) read as a header with a blank corner.
- A small file sent whole as Markdown doesn't show its `document_id` to the model. The fix belongs in keyhole-harness.
- The report card and recipe chips from #10 don't apply to files that become Markdown.

Still to do:

- Try a real bank or broker export in the app.

### [#10](https://github.com/renanbazinin/tiny-harness-studio/pull/10) File report, recipe chips and a "Based on" line under replies

Open, not merged. Branch `feat/report-recipes-evidence`, base `main`, head `74da3d8` (one commit, branched from `dcccb5c` before #9: the branch still pins keyhole-harness `67c5519`, but #10 does not change `package.json`). Built from roadmap items C20, C01 and C04.

- **Instant file report:** a dropped log or CSV gets a card right away, even with no model loaded. It shows log levels, a timeline (span and silences) and notable findings. **Ask about this** sends a question pinned to the finding's lines. With no model loaded, it drafts the question instead.
- **Recipe chips:** one-click questions for an attached file. For a log: errors, and what happened at the end. For a table: totals. For Markdown, text or code: an outline. The app makes the first tool call itself, sized to fit the context.
- Recipe chips are not offered for sample files, in the scripted demo or with the file harness off.
- **"Based on" line** under a reply, for example "Read 23 of 560 lines", with links that open the lines.

Known limits:

- Grouped totals on tables over 2 MiB are not run beforehand.
- If the file store fails, a 4K window usually runs without the pinned call.
- The scripted demo and bypass mode get no pinned call.
- The main bundle grows about 7.5% gzip (395.5 → 425.3 kB).

Still to do:

- Check it by hand in the browser with a real model.
- It changes four of the same files as #11 and #12 (`README.md`, `studioLogic.ts`, `useStudioState.ts`, `types.ts`), so whichever merges second needs a rebase: a trial merge with either conflicts in `README.md` only. The other three files merge cleanly.

---

## 2026-12-10

- [#9](https://github.com/renanbazinin/tiny-harness-studio/pull/9) Qwen 3.5 4B in the model list (keyhole-harness a208fea)
  - **Qwen 3.5 4B** joins All models: a 2.3 GB download that needs about 3.9 GB of GPU memory. It is tagged as needing a strong GPU, is not suggested, and is described as "Shows its thinking, better with your files". It was chosen over LFM2.5 1.2B, MiniCPM5 2B and Ministral 3 3B after the same three test chats.
  - Qwen 3 4B leaves the list. A copy you already downloaded still shows under All models and Downloaded models, with its size and Remove. Continue offers it, and Try again after a load error reloads it instead of Gemma.
  - The "This downloads …" question stays tied to the model it asks about. Focus moves to the newly highlighted card when a card leaves the list.
  - keyhole-harness pin: `a208fea`.

## 2026-12-06

- [#8](https://github.com/renanbazinin/tiny-harness-studio/pull/8) Web access: the model decides whether to search first, and whether for news (keyhole-harness 67c5519)
  - Before answering, the model is asked whether the message needs a web search, and whether for news. This replaces word lists, so it works in any language the model reads.
  - A news search reads Wikipedia's In the news and Current events (free sources), or uses Tavily's and Exa's news modes (your own key).
  - Gemma 2 2B, Qwen 3.5 0.8B and Qwen 3.5 2B each searched all 28 news questions, in English, Hebrew, French and Russian. Gemma 2 2B and Qwen 3.5 0.8B also search about 4 in 10 messages that need no search; Qwen 3.5 2B searched none of those.
  - It costs one short extra request per question while web access is on.
  - No Studio code change; keyhole-harness pin: `67c5519`.
- [#7](https://github.com/renanbazinin/tiny-harness-studio/pull/7) Web access: tell the model the date, and search latest news first (keyhole-harness ba61c8e)
  - The model is told today's date, and that what it knows is older.
  - A message made only of news words ("latest news") is searched before the model answers, shown as a normal `web_search` step.
  - Fixes small models answering "latest news" from 2023 training data with the wrong date.
  - No Studio code change; keyhole-harness pin: `ba61c8e`.
- [#6](https://github.com/renanbazinin/tiny-harness-studio/pull/6) Free public sources: answer news questions (keyhole-harness 989859a)
  - In keyless mode, a news question reads Wikipedia's "In the news" and Current events for the last 7 days, each item dated and with its source.
  - Recent Hacker News stories are added, labelled as tech news.
  - No Studio code change; keyhole-harness pin: `989859a`.
- [#5](https://github.com/renanbazinin/tiny-harness-studio/pull/5) Add web access: keyless or with your own search key, every page approved
  - New setting, off by default: **Settings → Chat → Web access**. The model gets `web_search` and `web_fetch`. Everything runs in the browser: the project runs no hosted worker, proxy or server.
  - Two modes: *Free public sources* (Wikipedia, Hacker News and GitHub, no key), or *your own key* for Tavily or Exa, with pages read through Jina Reader. Keys are kept per provider in sessionStorage, apart from the settings, so a settings export never contains them.
  - Every page fetch asks first, in a dialog that shows the full address and who fetches it. Deny has focus.
  - keyhole-harness pin: `acbaf11`, the first commit with `keyhole-harness/web`.

## 2026-12-05

- [#4](https://github.com/renanbazinin/tiny-harness-studio/pull/4) refactor: take the harness, the adapters and the sandbox from keyhole-harness
  - The harness, the OpenAI-compatible and WebGPU adapters (with their worker) and the JS sandbox now come from the **keyhole-harness** package, installed from GitHub at a pinned commit. 24 Studio files were removed.
  - No user-facing change by design. Recorded Ollama runs send the same request bodies, apart from values neither build chooses (call ids, key order, sandbox run time). A WebGPU run with Qwen 3.5 0.8B (at an earlier pin, `23423a3`) and the scripted demo behave the same. Builds are byte-identical on Windows and Linux.
  - keyhole-harness pin: `a0e600d`, where the loop is split into a core with the file tools as a plugin.
- [#3](https://github.com/renanbazinin/tiny-harness-studio/pull/3) feat: start from a model; the scripted demo moves to Settings
  - The scripted demo now starts only from **Settings → Chat → Advanced → Open the scripted demo**. Its links leave the launcher, the download progress and the model picker.
  - "Load sample files" leaves the empty-chat greeting, the Files dialog and the **+** menu, which is now Upload files · Paste text · From library. Nerd Mode's Setup and the demo itself keep it.
  - Nerd Mode's runtime switch reads "In browser · Server". "Demo" shows only while the demo runs.

## 2026-12-04

- [#2](https://github.com/renanbazinin/tiny-harness-studio/pull/2) fix: post-merge follow-ups: app updates, old library, side safe areas, Hebrew claims
  - After a new deploy, a tab left open says the app was updated and offers Reload, in a banner, model-load errors, chat errors and toasts. Before, it said the server couldn't be reached.
  - Files from the previous version's library are carried into the first new-chat draft, with a toast.
  - On notched iPhones in landscape, the header, sidebar, composer, dialogs and Nerd Mode clear the side safe areas.
  - Hebrew claims dropped, based on leaderboard evidence: Gemma 2 2B is now "All-rounder, works best in English", Gemma 4 E2B's badge is "Many languages", English-UI users no longer get a Hebrew suggestion chip. The README says browser models are weak in Hebrew.
- [#1](https://github.com/renanbazinin/tiny-harness-studio/pull/1) feat: model-first chat UI, rich Markdown, thinking timeline, en/ru/he/ar
  - A chat-first app replaces the Minimalist view. The start screen suggests a model for the device: GPU-aware presets, already-downloaded models, or a local server or API. Loading shows the downloaded size. Failures name the cause (no WebGPU, out of memory, storage full, network) with a next step. An interrupted download keeps its saved parts.
  - Chats: a sidebar with search, rename, delete and export; edit and resend, regenerate, copy, view source, stop and jump to latest; a file library, attach, paste text and drag and drop. Chats are saved and stay in sync across tabs.
  - Markdown with GFM tables, lazily loaded code highlighting, KaTeX math and citation chips that open the cited lines. A thinking panel shows each reply's reasoning, tool calls and notices, with time to first token, thinking time, token counts, speed and finish reason.
  - English, Russian, Hebrew and Arabic, with right-to-left layouts. Accessibility work (forced-colors styles, `aria-disabled` on busy controls) and an error boundary. Node 20.16+ or 22.3+ is now required.

## 2026-12-01 to 2026-12-03: before pull requests

Commits made straight to `main` (commit dates).

- **2026-12-03**, `15fb558`: fix the Qwen 3.5 WebGPU thinking template, sampling, Hebrew prompt and SSE reasoning.
- **2026-12-03**, `ce8dc95`: Qwen 3.5 0.8B (q4f16 and q4f32) and Qwen 3.5 2B presets, and a live "thinking" display for server (SSE) and in-browser models.
- **2026-12-02**, `e217bba`: the first app, TinyHarness Studio.
  - Two views: Minimalist (chat with file chips and a settings modal) and Nerd Mode (execution flow, context and savings meter, document heatmap, event trace, custom JS tools in a sandbox).
  - Runtimes: a scripted demo with no download; WebGPU in a Web Worker via `@mlc-ai/web-llm` (Gemma 2 2B by default, Gemma 3 1B, Hermes 3 3B and 8B, Gemma 4 E2B, Llama 3.2 3B, Qwen3 4B, Qwen2.5 Coder 3B); and OpenAI-compatible servers (Ollama, LM Studio, llama.cpp, OpenRouter, DeepSeek, OpenAI).
  - The harness: files up to 5,000 tokens go inline, larger files become cards with exact tools (`search_document`, `read_document`, `get_document_overview`, `aggregate_table`, `analyze_whole_document`). Tolerant tool-call parsing, masking of old tool results and citation checks. `run_js_sandbox` runs code in an isolated worker with a 2 s timeout.
  - The GitHub Pages deploy workflow and the MIT license.
- **2026-12-01**, `df7f98e`: Vite, React and TypeScript scaffold with Vitest.
