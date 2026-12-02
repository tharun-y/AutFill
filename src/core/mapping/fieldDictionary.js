/**
 * AutFill Semantic Field Dictionary
 * Maps profile field keys to arrays of patterns found on real websites.
 * Patterns are lowercase strings matched against field labels/names/placeholders.
 *
 * IMPORTANT: Patterns are ordered from most specific to least specific.
 * Add new variations here to extend coverage.
 */

import { DATA_TYPES } from "../matcher/compatibility.js";

export const FIELD_DICTIONARY = {

  // ─── BASIC INFORMATION ───────────────────────────────────────────────────

  firstName: {
    dataType: DATA_TYPES.NAME,
    patterns: [
      "first name", "firstname", "given name", "givenname", "forename",
      "fname", "candidate first name", "applicant first name",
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
    dataType: DATA_TYPES.NAME,
    patterns: [
      "middle name", "middlename", "middle initial", "second name", "paternal name",
    ],
    inputTypes: ["text"],
    autocomplete: ["additional-name"],
    antiPatterns: ["first name", "last name", "father", "mother"],
  },

  lastName: {
    dataType: DATA_TYPES.NAME,
    patterns: [
      "last name", "lastname", "surname", "family name", "familyname",
      "lname", "candidate last name", "applicant last name",
      "your last name", "enter last name", "enter your last name",
    ],
    inputTypes: ["text"],
    autocomplete: ["family-name"],
    antiPatterns: ["first name", "given name", "father", "mother"],
  },

  fullName: {
    dataType: DATA_TYPES.NAME,
    patterns: [
      "full name", "fullname", "complete name", "your name",
      "name", "applicant name", "candidate name", "legal name",
      "your full name", "enter your name", "enter full name",
    ],
    inputTypes: ["text"],
    autocomplete: ["name"],
    antiPatterns: ["first name", "last name", "father", "mother", "company", "school", "college", "university", "age"],
  },

  dateOfBirth: {
    dataType: DATA_TYPES.DATE,
    patterns: [
      "date of birth", "dob", "birth date", "birthdate", "birthday",
      "born on", "date of birth (dd/mm/yyyy)", "date of birth (mm/dd/yyyy)",
      "your date of birth", "enter dob",
    ],
    inputTypes: ["date", "text"],
    autocomplete: ["bday"],
    antiPatterns: ["age", "how old"],
  },

  age: {
    dataType: DATA_TYPES.NUMBER,
    patterns: [
      "age", "your age", "current age", "age in years", "how old are you", "what is your age",
    ],
    inputTypes: ["number", "text", "select", "select-one", "custom-dropdown"],
    autocomplete: [],
    antiPatterns: ["date of birth", "dob", "birth date", "birthday", "experience", "passing year", "graduation year"],
  },

  gender: {
    dataType: DATA_TYPES.ENUM,
    patterns: [
      "gender", "sex", "your gender", "select gender",
    ],
    inputTypes: ["select", "select-one", "radio", "radio-group", "custom-dropdown", "text"],
    autocomplete: ["sex"],
    antiPatterns: [],
  },

  nationality: {
    dataType: DATA_TYPES.TEXT,
    patterns: [
      "nationality", "citizenship", "your nationality", "country of citizenship",
      "country of origin",
    ],
    inputTypes: ["text", "select", "select-one", "custom-dropdown"],
    autocomplete: [],
    antiPatterns: ["country of residence", "current country"],
  },

  maritalStatus: {
    dataType: DATA_TYPES.ENUM,
    patterns: [
      "marital status", "marital", "marriage status", "relationship status",
    ],
    inputTypes: ["select", "select-one", "radio", "radio-group", "custom-dropdown", "text"],
    autocomplete: [],
    antiPatterns: [],
  },

  // ─── CONTACT ─────────────────────────────────────────────────────────────

  primaryEmail: {
    dataType: DATA_TYPES.EMAIL,
    patterns: [
      "email", "email address", "e-mail", "e-mail address",
      "primary email", "your email", "work email", "contact email",
      "email id", "emailid", "enter email", "enter your email",
    ],
    inputTypes: ["email", "text"],
    autocomplete: ["email"],
    antiPatterns: ["secondary email", "alternate email", "alternative email", "backup email", "confirm email", "re-enter email"],
  },

  secondaryEmail: {
    dataType: DATA_TYPES.EMAIL,
    patterns: [
      "secondary email", "alternate email", "alternative email",
      "other email", "backup email", "recovery email",
    ],
    inputTypes: ["email", "text"],
    autocomplete: [],
    antiPatterns: ["primary email", "confirm email"],
  },

  primaryPhone: {
    dataType: DATA_TYPES.PHONE,
    patterns: [
      "phone", "phone number", "telephone", "mobile", "mobile number",
      "cell", "cell number", "contact number", "primary phone",
      "your phone", "enter phone", "enter mobile",
    ],
    inputTypes: ["tel", "text", "number"],
    autocomplete: ["tel"],
    antiPatterns: [
      "alternate phone", "alternative phone", "secondary phone", "fax", "emergency",
      "pin code", "pincode", "postal code", "zip", "address", "house number",
    ],
  },

  alternatePhone: {
    dataType: DATA_TYPES.PHONE,
    patterns: [
      "alternate phone", "alternative phone", "secondary phone",
      "other phone", "home phone", "emergency contact number",
    ],
    inputTypes: ["tel", "text", "number"],
    autocomplete: ["tel"],
    antiPatterns: ["primary phone", "mobile", "pin code", "postal code", "address"],
  },

  // ─── ADDRESS ─────────────────────────────────────────────────────────────

  permanentAddress: {
    dataType: DATA_TYPES.ADDRESS,
    patterns: [
      "permanent address", "residential address", "home address",
      "permanent residential address", "correspondence address",
    ],
    inputTypes: ["text", "textarea"],
    autocomplete: ["street-address", "address-line1"],
    antiPatterns: [
      "shipping", "delivery", "billing", "invoice",
      "email", "phone", "mobile", "pin code", "pincode", "postal", "zip",
    ],
  },

  shippingAddress: {
    dataType: DATA_TYPES.ADDRESS,
    patterns: [
      "shipping address", "delivery address", "ship to address",
      "shipping street address", "delivery street address",
    ],
    inputTypes: ["text", "textarea"],
    autocomplete: ["shipping street-address", "street-address"],
    antiPatterns: [
      "billing", "permanent", "residential",
      "email", "phone", "mobile", "pin code", "pincode", "postal", "zip",
    ],
  },

  billingAddress: {
    dataType: DATA_TYPES.ADDRESS,
    patterns: [
      "billing address", "billing information", "invoice address",
      "payment address", "billing street address",
    ],
    inputTypes: ["text", "textarea"],
    autocomplete: ["billing street-address", "street-address"],
    antiPatterns: [
      "shipping", "delivery", "permanent", "residential",
      "email", "phone", "mobile", "pin code", "pincode", "postal", "zip",
    ],
  },

  addressLine1: {
    dataType: DATA_TYPES.ADDRESS,
    patterns: [
      "address line 1", "address1", "address line1", "street address",
      "street", "address", "house no", "house number",
      "flat no", "building", "current address",
      "your address", "enter address",
    ],
    inputTypes: ["text", "textarea"],
    autocomplete: ["address-line1", "street-address"],
    antiPatterns: [
      "address line 2", "city", "state", "country", "zip", "postal", "pin code", "pincode",
      "email", "email address", "phone", "mobile", "telephone",
      "shipping", "delivery", "billing", "permanent", "residential",
    ],
  },

  addressLine2: {
    dataType: DATA_TYPES.ADDRESS,
    patterns: [
      "address line 2", "address2", "address line2", "apartment",
      "apt", "suite", "unit", "floor", "locality", "landmark",
    ],
    inputTypes: ["text"],
    autocomplete: ["address-line2"],
    antiPatterns: ["address line 1", "city", "phone", "postal"],
  },

  city: {
    dataType: DATA_TYPES.LOCATION,
    patterns: [
      "city", "town", "municipality", "city/town", "your city",
      "enter city",
    ],
    inputTypes: ["text", "select", "select-one", "custom-dropdown"],
    autocomplete: ["address-level2"],
    antiPatterns: ["state", "country", "district", "postal", "pin code"],
  },

  state: {
    dataType: DATA_TYPES.LOCATION,
    patterns: [
      "state", "province", "region", "state/province", "state/region",
      "your state", "enter state",
    ],
    inputTypes: ["text", "select", "select-one", "custom-dropdown"],
    autocomplete: ["address-level1"],
    antiPatterns: ["country", "city", "marital"],
  },

  district: {
    dataType: DATA_TYPES.LOCATION,
    patterns: [
      "district", "county", "sub-district",
    ],
    inputTypes: ["text", "select", "select-one", "custom-dropdown"],
    autocomplete: [],
    antiPatterns: ["city", "state"],
  },

  country: {
    dataType: DATA_TYPES.LOCATION,
    patterns: [
      "country", "country of residence", "select country",
      "your country", "enter country",
    ],
    inputTypes: ["select", "select-one", "custom-dropdown", "text"],
    autocomplete: ["country", "country-name"],
    antiPatterns: ["nationality", "country of origin", "state"],
  },

  postalCode: {
    dataType: DATA_TYPES.POSTAL_CODE,
    patterns: [
      "postal code", "postalcode", "zip code", "zipcode", "zip",
      "pin code", "pincode", "postcode", "post code",
    ],
    inputTypes: ["text", "number"],
    autocomplete: ["postal-code"],
    antiPatterns: ["phone", "mobile", "telephone", "address", "house number"],
  },

  // ─── PROFESSIONAL ────────────────────────────────────────────────────────

  currentJobTitle: {
    dataType: DATA_TYPES.TEXT,
    patterns: [
      "job title", "position", "designation", "current role",
      "current position", "current designation", "your job title", "your position",
    ],
    inputTypes: ["text"],
    autocomplete: ["organization-title"],
    antiPatterns: ["honorific", "salutation", "mr", "ms"],
  },

  company: {
    dataType: DATA_TYPES.TEXT,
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
    dataType: DATA_TYPES.NUMBER,
    patterns: [
      "work experience", "experience", "years of experience",
      "total experience", "experience in years",
    ],
    inputTypes: ["text", "number", "select", "select-one", "custom-dropdown"],
    autocomplete: [],
    antiPatterns: ["skills"],
  },

  skills: {
    dataType: DATA_TYPES.TEXT,
    patterns: [
      "skills", "technical skills", "key skills", "core skills",
      "expertise", "competencies",
    ],
    inputTypes: ["text", "textarea", "checkbox-group"],
    autocomplete: [],
    antiPatterns: ["experience"],
  },

  // ─── EDUCATION ───────────────────────────────────────────────────────────

  institution: {
    dataType: DATA_TYPES.TEXT,
    patterns: [
      "institution", "university", "college", "school", "institute",
      "name of institution", "school name", "college name", "university name",
      "institute name",
    ],
    inputTypes: ["text", "select", "select-one", "custom-dropdown"],
    autocomplete: [],
    antiPatterns: ["company", "employer", "organization", "10th", "12th"],
  },

  degree: {
    dataType: DATA_TYPES.ENUM,
    patterns: [
      "degree", "qualification", "highest qualification",
      "degree type", "course", "program",
    ],
    inputTypes: ["text", "select", "select-one", "custom-dropdown", "radio-group"],
    autocomplete: [],
    antiPatterns: [],
  },

  department: {
    dataType: DATA_TYPES.TEXT,
    patterns: [
      "branch", "department", "dept", "stream", "discipline", "major",
      "branch name", "department name",
    ],
    inputTypes: ["text", "select", "select-one", "custom-dropdown"],
    autocomplete: [],
    antiPatterns: ["10th", "12th"],
  },

  specialization: {
    dataType: DATA_TYPES.TEXT,
    patterns: [
      "specialization", "specialisation", "focus area", "track",
    ],
    inputTypes: ["text", "select", "select-one", "custom-dropdown"],
    autocomplete: [],
    antiPatterns: [],
  },

  startYear: {
    dataType: DATA_TYPES.NUMBER,
    patterns: [
      "start year", "joining year", "admission year", "year of joining",
    ],
    inputTypes: ["text", "number", "select", "select-one", "custom-dropdown"],
    autocomplete: [],
    antiPatterns: ["graduation year", "passing year", "end year"],
  },

  graduationYear: {
    dataType: DATA_TYPES.NUMBER,
    patterns: [
      "graduation year", "year of graduation", "passing year",
      "year of passing", "completion year", "end year",
    ],
    inputTypes: ["text", "number", "select", "select-one", "custom-dropdown"],
    autocomplete: [],
    antiPatterns: ["start year", "joining year", "10th", "12th"],
  },

  cgpa: {
    dataType: DATA_TYPES.NUMBER,
    patterns: [
      "cgpa", "gpa", "grade point average", "cumulative gpa",
    ],
    inputTypes: ["text", "number"],
    autocomplete: [],
    antiPatterns: ["percentage", "10th", "12th"],
  },

  percentage: {
    dataType: DATA_TYPES.NUMBER,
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
    dataType: DATA_TYPES.TEXT,
    patterns: ["10th school", "10th school name", "class 10 school", "ssc school", "matriculation school"],
    inputTypes: ["text"],
    autocomplete: [],
    antiPatterns: ["12th", "college", "university"],
  },

  school10thBoard: {
    dataType: DATA_TYPES.ENUM,
    patterns: ["10th board", "class 10 board", "ssc board", "matriculation board"],
    inputTypes: ["text", "select", "select-one", "custom-dropdown"],
    autocomplete: [],
    antiPatterns: ["12th"],
  },

  school10thPassingYear: {
    dataType: DATA_TYPES.NUMBER,
    patterns: ["10th passing year", "10th year of passing", "class 10 passing year", "ssc passing year"],
    inputTypes: ["text", "number", "select", "select-one", "custom-dropdown"],
    autocomplete: [],
    antiPatterns: ["12th"],
  },

  school10thPercentage: {
    dataType: DATA_TYPES.NUMBER,
    patterns: ["10th percentage", "10th marks", "class 10 percentage", "ssc percentage", "10th cgpa"],
    inputTypes: ["text", "number"],
    autocomplete: [],
    antiPatterns: ["12th"],
  },

  school12thName: {
    dataType: DATA_TYPES.TEXT,
    patterns: ["12th school", "12th school name", "12th college", "class 12 school", "hsc school", "intermediate college"],
    inputTypes: ["text"],
    autocomplete: [],
    antiPatterns: ["10th"],
  },

  school12thBoard: {
    dataType: DATA_TYPES.ENUM,
    patterns: ["12th board", "class 12 board", "hsc board", "intermediate board"],
    inputTypes: ["text", "select", "select-one", "custom-dropdown"],
    autocomplete: [],
    antiPatterns: ["10th"],
  },

  school12thStream: {
    dataType: DATA_TYPES.ENUM,
    patterns: ["12th stream", "12th branch", "class 12 stream", "intermediate stream"],
    inputTypes: ["text", "select", "select-one", "custom-dropdown"],
    autocomplete: [],
    antiPatterns: ["10th"],
  },

  school12thPassingYear: {
    dataType: DATA_TYPES.NUMBER,
    patterns: ["12th passing year", "12th year of passing", "class 12 passing year", "hsc passing year"],
    inputTypes: ["text", "number", "select", "select-one", "custom-dropdown"],
    autocomplete: [],
    antiPatterns: ["10th"],
  },

  school12thPercentage: {
    dataType: DATA_TYPES.NUMBER,
    patterns: ["12th percentage", "12th marks", "class 12 percentage", "hsc percentage", "intermediate percentage", "12th cgpa"],
    inputTypes: ["text", "number"],
    autocomplete: [],
    antiPatterns: ["10th"],
  },

  // ─── FAMILY ──────────────────────────────────────────────────────────────

  fatherName: {
    dataType: DATA_TYPES.NAME,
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
    dataType: DATA_TYPES.NAME,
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
    dataType: DATA_TYPES.URL,
    patterns: [
      "linkedin", "linkedin url", "linkedin profile",
      "linkedin profile url", "linkedin link",
    ],
    inputTypes: ["url", "text"],
    autocomplete: ["url"],
    antiPatterns: ["github", "portfolio"],
  },

  githubUrl: {
    dataType: DATA_TYPES.URL,
    patterns: [
      "github", "github url", "github profile",
      "github link", "github username",
    ],
    inputTypes: ["url", "text"],
    autocomplete: ["url"],
    antiPatterns: ["linkedin", "portfolio"],
  },

  portfolioUrl: {
    dataType: DATA_TYPES.URL,
    patterns: [
      "portfolio", "portfolio url", "portfolio link",
    ],
    inputTypes: ["url", "text"],
    autocomplete: ["url"],
    antiPatterns: ["linkedin", "github"],
  },

  website: {
    dataType: DATA_TYPES.URL,
    patterns: [
      "website", "personal website", "website url", "homepage", "blog",
    ],
    inputTypes: ["url", "text"],
    autocomplete: ["url"],
    antiPatterns: ["linkedin", "github", "portfolio"],
  },
};
