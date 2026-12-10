/**
 * Recipe chips in the chat view's greeting (src/views/ChatView.tsx, src/components/shell/EmptyState):
 * a file sent as a card gets chips whose first tool call code makes; a picked chip sends its prompt
 * with its recipe pin (`handleSend(text, pin)`). The sample files keep their prompts, and the
 * scripted demo and the file harness switched off show no recipe chips. Rendered into the fake DOM
 * (clicks) and with react-dom/server (Hebrew and Arabic markup).
 *
 * Also `useAskQuestion()` (src/views/askQuestion.ts), which ChatView gives everything inside it: the
 * message list is replaced by a probe that asks about pinned lines with it, as a file report's
 * "Ask about this" would. A question that cannot go now goes into the draft without its pin: while
 * another chat answers (the composer gets focus) and while no model is ready (focus is left to the
 * model-attention effect).
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { DocumentMeta } from "keyhole-harness";
import { chipPrompt } from "../src/components/shell/logic";
import { linesPin } from "../src/state/recipes";
import { useAskQuestion } from "../src/views/askQuestion";
import type { StudioState } from "../src/hooks/useStudioState";
import { createTranslator } from "../src/i18n";
import { I18nProvider } from "../src/i18n/I18nProvider";
import type { Locale } from "../src/i18n/locales";
import { ChatView } from "../src/views/ChatView";
import { all, click, expectFocusOn, focus, mount, useFakeDom, type FakeElement } from "./helpers/fakeDom";
import { chatWithMessages, demo, MOCK_DOCUMENTS, mockFileFields, mockStudioState, readyEmpty } from "./helpers/mockStudioState";

vi.mock("../src/components/ui/utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/components/ui/utils")>();
  const react = await import("react");
  return { ...actual, useIsoLayoutEffect: react.useLayoutEffect };
});

/** What the probe in place of the message list asks (lines 5-9 of the outage log). */
const PROBE_QUESTION = "What happens in lines 5-9 of prod-outage.log?";

vi.mock("../src/components/shell/MessageList", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/components/shell/MessageList")>();
  const react = await import("react");
  const { useAskQuestion: useAsk } = await import("../src/views/askQuestion");
  const { linesPin: pinLines } = await import("../src/state/recipes");
  function AskProbe() {
    const ask = useAsk();
    return react.createElement(
      "button",
      { type: "button", className: "probe-ask", onClick: () => ask?.(PROBE_QUESTION, pinLines("sample-prod-outage", 5, 9)) },
      ask ? "ask" : "no ask",
    );
  }
  return { ...actual, MessageList: AskProbe };
});

useFakeDom();

const t = createTranslator("en");

/** A user's log, large enough to be sent as a card (not one of the sample files). */
const userLog: DocumentMeta = { ...MOCK_DOCUMENTS.outageLog, id: "user-app-log", name: "app-2026-12-09.log" };
/** A user's small table, sent inline (totals still run on it). */
const userTable: DocumentMeta = { ...MOCK_DOCUMENTS.salesCsv, id: "user-bank", name: "bank.csv", characters: 2_000 };

function withFiles(base: StudioState, docs: DocumentMeta[], over: Partial<StudioState> = {}): StudioState {
  return mockStudioState({ ...base, ...mockFileFields(docs, docs.map((doc) => doc.id), { draft: true }), ...over });
}

const chips = (): FakeElement[] => all().filter((element) => element.matches(".cv-chip-btn"));

function markup(studio: StudioState, locale: Locale): string {
  return renderToStaticMarkup(
    <I18nProvider initialLocale={locale}>
      <ChatView studio={studio} />
    </I18nProvider>,
  );
}

