// Run with: node --test tests/unit/participantRoutes.test.mjs
// Calls the participant route handlers themselves, with an in-memory database
// and a request from organisation A (sub-organisations 1, 2) or B (3).
// Each method is called for an own record and for another organisation's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { model, callRoute, transaction } from '../helpers/stubDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

const A = { subOrganizationIds: [1, 2], userId: 'user_a', organizationId: 'org-a', isAdmin: false, permissions: [] };
const B = { subOrganizationIds: [3], userId: 'user_b', organizationId: 'org-b', isAdmin: false, permissions: [] };

function buildDb() {
  const roleA = { id: 61, title: 'Lead', sub_organizationId: 1 };
  const roleB = { id: 63, title: 'Guest', sub_organizationId: 3 };
  // Same organisation as A, but another sub-organisation than participant pa-1's
  const roleA2 = { id: 62, title: 'Coach', sub_organizationId: 2 };
  // Own sub-organisation, switched off
  const roleOld = { id: 64, title: 'Former', sub_organizationId: 1, isActive: false };
  const toolA = { id: 81, participantId: 'pa-1', tool: 'LMS', username: 'ua', accessCode: 'code-a', isActive: true, organizationToolId: null, participant: { sub_organization: 1 } };
  const toolB = { id: 82, participantId: 'pb-1', tool: 'LMS', username: 'ub', accessCode: 'code-b', isActive: true, organizationToolId: null, participant: { sub_organization: 3 } };
  const pa = { id: 'pa-1', sub_organization: 1, roleId: 61, firstName: 'Own', lastName: 'One', email: 'own@example.test', participantStatus: 'active', role: roleA, toolAccesses: [toolA] };
  const pb = {
    id: 'pb-1', sub_organization: 3, firstName: 'Other', lastName: 'One', email: 'other@example.test', profileImg: 'b.png', participantStatus: 'active',
    role: roleB, toolAccesses: [toolB], training_recipient: { id: 9, name: 'Recipient B' },
    notes: 'private note', profilePrefs: { x: 1 }, credentials: 'secret', externalId: 'ext-b', userId: 'user_b',
  };
  const projectA = { id: 10, sub_organizationId: 1 };
  const projectB = { id: 20, sub_organizationId: 3 };
  const db = {
    participants: model([pa, pb]),
    sub_organization_participant_role: model([roleA, roleA2, roleB, roleOld]),
    toolAccesses: model([toolA, toolB]),
    organization_tools: model([{ id: 71, sub_organizationId: 2 }, { id: 72, sub_organizationId: 3 }]),
    projects: model([projectA, projectB]),
    events: model([
      { id: 91, projectId: 10, project: projectA },
      { id: 92, projectId: 20, project: projectB },
    ]),
    group_participants: model([501, 503].map((participantId, index) => ({ id: index + 1, groupId: 71, group: { project: projectA }, participantId }))),
    event_attendees: model([
      { id: 1, eventsId: 91, event: { project: projectA }, enrolleeId: 501, attendance_status: 'scheduled', enrollee: { id: 501, projectId: 10, project: projectA, status: 'active', participant: pa } },
      // Enrolled in project 10 from organisation B
      { id: 2, eventsId: 91, event: { project: projectA }, enrolleeId: 502, attendance_status: 'scheduled', enrollee: { id: 502, projectId: 10, project: projectA, status: 'active', participant: pb } },
      // Planted: an enrolment of another project attached to event 91
      { id: 3, eventsId: 91, event: { project: projectA }, enrolleeId: 503, attendance_status: 'scheduled', enrollee: { id: 503, projectId: 20, project: projectB, status: 'active', participant: pb } },
    ]),
    project_participants: model([
      { id: 501, projectId: 10, status: 'active', note: 'n-a', participant: pa, project: projectA },
      { id: 502, projectId: 10, status: 'active', note: 'n-b', participant: pb, project: projectA },
      { id: 601, projectId: 20, status: 'active', note: 'n-c', participant: pb, project: projectB },
    ]),
  };
  db.$transaction = transaction(db);
  return db;
}

let db = buildDb();
// The app's shared client reads globalThis.prisma; the routes get this stand-in
globalThis.prisma = new Proxy({}, { get: (_, name) => db[name] });

