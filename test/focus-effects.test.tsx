/**
 * Where keyboard focus goes when the control that had it goes away (spec §3.3: focus is never
 * dropped to the page), rendered with react-dom/client into the fake DOM of test/helpers/fakeDom.ts:
 * focus() does nothing on disabled, hidden or non-focusable elements, focus falls back to <body>
 * when the focused element is removed or disabled, and focusin / focusout reach React's onFocus /
 * onBlur.
 *
 * - chat composer (Composer): a notice's or the queued chip's Cancel, a removed file chip and Stop
 *   turning back into Send hand focus to the text box (fine pointers) or the attach button (touch);
 * - Nerd chat column (ChatPane): the same, with Send or the composer group on touch screens;
 * - thinking panel: the live reasoning region that had focus is replaced → the header button;
 * - inline editor: Esc / Cancel → the message's Edit button; Edit → Send and Regenerate → the new
 *   reply's row (unless another control had focus);
 * - conversation sidebar: after a delete (first chat left, else New chat), a cancelled delete and a
 *   finished or cancelled rename (the chat's row);
 * - Nerd setup column (Sidebar): a file or custom tool that leaves its list → the same button of the
 *   next row (else the drop zone / Add tool); Reset and Delete all confirmations (Cancel focused, Esc
 *   cancels, focus back to the trigger or on to the drop zone); "Back to …" asking first while
 *   another tab loads a model; a load started there → its progress bar, and when the load ends or
 *   is cancelled → Change model;
 * - "Load here anyway?" questions: their buttons' order, Esc, focus back to the control;
 * - model bar: going away (a model became ready) with focus in it → `onFocusLost`, unless another
 *   control has taken focus since;
 * - chat view: the launcher hero goes away while it has focus → the composer (touch: the new
 *   heading), not when the user has gone on to another control; the model bar does (the load ends
 *   with focus on its progress or Cancel, or the picker it opened picks the demo) → the composer
 *   (touch: the attach button), once, unless focus had left it; a load started in the picker the
 *   bar opened, which took the bar's button away → Esc: the bar's progress, the model ready: the
 *   composer (a picker the bar did not open: the view places focus, on the load's progress or the
 *   composer; the bar's own placement comes first for a picker it opened); a send that needs a model
 *   → the launcher's main button; New chat (button or Ctrl+Shift+O) → the composer on the next
 *   frame; another chat opened → the composer (not on touch screens, not out of an open dialog);
 *   Shift+Esc → the composer;
 * - Nerd view: the chat column's model bar goes away with focus in it → the text box (touch: the
 *   composer group, as after Stop); a load started in the picker the bar opened → Esc: the bar's
 *   progress.
 *
 * `useIsoLayoutEffect` is `useLayoutEffect` here, as in the browser: it picks `useEffect` when
 * `window` is missing at import time (Node), and some of these effects depend on running before
 * the browser paints, or (the thinking panel's) on a cleanup that runs while its element is still
 * in the document.
 */
import { act, useLayoutEffect, useRef, useState, type Dispatch, type JSX, type ReactNode, type SetStateAction } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getWebLlmPreset } from "../src/adapters";
import { ChatPane, type ChatPaneProps } from "../src/components/ChatPane";
import { MessageItem } from "../src/components/message/MessageItem";
import { ThinkingPanel } from "../src/components/message/ThinkingPanel";
import { ModelBar } from "../src/components/model/ModelBar";
import { forgetLoadAttempt } from "../src/components/model/modelHooks";
import { Composer } from "../src/components/shell/Composer";
import { ConversationSidebar } from "../src/components/shell/ConversationSidebar";
import { runPlace } from "../src/components/shell/logic";
import { Sidebar } from "../src/components/Sidebar";
import { getTabbable } from "../src/components/ui";
import type { ConversationSummary, StudioState } from "../src/hooks/useStudioState";
import { createTranslator } from "../src/i18n";
import type { ActivityStep, ChatUiMessage, CustomToolSpec } from "../src/state/types";
import { ChatView } from "../src/views/ChatView";
import { NerdView } from "../src/views/NerdView";
import {
  active,
  all,
  buttonNamed,
  click,
  dom,
  expectFocusLost,
  expectFocusOn,
  focus,
  hasButton,
  inAct,
  mount,
  pressKey,
  query,
  rerender,
  runAnimationFrames,
  setUpFakeDom,
  unmount,
  useFakeDom,
  type FakeElement,
} from "./helpers/fakeDom";
import {
  chatWithMessages,
  firstVisit,
  GEMMA_2B,
  loadFailed,
  loading,
  MOCK_CONVERSATIONS,
  MOCK_DOCUMENTS,
  mockConversationFields,
  mockFileFields,
  mockModelFields,
  mockStudioState,
  QWEN_08B,
  QWEN_2B,
  readyEmpty,
  returnVisit,
} from "./helpers/mockStudioState";

vi.mock("../src/components/ui/utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/components/ui/utils")>();
  const react = await import("react");
  return { ...actual, useIsoLayoutEffect: react.useLayoutEffect };
});

vi.mock("../src/components/markdown/Markdown", () => ({
  Markdown: (props: { text: string }) => <div className="md-stand-in">{props.text}</div>,
  preloadMarkdownExtras: () => Promise.resolve(),
}));

vi.mock("../src/components/markdown/CodeBlock", () => ({
  CodeBlock: (props: { code: string }) => <pre>{props.code}</pre>,
}));

const t = createTranslator("en");
const noop = (): void => undefined;

useFakeDom();

// ---------------------------------------------------------------------------
// A studio whose handlers change the state the components read, as the hook's do
// ---------------------------------------------------------------------------

let setLiveStudio: Dispatch<SetStateAction<StudioState>> = () => undefined;

function Live({ initial, render }: { initial: StudioState; render: (studio: StudioState) => ReactNode }): JSX.Element {
  const [studio, set] = useState(initial);
  setLiveStudio = set;
  return <>{render(studio)}</>;
}

function patch(update: (prev: StudioState) => Partial<StudioState>): void {
  setLiveStudio((prev) => ({ ...prev, ...update(prev) }));
}

/** `state` with handlers that update it (files, the draft, the queue, custom tools), then `overrides`. */
function live(state: StudioState, overrides: Partial<StudioState> = {}): StudioState {
  return {
    ...state,
    setInputText: (action) => patch((prev) => ({ inputText: typeof action === "function" ? action(prev.inputText) : action })),
    cancelQueuedSend: () => patch((prev) => ({ queuedPrompt: null, inputText: prev.queuedPrompt?.text ?? prev.inputText })),
    attachDocument: (id) => patch((prev) => mockFileFields(prev.documents, [...prev.chatDocumentIds, id])),
    detachDocument: (id) => patch((prev) => mockFileFields(prev.documents, prev.chatDocumentIds.filter((x) => x !== id))),
    handleDeleteDocument: async (id) =>
      patch((prev) => mockFileFields(prev.documents.filter((doc) => doc.id !== id), prev.chatDocumentIds.filter((x) => x !== id))),
    handleClearDocuments: async () => patch(() => mockFileFields([], [])),
    deleteCustomTool: (id) => patch((prev) => ({ customTools: prev.customTools.filter((tool) => tool.id !== id) })),
    ...overrides,
  };
}

/** Change the live studio (as the hook would), inside act. */
async function updateStudio(change: Partial<StudioState>): Promise<void> {
  await act(async () => setLiveStudio((prev) => ({ ...prev, ...change })));
}

/** Elements matching `selector`, in document order. */
function queryAll(selector: string): FakeElement[] {
  return all().filter((element) => element.matches(selector));
}

/** The picker opens and closes through the hook's state; "See the demo" switches at once. */
const pickerHandlers: Partial<StudioState> = {
  openModelPicker: () => patch(() => ({ modelPicker: "webgpu" })),
  closeModelPicker: () => patch(() => ({ modelPicker: null })),
  switchToDemo: async () => patch(() => mockModelFields({ backendTab: "demo" })),
};

/** A handleLoadWebLlm whose load shows at once (as the hook's) and ends when `finish` is called. */
function pendingLoad(): { handleLoadWebLlm: StudioState["handleLoadWebLlm"]; finish: (result: "ready") => void } {
  let resolve: (result: "ready") => void = () => undefined;
  const handleLoadWebLlm = vi.fn<StudioState["handleLoadWebLlm"]>((presetId) => {
    patch(() => ({
      ...mockModelFields({ backendTab: "webgpu", loadingPresetId: presetId, lastLoadedPresetId: presetId }),
      webLlmError: null,
      loadProgress: loading.loadProgress,
      loadStartedAt: loading.loadStartedAt,
    }));
    return new Promise((done) => {
      resolve = done;
    });
  });
  return { handleLoadWebLlm, finish: (result) => resolve(result) };
}

