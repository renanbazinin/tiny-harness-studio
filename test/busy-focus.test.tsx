/**
 * A button busy with the action it started keeps keyboard focus (spec §3.3: focus is never dropped
 * to the page). A disabled button loses focus to <body> (the focus fixup rule), so such a button is
 * aria-disabled instead: it looks disabled (the CSS checks at the end) and ignores presses, and when
 * the action ends focus moves on only if it went down with the button. Rendered with
 * react-dom/client into the fake DOM of test/helpers/fakeDom.ts:
 *
 * - paste dialogs (chat view: Attach; Nerd Mode's setup column: Add): focus stays on the button while
 *   the text saves; a failed save leaves the dialog open with focus there, to try again; a saved
 *   text closes the dialog and focus goes back to the button that opened it;
 * - file library: Delete while the file is deleted (Enter, Esc and Cancel do nothing meanwhile),
 *   then the row that took its place, or the row's trash button again after a failed delete; Load
 *   sample files while they load, then Done; focus the user moved on meanwhile stays where it is;
 * - empty chat (greeting and demo): Load sample files while they load, then the first suggestion
 *   (now about the sample files); a failed load leaves focus on the button;
 * - asked-first actions (ConfirmButton; here Settings → Data → Remove all downloaded models): the
 *   confirming button while the action runs (Cancel and Esc do nothing meanwhile: the question and
 *   the dialog around it stay), then the row's title (the trigger is disabled with nothing left to
 *   remove), unless the user moved focus on meanwhile;
 * - downloaded models (Remove asks first): the confirming Remove while the model is removed; when
 *   its row goes, focus that went down with it lands on the section's title, focus the user moved
 *   elsewhere stays there;
 * - messages (unchanged, kept as a guard): Retry in an error callout and Regenerate on an empty reply
 *   hand focus to the new reply, whose row replaces the one with the button.
 */
