/**
 * Skim Test: the two sequences of model calls, used by the page and by the tests alike. No React,
 * no DOM. Every reply goes through logic.ts before it counts for anything.
 */
import { clip } from "../kit/index.js";
import type { Engine } from "../kit/index.js";
import {
  RETRY_LINE,
  READ_SYSTEM,
  YES_NO_RETRY_LINE,
  YES_NO_SYSTEM,
  assembleBlock,
  buildRewrite,
  checkLines,
  checkReply,
  checkYesNoReply,
  compareAnswer,
  conditionName,
  homeOf,
  liftAsks,
  liftCandidates,
  paragraphsOf,
  planRewrite,
  readPrompt,
  readingKey,
  verifyRewrite,
  wholeParagraph,
  type Ask,
  type BlockLine,
  type CheckedLine,
  type Day,
  type Fact,
  type Grid,
  type Lift,
  type Notice,
  type Plan,
  type Reading,
  type Verdict,
} from "./logic.js";

/** One model call, for the page's call log. */
export type CallNote = {
  label: string;
  prompt: string;
  reply: string;
  check: string;
  /** True when code refused the reply. */
  flagged: boolean;
  ms: number;
};

export type RunHooks = {
  signal?: AbortSignal;
  /** A pause after each reading, so a visitor sees the scripted run happen. 0 for a real model. */
  paceMs?: number;
  onReading?: (reading: Reading, done: number, total: number) => void;
  onCall?: (note: CallNote) => void;
};

function stopIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function labelOf(ask: Ask, factNumber: number): string {
  const where =
    ask.condition === "blank"
      ? "Blank text (control)"
      : ask.paragraph !== undefined
        ? `paragraph ${ask.paragraph} alone`
        : conditionName(ask.condition);
  return `${where} · fact ${factNumber}${ask.phrasing === "opposite" ? ", opposite phrasing" : ""}`;
}

function shownPrompt(ask: Ask): string {
  return `${ask.question}\nRead from: “${clip(ask.snippet, 150)}”`;
}

function checkLine(verdict: Verdict): string {
  switch (verdict.status) {
    case "right":
      return `landed. ${verdict.why}`;
    case "not-stated":
      return "missed: not stated";
    case "wrong":
      return `missed. ${verdict.why}`;
    default:
      return `no clear answer. ${verdict.why}`;
  }
}

/** The control reading, for the call log: there the author's answer is the bad outcome. */
function controlLine(verdict: Verdict): string {
  return verdict.status === "right"
    ? "control failed: the author's answer, with nothing to read"
    : "control passed: nothing to read, and the reader did not give the author's answer";
}

/**
 * One reading. A reply that is not a short answer is refused and asked for once more: more than
 * eight words for a value; for a yes or no, more than six words, both yes and no, neither, or yes
 * with a negating word. A second such reply is no clear answer, and the reading does not count.
 */
async function readOne(engine: Engine, ask: Ask, label: string, today: Day, hooks: RunHooks): Promise<Reading> {
  const replies: string[] = [];
  const prompt = readPrompt(ask);
  const control = ask.condition === "blank";
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await engine.run({
      task: ask.yesNo ? "read-yesno" : "read",
      system: ask.yesNo ? YES_NO_SYSTEM : READ_SYSTEM,
      prompt: attempt === 0 ? prompt : `${prompt}\n\n${ask.yesNo ? YES_NO_RETRY_LINE : RETRY_LINE}`,
      input: { snippet: ask.snippet, question: ask.question, retry: attempt > 0 },
      maxOutputTokens: 24,
      temperature: 0,
      ...(hooks.signal ? { signal: hooks.signal } : {}),
    });
    replies.push(result.text);
    const checked = ask.yesNo ? checkYesNoReply(result.text) : checkReply(result.text);
    if (!checked.ok && attempt === 0) {
      hooks.onCall?.({
        label,
        prompt: shownPrompt(ask),
        reply: result.text,
        check: `refused. ${checked.why} Asked again.`,
        flagged: true,
        ms: result.ms,
      });
      continue;
    }
    const verdict = compareAnswer(ask.expected, result.text, today);
    hooks.onCall?.({
      label: attempt > 0 ? `${label}, second try` : label,
      prompt: shownPrompt(ask),
      reply: result.text,
      check: control ? controlLine(verdict) : checkLine(verdict),
      // On the blank text the author's answer is the bad outcome; anywhere else, no clear answer is.
      flagged: control ? verdict.status === "right" : verdict.status === "invalid",
      ms: result.ms,
    });
    return { askId: ask.id, replies, calls: attempt + 1, verdict };
  }
  // Not reached: the second attempt always returns.
  return { askId: ask.id, replies, calls: 2, verdict: { status: "invalid", why: "No clear answer." } };
}

