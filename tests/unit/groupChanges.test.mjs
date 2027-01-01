// Run with: node --test tests/unit/groupChanges.test.mjs
// Somebody leaves a group halfway through a project, by each road there is. What is recorded of them at the sessions
// that were held stays, in the training record and in the report too; off go the sessions that they were only
// planned for with that group. attendanceKept.test.mjs has the other side: a group that leaves a session.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, stepsOfTransactions, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.WORKOS_API_KEY = 'sk_test_placeholder';
globalThis.fetch = async () => Response.json({ object: 'user', id: 'user_a', email: 'a@example.test' });

const [RED, BLUE, GREEN] = [1, 2, 3];
const [ANN, BEN, CAS, DEE] = [501, 502, 503, 505];
// Three sessions were held, the others are planned. Blue shares one with Red, Green has its own, and the last one has none
const SESSIONS = { 1: [RED], 2: [RED], 3: [RED], 4: [RED], 5: [RED, BLUE], 6: [GREEN], 7: [RED], 8: [] };
const day = (id, hour) => new Date(Date.UTC(2027, 0, 4 + id, hour));
const PLACES = [
  // Ann came with Red, was added on her own to the seventh, and is on the eighth by a group that isn't on it any more
  [1, ANN, 'present'], [2, ANN, 'late'], [3, ANN, 'absent'], [4, ANN], [5, ANN], [7, ANN, 'scheduled', 'individual'], [8, ANN],
  // Ben is in Red and Blue, Cas in Red, Dee in none any more
  [1, BEN, 'present'], [4, BEN], [5, BEN], [1, CAS, 'not_needed'], [4, CAS], [7, CAS], [4, DEE]
];
const orgContext = { subOrganizationIds: [1], userId: 'user_a', organizationId: 'org-a', permissions: [] };

let store;
useAsSharedClient(() => store);
const reset = () => {
  store = createSchemaDb({
    organizations: [{ id: 'org-a', title: 'Own' }],
    sub_organizations: [{ id: 1, title: 'Team', organizationId: 'org-a' }],
    projects: [{ id: 10, title: 'Project', sub_organizationId: 1 }, { id: 11, title: 'Other project', sub_organizationId: 1 }, { id: 90, title: 'Of another', sub_organizationId: 9 }],
    courses: [{ id: 40, title: 'Course', sub_organizationId: 1 }],
    events: Object.keys(SESSIONS).map(Number).map((id) => ({ id, title: `Session ${id}`, projectId: 10, courseId: 40, eventType: 'course', start: day(id, 14), end: day(id, 15) })),
    groups: [RED, BLUE, GREEN].map((id) => ({ id, groupName: `Group ${id}`, projectId: 10 })).concat([{ id: 4, groupName: 'Of the other project', projectId: 11 }]),
    participants: [ANN, BEN, CAS, DEE].map((id) => ({ id: `p-${id}`, firstName: 'P', lastName: `${id}`, email: `p${id}@example.test`, sub_organization: 1, profilePrefs: {}, credentials: {} })),
    project_participants: [ANN, BEN, CAS, DEE].map((id) => ({ id, projectId: 10, participantId: `p-${id}`, status: 'active' })),
    group_curriculums: [],
    group_participants: [[RED, ANN], [RED, BEN], [BLUE, BEN], [RED, CAS]].map(([groupId, participantId], i) => ({ id: i + 1, groupId, participantId })),
    event_groups: Object.entries(SESSIONS).flatMap(([eventsId, groups]) => groups.map((groupId) => ({ eventsId: Number(eventsId), groupId }))).map((row, i) => ({ id: i + 1, ...row })),
    event_attendees: PLACES.map(([eventsId, enrolleeId, attendance_status = 'scheduled', attendanceType = 'group'], i) => (
      { id: i + 1, eventsId, enrolleeId, attendance_status, attendanceType, createdBy: 'user_before', updatedby: 'user_before' }
    ))
  });
};
test.beforeEach(reset);

