/**
 * The typed StudioState mock (test/helpers/mockStudioState.ts): it has exactly the real hook's keys,
 * every ready-made state renders through react-dom/server, and each state is internally consistent
 * and matches its description.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { getWebLlmPreset, WEBLLM_PRESETS } from "../src/adapters";
import { isModelStatusReady } from "../src/hooks/studioLogic";
import { useStudioState, type StudioState } from "../src/hooks/useStudioState";
import { useI18n } from "../src/i18n";
import { I18nProvider } from "../src/i18n/I18nProvider";
import type { Locale } from "../src/i18n/locales";
import { loadProgressDisplay } from "../src/state/loadProgress";
import {
  MOCK_CONVERSATIONS,
  MOCK_MESSAGES,
  MOCK_NOW,
  mockConversationFields,
  mockModelFields,
  mockStates,
  mockStudioState,
  QWEN_2B,
} from "./helpers/mockStudioState";

function realHookKeys(): string[] {
  const box: { studio?: StudioState } = {};
  function Probe() {
    box.studio = useStudioState();
    return null;
  }
  renderToStaticMarkup(
    <I18nProvider initialLocale="en">
      <Probe />
    </I18nProvider>,
  );
  if (!box.studio) throw new Error("useStudioState did not render");
  return Object.keys(box.studio).sort();
}

/** A trivial consumer that reads what every view reads. */
function Summary({ studio }: { studio: StudioState }) {
  const { t } = useI18n();
  return (
    <section data-status={studio.modelStatus} data-ready={String(studio.modelReady)}>
      <h1>{studio.modelShortLabel}</h1>
      <p>{t("common.newChat")}</p>
      <ul>
        {studio.messages.map((message) => (
          <li key={message.id} dir="auto">
            {message.text}
          </li>
        ))}
      </ul>
      <ol>
        {studio.conversationSummaries.map((summary) => (
          <li key={summary.id} data-running={String(summary.isRunning)}>
            {summary.title || t("common.newChat")}
          </li>
        ))}
      </ol>
    </section>
  );
}

function render(studio: StudioState, locale: Locale = "en"): string {
  return renderToStaticMarkup(
    <I18nProvider initialLocale={locale}>
      <Summary studio={studio} />
    </I18nProvider>,
  );
}

const STATES = Object.entries(mockStates) as Array<[string, StudioState]>;
const HEBREW = /[֐-׿]/;

describe("mockStudioState", () => {
  it("has exactly the keys useStudioState returns", () => {
    expect(Object.keys(mockStudioState()).sort()).toEqual(realHookKeys());
  });

  it("applies overrides shallowly on top of the first-visit defaults", () => {
    const studio = mockStudioState({ settingsOpen: true, inputText: "draft" });
    expect(studio.settingsOpen).toBe(true);
    expect(studio.inputText).toBe("draft");
    expect(studio.backendTab).toBe("webgpu");
    expect(studio.modelStatus).toBe("none");
  });

  it("no-op functions return the right kind of value", async () => {
    const studio = mockStudioState();
    expect(studio.handleSend()).toBe("sent");
    expect(studio.handleRegenerate("msg-2")).toBe("sent");
    expect(studio.handleEditAndResend("msg-1", "x")).toBe("sent");
    expect(studio.queueSendAndLoad(QWEN_2B)).toBe("queued");
    await expect(studio.handleLoadWebLlm(QWEN_2B)).resolves.toBe("ready");
    await expect(studio.deleteCachedModel(QWEN_2B)).resolves.toEqual({ ok: true });
    await expect(studio.connectOpenAi(studio.openAiConfig)).resolves.toMatchObject({ ok: true });
    await expect(studio.testOpenAiConnection()).resolves.toMatchObject({ ok: true });
    await expect(studio.refreshStorageEstimate()).resolves.toEqual(studio.storageEstimate);
    expect(studio.handleImportConfigJson("{}")).toEqual({ ok: true });
    expect(() => JSON.parse(studio.handleExportConfigJson())).not.toThrow();
  });

  it("field helpers derive like the hook", () => {
    expect(mockModelFields({ backendTab: "webgpu", loadedPresetId: QWEN_2B })).toMatchObject({
      modelStatus: "ready",
      modelReady: true,
      pillPresetId: QWEN_2B,
      modelShortLabel: "Qwen 3.5 2B",
      modelSupportsThinking: true,
    });
    expect(mockModelFields({ backendTab: "demo" })).toMatchObject({ modelStatus: "demo", modelShortLabel: "Demo" });
    const chats = mockConversationFields([MOCK_CONVERSATIONS.hebrew, MOCK_CONVERSATIONS.outage], "conv-outage");
    expect(chats.messages).toBe(MOCK_CONVERSATIONS.outage.messages);
    expect(chats.conversationSummaries.map((s) => s.id)).toEqual(["conv-outage", "conv-hebrew"]);
  });
});

