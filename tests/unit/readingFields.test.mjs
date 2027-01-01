// Run with: node --test tests/unit/readingFields.test.mjs
// What a project's page asks for, the progress of a module and the summary of a day's notes say what they accept.
// Here: what the pages really send arrives, and a refusal says what is wrong before anything is saved or asked.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import { register, syncBuiltinESMExports } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { OWN_CONTEXT, SHIFT, twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
for (const name of ['GOOGLE_GEMINI_API_KEY', 'STRIPE_SECRET_KEY']) process.env[name] = 'made-up';
http.request = https.request = () => assert.fail('Nothing may leave this machine');
syncBuiltinESMExports();
// No cache, and no time limit of an answer that came, keeps this file running
const { setInterval, setTimeout } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref();
globalThis.setTimeout = (...timer) => setTimeout(...timer).unref();
let asked; // what the AI service is asked. It is a stand-in
globalThis.fetch = async (url, { body }) => {
  asked.push(JSON.parse(body).contents[0].parts[0].text);
  return Response.json({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify({ keyHighlights: ['One'], challenges: ['Two'] }) }] } }] });
};

let store;
useAsSharedClient(() => store);
test.beforeEach((t) => {
  t.mock.method(console, 'warn', () => {}); // the fields that a screen sends along
  asked = [];
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-05T12:00:00Z') });
  store = createSchemaDb(twoOrganizations());
  // A plan that isn't compared with the payment service
  for (const plan of store.tables.subscriptions) Object.assign(plan, { stripeCustomerId: null, stripeSubscriptionId: null });
});

/** As a browser sends it: what is undefined isn't there */
async function send(name, body) {
  const { default: route } = await import(`../../src/pages/api/${name}.js`);
  const { statusCode, body: answer } = await callRoute(route, 'POST', { orgContext: OWN_CONTEXT, body: JSON.parse(JSON.stringify(body)) });
  return [statusCode, statusCode < 400 ? answer : answer.details?.fields ?? answer.error ?? answer.message];
}
const own = (table, which = () => true) => store.tables[table].find((row) => row.id < SHIFT && which(row));

const READING = ['projects/fetchProjectAgenda', 'projects/fetchProjectSettings', 'projects/fetchParticipants', 'projects/fetchParticipantsDetails'];
for (const name of READING) {
  test(`${name}: the project's number, as a number or from the address, and nothing else`, async () => {
    const { id: projectId } = own('projects');
    const answer = await send(name, { projectId });
    assert.equal(answer[0], 200, JSON.stringify(answer));
    assert.deepEqual(await send(name, { projectId: String(projectId) }), answer);
    for (const [sent, says] of [[undefined, 'is missing'], [null, 'is missing'], ['', 'is missing'], ['undefined', 'isn\'t a number'], [`${projectId}x`, 'isn\'t a number'], [[projectId], 'isn\'t a number'], [2 ** 31, 'is too large']]) {
      assert.deepEqual(await send(name, { projectId: sent }), [400, { projectId: `The project's number ${says}` }], String(sent));
    }
    assert.equal((await send(name, { projectId: projectId + SHIFT }))[0], 404);
  });
}

for (const name of ['projects/fetchParticipants', 'projects/fetchParticipantsDetails']) {
  test(`${name}: the people of that project, and nobody of another project or who left`, async () => {
    const { projects, project_participants: enrolments } = store.tables;
    const project = own('projects');
    const first = own('project_participants', (row) => row.projectId === project.id);
    projects.push({ ...project, id: 77, cuid: 'another' });
    enrolments.push({ ...first, id: 771, projectId: 77, status: 'active' }, { ...first, id: 772, status: 'removed' }, { ...first, id: 773, status: 'active' });
    const numbersOf = async (projectId) => (await send(name, { projectId }))[1].map((row) => row.id).sort((one, other) => one - other);
    const people = await numbersOf(project.id);
    assert.ok(people.includes(773) && !people.includes(771) && !people.includes(772), String(people));
    assert.deepEqual(await numbersOf(77), [771]);
  });
}

const activity = () => own('activities', (row) => own('events', (event) => event.courseId === own('modules', (module) => module.id === row.moduleId)?.courseId));
const eventOf = ({ moduleId }) => own('events', (event) => event.courseId === own('modules', (module) => module.id === moduleId).courseId);
const marked = () => [store.tables.event_module_progress, store.tables.event_activity_progress].map((rows) => JSON.stringify(rows));

