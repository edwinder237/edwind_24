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
const MONDAY = new Date('2027-01-04T00:00:00Z');
const at = (day, time) => new Date(`2027-01-${String(day).padStart(2, '0')}T${time}:00Z`);
const pad = (number) => String(number).padStart(2, '0');
const show = ({ start, end }) => `${start.getUTCDate()} ${pad(start.getUTCHours())}:${pad(start.getUTCMinutes())}-${pad(end.getUTCHours())}:${pad(end.getUTCMinutes())}`;
function placesIn(settings, busy = []) {
  const places = createPlaces(readWorkingHours({ ...USUAL, ...settings }), MONDAY);
  busy.forEach(places.take);
  return places;
}
const plan = (settings, minutes, { from = at(4, '09:00'), busy } = {}) => placesIn(settings, busy).find(from, minutes)?.map(show) ?? null;

// ---------- the hours

test('hours that are missing are the ones a project starts with', () => {
  assert.deepEqual(readWorkingHours({}), { start: 540, end: 1020, lunch: null, workingDays: WEEK });
  assert.deepEqual(readWorkingHours({ startOfDayTime: null, endOfDayTime: '', lunchTime: '', workingDays: null }), { start: 540, end: 1020, lunch: null, workingDays: WEEK });
  assert.deepEqual(readWorkingHours({ startOfDayTime: '8:15', endOfDayTime: '16:00', lunchTime: '12:00', workingDays: ['monday'] }), { start: 495, end: 960, lunch: null, workingDays: ['monday'] });
  assert.deepEqual(readWorkingHours({ startOfDayTime: 'early', endOfDayTime: 'late', lunchTime: 'noon' }), { start: 540, end: 1020, lunch: null, workingDays: WEEK });
  assert.deepEqual(readWorkingHours({ ...USUAL, startOfDayTime: '08:30', lunchTime: '11:45-12:30' }), { start: 510, end: 1020, lunch: { start: 705, end: 750 }, workingDays: WEEK });
});

const NO_DAY = [{ workingDays: ['someday'] }, 'The project needs at least one working day'];
const REFUSED = [
  [{ workingDays: [] }, 'The project needs at least one working day'],
  [{ endOfDayTime: '05:00' }, "The project's working day must end after it starts"],
  [{ endOfDayTime: '09:00' }, "The project's working day must end after it starts"],
  [{ startOfDayTime: '18:00' }, "The project's working day must end after it starts"],
  [{ lunchTime: '13:00-12:00' }, "The project's lunch can't end before it starts"],
  ...['5:00 PM', '24:00', '17', '17:', 'late'].map((endOfDayTime) => [{ endOfDayTime }, "The project's working day must start and end at times like 09:00"]),
  [{ startOfDayTime: '9 am' }, "The project's working day must start and end at times like 09:00"]
];

test('hours in which nothing can be planned are refused with one sentence', () => {
  for (const [change, message] of [NO_DAY, ...REFUSED]) {
    assert.throws(() => requireWorkingHours({ ...USUAL, ...change }), { message, statusCode: 400 }, JSON.stringify(change));
  }
  for (const settings of [USUAL, {}, { ...USUAL, endOfDayTime: '13:00' }, { ...USUAL, lunchTime: null }, { ...USUAL, lunchTime: '12:00-12:00' }, { startOfDayTime: '', endOfDayTime: null }, { startOfDayTime: '7:30' }]) {
    assert.deepEqual(requireWorkingHours(settings), readWorkingHours(settings));
  }
});

// ---------- the places

test('a course starts at the first free moment, and only lunch and the end of the day interrupt it', () => {
  assert.deepEqual(plan({}, 120), ['4 09:00-11:00']);
  assert.deepEqual(plan({}, 180), ['4 09:00-12:00']);
  assert.deepEqual(plan({}, 240), ['4 09:00-12:00', '4 13:00-14:00']);
  assert.deepEqual(plan({}, 480), ['4 09:00-12:00', '4 13:00-17:00', '5 09:00-10:00']);
  assert.deepEqual(plan({}, 60, { from: at(4, '11:30') }), ['4 11:30-12:00', '4 13:00-13:30']);
  assert.deepEqual(plan({}, 60, { from: at(4, '12:30') }), ['4 13:00-14:00']);
  assert.deepEqual(plan({ lunchTime: null }, 480), ['4 09:00-17:00']);
  // Lunch at a time that is no working time, or that ends when it starts, interrupts nothing
  for (const lunchTime of ['12:00-12:00', '18:00-19:00', '07:00-08:00']) assert.deepEqual(plan({ lunchTime }, 600), ['4 09:00-17:00', '5 09:00-11:00'], lunchTime);
  assert.deepEqual(plan({ lunchTime: '08:00-09:30' }, 60), ['4 09:30-10:30']);
  // Over the weekend, and from a day without work
  assert.deepEqual(plan({}, 300, { from: at(8, '14:00') }), ['8 14:00-17:00', '11 09:00-11:00']);
  assert.deepEqual(plan({}, 60, { from: at(9, '14:00') }), ['11 09:00-10:00']);
  assert.deepEqual(plan({ workingDays: ['sunday'] }, 60), ['10 09:00-10:00']);
});

