/**
 * AutFill Field Matching Engine
 * Maps detected DOM fields to profile field keys with configurable confidence scoring,
 * data-type compatibility enforcement, ambiguity detection, and multi-schema profile resolution.
 */

import { FIELD_DICTIONARY } from "../mapping/fieldDictionary.js";
import { isConsentField, checkDataTypeCompatibility } from "./compatibility.js";
import { computeMatchScore, normalize } from "./scorer.js";

export const CONFIDENCE = {
  HIGH: "high",     // >= STRONG threshold (95–100%: Strong suggested match)
  MEDIUM: "medium", // >= CONFIRMATION threshold (75–94%: Require user confirmation)
  LOW: "low",       // < CONFIRMATION threshold (< 75%: Manual mapping required)
};

export const DEFAULT_CONFIDENCE_THRESHOLDS = {
  STRONG: 0.95,
  CONFIRMATION: 0.75,
  AMBIGUITY_GAP: 0.08,
  MIN_MATCH: 0.45,
};

/**
 * Categorize a numeric score using configurable thresholds.
 * @param {number} score 0-1
 * @param {object} [thresholds]
 * @returns {'high'|'medium'|'low'}
 */
export function categorizeConfidence(score, thresholds = DEFAULT_CONFIDENCE_THRESHOLDS) {
  if (score >= thresholds.STRONG) return CONFIDENCE.HIGH;
  if (score >= thresholds.CONFIRMATION) return CONFIDENCE.MEDIUM;
  return CONFIDENCE.LOW;
}

const GENERIC_ADDRESS_LABELS = new Set([
  "address",
  "your address",
  "enter address",
  "street address",
  "mailing address",
  "full address",
]);

function hasSpecificAddressCue(detectedField) {
  const combined = normalize(
    [
      detectedField.label,
      detectedField.ariaLabel,
      detectedField.placeholder,
      detectedField.name,
      detectedField.id,
      detectedField.sectionTitle,
      detectedField.nearbyHeading,
      detectedField.surroundingText,
    ].join(" ")
  );
  return /\b(permanent|residential|home|shipping|delivery|ship to|billing|invoice|payment|line 1|line1|address1|address 1)\b/.test(
    combined
  );
}

/**
 * Find the best profile field match (and detect ambiguity) for a single detected field.
 *
 * @param {object} detectedField
 * @param {object} [options]
 * @param {object} [options.thresholds]
 * @param {object} [options.profile] - optional profile to detect multiple populated competing fields
 * @returns {{ profileKey: string|null, score: number, confidence: string, ambiguous: boolean, requiresConfirmation: boolean, candidates: Array, signals: object, status: string, isConsent: boolean }}
 */
