// Run with: node --test tests/unit/calendarEventLinks.test.mjs
// An event's course, support activity and room must belong to the caller's
// organisation, and a full sync follows the project list's role rule.
// Two organisations: A (sub-organisations 1, 2) and B (3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import {
  readEventLinks,
  verifyEventLinks,
  withoutHiddenLinks,
  ownEventLinks,
  toId,
  readInstructorId,
  verifyInstructor,
  readGroupIds,
  verifyGroups,
  groupMembersToAddWhere,
} from '../../src/lib/calendar/eventLinks.js';
import { buildFullSyncWhere } from '../../src/lib/calendar/syncScope.js';

register('../helpers/routeLoader.mjs', import.meta.url);
const store = createSchemaDb({
  courses: [{ id: 1, title: 'A', sub_organizationId: 1 }, { id: 2, title: 'B', sub_organizationId: 3 }],
  curriculums: [{ id: 50, title: 'A', sub_organizationId: 2 }, { id: 60, title: 'B', sub_organizationId: 3 }],
  supportActivities: [{ id: 5, title: 'A', curriculumId: 50 }, { id: 6, title: 'B', curriculumId: 60 }],
  training_recipients: [{ id: 80, name: 'A', sub_organizationId: 1 }, { id: 90, name: 'B', sub_organizationId: 3 }],
  rooms: [{ id: 8, name: 'A', trainingRecipientId: 80 }, { id: 9, name: 'B', trainingRecipientId: 90 }],
  instructors: [{ id: 31, sub_organizationId: 1 }, { id: 32, sub_organizationId: 3 }],
  // Project 10 is organisation A's, project 20 organisation B's
  projects: [{ id: 10, title: 'A', sub_organizationId: 1 }, { id: 11, title: 'A second', sub_organizationId: 1 }, { id: 20, title: 'B', sub_organizationId: 3 }],
  groups: [{ id: 41, projectId: 10 }, { id: 42, projectId: 10 }, { id: 43, projectId: 20 }, { id: 44, projectId: 11 }],
});
useAsSharedClient(() => store);
const { createScopedDb } = await import('../../src/lib/api/scopedDb.js');
const A = createScopedDb({ subOrganizationIds: [1, 2] });
const B = createScopedDb({ subOrganizationIds: [3] });

test("an organisation may link its own course, activity and room", async () => {
  await verifyEventLinks(A, readEventLinks({ courseId: '1', supportActivityId: 5, roomId: 8 }));
  await verifyEventLinks(B, readEventLinks({ courseId: 2, supportActivityId: '6', roomId: 9 }));
});

test("linking the other organisation's course, activity or room is refused", async () => {
  for (const input of [{ courseId: 2 }, { supportActivityId: 6 }, { roomId: 9 }]) {
    await assert.rejects(verifyEventLinks(A, readEventLinks(input)), /not found/, JSON.stringify(input));
  }
  for (const input of [{ courseId: 1 }, { supportActivityId: 5 }, { roomId: 8 }]) {
    await assert.rejects(verifyEventLinks(B, readEventLinks(input)), /not found/, JSON.stringify(input));
  }
  await assert.rejects(verifyEventLinks(A, readEventLinks({ courseId: 999 })), /not found/);
});

test('unlinking and leaving out need no check; bad ids are refused', async () => {
  assert.deepEqual(readEventLinks({}), {});
  assert.deepEqual(readEventLinks({ courseId: null, roomId: '' }), { courseId: null, roomId: null });
  await verifyEventLinks(A, readEventLinks({ courseId: null, roomId: '' }));
  for (const bad of ['abc', '1.5', -1, 0, '2; x', ' 3', '3 ', '1e3', '0x10', 1.5, true, [4], { id: 4 }]) {
    assert.throws(() => readEventLinks({ roomId: bad }), /Invalid room/);
  }
});

test('of an older session, a link to another organisation is not copied, and stays when it comes back empty', async () => {
  const older = { courseId: 2, supportActivityId: 5, roomId: 9, eventType: 'course', deliveryMode: 'in_person' };
  assert.deepEqual(await ownEventLinks(A, older), { supportActivityId: 5 });
  const emptied = { courseId: null, supportActivityId: null, roomId: null };
  assert.deepEqual(await withoutHiddenLinks(A, emptied, older), { supportActivityId: null }, 'what was shown is emptied, what was hidden stays');
  assert.deepEqual(await withoutHiddenLinks(A, emptied, older, { eventType: 'other', deliveryMode: 'remote' }), emptied, 'another kind of session, and a remote one, empty them on purpose');
});

