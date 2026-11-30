'use strict';

const express = require('express');
const router = express.Router();

const { register, login, refresh, logout, me } = require('../controllers/auth.controller');
const { registerValidator, loginValidator } = require('../validators/auth.validators');
const { validate } = require('../middleware/validate');
const { verifyToken } = require('../middleware/auth');
const { authLimiter } = require('../middleware/rateLimiter');

// POST /api/auth/register
router.post('/register', authLimiter, registerValidator, validate, register);

// POST /api/auth/login
router.post('/login', authLimiter, loginValidator, validate, login);

// POST /api/auth/refresh  (no authLimiter — user may be re-authenticating silently)
router.post('/refresh', refresh);

// POST /api/auth/logout
router.post('/logout', logout);

// GET /api/auth/me  (protected)
router.get('/me', verifyToken, me);

module.exports = router;
