import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  matchSingleField,
  matchFields,
  applyValidatedAiMapping,
  categorizeConfidence,
  calculateAgeFromDob,
  resolveProfileValue,
  CONFIDENCE,
  DEFAULT_CONFIDENCE_THRESHOLDS,
} from "../../src/core/matcher/engine.js";
import { isConsentField } from "../../src/core/matcher/compatibility.js";

const SAMPLE_PROFILE = {
  email: "user@example.com",
  phone: "9876543210",
  permanentAddress: "Address A, Bangalore",
  shippingAddress: "Address B, Mumbai",
  billingAddress: "Address C, Delhi",
  postalCode: "560001",
};

describe("Field Matching, Data-Type Compatibility & Confidence Scoring", () => {
  it("maps exact and known alias fields with Strong confidence (95–100%)", () => {
    const email1 = matchSingleField({ label: "Primary Email", type: "text", name: "field_1" });
    assert.equal(email1.profileKey, "primaryEmail");
    assert.ok(email1.score >= 0.95, `Expected >=0.95, got ${email1.score}`);
    assert.equal(email1.confidence, CONFIDENCE.HIGH);

    const email2 = matchSingleField({ label: "E-mail Address", type: "email", name: "user_mail" });
    assert.equal(email2.profileKey, "primaryEmail");
    assert.ok(email2.score >= 0.95, `Expected >=0.95, got ${email2.score}`);

    const phone = matchSingleField({ label: "Mobile Number", type: "tel", name: "mob" });
    assert.equal(phone.profileKey, "primaryPhone");
    assert.ok(phone.score >= 0.95, `Expected >=0.95, got ${phone.score}`);
  });

  it("distinguishes Residential, Delivery, and Billing addresses accurately", () => {
    const resAddr = matchSingleField({ label: "Residential Address", type: "textarea", name: "res_addr" });
    assert.equal(resAddr.profileKey, "permanentAddress");
    assert.ok(resAddr.score >= 0.95);

    const delAddr = matchSingleField({ label: "Delivery Address", type: "textarea", name: "ship_addr" });
    assert.equal(delAddr.profileKey, "shippingAddress");
    assert.ok(delAddr.score >= 0.95);

    const billAddr = matchSingleField({ label: "Billing Information", type: "textarea", name: "bill_info" });
    assert.equal(billAddr.profileKey, "billingAddress");
    assert.ok(billAddr.score >= 0.95);
  });

  it("rejects incompatible cross-type mappings (Address!=Phone, Phone!=PIN, Email!=Tel)", () => {
    // Address must NOT match Phone Number
    const phoneField = matchSingleField({ label: "Phone Number", type: "text", name: "phone_no" });
    assert.notEqual(phoneField.profileKey, "permanentAddress");
    assert.notEqual(phoneField.profileKey, "addressLine1");
    assert.equal(phoneField.profileKey, "primaryPhone");

    // Phone must NOT match PIN Code
    const pinField = matchSingleField({ label: "PIN Code", type: "text", name: "pincode" });
    assert.notEqual(pinField.profileKey, "primaryPhone");
    assert.equal(pinField.profileKey, "postalCode");

    // Email must NOT match Telephone
    const telField = matchSingleField({ label: "Telephone", type: "tel", name: "tel_1" });
    assert.notEqual(telField.profileKey, "primaryEmail");
    assert.equal(telField.profileKey, "primaryPhone");

    // House Number must NOT become phone or postalCode
    const houseNo = matchSingleField({ label: "House Number", type: "text", name: "house_no" });
    assert.notEqual(houseNo.profileKey, "primaryPhone");
    assert.notEqual(houseNo.profileKey, "postalCode");
  });

  it("flags generic ambiguous 'Address' for contextual resolution or confirmation", () => {
    const ambiguousAddr = matchSingleField(
      { label: "Address", type: "text", name: "addr" },
      { profile: SAMPLE_PROFILE }
    );
    assert.equal(ambiguousAddr.ambiguous, true);
    assert.equal(ambiguousAddr.requiresConfirmation, true);
    assert.ok(ambiguousAddr.score < DEFAULT_CONFIDENCE_THRESHOLDS.STRONG);
  });

  it("enforces configurable 95% / 75% confidence thresholds", () => {
    assert.equal(categorizeConfidence(0.95), CONFIDENCE.HIGH);
    assert.equal(categorizeConfidence(0.94), CONFIDENCE.MEDIUM);
    assert.equal(categorizeConfidence(0.75), CONFIDENCE.MEDIUM);
    assert.equal(categorizeConfidence(0.74), CONFIDENCE.LOW);
  });

  it("never lets Groq override hard data-type validation rules", () => {
    const phoneSiteField = {
      index: 0,
      websiteFieldId: "phone_1",
      label: "Phone Number",
      type: "tel",
      match: { profileKey: "primaryPhone", value: "9876543210", score: 97, confidence: "high" },
    };

    const badAi = applyValidatedAiMapping(
      phoneSiteField,
      { profileField: "shippingAddress", confidence: 0.99, reason: "bad suggestion", status: "matched" },
      SAMPLE_PROFILE
    );
    assert.equal(badAi.match.profileKey, "primaryPhone");
  });

  it("blocks consent/terms checkboxes from automatic selection", () => {
    const consentField = {
      label: "I agree to the Terms and Conditions and Privacy Policy",
      type: "checkbox",
      controlType: "checkbox",
      name: "accept_terms",
    };
    assert.equal(isConsentField(consentField), true);
    const matched = matchFields([consentField], SAMPLE_PROFILE);
    assert.equal(matched[0].match.profileKey, null);
    assert.equal(matched[0].match.isConsent, true);
  });

  it("derives accurate integer Age from dateOfBirth and matches Google Forms question labels cleanly", () => {
    // 2005-11-21 on 2026-12-01 -> 21; before birthday (2026-11-20) -> 20
    assert.equal(calculateAgeFromDob("2005-11-21", new Date(2026, 11, 1)), "21");
    assert.equal(calculateAgeFromDob("2005-11-21", new Date(2026, 10, 20)), "20");
    assert.equal(calculateAgeFromDob("21/11/2005", new Date(2026, 11, 1)), "21");

    const nestedProfile = {
      basic: {
        fullName: "Yarrgaunta Tharun Kumar Reddy",
        dateOfBirth: "2005-11-21",
      },
      contact: {
        primaryEmail: "tharun@example.com",
        primaryPhone: "9876543210",
      },
    };

    const gFormFields = [
      { index: 0, label: "What is your full name? *", type: "text" },
      { index: 1, label: "What is your age? *", type: "text" },
      { index: 2, label: "What is your Email Address? *", type: "text" },
      { index: 3, label: "What is your Phone Number? *", type: "text" },
    ];

    const matched = matchFields(gFormFields, nestedProfile);
    assert.equal(matched[0].match.profileKey, "fullName");
    assert.ok(matched[0].match.score >= 95);

    assert.equal(matched[1].match.profileKey, "age");
    assert.ok(matched[1].match.score >= 95);
    assert.equal(matched[1].match.value, resolveProfileValue(nestedProfile, "age"));
    assert.notEqual(matched[1].match.profileKey, "fullName");

    assert.equal(matched[2].match.profileKey, "primaryEmail");
    assert.equal(matched[3].match.profileKey, "primaryPhone");
  });
});
