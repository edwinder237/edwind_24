// Run with: node --test tests/unit/projectClock.test.mjs
// An import starts at 9:00 in the project's own time zone, whatever the clock of the server says.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { callRoute } from '../helpers/stubDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

const CONTEXT = { userId: 'user_a', organizationId: 'org-a', subOrganizationIds: [1], permissions: [] };
const HOURS = { startOfDayTime: '09:00', endOfDayTime: '17:00', lunchTime: '12:00-13:00', workingDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] };
// The start of Monday the 4th of January 2027 in each zone, and how its 9:00 is saved
const ZONES = {
  UTC: ['2027-01-04T00:00Z', '2027-01-04T09:00:00.000Z'],
  'America/Toronto': ['2027-01-04T05:00Z', '2027-01-04T14:00:00.000Z'],
  'America/St_Johns': ['2027-01-04T03:30Z', '2027-01-04T12:30:00.000Z'],
  'America/Los_Angeles': ['2027-01-04T08:00Z', '2027-01-04T17:00:00.000Z'],
  'Europe/Paris': ['2027-01-03T23:00Z', '2027-01-04T08:00:00.000Z'],
  'Asia/Kolkata': ['2027-01-03T18:30Z', '2027-01-04T03:30:00.000Z'],
  'Pacific/Auckland': ['2027-01-03T11:00Z', '2027-01-03T20:00:00.000Z']
};
const HOUR = 60 * 60 * 1000;
const SERVER_CLOCKS = ['UTC', 'America/Los_Angeles', 'Pacific/Auckland'];

/** A moment as the agenda of a project in this zone shows it. */
const shownIn = (timeZone) => (moment) => {
  const { weekday, day, hour, minute } = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    .formatToParts(new Date(moment)).map(({ type, value }) => [type, value]));
  return `${weekday} ${day} ${hour}:${minute}`;
};

let store;
/** A project with one group, and a plan whose first day has a course of four hours, and its second one of an hour. */
function reset({ timezone, startDate, events = [], settings = {} }) {
  store = createSchemaDb({
    projects: [{ id: 10, title: 'Project', sub_organizationId: 1 }],
    project_settings: [{ id: 1, projectId: 10, startDate: new Date(startDate), endDate: new Date('2027-12-31T12:00Z'), ...HOURS, timezone, ...settings }],
    groups: [{ id: 21, groupName: 'Group', projectId: 10, chipColor: '#111111' }],
    courses: [{ id: 5, title: 'Long', sub_organizationId: 1 }, { id: 6, title: 'Short', sub_organizationId: 1 }],
    curriculums: [{ id: 41, title: 'Curriculum', sub_organizationId: 1 }],
    project_curriculums: [{ id: 1, projectId: 10, curriculumId: 41 }],
    curriculum_courses: [{ id: 1, curriculumId: 41, courseId: 5 }],
    group_curriculums: [{ id: 1, groupId: 21, curriculumId: 41, isActive: true }],
    training_plans: [{ id: 201, title: 'Plan', curriculumId: 41, totalDays: 2 }],
    training_plan_days: [1, 2].map((dayNumber) => ({ id: dayNumber, trainingPlanId: 201, dayNumber })),
    training_plan_modules: [{ id: 1, trainingPlanDayId: 1, courseId: 5, customDuration: 240, moduleOrder: 1 }, { id: 2, trainingPlanDayId: 2, courseId: 6, customDuration: 60, moduleOrder: 1 }],
    events
  });
}
reset({ timezone: 'UTC', startDate: '2027-01-04T00:00Z' });
useAsSharedClient(() => store);
const load = async (name) => (await import(`../../src/pages/api/projects/${name}.js`)).default;
const importAgenda = await load('import-agenda');
const importCurriculum = await load('import-curriculum-schedule');
const { isChosenZone, projectClock } = await import('../../src/lib/projects/projectClock.js');

