/**
 * Small hooks and session memory shared by the model components.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type Ref, type RefCallback, type RefObject } from "react";
import { isModalOpen } from "../../lib/modal";
import { isMeteredConnection, type ConnectionLike } from "./modelUi";

/** Current time, refreshed every `intervalMs` while `active` (a leaf ticker: only its owner re-renders). */
export function useNow(intervalMs: number, active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs, active]);
  return now;
}

/** `ref.current` is true while the component is mounted (for async handlers). */
export function useMountedRef(): RefObject<boolean> {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}

const PULSE_MS = 1_600;

/**
 * Attention pulse for `modelAttention`: 0 normally; 1 or 2 (alternating, so the CSS
 * animation restarts) for a moment after each change. Never pulses for the initial value.
 */
export function useAttentionPulse(signal: number): 0 | 1 | 2 {
  const previous = useRef(signal);
  const [pulse, setPulse] = useState<0 | 1 | 2>(0);
  useEffect(() => {
    if (signal === previous.current) return undefined;
    previous.current = signal;
    setPulse((p) => (p === 1 ? 2 : 1));
    const id = window.setTimeout(() => setPulse(0), PULSE_MS);
    return () => window.clearTimeout(id);
  }, [signal]);
  return pulse;
}

/**
 * True on the render where `value` (e.g. an error object) is new to this component: it changed
 * after the component mounted and differs from what the previous commit saw. Hosts pass it to a
 * view as `announce` (role="alert"), so an error that appears in front of the user is announced
 * once, and the same error shown again later (another chat, the picker, a remount) stays quiet.
 */
export function useIsNew<T>(value: T | null): boolean {
  const seen = useRef(value);
  const isNew = value !== null && value !== seen.current;
  useEffect(() => {
    if (value !== null) seen.current = value;
  }, [value]);
  return isNew;
}

/** Focus `target` when `signal` changes (not initially, not while a dialog is open). */
export function useAttentionFocus(signal: number, target: RefObject<HTMLElement | null>): void {
  const previous = useRef(signal);
  useEffect(() => {
    if (signal === previous.current) return;
    previous.current = signal;
    if (isModalOpen()) return;
    target.current?.focus();
  }, [signal, target]);
}

/** Focus is nowhere in particular: on <body>, where browsers put it when the focused element goes away. */
export function focusIsLost(): boolean {
  if (typeof document === "undefined") return false;
  const active = document.activeElement;
  return active === null || active === document.body;
}

/** Focus is on `element` or inside it (false for no element). */
export function hasFocusWithin(element: HTMLElement | null | undefined): boolean {
  if (!element || typeof document === "undefined") return false;
  const active = document.activeElement;
  return active !== null && element.contains(active);
}

/** Hand `node` to `ref` (an object or a callback); returns what takes it back. */
function attachRef<T>(ref: Ref<T> | undefined, node: T): (() => void) | undefined {
  if (!ref) return undefined;
  if (typeof ref === "function") {
    const cleanup = ref(node);
    return typeof cleanup === "function" ? cleanup : () => void ref(null);
  }
  ref.current = node;
  return () => {
    ref.current = null;
  };
}

/** One ref callback for several refs (objects or callbacks, with their cleanups). */
export function mergeRefs<T>(...refs: ReadonlyArray<Ref<T> | undefined>): RefCallback<T> {
  return (node) => {
    if (node === null) return undefined;
    const undo = refs.map((ref) => attachRef(ref, node));
    return () => {
      for (const take of undo) take?.();
    };
  };
}

/** {@link mergeRefs}, the same callback while the refs are the same (an element keeps its refs across renders). */
export function useMergedRefs<T>(...refs: ReadonlyArray<Ref<T> | undefined>): RefCallback<T> {
  // The refs themselves are the dependencies (as many at each call site on every render).
  return useMemo(() => mergeRefs(...refs), refs);
}