const load = (path) => import(new URL(`../../src/pages/api/${path}`, import.meta.url).href).then((m) => m.default);
const routes = {
  update: await load('participants/updateParticipant.js'),
  remove: await load('participants/delete.js'),
  status: await load('participants/get-status.js'),
  list: await load('projects/fetchParticipants.js'),
  details: await load('projects/fetchParticipantsDetails.js'),
  getNote: await load('participants/get-note.js'),
  updateNote: await load('participants/update-note.js'),
  removeMany: await load('projects/db-delete-many-project_participant.js'),
  bulkRole: await load('participants/bulk-assign-role.js'),
  eventTools: await load('participants/fetch-event-participants-with-tools.js'),
  toolAccess: await load('participants/[participantId]/tool-access.js'),
  oneToolAccess: await load('participants/[participantId]/tool-access/[toolAccessId].js'),
};

test.beforeEach(() => {
  db = buildDb();
});

// ---------- participants ----------

test('updateParticipant (POST and PUT): own participant updated, another organisation\'s refused', async () => {
  for (const method of ['POST', 'PUT']) {
    db = buildDb();
    const own = await callRoute(routes.update, method, { orgContext: A, body: { participantId: 'pa-1', updates: { firstName: 'New' } } });
    assert.equal(own.statusCode, 200, method);
    assert.equal(db.participants.rows[0].firstName, 'New');
    assert.equal(db.participants.rows[0].updatedby, 'user_a', 'updatedby from the session');

    const foreign = await callRoute(routes.update, method, { orgContext: A, body: { participantId: 'pb-1', updates: { firstName: 'X' } } });
    assert.equal(foreign.statusCode, 404, method);
    assert.equal(db.participants.rows[1].firstName, 'Other', 'nothing changed');
  }
});

test('updateParticipant: a role must be the organisation\'s own; ids are strict', async () => {
  const foreignRole = await callRoute(routes.update, 'POST', { orgContext: A, body: { participantId: 'pa-1', updates: { role: { id: 63 } } } });
  assert.equal(foreignRole.statusCode, 404);
  const otherSubRole = await callRoute(routes.update, 'POST', { orgContext: A, body: { participantId: 'pa-1', updates: { role: { id: 62 } } } });
  assert.equal(otherSubRole.statusCode, 404, "a role of another sub-organisation than the participant's");
  const ownRole = await callRoute(routes.update, 'POST', { orgContext: A, body: { participantId: 'pa-1', updates: { role: { id: '61' } } } });
  assert.equal(ownRole.statusCode, 200);
  assert.equal((await callRoute(routes.update, 'POST', { orgContext: A, body: { participantId: 'pa-1', updates: { role: { id: '6x' } } } })).statusCode, 400);
  assert.equal((await callRoute(routes.update, 'POST', { orgContext: A, body: { participantId: '../pb-1', updates: {} } })).statusCode, 400);
});

test('delete (DELETE): own participant soft-deleted, another organisation\'s refused', async () => {
  const foreign = await callRoute(routes.remove, 'DELETE', { orgContext: A, query: { participantId: 'pb-1' } });
  assert.equal(foreign.statusCode, 404);
  assert.equal(db.participants.rows[1].deletedAt, undefined);
  const own = await callRoute(routes.remove, 'DELETE', { orgContext: A, query: { participantId: 'pa-1' } });
  assert.equal(own.statusCode, 200);
  assert.ok(db.participants.rows[0].deletedAt instanceof Date);
});

test('get-status (GET): own status returned, another organisation\'s refused', async () => {
  const own = await callRoute(routes.status, 'GET', { orgContext: A, query: { participantId: 'pa-1' } });
  assert.deepEqual([own.statusCode, own.body], [200, { participantStatus: 'active' }]);
  assert.equal((await callRoute(routes.status, 'GET', { orgContext: A, query: { participantId: 'pb-1' } })).statusCode, 404);
  assert.equal((await callRoute(routes.status, 'GET', { orgContext: B, query: { participantId: 'pa-1' } })).statusCode, 404);
});

