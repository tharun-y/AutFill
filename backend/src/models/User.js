'use strict';

const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const BCRYPT_ROUNDS = 12;

const userSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, 'Please provide a valid email'],
    },
    // passwordHash stored separately; never returned by default
    passwordHash: {
      type: String,
      required: [true, 'Password is required'],
      select: false,
    },
    // Hashed refresh token stored for server-side invalidation
    refreshTokenHash: {
      type: String,
      select: false,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    lastLoginAt: {
      type: Date,
    },
  },
  {
    timestamps: true, // adds createdAt, updatedAt
  }
);

// ─── Pre-save Hook ───────────────────────────────────────────────────────────
// Hashes the password before first save OR when it has been modified.
// The raw password is set on `passwordHash` temporarily, then replaced.
userSchema.pre('save', async function (next) {
  if (!this.isModified('passwordHash')) return next();

  try {
    this.passwordHash = await bcrypt.hash(this.passwordHash, BCRYPT_ROUNDS);
    next();
  } catch (err) {
    next(err);
  }
});

// ─── Instance Methods ────────────────────────────────────────────────────────

/**
 * Compare a plaintext password against the stored hash.
 * @param {string} candidatePassword
 * @returns {Promise<boolean>}
 */
userSchema.methods.comparePassword = async function (candidatePassword) {
  return bcrypt.compare(candidatePassword, this.passwordHash);
};

/**
 * Generate a JWT access token and a refresh token for this user.
 * @returns {{ accessToken: string, refreshToken: string }}
 */
userSchema.methods.generateTokens = function () {
  const payload = { sub: this._id.toString(), email: this.email };

  const accessToken = jwt.sign(payload, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '15m',
  });

  const refreshToken = jwt.sign(
    { sub: this._id.toString() },
    process.env.REFRESH_TOKEN_SECRET,
    { expiresIn: process.env.REFRESH_TOKEN_EXPIRES_IN || '7d' }
  );

  return { accessToken, refreshToken };
};

const User = mongoose.model('User', userSchema);
module.exports = User;
