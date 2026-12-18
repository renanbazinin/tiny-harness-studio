import type { DemoMeta } from "../kit/meta.js";

export const meta: DemoMeta = {
  slug: "show-only",
  title: "Show Only What They Asked For",
  tagline:
    "A bank statement redactor: pick what the landlord actually needs to see, black out every other line, and prove the balance still adds up.",
  audience: "personal",
  icon: "EyeOff",
  modelJob:
    "For one transaction description at a time, pick one label from a fixed list of about twelve (income, rent, utilities, groceries, health, therapy, donations, dating, gambling, transfers to people, other).",
  codeJob:
    "Labels each distinct description once, hides anything uncertain by default, rebuilds the statement so hidden text is gone rather than covered, and prints the proof: opening balance plus shown lines plus hidden lines equals closing balance. The facts asked for (average income, rent paid on time) are computed exactly.",
  whyLocal:
    "A redaction tool that needs the unredacted statement uploaded defeats itself, so the device is the only place this can run. The work is one small classification per merchant, about a hundred per statement, which is free here.",
  newHere:
    "Today it is a black marker, a PDF editor, or handing a third party the whole account feed. Minimum disclosure by purpose, with a proof that the redacted statement still reconciles, done on the device, is new.",
  status: "works",
};
