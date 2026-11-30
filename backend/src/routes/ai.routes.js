'use strict';

const express = require('express');
const router = express.Router();

const { classifyField } = require('../controllers/ai.controller');
const { verifyToken } = require('../middleware/auth');
const { authLimiter } = require('../middleware/rateLimiter');

// POST /api/ai/classify-field (protected + rate limited)
router.post('/classify-field', verifyToken, authLimiter, classifyField);

module.exports = router;