test('project participant lists (POST): another organisation\'s participant gets only the basic fields', async () => {
  for (const route of [routes.list, routes.details]) {
    const own = await callRoute(route, 'POST', { orgContext: A, body: { projectId: 10 } });
    assert.equal(own.statusCode, 200);
    const byId = Object.fromEntries(own.body.map((e) => [e.participant.id, e.participant]));
    assert.equal(byId['pa-1'].toolAccesses[0].accessCode, 'code-a');
    assert.deepEqual(byId['pb-1'], {
      id: 'pb-1', firstName: 'Other', lastName: 'One', email: 'other@example.test', profileImg: 'b.png', participantStatus: 'active',
      role: null, training_recipient: null, toolAccesses: [],
    });
    assert.equal((await callRoute(route, 'POST', { orgContext: B, body: { projectId: 10 } })).statusCode, 404);
  }
});

// ---------- enrolment notes and bulk removal ----------

test('get-note (GET) and update-note (POST): only enrolments of own projects; the answer is id and note', async () => {
  const own = await callRoute(routes.getNote, 'GET', { orgContext: A, query: { projectParticipantId: '501' } });
  assert.deepEqual([own.statusCode, own.body], [200, { note: 'n-a' }]);
  assert.equal((await callRoute(routes.getNote, 'GET', { orgContext: A, query: { projectParticipantId: '601' } })).statusCode, 404);
  assert.equal((await callRoute(routes.getNote, 'GET', { orgContext: A, query: { projectParticipantId: '5x' } })).statusCode, 400);

  const foreign = await callRoute(routes.updateNote, 'POST', { orgContext: A, body: { projectParticipantId: 601, note: 'x' } });
  assert.equal(foreign.statusCode, 404);
  assert.equal(db.project_participants.rows[2].note, 'n-c');
  const updated = await callRoute(routes.updateNote, 'POST', { orgContext: A, body: { projectParticipantId: 501, note: 'new' } });
  assert.equal(updated.statusCode, 200);
  assert.deepEqual(updated.body.data, { id: 501, note: 'new' });
  assert.equal((await callRoute(routes.updateNote, 'POST', { orgContext: A, body: { projectParticipantId: 501, note: 'x'.repeat(2001) } })).statusCode, 400);
  assert.equal((await callRoute(routes.updateNote, 'POST', { orgContext: A, body: { projectParticipantId: 501, note: { a: 1 } } })).statusCode, 400);
});

test('bulk removal (POST): all or nothing, only own enrolments, strict and capped ids', async () => {
  db.event_attendees.rows.push({ id: 9, eventsId: 92, enrolleeId: 601, attendance_status: 'scheduled', enrollee: { id: 601 } });
  db.event_attendees.rows.push({ id: 10, eventsId: 93, enrolleeId: 501, attendance_status: 'present', enrollee: { id: 501 } });
  const mixed = await callRoute(routes.removeMany, 'POST', { orgContext: A, body: { participantIds: [501, 601] } });
  assert.equal(mixed.statusCode, 404);
  assert.deepEqual(db.project_participants.rows.map((r) => r.status), ['active', 'active', 'active'], 'nothing changed');
  assert.equal(db.event_attendees.rows.length, 5, 'nobody off a session');

  assert.equal((await callRoute(routes.removeMany, 'POST', { orgContext: A, body: { participantIds: [501], projectId: 20 } })).statusCode, 404, 'not of the given project');
  assert.equal((await callRoute(routes.removeMany, 'POST', { orgContext: A, body: { participantIds: ['501 '] } })).statusCode, 400);
  assert.equal((await callRoute(routes.removeMany, 'POST', { orgContext: A, body: { participantIds: Array.from({ length: 501 }, (_, i) => i + 1) } })).statusCode, 400);
  assert.equal((await callRoute(routes.removeMany, 'POST', { orgContext: A, body: { participantIds: [] } })).statusCode, 400);

  const own = await callRoute(routes.removeMany, 'POST', { orgContext: A, body: { participantIds: ['501', 502], projectId: 10 } });
  assert.equal(own.statusCode, 200);
  assert.deepEqual(db.project_participants.rows.map((r) => r.status), ['removed', 'removed', 'active']);
  assert.deepEqual(db.event_attendees.rows.map((r) => r.enrolleeId).sort(), [501, 503, 601], 'what is recorded stays');
  assert.deepEqual(db.group_participants.rows.map((r) => r.participantId), [503]);
});

// ---------- participant tools (#93) ----------

