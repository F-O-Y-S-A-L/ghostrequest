export type OAuthPopupMode = 'login' | 'register' | 'reauth_delete' | 'reauth_cancel';

export type OAuthCallbackMessage =
  | { type: 'OAUTH_AUTH_SUCCESS' }
  | {
      type: 'OAUTH_AUTH_ERROR';
      error?: string;
      code?: string;
      scheduledDeletionAt?: string;
    }
  | {
      type: 'OAUTH_REAUTH_SUCCESS';
      provider: 'google' | 'github';
      reauthToken: string;
      intent?: 'reauth_delete' | 'reauth_cancel';
    }
  | {
      type: 'OAUTH_REAUTH_ERROR';
      provider?: 'google' | 'github';
      error?: string;
      code?: string;
    };

/**
 * Returns the exact set of origins permitted to deliver OAuth postMessage events.
 * Uses the current runtime origin and, when configured as an absolute URL, the API base origin.
 * Never hardcodes localhost or production domains.
 */
export function extractOAuthCallbackOrigin(authUrl: string): string | undefined {
  try {
    const redirectUri = new URL(authUrl).searchParams.get('redirect_uri');
    if (!redirectUri) return undefined;
    const parsed = new URL(redirectUri);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    return parsed.origin && parsed.origin !== 'null' ? parsed.origin : undefined;
  } catch {
    return undefined;
  }
}

export function getAllowedOAuthOrigins(
  windowOrigin: string,
  apiBaseUrl?: string,
  callbackOrigin?: string,
): string[] {
  const origins = new Set<string>();
  if (windowOrigin && windowOrigin !== 'null') {
    origins.add(windowOrigin);
  }
  const trimmedApi = apiBaseUrl?.trim();
  if (trimmedApi && (trimmedApi.startsWith('http://') || trimmedApi.startsWith('https://'))) {
    try {
      const apiOrigin = new URL(trimmedApi).origin;
      if (apiOrigin && apiOrigin !== 'null') {
        origins.add(apiOrigin);
      }
    } catch {
      // Ignore malformed API base URLs and fall back to window origin only.
    }
  }
  const trimmedCallback = callbackOrigin?.trim();
  if (
    trimmedCallback &&
    (trimmedCallback.startsWith('http://') || trimmedCallback.startsWith('https://'))
  ) {
    try {
      const origin = new URL(trimmedCallback).origin;
      if (origin && origin !== 'null') {
        origins.add(origin);
      }
    } catch {
      // Ignore malformed callback origins.
    }
  }
  return Array.from(origins);
}

/**
 * Validates an incoming postMessage event for OAuth completion.
 * Requires both an allowed origin and an exact match against the opened popup window reference.
 */
export function parseOAuthCallbackMessage(
  event: Pick<MessageEvent, 'origin' | 'source' | 'data'>,
  expectedPopup: unknown,
  allowedOrigins: readonly string[],
): OAuthCallbackMessage | null {
  if (!expectedPopup || event.source !== expectedPopup) {
    return null;
  }
  if (!allowedOrigins.includes(event.origin)) {
    return null;
  }
  const data = event.data as {
    type?: unknown;
    error?: unknown;
    code?: unknown;
    scheduledDeletionAt?: unknown;
    provider?: unknown;
    reauthToken?: unknown;
    intent?: unknown;
  } | null;
  if (!data || typeof data !== 'object') {
    return null;
  }
  if (data.type === 'OAUTH_AUTH_SUCCESS') {
    return { type: 'OAUTH_AUTH_SUCCESS' };
  }
  if (data.type === 'OAUTH_AUTH_ERROR') {
    return {
      type: 'OAUTH_AUTH_ERROR',
      error: typeof data.error === 'string' && data.error.trim() ? data.error : undefined,
      code: typeof data.code === 'string' && data.code.trim() ? data.code : undefined,
      scheduledDeletionAt:
        typeof data.scheduledDeletionAt === 'string' && data.scheduledDeletionAt.trim()
          ? data.scheduledDeletionAt
          : undefined,
    };
  }
  if (
    data.type === 'OAUTH_REAUTH_SUCCESS' &&
    (data.provider === 'google' || data.provider === 'github') &&
    typeof data.reauthToken === 'string' &&
    data.reauthToken.trim().length > 0
  ) {
    return {
      type: 'OAUTH_REAUTH_SUCCESS',
      provider: data.provider,
      reauthToken: data.reauthToken.trim(),
      intent:
        data.intent === 'reauth_delete' || data.intent === 'reauth_cancel'
          ? data.intent
          : undefined,
    };
  }
  if (data.type === 'OAUTH_REAUTH_ERROR') {
    return {
      type: 'OAUTH_REAUTH_ERROR',
      provider:
        data.provider === 'google' || data.provider === 'github' ? data.provider : undefined,
      error: typeof data.error === 'string' && data.error.trim() ? data.error : undefined,
      code: typeof data.code === 'string' && data.code.trim() ? data.code : undefined,
    };
  }
  return null;
}

export function getPopupWindowFeatures(
  win: Pick<Window, 'screenX' | 'screenY' | 'outerWidth' | 'outerHeight'>,
  width = 560,
  height = 680,
): string {
  const left = win.screenX + Math.max(0, (win.outerWidth - width) / 2);
  const top = win.screenY + Math.max(0, (win.outerHeight - height) / 2);
  return `width=${width},height=${height},left=${left},top=${top},menubar=no,toolbar=no,status=no`;
}

export function isPopupClosed(popup: Pick<Window, 'closed'> | null): boolean {
  if (!popup) return true;
  try {
    return Boolean(popup.closed);
  } catch {
    return false;
  }
}
