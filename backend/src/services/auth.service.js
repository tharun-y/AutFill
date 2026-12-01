'use strict';

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const REFRESH_HASH_ROUNDS = 10;
const OTP_HASH_ROUNDS = 10;

function prehashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

/**
 * Hash a refresh token for secure storage in the database.
 * Pre-hashes with SHA-256 so tokens longer than bcrypt's 72-byte limit are hashed in full.
 * @param {string} token
 * @returns {Promise<string>}
 */
async function hashRefreshToken(token) {
  return bcrypt.hash(prehashToken(token), REFRESH_HASH_ROUNDS);
}

/**
 * Verify a plaintext refresh token against its stored hash.
 * Supports SHA-256+bcrypt hashes and falls back safely for legacy direct-bcrypt hashes.
 * @param {string} token
 * @param {string} hash
 * @returns {Promise<boolean>}
 */
async function verifyRefreshToken(token, hash) {
  if (!token || !hash) return false;
  if (await bcrypt.compare(prehashToken(token), hash)) {
    return true;
  }
  return bcrypt.compare(token, hash);
}

/**
 * Decode and verify a JWT refresh token without throwing — returns null on failure.
 * @param {string} token
 * @returns {{ sub: string } | null}
 */
function decodeRefreshToken(token) {
  try {
    const decoded = jwt.verify(token, process.env.REFRESH_TOKEN_SECRET, {
      algorithms: ['HS256'],
    });
    if (decoded.tokenType === 'access') {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

/**
 * Generate a cryptographically secure 6-digit numeric OTP.
 * @returns {string}
 */
function generateOtp() {
  return String(crypto.randomInt(100000, 1000000));
}

/**
 * Hash a 6-digit OTP using bcrypt before storing in MongoDB.
 * @param {string} otp
 * @returns {Promise<string>}
 */
async function hashOtp(otp) {
  return bcrypt.hash(String(otp), OTP_HASH_ROUNDS);
}

/**
 * Verify a candidate OTP against the stored bcrypt hash.
 * @param {string} otp
 * @param {string} hash
 * @returns {Promise<boolean>}
 */
async function verifyOtp(otp, hash) {
  if (!otp || !hash) return false;
  return bcrypt.compare(String(otp), hash);
}

/**
 * Generate a high-entropy single-use password-reset token (32 random bytes hex).
 * @returns {string}
 */
function generateResetToken() {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * Hash a password-reset token with SHA-256 for deterministic MongoDB lookup.
 * (256-bit random tokens cannot be brute-forced offline.)
 * @param {string} token
 * @returns {string}
 */
function hashResetToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

/**
 * Mask an email address for safe UI display (e.g. "jo***@gmail.com").
 * @param {string} email
 * @returns {string}
 */
function maskEmail(email) {
  if (!email || !email.includes('@')) return '';
  const [local, domain] = email.split('@');
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

module.exports = {
  hashRefreshToken,
  verifyRefreshToken,
  decodeRefreshToken,
  generateOtp,
  hashOtp,
  verifyOtp,
  generateResetToken,
  hashResetToken,
  maskEmail,
};
