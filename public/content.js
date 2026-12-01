(() => {
  // Prevent duplicate content script installation
  if (globalThis.__AUTFILL_INSPECTOR_INSTALLED) {
    return;
  }
  globalThis.__AUTFILL_INSPECTOR_INSTALLED = true;
  console.log("[AutFill Content] Inspector initialized");

  /**
   * Extract the human-readable label of a field.
   */
  function getFieldLabel(element) {
    // Associated HTML labels
    const labels = element.labels
      ? Array.from(element.labels)
          .map((label) => label.innerText.trim())
          .filter(Boolean)
      : [];

    // ARIA label
    const ariaLabel = element.getAttribute("aria-label");

    // ARIA labelledby
    const labelledBy = element.getAttribute("aria-labelledby");
    const ariaText = labelledBy
      ? labelledBy
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.innerText || "")
          .join(" ")
          .trim()
      : "";

    // Parent label
    const parentLabel = element.closest("label")?.innerText?.trim();

    // Fieldset legend
    const legend = element.closest("fieldset")?.querySelector("legend")?.innerText?.trim();

    return (
      labels[0] ||
      ariaLabel ||
      ariaText ||
      parentLabel ||
      legend ||
      element.getAttribute("placeholder") ||
      element.getAttribute("name") ||
      element.id ||
      "Unknown field"
    );
  }

  /**
   * Check if element is visible on the page.
   */
  function isVisible(element) {
    if (!element) return false;
    const rect = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);
    if (style.display === "none") return false;
    if (style.visibility === "hidden") return false;
    if (style.opacity === "0") return false;
    if (rect.width === 0 && rect.height === 0) return false;
    return true;
  }

  /**
   * Excluded types that we never fill.
   */
  const EXCLUDED_TYPES = new Set([
    "hidden", "submit", "button", "reset", "image",
    "password", "file",
  ]);

  /**
   * Patterns in label/name/autocomplete that indicate we should never inspect or fill the field.
   */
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

  function shouldSkipField(element) {
    const autocomplete = (element.getAttribute("autocomplete") || "").trim().toLowerCase();
    if (SKIP_AUTOCOMPLETE.has(autocomplete)) {
      return true;
    }

    const combined = [
      element.getAttribute("name") || "",
      element.getAttribute("id") || "",
      element.getAttribute("placeholder") || "",
      element.getAttribute("aria-label") || "",
      getFieldLabel(element),
    ]
      .join(" ")
      .toLowerCase();

    return SKIP_PATTERNS.some((p) => combined.includes(p)) || /\btoken\b/.test(combined);
  }

  /**
   * Return all inspectable & fillable form elements in DOM order.
   */
  function getInspectableElements() {
    const elements = document.querySelectorAll("input, textarea, select");
    return Array.from(elements).filter((element) => {
      const type = (element.type || "").toLowerCase();
      return (
        !EXCLUDED_TYPES.has(type) &&
        !element.disabled &&
        !element.readOnly &&
        element.getAttribute("aria-hidden") !== "true" &&
        !shouldSkipField(element) &&
        isVisible(element)
      );
    });
  }

  function hasUserEnteredValue(element) {
    if (!element) return false;
    const type = (element.type || "").toLowerCase();
    if (type === "checkbox") {
      return Boolean(element.checked);
    }
    if (type === "radio") {
      const name = element.name;
      if (name) {
        const radios = document.querySelectorAll(`input[type="radio"][name="${CSS.escape(name)}"]`);
        if (radios && radios.length > 0) {
          return Array.from(radios).some((r) => Boolean(r.checked));
        }
      }
      return Boolean(element.checked);
    }
    return Boolean(element.value && element.value.trim());
  }

  /**
   * Inspect all supported HTML form fields.
   */
  function inspectPage() {
    const fields = getInspectableElements().map((element, index) => {
      const type = (
        element.type || element.tagName.toLowerCase()
      ).toLowerCase();

      return {
        index,
        tag: element.tagName.toLowerCase(),
        type,
        label: getFieldLabel(element),
        name: element.name || "",
        id: element.id || "",
        placeholder: element.placeholder || "",
        autocomplete: element.autocomplete || "",
        required: element.required,
        readOnly: element.readOnly,
        multiple: element.multiple || false,
        options:
          element.tagName === "SELECT"
            ? Array.from(element.options).map((option) => ({
                label: option.label,
                value: option.value,
                disabled: option.disabled,
              }))
            : [],
        hasValue: hasUserEnteredValue(element),
      };
    });

    return {
      page: {
        title: document.title,
        url: window.location.href,
      },
      totalFields: fields.length,
      fields,
    };
  }

  /**
   * Dispatch native input + change events (compatible with React, Vue, Angular).
   */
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

  /**
   * Fill a single field with the given value.
   */
  function fillField(element, value) {
    if (!element || value === null || value === undefined) return false;

    const tag = element.tagName.toLowerCase();
    const type = (element.type || "").toLowerCase();

    try {
      if (tag === "select") {
        // Try to find matching option by value or label
        const options = Array.from(element.options);
        const normalizedValue = value.toString().trim().toLowerCase();

        const match = options.find((o) => {
          if (o.disabled || o.value === "") return false;
          const optVal = o.value.trim().toLowerCase();
          const optText = o.text.trim().toLowerCase();
          return (
            optVal === normalizedValue ||
            optText === normalizedValue ||
            (optText && optText.includes(normalizedValue)) ||
            (optText && normalizedValue.includes(optText))
          );
        });

        if (match) {
          element.value = match.value;
          element.dispatchEvent(new Event("change", { bubbles: true }));
          return true;
        }
        return false;
      }

      if (type === "checkbox") {
        const checked =
          value === true ||
          value === "true" ||
          value === "1" ||
          value === "yes";
        if (element.checked !== checked) {
          element.checked = checked;
          element.dispatchEvent(new Event("change", { bubbles: true }));
        }
        return true;
      }

      if (type === "radio") {
        const normalizedValue = value.toString().trim().toLowerCase();
        const name = element.name;
        const foundRadios = name
          ? document.querySelectorAll(`input[type="radio"][name="${CSS.escape(name)}"]`)
          : [];
        const radios = foundRadios && foundRadios.length > 0 ? foundRadios : [element];

        for (const radio of radios) {
          const labelText = radio.labels
            ? Array.from(radio.labels).map((l) => l.innerText.trim().toLowerCase()).join(" ")
            : "";
          if (
            radio.value.trim().toLowerCase() === normalizedValue ||
            radio.id.trim().toLowerCase() === normalizedValue ||
            (labelText && labelText === normalizedValue)
          ) {
            radio.checked = true;
            radio.dispatchEvent(new Event("change", { bubbles: true }));
            return true;
          }
        }
        return false;
      }

      if (type === "date") {
        // Try to format date as YYYY-MM-DD
        const d = new Date(value);
        if (!isNaN(d.getTime())) {
          const formatted = d.toISOString().split("T")[0];
          nativeSet(element, formatted);
          return true;
        }
        nativeSet(element, value.toString());
        return true;
      }

      // text, email, tel, url, textarea, number, etc.
      nativeSet(element, value.toString());
      return true;
    } catch (err) {
      console.error("AutFill fill error:", err);
      return false;
    }
  }

  /**
   * Execute autofill given a list of field-value mappings.
   * Each item: { index, value, overwrite }
   */
  function autofillFields(fieldMappings) {
    const elements = getInspectableElements();
    const results = [];

    for (const mapping of fieldMappings) {
      const element = elements[mapping.index];

      if (!element) {
        results.push({ index: mapping.index, success: false, reason: "Element not found" });
        continue;
      }

      // Skip if field already has user-entered content and overwrite is not approved
      if (hasUserEnteredValue(element) && !mapping.overwrite) {
        results.push({ index: mapping.index, success: false, reason: "Field already has value" });
        continue;
      }

      const success = fillField(element, mapping.value);
      results.push({ index: mapping.index, success });
    }

    return results;
  }

  /**
   * Listen for messages from the popup / service worker.
   */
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
      try {
        const { fieldMappings } = message.data;
        if (!Array.isArray(fieldMappings)) {
          sendResponse({ success: false, error: "Invalid fieldMappings" });
          return true;
        }
        const results = autofillFields(fieldMappings);
        const successCount = results.filter((r) => r.success).length;
        console.log(
          `[AutFill Content] Executed autofill: requested=${fieldMappings.length}, filled=${successCount}`
        );
        sendResponse({ success: true, results, successCount });
      } catch (error) {
        console.error("[AutFill Content] Execute error:", error.message);
        sendResponse({ success: false, error: error.message });
      }
      return true;
    }
  });
})();
