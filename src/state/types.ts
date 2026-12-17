import type { OpenAiProviderPresetId } from "../adapters";
import { DEFAULT_BROWSER_BUDGET } from "keyhole-harness";
import type { CitationReport, ToolStepRecord } from "keyhole-harness";

export type UiMode = "minimal" | "nerd";

export type ModelBackendTab = "demo" | "webgpu" | "openai";

export type OpenAiUiConfig = {
  presetId: OpenAiProviderPresetId;
  baseUrl: string;
  model: string;
  apiKey: string;
};

export type CustomToolSpec = {
  id: string;
  name: string;
  description: string;
  argName: string;
  argDescription: string;
  code: string;
  enabled: boolean;
};

/**
 * Web access for the model: off; free public sources (Wikipedia, Hacker News and GitHub search,
 * pages fetched by the browser); or a search API with the user's key (Tavily, Exa), pages read
 * through Jina Reader.
 */
export const WEB_ACCESS_MODES = ["off", "keyless", "tavily", "exa"] as const;
export type WebAccessMode = (typeof WEB_ACCESS_MODES)[number];
/** The web access modes that search with the user's key. */
export type WebKeyProvider = Exclude<WebAccessMode, "off" | "keyless">;
/** The user's search API keys, per provider. Kept for the browser session only, never exported. */
export type WebSearchKeys = Record<WebKeyProvider, string>;

export function isWebAccessMode(value: unknown): value is WebAccessMode {
  return typeof value === "string" && (WEB_ACCESS_MODES as readonly string[]).includes(value);
}

export type HarnessUiConfig = {
  // Essential settings (shown in the Settings dialog and in Nerd Mode)
  inlineTokens: number;
  contextTokens: number;
  jsSandboxEnabled: boolean;
  showThinking: boolean;
  bypassHarness: boolean;
  webAccess: WebAccessMode;

  // Nerd Mode advanced tweaks
  maxTurns: number;
  keepFullRounds: number;
  toolResultCharacters: number;
  reservedTokens: number;
  callsPerTurn: number;
  wholeDocumentAnalysis: boolean;
  /**
   * The harness's skills: before the first request the model fills in a short form, and code makes
   * the call it asks for (tables for now). Off, or for a pinned question, the demo or a bypassed
   * harness, the Studio passes `skills: false` (see `skillsRun` in src/hooks/studioLogic.ts).
   */
  skills: boolean;
  customSystemPrompt: string;
};

export const DEFAULT_HARNESS_UI_CONFIG: HarnessUiConfig = {
  inlineTokens: DEFAULT_BROWSER_BUDGET.inlineTokens,
  contextTokens: DEFAULT_BROWSER_BUDGET.contextTokens,
  jsSandboxEnabled: true,
  showThinking: true,
  bypassHarness: false,
  webAccess: "off",
  maxTurns: 8,
  keepFullRounds: 2,
  toolResultCharacters: DEFAULT_BROWSER_BUDGET.toolResultCharacters,
  reservedTokens: DEFAULT_BROWSER_BUDGET.reservedTokens,
  callsPerTurn: 8,
  wholeDocumentAnalysis: true,
  skills: true,
  customSystemPrompt: "",
};

/**
 * One entry of an assistant message's "activity" timeline, shown as steps inside the
 * thinking panel: reasoning segments (per harness turn), tool calls, and harness notices.
 */
