/**
 * A typed stand-in for `useStudioState()` in SSR / unit tests of UI components: no hook, no
 * IndexedDB, no WebGPU, no timers.
 *
 * `mockStudioState(overrides)` returns a complete `StudioState`. The base object is typed as
 * `StudioState`, so a key the hook adds, renames or removes is a compile error here instead of a
 * silent gap. Defaults describe a first visit: in-browser (WebGPU) backend, WebGPU supported with
 * shader-f16, nothing loaded or downloaded (cache probed), no chats, no files, English labels.
 * Functions are no-ops that return the right kind of value (SendResult "sent", LoadResult "ready",
 * resolved promises, ...); pass `vi.fn()` overrides to assert calls.
 *
 * Ready-made states (also in `mockStates`, for loops): firstVisit, checkingGpu, noWebGpu, loading,
 * readyEmpty, chatWithMessages, demo, otherChatRunning, serverUnverified, loadFailed, returnVisit,
 * demoLoading, demoLoadFailed.
 *
 * Overrides are shallow and derived fields are NOT recomputed. When you change a source field, also
 * change what depends on it, or build the group with the helpers: `mockModelFields` (status,
 * labels, pill), `mockConversationFields` (chats, summaries, messages, running) and
 * `mockFileFields` (library, chat files, plan). Example:
 *
 *   mockStudioState({ ...mockModelFields({ backendTab: "webgpu", loadedPresetId: QWEN_2B }), settingsOpen: true })
 *
 * Time is fixed (`MOCK_NOW`) so rendered output is deterministic.
 */
import {
  DEFAULT_WEBLLM_MODEL,
  getWebLlmPreset,
  isThinkingModelId,
  recommendPreset,
  WEBLLM_PRESETS,
  type CachedModelInfo,
  type WebGpuSupport,
} from "../../src/adapters";
import { IndexedDbDocumentStore, planDocuments, resolveBudget } from "keyhole-harness";
import type { Budget, CitationReport, DocumentFormat, DocumentMeta, ToolStepRecord } from "keyhole-harness";
import {
  deriveModelStatus,
  isModelStatusReady,
  isOpenAiConfigured,
  modelShortLabelFor,
  nextConversationSummaries,
  readStoredOpenAiConfig,
  toastTone,
  type QueuedPrompt,
  type StorageEstimate,
} from "../../src/hooks/studioLogic";
import type { StudioState, WebLlmStatus } from "../../src/hooks/useStudioState";
import { createTranslator } from "../../src/i18n/translate";
import {
  advanceLoadProgress,
  completeLoadProgress,
  createLoadProgress,
  type LoadProgressState,
} from "../../src/state/loadProgress";
import {
  DEFAULT_HARNESS_UI_CONFIG,
  type ActivityStep,
  type ChatUiMessage,
  type Conversation,
  type HarnessUiConfig,
  type MessageEvidence,
  type ModelBackendTab,
  type OpenAiUiConfig,
  type StudioToast,
  type ToastCode,
} from "../../src/state/types";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** The fixed "now" of every mock (3 Dec 2026, 10:00 UTC). */
export const MOCK_NOW = Date.UTC(2026, 11, 3, 10, 0, 0);

/** Preset ids used by the fixtures. */
export const GEMMA_2B = DEFAULT_WEBLLM_MODEL;
export const QWEN_2B = "Qwen3.5-2B-q4f16_1-MLC";
export const QWEN_08B = "Qwen3.5-0.8B-q4f16_1-MLC";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const MIB = 1024 * 1024;

const en = createTranslator("en");

function shortNameOf(presetId: string): string {
  return getWebLlmPreset(presetId)?.shortName ?? presetId;
}

