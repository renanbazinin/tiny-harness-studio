/** The Paper Trail's pieces: the header numbers, a timeline row with its source lines, the lists, the print sheet. */
import { useId, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Badge, By, Panel } from "../kit/index.js";
import {
  PARAPHRASE_NOTE,
  SKIP_WORDS,
  SLOW_DAYS,
  allowedLabels,
  citeOf,
  contextLines,
  countedEntries,
  countingRules,
  coverageNote,
  dateOrderNote,
  formatClock,
  formatDay,
  formatSpan,
  plural,
  sidesNote,
  wordingCredit,
  type Dispute,
  type Entry,
  type EntryItem,
  type Guards,
  type Item,
  type Parsed,
  type Plan,
  type Seal,
  type Stamp,
  type Stats,
  type Timeline,
  type Writer,
} from "./logic.js";

export type WordingMode = "neutral" | "original";

const sideName = (dispute: Dispute, side: Item["side"]) => (side === "me" ? dispute.me : dispute.them);

// ---------- The header: numbers counted by code from the labels ----------

/** One number of the header. It is a button: pressed, the timeline shows the entries it counted. */
function Count(props: {
  id: string;
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  /** How many entries stand behind the number. With none there is nothing to show. */
  size: number;
  active: string | null;
  onPick: (id: string | null) => void;
}) {
  const pressed = props.active === props.id;
  return (
    <button
      type="button"
      className="kit-stat paper-trail-count"
      aria-pressed={pressed}
      disabled={props.size === 0}
      title={props.size ? `Show the ${plural(props.size, "entry", "entries")} behind this number` : undefined}
      onClick={() => props.onPick(pressed ? null : props.id)}
    >
      <span className="kit-stat-label">{props.label}</span>
      <span className="kit-stat-value">{props.value}</span>
      {props.hint ? <span className="kit-stat-hint">{props.hint}</span> : null}
    </button>
  );
}

/** What a pressed number shows, in words, for the line above the timeline. */
export function countWords(id: string, dispute: Dispute): string {
  if (id.startsWith("label:")) return `the entries labelled “${id.slice(6)}”`;
  if (id.startsWith("role:")) {
    const count = dispute.counts.find((candidate) => `role:${candidate.role}` === id);
    return `the entries counted under “${count?.label ?? id.slice(5)}”`;
  }
  if (id === "longest") return `the ${dispute.reportWord} that opened the longest silence, and any sent while it lasted`;
  if (id === "answered") return `each ${dispute.reportWord} whose wait for a reply goes into the median`;
  if (id === "slow") return `each ${dispute.reportWord} with no reply within ${SLOW_DAYS} days`;
  if (id === "first") return `the first ${dispute.reportWord}`;
  return "the entries behind that number";
}

