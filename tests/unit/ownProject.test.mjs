// Run with: node --test tests/unit/ownProject.test.mjs
// Two organizations in an in-memory stand-in for the database: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_EVENTS_PER_REQUEST,
  countEventsLeftOut,
  eventIdsFrom,
  findInviteRecipient,
  findOwnEvent,
  findOwnProject,
  findProjectEvents,
  ownSubOrganizationIds,
  toRecordId
} from '../../src/lib/projects/ownProject.js';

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
      { projectId: 10, status: 'active', participant: { id: 'p-1', email: 'Ana@Example.test', firstName: 'Ana', lastName: 'Diaz' } },
      { projectId: 10, status: 'removed', participant: { id: 'p-2', email: 'gone@example.test', firstName: 'Gone', lastName: 'Away' } },
      { projectId: 90, status: 'active', participant: { id: 'p-9', email: 'bo@example.test', firstName: 'Bo', lastName: 'Other' } }
    ],
    eventInstructors: [
      { eventId: 100, instructor: { email: 'lead@example.test', firstName: 'Lee', lastName: 'Lead', sub_organizationId: 1 } },
      { eventId: 900, instructor: { email: 'other-lead@example.test', firstName: 'Oth', lastName: 'Er', sub_organizationId: 9 } }
    ],
    projectInstructors: [
      { projectId: 10, instructor: { email: 'coach@example.test', firstName: '', lastName: '', sub_organizationId: 2 } }
    ]
  };

  // "_" is any sign, unless a "\" comes first
  const sameEmail = (stored, filter) => filter.mode === 'insensitive' && new RegExp(`^${filter.equals.replace(/\./g, '\\.').replace(/\\_|_/g, (sign) => (sign === '_' ? '.' : '_'))}$`, 'i').test(stored);
  const calls = [];

  const db = {
    projects: {
      findFirst: async ({ where }) => {
        calls.push(['projects.findFirst', where]);
        return data.projects.find(p => p.id === where.id && where.sub_organizationId.in.includes(p.sub_organizationId)) || null;
      }
    },
    events: {
      findFirst: async ({ where }) => {
        calls.push(['events.findFirst', where]);
        return data.events.find(e => {
          const project = data.projects.find(p => p.id === e.projectId);
          return e.id === where.id &&
            where.project.sub_organizationId.in.includes(project.sub_organizationId) &&
            (where.projectId === undefined || e.projectId === where.projectId);
        }) || null;
      },
      findMany: async ({ where, orderBy }) => {
        calls.push(['events.findMany', where]);
        assert.deepEqual(orderBy, { start: 'asc' });
        return data.events
          .filter(e => where.id.in.includes(e.id) && e.projectId === where.projectId)
          .sort((a, b) => a.start - b.start);
      }
    },
    project_participants: {
      findMany: async ({ where }) =>
        data.participants.filter(row =>
          row.projectId === where.projectId && row.status !== where.status.not && sameEmail(row.participant.email, where.participant.email)
        )
    },
    event_instructors: {
      findMany: async ({ where }) =>
        data.eventInstructors.filter(row => row.eventId === where.eventId && sameEmail(row.instructor.email, where.instructor.email) && where.instructor.sub_organizationId.in.includes(row.instructor.sub_organizationId))
    },
    project_instructors: {
      findMany: async ({ where }) =>
        data.projectInstructors.filter(row => row.projectId === where.projectId && sameEmail(row.instructor.email, where.instructor.email) && where.instructor.sub_organizationId.in.includes(row.instructor.sub_organizationId))
    }
  };

  return { db, calls, data };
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
  const { db, calls } = setup();
  assert.equal(await findOwnProject({ db, orgContext: { subOrganizationIds: [] }, projectId: 10 }), null);
  assert.equal(await findOwnProject({ db, orgContext: ORG_A, projectId: '10 OR 1=1' }), null);
  assert.equal(await findOwnEvent({ db, orgContext: {}, eventId: 100 }), null);
  assert.equal(await findOwnEvent({ db, orgContext: ORG_A, eventId: { id: 100 } }), null);
  assert.deepEqual(calls, []);
});

test('an event is found only inside the signed-in organization', async () => {
  const { db } = setup();
  assert.equal((await findOwnEvent({ db, orgContext: ORG_A, eventId: 100 })).title, 'A event');
  assert.equal(await findOwnEvent({ db, orgContext: ORG_A, eventId: 900 }), null);
  assert.equal(await findOwnEvent({ db, orgContext: ORG_B, eventId: 100 }), null);
});

test('when a project is named, the event must belong to it', async () => {
  const { db } = setup();
  assert.equal((await findOwnEvent({ db, orgContext: ORG_A, eventId: 100, projectId: 10 })).id, 100);
  assert.equal(await findOwnEvent({ db, orgContext: ORG_A, eventId: 100, projectId: 11 }), null);
  assert.equal(await findOwnEvent({ db, orgContext: ORG_A, eventId: 100, projectId: 'x' }), null);
  // Another organization's event with one's own project named is still not found
  assert.equal(await findOwnEvent({ db, orgContext: ORG_A, eventId: 900, projectId: 10 }), null);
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
  const people = (...emails) => emails.map((email, i) => ({ projectId: 10, status: 'active', participant: { id: `n-${i}`, email, firstName: 'N', lastName: '' } }));
  data.participants.push(...people('annxlee@example.test', 'ann_lee@example.test', 'Sam@example.test', 'sam@example.test'));
  assert.equal(await find('ann_lee@example.test'), 'ann_lee@example.test');
  assert.equal(await find('Ann_Lee@example.test'), 'ann_lee@example.test');
  assert.equal(await find('lea_@example.test'), null, 'not the instructor "lead@…"');
  assert.equal(await find('sam@example.test'), 'sam@example.test');
  assert.equal(await find('SAM@example.test'), null, 'two people have it, in other capitals: nobody is chosen');

  // The same for an instructor
  data.eventInstructors.unshift(...['le_d@example.test', 'Le_d@example.test'].map((email) => ({ eventId: 100, instructor: { email, firstName: 'X', lastName: '', sub_organizationId: 1 } })));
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
