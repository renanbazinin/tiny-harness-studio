/**
 * Message list with smart scrolling (spec §5.5, §6, [state#7]).
 *
 * - Stick to bottom: while the view is at the bottom, growing content (a streaming reply, an
 *   expanding panel, a smaller viewport when the keyboard opens) keeps the newest text in view.
 *   Scrolling up (wheel, touch drag, PageUp / ArrowUp / Home) releases it at once; scrolling back
 *   to the bottom (or "Jump to latest") sticks again. Opening a chat and sending a question jump
 *   to the bottom.
 * - Rows are `MessageItem` (memoised); every handler prop is stable, so during streaming only the
 *   streaming row re-renders. Finished messages use `content-visibility: auto` on the message
 *   itself (`.msg-item--settled`, which keeps room for focus rings), never on the row wrapper: its
 *   paint containment would clip the rings of the message's buttons, tables and panel headers.
 */
import { memo, useCallback, useEffect, useImperativeHandle, useRef, type JSX, type KeyboardEvent, type Ref } from "react";
import { useI18n } from "../../i18n";
import type { ChatUiMessage } from "../../state/types";
import type { CitationJumpTarget } from "../markdown/Markdown";
import { MessageItem, type MessageItemProps } from "../message/MessageItem";
import { useIsoLayoutEffect } from "../ui/utils";
import "./shell.css";
import "./MessageList.css";

/** Distance from the bottom (px) that still counts as "at the bottom". */
export const STICK_THRESHOLD_PX = 32;

/** Imperative API for the "Jump to latest" button. */
export type MessageListHandle = { scrollToBottom: (smooth?: boolean) => void };

export type MessageListProps = {
  /** Changes when another chat opens (scrolls to its newest message). */
  chatKey: string;
  messages: readonly ChatUiMessage[];
  /** A reply is generating somewhere: MessageItem disables Regenerate / Edit. */
  busy: boolean;
  currentModelLabel: string;
  knownFileNames: string[];
  onJumpToCitation: (target: CitationJumpTarget) => void;
  /** Their result (sent, queued, needs a model…) reaches the message: an edit that was not sent stays open. */
  onRegenerate: NonNullable<MessageItemProps["onRegenerate"]>;
  onEditAndResend: NonNullable<MessageItemProps["onEditAndResend"]>;
  onInspect: () => void;
  /** Called when the view reaches / leaves the bottom (show "Jump to latest" when false). */
  onAtBottomChange: (atBottom: boolean) => void;
  handleRef?: Ref<MessageListHandle>;
};

function prefersReducedMotion(): boolean {
  try {
    return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.tagName === "SELECT";
}

function lastUserMessageId(messages: readonly ChatUiMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message && message.role === "user") return message.id;
  }
  return null;
}

const UNSTICK_KEYS = new Set(["PageUp", "ArrowUp", "Home"]);

function MessageListImpl({
  chatKey,
  messages,
  busy,
  currentModelLabel,
  knownFileNames,
  onJumpToCitation,
  onRegenerate,
  onEditAndResend,
  onInspect,
  onAtBottomChange,
  handleRef,
}: MessageListProps): JSX.Element {
  const { t } = useI18n();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLElement | null>(null);
  const stick = useRef(true);
  const autoScrolling = useRef(false);
  const touchY = useRef<number | null>(null);
  const atBottomRef = useRef(true);
  const onAtBottomChangeRef = useRef(onAtBottomChange);
  onAtBottomChangeRef.current = onAtBottomChange;

  const report = useCallback((atBottom: boolean) => {
    if (atBottomRef.current === atBottom) return;
    atBottomRef.current = atBottom;
    onAtBottomChangeRef.current(atBottom);
  }, []);

  const toBottom = useCallback(
    (smooth: boolean) => {
      const el = scrollRef.current;
      if (!el) return;
      stick.current = true;
      if (smooth && !prefersReducedMotion() && typeof el.scrollTo === "function") {
        autoScrolling.current = true;
        el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      } else {
        autoScrolling.current = false;
        el.scrollTop = el.scrollHeight;
      }
      report(true);
    },
    [report],
  );

  useImperativeHandle(handleRef, () => ({ scrollToBottom: (smooth = true) => toBottom(smooth) }), [toBottom]);

  // While stuck, follow growing content and a shrinking viewport (soft keyboard, resized window).
  useEffect(() => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(() => {
      if (stick.current) {
        el.scrollTop = el.scrollHeight;
        report(true);
      } else {
        report(el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_THRESHOLD_PX);
      }
    });
    observer.observe(content);
    observer.observe(el);
    return () => observer.disconnect();
  }, [report]);

  // Another chat opens at its newest message.
  useIsoLayoutEffect(() => {
    toBottom(false);
  }, [chatKey, toBottom]);

  // A new question (sent, edited, regenerated from) brings the view back to the bottom.
  const lastUserId = lastUserMessageId(messages);
  const previousUserId = useRef(lastUserId);
  useIsoLayoutEffect(() => {
    if (previousUserId.current === lastUserId) return;
    previousUserId.current = lastUserId;
    toBottom(false);
  }, [lastUserId, toBottom]);

  const unstick = (): void => {
    stick.current = false;
    autoScrolling.current = false;
  };

  const onScroll = (): void => {
    const el = scrollRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_THRESHOLD_PX;
    if (atBottom) {
      stick.current = true;
      autoScrolling.current = false;
    } else if (!autoScrolling.current) {
      stick.current = false;
    }
    report(atBottom || autoScrolling.current);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (UNSTICK_KEYS.has(event.key) && !isEditable(event.target)) unstick();
  };

  let lastAssistantId: string | undefined;
  for (const message of messages) if (message.role === "assistant") lastAssistantId = message.id;
  const count = messages.length;

  return (
    <div
      ref={scrollRef}
      className="cv-scroll"
      onScroll={onScroll}
      onWheel={(event) => {
        if (event.deltaY < 0) unstick();
      }}
      onTouchStart={(event) => {
        touchY.current = event.touches[0]?.clientY ?? null;
      }}
      onTouchMove={(event) => {
        const y = event.touches[0]?.clientY;
        // The finger moves down: the content scrolls up, away from the bottom.
        if (touchY.current !== null && y !== undefined && y > touchY.current + 4) unstick();
      }}
      onKeyDown={onKeyDown}
    >
      <section ref={contentRef} className="cv-messages" aria-label={t("chat.messages")}>
        {messages.map((message, index) => (
          <div
            key={message.id}
            className="cv-msg-row"
            data-role={message.role}
          >
            <MessageItem
              message={message}
              isLastAssistant={message.id === lastAssistantId}
              busy={busy}
              currentModelLabel={currentModelLabel}
              knownFileNames={knownFileNames}
              onJumpToCitation={onJumpToCitation}
              onRegenerate={onRegenerate}
              onEditAndResend={onEditAndResend}
              onInspect={onInspect}
              hasLaterMessages={message.role === "user" ? index < count - 1 : undefined}
            />
          </div>
        ))}
      </section>
    </div>
  );
}

/** The scrollable list of the open chat's messages. */
export const MessageList = memo(MessageListImpl);
