/**
 * Why an assistant reply failed (spec §5.1): icon, translated headline (`errors.chat.<code>`), the
 * raw English detail behind "Details", and Retry / Regenerate on the last assistant message.
 */
import { CircleAlert, TriangleAlert, CircleSlash, RefreshCw } from "lucide-react";
import type { JSX } from "react";
import { useI18n } from "../../i18n";
import type { ErrorView } from "./messageLogic";
import "./message.css";

export type ErrorCalloutProps = {
  view: ErrorView;
  /** Shown only on the last assistant message (spec §5.2, ux#13). */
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
  const Icon = view.tone === "neutral" ? CircleSlash : view.tone === "warn" ? TriangleAlert : CircleAlert;
  return (
    <div className={`msg-callout msg-callout--${view.tone}`} role={announce ? "alert" : undefined}>
      <Icon size={16} className="msg-callout__icon" aria-hidden="true" />
      <div className="msg-callout__body">
        <p className="msg-callout__title">{t(`errors.chat.${view.code}`, view.params)}</p>
        {onAction || view.detail ? (
          <div className="msg-callout__actions">
            {onAction ? (
              <button type="button" className="msg-btn msg-btn--solid" onClick={onAction} disabled={busy}>
                <RefreshCw size={14} aria-hidden="true" />
                <span>{t(view.action === "regenerate" ? "common.regenerate" : "common.retry")}</span>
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
