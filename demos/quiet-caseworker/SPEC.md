# Quiet Caseworker

A rights-and-benefits checker that is only a static page: you describe your situation in your own words, auditable rules decide, and nothing you typed leaves your device.

## Who it is for
Published by a tenants' union, legal-aid clinic or small municipality that pays nothing per visitor and holds no personal data. Used by Amira, a single mother renting on a part-time wage who just received a rent-increase letter and is afraid to type her income into any website.

## The problem
People under-claim benefits and rights because eligibility forms are 40 fields of jargon and because they fear who sees the answers. Small organisations cannot afford per-conversation AI fees or the liability of collecting sensitive data, and they cannot let a chatbot improvise legal answers.

## The model's job (tiny, per call)
Extract up to eight fields from one short paragraph (age, children, monthly income, renting yes/no, employment status from a fixed list, notice period). Rewrite each rule outcome in plain language at a simple reading level, in the visitor's language.

## Code's job (exact)
Rules live in a plain table (benefit, condition such as income <= 7200 and children >= 1 and renting). Every extracted number must literally appear in what the visitor typed or it is discarded and asked for. Unit conversion is by code ('3 weeks' to 21 days). Fields show as editable confirmation chips. Code computes which missing field could still change any outcome and asks only that. Rules are evaluated deterministically, each result cites a line of the bundled regulation text and the citation is verified, and a letter is filled from a template. With no WebGPU the page falls back to a plain form using the same rules engine.

## Demo sketch
Fictional 'Riverbend Tenants' Desk' with 12 rules and a two-page bundled 'Riverbend Housing Ordinance'. A sample button fills Amira's paragraph: 'I'm 34, two kids, I work part time and make about 5,800 a month, we rent, and the landlord sent a letter that rent goes up in 3 weeks.' Chips appear (age 34, children 2, income 5,800, renting, notice 21 days), then one follow-up: 'How long have you lived there?'. Results: 'Rent increase notice invalid: 60 days required (Ordinance L41)', 'Child housing supplement: likely eligible, 5,800 <= 7,200 (L88)', 'Senior discount: not eligible'. Buttons: 'Draft my letter', 'Audit the rules' (shows the table) and an offline badge inviting an airplane-mode retry.

## Why local and small
The visitor's own device does the computing, so a broke organisation can serve unlimited people from free static hosting. Non-collection is the feature that makes people answer honestly, and it can be shown by working in airplane mode. The legal logic sits in a rules table a lawyer can read, so the model only needs to extract a few fields and simplify sentences, which small models do reliably.

