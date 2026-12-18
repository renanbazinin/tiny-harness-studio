# Skim Test (the Dumb Reader)

Unit tests for a notice: a deliberately weak, hurried reader tries to find the facts that matter, and if it cannot, your customers will not either.

## Who it is for
Maya, office manager of a three-dentist clinic, about to send 'we are moving on 1 March' to 2,300 patients. Same need: a school secretary's trip letter, a building committee's water shut-off notice, a shop's price-change email.

## The problem
People skim. A third miss the date or the one action required, and the clinic gets 200 phone calls. Readability scores measure word length, not whether a fact survives skimming, and human message-testing panels are slow and paid. Nothing tells an ordinary author 'the sentence about not needing to rebook is invisible to anyone who reads only the first two lines'.

## The model's job (tiny, per call)
Given a degraded snippet of at most ~120 words and one question, answer in five words or fewer, or say 'not stated'. Optionally one rewrite call: 'move these facts into the first two lines'.

## Code's job (exact)
The author supplies the notice plus 3-5 must-land facts as question/answer pairs. Code deterministically builds the reading conditions: subject plus first two lines (notification preview), first sentence of each paragraph (skimmer), headings and bold only, text cut at 50% (gave up), each paragraph alone (forwarded screenshot), long words masked (second-language reader). Code compares each model answer to the author's answer with exact normalisation (date parsing, number matching, yes/no mapping; yes/no facts are asked in two opposite phrasings so a lucky guess fails). It builds the fact x condition survival matrix, locates which paragraph each fact lives in, and after a rewrite checks every fact value still appears verbatim before re-running the tests. The model's own claim of success is never used.

## Demo sketch
Bundled notice 'Brightsmile Dental is moving' (wordy, date in paragraph 3, 'no need to rebook' in paragraph 5) with four facts. Click 'Run 160 readings': a heatmap fills cell by cell, score 41%. Click a red cell to see exactly what that reader saw and what it answered ('not stated'). Click 'Rewrite for skimmers', tests re-run, score 94%, before/after side by side. Two more samples: a school trip permission letter and a landlord's water shut-off notice.

## Why local and small
One notice needs about 40 reading conditions x 4-5 facts, re-run after every rewrite: 200 to 1,000 calls per notice, which only makes sense at zero cost. The model's weakness is the measuring instrument: a 1B model given two lines of text is an honest stand-in for a distracted reader, whereas a big model would infer the answer and hide the problem. Unreleased notices (layoffs, price rises, closures) also stay on the device.

## What exists already
Hemingway App and Flesch scores (style, not fact survival); paid human panels such as Wynter or UserTesting; research metrics QAGS/QuestEval that use question answering to score summaries. Nobody ships red/green comprehension tests for everyday notices, and nobody uses a weak model as the reader on purpose.

## Build notes (these override the sketch where they differ)
- Reading conditions, built by code from the notice: (1) subject and first two lines, (2) first sentence of each paragraph, (3) headings and bold only, (4) the first half of the text, (5) each paragraph alone, (6) long words masked. A run is every must-land fact under every condition; a yes/no fact is asked in two opposite phrasings and passes only if both come out right.
- Keep a run to roughly 30 to 60 model calls so a real 1B model finishes in a minute or two. Do not claim "160 readings".
- Answer comparison is code: dates parsed to a day, numbers matched as numbers, yes/no mapped, short text compared after folding. "not stated" is always a miss.
- The scripted brain is an honest dumb reader: it answers only from the snippet it is given (find the sentence that shares the question's key words, return the date, number or short phrase in it), otherwise "not stated". It must work on a notice the visitor edits.
- "Rewrite for skimmers": one model call that moves the facts to the top. Code then checks that every fact value still appears word for word; a rewrite that lost or changed one is refused and the original kept. Then the tests run again and the two grids are shown side by side.
- Three bundled notices: the dental clinic move, a school trip letter, a water shut-off notice. Facts are editable question and answer pairs.
- Open with the bundled sample loaded and one obvious primary button, so a visitor sees the point in two clicks. Free input comes after.
- In the scripted engine a batch of calls returns at once. When `engine.kind === "scripted"`, pace a batch yourself (about 25 ms an item) so the visitor sees the work happen. Never add a delay for a real model.
- Show who produced what: violet for what the model wrote, green for what code checked or computed, amber for what code refused. Include the kit's CallLog.
- Sample data is fictional. Today is 2026-12-19; date the samples around it. Logic takes "today" as an argument; it never reads the clock itself.