const pickerOpen = (): boolean => queryAll('[aria-modal="true"]').length > 0;

/** From the focused control, open the picker with Enter, then start its highlighted model with Enter. */
async function loadFromPicker(opener: FakeElement): Promise<void> {
  await focus(opener);
  await pressKey(null, "Enter");
  expect(pickerOpen()).toBe(true);
  await focus(query('[aria-modal="true"] .ml-primary__button'));
  await pressKey(null, "Enter");
}

const shortName = (presetId: string): string => getWebLlmPreset(presetId)?.shortName ?? presetId;

// ---------------------------------------------------------------------------
// Chat composer
// ---------------------------------------------------------------------------

function ComposerHost({ studio, coarse }: { studio: StudioState; coarse: boolean }): JSX.Element {
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  return (
    <Composer
      studio={studio}
      inputRef={inputRef}
      place={runPlace(studio.isRunning, studio.runningConversationId, studio.activeConversationId)}
      coarsePointer={coarse}
      onUploadFiles={noop}
      onFiles={noop}
      onPasteText={noop}
      onOpenLibrary={noop}
      onLoadSamples={noop}
      onToast={noop}
    />
  );
}

describe("chat composer", () => {
  const mountComposer = (initial: StudioState, coarse = false): Promise<void> =>
    mount(<Live initial={initial} render={(studio) => <ComposerHost studio={studio} coarse={coarse} />} />);
  const textBox = (): FakeElement => query("textarea.cv-composer__input");
  const attachButton = (): FakeElement => query(".cv-composer__attach");
  const armedShown = (): boolean => all().some((e) => e.matches(".cv-notice__text") && e.textContent === t("composer.armed"));

  /** No model: a message sent now waits for one ("Sends when a model is ready · Cancel"). */
  const noModel = (): StudioState => live(firstVisit, { inputText: "Summarize the log", handleSend: () => "needs-model" });
  /** A reply generating in this chat (Stop instead of Send). */
  const replying = (inputText = ""): StudioState => live(readyEmpty, { isRunning: true, inputText });
  const docs = [MOCK_DOCUMENTS.outageLog, MOCK_DOCUMENTS.salesCsv];

  describe("on fine pointers", () => {
    it("moves focus to the text box after the waiting notice's Cancel", async () => {
      await mountComposer(noModel());
      await focus(textBox());
      await pressKey(null, "Enter");
      expect(armedShown()).toBe(true);

      await click(buttonNamed(t("common.cancel")));
      expect(armedShown()).toBe(false);
      expectFocusOn(textBox());
    });

    it("moves focus to the text box after the queued chip's Cancel (the text comes back)", async () => {
      await mountComposer(live(loading, { inputText: "" }));
      await click(buttonNamed(t("common.cancel")));
      expect(hasButton(t("common.cancel"))).toBe(false);
      expectFocusOn(textBox());
    });

    it("moves focus from Stop to the text box when the reply ends (Send is disabled for an empty box)", async () => {
      await mountComposer(replying());
      const action = buttonNamed(t("common.stop"));
      await focus(action);
      await updateStudio({ isRunning: false });
      // Stop and Send are the same button: it turned into a disabled Send, which cannot keep focus.
      expect(action.getAttribute("aria-label")).toBe(t("common.send"));
      expect(action.disabled).toBe(true);
      expectFocusOn(textBox());
    });

    it("moves focus from Stop to the text box also when Send is enabled (a late Enter must not send)", async () => {
      await mountComposer(replying("And the error count?"));
      const action = buttonNamed(t("common.stop"));
      await focus(action);
      await updateStudio({ isRunning: false });
      expect(action.disabled).toBe(false);
      expectFocusOn(textBox());
    });

    it("keeps focus where it is when the reply ends while Stop did not have it", async () => {
      await mountComposer(replying());
      await focus(textBox());
      await updateStudio({ isRunning: false });
      expectFocusOn(textBox());
    });

    it("hands a removed file chip's focus to the chip that takes its place, then to the text box", async () => {
      await mountComposer(live(readyEmpty, mockFileFields(docs, docs.map((doc) => doc.id), { draft: true })));
      const removeButtons = (): FakeElement[] => queryAll(".cv-file__remove");
      expect(removeButtons()).toHaveLength(2);
      await click(removeButtons()[0] as FakeElement);
      expect(removeButtons()).toHaveLength(1);
      expectFocusOn(removeButtons()[0] as FakeElement);

      await click(removeButtons()[0] as FakeElement);
      expect(removeButtons()).toHaveLength(0);
      expectFocusOn(textBox());
    });
  });

  describe("on touch screens", () => {
    beforeEach(() => setUpFakeDom({ coarsePointer: true }));

    it("moves focus to the attach button after the waiting notice's Cancel (no on-screen keyboard)", async () => {
      await mountComposer(noModel(), true);
      // Enter adds a line on touch screens: Send sends.
      await click(buttonNamed(t("common.send")));
      expect(armedShown()).toBe(true);
      await click(buttonNamed(t("common.cancel")));
      expectFocusOn(attachButton());
      expect(active()).not.toBe(textBox());
    });

    it("moves focus from Stop to the attach button when the reply ends", async () => {
      await mountComposer(replying(), true);
      await focus(buttonNamed(t("common.stop")));
      await updateStudio({ isRunning: false });
      expectFocusOn(attachButton());
    });

    it("moves focus to the attach button after the queued chip's Cancel", async () => {
      await mountComposer(live(loading, { inputText: "" }), true);
      await click(buttonNamed(t("common.cancel")));
      expectFocusOn(attachButton());
    });
  });

  describe("quick start (Enter with no model)", () => {
    it("starts the last model when it is downloaded, but not while another tab loads one", async () => {
      const queue = vi.fn<StudioState["queueSendAndLoad"]>(() => "queued");
      const send = vi.fn<StudioState["handleSend"]>(() => "needs-model");
      await mountComposer(live(returnVisit, { inputText: "Hello", queueSendAndLoad: queue, handleSend: send }));
      await focus(textBox());
      await pressKey(null, "Enter");
      expect(queue).toHaveBeenCalledWith(GEMMA_2B);
      expect(send).not.toHaveBeenCalled();

      // Another tab is loading a model: a regular send, so the model bar asks before a second load.
      await updateStudio({ otherTabLoading: { presetId: QWEN_2B } });
      await pressKey(null, "Enter");
      expect(queue).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledTimes(1);
      expect(armedShown()).toBe(true);
    });
  });
});

// ---------------------------------------------------------------------------
// Nerd chat column
// ---------------------------------------------------------------------------

