/**
 * The demos' engine: one interface over three ways to run a model.
 *
 * - "scripted": no model. Each demo ships a `ScriptedBrain` that writes what a careful small model
 *   would write. Everything code does (math, checks, solvers, harness tools) still runs for real.
 * - "webgpu": a model on the GPU inside this browser tab (keyhole-harness/webllm).
 * - "server": the user's own OpenAI-compatible server, such as Ollama (keyhole-harness/openai).
 *
 * This file has no browser or React imports: the demos' tests run it under Node.
 */
import { estimateTokens, stripThinkTags } from "keyhole-harness";
import type { ModelAdapter, ModelReply, ModelRequest, SendHooks, ToolAnswer } from "keyhole-harness";

export type EngineKind = "scripted" | "webgpu" | "server";

/** One small job for the model. A real model sees only `system` and `prompt`. */
export type TaskRequest = {
  /** The job's stable name ("classify-row"). The scripted brain switches on it. */
  task: string;
  system: string;
  prompt: string;
  /** The job's data, for the scripted brain only: a real model never sees it. */
  input?: unknown;
  /** Default 256. Keep jobs small: that is the point. */
  maxOutputTokens?: number;
  temperature?: number;
  onText?: (delta: string) => void;
  signal?: AbortSignal;
};

export type TaskResult = {
  text: string;
  ms: number;
  inputTokens: number;
  outputTokens: number;
  engine: EngineKind;
};

export type EngineStats = {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  ms: number;
};

/** What the scripted brain answers to one turn of the harness loop: tool calls, or the answer. */
export type ScriptedTurn = {
  calls?: Array<{ name: string; args: Record<string, unknown> }>;
  text?: string;
  thinking?: string;
};

/** What the scripted brain is shown of a harness request. */
export type TurnView = {
  /** The text of the last user message. */
  question: string;
  /** Every tool answer in the request, oldest first (older rounds may be masked stand-ins). */
  answers: ToolAnswer[];
  /** How many tool rounds the request holds. */
  rounds: number;
};

/** A demo's stand-in for a model. `task` answers `engine.run`, `turn` answers the harness loop. */
export type ScriptedBrain = {
  task?: (request: TaskRequest) => string | Promise<string>;
  turn?: (view: TurnView, request: ModelRequest) => ScriptedTurn | Promise<ScriptedTurn>;
};

export type Engine = {
  readonly kind: EngineKind;
  /** Short name for the pill: "Scripted demo", "Gemma 3 1B", "qwen2.5:3b". */
  readonly label: string;
  /** Where it runs: "in this tab", "localhost:11434". */
  readonly where: string;
  /** The keyhole-harness adapter, for `askWithHarness` and `createHarness`. Its calls are counted. */
  readonly adapter: ModelAdapter;
  /** One small job. Calls are queued one at a time. */
  run(request: TaskRequest): Promise<TaskResult>;
  /** A fresh object after every change, for `useSyncExternalStore`. */
  getStats(): EngineStats;
  subscribe(listener: () => void): () => void;
  resetStats(): void;
};

const ZERO: EngineStats = { calls: 0, inputTokens: 0, outputTokens: 0, ms: 0 };

function abortError(signal?: AbortSignal): unknown {
  return signal?.reason ?? new DOMException("Aborted", "AbortError");
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError(signal));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(abortError(signal));
      },
      { once: true },
    );
  });
}

/** Sends `text` through `emit` in small pieces, `delayMs` apart (at once when `delayMs` is 0). */
export async function streamOut(
  text: string,
  emit: ((delta: string) => void) | undefined,
  delayMs: number,
  signal?: AbortSignal,
): Promise<void> {
  if (!text) return;
  if (signal?.aborted) throw abortError(signal);
  if (!emit || delayMs <= 0) {
    emit?.(text);
    return;
  }
  const size = 14;
  for (let i = 0; i < text.length; i += size) {
    if (signal?.aborted) throw abortError(signal);
    emit(text.slice(i, i + size));
    if (i + size < text.length) await sleep(delayMs, signal);
  }
}

/** The request's size as the model would read it, by keyhole-harness's own estimate. */
export function estimateRequestTokens(request: ModelRequest): number {
  let text = request.system;
  for (const message of request.messages) {
    if (message.role === "tools") {
      for (const call of message.calls) text += `\n${call.name} ${JSON.stringify(call.args)}`;
      for (const answer of message.answers) text += `\n${JSON.stringify(answer.result)}`;
    } else {
      for (const part of message.parts) text += `\n${part.text}`;
    }
  }
  if (request.tools?.length && request.toolChoice !== "none") text += `\n${JSON.stringify(request.tools)}`;
  return estimateTokens(text);
}

function viewOf(request: ModelRequest): TurnView {
  let question = "";
  const answers: ToolAnswer[] = [];
  let rounds = 0;
  for (const message of request.messages) {
    if (message.role === "tools") {
      rounds += 1;
      answers.push(...message.answers);
    } else if (message.role === "user") {
      question = message.parts.map((part) => part.text).join("\n");
    }
  }
  return { question, answers, rounds };
}

/** A promise chain that runs one job at a time, in the order asked. */
function createQueue(): <T>(job: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return (job) => {
    const next = tail.then(job, job);
    tail = next.catch(() => undefined);
    return next;
  };
}

type EngineParts = {
  kind: EngineKind;
  label: string;
  where: string;
  adapter: ModelAdapter;
  /** Scripted only: answers `run` in place of the adapter. */
  scriptedTask?: (request: TaskRequest) => Promise<string>;
  scriptedDelayMs?: () => number;
};

