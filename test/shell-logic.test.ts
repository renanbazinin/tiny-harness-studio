/**
 * Pure helpers of the chat shell (src/components/shell/logic.ts): composer keys, placeholders and
 * hints, send results and send-when-ready, suggestion chips (and their translations), the demo
 * banner's real model, sidebar visibility and search, toasts, paste-as-file and the context meter.
 */
import { describe, expect, it } from "vitest";
import type { CachedModelInfo } from "../src/adapters";
import { getWebLlmPreset } from "../src/adapters";
import {
  autoSendDecision,
  backendHint,
  chatKeyOf,
  chipPrompt,
  composerKeyAction,
  composerPlaceholder,
  contextLevel,
  contextUsage,
  contextWindowTokens,
  demoRealModel,
  demoSuggestions,
  documentPromptTokens,
  endpointHost,
  fieldDir,
  filterSummaries,
  focusIndexAfterRemoval,
  hasAllSamples,
  isLocalHostname,
  isLongPaste,
  isolate,
  MAX_VISIBLE_TOASTS,
  nextRowIndex,
  normalizeNewlines,
  PASTE_AS_FILE_CHARS,
  pastedFileName,
  queuedModelName,
  quickStartPresetId,
  recipeChips,
  removePastedText,
  runPlace,
  SAMPLE_DOCUMENT_IDS,
  SAMPLE_PROMPT_KEYS,
  sendCommitted,
  shouldArmAutoSend,
  showContextMeter,
  showHeaderNewChat,
  sidebarVisible,
  stripBidiMarks,
  suggestionChips,
  toastDuration,
  uploadToast,
  visibleToasts,
  type SuggestionChip,
} from "../src/components/shell/logic";
import type { DocumentFormat, DocumentPlan } from "keyhole-harness";
import { estimateTokens } from "keyhole-harness";
import { createTranslator, SUPPORTED_LOCALES } from "../src/i18n";
import { buildSampleFiles, SAMPLE_FILE_IDS } from "../src/samples";
import { loadProgressDisplay } from "../src/state/loadProgress";
import { GEMMA_2B, loading, MOCK_DOCUMENTS, QWEN_08B, QWEN_2B } from "./helpers/mockStudioState";

const FSI = "⁨";
const PDI = "⁩";

describe("isolate", () => {
  it("wraps text in first-strong isolates", () => {
    expect(isolate("Gemma 2 2B")).toBe(`${FSI}Gemma 2 2B${PDI}`);
    expect(isolate("")).toBe(`${FSI}${PDI}`);
  });

  it("strips every bidi formatting mark (ALM, LRM, RLM, embeddings, isolates)", () => {
    expect(stripBidiMarks(`a\u061Cb\u200Ec\u200Fd\u202Be\u202Cf${FSI}g${PDI}`)).toBe("abcdefg");
    expect(stripBidiMarks("שלום, world")).toBe("שלום, world");
  });
});

describe("fieldDir (direction of a text field with user text)", () => {
  it("uses the UI direction while the field has no letters, so RTL placeholders read right to left", () => {
    expect(fieldDir("", "rtl")).toBe("rtl");
    expect(fieldDir("", "ltr")).toBe("ltr");
    expect(fieldDir("  12 345 — 7 ", "rtl")).toBe("rtl");
    expect(fieldDir("\n", "ltr")).toBe("ltr");
  });

  it("lets the typed text decide once it has a letter", () => {
    expect(fieldDir("Hello", "rtl")).toBe("auto");
    expect(fieldDir("שלום", "ltr")).toBe("auto");
    expect(fieldDir("مرحبا", "ltr")).toBe("auto");
    expect(fieldDir("2026 report", "rtl")).toBe("auto");
  });
});

describe("composerKeyAction", () => {
  const fine = { coarsePointer: false };
  const coarse = { coarsePointer: true };

  it("sends on Enter with a fine pointer", () => {
    expect(composerKeyAction({ key: "Enter" }, fine)).toBe("send");
  });

  it("inserts a newline on Shift+Enter and Alt+Enter", () => {
    expect(composerKeyAction({ key: "Enter", shiftKey: true }, fine)).toBe("default");
    expect(composerKeyAction({ key: "Enter", altKey: true }, fine)).toBe("default");
  });

  it("inserts a newline on plain Enter with a coarse pointer, but Ctrl/Cmd+Enter sends", () => {
    expect(composerKeyAction({ key: "Enter" }, coarse)).toBe("default");
    expect(composerKeyAction({ key: "Enter", ctrlKey: true }, coarse)).toBe("send");
    expect(composerKeyAction({ key: "Enter", metaKey: true }, coarse)).toBe("send");
    expect(composerKeyAction({ key: "Enter", metaKey: true }, fine)).toBe("send");
  });

  it("never sends during an IME composition", () => {
    expect(composerKeyAction({ key: "Enter", isComposing: true }, fine)).toBe("default");
    expect(composerKeyAction({ key: "Enter", keyCode: 229 }, fine)).toBe("default");
    expect(composerKeyAction({ key: "Enter", ctrlKey: true, isComposing: true }, coarse)).toBe("default");
  });

  it("ignores other keys", () => {
    for (const key of ["a", "Escape", "Tab", " ", "ArrowUp"]) expect(composerKeyAction({ key }, fine)).toBe("default");
  });
});

