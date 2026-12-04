/**
 * Why an assistant reply failed: icon, translated headline (`errors.chat.<code>`), the
 * raw English detail behind "Details", and Retry / Regenerate on the last assistant message. A reply
 * that failed because the app was updated offers "Reload page" instead while this page is out of
 * date; once reloaded, the page has the new code, so the same reply offers Retry.
 */
import { CircleAlert, TriangleAlert, CircleSlash, RefreshCw } from "lucide-react";
import type { JSX } from "react";
import { useI18n, type MessageKey } from "../../i18n";
import { reloadApp } from "../../lib/appUpdate";
import { useAppUpdated } from "../../lib/useAppUpdate";
import type { ErrorView } from "./messageLogic";
import "./message.css";

const ACTION_LABELS: Readonly<Record<ErrorView["action"], MessageKey>> = {
  retry: "common.retry",
  regenerate: "common.regenerate",
  reload: "common.reloadPage",
};

export type ErrorCalloutProps = {
  view: ErrorView;
  /** Shown only on the last assistant message. */
  onAction?: () => void;
  /** A reply is generating somewhere: the action is disabled. */
  busy?: boolean;
  /**
   * The error just happened in front of the user (the reply finished while mounted): announce it
   * with role="alert". Old errors in a reopened chat stay quiet.
   */
  announce?: boolean;
};

export function ErrorCallout({ view, onAction, busy = false, announce = false }: ErrorCalloutProps): JSX.Element {
  const { t } = useI18n();
  const updated = useAppUpdated();
  // This page is not out of date (the message is from before a reload, or from another tab): a retry can work.
  const action = view.action === "reload" && !updated ? "retry" : view.action;
  const Icon = view.tone === "neutral" ? CircleSlash : view.tone === "warn" ? TriangleAlert : CircleAlert;
  return (
    <div className={`msg-callout msg-callout--${view.tone}`} role={announce ? "alert" : undefined}>
      <Icon size={16} className="msg-callout__icon" aria-hidden="true" />
      <div className="msg-callout__body">
        <p className="msg-callout__title">{t(`errors.chat.${view.code}`, view.params)}</p>
        {onAction || view.detail ? (
          <div className="msg-callout__actions">
            {onAction ? (
              <button
                type="button"
                className="msg-btn msg-btn--solid"
                onClick={action === "reload" ? reloadApp : onAction}
                disabled={busy}
              >
                <RefreshCw size={14} aria-hidden="true" />
                <span>{t(ACTION_LABELS[action])}</span>
              </button>
            ) : null}
            {view.detail ? (
              <details className="msg-details">
                <summary className="msg-details__summary">{t("common.details")}</summary>
                <div className="msg-details__body" dir="ltr">
                  {view.detail}
                </div>
              </details>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