export type FocusDeparture = {
  /** For the element's `ref`. */
  ref: RefCallback<HTMLElement>;
  /** The element while it is in the document. */
  element: RefObject<HTMLElement | null>;
  /** Set when the element left the document with focus in it (the reader resets it). */
  focusWentDown: RefObject<boolean>;
};

/**
 * Tracks an element that may leave the document while it has focus (a question, a progress bar):
 * once it has left, `focusWentDown.current` tells whether focus went down with it. React runs a
 * ref's cleanup just before it removes the element, while focus is still where the user left it;
 * afterwards, focus on <body> cannot tell "it was in there" from "the user had clicked elsewhere".
 */
export function useFocusDeparture(): FocusDeparture {
  const element = useRef<HTMLElement | null>(null);
  const focusWentDown = useRef(false);
  const ref = useCallback<RefCallback<HTMLElement>>((node) => {
    if (node === null) return undefined;
    element.current = node;
    focusWentDown.current = false;
    return () => {
      focusWentDown.current = hasFocusWithin(node);
      if (element.current === node) element.current = null;
    };
  }, []);
  return { ref, element, focusWentDown };
}

export type FocusDepartures = {
  /** For the `ref` of each part that may be replaced (one stable callback for all of them). */
  ref: RefCallback<HTMLElement>;
  /** Whether focus went down with one of the parts since the last call, which forgets it. */
  take: () => boolean;
};

/**
 * {@link useFocusDeparture} for the parts of a container that stays on screen while what it shows
 * changes (the model bar's progress, error and buttons; the launcher's blocks): `ref` goes on each
 * part that may be replaced, and after the commit that replaced one, `take()` tells whether focus
 * went down with it. The host then moves focus only if it is lost now (on <body>), so focus the user
 * put elsewhere, or that something else placed in the same commit, stays where it is. A part attached
 * again without leaving (StrictMode detaches and attaches refs on mount) does not count.
 */
export function useFocusDepartures(): FocusDepartures {
  const [gone] = useState(() => new Set<HTMLElement>());
  const ref = useCallback<RefCallback<HTMLElement>>(
    (node) => {
      if (node === null) return undefined;
      gone.delete(node);
      return () => {
        if (hasFocusWithin(node)) gone.add(node);
      };
    },
    [gone],
  );
  const take = useCallback((): boolean => {
    const wentDown = gone.size > 0;
    gone.clear();
    return wentDown;
  }, [gone]);
  return useMemo(() => ({ ref, take }), [ref, take]);
}

/** A press that asks first: which control asked (`key`) and the model it loads. */
export type AskedLoad<K extends string> = Readonly<{ key: K; presetId: string }>;

export type LoadConfirm<K extends string> = {
  /** The question on screen (null when not asking, and as soon as it no longer applies). */
  pending: AskedLoad<K> | null;
  /** Ask before control `key` loads `presetId`. */
  ask: (key: K, presetId: string) => void;
  /** Cancel or Esc: close and give focus back to the control that asked. */
  cancel: () => void;
  /** "Load here anyway": close without moving focus (the host starts the load and places focus). */
  close: () => void;
  /**
   * The question's root element (OtherTabConfirm's `rootRef`): when the question closes by itself,
   * focus comes back to the control only if it was in the question as the question went away.
   */
  questionRef: RefCallback<HTMLElement>;
};

/**
 * State of an in-place "Load here anyway?" question (see `needsParallelLoadConfirm`) that replaces
 * the control that asked. `trigger(key)` returns that control's element, so Cancel / Esc can give
 * focus back to it. The question closes by itself once `asking` turns false (the other tab's load
 * ended) or `applies(pending)` does not hold (its control went away): the control works normally
 * again, and gets focus back (without scrolling) only when focus went down with the question, not
 * when the user had already moved on (a click elsewhere puts focus on <body> too), nor when another
 * question closing at the same time had it. The host hands `questionRef` to the question.
 */
