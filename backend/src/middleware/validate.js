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
    return error(res, summary || 'Validation failed', 422, formatted);
  }

  return next();
}

module.exports = { validate };
