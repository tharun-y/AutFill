(() => {
  if (globalThis.__AUTFILL_INSPECTOR_INSTALLED) {
    return;
  }
  globalThis.__AUTFILL_INSPECTOR_INSTALLED = true;
  console.log("[AutFill Content] Universal Inspector initialized");

  const autfillRegistry = new Map();
  let uidCounter = 0;
  let dynamicVersion = 0;
  let isMutatingByAutFill = false;

  // ─── Helpers: Text & Deep Shadow DOM Traversal ──────────────────────────────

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

  function getShadow(el) {
    if (el.shadowRoot) return el.shadowRoot;
    try {
      // Extension content scripts can also reach closed shadow roots
      if (typeof chrome !== "undefined" && chrome.dom?.openOrClosedShadowRoot && el instanceof HTMLElement) {
        return chrome.dom.openOrClosedShadowRoot(el);
      }
    } catch {
      // ignore
    }
    return null;
  }

  function collectShadowRoots(root = document, seen = new Set()) {
    if (!root || seen.has(root)) return [];
    seen.add(root);
    const roots = [root];

    try {
      if (typeof document.createTreeWalker === "function" && typeof NodeFilter !== "undefined") {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
        let current = walker.nextNode();
        while (current) {
          const shadow = getShadow(current);
          if (shadow && !seen.has(shadow)) {
            roots.push(...collectShadowRoots(shadow, seen));
          }
          current = walker.nextNode();
        }
      } else if (typeof root.querySelectorAll === "function") {
        const all = root.querySelectorAll("*");
        for (const el of all) {
          if (el?.shadowRoot && !seen.has(el.shadowRoot)) {
            roots.push(...collectShadowRoots(el.shadowRoot, seen));
          }
        }
      }
    } catch {
      // Minimal test DOMs safely use root only
    }
    return roots;
  }

  function queryAllDeep(selector, root = document) {
    const results = [];
    const seen = new Set();
    for (const r of collectShadowRoots(root)) {
      if (!r || typeof r.querySelectorAll !== "function") continue;
      let list = [];
      try {
        list = Array.from(r.querySelectorAll(selector) || []);
      } catch {
        list = [];
      }
      for (const item of list) {
        if (item && !seen.has(item)) {
          seen.add(item);
          results.push(item);
        }
      }
    }
    return results;
  }

  function getElementByIdDeep(id, contextEl = null) {
    if (!id) return null;
    try {
      const rootNode = contextEl?.getRootNode?.();
      if (rootNode && typeof rootNode.getElementById === "function") {
        const found = rootNode.getElementById(id);
        if (found) return found;
      }
    } catch {
      // ignore
    }
    if (typeof document.getElementById === "function") {
      const top = document.getElementById(id);
      if (top) return top;
    }
    for (const r of collectShadowRoots(document)) {
      if (r && r !== document && typeof r.getElementById === "function") {
        const found = r.getElementById(id);
        if (found) return found;
      }
    }
    return null;
  }

  function escapeAttr(val) {
    if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
      return CSS.escape(val);
    }
    return String(val || "").replace(/(["\\])/g, "\\$1");
  }

  // ─── Visibility & Custom Styled Input Handling ──────────────────────────────

  function isElementDisplayed(element) {
    if (!element) return false;
    try {
      const rect = element.getBoundingClientRect ? element.getBoundingClientRect() : { width: 1, height: 1 };
      const style = window.getComputedStyle
        ? window.getComputedStyle(element)
        : { display: "block", visibility: "visible", opacity: "1" };
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
        return false;
      }
      if (rect.width === 0 && rect.height === 0) return false;
      return true;
    } catch {
      return true;
    }
  }

  function isVisible(element) {
    if (!element) return false;
    if (isElementDisplayed(element)) return true;
    const type = (element.type || "").toLowerCase();
    // Styled custom radios/checkboxes (Tailwind sr-only, MUI, AntD) keep <input> transparent inside a visible label
    if (type === "radio" || type === "checkbox") {
      try {
        const style = window.getComputedStyle
          ? window.getComputedStyle(element)
          : { display: "block", visibility: "visible" };
        if (style.display === "none" || style.visibility === "hidden") return false;
        if (element.labels && Array.from(element.labels).some(isElementDisplayed)) return true;
        const wrapLabel = element.closest?.("label");
        if (wrapLabel && isElementDisplayed(wrapLabel)) return true;
      } catch {
        // ignore
      }
    }
    return false;
  }

  // ─── Label, Question & Surrounding Context Extraction ───────────────────────

  function getIdsText(attrValue, contextEl) {
    if (!attrValue) return "";
    return cleanText(
      String(attrValue)
        .split(/\s+/)
        .map((id) => {
          const node = getElementByIdDeep(id, contextEl);
          return node?.innerText || node?.textContent || "";
        })
        .filter(Boolean)
        .join(" "),
      180
    );
  }

  function extractSafeText(container, selfEl) {
    if (!container) return "";
    const tag = (container.tagName || "").toLowerCase();
    if (tag === "form" || tag === "body" || tag === "html") return "";
    const childControls = container.querySelectorAll
      ? container.querySelectorAll("input, select, textarea").length || 0
      : 0;
    if (childControls > 2) return "";

    const raw = (container.innerText || container.textContent || "").trim();
    if (!raw || raw.length > 220) return "";
    const selfVal = (selfEl?.value || "").trim();
    return cleanText(selfVal ? raw.replace(selfVal, "") : raw, 140);
  }

  function getNearbyQuestionOrParentLabel(element) {
    let current = element;
    for (let depth = 0; depth < 3 && current; depth++) {
      let prev = current.previousElementSibling;
      let steps = 0;
      while (prev && steps < 3) {
        const prevTag = (prev.tagName || "").toLowerCase();
        const prevRole = (prev.getAttribute?.("role") || "").toLowerCase();
        const isLabelish =
          prevTag === "label" ||
          prevTag === "legend" ||
          prevTag === "th" ||
          prevTag === "dt" ||
          /^h[1-6]$/.test(prevTag) ||
          prevRole === "heading" ||
          /label|question|title|caption|prompt|field-name/i.test(
            `${prev.className || ""} ${prev.getAttribute?.("data-automation-id") || ""}`
          );
        if (isLabelish || prev.querySelector?.("label, .label, [role='heading']")) {
          const txt = extractSafeText(prev, element) || cleanText(prev.innerText || prev.textContent || "", 140);
          if (txt && txt.length <= 140) return txt;
        }
        if (depth === 0 && (prevTag === "span" || prevTag === "p" || prevTag === "div")) {
          const txt = extractSafeText(prev, element);
          if (txt && txt.length >= 2 && txt.length <= 100 && !/^(optional|required|\*)$/i.test(txt)) {
            return txt;
          }
        }
        prev = prev.previousElementSibling;
        steps++;
      }
      current = current.parentElement;
    }

    const wrapper = element.closest?.(
      ".form-group, .form-field, .field, .input-group, .ant-form-item, .MuiFormControl-root, [role='listitem'], [data-automation-id*='formField'], tr, dd"
    );
    if (wrapper) {
      if ((wrapper.tagName || "").toLowerCase() === "tr") {
        const th = wrapper.querySelector?.("th");
        if (th) return cleanText(th.innerText || th.textContent, 120);
      }
      if ((wrapper.tagName || "").toLowerCase() === "dd") {
        const dt = wrapper.previousElementSibling;
        if (dt && (dt.tagName || "").toLowerCase() === "dt") {
          return cleanText(dt.innerText || dt.textContent, 120);
        }
      }
      const qEl = wrapper.querySelector?.(
        "label, legend, [role='heading'], [class*='label'], [class*='question'], [data-automation-id*='label']"
      );
      if (qEl) {
        const txt = extractSafeText(qEl, element) || cleanText(qEl.innerText || qEl.textContent, 140);
        if (txt) return txt;
      }
    }
    return "";
  }

  function getFieldLabelDetails(element) {
    const labels = element.labels
      ? Array.from(element.labels).map((l) => (l.innerText || l.textContent || "").trim()).filter(Boolean)
      : [];

    let explicitFor = "";
    if (!labels.length && element.id) {
      try {
        const root = element.getRootNode?.() || document;
        const forEl = root.querySelector?.(`label[for="${escapeAttr(element.id)}"]`);
        if (forEl) explicitFor = cleanText(forEl.innerText || forEl.textContent, 120);
      } catch {
        // ignore
      }
    }

    const wrapLbl = cleanText(element.closest?.("label")?.innerText || element.closest?.("label")?.textContent || "", 120);
    const associatedLabel = cleanText(labels[0] || explicitFor || wrapLbl, 120);
    const ariaLabel = cleanText(element.getAttribute?.("aria-label") || "", 120);
    const ariaLabelledBy = getIdsText(element.getAttribute?.("aria-labelledby"), element);
    const fieldsetLegend = cleanText(
      element.closest?.("fieldset")?.querySelector?.("legend")?.innerText ||
        element.closest?.("fieldset")?.querySelector?.("legend")?.textContent ||
        "",
      120
    );
    const parentLabel = getNearbyQuestionOrParentLabel(element);
    const title = cleanText(element.getAttribute?.("title") || "", 120);
    const placeholder = cleanText(element.getAttribute?.("placeholder") || "", 120);

    const bestLabel = cleanText(
      associatedLabel ||
        ariaLabel ||
        ariaLabelledBy ||
        parentLabel ||
        fieldsetLegend ||
        placeholder ||
        title ||
        element.getAttribute?.("name") ||
        element.id ||
        "Unknown field",
      120
    );

    return {
      label: bestLabel,
      associatedLabel,
      ariaLabel,
      ariaLabelledBy,
      fieldsetLegend,
      parentLabel,
      questionText: ariaLabelledBy || parentLabel || associatedLabel,
      title,
    };
  }

  function getGroupLabelDetails(elements, fallbackEl) {
    const fieldsetLegend = cleanText(
      fallbackEl.closest?.("fieldset")?.querySelector?.("legend")?.innerText ||
        fallbackEl.closest?.("fieldset")?.querySelector?.("legend")?.textContent ||
        "",
      120
    );
    const group = fallbackEl.closest?.('[role="group"], [role="radiogroup"]');
    let groupLabel = "";
    if (group) {
      const aria = cleanText(group.getAttribute?.("aria-label") || "", 120);
      const labelledBy = getIdsText(group.getAttribute?.("aria-labelledby"), group);
      const heading = group.querySelector?.("h1,h2,h3,h4,h5,h6,legend,[role='heading'],[class*='label'],[class*='question']");
      groupLabel = cleanText(aria || labelledBy || heading?.innerText || heading?.textContent || "", 120);
    }
    const parentLabel = getNearbyQuestionOrParentLabel(fallbackEl);
    const single = getFieldLabelDetails(fallbackEl);
    const resolved = cleanText(
      fieldsetLegend || groupLabel || parentLabel || fallbackEl.getAttribute?.("name") || single.label,
      120
    );

    return {
      label: resolved,
      groupLabel: resolved,
      fieldsetLegend,
      parentLabel,
      questionText: resolved,
      associatedLabel: single.associatedLabel,
      ariaLabel: cleanText(group?.getAttribute?.("aria-label") || single.ariaLabel, 120),
      title: single.title,
    };
  }

  function getSectionAndHeading(element) {
    let sectionTitle = "";
    let nearbyHeading = "";

    const fieldset = element.closest?.("fieldset");
    if (fieldset) {
      sectionTitle = cleanText(fieldset.querySelector?.("legend")?.innerText || "", 120);
    }
    const section = element.closest?.("section, [data-section], .section, .form-section, form");
    if (!sectionTitle && section && section.tagName !== "FORM") {
      const h = section.querySelector?.("h1,h2,h3,h4,h5,h6,[role='heading'],legend");
      if (h) sectionTitle = cleanText(h.innerText || h.textContent, 120);
    }

    let node = element;
    for (let depth = 0; depth < 4 && node && !nearbyHeading; depth++) {
      let prev = node.previousElementSibling;
      let steps = 0;
      while (prev && steps < 5) {
        if (/^H[1-6]$/.test(prev.tagName) || prev.getAttribute?.("role") === "heading") {
          nearbyHeading = cleanText(prev.innerText || prev.textContent, 120);
          break;
        }
        const nested = prev.querySelector?.("h1,h2,h3,h4,h5,h6,[role='heading']");
        if (nested) {
          nearbyHeading = cleanText(nested.innerText || nested.textContent, 120);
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
    const container =
      element.closest?.(".form-group, .field, .input-group, .ant-form-item, .MuiFormControl-root, fieldset, div") ||
      element.parentElement;
    if (!container) return "";
    const hints = container.querySelectorAll?.(
      "small, .help-text, .hint, .description, [class*='helper'], [class*='hint'], [class*='FormHelperText']"
    );
    if (!hints || hints.length === 0) return "";
    return cleanText(
      Array.from(hints)
        .map((h) => h.innerText || h.textContent || "")
        .join(" "),
      200
    );
  }

  // ─── Hard Security & Consent Filtering ──────────────────────────────────────

  const EXCLUDED_TYPES = new Set(["hidden", "submit", "button", "reset", "image", "password", "file"]);
  const SKIP_PATTERNS = [
    "password", "passcode", "captcha", "recaptcha", "hcaptcha", "turnstile",
    "otp", "one time", "one-time", "verification code", "security code",
    "cvv", "cvc", "card number", "credit card", "debit card", "card expiry",
    "auth token", "access token", "refresh token", "bearer", "csrf",
  ];
  const SKIP_AUTOCOMPLETE = new Set([
    "current-password", "new-password", "one-time-code",
    "cc-number", "cc-exp", "cc-exp-month", "cc-exp-year", "cc-csc",
  ]);
  const CONSENT_REGEX =
    /\b(terms|conditions|privacy|policy|consent|agree|declaration|certify|newsletter|marketing|promotional|gdpr|data\s*sharing|opt[\s-]?in)\b/i;

  function shouldSkipField(element, overrideLabel = "") {
    const ac = (element.getAttribute?.("autocomplete") || "").trim().toLowerCase();
    if (SKIP_AUTOCOMPLETE.has(ac)) return true;

    const combined = [
      element.getAttribute?.("name") || "",
      element.getAttribute?.("id") || "",
      element.getAttribute?.("placeholder") || "",
      element.getAttribute?.("aria-label") || "",
      overrideLabel || "",
    ]
      .join(" ")
      .toLowerCase();

    return SKIP_PATTERNS.some((p) =>
      p.length <= 4 ? new RegExp(`(^|[^a-z])${p}([^a-z]|$)`).test(combined) : combined.includes(p)
    ) || /\btoken\b/.test(combined);
  }

  // ─── Option Descriptor Matcher (with AI optionAliases & Equivalences) ───────

  const EQUIVALENCE_GROUPS = [
    ["male", "m", "man", "boy", "purush"],
    ["female", "f", "woman", "girl", "mahila", "stree"],
    ["other", "o", "non binary", "nonbinary", "nb"],
    ["prefer not to say", "rather not say", "decline", "prefer not to disclose"],
    ["single", "unmarried", "never married"],
    ["married", "m"],
    ["india", "in", "ind", "bharat"],
    ["united states", "united states of america", "us", "usa"],
    ["united kingdom", "uk", "gb", "gbr", "great britain"],
    ["canada", "ca", "can"],
    ["australia", "au", "aus"],
    ["undergraduate", "bachelors", "bachelor", "bachelors degree", "bachelor degree", "b tech", "btech", "b e", "be", "bsc", "ba", "bcom", "bca", "bba", "ug"],
    ["postgraduate", "masters", "master", "masters degree", "master degree", "m tech", "mtech", "me", "msc", "ma", "mba", "mca", "pg"],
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
    if (rawValue === null || rawValue === undefined || !Array.isArray(options)) return null;
    const target = normOption(rawValue);
    if (!target) return null;

    const candidates = options.filter((o) => {
      if (!o || o.disabled) return false;
      const v = normOption(o.value);
      const l = normOption(o.label);
      return (v !== "" || l !== "") && !/^select\b|^choose\b|^--|^please\b/.test(l);
    });
    if (candidates.length === 0) return null;

    if (optionAliases && typeof optionAliases === "object") {
      const aliasTarget = optionAliases[target] || optionAliases[String(rawValue).trim().toLowerCase()];
      if (aliasTarget) {
        const aliasNorm = normOption(aliasTarget);
        const hit = candidates.find((o) => normOption(o.label) === aliasNorm || normOption(o.value) === aliasNorm);
        if (hit) return hit;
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
    const wordHits = candidates.filter((o) => {
      const l = normOption(o.label);
      const v = normOption(o.value);
      return (l && boundaryRe.test(l)) || (v && boundaryRe.test(v));
    });
    if (wordHits.length === 1) return wordHits[0];
    return null;
  }

  // ─── Control Discovery & Framework Custom Dropdown Detection ────────────────

  function isContentEditableControl(el) {
    if (!el || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)) return false;
    const ce = (el.getAttribute?.("contenteditable") || "").toLowerCase();
    const role = (el.getAttribute?.("role") || "").toLowerCase();
    const isCE = ce === "true" || (ce === "" && el.hasAttribute?.("contenteditable"));
    if (!isCE && role !== "textbox") return false;
    const parentCE = el.parentElement?.closest?.('[contenteditable="true"], [contenteditable=""]');
    return !parentCE || parentCE === el;
  }

  function isCustomDropdownTrigger(el) {
    if (!el || el.tagName === "SELECT") return false;
    const role = (el.getAttribute?.("role") || "").toLowerCase();
    const hasPopup = (el.getAttribute?.("aria-haspopup") || "").toLowerCase();
    if (el.closest?.("nav, header, [role='navigation'], [role='menubar']")) return false;
    if (hasPopup === "menu") return false;
    if (role === "combobox" || hasPopup === "listbox") return true;

    const cls = typeof el.className === "string" ? el.className : "";
    if (/\b(ant-select-selector|select2-selection|MuiSelect-select)\b/.test(cls)) return true;
    if (
      /-control\b/.test(cls) &&
      el.querySelector?.("input[id^='react-select-'], input[role='combobox'], [class*='-placeholder'], [class*='-singleValue']")
    ) {
      return true;
    }
    if (
      el.tagName === "BUTTON" &&
      el.hasAttribute?.("aria-expanded") &&
      (hasPopup === "true" || /^headlessui-listbox-button/.test(el.id || "") || /\bdropdown-toggle\b/.test(cls))
    ) {
      return true;
    }
    return false;
  }

  function readCustomDropdownOptions(triggerEl) {
    const listId = triggerEl.getAttribute?.("aria-controls") || triggerEl.getAttribute?.("aria-owns");
    let listbox = listId ? getElementByIdDeep(listId, triggerEl) : null;
    if (!listbox) {
      listbox = triggerEl.parentElement?.querySelector?.('[role="listbox"], [role="menu"]') || null;
    }
    if (!listbox) {
      const portalSel =
        '[role="listbox"], .MuiMenu-paper [role="listbox"], .ant-select-dropdown:not(.ant-select-dropdown-hidden), [class*="-menu"] [role="listbox"], [class*="-MenuList"], .select2-results__options';
      const visible = queryAllDeep(portalSel).filter(isElementDisplayed);
      if (visible.length === 1) {
        listbox = visible[0];
      } else if (visible.length > 1) {
        listbox =
          visible.find(
            (lb) => (lb.querySelectorAll?.('[role="option"], li, [class*="-option"], .ant-select-item-option') || []).length > 0
          ) || null;
      }
    }
    if (!listbox) return [];

    const optionEls = Array.from(
      listbox.querySelectorAll?.(
        '[role="option"], [role="menuitem"], .MuiMenuItem-root, .ant-select-item-option, [class*="-option"], .select2-results__option, li[data-value]'
      ) || []
    );
    return optionEls.map((opt) => ({
      label: cleanText(opt.innerText || opt.textContent || opt.getAttribute?.("aria-label") || "", 120),
      value: cleanText(
        opt.getAttribute?.("data-value") || opt.getAttribute?.("value") || opt.innerText || opt.textContent || "",
        120
      ),
      disabled:
        opt.getAttribute?.("aria-disabled") === "true" ||
        /\bdisabled\b/i.test(typeof opt.className === "string" ? opt.className : ""),
      _el: opt,
    }));
  }

  function getInspectableControls() {
    const nativeEls = queryAllDeep("input, textarea, select");
    const customEls = queryAllDeep(
      '[role="combobox"], [aria-haspopup="listbox"], .ant-select-selector, .select2-selection, .MuiSelect-select, button[aria-expanded][aria-haspopup="true"], [class*="-control"]'
    ).filter(isCustomDropdownTrigger);
    const ariaRadioGroups = queryAllDeep('[role="radiogroup"]');
    const contentEditables = queryAllDeep('[contenteditable="true"], [contenteditable=""], [role="textbox"]').filter(
      isContentEditableControl
    );

    const swallowedInputs = new Set();
    for (const cEl of customEls) {
      if (!["INPUT", "TEXTAREA", "SELECT"].includes(cEl.tagName)) {
        const inner = cEl.querySelector?.("input, select");
        if (inner && inner !== cEl) swallowedInputs.add(inner);
      }
    }

    const seenEl = new Set();
    const combined = [];
    for (const el of [...nativeEls, ...customEls, ...ariaRadioGroups, ...contentEditables]) {
      if (!el || seenEl.has(el) || swallowedInputs.has(el)) continue;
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
    const unnamedRadios = new Set();

    const checkboxCounts = new Map();
    for (const el of nativeEls) {
      if ((el.type || "").toLowerCase() === "checkbox" && el.name) {
        checkboxCounts.set(el.name, (checkboxCounts.get(el.name) || 0) + 1);
      }
    }

    for (const element of combined) {
      const tag = (element.tagName || "").toLowerCase();
      const type = (element.type || tag).toLowerCase();
      const role = (element.getAttribute?.("role") || "").toLowerCase();
      const isCustom = isCustomDropdownTrigger(element);
      const isCE = isContentEditableControl(element);

      if (tag !== "select" && role !== "radiogroup" && !isCustom && !isCE && EXCLUDED_TYPES.has(type)) continue;
      if (element.disabled || element.getAttribute?.("aria-disabled") === "true") continue;
      if (element.readOnly && !isCustom) continue;
      if (element.getAttribute?.("aria-hidden") === "true" && !isVisible(element)) continue;
      if (!isVisible(element)) continue;

      if (role === "radiogroup") {
        if ((element.querySelectorAll?.('input[type="radio"]') || []).length > 0) continue;
        const ariaRadios = Array.from(element.querySelectorAll?.('[role="radio"]') || []).filter(isElementDisplayed);
        if (ariaRadios.length === 0) continue;
        const details = getGroupLabelDetails(ariaRadios, element);
        if (shouldSkipField(element, details.label)) continue;

        controls.push({
          kind: "aria-radio-group",
          controlType: "radio-group",
          element,
          elements: ariaRadios,
          ...details,
          options: ariaRadios.map((r) => ({
            label: cleanText(r.getAttribute?.("aria-label") || r.innerText || r.textContent || r.getAttribute?.("data-value") || "", 100),
            value: cleanText(r.getAttribute?.("data-value") || r.getAttribute?.("value") || r.getAttribute?.("aria-label") || r.innerText || "", 100),
            disabled: r.getAttribute?.("aria-disabled") === "true",
          })),
        });
        continue;
      }

      if (type === "radio") {
        if (unnamedRadios.has(element)) continue;
        if (element.name) {
          if (groupedRadioNames.has(element.name)) continue;
          groupedRadioNames.add(element.name);
        }

        const rootNode = element.getRootNode?.() || document;
        const groupEls = element.name
          ? Array.from(rootNode.querySelectorAll?.(`input[type="radio"][name="${escapeAttr(element.name)}"]`) || [])
          : Array.from(element.closest?.("fieldset, [role='radiogroup'], .form-group")?.querySelectorAll?.('input[type="radio"]:not([name])') || [element]);
        const activeGroup = groupEls.length > 0 ? groupEls : [element];
        for (const r of activeGroup) {
          if (!r.name) unnamedRadios.add(r);
        }
        const details = getGroupLabelDetails(activeGroup, element);
        if (shouldSkipField(element, details.label)) continue;

        controls.push({
          kind: "radio-group",
          controlType: "radio-group",
          element,
          elements: activeGroup,
          ...details,
          options: activeGroup.map((r) => ({
            label: cleanText((r.labels && r.labels[0]?.innerText) || r.closest?.("label")?.innerText || r.getAttribute?.("aria-label") || r.value || r.id || "", 100),
            value: r.value || "",
            disabled: Boolean(r.disabled),
          })),
        });
        continue;
      }

      if (type === "checkbox" && element.name && (checkboxCounts.get(element.name) || 0) >= 2) {
        if (groupedCheckboxNames.has(element.name)) continue;
        groupedCheckboxNames.add(element.name);

        const rootNode = element.getRootNode?.() || document;
        const groupEls = Array.from(rootNode.querySelectorAll?.(`input[type="checkbox"][name="${escapeAttr(element.name)}"]`) || []);
        const activeGroup = groupEls.length > 0 ? groupEls : [element];
        const details = getGroupLabelDetails(activeGroup, element);
        if (shouldSkipField(element, details.label)) continue;

        controls.push({
          kind: "checkbox-group",
          controlType: "checkbox-group",
          element,
          elements: activeGroup,
          ...details,
          options: activeGroup.map((c) => ({
            label: cleanText((c.labels && c.labels[0]?.innerText) || c.closest?.("label")?.innerText || c.getAttribute?.("aria-label") || c.value || c.id || "", 100),
            value: c.value || "",
            disabled: Boolean(c.disabled),
          })),
        });
        continue;
      }

      if (isCustom) {
        const innerSearch = element.tagName === "INPUT" ? element : element.querySelector?.("input");
        const details = getFieldLabelDetails(element);
        if ((!details.label || details.label === "Unknown field") && innerSearch) {
          const innerDetails = getFieldLabelDetails(innerSearch);
          if (innerDetails.label && innerDetails.label !== "Unknown field") Object.assign(details, innerDetails);
        }
        if (shouldSkipField(element, details.label)) continue;

        const isMulti =
          element.getAttribute?.("aria-multiselectable") === "true" ||
          /\bant-select-multiple\b/.test(typeof element.closest?.(".ant-select")?.className === "string" ? element.closest(".ant-select").className : "");

        const opts = readCustomDropdownOptions(element).map(({ label: l, value: v, disabled: d }) => ({
          label: l,
          value: v,
          disabled: d,
        }));

        controls.push({
          kind: "custom-dropdown",
          controlType: "custom-dropdown",
          element,
          searchInput: innerSearch || null,
          elements: [element],
          multiple: isMulti,
          ...details,
          options: opts,
        });
        continue;
      }

      if (isCE) {
        const details = getFieldLabelDetails(element);
        if (shouldSkipField(element, details.label)) continue;
        controls.push({
          kind: "contenteditable",
          controlType: "contenteditable",
          element,
          elements: [element],
          ...details,
          options: [],
        });
        continue;
      }

      const details = getFieldLabelDetails(element);
      if (shouldSkipField(element, details.label)) continue;

      const isMultiSelect = tag === "select" && Boolean(element.multiple);
      controls.push({
        kind: tag === "select" ? (isMultiSelect ? "select-multiple" : "select") : type === "checkbox" ? "checkbox" : type === "date" || type === "month" ? "date" : "text",
        controlType: tag === "select" ? (isMultiSelect ? "select-multiple" : "select-one") : type,
        element,
        elements: [element],
        multiple: isMultiSelect,
        ...details,
        options:
          tag === "select"
            ? Array.from(element.options || []).map((o) => ({
                label: o.label || o.text || "",
                value: o.value || "",
                disabled: Boolean(o.disabled),
              }))
            : [],
      });
    }

    return controls;
  }

  function hasUserEnteredValue(control) {
    if (!control) return false;
    const { kind, element, elements } = control;
    if (kind === "checkbox") return Boolean(element.checked);
    // A radio pre-selected by the page is a default, not a user's answer
    if (kind === "radio-group") return (elements || [element]).some((el) => el.checked && !el.defaultChecked);
    if (kind === "checkbox-group") return (elements || [element]).some((el) => Boolean(el.checked));
    if (kind === "aria-radio-group") return (elements || []).some((el) => el.getAttribute?.("aria-checked") === "true");
    if (kind === "select-multiple") return Array.from(element.options || []).some((o) => Boolean(o.selected && o.value));
    if (kind === "contenteditable") return Boolean((element.innerText || element.textContent || "").trim());
    if (kind === "custom-dropdown") {
      if (element.tagName === "INPUT") return Boolean(element.value && element.value.trim());
      if (element.getAttribute?.("aria-activedescendant")) return true;
      const singleVal = element.querySelector?.('[class*="-singleValue"], .ant-select-selection-item');
      return Boolean(singleVal && cleanText(singleVal.innerText || singleVal.textContent, 80));
    }
    return Boolean(element.value && element.value.trim());
  }

  function getInaccessibleFrames() {
    const blocked = [];
    try {
      for (const frame of Array.from(document.querySelectorAll?.("iframe") || [])) {
        try {
          if (!frame.contentDocument) {
            blocked.push({
              src: cleanText(frame.src || frame.id || "embedded iframe", 120),
              reason: "Cross-origin or sandboxed iframe could not be accessed",
            });
          }
        } catch {
          blocked.push({
            src: cleanText(frame.src || frame.id || "embedded iframe", 120),
            reason: "Cross-origin iframe restricted by browser security policy",
          });
        }
      }
    } catch {
      // ignore in mocked environments
    }
    return blocked;
  }

  function inspectPage(frameId = 0) {
    const controls = getInspectableControls();
    autfillRegistry.clear();

    const fields = controls.map((control, index) => {
      const element = control.element;
      const tag = (element.tagName || "").toLowerCase();
      const type = (element.type || tag).toLowerCase();
      const { sectionTitle, nearbyHeading } = getSectionAndHeading(element);
      const ariaLabel = control.ariaLabel || cleanText(element.getAttribute?.("aria-label") || "", 120);
      const ariaDescription = getIdsText(element.getAttribute?.("aria-describedby"), element);
      const surroundingText = getSurroundingText(element);
      const autfillUid = element.getAttribute?.("data-autfill-uid") || `af_${frameId}_${++uidCounter}`;

      try {
        element.setAttribute?.("data-autfill-uid", autfillUid);
      } catch {
        // ignore in minimal mock DOMs
      }

      const websiteFieldId = cleanText(element.id || element.name || `field_${index}`, 48) + `_${index}`;
      autfillRegistry.set(autfillUid, { ...control, autfillUid, websiteFieldId, index });

      const isConsent =
        (control.kind === "checkbox" || control.kind === "checkbox-group") &&
        CONSENT_REGEX.test(`${control.label} ${ariaLabel} ${ariaDescription} ${element.name || ""} ${surroundingText}`);

      return {
        index,
        frameFieldIndex: index,
        frameId,
        autfillUid,
        websiteFieldId,
        tag,
        type:
          control.kind === "radio-group" || control.kind === "aria-radio-group"
            ? "radio"
            : control.kind === "checkbox-group"
            ? "checkbox"
            : control.kind === "contenteditable"
            ? "textarea"
            : type,
        controlType: control.controlType,
        label: control.label,
        associatedLabel: control.associatedLabel || "",
        groupLabel: control.groupLabel || "",
        parentLabel: control.parentLabel || "",
        questionText: control.questionText || "",
        fieldsetLegend: control.fieldsetLegend || "",
        title: control.title || "",
        name: element.name || control.searchInput?.name || "",
        id: element.id || control.searchInput?.id || "",
        placeholder:
          element.placeholder ||
          control.searchInput?.placeholder ||
          cleanText(element.querySelector?.('[class*="-placeholder"], .ant-select-selection-placeholder')?.innerText || "", 100),
        autocomplete: element.autocomplete || element.getAttribute?.("autocomplete") || "",
        ariaLabel,
        ariaDescription,
        required: Boolean(element.required || element.getAttribute?.("aria-required") === "true"),
        inputMode: element.getAttribute?.("inputmode") || "",
        multiple: Boolean(control.multiple || element.multiple),
        nearbyHeading,
        sectionTitle,
        surroundingText,
        options: control.options,
        isConsent,
        hasValue: hasUserEnteredValue(control),
      };
    });

    return {
      page: { title: document.title, url: window.location?.href || "" },
      totalFields: fields.length,
      fields,
      inaccessibleFrames: frameId === 0 ? getInaccessibleFrames() : [],
      dynamicVersion,
    };
  }

  // ─── Framework Event Dispatch & Verified Fills ──────────────────────────────

  function dispatchFrameworkEvents(element) {
    try {
      element.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    } catch {
      element.dispatchEvent(new Event("input", { bubbles: true }));
    }
    try {
      element.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    } catch {
      element.dispatchEvent(new Event("change", { bubbles: true }));
    }
    try {
      element.dispatchEvent(new Event("blur", { bubbles: true }));
    } catch {
      // ignore
    }
  }

  function dispatchOpenEvents(el) {
    if (!el) return;
    el.focus?.();
    for (const evName of ["pointerdown", "mousedown", "mouseup"]) {
      try {
        if (typeof PointerEvent !== "undefined" && evName === "pointerdown") {
          el.dispatchEvent(new PointerEvent(evName, { bubbles: true, cancelable: true }));
        } else if (typeof MouseEvent !== "undefined") {
          el.dispatchEvent(new MouseEvent(evName, { bubbles: true, cancelable: true }));
        } else {
          el.dispatchEvent(new Event(evName, { bubbles: true }));
        }
      } catch {
        // ignore
      }
    }
    el.click?.();
  }

  function nativeSet(element, value) {
    const inputSet = Object.getOwnPropertyDescriptor(window.HTMLInputElement?.prototype || {}, "value")?.set;
    const textAreaSet = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement?.prototype || {}, "value")?.set;
    const selectSet = window.HTMLSelectElement?.prototype
      ? Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value")?.set
      : null;

    if (element.tagName === "TEXTAREA" && textAreaSet) textAreaSet.call(element, value);
    else if (element.tagName === "SELECT" && selectSet) selectSet.call(element, value);
    else if (element.tagName === "INPUT" && inputSet) inputSet.call(element, value);
    else element.value = value;

    dispatchFrameworkEvents(element);
  }

  function parseFlexibleDate(value) {
    const raw = String(value || "").trim();
    if (!raw) return null;
    const iso = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (iso) return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;

    const dmy = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    if (dmy) {
      const p1 = Number(dmy[1]);
      const p2 = Number(dmy[2]);
      const day = p2 > 12 && p1 <= 12 ? p2 : p1;
      const month = p2 > 12 && p1 <= 12 ? p1 : p2;
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        return `${dmy[3]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      }
    }
    const parsed = new Date(raw);
    if (isNaN(parsed.getTime())) return null;
    // Local date parts: toISOString() moves the date back a day in timezones like IST
    const pad = (n) => String(n).padStart(2, "0");
    return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}`;
  }

  function waitForCondition(predicate, timeoutMs = 800, intervalMs = 50) {
    try {
      const immediate = predicate();
      if (immediate) return Promise.resolve(immediate);
    } catch {
      return Promise.resolve(null);
    }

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
        try {
          observer = new MutationObserver(() => {
            try {
              const res = predicate();
              if (res) finish(res);
            } catch {
              finish(null);
            }
          });
          observer.observe(document.body, { childList: true, subtree: true, attributes: true });
        } catch {
          // ignore
        }
      }

      timer = setInterval(() => {
        try {
          const res = predicate();
          if (res) finish(res);
          else if (Date.now() - started >= timeoutMs) finish(null);
        } catch {
          finish(null);
        }
      }, intervalMs);
    });
  }

  function closeOpenDropdown(triggerEl) {
    try {
      if (typeof KeyboardEvent !== "undefined") {
        triggerEl.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      }
    } catch {
      // ignore
    }
  }

  async function selectCustomDropdown(control, value, optionAliases = null) {
    const triggerEl = control.element;
    const searchEl = control.searchInput || (triggerEl.tagName === "INPUT" ? triggerEl : triggerEl.querySelector?.("input"));
    try {
      dispatchOpenEvents(triggerEl);

      const targetItems = control.multiple
        ? String(value || "").split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean)
        : [String(value || "").trim()];

      let pickedAny = false;
      let lastLabel = "";

      for (const item of targetItems) {
        if (!item) continue;
        if (searchEl && !searchEl.readOnly) nativeSet(searchEl, item);

        const options = await waitForCondition(() => {
          const opts = readCustomDropdownOptions(triggerEl);
          return opts.length > 0 ? opts : null;
        }, 900);

        if (!options || options.length === 0) {
          closeOpenDropdown(triggerEl);
          if (!control.multiple) {
            return { success: false, verified: false, status: "failed", reason: "Custom dropdown options did not open" };
          }
          continue;
        }

        const match = matchOptionDescriptor(item, options, optionAliases);
        if (!match || !match._el) continue;

        dispatchOpenEvents(match._el);
        lastLabel = match.label || match.value;

        const verified = await waitForCondition(() => {
          if (match._el.getAttribute?.("aria-selected") === "true") return true;
          const trig = normOption(triggerEl.value || triggerEl.innerText || triggerEl.textContent || "");
          const tgt = normOption(match.label || match.value);
          return Boolean(trig && tgt && trig === tgt);
        }, 400);

        if (verified) pickedAny = true;
      }

      if (!pickedAny) {
        closeOpenDropdown(triggerEl);
        return {
          success: false,
          verified: false,
          status: "failed",
          reason: "No matching custom dropdown option found or selection could not be verified",
        };
      }
      return { success: true, verified: true, status: "verified", selectedValue: lastLabel };
    } catch (err) {
      closeOpenDropdown(triggerEl);
      return { success: false, verified: false, status: "failed", reason: err.message || "Custom dropdown error" };
    }
  }

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // If the framework replaced a node during re-render, find its successor
  function liveNode(el) {
    if (el.isConnected !== false) return el;
    const uid = el.getAttribute?.("data-autfill-uid");
    if (uid) {
      const hit = queryAllDeep(`[data-autfill-uid="${escapeAttr(uid)}"]`)[0];
      if (hit) return hit;
    }
    if (el.id) return getElementByIdDeep(el.id) || el;
    if (el.name) {
      const same = queryAllDeep(`[name="${escapeAttr(el.name)}"]`);
      return same.find((n) => n.value === el.value) || (same.length === 1 ? same[0] : el);
    }
    return el;
  }

  async function setChecked(input, wanted) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const el = liveNode(input);
      if (el.checked !== wanted) {
        // Real clicks only: assigning .checked first hides the change from React
        if (attempt < 2) el.click?.();
        else el.labels?.[0]?.click();
      }
      await sleep(150);
      const now = liveNode(input);
      if (now.isConnected !== false && now.checked === wanted) return true;
    }
    return false;
  }

  function adaptValue(element, raw) {
    let str = String(raw);
    const type = (element.type || "").toLowerCase();
    const max = Number(element.maxLength);
    if (type === "tel" && max > 0 && str.length > max) {
      const digits = str.replace(/\D/g, "");
      if (digits.length >= max) str = digits.slice(-max);
    }
    if (type === "number" || type === "range") {
      str = str.replace(/[,\s]/g, "");
    }
    if (type === "email") str = str.trim();
    if (type === "time") {
      const t = str.trim().match(/^(\d{1,2}):(\d{2})\s*([ap]m)?$/i);
      if (t) {
        let h = Number(t[1]);
        if (t[3]) h = (h % 12) + (t[3].toLowerCase() === "pm" ? 12 : 0);
        str = `${String(h).padStart(2, "0")}:${t[2]}`;
      }
    }
    return str;
  }

  async function setText(element, str) {
    const numeric = ["number", "range"].includes((element.type || "").toLowerCase());
    const same = (a) => a === str || (numeric && a !== "" && Number(a) === Number(str));
    for (let attempt = 0; attempt < 2; attempt++) {
      const el = liveNode(element);
      el.focus?.();
      nativeSet(el, str);
      await sleep(80); // masks and controlled inputs may revert the value
      if (same(liveNode(element).value)) return true;
    }
    return false;
  }

  async function fillSingleControl(control, mapping) {
    const { element, elements, kind } = control;
    const value = mapping.value;
    if (!element || value === null || value === undefined || value === "") {
      return { success: false, verified: false, status: "skipped", reason: "Empty value" };
    }

    if (
      (kind === "checkbox" || kind === "checkbox-group") &&
      CONSENT_REGEX.test(`${control.label} ${element.name || ""}`) &&
      !mapping.explicitConsentApproved
    ) {
      return { success: false, verified: false, status: "skipped", reason: "Consent checkbox requires manual approval" };
    }

    isMutatingByAutFill = true;
    try {
      if (kind === "select") {
        const opts = Array.from(element.options || []).map((o) => ({ label: o.text || o.label || "", value: o.value || "", disabled: Boolean(o.disabled) }));
        const match = matchOptionDescriptor(value, opts, mapping.optionAliases);
        if (!match) return { success: false, verified: false, status: "failed", reason: "No matching dropdown option found" };
        nativeSet(element, match.value);
        return element.value === match.value
          ? { success: true, verified: true, status: "verified", selectedValue: match.value }
          : { success: false, verified: false, status: "failed", reason: "Dropdown selection did not persist" };
      }

      if (kind === "select-multiple") {
        const items = Array.isArray(value) ? value : String(value).split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
        const opts = Array.from(element.options || []);
        const desc = opts.map((o, i) => ({ index: i, label: o.text || o.label || "", value: o.value || "", disabled: Boolean(o.disabled) }));
        const wanted = new Set();
        for (const item of items) {
          const m = matchOptionDescriptor(item, desc, mapping.optionAliases);
          if (m && opts[m.index]) wanted.add(m.index);
        }
        if (wanted.size === 0) {
          return { success: false, verified: false, status: "failed", reason: "No matching multi-select option found" };
        }
        opts.forEach((o, i) => {
          o.selected = wanted.has(i);
        });
        dispatchFrameworkEvents(element);
        return { success: true, verified: true, status: "verified", selectedCount: wanted.size };
      }

      if (kind === "radio-group") {
        const desc = elements.map((r, i) => ({
          index: i,
          label: (r.labels && r.labels[0]?.innerText) || r.closest?.("label")?.innerText || r.getAttribute?.("aria-label") || r.value || r.id || "",
          value: r.value || "",
          disabled: Boolean(r.disabled),
        }));
        const match = matchOptionDescriptor(value, desc, mapping.optionAliases);
        if (!match) return { success: false, verified: false, status: "failed", reason: "No matching radio option found" };
        const radio = elements[match.index];
        return (await setChecked(radio, true))
          ? { success: true, verified: true, status: "verified", selectedValue: radio.value }
          : { success: false, verified: false, status: "failed", reason: "Radio selection did not persist" };
      }

      if (kind === "aria-radio-group") {
        const desc = elements.map((r, i) => ({
          index: i,
          label: r.getAttribute?.("aria-label") || r.innerText || r.textContent || r.getAttribute?.("data-value") || "",
          value: r.getAttribute?.("data-value") || r.getAttribute?.("value") || r.getAttribute?.("aria-label") || r.innerText || "",
          disabled: r.getAttribute?.("aria-disabled") === "true",
        }));
        const match = matchOptionDescriptor(value, desc, mapping.optionAliases);
        if (!match) return { success: false, verified: false, status: "failed", reason: "No matching radio option found" };
        const target = elements[match.index];
        dispatchOpenEvents(target);
        const checked = await waitForCondition(() => target.getAttribute?.("aria-checked") === "true", 500);
        return checked
          ? { success: true, verified: true, status: "verified", selectedValue: match.value || match.label }
          : { success: false, verified: false, status: "failed", reason: "ARIA radio selection could not be verified" };
      }

      if (kind === "checkbox-group") {
        const items = Array.isArray(value) ? value : String(value).split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
        const desc = elements.map((c, i) => ({
          index: i,
          label: (c.labels && c.labels[0]?.innerText) || c.closest?.("label")?.innerText || c.getAttribute?.("aria-label") || c.value || c.id || "",
          value: c.value || "",
          disabled: Boolean(c.disabled),
        }));
        const wanted = new Set();
        for (const item of items) {
          const m = matchOptionDescriptor(item, desc, mapping.optionAliases);
          if (m) wanted.add(m.index);
        }
        if (wanted.size === 0) {
          return { success: false, verified: false, status: "failed", reason: "No matching checkbox option found" };
        }
        // Overwrite: tick wanted boxes and untick the others
        let allOk = true;
        for (let i = 0; i < elements.length; i++) {
          if (elements[i].disabled) continue;
          if (!(await setChecked(elements[i], wanted.has(i)))) allOk = false;
        }
        if (!allOk) return { success: false, verified: false, status: "failed", reason: "Checkbox selection did not persist" };
        return wanted.size < items.length
          ? { success: true, verified: true, status: "partial", selectedCount: wanted.size, reason: "Some values had no matching checkbox" }
          : { success: true, verified: true, status: "verified", selectedCount: wanted.size };
      }

      if (kind === "checkbox") {
        const checked = value === true || ["true", "1", "yes", "on", "checked"].includes(String(value).trim().toLowerCase());
        return (await setChecked(element, checked))
          ? { success: true, verified: true, status: "verified" }
          : { success: false, verified: false, status: "failed", reason: "Checkbox verification failed" };
      }

      if (kind === "custom-dropdown") {
        return await selectCustomDropdown(control, value, mapping.optionAliases);
      }

      if (kind === "contenteditable") {
        const str = value.toString();
        element.focus?.();
        let inserted = false;
        try {
          // Goes through the browser's editing pipeline, which rich editors listen to
          document.getSelection()?.selectAllChildren(element);
          inserted = document.execCommand("insertText", false, str);
        } catch {
          inserted = false;
        }
        const matches = () => cleanText(element.innerText || element.textContent, 500) === cleanText(str, 500);
        if (!inserted || !matches()) {
          element.textContent = str;
          dispatchFrameworkEvents(element);
        } else {
          element.dispatchEvent(new Event("blur", { bubbles: true }));
        }
        await sleep(80);
        return matches()
          ? { success: true, verified: true, status: "verified" }
          : { success: false, verified: false, status: "failed", reason: "Contenteditable verification failed" };
      }

      if (kind === "date") {
        const inputType = (element.type || "date").toLowerCase();
        let formatted = value.toString().trim();
        if (!(inputType === "month" && /^\d{4}-\d{2}$/.test(formatted))) {
          const iso = parseFlexibleDate(formatted);
          if (iso) formatted = inputType === "month" ? iso.slice(0, 7) : iso;
        }
        return (await setText(element, formatted))
          ? { success: true, verified: true, status: "verified" }
          : { success: false, verified: false, status: "failed", reason: "Date fill verification failed" };
      }

      return (await setText(element, adaptValue(element, value)))
        ? { success: true, verified: true, status: "verified" }
        : { success: false, verified: false, status: "failed", reason: "Value was rejected or reverted by the page" };
    } catch (err) {
      return { success: false, verified: false, status: "failed", reason: err.message || "Fill error" };
    } finally {
      isMutatingByAutFill = false;
    }
  }

  function snapshotOptionSignature(control) {
    if (!control) return "";
    if (control.kind === "select" || control.kind === "select-multiple") {
      return Array.from(control.element.options || []).map((o) => `${o.value}:${o.text}`).join("|");
    }
    if (control.kind === "custom-dropdown") {
      return readCustomDropdownOptions(control.element).map((o) => `${o.value}:${o.label}`).join("|");
    }
    return "";
  }

  function resolveLiveControl(mapping, fallbackControls) {
    if (mapping.autfillUid && autfillRegistry.has(mapping.autfillUid)) {
      const reg = autfillRegistry.get(mapping.autfillUid);
      if (reg?.element && reg.element.isConnected !== false) return reg;
    }
    const byUid = mapping.autfillUid
      ? fallbackControls.find((c) => c.element?.getAttribute?.("data-autfill-uid") === mapping.autfillUid)
      : null;
    if (byUid) return byUid;
    const only = (test) => {
      const hits = fallbackControls.filter(test);
      return hits.length === 1 ? hits[0] : null;
    };
    const found =
      (mapping.id && only((c) => c.element?.id === mapping.id)) ||
      (mapping.name && only((c) => c.element?.name === mapping.name)) ||
      (mapping.label && only((c) => c.label === mapping.label && c.controlType === (mapping.controlType || c.controlType)));
    if (found) return found;
    // Position is only trusted when nothing else identifies the field, to avoid filling the wrong one
    const identified = mapping.autfillUid || mapping.id || mapping.name || mapping.label;
    return identified ? null : fallbackControls[mapping.index] || null;
  }

  // Re-check after all fills: late re-renders can undo earlier fields
  async function repairReverted(filled, results) {
    await sleep(400);
    for (const { mapping, resultPos } of filled) {
      const control = resolveLiveControl(mapping, getInspectableControls());
      if (!control || isStillApplied(control, results[resultPos].applied)) continue;
      const outcome = await fillSingleControl(control, mapping);
      const applied = outcome.success ? snapshotState(control) : null;
      Object.assign(results[resultPos], outcome, { applied, retried: true });
      await sleep(150);
      const after = resolveLiveControl(mapping, getInspectableControls());
      if (outcome.success && after && !isStillApplied(after, applied)) {
        Object.assign(results[resultPos], { success: false, verified: false, status: "failed", reason: "Page keeps reverting this field" });
      }
    }
    for (const r of results) delete r.applied;
  }

  function snapshotState(control) {
    const el = liveNode(control.element);
    if (control.kind === "radio-group" || control.kind === "checkbox-group") {
      return (control.elements || []).map((e) => (liveNode(e).checked ? "1" : "0")).join("");
    }
    if (control.kind === "checkbox") return String(el.checked);
    if (control.kind === "select-multiple") return Array.from(el.options).map((o) => (o.selected ? "1" : "0")).join("");
    if (control.kind === "aria-radio-group") return (control.elements || []).map((e) => liveNode(e).getAttribute("aria-checked")).join(",");
    if (control.kind === "contenteditable") return cleanText(el.innerText || el.textContent, 500);
    if (control.kind === "custom-dropdown") return null;
    return String(el.value);
  }

  function isStillApplied(control, applied) {
    return applied === null || applied === undefined || snapshotState(control) === applied;
  }

  async function autofillFields(rawMappings) {
    // Always overwrite existing values
    const fieldMappings = rawMappings.map((m) => ({ ...m, overwrite: true }));
    let controls = getInspectableControls();
    const results = [];
    const filled = [];
    const depKeys = new Set(["state", "district", "city", "address.state", "address.district", "address.city"]);
    const isDep = (m) => Boolean(m.dependsOn) || depKeys.has(m.profileKey || "");

    const primary = fieldMappings.filter((m) => !isDep(m));
    const dependent = fieldMappings.filter((m) => isDep(m));

    const initialSigs = new Map();
    for (const dep of dependent) {
      const ctrl = resolveLiveControl(dep, controls);
      if (ctrl) initialSigs.set(dep.index, snapshotOptionSignature(ctrl));
    }

    let parentChanged = false;
    for (const mapping of primary) {
      const control = resolveLiveControl(mapping, controls);
      const rIdx = typeof mapping.globalIndex === "number" ? mapping.globalIndex : mapping.index;
      if (!control) {
        results.push({ index: rIdx, globalIndex: mapping.globalIndex, autfillUid: mapping.autfillUid, success: false, verified: false, status: "failed", reason: "Element not found" });
        continue;
      }
      if (hasUserEnteredValue(control) && !mapping.overwrite) {
        results.push({ index: rIdx, globalIndex: mapping.globalIndex, autfillUid: mapping.autfillUid, success: false, verified: false, status: "skipped", reason: "Field already has value" });
        continue;
      }
      const outcome = await fillSingleControl(control, mapping);
      if (outcome.success && (control.kind === "select" || control.kind === "custom-dropdown")) parentChanged = true;
      if (outcome.success) filled.push({ mapping, resultPos: results.length });
      results.push({ index: rIdx, globalIndex: mapping.globalIndex, autfillUid: mapping.autfillUid, ...outcome, applied: outcome.success ? snapshotState(control) : null });
    }

    const depOrder = { state: 1, "address.state": 1, district: 2, "address.district": 2, city: 3, "address.city": 3 };
    dependent.sort((a, b) => (depOrder[a.profileKey] || 9) - (depOrder[b.profileKey] || 9));

    for (const mapping of dependent) {
      const rIdx = typeof mapping.globalIndex === "number" ? mapping.globalIndex : mapping.index;
      if (parentChanged) {
        const initSig = initialSigs.get(mapping.index) || "";
        await waitForCondition(() => {
          const latest = getInspectableControls();
          const ctrl = resolveLiveControl(mapping, latest);
          if (!ctrl) return false;
          if (ctrl.kind !== "select" && ctrl.kind !== "custom-dropdown") return true;
          const sig = snapshotOptionSignature(ctrl);
          const hasReal = ctrl.kind === "select" ? Array.from(ctrl.element.options || []).some((o) => o.value && !o.disabled) : true;
          return sig !== initSig && hasReal;
        }, 2500);
        controls = getInspectableControls();
      }

      const control = resolveLiveControl(mapping, controls);
      if (!control) {
        results.push({ index: rIdx, globalIndex: mapping.globalIndex, autfillUid: mapping.autfillUid, success: false, verified: false, status: "failed", reason: "Dependent element not found" });
        continue;
      }
      if (hasUserEnteredValue(control) && !mapping.overwrite) {
        results.push({ index: rIdx, globalIndex: mapping.globalIndex, autfillUid: mapping.autfillUid, success: false, verified: false, status: "skipped", reason: "Field already has value" });
        continue;
      }
      const outcome = await fillSingleControl(control, mapping);
      if (outcome.success && (control.kind === "select" || control.kind === "custom-dropdown")) parentChanged = true;
      if (outcome.success) filled.push({ mapping, resultPos: results.length });
      results.push({ index: rIdx, globalIndex: mapping.globalIndex, autfillUid: mapping.autfillUid, ...outcome, applied: outcome.success ? snapshotState(control) : null });
    }

    await repairReverted(filled, results);

    results.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    return results;
  }

  // Run fill requests one at a time so a double click cannot interleave them
  let fillQueue = Promise.resolve();
  function enqueueFill(mappings) {
    const run = fillQueue.then(async () => {
      isMutatingByAutFill = true;
      try {
        return await autofillFields(mappings);
      } finally {
        isMutatingByAutFill = false;
      }
    });
    fillQueue = run.catch(() => {});
    return run;
  }

  let mutationTimer = null;
  if (typeof MutationObserver !== "undefined" && document.body && typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
    try {
      const domObserver = new MutationObserver((mutations) => {
        if (isMutatingByAutFill) return;
        const addedFormNode = mutations.some((m) => {
          if (m.type !== "childList" || m.addedNodes.length === 0) return false;
          for (const node of m.addedNodes) {
            if (node?.nodeType !== 1) continue;
            const tag = (node.tagName || "").toLowerCase();
            if (tag === "input" || tag === "select" || tag === "textarea" || tag === "form" || node.querySelector?.("input, select, textarea, [role='combobox'], [role='radiogroup']")) {
              return true;
            }
          }
          return false;
        });
        if (!addedFormNode) return;
        if (mutationTimer) clearTimeout(mutationTimer);
        mutationTimer = setTimeout(() => {
          dynamicVersion += 1;
          try {
            const p = chrome.runtime.sendMessage({ type: "AUTFILL_DOM_CHANGED", dynamicVersion, url: window.location?.href || "" });
            if (p && typeof p.catch === "function") p.catch(() => {});
          } catch {
            // ignore
          }
        }, 500);
      });
      domObserver.observe(document.body, { childList: true, subtree: true });
    } catch {
      // ignore
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "AUTFILL_INSPECT_PAGE") {
      try {
        const result = inspectPage(message.frameId ?? 0);
        console.log(`[AutFill Content] Inspected frame=${message.frameId ?? 0}: totalFields=${result.totalFields}`);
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
      enqueueFill(fieldMappings)
        .then((results) => {
          const successCount = results.filter((r) => r.success).length;
          console.log(`[AutFill Content] Executed autofill: requested=${fieldMappings.length}, filled=${successCount}`);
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