describe("Nerd chat column", () => {
  let setOverrides: (update: (prev: Partial<ChatPaneProps>) => Partial<ChatPaneProps>) => void = noop;

  /** ChatPane whose props a test (or a note's Cancel / View) can change, like the hook would. */
  function Pane({ initial }: { initial: Partial<ChatPaneProps> }): JSX.Element {
    const [overrides, set] = useState(initial);
    setOverrides = set;
    return (
      <ChatPane
        messages={[]}
        documents={[]}
        modelLabel="Gemma 2 2B"
        backendTab="webgpu"
        bypassHarness={false}
        isRunning={false}
        inputText=""
        onChangeInput={noop}
        onSend={noop}
        onStop={noop}
        onClearChat={noop}
        onLoadSamples={noop}
        onJumpToCitation={noop}
        {...overrides}
      />
    );
  }

  async function update(change: Partial<ChatPaneProps>): Promise<void> {
    await act(async () => setOverrides((prev) => ({ ...prev, ...change })));
  }

  const textBox = (): FakeElement => query("textarea.nerd-composer__input");
  const composer = (): FakeElement => query(".nerd-composer");
  const queued: Partial<ChatPaneProps> = {
    queuedText: "Summarize the log",
    queuedModelLabel: "Gemma 2 2B",
    onCancelQueued: () => setOverrides((prev) => ({ ...prev, queuedText: null, inputText: "Summarize the log" })),
  };
  const elsewhere: Partial<ChatPaneProps> = {
    isRunning: true,
    runningElsewhere: { title: "Q3 revenue by region", onView: () => setOverrides((prev) => ({ ...prev, runningElsewhere: null })) },
  };

  it("makes the composer a named group that only script can focus", async () => {
    await mount(<Pane initial={{}} />);
    expect(composer().getAttribute("role")).toBe("group");
    expect(composer().getAttribute("aria-label")).toBe(t("nerd.chat.composer"));
    expect(composer().getAttribute("tabindex")).toBe("-1");
  });

  describe("on fine pointers", () => {
    it("moves focus from Stop to the text box when the reply ends", async () => {
      await mount(<Pane initial={{ isRunning: true }} />);
      await focus(buttonNamed(t("common.stop")));
      await update({ isRunning: false });
      expectFocusOn(textBox());
    });

    it("moves focus to the text box after a note's Cancel or View", async () => {
      await mount(<Pane initial={queued} />);
      await click(buttonNamed(t("common.cancel")));
      expectFocusOn(textBox());

      await update(elsewhere);
      await click(buttonNamed(t("nerd.chat.view")));
      expectFocusOn(textBox());
    });
  });

  describe("on touch screens", () => {
    beforeEach(() => setUpFakeDom({ coarsePointer: true }));

    it("moves focus from Stop to the composer when the reply ends with an empty box (Send is disabled)", async () => {
      await mount(<Pane initial={{ isRunning: true }} />);
      await focus(buttonNamed(t("common.stop")));
      await update({ isRunning: false });
      expect(buttonNamed(t("common.send")).disabled).toBe(true);
      expectFocusOn(composer());
    });

    it("keeps focus on Send when the reply ends with text in the box", async () => {
      await mount(<Pane initial={{ isRunning: true, inputText: "And the error count?" }} />);
      const action = buttonNamed(t("common.stop"));
      await focus(action);
      await update({ isRunning: false });
      // Stop and Send are the same button: it turned into an enabled Send and keeps focus.
      expect(action.textContent.trim()).toBe(t("common.send"));
      expectFocusOn(action);
    });

    it("moves focus to Send after Cancel puts the queued text back", async () => {
      await mount(<Pane initial={queued} />);
      await click(buttonNamed(t("common.cancel")));
      expect(textBox().value).toBe("Summarize the log");
      expectFocusOn(buttonNamed(t("common.send")));
    });

    it("moves focus to the composer after Cancel when Send stays disabled", async () => {
      await mount(<Pane initial={{ ...queued, onCancelQueued: () => setOverrides((prev) => ({ ...prev, queuedText: null })) }} />);
      await click(buttonNamed(t("common.cancel")));
      expectFocusOn(composer());
    });

    it("moves focus to the composer after View (the chat that is answering shows Stop)", async () => {
      await mount(<Pane initial={elsewhere} />);
      await click(buttonNamed(t("nerd.chat.view")));
      expect(hasButton(t("common.stop"))).toBe(true);
      expectFocusOn(composer());
      expect(active()).not.toBe(textBox());
    });
  });
});

// ---------------------------------------------------------------------------
// Thinking panel
// ---------------------------------------------------------------------------

describe("thinking panel", () => {
  // Live timers tick every 250 ms with the global setInterval: keep them still (outside act).
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  });
  afterEach(async () => {
    await unmount();
    vi.useRealTimers();
  });

  const startedAt = Date.now() - 4_000;
  const reasoning = (ended: boolean): ActivityStep => ({
    kind: "thinking",
    id: "r1",
    turn: 1,
    text: "Three outages in the log; the second one lasted longest.",
    startedAt,
    lastDeltaAt: startedAt + 3_000,
    ...(ended ? { endedAt: startedAt + 3_500 } : {}),
  });

  /** A reply that reasons, then starts its (short) answer: the panel stays open. */
  function Panel({ ended, extra }: { ended: boolean; extra?: ReactNode }): JSX.Element {
    return (
      <>
        <ThinkingPanel messageId="m1" activity={[reasoning(ended)]} live answerVisible={ended} answerPastFirstLine={false} />
        {extra}
      </>
    );
  }

  const header = (): FakeElement => query("button.tp-header");
  const liveRegion = (): FakeElement | undefined => queryAll(".tp-reasoning--live")[0];

  it("moves focus from the live reasoning to the header button when the reasoning ends", async () => {
    await mount(<Panel ended={false} />);
    const region = liveRegion();
    expect(region?.getAttribute("role")).toBe("region");
    await focus(region as FakeElement);

    await rerender(<Panel ended />);
    expect(liveRegion()).toBeUndefined();
    expect(header().getAttribute("aria-expanded")).toBe("true");
    expectFocusOn(header());
  });

  it("leaves focus alone when it was not in the reasoning", async () => {
    const outside = <button type="button">Elsewhere</button>;
    await mount(<Panel ended={false} extra={outside} />);
    await focus(buttonNamed("Elsewhere"));
    await rerender(<Panel ended extra={outside} />);
    expectFocusOn(buttonNamed("Elsewhere"));
  });

  it("does not take focus when nothing had it", async () => {
    await mount(<Panel ended={false} />);
    await rerender(<Panel ended />);
    expectFocusLost();
  });
});

// ---------------------------------------------------------------------------
// Inline editor of a user message
// ---------------------------------------------------------------------------

describe("inline editor", () => {
  const message: ChatUiMessage = { id: "u1", role: "user", text: "How many outages were there?" };
  const editor = (): FakeElement => query("textarea.msg-editor__input");
  const editorOpen = (): boolean => queryAll(".msg-editor").length > 0;

  async function openEditor(onEdit: StudioState["handleEditAndResend"]): Promise<void> {
    await mount(<MessageItem message={message} isLastAssistant={false} busy={false} onEditAndResend={onEdit} />);
    await click(buttonNamed(t("common.edit")));
    expect(editorOpen()).toBe(true);
    expectFocusOn(editor());
  }

  it("Esc closes the editor and gives focus back to Edit", async () => {
    const edit = vi.fn<StudioState["handleEditAndResend"]>(() => "sent");
    await openEditor(edit);
    await pressKey(null, "Escape");
    expect(editorOpen()).toBe(false);
    expectFocusOn(buttonNamed(t("common.edit")));
    expect(edit).not.toHaveBeenCalled();
  });

  it("Cancel closes the editor and gives focus back to Edit", async () => {
    const edit = vi.fn<StudioState["handleEditAndResend"]>(() => "sent");
    await openEditor(edit);
    await click(buttonNamed(t("common.cancel")));
    expect(editorOpen()).toBe(false);
    expectFocusOn(buttonNamed(t("common.edit")));
  });

  it("a Send that needs a model keeps the editor open, focus on Send", async () => {
    const edit = vi.fn<StudioState["handleEditAndResend"]>(() => "needs-model");
    await openEditor(edit);
    await click(buttonNamed(t("common.send")));
    expect(edit).toHaveBeenCalledTimes(1);
    expect(editorOpen()).toBe(true);
    expectFocusOn(buttonNamed(t("common.send")));
  });
});

// ---------------------------------------------------------------------------
// The reply that Edit → Send or Regenerate starts takes focus from the control that went away
// ---------------------------------------------------------------------------

describe("reply focus hand-off", () => {
  // The new reply's waiting indicator ticks with the global setInterval: keep it still (outside act).
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  });
  afterEach(async () => {
    await unmount();
    vi.useRealTimers();
  });

  const question: ChatUiMessage = { id: "u1", role: "user", text: "How many outages were there?" };
  const answer: ChatUiMessage = { id: "a1", role: "assistant", text: "There were three." };
  const newReply: ChatUiMessage = { id: "a2", role: "assistant", text: "", streaming: true };
  const row = (id: string): FakeElement => query(`article[data-message-id="${id}"]`);

  let setThread: Dispatch<SetStateAction<ChatUiMessage[]>> = () => undefined;

  /** A chat whose Edit → Send and Regenerate start a new reply (`a2`), as the hook does. */
  function Thread({ extra }: { extra?: ReactNode }): JSX.Element {
    const [messages, set] = useState<ChatUiMessage[]>([question, answer]);
    setThread = set;
    const busy = messages.some((message) => message.streaming === true);
    return (
      <>
        {messages.map((message) => (
          <MessageItem
            key={message.id}
            message={message}
            isLastAssistant={message.id === messages[messages.length - 1]?.id && message.role === "assistant"}
            busy={busy}
            onRegenerate={() => {
              set([question, newReply]);
              return "sent";
            }}
            onEditAndResend={(_id, text) => {
              set([{ ...question, text }, newReply]);
              return "sent";
            }}
          />
        ))}
        {extra}
      </>
    );
  }

  /** Ends the new reply (its delayed "started" announcement is a real 300 ms timer). */
  async function endReply(): Promise<void> {
    await inAct(() => setThread((prev) => prev.map((message) => (message.streaming ? { ...message, text: "Two.", streaming: false } : message))));
  }

  it("Edit → Send: the new reply takes focus from the editor that closes", async () => {
    await mount(<Thread />);
    await click(buttonNamed(t("common.edit")));
    expectFocusOn(query("textarea.msg-editor__input"));
    await click(buttonNamed(t("common.send")));
    expect(queryAll(".msg-editor")).toHaveLength(0);
    expect(row("a2").tabIndex).toBe(-1);
    expectFocusOn(row("a2"));
    await endReply();
  });

  it("Regenerate: the new reply takes focus from the row that goes away", async () => {
    await mount(<Thread />);
    await click(buttonNamed(t("common.regenerate")));
    expect(queryAll('article[data-message-id="a1"]')).toHaveLength(0);
    expectFocusOn(row("a2"));
    await endReply();
  });

  it("does not take focus from another control (Safari does not focus a button on click)", async () => {
    await mount(<Thread extra={<button type="button">Elsewhere</button>} />);
    await focus(buttonNamed("Elsewhere"));
    // A click that leaves focus where it was, as Safari's.
    await inAct(() => buttonNamed(t("common.regenerate")).click());
    expect(queryAll('article[data-message-id="a2"]')).toHaveLength(1);
    expectFocusOn(buttonNamed("Elsewhere"));
    await endReply();
  });
});

