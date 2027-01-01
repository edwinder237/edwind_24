/**
 * Encryption utilities for sensitive cookie data
 * Uses AES-256-GCM for authenticated encryption
 */

import crypto from 'crypto';
import { keyFor } from '../auth/sessionKeys.js';
import { logFailure } from '../errors/errorLog.js';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 16;
const AUTH_TAG_LENGTH = 16;

/** Each cookie has a key of its own (auth/sessionKeys.js) */
function encryptionKey(job) {
  const key = keyFor(job);
  if (!key) throw Object.assign(new Error('No key for a cookie'), { code: 'NO_KEY' });
  return key;
}

/**
 * Encrypt data for cookie storage
 * @param {Object} data - Plain object to encrypt
 * @param {'organization'|'signup'|'arrival'} [job] - Which cookie it is for
 * @returns {string} Base64-encoded encrypted string
 */
export function encrypt(data, job = 'organization') {
  try {
    const key = encryptionKey(job);
    const iv = crypto.randomBytes(IV_LENGTH);

    const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

    const plaintext = JSON.stringify(data);
    let encrypted = cipher.update(plaintext, 'utf8', 'base64');
    encrypted += cipher.final('base64');

    const authTag = cipher.getAuthTag();

    // Format: iv:authTag:encrypted
    const combined = [
      iv.toString('base64'),
      authTag.toString('base64'),
      encrypted
    ].join(':');

    return Buffer.from(combined).toString('base64');
  } catch (error) {
    logFailure('Encryption error:', error);
    throw new Error('Failed to encrypt data');
  }
}

/** The log has the code, not the message */
const unknownFormat = () => Object.assign(new Error('Invalid encrypted data format'), { code: 'encrypted_data_format' });

/**
 * Decrypt cookie data
 * @param {string} encryptedData - Base64-encoded encrypted string
 * @param {'organization'|'signup'|'arrival'} [job] - Which cookie it comes from
 * @returns {Object} Decrypted data object
 */
export function decrypt(encryptedData, job = 'organization') {
  try {
    const key = encryptionKey(job);

    // Decode from base64
    const combined = Buffer.from(encryptedData, 'base64').toString('utf8');
    const [ivB64, authTagB64, encrypted] = combined.split(':');

    if (!ivB64 || !authTagB64 || !encrypted) {
      throw unknownFormat();
    }

    const iv = Buffer.from(ivB64, 'base64');
    const authTag = Buffer.from(authTagB64, 'base64');

    // A shorter tag is easier to guess, and not every version of Node refuses it by itself
    if (authTag.length !== AUTH_TAG_LENGTH) {
      throw unknownFormat();
    }

    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
    decipher.setAuthTag(authTag);

    let decrypted = decipher.update(encrypted, 'base64', 'utf8');
    decrypted += decipher.final('utf8');

    return JSON.parse(decrypted);
  } catch (error) {
    logFailure('Decryption error:', error);
    throw new Error('Failed to decrypt data');
  }
}

/**
 * Hash data (one-way, for comparison)
 * @param {string} data - Data to hash
 * @returns {string} Hex-encoded hash
 */
export function hash(data) {
  return crypto
    .createHash('sha256')
    .update(data)
    .digest('hex');
}

/**
 * Generate secure random token
 * @param {number} length - Length in bytes (default 32)
 * @returns {string} Hex-encoded random token
 */
export function generateToken(length = 32) {
  return crypto.randomBytes(length).toString('hex');
}
