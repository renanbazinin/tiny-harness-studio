/**
 * The Paper Trail: the sequence of model calls, used by the page and by the tests alike. No React,
 * no DOM. Every reply goes through logic.ts before it counts for anything:
 *
 *   label     askChoice over the labels this sender may have; no label twice leaves it unsorted
 *   sentence  checkNeutral against the message (it starts with the writer's role, its numbers, dates
 *             and names are the message's, and so are most of its words); refused twice, the
 *             original is quoted instead
 */
import { askChoice, clip, isAbort } from "../kit/index.js";
import type { CallEntry, Engine } from "../kit/index.js";
import {
  checkNeutral,
  citeOf,
  formatDay,
  labelJob,
  labelOf,
  neutralJob,
  quoteWording,
  type Attempt,
  type Dispute,
  type Item,
  type Parsed,
  type Planned,
  type Wording,
} from "./logic.js";

/** One model call, for the page's call log. */
export type CallNote = Omit<CallEntry, "id">;

export type Job = {
  dispute: Dispute;
  parsed: Parsed;
  /** The sender the timeline is for ("" for a diary). */
  me: string;
};

export type RunHooks = {
  signal?: AbortSignal;
  /** A pause after each message, so a visitor sees a scripted run happen. 0 for a real model. */
  paceMs?: number;
  onItem?: (item: Item, done: number, total: number) => void;
  onCall?: (note: CallNote) => void;
};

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
    if (signal?.aborted) onAbort();
    else signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** The two jobs for one message: its label, and for a relevant one its neutral sentence. */
export async function processMessage(engine: Engine, job: Job, planned: Planned, hooks: RunHooks = {}): Promise<Item> {
  const { dispute, parsed, me } = job;
  const { message, side } = planned;
  const where = `${citeOf(message)} · ${formatDay(message.at)}`;
  const base = { messageId: message.id, line: message.line, lastLine: message.lastLine, side };
  const signal = hooks.signal ? { signal: hooks.signal } : {};

  // 1. The label. askChoice keeps only the last reply, so the engine is tapped to keep them all.
  const asked = labelJob(dispute, parsed, planned, me);
  const replies: Array<{ text: string; ms: number }> = [];
  const tapped: Engine = {
    ...engine,
    run: async (request) => {
      const result = await engine.run(request);
      replies.push({ text: result.text, ms: result.ms });
      return result;
    },
  };
  const outcome = await askChoice(tapped, {
    task: "label",
    system: asked.system,
    prompt: asked.prompt,
    input: asked.input,
    choices: asked.choices,
    fallback: "irrelevant",
    ...signal,
  });
  // The log shows the call in short. It names the context too, so that it hides nothing the model was shown.
  const unit = parsed.format === "chat" ? ["message", "messages"] : ["entry", "entries"];
  const shownWith = asked.context.length
    ? `\nWith ${asked.context.length === 1 ? `the ${unit[0]}` : `the ${asked.context.length} ${unit[1]}`} before it for context: ${asked.context
        .map((id) => citeOf(parsed.messages[id]!))
        .join(", ")}`
    : "";
  replies.forEach((reply, index) => {
    const last = index === replies.length - 1;
    hooks.onCall?.({
      label: `Label · ${where}`,
      prompt: `“${clip(message.text, 150)}”\nOne of: ${asked.choices.join(" | ")}${shownWith}`,
      reply: clip(reply.text, 160),
      check: !last
        ? "names no label this sender can have: asked again"
        : outcome.ok
          ? `accepted: ${outcome.choice}`
          : "no label from the list, twice: left for you to sort",
      flagged: !last || !outcome.ok,
      ms: reply.ms,
    });
  });
  const labelReplies = replies.map((reply) => reply.text);

  if (!outcome.ok) {
    // No guess: the fallback label is never used. The message waits for the person, in no count.
    return { ...base, label: "irrelevant", labelBy: "model", labelReplies, unsorted: true, gaveUp: true, wording: null };
  }
  const label = labelOf(dispute, outcome.choice);
  if (!label || label.role === "irrelevant") {
    return { ...base, label: "irrelevant", labelBy: "model", labelReplies, unsorted: false, wording: null };
  }

  // 2. The neutral sentence: checked against the message, asked for once more, then quoted.
  const role = side === "me" ? dispute.me : dispute.them;
  const examples = [dispute.example.me.sentence, dispute.example.them.sentence];
  const attempts: Attempt[] = [];
  let wording: Wording | null = null;
  let problem: string | undefined;
  for (let attempt = 0; attempt < 2 && !wording; attempt++) {
    const request = neutralJob(dispute, parsed.format, planned, label.name, problem);
    const result = await engine.run({
      task: "neutral",
      system: request.system,
      prompt: request.prompt,
      input: request.input,
      maxOutputTokens: 72,
      temperature: 0,
      ...signal,
    });
    const check = checkNeutral(result.text, message.text, [dispute.me, dispute.them], { role, examples });
    if (check.ok) {
      attempts.push({ text: check.sentence });
      wording = { kind: "neutral", text: check.sentence, attempts, confirmed: check.confirmed, trimmed: check.trimmed };
    } else {
      attempts.push({ text: check.sentence || clip(result.text, 200), problem: check.problem });
      problem = check.problem;
    }
    hooks.onCall?.({
      label: `Sentence · ${where}`,
      prompt: `Rewrite as one neutral sentence: “${clip(message.text, 150)}”`,
      reply: clip(result.text, 220),
      check: check.ok
        ? check.confirmed.length
          ? `passed: ${check.confirmed.join(", ")} found in the message`
          : "passed: no numbers or dates in it to confirm"
        : `refused. ${check.problem} ${attempt === 0 ? "Asked again." : "The original is quoted instead."}`,
      flagged: !check.ok,
      ms: result.ms,
    });
  }
  wording ??= {
    kind: "quote",
    text: quoteWording(dispute, side, message.text, parsed.format),
    attempts,
    why: problem ?? "The model's sentence was not usable.",
  };
  return { ...base, label: label.name, labelBy: "model", labelReplies, unsorted: false, wording };
}

/** Works through `todo`, oldest first. A stop returns what is done so far. */
export async function runTrail(
  engine: Engine,
  job: Job,
  todo: readonly Planned[],
  hooks: RunHooks = {},
): Promise<{ items: Item[]; stopped: boolean }> {
  const items: Item[] = [];
  for (let index = 0; index < todo.length; index++) {
    if (hooks.signal?.aborted) return { items, stopped: true };
    try {
      const item = await processMessage(engine, job, todo[index]!, hooks);
      items.push(item);
      hooks.onItem?.(item, index + 1, todo.length);
      if (hooks.paceMs && index + 1 < todo.length) await pause(hooks.paceMs, hooks.signal);
    } catch (error) {
      if (isAbort(error) || hooks.signal?.aborted) return { items, stopped: true };
      throw error;
    }
  }
  return { items, stopped: false };
}
