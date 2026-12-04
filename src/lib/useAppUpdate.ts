/**
 * React hooks for the "app was updated" flag of `appUpdate.ts` (kept apart so adapters and state
 * code can set the flag without depending on React). The server snapshot is the same as the
 * client's, so `renderToStaticMarkup` shows the current state, as in tests.
 */
import { useSyncExternalStore } from "react";
import { isAppUpdateBannerShown, isAppUpdated, subscribeAppUpdate } from "./appUpdate";

/** True once this page failed to load its own code because a newer version was deployed. */
export function useAppUpdated(): boolean {
  return useSyncExternalStore(subscribeAppUpdate, isAppUpdated, isAppUpdated);
}

/** True while the "this page is out of date" banner should show (updated and not dismissed). */
export function useAppUpdateBannerShown(): boolean {
  return useSyncExternalStore(subscribeAppUpdate, isAppUpdateBannerShown, isAppUpdateBannerShown);
}
