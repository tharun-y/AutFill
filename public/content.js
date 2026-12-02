(() => {
  // Prevent duplicate content script installation
  if (globalThis.__AUTFILL_INSPECTOR_INSTALLED) {
    return;
  }
  globalThis.__AUTFILL_INSPECTOR_INSTALLED = true;
  console.log("[AutFill Content] Inspector initialized");

  // ─── Helpers: Text, Context & Visibility ────────────────────────────────────

  function cleanText(str, maxLen = 200) {
    return String(str || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, maxLen);
  }

  function normOption(val) {
    return String(val ?? "")
      .toLowerCase()
      .replace(/['’`]+/g, "")
      .replace(/[?!*:;()[\]{}"]+/g, " ")
      .replace(/[_\-/.,]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function getAriaDescription(element) {
    const describedBy = element.getAttribute?.("aria-describedby");
    if (!describedBy) return "";
    return cleanText(
      describedBy
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.innerText || document.getElementById(id)?.textContent || "")
        .join(" "),
      160
    );
  }

  function getFieldLabel(element) {
    const labels = element.labels
      ? Array.from(element.labels)
          .map((label) => (label.innerText || label.textContent || "").trim())
          .filter(Boolean)
      : [];

    const ariaLabel = element.getAttribute?.("aria-label") || "";

    const labelledBy = element.getAttribute?.("aria-labelledby");
    const ariaText = labelledBy
      ? labelledBy
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.innerText || document.getElementById(id)?.textContent || "")
          .join(" ")
          .trim()
      : "";

    const parentLabel = element.closest?.("label")?.innerText?.trim() || "";
    const legend = element.closest?.("fieldset")?.querySelector?.("legend")?.innerText?.trim() || "";

    return cleanText(
      labels[0] ||
        ariaLabel ||
        ariaText ||
        parentLabel ||
        legend ||
        element.getAttribute?.("placeholder") ||
        element.getAttribute?.("name") ||
        element.id ||
        "Unknown field",
      120
    );
  }

  function getGroupLabel(elements, fallbackEl) {
    const fieldsetLegend = fallbackEl.closest?.("fieldset")?.querySelector?.("legend")?.innerText?.trim();
    if (fieldsetLegend) return cleanText(fieldsetLegend, 120);

    const group = fallbackEl.closest?.('[role="group"], [role="radiogroup"]');
    if (group) {
      const aria = group.getAttribute?.("aria-label");
      if (aria) return cleanText(aria, 120);
      const labelledBy = group.getAttribute?.("aria-labelledby");
      if (labelledBy) {
        const txt = labelledBy
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.innerText || "")
          .join(" ")
          .trim();
        if (txt) return cleanText(txt, 120);
      }
      const heading = group.querySelector?.("h1,h2,h3,h4,h5,h6,label,.label,p,span");
      if (heading?.innerText) return cleanText(heading.innerText, 120);
    }

    const parent = fallbackEl.parentElement?.closest?.("div, section, fieldset");
    if (parent) {
      const lbl = parent.querySelector?.(":scope > label, :scope > .form-label, :scope > legend");
      if (lbl?.innerText) return cleanText(lbl.innerText, 120);
    }

    return cleanText(fallbackEl.getAttribute?.("name") || getFieldLabel(fallbackEl), 120);
  }

  function getSectionAndHeading(element) {
    let sectionTitle = "";
    let nearbyHeading = "";

    const fieldset = element.closest?.("fieldset");
    if (fieldset) {
      sectionTitle = cleanText(fieldset.querySelector?.("legend")?.innerText || "", 120);
    }

    const sectionContainer = element.closest?.("section, [data-section], .section, .form-section, form");
    if (!sectionTitle && sectionContainer && sectionContainer.tagName !== "FORM") {
      const h = sectionContainer.querySelector?.("h1,h2,h3,h4,h5,h6,[role='heading'],legend");
      if (h) sectionTitle = cleanText(h.innerText || h.textContent, 120);
    }

    // Walk up a few ancestors looking for the closest preceding heading
    let node = element;
    for (let depth = 0; depth < 4 && node && !nearbyHeading; depth++) {
      let prev = node.previousElementSibling;
      let steps = 0;
      while (prev && steps < 5) {
        if (/^H[1-6]$/.test(prev.tagName) || prev.getAttribute?.("role") === "heading") {
          nearbyHeading = cleanText(prev.innerText || prev.textContent, 120);
          break;
        }
        const nestedHeading = prev.querySelector?.("h1,h2,h3,h4,h5,h6,[role='heading']");
        if (nestedHeading) {
          nearbyHeading = cleanText(nestedHeading.innerText || nestedHeading.textContent, 120);
          break;
        }
        prev = prev.previousElementSibling;
        steps++;
      }
      node = node.parentElement;
    }

    if (!sectionTitle && nearbyHeading) sectionTitle = nearbyHeading;
    return { sectionTitle, nearbyHeading };
  }

  function getSurroundingText(element) {
    const container = element.closest?.(".form-group, .field, .input-group, fieldset, div") || element.parentElement;
    if (!container) return "";
    const hints = container.querySelectorAll?.("small, .help-text, .hint, .description, [class*='helper'], [class*='hint']");
    if (hints && hints.length > 0) {
      const text = Array.from(hints)
        .map((h) => h.innerText || h.textContent || "")
        .join(" ");
      if (text.trim()) return cleanText(text, 200);
    }
    return "";
  }

  function isVisible(element) {
    if (!element) return false;
    const rect = element.getBoundingClientRect ? element.getBoundingClientRect() : { width: 1, height: 1 };
    const style = window.getComputedStyle ? window.getComputedStyle(element) : { display: "block", visibility: "visible", opacity: "1" };
    if (style.display === "none") return false;
    if (style.visibility === "hidden") return false;
    if (style.opacity === "0") return false;
    if (rect.width === 0 && rect.height === 0) return false;
    return true;
  }

  // ─── Sensitive Field Exclusions ─────────────────────────────────────────────

  const EXCLUDED_TYPES = new Set([
    "hidden", "submit", "button", "reset", "image",
    "password", "file",
  ]);

  const SKIP_PATTERNS = [
    "password", "passcode", "captcha", "recaptcha", "hcaptcha", "turnstile",
    "otp", "one time", "one-time", "verification code", "security code",
    "cvv", "cvc", "card number", "credit card", "debit card", "card expiry",
    "auth token", "access token", "refresh token", "bearer", "csrf",
  ];

  const SKIP_AUTOCOMPLETE = new Set([
    "current-password",
    "new-password",
    "one-time-code",
    "cc-number",
    "cc-exp",
    "cc-exp-month",
    "cc-exp-year",
    "cc-csc",
  ]);

  const CONSENT_REGEX =
    /\b(terms|conditions|privacy|policy|consent|agree|declaration|certify|newsletter|marketing|promotional|gdpr|data\s*sharing|opt[\s-]?in)\b/i;

  function shouldSkipField(element, overrideLabel = "") {
    const autocomplete = (element.getAttribute?.("autocomplete") || "").trim().toLowerCase();
    if (SKIP_AUTOCOMPLETE.has(autocomplete)) {
      return true;
    }

    const combined = [
      element.getAttribute?.("name") || "",
      element.getAttribute?.("id") || "",
      element.getAttribute?.("placeholder") || "",
      element.getAttribute?.("aria-label") || "",
      overrideLabel || getFieldLabel(element),
    ]
      .join(" ")
      .toLowerCase();

    return SKIP_PATTERNS.some((p) => combined.includes(p)) || /\btoken\b/.test(combined);
  }

  // ─── Option Equivalence Matcher (Self-contained for MV3 Content Script) ─────

  const EQUIVALENCE_GROUPS = [
    ["male", "m", "man", "boy"],
    ["female", "f", "woman", "girl"],
    ["other", "o", "non binary", "nonbinary", "nb"],
    ["prefer not to say", "rather not say", "decline", "prefer not to disclose"],
    ["single", "unmarried", "never married"],
    ["married", "m"],
    ["india", "in", "ind", "bharat"],
    ["united states", "united states of america", "us", "usa"],
    ["united kingdom", "uk", "gb", "gbr", "great britain"],
    ["canada", "ca", "can"],
    ["australia", "au", "aus"],
    ["germany", "de", "deu"],
    ["singapore", "sg", "sgp"],
    ["undergraduate", "bachelors", "bachelor", "bachelors degree", "bachelor degree", "b tech", "btech", "b e", "be", "bsc", "b sc", "ba", "b com", "bcom", "bca", "bba"],
    ["postgraduate", "masters", "master", "masters degree", "master degree", "m tech", "mtech", "m e", "me", "msc", "m sc", "ma", "mba", "mca"],
    ["doctorate", "phd", "ph d", "doctoral"],
    ["high school", "12th", "hsc", "intermediate", "senior secondary"],
    ["diploma", "polytechnic"],
  ];

  function getEquivalenceGroup(textNorm) {
    if (!textNorm) return null;
    for (let i = 0; i < EQUIVALENCE_GROUPS.length; i++) {
      if (EQUIVALENCE_GROUPS[i].includes(textNorm)) return i;
    }
    return null;
  }

  function matchOptionDescriptor(rawValue, options, optionAliases = null) {
    if (rawValue === null || rawValue === undefined || !Array.isArray(options)) {
      return null;
    }
    const target = normOption(rawValue);
    if (!target) return null;

    const candidates = options.filter((o) => {
      if (!o || o.disabled) return false;
      const v = normOption(o.value);
      const l = normOption(o.label);
      return (v !== "" || l !== "") && !/^select\b|^choose\b|^--/.test(l);
    });
    if (candidates.length === 0) return null;

    if (optionAliases && typeof optionAliases === "object") {
      const aliasTarget = optionAliases[target] || optionAliases[String(rawValue).trim().toLowerCase()];
      if (aliasTarget) {
        const aliasNorm = normOption(aliasTarget);
        const aliasMatch = candidates.find(
          (o) => normOption(o.label) === aliasNorm || normOption(o.value) === aliasNorm
        );
        if (aliasMatch) return aliasMatch;
      }
    }

    const exactVal = candidates.filter((o) => normOption(o.value) === target);
    if (exactVal.length === 1) return exactVal[0];
    if (exactVal.length > 1) return null;

    const exactLbl = candidates.filter((o) => normOption(o.label) === target);
    if (exactLbl.length === 1) return exactLbl[0];
    if (exactLbl.length > 1) return null;

    const targetGroup = getEquivalenceGroup(target);
    if (targetGroup !== null) {
      const equiv = candidates.filter((o) => {
        const vg = getEquivalenceGroup(normOption(o.value));
        const lg = getEquivalenceGroup(normOption(o.label));
        return vg === targetGroup || lg === targetGroup;
      });
      if (equiv.length === 1) return equiv[0];
      if (equiv.length > 1) return null;
    }

    const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const boundaryRe = new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`);
    const wordMatches = candidates.filter((o) => {
      const l = normOption(o.label);
      const v = normOption(o.value);
      return (l && boundaryRe.test(l)) || (v && boundaryRe.test(v));
    });
    if (wordMatches.length === 1) return wordMatches[0];
    return null;
  }

  // ─── Control Discovery & Grouping ───────────────────────────────────────────

  function isCustomDropdownTrigger(el) {
    if (!el || el.tagName === "SELECT") return false;
    const role = (el.getAttribute?.("role") || "").toLowerCase();
    const hasPopup = (el.getAttribute?.("aria-haspopup") || "").toLowerCase();
    return role === "combobox" || hasPopup === "listbox";
  }

  function readCustomDropdownOptions(triggerEl) {
    const listId = triggerEl.getAttribute?.("aria-controls") || triggerEl.getAttribute?.("aria-owns");
    let listbox = listId ? document.getElementById(listId) : null;
    if (!listbox) {
      const nearby = triggerEl.parentElement?.querySelector?.('[role="listbox"]');
      if (nearby) listbox = nearby;
    }
    if (!listbox) {
      const visibleListboxes = Array.from(document.querySelectorAll?.('[role="listbox"]') || []).filter(isVisible);
      if (visibleListboxes.length === 1) listbox = visibleListboxes[0];
    }
    if (!listbox) return [];

    const optionEls = Array.from(listbox.querySelectorAll?.('[role="option"], li[data-value]') || []);
    return optionEls.map((opt) => ({
      label: cleanText(opt.innerText || opt.textContent || opt.getAttribute?.("aria-label") || "", 120),
      value: cleanText(opt.getAttribute?.("data-value") || opt.getAttribute?.("value") || opt.innerText || opt.textContent || "", 120),
      disabled: opt.getAttribute?.("aria-disabled") === "true",
      _el: opt,
    }));
  }

  function getInspectableControls() {
    const nativeEls = Array.from(document.querySelectorAll("input, textarea, select") || []);
    const customEls = Array.from(
      document.querySelectorAll('[role="combobox"], [aria-haspopup="listbox"]') || []
    );
    const ariaRadioGroups = Array.from(document.querySelectorAll('[role="radiogroup"]') || []);

    // Combine without duplicating <input role="combobox">
    const seenEl = new Set();
    const combined = [];
    for (const el of [...nativeEls, ...customEls, ...ariaRadioGroups]) {
      if (!el || seenEl.has(el)) continue;
      seenEl.add(el);
      combined.push(el);
    }
    combined.sort((a, b) => {
      if (typeof a.compareDocumentPosition === "function") {
        const pos = a.compareDocumentPosition(b);
        if (pos & 4) return -1;
        if (pos & 2) return 1;
      }
      return 0;
    });

    const controls = [];
    const groupedRadioNames = new Set();
    const groupedCheckboxNames = new Set();

    // Count checkboxes sharing a name to distinguish single checkboxes from multi-choice checkbox groups
    const checkboxCountByName = new Map();
    for (const el of nativeEls) {
      if ((el.type || "").toLowerCase() === "checkbox" && el.name) {
        checkboxCountByName.set(el.name, (checkboxCountByName.get(el.name) || 0) + 1);
      }
    }

    for (const element of combined) {
      const tag = (element.tagName || "").toLowerCase();
      const type = (element.type || tag).toLowerCase();
      const role = (element.getAttribute?.("role") || "").toLowerCase();

      if (tag !== "select" && role !== "radiogroup" && !isCustomDropdownTrigger(element) && EXCLUDED_TYPES.has(type)) {
        continue;
      }
      if (element.disabled || element.readOnly || element.getAttribute?.("aria-hidden") === "true") {
        continue;
      }
      if (!isVisible(element)) {
        continue;
      }

      // ARIA radiogroup (e.g. Google Forms / MUI / Radix) — only when not wrapping native <input type="radio">
      if (role === "radiogroup") {
        const hasNativeRadios = (element.querySelectorAll?.('input[type="radio"]') || []).length > 0;
        if (hasNativeRadios) continue;
        const ariaRadios = Array.from(element.querySelectorAll?.('[role="radio"]') || []).filter(isVisible);
        if (ariaRadios.length === 0) continue;
        const groupLabel = getFieldLabel(element);
        if (shouldSkipField(element, groupLabel)) continue;

        controls.push({
          kind: "aria-radio-group",
          controlType: "radio-group",
          element,
          elements: ariaRadios,
          label: groupLabel,
          options: ariaRadios.map((r) => ({
            label: cleanText(
              r.getAttribute?.("aria-label") || r.innerText || r.textContent || r.getAttribute?.("data-value") || "",
              100
            ),
            value: cleanText(
              r.getAttribute?.("data-value") || r.getAttribute?.("value") || r.getAttribute?.("aria-label") || r.innerText || "",
              100
            ),
            disabled: r.getAttribute?.("aria-disabled") === "true",
          })),
        });
        continue;
      }

      // Group radio buttons by name
      if (type === "radio") {
        const radioKey = element.name || element.id || `__radio_${controls.length}`;
        if (groupedRadioNames.has(radioKey)) continue;
        groupedRadioNames.add(radioKey);

        const groupEls = element.name
          ? Array.from(document.querySelectorAll(`input[type="radio"][name="${CSS.escape(element.name)}"]`) || [])
          : [element];
        const activeGroup = groupEls.length > 0 ? groupEls : [element];
        const groupLabel = getGroupLabel(activeGroup, element);

        if (shouldSkipField(element, groupLabel)) continue;

        controls.push({
          kind: "radio-group",
          controlType: "radio-group",
          element,
          elements: activeGroup,
          label: groupLabel,
          options: activeGroup.map((r) => ({
            label: cleanText(
              (r.labels && r.labels[0]?.innerText) || r.closest?.("label")?.innerText || r.value || r.id || "",
              100
            ),
            value: r.value || "",
            disabled: Boolean(r.disabled),
          })),
        });
        continue;
      }

      // Group multi-choice checkboxes sharing the same name
      if (type === "checkbox" && element.name && (checkboxCountByName.get(element.name) || 0) >= 2) {
        if (groupedCheckboxNames.has(element.name)) continue;
        groupedCheckboxNames.add(element.name);

        const groupEls = Array.from(
          document.querySelectorAll(`input[type="checkbox"][name="${CSS.escape(element.name)}"]`) || []
        );
        const activeGroup = groupEls.length > 0 ? groupEls : [element];
        const groupLabel = getGroupLabel(activeGroup, element);

        if (shouldSkipField(element, groupLabel)) continue;

        controls.push({
          kind: "checkbox-group",
          controlType: "checkbox-group",
          element,
          elements: activeGroup,
          label: groupLabel,
          options: activeGroup.map((c) => ({
            label: cleanText(
              (c.labels && c.labels[0]?.innerText) || c.closest?.("label")?.innerText || c.value || c.id || "",
              100
            ),
            value: c.value || "",
            disabled: Boolean(c.disabled),
          })),
        });
        continue;
      }

      // Custom ARIA dropdown / combobox (non-native <select>)
      if (isCustomDropdownTrigger(element)) {
        const label = getFieldLabel(element);
        if (shouldSkipField(element, label)) continue;
        const opts = readCustomDropdownOptions(element).map(({ label: l, value: v, disabled: d }) => ({
          label: l,
          value: v,
          disabled: d,
        }));
        controls.push({
          kind: "custom-dropdown",
          controlType: "custom-dropdown",
          element,
          elements: [element],
          label,
          options: opts,
        });
        continue;
      }

      // Native <select>, <textarea>, single checkbox, or <input>
      const label = getFieldLabel(element);
      if (shouldSkipField(element, label)) continue;

      controls.push({
        kind: tag === "select" ? "select" : type === "checkbox" ? "checkbox" : type === "date" ? "date" : "text",
        controlType: tag === "select" ? "select-one" : type,
        element,
        elements: [element],
        label,
        options:
          tag === "select"
            ? Array.from(element.options || []).map((option) => ({
                label: option.label || option.text || "",
                value: option.value || "",
                disabled: Boolean(option.disabled),
              }))
            : [],
      });
    }

    return controls;
  }

  function hasUserEnteredValue(control) {
    if (!control) return false;
    const { kind, element, elements } = control;
    if (kind === "checkbox") {
      return Boolean(element.checked);
    }
    if (kind === "radio-group" || kind === "checkbox-group") {
      return (elements || [element]).some((el) => Boolean(el.checked));
    }
    if (kind === "aria-radio-group") {
      return (elements || []).some((el) => el.getAttribute?.("aria-checked") === "true");
    }
    if (kind === "custom-dropdown") {
      if (element.tagName === "INPUT") {
        return Boolean(element.value && element.value.trim());
      }
      const selectedAttr = element.getAttribute?.("aria-activedescendant");
      return Boolean(selectedAttr);
    }
    return Boolean(element.value && element.value.trim());
  }

  /**
   * Inspect all supported HTML and custom ARIA form controls with rich context.
   */
  function inspectPage() {
    const controls = getInspectableControls();
    const fields = controls.map((control, index) => {
      const element = control.element;
      const tag = (element.tagName || "").toLowerCase();
      const type = (element.type || tag).toLowerCase();
      const { sectionTitle, nearbyHeading } = getSectionAndHeading(element);
      const ariaLabel = cleanText(element.getAttribute?.("aria-label") || "", 120);
      const ariaDescription = getAriaDescription(element);
      const surroundingText = getSurroundingText(element);
      const isConsent =
        (control.kind === "checkbox" || control.kind === "checkbox-group") &&
        CONSENT_REGEX.test(
          `${control.label} ${ariaLabel} ${ariaDescription} ${element.name || ""} ${surroundingText}`
        );

      return {
        index,
        websiteFieldId: cleanText(element.id || element.name || `field_${index}`, 48) + `_${index}`,
        tag,
        type:
          control.kind === "radio-group" || control.kind === "aria-radio-group"
            ? "radio"
            : control.kind === "checkbox-group"
            ? "checkbox"
            : type,
        controlType: control.controlType,
        label: control.label,
        name: element.name || "",
        id: element.id || "",
        placeholder: element.placeholder || "",
        autocomplete: element.autocomplete || element.getAttribute?.("autocomplete") || "",
        ariaLabel,
        ariaDescription,
        required: Boolean(element.required || element.getAttribute?.("aria-required") === "true"),
        pattern: element.getAttribute?.("pattern") || "",
        inputMode: element.getAttribute?.("inputmode") || "",
        readOnly: Boolean(element.readOnly),
        multiple: Boolean(element.multiple),
        nearbyHeading,
        sectionTitle,
        surroundingText,
        options: control.options,
        isConsent,
        hasValue: hasUserEnteredValue(control),
      };
    });

    return {
      page: {
        title: document.title,
        url: window.location?.href || "",
      },
      totalFields: fields.length,
      fields,
    };
  }

  // ─── Dedicated Fill & Selection Handlers (with Verification) ────────────────

  function nativeSet(element, value) {
    const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value"
    )?.set;

    const nativeTextAreaSetter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value"
    )?.set;

    if (element.tagName === "TEXTAREA" && nativeTextAreaSetter) {
      nativeTextAreaSetter.call(element, value);
    } else if (nativeInputValueSetter) {
      nativeInputValueSetter.call(element, value);
    } else {
      element.value = value;
    }

    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function fillTextField(element, value) {
    const str = value.toString();
    nativeSet(element, str);
    return element.value === str;
  }

  function fillDateField(element, value) {
    const d = new Date(value);
    const formatted = !isNaN(d.getTime()) ? d.toISOString().split("T")[0] : value.toString();
    nativeSet(element, formatted);
    return Boolean(element.value);
  }

  function selectNativeOption(element, value, optionAliases = null) {
    const options = Array.from(element.options || []).map((o) => ({
      label: o.text || o.label || "",
      value: o.value || "",
      disabled: Boolean(o.disabled),
    }));
    const match = matchOptionDescriptor(value, options, optionAliases);
    if (!match) {
      return { success: false, reason: "No matching dropdown option found" };
    }
    element.value = match.value;
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
    const verified = element.value === match.value;
    return verified
      ? { success: true, selectedValue: match.value }
      : { success: false, reason: "Dropdown selection did not persist" };
  }

  function selectRadioOption(elements, value, optionAliases = null) {
    const descriptors = elements.map((r, idx) => ({
      index: idx,
      label: (r.labels && r.labels[0]?.innerText) || r.closest?.("label")?.innerText || r.value || r.id || "",
      value: r.value || "",
      disabled: Boolean(r.disabled),
    }));
    const match = matchOptionDescriptor(value, descriptors, optionAliases);
    if (!match) {
      return { success: false, reason: "No matching radio option found" };
    }
    const targetRadio = elements[match.index];
    targetRadio.checked = true;
    targetRadio.dispatchEvent(new Event("input", { bubbles: true }));
    targetRadio.dispatchEvent(new Event("change", { bubbles: true }));
    return targetRadio.checked
      ? { success: true, selectedValue: targetRadio.value }
      : { success: false, reason: "Radio selection failed" };
  }

  function selectAriaRadioOption(elements, value, optionAliases = null) {
    const descriptors = elements.map((r, idx) => ({
      index: idx,
      label: r.getAttribute?.("aria-label") || r.innerText || r.textContent || r.getAttribute?.("data-value") || "",
      value: r.getAttribute?.("data-value") || r.getAttribute?.("value") || r.getAttribute?.("aria-label") || r.innerText || "",
      disabled: r.getAttribute?.("aria-disabled") === "true",
    }));
    const match = matchOptionDescriptor(value, descriptors, optionAliases);
    if (!match) {
      return { success: false, reason: "No matching radio option found" };
    }
    const target = elements[match.index];
    target.click?.();
    const verified = target.getAttribute?.("aria-checked") === "true";
    return verified
      ? { success: true, selectedValue: match.value || match.label }
      : { success: false, reason: "ARIA radio selection could not be verified" };
  }

  function handleCheckboxControl(control, value) {
    if (control.kind === "checkbox-group") {
      const items = Array.isArray(value)
        ? value
        : String(value || "")
            .split(/[,;\n]+/)
            .map((s) => s.trim())
            .filter(Boolean);

      const descriptors = control.elements.map((c, idx) => ({
        index: idx,
        label: (c.labels && c.labels[0]?.innerText) || c.closest?.("label")?.innerText || c.value || c.id || "",
        value: c.value || "",
        disabled: Boolean(c.disabled),
      }));

      let matchedCount = 0;
      for (const item of items) {
        const match = matchOptionDescriptor(item, descriptors);
        if (match) {
          const cb = control.elements[match.index];
          if (!cb.checked) {
            cb.checked = true;
            cb.dispatchEvent(new Event("input", { bubbles: true }));
            cb.dispatchEvent(new Event("change", { bubbles: true }));
          }
          if (cb.checked) matchedCount++;
        }
      }
      return matchedCount > 0
        ? { success: true, selectedCount: matchedCount }
        : { success: false, reason: "No matching checkbox option found" };
    }

    const checked =
      value === true ||
      value === "true" ||
      value === "1" ||
      String(value).trim().toLowerCase() === "yes";
    if (control.element.checked !== checked) {
      control.element.checked = checked;
      control.element.dispatchEvent(new Event("input", { bubbles: true }));
      control.element.dispatchEvent(new Event("change", { bubbles: true }));
    }
    return control.element.checked === checked
      ? { success: true }
      : { success: false, reason: "Checkbox state verification failed" };
  }

  function waitForCondition(predicate, timeoutMs = 800, intervalMs = 50) {
    const immediate = predicate();
    if (immediate) return Promise.resolve(immediate);

    return new Promise((resolve) => {
      let settled = false;
      let timer = null;
      let observer = null;

      const finish = (val) => {
        if (settled) return;
        settled = true;
        if (timer) clearInterval(timer);
        if (observer) observer.disconnect();
        resolve(val);
      };

      const started = Date.now();
      if (typeof MutationObserver !== "undefined" && document.body) {
        observer = new MutationObserver(() => {
          const res = predicate();
          if (res) finish(res);
        });
        observer.observe(document.body, { childList: true, subtree: true, attributes: true });
      }

      timer = setInterval(() => {
        const res = predicate();
        if (res) {
          finish(res);
        } else if (Date.now() - started >= timeoutMs) {
          finish(null);
        }
      }, intervalMs);
    });
  }

  async function selectCustomDropdown(triggerEl, value, optionAliases = null) {
    try {
      triggerEl.focus?.();
      triggerEl.click?.();

      // If searchable <input role="combobox">, type query to filter options
      if (triggerEl.tagName === "INPUT") {
        nativeSet(triggerEl, value.toString());
      } else {
        const nestedInput = triggerEl.querySelector?.("input");
        if (nestedInput) {
          nativeSet(nestedInput, value.toString());
        }
      }

      const options = await waitForCondition(() => {
        const opts = readCustomDropdownOptions(triggerEl);
        return opts.length > 0 ? opts : null;
      }, 900);

      if (!options || options.length === 0) {
        return { success: false, reason: "Custom dropdown options did not open" };
      }

      const match = matchOptionDescriptor(value, options, optionAliases);
      if (!match || !match._el) {
        return { success: false, reason: "No matching custom dropdown option found" };
      }

      match._el.click?.();
      if (match._el.setAttribute) {
        // Check if React/ARIA updated selection
      }
      const verified = await waitForCondition(() => {
        const selectedAttr = match._el.getAttribute?.("aria-selected");
        const triggerText = normOption(triggerEl.value || triggerEl.innerText || triggerEl.textContent || "");
        const targetNorm = normOption(match.label || match.value);
        if (selectedAttr === "true") return true;
        if (triggerText && targetNorm && (triggerText === targetNorm || triggerText.includes(targetNorm))) {
          return true;
        }
        return false;
      }, 400);

      return verified
        ? { success: true, selectedValue: match.label || match.value }
        : { success: false, reason: "Custom dropdown selection could not be verified" };
    } catch (err) {
      return { success: false, reason: err.message || "Custom dropdown error" };
    }
  }

  async function fillSingleControl(control, mapping) {
    const { element, elements, kind } = control;
    const value = mapping.value;
    if (!element || value === null || value === undefined) {
      return { success: false, reason: "Empty value" };
    }

    // Never accept consent checkboxes automatically unless user explicitly approved
    if (
      (kind === "checkbox" || kind === "checkbox-group") &&
      CONSENT_REGEX.test(`${control.label} ${element.name || ""}`) &&
      !mapping.explicitConsentApproved
    ) {
      return { success: false, reason: "Consent checkbox requires manual approval" };
    }

    try {
      if (kind === "select") {
        return selectNativeOption(element, value, mapping.optionAliases);
      }
      if (kind === "radio-group") {
        return selectRadioOption(elements, value, mapping.optionAliases);
      }
      if (kind === "aria-radio-group") {
        return selectAriaRadioOption(elements, value, mapping.optionAliases);
      }
      if (kind === "checkbox" || kind === "checkbox-group") {
        return handleCheckboxControl(control, value);
      }
      if (kind === "custom-dropdown") {
        return await selectCustomDropdown(element, value, mapping.optionAliases);
      }
      if (kind === "date") {
        const ok = fillDateField(element, value);
        return ok ? { success: true } : { success: false, reason: "Date fill verification failed" };
      }

      const ok = fillTextField(element, value);
      return ok ? { success: true } : { success: false, reason: "Text fill verification failed" };
    } catch (err) {
      console.error("[AutFill Content] Fill error:", err);
      return { success: false, reason: err.message || "Fill error" };
    }
  }

  function snapshotOptionSignature(control) {
    if (!control) return "";
    if (control.kind === "select") {
      return Array.from(control.element.options || [])
        .map((o) => `${o.value}:${o.text}`)
        .join("|");
    }
    if (control.kind === "custom-dropdown") {
      return readCustomDropdownOptions(control.element)
        .map((o) => `${o.value}:${o.label}`)
        .join("|");
    }
    return "";
  }

  /**
   * Execute autofill given a list of field-value mappings.
   * Supports dependent dropdowns (e.g. Country -> State -> City) by ordering parent selections
   * first and waiting for dynamic option updates before filling dependent fields.
   *
   * Each mapping: { index, value, overwrite, profileKey?, dependsOn?, explicitConsentApproved? }
   */
  async function autofillFields(fieldMappings) {
    let controls = getInspectableControls();
    const results = [];

    const dependentKeys = new Set(["state", "district", "city"]);
    const isDependentMapping = (m) =>
      Boolean(m.dependsOn) || dependentKeys.has(m.profileKey || "");

    const primaryMappings = fieldMappings.filter((m) => !isDependentMapping(m));
    const dependentMappings = fieldMappings.filter((m) => isDependentMapping(m));

    // Track initial option signatures for dependent dropdowns so we can detect async reloads
    const initialSignatures = new Map();
    for (const dep of dependentMappings) {
      const ctrl = controls[dep.index];
      if (ctrl) initialSignatures.set(dep.index, snapshotOptionSignature(ctrl));
    }

    let parentChanged = false;

    for (const mapping of primaryMappings) {
      const control = controls[mapping.index];
      if (!control) {
        results.push({ index: mapping.index, success: false, reason: "Element not found" });
        continue;
      }
      if (hasUserEnteredValue(control) && !mapping.overwrite) {
        results.push({ index: mapping.index, success: false, reason: "Field already has value" });
        continue;
      }

      const outcome = await fillSingleControl(control, mapping);
      if (outcome.success && (control.kind === "select" || control.kind === "custom-dropdown")) {
        parentChanged = true;
      }
      results.push({ index: mapping.index, ...outcome });
    }

    // Dependent stage (Country -> State -> City)
    const depOrder = { state: 1, district: 2, city: 3 };
    dependentMappings.sort(
      (a, b) => (depOrder[a.profileKey] || 9) - (depOrder[b.profileKey] || 9)
    );

    for (const mapping of dependentMappings) {
      // Wait for dependent options to update if a parent dropdown changed
      if (parentChanged) {
        const initialSig = initialSignatures.get(mapping.index) || "";
        await waitForCondition(() => {
          const latestControls = getInspectableControls();
          const ctrl = latestControls[mapping.index];
          if (!ctrl) return false;
          if (ctrl.kind !== "select" && ctrl.kind !== "custom-dropdown") return true;
          const currentSig = snapshotOptionSignature(ctrl);
          const hasRealOptions =
            ctrl.kind === "select"
              ? Array.from(ctrl.element.options || []).some((o) => o.value && !o.disabled)
              : true;
          if (currentSig !== initialSig && hasRealOptions) return true;
          return false;
        }, 2500);
        controls = getInspectableControls();
      }

      const control = controls[mapping.index];
      if (!control) {
        results.push({ index: mapping.index, success: false, reason: "Dependent element not found" });
        continue;
      }
      if (hasUserEnteredValue(control) && !mapping.overwrite) {
        results.push({ index: mapping.index, success: false, reason: "Field already has value" });
        continue;
      }

      const outcome = await fillSingleControl(control, mapping);
      if (outcome.success && (control.kind === "select" || control.kind === "custom-dropdown")) {
        parentChanged = true;
      }
      results.push({ index: mapping.index, ...outcome });
    }

    results.sort((a, b) => a.index - b.index);
    return results;
  }

  // ─── Message Listener ───────────────────────────────────────────────────────

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "AUTFILL_INSPECT_PAGE") {
      try {
        const result = inspectPage();
        console.log(`[AutFill Content] Inspected page: totalFields=${result.totalFields}`);
        sendResponse(result);
      } catch (error) {
        console.error("[AutFill Content] Inspect error:", error.message);
        sendResponse({ error: error.message });
      }
      return true;
    }

    if (message.type === "AUTFILL_EXECUTE") {
      const fieldMappings = message.data?.fieldMappings;
      if (!Array.isArray(fieldMappings)) {
        sendResponse({ success: false, error: "Invalid fieldMappings" });
        return true;
      }
      autofillFields(fieldMappings)
        .then((results) => {
          const successCount = results.filter((r) => r.success).length;
          console.log(
            `[AutFill Content] Executed autofill: requested=${fieldMappings.length}, filled=${successCount}`
          );
          sendResponse({ success: true, results, successCount });
        })
        .catch((error) => {
          console.error("[AutFill Content] Execute error:", error.message);
          sendResponse({ success: false, error: error.message });
        });
      return true;
    }
  });
})();
