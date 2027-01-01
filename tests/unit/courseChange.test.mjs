// Run with: node --test tests/unit/courseChange.test.mjs
// A course gets a new version when its content is another one, not when a screen saves the whole record again.
// The history has a line for what changed, and none for what didn't.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

let store;
useAsSharedClient(() => store);
test.beforeEach((t) => {
  t.mock.method(console, 'warn', () => {}); // the fields that the screens send along
  store = createSchemaDb({
    courses: [{ id: 10, title: 'Course', sub_organizationId: 1, createdBy: 'user_a', version: '1.2.3' }],
    modules: [{ id: 20, title: 'Module', courseId: 10, published: true, summary: null, content: 'Text', customDuration: 45, moduleStatus: 'draft', backgroundImg: null, moduleOrder: 1, level: null }],
    activities: [{ id: 30, title: 'Activity', moduleId: 20, summary: 'About it', content: null, contentUrl: null, duration: 30, activityType: 'video', ActivityOrder: 1 }],
    user: [{ id: 'u-1', workos_user_id: 'user_a', email: 'a@example.test', name: 'A Person' }]
  });
});

const orgContext = { subOrganizationIds: [1], userId: 'user_a', organizationId: 'org-a' };
const names = ['db-update-module', 'updateActivity', 'clear-duration-override'];
const routes = Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await import(new URL(`../../src/pages/api/courses/${name}.js`, import.meta.url).href)).default])));
/** As a browser sends it. The version that the page is told, the saved one, and the new lines of the history */
async function send(name, method, body) {
  const before = store.tables.course_audit_logs?.length ?? 0;
  const res = await callRoute(routes[name], method, { orgContext, query: {}, body: JSON.parse(JSON.stringify(body)) });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  if (name === 'updateActivity') assert.equal(res.body.courseId, 10, 'the page is told of which course');
  const lines = (store.tables.course_audit_logs ?? []).slice(before);
  return { told: res.body.courseVersion, saved: store.tables.courses[0].version, lines: lines.map(({ fieldChanges, previousVersion, newVersion, versionBumpType }) => ({ fieldChanges, previousVersion, newVersion, versionBumpType })) };
}
/** The page sends the whole module, as it saw it last */
const saveModule = (changes) => send('db-update-module', 'PUT', { moduleId: 20, editedModule: { ...store.tables.modules[0], summary: store.tables.modules[0].summary ?? '', activities: [], ...changes } });
const SAME = { told: '1.2.3', saved: '1.2.3' };

test('a module renamed, sent whole: the version stays, and the history has the two titles', async () => {
  assert.deepEqual(await saveModule({ title: 'Renamed' }), {
    ...SAME, lines: [{ fieldChanges: { title: { from: 'Module', to: 'Renamed' } }, previousVersion: '1.2.3', newVersion: '1.2.3', versionBumpType: null }]
  });
});

test('saved as it was: no version, and no line in the history', async () => {
  assert.deepEqual(await saveModule({}), { ...SAME, lines: [] });
  // Its window sends an empty text for a link that there never was
  const { title, summary, duration, activityType } = store.tables.activities[0];
  assert.deepEqual(await send('updateActivity', 'PUT', { id: 30, title, summary, duration, activityType, contentUrl: '' }), { ...SAME, lines: [] });
  assert.equal(store.tables.activities[0].contentUrl, '');
});

test('each field of a module\'s content raises the version in the middle', async () => {
  let version = 2;
  for (const [field, value] of Object.entries({ summary: 'About it', content: 'Another text', customDuration: 60, moduleStatus: 'review', backgroundImg: 'https://files.example/a.png' })) {
    const from = store.tables.modules[0][field];
    const { told, saved, lines } = await saveModule({ title: 'Renamed too', [field]: value });
    const previousVersion = version === 2 ? '1.2.3' : `1.${version}.0`; version += 1;
    assert.deepEqual([told, saved], [`1.${version}.0`, `1.${version}.0`], field);
    assert.deepEqual(lines.map(({ fieldChanges: { title: _, ...rest }, ...line }) => ({ ...line, rest })), [{ rest: { [field]: { from, to: value } }, previousVersion, newVersion: saved, versionBumpType: 'minor' }]);
  }
});

test('whether a module is published is in the history, without a new version', async () => {
  const { lines, ...versions } = await saveModule({ published: false });
  assert.deepEqual([versions, lines[0].fieldChanges, lines.length], [SAME, { published: { from: true, to: false } }, 1]);
});

test('a module\'s own duration taken off is a change of its content, and only once', async () => {
  const { told, saved, lines } = await send('clear-duration-override', 'POST', { moduleId: 20 });
  assert.deepEqual([told, saved, lines], ['1.3.0', '1.3.0', [{ fieldChanges: { customDuration: { from: 45, to: null } }, previousVersion: '1.2.3', newVersion: '1.3.0', versionBumpType: 'minor' }]]);
  // The page sends the whole module after it
  assert.deepEqual(await saveModule({ duration: null }), { told: '1.3.0', saved: '1.3.0', lines: [] });
  assert.deepEqual(await send('clear-duration-override', 'POST', { moduleId: 20 }), { told: '1.3.0', saved: '1.3.0', lines: [] });
});

test('an activity that is another one now raises the last number, its title too', async () => {
  const first = await send('updateActivity', 'PUT', { id: 30, title: 'Renamed', duration: 30 });
  assert.deepEqual(first, { told: '1.2.4', saved: '1.2.4', lines: [{ fieldChanges: { title: { from: 'Activity', to: 'Renamed' } }, previousVersion: '1.2.3', newVersion: '1.2.4', versionBumpType: 'patch' }] });
  const second = await send('updateActivity', 'PUT', { id: 30, title: 'Renamed', duration: 0 });
  assert.deepEqual([second.saved, second.lines[0].fieldChanges], ['1.2.5', { duration: { from: 30, to: 0 } }]);
});
