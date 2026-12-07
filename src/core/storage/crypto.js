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
const ENVELOPE_FORMAT = "autfill-envelope-v2";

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

export function normalizeRecoveryKey(key) {
  return String(key || "").trim().toUpperCase();
}

export function isRecoveryKeyFormat(value) {
  return /^AFREC-[A-F0-9]{4}(?:-[A-F0-9]{4}){7}$/i.test(String(value || "").trim());
}

/**
 * Generate a 128-bit cryptographic recovery key formatted for manual backup.
 * @returns {string}
 */
export function generateRecoveryKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0").toUpperCase())
    .join("");
  const groups = hex.match(/.{1,4}/g) || [];
  return `AFREC-${groups.join("-")}`;
}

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

function tryParseEnvelope(encryptedString) {
  if (typeof encryptedString !== "string" || !encryptedString.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(encryptedString);
    if (parsed?.format === ENVELOPE_FORMAT && parsed?.dek?.data && parsed?.passwordWrap?.data) {
      return parsed;
    }
  } catch {
    // Legacy v1 base64 string
  }
  return null;
}

export function isEnvelopePayload(encryptedString) {
  return Boolean(tryParseEnvelope(encryptedString));
}

async function importRawAesKey(rawBytes, usages = ["encrypt", "decrypt"]) {
  return crypto.subtle.importKey(
    "raw",
    rawBytes,
    { name: ALGORITHM, length: KEY_LENGTH },
    false,
    usages
  );
}

async function encryptBytesWithSecret(rawBytes, secret) {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_LENGTH));
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const wrappingKey = await deriveKey(secret, salt);
  const ciphertext = await crypto.subtle.encrypt(
    { name: ALGORITHM, iv },
    wrappingKey,
    rawBytes
  );
  return {
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    iterations: PBKDF2_ITERATIONS,
    data: bytesToBase64(new Uint8Array(ciphertext)),
  };
}

async function decryptBytesWithSecret(wrappedObj, secret) {
  const salt = base64ToBytes(wrappedObj.salt);
  const iv = base64ToBytes(wrappedObj.iv);
  const ciphertext = base64ToBytes(wrappedObj.data);
  const wrappingKey = await deriveKey(secret, salt);
  const plainBuf = await crypto.subtle.decrypt(
    { name: ALGORITHM, iv },
    wrappingKey,
    ciphertext
  );
  return new Uint8Array(plainBuf);
}

