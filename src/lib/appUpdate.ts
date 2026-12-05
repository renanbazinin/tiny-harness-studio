/**
 * "The app was updated": the code this page loads on demand (the scripted demo, the WebLLM runtime,
 * code highlighting, math) lives in chunks whose file names change with every deploy, and a deploy
 * removes the old ones. A page opened before a deploy then asks for a file that is gone, and the
 * import fails. Trying again in the same page fails again, and so does any network advice: only a
 * reload, which fetches the new index.html with the new file names, helps.
 *
 * Browsers use the same words for a chunk they could not fetch because the device is offline, and
 * this app works offline: a page opened online can run a downloaded model without a network, and
 * each chunk loads only at its first use, which may come after the network is gone. Offline, the
 * failure is the network's, and a reload (there is no service worker to answer it) would swap the
 * app for the browser's offline page, losing the loaded model. So a chunk that could not be loaded
 * (`isChunkLoadError`) means an update only while the browser is not offline (`isOffline`): that is
 * `isStaleChunkError`.
 *
 * This module recognises such failures and keeps one page-wide flag that the UI reads to offer
 * "Reload page" instead of "Try again". Once set, the flag stays for the life of the page. Plain
 * module state without React, so adapters and state code can set it; the hooks are in
 * `useAppUpdate.ts`.
 *
 * ```ts
 * installAppUpdateListener();                         // src/main.tsx, before the first render
 * const mod = await importAppChunk(() => import("./demo.js"));
 * ```
 */

/**
 * What browsers and Vite say when the app's own code cannot be loaded: Chrome and Edge, Firefox,
 * Safari, then Vite's preload helper for a chunk's stylesheet. A plain "Failed to fetch" (any
 * request) or Firefox's "NetworkError when attempting to fetch resource." does not match: those are
 * model downloads and server calls, which a retry or a working connection can fix. The words are
 * the same whether a deploy removed the file or the device is offline.
 *
 * keyhole-harness holds a copy of this wording (its src/adapters/chunk-load.ts), which
 * `classifyLoadError` reads. Keep the two in step.
 */
const CHUNK_LOAD_PATTERN =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/i;

/** How many `cause` links to follow (wrappers seen here are one or two deep). */
const MAX_CAUSE_DEPTH = 5;

/**
 * True when `error` (or an error in its `cause` chain) says a chunk of this app could not be
 * loaded, for any reason: a newer deploy removed it, or the device is offline. Reads the message of
 * errors, of plain objects such as a harness error event `{ message, kind }`, and strings. Never
 * throws.
 */
export function isChunkLoadError(error: unknown): boolean {
  try {
    let current: unknown = error;
    for (let depth = 0; depth <= MAX_CAUSE_DEPTH && current !== null && current !== undefined; depth++) {
      if (typeof current === "string") return CHUNK_LOAD_PATTERN.test(current);
      if (typeof current !== "object") return false;
      const { message, cause } = current as { message?: unknown; cause?: unknown };
      if (typeof message === "string" && CHUNK_LOAD_PATTERN.test(message)) return true;
      current = cause;
    }
  } catch {
    // A getter that throws (a revoked proxy, a hostile object): not something we can read.
  }
  return false;
}

/**
 * True when the browser says the device has no network (`navigator.onLine` is false). Only false
 * is certain: true means a network is connected, not that the app's server answers. Without a
 * navigator (Node) the device counts as online.
 */
export function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/**
 * True when `error` says a chunk of this app could not be loaded while the device is not offline: a
 * newer version was deployed since the page opened, and only a reload helps. Offline, the same
 * failure is the network's, which going back online fixes (and a reload would lose the page).
 */
export function isStaleChunkError(error: unknown): boolean {
  return isChunkLoadError(error) && !isOffline();
}

let updated = false;
let bannerDismissed = false;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of [...listeners]) listener();
}

/** Record that this page is out of date. Safe to call often: listeners hear about it once. */
export function markAppUpdated(): void {
  if (updated) return;
  updated = true;
  notify();
}

/**
 * Mark the app updated when `error` is a failed load of the app's own code and the device is not
 * offline (`isStaleChunkError`). True when it was.
 */
export function noteAppUpdateError(error: unknown): boolean {
  if (!isStaleChunkError(error)) return false;
  markAppUpdated();
  return true;
}

/** True once a chunk of this app failed to load because a newer version was deployed. */
export function isAppUpdated(): boolean {
  return updated;
}

/** True while the "this page is out of date" banner should show: updated, and not dismissed. */
export function isAppUpdateBannerShown(): boolean {
  return updated && !bannerDismissed;
}

/**
 * Hide the banner for the rest of this page's life (in every view). The flag stays: error messages
 * about the update still offer "Reload page".
 */
export function dismissAppUpdateBanner(): void {
  if (!updated || bannerDismissed) return;
  bannerDismissed = true;
  notify();
}

/** Listen for changes of the flag or the banner. Returns the unsubscribe function. */
export function subscribeAppUpdate(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Tests: forget the flag and the dismissal, as a reloaded page does. */
export function resetAppUpdate(): void {
  if (!updated && !bannerDismissed) return;
  updated = false;
  bannerDismissed = false;
  notify();
}

/**
 * Run a dynamic import of the app's own code; a failure that means the app was updated sets the
 * flag (not one while offline). The promise settles as the import does (same value, same error), so
 * callers keep their own error handling.
 */
export function importAppChunk<T>(load: () => Promise<T>): Promise<T> {
  return load().catch((error: unknown) => {
    noteAppUpdateError(error);
    throw error;
  });
}

/** The event Vite's preload helper fires on `window` when a lazy chunk or its stylesheet fails. */
export const PRELOAD_ERROR_EVENT = "vite:preloadError";

type PreloadErrorTarget = Pick<EventTarget, "addEventListener" | "removeEventListener">;

/**
 * Set the flag when Vite reports a lazy chunk or its stylesheet that could not be fetched while the
 * device is not offline (`vite:preloadError`, whose `payload` is the error; an error thrown by the
 * chunk's own code is not an update). This also covers imports no caller wraps in
 * `importAppChunk`. The event is not cancelled (no `preventDefault()`): Vite then rethrows the
 * error to the code that asked for the chunk, whose own error path still runs and can offer
 * "Reload page". Returns the uninstall function. `target` defaults to `window` (tests pass an
 * `EventTarget`).
 */
export function installAppUpdateListener(target?: PreloadErrorTarget): () => void {
  const on = target ?? (typeof window !== "undefined" ? window : null);
  if (!on) return () => undefined;
  const onPreloadError = (event: Event): void => {
    noteAppUpdateError((event as Event & { payload?: unknown }).payload);
  };
  on.addEventListener(PRELOAD_ERROR_EVENT, onPreloadError);
  return () => on.removeEventListener(PRELOAD_ERROR_EVENT, onPreloadError);
}

/** Reload the page, which fetches the new version of the app. */
export function reloadApp(): void {
  if (typeof window !== "undefined") window.location.reload();
}
