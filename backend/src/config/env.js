'use strict';

/**
 * Validates required environment variables on startup.
 * Throws if any required variable is missing.
 */

const REQUIRED_VARS = [
  'MONGODB_URI',
  'JWT_SECRET',
  'REFRESH_TOKEN_SECRET',
];

const PLACEHOLDER_SECRETS = new Set([
  'change-this-to-a-random-256-bit-secret',
  'change-this-to-a-different-random-secret',
]);

function validateEnv() {
  const missing = REQUIRED_VARS.filter((key) => !process.env[key]);

  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variables: ${missing.join(', ')}\n` +
        'Copy .env.example to .env and fill in the values.'
    );
  }

  // Set sensible defaults for optional vars
  process.env.PORT = process.env.PORT || '5000';
  process.env.NODE_ENV = process.env.NODE_ENV || 'development';
  process.env.JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '15m';
  process.env.REFRESH_TOKEN_EXPIRES_IN =
    process.env.REFRESH_TOKEN_EXPIRES_IN || '7d';

  if (process.env.NODE_ENV === 'production') {
    const jwtSecret = String(process.env.JWT_SECRET);
    const refreshSecret = String(process.env.REFRESH_TOKEN_SECRET);

    if (
      jwtSecret.length < 32 ||
      refreshSecret.length < 32 ||
      PLACEHOLDER_SECRETS.has(jwtSecret) ||
      PLACEHOLDER_SECRETS.has(refreshSecret)
    ) {
      throw new Error(
        'Production JWT_SECRET and REFRESH_TOKEN_SECRET must each be strong secrets (>= 32 chars) and not example placeholders.'
      );
    }

    if (jwtSecret === refreshSecret) {
      throw new Error(
        'Production JWT_SECRET and REFRESH_TOKEN_SECRET must be distinct values.'
      );
    }
  }

  console.log(`🔧 Environment: ${process.env.NODE_ENV}`);
}

module.exports = { validateEnv };
