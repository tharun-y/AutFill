import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

function loadContentScript(elements) {
  let listener = null;

  class FakeEvent {
    constructor(type, opts) {
      this.type = type;
      this.bubbles = Boolean(opts?.bubbles);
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

  const context = {
    globalThis: null,
    window: null,
    document: {
      title: "Test Form",
      body: null,
      getElementById: () => null,
      querySelectorAll: (selector) => {
        if (selector === "input, textarea, select") return elements;
        const radioMatch = selector.match(/^input\[type="radio"\]\[name="(.+)"\]$/);
        if (radioMatch) {
          return elements.filter((e) => e.type === "radio" && e.name === radioMatch[1]);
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
        sendMessage: () => Promise.resolve(),
      },
    },
    CSS: { escape: (v) => v },
    Event: FakeEvent,
    HTMLInputElement: FakeHTMLInputElement,
    HTMLTextAreaElement: FakeHTMLTextAreaElement,
    MutationObserver: class {
      observe() {}
    },
    console,
    setTimeout,
    clearTimeout,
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
    FakeHTMLInputElement,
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
  options = [],
}) {
  const attrs = { name, id, placeholder, autocomplete, "aria-label": "" };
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
    getAttribute: (k) => attrs[k] || null,
    closest: () => null,
    getBoundingClientRect: () => ({ width: 200, height: 32 }),
    dispatchEvent: (ev) => el.dispatched.push(ev.type),
  };
  return el;
}

describe("Content Script DOM Inspection & Autofill", () => {
  it("skips sensitive fields (password, OTP, CAPTCHA, CVV, file) while keeping PIN Code and normal fields", async () => {
    const firstNameEl = makeEl({ name: "fname", id: "fname", label: "First Name" });
    const pinCodeEl = makeEl({ name: "pincode", id: "pincode", label: "Pin Code" });
    const passwordEl = makeEl({ type: "password", name: "pw", id: "pw", label: "Password" });
    const otpLabelEl = makeEl({ type: "text", name: "code", id: "code", label: "Enter OTP" });
    const otpAutoEl = makeEl({ type: "text", name: "v", id: "v", label: "Code", autocomplete: "one-time-code" });
    const cvvEl = makeEl({ type: "text", name: "sec", id: "sec", label: "Security", autocomplete: "cc-csc" });
    const captchaEl = makeEl({ type: "text", name: "g-recaptcha-response", id: "cap", label: "Verify" });
    const selectEl = makeEl({
      tagName: "SELECT",
      type: "select-one",
      name: "country",
      id: "country",
      label: "Country",
      options: [
        { value: "", text: "", label: "", disabled: false },
        { value: "IN", text: "India", label: "India", disabled: false },
      ],
    });

    const script = loadContentScript([
      firstNameEl,
      pinCodeEl,
      passwordEl,
      otpLabelEl,
      otpAutoEl,
      cvvEl,
      captchaEl,
      selectEl,
    ]);

    const inspected = await script.sendMessage({ type: "AUTFILL_INSPECT_PAGE" });
    assert.equal(inspected.totalFields, 3);
    assert.deepEqual(
      Array.from(inspected.fields.map((f) => f.label)),
      ["First Name", "Pin Code", "Country"]
    );

    const exec = await script.sendMessage({
      type: "AUTFILL_EXECUTE",
      data: {
        fieldMappings: [
          { index: 0, value: "Tharun", overwrite: false },
          { index: 1, value: "560001", overwrite: false },
          { index: 2, value: "India", overwrite: false },
        ],
      },
    });

    assert.equal(exec.success, true);
    assert.equal(exec.successCount, 3);
    assert.equal(firstNameEl.value, "Tharun");
    assert.equal(pinCodeEl.value, "560001");
    assert.equal(selectEl.value, "IN");
    assert.ok(firstNameEl.dispatched.includes("input"));
    assert.ok(firstNameEl.dispatched.includes("change"));
  });

  it("does not overwrite existing user input when overwrite is false", async () => {
    const existingEl = makeEl({ name: "email", id: "email", label: "Email", value: "already@typed.com" });
    const script = loadContentScript([existingEl]);

    const exec = await script.sendMessage({
      type: "AUTFILL_EXECUTE",
      data: { fieldMappings: [{ index: 0, value: "new@email.com", overwrite: false }] },
    });

    assert.equal(exec.success, true);
    assert.equal(exec.successCount, 0);
    assert.equal(existingEl.value, "already@typed.com");
    assert.equal(exec.results[0].reason, "Field already has value");
  });

  it("fills unchecked radio and checkbox inputs when overwrite is false, and skips already-checked ones", async () => {
    const checkboxUnchecked = makeEl({
      type: "checkbox",
      name: "agree",
      id: "agree",
      label: "Agree",
      value: "yes",
    });
    checkboxUnchecked.checked = false;

    const checkboxChecked = makeEl({
      type: "checkbox",
      name: "subscribed",
      id: "subscribed",
      label: "Subscribed",
      value: "yes",
    });
    checkboxChecked.checked = true;

    const radioMale = makeEl({
      type: "radio",
      name: "gender",
      id: "male",
      label: "Male",
      value: "male",
    });
    radioMale.checked = false;

    const script = loadContentScript([checkboxUnchecked, checkboxChecked, radioMale]);

    const inspected = await script.sendMessage({ type: "AUTFILL_INSPECT_PAGE" });
    assert.equal(inspected.fields[0].hasValue, false);
    assert.equal(inspected.fields[1].hasValue, true);
    assert.equal(inspected.fields[2].hasValue, false);

    const exec = await script.sendMessage({
      type: "AUTFILL_EXECUTE",
      data: {
        fieldMappings: [
          { index: 0, value: true, overwrite: false },
          { index: 1, value: false, overwrite: false },
          { index: 2, value: "male", overwrite: false },
        ],
      },
    });

    assert.equal(exec.success, true);
    assert.equal(exec.successCount, 2);
    assert.equal(checkboxUnchecked.checked, true);
    assert.equal(checkboxChecked.checked, true);
    assert.equal(radioMale.checked, true);
  });
});
