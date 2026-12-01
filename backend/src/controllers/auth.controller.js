'use strict';

const User = require('../models/User');
const {
  hashRefreshToken,
  verifyRefreshToken,
  decodeRefreshToken,
  generateOtp,
  hashOtp,
  verifyOtp,
  generateResetToken,
  hashResetToken,
  maskEmail,
} = require('../services/auth.service');
const {
  sendVerificationOtpEmail,
  sendPasswordResetEmail,
} = require('../services/email.service');
const { success, error } = require('../utils/response');

const OTP_EXPIRY_MINUTES = 10;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;

const RESET_EXPIRY_MINUTES = 15;
const RESET_RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_RESET_ATTEMPTS = 5;

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Set refresh token as httpOnly cookie (production) AND include in response
 * body (required for Chrome extensions which cannot reliably send cross-origin
 * cookies).
 */
function sendTokens(res, { accessToken, refreshToken }, user, statusCode = 200) {
  // httpOnly cookie for browsers (SameSite=None for cross-origin extension use)
  if (process.env.NODE_ENV === 'production') {
    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      secure: true,
      sameSite: 'None',
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days in ms
    });
  }

  return success(
    res,
    {
      accessToken,
      // NOTE: Refresh token is intentionally returned in the response body
      // because Chrome extensions cannot reliably use httpOnly cookies across
      // origins. Store this token securely using chrome.storage.local (encrypted).
      refreshToken,
      user: {
        id: user._id,
        email: user.email,
        isVerified: Boolean(user.isVerified),
        createdAt: user.createdAt,
      },
    },
    'Authentication successful',
    statusCode
  );
}

