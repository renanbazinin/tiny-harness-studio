/**
 * Rota From The Chat. The page only holds state and shows it: every rule is in logic.ts.
 *
 * Path: read the chat (one label and one small form per message, each checked), solve the week
 * (no model), then click a cell to see the messages behind it. Changing a constraint re-solves at
 * once, with no model call.
 *
 * What the page says about the result: a week that satisfies a small set of blocking constraints
 * read from the chat, not a complete rota. A person who did not reply gets no shift unless the
 * visitor switches that on, and a name with no message behind it reads "no objection found in the
 * chat".
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  Ban,
  CalendarDays,
  Check,
  CircleCheck,
  Copy,
  Heart,
  Play,
  Plus,
  RotateCcw,
  Square,
  TriangleAlert,
} from "lucide-react";
import {
  askChoice,
  askJson,
  Badge,
  By,
  CallLog,
  Empty,
  isAbort,
  Panel,
  Progress,
  Stat,
  Stream,
  useCallLog,
  useDemoEngine,
} from "../kit/index.js";
import { brain } from "./brain.js";
import { PASTE_HINT, SAMPLES } from "./data.js";
import {
  ASK_SYSTEM,
  askPrompt,
  blockedOffers,
  dateHints,
  dateOf,
  DAY_NAME,
  DAY_REFS,
  DAY_SHORT,
  DAYS,
  draftAsk,
  explainShift,
  flat,
  FORM_SYSTEM,
  formPrompt,
  gapLine,
  gapOf,
  heldBlocks,
  isBacked,
  itemLabel,
  KINDS,
  LABEL_SYSTEM,
  labelPrompt,
  MAX_SHIFTS,
  mayBeAboutShifts,
  NO_OBJECTION,
  noReplyPeople,
  PART_REFS,
  PARTS,
  parseExport,
  pendingOffers,
  placedBecause,
  readMessage,
  searchVerdict,
  SEATS,
  SHIFT_COUNT,
  shiftAt,
  shiftName,
  shortDate,
  solveWeek,
  summaryOf,
  toConstraints,
  verifyRota,
  weekdayOf,
  weekFor,
  whenLabel,
  type AskDraft,
  type CallNote,
  type ChatMessage,
  type Constraint,
  type DayRef,
  type EyeWhy,
  type FormItem,
  type Kind,
  type NoReply,
  type PartRef,
  type PersonRow,
  type PileItem,
  type Reading,
  type ReadResult,
  type Rota,
  type ShiftExplanation,
  type Week,
} from "./logic.js";
import "./style.css";

/** A long export is cut to its last messages: the answers to "who can work next week" are at the end. */
const MAX_MESSAGES = 80;

type RowStatus = "new" | "reading" | "chat" | "ok" | "eye" | "done" | "ignored";
type Row = { status: RowStatus; mentions?: boolean };
type Rows = Record<number, Row>;
type AskState = { to: string; status: "writing" | "done"; draft: string; retried: boolean; result?: AskDraft };
/** The shift whose ask was last copied, and whether the browser let the page copy it. */
type Copied = { shift: number; ok: boolean };

const WHY_TITLE: Record<EyeWhy, string> = {
  condition: "Depends on something",
  hedge: "Not certain",
  other: "Names someone else",
  doubt: "Form does not fit the words",
  refused: "Form refused",
  disagree: "Two readings",
  unconfirmed: "Could not confirm",
  empty: "Nothing to pin down",
  moved: "Moved here by you",
};

const DAY_REF_LABEL: Record<DayRef, string> = {
  mon: "Mon",
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
  sat: "Sat",
  sun: "Sun",
  weekdays: "Weekdays",
  weekend: "Weekend",
  any: "Every day",
};

const isRead = (row: Row | undefined) => !!row && row.status !== "new" && row.status !== "reading";

/** The rows of one status, typed as that status. */
function rowsWith<S extends PersonRow["status"]>(rows: PersonRow[], status: S) {
  return rows.filter((row) => row.status === status) as Array<Extract<PersonRow, { status: S }>>;
}

function localToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function stamp(message: ChatMessage): string {
  if (!message.date) return "";
  return `${DAY_SHORT[weekdayOf(message.date)]} ${shortDate(message.date)}${message.time ? `, ${message.time}` : ""}`;
}

/** Waits `ms`, or rejects as soon as the run is stopped. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException("Aborted", "AbortError"));
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
      },
      { once: true },
    );
  });
}

/** Adds constraints, skipping one that is already there (and switching it back on). */
function addUnique(list: Constraint[], more: Constraint[]): Constraint[] {
  const next = list.map((item) => (more.some((other) => other.id === item.id) ? { ...item, on: true } : item));
  for (const item of more) if (!next.some((other) => other.id === item.id)) next.push(item);
  return next;
}

function KindIcon({ kind }: { kind: Kind }) {
  if (kind === "cannot") return <Ban size={12} aria-hidden />;
  if (kind === "prefers") return <Heart size={12} aria-hidden />;
  return <Check size={12} aria-hidden />;
}

/** One constraint, shown (not a switch). Violet: the model read it. Amber: held. Blue: from you. */
function Tag({ item, tone }: { item: FormItem; tone: "model" | "held" | "you" }) {
  return (
    <span className={`rota-tag rota-tag-${tone}`}>
      <KindIcon kind={item.kind} />
      {itemLabel(item)}
    </span>
  );
}

const toneOf = (constraint: Constraint) =>
  constraint.origin === "model" ? "model" : constraint.origin === "held" ? "held" : "you";

function Quote({
  message,
  onJump,
  children,
}: {
  message: ChatMessage;
  onJump?: (line: number) => void;
  children?: ReactNode;
}) {
  const when = stamp(message);
  return (
    <blockquote className="rota-quote">
      <div className="rota-quote-head">
        {onJump ? (
          <button
            type="button"
            className="kit-link mono"
            onClick={() => onJump(message.line)}
            title="Show this line in the chat"
          >
            line {message.line}
          </button>
        ) : (
          <span className="mono">line {message.line}</span>
        )}
        <strong>{message.author}</strong>
        {when ? <span>{when}</span> : null}
      </div>
      <p>“{flat(message.text)}”</p>
      {children}
    </blockquote>
  );
}

/** The constraints behind a decision, grouped by the message they came from. */
function Sources({
  constraints,
  byLine,
  week,
  onJump,
}: {
  constraints: Constraint[];
  byLine: Map<number, ChatMessage>;
  week: Week;
  onJump: (line: number) => void;
}) {
  const lines = [...new Set(constraints.map((constraint) => constraint.line))];
  return (
    <div className="rota-sources">
      {lines.map((line) => {
        const mine = constraints.filter((constraint) => constraint.line === line);
        const message = byLine.get(line);
        const tags = (
          <div className="rota-tags">
            {mine.map((constraint) => (
              <Tag key={constraint.id} item={constraint} tone={toneOf(constraint)} />
            ))}
            {mine.some((constraint) => constraint.origin === "held") ? (
              <span className="kit-note kit-note-warn">held until you decide in "Needs your eye"</span>
            ) : null}
            {mine.some((constraint) => constraint.origin === "asked") ? (
              <span className="kit-note">a yes to this one shift, added by you</span>
            ) : null}
            {mine.some((constraint) => constraint.origin === "hand") ? <span className="kit-note">added by hand</span> : null}
            {mine.some((constraint) => constraint.origin === "picked") ? (
              <span className="kit-note">the model's reading, accepted by you</span>
            ) : null}
          </div>
        );
        if (!message) {
          return (
            <div key={line} className="rota-quote">
              {tags}
            </div>
          );
        }
        const dates = dateHints(flat(message.text), week).filter((hint) => hint.day);
        return (
          <Quote key={line} message={message} onJump={onJump}>
            {dates.length ? (
              <div className="rota-tags">
                {dates.map((hint) => (
                  <By key={hint.label} who="code">
                    code: {hint.label} is {DAY_SHORT[hint.day!]} {shortDate(dateOf(week, hint.day!))}
                  </By>
                ))}
              </div>
            ) : null}
            {tags}
          </Quote>
        );
      })}
    </div>
  );
}

