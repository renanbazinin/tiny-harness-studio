/**
 * The three runs of the game, each a chain of tiny model calls with code between them. No React,
 * no DOM: the page passes hooks, the tests pass a scripted engine.
 *
 * - `pollRobots`: one call a robot, checked; a thrown-out reply is asked for once more, and a robot
 *   whose second reply is thrown out too is dropped: counted as "no answer".
 * - `settleBuckets`: code tallies, then the judge is asked about the look-alike pairs only.
 * - `judgeGuess`: code matches the guess, and asks the judge only when it cannot decide.
 *
 * A run that is stopped keeps what it has: nothing half-done is counted.
 */
import { askChoice, isAbort, pickChoice, type Engine } from "../kit/index.js";
import {
  REFUSAL_LABEL,
  YES_NO,
  afterThrown,
  ambiguousPairs,
  answerRequest,
  assertTally,
  checkAnswer,
  codeNotes,
  isClearYes,
  mergeBuckets,
  mergeRoom,
  planGuess,
  printable,
  printableReply,
  sameRequest,
  tally,
  type Answer,
  type Bucket,
  type Game,
  type GuessOutcome,
  type MergeNote,
  type Persona,
  type Refusal,
  type Robot,
} from "./logic.js";

/** One model call, for the page's log. */
export type CallReport = {
  job: "answer" | "merge" | "judge";
  label: string;
  prompt: string;
  reply: string;
  /** What code did with the reply. */
  verdict: string;
  /** True when code refused the reply. */
  flagged: boolean;
  ms: number;
  /** The same call without the answers in it, for a round that is still being played. */
  masked: { prompt: string; reply: string; verdict: string };
};

export const HIDDEN = "(hidden until the round ends)";
/** What the log shows for a judge's reply that is no clear yes and no clear no, while the answers are a secret. */
export const NEITHER = "(no clear yes or no: the words are hidden until the round ends)";

/** What code reads in a judge's reply: a clear yes (logic.ts, `isClearYes`), a no, or neither. */
function readYesNo(reply: string): "yes" | "no" | null {
  const choice = pickChoice(reply, YES_NO);
  return choice === "yes" && !isClearYes(reply) ? null : choice;
}

export type PollPlan = { question: string; seed: number; personas: readonly Persona[] };

export type PollHooks = {
  signal?: AbortSignal;
  /** Called at every change to a robot: asking, a reply thrown out, answered, dropped. */
  onRobot?: (robot: Robot) => void;
  onCall?: (call: CallReport) => void;
  /** Awaited after each robot. The page slows the scripted engine with it; a real model gets none. */
  pace?: () => Promise<void>;
};

export type PollOutcome = {
  robots: Robot[];
  /** True when the poll ended before every robot was asked. */
  stopped: boolean;
  /** Why, when it was not the visitor who stopped it. */
  error?: string;
};

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

function personaFor(plan: PollPlan, id: string): Persona {
  return plan.personas.find((persona) => persona.id === id) ?? { id, label: "a robot", short: "robot" };
}

/**
 * Asks one robot, at most twice. A reply code throws out is asked for once more, then the robot is
 * dropped. A reply thrown out for a crude word is reported without its words.
 */
