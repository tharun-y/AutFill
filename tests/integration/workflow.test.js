import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

import { extractProfileSchema, resolveOperationValue } from "../../src/core/matcher/engine.js";
import { matchFormWithGroq } from "../../src/core/matcher/groqMatcher.js";
import { saveProfile, loadProfile, setVaultMemoryStoreForTesting } from "../../src/core/storage/vault.js";
import { createEmptyProfile } from "../../src/shared/schemas/profile.schema.js";

const require = createRequire(import.meta.url);
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key-256-bit-minimum-length";
process.env.REFRESH_TOKEN_SECRET =
  process.env.REFRESH_TOKEN_SECRET || "test-refresh-secret-key-256-bit-min";
process.env.MONGODB_URI = process.env.MONGODB_URI || "mongodb://localhost:27017/autfill_test";

const { matchFieldsBatch, setGroqCallerForTesting } = require("../../backend/src/controllers/ai.controller.js");

function buildSampleProfile() {
  const p = createEmptyProfile();
  p.basic.firstName = "Tarun";
  p.basic.lastName = "Reddy";
  p.basic.dateOfBirth = "21/11/2005";
  p.basic.gender = "Male";
  p.contact.primaryEmail = "tarun@example.com";
  p.contact.primaryPhone = "9876543210";
  p.address.houseNo = "12-4";
  p.address.street = "MG Road";
  p.address.city = "Bengaluru";
  p.address.country = "India";
  p.professional.currentCtc = "8 LPA";
  p.professional.expectedCtc = "12 LPA";
  p.professional.noticePeriod = "30 Days";
  p.professional.workExperience = "2 years";
  p.professional.workModePreference = "Hybrid";
  p.professional.skills = ["React", "Node.js", "Python"];
  p.education = [
    {
      id: "edu1",
      institution: "NIT Warangal",
      degree: "B.Tech",
      department: "CSE",
      graduationYear: "2027",
      cgpa: "8.9",
      activeBacklogs: "0",
    },
  ];
  p.online.linkedinUrl = "https://linkedin.com/in/tarun";
  p.online.githubUrl = "https://github.com/tarun";
  p.custom = [{ key: "preferredShift", label: "Preferred Shift", value: "Day" }];
  return p;
}

function createContentHarness(rootElements, { shadowRoots = [] } = {}) {
  let listener = null;
  const elements = [...rootElements];
  const extraQuery = new Map();

  class FakeEvent {
    constructor(type, opts) {
      this.type = type;
      this.bubbles = Boolean(opts?.bubbles);
    }
  }
  function FakeHTMLInputElement() {}
  Object.defineProperty(FakeHTMLInputElement.prototype, "value", {
    configurable: true,
    set(v) { this._vmValue = v; },
    get() { return this._vmValue; },
  });
  function FakeHTMLTextAreaElement() {}
  Object.defineProperty(FakeHTMLTextAreaElement.prototype, "value", {
    configurable: true,
    set(v) { this._vmValue = v; },
    get() { return this._vmValue; },
  });
  function FakeHTMLSelectElement() {}
  Object.defineProperty(FakeHTMLSelectElement.prototype, "value", {
    configurable: true,
    set(v) { this._vmValue = v; },
    get() { return this._vmValue; },
  });

  function queryList(list, selector) {
    if (selector === "*") return list;
    if (selector === "input, textarea, select") {
      return list.filter((e) => ["INPUT", "TEXTAREA", "SELECT"].includes(e.tagName));
    }
    if (selector.includes('[role="combobox"]')) {
      return list.filter(
        (e) => e.getAttribute?.("role") === "combobox" || /\bant-select-selector\b|-control\b/.test(e.className || "")
      );
    }
    if (selector === '[role="radiogroup"]') {
      return list.filter((e) => e.getAttribute?.("role") === "radiogroup");
    }
    if (selector.includes('[contenteditable="true"]')) {
      return list.filter((e) => e.getAttribute?.("contenteditable") === "true");
    }
    const radioMatch = selector.match(/^input\[type="radio"\]\[name="(.+)"\]$/);
    if (radioMatch) return list.filter((e) => e.type === "radio" && e.name === radioMatch[1]);
    if (extraQuery.has(selector)) return extraQuery.get(selector);
    return [];
  }

  const context = {
    globalThis: null,
    window: null,
    document: {
      title: "Universal Portal",
      body: { nodeType: 1 },
      getElementById: (id) => elements.find((e) => e.id === id) || null,
      querySelectorAll: (sel) => {
        if (sel === "*") return [...elements, ...shadowRoots.map((sr) => ({ shadowRoot: sr }))];
        return queryList(elements, sel);
      },
    },
    chrome: { runtime: { onMessage: { addListener: (fn) => { listener = fn; } } } },
    CSS: { escape: (v) => v },
    Event: FakeEvent,
    MouseEvent: FakeEvent,
    PointerEvent: FakeEvent,
    KeyboardEvent: FakeEvent,
    HTMLInputElement: FakeHTMLInputElement,
    HTMLTextAreaElement: FakeHTMLTextAreaElement,
    HTMLSelectElement: FakeHTMLSelectElement,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  };
  context.globalThis = context;
  context.window = {
    location: { href: "https://portal.example.com/form" },
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }),
    HTMLInputElement: FakeHTMLInputElement,
    HTMLTextAreaElement: FakeHTMLTextAreaElement,
    HTMLSelectElement: FakeHTMLSelectElement,
  };
  for (const sr of shadowRoots) {
    sr.querySelectorAll = (sel) => queryList(sr._elements || [], sel);
  }

  vm.runInNewContext(fs.readFileSync(path.resolve("public/content.js"), "utf8"), context);
  return {
    elements,
    extraQuery,
    sendMessage: (msg) => new Promise((resolve) => listener(msg, {}, resolve)),
  };
}

