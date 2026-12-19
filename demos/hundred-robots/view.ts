/**
 * What the page keeps about one poll, and the pure steps that update it. No React, no DOM: the
 * page holds two of these (the question on screen and the one polled ahead) and the tests drive
 * them the same way.
 */
import type { EngineKind } from "../kit/index.js";
import {
  REFUSAL_LABEL,
  answersOf,
  pollSeed,
  printable,
  seatRobots,
  tally,
  type Bucket,
  type MergeNote,
  type Persona,
  type Question,
  type Robot,
  type RobotCount,
  type Tile,
} from "./logic.js";
import type { CallReport } from "./run.js";

/** One line of the floor's ticker. */
export type FeedItem = {
  id: number;
  robot: number;
  persona: string;
  tone: "counted" | "thrown" | "dropped";
  /**
   * What the robot wrote: the counted answer once tidied, the raw reply when thrown out. A reply
   * thrown out for a crude word is not kept here: the line says so in its place.
   */
  text: string;
  /** What code did with it. */
  note: string;
};

export const FEED_LIMIT = 7;

export type PollView = {
  id: number;
  question: Question;
  count: RobotCount;
  seed: number;
  robots: Robot[];
  /**
   * polling: robots are being asked. merging: the judge is asked about look-alike pairs.
   * ready: the board is made. stopped: halted by the visitor or a change of model. failed: the
   * model stopped answering.
   */
  status: "polling" | "merging" | "ready" | "stopped" | "failed";
  /** The tally code makes alone while robots answer; the final buckets once ready. */
  buckets: Bucket[];
  notes: MergeNote[];
  /** Look-alike pairs left apart because the merge calls ran out. */
  left: number;
  /** Look-alike pairs left apart because the merge was stopped. */
  unchecked: number;
  mergeCalls: number;
  tiles: Tile[];
  feed: FeedItem[];
  feedSerial: number;
  /** Model time spent on robots' answers, and how many answer calls that was. */
  ms: number;
  answerCalls: number;
  error?: string;
  /** The engine that polls it: a poll is never carried on with another. */
  engineKind: EngineKind;
  engineLabel: string;
  engineKey: string;
  /** True when the scripted stand-in has no answers for this question and draws from its general pool. */
  generic: boolean;
  /**
   * True when the page itself stopped this poll, to give the model to the question on screen. A
   * paused poll is carried on when the next round starts; one the visitor stopped is not.
   */
  paused: boolean;
};

export type EngineTag = { kind: EngineKind; label: string; where: string };

export const engineKeyOf = (engine: EngineTag) => `${engine.kind}|${engine.label}|${engine.where}`;

/** A poll about to start: every robot in its seat, nothing asked yet. */
export function newPoll(
  id: number,
  question: Question,
  count: RobotCount,
  rerun: number,
  personas: readonly Persona[],
  engine: EngineTag,
  generic: boolean,
): PollView {
  const seed = pollSeed(question.text, count, rerun);
  return {
    id,
    question,
    count,
    seed,
    robots: seatRobots(count, personas, seed),
    status: "polling",
    buckets: [],
    notes: [],
    left: 0,
    unchecked: 0,
    mergeCalls: 0,
    tiles: [],
    feed: [],
    feedSerial: 0,
    ms: 0,
    answerCalls: 0,
    engineKind: engine.kind,
    engineLabel: engine.label,
    engineKey: engineKeyOf(engine),
    generic,
    paused: false,
  };
}

function feedFor(robot: Robot, id: number): FeedItem | null {
  const last = robot.thrown[robot.thrown.length - 1];
  if (robot.status === "answered") {
    return {
      id,
      robot: robot.index,
      persona: robot.persona,
      tone: "counted",
      text: robot.text,
      note: robot.thrown.length > 0 ? "counted on the second try" : "counted",
    };
  }
  if (robot.status === "dropped" && last) {
    return {
      id,
      robot: robot.index,
      persona: robot.persona,
      tone: "dropped",
      text: printable(last.raw, last.reason),
      note: `${REFUSAL_LABEL[last.reason]} again: robot dropped, not counted`,
    };
  }
  if (robot.status === "asking" && last) {
    return {
      id,
      robot: robot.index,
      persona: robot.persona,
      tone: "thrown",
      text: printable(last.raw, last.reason),
      note: `${REFUSAL_LABEL[last.reason]}: thrown out, asked once more`,
    };
  }
  return null;
}

/** The poll after one robot changed: its seat, the ticker, and (when it answered) code's tally. */
export function withRobot(poll: PollView, robot: Robot): PollView {
  const robots = poll.robots.map((seat) => (seat.index === robot.index ? robot : seat));
  const item = feedFor(robot, poll.feedSerial + 1);
  return {
    ...poll,
    robots,
    buckets: robot.status === "answered" ? tally(answersOf(robots)) : poll.buckets,
    ...(item ? { feed: [item, ...poll.feed].slice(0, FEED_LIMIT), feedSerial: item.id } : {}),
  };
}

/** The poll after one model call: the time robots' answers take feeds the estimate. */
export function withCall(poll: PollView, call: CallReport): PollView {
  if (call.job !== "answer") return poll;
  return { ...poll, ms: poll.ms + call.ms, answerCalls: poll.answerCalls + 1 };
}
