/**
 * The pieces of the page. They only draw what logic.ts worked out: no rule lives here.
 */
import { memo, useEffect, useId, useRef, useState, type ChangeEvent } from "react";
import { Check, Download, Eye, EyeOff, FolderOpen, Printer, TriangleAlert, Undo2 } from "lucide-react";
import { Badge, Empty } from "../kit/index.js";
import {
  COPY_BANNER,
  PURPOSES,
  allowedDecisions,
  footLines,
  formatDate,
  formatMoney,
  periodSentence,
  type Decision,
  type Fact,
  type Label,
  type LineView,
  type Merchant,
  type PurposeId,
  type Reconciliation,
  type Redacted,
  type StatementCheck,
  type Verdict,
} from "./logic.js";

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/* ------------------------------------------------------------- the setup */

export function PurposePicker(props: { purposeId: PurposeId; onPurpose: (id: PurposeId) => void }) {
  const purpose = PURPOSES.find((candidate) => candidate.id === props.purposeId) ?? PURPOSES[0]!;
  const reader = purpose.reader.charAt(0).toUpperCase() + purpose.reader.slice(1);
  return (
    <div className="show-only-setup">
      <div className="kit-stack">
        <div className="kit-chips" role="group" aria-label="Who is asking">
          {PURPOSES.map((candidate) => (
            <button
              key={candidate.id}
              type="button"
              className="kit-chip"
              aria-pressed={candidate.id === props.purposeId}
              onClick={() => props.onPurpose(candidate.id)}
            >
              {candidate.name}
            </button>
          ))}
        </div>
        <p className="show-only-needs">
          <strong>{reader}</strong> needs to know: {purpose.needs.charAt(0).toLowerCase() + purpose.needs.slice(1)}
        </p>
        <p className="show-only-legend">
          This purpose puts lines labelled {purpose.show.join(" or ")} on show. Every other line is hidden. The three
          purposes are the only way to put a label on show, so a copy shows income lines, rent lines or both.
        </p>
      </div>
      <div className="kit-stack show-only-tight">
        <span className="show-only-legend">Who this copy is for</span>
        <p className="kit-note">
          A reader who has agreed to take a redacted copy. Ask first: this is a copy you made yourself, not the
          bank&apos;s own document, and a reader can turn it down.
        </p>
        <span className="show-only-legend">What a hidden line leaves in the copy</span>
        <p className="kit-note">
          No description, no date and no amount. A run of hidden lines becomes one marker that says how many lines it
          stands for. No line has a balance after it: the balances on either side of a hidden line would give its
          amount away. The copy prints a period only when the statement states one. A CSV you load states none: its
          earliest and latest dates are dates of lines, and either line can be a hidden one, so its copy prints no
          period.
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------- the original statement */

export type LineFilter = "all" | "shown" | "review";

type RowProps = {
  merchantKey: string;
  date: string;
  description: string;
  cents: number;
  status: LineView["status"];
  label: Label | null;
  by: LineView["by"];
  held: boolean;
  onHide: (key: string) => void;
  onUndo: (key: string) => void;
};

/** One line of the person's own statement. Memoised: a run changes a few rows at a time. */
const OriginalRow = memo(function OriginalRow(props: RowProps) {
  const { status, label, by, held } = props;
  return (
    <tr className={`show-only-line show-only-line-${status}`}>
      <td className="show-only-date mono">{formatDate(props.date, "short")}</td>
      <td>
        <div className="show-only-desc mono">{props.description}</div>
        <div className="show-only-tags">
          {status === "waiting" ? <span className="show-only-quiet">not labelled yet: hidden</span> : null}
          {status === "review" ? <Badge tone="amber">in review: hidden</Badge> : null}
          {label !== null ? (
            <Badge tone={by === "you" ? "accent" : "violet"}>{by === "you" ? `you said ${label}` : label}</Badge>
          ) : null}
          {status === "shown" ? (
            <Badge tone="emerald">
              <Eye size={11} aria-hidden /> on show
            </Badge>
          ) : null}
          {status === "hidden" && !held ? (
            <span className="show-only-quiet">
              <EyeOff size={11} aria-hidden /> hidden
            </span>
          ) : null}
          {held ? <Badge tone="accent">hidden by you</Badge> : null}
          {status === "shown" ? (
            <button
              type="button"
              className="kit-link show-only-rowlink"
              aria-label={`Hide every line from ${props.description}`}
              onClick={() => props.onHide(props.merchantKey)}
            >
              Hide
            </button>
          ) : null}
          {held ? (
            <button
              type="button"
              className="kit-link show-only-rowlink"
              aria-label={`Undo hiding ${props.description}`}
              onClick={() => props.onUndo(props.merchantKey)}
            >
              <Undo2 size={11} aria-hidden /> Undo
            </button>
          ) : null}
        </div>
      </td>
      <td className="num mono show-only-amount">{formatMoney(props.cents, { plus: true })}</td>
    </tr>
  );
});

export function OriginalTable(props: {
  views: readonly LineView[];
  filter: LineFilter;
  onHide: (key: string) => void;
  onUndo: (key: string) => void;
}) {
  const rows =
    props.filter === "all"
      ? props.views
      : props.views.filter((view) => (props.filter === "shown" ? view.status === "shown" : view.status === "review"));
  if (rows.length === 0) {
    return (
      <Empty>
        {props.filter === "shown"
          ? "No line is on show yet. A line appears here once both readings agree on its label, or you set one, and that label is on show."
          : "No line is in review."}
      </Empty>
    );
  }
  return (
    <div className="show-only-scroll show-only-scroll-tall" tabIndex={0} role="region" aria-label="Your statement, line by line">
      <table className="kit-table show-only-original">
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Description and label</th>
            <th scope="col" className="num">
              Amount
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((view) => (
            <OriginalRow
              key={view.line.id}
              merchantKey={view.key}
              date={view.line.date}
              description={view.line.description}
              cents={view.line.cents}
              status={view.status}
              label={view.label}
              by={view.by}
              held={view.held}
              onHide={props.onHide}
              onUndo={props.onUndo}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------ the redacted copy */

/**
 * The redacted copy, as it is shown and as it prints. Everything in it comes from `copy`: the
 * person's statement is not passed in, so nothing of a hidden line can be drawn here.
 */
export function Sheet(props: { copy: Redacted; today: string }) {
  const { copy } = props;
  const period = periodSentence(copy);
  /** How many statement lines the rows so far stand for: a stable key for each row. */
  let position = 0;
  return (
    <div className="show-only-sheet">
      <p className="show-only-banner">{COPY_BANNER}</p>
      <div className="show-only-sheet-head">
        <div className="show-only-sheet-title">
          <strong>Lines from a statement of account</strong>
        </div>
        {copy.holder || copy.account ? <div>{[copy.holder, copy.account].filter(Boolean).join(" · ")}</div> : null}
        {period !== null ? <div>{period}</div> : null}
      </div>
      <div className="show-only-scroll" tabIndex={0} role="region" aria-label="The redacted copy, row by row">
        <table className="show-only-paper">
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Description</th>
              <th scope="col" className="show-only-num">
                Amount
              </th>
            </tr>
          </thead>
          <tbody>
            {copy.rows.map((row) => {
              if (row.kind === "shown") {
                position += 1;
                return (
                  <tr key={`line-${position}`} className="show-only-row-shown">
                    {/* With the year: a copy that prints no period has no other place that says it. */}
                    <td>{formatDate(row.date, "medium")}</td>
                    <td className="show-only-paper-desc">{row.description}</td>
                    <td className="show-only-num">{formatMoney(row.cents, { plus: true })}</td>
                  </tr>
                );
              }
              position += row.count;
              return (
                <tr key={`run-${position}`} className="show-only-row-run">
                  <td colSpan={3}>
                    <div className="show-only-run">
                      {/* A black bar with no text under it: the copy holds nothing of these lines but their number. */}
                      <span className="show-only-bar show-only-bar-run" aria-hidden />
                      <span>{plural(row.count, "line")} hidden</span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="show-only-sheet-foot">
        {footLines(copy, props.today).map((line) => (
          <p key={line.text}>
            {line.lead ? <strong>{line.lead}: </strong> : null}
            {line.text}
          </p>
        ))}
      </div>
    </div>
  );
}

/**
 * The step before export. It lists the lines the copy shows, taken from the copy itself, and the
 * buttons stay off until the person ticks that they have read them.
 */
export function ConfirmExport(props: {
  copy: Redacted;
  /** True when the box is ticked for the copy as it is now. */
  ticked: boolean;
  /** True when export is allowed: the box is ticked for this copy and no labels are coming in. */
  ready: boolean;
  busy: boolean;
  onTick: (ticked: boolean) => void;
  onDownload: () => void;
  onPrint: () => void;
}) {
  const shown = props.copy.rows.flatMap((row) => (row.kind === "shown" ? [row] : []));
  const headingId = useId();
  return (
    <div className="show-only-confirm">
      <h3 id={headingId}>
        {shown.length === 0
          ? "Before you export: this copy shows no line"
          : `Before you export: the ${shown.length === 1 ? "one line" : `${shown.length} lines`} this copy shows`}
      </h3>
      {shown.length > 0 ? (
        <div className="show-only-scroll show-only-confirm-list" tabIndex={0} role="region" aria-labelledby={headingId}>
          <table className="kit-table">
            <tbody>
              {shown.map((row, index) => (
                <tr key={index}>
                  <td className="show-only-date mono">{formatDate(row.date, "medium")}</td>
                  <td className="show-only-desc mono">{row.description}</td>
                  <td className="num mono show-only-amount">{formatMoney(row.cents, { plus: true })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className="kit-note">
        {shown.length > 0
          ? "The reader gets each of these with its date, description and amount. A line is here because both readings agreed on its label and the label fits the direction of the money, or because you set its label yourself. Code cannot know that a label is right, so read every line. \"Hide\" on a line of your statement takes that merchant out of the copy."
          : "Every line is hidden. The reader gets the number of hidden lines and the lines printed under the copy."}
      </p>
      <label className="show-only-tick">
        <input
          type="checkbox"
          checked={props.ticked}
          disabled={props.busy}
          onChange={(event) => props.onTick(event.target.checked)}
        />
        <span>I have read what this copy shows</span>
      </label>
      <div className="kit-row">
        <button type="button" className={`btn btn-sm ${props.ready ? "btn-primary" : ""}`} disabled={!props.ready} onClick={props.onDownload}>
          <Download size={13} aria-hidden /> Download CSV
        </button>
        <button type="button" className="btn btn-sm" disabled={!props.ready} onClick={props.onPrint}>
          <Printer size={13} aria-hidden /> Print
        </button>
        <span className="kit-note" role="status">
          {props.ready
            ? "Ticked for this copy. A change to what it shows clears the tick."
            : props.busy
              ? "Download and Print are off while labels are still coming in."
              : "Download and Print are off until the box is ticked."}
        </span>
      </div>
    </div>
  );
}

/* ------------------------------------- the reconciliation check and the facts */

export function CheckBlock(props: { check: Reconciliation; statementCheck: StatementCheck; statedBalances: boolean }) {
  const { check, statementCheck } = props;
  return (
    <div className="kit-stack">
      <dl className="show-only-sums">
        {check.printed ? (
          <div>
            <dt>Opening balance</dt>
            <dd className="mono">{formatMoney(check.opening)}</dd>
          </div>
        ) : null}
        <div>
          <dt>{plural(check.shownCount, "line")} on show</dt>
          <dd className="mono">{formatMoney(check.shownSum, { plus: true })}</dd>
        </div>
        <div>
          <dt>{plural(check.hiddenCount, "hidden line")}</dt>
          <dd className="mono">{check.printed ? formatMoney(check.hiddenSum, { plus: true }) : "not given"}</dd>
        </div>
        {check.printed ? (
          <>
            <div className="show-only-sums-total">
              <dt>Together</dt>
              <dd className="mono">{formatMoney(check.computed)}</dd>
            </div>
            <div>
              <dt>Closing balance of the file</dt>
              <dd className="mono">{formatMoney(check.closing)}</dd>
            </div>
          </>
        ) : null}
      </dl>
      {check.printed && check.ok ? (
        <p className="show-only-verdict show-only-verdict-ok" role="status">
          <Check size={16} aria-hidden /> The copy adds up to the totals of the file.
        </p>
      ) : check.printed || check.problem !== undefined ? (
        <p className="show-only-verdict show-only-verdict-bad" role="status">
          <TriangleAlert size={16} aria-hidden /> The copy does not add up. {check.problem}
        </p>
      ) : (
        <p className="show-only-verdict show-only-verdict-bad" role="status">
          <TriangleAlert size={16} aria-hidden /> No reconciliation check on this copy. One line is hidden: a hidden
          total would be that line&apos;s amount, and the two balances would let a reader work it out. The copy leaves
          all three out.
        </p>
      )}
      {!statementCheck.ok ? (
        <p className="kit-note kit-note-warn">
          The file&apos;s own balance column does not add up: on {formatDate(statementCheck.line.date)} the balance
          should be {formatMoney(statementCheck.expected)}, and the file says {formatMoney(statementCheck.line.balance)}.
          The copy carries no balance after a line, so its own check catches this only when the closing balance does
          not fit either.
        </p>
      ) : null}
      {check.printed ? (
        <p className="kit-note">
          Code re-adds the copy from what the copy itself says: the opening balance, plus each shown amount, plus the
          hidden total must be the closing balance, and the markers must stand for every hidden line. A reader can
          re-add the shown amounts with a calculator. The hidden total is one figure for all hidden lines together,
          and the reader has to take it from you.{" "}
          {props.statedBalances
            ? "The balances are the file's own column, and code re-added that column too."
            : "This file had no balance column, so the closing balance is counted from the opening balance you gave: the check then only repeats that adding."}{" "}
          The check shows that the copy adds up to the totals of the file you loaded. It does not show that the file
          came from a bank.
        </p>
      ) : (
        <p className="kit-note">
          A copy with no hidden line, or with two or more, carries its totals and the reconciliation check. The reader
          of this copy still gets each shown line with its amount, and the number of hidden lines.
        </p>
      )}
    </div>
  );
}

export function FactTiles(props: { facts: readonly Fact[]; complete: boolean; started: boolean }) {
  return (
    <div className="show-only-facts">
      {props.facts.map((fact) => (
        <div key={fact.id} className={`show-only-fact show-only-fact-${fact.tone}`}>
          <span className="show-only-fact-label">{fact.label}</span>
          <span className="show-only-fact-value mono">{fact.value}</span>
          <span className="show-only-fact-basis">
            {fact.fromLabels && !props.started ? "Needs labels: run the labelling first." : fact.basis}
          </span>
          <span className="show-only-fact-tags">
            <Badge tone="emerald">code computed</Badge>
            {fact.fromLabels ? (
              <>
                {/* A label the person set is said at once, also while labels are still coming in. */}
                {fact.byHand ? (
                  <Badge tone="accent">includes a label you set</Badge>
                ) : props.complete ? (
                  <Badge tone="violet">from checked labels</Badge>
                ) : null}
                {props.started && !props.complete ? <Badge tone="amber">so far</Badge> : null}
              </>
            ) : (
              <Badge tone="quiet">from dates alone</Badge>
            )}
          </span>
        </div>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------- the review tray */

/** What the model wrote for one reading: one reply, or two when it was asked again. */
function Replies({ name, replies }: { name: string; replies: readonly string[] }) {
  return (
    <span>
      {name}:{" "}
      {replies.length === 0
        ? "no reply"
        : replies.map((reply, index) => (
            <span key={index}>
              {index > 0 ? ", then asked again: " : null}
              <q className="show-only-model">{reply.trim() || "(empty)"}</q>
            </span>
          ))}
    </span>
  );
}

const REASON: Record<string, string> = {
  disagree: "Readings disagree",
  "off-list": "No single label named",
  other: "No label fits",
  sign: "Label against the money",
  long: "Too long to read whole",
};

export function ReviewTray(props: {
  items: ReadonlyArray<{ merchant: Merchant; verdict: Verdict }>;
  decisions: Readonly<Record<string, Decision>>;
  /** The merchants the person holds back from the copy. */
  held: ReadonlySet<string>;
  showing: ReadonlySet<Label>;
  started: boolean;
  complete: boolean;
  onDecide: (key: string, decision: Decision | null) => void;
}) {
  if (props.items.length === 0) {
    return (
      <Empty>
        {props.complete
          ? "No merchant is in review."
          : props.started
            ? "No merchant is in review so far."
            : "A merchant lands here when code will not use the model's label: the two readings disagree, a reply does not name one label of the list, both say \"other\", the label does not fit the direction of the money, or the description is too long to show the model whole. Its lines stay hidden until you decide."}
      </Empty>
    );
  }
  return (
    <ul className="show-only-tray show-only-scroll">
      {props.items.map(({ merchant, verdict }) => {
        if (verdict.state !== "review") return null;
        const decision = props.decisions[merchant.key];
        const heldBack = props.held.has(merchant.key);
        const asked = verdict.a.replies.length + verdict.b.replies.length > 0;
        return (
          <li key={merchant.key}>
            <div className="show-only-tray-head">
              <strong className="mono">{merchant.description}</strong>
              <Badge tone="amber">{REASON[verdict.reason] ?? "In review"}</Badge>
            </div>
            <div className="show-only-quiet">
              {plural(merchant.lineIds.length, "line")}, money {merchant.direction}, {formatMoney(merchant.net, { plus: true })} in
              all
            </div>
            <div className="show-only-tray-why">{verdict.why}</div>
            {asked ? (
              <div className="show-only-readings">
                <Replies name="Reading 1" replies={verdict.a.replies} />
                <Replies name="Reading 2" replies={verdict.b.replies} />
              </div>
            ) : null}
            <label className="show-only-decide">
              <span>Your call</span>
              <select
                className="kit-input"
                value={decision ?? ""}
                onChange={(event: ChangeEvent<HTMLSelectElement>) =>
                  props.onDecide(merchant.key, event.target.value === "" ? null : (event.target.value as Label))
                }
              >
                <option value="">Keep hidden</option>
                {allowedDecisions(merchant.direction).map((label) => (
                  <option key={label} value={label}>
                    It is {label}
                  </option>
                ))}
              </select>
            </label>
            {decision !== undefined ? (
              <div className="show-only-quiet">
                {heldBack
                  ? `You said ${decision}, and you hid this merchant yourself: the lines stay out of the copy.`
                  : props.showing.has(decision)
                    ? `You said ${decision}, and ${decision} is on show: these lines are now in the copy.`
                    : `You said ${decision}. That label is not on show for this reader, so the lines stay hidden.`}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/* ------------------------------------------------------ your own statement */

export function OwnStatement(props: {
  example: string;
  /** True while the page shows a statement the visitor loaded. */
  own: boolean;
  busy: boolean;
  problem: string | null;
  notes: readonly string[];
  onLoad: (text: string, openingText: string) => void;
  onSample: () => void;
}) {
  const [text, setText] = useState("");
  const [opening, setOpening] = useState("");
  const [fileNote, setFileNote] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const areaId = useId();
  /** False once the page has gone: a file that finishes reading after that is dropped. */
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const pickFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 1_000_000) {
      setFileNote("That file is larger than 1 MB. This demo reads a few months of lines.");
      return;
    }
    try {
      const content = await file.text();
      if (!here.current) return;
      setText(content);
      setFileNote(`Read ${file.name} in this page.`);
    } catch {
      if (here.current) setFileNote("The file could not be read.");
    }
  };

  return (
    <div className="kit-stack">
      <p className="kit-note">
        Paste a CSV export from your bank, or choose the file: a header row, then a date, a description and an amount on
        each row (or money in and money out), with or without a balance. The text is read by code in this page. With the
        scripted demo, hand-written rules label it by everyday words in the description; with a model loaded, the model
        does. A model in this tab keeps the text in the page. With the &quot;Your own server&quot; engine, each
        description is sent to that server to be labelled.
      </p>
      <label className="kit-field" htmlFor={areaId}>
        Statement as CSV
        <textarea
          id={areaId}
          className="kit-textarea mono show-only-area"
          value={text}
          spellCheck={false}
          placeholder="Paste the CSV text here"
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      <div className="kit-row">
        <button type="button" className="btn btn-sm" onClick={() => fileRef.current?.click()}>
          {/* A folder, not an upload arrow: the file is read in the page and goes nowhere. */}
          <FolderOpen size={13} aria-hidden /> Choose a CSV file
        </button>
        <input ref={fileRef} type="file" accept=".csv,.txt,text/csv,text/plain" className="sr-only" tabIndex={-1} aria-hidden onChange={pickFile} />
        <button type="button" className="kit-link" onClick={() => setText(props.example)}>
          Fill in a small example
        </button>
        <label className="show-only-opening">
          <span>Opening balance, if the file has no balance column</span>
          <input
            className="kit-input mono"
            inputMode="decimal"
            value={opening}
            placeholder="0.00"
            onChange={(event) => setOpening(event.target.value)}
          />
        </label>
      </div>
      {fileNote ? <p className="kit-note">{fileNote}</p> : null}
      <div className="kit-row">
        <button
          type="button"
          className="btn btn-primary"
          disabled={props.busy || text.trim() === ""}
          onClick={() => props.onLoad(text, opening)}
        >
          Load this statement
        </button>
        {props.own ? (
          <button type="button" className="btn" disabled={props.busy} onClick={props.onSample}>
            Back to Dana&apos;s statement
          </button>
        ) : null}
        <span className="kit-note">Excel files are not read here: save the sheet as CSV first.</span>
      </div>
      {props.problem ? (
        <p className="show-only-verdict show-only-verdict-bad" role="alert">
          <TriangleAlert size={16} aria-hidden /> {props.problem}
        </p>
      ) : null}
      {props.notes.length > 0 ? (
        <ul className="show-only-notes">
          {props.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
