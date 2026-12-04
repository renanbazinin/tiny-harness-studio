/**
 * Controls that a generating reply locks (spec §3.3: focus is never dropped to the page), rendered
 * with react-dom/client into the fake DOM of test/helpers/fakeDom.ts (a focused element that is
 * disabled or removed loses focus to <body>, with no event):
 *
 * - controls that stay on screen keep focus while locked: aria-disabled instead of disabled (they
 *   look disabled, see the style checks at the end, and ignore presses), unlocked when the reply
 *   ends. Nerd Mode's setup column: a file's Remove from this chat and Delete, Load sample files,
 *   Paste text, the drop zone (no drop highlight, files refused), Delete all and its confirming
 *   button, Show reasoning (a Switch with `focusableWhenDisabled`); the chat view's Think toggle;
 *   Send with text while another chat answers (both composers); the Nerd chat column's Load
 *   sample files.
 * - controls that a reply start or end disables or removes hand focus on, once, only while focus
 *   is lost and never when the user (or another component) had moved it: a library file's Attach →
 *   the drop zone; a starter prompt → the composer; a message's Retry or Edit → the composer; the
 *   suggestion chip that sent its prompt, and a queued message's Cancel once it is sent → the
 *   composer (the attach button on touch screens); the inspector's Show JSON and Export (the trace
 *   is cleared for the new run) → the inspector's selected tab; "Answering in … · View", gone when
 *   that reply ends → the composer. A component's own hand-off comes first (Retry → the new reply).
 * - the Nerd chat column's Load sample files goes away once the files are in the chat: focus moves
 *   to the first starter prompt, else the composer.
 */
