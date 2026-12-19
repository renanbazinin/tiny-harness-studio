import type { DemoMeta } from "../kit/meta.js";

export const meta: DemoMeta = {
  slug: "quiet-caseworker",
  title: "Quiet Caseworker",
  tagline:
    "A housing screening demo for an invented city, not legal advice: you describe your situation in your own words, and a rule table you can read sets your facts beside the lines of a made-up ordinance.",
  audience: "personal",
  icon: "Scale",
  modelJob:
    "Reads up to eight facts out of one short paragraph, one small call per fact and one more when code refuses the reply: age, children, income, rent, renting or not, work status from a fixed list, notice period, time in the home. Then rewrites one ordinance line in plain words for each rule whose conditions the facts meet. This page was built and tested with the scripted stand-in only, so how well a real small model does these two jobs is not measured here.",
  codeJob:
    "Keeps a number only when it is written in what was typed, and never lets one written number serve two facts. It can still file a written number under the wrong fact, which is why every fact is a chip to confirm or correct. Does not round a decimal or turn an hourly, weekly or yearly amount into a monthly one: \"1.5 years\" and \"400 a week\" are refused, and the fact is left for you to fill in. Converts a length of time itself (\"3 weeks\" is 21 days), and says so when it rounds a tenancy down to whole months. Reads the period of an amount with a short list of period words: an amount with no such word next to it is counted as monthly, and its chip says so. Asks only for a missing fact that could still change a result. Compares the facts with the rule table and words each result as information: what the ordinance line gives, then your figure. Shows a result only when its cited line is found in the bundled text and holds the rule's figures, which is a check of the line, not of the law. Shows \"close to the line\" in place of a yes or no when an amount of money is within 5% of the figure that decides a rule. Compares the numbers and units in the model's rewrite with the ordinance line and runs two word lists over it (legal words, and \"you\"), but does not check its meaning. Fills the draft letter from a template and runs a word list over it for words that claim a right.",
  whyLocal:
    "No backend, no key and no account: the page is static files, so a tenants' union could host it without paying per visitor and without receiving what visitors type. With the model in the tab, nothing typed is uploaded. With the \"your own server\" engine, the text goes to that server. The cost is on the visitor's side: the model is a large download and needs WebGPU. On a device without WebGPU the model does not run in the tab, and what is left there is the form: the same questions and rule table, with no model.",
  newHere:
    "Close to the Missouri legal-aid intake pilot, where people describe a housing problem in free text and a cloud model applies the intake rules, and to rules-as-code screeners that run in the browser as forms, such as 18F's SNAP prototype and Publicodes. What differs here is the combination: free text read on the device, a rule table in code that does the comparing, and a line check on every citation, with no backend. We found no page that combines these. This one uses an invented ordinance and is a screening demo, not legal advice.",
  status: "works",
};
