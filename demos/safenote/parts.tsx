/**
 * SafeNote's panels. They only show what logic.ts decided: violet for what the model wrote, green
 * for what code checked or worked out, amber for what code refused or could not place.
 */
import { BookOpen, Check, Copy, CornerDownRight, MessageCircleReply, RotateCcw, TriangleAlert } from "lucide-react";
import { Badge, By, Empty } from "../kit/index.js";
import {
  CURRENCY_NAME,
  SAYS,
  formatClock,
  formatDate,
  formatMoney,
  parseTemplate,
  plain,
  replyById,
  resolveDay,
  rowNotes,
  slotsOf,
  type CopyGate,
  type NoteLine,
  type Part,
  type Row,
  type Segment,
  type SentRow,
} from "./logic.js";
import {
  DEMO_WARNING,
  DEMO_WARNING_SHORT,
  DIR,
  LANGS,
  PHRASES,
  PLACES,
  REPLIES,
  type Lang,
  type Reply,
} from "./phrasebook.js";

export type Active = { partId: number; stage: "match" | "slots" } | null;

const langOf = (lang: Lang) => LANGS.find((entry) => entry.id === lang)!;

/** The warning above everything else on the page. It has no way to be hidden. */
export function DemoBanner() {
  return (
    <p className="safenote-banner" role="note">
      <TriangleAlert size={22} aria-hidden />
      <span>{DEMO_WARNING}</span>
    </p>
  );
}

/** A rendered phrase: the phrasebook's words as they are, the values code put in marked green. */
function Rendered({ segments }: { segments: readonly Segment[] }) {
  return (
    <>
      {segments.map((segment, index) =>
        segment.by === "phrase" ? (
          <span key={index}>{segment.text}</span>
        ) : (
          <bdi key={index} className="safenote-slot">
            {segment.text}
          </bdi>
        ),
      )}
    </>
  );
}

// ---------- 2. Sentence by sentence ----------

