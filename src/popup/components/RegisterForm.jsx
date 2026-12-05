import { useState } from "react";
import { PasswordInput } from "../../shared/components/PasswordInput.jsx";
import { PASSWORD_RULES } from "../../shared/constants/passwordRules.js";

export function RegisterForm({ onRegister, onVerificationRequired, onSwitchToLogin }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");

    const trimmedEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError("Please enter a valid email address.");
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
      const result = await onRegister(trimmedEmail, password);
      if (result?.requiresVerification && onVerificationRequired) {
        onVerificationRequired(
          result.email || trimmedEmail,
          password,
          result.resendCooldownSeconds || 60
        );
      }
    } catch (err) {
      if (err?.requiresVerification && onVerificationRequired) {
        onVerificationRequired(err.email || trimmedEmail, password, 0);
        return;
      }
      setError(err.message || "Registration failed. Please try again.");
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
          <p className="text-[11px] text-neutral-500 mt-1">One Profile. Every Form.</p>
        </div>
      </div>

      <div className="mb-4">
        <h2 className="text-sm font-semibold text-black">Create account</h2>
        <p className="text-xs text-neutral-500 mt-0.5">Your password also protects your local encrypted vault</p>
        <div className="mt-2 text-xs text-blue-700 bg-blue-50 border border-blue-200 px-3 py-2 rounded-md">
          💡 <strong>Tip:</strong> Use Dashboard for easier registration (won't close when switching tabs)
          <button
            type="button"
            onClick={() => window.open(chrome.runtime.getURL('dashboard.html'), '_blank')}
            className="block mt-1.5 text-blue-700 underline hover:text-blue-900 font-medium"
          >
            Open Dashboard to Register
          </button>
        </div>
      </div>

      <form onSubmit={handleSubmit} noValidate className="space-y-3.5">
        <div>
          <label htmlFor="reg-email" className="block text-xs font-medium text-neutral-800 mb-1.5">
            Email address
          </label>
          <input
            id="reg-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full px-3 py-2 text-sm bg-white text-black border border-neutral-300 rounded-md focus:outline-none focus:ring-1 focus:ring-black focus:border-black"
            placeholder="you@example.com"
            required
            autoComplete="email"
          />
        </div>

        <div>
          <label htmlFor="reg-password" className="block text-xs font-medium text-neutral-800 mb-1.5">
            Password
          </label>
          <PasswordInput
            id="reg-password"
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
          <label htmlFor="reg-confirm" className="block text-xs font-medium text-neutral-800 mb-1.5">
            Confirm Password
          </label>
          <PasswordInput
            id="reg-confirm"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder="Repeat your password"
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
          {loading ? "Creating account..." : "Create Account"}
        </button>
      </form>

      <div className="mt-5 pt-4 border-t border-neutral-200 text-center">
        <p className="text-xs text-neutral-500">
          Already have an account?{" "}
          <button
            type="button"
            onClick={onSwitchToLogin}
            className="text-black font-semibold hover:underline cursor-pointer"
          >
            Sign in
          </button>
        </p>
      </div>
    </div>
  );
}
