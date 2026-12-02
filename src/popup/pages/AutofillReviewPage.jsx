import { useState } from "react";
import { FIELD_DICTIONARY } from "../../core/mapping/fieldDictionary.js";
import { resolveProfileValue, categorizeConfidence } from "../../core/matcher/engine.js";
import { matchOption, matchMultiOptions } from "../../core/matcher/optionMatcher.js";
import { API_ENDPOINTS } from "../../shared/constants/api.js";
import { authorizedFetch } from "../../shared/utils/authFetch.js";

const CONFIDENCE_COLORS = {
  high: "bg-black text-white",
  medium: "bg-neutral-200 text-black",
  low: "bg-white text-neutral-500 border border-neutral-300",
};

const CONFIDENCE_LABELS = {
  high: "Strong",
  medium: "Confirm",
  low: "Manual",
};

const PROFILE_KEY_OPTIONS = Object.keys(FIELD_DICTIONARY);
const DEPENDENT_PARENTS = {
  state: "country",
  district: "state",
  city: "state",
};

function getOptionPreview(field) {
  const val = field.match?.value;
  if (!val || !Array.isArray(field.options) || field.options.length === 0) {
    return null;
  }
  if (field.controlType === "checkbox-group") {
    const matched = matchMultiOptions(val, field.options);
    return matched.length > 0
      ? { ok: true, text: matched.map((m) => m.label || m.value).join(", ") }
      : { ok: false, text: "No matching checkbox option" };
  }
  if (
    field.controlType === "select-one" ||
    field.controlType === "radio-group" ||
    field.controlType === "custom-dropdown"
  ) {
    const res = matchOption(val, field.options, field.match?.optionAliases || null);
    if (res.matchedOption) {
      return {
        ok: true,
        text: res.matchedOption.label || res.matchedOption.value,
      };
    }
    return {
      ok: false,
      text: res.ambiguous ? "Ambiguous option" : "No matching option",
    };
  }
  return null;
}

