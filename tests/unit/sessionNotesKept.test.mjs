// Run with: node --test tests/unit/sessionNotesKept.test.mjs
// A session's notes, its place and what an import noted are kept together (extendedProps). Whoever changes one of
// them, or something else of the session, leaves the others as they are.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { twoOrganizations, OWN_CONTEXT } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
let store;
useAsSharedClient(() => store);
const update = (await import('../../src/pages/api/calendar/db-update-event.js')).default;

const NOTES = { notes: 'Typed in the session', groupId: 7 };
/** What a session has in extendedProps after a change, when it had `stored` before */
async function after(stored, event) {
  const data = twoOrganizations();
  data.events[0].extendedProps = structuredClone(stored);
  store = createSchemaDb(data);
  const { id } = store.tables.events[0];
  const { statusCode, body } = await callRoute(update, 'POST', { body: JSON.parse(JSON.stringify({ eventId: id, event })), orgContext: structuredClone(OWN_CONTEXT) });
  assert.equal(statusCode, 200, JSON.stringify(body));
  return store.tables.events.find((row) => row.id === id).extendedProps;
}

test('the window of a session sends its place alone: the notes stay', async () => {
  for (const location of ['', 'Room 1']) {
    assert.deepEqual(await after(NOTES, { title: 'Renamed', location }), { ...NOTES, location });
    assert.deepEqual(await after({ ...NOTES, location: 'Before' }, { title: 'Renamed', location, deliveryMode: 'in_person' }), { ...NOTES, location });
  }
  assert.deepEqual(await after(null, { location: 'Room 1' }), { location: 'Room 1' });
});

test('notes that are typed are saved, and the place stays', async () => {
  const stored = { ...NOTES, location: 'Room 1' };
  assert.deepEqual(await after(stored, { extendedProps: { ...stored, notes: 'New' } }), { ...stored, notes: 'New' });
  assert.deepEqual(await after(stored, { extendedProps: { ...stored, notes: '' } }), { ...stored, notes: '' });
  assert.deepEqual(await after(null, { extendedProps: { notes: 'The first' } }), { notes: 'The first' });
});

test('a change of something else leaves all of it', async () => {
  for (const stored of [{ ...NOTES, location: 'Room 1' }, {}, null]) {
    for (const event of [{ color: '#111111' }, { start: '2027-01-06T10:00:00.000Z', end: '2027-01-06T11:00:00.000Z' }, { title: 'Renamed', extendedProps: {} }, { title: 'Renamed', extendedProps: null }]) {
      assert.deepEqual(await after(stored, event), stored, JSON.stringify(event));
    }
    // Dragged: the session as it is stored comes along
    assert.deepEqual(await after(stored, { title: 'Renamed', extendedProps: stored }), stored);
  }
});

test('a session that becomes remote has no place any more, and keeps its notes', async () => {
  for (const event of [{ deliveryMode: 'remote' }, { deliveryMode: 'remote', location: '' }, { deliveryMode: 'remote', extendedProps: { ...NOTES, location: 'Room 1' } }]) {
    assert.deepEqual(await after({ ...NOTES, location: 'Room 1' }, event), NOTES, JSON.stringify(event));
  }
  // Also when the place was all there was
  for (const event of [{ deliveryMode: 'remote' }, { deliveryMode: 'remote', location: '' }]) assert.deepEqual(await after({ location: 'Room 1' }, event), {});
});
