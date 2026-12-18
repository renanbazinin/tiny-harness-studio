import type { DemoMeta } from "../kit/meta.js";

export const meta: DemoMeta = {
  slug: "say-it-for-me",
  title: "Say It For Me",
  tagline:
    "A few tapped words become a full spoken sentence, for people who know what they want to say and cannot assemble it. Code guarantees nothing is put in their mouth.",
  audience: "access",
  icon: "Speech",
  modelJob:
    "Turn three to six content words and an intent (tell, ask, want) into three short, different candidate sentences.",
  codeJob:
    "Checks that every tapped word is in each candidate, refuses any candidate with a name, number, time or negation the person did not enter and asks again, applies the NOT switch itself, and speaks the chosen sentence with the browser's own voice.",
  whyLocal:
    "A communication aid has to work every time, offline, and what passes through it is the most private stream there is: every sentence a person says. Local and free removes the cost and the privacy problem together.",
  newHere:
    "Communication apps cost hundreds and are built around symbol grids; the research systems that expand keywords use large models on a server. A free, offline sentence builder with a code check against invented content is new.",
  status: "works",
};
