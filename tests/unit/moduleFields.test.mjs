// Run with: node --test tests/unit/moduleFields.test.mjs
// The routes that change a course's modules say what they accept. Here: what their screens really send is saved as it
// was, a module that the screen saw earlier brings nothing older back, and a refusal says what is wrong.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, fillRow, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

const EDITED = { entityMap: {}, blocks: [{ key: 'default', text: 'What was written', type: 'unstyled', depth: 0, inlineStyleRanges: [], entityRanges: [], data: {} }] };
let store;
useAsSharedClient(() => store);
test.beforeEach((t) => {
  t.mock.method(console, 'warn', () => {}); // the fields that the screens send along
  store = createSchemaDb({
    courses: [{ id: 10, title: 'Course', sub_organizationId: 1, createdBy: 'user_a', version: '1.0.0' }],
    modules: [
      fillRow('modules', { id: 20, title: 'First', courseId: 10, moduleOrder: 0, published: true, level: 'Beginner', JSONContent: EDITED }),
      fillRow('modules', { id: 21, title: 'Second', courseId: 10, moduleOrder: 1, published: false })
    ],
    activities: [fillRow('activities', { id: 30, title: 'Activity', moduleId: 20, ActivityOrder: 1, published: true })],
    user: [{ id: 'u-1', workos_user_id: 'user_a', email: 'a@example.test', name: 'A' }]
  });
});

const orgContext = { subOrganizationIds: [1], userId: 'user_a', organizationId: 'org-a' };
const load = async (name) => (await import(new URL(`../../src/pages/api/courses/${name}.js`, import.meta.url).href)).default;
const names = ['db-create-module', 'db-update-module', 'db-update-module-content', 'db-delete-module', 'duplicate-module', 'update-module-level', 'clear-duration-override'];
const routes = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await load(name)])));
/** As a browser sends it */
const send = (name, body, method = 'POST') => callRoute(routes[name], method, { orgContext, body: JSON.parse(JSON.stringify(body)) });
const row = (id) => store.tables.modules.find((one) => one.id === id);
/** What the course page has of a module: the record with its activities */
const shown = (id) => structuredClone({ ...row(id), activities: store.tables.activities.filter((one) => one.moduleId === id) });
const fields = (res) => [res.statusCode, res.body.details?.fields];

test('a module added on the course page is saved with everything that the page sends', async () => {
  const sent = { title: 'New Module', summary: 'Click to edit this module', content: 'Sample Content', JSONContent: EDITED, published: true, moduleStatus: 'active', backgroundImg: null, courseId: 10, moduleOrder: 2 };
  const res = await send('db-create-module', { module: sent });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const made = row(res.body.module.id);
  assert.deepEqual(Object.fromEntries(Object.keys(sent).map((name) => [name, made[name]])), sent);
  assert.equal(made.customDuration ?? null, null);
});

test('a module with only a title gets the usual start', async () => {
  const res = await send('db-create-module', { module: { title: 'Bare', courseId: '10', duration: '45', summary: '', published: null } });
  const { summary, content, JSONContent, customDuration, published, moduleStatus, backgroundImg, moduleOrder } = row(res.body.module.id);
  assert.deepEqual({ summary, content, JSONContent, customDuration, published, moduleStatus, backgroundImg, moduleOrder },
    { summary: 'Sample Summary', content: 'Sample Content', JSONContent: {}, customDuration: 45, published: true, moduleStatus: 'active', backgroundImg: null, moduleOrder: 1 });
  const draft = await send('db-create-module', { module: { title: 'Draft', courseId: 10, duration: 0, published: false } });
  assert.deepEqual([row(draft.body.module.id).published, row(draft.body.module.id).customDuration], [false, null]);
});

test('another title, sent with the whole module: only the title changes', async () => {
  for (const method of ['POST', 'PUT']) {
    const was = shown(20);
    const res = await send('db-update-module', { moduleId: 20, editedModule: { ...was, title: `Renamed ${method}`, lastUpdated: '2027-01-01T10:00:00.000Z' } }, method);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const { lastUpdated: _, activities, ...rest } = was;
    assert.deepEqual(Object.fromEntries(Object.keys(rest).map((name) => [name, row(20)[name]])), { ...rest, title: `Renamed ${method}` });
    assert.equal(activities.length, 1);
  }
});

test('a title typed on a page that is behind brings no older place, level or content back', async () => {
  const seen = shown(20);
  Object.assign(row(20), { moduleOrder: 4, level: 'Advanced', JSONContent: { ...EDITED, blocks: [] } });
  const res = await send('db-update-module', { moduleId: 20, editedModule: { ...seen, title: 'Renamed' } });
  assert.equal(res.statusCode, 200);
  const { title, moduleOrder, level, JSONContent } = row(20);
  assert.deepEqual({ title, moduleOrder, level, JSONContent }, { title: 'Renamed', moduleOrder: 4, level: 'Advanced', JSONContent: { ...EDITED, blocks: [] } });
});

test('never another number, another course, or other dates', async () => {
  const { createdAt } = row(20);
  await send('db-update-module', { moduleId: 20, editedModule: { id: 21, courseId: 99, course: { connect: { id: 99 } }, createdAt: '2001-01-01T00:00:00.000Z', title: 'Renamed' } });
  assert.deepEqual([row(20).title, row(20).courseId, row(20).createdAt, row(21).title], ['Renamed', 10, createdAt, 'Second']);
});