test('the create and update event routes check links before saving', async () => {
  for (const name of ['db-create-event', 'db-update-event']) {
    const route = await readFile(new URL(`../../src/pages/api/calendar/${name}.js`, import.meta.url), 'utf8');
    const checkAt = route.indexOf('await verifyEventLinks(req.db, links);');
    const saveAt = Math.max(route.indexOf('req.db.events.create('), route.indexOf('tx.events.update('));
    assert.ok(checkAt !== -1 && saveAt > checkAt, `${name} checks links before saving`);
    assert.doesNotMatch(route, /newEvent\.(courseId|roomId|supportActivityId)|event\.(courseId|roomId|supportActivityId)/, `${name} uses only checked ids`);
  }
});

// ---------- the full sync follows the project list's role rule ----------

const projects = {
  10: { sub_organizationId: 1, CreatedBy: 'u-alice', projectStatus: 'scheduled' },
  11: { sub_organizationId: 1, CreatedBy: 'u-bob', projectStatus: 'scheduled' },
};
const events = [{ id: 1, projectId: 10 }, { id: 2, projectId: 11 }];
const pick = (where) =>
  events
    .filter((e) => {
      const p = projects[e.projectId];
      if (where.projectId !== undefined && where.projectId !== e.projectId) return false;
      if (!where.project.sub_organizationId.in.includes(p.sub_organizationId)) return false;
      if (where.project.CreatedBy !== undefined && where.project.CreatedBy !== p.CreatedBy) return false;
      return !where.project.projectStatus.notIn.includes(p.projectStatus);
    })
    .map((e) => e.id);

test('a member limited to own projects syncs only the projects they created', () => {
  const base = { subOrganizationIds: [1], futureOnly: false };
  assert.deepEqual(pick(buildFullSyncWhere({ ...base, viewAllProjects: false, createdBy: 'u-alice' })), [1]);
  assert.deepEqual(pick(buildFullSyncWhere({ ...base, viewAllProjects: false, createdBy: 'u-bob' })), [2]);
  assert.deepEqual(pick(buildFullSyncWhere({ ...base, viewAllProjects: false, createdBy: 'u-alice', projectId: 11 })), []);
  assert.deepEqual(pick(buildFullSyncWhere({ ...base, viewAllProjects: true, createdBy: 'u-alice' })), [1, 2]);
});

test('without a known role or user, the sync is limited or refused (fails closed)', () => {
  const base = { subOrganizationIds: [1] };
  for (const viewAllProjects of [undefined, 'true', 1, null]) {
    assert.throws(() => buildFullSyncWhere({ ...base, viewAllProjects }), /own projects/);
    assert.equal(buildFullSyncWhere({ ...base, viewAllProjects, createdBy: 'u-alice' }).project.CreatedBy, 'u-alice');
  }
});

test('the sync route decides the role the same way as the project list', async () => {
  const route = await readFile(new URL('../../src/pages/api/calendar-integrations/sync.js', import.meta.url), 'utf8');
  assert.match(route, /const viewAllProjects = req\.orgContext\.isAdmin === true \|\| canViewAll\(permissions, 'projects'\);/);
  assert.match(route, /syncAllProjectEvents\(user\.id, projectId, \{ futureOnly, subOrganizationIds, viewAllProjects \}\)/);
  const service = await readFile(new URL('../../src/lib/calendar/calendarSyncService.js', import.meta.url), 'utf8');
  assert.match(service, /createdBy: userId,/);
});

// ---------- instructors and groups ----------

test('ids are whole numbers or digit strings only', () => {
  assert.equal(toId(7), 7);
  assert.equal(toId('7'), 7);
  for (const bad of [0, -1, 1.5, '', ' 7', '7 ', '07a', '1e2', '0x7', NaN, Infinity, null, undefined, true, [7], {}]) {
    assert.equal(toId(bad), null, String(bad));
  }
});

test("an event's instructor must be the organisation's own", async () => {
  assert.equal(readInstructorId({}), undefined);
  assert.equal(readInstructorId({ instructor: null }), null);
  assert.equal(readInstructorId({ instructor: {} }), null);
  assert.equal(readInstructorId({ instructor: { id: '31' } }), 31);
  assert.throws(() => readInstructorId({ instructor: { id: 'x' } }), /Invalid instructor/);

  await verifyInstructor(A, 31);
  await verifyInstructor(A, null); // removing needs no check
  await assert.rejects(verifyInstructor(A, 32), /Instructor not found/);
  await assert.rejects(verifyInstructor(B, 31), /Instructor not found/);
});

