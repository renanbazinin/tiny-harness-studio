# Ten things a small local model can do in a web page

Ten working demos of one idea: a small, free model that runs on the visitor's own device (1B to 4B
parameters, a 4,096-token context) is useful when it is given one tiny language job at a time and
code keeps everything that has to be right.

Every demo follows the same rule: **the model writes, code guarantees.** The model picks a label
from a fixed list, copies a few fields into a small form, or writes one or two sentences. Code does
the sums, dates, prices, rules, searches and state, checks every reply before it is used, asks once
more when a reply fails, and then falls back to something safe.

## Inside Studio

Run `npm run dev` and choose **Apps** in Studio. Open a specific app with `#/apps/<slug>`.
Studio shares its model picker and loaded browser model with these pages. A server receives
app inputs only after you choose its displayed address in the Apps toolbar.

## Run the standalone gallery

```bash
npm run demos
```

Opens the gallery at `http://localhost:5199`. Other scripts: `npm run demos:build` (static site in
`dist-demos/`, relative paths, can be hosted anywhere), `npm run demos:typecheck`,
`npm run demos:test`.

The standalone gallery uses its own engine picker. Both entry points load each app on demand
and can be hosted as static files.

## Three ways to answer

The pill at the top right of every page picks what answers the model's part.

| Engine | What it is | What leaves the device |
| --- | --- | --- |
| Scripted demo (default) | No model. Simple hand-written rules stand in for the model, with a few fixed mistakes so the page's checks have something to catch. Every step that code does runs for real. | Nothing |
| In this browser | A model downloaded once into the browser's storage and run on the GPU (WebGPU, through keyhole-harness and WebLLM). Works offline afterwards. | Nothing |
| Your own server | Ollama, LM Studio, llama.cpp or any server that speaks the OpenAI API, on an address you type. | The text of each small call goes to that server |

A model loaded for one demo stays loaded for the next.

## The ten demos

| # | Demo | For | The model's job | Code's job |
| --- | --- | --- | --- | --- |
| 1 | [Skim Test](./skim-test/) | Small business | Read a cut-down view of a notice and answer one question in a few words | Cuts six "hurried reader" views, compares each answer with the author's by type (date, digits, words, yes or no), asks yes or no both ways round, checks every rewritten line |
| 2 | [Haggle Bot](./haggle/) | Small business | Name the customer's tactic from eight labels; write the shopkeeper's line around a `{PRICE}` slot | Owns the price: a state machine with a floor, six rounds and one-time concessions. The model is never told a price, and a line with a digit or a promise in it is refused |
| 3 | [Rota From The Chat](./rota/) | Small business | Label each chat message; copy who can or cannot work when into a small form, asked in two wordings | Checks each form against the message's own words, keeps doubtful ones for a person, leaves out people who did not reply unless you switch that on, solves a draft week, counts how many seats can be filled, and shows for every placed name the message it rests on or "no objection found in the chat" |
| 4 | [Quiet Caseworker](./quiet-caseworker/) | Private life | Copy numbers and two labels out of a paragraph; put one cited ordinance line into plain words | Keeps a number only if it is written in the text, converts units, runs twelve rules from a readable table with three-valued logic, and sets the facts beside the cited ordinance line as information, not as a legal conclusion |
| 5 | [Show Only What They Asked For](./show-only/) | Private life | Give each merchant one label from a fixed list, read twice in two wordings | Shows a line only when both readings agree on a label the chosen purpose shows (income, rent); every other line becomes part of an "N lines hidden" marker with no date, description or amount; a reconciliation check shows the copy adds up to the file's totals, and export waits for a tick that you read what it shows |
| 6 | [The Paper Trail](./paper-trail/) | Private life | Label one message at a time; rewrite the ones that matter as one neutral sentence | Parses the export, pins every entry to its line, refuses a sentence in which its word checks find an added number, name, date or "not", counts waits and silences from the timestamps. The sentences are paraphrases; the quoted messages are the record |
| 7 | [SafeNote](./safenote/) | Access and language | Say which phrase of a fixed phrasebook a sentence means, or "none"; copy the day, time, amount and place | Builds the note only from phrasebook text and values it formatted itself, in languages the model never writes; holds back a sentence with no phrase; keeps Copy off until the sender has approved the English of every line |
| 8 | [Say It For Me](./say-it-for-me/) | Access and language | Turn up to six tapped words into one short sentence, three times | Refuses a sentence that drops a tapped word, or in which its English word filter finds an added name, number, time, day or "not". The filter does not understand meaning, and the page lists what gets past it |
| 9 | [Goldfish Guard](./goldfish-guard/) | Fun | Sort the visitor's line; answer yes or no; write the guard's one line from his scroll | Keeps the scroll to a token budget, drops the oldest lines, and alone decides when the vault opens |
| 10 | [We Asked 100 Robots](./hundred-robots/) | Fun | Answer a survey question in one to three words, a hundred times in different hats; say yes or no to "same answer?" | Seats the robots, filters replies, tallies, merges look-alikes, builds and scores the board |

