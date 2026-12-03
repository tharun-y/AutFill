export const API_BASE = (
  (typeof import.meta !== "undefined" && import.meta.env && import.meta.env.VITE_API_URL) ||
  "http://localhost:5000"
).replace(/\/+$/, "");

export const API_ENDPOINTS = {
  AUTH: {
    REGISTER: `${API_BASE}/api/auth/register`,
    VERIFY_EMAIL: `${API_BASE}/api/auth/verify-email`,
    RESEND_OTP: `${API_BASE}/api/auth/resend-otp`,
    LOGIN: `${API_BASE}/api/auth/login`,
    FORGOT_PASSWORD: `${API_BASE}/api/auth/forgot-password`,
    VALIDATE_RESET_TOKEN: `${API_BASE}/api/auth/reset-password/validate`,
    RESET_PASSWORD: `${API_BASE}/api/auth/reset-password`,
    CHANGE_PASSWORD: `${API_BASE}/api/auth/change-password`,
    REFRESH: `${API_BASE}/api/auth/refresh`,
    LOGOUT: `${API_BASE}/api/auth/logout`,
    ME: `${API_BASE}/api/auth/me`,
  },
  PROFILE: {
    SYNC: `${API_BASE}/api/profile/sync`,
    FETCH: `${API_BASE}/api/profile/fetch`,
    DELETE: `${API_BASE}/api/profile`,
  },
  AI: {
    CLASSIFY: `${API_BASE}/api/ai/classify-field`,
    MATCH_FIELDS: `${API_BASE}/api/ai/match-fields`,
  },
};