test('event participants with tools (POST): own event only, own project only, logins only for own participants', async () => {
  const own = await callRoute(routes.eventTools, 'POST', { orgContext: A, body: { eventId: 91 } });
  assert.equal(own.statusCode, 200);
  assert.deepEqual(own.body.participants.map((p) => p.id).sort(), [1, 2], 'the planted attendee of another project is left out');
  const byId = Object.fromEntries(own.body.participants.map((p) => [p.participant.id, p.participant]));
  assert.equal(byId['pa-1'].toolAccesses[0].accessCode, 'code-a');
  assert.deepEqual(byId['pb-1'].toolAccesses, []);
  assert.equal(byId['pb-1'].role, null);

  assert.equal((await callRoute(routes.eventTools, 'POST', { orgContext: A, body: { eventId: 92 } })).statusCode, 404);
  assert.equal((await callRoute(routes.eventTools, 'POST', { orgContext: B, body: { eventId: 91 } })).statusCode, 404);
  assert.equal((await callRoute(routes.eventTools, 'POST', { orgContext: A, body: { eventId: '91 ' } })).statusCode, 400);
});

test('tool-access (GET): own participant\'s logins, another organisation\'s refused', async () => {
  const own = await callRoute(routes.toolAccess, 'GET', { orgContext: A, query: { participantId: 'pa-1' } });
  assert.equal(own.statusCode, 200);
  assert.deepEqual(own.body.map((t) => t.id), [81]);
  assert.equal((await callRoute(routes.toolAccess, 'GET', { orgContext: A, query: { participantId: 'pb-1' } })).statusCode, 404);
});

test('tool-access (POST): only for own participants, with own organisation tools', async () => {
  const body = { tool: 'LMS', username: 'new', accessCode: 'c' };
  const foreign = await callRoute(routes.toolAccess, 'POST', { orgContext: A, query: { participantId: 'pb-1' }, body });
  assert.equal(foreign.statusCode, 404);
  const foreignTool = await callRoute(routes.toolAccess, 'POST', { orgContext: A, query: { participantId: 'pa-1' }, body: { ...body, organizationToolId: 72 } });
  assert.equal(foreignTool.statusCode, 404);
  assert.equal(db.toolAccesses.rows.length, 2, 'nothing created');
  const own = await callRoute(routes.toolAccess, 'POST', { orgContext: A, query: { participantId: 'pa-1' }, body: { ...body, organizationToolId: 71 } });
  assert.equal(own.statusCode, 201);
  assert.equal(own.body.toolAccess.createdBy, 'user_a');
});

test('tool-access/[id] (PUT, DELETE): the login must be the own participant\'s', async () => {
  const body = { tool: 'LMS', username: 'ua2', accessCode: 'c2' };
  for (const method of ['PUT', 'DELETE']) {
    db = buildDb();
    assert.equal((await callRoute(routes.oneToolAccess, method, { orgContext: A, query: { participantId: 'pb-1', toolAccessId: '82' }, body })).statusCode, 404, method);
    assert.equal((await callRoute(routes.oneToolAccess, method, { orgContext: A, query: { participantId: 'pa-1', toolAccessId: '82' }, body })).statusCode, 404, method);
    assert.equal(db.toolAccesses.rows[1].username, 'ub', 'the other login untouched');
    assert.equal(db.toolAccesses.rows[1].isActive, true);
    const own = await callRoute(routes.oneToolAccess, method, { orgContext: A, query: { participantId: 'pa-1', toolAccessId: '81' }, body });
    assert.equal(own.statusCode, 200, method);
  }
  db = buildDb();
  const foreignTool = await callRoute(routes.oneToolAccess, 'PUT', { orgContext: A, query: { participantId: 'pa-1', toolAccessId: '81' }, body: { ...body, organizationToolId: 72 } });
  assert.equal(foreignTool.statusCode, 404);
});

// ---------- the shared helper ----------

test('scopedFindUnique: participants checked by their own field; missing owner refused; select honoured', async () => {
  const { scopedFindUnique } = await import('../../src/lib/prisma/scopedQueries.js');
  assert.equal(await scopedFindUnique(A, 'participants', { where: { id: 'pb-1' } }), null);
  assert.equal((await scopedFindUnique(A, 'participants', { where: { id: 'pa-1' } })).id, 'pa-1');
  // A select without the owner field still gets checked, and returns only what was asked
  assert.deepEqual(await scopedFindUnique(A, 'participants', { where: { id: 'pa-1' }, select: { id: true } }), { id: 'pa-1' });
  assert.equal(await scopedFindUnique(A, 'participants', { where: { id: 'pb-1' }, select: { id: true } }), null);
  assert.equal((await scopedFindUnique(A, 'projects', { where: { id: 10 }, select: { id: true } })).id, 10);
  assert.equal(await scopedFindUnique(A, 'projects', { where: { id: 20 }, select: { id: true } }), null);
  // A record without its owner field is refused
  db.projects.rows.push({ id: 30 });
  assert.equal(await scopedFindUnique(A, 'projects', { where: { id: 30 } }), null);
});

