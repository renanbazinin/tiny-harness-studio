/**
 * Say It For Me: a few tapped words become three sentences, one of them is said aloud.
 *
 * The page only wires things together. The model's one job (one sentence for one option) and every
 * check on what it wrote are in logic.ts: `buildOptions` asks, `checkCandidate` decides. Speech is
 * the browser's own voice (speech.ts). History and the visitor's own words are kept in localStorage
 * under the keys in `STORE_KEYS`, and "Clear history" removes them (`clearPersonal`).
 *
 * Nothing here starts a model call from an effect: a run starts when the visitor presses Build, or
 * changes the intent or the NOT switch after a build.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Play, RotateCcw, Square, Trash2, Volume2 } from "lucide-react";
import { By, CallLog, Empty, Panel, Progress, isAbort, useCallLog, useDemoEngine } from "../kit/index.js";
import { brain } from "./brain.js";
import { ABOUT_ME, BOARD, CARD_NAMES, LIMITS, PERSON, SAMPLE, SAMPLE_QUESTION, sampleHistory } from "./data.js";
import {
  INTENTS,
  MAX_TRIES,
  MAX_WORDS,
  OPTIONS,
  STORE_KEYS,
  addWord,
  buildOptions,
  cleanWord,
  clearPersonal,
  keywordsFromQuestion,
  mergeHistory,
  parseHistory,
  plainWords,
  rankHistory,
  recordSaid,
  removeWord,
  sentenceKey,
  shiftStamp,
  type Entry,
  type HistoryEntry,
  type Intent,
} from "./logic.js";
import {
  Answers,
  Board,
  Legend,
  Limits,
  PastSayings,
  SlotCard,
  Tray,
  freshSlots,
  listenLine,
  saidLabel,
  sendLine,
  type SlotView,
} from "./parts.js";
import { useSpeech, voiceLine } from "./speech.js";
import "./style.css";

/** What the visitor said here. The bundled sample is never stored under it. */
const HISTORY_KEY = STORE_KEYS.history;
/** False once the visitor has cleared the sample history. */
const SAMPLE_KEY = STORE_KEYS.sample;
const WORDS_KEY = STORE_KEYS.words;
const OWN_WORDS_LIMIT = 24;
const NOT_NOTE = "A typed “not” is the NOT switch, so NOT is on.";

/** How long a step stays on screen with the scripted engine, which answers at once. */
const BEAT = { before: 160, accepted: 320, refused: 1300 };

/** The times of day the history can be ranked for, to show that the order follows the clock. */
const RANK_TIMES = [
  { id: "now", label: "Now", time: null },
  { id: "morning", label: "Morning", time: "08:30" },
  { id: "afternoon", label: "Afternoon", time: "14:00" },
  { id: "evening", label: "Evening", time: "19:30" },
  { id: "bedtime", label: "Bedtime", time: "21:30" },
] as const;
type RankTime = (typeof RANK_TIMES)[number]["id"];

type Run = {
  entry: Entry;
  slots: SlotView[];
  calls: number;
  refused: number;
  state: "running" | "finished" | "stopped";
};

/** `failed`: the voice took the sentence and then reported an error, so it was not said. */
type Said = { text: string; spoken: boolean; by: "model" | "code"; failed: boolean };

