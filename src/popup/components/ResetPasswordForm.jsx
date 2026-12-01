import { useState, useEffect } from "react";
import { PasswordInput } from "../../shared/components/PasswordInput.jsx";
import { PASSWORD_RULES } from "../../shared/constants/passwordRules.js";

export function ResetPasswordForm({
  initialToken = "",
  onValidateToken,
  onResetPassword,
  onResetComplete,
  onBackToLogin,
}) {
  const [token, setToken] = useState(initialToken);
  const [tokenChecked, setTokenChecked] = useState(!initialToken);
  const [tokenValid, setTokenValid] = useState(!initialToken);
  const [maskedEmail, setMaskedEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [validating, setValidating] = useState(!!initialToken);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!initialToken || !onValidateToken) return undefined;
    let cancelled = false;
    async function check() {
      setValidating(true);
      setError("");
      try {
        const res = await onValidateToken(initialToken);
        if (!cancelled) {
          setTokenValid(true);
          setMaskedEmail(res?.email || "");
        }
      } catch (err) {
        if (!cancelled) {
          setTokenValid(false);
          setError(err.message || "Invalid or expired password reset link.");
        }
      } finally {
        if (!cancelled) {
          setValidating(false);
          setTokenChecked(true);
        }
      }
    }
    check();
    return () => {
      cancelled = true;
    };
  }, [initialToken, onValidateToken]);

  async function handleCheckManualToken() {
    setError("");
    const trimmed = token.trim();
    if (trimmed.length < 32) {
      setError("Please paste the full reset token from your email link.");
      return;
    }
    if (!onValidateToken) {
      setTokenValid(true);
      return;
    }
    setValidating(true);
    try {
      const res = await onValidateToken(trimmed);
      setTokenValid(true);
      setMaskedEmail(res?.email || "");
    } catch (err) {
      setTokenValid(false);
      setError(err.message || "Invalid or expired reset token.");
    } finally {
      setValidating(false);
      setTokenChecked(true);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");

    const trimmedToken = token.trim();
    if (trimmedToken.length < 32) {
      setError("Please enter a valid reset token from your password reset link.");
      return;
    }

    const failedRule = PASSWORD_RULES.find((r) => !r.test(password));
    if (failedRule) {
      setError(`Password requirement not met: ${failedRule.label}.`);
      return;
    }

    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }

    setLoading(true);
    try {
      const res = await onResetPassword(trimmedToken, password);
      onResetComplete?.(
        res?.message || "Password updated. Sign in with your new password."
      );
    } catch (err) {
      setError(err.message || "Unable to reset password.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="w-full max-w-[380px] bg-white text-black p-6">
      <div className="flex items-center gap-3 pb-5 mb-5 border-b border-neutral-200">
        <div className="w-9 h-9 rounded-md bg-black text-white flex items-center justify-center font-bold text-base tracking-tight">
          A
        </div>
        <div>
          <h1 className="text-base font-bold tracking-tight text-black leading-none">AutFill</h1>
          <p className="text-[11px] text-neutral-500 mt-1">Set New Password</p>
        </div>
      </div>

      {validating && (
        <div className="py-6 text-center text-xs text-neutral-500">
          Validating reset token...
        </div>
      )}

      {!validating && initialToken && tokenChecked && !tokenValid && (
        <div className="space-y-4">
          <div className="text-xs text-black bg-neutral-100 border border-black px-3 py-2.5 rounded-md">
            {error || "This password reset link is invalid or has expired."}
          </div>
          <button
            type="button"
            onClick={onBackToLogin}
            className="w-full py-2.5 bg-black text-white text-sm font-medium rounded-md hover:bg-neutral-800 cursor-pointer"
          >
            Back to Sign in
          </button>
        </div>
      )}

      {!validating && (!initialToken || tokenValid) && (
        <>
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-black">Reset password</h2>
            <p className="text-xs text-neutral-500 mt-0.5">
              {maskedEmail
                ? `Choose a new password for ${maskedEmail}.`
                : "Paste the token from your reset link and set a new password."}
            </p>
          </div>

          <form onSubmit={handleSubmit} noValidate className="space-y-3.5">
            {!initialToken && (
              <div>
                <label htmlFor="reset-token" className="block text-xs font-medium text-neutral-800 mb-1.5">
                  Reset Token
                </label>
                <div className="flex gap-1.5">
                  <input
                    id="reset-token"
                    type="text"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    className="flex-1 px-3 py-2 text-xs font-mono bg-white text-black border border-neutral-300 rounded-md focus:outline-none focus:ring-1 focus:ring-black focus:border-black"
                    placeholder="Paste reset token"
                    required
                  />
                  <button
                    type="button"
                    onClick={handleCheckManualToken}
                    className="px-2.5 py-2 text-xs font-medium border border-neutral-300 rounded-md hover:bg-neutral-100 cursor-pointer shrink-0"
                  >
                    Verify
                  </button>
                </div>
              </div>
            )}

            <div>
              <label htmlFor="reset-password" className="block text-xs font-medium text-neutral-800 mb-1.5">
                New Password
              </label>
              <PasswordInput
                id="reset-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Create a strong password"
                autoComplete="new-password"
                required
              />
              {password.length > 0 && (
                <div className="mt-2 grid grid-cols-2 gap-1">
                  {PASSWORD_RULES.map((rule) => {
                    const passed = rule.test(password);
                    return (
                      <div
                        key={rule.label}
                        className={`flex items-center gap-1.5 text-[11px] ${
                          passed ? "text-black font-medium" : "text-neutral-400"
                        }`}
                      >
                        <span className="font-mono">{passed ? "[x]" : "[ ]"}</span>
                        <span>{rule.label}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div>
              <label htmlFor="reset-confirm" className="block text-xs font-medium text-neutral-800 mb-1.5">
                Confirm New Password
              </label>
              <PasswordInput
                id="reset-confirm"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="Repeat your new password"
                autoComplete="new-password"
                required
              />
            </div>

            {error && (
              <div className="text-xs text-black bg-neutral-100 border border-black px-3 py-2 rounded-md">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 bg-black text-white text-sm font-medium rounded-md hover:bg-neutral-800 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {loading ? "Resetting..." : "Reset Password"}
            </button>
          </form>

          <div className="mt-5 pt-4 border-t border-neutral-200 text-center">
            <button
              type="button"
              onClick={onBackToLogin}
              className="text-xs text-neutral-600 hover:text-black hover:underline cursor-pointer"
            >
              Back to Sign in
            </button>
          </div>
        </>
      )}
    </div>
  );
}
