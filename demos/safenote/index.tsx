/**
 * SafeNote: a note home in a language the model cannot write.
 *
 * The page only wires things together. `checkNote` (run.ts) asks the model two small things per
 * sentence; logic.ts decides what its replies are worth and builds the note from the phrasebook.
 * The note on screen is always `assembleNote(rows, lang, today)`: change the language or today's
 * date and code builds it again, with no model call. Copy and the phone preview wait for
 * `copyGate`: the whole note checked, and every line approved by the sender.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, Eraser, Play, Square } from "lucide-react";
import { CallLog, Panel, Progress, Stat, isAbort, useCallLog, useDemoEngine } from "../kit/index.js";
import { brain } from "./brain.js";
import { FIRST_SAMPLE, SAMPLES, SAMPLE_TODAY } from "./data.js";
import {
  MAX_NOTE_CHARS,
  MAX_PARTS,
  NO_APPROVALS,
  assembleNote,
  copyGate,
  copyText,
  formatDate,
  isApproved,
  isIsoDate,
  lineNotes,
  repeatsOf,
  repliesFor,
  serverNotice,
  setApproval,
  shareDetail,
  splitNote,
  tally,
  type Approvals,
  type CopyState,
  type Row,
} from "./logic.js";
import { CopyBar, DemoBanner, LangTabs, Legend, NoteLines, Phone, Phrasebook, SentenceList, type Active } from "./parts.js";
import type { Lang } from "./phrasebook.js";
import { checkNote } from "./run.js";
import "./style.css";

/**
 * How long each step stays on screen with the scripted engine, which answers at once. A real
 * model is never slowed down.
 */
