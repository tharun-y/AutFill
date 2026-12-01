import { API_ENDPOINTS } from "../constants/api.js";

let refreshInFlight = null;

async function getStoredTokens() {
  if (typeof chrome === "undefined" || !chrome.storage) {
    return { accessToken: null, refreshToken: null };
  }
  const [session, local] = await Promise.all([
    chrome.storage.session?.get(["accessToken"]).catch(() => ({})),
    chrome.storage.local?.get(["refreshToken"]).catch(() => ({})),
  ]);
  return {
    accessToken: session?.accessToken || null,
    refreshToken: local?.refreshToken || null,
  };
}

/**
 * Refresh access/refresh tokens using a single-flight lock so concurrent 401s
 * never race and invalidate rotated refresh tokens.
 * @returns {Promise<string|null>} new access token or null
 */
export async function refreshAccessTokenSingleFlight() {
  if (refreshInFlight) {
    return refreshInFlight;
  }

  refreshInFlight = (async () => {
    try {
      const { refreshToken } = await getStoredTokens();
      if (!refreshToken) return null;

      const res = await fetch(API_ENDPOINTS.AUTH.REFRESH, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken }),
      });

      if (!res.ok) {
        if (res.status === 401 && typeof chrome !== "undefined" && chrome.storage) {
          await chrome.storage.session?.remove(["accessToken"]).catch(() => {});
          await chrome.storage.local?.remove(["refreshToken"]).catch(() => {});
        }
        return null;
      }

      const payload = await res.json().catch(() => ({}));
      const newAccessToken = payload?.data?.accessToken;
      const newRefreshToken = payload?.data?.refreshToken;
      if (!newAccessToken) return null;

      if (typeof chrome !== "undefined" && chrome.storage) {
        await chrome.storage.session?.set({ accessToken: newAccessToken }).catch(() => {});
        if (newRefreshToken) {
          await chrome.storage.local?.set({ refreshToken: newRefreshToken }).catch(() => {});
        }
      }
      return newAccessToken;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

/**
 * Perform an authenticated fetch with automatic 401 token refresh + single retry.
 * @param {string} url
 * @param {RequestInit} [options]
 * @param {string|null} [tokenOverride]
 * @returns {Promise<Response>}
 */
export async function authorizedFetch(url, options = {}, tokenOverride = null) {
  const stored = await getStoredTokens();
  const initialToken = stored.accessToken || tokenOverride;

  const buildInit = (token) => ({
    ...options,
    headers: {
      ...(options.headers || {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });

  const res = await fetch(url, buildInit(initialToken));
  if (res.status !== 401) {
    return res;
  }

  const freshToken = await refreshAccessTokenSingleFlight();
  if (!freshToken) {
    return res;
  }

  return fetch(url, buildInit(freshToken));
}
