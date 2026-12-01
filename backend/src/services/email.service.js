'use strict';

const https = require('https');
const nodemailer = require('nodemailer');

let customTransporter = null;
let customBrevoSender = null;

/**
 * Override transporter (used in automated tests without live SMTP traffic).
 * Pass null to restore default Brevo SMTP/API behavior.
 * @param {object|null} transporter
 */
function setTransporterForTesting(transporter) {
  customTransporter = transporter;
}

/**
 * Override Brevo HTTPS sender (used in automated tests without live network calls).
 * @param {Function|null} fn
 */
function setBrevoSenderForTesting(fn) {
  customBrevoSender = fn;
}

function parseSender(fromHeader) {
  const raw = String(fromHeader || '').trim();
  const match = raw.match(/^(.+?)\s*<([^>]+)>$/);
  if (match) {
    return {
      name: match[1].trim().replace(/^["']|["']$/g, '') || 'AutFill',
      email: match[2].trim(),
    };
  }
  return { name: 'AutFill', email: raw };
}

function getBrevoApiKey() {
  const explicit = (process.env.BREVO_API_KEY || '').trim();
  if (explicit && explicit !== 'your-brevo-api-key') {
    return explicit;
  }
  const smtpPass = (process.env.SMTP_PASS || '').trim();
  if (smtpPass.startsWith('xkeysib-')) {
    return smtpPass;
  }
  return '';
}

function postBrevoEmail(apiKey, payload) {
  if (customBrevoSender) {
    return customBrevoSender(apiKey, payload);
  }

  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = https.request(
      {
        hostname: 'api.brevo.com',
        path: '/v3/smtp/email',
        method: 'POST',
        timeout: 10000,
        headers: {
          'api-key': apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
      },
      (resp) => {
        let data = '';
        resp.on('data', (chunk) => {
          data += chunk;
        });
        resp.on('end', () => {
          if (resp.statusCode && resp.statusCode >= 200 && resp.statusCode < 300) {
            return resolve(data ? JSON.parse(data) : {});
          }
          let detail = data;
          try {
            const parsed = JSON.parse(data);
            detail = parsed.message || data;
          } catch {
            // keep raw string
          }
          reject(new Error(`Brevo API error (HTTP ${resp.statusCode}): ${detail}`));
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Brevo API request timed out'));
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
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
    throw new Error(
      'Email service is not configured. Set BREVO_API_KEY (recommended on Render) or SMTP_USER + SMTP_PASS.'
    );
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

async function deliverEmail({ to, subject, text, html }) {
  const from = getFromAddress();
  if (!from) {
    console.error('[email] Missing EMAIL_FROM and SMTP_USER');
    throw new Error('Email service is not configured. Missing EMAIL_FROM.');
  }

  if (customTransporter) {
    await customTransporter.sendMail({ from, to, subject, text, html });
    return;
  }

  const recipientDomain = String(to || '').split('@')[1] || 'unknown';
  const brevoApiKey = getBrevoApiKey();
  if (brevoApiKey) {
    const sender = parseSender(from);
    if (!sender.email || !sender.email.includes('@')) {
      console.error('[email] Invalid EMAIL_FROM address format');
      throw new Error('EMAIL_FROM must contain a valid verified sender email address.');
    }
    console.log(`[email] Sending via Brevo HTTPS API (sender=${sender.email}, toDomain=${recipientDomain}, subject="${subject}")`);
    try {
      const resp = await postBrevoEmail(brevoApiKey, {
        sender,
        to: [{ email: to }],
        subject,
        textContent: text,
        htmlContent: html,
      });
      console.log(`[email] Brevo HTTPS API accepted message (messageId=${resp?.messageId || 'n/a'})`);
    } catch (err) {
      console.error('[email] Brevo HTTPS API failed:', {
        message: err.message,
        code: err.code,
      });
      throw err;
    }
    return;
  }

  const host = process.env.SMTP_HOST || 'smtp-relay.brevo.com';
  const port = Number(process.env.SMTP_PORT || 587);
  console.log(`[email] Sending via SMTP (host=${host}, port=${port}, toDomain=${recipientDomain}, subject="${subject}")`);
  try {
    const transporter = createTransporter();
    const info = await transporter.sendMail({ from, to, subject, text, html });
    console.log(`[email] SMTP sent successfully (messageId=${info?.messageId || 'n/a'})`);
  } catch (err) {
    console.error('[email] SMTP send failed:', {
      host,
      port,
      code: err.code,
      responseCode: err.responseCode,
      command: err.command,
      message: err.message,
    });
    throw err;
  }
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

  await deliverEmail({
    to: toEmail,
    subject: 'AutFill — Verify your email address',
    text,
    html,
  });
}

/**
 * Send a single-use password reset link via Brevo SMTP or Brevo HTTPS API.
 * Never logs the reset URL or token.
 * @param {string} toEmail
 * @param {string} resetUrl
 * @param {number} [expiryMinutes=15]
 */
async function sendPasswordResetEmail(toEmail, resetUrl, expiryMinutes = 15) {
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

  await deliverEmail({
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
  setBrevoSenderForTesting,
  parseSender,
};
