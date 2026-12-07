import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key-256-bit-minimum-length";
process.env.REFRESH_TOKEN_SECRET =
  process.env.REFRESH_TOKEN_SECRET || "test-refresh-secret-key-256-bit-min";
process.env.MONGODB_URI = process.env.MONGODB_URI || "mongodb://localhost:27017/autfill_test";
process.env.EMAIL_FROM = "AutFill <noreply@autfill.test>";

const User = require("../../backend/src/models/User.js");
const authController = require("../../backend/src/controllers/auth.controller.js");
const {
  generateOtp,
  hashOtp,
  verifyOtp,
  generateResetToken,
  hashResetToken,
  maskEmail,
} = require("../../backend/src/services/auth.service.js");
const {
  sendVerificationOtpEmail,
  setTransporterForTesting,
  setBrevoSenderForTesting,
  parseSender,
} = require("../../backend/src/services/email.service.js");
const {
  verifyEmailValidator,
  resendOtpValidator,
  forgotPasswordValidator,
  resetPasswordValidator,
} = require("../../backend/src/validators/auth.validators.js");
import { refreshAccessTokenSingleFlight } from "../../src/shared/utils/authFetch.js";
import {
  saveProfile,
  loadProfile,
  getRawEncryptedProfile,
  saveRawEncryptedProfile,
  saveSessionVaultSecret,
  loadSessionVaultSecret,
  clearSessionVaultSecret,
  savePendingAuthSecret,
  loadPendingAuthSecret,
  clearPendingAuthSecret,
  recoverEnvelopeWithDeviceKey,
  getVaultRecoveryKey,
  setVaultMemoryStoreForTesting,
} from "../../src/core/storage/vault.js";
import { decryptProfile, isEnvelopePayload } from "../../src/core/storage/crypto.js";
const { validate } = require("../../backend/src/middleware/validate.js");
const bcrypt = require("../../backend/node_modules/bcryptjs");

function mockRes() {
  const res = { statusCode: 200, body: null, clearedCookies: [] };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (payload) => {
    res.body = payload;
    return res;
  };
  res.cookie = () => res;
  res.clearCookie = (name) => {
    res.clearedCookies.push(name);
    return res;
  };
  return res;
}

