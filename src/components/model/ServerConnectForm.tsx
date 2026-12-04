import { Check, CircleCheck, Copy, TriangleAlert } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type JSX, type ReactNode } from "react";
import { OPENAI_PROVIDER_PRESETS, type OpenAiProviderPresetId } from "../../adapters";
import { openAiPresetRequiresKey } from "../../hooks/studioLogic";
import type { StudioState } from "../../hooks/useStudioState";
import { Ltr, useI18n } from "../../i18n";
import { useCopyFeedback } from "../../lib/clipboard";
import type { CodedError, ConnectErrorCode, OpenAiUiConfig } from "../../state/types";
import { IconButton, Spinner } from "../ui";
import { cx } from "../ui/utils";
import { useMountedRef } from "./modelHooks";
import {
  CLOUD_PROVIDER_IDS,
  LOCAL_PROVIDER_IDS,
  PROVIDER_NAMES,
  connectErrorField,
  connectHints,
  isLocalServerUrl,
  matchServerModel,
  ollamaCommands,
  serverHost,
  type ConnectHintKey,
  type ShellCommand,
} from "./modelUi";
// ui.css defines .ui-visually-hidden.
import "../ui/ui.css";
import "./model.css";

export type ServerConnectFormProps = {
  studio: StudioState;
  /** After a successful connection, "Start chatting" calls this (e.g. close the picker). */
  onConnected?: () => void;
  /** Show the one-line introduction above the form. */
  intro?: boolean;
};

const isProviderId = (value: string): value is OpenAiProviderPresetId =>
  value === "custom" || OPENAI_PROVIDER_PRESETS.some((p) => p.id === value);

/** "Runs on {host}" (this computer / local network) or "Messages go to {host}" (spec §4.4, [ux#12]). */
function PrivacyLine({ url, id }: { url: string; id?: string }): JSX.Element | null {
  const { rich } = useI18n();
  const host = serverHost(url);
  if (!host) return null;
  const node = <Ltr>{host}</Ltr>;
  return (
    <p id={id} className="ml-hint">
      {isLocalServerUrl(url) ? rich("model.server.runsOn", { host: node }) : rich("model.server.goesTo", { host: node })}
    </p>
  );
}

/** True on Windows, where the PowerShell form of a command is listed first. */
function prefersWindowsShell(): boolean {
  return typeof navigator !== "undefined" && /windows/i.test(navigator.userAgent);
}

/** One command with its shell ("macOS or Linux") and a Copy button; always left-to-right. */
function CommandRow({ shell, command }: ShellCommand): JSX.Element {
  const { t } = useI18n();
  const labelId = useId();
  const [copied, copy] = useCopyFeedback();
  return (
    <div className="ml-command" role="group" aria-labelledby={labelId}>
      <span id={labelId} className="ml-command__label">
        {t(`model.server.shell.${shell}`)}
      </span>
      <div className="ml-command__line">
        <code className="ml-command__code" dir="ltr">
          {command}
        </code>
        <IconButton
          size="sm"
          className="ml-command__copy"
          label={copied ? t("common.copied") : t("common.copy")}
          icon={copied ? <Check size={14} /> : <Copy size={14} />}
          onClick={() => void copy(command)}
        />
      </div>
      <span className="ui-visually-hidden" aria-live="polite">
        {copied ? t("common.copied") : ""}
      </span>
    </div>
  );
}

/**
 * What to do when Ollama blocks this page ([ux#4]): one sentence, then the whole command as one
 * copyable line per shell (PowerShell first on Windows), so nothing has to be pieced together.
 */
export function OllamaSetupHint({ origin, windowsFirst = prefersWindowsShell() }: { origin: string; windowsFirst?: boolean }): JSX.Element {
  const { t } = useI18n();
  return (
    <div className="ml-callout__hint ml-commands">
      <p>{t("model.server.ollamaHint")}</p>
      {ollamaCommands(origin, windowsFirst).map((item) => (
        <CommandRow key={item.shell} shell={item.shell} command={item.command} />
      ))}
    </div>
  );
}

/**
 * Connect an OpenAI-compatible server (spec §4.4, [ux#4]): provider, address, API key (when the
 * provider needs one) and an optional model live in local state until Connect, which calls
 * `connectOpenAi` (validates, lists models, commits, switches backend). On success the served
 * models are offered in a dropdown; on failure the translated error, the provider's fix for
 * unreachable local servers and the raw detail behind "Details".
 */
