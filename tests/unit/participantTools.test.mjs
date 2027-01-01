// Run with: node --test tests/unit/participantTools.test.mjs
// Participant tools are looked up through the caller's organisation.
// Organisation A has sub-organisations 1 and 2; organisation B has 3.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  readParticipantId,
  readNumericId,
  requireParticipant,
  readOwnOrganizationToolId,
  requireToolAccess,
  requireEvent,
  eventAttendeesWhere,
  shapeEventParticipants,
} from '../../src/lib/participants/toolAccessScope.js';

const A = [1, 2];
const B = [3];

const rows = {
  participants: [
    { id: 'pa-1', sub_organization: 1 },
    { id: 'pb-1', sub_organization: 3 },
  ],
  organization_tools: [
    { id: 71, sub_organizationId: 2 },
    { id: 72, sub_organizationId: 3 },
  ],
  toolAccesses: [
    { id: 81, participantId: 'pa-1' },
    { id: 82, participantId: 'pb-1' },
  ],
  events: [
    { id: 91, projectId: 10, project: { sub_organizationId: 1 } },
    { id: 92, projectId: 20, project: { sub_organizationId: 3 } },
  ],
};

// A stand-in that applies exactly the where clauses the module uses
const db = {
  participants: { findFirst: async ({ where }) => rows.participants.find((p) => p.id === where.id && where.sub_organization.in.includes(p.sub_organization)) || null },
  organization_tools: { findFirst: async ({ where }) => rows.organization_tools.find((t) => t.id === where.id && where.sub_organizationId.in.includes(t.sub_organizationId)) || null },
  toolAccesses: { findFirst: async ({ where }) => rows.toolAccesses.find((t) => t.id === where.id && t.participantId === where.participantId) || null },
  events: { findFirst: async ({ where }) => rows.events.find((e) => e.id === where.id && where.project.sub_organizationId.in.includes(e.project.sub_organizationId)) || null },
};

test('ids are read strictly', () => {
  assert.equal(readParticipantId('3f2b1c9e-1111-4222-8333-944455556666'), '3f2b1c9e-1111-4222-8333-944455556666');
  for (const bad of ['', 'a b', 'x;y', '../x', 'a'.repeat(65), 12, null, undefined, ['pa-1']]) {
    assert.throws(() => readParticipantId(bad), /Invalid participant/, String(bad));
  }
  assert.equal(readNumericId('91', 'event'), 91);
  for (const bad of ['91 ', '9.1', 'x', 0, -1, null, undefined]) {
    assert.throws(() => readNumericId(bad, 'event'), /Invalid event/, String(bad));
  }
});

test("a participant is found only in its own organisation", async () => {
  await requireParticipant(db, A, 'pa-1');
  await requireParticipant(db, B, 'pb-1');
  await assert.rejects(requireParticipant(db, A, 'pb-1'), /Participant not found/);
  await assert.rejects(requireParticipant(db, B, 'pa-1'), /Participant not found/);
  await assert.rejects(requireParticipant(db, [], 'pa-1'), /Participant not found/);
});

test("an organisation tool must be the organisation's own", async () => {
  assert.equal(await readOwnOrganizationToolId(db, A, undefined), undefined);
  assert.equal(await readOwnOrganizationToolId(db, A, null), null);
  assert.equal(await readOwnOrganizationToolId(db, A, ''), null);
  assert.equal(await readOwnOrganizationToolId(db, A, '71'), 71);
  await assert.rejects(readOwnOrganizationToolId(db, A, 72), /Organisation tool not found/);
  await assert.rejects(readOwnOrganizationToolId(db, B, 71), /Organisation tool not found/);
  await assert.rejects(readOwnOrganizationToolId(db, A, 'x'), /Invalid organisation tool/);
});

test("a tool login must be that participant's", async () => {
  await requireToolAccess(db, 'pa-1', 81);
  await assert.rejects(requireToolAccess(db, 'pa-1', 82), /Tool access not found/);
  await assert.rejects(requireToolAccess(db, 'pb-1', 81), /Tool access not found/);
});

test("an event is found only in a project of the caller's organisation", async () => {
  assert.deepEqual(await requireEvent(db, A, 91), { id: 91, projectId: 10, project: { sub_organizationId: 1 } });
  await assert.rejects(requireEvent(db, A, 92), /Event not found/);
  await assert.rejects(requireEvent(db, B, 91), /Event not found/);
});

