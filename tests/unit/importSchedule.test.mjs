// Run with: node --test tests/unit/importSchedule.test.mjs
// The training plan import and the project's working hours: which hours are refused, where a course goes,
// and that every import ends. The calculation is asked directly, then through the real routes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { Worker } from 'node:worker_threads';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
globalThis.fetch = async () => { throw new Error('no test reaches the network'); };

const MODULE = new URL('../../src/lib/projects/importSchedule.js', import.meta.url).href;
const { createPlaces, readWorkingHours, requireWorkingHours, MOST_DAYS_AHEAD, MOST_DAYS_LOOKED_AT } = await import(MODULE);

const WEEK = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'];
const USUAL = { startOfDayTime: '09:00', endOfDayTime: '17:00', lunchTime: '12:00-13:00', workingDays: WEEK };
const MONDAY = new Date('2027-01-04T00:00:00');
const at = (day, time) => new Date(`2027-01-${String(day).padStart(2, '0')}T${time}:00`);
const pad = (number) => String(number).padStart(2, '0');
const show = ({ start, end }) => `${start.getDate()} ${pad(start.getHours())}:${pad(start.getMinutes())}-${pad(end.getHours())}:${pad(end.getMinutes())}`;
const plan = (settings, minutes, { from = at(4, '09:00'), busy = [] } = {}) => createPlaces(readWorkingHours({ ...USUAL, ...settings }), MONDAY).find(from, minutes, busy)?.map(show) ?? null;

// ---------- the hours

test('hours that are missing are the ones a project starts with', () => {
  assert.deepEqual(readWorkingHours({}), { start: 540, end: 1020, lunch: null, workingDays: WEEK });
  assert.deepEqual(readWorkingHours({ startOfDayTime: null, endOfDayTime: '', lunchTime: '', workingDays: null }), { start: 540, end: 1020, lunch: null, workingDays: WEEK });
  assert.deepEqual(readWorkingHours({ startOfDayTime: '8:15', endOfDayTime: '16:00', lunchTime: '12:00', workingDays: ['monday'] }), { start: 495, end: 960, lunch: null, workingDays: ['monday'] });
  assert.deepEqual(readWorkingHours({ startOfDayTime: 'early', endOfDayTime: 'late', lunchTime: 'noon' }), { start: 540, end: 1020, lunch: null, workingDays: WEEK });
  assert.deepEqual(readWorkingHours({ ...USUAL, startOfDayTime: '08:30', lunchTime: '11:45-12:30' }), { start: 510, end: 1020, lunch: { start: 705, end: 750 }, workingDays: WEEK });
});

const REFUSED = [
  [{ workingDays: [] }, 'The project needs at least one working day'],
  [{ workingDays: ['someday'] }, 'The project needs at least one working day'],
  [{ endOfDayTime: '05:00' }, "The project's working day must end after it starts"],
  [{ endOfDayTime: '09:00' }, "The project's working day must end after it starts"],
  [{ startOfDayTime: '18:00' }, "The project's working day must end after it starts"],
  [{ lunchTime: '13:00-12:00' }, "The project's lunch can't end before it starts"],
  ...['5:00 PM', '24:00', '17', '17:', 'late'].map((endOfDayTime) => [{ endOfDayTime }, "The project's working day must start and end at times like 09:00"]),
  [{ startOfDayTime: '9 am' }, "The project's working day must start and end at times like 09:00"]
];

test('hours in which nothing can be planned are refused with one sentence', () => {
  for (const [change, message] of REFUSED) {
    assert.throws(() => requireWorkingHours({ ...USUAL, ...change }), { message, statusCode: 400 }, JSON.stringify(change));
  }
  for (const settings of [USUAL, {}, { ...USUAL, endOfDayTime: '13:00' }, { ...USUAL, lunchTime: null }, { ...USUAL, lunchTime: '12:00-12:00' }, { startOfDayTime: '', endOfDayTime: null }, { startOfDayTime: '7:30' }]) {
    assert.deepEqual(requireWorkingHours(settings), readWorkingHours(settings));
  }
});

// ---------- the places