export function useLoadConfirm<K extends string>(
  asking: boolean,
  trigger: (key: K) => HTMLElement | null | undefined,
  applies: (asked: AskedLoad<K>) => boolean = () => true,
): LoadConfirm<K> {
  const [asked, setAsked] = useState<AskedLoad<K> | null>(null);
  const restore = useRef<{ key: K; always: boolean } | null>(null);
  const question = useFocusDeparture();
  const pending = asked !== null && asking && applies(asked) ? asked : null;

  // The question no longer applies: drop it (the control is already back on screen).
  useEffect(() => {
    if (asked === null || pending !== null) return;
    restore.current = { key: asked.key, always: false };
    setAsked(null);
  }, [asked, pending]);

  // Give focus back to the control once it is rendered again: after Cancel always; after the
  // question closed by itself only when focus went down with it and nothing has taken focus since.
  useEffect(() => {
    const target = restore.current;
    if (target === null) return;
    restore.current = null;
    const wentDown = question.focusWentDown.current;
    question.focusWentDown.current = false;
    const element = trigger(target.key);
    if (!element) return;
    if (target.always) element.focus();
    // The control is back where the question was: no need to scroll the page to it.
    else if (wentDown && focusIsLost()) element.focus({ preventScroll: true });
  });

  return {
    pending,
    questionRef: question.ref,
    ask: (key, presetId) => {
      restore.current = null;
      question.focusWentDown.current = false;
      setAsked({ key, presetId });
    },
    cancel: () => {
      if (asked !== null) restore.current = { key: asked.key, always: true };
      setAsked(null);
    },
    close: () => {
      restore.current = null;
      setAsked(null);
    },
  };
}

// ---------------------------------------------------------------------------
// Session memory
// ---------------------------------------------------------------------------

let lastLoadAttempt: string | null = null;

/**
 * Remember the preset of the latest load. The hook clears `loadingPresetId` when a load fails and
 * does not say which preset failed, so "Try again" and "Couldn't load {model}" read it from here.
 */
export function rememberLoadAttempt(presetId: string | null | undefined): void {
  if (presetId) lastLoadAttempt = presetId;
}

export function recallLoadAttempt(): string | null {
  return lastLoadAttempt;
}

/** Tests: forget the remembered load. */
export function forgetLoadAttempt(): void {
  lastLoadAttempt = null;
}

/** Keep {@link rememberLoadAttempt} current from the hook's `loadingPresetId`. */
export function useRememberLoadAttempt(loadingPresetId: string | null): void {
  useEffect(() => {
    rememberLoadAttempt(loadingPresetId);
  }, [loadingPresetId]);
}

let largeDownloadsConfirmed = false;

/** The user already said yes to a large download on a metered connection (asked once per session). */
export function largeDownloadConfirmed(): boolean {
  return largeDownloadsConfirmed;
}

export function confirmLargeDownloads(): void {
  largeDownloadsConfirmed = true;
}

/** Tests: forget the answer. */
export function forgetLargeDownloads(): void {
  largeDownloadsConfirmed = false;
}

type NetworkInformationLike = NonNullable<ConnectionLike> & {
  addEventListener?: (type: "change", listener: () => void) => void;
  removeEventListener?: (type: "change", listener: () => void) => void;
};

function readConnection(): NetworkInformationLike | null {
  if (typeof navigator === "undefined") return null;
  const connection = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  return connection ?? null;
}

/** Data saver or a slow cellular connection (`navigator.connection`); false where unknown. */
export function useMeteredConnection(): boolean {
  const [metered, setMetered] = useState(false);
  useEffect(() => {
    const connection = readConnection();
    const update = (): void => setMetered(isMeteredConnection(connection));
    update();
    connection?.addEventListener?.("change", update);
    return () => connection?.removeEventListener?.("change", update);
  }, []);
  return metered;
}
