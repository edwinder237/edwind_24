// Run with: node --test tests/unit/projectLinks.test.mjs
//
// Two organizations. Links that should not exist are planted between them:
// a person of the other organization as an attendee and as a group member,
// a group of the other organization on an own event, and an instructor of the
// other organization on an own event and an own project. The same with a person
// and a group of another project of one's own. None of them may come
// back from the lookups the invitation and schedule routes use.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
register('../helpers/routeLoader.mjs', import.meta.url);
let store;
useAsSharedClient(() => store);
const { createScopedDb } = await import('../../src/lib/api/scopedDb.js');
const { findInviteRecipient, findOwnEvent, findOwnProject, findProjectEvents, projectLinks } = await import('../../src/lib/projects/ownProject.js');

const ORG_A = { organizationId: 'org-a', subOrganizationIds: [1] };

function setup() {
  const data = {
    projects: [
      { id: 10, title: 'A project', sub_organizationId: 1 },
      { id: 11, title: 'A second project', sub_organizationId: 1 },
      { id: 90, title: 'B project', sub_organizationId: 9 }
    ],
    events: [
      { id: 100, title: 'A event', projectId: 10, start: new Date('2026-01-02T10:00:00Z') },
      { id: 900, title: 'B event', projectId: 90, start: new Date('2026-01-02T10:00:00Z') }
    ],
    participants: [
      { id: 'pa-1', email: 'ana@example.test', firstName: 'Ana', lastName: 'Own', sub_organization: 1 },
      { id: 'pa-2', email: 'gone@example.test', firstName: 'Gone', lastName: 'Away', sub_organization: 1 },
      { id: 'pa-3', email: 'next@example.test', firstName: 'Next', lastName: 'Door', sub_organization: 1 },
      { id: 'pb-1', email: 'bo@example.test', firstName: 'Bo', lastName: 'Other', sub_organization: 9 },
      // An older record: a person kept under the other organization, enrolled in A's project
      { id: 'pb-2', email: 'shared@example.test', firstName: 'Sha', lastName: 'Red', sub_organization: 9 }
    ],
    project_participants: [
      { id: 1, projectId: 10, participantId: 'pa-1', status: 'active' },
      { id: 2, projectId: 10, participantId: 'pa-2', status: 'removed' },
      { id: 3, projectId: 10, participantId: 'pb-2', status: 'active' },
      { id: 4, projectId: 11, participantId: 'pa-3', status: 'active' },
      { id: 9, projectId: 90, participantId: 'pb-1', status: 'active' }
    ],
    groups: [
      { id: 20, groupName: 'A group', projectId: 10 },
      { id: 21, groupName: 'A second group', projectId: 11 },
      { id: 29, groupName: 'B group', projectId: 90 }
    ],
    group_participants: [
      { id: 1, groupId: 20, participantId: 1 },
      { id: 2, groupId: 20, participantId: 2 },
      { id: 3, groupId: 20, participantId: 3 },
      { id: 4, groupId: 20, participantId: 9 }, // planted: B's person in A's group
      { id: 5, groupId: 20, participantId: 4 } // planted: a person of A's other project
    ],
    event_groups: [
      { id: 1, eventsId: 100, groupId: 20 },
      { id: 2, eventsId: 100, groupId: 29 }, // planted: B's group on A's event
      { id: 3, eventsId: 100, groupId: 21 } // planted: a group of A's other project
    ],
    event_attendees: [
      { id: 1, eventsId: 100, enrolleeId: 1 },
      { id: 2, eventsId: 100, enrolleeId: 2 },
      { id: 3, eventsId: 100, enrolleeId: 3 },
      { id: 4, eventsId: 100, enrolleeId: 9 }, // planted: B's person on A's event
      { id: 5, eventsId: 100, enrolleeId: 4 } // planted: a person of A's other project
    ],
    instructors: [
      { id: 50, email: 'lead@example.test', firstName: 'Lee', lastName: 'Lead', sub_organizationId: 1 },
      { id: 59, email: 'b-lead@example.test', firstName: 'Bee', lastName: 'Lead', sub_organizationId: 9 }
    ],
    event_instructors: [
      { id: 1, eventId: 100, instructorId: 59 }, // planted: B's instructor on A's event, listed first
      { id: 2, eventId: 100, instructorId: 50 }
    ],
    project_instructors: [
      { id: 1, projectId: 10, instructorId: 50 },
      { id: 2, projectId: 10, instructorId: 59 } // planted: B's instructor on A's project
    ]
  };
  store = createSchemaDb(data);
  return { db: createScopedDb(ORG_A) };
}

const names = list => list.map(item => item.email).sort();

test('the stand-in really returns the planted links when nothing filters them', async () => {
  setup();
  const event = await store.db.events.findFirst({
    where: { id: 100 },
    include: { event_attendees: { include: { enrollee: { include: { participant: true } } } }, event_groups: { include: { groups: true } } }
  });
  assert.ok(names(event.event_attendees.map(a => a.enrollee.participant)).includes('bo@example.test'));
  assert.deepEqual(event.event_groups.map(link => link.groups.groupName), ['A group', 'B group', 'A second group']);
});

