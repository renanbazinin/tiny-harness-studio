import { ChevronDown, Download, Play, SquareTerminal, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState, type JSX, type ReactNode } from "react";
import { getWebLlmPreset } from "../../adapters";
import type { StudioState } from "../../hooks/useStudioState";
import { LOCALE_INFO, Ltr, SUPPORTED_LOCALES, isLocale, useI18n, type Locale } from "../../i18n";
import { fieldDir } from "../../lib/bidi";
import { DEFAULT_HARNESS_UI_CONFIG, WEB_ACCESS_MODES, isWebAccessMode } from "../../state/types";
import { WEB_PROVIDER_NAMES } from "../../lib/webAccess";
import { loadProgressDisplay } from "../../state/loadProgress";
import { Dialog, Switch, Tabs, tabPanelProps } from "../ui";
import { Markdown } from "../markdown/Markdown";
import { DownloadedModels } from "../model/DownloadedModels";
import { ConfirmButton } from "../model/InlineConfirm";
import {
  CONTEXT_TOKEN_OPTIONS,
  INLINE_TOKEN_OPTIONS,
  WEBGPU_CONTEXT_TOKENS,
  downloadedModels,
  serverHost,
  totalDownloadedBytes,
  withCurrentOption,
} from "../model/modelUi";
import { guideText, loadGuide } from "./guide";
import "../model/model.css";
import "./settings.css";

type SettingsTab = "general" | "model" | "chat" | "data" | "guide";

/** Props of the settings tab panels (exported for tests). */
export type SettingsSectionProps = { studio: StudioState };

/** General: the interface language (native names), switched instantly. */
export function SettingsGeneral(): JSX.Element {
  const { t, locale, setLocale } = useI18n();
  const id = useId();
  return (
    <div className="st-section">
      <div className="ml-field">
        <label htmlFor={`${id}-lang`}>{t("common.language")}</label>
        <select
          id={`${id}-lang`}
          className="ml-select st-select"
          value={locale}
          aria-describedby={`${id}-lang-hint`}
          onChange={(event) => {
            const next = event.target.value;
            if (isLocale(next)) setLocale(next);
          }}
        >
          {SUPPORTED_LOCALES.map((code) => (
            <option key={code} value={code} lang={code} dir={LOCALE_INFO[code].dir}>
              {LOCALE_INFO[code].nativeName}
            </option>
          ))}
        </select>
        <p id={`${id}-lang-hint`} className="ml-hint">
          {t("settings.language.hint")}
        </p>
      </div>
    </div>
  );
}

/** Model: the current model with Stop / Unload / Change, auto-load, downloaded models and storage. */
export function SettingsModel({ studio, onOpenModelPicker }: SettingsSectionProps & { onOpenModelPicker: () => void }): JSX.Element {
  const { t, fmt } = useI18n();
  const id = useId();
  const status = studio.modelStatus;
  const loading = studio.loadingPresetId !== null;
  const webgpu = studio.backendTab === "webgpu";
  const preset = studio.pillPresetId ? getWebLlmPreset(studio.pillPresetId) : undefined;

  let name: ReactNode;
  const details: ReactNode[] = [];
  if (studio.backendTab === "demo") {
    name = t("app.model.demoLong");
  } else if (studio.backendTab === "openai") {
    const model = studio.openAiConfig.model.trim();
    name = model ? <Ltr>{model}</Ltr> : t("app.model.server");
    if (status === "ready") details.push(t("model.status.connected"));
    else if (status === "unverified") details.push(t("model.status.unverified"));
    const host = serverHost(studio.openAiConfig.baseUrl);
    if (host) details.push(<Ltr key="host">{host}</Ltr>);
  } else if (preset) {
    name = <Ltr>{preset.shortName}</Ltr>;
    if (loading) {
      const percent = studio.loadProgress ? loadProgressDisplay(studio.loadProgress).percent : 0;
      details.push(t("model.status.loading", { percent: fmt.percent(percent / 100) }));
    } else if (status === "ready") {
      details.push(t("model.status.ready"), t("common.onThisDevice"));
    }
  } else {
    name = t("model.noModel");
  }
  if (status === "error") details.push(t("model.status.error"));

  return (
    <div className="st-section">
      <section className="st-group" aria-labelledby={`${id}-current`}>
        <h3 id={`${id}-current`} className="ml-section-title">
          {t("settings.model.current")}
        </h3>
        <div className="st-current">
          <span className="ml-dot" data-status={status} aria-hidden="true" />
          <div className="st-current__text">
            <p className="st-current__name">{name}</p>
            {details.length > 0 ? (
              <p className="st-current__status">
                {details.map((detail, index) => (
                  <span key={index} className="ml-seg">
                    {detail}
                  </span>
                ))}
              </p>
            ) : null}
          </div>
          <div className="ml-actions st-current__actions">
            {loading ? (
              <button type="button" className="ml-btn ml-btn--sm" onClick={studio.handleCancelLoad}>
                {t("settings.model.stopLoading")}
              </button>
            ) : null}
            {webgpu && !loading && studio.loadedPresetId !== null ? (
              <button type="button" className="ml-btn ml-btn--sm" onClick={() => void studio.handleUnloadWebLlm()}>
                {t("settings.model.unload")}
              </button>
            ) : null}
            <button type="button" className="ml-btn ml-btn--sm ml-btn--primary" onClick={onOpenModelPicker}>
              {status === "none" || status === "error" ? t("model.choose") : t("model.pill.change")}
            </button>
          </div>
        </div>
        {webgpu && !loading && studio.loadedPresetId !== null ? <p className="ml-hint">{t("settings.model.unloadHint")}</p> : null}
        {studio.webLlmError && webgpu ? (
          <p className="ml-hint st-error">{t(`errors.load.${studio.webLlmError.code}`)}</p>
        ) : null}
      </section>
      <Switch
        checked={studio.autoLoadLastModel}
        onChange={studio.setAutoLoadLastModel}
        label={t("settings.model.autoLoad")}
        description={t("settings.model.autoLoadHint")}
      />
      <DownloadedModels studio={studio} />
    </div>
  );
}

