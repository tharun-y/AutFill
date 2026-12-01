import { useState } from "react";
import { LoginForm } from "./LoginForm.jsx";
import { RegisterForm } from "./RegisterForm.jsx";
import { VerifyOtpForm } from "./VerifyOtpForm.jsx";
import { ForgotPasswordForm } from "./ForgotPasswordForm.jsx";
import { ResetPasswordForm } from "./ResetPasswordForm.jsx";

function getResetTokenFromUrl() {
  if (typeof window === "undefined") return "";
  const params = new URLSearchParams(window.location.search);
  return (params.get("resetToken") || params.get("token") || "").trim();
}

export function AuthFlow({
  login,
  register,
  verifyEmail,
  resendOtp,
  forgotPassword,
  validateResetToken,
  resetPassword,
}) {
  const initialToken = getResetTokenFromUrl();
  const [view, setView] = useState(initialToken ? "reset-password" : "login");
  const [pendingEmail, setPendingEmail] = useState("");
  const [pendingPassword, setPendingPassword] = useState("");
  const [cooldownSeconds, setCooldownSeconds] = useState(60);
  const [loginNotice, setLoginNotice] = useState("");

  function openVerifyOtp(email, password = "", cooldown = 60) {
    setPendingEmail(email);
    setPendingPassword(password);
    setCooldownSeconds(cooldown);
    setLoginNotice("");
    setView("verify-otp");
  }

  if (view === "register") {
    return (
      <RegisterForm
        onRegister={register}
        onVerificationRequired={(email, password, cooldown) =>
          openVerifyOtp(email, password, cooldown)
        }
        onSwitchToLogin={() => {
          setLoginNotice("");
          setView("login");
        }}
      />
    );
  }

  if (view === "verify-otp") {
    return (
      <VerifyOtpForm
        email={pendingEmail}
        initialCooldown={cooldownSeconds}
        onVerify={(email, otp) => verifyEmail(email, otp, pendingPassword)}
        onResend={resendOtp}
        onBackToLogin={() => setView("login")}
      />
    );
  }

  if (view === "forgot-password") {
    return (
      <ForgotPasswordForm
        initialEmail={pendingEmail}
        onForgotPassword={forgotPassword}
        onOpenResetWithToken={() => setView("reset-password")}
        onBackToLogin={() => setView("login")}
      />
    );
  }

  if (view === "reset-password") {
    return (
      <ResetPasswordForm
        initialToken={initialToken}
        onValidateToken={validateResetToken}
        onResetPassword={resetPassword}
        onResetComplete={(msg) => {
          setLoginNotice(msg);
          setView("login");
        }}
        onBackToLogin={() => setView("login")}
      />
    );
  }

  return (
    <LoginForm
      notice={loginNotice}
      onLogin={login}
      onRequiresVerification={(email, password) => openVerifyOtp(email, password, 0)}
      onForgotPassword={(email) => {
        setPendingEmail(email || "");
        setLoginNotice("");
        setView("forgot-password");
      }}
      onSwitchToRegister={() => {
        setLoginNotice("");
        setView("register");
      }}
    />
  );
}