// ---------------------------------------------------------------------------
// Conversation sidebar
// ---------------------------------------------------------------------------

describe("conversation sidebar", () => {
  function summary(id: string, title: string, minutesAgo: number): ConversationSummary {
    const at = Date.now() - minutesAgo * 60_000;
    return { id, title, titleEdited: false, createdAt: at, updatedAt: at, messageCount: 2, hasFiles: false, isRunning: false };
  }

  function Chats({ initial, onRename }: { initial: ConversationSummary[]; onRename: (id: string, title: string) => void }): JSX.Element {
    const [summaries, setSummaries] = useState(initial);
    return (
      <ConversationSidebar
        variant="column"
        summaries={summaries}
        activeId={summaries[0]?.id ?? null}
        libraryCount={0}
        onSelect={noop}
        onNewChat={noop}
        onRename={(id, title) => {
          onRename(id, title);
          setSummaries((prev) => prev.map((s) => (s.id === id ? { ...s, title } : s)));
        }}
        onDelete={(id) => setSummaries((prev) => prev.filter((s) => s.id !== id))}
        onExport={noop}
        onOpenLibrary={noop}
        onOpenSettings={noop}
        onOpenNerd={noop}
        onClose={noop}
      />
    );
  }

  const two = (): ConversationSummary[] => [summary("a", "Outage root cause", 5), summary("b", "Q3 revenue", 30)];
  const chatRow = (id: string): FakeElement => query(`[data-chat-id="${id}"]`);
  const hasRow = (id: string): boolean => queryAll(`[data-chat-id="${id}"]`).length > 0;
  const confirmCancel = (): FakeElement => query(".cv-side__confirm .cv-btn--ghost");
  const confirmDelete = (): FakeElement => query(".cv-side__confirm .cv-btn--danger");

  /** Opens the chat's "⋯" menu and chooses `label`. */
  async function choose(id: string, label: string): Promise<void> {
    const row = chatRow(id).parentElement;
    const more = row?.querySelector(".cv-side__more");
    if (!more) throw new Error(`no menu button for ${id}`);
    await click(more);
    const item = queryAll('[role="menuitem"]').find((e) => e.textContent.trim() === label);
    if (!item) throw new Error(`no menu item ${JSON.stringify(label)}`);
    expectFocusOn(queryAll('[role="menuitem"]')[0] as FakeElement);
    await click(item);
  }

  it("after a delete, focuses the first chat left, and New chat once none is left", async () => {
    await mount(<Chats initial={two()} onRename={noop} />);
    await choose("a", t("common.delete"));
    // The confirmation opens with Cancel focused (the safe default).
    expectFocusOn(confirmCancel());
    await click(confirmDelete());
    expect(hasRow("a")).toBe(false);
    expectFocusOn(chatRow("b"));

    await choose("b", t("common.delete"));
    await click(confirmDelete());
    expect(hasRow("b")).toBe(false);
    expectFocusOn(buttonNamed(t("common.newChat")));
  });

  it("gives focus back to the chat's row after Esc or Cancel in the delete confirmation", async () => {
    await mount(<Chats initial={two()} onRename={noop} />);
    await choose("b", t("common.delete"));
    await pressKey(null, "Escape");
    expect(queryAll(".cv-side__confirm")).toHaveLength(0);
    expectFocusOn(chatRow("b"));

    await choose("b", t("common.delete"));
    await click(confirmCancel());
    expect(hasRow("b")).toBe(true);
    expectFocusOn(chatRow("b"));
  });

  it("gives focus to the chat's row after Enter or Esc in the rename box", async () => {
    const rename = vi.fn<(id: string, title: string) => void>();
    await mount(<Chats initial={two()} onRename={rename} />);
    await choose("b", t("common.rename"));
    const input = query("input.cv-side__rename");
    expectFocusOn(input);
    input.value = "Q3 revenue by region";
    await pressKey(null, "Enter");
    expect(rename).toHaveBeenCalledWith("b", "Q3 revenue by region");
    expectFocusOn(chatRow("b"));
    expect(chatRow("b").textContent).toBe("Q3 revenue by region");

    await choose("b", t("common.rename"));
    await pressKey(null, "Escape");
    expect(rename).toHaveBeenCalledTimes(1);
    expectFocusOn(chatRow("b"));
  });

  it("leaves focus where the user put it when the rename box loses focus", async () => {
    const rename = vi.fn<(id: string, title: string) => void>();
    await mount(<Chats initial={two()} onRename={rename} />);
    await choose("a", t("common.rename"));
    await click(chatRow("b"));
    expect(rename).toHaveBeenCalledTimes(1);
    expectFocusOn(chatRow("b"));
  });
});

// ---------------------------------------------------------------------------
// Nerd setup column
// ---------------------------------------------------------------------------

