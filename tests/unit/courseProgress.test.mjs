// Run with: node --test tests/unit/courseProgress.test.mjs
// A course that is given over several sessions: each module counts once, in whichever session of the person it was done.
// What the drawer of a person shows, and what is saved when a module is marked, follow the same rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, failingAt, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.WORKOS_API_KEY = 'sk_test_placeholder';
globalThis.fetch = async () => Response.json({ object: 'user', id: 'user_a', email: 'a@example.test' });
let store;
useAsSharedClient(() => store);
const load = async (path) => (await import(`../../src/pages/api/${path}.js`)).default;
const routes = { drawer: await load('participants/learning-activities'), page: await load('participants/fetchSingle'), mark: await load('events/save-module-progress'), reset: await load('events/reset-module-progress') };

const orgContext = { userId: 'user_a', organizationId: 'org-a', subOrganizationIds: [1], isAdmin: true, permissions: [] };
const [ANN, BEN] = [501, 502]; // in project 10. Ann is in project 11 too
const [COURSE, PLAIN] = [40, 45];
const SESSION = { one: 1, two: 2, elsewhere: 3, plain: 4 };
const at = (day) => new Date(Date.UTC(2027, 0, day, 14));

test.beforeEach(() => {
  store = createSchemaDb({
    sub_organizations: [{ id: 1, title: 'Team', organizationId: 'org-a' }],
    projects: [10, 11].map((id) => ({ id, title: `P ${id}`, sub_organizationId: 1 })),
    participants: ['ann', 'ben'].map((id) => ({ id, firstName: id, lastName: 'L', email: `${id}@example.test`, sub_organization: 1, profilePrefs: {}, credentials: {} })),
    project_participants: [[ANN, 10, 'ann'], [BEN, 10, 'ben'], [511, 11, 'ann']].map(([id, projectId, participantId]) => ({ id, projectId, participantId, status: 'active' })),
    courses: [COURSE, PLAIN].map((id) => ({ id, title: `C ${id}`, sub_organizationId: 1, cuid: `c${id}` })),
    // Module 44 has nothing to do in it. The plain course has only such a module
    modules: [[41, COURSE], [42, COURSE], [43, COURSE], [44, COURSE], [46, PLAIN]].map(([id, courseId]) => ({ id, courseId, title: `M ${id}` })),
    activities: [[41, 30], [42, 45], [43, 20]].map(([moduleId, duration]) => ({ id: moduleId * 10, moduleId, title: 'A', duration })),
    events: [[1, 10, COURSE], [2, 10, COURSE], [3, 11, COURSE], [4, 10, PLAIN]].map(([id, projectId, courseId]) => ({ id, title: `S ${id}`, projectId, courseId, start: at(4 + id), end: at(4 + id) })),
    // The first session has the whole group. In the second one Ann is on her own, and Ben isn't
    groups: [{ id: 1, groupName: 'Red', projectId: 10 }],
    group_participants: [ANN, BEN].map((participantId, i) => ({ id: i + 1, groupId: 1, participantId })),
    event_groups: [{ id: 1, eventsId: 1, groupId: 1 }],
    event_attendees: [[2, ANN], [3, 511], [4, ANN]].map(([eventsId, enrolleeId], i) => ({ id: i + 1, eventsId, enrolleeId, attendance_status: 'present' })),
    event_module_progress: [],
    courses_enrollee_progress: []
  });
});

const call = async (name, method, sent) => {
  const answer = await callRoute(routes[name], method, { ...sent, orgContext, cookies: { workos_user_id: 'user_a' } });
  assert.equal(answer.statusCode, 200, `${name}: ${JSON.stringify(answer.body)}`);
  return answer.body;
};
const mark = async (eventId, ...moduleIds) => { for (const moduleId of moduleIds) assert.ok((await call('mark', 'POST', { body: { eventId, moduleId } })).results.every(({ success }) => success !== false)); };
/** What the drawer shows of a course: done, of how many, complete */
const drawer = async (participantId, projectId = 10, courseId = COURSE) => {
  const one = (await call('drawer', 'GET', { query: { participantId, projectId: String(projectId) } })).activities.filter(({ id }) => id === courseId);
  assert.equal(one.length, 1, 'each course once');
  return [one[0].completedModules, one[0].totalModules, one[0].completed];
};
const saved = () => Object.fromEntries(store.tables.courses_enrollee_progress.map(({ enrolleeId, completed }) => [enrolleeId, completed]));
const page = async (participantId) => (await call('page', 'GET', { query: { participantId } })).courses;

