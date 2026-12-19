/** The page's pieces. They only show what index.tsx hands them; no model call starts here. */
import type { ReactNode } from "react";
import { Check, Ear, Plus, Volume2, X } from "lucide-react";
import { Badge, By, Stream, type Engine } from "../kit/index.js";
import type { CardPerson, Limit, WordGroup } from "./data.js";
import { MAX_TRIES, sentenceKey, type Attempt, type RankedSaying, type Verdict } from "./logic.js";

/** One of the three options, as the page shows it while it is written and after. */
export type SlotView = {
  state: "waiting" | "writing" | "done" | "gave-up" | "stopped";
  /** The text as it arrives. */
  live: string;
  /** The try that is running or ran last. */
  attempt: number;
  refused: Attempt[];
  accepted: Verdict | null;
};

export const freshSlots = (count: number): SlotView[] =>
  Array.from({ length: count }, () => ({ state: "waiting", live: "", attempt: 0, refused: [], accepted: null }));

/** A sentence with each word marked by what code found it to be. */
export function Marked({ verdict }: { verdict: Verdict }) {
  const { sentence, marks } = verdict;
  const out: ReactNode[] = [];
  let at = 0;
  marks.forEach((mark, index) => {
    if (mark.start > at) out.push(sentence.slice(at, mark.start));
    const text = sentence.slice(mark.start, mark.end);
    out.push(
      mark.kind === "glue" ? (
        text
      ) : (
        <span key={index} className={`say-it-for-me-mark say-it-for-me-mark-${mark.kind}`}>
          {text}
        </span>
      ),
    );
    at = mark.end;
  });
  out.push(sentence.slice(at));
  return <>{out}</>;
}

function Refusal({ attempt, askedAgain }: { attempt: Attempt; askedAgain: boolean }) {
  const reason = attempt.verdict.problems[0]?.reason ?? "it did not pass the check";
  return (
    <div className="say-it-for-me-refused">
      <s>{attempt.verdict.sentence ? <Marked verdict={attempt.verdict} /> : "(nothing)"}</s>
      <span className="say-it-for-me-reason">
        Refused by code: {reason}.{askedAgain ? " Asked again." : ""}
      </span>
    </div>
  );
}

export function SlotCard(props: {
  index: number;
  view: SlotView;
  notOn: boolean;
  canSpeak: boolean;
  /** "Say this" is speaking this option now. */
  speaking: boolean;
  /** "Listen" is playing this option now: a preview, nothing was said. */
  listening: boolean;
  onSay: (sentence: string) => void;
  onListen: (sentence: string) => void;
}) {
  const { view, index } = props;
  const accepted = view.accepted;
  const tone =
    view.state === "done" ? "ok" : view.state === "gave-up" ? "none" : view.state === "writing" ? "live" : "idle";
  return (
    <li className={`say-it-for-me-slot say-it-for-me-slot-${tone}`}>
      <div className="say-it-for-me-slot-head">
        <span className="say-it-for-me-slot-num">Option {index + 1}</span>
        {view.state === "writing" ? (
          <Badge tone="violet">
            the model is writing{view.attempt > 1 ? `, try ${view.attempt} of ${MAX_TRIES}` : ""}
          </Badge>
        ) : null}
        {accepted ? (
          <>
            <By who="model" />
            <By who="code" />
          </>
        ) : null}
        {view.state === "gave-up" ? <Badge tone="amber">nothing offered</Badge> : null}
      </div>

      {view.refused.map((attempt, position) => (
        <Refusal
          key={attempt.attempt}
          attempt={attempt}
          askedAgain={position < view.refused.length - 1 || view.state === "writing" || view.state === "done"}
        />
      ))}

      {view.state === "waiting" ? <p className="say-it-for-me-quiet">Waiting for its turn.</p> : null}
      {view.state === "stopped" ? <p className="say-it-for-me-quiet">Stopped before this one was ready.</p> : null}
      {view.state === "writing" ? (
        <Stream text={view.live} live className="say-it-for-me-sentence say-it-for-me-sentence-live" />
      ) : null}
      {view.state === "gave-up" ? (
        <p className="say-it-for-me-gave-up">
          No sentence passed the check in {MAX_TRIES} tries, so nothing is offered here. The words as they are can
          still be {props.canSpeak ? "said" : "shown"}, below.
        </p>
      ) : null}

      {accepted ? (
        <>
          <p className="say-it-for-me-sentence">
            <Marked verdict={accepted} />
          </p>
          <p className="say-it-for-me-proof">
            <Check size={14} aria-hidden />
            <span>
              {accepted.total === 1 ? "Your word is in it" : `All ${accepted.total} of your words are in it`}. The
              word filter found no added name, person, number, time or day
              {props.notOn ? ", and the one “not” you switched on is there." : ", and no “not”."}
              {accepted.added.length > 0 ? (
                <span className="say-it-for-me-added"> The model added: {accepted.added.join(", ")}.</span>
              ) : null}
            </span>
          </p>
          <div className="say-it-for-me-slot-actions">
            <button
              type="button"
              className="btn btn-primary say-it-for-me-say"
              onClick={() => props.onSay(accepted.sentence)}
              aria-label={`${props.canSpeak ? "Say" : "Show large"}: ${accepted.sentence}`}
            >
              <Volume2 size={16} aria-hidden />
              {props.speaking ? "Speaking…" : props.canSpeak ? "Say this" : "Show this large"}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={!props.canSpeak}
              onClick={() => props.onListen(accepted.sentence)}
              aria-label={`Listen: ${accepted.sentence}`}
            >
              <Ear size={15} aria-hidden />
              {props.listening ? "Playing…" : "Listen"}
            </button>
          </div>
          {props.canSpeak ? null : (
            <p className="say-it-for-me-quiet">
              “Listen” cannot play: this browser has no voice on the device. The sentence can only be read here.
            </p>
          )}
        </>
      ) : null}
    </li>
  );
}