test('tool logins: strings of limited length, links only http(s), nothing saved otherwise', async () => {
  const base = { tool: 'LMS', username: 'u2', accessCode: 'c2' };
  const bad = [
    { ...base, toolUrl: 'javascript:alert(1)' },
    { ...base, toolUrl: 'ftp://files.example.test' },
    { ...base, toolUrl: 'not a url' },
    { ...base, username: 'x'.repeat(256) },
    { ...base, accessCode: { nested: true } },
    { ...base, tool: ['LMS'] },
    { ...base, toolDescription: 'd'.repeat(1001) },
    { tool: 'LMS', username: 'u2' },
  ];
  for (const body of bad) {
    const post = await callRoute(routes.toolAccess, 'POST', { orgContext: A, query: { participantId: 'pa-1' }, body });
    assert.equal(post.statusCode, 400, JSON.stringify(body).slice(0, 60));
    const put = await callRoute(routes.oneToolAccess, 'PUT', { orgContext: A, query: { participantId: 'pa-1', toolAccessId: '81' }, body });
    assert.equal(put.statusCode, 400, JSON.stringify(body).slice(0, 60));
  }
  assert.equal(db.toolAccesses.rows.length, 2, 'nothing created');
  assert.equal(db.toolAccesses.rows[0].username, 'ua', 'nothing changed');

  const ok = await callRoute(routes.toolAccess, 'POST', { orgContext: A, query: { participantId: 'pa-1' }, body: { ...base, toolUrl: 'https://lms.example.test/login' } });
  assert.equal(ok.statusCode, 201);
  assert.equal(ok.body.toolAccess.toolUrl, 'https://lms.example.test/login');
  assert.equal(ok.body.toolAccess.toolType, 'lms');
});

test('updateParticipant: text fields only as strings of a sensible length', async () => {
  for (const updates of [{ firstName: 'x'.repeat(101) }, { email: { $ne: 1 } }, { notes: 'n'.repeat(5001) }, { externalId: 7 }]) {
    assert.equal((await callRoute(routes.update, 'POST', { orgContext: A, body: { participantId: 'pa-1', updates } })).statusCode, 400, JSON.stringify(updates).slice(0, 40));
  }
  assert.equal(db.participants.rows[0].firstName, 'Own', 'nothing changed');
  assert.equal((await callRoute(routes.update, 'POST', { orgContext: A, body: { participantId: 'pa-1', updates: { notes: '', externalId: '' } } })).statusCode, 200);
});

test('a login saved before the field rules can still be edited and switched off; only a changed invalid value is refused', async () => {
  Object.assign(db.toolAccesses.rows[0], { toolUrl: 'lms.example.test/login', toolDescription: 'd'.repeat(1500) });
  const saved = db.toolAccesses.rows[0];
  const same = { tool: saved.tool, username: saved.username, accessCode: saved.accessCode, toolUrl: saved.toolUrl, toolDescription: saved.toolDescription };

  const off = await callRoute(routes.oneToolAccess, 'PUT', { orgContext: A, query: { participantId: 'pa-1', toolAccessId: '81' }, body: { ...same, isActive: false } });
  assert.equal(off.statusCode, 200, 'switched off with its old values');
  assert.equal(db.toolAccesses.rows[0].isActive, false);

  const listed = await callRoute(routes.toolAccess, 'GET', { orgContext: A, query: { participantId: 'pa-1' } });
  assert.equal(listed.statusCode, 200);

  const changed = await callRoute(routes.oneToolAccess, 'PUT', { orgContext: A, query: { participantId: 'pa-1', toolAccessId: '81' }, body: { ...same, toolUrl: 'other.example.test' } });
  assert.equal(changed.statusCode, 400, 'a changed link must be http(s)');

  const removed = await callRoute(routes.oneToolAccess, 'DELETE', { orgContext: A, query: { participantId: 'pa-1', toolAccessId: '81' } });
  assert.equal(removed.statusCode, 200);
});