export function StatsHeader(props: {
  dispute: Dispute;
  stats: Stats;
  entries: readonly Entry[];
  diary: boolean;
  /** The number that filters the timeline now, if one does. */
  active: string | null;
  onPick: (id: string | null) => void;
}) {
  const { dispute, stats, entries, diary, active, onPick } = props;
  const reports = stats.counts.report;
  const longest = stats.longest;
  const answered = stats.waits.filter((wait) => !wait.open).length;
  const sizeOf = (id: string) => countedEntries(id, entries, stats).length;
  return (
    <div className="kit-stack">
      <div className="kit-stats" role="group" aria-label="Numbers counted from the labels. Press one to see its entries.">
        {dispute.counts.map((count) => (
          <Count
            key={count.role}
            id={`role:${count.role}`}
            label={count.label}
            value={stats.counts[count.role]}
            hint={`labelled ${dispute.labels
              .filter((label) => label.role === count.role)
              .map((label) => `“${label.name}”`)
              .join(" or ")}`}
            size={sizeOf(`role:${count.role}`)}
            active={active}
            onPick={onPick}
          />
        ))}
        <Count
          id="longest"
          label={`Longest silence ${dispute.afterReport}`}
          value={longest ? plural(longest.days, "day") : "–"}
          hint={
            longest
              ? `${formatDay(longest.from.at)} to ${longest.open ? "today, still open" : formatDay(stampOfMinutes(longest.repliedAt ?? 0))}`
              : `no ${dispute.reportWord} yet`
          }
          size={sizeOf("longest")}
          active={active}
          onPick={onPick}
        />
        <Count
          id="answered"
          label="Median time to a reply"
          value={stats.medianReplyMinutes === null ? "–" : formatSpan(stats.medianReplyMinutes)}
          hint={answered ? `over ${plural(answered, "answered wait")}` : "nothing answered yet"}
          size={sizeOf("answered")}
          active={active}
          onPick={onPick}
        />
        <Count
          id="slow"
          label={`No reply within ${SLOW_DAYS} days`}
          value={stats.slow}
          hint={`of ${plural(reports, dispute.reportWord)}`}
          size={sizeOf("slow")}
          active={active}
          onPick={onPick}
        />
        <Count
          id="first"
          label={`Since the first ${dispute.reportWord}`}
          value={stats.daysSinceFirst === null ? "–" : plural(stats.daysSinceFirst, "day")}
          hint={stats.firstReport ? `first on ${formatDay(stats.firstReport.at)}` : undefined}
          size={sizeOf("first")}
          active={active}
          onPick={onPick}
        />
      </div>
      <p className="kit-note">
        <By who="code">counted by code</By> from the labels and the file's dates and times. The labels come from the model, or
        from you where you set one, so one wrong label changes these numbers: press a number to see the entries it counted.{" "}
        {countingRules(dispute, diary ? "diary" : "chat")}
      </p>
    </div>
  );
}

/** A minute count back into a day, for showing when a reply came. */
export function stampOfMinutes(minutes: number): Stamp {
  const date = new Date(Math.floor(minutes / 1440) * 86_400_000);
  const rest = ((minutes % 1440) + 1440) % 1440;
  return { y: date.getUTCFullYear(), mo: date.getUTCMonth() + 1, d: date.getUTCDate(), h: Math.floor(rest / 60), mi: rest % 60 };
}

// ---------- A label picker, for the person's own call ----------