import { useState, type Dispatch, type JSX, type ReactNode, type SetStateAction } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { getWebLlmPreset } from "../src/adapters";
import { MessageItem } from "../src/components/message/MessageItem";
import { DownloadedModels } from "../src/components/model/DownloadedModels";
import { InlineConfirm } from "../src/components/model/InlineConfirm";
import { SettingsData } from "../src/components/settings/SettingsModal";
import { LibraryDialog } from "../src/components/shell/LibraryDialog";
import { isolate } from "../src/components/shell/logic";
import { PasteTextDialog } from "../src/components/shell/PasteTextDialog";
import type { PushToast } from "../src/components/shell/Toasts";
import { Sidebar } from "../src/components/Sidebar";
import { Dialog } from "../src/components/ui";
import type { DocumentMeta } from "../src/harness/types";
import type { CacheDeleteResult } from "../src/hooks/studioLogic";
import type { StudioState } from "../src/hooks/useStudioState";
import { createTranslator } from "../src/i18n";
import type { ChatUiMessage } from "../src/state/types";
import { ChatView } from "../src/views/ChatView";
import {
  active,
  all,
  buttonNamed,
  click,
  dispatch,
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
  unmount,
  useFakeDom,
} from "./helpers/fakeDom";
import {
  chatWithMessages,
  firstVisit,
  GEMMA_2B,
  MOCK_DOCUMENTS,
  mockFileFields,
  mockModelFields,
  mockStudioState,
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

useFakeDom();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type Waiting<R> = { resolve: (value: R) => void; reject: (error: unknown) => void };

type Pending<Args extends unknown[], R> = {
  fn: Mock<(...args: Args) => Promise<R>>;
  /** Settles the oldest waiting call (inside act). */
  resolve: (value: R) => Promise<void>;
  reject: (error?: unknown) => Promise<void>;
};

/** A mock whose calls wait until the test settles them, oldest first (a save that takes a while). */
function pendingCalls<Args extends unknown[], R = void>(): Pending<Args, R> {
  const waiting: Array<Waiting<R>> = [];
  const fn = vi.fn(
    (..._args: Args) =>
      new Promise<R>((resolve, reject) => {
        waiting.push({ resolve, reject });
      }),
  );
  const next = (): Waiting<R> => {
    const call = waiting.shift();
    if (!call) throw new Error("no call is waiting");
    return call;
  };
  return {
    fn,
    resolve: (value) => inAct(() => next().resolve(value)),
    reject: (error = new Error("The browser storage is full")) => inAct(() => next().reject(error)),
  };
}

const setValue = Object.getOwnPropertyDescriptor(FakeElement.prototype, "value")?.set;

/**
 * Types `text` into a text field as a user would. react-dom found no DOM when it was imported, so it
 * notices a new value of the focused field on its next key event (its old-IE fallback); the value is
 * set past the property React tracks, as typing does.
 */
async function typeInto(field: FakeElement, text: string): Promise<void> {
  if (!setValue) throw new Error("fakeDom: no value setter");
  await inAct(() => {
    if (field.ownerDocument.activeElement !== field) field.focus();
    setValue.call(field, text);
    dispatch(field, "keydown", { key: "Unidentified" });
    dispatch(field, "keyup", { key: "Unidentified" });
  });
}

/** Elements matching `selector`, in document order. */
function queryAll(selector: string): FakeElement[] {
  return all().filter((element) => element.matches(selector));
}

/** `button` looks disabled while busy (aria-disabled, aria-busy), never with `disabled`, which would drop focus. */
function expectBusy(button: FakeElement, busy = true): void {
  expect(button.getAttribute("aria-disabled")).toBe(busy ? "true" : null);
  expect(button.getAttribute("aria-busy")).toBe(busy ? "true" : null);
  expect(button.hasAttribute("disabled")).toBe(false);
}

const dialogOpen = (): boolean => queryAll('[role="dialog"]').length > 0;
const PASTED_NAME = /^pasted-text-\d{8}-\d{4}\.txt$/;
const SAMPLES: readonly DocumentMeta[] = [MOCK_DOCUMENTS.outageLog, MOCK_DOCUMENTS.salesCsv, MOCK_DOCUMENTS.handbook, MOCK_DOCUMENTS.tinyNote];
const SAMPLE_IDS = SAMPLES.map((doc) => doc.id);

// A studio whose state the test (or its handlers) can change, as the hook does.
let setLiveStudio: Dispatch<SetStateAction<StudioState>> = () => undefined;

function Live({ initial, render }: { initial: StudioState; render: (studio: StudioState) => ReactNode }): JSX.Element {
  const [studio, set] = useState(initial);
  setLiveStudio = set;
  return <>{render(studio)}</>;
}

function patch(update: (prev: StudioState) => Partial<StudioState>): void {
  setLiveStudio((prev) => ({ ...prev, ...update(prev) }));
}

// ---------------------------------------------------------------------------
// Paste dialogs
// ---------------------------------------------------------------------------

describe("chat view's paste dialog: Attach", () => {
  function Host({ onSubmit }: { onSubmit: (name: string, text: string) => Promise<void> }): JSX.Element {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Paste text
        </button>
        {open ? <PasteTextDialog onClose={() => setOpen(false)} onSubmit={onSubmit} /> : null}
      </>
    );
  }

  it("keeps focus on Attach while the text saves and after a failed save (the dialog stays open)", async () => {
    const save = pendingCalls<[string, string]>();
    await mount(<Host onSubmit={save.fn} />);
    const opener = buttonNamed("Paste text");
    await click(opener);
    const textBox = query("textarea.cv-paste__text");
    expectFocusOn(textBox);
    await typeInto(textBox, "Disk full on db-2 at 03:12");

    const attach = buttonNamed(t("composer.paste.submit"));
    await click(attach);
    expect(save.fn).toHaveBeenCalledTimes(1);
    expect(save.fn.mock.calls[0]?.[0]).toMatch(PASTED_NAME);
    expect(save.fn.mock.calls[0]?.[1]).toBe("Disk full on db-2 at 03:12");
    expectBusy(attach);
    expectFocusOn(attach);
    // Pressed again while it saves: nothing happens.
    await pressKey(null, "Enter");
    expect(save.fn).toHaveBeenCalledTimes(1);

    await save.reject();
    expect(dialogOpen()).toBe(true);
    expect(attach.isConnected).toBe(true);
    expectBusy(attach, false);
    expectFocusOn(attach);
    expect(textBox.value).toBe("Disk full on db-2 at 03:12");

    // Try again: saved, the dialog closes and focus goes back to the button that opened it.
    await pressKey(null, "Enter");
    expect(save.fn).toHaveBeenCalledTimes(2);
    expectBusy(attach);
    expectFocusOn(attach);
    await save.resolve();
    expect(dialogOpen()).toBe(false);
    expectFocusOn(opener);
  });
});

