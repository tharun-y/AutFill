/**
 * AutFill Vault
 * Local encrypted profile storage using IndexedDB with per-user isolation.
 * Profile data is always stored encrypted with AES-256-GCM.
 * Session auto-unlock uses a non-extractable CryptoKey in IndexedDB +
 * AES-GCM wrapped ciphertext in chrome.storage.session (never plaintext password).
 */

import {
  encryptProfile,
  decryptProfile,
  isEnvelopePayload,
  inspectEnvelopeWithSecret,
  decryptProfileWithRawDek,
  rewrapEnvelopePassword,
  wrapDekWithDeviceKey,
  unwrapDekWithDeviceKey,
  generateSessionWrapKey,
  wrapSessionSecret,
  unwrapSessionSecret,
} from "./crypto.js";

const DB_NAME = "autfill_vault";
const DB_VERSION = 1;
const STORE_NAME = "vault";

let db = null;
let memoryFallback = null;

/**
 * Normalize a user identifier (email) for per-user storage isolation.
 * @param {string|null|undefined} owner
 * @returns {string|null}
 */
export function normalizeOwner(owner) {
  if (!owner || typeof owner !== "string") return null;
  const trimmed = owner.trim().toLowerCase();
  return trimmed || null;
}

function scopedKey(baseKey, owner) {
  const norm = normalizeOwner(owner);
  return norm ? `${baseKey}::${norm}` : baseKey;
}

/**
 * Override IndexedDB storage with an in-memory Map adapter (for Node.js unit tests).
 * Pass null to reset back to default browser IndexedDB / fallback behavior.
 * @param {Map|null} storeMap
 */
export function setVaultMemoryStoreForTesting(storeMap) {
  memoryFallback = storeMap;
  db = null;
}

function getMemoryStore() {
  if (!memoryFallback) {
    memoryFallback = new Map();
  }
  return memoryFallback;
}

/**
 * Open or return the IndexedDB database.
 * @returns {Promise<IDBDatabase>}
 */
async function openDB() {
  if (db) return db;

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const database = event.target.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        const store = database.createObjectStore(STORE_NAME, { keyPath: "key" });
        store.createIndex("key", "key", { unique: true });
      }
    };

    request.onsuccess = (event) => {
      db = event.target.result;
      resolve(db);
    };

    request.onerror = () => reject(request.error);
  });
}

async function dbPut(key, value) {
  if (memoryFallback || typeof indexedDB === "undefined") {
    getMemoryStore().set(key, value);
    return;
  }
  const database = await openDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const request = store.put({ key, value });
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function dbGet(key) {
  if (memoryFallback || typeof indexedDB === "undefined") {
    return getMemoryStore().has(key) ? getMemoryStore().get(key) : null;
  }
  const database = await openDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);
    const request = store.get(key);
    request.onsuccess = () => resolve(request.result?.value ?? null);
    request.onerror = () => reject(request.error);
  });
}

