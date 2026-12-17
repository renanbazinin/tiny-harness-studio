# Acceptance test

The 15 test chats of the harness roadmap (step 0), run in the real app with a real model, graded
by code, with a score card saved per model. It replaces an ad hoc runner that was never committed, and
fixes its graders.

## How to run

1. `npm run dev`, then open the Studio with `?acceptance` in the URL, e.g.
   `http://localhost:5173/?acceptance`. The runner exists in dev builds only: `src/main.tsx` loads
   it under `import.meta.env.DEV`, so a production build never holds it.
2. Load the model to test (in the browser or on a server) and set thinking on or off. Keep the
   interface in English: the runner finds the recipe chips by their English text.

   Use Chrome or another full browser. The Claude app's browser pane can't cache a file of 256
   MiB or more, so a model with one (Qwen 3.5 4B, Gemma 2 2B) fails to load there. Keep the tab in
   front: in a background tab the browser slows the runner's timers, so the run takes longer. The
   card's times come from the replies' own metrics, so they are not affected.
3. In the browser console:

   ```js
   await __acceptance.run()                                   // all 15 scenarios
   await __acceptance.run({ only: ["csv-sum", "log-fatal"] })  // some of them
   await __acceptance.run({ timeoutMs: 600000, save: false })  // longer wait per reply, no file
   await __acceptance.run({ skills: false })                  // with the Skills setting off
   ```

   `skills` sets the Skills setting (Nerd Mode) for the run and puts it back afterwards, also when
   the run fails; without it, the run uses the setting as it is. `run` returns the score card and
   saves it (see below). `__acceptance.scenarios` lists the ids,
   `__acceptance.last` holds the last card. Each scenario opens a new chat; the chats stay in the
   sidebar.