// ---------- review follow-ups ----------

// A step that fails when it runs (lazily, like a Prisma operation)
const failing = () => ({ then: (onDone, onError) => Promise.reject(new Error('stopped')).then(onDone, onError) });

test('updateParticipant: a text equal to the saved one is accepted, so a person saved with long notes can still be edited', async () => {
  const longNotes = 'n'.repeat(6000);
  Object.assign(db.participants.rows[0], { notes: longNotes, tag: 't'.repeat(150) });
  // The edit screen sends every field, unchanged ones included
  const all = { firstName: 'Renamed', lastName: 'One', email: 'own@example.test', notes: longNotes, tag: 't'.repeat(150), participantStatus: 'active' };
  const edited = await callRoute(routes.update, 'POST', { orgContext: A, body: { participantId: 'pa-1', updates: all } });
  assert.equal(edited.statusCode, 200);
  assert.equal(db.participants.rows[0].firstName, 'Renamed');

  // A changed text is still held to the limit
  const changed = await callRoute(routes.update, 'POST', { orgContext: A, body: { participantId: 'pa-1', updates: { ...all, notes: longNotes + '!' } } });
  assert.equal(changed.statusCode, 400);
  assert.equal(db.participants.rows[0].notes, longNotes, 'nothing changed');
});

test('updateParticipant: an inactive role is refused unless it is the one already set', async () => {
  const inactive = await callRoute(routes.update, 'POST', { orgContext: A, body: { participantId: 'pa-1', updates: { role: { id: 64 } } } });
  assert.equal(inactive.statusCode, 400);
  assert.equal(db.participants.rows[0].roleId, 61, 'nothing changed');

  db.participants.rows[0].roleId = 64;
  const unchanged = await callRoute(routes.update, 'POST', { orgContext: A, body: { participantId: 'pa-1', updates: { firstName: 'Kept', role: { id: 64 } } } });
  assert.equal(unchanged.statusCode, 200);
});

test('bulk-assign-role (POST): own participants, a role of each one\'s own sub-organisation, all or nothing', async () => {
  // A second own participant, in another sub-organisation of the same organisation
  db.participants.rows.push({ id: 'pa-2', sub_organization: 2, roleId: null, firstName: 'Own', lastName: 'Two' });
  const roleOf = (id) => db.participants.rows.find((p) => p.id === id).roleId;
  const before = () => db.participants.rows.map((p) => p.roleId ?? null);
  const untouched = before();

  const call = (body) => callRoute(routes.bulkRole, 'POST', { orgContext: A, body });

  // Another organisation's participant in the list: nothing changes
  assert.equal((await call({ participantIds: ['pa-1', 'pb-1'], roleId: 61 })).statusCode, 404);
  // Another organisation's role
  assert.equal((await call({ participantIds: ['pa-1'], roleId: 63 })).statusCode, 404);
  // A role of sub-organisation 1 for a participant of sub-organisation 2
  assert.equal((await call({ participantIds: ['pa-1', 'pa-2'], roleId: 61 })).statusCode, 404);
  // Inactive role, not already set
  assert.equal((await call({ participantIds: ['pa-1'], roleId: 64 })).statusCode, 400);
  // Strict input
  for (const body of [{ participantIds: [], roleId: 61 }, { participantIds: ['../pa-1'], roleId: 61 }, { participantIds: ['pa-1'], roleId: '6x' }, { participantIds: ['pa-1'] },
    { participantIds: Array.from({ length: 501 }, (_, i) => `p${i}`), roleId: 61 }]) {
    assert.equal((await call(body)).statusCode, 400, JSON.stringify(body).slice(0, 40));
  }
  assert.deepEqual(before(), untouched, 'nothing changed');

  db.participants.rows[0].roleId = null;
  const own = await call({ participantIds: ['pa-1', 'pa-1'], roleId: '61' });
  assert.equal(own.statusCode, 200);
  assert.equal(own.body.updatedCount, 1, 'repeats counted once');
  assert.equal(roleOf('pa-1'), 61);
  assert.equal(roleOf('pa-2'), null, 'nobody else');
  assert.equal(db.participants.rows[0].updatedby, 'user_a');

  // Inactive role already set on the participant: accepted
  db.participants.rows[0].roleId = 64;
  assert.equal((await call({ participantIds: ['pa-1'], roleId: 64 })).statusCode, 200);

  // null removes the role, across sub-organisations
  const cleared = await call({ participantIds: ['pa-1', 'pa-2'], roleId: null });
  assert.equal(cleared.statusCode, 200);
  assert.deepEqual([roleOf('pa-1'), roleOf('pa-2')], [null, null]);
});

