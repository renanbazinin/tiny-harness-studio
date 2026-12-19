/**
 * Quiet Caseworker: the page. It holds the facts and starts the two kinds of model job; every
 * decision about what is kept, asked, shown or written lives in logic.ts.
 *
 * A model call starts only from a button: "Read my situation" (eight small reads, then plain
 * words for the rules that apply) or a rule's "Put this rule in plain words". Changing a fact
 * re-runs the rule table in a memo, with no model call.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { FileText, ListChecks, Plane, Play, RotateCcw, Square, TriangleAlert, WifiOff, X } from "lucide-react";
import {
  By,
  CallLog,
  Empty,
  Panel,
  Progress,
  Stat,
  isAbort,
  useCallLog,
  useDemoEngine,
} from "../kit/index.js";
import { brain } from "./brain.js";
import {
  COUNTING_LINES,
  LETTER_SUPPORT,
  MAX_TEXT,
  ORDINANCE,
  ORDINANCE_AS_OF,
  RULES,
  SAMPLES,
  TODAY,
  type Sample,
} from "./data.js";
import { READ_ORDER, clipText, emptyNotes, explainRule, readSituation, type FactNote, type Notes } from "./flow.js";
import {
  CLOSE_HEADLINE,
  CLOSE_PERCENT,
  FACTS,
  FACT_ORDER,
  draftLetters,
  emptyFacts,
  formatDate,
  nextQuestion,
  notWorthAsking,
  screen,
  standingOf,
  stillOpen,
  tally,
  verifyCounting,
  withFact,
  type FactId,
  type FactState,
  type Facts,
  type Letter,
  type Rule,
  type RuleResult,
  type Standing,
} from "./logic.js";
import {
  AuditPanel,
  FactChip,
  FollowUp,
  LetterCaution,
  LetterView,
  MarkedText,
  RuleRow,
  Settled,
  type PlainView,
} from "./parts.js";
import "./style.css";

const P = "quiet-caseworker";

/** Between two facts in the scripted demo, so the chips can be seen filling. Never used with a real model. */
const SCRIPTED_PACE_MS = 90;

/** The line rule R1 is pointed at when the visitor tests the citation check. */
const WRONG_LINE = 44;

type Busy =
  | { phase: "facts"; done: number; total: number; fact: FactId | null }
  | { phase: "plain"; done: number; total: number; rule: Rule };

/**
 * The groups the results are shown in. The titles say what was compared, not what follows from
 * it: the page gives information about an invented ordinance, never a conclusion about a case.
 */
const GROUPS: ReadonlyArray<{ standing: Standing; title: string }> = [
  { standing: "close", title: CLOSE_HEADLINE.replace(/\.$/, "") },
  { standing: "met", title: "Your facts meet the conditions of these rules" },
  { standing: "withheld", title: "Withheld: the cited line failed its check" },
  { standing: "open", title: "Depends on a fact that is missing" },
  { standing: "not-met", title: "Your facts do not meet the conditions of these rules" },
];

const plainKey = (rule: Rule) => `${rule.id}@${rule.line}`;

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stopped = () => signal.reason ?? new DOMException("Aborted", "AbortError");
    if (signal.aborted) return reject(stopped());
    const onAbort = () => {
      clearTimeout(timer);
      reject(stopped());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}

