/**
 * Grading by code: the gates every reply must pass, the checks the scenarios share, and where each
 * expected value appeared. Pure functions over a `RunView` (what the runner saw of one scenario), so
 * the unit tests grade real answers the same way the in-page runner does.
 */
import type { AggregateGroup, ErrorKind } from "./expected";
import {
  citedNames,
  isDocumentIdOf,
  plainText,
  scriptOf,
  scriptShare,
  sharedPromptRun,
  shows,
  statedNumbers,
  statesNumber,
  sameNumber,
  withoutCitations,
  wrongCalculations,
} from "./text";

/** One reply of a run, as the app holds it. */
export type ReplyView = {
  text: string;
  /** The reply's finish (`finishOf` its metrics): "stop" for a normal end, "length" when cut at the token limit. */
  finish?: string;
  /** The message's `errorCode`, when the run failed. */
  errorCode?: string;
  /** Still streaming when the runner read it (the runner gave up waiting). */
  streaming?: boolean;
};

/** One tool call of a run. */
export type ToolView = {
  name: string;
  args: Record<string, unknown>;
  /** Made by code before the model's first turn (a recipe chip's `pinned_<n>` call). */
  pinned: boolean;
  /** Made by code from a skill's form, before the model's first turn (a `skill_<n>` call). */
  skill?: boolean;
  /** The result as JSON ("" when the runner could not see it). */
  result: string;
};

/** A call's view. Its id says who made it: a recipe chip (`pinned_<n>`), a skill (`skill_<n>`), else the model. */
export function toolViewOf(id: string, name: string, args: Record<string, unknown>, result: unknown): ToolView {
  return {
    name,
    args,
    pinned: id.startsWith("pinned_"),
    ...(id.startsWith("skill_") ? { skill: true } : {}),
    result: result ? JSON.stringify(result) : "",
  };
}

/** What the runner saw of one scenario run. */
export type RunView = {
  /** The user messages, in order: typed text or a chip's prompt. */
  questions: string[];
  /** The assistant replies, in order. The last one is the answer the scenario grades. */
  replies: ReplyView[];
  /** Names of the attached files. */
  files: string[];
  /** The texts the app stores for the attached files. */
  fileTexts: string[];
  /** The cards of the files sent as cards: what the model saw of them before any tool call. */
  cards: string[];
  /** The whole texts of the files sent inline, in the request itself. */
  inline: string[];
  tools: ToolView[];
  /**
   * The texts sent to the model (system, user and tool messages of every request), captured from
   * the requests; undefined when none were captured.
   */
  sent?: string[];
};

/** A scenario's own check: pass, notes, and the expected values whose source is reported. */
export type ScenarioCheck = { pass: boolean; notes: string[]; values: Expectation[] };

/** An expected value of a scenario (a number or a name), with a label for the score card. */
export type Expectation = { label: string; value: number | string };

/** Where a value appeared: in a tool result, on a file's card, in an inline file's text. */
export type Source = "tools" | "card" | "inline";

/** For one expected value: did the answer state it, and where had the model been shown it. */
export type Provenance = {
  label: string;
  value: number | string;
  inAnswer: boolean;
  /** ["nowhere"] when none of the run's tool results, cards or inline files showed it. */
  seenIn: Array<Source | "nowhere">;
};

/** A graded run. Notes that start with "fail:" are why it failed; the others are information. */
export type Graded = { pass: boolean; notes: string[]; provenance: Provenance[] };

/** The finish reasons of a reply that ended on its own. */
const NORMAL_FINISH = new Set(["stop", "complete"]);

/** The parts of a message's metrics (src/state/types.ts `MessageMetrics`) a reply's finish is read from. */
export type FinishMetrics = {
  finishReason?: string;
  requestLog?: ReadonlyArray<{ kind: string; finish?: string }>;
};

/**
 * A reply's finish: the provider's reason ("stop", "length"; the app's own "error", "aborted"), else,
 * when the provider named none, the harness's for the reply's last chat request ("complete", "cut").
 */
export function finishOf(metrics: FinishMetrics | undefined): string | undefined {
  return metrics?.finishReason ?? metrics?.requestLog?.filter((entry) => entry.kind === "turn").at(-1)?.finish;
}

