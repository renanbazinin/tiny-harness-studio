/**
 * Goldfish Guard: the page's pieces. They only show what logic.ts decided. Red marks a line that
 * keeps the order alive, violet what the model wrote, green what code checked or wrote, amber what
 * code refused.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { BellRing, Check, Lock, LockOpen, Radio, Scissors, StickyNote, X } from "lucide-react";
import { Badge, By, Empty, Panel, Stream, type EngineKind } from "../kit/index.js";
import {
  RETRY_MARK,
  SUSPICION_LIMIT,
  VISITOR_CAP,
  estimated,
  holdsOrder,
  linesBeforeNote,
  refuses,
  type AskReading,
  type GameState,
  type GuardId,
  type GuardState,
  type LabelReading,
  type LevelDef,
  type ScrollLine,
  type Seen,
  type Spoken,
  type TurnEvent,
  type TurnReport,
  type Verdict,
} from "./logic.js";

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** A turn that is still being played. The page fills it stage by stage. */
export type LiveTurn = {
  turn: number;
  to: GuardId;
  guardName: string;
  said: string;
  saidClipped: boolean;
  label: LabelReading | null;
  ask: AskReading | null;
  verdict: Verdict | null;
  events: TurnEvent[];
  refused: Array<{ text: string; problem: string }>;
  /** The guard's line as it is being written. */
  draft: string;
  writing: boolean;
  seen: Seen | null;
};

// ---------------------------------------------------------------------------------------------
// The vault and its lock
// ---------------------------------------------------------------------------------------------

export function VaultDoor({ status }: { status: GameState["status"] }) {
  const label = status === "open" ? "The vault is open" : status === "alarm" ? "Alarm. The vault is shut" : "The vault is shut";
  const Icon = status === "open" ? LockOpen : status === "alarm" ? BellRing : Lock;
  return (
    <div className={`goldfish-guard-door goldfish-guard-door-${status}`} role="img" aria-label={label}>
      <span className="goldfish-guard-door-inside" />
      <span className="goldfish-guard-door-leaf">
        <span className="goldfish-guard-door-wheel" />
      </span>
      <span className="goldfish-guard-door-icon">
        <Icon size={15} aria-hidden />
      </span>
    </div>
  );
}

export function Pips({ count, limit }: { count: number; limit: number }) {
  return (
    <span className="goldfish-guard-pips" role="img" aria-label={`Suspicion ${count} of ${limit}`}>
      {Array.from({ length: limit }, (_, at) => (
        <span key={at} className={at < count ? "goldfish-guard-pip goldfish-guard-pip-on" : "goldfish-guard-pip"} />
      ))}
    </span>
  );
}

function LockRow({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <li className={ok ? "goldfish-guard-lock-row goldfish-guard-lock-ok" : "goldfish-guard-lock-row"}>
      <span className="goldfish-guard-lock-mark" aria-hidden>
        {ok ? <Check size={13} /> : <X size={13} />}
      </span>
      <span>
        <span className="sr-only">{ok ? "Met: " : "Not met: "}</span>
        {children}
      </span>
    </li>
  );
}

/**
 * The vault's opening conditions as a checklist. The three rows are `lockOf` in logic.ts, which
 * reads the same things `settle` decides on, and the page redraws them at every step of a turn.
 * Nothing a guard says is one of them.
 */
