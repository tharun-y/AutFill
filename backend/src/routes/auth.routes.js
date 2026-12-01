'use strict';

const express = require('express');
const router = express.Router();

const {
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
} = require('../controllers/auth.controller');
const {
  registerValidator,
  loginValidator,
  verifyEmailValidator,
  resendOtpValidator,
  forgotPasswordValidator,
  validateResetTokenValidator,
  resetPasswordValidator,
  changePasswordValidator,
} = require('../validators/auth.validators');
const { validate } = require('../middleware/validate');
const { verifyToken } = require('../middleware/auth');
const {
  authLimiter,
  otpResendLimiter,
  passwordResetLimiter,
} = require('../middleware/rateLimiter');

// POST /api/auth/register
router.post('/register', authLimiter, registerValidator, validate, register);

// POST /api/auth/verify-email
router.post('/verify-email', authLimiter, verifyEmailValidator, validate, verifyEmail);

// POST /api/auth/resend-otp
router.post('/resend-otp', otpResendLimiter, resendOtpValidator, validate, resendOtp);

// POST /api/auth/login
router.post('/login', authLimiter, loginValidator, validate, login);

// POST /api/auth/forgot-password
router.post('/forgot-password', passwordResetLimiter, forgotPasswordValidator, validate, forgotPassword);

// GET /api/auth/reset-password/validate
router.get('/reset-password/validate', passwordResetLimiter, validateResetTokenValidator, validate, validateResetToken);

// POST /api/auth/reset-password
router.post('/reset-password', passwordResetLimiter, resetPasswordValidator, validate, resetPassword);

// POST /api/auth/change-password  (protected)
router.post('/change-password', verifyToken, authLimiter, changePasswordValidator, validate, changePassword);

// POST /api/auth/refresh  (no authLimiter — user may be re-authenticating silently)
router.post('/refresh', refresh);

// POST /api/auth/logout
router.post('/logout', logout);

// GET /api/auth/me  (protected)
router.get('/me', verifyToken, me);

module.exports = router;
