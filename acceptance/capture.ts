/**
 * Captures the texts sent to the model while a scenario runs, so the graders can tell a copied
 * prompt sentence from a quoted file. In-browser models get their requests through a Web Worker
 * (WebLLM posts `{ content: { request: { messages, tools } } }`); servers get them through fetch
 * (an OpenAI-style JSON body with `messages`). Both are wrapped while a capture runs, and put back
 * by `stop()`. Nothing the app sends is changed. Dev only (acceptance runner).
 *
 * A skill's form is left out: it is a request of its own, and the answer is never written from it.
 * Its lists of a column's values would otherwise count as prompt text a reply could "copy".
 */
import { FORM_SYSTEM } from "keyhole-harness";

/** A running capture. `stop()` puts the wrapped functions back and returns the texts sent. */
export type Capture = { stop(): string[] };

type Message = { role?: unknown; content?: unknown };

/** A message's text: a string, or the text parts of a list of parts. */
function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part: unknown) => {
      if (typeof part === "string") return part;
      const text = part && typeof part === "object" ? (part as { text?: unknown }).text : undefined;
      return typeof text === "string" ? text : "";
    })
    .join("\n");
}

/** Every "description" string inside a tool list (what the model is told about each tool). */
function descriptions(value: unknown, into: Set<string>, depth = 0): void {
  if (!value || typeof value !== "object" || depth > 6) return;
  if (Array.isArray(value)) {
    for (const item of value) descriptions(item, into, depth + 1);
    return;
  }
  for (const [key, item] of Object.entries(value)) {
    if (key === "description" && typeof item === "string" && item.trim()) into.add(item);
    else descriptions(item, into, depth + 1);
  }
}

/** A skill's form: its system message is the harness's form instruction. */
export function isFormRequest(messages: readonly unknown[]): boolean {
  const system = messages.find(
    (message): message is Message =>
      Boolean(message) && typeof message === "object" && ((message as Message).role === "system" || (message as Message).role === "developer"),
  );
  return system !== undefined && contentText(system.content).trim().startsWith(FORM_SYSTEM);
}

/**
 * The system, user and tool messages (and tool descriptions) of a chat request found in `value`:
 * the value itself, or its `content` / `request` / `body` / `data` / `params`, a few levels down.
 * Nothing from a skill's form.
 */
function collect(value: unknown, into: Set<string>, depth = 0): void {
  if (!value || typeof value !== "object" || depth > 3) return;
  const record = value as Record<string, unknown>;
  if (Array.isArray(record.messages)) {
    if (isFormRequest(record.messages)) return;
    for (const message of record.messages as Message[]) {
      if (!message || typeof message !== "object") continue;
      if (message.role !== "system" && message.role !== "user" && message.role !== "tool") continue;
      const text = contentText(message.content);
      if (text.trim()) into.add(text);
    }
    descriptions(record.tools, into);
    return;
  }
  for (const key of ["content", "request", "body", "data", "params"]) collect(record[key], into, depth + 1);
}

/** The texts `captureRequests` keeps of one posted message or request body. */
export function requestTexts(value: unknown): string[] {
  const into = new Set<string>();
  collect(value, into);
  return [...into];
}

/** Starts capturing the requests sent to the model (see the module comment). */
export function captureRequests(): Capture {
  const sent = new Set<string>();
  const post = Worker.prototype.postMessage as (this: Worker, ...args: unknown[]) => void;
  const wrappedPost = function (this: Worker, ...args: unknown[]): void {
    try {
      collect(args[0], sent);
    } catch {
      // Capturing must never break the app's own message.
    }
    post.apply(this, args);
  };
  Worker.prototype.postMessage = wrappedPost as Worker["postMessage"];

  const fetchBefore = window.fetch;
  const wrappedFetch: typeof window.fetch = (input, init) => {
    try {
      const body = init?.body;
      if (typeof body === "string" && body.includes('"messages"')) collect(JSON.parse(body) as unknown, sent);
    } catch {
      // Not JSON: not a chat request.
    }
    return fetchBefore.call(window, input, init);
  };
  window.fetch = wrappedFetch;

  return {
    stop() {
      if (Worker.prototype.postMessage === (wrappedPost as Worker["postMessage"])) {
        Worker.prototype.postMessage = post as Worker["postMessage"];
      }
      if (window.fetch === wrappedFetch) window.fetch = fetchBefore;
      return [...sent];
    },
  };
}
