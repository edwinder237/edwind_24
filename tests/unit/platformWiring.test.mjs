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
    } else if (/\.(js|jsx|mjs|cjs|ts|tsx)$/.test(name)) {
      // Every kind of file the framework would serve as a route or a page
      found.push(relative(ROOT, join(ROOT, path)));
    }
  }
  return found.sort();
}

// The code without its comments, so a rule written in a comment does not count as the rule.
function withoutComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => line.replace(/(^|[^:'"`\\])\/\/.*$/, '$1'))
    .join('\n');
}

const CONSOLE_ROUTES = filesUnder('src/pages/api/internal');
const CONSOLE_PAGES = filesUnder('src/pages/internal');

test('there are console routes and pages to check', () => {
  assert.ok(CONSOLE_ROUTES.length >= 18, `found ${CONSOLE_ROUTES.length} console routes`);
  assert.ok(CONSOLE_PAGES.length >= 8, `found ${CONSOLE_PAGES.length} console pages`);
});

test('every console route is behind the platform scope, and no other', () => {
  for (const file of CONSOLE_ROUTES) {
    const source = withoutComments(read(file));
    const scopes = [...source.matchAll(/\bscope:\s*(['"`])([^'"`]*)\1/g)].map((match) => match[2]);

    assert.equal((source.match(/createHandler\(\{/g) || []).length, 1, `${file}: one createHandler`);
    assert.match(source, /export default createHandler\(\{/, `${file}: the route is what createHandler returns`);
    assert.deepEqual(scopes, ['platform'], `${file}: scope is 'platform'`);
  }
});

test('a scope written only in a comment does not count, and other kinds of route file are seen', () => {
  const commentedOut = `
    // scope: 'platform',
    /* scope: 'platform' */
    export default createHandler({
      scope: 'public', // was scope: 'platform'
      GET: async (req, res) => res.json({})
    });`;
  const scopes = [...withoutComments(commentedOut).matchAll(/\bscope:\s*(['"\`])([^'"\`]*)\1/g)].map((match) => match[2]);
  assert.deepEqual(scopes, ['public']);

  // A web address inside a string is not a comment.
  assert.match(withoutComments("const url = 'https://example.com/a'; // note"), /https:\/\/example\.com\/a/);

  for (const name of ['route.js', 'route.jsx', 'route.ts', 'route.tsx', 'route.mjs']) {
    assert.match(name, /\.(js|jsx|mjs|cjs|ts|tsx)$/);
  }
});

test('a platform admin\'s account is not switched off by mistake or from a customer\'s screen', () => {
  // The console: a platform admin cannot deactivate their own account through the edit call...
  const consoleRoute = withoutComments(read('src/pages/api/internal/organizations/[id]/users/[userId].js'));
  const selfGuard = consoleRoute.indexOf('if (asksToDeactivate(isActive) && userId === req.platformAdmin.accountId) {');
  assert.ok(selfGuard > 0, 'the edit call refuses to deactivate the caller');
  assert.ok(selfGuard < consoleRoute.indexOf('prisma.$transaction('), 'before anything is written');
  // ...nor delete it.
  assert.match(consoleRoute, /if \(userId === req\.platformAdmin\.accountId\) \{\s*return res\.status\(400\)\.json\(\{ error: 'Cannot delete yourself' \}\);/);

  // An organisation's own user screen: both ways it can deactivate an account refuse a platform admin's.
  const customerRoute = withoutComments(read('src/pages/api/admin/users/[id]/index.js'));
  const editGuard = customerRoute.indexOf('if (asksToDeactivate(isActive) && isPlatformAdmin(existingUser.workos_user_id)) {');
  const removeGuard = customerRoute.indexOf('if (isPlatformAdmin(existingUser.workos_user_id)) {');
  assert.ok(editGuard > 0 && removeGuard > editGuard, 'both the edit and the remove call have the check');

  assert.equal((customerRoute.match(/changePerson\(/g) || []).length, 2, 'the two places that write an account');
  const [editOff, removeOff, ...more] = [...customerRoute.matchAll(/await switchOffHere\(/g)].map((match) => match.index);
  assert.deepEqual(more, []);
  assert.ok(editGuard < editOff && removeGuard > editOff && removeGuard < removeOff, 'each checked before somebody is switched off');
  assert.doesNotMatch(customerRoute, /prisma\.\w+\.(update|upsert|create|delete)/, 'nothing else in this route writes');
  assert.equal((customerRoute.match(/switchedOff\(person\)/g) || []).length, 1, 'the edit and the remove call do the same');
  // Noted only by the console, and read again where the account is written
  assert.match(consoleRoute, /switchedOff\(person, \{ byPlatform: true \}\)/);
  assert.doesNotMatch(customerRoute, /byPlatform: true/);
  assert.match(customerRoute, /isOffByPlatform\(person\) \? null/);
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
    'src/layout/MainLayout/Drawer/DrawerContent/Navigation/NavItem.js'
  ]) {
    const source = read(file);
    assert.match(source, /if \(item\.permission === 'owner' && user\?\.isPlatformAdmin !== true\) \{\s*return null;/, `${file}: owner-only items follow the flag`);
    assert.doesNotMatch(source, /item\.permission === 'owner' && userRole/, `${file}: not by role`);
  }
  // A menu group decides in groupAccess.js, before its hooks
  const groupAccess = read('src/layout/MainLayout/Drawer/DrawerContent/Navigation/groupAccess.js');
  assert.match(groupAccess, /if \(item\.permission === 'owner' && user\?\.isPlatformAdmin !== true\) return true;/, 'owner-only groups follow the flag');
  assert.doesNotMatch(groupAccess, /item\.permission === 'owner' && userRole/);
  assert.match(read('src/layout/MainLayout/Drawer/DrawerContent/Navigation/NavGroup.js'), /const hidden = isGroupHidden\(\{ item, user, userPermissions, isAdminRole \}\);/);
});

test('the route lint knows the platform scope', () => {
  assert.match(read('scripts/lint-api-routes.sh'), /'\\\(public\\\|platform\\\)'/);
});