const load = async (path) => (await import(new URL(`../../src/pages/api/${path}.js`, import.meta.url).href)).default;
const routes = {};
for (const name of ['projects/remove-participant-from-group', 'projects/move-participant-between-groups', 'projects/add-participant-to-group', 'projects/remove-group', 'participants/bulk-assign-group', 'training-records/index', 'projects/training-report-data', 'projects/updateAttendanceStatus']) {
  routes[name.split('/').at(-1)] = await load(name);
}
const send = (name, body) => callRoute(routes[name], 'POST', { orgContext, body });
const done = async (name, body) => {
  const { statusCode, body: answer } = await send(name, body);
  assert.equal(statusCode, 200, JSON.stringify(answer));
  return answer;
};

/** Each session that the person is on, with what is recorded there */
const sessionsOf = (enrolleeId) => Object.fromEntries(store.tables.event_attendees.filter((one) => one.enrolleeId === enrolleeId).sort((a, b) => a.eventsId - b.eventsId).map((one) => [one.eventsId, one.attendance_status]));
const HELD = { 1: 'present', 2: 'late', 3: 'absent' };
const OTHERS = { 7: 'scheduled', 8: 'scheduled' };
const asBefore = (enrolleeId) => Object.fromEntries(PLACES.filter(([, id]) => id === enrolleeId).map(([eventsId, , status = 'scheduled']) => [eventsId, status]));
const groupsOf = (participantId) => store.tables.group_participants.filter((one) => one.participantId === participantId).map((one) => one.groupId).sort();

/** What the training record says of the person, and what the report counts */
async function shownOf(enrolleeId) {
  const record = await callRoute(routes.index, 'GET', { orgContext, query: { participants: `p-${enrolleeId}`, limit: '100' } });
  const report = await callRoute(routes['training-report-data'], 'GET', { orgContext, query: { projectId: '10' }, cookies: { workos_user_id: 'user_a' } });
  assert.deepEqual([record.statusCode, report.statusCode], [200, 200], JSON.stringify([record.body, report.body]).slice(0, 400));
  const { present, late, absent } = report.body.data.attendance.totals;
  return { record: record.body.data.map((one) => one.attendanceStatus).filter((status) => status !== 'scheduled').sort(), report: { present, late, absent } };
}
const SHOWN = { record: ['absent', 'late', 'present'], report: { present: 2, late: 1, absent: 1 } };

const ROADS = {
  'taken out of the group': [() => done('remove-participant-from-group', { groupId: RED, participantId: ANN, projectId: 10, cascadeToEvents: true }), { ...HELD, ...OTHERS }, []],
  'moved to a group with sessions of its own': [() => done('move-participant-between-groups', { participantId: ANN, fromGroupId: RED, toGroupId: GREEN }), { ...HELD, 6: 'scheduled', ...OTHERS }, [GREEN]],
  'moved to a group that shares a session': [() => done('move-participant-between-groups', { participantId: ANN, fromGroupId: RED, toGroupId: BLUE }), { ...HELD, 5: 'scheduled', ...OTHERS }, [BLUE]],
  'moved out, without another group': [() => done('move-participant-between-groups', { participantId: ANN, fromGroupId: RED }), { ...HELD, ...OTHERS }, []],
  'out of one and into another, in two steps': [async () => {
    await done('remove-participant-from-group', { groupId: RED, participantId: ANN });
    await done('add-participant-to-group', { groupId: BLUE, participantId: ANN });
  }, { ...HELD, 5: 'scheduled', ...OTHERS }, [BLUE]],
  'several at once, out of all their groups': [() => done('bulk-assign-group', { participantIds: [ANN, BEN], groupId: null, projectId: 10 }), { ...HELD, ...OTHERS }, []],
  'the group is deleted': [() => done('remove-group', { groupId: RED, projectId: 10 }), { ...HELD, ...OTHERS }, []]
};

for (const [road, [go, sessions, groups]] of Object.entries(ROADS)) {
  test(`${road}: what is recorded stays, and what was only planned with the group goes`, async () => {
    assert.deepEqual(await shownOf(ANN), SHOWN);
    const recorded = structuredClone(store.tables.event_attendees.filter((one) => one.enrolleeId === ANN && one.attendance_status !== 'scheduled'));
    await go();
    assert.deepEqual([sessionsOf(ANN), groupsOf(ANN)], [sessions, groups]);
    assert.deepEqual(store.tables.event_attendees.filter((one) => one.enrolleeId === ANN && one.attendance_status !== 'scheduled'), recorded, 'nor is a word of it changed');
    assert.deepEqual(await shownOf(ANN), SHOWN, 'the three sessions are in the record and in the report');
  });
}

