/**
 * The in-page acceptance runner. Dev builds only: src/main.tsx imports it when the page URL has
 * `?acceptance`, and it sets `window.__acceptance`. With a model loaded, in the browser console:
 *
 *   await __acceptance.run()                          // every scenario
 *   await __acceptance.run({ only: ["csv-sum"] })     // some of them
 *   await __acceptance.run({ skills: false })         // with the Skills setting off for the run
 *
 * It drives the app's own UI as a user would (new chat, the file input, the composer, the recipe
 * chips), approves URL prompts like the old runner did, reads each reply from the app's state,
 * grades it (graders.ts) and saves the score card through the dev server (vite.config.ts) under
 * acceptance/scores/. See acceptance/README.md.
 */
import type { StudioState } from "../src/hooks/useStudioState";
import type { ChatUiMessage, MessageMetrics } from "../src/state/types";
import { captureRequests, type Capture } from "./capture";
import { expectedAnswers, loadFiles, type Expected, type FileKey, type LoadedFile } from "./expected";
import { finishOf, gradeRun, toolViewOf, type RunView, type ToolView } from "./graders";
import { SCENARIOS, type Scenario } from "./scenarios";
import { runWindow, skillScoresOf, totalsOf, type ReplyMetrics, type ScenarioScore, type ScoreCard } from "./scoreCard";

/** Options of `__acceptance.run`. */
export type RunOptions = {
  /** Scenario ids to run (all when absent). */
  only?: string[];
  /** Longest wait for one reply before the runner presses Stop. Default 300 s. */
  timeoutMs?: number;
  /** Save the score card through the dev server. Default true. */
  save?: boolean;
  /** The Skills setting (Nerd Mode) for the run; the setting is put back afterwards. Default: as set. */
  skills?: boolean;
};

/** What `window.__acceptance` holds. */
export type AcceptanceApi = {
  run(options?: RunOptions): Promise<ScoreCard>;
  /** The scenario ids, in run order. */
  scenarios: string[];
  /** The last score card. */
  last?: ScoreCard;
};

declare global {
  interface Window {
    __acceptance?: AcceptanceApi;
  }
}

const TURN_TIMEOUT_MS = 300_000;
const ANSWER_CLIP = 1500;
/** The dev server's score-card endpoint (vite.config.ts). */
const SCORE_ENDPOINT = `${import.meta.env.BASE_URL}__acceptance/score`;
const FIXTURES = `${import.meta.env.BASE_URL}test/fixtures/spreadsheets/`;

const packageJson = import.meta.glob<{ dependencies?: Record<string, string> }>("../package.json", {
  eager: true,
  import: "default",
});
/** The keyhole-harness dependency in package.json: the pinned commit. */
const HARNESS_PIN = Object.values(packageJson)[0]?.dependencies?.["keyhole-harness"] ?? "unknown";

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

// ---------------------------------------------------------------------------
// The app's state
// ---------------------------------------------------------------------------

type Fiber = { child: Fiber | null; sibling: Fiber | null; memoizedProps?: unknown };

function isStudio(value: unknown): value is StudioState {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return Array.isArray(record.messages) && typeof record.newConversation === "function";
}

/**
 * The app's state as last rendered: the `studio` prop of the first component given it, found in
 * React's fiber tree from the root element (dev tooling only; the app itself is not changed).
 */
function findStudio(): StudioState | undefined {
  const root = document.getElementById("root");
  if (!root) return undefined;
  const key = Object.keys(root).find((k) => k.startsWith("__reactContainer$"));
  const container = key ? ((root as unknown as Record<string, unknown>)[key] as { stateNode?: { current?: Fiber } }) : undefined;
  const start = container?.stateNode?.current;
  const stack: Fiber[] = start ? [start] : [];
  for (let seen = 0; stack.length > 0 && seen < 100_000; seen++) {
    const fiber = stack.pop();
    if (!fiber) break;
    const props = fiber.memoizedProps;
    const studio = props && typeof props === "object" ? (props as { studio?: unknown }).studio : undefined;
    if (isStudio(studio)) return studio;
    if (fiber.sibling) stack.push(fiber.sibling);
    if (fiber.child) stack.push(fiber.child);
  }
  return undefined;
}

function studio(): StudioState {
  const found = findStudio();
  if (!found) throw new Error("The app's state was not found: open the Studio in a dev build (npm run dev) with ?acceptance.");
  return found;
}

