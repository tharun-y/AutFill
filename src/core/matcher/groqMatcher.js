/**
 * AutFill Single-Request Groq Matcher Client
 *
 * Exact Workflow:
 * - Never performs local keyword/similarity matching.
 * - Dynamically retrieves profile field schema (paths/types/hasValue ONLY — ZERO values).
 * - Sends ALL non-sensitive detected website fields + complete profile schema in ONE Groq request.
 * - Never silently splits/batches if the form exceeds model limits; reports the limit error cleanly.
 */

import { API_ENDPOINTS } from "../../shared/constants/api.js";
import { authorizedFetch } from "../../shared/utils/authFetch.js";
import {
  extractProfileSchema,
  applyGroqMappings,
  isConsentField,
  isSensitiveField,
} from "./engine.js";

const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_SINGLE_REQUEST_PAYLOAD_CHARS = 95000;
const memoryCache = new Map();

function buildFormSignature(fields, profileSchema, pageMeta = {}) {
  let pageOriginPath = "";
  if (pageMeta?.url) {
    try {
      const u = new URL(pageMeta.url);
      pageOriginPath = `${u.origin}${u.pathname}`;
    } catch {
      pageOriginPath = String(pageMeta.url).slice(0, 120);
    }
  }
  const fSig = fields
    .map((f) =>
      [
        f.websiteFieldId,
        f.frameId ?? 0,
        f.label,
        f.name,
        f.id,
        f.type,
        f.controlType,
        f.autocomplete,
        f.placeholder,
        f.sectionTitle,
        f.nearbyHeading,
        Array.isArray(f.options)
          ? f.options.map((o) => `${o?.value ?? ""}:${o?.label ?? ""}`).join(";")
          : "",
      ].join("|")
    )
    .join("||");
  const pSig = profileSchema
    .filter((p) => p.hasValue)
    .map((p) => p.path)
    .sort()
    .join(",");
  return `autfill-single-v1::${pageOriginPath}::${fSig}::${pSig}`;
}

async function getCachedMappings(signature) {
  const mem = memoryCache.get(signature);
  if (mem && Date.now() - mem.ts < CACHE_TTL_MS) return mem.mappings;
  if (typeof chrome !== "undefined" && chrome.storage?.session) {
    try {
      const store = await chrome.storage.session.get(["groqMatchCache"]);
      const entry = store?.groqMatchCache?.[signature];
      if (entry && Date.now() - entry.ts < CACHE_TTL_MS) {
        memoryCache.set(signature, entry);
        return entry.mappings;
      }
    } catch {
      // ignore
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
      if (keys.length > 15) delete prev[keys[0]];
      prev[signature] = entry;
      await chrome.storage.session.set({ groqMatchCache: prev });
    } catch {
      // ignore
    }
  }
}

/**
 * Send all detected form fields and the complete dynamic profile schema
 * in ONE SINGLE request to Groq via the authenticated backend.
 */
export async function matchFormWithGroq(
  detectedFields,
  profile,
  accessToken,
  pageMeta = {},
  { bypassCache = false } = {}
) {
  const fields = Array.isArray(detectedFields) ? detectedFields : [];
  const profileSchema = extractProfileSchema(profile);
  const validSchemaKeys = new Set(profileSchema.flatMap((s) => [s.path, s.key]));

  if (fields.length === 0) {
    return { fields: [], source: "empty", profileSchema, groqRequestCount: 0 };
  }

  const sendableFields = fields.filter((f) => !isSensitiveField(f) && !isConsentField(f));

  if (sendableFields.length === 0) {
    return {
      fields: applyGroqMappings(fields, [], profile, validSchemaKeys),
      source: "policy",
      profileSchema,
      groqRequestCount: 0,
    };
  }

  if (!accessToken) {
    throw new Error("Authentication required before calling Groq matcher.");
  }

  const signature = buildFormSignature(sendableFields, profileSchema, pageMeta);
  if (!bypassCache) {
    const cached = await getCachedMappings(signature);
    if (cached) {
      return {
        fields: applyGroqMappings(fields, cached, profile, validSchemaKeys),
        source: "cache",
        profileSchema,
        groqRequestCount: 0,
      };
    }
  }

  const payloadFields = sendableFields.map((f) => {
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
    if (f.questionText && f.questionText !== f.label) out.questionText = f.questionText;
    if (f.groupLabel && f.groupLabel !== f.label) out.groupLabel = f.groupLabel;
    if (f.parentLabel && f.parentLabel !== f.label) out.parentLabel = f.parentLabel;
    if (f.fieldsetLegend) out.fieldsetLegend = f.fieldsetLegend;
    if (f.nearbyHeading) out.nearbyHeading = f.nearbyHeading;
    if (f.sectionTitle) out.sectionTitle = f.sectionTitle;
    if (f.surroundingText) out.surroundingText = f.surroundingText;
    if (f.required) out.required = true;
    if (f.multiple) out.multiple = true;
    if (Array.isArray(f.options) && f.options.length > 0) {
      out.options = f.options.slice(0, 60).map((o) => ({ label: o.label, value: o.value }));
    }
    return out;
  });

  const requestBody = JSON.stringify({
    fields: payloadFields,
    profileSchema,
    formContext: {
      pageTitle: pageMeta?.title || "",
      pageUrl: pageMeta?.url || "",
    },
  });

  // Never silently split or batch if the single request exceeds limits
  if (requestBody.length > MAX_SINGLE_REQUEST_PAYLOAD_CHARS) {
    throw new Error(
      `This form (${payloadFields.length} fields, ${requestBody.length} chars) exceeds the single-request Groq payload limit. Splitting into batches is disabled by design.`
    );
  }

  console.log(`[groqMatcher] Sending ONE Groq request with ${payloadFields.length} fields and ${profileSchema.length} schema keys`);
  const res = await authorizedFetch(
    API_ENDPOINTS.AI.MATCH_FIELDS,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: requestBody,
    },
    accessToken
  );

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.message || `Groq matching request failed (HTTP ${res.status}).`);
  }

  const mappings = json?.data?.mappings;
  if (!Array.isArray(mappings)) {
    throw new Error("Groq returned an invalid response structure.");
  }

  await setCachedMappings(signature, mappings);

  return {
    fields: applyGroqMappings(fields, mappings, profile, validSchemaKeys),
    source: json?.data?.source || "groq",
    model: json?.data?.model,
    profileSchema,
    groqRequestCount: 1,
  };
}