test('a course over two sessions is complete for who was in both, and only for them', async () => {
  await mark(SESSION.one, 41, 42);
  assert.deepEqual([await drawer('ann'), await drawer('ben'), saved()], [[2, 3, false], [2, 3, false], { [ANN]: false, [BEN]: false }]);
  await mark(SESSION.two, 43);
  assert.deepEqual([await drawer('ann'), await drawer('ben'), saved()], [[3, 3, true], [2, 3, false], { [ANN]: true, [BEN]: false }]);
  assert.deepEqual([(await page('ann')).map(({ completed }) => completed), (await page('ben')).map(({ completed }) => completed)], [[true], [false]], 'their pages say the same');
  await mark(SESSION.one, 41);
  assert.deepEqual(saved(), { [ANN]: true, [BEN]: false }, 'what was done without Ben isn\'t counted for Ben');
});

test('the order of the sessions makes no difference, and a module that is done twice counts once', async () => {
  for (const sessions of [[1, 2], [2, 1]]) {
    store.tables.events.sort((a, b) => sessions.indexOf(a.id) - sessions.indexOf(b.id));
    store.tables.event_module_progress = [];
    store.tables.courses_enrollee_progress = [];
    await mark(sessions[0], 41, 42);
    await mark(sessions[1], 42, 42);
    assert.deepEqual([await drawer('ann'), saved()[ANN]], [[2, 3, false], false], sessions.join());
  }
});

test('a finished course stays finished when another session of it starts', async () => {
  await mark(SESSION.one, 41, 42, 43);
  assert.deepEqual(saved(), { [ANN]: true, [BEN]: true });
  await mark(SESSION.two, 41);
  assert.deepEqual([saved(), await drawer('ann')], [{ [ANN]: true, [BEN]: true }, [3, 3, true]]);
});

test('modules marked by mistake: after taking them back, the next one that is marked says how it is', async () => {
  await mark(SESSION.one, 41, 42, 43);
  for (const moduleId of [42, 43]) await call('reset', 'POST', { body: { eventId: SESSION.one, moduleId } });
  assert.equal(saved()[ANN], true, 'taking back changes nothing by itself, as before');
  await mark(SESSION.one, 41);
  assert.deepEqual(saved(), { [ANN]: false, [BEN]: false });
  await call('mark', 'POST', { body: { eventId: SESSION.one, moduleId: 42, completed: false } });
  await mark(SESSION.one, 43);
  assert.deepEqual([saved()[ANN], await drawer('ann')], [false, [2, 3, false]], 'a module that is not done doesn\'t count');
});

test('what was saved before over two sessions: the drawer shows the course as complete, and nothing is saved by looking', async () => {
  store.tables.event_module_progress = [[1, 41], [1, 42], [2, 43]].map(([eventId, moduleId], i) => ({ id: i + 1, eventId, moduleId, completed: true }));
  store.tables.courses_enrollee_progress = [{ id: 1, courseId: COURSE, enrolleeId: ANN, completed: false, lastUpdated: new Date(0) }];
  assert.deepEqual([await drawer('ann'), saved()], [[3, 3, true], { [ANN]: false }]);
  await mark(SESSION.two, 43);
  assert.deepEqual(saved(), { [ANN]: true });
});

test('a session that got another course since: what was done in it doesn\'t count for the first one', async () => {
  await mark(SESSION.two, 42, 43);
  store.tables.events.find(({ id }) => id === SESSION.two).courseId = PLAIN;
  await mark(SESSION.one, 41);
  assert.deepEqual([await drawer('ann'), saved()[ANN]], [[1, 3, false], false]);
});

test('who has left the project: nothing is saved for them, and the others go on', async () => {
  await mark(SESSION.one, 41, 42);
  store.tables.project_participants.find(({ id }) => id === BEN).status = 'removed';
  const before = structuredClone(store.tables.courses_enrollee_progress.find(({ enrolleeId }) => enrolleeId === BEN));
  await mark(SESSION.one, 43);
  assert.deepEqual(saved(), { [ANN]: true, [BEN]: false });
  assert.deepEqual(store.tables.courses_enrollee_progress.find(({ enrolleeId }) => enrolleeId === BEN), before);
});

test('many activities ticked at once are saved with as many questions as one, and only those of the module', async () => {
  const tick = async (activityIds) => {
    const counted = { calls: 0 };
    const whole = store;
    store = { ...whole, db: failingAt(whole.db, 0, null, counted) };
    const { results } = await call('mark', 'POST', { body: { eventId: SESSION.one, moduleId: 41, activityIds } });
    store = whole;
    return [counted.calls, results.filter(({ type }) => type === 'activity').map(({ data }) => [data.activityId, data.completed])];
  };
  await tick([410]); // the history notes the first one
  const [ofOne] = await tick([410]);
  const many = Array.from({ length: 30 }, (_, i) => 4100 + i);
  store.tables.activities.push(...many.map((id) => ({ id, moduleId: 41, title: 'A' })));
  store.tables.event_activity_progress.push({ id: 90, eventId: SESSION.one, activityId: 4105, completed: false, completedAt: null }, { id: 91, eventId: SESSION.two, activityId: 4106, completed: false, completedAt: null });
  const [ofMany, saved] = await tick([...many, 420, 999]);
  assert.equal(ofMany, ofOne);
  assert.deepEqual(saved, many.map((id) => [id, true]), '420 is of another module, 999 of none');
  const rows = store.tables.event_activity_progress;
  assert.equal(rows.length, 32, 'each once');
  assert.equal(rows.find(({ id }) => id === 90).completed, true, 'one that was there is changed');
  assert.equal(rows.find(({ id }) => id === 91).completed, false, 'in this session only');
});

