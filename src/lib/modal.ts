/**
 * Modal detection for global keyboard handlers (spec §3.3): the chat view's stop-on-Esc listener must
 * not act while a dialog is open. Every modal (the `Dialog` primitive) renders `aria-modal="true"`.
 */

/** Something that can look up elements: `document`, or a fake in tests. */
export type QueryRoot = Pick<ParentNode, "querySelector">;

function currentDocument(): QueryRoot | null {
  return typeof document !== "undefined" ? document : null;
}

/** True when any `[aria-modal="true"]` element is in the document (false without a DOM). */
export function isModalOpen(root: QueryRoot | null = currentDocument()): boolean {
  if (!root) return false;
  try {
    return root.querySelector('[aria-modal="true"]') !== null;
  } catch {
    return false;
  }
}
