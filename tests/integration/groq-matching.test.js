import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key-256-bit-minimum-length";
process.env.REFRESH_TOKEN_SECRET =
  process.env.REFRESH_TOKEN_SECRET || "test-refresh-secret-key-256-bit-min";
process.env.MONGODB_URI = process.env.MONGODB_URI || "mongodb://localhost:27017/autfill_test";

const {
  matchFieldsBatch,
  setGroqCallerForTesting,
  DEFAULT_GROQ_MODEL,
} = require("../../backend/src/controllers/ai.controller.js");
const { verifyToken } = require("../../backend/src/middleware/auth.js");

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

describe("Groq Contextual Batch Matching & Security", () => {
  afterEach(() => {
    setGroqCallerForTesting(null);
  });

  it("uses openai/gpt-oss-120b by default, batches ambiguous fields, and validates strict JSON schema", async () => {
    const prevKey = process.env.GROQ_API_KEY;
    process.env.GROQ_API_KEY = "gsk_test_backend_only";

    let capturedPayload = null;
    setGroqCallerForTesting(async (_apiKey, payload) => {
      capturedPayload = payload;
      return JSON.stringify({
        mappings: [
          {
            websiteFieldId: "addr_1",
            profileField: "shippingAddress",
            fieldType: "address",
            confidence: 0.96,
            reason: "Field belongs to the Shipping Information section.",
            status: "matched",
          },
          {
            // Prompt injection / invented field attempt -> MUST be sanitized to null!
            websiteFieldId: "phone_1",
            profileField: "shippingAddress", // incompatible type for tel!
            fieldType: "address",
            confidence: 0.99,
            reason: "Forced wrong mapping",
            status: "matched",
          },
          {
            websiteFieldId: "extra_1",
            profileField: "inventedNonExistentField",
            fieldType: "text",
            confidence: 0.9,
            reason: "Invented field",
            status: "matched",
          },
        ],
      });
    });

    const req = {
      body: {
        fields: [
          {
            websiteFieldId: "addr_1",
            label: "Address",
            type: "textarea",
            sectionTitle: "Shipping Information",
            nearbyHeading: "Where should we deliver your order?",
          },
          {
            websiteFieldId: "phone_1",
            label: "Contact Number",
            type: "tel",
            autocomplete: "tel",
          },
          {
            websiteFieldId: "extra_1",
            label: "Favorite Color",
            type: "text",
          },
        ],
        formContext: {
          pageTitle: "Checkout",
          matchedSiblings: [{ label: "Primary Email", profileField: "primaryEmail" }],
        },
        profileFields: [
          { key: "shippingAddress", type: "address", hasValue: true },
          { key: "primaryPhone", type: "phone", hasValue: true },
        ],
      },
    };
    const res = mockRes();

    await matchFieldsBatch(req, res);

    if (prevKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevKey;

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.source, "groq");
    assert.equal(capturedPayload.model, DEFAULT_GROQ_MODEL);
    assert.equal(DEFAULT_GROQ_MODEL, "openai/gpt-oss-120b");

    const mappings = res.body.data.mappings;
    const addr = mappings.find((m) => m.websiteFieldId === "addr_1");
    assert.equal(addr.profileField, "shippingAddress");
    assert.equal(addr.status, "matched");

    // Hard backend validation rejected incompatible phone -> address mapping
    const phone = mappings.find((m) => m.websiteFieldId === "phone_1");
    assert.equal(phone.profileField, null);
    assert.equal(phone.status, "unmatched");

    // Invented profile fields rejected
    const extra = mappings.find((m) => m.websiteFieldId === "extra_1");
    assert.equal(extra.profileField, null);
    assert.equal(extra.status, "unmatched");
  });

  it("falls back gracefully to local contextual heuristics when Groq errors or times out", async () => {
    const prevKey = process.env.GROQ_API_KEY;
    process.env.GROQ_API_KEY = "gsk_test_backend_only";

    setGroqCallerForTesting(async () => {
      throw new Error("Groq API request timed out");
    });

    const req = {
      body: {
        fields: [
          {
            websiteFieldId: "addr_ship",
            label: "Address",
            type: "text",
            sectionTitle: "Delivery Details",
          },
        ],
      },
    };
    const res = mockRes();

    await matchFieldsBatch(req, res);

    if (prevKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevKey;

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.source, "heuristic-fallback");
    assert.equal(res.body.data.mappings[0].profileField, "shippingAddress");
  });

  it("requires authentication on AI routes", () => {
    const req = { headers: {} };
    const res = mockRes();
    let nextCalled = false;
    verifyToken(req, res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 401);
  });

  it("validates optionAliases against actual options and rejects non-numeric fields mapped to age", async () => {
    const prevKey = process.env.GROQ_API_KEY;
    process.env.GROQ_API_KEY = "gsk_test_backend_only";

    setGroqCallerForTesting(async () =>
      JSON.stringify({
        mappings: [
          {
            websiteFieldId: "deg_1",
            profileField: "degree",
            fieldType: "enum",
            confidence: 0.96,
            reason: "Education qualification dropdown",
            status: "matched",
            optionAliases: {
              "b.tech": "UG (4-Year Degree)",
              "hallucinated": "Non-Existent Option",
            },
          },
          {
            websiteFieldId: "age_1",
            profileField: "fullName", // incompatible with Age!
            fieldType: "name",
            confidence: 0.95,
            reason: "Bad AI guess",
            status: "matched",
          },
        ],
      })
    );

    const req = {
      body: {
        fields: [
          {
            websiteFieldId: "deg_1",
            label: "Education Level",
            controlType: "select-one",
            options: [{ label: "UG (4-Year Degree)", value: "ug4" }],
          },
          {
            websiteFieldId: "age_1",
            label: "What is your age?",
            type: "text",
          },
        ],
      },
    };
    const res = mockRes();
    await matchFieldsBatch(req, res);

    if (prevKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevKey;

    assert.equal(res.statusCode, 200);
    const deg = res.body.data.mappings.find((m) => m.websiteFieldId === "deg_1");
    assert.deepEqual(deg.optionAliases, { "b.tech": "UG (4-Year Degree)" });

    const age = res.body.data.mappings.find((m) => m.websiteFieldId === "age_1");
    assert.equal(age.profileField, null);
    assert.equal(age.status, "unmatched");
  });
});
