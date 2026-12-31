// Run with: node --test tests/unit/sessionKeysWiring.test.mjs
//
// Reads the source to check that keys are made in one place, from one secret.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFileSync(join(ROOT, path), 'utf8');

function sourceFiles(directory) {
  const found = [];
  for (const name of readdirSync(join(ROOT, directory))) {
    const path = `${directory}/${name}`;
    if (statSync(join(ROOT, path)).isDirectory()) {
      found.push(...sourceFiles(path));
    } else if (/\.(js|jsx|mjs)$/.test(name)) {
      found.push(path);
    }
  }
  return found.sort();
}

const SOURCE = sourceFiles('src');
const KEYS_MODULE = 'src/lib/auth/sessionKeys.js';
const LIST = 'src/lib/environment.js'; // names every setting, and reads none

test('there is source to check', () => {
  assert.ok(SOURCE.length > 500, `found ${SOURCE.length} files`);
  assert.ok(SOURCE.includes(KEYS_MODULE));
});

test('keys are derived in one module only', () => {
  for (const file of SOURCE) {
    const source = read(file);
    assert.doesNotMatch(source, /\b(scryptSync|scrypt|pbkdf2Sync|pbkdf2)\s*\(/, `${file}: no slow key derivation`);
    if (file !== KEYS_MODULE) {
      assert.doesNotMatch(source, /\bhkdf(Sync)?\s*\(/, `${file}: keys are derived in ${KEYS_MODULE} only`);
    }
  }
});

test('the keys module keeps what it derives and reads two settings', () => {
  const source = read(KEYS_MODULE);
  assert.match(source, /if \(cached && cached\.secret === resolved\.secret\) \{\s*return cached\.keys;/, 'made once, then reused');
  assert.match(source, /export const SESSION_SECRET_ENV = 'SESSION_SECRET';/);
  assert.deepEqual([...new Set(source.match(/env\[\w+\]|env\.\w+/g))].sort(), ['env.NODE_ENV', 'env[LOCAL_FALLBACK_ENV]', 'env[SESSION_SECRET_ENV]']);
  // The setting for local work is behind the production check.
  assert.match(source, /if \(env\.NODE_ENV !== 'production' && longEnough\(env\[LOCAL_FALLBACK_ENV\]\)\)/);
  assert.equal((source.match(/LOCAL_FALLBACK_ENV\]/g) || []).length, 2, 'and is read in that one place');
});

test('signing and encryption take their key from the keys module, each its own', () => {
  const token = read('src/lib/auth/sessionToken.js');
  assert.match(token, /import \{ getSessionKeys \} from '\.\/sessionKeys\.js';/);
  assert.match(token, /return keys \? keys\.sessionToken : null;/);
  assert.doesNotMatch(token, /process\.env\.|env\.[A-Z_]{4,}|organisationCookie/, 'reads no setting and no other key');

  const cookie = read('src/lib/crypto/index.js');
  assert.match(cookie, /import \{ getSessionKeys \} from '\.\.\/auth\/sessionKeys\.js';/);
  assert.match(cookie, /return keys\.organisationCookie;/);
  assert.doesNotMatch(cookie, /process\.env\.[A-Z_]{4,}|sessionToken\b/, 'reads no setting and no other key');
  assert.match(cookie, /createDecipheriv\(ALGORITHM, key, iv, \{ authTagLength: AUTH_TAG_LENGTH \}\)/);
});

test('only the keys module reads the settings the keys come from', () => {
  for (const file of SOURCE) {
    if (file !== KEYS_MODULE && file !== LIST) {
      assert.doesNotMatch(read(file), /WORKOS_COOKIE_PASSWORD|SESSION_SECRET/, `${file}: only ${KEYS_MODULE} reads the session secret`);
    }
  }
});

test('the session cookie is named in one module only', () => {
  for (const file of SOURCE) {
    if (file === 'src/lib/auth/sessionIdentity.js') {
      continue;
    }
    assert.doesNotMatch(read(file), /edbahn_session/, `${file}: does not name the session cookie`);
  }

  const identity = read('src/lib/auth/sessionIdentity.js');
  assert.match(identity, /return env\.NODE_ENV === 'production' \? HOST_BOUND_SESSION_COOKIE_NAME : SESSION_COOKIE_NAME;/);
  assert.match(identity, /if \(pair\.exactName === sessionName\) \{/, 'accepted by its exact name');
  assert.match(identity, /if \(tokens\.size === 1\) \{/, 'and only when there is one');
});
