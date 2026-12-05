/**
 * AutFill Profile Schema Extractor & Local Operation Resolver
 *
 * Security & Architecture Rules:
 * - Zero hardcoded semantic dictionaries or keyword-matching engines.
 * - Dynamically extracts profile field structure/paths (never personal values).
 * - Resolves Groq-suggested field combinations locally using strict allowlisted operations.
 * - Enforces hard security boundaries (passwords, OTPs, CAPTCHAs, cards, consent).
 */

export const CONFIDENCE = {
  HIGH: "high",     // >= 0.75
  MEDIUM: "medium", // 0.60 - 0.74
  LOW: "low",       // < 0.60
};

export const SUPPORTED_OPERATIONS = new Set([
  "direct",
  "concatenate",
  "age_from_dob",
]);

const ALLOWED_SEPARATORS = new Set([" ", ", ", "-", ""]);

const CONSENT_PATTERNS = [
  /\bterms\b/i,
  /\bconditions\b/i,
  /\bprivacy\b/i,
  /\bpolicy\b/i,
  /\bconsent\b/i,
  /\bagree\b/i,
  /\bdeclaration\b/i,
  /\bcertify\b/i,
  /\bnewsletter\b/i,
  /\bmarketing\b/i,
  /\bpromotional\b/i,
  /\bgdpr\b/i,
  /\bdata\s*sharing\b/i,
  /\bopt[\s-]?in\b/i,
];

const SENSITIVE_AUTOCOMPLETE = new Set([
  "current-password",
  "new-password",
  "one-time-code",
  "cc-number",
  "cc-exp",
  "cc-exp-month",
  "cc-exp-year",
  "cc-csc",
]);

const SENSITIVE_PATTERNS = [
  "password", "passcode", "captcha", "recaptcha", "hcaptcha", "turnstile",
  "otp", "one time", "one-time", "verification code", "security code",
  "cvv", "cvc", "card number", "credit card", "debit card", "card expiry",
  "aadhaar", "aadhar", "pan number", "pan card", "ifsc", "account number",
  "auth token", "access token", "refresh token", "csrf",
];

export function categorizeConfidence(score) {
  const n = Number(score) || 0;
  if (n >= 0.75) return CONFIDENCE.HIGH;
  if (n >= 0.6) return CONFIDENCE.MEDIUM;
  return CONFIDENCE.LOW;
}

export function isConsentField(detectedField) {
  if (!detectedField) return false;
  const controlType = (detectedField.controlType || detectedField.type || "").toLowerCase();
  if (controlType !== "checkbox" && controlType !== "checkbox-group") return false;
  const combined = [
    detectedField.label,
    detectedField.ariaLabel,
    detectedField.ariaDescription,
    detectedField.name,
    detectedField.id,
    detectedField.surroundingText,
  ]
    .filter(Boolean)
    .join(" ");
  return CONSENT_PATTERNS.some((re) => re.test(combined));
}

