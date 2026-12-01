import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  saveProfile,
  loadProfile,
  getProfileMeta,
  clearVault,
  saveSessionVaultSecret,
  loadSessionVaultSecret,
  clearSessionVaultSecret,
  setVaultMemoryStoreForTesting,
} from "../../src/core/storage/vault.js";
import { createEmptyProfile } from "../../src/shared/schemas/profile.schema.js";

function createMockChromeStorage() {
  const sessionMap = new Map();
  return {
    rawSessionMap: sessionMap,
    session: {
      async set(obj) {
        for (const [k, v] of Object.entries(obj)) {
          sessionMap.set(k, v);
        }
      },
      async get(keys) {
        const out = {};
        for (const k of keys) {
          if (sessionMap.has(k)) out[k] = sessionMap.get(k);
        }
        return out;
      },
      async remove(keys) {
        for (const k of keys) {
          sessionMap.delete(k);
        }
      },
    },
  };
}

describe("Vault Security: Wrapped Session Keys & Per-User Isolation", () => {
  let backingStore;
  let mockStorage;

  beforeEach(() => {
    backingStore = new Map();
    setVaultMemoryStoreForTesting(backingStore);
    mockStorage = createMockChromeStorage();
  });

  afterEach(() => {
    setVaultMemoryStoreForTesting(null);
  });

  it("never stores plaintext vaultPassword in session storage and uses a non-extractable wrap key", async () => {
    const secret = "MyStrongVaultPass1!";
    await saveSessionVaultSecret(secret, "Alice@Example.com", mockStorage);

    assert.equal(mockStorage.rawSessionMap.has("vaultPassword"), false);
    const wrapped = mockStorage.rawSessionMap.get("vaultSession");
    assert.ok(wrapped);
    assert.notEqual(wrapped.data, secret);
    assert.ok(!JSON.stringify(wrapped).includes(secret));
    assert.equal(wrapped.owner, "alice@example.com");

    const wrapKey = backingStore.get("sessionWrapKey::alice@example.com");
    assert.ok(wrapKey);
    assert.equal(wrapKey.extractable, false);
    await assert.rejects(() => crypto.subtle.exportKey("raw", wrapKey));

    // Same user can unwrap into memory
    const unwrapped = await loadSessionVaultSecret("alice@example.com", mockStorage);
    assert.equal(unwrapped, secret);

    // Different user cannot unwrap Alice's session secret
    const crossUser = await loadSessionVaultSecret("bob@example.com", mockStorage);
    assert.equal(crossUser, null);

    // Clear scrubs both session ciphertext and IndexedDB wrapKey
    await clearSessionVaultSecret("alice@example.com", mockStorage);
    assert.equal(mockStorage.rawSessionMap.has("vaultSession"), false);
    assert.equal(backingStore.has("sessionWrapKey::alice@example.com"), false);
  });

  it("isolates local vaults strictly per user without cross-account leakage", async () => {
    const profileA = createEmptyProfile();
    profileA.basic.firstName = "Alice";
    await saveProfile(profileA, "AlicePass1!", "alice@example.com");

    const metaA = await getProfileMeta("alice@example.com");
    const metaB = await getProfileMeta("bob@example.com");
    assert.equal(metaA.hasProfile, true);
    assert.equal(metaB.hasProfile, false);

    assert.equal(await loadProfile("BobPass1!", "bob@example.com"), null);

    // Clearing Bob's vault must never affect Alice's vault
    await clearVault("bob@example.com");
    const loadedA = await loadProfile("AlicePass1!", "alice@example.com");
    assert.equal(loadedA.basic.firstName, "Alice");
  });

  it("never falls back to an unscoped legacy vault for a new account even with the same password", async () => {
    const legacy = createEmptyProfile();
    legacy.basic.firstName = "LegacyAccount1";
    await saveProfile(legacy, "SharedPass1!"); // unscoped legacy key

    const account2Meta = await getProfileMeta("account2@example.com");
    assert.equal(account2Meta.hasProfile, false);
    assert.equal(await loadProfile("SharedPass1!", "account2@example.com"), null);
  });

  it("manifest.json keeps minimal permissions without tabs or web_accessible_resources", () => {
    const manifest = JSON.parse(fs.readFileSync(path.resolve("public/manifest.json"), "utf8"));
    assert.deepEqual(manifest.permissions, ["activeTab", "scripting", "storage"]);
    assert.equal(manifest.web_accessible_resources, undefined);
  });
});
