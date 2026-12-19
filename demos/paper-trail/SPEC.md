# The Paper Trail

Turn a 1,000-line WhatsApp export with your landlord (or your private notes about a boss, or messages with an ex) into a dated, neutral, tribunal-ready chronology in which every entry is pinned to the exact original line.

## Who it is for
A tenant in a mould or leak dispute, an employee documenting bullying or unpaid overtime, a co-parent documenting missed pickups, a family fighting a care home. Sample persona: Lena, a tenant with 14 months of messages to her landlord about a leaking ceiling and a rent-tribunal hearing in three weeks.

## The problem
Tribunals, HR departments, ombudsmen and lawyers all ask for the same thing: a dated timeline with evidence. The evidence is buried in thousands of chat lines mixed with small talk. Building the chronology by hand takes days; people give up or write an emotional narrative that hurts their case, and a paralegal bills hours for it. Private messages, health details and children's names are the last thing anyone wants to upload.

## The model's job (tiny, per call)
Per message (with a 3-message window for context): pick one label from a fixed, dispute-specific list - for housing: {I reported a problem, landlord promised action, landlord refused or blamed, repair actually done, rent/payment, threat or pressure, irrelevant}. For relevant ones, rewrite as one neutral third-person sentence with no adjectives ('Tenant reported water dripping from the bedroom ceiling.').

## Code's job (exact)
Parse the WhatsApp/Telegram/SMS export format (timestamps, senders); keyword prefilter to skip obvious chit-chat; store label, neutral sentence and source line number. Verify each citation resolves to a real line and that any number or date in the neutral sentence appears in the source, otherwise fall back to quoting the original. Merge same-day duplicates. Count and measure exactly: reports, promises, repairs, longest silence after a report, median reply time, reports that got no reply within N days. Build a printable timeline plus a numbered exhibit list with original quotes; filter by label; export PDF/CSV.

## Demo sketch
Bundled 'WhatsApp chat with Mr. Brenner (landlord).txt', 1,180 lines from November 2025 to December 2026, mixing holiday greetings and parcel chatter with a leak saga. Choose dispute type 'Housing repair'. A progress bar works through the messages (pre-labelled for the demo, with a 'run live on 50 messages' button for the real model). Result: a vertical timeline with coloured dots and a header of hard numbers - '14 reports, 6 promises, 0 repairs, 41 days longest silence'. Click any entry to see the original bubble highlighted in context with its line number; toggle neutral wording / original wording; 'Print for tribunal' produces a clean two-page chronology with exhibit numbers. Second sample: a dated private work diary for an overtime case.

## Why local and small
Thousands of messages at one tiny call each is unthinkable privacy-wise in the cloud and trivial when calls are free and local; it can run overnight. The harness's verified citations make each row provable, so the chronology cannot contain an event that is not in the source. A tenants' union, legal-aid clinic or shelter can host the static page for nothing and honestly promise it never sees the messages.

## What exists already
Paid tools already turn message exports into court timelines and exhibit lists for people without a lawyer, mostly for custody cases and mostly by upload or as installed apps. Ours is a free web page that does it in the browser for a housing dispute, with a small local model labelling each message and code checking every date and number against the original line; we did not find that combination.

The closest existing things:
- CustodyComms: the closest overall. A paid desktop app for parents in custody cases that keeps messages on the computer by default, puts several kinds of messages on one timeline, scores them against keyword lists and exports numbered exhibits. It is for custody, not housing, is installed, and scores by keyword where this page asks a model for one label per message. (Details from a vendor listing, not verified.)
- TextTimeline: the same job as a paid cloud service for people without a lawyer and for family lawyers. Files are uploaded; WhatsApp is not among the listed inputs.
- ChatExhibit: a paid Mac app that turns a WhatsApp export into a numbered transcript on the device. No labels, no timeline, no model.

Sources and details: ../PRIOR-ART.md