/** What each mark in a sentence means. */
export function Legend() {
  return (
    <p className="say-it-for-me-legend">
      <span className="say-it-for-me-mark say-it-for-me-mark-yours">underlined green</span> a word you entered, or the
      “not” you switched on, found by code ·{" "}
      <span className="say-it-for-me-mark say-it-for-me-mark-added">dotted violet</span> a word the model added ·{" "}
      <span className="say-it-for-me-mark say-it-for-me-mark-refused">amber</span> what got a sentence refused · small
      joining words (“the”, “to”, “please”) and a few everyday verbs (“want”, “need”, “get”) are not marked
    </p>
  );
}

/**
 * The list of what the check cannot catch. Its sentences are in data.ts, and a test keeps each of
 * them passing the check, so the list says only what is true of the code.
 */
export function Limits({ limits, name }: { limits: readonly Limit[]; name: string }) {
  return (
    <section className="say-it-for-me-limits" aria-labelledby="say-it-for-me-limits-title">
      <h3 id="say-it-for-me-limits-title">What the check cannot catch</h3>
      <p>
        Each sentence quoted below passes the check for {name}’s sample words. The word lists are English only.
      </p>
      <ul>
        {limits.map((limit) => (
          <li key={limit.id}>
            <strong>{limit.title}.</strong> {limit.note}{" "}
            {limit.passes.map((sentence) => `“${sentence}”`).join(" and ")}{" "}
            {limit.passes.length > 1 ? "both pass" : "passes"}
            {limit.not ? " with NOT on" : ""}.
          </li>
        ))}
      </ul>
      <p>So read each option, or listen to it, before you say it.</p>
    </section>
  );
}

/**
 * Where the words of a message go, for the engine in use. The card and the history are never in a
 * prompt. Without a model it also says that the stand-in's mistakes are staged (see brain.ts): a
 * refusal on screen is then no evidence of what a model does.
 */
export function sendLine(engine: Pick<Engine, "kind" | "where">): string {
  if (engine.kind === "scripted") {
    return (
      "No model is loaded, so the words are sent nowhere. The hand-written rules that stand in for it slip on " +
      "purpose in four fixed places, so that you see code refuse a sentence: in the sample, one option adds “at 5 pm”."
    );
  }
  if (engine.kind === "webgpu") {
    return "The model runs in this tab: the words and the sentences are not uploaded.";
  }
  return `With “your own server” the words in the message, and the sentences written from them, go to that server (${engine.where}).`;
}

/**
 * The heading over the sentence in the "said" box. "Said aloud" only when the voice took the
 * sentence and has reported no error for it.
 */
export function saidLabel(spoken: boolean, failed: boolean): string {
  if (!spoken) return "Shown large, not spoken";
  return failed ? "Shown large: the voice reported an error" : "Said aloud";
}

/** What "Listen" and the main button do with an option. The page asks for low volume; it cannot check it. */
export function listenLine(canSpeak: boolean): string {
  return canSpeak
    ? "“Listen” plays an option so you can check it by ear. It asks the voice for low volume, which the page cannot check, and the option is not shown large or added to the history. “Say this” says it at full volume, shows it large and adds it to the history."
    : "“Show this large” shows an option in large type and adds it to the history.";
}

