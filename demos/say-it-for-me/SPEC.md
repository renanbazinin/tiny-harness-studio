# Say It For Me: a few tapped words become a full spoken sentence

A free communication aid for people with aphasia: tap or type a handful of content words, choose from three complete sentences, and the browser speaks it, with code guaranteeing nothing was put in the speaker's mouth.

## Who it is for
Stroke survivors with aphasia and others who can produce single words but not sentences, plus their families and speech therapists. Demo persona: David, 71, who understands everything but can only get out 'Maya... call... leg'.

## The problem
People with expressive aphasia know what they want to say and cannot assemble it. Dedicated communication apps cost hundreds, are built around symbol grids for children, and do not build sentences. Cloud AI would mean streaming everything a person says, all day, to a server, from hospital wards and care homes with poor Wi-Fi.

## The model's job (tiny, per call)
Expand 3-6 content words plus an intent (tell, ask, want) into three short, different candidate sentences, e.g. 'Maya, call, tomorrow, leg, pain' gives 'Please call Maya tomorrow, my leg hurts.' and 'Is Maya calling tomorrow about my leg pain?'. Honest limits: 2-6 seconds per expansion, and who-does-what is ambiguous, which is why three options are offered.

## Code's job (exact)
Guarantees every tapped word appears in each candidate (stem match) and rejects any candidate containing a name, number or negation the user did not enter, regenerating as needed. Handles the NOT toggle and intent buttons deterministically; keeps a local 'about me' card (family names, doctor, routines) as tappable words; ranks past sentences by frequency and time of day so common needs become one tap with no model; extracts tappable keywords from a question the partner types; speaks the chosen sentence.

## Demo sketch
David's board is preloaded with his people and common words. The visitor taps Maya, call, tomorrow, leg, pain and the 'want' button; three large-type sentences appear, one shown rejected by code for inventing 'at 5 pm'; tap one and the page speaks it. Toggle NOT and the options change. In partner mode, type 'Do you want tea or coffee?' and 'tea' and 'coffee' appear as tappable answers. A history strip shows 'said 4 times this week, one tap'. Replay mode with recorded expansions for devices without WebGPU.

## Why local and small
A communication aid must work every time, offline, and what passes through it is the most private stream there is: every sentence a person utters. Local and free removes the cost barrier and the privacy problem at once, and unlimited calls allow regenerating until the candidates pass the code check. Speech uses the browser's built-in voice, no audio model.

## What exists already
Proloquo and TD Snap (expensive symbol-grid apps, no sentence building) and the research prototypes KWickChat and Google SpeakFaster (keyword or abbreviation expansion using server-side large models, not available as free offline products).

## Build notes (these override the sketch where they differ)
- Speech: window.speechSynthesis. Prefer voices with localService true and say on the page which voice is used. If the browser has no voice, show the sentence large instead.
- The check is code: every tapped word must be in the candidate (compare by stem), and the candidate may not hold a name from the "about me" card, a number, a clock time, a weekday or a negation that was not entered. The NOT switch is applied by code: with it on, a candidate must hold a negation; with it off, none.
- A refused candidate is shown struck through with the reason, and a new one is asked for (at most two more tries).
- Partner mode: the partner types a question; code (not the model) offers its content words as tappable answers, plus yes and no.
- History: sentences said before are kept in localStorage and offered as one-tap buttons with no model call.
- The scripted brain builds its three sentences from the tapped words and the intent with a few sentence frames, and on the bundled example one candidate invents a time ("at 5 pm") so the visitor sees the check refuse it.
- Open with the bundled sample loaded and one obvious primary button, so a visitor sees the point in two clicks. Free input comes after.
- In the scripted engine a batch of calls returns at once. When `engine.kind === "scripted"`, pace a batch yourself (about 25 ms an item) so the visitor sees the work happen. Never add a delay for a real model.
- Show who produced what: violet for what the model wrote, green for what code checked or computed, amber for what code refused. Include the kit's CallLog.
- Sample data is fictional. Today is 2026-12-19; date the samples around it. Logic takes "today" as an argument; it never reads the clock itself.
