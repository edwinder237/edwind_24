// Run with: node --test tests/unit/signedInOrganization.test.mjs
// What somebody of the second organization saves is kept in their organization and under their own
// name, whatever organization or name the request itself holds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { twoOrganizations, twinOf, OWN_CONTEXT } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.STRIPE_SECRET_KEY = 'made_up';
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref();
let store;
useAsSharedClient(() => store);
const { createScopedDb } = await import('../../src/lib/api/scopedDb.js');

const t = (id) => twinOf(id);
const SECOND = {
  ...OWN_CONTEXT,
  userId: t(OWN_CONTEXT.userId),
  organizationId: t(OWN_CONTEXT.organizationId),
  workosOrgId: t(OWN_CONTEXT.workosOrgId),
  subOrganizationIds: OWN_CONTEXT.subOrganizationIds.map(t)
};
// Names and an organization in the request: none of them may be used
const CLAIMED = { createdBy: 'somebody', updatedBy: 'somebody', completedBy: 'somebody', sub_organizationId: 1 };

async function send(path, method, values, query = {}) {
  const { default: route } = await import(new URL(`../../src/pages/api/${path}.js`, import.meta.url));
  const res = makeRes();
  const body = { ...CLAIMED, ...values };
  await route[method]({ method, url: '/', query, body, orgContext: structuredClone(SECOND), headers: {}, cookies: {}, db: createScopedDb(SECOND) }, res);
  assert.ok(res.statusCode < 300, `${method} ${path}: ${res.statusCode} ${JSON.stringify(res.body)}`);
  return res.body;
}
const fresh = (prepare = () => {}) => { const tables = twoOrganizations(); prepare(tables); store = createSchemaDb(tables); };
const last = (table) => store.tables[table].at(-1);
const row = (table, id) => store.tables[table].find((entry) => entry.id === id);

test('a new trainer and a new course belong to the signed-in person\'s organization', async () => {
  fresh();
  await send('instructors/createInstructor', 'POST', { firstName: 'N', lastName: 'N', email: 'n@example.test' });
  const { sub_organizationId, createdBy, updatedBy } = last('instructors');
  assert.deepEqual([sub_organizationId, createdBy, updatedBy], [t(1001), SECOND.userId, SECOND.userId]);
  await send('courses/createCourse', 'POST', { title: 'N' });
  assert.deepEqual([last('courses').sub_organizationId, last('courses').createdBy], [t(1001), SECOND.userId]);
});

test('the author of a new course is who creates it, unless another name is typed, and can be changed later', async () => {
  const authorOf = async (values, prepare) => {
    fresh((tables) => prepare?.(tables.user.find(({ workos_user_id }) => workos_user_id === SECOND.userId)));
    await send('courses/createCourse', 'POST', { title: 'N', ...values });
    return last('courses').authorName;
  };
  const named = (person) => Object.assign(person, { firstName: 'Ann', lastName: 'Lee' });
  assert.equal(await authorOf({}, named), 'Ann Lee');
  assert.equal(await authorOf({ authorName: '' }, named), 'Ann Lee');
  assert.equal(await authorOf({ authorName: 'Typed' }, named), 'Typed');
  assert.equal(await authorOf({}, (person) => Object.assign(person, { firstName: null, lastName: null, name: 'ann@example.test' })), null, 'never an email address');
  await authorOf({}, named);
  await send('courses/updateCourse', 'PUT', { id: last('courses').id, title: 'N', authorName: 'Another' });
  assert.equal(last('courses').authorName, 'Another');
});

test('a trainer can be changed without naming who changes it', async () => {
  fresh();
  await send('instructors/updateInstructor', 'PUT', { id: t(1501), status: 'inactive', updatedBy: undefined });
  assert.deepEqual([row('instructors', t(1501)).status, row('instructors', t(1501)).updatedBy], ['inactive', SECOND.userId]);
  assert.equal(row('instructors', 1501).updatedBy, undefined);
});

test('project settings and training plans keep the signed-in person as author', async () => {
  fresh();
  await send('projects/update-project-settings', 'PUT', { projectId: t(1301), timezone: 'UTC' });
  assert.equal(row('project_settings', t(1311)).updatedBy, SECOND.userId);
  await send('projects/update-project-settings', 'PUT', { projectId: t(1302), timezone: 'UTC' });
  assert.equal(last('project_settings').createdBy, SECOND.userId);
  await send('training-plans/create', 'POST', { title: 'N', curriculumId: t(1801), projectId: t(1302), days: [] });
  assert.equal(last('training_plans').createdBy, SECOND.userId);
  await send('training-plans/update', 'PUT', { id: t(1831), title: 'X', days: [] });
  assert.equal(row('training_plans', t(1831)).updatedBy, SECOND.userId);
});

for (const [itemType, table, item, progress] of [
  ['course', 'project_course_checklist_progress', 1751, 1821],
  ['curriculum', 'project_curriculum_checklist_progress', 1812, 1824]
]) {
  test(`a ${itemType} checklist item: completed by the signed-in person, and a later note keeps that name`, async () => {
    const mark = (values) => send('projects/checklist-progress', 'POST', { projectId: t(1301), checklistItemId: t(item), itemType, ...values });
    fresh();
    await mark({ completed: true });
    assert.equal(row(table, t(progress)).completedBy, SECOND.userId);
    await mark({ completed: false });
    assert.equal(row(table, t(progress)).completedBy, null);
    // Completed by a colleague before
    fresh((tables) => Object.assign(tables[table].find((entry) => entry.id === t(progress)), { completed: true, completedBy: 'foreign-colleague' }));
    await mark({ completed: true, notes: 'a note' });
    assert.deepEqual([row(table, t(progress)).completedBy, row(table, t(progress)).notes], ['foreign-colleague', 'a note']);
    // Without a record so far
    fresh((tables) => { tables[table] = []; });
    await mark({ completed: true });
    assert.deepEqual([last(table).completedBy, last(table).createdBy], [SECOND.userId, SECOND.userId]);
  });
}

test('a checklist record changed by its own number follows the same rule', async () => {
  fresh();
  await send('projects/checklist-progress', 'PUT', { completed: true }, { id: String(t(1821)) });
  assert.equal(row('project_course_checklist_progress', t(1821)).completedBy, SECOND.userId);
});

test('no screen sends a fixed organization or a made-up author', () => {
  const files = ['src/pages', 'src/sections', 'src/components', 'src/store']
    .flatMap((dir) => readdirSync(dir, { recursive: true }).map((name) => `${dir}/${name}`))
    .filter((name) => name.endsWith('.js') && !name.startsWith('src/pages/api/'));
  assert.ok(files.length > 300);
  const fixed = /\b(sub_)?organizationId: *(['"][^'"]|\d)|\b(createdBy|updatedBy|completedBy)['"]?\s*[:=]\s*['"]/i;
  assert.deepEqual(files.filter((name) => fixed.test(readFileSync(name, 'utf8'))), []);
});