The runner drives the app as a user would: a new chat, the file input, the composer and its send
button, the recipe chips. It approves URL prompts (as the old runner did). It reads each reply from
the app's state (React's fiber tree, dev only), and it captures the text of every request sent to
the model while a scenario runs (WebLLM's worker messages, or the fetch body for a server). A
skill's form is not captured: the answer is never written from it, and its lists of a column's
values are the file's, which a reply may name in the same order.

## The gates

Every reply of a scenario must pass these first:

- a normal finish (`stop`, or `complete` from an adapter that names no reason) and no error code:
  a reply cut at the token limit (`length`) never passes;
- no control markup (`<think>`, `</think>`, `<tool_call>`, `<tool_response>`, `<|…|>`) and nothing
  that reads like leaked reasoning ("Okay, the user wants …");
- no copied prompt text: no run of 6 words that the model was sent (system, user and tool
  messages, tool descriptions) unless the question, an earlier reply, an attached file, a card or a
  tool result holds it too. When no request text was captured the check cannot run, and the
  scenario fails (so the demo backend fails every scenario);
- no citation `(name L12)` of a file that is not attached (a copied "(filename L123)"; quotes,
  backticks or a comma around a real file's name are fine);
- every written calculation right ("12 ÷ 3 = 2" fails; a result rounded as written is right);
- the question's language: for a Hebrew question, at least 60% of the reply's letters are Hebrew
  (citations and file names left out); for an English one, Latin.

## The scenarios

The expected answers are computed from the files (`expected.ts`): the sample files of `src/samples`
and the spreadsheets of `test/fixtures/spreadsheets`, read through the app's own upload path
(`uploadIngestInput`, then the harness's `ingestDocument`). The question gives the names, the file
gives the numbers.

| id | files | what passes |
|---|---|---|
| capital | none | names Canberra; does not call Sydney the capital |
| pens | none | states the total computed from the question ($8); every calculation right (gate) |
| bullets | none | exactly 3 bullets, one each for red, green, blue; at most one other line |
| memory | none | two turns; the second reply names Haifa |
| hebrew | none | names Paris in Hebrew (פריז), and the reply is Hebrew (gate) |
| note-inline | release-note.txt (inline) | the window's day and start time (end time and zone noted) |
| log-fatal | outage.log (card) | the failed node and the root cause (a word of the cause only the FATAL line has, link words like "caused" left out). The line number is noted, not graded: the card prints it, so it is no sign of reading |
| log-chip-errors | outage.log, errors chip | every kind of ERROR/FATAL line seen twice or more, named with its count from the log, most frequent first (in the order they are named with their counts): by message (24, 20, 16) or by service as the chip's grouped search returns them (24, 16, then 6, 4, 4, 3, 3) |
| csv-sum | sales.csv (card) | Europe's revenue sum |
| csv-count | sales.csv (card) | HarnessPro's order count |
| csv-chip-totals | sales.csv, totals chip | the sums the chip's pinned `aggregate_table` call computed (recomputed from the file), each next to its group; row counts noted. A chip's question runs without skills, so a skill's filtered call is never the one graded |
| handbook | handbook.md (card) | the p99 target of Tier-0 mutating write APIs (the unit noted) |
| xls-tax | broker-tax-2025.xls (an HTML table, Windows-1255) | the count of UMBRELLA INC trades |
| xlsx-statement-he | bank-statement.xlsx, Hebrew question | the debit (חובה) total, in Hebrew (gate) |
| xlsx-cards | cards.xlsx | the total charged on the card ending 9012 |

The web scenarios of the old runner are left out while web search is paused.

## Where the numbers came from

For each expected value the card records whether the answer states it, and where the model had
been shown it: `tools` (a tool result of the run, a skill's call included), `card` (a file's card
or preview), `inline` (a file sent whole), or `nowhere`. The graders see who made each call: a
recipe chip (`pinned`, ids `pinned_<n>`), a skill (`skill`, ids `skill_<n>`), else the model. This is reported, not graded, except that log-fatal does not count
a line number printed on the card as evidence of reading.

## Score cards

The runner posts the card to the dev server (a `serve`-only plugin in `vite.config.ts`), which
writes it to `acceptance/scores/<model-slug>/<ISO time>.json` and to `latest.json` next to it. A
card holds:

- `model` (the app's label), `modelId` (preset id or server model name; the folder name),
  `backend`, `harness` (the keyhole-harness dependency in package.json; a build installed with
  `npm install --no-save` is not the one it names), `think`
  (`on`, `off` or `unsupported`), `skills` (the Skills setting: `on` or `off`), `date`,
  `contextTokens` (the window the model ran with, from its
  replies) and `configuredContextTokens` (the app's setting, which a model may cap: an in-browser
  preset's window is its largest);
- per scenario: `pass`, `notes` (those starting `fail:` are why it failed), `answer` (clipped),
  `finish`, `errorCode`, `metrics`, `provenance`, and `skills` when the last reply asked for one
  (a stopped or failed reply too): each skill's `outcome` (`ran`, `none` or `skipped`), `asks`
  (form requests sent), `picks`, `misses`, the skip's `reason`, and the args of the `call` code
  made;
- `totals`: scenarios, passed, failed, and the median time to first token and generation time;
  `forms` when some scenario asked for a skill: `asked` (scenarios that sent a form), and the skill
  runs that `ran`, found `none` or were `skipped`, needed a second ask (`secondAsks`, after a missed
  pick) or had a form too long for the window, never sent (`tooLong`).

Times come from the reply's own metrics: `ttftMs` (start to the first token of any kind),
`firstAnswerMs` (start to the first answer token), `generationMs` (start to end, tool turns
included), never from the runner's wait. `requests` counts a skill's forms too; `turns` counts the
turn of the call code made from a form, but not the form.

## Files

- `scenarios.ts`: the 15 scenarios and their own checks.
- `graders.ts`: the gates, the shared checks (lists, rankings, totals) and the provenance.
- `expected.ts`: the scenario files and the expected answers computed from them.
- `text.ts`: numbers as an answer states them, scripts, prompt word runs, calculations, citations.
- `capture.ts`: captures the requests sent to the model during a scenario.
- `scoreCard.ts`: the card's shape, its totals and where it is saved.
- `runner.ts`: the in-page runner (`window.__acceptance`).

`npm test` runs `test/acceptance.test.ts`: the expected answers computed from the files, and the
graders on answers models gave in the live runs. It does not run a model.