const serverClock = process.env.TZ;
test.afterEach(() => { if (serverClock === undefined) delete process.env.TZ; else process.env.TZ = serverClock; });

const ask = (route, body = {}) => callRoute(route, 'POST', { body: { projectId: 10, trainingPlanId: 201, ...body }, orgContext: CONTEXT });
/** What an import adds to the agenda, in the order of time. */
async function agendaAfter(route, project, asked) {
  reset(project);
  const { statusCode, body } = await ask(route, asked);
  assert.ok(statusCode < 300, JSON.stringify(body));
  return store.tables.events.filter(({ title }) => title !== 'There').sort((one, other) => new Date(one.start) - new Date(other.start));
}
const lines = (events, timezone) => events.map(({ title, start, end }) => `${title}: ${shownIn(timezone)(start)}-${shownIn(timezone)(end).slice(-5)}`);
const iso = (moment) => new Date(moment).toISOString();

for (const clock of SERVER_CLOCKS) {
  test(`an import starts at 9:00 in the project, and lunch is at 12:00, with the server's clock on ${clock}`, async () => {
    process.env.TZ = clock;
    for (const [timezone, [startDate, nine]] of Object.entries(ZONES)) {
      const events = await agendaAfter(importAgenda, { timezone, startDate });
      assert.equal(iso(events[0].start), nine, timezone);
      assert.deepEqual(lines(events, timezone), [
        'Long - Group: Mon 4 09:00-12:00', 'Lunch Break: Mon 4 12:00-13:00', 'Long - Group: Mon 4 13:00-14:00',
        'Short - Group: Tue 5 09:00-10:00', 'Lunch Break: Tue 5 12:00-13:00'
      ], timezone);
      // The invitations say the hour in the zone of the session
      assert.deepEqual([...new Set(events.map((event) => event.timezone))], [timezone]);

      const older = await agendaAfter(importCurriculum, { timezone, startDate });
      assert.equal(iso(older[0].start), nine, timezone);
      assert.deepEqual([lines(older, timezone), older[0].timezone], [['Long - Group: Mon 4 09:00-10:00', 'Lunch: Mon 4 12:00-13:00'], timezone], timezone);
    }
  });

  test(`the first day is the project's, early and late in it and on a weekend, with the server's clock on ${clock}`, async () => {
    process.env.TZ = clock;
    for (const [timezone, [startDate, nine]] of Object.entries(ZONES)) {
      const startOfMonday = new Date(startDate).getTime();
      // A project has the time of day at which it was made: here Monday about 23:30, and Saturday 0:00 and about 23:30
      for (const start of [startOfMonday + 23.5 * HOUR + 15250, startOfMonday - 48 * HOUR, startOfMonday - 24.5 * HOUR + 15250]) {
        for (const route of [importAgenda, importCurriculum]) {
          const [first] = await agendaAfter(route, { timezone, startDate: start });
          assert.equal(iso(first.start), nine, `${timezone} from ${iso(start)}`);
        }
      }
    }
  });
}

test('the sessions that are there count at their real moment', async () => {
  for (const [timezone, [startDate, nine]] of Object.entries(ZONES)) {
    const start = new Date(nine);
    const there = { id: 1, title: 'There', projectId: 10, start, end: new Date(start.getTime() + 1.5 * HOUR), allDay: false };
    const events = await agendaAfter(importAgenda, { timezone, startDate, events: [there] });
    assert.deepEqual(lines(events, timezone).slice(0, 3), ['Long - Group: Mon 4 10:30-12:00', 'Lunch Break: Mon 4 12:00-13:00', 'Long - Group: Mon 4 13:00-15:30'], timezone);
  }
});

