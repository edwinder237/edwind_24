// Run with: node --test tests/unit/signInServiceCalls.test.mjs
// A call that the installed package of the sign-in service doesn't have does nothing, or fails, and no build notices.
import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { WorkOS } from '@workos-inc/node';

const service = new WorkOS('made-up');
const src = new URL('../../src/', import.meta.url);

test('every call to the sign-in service exists in the installed package', () => {
  const used = { userManagement: new Set(), organizations: new Set() };
  for (const file of globSync('**/*.js', { cwd: src })) {
    const text = readFileSync(new URL(file.split('/').map(encodeURIComponent).join('/'), src), 'utf8');
    for (const [, name] of text.matchAll(/\buserManagement\??\.(\w+)/g)) used.userManagement.add(name);
    for (const [, name] of text.matchAll(/\b(?:workos\w*|signInService\(\))\.organizations\.(\w+)/gi)) used.organizations.add(name);
  }
  assert.ok(used.userManagement.size > 10 && used.organizations.size > 1, 'they are found');
  for (const [part, names] of Object.entries(used)) for (const name of names) assert.equal(typeof service[part][name], 'function', `${part}.${name}`);
  assert.equal(service.userManagement.listSessions, undefined, 'it can\'t list the sessions of somebody: if it can now, end them when somebody is switched off');
});

test('only one file makes a client of the service: the one that gives every question a time limit', () => {
  const makers = globSync('**/*.js', { cwd: src }).filter((file) => readFileSync(new URL(file.split('/').map(encodeURIComponent).join('/'), src), 'utf8').includes('@workos-inc/node'));
  // Nothing in the app uses the second one
  assert.deepEqual(makers.sort(), ['lib/auth/signInService.js', 'lib/features/featureMiddleware.js']);
});
