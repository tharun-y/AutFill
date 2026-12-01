'use strict';

const nodemailer = require('nodemailer');

let customTransporter = null;

/**
 * Override transporter (used in automated tests without live SMTP traffic).
 * Pass null to restore default Brevo SMTP transporter behavior.
 * @param {object|null} transporter
 */
function setTransporterForTesting(transporter) {
  customTransporter = transporter;
}

/**
 * Validate required SMTP environment variables and build a Nodemailer transporter
 * configured for Brevo SMTP. Credentials are always read from process.env.
 */
function createTransporter() {
  if (customTransporter) return customTransporter;

  const host = process.env.SMTP_HOST || 'smtp-relay.brevo.com';
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (!user || !pass) {
    throw new Error('Email service is not configured. Missing SMTP_USER or SMTP_PASS.');
  }

  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
    auth: {
      user,
      pass,
    },
  });
}

function getFromAddress() {
  return process.env.EMAIL_FROM || process.env.SMTP_USER;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Send a 6-digit email verification OTP via Brevo SMTP.
 * Never logs the OTP value.
 * @param {string} toEmail
 * @param {string} otp
 * @param {number} [expiryMinutes=10]
 */
async function sendVerificationOtpEmail(toEmail, otp, expiryMinutes = 10) {
  const transporter = createTransporter();
  const from = getFromAddress();
  if (!from) {
    throw new Error('Email service is not configured. Missing EMAIL_FROM.');
  }

  const safeOtp = escapeHtml(otp);
  const text = [
    'AutFill - Email Verification',
    '',
    `Your 6-digit verification code is: ${otp}`,
    '',
    `This code expires in ${expiryMinutes} minutes.`,
    'If you did not create an AutFill account, you can safely ignore this email.',
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px 24px; color: #111111; background: #ffffff; border: 1px solid #e5e5e5; border-radius: 8px;">
      <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 24px; border-bottom: 1px solid #e5e5e5; padding-bottom: 16px;">
        <span style="display: inline-block; width: 28px; height: 28px; line-height: 28px; text-align: center; background: #000000; color: #ffffff; font-weight: 700; border-radius: 6px; font-size: 14px;">A</span>
        <strong style="font-size: 16px; letter-spacing: -0.01em;">AutFill</strong>
      </div>
      <h2 style="margin: 0 0 8px; font-size: 18px; font-weight: 600;">Verify your email address</h2>
      <p style="margin: 0 0 20px; font-size: 14px; color: #525252; line-height: 1.5;">
        Use the 6-digit verification code below to activate your AutFill account.
      </p>
      <div style="background: #f5f5f5; border: 1px solid #d4d4d4; border-radius: 6px; padding: 16px; text-align: center; margin-bottom: 20px;">
        <span style="font-family: monospace; font-size: 28px; font-weight: 700; letter-spacing: 6px; color: #000000;">${safeOtp}</span>
      </div>
      <p style="margin: 0 0 8px; font-size: 12px; color: #525252;">
        This code expires in <strong>${expiryMinutes} minutes</strong> and can only be used once.
      </p>
      <p style="margin: 0; font-size: 12px; color: #737373;">
        If you did not request this, you can safely ignore this email.
      </p>
    </div>
  `;

  await transporter.sendMail({
    from,
    to: toEmail,
    subject: 'AutFill — Verify your email address',
    text,
    html,
  });
}

/**
 * Send a single-use password reset link via Brevo SMTP.
 * Never logs the reset URL or token.
 * @param {string} toEmail
 * @param {string} resetUrl
 * @param {number} [expiryMinutes=15]
 */
async function sendPasswordResetEmail(toEmail, resetUrl, expiryMinutes = 15) {
  const transporter = createTransporter();
  const from = getFromAddress();
  if (!from) {
    throw new Error('Email service is not configured. Missing EMAIL_FROM.');
  }

  const safeUrl = escapeHtml(resetUrl);
  const text = [
    'AutFill - Password Reset Request',
    '',
    'We received a request to reset your AutFill account password.',
    `Open the single-use link below to set a new password (valid for ${expiryMinutes} minutes):`,
    resetUrl,
    '',
    'If you did not request a password reset, you can safely ignore this email.',
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px 24px; color: #111111; background: #ffffff; border: 1px solid #e5e5e5; border-radius: 8px;">
      <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 24px; border-bottom: 1px solid #e5e5e5; padding-bottom: 16px;">
        <span style="display: inline-block; width: 28px; height: 28px; line-height: 28px; text-align: center; background: #000000; color: #ffffff; font-weight: 700; border-radius: 6px; font-size: 14px;">A</span>
        <strong style="font-size: 16px; letter-spacing: -0.01em;">AutFill</strong>
      </div>
      <h2 style="margin: 0 0 8px; font-size: 18px; font-weight: 600;">Reset your password</h2>
      <p style="margin: 0 0 20px; font-size: 14px; color: #525252; line-height: 1.5;">
        Click the button below to set a new password for your AutFill account.
      </p>
      <div style="text-align: center; margin-bottom: 20px;">
        <a href="${safeUrl}" style="display: inline-block; background: #000000; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 6px; font-size: 14px; font-weight: 600;">
          Reset Password
        </a>
      </div>
      <p style="margin: 0 0 12px; font-size: 12px; color: #525252; line-height: 1.5;">
        Or copy and paste this link into your browser:<br />
        <a href="${safeUrl}" style="color: #000000; word-break: break-all;">${safeUrl}</a>
      </p>
      <p style="margin: 0 0 8px; font-size: 12px; color: #525252;">
        This link expires in <strong>${expiryMinutes} minutes</strong> and can only be used once.
      </p>
      <p style="margin: 0; font-size: 12px; color: #737373;">
        If you did not request a password reset, no changes have been made to your account.
      </p>
    </div>
  `;

  await transporter.sendMail({
    from,
    to: toEmail,
    subject: 'AutFill — Reset your password',
    text,
    html,
  });
}

module.exports = {
  sendVerificationOtpEmail,
  sendPasswordResetEmail,
  setTransporterForTesting,
};
