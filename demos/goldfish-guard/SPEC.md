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
Lakera's Gandalf (prompt-injection password game) and Suck Up! (talk NPCs into letting you in). Both are server-backed and hide the mechanism; neither makes real context eviction the visible board.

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
