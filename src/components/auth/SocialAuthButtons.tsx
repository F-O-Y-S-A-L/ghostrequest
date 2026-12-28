import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { ApiClientError, authApi, getApiBaseUrl } from '../../services/apiClient';
import {
  extractOAuthCallbackOrigin,
  getAllowedOAuthOrigins,
  getPopupWindowFeatures,
  isPopupClosed,
  parseOAuthCallbackMessage,
} from '../../utils/oauthPopup';

interface SocialAuthButtonsProps {
  mode: 'login' | 'register' | 'reauth_delete' | 'reauth_cancel';
  disabled?: boolean;
  providers?: ('google' | 'github')[];
  hideDivider?: boolean;
  onSuccess?: () => Promise<void>;
  onReauthSuccess?: (reauthToken: string, provider: 'google' | 'github') => void | Promise<void>;
  onError: (message: string, meta?: { code?: string; scheduledDeletionAt?: string }) => void;
}

type Provider = 'google' | 'github';

function GoogleIcon() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

function GitHubIcon() {
  return (
    <svg className="h-4 w-4 shrink-0 fill-current" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.55 0-.27-.01-1.17-.02-2.12-3.2.7-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.69-1.28-1.69-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.03 1.76 2.69 1.25 3.35.96.1-.74.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.18-3.09-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.16 1.18a10.9 10.9 0 0 1 5.76 0c2.2-1.49 3.16-1.18 3.16-1.18.63 1.58.23 2.75.11 3.04.74.81 1.18 1.83 1.18 3.09 0 4.41-2.69 5.38-5.26 5.67.41.36.78 1.06.78 2.13 0 1.54-.01 2.78-.01 3.16 0 .31.21.67.8.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z" />
    </svg>
  );
}