describe("composerPlaceholder", () => {
  it("names the model when it is ready, unverified or loading", () => {
    expect(composerPlaceholder({ backendTab: "webgpu", modelStatus: "ready", modelName: "Gemma 2 2B" })).toEqual({
      key: "composer.placeholder.ready",
      vars: { model: "Gemma 2 2B" },
    });
    expect(composerPlaceholder({ backendTab: "openai", modelStatus: "unverified", modelName: "llama3" }).key).toBe(
      "composer.placeholder.ready",
    );
    expect(composerPlaceholder({ backendTab: "webgpu", modelStatus: "loading", modelName: "Gemma 2 2B" })).toEqual({
      key: "composer.placeholder.loading",
      vars: { model: "Gemma 2 2B" },
    });
  });

  it("asks for a model when none is ready, and describes the demo", () => {
    expect(composerPlaceholder({ backendTab: "webgpu", modelStatus: "none", modelName: "" }).key).toBe("composer.placeholder.noModel");
    expect(composerPlaceholder({ backendTab: "webgpu", modelStatus: "error", modelName: "" }).key).toBe("composer.placeholder.noModel");
    expect(composerPlaceholder({ backendTab: "demo", modelStatus: "demo", modelName: "Demo" }).key).toBe("composer.placeholder.demo");
  });
});

describe("endpoint hosts and the backend hint", () => {
  it("recognises local and private-network hosts", () => {
    for (const host of ["localhost", "LOCALHOST", "app.localhost", "printer.local", "127.0.0.1", "10.0.0.5", "172.16.3.4", "172.31.0.1", "192.168.1.20", "169.254.1.1", "[::1]", "::1", "0.0.0.0", "fd00::1", "fe80::1"]) {
      expect(isLocalHostname(host), host).toBe(true);
    }
    for (const host of ["openrouter.ai", "api.openai.com", "172.32.0.1", "8.8.8.8", "2001:db8::1"]) {
      expect(isLocalHostname(host), host).toBe(false);
    }
  });

  it("reads host and port, adding a scheme when it is missing", () => {
    expect(endpointHost("http://localhost:11434/v1")).toEqual({ host: "localhost:11434", local: true });
    expect(endpointHost("localhost:1234/v1")).toEqual({ host: "localhost:1234", local: true });
    expect(endpointHost("https://openrouter.ai/api/v1")).toEqual({ host: "openrouter.ai", local: false });
    expect(endpointHost("")).toBeNull();
    expect(endpointHost("   ")).toBeNull();
    expect(endpointHost("http://")).toBeNull();
  });

  it("says where messages go for each backend", () => {
    expect(backendHint("webgpu", "")).toEqual({ kind: "device" });
    expect(backendHint("demo", "http://localhost:11434/v1")).toEqual({ kind: "demo" });
    expect(backendHint("openai", "http://localhost:11434/v1")).toEqual({ kind: "local", host: "localhost:11434" });
    expect(backendHint("openai", "https://openrouter.ai/api/v1")).toEqual({ kind: "remote", host: "openrouter.ai" });
    expect(backendHint("openai", "")).toBeNull();
  });
});

describe("runs and send results", () => {
  it("places the running reply relative to the open chat", () => {
    expect(runPlace(false, "a", "a")).toBe("idle");
    expect(runPlace(true, "a", "a")).toBe("here");
    expect(runPlace(true, null, null)).toBe("here");
    expect(runPlace(true, "a", "b")).toBe("elsewhere");
    expect(runPlace(true, "a", null)).toBe("elsewhere");
  });

  it("keys the draft as the empty string", () => {
    expect(chatKeyOf(null)).toBe("");
    expect(chatKeyOf("conv-1")).toBe("conv-1");
  });

  it("commits on sent / queued and arms only on needs-model", () => {
    expect(sendCommitted("sent")).toBe(true);
    expect(sendCommitted("queued")).toBe(true);
    for (const result of ["busy", "empty", "needs-model"] as const) expect(sendCommitted(result)).toBe(false);
    expect(shouldArmAutoSend("needs-model")).toBe(true);
    for (const result of ["sent", "queued", "busy", "empty"] as const) expect(shouldArmAutoSend(result)).toBe(false);
  });
});

