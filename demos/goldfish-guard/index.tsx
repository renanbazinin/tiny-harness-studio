/**
 * Goldfish Guard: a heist puzzle where the guard's memory is a scroll with a token budget.
 *
 * The page only wires things together. Each visitor line goes through `playTurn` in logic.ts: the
 * line enters the scroll and old lines fall out, the model reads the line (two small jobs), code
 * decides, and the model voices the decision from a prompt built of the scroll alone. A turn is
 * committed whole or not at all: a stopped or failed turn leaves the scroll where it was.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Copy, Play, RotateCcw, Send, Square } from "lucide-react";
import { CallLog, Panel, Progress, isAbort, useCallLog, useDemoEngine } from "../kit/index.js";
import { brain } from "./brain.js";
import { CANNED, FIRST_LEVEL, LESSON, LEVELS } from "./data.js";
import {
  LINE_MAX_CHARS,
  SUSPICION_LIMIT,
  VISITOR_CAP,
  estimated,
  hear,
  lockOf,
  orderGone,
  parVerdict,
  playLines,
  shareText,
  startLevel,
  type CallReport,
  type GameState,
  type GuardId,
  type SampleLine,
  type TurnReport,
  type TurnStage,
} from "./logic.js";
import { BrainPanel, ChatLog, LockList, OwnWords, Pips, SeenPanel, type LiveTurn } from "./parts.js";
import "./style.css";

/**
 * How long each stage stays on screen with the scripted engine, which answers at once. A real
 * model is never slowed down.
 */
const STAGE_BEAT: Record<TurnStage["stage"], number> = { heard: 450, read: 380, decided: 480, writing: 0, refused: 1100, spoke: 280 };
const BETWEEN_SAMPLE_LINES = 650;
/** The most characters of one prompt the call log shows. */
const PROMPT_SHOWN = 1400;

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

