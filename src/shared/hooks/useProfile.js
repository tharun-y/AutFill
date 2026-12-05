import { useState, useCallback } from "react";
import { API_BASE } from "../constants/api.js";
import { authorizedFetch } from "../utils/authFetch.js";
import { createEmptyProfile, calculateProfileCompletion } from "../../shared/schemas/profile.schema.js";
import {
  saveProfile,
  loadProfile,
  getRawEncryptedProfile,
  saveRawEncryptedProfile,
  saveServerVersion,
  getProfileMeta,
  clearVault,
} from "../../core/storage/vault.js";
import { decryptProfile, hashData } from "../../core/storage/crypto.js";

function isDecryptionError(err) {
  return (
    err?.name === "OperationError" ||
    err?.name === "InvalidCharacterError" ||
    /decrypt|atob|malformed|json/i.test(err?.message || "")
  );
}

export function useProfile(accessToken, userEmail = null) {
  const [profile, setProfile] = useState(createEmptyProfile());
  const [completion, setCompletion] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [syncStatus, setSyncStatus] = useState("idle"); // idle | synced | pending | conflict | offline
  const [lastSyncedAt, setLastSyncedAt] = useState(null);

  const updateCompletion = useCallback((p) => {
    setCompletion(calculateProfileCompletion(p));
  }, []);

  const syncFromCloud = useCallback(
    async (password, { force = false } = {}) => {
      if (!accessToken) return null;
      const res = await authorizedFetch(`${API_BASE}/api/profile/fetch`, {}, accessToken);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error("Failed to fetch cloud profile.");
      const payload = await res.json();
      const cloud = payload.data;
      if (!cloud?.encryptedData) return null;

      const meta = await getProfileMeta(userEmail);
      const knownServerVersion = meta.serverVersion || meta.version || 0;
      if (force || !meta.hasProfile || (cloud.version && cloud.version > knownServerVersion)) {
        const decrypted = await decryptProfile(cloud.encryptedData, password);
        const aligned = { ...decrypted, version: cloud.version || decrypted.version || 1 };
        await saveRawEncryptedProfile(
          cloud.encryptedData,
          aligned.version,
          userEmail,
          cloud.version || 1
        );
        setProfile(aligned);
        updateCompletion(aligned);
        setSyncStatus("synced");
        setError(null);
        setLastSyncedAt(cloud.syncedAt || new Date().toISOString());
        console.log(`[useProfile] Pulled cloud profile version=${aligned.version}`);
        return aligned;
      }
      console.log(`[useProfile] Cloud profile up-to-date (cloud=${cloud.version}, local=${knownServerVersion})`);
      return null;
    },
    [accessToken, userEmail, updateCompletion]
  );

  const unlockProfile = useCallback(
    async (password) => {
      setLoading(true);
      setError(null);
      try {
        let loaded = null;
        try {
          loaded = await loadProfile(password, userEmail);
        } catch (decryptErr) {
          setError("Wrong password or corrupt data.");
          throw decryptErr;
        }

        if (loaded) {
          setProfile(loaded);
          updateCompletion(loaded);
          // Check if cloud has a newer version
          if (accessToken) {
            try {
              const newer = await syncFromCloud(password);
              if (newer) return newer;
            } catch {
              setSyncStatus("offline");
            }
          }
          return loaded;
        }

        // No local profile — try fetching from cloud (new device)
        if (accessToken) {
          try {
            const fromCloud = await syncFromCloud(password);
            if (fromCloud) return fromCloud;
          } catch (cloudErr) {
            if (isDecryptionError(cloudErr)) {
              setError("Wrong password or corrupt data.");
              throw cloudErr;
            }
            // Network or server error during cloud check should not be reported as wrong password
            setSyncStatus("offline");
            return null;
          }
        }
        return null;
      } finally {
        setLoading(false);
      }
    },
    [accessToken, userEmail, syncFromCloud, updateCompletion]
  );

  const pushToCloud = useCallback(
    async (encryptedBlob, version, dataHash, lastModified, baseVersion = undefined) => {
      if (!accessToken) {
        setSyncStatus("offline");
        return false;
      }
      try {
        const bodyPayload = {
          encryptedData: encryptedBlob,
          version,
          dataHash,
          lastModified,
        };
        if (typeof baseVersion === "number") {
          bodyPayload.baseVersion = baseVersion;
        }

        const res = await authorizedFetch(
          `${API_BASE}/api/profile/sync`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify(bodyPayload),
          },
          accessToken
        );
        if (res.status === 409) {
          // Silently resolve version mismatch against server and push latest local save
          const latestRes = await authorizedFetch(`${API_BASE}/api/profile/fetch`, {}, accessToken);
          if (latestRes.ok) {
            const latestPayload = await latestRes.json();
            const latestServerVersion = latestPayload?.data?.version || 0;
            const retryRes = await authorizedFetch(
              `${API_BASE}/api/profile/sync`,
              {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({
                  encryptedData: encryptedBlob,
                  version: latestServerVersion + 1,
                  baseVersion: latestServerVersion,
                  dataHash,
                  lastModified,
                }),
              },
              accessToken
            );
            if (retryRes.ok) {
              const retryData = await retryRes.json();
              if (retryData.data?.version) {
                await saveServerVersion(retryData.data.version, userEmail);
              }
              setSyncStatus("synced");
              setError(null);
              setLastSyncedAt(retryData.data?.syncedAt || new Date().toISOString());
              return true;
            }
          }
          setSyncStatus("pending");
          return false;
        }
        if (!res.ok) {
          console.warn(`[useProfile] Cloud sync failed status=${res.status}`);
          setSyncStatus("pending");
          return false;
        }
        const data = await res.json();
        if (data.data?.version) {
          await saveServerVersion(data.data.version, userEmail);
        }
        setSyncStatus("synced");
        setError(null);
        setLastSyncedAt(data.data?.syncedAt || new Date().toISOString());
        console.log(`[useProfile] Cloud sync succeeded serverVersion=${data.data?.version}`);
        return true;
      } catch (err) {
        console.warn("[useProfile] Cloud sync network error:", err?.message || err);
        setSyncStatus("pending");
        return false;
      }
    },
    [accessToken, userEmail]
  );

  const saveProfileData = useCallback(
    async (updatedProfile, password) => {
      setLoading(true);
      setError(null);
      try {
        const meta = await getProfileMeta(userEmail);
        const baseVersion = meta.serverVersion || 0;

        const withMeta = {
          ...updatedProfile,
          version: (updatedProfile.version || 0) + 1,
          lastModified: new Date().toISOString(),
        };
        await saveProfile(withMeta, password, userEmail);
        setProfile(withMeta);
        updateCompletion(withMeta);

        const encrypted = await getRawEncryptedProfile(userEmail);
        const dataHash = await hashData(withMeta);
        const synced = await pushToCloud(
          encrypted,
          withMeta.version,
          dataHash,
          withMeta.lastModified,
          baseVersion
        );
        Object.defineProperty(withMeta, "_synced", { value: synced, enumerable: false });

        return withMeta;
      } catch (err) {
        setError("Failed to save profile.");
        throw err;
      } finally {
        setLoading(false);
      }
    },
    [userEmail, pushToCloud, updateCompletion]
  );

  const pullLatestFromCloud = useCallback(
    async (password) => {
      setLoading(true);
      setError(null);
      try {
        return await syncFromCloud(password, { force: true });
      } catch (err) {
        setError(err.message || "Failed to pull latest profile from cloud.");
        throw err;
      } finally {
        setLoading(false);
      }
    },
    [syncFromCloud]
  );

  const forcePushLocalToCloud = useCallback(async () => {
    if (!accessToken) {
      setSyncStatus("offline");
      return false;
    }
    setLoading(true);
    setError(null);
    try {
      const encrypted = await getRawEncryptedProfile(userEmail);
      if (!encrypted) throw new Error("No local encrypted profile found.");

      const fetchRes = await authorizedFetch(`${API_BASE}/api/profile/fetch`, {}, accessToken);
      let currentCloudVersion = 0;
      if (fetchRes.ok) {
        const payload = await fetchRes.json();
        currentCloudVersion = payload?.data?.version || 0;
      }
      return await pushToCloud(
        encrypted,
        currentCloudVersion + 1,
        null,
        new Date().toISOString(),
        currentCloudVersion
      );
    } finally {
      setLoading(false);
    }
  }, [accessToken, userEmail, pushToCloud]);

  const retrySync = useCallback(async () => {
    const encrypted = await getRawEncryptedProfile(userEmail);
    const meta = await getProfileMeta(userEmail);
    if (!encrypted) return false;
    return pushToCloud(
      encrypted,
      meta.version || 1,
      null,
      new Date().toISOString(),
      meta.serverVersion || 0
    );
  }, [userEmail, pushToCloud]);

  const exportEncryptedBackup = useCallback(async () => {
    const encrypted = await getRawEncryptedProfile(userEmail);
    const meta = await getProfileMeta(userEmail);
    if (!encrypted) throw new Error("No saved profile to export.");
    return JSON.stringify(
      {
        app: "AutFill",
        formatVersion: 1,
        profileVersion: meta.version || 1,
        exportedAt: new Date().toISOString(),
        encryptedData: encrypted,
      },
      null,
      2
    );
  }, [userEmail]);

  const importEncryptedBackup = useCallback(
    async (jsonString, password) => {
      const parsed = JSON.parse(jsonString);
      if (!parsed?.encryptedData) throw new Error("Invalid AutFill backup file.");
      const decrypted = await decryptProfile(parsed.encryptedData, password);
      await saveProfile(decrypted, password, userEmail);
      setProfile(decrypted);
      updateCompletion(decrypted);
      return decrypted;
    },
    [userEmail, updateCompletion]
  );

  const deleteProfileData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (accessToken) {
        const res = await authorizedFetch(
          `${API_BASE}/api/profile`,
          { method: "DELETE" },
          accessToken
        );
        if (!res.ok && res.status !== 404) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data?.message || "Failed to delete cloud profile.");
        }
      }
      await clearVault(userEmail);
      const empty = createEmptyProfile();
      setProfile(empty);
      setCompletion(0);
      setSyncStatus("idle");
      setLastSyncedAt(null);
      return true;
    } catch (err) {
      setError(err.message || "Failed to delete profile.");
      throw err;
    } finally {
      setLoading(false);
    }
  }, [accessToken, userEmail]);

  const reencryptProfileWithNewPassword = useCallback(
    async (oldPassword, newPassword, tokenOverride = null) => {
      console.log("[useProfile] Starting profile re-encryption...");
      const effectiveToken = tokenOverride || accessToken;
      let loaded = null;
      let loadSource = null;
      
      // Try to load from local storage first
      try {
        loaded = await loadProfile(oldPassword, userEmail);
        loadSource = "local";
        console.log("[useProfile] Loaded profile from local storage with old password");
      } catch (err) {
        console.warn("[useProfile] Could not load from local storage:", err.message);
        loaded = null;
      }

      // If local load failed, try fetching from backend
      if (!loaded && effectiveToken) {
        try {
          console.log("[useProfile] Attempting to fetch profile from backend...");
          const fetchRes = await authorizedFetch(`${API_BASE}/api/profile/fetch`, {}, effectiveToken);
          if (fetchRes.ok) {
            const payload = await fetchRes.json();
            if (payload?.data?.encryptedData) {
              loaded = await decryptProfile(payload.data.encryptedData, oldPassword);
              loadSource = "backend";
              console.log("[useProfile] Loaded profile from backend with old password");
            }
          }
        } catch (err) {
          console.warn("[useProfile] Could not load from backend:", err.message);
        }
      }

      // If still no profile, check if one exists
      const meta = await getProfileMeta(userEmail);
      if (!loaded && meta.hasProfile) {
        // Profile exists but couldn't decrypt with old password
        const error = new Error("Could not decrypt existing profile with the provided password. Re-encryption aborted to prevent data loss.");
        console.error("[useProfile] Re-encryption failed:", error.message);
        throw error;
      }

      // Use loaded profile or current in-memory state
      const targetProfile = loaded || profile;
      if (!loaded && calculateProfileCompletion(targetProfile) === 0) {
        console.log("[useProfile] No profile to re-encrypt (empty profile)");
        return null;
      }

      console.log(`[useProfile] Re-encrypting profile (source: ${loadSource || "memory"})...`);
      const withMeta = {
        ...targetProfile,
        version: (targetProfile.version || 0) + 1,
        lastModified: new Date().toISOString(),
      };
      await saveProfile(withMeta, newPassword, userEmail);
      setProfile(withMeta);
      updateCompletion(withMeta);
      console.log("[useProfile] Profile saved with new password locally");

      if (effectiveToken) {
        const encrypted = await getRawEncryptedProfile(userEmail);
        const dataHash = await hashData(withMeta);
        const baseVersion = meta.serverVersion || 0;
        try {
          const syncRes = await authorizedFetch(
            `${API_BASE}/api/profile/sync`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                encryptedData: encrypted,
                version: withMeta.version,
                baseVersion,
                dataHash,
                lastModified: withMeta.lastModified,
              }),
            },
            effectiveToken
          );
          if (syncRes.ok) {
            const syncData = await syncRes.json();
            if (syncData?.data?.version) {
              await saveServerVersion(syncData.data.version, userEmail);
            }
          }
        } catch {
          // Non-fatal: local vault is already re-encrypted
        }
      }

      return withMeta;
    },
    [accessToken, profile, userEmail, updateCompletion]
  );

  return {
    profile,
    setProfile,
    completion,
    loading,
    error,
    syncStatus,
    lastSyncedAt,
    unlockProfile,
    saveProfileData,
    deleteProfileData,
    reencryptProfileWithNewPassword,
    syncFromCloud,
    pullLatestFromCloud,
    forcePushLocalToCloud,
    retrySync,
    exportEncryptedBackup,
    importEncryptedBackup,
  };
}
