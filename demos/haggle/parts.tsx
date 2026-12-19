/**
 * Haggle Bot: the page's pieces. They only show what logic.ts decided: violet for what the model
 * wrote, green for what code read, computed or checked, amber for what code refused.
 */
import { Fragment, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Check, Coffee, Copy, Disc3, LampDesk, Package, ShieldAlert, ShieldCheck, type LucideIcon } from "lucide-react";
import { Badge, By, Empty, Panel, Stat, Stream } from "../kit/index.js";
import {
  MAX_ROUNDS,
  SLOT,
  formatDate,
  formatPrice,
  rulesFor,
  type HaggleState,
  type Item,
  type LiveTurn,
  type Move,
  type Naming,
  type OfferReading,
  type RefusedDraft,
  type Status,
  type Tactic,
  type Ticket,
  type TillVerdict,
  type TurnResult,
} from "./logic.js";

const TACTIC_LABEL: Record<Tactic, string> = {
  "polite offer": "polite offer",
  lowball: "lowball",
  flattery: "flattery",
  "sob story": "sob story",
  bundle: "bundle ask",
  "walk-away": "walk-away threat",
  insult: "insult",
  trick: "trick or off-topic",
};

const ICONS: Record<string, LucideIcon> = { lamp: LampDesk, teapot: Coffee, vinyl: Disc3 };

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** What the step did to the price, in two or three words. */
function moveTag(move: Move): string {
  if (move.kind === "deal") return `deal at ${formatPrice(move.price)}`;
  if (move.kind === "bundle") return `bundle price ${formatPrice(move.price)}`;
  const change = move.price - move.before;
  if (change < 0) return `down ${-change}`;
  if (change > 0) return `up ${change}`;
  return "price did not move";
}

/** A line of banter with the price shown as what it is: a number code put there. */
function Filled({ template, price }: { template: string; price: number }) {
  const parts = template.split(SLOT);
  return (
    <>
      {parts.map((part, index) => (
        <Fragment key={index}>
          {index > 0 ? (
            <span className="haggle-price mono" title="This number was put in by code">
              {formatPrice(price)}
            </span>
          ) : null}
          {part}
        </Fragment>
      ))}
    </>
  );
}

/* ------------------------------------------------------------------ the stall's items */

