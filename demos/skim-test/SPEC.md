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
Honest claim (prior-art check, score 3 of 5): tools already predict what readers skim, and some have an AI persona read a draft as a hurried reader. What we did not find is a pass or fail grid: the author's own must-land facts, tested under reading conditions cut by code, answered by a small on-device model and graded by code. "We did not find" means the searches found none, not that none exists. Nothing here is validated against real readers.

Closest existing things:
- Grammarly "reader's attention": a heat map of which parts of an email are likely to be read or skimmed. A cloud model trained on human reading-time data; it takes no must-land facts and runs no pass or fail tests.
- ContactMonkey Audience Preview: an AI persona reads an internal-comms draft as an employee with a minute or two on a phone. Cloud, large model, a qualitative opinion; no reading conditions built by code and no grading by code.
- first-reader (open-source agent skill): simulated beta readers with a skim gate, a timed read and a recall quiz. A large agent model judges; no fixed must-land facts, no scores, not local.

Using a weaker model as the weaker reader has research precedent (LLM reader simulators and LLM respondents), though not for everyday notices.

Sources and details: ../PRIOR-ART.md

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

## As built (where the page differs from this spec)
- The page makes no claim about real readers. The opening line above ("your customers will not either"), the figures in "The problem" (a third, 200 phone calls) and the "honest stand-in for a distracted reader" sentence are not on the page. Nor is "second-language reader": the sixth view is called "long words masked", a rule about word length and not a model of any group of readers. Next to the grid the page says that a green grid is not evidence that people understood the notice: it shows that a weak, hurried machine reader could find each fact, and it is a cheap smoke test before real readers, not a replacement for them.
- Run size. There are six reading conditions, not about 40. The bundled dental notice is 42 readings (42 model calls, at most 84 when every first reply is refused), the school letter 44 and the water notice 40. The page states these numbers from the plan before a run, and the calls actually made after it. The sketch's "160 readings", "41%" and "94%" are not on the page.
- Nothing was run against a real model. With no model loaded the reader is a keyword matcher standing in for a small model; the page says so before the run and under each grid. A few of its slips are written in on purpose (a first answer that runs on too long, a first rewrite reply that stops after two lines) so that a visitor sees code refuse a reply; the page says that too. With it the dental notice scores 25% before the rewrite and 92% after. Those figures show how the test works, not how a model reads the notice.
- Yes or no facts are asked in two opposite phrasings and once on a blank text (the control). A yes or no reply of more than six words is refused and asked for once more, even when "yes" or "no" is in it. So is a reply that says both ("Yes or no", the choices handed back), neither, or yes with a negating word ("Yes, not affected"). Refused twice, the cell is marked "no clear answer". The same mark is used for a value reply of more than eight words, twice.
- A value reply that holds the author's answer and a negating word the answer does not have ("not on 1 March") is a wrong answer, for dates, times, numbers and phone numbers as well as for text. The author's number in another currency ("$14.50" for "£14.50") is a wrong answer too; a reply that names no currency still counts.
- The rewrite is not "move these facts into the first two lines". The model writes one short line for each fact that has a value, from the subject, the questions and the answers; it does not see the notice. Yes or no sentences are moved by code, whole and word for word: a whole sentence of the original, or a whole paragraph of 45 words at most. A line of a sentence that a hard line break cut in two is not a sentence and is not moved ("need to rebook any appointment." is part of "You do not / need to rebook any appointment."). Every paragraph of the original stays in the notice, unchanged.
- The rewrite check is wider than "every fact value still appears verbatim": the answers must come in the order asked, a line may hold no other date, time or number and, after its first word, no capitalised word that is in neither the notice nor the facts, a date may not be turned into a numeric one that reads two ways ("01/03/2027"), a number must keep the currency or per cent sign the author gave it, and the line must have a negating word ("not", "no", "never", "nobody", "doesnt" and the like) exactly when its question or answer has one. These are word filters and they know English words only: a line that says the opposite without a listed word ("closed" for "open", "fails to open") passes. The rest of a model line's wording is not checked, and the page says so.
- English only. Code reads dates, times, yes and no, and negating words in English. The page says so where a visitor pastes their own notice and where it describes the rewrite checks.
- The masked reader sees only the first 120 words of the notice; the page says so in that condition's description.
- The case for local on the page is the cost of many small calls and the privacy of a notice that is not out yet: with the model in the tab no call is billed and nothing is uploaded. The page does not say that many small calls "only make sense at zero cost"; that was an opinion, not a fact. With the "your own server" engine the text goes to that server, and the page says so.
