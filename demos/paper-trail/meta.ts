import type { DemoMeta } from "../kit/meta.js";

export const meta: DemoMeta = {
  slug: "paper-trail",
  title: "The Paper Trail",
  tagline:
    "Turn a year of messages with your landlord into a dated, neutral chronology in which every entry is pinned to the exact original line.",
  audience: "personal",
  icon: "Milestone",
  modelJob:
    "For one message: pick a label from a short list for the dispute (reported a problem, promised action, refused or blamed, repair done, payment, pressure, irrelevant), and rewrite a relevant one as a single neutral sentence.",
  codeJob:
    "Parses the export (dates, senders, line numbers), checks that every entry points to a real line and that any number or date in the neutral sentence is in the source (otherwise it quotes the original), and counts exactly: reports, promises, repairs, the longest silence after a report.",
  whyLocal:
    "A thousand private messages at one small call each: unthinkable to upload, trivial when calls are free and local. A legal-aid clinic can host the page for nothing and honestly say it never sees the messages.",
  newHere:
    "People build these timelines by hand or pay a paralegal by the hour; evidence apps store messages but do not structure them. A cited chronology for a layperson, built on the device, is new.",
  status: "works",
};
