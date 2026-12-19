/**
 * Show Only What They Asked For: a redactor for a bank statement exported as CSV, run in the page.
 *
 * The page only wires things together. The model's part is one word per merchant, asked twice
 * (`labelAll` in logic.ts). Which lines go on show, the redacted copy, its reconciliation check,
 * the figures the reader asked for and whether the copy may be exported are all code, recomputed
 * on every change with no model call: pick another purpose and the copy is rebuilt at once.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Play, RotateCcw, Square } from "lucide-react";
import {
  Badge,
  CallLog,
  Panel,
  Progress,
  Stat,
  askChoice,
  clip,
  isAbort,
  useCallLog,
  useDemoEngine,
} from "../kit/index.js";
import { brain } from "./brain.js";
import { EXAMPLE_CSV, SAMPLE_INPUT } from "./data.js";
import {
  buildStatement,
  checkCopy,
  checkStatement,
  copyKey,
  exportAllowed,
  factsFor,
  formatDate,
  keepTick,
  labelAll,
  merchantsOf,
  parseStatementCsv,
  purposeOf,
  readingRequest,
  redact,
  showFor,
  toCents,
  toCsv,
  viewLines,
  clampDueDay,
  type CallReport,
  type Decision,
  type PurposeId,
  type Statement,
  type Verdict,
} from "./logic.js";
import {
  CheckBlock,
  ConfirmExport,
  FactTiles,
  OriginalTable,
  OwnStatement,
  PurposePicker,
  ReviewTray,
  Sheet,
  type LineFilter,
} from "./parts.js";
import "./style.css";

const SAMPLE: Statement = buildStatement(SAMPLE_INPUT);

/** The scripted engine answers at once: this is how long each merchant stays on screen. A real model is never slowed. */
const SCRIPTED_BEAT_MS = 25;

const PRINT_CLASS = "show-only-printing";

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

/** The part of a prompt that changes from call to call; the full wording is shown once, below the log. */
function shortPrompt(report: CallReport): string {
  const lines = report.prompt.split("\n");
  const line = report.pass === "a" ? lines.filter((candidate) => candidate.endsWith("->")).at(-1) : lines[0];
  return `${line ?? ""}${report.attempt > 1 ? "\n(asked again, with the list repeated)" : ""}`;
}