export default function QuietCaseworker() {
  const engine = useDemoEngine(brain);
  const log = useCallLog(80);
  const online = useOnline();

  const [text, setText] = useState(SAMPLES[0]!.text);
  const [sampleId, setSampleId] = useState<string | null>(SAMPLES[0]!.id);
  const [facts, setFacts] = useState<Facts>(emptyFacts);
  const [notes, setNotes] = useState<Notes>(emptyNotes);
  /** The text as it was last read, for the marks; null before any read. */
  const [readText, setReadText] = useState<string | null>(null);
  /** The visitor chose to be asked, with or without a read. */
  const [asked, setAsked] = useState(false);
  const [busy, setBusy] = useState<Busy | null>(null);
  const [plain, setPlain] = useState<Readonly<Record<string, PlainView>>>({});
  const [error, setError] = useState<string | null>(null);
  const [showLetter, setShowLetter] = useState(false);
  const [showAudit, setShowAudit] = useState(false);
  const [focus, setFocus] = useState<{ line: number; tick: number } | null>(null);
  const [broken, setBroken] = useState(false);
  /**
   * The last change to the facts was an answer to the follow-up question. Only then does the next
   * question take the keyboard: a visitor who is typing in a chip keeps the cursor there.
   */
  const [justAnswered, setJustAnswered] = useState(false);
  /** Questions the visitor chose not to answer. They are not asked again until the facts are cleared. */
  const [skipped, setSkipped] = useState<ReadonlySet<FactId>>(() => new Set());

  const alive = useRef(true);
  const running = useRef<AbortController | null>(null);
  const plainNow = useRef(plain);
  plainNow.current = plain;
  const letterRef = useRef<HTMLDivElement>(null);
  const auditRef = useRef<HTMLDivElement>(null);

  // Leaving the page stops whatever the model is doing; nothing is set after that.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      running.current?.abort();
    };
  }, []);

  const rules = useMemo(
    () => (broken ? RULES.map((rule) => (rule.id === "R1" ? { ...rule, line: WRONG_LINE } : rule)) : RULES),
    [broken],
  );
  const results = useMemo(() => screen(rules, facts, ORDINANCE, TODAY), [rules, facts]);
  const question = useMemo(() => nextQuestion(results, skipped), [results, skipped]);
  const waiting = useMemo(() => stillOpen(results, skipped), [results, skipped]);
  const idle = useMemo(() => notWorthAsking(results, facts), [results, facts]);
  const counts = useMemo(() => tally(results), [results]);
  const counting = useMemo(() => verifyCounting(ORDINANCE, COUNTING_LINES), []);
  const letters = useMemo((): { letters: Letter[]; problem: string | null } => {
    try {
      return { letters: draftLetters(results, facts, ORDINANCE, LETTER_SUPPORT, TODAY), problem: null };
    } catch (reason) {
      return { letters: [], problem: reason instanceof Error ? reason.message : String(reason) };
    }
  }, [results, facts]);
  const support = useMemo(() => {
    const lines = new Map<number, string>();
    for (const unit of ["week", "month", "year"] as const) lines.set(COUNTING_LINES[unit], "counting time");
    for (const line of Object.values(LETTER_SUPPORT)) lines.set(line.line, "letter");
    return lines;
  }, []);

  const anyAnswer = FACT_ORDER.some((id) => facts[id].state !== "missing");
  /** Labels the model chose and nobody confirmed: code cannot check them against the text. */
  const unchecked = useMemo(
    () => new Set(FACT_ORDER.filter((id) => notes[id].source === "model" && facts[id].state === "known")),
    [notes, facts],
  );
  const uncheckedNames = [...unchecked].map((id) => FACTS[id].label.toLowerCase()).join(" and ");
  /** Amounts whose period the text did not give: the page counts them as monthly and says so. */
  const assumed = useMemo(
    () =>
      FACT_ORDER.filter((id) => {
        const note = notes[id];
        return note.source === "text" && note.period === "assumed" && facts[id].state === "known";
      }),
    [notes, facts],
  );
  const assumedNames = assumed.map((id) => FACTS[id].short).join(" and ");
  /** Points of the draft that rest on an amount within 5% of the figure that decides them. */
  const closeNames = results
    .filter((result) => standingOf(result) === "close" && result.outcome === "met" && result.rule.letter)
    .map((result) => result.rule.name.toLowerCase())
    .join(", ");
  const guided = asked || anyAnswer;
  const readingFacts = busy?.phase === "facts";
  const stale = readText !== null && clipText(text, MAX_TEXT) !== readText;

  /* ---------- Changing facts: code only ---------- */

  const setFact = (id: FactId, state: FactState, note?: FactNote) => {
    setFacts((before) => withFact(before, id, state));
    setNotes((before) => ({ ...before, [id]: note ?? (state.state === "missing" ? { source: "empty" } : { source: "you" }) }));
  };

  const editChip = (id: FactId, state: FactState) => {
    setJustAnswered(false);
    setFact(id, state);
  };

  const answer = (id: FactId, state: FactState, note: FactNote) => {
    setFact(id, state, note);
    setJustAnswered(true);
  };

  const skip = (id: FactId) => {
    setSkipped((before) => new Set([...before, id]));
    setJustAnswered(true);
  };

  const askAgain = () => {
    setSkipped(new Set());
    setJustAnswered(true);
  };

  const clearFacts = () => {
    setJustAnswered(false);
    setSkipped(new Set());
    setFacts(emptyFacts());
    setNotes(emptyNotes());
    setReadText(null);
    setShowLetter(false);
    setError(null);
  };

  const pickSample = (sample: Sample) => {
    setText(sample.text);
    setSampleId(sample.id);
    setAsked(false);
    clearFacts();
  };

  const answerByHand = () => {
    clearFacts();
    setAsked(true);
    // The first question takes the keyboard: the visitor asked to be asked.
    setJustAnswered(true);
  };

  /* ---------- The model's jobs ---------- */

  const stop = () => running.current?.abort();

  /** Runs one model job under a fresh AbortController and keeps the busy state honest. */
  const withRun = async (job: (signal: AbortSignal, live: () => boolean) => Promise<void>) => {
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    const live = () => alive.current && !controller.signal.aborted;
    setError(null);
    try {
      await job(controller.signal, live);
    } catch (reason) {
      if (!isAbort(reason) && alive.current) {
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    } finally {
      running.current = null;
      if (alive.current) setBusy(null);
    }
  };

  const explainOne = async (rule: Rule, line: string, signal: AbortSignal, live: () => boolean) => {
    const key = plainKey(rule);
    setPlain((before) => ({ ...before, [key]: { status: "writing", draft: "" } }));
    try {
      const outcome = await explainRule(engine, rule, line, {
        signal,
        onDraft: (draft) => {
          if (live()) setPlain((before) => ({ ...before, [key]: { status: "writing", draft } }));
        },
        onCall: (call) => {
          if (live()) log.add(call);
        },
      });
      if (live()) setPlain((before) => ({ ...before, [key]: { status: "done", outcome, engine: engine.label } }));
    } finally {
      // Stopped or failed half-way: no half-written rewrite stays on the page.
      if (alive.current) {
        setPlain((before) => {
          if (before[key]?.status !== "writing") return before;
          const { [key]: dropped, ...rest } = before;
          void dropped;
          return rest;
        });
      }
    }
  };

  const readMySituation = () =>
    withRun(async (signal, live) => {
      const total = READ_ORDER.length;
      setAsked(true);
      setJustAnswered(false);
      setSkipped(new Set());
      setShowLetter(false);
      setFacts(emptyFacts());
      setNotes(emptyNotes());
      setReadText(clipText(text, MAX_TEXT));
      setBusy({ phase: "facts", done: 0, total, fact: null });

      const intake = await readSituation(engine, text, MAX_TEXT, {
        signal,
        onStart: (fact, index) => {
          if (live()) setBusy({ phase: "facts", done: index, total, fact });
        },
        onRead: (read, index) => {
          if (!live()) return;
          setFacts((before) => withFact(before, read.fact, read.state));
          setNotes((before) => ({ ...before, [read.fact]: read.note }));
          setBusy({ phase: "facts", done: index + 1, total, fact: null });
        },
        onCall: (call) => {
          if (live()) log.add(call);
        },
        ...(engine.kind === "scripted" ? { pace: () => pause(SCRIPTED_PACE_MS, signal) } : {}),
      });
      if (!live()) return;

      // Plain words for the lines of the rules whose conditions the facts meet, unless this engine already wrote them.
      const todo = screen(rules, intake.facts, ORDINANCE, TODAY).filter((result) => {
        if (result.outcome !== "met") return false;
        const view = plainNow.current[plainKey(result.rule)];
        return !(view?.status === "done" && view.engine === engine.label);
      });
      for (const [index, result] of todo.entries()) {
        if (!live()) return;
        setBusy({ phase: "plain", done: index, total: todo.length, rule: result.rule });
        await explainOne(result.rule, result.citation.text, signal, live);
      }
    });

  const explainNow = (result: RuleResult) =>
    withRun(async (signal, live) => {
      setBusy({ phase: "plain", done: 0, total: 1, rule: result.rule });
      await explainOne(result.rule, result.citation.text, signal, live);
    });

  /* ---------- Letter and audit ---------- */

  useEffect(() => {
    if (showLetter) letterRef.current?.scrollIntoView({ block: "nearest" });
  }, [showLetter]);

  useEffect(() => {
    if (showAudit && !focus) auditRef.current?.scrollIntoView({ block: "nearest" });
  }, [showAudit, focus]);

  const showLine = (line: number) => {
    setShowAudit(true);
    setFocus((before) => ({ line, tick: (before?.tick ?? 0) + 1 }));
  };

  const where =
    engine.kind === "server"
      ? `You chose "your own server" as the engine, so the text you type goes to that server: ${engine.where}. What happens to it there is up to that server.`
      : online
        ? "This page has no backend. With the scripted stand-in or a model in this tab, nothing you type is uploaded. To see that, switch to airplane mode and press “Read my situation”: it still works. (A model you picked in the pill has to finish downloading first.)"
        : "You are offline, and the page still works: nothing you type is uploaded.";

  return (
    <>
      <div className={`${P}-banner ${P}-block`} role="note" aria-label="Read this first">
        <TriangleAlert size={22} aria-hidden />
        <div className={`${P}-banner-text`}>
          <p className={`${P}-banner-head`}>
            <strong>Riverbend is invented.</strong> This is a screening demo, not legal advice.
          </p>
          <ul>
            <li>
              The city, its housing ordinance, its crowns and the four people in the samples were made up for this
              demo. No real law stands behind any result.
            </li>
            <li>
              The rules carry a made-up date: the ordinance text says “in force on {formatDate(ORDINANCE_AS_OF)}”,
              and the page's “today” is fixed at {formatDate(TODAY)}. It does not follow the calendar.
            </li>
            <li>
              A result sets the facts you give beside a line of the invented ordinance. It does not say what your
              rights are.
            </li>
            <li>A real version would need rules written and kept current by a legal aid office.</li>
          </ul>
        </div>
      </div>
      <div className={`${P}-cols ${P}-block`}>
        <div className="kit-stack">
          <Panel title="1. Say it in your own words" hint="Riverbend Tenants' Desk, an invented office">
            <div className="kit-stack">
              <div className="kit-chips" role="group" aria-label="Sample situations">
                {SAMPLES.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    className="kit-chip"
                    aria-pressed={sampleId === sample.id}
                    disabled={busy !== null}
                    onClick={() => pickSample(sample)}
                  >
                    {sample.who}
                  </button>
                ))}
              </div>
              <label className="kit-field">
                <span>
                  Your situation, as you would tell a friend. Up to {MAX_TEXT} characters; no name or address needed.
                </span>
                <textarea
                  className="kit-textarea"
                  rows={5}
                  maxLength={MAX_TEXT}
                  value={text}
                  readOnly={busy !== null}
                  onChange={(event) => {
                    setText(event.target.value);
                    setSampleId(null);
                  }}
                />
              </label>
              {/* Where the typed text goes, said where it is typed: one notice at the top of the page is enough. */}
              <p className={`${P}-where ${online ? "" : `${P}-where-off`}`} role="note">
                {online ? <Plane size={14} aria-hidden /> : <WifiOff size={14} aria-hidden />}
                <span>{where}</span>
              </p>
              <div className="kit-row">
                {busy ? (
                  <button type="button" className="btn btn-danger" onClick={stop}>
                    <Square size={13} aria-hidden /> Stop
                  </button>
                ) : (
                  <button type="button" className="btn btn-primary" disabled={text.trim() === ""} onClick={() => void readMySituation()}>
                    <Play size={14} aria-hidden /> Read my situation
                  </button>
                )}
                <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={answerByHand}>
                  {anyAnswer ? "Start over with questions only" : "Answer questions instead"}
                </button>
              </div>
              {busy ? (
                <Progress
                  done={busy.done}
                  total={busy.total}
                  label={
                    busy.phase === "facts"
                      ? busy.fact
                        ? `Reading: ${FACTS[busy.fact].label.toLowerCase()}`
                        : "Reading your text, one fact per call"
                      : `Plain words: ${busy.rule.name.toLowerCase()}`
                  }
                />
              ) : null}
              {error ? (
                <p className="kit-note kit-note-warn" role="alert">
                  The model stopped with an error: {error} What was read so far is kept, and you can fill in the rest
                  by hand.
                </p>
              ) : null}
              {readText !== null ? (
                <div className={`${P}-read-box`}>
                  <div className={`${P}-read-head`}>
                    <span>Where each kept number stands in your text</span>
                    <By who="code">found by code</By>
                  </div>
                  <MarkedText text={readText} notes={notes} />
                  <p className="kit-note">
                    A number marked here is written in your text. Whether it is filed under the right fact is for you
                    to check in step 2.
                  </p>
                  {stale && !busy ? (
                    <p className="kit-note">You changed the text since it was read. Press “Read my situation” to read it again.</p>
                  ) : null}
                </div>
              ) : null}
            </div>
          </Panel>

          <Panel
            title="2. Check the facts"
            hint="Change any of them: the rules run again at once, with no model call."
            actions={
              <button type="button" className="btn btn-sm btn-ghost" disabled={busy !== null || !anyAnswer} onClick={clearFacts}>
                <RotateCcw size={13} aria-hidden /> Clear
              </button>
            }
          >
            <div className="kit-stack">
              <div className={`${P}-chips`}>
                {FACT_ORDER.map((id) => (
                  <FactChip
                    key={id}
                    id={id}
                    state={facts[id]}
                    note={notes[id]}
                    reading={readingFacts && busy.fact === id}
                    disabled={readingFacts}
                    counting={counting}
                    onChange={(state) => editChip(id, state)}
                  />
                ))}
              </div>
              {!guided ? (
                <p className="kit-note">
                  Empty until your text is read. With no model at all this is the whole form: fill it in, or press
                  “Answer questions instead” to be asked only what matters.
                </p>
              ) : readingFacts ? null : question ? (
                <FollowUp
                  key={question.fact}
                  question={question}
                  disabled={false}
                  counting={counting}
                  autoFocus={justAnswered}
                  onAnswer={answer}
                  onSkip={skip}
                />
              ) : (
                <Settled key={waiting.length > 0 ? "skipped" : "settled"} focus={justAnswered} skipped={waiting} onAskAgain={askAgain} />
              )}
              {guided && !readingFacts && idle.length > 0 ? (
                <p className="kit-note">
                  Not asked, because no answer could change a result: {idle.map((id) => FACTS[id].label.toLowerCase()).join(", ")}.
                </p>
              ) : null}
            </div>
          </Panel>
        </div>

        <Panel title="3. What the rules say" hint={`${results.length} rules, each tied to a line of the ordinance`}>
          <div className="kit-stack">
            {anyAnswer ? (
              <>
                <div className="kit-stats">
                  <Stat label="Conditions met" value={counts.met} />
                  <Stat label="Close to the line" value={counts.close} hint="check the exact figure" />
                  <Stat label="Waiting on a fact" value={counts.open} />
                  <Stat label="Conditions not met" value={counts["not-met"]} />
                  <Stat
                    label="Cited lines found"
                    value={`${counts.cited} of ${results.length}`}
                    hint="each holds its rule's figures"
                  />
                </div>
                <p className="kit-note">
                  Code compares the facts in step 2 with the rule table and writes every result below. Each result
                  is information about the invented ordinance, not a decision about your case. The model's only
                  words in this panel are the rewrites headed “The rule in plain words”.
                </p>
                {assumed.length > 0 ? (
                  <p className="kit-note kit-note-warn">
                    Code found no period word (week, month, year) next to the amount for {assumedNames} in your text.
                    These results count {assumed.length === 1 ? "it" : "them"} as{" "}
                    {assumed.length === 1 ? "a monthly amount" : "monthly amounts"}. If{" "}
                    {assumed.length === 1 ? "it is" : "they are"} by the hour, the week or the year, correct{" "}
                    {assumed.length === 1 ? "it" : "them"} in step 2.
                  </p>
                ) : null}
                {unchecked.size > 0 ? (
                  <p className={`${P}-unchecked`}>
                    <By who="model">model's reading</By>
                    <span>
                      These results use {uncheckedNames} as the model read {unchecked.size === 1 ? "it" : "them"}. Code
                      cannot check a label against your text, so confirm or correct {unchecked.size === 1 ? "it" : "them"}{" "}
                      in step 2.
                    </span>
                  </p>
                ) : null}
                {GROUPS.map((group) => {
                  const rows = results.filter((result) => standingOf(result) === group.standing);
                  if (rows.length === 0) return null;
                  return (
                    <section key={group.standing} className={`${P}-group`}>
                      <h3>
                        {group.title} <span className="mono">{rows.length}</span>
                      </h3>
                      <ul className={`${P}-rules`}>
                        {rows.map((result) => (
                          <RuleRow
                            key={result.rule.id}
                            result={result}
                            plain={plain[plainKey(result.rule)]}
                            today={TODAY}
                            busy={busy !== null}
                            unchecked={unchecked}
                            onExplain={(picked) => void explainNow(picked)}
                            onShowLine={showLine}
                          />
                        ))}
                      </ul>
                    </section>
                  );
                })}
              </>
            ) : (
              <Empty>
                {readingFacts
                  ? "Reading your text. Results appear as the facts come in."
                  : "No facts yet. Press “Read my situation”, or answer the questions one by one."}
              </Empty>
            )}
            <div className={`kit-row ${P}-actions`}>
              <button
                type="button"
                className="btn"
                aria-expanded={showLetter}
                disabled={letters.letters.length === 0 && !showLetter}
                onClick={() => setShowLetter((shown) => !shown)}
              >
                <FileText size={14} aria-hidden /> Draft my letter
              </button>
              <button
                type="button"
                className="btn"
                aria-expanded={showAudit}
                onClick={() => {
                  setFocus(null);
                  setShowAudit((shown) => !shown);
                }}
              >
                <ListChecks size={14} aria-hidden /> Audit the rules
              </button>
              {letters.letters.length === 0 && anyAnswer ? (
                <span className="kit-note">No result so far calls for a letter.</span>
              ) : null}
            </div>
          </div>
        </Panel>
      </div>

      {showLetter ? (
        <div ref={letterRef} className={`${P}-block`}>
          <Panel
            title="Draft letter"
            hint="A template filled by code from the rules whose conditions your facts meet. No model wrote any of it."
            actions={
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setShowLetter(false)}>
                <X size={13} aria-hidden /> Close
              </button>
            }
          >
            {letters.problem ? (
              <p className="kit-note kit-note-warn">The draft could not be filled: {letters.problem}</p>
            ) : letters.letters.length === 0 ? (
              <Empty>No result calls for a letter now.</Empty>
            ) : (
              <div className="kit-stack">
                <LetterCaution />
                {closeNames ? (
                  <p className="kit-note kit-note-warn">
                    {CLOSE_HEADLINE} An amount in this draft is within {CLOSE_PERCENT}% of the figure in the ordinance
                    line. It concerns: {closeNames}. The draft marks each such point.
                  </p>
                ) : null}
                {assumed.length > 0 ? (
                  <p className="kit-note kit-note-warn">
                    Code found no period word next to the amount for {assumedNames} in your text. The draft counts{" "}
                    {assumed.length === 1 ? "it" : "them"} as {assumed.length === 1 ? "a monthly amount" : "monthly amounts"}:
                    check that in step 2.
                  </p>
                ) : null}
                <p className="kit-note">
                  This page has no field for your name or address. Put them where the brackets are after you copy
                  the draft. It follows the facts above: change one and the draft changes with it.
                </p>
                {unchecked.size > 0 ? (
                  <p className={`${P}-unchecked`}>
                    <By who="model">model's reading</By>
                    <span>
                      Before you send anything: the draft relies on {uncheckedNames} as the model read{" "}
                      {unchecked.size === 1 ? "it" : "them"}, and code could not check that against your text. Confirm
                      or correct {unchecked.size === 1 ? "it" : "them"} in step 2.
                    </span>
                  </p>
                ) : null}
                <div className={`${P}-letters`}>
                  {letters.letters.map((letter) => (
                    <LetterView key={letter.id} letter={letter} />
                  ))}
                </div>
              </div>
            )}
          </Panel>
        </div>
      ) : null}

      {showAudit ? (
        <div ref={auditRef} className={`${P}-block`}>
          <Panel
            title="Audit the rules"
            hint="The rule table and the ordinance it cites"
            actions={
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setShowAudit(false)}>
                <X size={13} aria-hidden /> Close
              </button>
            }
          >
            <AuditPanel
              rules={rules}
              results={results}
              ordinance={ORDINANCE}
              support={support}
              focus={focus}
              broken={broken}
              onBreak={setBroken}
            />
          </Panel>
        </div>
      ) : null}

      <CallLog entries={log.entries} />
    </>
  );
}