for (const clock of SERVER_CLOCKS) {
  test(`9:00 stays 9:00 over the weekend on which the clocks change, with the server's clock on ${clock}`, async () => {
    process.env.TZ = clock;
    for (const [timezone, startDate, friday, monday] of [
      ['America/Toronto', '2027-03-12T05:00Z', '2027-03-12T14:00:00.000Z', '2027-03-15T13:00:00.000Z'],
      ['America/Toronto', '2027-11-05T04:00Z', '2027-11-05T13:00:00.000Z', '2027-11-08T14:00:00.000Z'],
      ['Europe/Paris', '2027-03-25T23:00Z', '2027-03-26T08:00:00.000Z', '2027-03-29T07:00:00.000Z'],
      ['Pacific/Auckland', '2027-04-01T11:00Z', '2027-04-01T20:00:00.000Z', '2027-04-04T21:00:00.000Z'],
      // Here no clock changes, except the server's
      ['UTC', '2027-03-12T00:00Z', '2027-03-12T09:00:00.000Z', '2027-03-15T09:00:00.000Z'],
      ['UTC', '2027-04-02T00:00Z', '2027-04-02T09:00:00.000Z', '2027-04-05T09:00:00.000Z']
    ]) {
      const events = await agendaAfter(importAgenda, { timezone, startDate, settings: { endOfDayTime: '12:00', lunchTime: null } });
      assert.deepEqual(events.slice(0, 2).map(({ start }) => iso(start)), [friday, monday], `${timezone} ${startDate}`);
      assert.equal(events.filter(({ title }) => title.startsWith('Long')).reduce((sum, { start, end }) => sum + (new Date(end) - new Date(start)), 0), 4 * HOUR);
    }
    // Day 1 and day 2 of the plan are the Sunday of the change and the Monday after it, where people work on both
    for (const [timezone, startDate] of [['UTC', '2027-03-14T00:00Z'], ['UTC', '2027-04-04T00:00Z'], ['America/Toronto', '2027-03-14T05:00Z'], ['Pacific/Auckland', '2027-04-03T11:00Z']]) {
      const events = await agendaAfter(importAgenda, { timezone, startDate, settings: { lunchTime: null, workingDays: [...HOURS.workingDays, 'saturday', 'sunday'] } });
      assert.deepEqual(events.map(({ start }) => shownIn(timezone)(start).replace(/ \d+/, '')), ['Sun 09:00', 'Mon 09:00'], `${timezone} ${startDate}`);
    }
    // And where people only work on Mondays, the next one is the one after it
    const mondays = await agendaAfter(importAgenda, { timezone: 'UTC', startDate: '2027-03-09T00:00Z', settings: { lunchTime: null, workingDays: ['monday'] } });
    assert.deepEqual(lines(mondays, 'UTC'), ['Long - Group: Mon 15 09:00-13:00', 'Short - Group: Mon 15 13:00-14:00']);
  });
}

test('Vancouver, where the rules of the clock changed in 2026: by those that the server knows', async () => {
  const events = await agendaAfter(importAgenda, { timezone: 'America/Vancouver', startDate: '2027-01-04T20:00:12.345Z' });
  assert.equal(lines(events, 'America/Vancouver')[0], 'Long - Group: Mon 4 09:00-12:00');
});

test('a project without a readable time zone is in UTC, as its agenda shows it', async () => {
  for (const timezone of ['', 'Mars/Base', null, undefined]) {
    const events = await agendaAfter(importAgenda, { timezone, startDate: '2027-01-04T00:00Z' });
    assert.deepEqual([iso(events[0].start), events[0].timezone], ['2027-01-04T09:00:00.000Z', 'UTC'], String(timezone));
  }
});

