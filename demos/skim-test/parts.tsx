/**
 * Skim Test: the page's pieces. Each one only shows what logic.ts decided: the notice, the
 * survival grid, one opened cell, and the model's attempts at the top lines.
 */
import { useMemo } from "react";
import { Check, Minus, X } from "lucide-react";
import { Badge, By } from "../kit/index.js";
import type { BadgeTone, Engine } from "../kit/index.js";
import {
  BLANK_TEXT,
  CONDITIONS,
  cellOf,
  controlAsks,
  paragraphsOf,
  runCost,
  type Ask,
  type CellState,
  type ConditionId,
  type Fact,
  type Grid,
  type Notice,
  type Plan,
  type Reading,
} from "./logic.js";
import type { RewriteAttempt } from "./run.js";

/**
 * One run of the tests: the notice and facts as they were, the plan, and the readings so far.
 * `reader` is the engine that did the reading, so that each grid can say who read it.
 */
export type Run = {
  notice: Notice;
  facts: Fact[];
  plan: Plan;
  readings: Reading[];
  done: boolean;
  reader?: Engine["kind"];
};
export type Side = "before" | "after";
/** The cell the visitor opened. */
export type Pick = { side: Side; factId: string; condition: ConditionId };

export const STATE_WORD: Record<CellState, string> = {
  pass: "landed",
  miss: "not found",
  wrong: "wrong answer",
  guess: "guess caught",
  unclear: "no clear answer",
  pending: "not read yet",
};

const STATE_TONE: Record<CellState, BadgeTone> = {
  pass: "emerald",
  miss: "rose",
  wrong: "rose",
  guess: "amber",
  unclear: "amber",
  pending: "quiet",
};

/**
 * Who did the reading, in plain words. The scripted engine is a keyword matcher, not a model.
 * `again` is for a second grid next to one that has just said the same at length: the keyword
 * matcher is named again, in fewer words. A model is always named in full, since the visitor may
 * have loaded another one between the two runs.
 */
