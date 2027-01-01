/**
 * The app's own keys: one for each job, all made from one setting, SESSION_SECRET.
 *
 * Each job has its own label, so a key for one is of no use for another. A key is made the first time it is needed
 * and then kept: nothing is worked out per request.
 *
 * Without the setting, or with one that is too short, the app goes on with the keys from before there was one (at the
 * end of this file), and the log says so. So it makes no difference whether the setting or this version is there
 * first: the keys change once both are. Then everybody signs in once more.
 *
 * Nothing here reads a request, and no value is ever written down.
 */
import crypto from 'crypto';

/** A shorter one doesn't count */
export const MIN_SECRET_LENGTH = 32;

/**
 * The salt and the label of each job. Changing one changes its key.
 * @type {Record<string, [salt: string, label: string]>}
 */
const JOBS = {
  session: ['edbahn-session', 'session-token-v1'], // signs who is signed in (sessionToken.js)
  lastUse: ['edbahn-session', 'last-use-v1'], // signs when a sign-in was last used (sessionToken.js)
  organization: ['edbahn-session', 'organization-cookie-v1'], // encrypts the chosen organization
  signup: ['edbahn-signup', 'signup-pass-v1'], // encrypts what the browser carries during a sign-up
  arrival: ['edbahn-signup', 'arrival-pass-v1'], // and during a first sign-in
  code: ['edbahn-signup', 'code-v1'], // the fingerprint of a code that was sent
  limits: ['edbahn-signup', 'limits-v1'] // and of whom the limits count
};

const isLongEnough = (value) => typeof value === 'string' && value.length >= MIN_SECRET_LENGTH;
const make = (secret, [salt, label]) => Buffer.from(crypto.hkdfSync('sha256', secret, salt, label, 32));

/** The setting, without spaces or a line end that came along with it. Null when it can't be used */
function secretOf(env) {
  const value = typeof env.SESSION_SECRET === 'string' ? env.SESSION_SECRET.trim() : null;
  return isLongEnough(value) ? value : null;
}

/** Whether the keys come from the setting */
export const hasSessionSecret = (env = process.env) => secretOf(env) !== null;

const kept = new Map(); // by job: the key, and what it was made from
let isSaid = false;

/** Once for each server that starts, by name only */
function say(env) {
  if (isSaid || env !== process.env) return;
  isSaid = true;
  if (hasSessionSecret(env)) {
    console.info('[session] Keys made from SESSION_SECRET.');
    return;
  }
  const why = `SESSION_SECRET is ${env.SESSION_SECRET?.trim() ? `shorter than ${MIN_SECRET_LENGTH} characters` : 'missing'}`;
  if (earlierSecret(env)) console.warn(`[session] ${why}: the app goes on with the keys from before it.`);
  else console.error(`[session] ${why}, and so are the settings from before it: nobody can sign in.`);
}

/**
 * @param {'session'|'lastUse'|'organization'|'signup'|'arrival'|'code'|'limits'} job
 * @param {Object} [env] - Environment variables (tests)
 * @returns {Buffer|null} Null when there is no setting to make it from
 */
export function keyFor(job, env = process.env) {
  if (!Object.hasOwn(JOBS, job)) throw new Error('There is no key for this');
  say(env);
  const secret = secretOf(env);
  const source = secret ? { from: secret, work: () => make(secret, JOBS[job]) } : earlierKey(job, env);
  if (!source.from) return null;

  const last = kept.get(job);
  if (last?.from === source.from && last.isEarlier === !secret) return last.key;
  const key = source.work();
  kept.set(job, { key, from: source.from, isEarlier: !secret });
  return key;
}

// ------------------------------------------------------------ The keys from before SESSION_SECRET
// Exactly as they were, so that nobody is signed out by this version alone. This part, and the use of it above, goes
// once the setting is live; WORKOS_COOKIE_PASSWORD and ENCRYPTION_SECRET go with it.

const earlierSecret = (env) => [env.WORKOS_COOKIE_PASSWORD, env.WORKOS_API_KEY].find(isLongEnough) ?? null;

function earlierKey(job, env) {
  if (['organization', 'signup', 'arrival'].includes(job)) {
    const from = env.ENCRYPTION_SECRET || env.WORKOS_API_KEY;
    return { from, work: () => crypto.scryptSync(from, 'edwind-salt', 32) };
  }
  const from = earlierSecret(env);
  return { from, work: () => make(from, JOBS[job === 'lastUse' ? 'session' : job]) };
}
