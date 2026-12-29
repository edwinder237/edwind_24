// Run with: node --test tests/unit/sessionWiring.test.mjs
//
// Reads the source tree (no code is run) to check that the session check
// stays in front of every API route, and that sign-in is issued in one way only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFileSync(join(root, path), 'utf8');

function listFiles(directory) {
  const found = [];
  for (const entry of readdirSync(join(root, directory))) {
    const path = join(directory, entry);
    if (statSync(join(root, path)).isDirectory()) {
      found.push(...listFiles(path));
    } else if (path.endsWith('.js')) {
      found.push(path.split(sep).join('/'));
    }
  }
  return found;
}

const apiRoutes = listFiles('src/pages/api');
const sourceFiles = listFiles('src');

test('the shared route wrapper verifies the session before anything else', () => {
  const source = read('src/lib/api/createHandler.js');
  assert.match(source, /import \{ withVerifiedIdentity \} from '\.\.\/auth\/sessionIdentity\.js';/);

  // The verified-identity wrapper is the outermost layer: it is what createHandler returns.
  const returns = source.match(/^ {2}return .*;$/gm) || [];
  assert.deepEqual(returns, ['  return withVerifiedIdentity(wrapped);']);
});

test('every API route is reached through the session check', () => {
  // Routes whose default export is not createHandler(...) itself, and why each is still covered.
  const exceptions = {
    // Runs a capacity check first, so it wraps itself in the session check explicitly.
    'src/pages/api/projects/db-create-project.js': /^export default withVerifiedIdentity\(/m,
    // Adds CORS headers, then calls a handler made by createHandler.
    'src/pages/api/contact.js': /const innerHandler = createHandler\(\{[\s\S]*return innerHandler\(req, res\);/
  };
  // Not a route: holds query text only and exports no handler.
  const notRoutes = new Set(['src/pages/api/projects/queries.js']);

  assert.ok(apiRoutes.length > 250, 'expected to find the API routes');

  for (const path of apiRoutes) {
    const source = read(path);

    if (notRoutes.has(path)) {
      assert.ok(!/^export default/m.test(source), `${path} now exports a handler: route it through createHandler`);
      continue;
    }

    if (exceptions[path]) {
      assert.match(source, exceptions[path], `${path} must stay behind the session check`);
      continue;
    }

    assert.match(source, /^export default createHandler\(/m, `${path} must export createHandler(...) directly`);
  }
});

test('identity cookies are only ever set by the session module', () => {
  const allowed = new Set(['src/lib/auth/sessionIdentity.js']);
  // Setting one of these names to a value, by string or through a cookie serializer.
  const setsIdentityCookie = /(workos_user_id|workos_access_token|workos_session_id|edbahn_session)=\$\{|serialize\(\s*['"`](workos_user_id|workos_access_token|workos_session_id|edbahn_session)['"`]/;

  for (const path of sourceFiles) {
    if (allowed.has(path)) {
      continue;
    }
    assert.ok(!setsIdentityCookie.test(read(path)), `${path} sets an identity cookie itself: use buildSessionCookie`);
  }
});

test('sign-in and signup issue the signed session', () => {
  for (const path of ['src/pages/callback.js', 'src/pages/api/signup/complete.js']) {
    assert.match(read(path), /buildSessionCookie\(\{ userId: \w+\.id, sessionId, permissions: jwtPermissions \}\)/, path);
  }
});
