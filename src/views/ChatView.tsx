/**
 * The chat screen (uiMode "minimal"; user-facing name "Chat").
 *
 * Layout: conversation sidebar (a 264px column on wide screens, an overlay drawer below 900px) ·
 * header (☰ · model pill · New chat) · message list or empty state (launcher hero | greeting |
 * demo intro, each with the instant reports of the chat's logs and CSVs) · model bar (non-empty chat
 * without a ready model) · composer · toasts.
 * Owns the shell's local UI state: drawer, library and paste dialogs, citation preview, toasts.
 * Provides `useAskQuestion()` (./askQuestion.ts) to everything inside it: a question sent with an
 * optional recipe pin, as the greeting's chips send theirs.
 *
 * Keyboard: one global listener. Esc stops a reply in this chat only when nothing else
 * handled it, no `[aria-modal="true"]` is open and focus is in the chat column (or on body).
 * Shift+Esc focuses the composer; Ctrl/Cmd+Shift+O starts a new chat. The first Tab stop is a
 * "Skip to message box" link (visible while focused) that also shows the Shift+Esc shortcut.
 */
import { ArrowDown } from "lucide-react";
import type { DocumentMeta } from "keyhole-harness";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FocusEvent, type JSX } from "react";
import { getWebLlmPreset, isThinkingModelId } from "../adapters";
import { LinePreviewModal } from "../components/LinePreviewModal";
import type { CitationJumpTarget } from "../components/markdown/Markdown";
import { ModelBar } from "../components/model/ModelBar";
import { focusIsLost } from "../components/model/modelHooks";
import { ModelPickerModal } from "../components/model/ModelPickerModal";
import { SettingsModal } from "../components/settings/SettingsModal";
import { AppUpdateBanner } from "../components/shell/AppUpdateBanner";
import { Composer } from "../components/shell/Composer";
import { ConversationSidebar, SidebarDrawer } from "../components/shell/ConversationSidebar";
import { DropOverlay, useFileDrop, usePreventFileNavigation } from "../components/shell/DropZone";
import { DemoIntro, EmptyScroller, Greeting, LauncherHero, type ChipView } from "../components/shell/EmptyState";
import { FileReportList, focusReportControl, useReportListMemory } from "../components/shell/FileReportCard";
import { findingQuestion } from "../components/shell/fileReportAsk";
import { Header } from "../components/shell/Header";
import { LibraryDialog } from "../components/shell/LibraryDialog";
import {
  chatKeyOf,
  chipPrompt,
  demoRealModel,
  demoSuggestions,
  hasAllSamples,
  runPlace,
  showHeaderNewChat,
  sidebarVisible,
  suggestionChips,
  uploadToast,
  type SuggestionChip,
} from "../components/shell/logic";
import { MessageList, type MessageListHandle } from "../components/shell/MessageList";
import { PasteTextDialog } from "../components/shell/PasteTextDialog";
import { useRunChangeFocus } from "../components/shell/runChangeFocus";
import { useStudioToastViews } from "../components/shell/studioToasts";
import { Toasts, useLocalToasts } from "../components/shell/Toasts";
import { useFileReports } from "../components/shell/useFileReports";
import { getTabbable } from "../components/ui";
import { cx, useIsoLayoutEffect } from "../components/ui/utils";
import type { StudioState } from "../hooks/useStudioState";
import type { Finding } from "../state/fileReport";
import { useI18n } from "../i18n";
import { isModalOpen } from "../lib/modal";
import { useMediaQuery, usePointerCoarse } from "../lib/useMediaQuery";
import { AskQuestionContext, type AskQuestion } from "./askQuestion";
import "../components/shell/shell.css";
import "../components/shell/ChatLayout.css";

export type ChatViewProps = { studio: StudioState };

/** Below this width the sidebar becomes an overlay drawer. */
const NARROW_QUERY = "(max-width: 899.98px)";

/** No files to report on (a chat with messages shows no reports). */
const NO_DOCUMENTS: readonly DocumentMeta[] = [];

