/**
 * Skim Test: a notice, the facts that must land, and a weak reader that tries to find each fact
 * under six ways of not reading properly. The page only shows what logic.ts decided.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PenLine, Pencil, Play, Plus, RotateCcw, Square, Trash2 } from "lucide-react";
import { Badge, By, CallLog, Panel, Progress, Stream, isAbort, useCallLog, useDemoEngine } from "../kit/index.js";
import type { Engine } from "../kit/index.js";
import { brain } from "./brain.js";
import { SAMPLES, TODAY } from "./data.js";
import {
  CONDITIONS,
  MAX_ANSWER_WORDS,
  MAX_FACTS,
  MAX_LIFT_WORDS,
  MAX_SNIPPET_WORDS,
  MAX_YES_NO_WORDS,
  PREVIEW_CHARS,
  buildGrid,
  checkSetup,
  describeAnswer,
  formatDay,
  isYesNo,
  planRun,
  runSize,
  type Cell,
  type Fact,
  type Grid,
  type Notice,
  type Reading,
  type RunSize,
} from "./logic.js";
import { Attempts, CellIcon, Detail, GridCard, NoticeView, type Pick, type Run, type Side } from "./parts.js";
import { rewriteForSkimmers, runReadings, type CallNote, type RewriteAttempt, type RewriteOutcome } from "./run.js";
import "./style.css";

type Phase = "idle" | "testing" | "finding" | "writing" | "retesting";
type RewriteView =
  | { status: "working"; attempts: RewriteAttempt[] }
  | { status: "accepted" | "refused"; outcome: RewriteOutcome; writer: Engine["kind"] };

const TODAY_TEXT = formatDay(TODAY.y * 10000 + TODAY.m * 100 + TODAY.d);

function sameSetup(a: { notice: Notice; facts: readonly Fact[] }, notice: Notice, facts: readonly Fact[]): boolean {
  return (
    a.notice.subject === notice.subject &&
    a.notice.body === notice.body &&
    a.facts.length === facts.length &&
    a.facts.every((fact, at) => {
      const other = facts[at];
      return (
        other !== undefined &&
        fact.question === other.question.trim() &&
        fact.answer === other.answer.trim() &&
        (fact.opposite ?? "") === (isYesNo(other.answer) ? (other.opposite ?? "").trim() : "")
      );
    })
  );
}

/** A fact as a run uses it: trimmed, and with the opposite question only when it is a yes or no. */
function tidy(fact: Fact): Fact {
  const base = { id: fact.id, question: fact.question.trim(), answer: fact.answer.trim() };
  return isYesNo(fact.answer) ? { ...base, opposite: (fact.opposite ?? "").trim() } : base;
}

