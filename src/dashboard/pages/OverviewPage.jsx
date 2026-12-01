export function OverviewPage({ user, profile, completion, syncStatus, lastSyncedAt, onNavigate }) {
  return (
    <div className="p-8 max-w-4xl">
      <div className="mb-8 pb-5 border-b border-neutral-200">
        <h1 className="text-2xl font-bold tracking-tight text-black">Overview</h1>
        <p className="text-sm text-neutral-500 mt-1">{user?.email}</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
        <div className="bg-white rounded-md border border-neutral-200 p-5">
          <div className="text-xs font-medium uppercase tracking-wider text-neutral-500 mb-2">
            Profile Completion
          </div>
          <div className="text-3xl font-bold text-black">{completion}%</div>
          <div className="mt-3 h-1.5 bg-neutral-200 rounded-full overflow-hidden">
            <div className="h-1.5 bg-black transition-all" style={{ width: `${completion}%` }} />
          </div>
        </div>

        <div className="bg-white rounded-md border border-neutral-200 p-5">
          <div className="text-xs font-medium uppercase tracking-wider text-neutral-500 mb-2">
            Profile Name
          </div>
          <div className="text-lg font-semibold text-black">
            {profile?.basic?.firstName
              ? `${profile.basic.firstName} ${profile.basic.lastName}`
              : "Not set"}
          </div>
          <div className="text-xs text-neutral-500 mt-2">
            {profile?.contact?.primaryEmail || "No primary email"}
          </div>
        </div>

        <div className="bg-white rounded-md border border-neutral-200 p-5">
          <div className="text-xs font-medium uppercase tracking-wider text-neutral-500 mb-2">
            Vault Protection
          </div>
          <div className="text-lg font-semibold text-black">
            {syncStatus === "synced" ? "Encrypted & Backed Up" : "Encrypted Locally"}
          </div>
          <div className="text-xs text-neutral-500 mt-2">
            {lastSyncedAt
              ? `Updated ${new Date(lastSyncedAt).toLocaleDateString()}`
              : profile?.lastModified
              ? `Updated ${new Date(profile.lastModified).toLocaleDateString()}`
              : "Ready to set up"}
          </div>
        </div>
      </div>

      <div className="bg-neutral-50 rounded-md p-6 border border-neutral-200 flex items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-black">Personal Profile</h2>
          <p className="text-xs text-neutral-600 mt-1">
            Add or update your personal, educational, and professional information once to autofill any form.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate("profile")}
          className="bg-black text-white text-xs font-medium px-4 py-2.5 rounded-md hover:bg-neutral-800 transition-colors shrink-0 cursor-pointer"
        >
          Manage Profile
        </button>
      </div>
    </div>
  );
}
