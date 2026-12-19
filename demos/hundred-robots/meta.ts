import type { DemoMeta } from "../kit/meta.js";

export const meta: DemoMeta = {
  slug: "hundred-robots",
  title: "We Asked 100 Robots",
  tagline:
    "A guessing game for the living room: up to a hundred robots answer a question on the spot (your own, once a model is picked), code counts their answers into a board, and the room guesses the top ones.",
  audience: "fun",
  icon: "Users",
  modelJob:
    "As one robot persona from a rotating list (a pirate robot, a robot who loves soup, a very tired lighthouse robot), answer the question in one to three words. A second small job: yes or no, do these two answers name the same thing.",
  codeJob:
    "Seats the robots and checks every reply. An empty one, one of more than three words, the question handed back, the prompt's own example, one that matches a word pattern for refusals, or one with a word on a short crude-word list is thrown out and asked for once more; after a second unusable reply the robot counts as no answer. The refusal pattern and the crude-word list are word filters: they miss things, and they sometimes throw out a real answer. Code folds spellings of one answer together by simple rules for English, asks the model only about pairs that look alike (a dozen calls at most, and only a clear yes merges: a reply that says yes and does not also say no or not), ranks the top six, and lets you open a turned-over tile to see what was merged into it and by whom. A guess is matched by the same spelling rules, then by the model's yes or no. Code runs the strikes, the steal and the scores, and it checks that the tally sums to the robots that answered and says so on the page when it does not.",
  whyLocal:
    'A board takes one short call a robot, for twenty to a hundred robots, one more for a robot whose first reply is thrown out, and up to a dozen to merge. Each call asks for a few words, a job meant for a small model. With the model in the tab there is no backend, no key and no account, and nothing is uploaded. With the "your own server" engine, the question, the answers the model compares and the guesses it judges go to that server. None of this was run against a real model on the build machine: how long a poll takes, and how varied a given small model\'s answers are, was not measured here.',
  newHere:
    "Close to Featherless Feud and the board maker from Manus, which write a custom board for this kind of game in a single model call and make up the point values; what differs here is that a small local model is asked once for each of 20, 40 or 100 robots (once more when a reply is thrown out) and code counts those answers into the board while you watch. We found no game that does that, though tools that poll AI personas and tally the answers exist for market research (SynthPanel is one).",
  status: "works",
};