test("an event's groups must be its own project's", async () => {
  assert.equal(readGroupIds(undefined), undefined);
  assert.deepEqual(readGroupIds([]), []);
  assert.deepEqual(readGroupIds(['41', 42, 41]), [41, 42]);
  for (const bad of ['41', [41, 'x'], [41, null], { 0: 41 }]) {
    assert.throws(() => readGroupIds(bad), /Invalid groups/, JSON.stringify(bad));
  }

  await verifyGroups(A, 10, [41, 42]);
  await verifyGroups(A, 10, []);
  // Another organisation's group, or a group of another project, is refused
  await assert.rejects(verifyGroups(A, 10, [43]), /Group not found/);
  await assert.rejects(verifyGroups(A, 10, [41, 43]), /Group not found/);
  await assert.rejects(verifyGroups(A, 10, [44]), /Group not found/);
  await assert.rejects(verifyGroups(A, 20, [41]), /Group not found/);
  await assert.rejects(verifyGroups(A, 10, [999]), /Group not found/);
});

test('the update route checks instructor and groups before the transaction, and uses only checked ids', async () => {
  const route = await readFile(new URL('../../src/pages/api/calendar/db-update-event.js', import.meta.url), 'utf8');
  const instructorAt = route.indexOf('await verifyInstructor(req.db, instructorId);');
  const groupsAt = route.indexOf('await verifyGroups(req.db, existingEvent.projectId, newGroupIds);');
  const txAt = route.indexOf('req.db.$transaction(');
  assert.ok(instructorAt !== -1 && instructorAt < txAt, 'instructor checked before saving');
  assert.ok(groupsAt !== -1 && groupsAt < txAt, 'groups checked before saving');
  assert.doesNotMatch(route, /event\.selectedGroups\.map|event\.instructor\?\.id|parseInt\(event\.instructor/);
});

test('the create route takes no groups, instructors or participants', async () => {
  const route = await readFile(new URL('../../src/pages/api/calendar/db-create-event.js', import.meta.url), 'utf8');
  assert.doesNotMatch(route, /selectedGroups|instructor|participant|enrollee|event_groups|event_attendees/i);
});

// ---------- group members: added by project ----------

// Group 41 belongs to project 10 but also holds an enrolment of project 20
// (as an older route could add); enrolments: 501 in project 10, 502 in project 20.
const enrolments = { 501: { projectId: 10 }, 502: { projectId: 20 } };
const memberships = [
  { groupId: 41, participantId: 501 },
  { groupId: 41, participantId: 502 },
  { groupId: 42, participantId: 501 },
];
// Applies the group_participants where clauses the route uses
const members = (where) =>
  memberships
    .filter((m) => m.groupId === where.groupId)
    .filter((m) => where.participant === undefined || enrolments[m.participantId].projectId === where.participant.projectId)
    .filter(() => Object.keys(where).every((k) => ['groupId', 'participant'].includes(k)))
    .map((m) => m.participantId);

test("adding a group brings in only enrolments of the event's own project", () => {
  assert.deepEqual(members(groupMembersToAddWhere(41, 10)), [501]);
  assert.deepEqual(members(groupMembersToAddWhere(41, 20)), [502]);
});

test('the update route uses these filters, a strict event id, and never changes the project', async () => {
  const route = await readFile(new URL('../../src/pages/api/calendar/db-update-event.js', import.meta.url), 'utf8');
  assert.match(route, /where: groupMembersToAddWhere\(groupId, existingEvent\.projectId\)/);
  assert.match(route, /takeOffWithoutGroup\(tx, \{ eventIds: \[eventId\], enrolleeIds: await membersOfGroups\(tx, groupsToRemove\) \}\)/);
  assert.doesNotMatch(route, /event_attendees\.delete/, 'nobody goes off a session by another rule');
  assert.doesNotMatch(route, /where: \{ groupId(: groupId)? \}/, 'no unfiltered member query left');
  assert.match(route, /eventId: id\('The event\\'s number'\)/);
  assert.doesNotMatch(route, /parseInt\(/);

  // The client sends event.projectId: updateData must never carry it
  const start = route.indexOf('const updateData = {');
  const end = route.indexOf('};', start);
  assert.ok(start !== -1 && end > start);
  const updateData = route.slice(start, end);
  assert.doesNotMatch(updateData, /projectId|project:|\.\.\.event\b/);
});
