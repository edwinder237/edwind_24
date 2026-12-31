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

// Every extension the framework treats as a page or route.
const CODE_EXTENSIONS = ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs'];

function listFiles(directory) {
  const found = [];
  for (const entry of readdirSync(join(root, directory))) {
    const path = join(directory, entry);
    if (statSync(join(root, path)).isDirectory()) {
      found.push(...listFiles(path));
    } else if (CODE_EXTENSIONS.some((extension) => path.endsWith(extension))) {
      found.push(path.split(sep).join('/'));
    }
  }
  return found;
}

const apiRoutes = listFiles('src/pages/api');
const sourceFiles = listFiles('src');
const pageFiles = listFiles('src/pages').filter((path) => !path.startsWith('src/pages/api/'));

test('the shared route wrapper verifies the session before anything else', () => {
  const source = read('src/lib/api/createHandler.js');
  assert.match(source, /import \{ withVerifiedIdentity \} from '\.\.\/auth\/sessionIdentity\.js';/);

  // The verified-identity wrapper is the outermost layer: it is the last thing createHandler does,
  // and no earlier path hands back a handler without it.
  assert.match(source, /\n {2}return withVerifiedIdentity\(wrapped\);\n\}\s*$/);
  assert.equal((source.match(/withVerifiedIdentity\(/g) || []).length, 1);
  assert.ok(!/return\s+wrapped\b/.test(source), 'createHandler must not return the handler without the session check');
  assert.ok(!/return\s+(asyncHandler|coreHandler|with\w*Scope\w*)\b/.test(source), 'createHandler must not return an unwrapped handler');
});

test('the shared scope and claims code takes the caller from the verified session', () => {
  for (const path of ['src/lib/middleware/withOrgScope.js', 'src/lib/auth/claimsCache.js', 'src/lib/auth/claimsManager.js']) {
    const source = read(path);
    assert.match(source, /getVerifiedUserId\(req\)/, `${path} should use getVerifiedUserId`);
    assert.ok(!/cookies\??\.workos_user_id/.test(source), `${path} must not read the user id from a cookie`);
  }
});

test('nothing but the session check decides identity outside the API routes', () => {
  // No request-time code runs ahead of the routes.
  for (const candidate of ['middleware', 'src/middleware', 'instrumentation', 'src/instrumentation', 'server']) {
    for (const extension of CODE_EXTENSIONS) {
      assert.throws(() => statSync(join(root, `${candidate}${extension}`)), `${candidate}${extension} exists: make sure it cannot read identity cookies, then update this test`);
    }
  }

  // Pages render in the browser; none reads cookies on the server. The one exception is the sign-in
  // callback, which reads the sign-in state cookie (not an identity) through its own reader.
  for (const path of pageFiles) {
    let source = read(path);
    if (path === 'src/pages/callback.js') {
      assert.equal((source.match(/headers\.cookie/g) || []).length, 1, 'the callback may read the cookie header once, for the sign-in state');
      source = source.replace('readStateCookie(context.req.headers.cookie)', '');
    }
    assert.ok(!/req\.cookies|headers\.cookie|getInitialProps/.test(source), `${path} reads cookies on the server: route it through attachVerifiedIdentity`);
  }
});

