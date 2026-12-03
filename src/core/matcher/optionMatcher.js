/**
 * AutFill Option Matcher — Production Hardened
 * Matches profile values against <select>, radio, checkbox-group and custom dropdowns.
 * Expanded equivalence groups for Indian forms (gender, marital, degrees, countries).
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
 * Controlled equivalence groups (bidirectional).
 * Order matters only for readability — matching is set-based.
 */
const EQUIVALENCE_GROUPS = [
  // Gender
  ["male", "m", "man", "boy", "purush"],
  ["female", "f", "woman", "girl", "mahila", "stree"],
  ["other", "o", "non binary", "nonbinary", "nb", "transgender", "third gender"],
  ["prefer not to say", "rather not say", "decline", "prefer not to disclose", "not specified"],

  // Marital status
  ["single", "unmarried", "never married", "bachelor", "spinster"],
  ["married", "m"],
  ["divorced", "divorcee"],
  ["widowed", "widow", "widower"],

  // Countries (common in Indian forms)
  ["india", "in", "ind", "bharat", "bharath"],
  ["united states", "united states of america", "us", "usa", "america"],
  ["united kingdom", "uk", "gb", "gbr", "great britain", "england"],
  ["canada", "ca", "can"],
  ["australia", "au", "aus"],
  ["germany", "de", "deu"],
  ["singapore", "sg", "sgp"],
  ["united arab emirates", "uae", "emirates"],

  // Qualifications / Degrees
  ["undergraduate", "bachelors", "bachelor", "bachelors degree", "bachelor degree", "b tech", "btech", "b e", "be", "bsc", "b sc", "ba", "b com", "bcom", "bca", "bba", "ug"],
  ["postgraduate", "masters", "master", "masters degree", "master degree", "m tech", "mtech", "m e", "me", "msc", "m sc", "ma", "mba", "mca", "pg"],
  ["doctorate", "phd", "ph d", "doctoral", "doctor of philosophy"],
  ["high school", "12th", "hsc", "intermediate", "senior secondary", "higher secondary"],
  ["diploma", "polytechnic"],
  ["10th", "ssc", "matriculation", "secondary"],

  // Employment types
  ["full time", "fulltime", "ft", "permanent", "regular"],
  ["part time", "parttime", "pt"],
  ["contract", "contractor", "fixed term"],
  ["internship", "intern", "trainee"],
  ["freelance", "freelancer", "self employed"],

  // Work mode preferences
  ["remote", "work from home", "wfh", "fully remote", "telecommute"],
  ["hybrid", "flexible", "partial remote"],
  ["on site", "onsite", "in office", "in person", "work from office", "wfo"],

  // Notice periods
  ["immediate", "immediately", "0 days", "0", "immediate joiner", "ready immediately", "asap"],
  ["15 days", "2 weeks", "two weeks", "15", "less than 15 days"],
  ["30 days", "30 days 1 month", "1 month", "one month", "4 weeks", "30"],
  ["45 days", "45", "1 5 months"],
  ["60 days", "60 days 2 months", "2 months", "two months", "60"],
  ["90 days", "90 days 3 months", "3 months", "three months", "90"],

  // Backlogs / Zero count (distinct from generic Yes/No)
  ["0", "0 no active backlogs", "none", "no active backlogs", "no backlogs", "nil", "zero"],

  // Common Yes/No
  ["yes", "y", "true", "1", "open to discussion", "willing"],
  ["no", "n", "false"],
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
 * Match a single profile value against a list of option descriptors.
 */
export function matchOption(rawProfileValue, options = [], optionAliases = null) {
  if (rawProfileValue === null || rawProfileValue === undefined || !Array.isArray(options)) {
    return { matchedOption: null, strategy: null, ambiguous: false };
  }

  // A single-choice select/radio cannot safely choose among multiple saved
  // preferences. Checkbox groups should use matchMultiOptions instead.
  if (Array.isArray(rawProfileValue)) {
    const values = rawProfileValue.map((v) => String(v ?? "").trim()).filter(Boolean);
    if (values.length !== 1) {
      return { matchedOption: null, strategy: null, ambiguous: values.length > 1 };
    }
    rawProfileValue = values[0];
  }

  const target = norm(rawProfileValue);
  if (!target) {
    return { matchedOption: null, strategy: null, ambiguous: false };
  }

  const candidates = options.filter((o) => {
    if (!o || o.disabled) return false;
    const v = norm(o.value);
    const l = norm(o.label);
    return (v !== "" || l !== "") && !/^select\b|^choose\b|^--|^please\b/.test(l);
  });

  if (candidates.length === 0) {
    return { matchedOption: null, strategy: null, ambiguous: false };
  }

  // 0. AI-provided option alias resolution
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

  // 1. Exact value match
  const exactValueMatches = candidates.filter((o) => norm(o.value) === target);
  if (exactValueMatches.length === 1) {
    return { matchedOption: exactValueMatches[0], strategy: "exact-value", ambiguous: false };
  }
  if (exactValueMatches.length > 1) {
    return { matchedOption: null, strategy: null, ambiguous: true };
  }

  // 2. Exact label match
  const exactLabelMatches = candidates.filter((o) => norm(o.label) === target);
  if (exactLabelMatches.length === 1) {
    return { matchedOption: exactLabelMatches[0], strategy: "exact-label", ambiguous: false };
  }
  if (exactLabelMatches.length > 1) {
    return { matchedOption: null, strategy: null, ambiguous: true };
  }

  // 3. Controlled equivalence group match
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

  // 4. Short-list prefix match (only when few options — safe)
  if (candidates.length <= 8) {
    const prefixMatches = candidates.filter((o) => {
      const l = norm(o.label);
      const v = norm(o.value);
      return (
        (l.startsWith(target) && l.length - target.length <= 4) ||
        (v.startsWith(target) && v.length - target.length <= 3) ||
        (target.startsWith(l) && target.length - l.length <= 3 && l.length >= 2) ||
        (target.startsWith(v) && target.length - v.length <= 2 && v.length >= 1)
      );
    });
    if (prefixMatches.length === 1) {
      return { matchedOption: prefixMatches[0], strategy: "short-prefix", ambiguous: false };
    }
  }

  // 5. Whole-word / boundary containment (avoids "female".includes("male"))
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
 * Match a multi-value profile string/array against checkbox group options.
 */
export function matchMultiOptions(rawProfileValues, options = [], optionAliases = null) {
  const items = Array.isArray(rawProfileValues)
    ? rawProfileValues
    : String(rawProfileValues || "")
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);

  const matched = [];
  const seen = new Set();

  for (const item of items) {
    const res = matchOption(item, options, optionAliases);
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
