'use strict';

const mongoose = require('mongoose');

const profileSchema = new mongoose.Schema(
  {
    // One profile blob per user
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
      index: true,
    },

    /**
     * AES-256-GCM encrypted profile blob produced by the Chrome extension.
     * The server NEVER decrypts this — it is an opaque string.
     * Format (decided by extension): base64(iv + authTag + ciphertext)
     */
    encryptedData: {
      type: String,
      required: [true, 'encryptedData is required'],
    },

    /**
     * SHA-256 hash of the plaintext profile JSON, computed client-side
     * before encryption. Used by the client to detect tampering after
     * decryption without server involvement.
     */
    dataHash: {
      type: String,
    },

    /**
     * Monotonically increasing version number.
     * Client must send the latest known version; server increments before saving.
     * Used for optimistic concurrency / conflict detection.
     */
    version: {
      type: Number,
      default: 1,
      min: 1,
    },

    /** Date the profile data was last modified on the client. */
    lastModified: {
      type: Date,
    },

    /** Date the profile was last synced to this server. */
    syncedAt: {
      type: Date,
    },

    /** Identifier of the device that last wrote this profile. */
    deviceId: {
      type: String,
      trim: true,
    },
  },
  {
    timestamps: true, // createdAt, updatedAt
  }
);

const Profile = mongoose.model('Profile', profileSchema);
module.exports = Profile;
