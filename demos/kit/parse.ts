/**
 * Reading what a small model wrote, and asking again when it does not fit. "The model writes; code
 * guarantees": a demo never trusts a reply before one of these has checked it.
 */
import { repairJson } from "keyhole-harness";
import type { Engine, TaskRequest, TaskResult } from "./engine.js";

/** The first balanced `{...}` or `[...]` in `text`, quotes respected; null when there is none. */
export function firstJsonSpan(text: string): string | null {
  for (let start = 0; start < text.length; start++) {
    const open = text[start];
    if (open !== "{" && open !== "[") continue;
    const stack: string[] = [];
    let quote: string | null = null;
    for (let i = start; i < text.length; i++) {
      const ch = text[i]!;
      if (quote) {
        if (ch === "\\") i += 1;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") quote = ch;
      else if (ch === "{" || ch === "[") stack.push(ch === "{" ? "}" : "]");
      else if (ch === "}" || ch === "]") {
        if (stack.pop() !== ch) break;
        if (stack.length === 0) return text.slice(start, i + 1);
      }
    }
  }
  return null;
}

/** The first JSON value in a reply (fences, chatter and small syntax slips tolerated), or null. */
export function parseJson(text: string): unknown {
  const span = firstJsonSpan(text.replace(/```(?:json)?/gi, ""));
  if (!span) return null;
  try {
    return repairJson(span).value ?? null;
  } catch {
    return null;
  }
}

const fold = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * Which of `choices` a reply names. The choice named first wins; a reply that names none gives
 * null. Matching ignores case and punctuation, and a longer choice beats a shorter one inside it
 * ("not urgent" over "urgent").
 */
export function pickChoice<T extends string>(text: string, choices: readonly T[]): T | null {
  const hay = ` ${fold(text)} `;
  let best: { choice: T; at: number; length: number } | null = null;
  for (const choice of choices) {
    const needle = fold(choice);
    if (!needle) continue;
    const at = hay.indexOf(` ${needle} `);
    if (at < 0) continue;
    if (
      !best ||
      at < best.at ||
      (at === best.at && needle.length > best.length) ||
      // A longer choice that contains the current best at the same place: "not urgent" vs "urgent".
      (needle.length > best.length && at <= best.at && at + needle.length >= best.at + best.length)
    ) {
      best = { choice, at, length: needle.length };
    }
  }
  return best ? best.choice : null;
}

export type ChoiceOutcome<T extends string> = {
  /** The checked choice: one of `choices`, or `fallback`. */
  choice: T;
  /** False when even the second reply named no choice and `fallback` was used. */
  ok: boolean;
  retried: boolean;
  raw: string;
  /** The first reply, when it named no choice and the question was asked again. */
  firstRaw?: string;
  result: TaskResult;
};

/**
 * Asks for one of `choices` and checks the reply. A reply that names none is asked for once more,
 * with the list repeated; after that, `fallback` is used and `ok` is false.
 */
export async function askChoice<T extends string>(
  engine: Engine,
  request: TaskRequest & { choices: readonly T[]; fallback: T },
): Promise<ChoiceOutcome<T>> {
  const { choices, fallback, ...task } = request;
  let result = await engine.run({ maxOutputTokens: 24, temperature: 0, ...task });
  let choice = pickChoice(result.text, choices);
  if (choice) return { choice, ok: true, retried: false, raw: result.text, result };
  const firstRaw = result.text;
  result = await engine.run({
    maxOutputTokens: 24,
    temperature: 0,
    ...task,
    prompt: `${task.prompt}\n\nAnswer with exactly one of: ${choices.join(" | ")}`,
  });
  choice = pickChoice(result.text, choices);
  return { choice: choice ?? fallback, ok: choice !== null, retried: true, raw: result.text, firstRaw, result };
}

export type JsonOutcome<T> = {
  /** The checked value, or null when two replies failed the check. */
  value: T | null;
  /** Why the last reply failed, when `value` is null. */
  problem?: string;
  retried: boolean;
  raw: string;
  result: TaskResult;
};

/**
 * Asks for JSON and checks it with `check`, which returns the clean value or throws an Error that
 * says what is wrong. A reply that fails is asked for once more, with that message; after that the
 * value is null. `check` is where a demo refuses invented fields, wrong types and unknown names.
 */
export async function askJson<T>(
  engine: Engine,
  request: TaskRequest & { check: (value: unknown) => T },
): Promise<JsonOutcome<T>> {
  const { check, ...task } = request;
  const attempt = async (prompt: string) => {
    const result = await engine.run({ temperature: 0, ...task, prompt });
    try {
      const parsed = parseJson(result.text);
      if (parsed === null) throw new Error("The reply held no JSON.");
      return { result, value: check(parsed), problem: undefined };
    } catch (error) {
      return { result, value: null, problem: error instanceof Error ? error.message : String(error) };
    }
  };
  const first = await attempt(task.prompt);
  if (first.value !== null) return { value: first.value, retried: false, raw: first.result.text, result: first.result };
  const second = await attempt(
    `${task.prompt}\n\nYour last reply was not usable: ${first.problem} Reply with JSON only.`,
  );
  return {
    value: second.value,
    ...(second.value === null && second.problem ? { problem: second.problem } : {}),
    retried: true,
    raw: second.result.text,
    result: second.result,
  };
}

/** `text` cut to `max` characters at a word, with an ellipsis. */
export function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${cut.slice(0, space > max * 0.5 ? space : max).trimEnd()}…`;
}

/** Runs `job` over `items`, one at a time, reporting each result; stops quietly on abort. */
export async function forEachSerial<I, O>(
  items: readonly I[],
  job: (item: I, index: number) => Promise<O>,
  onResult?: (output: O, item: I, index: number) => void,
  signal?: AbortSignal,
): Promise<O[]> {
  const out: O[] = [];
  for (let index = 0; index < items.length; index++) {
    if (signal?.aborted) break;
    const output = await job(items[index]!, index);
    out.push(output);
    onResult?.(output, items[index]!, index);
  }
  return out;
}
