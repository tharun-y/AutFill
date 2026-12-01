import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

// Provide minimal env vars so backend modules load cleanly in unit/integration tests
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key-256-bit-minimum-length";
process.env.REFRESH_TOKEN_SECRET = process.env.REFRESH_TOKEN_SECRET || "test-refresh-secret-key-256-bit-min";
process.env.MONGODB_URI = process.env.MONGODB_URI || "mongodb://localhost:27017/autfill_test";

const { verifyToken } = require("../../backend/src/middleware/auth.js");
const { validate } = require("../../backend/src/middleware/validate.js");
const { validateEnv } = require("../../backend/src/config/env.js");
const { loginValidator, registerValidator } = require("../../backend/src/validators/auth.validators.js");
const {
  hashRefreshToken,
  verifyRefreshToken,
  decodeRefreshToken,
} = require("../../backend/src/services/auth.service.js");
const { classifyField } = require("../../backend/src/controllers/ai.controller.js");
const jwt = require("../../backend/node_modules/jsonwebtoken");

function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (payload) => {
    res.body = payload;
    return res;
  };
  return res;
}

describe("Backend Security & AI Fallback", () => {
  it("rejects requests without Authorization Bearer token", () => {
    const req = { headers: {} };
    const res = mockRes();
    let nextCalled = false;

    verifyToken(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 401);
    assert.equal(res.body.success, false);
  });

  it("accepts valid JWT Bearer token and attaches req.user", () => {
    const token = jwt.sign({ sub: "user123", email: "test@example.com" }, process.env.JWT_SECRET, {
      expiresIn: "15m",
    });
    const req = { headers: { authorization: `Bearer ${token}` } };
    const res = mockRes();
    let nextCalled = false;

    verifyToken(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, true);
    assert.equal(req.user.id, "user123");
    assert.equal(req.user.email, "test@example.com");
  });

  it("hashes and verifies refresh tokens without storing plaintext", async () => {
    const raw = "sample-refresh-token-string";
    const hashed = await hashRefreshToken(raw);
    assert.notEqual(hashed, raw);
    assert.equal(await verifyRefreshToken(raw, hashed), true);
    assert.equal(await verifyRefreshToken("wrong-token", hashed), false);
  });

  it("AI field classifier uses local heuristic fallback when GROQ_API_KEY is unset", async () => {
    const prevKey = process.env.GROQ_API_KEY;
    delete process.env.GROQ_API_KEY;

    const req = {
      body: {
        label: "Given Name",
        placeholder: "Enter your first name",
        name: "fname",
        type: "text",
      },
    };
    const res = mockRes();

    await classifyField(req, res);

    if (prevKey) process.env.GROQ_API_KEY = prevKey;

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.suggestion, "firstName");
    assert.equal(res.body.data.source, "heuristic");
  });

  it("validate middleware surfaces specific validation error messages instead of generic 'Validation failed'", async () => {
    const req = { body: { email: "bad-email", password: "" } };
    const res = mockRes();
    for (const mw of loginValidator) {
      await mw.run(req);
    }
    let nextCalled = false;
    validate(req, res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 422);
    assert.ok(res.body.message.includes("valid email"));
    assert.ok(res.body.message.includes("Password is required"));
  });

  it("registerValidator accepts valid email with dots and strong password", async () => {
    const req = { body: { email: " john.doe@gmail.com ", password: "StrongPassword1!" } };
    const res = mockRes();
    for (const mw of registerValidator) {
      await mw.run(req);
    }
    let nextCalled = false;
    validate(req, res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
    assert.equal(req.body.email, "john.doe@gmail.com");
  });

  it("rejects refresh tokens on verifyToken and access tokens on decodeRefreshToken", () => {
    const refreshAsAccess = jwt.sign(
      { sub: "user123", tokenType: "refresh" },
      process.env.JWT_SECRET,
      { algorithm: "HS256", expiresIn: "15m" }
    );
    const req = { headers: { authorization: `Bearer ${refreshAsAccess}` } };
    const res = mockRes();
    let nextCalled = false;
    verifyToken(req, res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 401);

    const accessAsRefresh = jwt.sign(
      { sub: "user123", tokenType: "access" },
      process.env.REFRESH_TOKEN_SECRET,
      { algorithm: "HS256", expiresIn: "15m" }
    );
    assert.equal(decodeRefreshToken(accessAsRefresh), null);
  });

  it("validateEnv rejects weak or identical secrets in production", () => {
    const prevEnv = process.env.NODE_ENV;
    const prevJwt = process.env.JWT_SECRET;
    const prevRef = process.env.REFRESH_TOKEN_SECRET;
    try {
      process.env.NODE_ENV = "production";
      process.env.JWT_SECRET = "short";
      process.env.REFRESH_TOKEN_SECRET = "also-short";
      assert.throws(() => validateEnv(), /strong secrets/);

      process.env.JWT_SECRET = "a".repeat(32);
      process.env.REFRESH_TOKEN_SECRET = "a".repeat(32);
      assert.throws(() => validateEnv(), /distinct/);
    } finally {
      process.env.NODE_ENV = prevEnv;
      process.env.JWT_SECRET = prevJwt;
      process.env.REFRESH_TOKEN_SECRET = prevRef;
    }
  });
});
