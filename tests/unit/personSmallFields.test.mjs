// Run with: node --test tests/unit/personSmallFields.test.mjs
// The small questions about one person, a client's page, and the needs analysis of a project say what they accept.
// Here: what the screens really send is saved, and a refusal says what is wrong.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { inspect } from 'node:util';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { OWN_CONTEXT, twinOf, twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

let store;
useAsSharedClient(() => store);
test.beforeEach((t) => {
  t.mock.method(console, 'warn', () => {});
  store = createSchemaDb(twoOrganizations());
});

const names = ['participants/checklist-items', 'participants/get-note', 'participants/get-status', 'participants/learning-activities', 'participants/fetchSingle', 'training-recipients/fetchSingle', 'needs-analysis/index'];
const routes = Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await import(new URL(`../../src/pages/api/${name}.js`, import.meta.url).href)).default])));
/** As a browser sends it */
const send = async (name, method, query = {}, body = {}) => callRoute(routes[name], method, { query, body: JSON.parse(JSON.stringify(body)), orgContext: structuredClone(OWN_CONTEXT) });
const status = (...request) => send(...request).then((answer) => answer.statusCode, (error) => error.statusCode);

test('a tick and a note: as the checklist and the window about the person send them', async () => {
  const marks = store.tables.project_participants_course_checklist_progress;
  marks.length = 0;
  const TICK = { checklistItemId: 1751, projectId: 1301 };
  const put = async (body) => assert.equal((await send('participants/checklist-items', 'PUT', {}, { ...TICK, ...body })).statusCode, 200);
  const mark = () => { assert.equal(marks.length, 1); const { completed, notes, completedBy, participantId } = marks[0]; return [participantId, completed, notes, completedBy]; };
  await put({ participantId: 1401, completed: false, notes: 'Asked twice' });
  assert.deepEqual(mark(), [1401, false, 'Asked twice', null]);
  await put({ participantId: 'own-person', completed: true });
  assert.deepEqual(mark(), [1401, true, 'Asked twice', 'own-person'], 'a tick leaves the note');
  await put({ participantId: '1401', completed: true, notes: 'x'.repeat(500) });
  assert.deepEqual(mark(), [1401, true, 'x'.repeat(500), '1401']);
  await put({ participantId: 1401, completed: true, notes: '' });
  assert.deepEqual(mark(), [1401, true, null, '1401']);
  await put({ participantId: 1401, completed: false, projectId: undefined });
  assert.deepEqual(mark(), [1401, false, null, null], 'an enrolment is in one project only');
  marks.length = 0;
  await put({ participantId: 1401, completed: true });
  assert.equal(marks[0].createdBy, '1401');
  // The person is in another project too: the tick is for the one that is named, and the list is of that one
  store.tables.project_participants.push({ ...store.tables.project_participants.find(({ id }) => id === 1401), id: 9001, projectId: 1302 });
  marks.length = 0;
  await put({ participantId: 'own-person', projectId: 1302, completed: true });
  assert.deepEqual([marks.length, marks[0].projectId, marks[0].participantId], [1, 1302, 9001]);
});

test('the checklist of a person names a module of the organization, and no other', async () => {
  const item = store.tables.course_checklist_items.find(({ id }) => id === 1751);
  const modules = async (moduleId) => {
    Object.assign(item, { participantOnly: true, moduleId });
    const { body } = await send('participants/checklist-items', 'GET', { participantId: 'own-person' });
    return body.flatMap(({ items }) => items.map(({ moduleId: id, module }) => [id, module?.title ?? null]));
  };
  assert.deepEqual(await modules(1711), [[1711, 'Own module']]);
  assert.deepEqual(await modules(twinOf(1711)), [[null, null]]);
  assert.deepEqual(await modules(null), [[null, null]]);
});

test('the needs of a project: each field by itself, and a new cause or measure starts empty', async () => {
  store.tables.project_needs_analysis = store.tables.project_needs_analysis.filter(({ projectId }) => projectId !== 1301);
  const P = { projectId: '1301' };
  const shown = ({ body: { data: { problemStatement, rootCauses, desiredOutcome, successMetrics } } }) => JSON.parse(JSON.stringify([problemStatement ?? null, rootCauses, desiredOutcome ?? null, successMetrics]));
  const read = async () => shown(await send('needs-analysis/index', 'GET', P));
  const save = async (body) => shown(await send('needs-analysis/index', 'POST', P, body));
  assert.deepEqual(await read(), [null, [], null, []]);
  assert.deepEqual(await read(), [null, [], null, []]);
  const made = store.tables.project_needs_analysis.filter(({ projectId }) => projectId === 1301);
  assert.deepEqual(made.map(({ createdBy }) => createdBy), [OWN_CONTEXT.userId], 'made once, by who reads it first');
  assert.deepEqual(await save({ problemStatement: 'Few sales' }), ['Few sales', [], null, []]);
  assert.deepEqual(await save({ rootCauses: [''] }), ['Few sales', [''], null, []]);
  assert.deepEqual(await save({ rootCauses: ['No time', ''] }), ['Few sales', ['No time', ''], null, []]);
  const EMPTY = { label: '', value: '', description: '' };
  const METRIC = { label: 'Sales', value: '+10%', description: 'In a year' };
  assert.deepEqual(await save({ successMetrics: [EMPTY] }), ['Few sales', ['No time', ''], null, [EMPTY]]);
  assert.deepEqual(await save({ successMetrics: [METRIC, { label: 'Only a name', value: null }], desiredOutcome: 'More' }), ['Few sales', ['No time', ''], 'More', [METRIC, { label: 'Only a name', value: '' }]]);
  assert.deepEqual(await save({ problemStatement: '', desiredOutcome: null, rootCauses: [], successMetrics: null }), [null, [], null, []]);
  await save({ rootCauses: ['Another'] });
  assert.deepEqual(await save({ rootCauses: null }), [null, [], null, []]);
  assert.deepEqual(await read(), [null, [], null, []]);
  const row = store.tables.project_needs_analysis.find(({ projectId }) => projectId === 1301);
  assert.deepEqual([row.createdBy, row.updatedBy], [OWN_CONTEXT.userId, OWN_CONTEXT.userId]);

  store.tables.project_needs_analysis = [];
  assert.deepEqual(await save({ rootCauses: ['First'] }), [null, ['First'], null, []], 'the first thing that is saved');
  assert.equal(store.tables.project_needs_analysis[0].createdBy, OWN_CONTEXT.userId);
});