/** A constraint typed in by hand: three fixed lists, so nothing off-list can be entered. */
function HandForm({
  label,
  people,
  person,
  onAdd,
}: {
  label: string;
  people?: readonly string[];
  person?: string;
  onAdd: (person: string, item: FormItem) => void;
}) {
  const [picked, setPicked] = useState(person ?? people?.[0] ?? "");
  const [kind, setKind] = useState<Kind>("cannot");
  const [day, setDay] = useState<DayRef>("mon");
  const [part, setPart] = useState<PartRef>("all");
  const who = person ?? (people?.includes(picked) ? picked : (people?.[0] ?? ""));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (who) onAdd(who, { day, part, kind });
  };
  return (
    <form className="rota-hand" onSubmit={submit}>
      <span className="rota-hand-label">{label}</span>
      {people ? (
        <select className="kit-input" aria-label="Person" value={who} onChange={(event) => setPicked(event.target.value)}>
          {people.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      ) : null}
      <select className="kit-input" aria-label="Kind" value={kind} onChange={(event) => setKind(event.target.value as Kind)}>
        {KINDS.map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </select>
      <select className="kit-input" aria-label="Day" value={day} onChange={(event) => setDay(event.target.value as DayRef)}>
        {DAY_REFS.map((value) => (
          <option key={value} value={value}>
            {DAY_REF_LABEL[value]}
          </option>
        ))}
      </select>
      <select
        className="kit-input"
        aria-label="Part of the day"
        value={part}
        onChange={(event) => setPart(event.target.value as PartRef)}
      >
        {PART_REFS.map((value) => (
          <option key={value} value={value}>
            {value === "all" ? "all day" : value}
          </option>
        ))}
      </select>
      <button type="submit" className="btn btn-sm" disabled={!who}>
        <Plus size={13} aria-hidden /> Add
      </button>
    </form>
  );
}

/** The four prompts as a model receives them, for one message. */
function promptsFor(message: ChatMessage, week: Week) {
  const text = flat(message.text);
  const hints = dateHints(text, week);
  return [
    { name: "Label", system: LABEL_SYSTEM, prompt: labelPrompt(message.author, text) },
    { name: "Form, first wording", system: FORM_SYSTEM, prompt: formPrompt(message.author, text, hints, "a") },
    { name: "Form, second wording", system: FORM_SYSTEM, prompt: formPrompt(message.author, text, hints, "b") },
    {
      name: "Ask, when a shift is short (an example: Friday evening)",
      system: ASK_SYSTEM,
      prompt: askPrompt({ to: message.author, day: "fri", part: "evening", short: 1 }),
    },
  ];
}

const summaryText = (mode: ReturnType<typeof summaryOf>["mode"], open: number) =>
  mode === "list"
    ? `listed what they can do: ${open} of ${SHIFT_COUNT} shifts open`
    : mode === "exceptions"
      ? `gave only exceptions or wishes: ${open} of ${SHIFT_COUNT} shifts open`
      : mode === "asked"
        ? `only a yes you recorded: ${open} of ${SHIFT_COUNT} shifts open`
        : mode === "no-reply"
          ? "no reply"
          : "nothing confirmed yet: not scheduled";

const listOf = (names: readonly string[]) =>
  names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]!}`;

export default function Demo() {
  const engine = useDemoEngine(brain);
  const { entries, add: addLog, clear: clearLog } = useCallLog(80);

  // ----- The chat -----
  const [sourceId, setSourceId] = useState<string>(SAMPLES[0]!.id);
  const [pasted, setPasted] = useState("");
  const [ownText, setOwnText] = useState("");
  const today = useMemo(localToday, []);
  const sample = SAMPLES.find((entry) => entry.id === sourceId);
  const chat = useMemo(() => parseExport(sample ? sample.text : ownText), [sample, ownText]);
  const messages = useMemo(() => chat.messages.slice(-MAX_MESSAGES), [chat]);
  const byLine = useMemo(() => new Map(messages.map((message) => [message.line, message])), [messages]);
  const week = useMemo(() => weekFor(chat, today), [chat, today]);
  const people = chat.authors;

  // ----- What was read -----
  const [rows, setRows] = useState<Rows>({});
  const [chips, setChips] = useState<Constraint[]>([]);
  const [pile, setPile] = useState<PileItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Every reply code refused, oldest first: the guard rails, as they fired. */
  const [caught, setCaught] = useState<CallNote[]>([]);

  // ----- The week -----
  const [solved, setSolved] = useState(false);
  /** Off by default: a person who did not reply gets no shift. */
  const [alsoNoReply, setAlsoNoReply] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [asks, setAsks] = useState<Record<number, AskState>>({});
  const [askTo, setAskTo] = useState<Record<number, string>>({});
  const [copied, setCopied] = useState<Copied | null>(null);
  const [flash, setFlash] = useState<number | null>(null);

  const alive = useRef(true);
  const run = useRef<AbortController | null>(null);
  const askRun = useRef<AbortController | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chatList = useRef<HTMLUListElement | null>(null);
  const weekPanel = useRef<HTMLDivElement | null>(null);
  /** False once the visitor scrolls the chat during a read: the list then stays where they put it. */
  const followChat = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      run.current?.abort();
      askRun.current?.abort();
      if (flashTimer.current) clearTimeout(flashTimer.current);
    };
  }, []);

  const readCount = messages.filter((message) => isRead(rows[message.line])).length;
  const unread = messages.length - readCount;
  const held = useMemo(() => heldBlocks(pile), [pile]);
  const active = useMemo(() => [...chips.filter((chip) => chip.on), ...held], [chips, held]);
  /**
   * Lines the page did not settle by itself: not read yet, or sent to a person at some point (also
   * once decided or ignored). Their authors wrote something, so they are not "no reply".
   */
  const unsettled = useMemo(() => {
    const lines = new Set<number>();
    for (const message of messages) {
      const status = rows[message.line]?.status ?? "new";
      if (status !== "chat" && status !== "ok") lines.add(message.line);
    }
    return lines;
  }, [messages, rows]);
  /** Who did not reply at all, by code's word rules; and whether the visitor chose to schedule them. */
  const quiet = useMemo(
    () => noReplyPeople({ people, messages, constraints: chips, pile, week, unread: unsettled }),
    [people, messages, chips, pile, week, unsettled],
  );
  const noReply = useMemo<NoReply>(() => ({ people: new Set(quiet), schedule: alsoNoReply }), [quiet, alsoNoReply]);
  const rota = useMemo(
    () => (solved ? solveWeek(people, active, undefined, noReply) : null),
    [solved, people, active, noReply],
  );
  const broken = useMemo(() => (rota ? verifyRota(rota, people, active, noReply) : []), [rota, people, active, noReply]);
  const explained = useMemo(
    () =>
      rota
        ? rota.shifts.map((shift) =>
            explainShift(rota, shift.index, people, active, pendingOffers(pile, shift.index), noReply),
          )
        : null,
    [rota, people, active, pile, noReply],
  );

  // ----- Reading the chat -----

  const stopReading = useCallback(() => {
    run.current?.abort();
    run.current = null;
    setBusy(false);
    setRows((current) => {
      const next: Rows = {};
      for (const [line, row] of Object.entries(current)) if (row.status !== "reading") next[Number(line)] = row;
      return next;
    });
  }, []);

  const stopAsk = useCallback(() => {
    askRun.current?.abort();
    askRun.current = null;
    setAsks((current) => {
      const next: Record<number, AskState> = {};
      for (const [shift, ask] of Object.entries(current)) if (ask.status === "done") next[Number(shift)] = ask;
      return next;
    });
  }, []);

  const startOver = useCallback(() => {
    stopReading();
    stopAsk();
    setRows({});
    setChips([]);
    setPile([]);
    setSolved(false);
    setAlsoNoReply(false);
    setSelected(null);
    setAsks({});
    setAskTo({});
    setCopied(null);
    setError(null);
    setCaught([]);
    clearLog();
  }, [stopReading, stopAsk, clearLog]);

  /** One model call, into the log; a refused one is also kept for the "code refused" list. */
  const note = useCallback(
    (entry: CallNote) => {
      addLog(entry);
      if (entry.flagged) setCaught((current) => [...current, entry]);
    },
    [addLog],
  );

  /** Keeps the message being read in view. Only the chat list scrolls, never the page. */
  const follow = useCallback((line: number) => {
    const list = chatList.current;
    const item = list?.querySelector<HTMLElement>(`[data-line="${line}"]`);
    if (!list || !item || !followChat.current) return;
    const offset = item.getBoundingClientRect().top - list.getBoundingClientRect().top;
    list.scrollTop += offset - (list.clientHeight - item.offsetHeight) / 2;
  }, []);
  const letGo = useCallback(() => {
    followChat.current = false;
  }, []);

  const apply = useCallback((message: ChatMessage, result: ReadResult) => {
    const { line, author } = message;
    if (result.status === "chat") {
      setRows((current) => ({ ...current, [line]: { status: "chat", mentions: result.mentions } }));
    } else if (result.status === "ok") {
      setChips((current) => addUnique(current, toConstraints(line, author, result.items, "model")));
      setRows((current) => ({ ...current, [line]: { status: "ok" } }));
    } else {
      const item: PileItem = { line, person: author, why: result.why, detail: result.detail, readings: result.readings };
      setPile((current) => [...current.filter((other) => other.line !== line), item]);
      setRows((current) => ({ ...current, [line]: { status: "eye" } }));
    }
  }, []);

  const readChat = useCallback(async () => {
    if (run.current) return;
    const controller = new AbortController();
    run.current = controller;
    const { signal } = controller;
    const live = () => alive.current && !signal.aborted;
    const todo = messages.filter((message) => !isRead(rows[message.line]));
    followChat.current = true;
    setBusy(true);
    setError(null);
    try {
      for (const message of todo) {
        if (!live()) break;
        setRows((current) => ({ ...current, [message.line]: { status: "reading" } }));
        follow(message.line);
        let calls = 0;
        const result = await readMessage({ engine, askChoice, askJson }, message, week, {
          signal,
          people,
          onCall: (entry) => {
            calls += 1;
            if (live()) note(entry);
          },
        });
        if (!live()) break;
        apply(message, result);
        // The scripted stand-in answers at once: pace it so that the work can be seen. A real model is never slowed.
        if (engine.kind === "scripted") await pause(20 + 25 * calls, signal);
      }
    } catch (failure) {
      if (!isAbort(failure) && live()) {
        setError(`Reading stopped: ${failure instanceof Error ? failure.message : String(failure)}`);
      }
    } finally {
      // After Stop or Start over, `run.current` is no longer this run and the state is already settled.
      if (run.current === controller) {
        run.current = null;
        if (alive.current) {
          setBusy(false);
          setRows((current) => {
            const next: Rows = {};
            for (const [line, row] of Object.entries(current)) if (row.status !== "reading") next[Number(line)] = row;
            return next;
          });
        }
      }
    }
  }, [messages, rows, engine, week, people, note, apply, follow]);

  const choose = (id: string) => {
    if (id === sourceId) return;
    startOver();
    setSourceId(id);
  };

  const loadOwn = () => {
    startOver();
    setOwnText(pasted);
  };

  // ----- Constraints -----

  const toggle = (id: string) =>
    setChips((current) => current.map((chip) => (chip.id === id ? { ...chip, on: !chip.on } : chip)));

  const settle = (line: number, status: RowStatus) => {
    setPile((current) => current.filter((item) => item.line !== line));
    setRows((current) => ({ ...current, [line]: { status } }));
  };

  const acceptReading = (item: PileItem, reading: Reading) => {
    // Blue, not violet: a person took this reading. It did not pass the two-wording check by itself.
    setChips((current) => addUnique(current, toConstraints(item.line, item.person, reading, "picked")));
    settle(item.line, "done");
  };

  const addByHand = (line: number, person: string, item: FormItem) => {
    setChips((current) => addUnique(current, toConstraints(line, person, [item], "hand")));
    if (line > 0) settle(line, "done");
  };

  const moveToPile = (message: ChatMessage) => {
    setPile((current) => [
      ...current.filter((item) => item.line !== message.line),
      {
        line: message.line,
        person: message.author,
        why: "moved",
        detail: "The model called it chit-chat, and code's word rules found a word that may be about shifts. You moved it here.",
        readings: [],
      },
    ]);
    setRows((current) => ({ ...current, [message.line]: { status: "eye" } }));
  };

  // ----- The week -----

  const solve = () => {
    const first = solveWeek(people, active, undefined, noReply).shifts.find((shift) => shift.short > 0);
    setSelected(first ? first.index : null);
    setSolved(true);
    window.requestAnimationFrame(() => {
      const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      weekPanel.current?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
    });
  };

  const jump = (line: number) => {
    setFlash(line);
    chatList.current?.querySelector(`[data-line="${line}"]`)?.scrollIntoView({ block: "center" });
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => {
      if (alive.current) setFlash(null);
    }, 2200);
  };

  const writeAsk = useCallback(
    async (shiftIndex: number, to: string, short: number) => {
      askRun.current?.abort();
      const controller = new AbortController();
      askRun.current = controller;
      const { signal } = controller;
      const live = () => alive.current && !signal.aborted;
      const shift = shiftAt(shiftIndex);
      const patch = (change: (ask: AskState) => AskState) =>
        setAsks((current) => (current[shiftIndex] ? { ...current, [shiftIndex]: change(current[shiftIndex]!) } : current));
      setError(null);
      setCopied(null);
      setAsks((current) => {
        const next: Record<number, AskState> = {};
        for (const [key, ask] of Object.entries(current)) if (ask.status === "done") next[Number(key)] = ask;
        next[shiftIndex] = { to, status: "writing", draft: "", retried: false };
        return next;
      });
      try {
        const result = await draftAsk(
          engine,
          { to, day: shift.day, part: shift.part, short, others: people.filter((person) => person !== to) },
          {
            signal,
            onText: (delta) => {
              if (live()) patch((ask) => ({ ...ask, draft: ask.draft + delta }));
            },
            onRetry: () => {
              if (live()) patch((ask) => ({ ...ask, draft: "", retried: true }));
            },
            onCall: (entry) => {
              if (live()) note(entry);
            },
          },
        );
        if (live()) setAsks((current) => ({ ...current, [shiftIndex]: { to, status: "done", draft: "", retried: false, result } }));
      } catch (failure) {
        if (live()) {
          setAsks((current) => {
            const next = { ...current };
            delete next[shiftIndex];
            return next;
          });
          if (!isAbort(failure)) setError(`The ask stopped: ${failure instanceof Error ? failure.message : String(failure)}`);
        }
      } finally {
        if (askRun.current === controller) askRun.current = null;
      }
    },
    [engine, note, people],
  );

  const saidYes = (shiftIndex: number, person: string) => {
    const shift = shiftAt(shiftIndex);
    setChips((current) =>
      addUnique(current, toConstraints(0, person, [{ day: shift.day, part: shift.part, kind: "can" }], "asked")),
    );
    setAsks((current) => {
      const next = { ...current };
      delete next[shiftIndex];
      return next;
    });
  };

  const copyAsk = (shiftIndex: number, text: string) => {
    const done = (ok: boolean) => {
      if (alive.current) setCopied({ shift: shiftIndex, ok });
    };
    // No clipboard on a page that is not served securely: say so instead of doing nothing.
    if (!navigator.clipboard) return done(false);
    void navigator.clipboard.writeText(text).then(
      () => done(true),
      () => done(false),
    );
  };

  // ----- What the page says -----

  const constraintCount = chips.filter((chip) => chip.on).length;
  const okMessages = messages.filter((message) => rows[message.line]?.status === "ok").length;
  /** Labelled chit-chat, and code's word rules say it may be about shifts: listed, so a wrong label can be seen. */
  const setAside = messages.filter(
    (message) =>
      rows[message.line]?.status === "chat" && (rows[message.line]?.mentions || mayBeAboutShifts(message.text, week)),
  );
  const weekLabel = `${DAY_SHORT.mon} ${shortDate(week.start)} to ${DAY_SHORT.sun} ${shortDate(dateOf(week, "sun"))}`;
  const promptFor = messages.find((message) => rows[message.line]?.status === "ok") ?? messages[1] ?? messages[0];

  /** People who wrote something and have nothing that counts: no reply is a different thing. */
  const unconfirmed = people.filter((person) => summaryOf(person, active, noReply).mode === "silent");
  /** The lines that keep a person off the no-reply list: sent to a person, or about shifts by code's word rules. */
  const shiftTalk = (person: string) =>
    messages
      .filter((message) => message.author === person)
      .filter((message) => unsettled.has(message.line) || mayBeAboutShifts(message.text, week))
      .map((message) => message.line);
  let quietNote: string;
  if (quiet.length && alsoNoReply) {
    quietNote = `On: ${listOf(quiet)} did not reply and ${quiet.length === 1 ? "is" : "are"} treated as open for every shift. Each of their cells is marked "${NO_OBJECTION}". That is not a yes: ask them before you post the rota.`;
  } else if (quiet.length) {
    quietNote = `No reply from ${listOf(quiet)}. Off: they get no shift. On: they are treated as open for every shift, and each of their cells is marked "${NO_OBJECTION}".`;
  } else if (readCount === 0 || unread > 0) {
    quietNote =
      'Off by default. A person who wrote in the chat, but nothing about shifts, is marked "no reply" and gets no shift. Who that is shows once the chat is read. The page only knows people who wrote in the chat.';
  } else {
    quietNote =
      'Nobody is marked "no reply" here: each person who wrote in this chat has a constraint, a message sent to "Needs your eye", or a message with a word on code\'s English list, so the switch changes nothing. The page only knows people who wrote in the chat.';
  }
  const quietRule =
    '"No reply" means: no constraint of theirs, no message of theirs sent to "Needs your eye", and none of their messages among those read holds a word on code\'s English list (a day, a date, a part of the day, whole-week wording, or an absence word such as "can\'t", "away" or "holiday"). A refusal the list has no word for is not caught. The page only knows people who wrote in the chat: a group member with no message cannot be scheduled here.';

  let stepText: string;
  if (busy) {
    stepText =
      "Reading. Each message gets a label; one about shifts then gets a small form, asked in two wordings. Code checks every reply before it counts.";
  } else if (!messages.length) {
    stepText = "There is no chat yet. Pick a sample or paste your own.";
  } else if (readCount === 0) {
    stepText =
      "Step 1 of 2. The model reads one message at a time: a label, then a small form, asked in two wordings. Code checks every reply against fixed lists and its English word rules.";
  } else if (unread > 0) {
    stepText = `Stopped with ${unread} of ${messages.length} messages unread.`;
  } else if (!solved) {
    stepText = `Step 2 of 2. ${constraintCount} constraints from ${okMessages} messages, ${pile.length} waiting for you. Solving uses no model.`;
  } else {
    stepText = "Switch a constraint off, or decide a waiting message, and the solver runs again at once. No model is called for that.";
  }

  return (
    <div className="rota">
      {/* ---------- The one next step ---------- */}
      <div className="rota-bar">
        <div className="kit-row">
          {busy ? (
            <button type="button" className="btn btn-danger" onClick={stopReading}>
              <Square size={14} aria-hidden /> Stop
            </button>
          ) : unread > 0 || !messages.length ? (
            <button type="button" className="btn btn-primary" onClick={() => void readChat()} disabled={!messages.length}>
              <Play size={14} aria-hidden /> {readCount ? `Read the other ${unread}` : "Read the chat"}
            </button>
          ) : !solved ? (
            <button type="button" className="btn btn-primary" onClick={solve}>
              <CalendarDays size={14} aria-hidden /> Solve the week
            </button>
          ) : (
            <span className="rota-bar-done">
              <CircleCheck size={15} aria-hidden /> The solver has run
            </span>
          )}
          {!busy && readCount > 0 && unread > 0 && !solved ? (
            <button type="button" className="btn" onClick={solve}>
              Solve with what is read
            </button>
          ) : null}
          {!busy && readCount > 0 ? (
            <button type="button" className="btn btn-ghost" onClick={startOver}>
              <RotateCcw size={14} aria-hidden /> Start over
            </button>
          ) : null}
        </div>
        <p className="rota-bar-text" role="status">
          {stepText}
        </p>
        {busy || (readCount > 0 && unread > 0) ? (
          <Progress done={readCount} total={messages.length} label="Messages read" />
        ) : null}
        {error ? (
          <p className="kit-note kit-note-warn" role="alert">
            {error}
          </p>
        ) : null}
        {caught.length ? (
          <details className="rota-caught" open>
            <summary>
              Code refused {caught.length} {caught.length === 1 ? "reply" : "replies"} from{" "}
              {engine.kind === "scripted" ? "the stand-in for a model" : "the model"}
            </summary>
            <ul>
              {caught.slice(0, 8).map((entry, index) => (
                <li key={index}>
                  <strong>{entry.label}</strong>
                  <span className="rota-caught-reply mono">{flat(entry.reply, 110) || "(nothing)"}</span>
                  <span className="rota-caught-check">{entry.check}</span>
                </li>
              ))}
            </ul>
            {caught.length > 8 ? <p className="kit-note">And {caught.length - 8} more, in the call log below.</p> : null}
            {engine.kind === "scripted" ? (
              <p className="kit-note">
                No model is loaded. The stand-in is written to make a few mistakes on purpose, so that code's checks can
                be seen at work. They say nothing about how often a real model gets a message wrong.
              </p>
            ) : null}
          </details>
        ) : null}
      </div>

      {/* ---------- The chat ---------- */}
      <Panel
        title="The chat"
        hint={
          messages.length
            ? `${messages.length} messages from ${people.length} people. Planning ${weekLabel}.`
            : "No messages"
        }
        flush
      >
        <div className="rota-source">
          <div className="kit-chips" role="group" aria-label="Which chat">
            {SAMPLES.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className="kit-chip"
                aria-pressed={sourceId === entry.id}
                onClick={() => choose(entry.id)}
              >
                {entry.name}
              </button>
            ))}
            <button type="button" className="kit-chip" aria-pressed={sourceId === "own"} onClick={() => choose("own")}>
              Your own chat
            </button>
          </div>
          {sample ? (
            <p className="kit-note">
              {sample.note} Fictional. Author, time and line number come from the export itself, never from the model.
            </p>
          ) : (
            <div className="kit-stack">
              <textarea
                className="kit-textarea mono"
                aria-label="Your chat"
                rows={6}
                placeholder={PASTE_HINT}
                value={pasted}
                onChange={(event) => setPasted(event.target.value)}
              />
              <div className="kit-row">
                <button type="button" className="btn" onClick={loadOwn} disabled={!pasted.trim() || pasted === ownText}>
                  Use this chat
                </button>
                <span className="kit-note">
                  A WhatsApp export or plain "Name: message" lines. In plain lines, whatever stands before the first
                  colon of a line is taken as a name.
                  {chat.lastDate
                    ? ` The week planned is the one after its last message (${shortDate(chat.lastDate)}).`
                    : " Without dates, the week planned is the one after today."}
                </span>
              </div>
              <p className="kit-note">
                The chat is not uploaded when the model runs in this tab, or when no model is loaded. If you pick "Your
                own server", each message is sent to that server to be read. The chat holds other people's words: paste
                only what you may handle.
              </p>
              <p className="kit-note">
                Limits: a text export has no reply threads, edits or deleted messages, so a later "actually I can" may
                be read out of context. Code's word rules know English only. In another language most messages land in
                "Needs your eye", and one the model labels chit-chat is not caught by code.
              </p>
              {ownText && !messages.length ? (
                <p className="kit-note kit-note-warn" role="alert">
                  No messages found. Each message needs a name, a colon and some text.
                </p>
              ) : null}
              {chat.messages.length > MAX_MESSAGES ? (
                <p className="kit-note">
                  The export has {chat.messages.length} messages. Only the last {MAX_MESSAGES} are read: an answer
                  older than that is not seen, and a person whose only messages are older shows as "no reply".
                </p>
              ) : null}
            </div>
          )}
        </div>
        {messages.length ? (
          <ul
            className="rota-chat kit-scroll"
            ref={chatList}
            aria-label="Messages"
            onWheel={letGo}
            onTouchMove={letGo}
            onPointerDown={letGo}
          >
            {messages.map((message) => {
              const row = rows[message.line];
              const status: RowStatus = row?.status ?? "new";
              const mine = chips.filter((chip) => chip.line === message.line);
              const refusals = caught.filter((entry) => entry.line === message.line).length;
              return (
                <li
                  key={message.line}
                  data-line={message.line}
                  className={`rota-msg rota-msg-${status}${flash === message.line ? " rota-is-flash" : ""}`}
                >
                  <span className="rota-msg-line mono" title={`Line ${message.line} of the export`}>
                    {message.line}
                  </span>
                  <div className="rota-msg-body">
                    <div className="rota-msg-head">
                      <strong>{message.author}</strong>
                      <span>{stamp(message)}</span>
                    </div>
                    <div className="rota-msg-text">{message.text}</div>
                    {status !== "new" ? (
                      <div className="rota-tags">
                        {status === "reading" ? <span className="rota-reading">reading</span> : null}
                        {status === "chat" ? <Badge>chit-chat</Badge> : null}
                        {status === "ignored" ? <Badge>ignored by you</Badge> : null}
                        {status === "eye" ? <Badge tone="amber">needs your eye</Badge> : null}
                        {mine.map((chip) => (
                          <Tag key={chip.id} item={chip} tone={toneOf(chip)} />
                        ))}
                        {status === "ok" ? <By who="code">two wordings agree</By> : null}
                        {refusals && status !== "reading" ? (
                          <Badge tone="amber">
                            {refusals} {refusals === 1 ? "reply" : "replies"} refused
                          </Badge>
                        ) : null}
                        {status === "done" ? <Badge tone="accent">decided by you</Badge> : null}
                      </div>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <Empty>{sample ? "This chat is empty." : "Paste a chat above, then press Use this chat."}</Empty>
        )}
      </Panel>

      <div className="kit-cols">
        {/* ---------- Constraints ---------- */}
        <Panel
          title="What the chat says"
          hint={chips.length ? "Click a constraint to switch it off or on." : undefined}
        >
          {chips.length === 0 && held.length === 0 ? (
            <Empty>
              {readCount
                ? "No constraint has passed the checks yet."
                : "Constraints appear here as the chat is read, each tied to its line."}
            </Empty>
          ) : (
            <div className="kit-stack">
              {people.map((person) => {
                const mine = chips.filter((chip) => chip.person === person);
                const waiting = held.filter((chip) => chip.person === person);
                if (!mine.length && !waiting.length) return null;
                const summary = summaryOf(person, active, noReply);
                const blocked = blockedOffers(person, active);
                return (
                  <div key={person} className="rota-person">
                    <div className="rota-person-head">
                      <strong>{person}</strong>
                      <span className="kit-note">{summaryText(summary.mode, summary.open)}</span>
                    </div>
                    <div className="rota-tags">
                      {mine.map((chip) => (
                        <button
                          key={chip.id}
                          type="button"
                          className={`rota-chip rota-chip-${toneOf(chip)}`}
                          aria-pressed={chip.on}
                          onClick={() => toggle(chip.id)}
                          title={
                            chip.origin === "model"
                              ? `From line ${chip.line}. Click to switch ${chip.on ? "off" : "on"}.`
                              : chip.origin === "picked"
                                ? `The model's reading of line ${chip.line}, accepted by you. Click to switch ${chip.on ? "off" : "on"}.`
                                : chip.origin === "asked"
                                  ? `A yes to this one shift, added by you. Click to switch ${chip.on ? "off" : "on"}.`
                                  : `Added by hand. Click to switch ${chip.on ? "off" : "on"}.`
                          }
                        >
                          <KindIcon kind={chip.kind} />
                          {itemLabel(chip)}
                          <span className="rota-chip-src mono">
                            {chip.origin === "asked"
                              ? "said yes"
                              : chip.origin === "hand"
                                ? "by hand"
                                : chip.origin === "picked"
                                  ? `line ${chip.line}, your pick`
                                  : `line ${chip.line}`}
                          </span>
                        </button>
                      ))}
                      {waiting.map((chip) => (
                        <span key={chip.id} className="rota-chip rota-chip-held" title="From a message that waits for you. It blocks until you decide.">
                          <KindIcon kind={chip.kind} />
                          {itemLabel(chip)}
                          <span className="rota-chip-src mono">held, line {chip.line}</span>
                        </span>
                      ))}
                    </div>
                    {blocked.map(({ can, by }) => (
                      <p key={can.id} className="kit-note kit-note-warn">
                        "{itemLabel(can)}" changes nothing: {by.map((c) => `"${itemLabel(c)}"`).join(" and ")}{" "}
                        {by.length === 1 ? "covers" : "cover"} it, and a cannot wins over a can. Switch one side off,
                        or decide the waiting message.
                      </p>
                    ))}
                  </div>
                );
              })}
              {readCount > 0 && unread === 0 && unconfirmed.length ? (
                <p className="kit-note">
                  Nothing confirmed from{" "}
                  {unconfirmed.map((person, index) => (
                    <span key={person}>
                      {index ? ", " : ""}
                      {person}
                      {shiftTalk(person).map((line) => (
                        <span key={line}>
                          {" "}
                          <button type="button" className="kit-link mono" onClick={() => jump(line)}>
                            line {line}
                          </button>
                        </span>
                      ))}
                    </span>
                  ))}
                  : they wrote something that may be about shifts, but no constraint of theirs counts. A person with
                  nothing confirmed gets no shift.
                </p>
              ) : null}
              {quiet.length ? (
                <p className="kit-note">
                  No reply from {listOf(quiet)}, by code's word rules.{" "}
                  {alsoNoReply
                    ? 'You chose to schedule them anyway (the switch in "The week").'
                    : 'They get no shift, unless you switch that on in "The week".'}
                </p>
              ) : null}
              <p className="kit-note">
                <span className="rota-key rota-key-model" /> read by the model and passed code's checks{" "}
                <span className="rota-key rota-key-held" /> held by code until you decide{" "}
                <span className="rota-key rota-key-you" /> from you: a reading you accepted, a yes, or one added by hand
              </p>
            </div>
          )}
          {people.length && readCount > 0 ? (
            <HandForm label="Add one by hand" people={people} onAdd={(person, item) => addByHand(0, person, item)} />
          ) : null}
        </Panel>

        {/* ---------- Needs your eye ---------- */}
        <Panel title="Needs your eye" hint={pile.length ? `${pile.length} waiting` : undefined}>
          {pile.length === 0 ? (
            <Empty>
              {readCount && !unread
                ? "Nothing is waiting for you."
                : "A message lands here, with the reason, when the model labels it vague or conditional, when code's English word list flags it, when code refused its form, or when the two wordings gave different forms."}
            </Empty>
          ) : (
            <ul className="rota-pile">
              {pile.map((item) => {
                const message = byLine.get(item.line);
                const blocks = held.filter((chip) => chip.line === item.line);
                const offers = item.readings.flat().some((entry) => entry.kind !== "cannot");
                return (
                  <li key={item.line} className="rota-eye">
                    <div className="kit-row">
                      <Badge tone="amber">{WHY_TITLE[item.why]}</Badge>
                    </div>
                    {message ? <Quote message={message} onJump={jump} /> : null}
                    <p className="rota-eye-why">{item.detail}</p>
                    {item.readings.map((reading, index) => (
                      <div key={index} className="rota-option">
                        <span className="rota-option-name">
                          {item.readings.length > 1 ? `Reading ${index + 1}` : "The model's reading"}
                        </span>
                        <div className="rota-tags">
                          {reading.map((entry) => (
                            <Tag key={itemLabel(entry)} item={entry} tone="model" />
                          ))}
                        </div>
                        <button type="button" className="btn btn-sm" onClick={() => acceptReading(item, reading)}>
                          Use this
                        </button>
                      </div>
                    ))}
                    {blocks.length ? (
                      <p className="kit-note kit-note-warn">
                        Until you decide, code blocks {blocks.map((chip) => whenLabel(chip)).join(", ")} for{" "}
                        {item.person}.
                      </p>
                    ) : null}
                    {offers ? <p className="kit-note">A possible "can" does not count until you accept it.</p> : null}
                    <HandForm label="Or set it by hand" person={item.person} onAdd={(person, entry) => addByHand(item.line, person, entry)} />
                    <div>
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => settle(item.line, "ignored")}>
                        Ignore this message
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {setAside.length ? (
            <details className="rota-aside">
              <summary>
                {setAside.length === 1 ? "1 message was" : `${setAside.length} messages were`} labelled chit-chat but{" "}
                {setAside.length === 1 ? "holds" : "hold"} a word that may be about shifts
              </summary>
              <p className="kit-note">
                Code's English word list found a day, a date, a part of the day, whole-week wording or an absence word
                (such as "can't", "away" or "off") in each. They are listed so that a wrong label is easier to spot. A
                message with none of those words is not listed.
              </p>
              <ul className="rota-pile">
                {setAside.map((message) => (
                  <li key={message.line} className="rota-eye rota-eye-quiet">
                    <Quote message={message} onJump={jump} />
                    <div>
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => moveToPile(message)}>
                        It is about a shift: move it up
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </Panel>
      </div>

      {/* ---------- The week ---------- */}
      <div ref={weekPanel} className="rota-anchor">
        <Panel
          title="The week"
          hint={`${weekLabel}. ${SEATS} people a shift, at most ${MAX_SHIFTS} shifts each.`}
        >
          <div className="rota-terms">
            <p className="kit-note">
              What this is: a week that satisfies a small set of blocking constraints read from the chat (a "cannot",
              and a list of shifts someone gave), inside two limits fixed in this demo (at most {SEATS} people a shift,
              at most {MAX_SHIFTS} shifts each). Inside those, the solver aims for an even spread of shifts and for the
              shifts people asked for. It is a draft to check, not a complete rota: a message may have been read
              wrongly, and what the form has no field for is not used, such as how many shifts someone wants or exact
              hours. The page knows nothing about rest-time or working-hours law.
            </p>
            <label className="rota-switch">
              <input
                type="checkbox"
                checked={alsoNoReply}
                onChange={(event) => setAlsoNoReply(event.target.checked)}
              />
              <span>Also schedule people who did not reply</span>
            </label>
            <p className="kit-note" role="status">
              {quietNote}
            </p>
            {quiet.length ? <p className="kit-note">{quietRule}</p> : null}
          </div>
          {rota && explained ? (
            <WeekView
              rota={rota}
              explained={explained}
              broken={broken}
              week={week}
              people={people}
              active={active}
              noReply={noReply}
              byLine={byLine}
              selected={selected}
              onSelect={setSelected}
              onJump={jump}
              pile={pile}
              unread={unread}
              asks={asks}
              askTo={askTo}
              copied={copied}
              onPickAsk={(shift, person) => setAskTo((current) => ({ ...current, [shift]: person }))}
              onWriteAsk={(shift, person, short) => void writeAsk(shift, person, short)}
              onStopAsk={stopAsk}
              onSaidYes={saidYes}
              onCopy={copyAsk}
            />
          ) : (
            <div className="kit-stack">
              <WeekGrid week={week} />
              <p className="kit-note">
                {readCount === 0
                  ? "Empty until the chat is read. Then one click runs the solver."
                  : unread > 0
                    ? "Read the rest of the chat, or solve with what is read."
                    : "Ready: press Solve the week."}
              </p>
            </div>
          )}
        </Panel>
      </div>

      <CallLog entries={entries} />

      {promptFor ? (
        <details className="kit-how">
          <summary>The exact prompts, for line {promptFor.line}</summary>
          <div className="rota-prompts">
            {promptsFor(promptFor, week).map((entry) => (
              <div key={entry.name}>
                <h4>{entry.name}</h4>
                <pre className="mono">
                  <span className="rota-prompt-system">{entry.system}</span>
                  {"\n\n"}
                  {entry.prompt}
                </pre>
              </div>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}

// ---------- The week ----------

/** The grid's frame: day and shift headers around fourteen cells. Seven columns when wide, seven rows when narrow. */
function WeekGrid({ week, children }: { week: Week; children?: (index: number) => ReactNode }) {
  return (
    <div className="rota-grid">
      <span className="rota-grid-corner" aria-hidden />
      {PARTS.map((part) => (
        <span key={part} className="rota-grid-part">
          {part}
        </span>
      ))}
      {DAYS.flatMap((day, d) => [
        <span key={day} className="rota-grid-day">
          <strong>{DAY_SHORT[day]}</strong>
          <span>{shortDate(dateOf(week, day))}</span>
        </span>,
        ...PARTS.map((part, p) => {
          const index = d * 2 + p;
          return children ? (
            <div key={`${day}-${part}`} className="rota-grid-slot">
              {children(index)}
            </div>
          ) : (
            <div key={`${day}-${part}`} className="rota-grid-slot">
              <span className="rota-cell rota-cell-blank" aria-hidden />
            </div>
          );
        }),
      ])}
    </div>
  );
}

export type WeekViewProps = {
  rota: Rota;
  explained: ShiftExplanation[];
  broken: string[];
  week: Week;
  people: readonly string[];
  active: Constraint[];
  noReply: NoReply;
  byLine: Map<number, ChatMessage>;
  selected: number | null;
  onSelect: (index: number | null) => void;
  onJump: (line: number) => void;
  pile: PileItem[];
  /** Messages of the chat that were not read yet. */
  unread: number;
  asks: Record<number, AskState>;
  askTo: Record<number, string>;
  copied: Copied | null;
  onPickAsk: (shift: number, person: string) => void;
  onWriteAsk: (shift: number, person: string, short: number) => void;
  onStopAsk: () => void;
  onSaidYes: (shift: number, person: string) => void;
  onCopy: (shift: number, text: string) => void;
};

/** The solved week. Exported so that a test can draw it without a browser. */
export function WeekView(props: WeekViewProps) {
  const { rota, explained, broken, week, people, active, noReply, selected, onSelect, pile, unread } = props;
  const shortShifts = rota.shifts.filter((shift) => shift.short > 0);
  const detail = selected !== null ? explained[selected] : undefined;
  const verdict = searchVerdict(rota);
  const gaps = explained.flatMap((entry) => gapOf(entry) ?? []);
  return (
    <div className="kit-stack">
      <div className="kit-stats">
        <Stat
          label="Seats filled"
          value={`${rota.filled} of ${rota.seats}`}
          hint={rota.filled === rota.seats ? "every seat" : "the most these constraints allow, by a separate count"}
        />
        <Stat
          label="Hard rules broken"
          value={<span className={broken.length ? "rota-bad" : "rota-good"}>{broken.length}</span>}
          hint="checked again after solving"
        />
        <Stat
          label="Soft rules bent"
          value={rota.warnings.length}
          hint="evening then next morning, or two shifts in a day"
        />
        <Stat label="Search" value={verdict.value} hint={verdict.hint} />
      </div>
      {verdict.note ? (
        <p className="kit-note kit-note-warn" role="status">
          {verdict.note}
        </p>
      ) : null}
      {pile.length || unread ? (
        <p className="kit-note kit-note-warn" role="status">
          Not counted yet:{" "}
          {[
            unread ? `${unread} ${unread === 1 ? "message that is" : "messages that are"} not read` : "",
            pile.length
              ? `${pile.length} ${pile.length === 1 ? "message that waits" : "messages that wait"} in "Needs your eye"`
              : "",
          ]
            .filter(Boolean)
            .join(" and ")}
          .{pile.length ? ' Only a "cannot" the model read in a waiting message blocks until you decide.' : ""} The
          week may change when they are settled.
        </p>
      ) : null}
      {broken.length ? (
        <ul className="rota-warnings" role="alert">
          {broken.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}

      <WeekGrid week={week}>
        {(index) => {
          const { shift, rows } = explained[index]!;
          const on = rowsWith(rows, "on");
          const label = `${shiftName(index)}: ${
            on.map((row) => (isBacked(row) ? row.person : `${row.person} (${NO_OBJECTION})`)).join(" and ") || "nobody"
          }${shift.short ? `, ${shift.short} ${shift.short === 1 ? "seat" : "seats"} empty` : ""}`;
          return (
            <button
              type="button"
              className={`rota-cell${shift.short ? " rota-is-short" : ""}`}
              aria-pressed={selected === index}
              aria-label={label}
              onClick={() => onSelect(selected === index ? null : index)}
            >
              {on.map((row) => (
                <span
                  key={row.person}
                  className={`rota-name${isBacked(row) ? "" : " rota-is-free"}`}
                  title={isBacked(row) ? undefined : NO_OBJECTION}
                >
                  {row.person}
                  {row.liked ? <Heart size={10} aria-hidden /> : null}
                  {row.warnings.length ? <TriangleAlert size={10} aria-hidden className="rota-warn-icon" /> : null}
                </span>
              ))}
              {Array.from({ length: shift.short }, (_, seat) => (
                <span key={seat} className="rota-name rota-is-empty">
                  empty
                </span>
              ))}
            </button>
          );
        }}
      </WeekGrid>
      <p className="kit-note rota-legend">
        <span>
          <span className="rota-name">Name</span> a "can" or a wish of theirs covers this shift
        </span>
        <span>
          <span className="rota-name rota-is-free">Name</span> {NO_OBJECTION}: no message of theirs is about this
          shift
        </span>
        <span>
          <Heart size={11} aria-hidden /> a shift they asked for
        </span>
        <span>
          <span className="rota-name rota-is-empty">empty</span> a seat with nobody on it
        </span>
      </p>

      {gaps.length ? (
        <div className="rota-gaps">
          <h3>Empty seats, and why</h3>
          <ul>
            {gaps.map((gap) => (
              <li key={gap.shift}>
                <button type="button" className="kit-link" onClick={() => onSelect(gap.shift)}>
                  {gapLine(gap)}
                </button>
              </li>
            ))}
          </ul>
          <p className="kit-note">
            {rota.filled} of {rota.seats} seats is the most these constraints allow, by a count that is separate from
            the search. Another arrangement could move an empty seat, not remove one.
          </p>
        </div>
      ) : null}

      {rota.warnings.length ? (
        <ul className="rota-warnings">
          {rota.warnings.map((warning) => (
            <li key={`${warning.kind}-${warning.person}-${warning.first}`}>
              <TriangleAlert size={12} aria-hidden />{" "}
              {warning.kind === "double"
                ? `${warning.person} works both shifts on ${DAY_NAME[shiftAt(warning.first).day]}.`
                : `${warning.person} works ${shiftName(warning.first)} and then ${shiftName(warning.second)}.`}{" "}
              {rota.proved
                ? "A soft rule, bent: no week that fills as many seats scores better by the solver's rules."
                : "A soft rule, bent. The search stopped at its step limit, so a week without this may exist."}
            </li>
          ))}
        </ul>
      ) : null}

      {detail ? (
        <ShiftDetail {...props} detail={detail} />
      ) : (
        <p className="rota-hint">
          {shortShifts.length
            ? `${shortShifts.length === 1 ? "One shift is" : `${shortShifts.length} shifts are`} short. Click an amber cell to see the messages behind it.`
            : "Click any cell to see the messages behind it."}
        </p>
      )}

      <div className="rota-fair">
        <h3>Shifts per person</h3>
        {people.map((person) => {
          const load = rota.load[person] ?? 0;
          const summary = summaryOf(person, active, noReply);
          return (
            <div key={person} className="rota-fair-row">
              <span className="rota-fair-name">{person}</span>
              <span className="rota-fair-bar" aria-hidden>
                <span style={{ inlineSize: `${(load / MAX_SHIFTS) * 100}%` }} />
              </span>
              <span className="rota-fair-num">
                <span className="mono">{load}</span> {load === 1 ? "shift" : "shifts"},{" "}
                {summary.mode === "no-reply" ? "no reply" : `${summary.open} open`}
              </span>
            </div>
          );
        })}
        <p className="kit-note">
          The bar is full at the limit of {MAX_SHIFTS}. "Open" counts the shifts the constraints leave open to the
          person. The solver aims for an even spread of shifts inside those: a person with two open shifts gets at most
          two.
        </p>
      </div>
    </div>
  );
}

function ShiftDetail(props: WeekViewProps & { detail: ShiftExplanation }) {
  const { detail, rota, week, byLine, onJump, pile, asks, askTo, copied } = props;
  const { shift, rows, askOrder } = detail;
  const on = rowsWith(rows, "on");
  const cannot = rowsWith(rows, "cannot");
  const notOffered = rowsWith(rows, "not-offered");
  const silent = rowsWith(rows, "silent");
  const quiet = rowsWith(rows, "no-reply");
  const spare = rowsWith(rows, "spare");
  const pending = pendingOffers(pile, shift.index);

  /** What on this page may fill a short shift: only the ways that exist for this one. */
  const ways = [
    pending.size || cannot.some((row) => row.sources.some((source) => source.origin === "held"))
      ? "decide a waiting message"
      : "",
    cannot.some((row) => row.sources.some((source) => source.origin !== "held")) ? 'switch a "cannot" off' : "",
    quiet.length ? 'switch on "Also schedule people who did not reply"' : "",
    askOrder.length ? "record a yes below" : "",
  ].filter(Boolean);

  const to = askTo[shift.index] && askOrder.includes(askTo[shift.index]!) ? askTo[shift.index]! : askOrder[0];
  const ask = asks[shift.index];
  const toRow = rows.find((row) => row.person === to);
  let whyFirst = "";
  if (to && to === askOrder[0] && toRow) {
    if (pending.has(to)) whyFirst = `${to} has a message waiting in "Needs your eye" that may already offer this shift.`;
    else if (toRow.status === "not-offered") {
      const has = rota.load[to] ?? 0;
      whyFirst = `${to} did not say no to it, and has ${has} ${has === 1 ? "shift" : "shifts"} so far.`;
    }
    else if (toRow.status === "silent") whyFirst = `${to} has no confirmed answer yet.`;
    else if (toRow.status === "no-reply") whyFirst = `${to} did not reply about shifts.`;
    else whyFirst = 'Everyone else who is under the limit has a "cannot" for this shift.';
  }

  return (
    <section className="rota-detail" aria-live="polite" aria-busy={ask?.status === "writing"}>
      <header className="rota-detail-head">
        <h3>
          {shiftName(shift.index)} <span>{shortDate(dateOf(week, shift.day))}</span>
        </h3>
        {shift.short ? (
          <Badge tone="amber">
            {on.length} of {SEATS} seats filled
          </Badge>
        ) : (
          <Badge tone="emerald">full</Badge>
        )}
      </header>

      <h4>On this shift</h4>
      {on.length === 0 ? <p className="kit-note">Nobody is on it.</p> : null}
      {on.map((row) => (
        <div key={row.person} className="rota-who">
          <p>
            <strong>{row.person}</strong>: {placedBecause(row)}
          </p>
          {row.sources.length ? (
            <Sources constraints={row.sources} byLine={byLine} week={week} onJump={onJump} />
          ) : null}
          {row.overridden.length ? (
            <p className="kit-note kit-note-warn">
              The yes overrides {row.overridden.map((source) => `${itemLabel(source)} (line ${source.line})`).join(", ")}.
            </p>
          ) : null}
          {pile.some((item) => item.person === row.person) ? (
            <p className="kit-note kit-note-warn">
              A message from {row.person} still waits in "Needs your eye" (
              {pile
                .filter((item) => item.person === row.person)
                .map((item) => `line ${item.line}`)
                .join(", ")}
              ). It may change this.
            </p>
          ) : null}
          {row.liked ? (
            <p className="kit-note">
              <Heart size={11} aria-hidden /> A shift {row.person} asked for.
            </p>
          ) : null}
          {row.warnings.map((warning) => (
            <p key={`${warning.kind}-${warning.first}`} className="kit-note kit-note-warn">
              {warning.kind === "double"
                ? "Also on the other shift this day."
                : `Also on ${shiftName(warning.first === shift.index ? warning.second : warning.first)}: an evening followed by the next morning.`}
            </p>
          ))}
        </div>
      ))}

      {shift.short ? (
        <p className="rota-gap">
          <TriangleAlert size={14} aria-hidden /> {shift.short === 1 ? "One seat is" : `${shift.short} seats are`} empty.
          {ways.length ? ` Ways that may fill it: ${ways.slice(0, -1).join(", ")}${ways.length > 1 ? " or " : ""}${ways[ways.length - 1]!}.` : ""}
        </p>
      ) : null}

      {cannot.length ? (
        <>
          <h4>Ruled out by a "cannot" ({cannot.length})</h4>
          {cannot.map((row) => (
            <div key={row.person} className="rota-who">
              <Sources constraints={row.sources} byLine={byLine} week={week} onJump={onJump} />
            </div>
          ))}
        </>
      ) : null}

      {notOffered.length ? (
        <>
          <h4>Did not list it ({notOffered.length})</h4>
          <p className="kit-note">Each listed the shifts they can do, and this one is not among them. Their lists:</p>
          <ul className="rota-lists">
            {notOffered.map((row) => (
              <li key={row.person}>
                <strong>{row.person}</strong>{" "}
                {[...new Set(row.sources.map((source) => source.line))].map((line) =>
                  line > 0 ? (
                    <button key={line} type="button" className="kit-link mono" onClick={() => onJump(line)}>
                      line {line}
                    </button>
                  ) : (
                    <span key={line} className="kit-note">
                      by hand
                    </span>
                  ),
                )}
                <span className="kit-note">{row.sources.map((source) => whenLabel(source)).join(", ")}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {silent.length ? (
        <>
          <h4>No confirmed answer ({silent.length})</h4>
          <p className="kit-note">
            {silent.map((row) => row.person).join(", ")}: nothing that covers this shift passed the checks or was
            confirmed by you.
          </p>
        </>
      ) : null}

      {quiet.length ? (
        <>
          <h4>No reply ({quiet.length})</h4>
          <p className="kit-note">
            {listOf(quiet.map((row) => row.person))}: not scheduled, because "Also schedule people who did not reply"
            is off.
          </p>
        </>
      ) : null}

      {spare.length ? (
        <>
          <h4>Open for it, not placed here ({spare.length})</h4>
          <ul className="rota-lists">
            {spare.map((row) => (
              <li key={row.person}>
                <strong>{row.person}</strong>
                <span className="kit-note">
                  {row.atLimit
                    ? `already at the limit of ${MAX_SHIFTS} shifts`
                    : `not needed here; has ${row.load} ${row.load === 1 ? "shift" : "shifts"} this week`}
                  {row.basis === "offered" ? "" : ` (${NO_OBJECTION})`}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {shift.short ? (
        <div className="rota-ask">
          <h4>Who to ask</h4>
          {askOrder.length === 0 || !to ? (
            <p className="kit-note">Everyone who is not on this shift is already at the limit of {MAX_SHIFTS} shifts.</p>
          ) : (
            <>
              <p className="kit-note">
                Code's order: a waiting message first, then people who did not list the shift, then people with no
                answer, then people with a "cannot". Inside each group, people it would not give two shifts in a row
                come first, then the fewest shifts. {whyFirst}
              </p>
              <div className="kit-chips" role="group" aria-label="Person to ask">
                {askOrder.map((person) => (
                  <button
                    key={person}
                    type="button"
                    className="kit-chip"
                    aria-pressed={person === to}
                    onClick={() => props.onPickAsk(shift.index, person)}
                  >
                    {person}
                  </button>
                ))}
              </div>
              <div className="kit-row">
                {ask?.status === "writing" ? (
                  <button type="button" className="btn btn-sm btn-danger" onClick={props.onStopAsk}>
                    <Square size={12} aria-hidden /> Stop
                  </button>
                ) : (
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => props.onWriteAsk(shift.index, to, shift.short)}>
                    Draft an ask to {to}
                  </button>
                )}
                <button type="button" className="btn btn-sm" onClick={() => props.onSaidYes(shift.index, to)}>
                  <Check size={13} aria-hidden /> {to} said yes: add this shift
                </button>
              </div>
              {ask?.status === "writing" ? (
                <div className="rota-ask-text rota-is-model">
                  <p className="kit-note">
                    {ask.to !== to ? `Writing to ${ask.to}. ` : ""}A draft as the model writes it. Code checks it when it
                    is finished.
                  </p>
                  <Stream text={ask.draft || " "} live />
                  {ask.retried ? (
                    <p className="kit-note kit-note-warn">Code refused the first draft. The model is writing it again.</p>
                  ) : null}
                </div>
              ) : null}
              {ask?.status === "done" && ask.result && ask.to === to ? (
                <div className={`rota-ask-text ${ask.result.by === "model" ? "rota-is-model" : "rota-is-code"}`}>
                  <p>{ask.result.text}</p>
                  <div className="rota-tags">
                    {ask.result.by === "model" ? (
                      <>
                        <By who="model" />
                        <By who="code">
                          code checked: name, day and part of the day are there; no digit; none of code's listed
                          words for a time or pay
                        </By>
                      </>
                    ) : (
                      <By who="code">code wrote this</By>
                    )}
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => props.onCopy(shift.index, ask.result!.text)}>
                      <Copy size={12} aria-hidden /> {copied?.shift === shift.index && copied.ok ? "Copied" : "Copy"}
                    </button>
                  </div>
                  {copied?.shift === shift.index && !copied.ok ? (
                    <p className="kit-note kit-note-warn" role="status">
                      This browser did not let the page copy. Select the text above and copy it yourself.
                    </p>
                  ) : null}
                  {ask.result.refused.map((refusal, index) => (
                    <p key={index} className="kit-note kit-note-warn">
                      Refused draft: “{refusal.text}” {refusal.problem}
                    </p>
                  ))}
                  {ask.result.by === "code" ? (
                    <p className="kit-note">Two drafts failed the check, so code used its own fixed sentence.</p>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}
