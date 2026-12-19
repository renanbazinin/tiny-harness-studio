import type { DemoMeta } from "../kit/meta.js";

export const meta: DemoMeta = {
  slug: "paper-trail",
  title: "The Paper Trail",
  tagline:
    "Turn a year of messages with your landlord into a dated timeline to bring to an adviser, in which every entry cites the line of the file it comes from.",
  audience: "personal",
  icon: "Milestone",
  modelJob:
    "For one message at a time: pick one label from the short list its sender can have (reported a problem, promised action, refused or blamed, repair done, payment, pressure, irrelevant), then rewrite a relevant message as one plain sentence in the third person. That sentence is a paraphrase, not the record.",
  codeJob:
    "Reads the export (dates, senders, line numbers), says whether it read the dates day first or month first and lets you switch, and skips chit-chat with a word filter before any model call; each skipped message stays listed with its reason and is put in no prompt. Checks each reply: the label must be on the list for that sender; the sentence must start with the writer's role, may hold no number and no word with a capital letter that the message lacks, may say “not” only when the message has a negative word of its own, and must take at least half of its main words from the message (asked once more, then the original is quoted instead). Cites every entry to its lines and counts from the labels and the timestamps: reports, promises, repairs, the longest silence after a report. Code cannot check what a sentence means, and one wrong label changes a count, so each entry opens onto its original lines.",
  whyLocal:
    "A chat like this can hold health details, children's names and other people's words. The page has no backend, no key and no account, and when the model runs in the tab nothing is uploaded. With the “your own server” engine, each message the model reads goes to that server; a message the word filter skipped does not. The bundled chat takes about 200 small calls, and there is no charge per call.",
  newHere:
    "Close to TextTimeline, Textimony, CustodyComms and ChatExhibit: paid tools that already turn message exports into court timelines and exhibit lists for people without a lawyer, mostly for custody cases and mostly by upload or as installed apps. What differs here is the combination, which we did not find elsewhere: a free web page that runs in the browser, for a housing dispute, where a small local model labels one message at a time and code checks the numbers, weekdays and months in its sentence against the original message.",
  status: "works",
};