describe("Email Verification & Password Reset Flows", () => {
  let usersById;
  let sentEmails;
  let origFindOne;
  let origFindById;
  let origFindByIdAndDelete;
  let origSave;

  function makeQueryable(doc) {
    const query = {
      select: () => Promise.resolve(doc),
      then: (resolve, reject) => Promise.resolve(doc).then(resolve, reject),
    };
    return query;
  }

  beforeEach(() => {
    usersById = new Map();
    sentEmails = [];

    setTransporterForTesting({
      sendMail: async (mail) => {
        sentEmails.push(mail);
        return { messageId: "test-msg-id" };
      },
    });

    origFindOne = User.findOne;
    origFindById = User.findById;
    origFindByIdAndDelete = User.findByIdAndDelete;
    origSave = User.prototype.save;

    User.findOne = (filter) => {
      let found = null;
      for (const u of usersById.values()) {
        if (filter.email && u.email === filter.email) {
          found = u;
          break;
        }
        if (filter.resetPasswordTokenHash && u.resetPasswordTokenHash === filter.resetPasswordTokenHash) {
          found = u;
          break;
        }
      }
      return makeQueryable(found);
    };

    User.findById = (id) => makeQueryable(usersById.get(String(id)) || null);

    User.findByIdAndDelete = (id) => {
      const existing = usersById.get(String(id)) || null;
      usersById.delete(String(id));
      return Promise.resolve(existing);
    };

    User.prototype.save = async function () {
      if (this.isModified("passwordHash")) {
        this.passwordHash = await bcrypt.hash(this.passwordHash, 10);
        this.unmarkModified("passwordHash");
      }
      usersById.set(String(this._id), this);
      return this;
    };
  });

  afterEach(() => {
    setTransporterForTesting(null);
    User.findOne = origFindOne;
    User.findById = origFindById;
    User.findByIdAndDelete = origFindByIdAndDelete;
    User.prototype.save = origSave;
  });

  it("hashes OTPs and reset tokens cleanly without storing plaintext", async () => {
    const otp = generateOtp();
    assert.match(otp, /^\d{6}$/);
    const otpHash = await hashOtp(otp);
    assert.notEqual(otpHash, otp);
    assert.equal(await verifyOtp(otp, otpHash), true);
    assert.equal(await verifyOtp("000000", otpHash), false);

    const token = generateResetToken();
    assert.equal(token.length, 64);
    const tokenHash = hashResetToken(token);
    assert.notEqual(tokenHash, token);
    assert.equal(tokenHash, hashResetToken(token));
    assert.equal(maskEmail("alice@example.com"), "al***@example.com");
  });

  it("validates OTP, resend, forgot-password, and reset-password request payloads", async () => {
    const runValidators = async (chain, body) => {
      const req = { body };
      const res = mockRes();
      for (const mw of chain) await mw.run(req);
      let nextCalled = false;
      validate(req, res, () => {
        nextCalled = true;
      });
      return { nextCalled, res };
    };

    assert.equal((await runValidators(verifyEmailValidator, { email: "a@b.com", otp: "123" })).nextCalled, false);
    assert.equal((await runValidators(verifyEmailValidator, { email: "a@b.com", otp: "123456" })).nextCalled, true);
    assert.equal((await runValidators(resendOtpValidator, { email: "invalid" })).nextCalled, false);
    assert.equal((await runValidators(forgotPasswordValidator, { email: "a@b.com" })).nextCalled, true);
    assert.equal(
      (await runValidators(resetPasswordValidator, { token: "short", password: "StrongPassword1!" })).nextCalled,
      false
    );
    assert.equal(
      (await runValidators(resetPasswordValidator, { token: "a".repeat(64), password: "StrongPassword1!" }))
        .nextCalled,
      true
    );
  });

  it("requires OTP email verification on registration before allowing login, and supports resend cooldown + attempt limits", async () => {
    const email = "verify.user@example.com";
    const password = "StrongPassword1!";

    // 1. Register
    const regRes = mockRes();
    await authController.register({ body: { email, password } }, regRes);
    assert.equal(regRes.statusCode, 201);
    assert.equal(regRes.body.data.requiresVerification, true);
    assert.equal(regRes.body.data.accessToken, undefined);
    assert.equal(sentEmails.length, 1);

    const otpMatch = sentEmails[0].text.match(/\b(\d{6})\b/);
    assert.ok(otpMatch, "Expected 6-digit OTP in sent email");
    const firstOtp = otpMatch[1];

    const storedUser = usersById.values().next().value;
    assert.equal(storedUser.isVerified, false);
    assert.notEqual(storedUser.emailVerificationOtpHash, firstOtp);

    // 2. Login blocked before verification
    const blockedLoginRes = mockRes();
    await authController.login({ body: { email, password } }, blockedLoginRes);
    assert.equal(blockedLoginRes.statusCode, 403);
    assert.equal(blockedLoginRes.body.errors[0].code, "EMAIL_NOT_VERIFIED");

    // 3. Resend OTP enforces 60s cooldown
    const cooldownRes = mockRes();
    await authController.resendOtp({ body: { email } }, cooldownRes);
    assert.equal(cooldownRes.statusCode, 429);

    // Move last sent timestamp back 61 seconds and resend
    storedUser.emailVerificationLastSentAt = new Date(Date.now() - 61_000);
    const resendRes = mockRes();
    await authController.resendOtp({ body: { email } }, resendRes);
    assert.equal(resendRes.statusCode, 200);
    assert.equal(sentEmails.length, 2);

    const secondOtpMatch = sentEmails[1].text.match(/\b(\d{6})\b/);
    const secondOtp = secondOtpMatch[1];

    // 4. Wrong OTP attempts lock after 5 tries
    const wrongOtp = secondOtp === "000000" ? "999999" : "000000";
    for (let i = 1; i <= 4; i++) {
      const badRes = mockRes();
      await authController.verifyEmail({ body: { email, otp: wrongOtp } }, badRes);
      assert.equal(badRes.statusCode, 400);
    }
    const fifthBadRes = mockRes();
    await authController.verifyEmail({ body: { email, otp: wrongOtp } }, fifthBadRes);
    assert.equal(fifthBadRes.statusCode, 429);
    assert.equal(storedUser.emailVerificationOtpHash, null);

    // 5. Resend again, verify expired rejection, then verify valid OTP
    storedUser.emailVerificationLastSentAt = new Date(Date.now() - 61_000);
    await authController.resendOtp({ body: { email } }, mockRes());
    const finalOtp = sentEmails[2].text.match(/\b(\d{6})\b/)[1];

    storedUser.emailVerificationOtpExpiresAt = new Date(Date.now() - 1000);
    const expiredRes = mockRes();
    await authController.verifyEmail({ body: { email, otp: finalOtp } }, expiredRes);
    assert.equal(expiredRes.statusCode, 400);
    assert.ok(expiredRes.body.message.includes("expired"));

    storedUser.emailVerificationOtpExpiresAt = new Date(Date.now() + 600_000);
    const verifyRes = mockRes();
    await authController.verifyEmail({ body: { email, otp: finalOtp } }, verifyRes);
    assert.equal(verifyRes.statusCode, 200);
    assert.ok(verifyRes.body.data.accessToken);
    assert.ok(verifyRes.body.data.refreshToken);
    assert.equal(storedUser.isVerified, true);

    // 6. Login succeeds after verification
    const loginRes = mockRes();
    await authController.login({ body: { email, password } }, loginRes);
    assert.equal(loginRes.statusCode, 200);
    assert.ok(loginRes.body.data.accessToken);
  });

  it("replaces unverified account password and OTP when re-registered with a new password after cooldown", async () => {
    const email = "squat.test@example.com";
    const firstPassword = "FirstPassword1!";
    const ownerPassword = "OwnerPassword2!";

    const firstRes = mockRes();
    await authController.register({ body: { email, password: firstPassword } }, firstRes);
    assert.equal(firstRes.statusCode, 201);

    const user = usersById.values().next().value;
    user.emailVerificationLastSentAt = new Date(Date.now() - 61_000);

    const secondRes = mockRes();
    await authController.register({ body: { email, password: ownerPassword } }, secondRes);
    assert.equal(secondRes.statusCode, 201);
    assert.equal(sentEmails.length, 2);

    const freshOtp = sentEmails[1].text.match(/\b(\d{6})\b/)[1];
    const verifyRes = mockRes();
    await authController.verifyEmail({ body: { email, otp: freshOtp } }, verifyRes);
    assert.equal(verifyRes.statusCode, 200);

    const loginWithOwnerRes = mockRes();
    await authController.login({ body: { email, password: ownerPassword } }, loginWithOwnerRes);
    assert.equal(loginWithOwnerRes.statusCode, 200);
  });

  it("handles forgot-password single-use reset tokens, expiry, and refresh token invalidation", async () => {
    const email = "reset.user@example.com";
    const oldPassword = "OldPassword1!";
    const newPassword = "NewPassword2!";

    // Seed verified user with active refresh token
    const user = new User({
      email,
      passwordHash: oldPassword,
      isVerified: true,
    });
    const initialTokens = user.generateTokens();
    user.refreshTokenHash = "existing-refresh-token-hash";
    await user.save();

    // 1. Unknown email still returns generic 200
    const unknownRes = mockRes();
    await authController.forgotPassword(
      { body: { email: "nobody@example.com" }, protocol: "https", get: () => "autfill.onrender.com" },
      unknownRes
    );
    assert.equal(unknownRes.statusCode, 200);
    assert.equal(sentEmails.length, 0);

    // 2. Known email receives single-use reset link
    const forgotRes = mockRes();
    await authController.forgotPassword(
      { body: { email }, protocol: "https", get: () => "autfill.onrender.com" },
      forgotRes
    );
    assert.equal(forgotRes.statusCode, 200);
    assert.equal(sentEmails.length, 1);

    const urlMatch = sentEmails[0].text.match(/https:\/\/autfill\.onrender\.com\/reset-password\?token=([a-f0-9]+)/);
    assert.ok(urlMatch, "Expected reset link with token in email");
    const rawToken = urlMatch[1];

    // Stored hash must not equal raw token
    assert.notEqual(user.resetPasswordTokenHash, rawToken);

    // 3. Validate reset token succeeds
    const validateRes = mockRes();
    await authController.validateResetToken({ query: { token: rawToken } }, validateRes);
    assert.equal(validateRes.statusCode, 200);
    assert.equal(validateRes.body.data.valid, true);

    // 4. Reset password succeeds and invalidates refreshTokenHash + token
    const resetRes = mockRes();
    await authController.resetPassword({ body: { token: rawToken, password: newPassword } }, resetRes);
    assert.equal(resetRes.statusCode, 200);
    assert.equal(user.resetPasswordTokenHash, null);
    assert.equal(user.refreshTokenHash, null);

    // 5. Reusing the same reset token fails (single-use)
    const reuseRes = mockRes();
    await authController.resetPassword({ body: { token: rawToken, password: "AnotherPassword3!" } }, reuseRes);
    assert.equal(reuseRes.statusCode, 400);

    // 6. Old refresh token is rejected
    const refreshRes = mockRes();
    await authController.refresh({ body: { refreshToken: initialTokens.refreshToken } }, refreshRes);
    assert.equal(refreshRes.statusCode, 401);

    // 7. Old password fails, new password succeeds
    const oldLoginRes = mockRes();
    await authController.login({ body: { email, password: oldPassword } }, oldLoginRes);
    assert.equal(oldLoginRes.statusCode, 401);

    const newLoginRes = mockRes();
    await authController.login({ body: { email, password: newPassword } }, newLoginRes);
    assert.equal(newLoginRes.statusCode, 200);
    assert.ok(newLoginRes.body.data.accessToken);
  });

  it("sends emails via Brevo HTTPS API when BREVO_API_KEY is configured", async () => {
    setTransporterForTesting(null);
    const prevKey = process.env.BREVO_API_KEY;
    const prevFrom = process.env.EMAIL_FROM;
    const calls = [];

    process.env.BREVO_API_KEY = "xkeysib-test-api-key";
    process.env.EMAIL_FROM = "AutFill <noreply@autfill.test>";
    setBrevoSenderForTesting(async (apiKey, payload) => {
      calls.push({ apiKey, payload });
      return { messageId: "brevo-https-1" };
    });

    try {
      assert.deepEqual(parseSender("AutFill <noreply@autfill.test>"), {
        name: "AutFill",
        email: "noreply@autfill.test",
      });
      await sendVerificationOtpEmail("new.user@example.com", "654321", 10);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].apiKey, "xkeysib-test-api-key");
      assert.deepEqual(calls[0].payload.sender, {
        name: "AutFill",
        email: "noreply@autfill.test",
      });
      assert.deepEqual(calls[0].payload.to, [{ email: "new.user@example.com" }]);
      assert.match(calls[0].payload.textContent, /654321/);
    } finally {
      setBrevoSenderForTesting(null);
      if (prevKey === undefined) delete process.env.BREVO_API_KEY;
      else process.env.BREVO_API_KEY = prevKey;
      if (prevFrom === undefined) delete process.env.EMAIL_FROM;
      else process.env.EMAIL_FROM = prevFrom;
    }
  });

  it("rotates tokens on changePassword, re-encrypts vault + session secret cleanly, and reuses cross-tab rotated access tokens", async () => {
    const email = "chgpw@example.com";
    const oldPassword = "OldPassword1!";
    const newPassword = "NewPassword2!";
    const user = new User({
      email,
      passwordHash: oldPassword,
      isVerified: true,
      isActive: true,
    });
    const initialTokens = user.generateTokens();
    user.refreshTokenHash = await bcrypt.hash(initialTokens.refreshToken, 10);
    await user.save();

    // Local encrypted vault + session secret initially bound to oldPassword
    const store = new Map();
    setVaultMemoryStoreForTesting(store);
    const mockStorage = {
      sessionData: { accessToken: initialTokens.accessToken, autofillUnlocked: true },
      localData: { refreshToken: initialTokens.refreshToken },
      session: {
        get: async (keys) => Object.fromEntries(keys.map((k) => [k, mockStorage.sessionData[k]])),
        set: async (obj) => Object.assign(mockStorage.sessionData, obj),
        remove: async (keys) => keys.forEach((k) => delete mockStorage.sessionData[k]),
      },
      local: {
        get: async (keys) => Object.fromEntries(keys.map((k) => [k, mockStorage.localData[k]])),
        set: async (obj) => Object.assign(mockStorage.localData, obj),
        remove: async (keys) => keys.forEach((k) => delete mockStorage.localData[k]),
      },
    };
    globalThis.chrome = { storage: mockStorage };

    const originalProfile = { basic: { firstName: "Tarun" }, version: 1 };
    await saveProfile(originalProfile, oldPassword, email);
    await saveSessionVaultSecret(oldPassword, email, mockStorage);

    // 1. Change password on backend -> returns fresh tokens and invalidates old refresh token
    const chgRes = mockRes();
    await authController.changePassword(
      { user: { id: user._id }, body: { currentPassword: oldPassword, newPassword } },
      chgRes
    );
    assert.equal(chgRes.statusCode, 200);
    const { accessToken: freshAccess, refreshToken: freshRefresh } = chgRes.body.data;
    assert.ok(freshAccess && freshRefresh);
    assert.notEqual(freshRefresh, initialTokens.refreshToken);

    // Old login password fails, new login password succeeds
    const oldLoginRes = mockRes();
    await authController.login({ body: { email, password: oldPassword } }, oldLoginRes);
    assert.equal(oldLoginRes.statusCode, 401);
    const newLoginRes = mockRes();
    await authController.login({ body: { email, password: newPassword } }, newLoginRes);
    assert.equal(newLoginRes.statusCode, 200);

    // Old refresh token rejected
    const staleRefreshRes = mockRes();
    await authController.refresh({ body: { refreshToken: initialTokens.refreshToken } }, staleRefreshRes);
    assert.equal(staleRefreshRes.statusCode, 401);

    // 2. Vault + session secret re-encrypted to newPassword
    const loadedOld = await loadProfile(oldPassword, email);
    await saveProfile({ ...loadedOld, version: 2 }, newPassword, email);
    await saveSessionVaultSecret(newPassword, email, mockStorage);

    assert.equal(await loadSessionVaultSecret(email, mockStorage), newPassword);
    const loadedNew = await loadProfile(newPassword, email);
    assert.equal(loadedNew.basic.firstName, "Tarun");
    await assert.rejects(() => loadProfile(oldPassword, email));

    // 3. Cross-tab token refresh: another tab already wrote freshAccess into chrome.storage.session
    mockStorage.sessionData.accessToken = freshAccess;
    let refreshFetchCalled = false;
    const prevFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      refreshFetchCalled = true;
      throw new Error("Should not call /api/auth/refresh when fresh token is already in storage");
    };
    const reused = await refreshAccessTokenSingleFlight(initialTokens.accessToken);
    globalThis.fetch = prevFetch;
    assert.equal(reused, freshAccess);
    assert.equal(refreshFetchCalled, false);

    // 4. Shared lock clears both wrapped session secret and autofillUnlocked flag
    mockStorage.sessionData.autofillUnlocked = true;
    await clearSessionVaultSecret(email, mockStorage);
    assert.equal(await loadSessionVaultSecret(email, mockStorage), null);
    assert.equal(mockStorage.sessionData.autofillUnlocked, undefined);
    assert.equal(mockStorage.sessionData.vaultSession, undefined);

    // 5. Pending auth upgrade secret stays separate from autofillUnlocked / vaultSession
    await savePendingAuthSecret(newPassword, email, mockStorage);
    assert.equal(await loadPendingAuthSecret(email, mockStorage), newPassword);
    assert.equal(mockStorage.sessionData.autofillUnlocked, undefined);
    assert.equal(mockStorage.sessionData.vaultSession, undefined);
    await clearPendingAuthSecret(email, mockStorage);
    assert.equal(await loadPendingAuthSecret(email, mockStorage), null);

    // 6. Zero-knowledge Envelope v2: Recovery Key & Device-Key post-reset auto-recovery
    const rawEnvelope = await getRawEncryptedProfile(email);
    assert.equal(isEnvelopePayload(rawEnvelope), true);
    const recoveryKey = await getVaultRecoveryKey(newPassword, email);
    assert.match(recoveryKey, /^AFREC-[A-F0-9]{4}(?:-[A-F0-9]{4}){7}$/);

    // Unlocking via Recovery Key succeeds without password
    const recDecrypted = await decryptProfile(rawEnvelope, recoveryKey);
    assert.equal(recDecrypted.basic.firstName, "Tarun");

    // Simulate Forgot Password -> Email Reset -> New Password (never entering old password again)
    const afterResetPassword = "ResetPass!2026";
    const recovered = await recoverEnvelopeWithDeviceKey(rawEnvelope, afterResetPassword, email);
    assert.ok(recovered?.rewrappedBlob);
    assert.equal(recovered.profileData.basic.firstName, "Tarun");
    await saveRawEncryptedProfile(recovered.rewrappedBlob, 3, email, 3);

    const loadedAfterReset = await loadProfile(afterResetPassword, email);
    assert.equal(loadedAfterReset.basic.firstName, "Tarun");
    await assert.rejects(() => loadProfile(newPassword, email));
    assert.equal(await getVaultRecoveryKey(afterResetPassword, email), recoveryKey);

    delete globalThis.chrome;
    setVaultMemoryStoreForTesting(null);
  });
});
