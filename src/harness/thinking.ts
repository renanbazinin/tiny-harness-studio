/**
 * Shared helpers for splitting reasoning/thinking (`<think>...</think>`) from final answer text
 * in both batch replies and token-by-token streaming (SSE & WebGPU).
 */

export function stripThinkTags(text: string): string {
  return text
    .replace(/<think>[\s\S]*?<\/think>\s*/gi, "")
    .replace(/<\/?think>/gi, "")
    .trimStart();
}

export function extractThinkingAndText(raw: string): { thinking: string; text: string } {
  const source = raw ?? "";
  const thoughts: string[] = [];

  // Extract complete <think>...</think> blocks
  let remainder = source.replace(/<think>([\s\S]*?)<\/think>/gi, (_match, inner: string) => {
    const trimmed = inner.trim();
    if (trimmed) thoughts.push(trimmed);
    return "";
  });

  // Handle unclosed trailing <think>... (e.g. cut off at output limit)
  const openIdx = remainder.toLowerCase().indexOf("<think>");
  if (openIdx !== -1) {
    const tail = remainder.slice(openIdx + 7).trim();
    if (tail) thoughts.push(tail);
    remainder = remainder.slice(0, openIdx);
  }

  return {
    thinking: thoughts.join("\n\n"),
    text: remainder.replace(/<\/?think>/gi, "").trimStart(),
  };
}

export type ThinkStreamFilter = {
  push(chunk: string): void;
  flush(): void;
};

/**
 * Splits incoming streamed deltas into `onThinking` (inside `<think>...</think>`)
 * and `onText` (outside `<think>...</think>`), handling tags split across chunks.
 */
export function createThinkStreamFilter(
  onText: (delta: string) => void,
  onThinking?: (delta: string) => void,
): ThinkStreamFilter {
  let insideThink = false;
  let pending = "";
  let emittedThinkingBefore = false;

  const emitThinking = (chunk: string) => {
    if (!chunk || !onThinking) return;
    emittedThinkingBefore = true;
    onThinking(chunk);
  };

  return {
    push(chunk: string) {
      if (!chunk) return;
      pending += chunk;

      while (pending.length > 0) {
        const lower = pending.toLowerCase();
        if (insideThink) {
          const closeIdx = lower.indexOf("</think>");
          if (closeIdx === -1) {
            const lastLt = lower.lastIndexOf("<");
            if (
              lastLt !== -1 &&
              lower.length - lastLt < 9 &&
              "</think>".startsWith(lower.slice(lastLt))
            ) {
              emitThinking(pending.slice(0, lastLt));
              pending = pending.slice(lastLt);
              break;
            }
            emitThinking(pending);
            pending = "";
            break;
          }
          emitThinking(pending.slice(0, closeIdx));
          pending = pending.slice(closeIdx + 8).replace(/^\s+/, "");
          insideThink = false;
          if (emittedThinkingBefore) {
            emitThinking("\n\n");
            emittedThinkingBefore = false;
          }
        } else {
          const openIdx = lower.indexOf("<think>");
          if (openIdx === -1) {
            const lastLt = lower.lastIndexOf("<");
            if (
              lastLt !== -1 &&
              lower.length - lastLt < 8 &&
              "<think>".startsWith(lower.slice(lastLt))
            ) {
              const safe = pending.slice(0, lastLt);
              if (safe) onText(safe);
              pending = pending.slice(lastLt);
              break;
            }
            onText(pending);
            pending = "";
            break;
          }
          const before = pending.slice(0, openIdx);
          if (before) onText(before);
          pending = pending.slice(openIdx + 7).replace(/^\s+/, "");
          insideThink = true;
        }
      }
    },
    flush() {
      if (!pending) return;
      if (insideThink) {
        emitThinking(pending.replace(/<\/?think>/gi, ""));
      } else {
        const cleaned = stripThinkTags(pending);
        if (cleaned) onText(cleaned);
      }
      pending = "";
    },
  };
}