export type ActivityStep =
  | {
      kind: "thinking";
      id: string;
      turn: number;
      text: string;
      startedAt: number;
      /** Timestamp of the most recent reasoning delta (live segments keep moving this). */
      lastDeltaAt: number;
      /** Set once the segment is closed (answer text, tool call, next turn, or completion). */
      endedAt?: number;
    }
  | {
      kind: "tool";
      id: string;
      turn: number;
      callId: string;
      name: string;
      describe: string;
      args: Record<string, unknown>;
      startedAt: number;
      endedAt?: number;
      status: "running" | "done" | "error";
      step?: ToolStepRecord;
    }
  | {
      /**
       * Visible text the model wrote in a turn that then turned into a tool call (or was
       * re-streamed by a retry). It is moved out of the answer so the answer only holds
       * kept text, but stays visible in the timeline.
       */
      kind: "narration";
      id: string;
      turn: number;
      text: string;
      at: number;
    }
  | {
      kind: "notice";
      id: string;
      turn: number;
      tone: "info" | "warn";
      /** English fallback / raw detail. The UI shows `code` translated when present. */
      text: string;
      at: number;
      /** Dedupe key (e.g. repeated masking notices with the same count are skipped). */
      key?: string;
      code?: NoticeCode;
      /** Values for the translated message, e.g. { rounds: 2, tokens: 1840 }. */
      params?: Record<string, string | number>;
    };

// ---------------------------------------------------------------------------
// Codes instead of sentences. State and adapters store these (plus raw English
// detail for a "Details" disclosure); the UI translates them (en / ru / he / ar).
// ---------------------------------------------------------------------------

/** Why loading an in-browser (WebGPU) model failed. */
export type LoadErrorCode =
  | "webgpu-unsupported"
  | "shader-f16-unsupported"
  | "out-of-memory"
  | "device-lost"
  /**
   * The download broke off after some weights arrived (the saved parts are kept). `classifyLoadError`
   * gives this for every network failure; the app makes it "unreachable" when none had arrived.
   */
  | "network"
  /** A network failure before any weights arrived: the download server could not be reached. */
  | "unreachable"
  | "storage-full"
  | "worker-failed"
  /**
   * The app's own code for loading models could not be fetched: a newer version was deployed since
   * this page opened, and the old files are gone. Trying again in this page fails again; reloading
   * the page helps (see src/lib/appUpdate.ts).
   */
  | "app-updated"
  | "unknown";

/** Why testing / connecting to an OpenAI-compatible server failed. */
export type ConnectErrorCode =
  | "missing-url"
  | "missing-key"
  /** fetch() threw: server not running, blocked by CORS, or local-network permission denied. */
  | "unreachable"
  /** HTTP 401 / 403. */
  | "unauthorized"
  /** HTTP 404: usually a wrong base URL (missing /v1). */
  | "not-found"
  | "timeout"
  /** Not JSON or an unexpected shape. */
  | "bad-response"
  /** The server answered but lists no models. */
  | "no-models"
  /** Any other HTTP status (params.status). */
  | "http";

/** Why an assistant reply failed or ended without an answer. */
export type ChatErrorCode =
  | "not-ready"
  | "stopped-before-answer"
  | "no-answer"
  | "interrupted"
  | "context-overflow"
  | "unreachable"
  | "unauthorized"
  | "quota"
  | "rate-limited"
  | "timeout"
  | "server"
  | "gpu-lost"
  | "invalid-request"
  | "repetition"
  /** The app's own code could not be fetched (a newer version was deployed): reload the page. */
  | "app-updated"
  | "unknown";