test('nobody else goes off a session', async () => {
  for (const road of ['taken out of the group', 'moved to a group with sessions of its own', 'moved out, without another group']) {
    reset();
    await ROADS[road][0]();
    assert.deepEqual([BEN, CAS, DEE].map(sessionsOf), [BEN, CAS, DEE].map(asBefore), road);
  }
  for (const [name, body] of [['remove-group', { groupId: RED }], ['bulk-assign-group', { participantIds: [ANN], groupId: null, projectId: 10 }]]) {
    reset();
    await done(name, body);
    assert.deepEqual(sessionsOf(DEE), asBefore(DEE), name);
  }
});

test('who is in another group of the session stays on it', async () => {
  for (const [name, body] of [['remove-participant-from-group', { groupId: RED, participantId: BEN }], ['remove-group', { groupId: RED }]]) {
    reset();
    await done(name, body);
    assert.deepEqual([sessionsOf(BEN), groupsOf(BEN)], [{ 1: 'present', 5: 'scheduled' }, [BLUE]], name);
  }
  reset();
  await ROADS['several at once, out of all their groups'][0]();
  assert.deepEqual(sessionsOf(BEN), { 1: 'present' }, 'out of both');
});

test('taking somebody out of a group that they are not in changes nothing', async () => {
  const before = structuredClone(store.tables);
  const { statusCode, body } = await send('remove-participant-from-group', { groupId: RED, participantId: DEE });
  assert.deepEqual([statusCode, body.error], [404, 'Participant not found in this group']);
  assert.deepEqual(store.tables, before);
});

test('"not needed" is recorded too', async () => {
  await done('remove-group', { groupId: RED });
  assert.deepEqual(sessionsOf(CAS), { 1: 'not_needed' });
});

test('the answer names the sessions that the person really left', async () => {
  assert.deepEqual((await done('remove-participant-from-group', { groupId: RED, participantId: ANN })).affectedEventIds, [4, 5]);
  reset();
  const { data } = await done('move-participant-between-groups', { participantId: ANN, fromGroupId: RED, toGroupId: BLUE });
  assert.deepEqual([data.eventsToRemoveFrom, data.eventsToAddTo], [[4], [5]]);
});

test('several at once into a group: its sessions come along, and nobody is on a session twice', async () => {
  const answer = await done('bulk-assign-group', { participantIds: [ANN, CAS, CAS, BEN], groupId: BLUE, projectId: 10 });
  assert.deepEqual([answer.assignedCount, answer.removedCount], [2, 0], 'Ben is in it already');
  assert.deepEqual([ANN, BEN, CAS].map(groupsOf), [[RED, BLUE], [RED, BLUE], [RED, BLUE]], 'they stay in the one that they have');
  assert.deepEqual([ANN, BEN].map(sessionsOf), [ANN, BEN].map(asBefore), 'they were on its session already');
  assert.deepEqual(sessionsOf(CAS), { ...asBefore(CAS), 5: 'scheduled' });
  await done('bulk-assign-group', { participantIds: [ANN, CAS], groupId: GREEN, projectId: 10 });
  assert.deepEqual([sessionsOf(ANN), sessionsOf(CAS)], [{ ...asBefore(ANN), 6: 'scheduled' }, { ...asBefore(CAS), 5: 'scheduled', 6: 'scheduled' }]);
  const places = store.tables.event_attendees.map((one) => `${one.eventsId}-${one.enrolleeId}`);
  assert.equal(new Set(places).size, places.length);
  // The same once more changes nothing, and who was taken off a session on purpose isn't put back
  store.tables.event_attendees = store.tables.event_attendees.filter((one) => !(one.eventsId === 6 && one.enrolleeId === CAS));
  const before = structuredClone(store.tables);
  assert.equal((await done('bulk-assign-group', { participantIds: [ANN, CAS], groupId: GREEN, projectId: 10 })).assignedCount, 0);
  assert.deepEqual(store.tables, before);
  assert.equal((await done('bulk-assign-group', { participantIds: [CAS, DEE], groupId: GREEN, projectId: 10 })).assignedCount, 1);
  assert.deepEqual([sessionsOf(CAS)[6], sessionsOf(DEE)[6]], [undefined, 'scheduled']);
});