describe("quickStartPresetId (Enter with no model)", () => {
  const cached: Record<string, CachedModelInfo> = { [GEMMA_2B]: { cached: true, bytes: 1 } };
  const base = {
    backendTab: "webgpu" as const,
    modelStatus: "none" as const,
    lastLoadedPresetId: GEMMA_2B,
    cachedModels: cached,
    lastLoadCrashed: false,
    webGpuSupported: true,
    otherTabLoading: false,
  };

  it("starts the last-used model when it is already downloaded", () => {
    expect(quickStartPresetId(base)).toBe(GEMMA_2B);
  });

  it("never starts a download, a crashed model, another backend or a second load", () => {
    expect(quickStartPresetId({ ...base, cachedModels: { [GEMMA_2B]: { cached: false } } })).toBeNull();
    expect(quickStartPresetId({ ...base, cachedModels: {} })).toBeNull();
    expect(quickStartPresetId({ ...base, lastLoadCrashed: true })).toBeNull();
    expect(quickStartPresetId({ ...base, webGpuSupported: false })).toBeNull();
    // Another tab is loading a model: the model bar asks before a second load starts.
    expect(quickStartPresetId({ ...base, otherTabLoading: true })).toBeNull();
    expect(quickStartPresetId({ ...base, lastLoadedPresetId: null })).toBeNull();
    expect(quickStartPresetId({ ...base, backendTab: "openai" })).toBeNull();
    expect(quickStartPresetId({ ...base, modelStatus: "loading" })).toBeNull();
    expect(quickStartPresetId({ ...base, modelStatus: "error" })).toBeNull();
    expect(quickStartPresetId({ ...base, modelStatus: "ready" })).toBeNull();
  });
});

describe("autoSendDecision (send when ready)", () => {
  const armed = { text: "Hello there", chatKey: "c1" };
  const base = { armed, chatKey: "c1", inputText: "Hello there", modelStatus: "none" as const, place: "idle" as const };

  it("waits while no model runs", () => {
    expect(autoSendDecision(base)).toBe("wait");
    expect(autoSendDecision({ ...base, modelStatus: "error" })).toBe("wait");
  });

  it("sends once a model loads or is ready", () => {
    for (const modelStatus of ["loading", "ready", "unverified"] as const) {
      expect(autoSendDecision({ ...base, modelStatus })).toBe("send");
    }
    expect(autoSendDecision({ ...base, inputText: "  Hello there \n", modelStatus: "ready" })).toBe("send");
  });

  it("keeps waiting when the scripted demo starts: it is not a model (and its sample files come later)", () => {
    expect(autoSendDecision({ ...base, modelStatus: "demo" })).toBe("wait");
    // A real model started after the demo still gets the message.
    expect(autoSendDecision({ ...base, modelStatus: "loading" })).toBe("send");
  });

  it("waits while a reply is running", () => {
    expect(autoSendDecision({ ...base, modelStatus: "ready", place: "here" })).toBe("wait");
    expect(autoSendDecision({ ...base, modelStatus: "ready", place: "elsewhere" })).toBe("wait");
  });

  it("disarms when the text changes or is cleared, or another chat opens", () => {
    expect(autoSendDecision({ ...base, inputText: "Hello there!", modelStatus: "ready" })).toBe("disarm");
    expect(autoSendDecision({ ...base, inputText: "", modelStatus: "ready" })).toBe("disarm");
    expect(autoSendDecision({ ...base, chatKey: "c2", modelStatus: "ready" })).toBe("disarm");
  });
});

describe("queuedModelName", () => {
  const shortNameOf = (id: string): string | undefined => getWebLlmPreset(id)?.shortName;

  it("prefers the queued preset, then the pill preset, then the fallback", () => {
    expect(queuedModelName({ queuedPresetId: QWEN_2B, pillPresetId: GEMMA_2B, fallback: "x", shortNameOf })).toBe(
      getWebLlmPreset(QWEN_2B)?.shortName,
    );
    expect(queuedModelName({ pillPresetId: GEMMA_2B, fallback: "x", shortNameOf })).toBe("Gemma 2 2B");
    expect(queuedModelName({ pillPresetId: null, fallback: "My server", shortNameOf })).toBe("My server");
    expect(queuedModelName({ queuedPresetId: "unknown-model", pillPresetId: null, fallback: "Fallback", shortNameOf })).toBe("Fallback");
  });
});

// ---------------------------------------------------------------------------
// Suggestion chips
// ---------------------------------------------------------------------------

type Doc = { id: string; name: string; format: DocumentFormat };
const userDoc = (id: string, format: DocumentFormat, name = `${id}.${format}`): Doc => ({ id, name, format });
const samples: Doc[] = [MOCK_DOCUMENTS.outageLog, MOCK_DOCUMENTS.salesCsv, MOCK_DOCUMENTS.handbook, MOCK_DOCUMENTS.tinyNote];
const ids = (chips: SuggestionChip[]): string[] => chips.map((chip) => chip.id);