export function matchSingleField(detectedField, options = {}) {
  const thresholds = { ...DEFAULT_CONFIDENCE_THRESHOLDS, ...(options.thresholds || {}) };

  // Skip consent/legal checkboxes from auto-matching/auto-accepting
  if (isConsentField(detectedField)) {
    return {
      profileKey: null,
      score: 0,
      confidence: CONFIDENCE.LOW,
      ambiguous: false,
      requiresConfirmation: true,
      candidates: [],
      signals: { consentBlocked: true },
      status: "consent_blocked",
      isConsent: true,
    };
  }

  // Skip fields we should never fill
  const skipTypes = ["password", "otp", "captcha", "submit", "button", "image", "reset", "hidden", "file"];
  const fieldType = normalize(detectedField.type || "");
  if (skipTypes.includes(fieldType)) {
    return {
      profileKey: null,
      score: 0,
      confidence: CONFIDENCE.LOW,
      ambiguous: false,
      requiresConfirmation: false,
      candidates: [],
      signals: {},
      status: "skipped",
      isConsent: false,
    };
  }

  const skipAutocomplete = [
    "current password",
    "new password",
    "one time code",
    "cc number",
    "cc exp",
    "cc csc",
  ];
  const fieldAutocomplete = normalize(detectedField.autocomplete || "");
  if (skipAutocomplete.includes(fieldAutocomplete)) {
    return {
      profileKey: null,
      score: 0,
      confidence: CONFIDENCE.LOW,
      ambiguous: false,
      requiresConfirmation: false,
      candidates: [],
      signals: {},
      status: "skipped",
      isConsent: false,
    };
  }

  // Skip payment-related and security fields
  const skipPatterns = [
    "cvv", "cvc", "card number", "credit card", "debit card",
    "otp", "one time", "captcha", "recaptcha", "hcaptcha",
    "turnstile", "password", "csrf", "verification code", "security code",
  ];
  const fieldLabel = normalize(detectedField.label || "");
  const fieldName = normalize(detectedField.name || "");
  const fieldPlaceholder = normalize(detectedField.placeholder || "");
  const combined = `${fieldLabel} ${fieldName} ${fieldPlaceholder}`;

  if (skipPatterns.some((p) => combined.includes(p)) || /\btoken\b/.test(combined)) {
    return {
      profileKey: null,
      score: 0,
      confidence: CONFIDENCE.LOW,
      ambiguous: false,
      requiresConfirmation: false,
      candidates: [],
      signals: {},
      status: "skipped",
      isConsent: false,
    };
  }

  const scoredCandidates = [];

  for (const [profileKey, fieldDef] of Object.entries(FIELD_DICTIONARY)) {
    const { score, signals } = computeMatchScore(detectedField, profileKey, fieldDef);
    if (score >= thresholds.MIN_MATCH) {
      scoredCandidates.push({ profileKey, score, signals });
    }
  }

  scoredCandidates.sort((a, b) => b.score - a.score);

  if (scoredCandidates.length === 0) {
    return {
      profileKey: null,
      score: 0,
      confidence: CONFIDENCE.LOW,
      ambiguous: true,
      requiresConfirmation: true,
      candidates: [],
      signals: {},
      status: "unmatched",
      isConsent: false,
    };
  }

  const best = scoredCandidates[0];
  const runnerUp = scoredCandidates[1] || null;

  let finalScore = best.score;
  let ambiguous = false;

  // Detect competing candidates close in score
  if (runnerUp && best.score - runnerUp.score < thresholds.AMBIGUITY_GAP && runnerUp.score >= 0.6) {
    ambiguous = true;
    finalScore = Math.min(finalScore, 0.82);
  }

  // Detect generic "Address" without context when profile has multiple distinct addresses
  if (
    GENERIC_ADDRESS_LABELS.has(fieldLabel) &&
    !hasSpecificAddressCue(detectedField)
  ) {
    const hasDistinctAddresses =
      options.profile &&
      [
        resolveProfileValue(options.profile, "permanentAddress"),
        resolveProfileValue(options.profile, "shippingAddress"),
        resolveProfileValue(options.profile, "billingAddress"),
      ].filter(Boolean).length >= 2;

    if (hasDistinctAddresses || best.profileKey === "addressLine1") {
      ambiguous = true;
      finalScore = Math.min(finalScore, 0.80);
    }
  }

  const confidence = categorizeConfidence(finalScore, thresholds);
  const requiresConfirmation = confidence !== CONFIDENCE.HIGH || ambiguous;

  return {
    profileKey: best.profileKey,
    score: finalScore,
    confidence,
    ambiguous,
    requiresConfirmation,
    candidates: scoredCandidates.slice(0, 3).map((c) => ({
      profileKey: c.profileKey,
      score: Math.round(c.score * 100),
    })),
    signals: best.signals,
    status: ambiguous ? "ambiguous" : "matched",
    isConsent: false,
  };
}

/**
 * Validate and apply a Groq contextual mapping over a locally inspected field,
 * enforcing hard data-type compatibility and dictionary constraints.
 *
 * @param {object} fieldWithLocalMatch
 * @param {object} aiMapping - { profileField, confidence, reason, status }
 * @param {object} profile
 * @param {object} [thresholds]
 */