export function AutofillReviewPage({ matchedFields, profile, accessToken, onExecute, onBack }) {
  const [fields, setFields] = useState(matchedFields);
  const [selected, setSelected] = useState(() => {
    const init = {};
    matchedFields.forEach((field) => {
      // Only 95-100% strong, unambiguous, non-consent matches are pre-selected automatically
      if (
        !field.isConsent &&
        !field.match?.isConsent &&
        field.match?.profileKey &&
        field.match?.confidence === "high" &&
        !field.match?.requiresConfirmation &&
        field.match?.value
      ) {
        init[field.index] = true;
      }
    });
    return init;
  });

  const [executing, setExecuting] = useState(false);
  const [aiLoadingIndex, setAiLoadingIndex] = useState(null);
  const [results, setResults] = useState(null);
  const [error, setError] = useState("");

  const fillableFields = fields.filter(
    (f) => f.match?.profileKey && f.match?.value && !f.isConsent
  );
  const selectedCount = Object.values(selected).filter(Boolean).length;

  function toggleAll() {
    if (selectedCount === fillableFields.length) {
      setSelected({});
    } else {
      const all = {};
      fillableFields.forEach((f) => {
        all[f.index] = true;
      });
      setSelected(all);
    }
  }

  function toggleField(index) {
    setSelected((prev) => ({ ...prev, [index]: !prev[index] }));
  }

  function handleChangeMapping(fieldIndex, newKey, aiMeta = null) {
    const resolved = newKey ? resolveProfileValue(profile, newKey) : null;
    const scoreNum = aiMeta?.confidence ? Math.round(aiMeta.confidence * 100) : newKey ? 100 : 0;
    const conf = newKey
      ? aiMeta?.confidence
        ? categorizeConfidence(aiMeta.confidence)
        : "high"
      : "low";

    setFields((prev) =>
      prev.map((f) =>
        f.index === fieldIndex
          ? {
              ...f,
              match: {
                ...f.match,
                profileKey: newKey || null,
                value: resolved ?? "",
                confidence: conf,
                score: scoreNum,
                requiresConfirmation: conf !== "high",
                reason: aiMeta?.reason || "",
                source: aiMeta ? "groq" : "manual",
              },
            }
          : f
      )
    );
    if (newKey && resolved) {
      setSelected((prev) => ({ ...prev, [fieldIndex]: true }));
    } else {
      setSelected((prev) => ({ ...prev, [fieldIndex]: false }));
    }
  }

  async function handleAiSuggest(field) {
    if (!accessToken) return;
    setAiLoadingIndex(field.index);
    setError("");
    try {
      const res = await authorizedFetch(
        API_ENDPOINTS.AI.CLASSIFY,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            label: field.label,
            placeholder: field.placeholder,
            name: field.name,
            id: field.id,
            type: field.type,
            autocomplete: field.autocomplete,
            sectionTitle: field.sectionTitle,
            nearbyHeading: field.nearbyHeading,
          }),
        },
        accessToken
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.message || "AI suggestion failed.");
      const suggestedKey = json.data?.suggestion || json.data?.profileKey;
      console.log(`[AutofillReview] AI suggestion source=${json.data?.source} key=${suggestedKey}`);
      if (suggestedKey && FIELD_DICTIONARY[suggestedKey]) {
        handleChangeMapping(field.index, suggestedKey, {
          confidence: 0.9,
          reason: `Suggested via ${json.data?.source || "AI"}`,
        });
      } else {
        setError(`No matching profile field found for "${field.label}".`);
      }
    } catch (err) {
      console.error("[AutofillReview] AI suggest error:", err.message);
      setError(err.message || "AI suggestion unavailable.");
    } finally {
      setAiLoadingIndex(null);
    }
  }

  async function handleExecute() {
    setExecuting(true);
    setError("");
    try {
      const fieldMappings = fields
        .filter((f) => selected[f.index] && f.match?.value)
        .map((f) => ({
          index: f.index,
          value: f.match.value,
          overwrite: false,
          profileKey: f.match.profileKey || undefined,
          dependsOn: DEPENDENT_PARENTS[f.match.profileKey] || undefined,
          optionAliases: f.match.optionAliases || undefined,
          explicitConsentApproved: Boolean(f.isConsent && selected[f.index]),
        }));

      const result = await onExecute(fieldMappings);
      setResults(result);
    } catch (err) {
      setError(err.message || "Autofill failed.");
    } finally {
      setExecuting(false);
    }
  }

  if (results) {
    const failed = (results.results || []).filter((r) => !r.success);
    return (
      <div className="p-5 bg-white text-black">
        <div className="text-center py-6 border border-neutral-200 rounded-md mb-4 px-4">
          <div className="w-10 h-10 mx-auto mb-3 rounded-full bg-black text-white flex items-center justify-center font-bold text-sm">
            {failed.length === 0 ? "OK" : "!"}
          </div>
          <h2 className="text-sm font-semibold text-black">Autofill Complete</h2>
          <p className="text-xs text-neutral-500 mt-1">
            {results.successCount} of {selectedCount} fields filled.
          </p>
          {failed.length > 0 && (
            <div className="mt-3 text-left space-y-1 max-h-28 overflow-y-auto border-t border-neutral-200 pt-2">
              {failed.map((item) => {
                const matchField = fields.find((f) => f.index === item.index);
                return (
                  <p key={item.index} className="text-[11px] text-neutral-600">
                    • <span className="font-medium text-black">{matchField?.label || `#${item.index}`}</span>:{" "}
                    {item.reason || "Could not fill"}
                  </p>
                );
              })}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onBack}
          className="w-full py-2.5 border border-neutral-300 text-black text-sm font-medium rounded-md hover:bg-neutral-100 transition-colors cursor-pointer"
        >
          Back
        </button>
      </div>
    );
  }

  return (
    <div className="p-4 space-y-3 bg-white text-black">
      <div className="flex items-center justify-between pb-2 border-b border-neutral-200">
        <button type="button" onClick={onBack} className="text-xs text-neutral-600 hover:text-black cursor-pointer">
          &lt; Back
        </button>
        <h2 className="text-sm font-semibold text-black">Review Autofill</h2>
        <button type="button" onClick={toggleAll} className="text-xs font-medium text-black hover:underline cursor-pointer">
          {selectedCount === fillableFields.length && fillableFields.length > 0 ? "Deselect all" : "Select all"}
        </button>
      </div>

      {error && (
        <div className="text-xs text-black bg-neutral-100 border border-black p-2 rounded-md">
          {error}
        </div>
      )}

      <div className="max-h-72 overflow-y-auto space-y-1.5">
        {fields.map((field) => {
          const hasMatch = !!field.match?.profileKey;
          const hasValue = !!(hasMatch && field.match?.value);
          const isSelected = !!selected[field.index];
          const optionPreview = getOptionPreview(field);

          return (
            <div
              key={field.index}
              className={`flex items-start gap-2.5 p-2.5 rounded-md border ${
                hasValue && isSelected
                  ? "border-black bg-neutral-50"
                  : hasMatch
                  ? "border-neutral-200 bg-white"
                  : "border-neutral-200 bg-neutral-50 opacity-75"
              }`}
            >
              {hasValue && !field.isConsent ? (
                <input
                  type="checkbox"
                  checked={isSelected}
                  onChange={() => toggleField(field.index)}
                  className="mt-1 accent-black"
                />
              ) : (
                <div className="w-4 h-4 mt-1 rounded border border-neutral-300 bg-neutral-100 shrink-0" />
              )}

              <div className="flex-1 min-w-0 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-black truncate">
                    {field.label}
                    {field.controlType && field.controlType !== "text" ? (
                      <span className="ml-1 text-[10px] text-neutral-400 font-normal">
                        ({field.controlType})
                      </span>
                    ) : null}
                  </span>
                  {field.isConsent ? (
                    <span className="text-[10px] px-1.5 py-0.5 rounded border border-black text-black shrink-0">
                      Consent
                    </span>
                  ) : hasMatch ? (
                    <span
                      className={`text-[11px] px-1.5 py-0.5 rounded shrink-0 ${
                        CONFIDENCE_COLORS[field.match.confidence] || CONFIDENCE_COLORS.low
                      }`}
                    >
                      {CONFIDENCE_LABELS[field.match.confidence] || "Match"} {field.match.score}%
                    </span>
                  ) : null}
                </div>

                {field.isConsent ? (
                  <div className="text-[11px] text-neutral-600">
                    Consent / legal agreements are never automatically accepted.
                  </div>
                ) : (
                  <>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={field.match?.profileKey || ""}
                        onChange={(e) => handleChangeMapping(field.index, e.target.value)}
                        className="flex-1 text-[11px] px-2 py-1 border border-neutral-300 rounded bg-white text-black focus:outline-none focus:border-black"
                      >
                        <option value="">-- Skip / Unmapped --</option>
                        {PROFILE_KEY_OPTIONS.map((key) => (
                          <option key={key} value={key}>
                            {key}
                          </option>
                        ))}
                      </select>

                      {(!hasMatch || field.match?.confidence !== "high") && accessToken && (
                        <button
                          type="button"
                          onClick={() => handleAiSuggest(field)}
                          disabled={aiLoadingIndex === field.index}
                          className="text-[11px] px-2 py-1 border border-black bg-white text-black rounded hover:bg-neutral-100 shrink-0 cursor-pointer"
                          title="Ask AI to classify this field (metadata only)"
                        >
                          {aiLoadingIndex === field.index ? "..." : "AI"}
                        </button>
                      )}
                    </div>

                    {hasMatch && (
                      <div className="text-xs text-neutral-700 truncate font-mono">
                        {field.match.value ? `"${field.match.value}"` : "(empty in profile)"}
                      </div>
                    )}

                    {optionPreview && (
                      <div
                        className={`text-[11px] ${
                          optionPreview.ok ? "text-neutral-600" : "text-black font-medium"
                        }`}
                      >
                        {optionPreview.ok
                          ? `Selects: ${optionPreview.text}`
                          : optionPreview.text}
                      </div>
                    )}

                    {field.match?.reason && (
                      <div className="text-[10px] text-neutral-500 leading-snug">
                        {field.match.reason}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="border-t border-neutral-200 pt-3 space-y-2">
        <div className="text-xs text-neutral-500 text-center">
          {selectedCount} of {fillableFields.length} matched fields selected
        </div>
        <button
          type="button"
          onClick={handleExecute}
          disabled={executing || selectedCount === 0}
          className="w-full py-2.5 bg-black text-white text-sm font-medium rounded-md hover:bg-neutral-800 disabled:opacity-50 transition-colors cursor-pointer"
        >
          {executing ? "Filling..." : `Fill ${selectedCount} Fields`}
        </button>
        <p className="text-[11px] text-neutral-400 text-center">
          Forms are never submitted automatically.
        </p>
      </div>
    </div>
  );
}