function buildEngine(parts: EngineParts): Engine {
  let stats: EngineStats = { ...ZERO };
  const listeners = new Set<() => void>();
  const queue = createQueue();

  const add = (inputTokens: number, outputTokens: number, ms: number) => {
    stats = {
      calls: stats.calls + 1,
      inputTokens: stats.inputTokens + inputTokens,
      outputTokens: stats.outputTokens + outputTokens,
      ms: stats.ms + ms,
    };
    for (const listener of listeners) listener();
  };

  const inner = parts.adapter;
  /** The adapter with every `send` counted and queued: the harness loop goes through here too. */
  const adapter: ModelAdapter = {
    id: inner.id,
    ...(inner.name !== undefined ? { name: inner.name } : {}),
    capabilities: inner.capabilities,
    send(request: ModelRequest, hooks?: SendHooks): Promise<ModelReply> {
      return queue(async () => {
        const started = Date.now();
        const reply = await inner.send(request, hooks);
        add(
          reply.usage?.inputTokens ?? estimateRequestTokens(request),
          reply.usage?.outputTokens ?? estimateTokens(reply.text),
          Date.now() - started,
        );
        return reply;
      });
    },
    ...(inner.generateText
      ? {
          generateText: (request) =>
            queue(async () => {
              const started = Date.now();
              const text = await inner.generateText!(request);
              add(estimateTokens(`${request.system}\n${request.prompt}`), estimateTokens(text), Date.now() - started);
              return text;
            }),
        }
      : {}),
  };

  const run = async (request: TaskRequest): Promise<TaskResult> => {
    if (request.signal?.aborted) throw abortError(request.signal);
    if (parts.scriptedTask) {
      return queue(async () => {
        const started = Date.now();
        const text = await parts.scriptedTask!(request);
        await streamOut(text, request.onText, parts.scriptedDelayMs?.() ?? 0, request.signal);
        const inputTokens = estimateTokens(`${request.system}\n${request.prompt}`);
        const outputTokens = estimateTokens(text);
        const ms = Date.now() - started;
        add(inputTokens, outputTokens, ms);
        return { text, ms, inputTokens, outputTokens, engine: parts.kind };
      });
    }
    const before = stats;
    const started = Date.now();
    const reply = await adapter.send(
      {
        system: request.system,
        messages: [{ role: "user", parts: [{ text: request.prompt }] }],
        maxOutputTokens: request.maxOutputTokens ?? 256,
        ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
        thinking: "off",
      },
      {
        ...(request.onText ? { onText: request.onText } : {}),
        ...(request.signal ? { signal: request.signal } : {}),
      },
    );
    const text = stripThinkTags(reply.text).trim();
    return {
      text,
      ms: Date.now() - started,
      inputTokens: reply.usage?.inputTokens ?? stats.inputTokens - before.inputTokens,
      outputTokens: reply.usage?.outputTokens ?? estimateTokens(text),
      engine: parts.kind,
    };
  };

  return {
    kind: parts.kind,
    label: parts.label,
    where: parts.where,
    adapter,
    run,
    getStats: () => stats,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    resetStats() {
      stats = { ...ZERO };
      for (const listener of listeners) listener();
    },
  };
}

export type ScriptedEngineOptions = {
  /** The brain to ask, read at every call: the page swaps it when the demo changes. */
  brain: () => ScriptedBrain | undefined;
  /** Milliseconds between streamed pieces. Default 0 (tests); the page passes about 22. */
  delayMs?: () => number;
};

/** The no-model engine. Its replies come from the demo's brain; a missing reply throws. */
export function createScriptedEngine(options: ScriptedEngineOptions): Engine {
  const delay = options.delayMs ?? (() => 0);
  let serial = 0;

  const adapter: ModelAdapter = {
    id: "scripted-demo",
    name: "Scripted demo",
    // The browser models' window, so that long files become cards here as they do there.
    capabilities: { contextTokens: 4096, supportsTools: true, supportsStreaming: true },
    async send(request, hooks = {}) {
      const brain = options.brain();
      if (!brain?.turn) throw new Error("The scripted demo has no reply for this step.");
      const turn = await brain.turn(viewOf(request), request);
      const inputTokens = estimateRequestTokens(request);
      if (turn.thinking) await streamOut(turn.thinking, hooks.onThinking, delay(), hooks.signal);
      if (turn.calls?.length) {
        const calls = turn.calls.map((call) => ({ ...call, id: `scripted-${++serial}`, source: "native" as const }));
        return {
          text: "",
          calls,
          finish: "complete",
          ...(turn.thinking ? { thinking: turn.thinking } : {}),
          usage: { inputTokens, outputTokens: estimateTokens(JSON.stringify(turn.calls)) },
        };
      }
      const text = turn.text ?? "";
      await streamOut(text, hooks.onText, delay(), hooks.signal);
      return {
        text,
        calls: [],
        finish: "complete",
        ...(turn.thinking ? { thinking: turn.thinking } : {}),
        usage: { inputTokens, outputTokens: estimateTokens(text) },
      };
    },
  };

  return buildEngine({
    kind: "scripted",
    label: "Scripted demo",
    where: "no model",
    adapter,
    scriptedDelayMs: delay,
    scriptedTask: async (request) => {
      const brain = options.brain();
      if (!brain?.task) throw new Error(`The scripted demo has no reply for the job "${request.task}".`);
      return brain.task(request);
    },
  });
}

/** An engine over a real keyhole-harness adapter (WebGPU or a server). */
export function createModelEngine(options: {
  kind: "webgpu" | "server";
  label: string;
  where: string;
  adapter: ModelAdapter;
}): Engine {
  return buildEngine(options);
}

/** True for the error an aborted call rejects with. */
export function isAbort(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name;
  return name === "AbortError" || name === "TimeoutError";
}
