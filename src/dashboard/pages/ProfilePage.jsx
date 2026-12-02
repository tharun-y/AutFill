import { useState } from "react";
import { createEmptyEducation } from "../../shared/schemas/profile.schema.js";
import { PasswordInput } from "../../shared/components/PasswordInput.jsx";
import {
  INDIAN_COLLEGES,
  DEGREE_OPTIONS,
  BRANCH_OPTIONS,
  SPECIALIZATION_OPTIONS,
  SCHOOL_BOARDS,
  STREAM_12TH_OPTIONS,
  YEAR_OPTIONS,
  INDIAN_STATES,
  COUNTRY_OPTIONS,
  NATIONALITY_OPTIONS,
  JOB_TITLE_OPTIONS,
  EXPERIENCE_OPTIONS,
} from "../../shared/constants/educationOptions.js";

const SECTION_LABELS = {
  basic: "Basic Information",
  contact: "Contact Information",
  address: "Address",
  education: "Education",
  professional: "Professional",
  family: "Family",
  online: "Online Presence",
};

function InputField({ label, value, onChange, type = "text", placeholder = "" }) {
  return (
    <div>
      <label className="block text-xs font-medium text-neutral-700 mb-1.5">{label}</label>
      <input
        type={type}
        value={value || ""}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full px-3 py-2 text-sm bg-white text-black border border-neutral-300 rounded-md focus:outline-none focus:ring-1 focus:ring-black focus:border-black"
      />
    </div>
  );
}

