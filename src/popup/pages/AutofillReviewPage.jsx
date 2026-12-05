import { useState, useMemo } from "react";
import {
  extractProfileSchema,
  resolveOperationValue,
  categorizeConfidence,
} from "../../core/matcher/engine.js";
import { matchOption, matchMultiOptions } from "../../core/matcher/optionMatcher.js";
import { API_ENDPOINTS } from "../../shared/constants/api.js";
import { authorizedFetch } from "../../shared/utils/authFetch.js";

const CONFIDENCE_COLORS = {
  high: "bg-black text-white",
  medium: "bg-neutral-200 text-black",
  low: "bg-white text-neutral-600 border border-neutral-300",
};

const CONFIDENCE_LABELS = {
  high: "Strong",
  medium: "Confirm",
  low: "Manual",
};

const DEPENDENT_PARENTS = {
  state: "country",
  "address.state": "country",
  district: "state",
  "address.district": "state",
  city: "state",
  "address.city": "state",
};

function getOptionPreview(field) {
  const val = field.match?.value;
  if (!val || !Array.isArray(field.options) || field.options.length === 0) {
    return null;
  }
  if (field.controlType === "checkbox-group" || field.controlType === "select-multiple") {
    const matched = matchMultiOptions(val, field.options, field.match?.optionAliases || null);
    return matched.length > 0
      ? { ok: true, text: matched.map((m) => m.label || m.value).join(", ") }
      : { ok: false, text: "No matching multi-select option" };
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

function getFieldLifecycleStatus(field, isSelected) {
  if (field.isConsent || field.match?.isConsent) return "Consent";
  const hasMapping =
    Boolean(field.match?.profileKey) ||
    (Array.isArray(field.match?.profileFields) && field.match.profileFields.length > 0);
  if (!hasMapping) return "Detected";
  if (!field.match?.value) return "Missing Value";
  if (field.match?.ambiguous) return isSelected ? "Approved (Ambiguous)" : "Ambiguous";
  return isSelected ? "Approved" : "Matched";
}

export function AutofillReviewPage({ matchedFields, profile, accessToken, onExecute, onBack }) {
  const [fields, setFields] = useState(matchedFields);
  const profileSchema = useMemo(() => extractProfileSchema(profile), [profile]);
  const validSchemaKeys = useMemo(
    () => new Set(profileSchema.flatMap((s) => [s.path, s.key])),
    [profileSchema]
  );

  const [selected, setSelected] = useState(() => {
    const init = {};
    matchedFields.forEach((field) => {
      if (
        !field.isConsent &&
        !field.match?.isConsent &&
        field.match?.profileKey &&
        (field.match?.confidence === "high" || field.match?.confidence === "medium") &&
        field.match?.score >= 75 &&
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

  function handleChangeMapping(fieldIndex, newPath, aiMeta = null) {
    const targetField = fields.find((f) => f.index === fieldIndex);
    const operation = newPath === "derived.age" || newPath === "age" ? "age_from_dob" : "direct";
    const resolved = newPath
      ? resolveOperationValue(profile, { profileFields: [newPath], operation }, targetField)
      : null;

    const scoreNum = aiMeta?.confidence ? Math.round(aiMeta.confidence * 100) : newPath ? 100 : 0;
    const conf = newPath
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
                profileFields: newPath ? [newPath] : [],
                profileKey: newPath || null,
                primaryPath: newPath || null,
                operation,
                value: resolved ?? "",
                confidence: conf,
                score: scoreNum,
                ambiguous: Boolean(aiMeta?.confidence && conf !== "high"),
                requiresConfirmation: conf !== "high",
                reason: aiMeta?.reason || (newPath ? "Selected manually during review." : ""),
                source: aiMeta ? "groq" : "manual",
              },
            }
          : f
      )
    );
    setSelected((prev) => ({ ...prev, [fieldIndex]: Boolean(newPath && resolved) }));
  }

  function handleEditProposedValue(fieldIndex, customValue) {
    setFields((prev) =>
      prev.map((f) =>
        f.index === fieldIndex
          ? {
              ...f,
              match: {
                ...f.match,
                value: customValue,
              },
            }
          : f
      )
    );
    if (!customValue || !String(customValue).trim()) {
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
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            label: field.label,
            placeholder: field.placeholder,
            name: field.name,
            id: field.id,
            type: field.type,
            autocomplete: field.autocomplete,
            sectionTitle: field.sectionTitle,
            nearbyHeading: field.nearbyHeading,
            surroundingText: field.surroundingText,
            profileSchema,
          }),
        },
        accessToken
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.message || "AI suggestion failed.");
      const suggestedKey = json.data?.suggestion || json.data?.profileKey;
      if (suggestedKey && validSchemaKeys.has(suggestedKey)) {
        handleChangeMapping(field.index, suggestedKey, {
          confidence: 0.88,
          reason: "Suggested by Groq AI",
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
          frameId: f.frameId ?? 0,
          frameFieldIndex: f.frameFieldIndex ?? f.index,
          autfillUid: f.autfillUid,
          label: f.label,
          controlType: f.controlType,
          value: f.match.value,
          overwrite: true,
          profileKey: f.match.primaryPath || f.match.profileKey || undefined,
          dependsOn: DEPENDENT_PARENTS[f.match.primaryPath || f.match.profileKey] || undefined,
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
    const rawResults = results.results || [];
    const filledItems = rawResults.filter((r) => r.success || r.verified); // Successfully filled (includes verified)
    const failedItems = rawResults.filter((r) => !r.success && !r.verified && r.status !== "skipped");

    return (
      <div className="p-4 bg-white text-black space-y-3">
        <div className="text-center py-4 border border-neutral-200 rounded-md px-3">
          <div className="w-9 h-9 mx-auto mb-2 rounded-full bg-black text-white flex items-center justify-center font-bold text-xs">
            {failedItems.length === 0 ? "✓" : "!"}
          </div>
          <h2 className="text-sm font-semibold text-black">Autofill Summary</h2>
          <p className="text-xs text-neutral-600 mt-1">
            {filledItems.length} filled{failedItems.length > 0 ? `, ${failedItems.length} failed` : ''}
          </p>
        </div>

        <div className="max-h-56 overflow-y-auto space-y-1.5 border border-neutral-200 rounded-md p-2">
          {rawResults.map((item) => {
            const matchField = fields.find((f) => f.index === item.index);
            const badge = item.verified
              ? "Verified"
              : item.success
              ? "Filled"
              : item.status === "skipped"
              ? "Skipped"
              : "Failed";
            return (
              <div key={item.index} className="text-[11px] flex items-start justify-between gap-2 py-1 border-b border-neutral-100 last:border-b-0">
                <div className="min-w-0">
                  <span className="font-medium text-black block truncate">
                    {matchField?.label || `#${item.index}`}
                  </span>
                  {item.reason && (
                    <span className="text-neutral-500 block">{item.reason}</span>
                  )}
                </div>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] shrink-0 ${
                    item.success ? "bg-black text-white" : "border border-neutral-300 text-neutral-600"
                  }`}
                >
                  {badge}
                </span>
              </div>
            );
          })}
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
        {fields
          .filter((field) => {
            // Only show fields that have been successfully matched
            const hasMatch = Boolean(
              field.match?.profileKey ||
                (Array.isArray(field.match?.profileFields) && field.match.profileFields.length > 0)
            );
            const hasValue = Boolean(hasMatch && field.match?.value);
            // Show if it has a match and value, OR if it's a consent field
            return hasValue || field.isConsent || field.match?.isConsent;
          })
          .map((field) => {
          const isMultiCombine =
            field.match?.operation === "concatenate" &&
            Array.isArray(field.match?.profileFields) &&
            field.match.profileFields.length > 1;
          const hasMatch = Boolean(
            field.match?.profileKey ||
              (Array.isArray(field.match?.profileFields) && field.match.profileFields.length > 0)
          );
          const hasValue = Boolean(hasMatch && field.match?.value);
          const isSelected = Boolean(selected[field.index]);
          const optionPreview = getOptionPreview(field);
          const lifecycleStatus = getFieldLifecycleStatus(field, isSelected);
          const missingValue = hasMatch && !field.match?.value;
          const selectVal = isMultiCombine
            ? "__combined__"
            : field.match?.primaryPath || field.match?.profileKey || "";

          return (
            <div
              key={field.index}
              className={`flex items-start gap-2.5 p-2.5 rounded-md border ${
                hasValue && isSelected
                  ? "border-black bg-neutral-50"
                  : hasMatch
                  ? "border-neutral-200 bg-white"
                  : "border-neutral-200 bg-neutral-50 opacity-85"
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
                  <div className="flex items-center gap-1 shrink-0">
                    <span className="text-[10px] text-neutral-500">{lifecycleStatus}</span>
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
                    ) : (
                      <span className="text-[10px] px-1.5 py-0.5 rounded border border-neutral-300 text-neutral-500 shrink-0">
                        Manual
                      </span>
                    )}
                  </div>
                </div>

                {field.isConsent ? (
                  <div className="text-[11px] text-neutral-600">
                    Consent / legal agreements are never automatically accepted.
                  </div>
                ) : (
                  <>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={selectVal}
                        onChange={(e) => {
                          if (e.target.value !== "__combined__") {
                            handleChangeMapping(field.index, e.target.value);
                          }
                        }}
                        className="flex-1 text-[11px] px-2 py-1 border border-neutral-300 rounded bg-white text-black focus:outline-none focus:border-black"
                      >
                        <option value="">-- Skip / Manual Input --</option>
                        {isMultiCombine && (
                          <option value="__combined__">
                            {field.match.profileFields.join(" + ")} (concatenate)
                          </option>
                        )}
                        {profileSchema.map((item) => (
                          <option key={item.path} value={item.path}>
                            {item.path} {item.hasValue ? "" : "(empty)"}
                          </option>
                        ))}
                      </select>

                      {(!hasMatch || field.match?.confidence !== "high") && accessToken && (
                        <button
                          type="button"
                          onClick={() => handleAiSuggest(field)}
                          disabled={aiLoadingIndex === field.index}
                          className="text-[11px] px-2 py-1 border border-black bg-white text-black rounded hover:bg-neutral-100 shrink-0 cursor-pointer"
                          title="Ask Groq AI to classify this field"
                        >
                          {aiLoadingIndex === field.index ? "..." : "AI"}
                        </button>
                      )}
                    </div>

                    {hasMatch && (
                      missingValue ? (
                        <div className="text-[11px] text-neutral-500 italic">
                          Missing in profile — add in Dashboard or enter below:
                          <input
                            type="text"
                            value={field.match.value || ""}
                            onChange={(e) => handleEditProposedValue(field.index, e.target.value)}
                            placeholder="Enter value for this form"
                            className="mt-1 w-full text-[11px] px-2 py-1 border border-neutral-300 rounded bg-white text-black font-mono focus:outline-none focus:border-black not-italic"
                          />
                        </div>
                      ) : (
                        <input
                          type="text"
                          value={field.match.value || ""}
                          onChange={(e) => handleEditProposedValue(field.index, e.target.value)}
                          aria-label={`Proposed value for ${field.label}`}
                          className="w-full text-[11px] px-2 py-1 border border-neutral-200 rounded bg-white text-neutral-800 font-mono focus:outline-none focus:border-black"
                        />
                      )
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
          {selectedCount} of {fillableFields.length} matched fields approved
        </div>
        <button
          type="button"
          onClick={handleExecute}
          disabled={executing || selectedCount === 0}
          className="w-full py-2.5 bg-black text-white text-sm font-medium rounded-md hover:bg-neutral-800 disabled:opacity-50 transition-colors cursor-pointer"
        >
          {executing ? "Filling..." : `Fill ${selectedCount} Approved Fields`}
        </button>
        <p className="text-[11px] text-neutral-400 text-center">
          Forms are never submitted automatically.
        </p>
      </div>
    </div>
  );
}