function buildResetUrl(req, rawToken) {
  const customFrontendUrl = process.env.FRONTEND_RESET_URL;
  if (customFrontendUrl) {
    const separator = customFrontendUrl.includes('?') ? '&' : '?';
    return `${customFrontendUrl}${separator}token=${encodeURIComponent(rawToken)}`;
  }

  const baseUrl = (
    process.env.APP_BASE_URL ||
    `${req.protocol}://${req.get('host')}`
  ).replace(/\/+$/, '');
  return `${baseUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;
}

// ─── Controllers ─────────────────────────────────────────────────────────────

/**
 * POST /api/auth/register
 * Creates an unverified account and sends a 6-digit verification OTP via email.
 */
async function register(req, res) {
  let createdUserId = null;
  let step = 'start';
  try {
    const { email, password } = req.body;
    const masked = maskEmail(email);

    step = 'check_existing';
    const existing = await User.findOne({ email }).select(
      '+passwordHash +emailVerificationLastSentAt'
    );
    if (existing) {
      if (!existing.isVerified) {
        const samePassword = await existing.comparePassword(password);
        if (samePassword) {
          console.log(`[register] Existing unverified account (same password) for ${masked}`);
          return error(
            res,
            'Account already exists and is pending email verification. Please verify your email or request a new OTP.',
            409,
            [{ field: 'email', code: 'VERIFICATION_REQUIRED', message: 'Email verification required.' }]
          );
        }

        if (existing.emailVerificationLastSentAt) {
          const elapsed = Date.now() - existing.emailVerificationLastSentAt.getTime();
          if (elapsed < OTP_RESEND_COOLDOWN_MS) {
            const waitSeconds = Math.ceil((OTP_RESEND_COOLDOWN_MS - elapsed) / 1000);
            return error(
              res,
              `Please wait ${waitSeconds} second${waitSeconds === 1 ? '' : 's'} before requesting a new verification code.`,
              429
            );
          }
        }

        step = 'replace_unverified_otp';
        const freshOtp = generateOtp();
        existing.passwordHash = password;
        existing.emailVerificationOtpHash = await hashOtp(freshOtp);
        existing.emailVerificationOtpExpiresAt = new Date(
          Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000
        );
        existing.emailVerificationOtpAttempts = 0;

        step = 'send_verification_email_existing';
        await sendVerificationOtpEmail(existing.email, freshOtp, OTP_EXPIRY_MINUTES);
        existing.emailVerificationLastSentAt = new Date();
        await existing.save();

        console.log(`[register] Re-issued OTP for unverified account ${masked}`);
        return success(
          res,
          {
            requiresVerification: true,
            email: existing.email,
            expiresInMinutes: OTP_EXPIRY_MINUTES,
            resendCooldownSeconds: Math.ceil(OTP_RESEND_COOLDOWN_MS / 1000),
          },
          'Account created. Please enter the 6-digit verification code sent to your email.',
          201
        );
      }
      console.log(`[register] Email already verified: ${masked}`);
      return error(res, 'Email already in use', 409);
    }

    step = 'hash_otp';
    const otp = generateOtp();
    const otpHash = await hashOtp(otp);

    // passwordHash pre-save hook hashes the value set here
    step = 'save_user';
    const user = new User({
      email,
      passwordHash: password,
      isVerified: false,
      emailVerificationOtpHash: otpHash,
      emailVerificationOtpExpiresAt: new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000),
      emailVerificationOtpAttempts: 0,
      emailVerificationLastSentAt: new Date(),
    });

    await user.save();
    createdUserId = user._id;

    step = 'send_verification_email';
    await sendVerificationOtpEmail(user.email, otp, OTP_EXPIRY_MINUTES);
    console.log(`[register] User created & OTP email sent for ${masked}`);

    return success(
      res,
      {
        requiresVerification: true,
        email: user.email,
        expiresInMinutes: OTP_EXPIRY_MINUTES,
        resendCooldownSeconds: Math.ceil(OTP_RESEND_COOLDOWN_MS / 1000),
      },
      'Account created. Please enter the 6-digit verification code sent to your email.',
      201
    );
  } catch (err) {
    if (createdUserId) {
      await User.findByIdAndDelete(createdUserId).catch((delErr) => {
        console.error('[register] Failed to roll back user after error:', delErr.message);
      });
    }
    if (err.code === 11000) {
      console.warn('[register] Duplicate email race (11000)');
      return error(res, 'Email already in use', 409);
    }
    console.error(`[register] Failed at step="${step}":`, {
      name: err.name,
      code: err.code,
      responseCode: err.responseCode,
      command: err.command,
      message: err.message,
    });
    return error(
      res,
      'Unable to complete registration and send verification email. Please try again.',
      500
    );
  }
}

/**
 * POST /api/auth/verify-email
 * Verifies the 6-digit OTP, marks email verified, and issues auth tokens.
 */
async function verifyEmail(req, res) {
  try {
    const { email, otp } = req.body;

    const user = await User.findOne({ email }).select(
      '+emailVerificationOtpHash +emailVerificationOtpExpiresAt +emailVerificationOtpAttempts +refreshTokenHash'
    );

    if (!user || !user.isActive) {
      return error(res, 'Invalid verification request.', 400);
    }

    if (user.isVerified) {
      return error(res, 'Email is already verified. Please sign in.', 400);
    }

    if (!user.emailVerificationOtpHash || !user.emailVerificationOtpExpiresAt) {
      return error(res, 'No active verification code found. Please request a new OTP.', 400);
    }

    if (user.emailVerificationOtpExpiresAt.getTime() < Date.now()) {
      return error(res, 'Verification code has expired. Please request a new OTP.', 400);
    }

    if ((user.emailVerificationOtpAttempts || 0) >= MAX_OTP_ATTEMPTS) {
      user.emailVerificationOtpHash = null;
      user.emailVerificationOtpExpiresAt = null;
      await user.save();
      return error(
        res,
        'Maximum verification attempts reached. Please request a new OTP.',
        429
      );
    }

    const isMatch = await verifyOtp(otp, user.emailVerificationOtpHash);
    if (!isMatch) {
      const nextAttempts = (user.emailVerificationOtpAttempts || 0) + 1;
      user.emailVerificationOtpAttempts = nextAttempts;

      if (nextAttempts >= MAX_OTP_ATTEMPTS) {
        user.emailVerificationOtpHash = null;
        user.emailVerificationOtpExpiresAt = null;
        await user.save();
        return error(
          res,
          'Maximum verification attempts reached. Please request a new OTP.',
          429
        );
      }

      await user.save();
      const remaining = MAX_OTP_ATTEMPTS - nextAttempts;
      return error(
        res,
        `Invalid verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
        400
      );
    }

    user.isVerified = true;
    user.emailVerificationOtpHash = null;
    user.emailVerificationOtpExpiresAt = null;
    user.emailVerificationOtpAttempts = 0;

    const { accessToken, refreshToken } = user.generateTokens();
    user.refreshTokenHash = await hashRefreshToken(refreshToken);
    user.lastLoginAt = new Date();
    await user.save();

    console.log(`[verifyEmail] Verified user=${maskEmail(user.email)}`);
    return sendTokens(res, { accessToken, refreshToken }, user);
  } catch (err) {
    console.error('[verifyEmail] Error:', err.message);
    return error(res, 'Email verification failed', 500);
  }
}

