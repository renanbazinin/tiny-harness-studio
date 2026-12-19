/**
 * We Asked 100 Robots: a guessing game where the robots are polled while you watch.
 *
 * The page only wires things together. A poll goes through `pollRobots` and `settleBuckets` in
 * run.ts (one tiny model call a robot, then a few yes-or-no calls to merge look-alike answers);
 * a guess goes through `judgeGuess`. Everything that must be right is in logic.ts: which replies
 * count, the tally, the board, and the rules of the round.
 *
 * Two polls can be alive at once: the question on screen, and the next one, polled in the
 * background while the room plays. The engine runs one call at a time, so a guess is never stuck
 * behind more than one robot.
 *
 * Spoilers have one rule: what the robots said (the floor, the tally, the merges, the replies in
 * the call log) shows while the robots are being asked and after the round, and is folded away
 * while the board is in play, unless the visitor opens it. A tile a team has turned over is no
 * secret any more: it can be opened to show the wordings merged into it, and only those.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { EyeOff, Play, RotateCcw, SkipForward, Square, Timer } from "lucide-react";
import { Badge, CallLog, Panel, Progress, Stat, clip, isAbort, privacyLine, useDemoEngine, type CallEntry } from "../kit/index.js";
import { brain, scriptedKnows } from "./brain.js";
import { CLOCK_SECONDS, MODEL_COUNT, PERSONAS, QUESTIONS, SAMPLE_QUESTION, SCRIPTED_COUNT, TEAM_NAMES } from "./data.js";
import {
  GUESS_MAX,
  MAX_STRIKES,
  MERGE_CALLS_MAX,
  MIN_ANSWERS,
  QUESTION_MAX,
  ROBOT_COUNTS,
  answersOf,
  answersShown,
  applyOutcome,
  callShown,
  checkGuess,
  checkQuestion,
  clockRanOut,
  describeBank,
  describeTurn,
  endRound,
  firstTeam,
  makeBoard,
  nextQuestion,
  otherTeam,
  pollSummary,
  questionKey,
  ranksByRobot,
  repliesOf,
  secondsLeft,
  startRound,
  strangest,
  tileDetails,
  type Game,
  type Question,
  type RobotCount,
  type TeamIndex,
} from "./logic.js";
import { BlankBoard, Board, Feed, Floor, FloorLegend, MergeNotes, Scoreboard, Strangest, Tally, Thrown, TurnList } from "./parts.js";
import { judgeGuess, pollRobots, settleBuckets, type CallReport } from "./run.js";
import { engineKeyOf, newPoll, withCall, withRobot, type PollView } from "./view.js";
import "./style.css";

/** The scripted engine answers at once: the page holds each step this long so the work can be watched. */
const ROBOT_BEAT = 25;
const MERGE_BEAT = 140;
const JUDGE_BEAT = 110;
/** Calls the log shows, and the calls kept for each poll. */
const LOG_LIMIT = 80;
/** A reply in the log is cut at this many characters: a model that ignores its token limit cannot flood the page. */
const LOG_REPLY_MAX = 240;

type Slots = {
  /** The question on screen. */
  active: PollView | null;
  /** The next question, polled in the background. */
  ahead: PollView | null;
};

type LogItem = { id: number; pollId: number; call: CallReport };

type Notice = { tone: "warn" | "plain"; text: string };

function aborted(): DOMException {
  return new DOMException("Aborted", "AbortError");
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(aborted());
      return;
    }
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(aborted());
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

function waitText(seconds: number | null): string {
  if (seconds === null) return "";
  if (seconds < 90) return `about ${Math.max(5, Math.round(seconds / 5) * 5)} seconds left`;
  return `about ${Math.round(seconds / 60)} minutes left`;
}

