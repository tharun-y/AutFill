'use strict';

const express = require('express');
const router = express.Router();

const { classifyField } = require('../controllers/ai.controller');
const { verifyToken } = require('../middleware/auth');
const { aiLimiter } = require('../middleware/rateLimiter');

// POST /api/ai/classify-field (protected + dedicated AI rate limiter)
router.post('/classify-field', verifyToken, aiLimiter, classifyField);

module.exports = router;
