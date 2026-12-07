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
  saveDeviceRecoveryForEnvelope,
  recoverEnvelopeWithDeviceKey,
  getVaultRecoveryKey,
} from "../../core/storage/vault.js";
import {
  decryptProfile,
  hashData,
  inspectEnvelopeWithSecret,
  isEnvelopePayload,
  isRecoveryKeyFormat,
  generateRecoveryKey,
} from "../../core/storage/crypto.js";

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
        if (isEnvelopePayload(cloud.encryptedData)) {
          await saveDeviceRecoveryForEnvelope(cloud.encryptedData, password, userEmail).catch(() => {});
        }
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

  const pushToCloud = useCallback(
    async (encryptedBlob, version, dataHash, lastModified, baseVersion = undefined, tokenOverride = null) => {
      const effectiveToken = tokenOverride || accessToken;
      if (!effectiveToken) {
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
          effectiveToken
        );
        if (res.status === 409) {
          // Silently resolve version mismatch against server and push latest local save
          const latestRes = await authorizedFetch(`${API_BASE}/api/profile/fetch`, {}, effectiveToken);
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
              effectiveToken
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

  const upgradeLegacyV1IfNeeded = useCallback(
    async (decryptedProfile, password) => {
      try {
        if (isRecoveryKeyFormat(password)) return decryptedProfile;
        const raw = await getRawEncryptedProfile(userEmail);
        if (!raw || isEnvelopePayload(raw)) return decryptedProfile;

        const meta = await getProfileMeta(userEmail);
        const nextVersion = Math.max(decryptedProfile.version || 0, meta.serverVersion || 0) + 1;
        const upgraded = {
          ...decryptedProfile,
          version: nextVersion,
          lastModified: new Date().toISOString(),
        };
        await saveProfile(upgraded, password, userEmail);
        const newRaw = await getRawEncryptedProfile(userEmail);
        const dataHash = await hashData(upgraded);
        await pushToCloud(
          newRaw,
          upgraded.version,
          dataHash,
          upgraded.lastModified,
          meta.serverVersion || 0
        );
        console.log("[useProfile] Migrated legacy vault to zero-knowledge Envelope v2");
        return upgraded;
      } catch (err) {
        console.warn("[useProfile] Legacy vault migration skipped:", err?.message || err);
        return decryptedProfile;
      }
    },
    [userEmail, pushToCloud]
  );

  const recoverWithDeviceKeyIfAuthorized = useCallback(
    async (newPassword) => {
      let candidateBlob = await getRawEncryptedProfile(userEmail);
      let cloudVersion = 0;

      if (accessToken) {
        try {
          const res = await authorizedFetch(`${API_BASE}/api/profile/fetch`, {}, accessToken);
          if (res.ok) {
            const payload = await res.json();
            if (payload?.data?.encryptedData) {
              cloudVersion = payload.data.version || 0;
              if (!candidateBlob || !isEnvelopePayload(candidateBlob)) {
                candidateBlob = payload.data.encryptedData;
              }
            }
          }
        } catch {
          // Offline — fall back to local envelope if present
        }
      }

      if (!candidateBlob || !isEnvelopePayload(candidateBlob)) return null;

      const recovered = await recoverEnvelopeWithDeviceKey(candidateBlob, newPassword, userEmail);
      if (!recovered?.profileData) return null;

      const meta = await getProfileMeta(userEmail);
      const baseVersion = Math.max(meta.serverVersion || 0, cloudVersion || 0);
      const nextVersion = Math.max(recovered.profileData.version || 0, baseVersion) + 1;
      const syncedProfile = {
        ...recovered.profileData,
        version: nextVersion,
        lastModified: new Date().toISOString(),
      };
      await saveRawEncryptedProfile(recovered.rewrappedBlob, nextVersion, userEmail);
      await saveDeviceRecoveryForEnvelope(recovered.rewrappedBlob, newPassword, userEmail).catch(() => {});

      const dataHash = await hashData(syncedProfile);
      await pushToCloud(
        recovered.rewrappedBlob,
        nextVersion,
        dataHash,
        syncedProfile.lastModified,
        baseVersion
      );

      setProfile(syncedProfile);
      updateCompletion(syncedProfile);
      Object.defineProperty(syncedProfile, "_recoveredFromDevice", { value: true, enumerable: false });
      console.log("[useProfile] Auto-recovered & re-wrapped vault using device key after password reset");
      return syncedProfile;
    },
    [accessToken, userEmail, pushToCloud, updateCompletion]
  );

  const unlockProfile = useCallback(
    async (password, { verifiedAuthPassword = null } = {}) => {
      setLoading(true);
      setError(null);
      try {
        let loaded = null;
        try {
          loaded = await loadProfile(password, userEmail);
        } catch (decryptErr) {
          // 1. Check whether cloud already has a blob encrypted with `password`.
          if (accessToken && isDecryptionError(decryptErr)) {
            try {
              const fromCloud = await syncFromCloud(password, { force: true });
              if (fromCloud) {
                console.log("[useProfile] Recovered unlock from cloud profile");
                return await upgradeLegacyV1IfNeeded(fromCloud, password);
              }
            } catch {
              // Fall through to device recovery check
            }
          }

          // 2. If user just authenticated with this exact new password (e.g. after Forgot Password),
          // unwrap DEK using the browser's non-extractable device key and re-wrap to new password.
          if (
            isDecryptionError(decryptErr) &&
            verifiedAuthPassword &&
            password === verifiedAuthPassword
          ) {
            try {
              const recovered = await recoverWithDeviceKeyIfAuthorized(password);
              if (recovered) return recovered;
            } catch (recErr) {
              console.warn("[useProfile] Device recovery attempt failed:", recErr?.message || recErr);
            }
          }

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
              if (newer) {
                return await upgradeLegacyV1IfNeeded(newer, password);
              }
            } catch {
              setSyncStatus("offline");
            }
          }
          return await upgradeLegacyV1IfNeeded(loaded, password);
        }

        // No local profile — try fetching from cloud (new device)
        if (accessToken) {
          try {
            const fromCloud = await syncFromCloud(password);
            if (fromCloud) {
              return await upgradeLegacyV1IfNeeded(fromCloud, password);
            }
          } catch (cloudErr) {
            if (isDecryptionError(cloudErr)) {
              if (verifiedAuthPassword && password === verifiedAuthPassword) {
                const recovered = await recoverWithDeviceKeyIfAuthorized(password).catch(() => null);
                if (recovered) return recovered;
              }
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
    [
      accessToken,
      userEmail,
      syncFromCloud,
      updateCompletion,
      upgradeLegacyV1IfNeeded,
      recoverWithDeviceKeyIfAuthorized,
    ]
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
    async (oldPassword, newPassword, tokenOverride = null, preloadedProfile = null) => {
      console.log("[useProfile] Starting profile re-encryption...");
      const effectiveToken = tokenOverride || accessToken;
      let loaded = null;
      let loadSource = null;

      // Try to load from local storage first
      if (oldPassword) {
        try {
          loaded = await loadProfile(oldPassword, userEmail);
          if (loaded) {
            loadSource = "local";
            console.log("[useProfile] Loaded profile from local storage with old password");
          }
        } catch (err) {
          console.warn("[useProfile] Could not load from local storage:", err.message);
          loaded = null;
        }
      }

      // If local load failed or missing, check backend cloud blob
      let cloudExists = false;
      if (!loaded && effectiveToken) {
        try {
          const fetchRes = await authorizedFetch(`${API_BASE}/api/profile/fetch`, {}, effectiveToken);
          if (fetchRes.ok) {
            const payload = await fetchRes.json();
            if (payload?.data?.encryptedData) {
              cloudExists = true;
              if (oldPassword) {
                loaded = await decryptProfile(payload.data.encryptedData, oldPassword);
                loadSource = "backend";
                console.log("[useProfile] Loaded profile from backend with old password");
              }
            }
          }
        } catch (err) {
          console.warn("[useProfile] Could not decrypt/load from backend:", err.message);
        }
      }

      const meta = await getProfileMeta(userEmail);
      const fallbackMem = preloadedProfile || null;

      if (!loaded && !fallbackMem && (meta.hasProfile || cloudExists)) {
        const error = new Error(
          "Could not decrypt existing profile with the provided password. Re-encryption aborted to prevent data loss."
        );
        console.error("[useProfile] Re-encryption failed:", error.message);
        throw error;
      }

      const targetProfile = loaded || fallbackMem;
      if (!targetProfile) {
        console.log("[useProfile] No saved profile vault to re-encrypt yet");
        return null;
      }

      console.log(`[useProfile] Re-encrypting profile (source: ${loadSource || "memory"})...`);
      let envelopeOptions = {};
      if (oldPassword) {
        try {
          const existingRaw = await getRawEncryptedProfile(userEmail);
          if (existingRaw && isEnvelopePayload(existingRaw)) {
            const info = await inspectEnvelopeWithSecret(existingRaw, oldPassword).catch(() => null);
            if (info?.dekBytes) {
              envelopeOptions = {
                dekBytes: info.dekBytes,
                recoveryKey: info.recoveryKey,
                keyId: info.keyId,
              };
            }
          }
        } catch {
          // Safe fallback to fresh DEK/recovery key
        }
      }
      const nextVersion = Math.max(targetProfile.version || 0, meta.serverVersion || 0) + 1;
      const withMeta = {
        ...targetProfile,
        version: nextVersion,
        lastModified: new Date().toISOString(),
      };
      await saveProfile(withMeta, newPassword, userEmail, envelopeOptions);
      setProfile(withMeta);
      updateCompletion(withMeta);
      console.log("[useProfile] Profile saved with new password locally");

      const baseVersion = meta.serverVersion || 0;
      const encrypted = await getRawEncryptedProfile(userEmail);
      const dataHash = await hashData(withMeta);
      const synced = await pushToCloud(
        encrypted,
        withMeta.version,
        dataHash,
        withMeta.lastModified,
        baseVersion,
        effectiveToken
      );
      Object.defineProperty(withMeta, "_synced", { value: synced, enumerable: false });

      return withMeta;
    },
    [accessToken, userEmail, updateCompletion, pushToCloud]
  );

  const getRecoveryKey = useCallback(
    async (secret) => {
      if (!secret) return null;
      return getVaultRecoveryKey(secret, userEmail);
    },
    [userEmail]
  );

  const regenerateRecoveryKey = useCallback(
    async (password, currentProfileData = null) => {
      if (!password) throw new Error("Unlock password is required to rotate your recovery key.");
      const targetProfile = currentProfileData || (await loadProfile(password, userEmail));
      if (!targetProfile) throw new Error("No profile vault found.");

      const meta = await getProfileMeta(userEmail);
      const nextVersion = Math.max(targetProfile.version || 0, meta.serverVersion || 0) + 1;
      const newRecoveryKey = generateRecoveryKey();
      const updatedProfile = {
        ...targetProfile,
        version: nextVersion,
        lastModified: new Date().toISOString(),
      };
      await saveProfile(updatedProfile, password, userEmail, { recoveryKey: newRecoveryKey });
      setProfile(updatedProfile);

      const encrypted = await getRawEncryptedProfile(userEmail);
      const dataHash = await hashData(updatedProfile);
      await pushToCloud(
        encrypted,
        updatedProfile.version,
        dataHash,
        updatedProfile.lastModified,
        meta.serverVersion || 0
      );
      return newRecoveryKey;
    },
    [userEmail, pushToCloud]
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
    getRecoveryKey,
    regenerateRecoveryKey,
  };
}