/** Harness / run notices shown inside the activity timeline. */
export type NoticeCode =
  | "nudge-empty"
  | "nudge-malformed"
  | "nudge-no-text"
  /** params: { rounds, tokens } */
  | "masking"
  | "overflow-recovery"
  /** A transient error made the request be sent again. params: { attempt } */
  | "request-retry"
  /** The reply kept repeating itself and was stopped (a raw run: the Studio stops it, see run.ts). */
  | "repetition-stopped"
  /** Older messages did not fit the context window. params: { pairs } */
  | "history-trimmed"
  /**
   * The harness stopped the model's thinking (its `thinking_stopped` event). params: { reason:
   * "budget" | "loop", answerStep: 1 | 0 }. answerStep 1: the same request went again without
   * thinking, so the model answered without it; set to 0 when that request thought all the same
   * (`applyAnswerStepThinking`). 0 also when there was no answer step (an adapter that cannot switch
   * thinking off, or a request that already asked for no thinking: the reply is empty, and the
   * harness nudges). A number, as params hold only strings and numbers. The message is picked by both
   * (`noticeMessageKey` in src/state/activity.ts).
   */
  | "thinking-stopped"
  /** The answer started repeating itself, and the harness cut it there (its `answer_stopped` event). */
  | "answer-loop-stopped"
  /**
   * A skill's form before the first request (the harness's `skill_run` event). params: { outcome:
   * "ran" | "none" | "skipped" }; for "ran" also { operation, column, values } (what code computed:
   * aggregate_table's operation, its column, the filter values joined with ", "); for "skipped" also
   * { reason } (the harness's: "missed twice", "unreadable", "cut off", "too long", "error"). The
   * message is picked by them (`noticeMessageKey` in src/state/activity.ts).
   */
  | "skill-form";

export type CodedError<C extends string> = {
  code: C;
  /** Raw technical message (English, from the browser / server / library). */
  detail?: string;
  params?: Record<string, string | number>;
};

/** Why a settings import was refused (message key `app.config.<code>`). */
export type ConfigImportErrorCode = "invalid-json" | "not-object";

/** Why a picked or dropped file could not be added (message key `errors.upload.<code>`, param {name}). */
export type UploadErrorCode =
  /** The browser could not hold the file's text (a string or buffer too large). */
  | "too-large"
  /** Reading the file failed (moved or deleted since it was picked, a folder, no permission…). */
  | "unreadable"
  /** Browser storage is full. */
  | "storage-full"
  /** Not text (binary data such as a PDF, an image or an archive). */
  | "unsupported"
  /** A binary Excel workbook (`.xls`) that cannot be read: password-protected, damaged, or no workbook inside. */
  | "legacy-excel";

/** Toasts raised by the state layer (the UI may raise its own local ones too). */
export type ToastCode =
  /** params: { model, seconds } */
  | "model-ready"
  /** params: { count } — oldest chats removed to fit browser storage. */
  | "storage-trimmed"
  /** Saving failed even after trimming. */
  | "storage-full"
  | "load-cancelled"
  /** params: { model, code } — code is the load's LoadErrorCode ("app-updated": the toast offers Reload page). */
  | "load-failed"
  /** Another tab changed the chat list. */
  | "synced-from-other-tab"
  /** params: { count } — the files the previous version left in the library went to the new chat (once). */
  | "library-attached";

export type StudioToast = {
  id: string;
  code: ToastCode;
  tone: "info" | "success" | "warn" | "error";
  params?: Record<string, string | number>;
  at: number;
};

/**
 * One model request inside a run: a harness turn, a whole-document pass, or a skill's form (a short
 * request before the first turn; a request, not a turn).
 */
export type RequestLogEntry = {
  kind: "turn" | "document" | "form";
  startedAt: number;
  firstDeltaAt?: number;
  endedAt?: number;
  promptTokens?: number;
  completionTokens?: number;
  /** Exact speeds when the provider reports them (WebLLM usage.extra). */
  decodeTps?: number;
  prefillTps?: number;
  finish?: string;
  error?: boolean;
};

