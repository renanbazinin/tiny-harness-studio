/**
 * The Paper Trail: a chat export or a dated diary becomes a chronology in which every entry points
 * at the line it comes from. The model labels one message at a time and rewrites the relevant ones
 * as one neutral sentence; code (logic.ts) reads the file, checks each reply, cites and counts.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { ArrowLeft, Download, FastForward, Play, Printer, RotateCcw, Square, Upload } from "lucide-react";
import { Badge, By, CallLog, Empty, Panel, Progress, privacyLine, useCallLog, useDemoEngine } from "../kit/index.js";
import { brain } from "./brain.js";
import { OWN_PLACEHOLDER, SAMPLES, SAMPLE_TODAY } from "./data.js";
import {
  DAY_ORDER_WORDS,
  DISPUTES,
  JUDGEMENT_WORDS,
  MODEL_TEXT_CHARS,
  PARAPHRASE_NOTE,
  SKIP_WORDS,
  buildTimeline,
  computeStats,
  countedEntries,
  cutForModel,
  dateOrderNote,
  disputeOf,
  formatDay,
  parseDay,
  parseExport,
  planRun,
  plural,
  relabel,
  replyMoments,
  sealCitations,
  sidesNote,
  spanOf,
  summariseGuards,
  toCsv,
  wordingCredit,
  type DayOrder,
  type DisputeId,
  type Item,
  type Writer,
} from "./logic.js";
import {
  Aside,
  EntryRow,
  GuardPanel,
  PrintSheet,
  RawPreview,
  SkippedList,
  StatsHeader,
  UnsortedBox,
  countWords,
  type WordingMode,
} from "./parts.js";
import { runTrail } from "./run.js";
import "./style.css";

type SourceId = "leak" | "diary" | "own";

type RunState = {
  status: "idle" | "running" | "stopped" | "done" | "error";
  done: number;
  total: number;
  error?: string;
};

const IDLE: RunState = { status: "idle", done: 0, total: 0 };
const FIRST_BATCH = 50;
const MAX_OWN_BYTES = 1_500_000;
/** Scripted replies come back at once: this pause lets a visitor see the work happen. Never for a real model. */
const SCRIPTED_PACE_MS = 25;

