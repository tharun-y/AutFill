import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  matchSingleField,
  matchFields,
  resolveProfileValue,
  categorizeConfidence,
  CONFIDENCE,
} from "../../src/core/matcher/engine.js";
import { createEmptyProfile } from "../../src/shared/schemas/profile.schema.js";

describe("Field Matching Engine", () => {
  it("maps 'Given Name' with autocomplete='given-name' to firstName with high confidence", () => {
    const result = matchSingleField({
      label: "Given Name",
      placeholder: "Enter your given name",
      name: "candidate_first_name",
      id: "candidate_first_name",
      type: "text",
      autocomplete: "given-name",
    });
    assert.equal(result.profileKey, "firstName");
    assert.equal(result.confidence, CONFIDENCE.HIGH);
    assert.ok(result.score >= 0.9);
  });

  it("does NOT map Father's Name to firstName", () => {
    const result = matchSingleField({
      label: "Father's Name",
      placeholder: "Father's full name",
      name: "father_name",
      id: "father_name",
      type: "text",
      autocomplete: "",
    });
    assert.equal(result.profileKey, "fatherName");
    assert.notEqual(result.profileKey, "firstName");
  });

  it("does NOT map Alternate Phone to primaryPhone", () => {
    const result = matchSingleField({
      label: "Alternate Phone",
      placeholder: "Emergency contact number",
      name: "alternate_phone",
      id: "alt_phone",
      type: "tel",
      autocomplete: "",
    });
    assert.equal(result.profileKey, "alternatePhone");
    assert.notEqual(result.profileKey, "primaryPhone");
  });

  it("skips password, OTP, CAPTCHA, CVV, file, and sensitive autocomplete fields", () => {
    const sensitiveFields = [
      { label: "Password", type: "password", name: "password", id: "pw", placeholder: "" },
      { label: "Enter OTP", type: "text", name: "otp", id: "otp", placeholder: "6-digit OTP" },
      { label: "Verification Code", type: "text", name: "code", id: "code", placeholder: "", autocomplete: "one-time-code" },
      { label: "CAPTCHA", type: "text", name: "captcha", id: "captcha", placeholder: "Verify" },
      { label: "CVV", type: "text", name: "cvv", id: "cvv", placeholder: "123" },
      { label: "Security Code", type: "text", name: "sec", id: "sec", placeholder: "", autocomplete: "cc-csc" },
      { label: "Resume", type: "file", name: "resume", id: "resume", placeholder: "" },
    ];
    for (const f of sensitiveFields) {
      const res = matchSingleField(f);
      assert.equal(res.profileKey, null, `Expected ${f.label} to be skipped`);
      assert.equal(res.score, 0);
    }
  });

  it("matches all 7 fields of the baseline test form against a populated profile", () => {
    const profile = createEmptyProfile();
    profile.basic.firstName = "Aarav";
    profile.basic.lastName = "Sharma";
    profile.basic.dateOfBirth = "1999-05-14";
    profile.contact.primaryEmail = "aarav@example.com";
    profile.contact.primaryPhone = "+919876543210";
    profile.address.addressLine1 = "42 MG Road";
    profile.address.country = "India";

    const detected = [
      { index: 0, label: "First Name", name: "firstName", id: "firstName", placeholder: "Enter first name", type: "text", autocomplete: "" },
      { index: 1, label: "Last Name", name: "lastName", id: "lastName", placeholder: "Enter last name", type: "text", autocomplete: "" },
      { index: 2, label: "Email Address", name: "email", id: "email", placeholder: "Enter email", type: "email", autocomplete: "" },
      { index: 3, label: "Phone Number", name: "phone", id: "phone", placeholder: "Enter phone number", type: "tel", autocomplete: "" },
      { index: 4, label: "Date of Birth", name: "dob", id: "dob", placeholder: "", type: "date", autocomplete: "" },
      { index: 5, label: "Residential Address", name: "address", id: "address", placeholder: "Enter your address", type: "textarea", autocomplete: "" },
      { index: 6, label: "Country", name: "country", id: "country", placeholder: "", type: "select-one", autocomplete: "" },
    ];

    const matched = matchFields(detected, profile);
    assert.equal(matched[0].match.profileKey, "firstName");
    assert.equal(matched[0].match.value, "Aarav");
    assert.equal(matched[1].match.profileKey, "lastName");
    assert.equal(matched[1].match.value, "Sharma");
    assert.equal(matched[2].match.profileKey, "primaryEmail");
    assert.equal(matched[2].match.value, "aarav@example.com");
    assert.equal(matched[3].match.profileKey, "primaryPhone");
    assert.equal(matched[3].match.value, "+919876543210");
    assert.equal(matched[4].match.profileKey, "dateOfBirth");
    assert.equal(matched[4].match.value, "1999-05-14");
    assert.equal(matched[5].match.profileKey, "addressLine1");
    assert.equal(matched[5].match.value, "42 MG Road");
    assert.equal(matched[6].match.profileKey, "country");
    assert.equal(matched[6].match.value, "India");
  });

  it("resolves latest education record and categorizes confidence", () => {
    const profile = createEmptyProfile();
    profile.education.push({ institution: "Old School", degree: "High School", graduationYear: "2018" });
    profile.education.push({ institution: "IIT Bombay", degree: "B.Tech", graduationYear: "2022" });

    assert.equal(resolveProfileValue(profile, "institution"), "IIT Bombay");
    assert.equal(resolveProfileValue(profile, "degree"), "B.Tech");
    assert.equal(categorizeConfidence(0.95), CONFIDENCE.HIGH);
    assert.equal(categorizeConfidence(0.75), CONFIDENCE.MEDIUM);
    assert.equal(categorizeConfidence(0.45), CONFIDENCE.LOW);
  });
});
