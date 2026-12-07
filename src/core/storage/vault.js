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
export async function saveProfile(profile, password, owner = null) {
  const encrypted = await encryptProfile(profile, password);
  await dbPut(scopedKey("profile", owner), encrypted);
  await dbPut(scopedKey("profileVersion", owner), profile.version || 1);
  await dbPut(scopedKey("profileLastModified", owner), Date.now());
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
  console.log(`[vault] Decrypted local profile version=${decrypted?.version || 1}`);
  return decrypted;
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
      "vaultPassword",
      "autofillUnlocked",
    ]);
    await chrome.storage.local.remove(["refreshToken"]);
  }
}