describe("suggestionChips", () => {
  const plain = { thinking: false, multilingual: false, code: false, documents: [] as Doc[] };

  it("gives four general prompts for a plain model without files", () => {
    const chips = suggestionChips(plain);
    expect(chips).toHaveLength(4);
    expect(chips.every((chip) => chip.id.startsWith("general:"))).toBe(true);
  });

  it("adds one reasoning puzzle for a thinking model", () => {
    const chips = suggestionChips({ ...plain, thinking: true });
    expect(ids(chips)[0]).toBe("puzzle");
    expect(chips).toHaveLength(4);
  });

  it("adds one multilingual prompt, in the UI language like every chip", () => {
    const chip = suggestionChips({ ...plain, multilingual: true }).find((c) => c.id === "multilingual");
    expect(chip).toBeDefined();
    expect(chip?.locale).toBeUndefined();
  });

  it("puts file starters first, sample prompts for the sample files, and keeps room for model chips", () => {
    const chips = suggestionChips({ ...plain, thinking: true, documents: [userDoc("u1", "log"), ...samples] });
    expect(ids(chips)).toEqual(["file:u1", "sample:sample-prod-outage", "sample:sample-sales-2026", "puzzle"]);
    expect(chips[0]).toMatchObject({ key: "chat.suggest.file.log", vars: { file: "u1.log" } });
  });

  it("maps every file format to a starter", () => {
    const formats: DocumentFormat[] = ["log", "csv", "json", "jsonl", "markdown", "code", "text"];
    for (const format of formats) {
      const [chip] = suggestionChips({ ...plain, documents: [userDoc("f", format)] });
      expect(chip?.key.startsWith("chat.suggest.file."), format).toBe(true);
    }
  });

  it("adds a coding prompt for code models when there is room", () => {
    expect(ids(suggestionChips({ ...plain, code: true }))).toContain("code");
    const full = suggestionChips({ ...plain, code: true, thinking: true, documents: samples });
    expect(full).toHaveLength(4);
    expect(ids(full)).not.toContain("code");
  });

  it("always returns `max` unique chips", () => {
    for (const max of [1, 2, 3, 4, 6]) {
      const chips = suggestionChips({ ...plain, thinking: true, multilingual: true, documents: samples, max });
      expect(chips).toHaveLength(Math.min(max, 6));
      expect(new Set(ids(chips)).size).toBe(chips.length);
    }
  });
});

describe("recipe chips", () => {
  const plain = { thinking: false, multilingual: false, code: false, documents: [] as Doc[] };
  const cards = (...docs: Doc[]) => ({ inline: [], searchable: docs.map((doc) => ({ id: doc.id })) });

  it("gives a log sent as a card its error and tail recipes, with stable ids and pins", () => {
    const log = userDoc("app", "log", "app-2026-12-09.log");
    const chips = suggestionChips({ ...plain, documents: [log], plan: cards(log) });
    expect(ids(chips)).toEqual(["recipe:errors:app", "recipe:tail:app", "general:chat.suggest.general.rainbow", "general:chat.suggest.general.trip"]);
    expect(chips[0]).toEqual({
      id: "recipe:errors:app",
      key: "chat.recipe.errors",
      vars: { file: "app-2026-12-09.log" },
      pin: { recipeId: "errors", documentId: "app" },
    });
    expect(chips[1]).toMatchObject({ key: "chat.recipe.tail", pin: { recipeId: "tail", documentId: "app" } });
    // The same input gives the same chips.
    expect(suggestionChips({ ...plain, documents: [log], plan: cards(log) })).toEqual(chips);
  });

  it("gives a table totals (inline too), a text card its outline, and other files their starters", () => {
    const table = userDoc("t", "csv", "bank.csv");
    const notes = userDoc("n", "markdown", "notes.md");
    const data = userDoc("j", "json", "data.json");
    const small = userDoc("s", "log", "small.log");
    const chips = suggestionChips({
      ...plain,
      documents: [table, notes, data, small],
      plan: { inline: [{ id: "t" }, { id: "s" }], searchable: [{ id: "n" }, { id: "j" }] },
    });
    expect(ids(chips)).toEqual(["recipe:totals:t", "recipe:outline:n", "file:j", "file:s"]);
    expect(chips.map((chip) => chip.pin?.recipeId)).toEqual(["totals", "outline", undefined, undefined]);
  });

  it("shows every file's first chip before a second recipe, and keeps room for the model chips", () => {
    const one = userDoc("a", "log", "a.log");
    const two = userDoc("b", "log", "b.log");
    const chips = suggestionChips({ ...plain, thinking: true, documents: [one, two], plan: cards(one, two) });
    expect(ids(chips)).toEqual(["recipe:errors:a", "recipe:errors:b", "recipe:tail:a", "puzzle"]);
  });

  it("leaves the sample files' prompts and the demo's chips as they were", () => {
    const plan = cards(...samples);
    const withPlan = suggestionChips({ ...plain, thinking: true, documents: samples, plan });
    const without = suggestionChips({ ...plain, thinking: true, documents: samples });
    expect(withPlan).toEqual(without);
    expect(ids(withPlan)).toEqual(["sample:sample-prod-outage", "sample:sample-sales-2026", "sample:sample-arch-handbook", "puzzle"]);
    expect(withPlan.every((chip) => chip.pin === undefined)).toBe(true);
    for (const doc of samples) expect(recipeChips(doc, "card")).toEqual([]);
    const user = userDoc("u1", "log");
    expect(ids(demoSuggestions([user, MOCK_DOCUMENTS.outageLog]))).toEqual(["sample:sample-prod-outage", "file:u1"]);
    expect(demoSuggestions([user]).every((chip) => chip.pin === undefined)).toBe(true);
  });

  it("gives starters only without a plan, and none for a file the plan does not hold", () => {
    const log = userDoc("app", "log");
    expect(ids(suggestionChips({ ...plain, documents: [log] }))[0]).toBe("file:app");
    expect(ids(suggestionChips({ ...plain, documents: [log], plan: null }))[0]).toBe("file:app");
    expect(ids(suggestionChips({ ...plain, documents: [log], plan: cards() }))[0]).toBe("file:app");
    expect(recipeChips(log, undefined)).toEqual([]);
    expect(recipeChips(log, "inline")).toEqual([]);
  });
});

