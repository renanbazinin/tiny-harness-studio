/**
 * Translated labels for tool steps in the thinking panel, as pure data: which
 * `tools.*` message to show and with which values. Rendering (bidi isolation of the file name and
 * query) happens in ToolStep.tsx (ToolLabelText).
 *
 * The harness's built-in tools (keyhole-harness, src/harness/tools.ts) get a translated label in two forms: one for a
 * finished step ("Searched {file} for “{query}”") and one for the running step and the live panel
 * header ("Searching {file} for “{query}”"). Unknown tools (user-defined custom tools) fall back to
 * the harness's English `describe` line.
 *
 * Tool arguments carry a `document_id`, not the file name, so the name is recovered from the tool
 * result (`result.document`), then from the `describe` line the harness wrote with the resolved
 * name ("Search prod-outage.log (keywords) for …"), then from the id itself.
 */
import type { MessageKey } from "../../i18n";
import type { ActivityStep } from "../../state/types";

/** A tool step of an activity timeline. */
export type ToolActivityStep = Extract<ActivityStep, { kind: "tool" }>;

/** The fields of a tool step that label it. */
export type ToolLabelSource = Pick<ToolActivityStep, "name" | "args" | "describe" | "step">;

/** Placeholder values of a tool label. Strings are shown as isolated runs (file names, queries). */
export type ToolLabelVars = {
  /** File name (user-chosen: shown with automatic direction). */
  file?: string;
  /** Search text as the model wrote it (already shortened). */
  query?: string;
  /** First line of a read range. */
  from?: number;
  /** Last line of a read range. */
  to?: number;
  /** Number of trailing lines read (plural selector). */
  count?: number;
};

/** A translated label: the finished and the running form, plus their values. */
export type ToolLabelMessage = {
  kind: "message";
  doneKey: MessageKey;
  liveKey: MessageKey;
  vars: ToolLabelVars;
  /** The query is a regular expression: show it as code, left to right. */
  queryIsPattern?: boolean;
};

/** No translation for this tool (or its arguments are unusable): show the harness's English line. */
export type ToolLabelFallback = {
  kind: "fallback";
  /** English one-line description from the harness (`describe`), or the tool name. */
  text: string;
  /** Tool name, for "Running {name}" in the live header. */
  name: string;
};

export type ToolLabel = ToolLabelMessage | ToolLabelFallback;

/** Built-in tool names (keyhole-harness, src/harness/tools.ts TOOL_NAMES, plus the JS sandbox tool). */
export const BUILTIN_TOOL_NAMES = [
  "search_document",
  "read_document",
  "get_document_overview",
  "aggregate_table",
  "analyze_whole_document",
  "run_js_sandbox",
] as const;

export type BuiltinToolName = (typeof BUILTIN_TOOL_NAMES)[number];

/** Longest file name / query shown in a label before it is shortened with "…". */
export const MAX_FILE_LABEL = 48;
export const MAX_QUERY_LABEL = 60;

let segmenter: Intl.Segmenter | null | undefined;

function graphemes(text: string): string[] {
  if (segmenter === undefined) {
    segmenter = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
  }
  if (!segmenter) return Array.from(text);
  const out: string[] = [];
  for (const part of segmenter.segment(text)) out.push(part.segment);
  return out;
}

/**
 * `text` with at most `max` user-perceived characters (grapheme clusters, so emoji and combining
 * marks are never split); longer text keeps `max - 1` and ends with "…". Whitespace runs collapse.
 */