export function isSensitiveField(detectedField) {
  if (!detectedField) return false;
  const fieldType = String(detectedField.type || "").toLowerCase();
  if (["password", "otp", "captcha", "submit", "button", "image", "reset", "hidden", "file"].includes(fieldType)) {
    return true;
  }
  const ac = String(detectedField.autocomplete || "").trim().toLowerCase();
  if (SENSITIVE_AUTOCOMPLETE.has(ac)) return true;

  const combined = [
    detectedField.label,
    detectedField.name,
    detectedField.id,
    detectedField.placeholder,
    detectedField.ariaLabel,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return SENSITIVE_PATTERNS.some((p) => combined.includes(p)) || /\btoken\b/.test(combined);
}

function inferValueType(key, val) {
  const k = String(key || "").toLowerCase();
  if (Array.isArray(val)) return "array";
  if (/email/.test(k)) return "email";
  if (/phone|mobile/.test(k)) return "phone";
  if (/url|website|link/.test(k)) return "url";
  if (/date|dob|birth/.test(k)) return "date";
  if (/age|year|cgpa|percentage|ctc|experience|backlog|postal|pin/.test(k)) return "number";
  return "text";
}

function hasNonEmptyValue(val) {
  if (val === null || val === undefined) return false;
  if (Array.isArray(val)) return val.some((item) => hasNonEmptyValue(item));
  if (typeof val === "object") return Object.values(val).some((v) => hasNonEmptyValue(v));
  return String(val).trim() !== "";
}

function humanizeKey(key) {
  return String(key || "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_\-.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Dynamically extract the schema of available profile fields WITHOUT exposing any values.
 * Supports nested sections, latest education entry, custom[] fields, and flat shapes.
 */
export function extractProfileSchema(profile) {
  if (!profile || typeof profile !== "object") return [];

  const schema = [];
  const seenPaths = new Set();
  const skipMeta = new Set(["version", "lastModified"]);

  const pushEntry = (path, key, category, label, val, extra = {}) => {
    if (!path || seenPaths.has(path)) return;
    seenPaths.add(path);
    schema.push({
      path,
      key,
      category,
      label: label || humanizeKey(key),
      valueType: inferValueType(key, val),
      hasValue: hasNonEmptyValue(val),
      ...extra,
    });
  };

  for (const [topKey, topVal] of Object.entries(profile)) {
    if (skipMeta.has(topKey)) continue;

    // Handle array of education records using latest entry schema
    if (topKey === "education" && Array.isArray(topVal)) {
      const latest = topVal[topVal.length - 1];
      if (latest && typeof latest === "object") {
        for (const [ek, ev] of Object.entries(latest)) {
          if (ek === "id" || ek === "isCurrent") continue;
          pushEntry(`education.${ek}`, ek, "education", humanizeKey(ek), ev);
        }
      }
      continue;
    }

    // Handle user-defined custom fields [{ key/label, value }]
    if (topKey === "custom" && Array.isArray(topVal)) {
      for (const item of topVal) {
        if (item && typeof item === "object") {
          const cKey = String(item.key || item.label || "").trim();
          if (cKey) {
            pushEntry(`custom.${cKey}`, cKey, "custom", item.label || humanizeKey(cKey), item.value);
          }
        }
      }
      continue;
    }

    // Handle nested profile sections (basic, contact, address, professional, school10th, school12th, family, online, etc.)
    if (topVal && typeof topVal === "object" && !Array.isArray(topVal)) {
      for (const [subKey, subVal] of Object.entries(topVal)) {
        if (subVal && typeof subVal === "object" && !Array.isArray(subVal)) {
          for (const [deepKey, deepVal] of Object.entries(subVal)) {
            pushEntry(`${topKey}.${subKey}.${deepKey}`, deepKey, topKey, humanizeKey(deepKey), deepVal);
          }
        } else {
          pushEntry(`${topKey}.${subKey}`, subKey, topKey, humanizeKey(subKey), subVal);
        }
      }
      continue;
    }

    // Flat top-level keys (test profiles or direct attributes)
    pushEntry(topKey, topKey, "profile", humanizeKey(topKey), topVal);
  }

  // Advertise computed age from dateOfBirth if DOB exists
  const dobPath = profile.basic?.dateOfBirth ? "basic.dateOfBirth" : profile.dateOfBirth ? "dateOfBirth" : null;
  if (dobPath && !seenPaths.has("derived.age") && !seenPaths.has("age") && !seenPaths.has("basic.age")) {
    pushEntry("derived.age", "age", "derived", "Age calculated from Date of Birth", "derived", {
      valueType: "number",
      hasValue: true,
      computedFrom: dobPath,
    });
  }

  return schema;
}

export function calculateAgeFromDob(dobString, referenceDate = new Date()) {
  const raw = String(dobString || "").trim();
  if (!raw) return null;

  let year;
  let month;
  let day;
  const iso = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  const dmy = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);

  if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else if (dmy) {
    const p1 = Number(dmy[1]);
    const p2 = Number(dmy[2]);
    year = Number(dmy[3]);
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

  let age = referenceDate.getFullYear() - year;
  if (
    referenceDate.getMonth() + 1 < month ||
    (referenceDate.getMonth() + 1 === month && referenceDate.getDate() < day)
  ) {
    age -= 1;
  }
  return age >= 0 && age <= 130 ? String(age) : null;
}

function formatLeafValue(val) {
  if (val === null || val === undefined) return null;
  if (Array.isArray(val)) {
    const items = val
      .map((item) => (item && typeof item === "object" ? item.label || item.value || "" : String(item ?? "").trim()))
      .filter(Boolean);
    return items.length ? items.join(", ") : null;
  }
  if (typeof val === "object") {
    return val.label || val.value || val.name || null;
  }
  const str = String(val).trim();
  return str !== "" ? str : null;
}

/**
 * Dynamically resolve either a dotted schema path (e.g. "basic.firstName", "education.cgpa", "custom.myKey")
 * or a leaf key (e.g. "firstName", "email") against the local decrypted profile.
 */
export function resolveProfileValue(profile, pathOrKey) {
  if (!profile || !pathOrKey) return null;

  if (pathOrKey === "derived.age" || pathOrKey === "age") {
    const explicit = profile.age ?? profile.basic?.age;
    if (explicit !== undefined && explicit !== null && String(explicit).trim() !== "") {
      return String(explicit).trim();
    }
    return calculateAgeFromDob(profile.basic?.dateOfBirth || profile.dateOfBirth);
  }

  if (String(pathOrKey).startsWith("custom.")) {
    const customName = pathOrKey.slice("custom.".length);
    const hit = Array.isArray(profile.custom)
      ? profile.custom.find((c) => c && (c.key === customName || c.label === customName))
      : null;
    return hit ? formatLeafValue(hit.value) : null;
  }

  if (String(pathOrKey).startsWith("education.") && Array.isArray(profile.education) && profile.education.length > 0) {
    const eduKey = pathOrKey.slice("education.".length);
    const latest = profile.education[profile.education.length - 1];
    return formatLeafValue(latest?.[eduKey]);
  }

  // Exact dotted path walk (e.g. basic.firstName, school10th.board)
  if (String(pathOrKey).includes(".")) {
    const parts = String(pathOrKey).split(".");
    let cur = profile;
    for (const part of parts) {
      if (!cur || typeof cur !== "object" || !(part in cur)) {
        cur = undefined;
        break;
      }
      cur = cur[part];
    }
    const formatted = formatLeafValue(cur);
    if (formatted !== null) return formatted;
  }

  // Flat top-level match
  if (Object.prototype.hasOwnProperty.call(profile, pathOrKey) && typeof profile[pathOrKey] !== "object") {
    return formatLeafValue(profile[pathOrKey]);
  }

  // Search nested object sections by leaf key
  for (const [k, v] of Object.entries(profile)) {
    if (k === "version" || k === "lastModified" || k === "education" || k === "custom") continue;
    if (v && typeof v === "object" && !Array.isArray(v) && pathOrKey in v) {
      const hit = formatLeafValue(v[pathOrKey]);
      if (hit !== null) return hit;
    }
  }

  // Search latest education by leaf key
  if (Array.isArray(profile.education) && profile.education.length > 0) {
    const latest = profile.education[profile.education.length - 1];
    if (latest && pathOrKey in latest) {
      return formatLeafValue(latest[pathOrKey]);
    }
  }

  // Search custom array by key/label
  if (Array.isArray(profile.custom)) {
    const hit = profile.custom.find((c) => c && (c.key === pathOrKey || c.label === pathOrKey));
    if (hit) return formatLeafValue(hit.value);
  }

  return null;
}

export function formatValueForControl(rawValue, detectedField) {
  if (rawValue === null || rawValue === undefined) return rawValue;
  const htmlType = String(detectedField?.type || "").toLowerCase();
  const inputMode = String(detectedField?.inputMode || "").toLowerCase();
  const str = String(rawValue).trim();
  if (!str) return str;

  if (htmlType === "number" || inputMode === "numeric" || inputMode === "decimal") {
    const cleaned = str.replace(/,/g, "");
    const numMatch = cleaned.match(/-?\d+(?:\.\d+)?/);
    if (numMatch) return numMatch[0];
  }
  return rawValue;
}

/**
 * Safely resolve Groq's mapping operation locally using decrypted profile data.
 */
export function resolveOperationValue(profile, mapping, detectedField = null) {
  if (!profile || !mapping) return null;

  const operation = SUPPORTED_OPERATIONS.has(mapping.operation) ? mapping.operation : "direct";
  const fieldPaths = Array.isArray(mapping.profileFields) && mapping.profileFields.length > 0
    ? mapping.profileFields
    : mapping.profileField
    ? [mapping.profileField]
    : [];

  let resolved = null;

  if (operation === "age_from_dob") {
    const dob = fieldPaths[0] ? resolveProfileValue(profile, fieldPaths[0]) : profile.basic?.dateOfBirth || profile.dateOfBirth;
    resolved = calculateAgeFromDob(dob);
  } else if (operation === "concatenate") {
    const sep = ALLOWED_SEPARATORS.has(mapping.separator) ? mapping.separator : " ";
    const parts = fieldPaths.map((p) => resolveProfileValue(profile, p)).filter((v) => v && String(v).trim() !== "");
    resolved = parts.length > 0 ? parts.join(sep) : null;
  } else if (fieldPaths.length > 0) {
    resolved = resolveProfileValue(profile, fieldPaths[0]);
  }

  return resolved !== null ? formatValueForControl(resolved, detectedField) : null;
}

/**
 * Normalize Groq response items onto detected DOM fields, validating field IDs,
 * schema membership, operation allowlists, and security/consent policies.
 */
export function applyGroqMappings(detectedFields, aiMappings, profile, validSchemaKeys = null) {
  const schemaSet =
    validSchemaKeys ||
    new Set(
      extractProfileSchema(profile).flatMap((s) => [s.path, s.key])
    );

  const aiById = new Map((Array.isArray(aiMappings) ? aiMappings : []).map((m) => [m.websiteFieldId, m]));

  return detectedFields.map((field) => {
    if (isConsentField(field)) {
      return {
        ...field,
        match: {
          profileFields: [],
          profileKey: null,
          operation: null,
          value: "",
          score: 0,
          confidence: CONFIDENCE.LOW,
          ambiguous: false,
          requiresConfirmation: true,
          status: "consent_blocked",
          isConsent: true,
          source: "policy",
          reason: "Consent and legal agreements require explicit manual approval.",
        },
      };
    }

    if (isSensitiveField(field)) {
      return {
        ...field,
        match: {
          profileFields: [],
          profileKey: null,
          operation: null,
          value: "",
          score: 0,
          confidence: CONFIDENCE.LOW,
          ambiguous: false,
          requiresConfirmation: true,
          status: "skipped",
          isConsent: false,
          source: "policy",
          reason: "Sensitive credential/OTP/payment field is never autofilled.",
        },
      };
    }

    const wid = field.websiteFieldId || `field_${field.index}`;
    const ai = aiById.get(wid);
    if (!ai) {
      return {
        ...field,
        match: {
          profileFields: [],
          profileKey: null,
          operation: "direct",
          value: "",
          score: 0,
          confidence: CONFIDENCE.LOW,
          ambiguous: true,
          requiresConfirmation: true,
          status: "unmatched",
          isConsent: false,
          source: "groq",
          reason: "No mapping returned by Groq.",
        },
      };
    }

    const rawFields = Array.isArray(ai.profileFields)
      ? ai.profileFields
      : ai.profileField
      ? [ai.profileField]
      : [];
    const validatedFields = rawFields.filter((k) => typeof k === "string" && schemaSet.has(k));
    const operation = SUPPORTED_OPERATIONS.has(ai.operation) ? ai.operation : "direct";

    if (validatedFields.length === 0) {
      return {
        ...field,
        match: {
          profileFields: [],
          profileKey: null,
          operation,
          value: "",
          score: 0,
          confidence: CONFIDENCE.LOW,
          ambiguous: true,
          requiresConfirmation: true,
          status: "unmatched",
          isConsent: false,
          source: "groq",
          reason: ai.reason || "No matching profile field determined.",
        },
      };
    }

    const resolvedVal = resolveOperationValue(
      profile,
      { profileFields: validatedFields, operation, separator: ai.separator },
      field
    );

    const rawConf = Number(ai.confidence);
    const normConf = Number.isFinite(rawConf)
      ? rawConf > 1 && rawConf <= 100
        ? rawConf / 100
        : Math.max(0, Math.min(1, rawConf))
      : 0;
    const confidence = categorizeConfidence(normConf);
    const ambiguous = ai.status === "ambiguous" || confidence !== CONFIDENCE.HIGH;

    return {
      ...field,
      match: {
        profileFields: validatedFields,
        profileKey: validatedFields.join(" + "),
        primaryPath: validatedFields[0],
        operation,
        separator: ALLOWED_SEPARATORS.has(ai.separator) ? ai.separator : " ",
        value: resolvedVal ?? "",
        score: Math.round(normConf * 100),
        confidence,
        ambiguous,
        requiresConfirmation: ambiguous || !resolvedVal,
        status: !resolvedVal ? "missing_value" : ai.status || (ambiguous ? "ambiguous" : "matched"),
        isConsent: false,
        source: "groq",
        reason: ai.reason || "",
        ...(ai.optionAliases ? { optionAliases: ai.optionAliases } : {}),
      },
    };
  });
}