test('several at once: all of it or nothing', async () => {
  store.tables.project_participants.push({ id: 511, projectId: 11, participantId: 'p-501', status: 'active' }, { id: 504, projectId: 10, participantId: 'p-504', status: 'removed' });
  const before = structuredClone(store.tables);
  for (const [body, sentence] of [
    [{ participantIds: [ANN, 511], groupId: BLUE, projectId: 10 }, 'Project participants not found: 511'],
    [{ participantIds: [ANN, 511], groupId: null, projectId: 10 }, 'Project participants not found: 511'],
    [{ participantIds: [ANN, 504], groupId: BLUE, projectId: 10 }, 'Project participants not found: 504'], // removed from the project
    [{ participantIds: [ANN], groupId: 4, projectId: 10 }, 'Group not found or does not belong to this project'],
    [{ participantIds: [ANN], groupId: null, projectId: 90 }, 'Project not found or not accessible']
  ]) {
    const { statusCode, body: answer } = await send('bulk-assign-group', body);
    assert.deepEqual([statusCode, answer.error ?? answer.message], [404, sentence]);
    assert.deepEqual(store.tables, before, sentence);
  }
  // Leaving is possible for a removed person, as when one person is taken out
  store.tables.group_participants.push({ id: 20, groupId: RED, participantId: 504 });
  assert.equal((await done('bulk-assign-group', { participantIds: [504], groupId: null, projectId: 10 })).removedCount, 1);
});

for (const [road, [go]] of Object.entries(ROADS).filter(([road]) => !road.includes('two steps'))) {
  test(`${road}: when the sessions can't be changed, the group isn't either`, async (t) => {
    t.mock.method(console, 'error', () => {});
    const before = structuredClone(store.tables);
    const { deleteMany } = store.db.event_attendees;
    store.db.event_attendees.deleteMany = async () => { throw new Error('made up'); };
    await assert.rejects(go);
    store.db.event_attendees.deleteMany = deleteMany;
    assert.deepEqual(store.tables, before);
  });
}

test('the group and the sessions change in one transaction, the group first', async () => {
  for (const [road, [go]] of Object.entries(ROADS)) {
    reset();
    const transactions = stepsOfTransactions(store.db);
    await go();
    const steps = transactions[0].map(([what]) => what);
    const [left, off] = ['group_participants.deleteMany', 'event_attendees.deleteMany'].map((what) => steps.indexOf(what));
    assert.ok(left >= 0 && off > left, `${road}: ${steps.join(', ')}`);
  }
});

test('the attendance that is marked while the group changes wins', async () => {
  // The mark arrives after the sessions were looked up, and before anybody goes off them
  const { deleteMany } = store.db.event_attendees;
  store.db.event_attendees.deleteMany = async (query) => {
    store.db.event_attendees.deleteMany = deleteMany;
    await done('updateAttendanceStatus', { eventId: 4, participantId: ANN, attendance_status: 'present' });
    return store.db.event_attendees.deleteMany(query);
  };
  const { affectedEventIds } = await done('remove-participant-from-group', { groupId: RED, participantId: ANN });
  assert.deepEqual([sessionsOf(ANN), affectedEventIds], [{ ...HELD, 4: 'present', ...OTHERS }, [5]]);
  // Afterwards there is nothing left to mark, and whoever does it hears that
  const { statusCode, body } = await send('updateAttendanceStatus', { eventId: 5, participantId: ANN, attendance_status: 'present' });
  assert.deepEqual([statusCode, body.error], [404, 'Attendee not found for this event']);
});

test('no other code takes people off sessions than the rule, and what is meant for one person or one project', () => {
  const root = new URL('../../src/', import.meta.url).pathname;
  const deleting = readdirSync(root, { recursive: true }).filter((file) => file.endsWith('.js') && /event_attendees\.delete/.test(readFileSync(root + file, 'utf8'))).sort();
  assert.deepEqual(deleting, [
    'lib/projects/projectMembers.js', // the rule
    'pages/api/projects/db-delete-many-project_participant.js', // out of the project
    'pages/api/projects/db-delete-project_participant.js',
    'pages/api/projects/markParticipantNotNeeded.js', // "not needed" taken back
    'pages/api/projects/move-participant-between-events.js', // one person, one session
    'pages/api/projects/removeEventParticipant.js'
  ]);
});
