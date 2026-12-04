/**
 * Focus hand-off for message actions that remove their own control (spec §3.3: focus is never
 * dropped).
 *
 * Regenerate, Retry and Edit → Send start a new reply and take away what had focus: the old reply's
 * row (with the focused button) is replaced by a new row, or the inline editor closes while Edit
 * stays disabled until the reply ends. Focus would fall to <body>, and screen readers would start
 * again at the top of the page. Instead the action asks the reply it started to take focus, and that
 * reply's row claims the request when it mounts (MessageItem) — in the same commit as the action.
 *
 * The request is one-shot and expires quickly, so one that nothing claimed can never pull focus away
 * from a later, unrelated reply.
 */

/** How long a request waits for the new reply's row to mount. */
export const REPLY_FOCUS_TTL_MS = 2_000;

let requestedAt: number | null = null;

/** A message action started a reply: the next reply row that mounts while generating takes focus. */
export function requestReplyFocus(now: number): void {
  requestedAt = now;
}

/** A reply row mounted while generating: whether it takes focus. Always consumes the request. */
export function claimReplyFocus(now: number): boolean {
  const at = requestedAt;
  requestedAt = null;
  return at !== null && now >= at && now - at <= REPLY_FOCUS_TTL_MS;
}

/**
 * Focus is inside `container`, or nowhere (on <body>): an action there may hand focus to the reply
 * it starts without taking it from another control (Safari does not focus buttons on click).
 */
export function focusWithinOrLost(container: Element | null, doc: Document | undefined = globalThis.document): boolean {
  if (!doc) return false;
  const active = doc.activeElement;
  if (active === null || active === doc.body) return true;
  return container !== null && container.contains(active);
}
