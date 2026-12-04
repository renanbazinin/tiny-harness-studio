import { X } from "lucide-react";
import { useEffect, useId, useRef, type JSX, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { useI18n } from "../../i18n";
import { getTabbable } from "./focus";
import { IconButton } from "./IconButton";
import { isInLayerAbove, isTopLayer, pushLayer, wasTopLayerAtPointerDown } from "./layers";
import { cx, inBody, useIsoLayoutEffect } from "./utils";
import "./ui.css";

/** Width of a dialog on wide screens: sm 420px, md 560px, lg 760px. Under 600px every dialog is a full-screen sheet. */
export type DialogSize = "sm" | "md" | "lg";

export type DialogProps = {
  open: boolean;
  /** Called on Esc, a click on the backdrop and the close button. */
  onClose: () => void;
  /** Translated title (the dialog's accessible name). */
  title: ReactNode;
  /** Optional muted line under the title (the dialog's accessible description). */
  description?: ReactNode;
  size?: DialogSize;
  children?: ReactNode;
  /** Action row at the bottom (buttons align to the inline end). */
  footer?: ReactNode;
  /** Element to focus on open. Default: the first control in the body, then the footer, then the close button. */
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** Keep the title for screen readers only (the close button stays). */
  hideTitle?: boolean;
  /** Extra class on the dialog panel. */
  className?: string;
};

/**
 * Modal dialog (spec §3.3, §8): rendered in a portal on `document.body` with `role="dialog"`,
 * `aria-modal="true"`, labelled by its title and described by `description`.
 *
 * - Focus: moves to `initialFocusRef` or the first control on open, is trapped inside (Tab / Shift+Tab
 *   wrap; menus and popovers opened from inside are allowed) and returns to the opener on close.
 * - Esc closes it, handled on the dialog itself with `preventDefault()` + `stopPropagation()`, so
 *   nothing behind it (e.g. the chat's stop-on-Esc) reacts. An inner component that already handled
 *   Esc (`defaultPrevented`) or an IME composition keeps the dialog open.
 * - A click on the backdrop closes it (not when the press started inside, or closed a menu first).
 * - The page behind does not scroll while it is open.
 * - Under 600px wide it becomes a full-screen sheet; the enter motion is ≤ 180 ms and honours
 *   `prefers-reduced-motion`.
 *
 * Render it conditionally or with `open`; nothing is rendered while closed.
 */
export function Dialog(props: DialogProps): JSX.Element | null {
  if (!props.open) return null;
  return <DialogLayer {...props} />;
}

let scrollLocks = 0;
let savedBodyOverflow = "";

/** Stop the page behind the dialogs from scrolling (counted, so nested dialogs work). */
function lockBodyScroll(): () => void {
  if (typeof document === "undefined") return () => undefined;
  if (scrollLocks === 0) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  scrollLocks += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    scrollLocks -= 1;
    if (scrollLocks === 0) document.body.style.overflow = savedBodyOverflow;
  };
}

function firstFocusTarget(panel: HTMLElement): HTMLElement {
  for (const selector of [".ui-dialog__body", ".ui-dialog__footer"]) {
    const part = panel.querySelector<HTMLElement>(selector);
    const first = part ? getTabbable(part)[0] : undefined;
    if (first) return first;
  }
  return getTabbable(panel)[0] ?? panel;
}

function DialogLayer({
  onClose,
  title,
  description,
  size = "md",
  children,
  footer,
  initialFocusRef,
  hideTitle = false,
  className,
}: DialogProps): JSX.Element {
  const { t } = useI18n();
  const id = useId();
  const titleId = `${id}-title`;
  const descriptionId = `${id}-description`;
  const hasDescription = description !== undefined && description !== null && description !== false;
  const panelRef = useRef<HTMLDivElement | null>(null);
  const backdropPressed = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const initialFocus = useRef(initialFocusRef);

  // Open: layer, scroll lock, initial focus. Close (unmount): restore focus to the opener.
  useIsoLayoutEffect(() => {
    const removeLayer = pushLayer(id);
    const unlockScroll = lockBodyScroll();
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = panelRef.current;
    if (panel) {
      const target = initialFocus.current?.current ?? firstFocusTarget(panel);
      target.focus();
    }
    return () => {
      removeLayer();
      unlockScroll();
      if (opener && opener.isConnected && opener !== document.body) opener.focus({ preventScroll: true });
    };
  }, [id]);

  // Keep focus inside (unless it went to a menu / popover opened above this dialog), and close on
  // Esc when focus fell back to <body> (e.g. the focused control was removed).
  useEffect(() => {
    const onFocusIn = (event: FocusEvent): void => {
      const panel = panelRef.current;
      if (!panel || !isTopLayer(id)) return;
      const target = event.target as Node | null;
      if (!target || panel.contains(target) || isInLayerAbove(target, id)) return;
      firstFocusTarget(panel).focus();
    };
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || !isTopLayer(id)) return;
      const active = document.activeElement;
      if (active && active !== document.body && active !== document.documentElement) return;
      event.preventDefault();
      onCloseRef.current();
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [id]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape") {
      if (event.defaultPrevented || event.nativeEvent.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== "Tab") return;
    const panel = panelRef.current;
    if (!panel) return;
    const tabbable = getTabbable(panel);
    const first = tabbable[0];
    const last = tabbable[tabbable.length - 1];
    if (!first || !last) {
      event.preventDefault();
      panel.focus();
      return;
    }
    const active = document.activeElement;
    const outside = !active || !panel.contains(active);
    if (event.shiftKey) {
      if (active === first || active === panel || outside) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last || outside) {
      event.preventDefault();
      first.focus();
    }
  };

  const content = (
    <div className="ui-dialog-root" data-ui-layer={id} onClick={(event) => event.stopPropagation()}>
      <div
        className="ui-dialog-backdrop"
        aria-hidden="true"
        onPointerDown={(event) => {
          backdropPressed.current = event.button === 0 && wasTopLayerAtPointerDown(id);
        }}
        onClick={() => {
          const pressed = backdropPressed.current;
          backdropPressed.current = false;
          if (pressed) onClose();
        }}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={hasDescription ? descriptionId : undefined}
        tabIndex={-1}
        className={cx("ui-dialog", `ui-dialog--${size}`, className)}
        onKeyDown={onKeyDown}
      >
        <div className={cx("ui-dialog__header", hideTitle && !hasDescription && "ui-dialog__header--bare")}>
          <div className="ui-dialog__heading">
            <h2 id={titleId} className={cx("ui-dialog__title", hideTitle && "ui-visually-hidden")}>
              {title}
            </h2>
            {hasDescription ? (
              <p id={descriptionId} className="ui-dialog__description">
                {description}
              </p>
            ) : null}
          </div>
          <IconButton label={t("common.close")} icon={<X size={16} />} onClick={onClose} className="ui-dialog__close" />
        </div>
        <div className="ui-dialog__body">{children}</div>
        {footer ? <div className="ui-dialog__footer">{footer}</div> : null}
      </div>
    </div>
  );

  return <>{inBody(content)}</>;
}
