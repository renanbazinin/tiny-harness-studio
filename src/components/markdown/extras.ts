/**
 * Lazy Markdown extras: the highlight.js core with
 * its curated grammars and KaTeX (JS + CSS) live in their own chunks and load on first use. Their
 * modules are kept in a synchronous cache so a render can use them directly, and components
 * subscribe through `useMarkdownExtras()` (`useSyncExternalStore` with a server snapshot, so
 * `renderToStaticMarkup` works) to re-render once a module arrives. Tests and SSR call
 * `preloadMarkdownExtras()` first. A chunk that a newer deploy removed marks the page out of date
 * (`importAppChunk`), so the UI offers a reload; code and math stay unformatted until the reload.
 */
import { useSyncExternalStore } from "react";
import { importAppChunk } from "../../lib/appUpdate";
import type { HighlightModule } from "./highlight";
import type { KatexModule } from "./katexRender";

let highlightModule: HighlightModule | null = null;
let katexModule: KatexModule | null = null;
let highlightPromise: Promise<void> | null = null;
let katexPromise: Promise<void> | null = null;
let version = 0;
const listeners = new Set<() => void>();

function notify(): void {
  version++;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function snapshot(): number {
  return version;
}

/** The loaded highlighter, or null until `loadHighlighter()` has finished. */
export function getHighlighter(): HighlightModule | null {
  return highlightModule;
}

/** The loaded KaTeX renderer, or null until `loadKatex()` has finished. */
export function getKatex(): KatexModule | null {
  return katexModule;
}

/** Load the highlight.js chunk once (safe to call often; failures are retried on the next call). */
export function loadHighlighter(): Promise<void> {
  if (highlightModule) return Promise.resolve();
  highlightPromise ??= importAppChunk(() => import("./highlight")).then(
    (mod) => {
      highlightModule = mod;
      notify();
    },
    () => {
      highlightPromise = null;
    },
  );
  return highlightPromise;
}

/** Load the KaTeX chunk (JS and its CSS) once (safe to call often; failures are retried). */
export function loadKatex(): Promise<void> {
  if (katexModule) return Promise.resolve();
  katexPromise ??= importAppChunk(() => import("./katexRender")).then(
    (mod) => {
      katexModule = mod;
      notify();
    },
    () => {
      katexPromise = null;
    },
  );
  return katexPromise;
}

/** Load both extras, so server renders and tests show highlighted code and typeset math. */
export async function preloadMarkdownExtras(): Promise<void> {
  await Promise.all([loadHighlighter(), loadKatex()]);
}

/**
 * Re-render when an extra finishes loading. Returns a number that changes with every load (use it
 * as a memo dependency).
 */
export function useMarkdownExtras(): number {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
