import { TriangleAlert, Undo2 } from "lucide-react";
import { useId, useRef, useState, type JSX, type Ref } from "react";
import { getWebLlmPreset, visiblePresetIdFor } from "../../adapters";
import type { StudioState } from "../../hooks/useStudioState";
import { Ltr, useI18n } from "../../i18n";
import { reloadApp } from "../../lib/appUpdate";
import { cx } from "../ui/utils";
import { rememberLoadAttempt, useLoadConfirm } from "./modelHooks";
import { errorAllowsRetry, errorSuggestsSmaller, needsParallelLoadConfirm } from "./modelUi";
import { OtherTabConfirm } from "./OtherTabNote";
import "./model.css";

export type LoadErrorViewProps = {
  studio: StudioState;
  /** full = launcher (with the "Couldn't load {model}" title); compact = model bar. */
  variant: "full" | "compact";
  /** The preset that failed (for "Try again" and the title); null when unknown. */
  failedPresetId: string | null;
  /** "Try a smaller model" (offered for out-of-memory / lost-GPU errors when given). */
  onSmaller?: () => void;
  /**
   * Starts the load "Try again" / "Back to …" asks for, so the host can follow it (move focus to
   * the progress, close the picker when ready). Default: `handleLoadWebLlm` here.
   */
  onLoad?: (presetId: string) => void;
  /**
   * The error just appeared in front of the user (the host decides with `useIsNew`): its message
   * is announced with role="alert". Read once, when this view mounts, so an old error shown again
   * (another chat, the picker, Nerd Mode) stays quiet. The "load-failed" toast names the model;
   * the alert adds why.
   */
  announce?: boolean;
  /**
   * Receives the first action button: the model bar focuses it when a send needed a model, and the
   * bar and the launcher when focus went down with the progress the error replaced.
   */
  actionRef?: Ref<HTMLButtonElement>;
  /** Receives the view's root (the host tells whether focus went down with it when the view goes away). */
  rootRef?: Ref<HTMLDivElement>;
};

type LoadKey = "retry" | "fallback";
type Action = { key: LoadKey | "smaller" | "reload"; label: JSX.Element | string; onClick: () => void; icon?: JSX.Element };

/** Hand `element` to a ref passed in by the host (object or callback). */
function assignRef<T>(ref: Ref<T> | undefined, element: T | null): void {
  if (typeof ref === "function") ref(element);
  else if (ref) ref.current = element;
}

/**
 * A failed in-browser load: the translated `errors.load.<code>`, "Try again",
 * "Back to {previous model}" when the hook offers a fallback other than the model that failed,
 * "Try a smaller model" for memory errors, and the raw library message behind "Details". The
 * actions form a group named by the error, so focus landing on one says what went wrong.
 * While another tab loads a model, "Try again" and "Back to …" ask first in place of the actions
 * ("Load here anyway" / Cancel, focus back to the button on Cancel). After an app update
 * ("app-updated") the only action is "Reload page": no load can work until the page reloads.
 * Renders nothing without an error.
 */
export function LoadErrorView({
  studio,
  variant,
  failedPresetId,
  onSmaller,
  onLoad,
  announce = false,
  actionRef,
  rootRef,
}: LoadErrorViewProps): JSX.Element | null {
  const { t, rich } = useI18n();
  const messageId = useId();
  const [alert] = useState(announce);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const error = studio.webLlmError;
  const failed = error && failedPresetId ? getWebLlmPreset(failedPresetId) : undefined;
  const failedId = failed ? (visiblePresetIdFor(failed.id) ?? failed.id) : null;
  const fallbackId = studio.fallbackPresetId ? (visiblePresetIdFor(studio.fallbackPresetId) ?? studio.fallbackPresetId) : null;
  // A newer deploy removed the code that loads models: going back to another model fails the same way.
  const updated = error?.code === "app-updated";
  // After a lost GPU the fallback is the model that just failed: "Try again" already reloads it.
  const fallback = error && !updated && fallbackId && fallbackId !== failedId ? getWebLlmPreset(fallbackId) : undefined;
  const retry = failed && error && errorAllowsRetry(error.code) ? failed : undefined;
  // The question lasts while its button would still load the same model.
  const confirm = useLoadConfirm<LoadKey>(
    studio.otherTabLoading !== null,
    (key) => buttons.current.get(key),
    (asked) => asked.presetId === (asked.key === "retry" ? retry : fallback)?.id,
  );
  if (!error) return null;
  const smaller = errorSuggestsSmaller(error.code) && onSmaller ? onSmaller : undefined;

  const load = (presetId: string): void => {
    if (onLoad) {
      onLoad(presetId);
      return;
    }
    rememberLoadAttempt(presetId);
    void studio.handleLoadWebLlm(presetId);
  };
  const press = (key: LoadKey, presetId: string): void => {
    const ask = needsParallelLoadConfirm(presetId, {
      otherTabLoading: studio.otherTabLoading,
      loadingPresetId: studio.loadingPresetId,
      loadedPresetId: studio.loadedPresetId,
    });
    if (ask) confirm.ask(key, presetId);
    else load(presetId);
  };

  const actions: Action[] = [];
  if (updated) actions.push({ key: "reload", label: t("common.reloadPage"), onClick: reloadApp });
  if (retry) actions.push({ key: "retry", label: t("app.error.tryAgain"), onClick: () => press("retry", retry.id) });
  if (fallback) {
    actions.push({
      key: "fallback",
      label: <span>{rich("model.error.backTo", { model: <Ltr>{fallback.shortName}</Ltr> })}</span>,
      icon: <Undo2 className="flip-rtl" size={14} aria-hidden="true" />,
      onClick: () => press("fallback", fallback.id),
    });
  }
  if (smaller) actions.push({ key: "smaller", label: t("model.error.smaller"), onClick: smaller });

  const asked = confirm.pending;
  return (
    <div ref={rootRef} className={cx("ml-callout", "ml-callout--error", `ml-error--${variant}`)}>
      <TriangleAlert className="ml-callout__icon" size={16} aria-hidden="true" />
      <div className="ml-callout__body">
        {variant === "full" && failed ? (
          <p className="ml-callout__title">{rich("model.error.title", { model: <Ltr>{failed.shortName}</Ltr> })}</p>
        ) : null}
        <p id={messageId} className="ml-error__message" role={alert ? "alert" : undefined}>
          {t(`errors.load.${error.code}`)}
        </p>
        {asked ? (
          <OtherTabConfirm
            load={studio.otherTabLoading}
            rootRef={confirm.questionRef}
            onConfirm={() => {
              confirm.close();
              load(asked.presetId);
            }}
            onCancel={confirm.cancel}
          />
        ) : actions.length > 0 ? (
          <div className="ml-actions" role="group" aria-labelledby={messageId}>
            {actions.map((action, index) => (
              <button
                key={action.key}
                ref={(element) => {
                  if (index === 0) assignRef(actionRef, element);
                  if (element) buttons.current.set(action.key, element);
                  else buttons.current.delete(action.key);
                }}
                type="button"
                className="ml-btn ml-btn--sm"
                onClick={action.onClick}
              >
                {action.icon}
                {action.label}
              </button>
            ))}
          </div>
        ) : null}
        {error.detail ? (
          <details className="ml-details">
            <summary>{t("common.details")}</summary>
            <pre dir="ltr">{error.detail}</pre>
          </details>
        ) : null}
      </div>
    </div>
  );
}
