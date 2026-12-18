# Rota From The Chat

Paste the staff group chat and get a fair weekly rota in which every cell traces back to the message that justifies it.

## Who it is for
Noam, who runs a nine-person cafe. Every Thursday he asks the staff group who can work next week and gets 30 messy replies. Same shape: school carpool parents, food-bank volunteers, a youth football club.

## The problem
People will not fill in a form or a scheduling app; they answer in chat in their own words ('can't do Tue morning, exam', 'anything but Sunday', 'I can close Friday if Lior opens'). Noam spends an hour on paper, misses one constraint, and someone is angry. Asking a chatbot to 'make the rota' produces a confident table that silently breaks constraints.

## The model's job (tiny, per call)
Per message of about 40 words: label it availability / swap offer / chit-chat, then fill a tiny form of up to three constraints {day from a fixed list, morning/evening/all, can/cannot/prefers}. Separately, draft a two-sentence polite ask when a shift cannot be filled.

## Code's job (exact)
Parse the export format; take author and date from the export, never from the model. Validate every field against fixed lists; run two prompt variants and send disagreements, conditionals and vague replies to a 'needs your eye' pile with the original message. A constraint solver in the JS sandbox assigns 14 shifts with hard constraints (cannot), soft ones (prefers) and fairness rules (spread of hours, max shifts, no close-then-open). If infeasible, code finds the minimal conflicting set and names it. Each cell links to its source messages; editing a constraint re-solves instantly with no model call.

## Demo sketch
Bundled chat 'Cafe Luna staff': 32 messages from nine people, with jokes, one 'maybe Wednesday?' and one conditional. Click 'Read the chat': messages turn into constraint chips one by one, two land in 'Needs your eye'. Click 'Solve': the week grid fills, with a fairness bar per person. Click any cell to see the messages behind it. Toggle one chip and watch it re-solve. Friday close comes up unfillable: a conflict card quotes the two blocking messages and offers a drafted ask.

## Why local and small
One tiny call per message, repeated every week forever, on a private staff chat that mentions exams, health and family, with no account for a cafe to manage. The model only parses; a solver guarantees the result, so small-model quality is enough and a bigger model would add nothing the solver does not already guarantee.

## What exists already
Doodle, When2meet, When I Work, Deputy, Homebase: all require every person to enter availability in the tool. General chatbots will write a schedule but guarantee nothing. Nobody does chat export to verified constraints to solver with per-cell traceability. Honest limit: Hebrew or Arabic chats need the 4B model or a local Ollama model.

## Build notes (these override the sketch where they differ)
- The solver is plain TypeScript in logic.ts (no sandbox needed): 7 days, morning and evening shifts, two people a shift. Hard: "cannot". Soft: "prefers", an even spread of shifts, at most five shifts a person, no evening followed by the next morning. Backtracking with a cost; deterministic.
- When a shift cannot be filled, find a small set of constraints that blocks it and show the messages they came from, with a model-drafted two-sentence ask.
- Every constraint chip keeps its source message (author, time, line number from the export). Clicking a rota cell shows the messages behind it. Toggling a chip re-solves at once with no model call.
- Vague ("maybe Wednesday?") and conditional ("if Lior opens") messages go to "Needs your eye" with the original text; the visitor can turn one into a constraint by hand.
- Open with the bundled sample loaded and one obvious primary button, so a visitor sees the point in two clicks. Free input comes after.
- In the scripted engine a batch of calls returns at once. When `engine.kind === "scripted"`, pace a batch yourself (about 25 ms an item) so the visitor sees the work happen. Never add a delay for a real model.
- Show who produced what: violet for what the model wrote, green for what code checked or computed, amber for what code refused. Include the kit's CallLog.
- Sample data is fictional. Today is 2026-12-19; date the samples around it. Logic takes "today" as an argument; it never reads the clock itself.
