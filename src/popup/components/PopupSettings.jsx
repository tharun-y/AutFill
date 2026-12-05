import { useState } from "react";
import { PasswordInput } from "../../shared/components/PasswordInput.jsx";
import { PASSWORD_RULES } from "../../shared/constants/passwordRules.js";

export function PopupSettings({ user, onChangePassword, onLogout, onBack }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [changing, setChanging] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function handleChangePassword(e) {
    e.preventDefault();
    setMessage("");
    setError("");

    if (!currentPassword) {
      setError("Please enter your current password.");
      return;
    }

    const failedRule = PASSWORD_RULES.find((r) => !r.test(newPassword));
    if (failedRule) {
      setError(`New password requirement: ${failedRule.label}`);
      return;
    }

    if (newPassword !== confirmNewPassword) {
      setError("New passwords do not match.");
      return;
    }

    setChanging(true);
    try {
      await onChangePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      setMessage("Password updated successfully! Profile re-encrypted.");
      setTimeout(() => setMessage(""), 4000);
    } catch (err) {
      console.error("[PopupSettings] Password change error:", err);
      setError(err.message || "Failed to update password.");
    } finally {
      setChanging(false);
    }
  }

  return (
    <div className="w-[380px] bg-white text-black">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-200">
        <button
          type="button"
          onClick={onBack}
          className="text-xs text-neutral-600 hover:text-black cursor-pointer"
        >
          ← Back
        </button>
        <span className="text-sm font-semibold text-black">Settings</span>
        <div className="w-12" /> {/* Spacer for centering */}
      </div>

      <div className="p-4 space-y-4">
        {/* Account Info */}
        <div className="bg-neutral-50 border border-neutral-200 rounded-md p-3">
          <h3 className="text-xs font-semibold text-black mb-1">Account</h3>
          <p className="text-xs text-neutral-600">{user?.email}</p>
        </div>

        {/* Change Password */}
        <div className="bg-white border border-neutral-200 rounded-md p-3">
          <h3 className="text-xs font-semibold text-black mb-2">Change Password</h3>
          <p className="text-[11px] text-neutral-500 mb-3">
            Updates login and re-encrypts your profile
          </p>

          <form onSubmit={handleChangePassword} className="space-y-2.5">
            <div>
              <label className="block text-[11px] font-medium text-neutral-700 mb-1">
                Current Password
              </label>
              <PasswordInput
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Enter current password"
                className="w-full px-2.5 py-1.5 text-xs bg-white text-black border border-neutral-300 rounded-md focus:outline-none focus:ring-1 focus:ring-black"
                required
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-neutral-700 mb-1">
                New Password
              </label>
              <PasswordInput
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Create new password"
                className="w-full px-2.5 py-1.5 text-xs bg-white text-black border border-neutral-300 rounded-md focus:outline-none focus:ring-1 focus:ring-black"
                required
              />
              {newPassword.length > 0 && (
                <div className="mt-1.5 grid grid-cols-2 gap-0.5">
                  {PASSWORD_RULES.map((rule) => {
                    const passed = rule.test(newPassword);
                    return (
                      <div
                        key={rule.label}
                        className={`text-[10px] font-mono ${
                          passed ? "text-black" : "text-neutral-400"
                        }`}
                      >
                        {passed ? "[✓]" : "[ ]"} {rule.label}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-medium text-neutral-700 mb-1">
                Confirm New Password
              </label>
              <PasswordInput
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
                placeholder="Repeat new password"
                className="w-full px-2.5 py-1.5 text-xs bg-white text-black border border-neutral-300 rounded-md focus:outline-none focus:ring-1 focus:ring-black"
                required
              />
            </div>

            {message && (
              <div className="text-[11px] text-black bg-neutral-50 border border-neutral-300 px-2.5 py-2 rounded-md">
                {message}
              </div>
            )}

            {error && (
              <div className="text-[11px] text-black bg-neutral-100 border border-black px-2.5 py-2 rounded-md">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={changing}
              className="w-full py-2 bg-black text-white text-xs font-medium rounded-md hover:bg-neutral-800 disabled:opacity-50 cursor-pointer"
            >
              {changing ? "Updating..." : "Update Password"}
            </button>
          </form>
        </div>

        {/* Logout */}
        <div className="bg-neutral-50 border border-neutral-300 rounded-md p-3">
          <h3 className="text-xs font-semibold text-black mb-2">Session</h3>
          <p className="text-[11px] text-neutral-500 mb-2">
            Sign out of your AutFill account on this device
          </p>
          <button
            type="button"
            onClick={onLogout}
            className="w-full py-2 bg-black text-white text-xs font-medium rounded-md hover:bg-neutral-800 cursor-pointer"
          >
            Logout
          </button>
        </div>
      </div>
    </div>
  );
}