async function askRobot(engine: Engine, plan: PollPlan, seat: Robot, hooks: PollHooks): Promise<Robot> {
  const persona = personaFor(plan, seat.persona);
  let robot: Robot = { ...seat, status: "asking", raw: "", text: "", key: "", thrown: [] };
  hooks.onRobot?.(robot);
  let problem: Refusal | undefined;
  for (const attempt of [1, 2] as const) {
    const request = answerRequest(plan.question, persona, seat.index, plan.seed, attempt, problem);
    const result = await engine.run({ ...request, ...(hooks.signal ? { signal: hooks.signal } : {}) });
    const check = checkAnswer(result.text, plan.question);
    const label = `Robot ${seat.index + 1}, ${persona.short}${attempt === 2 ? " (asked again)" : ""}`;
    if (check.ok) {
      hooks.onCall?.({
        job: "answer",
        label,
        prompt: request.prompt,
        reply: result.text,
        verdict: `counted as "${check.text}"`,
        flagged: false,
        ms: result.ms,
        masked: { prompt: request.prompt, reply: HIDDEN, verdict: "counted" },
      });
      return { ...robot, status: "answered", raw: result.text, text: check.text, key: check.key };
    }
    // Asked once more, or dropped: the rule is in logic.ts (`afterThrown`).
    const next = afterThrown(robot.thrown.length + 1);
    const verdict = `thrown out: ${REFUSAL_LABEL[check.reason]}. ${next === "ask again" ? "Asked once more." : "Robot dropped: counted as no answer."}`;
    hooks.onCall?.({
      job: "answer",
      label,
      prompt: request.prompt,
      reply: printable(result.text, check.reason),
      verdict,
      flagged: true,
      ms: result.ms,
      masked: { prompt: request.prompt, reply: HIDDEN, verdict },
    });
    robot = { ...robot, raw: result.text, thrown: [...robot.thrown, { raw: result.text, reason: check.reason }] };
    problem = check.reason;
    if (next === "dropped") break;
    hooks.onRobot?.(robot);
  }
  return { ...robot, status: "dropped" };
}

/**
 * Polls every robot still waiting, one after the other. Robots that have answered are left alone,
 * so a stopped poll can be carried on. A stop, or a model that fails, ends the poll with what came
 * in: the robot that was being asked goes back to waiting.
 */
export async function pollRobots(engine: Engine, plan: PollPlan, seats: readonly Robot[], hooks: PollHooks = {}): Promise<PollOutcome> {
  const robots = seats.map((robot): Robot => (robot.status === "asking" ? { ...robot, status: "waiting", thrown: [] } : robot));
  for (let i = 0; i < robots.length; i++) {
    const seat = robots[i]!;
    if (seat.status !== "waiting") continue;
    if (hooks.signal?.aborted) return { robots, stopped: true };
    try {
      robots[i] = await askRobot(engine, plan, seat, hooks);
      hooks.onRobot?.(robots[i]!);
      await hooks.pace?.();
    } catch (error) {
      if (robots[i]!.status === "waiting" || robots[i]!.status === "asking") {
        robots[i] = { ...seat, status: "waiting", thrown: [] };
        hooks.onRobot?.(robots[i]!);
      }
      return isAbort(error) ? { robots, stopped: true } : { robots, stopped: true, error: messageOf(error) };
    }
  }
  return { robots, stopped: false };
}

export type SameVerdict = {
  same: boolean;
  /** False when no reply named yes or no: code then says "not the same". */
  clear: boolean;
  retried: boolean;
  raw: string;
  /** Model calls this verdict took: one, or two when the first reply was asked for again. */
  calls: number;
};

type SameHooks = {
  signal?: AbortSignal;
  onCall?: (call: CallReport) => void;
  job: "merge" | "judge";
  label: string;
  /** The answers as the log may show them while the round is on. */
  maskedA: string;
  maskedB: string;
  /** True when neither answer is a secret: the log may then show the judge's reply word for word. */
  open?: boolean;
  /** What code does on yes and on no, for the log. */
  onYes: string;
  onNo: string;
  /** True when only one call is left to spend: an unclear reply is then not asked for again. */
  once?: boolean;
};

/**
 * The yes-or-no job, through the kit's `askChoice`: a reply that names neither is asked for once
 * more, and after that the answer is "no". The kit takes the choice named first, so it reads "Not
 * a yes" as yes; here a yes counts only when it is clear (`isClearYes`), and one that is not falls
 * back to "no" as well. Every call under it is reported, a reply with a crude word without its words.
 */