describe("Nerd Mode's paste dialog: Add", () => {
  it("keeps focus on Add while the text saves and after a failed save (the dialog stays open)", async () => {
    const save = pendingCalls<[string, string], string>();
    const toast = vi.fn<PushToast>();
    await mount(<Sidebar studio={mockStudioState({ handlePasteDocument: save.fn })} onToast={toast} />);
    const opener = buttonNamed(t("nerd.files.paste"));
    await click(opener);
    expect(dialogOpen()).toBe(true);
    const add = buttonNamed(t("nerd.files.pasteAdd"));
    // Disabled for another reason until there is text (focus is never on it then).
    expect(add.hasAttribute("disabled")).toBe(true);
    const textBox = query('[role="dialog"] textarea');
    await typeInto(textBox, "Disk full on db-2 at 03:12");
    expect(add.hasAttribute("disabled")).toBe(false);

    await click(add);
    expect(save.fn).toHaveBeenCalledTimes(1);
    expect(save.fn.mock.calls[0]?.[0]).toMatch(PASTED_NAME);
    expect(save.fn.mock.calls[0]?.[1]).toBe("Disk full on db-2 at 03:12");
    expectBusy(add);
    expectFocusOn(add);
    await pressKey(null, "Enter");
    expect(save.fn).toHaveBeenCalledTimes(1);

    await save.reject();
    expect(toast).toHaveBeenCalledWith("error", "chat.toast.pasteFailed");
    expect(dialogOpen()).toBe(true);
    expectBusy(add, false);
    expectFocusOn(add);
    expect(textBox.value).toBe("Disk full on db-2 at 03:12");

    await pressKey(null, "Enter");
    expect(save.fn).toHaveBeenCalledTimes(2);
    expectFocusOn(add);
    await save.resolve("doc-pasted");
    expect(dialogOpen()).toBe(false);
    expectFocusOn(opener);
  });
});

// ---------------------------------------------------------------------------
// File library
// ---------------------------------------------------------------------------

