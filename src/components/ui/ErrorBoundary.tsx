
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = {
    hasError: false,
  };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[Ghost Request] React rendering error:', error);
    console.error('[Ghost Request] Component stack:', info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-canvas text-ink flex items-center justify-center p-6">
          <div className="w-full max-w-md rounded-lg border border-line bg-surface p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-md border border-status-err/30 bg-status-err/10 text-status-err">
                <AlertTriangle className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h1 className="text-[16px] font-semibold text-ink">
                  Something went wrong
                </h1>
                <p className="text-[13px] text-ink-secondary">
                  Ghost Request hit an unexpected display error.
                </p>
              </div>
            </div>

            <p className="text-[13px] text-ink-muted leading-relaxed">
              Your project data and traces are safe. Reload the page to restore the workspace.
            </p>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={this.handleReload}
                className="inline-flex h-9 items-center gap-2 rounded-md bg-accent px-4 text-[13px] font-medium text-white transition-colors hover:bg-accent/90 cursor-pointer"
              >
                <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                Reload workspace
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
