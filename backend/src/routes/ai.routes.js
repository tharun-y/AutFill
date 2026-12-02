'use strict';

const express = require('express');
const router = express.Router();

const { classifyField, matchFieldsBatch } = require('../controllers/ai.controller');
const { verifyToken } = require('../middleware/auth');
const { aiLimiter } = require('../middleware/rateLimiter');

// POST /api/ai/classify-field (protected + dedicated AI rate limiter)
router.post('/classify-field', verifyToken, aiLimiter, classifyField);

// POST /api/ai/match-fields (batched contextual matching via Groq)
router.post('/match-fields', verifyToken, aiLimiter, matchFieldsBatch);

module.exports = router;
