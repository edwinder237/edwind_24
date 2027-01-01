// Run with: node --test tests/unit/projectSmallFields.test.mjs
// The small routes of a project say what they accept: its topics, instructors, roles to choose from, parking lot,
// focus and notes of a day, and checklist. Here: what the screens really send is saved, and a refusal says what is wrong.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { OWN_CONTEXT, twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

let store;
useAsSharedClient(() => store);
test.beforeEach((t) => {
  t.mock.method(console, 'warn', () => {});
  store = createSchemaDb(twoOrganizations());
});

const names = ['[projectId]/topics', '[projectId]/topics/[topicId]', 'instructors', 'available-roles', 'parking-lot', 'daily-focus', 'daily-training-notes', 'checklist-progress', 'checklist-participant-progress'];
const routes = Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await import(new URL(`../../src/pages/api/projects/${name}.js`, import.meta.url).href)).default])));
/** As a browser sends it */
const send = (name, method, query = {}, body = {}) => callRoute(routes[name], method, { query, body: JSON.parse(JSON.stringify(body)), orgContext: structuredClone(OWN_CONTEXT) });
const P = { projectId: '1301' };
const row = (table, id) => store.tables[table].find((one) => one.id === id);
const only = (one, fields) => Object.fromEntries(fields.map((field) => [field, one[field]]));

test('instructors: added, another task, removed', async () => {
  const list = async () => (await send('instructors', 'GET', P)).body.instructors.map((one) => [one.instructorId, one.instructorType]).sort();
  assert.equal((await send('instructors', 'POST', P, { instructorId: 1502, instructorType: 'assistant' })).statusCode, 201);
  for (const instructorType of [undefined, null, '']) {
    store.tables.project_instructors = store.tables.project_instructors.filter((one) => one.instructorId !== 1503);
    assert.equal((await send('instructors', 'POST', P, { instructorId: '1503', instructorType })).statusCode, 201);
    assert.deepEqual(await list(), [[1501, 'main'], [1502, 'assistant'], [1503, 'main']]);
  }
  const twice = await send('instructors', 'POST', P, { instructorId: 1502 });
  assert.deepEqual([twice.statusCode, twice.body.message], [400, 'Instructor is already assigned to this project']);
  assert.equal((await send('instructors', 'PUT', P, { instructorId: 1501, instructorType: 'assistant' })).statusCode, 200);
  assert.equal((await send('instructors', 'DELETE', P, { instructorId: 1502 })).statusCode, 200);
  assert.deepEqual(await list(), [[1501, 'assistant'], [1503, 'main']]);
});

test('the parking lot: as its tab and the notes of a day send it', async () => {
  const before = store.tables.parking_lot_items.length;
  const several = await send('parking-lot', 'POST', P, { items: [{ type: 'question', title: 'Who?', description: null }, { type: 'issue', title: 'Door', description: 'Stuck' }, { title: 'Only a title' }] });
  assert.equal(several.statusCode, 201, JSON.stringify(several.body));
  const FIELDS = ['type', 'title', 'description', 'priority', 'status'];
  assert.deepEqual(store.tables.parking_lot_items.slice(before).map((one) => only(one, FIELDS)), [
    { type: 'question', title: 'Who?', description: null, priority: 'medium', status: 'open' },
    { type: 'issue', title: 'Door', description: 'Stuck', priority: 'medium', status: 'open' },
    { type: 'issue', title: 'Only a title', description: null, priority: 'medium', status: 'open' }
  ]);
  for (const body of [{ item: { title: 'One', priority: 'high' } }, { title: 'One', priority: 'high' }]) {
    const { statusCode, body: made } = await send('parking-lot', 'POST', P, body);
    assert.deepEqual([statusCode, only(made, FIELDS)], [201, { type: 'issue', title: 'One', description: null, priority: 'high', status: 'open' }]);
  }

  // Its window sends every field, and the two buttons only the state
  const ONE = { ...P, id: '1621' };
  const window = { type: 'question', title: 'Changed', description: '', priority: 'low', reportedBy: 'Ann', notes: '' };
  assert.equal((await send('parking-lot', 'PUT', ONE, window)).statusCode, 200);
  assert.deepEqual(only(row('parking_lot_items', 1621), [...Object.keys(window), 'status']), { ...window, description: null, notes: null, status: 'open' });
  for (const [status, isSolved] of [['resolved', true], ['in_progress', false], ['resolved', true], ['open', false]]) {
    await send('parking-lot', 'PUT', ONE, { status });
    const { solvedDate, title } = row('parking_lot_items', 1621);
    assert.deepEqual([row('parking_lot_items', 1621).status, Boolean(solvedDate), title], [status, isSolved, 'Changed']);
  }
  // What an item can't be without stays when it is sent empty, also the day on which it was solved
  await send('parking-lot', 'PUT', ONE, { status: 'resolved' });
  const solved = structuredClone(row('parking_lot_items', 1621));
  for (const empty of [null, '']) await send('parking-lot', 'PUT', ONE, { type: empty, title: empty, priority: empty, status: empty });
  assert.deepEqual({ ...row('parking_lot_items', 1621), updatedAt: solved.updatedAt }, solved);
  assert.equal((await send('parking-lot', 'DELETE', ONE)).statusCode, 200);
  assert.equal(row('parking_lot_items', 1621), undefined);
});

