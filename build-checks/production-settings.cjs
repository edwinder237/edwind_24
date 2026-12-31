/**
 * Build check: when the host builds production, the settings the app cannot
 * run without must be there.
 *
 * It is called from next.config.js. On the host's production build it stops
 * the build if the session secret is missing or too short, so a version in
 * which nobody could sign in never goes live: a stopped build leaves the
 * version that is live now in place. It only warns about the platform admin
 * list, because without it customers are unaffected.
 *
 * It does nothing anywhere else (local work, the pull-request check, previews),
 * and it never prints a value.
 *
 * Plain CommonJS with no imports, so next.config.js and the unit tests can both load it.
 */

// Same rules as src/lib/auth/sessionKeys.js and src/lib/auth/platformAdmins.js (a test holds them together).
const MIN_SECRET_LENGTH = 32;
const ACCOUNT_ID_PATTERN = /^user_[A-Za-z0-9]{10,64}$/;

/**
 * @param {Object} env - Environment variables
 * @returns {boolean} True only for the host's production build
 */
function isHostProductionBuild(env) {
  return env.VERCEL_ENV === 'production';
}

/**
 * @param {Object} [env] - Environment variables
 * @returns {{applies: boolean, errors: string[], warnings: string[]}}
 */
function checkProductionSettings(env = process.env) {
  const errors = [];
  const warnings = [];

  if (!isHostProductionBuild(env)) {
    return { applies: false, errors, warnings };
  }

  const secret = env.SESSION_SECRET;
  if (typeof secret !== 'string' || secret.length < MIN_SECRET_LENGTH) {
    errors.push(`SESSION_SECRET is missing or shorter than ${MIN_SECRET_LENGTH} characters, so nobody could sign in.`);
  }

  const list = typeof env.PLATFORM_ADMIN_USER_IDS === 'string' ? env.PLATFORM_ADMIN_USER_IDS : '';
  const ids = list.split(/[\s,]+/).filter((entry) => ACCOUNT_ID_PATTERN.test(entry));
  if (ids.length === 0) {
    warnings.push('PLATFORM_ADMIN_USER_IDS holds no account id, so the owner console will refuse everyone.');
  }

  return { applies: true, errors, warnings };
}

/**
 * Runs the check: prints the warnings, and throws when the build must stop.
 *
 * @param {Object} [env] - Environment variables
 * @param {{warn: Function}} [log] - Where warnings go
 * @returns {{applies: boolean, errors: string[], warnings: string[]}}
 */
function enforceProductionSettings(env = process.env, log = console) {
  const result = checkProductionSettings(env);

  for (const warning of result.warnings) {
    log.warn(`[build] ${warning}`);
  }

  if (result.errors.length > 0) {
    throw new Error(`[build] Production build stopped. ${result.errors.join(' ')} The version that is live now stays live.`);
  }

  return result;
}

module.exports = { MIN_SECRET_LENGTH, ACCOUNT_ID_PATTERN, isHostProductionBuild, checkProductionSettings, enforceProductionSettings };
