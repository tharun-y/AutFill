/**
 * AutFill Field Scorer
 * Multi-signal scoring using exact match, known alias match, HTML attributes,
 * data-type compatibility, surrounding form context, and anti-pattern checks.
 */

import { checkDataTypeCompatibility } from "./compatibility.js";

/**
 * Normalize text for comparison.
 * @param {string} text
 * @returns {string}
 */
export function normalize(text) {
  if (!text) return "";
  return text
    .toString()
    .toLowerCase()
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/['’`]+/g, "")
    .replace(/[?!*:;()[\]{}"]+/g, " ")
    .replace(/[_\-/\\.,]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const QUESTION_STOP_WORDS = new Set([
  "what", "is", "your", "the", "a", "an", "are", "you", "do", "does",
  "please", "enter", "provide", "type", "select", "choose", "tell", "us", "me", "here",
]);

function meaningfulWords(normStr) {
  const words = normStr.split(" ").filter(Boolean);
  const filtered = words.filter((w) => !QUESTION_STOP_WORDS.has(w));
  return filtered.length > 0 ? filtered : words;
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Word-boundary safe phrase check so short tokens like "male" don't match "female".
 */
function hasWholePhrase(haystackNorm, needleNorm) {
  if (!haystackNorm || !needleNorm) return false;
  if (haystackNorm === needleNorm) return true;
  const re = new RegExp(`(?:^|\\s)${escapeRegExp(needleNorm)}(?:$|\\s)`);
  return re.test(haystackNorm);
}

/**
 * Score an exact match (1.0), whole-phrase alias match (0.96), or word overlap score.
 * Ignores question filler words ("what", "is", "your", etc.) so unrelated questions
 * like "What is your age?" never match "your name" via shared stop words.
 * @param {string} needle - dictionary pattern
 * @param {string} haystack - website field attribute
 * @returns {number} 0–1
 */
export function overlapScore(needle, haystack) {
  const n = normalize(needle);
  const h = normalize(haystack);
  if (!n || !h) return 0;
  if (n === h) return 1.0;
  if (hasWholePhrase(h, n)) return 0.96;
  if (hasWholePhrase(n, h) && h.length >= 4) return 0.85;

  const nWords = new Set(meaningfulWords(n));
  const hWords = new Set(meaningfulWords(h));
  if (nWords.size === 0 || hWords.size === 0) return 0;

  const intersection = [...nWords].filter((w) => hWords.has(w)).length;
  if (intersection === 0) return 0;
  const union = new Set([...nWords, ...hWords]).size;
  return intersection / union;
}

function bestPatternScore(patterns, text) {
  const clean = normalize(text);
  if (!clean || !patterns?.length) return 0;
  let best = 0;
  for (const p of patterns) {
    const s = overlapScore(p, clean);
    if (s > best) best = s;
    if (best === 1.0) break;
  }
  return best;
}

/**
 * Compute match score for a single profile field against a detected field.
 *
 * @param {object} detectedField - from DOM inspector
 * @param {string} profileKey - profile field key (e.g. "firstName")
 * @param {object} fieldDef - from FIELD_DICTIONARY
 * @returns {{ score: number, signals: object, incompatibleReason?: string }}
 */
export function computeMatchScore(detectedField, profileKey, fieldDef) {
  const signals = {};

  // ── 0. Hard data-type compatibility check (never overridden)
  const compat = checkDataTypeCompatibility(detectedField, profileKey, fieldDef);
  if (!compat.compatible) {
    signals.dataTypeCompatible = 0;
    return { score: 0, signals, incompatibleReason: compat.reason };
  }
  signals.dataTypeCompatible = 1.0;

  // ── 1. Anti-pattern disqualification (check label, ariaLabel, placeholder, name, id, context)
  const antiMatch = (anti, text) => {
    const a = normalize(anti);
    const t = normalize(text);
    if (!a || !t) return 0;
    if (t === a) return 1.0;
    if (hasWholePhrase(t, a)) return 0.95;
    return 0;
  };

  const primaryText = [
    detectedField.label || "",
    detectedField.ariaLabel || "",
    detectedField.placeholder || "",
    detectedField.name || "",
    detectedField.id || "",
  ].join(" ");

  const contextText = [
    detectedField.sectionTitle || "",
    detectedField.nearbyHeading || "",
    detectedField.surroundingText || "",
  ].join(" ");

  const antiScore =
    fieldDef.antiPatterns?.reduce((acc, anti) => {
      const primaryPen = antiMatch(anti, primaryText);
      const contextPen = antiMatch(anti, contextText) * 0.9;
      return Math.max(acc, primaryPen, contextPen);
    }, 0) || 0;

  if (antiScore >= 0.85) {
    signals.antiPatternDisqualified = antiScore;
    return { score: 0, signals };
  }

  // ── 2. HTML autocomplete attribute (gold-standard signal)
  let autocompleteScore = 0;
  if (detectedField.autocomplete && fieldDef.autocomplete?.length) {
    const acNorm = normalize(detectedField.autocomplete);
    const acMatch = fieldDef.autocomplete.some((a) => normalize(a) === acNorm);
    if (acMatch) {
      autocompleteScore = 1.0;
      signals.autocomplete = 1.0;
    }
  }

  // ── 3. Primary label & ARIA label (exact/alias matches should NOT be penalized)
  const labelText = detectedField.label || detectedField.ariaLabel || "";
  const labelScore = bestPatternScore(fieldDef.patterns, labelText);
  if (labelText) signals.label = labelScore;

  const ariaScore = detectedField.ariaLabel
    ? bestPatternScore(fieldDef.patterns, detectedField.ariaLabel)
    : 0;
  if (detectedField.ariaLabel) signals.ariaLabel = ariaScore;

  // ── 4. Placeholder, name, id
  const placeholderScore = detectedField.placeholder
    ? bestPatternScore(fieldDef.patterns, detectedField.placeholder)
    : 0;
  if (detectedField.placeholder) signals.placeholder = placeholderScore;

  const nameScore = detectedField.name
    ? bestPatternScore(fieldDef.patterns, detectedField.name)
    : 0;
  if (detectedField.name) signals.name = nameScore;

  const idScore = detectedField.id
    ? bestPatternScore(fieldDef.patterns, detectedField.id)
    : 0;
  if (detectedField.id) signals.id = idScore;

  // ── 5. Profile key exact/alias match (e.g. website field named "permanentAddress")
  const keyMatchScore = Math.max(
    overlapScore(profileKey, labelText),
    overlapScore(profileKey, detectedField.name || ""),
    overlapScore(profileKey, detectedField.id || "")
  );
  if (keyMatchScore > 0) signals.profileKeyMatch = keyMatchScore;

  // ── 6. Surrounding form context (headings, fieldsets, descriptions)
  const ctxScore = contextText.trim()
    ? bestPatternScore(fieldDef.patterns, contextText)
    : 0;
  if (contextText.trim()) signals.context = ctxScore;

  // ── 7. Input type / control compatibility signal
  let inputTypeScore = 0.5;
  const controlType = (detectedField.controlType || detectedField.type || "").toLowerCase();
  const htmlType = (detectedField.type || "").toLowerCase();
  if (fieldDef.inputTypes?.length) {
    const matchesControl =
      fieldDef.inputTypes.includes(htmlType) || fieldDef.inputTypes.includes(controlType);
    inputTypeScore = matchesControl ? 1.0 : 0.3;
    signals.inputType = inputTypeScore;
  }

  // ── 8. Combine signals without unfairly dragging down exact/known-alias matches
  const bestPrimaryTextScore = Math.max(labelScore, ariaScore, keyMatchScore);

  let finalScore = 0;

  if (autocompleteScore === 1.0 && (bestPrimaryTextScore >= 0.7 || !labelText)) {
    // Strong HTML autocomplete + compatible label
    finalScore = 0.98;
  } else if (bestPrimaryTextScore >= 0.96) {
    // Exact or known alias match on primary label/key + compatible data type
    // Boost slightly with inputType/context/name agreement; do NOT penalize valid aliases!
    const supportBonus =
      (inputTypeScore >= 1.0 ? 0.015 : 0) +
      (Math.max(nameScore, placeholderScore, ctxScore) >= 0.8 ? 0.01 : 0);
    finalScore = Math.min(0.99, 0.955 + supportBonus);
  } else {
    // Weighted blend of all available signals
    let total = 0;
    let weightSum = 0;
    const addSignal = (val, weight) => {
      total += val * weight;
      weightSum += weight;
    };

    if (autocompleteScore > 0) addSignal(autocompleteScore, 3.0);
    if (labelText) addSignal(Math.max(labelScore, ariaScore), 3.0);
    if (detectedField.placeholder) addSignal(placeholderScore, 1.5);
    if (detectedField.name) addSignal(nameScore, 1.5);
    if (detectedField.id) addSignal(idScore, 1.0);
    if (contextText.trim()) addSignal(ctxScore, 1.25);
    addSignal(inputTypeScore, 1.0);

    finalScore = weightSum > 0 ? total / weightSum : 0;

    // Context disambiguation boost: e.g. label="Address" inside "Shipping Information" section
    if (ctxScore >= 0.9 && bestPrimaryTextScore >= 0.5) {
      finalScore = Math.max(finalScore, 0.88);
    }

    // Do not allow inputType alone (e.g. type="text") to create a false match when text signals are zero
    const maxTextSignal = Math.max(
      autocompleteScore,
      labelScore,
      ariaScore,
      placeholderScore,
      nameScore,
      idScore,
      keyMatchScore,
      ctxScore
    );
    if (maxTextSignal < 0.25) {
      finalScore = 0;
    }
  }

  if (antiScore > 0.7) {
    signals.antiPatternPenalty = -antiScore;
    finalScore -= antiScore * 0.4;
  }

  return {
    score: Math.max(0, Math.min(1, finalScore)),
    signals,
  };
}
