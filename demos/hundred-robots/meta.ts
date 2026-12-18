import type { DemoMeta } from "../kit/meta.js";

export const meta: DemoMeta = {
  slug: "hundred-robots",
  title: "We Asked 100 Robots",
  tagline:
    "A survey game for the living room: a hundred tiny respondents answer your own question on the spot, code tallies the board, and the room guesses the top answers.",
  audience: "fun",
  icon: "Users",
  modelJob:
    "As one persona from a rotating list, answer the question in one to three words. A second small job: yes or no, do these two answers mean the same thing.",
  codeJob:
    "Sends out the calls with different personas, tidies the answers and merges the same ones, counts and ranks the top six, throws out blanks and over-long answers and polls again, and runs strikes, turns and team scores. The tally always sums to the number of robots.",
  whyLocal:
    "A board needs forty to a hundred independent answers per question: a hundred paid calls a round on an API, free here. The run-to-run disagreement of a small model is the survey. Questions about your own family stay in the room.",
  newHere:
    "Survey guessing games depend on questions surveyed in advance, so you can never play your own. A fresh survey for any question, run on the device while you watch, is new.",
  status: "works",
};