test('the focus of a day: of all days, of one, saved and taken away', async () => {
  const day = { ...P, date: '2027-01-06' };
  assert.equal((await send('daily-focus', 'POST', day, { focus: '  Safety ' })).statusCode, 200);
  assert.equal((await send('daily-focus', 'GET', day)).body.focus, 'Safety');
  assert.equal((await send('daily-focus', 'POST', day, { focus: 'x'.repeat(500) })).statusCode, 200);
  assert.deepEqual((await send('daily-focus', 'GET', P)).body.map(({ focus }) => focus.length > 400), [false, true]);
  assert.equal((await send('daily-focus', 'DELETE', day)).statusCode, 200);
  assert.equal((await send('daily-focus', 'GET', P)).body.length, 1);
});

test('the notes of a day: as the tab sends them, long ones and an empty line too', async () => {
  const day = { ...P, date: '2027-01-06' };
  const FIELDS = ['keyHighlights', 'challenges', 'sessionNotes', 'author', 'authorRole'];
  const first = { keyHighlights: ['A', ''], challenges: ['B'], sessionNotes: 'n'.repeat(50_000), author: null, authorRole: 'main' };
  assert.deepEqual(only((await send('daily-training-notes', 'POST', day, first)).body, FIELDS), first);
  // Only what is sent changes, and what is sent empty is emptied
  const { body } = await send('daily-training-notes', 'POST', day, { keyHighlights: null, sessionNotes: '', author: 'Ann' });
  assert.deepEqual(only(body, FIELDS), { keyHighlights: [], challenges: ['B'], sessionNotes: null, author: 'Ann', authorRole: 'main' });
  assert.equal((await send('daily-training-notes', 'GET', P)).body.length, 2);
  assert.equal((await send('daily-training-notes', 'GET', day)).body.author, 'Ann');
  assert.equal((await send('daily-training-notes', 'DELETE', day)).statusCode, 200);
});

test('the checklist: an item of a course or a curriculum, with a note as long as it can be kept', async () => {
  const note = 'n'.repeat(160);
  for (const [itemType, checklistItemId, table] of [['course', 1751, 'project_course_checklist_progress'], [undefined, 1751, 'project_course_checklist_progress'], ['curriculum', 1812, 'project_curriculum_checklist_progress']]) {
    const mark = () => only(store.tables[table].find((one) => one.projectId === 1301 && one.checklistItemId === checklistItemId), ['completed', 'notes', 'completedBy']);
    await send('checklist-progress', 'POST', {}, { projectId: 1301, checklistItemId, completed: true, notes: note, itemType });
    assert.deepEqual(mark(), { completed: true, notes: note, completedBy: 'own-workos-user' });
    await send('checklist-progress', 'POST', {}, { projectId: 1301, checklistItemId, notes: '', itemType });
    assert.deepEqual(mark(), { completed: true, notes: null, completedBy: 'own-workos-user' });
    await send('checklist-progress', 'POST', {}, { projectId: 1301, checklistItemId, completed: null, itemType });
    assert.deepEqual(mark(), { completed: false, notes: null, completedBy: null });
  }
  assert.equal((await send('checklist-progress', 'GET', P)).body.length, 2);
  assert.equal((await send('checklist-participant-progress', 'GET', { ...P, checklistItemId: '1751' })).statusCode, 200);
});

test('a topic of a project: added, changed, taken away', async () => {
  assert.equal((await send('[projectId]/topics', 'POST', P, { topicId: '1602' })).statusCode, 201);
  const ONE = { ...P, topicId: '1602' };
  assert.equal((await send('[projectId]/topics/[topicId]', 'PUT', ONE, { title: ' new ', description: '', color: '', icon: 'star' })).statusCode, 200);
  assert.deepEqual(only(row('topics', 1602), ['title', 'description', 'color', 'icon']), { title: 'NEW', description: null, color: '#1976d2', icon: 'star' });
  await send('[projectId]/topics/[topicId]', 'PUT', ONE, { title: 'new', description: ' About it ' });
  await send('[projectId]/topics/[topicId]', 'PUT', ONE, { title: 'new' });
  assert.deepEqual(only(row('topics', 1602), ['description', 'color', 'icon']), { description: 'About it', color: '#1976d2', icon: 'star' });
  await send('[projectId]/topics/[topicId]', 'PUT', ONE, { title: 'new', description: ' ', icon: '' });
  assert.deepEqual(only(row('topics', 1602), ['description', 'icon']), { description: null, icon: null });
  const blank = await send('[projectId]/topics/[topicId]', 'PUT', ONE, { title: '  ' });
  assert.deepEqual([blank.statusCode, blank.body.error], [400, 'Topic title is required']);
  assert.equal((await send('[projectId]/topics/[topicId]', 'DELETE', ONE)).statusCode, 200);
  assert.deepEqual((await send('[projectId]/topics', 'GET', P)).body.map(({ id }) => id), [1601]);
});

