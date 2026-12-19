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
Scheduling apps build rotas from availability typed into the app, and research systems already pair a language model with a constraint solver and explain conflicts. We found no tool that reads a pasted group chat on the device, turns each message into checked constraints, solves the week, and shows the source message behind each constraint. "We found none" means our searches found none, not that none exists.

The closest existing things:
- MeetMate (Microsoft Research, arXiv 2312.06908): a language model turns what people say about their preferences into constraints and a constraint solver produces the schedule. It schedules meetings, not shifts, uses a cloud model, and does not read a group chat export.
- TRACE-cs (arXiv 2409.03671): a language-model parser in front of a symbolic course scheduler that gives minimal explanations of why something cannot be scheduled. It covers the "solver plus named conflict" half of this idea.
- Commercial schedulers with automatic scheduling (When I Work, Homebase, Deputy, Rippling, Workforce.com Rota Agent): the same outcome from availability entered in the app, in the cloud and paid. None reads free-text chat or shows a source message per shift.

Sources and details: ../PRIOR-ART.md

## Build notes (these override the sketch where they differ)
- The solver is plain TypeScript in logic.ts (no sandbox needed): 7 days, morning and evening shifts, two people a shift. Hard: "cannot". Soft: "prefers", an even spread of shifts, at most five shifts a person, no evening followed by the next morning. Backtracking with a cost; deterministic.
- When a shift cannot be filled, find a small set of constraints that blocks it and show the messages they came from, with a model-drafted two-sentence ask.
- Every constraint chip keeps its source message (author, time, line number from the export). Clicking a rota cell shows the messages behind it. Toggling a chip re-solves at once with no model call.
- Vague ("maybe Wednesday?") and conditional ("if Lior opens") messages go to "Needs your eye" with the original text; the visitor can turn one into a constraint by hand.
- Open with the bundled sample loaded and one obvious primary button, so a visitor sees the point in two clicks. Free input comes after.
- In the scripted engine a batch of calls returns at once. When `engine.kind === "scripted"`, pace a batch yourself (about 25 ms an item) so the visitor sees the work happen. Never add a delay for a real model.
- Show who produced what: violet for what the model wrote, green for what code checked or computed, amber for what code refused. Include the kit's CallLog.
- Sample data is fictional. Today is 2026-12-19; date the samples around it. Logic takes "today" as an argument; it never reads the clock itself.

## As built (where the page differs from the text above)
- Wording: the page says "even spread of shifts", not "fair", and says once that it knows nothing about rest-time or working-hours law.
- Output: the page calls the result a week that satisfies a small set of blocking constraints read from the chat, a draft to check. It does not call it complete or optimal.
- The model's labels are four (availability, conditional, unsure, chit-chat), not three, and the form holds up to four items, not three.
- In the scripted run of the cafe chat, four messages land in "Needs your eye", not two.
- No reply: a person who wrote in the chat, but nothing about shifts, is marked "no reply" and gets no shift. The switch "Also schedule people who did not reply" turns that on, and such a cell then reads "no objection found in the chat". Who counts as "no reply" is decided by a list of English words. A group member who wrote nothing at all is not in the export's messages and cannot be scheduled.
- A third sample, "Club tuck shop helpers", shows this: two of its ten people did not reply, two seats stay empty by default, and the page lists each empty seat with the reasons. With the switch on, every seat is filled.
- Empty seats: code does not search for a minimal conflicting set. A max-flow pass counts the most seats the constraints allow, and for each short shift the page lists how many people have a "cannot" for it (with their messages), did not list it, did not reply, or are at the limit of five shifts.
- Search: bounded at 15,000 steps. When it stops there, the page says the week is the best found in the time allowed, not proved best. This happens on the food bank sample.
- Language: code's word rules (day names, hedges, conditions, refusals) are English only. A chat in another language mostly lands in "Needs your eye", and a message the model labels chit-chat is then not caught by code. The earlier note about Hebrew or Arabic chats needing a larger model does not describe the page.
- Where the chat goes: nowhere when the model runs in the tab. With the "Your own server" engine, each message is sent to that server.
- Nothing was run against a real model on the build machine. The bundled run uses the scripted stand-in, which is hand-written word rules.
- The page does not say that the solver makes small-model quality enough. A reading that is wrong in a way the word rules do not catch still reaches the rota. The page calls the week a draft and says that a message may have been read wrongly.
- Limits: two people a shift and at most five shifts a person are fixed in the page, and five shifts is a hard rule, not a soft one. What the form has no field for is not used, for example how many shifts someone wants or exact hours.
- A long export: only the last 80 messages are read. A person whose only messages are older shows as "no reply".
- A message labelled chit-chat is listed for the visitor when code's wider word list finds a day, a date, a part of the day, whole-week wording or an absence word in it. A message with none of those words is not listed.
- After solving, the page says how many messages are unread or still wait in "Needs your eye", and that they are not counted yet. A placed name whose author has a waiting message carries a note.
- A yes recorded for one asked-for shift opens that shift only. The person is listed as "only a yes you recorded", and the no-reply switch does not widen it.
- The check after solving also counts again the most seats the constraints allow, and reports a week that fills fewer.
- In the week grid a name with no message behind it has a dashed outline, and a tooltip and a screen-reader label that read "no objection found in the chat".
- Export parsing: a system notice whose colon sits inside a quoted group name is skipped, not taken for a person. In plain lines, whatever stands before the first colon of a line is taken as a name, so a line such as "PS: thanks" adds a person called PS, who shows as "no reply".