export function LabelSelect(props: {
  value: string;
  options: readonly string[];
  placeholder?: string;
  label: string;
  onChange: (label: string) => void;
}) {
  return (
    <label className="kit-field paper-trail-relabel">
      {props.label}
      <select
        className="kit-input"
        value={props.placeholder ? "" : props.value}
        onChange={(event) => {
          if (event.target.value) props.onChange(event.target.value);
        }}
      >
        {props.placeholder ? <option value="">{props.placeholder}</option> : null}
        {props.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  );
}

// ---------- One row of the timeline ----------

function SourceLines({ parsed, item }: { parsed: Parsed; item: Pick<Item, "line" | "lastLine"> }) {
  return (
    <ol className="paper-trail-lines" aria-label="The original lines, in context">
      {contextLines(parsed, item).map((row) => (
        <li key={row.line} className={row.cited ? "paper-trail-line paper-trail-line-cited" : "paper-trail-line"}>
          <span className="paper-trail-line-no mono">{row.line}</span>
          <span className="paper-trail-line-text mono">{row.text || " "}</span>
        </li>
      ))}
    </ol>
  );
}

function HowLabel({ item, dispute, parsed }: { item: Item; dispute: Dispute; parsed: Parsed }) {
  const count = allowedLabels(dispute, item.side, parsed.format).length;
  const whose = parsed.format === "chat" ? `a ${sideName(dispute, item.side).toLowerCase()}'s message` : "a diary entry";
  const first = item.labelReplies[0] ?? "";
  if (item.labelBy === "you") {
    return (
      <p>
        <Badge tone="quiet">you set</Badge> You chose “{item.label}”.
        {first ? ` The model had answered “${first}”.` : ""}
      </p>
    );
  }
  if (item.labelReplies.length > 1) {
    return (
      <p>
        <Badge tone="amber">asked twice</Badge> The model first answered “{first}”, which is none of the {count} labels {whose}{" "}
        can have. Asked again with the list, it picked “{item.label}”.
      </p>
    );
  }
  return (
    <p>
      <By who="model">model picked</By> “{item.label}”, one of the {count} labels {whose} can have.
    </p>
  );
}

function HowSentence({ item }: { item: Item }) {
  const wording = item.wording;
  if (!wording) return null;
  const refused = wording.attempts.filter((attempt) => attempt.problem);
  return (
    <div className="kit-stack paper-trail-how">
      {refused.map((attempt, index) => (
        <p key={index} className="paper-trail-refused">
          <Badge tone="amber">code refused</Badge> “{attempt.text}” {attempt.problem}
        </p>
      ))}
      {wording.kind === "neutral" ? (
        <p>
          <By who="model">model wrote</By> “{wording.text}”{" "}
          <By who="code">
            {wording.confirmed.length ? `${wording.confirmed.join(", ")} found in the message` : "no numbers or dates to confirm"}
          </By>{" "}
          It starts with the writer's role, has no “I”, “we” or “you” in it, none of the listed judging words and no word
          with a capital letter that the message lacks, and at least half of its main words are the message's own. Code
          cannot check what it means: compare it with the lines above.
          {wording.trimmed ? " The model wrote more than one sentence; code kept the first." : ""}
        </p>
      ) : (
        <p>
          <Badge tone="amber">original quoted</Badge>{" "}
          {wording.attempts.length
            ? "Two sentences failed the check, so code shows the message's own words in quotes."
            : "You set the label, so no sentence was asked for: the message's own words are shown in quotes."}
        </p>
      )}
    </div>
  );
}

function Proof(props: {
  item: EntryItem;
  parsed: Parsed;
  dispute: Dispute;
  fileName: string;
  onRelabel: (messageId: number, label: string) => void;
}) {
  const { item, parsed, dispute } = props;
  return (
    <div className="paper-trail-proof">
      <div className="paper-trail-proof-head">
        <strong>Quote {item.exhibit}</strong>
        <span className="paper-trail-proof-file">
          {props.fileName}, {item.lastLine > item.line ? `lines ${item.line} to ${item.lastLine}` : `line ${item.line}`}
        </span>
        <By who="code">lines found, text matches</By>
      </div>
      <SourceLines parsed={parsed} item={item} />
      <HowLabel item={item} dispute={dispute} parsed={parsed} />
      <HowSentence item={item} />
      <LabelSelect
        label="Not how you read it? Set the label yourself"
        value={item.label}
        options={allowedLabels(dispute, item.side, parsed.format).map((label) => label.name)}
        onChange={(label) => props.onRelabel(item.messageId, label)}
      />
    </div>
  );
}

export function EntryRow(props: {
  entry: Entry;
  parsed: Parsed;
  dispute: Dispute;
  fileName: string;
  mode: WordingMode;
  open: boolean;
  onToggle: () => void;
  onRelabel: (messageId: number, label: string) => void;
}) {
  const { entry, parsed, dispute, mode, open } = props;
  const detailId = useId();
  const first = entry.items[0]!;
  const quoted = entry.items.some((item) => item.wording?.kind === "quote" && item.wording.attempts.length > 0);
  const retried = entry.items.some(
    (item) => item.labelReplies.length > 1 || (item.wording?.kind === "neutral" && item.wording.attempts.length > 1),
  );
  const yours = entry.items.some((item) => item.labelBy === "you");
  return (
    <li className="paper-trail-item" id={`paper-trail-e-${first.messageId}`}>
      <button type="button" className="paper-trail-entry" aria-expanded={open} aria-controls={detailId} onClick={props.onToggle}>
        <span className={`paper-trail-dot paper-trail-dot-${entry.label.role}`} aria-hidden />
        <span className="paper-trail-when">
          <span className="paper-trail-date">{formatDay(entry.at)}</span>
          {first.message.hasTime ? <span className="paper-trail-clock mono">{formatClock(entry.at)}</span> : null}
        </span>
        <span className="paper-trail-body">
          <span className="paper-trail-tags">
            <span className={`badge ${yours ? "badge-quiet" : "badge-violet"}`}>{entry.label.name}</span>
            {parsed.format === "chat" ? <span className="paper-trail-who">{sideName(dispute, entry.side)}</span> : null}
            {quoted ? <span className="badge badge-amber">original quoted</span> : null}
            {retried ? <span className="badge badge-amber">asked twice</span> : null}
            {yours ? <span className="badge badge-quiet">you set</span> : null}
            <span className="paper-trail-chevron" aria-hidden>
              {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            </span>
          </span>
          {entry.items.map((item) => {
            const wording = item.wording;
            const original = mode === "original" || !wording;
            const tone = original ? "original" : wording.kind === "neutral" ? "model" : "quote";
            return (
              <span key={item.messageId} className={`paper-trail-said paper-trail-said-${tone}`}>
                <span className="paper-trail-said-text">{original ? `“${item.message.text}”` : wording.text}</span>
                <span className="badge badge-emerald mono paper-trail-cite" title="The line of the file this comes from">
                  {citeOf(item)}
                </span>
              </span>
            );
          })}
        </span>
      </button>
      {open ? (
        <div className="paper-trail-detail" id={detailId}>
          {entry.items.map((item) => (
            <Proof
              key={item.messageId}
              item={item}
              parsed={parsed}
              dispute={dispute}
              fileName={props.fileName}
              onRelabel={props.onRelabel}
            />
          ))}
        </div>
      ) : null}
    </li>
  );
}

// ---------- What the model could not label ----------

export function UnsortedBox(props: {
  items: readonly Item[];
  parsed: Parsed;
  dispute: Dispute;
  onRelabel: (messageId: number, label: string) => void;
}) {
  const { items, parsed, dispute } = props;
  if (items.length === 0) return null;
  return (
    <div className="paper-trail-unsorted" id="paper-trail-unsorted">
      <p>
        <Badge tone="amber">left for you</Badge> The model named no label from the list for{" "}
        {items.length === 1 ? "this message" : `these ${items.length} messages`}, even when asked twice. Code does not guess:
        choose a label, and the timeline and the numbers follow.
      </p>
      {items.map((item) => {
        const message = parsed.messages[item.messageId];
        if (!message) return null;
        return (
          <div key={item.messageId} className="paper-trail-unsorted-row">
            <div className="kit-stack">
              <span className="paper-trail-said paper-trail-said-original">
                <span className="paper-trail-said-text">“{message.text}”</span>
                <span className="badge badge-emerald mono paper-trail-cite">{citeOf(item)}</span>
              </span>
              <span className="kit-note">
                {formatDay(message.at)} · {parsed.format === "chat" ? sideName(dispute, item.side) : "diary"} · the model said: “
                {item.labelReplies.at(-1) ?? ""}”
              </span>
            </div>
            <LabelSelect
              label="Your label"
              value=""
              placeholder="Choose a label"
              options={allowedLabels(dispute, item.side, parsed.format).map((label) => label.name)}
              onChange={(label) => props.onRelabel(item.messageId, label)}
            />
          </div>
        );
      })}
    </div>
  );
}

// ---------- What was set aside ----------

/**
 * The messages code skipped before any model call, each with its line, its day and the reason. It
 * is there from the moment a file is read, folded shut, so that nothing is left out unseen.
 */
export function SkippedList({ plan, dispute }: { plan: Plan; dispute: Dispute }) {
  const skipped = plan.skipped.length;
  if (skipped === 0) return null;
  return (
    <details className="paper-trail-aside">
      <summary>
        See the {plural(skipped, "message")} code skipped, and the reason for each
      </summary>
      <div className="paper-trail-aside-body">
        <section>
          <h3>
            <By who="code">code skipped</By> without a model call ({skipped})
          </h3>
          <p className="kit-note">
            {plan.skipCounts.map((entry) => `${SKIP_WORDS[entry.reason]}: ${entry.count}`).join(" · ")}. This is a word
            filter: fixed rules and word lists, not an understanding of the message. System lines, photos without text,
            deleted messages and messages without words are skipped first. After that, a message with one of the dispute's
            listed words ({dispute.keepExamples.join(", ")} and others) goes to the model, and so does a short polite reply
            with a yes, a no or an ok in it when it follows somebody else's question that has such a word. What is left is
            skipped only when it is at most six polite words, or has a word from the small-talk list (parcel, bins, birthday
            and others). A message that matters can be worded so that it lands here: look through the list.
          </p>
          <ul className="paper-trail-aside-list kit-scroll">
            {plan.skipped.map((row) => (
              <li key={row.message.id}>
                <span className="badge badge-quiet mono">{citeOf(row.message)}</span>
                <span className="paper-trail-aside-text">
                  <span className="kit-note">{formatDay(row.message.at)}</span> {row.message.text || "(no text)"}
                </span>
                <span className="kit-note paper-trail-aside-why">{row.skip ? SKIP_WORDS[row.skip] : ""}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </details>
  );
}

export function Aside(props: {
  plan: Plan;
  timeline: Timeline;
  parsed: Parsed;
  dispute: Dispute;
  onRelabel: (messageId: number, label: string) => void;
}) {
  const { plan, timeline, parsed, dispute } = props;
  const skipped = plan.skipped.length;
  const aside = timeline.aside.length;
  if (aside === 0) return null;
  return (
    <details className="paper-trail-aside">
      <summary>Set aside by the model: {plural(aside, "message")} labelled irrelevant</summary>
      <div className="paper-trail-aside-body">
        <section>
          <h3>
            <By who="model">model picked</By> irrelevant ({aside})
          </h3>
          <p className="kit-note">
            The filter let these through; the model read each one. Pull one back if you disagree.
            {skipped ? ` The ${plural(skipped, "message")} code skipped before any model call ${skipped === 1 ? "is" : "are"} listed under “1. The messages”.` : ""}
          </p>
          <ul className="paper-trail-aside-list kit-scroll">
            {timeline.aside.map((item) => {
              const message = parsed.messages[item.messageId];
              if (!message) return null;
              return (
                <li key={item.messageId} id={`paper-trail-a-${item.messageId}`}>
                  <span className="badge badge-emerald mono">{citeOf(item)}</span>
                  <span className="paper-trail-aside-text">
                    <span className="kit-note">{formatDay(message.at)}</span> {message.text}
                  </span>
                  <LabelSelect
                    label="Label"
                    value={item.label}
                    options={allowedLabels(dispute, item.side, parsed.format).map((label) => label.name)}
                    onChange={(label) => props.onRelabel(item.messageId, label)}
                  />
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </details>
  );
}

// ---------- The guard rails ----------

export function GuardPanel(props: { guards: Guards; seal: Seal; entries: number; onOpen: (messageId: number) => void }) {
  const { guards, seal } = props;
  const firstTime = guards.labelled - guards.labelRetries - guards.gaveUp;
  const passedFirst = guards.sentences - guards.sentenceRetries - guards.quoted;
  return (
    <Panel title="What code did with the model's replies" hint="every reply is checked before it is used" flush>
      {guards.labelled === 0 ? (
        <div className="kit-empty">Nothing checked yet.</div>
      ) : (
        <>
          <table className="kit-table paper-trail-guards">
            <tbody>
              <tr>
                <th scope="row">Labels</th>
                <td>
                  <Badge tone="emerald">{firstTime} on the list at once</Badge> <Badge tone="amber">{guards.labelRetries} asked again</Badge>{" "}
                  <Badge tone="amber">{guards.gaveUp} no label twice</Badge>
                  {guards.gaveUp ? <span className="kit-note"> ({guards.unsorted} of them still left for you)</span> : null}
                  {guards.byYou ? (
                    <>
                      {" "}
                      <Badge tone="quiet">{guards.byYou} set by you</Badge>
                    </>
                  ) : null}
                </td>
              </tr>
              <tr>
                <th scope="row">Sentences</th>
                <td>
                  <Badge tone="emerald">{passedFirst} passed at once</Badge> <Badge tone="amber">{guards.sentenceRetries} asked again</Badge>{" "}
                  <Badge tone="amber">{guards.quoted} replaced by the original</Badge>
                </td>
              </tr>
              <tr>
                <th scope="row">Citations</th>
                <td>
                  <Badge tone={seal.unsupported.length ? "amber" : "emerald"}>
                    {seal.supported} of {seal.checked} resolve
                  </Badge>{" "}
                  <span className="kit-note">
                    Code checks once more, with keyhole-harness's checkCitations, that each cited line is one the model
                    was shown as the message to label.
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
          {guards.events.length > 0 ? (
            <ul className="paper-trail-events">
              {guards.events.map((event, index) => (
                <li key={`${event.messageId}-${event.kind}-${index}`}>
                  <button type="button" className="paper-trail-event" onClick={() => props.onOpen(event.messageId)}>
                    <span className="badge badge-amber mono">L{event.line}</span>
                    <span>{event.text}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="kit-note paper-trail-events-none">No reply was refused in this run.</p>
          )}
        </>
      )}
    </Panel>
  );
}

// ---------- The file, as it is ----------

const PREVIEW_LINES = 80;

export function RawPreview({ parsed, fileName }: { parsed: Parsed; fileName: string }) {
  const shown = parsed.lines.slice(0, PREVIEW_LINES);
  return (
    <div className="paper-trail-file">
      <div className="paper-trail-file-head">
        <strong>{fileName}</strong>
        <span className="kit-note">{plural(parsed.lines.length, "line")}</span>
      </div>
      <ol className="paper-trail-lines paper-trail-raw" tabIndex={0} aria-label="The file as it is">
        {shown.map((text, index) => (
          <li key={index} className="paper-trail-line">
            <span className="paper-trail-line-no mono">{index + 1}</span>
            <span className="paper-trail-line-text mono">{text || " "}</span>
          </li>
        ))}
        {parsed.lines.length > shown.length ? (
          <li className="paper-trail-line paper-trail-line-more">
            <span className="paper-trail-line-no mono">…</span>
            <span className="paper-trail-line-text">and {parsed.lines.length - shown.length} more lines</span>
          </li>
        ) : null}
      </ol>
    </div>
  );
}

// ---------- The print sheet ----------

export function PrintSheet(props: {
  dispute: Dispute;
  parsed: Parsed;
  /** What was skipped and what was sent: the sheet says what it leaves out, and whether the run was finished. */
  plan: Plan;
  timeline: Timeline;
  stats: Stats;
  fileName: string;
  today: Stamp;
  /** The sender the timeline is for ("" for a diary). */
  me: string;
  /** Which engines wrote the sentences of this run, so that the sheet names no model that did not run. */
  writers: readonly Writer[];
  /** True for a bundled sample: its "today" is the sample's own day, not the day of printing. */
  sample?: boolean;
}) {
  const { dispute, parsed, plan, timeline, stats, today } = props;
  const diary = parsed.format !== "chat";
  const longest = stats.longest;
  const anyQuote = timeline.exhibits.some((item) => item.wording?.kind === "quote");
  const sides = sidesNote(parsed, dispute, props.me);
  return (
    <article className="paper-trail-sheet">
      <header>
        <h2>Timeline: {dispute.name.toLowerCase()}</h2>
        <p>
          A dated summary to bring to an adviser. Source: {props.fileName} ({plural(parsed.lines.length, "line")}).{" "}
          {props.sample ? `A made-up sample, counted to ${formatDay(today)}.` : `Prepared on ${formatDay(today)}.`}
        </p>
        <p>
          Every entry is taken from one message of the source, or from several of one day, and cites the lines. The numbered
          quotes give those messages in full, as written. The numbers are this sheet's own, in order of time.
        </p>
        <p>{coverageNote(plan, timeline, diary)}</p>
        {sides ? <p>{sides}</p> : null}
        <p>
          {wordingCredit(props.writers)} {PARAPHRASE_NOTE}
          {anyQuote ? " An entry marked * shows the message's own words in place of a paraphrase." : ""}
        </p>
        <p>
          {dateOrderNote(parsed)}
          {parsed.unreadDates
            ? ` ${plural(parsed.unreadDates, "line")} of the source ${parsed.unreadDates === 1 ? "starts" : "start"} like a dated message but ${parsed.unreadDates === 1 ? "is" : "are"} no real day in this reading, and ${parsed.unreadDates === 1 ? "was" : "were"} read as ordinary lines.`
            : ""}
        </p>
      </header>
      <section>
        <h3>Summary</h3>
        <p className="paper-trail-sheet-note">
          Counted by code from the labels and from the dates and times of the source. A label says what kind of message
          each one is. The labels were picked by the software that wrote the wordings, or set by the person who prepared
          this sheet, so one wrong label changes these numbers. {countingRules(dispute, diary ? "diary" : "chat")}
        </p>
        <ul className="paper-trail-sheet-summary">
          {dispute.counts.map((count) => (
            <li key={count.role}>
              {count.label}: <strong>{stats.counts[count.role]}</strong>
            </li>
          ))}
          <li>
            Longest silence {dispute.afterReport}:{" "}
            <strong>
              {longest
                ? `${plural(longest.days, "day")} (${formatDay(longest.from.at)} to ${longest.open ? `${formatDay(today)}, no reply yet` : formatDay(stampOfMinutes(longest.repliedAt ?? 0))})`
                : "none"}
            </strong>
          </li>
          <li>
            No reply within {SLOW_DAYS} days: <strong>{stats.slow}</strong> of {plural(stats.counts.report, dispute.reportWord)}
          </li>
          {stats.firstReport ? (
            <li>
              First {dispute.reportWord}: <strong>{formatDay(stats.firstReport.at)}</strong>, {plural(stats.daysSinceFirst ?? 0, "day")}{" "}
              before {formatDay(today)}
            </li>
          ) : null}
        </ul>
      </section>
      <section>
        <h3>Timeline</h3>
        <table className="paper-trail-sheet-table">
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">{diary ? "Kind" : "By"}</th>
              <th scope="col">One-sentence wording</th>
              <th scope="col">Quote</th>
            </tr>
          </thead>
          <tbody>
            {timeline.entries.map((entry) => (
              <tr key={entry.key}>
                <td>{formatDay(entry.at)}</td>
                <td>
                  {diary ? entry.label.name : sideName(dispute, entry.side)}
                  {diary ? null : <span className="paper-trail-sheet-label">{entry.label.name}</span>}
                </td>
                <td>
                  {entry.items.map((item) => (
                    <p key={item.messageId}>
                      {item.wording?.text ?? ""}
                      {item.wording?.kind === "quote" ? " *" : ""}
                    </p>
                  ))}
                </td>
                <td>{entry.items.map((item) => item.exhibit).join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section>
        <h3>Quoted messages</h3>
        <ol className="paper-trail-sheet-exhibits">
          {timeline.exhibits.map((item) => (
            <li key={item.messageId}>
              <span className="paper-trail-sheet-ref">
                Quote {item.exhibit} · {item.lastLine > item.line ? `lines ${item.line} to ${item.lastLine}` : `line ${item.line}`} ·{" "}
                {formatDay(item.message.at)}
                {item.message.hasTime ? `, ${formatClock(item.message.at)}` : ""}
                {item.message.sender ? ` · ${item.message.sender}` : ""}
              </span>
              <span className="paper-trail-sheet-quote">{item.message.text}</span>
            </li>
          ))}
        </ol>
      </section>
      <footer>
        <p>
          This sheet is a dated summary to bring to an adviser. It is not legal advice. Software put it together from the
          file named above, and no court or lawyer has checked it. Nothing on it shows that the source file is complete or
          unchanged. Check each entry against its quote before relying on it.
        </p>
      </footer>
    </article>
  );
}
