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
    const { encryptedData, version, baseVersion, dataHash, lastModified, deviceId } = req.body;
    const hasBaseVersion = typeof baseVersion === 'number' && !Number.isNaN(baseVersion);

    const existing = await Profile.findOne({ userId });

    if (!existing) {
      if (hasBaseVersion && baseVersion > 0) {
        return error(
          res,
          'Conflict: cloud profile version mismatch. Refresh your profile before syncing.',
          409,
          { serverVersion: 0, clientBaseVersion: baseVersion }
        );
      }

      try {
        const created = await Profile.findOneAndUpdate(
          { userId },
          {
            userId,
            encryptedData,
            dataHash: dataHash || undefined,
            version: 1,
            lastModified: lastModified || new Date(),
            syncedAt: new Date(),
            deviceId: deviceId || undefined,
          },
          { upsert: true, new: true, runValidators: true }
        );

        console.log(`[profile] Created cloud profile user=${userId} version=${created.version}`);
        return success(
          res,
          { version: created.version, syncedAt: created.syncedAt },
          'Profile synced successfully'
        );
      } catch (createErr) {
        if (createErr.code === 11000) {
          const latest = await Profile.findOne({ userId });
          return error(
            res,
            'Conflict: a newer profile was already created on another device.',
            409,
            { serverVersion: latest?.version || 1, clientBaseVersion: hasBaseVersion ? baseVersion : 0 }
          );
        }
        throw createErr;
      }
    }

    // Optimistic concurrency conflict check
    if (hasBaseVersion) {
      if (baseVersion !== existing.version) {
        return error(
          res,
          'Conflict: a newer version exists on the server. Fetch the latest profile first.',
          409,
          { serverVersion: existing.version, clientBaseVersion: baseVersion }
        );
      }
    } else if (version < existing.version) {
      return error(
        res,
        'Conflict: a newer version exists on the server. Fetch the latest profile first.',
        409,
        { serverVersion: existing.version, clientVersion: version }
      );
    }

    const nextVersion = existing.version + 1;

    // Atomic conditional update matching the exact version we verified above
    const profile = await Profile.findOneAndUpdate(
      { userId, version: existing.version },
      {
        userId,
        encryptedData,
        dataHash: dataHash || undefined,
        version: nextVersion,
        lastModified: lastModified || new Date(),
        syncedAt: new Date(),
        deviceId: deviceId || undefined,
      },
      { new: true, runValidators: true }
    );

    if (!profile) {
      const latest = await Profile.findOne({ userId });
      return error(
        res,
        'Conflict: a concurrent update modified your profile on another device.',
        409,
        { serverVersion: latest?.version || nextVersion, clientBaseVersion: hasBaseVersion ? baseVersion : version }
      );
    }

    console.log(`[profile] Synced user=${userId} version=${profile.version}`);
    return success(
      res,
      { version: profile.version, syncedAt: profile.syncedAt },
      'Profile synced successfully'
    );
  } catch (err) {
    console.error('[profile] Sync error:', err.message);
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
      console.log(`[profile] Fetch miss (404) user=${userId}`);
      return error(res, 'No profile found', 404);
    }

    console.log(`[profile] Fetched user=${userId} version=${profile.version}`);
    return success(res, {
      encryptedData: profile.encryptedData,
      dataHash: profile.dataHash,
      version: profile.version,
      lastModified: profile.lastModified,
      syncedAt: profile.syncedAt,
      deviceId: profile.deviceId,
    });
  } catch (err) {
    console.error('[profile] Fetch error:', err.message);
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
      console.log(`[profile] Delete miss (404) user=${userId}`);
      return error(res, 'No profile found to delete', 404);
    }

    console.log(`[profile] Deleted cloud profile user=${userId}`);
    return success(res, null, 'Profile deleted successfully');
  } catch (err) {
    console.error('[profile] Delete error:', err.message);
    return error(res, 'Failed to delete profile', 500);
  }
}

module.exports = { sync, fetch, deleteProfile };
