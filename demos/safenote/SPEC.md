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
TalkingPoints and ClassDojo message translation (cloud machine translation, free-form output, no guarantee), Google Translate, and printed hospital phrase cards.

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
