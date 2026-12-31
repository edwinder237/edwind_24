// Run with: node --test tests/unit/roleCounts.test.mjs
// The people per role in the owner console. The query itself runs here, on SQLite in memory: it is
// written in the SQL that SQLite and PostgreSQL share.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.WORKOS_API_KEY = 'made_up';
globalThis.fetch = async () => { throw new Error('no test reaches the network'); };
let store;
useAsSharedClient(() => store);
const { default: route } = await import('../../src/pages/api/internal/organizations.js');
const { getUserPermissions } = await import('../../src/lib/auth/permissionService.js');
const { isAdmin } = await import('../../src/lib/auth/roleNormalization.js');

const ROLES = [
  { id: 1, slug: 'training_manager', name: 'Training Manager', hierarchyLevel: 2 },
  { id: 2, slug: 'instructor', name: 'Instructor', hierarchyLevel: 3 },
  { id: 3, slug: 'viewer', name: 'Viewer', hierarchyLevel: 4 }
];
/** [name, organization, sign-in role, app role, what is different] */
const PEOPLE = [
  ['ana', 'a', 'member', 1], ['ben', 'a', 'member', 3], ['cai', 'a', 'member', 3], ['dee', 'a', 'member', null],
  ['eve', 'a', 'admin', null], ['fay', 'a', 'Admin', 3], ['gus', 'a', 'owner', null],
  ['hal', 'a', 'member', null, { isActive: false }], ['ida', 'a', 'member', 3, { deletedAt: new Date() }], ['jon', 'a', 'member', 3, { status: 'inactive' }],
  ['kim', 'b', 'member', 2], ['lea', 'b', 'member', null], ['moe', 'b', 'member', null],
  // Without an assignment, the sign-in role decides
  ['ned', 'b', 'instructor', null], ['oda', 'b', 'Instructor', null], ['pam', 'b', 'project manager', null], ['quy', 'b', 'viewer', null],
  ['rex', 'b', 'org-admin', null], ['sue', 'b', 'project-manager', null], ['wes', 'b', 'project-manager', null], ['xia', 'b', 'Member', null], ['tom', 'b', 'instructor', 3],
  // A deleted organization
  ['una', 'gone', 'member', null], ['vic', 'gone', 'instructor', null]
];

function tables() {
  const rows = { organizations: ['a', 'b', 'c', 'gone'].map((id) => ({ id, title: `Company ${id}`, status: 'active', deletedAt: id === 'gone' ? new Date() : null })), system_roles: ROLES, user: [], organization_memberships: [], user_role_assignments: [] };
  const join = (name, organizationId, workos_role, roleId, status = 'active') => {
    rows.organization_memberships.push({ id: `${name}-${organizationId}`, userId: name, organizationId, workos_membership_id: `w-${name}-${organizationId}`, workos_role, status });
    if (roleId) rows.user_role_assignments.push({ id: rows.user_role_assignments.length + 1, userId: name, organizationId, roleId, assignedBy: 'x', isActive: true });
  };
  for (const [name, organizationId, workosRole, roleId, { isActive = true, deletedAt = null, status } = {}] of PEOPLE) {
    rows.user.push({ id: name, workos_user_id: `wos-${name}`, name, email: `${name}@example.test`, isActive, deletedAt });
    join(name, organizationId, workosRole, roleId, status);
  }
  // Ana is a manager in a, and has no role in b
  join('ana', 'b', 'member', null);
  return rows;
}

/** The app's stand-in database, with its raw queries run by SQLite on the same rows */
function database({ fails = false } = {}) {
  const made = createSchemaDb(tables());
  const sqlite = new DatabaseSync(':memory:');
  const NAMES = { users: 'user', organizations: 'organizations', organization_memberships: 'organization_memberships', user_role_assignments: 'user_role_assignments', system_roles: 'system_roles' };
  for (const [table, model] of Object.entries(NAMES)) {
    const rows = made.tables[model];
    const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
    sqlite.exec(`CREATE TABLE "${table}" (${columns.map((column) => `"${column}"`).join(', ')})`);
    const insert = sqlite.prepare(`INSERT INTO "${table}" VALUES (${columns.map(() => '?').join(', ')})`);
    for (const row of rows) insert.run(...columns.map((column) => (typeof row[column] === 'boolean' ? Number(row[column]) : row[column] instanceof Date ? row[column].toISOString() : row[column] ?? null)));
  }
  const limits = [];
  let grouped = 0;
  made.db = Object.assign(Object.create(made.db), {
    $executeRaw: async (parts, ...values) => { limits.push([parts.join('?'), ...values]); return 1; },
    $queryRaw: async (query) => {
      grouped += 1;
      if (fails) throw Object.assign(new Error('ana@example.test'), { code: 'P2010' });
      return sqlite.prepare(query.sql).all(...query.values).map((row) => ({ ...row, people: BigInt(row.people) }));
    },
    $transaction: (work) => Promise.all(work)
  });
  return { ...made, limits, grouped: () => grouped };
}

