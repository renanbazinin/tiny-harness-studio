/**
 * Media-query hooks. SSR-safe: without `window.matchMedia` (server rendering, Node tests) every query
 * reports `false`, and the client re-renders with the real value as soon as it subscribes.
 *
 * ```tsx
 * const coarse = usePointerCoarse();        // touch screen: Enter inserts a newline
 * const narrow = useMediaQuery("(max-width: 899.98px)");
 * ```
 */
import { useCallback, useSyncExternalStore } from "react";

type LegacyMediaQueryList = MediaQueryList & {
  addListener?: (listener: () => void) => void;
  removeListener?: (listener: () => void) => void;
};

function queryList(query: string): LegacyMediaQueryList | null {
  try {
    return typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(query) : null;
  } catch {
    // An invalid query throws in some browsers: treat it as never matching.
    return null;
  }
}

/** Current result of a media query (false without a DOM or for an invalid query). */
export function matchesMediaQuery(query: string): boolean {
  return queryList(query)?.matches ?? false;
}

const serverSnapshot = (): boolean => false;

/** True while the CSS media query matches; re-renders when it changes. `false` on the server. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = queryList(query);
      if (!list) return () => undefined;
      if (typeof list.addEventListener === "function") {
        list.addEventListener("change", onChange);
        return () => list.removeEventListener("change", onChange);
      }
      // Safari < 14.
      list.addListener?.(onChange);
      return () => list.removeListener?.(onChange);
    },
    [query],
  );
  const getSnapshot = useCallback(() => matchesMediaQuery(query), [query]);
  return useSyncExternalStore(subscribe, getSnapshot, serverSnapshot);
}

/** Primary pointer is imprecise (touch screens): bigger targets, Enter inserts a newline. */
export function usePointerCoarse(): boolean {
  return useMediaQuery("(pointer: coarse)");
}

/** The primary input cannot hover (touch): hover-only actions must stay visible. */
export function useHoverNone(): boolean {
  return useMediaQuery("(hover: none)");
}