describe("file library", () => {
  const { outageLog, salesCsv, handbook } = MOCK_DOCUMENTS;

  type Library = { remove: Pending<[string], void>; load: Pending<[], void>; toast: Mock<PushToast>; close: Mock<() => void> };

  /** The dialog over `documents`; deleting and loading the samples wait for the test, as in the chat view. */
  async function mountLibrary(documents: readonly DocumentMeta[]): Promise<Library> {
    const remove = pendingCalls<[string]>();
    const load = pendingCalls<[]>();
    const toast = vi.fn<PushToast>();
    const close = vi.fn<() => void>();
    function Host(): JSX.Element {
      const [docs, setDocs] = useState<readonly DocumentMeta[]>(documents);
      const [attached, setAttached] = useState<readonly string[]>([]);
      const [samplesBusy, setSamplesBusy] = useState(false);
      return (
        <LibraryDialog
          onClose={close}
          documents={docs}
          attachedIds={attached}
          onAttach={(id) => setAttached((prev) => [...prev, id])}
          onDetach={(id) => setAttached((prev) => prev.filter((x) => x !== id))}
          onDelete={async (id) => {
            await remove.fn(id);
            setDocs((prev) => prev.filter((doc) => doc.id !== id));
          }}
          onUpload={() => undefined}
          onLoadSamples={() => {
            setSamplesBusy(true);
            load
              .fn()
              .then(() => {
                setDocs(SAMPLES);
                setAttached(SAMPLE_IDS);
              })
              .catch(() => toast("error", "chat.toast.samplesFailed"))
              .finally(() => setSamplesBusy(false));
          }}
          samplesBusy={samplesBusy}
          onToast={toast}
        />
      );
    }
    await mount(<Host />);
    return { remove, load, toast, close };
  }

  const rows = (): FakeElement[] => queryAll("li[data-lib-row]");
  function inRow(name: string, selector: string): FakeElement {
    const row = rows().find((r) => r.querySelector(".cv-lib__name")?.textContent === name);
    const found = row?.querySelector(selector);
    if (!found) throw new Error(`no ${selector} in the row of ${name}`);
    return found;
  }
  const trash = (name: string): FakeElement => buttonNamed(t("sidebar.library.delete", { name: isolate(name) }));
  const confirmDelete = (name: string): FakeElement => inRow(name, ".cv-lib__confirm .cv-btn--danger");
  const confirmCancel = (name: string): FakeElement => inRow(name, ".cv-lib__confirm .cv-btn--ghost");
  const samplesButton = (): FakeElement => buttonNamed(t("chat.loadSamples"));

  it("keeps focus on Delete while the file is deleted, then hands it to the row that took its place", async () => {
    const library = await mountLibrary([outageLog, salesCsv, handbook]);
    await click(trash(outageLog.name));
    expectFocusOn(confirmCancel(outageLog.name));
    const del = confirmDelete(outageLog.name);
    await click(del);
    expect(library.remove.fn).toHaveBeenCalledTimes(1);
    expect(library.remove.fn).toHaveBeenCalledWith(outageLog.id);
    expectBusy(del);
    expectFocusOn(del);
    expect(confirmCancel(outageLog.name).getAttribute("aria-disabled")).toBe("true");

    // Nothing to press or cancel meanwhile: Enter, Esc and Cancel do nothing, the dialog stays open.
    await pressKey(null, "Enter");
    await pressKey(null, "Escape");
    expect(library.remove.fn).toHaveBeenCalledTimes(1);
    expect(library.close).not.toHaveBeenCalled();
    expectFocusOn(del);
    await click(confirmCancel(outageLog.name));
    expect(queryAll(".cv-lib__confirm")).toHaveLength(1);

    await library.remove.resolve();
    expect(rows()).toHaveLength(2);
    expectFocusOn(inRow(salesCsv.name, "[data-lib-primary]"));
  });

  it("gives focus back to the row's trash button when the delete fails (the file stays)", async () => {
    const library = await mountLibrary([outageLog, salesCsv]);
    await click(trash(outageLog.name));
    await click(confirmDelete(outageLog.name));
    await library.remove.reject();
    expect(library.toast).toHaveBeenCalledWith("error", "chat.toast.deleteFailed");
    expect(queryAll(".cv-lib__confirm")).toHaveLength(0);
    expect(rows()).toHaveLength(2);
    expectFocusOn(trash(outageLog.name));
  });

  it("leaves focus where the user moved it while a file was deleted (deleted or not)", async () => {
    const library = await mountLibrary([outageLog, salesCsv, handbook]);
    const done = buttonNamed(t("common.done"));
    await click(trash(outageLog.name));
    await click(confirmDelete(outageLog.name));
    await focus(done);
    await library.remove.resolve();
    expect(rows()).toHaveLength(2);
    expectFocusOn(done);

    await click(trash(salesCsv.name));
    await click(confirmDelete(salesCsv.name));
    await focus(done);
    await library.remove.reject();
    expect(queryAll(".cv-lib__confirm")).toHaveLength(0);
    expectFocusOn(done);
  });

  it("keeps focus on Load sample files while they load, then hands it to Done", async () => {
    const library = await mountLibrary([]);
    const samples = samplesButton();
    await click(samples);
    expect(library.load.fn).toHaveBeenCalledTimes(1);
    expectBusy(samples);
    expectFocusOn(samples);
    await pressKey(null, "Enter");
    expect(library.load.fn).toHaveBeenCalledTimes(1);

    await library.load.resolve();
    expect(hasButton(t("chat.loadSamples"))).toBe(false);
    expect(rows()).toHaveLength(4);
    expectFocusOn(buttonNamed(t("common.done")));
  });

  it("leaves focus on Load sample files when loading fails, ready to try again", async () => {
    const library = await mountLibrary([]);
    const samples = samplesButton();
    await click(samples);
    await library.load.reject();
    expect(library.toast).toHaveBeenCalledWith("error", "chat.toast.samplesFailed");
    expectBusy(samples, false);
    expectFocusOn(samples);

    await pressKey(null, "Enter");
    expect(library.load.fn).toHaveBeenCalledTimes(2);
    await library.load.resolve();
    expectFocusOn(buttonNamed(t("common.done")));
  });

  it("leaves focus where the user moved it while the samples loaded", async () => {
    const library = await mountLibrary([]);
    await click(samplesButton());
    const upload = buttonNamed(t("composer.attach.upload"));
    await focus(upload);
    await library.load.resolve();
    expect(hasButton(t("chat.loadSamples"))).toBe(false);
    expectFocusOn(upload);
  });
});

// ---------------------------------------------------------------------------
// Empty chat: Load sample files
// ---------------------------------------------------------------------------

