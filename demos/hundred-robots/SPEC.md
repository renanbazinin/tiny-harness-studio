# We Asked 100 Robots

A Family-Feud-style party game where the survey is run live: 100 tiny robot respondents answer YOUR question on the spot, code tallies the board, and the room guesses the top answers.

## Who it is for
Families and friends with one laptop on the TV, teachers doing a Friday warm-up, team leads running an icebreaker with inside-joke questions.

## The problem
Feud-style games depend on pre-surveyed questions, so you can never play your own ('Name something Grandpa Yossi says when the Wi-Fi dies', 'Name a reason the sprint slipped'). A human survey on demand is impossible, and one big-model answer is not a survey.

## The model's job (tiny, per call)
Per respondent: answer the question in 1-3 words as one persona from a rotating list (pirate, tired nurse, 7-year-old, grandmother), about 5 output tokens. Second job: yes/no 'do fridge and refrigerator mean the same answer?' for merging buckets and judging a player's guess.

## Code's job (exact)
Fans out N calls with different seeds and personas; normalises answers (lowercase, strip articles, stem, edit distance); merges buckets, using the yes/no call only on ambiguous pairs; counts and ranks the top 6 with points equal to the count. Discards blanks, refusals and over-long answers and re-polls. Runs strikes, steals, turns, timer and team scores, and guarantees the tally sums to the number of robots. Polls the next question in the background during the current round.

## Demo sketch
A game-show board with 6 hidden tiles under 'We asked 100 robots: name something you find at the bottom of a backpack'. A 'polling floor' strip of 100 robot faces lights up one by one with raw answers streaming ('crumbs', 'a pen', 'old receipt', 'my hopes') while a bar tally grows. Two teams type guesses: a hit flips a tile ('CRUMBS 31'), a miss buzzes a strike. The round ends with a 'weirdest answers' reel. There is a 'write your own question' box, plus 5 bundled pre-polled questions with recorded tallies so the demo runs instantly and without WebGPU.

## Why local and small
A board needs 40-100 independent samples per question. That is 100 paid calls per round on an API and free here. The run-to-run disagreement of a small model at high temperature IS the survey distribution. It works offline at a cabin, guests need no account, and questions about real relatives stay in the room.

## What exists already
AI tools already write custom boards for survey guessing games, but they make up the point values in a single model call, and tools that poll AI personas and tally the answers exist for market research. This demo asks a small model 20 to 100 times and has code count the answers into the board while you watch. We found no game that does that (novelty score 3 of 5).

The closest existing things:
- Featherless Feud: the same game with an AI-made board. One hosted model call writes the question and an answer list with popularity scores, so the scores are made up, not counted.
- Manus Family Feud Maker: you describe a theme and the AI writes the questions with points and builds a board with strikes and scoring. Its own page says the points are estimates.
- SynthPanel and other synthetic-audience tools: one question asked across a set of AI personas and tallied, for market research and not as a game.

Sources and details: ../PRIOR-ART.md

## Build notes (these override the sketch where they differ)
- An original board design. Do not use the name, look, sounds or phrases of any television show.
- Robot count: 20, 40 or 100. With a real model default to 40 and say how long it may take; polling can be stopped and the board made from what came in.
- Merging: code first (lower case, drop articles, singular, small edit distance); the model's yes/no job only for pairs code cannot decide, at most a dozen calls.
- The tally always sums to the number of robots that answered; blanks, refusals and answers over three words are thrown out and polled again once.
- Five bundled questions. In the scripted engine each robot's answer is drawn by a seeded generator from a spread of plausible answers that brain.ts holds for the bundled questions; for a question the visitor writes, the scripted stand-in can only draw from a generic pool, and the page says so and points to the model picker.
- Two teams, guesses typed, three strikes, a "strangest answers" strip at the end. A guess is matched by the same merge rules as the answers.
- Open with the bundled sample loaded and one obvious primary button, so a visitor sees the point in two clicks. Free input comes after.
- In the scripted engine a batch of calls returns at once. When `engine.kind === "scripted"`, pace a batch yourself (about 25 ms an item) so the visitor sees the work happen. Never add a delay for a real model.
- Show who produced what: violet for what the model wrote, green for what code checked or computed, amber for what code refused. Include the kit's CallLog.
- Sample data is fictional. Today is 2026-12-19; date the samples around it. Logic takes "today" as an argument; it never reads the clock itself.

## As built
Where the page differs from the text above:
- The personas are robots and whimsical: a pirate robot, a robot who loves soup, a very tired lighthouse robot. None names a nationality, ethnicity, religion, gender, age group, class or political leaning. The tired nurse, the 7-year-old and the grandmother are gone.
- The page says "robots" throughout, not "respondents", and says once that a hundred answers from one small model with different hats are not a hundred independent opinions. The spec's "independent samples", "IS the survey distribution" and "free here" are not claimed. The prompt the call log shows says "Question:", not "Survey question:".
- A crude-word filter in code (a short word list in logic.ts) throws out a reply before it can reach the board. The robot is asked once more, then counts as "no answer". Such a reply is not printed anywhere on the page, and neither is a yes-or-no reply of the model's that holds a listed word. The filter reads the reply as written, again without the marks a screen does not show (emphasis marks, zero-width characters, accents), and as the board would print it. It is a word list, not moderation, and the page says so: it misses other languages, spellings that look different, some longer forms of a listed word, and unkind answers with no listed word.
- The refusal check is a word pattern, so a real answer such as "sorry" is thrown out too. The page says so.
- A turned-over tile opens to show every wording merged into it and who merged them: code by spelling, or the model by a yes that code logged. While the round is on, a wording is the answer as code read it out of the reply (the first item, without labels or quotes): a reply such as "crumbs, pens" would name a tile that is still hidden. Once the round is over the tile also gives each reply as the model wrote it, where it differs from the wording.
- A yes of the model's merges two answers, or turns a tile over, only when it is clear: the reply says yes and does not also say no or not. Anything else falls back to no. This reads words, not meaning.
- The spelling rules that fold answers are simple rules for English. They can fold two different things ("desert" into "dessert" when one robot wrote it), and the page says so; the opened tile shows it.
- Code never merges synonyms. In the tally only look-alike pairs go to the model, so "sofa" and "couch" stay apart. A guess can match a synonym only on the model's yes or no.
- A question of your own is only read by a real model: the scripted stand-in draws from a general pool and says so. The page also notes that the robots know nothing about the visitor's family, office or friends, so such a question gets guesses. The box suggests "Name something you say when the Wi-Fi dies", not the sketch's question about a named grandfather.
- "Questions about real relatives stay in the room" holds only when the model runs in the tab or on a server on the same machine. With the "your own server" engine the text goes to that server.
- The bundled questions have no recorded tallies. The scripted stand-in draws each robot's answer from a seeded spread, and code counts the board from those replies.
- The strip at the end is called "Strangest answers". There are no sounds.
- Nothing was run against a real model on the build machine. The earlier estimate of 2 to 10 minutes for 100 calls is unverified, as is how varied a small model's answers are, and how well it answers in Hebrew. The page shows a time estimate only from the calls it has measured.