export function ServerConnectForm({ studio, onConnected, intro = false }: ServerConnectFormProps): JSX.Element {
  const { t, rich } = useI18n();
  const id = useId();
  const mounted = useMountedRef();
  const [draft, setDraft] = useState<OpenAiUiConfig>(() => ({ ...studio.openAiConfig }));
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<{ error: CodedError<ConnectErrorCode>; presetId: string; url: string } | null>(null);
  const [editing, setEditing] = useState(() => !(studio.openAiStatus === "ok" && studio.openAiModels.length > 0));
  const connectedRef = useRef<HTMLDivElement | null>(null);
  const urlRef = useRef<HTMLInputElement | null>(null);
  const keyRef = useRef<HTMLInputElement | null>(null);
  const focusOnChange = useRef<"connected" | "form" | null>(null);
  const focusInvalid = useRef(false);

  const preset = OPENAI_PROVIDER_PRESETS.find((p) => p.id === draft.presetId);
  const requiresKey = openAiPresetRequiresKey(draft.presetId);
  const showKey = requiresKey || draft.presetId === "custom";
  // The field to fix: marked invalid, described by the error and focused when the error appears.
  const invalidField = connectErrorField(failure?.error.code, showKey);

  useEffect(() => {
    const target = focusOnChange.current;
    if (!target) return;
    focusOnChange.current = null;
    if (target === "connected") connectedRef.current?.focus();
    else urlRef.current?.focus();
  }, [editing]);

  useEffect(() => {
    if (!failure || !focusInvalid.current) return;
    focusInvalid.current = false;
    // Other errors keep focus on Connect (still focusable) while the alert explains them.
    if (invalidField === "url") urlRef.current?.focus();
    else if (invalidField === "key") keyRef.current?.focus();
  }, [failure, invalidField]);

  const providerName = (presetId: OpenAiProviderPresetId): string =>
    presetId === "custom" ? t("model.server.custom") : PROVIDER_NAMES[presetId];

  const update = (patch: Partial<OpenAiUiConfig>): void => {
    setDraft((prev) => ({ ...prev, ...patch }));
    if (failure) setFailure(null);
  };

  const onProvider = (value: string): void => {
    if (!isProviderId(value)) return;
    const next = OPENAI_PROVIDER_PRESETS.find((p) => p.id === value);
    setDraft((prev) => ({
      presetId: value,
      baseUrl: next ? next.baseUrl : prev.baseUrl,
      model: "",
      apiKey: "",
    }));
    setFailure(null);
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (pending) return;
    const candidate = draft;
    setPending(true);
    setFailure(null);
    void studio.connectOpenAi(candidate).then((result) => {
      if (result.ok) {
        // The server may not serve the model typed in the form (or only as "name:latest").
        const wanted = candidate.model.trim();
        const match = matchServerModel(wanted, result.models);
        if (match && match !== (wanted || result.models[0])) {
          studio.setOpenAiConfig((prev) => ({ ...prev, model: match }));
        }
      }
      if (!mounted.current) return;
      setPending(false);
      if (result.ok) {
        focusOnChange.current = "connected";
        setEditing(false);
      } else {
        focusInvalid.current = true;
        setFailure({ error: result.error, presetId: candidate.presetId, url: candidate.baseUrl });
      }
    });
  };

  if (!editing) {
    const models = studio.openAiModels;
    const current = studio.openAiConfig.model;
    const options = current && !models.includes(current) ? [current, ...models] : models;
    const selectId = `${id}-served`;
    const use = (): void => {
      if (studio.backendTab !== "openai") studio.switchToOpenAi();
      onConnected?.();
    };
    return (
      <div ref={connectedRef} tabIndex={-1} className="ml-server ml-server--connected">
        <p className="ml-server__status">
          <CircleCheck className="ml-server__ok" size={16} aria-hidden="true" />
          <span>{t("model.server.connected", { count: models.length })}</span>
        </p>
        <div className="ml-field">
          <label htmlFor={selectId}>{t("model.server.model")}</label>
          <select
            id={selectId}
            className="ml-select"
            dir="ltr"
            value={current}
            onChange={(event) => {
              const model = event.target.value;
              studio.setOpenAiConfig((prev) => ({ ...prev, model }));
            }}
          >
            {options.map((model) => (
              <option key={model} value={model}>
                {model}
              </option>
            ))}
          </select>
        </div>
        <PrivacyLine url={studio.openAiConfig.baseUrl} />
        <div className="ml-actions">
          {onConnected || studio.backendTab !== "openai" ? (
            <button type="button" className="ml-btn ml-btn--primary" onClick={use}>
              {t("model.server.done")}
            </button>
          ) : null}
          <button
            type="button"
            className="ml-btn ml-btn--ghost"
            onClick={() => {
              setDraft({ ...studio.openAiConfig });
              focusOnChange.current = "form";
              setEditing(true);
            }}
          >
            {t("model.server.change")}
          </button>
        </div>
      </div>
    );
  }

  const providerId = `${id}-provider`;
  const urlId = `${id}-url`;
  const urlHintId = `${id}-url-hint`;
  const keyId = `${id}-key`;
  const keyNoteId = `${id}-key-note`;
  const modelId = `${id}-model`;
  const modelHintId = `${id}-model-hint`;
  const errorId = `${id}-error`;
  const origin = typeof location !== "undefined" ? location.origin : "";
  const describedBy = (...ids: (string | null | false)[]): string | undefined => ids.filter(Boolean).join(" ") || undefined;
  const hintText = (hint: Exclude<ConnectHintKey, "ollama">): ReactNode => {
    switch (hint) {
      case "cors":
        return rich("errors.connect.hint.cors", {
          origin: (
            <Ltr>
              <code>{origin}</code>
            </Ltr>
          ),
        });
      case "lmstudio":
        return t("errors.connect.hint.lmstudio");
      case "llamacpp":
        return t("errors.connect.hint.llamacpp");
      case "localNetwork":
        return t("errors.connect.hint.localNetwork");
    }
  };

  return (
    <form className="ml-server" onSubmit={onSubmit} noValidate aria-busy={pending || undefined}>
      {intro ? <p className="ml-muted">{t("model.server.intro")}</p> : null}
      <div className="ml-field">
        <label htmlFor={providerId}>{t("model.server.provider")}</label>
        <select id={providerId} className="ml-select" value={draft.presetId} onChange={(event) => onProvider(event.target.value)}>
          <optgroup label={t("model.server.local")}>
            {LOCAL_PROVIDER_IDS.map((pid) => (
              <option key={pid} value={pid}>
                {providerName(pid)}
              </option>
            ))}
          </optgroup>
          <optgroup label={t("model.server.cloud")}>
            {CLOUD_PROVIDER_IDS.map((pid) => (
              <option key={pid} value={pid}>
                {providerName(pid)}
              </option>
            ))}
          </optgroup>
          <option value="custom">{providerName("custom")}</option>
        </select>
      </div>

      <div className="ml-field">
        <label htmlFor={urlId}>{t("model.server.url")}</label>
        <input
          ref={urlRef}
          id={urlId}
          className="ml-input"
          type="url"
          dir="ltr"
          inputMode="url"
          autoComplete="url"
          spellCheck={false}
          placeholder={preset?.baseUrl ?? "http://localhost:8080/v1"}
          value={draft.baseUrl}
          aria-invalid={invalidField === "url" || undefined}
          aria-describedby={describedBy(invalidField === "url" && errorId, serverHost(draft.baseUrl) ? urlHintId : null)}
          onChange={(event) => update({ baseUrl: event.target.value })}
        />
        <PrivacyLine url={draft.baseUrl} id={urlHintId} />
      </div>

      {showKey ? (
        <div className="ml-field">
          <label htmlFor={keyId}>{requiresKey ? t("model.server.apiKey") : t("model.server.apiKeyOptional")}</label>
          <input
            ref={keyRef}
            id={keyId}
            className="ml-input"
            type="password"
            dir="ltr"
            autoComplete="off"
            spellCheck={false}
            value={draft.apiKey}
            aria-invalid={invalidField === "key" || undefined}
            aria-describedby={describedBy(invalidField === "key" && errorId, keyNoteId)}
            onChange={(event) => update({ apiKey: event.target.value })}
          />
          <p id={keyNoteId} className="ml-hint">
            {t("model.server.keyNote")}
          </p>
        </div>
      ) : null}

      <div className="ml-field">
        <label htmlFor={modelId}>{t("model.server.model")}</label>
        <input
          id={modelId}
          className="ml-input"
          dir="ltr"
          autoComplete="off"
          spellCheck={false}
          placeholder={preset?.defaultModel}
          value={draft.model}
          aria-describedby={modelHintId}
          onChange={(event) => update({ model: event.target.value })}
        />
        <p id={modelHintId} className="ml-hint">
          {t("model.server.modelHint")}
        </p>
      </div>

      {failure ? (
        <div className="ml-callout ml-callout--error" role="alert">
          <TriangleAlert className="ml-callout__icon" size={16} aria-hidden="true" />
          <div className="ml-callout__body">
            <p id={errorId}>{t(`errors.connect.${failure.error.code}`, failure.error.params)}</p>
            {connectHints(failure.error.code, failure.presetId, failure.url).map((hint) =>
              hint === "ollama" ? (
                <OllamaSetupHint key={hint} origin={origin} />
              ) : (
                <p key={hint} className="ml-callout__hint">
                  {hintText(hint)}
                </p>
              ),
            )}
            {failure.error.detail ? (
              <details className="ml-details">
                <summary>{t("common.details")}</summary>
                <pre dir="ltr">{failure.error.detail}</pre>
              </details>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="ml-actions">
        {/* aria-disabled, not disabled: focus stays on the button while connecting (onSubmit ignores repeats). */}
        <button type="submit" className={cx("ml-btn", "ml-btn--primary")} aria-disabled={pending || undefined}>
          {pending ? (
            <>
              <Spinner size={14} label="" />
              <span>{t("model.server.connecting")}</span>
            </>
          ) : (
            t("common.connect")
          )}
        </button>
      </div>
    </form>
  );
}