const BEAT = { match: 260, slots: 260, done: 140 } as const;

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    if (signal.aborted) {
      stop();
      return;
    }
    const onAbort = () => {
      window.clearTimeout(timer);
      stop();
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

type Outcome = { kind: "done" } | { kind: "stopped" } | { kind: "failed"; message: string } | null;

export default function Demo() {
  const engine = useDemoEngine(brain);
  const log = useCallLog(40);
  const [text, setText] = useState(FIRST_SAMPLE.text);
  const [sampleId, setSampleId] = useState<string | null>(FIRST_SAMPLE.id);
  const [today, setToday] = useState(SAMPLE_TODAY);
  const [lang, setLang] = useState<Lang>("he");
  const [rows, setRows] = useState<Row[]>([]);
  const [active, setActive] = useState<Active>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [taps, setTaps] = useState<string[]>([]);
  const [approvals, setApprovals] = useState<Approvals>(NO_APPROVALS);
  /** The text that was last handed to the clipboard, and whether the browser took it. */
  const [copied, setCopied] = useState<{ text: string; ok: boolean } | null>(null);

  const runRef = useRef<AbortController | null>(null);
  const startedAt = useRef(0);
  const alive = useRef(true);
  const textRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      runRef.current?.abort();
    };
  }, []);

  const allParts = useMemo(() => splitNote(text), [text]);
  const parts = useMemo(() => allParts.slice(0, MAX_PARTS), [allParts]);
  const note = useMemo(() => assembleNote(rows, lang, today), [rows, lang, today]);
  const repeats = useMemo(() => repeatsOf(rows), [rows]);
  const offered = useMemo(() => repliesFor(rows), [rows]);
  const totals = useMemo(() => tally(rows), [rows]);
  const held = rows.filter((row) => row.status === "held");
  const sample = SAMPLES.find((entry) => entry.id === sampleId);
  // Every part counts, also those past the limit: a note that was not checked whole is not copied.
  const copyState = useMemo<CopyState>(
    () => ({ note: text, unchecked: allParts.length - rows.length, busy }),
    [text, allParts.length, rows.length, busy],
  );
  const gate = useMemo(() => copyGate(note.lines, approvals, copyState), [note, approvals, copyState]);

  // Editing the note and checking it again both come through here: the approvals go with the run.
  const clearRun = () => {
    setRows([]);
    setActive(null);
    setOutcome(null);
    setTaps([]);
    setApprovals(NO_APPROVALS);
    setCopied(null);
  };

  const copy = () => {
    const out = copyText(note.lines, approvals, copyState);
    if (out === null) return;
    const done = (ok: boolean) => {
      if (alive.current) setCopied({ text: out, ok });
    };
    // No clipboard on a page that is not served securely: say so instead of doing nothing.
    if (!navigator.clipboard) return done(false);
    void navigator.clipboard.writeText(out).then(
      () => done(true),
      () => done(false),
    );
  };

  const write = (next: string, from: string | null) => {
    if (busy) return;
    setText(next);
    setSampleId(from);
    clearRun();
  };

  const start = async () => {
    // The ref is the guard: `busy` is state, and a second call could still see the old value.
    if (busy || runRef.current || parts.length === 0) return;
    const controller = new AbortController();
    runRef.current = controller;
    startedAt.current = performance.now();
    const scripted = engine.kind === "scripted";
    clearRun();
    log.clear();
    setBusy(true);
    try {
      await checkNote(engine, parts, {
        signal: controller.signal,
        onCall: (call) => {
          if (alive.current) log.add(call);
        },
        onStage: async (stage) => {
          if (!alive.current) return;
          if (stage.stage === "done") {
            setRows((list) => [...list, stage.row]);
            setActive(null);
          } else {
            setActive({ partId: stage.partId, stage: stage.stage });
          }
          if (scripted) await pause(BEAT[stage.stage], controller.signal);
        },
      });
      if (alive.current) setOutcome({ kind: "done" });
    } catch (error) {
      if (!alive.current) return;
      if (isAbort(error)) setOutcome({ kind: "stopped" });
      else setOutcome({ kind: "failed", message: error instanceof Error ? error.message : String(error) });
    } finally {
      if (runRef.current === controller) runRef.current = null;
      if (alive.current) {
        setBusy(false);
        setActive(null);
      }
    }
  };

  // Start and Stop are one button, so that it keeps the keyboard focus. The second click of a
  // double click must not stop the run it just started.
  const stop = () => {
    if (performance.now() - startedAt.current > 400) runRef.current?.abort();
  };

  // A "today" in year 0 makes `formatDate` show the year.
  const todayText = formatDate("en", today, "0000-01-01");
  const ready = parts.length > 0;
  // Said on the page itself, not only under "How it works": with a server, the sentences go to it.
  const leaves = serverNotice(engine);

  return (
    <div className="safenote">
      <DemoBanner />
      <div className="safenote-cols">
        <Panel title="1. The sender writes, in English" hint={sample?.from}>
          <div className="kit-stack">
            <div className="kit-chips" role="group" aria-label="Sample notes">
              {SAMPLES.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className="kit-chip"
                  aria-pressed={entry.id === sampleId}
                  disabled={busy}
                  onClick={() => write(entry.text, entry.id)}
                >
                  {entry.label}
                </button>
              ))}
              <button
                type="button"
                className="kit-chip"
                disabled={busy}
                onClick={() => {
                  write("", null);
                  textRef.current?.focus();
                }}
              >
                <Eraser size={12} aria-hidden /> Write your own
              </button>
            </div>

            <label className="kit-field">
              <span>The note. One thing per sentence works best.</span>
              <textarea
                ref={textRef}
                className="kit-textarea safenote-text"
                value={text}
                maxLength={MAX_NOTE_CHARS}
                readOnly={busy}
                placeholder="Parents meeting on Monday at 6 pm in the school hall. Please bring a water bottle."
                onChange={(event) => write(event.target.value, null)}
              />
            </label>
            {leaves ? <p className="kit-note kit-note-warn">{leaves}</p> : null}

            <div className="kit-row">
              <button
                type="button"
                className={`btn ${busy ? "btn-danger" : "btn-primary"}`}
                disabled={!busy && !ready}
                onClick={busy ? stop : () => void start()}
              >
                {busy ? (
                  <>
                    <Square size={14} aria-hidden /> Stop
                  </>
                ) : (
                  <>
                    <Play size={14} aria-hidden /> {outcome ? "Check the note again" : "Check the note"}
                  </>
                )}
              </button>
              <span className="kit-note">
                {ready
                  ? `${parts.length} ${parts.length === 1 ? "part" : "parts"}. Each gets at most two small jobs, and each job at most two tries.`
                  : "Write a sentence to start."}
              </span>
            </div>

            <div role="status" aria-live="polite" className="kit-stack">
              {busy ? <Progress done={rows.length} total={parts.length} label="Sentences checked" /> : null}
              {outcome?.kind === "stopped" ? (
                <p className="kit-note kit-note-warn">
                  Stopped after {rows.length} of {parts.length}. What was checked so far is kept. Check the note again
                  to finish.
                </p>
              ) : null}
              {outcome?.kind === "failed" ? (
                <p className="kit-note kit-note-warn">
                  The model stopped answering ({outcome.message}). What was checked so far is kept. Look at the engine
                  in the pill at the top right, then check the note again.
                </p>
              ) : null}
              {allParts.length > MAX_PARTS ? (
                <p className="kit-note kit-note-warn">
                  A note this long is cut off: only the first {MAX_PARTS} parts are checked. Copy stays off for a note
                  that was not checked whole, so shorten it.
                </p>
              ) : null}
            </div>

            {outcome?.kind === "done" ? (
              <div className="kit-stats">
                <Stat label="In the note" value={<span className="safenote-code">{totals.sent - repeats.size}</span>} hint="phrases from the phrasebook" />
                <Stat
                  label="Not sent"
                  value={<span className={totals.held ? "safenote-amber" : undefined}>{totals.held}</span>}
                  hint="rephrase or drop"
                />
                <Stat
                  label="Replies refused"
                  value={<span className={totals.refused ? "safenote-amber" : undefined}>{totals.refused}</span>}
                  hint={`of ${totals.calls} model replies`}
                />
              </div>
            ) : null}

            <p className="kit-note">
              Write in English: the phrasebook's key words are English in this demo. The model is not asked to write
              Hebrew, Arabic or Russian, and no word of its replies is copied into the note. It only says which phrase
              a sentence means, and points at the day, time, amount and place in it. A name you type stays out of the
              note: no phrase has a place for one.
            </p>
          </div>
        </Panel>

        <Panel
          title="2. Sentence by sentence"
          hint={rows.length > 0 ? "violet: the model · green: code checked · amber: code refused" : "code has already cut the note into parts"}
          flush
        >
          <SentenceList
            parts={parts}
            rows={rows}
            active={active}
            today={today}
            repeats={repeats}
            onShare={(partId, slot) => setRows((list) => shareDetail(list, partId, slot))}
          />
        </Panel>
      </div>

      <div className="safenote-cols">
        <Panel
          title="3. What the family would read"
          hint="read what each line says, then approve it"
          actions={<LangTabs lang={lang} onLang={setLang} />}
        >
          <div className="kit-stack">
            <NoteLines
              lang={lang}
              lines={note.lines}
              held={held}
              waiting={parts.length - rows.length}
              approved={(line) => isApproved(approvals, text, line)}
              notes={(line) => lineNotes(line, rows, today)}
              onApprove={(line, approved) => {
                setApprovals((current) => setApproval(current, text, line, approved));
                setCopied(null);
              }}
            />
            {note.lines.length > 0 ? <Legend /> : null}
            {note.lines.length > 0 ? (
              <p className="kit-note">
                Code does not check meaning. Its checks on a phrase are word filters: the phrase must be on the list,
                its key words must be in your sentence, and a list of words that say no must not disagree with it. A
                phrase that passes can still be the wrong one. Words of your sentence that the phrase does not say are
                dropped: a day, a clock time, a number in digits or a listed place that was left out is named under
                the line, in amber, and other words go without a mark.
              </p>
            ) : null}
            {note.lines.length > 0 ? (
              <p className="kit-note">
                So compare each line with what you wrote, and approve it only if it is what you mean. "This line says"
                is the English side of the same phrasebook entry, with the same details. Code does not read the other
                side: that both sides say the same is up to the phrasebook. An approval stands for the line as it is: if
                its date or its details change, it needs your tick again.
              </p>
            ) : null}
            {note.lines.length > 0 ? (
              <CopyBar
                lang={lang}
                gate={gate}
                copied={copied && copied.text === copyText(note.lines, approvals, copyState) ? (copied.ok ? "done" : "failed") : null}
                onCopy={copy}
              />
            ) : null}
            <div className="safenote-today">
              <label className="kit-field">
                <span>
                  <CalendarDays size={12} aria-hidden /> Today, for this demo
                </span>
                <input
                  className="kit-input"
                  type="date"
                  value={today}
                  onChange={(event) => {
                    if (isIsoDate(event.target.value)) setToday(event.target.value);
                  }}
                />
              </label>
              <p className="kit-note">
                {todayText}. Change the date and code works out every day in the note again, in every language, without
                asking the model.{" "}
                {today !== SAMPLE_TODAY ? (
                  <button type="button" className="kit-link" onClick={() => setToday(SAMPLE_TODAY)}>
                    Back to the demo's date
                  </button>
                ) : null}
              </p>
            </div>
          </div>
        </Panel>

        <Panel title="4. The family answers with a tap" hint="a preview: nothing is delivered">
          <Phone
            lang={lang}
            lines={note.lines}
            offered={offered}
            taps={taps}
            approved={gate.open}
            onTap={(id) => setTaps((list) => (list.includes(id) ? list : [...list, id]))}
            onClear={() => setTaps([])}
          />
        </Panel>
      </div>

      <Phrasebook lang={lang} />
      <CallLog entries={log.entries} />
    </div>
  );
}