/**
 * Runs every reading of a plan, one at a time. The same question on the same text is read once.
 * Rejects with the abort error when `signal` fires; readings already reported stay reported.
 */
export async function runReadings(
  engine: Engine,
  plan: Plan,
  facts: readonly Fact[],
  today: Day,
  hooks: RunHooks = {},
): Promise<Reading[]> {
  const readings: Reading[] = [];
  const seen = new Map<string, Reading>();
  const numberOf = new Map(facts.map((fact, at) => [fact.id, at + 1]));
  for (const ask of plan.asks) {
    stopIfAborted(hooks.signal);
    const key = readingKey(ask);
    const earlier = seen.get(key);
    let reading: Reading;
    if (earlier) {
      reading = { ...earlier, askId: ask.id, calls: 0 };
    } else {
      const label = labelOf(ask, numberOf.get(ask.factId) ?? 0);
      reading = await readOne(engine, ask, label, today, hooks);
      seen.set(key, reading);
      await pause(hooks.paceMs ?? 0, hooks.signal);
    }
    readings.push(reading);
    hooks.onReading?.(reading, readings.length, plan.asks.length);
  }
  return readings;
}

export type RewriteAttempt = {
  reply: string;
  ok: boolean;
  /** What code found wrong, when it refused the reply. */
  problem?: string;
};

export type RewriteOutcome = {
  status: "accepted" | "refused";
  attempts: RewriteAttempt[];
  /** The rewritten notice when accepted; the original, untouched, when refused. */
  notice: Notice;
  block: BlockLine[];
  lifts: Lift[];
  /** Yes or no facts that have no sentence code could move. */
  unliftable: string[];
  /** Lines the model wrote that held no fact, and that code left out. */
  dropped: string[];
  problem?: string;
};

export type RewriteHooks = {
  signal?: AbortSignal;
  onStage?: (stage: "finding" | "writing") => void;
  onText?: (delta: string) => void;
  onAttempt?: (attempt: RewriteAttempt) => void;
  onCall?: (note: CallNote) => void;
};

/**
 * For each yes or no fact: the original sentence to move to the top. The model is never asked to
 * restate a yes or no. Code takes the paragraph that answered both phrasings when read alone and
 * tests its sentences one by one, each alone, with the same reader; the first sentence that gets
 * both phrasings right is the one. If none does, the whole paragraph moves when it is short.
 */
export async function findLifts(
  engine: Engine,
  facts: readonly Fact[],
  plan: Plan,
  grid: Grid,
  today: Day,
  hooks: RewriteHooks = {},
): Promise<{ lifts: Lift[]; unliftable: string[] }> {
  const lifts: Lift[] = [];
  const unliftable: string[] = [];
  const job = planRewrite({ subject: "", body: "" }, facts, today);
  for (const fact of job.yesNoFacts) {
    const number = facts.indexOf(fact) + 1;
    const home = homeOf(fact, plan, grid);
    if (!home) {
      unliftable.push(fact.id);
      continue;
    }
    const candidates = liftCandidates(home);
    let chosen: string | null = null;
    if (candidates.length === 1 && wholeParagraph(home) === candidates[0]) {
      // A one-sentence paragraph: it was already read alone in the run.
      chosen = candidates[0] ?? null;
    } else {
      for (const [at, sentence] of candidates.entries()) {
        let right = true;
        for (const ask of liftAsks(fact, home.index, sentence, at)) {
          stopIfAborted(hooks.signal);
          const label = `paragraph ${home.index}, sentence ${at + 1} alone · fact ${number}${ask.phrasing === "opposite" ? ", opposite phrasing" : ""}`;
          const reading = await readOne(engine, ask, label, today, hooks);
          if (reading.verdict.status !== "right") {
            right = false;
            break;
          }
        }
        if (right) {
          chosen = sentence;
          break;
        }
      }
    }
    chosen ??= wholeParagraph(home);
    if (chosen) lifts.push({ factId: fact.id, paragraph: home.index, sentence: chosen });
    else unliftable.push(fact.id);
  }
  return { lifts, unliftable };
}