function clockDay(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export default function Demo() {
  const engine = useDemoEngine(brain);
  const log = useCallLog(80);
  const { add: addCall, clear: clearCalls } = log;

  const [sourceId, setSourceId] = useState<SourceId>("leak");
  const [ownText, setOwnText] = useState("");
  const [ownName, setOwnName] = useState("");
  const [ownNote, setOwnNote] = useState<string | null>(null);
  const [ownDispute, setOwnDispute] = useState<DisputeId>("housing");
  const [ownMe, setOwnMe] = useState<string | null>(null);
  /** The person's own reading of the dates; null lets code read it from the file, or guess. */
  const [orderChoice, setOrderChoice] = useState<DayOrder | null>(null);
  const [realToday] = useState(clockDay);

  const [items, setItems] = useState<Item[]>([]);
  /** Which engines wrote what the run produced, so that the page and the sheet name no model that did not run. */
  const [writers, setWriters] = useState<Writer[]>([]);
  const [run, setRun] = useState<RunState>(IDLE);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [filter, setFilter] = useState<string | null>(null);
  const [mode, setMode] = useState<WordingMode>("neutral");
  const [view, setView] = useState<"timeline" | "print">("timeline");

  const control = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const fileInput = useRef<HTMLInputElement | null>(null);

  // ---------- The source, and what code reads from it before any model call ----------

  const sample = SAMPLES.find((candidate) => candidate.id === sourceId);
  const text = sample ? sample.text : ownText;
  const fileName = sample ? sample.fileName : ownName || "Pasted text";
  const parsed = useMemo(() => parseExport(text, orderChoice ?? undefined), [text, orderChoice]);
  const dispute = disputeOf(sample ? sample.dispute : ownDispute);
  const me = sample
    ? sample.me
    : ownMe !== null && parsed.senders.some((sender) => sender.name === ownMe)
      ? ownMe
      : (parsed.senders[0]?.name ?? "");
  const today = useMemo(() => parseDay(sample ? SAMPLE_TODAY : realToday), [sample, realToday]);
  const plan = useMemo(() => planRun(parsed, dispute, me), [parsed, dispute, me]);
  const span = useMemo(() => spanOf(parsed), [parsed]);
  const diary = parsed.format !== "chat";
  const sides = sidesNote(parsed, dispute, me);
  const cut = useMemo(() => cutForModel(plan), [plan]);

  // ---------- What the run has produced so far ----------

  const timeline = useMemo(() => buildTimeline(items, parsed, dispute), [items, parsed, dispute]);
  const stats = useMemo(
    () => computeStats(timeline.entries, replyMoments(parsed, timeline, me), today),
    [timeline, parsed, me, today],
  );
  const guards = useMemo(() => summariseGuards(items), [items]);
  const seal = useMemo(() => sealCitations(timeline.entries, items, fileName), [timeline, items, fileName]);

  const running = run.status === "running";
  const remaining = plan.send.length - items.length;
  const scripted = engine.kind === "scripted";

  // A run stops when the page is left, and when the engine is swapped under it.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(
    () => () => {
      control.current?.abort();
    },
    [engine],
  );
  useEffect(
    () => () => {
      document.documentElement.classList.remove("paper-trail-printing");
    },
    [],
  );

  /** Drops the run and everything it produced: the source, the dispute or the "me" changed. */
  const reset = useCallback(() => {
    control.current?.abort();
    control.current = null;
    setItems([]);
    setWriters([]);
    setRun(IDLE);
    setOpenKey(null);
    setFilter(null);
    setView("timeline");
    clearCalls();
  }, [clearCalls]);

  const start = useCallback(
    async (which: "all" | "first" | "rest") => {
      control.current?.abort();
      const controller = new AbortController();
      control.current = controller;
      const done = new Set(which === "rest" ? items.map((item) => item.messageId) : []);
      const todo =
        which === "first" ? plan.send.slice(0, FIRST_BATCH) : plan.send.filter((row) => !done.has(row.message.id));
      if (which !== "rest") {
        setItems([]);
        setOpenKey(null);
        setFilter(null);
        clearCalls();
      }
      const writer: Writer = { scripted: engine.kind === "scripted", label: engine.label };
      setWriters((list) => {
        if (which !== "rest") return [writer];
        return list.some((known) => known.scripted === writer.scripted && known.label === writer.label) ? list : [...list, writer];
      });
      setRun({ status: "running", done: 0, total: todo.length });
      const current = () => alive.current && control.current === controller;
      try {
        const result = await runTrail(engine, { dispute, parsed, me }, todo, {
          signal: controller.signal,
          paceMs: engine.kind === "scripted" ? SCRIPTED_PACE_MS : 0,
          onItem: (item, count, total) => {
            if (!current()) return;
            setItems((list) => [...list, item]);
            setRun({ status: "running", done: count, total });
          },
          onCall: (note) => {
            if (current()) addCall(note);
          },
        });
        if (!current()) return;
        setRun((state) => ({ ...state, status: result.stopped ? "stopped" : "done" }));
      } catch (error) {
        if (!current()) return;
        setRun((state) => ({ ...state, status: "error", error: error instanceof Error ? error.message : String(error) }));
      }
    },
    [engine, dispute, parsed, me, plan, items, addCall, clearCalls],
  );

  const stop = useCallback(() => control.current?.abort(), []);

  const chooseSource = (id: SourceId) => {
    if (id === sourceId) return;
    reset();
    setOrderChoice(null);
    setSourceId(id);
  };

  /** The person says which number is the day. The file is read again, and a run made on the old dates is dropped. */
  const chooseOrder = (order: DayOrder) => {
    if (order !== parsed.dateOrder) reset();
    setOrderChoice(order);
  };

  const changeOwnText = (value: string, name: string) => {
    reset();
    setOwnText(value);
    setOwnName(name);
    setOwnNote(null);
  };

  const openFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX_OWN_BYTES) {
      setOwnNote("That file is over 1.5 MB. This demo keeps to smaller files: export the chat without media, or paste a part of it.");
      return;
    }
    const content = await file.text();
    if (!alive.current) return;
    // Another file may come from another phone: its dates are read afresh.
    setOrderChoice(null);
    changeOwnText(content, file.name);
  };

  const setLabel = useCallback(
    (messageId: number, label: string) => {
      setItems((list) => list.map((item) => (item.messageId === messageId ? relabel(item, label, dispute, parsed) : item)));
      setOpenKey(null);
    },
    [dispute, parsed],
  );

  /**
   * Brings a message into view wherever it ended up: its timeline row (opened), the box of messages
   * left for the person, or the list of messages set aside (unfolded first).
   */
  const openMessage = (messageId: number) => {
    const entry = timeline.entries.find((candidate) => candidate.items.some((item) => item.messageId === messageId));
    const unsorted = timeline.unsorted.some((item) => item.messageId === messageId);
    const target = entry
      ? `paper-trail-e-${entry.items[0]!.messageId}`
      : unsorted
        ? "paper-trail-unsorted"
        : `paper-trail-a-${messageId}`;
    if (entry) {
      setFilter(null);
      setOpenKey(entry.key);
    }
    window.requestAnimationFrame(() => {
      const element = document.getElementById(target);
      const fold = element?.closest("details");
      if (fold) fold.open = true;
      element?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
  };

  const downloadCsv = () => {
    // The mark at the start tells a spreadsheet the file is UTF-8, so "£" and the quote marks survive.
    const url = URL.createObjectURL(new Blob(["\uFEFF", toCsv(timeline, dispute, writers)], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "chronology.csv";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const print = () => {
    const root = document.documentElement;
    root.classList.add("paper-trail-printing");
    const after = () => {
      root.classList.remove("paper-trail-printing");
      window.removeEventListener("afterprint", after);
    };
    window.addEventListener("afterprint", after);
    window.print();
  };

  // ---------- The print view: the sheet alone ----------

  if (view === "print") {
    return (
      <div className="paper-trail">
        <div className="kit-row paper-trail-printbar">
          <button type="button" className="btn" onClick={() => setView("timeline")}>
            <ArrowLeft size={14} aria-hidden /> Back to the timeline
          </button>
          <button type="button" className="btn btn-primary" onClick={print}>
            <Printer size={14} aria-hidden /> Print this sheet
          </button>
          <span className="kit-note">
            Opens your browser's print dialog; pick "Save as PDF" there for a file. The print styles hide the rest of the page:
            look at the preview before you print. The sheet holds the messages in full, other people's words included, and a
            saved PDF stays on this device until you delete it.
          </span>
        </div>
        <PrintSheet
          dispute={dispute}
          parsed={parsed}
          plan={plan}
          timeline={timeline}
          stats={stats}
          fileName={fileName}
          today={today}
          me={me}
          writers={writers}
          sample={sample !== undefined}
        />
      </div>
    );
  }

  // ---------- The page ----------

  const labelCounts = dispute.labels
    .map((label) => ({ label, count: timeline.entries.filter((entry) => entry.label.name === label.name).length }))
    .filter((entry) => entry.count > 0);
  // The filter is a label chip ("label:payment") or one of the header's numbers ("role:report", "slow").
  // One whose last entry was relabelled away falls back to "All".
  const counted = filter !== null ? countedEntries(filter, timeline.entries, stats) : [];
  const activeFilter = filter !== null && counted.length > 0 ? filter : null;
  const shown = activeFilter ? counted : timeline.entries;
  // Where the messages go: nowhere with the stand-in or a model in this tab; to the person's own server otherwise.
  const server = engine.kind === "server" ? engine.where : null;
  const hasResult = items.length > 0;
  const estimate = plan.send.length + Math.round(plan.send.length * 0.5);
  let lastMonth = "";

  return (
    <div className="paper-trail">
      <Panel title="1. The messages" hint={privacyLine(engine)}>
        <div className="kit-stack">
          <div className="kit-chips" role="group" aria-label="Which messages">
            {SAMPLES.map((candidate) => (
              <button
                key={candidate.id}
                type="button"
                className="kit-chip"
                aria-pressed={sourceId === candidate.id}
                onClick={() => chooseSource(candidate.id)}
              >
                {candidate.chip}
              </button>
            ))}
            <button type="button" className="kit-chip" aria-pressed={sourceId === "own"} onClick={() => chooseSource("own")}>
              Your own export
            </button>
          </div>

          {sample ? (
            <p className="paper-trail-about">
              {sample.about} <span className="kit-note">A made-up sample.</span>
            </p>
          ) : (
            <div className="kit-stack">
              <label className="kit-field">
                Paste a WhatsApp export or a dated diary. Code reads it here, in this tab.{" "}
                {server
                  ? `Each message the model reads is sent to your server at ${server}, one at a time; a message code skips is not sent. This page sends them nowhere else.`
                  : scripted
                    ? "No model is loaded, so the messages are sent nowhere."
                    : "The model runs in this tab, so the messages are sent nowhere."}
                <textarea
                  className="kit-textarea paper-trail-own mono"
                  value={ownText}
                  placeholder={OWN_PLACEHOLDER}
                  spellCheck={false}
                  onChange={(event) => changeOwnText(event.target.value, "")}
                />
              </label>
              <div className="kit-row">
                <button type="button" className="btn btn-sm" onClick={() => fileInput.current?.click()}>
                  <Upload size={13} aria-hidden /> Open a .txt file
                </button>
                <input ref={fileInput} type="file" accept=".txt,text/plain" hidden onChange={openFile} />
                <span className="kit-note">
                  In WhatsApp, open the chat. On Android: the menu, More, Export chat. On iPhone: tap the name at the top, then
                  Export chat. Choose Without media.
                </span>
              </div>
              {ownNote ? <p className="kit-note kit-note-warn">{ownNote}</p> : null}
              <div className="kit-row">
                <span className="kit-note">What is it about?</span>
                <div className="kit-chips" role="group" aria-label="Kind of dispute">
                  {DISPUTES.map((candidate) => (
                    <button
                      key={candidate.id}
                      type="button"
                      className="kit-chip"
                      aria-pressed={dispute.id === candidate.id}
                      onClick={() => {
                        if (candidate.id === ownDispute) return;
                        reset();
                        setOwnDispute(candidate.id);
                      }}
                    >
                      {candidate.name}
                    </button>
                  ))}
                </div>
              </div>
              {parsed.format === "chat" && parsed.senders.length > 0 ? (
                <div className="kit-row">
                  <span className="kit-note">Which one is you, the {dispute.me.toLowerCase()}?</span>
                  <div className="kit-chips" role="group" aria-label="Which sender is you">
                    {parsed.senders.map((sender) => (
                      <button
                        key={sender.name}
                        type="button"
                        className="kit-chip"
                        aria-pressed={me === sender.name}
                        onClick={() => {
                          if (sender.name === me) return;
                          reset();
                          setOwnMe(sender.name);
                        }}
                      >
                        {sender.name} ({sender.count})
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
              {sides ? <p className="kit-note kit-note-warn">{sides}</p> : null}
            </div>
          )}

          {parsed.messages.length > 0 ? (
            <>
              <RawPreview parsed={parsed} fileName={fileName} />
              <ul className="paper-trail-facts">
                <li>
                  <By who="code">code read</By>
                  <span>
                    {diary ? plural(parsed.messages.length, "dated entry", "dated entries") : plural(parsed.messages.length, "message")}
                    {span ? ` from ${formatDay(span.first)} to ${formatDay(span.last)}` : ""}, each with its line number.{" "}
                    {diary ? "A diary." : "A chat export."}
                    {parsed.ignoredLines ? ` ${plural(parsed.ignoredLines, "line")} before the first date belong to no entry.` : ""}
                  </span>
                </li>
                <li>
                  {parsed.orderChosen ? (
                    <Badge tone="quiet">you set</Badge>
                  ) : parsed.orderGuessed ? (
                    <Badge tone="amber">code guessed</Badge>
                  ) : parsed.orderEvidence.dayFirst > 0 && parsed.orderEvidence.monthFirst > 0 ? (
                    <Badge tone="amber">mixed dates</Badge>
                  ) : (
                    <By who="code">code read</By>
                  )}
                  <div className="paper-trail-dates">
                    <span>{dateOrderNote(parsed)}</span>
                    {parsed.dateOrder !== "ymd" ? (
                      <div className="kit-chips" role="group" aria-label="How to read the dates">
                        {(["dmy", "mdy"] as const).map((order) => (
                          <button
                            key={order}
                            type="button"
                            className="kit-chip"
                            aria-pressed={parsed.dateOrder === order}
                            onClick={() => chooseOrder(order)}
                          >
                            {DAY_ORDER_WORDS[order]}
                          </button>
                        ))}
                        <span className="kit-note">
                          {parsed.orderGuessed || (!parsed.orderChosen && parsed.orderEvidence.dayFirst > 0 && parsed.orderEvidence.monthFirst > 0)
                            ? "If the dates look wrong, switch. "
                            : ""}
                          {hasResult ? "Switching reads the file again and clears the chronology." : "Switching reads the file again."}
                        </span>
                      </div>
                    ) : null}
                    {parsed.unreadDates > 0 ? (
                      <span className="kit-note kit-note-warn">
                        {plural(parsed.unreadDates, "line")} {parsed.unreadDates === 1 ? "starts" : "start"} like a dated message but{" "}
                        {parsed.unreadDates === 1 ? "is" : "are"} no real day in this reading. Code read{" "}
                        {parsed.unreadDates === 1 ? "it as an ordinary line" : "them as ordinary lines"}, not as the start of a
                        message: check the reading above.
                      </span>
                    ) : null}
                  </div>
                </li>
                <li>
                  <By who="code">code skips</By>
                  <span>
                    {plan.skipped.length} without a model call
                    {plan.skipCounts.length
                      ? `: ${plan.skipCounts.map((entry) => `${entry.count} ${SKIP_WORDS[entry.reason].toLowerCase()}`).join(", ")}`
                      : ""}
                    .{plan.skipped.length ? " A word filter decides this, not the model. Each one is listed below with its reason." : ""}
                  </span>
                </li>
                <li>
                  <Badge tone="violet">for the model</Badge>
                  <span>
                    {plural(plan.send.length, diary ? "entry" : "message", diary ? "entries" : "messages")}, one at a time: a label
                    from {dispute.labels.length} fixed ones{diary ? "" : " (only those its sender can have)"}, then one neutral
                    sentence for each that matters. For the label, the model is also shown up to two of the{" "}
                    {diary ? "entries" : "messages"} just before it as context, and no skipped one.
                    {cut > 0
                      ? ` ${plural(cut, diary ? "entry is" : "message is", diary ? "entries are" : "messages are")} longer than ${MODEL_TEXT_CHARS} characters: the model is shown only the start of ${cut === 1 ? "it" : "each"}.`
                      : ""}
                  </span>
                </li>
              </ul>
              <SkippedList plan={plan} dispute={dispute} />
            </>
          ) : (
            <Empty>
              {sourceId === "own" && ownText.trim()
                ? "Code found no dated lines. A line should start like “12/11/2025, 08:42 - Name: …”, “[12/11/2025, 08:42:10] Name: …” or “12/11/2025: …”."
                : "Paste an export above, or open a .txt file. A chat needs a date, a time and a name on each message; a diary needs a date at the start of each entry."}
            </Empty>
          )}

          <div className="kit-row paper-trail-run">
            {running ? (
              <button type="button" className="btn btn-danger" onClick={stop}>
                <Square size={13} aria-hidden /> Stop
              </button>
            ) : hasResult && remaining > 0 ? (
              <>
                <button type="button" className="btn btn-primary" onClick={() => void start("rest")}>
                  <FastForward size={14} aria-hidden /> Continue with the remaining {remaining}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => void start("all")}>
                  <RotateCcw size={13} aria-hidden /> Start again
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className={hasResult ? "btn" : "btn btn-primary"}
                  disabled={plan.send.length === 0}
                  onClick={() => void start("all")}
                >
                  {hasResult ? <RotateCcw size={13} aria-hidden /> : <Play size={14} aria-hidden />}
                  {hasResult ? "Build it again" : "Build the chronology"}
                </button>
                {!scripted && !hasResult && plan.send.length > FIRST_BATCH ? (
                  <button type="button" className="btn" onClick={() => void start("first")}>
                    Run on the first {FIRST_BATCH} messages
                  </button>
                ) : null}
              </>
            )}
            {!scripted && !running && !hasResult && plan.send.length > 0 ? (
              <span className="kit-note">
                With {engine.label}, the whole file is about {estimate} small calls. You can stop at any time and keep what is done.
              </span>
            ) : null}
            {scripted && !running && !hasResult && plan.send.length > 0 ? (
              <span className="kit-note">Takes a few seconds with the scripted stand-in.</span>
            ) : null}
          </div>
        </div>
      </Panel>

      <Panel
        title="2. The chronology"
        hint={hasResult ? `${plural(timeline.entries.length, "entry", "entries")} from ${plural(timeline.exhibits.length, "message")}` : undefined}
        actions={
          hasResult && !running ? (
            <>
              <button type="button" className="btn btn-sm" onClick={() => setView("print")} disabled={timeline.entries.length === 0}>
                <Printer size={13} aria-hidden /> Print the timeline
              </button>
              <button
                type="button"
                className="btn btn-sm"
                title="Saves a file on this device with the original messages in full"
                onClick={downloadCsv}
                disabled={timeline.entries.length === 0}
              >
                <Download size={13} aria-hidden /> CSV
              </button>
            </>
          ) : undefined
        }
      >
        {!hasResult && !running ? (
          run.status === "error" ? (
            <p className="kit-note kit-note-warn">The run stopped with an error: {run.error}</p>
          ) : (
            <Empty>
              Nothing here yet. Press “Build the chronology”: code skips the chit-chat, the model reads the rest one message at
              a time, and every entry that appears here points at its line in the file.
            </Empty>
          )
        ) : (
          <div className="kit-stack">
            {running ? (
              <Progress done={run.done} total={run.total} label={`Reading with ${engine.label}`} />
            ) : run.status === "stopped" ? (
              <p className="kit-note kit-note-warn">
                Stopped after {items.length} of {plan.send.length} messages. What is below covers only those.
              </p>
            ) : run.status === "error" ? (
              <p className="kit-note kit-note-warn">
                The run stopped with an error after {items.length} messages: {run.error}
              </p>
            ) : remaining > 0 ? (
              <p className="kit-note kit-note-warn">
                This covers the first {items.length} of {plan.send.length} messages. The numbers below count only those.
              </p>
            ) : null}

            <StatsHeader
              dispute={dispute}
              stats={stats}
              entries={timeline.entries}
              diary={diary}
              active={activeFilter}
              onPick={setFilter}
            />
            <p className="kit-note">
              Counted to {formatDay(today)}
              {sample ? ", the day this sample is read on." : ", today."}
            </p>

            <UnsortedBox items={timeline.unsorted} parsed={parsed} dispute={dispute} onRelabel={setLabel} />

            {timeline.dropped.length > 0 ? (
              <p className="kit-note kit-note-warn">
                {plural(timeline.dropped.length, "message")} left out: code could not match the cited lines to the file, or the
                label is not one its sender can have.
              </p>
            ) : null}

            <div className="paper-trail-toolbar">
              <div className="kit-chips" role="group" aria-label="Show which entries">
                <button type="button" className="kit-chip" aria-pressed={activeFilter === null} onClick={() => setFilter(null)}>
                  All {timeline.entries.length}
                </button>
                {labelCounts.map(({ label, count }) => (
                  <button
                    key={label.name}
                    type="button"
                    className="kit-chip paper-trail-filter"
                    aria-pressed={activeFilter === `label:${label.name}`}
                    onClick={() => setFilter(activeFilter === `label:${label.name}` ? null : `label:${label.name}`)}
                  >
                    <span className={`paper-trail-dot paper-trail-dot-${label.role}`} aria-hidden />
                    {label.name} {count}
                  </button>
                ))}
              </div>
              <div className="paper-trail-modes" role="group" aria-label="Wording">
                <button type="button" className="btn btn-sm btn-ghost" aria-pressed={mode === "neutral"} onClick={() => setMode("neutral")}>
                  Neutral wording
                </button>
                <button type="button" className="btn btn-sm btn-ghost" aria-pressed={mode === "original"} onClick={() => setMode("original")}>
                  Original wording
                </button>
              </div>
            </div>

            {activeFilter ? (
              <p className="kit-note paper-trail-showing" role="status">
                Showing {shown.length} of {plural(timeline.entries.length, "entry", "entries")}: {countWords(activeFilter, dispute)}.{" "}
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setFilter(null)}>
                  Show all
                </button>
              </p>
            ) : null}

            <p className="paper-trail-legend kit-note">
              <span className="paper-trail-key paper-trail-key-model" aria-hidden /> a one-sentence paraphrase that passed code's checks
              <span className="paper-trail-key paper-trail-key-quote" aria-hidden /> the original, quoted where code refused the sentence twice or you set the label
              <span className="badge badge-emerald mono paper-trail-legend-cite">L14</span> the line it comes from. Open an entry to see it in the file.
            </p>
            <p className="kit-note">
              {wordingCredit(writers)} {PARAPHRASE_NOTE} Code also checks that a sentence opens with its writer's role
              {diary ? ` (“${dispute.me}”)` : ` (“${dispute.me}” or “${dispute.them}”)`}, that it has none of {JUDGEMENT_WORDS.length} listed
              judging words, and that at least half of its main words are the message's own.
              “Neutral” is what the model is asked for: a judging word that is not on the list gets through. Read each entry
              against its original.
            </p>

            {shown.length === 0 ? (
              <Empty>
                {running
                  ? "The first entries appear here as the model reads."
                  : "No entries: so far no message has a label that puts it on the timeline."}
              </Empty>
            ) : (
              <ol className="paper-trail-timeline">
                {shown.flatMap((entry) => {
                  const month = `${entry.at.y}-${entry.at.mo}`;
                  const rows = [];
                  if (month !== lastMonth) {
                    lastMonth = month;
                    rows.push(
                      <li key={`month-${month}`} className="paper-trail-month">
                        {formatDay(entry.at).split(" ").slice(1).join(" ")}
                      </li>,
                    );
                  }
                  rows.push(
                    <EntryRow
                      key={entry.key}
                      entry={entry}
                      parsed={parsed}
                      dispute={dispute}
                      fileName={fileName}
                      mode={mode}
                      open={openKey === entry.key}
                      onToggle={() => setOpenKey(openKey === entry.key ? null : entry.key)}
                      onRelabel={setLabel}
                    />,
                  );
                  return rows;
                })}
              </ol>
            )}

            <Aside plan={plan} timeline={timeline} parsed={parsed} dispute={dispute} onRelabel={setLabel} />
          </div>
        )}
      </Panel>

      <div className="kit-cols">
        <GuardPanel guards={guards} seal={seal} entries={timeline.entries.length} onOpen={openMessage} />
        <CallLog entries={log.entries} title="What the model was asked" />
      </div>
    </div>
  );
}