async function list(query = {}, options) {
  store = database(options);
  const res = makeRes();
  await route.GET({ method: 'GET', url: '/api/internal/organizations', query, headers: {}, cookies: {} }, res);
  assert.equal(res.statusCode, 200);
  return res.body;
}
const COUNT = { countRoles: 'true' };

const row = (role, level, people, { signInOnly = false, signedInAs = null } = {}) => ({ role, level, signInOnly, signedInAs, people });
const SIGN_IN = { signInOnly: true };
const UNKNOWN = { signedInAs: 'project-manager' };

test('people per role: no administrators, nobody switched off, deleted or gone', async () => {
  const { roles } = await list(COUNT);
  assert.deepEqual(roles.byOrganization, {
    a: [row('Training Manager', 2, 1), row('Viewer', 4, 2), row(null, 6, 1)],
    b: [
      row('org-admin', 1, 1, SIGN_IN), row('Project Manager', 2, 1, SIGN_IN), row('Instructor', 3, 1), row('Instructor', 3, 2, SIGN_IN),
      row('Viewer', 4, 1), row('Viewer', 5, 1, SIGN_IN), row(null, 6, 4), row(null, 6, 2, UNKNOWN)
    ]
  });
  assert.deepEqual(roles.total, [
    row('org-admin', 1, 1, SIGN_IN), row('Training Manager', 2, 1), row('Project Manager', 2, 1, SIGN_IN), row('Instructor', 3, 1), row('Instructor', 3, 2, SIGN_IN),
    row('Viewer', 4, 3), row('Viewer', 5, 1, SIGN_IN), row(null, 6, 5), row(null, 6, 2, UNKNOWN)
  ]);
});

test('the count gives everybody the level and the role that the server gives them', async () => {
  const { roles } = await list(COUNT);
  const server = {};
  for (const { userId, organizationId, workos_role, status } of store.tables.organization_memberships) {
    const { isActive, deletedAt } = store.tables.user.find(({ id }) => id === userId);
    if (isAdmin(workos_role) || !isActive || deletedAt || status !== 'active' || organizationId === 'gone') continue;
    const { hierarchyLevel, appRole } = await getUserPermissions(`wos-${userId}`, organizationId, workos_role);
    const key = `${organizationId}, level ${hierarchyLevel}, assigned: ${appRole?.name ?? 'nothing'}`;
    server[key] = (server[key] ?? 0) + 1;
  }
  const counted = {};
  for (const [organizationId, list] of Object.entries(roles.byOrganization)) {
    for (const { role, level, signInOnly, people } of list) {
      const key = `${organizationId}, level ${level}, assigned: ${signInOnly || !role ? 'nothing' : role}`;
      counted[key] = (counted[key] ?? 0) + people;
    }
  }
  assert.deepEqual(counted, server);
});

test('the total is over all organizations, also when the list shows only some', async () => {
  const body = await list({ ...COUNT, search: 'Company a' });
  assert.deepEqual(body.organizations.map((org) => org.id), ['a']);
  assert.equal(body.roles.total.reduce((sum, { people }) => sum + people, 0), 17);
});

test('one query with a time limit, whatever the number of organizations, and no names in the answer', async () => {
  const body = await list(COUNT);
  assert.equal(store.grouped(), 1);
  assert.deepEqual(store.limits, [["SELECT set_config('statement_timeout', ?, true)", '3000']]);
  for (const [name] of PEOPLE) assert.doesNotMatch(JSON.stringify(body), new RegExp(`\\b${name}\\b`));
});

test('when the people cannot be counted, the list is still shown and the log holds no address', async () => {
  const lines = [];
  const { error } = console;
  console.error = (...parts) => lines.push(JSON.stringify(parts));
  let body;
  try { body = await list(COUNT, { fails: true }); } finally { console.error = error; }
  assert.deepEqual([body.organizations.length > 0, body.roles], [true, null]);
  assert.match(lines.join(), /Counting the people per role failed/);
  assert.doesNotMatch(lines.join(), /example\.test/);
});

test('nobody is counted unless the page asks for it', async () => {
  for (const query of [{}, { search: 'Company', sortBy: 'title' }, { countRoles: 'false' }]) {
    const body = await list(query);
    assert.deepEqual([body.organizations.length > 0, body.roles, store.grouped()], [true, undefined, 0]);
  }
});

test('only the platform owner can ask', () => assert.equal(route.scope, 'platform'));
