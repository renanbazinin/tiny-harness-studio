import type { DemoMeta } from "../kit/meta.js";

export const meta: DemoMeta = {
  slug: "show-only",
  title: "Show Only What They Asked For",
  tagline:
    "A redactor for a bank statement exported as CSV: choose what the reader asked for, hide every other line, and add a reconciliation check against the totals of the file, unless it would give a hidden amount away.",
  audience: "personal",
  icon: "EyeOff",
  modelJob:
    "For one transaction description at a time, pick one label from a fixed list of fifteen: income, rent, utilities, groceries, eating out, transport, shopping, health, therapy, donations, dating, gambling, legal, transfer or other. Each description is asked about twice, in two different wordings.",
  codeJob:
    "Asks the two questions once for each distinct description, not once for each line, and keeps the answers. A description too long to show the model whole (over 120 characters) is not asked about and stays hidden. Reads a reply with a word filter: it must name exactly one label of the list, and the description, when the model repeats it whole, is taken out first. Uses a label only when both readings agree and it fits the direction of the money; everything else stays hidden and goes to a review tray, where you can set the label yourself. Only lines labelled income or rent can go on show: the three purposes ask for nothing else. Two readings that agree can still both be wrong, so the page lists the lines the copy shows and exports nothing until you tick that you have read them. Builds the copy again from the data: a hidden line leaves no description, date or amount in it, only a count, and no line has a balance after it. Adds the reconciliation check: opening balance plus shown lines plus the hidden total equals the closing balance of the file. With exactly one line hidden, the totals and the check are left out, because they would give that line's amount away. The figures asked for (average income, rent paid on time) are computed in whole cents, and an average is rounded down.",
  whyLocal:
    "The statement is the thing you want to keep to yourself, so the labelling runs where the statement already is. With the model in this tab there is no backend, no key and no account, and nothing is uploaded. With the \"Your own server\" engine, each description is sent to that server to be labelled. The work is two short calls per distinct description, about two hundred for the sample.",
  newHere:
    "Close to redactors that upload nothing, such as LocalRedact and Cachera for iPhone, which mask account numbers or let you draw boxes by hand, and to cloud redactors such as Redactable, which need the statement uploaded. What differs here: lines are hidden by purpose in the page, and the copy carries an arithmetic check that the opening balance plus shown and hidden lines equal the closing balance. We found no tool that does both. The check shows that the copy is consistent with the file, not that it is authentic. A bank-connected income check such as Plaid Bank Income takes its figures from the bank itself, and this copy does not.",
  status: "works",
};
