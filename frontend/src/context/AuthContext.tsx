import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  clearAuthSession,
  getStoredAccessToken,
  getStoredRefreshToken,
  setTokenListener,
  storeAuthSession,
} from "../api/client";
import { authApi } from "../api/endpoints";
import { STORAGE_KEYS } from "../config";
import type { AuthResponse, SelfRegisterRole, User } from "../types";

interface AuthContextValue {
  user: User | null;
  accessToken: string | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<User>;
  register: (payload: {
    full_name: string;
    email: string;
    phone?: string;
    password: string;
    role: SelfRegisterRole;
  }) => Promise<User>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function loadStoredUser(): User | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEYS.USER);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(loadStoredUser);
  const [accessToken, setAccessToken] = useState<string | null>(getStoredAccessToken);
  const [isLoading, setIsLoading] = useState<boolean>(Boolean(getStoredAccessToken()));

  useEffect(() => {
    setTokenListener((tokens: AuthResponse | null) => {
      if (tokens) {
        setUser(tokens.user);
        setAccessToken(tokens.access_token);
      } else {
        setUser(null);
        setAccessToken(null);
      }
    });
    return () => setTokenListener(null);
  }, []);

  useEffect(() => {
    const token = getStoredAccessToken();
    if (!token) {
      setIsLoading(false);
      return;
    }
    let cancelled = false;
    authApi
      .me()
      .then((res) => {
        if (!cancelled) {
          setUser(res.user);
          sessionStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(res.user));
        }
      })
      .catch(() => {
        if (!cancelled) {
          clearAuthSession();
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (email: string, password: string): Promise<User> => {
    const data = await authApi.login({ email, password });
    storeAuthSession(data);
    return data.user;
  }, []);

  const register = useCallback(
    async (payload: {
      full_name: string;
      email: string;
      phone?: string;
      password: string;
      role: SelfRegisterRole;
    }): Promise<User> => {
      const data = await authApi.register(payload);
      storeAuthSession(data);
      return data.user;
    },
    [],
  );

  const logout = useCallback(async () => {
    const refreshToken = getStoredRefreshToken();
    try {
      await authApi.logout(refreshToken);
    } catch {
      // Clear local session even if token already expired or server unreachable.
    } finally {
      clearAuthSession();
    }
  }, []);

  const value = useMemo(
    () => ({ user, accessToken, isLoading, login, register, logout }),
    [user, accessToken, isLoading, login, register, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
