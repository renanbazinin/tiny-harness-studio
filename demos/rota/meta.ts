import type { DemoMeta } from "../kit/meta.js";

export const meta: DemoMeta = {
  slug: "rota",
  title: "Rota From The Chat",
  tagline:
    "Paste the staff group chat and get a fair weekly rota in which every cell traces back to the message that justifies it.",
  audience: "business",
  icon: "CalendarDays",
  modelJob:
    "For one chat message: say whether it is about availability, and fill a tiny form of up to three constraints (day from a fixed list, morning, evening or all day, and can, cannot or prefers).",
  codeJob:
    "Takes author and date from the export, checks every field against the fixed lists, sends vague or conditional replies to a \"needs your eye\" pile, and solves the week with hard rules (cannot), soft ones (prefers) and fairness. When a shift cannot be filled it names the messages that block it.",
  whyLocal:
    "One small call per message, every week, on a private staff chat that mentions exams, health and family. The model only parses; the solver guarantees the result, so a small model is enough.",
  newHere:
    "Scheduling tools make every person enter availability in the tool, and a chatbot asked to \"make the rota\" writes a confident table that quietly breaks constraints. Chat in, checked constraints, solver, and a source message behind every cell is new.",
  status: "works",
};
