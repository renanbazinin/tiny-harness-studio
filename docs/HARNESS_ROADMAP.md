# Roadmap: a harness that works with any model

Status on 2026-12-16: steps 0 and 1 are built, tested and merged. The harness part is [keyhole-harness PR 4](https://github.com/renanbazinin/keyhole-harness/pull/4), and the Studio pins its merge commit. Steps 2, 4 and 5 are proposals.

It is based on two sources:
- 15 test chats per model, run in the Studio on 2026-12-15 and graded by code
- a read-only map of keyhole-harness at `a6b1b91` and of WebLLM 0.2.89

File references point into keyhole-harness unless they say "Studio".

Every step changes keyhole-harness. Under the "Studio first" rule in [ROADMAP.md](ROADMAP.md), each step is therefore its own keyhole-harness pull request, approved by the owner. After each one, the Studio moves its pinned commit and reruns the acceptance test.

## Why

| Model | Passed | How it failed |
|---|---|---|
| Qwen 3.5 0.8B (dropped) | 2 of 8 | It thought until the token limit and never answered. |
| Qwen 3.5 2B | 5 of 15 (4 real) | No answer in 4 chats: 2 repetition loops, and 2 stopped after about 95 s of thinking. 2 replies began with a sentence copied from the prompt; one of them passed only because its leaked reasoning held the right number. It added up only the rows it could see. A broken tool call it wrote was silently dropped. |
| Gemma 2 2B | 6 of 15 | It made no tool call of its own; both of its calls were made by chips. Every number it gave on a typed file question was invented: 7,800 (the revenue on the preview's second line) instead of 909,530, 8 orders instead of 306, 4 trades instead of 3. It answered a Hebrew question in English. |
| Gemma 3 1B (first 5 chats, no files yet) | 3 of 5 | Wrong arithmetic. It answered a Hebrew question in English. |

Gemma 4 E2B is not measured yet. Qwen 3.5 4B was first measured after step 1, and Gemma 3 1B on all 15 chats on 2026-12-17 (see their results under step 1).

Two findings shape the plan:
- **Every failed file question was one code call away from the right answer.** With the harness's own tools on the same files, `aggregate_table` filtered to Europe gives 909,530, and an exact search for "HarnessPro" counts 306 lines.
- **In all 5 chats where a chip made the first call, the evidence was right.** Those chats failed only on thinking or on how the answer was written.

We could fix these one model at a time, with a prompt line for Qwen or a sampling value for Gemma. Those fixes don't carry over: the next model fails in a new way. This roadmap instead makes the harness guarantee the outcome, whatever the model does.

## Rules

1. **The model writes; the harness guarantees.** Anything code can check or compute is not left to the model.
2. **One model per chat.** The harness never switches to another model. If an answer fails a check, the same model rewrites it once. If the rewrite also fails, the answer is shown marked "Not verified".
3. **No model names in harness logic.** Whatever differs between models is data in a model record. That covers context size and thinking tokens. It is never a code branch or a prompt sentence.
4. **Proven for any model.** Each mechanism is tested against fake models that misbehave on purpose. Each real model must pass the acceptance test before it appears in the picker.

## Steps

| Step | What | Guarantee | Replaces in ROADMAP.md |
|---|---|---|---|
| 0 | Fake models, a prompt lint and an acceptance test | We measure before and after every step | C10 |
| 1 | A thinking budget, then an answer | Every chat ends with an answer | Part of C07 |
| 2 | Evidence first: skills the harness runs | Numbers about a file come from code | |
| 4 | Answer check | Wrong numbers, sums, languages or leaked prompt text are never shown unmarked | C05 |
| 5 | Models as data | A new model needs a record and a passing score, not new code | |

Step 3 (tool calls any model can make) was dropped on 2026-12-15. The other steps keep their numbers. Build them in this order: 0, 1, 2, 4, 5. Step 4's number check needs the facts that step 2 gathers.

---

## Step 0. Fake models, a prompt lint and an acceptance test

**Code today.**
- `scriptedModel` (`src/testing/index.ts:88-155`) answers each request from a fixed queue. The 33 golden files hold 194 asks and 1.26 MB, and they compare every request byte for byte.
- None of the failures above is simulated: cut-off replies, endless or looping thinking, a `</think>` inside the reasoning, call formats other than JSON, a model that never calls tools, invented numbers, copied prompt examples.
- Golden 09 pins today's bad behavior: `<tool_call>not json at all</tool_call>` becomes the answer.
- Most goldens snapshot the whole system prompt. "Never reply in Chinese" appears in 30 of 33 and "(filename L123)" in 24. Any prompt change therefore rewrites 1.26 MB, which hides real behavior changes.

**Build.**
- **Split the prompt text out of the goldens first.**
- **Fake models made from behaviors, not from per-request scripts.** Each behavior is a switch, and a fake is a set of switches:

  | Behavior | Values |
  |---|---|
  | Tool initiative | calls tools; never calls them (answers from whatever is in view); calls once and then ignores the result |
  | Call format | our JSON; Qwen-style XML; `<function name=…>`; Python-style; broken JSON |
  | Thinking | none; short; never closes; loops; quotes `</think>` |
  | Numbers | from the evidence; invented; copied from the preview |
  | Language | the question's language; English always |
  | Copying | copies prompt sentences or examples into the answer |
  | Ending | normal; cut off mid-answer |

  Named fakes reproduce the live failures. "Gemma-like" never calls tools, uses preview numbers and copies examples. "Small-Qwen-like" uses XML calls, thinks forever and quotes `</think>`. Every later step must bring every fake to a correct answer or to "Not verified".
- **Prompt lint.** A test fails when any prompt text the harness sends contains a control tag or a fill-in example. It would fail today on:
  - `</think>` (`adapters/webllm.ts:1658`)
  - `<think>` (`core/language.ts:16`)
  - "(filename L123)" (`files/ask.ts:13` and `:19`, `files/plan.ts:217`)
  - "(filename Lnnn)" (`adapters/webllm.ts:1135`)
  - the literal `{...}` in the tool example (`adapters/webllm.ts:1063`)
- **Acceptance test in the Studio.** The 15 test chats, run until now by an ad hoc runner that was never committed, become a committed test. It drives the real app in a browser, grades by code and saves a score card per model. Expected answers are computed from the test files. The graders also get fixed:
  - A pass needs a normal finish and no error code. A leaked thought cut off at the limit passed today.
  - Each number is checked against where it came from, not only matched in the text.
  - Every Hebrew question checks the reply's language.
  - The totals-chip grader asks for numbers the chip doesn't compute. The errors-chip grader passes on "redis" and "24" alone. The log grader counts "L368" as a citation even though it is printed on the card itself.
  - Times come from the measured time to first token, not from the runner's wait.

**Done when:**
- The fakes and the lint run in CI.
- The acceptance test reproduces today's scores.

**Built on 2026-12-15, merged on 2026-12-16.**
- Fake models made from behaviors (`src/testing/fake-model.ts`): the switches in the table above, plus "opens thinking" and "ignores thinking off". Seven named fakes reproduce the live failures: `careful` (the control), `previewReader`, `endlessThinker`, `looper`, `closeQuoter`, `brokenCaller` and `cutOff`. `test/fake-matrix.test.ts` runs them through the loop.
- The prompt lint (`test/prompt-lint.test.ts`) checks every text the harness and both adapters send. Today's violations are listed as known, each with the step that removes it. The test fails on a new violation, and on a known one that is gone.
- The goldens keep prompt texts in one shared store (`test/helpers/golden-store.ts`), so a prompt change no longer rewrites every golden.
- In the Studio, the acceptance test (`acceptance/`, run in the app at `?acceptance`) plays the 15 chats, grades them by code with the fixes above, and saves a score card per run in `acceptance/scores/<model>/`.
- The fakes and the lint run with the rest of the test suite.

**Results.** With the stricter graders, Qwen 3.5 2B passed 3 and 4 of 15 with thinking on (7 chats with no answer each time), and 8 of 15 with thinking off. The old runner counted 4 real passes.

## Step 1. A thinking budget, then an answer

**Code today.**
- Thinking models get this sentence (`adapters/webllm.ts:1656-1659`): "Briefly think step by step (1-4 short sentences) before closing </think>, then write a direct, helpful final answer." The stream filter treats the first `</think>` anywhere as the end of thinking (`core/thinking.ts:100-121`). So when Qwen quotes the sentence, its reply starts mid-thought.
- The output room doesn't add up:
  - The loop keeps 512 tokens for the answer in a 4,096-token window (`core/harness.ts:126`).
  - The adapter asks for 1,536 tokens whenever thinking is on (`adapters/webllm.ts:1341`). WebLLM stops at the window, so a 3,100-token request gets about 960.
  - The tool list costs about 1,040 tokens, 29% of a request, and is left out of the request size (`core/harness.ts:258-298`).
- The one retry sends the same request again with thinking still on (`core/harness.ts:513-534`).
- Only the Studio detects loops (Studio `src/state/run.ts:794-797`), and when it does it aborts the whole run.

**Design.**
- Delete the sentence. Split thinking from the answer by the tokenizer's think tokens, not by the first `</think>` in the text.
- Size the output from the real window: the window minus the measured request (tool list included) minus a margin. Thinking gets a share of that, and the answer keeps its room. The share is the same for every model.
- Count thinking tokens as they stream, and detect loops in the harness.
- When the budget is spent or a loop starts, stop generation (WebLLM's `interruptGenerate`) and take the answer step: one new request to the same model, with the same messages and thinking off.
  - WebLLM's chat API can't continue a partial reply, so this has to be a new request. It reads the whole conversation again, at the cost of one full prefill.
- To turn thinking off, WebLLM's `enable_thinking: false` writes an empty `<think></think>` block for any model. Use it only when the model record says the model has those tokens.
- C07's "Answer now" button can start the same step by hand. The app notes "Answered after thinking was cut short".

**Done when:**
- The fakes that think forever or loop always end with an answer.
- On Qwen 3.5 2B, no test chat ends without an answer.

**Built on 2026-12-15, merged on 2026-12-16.**
- Every request asks for an output room: the window, less the request as sent (the tool list included, as the adapter writes it), less a margin of 2% of the window (at least 32 tokens).
- Thinking gets half of that room (`thinkingShare`, 0.5), and never the answer's share. Below 128 tokens the request asks for no thinking.
- Thinking is counted as it streams, and the harness detects loops (`core/repetition.ts`). On an adapter that can switch thinking off, a stop at the budget or on a loop is followed by the answer step: the same request, with thinking off. WebLLM can for the models it sends `enable_thinking` to (Qwen 3, Qwen 3.5, SmolLM3). The OpenAI-compatible adapter cannot, so there only loops are stopped. An answer that loops is cut after its first copy.
- The "Briefly think step by step" sentence is deleted. A `</think>` the model quotes early no longer starts the answer.
- In the Studio: notices for a thinking stop and for a cut answer, in four languages; Nerd Mode badges and counters for both; the meter shows the tool list and the room for the reply.
- Not as designed: thinking is still told apart from the answer by the real `</think>` in the stream, not by the tokenizer's think tokens. C07's "Answer now" button is not built.

**Results** on Qwen 3.5 2B, 15 chats:

| Run | Passed | No answer | Median generation time |
|---|---|---|---|
| Before, thinking on (2 runs) | 3 and 4 | 7 and 7 | 54 s and 60 s |
| Early build, thinking on | 8 | 0 | 32 s |
| Final build, thinking on | 10 (9 right) | 0 | 36 s |
| Before, thinking off | 8 | 0 | 5 s |
| Early build, thinking off | 9 | 0 | 6 s |

- No test chat ended without an answer, so this step's goal is met on Qwen 3.5 2B.
- On the early build, 7 of the 15 chats spent the whole thinking budget. The answer step answered all 7, but 4 of those answers were wrong: the answer step does not see the thought it replaces. Open: give the answer step what the stopped thought found.
- One of the final build's 10 passes is a grader miss: the reply gave the four region totals right, then a grand total of 9,863,470 instead of 3,577,100, and the totals chip's check reads only the four.
- On these chats thinking buys the 2B little: 9 right with it, 9 without, at six times the time.
- A run made on 2026-12-15 is not counted: another app was using the GPU, generation took five times as long, and 4 chats hit the runner's 5-minute limit.

**Results** on Qwen 3.5 4B, the same 15 chats, final build. It ran in Chrome: the Claude app's browser pane can't cache its 318 MB weight file (see step 5).

| Run | Passed | Cut at the limit | Median generation time |
|---|---|---|---|
| Thinking off | 9 | 1 | 6 s |
| Thinking on | 13 (12 on the card) | 1 | 15 s |

- With thinking on, the 4B is the best model measured so far. Its card says 12 because the grader read a list item's dash as a minus ("$2", a line break, then "- 12 ÷ 3 = 4"). The grader now reads a calculation within one line.
- It thinks far less than the 2B (a median of about 140 thought tokens a chat, against about 860), so with thinking on it is also faster.
- With thinking on it missed csv-sum and log-chip-errors. In csv-sum it sent the table tool a filter with `operator` instead of `op`, twice, and gave up without the sum (see step 2).
- With thinking off, its misses are the ones step 2 targets: answers from the card's preview (log-fatal, handbook), a count over the wrong column (csv-count), and the citation example "(filename L123)" copied into answers (csv-chip-totals, xls-tax).
- Fixed after this step (keyhole-harness PR 5): the request size was estimated high on Qwen 3.5, a median of 1.2 times WebLLM's count (before this step, about 0.75), so the reply's room in a nearly full window shrank: the 4B's summary of outage.log was cut at about 650 tokens where about 910 were free, with thinking on and off. The estimate now counts a request as it is sent (weights checked against four tokenizers, the chat format's markers, tool rounds as the adapter writes them): 5% to 16% over WebLLM's count on the captured 4B requests. WebLLM now reports its whole count, so the scale the harness learns from it holds, and the Studio carries that scale from one question to the next in the same chat with the same model (not to another chat, whose language may count quite differently). Rerun live on 2026-12-17 with this fix (pin `ccbffc7`), the same 15 chats in Chrome: no reply was cut at the length limit. 9 were right with thinking off and 12 with it on (the table's 9 and 13), so no more answers are right. The thinking-off card says 10: csv-count's right 306 ends with a copied "( filename L1-L1221 )", and the grader did not read a citation with spaces inside its brackets (it does now). The summary of outage.log now ends on its own, at 535 output tokens with thinking off and 673 with it on; it still fails on a copied citation example and missing counts. Misses with thinking off: log-fatal, log-chip-errors, csv-count, handbook, xls-tax and xlsx-cards; with it on: log-chip-errors, csv-sum and csv-chip-totals. The median generation time was 7 s off and 24 s on, but other Chrome tabs were using the GPU (3.3 GB of its 8 GB), so the times may not compare with the table's.
- Open: after a thinking stop, the stopped request's tokens are left out of the usage totals.

**Results** on Gemma 3 1B, the launcher's lightest pick since Qwen 3.5 0.8B was dropped (2026-12-17), the same 15 chats, pin `ccbffc7`: 4 right (capital, bullets, memory, note-inline), none cut, with a median generation time of 1.2 s. It replied to neither Hebrew question in Hebrew: "Paris" to the capital question, and the right debit total alone to the Hebrew statement. It missed the pens total, and of the other 9 file questions it got only the small note sent whole right. It is the lightest listed model: 0.7 GB of GPU memory, against 1.9 GB for Gemma 2 2B.

## Step 2. Evidence first: skills the harness runs

**Code today.**
- The files plugin never reads the question. It decides between inline and card by size only (`files/plan.ts:229-298`), and it makes no first calls.
- File context goes before the first user message, not the latest one (`core/harness.ts:215-219`).
- The card shows text that looks like data:
  - column samples from the first rows, such as "revenue … e.g. 7800, 2600" (`files/plan.ts:144-153`)
  - an 8-line preview (`files/plan.ts:163-169`)

  Gemma's 7,800 is the first of those samples.
- Log cards replace every digit and quoted message (`files/analyze.ts:200-213`) and cut lines at 95 characters (`files/plan.ts:136-140`). So `pg-prod-eu-01` becomes `pg-prod-eu-<n>`.
- The tool guide says math needs no tool (`files/plan.ts:219-221`), while the sandbox's own description says to use it for math (`sandbox/sandbox.ts:269`).
- Markdown tables get no column profile when the file is loaded (`files/ingest.ts:150`), so their columns are unknown until a tool runs. Laid-out Excel files become Markdown tables.
- A tool error doesn't always say what was wrong. Given the filter `{"column": "region", "operator": "=", "value": "Europe"}`, `aggregate_table` answers "Filter op must be one of =, !=, …" (`files/tools.ts:426`): the key is `op`, and `=` is in the list. Qwen 3.5 4B sent it twice and answered without the sum.

**Code to build on.**
- `searchTerms` (`files/search.ts:332-353`) turns a question into search words, with English and Hebrew stopwords and Hebrew prefix stripping.
- `aggregateTable` (`files/aggregate.ts:374-721`) gives exact counts, sums, averages, minimums and maximums, with filters and groups.
- Chips already make first calls in code (`QuestionHooks.firstCalls`, `core/harness.ts:239, 507-510`).

**Design.** A skill is a Markdown file in two parts:
- The frontmatter is read by the harness. It says what kind of question or file the skill applies to, and lists the steps the harness runs: search, aggregate, read, compute.
- The body is read by the model: a short note on how to answer.

Today's chips become skills. A new job is a new skill file, not new code.

```markdown
---
name: table-number
description: A number from a table: a total, count, average, largest or smallest value
applies-to: table
steps:
  - ask: { operation: [sum, count, average, min, max, none], column: table-columns, filters: table-values, group: table-groups }
  - tool: aggregate_table
---
Give the number and say what was counted or added up. Use only numbers from the result.
```

- **Picking the skill.** The harness picks the skill by the kind of input: a table, a log, a text file, or a question that contains numbers. The model doesn't choose.
- **Running the steps.** The harness runs the skill's steps itself. It gives the model the results with their sources (the rows, or the lines with their numbers), next to the latest question.
- **Forms.** Where a step needs a choice (which operation, which column, which value), the model fills in a small form that includes "none". The harness checks each pick against the file's real columns and values. If a pick isn't one of them, it asks once more.
- **Word problems.** When a question contains numbers, the model writes only the calculation, such as `12 / 3 * 2`. The sandbox computes it, and the model then writes the answer with that result. The "math needs no tool" line goes.
- **Real text only.** Cards and tool results show only real file text and numbers the harness computed:
  - Masking stays internal, as a grouping key.
  - Each group shows one verbatim line with its line number.
  - Markdown tables get a column profile when the file is loaded.
- The model can still call tools for more, but a correct answer no longer depends on it.

**Done when:**
- The "never calls tools" fake still gets the facts and passes the answer check. The answer check comes in step 4; until then, the facts must be in the fake's last request.
- Gemma 2 2B's four table answers are 909,530, 306, 3 and 1,273.90.

**Build order** (planned on 2026-12-17). Each part is released on its own, except parts 1 and 2, which go out together: the form lists the values that part 1 keeps.
1. **Table facts.** Built on 2026-12-17. Every table gets a column profile when the file is loaded: CSV files, Markdown tables and laid-out Excel files. The profile keeps a column's values when there are at most 50. Whether a file has a table depends on its content, not its format. Cards show a number column's range instead of its first values, and tool errors say what to send instead.
2. **Forms and the table skill.** Built on 2026-12-17. For a question about a table, the harness asks the model a short form: the operation, the column and a value, or "none". Code checks each pick, asks once more after a bad one, and otherwise skips the step. Then the harness runs `aggregate_table` itself and puts the result after the question. The Studio's score cards keep each form's picks. The fake that never calls tools gets all four facts in its last request, which meets the first "done when". In the first live run, on 2026-12-17, Gemma 2 2B got one of the four right (909,530) with skills on and none with them off, and passed 5 of the 15 chats both times. Its other form replies held the right choices in shapes the check refused: "count: none", a value on the column line, or "9012" for "Card ending 9012". Asking again changed nothing. So the check now reads an answer by the choices it names, and still refuses one that names two choices or nothing. Live again on 2026-12-18 with skills on, Gemma 2 2B got all four right on the first ask, which meets the second "done when". It passed 9 of the 15 chats.
3. **Text search.** For a question about a text file on a card, the harness searches with the question's words and puts the passages after the question. The harness fits this first step to the window itself.
4. **Real text in log cards.** Log cards and log results show real lines with their line numbers. Masking stays an internal grouping key.
5. **Chips become skills.** The Studio's chips run skills, and the Studio no longer copies the harness's request sizes.
6. **Word problems.** The model writes only the calculation, and code computes it.

**Decided.**
- Forms (2026-12-17): code checks each pick against the file's real columns and values. A bad pick gets one more ask that lists the valid choices. After a second miss, the step is skipped and the chat goes on as before.
- A form is an ordinary request, with thinking off and no tools.
- The built-in skills ship with the harness as Markdown text, read by the same parser an app uses for its own skills.

## Step 4. Answer check

**Code today.**
- The loop accepts any non-empty text: `finalText = cleanedText || reply.text`, and "answered" means non-empty (`core/harness.ts:529-558, 712`). It never reads that a reply was cut off.
- Citation results are computed after the answer and never stop it (`files/plugin.ts:283-296`).
- The Studio runs its own checks after the fact, for loops (Studio `src/state/run.ts:794-797`) and for answers that are only markup (Studio `src/state/run.ts:922-924`).

**How it works.** After the model writes its final answer, and before the app shows it, code runs these checks. They take milliseconds and need no model.

| Check | How | Catches, from the test chats |
|---|---|---|
| Finished | The runtime stopped normally, and the answer isn't empty once the thinking is removed. | No-answer replies, and replies cut off at the token limit |
| The computed value is stated | If a skill computed the value the question asks for, such as a sum or a count, the answer must state it. | "7800" when the computed sum is 909,530; "4 trades" when the count is 3 |
| Other numbers come from the evidence | Each number in the answer is read out and normalized for separators, currency signs, trailing zeros, and K or M. It must appear in tool results, computed facts, lines that were read or sent whole, or the question. Card previews and samples don't count; they are for orientation. A number from a calculation that passes the next check also counts. This check runs when the question is about an attached file. | Numbers taken from the preview, and invented numbers |
| Written calculations are right | Each "a × b = c", "a ÷ b = c", "a + b = c" and "a − b = c" in the answer is recomputed, within one line: a list item's dash is not a minus. | "12 ÷ 3 = 2 packs" (it is 4) |
| Same language | Most of the answer's letters must be in the question's script: Hebrew, Arabic, Cyrillic or Latin. `core/language.ts` already detects the script. Today it only adds a rule to the prompt and never checks the reply. | "Paris" and "paris" for "מהי בירת צרפת?" |
| Nothing leaked | The answer has no control tags (`<think>`, `</think>`, `<tool_call>`, `<\|…\|>`) and no mask placeholders (`<n>`, `<hex>`, `<ip>`). It has no run of 6 or more words copied from the harness's own instructions; the question and the file don't count. | ", then write a direct, helpful final answer.", "(filename L123)", `node=pg-prod-eu-<n>` |

**When a check fails:**
1. Code fixes what it can on its own: it cuts out leaked tags and copied prompt text, then checks again.
2. For the wrong language, the same model gets a narrow step: "Translate this answer into Hebrew."
3. Otherwise, the same model rewrites the answer once. It gets a note that names each problem and gives the facts. For example: "Your answer says 7,800. The sum of revenue where region is Europe, computed from the file, is 909,530. Rewrite the answer using that number." Then the checks run again.
4. If that also fails, the answer is shown marked "Not verified", with the reason, such as "7,800 doesn't appear in the file's data".

The harness writes the references under an answer from the evidence: which rows or lines produced each number. The model never writes them.

**Code to build on.**
- `checkCitations` (`files/citations.ts:209-291`)
- quote matching (`files/map-reduce.ts:84-96`)
- `DocumentStore.readLines` (`files/store.ts`)

Evidence keeps line ranges, not text (`files/types.ts:147-157`), so the check captures the text as the tools return it, in `afterToolCall`.

**What it can't check:**
- Statements without numbers or quotes, such as "the cause is replication lag".
- Numbers that are in the evidence but are the wrong ones, when no skill computed the asked-for value.
- Answers that show no working, such as Gemma 3's "$36" for the pens. Step 2's word-problem skill makes these rarer.
- Numbers written as words.

**Where it lives.** A pure function in the keyhole-harness core, `checkAnswer(question, answer, evidence, prompt)`, returns the list of problems. The loop calls it after the final answer. The result reaches the app on the reply as `check: { status: "checked" | "fixed" | "not-verified", problems }`.

**Done when:**
- Every fake ends with a correct answer or "Not verified".
- In the 15 test chats, no wrong number is shown unmarked.

## Step 5. Models as data

**The model record** holds:
- the model id and its context size
- the tokens that mark thinking, if any, and whether the template opens thinking; WebLLM's `tokenize` can tell whether `<think>` and `</think>` are single tokens
- the download size and the largest file
- optional overrides of the sampling policy

**One sampling policy.** Every request sends one sampling setting per kind of step (thinking, answer, form, tool call), the same for every model. The models' own defaults differ too much to leave unsent: Qwen 3.5 ships temperature 1 and top_p 1, while Gemma 2 2B ships 0.7 and 0.9. WebLLM has no top_k or min_p.

**The per-model code to delete:**
- the name checks:
  - `isQwen35` (`adapters/webllm.ts:1327`)
  - `isThinkingModelId`, `/qwen3|smollm3/i` (`adapters/webllm.ts:383-385`)
  - `startInsideThink` (`adapters/webllm.ts:1694`)
- the Qwen sampling branch (`adapters/webllm.ts:1334-1357`)
- the Qwen 3.5 stop tokens and thinking prefix written into the code (`adapters/webllm.ts:1430-1435`)
- the thinking sentence (step 1)
- "Never reply in Chinese" (`core/language.ts:16-23`)
- the search-decision prompt placed in the user turn because of one model (`web/plugin.ts:70-76`)
- the hand-written featured, default and lightest choices in `PRESET_SPECS` (`adapters/webllm.ts:111-437`)
- the fixed token-count factor of 1.05 for every model: removed (keyhole-harness PR 5). The adapter gives none, and the harness learns a scale from each model's usage reports.
- the OpenAI provider presets' fixed model names and context sizes (`adapters/openai.ts:67-116`); read them from the server instead

**Listing.** The picker lists a model only once it has an acceptance score, and it shows that score.

**Storage.** WebLLM uses one cache backend and never falls back (`cacheBackend`: `cache` by default, `opfs` or `indexeddb`). The Claude app's browser pane caps a single cache entry at about 256 MiB, so Gemma 2 2B's 295 MB file and Qwen 3.5 4B's 318 MB file fail there. Chrome took a 400 MB entry.
- On a storage error, switch backends with `setAppConfig` and reload.
- Remember the backend for each model.
- Pass the same config to `hasModelInCache` and `deleteModelAllInfoInCache`; today none is passed (`adapters/webllm.ts:564`).
- Classify errors by their type. Today "Failed to execute 'add' on 'Cache'" isn't recognized as a full store (`adapters/webllm.ts:712-735`).

**Done when:**
- Searching the harness logic for model names finds them only in model records.
- Adding a model takes a record and a passing acceptance run.

---

## Changes in the Studio

- The new states need:
  - a harness event for "thinking cut short"
  - a notice code
  - basis codes for "checked against the file" and "Not verified"
  - data for each number on `ChatUiMessage`
  - strings in all four languages

  These live in Studio `src/state/types.ts`, `src/state/evidence.ts` and `src/i18n/messages`. Step 1's events, notices and strings are built; the basis codes and the number data come with step 4.
- The harness's event list is closed, and the Studio silently drops events it doesn't know (Studio `src/state/run.ts:368-369`). Each new event must ship in both repositories together.
- The Studio copies harness prompt text and sizes in a few places, and those copies must come from values the harness reports instead:
  - the card patterns in Studio `src/state/evidence.ts:215-222`
  - the size constants in Studio `src/state/recipes.ts`. Step 1 replaced the tool-list estimate with the adapter's own count; a tool round is now counted as the adapter writes it (`toolCallText`, `toolResultText`), and an inline file from its text, as the harness sends it. The answer room, the request limit (with the 8% the harness keeps for its estimate's error), the chat format's token counts, the default system prompt and the final-answer note are still copies.
