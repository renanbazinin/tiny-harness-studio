# SafeNote: translation by selection, not generation

A teacher or clinic writes a note in their own words; the model only matches each sentence to a human-verified phrase and pulls out the date and amount, and code assembles the message in the family's language, including languages the model cannot write at all.

## Who it is for
Teachers, school secretaries, clinic receptionists and landlords writing to families who read Somali, Arabic, Tigrinya, Ukrainian or Spanish; and the parents, who can answer with verified tap-replies.

## The problem
Short practical messages (trip money, a form due Tuesday, 'no nuts') are where machine translation errors do real damage: a wrong date or amount, or an accidental insult. Small local models are far too weak to translate into these languages, and cloud translation of children's details is often not allowed. So notes go home untranslated.

## The model's job (tiny, per call)
Per sentence: choose the best match among about 8 candidate templates that code pre-filtered by keywords (or answer NONE), then extract the slot values (amount, day, time, place). Honest limit: weaker if the sender writes in Hebrew or Arabic rather than English.

## Code's job (exact)
Holds the bundled phrasebank of human-translated templates with slots; pre-filters candidates by keyword; validates slots (turns 'Thursday' into a real calendar date, formats dates and currency per target locale with Intl, handles right-to-left text); assembles the target-language note; shows the sender a literal back-rendering built from the same template IDs so they see exactly what will be said; and flags any sentence with no safe match in amber as 'not sent, rephrase or drop'.

## Demo sketch
The visitor types or clicks the sample: 'Field trip to the Science Museum this Thursday. Please send $8 and the signed slip by Tuesday. Pack a lunch, no nuts. Amina was a bit of a clown today.' Five sentences turn green with matched phrase names and extracted slots; the last turns amber, 'no verified phrase'. Tabs show the assembled note in Spanish, Arabic and Somali with the correct computed date, plus the English back-rendering. A parent view offers tap-replies ('Yes, she will come', 'I need help paying') that render back in English. Demo ships about 40 templates in 3 languages, labelled as demo translations pending native review.

## Why local and small
The model never writes a word of the target language, so its poor multilingual ability stops mattering: it only classifies English text into a short list and extracts slots, which is what small models do well. That makes safe output possible in languages no small model handles. It is free per message, works with the school internet down, and no family data is uploaded.

## What exists already
Translating by picking human-verified phrases and showing the sender a back-rendering is an established idea. What we did not find is a version where a small model in the browser does the matching and the slot-reading for everyday school notes, and code computes the date and the money.

The closest existing things:
- BabelDr (University of Geneva and Geneva University Hospitals): the same mechanism for medical triage. Staff speak freely, the system maps what they said to a human-translated core sentence, and the doctor approves a back-translation before the translation is shown. It is a server-side web app, with no school notes, no local model and no computed dates or money.
- TalkingPoints: a mainstream product for the same audience, teachers writing to families. Cloud machine translation with human review on request, plus pre-translated templates. Free text is still machine translated, so it is not limited to verified phrases.
- Canopy Speak: a library of human-checked medical phrases in many languages. The clinician picks from the list; there is no matching from free text and there are no slots.

Sources and details: ../PRIOR-ART.md

