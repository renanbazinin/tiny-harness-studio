import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { I18nProvider } from "./i18n/I18nProvider";
import { installAppUpdateListener } from "./lib/appUpdate";
import "./styles.css";
import "../demos/kit/theme.css";
import "./studio.css";

// Before the first render, so a lazy chunk that fails during it already counts: after a deploy the
// page says it is out of date and offers a reload.
installAppUpdateListener();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <I18nProvider>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </I18nProvider>
  </StrictMode>,
);

// Dev builds only, with ?acceptance in the URL: the acceptance test runner (acceptance/README.md).
if (import.meta.env.DEV && new URLSearchParams(window.location.search).has("acceptance")) void import("../acceptance/runner");
