import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { ApiError } from "@/api/client";
import { authApi } from "@/api/endpoints";
import type { UserProfile } from "@/api/types";
import { SESSION_EXPIRED_EVENT, clearTokens, getTokens, setTokens } from "./tokenStorage";

type AuthStatus = "loading" | "authenticated" | "anonymous";

interface AuthContextValue {
  status: AuthStatus;
  user: UserProfile | null;
  login: (username: string, password: string) => Promise<UserProfile>;
  logout: () => Promise<void>;
  hasPermission: (code: string) => boolean;
  /** Replace the cached profile after the user edits it. */
  updateUser: (profile: UserProfile) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [status, setStatus] = useState<AuthStatus>(() => (getTokens() ? "loading" : "anonymous"));

  // Restore the session from stored tokens on first load.
  useEffect(() => {
    if (!getTokens()) return;
    let cancelled = false;
    authApi
      .me()
      .then((profile) => {
        if (cancelled) return;
        setUser(profile);
        setStatus("authenticated");
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        // Only a rejected token ends the session. A network error, or a request aborted
        // because the user navigated away mid-check, must not delete valid tokens.
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) clearTokens();
        setUser(null);
        setStatus("anonymous");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // The API client signals when a session can no longer be refreshed.
  useEffect(() => {
    const onExpired = () => {
      setUser(null);
      setStatus("anonymous");
      queryClient.clear();
      toast.warning("Your session has expired. Please log in again.", { id: "session-expired" });
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, [queryClient]);

  const login = useCallback(async (username: string, password: string) => {
    const result = await authApi.login(username, password);
    setTokens({ accessToken: result.access_token, refreshToken: result.refresh_token });
    setUser(result.user);
    setStatus("authenticated");
    return result.user;
  }, []);

  const logout = useCallback(async () => {
    const tokens = getTokens();
    if (tokens) {
      // Revoke server-side; the local session ends even if this call fails.
      await authApi.logout(tokens.refreshToken).catch(() => undefined);
    }
    clearTokens();
    setUser(null);
    setStatus("anonymous");
    queryClient.clear();
  }, [queryClient]);

  const hasPermission = useCallback((code: string) => Boolean(user?.permissions.includes(code)), [user]);

  const updateUser = useCallback((profile: UserProfile) => setUser(profile), []);

  const value = useMemo(
    () => ({ status, user, login, logout, hasPermission, updateUser }),
    [status, user, login, logout, hasPermission, updateUser],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside <AuthProvider>");
  return context;
}
