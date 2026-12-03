import { useEffect, useRef, useState } from "react";
import { Brain, ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import { estimateTokens } from "../harness/tokens";

type ThinkingBlockProps = {
  thinking: string;
  isThinking?: boolean;
};

export function ThinkingBlock({ thinking, isThinking }: ThinkingBlockProps) {
  const [userToggled, setUserToggled] = useState<boolean | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  // Auto-open while actively thinking; auto-collapse once final answer arrives unless user clicked
  const isOpen = userToggled !== null ? userToggled : Boolean(isThinking);

  useEffect(() => {
    if (isThinking) {
      setUserToggled(null);
    }
  }, [isThinking]);

  useEffect(() => {
    if (isThinking && isOpen && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [thinking, isThinking, isOpen]);

  if (!thinking.trim()) return null;

  const approxTokens = estimateTokens(thinking);

  return (
    <div className="thinking-box">
      <button
        type="button"
        className="thinking-toggle"
        aria-expanded={isOpen}
        onClick={() => setUserToggled(!isOpen)}
      >
        {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        {isThinking ? (
          <Loader2 size={12} className="spin" style={{ color: "var(--violet)" }} />
        ) : (
          <Brain size={12} style={{ color: "var(--violet)" }} />
        )}
        <span>
          {isThinking
            ? `Thinking live (~${approxTokens.toLocaleString()} tok)...`
            : `Thought (~${approxTokens.toLocaleString()} tok)`}
        </span>
      </button>

      {isOpen && (
        <div ref={bodyRef} className="thinking-body" dir="auto">
          {thinking}
        </div>
      )}
    </div>
  );
}
