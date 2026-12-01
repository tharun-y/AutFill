'use strict';

const jwt = require('jsonwebtoken');
const { error } = require('../utils/response');

/**
 * verifyToken middleware
 * Extracts Bearer token from Authorization header, verifies it,
 * and attaches decoded payload to req.user.
 */
function verifyToken(req, res, next) {
  const authHeader = req.headers['authorization'];

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    console.warn('[auth] Rejected request: missing Bearer token');
    return error(res, 'No token provided', 401);
  }

  const token = authHeader.slice(7); // Remove "Bearer " prefix

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ['HS256'],
    });
    if (decoded.tokenType === 'refresh') {
      console.warn('[auth] Rejected refresh token used as access token');
      return error(res, 'Invalid token type', 401, { code: 'INVALID_TOKEN' });
    }
    req.user = { id: decoded.sub, email: decoded.email };
    return next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      console.warn('[auth] Access token expired');
      return error(res, 'Access token expired', 401, { code: 'TOKEN_EXPIRED' });
    }
    if (err.name === 'JsonWebTokenError') {
      console.warn('[auth] Invalid access token:', err.message);
      return error(res, 'Invalid token', 401, { code: 'INVALID_TOKEN' });
    }
    console.error('[auth] Token verification error:', err.message);
    return error(res, 'Token verification failed', 401);
  }
}

module.exports = { verifyToken };
