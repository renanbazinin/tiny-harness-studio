import { useCallback, useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from "react";
import { ArrowLeft, Columns3, MessageSquare, ScanSearch, Settings, SlidersHorizontal } from "lucide-react";
import { getWebLlmPreset } from "../adapters";
import { ChatPane, type ChatPaneHandle } from "../components/ChatPane";
import { ErrorBoundary } from "../components/ErrorBoundary";
import type { CitationJumpTarget } from "../components/markdown/Markdown";
import { ModelBar } from "../components/model/ModelBar";
import { focusIsLost } from "../components/model/modelHooks";
import { ModelPickerModal } from "../components/model/ModelPickerModal";
import { ModelPill } from "../components/model/ModelPill";
import { SettingsModal } from "../components/settings/SettingsModal";
import { AppUpdateBanner } from "../components/shell/AppUpdateBanner";
import { useRunChangeFocus } from "../components/shell/runChangeFocus";
import { useStudioToastViews } from "../components/shell/studioToasts";
import { Toasts, useLocalToasts } from "../components/shell/Toasts";
import { Sidebar } from "../components/Sidebar";
import { IconButton, LanguageMenu } from "../components/ui";
import { VisualizerPane } from "../components/VisualizerPane";
import type { StudioState } from "../hooks/useStudioState";
import { useI18n } from "../i18n/I18nProvider";
import { isModalOpen } from "../lib/modal";
import { useMediaQuery } from "../lib/useMediaQuery";

/** Pane shown on narrow screens (< 1180px), where only one column fits. */
type NerdPane = "setup" | "chat" | "inspect";

/** One column at a time (the pane switcher), as in styles.css. */
const NARROW_QUERY = "(max-width: 1179.98px)";

type NerdViewProps = {
  studio: StudioState;
};

const PANES: ReadonlyArray<{ id: NerdPane; icon: ReactNode }> = [
  { id: "setup", icon: <SlidersHorizontal size={14} aria-hidden /> },
  { id: "chat", icon: <MessageSquare size={14} aria-hidden /> },
  { id: "inspect", icon: <ScanSearch size={14} aria-hidden /> },
];

/**
 * Nerd Mode: setup (model, files, harness, tools), the chat and the inspector side by side. Shares
 * the model picker and settings dialogs with the chat view through the hook's state, and shows the
 * same toast stack at the bottom centre.
 */
export function NerdView({ studio }: NerdViewProps): JSX.Element {
  const { t, dir, locale } = useI18n();
  const [pane, setPane] = useState<NerdPane>("chat");
  // The chat column (and its model bar) is on screen: side by side, or picked on narrow screens.
  // Else the setup column announces a load error the bar shows (a hidden alert is not read).
  const narrow = useMediaQuery(NARROW_QUERY);
  const chatOnScreen = !narrow || pane === "chat";
  const [localToasts, pushToast, dismissLocalToast] = useLocalToasts();
  const toastItems = useStudioToastViews(studio, localToasts, dismissLocalToast);
  const {
    setUiMode,
    setVizTab,
    handleJumpToCitation,
    openModelPicker,
    closeModelPicker,
    setSettingsOpen,
    selectConversation,
    handleSend,
    handleLoadSamples,
    config,
  } = studio;

  const openPicker = useCallback(() => openModelPicker(), [openModelPicker]);

  const shellRef = useRef<HTMLDivElement | null>(null);
  const chatPaneRef = useRef<ChatPaneHandle | null>(null);

  /**
   * Focus went down with something outside the columns' own hand-offs (a toast that went away, the
   * control that opened the model picker): the composer, as after Stop, while the chat column is on
   * screen; on narrow screens with another pane picked, that pane's button in the pane switcher (the
   * other columns are hidden). Only while focus is lost (on <body>) and no dialog is open.
   */
  const placeLostFocus = useCallback((): void => {
    if (!focusIsLost() || isModalOpen()) return;
    if (chatOnScreen) chatPaneRef.current?.placeLostFocus();
    else shellRef.current?.querySelector<HTMLElement>('.nerd-pane-switcher__btn[aria-pressed="true"]')?.focus();
  }, [chatOnScreen]);

  // The model picker (or Settings, opened from it) closes with focus lost: the control that opened
  // it went away meanwhile (the chat column's "Load a real model" once a load starts in the demo, a
  // toast's "Choose a model"), or nothing had focus when it opened. The chat column's model bar
  // places focus for a picker it opened (its effect runs first: children's effects run before their
  // parent's). Otherwise focus moves to the load the picker started, where the pane on screen shows
  // it: the chat column's model bar, the setup column's progress bar, or (inspector) the model pill,
  // which shows the percent; with no load running, see placeLostFocus. Once, as the last of them
  // closes; not while focus is somewhere or another dialog is open.
  const pickerOpen = studio.modelPicker !== null || studio.settingsOpen;
  const pickerWasOpen = useRef(pickerOpen);
  const loading = studio.loadingPresetId !== null;
  useEffect(() => {
    const closed = pickerWasOpen.current && !pickerOpen;
    pickerWasOpen.current = pickerOpen;
    if (!closed || !focusIsLost() || isModalOpen()) return;
    const shell = shellRef.current;
    const progress = chatOnScreen
      ? shell?.querySelector<HTMLElement>(".nerd-chat__modelbar .ml-progress")
      : pane === "setup"
        ? shell?.querySelector<HTMLElement>(".nerd-pane--setup .nerd-progress")
        : loading
          ? shell?.querySelector<HTMLElement>(".nerd-topbar .ml-pill")
          : null;
    if (progress) progress.focus();
    else placeLostFocus();
  }, [pickerOpen, chatOnScreen, pane, loading, placeLostFocus]);

  // A reply starts (clearing the inspector for the new run) or ends and takes the control that had
  // focus there with it (a trace row, Show JSON and Export, a filter with no events left): focus
  // moves to the inspector's selected tab, at the top of the column.
  const placeInspectorFocus = useCallback((): void => {
    shellRef.current?.querySelector<HTMLElement>('.nerd-pane--inspect [role="tab"][aria-selected="true"]')?.focus();
  }, []);
  const inspectorRunChange = useRunChangeFocus(studio.isRunning, placeInspectorFocus);

  const onJumpToCitation = useCallback(
    (target: CitationJumpTarget) => {
      handleJumpToCitation(target);
      setPane("inspect");
    },
    [handleJumpToCitation],
  );

  const onInspect = useCallback(() => {
    setVizTab("timeline");
    setPane("inspect");
  }, [setVizTab]);

  const onLoadSamples = useCallback(() => {
    handleLoadSamples().catch(() => pushToast("error", "chat.toast.samplesFailed"));
  }, [handleLoadSamples, pushToast]);

  const onSend = useCallback(
    (prompt?: string) => {
      handleSend(prompt);
    },
    [handleSend],
  );

  const activeSummary = useMemo(
    () => studio.conversationSummaries.find((c) => c.id === studio.activeConversationId),
    [studio.conversationSummaries, studio.activeConversationId],
  );
  const runningId = studio.runningConversationId;
  const runningSummary = useMemo(
    () => (runningId === null ? undefined : studio.conversationSummaries.find((c) => c.id === runningId)),
    [studio.conversationSummaries, runningId],
  );
  const runningElsewhere = useMemo(
    () =>
      studio.isRunning && runningId !== null && runningId !== studio.activeConversationId
        ? { title: runningSummary?.title ?? "", onView: () => selectConversation(runningId) }
        : null,
    [studio.isRunning, runningId, studio.activeConversationId, runningSummary?.title, selectConversation],
  );

  const queued = studio.queuedPrompt;
  const queuedPresetId = queued?.presetId ?? studio.pillPresetId;
  const queuedModelLabel = (queuedPresetId ? getWebLlmPreset(queuedPresetId)?.shortName : undefined) ?? studio.modelShortLabel;
  const showQueued = queued !== null && queued.conversationId === studio.activeConversationId;

  return (
    <div ref={shellRef} className="nerd-shell" data-pane={pane} dir={dir} lang={locale}>
      <header className="nerd-topbar">
        <button type="button" className="btn btn-sm nerd-topbar__back" onClick={() => setUiMode("minimal")}>
          <ArrowLeft size={16} aria-hidden className="flip-rtl" />
          <span>{t("nerd.backToChat")}</span>
        </button>
        <div className="nerd-topbar__brand">
          <span className="nerd-topbar__logo" aria-hidden>
            <Columns3 size={16} />
          </span>
          <h1 className="nerd-topbar__title">{t("nerd.title")}</h1>
          <span className="nerd-topbar__product" dir="ltr">
            TinyHarness Studio
          </span>
        </div>
        <span className="nerd-spacer" />
        <ModelPill studio={studio} onClick={openPicker} />
        <IconButton label={t("common.settings")} icon={<Settings size={16} aria-hidden />} onClick={() => setSettingsOpen(true)} />
        <LanguageMenu compact align="end" />
      </header>
      <AppUpdateBanner busy={studio.isRunning} onFocusLost={placeLostFocus} />

      <div className="nerd-pane-switcher" role="group" aria-label={t("nerd.panes.label")}>
        {PANES.map((item) => (
          <button
            key={item.id}
            type="button"
            className="nerd-pane-switcher__btn"
            aria-pressed={pane === item.id}
            onClick={() => setPane(item.id)}
          >
            {item.icon}
            <span>{t(`nerd.panes.${item.id}`)}</span>
          </button>
        ))}
      </div>

      <main className="nerd-grid">
        <aside className="nerd-pane nerd-pane--setup" aria-label={t("nerd.panes.setup")}>
          <ErrorBoundary resetKeys={[studio.uiMode]}>
            <Sidebar studio={studio} onToast={pushToast} chatOnScreen={chatOnScreen} />
          </ErrorBoundary>
        </aside>

        <section className="nerd-pane nerd-pane--chat" aria-label={t("nerd.panes.chat")}>
          <ErrorBoundary resetKeys={[studio.activeConversationId]}>
            <ChatPane
              messages={studio.messages}
              documents={studio.chatDocuments}
              modelLabel={studio.modelShortLabel}
              backendTab={studio.backendTab}
              bypassHarness={config.bypassHarness}
              isRunning={studio.isRunning}
              inputText={studio.inputText}
              onChangeInput={studio.setInputText}
              onSend={onSend}
              onStop={studio.handleStop}
              onClearChat={studio.newConversation}
              onLoadSamples={onLoadSamples}
              onJumpToCitation={onJumpToCitation}
              queuedText={showQueued ? queued.text : null}
              queuedModelLabel={queuedModelLabel}
              onCancelQueued={studio.cancelQueuedSend}
              title={activeSummary?.title ?? ""}
              runningElsewhere={runningElsewhere}
              inlineThreshold={config.inlineTokens}
              onOpenModelPicker={openPicker}
              onRegenerate={studio.handleRegenerate}
              onEditAndResend={studio.handleEditAndResend}
              onInspect={onInspect}
              handleRef={chatPaneRef}
              // The bar goes away with focus in it as a load ends: the chat column places focus.
              modelBar={(onFocusLost) => (
                <ModelBar studio={studio} onOpenPicker={openPicker} onScreen={chatOnScreen} onFocusLost={onFocusLost} />
              )}
            />
          </ErrorBoundary>
        </section>

        <section
          className="nerd-pane nerd-pane--inspect"
          aria-label={t("nerd.panes.inspect")}
          onFocus={inspectorRunChange.onFocus}
          onBlur={inspectorRunChange.onBlur}
        >
          <ErrorBoundary resetKeys={[studio.vizTab]}>
            <VisualizerPane
              activeTab={studio.vizTab}
              onSelectTab={setVizTab}
              events={studio.events}
              steps={studio.steps}
              activeCalls={studio.activeCalls}
              snapshots={studio.snapshots}
              documents={studio.chatDocuments}
              coverage={studio.coverage}
              plan={studio.livePlan}
              budget={studio.resolvedBudget}
              store={studio.store}
              lastResult={studio.lastResult}
              isRunning={studio.isRunning}
              bypassHarness={config.bypassHarness}
              jumpTarget={studio.jumpTarget}
            />
          </ErrorBoundary>
        </section>
      </main>

      <div className="nerd-toasts">
        <Toasts items={toastItems} onFocusLost={placeLostFocus} />
      </div>

      {studio.modelPicker ? (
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
  );
}
