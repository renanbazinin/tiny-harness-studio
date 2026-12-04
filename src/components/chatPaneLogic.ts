/**
 * Pure rules of Nerd Mode's chat column (src/components/ChatPane.tsx). Kept out of the .tsx so that
 * module exports only components and Vite's React Fast Refresh can update it in place.
 */

/**
 * Spec §3.3: whether an Escape keydown stops the reply generating in this chat. Not when another
 * handler already used the key (a menu or popover closed), not while a dialog is open, not with a
 * modifier held (Shift+Esc focuses the composer in the chat view) or during an IME composition, and
 * only with focus inside the chat column or on the page itself.
 */
export function escapeStopsReply(input: {
  key: string;
  defaultPrevented: boolean;
  modalOpen: boolean;
  /** Focus is inside the chat column, or nothing is focused (document.body). */
  focusInColumn: boolean;
  /** Shift, Ctrl, Alt or Meta is held. */
  modified?: boolean;
  /** An IME composition is in progress (Esc cancels it). */
  composing?: boolean;
}): boolean {
  return (
    input.key === "Escape" &&
    !input.defaultPrevented &&
    !input.modalOpen &&
    input.focusInColumn &&
    input.modified !== true &&
    input.composing !== true
  );
}