## Build notes (these override the sketch where they differ)
- Target languages: Hebrew, Arabic and Russian (the Studio's own languages). About 30 templates with slots, each with its English back-rendering. Mark the phrasebook clearly on the page as demo translations that a native speaker has not reviewed yet.
- Hebrew and Arabic notes render right to left; dates, times and money are formatted by Intl for the target locale and inserted by code.
- "Thursday" becomes a real calendar date from the given "today"; an amount must be a number present in the sentence.
- A sentence with no safe match is amber: "not sent: rephrase or drop". Nothing the model writes ever reaches the note.
- Parent view: tap-replies from the same phrasebook, shown back to the sender in English.
- The scripted brain picks among the candidates by word overlap with the sentence and reads the slots from it; it must say "none" for a sentence like the joke about a pupil.
- Open with the bundled sample loaded and one obvious primary button, so a visitor sees the point in two clicks. Free input comes after.
- In the scripted engine a batch of calls returns at once. When `engine.kind === "scripted"`, pace a batch yourself (about 25 ms an item) so the visitor sees the work happen. Never add a delay for a real model.
- Show who produced what: violet for what the model wrote, green for what code checked or computed, amber for what code refused. Include the kit's CallLog.
- Sample data is fictional. Today is 2026-12-19; date the samples around it. Logic takes "today" as an argument; it never reads the clock itself.

## As built
Where the page differs from the text above:
- The phrasebook is not human-verified. It holds 33 phrases, 9 places and 11 tap-replies in Hebrew, Arabic and Russian (not Somali, Spanish, Tigrinya or Ukrainian), written for the demo and not reviewed by a native speaker. A banner above everything says so and says not to send the lines to real families; a short form of it sits next to the Copy button. "Human-verified" describes the design, not this demo's data.
- The phrasebook file is not all a reviewer would have to sign off: the few fixed words that code puts before a date or a time (`dayPhrase` and `timePhrase` in logic.ts) and the dates and money signs that Intl writes are target-language text too. The page says so in the phrasebook panel.
- The sender writes in English only: the phrasebook's key words are English.
- There is an approval step and a Copy button; the page as first built had neither. Each line of the note shows "This line says: ..." (the phrase and its filled slots in English, built by code), the sender's own words, what code left out of the line or assumed for it (the same notes as in the sentence's row), and an Approve tick. "This line says" is the English side of the phrasebook entry: code does not read the Hebrew, Arabic or Russian side, and the page says so. The Copy button and the phone preview stay off until the whole note is checked and every line is approved. An approval stands for the note's text, the phrase and the English it was given for: editing the note or checking it again clears the approvals, and a line whose date or details change needs its tick again. So the tap-reply preview takes more than two clicks now.
- A note longer than 14 parts is cut off, as before. Copy stays off for it until it is shortened.
- A held sentence reads "not sent" with its reason (for the sample's last sentence: "The model found no phrase in the phrasebook that says this."), not "no verified phrase". With the scripted engine each step is held for about a quarter of a second, not 25 ms, so that a visitor can follow it.
- A slot takes only a date, a clock time, an amount with a currency sign as Intl writes it ("8 $"; in Arabic "8 US$"), or a place from the fixed list, which is written in full in each language. There is no slot for a name or for a counted thing, and the phrasebook check refuses a slot that is glued to a word, and a word right after the amount ("8 dollars" would have to change with the number). The check cannot tell in general whether a word next to a slot would have to agree with the value: that is still for a reader who knows the language. A line about one child says "your child"; the Hebrew writes both forms with a slash, also in the two tap-replies about "our child".
- The checks on the model's choice are word filters (key words, and a list of words that say no), and the page says so. Known limits: a sentence that says no twice is held back even when it agrees with the phrase; a wrong phrase that shares the key words and the "no" of the sentence passes code, and the approval step is the answer to that; a day, a clock time, a number in digits or a place from the list that a sentence has and its line does not say is reported in the sentence's row and under its line, and every other word of a sentence that the phrase does not say (a place that is not on the list, when the phrase has no slot for a place; a reason; a name) is dropped without a report, so the sender compares "You wrote" with "This line says". The page says both.
- An amount is read only where it is written like money: a whole number, or one with one or two decimals, with commas for thousands. "1.000 €" and "the 22nd" are not taken as amounts, so a sentence whose phrase needs an amount is held back. When a sentence leads up to a time with another word than the phrase has ("after 3" for a phrase that says "at"), the sentence's row and its line say so.
- With the "Your own server" engine every sentence the model is asked about goes to that server, and the page says so next to the note while that engine is chosen; "no family data is uploaded" holds for the scripted engine and for a model that runs in the tab.
- The page was built and tested with the scripted stand-in only. It was not run against a real model on the build machine, so nothing here says how often a small model picks the right phrase.
