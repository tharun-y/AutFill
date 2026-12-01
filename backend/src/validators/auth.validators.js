'use strict';

const { body, query } = require('express-validator');

function emailChain() {
  return body('email')
    .trim()
    .isEmail()
    .withMessage('Please enter a valid email address.')
    .normalizeEmail({ gmail_remove_dots: false });
}

function strongPasswordChain(field = 'password') {
  return body(field)
    .isLength({ min: 8 })
    .withMessage('Password must be at least 8 characters.')
    .matches(/[A-Z]/)
    .withMessage('Password must contain at least one uppercase letter.')
    .matches(/[a-z]/)
    .withMessage('Password must contain at least one lowercase letter.')
    .matches(/[0-9]/)
    .withMessage('Password must contain at least one number.')
    .matches(/[^A-Za-z0-9]/)
    .withMessage('Password must contain at least one special character.');
}

/**
 * Validator chain for POST /api/auth/register
 */
const registerValidator = [emailChain(), strongPasswordChain()];

/**
 * Validator chain for POST /api/auth/login
 */
const loginValidator = [
  emailChain(),
  body('password').notEmpty().withMessage('Password is required.'),
];

/**
 * Validator chain for POST /api/auth/verify-email
 */
const verifyEmailValidator = [
  emailChain(),
  body('otp')
    .trim()
    .matches(/^\d{6}$/)
    .withMessage('Please enter the 6-digit verification code.'),
];

/**
 * Validator chain for POST /api/auth/resend-otp
 */
const resendOtpValidator = [emailChain()];

/**
 * Validator chain for POST /api/auth/forgot-password
 */
const forgotPasswordValidator = [emailChain()];

/**
 * Validator chain for GET /api/auth/reset-password/validate
 */
const validateResetTokenValidator = [
  query('token')
    .trim()
    .notEmpty()
    .withMessage('Reset token is required.'),
];

/**
 * Validator chain for POST /api/auth/reset-password
 */
const resetPasswordValidator = [
  body('token')
    .trim()
    .isLength({ min: 32 })
    .withMessage('Invalid or missing reset token.'),
  strongPasswordChain(),
];

/**
 * Validator chain for POST /api/auth/change-password
 */
const changePasswordValidator = [
  body('currentPassword')
    .notEmpty()
    .withMessage('Current password is required.'),
  strongPasswordChain('newPassword'),
];

module.exports = {
  registerValidator,
  loginValidator,
  verifyEmailValidator,
  resendOtpValidator,
  forgotPasswordValidator,
  validateResetTokenValidator,
  resetPasswordValidator,
  changePasswordValidator,
};
