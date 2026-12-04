/**
 * Toast stack (spec §6.5): bottom-centre above the composer, newest 3, auto-hide after 5 s (errors
 * 8 s), paused while the pointer is over the stack or focus is inside it, `aria-live="polite"`.
 * Items come from the state hook's `toasts` and from local UI toasts (`useLocalToasts`), built by
 * `useStudioToastViews` (studioToasts.tsx) for the chat view and Nerd Mode.
 *
 * Focus (spec §3.3): a toast that goes away with focus in it (its close button, its action, a newer
 * toast pushing it out or replacing it) hands focus to the close button of the toast now in its
 * place, or, with none left, to the host (`onFocusLost`), instead of dropping it to <body>. Close,
 * not the action, which a second Enter would run. Only while focus is lost and no dialog is open: an
 * action that opens one (Choose a model) leaves focus to it. A timeout cannot take focus down: the
 * timers stop while focus is inside the stack.
 */
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type JSX, type ReactNode, type RefCallback } from "react";
import { useI18n, type MessageKey, type TranslateVars } from "../../i18n";
import { isModalOpen } from "../../lib/modal";
import { focusIsLost, hasFocusWithin } from "../model/modelHooks";
import { IconButton } from "../ui";
import { focusIndexAfterRemoval, toastDuration, visibleToasts, type ToastTone } from "./logic";
import "./Toasts.css";

/** One toast, ready to render. */
export type ToastView = {
  id: string;
  tone: ToastTone;
  /** When it was raised (ordering: oldest first, newest at the bottom). */
  at: number;
  message: ReactNode;
  /** Optional second line (muted). */
  detail?: ReactNode;
  action?: { label: string; onClick: () => void };
  onDismiss: () => void;
};

/** A toast raised by the shell itself (upload failed, …). */
export type LocalToast = { id: string; tone: ToastTone; key: MessageKey; vars?: TranslateVars; at: number };

/** Raise a local toast. Stable. */
export type PushToast = (tone: ToastTone, key: MessageKey, vars?: TranslateVars) => void;

/** Local UI toasts: `[toasts, push, dismiss]` (push / dismiss are stable). Keeps the newest 3. */
export function useLocalToasts(): [LocalToast[], PushToast, (id: string) => void] {
  const [toasts, setToasts] = useState<LocalToast[]>([]);
  const counter = useRef(0);
  const push = useCallback<PushToast>((tone, key, vars) => {
    counter.current += 1;
    const toast: LocalToast = { id: `local-${counter.current}`, tone, key, at: Date.now(), ...(vars ? { vars } : {}) };
    // One toast per message: a repeated failure replaces the older copy instead of stacking.
    setToasts((prev) => [...prev.filter((item) => item.key !== key), toast].slice(-3));
  }, []);
  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);
  return [toasts, push, dismiss];
}

const TONE_ICONS: Readonly<Record<ToastTone, typeof Info>> = {
  info: Info,
  success: CircleCheck,
  warn: TriangleAlert,
  error: CircleAlert,
};

type ToastRowProps = {
  item: ToastView;
  paused: boolean;
  /** The row leaves the document with focus in it (called with its id, just before it goes). */
  onLeaveWithFocus: (id: string) => void;
};

function ToastRow({ item, paused, onLeaveWithFocus }: ToastRowProps): JSX.Element {
  const { t } = useI18n();
  const dismissRef = useRef(item.onDismiss);
  dismissRef.current = item.onDismiss;
  const leaveRef = useRef(onLeaveWithFocus);
  leaveRef.current = onLeaveWithFocus;
  const remaining = useRef(toastDuration(item.tone));

  useEffect(() => {
    if (paused) return undefined;
    const started = Date.now();
    const timer = window.setTimeout(() => dismissRef.current(), remaining.current);
    return () => {
      window.clearTimeout(timer);
      // Resume with the time that was left (at least a second, so it can still be read).
      remaining.current = Math.max(1000, remaining.current - (Date.now() - started));
    };
  }, [paused]);

  // React runs a ref's cleanup just before it removes the element, while focus is still in it. The
  // row's id never changes (it is the row's key), so the cleanup runs only when the row goes.
  const id = item.id;
  const rowRef = useCallback<RefCallback<HTMLLIElement>>(
    (node) => {
      if (node === null) return undefined;
      return () => {
        if (hasFocusWithin(node)) leaveRef.current(id);
      };
    },
    [id],
  );

  const Icon = TONE_ICONS[item.tone];
  return (
    <li ref={rowRef} className={`cv-toast cv-toast--${item.tone}`}>
      <Icon size={16} className="cv-toast__icon" aria-hidden="true" />
      <div className="cv-toast__body">
        <p className="cv-toast__message">{item.message}</p>
        {item.detail ? <p className="cv-toast__detail">{item.detail}</p> : null}
      </div>
      {item.action ? (
        <button type="button" className="cv-toast__action" onClick={item.action.onClick}>
          {item.action.label}
        </button>
      ) : null}
      <IconButton
        size="sm"
        label={t("common.close")}
        icon={<X size={14} />}
        className="cv-toast__close"
        onClick={item.onDismiss}
      />
    </li>
  );
}

export type ToastsProps = {
  items: readonly ToastView[];
  /**
   * The last toast went away with focus in it and nothing has focus now: the host places focus (the
   * composer). Not called while a dialog is open, or when focus had moved on.
   */
  onFocusLost?: () => void;
};

/** The stack. Always rendered (an empty live region), so new toasts are announced. */
export function Toasts({ items, onFocusLost }: ToastsProps): JSX.Element {
  const { t } = useI18n();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const shown = visibleToasts(items);
  const paused = hovered || focused;
  const empty = shown.length === 0;
  const rootRef = useRef<HTMLDivElement | null>(null);

  // The last toast went away under the pointer (or with focus inside): no leave / blur event follows.
  useEffect(() => {
    if (!empty) return;
    setHovered(false);
    setFocused(false);
  }, [empty]);

  // A toast went away with focus in it (see the file comment): focus moves to the close button of
  // the toast now at its place in the stack (the next one moved up; after the newest, the one before
  // it), else the host places it. Once, after the commit that removed the toast.
  const shownIds = useRef<readonly string[]>([]);
  const leftWithFocus = useRef<string | null>(null);
  const onLeaveWithFocus = useCallback((id: string): void => {
    leftWithFocus.current = id;
  }, []);
  useEffect(() => {
    const before = shownIds.current;
    shownIds.current = shown.map((item) => item.id);
    const gone = leftWithFocus.current;
    leftWithFocus.current = null;
    if (gone !== null && focusIsLost() && !isModalOpen()) {
      const closeButtons = Array.from(rootRef.current?.querySelectorAll<HTMLElement>(".cv-toast__close") ?? []);
      const next = focusIndexAfterRemoval(before.indexOf(gone), closeButtons.length);
      const target = next === null ? undefined : closeButtons[next];
      if (target) target.focus({ preventScroll: true });
      else onFocusLost?.();
    }
    // Focus left the stack without a blur event (it went down with a toast, or into the dialog an
    // action opened): the toasts that are left time out again.
    if (focused && !hasFocusWithin(rootRef.current)) setFocused(false);
  });

  return (
    <div
      ref={rootRef}
      className="cv-toasts"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      <ol className="cv-toasts__list" aria-live="polite" aria-relevant="additions text" aria-label={t("chat.toast.region")}>
        {shown.map((item) => (
          <ToastRow key={item.id} item={item} paused={paused} onLeaveWithFocus={onLeaveWithFocus} />
        ))}
      </ol>
    </div>
  );
}
