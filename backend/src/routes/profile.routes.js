'use strict';

const express = require('express');
const router = express.Router();

const { sync, fetch, deleteProfile } = require('../controllers/profile.controller');
const { syncValidator } = require('../validators/profile.validators');
const { validate } = require('../middleware/validate');
const { verifyToken } = require('../middleware/auth');

// All profile routes require authentication
router.use(verifyToken);

// POST /api/profile/sync
router.post('/sync', syncValidator, validate, sync);

// GET /api/profile/fetch
router.get('/fetch', fetch);

// DELETE /api/profile
router.delete('/', deleteProfile);

module.exports = router;
