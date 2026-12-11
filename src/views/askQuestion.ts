/**
 * Ask a question from anywhere in the chat screen, optionally with a recipe pin (code then makes
 * the question's first tool call, see src/state/recipes.ts): a file report's "Ask about this", a
 * file viewer's "Ask about these lines" (`linesPin`). ChatView provides it, so every caller gets
 * the same handling: the question is sent at once. When it cannot go now, it goes into the
 * composer draft instead (without the pin: the user may change the text), unless the user already
 * typed one:
 * - another chat is answering ("busy"): the composer gets focus;
 * - no model is ready or loading ("needs-model", e.g. "Ask about this" under the launcher): focus
 *   stays on the launcher's or the model bar's main button, where the model-attention effect puts
 *   it; the composer's Send then sends the draft like a typed one.
 * Null outside the chat screen.
 */
import { createContext, useContext } from "react";
import type { RecipePin } from "../state/types";

/** Send `text` as the open chat's next question, with `pin` when code should make its first step. */
export type AskQuestion = (text: string, pin?: RecipePin) => void;

export const AskQuestionContext = createContext<AskQuestion | null>(null);

/** The chat screen's `AskQuestion`, or null outside it. */
export function useAskQuestion(): AskQuestion | null {
  return useContext(AskQuestionContext);
}