async function decryptLegacyV1(encryptedBase64, password) {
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

/**
 * Encrypt profile data using Envelope Encryption (v2):
 * - Random 256-bit DEK encrypts the profile JSON (AES-256-GCM)
 * - Password wraps the DEK via PBKDF2(300k) + AES-256-GCM
 * - Recovery key wraps a backup copy of the DEK (zero-knowledge)
 * Preserves existing DEK & recovery key when provided so re-wrapping does not invalidate recovery keys.
 * @param {object} data
 * @param {string} password
 * @param {{ recoveryKey?: string|null, dekBytes?: Uint8Array|null, keyId?: string|null }} [options]
 * @returns {Promise<string>}
 */
export async function encryptProfile(data, password, options = {}) {
  const rawDek = options.dekBytes
    ? new Uint8Array(options.dekBytes)
    : crypto.getRandomValues(new Uint8Array(32));
  const recoveryKey = normalizeRecoveryKey(options.recoveryKey) || generateRecoveryKey();
  const keyId = options.keyId || crypto.randomUUID();

  const dekKey = await importRawAesKey(rawDek, ["encrypt", "decrypt"]);
  const encoder = new TextEncoder();

  const dataIv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const encryptedPayload = await crypto.subtle.encrypt(
    { name: ALGORITHM, iv: dataIv },
    dekKey,
    encoder.encode(JSON.stringify(data))
  );

  const recIv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const encryptedRecoveryKey = await crypto.subtle.encrypt(
    { name: ALGORITHM, iv: recIv },
    dekKey,
    encoder.encode(recoveryKey)
  );

  const passwordWrap = await encryptBytesWithSecret(rawDek, password);
  const recoveryWrap = await encryptBytesWithSecret(rawDek, recoveryKey);

  return JSON.stringify({
    format: ENVELOPE_FORMAT,
    keyId,
    dek: {
      iv: bytesToBase64(dataIv),
      data: bytesToBase64(new Uint8Array(encryptedPayload)),
    },
    passwordWrap,
    recoveryWrap,
    encryptedRecoveryKey: {
      iv: bytesToBase64(recIv),
      data: bytesToBase64(new Uint8Array(encryptedRecoveryKey)),
    },
  });
}

/**
 * Decrypt AES-256-GCM profile data (supports Envelope v2 via password or recoveryKey, and legacy v1).
 * @param {string} encryptedString
 * @param {string} secret
 * @returns {Promise<object>}
 */
export async function decryptProfile(encryptedString, secret) {
  const envelope = tryParseEnvelope(encryptedString);
  if (!envelope) {
    return decryptLegacyV1(encryptedString, secret);
  }

  let rawDek = null;
  const maybeRecovery = normalizeRecoveryKey(secret);
  if (isRecoveryKeyFormat(maybeRecovery) && envelope.recoveryWrap?.data) {
    rawDek = await decryptBytesWithSecret(envelope.recoveryWrap, maybeRecovery);
  } else {
    try {
      rawDek = await decryptBytesWithSecret(envelope.passwordWrap, secret);
    } catch (pwErr) {
      if (envelope.recoveryWrap?.data && maybeRecovery !== secret) {
        try {
          rawDek = await decryptBytesWithSecret(envelope.recoveryWrap, maybeRecovery);
        } catch {
          throw pwErr;
        }
      } else {
        throw pwErr;
      }
    }
  }

  return decryptProfileWithRawDek(encryptedString, rawDek);
}

/**
 * Extract raw DEK, recoveryKey, and keyId from an Envelope v2 payload using a password or recovery key.
 * Returns null for legacy v1 blobs.
 */
export async function inspectEnvelopeWithSecret(encryptedString, secret) {
  const envelope = tryParseEnvelope(encryptedString);
  if (!envelope) return null;

  const maybeRecovery = normalizeRecoveryKey(secret);
  const rawDek =
    isRecoveryKeyFormat(maybeRecovery) && envelope.recoveryWrap?.data
      ? await decryptBytesWithSecret(envelope.recoveryWrap, maybeRecovery)
      : await decryptBytesWithSecret(envelope.passwordWrap, secret);

  const dekKey = await importRawAesKey(rawDek, ["decrypt"]);
  let recoveryKey = null;
  if (envelope.encryptedRecoveryKey?.iv && envelope.encryptedRecoveryKey?.data) {
    const recBuf = await crypto.subtle.decrypt(
      { name: ALGORITHM, iv: base64ToBytes(envelope.encryptedRecoveryKey.iv) },
      dekKey,
      base64ToBytes(envelope.encryptedRecoveryKey.data)
    );
    recoveryKey = new TextDecoder().decode(recBuf);
  }

  const data = await decryptProfileWithRawDek(encryptedString, rawDek);
  return {
    data,
    dekBytes: rawDek,
    recoveryKey,
    keyId: envelope.keyId || null,
  };
}

/**
 * Decrypt an Envelope v2 profile payload using an already-unwrapped 256-bit DEK.
 */
export async function decryptProfileWithRawDek(encryptedString, rawDekBytes) {
  const envelope = tryParseEnvelope(encryptedString);
  if (!envelope) {
    throw new Error("Envelope format required for raw DEK decryption.");
  }
  const dekKey = await importRawAesKey(rawDekBytes, ["decrypt"]);
  const plaintext = await crypto.subtle.decrypt(
    { name: ALGORITHM, iv: base64ToBytes(envelope.dek.iv) },
    dekKey,
    base64ToBytes(envelope.dek.data)
  );
  return JSON.parse(new TextDecoder().decode(plaintext));
}

/**
 * Re-wrap an existing Envelope v2 blob with a new password (preserving DEK and recovery key).
 */
export async function rewrapEnvelopePassword(encryptedString, rawDekBytes, newPassword) {
  const envelope = tryParseEnvelope(encryptedString);
  if (!envelope) {
    throw new Error("Cannot rewrap non-envelope blob.");
  }
  const passwordWrap = await encryptBytesWithSecret(rawDekBytes, newPassword);
  return JSON.stringify({
    ...envelope,
    passwordWrap,
  });
}

/**
 * Wrap raw DEK bytes with a non-extractable device AES-GCM CryptoKey.
 */
export async function wrapDekWithDeviceKey(rawDekBytes, deviceKey) {
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const ciphertext = await crypto.subtle.encrypt(
    { name: ALGORITHM, iv },
    deviceKey,
    rawDekBytes
  );
  return {
    iv: bytesToBase64(iv),
    data: bytesToBase64(new Uint8Array(ciphertext)),
  };
}

/**
 * Unwrap raw DEK bytes using a non-extractable device AES-GCM CryptoKey.
 */
export async function unwrapDekWithDeviceKey(wrapped, deviceKey) {
  const plainBuf = await crypto.subtle.decrypt(
    { name: ALGORITHM, iv: base64ToBytes(wrapped.iv) },
    deviceKey,
    base64ToBytes(wrapped.data)
  );
  return new Uint8Array(plainBuf);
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
