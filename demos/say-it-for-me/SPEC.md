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
Turning a few keywords into candidate sentences for people who cannot assemble them is established in research (Compansion, KWickChat, Google SpeakFaster) and ships in a commercial product; a free in-browser communication app with a local model also exists. What we did not find is this on a small local model together with a code check that refuses a sentence adding a name, a number, a time, a day or a "not" the person did not enter.

The closest existing things:
- Mao et al. 2025, "Design Probes for AI-Driven AAC" (University of Maryland): the same interaction as a research prototype. Pick an intention, enter 2-4 keywords, get three sentences, with text-to-speech; tried by 11 people with aphasia. It runs on a cloud model and has no code check.
- Smartbox Grid 3, Smart Prompt Expand (Text Talker AI beta): the same core function inside paid communication software, on a cloud model. Keywords become a full message with several responses to choose from. Seen through a reseller's pages, not on the vendor's own site.
- SpeakEasy (open source): the same deployment, a different function. A free communication app that runs a local model in the browser; its sentences come from templates and the model writes reply suggestions. No keyword expansion and no check against invented content.

Sources and details: ../PRIOR-ART.md

## As built
Where the page differs from the text above:
- The page does not present itself as a communication aid and names no medical condition as its audience. It carries the banner "A demo, not a clinical aid. Not assessed by a speech and language therapist." and describes its audience as people who find full sentences hard to type or say. David is a made-up sample person.
- Code does not guarantee that nothing was put in the speaker's mouth. The check is a word filter: English word lists and a few patterns. The page lists what it cannot catch: who does what to whom, tone, a wrong meaning made only from the tapped words, a name it does not know, a number or time word on none of its lists, any other word the model adds, and what a "not" is about.
- A sentence may add up to three words of its own (small joining words and a few everyday verbs such as "want" and "need" are not counted). Such a word is refused only when a list or a pattern finds it; otherwise it is offered and marked as added. "medication" and "doubt" pass this way, and the page says so.
- The filter refuses more than the list above: also a person by role ("the nurse"), a day or time word, a word that turns the meaning around ("stop"), more than three added words, a copy of the prompt's example and a repeat of another option.
- Each option has a "Listen" button apart from "Say this". It plays the option and keeps nothing. It asks the voice for low volume, which the page cannot check. Where the browser has no voice on the device the page says so and shows the sentence large instead.
- "Said aloud" means the sentence was handed to the voice and the voice reported no error. When it reports one, the label changes to "Shown large: the voice reported an error". The page cannot know whether anyone heard it.
- "Clear history" removes the stored sentences and the typed words from localStorage and empties the call log on the page. The page says what is stored and where (this browser only), and that anyone who uses the browser can read it.
- The about-me card is fixed sample data. It cannot be edited on the page.
- There is no replay mode with recorded expansions. Without a model, hand-written rules write the sentences from the entered words, and they slip in four fixed places so that the check is seen to refuse them. The page says that these slips are staged.
- Nothing was run against a real model, so "2-6 seconds per expansion" is an estimate, not a measurement. The claims in "The problem" about what existing apps cost and do are not repeated on the page.
- Sample data is dated in the days before the visitor's own "today", not around a fixed date, so that "this week" stays true. It is labelled as a sample and never stored.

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
