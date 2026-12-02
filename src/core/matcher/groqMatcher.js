/**
 * AutFill Groq Contextual Batch Matcher
 * Sends ONLY ambiguous/unmatched fields + safe metadata (never personal profile values)
 * in a single batched backend request, caches identical form structures, and enforces
 * hard local validation on returned mappings.
 */

import { FIELD_DICTIONARY } from "../mapping/fieldDictionary.js";
import { API_ENDPOINTS } from "../../shared/constants/api.js";
import { authorizedFetch } from "../../shared/utils/authFetch.js";
import { applyValidatedAiMapping, resolveProfileValue } from "./engine.js";
import { matchOption } from "./optionMatcher.js";

const CACHE_TTL_MS = 10 * 60 * 1000;
const memoryCache = new Map();

function buildFormSignature(ambiguousFields, profileFields) {
  const fSig = ambiguousFields
    .map((f) =>
      [
        f.websiteFieldId,
        f.label,
        f.name,
        f.id,
        f.type,
        f.controlType,
        f.autocomplete,
        f.sectionTitle,
        f.nearbyHeading,
      ].join("|")
    )
    .join("||");
  const pSig = profileFields
    .filter((p) => p.hasValue)
    .map((p) => p.key)
    .sort()
    .join(",");
  return `${fSig}::${pSig}`;
}

async function getCachedMappings(signature) {
  const mem = memoryCache.get(signature);
  if (mem && Date.now() - mem.ts < CACHE_TTL_MS) {
    return mem.mappings;
  }
  if (typeof chrome !== "undefined" && chrome.storage?.session) {
    try {
      const store = await chrome.storage.session.get(["groqMatchCache"]);
      const entry = store?.groqMatchCache?.[signature];
      if (entry && Date.now() - entry.ts < CACHE_TTL_MS) {
        memoryCache.set(signature, entry);
        return entry.mappings;
      }
    } catch {
      // ignore storage errors
    }
  }
  return null;
}

async function setCachedMappings(signature, mappings) {
  const entry = { ts: Date.now(), mappings };
  memoryCache.set(signature, entry);
  if (typeof chrome !== "undefined" && chrome.storage?.session) {
    try {
      const store = await chrome.storage.session.get(["groqMatchCache"]);
      const prev = store?.groqMatchCache || {};
      const keys = Object.keys(prev);
      if (keys.length > 15) {
        delete prev[keys[0]];
      }
      prev[signature] = entry;
      await chrome.storage.session.set({ groqMatchCache: prev });
    } catch {
      // ignore storage errors
    }
  }
}

/**
 * Resolve ambiguous or unmatched fields in a single batched Groq API request via backend.
 *
 * @param {Array} localFields - output of matchFields()
 * @param {object} profile - decrypted user profile (values NEVER sent to backend)
 * @param {string|null} accessToken
 * @param {object} [pageMeta]
 * @returns {Promise<{ fields: Array, source: string }>}
 */
function needsGroqResolution(field) {
  if (field.match?.status === "skipped" || field.match?.isConsent) {
    return false;
  }
  if (field.match?.ambiguous || !field.match?.profileKey || field.match?.confidence !== "high") {
    return true;
  }
  // Also leverage the single batched Groq call when a matched dropdown/radio has options
  // that local optionMatcher couldn't resolve (e.g., non-standard option labels)
  if (
    Array.isArray(field.options) &&
    field.options.length > 0 &&
    field.match?.value &&
    ["select-one", "radio-group", "custom-dropdown"].includes(field.controlType)
  ) {
    const optRes = matchOption(field.match.value, field.options);
    if (!optRes.matchedOption) return true;
  }
  return false;
}

