'use strict';

const User = require('../models/User');
const { hashRefreshToken, verifyRefreshToken, decodeRefreshToken } = require('../services/auth.service');
const { success, error } = require('../utils/response');

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Set refresh token as httpOnly cookie (production) AND include in response
 * body (required for Chrome extensions which cannot reliably send cross-origin
 * cookies).
 */
function sendTokens(res, { accessToken, refreshToken }, user, statusCode = 200) {
  // httpOnly cookie for browsers (SameSite=None for cross-origin extension use)
  if (process.env.NODE_ENV === 'production') {
    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      secure: true,
      sameSite: 'None',
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days in ms
    });
  }

  return success(
    res,
    {
      accessToken,
      // NOTE: Refresh token is intentionally returned in the response body
      // because Chrome extensions cannot reliably use httpOnly cookies across
      // origins. Store this token securely using chrome.storage.local (encrypted).
      refreshToken,
      user: {
        id: user._id,
        email: user.email,
        createdAt: user.createdAt,
      },
    },
    'Authentication successful',
    statusCode
  );
}

// ─── Controllers ─────────────────────────────────────────────────────────────

/**
 * POST /api/auth/register
 */
async function register(req, res) {
  try {
    const { email, password } = req.body;

    const existing = await User.findOne({ email });
    if (existing) {
      return error(res, 'Email already in use', 409);
    }

    // passwordHash pre-save hook hashes the value set here
    const user = new User({ email, passwordHash: password });
    const { accessToken, refreshToken } = user.generateTokens();

    // Store hashed refresh token
    user.refreshTokenHash = await hashRefreshToken(refreshToken);
    user.lastLoginAt = new Date();
    await user.save();

    return sendTokens(res, { accessToken, refreshToken }, user, 201);
  } catch (err) {
    console.error('register error:', err.message);
    return error(res, 'Registration failed', 500);
  }
}

/**
 * POST /api/auth/login
 */
async function login(req, res) {
  try {
    const { email, password } = req.body;

    // Explicitly select passwordHash (select:false by default)
    const user = await User.findOne({ email }).select('+passwordHash +refreshTokenHash');
    if (!user || !user.isActive) {
      return error(res, 'Invalid credentials', 401);
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return error(res, 'Invalid credentials', 401);
    }

    const { accessToken, refreshToken } = user.generateTokens();
    user.refreshTokenHash = await hashRefreshToken(refreshToken);
    user.lastLoginAt = new Date();
    await user.save();

    return sendTokens(res, { accessToken, refreshToken }, user);
  } catch (err) {
    console.error('login error:', err.message);
    return error(res, 'Login failed', 500);
  }
}

/**
 * POST /api/auth/refresh
 * Body: { refreshToken: string }
 */
async function refresh(req, res) {
  try {
    const { refreshToken } = req.body;
    if (!refreshToken) {
      return error(res, 'Refresh token required', 400);
    }

    const decoded = decodeRefreshToken(refreshToken);
    if (!decoded) {
      return error(res, 'Invalid or expired refresh token', 401);
    }

    const user = await User.findById(decoded.sub).select('+refreshTokenHash');
    if (!user || !user.isActive || !user.refreshTokenHash) {
      return error(res, 'Invalid refresh token', 401);
    }

    const isValid = await verifyRefreshToken(refreshToken, user.refreshTokenHash);
    if (!isValid) {
      return error(res, 'Invalid refresh token', 401);
    }

    // Rotate: issue new pair
    const tokens = user.generateTokens();
    user.refreshTokenHash = await hashRefreshToken(tokens.refreshToken);
    await user.save();

    return sendTokens(res, tokens, user);
  } catch (err) {
    console.error('refresh error:', err.message);
    return error(res, 'Token refresh failed', 500);
  }
}

/**
 * POST /api/auth/logout
 * Invalidates the stored refresh token hash.
 */
async function logout(req, res) {
  try {
    const { refreshToken } = req.body;

    if (refreshToken) {
      const decoded = decodeRefreshToken(refreshToken);
      if (decoded) {
        await User.findByIdAndUpdate(decoded.sub, { refreshTokenHash: null });
      }
    }

    // Also clear cookie if set
    res.clearCookie('refreshToken');

    return success(res, null, 'Logged out successfully');
  } catch (err) {
    console.error('logout error:', err.message);
    return error(res, 'Logout failed', 500);
  }
}

/**
 * GET /api/auth/me
 * Returns current authenticated user (no sensitive fields).
 */
async function me(req, res) {
  try {
    const user = await User.findById(req.user.id);
    if (!user || !user.isActive) {
      return error(res, 'User not found', 404);
    }

    return success(res, {
      id: user._id,
      email: user.email,
      isActive: user.isActive,
      lastLoginAt: user.lastLoginAt,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    });
  } catch (err) {
    console.error('me error:', err.message);
    return error(res, 'Failed to fetch user', 500);
  }
}

module.exports = { register, login, refresh, logout, me };