describe("recipe chips in the greeting", () => {
  it("offers a log card its error and tail recipes and sends a picked chip with its pin", async () => {
    const handleSend = vi.fn<StudioState["handleSend"]>(() => "sent");
    const studio = withFiles(readyEmpty, [userLog], { handleSend });
    expect(studio.livePlan?.searchable.map((doc) => doc.id)).toEqual([userLog.id]);
    await mount(<ChatView studio={studio} />);
    const texts = chips().map((chip) => chip.textContent);
    const errors = t("chat.recipe.errors", { file: userLog.name });
    const tail = t("chat.recipe.tail", { file: userLog.name });
    expect(texts.slice(0, 2)).toEqual([errors, tail]);
    expect(texts).toHaveLength(4);

    const [first, second] = chips();
    if (!first || !second) throw new Error("no chips");
    await click(first);
    expect(handleSend).toHaveBeenCalledTimes(1);
    expect(handleSend).toHaveBeenLastCalledWith(errors, { recipeId: "errors", documentId: userLog.id });
    await click(second);
    expect(handleSend).toHaveBeenLastCalledWith(tail, { recipeId: "tail", documentId: userLog.id });
  });

  it("sends a general prompt without a pin, and gives an inline table its totals recipe", async () => {
    const handleSend = vi.fn<StudioState["handleSend"]>(() => "sent");
    await mount(<ChatView studio={withFiles(readyEmpty, [userTable], { handleSend })} />);
    const [totals, general] = chips();
    if (!totals || !general) throw new Error("no chips");
    expect(totals.textContent).toBe(t("chat.recipe.totals", { file: userTable.name }));
    await click(general);
    expect(handleSend).toHaveBeenLastCalledWith(t("chat.suggest.general.rainbow"), undefined);
    await click(totals);
    expect(handleSend).toHaveBeenLastCalledWith(totals.textContent, { recipeId: "totals", documentId: userTable.id });
  });

  it("keeps the sample files' prompts (no pins), so the scripted demo's questions stay the same", async () => {
    const handleSend = vi.fn<StudioState["handleSend"]>(() => "sent");
    await mount(<ChatView studio={withFiles(readyEmpty, [MOCK_DOCUMENTS.outageLog], { handleSend })} />);
    const [sample] = chips();
    if (!sample) throw new Error("no chips");
    expect(sample.textContent).toBe(t("chat.suggest.sample.outage"));
    await click(sample);
    expect(handleSend).toHaveBeenLastCalledWith(t("chat.suggest.sample.outage"), undefined);
  });

  it("shows no recipe chips in the scripted demo", async () => {
    const handleSend = vi.fn<StudioState["handleSend"]>(() => "sent");
    await mount(<ChatView studio={withFiles(demo, [userLog], { handleSend })} />);
    const texts = chips().map((chip) => chip.textContent);
    expect(texts).toEqual([t("chat.suggest.file.log", { file: userLog.name })]);
    const [starter] = chips();
    if (!starter) throw new Error("no chips");
    await click(starter);
    expect(handleSend).toHaveBeenLastCalledWith(texts[0], undefined);
  });

  it("shows no recipe chips with the file harness off (the question goes to the model as it is)", async () => {
    const handleSend = vi.fn<StudioState["handleSend"]>(() => "sent");
    const studio = withFiles(readyEmpty, [userLog], { handleSend, config: { ...readyEmpty.config, bypassHarness: true } });
    await mount(<ChatView studio={studio} />);
    const [starter] = chips();
    if (!starter) throw new Error("no chips");
    expect(starter.textContent).toBe(t("chat.suggest.file.log", { file: userLog.name }));
    expect(chips().map((chip) => chip.textContent)).not.toContain(t("chat.recipe.errors", { file: userLog.name }));
    await click(starter);
    expect(handleSend).toHaveBeenLastCalledWith(starter.textContent, undefined);
  });

  it("isolates the file name in Hebrew and Arabic recipe chips", () => {
    const studio = withFiles(readyEmpty, [userLog]);
    for (const locale of ["he", "ar"] as const) {
      const html = markup(studio, locale);
      const text = chipPrompt({ id: "x", key: "chat.recipe.errors", vars: { file: userLog.name } }, locale).text;
      expect(text).toContain(`⁨${userLog.name}⁩`);
      expect(html).toContain(text);
      expect(html).toContain(chipPrompt({ id: "y", key: "chat.recipe.tail", vars: { file: userLog.name } }, locale).text);
    }
  });
});

describe("useAskQuestion", () => {
  const probe = (): FakeElement => {
    const button = all().find((element) => element.matches(".probe-ask"));
    if (!button) throw new Error("no probe");
    return button;
  };

  it("sends a question with its pin from inside the chat screen", async () => {
    const handleSend = vi.fn<StudioState["handleSend"]>(() => "sent");
    const setInputText = vi.fn<StudioState["setInputText"]>();
    await mount(<ChatView studio={mockStudioState({ ...chatWithMessages, handleSend, setInputText })} />);
    expect(probe().textContent).toBe("ask");
    await click(probe());
    expect(handleSend).toHaveBeenLastCalledWith(PROBE_QUESTION, linesPin("sample-prod-outage", 5, 9));
    expect(setInputText).not.toHaveBeenCalled();
  });

  it("puts the question in the draft, without its pin, while another chat is answering", async () => {
    const handleSend = vi.fn<StudioState["handleSend"]>(() => "busy");
    const setInputText = vi.fn<StudioState["setInputText"]>();
    await mount(<ChatView studio={mockStudioState({ ...chatWithMessages, handleSend, setInputText })} />);
    await click(probe());
    expect(handleSend).toHaveBeenCalledTimes(1);
    expect(setInputText).toHaveBeenCalledTimes(1);
    const update = setInputText.mock.calls[0]?.[0];
    expect(typeof update).toBe("function");
    if (typeof update !== "function") return;
    // An empty draft takes the question; a typed one is kept.
    expect(update("")).toBe(PROBE_QUESTION);
    expect(update("my own draft")).toBe("my own draft");
  });

  it("puts the question in the draft, without its pin, when no model is ready, and leaves focus alone", async () => {
    const handleSend = vi.fn<StudioState["handleSend"]>(() => "needs-model");
    const setInputText = vi.fn<StudioState["setInputText"]>();
    await mount(<ChatView studio={mockStudioState({ ...chatWithMessages, handleSend, setInputText })} />);
    await focus(probe());
    await click(probe());
    expect(handleSend).toHaveBeenCalledTimes(1);
    expect(setInputText).toHaveBeenCalledTimes(1);
    const update = setInputText.mock.calls[0]?.[0];
    expect(typeof update).toBe("function");
    if (typeof update !== "function") return;
    expect(update("")).toBe(PROBE_QUESTION);
    expect(update("my own draft")).toBe("my own draft");
    // Not the composer: the model bar or the launcher takes focus when the hook asks for a model.
    expectFocusOn(probe());
  });

  it("is null outside the chat screen", () => {
    function Outside() {
      return <span>{useAskQuestion() === null ? "none" : "some"}</span>;
    }
    expect(renderToStaticMarkup(<Outside />)).toBe("<span>none</span>");
  });
});
