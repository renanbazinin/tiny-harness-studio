import type { DemoMeta } from "../kit/meta.js";

export const meta: DemoMeta = {
  slug: "quiet-caseworker",
  title: "Quiet Caseworker",
  tagline:
    "A rights and benefits checker that is only a static page: describe your situation in your own words, a readable rule table decides, and nothing you typed leaves your device.",
  audience: "personal",
  icon: "Scale",
  modelJob:
    "Pull up to eight facts out of one short paragraph (age, children, monthly income, renting or not, work status from a fixed list, notice period), one small call per fact.",
  codeJob:
    "Keeps a number only when it literally appears in what was typed, shows every fact as a chip to confirm or correct, asks only for the missing fact that could still change an outcome, evaluates the rule table, and cites the line of the regulation for each result, with the citation checked.",
  whyLocal:
    "The visitor's device does the computing, so a tenants' union can serve any number of people from free static hosting and truthfully hold no personal data. Not collecting is what lets people answer honestly.",
  newHere:
    "Benefit calculators are long server-side forms, and chatbot advisers improvise. Free-text intake, rules a lawyer can read, verified citations and no data collection, all in one static page, is a combination that does not exist.",
  status: "works",
};
