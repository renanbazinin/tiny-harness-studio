# The Paper Trail

Turn a 1,000-line WhatsApp export with your landlord (or your private notes about a boss, or messages with an ex) into a dated, neutral, tribunal-ready chronology in which every entry is pinned to the exact original line.

## Who it is for
A tenant in a mould or leak dispute, an employee documenting bullying or unpaid overtime, a co-parent documenting missed pickups, a family fighting a care home. Sample persona: Leila, a tenant with 14 months of messages to her landlord about a leaking ceiling and a rent-tribunal hearing in three weeks.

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
Hand-built spreadsheets and paralegals; evidence lockers for abuse survivors such as DocuSAFE and Bright Sky, which store but do not structure; OurFamilyWizard, which only records if both sides use the app; e-discovery platforms for law firms. Nothing builds a cited chronology for a layperson on the device.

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
