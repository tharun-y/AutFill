'use strict';

const crypto = require('crypto');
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
    isVerified: {
      type: Boolean,
      default: false,
    },
    emailVerificationOtpHash: {
      type: String,
      select: false,
    },
    emailVerificationOtpExpiresAt: {
      type: Date,
      select: false,
    },
    emailVerificationOtpAttempts: {
      type: Number,
      default: 0,
      select: false,
    },
    emailVerificationLastSentAt: {
      type: Date,
      select: false,
    },
    resetPasswordTokenHash: {
      type: String,
      index: true,
      select: false,
    },
    resetPasswordExpiresAt: {
      type: Date,
      select: false,
    },
    resetPasswordAttempts: {
      type: Number,
      default: 0,
      select: false,
    },
    resetPasswordLastSentAt: {
      type: Date,
      select: false,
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
  const payload = {
    sub: this._id.toString(),
    email: this.email,
    jti: crypto.randomUUID(),
    tokenType: 'access',
  };

  const accessToken = jwt.sign(payload, process.env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: process.env.JWT_EXPIRES_IN || '15m',
  });

  const refreshToken = jwt.sign(
    { sub: this._id.toString(), jti: crypto.randomUUID(), tokenType: 'refresh' },
    process.env.REFRESH_TOKEN_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: process.env.REFRESH_TOKEN_EXPIRES_IN || '7d',
    }
  );

  return { accessToken, refreshToken };
};

const User = mongoose.model('User', userSchema);
module.exports = User;
