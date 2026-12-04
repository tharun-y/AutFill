'use strict';

const crypto = require('crypto');
const mongoose = require('mongoose');
const FieldMapping = require('../models/FieldMapping');

const CACHE_VERSION = 3; // increase to ignore everything saved before
const MIN_CONFIDENCE = 0.75;
const MAX_KEY_OPTIONS = 25; // longer option lists (countries, years) are ignored in the key
const DAY = 24 * 60 * 60 * 1000;
const MATCH_TTL = 90 * DAY;
const NO_MATCH_TTL = 7 * DAY;

/**
 * The profile paths every user has (mirrors createEmptyProfile in
 * profile.schema.js). Update this list when you add profile fields.
 */
const SECTIONS = {
  basic: 'firstName middleName lastName fullName username dateOfBirth:date gender nationality maritalStatus',
  contact: 'primaryEmail:email secondaryEmail:email primaryPhone:phone alternatePhone:phone',
  address: 'houseNo street landmark addressLine1 addressLine2 permanentAddress shippingAddress billingAddress city state district country postalCode:number fullAddress deliveryInstructions',
  education: 'institution degree department specialization startYear:number graduationYear:number cgpa:number percentage:number rollNumber activeBacklogs:number',
  school10th: 'schoolName board passingYear:number percentage:number cgpa:number',
  school12th: 'schoolName board stream passingYear:number percentage:number cgpa:number',
  professional: 'currentJobTitle company employmentType workExperience:number relevantExperience:number currentCtc:number expectedCtc:number noticePeriod preferredWorkLocations:array workModePreference willingToRelocate workAuthorization languagesKnown:array skills:array summary',
  family: 'fatherName motherName',
  online: 'linkedinUrl:url githubUrl:url portfolioUrl:url website:url leetcodeUrl:url hackerrankUrl:url codechefUrl:url codeforcesUrl:url kaggleUrl:url stackoverflowUrl:url resumeUrl:url',
};

const STANDARD_SCHEMA = Object.entries(SECTIONS)
  .flatMap(([category, list]) =>
    list.split(' ').map((item) => {
      const [key, valueType = 'text'] = item.split(':');
      return { path: `${category}.${key}`, key, category, label: key, valueType, hasValue: true };
    })
  )
  .concat({ path: 'derived.age', key: 'age', category: 'derived', label: 'age', valueType: 'number', hasValue: true });

const STANDARD_PATHS = new Set(STANDARD_SCHEMA.map((s) => s.path));

/** Lowercase, remove *, :, ?, !, . noise and extra spaces. */
const n = (v) =>
  String(v ?? '')
    .toLowerCase()
    .replace(/[*:?!.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const hasLongOptions = (f) => (f.options || []).length > MAX_KEY_OPTIONS;

const optionsPart = (f) =>
  hasLongOptions(f)
    ? ['long-list'] // countries, years: the list itself says nothing about meaning
    : (f.options || []).map((o) => [n(o.label), n(o.value)]).sort();

/**
 * Field-wise key. Only the input's own details are used:
 * no website, URL, path, id, page text or position. Case-insensitive.
 */
function fingerprint(f) {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify([
        CACHE_VERSION,
        n(f.label), n(f.questionText), n(f.placeholder),
        n(f.type), n(f.controlType), n(f.autocomplete), n(f.name),
        n(f.groupLabel), n(f.fieldsetLegend),
        optionsPart(f),
      ])
    )
    .digest('hex');
}

/** Splits fields into saved answers and fields that still need Groq. */
async function lookup(fields, hasCustomFields) {
  const items = fields.map((field) => ({ field, key: fingerprint(field) }));
  let docs = [];
  try {
    const keys = [...new Set(items.map((i) => i.key))];
    if (keys.length) {
      // trusted(): these operators are ours, so sanitizeFilter must not rewrite them
      docs = await FieldMapping.find({
        fingerprint: mongoose.trusted({ $in: keys }),
        expiresAt: mongoose.trusted({ $gt: new Date() }),
      }).lean();
    }
  } catch (err) {
    console.warn('[fieldCache] lookup failed, using Groq:', err.message);
  }

  const byKey = new Map(docs.map((d) => [d.fingerprint, d]));
  const cached = [];
  const missing = [];
  const usedKeys = [];

  for (const item of items) {
    const doc = byKey.get(item.key);
    const matched = Boolean(doc?.profileFields?.length);
    // A saved "no match" may be wrong for someone who has custom profile fields
    if (!doc || (!matched && hasCustomFields)) {
      missing.push(item);
      continue;
    }
    usedKeys.push(item.key);
    cached.push({
      websiteFieldId: item.field.websiteFieldId,
      profileFields: doc.profileFields,
      profileField: doc.profileFields[0] || null,
      operation: doc.operation,
      ...(doc.operation === 'concatenate' ? { separator: doc.separator } : {}),
      confidence: doc.confidence,
      status: matched ? 'matched' : 'unmatched',
      reason: 'Reused shared mapping.',
      ...(doc.optionAliases ? { optionAliases: doc.optionAliases } : {}),
    });
  }

  if (usedKeys.length) {
    FieldMapping.updateMany(
      { fingerprint: mongoose.trusted({ $in: [...new Set(usedKeys)] }) },
      { $inc: { hits: 1 } }
    )
      .exec()
      .catch(() => {});
  }
  return { cached, missing };
}

/** Saves fresh Groq answers: confident matches and clear "no match" results. */
async function save(missing, mappings, hasCustomFields) {
  const byId = new Map(mappings.map((m) => [m.websiteFieldId, m]));
  const operations = [];
  const seen = new Set(); // identical fields on one form share one key

  for (const { field, key } of missing) {
    const m = byId.get(field.websiteFieldId);
    if (!m || seen.has(key)) continue;

    const matched =
      m.status === 'matched' &&
      m.confidence >= MIN_CONFIDENCE &&
      m.profileFields.length > 0 &&
      m.profileFields.every((p) => STANDARD_PATHS.has(p)); // standard paths are valid for every user
    // "No match" is only trusted when the user has no custom fields
    const noMatch = !hasCustomFields && m.status === 'unmatched' && m.profileFields.length === 0;
    if (!matched && !noMatch) continue;

    seen.add(key);
    operations.push({
      updateOne: {
        filter: { fingerprint: key },
        update: {
          $set: {
            label: field.label,
            profileFields: m.profileFields,
            operation: m.operation,
            separator: m.separator,
            confidence: m.confidence,
            // aliases from a long option list would not fit another site's list
            optionAliases: hasLongOptions(field) ? null : m.optionAliases || null,
            expiresAt: new Date(Date.now() + (matched ? MATCH_TTL : NO_MATCH_TTL)),
          },
        },
        upsert: true,
      },
    });
  }

  if (!operations.length) return;
  try {
    await FieldMapping.bulkWrite(operations, { ordered: false });
  } catch (err) {
    console.warn('[fieldCache] save failed:', err.message);
  }
}

module.exports = { lookup, save, fingerprint, STANDARD_SCHEMA, STANDARD_PATHS };