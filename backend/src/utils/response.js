'use strict';

/**
 * Utility helpers for consistent API responses.
 */

/**
 * Send a successful JSON response.
 * @param {import('express').Response} res
 * @param {*} data - Payload to include under "data"
 * @param {string} [message='Success']
 * @param {number} [status=200]
 */
function success(res, data = null, message = 'Success', status = 200) {
  return res.status(status).json({
    success: true,
    message,
    data,
  });
}

/**
 * Send an error JSON response.
 * @param {import('express').Response} res
 * @param {string} [message='An error occurred']
 * @param {number} [status=500]
 * @param {*} [errors=null] - Validation errors or additional context
 */
function error(res, message = 'An error occurred', status = 500, errors = null) {
  const body = {
    success: false,
    message,
  };
  if (errors !== null) {
    body.errors = errors;
  }
  return res.status(status).json(body);
}

module.exports = { success, error };
