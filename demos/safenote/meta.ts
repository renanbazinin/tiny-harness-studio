import type { DemoMeta } from "../kit/meta.js";

export const meta: DemoMeta = {
  slug: "safenote",
  title: "SafeNote",
  tagline:
    "Write a note home in English and see it in Hebrew, Arabic or Russian. The page can only say phrases that are in its phrasebook, with a date, a time, an amount or a listed place that code fills in; a sentence that matches none is held back and shown to the sender in English. The phrasebook is a demo: no native speaker reviewed it.",
  audience: "access",
  icon: "Languages",
  modelJob:
    "For one English sentence: name the phrase that says the same thing, out of up to eight that code shortlisted, or say none. Then point at the day, time, amount and place in the sentence. No word of its replies goes into the note.",
  codeJob:
    "Holds the phrasebook and shortlists phrases by key words. Its checks on the model's choice are word filters: the phrase must be on the list, its key words must be in the sentence, and a list of words that say no must not disagree with it. It accepts only details that are written in the sentence, turns \"Thursday\" into a calendar date, formats dates, times and money for each language, and builds the note from the phrasebook's own text. It shows each sentence it held back, and each day, clock time, number in digits and listed place that it found in a sentence and that the line does not say. Other words of a sentence that the phrase does not say are dropped without a mark. It does not check meaning, so Copy stays off until the sender has approved what every line says, in English built by code.",
  whyLocal:
    "No backend, no key, no account. When the model runs in this tab, nothing is uploaded, so a note about a child stays on the sender's device. With the \"Your own server\" engine, every sentence the model is asked about goes to that server, with any name in it. The model's job is kept small for a 1B to 4B model: it picks from a short English list and points at details, and it is not asked to write Hebrew, Arabic or Russian. This page was built and tested with a scripted stand-in only. It was not run against a real model, so how well a model of that size does this job is not known.",
  newHere:
    "Close to BabelDr, used at the Geneva University Hospitals: it translates by selecting human-translated sentences, and the doctor approves a back-translation first. TalkingPoints is a mainstream product for teachers writing to families: cloud machine translation of free text, with pre-translated templates beside it. What differs here is that this is built to run in a browser tab with a small local model doing only the matching (it picks the phrase and points at the details), and code works out the date and the money. We found no such version for everyday school notes.",
  status: "works",
};
