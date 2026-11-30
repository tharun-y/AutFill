import { useState } from "react";
import { useAuth } from "./shared/hooks/useAuth.js";
import { LoginForm } from "./popup/components/LoginForm.jsx";
import { RegisterForm } from "./popup/components/RegisterForm.jsx";
import { PopupMain } from "./popup/components/PopupMain.jsx";
import "./index.css";

function App() {
  const { user, accessToken, loading, login, register, logout } = useAuth();
  const [authView, setAuthView] = useState("login"); // "login" | "register"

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
    return authView === "login" ? (
      <LoginForm
        onLogin={login}
        onSwitchToRegister={() => setAuthView("register")}
      />
    ) : (
      <RegisterForm
        onRegister={register}
        onSwitchToLogin={() => setAuthView("login")}
      />
    );
  }

  return (
    <PopupMain
      user={user}
      accessToken={accessToken}
      onLogout={logout}
      onOpenDashboard={openDashboard}
    />
  );
}

export default App;
