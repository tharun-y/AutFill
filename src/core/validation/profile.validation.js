/**
 * AutFill Profile Validation
 * Client-side validation for profile fields.
 */

export function validateEmail(email) {
  if (!email) return null;
  const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!re.test(email)) return "Invalid email address.";
  return null;
}

export function validatePhone(phone) {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) {
    return "Phone number must be 7–15 digits.";
  }
  return null;
}

export function validateUrl(url) {
  if (!url) return null;
  try {
    new URL(url);
    return null;
  } catch {
    return "Invalid URL.";
  }
}

export function validateYear(year) {
  if (!year) return null;
  const y = parseInt(year, 10);
  const current = new Date().getFullYear();
  if (isNaN(y) || y < 1900 || y > current + 10) {
    return `Year must be between 1900 and ${current + 10}.`;
  }
  return null;
}

export function validatePassword(password) {
  const errors = [];
  if (password.length < 8) errors.push("At least 8 characters.");
  if (!/[A-Z]/.test(password)) errors.push("At least one uppercase letter.");
  if (!/[a-z]/.test(password)) errors.push("At least one lowercase letter.");
  if (!/\d/.test(password)) errors.push("At least one number.");
  return errors;
}
