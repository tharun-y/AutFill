/**
 * AutFill Vault
 * Local encrypted profile storage using IndexedDB.
 * Profile data is always stored encrypted.
 * Key is never stored — derived from password in memory only.
 */

import { encryptProfile, decryptProfile } from "./crypto.js";

const DB_NAME = "autfill_vault";
const DB_VERSION = 1;
const STORE_NAME = "vault";

let db = null;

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

/**
 * Save a value to IndexedDB.
 */
async function dbPut(key, value) {
  const database = await openDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const request = store.put({ key, value });
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

/**
 * Get a value from IndexedDB.
 */
async function dbGet(key) {
  const database = await openDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);
    const request = store.get(key);
    request.onsuccess = () => resolve(request.result?.value ?? null);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Delete a value from IndexedDB.
 */
async function dbDelete(key) {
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
 * Save encrypted profile to IndexedDB.
 * @param {object} profile
 * @param {string} password
 */
export async function saveProfile(profile, password) {
  const encrypted = await encryptProfile(profile, password);
  await dbPut("profile", encrypted);
  await dbPut("profileVersion", profile.version || 1);
  await dbPut("profileLastModified", Date.now());
}

/**
 * Load and decrypt profile from IndexedDB.
 * @param {string} password
 * @returns {Promise<object|null>}
 */
export async function loadProfile(password) {
  const encrypted = await dbGet("profile");
  if (!encrypted) return null;
  return decryptProfile(encrypted, password);
}

/**
 * Get raw encrypted blob (for cloud sync).
 * @returns {Promise<string|null>}
 */
export async function getRawEncryptedProfile() {
  return dbGet("profile");
}

/**
 * Save raw encrypted blob from cloud sync.
 * @param {string} encryptedBlob
 * @param {number} version
 */
export async function saveRawEncryptedProfile(encryptedBlob, version) {
  await dbPut("profile", encryptedBlob);
  await dbPut("profileVersion", version);
  await dbPut("profileLastModified", Date.now());
}

/**
 * Get profile metadata without decrypting.
 */
export async function getProfileMeta() {
  const version = await dbGet("profileVersion");
  const lastModified = await dbGet("profileLastModified");
  const hasProfile = !!(await dbGet("profile"));
  return { version, lastModified, hasProfile };
}

/**
 * Delete all vault data (logout/account deletion).
 */
export async function clearVault() {
  await dbDelete("profile");
  await dbDelete("profileVersion");
  await dbDelete("profileLastModified");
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
    await chrome.storage.session.remove(["accessToken"]);
    await chrome.storage.local.remove(["refreshToken"]);
  }
}