test('a module without activities doesn\'t count; in a course of only such modules it does', async () => {
  await mark(SESSION.one, 44);
  assert.deepEqual([await drawer('ann'), saved()[ANN]], [[0, 3, false], false]);
  await mark(SESSION.one, 41, 42, 43);
  assert.equal(saved()[ANN], true);
  // The plain course: complete for who was there, as before, and when its module is marked
  assert.deepEqual(await drawer('ann', 10, PLAIN), [0, 0, true]);
  for (const [status, complete] of [['late', true], ['scheduled', false], ['absent', false]]) {
    store.tables.event_attendees.find(({ eventsId }) => eventsId === SESSION.plain).attendance_status = status;
    assert.deepEqual(await drawer('ann', 10, PLAIN), [0, 0, complete], status);
  }
  await mark(SESSION.plain, 46);
  assert.equal((await drawer('ann', 10, PLAIN))[2], true);
  store.tables.modules = store.tables.modules.filter(({ courseId }) => courseId !== PLAIN);
  store.tables.courses_enrollee_progress = [];
  assert.deepEqual(await drawer('ann', 10, PLAIN), [0, 0, false], 'a course without modules is not finished by itself');
});

test('a course in two projects: each project counts for itself', async () => {
  await mark(SESSION.elsewhere, 41, 42, 43);
  assert.deepEqual([saved(), await drawer('ann', 11), await drawer('ann', 10)], [{ 511: true }, [3, 3, true], [0, 3, false]]);
  await mark(SESSION.one, 41);
  assert.deepEqual([saved(), await drawer('ann', 11), await drawer('ann', 10)], [{ 511: true, [ANN]: false, [BEN]: false }, [3, 3, true], [1, 3, false]]);
  // A course that isn't given in this project is shown as the other one has it
  store.tables.events = store.tables.events.filter(({ id }) => id === SESSION.elsewhere);
  store.tables.courses_enrollee_progress = store.tables.courses_enrollee_progress.filter(({ enrolleeId }) => enrolleeId === 511);
  assert.deepEqual(await drawer('ann', 10), [undefined, undefined, true]);
});

test('only the project\'s own: an older link to somebody of another project saves nothing', async () => {
  store.tables.event_attendees.push({ id: 90, eventsId: SESSION.two, enrolleeId: 511, attendance_status: 'present' });
  store.tables.group_participants.push({ id: 90, groupId: 1, participantId: 511 });
  await mark(SESSION.one, 41, 42, 43);
  await mark(SESSION.two, 41);
  assert.deepEqual(Object.keys(saved()).map(Number), [ANN, BEN]);
  // And the other way round: a seat of this project's Ann in the session of the other one
  store.tables.event_attendees.push({ id: 91, eventsId: SESSION.elsewhere, enrolleeId: ANN, attendance_status: 'present' });
  store.tables.event_module_progress = [{ id: 1, eventId: SESSION.elsewhere, moduleId: 43, completed: true }];
  await mark(SESSION.one, 41, 42);
  assert.equal(saved()[ANN], false);
});

test('saved twice, once complete and once not: it is complete, and both stay', async () => {
  store.tables.courses_enrollee_progress = [[1, true], [2, false]].map(([id, completed]) => ({ id, courseId: COURSE, enrolleeId: ANN, completed, lastUpdated: new Date(0) }));
  for (const rows of [store.tables.courses_enrollee_progress, store.tables.courses_enrollee_progress.toReversed()]) {
    store.tables.courses_enrollee_progress = structuredClone(rows);
    assert.equal((await drawer('ann'))[2], true);
    store.tables.event_module_progress = [];
    await mark(SESSION.two, 41, 42, 43);
    assert.deepEqual(store.tables.courses_enrollee_progress.map(({ id, completed }) => [id, completed]).sort(), [[1, true], [2, false]]);
    assert.ok(store.tables.courses_enrollee_progress.find(({ completed }) => completed).lastUpdated > new Date(0));
  }
});

test('the page of a person has the length of each course in minutes, or none', async () => {
  await mark(SESSION.one, 41);
  await mark(SESSION.plain, 46);
  assert.deepEqual((await page('ann')).map(({ id, duration }) => [id, duration]), [[COURSE, 95], [PLAIN, null]]);
  assert.ok((await page('ann')).every((one) => !('modules' in one)));
});
