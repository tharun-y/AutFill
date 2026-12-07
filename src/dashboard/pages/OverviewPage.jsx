import { useState } from "react";

export function OverviewPage({ user, profile, completion, syncStatus, lastSyncedAt, onNavigate, unlocked, unlockProfile, sessionPassword, loginPassword = null, encryptionPassword = null, setEncryptionPassword, setUnlocked, unlockNotice, onClearNotice, cacheSessionSecret, clearPendingUpgradeSecret, reencryptProfileWithNewPassword, saveProfileData, getRecoveryKey }) {
  const [passwordInput, setPasswordInput] = useState("");
  const [pwError, setPwError] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [recoveryKeyText, setRecoveryKeyText] = useState("");
  const [recoveryCopied, setRecoveryCopied] = useState(false);

  async function handleUnlock(e) {
    e.preventDefault();
    setPwError("");
    if (passwordInput.length < 8) {
      setPwError("Password must be at least 8 characters.");
      return;
    }
    setUnlocking(true);
    try {
      const upgradeTarget = loginPassword || sessionPassword;
      const loaded = await unlockProfile(passwordInput, { verifiedAuthPassword: upgradeTarget });
      let activePassword = passwordInput;

      // If unlocked using a Recovery Key or previous password while logged in with a new password,
      // re-wrap the vault with the current login password so future logins match seamlessly.
      if (loaded && !loaded._recoveredFromDevice && upgradeTarget && passwordInput !== upgradeTarget) {
        try {
          if (reencryptProfileWithNewPassword) {
            await reencryptProfileWithNewPassword(passwordInput, upgradeTarget, null, loaded);
            activePassword = upgradeTarget;
          } else if (saveProfileData) {
            await saveProfileData(loaded, upgradeTarget);
            activePassword = upgradeTarget;
          }
        } catch (reencErr) {
          console.warn("[OverviewPage] Re-encryption with current login password failed:", reencErr?.message);
          activePassword = passwordInput;
        }
      }

      await clearPendingUpgradeSecret?.();
      if (cacheSessionSecret) {
        await cacheSessionSecret(activePassword, user.email);
      }
      onClearNotice?.();
      setEncryptionPassword(activePassword);
      setRecoveryKeyText("");
      setRecoveryCopied(false);
      setUnlocked(true);
      setPasswordInput("");
    } catch {
      setPwError(
        "Wrong password. If you reset your password from another browser, enter your Recovery Key or previous password once."
      );
    } finally {
      setUnlocking(false);
    }
  }

  async function handleRevealRecoveryKey() {
    if (recoveryKeyText) {
      setRecoveryKeyText("");
      setRecoveryCopied(false);
      return;
    }
    const secret = encryptionPassword || sessionPassword;
    if (!getRecoveryKey || !secret) return;
    const key = await getRecoveryKey(secret);
    if (key) {
      setRecoveryKeyText(key);
    }
  }

  async function handleCopyRecoveryKey() {
    if (!recoveryKeyText) return;
    await navigator.clipboard?.writeText(recoveryKeyText).catch(() => {});
    setRecoveryCopied(true);
    setTimeout(() => setRecoveryCopied(false), 2000);
  }

  if (!unlocked) {
    return (
      <div className="p-8 max-w-2xl">
        <div className="mb-8 pb-5 border-b border-neutral-200">
          <h1 className="text-2xl font-bold tracking-tight text-black">Overview</h1>
          <p className="text-sm text-neutral-500 mt-1">{user?.email}</p>
        </div>

        <div className="bg-white rounded-md border border-neutral-200 p-6">
          <div className="flex items-start gap-3 mb-6">
            <svg className="w-6 h-6 text-black mt-1 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
            </svg>
            <div>
              <h2 className="text-lg font-semibold text-black">Profile Locked</h2>
              <p className="text-sm text-neutral-600 mt-1">
                Your profile is password-protected. Enter your password to access your information.
              </p>
            </div>
          </div>

          {unlockNotice && (
            <div className="mb-4 text-xs text-black bg-neutral-50 border border-neutral-300 px-3 py-2.5 rounded-md">
              {unlockNotice}
            </div>
          )}

          <form onSubmit={handleUnlock} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-neutral-700 mb-2">
                Password
              </label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="Enter your password"
                  autoFocus
                  className="w-full px-3 py-2.5 pr-10 text-sm bg-white text-black border border-neutral-300 rounded-md focus:outline-none focus:ring-2 focus:ring-black focus:border-black"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-neutral-500 hover:text-black transition-colors p-1"
                  tabIndex={-1}
                >
                  {showPassword ? (
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
                    </svg>
                  ) : (
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                    </svg>
                  )}
                </button>
              </div>
            </div>
            {pwError && (
              <div className="text-sm text-red-600 bg-red-50 border border-red-200 px-3 py-2 rounded-md">
                {pwError}
              </div>
            )}
            <button
              type="submit"
              disabled={unlocking}
              className="bg-black text-white text-sm font-medium px-6 py-2.5 rounded-md hover:bg-neutral-800 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {unlocking ? "Unlocking..." : "Unlock Profile"}
            </button>
          </form>
        </div>

        <div className="mt-6 bg-neutral-50 rounded-md p-5 border border-neutral-200">
          <h3 className="text-sm font-semibold text-black mb-2">Why is my profile locked?</h3>
          <p className="text-xs text-neutral-600">
            Your personal information is securely stored and protected with a password. This keeps your data safe and private.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="p-8 max-w-4xl">
      <div className="mb-8 pb-5 border-b border-neutral-200">
        <h1 className="text-2xl font-bold tracking-tight text-black">Overview</h1>
        <p className="text-sm text-neutral-500 mt-1">{user?.email}</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
        <div className="bg-white rounded-md border border-neutral-200 p-5">
          <div className="text-xs font-medium uppercase tracking-wider text-neutral-500 mb-2">
            Profile Completion
          </div>
          <div className="text-3xl font-bold text-black">{completion}%</div>
          <div className="mt-3 h-1.5 bg-neutral-200 rounded-full overflow-hidden">
            <div className="h-1.5 bg-black transition-all" style={{ width: `${completion}%` }} />
          </div>
        </div>

        <div className="bg-white rounded-md border border-neutral-200 p-5">
          <div className="text-xs font-medium uppercase tracking-wider text-neutral-500 mb-2">
            Profile Name
          </div>
          <div className="text-lg font-semibold text-black">
            {profile?.basic?.firstName
              ? `${profile.basic.firstName} ${profile.basic.lastName || ""}`.trim()
              : "Not set"}
          </div>
          <div className="text-xs text-neutral-500 mt-2">
            {profile?.contact?.primaryEmail || "No primary email"}
          </div>
        </div>

        <div className="bg-white rounded-md border border-neutral-200 p-5">
          <div className="text-xs font-medium uppercase tracking-wider text-neutral-500 mb-2">
            Vault Protection
          </div>
          <div className="text-lg font-semibold text-black">
            {syncStatus === "synced" ? "Secure & Backed Up" : "Secure & Local"}
          </div>
          <div className="text-xs text-neutral-500 mt-2">
            {lastSyncedAt
              ? `Updated ${new Date(lastSyncedAt).toLocaleDateString()}`
              : profile?.lastModified
              ? `Updated ${new Date(profile.lastModified).toLocaleDateString()}`
              : "Ready to set up"}
          </div>
        </div>
      </div>

      <div className="bg-neutral-50 rounded-md p-6 border border-neutral-200 flex items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-black">Personal Profile</h2>
          <p className="text-xs text-neutral-600 mt-1">
            Add or update your personal, educational, and professional information once to autofill any form.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate("profile")}
          className="bg-black text-white text-xs font-medium px-4 py-2.5 rounded-md hover:bg-neutral-800 transition-colors shrink-0 cursor-pointer"
        >
          Manage Profile
        </button>
      </div>

      {getRecoveryKey && (
        <div className="mt-4 bg-white rounded-md p-5 border border-neutral-200">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-black">Zero-Knowledge Recovery Key</h2>
              <p className="text-xs text-neutral-600 mt-1">
                Your profile automatically recovers on this browser after a password reset. Save this key to recover on a new device.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {recoveryKeyText && (
                <button
                  type="button"
                  onClick={handleCopyRecoveryKey}
                  className="bg-white text-black border border-neutral-300 text-xs font-medium px-3 py-2 rounded-md hover:bg-neutral-100 cursor-pointer"
                >
                  {recoveryCopied ? "Copied" : "Copy"}
                </button>
              )}
              <button
                type="button"
                onClick={handleRevealRecoveryKey}
                className="bg-black text-white text-xs font-medium px-3.5 py-2 rounded-md hover:bg-neutral-800 cursor-pointer"
              >
                {recoveryKeyText ? "Hide Key" : "Show Recovery Key"}
              </button>
            </div>
          </div>
          {recoveryKeyText && (
            <div className="mt-3 p-3 bg-neutral-50 border border-neutral-300 rounded-md font-mono text-xs text-black break-all select-all">
              {recoveryKeyText}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