const NO_PROJECT = { projectId: 'The project\'s number is missing' };
const D = { ...P, date: '2027-01-06' };
const REFUSED = [
  ['[projectId]/topics', 'POST', P, { topicId: '1602x' }, { topicId: 'The topic\'s number isn\'t a number' }],
  ['[projectId]/topics/[topicId]', 'PUT', { ...P, topicId: '1601' }, { color: 5 }, { title: 'The title is missing', color: 'The color can\'t be read' }],
  ['[projectId]/topics/[topicId]', 'DELETE', { ...P, topicId: '1601x' }, {}, { topicId: 'The topic\'s number isn\'t a number' }],
  ['instructors', 'POST', P, { instructorId: '1502x' }, { instructorId: 'The instructor\'s number isn\'t a number' }],
  ['instructors', 'POST', P, { instructorId: 1502, instructorType: ['main'] }, { instructorType: 'What the instructor does here can\'t be read' }],
  ['instructors', 'PUT', P, {}, { instructorId: 'The instructor\'s number is missing', instructorType: 'What the instructor does here is missing' }],
  ['instructors', 'DELETE', P, { instructorId: '1501x' }, { instructorId: 'The instructor\'s number isn\'t a number' }],
  ['parking-lot', 'POST', P, { items: 'x' }, { items: 'The list of items can\'t be read' }],
  ['parking-lot', 'POST', P, { items: [{ title: 'Good' }, { type: 'issue' }] }, { items: 'The list of items can\'t be read: an item can\'t be read: The title is missing' }],
  ['parking-lot', 'POST', P, { title: 'x', type: 'made-up', priority: 'made-up', notes: {} }, { type: 'The kind isn\'t one of: issue, question', priority: 'The priority isn\'t one of: low, medium, high', notes: 'The notes can\'t be read' }],
  ['parking-lot', 'POST', P, { item: { description: 'x' } }, { item: 'The item can\'t be read: The title is missing' }],
  ['parking-lot', 'PUT', P, { status: 'done' }, { id: 'The item\'s number is missing', status: 'The state isn\'t one of: open, in_progress, resolved' }],
  ['parking-lot', 'DELETE', { ...P, id: '1621x' }, {}, { id: 'The item\'s number isn\'t a number' }],
  ['daily-focus', 'POST', D, { focus: 'x'.repeat(501) }, { focus: 'The focus is longer than 500 characters' }],
  ['daily-training-notes', 'POST', D, { keyHighlights: 'x', challenges: [{}] }, { keyHighlights: 'The list of highlights can\'t be read', challenges: 'The list of challenges can\'t be read: a line of it can\'t be read' }],
  ['checklist-progress', 'POST', {}, { projectId: 1301, checklistItemId: 1751, notes: 'x'.repeat(161), completed: 'perhaps', itemType: 'made-up' }, { notes: 'The note is longer than 160 characters', completed: 'Completed isn\'t a yes or a no', itemType: 'Whose item it is isn\'t one of: course, curriculum' }],
  ['checklist-progress', 'PUT', { id: '1821x' }, {}, { id: 'The number of the progress isn\'t a number' }],
  ['checklist-progress', 'DELETE', {}, {}, { id: 'The number of the progress is missing' }],
  ['checklist-participant-progress', 'GET', P, {}, { checklistItemId: 'The checklist item\'s number is missing' }],
  // Each that asks for the project in its address
  ...[['[projectId]/topics', 'GET'], ['instructors', 'GET'], ['available-roles', 'GET'], ['parking-lot', 'GET'], ['daily-focus', 'GET'], ['daily-training-notes', 'GET'], ['checklist-progress', 'GET']].map(([name, method]) => [name, method, {}, {}, NO_PROJECT])
];

test('a wrong request is refused with a sentence per field, and nothing is written', async () => {
  const before = structuredClone(store.tables);
  for (const [name, method, query, body, expected] of REFUSED) {
    const res = await send(name, method, query, body);
    assert.deepEqual([res.statusCode, res.body.details?.fields], [400, expected], `${method} ${name}`);
  }
  const nothing = await send('parking-lot', 'POST', P, {});
  assert.deepEqual([nothing.statusCode, nothing.body.error], [400, 'No item data provided']);
  assert.deepEqual(store.tables, before);
});
