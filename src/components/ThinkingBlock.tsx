/**
 * Compatibility wrapper with the old ThinkingBlock props (`thinking` + `isThinking`) over the new
 * {@link ThinkingPanel} (spec §5.4). New code renders ThinkingPanel (or MessageItem) directly.
 *
 * With only the old props, live reasoning is shown as one open reasoning step that started when
 * this block mounted, so the header reads "Thinking… 3s"; once `isThinking` turns false the text
 * becomes a closed reasoning step. Pass `activity` / `metrics` to get the full timeline instead.
 */
import { useId, useMemo, useRef, type JSX } from "react";
import type { ActivityStep, MessageMetrics } from "../state/types";
import { ThinkingPanel } from "./message/ThinkingPanel";

export type ThinkingBlockProps = {
  /** Flat reasoning text. */
  thinking: string;
  /** Reasoning is streaming right now. */
  isThinking?: boolean;
  /** The message's activity timeline (preferred over `thinking` when present). */
  activity?: ActivityStep[];
  metrics?: MessageMetrics;
  /** Stable id for DOM ids; defaults to a generated one. */
  messageId?: string;
  /** The answer text is visible. Default: `!isThinking`. */
  answerVisible?: boolean;
  /** Shows "Inspect in Nerd Mode" in the expanded panel. */
  onInspect?: () => void;
};

export function ThinkingBlock({
  thinking,
  isThinking = false,
  activity,
  metrics,
  messageId,
  answerVisible,
  onInspect,
}: ThinkingBlockProps): JSX.Element | null {
  const generatedId = useId();
  const mountedAt = useRef<number | null>(null);
  if (mountedAt.current === null) mountedAt.current = Date.now();
  const startedAt = mountedAt.current;

  const steps = useMemo<ActivityStep[] | undefined>(() => {
    if (activity && activity.length > 0) return activity;
    if (!isThinking || thinking.trim() === "") return undefined;
    return [{ kind: "thinking", id: "think-live", turn: 1, text: thinking, startedAt, lastDeltaAt: Date.now() }];
  }, [activity, isThinking, thinking, startedAt]);

  return (
    <ThinkingPanel
      messageId={messageId ?? generatedId}
      activity={steps}
      thinking={thinking}
      live={isThinking}
      answerVisible={answerVisible ?? !isThinking}
      metrics={metrics}
      onInspect={onInspect}
    />
  );
}
