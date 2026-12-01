import { useState, useEffect } from "react";
import { useAuth } from "../shared/hooks/useAuth.js";
import { useProfile } from "../shared/hooks/useProfile.js";
import { AuthFlow } from "../popup/components/AuthFlow.jsx";
import { ProfilePage } from "./pages/ProfilePage.jsx";
import { OverviewPage } from "./pages/OverviewPage.jsx";
import { SettingsPage } from "./pages/SettingsPage.jsx";

const NAV_ITEMS = [
  { id: "overview", label: "Overview" },
  { id: "profile", label: "Profile" },
  { id: "settings", label: "Settings" },
];

function AuthenticatedDashboard({
  user,
  accessToken,
  sessionPassword,
  cacheSessionSecret,
  changePassword,
  logout,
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
    deleteProfileData,
    exportEncryptedBackup,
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
            "Could not unlock your existing profile with your current login password (for example, after a password reset). Enter your previous encryption password below to unlock it."
          );
        }
      }
    }
    autoUnlock();
    return () => {
      cancelled = true;
    };
  }, [sessionPassword, unlocked, unlockProfile]);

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
          <button
            type="button"
            onClick={logout}
            className="w-full text-left px-3 py-2 rounded-md text-xs font-medium text-black border border-neutral-300 bg-white hover:bg-neutral-100 transition-colors cursor-pointer"
          >
            Logout
          </button>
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
          />
        )}
        {currentPage === "profile" && (
          <ProfilePage
            profile={profile}
            setProfile={setProfile}
            unlockProfile={unlockProfile}
            saveProfileData={saveProfileData}
            encryptionPassword={encryptionPassword}
            setEncryptionPassword={setEncryptionPassword}
            sessionPassword={sessionPassword}
            unlocked={unlocked}
            setUnlocked={setUnlocked}
            unlockNotice={unlockNotice}
            onClearNotice={() => setUnlockNotice("")}
            onSessionUnlock={(pw) => cacheSessionSecret(pw, user.email)}
            onResetVaultAndStartFresh={async () => {
              await deleteProfileData();
              setUnlockNotice("");
              if (sessionPassword) {
                setEncryptionPassword(sessionPassword);
                setUnlocked(true);
              } else {
                setUnlocked(false);
              }
            }}
          />
        )}
        {currentPage === "settings" && (
          <SettingsPage
            user={user}
            onLogout={logout}
            onChangePassword={async (currentPw, newPw) => {
              const authRes = await changePassword(currentPw, newPw);
              await reencryptProfileWithNewPassword(currentPw, newPw, authRes?.accessToken);
              setEncryptionPassword(newPw);
              setUnlockNotice("");
            }}
            onExportBackup={exportEncryptedBackup}
            onDeleteProfile={async () => {
              await deleteProfileData();
              setUnlocked(false);
              setUnlockNotice("");
            }}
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
    cacheSessionSecret,
    login,
    register,
    verifyEmail,
    resendOtp,
    forgotPassword,
    validateResetToken,
    resetPassword,
    changePassword,
    logout,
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
      cacheSessionSecret={cacheSessionSecret}
      changePassword={changePassword}
      logout={logout}
    />
  );
}
