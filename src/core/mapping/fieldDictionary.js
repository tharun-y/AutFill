/**
 * AutFill Semantic Field Dictionary
 * Maps profile field keys to arrays of patterns found on real websites.
 * Patterns are lowercase strings matched against field labels/names/placeholders.
 *
 * IMPORTANT: Patterns are ordered from most specific to least specific.
 * Add new variations here to extend coverage.
 */

export const FIELD_DICTIONARY = {

  // ─── BASIC INFORMATION ───────────────────────────────────────────────────

  firstName: {
    patterns: [
      "first name", "firstname", "given name", "givenname", "forename",
      "first", "fname", "candidate first name", "applicant first name",
      "legal first name", "preferred first name", "your first name",
      "enter first name", "enter your first name",
    ],
    inputTypes: ["text"],
    autocomplete: ["given-name"],
    // Fields that could be confused with this — use to REJECT false mappings
    antiPatterns: [
      "last name", "surname", "family name", "father", "mother",
      "middle name", "full name",
    ],
  },

  middleName: {
    patterns: [
      "middle name", "middlename", "middle initial", "middle",
      "second name", "paternal name",
    ],
    inputTypes: ["text"],
    autocomplete: ["additional-name"],
    antiPatterns: ["first name", "last name"],
  },

  lastName: {
    patterns: [
      "last name", "lastname", "surname", "family name", "familyname",
      "last", "lname", "candidate last name", "applicant last name",
      "your last name", "enter last name", "enter your last name",
    ],
    inputTypes: ["text"],
    autocomplete: ["family-name"],
    antiPatterns: ["first name", "given name", "father", "mother"],
  },

  fullName: {
    patterns: [
      "full name", "fullname", "complete name", "your name",
      "name", "applicant name", "candidate name", "legal name",
      "your full name", "enter your name", "enter full name",
    ],
    inputTypes: ["text"],
    autocomplete: ["name"],
    antiPatterns: ["first name", "last name", "father", "mother"],
  },

  dateOfBirth: {
    patterns: [
      "date of birth", "dob", "birth date", "birthdate", "birthday",
      "born on", "date of birth (dd/mm/yyyy)", "date of birth (mm/dd/yyyy)",
      "your date of birth", "enter dob",
    ],
    inputTypes: ["date", "text"],
    autocomplete: ["bday"],
    antiPatterns: [],
  },

  gender: {
    patterns: [
      "gender", "sex", "your gender", "select gender",
    ],
    inputTypes: ["select", "radio", "text"],
    autocomplete: ["sex"],
    antiPatterns: [],
  },

  nationality: {
    patterns: [
      "nationality", "citizenship", "your nationality", "country of citizenship",
      "country of origin",
    ],
    inputTypes: ["text", "select"],
    autocomplete: [],
    antiPatterns: ["country of residence", "current country"],
  },

  maritalStatus: {
    patterns: [
      "marital status", "marital", "marriage status", "relationship status",
    ],
    inputTypes: ["select", "radio", "text"],
    autocomplete: [],
    antiPatterns: [],
  },

  // ─── CONTACT ─────────────────────────────────────────────────────────────

  primaryEmail: {
    patterns: [
      "email", "email address", "e-mail", "e-mail address",
      "primary email", "your email", "work email", "contact email",
      "email id", "emailid", "enter email", "enter your email",
    ],
    inputTypes: ["email", "text"],
    autocomplete: ["email"],
    antiPatterns: ["secondary email", "alternate email", "confirm email", "re-enter email"],
  },

  secondaryEmail: {
    patterns: [
      "secondary email", "alternate email", "alternative email",
      "other email", "backup email",
    ],
    inputTypes: ["email", "text"],
    autocomplete: [],
    antiPatterns: ["primary email", "confirm email"],
  },

  primaryPhone: {
    patterns: [
      "phone", "phone number", "telephone", "mobile", "mobile number",
      "cell", "cell number", "contact number", "primary phone",
      "your phone", "enter phone", "enter mobile",
    ],
    inputTypes: ["tel", "text", "number"],
    autocomplete: ["tel"],
    antiPatterns: ["alternate phone", "secondary phone", "fax", "emergency"],
  },

  alternatePhone: {
    patterns: [
      "alternate phone", "alternative phone", "secondary phone",
      "other phone", "home phone", "emergency contact number",
    ],
    inputTypes: ["tel", "text", "number"],
    autocomplete: ["tel"],
    antiPatterns: ["primary phone", "mobile"],
  },

  // ─── ADDRESS ─────────────────────────────────────────────────────────────

  addressLine1: {
    patterns: [
      "address line 1", "address1", "address line1", "street address",
      "street", "address", "residential address", "house no",
      "flat no", "building", "current address", "permanent address",
      "your address", "enter address",
    ],
    inputTypes: ["text", "textarea"],
    autocomplete: ["address-line1", "street-address"],
    antiPatterns: ["address line 2", "city", "state", "country", "zip", "postal", "email", "email address"],
  },

  addressLine2: {
    patterns: [
      "address line 2", "address2", "address line2", "apartment",
      "apt", "suite", "unit", "floor", "locality", "landmark",
    ],
    inputTypes: ["text"],
    autocomplete: ["address-line2"],
    antiPatterns: ["address line 1", "city"],
  },

  city: {
    patterns: [
      "city", "town", "municipality", "city/town", "your city",
      "enter city",
    ],
    inputTypes: ["text"],
    autocomplete: ["address-level2"],
    antiPatterns: ["state", "country", "district"],
  },

  state: {
    patterns: [
      "state", "province", "region", "state/province", "state/region",
      "your state", "enter state",
    ],
    inputTypes: ["text", "select"],
    autocomplete: ["address-level1"],
    antiPatterns: ["country", "city"],
  },

  district: {
    patterns: [
      "district", "county", "sub-district",
    ],
    inputTypes: ["text", "select"],
    autocomplete: [],
    antiPatterns: ["city", "state"],
  },

  country: {
    patterns: [
      "country", "country of residence", "select country",
      "your country", "enter country",
    ],
    inputTypes: ["select", "text"],
    autocomplete: ["country", "country-name"],
    antiPatterns: ["nationality", "country of origin", "state"],
  },

  postalCode: {
    patterns: [
      "postal code", "postalcode", "zip code", "zipcode", "zip",
      "pin code", "pincode", "postcode", "post code",
    ],
    inputTypes: ["text", "number"],
    autocomplete: ["postal-code"],
    antiPatterns: [],
  },

  // ─── PROFESSIONAL ────────────────────────────────────────────────────────

  currentJobTitle: {
    patterns: [
      "job title", "position", "designation", "current role",
      "current position", "current designation", "role",
      "title", "your job title", "your position",
    ],
    inputTypes: ["text"],
    autocomplete: ["organization-title"],
    antiPatterns: [],
  },

  company: {
    patterns: [
      "company", "employer", "organization", "organisation",
      "current company", "current employer", "workplace",
      "company name", "employer name",
    ],
    inputTypes: ["text"],
    autocomplete: ["organization"],
    antiPatterns: ["institution", "university", "college", "school"],
  },

  workExperience: {
    patterns: [
      "work experience", "experience", "years of experience",
      "total experience", "experience in years",
    ],
    inputTypes: ["text", "number", "select"],
    autocomplete: [],
    antiPatterns: ["skills"],
  },

  skills: {
    patterns: [
      "skills", "technical skills", "key skills", "core skills",
      "expertise", "competencies",
    ],
    inputTypes: ["text", "textarea"],
    autocomplete: [],
    antiPatterns: ["experience"],
  },

  // ─── EDUCATION ───────────────────────────────────────────────────────────

  institution: {
    patterns: [
      "institution", "university", "college", "school", "institute",
      "name of institution", "school name", "college name", "university name",
      "institute name",
    ],
    inputTypes: ["text", "select"],
    autocomplete: [],
    antiPatterns: ["company", "employer", "organization", "10th", "12th"],
  },

  degree: {
    patterns: [
      "degree", "qualification", "highest qualification",
      "degree type", "course", "program",
    ],
    inputTypes: ["text", "select"],
    autocomplete: [],
    antiPatterns: [],
  },

  department: {
    patterns: [
      "branch", "department", "dept", "stream", "discipline", "major",
      "branch name", "department name",
    ],
    inputTypes: ["text", "select"],
    autocomplete: [],
    antiPatterns: ["10th", "12th"],
  },

  specialization: {
    patterns: [
      "specialization", "specialisation", "focus area", "track",
    ],
    inputTypes: ["text", "select"],
    autocomplete: [],
    antiPatterns: [],
  },

  startYear: {
    patterns: [
      "start year", "joining year", "admission year", "year of joining",
    ],
    inputTypes: ["text", "number", "select"],
    autocomplete: [],
    antiPatterns: ["graduation year", "passing year", "end year"],
  },

  graduationYear: {
    patterns: [
      "graduation year", "year of graduation", "passing year",
      "year of passing", "completion year", "end year",
    ],
    inputTypes: ["text", "number", "select"],
    autocomplete: [],
    antiPatterns: ["start year", "joining year", "10th", "12th"],
  },

  cgpa: {
    patterns: [
      "cgpa", "gpa", "grade point average", "cumulative gpa",
    ],
    inputTypes: ["text", "number"],
    autocomplete: [],
    antiPatterns: ["percentage", "10th", "12th"],
  },

  percentage: {
    patterns: [
      "percentage", "marks percentage", "aggregate percentage",
      "marks", "aggregate marks",
    ],
    inputTypes: ["text", "number"],
    autocomplete: [],
    antiPatterns: ["cgpa", "gpa", "10th", "12th"],
  },

  // ─── 10TH & 12TH SCHOOLING ───────────────────────────────────────────────

  school10thName: {
    patterns: ["10th school", "10th school name", "class 10 school", "ssc school", "matriculation school"],
    inputTypes: ["text"],
    autocomplete: [],
    antiPatterns: ["12th", "college", "university"],
  },

  school10thBoard: {
    patterns: ["10th board", "class 10 board", "ssc board", "matriculation board"],
    inputTypes: ["text", "select"],
    autocomplete: [],
    antiPatterns: ["12th"],
  },

  school10thPassingYear: {
    patterns: ["10th passing year", "10th year of passing", "class 10 passing year", "ssc passing year"],
    inputTypes: ["text", "number", "select"],
    autocomplete: [],
    antiPatterns: ["12th"],
  },

  school10thPercentage: {
    patterns: ["10th percentage", "10th marks", "class 10 percentage", "ssc percentage", "10th cgpa"],
    inputTypes: ["text", "number"],
    autocomplete: [],
    antiPatterns: ["12th"],
  },

  school12thName: {
    patterns: ["12th school", "12th school name", "12th college", "class 12 school", "hsc school", "intermediate college"],
    inputTypes: ["text"],
    autocomplete: [],
    antiPatterns: ["10th"],
  },

  school12thBoard: {
    patterns: ["12th board", "class 12 board", "hsc board", "intermediate board"],
    inputTypes: ["text", "select"],
    autocomplete: [],
    antiPatterns: ["10th"],
  },

  school12thStream: {
    patterns: ["12th stream", "12th branch", "class 12 stream", "intermediate stream"],
    inputTypes: ["text", "select"],
    autocomplete: [],
    antiPatterns: ["10th"],
  },

  school12thPassingYear: {
    patterns: ["12th passing year", "12th year of passing", "class 12 passing year", "hsc passing year"],
    inputTypes: ["text", "number", "select"],
    autocomplete: [],
    antiPatterns: ["10th"],
  },

  school12thPercentage: {
    patterns: ["12th percentage", "12th marks", "class 12 percentage", "hsc percentage", "intermediate percentage", "12th cgpa"],
    inputTypes: ["text", "number"],
    autocomplete: [],
    antiPatterns: ["10th"],
  },

  // ─── FAMILY ──────────────────────────────────────────────────────────────

  fatherName: {
    patterns: [
      "father name", "father's name", "fathers name",
      "parent name", "guardian name", "guardian's name",
      "father", "dad's name",
    ],
    inputTypes: ["text"],
    autocomplete: [],
    // CRITICAL anti-patterns: prevent mapping father → first name
    antiPatterns: ["first name", "last name", "full name", "mother"],
  },

  motherName: {
    patterns: [
      "mother name", "mother's name", "mothers name",
      "mother", "mom's name", "maternal name",
    ],
    inputTypes: ["text"],
    autocomplete: [],
    antiPatterns: ["first name", "last name", "full name", "father"],
  },

  // ─── ONLINE PRESENCE ─────────────────────────────────────────────────────

  linkedinUrl: {
    patterns: [
      "linkedin", "linkedin url", "linkedin profile",
      "linkedin profile url", "linkedin link",
    ],
    inputTypes: ["url", "text"],
    autocomplete: ["url"],
    antiPatterns: ["github", "portfolio"],
  },

  githubUrl: {
    patterns: [
      "github", "github url", "github profile",
      "github link", "github username",
    ],
    inputTypes: ["url", "text"],
    autocomplete: ["url"],
    antiPatterns: ["linkedin", "portfolio"],
  },

  portfolioUrl: {
    patterns: [
      "portfolio", "portfolio url", "portfolio link",
      "personal website", "website url",
    ],
    inputTypes: ["url", "text"],
    autocomplete: ["url"],
    antiPatterns: ["linkedin", "github"],
  },
};