test('a page that gets values from the server gets them only for a verified session', () => {
  // The sign-in callback comes before the session; it only ever redirects
  const pages = pageFiles.filter((path) => path !== 'src/pages/callback.js' && /getServerSideProps/.test(read(path)));
  assert.ok(pages.includes('src/pages/project-manager/projects/timeline.js'));
  for (const path of pages) assert.match(read(path), /^export const getServerSideProps = signedInProps\(/m, `${path}: use signedInProps`);
  // The same for everyone, built ahead of time: nothing from the settings belongs in it
  for (const path of pageFiles.filter((file) => /getStaticProps/.test(read(file)))) assert.ok(!/process\.env/.test(read(path)), `${path}: use signedInProps`);
});

test('every API route is reached through the session check', () => {
  // Routes whose default export is not createHandler(...) itself, and why each is still covered.
  const exceptions = {
    // Runs a capacity check first, so it wraps itself in the session check explicitly.
    'src/pages/api/projects/db-create-project.js': /^export default withVerifiedIdentity\(/m,
    // Adds CORS headers, then calls a handler made by createHandler. It reads no cookies itself (checked below).
    'src/pages/api/contact.js': /const innerHandler = createHandler\(\{[\s\S]*return innerHandler\(req, res\);/
  };
  // Files under src/pages/api that are not routes (export no handler). None today.
  const notRoutes = new Set();

  assert.ok(apiRoutes.length > 250, 'expected to find the API routes');
  assert.ok(!/cookie/i.test(read('src/pages/api/contact.js')), 'contact.js must not read cookies outside createHandler');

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
  assert.match(read('src/pages/callback.js'), /buildSessionCookie\(\{ userId: \w+\.id, sessionId, \.\.\.granted \}\)/);
  assert.match(read('src/pages/callback.js'), /granted = \{ permissions: payload\.permissions \|\| \[\], role: payload\.role \?\? null, organizationId: payload\.org_id \};/);
  // Our own code signs in here only, so there is no session at the provider; a new person has no permissions yet
  assert.match(read('src/pages/api/signup/complete.js'), /buildSessionCookie\(\{ userId: workosUser\.id, permissions: \[\] \}\)/);
});

test('sign-out only ever lands on this site', () => {
  const source = read('src/pages/api/auth/logout.js');
  assert.match(source, /safeReturnPath\(req\.query\.returnTo, DEFAULT_RETURN_PATH\)/);

  // Every redirect target is the checked path, the fixed default, or the provider's sign-out address.
  const targets = [...source.matchAll(/res\.redirect\(302, ([^)]+)\)/g)].map((match) => match[1]);
  assert.deepEqual(targets.sort(), ['DEFAULT_RETURN_PATH', 'logoutUrl', 'returnPath']);
  assert.ok(!/req\.query\.returnTo(?!, DEFAULT_RETURN_PATH\))/.test(source), 'the raw returnTo value must not be used');
});

test('a sign-in that fails lands on a page that exists and explains it', () => {
  const callback = read('src/pages/callback.js');
  const destinations = [...callback.matchAll(/destination: ([^,\n]+),/g)].map((match) => match[1]);

  for (const destination of destinations) {
    // `url` is the identity provider's address, built by startSignIn for the one extra attempt.
    assert.ok(["SIGN_IN_FAILED_PATH", "redirectDestination", "'/?error=account_inactive'", "'/?error=email_not_confirmed'", 'url'].includes(destination), `unexpected destination ${destination}`);
  }
  assert.match(callback, /const SIGN_IN_FAILED_PATH = '\/\?error=authentication_failed';/);
  assert.match(callback, /needsOnboarding \? '\/onboarding' : '\/projects'/);

  // The pages those addresses point at exist, and the home page has a notice for each error it can be sent.
  for (const page of ['src/pages/index.js', 'src/pages/onboarding.js', 'src/pages/projects/index.js']) {
    assert.doesNotThrow(() => statSync(join(root, page)), `${page} is missing`);
  }
  // The home page takes its notice from the one lookup that only knows listed codes.
  const home = read('src/pages/index.js');
  assert.match(home, /const notice = getSignInNotice\(error\);/);
  assert.ok(!/\[error\]/.test(home), 'the home page must not index an object with the value from the address');
  const notices = read('src/utils/signInNotice.js');
  for (const code of ['account_inactive', 'authentication_failed', 'email_not_confirmed']) {
    assert.match(notices, new RegExp(`${code}: '`), `there is no notice for ${code}`);
  }
});

test('no answer behind sign-in can be kept by a shared cache, however the header is written', () => {
  const allowedPublic = new Set(['src/pages/api/public/plans.js']);
  const files = [...listFiles('src/pages'), ...listFiles('src/lib'), 'next.config.js'];

  const isLiteral = (text) => /^(['"`])(?:(?!\1|\$\{)[^\\]|\\.)*\1$/.test(text);
  const unquote = (text) => text.slice(1, -1);
  const sharedCache = /s-maxage|\bpublic\b/i;
  const keepsOut = /\b(private|no-store|no-cache)\b/i;

  for (const path of files) {
    if (allowedPublic.has(path)) {
      continue;
    }
    const source = read(path);

    // 1. Wherever a Cache-Control header is set, its value is written out in place and keeps shared caches out.
    //    Both forms count: setHeader('Cache-Control', value) and { 'Cache-Control': value }.
    const values = [
      ...[...source.matchAll(/setHeader\(\s*['"`]cache-control['"`]\s*,\s*([^)]*?)\s*\)/gi)].map((match) => match[1]),
      ...[...source.matchAll(/['"`]cache-control['"`]\s*:\s*((['"`])(?:(?!\2)[^\\\n]|\\.)*\2|[^,}\n]+)/gi)].map((match) => match[1].trim())
    ];
    for (const value of values) {
      assert.ok(isLiteral(value), `${path} sets Cache-Control from ${value}: write the value out in place so it can be checked`);
      assert.ok(!sharedCache.test(unquote(value)), `${path} sends "${unquote(value)}": no shared caching behind sign-in`);
      if (/max-age=(?!0\b)/i.test(unquote(value))) {
        assert.match(unquote(value), keepsOut, `${path} sends "${unquote(value)}": a kept answer must be private`);
      }
    }

    // 2. No text anywhere in the file reads like a shared-cache instruction, so one cannot be held in a variable.
    for (const [literal] of source.matchAll(/(['"`])(?:(?!\1)[^\\\n]|\\.)*\1/g)) {
      const text = unquote(literal);
      assert.ok(!/s-maxage/i.test(text), `${path} holds "${text}": no shared caching behind sign-in`);
      assert.ok(!(/\bpublic\b/i.test(text) && /max-age|immutable|revalidate/i.test(text)), `${path} holds "${text}": no shared caching behind sign-in`);
    }
  }

  // The allowed route really is the public pricing answer, and still says so.
  assert.match(read('src/pages/api/public/plans.js'), /scope: 'public'/);
});

test('the callback decides whether to complete a sign-in before it uses the code', () => {
  const callback = read('src/pages/callback.js');

  const check = callback.indexOf('checkSignInReturn(');
  const guard = callback.indexOf("if (returnCheck !== 'match')");
  const exchange = callback.indexOf('authenticateWithCode(');

  assert.ok(check > 0 && guard > check && exchange > guard, 'the state check and its guard must come before the code exchange');
  assert.equal((callback.match(/authenticateWithCode\(/g) || []).length, 1);

  // Both early exits return before the exchange.
  const beforeExchange = callback.slice(check, exchange);
  assert.match(beforeExchange, /if \(returnCheck === 'retry'\) \{[\s\S]*?startSignIn\(\{ retry: true \}\)[\s\S]*?return \{/);
  assert.match(beforeExchange, /if \(returnCheck !== 'match'\) \{[\s\S]*?return \{/);
});

test('every sign-in this app starts goes through the one helper that sets the state', () => {
  for (const path of ['src/pages/api/auth/signin-url.js', 'src/pages/api/auth/login.js']) {
    const source = read(path);
    assert.match(source, /startSignIn\(\)/, `${path} should start the sign-in with startSignIn()`);
    assert.match(source, /appendSetCookie\(res, \[cookie\]\)/, `${path} should send the state cookie`);
  }

  // Nothing else builds the provider's sign-in address, and no state is made from a weak source.
  for (const path of sourceFiles) {
    const source = read(path);
    if (path !== 'src/lib/auth/signInStart.js') {
      assert.ok(!/getAuthorizationUrl\(/.test(source), `${path} builds a sign-in address itself: use startSignIn`);
    }
    assert.ok(!/state:\s*['"`][^'"`]*['"`]\s*\+\s*Math\.random/.test(source), `${path} makes a state from Math.random`);
  }
});
