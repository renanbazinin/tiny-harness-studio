import type { DemoMeta } from "../kit/meta.js";

export const meta: DemoMeta = {
  slug: "rota",
  title: "Rota From The Chat",
  tagline:
    "Paste the staff group chat and get a draft rota for next week: click a cell and every placed name shows the message it rests on, or says plainly that there is none.",
  audience: "business",
  icon: "CalendarDays",
  modelJob:
    "For one chat message: pick one of four labels, then fill a small form of up to four items (a day from a fixed list; morning, evening or all day; can, cannot or prefers). The form is asked in two wordings. For a shift that is short it also drafts a short ask to one person.",
  codeJob:
    'Takes author, date and line number from the export and turns a written date into a weekday. By its English word rules it refuses a form that names a day or a part of the day the message does not, keeps a form only when both wordings agree, and sets aside a form whose yes or no does not fit the refusing words its list finds in the message. Messages that its word list flags as vague or conditional, refused forms, and messages that name someone else go to a "needs your eye" pile. A solver then fills the week so that it satisfies a small set of blocking constraints read from the chat: nobody on a shift they have a "cannot" for (unless you record a later yes), and nobody on a shift they left off their list. Three rules are fixed in the page: nobody who did not reply unless you switch that on, at most two people a shift, at most five shifts each. Inside those it aims for an even spread of shifts, counts the most seats they allow, and lists the reasons behind each empty seat. A reading that is wrong in a way the word rules do not catch still reaches the rota, which is why it is a draft.',
  whyLocal:
    'A few small calls per message, every week, on a staff chat that mentions exams, health and family. No backend, no key, no account. When the model runs in the tab, nothing is uploaded; with the "your own server" engine, each message goes to that server. Each call is one message and one short form, a job sized for a small model. How well a given small model does it was not measured here.',
  newHere:
    "Close to MeetMate and TRACE-cs, research systems that pair a language model with a constraint solver and explain conflicts, and to scheduling apps that build a rota from availability typed into the app; what differs here is that a pasted group chat is read by a small local model, one message at a time, and each constraint read from it shows its source message. We found no tool that does that.",
  status: "works",
};
