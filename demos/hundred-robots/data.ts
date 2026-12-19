/**
 * The bundled samples: five questions and the rotating list of robot personas. All of it is made
 * up. No answers are stored here: every board is tallied from what the robots say when asked.
 *
 * `tries` are guesses a visitor can send with one click. They are chosen to show the matching at
 * work (a plain hit, a typo, another word for the same thing, a miss) and are never read by the
 * scripted brain.
 */
import type { Persona, Question, RobotCount } from "./logic.js";

export const QUESTIONS: readonly Question[] = [
  {
    id: "backpack",
    text: "Name something you find at the bottom of a backpack.",
    own: false,
    tries: ["crumbs", "a recipt", "money", "a sandwich"],
  },
  {
    id: "cat",
    text: "Name something a cat knocks off the table.",
    own: false,
    tries: ["a glass", "mobile", "spectacles", "the dog"],
  },
  {
    id: "trip",
    text: "Name something you forget to pack for a winter trip.",
    own: false,
    tries: ["gloves", "tooth brush", "charging cable", "skis"],
  },
  {
    id: "late",
    text: "Name a reason someone is late for work.",
    own: false,
    tries: ["traffic", "woke up late", "the alarm", "aliens"],
  },
  {
    id: "fridge",
    text: "Name something that has been in the fridge too long.",
    own: false,
    tries: ["milk", "yoghurt", "leftover food", "ice cream"],
  },
];

/** The question the page opens with. */
export const SAMPLE_QUESTION = QUESTIONS[0]!;

/**
 * Each robot answers as one of these, in turn. They are hats for one small model, and whimsical on
 * purpose: a job for a robot, a mood, a hobby, a made-up creature to look after. None names a
 * nationality, an ethnicity, a religion, a gender, an age group, a class or a political leaning,
 * and none should: a persona of that kind asks a small model for a stereotype.
 */
export const PERSONAS: readonly Persona[] = [
  { id: "pirate", label: "a pirate robot", short: "pirate robot" },
  { id: "firstaid", label: "a first-aid robot", short: "first-aid robot" },
  { id: "toy", label: "a toy robot", short: "toy robot" },
  { id: "knitter", label: "a robot who knits", short: "knitting robot" },
  { id: "taxi", label: "a taxi-driving robot", short: "taxi robot" },
  { id: "soup", label: "a robot who loves soup", short: "soup-loving robot" },
  { id: "library", label: "a library robot", short: "library robot" },
  { id: "bored", label: "a very bored robot", short: "bored robot" },
  { id: "farm", label: "a farm robot", short: "farm robot" },
  { id: "lighthouse", label: "a very tired lighthouse robot", short: "tired lighthouse robot" },
  { id: "runner", label: "a robot who runs marathons", short: "marathon robot" },
  { id: "classroom", label: "a classroom robot", short: "classroom robot" },
  { id: "plumber", label: "a plumber robot", short: "plumber robot" },
  { id: "poet", label: "a robot who writes poems", short: "poet robot" },
  { id: "coach", label: "a robot who coaches football", short: "coach robot" },
  { id: "accountant", label: "an accountant robot", short: "accountant robot" },
  { id: "dragon", label: "a robot minding a baby dragon", short: "dragon-minding robot" },
  { id: "exam", label: "a robot before a big exam", short: "exam robot" },
  { id: "sailor", label: "a sailor robot", short: "sailor robot" },
  { id: "dj", label: "a wedding DJ robot", short: "DJ robot" },
];

export function personaOf(id: string): Persona {
  return PERSONAS.find((persona) => persona.id === id) ?? { id, label: "a robot", short: "robot" };
}

/** A hundred is instant for the scripted stand-in. A real model starts at forty: it takes a while. */
export const SCRIPTED_COUNT: RobotCount = 100;
export const MODEL_COUNT: RobotCount = 40;

export const TEAM_NAMES: readonly [string, string] = ["Team one", "Team two"];

/** The optional guess clock, in seconds. */
export const CLOCK_SECONDS = 30;