async function askSame(engine: Engine, question: string, a: string, b: string, hooks: SameHooks): Promise<SameVerdict> {
  const request = { ...sameRequest(question, a, b), ...(hooks.signal ? { signal: hooks.signal } : {}) };
  const seen: Array<{ prompt: string; reply: string; ms: number }> = [];
  const tapped: Engine = {
    ...engine,
    run: async (task) => {
      const result = await engine.run(task);
      seen.push({ prompt: task.prompt, reply: result.text, ms: result.ms });
      return result;
    },
  };
  const mask = (text: string) =>
    text.replace(`Answer A: ${a}`, () => `Answer A: ${hooks.maskedA}`).replace(`Answer B: ${b}`, () => `Answer B: ${hooks.maskedB}`);
  // A judge may name the answers in its reply ("No, crumbs are not a sandwich"). While they are a
  // secret the log shows only what code read in the reply: yes, no, or neither.
  const maskReply = (reply: string) => (hooks.open ? printableReply(reply) : (readYesNo(reply) ?? NEITHER));
  const report = (i: number, verdict: string, flagged: boolean) => {
    const call = seen[i]!;
    hooks.onCall?.({
      job: hooks.job,
      label: `${hooks.label}${i > 0 ? " (asked again)" : ""}`,
      prompt: call.prompt,
      reply: printableReply(call.reply),
      verdict,
      flagged,
      ms: call.ms,
      masked: { prompt: mask(call.prompt), reply: maskReply(call.reply), verdict },
    });
  };
  let outcome: { choice: "yes" | "no"; ok: boolean; retried: boolean; raw: string };
  try {
    if (hooks.once) {
      const { choices, fallback, ...task } = request;
      const result = await tapped.run({ temperature: 0, ...task });
      const choice = pickChoice(result.text, choices);
      outcome = { choice: choice ?? fallback, ok: choice !== null, retried: false, raw: result.text };
    } else {
      outcome = await askChoice(tapped, request);
    }
  } catch (error) {
    // Stopped, or the model failed, on the second ask. The first reply did come back and named
    // neither yes nor no: it is still a call that was made, so it is reported and counted.
    seen.forEach((_, i) => report(i, "neither yes nor no. Asked once more, but the run ended first: no verdict.", true));
    throw error;
  }
  // A yes with a "no" or a "not" beside it: the kit read it as yes, code does not take it for one.
  const mixed = outcome.ok && outcome.choice === "yes" && !isClearYes(outcome.raw);
  const clear = outcome.ok && !mixed;
  seen.forEach((_, i) => {
    const last = i === seen.length - 1;
    const verdict = !last
      ? "neither yes nor no. Asked once more."
      : mixed
        ? `says yes, and also no or not: no clear yes. Code falls back to no: ${hooks.onNo}`
        : !outcome.ok
          ? `neither yes nor no${hooks.once ? "" : ", twice"}. Code falls back to no: ${hooks.onNo}`
          : outcome.choice === "yes"
            ? `yes: ${hooks.onYes}`
            : `no: ${hooks.onNo}`;
    report(i, verdict, !last || !clear);
  });
  return {
    same: clear && outcome.choice === "yes",
    clear,
    retried: outcome.retried,
    raw: outcome.raw,
    calls: seen.length,
  };
}

export type SettleHooks = {
  signal?: AbortSignal;
  onCall?: (call: CallReport) => void;
  onNote?: (note: MergeNote) => void;
  pace?: () => Promise<void>;
};

export type SettleOutcome = {
  buckets: Bucket[];
  /** What code folded together, then every pair the judge was asked about. */
  notes: MergeNote[];
  /** Model calls spent on merging: never more than `MERGE_CALLS_MAX`. */
  calls: number;
  /** Look-alike pairs never put to the judge because the calls ran out. They stay apart. */
  left: number;
  /** Look-alike pairs not checked because the run was stopped or the model failed. They stay apart. */
  unchecked: number;
  stopped: boolean;
};

/**
 * From counted answers to final buckets. Code tallies first. Then the judge says yes or no to the
 * look-alike pairs, the likeliest and heaviest first, for at most a dozen calls (logic.ts,
 * `mergeRoom`); only a clear yes merges (logic.ts, `isClearYes`). Stopping leaves the unchecked
 * pairs apart. The counts always sum to the number of answers.
 */
