/**
 * AutFill Option Matcher
 * Matches profile values against native <select>, radio group, checkbox group, and custom ARIA dropdown options.
 * Uses exact, case-insensitive, normalized equivalence, and metadata-backed abbreviations.
 * Never guesses when options are ambiguous or missing.
 */

function norm(val) {
  return String(val ?? "")
    .toLowerCase()
    .replace(/['’`]+/g, "")
    .replace(/[?!*:;()[\]{}"]+/g, " ")
    .replace(/[_\-/.,]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Controlled equivalence groups (bidirectional only when option metadata aligns).
 */
const EQUIVALENCE_GROUPS = [
  // Gender
  ["male", "m", "man", "boy"],
  ["female", "f", "woman", "girl"],
  ["other", "o", "non binary", "nonbinary", "nb"],
  ["prefer not to say", "rather not say", "decline", "prefer not to disclose"],

  // Marital status
  ["single", "unmarried", "never married"],
  ["married", "m"],

  // Countries
  ["india", "in", "ind", "bharat"],
  ["united states", "united states of america", "us", "usa"],
  ["united kingdom", "uk", "gb", "gbr", "great britain"],
  ["canada", "ca", "can"],
  ["australia", "au", "aus"],
  ["germany", "de", "deu"],
  ["singapore", "sg", "sgp"],

  // Qualifications / Degrees (only matched when options establish equivalence)
  ["undergraduate", "bachelors", "bachelor", "bachelors degree", "bachelor degree", "b tech", "btech", "b e", "be", "bsc", "b sc", "ba", "b com", "bcom", "bca", "bba"],
  ["postgraduate", "masters", "master", "masters degree", "master degree", "m tech", "mtech", "m e", "me", "msc", "m sc", "ma", "mba", "mca"],
  ["doctorate", "phd", "ph d", "doctoral"],
  ["high school", "12th", "hsc", "intermediate", "senior secondary"],
  ["diploma", "polytechnic"],
];

function getEquivalenceGroup(normalizedText) {
  if (!normalizedText) return null;
  for (let i = 0; i < EQUIVALENCE_GROUPS.length; i++) {
    if (EQUIVALENCE_GROUPS[i].includes(normalizedText)) {
      return i;
    }
  }
  return null;
}

/**
 * Match a single profile value against a list of option descriptors `{ label, value, disabled }`.
 * Returns `{ matchedOption, strategy, ambiguous }` or `{ matchedOption: null, strategy: null, ambiguous }`.
 *
 * @param {string|boolean} rawProfileValue
 * @param {Array<{ label?: string, value?: string, disabled?: boolean }>} options
 * @returns {{ matchedOption: object|null, strategy: string|null, ambiguous: boolean }}
 */
export function matchOption(rawProfileValue, options = [], optionAliases = null) {
  if (rawProfileValue === null || rawProfileValue === undefined || !Array.isArray(options)) {
    return { matchedOption: null, strategy: null, ambiguous: false };
  }

  const target = norm(rawProfileValue);
  if (!target) {
    return { matchedOption: null, strategy: null, ambiguous: false };
  }

  const candidates = options.filter((o) => {
    if (!o || o.disabled) return false;
    const v = norm(o.value);
    const l = norm(o.label);
    return (v !== "" || l !== "") && !/^select\b|^choose\b|^--/.test(l);
  });

  if (candidates.length === 0) {
    return { matchedOption: null, strategy: null, ambiguous: false };
  }

  // 0. AI-provided option alias resolution (grounded strictly in valid option strings)
  if (optionAliases && typeof optionAliases === "object") {
    const aliasTarget = optionAliases[target] || optionAliases[String(rawProfileValue).trim().toLowerCase()];
    if (aliasTarget) {
      const aliasNorm = norm(aliasTarget);
      const aliasMatch = candidates.find(
        (o) => norm(o.label) === aliasNorm || norm(o.value) === aliasNorm
      );
      if (aliasMatch) {
        return { matchedOption: aliasMatch, strategy: "ai-alias", ambiguous: false };
      }
    }
  }

  // 1. Exact value match (case-insensitive)
  const exactValueMatches = candidates.filter((o) => norm(o.value) === target);
  if (exactValueMatches.length === 1) {
    return { matchedOption: exactValueMatches[0], strategy: "exact-value", ambiguous: false };
  }
  if (exactValueMatches.length > 1) {
    return { matchedOption: null, strategy: null, ambiguous: true };
  }

  // 2. Exact label match (case-insensitive)
  const exactLabelMatches = candidates.filter((o) => norm(o.label) === target);
  if (exactLabelMatches.length === 1) {
    return { matchedOption: exactLabelMatches[0], strategy: "exact-label", ambiguous: false };
  }
  if (exactLabelMatches.length > 1) {
    return { matchedOption: null, strategy: null, ambiguous: true };
  }

  // 3. Controlled equivalence group match (e.g. Male -> M, India -> IN, Undergraduate -> Bachelor's Degree)
  const targetGroup = getEquivalenceGroup(target);
  if (targetGroup !== null) {
    const equivMatches = candidates.filter((o) => {
      const vg = getEquivalenceGroup(norm(o.value));
      const lg = getEquivalenceGroup(norm(o.label));
      return vg === targetGroup || lg === targetGroup;
    });
    if (equivMatches.length === 1) {
      return { matchedOption: equivMatches[0], strategy: "equivalence", ambiguous: false };
    }
    if (equivMatches.length > 1) {
      return { matchedOption: null, strategy: null, ambiguous: true };
    }
  }

  // 4. Whole-word / boundary containment match (avoids "female".includes("male")!)
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const boundaryRe = new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`);
  const wordMatches = candidates.filter((o) => {
    const l = norm(o.label);
    const v = norm(o.value);
    return (l && boundaryRe.test(l)) || (v && boundaryRe.test(v));
  });
  if (wordMatches.length === 1) {
    return { matchedOption: wordMatches[0], strategy: "word-boundary", ambiguous: false };
  }
  if (wordMatches.length > 1) {
    return { matchedOption: null, strategy: null, ambiguous: true };
  }

  return { matchedOption: null, strategy: null, ambiguous: false };
}

/**
 * Match a multi-value profile string/array (e.g., skills) against checkbox group options.
 * @param {string|Array<string>} rawProfileValues
 * @param {Array<{ label?: string, value?: string, disabled?: boolean }>} options
 * @returns {Array<object>} matched option objects
 */
export function matchMultiOptions(rawProfileValues, options = []) {
  const items = Array.isArray(rawProfileValues)
    ? rawProfileValues
    : String(rawProfileValues || "")
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);

  const matched = [];
  const seen = new Set();

  for (const item of items) {
    const res = matchOption(item, options);
    if (res.matchedOption) {
      const key = `${res.matchedOption.value}::${res.matchedOption.label}`;
      if (!seen.has(key)) {
        seen.add(key);
        matched.push(res.matchedOption);
      }
    }
  }

  return matched;
}
