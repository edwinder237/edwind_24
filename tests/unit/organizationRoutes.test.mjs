// Run with: node --test tests/unit/organizationRoutes.test.mjs
//
// Reads the source tree (no code is run) to check who may call the organization routes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = path => readFileSync(`${root}${path}`, 'utf8');
const scopeOf = path => (read(path).match(/createHandler\(\{[\s\S]*?scope: '(\w+)'/) || [])[1];

test('creating, renaming and deleting a sub-organization is for admins', () => {
  assert.equal(scopeOf('src/pages/api/organization/sub-organizations/create.js'), 'admin');
  assert.equal(scopeOf('src/pages/api/organization/sub-organizations/[id].js'), 'admin');
});

test('listing the sub-organizations of the signed-in organization stays open to its members', () => {
  assert.equal(scopeOf('src/pages/api/organization/sub-organizations/index.js'), 'org');
});

test('changing organization settings is for admins', () => {
  assert.equal(scopeOf('src/pages/api/organization/update-organization.js'), 'admin');
  assert.equal(scopeOf('src/pages/api/organization/upload-logo.js'), 'admin');
});

test('there is no route that lists every organization', () => {
  assert.ok(!existsSync(`${root}src/pages/api/organizations/fetchOrganizations.js`));
  assert.ok(!existsSync(`${root}src/pages/api/organizations`), 'the folder held only that route');
});