export type MessageMetrics = {
  modelLabel: string;
  backend: ModelBackendTab;
  startedAt: number;
  firstThinkingAt?: number;
  /** First visible answer token (time-to-first-token for the answer). */
  firstTextAt?: number;
  endedAt?: number;
  /** Total wall time spent inside reasoning segments. */
  thinkingMs?: number;
  outputTokens?: number;
  outputTokensEstimated?: boolean;
  thoughtTokens?: number;
  thoughtTokensEstimated?: boolean;
  inputTokens?: number;
  /** Model requests: chat turns, whole-document passes and forms. */
  requests?: number;
  /** The harness's turns (a form is none). */
  turns?: number;
  /** "stop" | "length" | "filtered" | "error" | "aborted" | provider value. */
  finishReason?: string;
  /** Context window of the run and the tokens actually sent on the final request. */
  contextTokens?: number;
  finalSentTokens?: number;
  /** User pressed Stop. */
  stopped?: boolean;
  /** Run start → first streamed token of any kind (reasoning or text). */
  ttftMs?: number;
  /** Generation speed in tokens/s (exact when the provider reports it, else derived per request). */
  decodeTps?: number;
  /** True when `decodeTps` was derived from streaming time rather than reported by the provider (show "~"). */
  decodeTpsEstimated?: boolean;
  prefillTps?: number;
  /** Compact per-request log (at most ~24 entries kept). */
  requestLog?: RequestLogEntry[];
  /** Earlier user/assistant pairs left out of the history because they did not fit. */
  droppedHistoryPairs?: number;
};

/** A 1-based, inclusive line range `[from, to]` (from ≤ to). */
export type LineRange = [from: number, to: number];

/**
 * One attached file in a reply's evidence (see {@link MessageEvidence}). Ranges are sorted,
 * disjoint and capped (src/state/evidence.ts): after a cap two close ranges may have become one, so
 * a range can cover a few lines in between that were not shown; `seen` is the exact count.
 */
export type EvidenceFile = {
  /** Document id in the store. */
  id: string;
  /** File name as attached (user-chosen: show with automatic direction). */
  name: string;
  /** "inline": the whole text was in the prompt; "card": only a short preview, read with tools. */
  placement: "inline" | "card";
  totalLines: number;
  /** Lines the tools showed in full (read_document, overview, an inline file's whole text, a raw run's prefix). */
  read: LineRange[];
  /** Lines search results showed. */
  matched: LineRange[];
  /** Lines the answer cited that the check found among the lines shown. */
  cited: LineRange[];
  /** Distinct lines shown (read or matched), counted before the ranges were capped. */
  seen: number;
  /** Tool calls that worked on this file (each successful search, read, overview, table or whole-file pass). */
  calls: number;
  /** analyze_whole_document went over the whole file (a summary in parts, not exact). */
  summarized?: true;
  /** The answer names the file (its whole name appears in the text, citations included). */
  named?: true;
  /** The question names the file (its whole name appears in the user's message). */
  asked?: true;
  /**
   * The question uses a word of the file (its name or its prompt preview), or the answer uses at
   * least two: a sign the reply was about this file even though neither names it (approximate).
   */
  related?: true;
  /** A card file: how many of its first lines the card's preview showed the model. */
  preview?: number;
};

/** A value a tool computed over a file instead of the model estimating it. */
export type EvidenceExact = {
  /** "aggregate_table", or "search_document" with group_by (grouped counts). */
  tool: string;
  documentId: string;
  /** aggregate_table: data rows the tool went through. */
  rows?: number;
  /** Grouped search: every matching line counted. */
  matches?: number;
  /** Grouped search that stopped early: it counted only part of the file (no `matches`). */
  partial?: true;
};

/**
 * What a reply was based on, recorded at run end from the harness result (zero tokens) and saved
 * with the message. Built by `buildMessageEvidence`, read through `answerBasis` (src/state/evidence.ts).
 * Replies from before this field, and runs without attached files, have none.
 */
export type MessageEvidence = {
  v: 1;
  /** At most 8 files (the ones the reply used come first). */
  files: EvidenceFile[];
  exact: EvidenceExact[];
  /**
   * Older tool rounds replaced by short stand-ins in the request that wrote the answer. Most of
   * this is routine (rounds older than the "keep full rounds" setting); see `trimmedToFit`.
   */
  maskedRounds: number;
  /**
   * The context window ran short before the answer: older results were masked beyond the "keep
   * full rounds" setting, or shrunk after an overflow (approximate: a silent pre-send shrink is not seen).
   */
  trimmedToFit?: true;
  /** The model was still calling tools when the turn limit made it answer. */
  outOfSteps: boolean;
  /** The turn limit, when `outOfSteps`. */
  maxTurns?: number;
  /** Tool calls the run made (any tool, failed ones included). */
  toolCalls: number;
  /** A raw (bypass) run: each file's `read` is the start of its text sent as is, cut to fit. */
  raw?: true;
};

