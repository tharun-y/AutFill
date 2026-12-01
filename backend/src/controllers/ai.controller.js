'use strict';

const https = require('https');
const { success, error } = require('../utils/response');

const VALID_PROFILE_KEYS = new Set([
  'firstName',
  'middleName',
  'lastName',
  'fullName',
  'dateOfBirth',
  'gender',
  'nationality',
  'maritalStatus',
  'primaryEmail',
  'secondaryEmail',
  'primaryPhone',
  'alternatePhone',
  'addressLine1',
  'addressLine2',
  'city',
  'state',
  'district',
  'country',
  'postalCode',
  'currentJobTitle',
  'company',
  'workExperience',
  'skills',
  'institution',
  'degree',
  'department',
  'specialization',
  'startYear',
  'graduationYear',
  'cgpa',
  'percentage',
  'school10thName',
  'school10thBoard',
  'school10thPassingYear',
  'school10thPercentage',
  'school12thName',
  'school12thBoard',
  'school12thStream',
  'school12thPassingYear',
  'school12thPercentage',
  'fatherName',
  'motherName',
  'linkedinUrl',
  'githubUrl',
  'portfolioUrl',
]);

function sanitizeMeta(value) {
  return String(value || '')
    .replace(/[\r\n\t"]/g, ' ')
    .trim()
    .slice(0, 200);
}

/**
 * POST /api/ai/classify-field
 *
 * Accepts HTML field metadata (label, placeholder, name attribute, type)
 * and returns a semantic field-type suggestion (e.g. "firstName", "primaryEmail").
 *
 * IMPORTANT: This endpoint NEVER receives or transmits actual profile values.
 * Only structural/metadata about the field is processed.
 *
 * If GROQ_API_KEY is not configured, falls back to a simple local heuristic.
 */
async function classifyField(req, res) {
  try {
    // Sanitise input — only accept metadata strings, never profile values
    const meta = {
      label: sanitizeMeta(req.body?.label),
      placeholder: sanitizeMeta(req.body?.placeholder),
      name: sanitizeMeta(req.body?.name),
      type: sanitizeMeta(req.body?.type || 'text'),
      id: sanitizeMeta(req.body?.id),
      autocomplete: sanitizeMeta(req.body?.autocomplete),
    };

    // Never classify sensitive fields
    if (isSensitiveField(meta)) {
      console.log('[ai] Sensitive field skipped by policy');
      return success(res, { suggestion: 'unknown', source: 'policy' });
    }

    const groqApiKey = process.env.GROQ_API_KEY;

    if (!groqApiKey || groqApiKey === 'your-groq-api-key-optional') {
      const suggestion = localClassify(meta);
      console.log(`[ai] Classified via local heuristic -> ${suggestion}`);
      return success(res, { suggestion, source: 'heuristic' });
    }

    // Build a minimal prompt — no profile data, only field metadata
    const prompt = `You are a form field classifier for an autofill browser extension.
Given the following HTML field metadata, return a single camelCase semantic field name from this exact list:
${Array.from(VALID_PROFILE_KEYS).join(', ')}, unknown.

Field metadata:
- label: "${meta.label}"
- placeholder: "${meta.placeholder}"
- name attribute: "${meta.name}"
- type: "${meta.type}"
- id: "${meta.id}"
- autocomplete: "${meta.autocomplete}"

Respond with ONLY the single field name or unknown. No explanation.`;

    try {
      const raw = (await callGroq(groqApiKey, prompt)).trim();
      const suggestion = VALID_PROFILE_KEYS.has(raw) ? raw : 'unknown';
      console.log(`[ai] Classified via Groq -> ${suggestion}`);
      return success(res, { suggestion, source: 'groq' });
    } catch (groqErr) {
      console.warn('[ai] Groq unavailable, falling back to local heuristic:', groqErr.message);
      const suggestion = localClassify(meta);
      return success(res, { suggestion, source: 'heuristic-fallback' });
    }
  } catch (err) {
    console.error('[ai] classifyField error:', err.message);
    return error(res, 'Field classification failed', 500);
  }
}

// ─── Groq API caller ─────────────────────────────────────────────────────────

function callGroq(apiKey, prompt) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      model: 'llama-3.1-8b-instant',
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 20,
      temperature: 0,
    });

    const options = {
      hostname: 'api.groq.com',
      path: '/openai/v1/chat/completions',
      method: 'POST',
      timeout: 8000,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'Content-Length': Buffer.byteLength(body),
      },
    };

    const req = https.request(options, (resp) => {
      let data = '';
      resp.on('data', (chunk) => { data += chunk; });
      resp.on('end', () => {
        if (resp.statusCode && resp.statusCode >= 400) {
          return reject(new Error(`Groq API returned HTTP ${resp.statusCode}`));
        }
        try {
          const parsed = JSON.parse(data);
          const content = parsed?.choices?.[0]?.message?.content;
          if (!content) return reject(new Error('Empty Groq response'));
          resolve(content);
        } catch (e) {
          reject(e);
        }
      });
    });

    req.on('timeout', () => {
      req.destroy(new Error('Groq API request timed out'));
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

// ─── Local heuristic classifier ───────────────────────────────────────────────

function isSensitiveField({ label, placeholder, name, type, id, autocomplete }) {
  const t = type.toLowerCase();
  const ac = autocomplete.toLowerCase();
  if (t === 'password' || ac === 'current-password' || ac === 'new-password' || ac === 'one-time-code' || ac === 'cc-csc' || ac === 'cc-number' || ac === 'cc-exp') {
    return true;
  }
  const combined = `${label} ${placeholder} ${name} ${id}`.toLowerCase();
  return /\b(password|passcode|otp|captcha|recaptcha|hcaptcha|turnstile|cvv|cvc|csrf)\b|\b(card.?number|credit.?card|one.?time)\b/.test(combined);
}

function localClassify({ label, placeholder, name, type, id, autocomplete }) {
  const text = [label, placeholder, name, id, autocomplete]
    .join(' ')
    .toLowerCase();

  if (isSensitiveField({ label, placeholder, name, type, id, autocomplete })) return 'unknown';
  if (autocomplete === 'email' || type === 'email' || /\bemail\b/.test(text)) return 'primaryEmail';
  if (autocomplete === 'tel' || type === 'tel' || /\b(phone|mobile|tel)\b/.test(text)) return 'primaryPhone';
  if (/\bfather/.test(text)) return 'fatherName';
  if (/\bmother/.test(text)) return 'motherName';
  if (/\bfirst.?name\b/.test(text) || autocomplete === 'given-name') return 'firstName';
  if (/\blast.?name\b/.test(text) || autocomplete === 'family-name') return 'lastName';
  if (/\bfull.?name\b/.test(text) || autocomplete === 'name') return 'fullName';
  if (/\bcompany\b|\borganiz/.test(text) || autocomplete === 'organization') return 'company';
  if (/\bjob.?title\b|\boccupation\b|\bdesignation\b/.test(text) || autocomplete === 'organization-title') return 'currentJobTitle';
  if (/\baddress.?(line)?\b/.test(text) || autocomplete === 'street-address') return 'addressLine1';
  if (/\bcity\b|\btown\b/.test(text) || autocomplete === 'address-level2') return 'city';
  if (/\bstate\b|\bprovince\b/.test(text) || autocomplete === 'address-level1') return 'state';
  if (/\bzip\b|\bpostal\b|\bpin.?code\b/.test(text) || autocomplete === 'postal-code') return 'postalCode';
  if (/\bcountry\b/.test(text) || autocomplete === 'country') return 'country';
  if (/\blinkedin\b/.test(text)) return 'linkedinUrl';
  if (/\bgithub\b/.test(text)) return 'githubUrl';
  if (/\bwebsite\b|\bportfolio\b|\burl\b/.test(text) || type === 'url') return 'portfolioUrl';
  if (/\bbirth\b|\bdob\b/.test(text) || autocomplete === 'bday') return 'dateOfBirth';
  if (/\bgender\b|\bsex\b/.test(text)) return 'gender';

  return 'unknown';
}

module.exports = { classifyField };
