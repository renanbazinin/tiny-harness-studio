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
Private in-browser redactors exist (they mask account numbers or let you draw boxes by hand), cloud AI redactors exist, and bank-connected income checks exist. We did not find a tool that hides statement lines by purpose on the device and prints an arithmetic check that shown plus hidden lines equal the closing balance. That check shows that the redacted copy is internally consistent, not that it is authentic.

Closest existing things:
- Private in-browser and offline redactors (wildandfreetools PDF redactor, LocalRedact, RemoveMyID, StatementDecoder redactor, Cachera for iPhone): nothing uploaded, but they mask identifier patterns or leave the boxes to be drawn by hand. None picks lines by purpose, none uses a language model, none checks that the balance still reconciles.
- Cloud AI redactors (Pixa, Redactable): the model chooses what to hide, but the unredacted statement has to be uploaded.
- Bank-connected income verification (Plaid Bank Income): the reader need not see the whole statement, but the aggregator does. Its result is verified at the source, which ours is not.

Sources and details: ../PRIOR-ART.md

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

## As built
Where the page differs from the text above:
- The arithmetic is called a reconciliation check, not a proof. It shows that the copy adds up to the totals of the file that was loaded, not that the file came from a bank. The copy and its exported forms carry the banner "Redacted copy made by the account holder. Not a bank original.", and the page says the copy is for a reader who has agreed to take a redacted copy.
- Three purposes only: rental application, proof of rent paid, income only. Visa, mortgage and divorce are not offered: a reader who is owed the whole statement should not get a redacted one. The purpose alone decides which labels go on show, so a copy shows income lines, rent lines or both. There is no free list of labels to put on show.
- No running balance on the copy, and no date or amount for a hidden line. A run of hidden lines is one marker, "N lines hidden". The copy gives one hidden total for all hidden lines together. With exactly one line hidden it gives no hidden total, no opening or closing balance and no reconciliation check, because each of them would give that line's amount away. The "how much to reveal" slider is gone for the same reason.
- The copy prints a period only when the statement states one, as the bundled sample does. A CSV that was loaded states none: its earliest and latest dates are dates of lines, and either line can be a hidden one, so its copy prints no period.
- The copy is headed "Lines from a statement of account", not "Statement of account".
- A confirm step before export: the page lists the lines the copy shows, and Download and Print stay off until "I have read what this copy shows" is ticked for that very copy. Any change to what the copy shows clears the tick.
- Input is CSV only (pasted or chosen as a file). XLSX and PDF are not read. Export is CSV or the browser's print dialog.
- Fifteen labels, not twelve, and no clean merchant name. Each label call may write up to 24 tokens.
- The sample has 97 distinct descriptions. The facts are computed in logic.ts, not with aggregate_table. "3 times the rent" is an example rule of the page's own, and the page says so.
- The direction of money is read from the sign of the amount. A file whose amounts all have the same sign gets a note that says so.
- No precomputed labels and no "run live" toggle: without a model, hand-written rules stand in for it and the page says so. Nothing here was run against a real model when it was built.
- With a model in the tab nothing is uploaded. With the "Your own server" engine, each description is sent to that server to be labelled.