function makeControl({
  tagName = "INPUT",
  type = "text",
  name = "",
  id = "",
  label = "",
  className = "",
  value = "",
  checked = false,
  options = [],
  attrs = {},
  onClick = null,
}) {
  const allAttrs = { name, id, ...attrs };
  let cur = value;
  const el = {
    tagName,
    type,
    name,
    id,
    className,
    disabled: false,
    readOnly: false,
    checked,
    options,
    labels: label ? [{ innerText: label, getBoundingClientRect: () => ({ width: 100, height: 20 }) }] : [],
    dispatched: [],
    get value() { return this._vmValue !== undefined ? this._vmValue : cur; },
    set value(v) { this._vmValue = v; cur = v; },
    get textContent() { return cur; },
    set textContent(v) { cur = v; },
    get innerText() { return cur; },
    getAttribute: (k) => (k in allAttrs ? allAttrs[k] : null),
    setAttribute: (k, v) => { allAttrs[k] = v; },
    hasAttribute: (k) => k in allAttrs,
    closest: () => null,
    getRootNode: () => null,
    getBoundingClientRect: () => ({ width: 200, height: 32 }),
    dispatchEvent: (ev) => el.dispatched.push(ev.type),
    focus: () => {},
    click: () => { if (onClick) onClick(el); },
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  return el;
}

describe("Complete AutFill Workflow (Inspect -> Dynamic Schema -> 1 Groq Call -> Local Resolve -> Fill -> Verify)", () => {
  afterEach(() => {
    setGroqCallerForTesting(null);
    setVaultMemoryStoreForTesting(null);
  });

  it("extracts dynamic profile schema without values and resolves single + combined operations locally", () => {
    const profile = buildSampleProfile();
    const schema = extractProfileSchema(profile);
    const serialized = JSON.stringify(schema);

    assert.equal(serialized.includes("Tarun"), false);
    assert.equal(serialized.includes("Reddy"), false);
    assert.equal(serialized.includes("9876543210"), false);
    assert.equal(serialized.includes("8 LPA"), false);
    assert.ok(schema.some((s) => s.path === "custom.preferredShift" && s.hasValue));
    assert.ok(schema.some((s) => s.path === "derived.age" && s.hasValue));

    const combinedName = resolveOperationValue(profile, {
      profileFields: ["basic.firstName", "basic.lastName"],
      operation: "concatenate",
      separator: " ",
    });
    assert.equal(combinedName, "Tarun Reddy");

    const combinedAddress = resolveOperationValue(profile, {
      profileFields: ["address.houseNo", "address.street", "address.city"],
      operation: "concatenate",
      separator: ", ",
    });
    assert.equal(combinedAddress, "12-4, MG Road, Bengaluru");
  });

  it("executes the complete end-to-end pipeline with ONE Groq request and verified fills", async () => {
    const store = new Map();
    setVaultMemoryStoreForTesting(store);

    const profile = buildSampleProfile();
    await saveProfile(profile, "Str0ng!VaultPass", "tarun@example.com");
    const unlockedProfile = await loadProfile("Str0ng!VaultPass", "tarun@example.com");

    const fullNameInput = makeControl({ type: "text", label: "Full legal name" });
    const ageInput = makeControl({ type: "number", label: "How old are you?" });
    const dobInput = makeControl({ type: "date", label: "Date of Birth" });
    const emailInput = makeControl({ type: "email", label: "Contact email" });
    const ctcInput = makeControl({ type: "number", label: "Current annual CTC (LPA)" });
    const genderSelect = makeControl({
      tagName: "SELECT",
      type: "select-one",
      label: "Gender",
      options: [
        { value: "", text: "Select", label: "Select" },
        { value: "M", text: "M", label: "M" },
        { value: "F", text: "F", label: "F" },
      ],
    });
    const modeRemote = makeControl({ type: "radio", name: "work_mode", value: "Remote", label: "Remote" });
    const modeHybrid = makeControl({ type: "radio", name: "work_mode", value: "Hybrid", label: "Hybrid" });
    const existingNotesInput = makeControl({ type: "text", label: "Additional note", value: "User typed text" });
    const passwordInput = makeControl({ type: "password", label: "Password" });
    const consentBox = makeControl({ type: "checkbox", label: "I agree to Terms and Conditions" });

    let rsOption = null;
    const customSelect = makeControl({
      tagName: "DIV",
      type: "div",
      className: "css-13cymwt-control",
      attrs: { role: "combobox", "aria-label": "Education Level" },
      onClick: () => {
        const opt = makeControl({
          tagName: "DIV",
          attrs: { role: "option", "data-value": "ug", "aria-selected": "false" },
          value: "Bachelor's Degree",
          onClick: () => {
            opt.setAttribute("aria-selected", "true");
            customSelect.value = "Bachelor's Degree";
          },
        });
        rsOption = opt;
        harness.extraQuery.set(
          '[role="listbox"], .MuiMenu-paper [role="listbox"], .ant-select-dropdown:not(.ant-select-dropdown-hidden), [class*="-menu"] [role="listbox"], [class*="-MenuList"], .select2-results__options',
          [{ getBoundingClientRect: () => ({ width: 200, height: 100 }), querySelectorAll: () => [opt] }]
        );
      },
    });

    const shadowShiftInput = makeControl({ type: "text", label: "Preferred Shift" });
    const harness = createContentHarness(
      [
        fullNameInput,
        ageInput,
        dobInput,
        emailInput,
        ctcInput,
        genderSelect,
        modeRemote,
        modeHybrid,
        customSelect,
        existingNotesInput,
        passwordInput,
        consentBox,
      ],
      { shadowRoots: [{ _elements: [shadowShiftInput] }] }
    );

    // Step 1: Inspect website
    const inspected = await harness.sendMessage({ type: "AUTFILL_INSPECT_PAGE", frameId: 0 });
    // Password excluded at DOM inspection; consent excluded from AI request
    assert.equal(inspected.fields.some((f) => /password/i.test(f.label)), false);

    // Wire single Groq backend via controller inside mock fetch
    const prevKey = process.env.GROQ_API_KEY;
    process.env.GROQ_API_KEY = "gsk_test_backend_only";

    let groqApiCalls = 0;
    let groqUserPromptStr = "";
    setGroqCallerForTesting(async (_key, payload) => {
      groqApiCalls++;
      groqUserPromptStr = payload.messages[1].content;
      const parsedUser = JSON.parse(groqUserPromptStr);
      const idByLabel = new Map(parsedUser.websiteFields.map((f) => [f.label, f.websiteFieldId]));

      return JSON.stringify({
        mappings: [
          {
            websiteFieldId: idByLabel.get("Full legal name"),
            profileFields: ["basic.firstName", "basic.lastName"],
            operation: "concatenate",
            separator: " ",
            confidence: 0.97,
            reason: "Combines firstName + lastName",
            status: "matched",
          },
          {
            websiteFieldId: idByLabel.get("How old are you?"),
            profileFields: ["basic.dateOfBirth"],
            operation: "age_from_dob",
            confidence: 0.96,
            reason: "Age calculated from DOB",
            status: "matched",
          },
          {
            websiteFieldId: idByLabel.get("Date of Birth"),
            profileFields: ["basic.dateOfBirth"],
            operation: "direct",
            confidence: 0.98,
            reason: "Date of birth",
            status: "matched",
          },
          {
            websiteFieldId: idByLabel.get("Contact email"),
            profileFields: ["contact.primaryEmail"],
            operation: "direct",
            confidence: 0.98,
            reason: "Primary email",
            status: "matched",
          },
          {
            websiteFieldId: idByLabel.get("Current annual CTC (LPA)"),
            profileFields: ["professional.currentCtc"],
            operation: "direct",
            confidence: 0.95,
            reason: "Current CTC",
            status: "matched",
          },
          {
            websiteFieldId: idByLabel.get("Gender"),
            profileFields: ["basic.gender"],
            operation: "direct",
            confidence: 0.96,
            reason: "Gender selection",
            status: "matched",
            optionAliases: { male: "M" },
          },
          {
            websiteFieldId: idByLabel.get("work_mode"),
            profileFields: ["professional.workModePreference"],
            operation: "direct",
            confidence: 0.95,
            reason: "Work mode preference",
            status: "matched",
          },
          {
            websiteFieldId: idByLabel.get("Education Level"),
            profileFields: ["education.degree"],
            operation: "direct",
            confidence: 0.95,
            reason: "Highest degree",
            status: "matched",
            optionAliases: { "b.tech": "Bachelor's Degree" },
          },
          {
            websiteFieldId: idByLabel.get("Preferred Shift"),
            profileFields: ["custom.preferredShift"],
            operation: "direct",
            confidence: 0.94,
            reason: "Matches custom field",
            status: "matched",
          },
        ],
      });
    });

    let backendRequests = 0;
    const prevFetch = globalThis.fetch;
    globalThis.fetch = async (_url, init) => {
      backendRequests++;
      const parsedBody = JSON.parse(init.body);
      const res = {
        statusCode: 200,
        body: null,
        status(c) { this.statusCode = c; return this; },
        json(b) { this.body = b; return this; },
      };
      await matchFieldsBatch({ body: parsedBody }, res);
      return { ok: res.statusCode < 400, status: res.statusCode, json: async () => res.body };
    };

    const matchOutcome = await matchFormWithGroq(inspected.fields, unlockedProfile, "jwt-token", inspected.page, {
      bypassCache: true,
    });

    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevKey;

    // Verify SINGLE Groq request & ZERO personal values sent to Groq
    assert.equal(backendRequests, 1);
    assert.equal(groqApiCalls, 1);
    assert.equal(matchOutcome.groqRequestCount, 1);
    assert.equal(groqUserPromptStr.includes("Tarun"), false);
    assert.equal(groqUserPromptStr.includes("Reddy"), false);
    assert.equal(groqUserPromptStr.includes("tarun@example.com"), false);
    assert.equal(groqUserPromptStr.includes("8 LPA"), false);
    assert.equal(groqUserPromptStr.includes("Terms and Conditions"), false);

    // Step 2: Approve matched non-consent fields and execute autofill
    const approvedMappings = matchOutcome.fields
      .filter((f) => f.match?.profileKey && f.match?.value && !f.isConsent)
      .map((f) => ({
        index: f.index,
        autfillUid: f.autfillUid,
        label: f.label,
        controlType: f.controlType,
        profileKey: f.match.primaryPath || f.match.profileKey,
        value: f.match.value,
        optionAliases: f.match.optionAliases,
        overwrite: false,
      }));

    // Verify existing value isn't overwritten without approval & consent stays blocked
    const consentField = matchOutcome.fields.find((f) => f.isConsent);
    approvedMappings.push({
      index: consentField.index,
      autfillUid: consentField.autfillUid,
      value: true,
      explicitConsentApproved: false,
    });

    const exec = await harness.sendMessage({
      type: "EXECUTE_AUTOFILL",
      data: { fieldMappings: approvedMappings },
    });

    assert.equal(exec.success, true);
    assert.equal(fullNameInput.value, "Tarun Reddy");
    assert.match(ageInput.value, /^\d{2}$/);
    assert.equal(dobInput.value, "2005-11-21");
    assert.equal(emailInput.value, "tarun@example.com");
    assert.equal(ctcInput.value, "8");
    assert.equal(genderSelect.value, "M");
    assert.equal(modeHybrid.checked, true);
    assert.equal(rsOption.getAttribute("aria-selected"), "true");
    assert.equal(shadowShiftInput.value, "Day");
    assert.equal(existingNotesInput.value, "User typed text");
    assert.equal(consentBox.checked, false);
  });
});