describe("Nerd setup column", () => {
  const { outageLog, salesCsv, handbook, tinyNote } = MOCK_DOCUMENTS;
  const docs = [outageLog, salesCsv, handbook, tinyNote];

  function tool(id: string, name: string): CustomToolSpec {
    return { id, name, description: `Looks up ${name}.`, argName: "query", argDescription: "What to look up.", code: "return query;", enabled: true };
  }

  /** Qwen 3.5 2B loaded; `chatIds` of the four sample files belong to this chat, the rest are in the library. */
  function setup(chatIds: string[], overrides: Partial<StudioState> = {}): StudioState {
    return live(
      mockStudioState({ ...mockModelFields({ backendTab: "webgpu", loadedPresetId: QWEN_2B }), ...mockFileFields(docs, chatIds) }),
      overrides,
    );
  }
  const mountSetup = (initial: StudioState): Promise<void> =>
    mount(<Live initial={initial} render={(studio) => <Sidebar studio={studio} onToast={noop} />} />);

  const rowButton = (id: string, action: "move" | "delete"): FakeElement => query(`[data-row-id="${id}"] [data-row-action="${action}"]`);
  const dropZone = (): FakeElement => query(".nerd-dropzone");
  const confirmCancel = (): FakeElement => query(".nerd-confirm .btn-ghost");

  beforeEach(() => forgetLoadAttempt());
  afterEach(() => forgetLoadAttempt());

  describe("file rows", () => {
    it("Remove from this chat hands focus to the next file of the chat, then to the drop zone", async () => {
      await mountSetup(setup([outageLog.id, salesCsv.id]));
      await click(rowButton(outageLog.id, "move"));
      // The file moved to the library (its button now attaches it).
      expect(rowButton(outageLog.id, "move").textContent.trim()).toBe(t("app.files.attach"));
      expectFocusOn(rowButton(salesCsv.id, "move"));

      await click(rowButton(salesCsv.id, "move"));
      expectFocusOn(dropZone());
    });

    it("Attach hands focus to the Attach of the file that takes its place, else the previous one's", async () => {
      await mountSetup(setup([]));
      // A row in the middle: the next row moves up into its place.
      await click(rowButton(salesCsv.id, "move"));
      expectFocusOn(rowButton(handbook.id, "move"));
      expect(rowButton(handbook.id, "move").textContent.trim()).toBe(t("app.files.attach"));

      await click(rowButton(outageLog.id, "move"));
      expectFocusOn(rowButton(handbook.id, "move"));

      // The last row of the list: the row before it takes focus.
      await click(rowButton(tinyNote.id, "move"));
      expectFocusOn(rowButton(handbook.id, "move"));
    });

    it("Delete hands focus to the next file's Delete, and to the drop zone when the list empties", async () => {
      await mountSetup(setup([outageLog.id]));
      await click(rowButton(salesCsv.id, "delete"));
      expect(queryAll(`[data-row-id="${salesCsv.id}"]`)).toHaveLength(0);
      expectFocusOn(rowButton(handbook.id, "delete"));

      await click(rowButton(outageLog.id, "delete"));
      expectFocusOn(dropZone());
    });
  });

  describe("custom tools", () => {
    it("deleting a tool hands focus to the next tool's Delete, then to Add tool", async () => {
      await mountSetup(setup([], { customTools: [tool("t1", "lookup_ticket"), tool("t2", "get_weather")] }));
      await click(rowButton("t1", "delete"));
      expect(queryAll('[data-row-id="t1"]')).toHaveLength(0);
      expectFocusOn(rowButton("t2", "delete"));

      await click(rowButton("t2", "delete"));
      expectFocusOn(buttonNamed(t("nerd.tools.add")));
    });
  });

  describe("confirmations", () => {
    it("Delete all: Cancel focused when it opens, Esc and Cancel give focus back, confirming moves it to the drop zone", async () => {
      const clear = vi.fn(async () => patch(() => mockFileFields([], [])));
      await mountSetup(setup([outageLog.id], { handleClearDocuments: clear }));
      const deleteAll = (): FakeElement => buttonNamed(t("nerd.files.deleteAll"));

      await click(deleteAll());
      expectFocusOn(confirmCancel());
      await pressKey(null, "Escape");
      expect(queryAll(".nerd-confirm")).toHaveLength(0);
      expectFocusOn(deleteAll());

      await click(deleteAll());
      await click(confirmCancel());
      expectFocusOn(deleteAll());
      expect(clear).not.toHaveBeenCalled();

      await click(deleteAll());
      // In the question, the confirming button has the same label.
      await click(deleteAll());
      expect(clear).toHaveBeenCalledTimes(1);
      expect(hasButton(t("nerd.files.deleteAll"))).toBe(false);
      expectFocusOn(dropZone());
    });

    it("Reset settings: Cancel focused when it opens, Esc, Cancel and Reset give focus back to the button", async () => {
      const reset = vi.fn();
      await mountSetup(setup([], { handleResetConfig: reset }));
      // The button is under "Advanced" (a closed <details>): open it first.
      const advanced = all().find((e) => e.localName === "summary" && e.textContent === t("nerd.harness.advanced"));
      if (!advanced) throw new Error("no Advanced section");
      await click(advanced);
      const resetButton = (): FakeElement => buttonNamed(t("nerd.harness.reset"));

      await click(resetButton());
      expectFocusOn(confirmCancel());
      await pressKey(null, "Escape");
      expectFocusOn(resetButton());

      await click(resetButton());
      await click(confirmCancel());
      expectFocusOn(resetButton());

      await click(resetButton());
      await click(resetButton());
      expect(reset).toHaveBeenCalledTimes(1);
      expect(queryAll(".nerd-confirm")).toHaveLength(0);
      expectFocusOn(resetButton());
    });
  });

  describe("Back to … while another tab loads a model", () => {
    const backLabel = t("nerd.model.backTo", { model: shortName(QWEN_08B) });
    const question = t("model.otherTabConfirm", { model: shortName(QWEN_2B) });
    const questionShown = (): boolean => all().some((e) => e.matches(".ml-confirm__text") && e.textContent === question);

    function failed(load: StudioState["handleLoadWebLlm"]): StudioState {
      return live(loadFailed, { otherTabLoading: { presetId: QWEN_2B }, handleLoadWebLlm: load });
    }

    it("asks first in its place: Cancel focused, Load here anyway before it, Esc and Cancel give focus back", async () => {
      const load = vi.fn<StudioState["handleLoadWebLlm"]>(async () => "ready");
      await mountSetup(failed(load));
      await click(buttonNamed(backLabel));
      expect(load).not.toHaveBeenCalled();
      expect(questionShown()).toBe(true);
      expect(hasButton(backLabel)).toBe(false);
      expectFocusOn(buttonNamed(t("common.cancel")));

      // Shift+Tab: the question's buttons are Load here anyway, then Cancel.
      await pressKey(null, "Tab", { shiftKey: true });
      expectFocusOn(buttonNamed(t("model.loadAnyway")));
      await pressKey(null, "Escape");
      expect(questionShown()).toBe(false);
      expectFocusOn(buttonNamed(backLabel));

      await click(buttonNamed(backLabel));
      await click(buttonNamed(t("common.cancel")));
      expectFocusOn(buttonNamed(backLabel));
      expect(load).not.toHaveBeenCalled();

      await click(buttonNamed(backLabel));
      await click(buttonNamed(t("model.loadAnyway")));
      expect(load).toHaveBeenCalledTimes(1);
      expect(load).toHaveBeenCalledWith(QWEN_08B);
      expect(questionShown()).toBe(false);
    });

    it("closes by itself when the other tab's load ends, focus back on Back to …, which then just loads", async () => {
      const load = vi.fn<StudioState["handleLoadWebLlm"]>(async () => "ready");
      await mountSetup(failed(load));
      await click(buttonNamed(backLabel));
      expect(questionShown()).toBe(true);

      await updateStudio({ otherTabLoading: null });
      expect(questionShown()).toBe(false);
      expectFocusOn(buttonNamed(backLabel));
      await click(buttonNamed(backLabel));
      expect(load).toHaveBeenCalledWith(QWEN_08B);
      expect(questionShown()).toBe(false);
    });

    it("loads at once while no other tab loads a model", async () => {
      const load = vi.fn<StudioState["handleLoadWebLlm"]>(async () => "ready");
      await mountSetup(live(loadFailed, { handleLoadWebLlm: load }));
      await click(buttonNamed(backLabel));
      expect(load).toHaveBeenCalledWith(QWEN_08B);
      expect(questionShown()).toBe(false);
    });

    /**
     * A load that runs until `finish` is called, as the hook's does: it starts loading at once (Back
     * to … goes away while a model loads), and ends with the model loaded.
     */
    function runningLoad() {
      let resolve: (result: "ready") => void = () => undefined;
      const load = vi.fn<StudioState["handleLoadWebLlm"]>((presetId) => {
        patch(() => ({
          ...mockModelFields({ backendTab: "webgpu", loadingPresetId: presetId, lastLoadedPresetId: QWEN_08B }),
          loadProgress: loading.loadProgress,
          webLlmError: null,
          fallbackPresetId: null,
        }));
        return new Promise((done) => {
          resolve = done;
        });
      });
      const finish = async (): Promise<void> => {
        await act(async () => {
          const presetId = load.mock.calls[0]?.[0] ?? QWEN_08B;
          patch(() => ({ ...mockModelFields({ backendTab: "webgpu", loadedPresetId: presetId }), loadProgress: null }));
          resolve("ready");
        });
      };
      return { load, finish };
    }
    const progressBar = (): FakeElement => query('.nerd-progress[role="progressbar"]');

    it("Load here anyway (keyboard): focus follows the load to its progress bar, then to Change model when it ends", async () => {
      const { load, finish } = runningLoad();
      await mountSetup(failed(load));
      await click(buttonNamed(backLabel));
      await pressKey(null, "Tab", { shiftKey: true });
      expectFocusOn(buttonNamed(t("model.loadAnyway")));
      await pressKey(null, "Enter");
      expect(load).toHaveBeenCalledWith(QWEN_08B);
      expect(questionShown()).toBe(false);
      expect(hasButton(backLabel)).toBe(false);
      // Not <body>, and not the load's Cancel (a second Enter must not stop it).
      expectFocusOn(progressBar());

      await finish();
      expect(queryAll(".nerd-progress")).toHaveLength(0);
      expectFocusOn(buttonNamed(t("nerd.model.change")));
    });

    it("Back to … with no other tab loading: focus follows the load to its progress bar; Cancel hands it to Change model", async () => {
      const { load } = runningLoad();
      const cancel = vi.fn(() =>
        patch(() => ({
          ...mockModelFields({ backendTab: "webgpu", webLlmStatus: "idle", lastLoadedPresetId: QWEN_08B }),
          loadProgress: null,
        })),
      );
      await mountSetup(live(loadFailed, { handleLoadWebLlm: load, handleCancelLoad: cancel }));
      await click(buttonNamed(backLabel));
      expect(load).toHaveBeenCalledWith(QWEN_08B);
      expectFocusOn(progressBar());

      await focus(buttonNamed(t("common.cancel")));
      await pressKey(null, "Enter");
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(hasButton(t("common.cancel"))).toBe(false);
      expectFocusOn(buttonNamed(t("nerd.model.change")));
    });

    it("a load that ends while focus is elsewhere leaves focus there", async () => {
      const { load, finish } = runningLoad();
      await mountSetup(failed(load));
      await click(buttonNamed(backLabel));
      await click(buttonNamed(t("model.loadAnyway")));
      expectFocusOn(progressBar());
      const change = buttonNamed(t("nerd.model.change"));
      await focus(query(".nerd-segmented__btn"));
      await finish();
      expectFocusOn(query(".nerd-segmented__btn"));
      expect(active()).not.toBe(change);
    });
  });
});

