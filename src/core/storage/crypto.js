/**
 * AutFill Crypto Module
 * AES-256-GCM encryption/decryption using Web Crypto API.
 * Key is derived from user password using PBKDF2.
 * Keys are NEVER stored. They must be derived fresh each session.
 */

const ALGORITHM = "AES-GCM";
const KEY_LENGTH = 256;
const IV_LENGTH = 12; // 96-bit IV for AES-GCM
const SALT_LENGTH = 16;
const PBKDF2_ITERATIONS = 300_000;

/**
 * Derive an AES-GCM key from a password using PBKDF2.
 * @param {string} password
 * @param {Uint8Array} salt
 * @returns {Promise<CryptoKey>}
 */
export async function deriveKey(password, salt) {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );

  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: ALGORITHM, length: KEY_LENGTH },
    false,
    ["encrypt", "decrypt"]
  );
}

/**
 * Encrypt data with AES-256-GCM.
 * Returns base64-encoded string: salt(16) + iv(12) + ciphertext.
 * @param {object} data
 * @param {string} password
 * @returns {Promise<string>}
 */
export async function encryptProfile(data, password) {
  const encoder = new TextEncoder();
  const plaintext = encoder.encode(JSON.stringify(data));

  const salt = crypto.getRandomValues(new Uint8Array(SALT_LENGTH));
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const key = await deriveKey(password, salt);

  const ciphertext = await crypto.subtle.encrypt(
    { name: ALGORITHM, iv },
    key,
    plaintext
  );

  // Combine: salt + iv + ciphertext
  const combined = new Uint8Array(
    salt.byteLength + iv.byteLength + ciphertext.byteLength
  );
  combined.set(salt, 0);
  combined.set(iv, SALT_LENGTH);
  combined.set(new Uint8Array(ciphertext), SALT_LENGTH + IV_LENGTH);

  // Convert in chunks to avoid call-stack limits on large profiles
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < combined.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, combined.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Decrypt AES-256-GCM encrypted data.
 * @param {string} encryptedBase64
 * @param {string} password
 * @returns {Promise<object>}
 */
export async function decryptProfile(encryptedBase64, password) {
  const combined = Uint8Array.from(atob(encryptedBase64), (c) =>
    c.charCodeAt(0)
  );

  const salt = combined.slice(0, SALT_LENGTH);
  const iv = combined.slice(SALT_LENGTH, SALT_LENGTH + IV_LENGTH);
  const ciphertext = combined.slice(SALT_LENGTH + IV_LENGTH);

  const key = await deriveKey(password, salt);

  const plaintext = await crypto.subtle.decrypt(
    { name: ALGORITHM, iv },
    key,
    ciphertext
  );

  const decoder = new TextDecoder();
  return JSON.parse(decoder.decode(plaintext));
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

/**
 * Generate a non-extractable AES-256-GCM key for wrapping session unlock secrets.
 * @returns {Promise<CryptoKey>}
 */
export async function generateSessionWrapKey() {
  return crypto.subtle.generateKey(
    { name: ALGORITHM, length: KEY_LENGTH },
    false,
    ["encrypt", "decrypt"]
  );
}

/**
 * Encrypt a session secret with a non-extractable AES-GCM CryptoKey.
 * @param {string} secret
 * @param {CryptoKey} wrapKey
 * @returns {Promise<{ iv: string, data: string }>}
 */
export async function wrapSessionSecret(secret, wrapKey) {
  const encoder = new TextEncoder();
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const ciphertext = await crypto.subtle.encrypt(
    { name: ALGORITHM, iv },
    wrapKey,
    encoder.encode(secret)
  );
  return {
    iv: bytesToBase64(iv),
    data: bytesToBase64(new Uint8Array(ciphertext)),
  };
}

/**
 * Decrypt a wrapped session secret using the non-extractable AES-GCM CryptoKey.
 * @param {{ iv: string, data: string }} wrapped
 * @param {CryptoKey} wrapKey
 * @returns {Promise<string>}
 */
export async function unwrapSessionSecret(wrapped, wrapKey) {
  const iv = base64ToBytes(wrapped.iv);
  const ciphertext = base64ToBytes(wrapped.data);
  const plaintext = await crypto.subtle.decrypt(
    { name: ALGORITHM, iv },
    wrapKey,
    ciphertext
  );
  return new TextDecoder().decode(plaintext);
}

/**
 * Compute SHA-256 hash of an object (for integrity verification).
 * @param {object} data
 * @returns {Promise<string>} hex hash
 */
export async function hashData(data) {
  const encoder = new TextEncoder();
  const buffer = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(JSON.stringify(data))
  );
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
