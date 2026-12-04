/**
 * Keyboard focus helpers for the focus trap (Dialog) and Tab handling (Menu, Popover).
 */

const CANDIDATES = [
  "a[href]",
  "area[href]",
  "button",
  "input:not([type='hidden'])",
  "select",
  "textarea",
  "iframe",
  "audio[controls]",
  "video[controls]",
  "summary",
  "[contenteditable]:not([contenteditable='false'])",
  "[tabindex]",
].join(",");

function isDisabled(el: HTMLElement): boolean {
  return (el as HTMLButtonElement).disabled === true || el.closest("fieldset:disabled") !== null;
}

function isRendered(el: HTMLElement): boolean {
  if (el.getClientRects().length === 0) return false;
  try {
    return window.getComputedStyle(el).visibility !== "hidden";
  } catch {
    return true;
  }
}

/** Only one radio of a named group is in the tab order: the checked one, else the first. */
function isTabbableRadio(el: HTMLInputElement): boolean {
  if (el.type !== "radio" || !el.name) return true;
  if (el.checked) return true;
  const scope: ParentNode = el.form ?? el.ownerDocument;
  const group = Array.from(scope.querySelectorAll<HTMLInputElement>("input[type='radio']")).filter(
    (radio) => radio.name === el.name && (radio.form ?? null) === (el.form ?? null),
  );
  if (group.some((radio) => radio.checked)) return false;
  return group[0] === el;
}

/** Elements inside `root` that Tab reaches, in DOM order (visible, enabled, not inert). */
export function getTabbable(root: ParentNode): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const el of Array.from(root.querySelectorAll<HTMLElement>(CANDIDATES))) {
    if (el.tabIndex < 0) continue;
    if (isDisabled(el)) continue;
    if (el.closest("[inert]") !== null) continue;
    if (el instanceof HTMLInputElement && !isTabbableRadio(el)) continue;
    if (!isRendered(el)) continue;
    out.push(el);
  }
  return out;
}