// ---------------------------------------------------------------------------
// "Load here anyway?" in the model bar
// ---------------------------------------------------------------------------

describe("model bar question", () => {
  beforeEach(() => forgetLoadAttempt());
  afterEach(() => forgetLoadAttempt());

  it("puts Load here anyway before Cancel (Cancel focused); Esc from either gives focus back to Start", async () => {
    const load = vi.fn<StudioState["handleLoadWebLlm"]>(async () => "ready");
    await mount(<ModelBar studio={{ ...returnVisit, otherTabLoading: { presetId: QWEN_2B }, handleLoadWebLlm: load }} onOpenPicker={noop} />);
    await click(buttonNamed(t("model.bar.start")));
    const group = query(".ml-confirm");
    expect(group.getAttribute("role")).toBe("group");
    const order = getTabbable(group as unknown as ParentNode).map((el) => el.textContent);
    expect(order).toEqual([t("model.loadAnyway"), t("common.cancel")]);
    expectFocusOn(buttonNamed(t("common.cancel")));

    await pressKey(null, "Tab", { shiftKey: true });
    expectFocusOn(buttonNamed(t("model.loadAnyway")));
    await pressKey(null, "Escape");
    expectFocusOn(buttonNamed(t("model.bar.start")));
    expect(load).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// The model bar going away with focus in it
// ---------------------------------------------------------------------------

describe("model bar going away", () => {
  beforeEach(() => forgetLoadAttempt());
  afterEach(() => forgetLoadAttempt());

  const ready = mockModelFields({ backendTab: "webgpu", loadedPresetId: GEMMA_2B });
  const cancel = (): FakeElement => query(".ml-bar .ml-progress__cancel");

  /** A control that takes focus once a model is ready, in the same commit, before the bar's effects run. */
  function FocusOnReady({ ready: modelReady }: { ready: boolean }): JSX.Element {
    const ref = useRef<HTMLButtonElement | null>(null);
    useLayoutEffect(() => {
      if (modelReady) ref.current?.focus();
    }, [modelReady]);
    return (
      <button ref={ref} type="button">
        Elsewhere
      </button>
    );
  }

  it("calls onFocusLost once, with nothing focused, when it goes away with focus in it", async () => {
    const focusLostThen: boolean[] = [];
    const onFocusLost = vi.fn(() => {
      focusLostThen.push(active() === dom().doc.body);
    });
    await mount(<Live initial={loading} render={(studio) => <ModelBar studio={studio} onOpenPicker={noop} onFocusLost={onFocusLost} />} />);
    await focus(cancel());
    await updateStudio(ready);
    expect(queryAll(".ml-bar")).toHaveLength(0);
    // No host here to place focus: it stays on <body>.
    expect(focusLostThen).toEqual([true]);
    expectFocusLost();
  });

  it("does not call onFocusLost when another control has taken focus since", async () => {
    const onFocusLost = vi.fn();
    await mount(
      <Live
        initial={loading}
        render={(studio) => (
          <>
            <FocusOnReady ready={studio.modelReady} />
            <ModelBar studio={studio} onOpenPicker={noop} onFocusLost={onFocusLost} />
          </>
        )}
      />,
    );
    await focus(cancel());
    await updateStudio(ready);
    expect(queryAll(".ml-bar")).toHaveLength(0);
    expectFocusOn(buttonNamed("Elsewhere"));
    expect(onFocusLost).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Chat view
// ---------------------------------------------------------------------------

describe("chat view", () => {
  const mountChat = (initial: StudioState): Promise<void> => mount(<Live initial={initial} render={(studio) => <ChatView studio={studio} />} />);
  const ready = mockModelFields({ backendTab: "webgpu", loadedPresetId: GEMMA_2B });
  const heroShown = (): boolean => queryAll(".cv-hero").length > 0;
  const textBox = (): FakeElement => query("textarea.cv-composer__input");

  /** Focus the first control of the launcher hero (as a keyboard user would). */
  async function focusInHero(): Promise<void> {
    const first = getTabbable(query(".cv-hero") as unknown as ParentNode)[0] as unknown as FakeElement | undefined;
    if (!first) throw new Error("nothing to focus in the launcher");
    await focus(first);
    expectFocusOn(first);
  }

  it("moves focus from the launcher to the composer when the model becomes ready", async () => {
    await mountChat(live(firstVisit));
    await focusInHero();
    await updateStudio(ready);
    expect(heroShown()).toBe(false);
    expectFocusOn(textBox());
  });

  it("moves focus to the composer when the demo starts from the launcher", async () => {
    await mountChat(live(firstVisit));
    await focusInHero();
    await updateStudio(mockModelFields({ backendTab: "demo" }));
    expect(heroShown()).toBe(false);
    expectFocusOn(textBox());
  });

  it("leaves focus alone when it was not in the launcher", async () => {
    await mountChat(live(firstVisit));
    await focus(textBox());
    await updateStudio(ready);
    expectFocusOn(textBox());
  });

  it("does not take focus once it has left the launcher, even if nothing has it now", async () => {
    await mountChat(live(firstVisit));
    // Nothing focused yet (a model that loads by itself must not pull focus anywhere).
    await updateStudio(ready);
    expectFocusLost();

    await unmount();
    await mountChat(live(firstVisit));
    await focusInHero();
    // Focus moves on (to the composer), then leaves the page's controls.
    await focus(textBox());
    await inAct(() => textBox().blur());
    expectFocusLost();
    await updateStudio(ready);
    expectFocusLost();
  });

  it("does not take focus from a control the user went on to after leaving the launcher for <body>", async () => {
    await mountChat(live(firstVisit));
    await focusInHero();
    // A click on the page's background: focus goes to <body> with no related target (as when the
    // focused element is removed), so the launcher still counts as having had it…
    await inAct(() => active().blur());
    // …then the user goes on to another control, which the launcher never sees.
    const menu = buttonNamed(t("sidebar.open"));
    await focus(menu);
    await updateStudio(ready);
    expect(heroShown()).toBe(false);
    expectFocusOn(menu);
  });

  /** The empty draft (the greeting) with saved chats in the sidebar column. */
  const draftWithChats = (): StudioState =>
    mockStudioState({ ...ready, ...mockConversationFields([MOCK_CONVERSATIONS.outage, MOCK_CONVERSATIONS.hebrew], null) });
  const selectConversation = (id: string): void => patch((prev) => mockConversationFields(prev.conversations, id));
  const chatRow = (id: string): FakeElement => query(`[data-chat-id="${id}"]`);

  it("moves focus to the launcher's main button when a send needs a model", async () => {
    const handleSend = vi.fn(() => {
      patch((prev) => ({ modelAttention: prev.modelAttention + 1 }));
      return "needs-model" as const;
    });
    await mountChat(live(firstVisit, { inputText: "What is in the handbook?", handleSend }));
    await focus(textBox());
    await pressKey(textBox(), "Enter");
    expect(handleSend).toHaveBeenCalledTimes(1);
    expectFocusOn(query(".cv-hero [data-attention-target]"));
  });

  it("New chat puts the cursor in the composer on the next frame", async () => {
    const newConversation = vi.fn();
    await mountChat(live(draftWithChats(), { newConversation }));
    const newChatButton = query(".cv-side__new");
    await click(newChatButton);
    expect(newConversation).toHaveBeenCalledTimes(1);
    // The new chat renders first; the cursor follows on the next frame.
    expectFocusOn(newChatButton);
    await runAnimationFrames();
    expectFocusOn(textBox());
  });

  it("Ctrl+Shift+O starts a new chat with the cursor in the composer", async () => {
    const newConversation = vi.fn();
    await mountChat(live(draftWithChats(), { newConversation }));
    await focus(chatRow(MOCK_CONVERSATIONS.hebrew.id));
    await pressKey(null, "O", { ctrlKey: true, shiftKey: true, code: "KeyO" });
    expect(newConversation).toHaveBeenCalledTimes(1);
    await runAnimationFrames();
    expectFocusOn(textBox());
  });

  it("opening another chat puts the cursor in the composer", async () => {
    await mountChat(live(chatWithMessages, { selectConversation }));
    await click(chatRow(MOCK_CONVERSATIONS.hebrew.id));
    expect(chatRow(MOCK_CONVERSATIONS.hebrew.id).getAttribute("aria-current")).toBe("page");
    expectFocusOn(textBox());
  });

  it("does not take focus from an open dialog when another chat opens", async () => {
    await mountChat(live(chatWithMessages, { selectConversation }));
    const { doc } = dom();
    const dialog = doc.createElement("div");
    dialog.setAttribute("aria-modal", "true");
    const inDialog = doc.createElement("button");
    dialog.appendChild(inDialog);
    doc.body.appendChild(dialog);
    await focus(inDialog);
    await updateStudio(mockConversationFields(chatWithMessages.conversations, MOCK_CONVERSATIONS.hebrew.id));
    expect(chatRow(MOCK_CONVERSATIONS.hebrew.id).getAttribute("aria-current")).toBe("page");
    expectFocusOn(inDialog);
  });

  it("Shift+Esc puts the cursor in the composer", async () => {
    await mountChat(live(chatWithMessages));
    const row = chatRow(MOCK_CONVERSATIONS.hebrew.id);
    await focus(row);
    await pressKey(row, "Escape", { shiftKey: true });
    expectFocusOn(textBox());
  });

  describe("the model bar going away (the model became ready)", () => {
    beforeEach(() => forgetLoadAttempt());
    afterEach(() => forgetLoadAttempt());

    /** The chat with messages while Gemma 2 2B downloads: the bar above the composer shows the progress. */
    const downloading = (): StudioState =>
      live(chatWithMessages, {
        ...mockModelFields({ backendTab: "webgpu", loadingPresetId: GEMMA_2B }),
        loadProgress: loading.loadProgress,
        loadStartedAt: loading.loadStartedAt,
      });
    const barShown = (): boolean => queryAll(".cv-modelbar .ml-bar").length > 0;
    const progress = (): FakeElement => query(".cv-modelbar .ml-progress");
    const cancel = (): FakeElement => query(".cv-modelbar .ml-progress__cancel");

    it("moves focus from the progress's Cancel to the composer", async () => {
      await mountChat(downloading());
      await focus(cancel());
      await updateStudio(ready);
      expect(barShown()).toBe(false);
      expectFocusOn(textBox());
    });

    it("Start from the keyboard: focus follows the load to its progress, then to the composer", async () => {
      let finish: (result: "ready") => void = () => undefined;
      const handleLoadWebLlm = vi.fn<StudioState["handleLoadWebLlm"]>((presetId) => {
        patch(() => ({
          ...mockModelFields({ backendTab: "webgpu", loadingPresetId: presetId, lastLoadedPresetId: presetId }),
          loadProgress: loading.loadProgress,
        }));
        return new Promise((resolve) => {
          finish = resolve;
        });
      });
      // "Continue with Gemma 2 2B [Start]": downloaded earlier, not loaded.
      await mountChat(live(chatWithMessages, { ...mockModelFields({ backendTab: "webgpu", lastLoadedPresetId: GEMMA_2B }), handleLoadWebLlm }));
      await focus(buttonNamed(t("model.bar.start")));
      await pressKey(null, "Enter");
      expect(handleLoadWebLlm).toHaveBeenCalledWith(GEMMA_2B);
      expectFocusOn(progress());

      await act(async () => {
        patch(() => ready);
        finish("ready");
      });
      expect(barShown()).toBe(false);
      expectFocusOn(textBox());
    });

    it("leaves focus alone when the bar did not have it", async () => {
      await mountChat(downloading());
      const row = chatRow(MOCK_CONVERSATIONS.hebrew.id);
      await focus(row);
      await updateStudio(ready);
      expect(barShown()).toBe(false);
      expectFocusOn(row);
    });

    it("does not take focus once it has left the bar, even if nothing has it now", async () => {
      await mountChat(downloading());
      await focus(cancel());
      // Focus leaves the page's controls (a click on the conversation's text, say).
      await inAct(() => cancel().blur());
      expectFocusLost();
      await updateStudio(ready);
      expect(barShown()).toBe(false);
      expectFocusLost();
    });

    it("hands focus on once: a later update leaves focus where the user put it", async () => {
      await mountChat(downloading());
      await focus(cancel());
      await updateStudio(ready);
      expectFocusOn(textBox());
      // A click on the conversation's text puts focus on <body>; then the studio changes again (the
      // hidden bar renders on every change, a streamed reply's tokens included).
      await inAct(() => textBox().blur());
      await updateStudio({ toasts: [] });
      expectFocusLost();
    });

    it.each([
      {
        view: "Continue with … · Choose another model",
        state: () => live(chatWithMessages, { ...mockModelFields({ backendTab: "webgpu", lastLoadedPresetId: GEMMA_2B }), ...pickerHandlers }),
        opener: () => query(".cv-modelbar .ml-bar__another"),
      },
      {
        view: "No model loaded · Choose model",
        state: () => live(chatWithMessages, { ...mockModelFields({ backendTab: "webgpu" }), ...pickerHandlers }),
        // The bar's button (the header's model pill has the same name then).
        opener: () => query('.cv-modelbar [data-kind="choose"] button'),
      },
      {
        view: "a failed load · Try a smaller model",
        state: () =>
          live(chatWithMessages, {
            ...mockModelFields({ backendTab: "webgpu", webLlmStatus: "error", lastLoadedPresetId: QWEN_08B }),
            webLlmError: loadFailed.webLlmError,
            failedPresetId: loadFailed.failedPresetId,
            fallbackPresetId: loadFailed.fallbackPresetId,
            cachedModels: loadFailed.cachedModels,
            ...pickerHandlers,
          }),
        opener: () => buttonNamed(t("model.error.smaller")),
      },
    ])("$view opens the picker; See the demo there: focus continues in the composer", async ({ state, opener }) => {
      await mountChat(state());
      await focus(opener());
      await pressKey(null, "Enter");
      expect(queryAll('[aria-modal="true"]')).toHaveLength(1);
      await focus(buttonNamed(t("model.seeDemo")));
      await pressKey(null, "Enter");
      // The picker closed and gave focus back to the button that opened it, which then went away
      // with the bar (the demo is ready at once).
      expect(queryAll('[aria-modal="true"]')).toHaveLength(0);
      expect(barShown()).toBe(false);
      expectFocusOn(textBox());
    });

    describe("on touch screens", () => {
      beforeEach(() => setUpFakeDom({ coarsePointer: true }));

      it("moves focus from the progress's Cancel to the attach button (the on-screen keyboard stays closed)", async () => {
        await mountChat(downloading());
        await focus(cancel());
        await updateStudio(ready);
        expect(barShown()).toBe(false);
        expectFocusOn(query(".cv-composer__attach"));
        expect(active()).not.toBe(textBox());
      });
    });
  });

  describe("a load started in the picker the model bar opened (the button that opened it is gone)", () => {
    beforeEach(() => forgetLoadAttempt());
    afterEach(() => forgetLoadAttempt());

    const barShown = (): boolean => queryAll(".cv-modelbar .ml-bar").length > 0;
    const barProgress = (): FakeElement => query(".cv-modelbar .ml-progress");
    /** "Continue with Gemma 2 2B · on this device [Start] [Choose another model]". */
    const continueWith = (overrides: Partial<StudioState> = {}): StudioState =>
      live(chatWithMessages, { ...mockModelFields({ backendTab: "webgpu", lastLoadedPresetId: GEMMA_2B }), ...pickerHandlers, ...overrides });

    it.each([
      {
        view: "Continue with … · Choose another model",
        state: (overrides: Partial<StudioState>) => continueWith(overrides),
        opener: () => query(".cv-modelbar .ml-bar__another"),
      },
      {
        view: "No model loaded · Choose model",
        state: (overrides: Partial<StudioState>) =>
          live(chatWithMessages, { ...mockModelFields({ backendTab: "webgpu" }), ...pickerHandlers, ...overrides }),
        opener: () => query('.cv-modelbar [data-kind="choose"] button'),
      },
      {
        view: "a failed load · Try a smaller model",
        state: (overrides: Partial<StudioState>) =>
          live(chatWithMessages, {
            ...mockModelFields({ backendTab: "webgpu", webLlmStatus: "error", lastLoadedPresetId: QWEN_08B }),
            webLlmError: loadFailed.webLlmError,
            failedPresetId: loadFailed.failedPresetId,
            fallbackPresetId: loadFailed.fallbackPresetId,
            cachedModels: loadFailed.cachedModels,
            ...pickerHandlers,
            ...overrides,
          }),
        opener: () => buttonNamed(t("model.error.smaller")),
      },
    ])("$view: Esc closes the picker; focus lands on the bar's progress", async ({ state, opener }) => {
      const { handleLoadWebLlm } = pendingLoad();
      await mountChat(state({ handleLoadWebLlm }));
      const button = opener();
      await loadFromPicker(button);
      expect(handleLoadWebLlm).toHaveBeenCalledTimes(1);
      // The bar shows the load: the button the picker would give focus back to is gone.
      expect(button.isConnected).toBe(false);
      await pressKey(null, "Escape");
      expect(pickerOpen()).toBe(false);
      expectFocusOn(barProgress());
    });

    it("the model becomes ready: the picker closes itself and focus continues in the composer", async () => {
      const { handleLoadWebLlm, finish } = pendingLoad();
      await mountChat(continueWith({ handleLoadWebLlm }));
      await loadFromPicker(query(".cv-modelbar .ml-bar__another"));
      await act(async () => {
        patch(() => ready);
        finish("ready");
      });
      expect(pickerOpen()).toBe(false);
      expect(barShown()).toBe(false);
      expectFocusOn(textBox());
    });

    it("Esc without a load: the picker gives focus back to the button that opened it", async () => {
      await mountChat(continueWith());
      const another = query(".cv-modelbar .ml-bar__another");
      await focus(another);
      await pressKey(null, "Enter");
      expect(pickerOpen()).toBe(true);
      await pressKey(null, "Escape");
      expect(pickerOpen()).toBe(false);
      expectFocusOn(another);
    });

    /** The load started in the picker fails while the picker is still open: the bar shows the error. */
    const failLoad = (): Promise<void> =>
      updateStudio({
        ...mockModelFields({ backendTab: "webgpu", webLlmStatus: "error", lastLoadedPresetId: GEMMA_2B }),
        webLlmError: loadFailed.webLlmError,
        failedPresetId: GEMMA_2B,
        loadProgress: null,
      });
    /** The first action of the error the bar shows (what the bar focuses for its own error). */
    const barErrorAction = (): FakeElement => query(".cv-modelbar .ml-callout .ml-actions button");

    it("a picker the bar did not open: the bar leaves focus to the view, which puts it on the load's progress", async () => {
      const { handleLoadWebLlm } = pendingLoad();
      await mountChat(continueWith({ handleLoadWebLlm }));
      // Opened by something else, while nothing had focus.
      await updateStudio({ modelPicker: "webgpu" });
      expect(pickerOpen()).toBe(true);
      await focus(query('[aria-modal="true"] .ml-primary__button'));
      await pressKey(null, "Enter");
      expect(handleLoadWebLlm).toHaveBeenCalledTimes(1);
      await pressKey(null, "Escape");
      expect(pickerOpen()).toBe(false);
      expectFocusOn(barProgress());
    });

    it("a picker the bar did not open, whose load failed meanwhile: the view places focus (the composer), not the bar", async () => {
      const { handleLoadWebLlm } = pendingLoad();
      await mountChat(continueWith({ handleLoadWebLlm }));
      await updateStudio({ modelPicker: "webgpu" });
      await focus(query('[aria-modal="true"] .ml-primary__button'));
      await pressKey(null, "Enter");
      await failLoad();
      expect(pickerOpen()).toBe(true);
      await pressKey(null, "Escape");
      expect(pickerOpen()).toBe(false);
      // The bar would have focused its error's first action for a picker it opened.
      expect(barErrorAction().textContent).toBe(t("app.error.tryAgain"));
      expectFocusOn(textBox());
    });

    it("the picker the bar opened, whose load failed meanwhile: the bar places focus (its error's action), the view leaves it there", async () => {
      const { handleLoadWebLlm } = pendingLoad();
      await mountChat(continueWith({ handleLoadWebLlm }));
      const another = query(".cv-modelbar .ml-bar__another");
      await loadFromPicker(another);
      expect(another.isConnected).toBe(false);
      await failLoad();
      await pressKey(null, "Escape");
      expect(pickerOpen()).toBe(false);
      expectFocusOn(barErrorAction());
    });
  });

  describe("on touch screens", () => {
    beforeEach(() => setUpFakeDom({ coarsePointer: true }));

    it("New chat leaves focus on the button (the on-screen keyboard stays closed)", async () => {
      const newConversation = vi.fn();
      await mountChat(live(draftWithChats(), { newConversation }));
      const newChatButton = query(".cv-side__new");
      await click(newChatButton);
      expect(newConversation).toHaveBeenCalledTimes(1);
      await runAnimationFrames();
      expectFocusOn(newChatButton);
    });

    it("opening another chat leaves focus on its row", async () => {
      await mountChat(live(chatWithMessages, { selectConversation }));
      const row = chatRow(MOCK_CONVERSATIONS.hebrew.id);
      await click(row);
      expect(row.getAttribute("aria-current")).toBe("page");
      expectFocusOn(row);
    });

    it("moves focus to the greeting's heading (the on-screen keyboard stays closed)", async () => {
      await mountChat(live(firstVisit));
      await focusInHero();
      await updateStudio(ready);
      const heading = query("[data-empty-heading]");
      expect(heading.localName).toBe("h1");
      expectFocusOn(heading);
    });

    it("moves focus to the demo's heading when the demo starts", async () => {
      await mountChat(live(firstVisit));
      await focusInHero();
      await updateStudio(mockModelFields({ backendTab: "demo" }));
      expectFocusOn(query("[data-empty-heading]"));
      expect(active()).not.toBe(textBox());
    });
  });
});

// ---------------------------------------------------------------------------
// Nerd view: the chat column's model bar going away
// ---------------------------------------------------------------------------

describe("Nerd view: the chat column's model bar going away (the model became ready)", () => {
  beforeEach(() => forgetLoadAttempt());
  afterEach(() => forgetLoadAttempt());

  const mountNerd = (initial: StudioState): Promise<void> => mount(<Live initial={initial} render={(studio) => <NerdView studio={studio} />} />);
  const ready = mockModelFields({ backendTab: "webgpu", loadedPresetId: GEMMA_2B });
  /** The chat with messages while Gemma 2 2B downloads: the chat column's bar shows the progress. */
  const downloading = (): StudioState =>
    live(chatWithMessages, {
      ...mockModelFields({ backendTab: "webgpu", loadingPresetId: GEMMA_2B }),
      loadProgress: loading.loadProgress,
      loadStartedAt: loading.loadStartedAt,
    });
  const barShown = (): boolean => queryAll(".nerd-chat__modelbar .ml-bar").length > 0;
  const cancel = (): FakeElement => query(".nerd-chat__modelbar .ml-progress__cancel");

  it("moves focus from the bar's Cancel to the text box", async () => {
    await mountNerd(downloading());
    await focus(cancel());
    await updateStudio(ready);
    expect(barShown()).toBe(false);
    expectFocusOn(query("textarea.nerd-composer__input"));
  });

  it("leaves focus alone when the bar did not have it", async () => {
    await mountNerd(downloading());
    const change = buttonNamed(t("nerd.model.change"));
    await focus(change);
    await updateStudio(ready);
    expect(barShown()).toBe(false);
    expectFocusOn(change);
  });

  it("a load started in the picker the bar opened (Choose another, now gone): Esc closes the picker, focus on the bar's progress", async () => {
    const { handleLoadWebLlm } = pendingLoad();
    await mountNerd(live(chatWithMessages, { ...mockModelFields({ backendTab: "webgpu", lastLoadedPresetId: GEMMA_2B }), ...pickerHandlers, handleLoadWebLlm }));
    const another = query(".nerd-chat__modelbar .ml-bar__another");
    await loadFromPicker(another);
    expect(handleLoadWebLlm).toHaveBeenCalledTimes(1);
    expect(another.isConnected).toBe(false);
    await pressKey(null, "Escape");
    expect(pickerOpen()).toBe(false);
    expectFocusOn(query(".nerd-chat__modelbar .ml-progress"));
  });

  describe("on touch screens", () => {
    beforeEach(() => setUpFakeDom({ coarsePointer: true }));

    it("moves focus from the bar's Cancel to the composer group (Send is disabled; no on-screen keyboard)", async () => {
      await mountNerd(downloading());
      await focus(cancel());
      await updateStudio(ready);
      expect(buttonNamed(t("common.send")).disabled).toBe(true);
      expectFocusOn(query(".nerd-composer"));
    });
  });
});
