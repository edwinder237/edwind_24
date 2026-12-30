// Run with: node --test tests/unit/platformWiring.test.mjs
//
// Reads the source to check that the owner console is wired to the platform
// list everywhere, so a new console route or page cannot quietly skip it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFileSync(join(ROOT, path), 'utf8');

function filesUnder(directory) {
  const found = [];
  for (const name of readdirSync(join(ROOT, directory))) {
    const path = join(directory, name);
    if (statSync(join(ROOT, path)).isDirectory()) {
      found.push(...filesUnder(path));
    } else if (name.endsWith('.js')) {
      found.push(relative(ROOT, join(ROOT, path)));
    }
  }
  return found.sort();
}

const CONSOLE_ROUTES = filesUnder('src/pages/api/internal');
const CONSOLE_PAGES = filesUnder('src/pages/internal');

test('there are console routes and pages to check', () => {
  assert.ok(CONSOLE_ROUTES.length >= 18, `found ${CONSOLE_ROUTES.length} console routes`);
  assert.ok(CONSOLE_PAGES.length >= 8, `found ${CONSOLE_PAGES.length} console pages`);
});

test('every console route is behind the platform scope, and no other', () => {
  for (const file of CONSOLE_ROUTES) {
    const source = read(file);
    const scopes = [...source.matchAll(/\bscope:\s*(['"`])([^'"`]*)\1/g)].map((match) => match[2]);

    assert.equal((source.match(/createHandler\(\{/g) || []).length, 1, `${file}: one createHandler`);
    assert.match(source, /export default createHandler\(\{/, `${file}: the route is what createHandler returns`);
    assert.deepEqual(scopes, ['platform'], `${file}: scope is 'platform'`);
  }
});

test('no console route decides access by itself: no cookie, no role, no check of its own', () => {
  for (const file of CONSOLE_ROUTES) {
    const source = read(file);
    assert.doesNotMatch(source, /req\.cookies|headers\.cookie|headers\[['"]cookie['"]\]/, `${file}: does not read cookies`);
    assert.doesNotMatch(source, /workos_role\s*(!==|===|!=|==)|===\s*['"]owner['"]|isPlatformOwnerRole/, `${file}: does not ask for a role`);
    assert.doesNotMatch(source, /verifyOwner|Owner access required/, `${file}: has no check of its own`);
  }
});

test('the route factory sends the platform scope through the platform list, after the session check', () => {
  const source = read('src/lib/api/createHandler.js');
  assert.match(source, /case 'platform':\s*wrapped = withPlatformScope\(wrapped\);\s*break;/);
  assert.match(source, /import \{ withPlatformScope \} from '\.\.\/middleware\/withPlatformScope\.js';/);
  assert.match(source, /return withVerifiedIdentity\(wrapped\);\s*\}\s*$/, 'the session check still wraps every scope');
});

test('the platform scope takes its rule from the list module and the caller from the verified session', () => {
  const scope = read('src/lib/middleware/withPlatformScope.js');
  assert.match(scope, /export const withPlatformScope = createPlatformScope\(\{/);
  assert.match(scope, /where: \{ workos_user_id: userId \}/);
  assert.doesNotMatch(scope, /req\.cookies|workos_role/, 'the scope reads no cookie and no role');

  const rule = read('src/lib/auth/platformAdmins.js');
  assert.match(rule, /const userId = getVerifiedUserId\(req\);/);
  assert.doesNotMatch(rule, /req\.cookies|req\.headers|req\.query|req\.body|workos_role/, 'the rule reads nothing else from the request');
  // Order: session, then list, then account, then the route code.
  const order = ['getVerifiedUserId(req)', 'isPlatformAdmin(userId, env)', 'await findAccount(userId)', 'return handler(req, res)'].map((text) =>
    rule.indexOf(text)
  );
  assert.ok(order.every((index) => index > 0), 'all four steps are present');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'in this order');
});

test('the list lives in a host setting and is never written in the repository', () => {
  const rule = read('src/lib/auth/platformAdmins.js');
  assert.match(rule, /export const PLATFORM_ADMIN_LIST_ENV = 'PLATFORM_ADMIN_USER_IDS';/);
  // No account id is written in the code that decides.
  for (const file of ['src/lib/auth/platformAdmins.js', 'src/lib/middleware/withPlatformScope.js', 'src/lib/api/createHandler.js']) {
    assert.doesNotMatch(read(file), /user_[0-9][A-Za-z0-9]{20,}/, `${file}: no account id written in`);
  }
});

test('the user answers carry the flag from the list', () => {
  assert.match(read('src/pages/api/user.js'), /isPlatformAdmin: isPlatformAdmin\(userId\),/);
  assert.match(read('src/pages/api/auth/refresh-user.js'), /isPlatformAdmin: isPlatformAdmin\(workosUserId\),/);
});

test('console pages and the menu show the console by the flag, not by a role', () => {
  const guarded = CONSOLE_PAGES.filter((file) => !file.endsWith('src/pages/internal/index.js'));
  for (const file of guarded) {
    const source = read(file);
    assert.match(source, /const isOwner = user\?\.isPlatformAdmin === true;/, `${file}: guarded by the flag`);
    assert.doesNotMatch(source, /role\?\.toLowerCase\(\)(\.trim\(\))? === 'owner'/, `${file}: not guarded by a role`);
  }

  for (const file of [
    'src/layout/MainLayout/Drawer/DrawerContent/Navigation/NavGroup.js',
    'src/layout/MainLayout/Drawer/DrawerContent/Navigation/NavItem.js'
  ]) {
    const source = read(file);
    assert.match(source, /if \(item\.permission === 'owner' && user\?\.isPlatformAdmin !== true\) \{\s*return null;/, `${file}: owner-only items follow the flag`);
    assert.doesNotMatch(source, /item\.permission === 'owner' && userRole/, `${file}: not by role`);
  }
});

test('the route lint knows the platform scope', () => {
  assert.match(read('scripts/lint-api-routes.sh'), /'\\\(public\\\|platform\\\)'/);
});
