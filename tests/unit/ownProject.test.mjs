// Run with: node --test tests/unit/ownProject.test.mjs
// Two organizations in an in-memory stand-in for the database: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createSchemaDb, failingAt, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
let store;
useAsSharedClient(() => store);
const { createScopedDb } = await import('../../src/lib/api/scopedDb.js');
const {
  MAX_EVENTS_PER_REQUEST,
  countEventsLeftOut,
  eventIdsFrom,
  findInviteRecipient,
  findOwnEvent,
  findOwnProject,
  findProjectEvents,
  ownSubOrganizationIds,
  toRecordId
} = await import('../../src/lib/projects/ownProject.js');

// Organization A: sub-organizations 1 and 2. Organization B: sub-organization 9.
const ORG_A = { organizationId: 'org-a', subOrganizationIds: [1, 2] };
const ORG_B = { organizationId: 'org-b', subOrganizationIds: [9] };

function setup() {
  const data = {
    projects: [
      { id: 10, title: 'A project', sub_organizationId: 1 },
      { id: 11, title: 'A second project', sub_organizationId: 2 },
      { id: 90, title: 'B project', sub_organizationId: 9 }
    ],
    events: [
      { id: 100, title: 'A event', projectId: 10, start: new Date('2026-01-02T10:00:00Z') },
      { id: 101, title: 'A earlier event', projectId: 10, start: new Date('2026-01-01T10:00:00Z') },
      { id: 110, title: 'A second project event', projectId: 11, start: new Date('2026-01-03T10:00:00Z') },
      { id: 900, title: 'B event', projectId: 90, start: new Date('2026-01-01T10:00:00Z') }
    ],
    participants: [
      { id: 'p-1', email: 'Ana@Example.test', firstName: 'Ana', lastName: 'Diaz', sub_organization: 1 },
      { id: 'p-2', email: 'gone@example.test', firstName: 'Gone', lastName: 'Away', sub_organization: 1 },
      { id: 'p-9', email: 'bo@example.test', firstName: 'Bo', lastName: 'Other', sub_organization: 9 }
    ],
    project_participants: [
      { id: 1, projectId: 10, status: 'active', participantId: 'p-1' },
      { id: 2, projectId: 10, status: 'removed', participantId: 'p-2' },
      { id: 9, projectId: 90, status: 'active', participantId: 'p-9' }
    ],
    instructors: [
      { id: 51, email: 'lead@example.test', firstName: 'Lee', lastName: 'Lead', sub_organizationId: 1 },
      { id: 52, email: 'coach@example.test', firstName: '', lastName: '', sub_organizationId: 2 },
      { id: 59, email: 'other-lead@example.test', firstName: 'Oth', lastName: 'Er', sub_organizationId: 9 }
    ],
    event_instructors: [{ id: 1, eventId: 100, instructorId: 51 }, { id: 2, eventId: 900, instructorId: 59 }],
    project_instructors: [{ id: 1, projectId: 10, instructorId: 52 }]
  };
  const counted = { calls: 0 };
  const real = createSchemaDb(data);
  store = { db: failingAt(real.db, 0, null, counted) };
  return { db: createScopedDb(ORG_A), dbOfB: createScopedDb(ORG_B), data: real.tables, counted };
}

test('an id from a request must be a positive whole number', () => {
  assert.equal(toRecordId(12), 12);
  assert.equal(toRecordId('12'), 12);
  for (const bad of [0, -1, 1.5, NaN, Infinity, '', ' 12 ', '012', '1e3', '12abc', '0x10', '-3', null, undefined, {}, [12], true, '1'.repeat(20)]) {
    assert.equal(toRecordId(bad), null, `${JSON.stringify(bad)} must be refused`);
  }
});

test('the sub-organizations come from the verified context', () => {
  assert.deepEqual(ownSubOrganizationIds(ORG_A), [1, 2]);
  // A list with anything odd in it is not trusted at all, as in the route guards
  assert.deepEqual(ownSubOrganizationIds({ subOrganizationIds: [1, '2', null, -1] }), []);
  assert.deepEqual(ownSubOrganizationIds({}), []);
  assert.deepEqual(ownSubOrganizationIds(undefined), []);
});

test('a project of the signed-in organization is found', async () => {
  const { db } = setup();
  assert.equal((await findOwnProject({ db, orgContext: ORG_A, projectId: 10 })).title, 'A project');
  assert.equal((await findOwnProject({ db, orgContext: ORG_A, projectId: '11' })).title, 'A second project');
});

test('a project of another organization is not found', async () => {
  const { db } = setup();
  assert.equal(await findOwnProject({ db, orgContext: ORG_A, projectId: 90 }), null);
  assert.equal(await findOwnProject({ db, orgContext: ORG_B, projectId: 10 }), null);
});

test('without sub-organizations or with a bad id, the database is not even asked', async () => {
  const { db, counted } = setup();
  assert.equal(await findOwnProject({ db, orgContext: { subOrganizationIds: [] }, projectId: 10 }), null);
  assert.equal(await findOwnProject({ db, orgContext: ORG_A, projectId: '10 OR 1=1' }), null);
  assert.equal(await findOwnEvent({ db, eventId: { id: 100 } }), null);
  assert.equal(counted.calls, 0);
});

test('an event is found only inside the signed-in organization', async () => {
  const { db, dbOfB } = setup();
  assert.equal((await findOwnEvent({ db, eventId: 100 })).title, 'A event');
  assert.equal(await findOwnEvent({ db, eventId: 900 }), null);
  assert.equal(await findOwnEvent({ db: dbOfB, eventId: 100 }), null);
});

