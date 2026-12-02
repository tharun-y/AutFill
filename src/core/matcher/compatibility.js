/**
 * AutFill Data-Type Compatibility & Hard Validation Rules
 * Prevents semantically or structurally incompatible mappings regardless of string similarity or AI output.
 */

export const DATA_TYPES = {
  EMAIL: "email",
  PHONE: "phone",
  POSTAL_CODE: "postalCode",
  ADDRESS: "address",
  LOCATION: "location",
  DATE: "date",
  URL: "url",
  NUMBER: "number",
  ENUM: "enum",
  NAME: "name",
  TEXT: "text",
};

const CONSENT_PATTERNS = [
  /\bterms\b/,
  /\bconditions\b/,
  /\bterms\s*(and|&)\s*conditions\b/,
  /\bprivacy\b/,
  /\bprivacy\s*policy\b/,
  /\bagree\b/,
  /\bconsent\b/,
  /\baccept\b/,
  /\bdeclaration\b/,
  /\bcertify\b/,
  /\bnewsletter\b/,
  /\bmarketing\b/,
  /\bpromotional\b/,
  /\bgdpr\b/,
  /\bdata\s*sharing\b/,
  /\bopt[\s-]?in\b/,
];

function norm(v) {
  return String(v || "")
    .toLowerCase()
    .replace(/['’`]+/g, "")
    .replace(/[?!*:;()[\]{}"]+/g, " ")
    .replace(/[_\-/\\.,]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Determine whether a checkbox/field is a consent/legal/marketing opt-in that must NEVER be auto-accepted.
 * @param {object} detectedField
 * @returns {boolean}
 */
export function isConsentField(detectedField) {
  if (!detectedField) return false;
  const controlType = (detectedField.controlType || detectedField.type || "").toLowerCase();
  if (controlType !== "checkbox" && controlType !== "checkbox-group") {
    return false;
  }
  const combined = norm(
    [
      detectedField.label,
      detectedField.ariaLabel,
      detectedField.ariaDescription,
      detectedField.name,
      detectedField.id,
      detectedField.surroundingText,
    ].join(" ")
  );
  return CONSENT_PATTERNS.some((re) => re.test(combined));
}

/**
 * Infer expected data types for a detected website form field from HTML attributes and text cues.
 * @param {object} detectedField
 * @returns {{ htmlType: string, inferredTypes: Set<string>, strictType: string|null }}
 */
export function inferWebsiteFieldTypes(detectedField) {
  const htmlType = (detectedField?.type || "text").toLowerCase();
  const inputMode = (detectedField?.inputMode || "").toLowerCase();
  const ac = norm(detectedField?.autocomplete || "");
  const labelText = norm(
    [
      detectedField?.label,
      detectedField?.ariaLabel,
      detectedField?.placeholder,
      detectedField?.name,
      detectedField?.id,
    ].join(" ")
  );

  const inferred = new Set();
  let strictType = null;

  // 1. Strict HTML input types & autocomplete signals
  if (htmlType === "email" || inputMode === "email" || ac === "email") {
    inferred.add(DATA_TYPES.EMAIL);
    strictType = DATA_TYPES.EMAIL;
  } else if (htmlType === "tel" || inputMode === "tel" || ac === "tel") {
    inferred.add(DATA_TYPES.PHONE);
    strictType = DATA_TYPES.PHONE;
  } else if (htmlType === "url" || inputMode === "url" || ac === "url") {
    inferred.add(DATA_TYPES.URL);
    strictType = DATA_TYPES.URL;
  } else if (htmlType === "date" || ac === "bday") {
    inferred.add(DATA_TYPES.DATE);
    strictType = DATA_TYPES.DATE;
  } else if (ac === "postal code") {
    inferred.add(DATA_TYPES.POSTAL_CODE);
    strictType = DATA_TYPES.POSTAL_CODE;
  } else if (ac === "street address" || ac === "address line1" || ac === "address line2") {
    inferred.add(DATA_TYPES.ADDRESS);
    strictType = DATA_TYPES.ADDRESS;
  }

  // 2. Semantic text cues (works even when websites use type="text")
  if (/\b(email|e mail|emailid)\b/.test(labelText)) {
    inferred.add(DATA_TYPES.EMAIL);
    strictType = strictType || DATA_TYPES.EMAIL;
  }
  if (/\b(phone|mobile|telephone|cell|contact number|whatsapp)\b/.test(labelText)) {
    inferred.add(DATA_TYPES.PHONE);
    strictType = strictType || DATA_TYPES.PHONE;
  }
  if (/\b(pin code|pincode|postal code|postalcode|zip code|zipcode|postcode|zip)\b/.test(labelText)) {
    inferred.add(DATA_TYPES.POSTAL_CODE);
    strictType = strictType || DATA_TYPES.POSTAL_CODE;
  }
  if (
    /\b(address|street|house no|flat no|door no|building|residential|shipping|delivery|billing|permanent|correspondence|apartment|landmark)\b/.test(
      labelText
    ) &&
    !/\bemail address\b/.test(labelText) &&
    !/\b(city|town|state|province|country|pin code|pincode|postal|zip)\b/.test(
      norm(detectedField?.label || "")
    )
  ) {
    inferred.add(DATA_TYPES.ADDRESS);
    if (!strictType) strictType = DATA_TYPES.ADDRESS;
  }
  if (/\b(city|town|state|province|district|county|country)\b/.test(labelText)) {
    inferred.add(DATA_TYPES.LOCATION);
  }
  if (/\b(date of birth|birth date|birthdate|birthday|dob)\b/.test(labelText)) {
    inferred.add(DATA_TYPES.DATE);
    strictType = strictType || DATA_TYPES.DATE;
  }
  if (/\b(linkedin|github|portfolio|website|url)\b/.test(labelText)) {
    inferred.add(DATA_TYPES.URL);
    strictType = strictType || DATA_TYPES.URL;
  }
  if (/\b(cgpa|gpa|percentage|marks|year|experience)\b/.test(labelText) || htmlType === "number") {
    inferred.add(DATA_TYPES.NUMBER);
  }
  if (
    (/\bage\b/.test(labelText) || /\bhow old\b/.test(labelText) || /\byears old\b/.test(labelText)) &&
    !/\b(page|stage|image|message|package|percentage|language|average|college|marriage|usage)\b/.test(labelText)
  ) {
    inferred.add(DATA_TYPES.NUMBER);
    strictType = strictType || DATA_TYPES.NUMBER;
  }
  if (/\b(gender|sex|marital|degree|qualification|board|stream)\b/.test(labelText)) {
    inferred.add(DATA_TYPES.ENUM);
  }
  if (/\b(name|surname|forename|father|mother)\b/.test(labelText)) {
    inferred.add(DATA_TYPES.NAME);
  }

  return { htmlType, inferredTypes: inferred, strictType };
}

/**
 * Hard data-type compatibility matrix.
 * Returns { compatible: boolean, reason: string|null }.
 *
 * @param {object} detectedField
 * @param {string} profileKey
 * @param {object} fieldDef - dictionary entry with dataType
 * @returns {{ compatible: boolean, reason: string|null }}
 */
export function checkDataTypeCompatibility(detectedField, profileKey, fieldDef) {
  if (!fieldDef) {
    return { compatible: false, reason: "Unknown profile field definition." };
  }

  if (isConsentField(detectedField)) {
    return { compatible: false, reason: "Consent/legal checkboxes require explicit manual approval." };
  }

  const profileType = fieldDef.dataType || DATA_TYPES.TEXT;
  const { htmlType, inferredTypes, strictType } = inferWebsiteFieldTypes(detectedField);

  // Strict HTML/semantic incompatibilities
  if (strictType === DATA_TYPES.EMAIL && profileType !== DATA_TYPES.EMAIL) {
    return { compatible: false, reason: `Field expects email, incompatible with ${profileType}.` };
  }
  if (profileType === DATA_TYPES.EMAIL && (strictType && strictType !== DATA_TYPES.EMAIL)) {
    return { compatible: false, reason: `Email profile field cannot map to ${strictType}.` };
  }

  if (strictType === DATA_TYPES.PHONE && profileType !== DATA_TYPES.PHONE) {
    return { compatible: false, reason: `Field expects phone number, incompatible with ${profileType}.` };
  }
  if (profileType === DATA_TYPES.PHONE && (strictType && strictType !== DATA_TYPES.PHONE)) {
    return { compatible: false, reason: `Phone profile field cannot map to ${strictType}.` };
  }

  if (strictType === DATA_TYPES.POSTAL_CODE && profileType !== DATA_TYPES.POSTAL_CODE) {
    return { compatible: false, reason: `Field expects postal/PIN code, incompatible with ${profileType}.` };
  }
  if (
    profileType === DATA_TYPES.POSTAL_CODE &&
    (inferredTypes.has(DATA_TYPES.PHONE) ||
      inferredTypes.has(DATA_TYPES.ADDRESS) ||
      inferredTypes.has(DATA_TYPES.EMAIL) ||
      inferredTypes.has(DATA_TYPES.NAME) ||
      htmlType === "tel" ||
      htmlType === "email")
  ) {
    return { compatible: false, reason: "Postal code cannot map to phone, address, email, or name." };
  }

  if (strictType === DATA_TYPES.ADDRESS && profileType !== DATA_TYPES.ADDRESS && profileType !== DATA_TYPES.LOCATION) {
    return { compatible: false, reason: `Field expects address, incompatible with ${profileType}.` };
  }
  if (
    profileType === DATA_TYPES.ADDRESS &&
    (strictType === DATA_TYPES.PHONE ||
      strictType === DATA_TYPES.POSTAL_CODE ||
      strictType === DATA_TYPES.EMAIL ||
      strictType === DATA_TYPES.URL ||
      strictType === DATA_TYPES.DATE ||
      htmlType === "tel" ||
      htmlType === "email" ||
      htmlType === "date" ||
      htmlType === "number")
  ) {
    return { compatible: false, reason: `Address cannot map to ${strictType || htmlType}.` };
  }

  if (strictType === DATA_TYPES.DATE && profileType !== DATA_TYPES.DATE) {
    return { compatible: false, reason: `Field expects date, incompatible with ${profileType}.` };
  }
  if (profileType === DATA_TYPES.DATE && strictType && strictType !== DATA_TYPES.DATE) {
    return { compatible: false, reason: `Date field cannot map to ${strictType}.` };
  }

  if (strictType === DATA_TYPES.URL && profileType !== DATA_TYPES.URL) {
    return { compatible: false, reason: `Field expects URL, incompatible with ${profileType}.` };
  }
  if (profileType === DATA_TYPES.URL && strictType && strictType !== DATA_TYPES.URL) {
    return { compatible: false, reason: `URL field cannot map to ${strictType}.` };
  }

  if (strictType === DATA_TYPES.NUMBER && profileType !== DATA_TYPES.NUMBER) {
    return { compatible: false, reason: `Field expects numeric value, incompatible with ${profileType}.` };
  }
  if (
    profileType === DATA_TYPES.NUMBER &&
    strictType &&
    strictType !== DATA_TYPES.NUMBER &&
    strictType !== DATA_TYPES.ENUM
  ) {
    return { compatible: false, reason: `Numeric field cannot map to ${strictType}.` };
  }

  // Country/State/City should not cross-map into street address/phone/email
  if (profileType === DATA_TYPES.LOCATION && (strictType === DATA_TYPES.PHONE || strictType === DATA_TYPES.EMAIL || strictType === DATA_TYPES.POSTAL_CODE)) {
    return { compatible: false, reason: `Location field cannot map to ${strictType}.` };
  }

  // Check control compatibility for radio/select vs free-text-only fields
  const controlType = (detectedField?.controlType || detectedField?.type || "text").toLowerCase();
  if (
    (controlType === "radio-group" || controlType === "radio") &&
    (profileType === DATA_TYPES.EMAIL || profileType === DATA_TYPES.PHONE || profileType === DATA_TYPES.ADDRESS || profileType === DATA_TYPES.URL)
  ) {
    return { compatible: false, reason: `Radio group is incompatible with ${profileType}.` };
  }

  return { compatible: true, reason: null };
}
