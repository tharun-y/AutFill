import { useState } from "react";
import { PasswordInput } from "../../shared/components/PasswordInput.jsx";

export function LoginForm({
  onLogin,
  onSwitchToRegister,
  onForgotPassword,
  onRequiresVerification,
  notice = "",
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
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
    if (!password) {
      setError("Please enter your password.");
      return;
    }

    setLoading(true);
    try {
      await onLogin(trimmedEmail, password);
    } catch (err) {
      if (err?.requiresVerification && onRequiresVerification) {
        onRequiresVerification(err.email || trimmedEmail, password);
        return;
      }
      setError(err.message || "Sign in failed. Please try again.");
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

      <div className="mb-5">
        <h2 className="text-sm font-semibold text-black">Sign in</h2>
        <p className="text-xs text-neutral-500 mt-0.5">Access your encrypted autofill profile</p>
      </div>

      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <div>
          <label htmlFor="login-email" className="block text-xs font-medium text-neutral-800 mb-1.5">
            Email address
          </label>
          <input
            id="login-email"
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
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor="login-password" className="block text-xs font-medium text-neutral-800">
              Password
            </label>
            {onForgotPassword && (
              <button
                type="button"
                onClick={() => onForgotPassword(email.trim())}
                className="text-[11px] font-medium text-neutral-600 hover:text-black hover:underline cursor-pointer"
              >
                Forgot password?
              </button>
            )}
          </div>
          <PasswordInput
            id="login-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Enter your password"
            autoComplete="current-password"
            required
          />
        </div>

        {notice && !error && (
          <div className="text-xs text-black bg-neutral-50 border border-neutral-300 px-3 py-2 rounded-md">
            {notice}
          </div>
        )}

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
          {loading ? "Signing in..." : "Sign In"}
        </button>
      </form>

      <div className="mt-5 pt-4 border-t border-neutral-200 text-center">
        <p className="text-xs text-neutral-500">
          No account yet?{" "}
          <button
            type="button"
            onClick={onSwitchToRegister}
            className="text-black font-semibold hover:underline cursor-pointer"
          >
            Create account
          </button>
        </p>
      </div>
    </div>
  );
}