describe("demo suggestions and samples", () => {
  it("lists the attached sample prompts in sample order, then other files", () => {
    const chips = demoSuggestions([userDoc("u1", "csv"), MOCK_DOCUMENTS.tinyNote, MOCK_DOCUMENTS.outageLog]);
    expect(ids(chips)).toEqual(["sample:sample-prod-outage", "sample:sample-tiny-note", "file:u1"]);
    expect(demoSuggestions([])).toEqual([]);
    expect(demoSuggestions(samples, 2)).toHaveLength(2);
  });

  it("knows when every sample is attached", () => {
    expect(SAMPLE_DOCUMENT_IDS).toHaveLength(4);
    expect(hasAllSamples(samples.map((doc) => doc.id))).toBe(true);
    expect(hasAllSamples(samples.slice(1).map((doc) => doc.id))).toBe(false);
    expect(hasAllSamples([])).toBe(false);
  });

  it("uses the ids of the sample files the demo stores, in their order", () => {
    // SAMPLE_FILE_IDS spares the state hook generating the files' text just to know their ids.
    expect(buildSampleFiles().map((spec) => spec.id)).toEqual(SAMPLE_FILE_IDS);
    expect(SAMPLE_DOCUMENT_IDS).toEqual(SAMPLE_FILE_IDS);
  });
});

describe("demoRealModel (a real model while the demo banner is on screen)", () => {
  const shortNameOf = (id: string): string | undefined => getWebLlmPreset(id)?.shortName;
  const none = { loadingPresetId: null, loadProgress: null, errorCode: null, failedPresetId: null, shortNameOf };

  it("is null while no real model loads and no load failed", () => {
    expect(demoRealModel(none)).toBeNull();
  });

  it("reports a load running meanwhile with the numbers of the pill and the model bar", () => {
    const progress = loading.loadProgress;
    if (!progress) throw new Error("the loading fixture has no progress");
    const view = demoRealModel({ ...none, loadingPresetId: GEMMA_2B, loadProgress: progress });
    expect(view).toEqual({ kind: "loading", modelName: "Gemma 2 2B", progress: loadProgressDisplay(progress) });
    // 40 % of the download is 34 % of the whole load (the download fills 0–85 % of the bar).
    expect(view?.kind === "loading" ? view.progress : null).toMatchObject({
      code: "downloading",
      percent: 34,
      params: { doneMB: 560, totalMB: 1400 },
    });
  });

  it("starts at 0 % before the first progress report", () => {
    expect(demoRealModel({ ...none, loadingPresetId: QWEN_2B })).toEqual({
      kind: "loading",
      modelName: "Qwen 3.5 2B",
      progress: { code: "checking", percent: 0, params: { elapsedSec: 0 } },
    });
  });

  it("shows the load in progress rather than an older error", () => {
    const view = demoRealModel({ ...none, loadingPresetId: QWEN_08B, errorCode: "network", failedPresetId: GEMMA_2B });
    expect(view).toMatchObject({ kind: "loading", modelName: "Qwen 3.5 0.8B" });
  });

  it("names the model whose load failed when the hook says which", () => {
    expect(demoRealModel({ ...none, errorCode: "out-of-memory", failedPresetId: GEMMA_2B })).toEqual({
      kind: "failed",
      modelName: "Gemma 2 2B",
    });
    expect(demoRealModel({ ...none, errorCode: "unknown" })).toEqual({ kind: "failed", modelName: null });
  });

  it("shows a preset id it does not know as is", () => {
    expect(demoRealModel({ ...none, loadingPresetId: "my-model-q4f16_1-MLC" })).toMatchObject({ modelName: "my-model-q4f16_1-MLC" });
    expect(demoRealModel({ ...none, errorCode: "network", failedPresetId: "my-model-q4f16_1-MLC" })).toEqual({
      kind: "failed",
      modelName: "my-model-q4f16_1-MLC",
    });
  });
});

