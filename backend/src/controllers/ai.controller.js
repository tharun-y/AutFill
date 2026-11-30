'use strict';

const https = require('https');
const { success, error } = require('../utils/response');

/**
 * POST /api/ai/classify-field
 *
 * Accepts HTML field metadata (label, placeholder, name attribute, type)
 * and returns a semantic field-type suggestion (e.g. "firstName", "email").
 *
 * IMPORTANT: This endpoint NEVER receives or transmits actual profile values.
 * Only structural/metadata about the field is processed.
 *
 * If GROQ_API_KEY is not configured, falls back to a simple local heuristic.
 */
async function classifyField(req, res) {
  try {
    // Sanitise input — only accept metadata fields, never profile values
    const {
      label = '',
      placeholder = '',
      name = '',
      type = 'text',
      id = '',
      autocomplete = '',
    } = req.body;

    const groqApiKey = process.env.GROQ_API_KEY;

    if (!groqApiKey || groqApiKey === 'your-groq-api-key-optional') {
      // Fallback: local heuristic classifier
      const suggestion = localClassify({ label, placeholder, name, type, id, autocomplete });
      return success(res, { suggestion, source: 'heuristic' });
    }

    // Build a minimal prompt — no profile data, only field metadata
    const prompt = `You are a form field classifier for an autofill browser extension.
Given the following HTML field metadata, return a single camelCase semantic field name from this list:
firstName, lastName, fullName, email, phone, address, city, state, postalCode, country,
company, jobTitle, website, dateOfBirth, gender, username, password, creditCardNumber,
creditCardExpiry, creditCardCvv, unknown.

Field metadata:
- label: "${label}"
- placeholder: "${placeholder}"  
- name attribute: "${name}"
- type: "${type}"
- id: "${id}"
- autocomplete: "${autocomplete}"

Respond with ONLY the camelCase field name. No explanation.`;

    const suggestion = await callGroq(groqApiKey, prompt);
    return success(res, { suggestion: suggestion.trim(), source: 'groq' });
  } catch (err) {
    console.error('classifyField error:', err.message);
    return error(res, 'Field classification failed', 500);
  }
}

// ─── Groq API caller ─────────────────────────────────────────────────────────

function callGroq(apiKey, prompt) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      model: 'llama3-8b-8192',
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 20,
      temperature: 0,
    });

    const options = {
      hostname: 'api.groq.com',
      path: '/openai/v1/chat/completions',
      method: 'POST',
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

    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

// ─── Local heuristic classifier ───────────────────────────────────────────────

function localClassify({ label, placeholder, name, type, id, autocomplete }) {
  const text = [label, placeholder, name, id, autocomplete]
    .join(' ')
    .toLowerCase();

  if (autocomplete === 'email' || type === 'email' || /\bemail\b/.test(text)) return 'email';
  if (autocomplete === 'tel' || type === 'tel' || /\b(phone|mobile|tel)\b/.test(text)) return 'phone';
  if (/\bfirst.?name\b/.test(text) || autocomplete === 'given-name') return 'firstName';
  if (/\blast.?name\b/.test(text) || autocomplete === 'family-name') return 'lastName';
  if (/\bfull.?name\b/.test(text) || autocomplete === 'name') return 'fullName';
  if (/\bcompany\b|\borganiz/.test(text) || autocomplete === 'organization') return 'company';
  if (/\bjob.?title\b|\boccupation\b/.test(text) || autocomplete === 'organization-title') return 'jobTitle';
  if (/\baddress.?(line)?\b/.test(text) || autocomplete === 'street-address') return 'address';
  if (/\bcity\b|\btown\b/.test(text) || autocomplete === 'address-level2') return 'city';
  if (/\bstate\b|\bprovince\b/.test(text) || autocomplete === 'address-level1') return 'state';
  if (/\bzip\b|\bpostal\b/.test(text) || autocomplete === 'postal-code') return 'postalCode';
  if (/\bcountry\b/.test(text) || autocomplete === 'country') return 'country';
  if (/\bwebsite\b|\burl\b/.test(text) || type === 'url') return 'website';
  if (/\bbirth\b|\bdob\b/.test(text) || autocomplete === 'bday') return 'dateOfBirth';
  if (/\busername\b|\buser.?name\b/.test(text) || autocomplete === 'username') return 'username';
  if (type === 'password' || autocomplete === 'current-password') return 'password';
  if (/\bcard.?number\b|\bcredit.?card\b/.test(text) || autocomplete === 'cc-number') return 'creditCardNumber';
  if (/\bexpir/.test(text) || autocomplete === 'cc-exp') return 'creditCardExpiry';
  if (/\bcvv\b|\bcvc\b|\bsecurity.?code\b/.test(text) || autocomplete === 'cc-csc') return 'creditCardCvv';

  return 'unknown';
}

module.exports = { classifyField };
