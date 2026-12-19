/**
 * The bundled sample notes. Everything in them is fictional: the school, the clinic, the names.
 * The phrasebook itself (the translated phrases, places and replies) is in phrasebook.ts.
 */

/** The demo's "today": a Saturday. The samples' days are counted from it. */
export const SAMPLE_TODAY = "2026-12-19";

export type Sample = {
  id: string;
  label: string;
  /** Who writes it, in a few words. */
  from: string;
  text: string;
};

export const SAMPLES: readonly Sample[] = [
  {
    id: "trip",
    label: "School trip",
    from: "A class teacher, to every family in the class",
    text: "Field trip to the Science Museum this Thursday. Please send $8 and the signed slip by Tuesday. Pack a lunch, no nuts. Amina was a bit of a clown today.",
  },
  {
    id: "clinic",
    label: "Clinic appointment",
    from: "A clinic's front desk, to one family",
    text: "Hello. Your appointment is on Monday at 3 pm at the health clinic. Please bring your ID card. No food for 8 hours before the blood test. Dr. Levi thinks it is probably nothing serious.",
  },
  {
    id: "traps",
    label: "Sentences with traps",
    from: "Sentences where one small word changes the meaning",
    text: "No school on Thursday and Friday. Do not send money this week. Nuts are fine this time. Pick up at 3. Please send $8.50 by tomorrow.",
  },
];

export const FIRST_SAMPLE: Sample = SAMPLES[0]!;
