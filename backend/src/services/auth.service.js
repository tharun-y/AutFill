'use strict';

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const REFRESH_HASH_ROUNDS = 10;

/**
 * Hash a refresh token for secure storage in the database.
 * We store a hash rather than the raw token to limit exposure.
 * @param {string} token
 * @returns {Promise<string>}
 */
async function hashRefreshToken(token) {
  return bcrypt.hash(token, REFRESH_HASH_ROUNDS);
}

/**
 * Verify a plaintext refresh token against its stored bcrypt hash.
 * @param {string} token
 * @param {string} hash
 * @returns {Promise<boolean>}
 */
async function verifyRefreshToken(token, hash) {
  return bcrypt.compare(token, hash);
}

/**
 * Decode and verify a JWT refresh token without throwing — returns null on failure.
 * @param {string} token
 * @returns {{ sub: string } | null}
 */
function decodeRefreshToken(token) {
  try {
    return jwt.verify(token, process.env.REFRESH_TOKEN_SECRET);
  } catch {
    return null;
  }
}

module.exports = { hashRefreshToken, verifyRefreshToken, decodeRefreshToken };