test('a half day with lunch at its end takes a long course in parts, each before lunch', () => {
  for (const endOfDayTime of ['12:00', '12:30', '13:00']) {
    assert.deepEqual(plan({ endOfDayTime }, 240), ['4 09:00-12:00', '5 09:00-10:00']);
    assert.deepEqual(plan({ endOfDayTime }, 480), ['4 09:00-12:00', '5 09:00-12:00', '6 09:00-11:00']);
    assert.deepEqual(plan({ endOfDayTime }, 120, { from: at(4, '11:00') }), ['4 11:00-12:00', '5 09:00-10:00']);
  }
});

test('no part of an interrupted course is shorter than 15 minutes, and no minute is lost for it', () => {
  // Too late to start before lunch, or before the end of the day
  assert.deepEqual(plan({}, 60, { from: at(4, '11:46') }), ['4 13:00-14:00']);
  assert.deepEqual(plan({}, 60, { from: at(4, '11:45') }), ['4 11:45-12:00', '4 13:00-13:45']);
  assert.deepEqual(plan({}, 60, { from: at(4, '16:50') }), ['5 09:00-10:00']);
  assert.deepEqual(plan({}, 60, { from: at(8, '16:50') }), ['11 09:00-10:00']);
  // It stops a little earlier, so that enough is left for afterwards
  assert.deepEqual(plan({}, 190), ['4 09:00-11:55', '4 13:00-13:15']);
  assert.deepEqual(plan({}, 425), ['4 09:00-12:00', '4 13:00-16:50', '5 09:00-09:15']);
  assert.deepEqual(plan({}, 260, { from: at(4, '11:45') }), ['4 11:45-12:00', '4 13:00-16:50', '5 09:00-09:15']);
  // Less than two parts of 15 minutes: not interrupted at all, but whole where it fits
  assert.deepEqual(plan({}, 25, { from: at(4, '11:40') }), ['4 13:00-13:25']);
  assert.deepEqual(plan({}, 30, { from: at(4, '11:40') }), ['4 11:40-11:55', '4 13:00-13:15']);
  assert.deepEqual(plan({}, 10, { from: at(4, '11:50') }), ['4 11:50-12:00']);
  assert.deepEqual(plan({}, 10, { from: at(4, '11:55') }), ['4 13:00-13:10']);
  // A morning or a day that is too short for it: the minutes come first
  assert.deepEqual(plan({ lunchTime: '09:10-10:00' }, 430), ['4 10:00-16:55', '5 10:00-10:15']);
  assert.deepEqual(plan({ endOfDayTime: '09:20' }, 45), ['4 09:00-09:20', '5 09:00-09:15', '6 09:00-09:10']);
  assert.deepEqual(plan({ endOfDayTime: '09:10' }, 12), ['4 09:00-09:07', '5 09:00-09:05']);
});