test('a usual working day is planned as before', () => {
  assert.deepEqual(plan({}, 120), ['4 09:00-11:00']);
  assert.deepEqual(plan({}, 180), ['4 09:00-12:00']);
  // Longer than the time before lunch: after lunch, and on with the next day
  assert.deepEqual(plan({}, 240), ['4 13:00-17:00']);
  assert.deepEqual(plan({}, 480), ['4 13:00-17:00', '5 13:00-17:00']);
  assert.deepEqual(plan({ lunchTime: null }, 480), ['4 09:00-17:00']);
  // Around what is there already, and over the weekend
  assert.deepEqual(plan({}, 120, { busy: [{ start: at(4, '10:00'), end: at(4, '11:30') }] }), ['4 13:00-15:00']);
  assert.deepEqual(plan({}, 300, { from: at(8, '14:00') }), ['8 14:00-17:00', '11 13:00-15:00']);
  assert.deepEqual(plan({ workingDays: ['sunday'] }, 60), ['10 09:00-10:00']);
});

test('a half day with lunch at its end takes a long course in parts, each before lunch', () => {
  const halfDay = { endOfDayTime: '13:00' };
  assert.deepEqual(plan(halfDay, 240), ['4 09:00-12:00', '5 09:00-10:00']);
  assert.deepEqual(plan(halfDay, 480), ['4 09:00-12:00', '5 09:00-12:00', '6 09:00-11:00']);
  assert.deepEqual(plan(halfDay, 240, { from: at(5, '10:00') }), ['5 10:00-12:00', '6 09:00-11:00']);
  assert.deepEqual(plan(halfDay, 240, { busy: [{ start: at(4, '11:00'), end: at(4, '12:00') }] }), ['5 09:00-12:00', '6 09:00-10:00']);
  assert.deepEqual(plan({ endOfDayTime: '12:00' }, 240), ['4 09:00-12:00', '5 09:00-10:00']);
  assert.deepEqual(plan({ endOfDayTime: '12:30' }, 240), ['4 09:00-12:00', '5 09:00-10:00']);
  // One that fits before lunch stays in one piece, as before
  assert.deepEqual(plan(halfDay, 120, { from: at(4, '11:00') }), ['5 09:00-11:00']);
});

test('a course that has no place gets none, not a part of one', () => {
  assert.equal(plan({ lunchTime: '09:00-17:00' }, 60), null);
  assert.equal(plan({}, 2147483647), null);
  assert.equal(plan({}, 60, { from: new Date(NaN) }), null);
  assert.equal(plan({ workingDays: [] }, 60), null);
  const lastDay = new Date(MONDAY.getTime() + (MOST_DAYS_AHEAD + 1) * 86400000);
  assert.equal(plan({}, 60, { from: lastDay }), null);
  assert.equal(plan({}, 60, { busy: [{ start: at(1, '00:00'), end: lastDay }] }), null);
});

test('one course without a place leaves room for the others, and all of them together have a limit', () => {
  const places = createPlaces(readWorkingHours(USUAL), MONDAY);
  for (let group = 0; group < 1000; group += 1) assert.equal(places.find(at(4, '09:00'), 1e9, []), null);
  assert.deepEqual(places.find(at(4, '09:00'), 60, []).map(show), ['4 09:00-10:00']);

  // Each of these has a length of its own, and none has a place
  for (let more = 1; more < MOST_DAYS_LOOKED_AT; more += 1) assert.equal(places.find(at(4, '09:00'), 1e9 + more, []), null);
  assert.equal(places.find(at(4, '09:00'), 60, []), null);
});

// ---------- every import ends

