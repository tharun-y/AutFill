'use strict';

const Profile = require('../models/Profile');
const { success, error } = require('../utils/response');

/**
 * POST /api/profile/sync
 * Save (upsert) the encrypted profile blob for the authenticated user.
 *
 * The server never inspects encryptedData — it is an opaque encrypted blob.
 * Conflict detection: client must send the current version; server increments it.
 */
async function sync(req, res) {
  try {
    const userId = req.user.id;
    const { encryptedData, version, dataHash, lastModified, deviceId } = req.body;

    // Optimistic concurrency check
    const existing = await Profile.findOne({ userId });
    if (existing && version < existing.version) {
      return error(
        res,
        'Conflict: a newer version exists on the server. Fetch the latest profile first.',
        409,
        { serverVersion: existing.version, clientVersion: version }
      );
    }

    const nextVersion = existing ? existing.version + 1 : 1;

    const profile = await Profile.findOneAndUpdate(
      { userId },
      {
        userId,
        encryptedData,
        dataHash: dataHash || undefined,
        version: nextVersion,
        lastModified: lastModified || new Date(),
        syncedAt: new Date(),
        deviceId: deviceId || undefined,
      },
      { upsert: true, new: true, runValidators: true }
    );

    return success(
      res,
      { version: profile.version, syncedAt: profile.syncedAt },
      'Profile synced successfully'
    );
  } catch (err) {
    console.error('profile sync error:', err.message);
    return error(res, 'Failed to sync profile', 500);
  }
}

/**
 * GET /api/profile/fetch
 * Return the stored encrypted profile blob for the authenticated user.
 */
async function fetch(req, res) {
  try {
    const userId = req.user.id;

    const profile = await Profile.findOne({ userId });
    if (!profile) {
      return error(res, 'No profile found', 404);
    }

    return success(res, {
      encryptedData: profile.encryptedData,
      dataHash: profile.dataHash,
      version: profile.version,
      lastModified: profile.lastModified,
      syncedAt: profile.syncedAt,
      deviceId: profile.deviceId,
    });
  } catch (err) {
    console.error('profile fetch error:', err.message);
    return error(res, 'Failed to fetch profile', 500);
  }
}

/**
 * DELETE /api/profile
 * Delete the user's profile (GDPR right to erasure).
 */
async function deleteProfile(req, res) {
  try {
    const userId = req.user.id;
    const result = await Profile.findOneAndDelete({ userId });

    if (!result) {
      return error(res, 'No profile found to delete', 404);
    }

    return success(res, null, 'Profile deleted successfully');
  } catch (err) {
    console.error('profile delete error:', err.message);
    return error(res, 'Failed to delete profile', 500);
  }
}

module.exports = { sync, fetch, deleteProfile };
