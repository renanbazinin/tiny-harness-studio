/**
 * Asks before the model fetches a page (Settings → Web access). Shows the whole address; Deny has
 * focus first, and Esc, the backdrop and the close button deny too. Each page is asked separately.
 */
import { useRef, type JSX } from "react";
import type { StudioState } from "../hooks/useStudioState";
import { Ltr, useI18n } from "../i18n";
import { Dialog } from "./ui";
import "./model/model.css";

export function UrlApprovalDialog({ studio }: { studio: StudioState }): JSX.Element | null {
  const { t } = useI18n();
  const denyRef = useRef<HTMLButtonElement | null>(null);
  const request = studio.urlApproval;
  if (!request) return null;
  const deny = (): void => studio.answerUrlApproval(false);
  return (
    <Dialog
      open
      onClose={deny}
      size="sm"
      title={t("web.approve.title")}
      description={t(request.reader === "jina" ? "web.approve.jina" : "web.approve.browser")}
      initialFocusRef={denyRef}
      footer={
        <>
          <button ref={denyRef} type="button" className="ml-btn" onClick={deny}>
            {t("web.approve.deny")}
          </button>
          <button type="button" className="ml-btn ml-btn--primary" onClick={() => studio.answerUrlApproval(true)}>
            {t("web.approve.allow")}
          </button>
        </>
      }
    >
      <p className="ml-url">
        <Ltr>
          <code>{request.url}</code>
        </Ltr>
      </p>
      <p className="ml-hint">{t("web.approve.warning")}</p>
    </Dialog>
  );
}
