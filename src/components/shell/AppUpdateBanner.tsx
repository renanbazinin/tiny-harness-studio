/**
 * "This page is out of date: the app was updated." with "Reload page" and Close, below the header
 * of the chat view and the top bar of Nerd Mode, once the page failed to load its own code after a
 * deploy (src/lib/appUpdate.ts). A status region, always rendered (empty until then), so the
 * message is announced without taking focus. Close hides it in both views for the rest of the
 * page's life; error messages about the update still offer the reload. While a reply is generating
 * (`busy`), "Reload page", which would cut the reply off, looks disabled and does nothing
 * (aria-disabled: it keeps focus); Close still works.
 *
 * Focus: Close takes the banner away with focus on it. The host then places focus (`onFocusLost`:
 * the composer) instead of letting it drop to the page, where a keyboard user would have to start
 * over from the top; not while a dialog is open.
 */
import { RefreshCw, X } from "lucide-react";
import { useEffect, useRef, type JSX } from "react";
import { useI18n } from "../../i18n";
import { dismissAppUpdateBanner, reloadApp } from "../../lib/appUpdate";
import { isModalOpen } from "../../lib/modal";
import { useAppUpdateBannerShown } from "../../lib/useAppUpdate";
import { focusIsLost, hasFocusWithin } from "../model/modelHooks";
import { IconButton } from "../ui";
import "./AppUpdateBanner.css";

export type AppUpdateBannerProps = {
  /** A reply is generating: "Reload page" is disabled (a reload would cut the reply off). */
  busy?: boolean;
  /** Close took the banner away with focus in it and nothing has focus now: the host places it. */
  onFocusLost?: () => void;
};

export function AppUpdateBanner({ busy = false, onFocusLost }: AppUpdateBannerProps): JSX.Element {
  const { t } = useI18n();
  const shown = useAppUpdateBannerShown();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const closedWithFocus = useRef(false);

  // After the commit that removed the banner, once.
  useEffect(() => {
    if (shown || !closedWithFocus.current) return;
    closedWithFocus.current = false;
    if (focusIsLost() && !isModalOpen()) onFocusLost?.();
  }, [shown, onFocusLost]);

  const close = (): void => {
    closedWithFocus.current = hasFocusWithin(rootRef.current);
    dismissAppUpdateBanner();
  };

  return (
    <div ref={rootRef} className="cv-update-region" role="status">
      {shown ? (
        <div className="cv-update">
          <RefreshCw size={16} className="cv-update__icon" aria-hidden="true" />
          <p className="cv-update__message">{t("app.update.banner")}</p>
          {/* aria-disabled, not disabled, while a reply runs: the button keeps focus. */}
          <button
            type="button"
            className="btn btn-sm btn-primary cv-update__reload"
            aria-disabled={busy || undefined}
            onClick={() => {
              if (!busy) reloadApp();
            }}
          >
            {t("common.reloadPage")}
          </button>
          <IconButton size="sm" label={t("common.close")} icon={<X size={14} />} className="cv-update__close" onClick={close} />
        </div>
      ) : null}
    </div>
  );
}
