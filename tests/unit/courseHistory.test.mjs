// Run with: node --test tests/unit/courseHistory.test.mjs
// Every route that writes to a course's history names the signed-in person: not a name the
// request claims, and not the course's author, who may have had nothing to do with it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { withoutComments } from './helpers/routeGuardCheck.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
// Loading the plan check starts the payment client, which wants a key. No call is made.
process.env.STRIPE_SECRET_KEY ||= 'sk_test_placeholder';

const A = { subOrganizationIds: [1], userId: 'user_a', organizationId: 'org-a', permissions: [] };
let store;
function reset() {
  store = createSchemaDb({
    user: [{ id: 'u-a', workos_user_id: 'user_a', firstName: 'Signed', lastName: 'In', name: 'Signed In', email: 'a@example.test' }],
    courses: [{ id: 5, title: 'Course', version: '1.0', authorName: 'The Author', sub_organizationId: 1 }],
    modules: [{ id: 51, title: 'Module', courseId: 5, moduleOrder: 1, customDuration: 45 }],
    activities: [{ id: 511, title: 'Activity', moduleId: 51 }],
    projects: [{ id: 10, title: 'Project', sub_organizationId: 1 }],
    events: [{ id: 101, title: 'Event', projectId: 10, courseId: 5 }]
  });
}
reset();
useAsSharedClient(() => store);

const WRITERS = [
  ['courses/createActivity', 'POST', { moduleId: 51, title: 'New' }],
  ['courses/updateActivity', 'PUT', { id: 511, title: 'Renamed', summary: 'Changed' }],
  ['courses/deleteActivity', 'DELETE', { id: '511' }],
  ['courses/db-create-module', 'POST', { module: { title: 'New', courseId: 5 } }],
  ['courses/db-update-module', 'POST', { moduleId: 51, editedModule: { title: 'Renamed', summary: 'Changed' } }],
  ['courses/db-delete-module', 'POST', { moduleId: 51 }],
  ['courses/clear-duration-override', 'POST', { moduleId: 51 }],
  ['courses/updateCourse', 'POST', { id: 5, title: 'Renamed' }],
  ['calendar/db-create-event', 'POST', { projectId: 10, newEvent: { title: 'New', courseId: 5, start: '2027-01-06T14:00:00.000Z', end: '2027-01-06T15:00:00.000Z' } }],
  ['events/duplicate', 'POST', { eventId: 101, start: '2027-01-06', end: '2027-01-06' }],
  ['events/save-module-progress', 'POST', { eventId: 101, moduleId: 51 }]
];
const CLAIMS = { changedByName: 'Somebody Else', createdByName: 'Somebody Else', markedByName: 'Somebody Else' };

const ROUTES = fileURLToPath(new URL('../../src/pages/api/', import.meta.url));
const load = async (path) => (await import(new URL(`../../src/pages/api/${path}.js`, import.meta.url).href)).default;

test('every route that writes to the history is in the list', () => {
  const writers = readdirSync(ROUTES, { recursive: true })
    .map((name) => name.replaceAll('\\', '/'))
    .filter((name) => name.endsWith('.js') && /\b(createAuditLog|recordChange|recordNew|recordRemoval)\(|course_audit_logs\.create/.test(withoutComments(readFileSync(ROUTES + name, 'utf8'))))
    .map((name) => name.replace(/\.js$/, ''));
  assert.deepEqual(writers.sort(), WRITERS.map(([path]) => path).sort());
});

for (const [path, method, values] of WRITERS) {
  test(`${path}: the history names the signed-in person`, async () => {
    const route = await load(path);
    const write = async () => {
      const known = route[method] ? method : Object.keys(route).find((name) => /^(POST|PUT|PATCH)$/.test(name));
      const inQuery = known === 'DELETE';
      const res = await callRoute(route, known, { [inQuery ? 'query' : 'body']: { ...values, ...CLAIMS }, orgContext: A });
      assert.ok(res.statusCode < 300, `${res.statusCode} ${JSON.stringify(res.body)}`);
      assert.equal(store.tables.course_audit_logs?.length, 1, 'one entry');
      return store.tables.course_audit_logs[0];
    };
    reset();
    const entry = await write();
    assert.deepEqual([entry.courseId, entry.changedBy, entry.changedByName], [5, 'user_a', 'Signed In']);
    // An account without a name: a neutral word, not an address and not the author
    reset();
    Object.assign(store.tables.user[0], { firstName: '', lastName: '', name: 'a@example.test' });
    assert.equal((await write()).changedByName, 'Author');
  });
}

test('a name that cannot be read does not fail what the person did', async () => {
  reset();
  const { findUnique } = store.db.user;
  store.db.user.findUnique = async () => { throw new Error('the database stopped'); };
  const log = console.error;
  console.error = () => {};
  try {
    const res = await callRoute(await load('courses/updateActivity'), 'PUT', { body: { id: 511, title: 'Renamed' }, orgContext: A });
    assert.equal(res.statusCode, 200);
  } finally {
    console.error = log;
    store.db.user.findUnique = findUnique;
  }
  assert.equal(store.tables.activities[0].title, 'Renamed');
  assert.equal(store.tables.course_audit_logs[0].changedByName, 'Author');
});

test('the history as its screen asks for it: by kind, by change, by day, and twenty at a time', async () => {
  const route = await load('courses/[courseId]/audit-history');
  const at = (day, time = '12:00:00.000') => new Date(`2027-01-${String(day).padStart(2, '0')}T${time}Z`);
  store = createSchemaDb({
    courses: [{ id: 5, title: 'Course', sub_organizationId: 1 }, { id: 6, title: 'Another', sub_organizationId: 1 }],
    course_audit_logs: [
      ...Array.from({ length: 25 }, (_, n) => ({ id: n + 1, courseId: 5, entityType: n % 2 ? 'module' : 'course', actionType: n === 3 ? 'delete' : 'update', changedAt: at(n + 1), changedBy: 'user_a' })),
      { id: 90, courseId: 5, entityType: 'course', actionType: 'create', changedAt: at(28, '23:59:59.998') },
      { id: 99, courseId: 6, entityType: 'module', actionType: 'delete', changedAt: at(4) }
    ]
  });
  const ask = async (query) => {
    const { statusCode, body } = await callRoute(route, 'GET', { query: { courseId: '5', limit: '20', offset: '0', ...query }, orgContext: { subOrganizationIds: [1], userId: 'user_a' } });
    assert.equal(statusCode, 200);
    return [body.history.map(({ id }) => id), body.pagination.total, body.pagination.hasMore];
  };
  const down = (from, to) => Array.from({ length: from - to + 1 }, (_, n) => from - n);
  assert.deepEqual(await ask({}), [[90, ...down(25, 7)], 26, true], 'the newest first');
  assert.deepEqual(await ask({ offset: '20' }), [down(6, 1), 26, false]);
  assert.deepEqual(await ask({ entityType: 'module' }), [down(24, 2).filter((id) => id % 2 === 0), 12, false]);
  assert.deepEqual(await ask({ actionType: 'delete' }), [[4], 1, false]);
  assert.deepEqual(await ask({ startDate: '2027-01-25' }), [[90, 25], 2, false]);
  assert.deepEqual(await ask({ endDate: '2027-01-02' }), [[2, 1], 2, false], 'the last day as a whole');
  assert.deepEqual(await ask({ startDate: '2027-01-28', endDate: '2027-01-28' }), [[90], 1, false], 'until its last moment');
  assert.deepEqual(await ask({ entityType: '', actionType: '', startDate: '', endDate: '', limit: '', offset: '' }), await ask({}), 'an empty filter is none');
});