async function dbDelete(key) {
  if (memoryFallback || typeof indexedDB === "undefined") {
    getMemoryStore().delete(key);
    return;
  }
  const database = await openDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const request = store.delete(key);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

// Vault API

/**
 * Save encrypted profile to IndexedDB scoped to owner.
 * @param {object} profile
 * @param {string} password
 * @param {string|null} [owner=null]
 */
export async function saveProfile(profile, password, owner = null, options = {}) {
  let envelopeOptions = { ...options };
  if (!envelopeOptions.dekBytes && !envelopeOptions.recoveryKey) {
    try {
      const existingRaw = await dbGet(scopedKey("profile", owner));
      if (existingRaw && isEnvelopePayload(existingRaw)) {
        const info = await inspectEnvelopeWithSecret(existingRaw, password).catch(() => null);
        if (info?.dekBytes) {
          envelopeOptions = {
            ...envelopeOptions,
            dekBytes: info.dekBytes,
            recoveryKey: info.recoveryKey,
            keyId: info.keyId,
          };
        }
      }
    } catch {
      // Fall back to fresh DEK/recovery key when previous blob isn't readable with this password
    }
  }

  const encrypted = await encryptProfile(profile, password, envelopeOptions);
  await dbPut(scopedKey("profile", owner), encrypted);
  await dbPut(scopedKey("profileVersion", owner), profile.version || 1);
  await dbPut(scopedKey("profileLastModified", owner), Date.now());
  await saveDeviceRecoveryForEnvelope(encrypted, password, owner).catch(() => {});
  console.log(`[vault] Saved encrypted profile version=${profile.version || 1} hasOwner=${Boolean(owner)}`);
}

/**
 * Load and decrypt profile from IndexedDB scoped strictly to owner.
 * One account maps strictly to its own vault — never falls back to another user's or unscoped data.
 * @param {string} password
 * @param {string|null} [owner=null]
 * @returns {Promise<object|null>}
 */
export async function loadProfile(password, owner = null) {
  const norm = normalizeOwner(owner);
  const encrypted = await dbGet(scopedKey("profile", norm));
  if (!encrypted) {
    console.log(`[vault] No local encrypted profile found (hasOwner=${Boolean(norm)})`);
    return null;
  }
  const decrypted = await decryptProfile(encrypted, password);
  if (isEnvelopePayload(encrypted)) {
    await saveDeviceRecoveryForEnvelope(encrypted, password, norm).catch(() => {});
  }
  console.log(`[vault] Decrypted local profile version=${decrypted?.version || 1}`);
  return decrypted;
}

/**
 * Cache a device-bound wrapped copy of the vault's 256-bit DEK using a non-extractable
 * AES-GCM CryptoKey stored exclusively in IndexedDB. Enables seamless re-wrapping after
 * an email password reset on the same browser once authenticated with the new password.
 */
export async function saveDeviceRecoveryForEnvelope(encryptedBlob, secret, owner = null) {
  if (!encryptedBlob || !secret || !isEnvelopePayload(encryptedBlob)) return false;
  const norm = normalizeOwner(owner);
  const info = await inspectEnvelopeWithSecret(encryptedBlob, secret).catch(() => null);
  if (!info?.dekBytes) return false;

  const existing = await dbGet(scopedKey("deviceWrappedDek", norm));
  if (existing?.keyId && info.keyId && existing.keyId === info.keyId && existing.iv && existing.data) {
    const existingKey = await dbGet(scopedKey("deviceWrapKey", norm));
    if (existingKey) return true;
  }

  const deviceKey = await generateSessionWrapKey();
  const wrapped = await wrapDekWithDeviceKey(info.dekBytes, deviceKey);
  await dbPut(scopedKey("deviceWrapKey", norm), deviceKey);
  await dbPut(scopedKey("deviceWrappedDek", norm), {
    ...wrapped,
    keyId: info.keyId || null,
  });
  return true;
}

/**
 * Recover and decrypt an Envelope v2 vault on a trusted device using the non-extractable
 * device key, then immediately re-wrap it with `newPassword`.
 * Callers MUST verify the user has authenticated with `newPassword` before invoking this.
 */
export async function recoverEnvelopeWithDeviceKey(encryptedBlob, newPassword, owner = null) {
  if (!encryptedBlob || !newPassword || !isEnvelopePayload(encryptedBlob)) return null;
  const norm = normalizeOwner(owner);
  const deviceKey = await dbGet(scopedKey("deviceWrapKey", norm));
  const wrapped = await dbGet(scopedKey("deviceWrappedDek", norm));
  if (!deviceKey || !wrapped?.iv || !wrapped?.data) return null;

  const parsed = JSON.parse(encryptedBlob);
  if (wrapped.keyId && parsed.keyId && wrapped.keyId !== parsed.keyId) {
    return null;
  }

  const rawDek = await unwrapDekWithDeviceKey(wrapped, deviceKey);
  const profileData = await decryptProfileWithRawDek(encryptedBlob, rawDek);
  const rewrappedBlob = await rewrapEnvelopePassword(encryptedBlob, rawDek, newPassword);
  return {
    profileData,
    rewrappedBlob,
    rawDek,
  };
}

/**
 * Return the vault's zero-knowledge recovery key when unlocked with `secret`.
 */
export async function getVaultRecoveryKey(secret, owner = null) {
  if (!secret) return null;
  const encrypted = await dbGet(scopedKey("profile", owner));
  if (!encrypted || !isEnvelopePayload(encrypted)) return null;
  const info = await inspectEnvelopeWithSecret(encrypted, secret).catch(() => null);
  return info?.recoveryKey || null;
}

/**
 * Get raw encrypted blob (for cloud sync).
 * @param {string|null} [owner=null]
 * @returns {Promise<string|null>}
 */
export async function getRawEncryptedProfile(owner = null) {
  return dbGet(scopedKey("profile", owner));
}

/**
 * Save raw encrypted blob and server version from cloud sync.
 * @param {string} encryptedBlob
 * @param {number} version
 * @param {string|null} [owner=null]
 * @param {number|null} [serverVersion=null]
 */
export async function saveRawEncryptedProfile(
  encryptedBlob,
  version,
  owner = null,
  serverVersion = null
) {
  await dbPut(scopedKey("profile", owner), encryptedBlob);
  await dbPut(scopedKey("profileVersion", owner), version);
  await dbPut(scopedKey("profileLastModified", owner), Date.now());
  if (typeof serverVersion === "number") {
    await dbPut(scopedKey("profileServerVersion", owner), serverVersion);
  }
}

/**
 * Update tracked cloud server version without modifying encrypted blob.
 * @param {number} serverVersion
 * @param {string|null} [owner=null]
 */
export async function saveServerVersion(serverVersion, owner = null) {
  await dbPut(scopedKey("profileServerVersion", owner), serverVersion);
}

/**
 * Get profile metadata without decrypting (strictly scoped per owner).
 * @param {string|null} [owner=null]
 */
export async function getProfileMeta(owner = null) {
  const norm = normalizeOwner(owner);
  const version = await dbGet(scopedKey("profileVersion", norm));
  const lastModified = await dbGet(scopedKey("profileLastModified", norm));
  const serverVersion = await dbGet(scopedKey("profileServerVersion", norm));
  const hasScoped = !!(await dbGet(scopedKey("profile", norm)));

  return {
    version,
    serverVersion: serverVersion ?? 0,
    lastModified,
    hasProfile: hasScoped,
  };
}

/**
 * Delete all vault data for the specified owner only (logout/account deletion).
 * Never touches other accounts' vaults.
 * @param {string|null} [owner=null]
 */
export async function clearVault(owner = null) {
  const norm = normalizeOwner(owner);
  await dbDelete(scopedKey("profile", norm));
  await dbDelete(scopedKey("profileVersion", norm));
  await dbDelete(scopedKey("profileLastModified", norm));
  await dbDelete(scopedKey("profileServerVersion", norm));
  await dbDelete(scopedKey("sessionWrapKey", norm));
  await dbDelete(scopedKey("pendingAuthWrapKey", norm));
  await dbDelete(scopedKey("deviceWrapKey", norm));
  await dbDelete(scopedKey("deviceWrappedDek", norm));
  console.log(`[vault] Cleared local vault (hasOwner=${Boolean(norm)})`);
}

/**
 * Securely cache the session unlock secret for the current browser session:
 * - Stores a non-extractable AES-256-GCM CryptoKey handle in IndexedDB.
 * - Stores only the encrypted ciphertext + IV in chrome.storage.session.
 * - Never stores the plaintext secret in chrome.storage.
 * @param {string} secret
 * @param {string|null} [owner=null]
 * @param {object|null} [storageOverride=null] - optional chrome.storage mock for tests
 */
export async function saveSessionVaultSecret(secret, owner = null, storageOverride = null) {
  const storage = storageOverride || (typeof chrome !== "undefined" ? chrome.storage : null);
  if (!secret || !storage?.session) return;

  const norm = normalizeOwner(owner);
  const wrapKey = await generateSessionWrapKey();
  const wrapped = await wrapSessionSecret(secret, wrapKey);

  await dbPut(scopedKey("sessionWrapKey", norm), wrapKey);
  await storage.session.set({
    vaultSession: {
      ...wrapped,
      owner: norm,
    },
  });
  await storage.session.remove(["vaultPassword"]);
}

/**
 * Unwrap the cached session unlock secret into memory using the non-extractable key.
 * Enforces per-user owner matching.
 * @param {string|null} [owner=null]
 * @param {object|null} [storageOverride=null]
 * @returns {Promise<string|null>}
 */
export async function loadSessionVaultSecret(owner = null, storageOverride = null) {
  const storage = storageOverride || (typeof chrome !== "undefined" ? chrome.storage : null);
  if (!storage?.session) return null;

  const session = await storage.session.get(["vaultSession", "vaultPassword"]);
  if (session.vaultPassword) {
    // Scrub any legacy plaintext entry
    await storage.session.remove(["vaultPassword"]);
  }

  const vaultSession = session.vaultSession;
  if (!vaultSession?.iv || !vaultSession?.data) return null;

  const norm = normalizeOwner(owner);
  if (norm && vaultSession.owner && vaultSession.owner !== norm) {
    return null;
  }

  const keyOwner = vaultSession.owner || norm;
  const wrapKey = await dbGet(scopedKey("sessionWrapKey", keyOwner));
  if (!wrapKey) return null;

  try {
    return await unwrapSessionSecret(vaultSession, wrapKey);
  } catch {
    await clearSessionVaultSecret(keyOwner, storage);
    return null;
  }
}

/**
 * Clear wrapped session secret from chrome.storage.session and delete the wrap key.
 * @param {string|null} [owner=null]
 * @param {object|null} [storageOverride=null]
 */
export async function clearSessionVaultSecret(owner = null, storageOverride = null) {
  const storage = storageOverride || (typeof chrome !== "undefined" ? chrome.storage : null);
  const norm = normalizeOwner(owner);
  await dbDelete(scopedKey("sessionWrapKey", norm));
  if (storage?.session) {
    await storage.session.remove(["vaultSession", "vaultPassword", "autofillUnlocked"]);
  }
}

/**
 * Store a wrapped copy of the active login password strictly for upgrading an older
 * vault (e.g., after Forgot Password -> Reset Password) on the next explicit unlock.
 * Separate from vaultSession/autofillUnlocked so storing it NEVER unlocks the vault.
 */
export async function savePendingAuthSecret(secret, owner = null, storageOverride = null) {
  const storage = storageOverride || (typeof chrome !== "undefined" ? chrome.storage : null);
  if (!secret || !storage?.session) return;

  const norm = normalizeOwner(owner);
  const wrapKey = await generateSessionWrapKey();
  const wrapped = await wrapSessionSecret(secret, wrapKey);

  await dbPut(scopedKey("pendingAuthWrapKey", norm), wrapKey);
  await storage.session.set({
    vaultPendingAuth: {
      ...wrapped,
      owner: norm,
    },
  });
}

/**
 * Unwrap the active login password (if stored) for one-time vault re-encryption on unlock.
 */
export async function loadPendingAuthSecret(owner = null, storageOverride = null) {
  const storage = storageOverride || (typeof chrome !== "undefined" ? chrome.storage : null);
  if (!storage?.session) return null;

  const session = await storage.session.get(["vaultPendingAuth"]);
  const pending = session?.vaultPendingAuth;
  if (!pending?.iv || !pending?.data) return null;

  const norm = normalizeOwner(owner);
  if (norm && pending.owner && pending.owner !== norm) {
    return null;
  }

  const keyOwner = pending.owner || norm;
  const wrapKey = await dbGet(scopedKey("pendingAuthWrapKey", keyOwner));
  if (!wrapKey) return null;

  try {
    return await unwrapSessionSecret(pending, wrapKey);
  } catch {
    await clearPendingAuthSecret(keyOwner, storage);
    return null;
  }
}

/**
 * Clear the wrapped pending auth upgrade secret.
 */
export async function clearPendingAuthSecret(owner = null, storageOverride = null) {
  const storage = storageOverride || (typeof chrome !== "undefined" ? chrome.storage : null);
  const norm = normalizeOwner(owner);
  await dbDelete(scopedKey("pendingAuthWrapKey", norm));
  if (storage?.session) {
    await storage.session.remove(["vaultPendingAuth"]);
  }
}

/**
 * Save auth token (access token) to chrome.storage.session.
 */
export async function saveSession(accessToken, refreshToken) {
  if (typeof chrome !== "undefined" && chrome.storage) {
    await chrome.storage.session.set({ accessToken });
    await chrome.storage.local.set({ refreshToken });
  }
}

/**
 * Get auth session.
 */
export async function getSession() {
  if (typeof chrome !== "undefined" && chrome.storage) {
    const session = await chrome.storage.session.get(["accessToken"]);
    const local = await chrome.storage.local.get(["refreshToken"]);
    return {
      accessToken: session.accessToken || null,
      refreshToken: local.refreshToken || null,
    };
  }
  return { accessToken: null, refreshToken: null };
}

/**
 * Clear auth session on logout.
 */
export async function clearSession() {
  if (typeof chrome !== "undefined" && chrome.storage) {
    await chrome.storage.session.remove([
      "accessToken",
      "vaultSession",
      "vaultPendingAuth",
      "vaultPassword",
      "autofillUnlocked",
    ]);
    await chrome.storage.local.remove(["refreshToken"]);
  }
}
