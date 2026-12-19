/** Quiet Caseworker: the pieces of the page. They show state and report input; no model call starts here. */
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Check, CircleHelp, Copy, TriangleAlert, X } from "lucide-react";
import { Badge, By, Stream } from "../kit/index.js";
import type { FactNote, Notes, PlainOutcome } from "./flow.js";
import {
  CLAIM_WORDS,
  CLOSE_PERCENT,
  FACTS,
  FACT_ORDER,
  MISSING,
  NOT_APPLICABLE,
  WORK,
  convertDuration,
  describeCond,
  describeSays,
  formatDate,
  formatDayOfYear,
  formatMonths,
  known,
  standingOf,
  type CitationCheck,
  type DurationUnit,
  type FactId,
  type FactState,
  type Letter,
  type Ordinance,
  type Question,
  type Rule,
  type RuleResult,
  type Truth,
} from "./logic.js";

const P = "quiet-caseworker";

type Counting = Record<"week" | "month" | "year", CitationCheck>;

/** " (L18)" for a sum that used the ordinance's counting of time, when those lines passed their check. */
function countingCite(used: ReadonlyArray<"week" | "month" | "year"> | undefined, counting: Counting): string {
  const lines = (used ?? []).filter((unit) => counting[unit].ok).map((unit) => `L${counting[unit].line}`);
  return lines.length > 0 ? ` (${lines.join(", ")})` : "";
}

/* ---------- The typed text, with the numbers that were kept ---------- */

export function MarkedText({ text, notes }: { text: string; notes: Notes }) {
  const marks = FACT_ORDER.flatMap((id) => {
    const note = notes[id];
    return note.source === "text" ? [{ id, start: note.span[0], end: note.span[1] }] : [];
  }).sort((a, b) => a.start - b.start);
  const parts: ReactNode[] = [];
  let at = 0;
  for (const mark of marks) {
    if (mark.start < at || mark.end > text.length) continue;
    if (mark.start > at) parts.push(text.slice(at, mark.start));
    parts.push(
      <mark key={mark.id} className={`${P}-mark`}>
        {text.slice(mark.start, mark.end)}
        <span className={`${P}-mark-tag`}>{FACTS[mark.id].short}</span>
      </mark>,
    );
    at = mark.end;
  }
  if (at < text.length) parts.push(text.slice(at));
  return <p className={`${P}-read`}>{parts}</p>;
}

/* ---------- A fact chip: shows where the value came from, and can be edited ---------- */

const UNIT_LABEL: Partial<Record<FactId, string>> = {
  age: "years",
  income: "crowns a month, before tax",
  rent: "crowns a month",
  // What the fact means, where the visitor confirms it: "the rent goes up in 3 weeks" may count from today.
  noticeDays: "days, from getting the notice to the new rent",
  tenancyMonths: "months",
};

type ChipTone = "code" | "model" | "warn" | "you" | "quiet" | "live";

function chipTone(state: FactState, note: FactNote, reading: boolean): ChipTone {
  if (reading) return "live";
  if (state.state === "na") return "you";
  if (note.source === "text") return note.period === "assumed" ? "warn" : "code";
  if (note.source === "model") return "model";
  if (note.source === "refused" || (note.source === "not-said" && note.refused)) return "warn";
  if (note.source === "you") return "you";
  return "quiet";
}

