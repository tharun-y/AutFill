/**
 * AutFill Profile Schema
 * Defines the structure of a user profile stored in IndexedDB and synced to backend.
 */

export function createEmptyProfile() {
  return {
    version: 1,
    lastModified: null,

    basic: {
      firstName: "",
      middleName: "",
      lastName: "",
      fullName: "",
      username: "",
      dateOfBirth: "",
      gender: "",
      nationality: "",
      maritalStatus: "",
    },

    contact: {
      primaryEmail: "",
      secondaryEmail: "",
      primaryPhone: "",
      alternatePhone: "",
    },

    address: {
      houseNo: "",
      street: "",
      landmark: "",
      addressLine1: "",
      addressLine2: "",
      permanentAddress: "",
      shippingAddress: "",
      billingAddress: "",
      city: "",
      state: "",
      district: "",
      country: "",
      postalCode: "",
      fullAddress: "",
      deliveryInstructions: "",
    },

    education: [],

    school10th: {
      schoolName: "",
      board: "",
      passingYear: "",
      percentage: "",
      cgpa: "",
    },

    school12th: {
      schoolName: "",
      board: "",
      stream: "",
      passingYear: "",
      percentage: "",
      cgpa: "",
    },

    professional: {
      currentJobTitle: "",
      company: "",
      employmentType: "",
      workExperience: "",
      relevantExperience: "",
      currentCtc: "",
      expectedCtc: "",
      noticePeriod: "",
      preferredWorkLocations: [],
      workModePreference: "",
      willingToRelocate: "",
      workAuthorization: "",
      languagesKnown: [],
      skills: [],
      summary: "",
    },

    family: {
      fatherName: "",
      motherName: "",
    },

    online: {
      linkedinUrl: "",
      githubUrl: "",
      portfolioUrl: "",
      website: "",
      leetcodeUrl: "",
      hackerrankUrl: "",
      codechefUrl: "",
      codeforcesUrl: "",
      kaggleUrl: "",
      stackoverflowUrl: "",
      resumeUrl: "",
    },

    custom: [],
  };
}

export function createEmptyEducation() {
  return {
    id: crypto.randomUUID(),
    institution: "",
    degree: "",
    department: "",
    specialization: "",
    startYear: "",
    graduationYear: "",
    cgpa: "",
    percentage: "",
    rollNumber: "",
    activeBacklogs: "",
    isCurrent: false,
  };
}

export function calculateProfileCompletion(profile) {
  if (!profile || typeof profile !== "object") return 0;
  
  let totalFields = 0;
  let filledFields = 0;

  function isFieldFilled(value) {
    if (value === null || value === undefined) return false;
    if (Array.isArray(value)) {
      return value.length > 0 && value.some(item => isFieldFilled(item));
    }
    if (typeof value === "object") {
      // For nested objects, check if any field is filled
      return Object.values(value).some(v => isFieldFilled(v));
    }
    const str = String(value).trim();
    return str !== "" && str !== "0";
  }

  function countFields(obj, skipKeys = ["version", "lastModified", "id", "isCurrent"]) {
    if (!obj || typeof obj !== "object") return;

    for (const [key, value] of Object.entries(obj)) {
      if (skipKeys.includes(key)) continue;

      if (key === "education") {
        // Count education array items
        if (Array.isArray(value)) {
          value.forEach(edu => {
            if (edu && typeof edu === "object") {
              countFields(edu);
            }
          });
        }
      } else if (key === "custom") {
        // Count custom fields
        if (Array.isArray(value)) {
          value.forEach(custom => {
            if (custom && typeof custom === "object" && custom.value !== undefined) {
              totalFields++;
              if (isFieldFilled(custom.value)) {
                filledFields++;
              }
            }
          });
        }
      } else if (typeof value === "object" && value !== null && !Array.isArray(value)) {
        // Nested object (basic, contact, address, etc.)
        countFields(value, skipKeys);
      } else if (!Array.isArray(value)) {
        // Simple field
        totalFields++;
        if (isFieldFilled(value)) {
          filledFields++;
        }
      } else if (Array.isArray(value)) {
        // Arrays like skills, languages
        totalFields++;
        if (value.length > 0) {
          filledFields++;
        }
      }
    }
  }

  countFields(profile);

  if (totalFields === 0) return 0;
  return Math.round((filledFields / totalFields) * 100);
}
