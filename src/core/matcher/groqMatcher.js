/**
 * AutFill Groq Matcher Client with a field-wise local cache
 *
 * Workflow:
 * - Each field gets a fingerprint made ONLY from the input's own details
 *   (label, placeholder, type, options ...). No website, URL or page path.
 * - Same field on any site: the saved mapping is reused, no request at all.
 * - New fields: sent together in ONE request to the server, which checks the
 *   shared MongoDB cache first and asks Groq only for true misses.
 * - "No match" answers are remembered for 7 days (or until the profile gains
 *   new field paths).
 * - Saved data holds fingerprints and profile PATHS only, never profile values.
 */
import { API_ENDPOINTS } from "../../shared/constants/api.js";
import { authorizedFetch } from "../../shared/utils/authFetch.js";
import {
  extractProfileSchema,
  applyGroqMappings,
  isConsentField,
  isSensitiveField,
} from "./engine.js";

const STORE_KEY = "autfillFieldMappings";
const STORE_VERSION = 4; // increase to ignore everything saved before
const MAX_SAVED_MAPPINGS = 3000;
const MAX_KEY_OPTIONS = 25; // longer option lists (countries, years) are ignored in the key
const MIN_SAVE_CONFIDENCE = 0.75;
const NO_MATCH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SINGLE_REQUEST_PAYLOAD_CHARS = 95000;

const memoryStore = {}; // used when chrome.storage is unavailable (tests)
let writeQueue = Promise.resolve();

const storageArea = () => (typeof chrome !== "undefined" ? chrome.storage?.local : null);

async function readStore() {
  const area = storageArea();
  if (!area) return { ...memoryStore };
  try {
    const data = await area.get([STORE_KEY]);
    return data?.[STORE_KEY] || {};
  } catch (err) {
    console.warn("[groqMatcher] Could not read saved mappings:", err?.message || err);
    return {};
  }
}

// Writes run one at a time so parallel runs do not overwrite each other
function updateStore(mutate) {
  writeQueue = writeQueue
    .then(async () => {
      const store = await readStore();

      // Drop entries saved by older versions (their keys were website-wise)
      for (const k of Object.keys(store)) {
        if (store[k]?.v !== STORE_VERSION) delete store[k];
      }

      mutate(store);

      const keys = Object.keys(store);
      if (keys.length > MAX_SAVED_MAPPINGS) {
        keys
          .sort((x, y) => store[x].usedAt - store[y].usedAt)
          .slice(0, keys.length - MAX_SAVED_MAPPINGS)
          .forEach((k) => delete store[k]);
      }

      const area = storageArea();
      if (area) {
        await area.set({ [STORE_KEY]: store });
      } else {
        Object.keys(memoryStore).forEach((k) => delete memoryStore[k]);
        Object.assign(memoryStore, store);
      }
    })
    .catch((err) => {
      console.warn("[groqMatcher] Could not save mappings:", err?.message || err);
    });
  return writeQueue;
}

/** Forget every saved mapping. (Mappings no longer belong to a site.) */
export function clearSavedMappings() {
  return updateStore((store) => {
    for (const key of Object.keys(store)) delete store[key];
  });
}

async function sha256(text) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Lowercase, remove *, :, ?, !, . noise and extra spaces. */
const norm = (v) =>
  String(v ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}+#]+/gu, " ")
    .trim();

const hasLongOptions = (f) => (f.options || []).length > MAX_KEY_OPTIONS;

const optionsPart = (f) =>
  hasLongOptions(f)
    ? ["long-list"] // countries, years: the list itself says nothing about meaning
    : (f.options || []).map((o) => [norm(o?.label), norm(o?.value)]).sort();

/**
 * Field-wise fingerprint. Only the input's own details are used:
 * no website, URL, path, id, page text or position. Case-insensitive.
 */
async function fingerprintFields(fields) {
  const result = [];
  for (const f of fields) {
    const base = JSON.stringify([
      STORE_VERSION,
      norm(f.name),
      norm(f.type),
      norm(f.controlType || f.type),
      norm(f.questionText || f.label),
      optionsPart(f),
    ]);
    result.push({ field: f, key: await sha256(base) });
  }
  return result;
}

const getWebsiteFieldId = (f) => f.websiteFieldId || `field_${f.index}`;

// A saved mapping is only reused while every profile path in it still exists
function restoreMapping(entry, field, validSchemaKeys, schemaId) {
  if (entry?.noMatch) {
    if (entry.schemaId !== schemaId || Date.now() - entry.savedAt > NO_MATCH_TTL_MS) return null;
    return {
      websiteFieldId: getWebsiteFieldId(field),
      profileFields: [],
      confidence: 0,
      status: "unmatched",
      reason: "No profile field matched earlier.",
    };
  }
  if (!entry || !entry.profileFields?.every((p) => validSchemaKeys.has(p))) return null;

  // Aliases must point at options that exist on THIS field
  let optionAliases = entry.optionAliases;
  if (optionAliases && field.options?.length) {
    const available = new Set(field.options.flatMap((o) => [String(o.label), String(o.value)]));
    optionAliases = Object.fromEntries(
      Object.entries(optionAliases).filter(([, target]) => available.has(String(target)))
    );
  }
  return {
    websiteFieldId: getWebsiteFieldId(field),
    profileFields: entry.profileFields,
    operation: entry.operation,
    separator: entry.separator,
    confidence: entry.confidence,
    status: "matched",
    reason: "Reused saved mapping.",
    ...(optionAliases && Object.keys(optionAliases).length ? { optionAliases } : {}),
  };
}