function ChipFoot({ id, state, note, reading, counting }: { id: FactId; state: FactState; note: FactNote; reading: boolean; counting: Counting }) {
  if (reading) return <span className={`${P}-chip-reading`}>the model is reading…</span>;
  if (state.state === "na") return <span>you said: {FACTS[id].skipShort ?? "none"}</span>;
  switch (note.source) {
    case "text":
      return (
        <>
          <Badge tone="emerald">in your text</Badge>
          <span>
            “{note.said}”{note.sum ? `: ${note.sum}${countingCite(note.used, counting)}` : ""}
          </span>
          {note.period === "written" ? <span>your text says: a month</span> : null}
          {note.period === "assumed" ? (
            <span className={`${P}-warn`}>
              Code found no period word (week, month, year) next to this amount. It is counted as a monthly amount:
              check that.
            </span>
          ) : null}
          {note.firstProblem ? <span className={`${P}-warn`}>first reply refused: {note.firstProblem}</span> : null}
        </>
      );
    case "model":
      return (
        <>
          <Badge tone="violet">model's reading</Badge>
          <span>code cannot check a label against your text</span>
        </>
      );
    case "refused":
      return (
        <>
          <Badge tone="amber">refused</Badge>
          <span className={`${P}-warn`}>{note.problem}</span>
        </>
      );
    case "not-said":
      return note.refused ? (
        <>
          <Badge tone="amber">refused</Badge>
          <span className={`${P}-warn`}>{note.refused}</span>
        </>
      ) : (
        // The model's answer, which code cannot check: the text may say it in words the model missed.
        <span>the model found none in your text</span>
      );
    case "you":
      return (
        <>
          <Badge tone="accent">you set this</Badge>
          {note.sum ? (
            <span>
              {note.sum}
              {countingCite(note.used, counting)}
            </span>
          ) : id === "tenancyMonths" && state.state === "known" && (state.value as number) >= 24 ? (
            <span>{formatMonths(state.value as number)}</span>
          ) : FACTS[id].kind === "money" && state.state === "known" ? (
            <span>counted as a monthly amount</span>
          ) : null}
        </>
      );
    default:
      return <span>not known yet</span>;
  }
}