/**
 * POST /api/auth/resend-otp
 * Generates and emails a fresh 6-digit OTP with cooldown enforcement.
 */
async function resendOtp(req, res) {
  try {
    const { email } = req.body;

    const user = await User.findOne({ email }).select('+emailVerificationLastSentAt');

    if (!user || !user.isActive) {
      return success(
        res,
        {
          email,
          expiresInMinutes: OTP_EXPIRY_MINUTES,
          resendCooldownSeconds: Math.ceil(OTP_RESEND_COOLDOWN_MS / 1000),
        },
        'If an unverified account exists for this email, a new verification code has been sent.'
      );
    }

    if (user.isVerified) {
      return error(res, 'Email is already verified. Please sign in.', 400);
    }

    if (user.emailVerificationLastSentAt) {
      const elapsed = Date.now() - user.emailVerificationLastSentAt.getTime();
      if (elapsed < OTP_RESEND_COOLDOWN_MS) {
        const waitSeconds = Math.ceil((OTP_RESEND_COOLDOWN_MS - elapsed) / 1000);
        return error(
          res,
          `Please wait ${waitSeconds} second${waitSeconds === 1 ? '' : 's'} before requesting a new code.`,
          429
        );
      }
    }

    const otp = generateOtp();
    user.emailVerificationOtpHash = await hashOtp(otp);
    user.emailVerificationOtpExpiresAt = new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000);
    user.emailVerificationOtpAttempts = 0;

    await sendVerificationOtpEmail(user.email, otp, OTP_EXPIRY_MINUTES);
    user.emailVerificationLastSentAt = new Date();
    await user.save();

    return success(
      res,
      {
        email: user.email,
        expiresInMinutes: OTP_EXPIRY_MINUTES,
        resendCooldownSeconds: Math.ceil(OTP_RESEND_COOLDOWN_MS / 1000),
      },
      'A new verification code has been sent to your email.'
    );
  } catch (err) {
    console.error('[resendOtp] Error:', {
      name: err.name,
      code: err.code,
      responseCode: err.responseCode,
      message: err.message,
    });
    return error(res, 'Failed to resend verification code', 500);
  }
}

/**
 * POST /api/auth/login
 */
async function login(req, res) {
  try {
    const { email, password } = req.body;

    // Explicitly select passwordHash (select:false by default)
    const user = await User.findOne({ email }).select('+passwordHash +refreshTokenHash');
    if (!user || !user.isActive) {
      console.warn(`[login] Rejected unknown/inactive user=${maskEmail(email)}`);
      return error(res, 'Invalid credentials', 401);
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      console.warn(`[login] Invalid password for user=${maskEmail(email)}`);
      return error(res, 'Invalid credentials', 401);
    }

    if (!user.isVerified) {
      console.log(`[login] Blocked unverified user=${maskEmail(email)}`);
      return error(
        res,
        'Please verify your email address with the 6-digit OTP before signing in.',
        403,
        [{ field: 'email', code: 'EMAIL_NOT_VERIFIED', message: 'Email verification required.' }]
      );
    }

    const { accessToken, refreshToken } = user.generateTokens();
    user.refreshTokenHash = await hashRefreshToken(refreshToken);
    user.lastLoginAt = new Date();
    await user.save();

    console.log(`[login] Success user=${maskEmail(email)}`);
    return sendTokens(res, { accessToken, refreshToken }, user);
  } catch (err) {
    console.error('[login] Error:', err.message);
    return error(res, 'Login failed', 500);
  }
}

/**
 * POST /api/auth/forgot-password
 * Sends a single-use password reset link if the account exists.
 */
