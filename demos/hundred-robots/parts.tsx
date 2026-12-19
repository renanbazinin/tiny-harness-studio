/**
 * The pieces of the page: the floor of robots, the ticker, the tally, the merge notes, the board,
 * the teams and the strip of strangest answers. They only draw what they are given.
 *
 * Violet is what the model wrote, green what code counted or checked, amber what code refused.
 */
import { Check, X } from "lucide-react";
import { Badge, By, clip } from "../kit/index.js";
import { personaOf } from "./data.js";
import {
  BOARD_SIZE,
  MAX_STRIKES,
  MERGE_CALLS_MAX,
  REFUSAL_LABEL,
  describeTurn,
  pollSummary,
  printable,
  tallyProblem,
  answersOf,
  type Bucket,
  type Game,
  type MergeNote,
  type Oddity,
  type Robot,
  type Tile,
  type TileDetail,
} from "./logic.js";
import type { FeedItem } from "./view.js";

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** A reply code threw out is shown cut at this many characters: it may be a whole paragraph. */
const RAW_MAX = 140;

function seatTitle(robot: Robot, hide: boolean): string {
  const who = `Robot ${robot.index + 1}, ${personaOf(robot.persona).short}`;
  if (robot.status === "waiting") return `${who}: not asked yet`;
  if (robot.status === "asking") return `${who}: being asked`;
  if (robot.status === "dropped") {
    const last = robot.thrown[robot.thrown.length - 1];
    return `${who}: dropped${last ? ` (${REFUSAL_LABEL[last.reason]}, twice)` : ""}`;
  }
  return hide ? `${who}: answered` : `${who}: "${robot.text}"${robot.thrown.length > 0 ? " (second try)" : ""}`;
}

/**
 * Every robot in its seat. A face lights up violet when its answer is counted and amber when the
 * robot is dropped; after the round, `ranks` prints the place of its answer on the board.
 */
export function Floor(props: { robots: readonly Robot[]; ranks?: ReadonlyMap<number, number>; hide: boolean }) {
  const summary = pollSummary(props.robots);
  return (
    <div
      className="hundred-floor"
      role="img"
      aria-label={`${summary.answered} of ${summary.seats} robots have answered, ${summary.dropped} dropped`}
    >
      {props.robots.map((robot) => {
        const rank = props.ranks?.get(robot.index);
        const retried = robot.status === "answered" && robot.thrown.length > 0;
        return (
          <span
            key={robot.index}
            className={`hundred-bot hundred-bot-${robot.status}${retried ? " hundred-bot-retried" : ""}${rank ? " hundred-bot-ranked" : ""}`}
            title={seatTitle(robot, props.hide)}
          >
            {rank ? rank : null}
          </span>
        );
      })}
    </div>
  );
}

/** What the faces mean, each with how many robots wear it now. */
export function FloorLegend({ robots, ranked }: { robots: readonly Robot[]; ranked: boolean }) {
  const summary = pollSummary(robots);
  return (
    <ul className="hundred-legend" aria-label="What the faces mean, and how many of each there are">
      <li>
        <span className="hundred-bot hundred-bot-answered" aria-hidden /> answer counted{" "}
        <span className="mono hundred-green">{summary.answered - summary.retried}</span>
      </li>
      <li>
        <span className="hundred-bot hundred-bot-answered hundred-bot-retried" aria-hidden /> counted on the second try{" "}
        <span className="mono hundred-green">{summary.retried}</span>
      </li>
      <li>
        <span className="hundred-bot hundred-bot-dropped" aria-hidden /> dropped after two unusable replies: no answer{" "}
        <span className="mono hundred-amber">{summary.dropped}</span>
      </li>
      {ranked ? (
        <li>
          <span className="hundred-bot hundred-bot-answered hundred-bot-ranked" aria-hidden>
            1
          </span>{" "}
          its answer's place on the board
        </li>
      ) : null}
    </ul>
  );
}

