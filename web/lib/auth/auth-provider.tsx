'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { getMe, login as apiLogin, logout as apiLogout } from '@/lib/api/auth';
import { getAccessToken, refreshSession } from '@/lib/api/client';
import type { Me } from '@/lib/api/types';

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

type AuthContextValue = {
  status: AuthStatus;
  me: Me | null;
  /** Throws `ROLE_NOT_ALLOWED` for accounts outside this portal's role. */
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Client-side session for a web portal.
 *
 * Bootstrap: silently refresh from the httpOnly cookie, then load /me and
 * require `role`. Access tokens stay in memory (lib/api/client.ts).
 */
export function AuthProvider({
  children,
  role,
}: {
  children: ReactNode;
  role: Me['role'];
}) {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [me, setMe] = useState<Me | null>(null);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      const hasSession = getAccessToken() !== null || (await refreshSession());
      if (!hasSession) {
        if (!cancelled) setStatus('unauthenticated');
        return;
      }

      try {
        const profile = await getMe();
        if (cancelled) return;
        if (profile.role !== role) {
          await apiLogout();
          if (!cancelled) setStatus('unauthenticated');
          return;
        }
        setMe(profile);
        setStatus('authenticated');
      } catch {
        if (!cancelled) setStatus('unauthenticated');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [role]);

  const login = useCallback(
    async (email: string, password: string) => {
      const result = await apiLogin(email, password);
      if (result.role !== role) {
        await apiLogout();
        throw new Error('ROLE_NOT_ALLOWED');
      }
      const profile = await getMe();
      setMe(profile);
      setStatus('authenticated');
    },
    [role],
  );

  const logout = useCallback(async () => {
    await apiLogout();
    setMe(null);
    setStatus('unauthenticated');
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ status, me, login, logout }),
    [status, me, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>');
  return context;
}
