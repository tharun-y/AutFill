import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { matchOption, matchMultiOptions } from "../../src/core/matcher/optionMatcher.js";

function loadContentScriptDom(initialElements) {
  let listener = null;
  let elements = [...initialElements];
  const observers = [];

  class FakeEvent {
    constructor(type, opts) {
      this.type = type;
      this.bubbles = Boolean(opts?.bubbles);
    }
  }

  class FakeMutationObserver {
    constructor(cb) {
      this.cb = cb;
      observers.push(this);
    }
    observe() {}
    disconnect() {}
    trigger() {
      this.cb([]);
    }
  }

  function FakeHTMLInputElement() {}
  Object.defineProperty(FakeHTMLInputElement.prototype, "value", {
    configurable: true,
    set(v) {
      this._vmValue = v;
    },
    get() {
      return this._vmValue;
    },
  });
  function FakeHTMLTextAreaElement() {}
  Object.defineProperty(FakeHTMLTextAreaElement.prototype, "value", {
    configurable: true,
    set(v) {
      this._vmValue = v;
    },
    get() {
      return this._vmValue;
    },
  });

  const extraNodesById = new Map();
  const extraQueryMap = new Map();

  const context = {
    globalThis: null,
    window: null,
    document: {
      title: "Test Checkout & Registration Form",
      body: { nodeType: 1 },
      getElementById: (id) => extraNodesById.get(id) || null,
      querySelectorAll: (selector) => {
        if (selector === "input, textarea, select") {
          return elements.filter((e) => ["INPUT", "TEXTAREA", "SELECT"].includes(e.tagName));
        }
        if (selector === '[role="combobox"], [aria-haspopup="listbox"]') {
          return elements.filter(
            (e) =>
              e.getAttribute?.("role") === "combobox" ||
              e.getAttribute?.("aria-haspopup") === "listbox"
          );
        }
        if (selector === '[role="radiogroup"]') {
          return elements.filter((e) => e.getAttribute?.("role") === "radiogroup");
        }
        const radioMatch = selector.match(/^input\[type="radio"\]\[name="(.+)"\]$/);
        if (radioMatch) {
          return elements.filter((e) => e.type === "radio" && e.name === radioMatch[1]);
        }
        const cbMatch = selector.match(/^input\[type="checkbox"\]\[name="(.+)"\]$/);
        if (cbMatch) {
          return elements.filter((e) => e.type === "checkbox" && e.name === cbMatch[1]);
        }
        if (extraQueryMap.has(selector)) {
          return extraQueryMap.get(selector);
        }
        return [];
      },
    },
    chrome: {
      runtime: {
        onMessage: {
          addListener: (fn) => {
            listener = fn;
          },
        },
      },
    },
    CSS: { escape: (v) => v },
    Event: FakeEvent,
    HTMLInputElement: FakeHTMLInputElement,
    HTMLTextAreaElement: FakeHTMLTextAreaElement,
    MutationObserver: FakeMutationObserver,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  };
  context.globalThis = context;
  context.window = {
    location: { href: "https://example.com/form" },
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }),
    HTMLInputElement: FakeHTMLInputElement,
    HTMLTextAreaElement: FakeHTMLTextAreaElement,
    Object,
  };

  const code = fs.readFileSync(path.resolve("public/content.js"), "utf8");
  vm.runInNewContext(code, context);

  return {
    extraNodesById,
    extraQueryMap,
    observers,
    sendMessage: (msg) =>
      new Promise((resolve) => {
        listener(msg, {}, resolve);
      }),
  };
}

