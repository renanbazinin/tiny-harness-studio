# Roadmap

TinyHarness Studio is becoming a private "drop a file, get an answer you can check" tool that runs entirely in your browser: code does the exact first step and the small model explains the evidence.

Status on 2026-12-11: `main` is at [#9](https://github.com/renanbazinin/tiny-harness-studio/pull/9). [#10](https://github.com/renanbazinin/tiny-harness-studio/pull/10), [#11](https://github.com/renanbazinin/tiny-harness-studio/pull/11) and [#12](https://github.com/renanbazinin/tiny-harness-studio/pull/12) are open. See [CHANGELOG.md](CHANGELOG.md) for what each one does.

---

## Principles

- **Strictly local.** The project runs no server. Models run in the browser or on your own server, with your own keys. The browser itself fetches model files and, only if you turn on web access, public sources such as Wikipedia.
- **Studio first.** Problems are fixed in the Studio. keyhole-harness is changed only when the owner agrees, in its own pull request, and the Studio then moves its pinned commit.
- **Ask before a new dependency.** SheetJS (for binary .xls, loaded only on first use) was approved this way. It comes in with #12, which is still open.
- **Code does the exact step and shows its work; the model narrates.** Counts, sums and line reads come from code, and each answer shows what it drew on (the "Based on" line, #10).

## Merge order now

1. **[#11](https://github.com/renanbazinin/tiny-harness-studio/pull/11)** (spreadsheet import). Its three requested cleanups are pushed (`0e35773`). Squash-merge it into `main`.
2. **[#12](https://github.com/renanbazinin/tiny-harness-studio/pull/12)** (binary .xls) only after #11. Rebase it onto `main` with `git rebase --onto origin/main d84d81a feat/legacy-xls`. `d84d81a` is the #11 commit that #12 is built on. #11's head is now `0e35773`, which #12 does not contain but merges with cleanly. Run the typecheck, tests and build again after the rebase, then point it at `main`. If GitHub retargets #12 without this rebase, its diff shows #11's changes again.
3. **[#10](https://github.com/renanbazinin/tiny-harness-studio/pull/10)** (file report, recipe chips, "Based on" line) can merge at any time, before or after #11. Both are based on `main`. #10 changes the same four files as #11 and #12, so whichever lands second needs a rebase: a trial merge conflicts in `README.md` only.

## Next

| Item | Why it matters | Starts after |
|---|---|---|
| Check #10, #11 and #12 by hand in a browser, with a real model and a real bank or broker export | All tests run under Node. None of the three has been tried in the app. The test files use made-up values because the repo is public. | Before or soon after each merge |
| Fix the metered-download question: also require `needsDownloadConfirm(...)` in the `confirming` condition in `ModelLauncher`, with a test | Today a question left open can read "0 MB" and switch off the question for later large downloads (see below) | Now |
| keyhole-harness pull request, approved by the owner and not started: show the `document_id` of every file sent whole in a table format, and have `aggregate_table` say "table k of N". About half a day. Then the Studio moves its keyhole pin. | In 35 of 40 held-out questions the model cannot see the uploaded file's id, so its first `aggregate_table` call fails and needs a retry. (#11's held-out figures call `aggregateTable` directly, so they assume the id is known.) | Now; the pin moves after it and #11 merge |
| Answer-checking tests for spreadsheets: the held-out set (11 files, 40 questions), the value study (10 files, 45 questions), about 150 corpus cases, 12,000 plain exports that must come back byte-identical and speed within 1.5× at 20k and 100k rows. About 1.5 days. | Measures the answers users get, not the output of each rule. It guards the layout rewrite below. | #11 merges |
| New spreadsheet layout core: one pass, row roles as data, behind the same interfaces. `layout.ts` goes from about 2,000 lines (2,014 at `0e35773`) to about 600. About 3–4 days plus one review round. | The row rules stopped converging: 88 of 119 review findings in rounds 2–5 came from them, and 13 of round 5's findings were regressions from round 4's fixes. Today 13 of 40 held-out answers are silently wrong. | The answer-checking tests |
| Report card and recipe chips for Markdown tables | Spreadsheets with titles, notes or several tables become Markdown, and #10's report card and totals chip work only on CSV. A Markdown file gets at most the outline chip, and only when it is sent as a card. | #10 and #11 merge |
| A clear upload message when the SheetJS chunk fails to load | Today the file is reported as unreadable | #12 merges |
| Make the timing tests reliable (`markdown-perf`, `markdown-render`, `markdown-streaming`) | They fail on slow or busy machines, which gives false failures now and would block any future CI | Now |
| Name keyhole-harness in the README intro and the `package.json` description | Both still say the app is built on `llm-large-files`; the harness has come from keyhole-harness since [#4](https://github.com/renanbazinin/tiny-harness-studio/pull/4) | Now |

## Decisions needed

- **Same header on different sheets** (one sheet per month): join them into one table with a `Sheet` column? Today they stay apart, so a first `aggregate_table` call reads one month. The design notes recommend yes.
- **Reading chip:** show on the file chip how a spreadsheet was laid out, with one click to read the file as is? About 3 days, as its own pull request after the new layout core.
- **Totals from formulas:** read Excel formulas to find totals exactly? Only worth it if real exports carry formula totals. The test files carry none.
- **keyhole-harness: D/M/Y dates for `date:month`.** By-month questions on Israeli exports fail in every output shape. A keyhole-harness change goes against "fix it in the Studio". The Studio-only option is C30's planned first step: turn dd/mm dates into ISO at upload, with no library change.

## Known limits and bugs

| Limit | Effect | Where |
|---|---|---|
| A first row with a title in A1 and a print date in the last column (the usual right-to-left Hebrew export layout) | That row becomes the header and the real header is counted as data (medium) | #11, spreadsheet layout |
| A one-cell row in the table's last column: a date or title at the top right of a sheet, or in a CSV any such text row above the header (`,,Report` under a title) | Read as a header with a blank corner, so the table loses its own header. Since `d84d81a` this also happens when padding cells sit right of the table. Where reviewers checked the first call's answer, 5,252 changes got better and 74 got worse; all 74 are generated sheets of this shape. | #11, spreadsheet layout |
| A CSV whose rows each end in thousands of space cells (2,000 rows × 2,000) | `delimitedLayout` still takes about 10 s on it, as before `d84d81a`; `0e35773` sped up only `totalAddsUp` | #11, spreadsheet layout |
| Totals named after their group ("North Total"), a total over one row, or a total word outside the first filled column | The total stays a row and is summed twice | #11, spreadsheet layout |
| "Average", "Net Income" and similar rows after the totals | Stay table rows | #11, spreadsheet layout |
| Whole numbers 1900–2099 or currency codes with numbers ("EUR 2025") at the top of a section | Read as headings or headers | #11, spreadsheet layout |
| A two-column blank-corner header with a unit column (for example ILS) | Misread | #11, spreadsheet layout |
| Two tables side by side; two-row headers | The tables merge into one wide table; the header rows are not joined | #11, spreadsheet layout |
| Tables with the same header on different sheets | Stay separate, so a first call reads one sheet | #11 (see Decisions needed) |
| A small spreadsheet sent whole as Markdown | The model cannot see its `document_id` | keyhole-harness |
| By-month questions on D/M/Y dates | Fail | keyhole-harness |
| Files that #11 turns into Markdown | No report card and no totals chip (a large one sent as a card gets only the outline chip) | #10 and #11 |
| East Asian built-in date formats (ids 27–36 and 50–58) in .xls | Stay numbers (.xlsx reads them) | #12 |
| The SheetJS chunk fails to load during an upload | The file is reported as unreadable | #12 |
| Tables over 2 MiB | Grouped totals are not run beforehand, so a 4K window gets them ungrouped | #10 |
| The scripted demo and bypass mode | No pinned first call | #10 |
| The file store fails | A 4K window usually runs without the pinned first call | #10 |
| On a metered connection, a "This downloads … Continue?" question left open while the model finishes downloading | It reads "0 MB", and choosing Download marks large downloads confirmed for the session, so later large downloads are not asked about | `main`: `src/components/model/ModelLauncher.tsx` |
| Timing tests | `markdown-perf` fails its wall-clock limits on slow or busy machines. `markdown-render` and `markdown-streaming` fail under load. At load average 13 there were two 5 s timeouts and one 100 ms render limit; both files pass alone and on a rerun. | `main`: `test/` |

## Later

The items from the original roadmap that are not built yet, in its ranked order. C20, C01 and C04 are built in #10, and most of C22 is in #11 and #12. C06 and C07 were ranked "Now" and are the first library fixes.

| Id | Feature | What users get | Needs library change? |
|---|---|---|---|
| C06 | Keep the newest file read visible at 4K | At a 4,096-token context the model answers from the lines it just read, not from card placeholders | Yes |
| C22 (rest) | ODS sheets and more text encodings | ODS files, and Windows-1251 (Russian), 1256 (Arabic) and 1252 detection for plain CSV and text | No |
| C07 | Thinking that obeys | A Think switch that really turns thinking off on servers too (today the server adapter only hides it), a time cap and an "Answer now" button | Yes |
| C19 | File viewer with "Ask about these lines" | A file viewer with a find bar; pick a range and ask about exactly those lines. Today the line preview shows only a cited range with a few lines around it. | No |
| C24 | PDF and DOCX in, with page-aware citations | PDF and DOCX files, which are refused today. Needs C22. | No |
| C16 | Full-text chat search, aware of Hebrew, Arabic and Russian | Search inside messages. Today the sidebar matches chat titles only. | No |
| C30 | Bank and card statement analysis | Exact sums on statements: dd/mm dates read and Debit and Credit merged into one signed amount (#11 already lays out the preamble and total rows) | No |
| C05 | Claim check: does the cited line say that? | Identifiers, numbers and quotes in a reply checked against the cited lines | Not stated |
| C14 | Reply variants, agreement badge, Continue | Regenerate keeps the replaced reply as a variant | No |
| C15 | One-file backup and restore, optionally encrypted | All chats in one file. Today a chat exports alone, as Markdown. | No |
| C17 | Chat card: pinned facts and per-chat instructions | Instructions and facts for one chat. Today custom instructions are global. | No |
| C33 | Hebrew-grade search and citations for Arabic and Russian | Search and citations that work as well in Arabic and Russian as in Hebrew, starting with Arabic letter folding | Yes |
| C32 | Contract and policy checklist | One pinned question per checklist item, each in a fresh 4K window. Needs C01. | No |
| C28 | Log incident summary | A timeline inside the file report, with one Ask button. Needs C20. | No |
| C23 | Exact charts and a no-model pivot | A bar or line chart under answers that used `aggregate_table` | No |
| C21 | Big files without freezing the tab | Lazy loading at startup, and search of files over 10 MB in a worker | Not stated |
| C02 | Installable offline app, saved drafts first | Drafts that survive a reload, then an app you can install. Today there is no service worker. | No |
| C10 | Model report card from a code-graded exam | Each model graded on checks scored by code | No |
| C29 | Compare or combine exports as citable CSVs | A keyed diff or a stacked table of two exports, ready for `aggregate_table` | No |
| C31 | WhatsApp and Telegram exports as tables | Exact counts per sender or month, with multi-line messages kept whole | No |
| C09 | "Keep reading" from the coverage map | From the "Based on" line, read the next unread parts of a file. Needs C01 and C04. | No |
| C13 | Batch sweep: one question per file | The same question over many files, with the results as a CSV | No |
| C26 | Folder mode as one bundle with path:line citations | "Open folder" in the attach menu | No |
| C12 | Context Lab classroom lessons | Seeded lessons with answer keys computed by code, opened from a link | No |
| C34 | Chrome's built-in Gemini Nano as a backend | Chrome's built-in model as a backend. The first step is a prototype that measures how often its tool calls are valid. | Not stated |
| C11 | Arena: harness vs raw, side by side | The same question with and without the harness | No |
| C03 | Local read-aloud, on-device dictation later | A Read aloud button with local voices only | No |
| C36 | Live log: "what's new?" | "+N new lines" when a watched log grows | No |
| C08 | Dialect pack for other tool-call formats | MiniCPM5 and LFM2.5 tool calls parsed instead of dropped | Yes: tool-call parsing is keyhole-harness's `core/tool-parser.ts` |
| C35 | he/ar/ru questions through on-device translation | Questions translated on the device, with citations and numbers kept exact | No |
| C25 | JSON and JSONL as tables | JSONL converted to CSV at upload. Needs C22. | No |

Also kept from ideas that were dropped: report how many search matches were dropped instead of silently keeping 50 (a small keyhole-harness fix, from C27), harden the existing custom-tool sandbox (from C40), and read SRT/VTT subtitles as text through the C22 converter hook (from C37).

The ids come from the original roadmap (rev 15, 2026-12-09), which the owner keeps privately.