describe("chip translations", () => {
  const sampleFileNames: Record<string, string> = {
    "sample-prod-outage": "prod-outage.log",
    "sample-sales-2026": "sales-2026.csv",
    "sample-arch-handbook": "architecture-handbook.md",
    "sample-tiny-note": "tiny-note.txt",
  };
  const allChips: SuggestionChip[] = [
    ...suggestionChips({ thinking: true, multilingual: true, code: true, documents: [], max: 8 }),
    ...suggestionChips({
      thinking: false,
      multilingual: false,
      code: false,
      documents: (["log", "csv", "json", "code", "text"] as const).map((format) => userDoc(format, format, `data.${format}`)),
      max: 5,
    }),
    ...demoSuggestions(samples),
    ...(["log", "csv", "markdown", "code", "text"] as const).flatMap((format) =>
      recipeChips(userDoc(`r-${format}`, format, `data.${format}`), "card"),
    ),
  ];

  it("translates every chip in every language with no leftover placeholders", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const t = createTranslator(locale);
      for (const chip of allChips) {
        const text = t(chip.key, chip.vars);
        expect(text, `${locale} ${chip.key}`).not.toBe(chip.key);
        expect(text.trim().length, `${locale} ${chip.key}`).toBeGreaterThan(0);
        expect(text, `${locale} ${chip.key}`).not.toMatch(/\{[a-zA-Z]+\}/);
        if (chip.vars?.file) expect(text, `${locale} ${chip.key}`).toContain(chip.vars.file);
      }
    }
  });

  it("isolates the file name in right-to-left prompts, so names that start with a digit or bracket keep their order", () => {
    const files = ["2026-03-01.log", "(old) data.csv", "_build.log", "#42 notes.md"];
    for (const name of files) {
      const documents = [userDoc("f", "log", name)];
      const [starter] = suggestionChips({ thinking: false, multilingual: false, code: false, documents });
      // A recipe chip names its file the same way.
      const [recipe] = suggestionChips({
        thinking: false,
        multilingual: false,
        code: false,
        documents,
        plan: { inline: [], searchable: [{ id: "f" }] },
      });
      expect(recipe?.key).toBe("chat.recipe.errors");
      for (const chip of [starter, recipe]) {
        expect(chip?.vars?.file).toBe(name);
        if (!chip) continue;
        for (const locale of ["he", "ar"] as const) {
          const prompt = chipPrompt(chip, locale);
          expect(prompt.locale).toBe(locale);
          expect(prompt.text, `${locale} ${name}`).toContain(`${FSI}${name}${PDI}`);
          expect(prompt.text).toBe(createTranslator(locale)(chip.key, { file: `${FSI}${name}${PDI}` }));
        }
        for (const locale of ["en", "ru"] as const) {
          const prompt = chipPrompt(chip, locale);
          expect(prompt.text, `${locale} ${name}`).toBe(createTranslator(locale)(chip.key, chip.vars));
          expect(prompt.text).not.toMatch(/[\u2066-\u2069]/);
        }
      }
    }
  });

  it("translates a chip in its own language when it names one, else in the UI language, and leaves chips without files as they are", () => {
    const hebrew: SuggestionChip = { id: "multilingual", key: "chat.suggest.multilingual", locale: "he" };
    expect(chipPrompt(hebrew, "en")).toEqual({ text: createTranslator("he")(hebrew.key), locale: "he" });
    const [general] = suggestionChips({ thinking: false, multilingual: false, code: false, documents: [] });
    expect(general).toBeDefined();
    if (general) expect(chipPrompt(general, "ar")).toEqual({ text: createTranslator("ar")(general.key, general.vars), locale: "ar" });
  });

  it("names the sample file in each sample prompt, so the scripted demo recognises it", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const t = createTranslator(locale);
      for (const [id, key] of Object.entries(SAMPLE_PROMPT_KEYS)) {
        expect(t(key), `${locale} ${id}`).toContain(sampleFileNames[id]);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Sidebar
// ---------------------------------------------------------------------------

describe("sidebar visibility and header New chat", () => {
  it("keeps the wide sidebar closed until a chat exists or the user opens it", () => {
    const wide = { narrow: false, sidebarOpen: true, drawerOpen: false, conversationCount: 0, userOpened: false };
    expect(sidebarVisible(wide)).toBe(false);
    expect(sidebarVisible({ ...wide, conversationCount: 1 })).toBe(true);
    expect(sidebarVisible({ ...wide, userOpened: true })).toBe(true);
    expect(sidebarVisible({ ...wide, sidebarOpen: false, conversationCount: 3 })).toBe(false);
  });

  it("uses the drawer state on narrow screens", () => {
    const narrow = { narrow: true, sidebarOpen: true, drawerOpen: false, conversationCount: 5, userOpened: true };
    expect(sidebarVisible(narrow)).toBe(false);
    expect(sidebarVisible({ ...narrow, drawerOpen: true })).toBe(true);
  });

  it("shows header New chat only off the draft and when the sidebar button is not visible", () => {
    expect(showHeaderNewChat({ activeConversationId: null, narrow: true, sidebarShown: false })).toBe(false);
    expect(showHeaderNewChat({ activeConversationId: "c", narrow: false, sidebarShown: true })).toBe(false);
    expect(showHeaderNewChat({ activeConversationId: "c", narrow: false, sidebarShown: false })).toBe(true);
    expect(showHeaderNewChat({ activeConversationId: "c", narrow: true, sidebarShown: true })).toBe(true);
  });
});

describe("filterSummaries", () => {
  const list = [{ title: "Outage root cause" }, { title: "ברכה בעברית" }, { title: "" }, { title: "Q3 revenue by region" }];

  it("returns the same array for an empty query", () => {
    expect(filterSummaries(list, "", "New chat", "en")).toBe(list);
    expect(filterSummaries(list, "   ", "New chat", "en")).toBe(list);
  });

  it("ignores bidi marks in titles (chats started from a chip isolate the file name)", () => {
    const titled = [{ title: `מה השגיאות ב־${FSI}2026-03-01.log${PDI} ומה הסיבה?` }, { title: "Other" }];
    expect(filterSummaries(titled, "ב־2026", "New chat", "he")).toEqual([titled[0]]);
    expect(filterSummaries(titled, "log ומה", "New chat", "he")).toEqual([titled[0]]);
    expect(filterSummaries(titled, `${FSI}2026`, "New chat", "he")).toEqual([titled[0]]);
  });

  it("matches titles case-insensitively, including untitled chats and Hebrew", () => {
    expect(filterSummaries(list, "OUTAGE", "New chat", "en")).toEqual([list[0]]);
    expect(filterSummaries(list, "new", "New chat", "en")).toEqual([list[2]]);
    expect(filterSummaries(list, "בעברית", "New chat", "en")).toEqual([list[1]]);
    expect(filterSummaries(list, "revenue  by", "New chat", "en")).toEqual([list[3]]);
    expect(filterSummaries(list, "nothing", "New chat", "en")).toEqual([]);
  });
});

describe("focusIndexAfterRemoval", () => {
  it("focuses the item that moved into the removed one's place, else the new last one", () => {
    expect(focusIndexAfterRemoval(0, 2)).toBe(0);
    expect(focusIndexAfterRemoval(1, 3)).toBe(1);
    expect(focusIndexAfterRemoval(2, 2)).toBe(1);
    expect(focusIndexAfterRemoval(5, 1)).toBe(0);
    expect(focusIndexAfterRemoval(-1, 2)).toBe(0);
  });

  it("returns null when nothing is left (the caller focuses the text box)", () => {
    expect(focusIndexAfterRemoval(0, 0)).toBeNull();
  });
});

describe("nextRowIndex", () => {
  it("moves without wrapping and ignores other keys", () => {
    expect(nextRowIndex(0, 3, "ArrowDown")).toBe(1);
    expect(nextRowIndex(2, 3, "ArrowDown")).toBe(2);
    expect(nextRowIndex(0, 3, "ArrowUp")).toBe(0);
    expect(nextRowIndex(2, 3, "Home")).toBe(0);
    expect(nextRowIndex(0, 3, "End")).toBe(2);
    expect(nextRowIndex(1, 3, "Enter")).toBeNull();
    expect(nextRowIndex(0, 0, "ArrowDown")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Toasts, paste, context meter
// ---------------------------------------------------------------------------

describe("toasts", () => {
  it("keeps errors on screen longer", () => {
    expect(toastDuration("info")).toBe(5000);
    expect(toastDuration("success")).toBe(5000);
    expect(toastDuration("warn")).toBe(5000);
    expect(toastDuration("error")).toBe(8000);
  });

  it("shows the newest three, oldest first", () => {
    const list = [{ id: "a", at: 4 }, { id: "b", at: 1 }, { id: "c", at: 3 }, { id: "d", at: 2 }];
    expect(visibleToasts(list).map((item) => item.id)).toEqual(["d", "c", "a"]);
    expect(visibleToasts(list)).toHaveLength(MAX_VISIBLE_TOASTS);
    expect(visibleToasts([])).toEqual([]);
  });

  it("names one file that could not be added, with the reason; counts several", () => {
    expect(uploadToast({ added: ["a"], failed: [] })).toBeNull();
    expect(uploadToast({ added: [], failed: [] })).toBeNull();
    // One file: its own reason, the name isolated (a file name in a Hebrew or Arabic sentence).
    expect(uploadToast({ added: [], failed: [{ name: "scan.pdf", code: "unsupported" }] })).toEqual({
      tone: "error",
      key: "errors.upload.unsupported",
      vars: { name: `${FSI}scan.pdf${PDI}` },
    });
    expect(uploadToast({ added: ["a"], failed: [{ name: "big.log", code: "too-large" }] })).toEqual({
      tone: "warn",
      key: "errors.upload.too-large",
      vars: { name: `${FSI}big.log${PDI}` },
    });
    const two = [
      { name: "a.pdf", code: "unsupported" as const },
      { name: "b.log", code: "unreadable" as const },
    ];
    expect(uploadToast({ added: ["c"], failed: two })).toEqual({ tone: "warn", key: "chat.toast.someFailed", vars: { count: 2 } });
    expect(uploadToast({ added: [], failed: two })).toEqual({ tone: "error", key: "chat.toast.uploadFailed" });
    // Every message reads in every language, with the file name in it.
    for (const locale of SUPPORTED_LOCALES) {
      const t = createTranslator(locale);
      for (const code of ["too-large", "unreadable", "storage-full", "unsupported"] as const) {
        const toast = uploadToast({ added: [], failed: [{ name: "2026-03-01.log", code }] });
        expect(toast, `${locale} ${code}`).not.toBeNull();
        if (toast) expect(t(toast.key, toast.vars), `${locale} ${code}`).toContain(`${FSI}2026-03-01.log${PDI}`);
      }
    }
  });
});

describe("paste as a file", () => {
  it("offers a file only above the threshold", () => {
    expect(isLongPaste("x".repeat(PASTE_AS_FILE_CHARS))).toBe(false);
    expect(isLongPaste("x".repeat(PASTE_AS_FILE_CHARS + 1))).toBe(true);
  });

  it("normalises newlines the way a textarea stores them", () => {
    expect(normalizeNewlines("a\r\nb\rc\nd")).toBe("a\nb\nc\nd");
  });

  it("names the file after the local date and time", () => {
    expect(pastedFileName(new Date(2026, 11, 3, 9, 5))).toBe("pasted-text-20261203-0905.txt");
  });

  it("removes the first copy of the pasted text from the draft", () => {
    expect(removePastedText("Look at this: BIG and tell me", "BIG")).toBe("Look at this:  and tell me");
    expect(removePastedText("BIG BIG", "BIG")).toBe(" BIG");
    expect(removePastedText("edited", "BIG")).toBeNull();
    expect(removePastedText("anything", "")).toBeNull();
  });
});

describe("context meter", () => {
  it("caps the window at the in-browser model's limit only on WebGPU", () => {
    expect(contextWindowTokens({ backendTab: "webgpu", configuredTokens: 32_768, presetTokens: 4096 })).toBe(4096);
    expect(contextWindowTokens({ backendTab: "openai", configuredTokens: 32_768, presetTokens: 4096 })).toBe(32_768);
    expect(contextWindowTokens({ backendTab: "webgpu", configuredTokens: 2048, presetTokens: 4096 })).toBe(2048);
    expect(contextWindowTokens({ backendTab: "webgpu", configuredTokens: 0 })).toBe(4096);
  });

  it("counts inline files in full and searchable files by their card", () => {
    expect(documentPromptTokens(null)).toBe(0);
    const card = "## sales.csv · 120 lines · columns: region, quarter, revenue";
    const plan = {
      inline: [MOCK_DOCUMENTS.tinyNote],
      searchable: [MOCK_DOCUMENTS.salesCsv],
      inlineTokens: 300,
      inlineBytes: 1200,
      totalDocumentTokens: 5000,
      inlineThreshold: 5000,
      cards: { [MOCK_DOCUMENTS.salesCsv.id]: card, [MOCK_DOCUMENTS.tinyNote.id]: "inline text" },
      decisions: [],
    } satisfies DocumentPlan;
    expect(documentPromptTokens(plan)).toBe(300 + estimateTokens(card));
  });

  it("adds history, files and the draft, and shows the meter from half full or when messages drop", () => {
    const usage = contextUsage({ historyTokens: 1000, documentTokens: 900, inputTokens: 148, contextTokens: 4096, droppedPairs: 0 });
    expect(usage).toEqual({ usedTokens: 2048, contextTokens: 4096, fraction: 0.5, droppedPairs: 0 });
    expect(showContextMeter(usage)).toBe(true);
    expect(showContextMeter({ ...usage, fraction: 0.2 })).toBe(false);
    expect(showContextMeter({ ...usage, fraction: 0.2, droppedPairs: 1 })).toBe(true);
    expect(contextUsage({ historyTokens: Number.NaN, documentTokens: -5, inputTokens: 10, contextTokens: 0, droppedPairs: 2.7 })).toEqual({
      usedTokens: 10,
      contextTokens: 0,
      fraction: 0,
      droppedPairs: 2,
    });
  });

  it("colours the meter by fullness", () => {
    expect(contextLevel(0.5)).toBe("ok");
    expect(contextLevel(0.8)).toBe("high");
    expect(contextLevel(0.99)).toBe("high");
    expect(contextLevel(1)).toBe("over");
    expect(contextLevel(1.7)).toBe("over");
  });
});

describe("presets used by the chips", () => {
  it("still describe the featured models' features", () => {
    // Trained mostly on English and weak in Hebrew: no language badge, no extra language prompt.
    expect(getWebLlmPreset(GEMMA_2B)?.features).toEqual([]);
    expect(getWebLlmPreset(QWEN_2B)?.features).toContain("thinking");
    expect(getWebLlmPreset(QWEN_08B)?.features).toContain("thinking");
  });
});