export function applyValidatedAiMapping(
  fieldWithLocalMatch,
  aiMapping,
  profile,
  thresholds = DEFAULT_CONFIDENCE_THRESHOLDS
) {
  if (!aiMapping || !aiMapping.profileField || !FIELD_DICTIONARY[aiMapping.profileField]) {
    return fieldWithLocalMatch;
  }

  const fieldDef = FIELD_DICTIONARY[aiMapping.profileField];
  const compat = checkDataTypeCompatibility(
    fieldWithLocalMatch,
    aiMapping.profileField,
    fieldDef
  );

  // Hard validation rules CANNOT be overridden by Groq
  if (!compat.compatible) {
    return fieldWithLocalMatch;
  }

  const numericConfidence = Math.max(0, Math.min(1, Number(aiMapping.confidence) || 0));
  const value = resolveProfileValue(profile, aiMapping.profileField);
  const confidence = categorizeConfidence(numericConfidence, thresholds);

  return {
    ...fieldWithLocalMatch,
    match: {
      ...fieldWithLocalMatch.match,
      profileKey: aiMapping.profileField,
      value: value ?? "",
      score: Math.round(numericConfidence * 100),
      confidence,
      ambiguous: aiMapping.status === "ambiguous" || confidence !== CONFIDENCE.HIGH,
      requiresConfirmation: confidence !== CONFIDENCE.HIGH || aiMapping.status === "ambiguous",
      status: aiMapping.status || "matched",
      source: "groq",
      reason: aiMapping.reason || "",
      ...(aiMapping.optionAliases ? { optionAliases: aiMapping.optionAliases } : {}),
    },
  };
}

/**
 * Match all detected fields against the profile locally.
 *
 * @param {Array} detectedFields - from DOM inspector
 * @param {object} profile - decrypted profile object
 * @param {object} [thresholds]
 * @returns {Array} matches with suggested values, confidence, and ambiguity flags
 */
export function matchFields(detectedFields, profile, thresholds = DEFAULT_CONFIDENCE_THRESHOLDS) {
  const results = detectedFields.map((field) => {
    const match = matchSingleField(field, { thresholds, profile });
    const value = match.profileKey ? resolveProfileValue(profile, match.profileKey) : null;

    return {
      ...field,
      match: {
        profileKey: match.profileKey,
        value: value ?? "",
        score: Math.round(match.score * 100),
        confidence: match.confidence,
        ambiguous: match.ambiguous,
        requiresConfirmation: match.requiresConfirmation,
        candidates: match.candidates,
        signals: match.signals,
        status: match.status,
        isConsent: match.isConsent,
        source: "local",
      },
    };
  });

  const matchedCount = results.filter((r) => r.match.profileKey && r.match.value !== "").length;
  const ambiguousCount = results.filter((r) => r.match.ambiguous).length;
  console.log(
    `[matcher] Evaluated ${detectedFields.length} fields, matched=${matchedCount}, ambiguous=${ambiguousCount}`
  );
  return results;
}

/**
 * Calculate integer age from a date of birth string relative to referenceDate (defaults to today).
 * Supports YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY, and ISO strings.
 *
 * @param {string} dobString
 * @param {Date} [referenceDate]
 * @returns {string|null}
 */
export function calculateAgeFromDob(dobString, referenceDate = new Date()) {
  const raw = String(dobString || "").trim();
  if (!raw) return null;

  let year;
  let month; // 1-12
  let day;

  const isoMatch = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  const dmyMatch = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);

  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else if (dmyMatch) {
    const p1 = Number(dmyMatch[1]);
    const p2 = Number(dmyMatch[2]);
    year = Number(dmyMatch[3]);
    // If first part > 12 it is definitely DD/MM/YYYY; default DD/MM/YYYY for Indian/standard dates
    if (p2 > 12 && p1 <= 12) {
      month = p1;
      day = p2;
    } else {
      day = p1;
      month = p2;
    }
  } else {
    const parsed = new Date(raw);
    if (isNaN(parsed.getTime())) return null;
    year = parsed.getUTCFullYear();
    month = parsed.getUTCMonth() + 1;
    day = parsed.getUTCDate();
  }

  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;

  const refYear = referenceDate.getFullYear();
  const refMonth = referenceDate.getMonth() + 1;
  const refDay = referenceDate.getDate();

  let age = refYear - year;
  if (refMonth < month || (refMonth === month && refDay < day)) {
    age -= 1;
  }

  if (age < 0 || age > 130) return null;
  return String(age);
}

/**
 * Resolve a profile field key to its value from the profile object.
 * Handles both nested AutFill profile schema, flat key-value profiles, and derived fields (age, fullName).
 *
 * @param {object} profile
 * @param {string} profileKey
 * @returns {string|null}
 */