## What exists already
Honest claim: free-text legal-aid intake with a language model has been piloted (Missouri, on Docassemble, in the cloud), and rules-as-code screeners have run entirely in the browser (18F's SNAP prototype, Publicodes). We did not find one page that combines free-text intake on the device, a readable rule table that does the comparing, a line check on every citation and no server. Ours is a screening demo with an invented ordinance, not legal advice.

Closest existing things:
- "Getting in the Door", the Missouri legal-aid housing intake pilot (Steenhuis and Westermann, arXiv 2410.03762): a free-text box inside a Docassemble interview, and a cloud model that applies each programme's intake rules itself.
- The 18F SNAP eligibility pre-screener prototype (2018) and Publicodes (France): rules as code that run fully in the browser and show their logic. Both are forms, with no free-text intake and no language model.
- Research that pairs a language model with deterministic eligibility rules (arXiv 2512.12109 on CalFresh, the Beeck Center's "AI-Powered Rules as Code"): large cloud models, not consumer tools, not in the browser.

Limits: the model can attach a number to the wrong field, so the confirmation chips are part of the design; a device without WebGPU gets the form only, and the model is a large download; a wrong screening result can cost someone a deadline, so a real version needs rules kept current by a legal aid office.

Sources and details: ../PRIOR-ART.md

## Build notes (these override the sketch where they differ)
- Everything is fictional and says so at the top: "Riverbend" is invented, and the result is a screening, not legal advice.
- The ordinance is a bundled text with numbered lines. Each rule in the table names its line; code checks that the line exists and contains the rule's key figure before a citation is shown. keyhole-harness exports checkCitations and ingestDocument; use them if they fit, or check in your own code.
- A number is kept only if it appears in what the visitor typed (after unit conversion by code: "3 weeks" is 21 days). Otherwise the fact is left empty and asked for.
- Fact chips are editable, and editing one re-runs the rules with no model call. That is also the form for a device with no model.
- "Audit the rules" shows the whole rule table and the ordinance lines. "Draft my letter" fills a template by code.
- Open with the bundled sample loaded and one obvious primary button, so a visitor sees the point in two clicks. Free input comes after.
- In the scripted engine a batch of calls returns at once. When `engine.kind === "scripted"`, pace a batch yourself (about 25 ms an item) so the visitor sees the work happen. Never add a delay for a real model.
- Show who produced what: violet for what the model wrote, green for what code checked or computed, amber for what code refused. Include the kit's CallLog.
- Sample data is fictional. Today is 2026-12-19; date the samples around it. Logic takes "today" as an argument; it never reads the clock itself.

## As built
Where the page differs from the sketch and the notes above:
- Results are information, not conclusions. The sketch's "Rent increase notice invalid", "likely eligible" and "not eligible" became sentences of the form "The ordinance asks for no fewer than 60 days' written notice before a rent increase starts (line 41). Your notice gives 21 days." When the conditions do not hold, code names the comparison that failed, with the visitor's figure first. It words that as the rule's condition ("This rule looks for: under 60 days (it cites line 41)"), not as what the ordinance line asks for: for a notice rule the two run opposite ways. The groups of results are named after the rules' conditions for the same reason.
- A banner at the top says that Riverbend and its ordinance are invented, that the ordinance's date (1 July 2026) and the page's "today" (19 December 2026) are made up and fixed, that this is a screening demo and not legal advice, and that a real version needs rules kept current by a legal aid office.
- "The citation is verified" means less than it sounds: code checks that the cited line is found in the bundled text and holds the rule's figures. The page labels it "line found and holds the figure". Nothing checks that a rule reads its line correctly.
- Close to the line: when an amount of money is within 5% of the figure that decides a rule, the result is filed as "Close to the line: check the exact figure" in place of a yes or a no. A missing fact is asked for when it decides whether a close amount matters.
- Income and rent are monthly. The period of an amount is read with a short list of period words (hour, day, week, fortnight, month, quarter, year). An amount with a listed word other than a monthly one next to it is refused, not converted. An amount with no listed word next to it is counted as monthly, and the chip says that code found no period word. A number with a period word next to it is never kept as an age or a count of children. That is a word list: "400 each Friday" is counted as monthly and flagged.
- The letter is a draft that states facts, names the ordinance line it looks at and asks questions. It is worded to claim no right. Code runs a word list over the finished text and withholds a draft that holds a claiming word or asks nothing. A caution above it says to check with a tenant advice service before sending, and the same warning is the first line of the copied text. The second line says that the dates in the draft are counted from the demo's fixed day, and a point that rests on an amount close to the line carries a mark in the text. The word list matches whole words only, so it also holds other forms of its words ("requires", "obliged").
- The model reads the facts with one small call per fact (eight calls, and one more for each reply code refuses), not one extraction call. The notice is asked for as what the notice gives, the same question the form asks, and the chip names it "days, from getting the notice to the new rent".
- Plain-words rewrites are in English only, one per ordinance line whose conditions the facts meet. The check compares numbers and units of time and runs two word lists (legal words, and "you", so that a rewrite does not address the visitor). It does not check meaning, and the page says so: a rewrite that keeps every number and turns the sense round passes, and so does one that draws a conclusion without "you". The tests pin both.
- The "offline badge" is a line under the text field. With the "your own server" engine it says that the text goes to that server. With the scripted stand-in or a model in the tab it says that nothing typed is uploaded: that rests on this folder holding no network call and no storage, which a test checks.
- The work situation is one of six fixed labels. Someone who fits none of them (a carer, someone unable to work) can only skip the question, and the rules that read it stay open. The form has no "none of these".
- The page does not tell pay before tax from pay after tax. The income chip and the question say "before tax"; nothing checks it.
- With no WebGPU the page does not switch to anything by itself. The form (the fact chips and "Answer questions instead") needs no model, and on this demo page the scripted stand-in is also there.
- The problem statement above ("40 fields of jargon", people under-claiming out of fear) is the sketch's premise and carries no source. The page repeats none of it.
- Only the scripted stand-in has been run on this page. No real model was run during the build, so the sentence above that small models do these jobs reliably is an expectation, not a measurement.