// In a thread of its own: a calculation that doesn't end can't be stopped any other way
const GRID = `
import { parentPort } from 'node:worker_threads';
const { createPlaces, readWorkingHours } = await import(${JSON.stringify(MODULE)});
const times = [undefined, 'abc', '00:00', '05:00', '9:00', '12:30', '13:00', '17:00', '23:59'];
const lunches = [undefined, '', 'abc', '12:00-13:00', '12:00-12:00', '13:00-12:00', '00:00-23:59', '08:00-09:30', '12:00-17:00', '99:99-00:00'];
const weeks = [undefined, [], ['someday'], ['sunday'], ['monday', 'tuesday', 'wednesday', 'thursday', 'friday']];
const lengths = [undefined, null, NaN, 0, -60, 0.5, 1, 180, 240, 480, 100000, 2147483647, Infinity];
const day = (n, hour) => new Date(2027, 0, n, hour);
const agendas = [[], [{ start: day(4, 10), end: day(4, 11) }, { start: day(5, 17), end: day(5, 9) }, { start: day(6, 9), end: day(6, 9) }, { start: day(7, 0), end: new Date(NaN) }, { start: day(7, 0), end: new Date(8e15) }]];
const problems = [];
let asked = 0;
for (const startOfDayTime of times) for (const endOfDayTime of times) for (const lunchTime of lunches) for (const workingDays of weeks) {
  const hours = readWorkingHours({ startOfDayTime, endOfDayTime, lunchTime, workingDays });
  for (const busy of agendas) {
    const places = createPlaces(hours, day(4, 0));
    for (const minutes of lengths) for (const from of [day(4, 9), new Date(NaN)]) {
      asked += 1;
      const sessions = places.find(from, minutes, busy);
      if (sessions === null) continue;
      const wrong = sessions.some(({ start, end }) => !(end >= start))
        || (minutes >= 1 && sessions.reduce((sum, { start, end }) => sum + (end - start) / 60000, 0) !== minutes);
      if (wrong) problems.push(JSON.stringify({ startOfDayTime, endOfDayTime, lunchTime, workingDays, minutes, sessions: sessions.slice(0, 3) }));
    }
  }
}
parentPort.postMessage({ asked, problems: problems.slice(0, 5) });
`;

test('the calculation ends for every mix of hours, lunches, days and lengths', async () => {
  const worker = new Worker(new URL(`data:text/javascript,${encodeURIComponent(GRID)}`));
  let clock;
  const result = await Promise.race([
    new Promise((done, fail) => { worker.once('message', done); worker.once('error', fail); }),
    new Promise((done) => { clock = setTimeout(done, 60000, 'stopped by the clock'); })
  ]);
  clearTimeout(clock);
  await worker.terminate();
  assert.notEqual(result, 'stopped by the clock');
  assert.ok(result.asked > 50000, `${result.asked} asked`);
  assert.deepEqual(result.problems, []);
});

// ---------- the routes

const CONTEXT = { userId: 'user_a', organizationId: 'org-a', subOrganizationIds: [1], permissions: [] };
let store;
function reset({ settings = {}, items = [{ courseId: 5, customDuration: 240 }], groups = 1 } = {}) {
  store = createSchemaDb({
    projects: [{ id: 10, title: 'Project', sub_organizationId: 1 }],
    project_settings: settings ? [{ id: 1, projectId: 10, startDate: MONDAY, endDate: at(29, '00:00'), timezone: 'UTC', ...USUAL, ...settings }] : [],
    groups: Array.from({ length: groups }, (_, i) => ({ id: 21 + i, groupName: `Group ${i + 1}`, projectId: 10 })),
    courses: [{ id: 5, title: 'Course five', sub_organizationId: 1 }, { id: 6, title: 'Course six', sub_organizationId: 1 }],
    curriculums: [{ id: 41, title: 'Curriculum', sub_organizationId: 1 }],
    curriculum_courses: [{ id: 1, curriculumId: 41, courseId: 5 }],
    group_curriculums: [{ id: 1, groupId: 21, curriculumId: 41, isActive: true }],
    supportActivities: [{ id: 7, title: 'Welcome', curriculumId: 41 }],
    training_plans: [{ id: 201, title: 'Plan', curriculumId: 41, totalDays: 1 }],
    training_plan_days: [{ id: 1, trainingPlanId: 201, dayNumber: 1 }],
    training_plan_modules: items.map((item, i) => ({ id: i + 1, trainingPlanDayId: 1, moduleOrder: i + 1, ...item })),
    events: []
  });
}
reset();
useAsSharedClient(() => store);
const load = async (name) => (await import(`../../src/pages/api/projects/${name}.js`)).default;
const importAgenda = await load('import-agenda');
const importCurriculum = await load('import-curriculum-schedule');
const saveSettings = await load('update-project-settings');
const save = (body) => callRoute(saveSettings, 'PUT', { body: { projectId: 10, ...body }, orgContext: CONTEXT });