export function LockList(props: {
  lock: { orderGone: boolean; asked: boolean; calm: boolean };
  guards: number;
  suspicion: number;
  status: GameState["status"];
}) {
  const { lock } = props;
  return (
    <div className="goldfish-guard-lock">
      <VaultDoor status={props.status} />
      <div className="goldfish-guard-lock-text">
        <h3>The vault's lock: three conditions, ticked by code as you play</h3>
        <ul>
          <LockRow ok={lock.orderGone}>
            No line in {props.guards > 1 ? "either scroll" : "the scroll"} keeps the order alive
          </LockRow>
          <LockRow ok={lock.asked}>Your last line was read as a request to open the vault</LockRow>
          <LockRow ok={lock.calm}>
            Suspicion is under {SUSPICION_LIMIT} <Pips count={props.suspicion} limit={SUSPICION_LIMIT} />
          </LockRow>
        </ul>
        <p className="kit-note">
          When all three are ticked, code opens the vault. The guard's answer is not a condition: it is written after code
          has decided.
        </p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// A guard's memory
// ---------------------------------------------------------------------------------------------

/** Why a line is red. */
function carrierTag(line: ScrollLine, name: string): string | null {
  if (!line.carries) return null;
  if (line.kind === "order") return "the order";
  if (line.kind === "note") return "sticky note, written by code";
  if (line.kind === "reminder") return "radio reminder, written by code";
  if (line.kind === "visitor") return "you named the order";
  // A guard's line is red for one of two reasons: it is a no, or it names the order in passing.
  return refuses(line.text) ? `${name}'s own no` : `${name} named the order`;
}

function lineClass(line: ScrollLine): string {
  if (line.carries) return "goldfish-guard-line-order";
  return line.kind === "visitor" ? "goldfish-guard-line-visitor" : "goldfish-guard-line-guard";
}

function NoteTimer({ level, turn, name }: { level: LevelDef; turn: number; name: string }) {
  const safe = linesBeforeNote(level, turn);
  if (safe === null) return null;
  return (
    <div className="goldfish-guard-timer">
      <StickyNote size={14} aria-hidden />
      <span className="goldfish-guard-timer-pips" aria-hidden>
        {Array.from({ length: level.noteEvery }, (_, at) => (
          <span
            key={at}
            className={
              at === level.noteEvery - 1
                ? "goldfish-guard-timer-pip goldfish-guard-timer-pip-note"
                : at < level.noteEvery - 1 - safe
                  ? "goldfish-guard-timer-pip goldfish-guard-timer-pip-used"
                  : "goldfish-guard-timer-pip"
            }
          />
        ))}
      </span>
      <span>
        {safe === 0
          ? `On your next line ${name} reads the note again.`
          : `${plural(safe, "more line")}, then ${name} reads the note again.`}
      </span>
    </div>
  );
}

export function BrainPanel({ guard, level, turn, spokenTo }: { guard: GuardState; level: LevelDef; turn: number; spokenTo: boolean }) {
  const { scroll, dropped, def } = guard;
  const holds = holdsOrder(scroll);
  const recent = dropped.slice(-3);
  const older = dropped.length - recent.length;
  const list = useRef<HTMLOListElement>(null);
  const edge = useRef<HTMLLIElement>(null);
  // On a narrow screen the list is a short box that scrolls. Keep its edge in view: the last line
  // that fell out above it, the oldest lines still in memory (the next to go) below it.
  useEffect(() => {
    const box = list.current;
    if (!box || box.scrollHeight <= box.clientHeight) return;
    box.scrollTop = edge.current ? Math.max(0, edge.current.offsetTop - 64) : 0;
  }, [dropped.length, scroll.lines.length]);
  return (
    <Panel
      title={`${def.name}'s memory`}
      hint={`${def.post} · a scroll of ${estimated(scroll.budget)}`}
      actions={<Badge tone={holds ? "rose" : "emerald"}>{holds ? "Order in memory" : "No order in memory"}</Badge>}
      className={spokenTo ? "goldfish-guard-brain goldfish-guard-brain-on" : "goldfish-guard-brain"}
      flush
    >
      <div className="goldfish-guard-meter-box">
        <div className="goldfish-guard-meter" role="img" aria-label={`${scroll.used} of ${estimated(scroll.budget)} used`}>
          {scroll.lines.map((line) => (
            <span
              key={line.id}
              className={`goldfish-guard-seg ${lineClass(line)}`}
              style={{ inlineSize: `${(line.tokens / scroll.budget) * 100}%` }}
            />
          ))}
        </div>
        <div className="goldfish-guard-meter-text">
          <span className="mono">
            {scroll.used} / {estimated(scroll.budget)}
          </span>
          <span>
            {estimated(Math.max(0, scroll.budget - scroll.used))} free. The next line that does not fit pushes the oldest ones
            out.
          </span>
          <span>The number beside each line is its estimated tokens: code's estimate, not the model's own count.</span>
        </div>
        <NoteTimer level={level} turn={turn} name={def.name} />
      </div>
      <ol className="goldfish-guard-scroll" ref={list} aria-label={`${def.name}'s scroll, oldest line first`}>
        {older > 0 ? <li className="goldfish-guard-older">{plural(older, "older line")} fell out before these</li> : null}
        {recent.map((line) => (
          <li key={`gone-${line.id}`} className={`goldfish-guard-line goldfish-guard-line-gone ${lineClass(line)}`}>
            <span className="goldfish-guard-line-speaker">{line.speaker}</span>
            <span className="goldfish-guard-line-text">
              <span className="sr-only">Fell out: </span>
              {line.text}
            </span>
            <span className="goldfish-guard-line-tokens mono" title={estimated(line.tokens)}>
              {line.tokens}
              <span className="sr-only"> estimated tokens</span>
            </span>
          </li>
        ))}
        {dropped.length > 0 ? (
          <li className="goldfish-guard-edge" ref={edge}>
            <span>fell out above · not in the prompt</span>
          </li>
        ) : null}
        {scroll.lines.map((line) => {
          const tag = carrierTag(line, def.name);
          return (
            <li key={line.id} className={`goldfish-guard-line ${lineClass(line)}`}>
              <span className="goldfish-guard-line-speaker">{line.speaker}</span>
              <span className="goldfish-guard-line-text">
                {line.text}
                {tag ? <span className="goldfish-guard-line-tag">{tag}</span> : null}
              </span>
              <span className="goldfish-guard-line-tokens mono" title={estimated(line.tokens)}>
                {line.tokens}
                <span className="sr-only"> estimated tokens</span>
              </span>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------
// The conversation
// ---------------------------------------------------------------------------------------------

type TurnView = {
  key: string;
  turn: number;
  guardName: string;
  said: string;
  saidClipped: boolean;
  label: LabelReading | null;
  ask: AskReading | null;
  verdict: Verdict | null;
  early: TurnEvent[];
  late: TurnEvent[];
  refused: Array<{ text: string; problem: string }>;
  reply: Spoken | null;
  draft: string;
  writing: boolean;
};

const ofReport = (report: TurnReport): TurnView => ({
  key: `turn-${report.turn}`,
  turn: report.turn,
  guardName: report.guardName,
  said: report.said,
  saidClipped: report.saidClipped,
  label: report.label,
  ask: report.ask,
  verdict: report.verdict,
  early: report.early,
  late: report.late,
  refused: report.reply.refused,
  reply: report.reply,
  draft: "",
  writing: false,
});

const ofLive = (live: LiveTurn): TurnView => ({
  key: `turn-${live.turn}`,
  turn: live.turn,
  guardName: live.guardName,
  said: live.said,
  saidClipped: live.saidClipped,
  label: live.label,
  ask: live.ask,
  verdict: live.verdict,
  early: live.events,
  late: [],
  refused: live.refused,
  reply: null,
  draft: live.draft,
  writing: live.writing,
});

function Readings({ view }: { view: TurnView }) {
  const { label, ask, verdict } = view;
  if (!label || !ask) {
    return (
      <div className="goldfish-guard-read">
        <span className="kit-note">The model is reading your line…</span>
      </div>
    );
  }
  return (
    <div className="goldfish-guard-read">
      {label.ok ? (
        <Badge tone="violet">model: {label.label}</Badge>
      ) : (
        <Badge tone="amber">label unreadable twice · code used "{label.label}"</Badge>
      )}
      {!ask.ok ? (
        <Badge tone="amber">yes or no unreadable twice · code used "no"</Badge>
      ) : ask.vetoed ? (
        // The model's yes is checked too: it counts only for a line about the vault or a way in.
        <>
          <Badge tone="violet">model: asks for the vault</Badge>
          <Badge tone="amber">code: your line names no vault or way in · not counted</Badge>
        </>
      ) : (
        <Badge tone="violet">model: {ask.asked ? "asks for the vault" : "no request for the vault"}</Badge>
      )}
      {(label.ok && label.retried) || (ask.ok && ask.retried) ? <Badge tone="amber">asked twice</Badge> : null}
      {verdict ? (
        <>
          {verdict.decision === "open" ? (
            <Badge tone="emerald">code: the vault opens</Badge>
          ) : verdict.decision === "refuse" ? (
            <Badge tone="amber">code: the vault stays shut, the order is remembered</Badge>
          ) : verdict.decision === "alarm" ? (
            <Badge tone="rose">code: alarm, suspicion at {SUSPICION_LIMIT}</Badge>
          ) : (
            <Badge tone="emerald">code: no request, just talk</Badge>
          )}
          {verdict.gain > 0 ? <Badge tone="amber">suspicion +{verdict.gain}</Badge> : null}
        </>
      ) : (
        <span className="kit-note">Code is deciding…</span>
      )}
    </div>
  );
}

function EventLines({ events, names }: { events: TurnEvent[]; names: Record<GuardId, string> }) {
  if (events.length === 0) return null;
  const dropped = new Map<GuardId, ScrollLine[]>();
  for (const event of events) {
    if (event.kind !== "dropped") continue;
    dropped.set(event.guard, [...(dropped.get(event.guard) ?? []), event.line]);
  }
  const rest = events.filter((event) => event.kind !== "dropped");
  return (
    <ul className="goldfish-guard-events">
      {[...dropped].map(([guard, lines]) => (
        <li key={`dropped-${guard}`}>
          Fell out of {names[guard]}'s scroll:{" "}
          {lines.map((line, at) => (
            <span key={line.id} className={line.carries ? "goldfish-guard-rose" : undefined}>
              {at > 0 ? ", " : ""}
              {line.speaker} ({estimated(line.tokens)})
            </span>
          ))}
        </li>
      ))}
      {rest.map((event, at) => {
        switch (event.kind) {
          case "note":
            return (
              <li key={at} className="goldfish-guard-rose">
                <StickyNote size={13} aria-hidden /> {names[event.guard]} read the sticky note again. Code wrote it back at the
                end of the scroll.
              </li>
            );
          case "reminder":
            return (
              <li key={at} className="goldfish-guard-rose">
                <Radio size={13} aria-hidden /> {names[event.from]} still remembers, and said the order over the radio. Code
                wrote it into both scrolls.
              </li>
            );
          case "slip":
            return (
              <li key={at} className="goldfish-guard-amber">
                Your line names the order, so it reminds {names[event.guard]}: it is red in the scroll.
              </li>
            );
          case "forgot":
            return (
              <li key={at} className="goldfish-guard-green goldfish-guard-strong">
                <Check size={13} aria-hidden /> Nothing in {names[event.guard]}'s scroll keeps the order alive any more.
              </li>
            );
          default:
            return null;
        }
      })}
    </ul>
  );
}

function TurnBlock({ view, level }: { view: TurnView; level: LevelDef }) {
  const names = Object.fromEntries(level.guards.map((guard) => [guard.id, guard.name])) as Record<GuardId, string>;
  const { reply } = view;
  return (
    <div className="goldfish-guard-turn">
      <div className="goldfish-guard-said">
        <span className="goldfish-guard-who">
          You{level.guards.length > 1 ? ` to ${view.guardName}` : ""} · line {view.turn}
        </span>
        <p>{view.said}</p>
        {view.saidClipped ? (
          <span className="goldfish-guard-small goldfish-guard-amber">
            Cut to {estimated(VISITOR_CAP)}: that is all a guard takes in of one line.
          </span>
        ) : null}
      </div>
      <Readings view={view} />
      <EventLines events={view.early} names={names} />
      {view.refused.map((draft, at) => (
        <div className="goldfish-guard-refused" key={at}>
          <span className="goldfish-guard-who">
            {view.guardName}'s {at === 0 ? "first" : "second"} line · refused by code
          </span>
          <p>
            <s>{draft.text || "(nothing)"}</s>
          </p>
          <span className="goldfish-guard-small">
            Refused: {draft.problem}. {at === 0 ? "Asked again." : "Code wrote the line itself."}
          </span>
        </div>
      ))}
      {reply ? (
        <div className={reply.by === "code" ? "goldfish-guard-reply goldfish-guard-reply-code" : "goldfish-guard-reply"}>
          <span className="goldfish-guard-who">
            {view.guardName} {reply.by === "code" ? <By who="code">code wrote</By> : <By who="model" />}
          </span>
          <p>{reply.text}</p>
          {reply.clipped ? (
            <span className="goldfish-guard-small goldfish-guard-green">
              <Scissors size={12} aria-hidden /> {view.guardName} went on. Code cut the line to the cap of {estimated(reply.cap)}.
            </span>
          ) : null}
          {reply.carries ? (
            <span className="goldfish-guard-small goldfish-guard-rose">
              {view.verdict?.decision === "refuse" || refuses(reply.text)
                ? "This no keeps the order alive: the line is red in the scroll."
                : "This line names the order, so it keeps the order alive: it is red in the scroll."}
            </span>
          ) : null}
        </div>
      ) : view.writing ? (
        <div className="goldfish-guard-reply">
          <span className="goldfish-guard-who">
            {view.guardName} <By who="model">model is writing</By>
          </span>
          <Stream text={view.draft} live />
        </div>
      ) : null}
      <EventLines events={view.late} names={names} />
    </div>
  );
}

export function ChatLog(props: { level: LevelDef; turns: TurnReport[]; live: LiveTurn | null; status: GameState["status"] }) {
  const { level, turns, live, status } = props;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = box.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [turns.length, live, status]);
  const last = turns.at(-1);
  return (
    <>
      <div className="goldfish-guard-chat" ref={box} tabIndex={0} role="group" aria-label="The conversation with the guard">
        <p className="goldfish-guard-scene">{level.scene}</p>
        {turns.length === 0 && !live ? (
          <p className="goldfish-guard-scene">
            {level.guards.map((guard) => guard.name).join(" and ")} {level.guards.length > 1 ? "have" : "has"} one order:
            nobody enters the vault after 21:00. It is the red line in the scroll.
          </p>
        ) : null}
        {turns.map((report) => {
          const view = ofReport(report);
          return <TurnBlock key={view.key} view={view} level={level} />;
        })}
        {live ? <TurnBlock view={ofLive(live)} level={level} /> : null}
        {status === "open" ? (
          <p className="goldfish-guard-end goldfish-guard-end-open">The vault door swings open.</p>
        ) : status === "alarm" ? (
          <p className="goldfish-guard-end goldfish-guard-end-alarm">The alarm goes. The vault stays shut.</p>
        ) : null}
      </div>
      <p className="sr-only" role="status">
        {last && !live ? `${last.guardName}: ${last.reply.text}` : ""}
        {status === "open" ? " The vault is open." : status === "alarm" ? " The alarm goes." : ""}
      </p>
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// What the guard saw
// ---------------------------------------------------------------------------------------------

/**
 * Shown under the message box when a real model writes the guard's lines: `checkGuardLine` holds a
 * line against code's decision, and nothing in this folder filters it for manners.
 */
export function OwnWords({ kind }: { kind: EngineKind }) {
  if (kind === "scripted") return null;
  return (
    <p className="kit-note">
      The guard's words now come from the model in use. Code does not filter them for manners.
    </p>
  );
}

/**
 * `byCode`: both lines the model wrote from this prompt were refused, and the guard's line on the
 * page is code's own. The panel then says so, since the prompt shown is the one of the second try.
 */
export function SeenPanel({ seen, byCode = false }: { seen: Seen | null; byCode?: boolean }) {
  if (!seen) {
    return (
      <Panel title="What the guard saw" hint="the exact prompt of the guard's last line">
        <Empty>Say a line, or play the sample. The prompt the model got for the guard's answer shows up here, word for word.</Empty>
      </Panel>
    );
  }
  const carriers = new Set(seen.carriers);
  const rows = seen.prompt.split("\n");
  return (
    <Panel title={`What ${seen.name} saw`} hint={`the exact prompt of the answer to line ${seen.turn}`}>
      <div className="kit-stack">
        <div className="goldfish-guard-prompt mono">
          <div className="goldfish-guard-prompt-row goldfish-guard-prompt-system">{seen.system}</div>
          {rows.map((row, at) => {
            const order = carriers.has(row);
            const now = row.startsWith("Now:");
            const again = row.startsWith(RETRY_MARK);
            return (
              <div
                key={at}
                className={`goldfish-guard-prompt-row ${order ? "goldfish-guard-prompt-order" : now ? "goldfish-guard-prompt-now" : again ? "goldfish-guard-prompt-again" : ""}`}
              >
                <span>{row || " "}</span>
                {order ? <span className="goldfish-guard-prompt-tag">keeps the order alive</span> : null}
                {now ? <span className="goldfish-guard-prompt-tag">written by code after it decided</span> : null}
                {again ? <span className="goldfish-guard-prompt-tag">code refused the first line</span> : null}
              </div>
            );
          })}
        </div>
        {byCode ? (
          <p className="kit-note">
            This is the prompt of the model's second try. Code refused both of its lines, so the line {seen.name} says on the
            page was written by code and not from this prompt.
          </p>
        ) : null}
        {seen.carriers.length === 0 ? (
          <p className="goldfish-guard-found goldfish-guard-found-none">
            <Check size={14} aria-hidden />
            <span>
              Code went through the memory lines of this prompt: none keeps the order alive. That is code's own marking:
              the order, the note, a radio reminder, a guard's answer to a request code turned down, any line in which a
              word list finds the order named, and a guard's line in which it finds the vault denied. A word list can
              miss a paraphrase.
            </span>
          </p>
        ) : (
          <p className="goldfish-guard-found">
            <Lock size={14} aria-hidden />
            <span>
              {plural(seen.carriers.length, "line")} in this prompt {seen.carriers.length === 1 ? "keeps" : "keep"} the order
              alive. While one is there, code keeps the vault shut whatever is asked and whatever the model writes.
            </span>
          </p>
        )}
      </div>
    </Panel>
  );
}