describe("empty chat: Load sample files", () => {
  const demoEmpty = mockStudioState(mockModelFields({ backendTab: "demo" }));

  /** The chat view over `state`; loading the samples waits for the test, then attaches them as the hook does. */
  async function mountChat(state: StudioState): Promise<Pending<[], void>> {
    const load = pendingCalls<[]>();
    const studio: StudioState = {
      ...state,
      handleLoadSamples: async () => {
        await load.fn();
        patch(() => mockFileFields(SAMPLES, SAMPLE_IDS, { draft: true }));
        return [...SAMPLE_IDS];
      },
    };
    await mount(<Live initial={studio} render={(live) => <ChatView studio={live} />} />);
    return load;
  }

  const samplesButtons = (): FakeElement[] => queryAll(".cv-empty__link").filter((e) => e.textContent.trim() === t("chat.loadSamples"));
  function samplesButton(): FakeElement {
    const [found] = samplesButtons();
    if (!found) throw new Error("no Load sample files button");
    return found;
  }

  describe.each([
    ["greeting", readyEmpty],
    ["demo", demoEmpty],
  ])("%s", (_name, state) => {
    it("keeps focus on the button while the files load, then moves it to the first suggestion", async () => {
      const load = await mountChat(state);
      const button = samplesButton();
      await click(button);
      expect(load.fn).toHaveBeenCalledTimes(1);
      expectBusy(button);
      expectFocusOn(button);
      await pressKey(null, "Enter");
      expect(load.fn).toHaveBeenCalledTimes(1);

      await load.resolve();
      expect(samplesButtons()).toHaveLength(0);
      expect(active().matches(".cv-chip-btn")).toBe(true);
      expect(active().textContent).toBe(t("chat.suggest.sample.outage"));
    });

    it("lets the browser scroll the suggestion it moves focus to into view (it is above the button, maybe off screen)", async () => {
      const load = await mountChat(state);
      await click(samplesButton());
      const focusCalls = vi.spyOn(FakeElement.prototype, "focus");
      await load.resolve();
      const chip = active();
      expect(chip.matches(".cv-chip-btn")).toBe(true);
      const onChip = focusCalls.mock.contexts.flatMap((element, index) => (element === chip ? [focusCalls.mock.calls[index]] : []));
      expect(onChip).toHaveLength(1);
      expect(onChip[0]?.[0]?.preventScroll).not.toBe(true);
    });

    it("leaves focus on the button when loading fails, ready to try again", async () => {
      const load = await mountChat(state);
      const button = samplesButton();
      await click(button);
      await load.reject();
      expect(queryAll(".cv-toast__message").map((e) => e.textContent)).toContain(t("chat.toast.samplesFailed"));
      expectBusy(button, false);
      expectFocusOn(button);

      await pressKey(null, "Enter");
      expect(load.fn).toHaveBeenCalledTimes(2);
      await load.resolve();
      expect(active().matches(".cv-chip-btn")).toBe(true);
    });

    it("leaves focus where the user moved it while the files loaded", async () => {
      const load = await mountChat(state);
      await click(samplesButton());
      const textBox = query("textarea.cv-composer__input");
      await focus(textBox);
      await load.resolve();
      expect(samplesButtons()).toHaveLength(0);
      expectFocusOn(textBox);
    });
  });
});

// ---------------------------------------------------------------------------
// Asked-first actions (ConfirmButton)
// ---------------------------------------------------------------------------

