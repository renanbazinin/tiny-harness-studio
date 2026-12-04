/**
 * Positioning for menus and popovers: a fixed-position layer under (or above) its trigger, aligned to
 * the trigger's inline start or end edge (mirrored in RTL) and kept inside the viewport.
 *
 * Positions are written as logical offsets (`inset-inline-start`, `inset-block-start`), so the CSS
 * stays free of physical left / right.
 */
import type { RefObject } from "react";
import { hasDom, isRtl, useIsoLayoutEffect } from "./utils";

/** Which edge of the trigger the layer lines up with: inline start (left in LTR) or end. */
export type FloatingAlign = "start" | "end";

/** A viewport rectangle, as returned by `getBoundingClientRect()`. */
export type FloatingRect = { top: number; bottom: number; left: number; right: number };

export type FloatingInput = {
  anchor: FloatingRect;
  /** Natural size of the floating layer. */
  size: { width: number; height: number };
  viewport: { width: number; height: number };
  align: FloatingAlign;
  rtl: boolean;
  /** Space between trigger and layer (px). Default 6. */
  gap?: number;
  /** Minimum distance from the viewport edges (px). Default 8. */
  margin?: number;
};

export type FloatingPosition = {
  /** Distance from the viewport's inline-start edge (left edge in LTR, right edge in RTL). */
  inlineStart: number;
  /** Distance from the viewport's top edge. */
  top: number;
  placement: "below" | "above";
  /** Height available on the chosen side: cap the layer's max-height to it (it scrolls inside). */
  maxHeight: number;
};

/**
 * Where to put a floating layer. Below the trigger when it fits (or when there is at least as much
 * room below as above), otherwise above. Horizontally aligned per `align` in the writing direction,
 * then clamped into the viewport.
 */
export function computeFloatingPosition(input: FloatingInput): FloatingPosition {
  const gap = input.gap ?? 6;
  const margin = input.margin ?? 8;
  const { anchor, size, viewport, align, rtl } = input;

  // Physical left edge for the logical alignment: "start" is the left edge in LTR, the right in RTL.
  const alignLeftEdges = rtl ? align === "end" : align === "start";
  const idealLeft = alignLeftEdges ? anchor.left : anchor.right - size.width;
  const maxLeft = viewport.width - margin - size.width;
  const left = Math.max(margin, Math.min(idealLeft, maxLeft));

  const spaceBelow = Math.max(0, viewport.height - anchor.bottom - gap - margin);
  const spaceAbove = Math.max(0, anchor.top - gap - margin);
  const placement: FloatingPosition["placement"] =
    size.height <= spaceBelow || spaceBelow >= spaceAbove ? "below" : "above";
  const maxHeight = placement === "below" ? spaceBelow : spaceAbove;
  const height = Math.min(size.height, maxHeight);
  const top = placement === "below" ? anchor.bottom + gap : Math.max(margin, anchor.top - gap - height);

  const inlineStart = rtl ? viewport.width - (left + size.width) : left;
  return { inlineStart, top, placement, maxHeight };
}

type UseFloatingOptions = {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  floatingRef: RefObject<HTMLElement | null>;
  align: FloatingAlign;
};

/**
 * Keep `floatingRef` (a `.ui-floating` element: fixed, hidden until positioned) next to `anchorRef`
 * while `open`: positions before paint, then follows resizes and scrolling of any container.
 */
export function useFloating({ open, anchorRef, floatingRef, align }: UseFloatingOptions): void {
  useIsoLayoutEffect(() => {
    if (!open || !hasDom()) return;
    let frame = 0;

    const update = (): void => {
      frame = 0;
      const anchor = anchorRef.current;
      const floating = floatingRef.current;
      if (!anchor || !floating) return;
      // Measure the natural size (at the inline-start edge, uncapped), then place it and cap its
      // height to the room on the chosen side.
      floating.style.setProperty("inset-inline-start", "0px");
      floating.style.removeProperty("max-height");
      const rect = anchor.getBoundingClientRect();
      const root = document.documentElement;
      const position = computeFloatingPosition({
        anchor: rect,
        size: { width: floating.offsetWidth, height: floating.offsetHeight },
        viewport: { width: root.clientWidth || window.innerWidth, height: root.clientHeight || window.innerHeight },
        align,
        rtl: isRtl(anchor),
      });
      floating.style.setProperty("inset-inline-start", `${Math.round(position.inlineStart)}px`);
      floating.style.setProperty("inset-block-start", `${Math.round(position.top)}px`);
      floating.style.setProperty("max-height", `${Math.floor(position.maxHeight)}px`);
      floating.setAttribute("data-placement", position.placement);
      floating.setAttribute("data-positioned", "");
    };

    const schedule = (): void => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };

    update();
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
    if (observer) {
      if (anchorRef.current) observer.observe(anchorRef.current);
      if (floatingRef.current) observer.observe(floatingRef.current);
    }
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      observer?.disconnect();
    };
  }, [open, align, anchorRef, floatingRef]);
}