test('when a project is named, the event must belong to it', async () => {
  const { db } = setup();
  assert.equal((await findOwnEvent({ db, eventId: 100, projectId: 10 })).id, 100);
  assert.equal(await findOwnEvent({ db, eventId: 100, projectId: 11 }), null);
  assert.equal(await findOwnEvent({ db, eventId: 100, projectId: 'x' }), null);
  // Another organization's event with one's own project named is still not found
  assert.equal(await findOwnEvent({ db, eventId: 900, projectId: 10 }), null);
});

test('event ids are read from ids or from objects, and entries without a usable id are left out', () => {
  assert.deepEqual(eventIdsFrom([100, '101', { id: 100 }, { id: '110', title: '<script>' }]), [100, 101, 110]);
  assert.equal(eventIdsFrom([]), null);
  assert.equal(eventIdsFrom(null), null);
  assert.equal(eventIdsFrom('100'), null);
  assert.deepEqual(eventIdsFrom([100, { title: 'no id' }, 'abc', null, { id: 'temp-1' }, 101]), [100, 101]);
  assert.equal(eventIdsFrom(['abc', { id: 'temp-1' }]), null, 'nothing usable is refused');
  assert.equal(eventIdsFrom(Array.from({ length: MAX_EVENTS_PER_REQUEST + 1 }, (_, i) => i + 1)), null);
});

test('events left out are counted: without a usable id or not found, repeats not counted', () => {
  const found = [{ id: 100 }, { id: 101 }];
  assert.equal(countEventsLeftOut([100, '101', { id: 100 }], found), 0);
  assert.equal(countEventsLeftOut([100, 101, { title: 'no id' }, null, { id: 'temp-1' }], found), 3);
  assert.equal(countEventsLeftOut([100, 101, 999, 999], found), 1, 'an id that was not found, once');
  assert.equal(countEventsLeftOut([100, 101, 999, 'abc'], found), 2);
  assert.equal(countEventsLeftOut(undefined, []), 0);
});

test('only the named events of that one project are read, in date order', async () => {
  const { db } = setup();
  const events = await findProjectEvents({ db, projectId: 10, eventIds: [100, 101, 110, 900] });
  assert.deepEqual(events.map(e => e.id), [101, 100]);
  assert.deepEqual(await findProjectEvents({ db, projectId: 10, eventIds: [] }), []);
});

test('an enrolled participant is found by address, and the stored details are used', async () => {
  const { db } = setup();
  const recipient = await findInviteRecipient({ db, orgContext: ORG_A, projectId: 10, eventId: 100, email: ' ana@example.TEST ' });
  assert.deepEqual(recipient, { email: 'Ana@Example.test', firstName: 'Ana', lastName: 'Diaz', type: 'participant', participantId: 'p-1' });
});

test('an instructor of the event or of the project is found', async () => {
  const { db } = setup();
  assert.deepEqual(await findInviteRecipient({ db, orgContext: ORG_A, projectId: 10, eventId: 100, email: 'lead@example.test' }), {
    email: 'lead@example.test', firstName: 'Lee', lastName: 'Lead', type: 'instructor'
  });
  assert.deepEqual(await findInviteRecipient({ db, orgContext: ORG_A, projectId: 10, eventId: 101, email: 'coach@example.test' }), {
    email: 'coach@example.test', firstName: 'Instructor', lastName: '', type: 'instructor'
  });
});

test('an address with a "_" is that address, and of two that differ in capitals only the exact one', async () => {
  const { db, data } = setup();
  const find = async (email) => (await findInviteRecipient({ db, orgContext: ORG_A, projectId: 10, eventId: 100, email }))?.email ?? null;
  for (const [i, email] of ['annxlee@example.test', 'ann_lee@example.test', 'Sam@example.test', 'sam@example.test'].entries()) {
    data.participants.push({ id: `n-${i}`, email, firstName: 'N', lastName: '', sub_organization: 1 });
    data.project_participants.push({ id: 20 + i, projectId: 10, status: 'active', participantId: `n-${i}` });
  }
  assert.equal(await find('ann_lee@example.test'), 'ann_lee@example.test');
  assert.equal(await find('Ann_Lee@example.test'), 'ann_lee@example.test');
  assert.equal(await find('lea_@example.test'), null, 'not the instructor "lead@…"');
  assert.equal(await find('sam@example.test'), 'sam@example.test');
  assert.equal(await find('SAM@example.test'), null, 'two people have it, in other capitals: nobody is chosen');

  // The same for an instructor
  for (const [i, email] of ['le_d@example.test', 'Le_d@example.test'].entries()) {
    data.instructors.push({ id: 60 + i, email, firstName: 'X', lastName: '', sub_organizationId: 1 });
    data.event_instructors.unshift({ id: 60 + i, eventId: 100, instructorId: 60 + i });
  }
  assert.equal(await find('le_d@example.test'), 'le_d@example.test');
  assert.equal(await find('LE_D@example.test'), null);
  assert.equal(await find('lead@example.test'), 'lead@example.test');
});

test('an address that is not in the project records is not a recipient', async () => {
  const { db } = setup();
  for (const email of ['stranger@example.test', 'gone@example.test', 'bo@example.test', 'other-lead@example.test', '', null, 5, { email: 'ana@example.test' }]) {
    assert.equal(await findInviteRecipient({ db, orgContext: ORG_A, projectId: 10, eventId: 100, email }), null, `${JSON.stringify(email)} must not be a recipient`);
  }
});
