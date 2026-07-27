import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";

interface ErrorBoundaryProps {
  children: ReactNode;
  /** Custom fallback renderer; receives the error + reset callback. */
  fallback?: (error: Error, reset: () => void) => ReactNode;
  /** Called when an error is captured (e.g. for logging/Sentry). */
  onError?: (error: Error, info: ErrorInfo) => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * React error boundary (F1.10). Catches render-time errors in its subtree,
 * shows a fallback, and exposes a reset that clears the boundary so the user
 * can retry without a full reload.
 *
 * Use a single instance near the app root (catches everything) plus
 * finer-grained instances around route outlets / heavy widgets so a localised
 * crash doesn't blank the whole app.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Forward to the optional observer (e.g. Sentry). console.error keeps a
    // local breadcrumb in dev (allowed by lint: warn/error).
    console.error("[ErrorBoundary]", error, info.componentStack);
    this.props.onError?.(error, info);
  }

  reset = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    if (this.props.fallback) {
      return this.props.fallback(error, this.reset);
    }
    return <DefaultFallback error={error} reset={this.reset} />;
  }
}

/** Default full-card fallback with a retry button. */
function DefaultFallback({ error, reset }: { error: Error; reset: () => void }) {
  const { t } = useI18n();
  return (
    <div
      role="alert"
      className="m-4 flex flex-col items-center justify-center gap-4 rounded-lg border border-danger/30 bg-danger/5 p-10 text-center"
    >
      <span className="flex h-14 w-14 items-center justify-center rounded-full bg-danger/10 text-danger">
        <AlertTriangle className="h-7 w-7" aria-hidden />
      </span>
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold text-foreground">{t("errors.renderingTitle")}</h2>
        <p className="mx-auto max-w-md text-sm text-muted-foreground">
          {t("errors.renderingBody")}
        </p>
      </div>
      {import.meta.env.DEV ? (
        <pre className="max-w-full overflow-x-auto rounded-md bg-neutral/90 p-3 text-left font-mono text-xs text-neutral-foreground">
          {error.message}
        </pre>
      ) : null}
      <Button variant="outline" leftIcon={<RefreshCw className="h-4 w-4" />} onClick={reset}>
        {t("common.retry")}
      </Button>
    </div>
  );
}
