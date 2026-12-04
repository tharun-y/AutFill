'use strict';

const mongoose = require('mongoose');

/**
 * Shared "form field -> profile path" mappings, reused by all users.
 * Holds NO profile values, NO user ids and NO website: only a field
 * fingerprint and profile paths.
 */
const fieldMappingSchema = new mongoose.Schema(
  {
    fingerprint: { type: String, required: true, unique: true },
    label: String, // helps you find and delete a wrong mapping
    profileFields: [String], // empty = "no profile field matches"
    operation: { type: String, default: 'direct' },
    separator: String,
    confidence: Number,
    optionAliases: { type: mongoose.Schema.Types.Mixed },
    hits: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true, minimize: false }
);

// MongoDB removes expired mappings by itself, so they get learned again
fieldMappingSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('FieldMapping', fieldMappingSchema);