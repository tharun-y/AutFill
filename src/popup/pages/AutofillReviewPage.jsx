import { useState } from "react";
import { FIELD_DICTIONARY } from "../../core/mapping/fieldDictionary.js";
import { resolveProfileValue } from "../../core/matcher/engine.js";
import { API_ENDPOINTS } from "../../shared/constants/api.js";
import { authorizedFetch } from "../../shared/utils/authFetch.js";

const CONFIDENCE_COLORS = {
  high: "bg-black text-white",
  medium: "bg-neutral-200 text-black",
  low: "bg-white text-neutral-500 border border-neutral-300",
};

const CONFIDENCE_LABELS = {
  high: "High",
  medium: "Med",
  low: "Low",
};

const PROFILE_KEY_OPTIONS = Object.keys(FIELD_DICTIONARY);

export function AutofillReviewPage({ matchedFields, profile, accessToken, onExecute, onBack }) {
  const [fields, setFields] = useState(matchedFields);
  const [selected, setSelected] = useState(() => {
    const init = {};
    matchedFields.forEach((field) => {
      if (
        field.match?.profileKey &&
        (field.match?.confidence === "high" || field.match?.confidence === "medium") &&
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

  const fillableFields = fields.filter((f) => f.match?.profileKey && f.match?.value);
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

  function handleChangeMapping(fieldIndex, newKey) {
    const resolved = newKey ? resolveProfileValue(profile, newKey) : null;
    setFields((prev) =>
      prev.map((f) =>
        f.index === fieldIndex
          ? {
              ...f,
              match: {
                ...f.match,
                profileKey: newKey || null,
                value: resolved ?? "",
                confidence: newKey ? "high" : "low",
                score: newKey ? 100 : 0,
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
          }),
        },
        accessToken
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.message || "AI suggestion failed.");
      const suggestedKey = json.data?.suggestion || json.data?.profileKey;
      console.log(`[AutofillReview] AI suggestion source=${json.data?.source} key=${suggestedKey}`);
      if (suggestedKey && FIELD_DICTIONARY[suggestedKey]) {
        handleChangeMapping(field.index, suggestedKey);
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
      const fieldMappings = fillableFields
        .filter((f) => selected[f.index])
        .map((f) => ({
          index: f.index,
          value: f.match.value,
          overwrite: false,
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
    const skipped = (results.results || []).filter((r) => !r.success);
    return (
      <div className="p-5 bg-white text-black">
        <div className="text-center py-8 border border-neutral-200 rounded-md mb-4 px-4">
          <div className="w-10 h-10 mx-auto mb-3 rounded-full bg-black text-white flex items-center justify-center font-bold text-sm">
            OK
          </div>
          <h2 className="text-sm font-semibold text-black">Autofill Complete</h2>
          <p className="text-xs text-neutral-500 mt-1">
            {results.successCount} of {selectedCount} fields filled.
          </p>
          {skipped.length > 0 && (
            <p className="text-[11px] text-neutral-500 mt-2">
              {skipped.length} skipped ({skipped[0]?.reason || "could not fill"}).
            </p>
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
              {hasValue ? (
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
                  <span className="text-xs font-medium text-black truncate">{field.label}</span>
                  {hasMatch && (
                    <span className={`text-[11px] px-1.5 py-0.5 rounded shrink-0 ${CONFIDENCE_COLORS[field.match.confidence]}`}>
                      {CONFIDENCE_LABELS[field.match.confidence]} {field.match.score}%
                    </span>
                  )}
                </div>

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

                  {(!hasMatch || field.match?.confidence === "low") && accessToken && (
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
