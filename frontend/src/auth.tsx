import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { Platform } from "react-native";

import { iapLogin, iapLogout } from "@/src/iap";
import { api, clearToken, getSessionGeneration, loadToken, saveToken, setUnauthorizedHandler, User } from "@/src/api";
import { queryClient } from "@/src/query-client";
import { refreshAuthenticatedUser } from "@/src/authRefresh";

WebBrowser.maybeCompleteAuthSession();

type Ctx = {
  user: User | null | undefined;
  login: (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string, birthdate: string, language?: string) => Promise<void>;
  googleLogin: () => Promise<void>;
  appleLogin: (identityToken: string, name?: string | null, email?: string | null, code?: string | null) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
};
const AuthCtx = createContext<Ctx>({} as Ctx);
export const useAuth = () => useContext(AuthCtx);

const sidFrom = (url?: string | null) => url?.match(/[?#&]session_id=([^&#]+)/)?.[1];

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const used = useRef(new Set<string>());

  const exchange = useCallback(async (sid: string) => {
    if (used.current.has(sid)) return;
    used.current.add(sid);
    try {
      const requestGeneration = getSessionGeneration();
      const r = await api<{ token: string; user: User }>("/auth/session", { method: "POST", body: { session_id: sid } });
      if (getSessionGeneration() !== requestGeneration) return;
      const expectedGeneration = getSessionGeneration() + 1;
      await saveToken(r.token);
      if (getSessionGeneration() !== expectedGeneration) return;
      setUser(r.user);
      await refresh();
      if (Platform.OS === "web") {
        const clean = window.location.href.replace(/([?#&])session_id=[^&#]+&?/, "$1").replace(/[?#&]$/, "");
        window.history.replaceState(window.history.state, "", clean);
      }
    } catch {
      setUser((u) => u ?? null);
    }
  }, []);

  const refresh = useCallback(async () => {
    const result = await refreshAuthenticatedUser(
      (signal) => api<User>("/auth/me", { signal }),
      getSessionGeneration,
    );
    if (result.kind === "success") setUser(result.user);
    else if (result.kind === "unauthorized") setUser(null);
    else if (result.kind === "unavailable") setUser((current) => current ?? null);
    // A refresh from a previous account must never change the active user.
  }, []);

  useEffect(() => {
    if (user?.user_id) iapLogin(user.user_id);
  }, [user?.user_id]);

  useEffect(() => {
    setUnauthorizedHandler(() => { queryClient.clear(); setUser(null); });
    (async () => {
      if (Platform.OS === "web") {
        const sid = sidFrom(window.location.href);
        if (sid) return exchange(sid);
      } else {
        const sid = sidFrom(await Linking.getInitialURL());
        if (sid) return exchange(sid);
      }
      if (await loadToken()) await refresh();
      else setUser(null);
    })();
    if (Platform.OS === "web") return;
    const sub = Linking.addEventListener("url", (e) => {
      const sid = sidFrom(e.url);
      if (sid) exchange(sid);
    });
    return () => sub.remove();
  }, [exchange, refresh]);

  const login = async (email: string, password: string) => {
    const requestGeneration = getSessionGeneration();
    const r = await api<{ token: string; user: User }>("/auth/login", { method: "POST", body: { email, password } });
    if (getSessionGeneration() !== requestGeneration) return;
    const expectedGeneration = getSessionGeneration() + 1;
    await saveToken(r.token);
    if (getSessionGeneration() !== expectedGeneration) return;
    setUser(r.user);
    await refresh();
  };
  const register = async (name: string, email: string, password: string, birthdate: string, language?: string) => {
    const requestGeneration = getSessionGeneration();
    const r = await api<{ token: string; user: User }>("/auth/register", { method: "POST", body: { name, email, password, birthdate, language } });
    if (getSessionGeneration() !== requestGeneration) return;
    const expectedGeneration = getSessionGeneration() + 1;
    await saveToken(r.token);
    if (getSessionGeneration() !== expectedGeneration) return;
    setUser(r.user);
    void refresh();
  };
  const googleLogin = async () => {
    const redirectUrl = Platform.OS === "web" ? window.location.origin + "/" : Linking.createURL("");
    const authUrl = `https://auth.emergentagent.com/?redirect=${encodeURIComponent(redirectUrl)}`;
    if (Platform.OS === "web") {
      window.location.href = authUrl;
      return;
    }
    let captured: string | null = null;
    const sub = Linking.addEventListener("url", (e) => (captured = e.url));
    const res = await WebBrowser.openAuthSessionAsync(authUrl, redirectUrl);
    sub.remove();
    const url = (res.type === "success" ? res.url : null) || captured || (await Linking.getInitialURL());
    const sid = sidFrom(url);
    if (sid) await exchange(sid);
  };
  const appleLogin = async (identityToken: string, name?: string | null, email?: string | null, code?: string | null) => {
    const requestGeneration = getSessionGeneration();
    const r = await api<{ token: string; user: User }>("/auth/apple", { method: "POST", body: { identity_token: identityToken, authorization_code: code, name, email } });
    if (getSessionGeneration() !== requestGeneration) return;
    const expectedGeneration = getSessionGeneration() + 1;
    await saveToken(r.token);
    if (getSessionGeneration() !== expectedGeneration) return;
    setUser(r.user);
    await refresh();
  };
  const logout = async () => {
    await clearToken();
    iapLogout();
    setUser(null);
    await queryClient.cancelQueries().catch(() => {});
    queryClient.clear(); // release cached account data for the next user and lower memory
  };

  return <AuthCtx.Provider value={{ user, login, register, googleLogin, appleLogin, logout, refresh }}>{children}</AuthCtx.Provider>;
}
