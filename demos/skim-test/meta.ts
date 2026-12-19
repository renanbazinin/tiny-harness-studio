import type { DemoMeta } from "../kit/meta.js";

export const meta: DemoMeta = {
  slug: "skim-test",
  title: "Skim Test",
  tagline:
    "A smoke test for a notice before you send it: a deliberately weak, hurried machine reader looks for each fact that must land, and code marks it found or missed.",
  audience: "business",
  icon: "ScanEye",
  modelJob:
    "Read a cut-down piece of the notice (at most 120 words) and answer one question in five words or fewer, with yes or no, or with \"not stated\". For the rewrite, write one short sentence for each fact that has a value. With no model loaded, a keyword matcher stands in for the model, and a fixed sentence pattern writes the rewrite lines.",
  codeJob:
    "Cuts the six views out of the notice (preview, first sentences, headings and bold, first half, one paragraph alone, long words masked). Compares every answer with the author's own as a day, a time, a number or word by word. Refuses a reply that is not a short answer, or a yes or no reply that says both or neither, asks once more, then counts it as \"no clear answer\". Asks each yes or no both ways round and once on a blank text, so a reader that always says yes, or that gives the author's answers with nothing to read, gets no pass for that fact. Counts the grid and the score from those verdicts; the model's own claim of success is not used. In the rewrite, refuses a line that lost or changed its answer, set the answers out of order, added a date, time or number of its own, used a capitalised word after its first that is in neither the notice nor the facts, or added or dropped a \"not\". Those are word filters, and they know English words only: code does not judge the rest of a line's wording. Yes or no sentences are moved by code, whole and word for word.",
  whyLocal:
    "A run of the bundled dental notice is 42 small model calls, more when a reply is refused, and every edit or rewrite means another run. With the model in the browser tab no call is billed: there is no backend, no key and no account, so you can run it again after each edit. A notice that is not out yet is not uploaded. With the \"your own server\" engine, the text goes to that server. A reading shows the model at most 120 words of the notice and asks for a few words back: a job kept small on purpose.",
  newHere:
    "Close to Grammarly's reader's-attention heat map and to AI personas that read a draft as a hurried reader (ContactMonkey Audience Preview, the open-source first-reader skill); what differs here is a pass or fail grid of the author's own must-land facts, with the reading conditions cut by code, the answers given by a small model on the device and graded by code. We found no tool that does this. The grid has not been compared with real readers.",
  status: "works",
};