test('a course goes around the sessions that are there, before and after lunch and on every day', () => {
  const session = (day, start, end) => ({ start: at(day, start), end: at(day, end) });
  // None of them interrupts it: it starts after the one in its way
  assert.deepEqual(plan({}, 120, { busy: [session(4, '10:00', '11:30')] }), ['4 11:30-12:00', '4 13:00-14:30']);
  assert.deepEqual(plan({}, 240, { busy: [session(4, '13:00', '17:00')] }), ['5 09:00-12:00', '5 13:00-14:00']);
  assert.deepEqual(plan({}, 240, { busy: [session(4, '13:30', '14:00')] }), ['4 14:00-17:00', '5 09:00-10:00']);
  // Right before and right after another one is free, and so is what a session at lunch leaves
  assert.deepEqual(plan({}, 60, { busy: [session(4, '10:00', '11:00')] }), ['4 09:00-10:00']);
  assert.deepEqual(plan({}, 60, { busy: [session(4, '09:00', '10:00')] }), ['4 10:00-11:00']);
  assert.deepEqual(plan({}, 240, { busy: [session(4, '12:00', '13:00')] }), ['4 09:00-12:00', '4 13:00-14:00']);
  assert.deepEqual(plan({}, 240, { busy: [session(4, '12:30', '13:30')] }), ['4 13:30-17:00', '5 09:00-09:30']);
  // It goes on after the one that is there on the next day
  assert.deepEqual(plan({}, 600, { busy: [session(5, '09:00', '09:15')] }), ['4 09:00-12:00', '4 13:00-17:00', '5 09:15-12:00', '5 13:00-13:15']);
  // Sessions over several days, at the same time as each other, listed in any order, or without a length
  assert.deepEqual(plan({}, 60, { busy: [{ start: at(1, '08:00'), end: at(5, '15:00') }] }), ['5 15:00-16:00']);
  assert.deepEqual(plan({}, 120, { busy: [session(4, '10:00', '10:00')] }), ['4 09:00-11:00']);
  const several = [session(4, '09:00', '10:00'), session(4, '09:30', '11:00'), session(4, '11:00', '11:15'), session(4, '14:00', '15:00'), session(4, '09:00', '09:00'), session(4, '16:00', '09:00')];
  for (const busy of [several, several.toReversed()]) {
    assert.deepEqual(plan({}, 60, { busy }), ['4 11:15-12:00', '4 13:00-13:15']);
    assert.deepEqual(plan({}, 120, { busy }), ['4 15:00-17:00']);
  }
});

test('the same places as when every quarter of an hour is tried, for a thousand agendas', () => {
  // Slow and simple: on each day the first start from which nothing is in the way until the course or the day ends
  const slowly = (busy, minutes, from) => {
    const isFree = (moment) => !busy.some(({ start, end }) => start <= moment && moment < end);
    const quarters = (day) => ['09', '10', '11', '13', '14', '15', '16'].flatMap((hour) => ['00', '15', '30', '45'].map((minute) => at(day, `${hour}:${minute}`)));
    const taken = [];
    for (let day = from.getUTCDate(); taken.length < minutes / 15; day += 1) {
      if (!WEEK.includes(at(day, '00:00').toLocaleDateString('en', { weekday: 'long', timeZone: 'UTC' }).toLowerCase())) continue;
      const open = quarters(day).filter((moment) => moment >= from);
      const stretches = open.map((_, i) => open.slice(i, i + minutes / 15 - taken.length));
      taken.push(...(stretches.find((stretch) => stretch.every(isFree)) ?? []));
    }
    return taken.map(show15);
  };
  const show15 = (moment) => show({ start: moment, end: new Date(moment.getTime() + 15 * 60000) });
  let seed = 7;
  const random = (below) => { seed = (seed * 48271) % 2147483647; return seed % below; };
  const parts = { several: 0, moved: 0 };
  for (let i = 0; i < 1000; i += 1) {
    const busy = Array.from({ length: random(9) }, () => {
      const start = new Date(at(4 + random(4), '08:00').getTime() + random(40) * 15 * 60000);
      return { start, end: new Date(start.getTime() + (1 + random(12)) * 15 * 60000) };
    });
    const minutes = 15 * (1 + random(60));
    const from = new Date(at(4 + random(3), '09:00').getTime() + random(32) * 15 * 60000);
    const found = placesIn({}, busy).find(from, minutes);
    const inQuarters = found.flatMap(({ start, end }) => Array.from({ length: (end - start) / 900000 }, (_, n) => show15(new Date(start.getTime() + n * 900000))));
    assert.deepEqual(inQuarters, slowly(busy, minutes, from), JSON.stringify({ busy, minutes, from }));
    parts.several += found.length > 1 ? 1 : 0;
    parts.moved += show(found[0]) === show(placesIn({}).find(from, minutes)[0]) ? 0 : 1;
  }
  assert.ok(parts.several > 300 && parts.moved > 300, JSON.stringify(parts));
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
  for (let group = 0; group < 1000; group += 1) assert.equal(places.find(at(4, '09:00'), 1e9), null);
  assert.deepEqual(places.find(at(4, '09:00'), 60).map(show), ['4 09:00-10:00']);
  // No place from a late day on says nothing about an earlier one
  assert.equal(places.find(new Date(MONDAY.getTime() + (MOST_DAYS_AHEAD + 1) * 86400000), 60), null);
  assert.deepEqual(places.find(at(4, '09:00'), 60).map(show), ['4 09:00-10:00']);

  // Each of these has a length of its own, and none has a place
  for (let more = 1; more < MOST_DAYS_LOOKED_AT; more += 1) assert.equal(places.find(at(4, '09:00'), 1e9 + more), null);
  assert.equal(places.find(at(4, '09:00'), 60), null);
});