/** The first cell worth opening: a wrong answer, then a caught guess, then no clear answer, then a plain miss. */
function firstTelling(grid: Grid): Cell | undefined {
  return (
    grid.cells.find((cell) => cell.state === "wrong") ??
    grid.cells.find((cell) => cell.state === "guess") ??
    grid.cells.find((cell) => cell.state === "unclear") ??
    grid.cells.find((cell) => cell.state === "miss")
  );
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The size of the run about to start, in words. Every number comes from `runSize`. */
function sizeText(size: RunSize): string {
  const questions =
    size.questions > size.facts
      ? `${count(size.questions, "question", "questions")} for ${count(size.facts, "fact", "facts")} (a yes or no is asked both ways round)`
      : count(size.questions, "question", "questions");
  const control = size.control > 0 ? `, ${size.control} of them on a blank text as a control` : "";
  const calls =
    size.calls === size.readings
      ? `That is ${count(size.calls, "call", "calls")} to the reader`
      : `That is ${count(size.calls, "call", "calls")} to the reader, because a question already put to the same text is not put again`;
  return `This run: ${size.readers} kinds of hurried reader, ${questions} and ${count(size.readings, "reading", "readings")}${control}. The one-paragraph reader is asked once for each paragraph it reads. ${calls}, or up to ${size.maxCalls} if code refuses every first reply and asks once more.`;
}

export default function Demo() {
  const engine = useDemoEngine(brain);
  const log = useCallLog(160);
  const { add: addCall, clear: clearCalls } = log;
  const first = SAMPLES[0]!;
  const [sampleId, setSampleId] = useState<string | null>(first.id);
  const [notice, setNotice] = useState<Notice>(first.notice);
  const [facts, setFacts] = useState<Fact[]>(first.facts);
  const [editing, setEditing] = useState(false);
  const [before, setBefore] = useState<Run | null>(null);
  const [after, setAfter] = useState<Run | null>(null);
  const [rewrite, setRewrite] = useState<RewriteView | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [pick, setPick] = useState<Pick | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const control = useRef<AbortController | null>(null);
  const serial = useRef(0);
  const resultsRef = useRef<HTMLDivElement | null>(null);

  // Leaving the page stops the run; a stopped run's callbacks find `control` changed and do nothing.
  useEffect(
    () => () => {
      control.current?.abort();
      control.current = null;
    },
    [],
  );

  const busy = phase !== "idle";
  const setup = useMemo(() => checkSetup(notice, facts, TODAY), [notice, facts]);
  const size = useMemo(() => {
    if (setup.problems.length > 0) return null;
    const clean = facts.map(tidy);
    return runSize(planRun(notice, clean, TODAY), clean);
  }, [setup.problems.length, notice, facts]);
  const beforeGrid = useMemo(() => (before ? buildGrid(before.plan, before.facts, before.readings) : null), [before]);
  const afterGrid = useMemo(() => (after ? buildGrid(after.plan, after.facts, after.readings) : null), [after]);
  const changed =
    before !== null && !sameSetup(before, notice, facts) && !(after !== null && sameSetup(after, notice, facts));

  const begin = useCallback(() => {
    control.current?.abort();
    const controller = new AbortController();
    control.current = controller;
    return controller;
  }, []);

  const stop = useCallback(() => control.current?.abort(), []);

  /** Runs one plan's readings into `before` or `after`. Null when another run took over meanwhile. */
  const read = useCallback(
    async (side: Side, run: Run, controller: AbortController, model: Engine): Promise<Reading[] | null> => {
      const update = side === "before" ? setBefore : setAfter;
      const mine = (current: Run | null) => current !== null && current.plan === run.plan;
      const readings = await runReadings(model, run.plan, run.facts, TODAY, {
        signal: controller.signal,
        // The scripted engine answers at once: pace it so the grid can be seen filling.
        paceMs: model.kind === "scripted" ? 30 : 0,
        onReading: (reading) => {
          if (control.current !== controller) return;
          update((current) => (mine(current) ? { ...current!, readings: [...current!.readings, reading] } : current));
        },
        onCall: (note: CallNote) => {
          if (control.current === controller) addCall(note);
        },
      });
      if (control.current !== controller) return null;
      update((current) => (mine(current) ? { ...current!, done: true } : current));
      return readings;
    },
    [addCall],
  );

  const fail = useCallback((err: unknown) => {
    if (!isAbort(err)) setError(err instanceof Error ? err.message : String(err));
  }, []);

  const runTest = useCallback(async () => {
    if (checkSetup(notice, facts, TODAY).problems.length > 0) return;
    const controller = begin();
    const cleanFacts = facts.map(tidy);
    const run: Run = {
      notice: { ...notice },
      facts: cleanFacts,
      plan: planRun(notice, cleanFacts, TODAY),
      readings: [],
      done: false,
      reader: engine.kind,
    };
    clearCalls();
    setBefore(run);
    setAfter(null);
    setRewrite(null);
    setPick(null);
    setError(null);
    setDraft("");
    setEditing(false);
    setPhase("testing");
    const smooth = !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    resultsRef.current?.scrollIntoView({ block: "start", behavior: smooth ? "smooth" : "auto" });
    try {
      const readings = await read("before", run, controller, engine);
      if (!readings) return;
      // Open the most telling cell, unless the visitor opened one while the grid was filling.
      const telling = firstTelling(buildGrid(run.plan, run.facts, readings));
      setPick(
        (current) => current ?? (telling ? { side: "before", factId: telling.factId, condition: telling.condition } : null),
      );
    } catch (err) {
      if (control.current === controller) fail(err);
    } finally {
      if (control.current === controller) {
        control.current = null;
        setPhase("idle");
      }
    }
  }, [begin, clearCalls, engine, facts, fail, notice, read]);

  const testRewrite = useCallback(
    async (rewritten: Notice, base: Run, controller: AbortController) => {
      const run: Run = {
        notice: rewritten,
        facts: base.facts,
        plan: planRun(rewritten, base.facts, TODAY),
        readings: [],
        done: false,
        reader: engine.kind,
      };
      setAfter(run);
      setPhase("retesting");
      const readings = await read("after", run, controller, engine);
      if (!readings) return;
      // Keep the visitor on the cell they were looking at, now in the new grid.
      setPick((current) => {
        if (current) return { ...current, side: "after" };
        const telling = firstTelling(buildGrid(run.plan, run.facts, readings));
        return telling ? { side: "after", factId: telling.factId, condition: telling.condition } : null;
      });
    },
    [engine, read],
  );

  const runRewrite = useCallback(async () => {
    if (!before?.done || !beforeGrid) return;
    const controller = begin();
    const base = before;
    setAfter(null);
    setRewrite({ status: "working", attempts: [] });
    setDraft("");
    setError(null);
    setPhase("finding");
    setPick((current) => (current?.side === "after" ? null : current));
    try {
      const live = () => control.current === controller;
      const outcome = await rewriteForSkimmers(engine, base.notice, base.facts, base.plan, beforeGrid, TODAY, {
        signal: controller.signal,
        onStage: (stage) => {
          if (live()) setPhase(stage);
        },
        onText: (delta) => {
          if (live()) setDraft((text) => text + delta);
        },
        onAttempt: (attempt) => {
          if (!live()) return;
          setDraft("");
          setRewrite((view) =>
            view?.status === "working" ? { status: "working", attempts: [...view.attempts, attempt] } : view,
          );
        },
        onCall: (note) => {
          if (live()) addCall(note);
        },
      });
      if (!live()) return;
      // Who wrote the lines, so that the result can say so: the scripted engine is a sentence pattern, not a model.
      setRewrite({ status: outcome.status, outcome, writer: engine.kind });
      if (outcome.status === "accepted") await testRewrite(outcome.notice, base, controller);
    } catch (err) {
      if (control.current === controller) {
        fail(err);
        // A rewrite that was stopped before code accepted it leaves nothing behind.
        setRewrite((view) => (view?.status === "working" ? null : view));
      }
    } finally {
      if (control.current === controller) {
        control.current = null;
        setPhase("idle");
      }
    }
  }, [addCall, before, beforeGrid, begin, engine, fail, testRewrite]);

  const retest = useCallback(async () => {
    if (!before?.done || rewrite?.status !== "accepted") return;
    const controller = begin();
    setError(null);
    try {
      await testRewrite(rewrite.outcome.notice, before, controller);
    } catch (err) {
      if (control.current === controller) fail(err);
    } finally {
      if (control.current === controller) {
        control.current = null;
        setPhase("idle");
      }
    }
  }, [before, begin, fail, rewrite, testRewrite]);

  const loadSample = (id: string) => {
    const sample = SAMPLES.find((entry) => entry.id === id);
    if (!sample) return;
    control.current?.abort();
    control.current = null;
    setPhase("idle");
    setSampleId(id);
    setNotice(sample.notice);
    setFacts(sample.facts);
    setBefore(null);
    setAfter(null);
    setRewrite(null);
    setPick(null);
    setError(null);
    setDraft("");
    clearCalls();
  };

  const editNotice = (change: Partial<Notice>) => {
    setSampleId(null);
    setNotice((current) => ({ ...current, ...change }));
  };
  const editFact = (id: string, change: Partial<Fact>) => {
    setSampleId(null);
    setFacts((current) => current.map((fact) => (fact.id === id ? { ...fact, ...change } : fact)));
  };
  const addFact = () => {
    setSampleId(null);
    serial.current += 1;
    setFacts((current) => [...current, { id: `own-${serial.current}`, question: "", answer: "" }]);
  };
  const removeFact = (id: string) => {
    setSampleId(null);
    setFacts((current) => current.filter((fact) => fact.id !== id));
  };

  const adoptRewrite = () => {
    if (rewrite?.status !== "accepted") return;
    setSampleId(null);
    setNotice(rewrite.outcome.notice);
  };

  const sample = SAMPLES.find((entry) => entry.id === sampleId);
  const picked = pick ? (pick.side === "before" ? before : after) : null;
  const pickedGrid = pick ? (pick.side === "before" ? beforeGrid : afterGrid) : null;
  const tested = before?.done === true;
  const accepted = rewrite?.status === "accepted" ? rewrite.outcome : null;
  const patternWrote = rewrite?.status === "accepted" && rewrite.writer === "scripted";
  const marks = useMemo(
    () => (accepted ? new Map(accepted.block.map((line) => [line.text, line.by] as const)) : undefined),
    [accepted],
  );
  const usingRewrite = accepted !== null && accepted.notice.body === notice.body;

  // Said before a run, about the engine in use now. After a run, each grid says who read it.
  const readerNote =
    engine.kind === "scripted" ? (
      <p className="kit-note">
        No model is loaded, so the reader on this page is a keyword matcher standing in for a small model. It picks
        the sentence that shares the most words with the question and copies the first date, time, number or phrase
        it finds there; for a yes or no it looks for a negating word such as “not”. It does not understand the text.
        A few of its slips are written in on purpose, such as a first answer that runs on too long, so that you can
        see code catch them. Its marks show how the test works, not how a model or a person reads the notice.
      </p>
    ) : engine.kind === "server" ? (
      <p className="kit-note">
        The reader is the model on your own server: each cut-down text and its question are sent to that server, and
        for a rewrite the subject, the questions and the answers.
      </p>
    ) : (
      <p className="kit-note">The reader is the model loaded in this browser tab.</p>
    );

  const caveat = (
    <p className="skim-test-caveat" role="note">
      <strong>A green grid is not evidence that people understood the notice.</strong> It shows that a weak, hurried
      machine reader could find each fact in what it was shown. Nothing here was compared with real readers. Use it as
      a cheap smoke test before real readers, not as a replacement for them, above all for a safety or deadline
      notice.
    </p>
  );

  let strip: ReactNode = null;
  if (phase === "testing" && before) {
    strip = <Progress done={before.readings.length} total={before.plan.asks.length} label="The reader is working through the notice" />;
  } else if (phase === "retesting" && after) {
    strip = <Progress done={after.readings.length} total={after.plan.asks.length} label="The same tests, on the rewrite" />;
  } else if (phase === "finding") {
    strip = <span className="kit-note">Finding the sentence to move for each yes or no fact…</span>;
  } else if (phase === "writing") {
    strip = <span className="kit-note">The model is writing the top lines…</span>;
  }

  return (
    <div className="skim-test">
      <Panel
        title="1 · A notice, and the facts that must land"
        actions={
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-pressed={editing}
            disabled={busy}
            onClick={() => setEditing((value) => !value)}
          >
            <Pencil size={13} aria-hidden /> {editing ? "Done editing" : "Edit, or paste your own"}
          </button>
        }
      >
        <div className="kit-stack">
          <div className="kit-row">
            <span className="kit-note">Bundled notices (all fictional):</span>
            <div className="kit-chips" role="group" aria-label="Bundled notices">
              {SAMPLES.map((entry) => (
                <button
                  type="button"
                  key={entry.id}
                  className="kit-chip"
                  aria-pressed={entry.id === sampleId}
                  onClick={() => loadSample(entry.id)}
                >
                  {entry.label}
                </button>
              ))}
            </div>
            {sample ? <span className="kit-note">{sample.sender}.</span> : null}
          </div>

          <div className="skim-test-setup">
            <div className="kit-stack">
              {editing ? (
                <>
                  <label className="kit-field">
                    Subject
                    <input
                      className="kit-input"
                      value={notice.subject}
                      maxLength={160}
                      onChange={(event) => editNotice({ subject: event.target.value })}
                    />
                  </label>
                  <label className="kit-field">
                    The notice
                    <textarea
                      className="kit-textarea skim-test-body"
                      value={notice.body}
                      maxLength={6000}
                      rows={14}
                      onChange={(event) => editNotice({ body: event.target.value })}
                    />
                  </label>
                  <p className="kit-note">
                    Leave an empty line between paragraphs. A line that starts with # is a heading; **two stars** around
                    words make them bold. Write in English: code reads dates, times, yes and no, and negating words
                    in English only.
                  </p>
                </>
              ) : (
                <NoticeView notice={notice} label="The notice" />
              )}
            </div>

            <div className="kit-stack">
              <div className="skim-test-label">The author's must-land facts</div>
              {editing ? (
                <>
                  {facts.map((fact, at) => (
                    <fieldset className="skim-test-fact-edit" key={fact.id}>
                      <legend>
                        Fact {at + 1}
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          aria-label={`Remove fact ${at + 1}`}
                          onClick={() => removeFact(fact.id)}
                        >
                          <Trash2 size={13} aria-hidden />
                        </button>
                      </legend>
                      <label className="kit-field">
                        Question a reader should be able to answer
                        <input
                          className="kit-input"
                          value={fact.question}
                          maxLength={140}
                          onChange={(event) => editFact(fact.id, { question: event.target.value })}
                        />
                      </label>
                      <label className="kit-field">
                        The answer (a date, a time, a number, a few words, or yes / no)
                        <input
                          className="kit-input"
                          value={fact.answer}
                          maxLength={80}
                          onChange={(event) => editFact(fact.id, { answer: event.target.value })}
                        />
                      </label>
                      {isYesNo(fact.answer) ? (
                        <label className="kit-field">
                          The same fact asked the other way round, so that the answer flips
                          <input
                            className="kit-input"
                            value={fact.opposite ?? ""}
                            maxLength={140}
                            onChange={(event) => editFact(fact.id, { opposite: event.target.value })}
                          />
                        </label>
                      ) : null}
                    </fieldset>
                  ))}
                  <div>
                    <button type="button" className="btn btn-sm" disabled={facts.length >= MAX_FACTS} onClick={addFact}>
                      <Plus size={13} aria-hidden /> Add a fact
                    </button>
                  </div>
                </>
              ) : (
                <ol className="skim-test-facts">
                  {facts.map((fact, at) => {
                    const warning = setup.warnings.find((entry) => entry.factId === fact.id);
                    return (
                      <li key={fact.id}>
                        <span className="skim-test-num mono">{at + 1}</span>
                        <div>
                          <div>
                            {fact.question} <strong>{fact.answer}</strong>
                          </div>
                          {isYesNo(fact.answer) && fact.opposite ? (
                            <div className="kit-note">
                              Also asked the other way round: {fact.opposite}{" "}
                              <strong>{fact.answer.trim().toLowerCase().startsWith("y") ? "no" : "yes"}</strong>
                            </div>
                          ) : null}
                          {fact.answer.trim() ? (
                            <div className="skim-test-kind">
                              <By who="code">code reads the answer as</By> {describeAnswer(fact.answer, TODAY)}
                            </div>
                          ) : null}
                          {warning ? <div className="skim-test-refused">{warning.text}</div> : null}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
              {setup.problems.length > 0 ? (
                <ul className="skim-test-problems">
                  {setup.problems.map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                </ul>
              ) : null}
              <p className="kit-note">
                A date without a year means the next such day on or after {TODAY_TEXT}, this demo's fixed date.
              </p>
            </div>
          </div>

          <div className="kit-row">
            <button
              type="button"
              className={tested && !changed ? "btn" : "btn btn-primary"}
              disabled={busy || setup.problems.length > 0}
              onClick={() => void runTest()}
            >
              {tested ? <RotateCcw size={14} aria-hidden /> : <Play size={14} aria-hidden />}
              {tested ? "Run the skim test again" : "Run the skim test"}
            </button>
            <span className="kit-note">
              {size ? sizeText(size) : "Fix the points above to run the test."}
            </span>
          </div>
        </div>
      </Panel>

      <div ref={resultsRef} className="skim-test-anchor">
        <Panel
          title="2 · Which fact survives which reader"
          hint={
            beforeGrid?.complete && afterGrid?.complete
              ? `${beforeGrid.percent}% before, ${afterGrid.percent}% after the rewrite`
              : undefined
          }
        >
          <div className="kit-stack">
            {busy ? (
              <div className="skim-test-strip">
                <div className="skim-test-strip-text">{strip}</div>
                <button type="button" className="btn btn-sm btn-danger" onClick={stop}>
                  <Square size={12} aria-hidden /> Stop
                </button>
              </div>
            ) : null}
            {error ? (
              <p className="skim-test-refused" role="alert">
                The run stopped with an error: {error}
              </p>
            ) : null}
            {changed && !busy ? (
              <p className="skim-test-refused">
                You have changed the notice or the facts since this run. Run the skim test again to test the new text.
              </p>
            ) : null}

            {!before || !beforeGrid ? (
              <div className="skim-test-readers">
                <p>
                  Nothing has been read yet. A deliberately weak machine reader will look for each fact under six
                  reading conditions. Each time it is shown only what code cut out of the notice, never more than{" "}
                  {MAX_SNIPPET_WORDS} words:
                </p>
                <ol>
                  {CONDITIONS.map((condition) => (
                    <li key={condition.id}>
                      <strong>{condition.name}.</strong> {condition.how}
                    </li>
                  ))}
                </ol>
                <p className="kit-note">
                  Code cuts those views out of the notice and compares every answer with the author's. The reader only
                  answers. A reply that is not a short answer (more than {MAX_ANSWER_WORDS} words, or more than{" "}
                  {MAX_YES_NO_WORDS} for a yes or no) is refused and asked for once more. So is a yes or no reply that
                  says both, neither, or yes with a negating word such as “not”. After a second such reply the reading
                  is “no clear answer” and does not count as found. A yes or no is asked both ways round, and once on a
                  blank text: a reader that gives the author's answers there is guessing from the questions, and none of
                  its readings of that fact count. These two checks do not catch every lucky guess.
                </p>
                {readerNote}
                {caveat}
              </div>
            ) : (
              <>
                <div className="skim-test-results">
                  <GridCard
                    title="Your notice"
                    side="before"
                    run={before}
                    grid={beforeGrid}
                    live={phase === "testing"}
                    pick={pick}
                    onPick={setPick}
                  />

                  {after && afterGrid ? (
                    <GridCard
                      title="After the rewrite"
                      side="after"
                      run={after}
                      grid={afterGrid}
                      live={phase === "retesting"}
                      pick={pick}
                      onPick={setPick}
                      sameReader={after.reader !== undefined && after.reader === before.reader}
                    />
                  ) : (
                    <section className="skim-test-card skim-test-next" aria-label="Rewrite for skimmers">
                      <header className="skim-test-card-head">
                        <h3>Rewrite for skimmers</h3>
                      </header>
                      {rewrite?.status === "working" ? (
                        <div className="kit-stack">
                          <Attempts attempts={rewrite.attempts} />
                          {phase === "writing" ? (
                            <div>
                              <div className="skim-test-label">
                                <By who="model">model is writing</By>
                              </div>
                              <Stream text={draft} live className="skim-test-lines" />
                            </div>
                          ) : (
                            <p className="kit-note">
                              A yes or no is never given to the model to restate. The reader is asked both phrasings
                              on each sentence of its paragraph, one sentence at a time, so that code can pick the one to
                              move.
                            </p>
                          )}
                        </div>
                      ) : rewrite?.status === "refused" ? (
                        <div className="kit-stack">
                          <p className="skim-test-refused">
                            <Badge tone="amber">code refused the rewrite</Badge> {rewrite.outcome.problem} Your notice is
                            unchanged.
                          </p>
                          <Attempts attempts={rewrite.outcome.attempts} />
                          <div>
                            <button
                              type="button"
                              className="btn"
                              disabled={busy || !tested || changed}
                              onClick={() => void runRewrite()}
                            >
                              <RotateCcw size={14} aria-hidden /> Try the rewrite again
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="kit-stack">
                          <p>
                            The model writes one short line for each fact that has a value. It is given the subject, the
                            questions and the answers, not the notice. Code checks every line against the author's
                            answers. For a yes or no, code itself moves the original sentence, if one answers both
                            phrasings when read alone. The lines go on top, every paragraph of your text stays as you
                            wrote it, and the same tests run again.
                          </p>
                          <p className="kit-note">
                            Code's checks on a model's line are word filters: its answer is in it as the same day, time,
                            number (with the same currency sign) or words, there is no other date, time or number, no
                            capitalised word after the first that is in neither the notice nor the facts, and a negating
                            word (“not”, “no”, “never” and the like) exactly where the line's question or answer has one.
                            The filters know English words only, and code does not judge the rest of the wording.
                            {engine.kind === "scripted"
                              ? " With no model loaded, the lines come from a fixed sentence pattern that stands in for the model. Its first reply stops after two lines on purpose, so that with more facts you can see code refuse it."
                              : null}
                          </p>
                          <div>
                            <button
                              type="button"
                              className={tested && !changed ? "btn btn-primary" : "btn"}
                              disabled={busy || !tested || changed}
                              onClick={() => void runRewrite()}
                            >
                              <PenLine size={14} aria-hidden /> Rewrite for skimmers
                            </button>
                          </div>
                          {tested && beforeGrid.passed === beforeGrid.total ? (
                            <p className="kit-note">Every cell already landed. A rewrite has little left to do.</p>
                          ) : null}
                          {tested ? null : busy ? (
                            <p className="kit-note">Available when the test has finished.</p>
                          ) : (
                            <div className="kit-row">
                              <span className="kit-note">The test was stopped before the end.</span>
                              <button
                                type="button"
                                className="btn btn-sm"
                                disabled={setup.problems.length > 0}
                                onClick={() => void runTest()}
                              >
                                <RotateCcw size={13} aria-hidden /> Run the test again
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </section>
                  )}
                </div>

                {caveat}

                <ul className="skim-test-legend" aria-label="What the marks mean">
                  <li>
                    <span className="skim-test-cell skim-test-cell-pass skim-test-key">
                      <CellIcon state="pass" />
                    </span>
                    landed
                  </li>
                  <li>
                    <span className="skim-test-cell skim-test-cell-miss skim-test-key">
                      <CellIcon state="miss" />
                    </span>
                    not found
                  </li>
                  <li>
                    <span className="skim-test-cell skim-test-cell-wrong skim-test-key">
                      <CellIcon state="wrong" />
                    </span>
                    wrong answer
                  </li>
                  <li>
                    <span className="skim-test-cell skim-test-cell-guess skim-test-key">
                      <CellIcon state="guess" />
                    </span>
                    guess caught by the opposite phrasing or the blank text
                  </li>
                  <li>
                    <span className="skim-test-cell skim-test-cell-unclear skim-test-key">
                      <CellIcon state="unclear" />
                    </span>
                    no clear answer, asked twice
                  </li>
                </ul>
                <ol className="skim-test-factkey">
                  {before.facts.map((fact, at) => (
                    <li key={fact.id}>
                      <span className="skim-test-num mono">{at + 1}</span> {fact.question} <strong>{fact.answer}</strong>
                    </li>
                  ))}
                </ol>

                {pick && picked && pickedGrid ? (
                  <Detail
                    run={picked}
                    grid={pickedGrid}
                    pick={pick}
                    title={pick.side === "before" ? "in your notice" : "after the rewrite"}
                  />
                ) : (
                  <p className="kit-note">Select a cell to see what that reader saw, what it answered and what code decided.</p>
                )}
              </>
            )}
          </div>
        </Panel>
      </div>

      {accepted ? (
        <Panel
          title="3 · What the rewrite changed"
          hint="Only the top lines are new. Every paragraph of your text is still there, unchanged."
        >
          <div className="skim-test-setup">
            <div className="kit-stack">
              <div className="skim-test-label">The new top lines</div>
              <ol className="skim-test-block">
                {accepted.block.map((line) => {
                  const lift = accepted.lifts.find((entry) => entry.sentence === line.text);
                  return (
                    <li key={line.text} className={`skim-test-mark-${line.by}`}>
                      <p>{line.text}</p>
                      {line.by === "model" ? (
                        <div className="skim-test-kind">
                          <By who="model">model wrote</By> <By who="code">code checked the answer is in it</By>
                        </div>
                      ) : (
                        <div className="skim-test-kind">
                          <By who="code">code moved it, word for word</By>
                          <span className="kit-note">
                            from paragraph {lift?.paragraph ?? "?"}: a yes or no is not given to the model to restate
                          </span>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
              {accepted.unliftable.map((factId) => {
                const at = before?.facts.findIndex((fact) => fact.id === factId) ?? -1;
                return (
                  <p className="skim-test-refused" key={factId}>
                    {beforeGrid?.blind.includes(factId)
                      ? `Fact ${at + 1} is a yes or no that this reader answers without reading, so code cannot tell which sentence says it. Nothing was moved for it.`
                      : `Fact ${at + 1} is a yes or no, and code found no passage to move for it. It moves only a sentence, or a paragraph of ${MAX_LIFT_WORDS} words at most, that answers both phrasings when read alone. That one needs a clearer sentence from you.`}
                  </p>
                );
              })}
              {accepted.dropped.length > 0 ? (
                <p className="kit-note">
                  Code left out {accepted.dropped.length} line{accepted.dropped.length > 1 ? "s" : ""} the model wrote that
                  held no fact.
                </p>
              ) : null}
              <Attempts attempts={accepted.attempts} />
              {accepted.block.some((line) => line.by === "model") ? (
                <p className="kit-note">
                  {patternWrote
                    ? "No model was loaded: the lines marked “model wrote” came from a fixed sentence pattern that stands in for the model. "
                    : null}
                  Those checks are word filters, so a line the model wrote can still say something the notice does
                  not. Read the lines before you use them.
                </p>
              ) : null}
              <div className="kit-row">
                <button type="button" className="btn" disabled={busy || usingRewrite} onClick={adoptRewrite}>
                  {usingRewrite ? "The rewrite is now your notice" : "Use the rewrite as my notice"}
                </button>
                {after && !after.done && !busy ? (
                  <button type="button" className="btn" onClick={() => void retest()}>
                    <RotateCcw size={14} aria-hidden /> Run the tests on the rewrite
                  </button>
                ) : null}
              </div>
              {afterGrid?.complete && afterGrid.passed < afterGrid.total ? (
                <p className="kit-note">
                  Not everything lands yet. The preview holds only {PREVIEW_CHARS} characters, and a line can still be
                  misread. Open the remaining cells to see why.
                </p>
              ) : null}
            </div>
            <div className="kit-stack">
              <div className="skim-test-label">The rewritten notice</div>
              <NoticeView notice={accepted.notice} label="The rewritten notice" marks={marks} />
            </div>
          </div>
        </Panel>
      ) : null}

      <CallLog entries={log.entries} title="Calls, and what code did with each reply" />
    </div>
  );
}
