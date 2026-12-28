export type OAuthPopupMode = 'login' | 'register';

export type OAuthCallbackMessage =
  | { type: 'OAUTH_AUTH_SUCCESS' }
  | { type: 'OAUTH_AUTH_ERROR'; error?: string };

/**
 * Returns the exact set of origins permitted to deliver OAuth postMessage events.
 * Uses the current runtime origin and, when configured as an absolute URL, the API base origin.
 * Never hardcodes localhost or production domains.
 */
export function getAllowedOAuthOrigins(
  windowOrigin: string,
  apiBaseUrl?: string,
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
  const data = event.data as { type?: unknown; error?: unknown } | null;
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