export function truncateGraphemes(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const parts = graphemes(clean);
  if (parts.length <= max) return clean;
  return `${parts.slice(0, Math.max(1, max - 1)).join("").trimEnd()}…`;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/** An integer from a number or a numeric string ("12", " -50 "); undefined otherwise. */
function integerOf(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
  return Number.isFinite(n) ? Math.trunc(n) : undefined;
}

const DESCRIBE_FILE_PATTERNS: Partial<Record<BuiltinToolName, readonly RegExp[]>> = {
  // `Search ${file} (${mode}) for ${JSON.stringify(query)}`; older lines have no "(mode)".
  search_document: [/^Search (.+) \((?:keywords|exact|regex)\) for "/s, /^Search (.+) for "/s],
  // `Read ${file} L${start}${end !== undefined ? `-${end}` : ""}`
  read_document: [/^Read (.+) L\S*$/s],
  get_document_overview: [/^Overview of (.+)$/s],
  aggregate_table: [/^Aggregate (.+)$/s],
  analyze_whole_document: [/^Analyze whole (.+)$/s],
};

/** "prod-outage.log-1a2b3c4d" (an id from the document store) → "prod-outage.log". */
function nameFromDocumentId(id: string): string {
  const match = /^(.+)-[0-9a-z]{8}$/i.exec(id);
  return match?.[1] ?? id;
}

function isBuiltin(name: string): name is BuiltinToolName {
  return (BUILTIN_TOOL_NAMES as readonly string[]).includes(name);
}

/**
 * The file a tool step worked on, as the user named it: the result's `document`, a `document`
 * argument, the name inside the harness's `describe` line, or the document id without its random
 * suffix. Undefined when the step has no file.
 */
export function toolFileName(step: ToolLabelSource): string | undefined {
  const fromResult = nonEmptyString(step.step?.result?.document);
  if (fromResult) return fromResult;
  const fromArgs = nonEmptyString(step.args?.document) ?? nonEmptyString(step.args?.file);
  if (fromArgs) return fromArgs;
  if (isBuiltin(step.name)) {
    const describe = typeof step.describe === "string" ? step.describe.trim() : "";
    for (const pattern of DESCRIBE_FILE_PATTERNS[step.name] ?? []) {
      const name = pattern.exec(describe)?.[1]?.trim();
      if (name) return name;
    }
  }
  const id = nonEmptyString(step.args?.document_id);
  return id ? nameFromDocumentId(id) : undefined;
}

function fallbackOf(step: ToolLabelSource): ToolLabelFallback {
  const name = nonEmptyString(step.name) ?? "tool";
  const text = typeof step.describe === "string" ? step.describe.replace(/\s+/g, " ").trim() : "";
  return { kind: "fallback", text: text || name, name };
}

function message(
  doneKey: MessageKey,
  liveKey: MessageKey,
  vars: ToolLabelVars,
  queryIsPattern?: boolean,
): ToolLabelMessage {
  return queryIsPattern ? { kind: "message", doneKey, liveKey, vars, queryIsPattern } : { kind: "message", doneKey, liveKey, vars };
}

/**
 * How to label a tool step (pure). Built-in tools get `tools.<name>` / `tools.live.<name>` (read
 * steps pick a variant from their line range); anything unusable falls back to `describe`.
 */
export function toolLabelOf(step: ToolLabelSource): ToolLabel {
  const name = step.name;
  if (name === "run_js_sandbox") return message("tools.run_js_sandbox", "tools.live.run_js_sandbox", {});
  if (!isBuiltin(name)) return fallbackOf(step);

  const fileName = toolFileName(step);
  if (!fileName) return fallbackOf(step);
  const file = truncateGraphemes(fileName, MAX_FILE_LABEL);
  const args = step.args ?? {};

  switch (name) {
    case "search_document": {
      const query = nonEmptyString(args.query);
      if (!query) return fallbackOf(step);
      return message(
        "tools.search_document",
        "tools.live.search_document",
        { file, query: truncateGraphemes(query, MAX_QUERY_LABEL) },
        args.mode === "regex",
      );
    }
    case "read_document": {
      const start = integerOf(args.start_line) ?? 1;
      const end = integerOf(args.end_line);
      if (start < 0) {
        return message("tools.read_document.tail", "tools.live.read_document.tail", { file, count: -start });
      }
      const from = Math.max(1, start);
      if (end !== undefined && end >= from) {
        return message("tools.read_document", "tools.live.read_document", { file, from, to: end });
      }
      return message("tools.read_document.from", "tools.live.read_document.from", { file, from });
    }
    case "get_document_overview":
      return message("tools.get_document_overview", "tools.live.get_document_overview", { file });
    case "aggregate_table":
      return message("tools.aggregate_table", "tools.live.aggregate_table", { file });
    case "analyze_whole_document":
      return message("tools.analyze_whole_document", "tools.live.analyze_whole_document", { file });
    default:
      return fallbackOf(step);
  }
}

/** Approximate size limit of pretty-printed tool arguments / results in the expanded details. */
export const MAX_DETAIL_CHARS = 20_000;

const prettyCache = new WeakMap<object, { text: string; truncated: boolean }>();

/**
 * Pretty JSON (2-space indent) of a tool's arguments or result, capped at {@link MAX_DETAIL_CHARS}
 * characters. Memoised per object, so re-rendering an expanded step does not stringify again.
 * Never throws (cycles or BigInts fall back to `String(value)`).
 */
export function prettyJson(value: unknown): { text: string; truncated: boolean } {
  const cacheable = typeof value === "object" && value !== null;
  if (cacheable) {
    const hit = prettyCache.get(value);
    if (hit) return hit;
  }
  let text: string;
  try {
    text = JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    text = String(value);
  }
  const truncated = text.length > MAX_DETAIL_CHARS;
  const out = { text: truncated ? `${text.slice(0, MAX_DETAIL_CHARS)}\n…` : text, truncated };
  if (cacheable) prettyCache.set(value, out);
  return out;
}
