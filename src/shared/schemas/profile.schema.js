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
  const fields = [
    profile.basic?.firstName,
    profile.basic?.lastName,
    profile.basic?.dateOfBirth,
    profile.basic?.gender,
    profile.contact?.primaryEmail,
    profile.contact?.primaryPhone,
    profile.address?.city,
    profile.address?.country,
    profile.address?.postalCode,
  ];

  const filled = fields.filter((v) => v && v.toString().trim() !== "").length;
  return Math.round((filled / fields.length) * 100);
}
