import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiClientError,
  authApi,
  type BackendUser,
} from '../services/apiClient';

export function useAuth() {
  const [user, setUser] = useState<BackendUser | null>(null);
  const [isCheckingSession, setIsCheckingSession] = useState(true);
  const sessionEpochRef = useRef(0);

  useEffect(() => {
    let active = true;
    const initEpoch = sessionEpochRef.current;

    (async () => {
      try {
        const refreshed = await authApi.refresh();
        if (active && sessionEpochRef.current === initEpoch && refreshed?.user) {
          setUser(refreshed.user);
        }
      } finally {
        if (active) {
          setIsCheckingSession(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    sessionEpochRef.current += 1;
    const res = await authApi.login({ email, password });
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
    sessionEpochRef.current += 1;
    const res = await authApi.verifyEmail({ email, code });
    setUser(res.user);
    return res.user;
  }, []);

  const completeOAuthSession = useCallback(async () => {
    const attemptEpoch = ++sessionEpochRef.current;
    const refreshed = await authApi.refresh();
    if (!refreshed?.user) {
      throw new ApiClientError(
        'Could not establish a session after OAuth sign-in. Ensure cookies are enabled and try again.',
        401,
      );
    }
    if (sessionEpochRef.current === attemptEpoch) {
      setUser(refreshed.user);
      setIsCheckingSession(false);
    }
    return refreshed.user;
  }, []);

  const clearSession = useCallback(() => {
    sessionEpochRef.current += 1;
    setUser(null);
    setIsCheckingSession(false);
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
