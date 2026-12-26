import { useCallback, useEffect, useState } from 'react';
import {
  ApiClientError,
  authApi,
  type BackendUser,
} from '../services/apiClient';

const SESSION_HINT_KEY = 'ghost_request_session_hint';

function hasSessionHint(): boolean {
  try {
    return window.localStorage.getItem(SESSION_HINT_KEY) === '1';
  } catch {
    return false;
  }
}

function setSessionHint(active: boolean): void {
  try {
    if (active) {
      window.localStorage.setItem(SESSION_HINT_KEY, '1');
    } else {
      window.localStorage.removeItem(SESSION_HINT_KEY);
    }
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

export function useAuth() {
  const [user, setUser] = useState<BackendUser | null>(null);
  const [isCheckingSession, setIsCheckingSession] = useState(() => hasSessionHint());

  useEffect(() => {
    if (!hasSessionHint()) {
      setIsCheckingSession(false);
      return;
    }

    let active = true;
    (async () => {
      try {
        const refreshed = await authApi.refresh();
        if (active) {
          if (refreshed?.user) {
            setUser(refreshed.user);
          } else {
            setSessionHint(false);
          }
        }
      } finally {
        if (active) setIsCheckingSession(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res = await authApi.login({ email, password });
    setSessionHint(true);
    setUser(res.user);
    return res.user;
  }, []);

  const register = useCallback(
    async (input: {
      name: string;
      email: string;
      password: string;
      organization?: string;
    }) => {
      return authApi.register(input);
    },
    [],
  );

  const verifyEmail = useCallback(async (email: string, code: string) => {
    const res = await authApi.verifyEmail({ email, code });
    setSessionHint(true);
    setUser(res.user);
    return res.user;
  }, []);

  const completeOAuthSession = useCallback(async () => {
    const refreshed = await authApi.refresh();
    if (!refreshed?.user) {
      throw new ApiClientError(
        'Could not establish a session after OAuth sign-in. Ensure third-party cookies are enabled.',
        401,
      );
    }
    setSessionHint(true);
    setUser(refreshed.user);
    return refreshed.user;
  }, []);

  const clearSession = useCallback(() => {
    setSessionHint(false);
    setUser(null);
  }, []);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch (error) {
      if (!(error instanceof ApiClientError)) throw error;
    } finally {
      clearSession();
    }
  }, [clearSession]);

  return {
    user,
    isAuthenticated: Boolean(user),
    isCheckingSession,
    login,
    register,
    verifyEmail,
    completeOAuthSession,
    logout,
    clearSession,
  };
}