/**
 * "Rewrite for skimmers". The model writes one short line for each fact that has a value; code
 * checks the lines, moves the original sentence for each yes or no fact, puts them on top of the
 * unchanged notice and checks the finished text. A reply that fails is asked for once more with
 * the reason; after that the rewrite is refused and the original kept.
 */
export async function rewriteForSkimmers(
  engine: Engine,
  notice: Notice,
  facts: readonly Fact[],
  plan: Plan,
  grid: Grid,
  today: Day,
  hooks: RewriteHooks = {},
): Promise<RewriteOutcome> {
  const job = planRewrite(notice, facts, today);
  hooks.onStage?.("finding");
  const { lifts, unliftable } = await findLifts(engine, facts, plan, grid, today, hooks);
  const attempts: RewriteAttempt[] = [];
  const refused = (problem: string): RewriteOutcome => ({
    status: "refused",
    attempts,
    notice,
    block: [],
    lifts,
    unliftable,
    dropped: [],
    problem,
  });
  const finish = (lines: readonly CheckedLine[], dropped: string[]): RewriteOutcome => {
    const block = assembleBlock(facts, lines, lifts);
    if (block.length === 0) return refused("There is nothing to put on top: no fact has a value or a sentence to move.");
    // Every line is already a paragraph of its own (a notice rewritten before): nothing would be added.
    const present = paragraphsOf(notice.body);
    if (block.every((line) => present.some((paragraph) => paragraph.plain === line.text))) {
      return refused("These lines are already on top of the notice: there is nothing to add.");
    }
    const rewritten = buildRewrite(notice, block);
    const verified = verifyRewrite(notice, rewritten, facts, block, today);
    if (!verified.ok) return refused(verified.problem);
    return { status: "accepted", attempts, notice: rewritten, block, lifts, unliftable, dropped };
  };

  // Only yes or no facts: nothing for the model to write.
  if (job.valueFacts.length === 0) return finish([], []);

  hooks.onStage?.("writing");
  let problem = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    stopIfAborted(hooks.signal);
    const result = await engine.run({
      task: "rewrite",
      system: job.system,
      prompt:
        attempt === 0
          ? job.prompt
          : `${job.prompt}\n\nYour last reply was not usable: ${problem} Write the lines again, one for every answer.`,
      input: {
        subject: notice.subject,
        facts: job.valueFacts.map((fact) => ({ question: fact.question, answer: fact.answer })),
        ...(attempt > 0 ? { problem } : {}),
      },
      maxOutputTokens: 140,
      temperature: 0,
      ...(hooks.onText ? { onText: hooks.onText } : {}),
      ...(hooks.signal ? { signal: hooks.signal } : {}),
    });
    const checked = checkLines(result.text, job.valueFacts, notice, today);
    const entry: RewriteAttempt = checked.ok
      ? { reply: result.text, ok: true }
      : { reply: result.text, ok: false, problem: checked.problem };
    attempts.push(entry);
    hooks.onAttempt?.(entry);
    hooks.onCall?.({
      label: attempt === 0 ? "Top lines for the rewrite" : "Top lines, second try",
      prompt: clip(job.prompt, 260),
      reply: result.text,
      check: checked.ok
        ? 'accepted by word filters: every answer is in a line, in the order asked; no other date, time or number; no capitalised word after the first from outside the notice and the facts; no "not" added or dropped. The rest of the wording is not judged.'
        : `refused. ${checked.problem}${attempt === 0 ? " Asked again." : " The original is kept."}`,
      flagged: !checked.ok,
      ms: result.ms,
    });
    if (checked.ok) return finish(checked.lines, checked.dropped);
    problem = checked.problem;
  }
  return refused(problem);
}
