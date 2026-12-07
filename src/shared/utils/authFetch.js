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

async function performRefreshLocked(failedAccessToken = null) {
  const { accessToken: latestAccessToken, refreshToken } = await getStoredTokens();

  // Another extension context (Popup or Dashboard) may have already rotated
  // the tokens while we waited for the lock — reuse its fresh accessToken
  // instead of re-sending the now-invalidated previous refreshToken.
  if (failedAccessToken && latestAccessToken && latestAccessToken !== failedAccessToken) {
    console.log("[authFetch] Reusing freshly rotated accessToken from another tab");
    return latestAccessToken;
  }

  if (!refreshToken) return null;

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 12000) : null;
  let res;
  try {
    res = await fetch(API_ENDPOINTS.AUTH.REFRESH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken }),
      ...(controller ? { signal: controller.signal } : {}),
    });
  } finally {
    if (timer) clearTimeout(timer);
  }

  if (!res.ok) {
    console.log(`[authFetch] Refresh failed status=${res.status}`);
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
  console.log("[authFetch] Token refreshed successfully");
  return newAccessToken;
}

/**
 * Refresh access/refresh tokens using a single-flight + cross-tab Web Lock so
 * concurrent 401s across Popup and Dashboard never race and invalidate rotated refresh tokens.
 * @param {string|null} [failedAccessToken]
 * @returns {Promise<string|null>} new access token or null
 */
export async function refreshAccessTokenSingleFlight(failedAccessToken = null) {
  if (refreshInFlight) {
    return refreshInFlight;
  }

  const run = async () => {
    try {
      if (typeof navigator !== "undefined" && navigator.locks?.request) {
        return await navigator.locks.request("autfill_token_refresh", () =>
          performRefreshLocked(failedAccessToken)
        );
      }
      return await performRefreshLocked(failedAccessToken);
    } catch (err) {
      console.log("[authFetch] Refresh unavailable:", err?.message || err);
      return null;
    } finally {
      refreshInFlight = null;
    }
  };

  refreshInFlight = run();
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

  console.log(`[authFetch] 401 on ${options.method || "GET"} ${url}; attempting token refresh`);
  const freshToken = await refreshAccessTokenSingleFlight(initialToken);
  if (!freshToken) {
    console.log("[authFetch] Token refresh unavailable; returning 401");
    return res;
  }

  const retryRes = await fetch(url, buildInit(freshToken));
  console.log(`[authFetch] Retry status=${retryRes.status} for ${url}`);
  return retryRes;
}