/** The visitor's own date and time, read here on the page: logic.ts never reads the clock. */
function localStamp(date: Date): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`;
}

function readStored(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode or a full disk: it lasts for this visit only.
  }
}

function storedOwnWords(): string[] {
  const value = readStored(WORDS_KEY);
  if (!Array.isArray(value)) return [];
  const words = value.filter((word): word is string => typeof word === "string").map(cleanWord);
  return [...new Set(words.filter(Boolean))].slice(0, OWN_WORDS_LIMIT);
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const aborted = () => new DOMException("Aborted", "AbortError");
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

const BOARD_WORDS = new Set([...ABOUT_ME.people.map((person) => person.word), ...BOARD.flatMap((group) => group.words)]);

const sameWords = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((word, index) => word === b[index]);

export default function Demo() {
  const engine = useDemoEngine(brain);
  const log = useCallLog(30);
  const speech = useSpeech();

  const [words, setWords] = useState<string[]>(() => [...SAMPLE.words]);
  const [intent, setIntent] = useState<Intent>(SAMPLE.intent);
  const [not, setNot] = useState(SAMPLE.not);
  const [ownWords, setOwnWords] = useState<string[]>(storedOwnWords);
  const [typed, setTyped] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const [run, setRun] = useState<Run | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  /** The sentence that "Listen" is playing: a preview, so nothing was said and nothing is kept. */
  const [preview, setPreview] = useState<string | null>(null);
  /** How the last "Clear history" ended, until something is stored again. */
  const [cleared, setCleared] = useState<"gone" | "unsure" | null>(null);

  const [clock, setClock] = useState(() => localStamp(new Date()));
  // What the visitor said is stored; the sample is not. It is laid under the visitor's own history
  // each time, dated in the days before today, so "this week" stays true and it stays labelled.
  const [own, setOwn] = useState<HistoryEntry[]>(() => parseHistory(readStored(HISTORY_KEY)));
  const [withSample, setWithSample] = useState(() => readStored(SAMPLE_KEY) !== false);
  const [rankFor, setRankFor] = useState<RankTime>("now");
  const [question, setQuestion] = useState(SAMPLE_QUESTION);

  const runRef = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const barRef = useRef<HTMLElement>(null);
  const optionsRef = useRef<HTMLDivElement>(null);
  const saidRef = useRef<HTMLElement>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      runRef.current?.abort();
    };
  }, []);

  const keywords = useMemo(() => keywordsFromQuestion(question, CARD_NAMES), [question]);
  const sample = useMemo(() => (withSample ? sampleHistory(clock) : []), [withSample, clock]);
  const sampleKeys = useMemo(() => new Set(sample.map((entry) => sentenceKey(entry.text))), [sample]);
  const history = useMemo(() => mergeHistory(sample, own), [sample, own]);
  const busy = run?.state === "running";
  const canSpeak = speech.choice.voice !== null;
  const voice = voiceLine(speech);
  const entryNow: Entry = { words, intent, not, cardNames: CARD_NAMES };
  const isSample = sameWords(words, SAMPLE.words) && intent === SAMPLE.intent && not === SAMPLE.not;

  /* ---------------------------------------------------------------- the three options */

  /** Cuts off a run and forgets its options: they were written for other words. */
  const dropRun = () => {
    runRef.current?.abort();
    runRef.current = null;
    setRun(null);
    setError(null);
  };

  const start = (entry: Entry) => {
    if (entry.words.length === 0) return;
    runRef.current?.abort();
    const controller = new AbortController();
    runRef.current = controller;
    const { signal } = controller;
    const current = () => alive.current && runRef.current === controller;
    const paced = engine.kind === "scripted";
    const patchSlot = (slot: number, change: (view: SlotView) => SlotView) =>
      setRun((was) =>
        was && current() ? { ...was, slots: was.slots.map((view, index) => (index === slot ? change(view) : view)) } : was,
      );

    setError(null);
    setNotice(null);
    setRun({ entry, slots: freshSlots(OPTIONS), calls: 0, refused: 0, state: "running" });
    optionsRef.current?.scrollIntoView({ block: "nearest" });

    void (async () => {
      const halt = () =>
        setRun((was) =>
          was
            ? {
                ...was,
                state: "stopped",
                slots: was.slots.map((view) =>
                  view.state === "waiting" || view.state === "writing" ? { ...view, state: "stopped", live: "" } : view,
                ),
              }
            : was,
        );
      try {
        await buildOptions(engine, entry, {
          signal,
          onStart: async (slot, attempt) => {
            if (!current()) return;
            patchSlot(slot, (view) => ({ ...view, state: "writing", live: "", attempt }));
            if (paced) await pause(BEAT.before, signal);
          },
          onText: (slot, _attempt, delta) => {
            if (current()) patchSlot(slot, (view) => ({ ...view, live: view.live + delta }));
          },
          onAttempt: async (attempt) => {
            if (!current()) return;
            const { verdict } = attempt;
            const reason = verdict.problems[0]?.reason ?? "it did not pass the check";
            log.add({
              label: `Option ${attempt.slot + 1}${attempt.attempt > 1 ? `, try ${attempt.attempt} of ${MAX_TRIES}` : ""}`,
              prompt: attempt.prompt,
              reply: attempt.raw,
              check: verdict.ok
                ? `accepted: ${verdict.total === 1 ? "the word is" : `all ${verdict.total} words are`} there and no rule is broken${
                    verdict.added.length > 0 ? `; the model's own words: ${verdict.added.join(", ")}` : ""
                  }`
                : `refused: ${reason}`,
              flagged: !verdict.ok,
              ms: attempt.ms,
            });
            setRun((was) =>
              was && current()
                ? {
                    ...was,
                    calls: was.calls + 1,
                    refused: was.refused + (verdict.ok ? 0 : 1),
                    slots: was.slots.map((view, index) => {
                      if (index !== attempt.slot) return view;
                      if (verdict.ok) return { ...view, state: "done", live: "", accepted: verdict };
                      const last = attempt.attempt >= MAX_TRIES;
                      return {
                        ...view,
                        state: last ? "gave-up" : "writing",
                        // The next try is the one that is now being written.
                        attempt: last ? attempt.attempt : attempt.attempt + 1,
                        live: "",
                        refused: [...view.refused, attempt],
                      };
                    }),
                  }
                : was,
            );
            if (paced) await pause(verdict.ok ? BEAT.accepted : BEAT.refused, signal);
          },
        });
        if (current()) setRun((was) => (was ? { ...was, state: "finished" } : was));
      } catch (problem) {
        if (!current()) return;
        halt();
        if (!isAbort(problem)) {
          const detail = problem instanceof Error ? problem.message : String(problem);
          setError(`The model did not answer: ${detail}`);
        }
      } finally {
        if (runRef.current === controller) runRef.current = null;
      }
    })();
  };

  const stop = () => runRef.current?.abort();

  /* ---------------------------------------------------------------- the message */

  const changeWords = (next: string[]) => {
    setWords(next);
    dropRun();
  };

  /**
   * Acts on what `addWord` decided, and says why when a word was not added. A typed "not" is never
   * a word of the message: it is the switch, and code checks it. True when what was typed is used up.
   */
  const settle = (result: ReturnType<typeof addWord>): boolean => {
    if (result.outcome === "added") {
      // The words change, so the options on screen are dropped: the switch is set, nothing is rebuilt.
      if (result.not) setNot(true);
      changeWords(result.words);
      setNotice(result.not ? `“${result.word}” was added. ${NOT_NOTE}` : null);
      return true;
    }
    // The words stay, so options on screen are rebuilt for the switch. A rebuild clears the notice,
    // so the notice is set after it.
    if (result.not && !not) switchNot(true);
    const also = result.not ? ` ${NOT_NOTE}` : "";
    if (result.outcome === "negation") {
      setNotice(NOT_NOTE);
      return true;
    }
    if (result.outcome === "full") setNotice(`A message holds ${MAX_WORDS} words. Take one out first.${also}`);
    else if (result.outcome === "duplicate") setNotice(`“${result.word}” is already in the message.${also}`);
    else if (result.outcome === "empty") setNotice("Type a word first.");
    return false;
  };

  /** Puts a word in the message, or takes it out when it is already there. */
  const tapWord = (word: string) => {
    if (words.includes(word)) {
      setNotice(null);
      changeWords(removeWord(words, word));
    } else {
      settle(addWord(words, word));
    }
  };

  /**
   * An answer to the other person's question becomes a message of its own: the word joins the
   * message when that holds only answers so far, and replaces it otherwise.
   */
  const answerWith = (word: string) => {
    if (words.includes(word)) {
      tapWord(word);
    } else if (words.length > 0 && words.every((have) => keywords.includes(have))) {
      settle(addWord(words, word));
    } else {
      settle(addWord([], word));
    }
    barRef.current?.scrollIntoView({ block: "nearest" });
  };

  const chooseIntent = (next: Intent) => {
    if (next === intent) return;
    setIntent(next);
    if (run) start({ ...entryNow, intent: next });
  };

  const switchNot = (next: boolean) => {
    setNot(next);
    if (run) start({ ...entryNow, not: next });
  };

  const addTyped = (event: FormEvent) => {
    event.preventDefault();
    // "maya" typed is "Maya" on the board: the spelling that is already there is kept.
    const result = addWord(words, typed, [...BOARD_WORDS, ...ownWords]);
    if (!settle(result)) return;
    setTyped("");
    if (result.outcome === "added" && !BOARD_WORDS.has(result.word) && !ownWords.includes(result.word)) {
      const next = [...ownWords, result.word].slice(-OWN_WORDS_LIMIT);
      setOwnWords(next);
      writeStored(WORDS_KEY, next);
      setCleared(null);
    }
  };

  const forgetOwnWords = () => {
    setOwnWords([]);
    writeStored(WORDS_KEY, []);
  };

  const loadSample = () => {
    setIntent(SAMPLE.intent);
    setNot(SAMPLE.not);
    setNotice(null);
    changeWords([...SAMPLE.words]);
  };

  const clearMessage = () => {
    setNot(false);
    setNotice(null);
    changeWords([]);
  };

  /* ---------------------------------------------------------------- saying */

  /**
   * Hands `text` to the voice. `failed` is true when the voice refused it at once; an error that
   * comes later marks the sentence in the "said" box, so that the box stops saying "Said aloud".
   */
  const speakOut = (text: string): { spoken: boolean; failed: boolean } => {
    let failed = false;
    const spoken = speech.speak(text, {
      onFail: () => {
        failed = true;
        setSaid((was) => (was && was.text === text ? { ...was, failed: true } : was));
      },
    });
    return { spoken, failed };
  };

  /** Says `text` with the device's voice, or shows it large. `keep` adds it to the history. */
  const say = (text: string, by: Said["by"], keep: boolean) => {
    setPreview(null);
    const { spoken, failed } = speakOut(text);
    setSaid({ text, spoken, by, failed });
    saidRef.current?.scrollIntoView({ block: "nearest" });
    if (!keep) return;
    const now = localStamp(new Date());
    // Only what was said here is stored: the sample is never written as the visitor's own.
    const next = recordSaid(own, text, now);
    setClock(now);
    setOwn(next);
    writeStored(HISTORY_KEY, next);
    setCleared(null);
  };

  /** Plays an option so it can be checked by ear, asking for low volume. It is not said: nothing is shown large or kept. */
  const listen = (sentence: string) => {
    setPreview(speech.speak(sentence, { quiet: true }) ? sentence : null);
  };

  const sayAgain = (text: string) => {
    setPreview(null);
    const { spoken, failed } = speakOut(text);
    setSaid((was) => (was && was.text === text ? { ...was, spoken, failed } : was));
  };

  /**
   * Removes what was said here and the typed words from this browser's storage, takes the sample
   * away and empties the "said" box and the call log, which shows the same words and sentences.
   * `clearPersonal` reads back, so "cleared" is only shown when the storage holds neither any more.
   */
  const clearHistory = () => {
    let gone = false;
    try {
      gone = clearPersonal(window.localStorage);
    } catch {
      // The browser gives the page no storage at all.
    }
    setSaid(null);
    setOwn([]);
    setOwnWords([]);
    log.clear();
    setWithSample(false);
    writeStored(SAMPLE_KEY, false);
    setCleared(gone ? "gone" : "unsure");
  };

  const loadSampleHistory = () => {
    setClock(localStamp(new Date()));
    setWithSample(true);
    writeStored(SAMPLE_KEY, true);
  };

  /* ---------------------------------------------------------------- what is shown */

  const rankTime = RANK_TIMES.find((option) => option.id === rankFor) ?? RANK_TIMES[0];
  const rankStamp = rankTime.time ? shiftStamp(clock, 0, rankTime.time) : clock;
  const ranked = useMemo(() => rankHistory(history, rankStamp, 6), [history, rankStamp]);
  const plain = plainWords(entryNow);
  const settled = run ? run.slots.filter((view) => view.state === "done" || view.state === "gave-up").length : 0;
  const passed = run ? run.slots.filter((view) => view.accepted).length : 0;
  const ownOnBoard = ownWords.filter((word) => !BOARD_WORDS.has(word));
  // While a run is going the progress bar reports it; this line reports how it ended.
  const status =
    !run || run.state === "running"
      ? ""
      : run.state === "stopped"
        ? "Stopped."
        : `${passed} of ${OPTIONS} sentences passed the check and can be ${canSpeak ? "said" : "shown"}.`;

  return (
    <div className="say-it-for-me">
      <p className="say-it-for-me-banner" role="note">
        <strong>A demo, not a clinical aid. Not assessed by a speech and language therapist.</strong> It has not been
        tried with the people it is meant for. Do not rely on it where a wrong sentence would matter.
      </p>

      <div className="say-it-for-me-lead">
        <p>
          {PERSON.about} Here he taps a few words, the model writes up to three sentences from them, and code checks
          each one before he can say it.
        </p>
        <p>
          <strong>
            Code refuses a sentence that leaves out one of his words, or that adds a name, a number, a time, a day or a
            “not” he did not tap.
          </strong>{" "}
          The check is a word filter: English word lists and a few patterns. It does not understand the sentence, and
          a name or another word that is on none of its lists gets past it. The model may add up to three such words;
          they are marked. See “What the check cannot catch” below.
        </p>
        <p className="kit-note">{sendLine(engine)}</p>
      </div>

      <section ref={barRef} className="say-it-for-me-bar" aria-label="The message">
        <div className="say-it-for-me-bar-top">
          <span className="say-it-for-me-label">{PERSON.name}’s words</span>
          <span className="say-it-for-me-count mono">
            {words.length} of {MAX_WORDS}
          </span>
        </div>
        <Tray words={words} onRemove={tapWord} />
        <div className="say-it-for-me-controls">
          <div className="say-it-for-me-seg" role="group" aria-label="What the sentence does">
            {INTENTS.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={intent === option.id}
                onClick={() => chooseIntent(option.id)}
              >
                {option.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={not}
            className="say-it-for-me-not"
            onClick={() => switchNot(!not)}
            title="Asks for a negative sentence. Code checks every option it offers against its list of negative words (not, no, never, don’t and the like): one with NOT on, none with NOT off."
          >
            <span className="say-it-for-me-not-track" aria-hidden />
            NOT {not ? "on" : "off"}
          </button>
          <span className="say-it-for-me-grow" />
          {words.length > 0 ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={clearMessage}>
              Clear words
            </button>
          ) : null}
          {!isSample ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={loadSample}>
              <RotateCcw size={13} aria-hidden /> {PERSON.name}’s example
            </button>
          ) : null}
          {busy ? (
            <button type="button" className="btn btn-danger say-it-for-me-go" onClick={stop}>
              <Square size={14} aria-hidden /> Stop
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary say-it-for-me-go"
              disabled={words.length === 0}
              onClick={() => start(entryNow)}
            >
              <Play size={14} aria-hidden /> {run ? "Build again" : "Build three sentences"}
            </button>
          )}
        </div>
        {notice ? (
          <p className="kit-note kit-note-warn" role="status">
            {notice}
          </p>
        ) : null}
      </section>

      <section
        ref={saidRef}
        className={`say-it-for-me-said ${said ? "say-it-for-me-said-full" : ""}`}
        aria-label="What was said"
        aria-live={said && (!said.spoken || said.failed) ? "polite" : "off"}
      >
        {said ? (
          <>
            <div className="say-it-for-me-said-head">
              <span className="say-it-for-me-label">{saidLabel(said.spoken, said.failed)}</span>
              <By who={said.by}>{said.by === "model" ? "model wrote, code checked" : "no model call"}</By>
            </div>
            <p className="say-it-for-me-said-text">{said.text}</p>
            <div className="kit-row">
              {canSpeak ? (
                <button type="button" className="btn btn-sm" onClick={() => sayAgain(said.text)}>
                  <Volume2 size={14} aria-hidden />{" "}
                  {speech.speaking === said.text && preview !== said.text ? "Speaking…" : "Say it again"}
                </button>
              ) : null}
              <span className="kit-note">{voice.text}</span>
            </div>
          </>
        ) : (
          <p className="kit-note">
            Nothing said yet. A sentence you choose is {canSpeak ? "said aloud and " : ""}shown here in large type.{" "}
            {voice.text}
          </p>
        )}
      </section>

      <div ref={optionsRef} className="say-it-for-me-anchor">
        <Panel
          title="Up to three ways to say it"
          hint={
            run
              ? `${passed} passed the check · ${run.refused} refused · ${run.calls} model ${run.calls === 1 ? "call" : "calls"}`
              : "the model writes each one, a word filter in code checks it"
          }
        >
          <div className="kit-stack">
            <p className="sr-only" role="status">
              {status}
            </p>
            {busy ? <Progress done={settled} total={OPTIONS} label="Writing and checking" /> : null}
            {error ? (
              <p className="kit-note kit-note-warn" role="alert">
                {error}{" "}
                <button type="button" className="kit-link" onClick={() => start(entryNow)}>
                  Try again
                </button>
              </p>
            ) : null}
            {run ? (
              <>
                <ol className="say-it-for-me-options">
                  {run.slots.map((view, index) => (
                    <SlotCard
                      key={index}
                      index={index}
                      view={view}
                      notOn={run.entry.not}
                      canSpeak={canSpeak}
                      speaking={
                        view.accepted !== null &&
                        speech.speaking === view.accepted.sentence &&
                        preview !== view.accepted.sentence
                      }
                      listening={
                        view.accepted !== null &&
                        speech.speaking === view.accepted.sentence &&
                        preview === view.accepted.sentence
                      }
                      onSay={(sentence) => say(sentence, "model", true)}
                      onListen={listen}
                    />
                  ))}
                </ol>
                <Legend />
                <p className="kit-note">{listenLine(canSpeak)}</p>
              </>
            ) : (
              <Empty>
                {words.length === 0
                  ? "Put a word in the message first."
                  : `Press “Build three sentences”. Who does what is often unclear from a few words, so up to three are offered and you choose.${
                      canSpeak ? " Each one has a “Listen” button to hear it first." : ""
                    }`}
              </Empty>
            )}
            {plain ? (
              <div className="say-it-for-me-plain">
                <div className="say-it-for-me-plain-text">
                  <By who="code">code joined the words, no model</By>
                  <span>{plain}</span>
                </div>
                <button type="button" className="btn" onClick={() => say(plain, "code", true)}>
                  <Volume2 size={15} aria-hidden /> {canSpeak ? "Say just the words" : "Show just the words"}
                </button>
              </div>
            ) : null}
            <Limits limits={LIMITS} name={PERSON.name} />
          </div>
        </Panel>
      </div>

      <div className="say-it-for-me-cols">
        <Panel title={`${PERSON.name}’s board`} hint="tap a word to put it in the message, tap again to take it out">
          <div className="kit-stack">
            <Board people={ABOUT_ME.people} groups={BOARD} own={ownOnBoard} words={words} onTap={tapWord} />
            <form className="say-it-for-me-type" onSubmit={addTyped}>
              <label className="kit-field" htmlFor="say-it-for-me-typed">
                Or type a word
              </label>
              <div className="kit-row">
                <input
                  id="say-it-for-me-typed"
                  className="kit-input"
                  value={typed}
                  maxLength={28}
                  autoComplete="off"
                  autoCapitalize="none"
                  placeholder="soup"
                  onChange={(event) => setTyped(event.target.value)}
                />
                <button type="submit" className="btn">
                  Add
                </button>
              </div>
            </form>
            <div className="kit-row">
              <button
                type="button"
                className="btn"
                disabled={words.length === 0 || busy}
                onClick={() => start(entryNow)}
              >
                <Play size={14} aria-hidden /> Build sentences from {words.length === 1 ? "this word" : "these words"}
              </button>
              <span className="kit-note">{words.length > 0 ? words.join(" · ") : "No words in the message yet."}</span>
            </div>
            <p className="kit-note">
              The card also lists his routines: {ABOUT_ME.routines.join(", ")}. The card is sample data and cannot be
              edited on this page. Code does not put the card in a prompt: the model is given the words in the
              message, the intent and the NOT switch. Code uses the card’s names to refuse a sentence that brings in
              someone he did not tap. A word you type is stored in this browser so that it stays on the board.{" "}
              {ownOnBoard.length > 0 ? (
                <button type="button" className="kit-link" onClick={forgetOwnWords}>
                  Forget the words you added
                </button>
              ) : null}
            </p>
          </div>
        </Panel>

        <div className="kit-stack">
          <Panel title="The other person asks" hint="code picks out possible answers, no model">
            <div className="kit-stack">
              <label className="kit-field" htmlFor="say-it-for-me-question">
                Type their question
                <input
                  id="say-it-for-me-question"
                  className="kit-input"
                  value={question}
                  maxLength={200}
                  autoComplete="off"
                  placeholder="Do you want tea or coffee?"
                  onChange={(event) => setQuestion(event.target.value)}
                />
              </label>
              {question.trim() ? (
                <>
                  <Answers
                    keywords={keywords}
                    words={words}
                    canSpeak={canSpeak}
                    onSay={(text) => say(text, "code", false)}
                    onTap={answerWith}
                  />
                  <p className="kit-note">
                    Tap a word to {canSpeak ? "say" : "show"} it at once. The small plus beside it puts the word in the
                    message instead, to build a sentence around it; the first one starts a new message.
                  </p>
                </>
              ) : (
                <p className="kit-note">The words of the question that could be its answer appear here, with yes and no.</p>
              )}
            </div>
          </Panel>

          <Panel
            title="Said before: one tap, no model"
            hint={
              withSample
                ? `${PERSON.name}’s sample history${own.length > 0 ? ", and what was said here" : ""}`
                : undefined
            }
            actions={
              <button type="button" className="btn btn-ghost btn-sm" onClick={clearHistory}>
                <Trash2 size={13} aria-hidden /> Clear history
              </button>
            }
          >
            <div className="kit-stack">
              {ranked.length > 0 ? (
                <>
                  <div className="kit-chips" role="group" aria-label="Rank for a time of day">
                    {RANK_TIMES.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        className="kit-chip"
                        aria-pressed={rankFor === option.id}
                        onClick={() => {
                          setClock(localStamp(new Date()));
                          setRankFor(option.id);
                        }}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                  <PastSayings
                    sayings={ranked}
                    sample={sampleKeys}
                    canSpeak={canSpeak}
                    onSay={(text) => say(text, "code", true)}
                  />
                  <p className="kit-note">
                    Code ranks these for <span className="mono">{rankStamp.slice(11)}</span>: how often in the last
                    seven days, counted twice when it was within two hours of that time of day.
                    {withSample
                      ? " The sentences marked “sample” are made up and dated in the days before today; they are not stored unless you say one here."
                      : ""}
                  </p>
                </>
              ) : (
                <Empty>
                  Nothing said yet. A sentence you say is kept here, in this browser only.{" "}
                  <button type="button" className="kit-link" onClick={loadSampleHistory}>
                    Load {PERSON.name}’s sample history
                  </button>
                </Empty>
              )}
              <p className="kit-note">
                Stored in this browser only, in its local storage: the sentences said here with the times they were
                said, the words you typed, and whether the sample is hidden. Anyone who uses this browser can read them
                there. “Clear history” removes the sentences and the words. It also empties the list of model calls
                at the foot of this page. It leaves the address of your own server, which the frame around the demos
                keeps in the same storage if you set one.{" "}
                <span role="status">
                  {cleared === "gone"
                    ? "Cleared: this browser now stores no sentence and no typed word from this page."
                    : cleared === "unsure"
                      ? "The page could not confirm that the storage is empty. To be sure, clear this site’s data in the browser’s settings."
                      : ""}
                </span>
              </p>
            </div>
          </Panel>
        </div>
      </div>

      <CallLog entries={log.entries} />
    </div>
  );
}
