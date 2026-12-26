import React from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';
import { clearChunkReloadGuard, isChunkLoadError } from '../utils/lazyWithRetry';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  scope?: string;
  compact?: boolean;
  onResetExtra?: () => void;
  resetExtraLabel?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  isChunkError: boolean;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '', isChunkError: false };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const chunkErr = isChunkLoadError(error);
    return {
      hasError: true,
      isChunkError: chunkErr,
      errorMessage: error instanceof Error ? error.message : String(error ?? 'Unexpected error'),
    };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error(`[QuantReplay ErrorBoundary${this.props.scope ? `:${this.props.scope}` : ''}]`, error, info);
  }

  handleRetry = () => {
    if (this.state.isChunkError) {
      clearChunkReloadGuard();
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, errorMessage: '', isChunkError: false });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const { scope, compact, onResetExtra, resetExtraLabel } = this.props;
    const { isChunkError, errorMessage } = this.state;

    return (
      <div
        role="alert"
        className={`w-full h-full flex items-center justify-center bg-[#0F0F0F] text-[#DBDBDB] ${
          compact ? 'p-4' : 'p-6 min-h-[100dvh]'
        }`}
      >
        <div className="w-full max-w-md rounded-md bg-[#1E1E1E] border border-[#2E2E2E] p-5 shadow-2xl space-y-3 text-center">
          <div className="mx-auto w-10 h-10 rounded-full bg-[#F23645]/15 border border-[#F23645]/40 flex items-center justify-center text-[#F23645]">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-[#F2F2F2]">
              {isChunkError
                ? 'A newer version of QuantReplay is available'
                : scope
                ? `${scope} hit an unexpected error`
                : 'Something went wrong'}
            </h2>
            <p className="text-xs text-[#9598A1] break-words">
              {isChunkError
                ? 'A background update or brief network drop prevented loading a module. Reload to load the latest files — your saved workspace is safe.'
                : errorMessage || 'A rendering error occurred. Your saved workspace is safe.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white text-xs font-semibold"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{isChunkError ? 'Reload Latest' : 'Retry'}</span>
            </button>
            {onResetExtra && !isChunkError && (
              <button
                type="button"
                onClick={() => {
                  onResetExtra();
                  this.handleRetry();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#2E2E2E] hover:bg-[#3A3A3A] text-[#DBDBDB] text-xs font-medium"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{resetExtraLabel || 'Reset & Retry'}</span>
              </button>
            )}
            {!compact && !isChunkError && (
              <button
                type="button"
                onClick={() => {
                  clearChunkReloadGuard();
                  window.location.reload();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#2E2E2E] hover:bg-[#2E2E2E] text-[#9598A1] hover:text-[#DBDBDB] text-xs"
              >
                Reload Page
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