async function waitFor<T>(what: string, probe: () => T | undefined | null | false, timeoutMs: number): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = probe();
    if (value) return value;
    if (Date.now() - started > timeoutMs) throw new Error(`Timed out waiting for ${what}.`);
    await sleep(200);
  }
}

// ---------------------------------------------------------------------------
// Driving the UI
// ---------------------------------------------------------------------------

async function newChat(): Promise<void> {
  // A reply the runner stopped may still be settling: until it has, a send is refused and the app
  // keeps that run's plan and results.
  await waitFor("the last reply to end", () => !studio().isRunning, 60_000);
  studio().newConversation();
  await waitFor("a new chat", () => {
    const s = studio();
    return s.activeConversationId === null && s.messages.length === 0;
  }, 10_000);
  // A draft keeps its files: files left from before are not this scenario's.
  for (const id of studio().chatDocumentIds) studio().detachDocument(id);
  await waitFor("an empty draft", () => studio().chatDocumentIds.length === 0, 10_000);
}

/** Attaches the files through the app's own file input, as a user picking them would. */
async function attach(files: readonly LoadedFile[]): Promise<void> {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("The file input was not found.");
  const transfer = new DataTransfer();
  for (const file of files) transfer.items.add(new File([new Uint8Array(file.bytes)], file.name, { type: file.type }));
  input.files = transfer.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
  await waitFor("the files to be attached", () => {
    const names = studio().chatDocuments.map((doc) => doc.name);
    return files.every((file) => names.includes(file.name));
  }, 60_000);
}

/** Types the text into the composer and sends it (the send button, or Enter). */
async function send(text: string): Promise<void> {
  const box = document.querySelector<HTMLTextAreaElement>("textarea.cv-composer__input");
  if (!box) throw new Error("The composer was not found.");
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  box.focus();
  setValue?.call(box, text);
  box.dispatchEvent(new Event("input", { bubbles: true }));
  await sleep(200);
  const button = [...document.querySelectorAll<HTMLButtonElement>("button.cv-send")].find((b) => !b.classList.contains("cv-send--stop"));
  if (button && !button.disabled && button.getAttribute("aria-disabled") !== "true") button.click();
  else box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
}

/** Clicks the recipe chip whose text matches; returns its text. */
async function clickChip(pattern: RegExp): Promise<string> {
  const chip = await waitFor(
    `a chip matching ${pattern}`,
    () => [...document.querySelectorAll<HTMLButtonElement>("button.cv-chip-btn")].find((b) => pattern.test(b.textContent ?? "")),
    15_000,
  );
  const text = chip.textContent?.trim() ?? "";
  chip.click();
  return text;
}

/** Approves a pending URL prompt, if any (as the old runner did). */
function approveUrls(notes: string[]): void {
  const s = findStudio();
  const pending = s?.urlApproval;
  if (!s || !pending) return;
  const note = `approved reading ${pending.url}`;
  if (!notes.includes(note)) notes.push(note);
  s.answerUrlApproval(true);
}

/**
 * Waits for the reply to the message just sent: the run starts (the question and its reply appear)
 * and ends. Presses Stop after `timeoutMs`; returns false then.
 */
async function waitForReply(before: number, timeoutMs: number, notes: string[]): Promise<boolean> {
  const started = Date.now();
  await waitFor("the run to start", () => {
    const s = studio();
    return s.isRunning || s.messages.length >= before + 2;
  }, 20_000);
  for (;;) {
    approveUrls(notes);
    const s = studio();
    const last = s.messages.at(-1);
    if (!s.isRunning && !(last?.role === "assistant" && last.streaming)) break;
    if (Date.now() - started > timeoutMs) {
      s.handleStop();
      await sleep(2000);
      return false;
    }
    await sleep(300);
  }
  // The final metrics and evidence land just after the run ends.
  await sleep(1000);
  return true;
}

// ---------------------------------------------------------------------------
// Reading a run
// ---------------------------------------------------------------------------

function toolViews(message: ChatUiMessage): ToolView[] {
  if (message.toolSteps && message.toolSteps.length > 0) {
    return message.toolSteps.map((step) => toolViewOf(step.id, step.name, step.args, step.result));
  }
  return (message.activity ?? []).flatMap((step) =>
    step.kind === "tool" ? [toolViewOf(step.callId, step.name, step.args, step.step?.result)] : [],
  );
}

