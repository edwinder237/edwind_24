// Run with: node --test tests/unit/reportDays.test.mjs
// The training report puts each session on its day in the project's time zone, as the trainer schedule does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { callRoute } from '../helpers/stubDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.GOOGLE_GEMINI_API_KEY = 'placeholder';
let asked = [];
globalThis.fetch = async (address, { body } = {}) => { asked.push(JSON.parse(body)); return Response.json({ candidates: [{ content: { parts: [{ text: '{"days":[{"dayNumber":1,"theme":"T","topics":[]}]}' }] } }] }); };

const CONTEXT = { userId: 'user_a', organizationId: 'org-a', subOrganizationIds: [1], permissions: [] };
let store;
useAsSharedClient(() => store);
const { default: route } = await import('../../src/pages/api/projects/training-report-data.js');
const { scheduleDaysOf } = await import('../../src/lib/projects/trainerScheduleHtml.js');

const serverClock = process.env.TZ;
test.afterEach(() => { if (serverClock === undefined) delete process.env.TZ; else process.env.TZ = serverClock; });

async function report({ settings, project = {}, sessions = [], notes = [] }) {
  const events = sessions.map((start, i) => ({ id: i + 1, title: `Session ${i + 1}`, projectId: 10, start: new Date(start), end: new Date(new Date(start).getTime() + 3600000), allDay: false, extendedProps: { notes: `Note ${i + 1}` } }));
  store = createSchemaDb({
    organizations: [{ id: 'org-a', title: 'Own' }],
    sub_organizations: [{ id: 1, title: 'Team', organizationId: 'org-a' }],
    projects: [{ id: 10, title: 'Project', sub_organizationId: 1, ...project }],
    project_settings: settings ? [{ id: 1, projectId: 10, ...settings }] : [],
    events,
    daily_training_notes: notes.map((day, i) => ({ id: i + 1, projectId: 10, date: new Date(day), sessionNotes: `Of ${day}`, keyHighlights: [], challenges: [] }))
  });
  asked = [];
  const { statusCode, body } = await callRoute(route, 'GET', { query: { projectId: '10' }, orgContext: CONTEXT });
  assert.equal(statusCode, 200, JSON.stringify(body));
  return { ...body.data, events };
}

// The same two sessions on Monday the 4th of January 2027, one early and one late in the day of the project
const MONDAYS = [
  ['America/Toronto', '2027-01-04T13:30Z', '2027-01-05T00:30Z', ['8:30 AM', '7:30 PM']],
  ['America/Los_Angeles', '2027-01-04T16:00Z', '2027-01-05T03:00Z', ['8:00 AM', '7:00 PM']],
  ['Pacific/Auckland', '2027-01-03T19:00Z', '2027-01-04T06:00Z', ['8:00 AM', '7:00 PM']],
  ['Asia/Kolkata', '2027-01-04T02:30Z', '2027-01-04T13:30Z', ['8:00 AM', '7:00 PM']],
  ['UTC', '2027-01-04T00:00Z', '2027-01-04T23:45Z', ['12:00 AM', '11:45 PM']]
];

for (const clock of ['UTC', 'America/Los_Angeles', 'Pacific/Auckland']) {
  test(`both sessions of a day are on that day, with their hours in the project, with the server's clock on ${clock}`, async () => {
    process.env.TZ = clock;
    for (const [timezone, early, late, hours] of MONDAYS) {
      const { attendance, sessionNotesByDate, dailyNotes, events } = await report({ settings: { timezone }, sessions: [early, late], notes: ['2027-01-04', '2027-01-05'] });
      assert.deepEqual(attendance.byDate.map(({ date, sessions }) => [date, sessions]), [['2027-01-04', 2]], timezone);
      assert.deepEqual(sessionNotesByDate, { '2027-01-04': hours.map((hour, i) => `[${hour}] Session ${i + 1}: Note ${i + 1}`) }, timezone);
      // A note stays on the day it was saved for
      assert.deepEqual(dailyNotes.map(({ date }) => date), ['2027-01-04', '2027-01-05']);
      // In what the summary is made from, the sessions are with the note of their day
      const text = JSON.stringify(asked);
      assert.ok(text.indexOf('Of 2027-01-04') < text.indexOf('Note 2') && text.indexOf('Note 2') < text.indexOf('Of 2027-01-05'), timezone);
      // And the trainer schedule has them on the same day
      assert.deepEqual(scheduleDaysOf({ events, timezone }).map(({ day, events: those }) => [Number(day), those.length]), [[4, 2]], timezone);
    }
  });
}

test('the trainer schedule writes the day as it is, also on the first of a month', () => {
  for (const [timezone, start] of [['America/Toronto', '2027-02-02T00:30Z'], ['Pacific/Auckland', '2027-01-31T19:00Z'], ['Pacific/Kiritimati', '2027-01-31T12:00Z'], ['UTC', '2027-02-01T00:00Z']]) {
    const [{ dateKey, dayName, day, month }] = scheduleDaysOf({ events: [{ title: 'One', start: new Date(start), end: null }], timezone });
    assert.deepEqual([dateKey, dayName, day, month], ['2027-02-01', 'MONDAY', '01', 'FEB'], timezone);
  }
});

test('without a readable time zone it is the day in UTC', async () => {
  for (const settings of [null, { timezone: '' }, { timezone: 'Mars/Base' }]) {
    const { attendance } = await report({ settings, sessions: ['2027-01-04T23:30Z'] });
    assert.equal(attendance.byDate[0].date, '2027-01-04', JSON.stringify(settings));
  }
});

test('the first and the last day of the project are its own, from its settings', async () => {
  const dates = async (given) => { const { project } = await report(given); return [project.startDate, project.endDate]; };
  const [start, end] = [new Date('2027-01-04T05:00Z'), new Date('2027-01-09T04:59Z')]; // Monday 0:00 and Friday 23:59 in Toronto
  assert.deepEqual(await dates({ settings: { timezone: 'America/Toronto', startDate: start, endDate: end } }), ['2027-01-04', '2027-01-08']);
  assert.deepEqual(await dates({ settings: { timezone: 'Pacific/Auckland', startDate: new Date('2027-01-03T11:00Z'), endDate: new Date('2027-01-07T11:00Z') } }), ['2027-01-04', '2027-01-08']);
  // Chosen in a browser in Toronto for a project in Vancouver, and as a plain day
  for (const [startDate, endDate] of [[start, new Date('2027-01-08T05:00Z')], [new Date('2027-01-04'), new Date('2027-01-08')]]) {
    assert.deepEqual(await dates({ settings: { timezone: 'America/Vancouver', startDate, endDate } }), ['2027-01-04', '2027-01-08']);
  }
  // Edited later in the settings: these count
  assert.deepEqual(await dates({ settings: { timezone: 'America/Toronto', startDate: start, endDate: end }, project: { startDate: new Date('2026-05-04T05:00Z'), endDate: new Date('2026-05-08T05:00Z') } }), ['2027-01-04', '2027-01-08']);
  assert.deepEqual(await dates({ settings: { timezone: 'America/Toronto', startDate: null, endDate: null }, project: { startDate: start, endDate: end } }), ['2027-01-04', '2027-01-08']);
  assert.deepEqual(await dates({ settings: null }), [null, null]);
});
