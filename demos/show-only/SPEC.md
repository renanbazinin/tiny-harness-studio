# Show Only What They Asked For

A bank-statement redactor: pick what the landlord, visa officer or mortgage broker actually needs to see (salary and rent), and it blacks out every other line - the pharmacy, the therapist, the dating app - while proving the balance still adds up.

## Who it is for
Renters applying for a flat, visa and mortgage applicants, freelancers asked for 'your last 3 months of statements', people filing for benefits or a divorce financial disclosure. Sample persona: Dana, 29, applying for an apartment where the agency wants three months of statements to prove income of at least 3x rent.

## The problem
Institutions ask for full statements to prove one or two facts, and you hand over your whole life: clinic visits, donations, gambling, late-night deliveries, who you send money to. Redacting 200+ lines by hand in a PDF editor takes an hour, people miss lines, and a statement whose balance no longer adds up looks tampered with. The one tool you cannot use for this is a cloud AI, because uploading the unredacted statement defeats the purpose.

## The model's job (tiny, per call)
For one transaction descriptor at a time (e.g. 'PAYPAL *BETTERHELP 4029357733'), pick one label from a fixed list of about 12: salary/income, rent/housing, utilities, groceries, health and pharmacy, therapy, donations/religion/politics, dating/adult, gambling, legal, transfers to people, other. Optionally output a clean merchant name. Nothing else.

## Code's job (exact)
Parse CSV/XLSX; classify each distinct descriptor once and cache it; classify twice and send disagreements or 'other' to a review tray, hiding unknowns by default (fail closed). Apply a purpose profile (e.g. rental application = show income and rent lines, mask the rest). Rebuild the document rather than drawing boxes over text, so masked content is not recoverable. Keep dates and running balance, and print a reconciliation proof: opening balance + visible lines + redacted lines = closing balance ('187 lines redacted, net -4,312.40, balance reconciles'). Compute the requested facts exactly with aggregate_table (average monthly net income, rent paid on time 3 of 3 months). Export redacted CSV or print-to-PDF.

## Demo sketch
Bundled 'Dana's statement, March-May' with 214 lines: payroll from NORTHWIND LOGISTICS, a rent standing order to HARBOR ST PROPERTIES, plus BetterHelp, a pharmacy, Tinder, a place-of-worship donation, Bet365 and transfers to 'Mom'. Pick a purpose chip: Rental application / Visa proof of funds / Mortgage pre-approval / Divorce disclosure (everything except health). Click Run: merchants get labelled one by one with a live counter ('63/97 merchants'). Then a split view: original on the left, redacted version with black bars on the right, a green 'balance reconciles' badge, and a summary card 'Average net income 3,480/month; rent 1,150 paid on the 1st, 3 of 3 months'. A 'how much to reveal' slider and a review tray with 4 uncertain lines. First version can use precomputed labels with a 'run live' toggle.

## Why local and small
A redaction tool that needs the unredacted original uploaded is self-defeating, so on-device is the only version that makes sense. The work is one tiny classification per unique merchant descriptor (roughly 80-150 per statement), which is free here. Because it is a static page, a tenants' union or consumer-rights NGO can host it at zero cost and truthfully say it never sees the data.

## What exists already
Black marker or PDF redaction (Adobe Acrobat Redact); open-banking income verification such as Plaid, which hands the full feed to a third party; cloud PII redactors that strip names rather than spending categories. None do purpose-based minimum disclosure with a reconciliation proof on the device.

## Build notes (these override the sketch where they differ)
- Generate the 214-line sample statement in data.ts with a seeded generator, so it is the same every time and the balance reconciles.
- Classify each distinct description once. Ask twice with two differently worded prompts; a disagreement, an off-list reply or "other" goes to the review tray and is hidden by default (fail closed).
- The redacted statement is rebuilt from data: a hidden line keeps its date and amount column blanked according to the purpose profile, and its text is replaced, not covered. Explain on the page what stays visible and why the proof still works.
- Reconciliation proof by code: opening balance + shown lines + hidden lines = closing balance, with the three sums printed.
- Requested facts (average monthly income, rent paid on time n of n months) are computed exactly; keyhole-harness exports aggregateTable if it fits, or compute in logic.ts.
- Export the redacted statement as CSV (a Blob download) and offer a print view.
- Open with the bundled sample loaded and one obvious primary button, so a visitor sees the point in two clicks. Free input comes after.
- In the scripted engine a batch of calls returns at once. When `engine.kind === "scripted"`, pace a batch yourself (about 25 ms an item) so the visitor sees the work happen. Never add a delay for a real model.
- Show who produced what: violet for what the model wrote, green for what code checked or computed, amber for what code refused. Include the kit's CallLog.
- Sample data is fictional. Today is 2026-12-19; date the samples around it. Logic takes "today" as an argument; it never reads the clock itself.