/** What the run showed the model and what it answered, from the app's state. */
function runView(s: StudioState, files: readonly LoadedFile[], sent: string[] | undefined): RunView {
  const messages = s.messages;
  const replies = messages.filter((m) => m.role === "assistant");
  // The plan the run used (set when it ends without an error), else the chat's current plan.
  const plan = s.lastResult?.plan ?? s.livePlan;
  const inlineIds = new Set((plan?.inline ?? []).map((doc) => doc.id));
  const cards: string[] = [];
  const inline: string[] = [];
  for (const doc of [...(plan?.inline ?? []), ...(plan?.searchable ?? [])]) {
    const block = plan?.cards[doc.id];
    if (inlineIds.has(doc.id)) inline.push(block ?? s.storedDocsMap[doc.id]?.text ?? "");
    else if (block) cards.push(block);
  }
  return {
    questions: messages.filter((m) => m.role === "user").map((m) => m.text),
    replies: replies.map((m) => ({
      text: m.text,
      ...(finishOf(m.metrics) !== undefined ? { finish: finishOf(m.metrics) } : {}),
      ...(m.errorCode !== undefined ? { errorCode: m.errorCode } : {}),
      ...(m.streaming ? { streaming: true } : {}),
    })),
    files: files.map((f) => f.name),
    fileTexts: files.map((f) => f.text),
    cards,
    inline,
    tools: replies.flatMap(toolViews),
    ...(sent ? { sent } : {}),
  };
}

function replyMetrics(m: MessageMetrics | undefined): ReplyMetrics {
  if (!m) return {};
  const since = (at: number | undefined): number | undefined => (at === undefined ? undefined : Math.max(0, at - m.startedAt));
  return {
    ttftMs: m.ttftMs,
    firstAnswerMs: since(m.firstTextAt),
    generationMs: since(m.endedAt),
    thinkingMs: m.thinkingMs,
    inputTokens: m.inputTokens,
    outputTokens: m.outputTokens,
    thoughtTokens: m.thoughtTokens,
    decodeTps: m.decodeTps,
    prefillTps: m.prefillTps,
    requests: m.requests,
    turns: m.turns,
    contextTokens: m.contextTokens,
    finalSentTokens: m.finalSentTokens,
  };
}

const clip = (text: string): string => (text.length > ANSWER_CLIP ? `${text.slice(0, ANSWER_CLIP)}…` : text);

// ---------------------------------------------------------------------------
// Running
// ---------------------------------------------------------------------------

async function runScenario(
  scenario: Scenario,
  files: Record<FileKey, LoadedFile>,
  expected: Expected,
  timeoutMs: number,
): Promise<ScenarioScore> {
  const notes: string[] = [];
  let capture: Capture | undefined;
  try {
    await newChat();
    const attached = (scenario.files ?? []).map((key) => files[key]);
    if (attached.length > 0) await attach(attached);
    capture = captureRequests();
    let finished = true;
    if (scenario.chip) {
      await sleep(500);
      const before = studio().messages.length;
      notes.push(`clicked the chip "${await clickChip(scenario.chip)}"`);
      finished = await waitForReply(before, timeoutMs, notes);
    } else {
      for (const turn of scenario.turns ?? []) {
        const before = studio().messages.length;
        await send(turn);
        finished = await waitForReply(before, timeoutMs, notes);
        if (!finished) break;
      }
    }
    if (!finished) notes.push(`fail: no end after ${Math.round(timeoutMs / 1000)} s: the runner pressed Stop`);
    const sent = capture.stop();
    capture = undefined;
    const s = studio();
    const graded = gradeRun(runView(s, attached, sent.length > 0 ? sent : undefined), (answer, run) =>
      scenario.check(answer, run, expected),
    );
    const last = s.messages.filter((m) => m.role === "assistant").at(-1);
    const finish = finishOf(last?.metrics);
    // The last reply's skills, from its run's events: each run starts with none, and they stay when
    // the reply was stopped or failed, which leaves no result.
    const skills = skillScoresOf(s.events);
    return {
      id: scenario.id,
      pass: finished && graded.pass,
      notes: [...notes, ...graded.notes],
      answer: clip(last?.text ?? ""),
      ...(finish !== undefined ? { finish } : {}),
      ...(last?.errorCode !== undefined ? { errorCode: last.errorCode } : {}),
      metrics: replyMetrics(last?.metrics),
      provenance: graded.provenance,
      ...(skills.length > 0 ? { skills } : {}),
    };
  } catch (err) {
    capture?.stop();
    return { id: scenario.id, pass: false, notes: [...notes, `fail: the runner failed: ${errorText(err)}`], answer: "", metrics: {}, provenance: [] };
  }
}