export async function resolveAmbiguousFieldsWithGroq(
  localFields,
  profile,
  accessToken,
  pageMeta = {}
) {
  if (!Array.isArray(localFields) || localFields.length === 0 || !accessToken) {
    return { fields: localFields, source: "local" };
  }

  const ambiguousFields = localFields.filter(needsGroqResolution);

  if (ambiguousFields.length === 0) {
    console.log("[groqMatcher] All fields & options resolved locally with high confidence; skipping Groq call");
    return { fields: localFields, source: "local" };
  }

  // Only tell backend which profile keys exist and whether they are populated — NEVER values!
  const profileFields = Object.entries(FIELD_DICTIONARY)
    .map(([key, def]) => ({
      key,
      type: def.dataType || "text",
      hasValue: Boolean(resolveProfileValue(profile, key)),
    }))
    .filter((p) => p.hasValue);

  const signature = buildFormSignature(ambiguousFields, profileFields);
  const cached = await getCachedMappings(signature);
  if (cached) {
    console.log("[groqMatcher] Reusing cached Groq batch mappings");
    return {
      fields: mergeBatchMappings(localFields, cached, profile),
      source: "cache",
    };
  }

  const matchedSiblings = localFields
    .filter((f) => f.match?.profileKey && f.match?.confidence === "high")
    .map((f) => ({
      label: f.label,
      profileField: f.match.profileKey,
      ...(f.sectionTitle ? { sectionTitle: f.sectionTitle } : {}),
    }));

  const payloadFields = ambiguousFields.map((f) => {
    const out = {
      websiteFieldId: f.websiteFieldId || `field_${f.index}`,
      label: f.label || "",
      type: f.type || "text",
    };
    if (f.controlType && f.controlType !== f.type) out.controlType = f.controlType;
    if (f.id) out.id = f.id;
    if (f.name) out.name = f.name;
    if (f.placeholder) out.placeholder = f.placeholder;
    if (f.autocomplete) out.autocomplete = f.autocomplete;
    if (f.ariaLabel && f.ariaLabel !== f.label) out.ariaLabel = f.ariaLabel;
    if (f.ariaDescription) out.ariaDescription = f.ariaDescription;
    if (f.required) out.required = true;
    if (f.pattern) out.pattern = f.pattern;
    if (f.inputMode) out.inputMode = f.inputMode;
    if (f.nearbyHeading) out.nearbyHeading = f.nearbyHeading;
    if (f.sectionTitle) out.sectionTitle = f.sectionTitle;
    if (f.surroundingText) out.surroundingText = f.surroundingText;
    if (Array.isArray(f.options) && f.options.length > 0) out.options = f.options.slice(0, 40);
    return out;
  });

  try {
    console.log(`[groqMatcher] Sending batch of ${payloadFields.length} ambiguous fields to backend`);
    const res = await authorizedFetch(
      API_ENDPOINTS.AI.MATCH_FIELDS,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fields: payloadFields,
          formContext: {
            pageTitle: pageMeta?.title || "",
            matchedSiblings,
          },
          profileFields,
        }),
      },
      accessToken
    );

    if (!res.ok) {
      console.warn(`[groqMatcher] Backend returned status=${res.status}; keeping local matches`);
      return { fields: localFields, source: "local-fallback" };
    }

    const json = await res.json().catch(() => ({}));
    const mappings = json?.data?.mappings;
    if (!Array.isArray(mappings)) {
      return { fields: localFields, source: "local-fallback" };
    }

    await setCachedMappings(signature, mappings);
    const merged = mergeBatchMappings(localFields, mappings, profile);
    return { fields: merged, source: json?.data?.source || "groq" };
  } catch (err) {
    console.warn("[groqMatcher] Batch matching error, falling back locally:", err?.message || err);
    return { fields: localFields, source: "local-fallback" };
  }
}

function mergeBatchMappings(localFields, mappings, profile) {
  const byId = new Map(mappings.map((m) => [m.websiteFieldId, m]));
  return localFields.map((field) => {
    const wid = field.websiteFieldId || `field_${field.index}`;
    const aiMapping = byId.get(wid);
    if (!aiMapping) return field;
    return applyValidatedAiMapping(field, aiMapping, profile);
  });
}
