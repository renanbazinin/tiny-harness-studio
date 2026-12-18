import type { DemoMeta } from "../kit/meta.js";

export const meta: DemoMeta = {
  slug: "safenote",
  title: "SafeNote",
  tagline:
    "Translation by selection, not generation: the model only matches each sentence to a verified phrase, so the note comes out right in languages the model cannot write.",
  audience: "access",
  icon: "Languages",
  modelJob:
    "For one English sentence: choose the best match among about eight candidate phrases, or say none, then pull out the slot values (amount, day, time, place).",
  codeJob:
    "Holds the phrasebook of translated templates, narrows the candidates by keyword, turns \"Thursday\" into a real date and formats dates and money for the target language, assembles the note, shows the sender exactly what will be said, and marks any sentence without a safe match as not sent.",
  whyLocal:
    "Small local models are weak in Hebrew, Arabic and many other languages, and notes about children should not go to a cloud translator. Because the model never writes a word of the target language, its weakness stops mattering.",
  newHere:
    "Message translation in school and clinic apps is free-form machine translation with no guarantee. A note that can only say verified phrases, with dates and amounts checked by code, is new, and it works in languages no small model handles.",
  status: "works",
};
