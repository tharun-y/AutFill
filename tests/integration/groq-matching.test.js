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

const SAMPLE_SCHEMA = [
  { path: "basic.firstName", key: "firstName", category: "basic", valueType: "text", hasValue: true },
  { path: "basic.lastName", key: "lastName", category: "basic", valueType: "text", hasValue: true },
  { path: "basic.dateOfBirth", key: "dateOfBirth", category: "basic", valueType: "date", hasValue: true },
  { path: "derived.age", key: "age", category: "derived", valueType: "number", hasValue: true },
  { path: "contact.primaryEmail", key: "primaryEmail", category: "contact", valueType: "email", hasValue: true },
  { path: "contact.primaryPhone", key: "primaryPhone", category: "contact", valueType: "phone", hasValue: true },
  { path: "address.shippingAddress", key: "shippingAddress", category: "address", valueType: "text", hasValue: true },
  { path: "education.degree", key: "degree", category: "education", valueType: "text", hasValue: true },
  { path: "professional.currentCtc", key: "currentCtc", category: "professional", valueType: "number", hasValue: true },
  { path: "custom.employeeCode", key: "employeeCode", category: "custom", valueType: "text", hasValue: true },
];

describe("Single-Request Groq AI Matching & Validation", () => {
  afterEach(() => {
    setGroqCallerForTesting(null);
  });

  it("sends ALL fields and dynamic profileSchema in ONE Groq request, supports concatenate, and validates strict JSON", async () => {
    const prevKey = process.env.GROQ_API_KEY;
    process.env.GROQ_API_KEY = "gsk_test_backend_only";

    let callCount = 0;
    let capturedPayload = null;
    setGroqCallerForTesting(async (_apiKey, payload) => {
      callCount++;
      capturedPayload = payload;
      return JSON.stringify({
        mappings: [
          {
            websiteFieldId: "name_0",
            profileFields: ["basic.firstName", "basic.lastName"],
            operation: "concatenate",
            separator: " ",
            confidence: 0.97,
            reason: "Combine firstName and lastName for full legal name.",
            status: "matched",
          },
          {
            websiteFieldId: "age_1",
            profileFields: ["basic.dateOfBirth"],
            operation: "age_from_dob",
            confidence: 0.96,
            reason: "Calculate age from DOB.",
            status: "matched",
          },
          {
            // Prompt injection / disallowed operation & incompatible type -> rejected cleanly
            websiteFieldId: "email_2",
            profileFields: ["address.shippingAddress"],
            operation: "eval_arbitrary_code",
            confidence: 0.99,
            reason: "Bad mapping",
            status: "matched",
          },
          {
            // Invented profile key -> rejected cleanly
            websiteFieldId: "custom_3",
            profileFields: ["inventedKey"],
            operation: "direct",
            confidence: 0.9,
            reason: "Hallucinated key",
            status: "matched",
          },
          {
            // Dynamic custom schema key supported without hardcoding!
            websiteFieldId: "emp_4",
            profileFields: ["custom.employeeCode"],
            operation: "direct",
            confidence: 0.95,
            reason: "Matches dynamic custom schema entry.",
            status: "matched",
          },
        ],
      });
    });

    const req = {
      body: {
        fields: [
          { websiteFieldId: "name_0", label: "Full legal name", type: "text" },
          { websiteFieldId: "age_1", label: "How old are you?", type: "number" },
          { websiteFieldId: "email_2", label: "Contact email", type: "email" },
          { websiteFieldId: "custom_3", label: "Favorite song", type: "text" },
          { websiteFieldId: "emp_4", label: "Employee Code", type: "text" },
        ],
        profileSchema: SAMPLE_SCHEMA,
        formContext: { pageTitle: "Application", pageUrl: "https://example.com/apply" },
      },
    };
    const res = mockRes();
    await matchFieldsBatch(req, res);

    if (prevKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevKey;

    assert.equal(callCount, 1);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.source, "groq");
    assert.equal(res.body.data.groqRequests, 1);
    assert.equal(capturedPayload.model, DEFAULT_GROQ_MODEL);

    const byId = new Map(res.body.data.mappings.map((m) => [m.websiteFieldId, m]));
    assert.deepEqual(byId.get("name_0").profileFields, ["basic.firstName", "basic.lastName"]);
    assert.equal(byId.get("name_0").operation, "concatenate");
    assert.equal(byId.get("age_1").operation, "age_from_dob");
    assert.deepEqual(byId.get("email_2").profileFields, []);
    assert.equal(byId.get("email_2").status, "unmatched");
    assert.deepEqual(byId.get("custom_3").profileFields, []);
    assert.deepEqual(byId.get("emp_4").profileFields, ["custom.employeeCode"]);
  });

  it("reports explicit limit errors when request exceeds single-request limit without batching", async () => {
    const prevKey = process.env.GROQ_API_KEY;
    process.env.GROQ_API_KEY = "gsk_test_backend_only";

    let callCount = 0;
    setGroqCallerForTesting(async () => {
      callCount++;
      return JSON.stringify({ mappings: [] });
    });

    const tooManyFields = Array.from({ length: 160 }, (_, i) => ({
      websiteFieldId: `f_${i}`,
      label: `Field ${i}`,
      type: "text",
    }));

    const res = mockRes();
    await matchFieldsBatch({ body: { fields: tooManyFields, profileSchema: SAMPLE_SCHEMA } }, res);

    if (prevKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevKey;

    assert.equal(callCount, 0);
    assert.equal(res.statusCode, 413);
    assert.match(res.body.message, /exceeds the single-request limit/i);
  });

  it("handles Groq timeout or malformed JSON cleanly with an explicit error", async () => {
    const prevKey = process.env.GROQ_API_KEY;
    process.env.GROQ_API_KEY = "gsk_test_backend_only";

    setGroqCallerForTesting(async () => "not valid json");
    const resMalformed = mockRes();
    await matchFieldsBatch(
      { body: { fields: [{ websiteFieldId: "f0", label: "Name", type: "text" }], profileSchema: SAMPLE_SCHEMA } },
      resMalformed
    );
    assert.equal(resMalformed.statusCode, 502);

    setGroqCallerForTesting(async () => {
      throw new Error("Groq API request timed out");
    });
    const resTimeout = mockRes();
    await matchFieldsBatch(
      { body: { fields: [{ websiteFieldId: "f0", label: "Name", type: "text" }], profileSchema: SAMPLE_SCHEMA } },
      resTimeout
    );

    if (prevKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevKey;

    assert.equal(resTimeout.statusCode, 503);
    assert.match(resTimeout.body.message, /timed out/i);
  });

  it("validates optionAliases strictly against actual dropdown options and requires auth", async () => {
    const reqAuth = { headers: {} };
    const resAuth = mockRes();
    let nextCalled = false;
    verifyToken(reqAuth, resAuth, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(resAuth.statusCode, 401);

    const prevKey = process.env.GROQ_API_KEY;
    process.env.GROQ_API_KEY = "gsk_test_backend_only";

    setGroqCallerForTesting(async () =>
      JSON.stringify({
        mappings: [
          {
            websiteFieldId: "deg_1",
            profileFields: ["education.degree"],
            operation: "direct",
            confidence: 0.96,
            reason: "Education qualification",
            status: "matched",
            optionAliases: {
              "b.tech": "UG (4-Year Degree)",
              hallucinated: "Non-Existent Option",
            },
          },
        ],
      })
    );

    const res = mockRes();
    await matchFieldsBatch(
      {
        body: {
          fields: [
            {
              websiteFieldId: "deg_1",
              label: "Education Level",
              controlType: "select-one",
              options: [{ label: "UG (4-Year Degree)", value: "ug4" }],
            },
          ],
          profileSchema: SAMPLE_SCHEMA,
        },
      },
      res
    );

    if (prevKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevKey;

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.data.mappings[0].optionAliases, { "b.tech": "UG (4-Year Degree)" });
  });
});
