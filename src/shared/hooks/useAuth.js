import { useState, useEffect, useCallback } from "react";
import { API_BASE } from "../constants/api.js";
import { authorizedFetch, refreshAccessTokenSingleFlight } from "../utils/authFetch.js";
import {
  saveSessionVaultSecret,
  loadSessionVaultSecret,
  clearSessionVaultSecret,
  savePendingAuthSecret,
  loadPendingAuthSecret,
  clearPendingAuthSecret,
} from "../../core/storage/vault.js";

function extractErrorMessage(data, fallback) {
  if (Array.isArray(data?.errors) && data.errors.length > 0) {
    return data.errors.map((e) => e.message).filter(Boolean).join(" ");
  }
  return data?.message || fallback;
}

async function postJson(url, body, fallbackError) {
  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (err) {
    console.log(`[useAuth] Network unreachable POST ${url}:`, err?.message || err);
    throw new Error("Unable to reach the AutFill server. Please check your connection and try again.");
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.log(`[useAuth] POST ${url} status=${res.status}: ${data?.message || fallbackError}`);
  }
  return { res, data, errorMessage: extractErrorMessage(data, fallbackError) };
}

export function useAuth() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [accessToken, setAccessToken] = useState(null);
  const [sessionPassword, setSessionPassword] = useState(null);
  const [loginPassword, setLoginPassword] = useState(null);

  const persistAuthSession = useCallback(
    async (authData, password = null, { cacheVaultSecret = false } = {}) => {
      if (typeof chrome !== "undefined" && chrome.storage) {
        await chrome.storage.session.set({ accessToken: authData.accessToken });
        await chrome.storage.local.set({ refreshToken: authData.refreshToken });
        if (!cacheVaultSecret) {
          await chrome.storage.session.remove(["autofillUnlocked"]).catch(() => {});
          await clearSessionVaultSecret(authData.user?.email).catch(() => {});
        }
      }
      if (password && !cacheVaultSecret) {
        setLoginPassword(password);
        await savePendingAuthSecret(password, authData.user?.email).catch(() => {});
      } else {
        setLoginPassword(null);
        await clearPendingAuthSecret(authData.user?.email).catch(() => {});
      }
      if (cacheVaultSecret && password) {
        setSessionPassword(password);
        try {
          await saveSessionVaultSecret(password, authData.user?.email);
          if (typeof chrome !== "undefined" && chrome.storage?.session) {
            await chrome.storage.session.set({ autofillUnlocked: true });
          }
        } catch {
          // Non-fatal: in-memory sessionPassword still works for this view
        }
      } else {
        setSessionPassword(null);
      }
      setAccessToken(authData.accessToken);
      setUser(authData.user);
    },
    []
  );

  const cacheSessionSecret = useCallback(
    async (password, ownerEmail = null) => {
      if (!password) return;
      const targetEmail = ownerEmail || user?.email;
      setSessionPassword(password);
      setLoginPassword(null);
      try {
        await clearPendingAuthSecret(targetEmail);
        await saveSessionVaultSecret(password, targetEmail);
        if (typeof chrome !== "undefined" && chrome.storage?.session) {
          await chrome.storage.session.set({ autofillUnlocked: true });
        }
      } catch {
        // Non-fatal
      }
    },
    [user]
  );

  const clearPendingUpgradeSecret = useCallback(async () => {
    setLoginPassword(null);
    await clearPendingAuthSecret(user?.email).catch(() => {});
  }, [user]);

  const fetchMe = useCallback(async (token) => {
    try {
      const res = await fetch(`${API_BASE}/api/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return null;
      const data = await res.json();
      setUser(data.data);
      return data.data;
    } catch (err) {
      console.log("[useAuth] fetchMe unreachable:", err?.message || err);
      return null;
    }
  }, []);

  const refreshTokens = useCallback(async () => {
    const newAccessToken = await refreshAccessTokenSingleFlight();
    if (!newAccessToken) return null;
    setAccessToken(newAccessToken);
    return fetchMe(newAccessToken);
  }, [fetchMe]);

  useEffect(() => {
    async function loadSession() {
      try {
        if (typeof chrome !== "undefined" && chrome.storage) {
          const session = await chrome.storage.session.get(["accessToken", "autofillUnlocked"]);
          const local = await chrome.storage.local.get(["refreshToken"]);
          let loadedUser = null;
          if (session.accessToken) {
            setAccessToken(session.accessToken);
            loadedUser = await fetchMe(session.accessToken);
            if (!loadedUser && local.refreshToken) {
              loadedUser = await refreshTokens();
            }
          } else if (local.refreshToken) {
            loadedUser = await refreshTokens();
          }
          const secret = session.autofillUnlocked
            ? await loadSessionVaultSecret(loadedUser?.email)
            : null;
          if (secret) {
            setSessionPassword(secret);
          } else {
            setSessionPassword(null);
          }
          const pendingSecret = await loadPendingAuthSecret(loadedUser?.email);
          setLoginPassword(pendingSecret || null);
          console.log(`[useAuth] Session loaded authenticated=${Boolean(loadedUser)} unlocked=${Boolean(secret)}`);
        }
      } catch (err) {
        console.log("[useAuth] loadSession skipped:", err?.message || err);
      } finally {
        setLoading(false);
      }
    }
    loadSession();
  }, [fetchMe, refreshTokens]);

  useEffect(() => {
    if (typeof chrome === "undefined" || !chrome.storage?.onChanged) return undefined;
    const handleStorageChange = async (changes, area) => {
      if (area !== "session") return;

      if (changes.accessToken) {
        const nextToken = changes.accessToken.newValue || null;
        setAccessToken(nextToken);
        if (!nextToken) {
          setUser(null);
          setSessionPassword(null);
          setLoginPassword(null);
        }
      }

      if (changes.autofillUnlocked && !changes.autofillUnlocked.newValue) {
        setSessionPassword(null);
      }

      if (changes.vaultPendingAuth) {
        const nextPending = changes.vaultPendingAuth.newValue;
        if (!nextPending) {
          setLoginPassword(null);
        } else {
          try {
            const pendingSecret = await loadPendingAuthSecret(nextPending.owner || user?.email);
            if (pendingSecret) {
              setLoginPassword(pendingSecret);
            }
          } catch {
            // ignore unwrap error across stale contexts
          }
        }
      }

      if (changes.vaultSession) {
        const nextVault = changes.vaultSession.newValue;
        if (!nextVault) {
          setSessionPassword(null);
        } else {
          try {
            const secret = await loadSessionVaultSecret(nextVault.owner || user?.email);
            if (secret) {
              setSessionPassword(secret);
            }
          } catch {
            // ignore unwrap error across stale contexts
          }
        }
      }
    };
    chrome.storage.onChanged.addListener(handleStorageChange);
    return () => chrome.storage.onChanged.removeListener(handleStorageChange);
  }, [user?.email]);

  const login = useCallback(
    async (email, password) => {
      const trimmedEmail = email.trim();
      const { res, data, errorMessage } = await postJson(
        `${API_BASE}/api/auth/login`,
        { email: trimmedEmail, password },
        "Sign in failed. Please check your credentials."
      );

      if (!res.ok) {
        const needsVerification =
          res.status === 403 &&
          Array.isArray(data?.errors) &&
          data.errors.some((e) => e.code === "EMAIL_NOT_VERIFIED");
        const err = new Error(data?.message || errorMessage);
        if (needsVerification) {
          err.requiresVerification = true;
          err.email = trimmedEmail;
        }
        throw err;
      }

      await persistAuthSession(data.data, password, { cacheVaultSecret: false });
      return data.data;
    },
    [persistAuthSession]
  );

  const register = useCallback(async (email, password) => {
    const trimmedEmail = email.trim();
    const { res, data, errorMessage } = await postJson(
      `${API_BASE}/api/auth/register`,
      { email: trimmedEmail, password },
      "Registration failed. Please check your details."
    );

    if (!res.ok) {
      const needsVerification =
        res.status === 409 &&
        Array.isArray(data?.errors) &&
        data.errors.some((e) => e.code === "VERIFICATION_REQUIRED");
      const err = new Error(data?.message || errorMessage);
      if (needsVerification) {
        err.requiresVerification = true;
        err.email = trimmedEmail;
      }
      throw err;
    }

    return data.data;
  }, []);

  const verifyEmail = useCallback(
    async (email, otp, password = null) => {
      const { res, data, errorMessage } = await postJson(
        `${API_BASE}/api/auth/verify-email`,
        { email: email.trim(), otp: String(otp || "").trim() },
        "Verification failed. Please check the code and try again."
      );

      if (!res.ok) {
        throw new Error(data?.message || errorMessage);
      }

      await persistAuthSession(data.data, password, { cacheVaultSecret: false });
      return data.data;
    },
    [persistAuthSession]
  );

  const resendOtp = useCallback(async (email) => {
    const { res, data, errorMessage } = await postJson(
      `${API_BASE}/api/auth/resend-otp`,
      { email: email.trim() },
      "Could not resend verification code."
    );

    if (!res.ok) {
      throw new Error(data?.message || errorMessage);
    }

    return data;
  }, []);

  const forgotPassword = useCallback(async (email) => {
    const { res, data, errorMessage } = await postJson(
      `${API_BASE}/api/auth/forgot-password`,
      { email: email.trim() },
      "Could not process password reset request."
    );

    if (!res.ok) {
      throw new Error(data?.message || errorMessage);
    }

    return data;
  }, []);

  const validateResetToken = useCallback(async (token) => {
    let res;
    try {
      res = await fetch(
        `${API_BASE}/api/auth/reset-password/validate?token=${encodeURIComponent(String(token || "").trim())}`
      );
    } catch {
      throw new Error("Unable to reach the AutFill server. Please ensure the backend is running.");
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(extractErrorMessage(data, "Invalid or expired reset token."));
    }
    return data.data;
  }, []);

  const resetPassword = useCallback(async (token, password) => {
    const { res, data, errorMessage } = await postJson(
      `${API_BASE}/api/auth/reset-password`,
      { token: String(token || "").trim(), password },
      "Could not reset password."
    );

    if (!res.ok) {
      throw new Error(data?.message || errorMessage);
    }

    return data;
  }, []);

  const changePassword = useCallback(
    async (currentPassword, newPassword) => {
      if (!accessToken) {
        throw new Error("Please sign in again before changing your password.");
      }
      let res;
      try {
        res = await authorizedFetch(
          `${API_BASE}/api/auth/change-password`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ currentPassword, newPassword }),
          },
          accessToken
        );
      } catch {
        throw new Error("Unable to reach the AutFill server. Please try again.");
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(extractErrorMessage(data, "Could not update password."));
      }

      let wasUnlocked = false;
      if (typeof chrome !== "undefined" && chrome.storage?.session) {
        const sess = await chrome.storage.session.get(["autofillUnlocked"]).catch(() => ({}));
        wasUnlocked = Boolean(sess?.autofillUnlocked);
      }
      await persistAuthSession(data.data, newPassword, { cacheVaultSecret: wasUnlocked });
      return data.data;
    },
    [accessToken, persistAuthSession]
  );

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
    const currentEmail = user?.email;
    setUser(null);
    setAccessToken(null);
    setSessionPassword(null);
    setLoginPassword(null);
    await clearSessionVaultSecret(currentEmail);
    await clearPendingAuthSecret(currentEmail);
    if (typeof chrome !== "undefined" && chrome.storage) {
      await chrome.storage.session.remove(["accessToken", "autofillUnlocked", "vaultPendingAuth"]);
      await chrome.storage.local.remove(["refreshToken"]);
    }
  }, [accessToken, user]);

  return {
    user,
    loading,
    accessToken,
    sessionPassword,
    loginPassword,
    cacheSessionSecret,
    clearPendingUpgradeSecret,
    login,
    register,
    verifyEmail,
    resendOtp,
    forgotPassword,
    validateResetToken,
    resetPassword,
    changePassword,
    logout,
  };
}
