import { useState } from "react";

export function ForgotPasswordForm({
  initialEmail = "",
  onForgotPassword,
  onOpenResetWithToken,
  onBackToLogin,
}) {
  const [email, setEmail] = useState(initialEmail);
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setMessage("");

    const trimmed = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError("Please enter a valid email address.");
      return;
    }

    setLoading(true);
    try {
      const res = await onForgotPassword(trimmed);
      setSent(true);
      setMessage(
        res?.message ||
          "If an account with that email exists, a password reset link has been sent."
      );
    } catch (err) {
      setError(err.message || "Unable to send password reset email.");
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
          <p className="text-[11px] text-neutral-500 mt-1">Account Recovery</p>
        </div>
      </div>

      <div className="mb-4">
        <h2 className="text-sm font-semibold text-black">Forgot your password?</h2>
        <p className="text-xs text-neutral-500 mt-0.5">
          Enter your registered email and we&apos;ll send a single-use password reset link.
        </p>
        <div className="mt-3 text-xs text-neutral-700 bg-blue-50 border border-blue-200 px-3 py-2 rounded-md">
          ⚠️ Important: Open the reset link on <strong>this PC/laptop</strong> to reset your password.
        </div>
      </div>

      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <div>
          <label htmlFor="forgot-email" className="block text-xs font-medium text-neutral-800 mb-1.5">
            Email address
          </label>
          <input
            id="forgot-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full px-3 py-2 text-sm bg-white text-black border border-neutral-300 rounded-md focus:outline-none focus:ring-1 focus:ring-black focus:border-black"
            placeholder="you@example.com"
            autoComplete="email"
            autoFocus
            required
          />
        </div>

        {sent && message && (
          <div className="text-xs text-black bg-neutral-50 border border-neutral-300 px-3 py-2.5 rounded-md space-y-1">
            <p className="font-medium">{message}</p>
            <p className="text-neutral-600">
              Open the link in your email (valid for 15 minutes) to choose a new password.
            </p>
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
          {loading ? "Sending link..." : sent ? "Send Reset Link Again" : "Send Reset Link"}
        </button>
      </form>

      <div className="mt-5 pt-4 border-t border-neutral-200 flex items-center justify-between text-xs">
        <button
          type="button"
          onClick={onOpenResetWithToken}
          className="text-black font-medium hover:underline cursor-pointer"
        >
          Enter reset token
        </button>
        <button
          type="button"
          onClick={onBackToLogin}
          className="text-neutral-600 hover:text-black hover:underline cursor-pointer"
        >
          Back to Sign in
        </button>
      </div>
    </div>
  );
}
