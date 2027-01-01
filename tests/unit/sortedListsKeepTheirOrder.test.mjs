// Run with: node --test tests/unit/sortedListsKeepTheirOrder.test.mjs
// The project page's sorted lists (store/entities): sessions by start time, people by name, groups by name.
// Items that sort the same keep one order, by id, whatever order they arrive or change in: the order they had
// before the move to Redux Toolkit 2, which otherwise keeps ties in the order they arrived. Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = require('../helpers/appModules.cjs');

const ids = (list) => list.map(({ id }) => id);

test('sessions at the same time show by id, however they arrive', async () => {
  const slice = await load('store/entities/eventsSlice.js');
  const reduce = slice.default;
  const at = (id, start) => ({ id, title: `Made-up session ${id}`, start });
  const nine = '2027-01-04T09:00:00Z';
  const ten = '2027-01-04T10:00:00Z';
  const shown = (state) => ids(slice.selectAllEvents({ events: state }));

  let state = reduce(undefined, slice.eventsReceived([at(31, nine), at(12, ten), at(7, nine), at(20, nine)]));
  assert.deepEqual(shown(state), [7, 20, 31, 12]);
  state = reduce(state, slice.eventsManyAdded([at(3, nine), at(15, ten)]));
  assert.deepEqual(shown(state), [3, 7, 20, 31, 12, 15]);
  state = reduce(state, slice.eventUpdated({ id: 12, changes: { start: nine } }));
  assert.deepEqual(shown(state), [3, 7, 12, 20, 31, 15], 'moved to nine: takes its place by id');
  state = reduce(state, slice.eventsUpserted([at(31, nine), at(1, ten)]));
  assert.deepEqual(shown(state), [3, 7, 12, 20, 31, 1, 15]);
  // The same answer in another order shows the same list
  const again = reduce(undefined, slice.eventsReceived([at(20, nine), at(7, nine), at(12, ten), at(31, nine)]));
  assert.deepEqual(shown(again), [7, 20, 31, 12]);
});

test('people and groups with the same name show by id', async () => {
  const people = await load('store/entities/participantsSlice.js');
  const groups = await load('store/entities/groupsSlice.js');
  const person = (id, lastName, firstName = 'Made-up') => ({ id, participant: { lastName, firstName } });
  let state = people.default(undefined, people.participantsReceived([person(40, 'Example'), person(9, 'Sample'), person(18, 'Example'), person(2, 'Example')]));
  assert.deepEqual(ids(people.selectAllParticipants({ participants: state })), [2, 18, 40, 9]);
  state = people.default(state, people.participantUpdated({ id: 9, changes: { participant: { lastName: 'Example', firstName: 'Made-up' } } }));
  assert.deepEqual(ids(people.selectAllParticipants({ participants: state })), [2, 9, 18, 40]);

  const group = (id, groupName) => ({ id, groupName });
  let list = groups.default(undefined, groups.groupsReceived([group(8, 'Made-up group'), group(5, 'Made-up group'), group(6, 'Another made-up group')]));
  assert.deepEqual(ids(groups.selectAllGroups({ groups: list })), [6, 5, 8]);
  list = groups.default(list, groups.groupsManyAdded([group(1, 'Made-up group')]));
  assert.deepEqual(ids(groups.selectAllGroups({ groups: list })), [6, 1, 5, 8]);
});

test('an item not yet saved (no number yet) comes after the saved ones it ties with', async () => {
  const { tiedById } = await load('store/entities/tiedById.js');
  assert.ok(tiedById({ id: 4 }, { id: 'made-up-unsaved' }) < 0);
  assert.ok(tiedById({ id: 'made-up-unsaved' }, { id: 4 }) > 0);
  assert.equal(tiedById({ id: 'made-up-a' }, { id: 'made-up-b' }), 0);
  assert.ok(tiedById({ id: 2 }, { id: 10 }) < 0);
});
