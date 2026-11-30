import { useState, useEffect, useCallback } from "react";

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:5000";

function extractErrorMessage(data, fallback) {
  if (Array.isArray(data?.errors) && data.errors.length > 0) {
    return data.errors.map((e) => e.message).filter(Boolean).join(" ");
  }
  return data?.message || fallback;
}

export function useAuth() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [accessToken, setAccessToken] = useState(null);
  const [sessionPassword, setSessionPassword] = useState(null);

  const fetchMe = useCallback(async (token) => {
    const res = await fetch(`${API_BASE}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return false;
    const data = await res.json();
    setUser(data.data);
    return true;
  }, []);

  const refreshTokens = useCallback(
    async (refreshToken) => {
      const res = await fetch(`${API_BASE}/api/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken }),
      });
      if (!res.ok) return false;
      const data = await res.json();
      const newAccessToken = data.data.accessToken;
      setAccessToken(newAccessToken);
      if (typeof chrome !== "undefined" && chrome.storage) {
        await chrome.storage.session.set({ accessToken: newAccessToken });
        if (data.data.refreshToken) {
          await chrome.storage.local.set({ refreshToken: data.data.refreshToken });
        }
      }
      return fetchMe(newAccessToken);
    },
    [fetchMe]
  );

  useEffect(() => {
    async function loadSession() {
      try {
        if (typeof chrome !== "undefined" && chrome.storage) {
          const session = await chrome.storage.session.get(["accessToken", "vaultPassword"]);
          const local = await chrome.storage.local.get(["refreshToken"]);
          if (session.vaultPassword) {
            setSessionPassword(session.vaultPassword);
          }
          if (session.accessToken) {
            setAccessToken(session.accessToken);
            const ok = await fetchMe(session.accessToken);
            if (!ok && local.refreshToken) {
              await refreshTokens(local.refreshToken);
            }
          } else if (local.refreshToken) {
            await refreshTokens(local.refreshToken);
          }
        }
      } catch {
        // silent fail — user not logged in
      } finally {
        setLoading(false);
      }
    }
    loadSession();
  }, [fetchMe, refreshTokens]);

  const login = useCallback(async (email, password) => {
    let res;
    try {
      res = await fetch(`${API_BASE}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
    } catch {
      throw new Error("Unable to reach the AutFill server. Please ensure the backend is running.");
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(extractErrorMessage(data, "Sign in failed. Please check your credentials."));
    }

    setAccessToken(data.data.accessToken);
    setUser(data.data.user);
    setSessionPassword(password);
    if (typeof chrome !== "undefined" && chrome.storage) {
      await chrome.storage.session.set({
        accessToken: data.data.accessToken,
        vaultPassword: password,
      });
      await chrome.storage.local.set({ refreshToken: data.data.refreshToken });
    }
    return data.data;
  }, []);

  const register = useCallback(async (email, password) => {
    let res;
    try {
      res = await fetch(`${API_BASE}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
    } catch {
      throw new Error("Unable to reach the AutFill server. Please ensure the backend is running.");
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(extractErrorMessage(data, "Registration failed. Please check your details."));
    }

    setAccessToken(data.data.accessToken);
    setUser(data.data.user);
    setSessionPassword(password);
    if (typeof chrome !== "undefined" && chrome.storage) {
      await chrome.storage.session.set({
        accessToken: data.data.accessToken,
        vaultPassword: password,
      });
      await chrome.storage.local.set({ refreshToken: data.data.refreshToken });
    }
    return data.data;
  }, []);

  const logout = useCallback(async () => {
    if (accessToken) {
      try {
        const local =
          typeof chrome !== "undefined" && chrome.storage
            ? await chrome.storage.local.get(["refreshToken"])
            : {};
        await fetch(`${API_BASE}/api/auth/logout`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ refreshToken: local.refreshToken }),
        });
      } catch {
        /* ignore */
      }
    }
    setUser(null);
    setAccessToken(null);
    setSessionPassword(null);
    if (typeof chrome !== "undefined" && chrome.storage) {
      await chrome.storage.session.remove(["accessToken", "vaultPassword"]);
      await chrome.storage.local.remove(["refreshToken"]);
    }
  }, [accessToken]);

  return { user, loading, accessToken, sessionPassword, login, register, logout };
}
