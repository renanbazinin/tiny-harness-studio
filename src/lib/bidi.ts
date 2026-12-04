/**
 * Bidi helpers (spec §2 rule 7) shared by every view. Rendered text uses `<Ltr>` / `<Auto>`
 * (`<bdi>`); attributes cannot hold elements, so they get Unicode isolates instead, and text
 * fields get a direction that also works while they are empty.
 */
import type { TextDirection } from "../i18n/locales";

/**
 * Wrap a technical or user-written string in Unicode first-strong isolates (FSI … PDI) for places
 * where no `<bdi>` element is possible: `placeholder`, `aria-label`, `title`. A Latin model name in
 * a Hebrew placeholder (or a Hebrew chat title in an English label) then keeps its own direction.
 */
export function isolate(text: string): string {
  return `⁨${text}⁩`;
}

/** A letter: strong left-to-right or right-to-left for the Unicode bidi algorithm. */
const STRONG_LETTER = /\p{L}/u;

/**
 * `dir` of a text field that holds user text. "auto" once the value has a letter (the first strong
 * character then decides, spec §2 rule 7); while it is empty or holds only digits, spaces and
 * punctuation, the UI direction. An empty `dir="auto"` field is left-to-right by the HTML rules, so
 * in Hebrew and Arabic its placeholder would sit on the left and a mixed placeholder ("הודעה ל־Gemma")
 * would read in the wrong order, and the caret would start on the left.
 */
export function fieldDir(value: string, uiDir: TextDirection): "auto" | TextDirection {
  return STRONG_LETTER.test(value) ? "auto" : uiDir;
}