export default function Demo() {
  const engine = useDemoEngine(brain);
  const log = useCallLog(60);
  const [statement, setStatement] = useState<Statement>(SAMPLE);
  const [verdicts, setVerdicts] = useState<Record<string, Verdict>>({});
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  /** The merchants the person holds back from the copy, by key. Their labels stay as they are. */
  const [held, setHeld] = useState<ReadonlySet<string>>(() => new Set<string>());
  const [purposeId, setPurposeId] = useState<PurposeId>("rental");
  /** The key of the copy the person ticked as read, or null. Export is allowed for that copy only. */
  const [confirmedKey, setConfirmedKey] = useState<string | null>(null);
  const [dueDay, setDueDay] = useState(1);
  const [filter, setFilter] = useState<LineFilter>("all");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [ownProblem, setOwnProblem] = useState<string | null>(null);
  const [ownNotes, setOwnNotes] = useState<readonly string[]>([]);
  const [printProblem, setPrintProblem] = useState<string | null>(null);
  const [today] = useState(todayIso);

  /** The verdicts as of now, for a run that carries on from them. */
  const verdictsRef = useRef(verdicts);
  const runRef = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const engineRef = useRef(engine);
  const runButton = useRef<HTMLButtonElement>(null);
  /** Set when another statement is loaded: the run button takes the focus once it is drawn. */
  const focusRun = useRef(false);
  const { add: addCall, clear: clearCalls } = log;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      runRef.current?.abort();
      document.documentElement.classList.remove(PRINT_CLASS);
    };
  }, []);

  const stop = useCallback(() => {
    runRef.current?.abort();
    runRef.current = null;
    setBusy(false);
  }, []);

  /**
   * Forgets every label the model gave. The person's own calls (labels from the review tray,
   * merchants held back) go too, unless `keepYours`: a fresh run on the same statement keeps them.
   */
  const forget = useCallback(
    (keepYours = false) => {
      verdictsRef.current = {};
      setVerdicts({});
      if (!keepYours) {
        setDecisions({});
        setHeld(new Set<string>());
      }
      setFilter("all");
      clearCalls();
    },
    [clearCalls],
  );

  // Labels belong to the model that wrote them: another engine starts from nothing.
  useEffect(() => {
    if (engineRef.current === engine) return;
    engineRef.current = engine;
    const hadLabels = Object.keys(verdictsRef.current).length > 0;
    stop();
    forget();
    setNotice(hadLabels ? `The model changed to ${engine.label}, so the labels were cleared. Every line is hidden again until it is relabelled.` : null);
  }, [engine, stop, forget]);

  useEffect(() => {
    if (!focusRun.current) return;
    focusRun.current = false;
    runButton.current?.scrollIntoView({ block: "center" });
    runButton.current?.focus({ preventScroll: true });
  }, [statement]);

  const merchants = useMemo(() => merchantsOf(statement), [statement]);
  /** The labels on show: those of the purpose, and the page has no other way to add one. */
  const showing = useMemo(() => showFor(purposeId), [purposeId]);
  const views = useMemo(
    () => viewLines(statement, verdicts, decisions, showing, held),
    [statement, verdicts, decisions, showing, held],
  );
  const copy = useMemo(
    () => redact(statement, new Set(views.filter((view) => view.status === "shown").map((view) => view.line.id))),
    [statement, views],
  );
  const check = useMemo(() => checkCopy(copy), [copy]);
  const key = useMemo(() => copyKey(copy), [copy]);
  /** True while the tick stands for the copy as it is now: any change to the copy takes it away. */
  const ticked = confirmedKey === key;
  const exportReady = exportAllowed(copy, confirmedKey, busy);
  // A change to what the copy shows clears the tick for good: going back to the copy that was
  // ticked does not bring the tick back.
  useEffect(() => {
    setConfirmedKey((current) => keepTick(current, copy));
  }, [copy]);
  const statementCheck = useMemo(() => checkStatement(statement), [statement]);
  const facts = useMemo(() => {
    const byId = new Map(views.map((view) => [view.line.id, view]));
    return factsFor(purposeId, statement, (line) => byId.get(line.id)?.label ?? null, {
      rentDueDay: dueDay,
      setByHand: (line) => byId.get(line.id)?.by === "you",
    });
  }, [purposeId, statement, views, dueDay]);
  const reviewItems = useMemo(
    () =>
      merchants.flatMap((merchant) => {
        const verdict = verdicts[merchant.key];
        return verdict?.state === "review" ? [{ merchant, verdict }] : [];
      }),
    [merchants, verdicts],
  );

  const labelled = merchants.reduce((count, merchant) => count + (verdicts[merchant.key] ? 1 : 0), 0);
  const total = merchants.length;
  const started = labelled > 0;
  const complete = total > 0 && labelled === total;
  const shownLines = views.reduce((count, view) => count + (view.status === "shown" ? 1 : 0), 0);
  const reviewLines = views.reduce((count, view) => count + (view.status === "review" ? 1 : 0), 0);
  /** Merchants in review that the person has not decided on yet. */
  const openReview = reviewItems.reduce((count, item) => count + (decisions[item.merchant.key] === undefined ? 1 : 0), 0);
  const purpose = purposeOf(purposeId);
  const own = statement !== SAMPLE;
  const hiddenByYou = held.size;

  const start = async (fresh: boolean) => {
    runRef.current?.abort();
    const controller = new AbortController();
    runRef.current = controller;
    const { signal } = controller;
    const live = () => alive.current && runRef.current === controller && !signal.aborted;
    // A fresh run asks the model again. What the person decided is theirs, and is kept: a merchant
    // held back stays out, and a label from the review tray stays while the merchant is in review.
    if (fresh) forget(true);
    setBusy(true);
    setNotice(null);
    try {
      await labelAll({ engine, askChoice }, merchants, {
        signal,
        known: verdictsRef.current,
        onCall: (report) => {
          if (!live()) return;
          addCall({
            label: `Reading ${report.pass === "a" ? 1 : 2}: ${clip(report.description, 44)}`,
            prompt: shortPrompt(report),
            reply: report.reply,
            check: report.check,
            flagged: report.flagged,
            ms: report.ms,
          });
        },
        onVerdict: (merchant, verdict) => {
          if (!live()) return;
          verdictsRef.current = { ...verdictsRef.current, [merchant.key]: verdict };
          setVerdicts(verdictsRef.current);
          // The review tray is the one place a person's label can be changed. A merchant that is
          // no longer in review would keep that label with no way to take it back, so it goes.
          if (verdict.state === "agreed") {
            setDecisions((current) => {
              if (!Object.hasOwn(current, merchant.key)) return current;
              const { [merchant.key]: _gone, ...rest } = current;
              return rest;
            });
          }
        },
        ...(engine.kind === "scripted" ? { pause: () => pause(SCRIPTED_BEAT_MS, signal) } : {}),
      });
    } catch (error) {
      if (!isAbort(error) && live()) {
        const why = error instanceof Error ? error.message : String(error);
        setNotice(`The model stopped answering (${clip(why, 140)}). The labels so far are kept, and every other line stays hidden.`);
      }
    } finally {
      if (alive.current && runRef.current === controller) {
        runRef.current = null;
        setBusy(false);
      }
    }
  };

  const hideMerchant = useCallback((key: string) => {
    setHeld((current) => new Set(current).add(key));
  }, []);

  const unhideMerchant = useCallback((key: string) => {
    setHeld((current) => {
      const next = new Set(current);
      next.delete(key);
      return next;
    });
  }, []);

  const unhideAll = () => setHeld(new Set<string>());

  const decide = useCallback((key: string, decision: Decision | null) => {
    setDecisions((current) => {
      if (decision !== null) return { ...current, [key]: decision };
      const { [key]: _gone, ...rest } = current;
      return rest;
    });
  }, []);

  const switchStatement = (next: Statement) => {
    stop();
    forget();
    setNotice(null);
    setStatement(next);
    // The new statement is at the top of the page: take the visitor to its one next step.
    focusRun.current = true;
  };

  const loadOwn = (text: string, openingText: string) => {
    const opening = openingText.trim() === "" ? 0 : toCents(openingText);
    if (opening === null) {
      setOwnProblem("The opening balance is not an amount.");
      setOwnNotes([]);
      return;
    }
    const result = parseStatementCsv(text, { opening });
    if (!result.ok) {
      setOwnProblem(result.problem);
      setOwnNotes([]);
      return;
    }
    setOwnProblem(null);
    setOwnNotes([
      `Loaded ${result.statement.lines.length} lines from ${merchantsOf(result.statement).length} merchants. It is at the top of the page, with every line hidden until it is labelled.`,
      ...result.notes,
    ]);
    switchStatement(result.statement);
  };

  const backToSample = () => {
    setOwnProblem(null);
    setOwnNotes([]);
    switchStatement(SAMPLE);
  };

  const download = () => {
    // The buttons are off until the copy is ticked as read; the check is made here as well.
    if (!exportAllowed(copy, confirmedKey, busy)) return;
    const blob = new Blob([toCsv(copy, today)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "statement-redacted.csv";
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const print = () => {
    if (!exportAllowed(copy, confirmedKey, busy)) return;
    // The print view is cut down to the copy with the CSS selector :has(). A browser without it
    // would print the whole page, the unredacted statement included: better not to print at all.
    if (typeof CSS === "undefined" || !CSS.supports("selector(:has(*))")) {
      setPrintProblem(
        "This browser cannot print the copy on its own: the whole page would print, your full statement included. Use the CSV instead.",
      );
      return;
    }
    setPrintProblem(null);
    const root = document.documentElement;
    const done = () => {
      root.classList.remove(PRINT_CLASS);
      window.removeEventListener("afterprint", done);
    };
    root.classList.add(PRINT_CLASS);
    window.addEventListener("afterprint", done);
    window.print();
  };

  const example = merchants[0];
  const period = `${formatDate(statement.from)} to ${formatDate(statement.to)}`;

  return (
    <div className="show-only-root">
      <Panel
        title={statement.name}
        hint={`${statement.lines.length} lines from ${total} merchants, ${period}${own ? "" : " (fictional)"}`}
      >
        <div className="kit-stack">
          <div className="show-only-runbar">
            <button
              ref={runButton}
              type="button"
              className={`btn ${busy || complete ? "" : "btn-primary"}`}
              disabled={total === 0}
              onClick={() => (busy ? stop() : void start(complete))}
            >
              {busy ? (
                <>
                  <Square size={14} aria-hidden /> Stop
                </>
              ) : complete ? (
                <>
                  <RotateCcw size={14} aria-hidden /> Label it all again
                </>
              ) : started ? (
                <>
                  <Play size={14} aria-hidden /> Carry on: {total - labelled} merchants left
                </>
              ) : (
                <>
                  <Play size={14} aria-hidden /> Label and redact the statement
                </>
              )}
            </button>
            {!busy && started && !complete ? (
              <button type="button" className="btn btn-ghost" onClick={() => void start(true)}>
                <RotateCcw size={14} aria-hidden /> Start over
              </button>
            ) : null}
            <div className="show-only-runtext">
              {busy ? (
                <Progress done={labelled} total={total} label="Merchants done" />
              ) : (
                <p className="kit-note" role="status">
                  {complete
                    ? `All ${total} merchants are done: ${shownLines} lines on show, ${statement.lines.length - shownLines} hidden, ${openReview} merchants waiting in the review tray. Change the purpose below: the copy is rebuilt with no model call.`
                    : started
                      ? `Stopped at ${labelled} of ${total} merchants. Whatever is not labelled stays hidden.`
                      : `${total} merchants, each read twice by ${engine.kind === "scripted" ? "the scripted stand-in" : engine.label}. A line stays hidden until both readings agree on its label, or you set one yourself.`}
                </p>
              )}
            </div>
          </div>
          {notice ? (
            <p className="kit-note kit-note-warn" role="alert">
              {notice}
            </p>
          ) : null}
        </div>
      </Panel>

      <Panel title="Who is asking, and what do they need?" hint="changing this asks the model nothing">
        <div className="kit-stack">
          <PurposePicker purposeId={purposeId} onPurpose={setPurposeId} />
          <p className="kit-note">
            What may be left out is for you and the reader to settle. This page puts a line on show only when both
            readings gave it a label this purpose shows, or when you gave it that label yourself in the review tray.
          </p>
        </div>
      </Panel>

      <div className="show-only-stats">
        <Stat label="Merchants done" value={`${labelled} of ${total}`} hint="two readings each, asked once" />
        <Stat label="Lines on show" value={<span className="show-only-good">{shownLines}</span>} hint={`to ${purpose.reader}`} />
        <Stat label="Lines hidden" value={statement.lines.length - shownLines} hint="no description, date or amount in the copy" />
        <Stat
          label="In review"
          value={<span className={openReview > 0 ? "show-only-warn" : undefined}>{openReview}</span>}
          hint={
            openReview > 0
              ? `merchants, ${reviewLines} lines, all hidden`
              : reviewItems.length > 0
                ? `all ${reviewItems.length} decided by you`
                : "merchants code would not label"
          }
        />
      </div>

      <div className="show-only-split">
        <Panel
          title="Your statement"
          hint={engine.kind === "server" ? "descriptions go to your own server to be labelled" : "read in this page"}
          flush
          actions={
            <div className="kit-chips" role="group" aria-label="Which lines to list">
              {(
                [
                  ["all", `All ${statement.lines.length}`],
                  ["shown", `On show ${shownLines}`],
                  ["review", `In review ${reviewLines}`],
                ] as const
              ).map(([id, text]) => (
                <button key={id} type="button" className="kit-chip" aria-pressed={filter === id} onClick={() => setFilter(id)}>
                  {text}
                </button>
              ))}
            </div>
          }
        >
          <p className="show-only-key">
            <span className="show-only-model">Violet</span>: the model&apos;s label, both readings agreeing.{" "}
            <span className="show-only-good">Green</span>: code put the line on show.{" "}
            <span className="show-only-warn">Amber</span>: code would not use the label.
            {hiddenByYou > 0 ? (
              <>
                {" "}
                {hiddenByYou === 1 ? "One merchant is" : `${hiddenByYou} merchants are`} hidden by you.{" "}
                <button type="button" className="kit-link" onClick={unhideAll}>
                  Put {hiddenByYou === 1 ? "it" : "them"} back
                </button>
              </>
            ) : null}
          </p>
          <OriginalTable views={views} filter={filter} onHide={hideMerchant} onUndo={unhideMerchant} />
        </Panel>

        <Panel
          title={`What ${purpose.reader} gets`}
          flush
          actions={
            check.printed ? (
              <Badge tone={check.ok ? "emerald" : "amber"}>
                {check.ok ? "reconciliation check: adds up" : "reconciliation check: does not add up"}
              </Badge>
            ) : (
              <Badge tone="amber">no reconciliation check</Badge>
            )
          }
        >
          <Sheet copy={copy} today={today} />
          <ConfirmExport
            copy={copy}
            ticked={ticked}
            ready={exportReady}
            busy={busy}
            onTick={(on) => setConfirmedKey(on ? key : null)}
            onDownload={download}
            onPrint={print}
          />
          {printProblem ? (
            <p className="kit-note kit-note-warn show-only-under" role="alert">
              {printProblem}
            </p>
          ) : null}
        </Panel>
      </div>

      <div className="kit-cols">
        <Panel title="Reconciliation check" hint="by code, from the copy alone">
          <CheckBlock check={check} statementCheck={statementCheck} statedBalances={statement.statedBalances} />
        </Panel>
        <Panel
          title="Review tray"
          hint={
            reviewItems.length === 0
              ? undefined
              : openReview > 0
                ? `${openReview} of ${reviewItems.length} merchants still hidden until you decide`
                : `all ${reviewItems.length} merchants decided by you`
          }
          flush
        >
          <ReviewTray
            items={reviewItems}
            decisions={decisions}
            held={held}
            showing={showing}
            started={started}
            complete={complete}
            onDecide={decide}
          />
        </Panel>
      </div>

      <Panel
        title={`What ${purpose.reader} asked to know`}
        hint="computed from the whole statement, hidden lines included"
        actions={
          purposeId !== "income" ? (
            <label className="show-only-due">
              <span>Rent is due on day</span>
              <input
                className="kit-input mono"
                type="number"
                min={1}
                max={31}
                value={dueDay}
                onChange={(event) => setDueDay(clampDueDay(Number(event.target.value)))}
              />
            </label>
          ) : undefined
        }
      >
        <div className="kit-stack">
          <FactTiles facts={facts} complete={complete} started={started} />
          <p className="kit-note">
            These figures are on this page only: they are not part of the copy. A checked label is one that both
            readings named and that fits the direction of the money. That is a check for agreement, not for truth. A
            figure that counts a label you set yourself says so.
          </p>
          {openReview > 0 ? (
            <p className="kit-note">
              {openReview === 1 ? "One merchant in review is" : `${openReview} merchants in review are`} left out of the
              figures that rest on labels, until you decide on {openReview === 1 ? "it" : "them"} in the review tray.
            </p>
          ) : null}
        </div>
      </Panel>

      <CallLog entries={log.entries} title="What the model was asked" />

      {example ? (
        <details className="show-only-prompts">
          <summary>The two wordings in full, for the first merchant</summary>
          <div className="show-only-prompt-grid">
            {(["a", "b"] as const).map((pass) => {
              const request = readingRequest(pass, example);
              return (
                <div key={pass}>
                  <h3>Reading {pass === "a" ? 1 : 2}</h3>
                  <pre className="mono">{`${request.system}\n\n${request.prompt}`}</pre>
                </div>
              );
            })}
          </div>
        </details>
      ) : null}

      <Panel title="Try your own statement" hint="CSV, read in this page">
        <OwnStatement
          example={EXAMPLE_CSV}
          own={own}
          busy={busy}
          problem={ownProblem}
          notes={ownNotes}
          onLoad={loadOwn}
          onSample={backToSample}
        />
      </Panel>
    </div>
  );
}