test('an event gives only attendees enrolled in its project and not removed', async () => {
  const { db } = setup();
  const event = await findOwnEvent({
    db,
    eventId: 100,
    include: projectId => ({ event_attendees: projectLinks({ projectId, orgContext: ORG_A }).eventAttendees })
  });
  assert.deepEqual(names(event.event_attendees.map(a => a.enrollee.participant)), ['ana@example.test', 'shared@example.test']);
});

test('an older enrolment of a person kept under another organization still works', async () => {
  const { db } = setup();
  const links = projectLinks({ projectId: 10, orgContext: ORG_A });
  const [event] = await findProjectEvents({ db, projectId: 10, eventIds: [100], include: { event_attendees: links.eventAttendees } });
  assert.ok(names(event.event_attendees.map(a => a.enrollee.participant)).includes('shared@example.test'));
});

test('a schedule gets only who was added to an event by themselves, and only their names', async () => {
  const { db } = setup();
  for (const attendee of store.tables.event_attendees) attendee.attendanceType = attendee.id === 1 ? 'group' : 'individual';
  store.tables.project_participants.push({ id: 5, projectId: 10, participantId: 'pa-3', status: 'active' });
  store.tables.event_attendees.unshift({ id: 6, eventsId: 100, enrolleeId: 5, attendanceType: 'individual' }); // added last, stored first
  const links = projectLinks({ projectId: 10, orgContext: ORG_A });
  const [event] = await findProjectEvents({ db, projectId: 10, eventIds: [100], include: { event_attendees: links.namesOfIndividuals } });
  const named = (firstName, lastName, email) => ({ attendanceType: 'individual', enrollee: { participant: { firstName, lastName, email } } });
  assert.deepEqual(event.event_attendees, [named('Sha', 'Red', 'shared@example.test'), named('Next', 'Door', 'next@example.test')], 'in the order they were added');
});

test('an event gives only groups of its project and instructors of the signed-in organization', async () => {
  const { db } = setup();
  const links = projectLinks({ projectId: 10, orgContext: ORG_A });
  const [event] = await findProjectEvents({
    db,
    projectId: 10,
    eventIds: [100],
    include: { event_groups: links.eventGroups, event_instructors: links.eventInstructors }
  });
  assert.deepEqual(event.event_groups.map(link => link.groups.groupName), ['A group']);
  assert.deepEqual(names(event.event_instructors.map(link => link.instructor)), ['lead@example.test']);
});

test('a group gives only members enrolled in the project and not removed', async () => {
  const { db } = setup();
  const links = projectLinks({ projectId: 10, orgContext: ORG_A });
  const project = await findOwnProject({
    db,
    projectId: 10,
    include: { groups: { include: { participants: links.groupMembers } }, project_instructors: links.projectInstructors }
  });
  const members = project.groups.flatMap(group => group.participants.map(member => member.participant.participant));
  assert.deepEqual(names(members), ['ana@example.test', 'shared@example.test']);
  assert.deepEqual(names(project.project_instructors.map(link => link.instructor)), ['lead@example.test']);
});

test('a planted instructor is not a recipient of an invitation', async () => {
  const { db } = setup();
  const find = email => findInviteRecipient({ db, orgContext: ORG_A, projectId: 10, eventId: 100, email });
  assert.equal(await find('b-lead@example.test'), null);
  assert.equal((await find('lead@example.test')).type, 'instructor');
  assert.equal(await find('bo@example.test'), null);
  assert.equal(await find('gone@example.test'), null);
  assert.equal((await find('shared@example.test')).type, 'participant');
  assert.equal(await findInviteRecipient({ db, orgContext: {}, projectId: 10, eventId: 100, email: 'lead@example.test' }), null);
});

test('the filters are the same for every route', () => {
  const links = projectLinks({ projectId: 10, orgContext: { subOrganizationIds: [1, 2] } });
  const enrolledHere = { projectId: 10, status: { not: 'removed' } };
  assert.deepEqual(links.eventAttendees.where, { enrollee: enrolledHere });
  assert.deepEqual(links.namesOfIndividuals.where, { enrollee: enrolledHere, attendanceType: 'individual' });
  assert.deepEqual(links.groupMembers.where, { participant: enrolledHere });
  assert.deepEqual(links.eventGroups.where, { groups: { projectId: 10 } });
  assert.deepEqual(links.eventInstructors.where, { instructor: { sub_organizationId: { in: [1, 2] } } });
  assert.deepEqual(links.projectInstructors.where, links.eventInstructors.where);
  // Without a trusted context no instructor matches
  const none = projectLinks({ projectId: 10, orgContext: { subOrganizationIds: [1, 'x'] } });
  assert.deepEqual(none.eventInstructors.where, { instructor: { sub_organizationId: { in: [] } } });
});