import { act, useLayoutEffect, useRef, useState, type Dispatch, type JSX, type ReactNode, type SetStateAction } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatPane, type ChatPaneProps } from "../src/components/ChatPane";
import { forgetLoadAttempt } from "../src/components/model/modelHooks";
import { Composer } from "../src/components/shell/Composer";
import { isolate, runPlace } from "../src/components/shell/logic";
import { useRunChangeFocus } from "../src/components/shell/runChangeFocus";
import { Sidebar } from "../src/components/Sidebar";
import { Switch } from "../src/components/ui";
import type { DocumentMeta, HarnessEvent } from "../src/harness/types";
import type { StudioState } from "../src/hooks/useStudioState";
import { createTranslator } from "../src/i18n";
import type { ChatUiMessage } from "../src/state/types";
import { ChatView } from "../src/views/ChatView";
import { NerdView } from "../src/views/NerdView";
import {
  all,
  buttonNamed,
  byId,
  click,
  dispatch,
  dom,
  expectFocusLost,
  expectFocusOn,
  FakeElement,
  focus,
  hasButton,
  inAct,
  mount,
  pressKey,
  query,
  rerender,
  setUpFakeDom,
  useFakeDom,
  type FakeEvent,
} from "./helpers/fakeDom";
import {
  chatWithMessages,
  GEMMA_2B,
  loading,
  MOCK_CONVERSATIONS,
  MOCK_DOCUMENTS,
  MOCK_NOW,
  mockModelFields,
  readyEmpty,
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

beforeEach(() => forgetLoadAttempt());
afterEach(() => forgetLoadAttempt());

// ---------------------------------------------------------------------------
// A studio whose handlers change the state the views read, as the hook's do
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

/** Change the live studio (as the hook would), inside act. */
async function updateStudio(change: Partial<StudioState>): Promise<void> {
  await act(async () => setLiveStudio((prev) => ({ ...prev, ...change })));
}

/** Elements matching `selector`, in document order. */
function queryAll(selector: string): FakeElement[] {
  return all().filter((element) => element.matches(selector));
}

/** Locked but focusable: aria-disabled, never `disabled` (which would drop focus to the page). */
function expectLocked(control: FakeElement, locked = true): void {
  expect(control.getAttribute("aria-disabled")).toBe(locked ? "true" : null);
  expect(control.hasAttribute("disabled")).toBe(false);
}

/** The open chat ("Outage root cause"); chatWithMessages is idle. */
const OUTAGE = MOCK_CONVERSATIONS.outage.id;
/** A reply starts in the open chat. */
const replyHere: Partial<StudioState> = { isRunning: true, runningConversationId: OUTAGE };
/** A reply starts in another chat: the open chat stays idle (Send waits, no Stop). */
const replyElsewhere: Partial<StudioState> = { isRunning: true, runningConversationId: MOCK_CONVERSATIONS.hebrew.id };
const replyEnded: Partial<StudioState> = { isRunning: false, runningConversationId: null };

const SAMPLES: DocumentMeta[] = [MOCK_DOCUMENTS.outageLog, MOCK_DOCUMENTS.salesCsv, MOCK_DOCUMENTS.handbook, MOCK_DOCUMENTS.tinyNote];

function userMessage(text: string): ChatUiMessage {
  return { id: "msg-new", role: "user", text, createdAt: MOCK_NOW };
}

// ---------------------------------------------------------------------------
// Nerd Mode's setup column
// ---------------------------------------------------------------------------

describe("Nerd Mode's setup column while a reply generates", () => {
  // In the open chat: prod-outage.log and sales-2026.csv; in the library: the handbook and the note.
  const { outageLog, salesCsv, handbook } = MOCK_DOCUMENTS;

  function spies() {
    return {
      setConfig: vi.fn<StudioState["setConfig"]>(),
      detachDocument: vi.fn<StudioState["detachDocument"]>(),
      attachDocument: vi.fn<StudioState["attachDocument"]>(),
      handleDeleteDocument: vi.fn<StudioState["handleDeleteDocument"]>(async () => undefined),
      handleLoadSamples: vi.fn<StudioState["handleLoadSamples"]>(async () => []),
      handleClearDocuments: vi.fn<StudioState["handleClearDocuments"]>(async () => undefined),
      addFiles: vi.fn<StudioState["addFiles"]>(async () => ({ added: [], failed: [] })),
    };
  }
  type Spies = ReturnType<typeof spies>;

  const mountSetup = (overrides: Partial<StudioState>): Promise<void> =>
    mount(<Live initial={{ ...chatWithMessages, ...overrides }} render={(studio) => <Sidebar studio={studio} onToast={noop} />} />);

  const rowButton = (id: string, action: "move" | "delete"): FakeElement => query(`[data-row-id="${id}"] [data-row-action="${action}"]`);
  const dropZone = (): FakeElement => query(".nerd-dropzone");
  /** The drop zone's hidden file input (the next element). */
  const fileInput = (): FakeElement => {
    const siblings = dropZone().parentElement?.children ?? [];
    const input = siblings[siblings.indexOf(dropZone()) + 1];
    if (input?.localName !== "input") throw new Error("no file input after the drop zone");
    return input;
  };
  const reasoningSwitch = (): FakeElement => {
    const label = all().find((element) => element.localName === "label" && element.textContent === t("nerd.harness.reasoning"));
    const control = byId(label?.getAttribute("for") ?? "");
    if (!control) throw new Error("no Show reasoning switch");
    return control;
  };

  type LockedCase = {
    name: string;
    control: () => FakeElement;
    /** Whether a press did what the control does (it must not while locked). */
    pressed: (s: Spies) => boolean;
  };

  let inputClicks = 0;
  const LOCKED: LockedCase[] = [
    {
      name: "a chat file's Remove from this chat",
      control: () => rowButton(outageLog.id, "move"),
      pressed: (s) => s.detachDocument.mock.calls.length > 0,
    },
    {
      name: "a chat file's Delete",
      control: () => rowButton(salesCsv.id, "delete"),
      pressed: (s) => s.handleDeleteDocument.mock.calls.length > 0,
    },
    {
      name: "a library file's Delete",
      control: () => rowButton(handbook.id, "delete"),
      pressed: (s) => s.handleDeleteDocument.mock.calls.length > 0,
    },
    {
      name: "Load sample files",
      control: () => buttonNamed(t("nerd.files.loadSamples")),
      pressed: (s) => s.handleLoadSamples.mock.calls.length > 0,
    },
    { name: "Paste text", control: () => buttonNamed(t("nerd.files.paste")), pressed: () => queryAll('[aria-modal="true"]').length > 0 },
    { name: "the drop zone", control: dropZone, pressed: () => inputClicks > 0 },
    { name: "Delete all", control: () => buttonNamed(t("nerd.files.deleteAll")), pressed: () => queryAll(".nerd-confirm").length > 0 },
    { name: "Show reasoning", control: reasoningSwitch, pressed: (s) => s.setConfig.mock.calls.length > 0 },
  ];

  it.each(LOCKED)("$name keeps focus: aria-disabled, presses do nothing, unlocked when the reply ends", async ({ control, pressed }) => {
    const s = spies();
    await mountSetup(s);
    inputClicks = 0;
    vi.spyOn(fileInput(), "click").mockImplementation(() => {
      inputClicks += 1;
    });
    await focus(control());
    expectLocked(control(), false);

    await updateStudio(replyHere);
    expectFocusOn(control());
    expectLocked(control());
    await click(control());
    expect(pressed(s)).toBe(false);
    await pressKey(null, "Enter");
    expect(pressed(s)).toBe(false);
    expectFocusOn(control());

    await updateStudio(replyEnded);
    expectFocusOn(control());
    expectLocked(control(), false);
    await click(control());
    expect(pressed(s)).toBe(true);
  });

  it("Delete all's confirming button keeps focus while locked and confirms nothing", async () => {
    const s = spies();
    await mountSetup(s);
    await click(buttonNamed(t("nerd.files.deleteAll")));
    const confirm = query(".nerd-confirm .btn-danger");
    await focus(confirm);
    await updateStudio(replyHere);
    expectFocusOn(confirm);
    expectLocked(confirm);
    await click(confirm);
    await pressKey(null, "Enter");
    expect(s.handleClearDocuments).not.toHaveBeenCalled();
    expectFocusOn(confirm);

    await updateStudio(replyEnded);
    expectLocked(confirm, false);
    await click(confirm);
    expect(s.handleClearDocuments).toHaveBeenCalledTimes(1);
  });

  it("a library file's Attach (disabled meanwhile) hands focus to the drop zone as the reply starts, once", async () => {
    await mountSetup(spies());
    const attach = rowButton(handbook.id, "move");
    expect(attach.textContent.trim()).toBe(t("app.files.attach"));
    await focus(attach);
    await updateStudio(replyHere);
    expect(attach.hasAttribute("disabled")).toBe(true);
    expectFocusOn(dropZone());

    // The user clicks somewhere with nothing to focus; later updates and runs leave focus there.
    await inAct(() => dropZone().blur());
    await updateStudio(replyEnded);
    await updateStudio(replyHere);
    expectFocusLost();
  });

  it("also in browsers that report a blur once the focused Attach is disabled, before the effects run", async () => {
    // Such a browser sends a focusout after the DOM update (React ignores events during it). The fake
    // DOM sends none: the disabled element is noted, and a layout effect after the update (still
    // before the passive effects) dispatches the focusout.
    let blurred: FakeElement | null = null;
    const setAttribute = FakeElement.prototype.setAttribute;
    vi.spyOn(FakeElement.prototype, "setAttribute").mockImplementation(function (this: FakeElement, name: string, value: unknown) {
      const wasFocused = this.ownerDocument.activeElement === this;
      setAttribute.call(this, name, value);
      if (wasFocused && name === "disabled") blurred = this;
    });
    let reported = 0;
    function ReportBlur({ running }: { running: boolean }): null {
      useLayoutEffect(() => {
        const target: FakeElement | null = blurred;
        blurred = null;
        if (!target) return;
        reported += 1;
        dispatch(target, "focusout", { relatedTarget: null, cancelable: false });
      }, [running]);
      return null;
    }
    await mount(
      <Live
        initial={{ ...chatWithMessages, ...spies() }}
        render={(studio) => (
          <>
            <Sidebar studio={studio} onToast={noop} />
            <ReportBlur running={studio.isRunning} />
          </>
        )}
      />,
    );
    const attach = rowButton(handbook.id, "move");
    await focus(attach);
    await updateStudio(replyHere);
    expect(attach.hasAttribute("disabled")).toBe(true);
    expect(reported).toBe(1);
    expectFocusOn(dropZone());
  });

  it("leaves focus alone when something else took it as the reply started (another component's own hand-off)", async () => {
    function TakeFocus({ running }: { running: boolean }): JSX.Element {
      const ref = useRef<HTMLInputElement | null>(null);
      useLayoutEffect(() => {
        if (running) ref.current?.focus();
      }, [running]);
      return <input ref={ref} aria-label="Elsewhere" />;
    }
    await mount(
      <Live
        initial={{ ...chatWithMessages, ...spies() }}
        render={(studio) => (
          <>
            <Sidebar studio={studio} onToast={noop} />
            <TakeFocus running={studio.isRunning} />
          </>
        )}
      />,
    );
    const attach = rowButton(handbook.id, "move");
    await focus(attach);
    await updateStudio(replyHere);
    expect(attach.hasAttribute("disabled")).toBe(true);
    expectFocusOn(query('input[aria-label="Elsewhere"]'));
  });

  it("leaves focus alone when it had left Attach before the reply started", async () => {
    await mountSetup(spies());
    const attach = rowButton(handbook.id, "move");
    await focus(attach);
    await inAct(() => attach.blur());
    await updateStudio(replyHere);
    expect(attach.hasAttribute("disabled")).toBe(true);
    expectFocusLost();
  });

  describe("dragging files onto the drop zone", () => {
    /** Gives the next `type` events a DataTransfer (the fake DOM's events have none). */
    function withTransfer(type: string, transfer: object): void {
      dom().win.addEventListener(type, (event) => Object.assign(event, { dataTransfer: transfer }), true);
    }
    const file = { name: "notes.txt", size: 12, type: "text/plain" };

    it("while a reply generates: no drop highlight, the drop is refused and the browser does not open the file", async () => {
      const s = spies();
      await mountSetup({ ...s, ...replyHere });
      const transfer = { dropEffect: "copy", files: [file] };
      withTransfer("dragover", transfer);
      withTransfer("drop", transfer);

      let over: FakeEvent | null = null;
      await inAct(() => {
        over = dispatch(dropZone(), "dragover");
      });
      expect((over as FakeEvent | null)?.defaultPrevented).toBe(true);
      expect(transfer.dropEffect).toBe("none");
      expect(dropZone().matches(".is-dragging")).toBe(false);
      expect(dropZone().textContent.trim()).toBe(t("nerd.files.drop"));
      await inAct(() => dispatch(dropZone(), "drop"));
      expect(s.addFiles).not.toHaveBeenCalled();

      // Once the reply ends, files can be dropped again.
      await updateStudio(replyEnded);
      transfer.dropEffect = "copy";
      await inAct(() => dispatch(dropZone(), "dragover"));
      expect(transfer.dropEffect).toBe("copy");
      expect(dropZone().matches(".is-dragging")).toBe(true);
      expect(dropZone().textContent.trim()).toBe(t("nerd.files.dropActive"));
      await inAct(() => dispatch(dropZone(), "drop"));
      expect(s.addFiles).toHaveBeenCalledWith([file]);
    });

    it("a drag in progress as a reply starts loses its highlight", async () => {
      await mountSetup(spies());
      withTransfer("dragover", { dropEffect: "copy", files: [] });
      await inAct(() => dispatch(dropZone(), "dragover"));
      expect(dropZone().matches(".is-dragging")).toBe(true);
      await updateStudio(replyHere);
      expect(dropZone().matches(".is-dragging")).toBe(false);
      expect(dropZone().textContent.trim()).toBe(t("nerd.files.drop"));
    });
  });

  it("names a locked file's Delete as before (the file name isolated)", async () => {
    await mountSetup({ ...spies(), ...replyHere });
    expect(rowButton(handbook.id, "delete").getAttribute("aria-label")).toBe(t("nerd.files.delete", { name: isolate(handbook.name) }));
  });
});

describe("Switch with focusableWhenDisabled", () => {
  it("is aria-disabled instead of disabled, keeps focus and ignores presses; without it, disabled as before", async () => {
    const onChange = vi.fn();
    await mount(<Switch checked={false} onChange={onChange} label="Show reasoning" disabled={false} focusableWhenDisabled />);
    const control = query('[role="switch"]');
    await focus(control);
    await rerender(<Switch checked={false} onChange={onChange} label="Show reasoning" disabled focusableWhenDisabled />);
    expectFocusOn(control);
    expectLocked(control);
    await click(control);
    await pressKey(null, " ");
    expect(onChange).not.toHaveBeenCalled();
    expect(control.getAttribute("aria-checked")).toBe("false");

    await rerender(<Switch checked={false} onChange={onChange} label="Show reasoning" disabled />);
    expect(control.hasAttribute("disabled")).toBe(true);
    expect(control.hasAttribute("aria-disabled")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Chat view composer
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

describe("chat view composer while a reply generates", () => {
  const mountComposer = (initial: StudioState): Promise<void> =>
    mount(<Live initial={initial} render={(studio) => <ComposerHost studio={studio} coarse={false} />} />);
  const think = (): FakeElement => query(".cv-think");
  const send = (): FakeElement => query(".cv-send");

  it("Think keeps focus: aria-disabled with the reason in its title, presses do nothing", async () => {
    const setConfig = vi.fn<StudioState["setConfig"]>();
    await mountComposer({ ...chatWithMessages, modelSupportsThinking: true, setConfig });
    await focus(think());
    expectLocked(think(), false);

    await updateStudio(replyHere);
    expectFocusOn(think());
    expectLocked(think());
    // On a line of its own: the hint has no final full stop (in any language) to end its sentence.
    expect(think().getAttribute("title")).toBe(`${t("composer.thinkHint")}\n${t("settings.chat.thinkBusy")}`);
    await click(think());
    await pressKey(null, "Enter");
    expect(setConfig).not.toHaveBeenCalled();
    expectFocusOn(think());

    await updateStudio(replyEnded);
    expectLocked(think(), false);
    expect(think().getAttribute("title")).toBe(t("composer.thinkHint"));
    await click(think());
    expect(setConfig).toHaveBeenCalledTimes(1);
  });

  it("Send with text keeps focus as another chat starts answering, and waits for it", async () => {
    const handleSend = vi.fn<StudioState["handleSend"]>(() => "sent");
    await mountComposer({ ...chatWithMessages, inputText: "Compare it with Q2", handleSend });
    await focus(send());
    await updateStudio(replyElsewhere);
    expectFocusOn(send());
    expectLocked(send());
    await click(send());
    await pressKey(null, "Enter");
    expect(handleSend).not.toHaveBeenCalled();

    await updateStudio(replyEnded);
    expectFocusOn(send());
    expectLocked(send(), false);
    await click(send());
    expect(handleSend).toHaveBeenCalledTimes(1);
  });

  it("Send with an empty box stays disabled (nothing to send), also while another chat answers", async () => {
    await mountComposer({ ...chatWithMessages, inputText: "" });
    expect(send().hasAttribute("disabled")).toBe(true);
    await updateStudio(replyElsewhere);
    expect(send().hasAttribute("disabled")).toBe(true);
    expect(send().hasAttribute("aria-disabled")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Nerd chat column
// ---------------------------------------------------------------------------

describe("Nerd chat column while a reply generates", () => {
  let setOverrides: (update: (prev: Partial<ChatPaneProps>) => Partial<ChatPaneProps>) => void = noop;

  /** ChatPane whose props a test can change, like the hook would. */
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
  const sendButton = (): FakeElement => buttonNamed(t("common.send"));
  const loadSamples = (): FakeElement => buttonNamed(t("nerd.files.loadSamples"));
  const starters = (): FakeElement[] => queryAll(".nerd-starter");
  const elsewhere: Partial<ChatPaneProps> = { isRunning: true, runningElsewhere: { title: "Q3 revenue by region", onView: noop } };
  const idle: Partial<ChatPaneProps> = { isRunning: false, runningElsewhere: null };

  it("Send with text keeps focus as another chat starts answering, and waits for it", async () => {
    const onSend = vi.fn();
    await mount(<Pane initial={{ inputText: "Compare it with Q2", onSend }} />);
    await focus(sendButton());
    await update(elsewhere);
    expectFocusOn(sendButton());
    expectLocked(sendButton());
    await click(sendButton());
    await pressKey(null, "Enter");
    expect(onSend).not.toHaveBeenCalled();

    await update(idle);
    expectFocusOn(sendButton());
    expectLocked(sendButton(), false);
    await click(sendButton());
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("Load sample files keeps focus while another chat answers, and loads nothing", async () => {
    const onLoadSamples = vi.fn();
    await mount(<Pane initial={{ onLoadSamples }} />);
    await focus(loadSamples());
    await update(elsewhere);
    expectFocusOn(loadSamples());
    expectLocked(loadSamples());
    await click(loadSamples());
    await pressKey(null, "Enter");
    expect(onLoadSamples).not.toHaveBeenCalled();

    await update(idle);
    expectLocked(loadSamples(), false);
    await click(loadSamples());
    expect(onLoadSamples).toHaveBeenCalledTimes(1);
  });

  describe("Load sample files goes away once the files are in the chat", () => {
    it("focus moves to the first starter prompt", async () => {
      await mount(<Pane initial={{}} />);
      await click(loadSamples());
      await update({ documents: SAMPLES });
      expect(hasButton(t("nerd.files.loadSamples"))).toBe(false);
      expect(starters().length).toBeGreaterThan(0);
      expectFocusOn(starters()[0] as FakeElement);
    });

    it("to the text box while the starters are locked (another chat started answering while they loaded)", async () => {
      await mount(<Pane initial={{}} />);
      await click(loadSamples());
      // The button is locked meanwhile, and keeps focus.
      await update(elsewhere);
      expectFocusOn(loadSamples());
      await update({ documents: SAMPLES });
      expect(starters()[0]?.hasAttribute("disabled")).toBe(true);
      expectFocusOn(textBox());
    });

    it("not when the user had moved focus on meanwhile", async () => {
      await mount(<Pane initial={{}} />);
      await click(loadSamples());
      await inAct(() => loadSamples().blur());
      await update({ documents: SAMPLES });
      expectFocusLost();
    });
  });

  it("a starter prompt (disabled while another chat answers) hands focus to the text box", async () => {
    await mount(<Pane initial={{ documents: SAMPLES }} />);
    const starter = starters()[0] as FakeElement;
    await focus(starter);
    await update(elsewhere);
    expect(starter.hasAttribute("disabled")).toBe(true);
    expectFocusOn(textBox());
  });

  it("a starter prompt that sent its prompt (gone with the empty chat) hands focus to the text box", async () => {
    const onSend = vi.fn((prompt?: string) =>
      setOverrides((prev) => ({ ...prev, messages: [userMessage(prompt ?? "")], isRunning: true })),
    );
    await mount(<Pane initial={{ documents: SAMPLES, onSend }} />);
    const starter = starters()[0] as FakeElement;
    await click(starter);
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(starter.isConnected).toBe(false);
    expectFocusOn(textBox());
  });

  describe("on touch screens", () => {
    beforeEach(() => setUpFakeDom({ coarsePointer: true }));

    it("a starter prompt → the composer group (Send is disabled for an empty box; no on-screen keyboard)", async () => {
      await mount(<Pane initial={{ documents: SAMPLES }} />);
      await focus(starters()[0] as FakeElement);
      await update(elsewhere);
      expectFocusOn(composer());
    });

    it("a starter prompt with text in the box → Send, which waits (aria-disabled)", async () => {
      await mount(<Pane initial={{ documents: SAMPLES, inputText: "Compare it with Q2" }} />);
      await focus(starters()[0] as FakeElement);
      await update(elsewhere);
      expectFocusOn(sendButton());
      expectLocked(sendButton());
    });
  });
});

// ---------------------------------------------------------------------------
// Chat view: controls a reply start (or end) disables or removes
// ---------------------------------------------------------------------------

describe("chat view: a reply start or end takes the control that had focus", () => {
  const mountChat = (initial: StudioState): Promise<void> => mount(<Live initial={initial} render={(studio) => <ChatView studio={studio} />} />);
  const textBox = (): FakeElement => query("textarea.cv-composer__input");
  const retry = (): FakeElement => query('[data-message-id="msg-6"] .msg-btn--solid');
  const edit = (): FakeElement => query(`[data-message-id="msg-5"] button[aria-label="${t("common.edit")}"]`);
  const CONTROLS: Array<[string, () => FakeElement]> = [
    ["the error's Retry", retry],
    ["a message's Edit", edit],
  ];

  it.each(CONTROLS)("%s (disabled while another chat answers) → the composer", async (_name, control) => {
    await mountChat(chatWithMessages);
    await focus(control());
    await updateStudio(replyElsewhere);
    expect(control().hasAttribute("disabled")).toBe(true);
    expectFocusOn(textBox());
  });

  it("not when focus had left the button before the reply started", async () => {
    await mountChat(chatWithMessages);
    await focus(retry());
    await inAct(() => retry().blur());
    await updateStudio(replyElsewhere);
    expectFocusLost();
  });

  it("Retry that starts the reply here: the new reply takes focus (its own hand-off), the view leaves it there", async () => {
    const handleRegenerate = vi.fn<StudioState["handleRegenerate"]>(() => {
      patch((prev) => ({
        messages: [...prev.messages.slice(0, -1), { id: "msg-7", role: "assistant", text: "", createdAt: MOCK_NOW, streaming: true }],
        ...replyHere,
      }));
      return "sent";
    });
    await mountChat({ ...chatWithMessages, handleRegenerate });
    await click(retry());
    expect(handleRegenerate).toHaveBeenCalledTimes(1);
    expectFocusOn(query('article[data-message-id="msg-7"]'));
    // End the reply (its delayed "started" announcement is a real timer).
    await act(async () =>
      patch((prev) => ({ messages: prev.messages.map((m) => (m.streaming ? { ...m, text: "Done.", streaming: false } : m)), ...replyEnded })),
    );
  });

  /** A handleSend that starts the reply as the hook does: the chat, its messages and the run in one update. */
  const startingSend = () =>
    vi.fn<StudioState["handleSend"]>((prompt) => {
      patch(() => ({
        messages: [userMessage(prompt ?? "")],
        isRunning: true,
        activeConversationId: "conv-new",
        runningConversationId: "conv-new",
      }));
      return "sent";
    });

  it("Answering in … · View (gone when that reply ends) → the composer", async () => {
    await mountChat(chatWithMessages);
    await updateStudio(replyElsewhere);
    const view = buttonNamed(t("composer.busyView"));
    await focus(view);
    await updateStudio(replyEnded);
    expect(view.isConnected).toBe(false);
    expectFocusOn(textBox());
  });

  it("not when focus had left View before that reply ended", async () => {
    await mountChat(chatWithMessages);
    await updateStudio(replyElsewhere);
    const view = buttonNamed(t("composer.busyView"));
    await focus(view);
    await inAct(() => view.blur());
    await updateStudio(replyEnded);
    expectFocusLost();
  });

  it("the suggestion chip that sent its prompt (gone with the empty chat) → the composer", async () => {
    const handleSend = startingSend();
    await mountChat({ ...readyEmpty, handleSend });
    const chip = queryAll(".cv-chip-btn")[0] as FakeElement;
    await click(chip);
    expect(handleSend).toHaveBeenCalledTimes(1);
    expect(chip.isConnected).toBe(false);
    expectFocusOn(textBox());
  });

  describe("on touch screens", () => {
    beforeEach(() => setUpFakeDom({ coarsePointer: true }));

    it("the suggestion chip that sent its prompt → the attach button (no on-screen keyboard)", async () => {
      const handleSend = startingSend();
      await mountChat({ ...readyEmpty, handleSend });
      const chip = queryAll(".cv-chip-btn")[0] as FakeElement;
      await click(chip);
      expect(handleSend).toHaveBeenCalledTimes(1);
      expect(chip.isConnected).toBe(false);
      expectFocusOn(query(".cv-composer__attach"));
    });

    it("the error's Retry (disabled while another chat answers) → the attach button", async () => {
      await mountChat(chatWithMessages);
      await focus(retry());
      await updateStudio(replyElsewhere);
      expectFocusOn(query(".cv-composer__attach"));
    });

    it("a queued message's Cancel (gone once the message is sent, as the model is ready) → the attach button", async () => {
      await mountChat(loading);
      const cancel = query(".cv-queued .cv-link");
      expect(cancel.textContent.trim()).toBe(t("common.cancel"));
      await focus(cancel);
      const text = loading.queuedPrompt?.text ?? "";
      await updateStudio({
        ...mockModelFields({ backendTab: "webgpu", loadedPresetId: GEMMA_2B }),
        loadProgress: readyEmpty.loadProgress,
        loadStartedAt: readyEmpty.loadStartedAt,
        queuedPrompt: null,
        messages: [userMessage(text)],
        isRunning: true,
        activeConversationId: "conv-new",
        runningConversationId: "conv-new",
      });
      expect(cancel.isConnected).toBe(false);
      expectFocusOn(query(".cv-composer__attach"));
    });

    it("Answering in … · View (gone when that reply ends) → the attach button", async () => {
      await mountChat(chatWithMessages);
      await updateStudio(replyElsewhere);
      await focus(buttonNamed(t("composer.busyView")));
      await updateStudio(replyEnded);
      expectFocusOn(query(".cv-composer__attach"));
    });
  });
});

// ---------------------------------------------------------------------------
// Nerd Mode: controls a reply start (or end) disables or removes
// ---------------------------------------------------------------------------

describe("Nerd Mode: a reply start or end takes the control that had focus", () => {
  const mountNerd = (initial: StudioState): Promise<void> => mount(<Live initial={initial} render={(studio) => <NerdView studio={studio} />} />);
  const textBox = (): FakeElement => query("textarea.nerd-composer__input");
  const CONTROLS: Array<[string, () => FakeElement]> = [
    ["the error's Retry", () => query('.nerd-chat [data-message-id="msg-6"] .msg-btn--solid')],
    ["a message's Edit", () => query(`.nerd-chat [data-message-id="msg-5"] button[aria-label="${t("common.edit")}"]`)],
  ];

  it.each(CONTROLS)("%s (disabled while another chat answers) → the chat column's text box", async (_name, control) => {
    await mountNerd(chatWithMessages);
    await focus(control());
    await updateStudio(replyElsewhere);
    expect(control().hasAttribute("disabled")).toBe(true);
    expectFocusOn(textBox());
  });

  it("the answering-elsewhere note's View (gone when that reply ends) → the chat column's text box", async () => {
    await mountNerd(chatWithMessages);
    await updateStudio(replyElsewhere);
    const view = buttonNamed(t("nerd.chat.view"));
    await focus(view);
    await updateStudio(replyEnded);
    expect(view.isConnected).toBe(false);
    expectFocusOn(textBox());
  });

  describe("the inspector's trace, cleared for the new run", () => {
    const TURN_START: HarnessEvent = { type: "turn_start", timestamp: MOCK_NOW, turn: 1, maxTurns: 6, phase: "tools" };
    const traced: StudioState = { ...chatWithMessages, vizTab: "trace", events: [TURN_START] };
    const selectedTab = (): FakeElement => query('.nerd-pane--inspect [role="tab"][aria-selected="true"]');
    const TRACE_CONTROLS: Array<[string, () => FakeElement]> = [
      ["Show JSON", () => buttonNamed(t("nerd.trace.showJson"))],
      ["Export", () => buttonNamed(t("nerd.trace.export"))],
    ];

    it.each(TRACE_CONTROLS)("%s (disabled with no events) → the inspector's selected tab", async (_name, control) => {
      await mountNerd(traced);
      await focus(control());
      await updateStudio({ ...replyHere, events: [] });
      expect(control().hasAttribute("disabled")).toBe(true);
      expect(selectedTab().getAttribute("data-tab-id")).toBe("trace");
      expectFocusOn(selectedTab());
    });

    it("not when focus had left the inspector before the reply started", async () => {
      await mountNerd(traced);
      await focus(buttonNamed(t("nerd.trace.export")));
      await focus(textBox());
      await updateStudio({ ...replyHere, events: [] });
      expectFocusOn(textBox());
    });
  });
});

// ---------------------------------------------------------------------------
// The hand-off itself: a control that went away before the reply started or ended
// ---------------------------------------------------------------------------

describe("useRunChangeFocus: a control gone for another reason, and presses since", () => {
  /**
   * A column with a control that goes away by itself (as "Jump to latest" once the list is at the
   * bottom) and one that a reply disables (as a message's Retry).
   */
  function Column({ running, shown, place }: { running: boolean; shown: boolean; place: () => void }): JSX.Element {
    const runChange = useRunChangeFocus(running, place);
    return (
      <div onFocus={runChange.onFocus} onBlur={runChange.onBlur}>
        <p className="column-text">Two outages in March.</p>
        {shown ? <button type="button">Jump to latest</button> : null}
        <button type="button" disabled={running}>
          Retry
        </button>
      </div>
    );
  }

  it("focus went down with it and nothing happened since: the reply's end places focus", async () => {
    const place = vi.fn<() => void>();
    await mount(<Column running shown place={place} />);
    await focus(buttonNamed("Jump to latest"));
    await rerender(<Column running shown={false} place={place} />);
    expectFocusLost();
    expect(place).not.toHaveBeenCalled();
    await rerender(<Column running={false} shown={false} place={place} />);
    expect(place).toHaveBeenCalledTimes(1);
  });

  it("the user pressed somewhere since (selecting text in a reply): the reply's end leaves focus alone", async () => {
    const place = vi.fn<() => void>();
    await mount(<Column running shown place={place} />);
    await focus(buttonNamed("Jump to latest"));
    await rerender(<Column running shown={false} place={place} />);
    await click(query(".column-text"));
    expectFocusLost();
    await rerender(<Column running={false} shown={false} place={place} />);
    expect(place).not.toHaveBeenCalled();
  });

  it("a press on the control that has focus keeps it remembered: the reply it starts disables it, and focus is placed", async () => {
    const place = vi.fn<() => void>();
    await mount(<Column running={false} shown place={place} />);
    const retry = buttonNamed("Retry");
    await focus(retry);
    // Focused already: the press fires no focus event, so only the remembered element can hand on.
    await click(retry);
    expectFocusOn(retry);
    await rerender(<Column running shown place={place} />);
    expectFocusLost();
    expect(place).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// Styles: a locked (aria-disabled) control looks like a disabled one
// ---------------------------------------------------------------------------

/** Node's fs, typed just enough to read a stylesheet (Vite's `?raw` returns "" for CSS under vitest). */
type ReadFile = { readFileSync(path: URL, encoding: "utf8"): string };
const nodeFs = (globalThis as unknown as { process: { getBuiltinModule(id: "node:fs"): ReadFile } }).process.getBuiltinModule("node:fs");

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The declarations of the top-level rule whose selector list ends with `selector` (not one inside @media). */
function ruleBody(css: string, selector: string): string {
  const start = css.indexOf(`\n${selector} {`);
  expect(start, `${selector} has a rule`).toBeGreaterThanOrEqual(0);
  const open = css.indexOf("{", start);
  return css.slice(open + 1, css.indexOf("}", open));
}

describe("locked control styles", () => {
  const NOT_LOCKED = ':not(:disabled, [aria-disabled="true"])';
  it.each([
    {
      file: "../src/components/ui/ui.css",
      base: ".ui-icon-button",
      hovers: [
        `.ui-icon-button:hover${NOT_LOCKED} {`,
        `.ui-icon-button:active${NOT_LOCKED} {`,
        `.ui-icon-button--accent:hover${NOT_LOCKED} {`,
        `.ui-icon-button--danger:hover${NOT_LOCKED} {`,
      ],
    },
    {
      file: "../src/components/ui/ui.css",
      base: ".ui-switch",
      hovers: ['.ui-switch:hover:not(:disabled, [aria-disabled="true"], [aria-checked="true"]) {'],
    },
    { file: "../src/components/shell/Composer.css", base: ".cv-think", hovers: [`.cv-think:hover${NOT_LOCKED} {`] },
    { file: "../src/components/shell/Composer.css", base: ".cv-send.ui-icon-button", hovers: [`.cv-send.ui-icon-button:hover${NOT_LOCKED} {`] },
    { file: "../src/styles.css", base: ".nerd-dropzone", hovers: [`.nerd-dropzone:hover${NOT_LOCKED},`] },
  ])("$file: $base[aria-disabled] looks disabled, keeps its focus ring at full strength and gets no hover", ({ file, base, hovers }) => {
    const css = nodeFs.readFileSync(new URL(file, import.meta.url), "utf8").replace(/\r\n/g, "\n");
    // Colours fade instead of the whole control: opacity would fade the focus ring it keeps too.
    const locked = ruleBody(css, `${base}[aria-disabled="true"]`);
    expect(locked).not.toMatch(/opacity/);
    expect(locked).toMatch(/(^|\s)(color|background|border-color): /);
    expect(locked).toMatch(/cursor: not-allowed/);
    for (const hover of hovers) expect(css).toContain(`\n${hover}`);
    // No hover or press look left that a locked control would still get.
    expect(css).not.toMatch(new RegExp(`\\n${escapeRegExp(base)}(--\\w+)?:(hover|active)(:not\\(:disabled\\))? [{,]`));
    // Forced colours drop the faded colours: the locked control is greyed out in system colours.
    expect(css).toMatch(
      new RegExp(`@media \\(forced-colors: active\\) \\{\\s*${escapeRegExp(base)}\\[aria-disabled="true"\\] \\{[^}]*GrayText`),
    );
  });
});