export function resolveProfileValue(profile, profileKey) {
  if (!profile || !profileKey) return null;

  if (profileKey === "age") {
    if (profile.age !== undefined && profile.age !== null && String(profile.age).trim() !== "") {
      return String(profile.age).trim();
    }
    if (profile.basic?.age !== undefined && profile.basic?.age !== null && String(profile.basic.age).trim() !== "") {
      return String(profile.basic.age).trim();
    }
    const dob = profile.basic?.dateOfBirth || profile.dateOfBirth;
    return calculateAgeFromDob(dob);
  }

  // Support flat test/custom profile shapes cleanly
  if (profileKey === "primaryEmail" && (profile.contact?.primaryEmail || profile.email)) {
    return profile.contact?.primaryEmail || profile.email;
  }
  if (profileKey === "primaryPhone" && (profile.contact?.primaryPhone || profile.phone)) {
    return profile.contact?.primaryPhone || profile.phone;
  }
  if (
    Object.prototype.hasOwnProperty.call(profile, profileKey) &&
    profile[profileKey] !== null &&
    profile[profileKey] !== undefined &&
    typeof profile[profileKey] !== "object"
  ) {
    return String(profile[profileKey]) || null;
  }

  if (profileKey === "fullName") {
    const direct = profile.basic?.fullName;
    if (direct) return direct;
    const merged = [profile.basic?.firstName, profile.basic?.middleName, profile.basic?.lastName]
      .map((s) => (s || "").trim())
      .filter(Boolean)
      .join(" ");
    return merged || null;
  }

  if (profileKey === "permanentAddress") {
    if (profile.address?.permanentAddress) return profile.address.permanentAddress;
    if (profile.address?.fullAddress) return profile.address.fullAddress;
    if (profile.address?.addressLine1) return profile.address.addressLine1;
  }

  if (profileKey === "shippingAddress") {
    return profile.address?.shippingAddress || null;
  }

  if (profileKey === "billingAddress") {
    return profile.address?.billingAddress || null;
  }

  if (profileKey === "addressLine1") {
    if (profile.address?.fullAddress) return profile.address.fullAddress;
    if (profile.address?.addressLine1) return profile.address.addressLine1;
    if (profile.address?.permanentAddress) return profile.address.permanentAddress;
    const merged = [
      profile.address?.houseNo,
      profile.address?.street,
      profile.address?.landmark,
      profile.address?.city,
      profile.address?.district,
      profile.address?.state,
      profile.address?.postalCode,
      profile.address?.country,
    ]
      .map((s) => (s || "").trim())
      .filter(Boolean)
      .join(", ");
    return merged || null;
  }

  const sections = ["basic", "contact", "address", "professional", "family", "online"];

  for (const section of sections) {
    if (profile[section] && profileKey in profile[section]) {
      const value = profile[section][profileKey];
      if (Array.isArray(value)) return value.join(", ");
      return value || null;
    }
  }

  // 10th & 12th schooling keys
  const school10thMap = {
    school10thName: profile.school10th?.schoolName,
    school10thBoard: profile.school10th?.board,
    school10thPassingYear: profile.school10th?.passingYear,
    school10thPercentage: profile.school10th?.percentage || profile.school10th?.cgpa,
  };
  if (profileKey in school10thMap) {
    return school10thMap[profileKey] || null;
  }

  const school12thMap = {
    school12thName: profile.school12th?.schoolName,
    school12thBoard: profile.school12th?.board,
    school12thStream: profile.school12th?.stream,
    school12thPassingYear: profile.school12th?.passingYear,
    school12thPercentage: profile.school12th?.percentage || profile.school12th?.cgpa,
  };
  if (profileKey in school12thMap) {
    return school12thMap[profileKey] || null;
  }

  // Education — use most recent entry
  if (profile.education?.length && profileKey in FIELD_DICTIONARY) {
    const eduKeys = [
      "institution",
      "degree",
      "department",
      "specialization",
      "startYear",
      "graduationYear",
      "cgpa",
      "percentage",
    ];
    if (eduKeys.includes(profileKey)) {
      const latest = profile.education[profile.education.length - 1];
      return latest?.[profileKey] || null;
    }
  }

  return null;
}
