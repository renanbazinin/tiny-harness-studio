/**
 * Small helpers shared by the UI primitives (not part of the public `ui` API).
 */
import { useEffect, useLayoutEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Join class names, skipping falsy parts: `cx("a", cond && "b")`. */
export function cx(...parts: ReadonlyArray<string | false | null | undefined>): string {
  let out = "";
  for (const part of parts) {
    if (part) out = out ? `${out} ${part}` : part;
  }
  return out;
}

/** True when a DOM is available (portals, focus, measuring). False in SSR and Node tests. */
export function hasDom(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

/** `useLayoutEffect` in the browser, `useEffect` on the server (where neither runs). */
export const useIsoLayoutEffect: typeof useLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * Render an overlay into `document.body`, above the app and outside clipping / scrolling containers.
 * Without a DOM (server rendering, SSR tests) it renders in place so the markup can be inspected.
 */
export function inBody(node: ReactNode): ReactNode {
  return hasDom() ? createPortal(node, document.body) : node;
}

/** Whether `el` lays out right-to-left (its computed `direction`, else `<html dir>`). */
export function isRtl(el?: Element | null): boolean {
  if (!hasDom()) return false;
  try {
    if (el) return window.getComputedStyle(el).direction === "rtl";
  } catch {
    // Detached element or a non-element: fall back to the document.
  }
  return document.documentElement.dir === "rtl";
}