test('the progress of a module: done unless it is said otherwise, and a list without a readable number marks nothing', async () => {
  const ticked = activity();
  const request = { eventId: eventOf(ticked).id, moduleId: ticked.moduleId };
  const moduleNow = () => store.tables.event_module_progress.find((row) => row.eventId === request.eventId && row.moduleId === request.moduleId);
  store.tables.event_module_progress = store.tables.event_module_progress.filter((row) => row !== moduleNow());
  store.tables.event_activity_progress = [];

  for (const [change, fields] of [
    [{ eventId: undefined }, { eventId: 'The session\'s number is missing' }],
    [{ eventId: 'temp-1', moduleId: '' }, { eventId: 'The session\'s number isn\'t a number', moduleId: 'The module\'s number is missing' }],
    [{ activityIds: [ticked.id, 'x'] }, { activityIds: 'The list of activities can\'t be read: an activity\'s number isn\'t a number' }],
    [{ activityIds: ticked.id }, { activityIds: 'The list of activities can\'t be read' }],
    [{ completed: 'perhaps' }, { completed: 'Whether the module is done isn\'t a yes or a no' }],
    [{ completed: null }, { completed: 'Whether the module is done is missing' }],
  ]) {
    const before = marked();
    assert.deepEqual(await send('events/save-module-progress', { ...request, ...change }), [400, fields], JSON.stringify(change));
    assert.deepEqual(marked(), before);
  }

  // As the agenda sends it
  assert.equal((await send('events/save-module-progress', { ...request, activityIds: [ticked.id], completed: true }))[0], 200);
  assert.deepEqual([moduleNow().completed, store.tables.event_activity_progress.map((row) => row.activityId)], [true, [ticked.id]]);
  assert.equal((await send('events/save-module-progress', { ...request, completed: false }))[0], 200);
  assert.deepEqual([moduleNow().completed, moduleNow().completedAt], [false, null]);
  for (const activityIds of [undefined, null, []]) {
    assert.equal((await send('events/save-module-progress', { ...request, activityIds }))[0], 200);
    assert.equal(moduleNow().completed, true);
    await send('events/save-module-progress', { ...request, completed: false });
  }
});

const ROUTE = 'ai/summarize-session-notes';
const sessionNotes = 'A day of training about ladders.';
// The journal sends the items of the parking lot as they are kept, and the settings as the browser remembers them
const parked = { id: 1, projectId: 1, type: 'issue', title: 'No helmets', description: null, priority: 'high', status: 'open', reportedDate: '2027-01-04T00:00:00.000Z', solvedDate: null, notes: null };
const JOURNAL = {
  sessionNotes,
  attendanceData: { present: 3, late: 1, absent: 1, total: 5, absentNames: ['Ann One'] },
  parkingLotItems: [parked, { ...parked, id: 2, type: 'question', title: 'How high?', priority: 'low' }, { ...parked, id: 3, title: 'Done already', status: 'resolved' }, { ...parked, id: 4, title: '' }],
  tone: 'custom', customTone: 'like a captain', language: 'fr',
};

test('the summary of a day: what the journal sends reaches the question', async () => {
  const [status, { data }] = await send(ROUTE, JOURNAL);
  assert.deepEqual([status, data], [200, { keyHighlights: ['One'], challenges: ['Two'] }]);
  for (const part of ['Total Participants: 5', 'Present: 3', 'Late: 1', 'Absent: 1', 'Attendance Rate: 80%', 'Absent Participants: Ann One', 'Issues: 2', '[high] No helmets', '[low] How high?', 'like a captain', 'in French', sessionNotes]) assert.ok(asked[0].includes(part), part);
  assert.doesNotMatch(asked[0], /Done already|undefined|null/);

  // Nobody marked, nothing parked, and the settings as they are before anybody chose one
  for (const more of [{ attendanceData: null, parkingLotItems: null, tone: 'natural', customTone: '', language: 'auto' }, {}, { tone: 'custom', customTone: '' }]) {
    asked = [];
    assert.equal((await send(ROUTE, { sessionNotes, ...more }))[0], 200);
    assert.doesNotMatch(asked[0], /Attendance Data|Parking Lot Items|undefined|null|entire response in/);
  }
});

test('the summary of a day: what can\'t be read is refused, and nobody is asked', async () => {
  for (const [change, fields] of [
    [{ sessionNotes: '' }, { sessionNotes: 'The text of the session notes is missing' }],
    [{ sessionNotes: ['a'] }, { sessionNotes: 'The text of the session notes can\'t be read' }],
    [{ sessionNotes: 'x'.repeat(100_001) }, { sessionNotes: 'The text of the session notes is longer than 100000 characters' }],
    [{ sessionNotes: ' short    ' }, 'Session notes are too short to summarize. Please add more content.'],
    [{ tone: 'loud', language: 'xx' }, { tone: 'The tone isn\'t one of: natural, formal, executive, custom', language: 'The language isn\'t one of: auto, en, fr, es, pt, de' }],
    [{ customTone: { trim: 1 } }, { customTone: 'The tone in your own words can\'t be read' }],
    [{ attendanceData: 'everybody' }, { attendanceData: 'The attendance can\'t be read' }],
    [{ attendanceData: { total: 5, present: 'many' } }, { attendanceData: 'The attendance can\'t be read: The number of people who were there isn\'t a number' }],
    [{ attendanceData: { total: 5, absentNames: 'Ann' } }, { attendanceData: 'The attendance can\'t be read: The list of names can\'t be read' }],
    [{ parkingLotItems: { length: 1 } }, { parkingLotItems: 'The parking lot can\'t be read' }],
    [{ parkingLotItems: [{ title: 5 }] }, { parkingLotItems: 'The parking lot can\'t be read: an item can\'t be read: the title of an item can\'t be read' }],
  ]) assert.deepEqual(await send(ROUTE, { ...JOURNAL, ...change }), [400, fields], JSON.stringify(change).slice(0, 80));
  assert.deepEqual(asked, []);
});
