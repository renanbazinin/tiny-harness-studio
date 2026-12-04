import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type JSX,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from "react";
import { useFloating, type FloatingAlign } from "./floating";
import { getTabbable } from "./focus";
import { isInLayerAbove, pushLayer } from "./layers";
import { cx, inBody, useIsoLayoutEffect } from "./utils";
import "./ui.css";

/** Spread these on the trigger button. */
export type PopoverTriggerProps = {
  ref: Ref<HTMLButtonElement>;
  id: string;
  "aria-haspopup": "dialog";
  "aria-expanded": boolean;
  "aria-controls": string | undefined;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
};

export type PopoverProps = {
  /** Translated accessible name of the popover (e.g. "Reply details"). */
  label: string;
  /** Renders the trigger button; spread the given props on it. */
  trigger: (props: PopoverTriggerProps) => ReactNode;
  /** Content, or a render function that gets `close()` (e.g. for a "Copy" button that closes it). */
  children: ReactNode | ((api: { close: () => void }) => ReactNode);
  /** Line up with the trigger's inline start (default) or end edge; mirrors in RTL. */
  align?: FloatingAlign;
  /** Extra class on the popover panel. */
  className?: string;
  /** Open on first render (tests and previews). */
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
};

/**
 * Click-to-open details panel (non-modal `role="dialog"`), e.g. a message's metrics. Opens on click /
 * Enter / Space and takes focus so it can be read and closed from the keyboard; closes on Esc
 * (returning focus to the trigger, and stopping there), a click outside, or when focus leaves it.
 * Tab moves through its controls and then on to whatever follows the trigger.
 */
export function Popover({ label, trigger, children, align = "start", className, defaultOpen = false, onOpenChange }: PopoverProps): JSX.Element {
  const id = useId();
  const triggerId = `${id}-trigger`;
  const panelId = `${id}-popover`;
  const [open, setOpen] = useState(defaultOpen);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  }, []);
  const closeAndRestore = useCallback(() => close(true), [close]);

  useFloating({ open, anchorRef: triggerRef, floatingRef: panelRef, align });

  useIsoLayoutEffect(() => (open ? pushLayer(id) : undefined), [open, id]);

  useIsoLayoutEffect(() => {
    if (open) panelRef.current?.focus({ preventScroll: true });
  }, [open]);

  const reported = useRef(open);
  useEffect(() => {
    if (reported.current === open) return;
    reported.current = open;
    onOpenChangeRef.current?.(open);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      if (isInLayerAbove(target, id)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open, id]);

  const triggerProps: PopoverTriggerProps = {
    ref: triggerRef,
    id: triggerId,
    "aria-haspopup": "dialog",
    "aria-expanded": open,
    "aria-controls": open ? panelId : undefined,
    onClick: () => {
      if (open) close(false);
      else setOpen(true);
    },
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape") {
      if (event.nativeEvent.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key !== "Tab") return;
    const panel = panelRef.current;
    if (!panel) return;
    const tabbable = getTabbable(panel);
    const first = tabbable[0];
    const last = tabbable[tabbable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey) {
      if (!first || active === panel || active === first) {
        event.preventDefault();
        close(true);
      }
    } else if (!last || active === last) {
      // Back on the trigger, the browser's own Tab moves on to what follows it.
      close(true);
    }
  };

  const onBlur = (event: FocusEvent<HTMLDivElement>): void => {
    const next = event.relatedTarget as Node | null;
    // Focus moving to nowhere (window blur, a click on a non-focusable spot) keeps it open.
    if (!next) return;
    if (panelRef.current?.contains(next) || triggerRef.current?.contains(next) || isInLayerAbove(next, id)) return;
    setOpen(false);
  };

  const panel = open ? (
    <div
      ref={panelRef}
      id={panelId}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      data-ui-layer={id}
      className={cx("ui-floating", "ui-popover", className)}
      onKeyDown={onKeyDown}
      onBlur={onBlur}
      onClick={(event) => event.stopPropagation()}
    >
      {typeof children === "function" ? children({ close: closeAndRestore }) : children}
    </div>
  ) : null;

  return (
    <>
      {trigger(triggerProps)}
      {panel ? inBody(panel) : null}
    </>
  );
}