export async function settleBuckets(
  engine: Engine,
  question: string,
  answers: readonly Answer[],
  hooks: SettleHooks = {},
): Promise<SettleOutcome> {
  const base = tally(answers);
  const notes: MergeNote[] = codeNotes(base);
  for (const note of notes) hooks.onNote?.(note);
  const { ask } = ambiguousPairs(base);
  const byId = new Map(base.map((bucket) => [bucket.id, bucket]));
  const joins: Array<readonly [string, string]> = [];
  // Which group each bucket is in, so that a pair already joined through a third is not asked.
  const group = new Map(base.map((bucket) => [bucket.id, bucket.id]));
  let calls = 0;
  let left = 0;
  let unchecked = 0;
  let stopped = false;

  for (const pair of ask) {
    if (group.get(pair.a) === group.get(pair.b)) continue;
    if (stopped || hooks.signal?.aborted) {
      stopped = true;
      unchecked += 1;
      continue;
    }
    const room = mergeRoom(calls);
    if (room <= 0) {
      left += 1;
      continue;
    }
    const a = byId.get(pair.a)!;
    const b = byId.get(pair.b)!;
    let checked = false;
    try {
      const verdict = await askSame(engine, question, a.label, b.label, {
        ...(hooks.signal ? { signal: hooks.signal } : {}),
        onCall: (call) => {
          calls += 1;
          hooks.onCall?.(call);
        },
        job: "merge",
        label: "Same answer?",
        maskedA: "(hidden)",
        maskedB: "(hidden)",
        onYes: "merged.",
        onNo: "kept apart.",
        once: room === 1,
      });
      if (verdict.same) {
        joins.push([pair.a, pair.b]);
        const from = group.get(pair.b)!;
        const to = group.get(pair.a)!;
        for (const [id, at] of group) if (at === from) group.set(id, to);
      }
      const note: MergeNote = {
        kind: "model",
        a: a.label,
        b: b.label,
        aId: a.id,
        bId: b.id,
        countA: a.count,
        countB: b.count,
        merged: verdict.same,
        clear: verdict.clear,
        retried: verdict.retried,
        raw: verdict.raw,
      };
      notes.push(note);
      hooks.onNote?.(note);
      checked = true;
      await hooks.pace?.();
    } catch {
      // Stopped, or the model failed: this pair (unless it was just settled) and the rest stay apart.
      stopped = true;
      if (!checked) unchecked += 1;
    }
  }

  const buckets = mergeBuckets(base, joins);
  assertTally(buckets, answers);
  return { buckets, notes, calls, left, unchecked, stopped };
}

export type JudgeHooks = {
  signal?: AbortSignal;
  onCall?: (call: CallReport) => void;
  /** Called before each yes-or-no question: `step` of `total`. */
  onStep?: (step: number, total: number) => void;
  pace?: () => Promise<void>;
};

export type Judgement = {
  outcome: GuessOutcome;
  /** Yes-or-no questions put to the judge for this guess. */
  asked: number;
};

/**
 * Judges one guess. Code decides alone when the letters settle it; otherwise the judge compares
 * the guess with one tile at a time, look-alikes first, and the first clear yes wins. A stop or a
 * failing model rejects: the guess is then not counted at all.
 */
export async function judgeGuess(
  engine: Engine,
  question: string,
  guess: { text: string; key: string },
  game: Game,
  buckets: readonly Bucket[],
  hooks: JudgeHooks = {},
): Promise<Judgement> {
  const plan = planGuess(guess.key, game, buckets);
  if (plan.kind === "decided") return { outcome: plan.outcome, asked: 0 };
  let asked = 0;
  for (const candidate of plan.candidates) {
    const tile = game.tiles[candidate.tile]!;
    const open = game.revealed[candidate.tile] !== null;
    hooks.onStep?.(asked + 1, plan.candidates.length);
    const verdict = await askSame(engine, question, guess.text, tile.label, {
      ...(hooks.signal ? { signal: hooks.signal } : {}),
      ...(hooks.onCall ? { onCall: hooks.onCall } : {}),
      job: "judge",
      label: `Judge "${guess.text}" against answer ${tile.rank}`,
      maskedA: guess.text,
      maskedB: open ? tile.label : `(hidden answer ${tile.rank})`,
      open,
      onYes: open ? "already turned over, no strike." : "the tile turns over.",
      onNo: "no match with this tile.",
    });
    asked += 1;
    if (verdict.same) {
      return { outcome: open ? { kind: "repeat", tile: candidate.tile, by: "model" } : { kind: "hit", tile: candidate.tile, by: "model" }, asked };
    }
    await hooks.pace?.();
  }
  return { outcome: { kind: "miss", by: "model" }, asked };
}
