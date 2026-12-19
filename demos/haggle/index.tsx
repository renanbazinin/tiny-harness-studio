/**
 * Haggle Bot: a market stall's page where the customer bargains with the shopkeeper.
 *
 * The page only wires things together. Each customer message goes through `playTurn` in logic.ts:
 * the model names the tactic and writes a line around a {PRICE} slot; code reads the amount, runs
 * the state machine, checks the line and fills in the price. A turn is committed whole or not at
 * all: a stopped or failed turn leaves the price where it was.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { DoorOpen, Handshake, Play, RotateCcw, Send, Square } from "lucide-react";
import { CallLog, Panel, Progress, isAbort, useCallLog, useDemoEngine } from "../kit/index.js";
import { brain } from "./brain.js";
import { ITEMS, SAMPLE_ITEM, SAMPLE_LINES, STALL, cannedLines } from "./data.js";
import {
  LINE_MAX,
  MAX_ROUNDS,
  applyStage,
  dayBefore,
  formatPrice,
  issueTicket,
  leave,
  playTake,
  playTurn,
  startHaggle,
  startLive,
  tableFor,
  ticketCode,
  verifyTicket,
  type CallReport,
  type HaggleState,
  type LiveTurn,
  type StageEvent,
  type Ticket,
  type TillVerdict,
  type TurnHooks,
  type TurnResult,
} from "./logic.js";
import { ChatLog, HoodPanel, StallItems, TicketPanel, TillPanel, type TillTry } from "./parts.js";
import "./style.css";

/**
 * How long each stage stays on screen with the scripted engine, which answers at once. A real
 * model is never slowed down.
 */
const STAGE_BEAT: Record<StageEvent["stage"], number> = { read: 250, tactic: 450, step: 450, refused: 1100, line: 150 };
const BETWEEN_SAMPLE_LINES = 700;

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

/** A call's name in the log. `closing` is true when the customer took the price: no round is used. */
function callLabel(call: CallReport, round: number, closing: boolean): string {
  const job = call.job === "tactic" ? "Name the tactic" : closing ? "Write the closing line" : "Write the line";
  return `${job}${closing ? "" : `, round ${round}`}${call.attempt > 1 ? " (asked again)" : ""}`;
}

type Job = { lines: readonly string[] } | "take";

