/**
 * The demos' entry: one page, routed by the hash (#/ is the gallery, #/<slug> a demo), so that a
 * model loaded for one demo stays loaded for the next.
 */
import { Component, Suspense, useEffect, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import "./kit/standalone.css";
import "./kit/kit.css";
import "./kit/theme.css";
import { DemoShell } from "./kit/DemoShell.js";
import { EngineProvider } from "./kit/EngineContext.js";
import { Gallery } from "./gallery.js";
import { DEMOS } from "./registry.js";

function readRoute(): string {
  return window.location.hash.replace(/^#\/?/, "").split(/[/?]/)[0] ?? "";
}

function useRoute(): string {
  const [route, setRoute] = useState(readRoute);
  useEffect(() => {
    const onChange = () => {
      setRoute(readRoute());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}

/** One broken demo must not blank the page or the others. */
class DemoBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="kit-panel">
        <div className="kit-panel-body kit-stack">
          <strong>This demo stopped with an error.</strong>
          <code className="mono">{this.state.error.message}</code>
          <div>
            <button type="button" className="btn" onClick={() => this.setState({ error: null })}>
              Try again
            </button>
          </div>
        </div>
      </div>
    );
  }
}

function App() {
  const route = useRoute();
  const entry = DEMOS.find((candidate) => candidate.meta.slug === route);

  useEffect(() => {
    document.title = entry ? `${entry.meta.title} · local model demos` : "Ten things a free, private model in a web page can do";
  }, [entry]);

  if (!entry) return <Gallery />;
  const { meta, Component: Demo } = entry;
  return (
    <DemoShell meta={meta} key={meta.slug}>
      <DemoBoundary>
        <Suspense fallback={<div className="kit-empty">Loading the demo…</div>}>
          <Demo />
        </Suspense>
      </DemoBoundary>
    </DemoShell>
  );
}

// In development an edit to a demo's meta.ts re-runs this file: keep the one root and render into it again.
type RootHolder = HTMLElement & { __demosRoot?: Root };
const container = document.getElementById("root") as RootHolder;
const root = container.__demosRoot ?? (container.__demosRoot = createRoot(container));
root.render(
  <EngineProvider>
    <App />
  </EngineProvider>,
);
