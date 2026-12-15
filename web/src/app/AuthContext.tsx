import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, getAccessToken, refreshSessionOnce, setAccessToken, setUnauthorizedHandler } from '../lib/api';
import type { AuthSessionResponse, User } from '../lib/types';

interface AuthContextValue {
  user: User | null;
  accessToken: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (identifier: string, password: string) => Promise<void>;
  register: (input: { firstName: string; lastName: string; email?: string; phone?: string; password: string }) => Promise<void>;
  logout: () => Promise<void>;
  refreshMe: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const applySession = useCallback((session: AuthSessionResponse | null) => {
    const nextToken = session?.accessToken ?? null;
    setAccessToken(nextToken);
    setToken(nextToken);
    setUser(session?.user ?? null);
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.post<void>('/api/v1/auth/logout');
    } catch {
      // Même en cas d'échec réseau, on nettoie l'état local.
    } finally {
      applySession(null);
    }
  }, [applySession]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      applySession(null);
    });
    return () => setUnauthorizedHandler(() => undefined);
  }, [applySession]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const refreshed = await refreshSessionOnce();
        if (!active) return;
        if (!refreshed) {
          applySession(null);
          return;
        }
        // refreshSessionOnce a déjà stocké le token en mémoire; /refresh renvoie aussi le user
        // mais refreshSessionOnce ne retourne que le token. On récupère le profil.
        const me = await api.get<{ user: User }>('/api/v1/auth/me', { auth: true, retryOnUnauthorized: false });
        if (!active) return;
        setToken(getAccessToken());
        setUser(me.user);
      } catch {
        if (!active) return;
        applySession(null);
      } finally {
        if (active) setIsLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [applySession]);

  const login = useCallback(async (identifier: string, password: string) => {
    const session = await api.post<AuthSessionResponse>('/api/v1/auth/login', { identifier, password });
    applySession(session);
  }, [applySession]);

  const register = useCallback(async (input: { firstName: string; lastName: string; email?: string; phone?: string; password: string }) => {
    const body: Record<string, string> = {
      firstName: input.firstName,
      lastName: input.lastName,
      password: input.password,
    };
    if (input.email?.trim()) body.email = input.email.trim();
    if (input.phone?.trim()) body.phone = input.phone.trim();
    const session = await api.post<AuthSessionResponse>('/api/v1/auth/register', body);
    applySession(session);
  }, [applySession]);

  const refreshMe = useCallback(async () => {
    const me = await api.get<{ user: User }>('/api/v1/auth/me', { auth: true });
    setUser(me.user);
    setToken(getAccessToken());
  }, []);

  const value = useMemo<AuthContextValue>(() => ({
    user,
    accessToken: token,
    isAuthenticated: Boolean(user && token),
    isLoading,
    login,
    register,
    logout,
    refreshMe,
  }), [user, token, isLoading, login, register, logout, refreshMe]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