test('the clock there and back, every half hour of a year, and the night in which it changes', () => {
  for (const timezone of ['America/Toronto', 'America/St_Johns', 'Europe/Paris', 'Pacific/Auckland', 'Australia/Lord_Howe', 'Africa/Casablanca']) {
    const clock = projectClock(timezone);
    let twice = 0;
    for (let moment = Date.UTC(2027, 0, 1); moment < Date.UTC(2028, 0, 1); moment += HOUR / 2) {
      const shown = clock.at(new Date(moment));
      const back = clock.toMoment(shown).getTime();
      if (back !== moment) { twice += 1; assert.ok(back < moment && clock.at(back).getTime() === shown.getTime(), `${timezone} ${iso(moment)}`); }
    }
    assert.ok(twice <= 2, `${timezone}: ${twice} half hours are there twice`);
  }
  const toronto = projectClock('America/Toronto');
  assert.equal(iso(toronto.toMoment(new Date('2027-03-14T02:30Z'))), '2027-03-14T07:30:00.000Z'); // there is no 2:30, this is 3:30
  assert.equal(iso(toronto.toMoment(new Date('2027-11-07T01:30Z'))), '2027-11-07T05:30:00.000Z'); // the first of two
});

test('a session in that night is as long as it was planned', async () => {
  const night = { startOfDayTime: '02:00', endOfDayTime: '03:00', lunchTime: null, workingDays: ['sunday'] };
  for (const startDate of ['2027-03-14T05:00Z', '2027-11-07T04:00Z']) {
    const events = await agendaAfter(importAgenda, { timezone: 'America/Toronto', startDate, settings: night });
    assert.deepEqual(events.map(({ start, end }) => new Date(end) - new Date(start)), Array(5).fill(HOUR));
  }
});

test('a day that was chosen at midnight is that day, whatever the zone of the browser and of the project', () => {
  const projects = ['UTC', 'America/Toronto', 'America/Vancouver', 'Asia/Kolkata', 'Pacific/Auckland'].map((zone) => projectClock(zone));
  const wrong = new Set();
  for (const browser of Intl.supportedValuesOf('timeZone')) {
    const own = projectClock(browser);
    for (const day of ['2026-07-01', '2026-10-25', '2027-01-04', '2027-03-14', '2027-09-05']) {
      const midnight = own.toMoment(new Date(day));
      assert.equal(own.chosenDay(midnight), day, browser);
      if (projects.some((project) => project.chosenDay(midnight) !== day)) wrong.add(browser);
    }
  }
  // Their midnight is that of a larger zone on the other side of the date line as well
  assert.deepEqual([...wrong], ['Pacific/Kiritimati', 'Pacific/Midway', 'Pacific/Niue', 'Pacific/Pago_Pago']);
});

test('a day that was chosen with a time of day is the day that it has in the project', () => {
  const evening = '2027-01-05T00:30:12.345Z';
  assert.deepEqual(['America/Toronto', 'UTC', 'Europe/Paris'].map((zone) => projectClock(zone).chosenDay(evening)), ['2027-01-04', '2027-01-05', '2027-01-05']);
  // Not quite a quarter of an hour
  assert.equal(projectClock('America/Toronto').chosenDay('2027-01-05T00:30:00.001Z'), '2027-01-04');
  for (const none of [null, undefined]) assert.equal(projectClock('America/Toronto').chosenDay(none), null);
  assert.deepEqual([projectClock('America/Toronto').dayOf(evening), projectClock('America/Toronto').dayOf(null)], ['2027-01-04', null]);
});

test('day 1 and day 2 of an import are two days, wherever the first day was chosen', async () => {
  // Monday the 4th, chosen in Toronto, in Paris, in Auckland, and as a plain day
  for (const startDate of ['2027-01-04T05:00Z', '2027-01-03T23:00Z', '2027-01-03T11:00Z', '2027-01-04']) {
    for (const timezone of Object.keys(ZONES)) {
      const days = (await agendaAfter(importAgenda, { timezone, startDate })).map(({ start }) => shownIn(timezone)(start));
      assert.deepEqual([days[0], days[3]], ['Mon 4 09:00', 'Tue 5 09:00'], `${startDate} in ${timezone}`);
    }
  }
});

const ZONE_OF = () => store.tables.project_settings.map(({ timezone }) => timezone);