test("attendees come only from the event's own project", () => {
  const where = eventAttendeesWhere(91, 10);
  assert.deepEqual(where, { eventsId: 91, enrollee: { projectId: 10, status: { not: 'removed' } } });
  // An attendee planted from another project's enrolment is not matched
  const attendees = [
    { id: 1, eventsId: 91, enrollee: { projectId: 10, status: 'active' } },
    { id: 2, eventsId: 91, enrollee: { projectId: 20, status: 'active' } },
    { id: 3, eventsId: 91, enrollee: { projectId: 10, status: 'removed' } },
  ];
  const matched = attendees.filter(
    (a) => a.eventsId === where.eventsId && a.enrollee.projectId === where.enrollee.projectId && a.enrollee.status !== where.enrollee.status.not
  );
  assert.deepEqual(matched.map((a) => a.id), [1]);
});

test('a participant from another organisation stays in the list without tool logins or role', () => {
  const attendees = [
    {
      id: 1, enrolleeId: 11, attendance_status: 'scheduled',
      enrollee: { participant: { id: 'pa-1', sub_organization: 1, firstName: 'Own', lastName: 'Person', email: 'own@example.test', role: { title: 'Lead', sub_organizationId: 2 }, toolAccesses: [{ id: 81, username: 'u', accessCode: 'c' }] } },
    },
    {
      id: 2, enrolleeId: 12, attendance_status: 'scheduled',
      enrollee: { participant: { id: 'pb-1', sub_organization: 3, firstName: 'Other', lastName: 'Person', email: 'other@example.test', role: { title: 'Guest' }, toolAccesses: [{ id: 82, username: 'v', accessCode: 'd' }] } },
    },
    { id: 3, enrolleeId: 13, enrollee: { participant: null } },
  ];
  const shaped = shapeEventParticipants(attendees, A);
  assert.equal(shaped.length, 2);
  assert.deepEqual(shaped[0].participant.toolAccesses, [{ id: 81, username: 'u', accessCode: 'c' }]);
  assert.deepEqual(shaped[0].participant.role, { title: 'Lead' });
  assert.equal(shaped[1].participant.email, 'other@example.test');
  assert.deepEqual(shaped[1].participant.toolAccesses, []);
  assert.equal(shaped[1].participant.role, null);
  assert.ok(!('sub_organization' in shaped[0].participant), 'no internal fields are added');
  attendees[0].enrollee.participant.role.sub_organizationId = 3;
  assert.equal(shapeEventParticipants(attendees, A)[0].participant.role, null, 'an older link to a role of another organisation');
});

test('the three routes look records up through the organisation and answer without error details', async () => {
  const read = (p) => readFile(new URL(`../../src/pages/api/participants/${p}`, import.meta.url), 'utf8');
  const event = await read('fetch-event-participants-with-tools.js');
  assert.match(event, /const event = await requireEvent\(req\.db, subOrganizationIds, req\.body\.eventId\);/);
  assert.match(event, /where: eventAttendeesWhere\(event\.id, event\.projectId\)/);
  assert.match(event, /shapeEventParticipants\(eventAttendees, subOrganizationIds\)/);

  const list = await read('[participantId]/tool-access.js');
  const one = await read('[participantId]/tool-access/[toolAccessId].js');
  for (const [name, src] of [['tool-access', list], ['tool-access/[id]', one]]) {
    assert.match(src, /await requireParticipant\(prisma, req\.orgContext\.subOrganizationIds, participantId\);/, name);
    assert.doesNotMatch(src, /error\.message|parseInt\(|createdBy: 'user'|updatedBy: 'user'/, name);
    assert.doesNotMatch(src, /prisma\.participants\.findUnique/, name);
  }
  assert.match(list, /readOwnOrganizationToolId\(prisma, req\.orgContext\.subOrganizationIds, req\.body\.organizationToolId\)/);
  assert.match(one, /readOwnOrganizationToolId\(prisma, req\.orgContext\.subOrganizationIds, req\.body\.organizationToolId\)/);
  assert.match(one, /requireToolAccess\(prisma, participantId, toolAccessId\)/);
});