export function ChatView({ studio }: ChatViewProps): JSX.Element {
  const { t, dir, locale } = useI18n();
  const narrow = useMediaQuery(NARROW_QUERY);
  const coarse = usePointerCoarse();
  const sidebarId = useId();
  const composerId = useId();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [userOpenedSidebar, setUserOpenedSidebar] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [previewTarget, setPreviewTarget] = useState<CitationJumpTarget | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [samplesBusy, setSamplesBusy] = useState(false);
  const [localToasts, pushToast, dismissLocalToast] = useLocalToasts();
  // Toasts: the hook's (translated by code) and the shell's own; shared with Nerd Mode.
  const toastItems = useStudioToastViews(studio, localToasts, dismissLocalToast);

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const heroRef = useRef<HTMLDivElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const listRef = useRef<MessageListHandle | null>(null);

  // Handlers from the hook are stable: safe in memoised children and effect deps.
  const {
    selectConversation,
    newConversation,
    renameConversation,
    deleteConversation,
    downloadConversation,
    setSettingsOpen,
    setUiMode,
    setSidebarOpen,
    openModelPicker,
    closeModelPicker,
    addFiles,
    handleLoadSamples,
    handlePasteDocument,
    handleSend,
    handleStop,
    setInputText,
    switchToWebGpu,
  } = studio;

  const chatKey = chatKeyOf(studio.activeConversationId);
  const empty = studio.messages.length === 0;
  const place = runPlace(studio.isRunning, studio.runningConversationId, studio.activeConversationId);
  const conversationCount = studio.conversationSummaries.length;
  const sidebarShown = sidebarVisible({
    narrow,
    sidebarOpen: studio.sidebarOpen,
    drawerOpen,
    conversationCount,
    userOpened: userOpenedSidebar,
  });
  const columnShown = !narrow && sidebarShown;

  // Instant reports of the chat's logs and CSVs, shown (and computed) only while the chat is empty.
  // A finding opens the line preview, as a citation does. The launcher, the greeting and the demo
  // each place the card list: the memory keeps which cards are open and where focus was when one
  // gives way to another (the model became ready), and the finding that opened the preview.
  const fileReports = useFileReports(empty ? studio.chatDocuments : NO_DOCUMENTS, studio.storedDocsMap);
  const reportMemory = useReportListMemory();

  usePreventFileNavigation();

  // The drawer only exists on narrow screens.
  useEffect(() => {
    if (!narrow) setDrawerOpen(false);
  }, [narrow]);

  // Once the column has been shown it stays for the session (until ☰ hides it): deleting the last
  // chat must not pull the column, and the focus inside it, out from under the user.
  useEffect(() => {
    if (columnShown) setUserOpenedSidebar(true);
  }, [columnShown]);

  const focusComposer = useCallback(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  const toggleSidebar = useCallback(() => {
    if (narrow) {
      setDrawerOpen((open) => !open);
      return;
    }
    if (sidebarShown) {
      setSidebarOpen(false);
      setUserOpenedSidebar(false);
    } else {
      setSidebarOpen(true);
      setUserOpenedSidebar(true);
    }
  }, [narrow, sidebarShown, setSidebarOpen]);

  const newChat = useCallback(() => {
    newConversation();
    setDrawerOpen(false);
    // Touch screens: do not pop the keyboard up.
    if (!coarse && typeof window !== "undefined") window.requestAnimationFrame(() => focusComposer());
  }, [newConversation, coarse, focusComposer]);

  const onSelectChat = useCallback(
    (id: string) => {
      selectConversation(id);
      setDrawerOpen(false);
    },
    [selectConversation],
  );

  const openLibrary = useCallback(() => {
    setDrawerOpen(false);
    setLibraryOpen(true);
  }, []);

  const openSettings = useCallback(() => {
    setDrawerOpen(false);
    setSettingsOpen(true);
  }, [setSettingsOpen]);

  const openNerd = useCallback(() => {
    setDrawerOpen(false);
    setUiMode("nerd");
  }, [setUiMode]);

  const inspect = useCallback(() => setUiMode("nerd"), [setUiMode]);
  const openPicker = useCallback(() => openModelPicker(), [openModelPicker]);
  const openFilePicker = useCallback(() => fileInputRef.current?.click(), []);
  const openPaste = useCallback(() => setPasteOpen(true), []);

  // A file that could not be added is named with the reason (binary, too large, storage full…).
  const uploadFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      try {
        const toast = uploadToast(await addFiles(files));
        if (toast) pushToast(toast.tone, toast.key, toast.vars);
      } catch {
        pushToast("error", "chat.toast.uploadFailed");
      }
    },
    [addFiles, pushToast],
  );
  const onFiles = useCallback((files: File[]) => void uploadFiles(files), [uploadFiles]);
  const drop = useFileDrop(onFiles);

  const loadSamples = useCallback(() => {
    setSamplesBusy(true);
    handleLoadSamples()
      .catch(() => pushToast("error", "chat.toast.samplesFailed"))
      .finally(() => setSamplesBusy(false));
  }, [handleLoadSamples, pushToast]);

  const submitPaste = useCallback(
    async (name: string, text: string) => {
      try {
        await handlePasteDocument(name, text);
      } catch (error) {
        pushToast("error", "chat.toast.pasteFailed");
        throw error;
      }
    },
    [handlePasteDocument, pushToast],
  );

  /**
   * Send a question at once, with a recipe `pin` when code should make its first tool call (a
   * recipe chip; other parts of the chat screen pin exact lines with `linesPin` through
   * `useAskQuestion()`, see ./askQuestion.ts). When it cannot go now, the text goes into the draft
   * instead (without the pin: the user may change it), unless the user already typed one:
   * - another chat is answering ("busy"): the composer gets focus;
   * - no model is ready or loading ("needs-model", e.g. a report's "Ask about this" under the
   *   launcher): focus stays where the model-attention effect below puts it (the launcher's or the
   *   model bar's main button). The composer's Send then sends the draft like a typed one: it
   *   starts the last-used model when it is already downloaded, or waits and sends once a model
   *   starts.
   */
  const askQuestion = useCallback<AskQuestion>(
    (text, pin) => {
      const result = handleSend(text, pin);
      if (result !== "busy" && result !== "needs-model") return;
      setInputText((prev) => (prev.trim() ? prev : text));
      if (result === "busy") focusComposer();
    },
    [handleSend, setInputText, focusComposer],
  );

  // A report finding's "Ask about this": a question naming the file and the lines, with a pin so
  // code reads those lines before the model answers (fileReportAsk.ts).
  const reportEntries = fileReports.entries;
  const askAboutFinding = useCallback(
    (finding: Finding, documentId: string): void => {
      const entry = reportEntries.find((candidate) => candidate.meta.id === documentId);
      if (!entry) return;
      const question = findingQuestion(finding, documentId, entry.meta.name, locale);
      if (question) askQuestion(question.text, question.pin);
    },
    [reportEntries, locale, askQuestion],
  );

  // Another chat opened: close its citation preview and put the cursor in the composer (fine pointers).
  const previousChatKey = useRef(chatKey);
  useEffect(() => {
    if (previousChatKey.current === chatKey) return;
    previousChatKey.current = chatKey;
    setPreviewTarget(null);
    setAtBottom(true);
    if (!coarse && !isModalOpen()) focusComposer();
  }, [chatKey, coarse, focusComposer]);

  // A send needed a model: in an empty chat focus the launcher's main button. In a chat
  // with messages the model bar focuses its own button.
  const attention = studio.modelAttention;
  const previousAttention = useRef(attention);
  useEffect(() => {
    if (previousAttention.current === attention) return;
    previousAttention.current = attention;
    const hero = heroRef.current;
    if (!hero || isModalOpen()) return;
    const target = hero.querySelector<HTMLElement>("[data-attention-target]:not(:disabled)") ?? getTabbable(hero)[0];
    target?.focus();
  }, [attention]);

  // Focus went down with a control that went away (the launcher hero, the model bar): continue in
  // the composer; on touch screens, where the text box would open the on-screen keyboard, on the
  // empty state's heading, else the attach button. Only while nothing has focus (the user may have
  // moved it on) and no dialog is open.
  const placeLostFocus = useCallback((): void => {
    if (!focusIsLost() || isModalOpen()) return;
    if (!coarse) {
      focusComposer();
      return;
    }
    const main = mainRef.current;
    const target =
      main?.querySelector<HTMLElement>("[data-empty-heading]") ?? main?.querySelector<HTMLElement>(".cv-composer__attach");
    target?.focus({ preventScroll: true });
  }, [coarse, focusComposer]);

  // The launcher hero goes away (the model became ready, the demo started or a message was sent)
  // while it has focus: focus moves on (above) instead of dropping to <body>. The flag is cleared
  // only when focus moves to another element; a focused element that is removed (or the window
  // losing focus) has no related target.
  const heroShown = empty && studio.backendTab !== "demo" && !studio.modelReady;
  const heroFocus = useRef(false);
  const onHeroFocus = useCallback((): void => {
    heroFocus.current = true;
  }, []);
  const onHeroBlur = useCallback((event: FocusEvent<HTMLDivElement>): void => {
    const next = event.relatedTarget;
    if (next && !event.currentTarget.contains(next)) heroFocus.current = false;
  }, []);
  const heroWasShown = useRef(heroShown);
  useIsoLayoutEffect(() => {
    const was = heroWasShown.current;
    heroWasShown.current = heroShown;
    if (!was || heroShown || !heroFocus.current) return;
    heroFocus.current = false;
    placeLostFocus();
  }, [heroShown, placeLostFocus]);

  // The model picker (or Settings, opened from it) closes with focus lost: the control that opened
  // it went away meanwhile ("Load a real model" in the demo once a load starts in the picker, a
  // toast's "Choose a model"), or nothing had focus when it opened. The model bar places focus for a
  // picker it opened (its effect runs first: children's effects run before their parent's).
  // Otherwise focus moves to the load the picker started, if one runs (the launcher hero's progress,
  // or the model bar's), else as placeLostFocus does. Once, as the last of them closes; not while
  // focus is somewhere or another dialog is open.
  const pickerOpen = studio.modelPicker !== null || studio.settingsOpen;
  const pickerWasOpen = useRef(pickerOpen);
  useEffect(() => {
    const closed = pickerWasOpen.current && !pickerOpen;
    pickerWasOpen.current = pickerOpen;
    if (!closed || !focusIsLost() || isModalOpen()) return;
    const progress = mainRef.current?.querySelector<HTMLElement>(".ml-progress");
    if (progress) progress.focus();
    else placeLostFocus();
  }, [pickerOpen, placeLostFocus]);

  // The line preview closes with focus lost: what opened it went away meanwhile (the report card's
  // finding, when the launcher gave way to the greeting while the preview was open). Focus goes to
  // that finding in the cards shown now, else as placeLostFocus places it. The dialog itself gives
  // focus back to an opener that is still there.
  const previewOpen = previewTarget !== null;
  const previewWasOpen = useRef(previewOpen);
  useEffect(() => {
    const closed = previewWasOpen.current && !previewOpen;
    previewWasOpen.current = previewOpen;
    if (!closed) return;
    const opener = reportMemory.opener.current;
    reportMemory.opener.current = null;
    if (!focusIsLost() || isModalOpen()) return;
    if (opener && focusReportControl(mainRef.current, opener)) return;
    placeLostFocus();
  }, [previewOpen, reportMemory.opener, placeLostFocus]);

  // A reply starts or ends and takes the control that had focus with it: the suggestion chip that
  // sent its prompt (gone with the empty chat), a queued message's Cancel (gone once it is sent), a
  // message's Edit or Regenerate, an error's Retry (disabled meanwhile); "Answering in … · View"
  // (gone when that reply ends). Focus continues as placeLostFocus places it.
  const runChange = useRunChangeFocus(studio.isRunning, placeLostFocus);

  // Global keys.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing) return;
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.shiftKey && !event.altKey && (event.code === "KeyO" || event.key.toLowerCase() === "o")) {
        if (isModalOpen()) return;
        event.preventDefault();
        newChat();
        return;
      }
      if (event.key !== "Escape" || mod || event.altKey || isModalOpen()) return;
      if (event.shiftKey) {
        event.preventDefault();
        focusComposer();
        return;
      }
      if (place !== "here") return;
      const active = document.activeElement;
      const inColumn = !active || active === document.body || (mainRef.current?.contains(active) ?? false);
      if (!inColumn) return;
      event.preventDefault();
      handleStop();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [place, handleStop, newChat, focusComposer]);

  // File names the Markdown may cite (stable identity while the list is the same).
  const namesKey = studio.chatDocuments.map((doc) => doc.name).join("\u0000");
  const knownFileNames = useMemo(() => (namesKey ? namesKey.split("\u0000") : []), [namesKey]);

  // The chip shows exactly the prompt it sends (file names isolated in RTL languages), and a recipe
  // chip sends its pin with it.
  const chipView = (chip: SuggestionChip): ChipView => {
    const prompt = chipPrompt(chip, locale);
    return {
      id: chip.id,
      text: prompt.text,
      ...(prompt.locale !== locale ? { lang: prompt.locale } : {}),
      ...(chip.pin ? { pin: chip.pin } : {}),
    };
  };

  const samplesAttached = hasAllSamples(studio.chatDocumentIds);
  const activeTitle =
    studio.conversationSummaries.find((summary) => summary.id === studio.activeConversationId)?.title || t("common.newChat");

  const reports =
    fileReports.entries.length > 0 ? (
      <FileReportList
        entries={fileReports.entries}
        onJumpToCitation={setPreviewTarget}
        onAnalyze={fileReports.analyze}
        onAsk={askAboutFinding}
        memory={reportMemory}
      />
    ) : null;

  let body: JSX.Element;
  if (!empty) {
    body = (
      <MessageList
        chatKey={chatKey}
        messages={studio.messages}
        busy={studio.isRunning}
        currentModelLabel={studio.modelShortLabel}
        knownFileNames={knownFileNames}
        onJumpToCitation={setPreviewTarget}
        onRegenerate={studio.handleRegenerate}
        onEditAndResend={studio.handleEditAndResend}
        onInspect={inspect}
        onAtBottomChange={setAtBottom}
        handleRef={listRef}
      />
    );
  } else if (studio.backendTab === "demo") {
    const loaded = studio.webLlmStatus === "ready" && studio.loadedPresetId ? studio.loadedPresetId : null;
    body = (
      <EmptyScroller>
        <DemoIntro
          chips={demoSuggestions(studio.chatDocuments).map(chipView)}
          onPick={askQuestion}
          onLoadModel={() => openModelPicker("webgpu")}
          switchTo={
            loaded
              ? { modelName: getWebLlmPreset(loaded)?.shortName ?? loaded, onSwitch: switchToWebGpu }
              : undefined
          }
          // A download started before the demo keeps going in it: its progress, or its failure,
          // replaces "Load a real model".
          realModel={demoRealModel({
            loadingPresetId: studio.loadingPresetId,
            loadProgress: studio.loadProgress,
            errorCode: studio.webLlmError?.code ?? null,
            failedPresetId: studio.failedPresetId,
            shortNameOf: (id) => getWebLlmPreset(id)?.shortName,
          })}
          onLoadSamples={samplesAttached ? undefined : loadSamples}
          samplesBusy={samplesBusy}
          reports={reports}
        />
      </EmptyScroller>
    );
  } else if (studio.modelReady) {
    const preset =
      studio.backendTab === "webgpu" ? getWebLlmPreset(studio.pillPresetId ?? studio.loadedPresetId ?? "") : undefined;
    const features = preset?.features ?? [];
    const chips = suggestionChips({
      thinking: studio.backendTab === "openai" ? isThinkingModelId(studio.openAiConfig.model) : features.includes("thinking"),
      multilingual: features.includes("multilingual"),
      code: features.includes("code"),
      documents: studio.chatDocuments,
      // Files sent as cards (and tables) get recipe chips: code makes their first tool call. Not
      // with the file harness off: the question then goes to the model as it is, with no tools.
      plan: studio.config.bypassHarness ? null : studio.livePlan,
    });
    body = (
      <EmptyScroller>
        <Greeting
          modelName={studio.modelShortLabel}
          chips={chips.map(chipView)}
          onPick={askQuestion}
          onAttach={openFilePicker}
          reports={reports}
        />
      </EmptyScroller>
    );
  } else {
    body = (
      <EmptyScroller>
        <LauncherHero studio={studio} heroRef={heroRef} onFocus={onHeroFocus} onBlur={onHeroBlur} />
        {reports ? <div className="fr-after-hero">{reports}</div> : null}
      </EmptyScroller>
    );
  }

  const sidebar = (variant: "column" | "drawer"): JSX.Element => (
    <ConversationSidebar
      variant={variant}
      summaries={studio.conversationSummaries}
      activeId={studio.activeConversationId}
      libraryCount={studio.documents.length}
      onSelect={onSelectChat}
      onNewChat={newChat}
      onRename={renameConversation}
      onDelete={deleteConversation}
      onExport={downloadConversation}
      onOpenLibrary={openLibrary}
      onOpenSettings={openSettings}
      onOpenNerd={openNerd}
      onClose={closeDrawer}
    />
  );

  return (
    <AskQuestionContext.Provider value={askQuestion}>
      <div className={cx("cv-app", columnShown && "cv-app--sidebar")} dir={dir} lang={locale}>
        <a
          className="cv-skip"
          href={`#${composerId}`}
          onClick={(event) => {
            event.preventDefault();
            focusComposer();
          }}
        >
          {t("chat.skipToComposer")}
          <kbd className="cv-skip__keys" dir="ltr" aria-hidden="true">
            Shift+Esc
          </kbd>
        </a>

        {columnShown ? (
          <div id={sidebarId} className="cv-sidebar">
            {sidebar("column")}
          </div>
        ) : null}

        <main ref={mainRef} className="cv-main" {...drop.handlers} onFocus={runChange.onFocus} onBlur={runChange.onBlur}>
          <Header
            studio={studio}
            sidebarShown={sidebarShown}
            sidebarId={sidebarId}
            showNewChat={showHeaderNewChat({ activeConversationId: studio.activeConversationId, narrow, sidebarShown })}
            heading={empty ? null : activeTitle}
            menuButtonRef={menuButtonRef}
            onToggleSidebar={toggleSidebar}
            onOpenModelPicker={openPicker}
            onNewChat={newChat}
          />
          <AppUpdateBanner busy={studio.isRunning} onFocusLost={placeLostFocus} />

          <div className="cv-body">
            {body}
            <div className="cv-float">
              <Toasts items={toastItems} onFocusLost={placeLostFocus} />
              {!empty && !atBottom ? (
                <div className="cv-float__row">
                  <button type="button" className="cv-jump" onClick={() => listRef.current?.scrollToBottom(true)}>
                    <ArrowDown size={14} aria-hidden="true" />
                    <span>{t("chat.jumpToLatest")}</span>
                  </button>
                </div>
              ) : null}
            </div>
          </div>

          <div className="cv-dock">
            <div className="cv-dock__inner">
              {empty ? null : (
                <div className="cv-modelbar">
                  <ModelBar studio={studio} onOpenPicker={openPicker} onFocusLost={placeLostFocus} />
                </div>
              )}
              <Composer
                studio={studio}
                inputRef={inputRef}
                inputId={composerId}
                place={place}
                coarsePointer={coarse}
                onUploadFiles={openFilePicker}
                onFiles={onFiles}
                onPasteText={openPaste}
                onOpenLibrary={openLibrary}
                onToast={pushToast}
              />
            </div>
          </div>

          {drop.dragging ? <DropOverlay /> : null}
        </main>

        {narrow && drawerOpen ? (
          <SidebarDrawer id={sidebarId} label={t("sidebar.label")} onClose={closeDrawer}>
            {sidebar("drawer")}
          </SidebarDrawer>
        ) : null}

        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            // Allow picking the same file again later.
            event.target.value = "";
            onFiles(files);
          }}
        />

        {libraryOpen ? (
          <LibraryDialog
            onClose={() => setLibraryOpen(false)}
            documents={studio.documents}
            attachedIds={studio.chatDocumentIds}
            onAttach={studio.attachDocument}
            onDetach={studio.detachDocument}
            onDelete={studio.handleDeleteDocument}
            onUpload={openFilePicker}
            onToast={pushToast}
          />
        ) : null}

        {pasteOpen ? <PasteTextDialog onClose={() => setPasteOpen(false)} onSubmit={submitPaste} /> : null}

        <LinePreviewModal
          target={previewTarget}
          documents={studio.documents}
          store={studio.store}
          onClose={() => setPreviewTarget(null)}
          onInspectInNerd={studio.handleJumpToCitation}
        />

        {studio.modelPicker !== null ? (
          <ModelPickerModal
            studio={studio}
            initialTab={studio.modelPicker === "openai" ? "server" : "device"}
            onClose={closeModelPicker}
          />
        ) : null}

        {studio.settingsOpen ? (
          <SettingsModal
            studio={studio}
            onClose={() => setSettingsOpen(false)}
            onOpenModelPicker={() => {
              setSettingsOpen(false);
              openModelPicker();
            }}
          />
        ) : null}
      </div>
    </AskQuestionContext.Provider>
  );
}
