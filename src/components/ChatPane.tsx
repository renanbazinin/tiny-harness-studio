import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Cpu,
  MessageSquare,
  PackageOpen,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Wrench,
} from "lucide-react";
import type { DocumentMeta } from "../harness/types";
import type { ChatUiMessage } from "../state/types";
import { MarkdownWithCitations } from "./MarkdownWithCitations";
import { ThinkingBlock } from "./ThinkingBlock";

export type { ChatUiMessage };

type ChatPaneProps = {
  messages: ChatUiMessage[];
  documents: DocumentMeta[];
  modelLabel: string;
  backendTab?: "demo" | "webgpu" | "openai";
  showThinking?: boolean;
  bypassHarness: boolean;
  isRunning: boolean;
  inputText: string;
  onChangeInput: (val: string) => void;
  onSend: (promptOverride?: string) => void;
  onStop: () => void;
  onClearChat: () => void;
  onLoadSamples: () => void;
  onSwitchToWebGpu?: () => void;
  onJumpToCitation: (target: { documentName: string; line: number; endLine?: number }) => void;
};

export function ChatPane({
  messages,
  documents,
  modelLabel,
  backendTab,
  showThinking = true,
  bypassHarness,
  isRunning,
  inputText,
  onChangeInput,
  onSend,
  onStop,
  onClearChat,
  onLoadSamples,
  onSwitchToWebGpu,
  onJumpToCitation,
}: ChatPaneProps) {
  const endRef = useRef<HTMLDivElement | null>(null);
  const [expandedToolMsg, setExpandedToolMsg] = useState<Record<string, string | null>>({});

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length]);

  useEffect(() => {
    if (isRunning) {
      endRef.current?.scrollIntoView({ behavior: "auto", block: "end" });
    }
  }, [isRunning, messages[messages.length - 1]?.text, messages[messages.length - 1]?.thinking]);

  const starterPrompts = useMemo(() => {
    const names = new Set(documents.map((d) => d.name));
    const chips: string[] = [];
    if (names.has("prod-outage.log")) {
      chips.push("Root cause & lines of prod-outage.log");
      chips.push("Count ERROR shapes in prod-outage.log");
    }
    if (names.has("sales-2026.csv")) {
      chips.push("Sum Q1-Q4 revenue by region in sales-2026.csv");
    }
    if (names.has("tiny-note.txt")) {
      chips.push("What does tiny-note.txt say?");
    }
    if (names.has("architecture-handbook.md")) {
      chips.push("Check SLO limits in architecture-handbook.md");
    }
    if (chips.length === 0 && documents.length > 0) {
      for (const doc of documents.slice(0, 4)) {
        if (doc.format === "csv") {
          chips.push(`Aggregate totals by category in ${doc.name}`);
        } else if (doc.format === "log") {
          chips.push(`Find errors & root cause in ${doc.name}`);
        } else {
          chips.push(`Summarize key facts in ${doc.name} with line citations`);
        }
      }
    }
    return chips;
  }, [documents]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!isRunning && inputText.trim()) {
        onSend();
      }
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      {/* Chat Header */}
      <div className="chat-header">
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flexWrap: "wrap" }}>
          <span className="badge badge-cyan">
            <Cpu size={11} /> {modelLabel}
          </span>
          {bypassHarness ? (
            <span className="badge badge-rose">
              <ShieldAlert size={11} /> Raw Truncation
            </span>
          ) : (
            <span className="badge badge-emerald">
              <ShieldCheck size={11} /> Harness Active
            </span>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {messages.length > 0 && (
            <button
              type="button"
              className="btn btn-xs btn-ghost"
              disabled={isRunning}
              onClick={onClearChat}
              title="Clear chat history"
            >
              <Trash2 size={12} /> Clear
            </button>
          )}
        </div>
      </div>

      {/* Demo Simulator Hint Banner */}
      {backendTab === "demo" && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            padding: "6px 12px",
            background: "rgba(56, 189, 248, 0.08)",
            borderBottom: "1px solid var(--border-subtle)",
            fontSize: 11.5,
            color: "var(--text-secondary)",
            flexWrap: "wrap",
          }}
        >
          <span>
            <strong style={{ color: "var(--accent)" }}>Demo Simulator</strong> (scripted for tool testing) — load a real browser LLM in <strong>WebGPU</strong> or connect <strong>Ollama</strong> for open-ended chat.
          </span>
          {onSwitchToWebGpu && (
            <button
              type="button"
              className="btn btn-xs btn-emerald"
              onClick={onSwitchToWebGpu}
            >
              <Cpu size={11} /> Load Real WebGPU Model
            </button>
          )}
        </div>
      )}

      {/* Starter Prompt Chips */}
      {starterPrompts.length > 0 && (
        <div className="starter-bar">
          <Sparkles size={12} style={{ color: "var(--accent)", flexShrink: 0 }} />
          {starterPrompts.map((prompt) => (
            <button
              key={prompt}
              type="button"
              className="starter-chip"
              disabled={isRunning}
              onClick={() => onSend(prompt)}
            >
              {prompt}
            </button>
          ))}
        </div>
      )}

      {/* Messages */}
      <div className="chat-messages">
        {messages.length === 0 ? (
          <div className="empty-state">
            <div
              style={{
                width: 40,
                height: 40,
                margin: "0 auto 12px",
                borderRadius: 12,
                display: "grid",
                placeItems: "center",
                background: "rgba(56, 189, 248, 0.14)",
                border: "1px solid rgba(56, 189, 248, 0.3)",
                color: "var(--accent)",
              }}
            >
              <MessageSquare size={18} />
            </div>
            <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 6 }}>
              Small-Model Large-File Harness
            </div>
            <p style={{ margin: "0 0 12px", color: "var(--text-secondary)", fontSize: 12.5 }}>
              Files at or below your threshold (default{" "}
              <span className="mono" style={{ color: "#34d399" }}>
                5,000 tok
              </span>
              ) stay <strong style={{ color: "#34d399" }}>INLINE</strong>; larger files turn into
              compact <strong style={{ color: "#fbbf24" }}>CARD + TOOLS</strong> (~200–350 tok) with
              search, exact aggregation, masking, and citation verification.
            </p>
            <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
              {documents.length > 0 ? (
                "Click any starter prompt above or ask your own question below."
              ) : (
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10 }}>
                  <span>
                    Load the 4 sample files or drop your own logs, CSVs, code, or docs in the left rail.
                  </span>
                  <button type="button" className="btn btn-emerald" onClick={onLoadSamples}>
                    <PackageOpen size={14} /> Load 4 Sample Files
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const activePillId = expandedToolMsg[msg.id] ?? null;
            const activeStep = msg.toolSteps?.find((s) => s.id === activePillId);

            return (
              <div key={msg.id} className={`msg-row ${msg.role}`}>
                <div className="msg-meta">
                  <span style={{ fontWeight: 600, color: "var(--text-secondary)" }}>
                    {msg.role === "user" ? "You" : "TinyHarness"}
                  </span>
                  {msg.role === "assistant" && msg.bypassed !== undefined && (
                    <span className={`badge ${msg.bypassed ? "badge-rose" : "badge-emerald"}`}>
                      {msg.bypassed ? "Raw Truncation" : "Harness"}
                    </span>
                  )}
                  {msg.role === "assistant" &&
                    msg.savingsPercent !== undefined &&
                    msg.rawDocumentsTokens !== undefined &&
                    msg.rawDocumentsTokens > 0 && (
                      <span className="badge badge-cyan mono">
                        {msg.savingsPercent.toFixed(1)}% saved
                      </span>
                    )}
                  {msg.role === "assistant" && msg.citations && msg.citations.checked > 0 && (
                    <span
                      className={`badge ${
                        msg.citations.unsupported.length === 0 ? "badge-emerald" : "badge-amber"
                      } mono`}
                    >
                      {msg.citations.supported}/{msg.citations.checked} citations verified
                    </span>
                  )}
                </div>

                <div className="msg-bubble">
                  {/* Inline collapsible tool-call pills */}
                  {msg.toolSteps && msg.toolSteps.length > 0 && (
                    <>
                      <div className="msg-tool-pills">
                        {msg.toolSteps.map((step) => {
                          const isOpen = activePillId === step.id;
                          return (
                            <button
                              key={step.id}
                              type="button"
                              className="tool-pill"
                              onClick={() =>
                                setExpandedToolMsg((prev) => ({
                                  ...prev,
                                  [msg.id]: isOpen ? null : step.id,
                                }))
                              }
                            >
                              {isOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                              <Wrench size={11} style={{ color: "var(--cyan)" }} />
                              <span className="mono">{step.name}</span>
                              <span className="mono" style={{ color: "var(--text-muted)" }}>
                                {step.durationMs}ms
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      {activeStep && (
                        <div className="tool-pill-detail">
                          <div style={{ color: "var(--accent)", marginBottom: 4 }}>
                            {activeStep.describe} ({activeStep.resultTokens} tok)
                          </div>
                          <div>Args: {JSON.stringify(activeStep.args)}</div>
                          <div style={{ marginTop: 4 }}>
                            Result:{" "}
                            {activeStep.error
                              ? activeStep.error
                              : JSON.stringify(activeStep.result ?? { summary: activeStep.summary })}
                          </div>
                        </div>
                      )}
                    </>
                  )}

                  {msg.error && (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "flex-start",
                        gap: 8,
                        padding: "8px 10px",
                        borderRadius: "var(--radius-sm)",
                        background: "var(--rose-dim)",
                        border: "1px solid rgba(244, 63, 94, 0.35)",
                        color: "#fda4af",
                        marginBottom: msg.text ? 8 : 0,
                        fontSize: 12,
                      }}
                    >
                      <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                      <span>{msg.error}</span>
                    </div>
                  )}

                  {msg.role === "assistant" && showThinking && msg.thinking && (
                    <ThinkingBlock thinking={msg.thinking} isThinking={msg.isThinking} />
                  )}

                  {msg.text ? (
                    msg.role === "user" ? (
                      <div dir="auto" style={{ whiteSpace: "pre-wrap" }}>{msg.text}</div>
                    ) : (
                      <MarkdownWithCitations
                        text={msg.text}
                        citations={msg.citations}
                        onJumpToCitation={onJumpToCitation}
                      />
                    )
                  ) : msg.streaming && !msg.isThinking ? (
                    <span style={{ color: "var(--text-muted)" }}>Thinking & running tools...</span>
                  ) : null}
                </div>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {/* Composer */}
      <div className="chat-composer">
        <div className="composer-box">
          <textarea
            className="composer-input"
            dir="auto"
            rows={2}
            placeholder={
              documents.length === 0
                ? "Say hi, ask a question, or load files in the left rail... (Enter to send)"
                : "Ask anything — chat normally or inspect logs, CSVs, handbook, or tiny-note... (Enter to send)"
            }
            value={inputText}
            onChange={(e) => onChangeInput(e.target.value)}
            onKeyDown={handleKeyDown}
          />
          {isRunning ? (
            <button type="button" className="btn btn-sm" onClick={onStop} title="Stop generation">
              <Square size={12} /> Stop
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!inputText.trim()}
              onClick={() => onSend()}
            >
              <ArrowUp size={13} /> Send
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
