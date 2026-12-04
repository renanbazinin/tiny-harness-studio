/**
 * Focus that a reply starting or ending takes away. When a reply starts, controls of the chat
 * column are disabled (a message's Edit or Regenerate, an error's Retry, the inline editor's Send,
 * the Nerd chat column's starter prompts while another chat answers) or go away (the suggestion
 * chip that sent its prompt, with the empty chat; a queued message's Cancel once it is sent; the
 * inspector's trace controls, cleared for the new run). When it ends, "Answering in … · View" goes
 * away. Browsers drop focus to <body> then. Controls that stay on screen and keep their place are
 * aria-disabled instead (they keep focus); this hands focus on for the rest.
 *
 * The host puts `onFocus` / `onBlur` on its root: they keep the element that has focus in there
 * (forgotten when focus moves on: to another element, or to <body> by a click elsewhere, but not
 * when the element goes away or becomes disabled, which browsers report as a blur too, or not at
 * all). After the commit in which a reply started or ended, if that element is gone or disabled and
 * focus is lost (on <body>), with no dialog open, `place()` puts focus somewhere sensible. Once per
 * start or end, never on mount. A passive effect, so the components' own hand-offs come first (Stop
 * turning back into Send, Regenerate's new reply row, a model bar's): their effects run before
 * their host's.
 *
 * An element that went away for another reason (say "Jump to latest" once the list is at the
 * bottom) stays remembered until a reply starts or ends, as nothing else moves focus meanwhile.
 * A press anywhere after that (the user selecting text in a reply, with focus on <body>) forgets
 * it: the user has carried on, and moving focus into the composer then would drop their selection.
 */
import { useCallback, useEffect, useRef, type FocusEvent, type FocusEventHandler } from "react";
import { isModalOpen } from "../../lib/modal";
import { focusIsLost } from "../model/modelHooks";

export type RunChangeFocus = {
  onFocus: FocusEventHandler<HTMLElement>;
  onBlur: FocusEventHandler<HTMLElement>;
};

/** Gone from the document, or disabled (`:disabled`): it cannot have focus any more. */
function cannotHoldFocus(element: Element): boolean {
  return !element.isConnected || element.matches(":disabled");
}

/** See the file comment. `running`: a reply is generating (this chat's or another one's). */
export function useRunChangeFocus(running: boolean, place: () => void): RunChangeFocus {
  const focused = useRef<Element | null>(null);
  const onFocus = useCallback((event: FocusEvent<HTMLElement>): void => {
    focused.current = event.target as Element;
  }, []);
  const onBlur = useCallback((event: FocusEvent<HTMLElement>): void => {
    if (!cannotHoldFocus(event.target as Element)) focused.current = null;
  }, []);

  // A press after the element went away or was disabled: forget it (see the file comment). Before
  // the press moves focus, so a control pressed now is remembered as usual.
  useEffect(() => {
    const onPointerDown = (): void => {
      const element = focused.current;
      if (element !== null && cannotHoldFocus(element)) focused.current = null;
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, []);

  const wasRunning = useRef(running);
  useEffect(() => {
    const changed = running !== wasRunning.current;
    wasRunning.current = running;
    const element = focused.current;
    if (!changed || element === null || !cannotHoldFocus(element)) return;
    focused.current = null;
    if (focusIsLost() && !isModalOpen()) place();
  }, [running, place]);

  return { onFocus, onBlur };
}
