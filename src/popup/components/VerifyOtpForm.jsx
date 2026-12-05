import { useState, useEffect } from "react";

export function VerifyOtpForm({
  email,
  initialCooldown = 60,
  onVerify,
  onResend,
  onBackToLogin,
}) {
  const [targetEmail, setTargetEmail] = useState(email || "");
  const [otp, setOtp] = useState("");
  const [cooldown, setCooldown] = useState(initialCooldown);
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState(
    email ? `A 6-digit verification code was sent to ${email}.` : ""
  );

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const timer = setInterval(() => {
      setCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");

    const trimmedEmail = targetEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError("Please enter a valid email address.");
      return;
    }

    const cleanOtp = otp.replace(/\D/g, "").slice(0, 6);
    if (cleanOtp.length !== 6) {
      setError("Please enter the 6-digit verification code.");
      return;
    }

    setLoading(true);
    try {
      await onVerify(trimmedEmail, cleanOtp);
    } catch (err) {
      setError(err.message || "Verification failed. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleResend() {
    setError("");
    setInfo("");

    const trimmedEmail = targetEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError("Please enter a valid email address first.");
      return;
    }

    setResending(true);
    try {
      const res = await onResend(trimmedEmail);
      const nextCooldown = res?.data?.resendCooldownSeconds || 60;
      setCooldown(nextCooldown);
      setOtp("");
      setInfo(res?.message || `A new 6-digit code has been sent to ${trimmedEmail}.`);
    } catch (err) {
      setError(err.message || "Could not resend verification code.");
    } finally {
      setResending(false);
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
          <p className="text-[11px] text-neutral-500 mt-1">Email Verification</p>
        </div>
      </div>

      <div className="mb-4">
        <h2 className="text-sm font-semibold text-black">Verify your email</h2>
        <p className="text-xs text-neutral-500 mt-0.5">
          Enter the 6-digit code sent to your inbox (expires in 10 minutes).
        </p>
        <div className="mt-2 text-xs text-amber-700 bg-amber-50 border border-amber-200 px-3 py-2 rounded-md">
          ⚠️ <strong>Note:</strong> Popup closes when switching tabs. If you need to check your email, use Dashboard instead:
          <button
            type="button"
            onClick={() => window.open(chrome.runtime.getURL('dashboard.html'), '_blank')}
            className="block mt-1.5 text-amber-700 underline hover:text-amber-900 font-medium"
          >
            Open Dashboard
          </button>
        </div>
      </div>

      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <div>
          <label htmlFor="verify-email" className="block text-xs font-medium text-neutral-800 mb-1.5">
            Email address
          </label>
          <input
            id="verify-email"
            type="email"
            value={targetEmail}
            onChange={(e) => setTargetEmail(e.target.value)}
            className="w-full px-3 py-2 text-sm bg-neutral-50 text-black border border-neutral-300 rounded-md focus:outline-none focus:ring-1 focus:ring-black focus:border-black"
            placeholder="you@example.com"
            required
          />
        </div>

        <div>
          <label htmlFor="verify-otp" className="block text-xs font-medium text-neutral-800 mb-1.5">
            6-digit OTP
          </label>
          <input
            id="verify-otp"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={otp}
            onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
            className="w-full px-3 py-2.5 text-center font-mono text-lg tracking-[0.4em] bg-white text-black border border-neutral-300 rounded-md focus:outline-none focus:ring-1 focus:ring-black focus:border-black"
            placeholder="000000"
            autoFocus
            required
          />
        </div>

        {info && (
          <div className="text-xs text-neutral-700 bg-neutral-50 border border-neutral-300 px-3 py-2 rounded-md">
            {info}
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
          {loading ? "Verifying..." : "Verify Email"}
        </button>
      </form>

      <div className="mt-4 flex items-center justify-between text-xs">
        <button
          type="button"
          onClick={handleResend}
          disabled={resending || cooldown > 0}
          className="text-black font-medium hover:underline disabled:text-neutral-400 disabled:no-underline disabled:cursor-not-allowed cursor-pointer"
        >
          {resending
            ? "Sending..."
            : cooldown > 0
            ? `Resend OTP in ${cooldown}s`
            : "Resend OTP"}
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
