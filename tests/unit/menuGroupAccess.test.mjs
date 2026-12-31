// Run with: node --test tests/unit/menuGroupAccess.test.mjs
// Which side-menu groups a person sees. The group works this out before its hooks, so a group can
// appear or go while the menu stays on screen (tests/browser/sideMenuGroups.cjs shows it in a browser).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register('../helpers/routeLoader.mjs', import.meta.url);
const { isGroupHidden } = await import('../../src/layout/MainLayout/Drawer/DrawerContent/Navigation/groupAccess.js');

const hidden = (item, { user = {}, permissions = [], admin = false } = {}) => isGroupHidden({ item, user, userPermissions: permissions, isAdminRole: admin });

test('owner-only groups: platform admins only, whatever the role', () => {
  assert.equal(hidden({ permission: 'owner' }, { admin: true }), true);
  assert.equal(hidden({ permission: 'owner' }, { user: { isPlatformAdmin: true } }), false);
  assert.equal(hidden({ permission: 'owner' }, { user: { isPlatformAdmin: 'yes' } }), true);
});

test('a permission: admins see it, others need it, a wildcard matches its area', () => {
  assert.equal(hidden({ permission: 'admin' }), true);
  assert.equal(hidden({ permission: 'admin' }, { admin: true }), false);
  assert.equal(hidden({ permission: 'admin' }, { permissions: ['admin'] }), false);
  assert.equal(hidden({ permission: 'timeline:*' }, { permissions: ['timeline:read'] }), false);
  assert.equal(hidden({ permission: 'timeline:*' }, { permissions: ['timelines:read'] }), true);
  assert.equal(hidden({}), false);
});

test('a plan badge: hidden below its plan, shown at it or above, and to admins', () => {
  const plan = (planId) => ({ user: { subscription: { planId } } });
  assert.equal(hidden({ featureBadge: 'pro' }, plan('essential')), true);
  assert.equal(hidden({ featureBadge: 'pro' }, plan('professional')), false);
  assert.equal(hidden({ featureBadge: 'enterprise' }, plan('professional')), true);
  assert.equal(hidden({ featureBadge: 'enterprise' }, plan('enterprise')), false);
  assert.equal(hidden({ featureBadge: 'pro' }, { admin: true }), false);
  assert.equal(hidden({ featureBadge: 'pro' }), true, 'no plan counts as essential');
});

test('the group runs its hooks before it returns nothing', () => {
  const source = readFileSync(new URL('../../src/layout/MainLayout/Drawer/DrawerContent/Navigation/NavGroup.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('const NavGroup = ('));
  const lastHook = Math.max(...[...body.matchAll(/\buse[A-Z]\w*\(/g)].map((match) => match.index));
  assert.ok(body.indexOf('if (hidden) return null;') > lastHook, 'the early return comes after every hook');
  assert.equal((body.match(/return null;/g) || []).length, 1);
});
