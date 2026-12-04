import { Component, type ErrorInfo, type ReactElement, type ReactNode } from "react";
import { useI18n } from "../i18n/I18nProvider";

/** Renders the fallback for a caught error; `reset` clears it and renders the children again. */
export type ErrorFallbackRender = (error: unknown, reset: () => void) => ReactNode;

/** Props of {@link ErrorBoundary}. */
export type ErrorBoundaryProps = {
  children?: ReactNode;
  /**
   * What to show instead of the crashed subtree. Default: {@link ErrorFallback} (a small translated
   * "Something went wrong" panel with a Try again button). Per-message use: fall back to the raw text.
   */
  fallback?: ErrorFallbackRender;
  /**
   * When any value changes (compared with `Object.is`, position by position), a caught error is
   * cleared and the children render again, e.g. `[uiMode]` or `[message.id, message.text]`.
   */
  resetKeys?: readonly unknown[];
  /** Called once per caught error (logging). Errors thrown by the callback are ignored. */
  onError?: (error: unknown, info: ErrorInfo) => void;
};

type ErrorBoundaryState = {
  /** Separate flag: `throw null` / `throw undefined` must still show the fallback. */
  hasError: boolean;
  error: unknown;
};

/**
 * True when two reset-key lists differ: a different length, or any position whose values are not
 * `Object.is`-equal. Missing lists count as empty.
 */
export function resetKeysChanged(
  previous: readonly unknown[] | undefined,
  next: readonly unknown[] | undefined,
): boolean {
  const a = previous ?? [];
  const b = next ?? [];
  if (a.length !== b.length) return true;
  for (let i = 0; i < a.length; i++) {
    if (!Object.is(a[i], b[i])) return true;
  }
  return false;
}

/** Raw technical message of anything thrown (English, for a Details disclosure). Never throws. */
export function describeThrown(error: unknown): string {
  try {
    if (error instanceof Error) return error.message || error.name;
    if (typeof error === "string") return error;
    if (error === null || error === undefined) return String(error);
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") return message;
    return String(error);
  } catch {
    return "Unknown error";
  }
}

/**
 * Catches render / lifecycle errors of its subtree and shows a fallback instead of unmounting the
 * whole app. Wrap the app once (src/main.tsx), each view (src/App.tsx) and, later, each message body.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { hasError: false, error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { hasError: true, error };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    try {
      this.props.onError?.(error, info);
    } catch {
      // A failing logger must not break the fallback.
    }
  }

  override componentDidUpdate(previous: ErrorBoundaryProps): void {
    if (this.state.hasError && resetKeysChanged(previous.resetKeys, this.props.resetKeys)) this.reset();
  }

  /** Clear the caught error and render the children again. */
  reset = (): void => {
    this.setState({ hasError: false, error: null });
  };

  override render(): ReactNode {
    if (!this.state.hasError) return this.props.children ?? null;
    const render: ErrorFallbackRender =
      this.props.fallback ?? ((error, reset) => <ErrorFallback error={error} onReset={reset} />);
    return render(this.state.error, this.reset);
  }
}

/** Props of {@link ErrorFallback}. */
export type ErrorFallbackProps = {
  error: unknown;
  onReset: () => void;
};

/** Default fallback: translated headline and hint, the raw error under "Details", and Try again. */
export function ErrorFallback({ error, onReset }: ErrorFallbackProps): ReactElement {
  const { t } = useI18n();
  const detail = describeThrown(error);
  return (
    <div
      role="alert"
      className="error-boundary"
      style={{
        margin: "16px auto",
        maxWidth: 520,
        padding: "14px 16px",
        borderRadius: 10,
        border: "1px solid rgba(244, 63, 94, 0.35)",
        background: "rgba(244, 63, 94, 0.08)",
        color: "inherit",
        display: "flex",
        flexDirection: "column",
        gap: 8,
        fontSize: 13,
      }}
    >
      <strong style={{ fontSize: 14 }}>{t("app.error.title")}</strong>
      <span>{t("app.error.body")}</span>
      {detail ? (
        <details>
          <summary style={{ cursor: "pointer" }}>{t("common.details")}</summary>
          <pre dir="ltr" style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: 11.5, margin: "6px 0 0" }}>
            {detail}
          </pre>
        </details>
      ) : null}
      <div>
        <button type="button" className="btn btn-sm" onClick={onReset}>
          {t("app.error.tryAgain")}
        </button>
      </div>
    </div>
  );
}
