export function SettingsPage({ user, onLogout }) {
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