export function SocialAuthButtons({
  mode,
  disabled = false,
  providers,
  hideDivider = false,
  onSuccess,
  onReauthSuccess,
  onError,
}: SocialAuthButtonsProps) {
  const [activeProvider, setActiveProvider] = useState<Provider | null>(null);
  const popupRef = useRef<Window | null>(null);
  const callbackOriginRef = useRef<string | undefined>(undefined);
  const pollTimerRef = useRef<number | null>(null);
  const attemptIdRef = useRef(0);
  const settledRef = useRef(true);
  const mountedRef = useRef(true);
  const onSuccessRef = useRef(onSuccess);
  const onReauthSuccessRef = useRef(onReauthSuccess);
  const onErrorRef = useRef(onError);
  onSuccessRef.current = onSuccess;
  onReauthSuccessRef.current = onReauthSuccess;
  onErrorRef.current = onError;

  const isReauth = mode === 'reauth_delete' || mode === 'reauth_cancel';
  const visibleProviders: Provider[] =
    providers && providers.length > 0 ? providers : ['google', 'github'];

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const closePopupSafely = useCallback((popup: Window | null) => {
    if (!popup) return;
    try {
      if (!popup.closed) {
        popup.close();
      }
    } catch {
      // Ignore cross-origin close errors.
    }
  }, []);

  const resetPopupState = useCallback(
    (shouldClose = false) => {
      stopPolling();
      const popup = popupRef.current;
      popupRef.current = null;
      callbackOriginRef.current = undefined;
      if (shouldClose) {
        closePopupSafely(popup);
      }
    },
    [closePopupSafely, stopPolling],
  );

  const finalizeSuccess = useCallback(
    (attemptId: number, silentOnFailure = false) => {
      if (settledRef.current || attemptId !== attemptIdRef.current) return;
      settledRef.current = true;
      resetPopupState(false);

      if (!onSuccessRef.current) {
        if (mountedRef.current && attemptId === attemptIdRef.current) {
          setActiveProvider(null);
        }
        return;
      }

      void onSuccessRef
        .current()
        .catch((err) => {
          if (!mountedRef.current || silentOnFailure || attemptId !== attemptIdRef.current) {
            return;
          }
          onErrorRef.current(
            err instanceof Error
              ? err.message
              : 'Unable to complete sign-in after OAuth callback.',
          );
        })
        .finally(() => {
          if (mountedRef.current && attemptId === attemptIdRef.current) {
            setActiveProvider(null);
          }
        });
    },
    [resetPopupState],
  );

  useEffect(() => {
    mountedRef.current = true;

    const handleMessage = (event: MessageEvent) => {
      let apiBaseUrl: string | undefined;
      try {
        apiBaseUrl = getApiBaseUrl();
      } catch {
        apiBaseUrl = undefined;
      }
      const allowedOrigins = getAllowedOAuthOrigins(
        window.location.origin,
        apiBaseUrl,
        callbackOriginRef.current,
      );
      const message = parseOAuthCallbackMessage(event, popupRef.current, allowedOrigins);
      if (!message) return;

      const currentAttempt = attemptIdRef.current;
      if (settledRef.current) return;

      if (message.type === 'OAUTH_REAUTH_SUCCESS' && isReauth) {
        settledRef.current = true;
        resetPopupState(false);
        Promise.resolve(onReauthSuccessRef.current?.(message.reauthToken, message.provider))
          .catch((err) => {
            if (mountedRef.current && currentAttempt === attemptIdRef.current) {
              onErrorRef.current(
                err instanceof Error ? err.message : 'Unable to complete re-authentication.',
              );
            }
          })
          .finally(() => {
            if (mountedRef.current && currentAttempt === attemptIdRef.current) {
              setActiveProvider(null);
            }
          });
      } else if (message.type === 'OAUTH_REAUTH_ERROR' && isReauth) {
        settledRef.current = true;
        resetPopupState(true);
        if (mountedRef.current) {
          setActiveProvider(null);
          onErrorRef.current(message.error || 'OAuth re-authentication failed.', {
            code: message.code,
          });
        }
      } else if (message.type === 'OAUTH_AUTH_SUCCESS' && !isReauth) {
        finalizeSuccess(currentAttempt, false);
      } else if (message.type === 'OAUTH_AUTH_ERROR' && !isReauth) {
        settledRef.current = true;
        resetPopupState(true);
        if (mountedRef.current) {
          setActiveProvider(null);
          onErrorRef.current(message.error || 'OAuth authentication failed.', {
            code: message.code,
            scheduledDeletionAt: message.scheduledDeletionAt,
          });
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      mountedRef.current = false;
      window.removeEventListener('message', handleMessage);
      resetPopupState(true);
    };
  }, [finalizeSuccess, isReauth, resetPopupState]);

  const startOAuth = async (provider: Provider) => {
    onError('');

    // Open the popup synchronously within the user click gesture to avoid browser popup blockers.
    const popup = window.open(
      'about:blank',
      'ghost_request_oauth_popup',
      getPopupWindowFeatures(window),
    );

    if (!popup) {
      setActiveProvider(null);
      onError('Pop-ups were blocked by your browser. Please allow pop-ups and try again.');
      return;
    }

    try {
      popup.document.title = 'Connecting… — Ghost Request';
    } catch {
      // Ignore cross-origin restrictions if the named window was still on another origin.
    }

    resetPopupState(false);
    const attemptId = ++attemptIdRef.current;
    settledRef.current = false;
    popupRef.current = popup;
    setActiveProvider(provider);

    try {
      const { url } =
        mode === 'reauth_delete'
          ? await authApi.getOAuthReauthUrl(provider)
          : await authApi.getOAuthUrl(provider, mode);

      if (!mountedRef.current || attemptId !== attemptIdRef.current || settledRef.current) {
        closePopupSafely(popup);
        return;
      }

      if (isPopupClosed(popup)) {
        settledRef.current = true;
        resetPopupState(false);
        setActiveProvider(null);
        return;
      }

      callbackOriginRef.current = extractOAuthCallbackOrigin(url);
      popup.location.replace(url);

      pollTimerRef.current = window.setInterval(() => {
        if (attemptId !== attemptIdRef.current || settledRef.current) {
          stopPolling();
          return;
        }
        if (!isPopupClosed(popup)) return;
        if (isReauth) {
          settledRef.current = true;
          resetPopupState(false);
          if (mountedRef.current) {
            setActiveProvider(null);
          }
          return;
        }
        // If a provider COOP header severed window.opener, attempt one silent session recovery via refresh cookie.
        finalizeSuccess(attemptId, true);
      }, 500);
    } catch (err) {
      if (attemptId !== attemptIdRef.current) {
        closePopupSafely(popup);
        return;
      }
      settledRef.current = true;
      resetPopupState(true);
      if (mountedRef.current) {
        setActiveProvider(null);
        onError(
          err instanceof ApiClientError
            ? err.message
            : `Unable to start ${provider === 'google' ? 'Google' : 'GitHub'} authentication.`,
        );
      }
    }
  };

  const verb =
    mode === 'register' ? 'Sign up' : isReauth ? 'Verify' : 'Continue';
  const busy = disabled || activeProvider !== null;

  return (
    <div className="space-y-4">
      <div className="space-y-2.5">
        {visibleProviders.includes('google') && (
          <button
            type="button"
            onClick={() => void startOAuth('google')}
            disabled={busy}
            className="inline-flex h-10 w-full items-center justify-center gap-2.5 rounded-md border border-line bg-surface px-3.5 text-[13.5px] font-medium text-ink hover:bg-surface-hover hover:border-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
          >
            {activeProvider === 'google' ? (
              <Loader2 className="h-4 w-4 animate-spin text-ink-muted" />
            ) : (
              <GoogleIcon />
            )}
            <span>{activeProvider === 'google' ? 'Connecting…' : `${verb} with Google`}</span>
          </button>
        )}

        {visibleProviders.includes('github') && (
          <button
            type="button"
            onClick={() => void startOAuth('github')}
            disabled={busy}
            className="inline-flex h-10 w-full items-center justify-center gap-2.5 rounded-md border border-line bg-surface px-3.5 text-[13.5px] font-medium text-ink hover:bg-surface-hover hover:border-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
          >
            {activeProvider === 'github' ? (
              <Loader2 className="h-4 w-4 animate-spin text-ink-muted" />
            ) : (
              <GitHubIcon />
            )}
            <span>{activeProvider === 'github' ? 'Connecting…' : `${verb} with GitHub`}</span>
          </button>
        )}
      </div>

      {!hideDivider && !isReauth && (
        <div className="relative flex items-center" aria-hidden="true">
          <div className="flex-1 border-t border-line" />
          <span className="px-3 text-[12px] text-ink-muted">or continue with email</span>
          <div className="flex-1 border-t border-line" />
        </div>
      )}
    </div>
  );
}
