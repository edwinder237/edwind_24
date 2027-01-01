// Run with: node --test tests/unit/eventTimes.test.mjs
// A session can't end before it starts: when it is made, copied or moved. One that was saved that way
// earlier can still be changed in everything else. The real routes, on an in-memory database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.STRIPE_SECRET_KEY ||= 'sk_test_placeholder'; // loading the plan check starts the payment client
globalThis.fetch = async () => { throw new Error('no test reaches the network'); };

const at = (time, day = 5) => `2027-01-${String(day).padStart(2, '0')}T${time}.000Z`;
const CONTEXT = { userId: 'user_a', organizationId: 'org-a', subOrganizationIds: [1], permissions: [] };
const REVERSED = "A session can't end before it starts";

let store;
// 101 is as it should be, 102 was saved the wrong way round, 103 has no length. All with their seconds
function reset() {
  store = createSchemaDb({
    user: [{ id: 'u-a', workos_user_id: 'user_a', firstName: 'Signed', lastName: 'In' }],
    projects: [{ id: 10, title: 'Project', sub_organizationId: 1 }],
    groups: [{ id: 20, projectId: 10 }],
    events: [[101, '10:00:30', '11:00:30'], [102, '15:00:20', '14:00:40'], [103, '09:00:00', '09:00:00']].map(([id, start, end]) => ({
      id, projectId: 10, title: 'Session', start: new Date(at(start)), end: new Date(at(end)), allDay: false, color: '#111'
    }))
  });
}
reset();
useAsSharedClient(() => store);
const load = async (path) => (await import(`../../src/pages/api/${path}.js`)).default;
const [create, update, copy] = [await load('calendar/db-create-event'), await load('calendar/db-update-event'), await load('events/duplicate')];
const ask = async (route, body) => { const res = await callRoute(route, 'POST', { body, orgContext: CONTEXT }); return [res.statusCode, res.body.error]; };
const make = (start, end) => ask(create, { projectId: 10, newEvent: { title: 'New', start, end } });
const change = (eventId, event) => ask(update, { eventId, event });
const duplicate = (eventId, start, end) => ask(copy, { eventId, start, end });
const session = (id) => { const { start, end, title } = store.tables.events.find((event) => event.id === id); return [start.toISOString(), end.toISOString(), title]; };

test('a new session and a copy end after they start, or at the same moment', async () => {
  for (const save of [make, (start, end) => duplicate(101, start, end)]) {
    reset();
    assert.deepEqual(await save(at('10:00:00'), at('09:59:59')), [400, REVERSED]);
    assert.deepEqual(await save(at('23:30:00'), at('00:30:00')), [400, REVERSED]);
    assert.equal(store.tables.events.length, 3);
    assert.equal((await save(at('10:00:00'), at('10:00:00')))[0], 200);
    assert.equal((await save(at('23:30:00'), at('00:30:00', 6)))[0], 200);
    assert.equal(store.tables.events.length, 5);
  }
});

test('a session is not moved the wrong way round, whichever of its times is sent', async () => {
  for (const event of [{ start: at('12:00:00'), end: at('11:00:00') }, { start: at('11:01:00') }, { end: at('09:59:00') }, { start: at('12:00:00'), end: at('11:00:30') }]) {
    reset();
    assert.deepEqual(await change(101, event), [400, REVERSED], JSON.stringify(event));
    assert.deepEqual(session(101), [at('10:00:30'), at('11:00:30'), 'Session']);
  }
  for (const [event, now] of [
    [{ start: at('12:00:00'), end: at('13:00:00') }, [at('12:00:00'), at('13:00:00')]],
    [{ start: at('12:00:00'), end: at('12:00:00') }, [at('12:00:00'), at('12:00:00')]],
    [{ end: at('12:30:00') }, [at('10:00:30'), at('12:30:00')]],
    [{ start: at('08:00:00') }, [at('08:00:00'), at('11:00:30')]]
  ]) {
    reset();
    assert.equal((await change(101, event))[0], 200, JSON.stringify(event));
    assert.deepEqual(session(101), [...now, 'Session']);
  }
});

test('one that was saved the wrong way round is changed in everything else, and can be put right', async () => {
  const stored = [at('15:00:20'), at('14:00:40')];
  const form = [at('15:00:00'), at('14:00:00')]; // the form leaves out the seconds
  for (const times of [{}, { start: stored[0], end: stored[1] }, { start: form[0], end: form[1] }]) {
    reset();
    assert.equal((await change(102, { title: 'Renamed', color: '#222', ...times }))[0], 200, JSON.stringify(times));
    assert.deepEqual(session(102), [times.start ?? stored[0], times.end ?? stored[1], 'Renamed']);
  }
  reset();
  assert.equal((await change(102, { selectedGroups: [20], start: stored[0], end: stored[1] }))[0], 200);
  assert.deepEqual(await change(102, { start: at('15:00:20', 6), end: at('14:00:40', 6) }), [400, REVERSED]);
  assert.deepEqual(await duplicate(102, at('16:00:20'), at('15:00:40')), [400, REVERSED]);
  assert.equal((await change(102, { start: form[0], end: at('16:00:00') }))[0], 200);
  assert.deepEqual(session(102), [form[0], at('16:00:00'), 'Session']);
});

test('a session without a length is moved as the calendars send it', async () => {
  reset();
  assert.equal((await change(103, { start: at('11:00:00'), end: at('11:00:00') }))[0], 200);
  assert.deepEqual(session(103).slice(0, 2), [at('11:00:00'), at('11:00:00')]);
});

test('a time that can\'t be read is refused, one that is empty stays', async () => {
  reset();
  assert.deepEqual(await change(101, { start: 'tomorrow' }), [400, "The event can't be read: The start can't be read"]);
  assert.deepEqual(await change(101, { end: '2027-13-01' }), [400, "The event can't be read: The end can't be read"]);
  assert.equal((await change(101, { start: '', end: null, title: 'Renamed' }))[0], 200);
  assert.deepEqual(session(101), [at('10:00:30'), at('11:00:30'), 'Renamed']);
});