test('a person\'s note and status, and the pages of a person and a client', async () => {
  store.tables.project_participants.find(({ id }) => id === 1401).note = 'A note';
  assert.deepEqual((await send('participants/get-note', 'GET', { projectParticipantId: '1401' })).body, { note: 'A note' });
  assert.deepEqual((await send('participants/get-note', 'GET', { projectParticipantId: '1402' })).body, { note: null });
  assert.deepEqual((await send('participants/get-status', 'GET', { participantId: 'own-person' })).body, { participantStatus: 'active' });
  assert.equal((await send('participants/fetchSingle', 'GET', { participantId: 'own-person' })).body.participant.id, 'own-person');
  assert.equal((await send('training-recipients/fetchSingle', 'GET', { id: '1101' })).body.recipient.id, 1101);
  assert.equal((await send('participants/learning-activities', 'GET', { participantId: 'own-person', projectId: '1301' })).body.success, true);
  const FOREIGN = [['participants/get-note', { projectParticipantId: '7001401' }], ['participants/get-status', { participantId: 'foreign-person' }], ['participants/fetchSingle', { participantId: 'foreign-person' }], ['training-recipients/fetchSingle', { id: '7001101' }], ['needs-analysis/index', { projectId: '7001301' }]];
  for (const [name, query] of FOREIGN) assert.equal(await status(name, 'GET', query), 404, name);
  assert.equal(await status('needs-analysis/index', 'POST', { projectId: '7001301' }, { problemStatement: 'x' }), 404);
});

const PERSON = 'The participant can\'t be read';
const TICK = { participantId: 1401, checklistItemId: 1751, projectId: 1301, completed: true };
const WRONG = [
  ...['participants/checklist-items', 'participants/get-status', 'participants/fetchSingle'].flatMap((name) => [
    [name, 'GET', {}, {}, { participantId: 'The participant is missing' }],
    [name, 'GET', { participantId: ['own-person', 'own-person-2'] }, {}, { participantId: PERSON }],
    [name, 'GET', { participantId: '../own' }, {}, { participantId: PERSON }]
  ]),
  ['participants/checklist-items', 'GET', { participantId: 'own-person', projectId: 'x' }, {}, { projectId: 'The project\'s number isn\'t a number' }],
  ['participants/learning-activities', 'GET', {}, {}, { participantId: 'The participant is missing', projectId: 'The project\'s number is missing' }],
  ['participants/get-note', 'GET', { projectParticipantId: '1401x' }, {}, { projectParticipantId: 'The participant\'s number isn\'t a number' }],
  ['training-recipients/fetchSingle', 'GET', { id: ['1101'] }, {}, { id: 'The training recipient\'s number isn\'t a number' }],
  ['participants/checklist-items', 'PUT', {}, {}, { participantId: 'The participant is missing', checklistItemId: 'The checklist item\'s number is missing', completed: 'Completed is missing' }],
  ['participants/checklist-items', 'PUT', {}, { ...TICK, completed: 'maybe' }, { completed: 'Completed isn\'t a yes or a no' }],
  ['participants/checklist-items', 'PUT', {}, { ...TICK, participantId: { not: 1 } }, { participantId: PERSON }],
  ['participants/checklist-items', 'PUT', {}, { ...TICK, projectId: { gt: 0 } }, { projectId: 'The project\'s number isn\'t a number' }],
  ['participants/checklist-items', 'PUT', {}, { ...TICK, notes: 'x'.repeat(501) }, { notes: 'The note is longer than 500 characters' }],
  ['needs-analysis/index', 'POST', { projectId: '1301' }, { problemStatement: { a: 1 }, desiredOutcome: 5 }, { problemStatement: 'The problem statement can\'t be read', desiredOutcome: 'The desired outcome can\'t be read' }],
  ['needs-analysis/index', 'POST', { projectId: '1301' }, { rootCauses: 'x', successMetrics: ['x'] }, { rootCauses: 'The list of root causes can\'t be read', successMetrics: 'The list of success metrics can\'t be read: a metric can\'t be read' }],
  ['needs-analysis/index', 'POST', { projectId: '1301' }, { rootCauses: [{ a: 1 }], successMetrics: [{ value: 5 }] }, { rootCauses: 'The list of root causes can\'t be read: a root cause can\'t be read', successMetrics: 'The list of success metrics can\'t be read: a metric can\'t be read: the value can\'t be read' }]
];

test('what is wrong is said by its field, and nothing is written', async () => {
  const before = structuredClone(store.tables);
  for (const [name, method, query, body, fields] of WRONG) {
    const { statusCode, body: answer } = await send(name, method, query, body);
    assert.deepEqual([statusCode, answer.details.fields], [400, fields], `${method} ${name} ${inspect({ query, body }).slice(0, 80)}`);
  }
  assert.deepEqual(store.tables, before);
});
