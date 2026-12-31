/**
 * Encryption for the organisation cookie
 * Uses AES-256-GCM for authenticated encryption
 */

import crypto from 'crypto';
import { getSessionKeys } from '../auth/sessionKeys.js';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 16;
const AUTH_TAG_LENGTH = 16;

/**
 * The encryption key: the one the session keys module made for this job.
 * It is made once per process, so nothing is derived here per call.
 *
 * @param {Object} [env] - Environment variables (tests)
 */
function getEncryptionKey(env) {
  const keys = getSessionKeys(env);

  if (!keys) {
    throw new Error('Session keys are not configured');
  }

  return keys.organisationCookie;
}

/**
 * Encrypt data for cookie storage
 * @param {Object} data - Plain object to encrypt
 * @param {Object} [options] - { env } for tests
 * @returns {string} Base64-encoded encrypted string
 */
export function encrypt(data, { env = process.env } = {}) {
  try {
    const key = getEncryptionKey(env);
    const iv = crypto.randomBytes(IV_LENGTH);

    const cipher = crypto.createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });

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
    console.error('Encryption error:', error);
    throw new Error('Failed to encrypt data');
  }
}

/**
 * Decrypt cookie data
 * @param {string} encryptedData - Base64-encoded encrypted string
 * @param {Object} [options] - { env } for tests
 * @returns {Object} Decrypted data object
 */
export function decrypt(encryptedData, { env = process.env } = {}) {
  try {
    const key = getEncryptionKey(env);

    // Decode from base64
    const combined = Buffer.from(encryptedData, 'base64').toString('utf8');
    const [ivB64, authTagB64, encrypted] = combined.split(':');

    if (!ivB64 || !authTagB64 || !encrypted) {
      throw new Error('Invalid encrypted data format');
    }

    const iv = Buffer.from(ivB64, 'base64');
    const authTag = Buffer.from(authTagB64, 'base64');

    // Both have one length
    if (iv.length !== IV_LENGTH || authTag.length !== AUTH_TAG_LENGTH) {
      throw new Error('Invalid encrypted data format');
    }

    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
    decipher.setAuthTag(authTag);

    let decrypted = decipher.update(encrypted, 'base64', 'utf8');
    decrypted += decipher.final('utf8');

    return JSON.parse(decrypted);
  } catch (error) {
    console.error('Decryption error:', error);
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