export function readerLine(reader: Engine["kind"], again = false): string {
  if (again && reader === "scripted") return "Read by the same keyword matcher, not by a model.";
  switch (reader) {
    case "scripted":
      return "Read by a keyword matcher standing in for a small model. No model was loaded, so these marks show how the test works, not how a model reads this notice.";
    case "server":
      return "Read by the model on your own server: each cut-down text and its question were sent to that server.";
    default:
      return "Read by the model loaded in this browser tab.";
  }
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * What the readings so far cost, from the numbers the run itself kept. "Calls to the reader", not
 * "model calls": with no model loaded the reader is a keyword matcher.
 */
export function costLine(readings: readonly Reading[]): string {
  const cost = runCost(readings);
  const head = `${plural(cost.readings, "reading", "readings")} took ${plural(cost.calls, "call", "calls")} to the reader`;
  const why: string[] = [];
  if (cost.askedAgain > 0) {
    why.push(`${plural(cost.askedAgain, "first reply was", "first replies were")} refused and asked for once more`);
  }
  if (cost.reused > 0) {
    why.push(
      `${plural(cost.reused, "reading", "readings")} repeated a question already put to the same text and took no new call`,
    );
  }
  return `${head}${why.length > 0 ? `: ${why.join("; ")}` : ""}.`;
}

function list(numbers: readonly number[]): string {
  if (numbers.length <= 1) return numbers.join("");
  return `${numbers.slice(0, -1).join(", ")} and ${numbers[numbers.length - 1]}`;
}

function Inline({ text }: { text: string }) {
  const parts = text.split(/\*\*(.+?)\*\*/g);
  return <>{parts.map((part, at) => (at % 2 === 1 ? <strong key={at}>{part}</strong> : <span key={at}>{part}</span>))}</>;
}

/** The notice as its readers get it: subject, numbered paragraphs, headings and bold shown. */
export function NoticeView(props: { notice: Notice; label: string; marks?: ReadonlyMap<string, "model" | "code"> }) {
  const { notice, marks } = props;
  const paragraphs = useMemo(() => paragraphsOf(notice.body), [notice.body]);
  return (
    <div className="skim-test-paper" tabIndex={0} role="group" aria-label={props.label}>
      <p className="skim-test-subject">
        <span className="skim-test-label">Subject</span> {notice.subject || "(none)"}
      </p>
      {paragraphs.length === 0 ? <p className="kit-note">The notice is empty.</p> : null}
      <ol className="skim-test-paragraphs">
        {paragraphs.map((paragraph) => {
          const mark = marks?.get(paragraph.plain);
          return (
            <li key={paragraph.index} className={mark ? `skim-test-mark-${mark}` : undefined}>
              <span className="skim-test-pnum mono" aria-label={`Paragraph ${paragraph.index}`}>
                {paragraph.index}
              </span>
              <p>
                {paragraph.raw.split("\n").map((line, at) => {
                  const heading = /^[ \t]{0,3}#{1,6}[ \t]+(.+)$/.exec(line);
                  return (
                    <span key={at} className={heading ? "skim-test-heading" : undefined}>
                      {at > 0 ? <br /> : null}
                      <Inline text={heading?.[1] ?? line} />
                    </span>
                  );
                })}
              </p>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function CellIcon({ state }: { state: CellState }) {
  switch (state) {
    case "pass":
      return <Check size={15} aria-hidden />;
    case "wrong":
      return <X size={15} aria-hidden />;
    case "miss":
      return <Minus size={15} aria-hidden />;
    case "guess":
      return (
        <span className="skim-test-guess-mark" aria-hidden>
          ?
        </span>
      );
    case "unclear":
      return (
        <span className="skim-test-guess-mark" aria-hidden>
          …
        </span>
      );
    default:
      return <span className="skim-test-dot" aria-hidden />;
  }
}

export function GridCard(props: {
  title: string;
  side: Side;
  run: Run;
  grid: Grid;
  live: boolean;
  pick: Pick | null;
  onPick: (pick: Pick) => void;
  /** True when the grid beside this one was read by the same kind of reader and already says so. */
  sameReader?: boolean;
}) {
  const { run, grid, side } = props;
  const read = run.readings.length;
  return (
    <section className="skim-test-card" aria-label={props.title}>
      <header className="skim-test-card-head">
        <h3>{props.title}</h3>
        {grid.complete ? (
          <span className="skim-test-score">
            <strong className="mono">{grid.percent}%</strong>
            <span className="kit-note">
              {grid.passed} of {grid.total} cells landed
            </span>
          </span>
        ) : (
          <span className="kit-note">
            {props.live ? `Reading ${read} of ${run.plan.asks.length}…` : `Stopped after ${read} of ${run.plan.asks.length} readings`}
          </span>
        )}
      </header>
      <table className="skim-test-grid">
        <thead>
          <tr>
            <th scope="col" className="skim-test-corner">
              Reader
            </th>
            {run.facts.map((fact, at) => (
              <th scope="col" key={fact.id} title={fact.question}>
                <span className="sr-only">Fact </span>
                <span className="skim-test-num mono">{at + 1}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {CONDITIONS.map((condition) => (
            <tr key={condition.id}>
              <th scope="row" title={condition.how}>
                {condition.name}
              </th>
              {run.facts.map((fact, at) => {
                const cell = cellOf(grid, fact.id, condition.id);
                const state = cell?.state ?? "pending";
                const picked =
                  props.pick?.side === side && props.pick.factId === fact.id && props.pick.condition === condition.id;
                return (
                  <td key={fact.id}>
                    <button
                      type="button"
                      className={`skim-test-cell skim-test-cell-${state}`}
                      aria-pressed={picked}
                      aria-label={`${condition.name}, fact ${at + 1}: ${STATE_WORD[state]}. Show what this reader saw.`}
                      disabled={state === "pending"}
                      onClick={() => props.onPick({ side, factId: fact.id, condition: condition.id })}
                    >
                      <CellIcon state={state} />
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Landed</th>
            {run.facts.map((fact) => {
              const cells = grid.cells.filter((cell) => cell.factId === fact.id);
              return (
                <td key={fact.id} className="mono">
                  {grid.complete ? `${cells.filter((cell) => cell.state === "pass").length}/${cells.length}` : "·"}
                </td>
              );
            })}
          </tr>
        </tfoot>
      </table>
      {grid.blind.map((factId) => (
        <p className="skim-test-refused" key={factId}>
          Fact {run.facts.findIndex((fact) => fact.id === factId) + 1}: this reader gives the author's answers on a blank
          text too. It is guessing from the questions, so none of its readings of this fact count.
        </p>
      ))}
      {read > 0 ? (
        <p className="kit-note">
          {costLine(run.readings)}
          {run.reader ? ` ${readerLine(run.reader, props.sameReader === true)}` : ""}
        </p>
      ) : null}
    </section>
  );
}

/** The control of a yes or no fact: what the reader answered when it was shown a text that says nothing. */
function Control({ asks, readings, blind }: { asks: readonly Ask[]; readings: ReadonlyMap<string, Reading>; blind: boolean }) {
  const replies = asks.map((ask) => readings.get(ask.id)?.replies.at(-1));
  if (asks.length === 0 || replies.some((reply) => reply === undefined)) return null;
  return (
    <div className="skim-test-seen-block">
      <div className="skim-test-label">Control: the same {asks.length > 1 ? "questions" : "question"} on a blank text</div>
      <p className={blind ? "skim-test-refused" : "kit-note"}>
        Shown only “{BLANK_TEXT}”, the reader answered{" "}
        {replies.map((reply, at) => (
          <span key={at}>
            {at > 0 ? " and " : ""}
            <q>{reply || "(nothing)"}</q>
          </span>
        ))}
        .{" "}
        {blind
          ? "Those are the author's answers, with nothing to read: the reader is guessing from the questions, so code counts none of its readings of this fact. Ask something a reader could not guess."
          : "It did not get the author's answers out of nothing, so what it finds in the notice can count."}
      </p>
    </div>
  );
}

function ReadingRows({ asks, readings }: { asks: readonly Ask[]; readings: ReadonlyMap<string, Reading> }) {
  return (
    <ul className="skim-test-readings">
      {asks.map((ask) => {
        const reading = readings.get(ask.id);
        if (!reading) return null;
        const right = reading.verdict.status === "right";
        return (
          <li key={ask.id}>
            <div className="skim-test-asked">
              <span className="skim-test-label">Asked</span> {ask.question}
              {ask.phrasing === "opposite" ? <Badge tone="quiet">opposite phrasing</Badge> : null}
            </div>
            {reading.replies.map((reply, at) => (
              <div className="skim-test-reply" key={at}>
                <By who="model">reader answered</By> <q>{reply || "(nothing)"}</q>
                {at < reading.replies.length - 1 ? (
                  <Badge tone="amber">
                    {ask.yesNo ? "refused: not a plain yes or no, asked again" : "refused: not a short answer, asked again"}
                  </Badge>
                ) : null}
              </div>
            ))}
            <div className={right ? "skim-test-verdict-right" : "skim-test-verdict-miss"}>
              <By who="code">
                {right ? "code: landed" : reading.verdict.status === "invalid" ? "code: no clear answer" : "code: missed"}
              </By>{" "}
              {reading.verdict.why}
              {right || reading.verdict.why.includes("author's answer") ? null : (
                <>
                  {" "}
                  The author's answer: <strong>{ask.expected}</strong>.
                </>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** One cell, opened: what that reader saw, what was asked, what it answered, what code decided. */
export function Detail({ run, grid, pick, title }: { run: Run; grid: Grid; pick: Pick; title: string }) {
  const cell = cellOf(grid, pick.factId, pick.condition);
  const factAt = run.facts.findIndex((fact) => fact.id === pick.factId);
  const fact = run.facts[factAt];
  const condition = CONDITIONS.find((entry) => entry.id === pick.condition);
  const readings = useMemo(() => new Map(run.readings.map((reading) => [reading.askId, reading])), [run.readings]);
  if (!cell || !fact || !condition) return null;

  const groups = new Map<number, Ask[]>();
  for (const ask of cell.asks) groups.set(ask.paragraph ?? 0, [...(groups.get(ask.paragraph ?? 0) ?? []), ask]);
  const telling: Array<[number, Ask[]]> = [];
  const silent: number[] = [];
  for (const [paragraph, asks] of groups) {
    const allSilent =
      pick.condition === "alone" &&
      groups.size > 2 &&
      asks.every((ask) => readings.get(ask.id)?.verdict.status === "not-stated");
    if (allSilent) silent.push(paragraph);
    else telling.push([paragraph, asks]);
  }
  const yesNo = run.plan.kinds[fact.id] === "yesno";
  const skipped =
    pick.condition === "alone" && !yesNo
      ? run.plan.paragraphs.map((p) => p.index).filter((index) => !run.plan.homes[fact.id]?.includes(index))
      : [];

  return (
    <section className="skim-test-detail" aria-live="polite">
      <header className="skim-test-detail-head">
        <Badge tone={STATE_TONE[cell.state]}>{STATE_WORD[cell.state]}</Badge>
        <h3>
          {condition.name} · fact {factAt + 1}
        </h3>
        <span className="kit-note">{title}</span>
      </header>
      <p className="kit-note">{condition.how}</p>
      <p className="skim-test-must">
        <span className="skim-test-label">Must land</span> {fact.question} <strong>{fact.answer}</strong>
      </p>
      <p className={cell.state === "pass" ? "skim-test-verdict-right" : "skim-test-verdict-miss"}>
        <By who="code">code decided</By> {cell.reason}
      </p>
      {cell.asks.length === 0 && pick.condition !== "alone" ? (
        <p className="kit-note">Nothing was shown to this reader, so nothing was asked.</p>
      ) : null}
      {telling.map(([paragraph, asks]) => (
        <div className="skim-test-seen-block" key={paragraph}>
          <div className="skim-test-label">
            {paragraph > 0 ? `What the reader saw: paragraph ${paragraph}, alone` : "What this reader saw"}
          </div>
          <pre className="skim-test-seen">{asks[0]?.snippet}</pre>
          <ReadingRows asks={asks} readings={readings} />
        </div>
      ))}
      {silent.length > 0 ? (
        <p className="kit-note">
          Paragraph{silent.length > 1 ? "s" : ""} {list(silent)}, each read alone: “not stated”
          {yesNo ? " to both phrasings" : ""}.
        </p>
      ) : null}
      {yesNo ? <Control asks={controlAsks(run.plan, fact.id)} readings={readings} blind={grid.blind.includes(fact.id)} /> : null}
      {skipped.length > 0 ? (
        <p className="kit-note">
          Not read alone: paragraph{skipped.length > 1 ? "s" : ""} {list(skipped)}. Code did not find the author's answer
          in {skipped.length > 1 ? "them" : "it"}, so {skipped.length > 1 ? "they were" : "it was"} skipped.
        </p>
      ) : null}
    </section>
  );
}

export function Attempts({ attempts }: { attempts: readonly RewriteAttempt[] }) {
  if (attempts.length === 0) return null;
  return (
    <ol className="skim-test-attempts">
      {attempts.map((attempt, at) => (
        <li key={at}>
          <div className="skim-test-label">
            <By who="model">model wrote</By> reply {at + 1}
          </div>
          <pre className="skim-test-lines">{attempt.reply || "(nothing)"}</pre>
          {attempt.ok ? (
            <div className="skim-test-verdict-right">
              <By who="code">code accepted</By> Every answer is in a line, in the order asked, and each line uses a word
              of a question it answers (a question with no telling word of its own, such as “What is it?”, is let
              through). No line holds a date, time or number other than its own answer and those in the subject or the
              questions, or a capitalised word inside the sentence that is in neither the notice nor the facts. A line has
              a negating word (“not”, “no”, “never” and the like) only if its question or answer has one, and then it
              must have one. These are word filters: code does not judge the rest of a line's wording.
            </div>
          ) : (
            <div className="skim-test-refused">
              <Badge tone="amber">code refused</Badge> {attempt.problem} {at === 0 ? "Asked once more." : "The original is kept."}
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}