describe("Settings → Data: Remove all downloaded models", () => {
  /**
   * The section over `returnVisit` (Gemma downloaded), in a dialog when `onClose` is given (as in
   * Settings); removing waits for the test, then empties the cache.
   */
  async function mountData(onClose?: () => void): Promise<Pending<[], CacheDeleteResult>> {
    const remove = pendingCalls<[], CacheDeleteResult>();
    function Host(): JSX.Element {
      const [studio, setStudio] = useState(returnVisit);
      const live: StudioState = {
        ...studio,
        deleteAllCachedModels: async () => {
          const result = await remove.fn();
          setStudio((prev) => ({ ...prev, cachedModels: firstVisit.cachedModels }));
          return result;
        },
      };
      const data = <SettingsData studio={live} />;
      return onClose ? (
        <Dialog open onClose={onClose} title="Settings">
          {data}
        </Dialog>
      ) : (
        data
      );
    }
    await mount(<Host />);
    return remove;
  }

  it("Cancel and Esc do nothing while the models are removed: the question stays open, and so does the dialog around it", async () => {
    const close = vi.fn<() => void>();
    const remove = await mountData(close);
    await click(buttonNamed(t("common.remove")));
    const confirm = buttonNamed(t("settings.data.removeModelsAction"));
    const cancel = buttonNamed(t("common.cancel"));
    await click(confirm);
    expectBusy(confirm);
    // Nothing to call back: Cancel looks disabled (and keeps focus), Esc stays in the question.
    expect(cancel.getAttribute("aria-disabled")).toBe("true");
    expect(cancel.hasAttribute("disabled")).toBe(false);
    await pressKey(null, "Escape");
    expectFocusOn(confirm);
    await click(cancel);
    await pressKey(null, "Enter");
    await pressKey(null, " ");
    await pressKey(null, "Escape");
    expectFocusOn(cancel);
    expect(hasButton(t("settings.data.removeModelsAction"))).toBe(true);
    expect(close).not.toHaveBeenCalled();
    expect(remove.fn).toHaveBeenCalledTimes(1);

    // Done: the question closes with focus on its Cancel, which lands on the row's title.
    await remove.resolve({ ok: true });
    expect(hasButton(t("settings.data.removeModelsAction"))).toBe(false);
    expect(active().localName).toBe("h3");
    expect(active().textContent).toBe(t("settings.data.removeModels"));
    expect(close).not.toHaveBeenCalled();
  });

  it("keeps focus on the confirming button while the models are removed, then moves it to the row's title", async () => {
    const remove = await mountData();
    await click(buttonNamed(t("common.remove")));
    const confirm = buttonNamed(t("settings.data.removeModelsAction"));
    await click(confirm);
    expect(remove.fn).toHaveBeenCalledTimes(1);
    expectBusy(confirm);
    expectFocusOn(confirm);
    await pressKey(null, "Enter");
    expect(remove.fn).toHaveBeenCalledTimes(1);

    await remove.resolve({ ok: true });
    expect(hasButton(t("settings.data.removeModelsAction"))).toBe(false);
    // Nothing left to remove: the trigger is disabled, so the row's title takes focus.
    expect(buttonNamed(t("common.remove")).hasAttribute("disabled")).toBe(true);
    expect(active().localName).toBe("h3");
    expect(active().textContent).toBe(t("settings.data.removeModels"));
  });

  it("leaves focus where the user moved it while the models were removed", async () => {
    const remove = await mountData();
    await click(buttonNamed(t("common.remove")));
    await click(buttonNamed(t("settings.data.removeModelsAction")));
    const deleteChats = buttonNamed(t("common.delete"));
    await focus(deleteChats);
    await remove.resolve({ ok: true });
    expect(hasButton(t("settings.data.removeModelsAction"))).toBe(false);
    expectFocusOn(deleteChats);
  });
});

