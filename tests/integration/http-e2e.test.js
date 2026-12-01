import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

process.env.NODE_ENV = "production";
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key-256-bit-minimum-length";
process.env.REFRESH_TOKEN_SECRET =
  process.env.REFRESH_TOKEN_SECRET || "test-refresh-secret-key-256-bit-min";
process.env.MONGODB_URI = process.env.MONGODB_URI || "mongodb://localhost:27017/autfill_test";
process.env.EMAIL_FROM = "AutFill <noreply@autfill.test>";

const app = require("../../backend/src/server.js");
const User = require("../../backend/src/models/User.js");
const Profile = require("../../backend/src/models/Profile.js");
const { setTransporterForTesting } = require("../../backend/src/services/email.service.js");
const bcrypt = require("../../backend/node_modules/bcryptjs");

describe("Express HTTP End-to-End Integration", () => {
  let server;
  let baseUrl;
  let usersById;
  let profilesByUserId;
  let sentEmails;

  let origUserFindOne;
  let origUserFindById;
  let origUserFindByIdAndUpdate;
  let origUserFindByIdAndDelete;
  let origUserSave;
  let origProfileFindOne;
  let origProfileFindOneAndUpdate;
  let origProfileFindOneAndDelete;

  function makeQuery(doc) {
    return {
      select: () => Promise.resolve(doc),
      then: (resolve, reject) => Promise.resolve(doc).then(resolve, reject),
    };
  }

  before(async () => {
    origUserFindOne = User.findOne;
    origUserFindById = User.findById;
    origUserFindByIdAndUpdate = User.findByIdAndUpdate;
    origUserFindByIdAndDelete = User.findByIdAndDelete;
    origUserSave = User.prototype.save;
    origProfileFindOne = Profile.findOne;
    origProfileFindOneAndUpdate = Profile.findOneAndUpdate;
    origProfileFindOneAndDelete = Profile.findOneAndDelete;

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    setTransporterForTesting(null);
    User.findOne = origUserFindOne;
    User.findById = origUserFindById;
    User.findByIdAndUpdate = origUserFindByIdAndUpdate;
    User.findByIdAndDelete = origUserFindByIdAndDelete;
    User.prototype.save = origUserSave;
    Profile.findOne = origProfileFindOne;
    Profile.findOneAndUpdate = origProfileFindOneAndUpdate;
    Profile.findOneAndDelete = origProfileFindOneAndDelete;
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    usersById = new Map();
    profilesByUserId = new Map();
    sentEmails = [];

    setTransporterForTesting({
      sendMail: async (mail) => {
        sentEmails.push(mail);
        return { messageId: "http-e2e-msg" };
      },
    });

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
      return makeQuery(found);
    };

    User.findById = (id) => makeQuery(usersById.get(String(id)) || null);

    User.findByIdAndUpdate = async (id, update) => {
      const user = usersById.get(String(id));
      if (user && update && "refreshTokenHash" in update) {
        user.refreshTokenHash = update.refreshTokenHash;
      }
      return user || null;
    };

    User.findByIdAndDelete = async (id) => {
      const existing = usersById.get(String(id)) || null;
      usersById.delete(String(id));
      return existing;
    };

    User.prototype.save = async function () {
      if (this.isModified("passwordHash")) {
        this.passwordHash = await bcrypt.hash(this.passwordHash, 10);
        this.unmarkModified("passwordHash");
      }
      usersById.set(String(this._id), this);
      return this;
    };

    Profile.findOne = async ({ userId }) => profilesByUserId.get(String(userId)) || null;

    Profile.findOneAndUpdate = async (filter, update, options = {}) => {
      const existing = profilesByUserId.get(String(filter.userId));
      if (typeof filter.version === "number" && (!existing || existing.version !== filter.version)) {
        return null;
      }
      if (!existing && !options.upsert) {
        return null;
      }
      const saved = { ...update, userId: String(filter.userId) };
      profilesByUserId.set(String(filter.userId), saved);
      return saved;
    };

    Profile.findOneAndDelete = async ({ userId }) => {
      const existing = profilesByUserId.get(String(userId)) || null;
      profilesByUserId.delete(String(userId));
      return existing;
    };
  });

  it("serves /health, /reset-password, security headers, and enforces configured extension CORS", async () => {
    const prevExtId = process.env.EXTENSION_ID;
    process.env.EXTENSION_ID = "abcdefghijklmnopabcdefghijklmnop";

    try {
      const health = await fetch(`${baseUrl}/health`);
      assert.equal(health.status, 200);
      assert.equal(health.headers.get("x-content-type-options"), "nosniff");
      assert.ok(health.headers.get("content-security-policy"));
      const healthJson = await health.json();
      assert.equal(healthJson.status, "ok");

      const resetPage = await fetch(`${baseUrl}/reset-password`);
      assert.equal(resetPage.status, 200);
      assert.match(await resetPage.text(), /Reset Password/);

      const resetScript = await fetch(`${baseUrl}/reset-password.js`);
      assert.equal(resetScript.status, 200);

      const allowedExtCors = await fetch(`${baseUrl}/health`, {
        headers: { Origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop" },
      });
      assert.equal(allowedExtCors.status, 200);
      assert.equal(
        allowedExtCors.headers.get("access-control-allow-origin"),
        "chrome-extension://abcdefghijklmnopabcdefghijklmnop"
      );

      const otherExtCors = await fetch(`${baseUrl}/health`, {
        headers: { Origin: "chrome-extension://zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz" },
      });
      assert.equal(otherExtCors.status, 403);

      const evilCors = await fetch(`${baseUrl}/health`, {
        headers: { Origin: "https://evil.example.com" },
      });
      assert.equal(evilCors.status, 403);
    } finally {
      if (prevExtId === undefined) delete process.env.EXTENSION_ID;
      else process.env.EXTENSION_ID = prevExtId;
    }
  });

  it("executes full HTTP auth, profile sync/fetch/delete, AI classify, and password reset lifecycle", async () => {
    const email = "e2e.user@example.com";
    const password = "InitialPassword1!";
    const newPassword = "UpdatedPassword2!";

    // Unauthenticated access rejected
    const unauthProfile = await fetch(`${baseUrl}/api/profile/fetch`);
    assert.equal(unauthProfile.status, 401);

    // Register -> sends 6-digit OTP
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(regRes.status, 201);
    assert.equal(sentEmails.length, 1);
    const otp = sentEmails[0].text.match(/\b(\d{6})\b/)[1];

    // Duplicate registration before verification returns 409
    const dupReg = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(dupReg.status, 409);

    // Unverified login blocked
    const blockedLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(blockedLogin.status, 403);

    // Verify OTP -> returns tokens
    const verifyRes = await fetch(`${baseUrl}/api/auth/verify-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, otp }),
    });
    assert.equal(verifyRes.status, 200);
    const verifyJson = await verifyRes.json();
    const { accessToken, refreshToken } = verifyJson.data;
    assert.ok(accessToken);

    // Authenticated /me
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    assert.equal(meRes.status, 200);

    // Profile sync, optimistic concurrency conflict check, fetch, delete
    const syncRes = await fetch(`${baseUrl}/api/profile/sync`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        encryptedData: "ciphertext-blob-v1",
        version: 1,
        baseVersion: 0,
        dataHash: "abc123",
      }),
    });
    assert.equal(syncRes.status, 200);
    assert.equal((await syncRes.json()).data.version, 1);

    // Device A saves version 2 with baseVersion=1
    const deviceASync = await fetch(`${baseUrl}/api/profile/sync`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        encryptedData: "ciphertext-deviceA-v2",
        version: 2,
        baseVersion: 1,
        dataHash: "def456",
      }),
    });
    assert.equal(deviceASync.status, 200);
    assert.equal((await deviceASync.json()).data.version, 2);

    // Device B attempts stale save with baseVersion=1 -> MUST reject with 409 Conflict!
    const deviceBStaleSync = await fetch(`${baseUrl}/api/profile/sync`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        encryptedData: "ciphertext-deviceB-stale",
        version: 2,
        baseVersion: 1,
        dataHash: "stale789",
      }),
    });
    assert.equal(deviceBStaleSync.status, 409);

    // Server still preserves Device A's v2 data
    const fetchRes = await fetch(`${baseUrl}/api/profile/fetch`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    assert.equal(fetchRes.status, 200);
    assert.equal((await fetchRes.json()).data.encryptedData, "ciphertext-deviceA-v2");

    // Delete profile
    const delRes = await fetch(`${baseUrl}/api/profile`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    assert.equal(delRes.status, 200);

    const fetchAfterDel = await fetch(`${baseUrl}/api/profile/fetch`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    assert.equal(fetchAfterDel.status, 404);

    // AI classify maps to FIELD_DICTIONARY keys and refuses sensitive fields
    const aiEmail = await fetch(`${baseUrl}/api/ai/classify-field`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ label: "Email Address", type: "email" }),
    });
    assert.equal(aiEmail.status, 200);
    assert.equal((await aiEmail.json()).data.suggestion, "primaryEmail");

    const aiSensitive = await fetch(`${baseUrl}/api/ai/classify-field`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ label: "Card CVV", type: "text", autocomplete: "cc-csc" }),
    });
    assert.equal(aiSensitive.status, 200);
    assert.equal((await aiSensitive.json()).data.suggestion, "unknown");

    // Forgot password -> validate token -> reset password -> single-use + refresh invalidation
    const forgotRes = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    assert.equal(forgotRes.status, 200);
    assert.equal(sentEmails.length, 2);
    const resetToken = sentEmails[1].text.match(/\/reset-password\?token=([a-f0-9]+)/)[1];

    const valTokenRes = await fetch(
      `${baseUrl}/api/auth/reset-password/validate?token=${encodeURIComponent(resetToken)}`
    );
    assert.equal(valTokenRes.status, 200);

    const resetRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: resetToken, password: newPassword }),
    });
    assert.equal(resetRes.status, 200);

    // Old refresh token invalidated
    const oldRefreshRes = await fetch(`${baseUrl}/api/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken }),
    });
    assert.equal(oldRefreshRes.status, 401);

    // Login with new password succeeds
    const newLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: newPassword }),
    });
    assert.equal(newLoginRes.status, 200);
    const loginData = (await newLoginRes.json()).data;

    // Change password while authenticated: rejects wrong currentPassword, succeeds with valid currentPassword
    const wrongCurrentRes = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${loginData.accessToken}`,
      },
      body: JSON.stringify({ currentPassword: "WrongPassword1!", newPassword: "ThirdPassword3!" }),
    });
    assert.equal(wrongCurrentRes.status, 401);

    const changePwRes = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${loginData.accessToken}`,
      },
      body: JSON.stringify({ currentPassword: newPassword, newPassword: "ThirdPassword3!" }),
    });
    assert.equal(changePwRes.status, 200);
    const changedData = (await changePwRes.json()).data;
    assert.ok(changedData.accessToken);
    assert.ok(changedData.refreshToken);

    // Previous refresh token is invalidated after change-password
    const staleRefreshAfterChange = await fetch(`${baseUrl}/api/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: loginData.refreshToken }),
    });
    assert.equal(staleRefreshAfterChange.status, 401);

    // Login with updated password succeeds
    const thirdLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "ThirdPassword3!" }),
    });
    assert.equal(thirdLoginRes.status, 200);
  });
});