test('a project without a time zone of its own gets the one the import is asked with', async () => {
  const start = new Date('2027-01-04T14:00Z');
  const there = (timezone) => [{ id: 1, title: 'There', projectId: 10, start, end: new Date(start.getTime() + HOUR), allDay: false, timezone }];
  for (const timezone of ['UTC', '', 'Mars/Base']) {
    assert.equal(isChosenZone(timezone), false);
    const events = await agendaAfter(importAgenda, { timezone, startDate: '2027-01-04T00:00Z', events: there(timezone) }, { timezone: ' America/Toronto ' });
    assert.deepEqual(lines(events, 'America/Toronto').slice(0, 2), ['Long - Group: Mon 4 10:00-12:00', 'Lunch Break: Mon 4 12:00-13:00'], timezone);
    const [settings] = store.tables.project_settings;
    assert.deepEqual([settings.timezone, settings.updatedBy, settings.startOfDayTime], ['America/Toronto', 'user_a', '09:00']);
    // The session that was there says the project's zone as well, and is at its moment
    assert.deepEqual(store.tables.events.map((event) => event.timezone), store.tables.events.map(() => 'America/Toronto'));
    assert.equal(iso(store.tables.events.find(({ title }) => title === 'There').start), '2027-01-04T14:00:00.000Z');
  }
  // Without settings they are made with it
  reset({ timezone: 'UTC', startDate: '2027-01-04T00:00Z' });
  store.tables.project_settings = [];
  store.tables.projects[0].startDate = new Date('2027-01-04T00:00Z');
  const { body } = await ask(importAgenda, { timezone: 'America/Toronto' });
  assert.deepEqual([body.timezone, ZONE_OF(), iso(store.tables.events[0].start)], ['America/Toronto', ['America/Toronto'], '2027-01-04T14:00:00.000Z']);
});

test('a time zone that somebody chose is never changed by an import', async () => {
  reset({ timezone: 'Europe/Paris', startDate: '2027-01-04' });
  assert.equal(isChosenZone('Europe/Paris'), true);
  const { body } = await ask(importAgenda, { timezone: 'America/Toronto' });
  assert.deepEqual([body.timezone, ZONE_OF(), iso(store.tables.events[0].start)], ['Europe/Paris', ['Europe/Paris'], '2027-01-04T08:00:00.000Z']);
  assert.equal(store.tables.project_settings[0].updatedBy ?? null, null);

  // Also not when it is chosen while the import runs: that one stops, with nothing written
  reset({ timezone: 'UTC', startDate: '2027-01-04' });
  const { db } = store;
  const { findMany } = db.groups;
  db.groups.findMany = (...args) => { store.tables.project_settings[0].timezone = 'Europe/Paris'; return findMany.apply(db.groups, args); };
  const late = await ask(importAgenda, { timezone: 'America/Toronto' });
  db.groups.findMany = findMany;
  assert.deepEqual([late.statusCode, late.body.error, store.tables.events.length], [409, 'The settings of this project were just changed. Import again.', 0]);
});

test('without a time zone in the request, or with the one it has, the project stays as it is', async () => {
  for (const timezone of [undefined, null, '', 'UTC']) {
    reset({ timezone: 'UTC', startDate: '2027-01-04' });
    const { body } = await ask(importAgenda, { timezone });
    assert.deepEqual([body.timezone, ZONE_OF(), iso(store.tables.events[0].start)], ['UTC', ['UTC'], '2027-01-04T09:00:00.000Z']);
    assert.equal(store.tables.project_settings[0].updatedBy ?? null, null);
  }
});

test('what isn\'t a time zone is refused, and nothing is written', async () => {
  for (const timezone of ['Mars/Base', '+05:00', 5, {}, ['America/Toronto'], 'x'.repeat(65)]) {
    reset({ timezone: 'UTC', startDate: '2027-01-04' });
    const { statusCode, body } = await ask(importAgenda, { timezone });
    assert.deepEqual([statusCode, body.error, ZONE_OF(), store.tables.events.length], [400, 'The time zone can\'t be read', ['UTC'], 0], String(timezone));
  }
});