async function forgotPassword(req, res) {
  try {
    const { email } = req.body;
    const genericMessage =
      'If an account with that email exists, a password reset link has been sent.';

    const user = await User.findOne({ email }).select('+resetPasswordLastSentAt');
    if (!user || !user.isActive) {
      return success(res, null, genericMessage);
    }

    if (user.resetPasswordLastSentAt) {
      const elapsed = Date.now() - user.resetPasswordLastSentAt.getTime();
      if (elapsed < RESET_RESEND_COOLDOWN_MS) {
        return success(res, null, genericMessage);
      }
    }

    const rawToken = generateResetToken();
    user.resetPasswordTokenHash = hashResetToken(rawToken);
    user.resetPasswordExpiresAt = new Date(Date.now() + RESET_EXPIRY_MINUTES * 60 * 1000);
    user.resetPasswordAttempts = 0;
    await user.save();

    const resetUrl = buildResetUrl(req, rawToken);
    try {
      await sendPasswordResetEmail(user.email, resetUrl, RESET_EXPIRY_MINUTES);
      user.resetPasswordLastSentAt = new Date();
      await user.save();
    } catch (mailErr) {
      user.resetPasswordTokenHash = null;
      user.resetPasswordExpiresAt = null;
      await user.save().catch(() => {});
      throw mailErr;
    }

    return success(res, null, genericMessage);
  } catch (err) {
    console.error('[forgotPassword] Error:', {
      name: err.name,
      code: err.code,
      responseCode: err.responseCode,
      message: err.message,
    });
    return error(res, 'Unable to process password reset request right now.', 500);
  }
}

/**
 * GET /api/auth/reset-password/validate?token=...
 * Validates a reset token without consuming it.
 */
async function validateResetToken(req, res) {
  try {
    const token = String(req.query.token || '').trim();
    if (!token) {
      return error(res, 'Reset token is required.', 400);
    }

    const tokenHash = hashResetToken(token);
    const user = await User.findOne({ resetPasswordTokenHash: tokenHash }).select(
      '+resetPasswordTokenHash +resetPasswordExpiresAt +resetPasswordAttempts'
    );

    if (!user || !user.isActive) {
      return error(res, 'Invalid or expired password reset link.', 400);
    }

    if (!user.resetPasswordExpiresAt || user.resetPasswordExpiresAt.getTime() < Date.now()) {
      user.resetPasswordTokenHash = null;
      user.resetPasswordExpiresAt = null;
      user.resetPasswordAttempts = 0;
      await user.save();
      return error(res, 'Password reset link has expired. Please request a new one.', 400);
    }

    if ((user.resetPasswordAttempts || 0) >= MAX_RESET_ATTEMPTS) {
      user.resetPasswordTokenHash = null;
      user.resetPasswordExpiresAt = null;
      await user.save();
      return error(res, 'Reset attempt limit exceeded. Please request a new reset link.', 429);
    }

    return success(
      res,
      { valid: true, email: maskEmail(user.email) },
      'Reset token is valid.'
    );
  } catch (err) {
    console.error('validateResetToken error:', err.message);
    return error(res, 'Failed to validate reset token', 500);
  }
}

/**
 * POST /api/auth/reset-password
 * Validates single-use token, updates password, clears token, and invalidates refresh tokens.
 */
async function resetPassword(req, res) {
  try {
    const { token, password } = req.body;
    const tokenHash = hashResetToken(String(token || '').trim());

    const user = await User.findOne({ resetPasswordTokenHash: tokenHash }).select(
      '+passwordHash +resetPasswordTokenHash +resetPasswordExpiresAt +resetPasswordAttempts +refreshTokenHash'
    );

    if (!user || !user.isActive) {
      return error(res, 'Invalid or expired password reset link.', 400);
    }

    if (!user.resetPasswordExpiresAt || user.resetPasswordExpiresAt.getTime() < Date.now()) {
      user.resetPasswordTokenHash = null;
      user.resetPasswordExpiresAt = null;
      user.resetPasswordAttempts = 0;
      await user.save();
      return error(res, 'Password reset link has expired. Please request a new one.', 400);
    }

    if ((user.resetPasswordAttempts || 0) >= MAX_RESET_ATTEMPTS) {
      user.resetPasswordTokenHash = null;
      user.resetPasswordExpiresAt = null;
      await user.save();
      return error(res, 'Reset attempt limit exceeded. Please request a new reset link.', 429);
    }

    const isSamePassword = await user.comparePassword(password);
    if (isSamePassword) {
      const nextAttempts = (user.resetPasswordAttempts || 0) + 1;
      user.resetPasswordAttempts = nextAttempts;
      if (nextAttempts >= MAX_RESET_ATTEMPTS) {
        user.resetPasswordTokenHash = null;
        user.resetPasswordExpiresAt = null;
      }
      await user.save();
      return error(res, 'New password must be different from your current password.', 400);
    }

    user.passwordHash = password; // hashed by pre('save') hook
    user.resetPasswordTokenHash = null;
    user.resetPasswordExpiresAt = null;
    user.resetPasswordAttempts = 0;
    user.refreshTokenHash = null; // Invalidate all existing refresh tokens
    await user.save();

    console.log(`[resetPassword] Password reset completed for user=${maskEmail(user.email)}`);
    return success(
      res,
      null,
      'Password reset successful. Please sign in with your new password.'
    );
  } catch (err) {
    console.error('[resetPassword] Error:', err.message);
    return error(res, 'Failed to reset password', 500);
  }
}