describe.each(STATES)("mock state %s", (name, studio) => {
  it("renders through react-dom/server (en and he)", () => {
    const html = render(studio);
    expect(html).toContain(`data-status="${studio.modelStatus}"`);
    expect(html.match(/<li dir="auto">/g)?.length ?? 0).toBe(studio.messages.length);
    const hebrew = render(studio, "he");
    expect(hebrew).toContain(`data-ready="${String(studio.modelReady)}"`);
    expect(hebrew).toMatch(HEBREW);
  });

  it("is internally consistent", () => {
    expect(studio.modelReady).toBe(isModelStatusReady(studio.modelStatus));
    expect(studio.pillPresetId).toBe(studio.loadingPresetId ?? studio.loadedPresetId);
    const active = studio.conversations.find((c) => c.id === studio.activeConversationId);
    expect(studio.messages).toEqual(active ? active.messages : []);
    expect(studio.conversationSummaries.map((s) => s.id).sort()).toEqual(studio.conversations.map((c) => c.id).sort());
    for (const summary of studio.conversationSummaries) {
      expect(summary.isRunning, name).toBe(summary.id === studio.runningConversationId);
    }
    expect(studio.isRunning).toBe(studio.runningConversationId !== null);
    expect(studio.chatDocuments.map((d) => d.id)).toEqual(studio.chatDocumentIds);
    for (const doc of studio.chatDocuments) expect(studio.documents).toContain(doc);
    expect(studio.livePlan === null).toBe(studio.chatDocuments.length === 0);
    const recommended = getWebLlmPreset(studio.recommendedPresetId);
    expect(recommended?.hidden ?? false).toBe(false);
    expect(Object.keys(studio.cachedModels).sort()).toEqual(WEBLLM_PRESETS.map((p) => p.id).sort());
    if (studio.queuedPrompt?.presetId) expect(studio.queuedPrompt.presetId).toBe(studio.loadingPresetId);
    // The crashed load's preset is only set together with the crash flag.
    if (!studio.lastLoadCrashed) expect(studio.lastLoadCrashedPresetId).toBeNull();
  });
});

describe("mock states match their descriptions", () => {
  it("firstVisit: WebGPU with shader-f16, nothing loaded or downloaded, no chats", () => {
    const s = mockStates.firstVisit;
    expect(s.backendTab).toBe("webgpu");
    expect(s.webGpuSupport).toMatchObject({ supported: true, hasShaderF16: true });
    expect(s.modelStatus).toBe("none");
    expect(s.cacheProbeDone).toBe(true);
    expect(Object.values(s.cachedModels).every((info) => !info.cached)).toBe(true);
    expect(s.conversations).toEqual([]);
    expect(s.documents).toEqual([]);
    expect(s.sidebarOpen).toBe(false);
  });

  it("checkingGpu / noWebGpu", () => {
    expect(mockStates.checkingGpu.webGpuSupport).toBeNull();
    expect(mockStates.checkingGpu.cacheProbeDone).toBe(false);
    expect(mockStates.noWebGpu.webGpuSupport?.supported).toBe(false);
  });

  it("loading: download at ~40 % with a queued prompt", () => {
    const s = mockStates.loading;
    expect(s.modelStatus).toBe("loading");
    expect(s.loadProgress).not.toBeNull();
    if (!s.loadProgress) return;
    const display = loadProgressDisplay(s.loadProgress, MOCK_NOW);
    expect(display.code).toBe("downloading");
    expect(display.params.doneMB).toBe(560);
    expect(display.params.totalMB).toBe(1400);
    expect(display.params.etaSec).toBeGreaterThan(0);
    expect(display.percent).toBe(34);
    expect(s.queuedPrompt).toMatchObject({ conversationId: null, presetId: s.loadingPresetId });
    expect(s.messages).toEqual([]);
  });

  it("readyEmpty: model ready, empty chat, success toast", () => {
    const s = mockStates.readyEmpty;
    expect(s.modelStatus).toBe("ready");
    expect(s.messages).toEqual([]);
    expect(s.loadProgress?.phase).toBe("done");
    expect(s.toasts.map((t) => t.code)).toEqual(["model-ready"]);
  });

  it("chatWithMessages: every message kind", () => {
    const s = mockStates.chatWithMessages;
    expect(s.modelReady).toBe(true);
    const kinds = new Set(s.messages.flatMap((m) => (m.activity ?? []).map((step) => step.kind)));
    expect([...kinds].sort()).toEqual(["notice", "thinking", "tool"]);
    expect(s.messages.some((m) => m.citations && m.citations.citations.length > 0)).toBe(true);
    expect(s.messages.some((m) => m.metrics?.decodeTps !== undefined)).toBe(true);
    expect(s.messages.filter((m) => HEBREW.test(m.text)).map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(s.messages.at(-1)).toMatchObject({ role: "assistant", errorCode: "context-overflow" });
    expect(s.messages).toContain(MOCK_MESSAGES.assistantWithTools);
    expect(s.sidebarOpen).toBe(true);
  });

  it("demo: samples attached to the empty draft", () => {
    const s = mockStates.demo;
    expect(s.modelStatus).toBe("demo");
    expect(s.chatDocuments).toHaveLength(4);
    expect(s.draftDocumentIds).toEqual(s.chatDocumentIds);
    expect(s.messages).toEqual([]);
  });

  it("otherChatRunning: another chat is generating, sending here is busy", () => {
    const s = mockStates.otherChatRunning;
    expect(s.isRunning).toBe(true);
    expect(s.runningConversationId).not.toBe(s.activeConversationId);
    expect(s.handleSend()).toBe("busy");
    const running = s.conversations.find((c) => c.id === s.runningConversationId);
    expect(running?.messages.at(-1)?.streaming).toBe(true);
  });

  it("serverUnverified: configured server, not tested this session", () => {
    const s = mockStates.serverUnverified;
    expect(s.backendTab).toBe("openai");
    expect(s.modelStatus).toBe("unverified");
    expect(s.modelReady).toBe(true);
    expect(s.openAiStatus).toBe("unknown");
  });

  it("loadFailed / returnVisit", () => {
    expect(mockStates.loadFailed.modelStatus).toBe("error");
    expect(mockStates.loadFailed.webLlmError?.code).toBe("out-of-memory");
    expect(mockStates.loadFailed.fallbackPresetId).not.toBeNull();
    const back = mockStates.returnVisit;
    expect(back.modelStatus).toBe("none");
    expect(back.lastLoadedPresetId && back.cachedModels[back.lastLoadedPresetId]?.cached).toBe(true);
  });
});
