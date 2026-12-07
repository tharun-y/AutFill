import { useState, useEffect } from "react";
import { matchFormWithGroq } from "../../core/matcher/groqMatcher.js";
import {
  clearPendingAuthSecret,
  clearSessionVaultSecret,
  getProfileMeta,
  loadPendingAuthSecret,
  loadSessionVaultSecret,
  saveSessionVaultSecret,
} from "../../core/storage/vault.js";
import { useProfile } from "../../shared/hooks/useProfile.js";
import { PasswordInput } from "../../shared/components/PasswordInput.jsx";
import { AutofillReviewPage } from "../pages/AutofillReviewPage.jsx";
import { PopupSettings } from "./PopupSettings.jsx";

export function PopupMain({
  user,
  accessToken,
  sessionPassword = null,
  loginPassword = null,
  onClearPendingUpgrade,
  onLogout,
  onOpenDashboard,
  onChangePassword,
}) {
  const userEmail = user?.email || null;
  const { profile, completion, unlockProfile, reencryptProfileWithNewPassword } = useProfile(accessToken, userEmail);
  const [loading, setLoading] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [currentUrl, setCurrentUrl] = useState("");
  const [unlocked, setUnlocked] = useState(false);
  const [hasVault, setHasVault] = useState(false);
  const [checkingVault, setCheckingVault] = useState(true);
  const [vaultPassword, setVaultPassword] = useState("");
  const [unlockError, setUnlockError] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [removedIndices, setRemovedIndices] = useState({});
  const [domUpdated, setDomUpdated] = useState(false);
  const [showSettings, setShowSettings] = useState(false);

  async function handleChangePassword(currentPassword, newPassword) {
    console.log("[PopupMain] Starting password change process...");

    // Step 1: Check whether an encrypted vault exists (locally or in cloud).
    // If unlocked in memory already, keep that decrypted profile ready in case
    // the vault previously lagged behind an earlier password reset.
    const meta = await getProfileMeta(userEmail);
    let decryptedForReencrypt = unlocked ? profile : null;

    if (!decryptedForReencrypt && (meta.hasProfile || accessToken)) {
      try {
        decryptedForReencrypt = await unlockProfile(currentPassword);
      } catch (err) {
        console.error("[PopupMain] Current password cannot decrypt existing vault:", err);
        throw new Error(
          "Current password is incorrect or cannot decrypt your profile vault. Unlock your profile first, then try again."
        );
      }
    }

    // Step 2: Update account password on backend (verifies currentPassword, rotates tokens, persists session)
    console.log("[PopupMain] Updating account password on backend...");
    const authResult = await onChangePassword(currentPassword, newPassword);
    const newAccessToken = authResult?.accessToken;
    console.log("[PopupMain] ✓ Account password updated on backend");

    // Step 3: Re-encrypt existing local/cloud vault with NEW password (if one exists)
    let reencrypted = null;
    try {
      reencrypted = await reencryptProfileWithNewPassword(
        currentPassword,
        newPassword,
        newAccessToken || accessToken,
        decryptedForReencrypt
      );
      if (reencrypted) {
        setHasVault(true);
        setUnlocked(true);
        console.log("[PopupMain] ✓ Profile re-encrypted (synced=" + (reencrypted._synced !== false) + ")");
      }
    } catch (reencErr) {
      console.error("[PopupMain] Profile re-encryption failed:", reencErr?.message || reencErr);
      throw new Error(
        "Account login password updated, but profile re-encryption failed: " +
          (reencErr?.message || "please unlock your profile with your previous password to re-encrypt it.")
      );
    }

    // Step 4: Ensure session secret matches NEW password
    if (userEmail && typeof chrome !== "undefined" && chrome.storage?.session) {
      try {
        await clearPendingAuthSecret(userEmail);
        await onClearPendingUpgrade?.();
        await saveSessionVaultSecret(newPassword, userEmail);
        await chrome.storage.session.set({ autofillUnlocked: Boolean(decryptedForReencrypt || meta.hasProfile || reencrypted) });
        console.log("[PopupMain] ✓ Session vault secret synced to new password");
      } catch (err) {
        console.warn("[PopupMain] Session secret sync warning:", err?.message || err);
      }
    }

    if (reencrypted && reencrypted._synced === false) {
      throw new Error(
        "Login password & local profile updated, but cloud sync is pending (server/network error). Open Dashboard and click Save once connected."
      );
    }
  }

  useEffect(() => {
    if (typeof chrome === "undefined" || !chrome.runtime?.onMessage) return;
    const onMsg = (msg) => {
      if (msg?.type === "AUTFILL_DOM_CHANGED" && result) {
        setDomUpdated(true);
      }
    };
    chrome.runtime.onMessage.addListener(onMsg);
    return () => {
      chrome.runtime.onMessage.removeListener?.(onMsg);
    };
  }, [result]);

  useEffect(() => {
    async function initVault() {
      try {
        const meta = await getProfileMeta(userEmail);
        const hasProfile = !!meta.hasProfile;
        console.log(`[PopupMain] Vault check: hasProfile=${hasProfile} for user=${userEmail}`);
        setHasVault(hasProfile);

        // Once unlocked for autofill during this browser session, keep it unlocked across tabs
        if (hasProfile && typeof chrome !== "undefined" && chrome.storage?.session) {
          const session = await chrome.storage.session.get(["autofillUnlocked"]);
          if (session.autofillUnlocked) {
            const secret = await loadSessionVaultSecret(userEmail);
            if (secret) {
              try {
                const loaded = await unlockProfile(secret);
                if (loaded) {
                  console.log("[PopupMain] Auto-unlocked from session");
                  setUnlocked(true);
                }
              } catch (err) {
                console.warn("[PopupMain] Session auto-unlock failed:", err.message);
              }
            }
          }
        }
      } catch (err) {
        console.warn("[PopupMain] Vault init error:", err);
        setHasVault(false);
      } finally {
        setCheckingVault(false);
      }
    }
    initVault();

    if (typeof chrome !== "undefined" && chrome.tabs) {
      chrome.tabs
        .query({ active: true, currentWindow: true })
        .then(([tab]) => {
          if (tab?.url) {
            try {
              setCurrentUrl(new URL(tab.url).hostname);
            } catch {
              // ignore invalid URLs
            }
          }
        })
        .catch(() => {});
    }
  }, [userEmail, unlockProfile]);

  async function handleUnlockVault(e) {
    e.preventDefault();
    setUnlockError("");
    setUnlocking(true);
    try {
      const verifiedAuthPassword =
        loginPassword || sessionPassword || (await loadPendingAuthSecret(userEmail));
      const loaded = await unlockProfile(vaultPassword, { verifiedAuthPassword });
      if (!loaded) {
        setUnlockError("No saved profile found. Open Dashboard to add your details first.");
        return;
      }

      let activePassword = vaultPassword;
      if (!loaded._recoveredFromDevice && verifiedAuthPassword && vaultPassword !== verifiedAuthPassword) {
        try {
          await reencryptProfileWithNewPassword(vaultPassword, verifiedAuthPassword, accessToken, loaded);
          activePassword = verifiedAuthPassword;
        } catch (reencErr) {
          console.warn("[PopupMain] Vault upgrade to current login password failed:", reencErr?.message);
        }
      }

      await clearPendingAuthSecret(userEmail).catch(() => {});
      await onClearPendingUpgrade?.();

      if (typeof chrome !== "undefined" && chrome.storage?.session) {
        try {
          await saveSessionVaultSecret(activePassword, userEmail);
          await chrome.storage.session.set({ autofillUnlocked: true });
        } catch {
          // Non-fatal
        }
      }
      setUnlocked(true);
      setHasVault(true);
      setVaultPassword("");
    } catch (err) {
      setUnlockError(
        err?.message && !/OperationError/i.test(err.message)
          ? err.message
          : "Wrong password. If you reset your password on a different browser, enter your Recovery Key or previous password once."
      );
    } finally {
      setUnlocking(false);
    }
  }

  async function handleLockAutofill() {
    setUnlocked(false);
    setResult(null);
    setReviewing(false);
    await clearSessionVaultSecret(userEmail);
    if (typeof chrome !== "undefined" && chrome.storage?.session) {
      await chrome.storage.session.remove(["autofillUnlocked"]).catch(() => {});
    }
  }

  async function inspectPage() {
    if (!unlocked) {
      setError("Please unlock your encrypted profile before inspecting this page.");
      return;
    }
    setLoading(true);
    setResult(null);
    setRemovedIndices({});
    setDomUpdated(false);
    setError("");
    try {
      if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) {
        throw new Error("Please open AutFill from the Chrome extension toolbar.");
      }
      const response = await chrome.runtime.sendMessage({ type: "INSPECT_ACTIVE_TAB" });
      if (!response?.success) throw new Error(response?.error || "Inspection failed.");

      const {
        fields: finalMatched,
        source: aiSource,
        groqRequestCount,
      } = await matchFormWithGroq(
        response.data?.fields || [],
        profile,
        accessToken,
        response.data?.page
      );
      console.log(
        `[Popup] Page inspected: totalFields=${response.data?.totalFields ?? 0} matchSource=${aiSource} groqRequests=${groqRequestCount}`
      );
      setResult({
        ...response.data,
        fields: finalMatched,
        aiSource,
        groqRequestCount,
      });
    } catch (err) {
      console.error("[Popup] Inspect error:", err.message);
      setError(err.message || "Could not inspect page.");
    } finally {
      setLoading(false);
    }
  }

  async function executeAutofill(fieldMappings) {
    console.log(`[Popup] Executing autofill count=${fieldMappings.length}`);
    const response = await chrome.runtime.sendMessage({
      type: "EXECUTE_AUTOFILL",
      fieldMappings,
    });
    if (!response?.success) {
      console.error("[Popup] Autofill execution failed:", response?.error);
      throw new Error(response?.error || "Autofill failed.");
    }
    console.log(`[Popup] Autofill executed successCount=${response.data?.successCount ?? 0}`);
    return response.data;
  }

  if (showSettings) {
    return (
      <PopupSettings
        user={user}
        onChangePassword={handleChangePassword}
        onLogout={onLogout}
        onBack={() => setShowSettings(false)}
      />
    );
  }

  if (reviewing && result) {
    return (
      <div className="w-[380px] bg-white text-black">
        <AutofillReviewPage
          matchedFields={result.fields.filter((f) => !removedIndices[f.index])}
          profile={profile}
          accessToken={accessToken}
          onExecute={executeAutofill}
          onBack={() => setReviewing(false)}
        />
      </div>
    );
  }

    const matchedFields =
    result?.fields?.filter(
      (f) =>
        !removedIndices[f.index] &&
        (f.match?.profileKey || (Array.isArray(f.match?.profileFields) && f.match.profileFields.length > 0)) &&
        f.match?.value &&
        f.match.value.toString().trim() !== ""
    ) || [];
  const highConfidence = matchedFields.filter((f) => f.match?.confidence === "high").length;
  const totalMatched = matchedFields.length;

  return (
    <div className="w-[380px] bg-white text-black">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-200">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-md bg-black text-white flex items-center justify-center font-bold text-xs">
            A
          </div>
          <span className="font-semibold text-black text-sm tracking-tight">AutFill</span>
        </div>
        <div className="flex items-center gap-1.5">
          {unlocked && (
            <button
              type="button"
              onClick={handleLockAutofill}
              className="text-xs text-neutral-600 hover:text-black px-2 py-1 rounded-md hover:bg-neutral-100 transition-colors cursor-pointer"
              title="Lock autofill"
            >
              Lock
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenDashboard()}
            className="text-xs font-medium text-black border border-neutral-300 px-2.5 py-1 rounded-md hover:bg-neutral-100 transition-colors cursor-pointer"
            title="Open full dashboard"
          >
            Dashboard
          </button>
          <button
            type="button"
            onClick={() => setShowSettings(true)}
            className="text-xs text-neutral-600 hover:text-black px-2 py-1 rounded-md hover:bg-neutral-100 transition-colors cursor-pointer"
            title="Settings"
          >
            ⚙
          </button>
        </div>
      </div>

      <div className="p-4 space-y-3">
        {/* Current site */}
        {currentUrl && (
          <div className="flex items-center justify-between text-xs text-neutral-600 bg-neutral-50 border border-neutral-200 px-3 py-2 rounded-md">
            <div className="flex items-center gap-2 truncate">
              <span className="w-1.5 h-1.5 rounded-full bg-black shrink-0" />
              <span className="truncate font-mono text-[11px]">{currentUrl}</span>
            </div>
            {unlocked && (
              <span className="text-[11px] text-black font-semibold shrink-0">
                Profile {completion}%
              </span>
            )}
          </div>
        )}

        {/* Vault unlock / create profile prompt */}
        {!unlocked && !checkingVault && (
          <div className="bg-neutral-50 border border-neutral-300 rounded-md p-3 space-y-2.5">
            {hasVault ? (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-black">
                    Unlock encrypted profile for autofill
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenDashboard("profile")}
                    className="text-[11px] text-neutral-600 hover:text-black underline cursor-pointer"
                  >
                    Edit Profile
                  </button>
                </div>
                <form onSubmit={handleUnlockVault} className="flex gap-1.5 items-center">
                  <div className="flex-1">
                    <PasswordInput
                      value={vaultPassword}
                      onChange={(e) => setVaultPassword(e.target.value)}
                      placeholder="Enter password to unlock"
                      className="px-2.5 py-1.5 text-xs bg-white text-black border border-neutral-300 rounded-md focus:outline-none focus:ring-1 focus:ring-black focus:border-black"
                      required
                      autoFocus
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={unlocking}
                    className="px-3 py-1.5 bg-black text-white text-xs font-medium rounded-md hover:bg-neutral-800 disabled:opacity-50 shrink-0 cursor-pointer"
                  >
                    {unlocking ? "..." : "Unlock"}
                  </button>
                </form>
              </>
            ) : (
              <>
                <div>
                  <div className="text-xs font-semibold text-black">Profile Locked or Not Created</div>
                  <p className="text-[11px] text-neutral-600 mt-0.5">
                    Open Dashboard to unlock your existing profile or create a new one.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenDashboard("profile")}
                  className="w-full py-2 bg-black text-white text-xs font-medium rounded-md hover:bg-neutral-800 cursor-pointer"
                >
                  Open Dashboard
                </button>
              </>
            )}
            {unlockError && <div className="text-xs text-black font-medium">{unlockError}</div>}
          </div>
        )}

        {/* Inspect button — gated until encrypted profile is unlocked */}
        <button
          type="button"
          onClick={inspectPage}
          disabled={loading || !unlocked}
          className="w-full py-2.5 bg-black text-white text-sm font-medium rounded-md hover:bg-neutral-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          {loading ? "Inspecting..." : "Inspect This Page"}
        </button>

        {!unlocked && (
          <p className="text-[11px] text-neutral-500 text-center">
            Unlock your encrypted profile first to inspect and autofill forms.
          </p>
        )}

        {error && (
          <div className="text-xs text-black bg-neutral-100 border border-black p-2.5 rounded-md">
            {error}
          </div>
        )}

        {domUpdated && result && (
          <div className="text-[11px] text-black bg-neutral-100 border border-neutral-400 px-2.5 py-2 rounded-md flex items-center justify-between gap-2">
            <span>New form fields appeared dynamically.</span>
            <button
              type="button"
              onClick={inspectPage}
              className="underline font-semibold shrink-0 cursor-pointer"
            >
              Re-inspect
            </button>
          </div>
        )}

        {result?.inaccessibleFrames?.length > 0 && (
          <div className="text-[11px] text-neutral-700 bg-neutral-50 border border-neutral-300 px-2.5 py-1.5 rounded-md">
            {result.inaccessibleFrames.length} embedded cross-origin iframe(s) blocked by browser policy.
          </div>
        )}

        {result && (
          <div className="space-y-3">
            {/* Stats */}
            <div className="grid grid-cols-3 gap-2">
              <div className="border border-neutral-200 bg-neutral-50 rounded-md p-2 text-center">
                <div className="text-base font-bold text-black">{result.totalFields}</div>
                <div className="text-[11px] text-neutral-500">Detected</div>
              </div>
              <div className="border border-neutral-200 bg-neutral-50 rounded-md p-2 text-center">
                <div className="text-base font-bold text-black">{totalMatched}</div>
                <div className="text-[11px] text-neutral-500">Matched</div>
              </div>
              <div className="border border-neutral-200 bg-neutral-50 rounded-md p-2 text-center">
                <div className="text-base font-bold text-black">{highConfidence}</div>
                <div className="text-[11px] text-neutral-500">
                  {result.aiSource === "groq"
                    ? "Strong (AI)"
                    : result.aiSource === "cache"
                    ? "Strong (Cached)"
                    : "High conf."}
                </div>
              </div>
            </div>

            {/* Field list preview — only matched fields with non-empty profile values */}
            <div className="max-h-44 overflow-y-auto divide-y divide-neutral-100 border border-neutral-200 rounded-md">
              {matchedFields.length === 0 ? (
                <div className="py-4 px-3 text-center text-xs text-neutral-500">
                  No matching profile values found for this page.
                </div>
              ) : (
                matchedFields.map((field) => (
                  <div
                    key={field.index}
                    className="flex items-center justify-between py-2 px-2.5 hover:bg-neutral-50"
                  >
                    <div className="min-w-0 pr-2">
                      <div className="text-xs font-medium text-black truncate">{field.label}</div>
                      <div className="text-[11px] text-neutral-500 truncate font-mono">
                        &apos;{field.match.value}&apos;
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {field.match?.confidence === "high" && (
                        <span className="text-[11px] bg-black text-white px-1.5 py-0.5 rounded">
                          {field.match.score}%
                        </span>
                      )}
                      {field.match?.confidence === "medium" && (
                        <span className="text-[11px] bg-neutral-200 text-black px-1.5 py-0.5 rounded">
                          {field.match.score}%
                        </span>
                      )}
                      {field.match?.confidence === "low" && (
                        <span className="text-[11px] border border-neutral-300 text-neutral-600 px-1.5 py-0.5 rounded">
                          {field.match.score}%
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => setRemovedIndices((prev) => ({ ...prev, [field.index]: true }))}
                        aria-label={`Remove ${field.label}`}
                        title="Remove from autofill"
                        className="w-5 h-5 flex items-center justify-center rounded text-neutral-400 hover:text-black hover:bg-neutral-200 text-xs font-bold cursor-pointer"
                      >
                        ×
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Autofill button */}
            {result.totalFields > 0 && (
              <button
                type="button"
                onClick={() => setReviewing(true)}
                className="w-full py-2.5 bg-black text-white text-sm font-medium rounded-md hover:bg-neutral-800 transition-colors cursor-pointer"
              >
                Review &amp; Autofill ({totalMatched} matched)
              </button>
            )}
          </div>
        )}

        {/* User info */}
        <div className="border-t border-neutral-200 pt-2.5 flex items-center justify-between">
          <span className="text-[11px] text-neutral-500 truncate">{user?.email}</span>
          <span className="text-[11px] text-neutral-400">Encrypted locally</span>
        </div>
      </div>
    </div>
  );
}