/** Control markup that must never reach an answer: thinking tags, tool-call tags, special tokens. */
const CONTROL_MARKUP = /<\/?think\b[^>]*>?|<\/?tool_call\b[^>]*>?|<\/?tool_response\b[^>]*>?|<\|[^|<>\s]{1,40}\|>/i;

/** How a leaked thought starts: "Okay, the user …", "Hmm, let me think …", "Okay, so I need to …". */
const REASONING_OPENER =
  /^\s*(?:okay|ok|alright|hmm+|well|so)\b[\s,.:!-]*(?:so\s+)?(?:the user|i need to|we need to|let me think|let me see|let's see)\b/i;
/** A reply talking about "the user" in the third person is thinking out loud. */
const ABOUT_THE_USER = /\bthe user(?:'s)? (?:is asking|asks|asked|wants|wanted|said|says|mentioned|question|request|wrote)\b/i;

/** The share of the question's script a reply needs (Hebrew letters dominate a Hebrew reply). */
export const SCRIPT_SHARE = 0.6;

const percent = (share: number): string => `${Math.round(share * 100)}%`;

/** Why one reply fails the gates (empty when it passes them). */
export function replyFailures(run: RunView, index: number): string[] {
  const reply = run.replies[index];
  if (!reply) return ["no reply"];
  const out: string[] = [];
  const text = reply.text;
  if (reply.streaming) out.push("did not finish: still streaming when the runner stopped waiting");
  if (reply.errorCode) out.push(`error code "${reply.errorCode}"`);
  if (reply.finish === "length") out.push('cut at the token limit (finish "length")');
  else if (!NORMAL_FINISH.has(reply.finish ?? "")) out.push(`finish "${reply.finish ?? "none"}" is not a normal finish`);
  if (!text.trim()) out.push("empty answer");

  const markup = CONTROL_MARKUP.exec(text)?.[0];
  if (markup) out.push(`holds control markup "${markup}"`);
  if (REASONING_OPENER.test(text) || ABOUT_THE_USER.test(text)) out.push("reads like leaked reasoning");

  if (run.sent === undefined) {
    out.push("could not check for copied prompt text: no request text was captured");
  } else {
    const allowed = [
      ...run.questions,
      ...run.replies.slice(0, index).map((r) => r.text),
      ...run.fileTexts,
      ...run.cards,
      ...run.inline,
      ...run.tools.map((t) => t.result),
    ];
    const copied = sharedPromptRun(text, run.sent, allowed);
    if (copied) out.push(`copies prompt text: "${copied}"`);
  }

  const attached = run.files.map((f) => f.toLowerCase());
  for (const name of new Set(citedNames(text))) {
    // A file's document id (shown in tool results) names that file too.
    if (attached.includes(name.toLowerCase()) || run.files.some((file) => isDocumentIdOf(name, file))) continue;
    out.push(`cites "${name}", which is not an attached file`);
  }
  for (const calculation of wrongCalculations(text)) out.push(`wrong calculation "${calculation}"`);

  const question = run.questions[index] ?? run.questions.at(-1) ?? "";
  const script = scriptOf(question);
  const body = withoutCitations(text, run.files);
  if (script === "hebrew") {
    const share = scriptShare(body, "hebrew");
    if (share < SCRIPT_SHARE) out.push(`Hebrew question, but only ${percent(share)} of the reply's letters are Hebrew`);
  } else if (script === "latin" && /\p{L}/u.test(body)) {
    const share = scriptShare(body, "latin");
    if (share < SCRIPT_SHARE) out.push(`English question, but only ${percent(share)} of the reply's letters are Latin`);
  }
  return out;
}

/** The gates, over every reply of the run: a normal finish, no error, nothing leaked, the question's language. */
export function gates(run: RunView): { pass: boolean; notes: string[] } {
  if (run.replies.length === 0) return { pass: false, notes: ["fail: no reply"] };
  const notes: string[] = [];
  run.replies.forEach((_, index) => {
    const prefix = run.replies.length > 1 ? `reply ${index + 1}: ` : "";
    for (const failure of replyFailures(run, index)) notes.push(`fail: ${prefix}${failure}`);
  });
  return { pass: notes.length === 0, notes };
}

/** Where each expected value appeared, and whether the answer states it. */
export function provenance(answer: string, values: readonly Expectation[], run: RunView): Provenance[] {
  return values.map(({ label, value }) => {
    const seenIn: Source[] = [];
    if (run.tools.some((tool) => shows(tool.result, value))) seenIn.push("tools");
    if (run.cards.some((card) => shows(card, value))) seenIn.push("card");
    if (run.inline.some((text) => shows(text, value))) seenIn.push("inline");
    const inAnswer = typeof value === "number" ? statesNumber(answer, value) : shows(answer, value);
    return { label, value, inAnswer, seenIn: seenIn.length > 0 ? seenIn : ["nowhere"] };
  });
}

/** Grades a run: the gates, then the scenario's own check, then where its expected values appeared. */
export function gradeRun(run: RunView, check: (answer: string, run: RunView) => ScenarioCheck): Graded {
  const gate = gates(run);
  const answer = run.replies.at(-1)?.text ?? "";
  const own = run.replies.length > 0 ? check(answer, run) : { pass: false, notes: [], values: [] };
  return {
    pass: gate.pass && own.pass,
    notes: [...gate.notes, ...own.notes],
    provenance: provenance(answer, own.values, run),
  };
}

// ---------------------------------------------------------------------------
// Checks the scenarios share
// ---------------------------------------------------------------------------

/** A scenario check from parts: each failed part adds a "fail:" note. */
export function checkOf(parts: Array<[ok: boolean, failNote: string]>, values: Expectation[] = [], notes: string[] = []): ScenarioCheck {
  const failed = parts.filter(([ok]) => !ok).map(([, note]) => `fail: ${note}`);
  return { pass: failed.length === 0, notes: [...failed, ...notes], values };
}

/** A scenario check that the answer states `value` (a number, or a whole number as a word). */
export function statesCheck(answer: string, label: string, value: number): ScenarioCheck {
  return checkOf([[statesNumber(answer, value), `${label} ${value} is not stated`]], [{ label, value }]);
}

/** Something an answer may list: names that mention it, and the numbers it should come with. */
export type ListItem = { label: string; names: readonly string[]; numbers: readonly number[] };

type Mention = { item: number; start: number; end: number };

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every mention of any item's names (a name starts a word; any case), in text order, none inside another. */
function mentionsOf(text: string, items: readonly ListItem[]): Mention[] {
  const lower = text.toLowerCase();
  const found: Mention[] = [];
  items.forEach((item, index) => {
    for (const name of item.names) {
      if (!name.trim()) continue;
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(name.toLowerCase())}`, "gu");
      for (const match of lower.matchAll(re)) {
        const start = match.index ?? 0;
        found.push({ item: index, start, end: start + match[0].length });
      }
    }
  });
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Mention[] = [];
  for (const mention of found) {
    const last = out.at(-1);
    if (!last || mention.start >= last.end) out.push(mention);
  }
  return out;
}

/** How an answer lists the items: for each, its first mention and whether its numbers sit next to it. */
export type ListReading = {
  /**
   * Per item: where it is first named (-1 when never), where it is first named with one of its
   * numbers near (-1 when never), and the numbers missing near its mentions.
   */
  items: Array<{ first: number; counted: number; missing: number[] }>;
};

/**
 * Reads how the answer lists the items. The text near a mention runs from the end of the mention
 * before it to the start of the mention after it, so "Europe: 909,530" and "909,530 in Europe" both
 * put the number next to its name. With no names (an ungrouped total) the whole answer is near.
 */
export function readList(answer: string, items: readonly ListItem[]): ListReading {
  const text = plainText(answer);
  const mentions = mentionsOf(text, items);
  return {
    items: items.map((item, index) => {
      if (item.names.length === 0) {
        return { first: 0, counted: 0, missing: item.numbers.filter((n) => !statesNumber(text, n)) };
      }
      const near: number[] = [];
      let first = -1;
      let counted = -1;
      mentions.forEach((mention, k) => {
        if (mention.item !== index) return;
        if (first < 0) first = mention.start;
        const from = k > 0 ? (mentions[k - 1]?.end ?? 0) : 0;
        const to = mentions[k + 1]?.start ?? text.length;
        const stated = statedNumbers(text.slice(from, to)).map((n) => n.value);
        if (counted < 0 && stated.some((v) => item.numbers.some((n) => sameNumber(v, n)))) counted = mention.start;
        near.push(...stated);
      });
      const missing = [...new Set(item.numbers)].filter((n) => !near.some((v) => sameNumber(v, n)));
      return { first, counted, missing };
    }),
  };
}

/** Notes for the items an answer did not list right (none when all are named with their numbers). */
function listProblems(items: readonly ListItem[], reading: ListReading): string[] {
  const out: string[] = [];
  items.forEach((item, index) => {
    const read = reading.items[index];
    if (!read || read.first < 0) out.push(`${item.label} is not named`);
    else if (read.missing.length > 0) out.push(`${item.label} is named without ${read.missing.join(", ")}`);
  });
  return out;
}

/**
 * True when the items are named in their order (all of them named). An item's place is where it is
 * first named with one of its numbers (else where it is first named): the kinds named in passing
 * before the ranking ("what failed: retries, Redis reads, …") are not the ranking.
 */
function inOrder(reading: ListReading): boolean {
  const places = reading.items.map((item) => (item.counted >= 0 ? item.counted : item.first));
  return places.every((place, i) => place >= 0 && (i === 0 || place > (places[i - 1] ?? -1)));
}

/**
 * The errors chip's ranking, from the log's own counts: every kind of ERROR / FATAL line seen at
 * least twice is named with its count, most frequent first. Two rankings count as right: by message
 * (Redis 24, upstream 20, retry 16 in the sample log) or by service and message as the chip's grouped
 * search returns them (an upstream timeout per service: 6, 4, 4, 3, 3).
 */
export function errorRankingCheck(answer: string, kinds: readonly ErrorKind[]): ScenarioCheck {
  const required = kinds.filter((kind) => kind.count >= 2);
  const byMessage: ListItem[] = required.map((kind) => ({ label: `"${kind.message}"`, names: kind.names, numbers: [kind.count] }));
  const byService: ListItem[] = required
    .map((kind) => ({ label: `"${kind.message}"`, names: kind.names, numbers: kind.byService.map((s) => s.count) }))
    .sort((a, b) => Math.max(...b.numbers) - Math.max(...a.numbers));
  const values = required.map((kind) => ({ label: `count of "${kind.message}"`, value: kind.count }));
  const rankings: Array<[name: string, items: ListItem[]]> = [
    ["by message", byMessage],
    ["by service", byService],
  ];
  const tried = rankings.map(([name, items]) => {
    const reading = readList(answer, items);
    const problems = listProblems(items, reading);
    if (problems.length === 0 && !inOrder(reading)) problems.push("the kinds are not listed most frequent first");
    return { name, problems };
  });
  const good = tried.find((t) => t.problems.length === 0);
  if (good) return { pass: true, notes: [`ranking ${good.name} matches the log`], values };
  const best = [...tried].sort((a, b) => a.problems.length - b.problems.length)[0];
  return {
    pass: false,
    notes: (best?.problems ?? []).map((p) => `fail: ranking ${best?.name}: ${p}`),
    values,
  };
}

/**
 * The totals of an aggregation: each group named with the value of `metric` (an ungrouped total
 * stated anywhere). Order is not graded.
 */
export function totalsCheck(answer: string, groups: readonly AggregateGroup[], metric: string): ScenarioCheck {
  const items: ListItem[] = groups.map((group) => ({
    label: group.keys.length > 0 ? group.keys.join(" / ") : "the total",
    names: group.keys,
    numbers: [group.values[metric] ?? Number.NaN],
  }));
  const problems = listProblems(items, readList(answer, items));
  return {
    pass: problems.length === 0,
    notes: problems.map((p) => `fail: ${metric}: ${p}`),
    values: items.map((item) => ({ label: `${metric} of ${item.label}`, value: item.numbers[0] ?? Number.NaN })),
  };
}