async function readFixture(name: string): Promise<Uint8Array> {
  const response = await fetch(FIXTURES + name);
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

async function save(card: ScoreCard): Promise<void> {
  try {
    const response = await fetch(SCORE_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(card),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
    const { saved } = (await response.json()) as { saved?: string };
    console.info(`[acceptance] score card saved: ${saved ?? "?"}`);
  } catch (err) {
    console.warn(`[acceptance] the score card was not saved: ${errorText(err)}`);
  }
}

let running = false;

async function run(options: RunOptions = {}): Promise<ScoreCard> {
  if (running) throw new Error("An acceptance run is going already.");
  const known = SCENARIOS.map((s) => s.id);
  const unknown = (options.only ?? []).filter((id) => !known.includes(id));
  if (unknown.length > 0) throw new Error(`Unknown scenarios: ${unknown.join(", ")}. Known: ${known.join(", ")}.`);
  const s = studio();
  if (!s.modelReady) throw new Error("Load a model first: the run uses the model loaded now.");
  running = true;
  const skillsBefore = s.config.skills;
  try {
    if (options.skills !== undefined && options.skills !== skillsBefore) {
      const skills = options.skills;
      s.setConfig((config) => ({ ...config, skills }));
      await waitFor("the Skills setting", () => studio().config.skills === skills, 10_000);
    }
    // The runner types into the chat view's composer.
    if (s.uiMode !== "minimal") {
      s.setUiMode("minimal");
      await waitFor("the chat view", () => document.querySelector("textarea.cv-composer__input"), 10_000);
    }
    const date = new Date().toISOString();
    const backend = s.backendTab;
    const modelId = backend === "webgpu" ? (s.loadedPresetId ?? "webgpu") : backend === "openai" ? s.openAiConfig.model.trim() || "openai" : "demo";
    const think: ScoreCard["think"] = s.modelSupportsThinking ? (s.config.showThinking ? "on" : "off") : "unsupported";
    const skills: ScoreCard["skills"] = studio().config.skills ? "on" : "off";
    const files = await loadFiles(readFixture);
    const texts = Object.fromEntries(Object.entries(files).map(([key, file]) => [key, file.text])) as Record<FileKey, string>;
    const expected = expectedAnswers(texts);
    const scores: ScenarioScore[] = [];
    for (const scenario of SCENARIOS) {
      if (options.only && !options.only.includes(scenario.id)) continue;
      console.info(`[acceptance] ${scenario.id} …`);
      const score = await runScenario(scenario, files, expected, options.timeoutMs ?? TURN_TIMEOUT_MS);
      console.info(`[acceptance] ${scenario.id}: ${score.pass ? "pass" : "FAIL"}`, score.notes);
      scores.push(score);
    }
    const card: ScoreCard = {
      model: s.activeModelLabel,
      modelId,
      backend,
      harness: HARNESS_PIN,
      think,
      skills,
      date,
      contextTokens: runWindow(scores, s.config.contextTokens),
      configuredContextTokens: s.config.contextTokens,
      scenarios: scores,
      totals: totalsOf(scores),
    };
    if (options.save !== false) await save(card);
    api.last = card;
    console.info(`[acceptance] ${card.totals.passed}/${card.totals.scenarios} passed`);
    return card;
  } finally {
    // The setting as it was, also after a failed run.
    if (options.skills !== undefined && findStudio()?.config.skills !== skillsBefore) {
      findStudio()?.setConfig((config) => ({ ...config, skills: skillsBefore }));
    }
    running = false;
  }
}

const api: AcceptanceApi = { run, scenarios: SCENARIOS.map((s) => s.id) };
window.__acceptance = api;
console.info(`[acceptance] ready: await __acceptance.run() runs ${api.scenarios.length} scenarios with the loaded model.`);
