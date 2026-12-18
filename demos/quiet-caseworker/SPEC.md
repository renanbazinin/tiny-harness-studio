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
Benefits calculators such as entitledto, Turn2us and government screeners (long server-side forms); DoNotPay (cloud, improvising model); rules-as-code projects OpenFisca and Docassemble (need servers, no plain-language front end). None combines free-text intake, auditable rules and zero data collection in a static page. Honest limits: the model can attach a number to the wrong field, so confirmation chips are mandatory; old phones without WebGPU get the form fallback; output is screening, not legal advice.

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