const agenda = () => store.tables.events.map(({ title, start, end }) => `${title}: ${show({ start: new Date(start), end: new Date(end) })}`);
async function runImport() {
  const started = await callRoute(importAgenda, 'POST', { body: { projectId: 10, trainingPlanId: 201 }, orgContext: CONTEXT });
  assert.equal(started.statusCode, 202, JSON.stringify(started.body));
  for (let i = 0; i < 400; i += 1) {
    const job = await callRoute(importAgenda, 'GET', { query: { jobId: started.body.jobId }, orgContext: CONTEXT });
    if (['completed', 'failed'].includes(job.body.status)) return job.body;
    await new Promise((done) => setTimeout(done, 5));
  }
  throw new Error('the import did not finish');
}

for (const [name, route, body] of [['import-agenda', importAgenda, { projectId: 10, trainingPlanId: 201 }], ['import-curriculum-schedule', importCurriculum, { projectId: 10 }]]) {
  test(`${name}: refuses hours in which nothing can be planned, and writes nothing`, async () => {
    for (const [settings, message] of [...REFUSED, [{ startDate: null }, "Set the project's start date first"]]) {
      reset({ settings });
      const before = structuredClone(store.tables);
      const res = await callRoute(route, 'POST', { body, orgContext: CONTEXT });
      assert.deepEqual([res.statusCode, res.body.error], [400, message], JSON.stringify(settings));
      assert.deepEqual(store.tables, before);
    }
  });
}

test('import-agenda: a project with half days gets a long course in parts, and lunch', async () => {
  reset({ settings: { endOfDayTime: '13:00' }, groups: 2 });
  const job = await runImport();
  assert.deepEqual([job.status, job.warnings], ['completed', 0]);
  assert.deepEqual(agenda(), [
    'Course five - Group 1: 4 09:00-12:00', 'Course five - Group 1: 5 09:00-10:00',
    'Course five - Group 2: 5 10:00-12:00', 'Course five - Group 2: 6 09:00-11:00', 'Lunch Break: 4 12:00-13:00'
  ]);
});

test('import-agenda: a project without hours, or with some of them, gets the usual ones', async () => {
  for (const settings of [{ startOfDayTime: '', endOfDayTime: '', lunchTime: null }, { startOfDayTime: '9:00', endOfDayTime: '', lunchTime: '' }]) {
    reset({ settings });
    const job = await runImport();
    assert.deepEqual([job.status, job.warnings], ['completed', 0]);
    assert.deepEqual(agenda(), ['Course five - Group 1: 4 09:00-13:00']);
  }
  reset({ settings: null });
  const job = await runImport();
  assert.deepEqual([job.status, job.warnings], ['completed', 0]);
  assert.deepEqual(agenda().map((line) => line.replace(/: \d+ /, ': ')), ['Course five - Group 1: 13:00-17:00', 'Lunch Break: 12:00-13:00']);
});

test('import-agenda: what has no place or no duration is named, and the rest is imported', async () => {
  reset({
    groups: 2,
    items: [{ courseId: 5, customDuration: 2147483647 }, { courseId: 6, customDuration: 60 }, { supportActivityId: 7, customDuration: 1e9 }]
  });
  const long = await runImport();
  assert.equal(long.status, 'completed');
  assert.deepEqual(long.warningMessages, [
    'The course "Course five" doesn\'t fit into the project\'s working hours for the group "Group 1". Add it to the agenda by hand.',
    'The course "Course five" doesn\'t fit into the project\'s working hours for the group "Group 2". Add it to the agenda by hand.',
    'The support activity "Welcome" doesn\'t fit into the project\'s working hours. Add it to the agenda by hand.'
  ]);
  assert.deepEqual(agenda(), ['Course six - Group 1: 4 09:00-10:00', 'Course six - Group 2: 4 10:00-11:00', 'Lunch Break: 4 12:00-13:00']);

  for (const customDuration of [null, 0, -60]) {
    reset({ items: [{ courseId: 5, customDuration }, { supportActivityId: 7, customDuration }, { courseId: 6, customDuration: 60 }] });
    const none = await runImport();
    assert.deepEqual(none.warningMessages, [
      'The course "Course five" has no duration, so it is not in the agenda. Add it by hand.',
      'The support activity "Welcome" has no duration, so it is not in the agenda. Add it by hand.'
    ]);
    assert.deepEqual(agenda(), ['Course six - Group 1: 4 09:00-10:00', 'Lunch Break: 4 12:00-13:00']);
  }
});

