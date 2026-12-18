import type { DemoMeta } from "../kit/meta.js";

export const meta: DemoMeta = {
  slug: "skim-test",
  title: "Skim Test",
  tagline:
    "Unit tests for a notice: a deliberately weak, hurried reader looks for the facts that matter. If it cannot find them, neither will your customers.",
  audience: "business",
  icon: "ScanEye",
  modelJob:
    "Read a cut-down snippet of the notice (at most about 120 words) and answer one question in five words or fewer, or say \"not stated\".",
  codeJob:
    "Builds each reading condition (preview lines, first sentences, headings only, half the text, one paragraph alone), compares every answer with the author's own by exact date and number matching, and fills the fact-by-condition survival grid. The model's own claim of success is never used.",
  whyLocal:
    "One notice takes a few hundred readings, rerun after every rewrite: only sensible when a call costs nothing. And the weakness is the instrument: a 1B model shown two lines is an honest stand-in for a distracted reader, where a large model would guess the answer and hide the problem.",
  newHere:
    "Readability scores measure word length, and human test panels are slow and paid. Nothing ships pass or fail comprehension tests for an everyday notice, and nothing uses a weak model as the reader on purpose.",
  status: "works",
};