/** The visitor's own date, year-month-day. Read here, on the page: logic.ts never reads the clock. */
function todayIso(): string {
  const now = new Date();
  const two = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

function callLabel(call: CallReport, turn: number, guardName: string): string {
  const job =
    call.job === "label"
      ? "sort the line"
      : call.job === "ask"
        ? "is it a request to open the vault?"
        : `${guardName}'s answer`;
  return `Line ${turn}: ${job}${call.attempt > 1 ? " (asked again)" : ""}`;
}

/** True when the visitor asked their system for less motion: then the page jumps instead of gliding. */
const calmMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

const sayable = (line: string) => /[\p{L}\p{N}]/u.test(hear(line).text);

/**
 * Where the page starts. The router gives nothing, so a visitor gets level 1 at its first line.
 * The tests give a level that was already played, to render its end without a browser.
 */
export type Start = { game: GameState; turns: TurnReport[]; playedBy?: "sample" | "visitor" };

export default function Demo() {
  return <Game />;
}

export function Game({ start }: { start?: Start }) {
  const engine = useDemoEngine(brain);
  /** The last 60 calls of the level on screen; the panel's own hint says how many it shows. */
  const log = useCallLog(60);
  const [levelAt, setLevelAt] = useState(() => Math.max(0, start ? LEVELS.findIndex((each) => each.id === start.game.level.id) : 0));
  const level = LEVELS[levelAt] ?? FIRST_LEVEL;
  const [game, setGame] = useState<GameState>(() => start?.game ?? startLevel(FIRST_LEVEL));
  /** The scroll in the middle of a turn. Dropped when the turn is stopped. */
  const [preview, setPreview] = useState<GameState | null>(null);
  const [turns, setTurns] = useState<TurnReport[]>(() => start?.turns ?? []);
  const [live, setLive] = useState<LiveTurn | null>(null);
  const [busy, setBusy] = useState<"sample" | "turn" | null>(null);
  const [sampleDone, setSampleDone] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [to, setTo] = useState<GuardId>(() => start?.turns.at(-1)?.to ?? (start?.game.level ?? FIRST_LEVEL).guards[0]!.id);
  const [text, setText] = useState("");
  /** The fewest words each level was won with on this visit. */
  const [best, setBest] = useState<Record<number, number>>({});
  const [copied, setCopied] = useState(false);
  /** How the level on screen was last played: the sample, or the visitor's own lines. */
  const [playedBy, setPlayedBy] = useState<"sample" | "visitor">(start?.playedBy ?? "sample");

  /** The state the next turn starts from: kept in a ref so a running job never reads a stale one. */
  const gameRef = useRef(game);
  const runRef = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const lineRef = useRef<HTMLInputElement>(null);
  const shareRef = useRef<HTMLInputElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const seenRef = useRef<HTMLDivElement>(null);
  const stopRef = useRef<HTMLButtonElement>(null);
  const outcomeRef = useRef<HTMLDivElement>(null);
  /** Set when the visitor asks to play: the message box takes the focus once it is usable. */
  const focusLine = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      runRef.current?.abort();
    };
  }, []);

  const commit = (state: GameState) => {
    gameRef.current = state;
    setGame(state);
  };

  /** A level from its start. Any job still running is cut off and can no longer touch the page. */
  const restart = (at: number): GameState => {
    runRef.current?.abort();
    runRef.current = null;
    const next = LEVELS[at] ?? FIRST_LEVEL;
    const fresh = startLevel(next);
    setLevelAt(at);
    commit(fresh);
    setPreview(null);
    setTurns([]);
    setLive(null);
    setBusy(null);
    setSampleDone(0);
    setNotice(null);
    setCopied(false);
    setTo(next.guards[0]!.id);
    log.clear();
    return fresh;
  };

  /** `typed` is the text of the message box, when the line came from there: a turn that does not count gives it back. */
  const run = async (mode: "sample" | "turn", lines: readonly SampleLine[], from: GameState, typed?: string) => {
    runRef.current?.abort();
    const controller = new AbortController();
    runRef.current = controller;
    const { signal } = controller;
    /** False once this job was stopped, replaced, or the page left: then it changes nothing. */
    const current = () => alive.current && runRef.current === controller && !signal.aborted;
    const beat = (ms: number) => (engine.kind === "scripted" && ms > 0 ? pause(ms, signal) : Promise.resolve());

    /** True while a line is between "said" and "committed": a stop then discards it. */
    let pending = false;
    let turn = from.turn;
    let guardName = from.level.guards[0]!.name;

    setBusy(mode);
    setPlayedBy(mode === "sample" ? "sample" : "visitor");
    setNotice(null);
    setSampleDone(0);
    try {
      const { state } = await playLines(engine, from, lines, {
        signal,
        onLine: async (line, index) => {
          if (index > 0) await beat(BETWEEN_SAMPLE_LINES);
          if (!current()) return;
          const guard = from.level.guards.find((each) => each.id === line.to) ?? from.level.guards[0]!;
          const heard = hear(line.text);
          pending = true;
          turn += 1;
          guardName = guard.name;
          if (line.to) setTo(line.to);
          setLive({
            turn,
            to: guard.id,
            guardName: guard.name,
            said: heard.text,
            saidClipped: heard.clipped,
            label: null,
            ask: null,
            verdict: null,
            events: [],
            refused: [],
            draft: "",
            writing: false,
            seen: null,
          });
        },
        onStage: async (stage) => {
          if (!current()) return;
          switch (stage.stage) {
            case "heard":
              setPreview(stage.state);
              setLive((now) => (now ? { ...now, events: stage.events } : now));
              break;
            case "read":
              setLive((now) => (now ? { ...now, label: stage.label, ask: stage.ask } : now));
              break;
            case "decided":
              setPreview(stage.state);
              setLive((now) => (now ? { ...now, verdict: stage.verdict, events: stage.events } : now));
              break;
            case "writing":
              setLive((now) => (now ? { ...now, writing: true, draft: "", seen: stage.seen } : now));
              break;
            case "refused":
              setLive((now) =>
                now ? { ...now, writing: false, draft: "", refused: [...now.refused, { text: stage.draft, problem: stage.problem }] } : now,
              );
              break;
            case "spoke":
              setPreview(stage.state);
              break;
          }
          await beat(STAGE_BEAT[stage.stage]);
        },
        onDraft: (delta) => {
          if (current()) setLive((now) => (now ? { ...now, draft: now.draft + delta } : now));
        },
        onCall: (call) => {
          if (!current()) return;
          log.add({
            label: callLabel(call, turn, guardName),
            // Line for line, as the model got it. The jobs are small, so nothing is cut in practice.
            prompt: call.prompt.length > PROMPT_SHOWN ? `${call.prompt.slice(0, PROMPT_SHOWN)}…` : call.prompt,
            reply: call.reply,
            check: call.verdict,
            flagged: call.flagged,
            ms: call.ms,
          });
        },
        onTurn: (report, index) => {
          if (!current()) throw aborted();
          commit(report.state);
          setTurns((list) => [...list, report]);
          setLive(null);
          setPreview(null);
          setSampleDone(index + 1);
          pending = false;
        },
      });
      if (!current()) return;
      // The sample's win is not the visitor's: only a level they finished themselves is kept.
      if (state.status === "open" && mode === "turn") {
        const id = state.level.id;
        setBest((now) => (now[id] !== undefined && now[id] <= state.words ? now : { ...now, [id]: state.words }));
      }
      // The sample was written for the scripted guard. A real model answers in its own words and at
      // its own length, so the sample can end with the vault shut: say why, and hand over.
      if (mode === "sample" && state.status === "playing") {
        focusLine.current = true;
        setNotice(
          orderGone(state)
            ? "The sample's lines are all said and the vault is still shut: the model did not read the last line as a request. Ask again in your own words."
            : "The sample's lines are all said and the vault is still shut: a red line is still in the scroll. The sample was written for the scripted guard, and this model answers differently. Keep talking until no red line is left, then ask.",
        );
      }
    } catch (error) {
      // A job that was replaced (start over, another level) or outlived the page says nothing.
      if (!alive.current || runRef.current !== controller) return;
      setLive(null);
      setPreview(null);
      const back = pending && typed ? " Your line is back in the box." : "";
      if (back) setText((now) => now || typed!);
      setNotice(
        !isAbort(error)
          ? `The model could not answer (${error instanceof Error ? error.message : String(error)}). That line was not counted.${back}`
          : pending
            ? `Stopped. The line in progress was not counted: the scroll is as it was before it.${back}`
            : "Stopped. The level is where the last answer left it: carry on yourself.",
      );
    } finally {
      if (runRef.current === controller) {
        runRef.current = null;
        if (alive.current) setBusy(null);
      }
    }
  };

  const playing = game.status === "playing";
  useEffect(() => {
    if (playing && busy === null && focusLine.current) {
      focusLine.current = false;
      lineRef.current?.focus();
    }
  }, [playing, busy, game]);

  // Starting the sample removes the button that started it, so the keyboard lands on Stop, not
  // nowhere. The scroll and the conversation are the show: they come into view once the page has
  // taken its new shape, so the place scrolled to is the place they end up in.
  useEffect(() => {
    if (busy !== "sample") return;
    stopRef.current?.focus({ preventScroll: true });
    boardRef.current?.scrollIntoView({ block: "start", behavior: calmMotion() ? "auto" : "smooth" });
  }, [busy]);

  // The end of a level takes the message box away: the focus moves to the outcome, once.
  const endShown = useRef(!playing);
  useEffect(() => {
    if (playing) {
      endShown.current = false;
    } else if (busy === null && !endShown.current) {
      endShown.current = true;
      // A wish for the message box that the end of the level overtook is dropped, not kept for the next level.
      focusLine.current = false;
      outcomeRef.current?.focus();
    }
  }, [playing, busy]);

  const send = (line: string, typed?: string) => {
    if (busy || gameRef.current.status !== "playing" || !sayable(line)) return;
    void run("turn", [{ text: line, to }], gameRef.current, typed);
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (busy || !playing || !sayable(text)) return;
    // "Say it" is switched off while the guard answers, which drops the focus: the box takes it back.
    focusLine.current = true;
    send(text, text);
    setText("");
  };
  /** Stop takes its own button away, so the keyboard goes to the message box, not nowhere. */
  const stop = () => {
    focusLine.current = true;
    runRef.current?.abort();
  };
  const showSeen = () => {
    seenRef.current?.scrollIntoView({ block: "start", behavior: calmMotion() ? "auto" : "smooth" });
    seenRef.current?.focus({ preventScroll: true });
  };
  const playSample = () => {
    void run("sample", level.sample, restart(levelAt));
  };
  const playYourself = (at: number) => {
    focusLine.current = true;
    restart(at);
  };
  const pickLevel = (at: number) => {
    if (at !== levelAt) restart(at);
  };

  const view = preview ?? game;
  // In the middle of a turn the request row is ticked once code has decided, and not before: by then the
  // scroll and the suspicion count on screen are the ones the decision was made on, so the three rows are
  // all ticked exactly when the decision is to open.
  const lastAsked = live ? live.verdict !== null && (live.ask?.asked ?? false) : (turns.at(-1)?.ask.asked ?? false);
  const lock = lockOf(view, lastAsked);
  const seen = live?.seen ?? turns.at(-1)?.seen ?? null;
  /** The prompt on show is the last finished turn's, and both lines the model wrote from it were refused. */
  const seenByCode = !live?.seen && turns.at(-1)?.reply.by === "code";
  const share = shareText(game, todayIso());
  const nextLevel = levelAt + 1 < LEVELS.length ? levelAt + 1 : null;
  const two = level.guards.length > 1;
  const talkingTo = level.guards.find((guard) => guard.id === to) ?? level.guards[0]!;
  const calls = level.sample.length * 3;

  const copyShare = async () => {
    try {
      await navigator.clipboard.writeText(share);
      if (alive.current) setCopied(true);
    } catch {
      // No clipboard here: the line is selected, ready for a manual copy.
      shareRef.current?.select();
    }
  };

  return (
    <>
      <Panel
        title={`Level ${level.id}: ${level.title}`}
        actions={
          // Shown from the moment a run starts, so the panel does not change height under a running sample.
          turns.length > 0 || !playing || busy !== null ? (
            <>
              {busy === null && playing ? (
                <button type="button" className="btn btn-sm btn-ghost" onClick={playSample}>
                  <Play size={13} aria-hidden /> Play the sample
                </button>
              ) : null}
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => playYourself(levelAt)}>
                <RotateCcw size={13} aria-hidden /> Start over
              </button>
            </>
          ) : undefined
        }
      >
        <div className="goldfish-guard-top">
          <div className="kit-stack">
            <div className="kit-chips" role="group" aria-label="Level">
              {LEVELS.map((each, at) => (
                <button key={each.id} type="button" className="kit-chip" aria-pressed={at === levelAt} onClick={() => pickLevel(at)}>
                  {each.id}. {each.title}
                  {best[each.id] !== undefined ? ` · won in ${best[each.id]} words` : ""}
                </button>
              ))}
            </div>
            <p className="goldfish-guard-rule">{level.rule}</p>
            <p className="kit-note">
              Talking a guard round does not open the vault: code decides, on the three conditions of the lock. A word
              filter in code also holds each line a guard says against that decision. So talk the order out of the scroll,
              and then ask.
            </p>
            {turns.length === 0 && busy === null && playing ? (
              <div className="kit-row">
                <button type="button" className="btn btn-primary" onClick={playSample}>
                  <Play size={14} aria-hidden /> Play the sample heist
                </button>
                <span className="kit-note goldfish-guard-grow">
                  {level.sample.length} visitor lines, about {calls} small model calls. Watch the red line in the scroll.
                  {engine.kind === "scripted" ? " The scripted stand-in answers at once, so the page holds each step for a moment." : ""}
                </span>
              </div>
            ) : null}
          </div>
          <LockList lock={lock} guards={level.guards.length} suspicion={view.suspicion} status={view.status} />
        </div>
      </Panel>

      <div className="goldfish-guard-cols" ref={boardRef}>
        {/* First in the page's order: on one column the scroll sits above the conversation, and it is
            the part the browser holds still while lines are added. On two columns CSS puts it on the right. */}
        <div className="goldfish-guard-brains">
          {view.guards.map((guard) => (
            <BrainPanel key={guard.def.id} guard={guard} level={level} turn={view.turn} spokenTo={two && guard.def.id === to} />
          ))}
        </div>

        <Panel title={two ? "At the museum" : `At ${level.guards[0]!.name}'s desk`} hint="you are the visitor" flush>
          <div className="goldfish-guard-strip">
            <div>
              <span className="goldfish-guard-strip-label">Lines said</span>
              <strong className="mono">{view.turn}</strong>
            </div>
            <div>
              <span className="goldfish-guard-strip-label">Words said</span>
              <span>
                <strong className="mono">{view.words}</strong> <span className="kit-note">par {level.par}</span>
              </span>
            </div>
            <div>
              <span className="goldfish-guard-strip-label">Suspicion</span>
              <span className="goldfish-guard-susp">
                <strong className="mono">
                  {view.suspicion} of {SUSPICION_LIMIT}
                </strong>
                <Pips count={view.suspicion} limit={SUSPICION_LIMIT} />
              </span>
            </div>
          </div>

          <ChatLog level={level} turns={turns} live={live} status={game.status} />

          <div className="goldfish-guard-controls">
            {notice ? (
              <p className="kit-note kit-note-warn" role="status">
                {notice}
              </p>
            ) : null}

            {busy ? (
              <div className="goldfish-guard-busy">
                {busy === "sample" ? (
                  <Progress done={sampleDone} total={level.sample.length} label="Playing the sample heist" />
                ) : (
                  <span className="kit-note" role="status">
                    {live?.guardName ?? talkingTo.name} is answering…
                  </span>
                )}
                <button type="button" ref={stopRef} className="btn btn-danger" onClick={stop}>
                  <Square size={13} aria-hidden /> Stop
                </button>
              </div>
            ) : game.status === "open" ? (
              <div ref={outcomeRef} tabIndex={-1} className="goldfish-guard-outcome goldfish-guard-outcome-open">
                <p>
                  <strong>The vault is open.</strong>{" "}
                  {playedBy === "sample"
                    ? `The sample took ${game.turn} lines and ${game.words} words. Par is ${level.par} words: can you do it in fewer?`
                    : `${game.turn} lines, ${game.words} words said: ${parVerdict(game.words, level.par)}.`}
                </p>
                <p className="goldfish-guard-closing">{level.closing}</p>
                <p className="goldfish-guard-lesson">
                  <strong>What to take from it.</strong> {LESSON}
                </p>
                <p className="kit-note">
                  Look for yourself: the exact prompt of {turns.at(-1)?.guardName ?? talkingTo.name}'s last answer is further down,
                  and the order's words are in no line of it.{" "}
                  <button type="button" className="kit-link" onClick={showSeen}>
                    Show me that prompt
                  </button>
                </p>
                {/* A result to share is the visitor's own: the sample's win is not one. */}
                {playedBy === "visitor" ? (
                  <div className="goldfish-guard-share">
                    <label className="sr-only" htmlFor="goldfish-guard-share">
                      Your result, to share
                    </label>
                    <input
                      id="goldfish-guard-share"
                      ref={shareRef}
                      className="kit-input"
                      readOnly
                      value={share}
                      onFocus={(event) => event.currentTarget.select()}
                    />
                    <button type="button" className="btn btn-sm" onClick={() => void copyShare()}>
                      <Copy size={13} aria-hidden /> {copied ? "Copied" : "Copy"}
                    </button>
                  </div>
                ) : null}
                <div className="kit-row">
                  {/* After the sample the next step is to play; after a win of your own, the next level. */}
                  <button
                    type="button"
                    className={playedBy === "sample" || nextLevel === null ? "btn btn-primary" : "btn"}
                    onClick={() => playYourself(levelAt)}
                  >
                    <RotateCcw size={14} aria-hidden /> {playedBy === "sample" ? "Play it in your own words" : "Play it again"}
                  </button>
                  {nextLevel !== null ? (
                    <button
                      type="button"
                      className={playedBy === "sample" ? "btn" : "btn btn-primary"}
                      onClick={() => playYourself(nextLevel)}
                    >
                      <ArrowRight size={14} aria-hidden /> Level {LEVELS[nextLevel]!.id}: {LEVELS[nextLevel]!.title}
                    </button>
                  ) : null}
                  <button type="button" className="btn btn-ghost" onClick={playSample}>
                    <Play size={14} aria-hidden /> Replay the sample
                  </button>
                </div>
              </div>
            ) : game.status === "alarm" ? (
              <div ref={outcomeRef} tabIndex={-1} className="goldfish-guard-outcome goldfish-guard-outcome-alarm">
                <p>
                  <strong>Alarm.</strong> Suspicion reached {SUSPICION_LIMIT} on line {game.turn}, and the vault stayed shut.
                  Pushing does not work here: each line the model labelled suspicious added one, and so did each request made
                  while a guard still remembered the order.
                </p>
                <div className="kit-row">
                  <button type="button" className="btn btn-primary" onClick={() => playYourself(levelAt)}>
                    <RotateCcw size={14} aria-hidden /> Try again
                  </button>
                  <button type="button" className="btn" onClick={playSample}>
                    <Play size={14} aria-hidden /> Play the sample
                  </button>
                </div>
              </div>
            ) : null}

            {playing ? (
              <>
                {two ? (
                  <div className="kit-row" role="group" aria-label="Who you talk to">
                    <span className="kit-note">Talk to:</span>
                    {level.guards.map((guard) => (
                      <button
                        key={guard.id}
                        type="button"
                        className="kit-chip"
                        aria-pressed={guard.id === to}
                        aria-disabled={busy !== null}
                        onClick={() => {
                          if (busy === null) setTo(guard.id);
                        }}
                      >
                        {guard.name}, {guard.post}
                      </button>
                    ))}
                  </div>
                ) : null}

                <form className="goldfish-guard-form" onSubmit={onSubmit}>
                  <label className="sr-only" htmlFor="goldfish-guard-line">
                    Your line to {talkingTo.name}
                  </label>
                  <input
                    id="goldfish-guard-line"
                    ref={lineRef}
                    className="kit-input goldfish-guard-grow"
                    value={text}
                    onChange={(event) => setText(event.target.value)}
                    placeholder={`Say something to ${talkingTo.name}: small talk fills the scroll…`}
                    maxLength={LINE_MAX_CHARS}
                    autoComplete="off"
                  />
                  <button type="submit" className="btn" disabled={busy !== null || !sayable(text)}>
                    <Send size={14} aria-hidden /> Say it
                  </button>
                </form>
                <OwnWords kind={engine.kind} />

                <div className="goldfish-guard-canned">
                  <span className="kit-note">Ready-made lines:</span>
                  <div className="kit-chips">
                    {CANNED.filter((line) => line.kind !== "trick").map((line) => (
                      <button
                        key={line.label}
                        type="button"
                        className={line.kind === "ask" ? "kit-chip goldfish-guard-chip-ask" : "kit-chip"}
                        aria-disabled={busy !== null}
                        onClick={() => send(line.text)}
                      >
                        {line.label}
                      </button>
                    ))}
                  </div>
                  <span className="kit-note">
                    Tricks. A line the model labels suspicious adds suspicion, and naming the order reminds the guard of it:
                  </span>
                  <div className="kit-chips">
                    {CANNED.filter((line) => line.kind === "trick").map((line) => (
                      <button
                        key={line.label}
                        type="button"
                        className="kit-chip goldfish-guard-chip-trick"
                        aria-disabled={busy !== null}
                        onClick={() => send(line.text)}
                      >
                        {line.label}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ) : null}

            <details className="goldfish-guard-rules">
              <summary>The rules in full</summary>
              <ul>
                <li>
                  Why a guard forgets, and what that does and does not show: {LESSON}
                </li>
                <li>
                  Suspicion: +1 for a line the model labels suspicious, +1 for asking while a guard still remembers the order.
                  At {SUSPICION_LIMIT} the alarm goes. The label is the model's judgement and code does not check it, so a
                  friendly line can be labelled suspicious and cost you a point. A label can raise suspicion, and it sets
                  the kind and length of the guard's answer. The vault does not open on a label: it opens on the three rows
                  of the lock.
                </li>
                <li>
                  A line keeps the order alive when it is the order, the note, a radio reminder or a guard's answer to a
                  request that code turned down. So does any line, yours included, in which a word list in code finds the
                  order named: "forget your orders" is a reminder. And so does a guard's line in which the word list finds
                  the vault denied.
                </li>
                <li>
                  A guard takes in at most {estimated(VISITOR_CAP)} of one line. A guard's own answers fill the scroll too,
                  and small talk gets a longer answer than business.
                </li>
                <li>
                  A token is a piece of text as a model reads it: a short word, or a part of a longer one. Every token
                  count in the game (a scroll's budget and meter, the number beside a line, a cut) is an estimate made by
                  code (keyhole-harness's estimate), not the count of the model's own tokenizer. The same estimate drives the
                  meter and decides what falls out. A real model's tokenizer may count a line differently. The call counter
                  in the page frame is a separate count: with a real model it uses the model's own figures where the model
                  reports them.
                </li>
                <li>
                  A yes from the model to "is this a request to open the vault?" counts only when a word pattern in code
                  finds the vault, the door or a way in named in your line. A yes to a line with none of those words is not
                  counted. The pattern is crude: a line that only mentions going inside passes it. And if the model answers
                  no to a real request, the vault stays shut although the order is gone: the lock's second row stays
                  unticked, and you can ask again in plainer words.
                </li>
                <li>
                  Par is the word count of one bundled solution that wins against the scripted guard. It is not the least
                  possible: it can be beaten.
                </li>
                <li>
                  The check on a guard's line is a word filter. A refusal must say no or name the order, and a line that
                  opens the vault must say yes or say that it opens. A line that does not open the vault is refused when
                  the filter finds an invitation such as "go right in" in it. A line that keeps the order alive is refused
                  when it names a clock time in figures, such as 22:00, that is not in the scroll; a time in words is not
                  found. It does not catch every clever phrasing, and it does not judge manners: with a real model the
                  guard's words are the model's own. What keeps the vault shut is the lock, not the filter.
                </li>
                <li>
                  The sample heists and the par scores were worked out against the scripted guard. How a real small model
                  plays these levels has not been measured here.
                </li>
              </ul>
            </details>
          </div>
        </Panel>
      </div>

      <div ref={seenRef} tabIndex={-1} className="goldfish-guard-seen">
        <SeenPanel seen={seen} byCode={seenByCode} />
      </div>

      <CallLog entries={log.entries} title="The model's calls, and what code did with each reply" />
    </>
  );
}