function SelectField({ label, value, onChange, options }) {
  return (
    <div>
      <label className="block text-xs font-medium text-neutral-700 mb-1.5">{label}</label>
      <select
        value={value || ""}
        onChange={(e) => onChange(e.target.value)}
        className="w-full px-3 py-2 text-sm bg-white text-black border border-neutral-300 rounded-md focus:outline-none focus:ring-1 focus:ring-black focus:border-black"
      >
        <option value="">Select...</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

const OTHER_SENTINEL = "__other__";

function SelectOrManualField({ label, value, onChange, options, placeholder = "Enter manually..." }) {
  const current = value || "";
  const isKnownOption = current !== "" && options.includes(current);
  const [manualMode, setManualMode] = useState(current !== "" && !isKnownOption);

  const showManual = manualMode || (current !== "" && !isKnownOption);
  const selectValue = showManual ? OTHER_SENTINEL : current;

  function handleSelectChange(val) {
    if (val === OTHER_SENTINEL) {
      setManualMode(true);
      if (isKnownOption) onChange("");
    } else {
      setManualMode(false);
      onChange(val);
    }
  }

  return (
    <div>
      <label className="block text-xs font-medium text-neutral-700 mb-1.5">{label}</label>
      <select
        value={selectValue}
        onChange={(e) => handleSelectChange(e.target.value)}
        className="w-full px-3 py-2 text-sm bg-white text-black border border-neutral-300 rounded-md focus:outline-none focus:ring-1 focus:ring-black focus:border-black"
      >
        <option value="">Select...</option>
        {options.map((opt) => (
          <option key={opt} value={opt}>
            {opt}
          </option>
        ))}
        <option value={OTHER_SENTINEL}>Other (Enter manually)</option>
      </select>
      {showManual && (
        <input
          type="text"
          value={current}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="mt-2 w-full px-3 py-2 text-sm bg-white text-black border border-neutral-300 rounded-md focus:outline-none focus:ring-1 focus:ring-black focus:border-black"
        />
      )}
    </div>
  );
}

function applyGradeConversion(obj, field, value) {
  const next = { ...obj, [field]: value };
  if (field === "cgpa") {
    const trimmed = value.trim();
    if (trimmed === "") {
      next.percentage = "";
    } else {
      const num = parseFloat(trimmed);
      if (!Number.isNaN(num) && num >= 0 && num <= 10) {
        next.percentage = String(Number((num * 10).toFixed(2)));
      }
    }
  } else if (field === "percentage") {
    const trimmed = value.trim();
    if (trimmed === "") {
      next.cgpa = "";
    } else {
      const num = parseFloat(trimmed);
      if (!Number.isNaN(num) && num >= 0 && num <= 100) {
        next.cgpa = String(Number((num / 10).toFixed(2)));
      }
    }
  }
  return next;
}

const ADDRESS_PART_FIELDS = new Set([
  "houseNo",
  "street",
  "landmark",
  "city",
  "district",
  "state",
  "country",
  "postalCode",
]);

export function ProfilePage({
  profile,
  setProfile,
  unlockProfile,
  saveProfileData,
  encryptionPassword,
  setEncryptionPassword,
  sessionPassword = null,
  unlocked,
  setUnlocked,
  unlockNotice = "",
  onClearNotice,
  onSessionUnlock,
  onResetVaultAndStartFresh,
}) {
  const [activeSection, setActiveSection] = useState("basic");
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [pwError, setPwError] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);

  function updateField(section, field, value) {
    setProfile((prev) => {
      if (section === "basic" && (field === "firstName" || field === "middleName" || field === "lastName")) {
        const nextBasic = { ...(prev.basic || {}), [field]: value };
        nextBasic.fullName = [nextBasic.firstName, nextBasic.middleName, nextBasic.lastName]
          .map((s) => (s || "").trim())
          .filter(Boolean)
          .join(" ");
        return { ...prev, basic: nextBasic };
      }

      if (section === "address" && ADDRESS_PART_FIELDS.has(field)) {
        const nextAddr = { ...(prev.address || {}), [field]: value };
        const line1 = [nextAddr.houseNo, nextAddr.street]
          .map((s) => (s || "").trim())
          .filter(Boolean)
          .join(", ");
        nextAddr.addressLine1 = line1;
        nextAddr.addressLine2 = nextAddr.landmark || "";
        nextAddr.fullAddress = [
          nextAddr.houseNo,
          nextAddr.street,
          nextAddr.landmark,
          nextAddr.city,
          nextAddr.district,
          nextAddr.state,
          nextAddr.postalCode,
          nextAddr.country,
        ]
          .map((s) => (s || "").trim())
          .filter(Boolean)
          .join(", ");
        return { ...prev, address: nextAddr };
      }

      if ((section === "school10th" || section === "school12th") && (field === "cgpa" || field === "percentage")) {
        return {
          ...prev,
          [section]: applyGradeConversion(prev[section] || {}, field, value),
        };
      }

      return {
        ...prev,
        [section]: {
          ...prev[section],
          [field]: value,
        },
      };
    });
  }

  function updateEdu(index, field, value) {
    setProfile((prev) => {
      const education = [...(prev.education || [])];
      const current = education[index] || {};
      education[index] =
        field === "cgpa" || field === "percentage"
          ? applyGradeConversion(current, field, value)
          : { ...current, [field]: value };
      return { ...prev, education };
    });
  }

  function addEducation() {
    setProfile((prev) => ({
      ...prev,
      education: [...(prev.education || []), createEmptyEducation()],
    }));
  }

  function removeEducation(index) {
    setProfile((prev) => ({
      ...prev,
      education: prev.education.filter((_, i) => i !== index),
    }));
  }

  async function handleUnlock(e) {
    e.preventDefault();
    setPwError("");
    if (passwordInput.length < 8) {
      setPwError("Password must be at least 8 characters.");
      return;
    }
    try {
      const loaded = unlockProfile ? await unlockProfile(passwordInput) : null;
      let activePassword = passwordInput;

      // If user unlocked an older vault with a previous password while logged in with a new password,
      // re-encrypt it with their current login password so future logins auto-unlock seamlessly.
      if (loaded && sessionPassword && passwordInput !== sessionPassword && saveProfileData) {
        try {
          await saveProfileData(loaded, sessionPassword);
          activePassword = sessionPassword;
          setSaveMsg("Profile re-encrypted with your current login password.");
          setTimeout(() => setSaveMsg(""), 4000);
        } catch {
          // Keep unlocked with previous password if re-encryption fails
        }
      }

      if (onSessionUnlock) {
        await onSessionUnlock(activePassword);
      }
      onClearNotice?.();
      setEncryptionPassword(activePassword);
      setUnlocked(true);
      setPasswordInput("");
    } catch {
      setPwError("Wrong password or corrupt data.");
    }
  }

  async function handleResetVault() {
    if (!onResetVaultAndStartFresh) return;
    setResetting(true);
    setPwError("");
    try {
      await onResetVaultAndStartFresh();
      setConfirmReset(false);
      setPasswordInput("");
    } catch (err) {
      setPwError(err.message || "Unable to reset vault.");
    } finally {
      setResetting(false);
    }
  }

  async function handleSave() {
    if (!encryptionPassword) {
      setSaveMsg("Session expired. Please unlock your profile or log in again.");
      return;
    }
    setSaving(true);
    setSaveMsg("");
    try {
      const saved = await saveProfileData(profile, encryptionPassword);
      console.log(`[ProfilePage] Profile save complete synced=${saved?._synced !== false}`);
      setSaveMsg(
        saved?._synced === false
          ? "Saved locally (cloud sync pending)."
          : "Profile saved and synced."
      );
    } catch (err) {
      console.error("[ProfilePage] Save error:", err?.message || err);
      setSaveMsg("Failed to save profile.");
    } finally {
      setSaving(false);
      setTimeout(() => setSaveMsg(""), 3000);
    }
  }

  if (!unlocked) {
    return (
      <div className="p-8 max-w-md">
        <h1 className="text-2xl font-bold tracking-tight text-black mb-2">Profile Vault</h1>
        <p className="text-neutral-600 mb-6 text-sm">
          Your profile is encrypted locally with AES-256-GCM. Enter your encryption password to unlock or create your profile.
        </p>
        {unlockNotice && (
          <div className="mb-4 text-xs text-black bg-neutral-50 border border-neutral-300 px-3 py-2.5 rounded-md">
            {unlockNotice}
          </div>
        )}
        <form onSubmit={handleUnlock} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1.5">
              Encryption Password
            </label>
            <PasswordInput
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
              placeholder="Enter your encryption password"
              autoFocus
            />
          </div>
          {pwError && (
            <div className="text-xs text-black bg-neutral-100 border border-black px-3 py-2 rounded-md">
              {pwError}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              className="bg-black text-white text-sm font-medium px-6 py-2.5 rounded-md hover:bg-neutral-800 transition-colors cursor-pointer"
            >
              Unlock Profile
            </button>
            {(unlockNotice || pwError) && onResetVaultAndStartFresh && !confirmReset && (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="border border-black bg-white text-black text-sm font-medium px-4 py-2.5 rounded-md hover:bg-neutral-100 transition-colors cursor-pointer"
              >
                Create Fresh Profile
              </button>
            )}
          </div>
        </form>

        {confirmReset && onResetVaultAndStartFresh && (
          <div className="mt-5 p-4 border border-black bg-neutral-50 rounded-md space-y-2.5">
            <p className="text-xs text-black font-medium">
              Start a new profile protected with your current password? Your unreadable previous profile will be replaced.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={resetting}
                onClick={handleResetVault}
                className="bg-black text-white text-xs font-medium px-3 py-1.5 rounded-md hover:bg-neutral-800 disabled:opacity-50 cursor-pointer"
              >
                {resetting ? "Resetting..." : "Confirm & Continue"}
              </button>
              <button
                type="button"
                disabled={resetting}
                onClick={() => setConfirmReset(false)}
                className="border border-neutral-300 bg-white text-black text-xs font-medium px-3 py-1.5 rounded-md hover:bg-neutral-100 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="p-8 max-w-5xl">
      <div className="flex items-center justify-between mb-6 pb-5 border-b border-neutral-200">
        <h1 className="text-2xl font-bold tracking-tight text-black">Your Profile</h1>
        <div className="flex items-center gap-3">
          {saveMsg && <span className="text-xs font-medium text-black">{saveMsg}</span>}
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="bg-black text-white text-sm font-medium px-5 py-2 rounded-md hover:bg-neutral-800 disabled:opacity-50 transition-colors cursor-pointer"
          >
            {saving ? "Saving..." : "Save Changes"}
          </button>
        </div>
      </div>

      <div className="flex gap-6">
        {/* Section nav */}
        <aside className="w-48 shrink-0">
          <nav className="space-y-1">
            {Object.entries(SECTION_LABELS).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveSection(key)}
                className={`w-full text-left px-3 py-2 rounded-md text-sm transition-colors cursor-pointer ${
                  activeSection === key
                    ? "bg-black text-white font-medium"
                    : "text-neutral-700 hover:bg-neutral-100"
                }`}
              >
                {label}
              </button>
            ))}
          </nav>
        </aside>

        {/* Section content */}
        <div className="flex-1 bg-white rounded-md border border-neutral-200 p-6">
          {activeSection === "basic" && (
            <div className="grid grid-cols-2 gap-4">
              <InputField label="First Name" value={profile.basic?.firstName} onChange={(v) => updateField("basic", "firstName", v)} placeholder="John" />
              <InputField label="Middle Name" value={profile.basic?.middleName} onChange={(v) => updateField("basic", "middleName", v)} placeholder="M." />
              <InputField label="Last Name" value={profile.basic?.lastName} onChange={(v) => updateField("basic", "lastName", v)} placeholder="Doe" />
              <InputField label="Full Name" value={profile.basic?.fullName} onChange={(v) => updateField("basic", "fullName", v)} placeholder="John M. Doe" />
              <InputField label="Date of Birth" type="date" value={profile.basic?.dateOfBirth} onChange={(v) => updateField("basic", "dateOfBirth", v)} />
              <SelectField
                label="Gender"
                value={profile.basic?.gender}
                onChange={(v) => updateField("basic", "gender", v)}
                options={[
                  { value: "male", label: "Male" },
                  { value: "female", label: "Female" },
                  { value: "non-binary", label: "Non-binary" },
                  { value: "prefer-not-to-say", label: "Prefer not to say" },
                ]}
              />
              <SelectOrManualField label="Nationality" value={profile.basic?.nationality} onChange={(v) => updateField("basic", "nationality", v)} options={NATIONALITY_OPTIONS} placeholder="Enter nationality" />
              <SelectField
                label="Marital Status"
                value={profile.basic?.maritalStatus}
                onChange={(v) => updateField("basic", "maritalStatus", v)}
                options={[
                  { value: "single", label: "Single" },
                  { value: "married", label: "Married" },
                  { value: "divorced", label: "Divorced" },
                  { value: "widowed", label: "Widowed" },
                ]}
              />
            </div>
          )}

          {activeSection === "contact" && (
            <div className="grid grid-cols-2 gap-4">
              <InputField label="Primary Email" type="email" value={profile.contact?.primaryEmail} onChange={(v) => updateField("contact", "primaryEmail", v)} placeholder="you@example.com" />
              <InputField label="Secondary Email" type="email" value={profile.contact?.secondaryEmail} onChange={(v) => updateField("contact", "secondaryEmail", v)} placeholder="alt@example.com" />
              <InputField label="Primary Phone" type="tel" value={profile.contact?.primaryPhone} onChange={(v) => updateField("contact", "primaryPhone", v)} placeholder="+91 9876543210" />
              <InputField label="Alternate Phone" type="tel" value={profile.contact?.alternatePhone} onChange={(v) => updateField("contact", "alternatePhone", v)} placeholder="+1 234 567 8901" />
            </div>
          )}

          {activeSection === "address" && (
            <div className="grid grid-cols-2 gap-4">
              <InputField label="House / Flat / Door No." value={profile.address?.houseNo} onChange={(v) => updateField("address", "houseNo", v)} placeholder="12-34, Flat 201" />
              <InputField label="Street / Area / Colony" value={profile.address?.street} onChange={(v) => updateField("address", "street", v)} placeholder="MG Road, Indiranagar" />
              <div className="col-span-2">
                <InputField label="Landmark" value={profile.address?.landmark} onChange={(v) => updateField("address", "landmark", v)} placeholder="Near Metro Station" />
              </div>
              <InputField label="City" value={profile.address?.city} onChange={(v) => updateField("address", "city", v)} placeholder="Bangalore" />
              <SelectOrManualField label="State / Province" value={profile.address?.state} onChange={(v) => updateField("address", "state", v)} options={INDIAN_STATES} placeholder="Enter state / province" />
              <InputField label="District" value={profile.address?.district} onChange={(v) => updateField("address", "district", v)} placeholder="Bengaluru Urban" />
              <SelectOrManualField label="Country" value={profile.address?.country} onChange={(v) => updateField("address", "country", v)} options={COUNTRY_OPTIONS} placeholder="Enter country" />
              <InputField label="Postal Code" value={profile.address?.postalCode} onChange={(v) => updateField("address", "postalCode", v)} placeholder="560001" />
              <div className="col-span-2">
                <label className="block text-xs font-medium text-neutral-700 mb-1.5">
                  Merged Full Address (Auto-generated)
                </label>
                <textarea
                  value={profile.address?.fullAddress || profile.address?.addressLine1 || ""}
                  onChange={(e) => updateField("address", "fullAddress", e.target.value)}
                  placeholder="Auto-merged from House No., Street, Landmark, City, State, PIN, Country"
                  className="w-full px-3 py-2 text-sm bg-neutral-50 text-black border border-neutral-300 rounded-md focus:outline-none focus:ring-1 focus:ring-black focus:border-black h-20 resize-none"
                />
              </div>
              <div className="col-span-2">
                <InputField
                  label="Permanent / Residential Address (if different)"
                  value={profile.address?.permanentAddress}
                  onChange={(v) => updateField("address", "permanentAddress", v)}
                  placeholder="Permanent or residential address"
                />
              </div>
              <InputField
                label="Shipping / Delivery Address"
                value={profile.address?.shippingAddress}
                onChange={(v) => updateField("address", "shippingAddress", v)}
                placeholder="Delivery address"
              />
              <InputField
                label="Billing Address"
                value={profile.address?.billingAddress}
                onChange={(v) => updateField("address", "billingAddress", v)}
                placeholder="Billing address"
              />
            </div>
          )}

          {activeSection === "education" && (
            <div className="space-y-6">
              {/* 10th Details */}
              <div className="border border-neutral-200 rounded-md p-4">
                <h2 className="text-sm font-semibold text-black mb-3">10th Details (SSC / Matriculation)</h2>
                <div className="grid grid-cols-2 gap-4">
                  <div className="col-span-2">
                    <InputField label="10th School Name" value={profile.school10th?.schoolName} onChange={(v) => updateField("school10th", "schoolName", v)} placeholder="Delhi Public School" />
                  </div>
                  <SelectOrManualField label="10th Board" value={profile.school10th?.board} onChange={(v) => updateField("school10th", "board", v)} options={SCHOOL_BOARDS} placeholder="Enter board name" />
                  <SelectOrManualField label="10th Passing Year" value={profile.school10th?.passingYear} onChange={(v) => updateField("school10th", "passingYear", v)} options={YEAR_OPTIONS} placeholder="e.g. 2021" />
                  <InputField label="10th Percentage" value={profile.school10th?.percentage} onChange={(v) => updateField("school10th", "percentage", v)} placeholder="92.5" />
                  <InputField label="10th CGPA" value={profile.school10th?.cgpa} onChange={(v) => updateField("school10th", "cgpa", v)} placeholder="9.6" />
                </div>
              </div>

              {/* 12th Details */}
              <div className="border border-neutral-200 rounded-md p-4">
                <h2 className="text-sm font-semibold text-black mb-3">12th Details (HSC / Intermediate / Diploma)</h2>
                <div className="grid grid-cols-2 gap-4">
                  <div className="col-span-2">
                    <InputField label="12th School / Junior College Name" value={profile.school12th?.schoolName} onChange={(v) => updateField("school12th", "schoolName", v)} placeholder="Narayana Junior College" />
                  </div>
                  <SelectOrManualField label="12th Board" value={profile.school12th?.board} onChange={(v) => updateField("school12th", "board", v)} options={SCHOOL_BOARDS} placeholder="Enter board name" />
                  <SelectOrManualField label="12th Stream / Branch" value={profile.school12th?.stream} onChange={(v) => updateField("school12th", "stream", v)} options={STREAM_12TH_OPTIONS} placeholder="Enter stream / branch" />
                  <SelectOrManualField label="12th Passing Year" value={profile.school12th?.passingYear} onChange={(v) => updateField("school12th", "passingYear", v)} options={YEAR_OPTIONS} placeholder="e.g. 2023" />
                  <InputField label="12th Percentage" value={profile.school12th?.percentage} onChange={(v) => updateField("school12th", "percentage", v)} placeholder="94.0" />
                  <InputField label="12th CGPA" value={profile.school12th?.cgpa} onChange={(v) => updateField("school12th", "cgpa", v)} placeholder="9.5" />
                </div>
              </div>

              {/* College / Higher Education */}
              <div className="space-y-4">
                <h2 className="text-sm font-semibold text-black">College / Higher Education</h2>
                {(profile.education || []).map((edu, i) => (
                  <div key={edu.id || i} className="border border-neutral-200 rounded-md p-4">
                    <div className="flex justify-between mb-3">
                      <span className="text-sm font-semibold text-black">College / Degree #{i + 1}</span>
                      <button type="button" onClick={() => removeEducation(i)} className="text-xs text-neutral-600 hover:text-black underline cursor-pointer">
                        Remove
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div className="col-span-2">
                        <SelectOrManualField
                          label="College / Institution"
                          value={edu.institution}
                          onChange={(v) => updateEdu(i, "institution", v)}
                          options={INDIAN_COLLEGES}
                          placeholder="Enter your college / university name"
                        />
                      </div>
                      <SelectOrManualField
                        label="Degree"
                        value={edu.degree}
                        onChange={(v) => updateEdu(i, "degree", v)}
                        options={DEGREE_OPTIONS}
                        placeholder="Enter degree (e.g. B.Tech)"
                      />
                      <SelectOrManualField
                        label="Branch / Department"
                        value={edu.department}
                        onChange={(v) => updateEdu(i, "department", v)}
                        options={BRANCH_OPTIONS}
                        placeholder="Enter branch / department"
                      />
                      <SelectOrManualField
                        label="Specialization"
                        value={edu.specialization}
                        onChange={(v) => updateEdu(i, "specialization", v)}
                        options={SPECIALIZATION_OPTIONS}
                        placeholder="Enter specialization"
                      />
                      <SelectOrManualField
                        label="Start Year"
                        value={edu.startYear}
                        onChange={(v) => updateEdu(i, "startYear", v)}
                        options={YEAR_OPTIONS}
                        placeholder="e.g. 2023"
                      />
                      <SelectOrManualField
                        label="Graduation Year"
                        value={edu.graduationYear}
                        onChange={(v) => updateEdu(i, "graduationYear", v)}
                        options={YEAR_OPTIONS}
                        placeholder="e.g. 2027"
                      />
                      <InputField label="CGPA" value={edu.cgpa} onChange={(v) => updateEdu(i, "cgpa", v)} placeholder="8.5" />
                      <InputField label="Percentage" value={edu.percentage} onChange={(v) => updateEdu(i, "percentage", v)} placeholder="85%" />
                    </div>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={addEducation}
                  className="w-full py-2.5 border border-dashed border-neutral-400 text-black text-sm font-medium rounded-md hover:border-black hover:bg-neutral-50 transition-colors cursor-pointer"
                >
                  + Add College / Degree
                </button>
              </div>
            </div>
          )}

          {activeSection === "professional" && (
            <div className="grid grid-cols-2 gap-4">
              <SelectOrManualField label="Current Job Title" value={profile.professional?.currentJobTitle} onChange={(v) => updateField("professional", "currentJobTitle", v)} options={JOB_TITLE_OPTIONS} placeholder="Enter job title" />
              <InputField label="Company" value={profile.professional?.company} onChange={(v) => updateField("professional", "company", v)} placeholder="Acme Corp" />
              <SelectField
                label="Employment Type"
                value={profile.professional?.employmentType}
                onChange={(v) => updateField("professional", "employmentType", v)}
                options={[
                  { value: "full-time", label: "Full-time" },
                  { value: "part-time", label: "Part-time" },
                  { value: "contract", label: "Contract" },
                  { value: "freelance", label: "Freelance" },
                  { value: "internship", label: "Internship" },
                ]}
              />
              <SelectOrManualField label="Years of Experience" value={profile.professional?.workExperience} onChange={(v) => updateField("professional", "workExperience", v)} options={EXPERIENCE_OPTIONS} placeholder="e.g. 3 years" />
              <div className="col-span-2">
                <label className="block text-xs font-medium text-neutral-700 mb-1.5">
                  Skills (comma-separated)
                </label>
                <textarea
                  value={(profile.professional?.skills || []).join(", ")}
                  onChange={(e) =>
                    updateField(
                      "professional",
                      "skills",
                      e.target.value
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean)
                    )
                  }
                  className="w-full px-3 py-2 text-sm bg-white text-black border border-neutral-300 rounded-md focus:outline-none focus:ring-1 focus:ring-black focus:border-black h-20 resize-none"
                  placeholder="React, Node.js, Python, SQL"
                />
              </div>
            </div>
          )}

          {activeSection === "family" && (
            <div className="grid grid-cols-2 gap-4">
              <InputField label="Father's Name" value={profile.family?.fatherName} onChange={(v) => updateField("family", "fatherName", v)} placeholder="Robert Doe" />
              <InputField label="Mother's Name" value={profile.family?.motherName} onChange={(v) => updateField("family", "motherName", v)} placeholder="Mary Doe" />
            </div>
          )}

          {activeSection === "online" && (
            <div className="space-y-4">
              <InputField label="LinkedIn URL" type="url" value={profile.online?.linkedinUrl} onChange={(v) => updateField("online", "linkedinUrl", v)} placeholder="https://linkedin.com/in/yourname" />
              <InputField label="GitHub URL" type="url" value={profile.online?.githubUrl} onChange={(v) => updateField("online", "githubUrl", v)} placeholder="https://github.com/yourname" />
              <InputField label="Portfolio URL" type="url" value={profile.online?.portfolioUrl} onChange={(v) => updateField("online", "portfolioUrl", v)} placeholder="https://yourportfolio.com" />
              <InputField label="Website" type="url" value={profile.online?.website} onChange={(v) => updateField("online", "website", v)} placeholder="https://yourwebsite.com" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