describe("the inline question (InlineConfirm) while the confirmed action runs", () => {
  it("ignores Cancel, Esc and the confirming button until the action is done; Esc never reaches what surrounds it", async () => {
    const onConfirm = vi.fn<() => void>();
    const onCancel = vi.fn<() => void>();
    const outerKeys = vi.fn<(key: string) => void>();
    const render = (busy: boolean): JSX.Element => (
      <div onKeyDown={(event) => outerKeys(event.key)}>
        <InlineConfirm message="Remove Gemma 2 2B?" confirmLabel={t("common.remove")} busy={busy} onConfirm={onConfirm} onCancel={onCancel} />
      </div>
    );
    await mount(render(true));
    const confirm = buttonNamed(t("common.remove"));
    const cancel = buttonNamed(t("common.cancel"));
    // Cancel takes focus as the question opens.
    expectFocusOn(cancel);
    expectBusy(confirm);
    expect(cancel.getAttribute("aria-disabled")).toBe("true");
    expect(cancel.hasAttribute("aria-busy")).toBe(false);
    expect(cancel.hasAttribute("disabled")).toBe(false);

    await click(cancel);
    await pressKey(null, "Enter");
    await pressKey(null, " ");
    await pressKey(null, "Escape");
    await click(confirm);
    await pressKey(null, "Enter");
    await pressKey(null, "Escape");
    expect(onCancel).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
    expectFocusOn(confirm);
    // Swallowed: a dialog around the question does not close under the running action.
    expect(outerKeys).not.toHaveBeenCalledWith("Escape");

    // Not busy (as before the press): Esc and Cancel cancel, the confirming button confirms.
    await rerender(render(false));
    expect(cancel.hasAttribute("aria-disabled")).toBe(false);
    expectBusy(confirm, false);
    await pressKey(null, "Escape");
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(outerKeys).not.toHaveBeenCalledWith("Escape");
    await click(cancel);
    expect(onCancel).toHaveBeenCalledTimes(2);
    await click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// Downloaded models (the model picker, Settings → Models)
// ---------------------------------------------------------------------------

describe("downloaded models: Remove", () => {
  const gemma = getWebLlmPreset(GEMMA_2B)?.shortName ?? GEMMA_2B;
  const qwen = getWebLlmPreset(QWEN_2B)?.shortName ?? QWEN_2B;
  /** Gemma 2 2B and Qwen 3.5 2B downloaded, neither loading nor loaded. */
  const twoDownloaded: StudioState = { ...returnVisit, cachedModels: chatWithMessages.cachedModels };

  type Models = {
    remove: Pending<[string], CacheDeleteResult>;
    close: Mock<() => void>;
    /** The hook's state changes from elsewhere (another tab removed a model, a load started). */
    update: (change: (prev: StudioState) => Partial<StudioState>) => Promise<void>;
  };

  const withoutModel = (prev: StudioState, presetId: string): Partial<StudioState> => ({
    cachedModels: { ...prev.cachedModels, [presetId]: { cached: false } },
  });

  /** The section in a dialog, as in the picker; a removal waits for the test, then refreshes the list as the hook does. */
  async function mountModels(initial: StudioState): Promise<Models> {
    const remove = pendingCalls<[string], CacheDeleteResult>();
    const close = vi.fn<() => void>();
    let setStudio: Dispatch<SetStateAction<StudioState>> = () => undefined;
    function Host(): JSX.Element {
      const [studio, set] = useState(initial);
      setStudio = set;
      const live: StudioState = {
        ...studio,
        deleteCachedModel: async (presetId) => {
          const result = await remove.fn(presetId);
          if (result.ok) set((prev) => ({ ...prev, ...withoutModel(prev, presetId) }));
          return result;
        },
      };
      return (
        <Dialog open onClose={close} title="Models">
          <DownloadedModels studio={live} />
        </Dialog>
      );
    }
    await mount(<Host />);
    return { remove, close, update: (change) => inAct(() => setStudio((prev) => ({ ...prev, ...change(prev) }))) };
  }

  const removeLabel = (name: string): string => t("model.downloaded.remove", { model: isolate(name) });
  const trash = (name: string): FakeElement => buttonNamed(removeLabel(name));
  const confirmRemove = (): FakeElement => query(".ml-downloads__confirm .ml-btn--danger");
  const title = (): FakeElement => query(".ml-downloads .ml-section-title");

  it("keeps focus on the confirming Remove while the model is removed; when its row goes, focus lands on the section's title", async () => {
    const models = await mountModels(twoDownloaded);
    await click(trash(gemma));
    const confirm = confirmRemove();
    await click(confirm);
    expect(models.remove.fn).toHaveBeenCalledWith(GEMMA_2B);
    expectBusy(confirm);
    expectFocusOn(confirm);
    await pressKey(null, "Escape");
    expectFocusOn(confirm);
    expect(models.close).not.toHaveBeenCalled();

    await models.remove.resolve({ ok: true });
    expect(hasButton(removeLabel(gemma))).toBe(false);
    expect(hasButton(removeLabel(qwen))).toBe(true);
    expectFocusOn(title());
    expect(query(".ml-downloads [role='status']").textContent).toBe(t("model.downloaded.removed", { model: isolate(gemma) }));
  });

  it("leaves focus where the user moved it while the model was removed", async () => {
    const models = await mountModels(twoDownloaded);
    await click(trash(gemma));
    await click(confirmRemove());
    const other = trash(qwen);
    await focus(other);
    await models.remove.resolve({ ok: true });
    expect(hasButton(removeLabel(gemma))).toBe(false);
    expectFocusOn(other);
  });

  it("a refused removal (the model started loading meanwhile): Remove is disabled now, so focus lands on the title", async () => {
    const models = await mountModels(twoDownloaded);
    await click(trash(gemma));
    await click(confirmRemove());
    await models.update(() => ({ loadingPresetId: GEMMA_2B }));
    await models.remove.resolve({ ok: false, reason: "in-use", presetId: GEMMA_2B });
    expect(trash(gemma).hasAttribute("disabled")).toBe(true);
    expectFocusOn(title());
  });

  it("a row that goes while it has focus (the model removed elsewhere) hands focus to the title; one that did not have it leaves focus alone", async () => {
    const models = await mountModels(twoDownloaded);
    const gemmaTrash = trash(gemma);
    await focus(gemmaTrash);
    await models.update((prev) => withoutModel(prev, GEMMA_2B));
    expect(gemmaTrash.isConnected).toBe(false);
    expectFocusOn(title());

    const qwenTrash = trash(qwen);
    await focus(qwenTrash);
    await models.update(() => ({ storageEstimate: null }));
    expectFocusOn(qwenTrash);
    // Nothing has focus (the user clicked the dialog's text): a later update leaves it so.
    await inAct(() => qwenTrash.blur());
    await models.update(() => ({ storageEstimate: twoDownloaded.storageEstimate }));
    expectFocusLost();
    // The last row goes while focus is elsewhere in the dialog: it stays there.
    const closeButton = buttonNamed(t("common.close"));
    await focus(closeButton);
    await models.update((prev) => withoutModel(prev, QWEN_2B));
    expect(query(".ml-downloads .ml-muted").textContent).toBe(t("model.downloaded.empty"));
    expectFocusOn(closeButton);
  });
});

// ---------------------------------------------------------------------------
// Messages (guard): the new reply takes focus from the button that started it
// ---------------------------------------------------------------------------

describe("messages: Retry and Regenerate in the reply", () => {
  // The new reply's waiting indicator ticks with the global setInterval: keep it still (outside act).
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  });
  afterEach(async () => {
    await unmount();
    vi.useRealTimers();
  });

  const question: ChatUiMessage = { id: "u1", role: "user", text: "How many outages were there?" };
  const newReply: ChatUiMessage = { id: "a2", role: "assistant", text: "", streaming: true };
  let setThread: Dispatch<SetStateAction<ChatUiMessage[]>> = () => undefined;

  /** A chat whose Regenerate / Retry starts a new reply (`a2`) in place of the last one, as the hook does. */
  function Thread({ reply }: { reply: ChatUiMessage }): JSX.Element {
    const [messages, set] = useState<ChatUiMessage[]>([question, reply]);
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
          />
        ))}
      </>
    );
  }

  it.each([
    ["Retry in the error callout", { id: "a1", role: "assistant", text: "", errorCode: "unreachable" } satisfies ChatUiMessage, "common.retry"],
    ["Regenerate on an empty reply", { id: "a1", role: "assistant", text: "" } satisfies ChatUiMessage, "common.regenerate"],
  ] as const)("%s", async (_name, reply, label) => {
    await mount(<Thread reply={reply} />);
    await click(buttonNamed(t(label)));
    expect(queryAll('article[data-message-id="a1"]')).toHaveLength(0);
    expectFocusOn(query('article[data-message-id="a2"]'));
    // End the reply (its delayed "started" announcement is a real 300 ms timer).
    await inAct(() => setThread((prev) => prev.map((m) => (m.streaming ? { ...m, text: "Two.", streaming: false } : m))));
  });
});

