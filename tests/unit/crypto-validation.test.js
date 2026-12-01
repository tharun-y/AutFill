import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { encryptProfile, decryptProfile, hashData } from "../../src/core/storage/crypto.js";
import {
  validateEmail,
  validatePhone,
  validateUrl,
  validateYear,
  validatePassword,
} from "../../src/core/validation/profile.validation.js";
import { createEmptyProfile } from "../../src/shared/schemas/profile.schema.js";

describe("AES-256-GCM Encryption & Integrity", () => {
  it("encrypts and decrypts a profile with the correct password", async () => {
    const profile = createEmptyProfile();
    profile.basic.firstName = "Priya";
    profile.contact.primaryEmail = "priya@example.com";

    const password = "StrongPassword123!";
    const encrypted = await encryptProfile(profile, password);

    assert.equal(typeof encrypted, "string");
    assert.ok(!encrypted.includes("Priya"));
    assert.ok(!encrypted.includes("priya@example.com"));

    const decrypted = await decryptProfile(encrypted, password);
    assert.deepEqual(decrypted, profile);
  });

  it("fails to decrypt with an incorrect password", async () => {
    const profile = createEmptyProfile();
    profile.basic.firstName = "Priya";

    const encrypted = await encryptProfile(profile, "CorrectPassword1!");
    await assert.rejects(() => decryptProfile(encrypted, "WrongPassword1!"));
  });

  it("produces deterministic SHA-256 hashes for identical data", async () => {
    const data = { a: 1, b: "test" };
    const h1 = await hashData(data);
    const h2 = await hashData(data);
    assert.equal(h1, h2);
    assert.equal(h1.length, 64);
  });

  it("encrypts and decrypts large profiles (>100KB) without stack overflow", async () => {
    const profile = createEmptyProfile();
    profile.professional.skills = Array.from({ length: 4000 }, (_, i) => `SkillItemNumber${i}`);
    const encrypted = await encryptProfile(profile, "LargeProfilePass1!");
    const decrypted = await decryptProfile(encrypted, "LargeProfilePass1!");
    assert.equal(decrypted.professional.skills.length, 4000);
    assert.equal(decrypted.professional.skills[3999], "SkillItemNumber3999");
  });
});

describe("Profile Validation", () => {
  it("validates emails, phones, URLs, years, and passwords", () => {
    assert.equal(validateEmail("user@example.com"), null);
    assert.ok(validateEmail("not-an-email"));

    assert.equal(validatePhone("+91 9876543210"), null);
    assert.ok(validatePhone("123"));

    assert.equal(validateUrl("https://github.com/user"), null);
    assert.ok(validateUrl("not a url"));

    assert.equal(validateYear("2024"), null);
    assert.ok(validateYear("1800"));

    assert.deepEqual(validatePassword("ValidPass1"), []);
    assert.ok(validatePassword("weak").length > 0);
  });
});
