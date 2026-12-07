import { useAuth } from "./shared/hooks/useAuth.js";
import { AuthFlow } from "./popup/components/AuthFlow.jsx";
import { PopupMain } from "./popup/components/PopupMain.jsx";
import "./index.css";

function App() {
  const {
    user,
    accessToken,
    sessionPassword,
    loginPassword,
    clearPendingUpgradeSecret,
    loading,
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

  function openDashboard(page) {
    const query = page ? `?page=${page}` : "";
    if (typeof chrome !== "undefined" && chrome.tabs && chrome.runtime?.getURL) {
      chrome.tabs.create({ url: chrome.runtime.getURL(`dashboard.html${query}`) });
      return;
    }
    window.open(`/dashboard.html${query}`, "_blank", "noopener,noreferrer");
  }

  if (loading) {
    return (
      <div className="w-[380px] h-32 flex items-center justify-center bg-white text-black">
        <div className="text-xs text-neutral-500">Loading AutFill...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="w-[380px] bg-white text-black">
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
    );
  }

  return (
    <PopupMain
      key={user.email}
      user={user}
      accessToken={accessToken}
      sessionPassword={sessionPassword}
      loginPassword={loginPassword}
      onClearPendingUpgrade={clearPendingUpgradeSecret}
      onLogout={logout}
      onOpenDashboard={openDashboard}
      onChangePassword={changePassword}
    />
  );
}

export default App;
