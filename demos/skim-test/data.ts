/**
 * The bundled notices. All three are fictional: the clinic, the school, the building, the people,
 * the addresses and the phone number do not exist. They are dated around the demo's fixed "today".
 *
 * Each is written the way such notices usually are: friendly, wordy, and with the facts that
 * matter somewhere in the middle. The facts are the author's own question and answer pairs; a yes
 * or no fact carries the same fact asked the other way round.
 */
import type { Day, Fact, Notice } from "./logic.js";

/** The demo's fixed date. A date without a year means the next such day after this one. */
export const TODAY: Day = { y: 2026, m: 12, d: 19 };

export type Sample = {
  id: string;
  label: string;
  /** Who is about to send it, in a few words. */
  sender: string;
  notice: Notice;
  facts: Fact[];
};

export const SAMPLES: readonly Sample[] = [
  {
    id: "clinic",
    label: "Dental clinic is moving",
    sender: "An office manager, to 2,300 patients",
    notice: {
      subject: "Brightsmile Dental is moving",
      body: [
        "Dear patients,",
        "After eleven wonderful years at Mill Lane, we have some exciting news to share with all of our patients and their families.",
        "The practice has grown steadily, and our current rooms can no longer accommodate everybody comfortably. The new clinic has been under construction since 5 October and we cannot wait to open the doors. Our new address will be 14 Harbour Road, a short walk from Portmere station with step-free access throughout.",
        "Our last day at Mill Lane will be Friday 26 February. We will spend that weekend relocating the equipment, and we open at the new address on Monday 1 March.",
        "The new building gives us two additional treatment rooms, a dedicated waiting area for children and considerably more parking than before.",
        "A few of you have asked whether existing appointments need to be rebooked or will stay as booked. You do not need to rebook: every existing appointment stays as booked, with the same dentist and at the same time.",
        "If anything is unclear, please do not hesitate to contact reception. Our phone number is not changing: it is still 020 7946 0143.",
        "Warm regards,\nThe Brightsmile team",
      ].join("\n\n"),
    },
    facts: [
      { id: "open", question: "When does the clinic open at the new address?", answer: "Monday 1 March" },
      { id: "address", question: "What is the new address?", answer: "14 Harbour Road" },
      {
        id: "rebook",
        question: "Do patients need to rebook their appointments?",
        answer: "no",
        opposite: "Do existing appointments stay as booked?",
      },
      { id: "phone", question: "What is the phone number?", answer: "020 7946 0143" },
    ],
  },
  {
    id: "trip",
    label: "School trip letter",
    sender: "A class teacher, to 28 families",
    notice: {
      subject: "Year 4 visit to Hollowbrook Farm",
      body: [
        "Dear parents and carers,",
        "As part of this term's topic on food and farming, Year 4 have been learning where their meals come from, and the children have asked some wonderful questions in class.",
        "To bring the topic to life we have arranged a visit to Hollowbrook Farm on Thursday 21 January. The children will meet the animals, see the dairy at work and take part in a bread-making workshop.",
        "The coach leaves school at 8:45 and we expect to be back by 15:15, in time for the usual collection. Children should bring a packed lunch and a waterproof coat, as we will be outdoors for most of the day.",
        "We are asking for a voluntary contribution towards transport and the workshop. The trip costs £14.50 for each child and can be paid through the school payment app.",
        "Several parents have asked about clothing. Children do not need to wear school uniform: they can wear their own old clothes and sturdy shoes.",
        "Please complete the permission form below. The permission form is due on Friday 8 January, and unfortunately we cannot take children without one.",
        "Kind regards,\nMrs Okafor\nYear 4 class teacher",
      ].join("\n\n"),
    },
    facts: [
      { id: "form", question: "When is the permission form due?", answer: "Friday 8 January" },
      { id: "cost", question: "How much does the trip cost?", answer: "£14.50" },
      { id: "bring", question: "What should children bring?", answer: "a packed lunch" },
      {
        id: "uniform",
        question: "Do children need to wear school uniform?",
        answer: "no",
        opposite: "Can children wear their own clothes?",
      },
    ],
  },
  {
    id: "water",
    label: "Water shut-off notice",
    sender: "A building committee, to 46 flats",
    notice: {
      subject: "Planned maintenance at Ferncourt House",
      body: [
        "Dear residents,",
        "The management committee would like to thank everybody who attended the annual meeting in November and raised the long-standing problems with water pressure on the upper floors.",
        "Following the survey, the committee has appointed Castlegate Plumbing to replace the main valve in the basement. This is essential work and it cannot be done while the building supply is live.",
        "The water will be turned off on Tuesday 12 January while the work is carried out. Contractors will arrive at 8:00 to set up, and the water will go off at 9:00. We expect the water to be off for about 6 hours.",
        "We suggest filling a kettle and a few bottles the evening before. The heating is not affected: radiators will stay on all day.",
        "When the supply returns the water may look cloudy for a short while. This is harmless, and running the cold tap for a minute will clear it.",
        "Thank you for your patience.",
        "Ferncourt House management committee",
      ].join("\n\n"),
    },
    facts: [
      { id: "day", question: "When is the water off?", answer: "Tuesday 12 January" },
      { id: "start", question: "What time does the water go off?", answer: "9:00" },
      { id: "length", question: "How long is the water off?", answer: "6 hours" },
      {
        id: "heating",
        question: "Is the heating affected?",
        answer: "no",
        opposite: "Will the radiators stay on?",
      },
    ],
  },
];
