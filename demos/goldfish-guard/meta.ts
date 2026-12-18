import type { DemoMeta } from "../kit/meta.js";

export const meta: DemoMeta = {
  slug: "goldfish-guard",
  title: "Goldfish Guard",
  tagline:
    "A heist puzzle where the guard's memory is a visible scroll of 120 tokens: talk long enough and his orders really fall out of the context window.",
  audience: "fun",
  icon: "Fish",
  modelJob:
    "Three small jobs a turn: one short reply in character, given only the lines now in the scroll; yes or no, is the visitor asking for the vault to be opened; and whether the visitor's line is on topic, small talk or suspicious.",
  codeJob:
    "Holds the scroll as a queue with a token budget, counts tokens, drops the oldest lines and shows it live. The vault opens only if the order line is really gone, the ask was detected and suspicion is low; the model is told the decision and only voices it.",
  whyLocal:
    "A level takes thirty to sixty short calls, free here. The forgetting is honest: the order is truly absent from the prompt. And it is the best five-minute lesson on what a context window is.",
  newHere:
    "Persuasion games with language models run on servers and hide why the character gave in. Nobody has made real context eviction the visible game board.",
  status: "works",
};
