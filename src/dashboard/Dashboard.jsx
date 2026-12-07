import { useState, useEffect } from "react";
import { useAuth } from "../shared/hooks/useAuth.js";
import { useProfile } from "../shared/hooks/useProfile.js";
import { AuthFlow } from "../popup/components/AuthFlow.jsx";
import { ProfilePage } from "./pages/ProfilePage.jsx";
import { OverviewPage } from "./pages/OverviewPage.jsx";

const NAV_ITEMS = [
  { id: "overview", label: "Overview" },
  { id: "profile", label: "Profile" },
];

function AuthenticatedDashboard({
  user,
  accessToken,
  sessionPassword,
  loginPassword,
  cacheSessionSecret,
  clearPendingUpgradeSecret,
}) {
  const {
    profile,
    setProfile,
    completion,
    syncStatus,
    lastSyncedAt,
    unlockProfile,
    saveProfileData,
    reencryptProfileWithNewPassword,
    getRecoveryKey,
  } = useProfile(accessToken, user.email);
  const [currentPage, setCurrentPage] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const page = params.get("page");
    return NAV_ITEMS.some((item) => item.id === page) ? page : "overview";
  });
  const [encryptionPassword, setEncryptionPassword] = useState(null);
  const [unlocked, setUnlocked] = useState(false);
  const [unlockNotice, setUnlockNotice] = useState("");

  // Auto-unlock profile for Dashboard management when logged in during this browser session.
  // If an encrypted profile exists and decryption fails (e.g. after a password reset),
  // stay locked so existing data is never silently overwritten with an empty profile.
  useEffect(() => {
    if (!sessionPassword || unlocked) return;
    let cancelled = false;
    async function autoUnlock() {
      try {
        if (typeof chrome !== "undefined" && chrome.storage?.session) {
          const session = await chrome.storage.session.get(["autofillUnlocked"]).catch(() => ({}));
          if (!session?.autofillUnlocked) return;
        }
        await unlockProfile(sessionPassword);
        if (!cancelled) {
          console.log("[Dashboard] Auto-unlocked profile vault");
          setEncryptionPassword(sessionPassword);
          setUnlocked(true);
          setUnlockNotice("");
        }
      } catch (err) {
        if (!cancelled) {
          console.warn("[Dashboard] Auto-unlock failed:", err?.message || "decrypt error");
          setUnlocked(false);
          setUnlockNotice(
            "Could not auto-unlock. If you just changed your password, enter your NEW password below."
          );
        }
      }
    }
    autoUnlock();
    return () => {
      cancelled = true;
    };
  }, [sessionPassword, unlocked, unlockProfile]);

  // Lock an already-open Dashboard tab immediately if the vault session secret is cleared
  // elsewhere (e.g., clicking Lock in the Popup or logging out).
  useEffect(() => {
    if (typeof chrome === "undefined" || !chrome.storage?.onChanged) return;
    const handleStorageChange = (changes, areaName) => {
      if (areaName !== "session") return;
      if (changes.autofillUnlocked?.newValue === false || ("autofillUnlocked" in changes && !changes.autofillUnlocked.newValue)) {
        setUnlocked(false);
        setEncryptionPassword(null);
      }
      if ("vaultSession" in changes && !changes.vaultSession.newValue) {
        setUnlocked(false);
        setEncryptionPassword(null);
      }
    };
    chrome.storage.onChanged.addListener(handleStorageChange);
    return () => chrome.storage.onChanged.removeListener(handleStorageChange);
  }, []);

  // Keep an already-open Dashboard tab synchronized whenever the password
  // or session secret is updated in another tab (e.g. Popup password change),
  // preventing the old Dashboard from saving/re-encrypting with a stale password.
  useEffect(() => {
    if (!unlocked || !sessionPassword || sessionPassword === encryptionPassword) return;
    let cancelled = false;
    async function syncChangedSecret() {
      try {
        await unlockProfile(sessionPassword);
        if (!cancelled) {
          setEncryptionPassword(sessionPassword);
          setUnlockNotice("");
          console.log("[Dashboard] Synced updated session credentials into open Dashboard");
        }
      } catch {
        // Vault may still need manual unlock if another flow hasn't finished re-encrypting
      }
    }
    syncChangedSecret();
    return () => {
      cancelled = true;
    };
  }, [unlocked, sessionPassword, encryptionPassword, unlockProfile]);

  return (
    <div className="min-h-screen bg-white text-black flex">
      {/* Sidebar */}
      <aside className="w-60 bg-neutral-50 border-r border-neutral-200 flex flex-col">
        <div className="p-5 border-b border-neutral-200">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-md bg-black text-white flex items-center justify-center font-bold text-sm">
              A
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight text-black leading-none">AutFill</div>
              <div className="text-[11px] text-neutral-500 mt-1">Dashboard</div>
            </div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setCurrentPage(item.id)}
              className={`w-full text-left px-3 py-2 rounded-md text-sm transition-colors cursor-pointer ${
                currentPage === item.id
                  ? "bg-black text-white font-medium"
                  : "text-neutral-700 hover:bg-neutral-200/60"
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="p-4 border-t border-neutral-200 space-y-2.5">
          <div className="text-xs text-neutral-600 truncate">{user.email}</div>
          <p className="text-[10px] text-neutral-500">
            For password change and logout, use the extension popup (click the extension icon)
          </p>
        </div>
      </aside>

      {/* Main content */}
      <main className="flex-1 overflow-auto bg-white">
        {currentPage === "overview" && (
          <OverviewPage
            user={user}
            profile={profile}
            completion={completion}
            syncStatus={syncStatus}
            lastSyncedAt={lastSyncedAt}
            onNavigate={setCurrentPage}
            unlocked={unlocked}
            unlockProfile={unlockProfile}
            sessionPassword={sessionPassword}
            loginPassword={loginPassword}
            encryptionPassword={encryptionPassword}
            setEncryptionPassword={setEncryptionPassword}
            setUnlocked={setUnlocked}
            unlockNotice={unlockNotice}
            onClearNotice={() => setUnlockNotice("")}
            cacheSessionSecret={cacheSessionSecret}
            clearPendingUpgradeSecret={clearPendingUpgradeSecret}
            reencryptProfileWithNewPassword={reencryptProfileWithNewPassword}
            saveProfileData={saveProfileData}
            getRecoveryKey={getRecoveryKey}
          />
        )}
        {currentPage === "profile" && (
          <ProfilePage
            profile={profile}
            setProfile={setProfile}
            unlockProfile={unlockProfile}
            saveProfileData={saveProfileData}
            reencryptProfileWithNewPassword={reencryptProfileWithNewPassword}
            encryptionPassword={encryptionPassword}
            setEncryptionPassword={setEncryptionPassword}
            sessionPassword={sessionPassword}
            loginPassword={loginPassword}
            unlocked={unlocked}
            setUnlocked={setUnlocked}
            unlockNotice={unlockNotice}
            onClearNotice={() => setUnlockNotice("")}
            clearPendingUpgradeSecret={clearPendingUpgradeSecret}
            onSessionUnlock={(pw) => cacheSessionSecret(pw, user.email)}
          />
        )}
      </main>
    </div>
  );
}

export function Dashboard() {
  const {
    user,
    loading: authLoading,
    accessToken,
    sessionPassword,
    loginPassword,
    cacheSessionSecret,
    clearPendingUpgradeSecret,
    login,
    register,
    verifyEmail,
    resendOtp,
    forgotPassword,
    validateResetToken,
    resetPassword,
  } = useAuth();

  if (authLoading) {
    return (
      <div className="min-h-screen bg-white text-black flex items-center justify-center">
        <div className="text-sm text-neutral-500">Loading AutFill Dashboard...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-neutral-50 text-black flex items-center justify-center p-6">
        <div className="w-full max-w-[380px] border border-neutral-200 rounded-md overflow-hidden bg-white shadow-sm">
          <AuthFlow
            login={login}
            register={register}
            verifyEmail={verifyEmail}
            resendOtp={resendOtp}
            forgotPassword={forgotPassword}
            validateResetToken={validateResetToken}
            resetPassword={resetPassword}
          />
        </div>
      </div>
    );
  }

  return (
    <AuthenticatedDashboard
      key={user.email}
      user={user}
      accessToken={accessToken}
      sessionPassword={sessionPassword}
      loginPassword={loginPassword}
      cacheSessionSecret={cacheSessionSecret}
      clearPendingUpgradeSecret={clearPendingUpgradeSecret}
    />
  );
}