/** The latest replies, newest first: what a robot wrote and what code did with it. */
export function Feed({ items, hide }: { items: readonly FeedItem[]; hide: boolean }) {
  if (items.length === 0) return <p className="kit-note">The replies appear here as they come in.</p>;
  return (
    <ul className="hundred-feed" aria-label="Latest replies, newest first">
      {items.map((item) => (
        <li key={item.id} className={`hundred-feed-${item.tone}`}>
          <span className="hundred-feed-who">
            <span className="mono">#{item.robot + 1}</span> {personaOf(item.persona).short}
          </span>
          <span className="hundred-said">{hide ? "answer hidden" : item.text.trim() === "" ? "(nothing)" : clip(item.text, RAW_MAX)}</span>
          <span className="hundred-feed-note">{item.note}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The tally: one bar a bucket, most robots first. The words are the model's, the counts are
 * code's, and the line under it checks that the counts sum to the robots that answered.
 */
export function Tally(props: { buckets: readonly Bucket[]; robots: readonly Robot[]; tiles?: readonly Tile[]; limit?: number }) {
  const { buckets, robots } = props;
  const limit = props.limit ?? 10;
  const answers = answersOf(robots);
  if (buckets.length === 0) return <p className="kit-note">No answers counted yet.</p>;
  const top = buckets[0]?.count ?? 1;
  const shown = buckets.slice(0, limit);
  const rest = buckets.slice(limit);
  const restCount = rest.reduce((sum, bucket) => sum + bucket.count, 0);
  const problem = tallyProblem(buckets, answers);
  const onBoard = new Map((props.tiles ?? []).map((tile) => [tile.bucketId, tile.rank]));
  return (
    <div className="hundred-tally">
      <ol className="hundred-bars">
        {shown.map((bucket) => (
          <li key={bucket.id} className="hundred-bar">
            <span className="hundred-bar-label">
              {bucket.label}
              {onBoard.has(bucket.id) ? <span className="hundred-bar-rank mono">{onBoard.get(bucket.id)}</span> : null}
            </span>
            <span className="hundred-bar-track" aria-hidden>
              <span style={{ inlineSize: `${Math.max(4, Math.round((bucket.count / top) * 100))}%` }} />
            </span>
            <span className="hundred-bar-count mono">{bucket.count}</span>
          </li>
        ))}
      </ol>
      {rest.length > 0 ? (
        <p className="kit-note">
          And {plural(rest.length, "more answer")} from {plural(restCount, "robot")}: {rest.slice(0, 8).map((bucket) => bucket.label).join(", ")}
          {rest.length > 8 ? ", …" : ""}
        </p>
      ) : null}
      <p className={problem ? "hundred-sum hundred-sum-bad" : "hundred-sum"} role="status">
        {problem ? (
          problem
        ) : (
          <>
            <Check size={13} aria-hidden /> {answers.length} counted in {plural(buckets.length, "group")} = {plural(answers.length, "robot")}{" "}
            that answered
          </>
        )}
      </p>
    </div>
  );
}

/** What was merged and why: code's own folds first, then each pair the judge was asked about. */
export function MergeNotes(props: { notes: readonly MergeNote[]; left: number; unchecked: number; calls: number; busy: boolean }) {
  const code = props.notes.filter((note) => note.kind === "code");
  const model = props.notes.filter((note) => note.kind === "model");
  return (
    <div className="kit-stack">
      {code.length > 0 ? (
        <ul className="hundred-merges" aria-label="Wordings code merged on its own">
          {code.map((note, i) =>
            note.kind === "code" ? (
              <li key={i}>
                <By who="code">code merged</By>
                <span className="hundred-said">{note.forms.map((form) => `"${form}"`).join(", ")}</span>
                <span className="hundred-merge-into">
                  → <strong>{note.label}</strong> <span className="mono hundred-green">{note.count}</span>
                </span>
              </li>
            ) : null,
          )}
        </ul>
      ) : null}
      {model.length > 0 ? (
        <ul className="hundred-merges" aria-label="Pairs the model judged">
          {model.map((note, i) =>
            note.kind === "model" ? (
              <li key={i}>
                <span>
                  <span className="hundred-said">"{note.a}"</span> <span className="mono hundred-dim">{note.countA}</span> and{" "}
                  <span className="hundred-said">"{note.b}"</span> <span className="mono hundred-dim">{note.countB}</span>
                </span>
                {note.clear ? (
                  <Badge tone="violet">model: {note.merged ? "yes" : "no"}</Badge>
                ) : (
                  <Badge tone="amber">no clear yes or no</Badge>
                )}
                {note.merged ? <Badge tone="emerald">merged: {note.countA + note.countB}</Badge> : <Badge tone="quiet">kept apart</Badge>}
                {note.retried ? <span className="kit-note">first reply was neither, asked again</span> : null}
              </li>
            ) : null,
          )}
        </ul>
      ) : props.busy ? null : (
        <p className="kit-note">No two answers looked alike enough to ask the model about.</p>
      )}
      <p className="kit-note">
        Code merges what differs only in case, articles, plurals or spacing, and a long word one letter off when a single robot
        wrote it that way. These are spelling rules for English, not understanding: they can fold two different things, such as
        "desert" into "dessert". The model is asked yes or no about pairs that look alike, for at most {MERGE_CALLS_MAX} calls
        ({props.calls} used), and only a clear yes merges: a reply that says yes and does not also say no or not.{" "}
        {props.left > 0 ? `${plural(props.left, "more look-alike pair")} stayed apart when the calls ran out. ` : ""}
        {props.unchecked > 0 ? `${plural(props.unchecked, "pair")} stayed apart because the merge was stopped. ` : ""}
        In this tally two different words for one thing, such as sofa and couch, stay apart: code has no dictionary, and the
        model is asked only about pairs that look alike. A guess is different: when its spelling settles nothing, the model is
        asked yes or no tile by tile, so a synonym can turn a tile over on the model's word alone.
      </p>
    </div>
  );
}

/**
 * What is behind a turned-over tile: every wording merged into it, and who merged them. Code folds
 * wordings by spelling alone; two of code's groups are in one tile only on the model's yes.
 */
function TileMore({ detail }: { detail: TileDetail }) {
  const wordings = detail.groups.reduce((sum, group) => sum + group.forms.length, 0);
  /** True when code folded two wordings somewhere in this tile; false when every merge in it is the model's. */
  const codeFolded = detail.groups.some((group) => group.forms.length > 1);
  return (
    <details className="hundred-tile-more">
      <summary>
        {wordings === 1
          ? "One wording, nothing merged"
          : `${wordings} wordings, merged by ${detail.by === "code" ? "code" : codeFolded ? "code and the model" : "the model"}`}
      </summary>
      <ul className="hundred-tile-groups" aria-label={`What was merged into "${detail.label}"`}>
        {detail.groups.map((group) => (
          <li key={group.id}>
            <span className="hundred-said">
              {group.forms.map((form, i) => (
                <span key={form.text}>
                  {i > 0 ? ", " : ""}"{form.text}" <span className="mono hundred-dim">{form.count}</span>
                  {form.replies ? (
                    <span className="hundred-dim"> (written as {form.replies.map((reply) => `"${clip(reply, RAW_MAX)}"`).join(", ")})</span>
                  ) : null}
                </span>
              ))}
            </span>
            {group.forms.length > 1 ? (
              <By who="code">code merged by spelling: {group.count}</By>
            ) : (
              <Badge tone="quiet">one wording: {group.count}</Badge>
            )}
          </li>
        ))}
        {detail.joins.map((join, i) => (
          <li key={`join-${i}`}>
            <Badge tone="violet">model: yes</Badge>
            <span>
              "{join.a}" and "{join.b}" name the same thing
              {join.retried ? " (its first reply was neither yes nor no, so it was asked again)" : ""}. Code logged the yes and
              added the counts.
            </span>
          </li>
        ))}
      </ul>
      <p className="kit-note">
        {detail.by === "model"
          ? "Each line is a group code folded by spelling alone. Two lines are in one tile only because the model said yes, so a wrong yes makes a wrong tile."
          : wordings > 1
            ? "Code folded these by spelling alone: case, articles, plurals and spacing set aside, or a long word one letter off that a single robot wrote. The model merged nothing into this tile."
            : "Every robot behind this tile wrote it the same way."}{" "}
        Wordings are shown as code read them out of each reply.{" "}
        {detail.untouched
          ? 'Where a reply said more than that, "written as" gives it as the model wrote it.'
          : "The replies as the model wrote them show here once the round is over: before that, one could name a tile that is still hidden."}
      </p>
    </details>
  );
}

/**
 * The board: the top answers, hidden until a team finds them or the round ends. With `details`, a
 * turned-over tile can be opened to show what was merged into it; a hidden tile never can.
 */
export function Board(props: { game: Game; names: readonly [string, string]; details?: ReadonlyMap<string, TileDetail> }) {
  const { game, names } = props;
  return (
    <ol className={game.tiles.length <= 3 ? "hundred-board hundred-board-short" : "hundred-board"}>
      {game.tiles.map((tile, i) => {
        const by = game.revealed[i] ?? null;
        const state = by === null ? "hidden" : by === "end" ? "late" : "found";
        return (
          <li key={tile.bucketId} className={`hundred-tile hundred-tile-${state}`}>
            <span className="hundred-tile-rank mono">{tile.rank}</span>
            {by === null ? (
              <span className="hundred-tile-blank">
                <span className="sr-only">Hidden answer</span>
              </span>
            ) : (
              <>
                <span className="hundred-tile-label">
                  {tile.label}
                  <span className="hundred-tile-by">{by === "end" ? "not found" : `found by ${names[by]}`}</span>
                </span>
                <span className="hundred-tile-points mono" title={`${plural(tile.points, "robot")} gave this answer`}>
                  {tile.points}
                </span>
                {props.details?.has(tile.bucketId) ? <TileMore detail={props.details.get(tile.bucketId)!} /> : null}
              </>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** Six blank tiles, before there is a board. */
export function BlankBoard() {
  return (
    <ol className="hundred-board hundred-board-blank" aria-label="The board is empty until the robots have answered">
      {Array.from({ length: BOARD_SIZE }, (_, i) => (
        <li key={i} className="hundred-tile hundred-tile-hidden">
          <span className="hundred-tile-rank mono">{i + 1}</span>
          <span className="hundred-tile-blank" />
        </li>
      ))}
    </ol>
  );
}

/** The two teams' match scores, who guesses now, the pot and the strikes. */
export function Scoreboard(props: { game: Game; names: readonly [string, string]; clock: number | null }) {
  const { game, names } = props;
  const live = game.stage !== "over";
  return (
    <div className="kit-stack">
      <div className="hundred-teams">
        {([0, 1] as const).map((team) => {
          const up = live && game.control === team;
          return (
            <div key={team} className={`hundred-team${up ? " hundred-team-up" : ""}`}>
              <span className="hundred-team-name">{names[team]}</span>
              <span className="hundred-team-score mono">{game.scores[team]}</span>
              {up ? (
                <Badge tone="accent">{game.stage === "steal" ? "one guess to steal" : "guessing"}</Badge>
              ) : game.banked?.team === team ? (
                <Badge tone="emerald">+{game.banked.points} this round</Badge>
              ) : (
                <span className="hundred-team-idle">{live ? "waiting" : " "}</span>
              )}
            </div>
          );
        })}
      </div>
      <div className="hundred-meter">
        <span>
          Pot <strong className="mono hundred-green">{game.pot}</strong>
        </span>
        <span className="hundred-strikes" role="img" aria-label={`${game.strikes} of ${MAX_STRIKES} strikes`}>
          {Array.from({ length: MAX_STRIKES }, (_, i) => (
            <span key={i} className={i < game.strikes ? "hundred-strike hundred-strike-on" : "hundred-strike"}>
              <X size={13} aria-hidden />
            </span>
          ))}
        </span>
        {props.clock !== null ? (
          <span className={props.clock <= 5 ? "mono hundred-amber" : "mono"} role="timer" aria-label={`${props.clock} seconds left`}>
            {props.clock} s
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** The earlier guesses of the round, newest first. The latest one is the verdict the page shows above. */
export function TurnList({ game, names }: { game: Game; names: readonly [string, string] }) {
  const turns = game.turns
    .map((turn, i) => ({ turn, i }))
    .slice(0, -1)
    .reverse();
  if (turns.length === 0) return null;
  return (
    <div className="kit-stack">
      <h3 className="hundred-sub">Earlier guesses</h3>
      <ol className="hundred-turns" aria-label="Earlier guesses, newest first" tabIndex={turns.length > 6 ? 0 : undefined}>
        {turns.map(({ turn, i }) => {
          const told = describeTurn(turn, game.tiles, names);
          return (
            <li key={i} className={`hundred-turn hundred-turn-${told.tone}`}>
              <span className="hundred-turn-team">{names[turn.team]}</span>
              <span>{told.text}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/**
 * The replies code threw out, robot by robot: what was written, why it did not count, and what
 * came of the robot. A reply thrown out for a crude word is not printed.
 */
export function Thrown({ robots }: { robots: readonly Robot[] }) {
  const caught = robots.filter((robot) => robot.thrown.length > 0);
  if (caught.length === 0) return <p className="kit-note">Every reply was a usable answer this time: nothing was thrown out.</p>;
  return (
    // A long list scrolls, so it takes the focus for the arrow keys.
    <ul className="hundred-thrown" aria-label="Replies code threw out" tabIndex={caught.length > 5 ? 0 : undefined}>
      {caught.map((robot) => (
        <li key={robot.index}>
          <span className="hundred-feed-who">
            <span className="mono">#{robot.index + 1}</span> {personaOf(robot.persona).short}
          </span>
          <span className="hundred-thrown-replies">
            {robot.thrown.map((thrown, i) => (
              <span key={i} className="hundred-thrown-reply">
                <span className="hundred-said">
                  {thrown.reason === "crude"
                    ? printable(thrown.raw, thrown.reason)
                    : thrown.raw.trim() === ""
                      ? "(nothing)"
                      : `"${clip(thrown.raw, RAW_MAX)}"`}
                </span>
                <Badge tone="amber">{REFUSAL_LABEL[thrown.reason]}</Badge>
              </span>
            ))}
          </span>
          {robot.status === "answered" ? (
            <span className="hundred-green">
              asked once more, then counted: <span className="hundred-said">"{robot.text}"</span>
            </span>
          ) : (
            <span className="hundred-amber">asked once more, unusable again: dropped, not counted (no answer)</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The answers only one robot gave. */
export function Strangest({ oddities }: { oddities: readonly Oddity[] }) {
  if (oddities.length === 0) {
    return <p className="kit-note">Every answer off the board was given by at least two robots this time.</p>;
  }
  return (
    <ul className="hundred-odd">
      {oddities.map((odd) => (
        <li key={odd.robot}>
          <span className="hundred-said">{odd.text}</span>
          <span className="hundred-odd-who">
            <span className="mono">#{odd.robot + 1}</span> {personaOf(odd.persona).short}
          </span>
        </li>
      ))}
    </ul>
  );
}
