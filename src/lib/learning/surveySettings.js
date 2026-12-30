/**
 * A survey's provider settings (curriculum_surveys.providerConfig).
 *
 * Some providers take the organisation's own key for their service. A key
 * is kept on the server: answers leave it out and say only that one is set
 * (hasApiKey: true), and the results route reads it there. On saving:
 *   - a key left empty or not sent keeps the stored one, unless the provider
 *     or the form link changed (a key is never reused for another provider
 *     or form);
 *   - an explicit null clears it;
 *   - a new value replaces it.
 * The form link must be http or https; an unchanged saved link is accepted
 * as it is. Pure functions, used by the routes and the screens.
 */

import { safeHttpUrl } from '../email/safeHtml.js';
import { ValidationError } from '../errors/index.js';

/** Setting names that hold a key or token: never answered. */
const SECRET_NAME = /api[-_]?key|token|secret|password/i;
const MAX_SECRET_LENGTH = 500;
const MAX_SETTINGS_LENGTH = 20000;

export const isSecretSetting = (name) => SECRET_NAME.test(name) && !/^has[A-Z]/.test(name);

/** "apiKey" -> "hasApiKey" */
const flagName = (name) => `has${name[0].toUpperCase()}${name.slice(1)}`;
const isFlagOfSecret = (name) => /^has[A-Z]/.test(name) && SECRET_NAME.test(name.slice(3));

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Settings as an answer shows them: keys left out, "hasApiKey: true" for
 * each one that is set.
 * @param {Object|null} config
 * @returns {Object|null}
 */
export function publicSettings(config) {
  if (!isPlainObject(config)) return config ?? null;
  const shown = {};
  for (const [name, value] of Object.entries(config)) {
    if (isSecretSetting(name)) {
      if (value) shown[flagName(name)] = true;
    } else if (!isFlagOfSecret(name)) {
      shown[name] = value;
    }
  }
  return shown;
}

/** A survey as an answer shows it: its settings without keys. */
export function publicSurvey(survey) {
  if (!survey || typeof survey !== 'object') return survey;
  return { ...survey, providerConfig: publicSettings(survey.providerConfig) };
}

/** The form link to open, as http(s), or null. */
export function formLink(config) {
  return safeHttpUrl(config?.formUrl);
}

/**
 * Settings from a request, to save.
 * @param {unknown} input - providerConfig from the request
 * @param {Object} [options]
 * @param {Object|null} [options.saved] - The stored settings, on an update
 * @param {boolean} [options.sameProvider] - The provider is unchanged
 * @returns {Object}
 * @throws {ValidationError}
 */
export function readSettings(input, { saved = null, sameProvider = false } = {}) {
  if (!isPlainObject(input)) throw new ValidationError('Provider configuration is required');
  const stored = isPlainObject(saved) ? saved : {};

  // The form link: http(s), or the saved one unchanged
  const formUrl = input.formUrl;
  const sameForm = typeof formUrl === 'string' && formUrl === stored.formUrl;
  if (!sameForm && !safeHttpUrl(formUrl)) {
    throw new ValidationError('The form link must start with http:// or https://');
  }

  const settings = {};
  for (const [name, value] of Object.entries(input)) {
    if (isFlagOfSecret(name) || isSecretSetting(name)) continue;
    settings[name] = name === 'formUrl' && !sameForm ? safeHttpUrl(value) : value;
  }

  // Keys: new value, explicit clear, or the stored one for the same provider and form
  const secretNames = new Set([...Object.keys(input), ...Object.keys(stored)].filter(isSecretSetting));
  for (const name of secretNames) {
    const value = input[name];
    if (value === null) continue;
    if (value === undefined || value === '') {
      if (sameProvider && sameForm && typeof stored[name] === 'string' && stored[name]) settings[name] = stored[name];
      continue;
    }
    if (typeof value !== 'string' || value.length > MAX_SECRET_LENGTH) throw new ValidationError(`Invalid ${name}`);
    settings[name] = value;
  }

  if (JSON.stringify(settings).length > MAX_SETTINGS_LENGTH) throw new ValidationError('Provider configuration is too large');
  return settings;
}