- Three test files are duplicated in both repositories: small-model-resilience, tools-and-search and harness-core. Keep one copy of each.

## How we will know it works

- No chat ends without an answer, on any model.
- Every number about a file in an answer is either backed by the evidence or marked "Not verified".
- Every model's acceptance score goes up, with the same code for all of them.
- No model name appears in the harness logic, and the prompt lint passes.

## Decisions needed

- **Step 2 forms:** decided on 2026-12-17: the harness checks each pick and asks once more. WebLLM's output limits were not chosen. They work in the browser only, WebLLM 0.2.89 has an open grammar bug (issue 807), and in a test, JSON-schema grammars ran out of memory after about 26 forms.
- **Thinking budget:** decided for now: half of the output room (`thinkingShare` 0.5), which the harness config or a question can change. To revisit with more models measured.
- **Acceptance test:** decided: it lives in the Studio and drives the real app.

## Not in this roadmap

- Switching to another model when one fails
- Prompt lines, sampling values or tool-call parsers for particular models
- Fine-tuning models
- Web search, which is paused for now
- Step 3, tool calls any model can make (dropped on 2026-12-15). Today's tool-call parser stays as it is, including the silent drop of a call that fails to parse (`core/tool-parser.ts:314-323`). C08 stays in ROADMAP.md's later list.
