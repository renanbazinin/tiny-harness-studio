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
Family Feud and Google Feud (fixed questions, autocomplete data), Jackbox party games. None runs a fresh survey for an arbitrary question on the device. Honest limit: 100 calls is roughly 2-10 minutes on a laptop, so use 40 robots or background polling; Hebrew answers will be weaker.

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