/**
 * Chat: Think (config.showThinking), custom instructions, and the collapsed Advanced section. The
 * scripted demo starts only from Advanced (and Nerd Mode): the rest of the app offers real models.
 */
export function SettingsChat({ studio, onClose }: SettingsSectionProps & { onClose: () => void }): JSX.Element {
  const { t, rich, dir } = useI18n();
  const id = useId();
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [status, setStatus] = useState("");
  const { config, setConfig } = studio;
  const provider = config.webAccess === "tavily" || config.webAccess === "exa" ? config.webAccess : null;
  const webgpu = studio.backendTab === "webgpu";
  const tokens = (count: number): string => t("common.tokens", { count });
  const optionLabel = (value: number, fallback: number): string =>
    value === fallback ? t("settings.advanced.default", { value: tokens(value) }) : tokens(value);
  const inlineOptions = withCurrentOption(INLINE_TOKEN_OPTIONS, config.inlineTokens);
  const contextOptions = withCurrentOption(CONTEXT_TOKEN_OPTIONS, webgpu ? WEBGPU_CONTEXT_TOKENS : config.contextTokens);

  return (
    <div className="st-section">
      {/* Like the composer's Think toggle: locked while a reply runs, so it never changes the running engine. */}
      <Switch
        checked={config.showThinking}
        disabled={studio.isRunning}
        onChange={(on) => setConfig((prev) => ({ ...prev, showThinking: on }))}
        label={t("settings.chat.think")}
        description={
          studio.isRunning ? `${t("settings.chat.thinkHint")} ${t("settings.chat.thinkBusy")}` : t("settings.chat.thinkHint")
        }
      />
      <div className="ml-field">
        <label htmlFor={`${id}-instructions`}>{t("settings.chat.instructions")}</label>
        <textarea
          id={`${id}-instructions`}
          className="ml-input st-textarea"
          dir={fieldDir(config.customSystemPrompt, dir)}
          rows={4}
          value={config.customSystemPrompt}
          placeholder={t("settings.chat.instructionsPlaceholder")}
          aria-describedby={`${id}-instructions-hint`}
          onChange={(event) => {
            const text = event.target.value;
            setConfig((prev) => ({ ...prev, customSystemPrompt: text }));
          }}
        />
        <p id={`${id}-instructions-hint`} className="ml-hint">
          {t("settings.chat.instructionsHint")}
        </p>
      </div>
      <div className="ml-field">
        <label htmlFor={`${id}-web`}>{t("settings.web")}</label>
        <select
          id={`${id}-web`}
          className="ml-select"
          value={config.webAccess}
          aria-describedby={`${id}-web-hint`}
          onChange={(event) => {
            const mode = event.target.value;
            if (isWebAccessMode(mode)) setConfig((prev) => ({ ...prev, webAccess: mode }));
          }}
        >
          {WEB_ACCESS_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {t(`settings.web.${mode}`)}
            </option>
          ))}
        </select>
        <p id={`${id}-web-hint`} className="ml-hint">
          {provider
            ? rich("settings.web.keyHint", { provider: <Ltr>{WEB_PROVIDER_NAMES[provider]}</Ltr> })
            : t(config.webAccess === "keyless" ? "settings.web.keylessHint" : "settings.web.offHint")}
        </p>
      </div>
      {provider ? (
        <div className="ml-field">
          <label htmlFor={`${id}-web-key`}>{t("settings.web.key", { provider: WEB_PROVIDER_NAMES[provider] })}</label>
          <input
            id={`${id}-web-key`}
            className="ml-input"
            type="password"
            dir="ltr"
            autoComplete="off"
            spellCheck={false}
            value={studio.webSearchKeys[provider]}
            aria-describedby={`${id}-web-key-hint`}
            onChange={(event) => studio.setWebSearchKey(provider, event.target.value)}
          />
          <p id={`${id}-web-key-hint`} className="ml-hint">
            {t("settings.web.keyNote")}
          </p>
        </div>
      ) : null}

      <div className="st-advanced">
        <button
          type="button"
          className="ml-disclosure"
          aria-expanded={advancedOpen}
          aria-controls={`${id}-advanced`}
          onClick={() => setAdvancedOpen((open) => !open)}
        >
          <ChevronDown className="ml-disclosure__chevron" size={14} aria-hidden="true" />
          <span>{t("settings.advanced")}</span>
        </button>
        {advancedOpen ? (
          <div id={`${id}-advanced`} className="st-advanced__body">
            <div className="ml-field">
              <label htmlFor={`${id}-inline`}>{t("settings.advanced.inline")}</label>
              <select
                id={`${id}-inline`}
                className="ml-select"
                value={config.inlineTokens}
                aria-describedby={`${id}-inline-hint`}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  if (Number.isFinite(value) && value > 0) setConfig((prev) => ({ ...prev, inlineTokens: value }));
                }}
              >
                {inlineOptions.map((value) => (
                  <option key={value} value={value}>
                    {optionLabel(value, DEFAULT_HARNESS_UI_CONFIG.inlineTokens)}
                  </option>
                ))}
              </select>
              <p id={`${id}-inline-hint`} className="ml-hint">
                {t("settings.advanced.inlineHint")}
              </p>
            </div>
            <div className="ml-field">
              <label htmlFor={`${id}-context`}>{t("settings.advanced.context")}</label>
              <select
                id={`${id}-context`}
                className="ml-select"
                value={webgpu ? WEBGPU_CONTEXT_TOKENS : config.contextTokens}
                disabled={webgpu}
                aria-describedby={`${id}-context-hint`}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  if (Number.isFinite(value) && value > 0) setConfig((prev) => ({ ...prev, contextTokens: value }));
                }}
              >
                {contextOptions.map((value) => (
                  <option key={value} value={value}>
                    {optionLabel(value, DEFAULT_HARNESS_UI_CONFIG.contextTokens)}
                  </option>
                ))}
              </select>
              <p id={`${id}-context-hint`} className="ml-hint">
                {webgpu
                  ? t("settings.advanced.contextWebGpu", { size: tokens(WEBGPU_CONTEXT_TOKENS) })
                  : t("settings.advanced.contextHint")}
              </p>
            </div>
            <Switch
              checked={!config.bypassHarness}
              onChange={(on) => setConfig((prev) => ({ ...prev, bypassHarness: !on }))}
              label={t("settings.advanced.harness")}
              description={t("settings.advanced.harnessHint")}
            />
            <Switch
              checked={config.jsSandboxEnabled}
              onChange={(on) => setConfig((prev) => ({ ...prev, jsSandboxEnabled: on }))}
              label={t("settings.advanced.sandbox")}
              description={t("settings.advanced.sandboxHint")}
            />
            <div className="st-item">
              <div className="st-item__text">
                <p className="ml-hint">{t("settings.advanced.nerdHint")}</p>
              </div>
              <button
                type="button"
                className="ml-btn ml-btn--sm"
                onClick={() => {
                  studio.setUiMode("nerd");
                  onClose();
                }}
              >
                <SquareTerminal size={14} aria-hidden="true" />
                <span>{t("settings.advanced.nerd")}</span>
              </button>
            </div>
            <div className="st-item">
              <div className="st-item__text">
                <p className="ml-hint">{t("settings.advanced.demoHint")}</p>
              </div>
              <button
                type="button"
                className="ml-btn ml-btn--sm"
                onClick={() => {
                  void studio.switchToDemo();
                  onClose();
                }}
              >
                <Play size={14} aria-hidden="true" />
                <span>{t("settings.advanced.demo")}</span>
              </button>
            </div>
            <ConfirmButton
              className="st-confirm"
              tone="danger"
              message={t("settings.advanced.resetConfirm")}
              confirmLabel={t("settings.advanced.resetAction")}
              onConfirm={() => {
                studio.handleResetConfig();
                setStatus(t("settings.advanced.resetDone"));
              }}
              trigger={(open, ref) => (
                <button ref={ref} type="button" className="ml-link ml-link--muted st-reset" onClick={open}>
                  {t("settings.advanced.reset")}
                </button>
              )}
            />
            <p className="ui-visually-hidden" role="status" aria-live="polite">
              {status}
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Data: export this chat, delete all chats, remove all downloaded models (each asks first). */
export function SettingsData({ studio }: SettingsSectionProps): JSX.Element {
  const { t, fmt } = useI18n();
  const [status, setStatus] = useState("");
  // Focus lands on the row's title when its trigger is disabled after the action (nothing left).
  const chatsTitleRef = useRef<HTMLHeadingElement | null>(null);
  const modelsTitleRef = useRef<HTMLHeadingElement | null>(null);
  const chatCount = studio.conversations.length;
  const canExport = studio.activeConversationId !== null && studio.messages.length > 0;
  const models = downloadedModels(studio.cachedModels);
  const modelBytes = totalDownloadedBytes(models);
  const inUse = studio.loadingPresetId !== null || studio.loadedPresetId !== null;

  return (
    <div className="st-section">
      <div className="st-item">
        <div className="st-item__text">
          <h3 className="st-item__title">{t("settings.data.export")}</h3>
          <p className="ml-hint">{canExport ? t("settings.data.exportHint") : t("settings.data.exportNone")}</p>
        </div>
        <button type="button" className="ml-btn ml-btn--sm" disabled={!canExport} onClick={() => studio.downloadConversation()}>
          <Download size={14} aria-hidden="true" />
          <span>{t("common.export")}</span>
        </button>
      </div>

      <ConfirmButton
        className="st-confirm"
        message={t("settings.data.deleteChatsConfirm", { count: chatCount })}
        confirmLabel={t("settings.data.deleteChatsAction")}
        onConfirm={() => {
          studio.deleteAllConversations();
          setStatus(t("settings.data.chatsDeleted"));
        }}
        fallbackFocusRef={chatsTitleRef}
        trigger={(open, ref) => (
          <div className="st-item">
            <div className="st-item__text">
              <h3 ref={chatsTitleRef} tabIndex={-1} className="st-item__title">
                {t("settings.data.deleteChats")}
              </h3>
              <p className="ml-hint">{chatCount > 0 ? t("settings.data.chatCount", { count: chatCount }) : t("settings.data.noChats")}</p>
            </div>
            <button ref={ref} type="button" className="ml-btn ml-btn--sm ml-btn--danger" disabled={chatCount === 0} onClick={open}>
              <Trash2 size={14} aria-hidden="true" />
              <span>{t("common.delete")}</span>
            </button>
          </div>
        )}
      />

      <ConfirmButton
        className="st-confirm"
        message={t("settings.data.removeModelsConfirm", { size: fmt.bytes(modelBytes) })}
        confirmLabel={t("settings.data.removeModelsAction")}
        onConfirm={async () => {
          const result = await studio.deleteAllCachedModels();
          setStatus(result.ok ? t("settings.data.modelsRemoved") : t("settings.data.unloadFirst"));
        }}
        fallbackFocusRef={modelsTitleRef}
        trigger={(open, ref) => (
          <div className="st-item">
            <div className="st-item__text">
              <h3 ref={modelsTitleRef} tabIndex={-1} className="st-item__title">
                {t("settings.data.removeModels")}
              </h3>
              <p className="ml-hint">
                {models.length === 0
                  ? t("model.downloaded.empty")
                  : inUse
                    ? t("settings.data.unloadFirst")
                    : t("settings.data.modelsSize", { size: fmt.bytes(modelBytes) })}
              </p>
            </div>
            <button
              ref={ref}
              type="button"
              className="ml-btn ml-btn--sm ml-btn--danger"
              disabled={models.length === 0 || inUse}
              onClick={open}
            >
              <Trash2 size={14} aria-hidden="true" />
              <span>{t("common.remove")}</span>
            </button>
          </div>
        )}
      />

      {studio.storageEstimate ? (
        <p className="ml-muted">
          {t("model.storage", { used: fmt.bytes(studio.storageEstimate.usage), quota: fmt.bytes(studio.storageEstimate.quota) })}
        </p>
      ) : null}
      <p className="st-status" role="status" aria-live="polite">
        {status}
      </p>
    </div>
  );
}