test('its own duration can be taken off, and what can\'t be empty stays', async () => {
  Object.assign(row(20), { duration: 30, customDuration: 45 });
  const res = await send('db-update-module', { moduleId: 20, editedModule: { ...shown(20), duration: null, customDuration: null, title: '', published: null } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual([row(20).duration, row(20).customDuration, row(20).title, row(20).published], [null, null, 'First', true]);
});

test('whatever a module holds already, it can still get another name', async () => {
  const held = { summary: 'x'.repeat(50_000), content: 'x'.repeat(50_000), backgroundImg: `data:image/png;base64,${'x'.repeat(500_000)}`, moduleStatus: 'whatever it was', duration: 2 ** 31 - 1, customDuration: 0 };
  for (const JSONContent of [null, 'a text', ['a list'], { blocks: [{ text: 'x'.repeat(200_000) }] }]) {
    Object.assign(row(20), held, { JSONContent, level: 'Something else', moduleOrder: null });
    const res = await send('db-update-module', { moduleId: 20, editedModule: { ...shown(20), title: 'Renamed' } });
    assert.deepEqual([res.statusCode, row(20).title, row(20).JSONContent], [200, 'Renamed', JSONContent], JSON.stringify(res.body).slice(0, 200));
    row(20).title = 'First';
  }
});

test('the editor\'s content is saved whole, with every field of its own', async () => {
  const content = { ...EDITED, version: 3, blocks: [{ text: 'Two\nlines, é 😀 and \\u0000 as typed', marks: [null, 1, true], '': { deep: [[{}]] } }] };
  const res = await send('db-update-module-content', { selectedModuleId: 20, editedJSON: content });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(row(20).JSONContent, content);
  assert.deepEqual(store.writes.map(({ model, op }) => `${op} ${model}`), ['update modules']);
});

test('a copy goes to the end of its course, also where some modules have no place yet', async () => {
  const others = [{ id: 28, title: 'Of another course', courseId: 11, moduleOrder: 50 }, { id: 29, title: 'Of another course', courseId: 11, moduleOrder: null }];
  store.tables.modules.push(...others);
  const own = () => store.tables.modules.filter((one) => one.courseId === 10);
  const order = () => own().sort((a, b) => a.moduleOrder - b.moduleOrder).map((one) => `${one.title} ${one.moduleOrder}`);
  await send('duplicate-module', { moduleId: 20 });
  assert.deepEqual(order(), ['First 0', 'Second 1', 'First (Copy) 2']);
  // The list shows the ones without a place behind the others, and that stays
  for (const [places, expected] of [
    [[null, 5, null], ['Second 5', 'First 6', 'First (Copy) 7', 'Second (Copy) 8']],
    [[null, null, null], ['First 1', 'Second 2', 'First (Copy) 3', 'Second (Copy) 4']]
  ]) {
    store.tables.modules = store.tables.modules.filter((one) => one.title !== 'Second (Copy)');
    own().forEach((one, i) => { one.moduleOrder = places[i]; });
    assert.equal((await send('duplicate-module', { moduleId: 21 })).statusCode, 200);
    assert.deepEqual(order(), expected);
  }
  assert.deepEqual(others.map((one) => one.moduleOrder), [50, null], 'another course keeps its places');
});

const MODULE = { title: 'New', courseId: 10 };
const REFUSED = [
  ['db-create-module', {}, { module: 'The module is missing' }],
  ['db-create-module', { module: [MODULE] }, { module: 'The module can\'t be read' }],
  ['db-create-module', { module: { ...MODULE, title: '' } }, { module: 'The module can\'t be read: its title is missing' }],
  ['db-create-module', { module: { ...MODULE, duration: -5 } }, { module: 'The module can\'t be read: its duration is lower than 0' }],
  ['db-create-module', { module: { ...MODULE, JSONContent: [1] } }, { module: 'The module can\'t be read: its content can\'t be read' }],
  ['db-update-module', { moduleId: 'x' }, { moduleId: 'The module\'s number isn\'t a number', editedModule: 'The module is missing' }],
  ['db-update-module', { moduleId: 20, editedModule: { title: { a: 1 } } }, { editedModule: 'The module can\'t be read: its title can\'t be read' }],
  ['db-update-module-content', { selectedModuleId: 20 }, { editedJSON: 'The content is missing' }],
  ['db-update-module-content', { selectedModuleId: 20, editedJSON: 'text' }, { editedJSON: 'The content can\'t be read' }],
  ['db-delete-module', { moduleId: '20x' }, { moduleId: 'The module\'s number isn\'t a number' }],
  ['duplicate-module', {}, { moduleId: 'The module\'s number is missing' }],
  ['clear-duration-override', { moduleId: 0 }, { moduleId: 'The module\'s number isn\'t a number' }],
  ['update-module-level', { moduleId: 20, level: 'Expert' }, { level: 'The level isn\'t one of: Beginner, Intermediate, Advanced' }],
  ['update-module-level', {}, { moduleId: 'The module\'s number is missing', level: 'The level is missing' }]
];

test('a wrong request is refused with a sentence per field, and nothing is written', async () => {
  for (const [name, body, expected] of REFUSED) {
    const res = await send(name, body, name === 'update-module-level' ? 'PUT' : 'POST');
    assert.deepEqual(fields(res), [400, expected], `${name} ${JSON.stringify(body)}`);
  }
  assert.deepEqual(store.writes, []);
});