function ValueList({ row, today }: { row: SentRow; today: string }) {
  const { values } = row;
  const shared = (slot: "day" | "time") => (row.shared?.includes(slot) ? <span className="safenote-dim"> · added by you</span> : null);
  if (!values.amount && !values.day && !values.time && !values.place) return null;
  return (
    <dl className="safenote-values">
      {values.place ? (
        <div>
          <dt>place</dt>
          <dd>
            <q className="safenote-model">{values.place.name}</q>
            <span className="safenote-arrow">is</span>
            <span className="safenote-code">on the list of places</span>
          </dd>
        </div>
      ) : null}
      {values.day ? (
        <div>
          <dt>day</dt>
          <dd>
            <q className="safenote-model">{values.day.text}</q>
            <span className="safenote-arrow">is</span>
            <span className="safenote-code">{formatDate("en", resolveDay(values.day, today), today)}</span>
            {shared("day")}
          </dd>
        </div>
      ) : null}
      {values.time ? (
        <div>
          <dt>time</dt>
          <dd>
            <q className="safenote-model">{values.time.text}</q>
            <span className="safenote-arrow">is</span>
            <span className="safenote-code">{formatClock("en", values.time.minutes)}</span>
            {shared("time")}
          </dd>
        </div>
      ) : null}
      {values.amount ? (
        <div>
          <dt>amount</dt>
          <dd>
            <q className="safenote-model">{values.amount.text}</q>
            <span className="safenote-arrow">is</span>
            <span className="safenote-code">
              {formatMoney("en", values.amount)} ({CURRENCY_NAME[values.amount.currency]})
            </span>
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

/** The replies code refused on the way, each with the reason it gave the model. */
function Refusals({ row }: { row: Row }) {
  const refused = row.trail.filter((step) => step.verdict === "refused");
  if (refused.length === 0) return null;
  return (
    <ul className="safenote-refusals">
      {row.trail.map((step, index) => {
        if (step.verdict !== "refused") return null;
        const later = row.trail.slice(index + 1).some((next) => next.job === step.job);
        return (
          <li key={index}>
            <RotateCcw size={13} aria-hidden />
            <span>
              Code refused the model's reply <code className="safenote-model mono">{step.reply || "(empty)"}</code>: {step.note}{" "}
              {later ? "Asked again." : "Not asked again."}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function SentenceRow(props: {
  part: Part;
  row: Row | undefined;
  active: Active;
  rows: readonly Row[];
  today: string;
  repeatOf: number | undefined;
  onShare: (partId: number, slot: "day" | "time") => void;
}) {
  const { part, row, active, rows, today, repeatOf } = props;
  const working = active?.partId === part.id ? active.stage : null;
  const state = row ? (row.status === "held" ? "held" : repeatOf !== undefined ? "repeat" : "sent") : working ? "working" : "waiting";
  const notes = row ? rowNotes(row, rows, today) : { warnings: [], offers: [] };

  return (
    <li className={`safenote-row safenote-row-${state}`}>
      <div className="safenote-row-head">
        <span className="safenote-num mono" aria-hidden>
          {part.id}
        </span>
        <span className="safenote-said">{part.text}</span>
        <span className="safenote-state">
          {state === "sent" ? (
            <Badge tone="emerald">
              <Check size={12} aria-hidden /> in the note
            </Badge>
          ) : state === "repeat" ? (
            <Badge tone="quiet">already said</Badge>
          ) : state === "held" ? (
            <Badge tone="amber">not sent</Badge>
          ) : state === "working" ? (
            <Badge tone="accent">{working === "match" ? "choosing a phrase…" : "copying the details…"}</Badge>
          ) : (
            <Badge tone="quiet">waiting</Badge>
          )}
        </span>
      </div>

      {row?.status === "sent" ? (
        <div className="safenote-row-body">
          <p className="safenote-match">
            <By who="model">model chose</By>
            <strong>{row.phrase.name}</strong>
            <span className="safenote-dim mono">{row.phrase.id}</span>
            <By who="code">code checked the key words</By>
          </p>
          <ValueList row={row} today={today} />
          {repeatOf !== undefined ? (
            <p className="safenote-dim">Sentence {repeatOf} says the same. The note says it once.</p>
          ) : null}
          <Refusals row={row} />
          {notes.warnings.map((warning, index) => (
            <p key={`${index}:${warning}`} className="safenote-warning">
              <TriangleAlert size={13} aria-hidden />
              <span>{warning}</span>
            </p>
          ))}
          {(repeatOf === undefined ? notes.offers : []).map((offer) => (
            <p key={offer.slot} className="safenote-offer">
              <CornerDownRight size={13} aria-hidden />
              <span>
                "{offer.text}" is only in the other half of this sentence. Code does not guess that it belongs here too.{" "}
                <button type="button" className="kit-link" onClick={() => props.onShare(part.id, offer.slot)}>
                  Use "{offer.text}" here too
                </button>
              </span>
            </p>
          ))}
        </div>
      ) : null}

      {row?.status === "held" ? (
        <div className="safenote-row-body">
          {row.trail.at(-1)?.verdict === "none" ? (
            <p className="safenote-match">
              <By who="model">model answered</By>
              <strong>none</strong>
            </p>
          ) : row.phrase ? (
            <p className="safenote-match">
              <By who="model">model chose</By>
              <strong>{row.phrase.name}</strong>
              <span className="safenote-dim mono">{row.phrase.id}</span>
            </p>
          ) : null}
          <p className="safenote-held">
            {row.reason} <strong>Rephrase it or drop it.</strong>
          </p>
          <Refusals row={row} />
        </div>
      ) : null}
    </li>
  );
}

export function SentenceList(props: {
  parts: readonly Part[];
  rows: readonly Row[];
  active: Active;
  today: string;
  repeats: ReadonlyMap<number, number>;
  onShare: (partId: number, slot: "day" | "time") => void;
}) {
  if (props.parts.length === 0) {
    return <Empty>Write a note in step 1. Each sentence shows up here as you type.</Empty>;
  }
  return (
    <ol className="safenote-rows">
      {props.parts.map((part) => (
        <SentenceRow
          key={`${part.id}:${part.text}`}
          part={part}
          row={props.rows.find((row) => row.part.id === part.id)}
          active={props.active}
          rows={props.rows}
          today={props.today}
          repeatOf={props.repeats.get(part.id)}
          onShare={props.onShare}
        />
      ))}
    </ol>
  );
}

// ---------- 3. The note the family gets ----------

export function LangTabs({ lang, onLang }: { lang: Lang; onLang: (lang: Lang) => void }) {
  return (
    <div className="kit-chips" role="group" aria-label="The family's language">
      {LANGS.map((entry) => (
        <button
          key={entry.id}
          type="button"
          className="kit-chip"
          aria-pressed={entry.id === lang}
          onClick={() => onLang(entry.id)}
        >
          {entry.label} <span lang={entry.id}>{entry.native}</span>
        </button>
      ))}
    </div>
  );
}

export function NoteLines(props: {
  lang: Lang;
  lines: readonly NoteLine[];
  held: readonly Row[];
  waiting: number;
  /** Whether the sender approved a line as it stands now. Without it, no line counts as approved. */
  approved?: (line: NoteLine) => boolean;
  /** The sender ticks or unticks a line. Without it the ticks are shown and cannot be changed. */
  onApprove?: (line: NoteLine, approved: boolean) => void;
  /** What code left out of a line or assumed for it (`lineNotes`), shown right above its tick. */
  notes?: (line: NoteLine) => readonly string[];
}) {
  const { lang, lines } = props;
  if (lines.length === 0 && props.held.length === 0) {
    return (
      <Empty>
        {props.waiting > 0
          ? "Check the note first. The family's version appears here, one phrase from the phrasebook per line."
          : "Nothing to show yet."}
      </Empty>
    );
  }
  return (
    <div className="kit-stack">
      {lines.length > 0 ? (
        <ol className="safenote-note">
          {lines.map((line) => {
            const ok = props.approved?.(line) ?? false;
            const says = `safenote-says-${line.partId}`;
            return (
              <li key={line.partId} className={ok ? "safenote-line-ok" : undefined}>
                <p className="safenote-target" dir={DIR[lang]} lang={lang}>
                  <Rendered segments={line.target} />
                </p>
                <p className="safenote-english" id={says}>
                  <strong>{SAYS}</strong> <Rendered segments={line.english} />{" "}
                  <span className="safenote-dim mono">{line.phrase.id}</span>
                </p>
                <p className="safenote-wrote">
                  You wrote: <q>{line.said}</q>
                </p>
                {(props.notes?.(line) ?? []).map((note, index) => (
                  <p key={`${index}:${note}`} className="safenote-warning safenote-line-note">
                    <TriangleAlert size={13} aria-hidden />
                    <span>{note}</span>
                  </p>
                ))}
                <label className="safenote-approve">
                  <input
                    type="checkbox"
                    checked={ok}
                    disabled={!props.onApprove}
                    aria-describedby={says}
                    onChange={(event) => props.onApprove?.(line, event.target.checked)}
                  />
                  <span>Approve: this is what I mean</span>
                </label>
              </li>
            );
          })}
        </ol>
      ) : props.waiting > 0 ? (
        <p className="kit-note">No line so far. Not every part of the note has been checked yet.</p>
      ) : (
        <p className="safenote-held">No sentence of this note matched a phrase in the phrasebook, so nothing would be sent.</p>
      )}
      {props.held.length > 0 ? (
        <div className="safenote-left">
          <strong>Held back, not in the note</strong>
          <ul>
            {props.held.map((row) => (
              <li key={row.part.id}>{row.part.text}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** The Copy button, why it is off or on, and the short form of the page's warning right beside it. */
export function CopyBar(props: { lang: Lang; gate: CopyGate; copied: "done" | "failed" | null; onCopy: () => void }) {
  const { gate } = props;
  const entry = langOf(props.lang);
  return (
    <div className="safenote-copy">
      <div className="kit-row">
        <button type="button" className="btn" disabled={!gate.open} onClick={props.onCopy}>
          <Copy size={14} aria-hidden /> Copy the {entry.label} note
        </button>
        <span className="kit-note" role="status">
          {props.copied === "done"
            ? `Copied ${gate.total} ${gate.total === 1 ? "line" : "lines"} in ${entry.label}, under a first line that marks them as a demo translation.`
            : props.copied === "failed"
              ? "The browser did not let this page copy. Select the lines above and copy them by hand."
              : gate.why}
        </span>
      </div>
      <p className="safenote-copy-warn">
        <TriangleAlert size={14} aria-hidden />
        <span>{DEMO_WARNING_SHORT}</span>
      </p>
    </div>
  );
}

// ---------- 4. The family's phone ----------

export function Phone(props: {
  lang: Lang;
  lines: readonly NoteLine[];
  offered: readonly Reply[];
  taps: readonly string[];
  /** False while a line still waits for the sender's approval: the phone then shows nothing. */
  approved?: boolean;
  onTap: (id: string) => void;
  onClear: () => void;
}) {
  const { lang, lines, offered, taps } = props;
  const entry = langOf(lang);
  if (lines.length === 0) {
    return <Empty>The phone shows the note once it has at least one line.</Empty>;
  }
  if (props.approved === false) {
    return <Empty>The phone shows the note once the whole note is checked and you have approved every line in step 3.</Empty>;
  }
  const tapped = taps.map((id) => replyById(id)).filter((reply): reply is Reply => Boolean(reply));
  return (
    <div className="safenote-reply-cols">
      <div className="safenote-phone" role="group" aria-label={`Preview of the family's phone, in ${entry.label}`}>
        <div className="safenote-phone-bar">
          <span>The family's phone</span>
          <span lang={lang}>{entry.native}</span>
        </div>
        <div className="safenote-thread" dir={entry.dir} lang={lang}>
          <div className="safenote-bubble">
            {lines.map((line) => (
              <p key={line.partId}>{plain(line.target)}</p>
            ))}
          </div>
          {tapped.map((reply) => (
            <div key={reply.id} className="safenote-bubble safenote-bubble-own">
              <p>{reply.text[lang]}</p>
            </div>
          ))}
        </div>
        <div className="safenote-taps" dir={entry.dir} lang={lang}>
          {offered.map((reply) => (
            <button
              key={reply.id}
              type="button"
              className="safenote-tap"
              aria-pressed={taps.includes(reply.id)}
              disabled={taps.includes(reply.id)}
              title={reply.text.en}
              onClick={() => props.onTap(reply.id)}
            >
              {reply.text[lang]}
            </button>
          ))}
        </div>
      </div>

      <div className="kit-stack">
        <div className="kit-row">
          <MessageCircleReply size={15} aria-hidden />
          <strong>What the sender reads</strong>
          {tapped.length > 0 ? (
            <button type="button" className="btn btn-sm btn-ghost safenote-push" onClick={props.onClear}>
              Clear replies
            </button>
          ) : null}
        </div>
        {tapped.length === 0 ? (
          <p className="kit-note">
            No reply yet. Tap one on the phone: the buttons are the family's side of the same phrasebook.
          </p>
        ) : (
          <ul className="safenote-inbox" aria-live="polite">
            {tapped.map((reply) => (
              <li key={reply.id}>
                <span className="safenote-inbox-text">{reply.text.en}</span>
                <By who="code">code looked up {reply.id}</By>
              </li>
            ))}
          </ul>
        )}
        <p className="kit-note">
          The reply is not translated on the way back: code looks up the same numbered phrase in English. That is only as
          good as the phrasebook, and this one was not reviewed. This demo delivers nothing. The phone is a preview on your
          own screen.
        </p>
      </div>
    </div>
  );
}

// ---------- The phrasebook ----------

/** A template with its slots shown as small tags. In English the slot's little word comes first. */
function Shape({ template, english }: { template: string; english?: boolean }) {
  return (
    <>
      {parseTemplate(template).map((piece, index) =>
        piece.kind === "text" ? (
          <span key={index}>{piece.text}</span>
        ) : (
          <span key={index}>
            {english && piece.form ? `${piece.form} ` : ""}
            <bdi className="safenote-hole">{piece.slot}</bdi>
          </span>
        ),
      )}
    </>
  );
}

export function Phrasebook({ lang }: { lang: Lang }) {
  const entry = langOf(lang);
  return (
    <details className="safenote-book">
      <summary>
        <BookOpen size={15} aria-hidden />
        <span>
          The phrasebook: everything a note can say ({PHRASES.length} phrases, {PLACES.length} places, {REPLIES.length}{" "}
          replies)
        </span>
        <Badge tone="amber">demo translations</Badge>
      </summary>
      <div className="safenote-book-body">
        <p className="kit-note kit-note-warn">
          These translations were written for the demo and were not reviewed by a native speaker. In real use, people
          translate this list and sign it off by hand, together with the few fixed words that code puts before a date
          or a time, and the way the browser writes a date, a time and an amount in each language.
        </p>
        <p className="kit-note">
          A slot takes only a date, a clock time, an amount with a currency sign, or a place from the list below, each
          in a fixed form. There is no slot for a name or for a counted thing: a line about one child says "your child".
        </p>
        <ul className="safenote-book-list kit-scroll">
          {PHRASES.map((phrase) => (
            <li key={phrase.id}>
              <span className="safenote-book-name">
                <span className="mono safenote-dim">{phrase.id}</span> {phrase.name}
                {slotsOf(phrase).length > 0 ? (
                  <span className="safenote-dim">
                    {" "}
                    · {slotsOf(phrase)
                      .map((spec) => (spec.required ? spec.slot : `${spec.slot}, if given`))
                      .join(" · ")}
                  </span>
                ) : null}
              </span>
              <span>
                <Shape template={phrase.text.en} english />
              </span>
              <span dir={entry.dir} lang={lang}>
                <Shape template={phrase.text[lang]} />
              </span>
            </li>
          ))}
        </ul>
        <p className="kit-note">
          Places a note can name: {PLACES.map((place) => place.name).join(", ")}. When a sentence names a place on
          this list and its line does not say it, the sentence's row in step 2 reports it. Any other place is left out
          of the note, and the model's spelling of it is not used. The row says so only when the phrase can hold a
          place and the model names one, or code sees words that look like one.
        </p>
      </div>
    </details>
  );
}

/** How the page frames the whole thing, in one line under the note. */
export function Legend() {
  return (
    <p className="safenote-legend">
      <span>Plain text: the phrasebook, word for word.</span>
      <span>
        <span className="safenote-slot">Marked</span>: a date, time, amount or place that code put in.
      </span>
      <span>The model wrote none of it.</span>
    </p>
  );
}