function presetBytes(presetId: string): number {
  return (getWebLlmPreset(presetId)?.downloadMB ?? 0) * MIB;
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

type DocInput = {
  id: string;
  name: string;
  format: DocumentFormat;
  mimeType: string;
  lines: number;
  characters: number;
  previewLines: string[];
  minutesAgo: number;
} & Partial<Pick<DocumentMeta, "outline" | "logProfile" | "csvProfile">>;

function docMeta(input: DocInput): DocumentMeta {
  const { minutesAgo, previewLines, outline, logProfile, csvProfile, ...rest } = input;
  return {
    ...rest,
    bytes: input.characters,
    textBytes: input.characters,
    jsonBytes: Math.round(input.characters * 1.06),
    estimatedTokens: Math.ceil(input.characters / 4),
    wrappedLines: input.lines,
    outline: outline ?? [],
    ...(logProfile ? { logProfile } : {}),
    ...(csvProfile ? { csvProfile } : {}),
    previewLines,
    createdAt: new Date(MOCK_NOW - minutesAgo * MINUTE).toISOString(),
  };
}

/** The four sample files (ids as in the app's samples), as document metadata. */
export const MOCK_DOCUMENTS: {
  readonly outageLog: DocumentMeta;
  readonly salesCsv: DocumentMeta;
  readonly handbook: DocumentMeta;
  readonly tinyNote: DocumentMeta;
} = {
  outageLog: docMeta({
    id: "sample-prod-outage",
    name: "prod-outage.log",
    format: "log",
    mimeType: "text/plain",
    lines: 1520,
    characters: 48_600,
    minutesAgo: 30,
    previewLines: [
      "2026-03-14T13:58:02Z INFO  api-gateway started (version 4.12.0)",
      "2026-03-14T13:58:03Z INFO  db-pool ready (max=50)",
      "2026-03-14T13:58:05Z INFO  GET /health 200 3ms",
    ],
    logProfile: {
      levels: { INFO: 1180, WARN: 142, ERROR: 198 },
      firstTimestamp: "2026-03-14T13:58:02Z",
      lastTimestamp: "2026-03-14T14:21:47Z",
      topIssues: [
        { template: "request timeout after <n>ms", level: "ERROR", count: 176, firstLine: 1210, lastLine: 1388 },
        { template: "db pool exhausted (max=<n>)", level: "ERROR", count: 1, firstLine: 1204 },
      ],
    },
  }),
  salesCsv: docMeta({
    id: "sample-sales-2026",
    name: "sales-2026.csv",
    format: "csv",
    mimeType: "text/csv",
    lines: 241,
    characters: 9_640,
    minutesAgo: 30,
    previewLines: ["date,region,product,units,revenue_usd", "2026-01-02,EMEA,Basic,42,4158", "2026-01-02,APAC,Pro,17,8483"],
    csvProfile: {
      separator: ",",
      rowCount: 240,
      columnCount: 5,
      columns: [
        { name: "date", type: "date", nonEmpty: 240, distinctEstimate: 240, min: "2026-01-02", max: "2026-08-28", samples: ["2026-01-02"] },
        { name: "region", type: "string", nonEmpty: 240, distinctEstimate: 4, samples: ["EMEA", "APAC", "NA", "LATAM"] },
        { name: "product", type: "string", nonEmpty: 240, distinctEstimate: 3, samples: ["Basic", "Pro", "Team"] },
        { name: "units", type: "number", nonEmpty: 240, distinctEstimate: 96, min: 3, max: 148, samples: ["42", "17"] },
        { name: "revenue_usd", type: "number", nonEmpty: 240, distinctEstimate: 231, min: 297, max: 98_500, samples: ["4158", "8483"] },
      ],
    },
  }),
  handbook: docMeta({
    id: "sample-arch-handbook",
    name: "architecture-handbook.md",
    format: "markdown",
    mimeType: "text/markdown",
    lines: 610,
    characters: 30_200,
    minutesAgo: 30,
    previewLines: ["# Architecture handbook", "", "This handbook describes how the platform is built and operated."],
    outline: [
      { line: 1, level: 1, title: "Architecture handbook", kind: "heading" },
      { line: 12, level: 2, title: "Services", kind: "heading" },
      { line: 148, level: 2, title: "Data stores", kind: "heading" },
      { line: 402, level: 2, title: "Incident response", kind: "heading" },
    ],
  }),
  tinyNote: docMeta({
    id: "sample-tiny-note",
    name: "tiny-note.txt",
    format: "text",
    mimeType: "text/plain",
    lines: 6,
    characters: 320,
    minutesAgo: 30,
    previewLines: ["Reminder: rotate the staging API keys on Friday."],
  }),
};

const ALL_DOCUMENTS: DocumentMeta[] = [
  MOCK_DOCUMENTS.outageLog,
  MOCK_DOCUMENTS.salesCsv,
  MOCK_DOCUMENTS.handbook,
  MOCK_DOCUMENTS.tinyNote,
];

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

const RUN_START = MOCK_NOW - 6 * MINUTE;

const SEARCH_STEP: ToolStepRecord = {
  id: "step-1",
  turn: 1,
  name: "search_document",
  args: { document: "prod-outage.log", query: "ERROR|timeout", maxResults: 20 },
  describe: 'Search prod-outage.log for "ERROR|timeout"',
  summary: "20 matches in prod-outage.log (L1204–L1391)",
  startedAt: RUN_START + 5_300,
  durationMs: 120,
  resultChars: 2_840,
  resultTokens: 710,
};

const OUTAGE_CITATIONS: CitationReport = {
  checked: 3,
  supported: 2,
  unchecked: 0,
  unsupported: [{ document: "prod-outage.log", line: 1391 }],
  citations: [
    { document: "prod-outage.log", documentId: "sample-prod-outage", from: 1204, to: 1204, form: "line", status: "supported" },
    { document: "prod-outage.log", documentId: "sample-prod-outage", from: 1210, to: 1388, form: "line", status: "supported" },
    { document: "prod-outage.log", documentId: "sample-prod-outage", from: 1391, to: 1391, form: "line", status: "unsupported" },
  ],
};

/** What the outage reply was based on: a search of the log (a card), the short note in the prompt. */
const OUTAGE_EVIDENCE: MessageEvidence = {
  v: 1,
  files: [
    {
      id: "sample-prod-outage",
      name: "prod-outage.log",
      placement: "card",
      totalLines: 1520,
      read: [],
      matched: [[1200, 1214], [1384, 1395]],
      cited: [[1204, 1204], [1210, 1214], [1384, 1388]],
      seen: 27,
      calls: 1,
      named: true,
    },
  ],
  exact: [],
  maskedRounds: 0,
  outOfSteps: false,
  toolCalls: 1,
};

const OUTAGE_THOUGHT_1 =
  "The user wants the root cause of the outage. The log is about 12k tokens, so it is not inline. I should search it for ERROR and timeout lines first.";
const OUTAGE_THOUGHT_2 =
  "Line 1204 shows the pool exhausted at 14:02:11, then timeouts from L1210 to L1388. The retry storm made it worse. That is the root cause.";
const RUNNING_THOUGHT =
  "The user wants Q3 revenue per region. Q3 is July to September, so I need rows dated 2026-07-01 to 2026-09-30";

const OUTAGE_ACTIVITY: ActivityStep[] = [
  {
    kind: "thinking",
    id: "act-1",
    turn: 1,
    text: OUTAGE_THOUGHT_1,
    startedAt: RUN_START + 400,
    lastDeltaAt: RUN_START + 5_200,
    endedAt: RUN_START + 5_300,
  },
  {
    kind: "tool",
    id: "act-2",
    turn: 1,
    callId: "call-1",
    name: SEARCH_STEP.name,
    describe: SEARCH_STEP.describe,
    args: SEARCH_STEP.args,
    startedAt: SEARCH_STEP.startedAt,
    endedAt: SEARCH_STEP.startedAt + SEARCH_STEP.durationMs,
    status: "done",
    step: SEARCH_STEP,
  },
  {
    kind: "notice",
    id: "act-3",
    turn: 2,
    tone: "info",
    text: "Masked 2 older tool rounds (1,840 tokens) to stay within the context window.",
    at: RUN_START + 5_500,
    key: "masking:2:1840",
    code: "masking",
    params: { rounds: 2, tokens: 1840 },
  },
  {
    kind: "thinking",
    id: "act-4",
    turn: 2,
    text: OUTAGE_THOUGHT_2,
    startedAt: RUN_START + 5_600,
    lastDeltaAt: RUN_START + 9_100,
    endedAt: RUN_START + 9_200,
  },
];

/** Individual messages, for MessageItem / ThinkingPanel tests. */
export const MOCK_MESSAGES: {
  /** English question about an attached file. */
  readonly userQuestion: ChatUiMessage;
  /** Reply with reasoning, a tool step, a notice, citations (one unsupported), evidence (basis line), metrics, a table, inline code. */
  readonly assistantWithTools: ChatUiMessage;
  /** Hebrew question. */
  readonly hebrewUser: ChatUiMessage;
  /** Hebrew reply with Latin file names, citations and inline code; generated by another model. */
  readonly hebrewAssistant: ChatUiMessage;
  readonly userFollowUp: ChatUiMessage;
  /** Failed reply: no text, `errorCode` "context-overflow" + raw detail. */
  readonly erroredAssistant: ChatUiMessage;
  readonly runningUser: ChatUiMessage;
  /** Reply still generating: live reasoning, no answer text yet. */
  readonly streamingAssistant: ChatUiMessage;
} = {
  userQuestion: {
    id: "msg-1",
    role: "user",
    text: "What caused the outage in prod-outage.log? Cite the lines.",
    createdAt: RUN_START,
  },
  assistantWithTools: {
    id: "msg-2",
    role: "assistant",
    createdAt: RUN_START + 200,
    text: [
      "The outage was caused by **database connection pool exhaustion**, which then cascaded into request timeouts.",
      "",
      "1. At 14:02:11 the pool hit its limit of 50 connections (prod-outage.log L1204).",
      "2. Requests waiting for a connection timed out after 30 s (prod-outage.log L1210-L1388).",
      "3. Client retries tripled the load and kept the pool saturated (prod-outage.log L1391).",
      "",
      "| Time | Event |",
      "|---|---|",
      "| 14:02:11 | Pool exhausted |",
      "| 14:02:41 | First timeouts |",
      "| 14:09:05 | Retry storm |",
      "",
      "**Fix:** raise `pool.maxSize`, add a circuit breaker, and back off retries with jitter.",
    ].join("\n"),
    thinking: `${OUTAGE_THOUGHT_1}\n\n${OUTAGE_THOUGHT_2}`,
    activity: OUTAGE_ACTIVITY,
    toolSteps: [SEARCH_STEP],
    citations: OUTAGE_CITATIONS,
    evidence: OUTAGE_EVIDENCE,
    metrics: {
      modelLabel: shortNameOf(QWEN_2B),
      backend: "webgpu",
      startedAt: RUN_START + 200,
      firstThinkingAt: RUN_START + 400,
      firstTextAt: RUN_START + 9_300,
      endedAt: RUN_START + 14_800,
      thinkingMs: 8_700,
      outputTokens: 212,
      outputTokensEstimated: false,
      thoughtTokens: 156,
      thoughtTokensEstimated: true,
      inputTokens: 3_180,
      requests: 2,
      turns: 2,
      finishReason: "stop",
      contextTokens: 4_096,
      finalSentTokens: 3_420,
      ttftMs: 200,
      decodeTps: 18.6,
      decodeTpsEstimated: false,
      prefillTps: 412.5,
      requestLog: [
        {
          kind: "turn",
          startedAt: RUN_START + 200,
          firstDeltaAt: RUN_START + 400,
          endedAt: RUN_START + 5_300,
          promptTokens: 1_580,
          completionTokens: 96,
          decodeTps: 19.1,
          prefillTps: 420.2,
          finish: "tool_calls",
        },
        {
          kind: "turn",
          startedAt: RUN_START + 5_500,
          firstDeltaAt: RUN_START + 5_600,
          endedAt: RUN_START + 14_800,
          promptTokens: 3_420,
          completionTokens: 272,
          decodeTps: 18.2,
          prefillTps: 405,
          finish: "stop",
        },
      ],
    },
    savingsPercent: 72,
    finalSentTokens: 3_420,
    rawDocumentsTokens: 12_150,
  },
  hebrewUser: {
    id: "msg-3",
    role: "user",
    text: "תוכל לסכם את זה בעברית? שלוש נקודות בבקשה.",
    createdAt: RUN_START + 60_000,
  },
  hebrewAssistant: {
    id: "msg-4",
    role: "assistant",
    createdAt: RUN_START + 60_200,
    text: [
      "**סיכום התקלה:**",
      "",
      "- מאגר החיבורים למסד הנתונים התמלא ב־14:02:11 (prod-outage.log L1204).",
      "- בקשות שחיכו לחיבור נכשלו אחרי 30 שניות (prod-outage.log L1210-L1388).",
      "- ניסיונות חוזרים של הלקוחות הכפילו את העומס, ולכן כדאי להגדיל את `pool.maxSize`.",
    ].join("\n"),
    citations: {
      checked: 2,
      supported: 2,
      unchecked: 0,
      unsupported: [],
      citations: [
        { document: "prod-outage.log", documentId: "sample-prod-outage", from: 1204, to: 1204, form: "line", status: "supported" },
        { document: "prod-outage.log", documentId: "sample-prod-outage", from: 1210, to: 1388, form: "line", status: "supported" },
      ],
    },
    metrics: {
      modelLabel: shortNameOf(GEMMA_2B),
      backend: "webgpu",
      startedAt: RUN_START + 60_200,
      firstTextAt: RUN_START + 60_820,
      endedAt: RUN_START + 65_100,
      outputTokens: 96,
      outputTokensEstimated: false,
      inputTokens: 3_610,
      requests: 1,
      turns: 1,
      finishReason: "stop",
      contextTokens: 4_096,
      finalSentTokens: 3_610,
      ttftMs: 620,
      decodeTps: 24.3,
      decodeTpsEstimated: false,
    },
  },
  userFollowUp: {
    id: "msg-5",
    role: "user",
    text: "Now compare it with the Q3 numbers in sales-2026.csv.",
    createdAt: RUN_START + 4 * MINUTE,
  },
  erroredAssistant: {
    id: "msg-6",
    role: "assistant",
    createdAt: RUN_START + 4 * MINUTE + 200,
    text: "",
    error: "Prompt tokens exceed context window size: number of prompt tokens: 4388; context window size: 4096.",
    errorCode: "context-overflow",
    activity: [
      {
        kind: "notice",
        id: "act-5",
        turn: 1,
        tone: "warn",
        text: "The request did not fit the context window; retried with older tool results removed.",
        at: RUN_START + 4 * MINUTE + 900,
        code: "overflow-recovery",
      },
    ],
    metrics: {
      modelLabel: shortNameOf(QWEN_2B),
      backend: "webgpu",
      startedAt: RUN_START + 4 * MINUTE + 200,
      endedAt: RUN_START + 4 * MINUTE + 1_400,
      requests: 2,
      turns: 1,
      finishReason: "error",
      contextTokens: 4_096,
    },
  },
  runningUser: {
    id: "msg-7",
    role: "user",
    text: "Summarize Q3 revenue by region from sales-2026.csv.",
    createdAt: MOCK_NOW - 5_000,
  },
  streamingAssistant: {
    id: "msg-8",
    role: "assistant",
    createdAt: MOCK_NOW - 4_800,
    text: "",
    streaming: true,
    isThinking: true,
    thinking: RUNNING_THOUGHT,
    activity: [
      {
        kind: "thinking",
        id: "act-6",
        turn: 1,
        text: RUNNING_THOUGHT,
        startedAt: MOCK_NOW - 4_000,
        lastDeltaAt: MOCK_NOW - 100,
      },
    ],
    metrics: {
      modelLabel: shortNameOf(QWEN_2B),
      backend: "webgpu",
      startedAt: MOCK_NOW - 4_800,
      firstThinkingAt: MOCK_NOW - 4_000,
    },
  },
};

// ---------------------------------------------------------------------------
// Conversations
// ---------------------------------------------------------------------------

/** Saved chats: one with every message kind, a Hebrew-titled one, an untitled old one, a running one. */
export const MOCK_CONVERSATIONS: {
  readonly outage: Conversation;
  readonly hebrew: Conversation;
  readonly untitled: Conversation;
  readonly running: Conversation;
} = {
  outage: {
    id: "conv-outage",
    title: "Outage root cause",
    createdAt: RUN_START,
    updatedAt: RUN_START + 4 * MINUTE + 1_400,
    messages: [
      MOCK_MESSAGES.userQuestion,
      MOCK_MESSAGES.assistantWithTools,
      MOCK_MESSAGES.hebrewUser,
      MOCK_MESSAGES.hebrewAssistant,
      MOCK_MESSAGES.userFollowUp,
      MOCK_MESSAGES.erroredAssistant,
    ],
    documentIds: [MOCK_DOCUMENTS.outageLog.id, MOCK_DOCUMENTS.salesCsv.id],
  },
  hebrew: {
    id: "conv-hebrew",
    title: "ברכה בעברית",
    titleEdited: true,
    createdAt: MOCK_NOW - 3 * DAY,
    updatedAt: MOCK_NOW - 3 * DAY + 2 * MINUTE,
    messages: [
      { id: "msg-h1", role: "user", text: "שלום! מה שלומך?", createdAt: MOCK_NOW - 3 * DAY },
      {
        id: "msg-h2",
        role: "assistant",
        text: "שלום! אני בסדר, תודה. במה אפשר לעזור היום?",
        createdAt: MOCK_NOW - 3 * DAY + 1_000,
        metrics: { modelLabel: shortNameOf(GEMMA_2B), backend: "webgpu", startedAt: MOCK_NOW - 3 * DAY + 1_000, finishReason: "stop" },
      },
    ],
  },
  untitled: {
    id: "conv-untitled",
    title: "",
    createdAt: MOCK_NOW - 20 * DAY,
    updatedAt: MOCK_NOW - 20 * DAY + MINUTE,
    messages: [
      { id: "msg-u1", role: "user", text: "hi", createdAt: MOCK_NOW - 20 * DAY },
      {
        id: "msg-u2",
        role: "assistant",
        text: "Hello! How can I help?",
        createdAt: MOCK_NOW - 20 * DAY + 1_000,
        metrics: { modelLabel: shortNameOf(QWEN_08B), backend: "webgpu", startedAt: MOCK_NOW - 20 * DAY + 1_000, finishReason: "stop" },
      },
    ],
  },
  running: {
    id: "conv-running",
    title: "Q3 revenue by region",
    createdAt: MOCK_NOW - 5_000,
    updatedAt: MOCK_NOW - 100,
    messages: [MOCK_MESSAGES.runningUser, MOCK_MESSAGES.streamingAssistant],
    documentIds: [MOCK_DOCUMENTS.salesCsv.id],
  },
};

// ---------------------------------------------------------------------------
// Field groups (keep derived fields consistent)
// ---------------------------------------------------------------------------

/** Inputs of {@link mockModelFields}. */
export type MockModelInput = {
  backendTab: ModelBackendTab;
  webLlmStatus?: WebLlmStatus;
  loadingPresetId?: string | null;
  loadedPresetId?: string | null;
  lastLoadedPresetId?: string | null;
  openAiConfig?: OpenAiUiConfig;
  /** The server answered a connection test in this session. */
  openAiVerified?: boolean;
};

/**
 * Backend and readiness fields, derived like the hook does: modelStatus, modelReady,
 * pillPresetId, modelShortLabel, activeModelLabel (English), modelSupportsThinking.
 */
export function mockModelFields(input: MockModelInput): Pick<
  StudioState,
  | "backendTab"
  | "webLlmStatus"
  | "loadingPresetId"
  | "loadedPresetId"
  | "lastLoadedPresetId"
  | "pillPresetId"
  | "openAiConfig"
  | "modelStatus"
  | "modelReady"
  | "modelShortLabel"
  | "activeModelLabel"
  | "modelSupportsThinking"
> {
  const loadingPresetId = input.loadingPresetId ?? null;
  const loadedPresetId = input.loadedPresetId ?? null;
  const lastLoadedPresetId = input.lastLoadedPresetId ?? loadedPresetId;
  const webLlmStatus: WebLlmStatus =
    input.webLlmStatus ?? (loadingPresetId !== null ? "loading" : loadedPresetId !== null ? "ready" : "idle");
  const openAiConfig = input.openAiConfig ?? readStoredOpenAiConfig({}, "");
  const modelStatus = deriveModelStatus({
    backendTab: input.backendTab,
    webLlmStatus,
    loadingPresetId,
    loadedPresetId,
    openAiVerified: input.openAiVerified === true,
    openAiConfigured: isOpenAiConfigured(openAiConfig),
  });
  const pillPresetId = loadingPresetId ?? loadedPresetId;
  const modelShortLabel = modelShortLabelFor(
    { backendTab: input.backendTab, presetId: pillPresetId, openAiModel: openAiConfig.model },
    (key) => en(key),
  );
  const activeModelLabel =
    input.backendTab === "demo"
      ? en("app.model.demoLong")
      : input.backendTab === "webgpu"
        ? loadingPresetId !== null
          ? en("app.model.loading", { model: shortNameOf(loadingPresetId) })
          : loadedPresetId !== null
            ? `${loadedPresetId} (WebGPU)`
            : en("app.model.none")
        : `${openAiConfig.model.trim() || en("app.model.server")} (${openAiConfig.presetId})`;
  const thinkingPresetId = pillPresetId ?? lastLoadedPresetId;
  const modelSupportsThinking =
    input.backendTab === "webgpu" ? (thinkingPresetId ? isThinkingModelId(thinkingPresetId) : false) : true;
  return {
    backendTab: input.backendTab,
    webLlmStatus,
    loadingPresetId,
    loadedPresetId,
    lastLoadedPresetId,
    pillPresetId,
    openAiConfig,
    modelStatus,
    modelReady: isModelStatusReady(modelStatus),
    modelShortLabel,
    activeModelLabel,
    modelSupportsThinking,
  };
}

/** Chat list fields: summaries (newest first), the active chat's messages, the running chat. */
export function mockConversationFields(
  conversations: readonly Conversation[],
  activeConversationId: string | null,
  runningConversationId: string | null = null,
): Pick<
  StudioState,
  | "conversations"
  | "conversationSummaries"
  | "activeConversationId"
  | "runningConversationId"
  | "messages"
  | "isRunning"
  | "sidebarOpen"
> {
  const list = [...conversations];
  const active = list.find((c) => c.id === activeConversationId) ?? null;
  return {
    conversations: list,
    conversationSummaries: nextConversationSummaries(null, list, runningConversationId),
    activeConversationId: active ? active.id : null,
    runningConversationId,
    messages: active ? active.messages : [],
    isRunning: runningConversationId !== null,
    sidebarOpen: list.length > 0,
  };
}

/** File fields: the library, the files of the current chat (or draft) and the plan for them. */
export function mockFileFields(
  documents: readonly DocumentMeta[],
  chatDocumentIds: readonly string[],
  options: { draft?: boolean; budget?: Budget } = {},
): Pick<StudioState, "documents" | "chatDocuments" | "chatDocumentIds" | "draftDocumentIds" | "livePlan"> {
  const byId = new Map(documents.map((d) => [d.id, d] as const));
  const ids = chatDocumentIds.filter((id) => byId.has(id));
  const chatDocuments = ids.flatMap((id) => {
    const doc = byId.get(id);
    return doc ? [doc] : [];
  });
  return {
    documents: [...documents],
    chatDocuments,
    chatDocumentIds: ids,
    draftDocumentIds: options.draft ? ids : [],
    livePlan: chatDocuments.length > 0 ? planDocuments(chatDocuments, options.budget ?? budgetFor(DEFAULT_HARNESS_UI_CONFIG)) : null,
  };
}

function budgetFor(config: HarnessUiConfig): Budget {
  return resolveBudget({
    inlineTokens: config.inlineTokens,
    contextTokens: config.contextTokens,
    reservedTokens: Math.min(config.reservedTokens, Math.max(512, config.contextTokens - 1024)),
    toolResultCharacters: config.toolResultCharacters,
  });
}

function cacheFor(entries: Readonly<Record<string, CachedModelInfo>> = {}): Record<string, CachedModelInfo> {
  const out: Record<string, CachedModelInfo> = {};
  for (const preset of WEBLLM_PRESETS) out[preset.id] = entries[preset.id] ?? { cached: false };
  return out;
}

function cachedEntry(presetId: string): CachedModelInfo {
  const bytes = presetBytes(presetId);
  return { cached: true, bytes, totalBytes: bytes };
}

function toast(id: string, code: ToastCode, params: Record<string, string | number>, at: number): StudioToast {
  return { id, code, tone: toastTone(code), params, at };
}

const WEBGPU_OK: WebGpuSupport = { supported: true, adapterName: "Mock GPU (WebGPU)", hasShaderF16: true };
const STORAGE: StorageEstimate = { usage: 3 * MIB, quota: 60 * 1024 * MIB };

/** A download of `presetId` that reached `percent` % after `seconds` s (built with the real reducer). */
function downloadProgress(presetId: string, percent: number, seconds: number): LoadProgressState {
  const totalMB = getWebLlmPreset(presetId)?.downloadMB ?? 1000;
  const startedAt = MOCK_NOW - seconds * 1000;
  let state = createLoadProgress({ startedAt, totalMB });
  state = advanceLoadProgress(state, { progress: 0, text: "Start to fetch params" }, startedAt + 1_000);
  const steps = 10;
  for (let i = 1; i <= steps; i += 1) {
    const share = (percent / 100) * (i / steps);
    const mb = Math.round(totalMB * share);
    const at = startedAt + 1_000 + ((seconds * 1000 - 1_000) * i) / steps;
    const text = `Fetching param cache[${Math.max(1, Math.round(30 * share))}/30]: ${mb}MB fetched. ${Math.floor(share * 100)}% completed, ${Math.round((at - startedAt) / 1000)} secs elapsed. It can take a while when we first visit this page to populate the cache. Later refreshes will become faster.`;
    state = advanceLoadProgress(state, { progress: share, text }, at);
  }
  return state;
}

/** A finished load of a cached model that took `seconds` s and ended `endedAgoMs` ago. */
function finishedProgress(presetId: string, seconds: number, endedAgoMs: number): LoadProgressState {
  const endedAt = MOCK_NOW - endedAgoMs;
  const startedAt = endedAt - seconds * 1000;
  let state = createLoadProgress({ startedAt, totalMB: getWebLlmPreset(presetId)?.downloadMB, cachedHint: true });
  state = advanceLoadProgress(state, { progress: 0.5, text: "Loading model from cache[15/30]: 700MB loaded. 50% completed" }, startedAt + seconds * 400);
  state = advanceLoadProgress(state, { progress: 1, text: "Loading GPU shader modules[60/60]: 100% completed" }, endedAt - 500);
  state = advanceLoadProgress(state, { progress: 1, text: "Finish loading on WebGPU - mock gpu" }, endedAt);
  return completeLoadProgress(state, endedAt);
}

// ---------------------------------------------------------------------------
// The mock
// ---------------------------------------------------------------------------

/** A complete `StudioState` for a first visit, with `overrides` applied on top (shallow). */
export function mockStudioState(overrides: Partial<StudioState> = {}): StudioState {
  const config: HarnessUiConfig = { ...DEFAULT_HARNESS_UI_CONFIG };
  const model = mockModelFields({ backendTab: "webgpu" });
  const base: StudioState = {
    store: new IndexedDbDocumentStore("tiny-harness-studio-mock"),

    // UI
    uiMode: "minimal",
    setUiMode: () => undefined,
    vizTab: "timeline",
    setVizTab: () => undefined,
    settingsOpen: false,
    setSettingsOpen: () => undefined,
    modelPicker: null,
    openModelPicker: () => undefined,
    closeModelPicker: () => undefined,
    sidebarOpen: false,
    setSidebarOpen: () => undefined,

    // Files
    documents: [],
    storedDocsMap: {},
    chatDocuments: [],
    chatDocumentIds: [],
    draftDocumentIds: [],
    attachDocument: () => undefined,
    detachDocument: () => undefined,
    addFiles: async () => ({ added: [], failed: [] }),
    handleUploadFiles: async () => [],
    handlePasteDocument: async (name) => `doc-${name}`,
    handleLoadSamples: async () => ALL_DOCUMENTS.map((d) => d.id),
    handleDeleteDocument: async () => undefined,
    handleClearDocuments: async () => undefined,

    // Settings
    config,
    setConfig: () => undefined,
    customTools: [],
    addCustomTool: () => undefined,
    toggleCustomTool: () => undefined,
    deleteCustomTool: () => undefined,
    handleResetConfig: () => undefined,
    handleExportConfigJson: () => JSON.stringify({ config, customTools: [] }, null, 2),
    handleImportConfigJson: () => ({ ok: true }),
    autoLoadLastModel: true,
    setAutoLoadLastModel: () => undefined,
    webSearchKeys: { tavily: "", exa: "" },
    setWebSearchKey: () => undefined,
    urlApproval: null,
    answerUrlApproval: () => undefined,

    // Backends
    backendTab: model.backendTab,
    setBackendTab: () => undefined,
    switchToDemo: async () => undefined,
    switchToOpenAi: () => undefined,
    switchToWebGpu: () => undefined,

    // In-browser models
    webGpuSupport: WEBGPU_OK,
    recommendedPresetId: recommendPreset({ hasShaderF16: true }),
    webLlmStatus: model.webLlmStatus,
    webLlmProgress: null,
    loadProgress: null,
    webLlmError: null,
    failedPresetId: null,
    loadingPresetId: model.loadingPresetId,
    loadedPresetId: model.loadedPresetId,
    pillPresetId: model.pillPresetId,
    loadStartedAt: null,
    lastLoadedPresetId: model.lastLoadedPresetId,
    fallbackPresetId: null,
    lastLoadCrashed: false,
    lastLoadCrashedPresetId: null,
    otherTabLoading: null,
    clearLastLoadCrashed: () => undefined,
    handleLoadWebLlm: async () => "ready",
    handleCancelLoad: () => undefined,
    handleUnloadWebLlm: async () => undefined,
    cachedModels: cacheFor(),
    cacheProbeDone: true,
    refreshCachedModels: async () => undefined,
    deleteCachedModel: async () => ({ ok: true }),
    deleteAllCachedModels: async () => ({ ok: true }),
    storageEstimate: STORAGE,
    refreshStorageEstimate: async () => STORAGE,

    // Servers
    openAiConfig: model.openAiConfig,
    setOpenAiConfig: () => undefined,
    openAiStatus: "unknown",
    openAiModels: [],
    openAiError: null,
    testOpenAiConnection: async () => ({ ok: true, models: ["qwen2.5:3b", "llama3.2:3b"] }),
    connectOpenAi: async (candidate) => ({ ok: true, models: [candidate.model] }),

    // Readiness
    modelStatus: model.modelStatus,
    modelReady: model.modelReady,
    appAdapter: () => null,
    modelShortLabel: model.modelShortLabel,
    modelSupportsThinking: model.modelSupportsThinking,
    activeModelLabel: model.activeModelLabel,
    modelAttention: 0,

    // Harness plan
    resolvedBudget: budgetFor(config),
    livePlan: null,

    // Conversations
    conversations: [],
    conversationSummaries: [],
    activeConversationId: null,
    runningConversationId: null,
    selectConversation: () => undefined,
    newConversation: () => undefined,
    renameConversation: () => undefined,
    deleteConversation: () => undefined,
    deleteAllConversations: () => undefined,
    exportConversationMarkdown: () => "",
    downloadConversation: () => undefined,

    // Chat
    messages: [],
    inputText: "",
    setInputText: () => undefined,
    isRunning: false,
    handleSend: () => "sent",
    queuedPrompt: null,
    cancelQueuedSend: () => undefined,
    queueSendAndLoad: () => "queued",
    handleStop: () => undefined,
    handleClearChat: () => undefined,
    handleRegenerate: () => "sent",
    handleEditAndResend: () => "sent",

    // Visualizer
    events: [],
    steps: [],
    activeCalls: [],
    snapshots: [],
    coverage: {},
    lastResult: null,
    jumpTarget: null,
    handleJumpToCitation: () => undefined,

    // Toasts
    toasts: [],
    dismissToast: () => undefined,
  };
  return { ...base, ...overrides };
}

// ---------------------------------------------------------------------------
// Ready-made states
// ---------------------------------------------------------------------------

/** First visit: WebGPU with shader-f16, nothing downloaded, no chats (the launcher hero). */
export const firstVisit: StudioState = mockStudioState();

/** WebGPU support not known yet ("Checking your GPU…"; load buttons disabled); cache probe pending. */
export const checkingGpu: StudioState = mockStudioState({
  webGpuSupport: null,
  recommendedPresetId: recommendPreset({ hasShaderF16: null }),
  cacheProbeDone: false,
  storageEstimate: null,
});

/** This browser has no WebGPU: server form and demo become primary. */
export const noWebGpu: StudioState = mockStudioState({
  webGpuSupport: { supported: false, reason: "navigator.gpu is not available in this browser." },
  recommendedPresetId: recommendPreset({ hasShaderF16: null }),
});

/** Gemma 2 2B downloading (40 % of the download, ~34 % overall) with a prompt queued in the new-chat draft. */
export const loading: StudioState = (() => {
  const progress = downloadProgress(GEMMA_2B, 40, 46);
  const queued: QueuedPrompt = {
    text: "Summarize the attached outage log in three bullet points.",
    conversationId: null,
    presetId: GEMMA_2B,
  };
  return mockStudioState({
    ...mockModelFields({ backendTab: "webgpu", loadingPresetId: GEMMA_2B }),
    ...mockFileFields(ALL_DOCUMENTS, [MOCK_DOCUMENTS.outageLog.id], { draft: true }),
    loadProgress: progress,
    loadStartedAt: progress.startedAt,
    webLlmProgress: {
      progress: 0.4,
      timeElapsed: 46,
      text: "Fetching param cache[12/30]: 560MB fetched. 40% completed, 46 secs elapsed.",
    },
    queuedPrompt: queued,
  });
})();

/** Gemma 2 2B just loaded (success toast), empty new chat (the greeting). */
export const readyEmpty: StudioState = mockStudioState({
  ...mockModelFields({ backendTab: "webgpu", loadedPresetId: GEMMA_2B }),
  loadProgress: finishedProgress(GEMMA_2B, 41, 2_000),
  loadStartedAt: MOCK_NOW - 43_000,
  cachedModels: cacheFor({ [GEMMA_2B]: cachedEntry(GEMMA_2B) }),
  storageEstimate: { usage: presetBytes(GEMMA_2B) + 3 * MIB, quota: STORAGE.quota },
  toasts: [toast("toast-1", "model-ready", { model: shortNameOf(GEMMA_2B), seconds: 41 }, MOCK_NOW - 2_000)],
});

/**
 * Qwen 3.5 2B ready; the active chat holds every message kind (reasoning + tool step + notice +
 * citations + metrics, a Hebrew exchange from another model, an errored last reply); three saved chats.
 */
export const chatWithMessages: StudioState = mockStudioState({
  ...mockModelFields({ backendTab: "webgpu", loadedPresetId: QWEN_2B }),
  ...mockConversationFields(
    [MOCK_CONVERSATIONS.outage, MOCK_CONVERSATIONS.hebrew, MOCK_CONVERSATIONS.untitled],
    MOCK_CONVERSATIONS.outage.id,
  ),
  ...mockFileFields(ALL_DOCUMENTS, MOCK_CONVERSATIONS.outage.documentIds ?? []),
  loadProgress: finishedProgress(QWEN_2B, 12, 10 * MINUTE),
  loadStartedAt: MOCK_NOW - 10 * MINUTE - 12_000,
  cachedModels: cacheFor({ [GEMMA_2B]: cachedEntry(GEMMA_2B), [QWEN_2B]: cachedEntry(QWEN_2B) }),
  steps: [SEARCH_STEP],
});

/** Scripted demo with the sample files attached to the empty new chat (the demo banner). */
export const demo: StudioState = mockStudioState({
  ...mockModelFields({ backendTab: "demo" }),
  ...mockFileFields(
    ALL_DOCUMENTS,
    ALL_DOCUMENTS.map((d) => d.id),
    { draft: true },
  ),
});

/** A reply is generating in another chat (sidebar spinner); the open chat is idle, so sending is "busy". */
export const otherChatRunning: StudioState = mockStudioState({
  ...mockModelFields({ backendTab: "webgpu", loadedPresetId: QWEN_2B }),
  ...mockConversationFields(
    [MOCK_CONVERSATIONS.running, MOCK_CONVERSATIONS.outage, MOCK_CONVERSATIONS.hebrew],
    MOCK_CONVERSATIONS.outage.id,
    MOCK_CONVERSATIONS.running.id,
  ),
  ...mockFileFields(ALL_DOCUMENTS, MOCK_CONVERSATIONS.outage.documentIds ?? []),
  cachedModels: cacheFor({ [QWEN_2B]: cachedEntry(QWEN_2B) }),
  handleSend: () => "busy",
  handleRegenerate: () => "busy",
  handleEditAndResend: () => "busy",
});

/** An Ollama server is configured but not tested this session (amber pill; sending allowed). */
export const serverUnverified: StudioState = mockStudioState({
  ...mockModelFields({ backendTab: "openai" }),
  openAiStatus: "unknown",
});

/** Loading Gemma 2 2B ran out of GPU memory; Qwen 3.5 0.8B was loaded before (fallback). */
export const loadFailed: StudioState = mockStudioState({
  ...mockModelFields({ backendTab: "webgpu", webLlmStatus: "error", lastLoadedPresetId: QWEN_08B }),
  webLlmError: {
    code: "out-of-memory",
    detail: "Device lost: GPU out of memory while allocating buffer of 268435456 bytes.",
  },
  failedPresetId: GEMMA_2B,
  fallbackPresetId: QWEN_08B,
  cachedModels: cacheFor({ [QWEN_08B]: cachedEntry(QWEN_08B) }),
  toasts: [toast("toast-2", "load-failed", { model: shortNameOf(GEMMA_2B) }, MOCK_NOW - 1_000)],
});

/** Return visit: Gemma 2 2B downloaded earlier (not loaded yet), auto-load off, one saved chat. */
export const returnVisit: StudioState = mockStudioState({
  ...mockModelFields({ backendTab: "webgpu", lastLoadedPresetId: GEMMA_2B }),
  ...mockConversationFields([MOCK_CONVERSATIONS.hebrew], null),
  autoLoadLastModel: false,
  cachedModels: cacheFor({ [GEMMA_2B]: cachedEntry(GEMMA_2B) }),
  storageEstimate: { usage: presetBytes(GEMMA_2B) + 3 * MIB, quota: STORAGE.quota },
});

/** "Try the demo while you wait": the demo while Gemma 2 2B downloads (as in `loading`). */
export const demoLoading: StudioState = mockStudioState({
  ...demo,
  ...mockModelFields({ backendTab: "demo", loadingPresetId: GEMMA_2B }),
  loadProgress: loading.loadProgress,
  loadStartedAt: loading.loadStartedAt,
  webLlmProgress: loading.webLlmProgress,
});

/** The demo after loading Gemma 2 2B failed meanwhile (out of GPU memory, as in `loadFailed`). */
export const demoLoadFailed: StudioState = mockStudioState({
  ...demo,
  ...mockModelFields({ backendTab: "demo", webLlmStatus: "error", lastLoadedPresetId: QWEN_08B }),
  webLlmError: loadFailed.webLlmError,
  failedPresetId: loadFailed.failedPresetId,
  fallbackPresetId: loadFailed.fallbackPresetId,
  cachedModels: loadFailed.cachedModels,
  toasts: loadFailed.toasts,
});

/** Every ready-made state by name. */
export const mockStates = {
  firstVisit,
  checkingGpu,
  noWebGpu,
  loading,
  readyEmpty,
  chatWithMessages,
  demo,
  otherChatRunning,
  serverUnverified,
  loadFailed,
  returnVisit,
  demoLoading,
  demoLoadFailed,
} satisfies Record<string, StudioState>;

export type MockStateName = keyof typeof mockStates;
