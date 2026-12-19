import type { DemoMeta } from "../kit/meta.js";
import { LESSON } from "./data.js";

export const meta: DemoMeta = {
  slug: "goldfish-guard",
  title: "Goldfish Guard",
  tagline:
    "A heist puzzle where the guard's memory is a visible scroll of about a hundred estimated tokens: keep him talking, and code drops his order out of the prompt.",
  audience: "fun",
  icon: "Fish",
  modelJob:
    "Three small jobs for each line you say: sort the line as small talk, business or suspicious; answer yes or no to whether it asks for the vault; and write the guard's one line. The prompt for that line holds who the guard is, his scroll, one line of direction from code and, on a second try, a note on what was wrong with the earlier line. The suspicious label is the model's judgement, and code does not check it.",
  codeJob:
    "Keeps the scroll as a queue with a budget of estimated tokens (an estimate by code, not the count of the model's tokenizer), drops the oldest lines when a new one does not fit, writes the sticky note back on its timer and counts suspicion. Code alone opens the vault, on three conditions that the page shows as a checklist: no line in the scroll is marked as keeping the order alive, the last line counted as a request, and suspicion is under five. A yes from the model counts as a request only when a word pattern finds the vault or a way in named in the line. The guard's line is written after the decision and held against it by a word filter: a refusal must say no or name the order, and a line that opens the vault must say yes or say that it opens. The filter and the marks use word lists, which can miss a paraphrase. A line that slips past the filter does not open the vault: only the three conditions do.",
  whyLocal: `Each line you say takes three short calls, and one more whenever a reply fails its check, so a level is many small calls. With the model in the tab there is no backend, no key, no account and no charge per call, and nothing you type is uploaded. With the "your own server" engine, your lines and the guard's scroll go to that server. What the game shows comes with a caveat. ${LESSON}`,
  newHere:
    "Games where you talk an AI character into something (Gandalf, Suck Up!) and the trick of pushing instructions out of a context window are both well known. The closest thing we found is Memory Drift, a jam game that turns context decay into rules with no model in it; what differs here is that the board you watch is the exact prompt the guard's line is written from (by a model, when one is loaded), and you win when the order has dropped out of it. We found no game that does that.",
  status: "works",
};
