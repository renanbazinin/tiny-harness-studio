/**
 * Stack of open overlay layers (dialogs, menus, popovers), so nested overlays cooperate:
 * - a dialog's focus trap lets focus into a menu or popover opened above it;
 * - a click outside an open menu closes only the menu, not the dialog underneath
 *   (the top layer is recorded at `pointerdown`, before any component handler runs);
 * - Esc is handled by the focused layer itself (each one stops propagation, spec §3.3).
 *
 * Each layer's root element carries `data-ui-layer="<id>"`.
 */

const stack: string[] = [];
let topAtPointerDown: string | null = null;
let listening = false;

function listen(): void {
  if (listening || typeof document === "undefined") return;
  listening = true;
  // Registered once, before any layer's own listeners (it is installed by the first pushLayer),
  // so it always sees the stack as it was when the pointer went down.
  document.addEventListener(
    "pointerdown",
    () => {
      topAtPointerDown = stack[stack.length - 1] ?? null;
    },
    true,
  );
}

/** Register an open layer on top of the stack. Returns the function that removes it. */
export function pushLayer(id: string): () => void {
  listen();
  stack.push(id);
  let removed = false;
  return () => {
    if (removed) return;
    removed = true;
    const index = stack.lastIndexOf(id);
    if (index >= 0) stack.splice(index, 1);
  };
}

/** True when `id` is the topmost open layer. */
export function isTopLayer(id: string): boolean {
  return stack.length > 0 && stack[stack.length - 1] === id;
}

/** True when `id` was the topmost layer when the current / last pointer went down. */
export function wasTopLayerAtPointerDown(id: string): boolean {
  return topAtPointerDown === id;
}

/** True when `node` is inside another layer that was opened above layer `id`. */
export function isInLayerAbove(node: Node | null | undefined, id: string): boolean {
  if (!node) return false;
  const element = node instanceof Element ? node : node.parentElement;
  const host = element?.closest<HTMLElement>("[data-ui-layer]");
  const other = host?.getAttribute("data-ui-layer");
  if (!other || other === id) return false;
  return stack.indexOf(other) > stack.indexOf(id);
}

/** Number of open layers (tests and debugging). */
export function openLayerCount(): number {
  return stack.length;
}