test('bulk-assign-role: somebody of another organisation gets the same words as somebody who doesn\'t exist', async () => {
  for (const roleId of [61, null]) {
    const [foreign, unknown, both] = await Promise.all([['pb-1'], ['nobody'], ['pa-1', 'pb-1']].map(async (participantIds) => {
      const { statusCode, body } = await callRoute(routes.bulkRole, 'POST', { orgContext: A, body: { participantIds, roleId } });
      return [statusCode, body];
    }));
    assert.equal(foreign[0], 404);
    assert.match(JSON.stringify(foreign[1]), /Participants not found or not accessible/);
    assert.deepEqual(foreign, unknown);
    assert.deepEqual(both, unknown);
  }
});

test('bulk-assign-role: if somebody is deleted at that moment, no participant changes', async () => {
  db.participants.rows.push({ id: 'pa-3', sub_organization: 1, roleId: null, firstName: 'Own', lastName: 'Three' });
  const begin = db.$transaction;
  db.$transaction = (work) => {
    db.participants.rows.find((p) => p.id === 'pa-3').deletedAt = new Date();
    return begin(work);
  };
  const gone = await callRoute(routes.bulkRole, 'POST', { orgContext: A, body: { participantIds: ['pa-1', 'pa-3'], roleId: null } });
  assert.equal(gone.statusCode, 404);
  assert.equal(db.participants.rows[0].roleId, 61, 'pa-1 kept its role as it was');
});

test('bulk-assign-role: the answer has the people in the order they were named', async () => {
  db.participants.rows.push({ id: 'pa-0', sub_organization: 1, roleId: null, firstName: 'Own', lastName: 'Zero' });
  for (const participantIds of [['pa-1', 'pa-0'], ['pa-0', 'pa-1']]) {
    const { body } = await callRoute(routes.bulkRole, 'POST', { orgContext: A, body: { participantIds, roleId: 61 } });
    assert.deepEqual(body.participants.map(({ id }) => id), participantIds);
  }
});

test('bulk removal: if one step fails, nothing changes', async () => {
  db.event_attendees.deleteMany = () => failing();
  await assert.rejects(callRoute(routes.removeMany, 'POST', { orgContext: A, body: { participantIds: [501, 502], projectId: 10 } }), /stopped/);
  assert.deepEqual(db.project_participants.rows.map((r) => r.status), ['active', 'active', 'active'], 'no enrolment marked removed');
  assert.equal(db.event_attendees.rows.length, 3, 'nobody off a session');
  assert.equal(db.group_participants.rows.length, 2, 'nobody out of a group');
});

test('bulk-assign-role: the role is checked once per sub-organisation', async () => {
  db.participants.rows.push(
    { id: 'pa-4', sub_organization: 1, roleId: 61, firstName: 'Own', lastName: 'Four' },
    { id: 'pa-5', sub_organization: 1, roleId: null, firstName: 'Own', lastName: 'Five' },
  );
  let lookups = 0;
  const findRole = db.sub_organization_participant_role.findFirst;
  db.sub_organization_participant_role.findFirst = (args) => { lookups += 1; return findRole(args); };
  const res = await callRoute(routes.bulkRole, 'POST', { orgContext: A, body: { participantIds: ['pa-1', 'pa-4', 'pa-5'], roleId: 61 } });
  assert.equal(res.statusCode, 200);
  assert.equal(lookups, 1, 'three participants of one sub-organisation: one lookup');

  // Inactive role: accepted only when every participant of the sub-organisation already has it
  db.participants.rows.find((p) => p.id === 'pa-1').roleId = 64;
  db.participants.rows.find((p) => p.id === 'pa-4').roleId = 64;
  assert.equal((await callRoute(routes.bulkRole, 'POST', { orgContext: A, body: { participantIds: ['pa-1', 'pa-4'], roleId: 64 } })).statusCode, 200);
  assert.equal((await callRoute(routes.bulkRole, 'POST', { orgContext: A, body: { participantIds: ['pa-1', 'pa-5'], roleId: 64 } })).statusCode, 400);
});