function toStoredEntry(mapping, field, validSchemaKeys) {
  const profileFields = Array.isArray(mapping?.profileFields)
    ? mapping.profileFields
    : mapping?.profileField
    ? [mapping.profileField]
    : [];
  let confidence = Number(mapping?.confidence) || 0;
  if (confidence > 1) confidence /= 100;
  if (
    profileFields.length === 0 ||
    !profileFields.every((p) => validSchemaKeys.has(p)) ||
    (mapping.status && mapping.status !== "matched") ||
    confidence < MIN_SAVE_CONFIDENCE
  ) {
    return null; // unsure results are asked again next time
  }
  return {
    v: STORE_VERSION,
    profileFields,
    operation: mapping.operation || "direct",
    separator: mapping.separator,
    confidence,
    // aliases from a long option list would not fit another site's list
    optionAliases: hasLongOptions(field) ? undefined : mapping.optionAliases,
    usedAt: Date.now(),
  };
}

/**
 * Match form fields: local field-wise cache first, then ONE request to the
 * server (shared MongoDB cache, then Groq) for the rest.
 * Pass { bypassCache: true } to ignore saved mappings and learn them again.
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

  const fingerprinted = await fingerprintFields(sendableFields);
  await writeQueue;
  const store = bypassCache ? {} : await readStore();

  const schemaId = await sha256(profileSchema.map((p) => p.path).sort().join(","));

  const savedMappings = [];
  const usedKeys = [];
  const unknown = [];
  for (const item of fingerprinted) {
    const entry = store[item.key];
    const restored =
      entry?.v === STORE_VERSION ? restoreMapping(entry, item.field, validSchemaKeys, schemaId) : null;
    if (restored) {
      savedMappings.push(restored);
      usedKeys.push(item.key);
    } else {
      unknown.push(item);
    }
  }

  if (usedKeys.length > 0) {
    await updateStore((s) => {
      for (const k of usedKeys) if (s[k]) s[k].usedAt = Date.now();
    });
  }

  const buildResult = (aiMappings, mongoMappings, extra) => ({
    fields: applyGroqMappings(fields, [...savedMappings, ...mongoMappings, ...aiMappings], profile, validSchemaKeys),
    profileSchema,
    savedCount: savedMappings.length,
    requestedCount: unknown.length,
    ...extra,
  });

  if (unknown.length === 0) {
    console.log(`[groqMatcher] All ${savedMappings.length} fields reused from local cache. No request.`);
    return buildResult([], [], { source: "cache", groqRequestCount: 0 });
  }

  // If the server cannot be reached, still fill what is already known
  const fail = (message) => {
    if (savedMappings.length === 0) throw new Error(message);
    console.warn(`[groqMatcher] ${message} Using ${savedMappings.length} saved mappings only.`);
    return buildResult([], [], { source: "cache", groqRequestCount: 0, warning: message });
  };

  if (!accessToken) {
    return fail("Authentication required before calling the matcher.");
  }

  const payloadFields = unknown.map(({ field: f }) => {
    const out = {
      websiteFieldId: getWebsiteFieldId(f),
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
    return fail(
      `This form (${payloadFields.length} new fields, ${requestBody.length} chars) exceeds the single-request payload limit. Splitting into batches is disabled by design.`
    );
  }

  console.log(
    `[groqMatcher] Reusing ${savedMappings.length} local mappings; sending ONE request with ${payloadFields.length} unknown fields to backend (which checks MongoDB first, then Groq only for true misses)`
  );

  let json;
  try {
    const res = await authorizedFetch(
      API_ENDPOINTS.AI.MATCH_FIELDS,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: requestBody,
      },
      accessToken
    );
    json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return fail(json?.message || `Field matching request failed (HTTP ${res.status}).`);
    }
  } catch (err) {
    return fail(err?.message || "Field matching request failed.");
  }

  const mappings = json?.data?.mappings;
  if (!Array.isArray(mappings)) {
    return fail("Matcher returned an invalid response structure.");
  }

  // Separate MongoDB cache hits from Groq responses
  const mongoMappings = [];
  const groqMappings = [];
  const byId = new Map(mappings.map((m) => [m.websiteFieldId, m]));
  
  for (const { field } of unknown) {
    const answer = byId.get(getWebsiteFieldId(field));
    if (answer) {
      // Check if this came from MongoDB cache (backend sets source or we can infer from reason)
      if (answer.reason && answer.reason.includes("Reused shared mapping")) {
        mongoMappings.push(answer);
      } else {
        groqMappings.push(answer);
      }
    }
  }

  await updateStore((s) => {
    for (const { field, key } of unknown) {
      const answer = byId.get(getWebsiteFieldId(field));
      const entry = toStoredEntry(answer, field, validSchemaKeys);
      if (entry) {
        s[key] = entry;
      } else if (answer?.status === "unmatched" && !answer.profileFields?.length) {
        s[key] = { v: STORE_VERSION, noMatch: true, schemaId, savedAt: Date.now(), usedAt: Date.now() };
      } else if (bypassCache) {
        delete s[key];
      }
    }
  });

  const responseSource = json?.data?.source || "groq";
  const actualGroqRequests = json?.data?.groqRequests ?? (responseSource === "mongodb" ? 0 : 1);
  
  console.log(
    `[groqMatcher] Response breakdown: local_cache=${savedMappings.length}, mongodb_cache=${mongoMappings.length}, groq_new=${groqMappings.length}, total_groq_requests=${actualGroqRequests}`
  );

  return buildResult(groqMappings, mongoMappings, {
    source: responseSource,
    model: json?.data?.model,
    groqRequestCount: actualGroqRequests,
  });
}