function makeEl({
  tagName = "INPUT",
  type = "text",
  name = "",
  id = "",
  placeholder = "",
  autocomplete = "",
  label = "",
  value = "",
  checked = false,
  options = [],
  attrs: extraAttrs = {},
  onClick = null,
}) {
  const attrs = { name, id, placeholder, autocomplete, "aria-label": "", ...extraAttrs };
  let currentVal = value;
  const el = {
    tagName,
    type,
    name,
    id,
    placeholder,
    autocomplete,
    required: false,
    readOnly: false,
    disabled: false,
    multiple: false,
    checked,
    options,
    labels: label ? [{ innerText: label }] : [],
    dispatched: [],
    get value() {
      return this._vmValue !== undefined ? this._vmValue : currentVal;
    },
    set value(v) {
      this._vmValue = v;
      currentVal = v;
    },
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    setAttribute: (k, v) => {
      attrs[k] = v;
    },
    closest: () => null,
    parentElement: null,
    getBoundingClientRect: () => ({ width: 200, height: 32 }),
    dispatchEvent: (ev) => el.dispatched.push(ev.type),
    focus: () => {},
    click: () => {
      if (onClick) onClick(el);
    },
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  return el;
}

describe("Option Matcher & Selection Controls", () => {
  it("matches exact, abbreviation, and equivalence options accurately without false substring matches", () => {
    const genderOpts = [
      { value: "", label: "Select Gender" },
      { value: "M", label: "Male" },
      { value: "F", label: "Female" },
      { value: "O", label: "Other" },
    ];
    // "Male" must select "M", never "Female"
    assert.equal(matchOption("Male", genderOpts).matchedOption?.value, "M");
    assert.equal(matchOption("Female", genderOpts).matchedOption?.value, "F");

    // Abbreviation equivalence when option only uses codes
    const genderCodesOnly = [
      { value: "M", label: "M" },
      { value: "F", label: "F" },
    ];
    assert.equal(matchOption("Male", genderCodesOnly).matchedOption?.value, "M");

    // Country dropdown: India -> India (or IN)
    const countryOpts = [
      { value: "", label: "Choose Country" },
      { value: "IN", label: "India" },
      { value: "US", label: "United States" },
    ];
    assert.equal(matchOption("India", countryOpts).matchedOption?.value, "IN");

    // Qualification dropdown: Undergraduate -> Bachelor's Degree
    const qualOpts = [
      { value: "hs", label: "High School" },
      { value: "ug", label: "Bachelor's Degree" },
      { value: "pg", label: "Master's Degree" },
    ];
    assert.equal(matchOption("Undergraduate", qualOpts).matchedOption?.value, "ug");

    // Missing option returns null instead of wrong option
    assert.equal(matchOption("Antarctica", countryOpts).matchedOption, null);

    // Multi-choice checkbox options
    const skillOpts = [
      { value: "react", label: "React" },
      { value: "node", label: "Node.js" },
      { value: "go", label: "Go" },
    ];
    const multi = matchMultiOptions("React, Node.js", skillOpts);
    assert.deepEqual(
      multi.map((m) => m.value),
      ["react", "node"]
    );
  });

  it("handles native dropdowns, grouped radio buttons, multi-checkboxes, and blocks consent checkboxes", async () => {
    const genderSelect = makeEl({
      tagName: "SELECT",
      type: "select-one",
      name: "gender_sel",
      id: "gender_sel",
      label: "Gender",
      options: [
        { value: "", text: "Select Gender", label: "Select Gender", disabled: false },
        { value: "M", text: "M", label: "M", disabled: false },
        { value: "F", text: "F", label: "F", disabled: false },
      ],
    });

    const radioMale = makeEl({ type: "radio", name: "gender_rad", id: "r_m", label: "Male", value: "M" });
    const radioFemale = makeEl({ type: "radio", name: "gender_rad", id: "r_f", label: "Female", value: "F" });

    const skillReact = makeEl({ type: "checkbox", name: "skills_cb", id: "cb_r", label: "React", value: "react" });
    const skillNode = makeEl({ type: "checkbox", name: "skills_cb", id: "cb_n", label: "Node.js", value: "node" });
    const skillPython = makeEl({ type: "checkbox", name: "skills_cb", id: "cb_p", label: "Python", value: "python" });

    const consentBox = makeEl({
      type: "checkbox",
      name: "terms",
      id: "terms",
      label: "I agree to the Terms and Conditions",
      value: "yes",
    });

    const dom = loadContentScriptDom([
      genderSelect,
      radioMale,
      radioFemale,
      skillReact,
      skillNode,
      skillPython,
      consentBox,
    ]);

    const inspected = await dom.sendMessage({ type: "AUTFILL_INSPECT_PAGE" });
    // 1 select + 1 radio-group + 1 checkbox-group + 1 consent checkbox = 4 controls
    assert.equal(inspected.totalFields, 4);
    assert.equal(inspected.fields[1].controlType, "radio-group");
    assert.equal(inspected.fields[2].controlType, "checkbox-group");
    assert.equal(inspected.fields[3].isConsent, true);

    const exec = await dom.sendMessage({
      type: "AUTFILL_EXECUTE",
      data: {
        fieldMappings: [
          { index: 0, value: "Male", overwrite: false },
          { index: 1, value: "Male", overwrite: false },
          { index: 2, value: "React, Python", overwrite: false },
          { index: 3, value: true, overwrite: false }, // consent must be blocked!
        ],
      },
    });

    assert.equal(exec.success, true);
    assert.equal(exec.successCount, 3);
    assert.equal(genderSelect.value, "M");
    assert.equal(radioMale.checked, true);
    assert.equal(radioFemale.checked, false);
    assert.equal(skillReact.checked, true);
    assert.equal(skillNode.checked, false);
    assert.equal(skillPython.checked, true);
    assert.equal(consentBox.checked, false);
    assert.match(exec.results[3].reason, /Consent/i);

    // Missing option fails clearly
    const missingExec = await dom.sendMessage({
      type: "AUTFILL_EXECUTE",
      data: { fieldMappings: [{ index: 0, value: "NonExistentOption", overwrite: true }] },
    });
    assert.equal(missingExec.results[0].success, false);
    assert.match(missingExec.results[0].reason, /No matching dropdown option/);
  });

  it("supports custom searchable ARIA combobox dropdowns and dependent Country -> State dropdowns", async () => {
    let customListboxOpen = false;
    const optionEls = [
      {
        innerText: "Bachelor's Degree",
        getAttribute: (k) => (k === "data-value" ? "bachelors" : k === "aria-selected" ? (optionEls[0]._sel ? "true" : "false") : null),
        click: () => {
          optionEls[0]._sel = true;
          customTrigger.value = "Bachelor's Degree";
        },
      },
      {
        innerText: "Master's Degree",
        getAttribute: (k) => (k === "data-value" ? "masters" : null),
        click: () => {},
      },
    ];
    const listboxEl = {
      querySelectorAll: () => (customListboxOpen ? optionEls : []),
    };

    const customTrigger = makeEl({
      tagName: "INPUT",
      type: "text",
      id: "qual_combo",
      name: "qualification",
      label: "Qualification",
      attrs: { role: "combobox", "aria-controls": "qual_list", "aria-expanded": "false" },
      onClick: () => {
        customListboxOpen = true;
      },
    });

    const stateSelect = makeEl({
      tagName: "SELECT",
      type: "select-one",
      id: "state_sel",
      name: "state",
      label: "State",
      options: [{ value: "", text: "Select State", label: "Select State", disabled: false }],
    });

    const countrySelect = makeEl({
      tagName: "SELECT",
      type: "select-one",
      id: "country_sel",
      name: "country",
      label: "Country",
      options: [
        { value: "", text: "Select Country", label: "Select Country", disabled: false },
        { value: "IN", text: "India", label: "India", disabled: false },
      ],
    });

    // Simulate async dependent state options loading after country changes
    const origDispatch = countrySelect.dispatchEvent;
    countrySelect.dispatchEvent = (ev) => {
      origDispatch(ev);
      if (ev.type === "change" && countrySelect.value === "IN") {
        setTimeout(() => {
          stateSelect.options = [
            { value: "", text: "Select State", label: "Select State", disabled: false },
            { value: "KA", text: "Karnataka", label: "Karnataka", disabled: false },
            { value: "MH", text: "Maharashtra", label: "Maharashtra", disabled: false },
          ];
          dom.observers.forEach((o) => o.trigger());
        }, 40);
      }
    };

    const dom = loadContentScriptDom([customTrigger, stateSelect, countrySelect]);
    dom.extraNodesById.set("qual_list", listboxEl);

    const exec = await dom.sendMessage({
      type: "AUTFILL_EXECUTE",
      data: {
        fieldMappings: [
          { index: 0, value: "Undergraduate", overwrite: false, profileKey: "degree" },
          { index: 1, value: "Karnataka", overwrite: false, profileKey: "state", dependsOn: "country" },
          { index: 2, value: "India", overwrite: false, profileKey: "country" },
        ],
      },
    });

    assert.equal(exec.success, true);
    assert.equal(exec.successCount, 3);
    assert.equal(customTrigger.value, "Bachelor's Degree");
    assert.equal(countrySelect.value, "IN");
    assert.equal(stateSelect.value, "KA");
  });

  it("supports ARIA [role='radiogroup'] controls (e.g. Google Forms) and AI optionAliases", async () => {
    const ariaOptMale = {
      innerText: "Male",
      _checked: false,
      getAttribute(k) {
        if (k === "role") return "radio";
        if (k === "aria-label") return "Male";
        if (k === "aria-checked") return this._checked ? "true" : "false";
        return null;
      },
      click() {
        this._checked = true;
      },
    };
    const ariaOptFemale = {
      innerText: "Female",
      _checked: false,
      getAttribute(k) {
        if (k === "role") return "radio";
        if (k === "aria-label") return "Female";
        if (k === "aria-checked") return this._checked ? "true" : "false";
        return null;
      },
      click() {
        this._checked = true;
      },
    };

    const ariaRadioGroup = makeEl({
      tagName: "DIV",
      type: "div",
      id: "gf_gender",
      label: "Gender",
      attrs: { role: "radiogroup", "aria-label": "Gender" },
    });
    ariaRadioGroup.querySelectorAll = (sel) => {
      if (sel === '[role="radio"]') return [ariaOptMale, ariaOptFemale];
      return [];
    };

    const degreeSelect = makeEl({
      tagName: "SELECT",
      type: "select-one",
      id: "deg_custom",
      name: "deg_custom",
      label: "Education Level",
      options: [
        { value: "", text: "Choose", label: "Choose", disabled: false },
        { value: "ug_4yr", text: "UG (4-Year Degree)", label: "UG (4-Year Degree)", disabled: false },
      ],
    });

    const dom = loadContentScriptDom([ariaRadioGroup, degreeSelect]);
    const inspected = await dom.sendMessage({ type: "AUTFILL_INSPECT_PAGE" });
    assert.equal(inspected.totalFields, 2);
    const ariaField = inspected.fields.find((f) => f.id === "gf_gender");
    const degField = inspected.fields.find((f) => f.id === "deg_custom");
    assert.equal(ariaField?.controlType, "radio-group");
    assert.equal(degField?.controlType, "select-one");

    const exec = await dom.sendMessage({
      type: "AUTFILL_EXECUTE",
      data: {
        fieldMappings: [
          { index: ariaField.index, value: "Male", overwrite: false },
          {
            index: degField.index,
            value: "B.Tech",
            overwrite: false,
            optionAliases: { "b.tech": "UG (4-Year Degree)" },
          },
        ],
      },
    });

    assert.equal(exec.success, true);
    assert.equal(exec.successCount, 2);
    assert.equal(ariaOptMale._checked, true);
    assert.equal(ariaOptFemale._checked, false);
    assert.equal(degreeSelect.value, "ug_4yr");
  });
});
