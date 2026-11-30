import { useState, useCallback } from "react";
import { createEmptyProfile, calculateProfileCompletion } from "../../shared/schemas/profile.schema.js";
import {
  saveProfile,
  loadProfile,
  getRawEncryptedProfile,
  saveRawEncryptedProfile,
  getProfileMeta,
} from "../../core/storage/vault.js";
import { decryptProfile, hashData } from "../../core/storage/crypto.js";

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:5000";

export function useProfile(accessToken) {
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
    async (password) => {
      if (!accessToken) return null;
      const res = await fetch(`${API_BASE}/api/profile/fetch`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error("Failed to fetch cloud profile.");
      const payload = await res.json();
      const cloud = payload.data;
      if (!cloud?.encryptedData) return null;

      const meta = await getProfileMeta();
      if (!meta.hasProfile || (cloud.version && cloud.version > (meta.version || 0))) {
        const decrypted = await decryptProfile(cloud.encryptedData, password);
        await saveRawEncryptedProfile(cloud.encryptedData, cloud.version);
        setProfile(decrypted);
        updateCompletion(decrypted);
        setSyncStatus("synced");
        setLastSyncedAt(cloud.syncedAt || new Date().toISOString());
        return decrypted;
      }
      return null;
    },
    [accessToken, updateCompletion]
  );

  const unlockProfile = useCallback(
    async (password) => {
      setLoading(true);
      setError(null);
      try {
        const loaded = await loadProfile(password);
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
          const fromCloud = await syncFromCloud(password);
          if (fromCloud) return fromCloud;
        }
        return null;
      } catch (err) {
        setError("Wrong password or corrupt data.");
        throw err;
      } finally {
        setLoading(false);
      }
    },
    [accessToken, syncFromCloud, updateCompletion]
  );

  const pushToCloud = useCallback(
    async (encryptedBlob, version, dataHash, lastModified) => {
      if (!accessToken) {
        setSyncStatus("offline");
        return false;
      }
      try {
        const res = await fetch(`${API_BASE}/api/profile/sync`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({
            encryptedData: encryptedBlob,
            version,
            dataHash,
            lastModified,
          }),
        });
        if (res.status === 409) {
          setSyncStatus("conflict");
          setError("Sync conflict: a newer profile exists in the cloud. Unlock/refresh to pull latest.");
          return false;
        }
        if (!res.ok) {
          setSyncStatus("pending");
          return false;
        }
        const data = await res.json();
        if (data.data?.version) {
          await saveRawEncryptedProfile(encryptedBlob, data.data.version);
        }
        setSyncStatus("synced");
        setLastSyncedAt(data.data?.syncedAt || new Date().toISOString());
        return true;
      } catch {
        setSyncStatus("pending");
        return false;
      }
    },
    [accessToken]
  );

  const saveProfileData = useCallback(
    async (updatedProfile, password) => {
      setLoading(true);
      setError(null);
      try {
        const withMeta = {
          ...updatedProfile,
          version: (updatedProfile.version || 0) + 1,
          lastModified: new Date().toISOString(),
        };
        await saveProfile(withMeta, password);
        setProfile(withMeta);
        updateCompletion(withMeta);

        const encrypted = await getRawEncryptedProfile();
        const dataHash = await hashData(withMeta);
        await pushToCloud(encrypted, withMeta.version, dataHash, withMeta.lastModified);

        return withMeta;
      } catch (err) {
        setError("Failed to save profile.");
        throw err;
      } finally {
        setLoading(false);
      }
    },
    [pushToCloud, updateCompletion]
  );

  const retrySync = useCallback(async () => {
    const encrypted = await getRawEncryptedProfile();
    const meta = await getProfileMeta();
    if (!encrypted) return false;
    return pushToCloud(encrypted, meta.version || 1, null, new Date().toISOString());
  }, [pushToCloud]);

  const exportEncryptedBackup = useCallback(async () => {
    const encrypted = await getRawEncryptedProfile();
    const meta = await getProfileMeta();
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
  }, []);

  const importEncryptedBackup = useCallback(
    async (jsonString, password) => {
      const parsed = JSON.parse(jsonString);
      if (!parsed?.encryptedData) throw new Error("Invalid AutFill backup file.");
      const decrypted = await decryptProfile(parsed.encryptedData, password);
      await saveProfile(decrypted, password);
      setProfile(decrypted);
      updateCompletion(decrypted);
      return decrypted;
    },
    [updateCompletion]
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
    syncFromCloud,
    retrySync,
    exportEncryptedBackup,
    importEncryptedBackup,
  };
}