/** The message so far: each word is a button that takes it out again. */
export function Tray({ words, onRemove }: { words: readonly string[]; onRemove: (word: string) => void }) {
  if (words.length === 0) {
    return <p className="say-it-for-me-tray say-it-for-me-tray-empty">No words yet. Tap words on the board, or type one.</p>;
  }
  return (
    <ul className="say-it-for-me-tray" aria-label="Words in the message">
      {words.map((word) => (
        <li key={word}>
          <button
            type="button"
            className="say-it-for-me-tray-word"
            onClick={() => onRemove(word)}
            aria-label={`Take out ${word}`}
            title="Take this word out"
          >
            {word}
            <X size={13} aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

function WordButton(props: { word: string; role?: string; pressed: boolean; onTap: (word: string) => void }) {
  return (
    <button
      type="button"
      className="say-it-for-me-word"
      aria-pressed={props.pressed}
      onClick={() => props.onTap(props.word)}
    >
      {props.word}
      {props.role ? <small>{props.role}</small> : null}
    </button>
  );
}

export function Board(props: {
  people: readonly CardPerson[];
  groups: readonly WordGroup[];
  own: readonly string[];
  words: readonly string[];
  onTap: (word: string) => void;
}) {
  const pressed = (word: string) => props.words.includes(word);
  return (
    <div className="say-it-for-me-board">
      <section aria-labelledby="say-it-for-me-people">
        <h3 id="say-it-for-me-people">People, from the about-me card</h3>
        <div className="say-it-for-me-words">
          {props.people.map((person) => (
            <WordButton
              key={person.word}
              word={person.word}
              role={person.role}
              pressed={pressed(person.word)}
              onTap={props.onTap}
            />
          ))}
        </div>
      </section>
      {props.groups.map((group) => (
        <section key={group.id} aria-labelledby={`say-it-for-me-group-${group.id}`}>
          <h3 id={`say-it-for-me-group-${group.id}`}>{group.label}</h3>
          <div className="say-it-for-me-words">
            {group.words.map((word) => (
              <WordButton key={word} word={word} pressed={pressed(word)} onTap={props.onTap} />
            ))}
          </div>
        </section>
      ))}
      {props.own.length > 0 ? (
        <section aria-labelledby="say-it-for-me-own">
          <h3 id="say-it-for-me-own">Words you added</h3>
          <div className="say-it-for-me-words">
            {props.own.map((word) => (
              <WordButton key={word} word={word} pressed={pressed(word)} onTap={props.onTap} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

/** The answers code found in the other person's question: say one at once, or put it in the message. */
export function Answers(props: {
  keywords: readonly string[];
  words: readonly string[];
  canSpeak: boolean;
  onSay: (text: string) => void;
  onTap: (word: string) => void;
}) {
  const verb = props.canSpeak ? "Say" : "Show";
  const sentence = (word: string) => `${word.charAt(0).toUpperCase()}${word.slice(1)}.`;
  return (
    <ul className="say-it-for-me-answers">
      {props.keywords.map((word) => {
        const inMessage = props.words.includes(word);
        return (
          <li key={word} className="say-it-for-me-answer">
            <button type="button" className="say-it-for-me-answer-say" onClick={() => props.onSay(sentence(word))}>
              <span className="sr-only">{verb} </span>
              {word}
            </button>
            <button
              type="button"
              className="say-it-for-me-answer-add"
              aria-pressed={inMessage}
              aria-label={inMessage ? `Take ${word} out of the message` : `Build a sentence around ${word}`}
              title={inMessage ? "Take it out of the message" : "Build a sentence around this word"}
              onClick={() => props.onTap(word)}
            >
              {inMessage ? <Check size={14} aria-hidden /> : <Plus size={14} aria-hidden />}
            </button>
          </li>
        );
      })}
      {["Yes", "No"].map((word) => (
        <li key={word} className="say-it-for-me-answer say-it-for-me-answer-fixed">
          <button type="button" className="say-it-for-me-answer-say" onClick={() => props.onSay(`${word}.`)}>
            <span className="sr-only">{verb} </span>
            {word}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function PastSayings(props: {
  sayings: readonly RankedSaying[];
  /** The keys (`sentenceKey`) of the sentences that come from the bundled sample. */
  sample: ReadonlySet<string>;
  canSpeak: boolean;
  onSay: (text: string) => void;
}) {
  return (
    <ul className="say-it-for-me-past">
      {props.sayings.map((saying) => {
        const fromSample = props.sample.has(sentenceKey(saying.text));
        return (
          <li key={saying.text}>
            <button
              type="button"
              className="say-it-for-me-past-button"
              onClick={() => props.onSay(saying.text)}
              aria-label={`${props.canSpeak ? "Say" : "Show large"}: ${saying.text} (${saying.note}${fromSample ? ", sample" : ""})`}
            >
              <span className="say-it-for-me-past-text">{saying.text}</span>
              <span className="say-it-for-me-past-notes">
                <Badge tone="emerald">{saying.note}</Badge>
                {saying.aroundNow >= 2 ? <Badge tone="accent">often around this time</Badge> : null}
                {fromSample ? <Badge tone="quiet">sample</Badge> : null}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
