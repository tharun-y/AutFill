/**
 * AutFill Field Scorer
 * Computes similarity scores between a detected form field and profile field patterns.
 */

/**
 * Normalize text for comparison.
 * @param {string} text
 * @returns {string}
 */
export function normalize(text) {
  if (!text) return "";
  return text
    .toLowerCase()
    .replace(/[_\-/\\.]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Score an exact match (1.0) or word overlap score.
 * @param {string} needle - what we're looking for
 * @param {string} haystack - what we're searching in
 * @returns {number} 0–1
 */
export function overlapScore(needle, haystack) {
  const n = normalize(needle);
  const h = normalize(haystack);
  if (!n || !h) return 0;
  if (n === h) return 1.0;
  if (h.includes(n)) return 0.9;
  if (n.includes(h)) return 0.85;

  const nWords = new Set(n.split(" "));
  const hWords = new Set(h.split(" "));
  const intersection = [...nWords].filter((w) => hWords.has(w)).length;
  const union = new Set([...nWords, ...hWords]).size;
  return intersection / union;
}

/**
 * Compute match score for a single profile field against a detected field.
 *
 * @param {object} detectedField - from DOM inspector
 * @param {string} profileKey - profile field key (e.g. "firstName")
 * @param {object} fieldDef - from FIELD_DICTIONARY
 * @returns {{ score: number, signals: object }}
 */
export function computeMatchScore(detectedField, profileKey, fieldDef) {
  const signals = {};
  let totalScore = 0;
  let weights = 0;

  // ── 1. HTML autocomplete attribute (highest signal)
  if (detectedField.autocomplete && fieldDef.autocomplete?.length) {
    const autocompleteMatch = fieldDef.autocomplete.some(
      (a) => normalize(a) === normalize(detectedField.autocomplete)
    );
    if (autocompleteMatch) {
      signals.autocomplete = 1.0;
      totalScore += 1.0 * 3;
      weights += 3;
    }
  }

  // ── 2. Input type compatibility
  if (fieldDef.inputTypes?.length && detectedField.type) {
    const typeMatch = fieldDef.inputTypes.includes(detectedField.type.toLowerCase());
    signals.inputType = typeMatch ? 1.0 : 0;
    totalScore += signals.inputType * 1;
    weights += 1;
  }

  // ── 3. Label matching (high signal)
  if (detectedField.label) {
    const labelScores = fieldDef.patterns.map((p) =>
      overlapScore(p, detectedField.label)
    );
    const bestLabel = Math.max(...labelScores, 0);
    signals.label = bestLabel;
    totalScore += bestLabel * 2.5;
    weights += 2.5;
  }

  // ── 4. Placeholder matching
  if (detectedField.placeholder) {
    const pScores = fieldDef.patterns.map((p) =>
      overlapScore(p, detectedField.placeholder)
    );
    const bestPlaceholder = Math.max(...pScores, 0);
    signals.placeholder = bestPlaceholder;
    totalScore += bestPlaceholder * 1.5;
    weights += 1.5;
  }

  // ── 5. Name attribute matching
  if (detectedField.name) {
    const nScores = fieldDef.patterns.map((p) =>
      overlapScore(p, detectedField.name)
    );
    const bestName = Math.max(...nScores, 0);
    signals.name = bestName;
    totalScore += bestName * 1.5;
    weights += 1.5;
  }

  // ── 6. ID attribute matching
  if (detectedField.id) {
    const idScores = fieldDef.patterns.map((p) =>
      overlapScore(p, detectedField.id)
    );
    const bestId = Math.max(...idScores, 0);
    signals.id = bestId;
    totalScore += bestId * 1.0;
    weights += 1.0;
  }

  // ── 7. Anti-pattern penalty / disqualification
  const antiMatch = (anti, text) => {
    const a = normalize(anti);
    const t = normalize(text);
    if (!a || !t) return 0;
    if (t === a) return 1.0;
    if (t.includes(a)) return 0.95;
    return 0;
  };

  const antiScore = fieldDef.antiPatterns?.reduce((acc, anti) => {
    const labelPenalty = antiMatch(anti, detectedField.label || "");
    const namePenalty = antiMatch(anti, detectedField.name || "");
    const idPenalty = antiMatch(anti, detectedField.id || "");
    return Math.max(acc, labelPenalty, namePenalty, idPenalty);
  }, 0) || 0;

  if (antiScore >= 0.85) {
    signals.antiPatternDisqualified = antiScore;
    return { score: 0, signals };
  }

  if (antiScore > 0.7) {
    signals.antiPatternPenalty = -antiScore;
    totalScore -= antiScore * 2;
  }

  const finalScore = weights > 0 ? totalScore / weights : 0;
  return {
    score: Math.max(0, Math.min(1, finalScore)),
    signals,
  };
}
