/**
 * The keyhole-harness web plugin for the "Web access" setting. Everything runs in the browser: no
 * proxy, no server of ours. Keyless: Wikipedia, Hacker News and GitHub search, pages fetched by the
 * browser (many sites refuse that). With a key: Tavily or Exa search; pages read through Jina Reader.
 */
import type { Plugin } from "keyhole-harness";
import { directFetch, exaSearch, jinaReader, keylessSearch, tavilySearch, web, type UrlApproval } from "keyhole-harness/web";
import type { WebAccessMode, WebKeyProvider, WebSearchKeys } from "../state/types";

/** Product names of the search APIs that take the user's key (not translated). */
export const WEB_PROVIDER_NAMES: Readonly<Record<WebKeyProvider, string>> = { tavily: "Tavily", exa: "Exa" };

/** Who opens an approved page: the browser itself, or Jina Reader (which sees the address). */
export type PageReader = "browser" | "jina";

export function pageReaderOf(mode: WebAccessMode): PageReader {
  return mode === "tavily" || mode === "exa" ? "jina" : "browser";
}

/** A page the model asks to fetch: its address, and who would open it. */
export type UrlApprovalRequest = { url: string; reader: PageReader };

/** Answers the question on screen, if any. */
export type PendingApproval = { current: ((allowed: boolean) => void) | null };

/**
 * Shows `request` (through `show`) and settles with the user's answer, given through
 * `pending.current`. One question at a time: a new one denies the one before. Settles false when
 * `signal` aborts first, and hides the question either way.
 */
export function askUrlApproval(
  request: UrlApprovalRequest,
  signal: AbortSignal,
  pending: PendingApproval,
  show: (request: UrlApprovalRequest | null) => void,
): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const answer = (allowed: boolean): void => {
      signal.removeEventListener("abort", onAbort);
      if (pending.current === answer) {
        pending.current = null;
        show(null);
      }
      resolve(allowed);
    };
    const onAbort = (): void => answer(false);
    signal.addEventListener("abort", onAbort, { once: true });
    pending.current?.(false);
    pending.current = answer;
    show(request);
  });
}

/**
 * The plugin for `mode`, or null when web access is off. A key mode without its key searches the
 * keyless sources instead. Every page needs `approveUrl`'s yes before it is fetched.
 */
export function webAccessPlugin(
  mode: WebAccessMode,
  keys: WebSearchKeys,
  approveUrl: UrlApproval,
  maxResultCharacters: number,
): Plugin | null {
  if (mode === "off") return null;
  const apiKey = mode === "keyless" ? "" : keys[mode].trim();
  const searchProvider = !apiKey
    ? keylessSearch()
    : mode === "tavily"
      ? tavilySearch({ apiKey })
      : exaSearch({ apiKey });
  const fetchImpl = pageReaderOf(mode) === "jina" ? jinaReader() : directFetch();
  return web({ searchProvider, fetchImpl, approveUrl, maxResultCharacters });
}