/** What the Guide tab holds for one language: the text, or that its load failed. */
type GuideState = { locale: Locale; text: string | null; failed: boolean };

/**
 * Guide: docs/guide/<language>.md as Markdown, in the interface language. The file loads when the
 * tab opens (./guide.ts); until then a status line, and after a failed load an error with Retry.
 */
export function SettingsGuide(): JSX.Element {
  const { t, locale } = useI18n();
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<GuideState>(() => ({ locale, text: guideText(locale), failed: false }));

  useEffect(() => {
    let current = true;
    void loadGuide(locale).then(
      (text) => {
        if (current) setLoaded({ locale, text, failed: false });
      },
      () => {
        if (current) setLoaded({ locale, text: null, failed: true });
      },
    );
    return () => {
      current = false;
    };
  }, [locale, attempt]);

  // The language changed since the last load: show what is already here for the new one.
  const state: GuideState = loaded.locale === locale ? loaded : { locale, text: guideText(locale), failed: false };

  if (state.text !== null) {
    return (
      <div className="st-guide" lang={locale}>
        <Markdown text={state.text} />
      </div>
    );
  }
  if (state.failed) {
    return (
      <div className="st-section">
        <p className="ml-hint st-error" role="alert">
          {t("settings.guide.loadFailed")}
        </p>
        <button
          type="button"
          className="ml-btn ml-btn--sm st-reset"
          onClick={() => {
            setLoaded({ locale, text: null, failed: false });
            setAttempt((n) => n + 1);
          }}
        >
          {t("common.retry")}
        </button>
      </div>
    );
  }
  return (
    <p className="ml-hint" role="status">
      {t("common.loading")}
    </p>
  );
}