export function FactChip(props: {
  id: FactId;
  state: FactState;
  note: FactNote;
  /** The model is reading this fact right now. */
  reading: boolean;
  disabled: boolean;
  counting: Counting;
  onChange: (state: FactState) => void;
}) {
  const { id, state, note, reading, disabled, counting, onChange } = props;
  const spec = FACTS[id];
  const inputId = useId();
  const footId = useId();
  const unit = UNIT_LABEL[id];

  let control: ReactNode;
  if (spec.kind === "yesno") {
    control = (
      <select
        id={inputId}
        className={`kit-input ${P}-chip-input`}
        value={state.state === "known" ? (state.value ? "yes" : "no") : ""}
        disabled={disabled}
        aria-describedby={footId}
        onChange={(event) => onChange(event.target.value === "" ? MISSING : known(event.target.value === "yes"))}
      >
        <option value="">not known</option>
        <option value="yes">yes</option>
        <option value="no">no</option>
      </select>
    );
  } else if (spec.kind === "work") {
    control = (
      <select
        id={inputId}
        className={`kit-input ${P}-chip-input`}
        value={state.state === "known" ? String(state.value) : ""}
        disabled={disabled}
        aria-describedby={footId}
        onChange={(event) => {
          const picked = WORK.find((value) => value === event.target.value);
          onChange(picked ? known(picked) : MISSING);
        }}
      >
        <option value="">not known</option>
        {WORK.map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </select>
    );
  } else {
    control = (
      <input
        id={inputId}
        className={`kit-input mono ${P}-chip-input`}
        inputMode="numeric"
        autoComplete="off"
        value={state.state === "known" ? String(state.value) : ""}
        placeholder={state.state === "na" ? "none" : "?"}
        disabled={disabled}
        aria-describedby={footId}
        onChange={(event) => {
          const digits = event.target.value.replace(/\D/g, "").slice(0, 7);
          if (digits === "") onChange(MISSING);
          else if (Number(digits) <= spec.max) onChange(known(Number(digits)));
        }}
      />
    );
  }

  return (
    <div className={`${P}-chip ${P}-chip-${chipTone(state, note, reading)}`}>
      <label className={`${P}-chip-label`} htmlFor={inputId}>
        {spec.label}
      </label>
      <div className={`${P}-chip-value`}>
        {control}
        {unit ? <span className={`${P}-chip-unit`}>{unit}</span> : null}
      </div>
      <div className={`${P}-chip-foot`} id={footId}>
        <ChipFoot id={id} state={state} note={note} reading={reading} counting={counting} />
        {note.source === "model" && state.state === "known" && !reading ? (
          <button type="button" className="kit-link" disabled={disabled} onClick={() => onChange(state)}>
            Yes, that is right
          </button>
        ) : null}
        {note.source === "text" && note.period === "assumed" && state.state === "known" && !reading ? (
          <button type="button" className="kit-link" disabled={disabled} onClick={() => onChange(state)}>
            Yes, that is a month
          </button>
        ) : null}
        {spec.skip && !reading ? (
          <button
            type="button"
            className="kit-link"
            disabled={disabled}
            aria-pressed={state.state === "na"}
            aria-label={state.state === "na" ? `Undo: ${spec.skip}` : spec.skip}
            title={spec.skip}
            onClick={() => onChange(state.state === "na" ? MISSING : NOT_APPLICABLE)}
          >
            {state.state === "na" ? "undo" : (spec.skipShort ?? "none")}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/* ---------- The one follow-up question ---------- */

const DAY_UNITS: readonly DurationUnit[] = ["day", "week", "month"];
const MONTH_UNITS: readonly DurationUnit[] = ["month", "year"];

export function FollowUp(props: {
  question: Question;
  disabled: boolean;
  counting: Counting;
  /** Put the keyboard on this question when it appears: it follows one the visitor just answered. */
  autoFocus: boolean;
  onAnswer: (fact: FactId, state: FactState, note: FactNote) => void;
  /** The visitor would rather not say, or does not know: ask for something else. */
  onSkip: (fact: FactId) => void;
}) {
  const { question, disabled, counting, autoFocus, onAnswer, onSkip } = props;
  const first = useRef<HTMLInputElement | HTMLButtonElement | null>(null);
  useEffect(() => {
    if (autoFocus) first.current?.focus();
    // Once, when the question appears: the page gives each question its own key.
  }, []);
  const spec = FACTS[question.fact];
  const headId = useId();
  const inputId = useId();
  const duration = spec.kind === "days" || spec.kind === "months";
  const units = spec.kind === "days" ? DAY_UNITS : MONTH_UNITS;
  const [amount, setAmount] = useState("");
  const [unit, setUnit] = useState<DurationUnit>(spec.kind === "days" ? "day" : "month");

  const number = amount === "" ? null : Number(amount);
  const converted =
    number !== null && duration ? convertDuration(number, unit, spec.kind === "days" ? "days" : "months") : null;
  const value = converted ? converted.value : number;
  const tooLarge = value !== null && value > spec.max;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (value === null || tooLarge) return;
    onAnswer(question.fact, known(value), {
      source: "you",
      ...(converted ? { sum: converted.sum, used: converted.used } : {}),
    });
  };

  return (
    <section className={`${P}-ask`} aria-labelledby={headId}>
      <div className={`${P}-ask-head`}>
        <CircleHelp size={15} aria-hidden />
        <strong id={headId}>One question that matters</strong>
        <By who="code">code picked it</By>
      </div>
      {spec.kind === "yesno" ? (
        <div className="kit-stack">
          <p className={`${P}-ask-q`}>{spec.question}</p>
          <div className="kit-row">
            <button
              type="button"
              className="btn"
              ref={(element) => {
                first.current = element;
              }}
              disabled={disabled}
              onClick={() => onAnswer(question.fact, known(true), { source: "you" })}
            >
              Yes
            </button>
            <button type="button" className="btn" disabled={disabled} onClick={() => onAnswer(question.fact, known(false), { source: "you" })}>
              No
            </button>
          </div>
        </div>
      ) : spec.kind === "work" ? (
        <div className="kit-stack">
          <p className={`${P}-ask-q`}>{spec.question}</p>
          <div className="kit-chips">
            {WORK.map((option, index) => (
              <button
                key={option}
                type="button"
                className="kit-chip"
                ref={(element) => {
                  if (index === 0) first.current = element;
                }}
                disabled={disabled}
                onClick={() => onAnswer(question.fact, known(option), { source: "you" })}
              >
                {option}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <form className="kit-stack" onSubmit={submit}>
          <label className={`${P}-ask-q`} htmlFor={inputId}>
            {spec.question}
          </label>
          <div className="kit-row">
            <input
              id={inputId}
              ref={(element) => {
                first.current = element;
              }}
              className={`kit-input mono ${P}-ask-input`}
              inputMode="numeric"
              autoComplete="off"
              placeholder="number"
              value={amount}
              disabled={disabled}
              onChange={(event) => setAmount(event.target.value.replace(/\D/g, "").slice(0, 7))}
            />
            {duration ? (
              <select
                className={`kit-input ${P}-ask-unit`}
                aria-label="Unit"
                value={unit}
                disabled={disabled}
                onChange={(event) => setUnit(units.find((candidate) => candidate === event.target.value) ?? units[0]!)}
              >
                {units.map((candidate) => (
                  <option key={candidate} value={candidate}>
                    {candidate}s
                  </option>
                ))}
              </select>
            ) : UNIT_LABEL[question.fact] ? (
              <span className="kit-note">{UNIT_LABEL[question.fact]}</span>
            ) : null}
            <button type="submit" className="btn btn-primary" disabled={disabled || value === null || tooLarge}>
              Answer
            </button>
            {spec.skip ? (
              <button type="button" className="btn" disabled={disabled} onClick={() => onAnswer(question.fact, NOT_APPLICABLE, { source: "you" })}>
                {spec.skip}
              </button>
            ) : null}
          </div>
          {converted?.sum ? (
            <p className="kit-note">
              Code counts that as {converted.sum}
              {countingCite(converted.used, counting)}.
            </p>
          ) : null}
          {spec.kind === "money" ? (
            <p className="kit-note">
              The amount for one month. If yours is by the week or by the year, work out the monthly amount first:
              this page does not convert it.
            </p>
          ) : null}
          {tooLarge ? <p className="kit-note kit-note-warn">That is more than this form accepts.</p> : null}
        </form>
      )}
      <p className="kit-note">
        Asked because the answer can still change: {question.rules.map((rule) => rule.name).join(", ")}.
      </p>
      <div>
        <button type="button" className="kit-link" disabled={disabled} onClick={() => onSkip(question.fact)}>
          Skip this question
        </button>
      </div>
    </section>
  );
}

/**
 * Shown when no question is left. After the visitor's last answer it takes the keyboard, so focus
 * is not lost. `skipped` are the facts the visitor chose not to give that a result still waits for.
 */
export function Settled({ focus, skipped, onAskAgain }: { focus: boolean; skipped: readonly FactId[]; onAskAgain: () => void }) {
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (focus) line.current?.focus();
    // Once, when the line appears.
  }, []);
  if (skipped.length > 0) {
    return (
      <p className={`${P}-settled`} ref={line} tabIndex={-1}>
        <Badge tone="quiet">no more questions</Badge>
        <span className={`${P}-settled-text`}>
          You skipped {skipped.map((id) => FACTS[id].label.toLowerCase()).join(", ")}. The results that need{" "}
          {skipped.length === 1 ? "it" : "them"} stay open until you fill {skipped.length === 1 ? "it" : "them"} in above.
        </span>
        <button type="button" className="kit-link" onClick={onAskAgain}>
          Ask me again
        </button>
      </p>
    );
  }
  return (
    <p className={`${P}-settled`} ref={line} tabIndex={-1}>
      <By who="code">nothing left to ask</By> No missing fact could change a result.
    </p>
  );
}

/* ---------- One rule's result ---------- */

/** A plain-words rewrite on the page: being written, or checked and done. */
export type PlainView =
  | { readonly status: "writing"; readonly draft: string }
  | { readonly status: "done"; readonly outcome: PlainOutcome; readonly engine: string };

const NO_FACTS: ReadonlySet<FactId> = new Set();

function TruthIcon({ truth, close }: { truth: Truth; close: boolean }) {
  // An amount within 5% of the line's figure gets neither a tick nor a cross.
  if (close) return <TriangleAlert size={13} className={`${P}-open`} aria-label="close to the line" />;
  if (truth === true) return <Check size={13} className={`${P}-yes`} aria-label="holds" />;
  if (truth === false) return <X size={13} className={`${P}-no`} aria-label="does not hold" />;
  return <CircleHelp size={13} className={`${P}-open`} aria-label="not known yet" />;
}

function RuleDetail(props: { result: RuleResult; unchecked: ReadonlySet<FactId>; onShowLine: (line: number) => void }) {
  const { result, unchecked, onShowLine } = props;
  const { rule, citation } = result;
  return (
    <div className={`${P}-rule-detail`}>
      <ul className={`${P}-trace`}>
        {result.trace.map((item, index) => (
          <li key={index}>
            <TruthIcon truth={item.truth} close={item.close} />
            <span>
              {item.either ? <em>either </em> : null}
              {item.label}: <strong>{item.have}</strong>
              <span className={`${P}-trace-need`}> (rule: {item.need})</span>
              {item.close ? (
                <>
                  {" "}
                  <Badge tone="amber">within {CLOSE_PERCENT}% of the line</Badge>
                </>
              ) : null}
              {item.facts.some((fact) => unchecked.has(fact)) ? (
                <>
                  {" "}
                  <Badge tone="violet">model's reading, not checked</Badge>
                </>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      <div className={`${P}-cite`}>
        <button type="button" className="kit-link mono" onClick={() => onShowLine(rule.line)}>
          Ordinance L{rule.line}
        </button>
        {citation.ok ? (
          <By who="code">line found and holds the figure</By>
        ) : (
          <Badge tone="amber">line check failed</Badge>
        )}
        {citation.ok ? <q>{citation.text}</q> : <span className={`${P}-warn`}>{citation.problem}</span>}
      </div>
    </div>
  );
}

/** The cited line in plain words: being written, kept after its check, or refused twice. */
function PlainBlock({ plain, busy, onExplain }: { plain: PlainView | undefined; busy: boolean; onExplain: () => void }) {
  if (!plain) {
    // While a run is going on, the rewrite for this rule may be next in line: show nothing yet.
    if (busy) return null;
    return (
      <div>
        <button type="button" className="btn btn-sm" onClick={onExplain}>
          Put this rule in plain words
        </button>
      </div>
    );
  }
  if (plain.status === "writing") {
    return (
      <div className={`${P}-plain`}>
        <div className={`${P}-plain-head`}>
          <span>The rule in plain words</span>
          <By who="model">model is writing</By>
        </div>
        <Stream text={plain.draft} live className={`${P}-plain-text`} />
      </div>
    );
  }
  const { outcome } = plain;
  if (outcome.by === "model") {
    return (
      <div className={`${P}-plain`}>
        <div className={`${P}-plain-head`}>
          <span>The rule in plain words</span>
          <By who="model" />
          <By who="code">figures and units compared</By>
        </div>
        <p className={`${P}-plain-text`}>{outcome.text}</p>
        <p className="kit-note">
          The model was asked to restate the ordinance line for any tenant. It is not a finding about you. Code
          compared the numbers and the units of time with the line and ran two word lists over the rewrite. It did
          not check the meaning, so read the line itself, quoted above.
        </p>
        {outcome.firstProblem ? (
          <p className={`${P}-warn`}>The first try was refused and asked for again. {outcome.firstProblem}</p>
        ) : null}
      </div>
    );
  }
  return (
    <div className={`${P}-plain ${P}-plain-refused`}>
      <div className={`${P}-plain-head`}>
        <span>The rule in plain words</span>
        <Badge tone="amber">refused twice</Badge>
      </div>
      <p className={`${P}-warn`}>
        {outcome.problems.at(-1)} So no rewrite is shown here: the ordinance line quoted above is the wording to go by.
      </p>
    </div>
  );
}

export function RuleRow(props: {
  result: RuleResult;
  plain: PlainView | undefined;
  today: string;
  /** A model run is going on: no new call can start. */
  busy: boolean;
  /** The facts that are a label the model chose and nobody confirmed. */
  unchecked?: ReadonlySet<FactId>;
  onExplain: (result: RuleResult) => void;
  onShowLine: (line: number) => void;
}) {
  const { result, plain, today, busy, onExplain, onShowLine } = props;
  const unchecked = props.unchecked ?? NO_FACTS;
  const { rule, outcome } = result;
  // "close" takes the place of a plain yes or no: the row is drawn open, in amber.
  const standing = standingOf(result);
  const head = (
    <>
      <span className={`${P}-rule-id mono`}>{rule.id}</span>
      <span className={`${P}-rule-name`}>{rule.name}</span>
      <span className={`${P}-rule-verdict`}>{result.says}</span>
    </>
  );

  if (standing === "not-met") {
    return (
      <li className={`${P}-rule ${P}-rule-no`}>
        <details>
          <summary className={`${P}-rule-head`}>{head}</summary>
          <RuleDetail result={result} unchecked={unchecked} onShowLine={onShowLine} />
        </details>
      </li>
    );
  }

  return (
    <li className={`${P}-rule ${P}-rule-${standing === "met" ? "met" : "wait"}`}>
      <div className={`${P}-rule-head`}>{head}</div>
      {standing === "close" ? (
        <p className={`${P}-warn`}>
          The amount you gave is within {CLOSE_PERCENT}% of the figure in the ordinance line, so this page gives no yes
          or no here. A rounded number, or pay counted after tax where the line means before tax, is enough to turn
          the comparison round. Check the exact figure and correct it in step 2.
        </p>
      ) : null}
      {outcome === "met" && result.inForceToday !== undefined && rule.season ? (
        <p className="kit-note">
          The line names the days from {formatDayOfYear(rule.season.from)} to {formatDayOfYear(rule.season.to)}. This
          demo's fixed date, {formatDate(today)}, is {result.inForceToday ? "inside" : "outside"} them.
        </p>
      ) : null}
      <RuleDetail result={result} unchecked={unchecked} onShowLine={onShowLine} />
      {outcome === "met" ? <PlainBlock plain={plain} busy={busy} onExplain={() => onExplain(result)} /> : null}
    </li>
  );
}

/* ---------- The letter ---------- */

/** The caution that stands above every draft. */
export function LetterCaution() {
  return (
    <div className={`${P}-caution`} role="note">
      <TriangleAlert size={18} aria-hidden />
      <p>
        <strong>A starting point, not a letter to send as it is.</strong> Check it with a tenant advice service before
        you send anything: a letter can change how a landlord deals with you. This draft is written for an invented
        city and an invented ordinance, and it is dated with this demo's fixed day, not with today's date. It states
        the facts you gave, names the ordinance line it looks at and asks questions. A word filter keeps a list of
        words that claim a right, such as “must”, out of it.
      </p>
    </div>
  );
}

export function LetterView({ letter }: { letter: Letter }) {
  /** The text that was copied, so "Copied" goes away as soon as the letter changes. */
  const [copied, setCopied] = useState<{ text: string; ok: boolean } | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /** Shown and copyable only when both checks pass: the cited lines and the word filter. */
  const shown = letter.check.ok && letter.tone.ok;

  const copy = async () => {
    const text = letter.text;
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      // No clipboard here: the text can still be selected by hand.
    }
    if (alive.current) setCopied({ text, ok });
  };

  return (
    <article className={`${P}-letter`}>
      <header className="kit-row">
        <h3>{letter.title}</h3>
        {!letter.check.ok ? (
          <Badge tone="amber">a cited line failed its check</Badge>
        ) : !letter.tone.ok ? (
          <Badge tone="amber">the word filter stopped this draft</Badge>
        ) : (
          <By who="code">
            {letter.check.supported} of {letter.check.written} cited lines found, each holding the figures or words it
            is cited for
          </By>
        )}
        <button type="button" className={`btn btn-sm ${P}-letter-copy`} onClick={() => void copy()} disabled={!shown}>
          <Copy size={13} aria-hidden /> {copied?.ok && copied.text === letter.text ? "Copied" : "Copy"}
        </button>
      </header>
      {shown ? (
        <>
          <pre className={`${P}-letter-text`} tabIndex={0}>
            {letter.text}
          </pre>
          <p className="kit-note">
            Word filter: none of {CLAIM_WORDS.length} claiming words ({CLAIM_WORDS.slice(0, 4).join(", ")} and the
            like) is in this draft, and it asks {letter.tone.questions}{" "}
            {letter.tone.questions === 1 ? "question" : "questions"}. A word list does not read meaning.
          </p>
        </>
      ) : !letter.check.ok ? (
        <p className={`${P}-warn`}>
          This draft is withheld: it cites line {letter.check.unsupported.join(", ") || "?"}, which none of your
          results names.
        </p>
      ) : (
        <p className={`${P}-warn`}>
          This draft is withheld:{" "}
          {letter.tone.claims.length > 0
            ? `it holds ${letter.tone.claims.map((word) => `"${word}"`).join(", ")}, and a draft here states facts and asks questions.`
            : "it asks no question, and a draft here states facts and asks questions."}
        </p>
      )}
      {copied && !copied.ok ? <p className="kit-note kit-note-warn">Copying is blocked here. Select the text and copy it by hand.</p> : null}
    </article>
  );
}

/* ---------- Audit: the whole rule table and the ordinance ---------- */

export function AuditPanel(props: {
  rules: readonly Rule[];
  results: readonly RuleResult[];
  ordinance: Ordinance;
  /** Other cited lines: the counting of time and the lines the letters lean on. */
  support: ReadonlyMap<number, string>;
  /** The line to bring into view, with a counter so the same line can be shown twice. */
  focus: { line: number; tick: number } | null;
  broken: boolean;
  onBreak: (broken: boolean) => void;
}) {
  const { rules, results, ordinance, support, focus, broken, onBreak } = props;
  const lineRefs = useRef(new Map<number, HTMLLIElement>());

  useEffect(() => {
    if (!focus) return;
    const element = lineRefs.current.get(focus.line);
    if (!element) return;
    element.scrollIntoView({ block: "center" });
    element.focus({ preventScroll: true });
  }, [focus]);

  const citedBy = new Map<number, string[]>();
  for (const rule of rules) citedBy.set(rule.line, [...(citedBy.get(rule.line) ?? []), rule.id]);
  for (const [line, why] of support) citedBy.set(line, [...(citedBy.get(line) ?? []), why]);

  return (
    <div className="kit-stack">
      <p className="kit-note">
        This table is every rule the results rest on. A result is shown only when its line is found in the ordinance text and
        holds every figure the rule states: the figures it compares with and the numbers in its result sentence and
        its letter sentences. That check finds a line and its figures. It does not show that a rule reads its line
        correctly: in a real version that is the work of a legal aid office. For a missing fact, code tries every
        answer at the points where a comparison flips, and asks for the fact only if two answers give two outcomes.
      </p>
      <div className={`${P}-table-wrap`}>
        <table className="kit-table">
          <thead>
            <tr>
              <th>Rule</th>
              <th>Conditions compared</th>
              <th>What the page says when they hold</th>
              <th>Line</th>
              <th>Line check</th>
            </tr>
          </thead>
          <tbody>
            {results.map(({ rule, citation }) => (
              <tr key={rule.id}>
                <td>
                  <span className="mono">{rule.id}</span> {rule.name}
                </td>
                <td>{describeCond(rule.when)}</td>
                <td>{describeSays(rule)}</td>
                <td className="mono">L{rule.line}</td>
                <td>
                  {citation.ok ? (
                    <span className={`${P}-yes`}>
                      line found and holds {citation.needs.map((need) => `"${need}"`).join(", ")}
                    </span>
                  ) : (
                    <span className={`${P}-warn`}>{citation.problem}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <label className={`${P}-break`}>
        <input type="checkbox" checked={broken} onChange={(event) => onBreak(event.target.checked)} />
        <span>
          Test the check: point rule R1 at line 44 instead of line 41.{" "}
          {broken ? "R1 is now withheld, in the table and in the results." : "Its result should be withheld."}
        </span>
      </label>
      <h3 className={`${P}-law-title`}>
        {ordinance.name}{" "}
        <span className="kit-note">an invented text, {ordinance.lines.length} lines, bundled with the page</span>
      </h3>
      <ol className={`${P}-law kit-scroll`}>
        {ordinance.lines.map((text, index) => {
          const line = index + 1;
          const cited = citedBy.get(line);
          return (
            <li
              key={line}
              tabIndex={-1}
              ref={(element) => {
                if (element) lineRefs.current.set(line, element);
                else lineRefs.current.delete(line);
              }}
              className={`${cited ? `${P}-law-cited` : ""} ${focus?.line === line ? `${P}-law-focus` : ""}`}
            >
              <span className={`${P}-law-no mono`}>{line}</span>
              <span className={`${P}-law-text`}>
                {text}
                {cited ? <span className={`${P}-law-tag`}> {cited.join(", ")}</span> : null}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
