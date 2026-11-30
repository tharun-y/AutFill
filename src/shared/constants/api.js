const BASE_URL = import.meta.env.VITE_API_URL || "http://localhost:5000";

export const API_ENDPOINTS = {
  AUTH: {
    REGISTER: `${BASE_URL}/api/auth/register`,
    LOGIN: `${BASE_URL}/api/auth/login`,
    REFRESH: `${BASE_URL}/api/auth/refresh`,
    LOGOUT: `${BASE_URL}/api/auth/logout`,
    ME: `${BASE_URL}/api/auth/me`,
  },
  PROFILE: {
    SYNC: `${BASE_URL}/api/profile/sync`,
    FETCH: `${BASE_URL}/api/profile/fetch`,
    DELETE: `${BASE_URL}/api/profile`,
  },
  AI: {
    CLASSIFY: `${BASE_URL}/api/ai/classify-field`,
  },
};