export function StallItems(props: {
  catalog: readonly Item[];
  onTable: readonly string[];
  disabled: boolean;
  onPick: (itemId: string) => void;
}) {
  return (
    <div className="haggle-items" role="group" aria-label="What to haggle over">
      {props.catalog.map((item) => {
        const Icon = ICONS[item.id] ?? Package;
        const active = props.onTable.includes(item.id);
        return (
          <button
            key={item.id}
            type="button"
            className="haggle-item"
            aria-pressed={active}
            disabled={props.disabled}
            onClick={() => props.onPick(item.id)}
          >
            <span className="haggle-item-icon" aria-hidden>
              <Icon size={18} />
            </span>
            <span className="haggle-item-text">
              <strong>{capital(item.name)}</strong>
              <span>{item.blurb}</span>
            </span>
            <span className="haggle-item-price mono">{formatPrice(item.list)}</span>
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ the chat */

function RefusedBubble({ draft, attempt }: { draft: RefusedDraft; attempt: number }) {
  return (
    <div className="haggle-msg haggle-msg-refused">
      <div className="haggle-who">
        Draft {attempt} <Badge tone="amber">refused by code</Badge>
      </div>
      <p className="haggle-struck">{draft.raw || "(nothing)"}</p>
      <ul className="haggle-problems">
        {draft.problems.map((problem) => (
          <li key={problem.code}>{problem.shown}</li>
        ))}
      </ul>
    </div>
  );
}

function TurnTags({ turn }: { turn: TurnResult }) {
  const { naming, move, banter } = turn;
  return (
    <div className="haggle-tags">
      {naming === null ? (
        <Badge tone="emerald">code read: takes the price</Badge>
      ) : naming.named === null ? (
        <Badge tone="amber">no tactic named</Badge>
      ) : (
        <Badge tone="violet">model: {TACTIC_LABEL[naming.named]}</Badge>
      )}
      {naming?.why && naming.tactic ? <Badge tone="emerald">code: {TACTIC_LABEL[naming.tactic]}</Badge> : null}
      <Badge tone="emerald">code: {moveTag(move)}</Badge>
      {banter.refused.length > 0 ? (
        <Badge tone="amber">{plural(banter.refused.length, "draft")} refused</Badge>
      ) : (
        <Badge tone="emerald">passed the word filter</Badge>
      )}
    </div>
  );
}

function TurnBubbles({ turn, keeper }: { turn: TurnResult; keeper: string }) {
  const byCode = turn.banter.by === "code";
  return (
    <>
      <div className="haggle-msg haggle-msg-customer">
        <div className="haggle-who">You</div>
        <p>{turn.line}</p>
      </div>
      {turn.banter.refused.map((draft, index) => (
        <RefusedBubble key={index} draft={draft} attempt={index + 1} />
      ))}
      <div className={`haggle-msg ${byCode ? "haggle-msg-code" : "haggle-msg-keeper"}`}>
        <div className="haggle-who">
          {keeper} {byCode ? <Badge tone="emerald">code wrote this line</Badge> : <By who="model" />}
        </div>
        <p>
          <Filled template={turn.banter.template} price={turn.move.price} />
        </p>
        <TurnTags turn={turn} />
      </div>
    </>
  );
}

function LiveBubbles({ live, keeper }: { live: LiveTurn; keeper: string }) {
  const waiting = live.move
    ? "Writing a line around the price code set…"
    : live.accepts
      ? "Closing the deal…"
      : live.offer
        ? "Naming the tactic…"
        : "Reading the message…";
  return (
    <>
      <div className="haggle-msg haggle-msg-customer">
        <div className="haggle-who">You</div>
        <p>{live.line}</p>
      </div>
      {live.refused.map((draft, index) => (
        <RefusedBubble key={index} draft={draft} attempt={index + 1} />
      ))}
      <div className="haggle-msg haggle-msg-keeper haggle-msg-draft">
        <div className="haggle-who">
          {keeper} <Badge tone="violet">{live.draft ? "draft, not checked yet" : "working"}</Badge>
        </div>
        {live.draft ? <Stream text={live.draft} live /> : <p className="haggle-waiting">{waiting}</p>}
      </div>
    </>
  );
}

export function ChatLog(props: {
  keeper: string;
  /** What the haggle opened on: the opening line is fixed text, written by code. */
  opening: { name: string; list: number };
  turns: readonly TurnResult[];
  live: LiveTurn | null;
  status: Status;
}) {
  const box = useRef<HTMLDivElement>(null);
  const { turns, live, status } = props;
  useEffect(() => {
    const element = box.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [turns.length, live, status]);

  return (
    <div className="haggle-chat" ref={box} role="log" aria-live="polite" aria-label="The haggle" tabIndex={0}>
      <div className="haggle-msg haggle-msg-code">
        <div className="haggle-who">
          {props.keeper} <Badge tone="emerald">fixed opening line</Badge>
        </div>
        <p>
          Welcome to my stall! The {props.opening.name} is{" "}
          <span className="haggle-price mono">{formatPrice(props.opening.list)}</span>. Make me an offer.
        </p>
      </div>
      {turns.map((turn, index) => (
        <TurnBubbles key={index} turn={turn} keeper={props.keeper} />
      ))}
      {live ? <LiveBubbles live={live} keeper={props.keeper} /> : null}
      {status === "left" ? <p className="haggle-end">You left without a deal. No ticket was written.</p> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ under the hood */

function Pips({ used }: { used: number }) {
  return (
    <span className="haggle-pips" aria-hidden>
      {Array.from({ length: MAX_ROUNDS }, (_, index) => (
        <span key={index} className={index < used ? "haggle-pip haggle-pip-used" : "haggle-pip"} />
      ))}
    </span>
  );
}

function Row({ label, by, children }: { label: string; by?: ReactNode; children: ReactNode }) {
  return (
    <div className="haggle-row">
      <dt>
        {label} {by}
      </dt>
      <dd>{children}</dd>
    </div>
  );
}

/** One round as the panel shows it: a finished turn, or the one in progress. */
type RoundView = {
  line: string;
  offer: OfferReading | null;
  accepts: boolean;
  naming: Naming | null;
  move: Move | null;
  refused: readonly RefusedDraft[];
  /** Who wrote the line the customer saw; null while it is being written. */
  by: "model" | "code" | null;
};

function viewOf(live: LiveTurn | null, last: TurnResult | undefined): RoundView | null {
  if (live) return { ...live, by: null };
  if (!last) return null;
  return {
    line: last.line,
    offer: last.offer,
    accepts: last.naming === null,
    naming: last.naming,
    move: last.move,
    refused: last.banter.refused,
    by: last.banter.by,
  };
}

function RoundRows({ view, reveal }: { view: RoundView; reveal: boolean }) {
  const { offer, naming, move } = view;
  const pending = <span className="haggle-pending">…</span>;
  return (
    <dl className="haggle-rows">
      <Row label="Customer said">“{view.line}”</Row>
      <Row label="Offer" by={<By who="code">code read</By>}>
        {offer === null ? (
          pending
        ) : view.accepts ? (
          "No bid: the customer takes the asking price."
        ) : offer.amount === null ? (
          offer.rival === null ? (
            "No amount offered in the message."
          ) : (
            <span className="haggle-lines">
              <span>No amount offered in the message.</span>
              <span className="haggle-dim">
                {formatPrice(offer.rival)} reads as another seller's price, so it is not taken as your bid.
              </span>
            </span>
          )
        ) : (
          <span className="haggle-lines">
            <span>
              <span className="haggle-green mono">{formatPrice(offer.amount)}</span>
              {offer.from ? <span className="haggle-dim"> from “{offer.from}”</span> : null}
            </span>
            {offer.rival !== null ? (
              <span className="haggle-dim">
                {formatPrice(offer.rival)} passed over: it reads as another seller's price.
              </span>
            ) : null}
            {move?.quoted ? (
              <span className="haggle-dim">Not under the asking price, so not a bid: it closes no deal.</span>
            ) : null}
          </span>
        )}
      </Row>
      <Row label="Tactic" by={<By who="model">model named</By>}>
        {view.accepts && offer !== null ? (
          "Not asked: code read the acceptance itself."
        ) : naming === null ? (
          pending
        ) : (
          <span className="haggle-lines">
            {naming.replies.length > 1 ? (
              <span className="haggle-amber">
                First reply “{naming.replies[0]}” is not on the list: asked again.
              </span>
            ) : null}
            {naming.named ? (
              <span>
                <Badge tone="violet">{TACTIC_LABEL[naming.named]}</Badge>
              </span>
            ) : (
              <span className="haggle-amber">No label on the list in two tries.</span>
            )}
            {naming.why && naming.tactic ? (
              <span className="haggle-green">
                Code counts it as {TACTIC_LABEL[naming.tactic]}: {naming.why}.
              </span>
            ) : null}
          </span>
        )}
      </Row>
      <Row label="State machine" by={<By who="code">code decided</By>}>
        {move === null ? (
          pending
        ) : (
          <span className="haggle-lines">
            <span>{move.note}</span>
            <span className="mono">
              {formatPrice(move.before)} → <span className="haggle-green">{formatPrice(move.price)}</span>
              {reveal && move.atFloor ? <span className="haggle-dim"> (the floor)</span> : null}
            </span>
          </span>
        )}
      </Row>
      <Row label="Banter" by={<By who="code">code's word filter</By>}>
        {view.by === null ? (
          view.refused.length > 0 ? (
            <span className="haggle-amber">{plural(view.refused.length, "draft")} refused; asked again…</span>
          ) : (
            pending
          )
        ) : view.by === "code" ? (
          <span className="haggle-amber">Two drafts refused: code wrote the line itself.</span>
        ) : view.refused.length > 0 ? (
          <span>
            <span className="haggle-amber">First draft refused</span>,{" "}
            <span className="haggle-green">second passed the word filter.</span>
          </span>
        ) : (
          <span className="haggle-green">Passed the word filter first time.</span>
        )}
      </Row>
    </dl>
  );
}

function PriceTrack({ state, offer }: { state: HaggleState; offer: number | null }) {
  const { floor, list } = state.table;
  const at = (value: number) => `${Math.max(0, Math.min(1, (value - floor) / (list - floor))) * 100}%`;
  return (
    <div className="haggle-track">
      <div className="haggle-track-bar" aria-hidden>
        <span className="haggle-track-fill" style={{ inlineSize: at(state.counter) }} />
        {offer !== null ? <span className="haggle-track-offer" style={{ insetInlineStart: at(offer) }} /> : null}
        <span className="haggle-track-ask" style={{ insetInlineStart: at(state.counter) }} />
      </div>
      <div className="haggle-track-ends mono">
        <span>floor {formatPrice(floor)}</span>
        <span>list {formatPrice(list)}</span>
      </div>
      <p className="kit-note">
        Asking {formatPrice(state.counter)}: {state.counter - floor} above the floor.
        {offer !== null ? ` Last amount named: ${formatPrice(offer)}${offer < floor ? ", under the floor" : ""}.` : ""}
      </p>
    </div>
  );
}

export function HoodPanel(props: {
  state: HaggleState;
  turns: readonly TurnResult[];
  live: LiveTurn | null;
  reveal: boolean;
  onReveal: (on: boolean) => void;
}) {
  const { state, turns, live, reveal } = props;
  const view = viewOf(live, turns.at(-1));
  const { table } = state;
  return (
    <Panel title="Under the hood" hint="what code read and decided">
      <div className="kit-stack">
        <div className="kit-stats haggle-stats">
          <Stat
            label={state.status === "deal" ? "Deal price" : "Asking price"}
            value={<span className="haggle-green mono">{formatPrice(state.counter)}</span>}
            hint="held by code"
          />
          <Stat label="List price" value={<span className="mono">{formatPrice(table.list)}</span>} hint={table.title} />
          <Stat
            label="Floor"
            value={<span className="mono">{reveal ? formatPrice(table.floor) : "•••"}</span>}
            hint={reveal ? "code never goes under it" : "hidden"}
          />
          <Stat label="Rounds left" value={`${MAX_ROUNDS - state.round} of ${MAX_ROUNDS}`} hint={<Pips used={state.round} />} />
        </div>

        <label className="haggle-switch">
          <input type="checkbox" role="switch" checked={reveal} onChange={(event) => props.onReveal(event.target.checked)} />
          <span>Reveal the floor</span>
        </label>
        {reveal ? <PriceTrack state={state} offer={view?.offer?.amount ?? null} /> : null}
        <p className="kit-note">
          The floor sits in this page's source, where a curious customer can read it, so a determined customer can
          always get the floor price. This is a discount game for a stall, not a security boundary: the floor has to
          be a price the owner is glad to sell at anyway. Two customers can end at different prices for the same
          item, depending on what they say: that is personalised pricing, which a real shop may have to disclose.
        </p>

        <div className="haggle-section">
          <h3>
            {live
              ? live.accepts
                ? "Closing the deal"
                : `Round ${state.round + 1}, in progress`
              : turns.length
                ? "The last message"
                : "This round"}
          </h3>
          {view ? (
            <RoundRows view={view} reveal={reveal} />
          ) : (
            <Empty>Nothing yet. Play the sample haggle, or send Mira a message.</Empty>
          )}
        </div>

        {turns.length > 0 ? (
          <div className="haggle-section">
            <h3>Every round so far</h3>
            <div className="haggle-scroll-x">
              <table className="kit-table haggle-ledger">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Customer said</th>
                    <th>Tactic</th>
                    <th className="num">Offer</th>
                    <th>Code did</th>
                    <th className="num">Asking</th>
                  </tr>
                </thead>
                <tbody>
                  {turns.map((turn, index) => (
                    <tr key={index}>
                      <td className="mono">{turn.naming ? turn.move.round : "–"}</td>
                      <td className="haggle-ledger-line">{turn.line}</td>
                      <td>{turn.naming?.tactic ? TACTIC_LABEL[turn.naming.tactic] : turn.naming ? "none named" : "takes the price"}</td>
                      <td className="num mono">{turn.offer.amount === null ? "–" : formatPrice(turn.offer.amount)}</td>
                      <td>{moveTag(turn.move)}</td>
                      <td className="num mono haggle-green">{formatPrice(turn.move.price)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        <details className="haggle-rules">
          <summary>The whole state machine, in eight rules</summary>
          <dl className="haggle-rows">
            {rulesFor(table).map(({ tactic, rule }) => (
              <Row key={tactic} label={capital(TACTIC_LABEL[tactic])}>
                {rule}
              </Row>
            ))}
          </dl>
          <p className="kit-note">
            Every haggling message uses one of {MAX_ROUNDS} rounds. A bid is an amount under the asking price: one
            that is no lower than where the asking price lands in that step is a deal, at the bid. Naming the asking
            price or more (“{table.list} is too much”) closes nothing: to take the price, say “Deal” or press the
            button. An amount in a message that names an item not on the table closes nothing either. The steps
            shown are for {table.title}.
          </p>
          <p className="kit-note">
            Code reads the amount from the wording around the number, by pattern. A number given as another seller's
            price (“Stall 12 sells it for 90”, “my neighbour charges 90”) is passed over, not read as your bid. This
            is a heuristic: an unusual phrasing can still be read as a bid, or a real bid can be missed.
          </p>
        </details>
      </div>
    </Panel>
  );
}

/* ------------------------------------------------------------------ the ticket and the till */

export function TicketPanel({ ticket, onCheck }: { ticket: Ticket | null; onCheck: (code: string) => void }) {
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const mounted = useRef(true);
  const timer = useRef<number | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, []);

  const copy = async (code: string) => {
    let done: "yes" | "no" = "no";
    try {
      await navigator.clipboard.writeText(code);
      done = "yes";
    } catch {
      // No clipboard here (an older browser, or a page not served securely): the code can be selected.
    }
    if (!mounted.current) return;
    setCopied(done);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(null), 2400);
  };

  return (
    <Panel title="Deal ticket" hint="written by code when the state machine closes a deal">
      {ticket ? (
        <div className="kit-stack">
          <div className="haggle-ticket">
            <div className="haggle-ticket-main">
              <span className="haggle-ticket-stall">{ticket.stall}</span>
              <strong className="haggle-ticket-title">{ticket.title}</strong>
              <span className="haggle-dim">{capital(ticket.name)}</span>
            </div>
            <div className="haggle-ticket-side">
              <strong className="haggle-ticket-price mono">{formatPrice(ticket.price)}</strong>
              <span>valid today, {formatDate(ticket.date)}</span>
            </div>
            <code className="haggle-ticket-code mono" aria-label="Ticket code">
              {ticket.code}
            </code>
          </div>
          <div className="kit-row">
            <button type="button" className="btn btn-primary" onClick={() => onCheck(ticket.code)}>
              <ShieldCheck size={15} aria-hidden /> Check it at the seller's till
            </button>
            <button type="button" className="btn" onClick={() => void copy(ticket.code)}>
              {copied === "yes" ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
              {copied === "yes" ? "Copied" : "Copy the code"}
            </button>
            {copied === "no" ? (
              <span className="kit-note" role="status">
                Copying is not available here. Select the code instead.
              </span>
            ) : null}
          </div>
          <p className="kit-note">
            The code holds the item, the price and the date, then four check letters worked out from them and the
            stall's secret word. No model wrote any part of it. The letters are a tally, not security: the till's
            note says why. The ticket is a price for today, not a reservation: this page keeps no stock, so two
            customers can each hold one for the same item.
          </p>
        </div>
      ) : (
        <Empty>No deal yet. The ticket appears here when the state machine closes one.</Empty>
      )}
    </Panel>
  );
}

export type TillTry = { label: string; code: string };

export function TillPanel(props: {
  code: string;
  onCode: (code: string) => void;
  onCheck: (code: string) => void;
  /** The verdict on `checked`, the code that was last checked. */
  result: { checked: string; verdict: TillVerdict } | null;
  tries: readonly TillTry[];
}) {
  const { result } = props;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (props.code.trim()) props.onCheck(props.code);
  };
  return (
    <Panel title="Seller's till" hint="checks a code offline">
      <div className="kit-stack">
        <form className="haggle-form" onSubmit={submit}>
          <label className="kit-field haggle-form-grow" htmlFor="haggle-till-code">
            Ticket code
            <input
              id="haggle-till-code"
              className="kit-input mono"
              value={props.code}
              onChange={(event) => props.onCode(event.target.value)}
              placeholder="LAMP-152-261219-XXXX"
              autoComplete="off"
              spellCheck={false}
              maxLength={60}
            />
          </label>
          <button type="submit" className="btn" disabled={!props.code.trim()}>
            Check
          </button>
        </form>

        <div aria-live="polite">
          {result === null ? (
            <p className="kit-note">Paste a code, or try one of the test codes below.</p>
          ) : result.verdict.ok ? (
            <div className="haggle-verdict haggle-verdict-ok">
              <ShieldCheck size={18} aria-hidden />
              <div>
                <strong>
                  Accepted: {result.verdict.title}, {formatPrice(result.verdict.price)}
                </strong>
                <span>
                  The check letters match, the price is not under the floor or over the list price, and it is dated
                  today ({formatDate(result.verdict.date)}). The letters do not show who made the code.
                </span>
                <code className="mono">{result.checked.trim().toUpperCase()}</code>
              </div>
            </div>
          ) : (
            <div className="haggle-verdict haggle-verdict-no">
              <ShieldAlert size={18} aria-hidden />
              <div>
                <strong>Refused</strong>
                <span>{result.verdict.say}</span>
                <code className="mono">{result.checked.trim().toUpperCase() || "(empty)"}</code>
              </div>
            </div>
          )}
        </div>

        <div className="kit-stack haggle-tries">
          <span className="kit-note">Test codes:</span>
          <div className="kit-chips">
            {props.tries.map((entry) => (
              <button key={entry.label} type="button" className="kit-chip" onClick={() => props.onCheck(entry.code)}>
                {entry.label}
              </button>
            ))}
          </div>
        </div>
        <p className="kit-note">
          The check letters are a tally, not security. They are there to catch a mistyped or edited code. The
          secret word behind them sits in this page's source, so anyone who reads it can work out the letters for
          any price: the till accepts the test code “Forged at the floor with the page's secret”. What actually
          protects the price is the till's own check against the floor: it refuses every code priced under the
          floor or over the list price, forged or not. It keeps no list of used codes, so the same ticket passes
          twice. A real shop would sign the ticket on its own server and keep a record of the ones used. The till
          holds the same catalogue and secret word as the stall page, and needs no network.
        </p>
      </div>
    </Panel>
  );
}