## Build notes (these override the sketch where they differ)
- Build the sample chat in data.ts: about 60 hand-written messages that carry the leak story, plus seeded filler chit-chat, in WhatsApp export format, several hundred lines in all.
- Do not ship pre-made labels. The scripted brain labels a message from its own words (keywords and patterns) and writes the neutral sentence from it. A code prefilter skips obvious chit-chat before any model call, and the page says how many were skipped.
- For a real model offer "Run on the first 50 relevant messages" beside the full run, since the full run is a few hundred calls.
- A neutral sentence is checked by code: every number and date in it must be in the source message; if not, the entry shows the original words in quotes instead.
- The header numbers (reports, promises, repairs, longest silence after a report, median reply time) are counted by code from the labels and timestamps.
- Clicking an entry shows the original message in context with its line number. A print view gives a numbered exhibit list.
- Open with the bundled sample loaded and one obvious primary button, so a visitor sees the point in two clicks. Free input comes after.
- In the scripted engine a batch of calls returns at once. When `engine.kind === "scripted"`, pace a batch yourself (about 25 ms an item) so the visitor sees the work happen. Never add a delay for a real model.
- Show who produced what: violet for what the model wrote, green for what code checked or computed, amber for what code refused. Include the kit's CallLog.
- Sample data is fictional. Today is 2026-12-19; date the samples around it. Logic takes "today" as an argument; it never reads the clock itself.

## As built
Where the page differs from the sketch above:
- No promise of legal standing. The page and the print sheet call the result a timeline and "a dated summary to bring to an adviser". The button is "Print the timeline", not "Print for tribunal", and the sheet says it is not legal advice and that no court or lawyer has checked it. "Tribunal-ready" and "provable" above are the sketch's words, not claims the page makes.
- The one-sentence wordings are paraphrases. Code checks them for names (words with a capital letter), numbers, dates and an added "not"; it does not catch a "not" that went missing and cannot check meaning. The page and the print sheet say so, and say that the quoted original messages are the record. "Neutral" is what the model is asked for: code only refuses the judging words on a fixed list, and the page says that too.
- What code checks about a citation is that the cited lines exist and hold the message's text. That shows where an entry comes from. It does not show that the label or the sentence is right.
- Day and month: the page says how it read the dates ("Dates read as day/month/year"), says when that is a guess (no date in the file settles it, also when year-first dates stand beside them), and has a switch that reads the file again. In a chat only the dates that start a message count as evidence, not a date typed inside one.
- The header numbers are counted from the labels, and say so. Each one is a button that filters the timeline to the entries it counted.
- The messages the word filter skipped are listed, folded shut, under "1. The messages", each with its reason, before and after the run. A reason says what the filter saw ("only polite words", "with a small-talk word"), not what the message is.
- Context: the sketch's 3-message window is the message itself and up to two of the messages just before it, for the label only. A message the filter skipped is left out of that window, so a skipped message is put in no prompt. The call log names the context lines. A message over 480 characters is cut there for the model, and the page says how many are.
- A chat has two sides: the person the timeline is for, and everybody else. With more than two senders the page and the print sheet say that every other sender is read as the landlord (or employer).
- The print sheet says what it leaves out (skipped, labelled irrelevant, left without a label, not read) and says so when the run was not finished. It also says what counts as a reply. A bundled sample's sheet is marked as made up.
- The CSV file calls a sentence that passed "paraphrase by ..., word checks by code", and its column is "One-sentence wording", not "Neutral wording".
- The bundled chat has 336 lines (334 messages), not 1,180. It ships without labels; the scripted stand-in labels each message from its words.
- Only WhatsApp exports (Android and iPhone layouts) and dated diaries are read. Telegram and SMS exports are not.
- Export is a CSV file and the browser's print dialog ("Save as PDF" there). The page makes no PDF itself, and the print sheet is not held to two pages.
- "No reply within N days" uses a fixed N of 7.
- The print sheet names what wrote the sentences. With the scripted stand-in it says that no model was loaded. Nothing was run against a real model when this was built; the tests use the stand-in.