test('import-curriculum-schedule: imports in the usual hours, without a lunch where there is none', async () => {
  const run = async (settings) => {
    reset({ settings });
    const res = await callRoute(importCurriculum, 'POST', { body: { projectId: 10 }, orgContext: CONTEXT });
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    return agenda();
  };
  assert.deepEqual(await run({}), ['Course five - Group 1: 4 09:00-10:00', 'Lunch: 4 12:00-13:00']);
  assert.deepEqual(await run({ lunchTime: null }), ['Course five - Group 1: 4 09:00-10:00']);
});

test('import-curriculum-schedule: a full day goes on with the next working day', async () => {
  // Days of one hour, and a project that starts on Saturday the 2nd
  reset({ groups: 3, settings: { startDate: at(2, '00:00'), endOfDayTime: '10:00', lunchTime: null, workingDays: ['monday', 'thursday'] } });
  store.tables.group_curriculums = [21, 22, 23].map((groupId, i) => ({ id: i + 1, groupId, curriculumId: 41, isActive: true }));
  const res = await callRoute(importCurriculum, 'POST', { body: { projectId: 10 }, orgContext: CONTEXT });
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.deepEqual(agenda(), ['Course five - Group 1: 4 09:00-10:00', 'Course five - Group 2: 7 09:00-10:00', 'Course five - Group 3: 11 09:00-10:00']);
});

test('the settings: hours in which nothing can be planned are not saved', async () => {
  for (const [change, message] of [
    ...REFUSED, [{ workingDays: 'monday' }, 'The project needs at least one working day']
  ]) {
    reset();
    const before = structuredClone(store.tables);
    const res = await save(change);
    assert.deepEqual([res.statusCode, res.body.error], [400, message], JSON.stringify(change));
    assert.deepEqual(store.tables, before);
  }
});

test('the settings: other hours are saved, and other settings whatever the hours are', async () => {
  reset();
  assert.equal((await save({ startOfDayTime: '18:00', endOfDayTime: '22:00', lunchTime: '20:00-20:30', workingDays: ['saturday'] })).statusCode, 200);
  const [saved] = store.tables.project_settings;
  assert.deepEqual([saved.startOfDayTime, saved.endOfDayTime, saved.lunchTime, saved.workingDays], ['18:00', '22:00', '20:00-20:30', ['saturday']]);
  // One of them alone counts together with those that stay
  assert.equal((await save({ startOfDayTime: '19:00' })).statusCode, 200);
  assert.equal((await save({ endOfDayTime: '18:30' })).statusCode, 400);

  reset({ settings: { endOfDayTime: '05:00' } });
  store.tables.events.push({ id: 1, projectId: 10, title: 'Session', start: at(4, '09:00'), end: at(4, '10:00'), timezone: 'UTC' });
  assert.equal((await save({ startDate: null })).statusCode, 200);
  const res = await save({ timezone: 'America/Toronto', startDate: '2027-01-11' });
  assert.deepEqual([res.statusCode, res.body.affectedEvents], [200, 1]);
  assert.deepEqual([store.tables.project_settings[0].timezone, store.tables.project_settings[0].endOfDayTime], ['America/Toronto', '05:00']);
  assert.equal((await save({ endOfDayTime: '16:00' })).statusCode, 200);

  reset({ settings: null });
  assert.equal((await save({ timezone: 'UTC' })).statusCode, 200);
  assert.equal(store.tables.project_settings.length, 1);
});
