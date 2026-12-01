'use strict';

const { validationResult } = require('express-validator');
const { error } = require('../utils/response');

/**
 * Middleware that reads express-validator results and short-circuits
 * the request with a 422 if any validation errors are present.
 */
function validate(req, res, next) {
  const errors = validationResult(req);

  if (!errors.isEmpty()) {
    const formatted = errors.array().map((e) => ({
      field: e.path || e.param,
      message: e.msg,
    }));
    const summary = formatted.map((e) => e.message).join(' ');
    console.warn(`[validate] 422 on ${req.method || ''} ${req.originalUrl || ''}: fields=${formatted.map((e) => e.field).join(',')}`);
    return error(res, summary || 'Validation failed', 422, formatted);
  }

  return next();
}

module.exports = { validate };
