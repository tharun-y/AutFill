import { useState } from "react";
import { PasswordInput } from "../../shared/components/PasswordInput.jsx";
import { PASSWORD_RULES } from "../../shared/constants/passwordRules.js";

export function SettingsPage({
  user,
  onLogout,
  onChangePassword,
  onExportBackup,
  onDeleteProfile,
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [changingPw, setChangingPw] = useState(false);
  const [pwMsg, setPwMsg] = useState("");
  const [pwErr, setPwErr] = useState("");

  async function handleChangePassword(e) {
    e.preventDefault();
    setPwMsg("");
    setPwErr("");

    if (!currentPassword) {
      setPwErr("Please enter your current password.");
      return;
    }
    const failedRule = PASSWORD_RULES.find((r) => !r.test(newPassword));
    if (failedRule) {
      setPwErr(`New password requirement not met: ${failedRule.label}.`);
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPwErr("New passwords do not match.");
      return;
    }

    setChangingPw(true);
    try {
      await onChangePassword(currentPassword, newPassword);
      console.log("[SettingsPage] Password changed and profile re-encrypted");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      setPwMsg("Password updated everywhere (account and encrypted profile).");
    } catch (err) {
      console.error("[SettingsPage] Password change failed:", err?.message);
      setPwErr(err.message || "Unable to update password.");
    } finally {
      setChangingPw(false);
    }
  }

  async function handleExport() {
    if (!onExportBackup) return;
    setErrorMsg("");
    setStatusMsg("");
    try {
      const json = await onExportBackup();
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `autfill-backup-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);
      console.log("[SettingsPage] Exported encrypted backup");
      setStatusMsg("Encrypted backup downloaded.");
    } catch (err) {
      console.error("[SettingsPage] Backup export failed:", err?.message);
      setErrorMsg(err.message || "Unable to export backup.");
    }
  }

  async function handleDeleteProfile() {
    if (!onDeleteProfile) return;
    setBusy(true);
    setErrorMsg("");
    setStatusMsg("");
    try {
      await onDeleteProfile();
      console.log("[SettingsPage] Deleted local and cloud profile");
      setConfirmDelete(false);
      setStatusMsg("Your local and cloud profile data has been deleted.");
    } catch (err) {
      console.error("[SettingsPage] Delete profile failed:", err?.message);
      setErrorMsg(err.message || "Failed to delete profile data.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="p-8 max-w-2xl">
      <div className="mb-6 pb-5 border-b border-neutral-200">
        <h1 className="text-2xl font-bold tracking-tight text-black">Settings</h1>
      </div>

      <div className="space-y-4">
        <div className="bg-white rounded-md border border-neutral-200 p-5">
          <h2 className="text-sm font-semibold text-black mb-2">Account</h2>
          <div className="text-sm text-neutral-700">
            <span className="font-medium text-black">Email: </span>
            {user?.email}
          </div>
        </div>

        {onChangePassword && (
          <div className="bg-white rounded-md border border-neutral-200 p-5">
            <h2 className="text-sm font-semibold text-black mb-1">Change Password</h2>
            <p className="text-xs text-neutral-600 mb-4">
              Updates your account login password and automatically re-encrypts your saved profile everywhere.
            </p>
            <form onSubmit={handleChangePassword} noValidate className="space-y-3 max-w-sm">
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">
                  Current Password
                </label>
                <PasswordInput
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Enter current password"
                  autoComplete="current-password"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">
                  New Password
                </label>
                <PasswordInput
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Create a strong password"
                  autoComplete="new-password"
                />
                {newPassword.length > 0 && (
                  <div className="mt-1.5 grid grid-cols-2 gap-1">
                    {PASSWORD_RULES.map((rule) => {
                      const passed = rule.test(newPassword);
                      return (
                        <div
                          key={rule.label}
                          className={`text-[11px] font-mono ${
                            passed ? "text-black font-medium" : "text-neutral-400"
                          }`}
                        >
                          {passed ? "[x]" : "[ ]"} {rule.label}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">
                  Confirm New Password
                </label>
                <PasswordInput
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  placeholder="Repeat new password"
                  autoComplete="new-password"
                />
              </div>
              {pwMsg && (
                <div className="text-xs text-black bg-neutral-50 border border-neutral-300 px-3 py-2 rounded-md">
                  {pwMsg}
                </div>
              )}
              {pwErr && (
                <div className="text-xs text-black bg-neutral-100 border border-black px-3 py-2 rounded-md">
                  {pwErr}
                </div>
              )}
              <button
                type="submit"
                disabled={changingPw}
                className="bg-black text-white text-xs font-medium px-4 py-2 rounded-md hover:bg-neutral-800 disabled:opacity-50 cursor-pointer"
              >
                {changingPw ? "Updating..." : "Update Password"}
              </button>
            </form>
          </div>
        )}

        <div className="bg-white rounded-md border border-neutral-200 p-5">
          <h2 className="text-sm font-semibold text-black mb-2">Security</h2>
          <p className="text-xs text-neutral-600 mb-3 leading-relaxed">
            Your profile is encrypted with AES-256-GCM. The encryption key is derived in-memory from your password via PBKDF2 and is never stored.
          </p>
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-black" />
            <span className="text-xs font-medium text-black">End-to-end encryption active</span>
          </div>
        </div>

        <div className="bg-white rounded-md border border-neutral-200 p-5">
          <h2 className="text-sm font-semibold text-black mb-2">Privacy</h2>
          <p className="text-xs text-neutral-600 leading-relaxed">
            AutFill never automatically submits forms, never reads passwords, OTPs, or payment security codes, and never transmits your personal values to external AI services.
          </p>
        </div>

        {(onExportBackup || onDeleteProfile) && (
          <div className="bg-white rounded-md border border-neutral-200 p-5 space-y-3">
            <h2 className="text-sm font-semibold text-black">Profile Data Management</h2>
            <p className="text-xs text-neutral-600">
              Export your encrypted vault or permanently erase your saved profile from this device and the cloud.
            </p>
            {statusMsg && (
              <div className="text-xs text-black bg-neutral-50 border border-neutral-300 px-3 py-2 rounded-md">
                {statusMsg}
              </div>
            )}
            {errorMsg && (
              <div className="text-xs text-black bg-neutral-100 border border-black px-3 py-2 rounded-md">
                {errorMsg}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {onExportBackup && (
                <button
                  type="button"
                  onClick={handleExport}
                  className="border border-neutral-300 bg-white text-black text-xs font-medium px-4 py-2 rounded-md hover:bg-neutral-100 transition-colors cursor-pointer"
                >
                  Export Encrypted Backup
                </button>
              )}
              {onDeleteProfile && !confirmDelete && (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="border border-black bg-white text-black text-xs font-medium px-4 py-2 rounded-md hover:bg-neutral-100 transition-colors cursor-pointer"
                >
                  Delete Profile Data
                </button>
              )}
            </div>
            {confirmDelete && (
              <div className="p-3 border border-black bg-neutral-50 rounded-md space-y-2">
                <p className="text-xs font-medium text-black">
                  Permanently delete your local and cloud profile? This cannot be undone.
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleDeleteProfile}
                    className="bg-black text-white text-xs font-medium px-3 py-1.5 rounded-md hover:bg-neutral-800 disabled:opacity-50 cursor-pointer"
                  >
                    {busy ? "Deleting..." : "Confirm Delete"}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmDelete(false)}
                    className="border border-neutral-300 bg-white text-black text-xs font-medium px-3 py-1.5 rounded-md hover:bg-neutral-100 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="bg-neutral-50 rounded-md border border-neutral-300 p-5">
          <h2 className="text-sm font-semibold text-black mb-1">Session</h2>
          <p className="text-xs text-neutral-600 mb-3">Sign out of your AutFill account on this device.</p>
          <button
            type="button"
            onClick={onLogout}
            className="bg-black text-white text-xs font-medium px-4 py-2 rounded-md hover:bg-neutral-800 transition-colors cursor-pointer"
          >
            Logout
          </button>
        </div>
      </div>
    </div>
  );
}