/**
 * The settings dialog: General (language), Model (current model, auto-load, downloads, storage),
 * Chat (Think, custom instructions, collapsed Advanced: file threshold, context window — fixed at
 * 4K for in-browser models — harness and sandbox switches, Nerd Mode, the scripted demo, defaults), Data (export,
 * delete all chats, remove downloaded models) and Guide (what the app does, its models, thinking).
 */
export function SettingsModal({
  studio,
  onClose,
  onOpenModelPicker,
}: {
  studio: StudioState;
  onClose: () => void;
  onOpenModelPicker: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const prefix = useId();
  const [tab, setTab] = useState<SettingsTab>("general");
  const { refreshCachedModels, refreshStorageEstimate } = studio;

  useEffect(() => {
    void refreshCachedModels();
    void refreshStorageEstimate();
  }, [refreshCachedModels, refreshStorageEstimate]);

  return (
    <Dialog
      open
      onClose={onClose}
      title={t("common.settings")}
      size="md"
      className="st-dialog"
      footer={
        <button type="button" className="ml-btn ml-btn--primary" onClick={onClose}>
          {t("common.done")}
        </button>
      }
    >
      <Tabs<SettingsTab>
        ariaLabel={t("common.settings")}
        idPrefix={prefix}
        value={tab}
        onChange={setTab}
        fitted
        tabs={[
          { id: "general", label: t("settings.general") },
          { id: "model", label: t("settings.model") },
          { id: "chat", label: t("settings.chat") },
          { id: "data", label: t("settings.data") },
          { id: "guide", label: t("settings.guide") },
        ]}
      />
      <div {...tabPanelProps(prefix, tab)} className="st-panel">
        {tab === "general" ? <SettingsGeneral /> : null}
        {tab === "model" ? <SettingsModel studio={studio} onOpenModelPicker={onOpenModelPicker} /> : null}
        {tab === "chat" ? <SettingsChat studio={studio} onClose={onClose} /> : null}
        {tab === "data" ? <SettingsData studio={studio} /> : null}
        {tab === "guide" ? <SettingsGuide /> : null}
      </div>
    </Dialog>
  );
}
