'use strict';

// Load environment variables first — before any other module reads process.env
require('dotenv').config();

const { validateEnv } = require('./config/env');
validateEnv(); // throws if required vars are missing

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const morgan = require('morgan');
const cookieParser = require('cookie-parser');

const { connectDB } = require('./config/database');
const { apiLimiter } = require('./middleware/rateLimiter');
const { error } = require('./utils/response');

// Routes
const authRoutes = require('./routes/auth.routes');
const profileRoutes = require('./routes/profile.routes');
const aiRoutes = require('./routes/ai.routes');

const app = express();
app.set('trust proxy', 1);
const PORT = process.env.PORT || 5000;
const isDev = process.env.NODE_ENV !== 'production';

// ─── CORS ─────────────────────────────────────────────────────────────────────
function parseConfiguredExtensionOrigins() {
  const configured = new Set();
  const candidates = [
    process.env.EXTENSION_ID,
    ...(process.env.EXTENSION_IDS || '').split(','),
    process.env.FRONTEND_URL,
  ];

  for (const raw of candidates) {
    const val = String(raw || '').trim();
    if (!val || val === 'chrome-extension://') continue;
    if (val.startsWith('chrome-extension://')) {
      const origin = val.replace(/\/+$/, '');
      if (origin.length > 'chrome-extension://'.length) {
        configured.add(origin);
      }
    } else if (/^[a-p]{32}$/i.test(val)) {
      configured.add(`chrome-extension://${val.toLowerCase()}`);
    }
  }
  return configured;
}

function buildAllowedOrigins() {
  const allowed = new Set();
  const add = (val) => {
    const cleaned = String(val || '').trim().replace(/\/+$/, '');
    if (cleaned && cleaned !== 'chrome-extension://') {
      allowed.add(cleaned);
    }
  };

  add(process.env.FRONTEND_URL);
  add(process.env.APP_BASE_URL);

  if (isDev) {
    add('http://localhost:5173');
    add('http://localhost:3000');
    add('http://localhost:5000');
  }
  return allowed;
}

const configuredExtensionOrigins = parseConfiguredExtensionOrigins();
if (!isDev && configuredExtensionOrigins.size === 0 && process.env.NODE_ENV !== 'test') {
  console.warn(
    '⚠️  EXTENSION_ID is not configured; allowing any chrome-extension:// origin until EXTENSION_ID is set.'
  );
}
if (!isDev && process.env.NODE_ENV !== 'test' && !process.env.BREVO_API_KEY) {
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
    console.warn(
      '⚠️  Email service is not configured (missing BREVO_API_KEY and SMTP_USER/SMTP_PASS). Registration and password reset emails will fail.'
    );
  } else {
    console.warn(
      'ℹ️  Using SMTP for email. Note: Render free web services block outbound SMTP ports (25/465/587); set BREVO_API_KEY to send via HTTPS (port 443).'
    );
  }
}

const corsOptions = {
  origin: (origin, callback) => {
    // Allow requests with no origin (same-origin browser navigation, curl, Postman)
    if (!origin) return callback(null, true);

    const normalizedOrigin = origin.trim().replace(/\/+$/, '');
    const allowedOrigins = buildAllowedOrigins();
    const extOrigins = parseConfiguredExtensionOrigins();

    if (normalizedOrigin.startsWith('chrome-extension://')) {
      // Once extension ID(s) are configured, strictly allow only those extension origins
      if (extOrigins.size > 0) {
        if (extOrigins.has(normalizedOrigin)) {
          return callback(null, true);
        }
        console.warn(`[CORS] Rejected unconfigured extension origin: ${normalizedOrigin}`);
        const corsError = new Error('CORS: extension origin not allowed');
        corsError.status = 403;
        return callback(corsError);
      }
      // Unconfigured fallback (local unpacked dev or initial setup)
      return callback(null, true);
    }

    if (allowedOrigins.has(normalizedOrigin)) return callback(null, true);
    console.warn(`[CORS] Rejected origin: ${normalizedOrigin}`);
    const corsError = new Error('CORS: origin not allowed');
    corsError.status = 403;
    return callback(corsError);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
};

// ─── Middleware ───────────────────────────────────────────────────────────────
app.use(helmet());
app.use(cors(corsOptions));
app.options('*', cors(corsOptions)); // pre-flight for all routes

// Log HTTP requests (skip in test env)
if (process.env.NODE_ENV !== 'test') {
  // 'combined' in production, 'dev' in development
  app.use(morgan(isDev ? 'dev' : 'combined'));
}

app.use(express.json({ limit: '2mb' })); // profile blobs can be moderately large
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// ─── Health check (exempt from rate limiting for platform probes) ──────────────
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Global rate limiter
app.use(apiLimiter);

// ─── Prevent caching of sensitive auth & password-reset responses ─────────────
function noStore(_req, res, next) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  next();
}

// ─── Hosted Password Reset Page (for email reset links) ───────────────────────
app.get('/reset-password', noStore, (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'reset-password.html'));
});

app.get('/reset-password.js', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'reset-password.js'));
});

// ─── API Routes ───────────────────────────────────────────────────────────────
app.use('/api/auth', noStore, authRoutes);
app.use('/api/profile', profileRoutes);
app.use('/api/ai', aiRoutes);

// ─── 404 Handler ─────────────────────────────────────────────────────────────
app.use((_req, res) => {
  return error(res, 'Route not found', 404);
});

// ─── Global Error Handler ─────────────────────────────────────────────────────
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  // Never expose stack traces in production
  const message = isDev ? err.message : err.status === 403 ? err.message : 'Internal server error';
  console.error(`[server] Unhandled error on ${req.method} ${req.originalUrl}:`, isDev ? err : err.message);
  return error(res, message, err.status || 500);
});

// ─── Bootstrap ───────────────────────────────────────────────────────────────
async function bootstrap() {
  try {
    await connectDB();
    app.listen(PORT, () => {
      const emailMode = process.env.BREVO_API_KEY
        ? 'brevo-https-api'
        : process.env.SMTP_USER && process.env.SMTP_PASS
        ? `smtp(${process.env.SMTP_HOST || 'smtp-relay.brevo.com'}:${process.env.SMTP_PORT || 587})`
        : 'unconfigured';
      console.log(
        `🚀 AutFill backend running on port ${PORT} [${process.env.NODE_ENV}] email=${emailMode} appBaseUrl=${process.env.APP_BASE_URL || '(unset)'} extOrigins=${configuredExtensionOrigins.size}`
      );
    });
  } catch (err) {
    console.error('❌ Failed to start server:', err.message);
    process.exit(1);
  }
}

if (require.main === module) {
  bootstrap();
}

module.exports = app; // exported for testing
