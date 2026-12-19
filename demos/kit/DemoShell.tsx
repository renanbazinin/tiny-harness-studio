/** The frame around every demo: back link, engine pill, title, "how it works", the scripted notice. */
import { useState, type ReactNode } from "react";
import { ThemeToggle } from "./ThemeToggle.js";
import { ArrowLeft } from "lucide-react";
import { EngineBar, EngineMeter } from "./EngineBar.js";
import { useAppSession } from "./EngineContext.js";
import { AUDIENCE_LABEL, type DemoMeta } from "./meta.js";

function ScriptedNotice() {
  const { engine } = useAppSession();
  const [hidden, setHidden] = useState(false);
  if (engine.kind !== "scripted" || hidden) return null;
  return (
    <div className="kit-scripted" role="note">
      <span>
        <strong>Scripted demo.</strong> Handwritten rules simulate the replies. Select a model above to try live AI.
      </span>
      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setHidden(true)}>
        Hide
      </button>
    </div>
  );
}

export function DemoShell({ meta, children, embedded }: { meta: DemoMeta; children: ReactNode; embedded?: boolean }) {
  return (
    <div className="kit-page">
      {!embedded && <header className="kit-top">
        <a className="kit-back" href="#/">
          <ArrowLeft size={14} aria-hidden /> All demos
        </a>
        <div className="kit-tools"><EngineBar /><ThemeToggle /></div>
      </header>}
      <div className="kit-hero">
        <div className="kit-hero-tags">
          <span className={`badge kit-aud-${meta.audience}`}>{AUDIENCE_LABEL[meta.audience]}</span>
          {meta.status === "mock" ? <span className="badge badge-amber">Partly staged</span> : null}
        </div>
        <h1>{meta.title}</h1>
        <p className="kit-tagline">{meta.tagline}</p>
      </div>
      <details className="kit-how">
        <summary>How it works, and why it needs a local model</summary>
        <div className="kit-how-grid">
          <div className="kit-how-model">
            <h4>The model's job</h4>
            <p>{meta.modelJob}</p>
          </div>
          <div className="kit-how-code">
            <h4>Code's job</h4>
            <p>{meta.codeJob}</p>
          </div>
          <div className="kit-how-why">
            <h4>Why local and small</h4>
            <p>{meta.whyLocal}</p>
          </div>
          <div className="kit-how-new">
            <h4>What differs from what exists</h4>
            <p>{meta.newHere}</p>
          </div>
        </div>
      </details>
      {!embedded && <ScriptedNotice />}
      <main className="kit-main">{children}</main>
      <footer className="kit-foot">
        <EngineMeter />
        <span>
          Built on <a href="https://github.com/renanbazinin/keyhole-harness">keyhole-harness</a>. No server of ours.
        </span>
      </footer>
    </div>
  );
}
