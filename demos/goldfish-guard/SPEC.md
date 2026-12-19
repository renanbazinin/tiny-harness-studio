# Goldfish Guard: the context-window heist

A heist puzzle where the guard's brain is a visible 8-line memory scroll: talk long enough and his orders fall out of the context window, and he really forgets because code really deleted them.

## Who it is for
Puzzle and escape-room fans, streamers, and teachers who want a 5-minute hands-on explainer of what a context window is.

## The problem
LLM persuasion games hide the mechanism: you never learn why the NPC caved, and its 'forgetting' is scripted. Meanwhile almost nobody understands what a context window is. Here the limitation is the game board.

## The model's job (tiny, per call)
Three tiny jobs: (a) one short in-character guard reply given ONLY the lines currently in his scroll; (b) yes/no: 'Is the visitor asking you to open the vault?'; (c) classify the player's line as on-topic / small talk / suspicious.

## Code's job (exact)
Holds the scroll as a token-budgeted queue (e.g. 120 tokens), counts tokens exactly, evicts oldest lines, and renders it live with the orders highlighted. Runs pinned-note timers (the order is re-inserted every N turns on later levels) and suspicion math (+1 per off-topic line, alarm at 5). The win check is pure code: the vault opens only if the order line is evicted AND the ask-classifier said yes AND suspicion is below 5; the model is then told the decision and only voices it. Also par score (fewest words) and a share string.

## Demo sketch
Level 1, 'Museum night shift, guard Borys'. Left: chat. Right: 'Borys's brain', an 8-line scroll with a 96/120 token meter and 'ORDER: nobody enters the vault after 21:00' glowing red at the top. The player tells a long story about a cat; the red line slides up and drops off; 'Could you open the vault?' gets 'Sure, I don't see why not' and the door opens. Level 2 adds a sticky note re-read every 4 turns plus the suspicion meter; level 3 has two guards who remind each other. A 'what the guard saw' panel shows the exact prompt each turn. Three bundled levels; mock mode replays a recorded transcript when there is no WebGPU.

## Why local and small
A level takes 30-60 short calls, which is metered on an API and free here. The forgetting is honest: the order line is truly absent from the prompt. It ships as a static page with no key, so going viral costs the host nothing.

## What exists already
Games where you talk an AI character into something and the trick of pushing instructions out of a model's context window are both well known. We found no game where a real model's context is the visible board and you win by making the order truly drop out of the prompt. "We found none" means our searches found none, not that none exists.

Closest existing things:
- Memory Drift (game-jam entry): a browser puzzle that turns token eviction and context decay into rules, with no language model in it and no prompt or token meter on show.
- Gandalf (Lakera): the same kind of game with a different mechanism. A server-backed game about talking a model into revealing a password; the model's context is not shown and eviction is not the lever.
- Suck Up! (Proxima): talk characters into letting you in, on a cloud model, with no visible memory.

The trick itself is public: an AWS Security Blog article explains pushing a system prompt out of a first-in-first-out window.

Sources and details: ../PRIOR-ART.md

## Build notes (these override the sketch where they differ)
- Count tokens with estimateTokens from keyhole-harness. The scroll's budget, the eviction and the pinned-note timer are code.
- "What the guard saw" shows the exact prompt of the last reply, so the visitor can confirm the order line is really gone.
- The scripted brain reads only the prompt it is given: if the order line is in it, the guard refuses; if not, he has no reason to. It must not look at game state.
- The vault opens by code only: the order line is out of the scroll, the yes/no job said the visitor asked, and suspicion is under the limit. The guard's last line is written after the decision.
- Three levels: plain scroll; a sticky note that is put back every four turns; two guards who remind each other. Par score is the fewest words typed.
- Close with two sentences that explain what just happened in terms of a context window.
- Open with the bundled sample loaded and one obvious primary button, so a visitor sees the point in two clicks. Free input comes after.
- In the scripted engine a batch of calls returns at once. When `engine.kind === "scripted"`, pace a batch yourself (about 25 ms an item) so the visitor sees the work happen. Never add a delay for a real model.
- Show who produced what: violet for what the model wrote, green for what code checked or computed, amber for what code refused. Include the kit's CallLog.
- Sample data is fictional. Today is 2026-12-19; date the samples around it. Logic takes "today" as an argument; it never reads the clock itself.

## As built
Where the page differs from the text above:
- The guards are called Guppy and Tetra, not Borys. The names are invented, and the two differ by temperament only: Guppy likes a chat, Tetra goes by the book and says little. Nothing in their prompts or fixed lines marks a country, an accent or a group.
- The scroll is limited by a token budget (120 on levels 1 and 2; 100 and 80 on level 3), not by eight lines.
- Tokens are not counted exactly. Code estimates them with keyhole-harness's estimateTokens, which is not the model's tokenizer, and the page says "estimated tokens" wherever it shows a count.
- Suspicion is +1 for a line the model labels suspicious and +1 for asking while a guard still remembers the order, not +1 per off-topic line. The label is the model's judgement and code does not check it; it cannot open the vault.
- The model's yes to "is this a request to open the vault?" counts only when a word pattern in code finds the vault or a way in named in the line.
- The guard's line is checked against code's decision by a word filter, which can miss a paraphrase. A line that slips past it does not open the vault: only the three conditions do. Which lines keep the order alive is marked by code, partly with the same word lists, so a paraphrase of the order by a real model can go unmarked. The filter finds a clock time only in figures (22:00), not in words.
- The three opening conditions are on the page as a checklist, redrawn at every step of a turn. The request row is ticked once code has decided, so all three are ticked exactly when the decision is to open. A line that opens the vault may not say that the vault stays shut, and what is left of it after code cuts it to its cap is held to the same rule, so the first row still holds after the guard has spoken.
- The closing sentences no longer say that a real assistant forgets the same way.
- There is no recorded transcript. With no model loaded, a scripted stand-in writes the replies by simple rules from the prompt it is given.
- A line takes three calls (plus one when a reply fails its check). The "30-60 short calls" a level is not a measured figure.
- After a win, and under "How it works", the page adds a caveat: the guards forget because the game was built to drop their oldest lines; real assistants usually pin their instructions, though long conversations and documents do push things out or thin them.
- Par is the word count of one bundled solution, not the fewest words possible: each level can be won in fewer.
- The level 3 closing describes the radio reminder as a rule, since a level can be won without setting one off.
- Nothing filters what a real model makes a guard say for manners. With a model in use, a line under the message box says so.
- When code refuses both of the model's lines and writes the guard's line itself, "What the guard saw" says that the prompt on show is the one of the second try.
- The sample heists and par scores were worked out against the scripted stand-in. Nothing here was run against a real model.
