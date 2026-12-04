import { useEffect, useId, useRef, useState, type JSX, type KeyboardEvent, type ReactNode, type Ref, type RefObject } from "react";
import { useI18n } from "../../i18n";
import { cx } from "../ui/utils";
import { focusIsLost, useMountedRef } from "./modelHooks";
import "./model.css";

export type InlineConfirmProps = {
  /** The question ("Remove Gemma 2 2B? …"). */
  message: ReactNode;
  /** Translated label of the confirming button. */
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  /** danger = red confirm button (deleting), primary = accent (downloading). Default danger. */
  tone?: "danger" | "primary";
  /**
   * The confirmed action runs: the confirming button looks disabled (aria-disabled, aria-busy) and
   * ignores presses, but keeps focus (a disabled button would drop it to <body>). Cancel and Esc do
   * nothing meanwhile (Cancel looks disabled too): the action cannot be called back, and closing the
   * row would offer the trigger again while it runs.
   */
  busy?: boolean;
  className?: string;
  /** The row's element (e.g. `useLoadConfirm`'s `questionRef`, to tell whether focus left with it). */
  rootRef?: Ref<HTMLDivElement>;
};

/**
 * Inline "Are you sure?" row: the question, a confirm button and Cancel. Cancel takes focus when it
 * opens (the safe default) and the row is a group named by the question, so screen readers read it
 * on the way in. Esc cancels (not while `busy`), handled here with `preventDefault()` +
 * `stopPropagation()` so a surrounding dialog stays open (spec §3.3).
 */
export function InlineConfirm({
  message,
  confirmLabel,
  onConfirm,
  onCancel,
  tone = "danger",
  busy = false,
  className,
  rootRef,
}: InlineConfirmProps): JSX.Element {
  const { t } = useI18n();
  const messageId = useId();
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    cancelRef.current?.focus();
  }, []);
  const cancel = (): void => {
    if (!busy) onCancel();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
    // Swallowed also while busy: a surrounding dialog must not close under the running action.
    event.preventDefault();
    event.stopPropagation();
    cancel();
  };
  return (
    <div ref={rootRef} className={cx("ml-confirm", className)} role="group" aria-labelledby={messageId} onKeyDown={onKeyDown}>
      <p id={messageId} className="ml-confirm__text">
        {message}
      </p>
      <div className="ml-actions">
        <button
          type="button"
          className={cx("ml-btn", "ml-btn--sm", tone === "danger" ? "ml-btn--danger" : "ml-btn--primary")}
          aria-disabled={busy || undefined}
          aria-busy={busy || undefined}
          onClick={() => {
            if (!busy) onConfirm();
          }}
        >
          {confirmLabel}
        </button>
        <button ref={cancelRef} type="button" className="ml-btn ml-btn--sm" aria-disabled={busy || undefined} onClick={cancel}>
          {t("common.cancel")}
        </button>
      </div>
    </div>
  );
}

export type ConfirmButtonProps = {
  /** Renders the trigger; call `open` from its click handler and attach `ref` so focus can return to it. */
  trigger: (open: () => void, ref: Ref<HTMLButtonElement>) => ReactNode;
  message: ReactNode;
  confirmLabel: string;
  /** Runs the action; the confirm row closes when it settles. */
  onConfirm: () => void | Promise<void>;
  tone?: "danger" | "primary";
  className?: string;
  /**
   * Takes focus when the row closes and the trigger cannot (e.g. "Delete all" is disabled once
   * nothing is left): a nearby heading with tabIndex -1, so focus never falls back to the page.
   */
  fallbackFocusRef?: RefObject<HTMLElement | null>;
};

/**
 * A trigger that turns into an {@link InlineConfirm} row. When the row closes, focus returns to
 * the trigger, or to `fallbackFocusRef` when the trigger is gone or disabled: always after Cancel
 * or Esc; after the confirmed action only while nothing has focus (focus stays on the confirming
 * button while the action runs, and the user may have moved it on meanwhile).
 */
export function ConfirmButton({
  trigger,
  message,
  confirmLabel,
  onConfirm,
  tone,
  className,
  fallbackFocusRef,
}: ConfirmButtonProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const restoreFocus = useRef<"always" | "if-lost" | null>(null);
  const mounted = useMountedRef();

  useEffect(() => {
    const mode = restoreFocus.current;
    if (open || mode === null) return;
    restoreFocus.current = null;
    if (mode === "if-lost" && !focusIsLost()) return;
    const target = triggerRef.current;
    // focus() does nothing on a disabled button: check where focus really went.
    target?.focus();
    if (target && typeof document !== "undefined" && document.activeElement === target) return;
    fallbackFocusRef?.current?.focus();
  }, [open, fallbackFocusRef]);

  if (!open) {
    return (
      <>
        {trigger(() => setOpen(true), (el) => {
          triggerRef.current = el;
        })}
      </>
    );
  }

  const close = (mode: "always" | "if-lost"): void => {
    restoreFocus.current = mode;
    setOpen(false);
  };
  const confirm = (): void => {
    setBusy(true);
    void Promise.resolve()
      .then(onConfirm)
      .catch(() => undefined)
      .finally(() => {
        if (!mounted.current) return;
        setBusy(false);
        close("if-lost");
      });
  };
  return (
    <InlineConfirm
      className={className}
      message={message}
      confirmLabel={confirmLabel}
      tone={tone}
      busy={busy}
      onConfirm={confirm}
      onCancel={() => close("always")}
    />
  );
}