export default function Demo() {
  const engine = useDemoEngine(brain);
  const engineRef = useRef(engine);
  engineRef.current = engine;
  const scripted = engine.kind === "scripted";
  const engineKey = engineKeyOf(engine);

  // ---- Setup ----
  /** A bundled question's id, or "own". */
  const [picked, setPicked] = useState<string>(SAMPLE_QUESTION.id);
  /** The bundled question picked last: it is picked again when the visitor empties the box for their own. */
  const bundledRef = useRef<string>(SAMPLE_QUESTION.id);
  const [ownText, setOwnText] = useState("");
  /** Null until the visitor picks: then a hundred for the scripted stand-in, forty for a real model. */
  const [countChoice, setCountChoice] = useState<RobotCount | null>(null);
  const count: RobotCount = countChoice ?? (scripted ? SCRIPTED_COUNT : MODEL_COUNT);
  const [secret, setSecret] = useState(false);
  const [clockOn, setClockOn] = useState(false);
  const [names, setNames] = useState<[string, string]>([TEAM_NAMES[0], TEAM_NAMES[1]]);
  const [setupProblem, setSetupProblem] = useState<string | null>(null);

  // ---- Polls. The ref is the truth; the state mirrors it for drawing. ----
  const [slots, setSlotsState] = useState<Slots>({ active: null, ahead: null });
  const slotsRef = useRef<Slots>(slots);
  const controllers = useRef(new Map<number, AbortController>());
  const pollSerial = useRef(0);
  /** How often each question was polled: the next poll of the same one draws differently. */
  const reruns = useRef(new Map<string, number>());

  // ---- The round ----
  const [game, setGameState] = useState<Game | null>(null);
  const gameRef = useRef<Game | null>(null);
  const [totals, setTotals] = useState<[number, number]>([0, 0]);
  const totalsRef = useRef<[number, number]>([0, 0]);
  const roundsRef = useRef(0);
  const [roundNo, setRoundNo] = useState(0);
  const [played, setPlayed] = useState<string[]>([]);
  const playedRef = useRef<string[]>([]);
  const [guess, setGuess] = useState("");
  const [judging, setJudging] = useState<{ text: string; step: number; total: number } | null>(null);
  const judgeRef = useRef<AbortController | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [surveyOpen, setSurveyOpen] = useState(false);
  const [clockLeft, setClockLeft] = useState<number | null>(null);

  // ---- The call log. Each entry knows its poll, so answers can stay hidden while that poll is in play. ----
  const [calls, setCalls] = useState<LogItem[]>([]);
  const callSerial = useRef(0);
  /** Polls whose round is over: their answers are no longer a secret. */
  const [donePolls, setDonePolls] = useState<number[]>([]);

  const alive = useRef(true);
  const guessRef = useRef<HTMLInputElement>(null);
  const ownRef = useRef<HTMLInputElement>(null);
  const focusGuess = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // A poll runs on the engine it started with. When the visitor switches engine, and when the page
  // is left, every run is stopped; a stopped poll says so and can be started again.
  useEffect(() => {
    const running = controllers.current;
    return () => {
      for (const controller of running.values()) controller.abort();
      judgeRef.current?.abort();
    };
  }, [engine]);

  const setSlots = (next: Slots) => {
    slotsRef.current = next;
    if (alive.current) setSlotsState(next);
  };
  const findPoll = (id: number): PollView | null => {
    const { active, ahead } = slotsRef.current;
    return active?.id === id ? active : ahead?.id === id ? ahead : null;
  };
  const patchPoll = (id: number, change: (poll: PollView) => PollView) => {
    const now = slotsRef.current;
    if (now.active?.id === id) setSlots({ ...now, active: change(now.active) });
    else if (now.ahead?.id === id) setSlots({ ...now, ahead: change(now.ahead) });
  };
  const markDone = (id: number) => setDonePolls((list) => (list.includes(id) ? list : [...list, id]));

  /**
   * Stops a poll's run for good. Unless its round was played to the end, its calls leave the log:
   * what its robots said stays unseen, because the same question may be asked again.
   */
  const retire = (poll: PollView | null, played = false) => {
    if (!poll) return;
    const controller = controllers.current.get(poll.id);
    controllers.current.delete(poll.id);
    controller?.abort();
    if (!played) setCalls((list) => list.filter((item) => item.pollId !== poll.id));
  };

  /** Adds a call to the log. Each poll keeps its own latest calls, so one polled in the background cannot push out the one in play. */
  const logCall = (pollId: number, call: CallReport) => {
    const id = ++callSerial.current;
    setCalls((list) => {
      let own = 0;
      return [{ id, pollId, call }, ...list].filter((item) => item.pollId !== pollId || ++own <= LOG_LIMIT).slice(0, LOG_LIMIT * 3);
    });
  };

  const commitGame = (next: Game | null) => {
    const before = gameRef.current;
    gameRef.current = next;
    setGameState(next);
    if (next && next.stage === "over" && before?.stage !== "over") {
      totalsRef.current = [next.scores[0], next.scores[1]];
      setTotals(totalsRef.current);
      const active = slotsRef.current.active;
      if (active) markDone(active.id);
      setSurveyOpen(true);
    }
  };

  const makePoll = (question: Question, robots: RobotCount): PollView => {
    const key = `${questionKey(question.text)}|${robots}`;
    const rerun = reruns.current.get(key) ?? 0;
    reruns.current.set(key, rerun + 1);
    const running = engineRef.current;
    const generic = running.kind === "scripted" && !scriptedKnows(question.text);
    return newPoll(++pollSerial.current, question, robots, rerun, PERSONAS, running, generic);
  };

  /** Polls the next bundled question in the background, so the next round can start at once. */
  const queueAhead = (after: PollView) => {
    const waiting = slotsRef.current.ahead;
    if (waiting) {
      // Paused by the page when another question was asked: the model is free again, so carry on.
      if (waiting.paused && waiting.status === "stopped" && waiting.engineKey === engineKeyOf(engineRef.current)) {
        void drive(waiting.id, "poll");
      }
      return;
    }
    const next = nextQuestion(QUESTIONS, playedRef.current, after.question.id);
    if (!next) return;
    const ahead = makePoll(next, after.count);
    setSlots({ ...slotsRef.current, ahead });
    void drive(ahead.id, "poll");
  };

  const beginRound = (id: number) => {
    const poll = slotsRef.current.active;
    if (!poll || poll.id !== id || poll.status !== "ready" || poll.tiles.length === 0) return;
    const first = firstTeam(roundsRef.current);
    roundsRef.current += 1;
    setRoundNo(roundsRef.current);
    if (!poll.question.own && !playedRef.current.includes(poll.question.id)) {
      playedRef.current = [...playedRef.current, poll.question.id];
      setPlayed(playedRef.current);
    }
    commitGame(startRound(poll.tiles, first, totalsRef.current));
    setGuess("");
    setNotice(null);
    setSurveyOpen(false);
    focusGuess.current = true;
    queueAhead(poll);
  };

  /**
   * Runs a poll to its board. "poll" asks every robot still waiting, then merges; "board" skips
   * the asking and makes the board from the answers that are in.
   */
  const drive = async (id: number, mode: "poll" | "board") => {
    const poll = findPoll(id);
    if (!poll) return;
    controllers.current.get(id)?.abort();
    const controller = new AbortController();
    controllers.current.set(id, controller);
    const { signal } = controller;
    /** False once this run was replaced, its poll dropped, or the page left: then it changes nothing. */
    const current = () => alive.current && controllers.current.get(id) === controller;
    const running = engineRef.current;
    const slow = running.kind === "scripted";
    const onCall = (call: CallReport) => {
      if (!current()) return;
      patchPoll(id, (now) => withCall(now, call));
      logCall(id, call);
    };
    try {
      let robots = poll.robots;
      if (mode === "poll") {
        patchPoll(id, (now) => {
          const { error: _error, ...rest } = now;
          return { ...rest, status: "polling", paused: false };
        });
        const polled = await pollRobots(running, { question: poll.question.text, seed: poll.seed, personas: PERSONAS }, robots, {
          signal,
          onCall,
          onRobot: (robot) => {
            if (current()) patchPoll(id, (now) => withRobot(now, robot));
          },
          ...(slow ? { pace: () => pause(ROBOT_BEAT, signal) } : {}),
        });
        if (!current()) return;
        robots = polled.robots;
        if (polled.stopped) {
          patchPoll(id, (now) => ({
            ...now,
            robots,
            status: polled.error ? "failed" : "stopped",
            ...(polled.error ? { error: polled.error } : {}),
          }));
          return;
        }
      }
      const answers = answersOf(robots);
      if (answers.length === 0) {
        patchPoll(id, (now) => ({ ...now, robots, status: "failed", error: "No robot gave a usable answer." }));
        return;
      }
      patchPoll(id, (now) => ({ ...now, robots, status: "merging", notes: [] }));
      const settled = await settleBuckets(running, poll.question.text, answers, {
        signal,
        onCall,
        onNote: (note) => {
          if (current()) patchPoll(id, (now) => ({ ...now, notes: [...now.notes, note] }));
        },
        ...(slow ? { pace: () => pause(MERGE_BEAT, signal) } : {}),
      });
      if (!current()) return;
      patchPoll(id, (now) => ({
        ...now,
        status: "ready",
        buckets: settled.buckets,
        notes: settled.notes,
        left: settled.left,
        unchecked: settled.unchecked,
        mergeCalls: settled.calls,
        tiles: makeBoard(settled.buckets),
      }));
      if (slotsRef.current.active?.id === id) beginRound(id);
    } catch (error) {
      if (!current()) return;
      patchPoll(id, (now) => ({
        ...now,
        status: isAbort(error) ? "stopped" : "failed",
        ...(isAbort(error) ? {} : { error: messageOf(error) }),
      }));
    } finally {
      if (controllers.current.get(id) === controller) controllers.current.delete(id);
    }
  };

  /** Puts a question on screen: the poll made ahead when it is the same one, else a new poll. */
  const startActive = (question: Question, robots: RobotCount) => {
    const now = slotsRef.current;
    judgeRef.current?.abort();
    retire(now.active, gameRef.current?.stage === "over");
    commitGame(null);
    setGuess("");
    setNotice(null);
    setSurveyOpen(false);
    const ahead = now.ahead;
    const usable = ahead !== null && ahead.status !== "failed" && ahead.engineKey === engineKeyOf(engineRef.current);
    if (ahead && usable && ahead.question.text === question.text && ahead.count === robots) {
      setSlots({ active: { ...ahead, paused: false }, ahead: null });
      if (ahead.status === "ready") beginRound(ahead.id);
      else if (ahead.status === "stopped") void drive(ahead.id, "poll");
      return;
    }
    // Another question was polled ahead: its robots' answers are kept for later. While it is still
    // asking robots it is paused, so the question on screen has the model to itself, and it is
    // carried on when the round starts.
    const keep = ahead !== null && usable && ahead.question.text !== question.text;
    const pause = ahead !== null && keep && ahead.status === "polling" && controllers.current.has(ahead.id);
    if (ahead && pause) controllers.current.get(ahead.id)?.abort();
    else if (!keep) retire(ahead);
    const poll = makePoll(question, robots);
    setSlots({ active: poll, ahead: ahead && keep ? { ...ahead, paused: pause || ahead.paused } : null });
    void drive(poll.id, "poll");
  };

  const ask = () => {
    if (picked === "own") {
      const checked = checkQuestion(ownText);
      if (!checked.ok) {
        setSetupProblem(checked.problem);
        ownRef.current?.focus();
        return;
      }
      setSetupProblem(null);
      startActive({ id: `own:${questionKey(checked.text)}`, text: checked.text, own: true, tries: [] }, count);
      return;
    }
    setSetupProblem(null);
    startActive(QUESTIONS.find((question) => question.id === picked) ?? SAMPLE_QUESTION, count);
  };

  const toSetup = () => {
    const now = slotsRef.current;
    judgeRef.current?.abort();
    retire(now.active, gameRef.current?.stage === "over");
    setSlots({ active: null, ahead: now.ahead });
    commitGame(null);
    setGuess("");
    setNotice(null);
  };

  const playNext = () => {
    const now = slotsRef.current;
    if (!now.ahead) {
      toSetup();
      return;
    }
    const next = now.ahead;
    if (!next.question.own) bundledRef.current = next.question.id;
    setPicked(next.question.own ? "own" : next.question.id);
    startActive(next.question, next.count);
  };

  /** The visitor's own stop. Unlike a pause by the page, it is not carried on by itself. */
  const stopPoll = (id: number) => {
    patchPoll(id, (now) => ({ ...now, paused: false }));
    controllers.current.get(id)?.abort();
  };

  const submitGuess = async (raw: string) => {
    const before = gameRef.current;
    const poll = slotsRef.current.active;
    if (!before || !poll || before.stage === "over" || judgeRef.current) return;
    const checked = checkGuess(raw);
    if (!checked.ok) {
      setNotice({ tone: "warn", text: checked.problem });
      return;
    }
    const controller = new AbortController();
    judgeRef.current = controller;
    const { signal } = controller;
    const mine = () => alive.current && judgeRef.current === controller;
    const running = engineRef.current;
    setNotice(null);
    setGuess("");
    setJudging({ text: checked.text, step: 0, total: 0 });
    try {
      const judged = await judgeGuess(running, poll.question.text, checked, before, poll.buckets, {
        signal,
        onStep: (step, total) => {
          if (mine()) setJudging({ text: checked.text, step, total });
        },
        onCall: (call) => {
          if (mine()) logCall(poll.id, call);
        },
        ...(running.kind === "scripted" ? { pace: () => pause(JUDGE_BEAT, signal) } : {}),
      });
      if (!mine() || gameRef.current !== before) return;
      commitGame(applyOutcome(before, checked, judged.outcome));
      focusGuess.current = true;
    } catch (error) {
      if (!mine()) return;
      setGuess(checked.text);
      setNotice({
        tone: "warn",
        text: isAbort(error)
          ? "Stopped. That guess was not counted."
          : `The model could not judge the guess (${messageOf(error)}). It was not counted.`,
      });
    } finally {
      if (judgeRef.current === controller) {
        judgeRef.current = null;
        if (alive.current) setJudging(null);
      }
    }
  };

  const onGuess = (event: FormEvent) => {
    event.preventDefault();
    if (guess.trim()) void submitGuess(guess);
  };

  const revealAll = () => {
    const now = gameRef.current;
    if (!now || now.stage === "over" || judgeRef.current) return;
    commitGame(endRound(now));
    setNotice(null);
  };

  const resetScores = () => {
    totalsRef.current = [0, 0];
    setTotals([0, 0]);
    roundsRef.current = 0;
    setRoundNo(0);
  };

  // ---- What is on screen ----
  const { active, ahead } = slots;
  const round = active?.status === "ready" ? game : null;
  const view: "setup" | "floor" | "play" | "over" = !active ? "setup" : !round ? "floor" : round.stage === "over" ? "over" : "play";
  // The one rule for spoilers (logic.ts, `answersShown`). What the robots said shows while they are
  // being asked and after the round; while the board is in play it shows only when the visitor
  // opened the poll, and with "hide the answers" ticked not before the round is over.
  const spoilers = answersShown(view, secret, surveyOpen);
  /** On the polling floor: true when the answers are hidden until the round ends. */
  const hide = !spoilers;
  const turnKey = round ? `${active?.id}:${round.turns.length}:${round.stage}` : "";
  const clockRuns = clockOn && view === "play" && judging === null;

  // The guess clock: thirty seconds a guess, paused while the judge works. Running out is a miss.
  useEffect(() => {
    if (!clockRuns) {
      setClockLeft(null);
      return;
    }
    const ends = Date.now() + CLOCK_SECONDS * 1000;
    setClockLeft(CLOCK_SECONDS);
    const timer = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((ends - Date.now()) / 1000));
      setClockLeft(left);
      if (left > 0) return;
      window.clearInterval(timer);
      const now = gameRef.current;
      if (now && now.stage !== "over" && !judgeRef.current) commitGame(clockRanOut(now));
    }, 250);
    return () => window.clearInterval(timer);
    // `turnKey` restarts the clock for every new guess.
  }, [clockRuns, turnKey]);

  // The guess box takes the focus when a round starts and after each judged guess.
  useEffect(() => {
    if (focusGuess.current && view === "play" && judging === null) {
      focusGuess.current = false;
      guessRef.current?.focus();
    }
  }, [view, judging, turnKey]);

  // The log follows that rule (logic.ts, `callShown`): a poll's answers show once its round is over,
  // or under the rule above for the question on screen. A judge's call never names a tile still
  // hidden, and the calls of the poll made in the background stay out of the log until it is played.
  const entries: CallEntry[] = calls
    .filter((item) => item.pollId !== ahead?.id)
    .slice(0, LOG_LIMIT)
    .map(({ id, pollId, call }) => {
      const open = callShown({ job: call.job, done: donePolls.includes(pollId), onScreen: pollId === active?.id }, spoilers);
      return {
        id,
        label: call.label,
        prompt: open ? call.prompt : call.masked.prompt,
        reply: clip(open ? call.reply : call.masked.reply, LOG_REPLY_MAX) || "(nothing)",
        check: open ? call.verdict : call.masked.verdict,
        flagged: call.flagged,
        ms: call.ms,
      };
    });

  const summary = active ? pollSummary(active.robots) : null;
  const asked = summary ? summary.answered + summary.dropped : 0;
  const sameEngine = active ? active.engineKey === engineKey : true;
  const ownPicked = picked === "own";
  const ownUnknown = ownPicked && scripted && ownText.trim().length >= 4 && !scriptedKnows(ownText);
  /** The stand-in found a word of a bundled question in the visitor's own: it answers that one. */
  const ownMatched = ownPicked && scripted && ownText.trim().length >= 4 && scriptedKnows(ownText);
  const aheadSummary = ahead ? pollSummary(ahead.robots) : null;
  const setName = (team: TeamIndex, value: string) =>
    setNames((now) => (team === 0 ? [value.slice(0, 18), now[1]] : [now[0], value.slice(0, 18)]));
  const shownNames: [string, string] = [names[0].trim() || TEAM_NAMES[0], names[1].trim() || TEAM_NAMES[1]];
  const lastTurn = round?.turns[round.turns.length - 1];
  const told = round && lastTurn ? describeTurn(lastTurn, round.tiles, shownNames) : null;
  /** Merge calls so far, while the judge is still being asked: a pair asked again took two. */
  const mergeCallsSoFar = active ? active.notes.reduce((sum, note) => sum + (note.kind === "model" ? (note.retried ? 2 : 1) : 0), 0) : 0;
  /** A poll the page paused itself, waiting for the round on screen to start. */
  const aheadPaused = ahead !== null && ahead.paused && ahead.status === "stopped" && ahead.engineKey === engineKey && view === "floor";

  return (
    <>
      {view === "setup" ? (
        <Panel title="The question" hint="pick one, or write your own">
          <form
            className="kit-stack"
            onSubmit={(event) => {
              event.preventDefault();
              ask();
            }}
          >
            <div className="hundred-questions" role="group" aria-label="Bundled questions">
              {QUESTIONS.map((question) => (
                <button
                  key={question.id}
                  type="button"
                  className="hundred-question"
                  aria-pressed={picked === question.id}
                  onClick={() => {
                    bundledRef.current = question.id;
                    setPicked(question.id);
                    setSetupProblem(null);
                  }}
                >
                  <span>{question.text}</span>
                  {played.includes(question.id) ? <Badge tone="quiet">played</Badge> : null}
                </button>
              ))}
            </div>

            <label className={`kit-field hundred-own${ownPicked ? " hundred-own-on" : ""}`}>
              Or write your own question
              <input
                ref={ownRef}
                className="kit-input"
                value={ownText}
                maxLength={QUESTION_MAX}
                placeholder="Name something you say when the Wi-Fi dies."
                // Typing picks it, not the focus: tabbing through the box on the way to the button
                // must not drop the bundled question that is picked.
                onClick={() => {
                  if (ownText.trim()) setPicked("own");
                }}
                onChange={(event) => {
                  setOwnText(event.target.value);
                  setPicked(event.target.value.trim() ? "own" : bundledRef.current);
                  setSetupProblem(null);
                }}
              />
            </label>
            <p className="kit-note">
              The robots know nothing about your family, your office or your friends. A question about them gets guesses, not
              facts, and a guess about a real person can come out unkind.
            </p>
            {setupProblem ? (
              <p className="kit-note kit-note-warn" role="alert">
                {setupProblem}
              </p>
            ) : null}
            {ownUnknown ? (
              <p className="kit-note kit-note-warn" role="note">
                The scripted stand-in cannot read a new question. Its robots will draw from one general pool of everyday answers, so
                the board will not fit what you asked. To have a model answer your question, pick one in the pill at the top right,
                then ask.
              </p>
            ) : null}
            {ownMatched ? (
              <p className="kit-note kit-note-warn" role="note">
                The scripted stand-in cannot read a new question. It spotted a word it knows from a bundled question, so its robots
                will give the answers written for that one. To have a model answer your question, pick one in the pill at the top
                right, then ask.
              </p>
            ) : null}

            <div className="hundred-options">
              <div className="hundred-option">
                <span className="hundred-option-name">Robots</span>
                <div className="kit-chips" role="group" aria-label="How many robots to ask">
                  {ROBOT_COUNTS.map((option) => (
                    <button key={option} type="button" className="kit-chip" aria-pressed={count === option} onClick={() => setCountChoice(option)}>
                      {option}
                    </button>
                  ))}
                </div>
              </div>
              <div className="hundred-option">
                <span className="hundred-option-name">Teams</span>
                <div className="hundred-names">
                  {([0, 1] as const).map((team) => (
                    <input
                      key={team}
                      className="kit-input"
                      aria-label={team === 0 ? "Name of the first team" : "Name of the second team"}
                      value={names[team]}
                      maxLength={18}
                      onChange={(event) => setName(team, event.target.value)}
                    />
                  ))}
                </div>
              </div>
              <div className="hundred-option">
                <span className="hundred-option-name">Playing with others in the room</span>
                <label className="hundred-check">
                  <input type="checkbox" checked={secret} onChange={(event) => setSecret(event.target.checked)} />
                  <EyeOff size={13} aria-hidden /> Hide the answers until the round ends
                </label>
                <label className="hundred-check">
                  <input type="checkbox" checked={clockOn} onChange={(event) => setClockOn(event.target.checked)} />
                  <Timer size={13} aria-hidden /> {CLOCK_SECONDS} seconds a guess
                </label>
              </div>
            </div>

            <div className="kit-row">
              <button type="submit" className="btn btn-primary">
                <Play size={14} aria-hidden /> Ask {count} robots
              </button>
              <span className="kit-note hundred-grow">
                {scripted
                  ? "One tiny call a robot. The scripted robots draw their words from a weighted list written by hand for each bundled question, so its author chose which answers tend to come out on top. They answer at once, and the page holds each for a moment to let you watch. The checks, the tally and the board are worked out from their replies."
                  : `At least ${count} small calls to ${engine.label}, one at a time (a reply that is thrown out is asked for once more), then up to ${MERGE_CALLS_MAX} to merge. How long that takes depends on the model and the machine: the page shows an estimate once the first robots are in. You can stop early and make the board from what came in, once ${MIN_ANSWERS} answers are counted. The question, the answers and the guesses: ${privacyLine(engine)}.`}
              </span>
            </div>

            {totals[0] + totals[1] > 0 || ahead ? (
              <div className="hundred-setup-foot">
                {totals[0] + totals[1] > 0 ? (
                  <span className="kit-note">
                    Match so far: {shownNames[0]} <strong className="mono">{totals[0]}</strong>, {shownNames[1]}{" "}
                    <strong className="mono">{totals[1]}</strong>.{" "}
                    <button type="button" className="kit-link" onClick={resetScores}>
                      Reset the scores
                    </button>
                  </span>
                ) : null}
                {ahead && aheadSummary ? (
                  <span className="kit-note">
                    Polled ahead with {plural(ahead.count, "robot")}: "{ahead.question.text}"{" "}
                    {ahead.status === "ready"
                      ? "is ready. Ask it with the same number of robots and its round starts at once."
                      : ahead.status === "stopped" || ahead.status === "failed"
                        ? `was stopped after ${aheadSummary.answered + aheadSummary.dropped} of ${ahead.count} robots.`
                        : `(${aheadSummary.answered + aheadSummary.dropped} of ${ahead.count} asked).`}{" "}
                    {ahead.status === "polling" || ahead.status === "merging" ? (
                      <button type="button" className="kit-link" onClick={() => stopPoll(ahead.id)}>
                        Stop it
                      </button>
                    ) : null}
                  </span>
                ) : null}
              </div>
            ) : null}
          </form>
        </Panel>
      ) : null}

      {active && summary ? (
        <section className="hundred-banner" aria-label="The question">
          <div className="hundred-banner-text">
            <span className="hundred-eyebrow">
              {active.status === "polling"
                ? `Asking ${plural(active.count, "robot")}`
                : active.status === "ready"
                  ? `We asked ${plural(asked, "robot")}. ${summary.answered} answered${summary.dropped > 0 ? `, ${summary.dropped} gave no usable reply twice and ${summary.dropped === 1 ? "counts" : "count"} as no answer` : ""}.`
                  : `We asked ${asked} of ${plural(active.count, "robot")}`}
            </span>
            <h2 className="hundred-ask">{active.question.text}</h2>
            {active.generic ? (
              <p className="kit-note kit-note-warn">
                Scripted stand-in: it has no answers for this question, so these robots drew from a general pool of everyday answers.
                Pick a model in the pill at the top right and ask again to have a model answer it.
              </p>
            ) : active.question.own && active.engineKind === "scripted" ? (
              <p className="kit-note kit-note-warn">
                Scripted stand-in: it did not read this question. It spotted a word it knows from a bundled question, and these
                robots gave the answers written for that one. Pick a model in the pill at the top right and ask again to have a model
                answer it.
              </p>
            ) : active.question.own ? (
              <p className="kit-note">
                Your own question: the robots know nothing about your family, your office or your friends, so what they say about
                them is guesses.
              </p>
            ) : null}
          </div>
          <button type="button" className="btn btn-sm btn-ghost" onClick={toSetup}>
            <RotateCcw size={13} aria-hidden /> New question
          </button>
        </section>
      ) : null}

      {view === "floor" && active && summary ? (
        <Panel title="The polling floor" hint={`polled by ${active.engineLabel}`}>
          <div className="kit-stack">
            {active.status === "polling" ? (
              <div className="hundred-busy">
                <div className="hundred-grow">
                  <Progress done={asked} total={active.count} label="Robots asked" />
                  {active.engineKind !== "scripted" ? (
                    <span className="kit-note">{waitText(secondsLeft(active.ms, asked, summary.waiting))}</span>
                  ) : null}
                </div>
                <button type="button" className="btn btn-danger" onClick={() => stopPoll(active.id)}>
                  <Square size={13} aria-hidden /> Stop
                </button>
              </div>
            ) : active.status === "merging" ? (
              <div className="hundred-busy">
                <span className="kit-note hundred-grow" role="status">
                  All robots asked. Merging the answers that mean the same: code first, then the model for pairs that look alike.
                </span>
                <button type="button" className="btn btn-danger" onClick={() => stopPoll(active.id)}>
                  <Square size={13} aria-hidden /> Stop and use the tally as it is
                </button>
              </div>
            ) : active.status === "ready" ? (
              <div className="hundred-busy">
                <span className="kit-note hundred-grow" role="status">
                  The board is made.
                </span>
                <button type="button" className="btn btn-primary" onClick={() => beginRound(active.id)}>
                  <Play size={14} aria-hidden /> Start the round
                </button>
              </div>
            ) : (
              <div className="hundred-stopped" role="status">
                <p>
                  <strong>
                    {active.status !== "failed"
                      ? "Polling stopped."
                      : summary.waiting === 0
                        ? "No board could be made."
                        : "The model stopped answering."}
                  </strong>{" "}
                  {active.error ? `${active.error} ` : ""}
                  {asked} of {active.count} robots were asked, and {plural(summary.answered, "answer")} came in.
                  {sameEngine ? "" : ` The model changed since: this poll was made by ${active.engineLabel}.`}
                </p>
                <div className="kit-row">
                  {sameEngine && summary.waiting > 0 ? (
                    <button type="button" className="btn btn-primary" onClick={() => void drive(active.id, "poll")}>
                      <Play size={14} aria-hidden /> Carry on with the other {summary.waiting}
                    </button>
                  ) : null}
                  {summary.answered >= MIN_ANSWERS ? (
                    <button
                      type="button"
                      className={sameEngine && summary.waiting > 0 ? "btn" : "btn btn-primary"}
                      onClick={() => void drive(active.id, "board")}
                    >
                      Make the board from these {summary.answered}
                    </button>
                  ) : (
                    <span className="kit-note">A board needs at least {MIN_ANSWERS} answers.</span>
                  )}
                  <button type="button" className="btn btn-ghost" onClick={() => startActive(active.question, active.count)}>
                    <RotateCcw size={13} aria-hidden /> Start over{sameEngine ? "" : " with the model picked now"}
                  </button>
                </div>
              </div>
            )}

            <div className="hundred-cols">
              <div className="kit-stack">
                <Floor robots={active.robots} hide={hide} />
                <FloorLegend robots={active.robots} ranked={false} />
                <Feed items={active.feed} hide={hide} />
              </div>
              <div className="kit-stack">
                <h3 className="hundred-sub">
                  The tally so far <span className="hundred-sub-hint">words by the model, counts by code</span>
                </h3>
                {hide ? (
                  <p className="kit-note">
                    Hidden until the round ends. {plural(summary.answered, "robot")} answered so far, {plural(summary.thrown, "reply", "replies")}{" "}
                    thrown out.
                  </p>
                ) : (
                  <Tally buckets={active.buckets} robots={active.robots} />
                )}
                {active.status === "merging" && !hide ? (
                  <MergeNotes notes={active.notes} left={0} unchecked={0} calls={mergeCallsSoFar} busy />
                ) : null}
              </div>
            </div>
          </div>
        </Panel>
      ) : null}

      {round && active && summary ? (
        <div className="hundred-cols hundred-cols-board">
          <Panel title="The board" hint="the top answers, most robots first">
            <div className="kit-stack">
              <Board
                game={round}
                names={shownNames}
                // The replies as the model wrote them go behind the tiles only once the round is over:
                // a reply can name an answer that is still hidden.
                details={tileDetails(round.tiles, active.buckets, active.notes, round.stage === "over" ? repliesOf(active.robots) : undefined)}
              />
              <p className="kit-note">
                An answer is worth the number of robots that gave it.{" "}
                {round.tiles.some((tile) => tile.points < 2)
                  ? "Fewer than three answers came from two robots or more, so the board was filled up to three with answers one robot gave."
                  : "It takes two robots to make the board."}
                {round.stage === "over" ? "" : " Type a guess: a hit turns a tile over."} Open a turned-over tile to see every wording
                that was merged into it, and who merged them: code by spelling, or the model by a yes that code logged. Once the
                round is over it also gives the replies as the model wrote them.
              </p>
            </div>
          </Panel>

          <Panel title={`Round ${roundNo}`} hint={`${MAX_STRIKES} strikes, then the other team may steal`}>
            <div className="kit-stack">
              <Scoreboard game={round} names={shownNames} clock={clockLeft} />

              {told && lastTurn ? (
                <div className={`hundred-verdict hundred-verdict-${told.tone}`} role="status">
                  <span className="hundred-verdict-head">
                    <strong>{shownNames[lastTurn.team]}</strong>
                    {"by" in lastTurn.outcome && lastTurn.outcome.by === "model" ? (
                      <Badge tone="violet">the model judged</Badge>
                    ) : (
                      <Badge tone="emerald">code decided</Badge>
                    )}
                  </span>
                  <span>
                    {told.text}
                    {round.stage === "steal" && lastTurn.stage === "guessing"
                      ? ` ${shownNames[otherTeam(round.builder)]} gets one guess to steal the pot.`
                      : ""}
                  </span>
                </div>
              ) : null}
              {notice ? (
                <p className={notice.tone === "warn" ? "kit-note kit-note-warn" : "kit-note"} role="status">
                  {notice.text}
                </p>
              ) : null}

              {round.stage === "over" ? (
                <div className="hundred-outcome">
                  <p>
                    <strong>{round.banked ? describeBank(round.banked, shownNames) : "The round is over."}</strong>
                  </p>
                  <div className="kit-row">
                    {ahead ? (
                      <button type="button" className="btn btn-primary" onClick={playNext}>
                        <SkipForward size={14} aria-hidden /> Next question
                      </button>
                    ) : (
                      <button type="button" className="btn btn-primary" onClick={toSetup}>
                        <SkipForward size={14} aria-hidden /> Pick the next question
                      </button>
                    )}
                    <button type="button" className="btn" onClick={() => startActive(active.question, active.count)}>
                      <RotateCcw size={13} aria-hidden /> Ask this one again
                    </button>
                    {ahead ? (
                      <button type="button" className="btn btn-ghost" onClick={toSetup}>
                        Write your own
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : (
                <>
                  <form className="hundred-guess" onSubmit={onGuess}>
                    <label className="kit-field hundred-grow" htmlFor="hundred-guess">
                      {shownNames[round.control]}: {round.stage === "steal" ? "one guess to steal the pot" : "guess an answer on the board"}
                      <input
                        id="hundred-guess"
                        ref={guessRef}
                        className="kit-input"
                        value={guess}
                        maxLength={GUESS_MAX}
                        placeholder="one to three words"
                        autoComplete="off"
                        disabled={judging !== null}
                        onChange={(event) => setGuess(event.target.value)}
                      />
                    </label>
                    <button type="submit" className="btn btn-primary" disabled={judging !== null || !guess.trim()}>
                      Guess
                    </button>
                  </form>

                  {judging ? (
                    <div className="hundred-busy">
                      <span className="kit-note hundred-grow" role="status">
                        Judging "{judging.text}"
                        {judging.total > 0
                          ? `: its spelling settles nothing, so the model is asked yes or no for one tile at a time (${judging.step} of at most ${judging.total}).`
                          : "."}
                      </span>
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => judgeRef.current?.abort()}>
                        <Square size={12} aria-hidden /> Stop
                      </button>
                    </div>
                  ) : (
                    <div className="hundred-tries">
                      {active.question.tries.length > 0 ? (
                        <>
                          <span className="kit-note">Or try one:</span>
                          <div className="kit-chips">
                            {active.question.tries.map((text) => (
                              <button key={text} type="button" className="kit-chip" onClick={() => void submitGuess(text)}>
                                {text}
                              </button>
                            ))}
                          </div>
                        </>
                      ) : null}
                      <button type="button" className="btn btn-sm btn-ghost hundred-end" onClick={revealAll}>
                        End the round and show the answers
                      </button>
                    </div>
                  )}
                </>
              )}

              <TurnList game={round} names={shownNames} />
            </div>
          </Panel>
        </div>
      ) : null}

      {view === "over" && active ? (
        <Panel title="Strangest answers" hint="given by one robot only">
          <Strangest oddities={strangest(active.buckets, active.tiles)} />
        </Panel>
      ) : null}

      {round && active && summary ? (
        <Panel
          title="The robot poll"
          hint={`what the robots said, polled by ${active.engineLabel}`}
          actions={
            view === "play" && !secret ? (
              <button type="button" className="btn btn-sm btn-ghost" aria-expanded={surveyOpen} onClick={() => setSurveyOpen((open) => !open)}>
                {surveyOpen ? "Fold away" : "Show it (spoils the board)"}
              </button>
            ) : undefined
          }
        >
          <div className="kit-stack">
            {/* The counts spoil nothing, so they show all through the round. */}
            <div className="kit-stats">
              <Stat
                label="Robots asked"
                value={asked}
                hint={summary.waiting > 0 ? `of ${active.count}: polling was stopped early` : `all ${active.count} seats`}
              />
              <Stat label="Answers counted" value={summary.answered} hint={`one a robot, in ${plural(active.buckets.length, "group")}`} />
              <Stat label="Replies thrown out" value={summary.thrown} hint={`${plural(summary.retried, "robot")} answered on the second try`} />
              <Stat label="No answer" value={summary.dropped} hint="robots dropped after two unusable replies" />
              <Stat label="Calls to merge" value={`${active.mergeCalls} of ${MERGE_CALLS_MAX}`} hint="yes or no, look-alikes only" />
            </div>
            {view === "play" && secret ? (
              <p className="kit-note">
                <EyeOff size={12} aria-hidden /> Hidden until the round ends: the floor, the tally, the replies thrown out, the list of
                merges, and the robots' replies in the call log below. A tile a team has found can be opened: it shows what is behind
                that tile and no other.
              </p>
            ) : view === "play" && !surveyOpen ? (
              <p className="kit-note">
                The floor, the tally, the replies thrown out, the list of merges and the robots' replies in the call log are folded
                away so the board stays a surprise. They open when the round ends. A tile a team has found can be opened: it shows
                what is behind that tile and no other.
              </p>
            ) : (
              <>
                <div className="hundred-cols">
                  <div className="kit-stack">
                    <Floor robots={active.robots} hide={false} ranks={ranksByRobot(active.buckets, active.tiles)} />
                    <FloorLegend robots={active.robots} ranked />
                  </div>
                  <Tally buckets={active.buckets} robots={active.robots} tiles={active.tiles} />
                </div>
                <h3 className="hundred-sub">
                  Replies code threw out{" "}
                  <span className="hundred-sub-hint">
                    empty, reads like a refusal, has a word on the crude-word list, or is not an answer of one to three words
                  </span>
                </h3>
                <Thrown robots={active.robots} />
                <p className="kit-note">
                  Two of these checks are word filters, not understanding. The refusal check is a word pattern, so a real answer
                  such as "sorry" or "no idea" is thrown out too. The crude-word filter is a short word list: a reply with a listed
                  word is thrown out and not printed, an innocent use of the word included. The list misses other languages, odd
                  spellings, some longer forms of a listed word, and answers that are unkind without a listed word.
                  {active.engineKind === "scripted" ? " The scripted stand-in writes no listed word, so that filter has nothing to catch here." : ""}
                </p>
                <h3 className="hundred-sub">
                  How the answers were merged <span className="hundred-sub-hint">code first, the model only for look-alikes</span>
                </h3>
                <MergeNotes notes={active.notes} left={active.left} unchecked={active.unchecked} calls={active.mergeCalls} busy={false} />
              </>
            )}
          </div>
        </Panel>
      ) : null}

      {ahead && aheadSummary && view !== "setup" ? (
        <section className="hundred-next" aria-label="Up next">
          <div className="hundred-next-text">
            <span className="hundred-eyebrow">Up next, polled in the background while you play</span>
            <strong>{ahead.question.text}</strong>
            {ahead.status === "polling" ? (
              <Progress done={aheadSummary.answered + aheadSummary.dropped} total={ahead.count} label="Robots asked" />
            ) : (
              <span className="kit-note" role="status">
                {ahead.status === "merging"
                  ? "Merging the answers."
                  : ahead.status === "ready"
                    ? `Ready: ${plural(aheadSummary.answered, "robot")} answered. What they said, and the calls it took, stay out of sight until you play it.`
                    : `${
                        ahead.status === "failed"
                          ? `The model stopped answering${ahead.error ? ` (${ahead.error})` : ""}.`
                          : aheadPaused
                            ? "Paused while the robots answer the question on screen. It carries on when the round starts."
                            : "Stopped."
                      } ${aheadSummary.answered + aheadSummary.dropped} of ${ahead.count} robots were asked.${
                        ahead.engineKey === engineKey ? "" : ` It was polled by ${ahead.engineLabel}: the model changed since, so it is polled afresh when you play it.`
                      }`}
              </span>
            )}
          </div>
          <div className="kit-row">
            {ahead.status === "polling" || ahead.status === "merging" ? (
              <button type="button" className="btn btn-sm" onClick={() => stopPoll(ahead.id)}>
                <Square size={12} aria-hidden /> Stop
              </button>
            ) : null}
            {(ahead.status === "stopped" || ahead.status === "failed") && ahead.engineKey === engineKey ? (
              <button type="button" className="btn btn-sm" onClick={() => void drive(ahead.id, "poll")}>
                <Play size={12} aria-hidden /> Carry on
              </button>
            ) : null}
          </div>
        </section>
      ) : null}

      {view === "setup" ? (
        <Panel title="The board" hint="counted from the robots' replies">
          <div className="kit-stack">
            <BlankBoard />
            <p className="kit-note">
              Ask the robots and the top answers appear here, hidden, each worth the number of robots that gave it. One team guesses
              until it has {MAX_STRIKES} strikes, then the other gets one guess to steal the pot; the teams swap who starts each round. No
              board is stored in this page: each one is counted from the replies.
            </p>
            <p className="kit-note">
              Every robot is the same small model with a different hat on (with no model loaded, the same hand-written stand-in). A
              hundred answers from one small model with different hats are not a hundred independent opinions: the board shows what
              that model tends to say, and it is a game, not a finding.
            </p>
            <p className="kit-note">
              Before an answer can reach the board, code throws out a reply with a word on its crude-word list and asks that robot
              once more; after a second unusable reply the robot counts as no answer. The filter is a short word list, not
              moderation.
            </p>
          </div>
        </Panel>
      ) : null}

      <CallLog entries={entries} title="What the model was asked, and what code did with each reply" />
    </>
  );
}