test('days that are full don\'t count: a large import finds its places however often it starts from the first day', () => {
  const places = placesIn({});
  const plannedFrom = (from) => { const found = places.find(from, 420); found.forEach(places.take); return show(found[0]); };
  for (let day = 0; day < 500; day += 1) plannedFrom(at(4, '09:00')); // 500 working days, each filled by one course around lunch
  assert.equal(plannedFrom(at(4, '09:00')), '4 09:00-12:00'); // of December 2028, after 700 days
  for (let more = 0; more < 15; more += 1) assert.ok(places.find(at(4, '09:00'), 420), 'there is place left');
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
const day = (n, hour) => new Date(Date.UTC(2027, 0, n, hour));
const agendas = [[], [{ start: day(4, 10), end: day(4, 11) }, { start: day(5, 17), end: day(5, 9) }, { start: day(6, 9), end: day(6, 9) }, { start: day(7, 0), end: new Date(NaN) }, { start: day(7, 0), end: new Date(8e15) }]];
const problems = [];
let asked = 0;
for (const startOfDayTime of times) for (const endOfDayTime of times) for (const lunchTime of lunches) for (const workingDays of weeks) {
  const hours = readWorkingHours({ startOfDayTime, endOfDayTime, lunchTime, workingDays });
  for (const busy of agendas) {
    const places = createPlaces(hours, day(4, 0));
    busy.forEach(places.take);
    for (const minutes of lengths) for (const from of [day(4, 9), new Date(NaN)]) {
      asked += 1;
      const sessions = places.find(from, minutes);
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
    project_curriculums: [{ id: 1, projectId: 10, curriculumId: 41 }],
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
  const res = await callRoute(importAgenda, 'POST', { body: { projectId: 10, trainingPlanId: 201 }, orgContext: CONTEXT });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return res.body;
}

for (const [name, route, body] of [['import-agenda', importAgenda, { projectId: 10, trainingPlanId: 201 }], ['import-curriculum-schedule', importCurriculum, { projectId: 10 }]]) {
  test(`${name}: refuses hours in which nothing can be planned, and writes nothing`, async () => {
    for (const [settings, message] of [NO_DAY, ...REFUSED, [{ startDate: null }, "Set the project's start date first"]]) {
      reset({ settings });
      const before = structuredClone(store.tables);
      const res = await callRoute(route, 'POST', { body, orgContext: CONTEXT });
      assert.deepEqual([res.statusCode, res.body.error], [400, message], JSON.stringify(settings));
      // The database here also lists the tables that were only looked at
      assert.deepEqual(Object.fromEntries(Object.entries(store.tables).filter(([name, rows]) => name in before || rows.length > 0)), before);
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
  assert.deepEqual(agenda().map((line) => line.replace(/: \d+ /, ': ')), ['Course five - Group 1: 09:00-12:00', 'Course five - Group 1: 13:00-14:00', 'Lunch Break: 12:00-13:00']);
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
  reset({ groups: 4, settings: { startDate: at(2, '00:00'), endOfDayTime: '10:00', lunchTime: null, workingDays: ['monday', 'tuesday', 'thursday'] } });
  store.tables.group_curriculums = [21, 22, 23, 24].map((groupId, i) => ({ id: i + 1, groupId, curriculumId: 41, isActive: true }));
  const res = await callRoute(importCurriculum, 'POST', { body: { projectId: 10 }, orgContext: CONTEXT });
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.deepEqual(agenda(), [4, 5, 7, 11].map((day, i) => `Course five - Group ${i + 1}: ${day} 09:00-10:00`));
});

test('the settings: hours in which nothing can be planned are not saved', async () => {
  for (const [change, message] of [
    ...REFUSED, [{ workingDays: 'monday' }, 'The working days can\'t be read'],
    [{ workingDays: ['monday', 'someday'] }, 'The working days can\'t be read: a day isn\'t one of: sunday, monday, tuesday, wednesday, thursday, friday, saturday']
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