// ---------------------------------------------------------------------------
// Styles: a busy (aria-disabled) button looks like a disabled one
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

describe("busy button styles", () => {
  it.each([
    ["../src/components/shell/shell.css", ".cv-btn", [".cv-btn", ".cv-btn--primary", ".cv-btn--ghost", ".cv-btn--danger"]],
    ["../src/components/shell/EmptyState.css", ".cv-empty__link", [".cv-empty__link"]],
    ["../src/styles.css", ".btn", [".btn", ".btn-primary", ".btn-ghost", ".btn-danger"]],
    ["../src/components/model/model.css", ".ml-btn", [".ml-btn", ".ml-btn--primary", ".ml-btn--ghost", ".ml-btn--danger"]],
  ])("%s: %s[aria-disabled] looks disabled, keeps its focus ring at full strength and gets no hover", (path, base, variants) => {
    const css = nodeFs.readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
    // A disabled button (no focus to keep) still fades as a whole.
    expect(ruleBody(css, `${base}:disabled`)).toMatch(/opacity: 0\.\d/);
    for (const selector of variants) {
      // A busy button fades its colours (each variant its own) instead: opacity would fade the focus
      // ring it keeps too.
      const busy = ruleBody(css, `${selector}[aria-disabled="true"]`);
      expect(busy).not.toMatch(/opacity: 0/);
      expect(busy).toMatch(/(color|background): /);
      expect(css).toContain(`\n${selector}:hover:not(:disabled, [aria-disabled="true"]) {`);
      expect(css).not.toContain(`\n${selector}:hover:not(:disabled) {`);
    }
    expect(ruleBody(css, `${base}[aria-disabled="true"]`)).toMatch(/cursor: (not-allowed|progress)/);
    // Forced colours drop the faded colours: the busy button is greyed out in system colours.
    expect(css).toMatch(
      new RegExp(`@media \\(forced-colors: active\\) \\{\\s*${escapeRegExp(base)}\\[aria-disabled="true"\\] \\{[^}]*GrayText`),
    );
  });
});