/**
 * POST /api/auth/refresh
 * Body: { refreshToken: string }
 */
async function refresh(req, res) {
  try {
    const { refreshToken } = req.body;
    if (!refreshToken) {
      return error(res, 'Refresh token required', 400);
    }

    const decoded = decodeRefreshToken(refreshToken);
    if (!decoded) {
      return error(res, 'Invalid or expired refresh token', 401);
    }

    const user = await User.findById(decoded.sub).select('+refreshTokenHash');
    if (!user || !user.isActive || !user.refreshTokenHash) {
      return error(res, 'Invalid refresh token', 401);
    }

    if (!user.isVerified) {
      return error(res, 'Email verification required', 403);
    }

    const isValid = await verifyRefreshToken(refreshToken, user.refreshTokenHash);
    if (!isValid) {
      return error(res, 'Invalid refresh token', 401);
    }

    // Rotate: issue new pair
    const tokens = user.generateTokens();
    user.refreshTokenHash = await hashRefreshToken(tokens.refreshToken);
    await user.save();

    console.log(`[refresh] Rotated tokens for user=${user._id}`);
    return sendTokens(res, tokens, user);
  } catch (err) {
    console.error('[refresh] Error:', err.message);
    return error(res, 'Token refresh failed', 500);
  }
}

/**
 * POST /api/auth/logout
 * Invalidates the stored refresh token hash.
 */
async function logout(req, res) {
  try {
    const { refreshToken } = req.body;

    if (refreshToken) {
      const decoded = decodeRefreshToken(refreshToken);
      if (decoded) {
        await User.findByIdAndUpdate(decoded.sub, { refreshTokenHash: null });
      }
    }

    // Also clear cookie if set (match attributes used when setting in production)
    res.clearCookie('refreshToken', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: process.env.NODE_ENV === 'production' ? 'None' : 'Lax',
    });

    return success(res, null, 'Logged out successfully');
  } catch (err) {
    console.error('logout error:', err.message);
    return error(res, 'Logout failed', 500);
  }
}

/**
 * GET /api/auth/me
 * Returns current authenticated user (no sensitive fields).
 */
async function me(req, res) {
  try {
    const user = await User.findById(req.user.id);
    if (!user || !user.isActive) {
      return error(res, 'User not found', 404);
    }

    return success(res, {
      id: user._id,
      email: user.email,
      isVerified: Boolean(user.isVerified),
      isActive: user.isActive,
      lastLoginAt: user.lastLoginAt,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    });
  } catch (err) {
    console.error('me error:', err.message);
    return error(res, 'Failed to fetch user', 500);
  }
}

/**
 * POST /api/auth/change-password
 * Verifies currentPassword, sets newPassword, rotates refresh token, and returns fresh tokens.
 */
async function changePassword(req, res) {
  try {
    const { currentPassword, newPassword } = req.body;

    const user = await User.findById(req.user.id).select('+passwordHash +refreshTokenHash');
    if (!user || !user.isActive) {
      return error(res, 'User not found', 404);
    }

    const isCurrentMatch = await user.comparePassword(currentPassword);
    if (!isCurrentMatch) {
      return error(res, 'Current password is incorrect.', 401);
    }

    const isSame = await user.comparePassword(newPassword);
    if (isSame) {
      return error(res, 'New password must be different from your current password.', 400);
    }

    user.passwordHash = newPassword; // hashed by pre('save') hook
    const { accessToken, refreshToken } = user.generateTokens();
    user.refreshTokenHash = await hashRefreshToken(refreshToken);
    await user.save();

    console.log(`[changePassword] Updated password for user=${maskEmail(user.email)}`);
    return sendTokens(res, { accessToken, refreshToken }, user);
  } catch (err) {
    console.error('[changePassword] Error:', err.message);
    return error(res, 'Failed to update password', 500);
  }
}

module.exports = {
  register,
  verifyEmail,
  resendOtp,
  login,
  forgotPassword,
  validateResetToken,
  resetPassword,
  changePassword,
  refresh,
  logout,
  me,
};