Each folder holds `SPEC.md` (who it is for, the problem, the two jobs, the build notes), `logic.ts`
(pure code with every guarantee, no React), `brain.ts` (the scripted stand-in), `data.ts`,
`index.tsx` and `style.css`. Tests are in `test/demos/<slug>.test.ts`.

## What was checked, and what was not

Checked:

- TypeScript is clean for the whole demos app, and every demo has tests of its logic (806 in all),
  including hostile model replies (a reply that breaks a rule must be caught) and one full
  scripted run to the end state.
- Each demo was built by one agent and reviewed by a second one that looked for holes in the
  guarantees and fixed them. After a prior-art search, a third corrected the copy and the safety
  gaps it found, and a fourth audited every claim on the page against the code.
- Every demo was opened in a browser and run to its end state with the scripted engine, at 1100 px
  wide, and checked for sideways overflow at 380 px before and after its main run.
- The static build works; the model library (about 6 MB) loads only when a browser model is picked.

Not checked:

- **No demo has been run against a real model.** The machine this was built on has no WebGPU
  adapter and no Ollama. The prompts are sized and worded for a 1B to 4B model, and the checks were
  tested against hostile and sloppy replies, but how often a real small model's first reply passes
  is unmeasured. Expect to tune prompts. The checks are what keep a wrong reply from doing harm.
- The Hebrew, Arabic and Russian lines in SafeNote's phrasebook were not reviewed by a native
  speaker. The page says so and must keep saying so until they are.
- Quiet Caseworker's city, ordinance and amounts are invented. It shows the shape of a screening
  tool, not the law of any place.
- Several checks are English word filters (Haggle Bot's banter check, Goldfish Guard's guard-line
  check, Say It For Me's added-word check, the sentence checks in The Paper Trail and Skim Test,
  the crude-word list in 100 Robots). Each page says where that is the case and what gets past.
  None of them guards money or a decision: those are held by state machines and rule tables the
  model cannot reach.
- Say It For Me was not assessed by a speech and language therapist or tried with the people it is
  meant for. Skim Test's grid was not compared with real readers.
- The scripted engine's token counts are estimates by code.

## Is any of this new?

Partly. A web search for each idea is written up in [PRIOR-ART.md](./PRIOR-ART.md) with sources,
a score and an honest claim per demo. In short: Goldfish Guard, Rota From The Chat and Show Only
What They Asked For had the least prior art; Skim Test, Quiet Caseworker and 100 Robots have
neighbours; Haggle Bot, SafeNote, Say It For Me and The Paper Trail have close ones (an in-browser
haggle game with a rules engine, BabelDr's translation by selecting approved sentences, sentence
expansion in AAC products and research, and several chat-to-timeline tools). What the ten have in
common, and what we did not find done as a set, is the split made visible on the page: which words
the model wrote, which facts code checked, and what was refused.

## The kit

`demos/kit/` is the shared part: the three engines behind one interface (`engine.ts`), reply
parsing and the ask-check-retry helpers (`parse.ts`), the engine picker (`EngineBar.tsx`), the page
frame, and a few UI pieces including the call log that shows every model call and what code did
with the reply. [kit/README.md](./kit/README.md) is the guide for adding an eleventh demo: a
folder with `meta.ts` and `index.tsx`, one line in `registry.ts`.

## Ideas that did not make the ten

From the same brainstorm, each a fit for a small local model: Grumble Needs a Teacher (teach a
confused robot to learn a topic yourself), Group Chat Game Night, Last Bar (a bartender who closes
the conversation kindly), One New Word (vocabulary from your own messages), Sealed Wishes, Sign-Day
Diff (what changed between two versions of a contract), a returns desk that cannot lie, Prompt
Columns (a spreadsheet column that is a prompt), Privacy Airlock (strip personal details before
text goes to a cloud model), Chat-to-Bake-List, Price-Creep Radar and Counteroffer Gym.