/**
 * The first step of a question, chosen and run by code instead of the model (a recipe, see
 * src/state/recipes.ts): which recipe, on which attached file, and for the "lines" recipe the line
 * range (1-based, inclusive). Stored on the user message, so the send-when-ready queue, Regenerate
 * and Edit (with the same text) run the same first step. A pin whose recipe or file is unknown, or
 * whose file is no longer sent as a card, runs as a plain question.
 */
export type RecipePin = {
  recipeId: string;
  documentId: string;
  startLine?: number;
  endLine?: number;
};

export type ChatUiMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  createdAt?: number;
  /** User messages sent from a recipe chip (or with a pinned line range): the code-run first step. */
  pin?: RecipePin;
  thinking?: string;
  isThinking?: boolean;
  streaming?: boolean;
  toolSteps?: ToolStepRecord[];
  activity?: ActivityStep[];
  metrics?: MessageMetrics;
  citations?: CitationReport;
  /** What the reply was based on (files read, exact computations, limits hit). */
  evidence?: MessageEvidence;
  /** Raw error detail (English). Show `errorCode` translated as the headline when set. */
  error?: string;
  errorCode?: ChatErrorCode;
  errorParams?: Record<string, string | number>;
  bypassed?: boolean;
  savingsPercent?: number;
  finalSentTokens?: number;
  rawDocumentsTokens?: number;
};

export type Conversation = {
  id: string;
  /** "" = untitled (the UI shows a translated "New chat"). */
  title: string;
  /** True once the user renamed it (auto titles stop updating). */
  titleEdited?: boolean;
  createdAt: number;
  updatedAt: number;
  messages: ChatUiMessage[];
  /** Files attached to this chat (ids in the document store). Only these are sent. */
  documentIds?: string[];
};

/**
 * "unverified": an OpenAI-compatible server is configured (url + model + key if needed)
 * but has not answered a connection test in this session (amber pill, sending allowed).
 */
export type ModelStatus = "none" | "loading" | "ready" | "unverified" | "error" | "demo";

export const CUSTOM_TOOL_TEMPLATES: ReadonlyArray<Omit<CustomToolSpec, "id" | "enabled">> = [
  {
    name: "calc_expression",
    description: "Safely evaluate a JavaScript math or date calculation expression and return the value.",
    argName: "expression",
    argDescription: "Math expression or short JS calculation using `input`, e.g. '(3577100 / 1220).toFixed(2)'.",
    code: [
      "const expr = String(input ?? '').trim();",
      "if (!expr) throw new Error('expression is required');",
      "// Evaluate pure arithmetic or JSON expressions safely inside the worker",
      "const fn = new Function('return (' + expr + ')');",
      "return { expression: expr, value: fn() };",
    ].join("\n"),
  },
  {
    name: "extract_emails_urls",
    description: "Extract unique email addresses, IPv4 addresses, and URLs from a text snippet.",
    argName: "text",
    argDescription: "Text snippet to scan for emails, IPs, and URLs.",
    code: [
      "const src = String(input ?? '');",
      "const emails = [...new Set(src.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}/g) ?? [])];",
      "const urls = [...new Set(src.match(/https?:\\/\\/[^\\s)\"'>]+/g) ?? [])];",
      "const ips = [...new Set(src.match(/\\b(?:\\d{1,3}\\.){3}\\d{1,3}\\b/g) ?? [])];",
      "return { emails, urls, ips };",
    ].join("\n"),
  },
];
