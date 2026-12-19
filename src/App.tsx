import { lazy, Suspense, useEffect, useState, type ComponentType, type ElementType, type JSX } from "react";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Spinner } from "./components/ui";
import { UrlApprovalDialog } from "./components/UrlApprovalDialog";
import { useStudioState, type StudioState } from "./hooks/useStudioState";
import { useI18n } from "./i18n";
import { ChatView } from "./views/ChatView";
import { NerdView } from "./views/NerdView";

/**
 * Dev-only Markdown fixtures page: `?md-fixtures` in development renders
 * `src/dev/MarkdownFixtures.tsx` instead of the app. The glob is empty when the file does not exist,
 * and production builds drop it (the branch is dead code there).
 */
const fixtureModules: Record<string, () => Promise<{ default: ComponentType }>> = import.meta.env.DEV
  ? import.meta.glob<{ default: ComponentType }>("./dev/MarkdownFixtures.tsx")
  : {};
const loadFixtures = fixtureModules["./dev/MarkdownFixtures.tsx"];
const MarkdownFixtures = loadFixtures ? lazy(loadFixtures) : null;

function wantsFixtures(): boolean {
  if (!import.meta.env.DEV || MarkdownFixtures === null || typeof window === "undefined") return false;
  try {
    return new URLSearchParams(window.location.search).has("md-fixtures");
  } catch {
    return false;
  }
}

function FixturesPage({ Page }: { Page: ElementType }): JSX.Element {
  const { t } = useI18n();
  return (
    <ErrorBoundary>
      <Suspense fallback={<Spinner label={t("common.loading")} />}>
        <Page />
      </Suspense>
    </ErrorBoundary>
  );
}

/**
 * The view for the hook's `uiMode`. Each view has its own error boundary (keyed by mode, and reset
 * when the mode changes), so a crash in one view keeps the hook (chats, loaded model) alive and the
 * user can switch modes or press Try again. Exported for test/app-smoke.test.tsx.
 */
export function StudioViews({ studio }: { studio: StudioState }): JSX.Element {
  const mode = studio.uiMode;
  return (
    <>
      {mode === "nerd" ? (
        <ErrorBoundary key="nerd" resetKeys={[mode]}>
          <NerdView studio={studio} />
        </ErrorBoundary>
      ) : (
        <ErrorBoundary key="chat" resetKeys={[mode]}>
          <ChatView studio={studio} />
        </ErrorBoundary>
      )}
      {/* Outside the views: a page the model asks to fetch is asked about in either mode. */}
      <UrlApprovalDialog studio={studio} />
    </>
  );
}

const AppsView = lazy(() => import("./views/AppsView"));

export function appRoute(hash: string): string | null {
  const match = /^#\/apps(?:\/([a-z0-9-]+))?\/?$/.exec(hash);
  return match ? match[1] ?? "" : null;
}

/** Keeps the browser tab title in the UI language (index.html carries the English one). */
function useDocumentTitle(route: string | null): void {
  const { t } = useI18n();
  useEffect(() => {
    if (route === null) document.title = t("app.documentTitle");
  }, [t, route]);
}

/** The app: one state hook for both views. */
function StudioApp(): JSX.Element {
  const studio = useStudioState();
  const { t } = useI18n();
  const [route, setRoute] = useState(() => appRoute(window.location.hash));
  useEffect(() => {
    const update = () => setRoute(appRoute(window.location.hash));
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  useDocumentTitle(route);
  if (route === null) return <StudioViews studio={studio} />;
  return <>
    <ErrorBoundary resetKeys={[route]}>
      <Suspense fallback={<Spinner label={t("common.loading")} />}>
        <AppsView studio={studio} slug={route} />
      </Suspense>
    </ErrorBoundary>
    <UrlApprovalDialog studio={studio} />
  </>;
}

export default function App(): JSX.Element {
  if (MarkdownFixtures !== null && wantsFixtures()) return <FixturesPage Page={MarkdownFixtures} />;
  return <StudioApp />;
}