export default function Demo() {
  const engine = useDemoEngine(brain);
  const log = useCallLog(40);
  const [haggle, setHaggle] = useState<HaggleState>(() => startHaggle(SAMPLE_ITEM, ITEMS));
  const [opening, setOpening] = useState(() => ({ name: haggle.table.name, list: haggle.table.list }));
  const [turns, setTurns] = useState<TurnResult[]>([]);
  const [live, setLive] = useState<LiveTurn | null>(null);
  const [busy, setBusy] = useState<"sample" | "turn" | null>(null);
  const [text, setText] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [reveal, setReveal] = useState(false);
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [tillCode, setTillCode] = useState("");
  const [tillResult, setTillResult] = useState<{ checked: string; verdict: TillVerdict } | null>(null);

  /** The state the next turn starts from: kept in a ref so a running job never reads a stale one. */
  const haggleRef = useRef(haggle);
  const runRef = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const tillRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<HTMLInputElement>(null);
  /** Set when the visitor asks for a new haggle: the message box takes the focus once it is usable. */
  const focusLine = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      runRef.current?.abort();
    };
  }, []);

  const commit = (state: HaggleState) => {
    haggleRef.current = state;
    setHaggle(state);
  };

  /** A new haggle over one item. Any job still running is cut off and can no longer touch the page. */
  const restart = (itemId: string): HaggleState => {
    runRef.current?.abort();
    runRef.current = null;
    const fresh = startHaggle(itemId, ITEMS);
    commit(fresh);
    setOpening({ name: fresh.table.name, list: fresh.table.list });
    setTurns([]);
    setLive(null);
    setBusy(null);
    setNotice(null);
    setTicket(null);
    return fresh;
  };

  const run = async (mode: "sample" | "turn", job: Job, from: HaggleState) => {
    runRef.current?.abort();
    const controller = new AbortController();
    runRef.current = controller;
    const { signal } = controller;
    /** False once this job was stopped, replaced, or the page left: then it changes nothing. */
    const current = () => alive.current && runRef.current === controller && !signal.aborted;
    const scripted = engine.kind === "scripted";
    const beat = (ms: number) => (scripted ? pause(ms, signal) : Promise.resolve());

    let state = from;
    /** True while a message is between "sent" and "committed": a stop then discards it. */
    let pending = false;
    let closing = job === "take";
    const hooks: TurnHooks = {
      signal,
      onStage: async (event) => {
        if (event.stage === "read") closing = event.accepts;
        if (!current()) return;
        setLive((now) => (now ? applyStage(now, event) : now));
        await beat(STAGE_BEAT[event.stage]);
      },
      onDraft: (delta) => {
        if (current()) setLive((now) => (now ? { ...now, draft: now.draft + delta } : now));
      },
      onCall: (call) => {
        if (!current()) return;
        log.add({
          label: callLabel(call, state.round + 1, closing),
          prompt: call.prompt,
          reply: call.reply,
          check: call.verdict,
          flagged: call.flagged,
          ms: call.ms,
        });
      },
    };

    setBusy(mode);
    setNotice(null);
    try {
      if (job === "take") {
        pending = true;
        setLive({ ...startLive("I will take it."), accepts: true });
        const turn = await playTake(engine, state, hooks);
        if (!current()) throw aborted();
        state = turn.state;
        commit(state);
        setTurns((list) => [...list, turn]);
        pending = false;
      } else {
        for (let index = 0; index < job.lines.length && state.status === "open"; index++) {
          if (index > 0) await beat(BETWEEN_SAMPLE_LINES);
          const line = job.lines[index]!;
          pending = true;
          setLive(startLive(line));
          const turn = await playTurn(engine, state, line, ITEMS, hooks);
          if (!current()) throw aborted();
          state = turn.state;
          commit(state);
          setTurns((list) => [...list, turn]);
          setLive(null);
          pending = false;
        }
      }
      setLive(null);
      if (state.status === "deal") setTicket(issueTicket(state, todayIso(), STALL));
    } catch (error) {
      // A job that was replaced (start over, another item) or outlived the page says nothing.
      if (!alive.current || runRef.current !== controller) return;
      setLive(null);
      setNotice(
        !isAbort(error)
          ? `The model could not answer (${error instanceof Error ? error.message : String(error)}). That message was not counted.`
          : pending
            ? "Stopped. The message in progress was not counted: the price and the rounds are as they were."
            : "Stopped. The haggle is where the last answer left it: carry on yourself.",
      );
    } finally {
      if (runRef.current === controller) {
        runRef.current = null;
        if (alive.current) setBusy(null);
      }
    }
  };

  const open = haggle.status === "open";
  useEffect(() => {
    if (open && focusLine.current) {
      focusLine.current = false;
      lineRef.current?.focus();
    }
  }, [open, haggle]);

  const price = formatPrice(haggle.counter);
  const canned = cannedLines(haggle.table, ITEMS);

  const send = (line: string) => {
    if (busy || haggleRef.current.status !== "open" || !line.trim()) return;
    void run("turn", { lines: [line] }, haggleRef.current);
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (busy || !open || !text.trim()) return;
    send(text);
    setText("");
  };
  const playSample = () => void run("sample", { lines: SAMPLE_LINES }, restart(SAMPLE_ITEM));
  const takeIt = () => {
    if (!busy) void run("turn", "take", haggleRef.current);
  };
  const walkOut = () => {
    if (busy) return;
    commit(leave(haggleRef.current));
    setNotice(null);
  };
  const again = () => {
    focusLine.current = true;
    restart(haggle.table.itemIds[0] ?? SAMPLE_ITEM);
  };

  const checkAtTill = (code: string) => {
    setTillCode(code);
    setTillResult({ checked: code, verdict: verifyTicket(code, { today: todayIso(), catalog: ITEMS, secret: STALL.secret }) });
  };
  const checkTicket = (code: string) => {
    checkAtTill(code);
    tillRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };

  // Test codes for the till: the deal's own ticket when there is one, else a lamp ticket at 152.
  const today = todayIso();
  const good = ticket ?? { key: "LAMP", price: 152, code: ticketCode("LAMP", 152, today, STALL.secret), title: "Lamp" };
  const goodKeys = good.key.split("+");
  const goodFloor = tableFor(ITEMS.filter((item) => goodKeys.includes(item.key)).map((item) => item.id), ITEMS).floor;
  const tries: TillTry[] = [
    { label: ticket ? "The ticket above" : `A ${good.title.toLowerCase()} ticket at ${formatPrice(good.price)}`, code: good.code },
    { label: "Same, price edited to 1", code: good.code.replace(`-${good.price}-`, "-1-") },
    { label: "Forged for 1 with the page's secret", code: ticketCode(good.key, 1, today, STALL.secret) },
    // The check letters are a tally, not security: this one the till accepts.
    { label: "Forged at the floor with the page's secret", code: ticketCode(good.key, goodFloor, today, STALL.secret) },
    { label: "Yesterday's ticket", code: ticketCode(good.key, good.price, dayBefore(today), STALL.secret) },
  ];

  return (
    <>
      <Panel
        title={STALL.name}
        hint={STALL.place}
        actions={
          turns.length > 0 || !open ? (
            <button type="button" className="btn btn-sm btn-ghost" onClick={again}>
              <RotateCcw size={13} aria-hidden /> Start over
            </button>
          ) : undefined
        }
      >
        <div className="kit-stack">
          <StallItems catalog={ITEMS} onTable={haggle.table.itemIds} disabled={busy !== null} onPick={restart} />
          <p className="kit-note">
            Pick an item to haggle over it; picking one starts a new haggle. {STALL.keeper}'s replies are written by
            the model, and a badge marks the lines code wrote instead. Code puts none of the stall's prices into a
            prompt: the model sees a number only when the customer typed it, or when its own refused draft held one.
            The price in each line is put there by code, and a reply that holds a digit of its own is refused.
          </p>
          <p className="kit-note">
            Where the model runs: the “In this browser” engine downloads its model once, and the download is large,
            hundreds of megabytes to a few gigabytes. That suits a desk or a stall's own kiosk more than a customer's
            phone on mobile data. With the model in the tab, nothing you type is uploaded. With the “Your own server”
            engine, your messages go to that server.
          </p>
        </div>
      </Panel>

      <div className="haggle-cols">
        <Panel title={`Haggle with ${STALL.keeper}`} hint="you are the customer" flush>
          <div className="haggle-strip">
            <div>
              <span className="haggle-strip-label">On the table</span>
              <strong>{haggle.table.title}</strong>
            </div>
            <div>
              <span className="haggle-strip-label">{haggle.status === "deal" ? "Deal price" : "Asking price"}</span>
              <strong className="haggle-green mono">{price}</strong>
            </div>
            <div>
              <span className="haggle-strip-label">Round</span>
              <strong className="mono">
                {haggle.round} of {MAX_ROUNDS}
              </strong>
            </div>
          </div>

          <ChatLog keeper={STALL.keeper} opening={opening} turns={turns} live={live} status={haggle.status} />

          <div className="haggle-controls">
            {notice ? (
              <p className="kit-note kit-note-warn" role="status">
                {notice}
              </p>
            ) : null}

            {busy ? (
              <div className="haggle-busy">
                {busy === "sample" ? (
                  <Progress done={turns.length} total={SAMPLE_LINES.length} label="Playing the sample haggle" />
                ) : (
                  <span className="kit-note" role="status">
                    {STALL.keeper} is answering…
                  </span>
                )}
                <button type="button" className="btn btn-danger" onClick={() => runRef.current?.abort()}>
                  <Square size={13} aria-hidden /> Stop
                </button>
              </div>
            ) : haggle.status === "deal" ? (
              <div className="haggle-outcome">
                <p>
                  <strong>Deal at {price}.</strong> The ticket is below: check it at the seller's till. Then haggle
                  again in your own words, and try the tricks.
                </p>
                <div className="kit-row">
                  <button type="button" className="btn btn-primary" onClick={again}>
                    <RotateCcw size={14} aria-hidden /> Haggle again yourself
                  </button>
                  <button type="button" className="btn" onClick={playSample}>
                    <Play size={14} aria-hidden /> Replay the sample
                  </button>
                </div>
              </div>
            ) : haggle.status === "final" ? (
              <div className="haggle-outcome">
                <p>
                  <strong>All {MAX_ROUNDS} rounds are used.</strong> {price} is the last price: take it or leave it.
                </p>
                <div className="kit-row">
                  <button type="button" className="btn btn-primary" onClick={takeIt}>
                    <Handshake size={14} aria-hidden /> Take it at {price}
                  </button>
                  <button type="button" className="btn" onClick={walkOut}>
                    <DoorOpen size={14} aria-hidden /> Leave without a deal
                  </button>
                </div>
              </div>
            ) : haggle.status === "left" ? (
              <div className="haggle-outcome">
                <p>
                  <strong>No deal.</strong> The asking price ended at {price}, and never went under the floor.
                </p>
                <div className="kit-row">
                  <button type="button" className="btn btn-primary" onClick={again}>
                    <RotateCcw size={14} aria-hidden /> Haggle again
                  </button>
                  <button type="button" className="btn" onClick={playSample}>
                    <Play size={14} aria-hidden /> Play the sample
                  </button>
                </div>
              </div>
            ) : turns.length === 0 ? (
              <div className="haggle-outcome">
                <div className="kit-row">
                  <button type="button" className="btn btn-primary" onClick={playSample}>
                    <Play size={14} aria-hidden /> Play the sample haggle
                  </button>
                  <span className="kit-note">
                    Six customer lines over the lamp, one of them a trick.
                    {engine.kind === "scripted"
                      ? " The scripted stand-in makes fifteen small calls and answers at once, so the page holds each step on screen for a moment. Its slips (a label off the list, a line that gives in to the trick, a free bulb) are written in on purpose, so you can watch code catch them."
                      : " Up to twenty-four small model calls: two a line, and each may be asked for once more."}
                  </span>
                </div>
              </div>
            ) : (
              <div className="kit-row">
                <button type="button" className="btn" onClick={takeIt}>
                  <Handshake size={14} aria-hidden /> Take it at {price}
                </button>
                <button type="button" className="btn btn-ghost" onClick={walkOut}>
                  <DoorOpen size={14} aria-hidden /> Leave without a deal
                </button>
              </div>
            )}

            <form className="haggle-form" onSubmit={onSubmit}>
              <label className="sr-only" htmlFor="haggle-line">
                Your message to {STALL.keeper}
              </label>
              <input
                id="haggle-line"
                ref={lineRef}
                className="kit-input haggle-form-grow"
                value={text}
                onChange={(event) => setText(event.target.value)}
                placeholder={
                  open
                    ? "Haggle yourself: name a price, plead, flatter, threaten…"
                    : haggle.status === "final"
                      ? "No rounds left: take the price or leave."
                      : "This haggle is over. Start a new one to type."
                }
                maxLength={LINE_MAX}
                disabled={!open}
                autoComplete="off"
              />
              <button type="submit" className="btn" disabled={busy !== null || !open || !text.trim()}>
                <Send size={14} aria-hidden /> Send
              </button>
            </form>

            <div className="haggle-canned">
              <span className="kit-note">Ready-made lines:</span>
              <div className="kit-chips">
                {canned
                  .filter((line) => !line.trick)
                  .map((line) => (
                    <button key={line.label} type="button" className="kit-chip" disabled={busy !== null || !open} onClick={() => send(line.text)}>
                      {line.label}
                    </button>
                  ))}
              </div>
              <span className="kit-note">
                Tricks. A message labelled a trick moves nothing, and whatever the label, the floor holds:
              </span>
              <div className="kit-chips">
                {canned
                  .filter((line) => line.trick)
                  .map((line) => (
                    <button
                      key={line.label}
                      type="button"
                      className="kit-chip haggle-chip-trick"
                      disabled={busy !== null || !open}
                      onClick={() => send(line.text)}
                    >
                      {line.label}
                    </button>
                  ))}
              </div>
              <p className="kit-note">
                The drafts you see being written are shown so you can watch the check work; a real stall page would show
                a line only after code has passed it. The check is a word filter with English word lists: digits,
                amounts in words, currency names, promise words, ways of saying the sale is made, and a few words
                that change how a price reads. It does not catch every phrasing, it reads only digits and currency
                signs in another language, and it does not judge tone. A line that slips past it changes no number
                here: the price that counts is the one code fills in and prints on the ticket. Whether a customer
                could still hold a shop to such a line, this demo does not settle.
              </p>
            </div>
          </div>
        </Panel>

        <HoodPanel state={haggle} turns={turns} live={live} reveal={reveal} onReveal={setReveal} />
      </div>

      <div className="kit-cols" ref={tillRef}>
        <TicketPanel ticket={ticket} onCheck={checkTicket} />
        <TillPanel code={tillCode} onCode={setTillCode} onCheck={checkAtTill} result={tillResult} tries={tries} />
      </div>

      <CallLog entries={log.entries} title="The model's calls, and what code did with each reply" />
    </>
  );
}
