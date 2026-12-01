/**
 * AutFill Field Matching Engine
 * Maps detected DOM fields to profile field keys with confidence scoring.
 */

import { FIELD_DICTIONARY } from "../mapping/fieldDictionary.js";
import { computeMatchScore, normalize } from "./scorer.js";

export const CONFIDENCE = {
  HIGH: "high",     // >= 0.90
  MEDIUM: "medium", // >= 0.70
  LOW: "low",       // < 0.70
};

/**
 * Categorize a numeric score.
 * @param {number} score 0-1
 * @returns {'high'|'medium'|'low'}
 */
export function categorizeConfidence(score) {
  if (score >= 0.9) return CONFIDENCE.HIGH;
  if (score >= 0.7) return CONFIDENCE.MEDIUM;
  return CONFIDENCE.LOW;
}

/**
 * Find the best profile field match for a single detected field.
 *
 * @param {object} detectedField
 * @returns {{ profileKey: string|null, score: number, confidence: string, signals: object }}
 */
export function matchSingleField(detectedField) {

  // Skip fields we should never fill
  const skipTypes = ["password", "otp", "captcha", "submit", "button", "image", "reset", "hidden", "file"];
  const fieldType = normalize(detectedField.type || "");
  if (skipTypes.includes(fieldType)) {
    return { profileKey: null, score: 0, confidence: CONFIDENCE.LOW, signals: {} };
  }

  const skipAutocomplete = [
    "current password", "new password", "one time code",
    "cc number", "cc exp", "cc csc",
  ];
  const fieldAutocomplete = normalize(detectedField.autocomplete || "");
  if (skipAutocomplete.includes(fieldAutocomplete)) {
    return { profileKey: null, score: 0, confidence: CONFIDENCE.LOW, signals: {} };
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
    return { profileKey: null, score: 0, confidence: CONFIDENCE.LOW, signals: {} };
  }

  let bestKey = null;
  let bestScore = 0;
  let bestSignals = {};

  for (const [profileKey, fieldDef] of Object.entries(FIELD_DICTIONARY)) {
    const { score, signals } = computeMatchScore(detectedField, profileKey, fieldDef);
    if (score > bestScore) {
      bestScore = score;
      bestKey = profileKey;
      bestSignals = signals;
    }
  }

  // Minimum threshold to suggest a match at all
  if (bestScore < 0.3) {
    return { profileKey: null, score: bestScore, confidence: CONFIDENCE.LOW, signals: bestSignals };
  }

  return {
    profileKey: bestKey,
    score: bestScore,
    confidence: categorizeConfidence(bestScore),
    signals: bestSignals,
  };
}

/**
 * Match all detected fields against the profile.
 *
 * @param {Array} detectedFields - from DOM inspector
 * @param {object} profile - decrypted profile object
 * @returns {Array} matches with suggested values
 */
export function matchFields(detectedFields, profile) {
  const results = detectedFields.map((field) => {
    const match = matchSingleField(field);
    const value = match.profileKey ? resolveProfileValue(profile, match.profileKey) : null;

    return {
      ...field,
      match: {
        profileKey: match.profileKey,
        value: value ?? "",
        score: Math.round(match.score * 100),
        confidence: match.confidence,
        signals: match.signals,
      },
    };
  });

  const matchedCount = results.filter((r) => r.match.profileKey && r.match.value !== "").length;
  console.log(
    `[matcher] Evaluated ${detectedFields.length} fields, matched=${matchedCount}`
  );
  return results;
}

/**
 * Resolve a profile field key to its value from the profile object.
 * Handles nested paths.
 *
 * @param {object} profile
 * @param {string} profileKey
 * @returns {string|null}
 */
export function resolveProfileValue(profile, profileKey) {
  if (!profile || !profileKey) return null;

  if (profileKey === "fullName") {
    const direct = profile.basic?.fullName;
    if (direct) return direct;
    const merged = [profile.basic?.firstName, profile.basic?.middleName, profile.basic?.lastName]
      .map((s) => (s || "").trim())
      .filter(Boolean)
      .join(" ");
    return merged || null;
  }

  if (profileKey === "addressLine1") {
    if (profile.address?.fullAddress) return profile.address.fullAddress;
    if (profile.address?.addressLine1) return profile.address.addressLine1;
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
    const eduKeys = ["institution", "degree", "department", "specialization",
                     "startYear", "graduationYear", "cgpa", "percentage"];
    if (eduKeys.includes(profileKey)) {
      const latest = profile.education[profile.education.length - 1];
      return latest?.[profileKey] || null;
    }
  }

  return null;
}
