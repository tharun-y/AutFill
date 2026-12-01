'use strict';

const { body } = require('express-validator');

/**
 * Validator chain for POST /api/profile/sync
 */
const syncValidator = [
  body('encryptedData')
    .notEmpty()
    .withMessage('encryptedData is required')
    .isString()
    .withMessage('encryptedData must be a string'),

  body('version')
    .notEmpty()
    .withMessage('version is required')
    .isInt({ min: 1 })
    .withMessage('version must be a positive integer')
    .toInt(),

  body('baseVersion')
    .optional()
    .isInt({ min: 0 })
    .withMessage('baseVersion must be a non-negative integer')
    .toInt(),

  body('dataHash')
    .optional()
    .isString()
    .withMessage('dataHash must be a string'),

  body('lastModified')
    .optional()
    .isISO8601()
    .withMessage('lastModified must be a valid ISO 8601 date')
    .toDate(),

  body('deviceId')
    .optional()
    .isString()
    .trim()
    .isLength({ max: 128 })
    .withMessage('deviceId must be a string with max 128 characters'),
];

module.exports = { syncValidator };
