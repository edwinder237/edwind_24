// Run with: node --test tests/unit/leavingProject.test.mjs
// Somebody is taken out of a project, alone or with others. What is recorded of them at the sessions that were held
// stays, in the training record and in the report; off go the sessions that they were only planned for, and their
// groups. The project's own pages say nothing of them any more: each answers as if they had never been in it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, failingAt, stepsOfTransactions, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.WORKOS_API_KEY = 'sk_test_placeholder';
process.env.STRIPE_SECRET_KEY = 'sk_test_placeholder';
globalThis.fetch = async () => Response.json({ object: 'user', id: 'user_a', email: 'a@example.test' });

const [RED, BLUE] = [1, 2];
const [ANN, BEN, CAS] = [501, 502, 503];
const day = (id, hour) => new Date(Date.UTC(2027, 0, 4 + id, hour));
// Three sessions were held, two are planned: Red has all but the last, Ann is on that one on her own
const PLACES = [
  [1, ANN, 'present'], [2, ANN, 'late'], [3, ANN, 'absent'], [4, ANN], [5, ANN, 'scheduled', 'individual'], [6, ANN, 'not_needed', 'individual'],
  [1, BEN, 'present'], [2, BEN, 'absent'], [4, BEN], [1, CAS, 'late'], [4, CAS]
];
const orgContext = { subOrganizationIds: [1], userId: 'user_a', organizationId: 'org-a', permissions: [] };

let store;
useAsSharedClient(() => store);
const world = (people) => createSchemaDb({
  organizations: [{ id: 'org-a', title: 'Own' }],
  sub_organizations: [{ id: 1, title: 'Team', organizationId: 'org-a' }],
  training_recipients: [{ id: 60, name: 'Client', sub_organizationId: 1 }],
  sub_organization_participant_role: [{ id: 70, title: 'Technician', sub_organizationId: 1 }],
  projects: [{ id: 10, title: 'Project', sub_organizationId: 1, trainingRecipientId: 60 }, { id: 90, title: 'Of another', sub_organizationId: 9 }],
  courses: [{ id: 40, title: 'Course', sub_organizationId: 1 }],
  modules: [{ id: 41, title: 'Module', courseId: 40 }],
  course_checklist_items: [{ id: 42, title: 'Bring a badge', courseId: 40, participantOnly: true }],
  curriculums: [{ id: 50, title: 'Curriculum', sub_organizationId: 1 }],
  curriculum_courses: [{ id: 51, curriculumId: 50, courseId: 40 }],
  project_curriculums: [{ id: 52, projectId: 10, curriculumId: 50 }],
  group_curriculums: [{ id: 53, groupId: RED, curriculumId: 50, isActive: true }],
  events: [1, 2, 3, 4, 5, 6].map((id) => ({ id, title: `Session ${id}`, projectId: 10, courseId: 40, eventType: 'course', start: day(id, 14), end: day(id, 15) })),
  groups: [RED, BLUE].map((id) => ({ id, groupName: `Group ${id}`, projectId: 10 })),
  participants: people.map((id) => ({ id: `p-${id}`, firstName: 'P', lastName: `Number ${id}`, email: `p${id}@example.test`, sub_organization: 1, roleId: 70, trainingRecipientId: 60, profilePrefs: {}, credentials: {} })),
  project_participants: people.map((id) => ({ id, projectId: 10, participantId: `p-${id}`, trainingRecipientId: 60, status: 'active' })),
  event_module_progress: [],
  toolAccesses: [],
  courses_enrollee_progress: [],
  group_participants: [[RED, ANN], [RED, BEN], [RED, CAS], [BLUE, ANN]].map(([groupId, participantId], i) => ({ id: i + 1, groupId, participantId })).filter((row) => people.includes(row.participantId)),
  event_groups: [1, 2, 3, 4].map((eventsId, i) => ({ id: i + 1, eventsId, groupId: RED })),
  event_attendees: PLACES.map(([eventsId, enrolleeId, attendance_status = 'scheduled', attendanceType = 'group'], i) => (
    { id: i + 1, eventsId, enrolleeId, attendance_status, attendanceType, createdBy: 'user_before', updatedby: 'user_before' }
  )).filter((row) => people.includes(row.enrolleeId))
});
test.beforeEach(() => { store = world([ANN, BEN, CAS]); });

const routes = {};
const load = async (path) => (routes[path] ??= (await import(new URL(`../../src/pages/api/${path}.js`, import.meta.url).href)).default);
const call = async (path, method, { query, body } = {}) => callRoute(await load(path), method, { orgContext, query, body, cookies: { workos_user_id: 'user_a' } });
const done = async (path, method, sent) => {
  const answer = await call(path, method, sent);
  assert.equal(answer.statusCode, 200, `${path}: ${JSON.stringify(answer.body).slice(0, 400)}`);
  return JSON.parse(JSON.stringify(answer.body, (key, value) => (key === 'timestamp' ? undefined : value))); // when it was asked
};
const post = (path, body) => done(path, 'POST', { body });

const TERMINATE = { participantId: `p-${ANN}`, updates: { participantStatus: 'terminated' }, projectId: 10 };
const LEAVING = {
  'one person': () => post('projects/db-delete-project_participant', { participantId: ANN }),
  'several at once': () => post('projects/db-delete-many-project_participant', { participantIds: [ANN], projectId: 10 }),
  'terminated': async () => (await post('participants/updateParticipant', TERMINATE)).removedFromProject
};
const sessionsOf = (enrolleeId) => Object.fromEntries(store.tables.event_attendees.filter((one) => one.enrolleeId === enrolleeId).map((one) => [one.eventsId, one.attendance_status]));
const groupsOf = (participantId) => store.tables.group_participants.filter((one) => one.participantId === participantId).map((one) => one.groupId);
const RECORDED = { 1: 'present', 2: 'late', 3: 'absent', 6: 'not_needed' };

async function shown() {
  const record = await done('training-records/index', 'GET', { query: { participants: `p-${ANN}`, limit: '100' } });
  const report = await done('projects/training-report-data', 'GET', { query: { projectId: '10' } });
  const { present, late, absent } = report.data.attendance.totals;
  return { record: record.data.map((one) => one.attendanceStatus).filter((status) => status !== 'scheduled').sort(), report: { present, late, absent } };
}
const SHOWN = { record: ['absent', 'late', 'not_needed', 'present'], report: { present: 2, late: 2, absent: 2 } };

test('the report counts twelve people when twelve attended and eleven are still in', async () => {
  const people = Array.from({ length: 12 }, (_, i) => 501 + i);
  const counted = async () => (await done('projects/training-report-data', 'GET', { query: { projectId: '10' } })).data.participantCount;
  store = world(people);
  store.tables.event_attendees = people.map((enrolleeId, i) => ({ id: i + 1, eventsId: 1, enrolleeId, attendance_status: i % 2 ? 'late' : 'present', attendanceType: 'group' }));
  assert.equal(await counted(), 12);
  for (const leaver of [501, 502]) { // present, late
    await post('projects/db-delete-project_participant', { participantId: leaver });
    assert.equal(await counted(), 12, `${leaver} left`);
  }

  // Who left without attending isn't counted, nor for a session of another project
  const held = store.tables.event_attendees;
  for (const attendance_status of ['absent', 'not_needed', 'scheduled']) {
    Object.assign(held[0], { attendance_status });
    assert.equal(await counted(), 11, attendance_status);
  }
  store.tables.events.push({ ...store.tables.events[0], id: 90, projectId: 90 });
  Object.assign(held[0], { attendance_status: 'present', eventsId: 90 });
  assert.equal(await counted(), 11);
});

for (const [road, leave] of Object.entries(LEAVING)) {
  test(`${road}: what is recorded stays in the record and the report, planned sessions and groups go`, async () => {
    assert.deepEqual(await shown(), SHOWN);
    const recorded = structuredClone(store.tables.event_attendees.filter((one) => one.enrolleeId === ANN && one.attendance_status !== 'scheduled'));
    const others = structuredClone([store.tables.event_attendees.filter((one) => one.enrolleeId !== ANN), store.tables.group_participants.filter((one) => one.participantId !== ANN)]);
    const answer = await leave();
    assert.equal(answer.eventAttendeesRemoved, 2, 'the two planned ones, also where the person was added alone');
    assert.deepEqual([sessionsOf(ANN), groupsOf(ANN), store.tables.project_participants.find(({ id }) => id === ANN).status], [RECORDED, [], 'removed']);
    assert.deepEqual(store.tables.event_attendees.filter((one) => one.enrolleeId === ANN), recorded, 'nor is a word of it changed');
    assert.deepEqual([store.tables.event_attendees.filter((one) => one.enrolleeId !== ANN), store.tables.group_participants.filter((one) => one.participantId !== ANN)], others, 'nobody else');
    assert.deepEqual(await shown(), SHOWN);
  });

  test(`${road}: all of it in one step`, async () => {
    const steps = stepsOfTransactions(store.db);
    await leave();
    assert.equal(steps.length, 1);
    const written = steps[0].map(([what]) => what).filter((what) => /\.(update|delete)/.test(what));
    assert.equal(written.length, store.writes.length, `${written}`);
    assert.deepEqual(store.writes.map(({ model }) => model).sort(), ['event_attendees', 'group_participants', ...(road === 'terminated' ? ['participants'] : []), 'project_participants']);
  });
}

test('the answers name who left, and how much ended', async () => {
  const one = await LEAVING['one person']();
  assert.deepEqual(one, {
    message: 'Participant successfully marked as removed',
    participant: { id: ANN, projectId: 10, participantId: `p-${ANN}`, trainingRecipientId: 60, status: 'removed', note: null },
    groupMembershipsRemoved: 2,
    eventAttendeesRemoved: 2
  });
  store = world([ANN, BEN, CAS]);
  const several = await post('projects/db-delete-many-project_participant', { participantIds: [ANN, BEN, CAS], projectId: 10 });
  assert.deepEqual(several, { message: '3 participants successfully marked as removed', count: 3, eventAttendeesRemoved: 4 });
  assert.deepEqual([ANN, BEN, CAS].map(sessionsOf), [RECORDED, { 1: 'present', 2: 'absent' }, { 1: 'late' }]);
  assert.deepEqual(store.tables.group_participants, []);
});

// ---------- terminated: the status is the person's, and they leave the project that is named ----------

const statusOf = () => store.tables.participants.find(({ id }) => id === `p-${ANN}`).participantStatus ?? null;

test('terminated: the answer says what ended, and the removal that an older page still sends changes nothing', async () => {
  const { participant, removedFromProject } = await post('participants/updateParticipant', TERMINATE);
  assert.deepEqual([participant.participantStatus, removedFromProject], ['terminated', { projectId: 10, projectParticipantId: ANN, groupMembershipsRemoved: 2, eventAttendeesRemoved: 2 }]);
  const before = structuredClone(store.tables);
  const { participant: again, groupMembershipsRemoved, eventAttendeesRemoved } = await LEAVING['one person']();
  assert.deepEqual([again.status, groupMembershipsRemoved, eventAttendeesRemoved, store.tables], ['removed', 0, 0, before]);
});

test('terminated: both are saved or neither, whatever step the database refuses', async () => {
  const counted = { calls: 0 };
  const whole = store;
  store = { ...whole, db: failingAt(whole.db, -1, null, counted) };
  await post('participants/updateParticipant', TERMINATE);
  assert.ok(counted.calls >= 6, `${counted.calls}`);
  for (let at = 1; at <= counted.calls; at += 1) {
    const fresh = world([ANN, BEN, CAS]);
    const before = structuredClone(fresh.tables);
    store = { ...fresh, db: failingAt(fresh.db, at, new Error('refused')) };
    await assert.rejects(call('participants/updateParticipant', 'POST', { body: TERMINATE }), /refused/);
    assert.deepEqual(fresh.tables, before, `question ${at}`);
  }
});

test('terminated, but still in the project because that was refused before: once more takes them out', async () => {
  store.tables.participants.find(({ id }) => id === `p-${ANN}`).participantStatus = 'terminated';
  assert.equal((await LEAVING.terminated()).groupMembershipsRemoved, 2);
  assert.deepEqual([sessionsOf(ANN), groupsOf(ANN)], [RECORDED, []]);
});

test('terminated: they stay in their other projects, and without a project in all of them', async () => {
  const other = () => {
    store.tables.projects.push({ id: 11, title: 'Another', sub_organizationId: 1, trainingRecipientId: 60 });
    store.tables.project_participants.push({ id: 511, projectId: 11, participantId: `p-${ANN}`, trainingRecipientId: 60, status: 'active' });
  };
  const enrolments = () => store.tables.project_participants.filter(({ participantId }) => participantId === `p-${ANN}`).map(({ status }) => status);
  other();
  await LEAVING.terminated();
  assert.deepEqual([statusOf(), enrolments()], ['terminated', ['removed', 'active']]);
  store = world([ANN, BEN, CAS]);
  other();
  for (const projectId of [undefined, null]) {
    const answer = await post('participants/updateParticipant', { ...TERMINATE, projectId });
    assert.deepEqual([Object.keys(answer), statusOf(), enrolments(), groupsOf(ANN)], [['message', 'participant'], 'terminated', ['active', 'active'], [RED, BLUE]]);
  }
});

test('a project that the person is not in, or with another status: refused, and nothing is saved', async () => {
  store.tables.projects.push({ id: 11, title: 'Another', sub_organizationId: 1, trainingRecipientId: 60 });
  store.tables.project_participants.push({ id: 590, projectId: 90, participantId: `p-${ANN}`, status: 'active' });
  const before = structuredClone(store.tables);
  for (const [changed, status] of [
    [{ projectId: 11 }, 404], [{ projectId: 90 }, 404], [{ projectId: 999 }, 404], [{ projectId: 'x' }, 400],
    [{ updates: { participantStatus: 'active' } }, 400], [{ updates: { participantStatus: null } }, 400], [{ updates: { firstName: 'Ann' } }, 400]
  ]) {
    const { statusCode } = await call('participants/updateParticipant', 'POST', { body: { ...TERMINATE, ...changed } }).catch((error) => error);
    assert.equal(statusCode, status, JSON.stringify(changed));
    assert.deepEqual(store.tables, before);
  }
});

// ---------- the project's own pages ----------

const PAGES = {
  'projects/fetchProjectAgenda': ['POST', { body: { projectId: 10 } }],
  'projects/fetchEvents': ['POST', { body: { projectId: 10 } }],
  'projects/fetchSingleProject': ['POST', { body: { id: 10 } }],
  'projects/fetchProjectDashboard': ['POST', { body: { projectId: 10 } }],
  'projects/fetchParticipants': ['POST', { body: { projectId: 10 } }],
  'projects/fetchParticipantsDetails': ['POST', { body: { projectId: 10 } }],
  'projects/fetchGroupsDetails': ['POST', { body: { projectId: 10 } }],
  'projects/checklist-participant-progress': ['GET', { query: { projectId: '10', checklistItemId: '42' } }],
  'groups/calculate-progress': ['POST', { body: { projectId: 10, groupId: RED } }],
  'groups/fetch-group-curriculums': ['GET', { query: { groupId: String(RED) } }],
  'events/fetchBySubOrganization': ['GET', { query: { sub_organizationId: '1' } }],
  'participants/fetch-event-participants-with-tools': ['POST', { body: { eventId: 1 } }]
};
for (const id of [1, 4, 6]) PAGES[`events/[eventId]/index of session ${id}`] = ['GET', { query: { eventId: String(id) } }];

// Before, people taken out several at once stayed in their groups: such a membership counts for nothing
const stillInGroups = () => store.tables.group_participants.push({ id: 91, groupId: RED, participantId: ANN }, { id: 92, groupId: BLUE, participantId: ANN });

for (const [name, [method, sent]] of Object.entries(PAGES)) {
  test(`${name}: as if the person had never been in the project`, async () => {
    const ask = async () => {
      await post('groups/clear-progress-cache', { projectId: 10 }); // a group's progress is kept for some minutes
      return done(name.split(' ')[0], method, sent);
    };
    const before = await ask();
    await LEAVING['one person']();
    const after = await ask();
    stillInGroups();
    const withOldMemberships = await ask();
    store = world([BEN, CAS]);
    const without = await ask();
    assert.deepEqual(after, without);
    assert.deepEqual(withOldMemberships, without, 'still in the groups');
    assert.notDeepEqual(after, before, 'the page did show the person, so the check can fail');
  });
}

test("the person's own page goes on showing what is recorded, and says that they left", async () => {
  const page = async () => {
    const { projects, events } = await done('participants/fetchSingle', 'GET', { query: { participantId: `p-${ANN}` } });
    assert.deepEqual(projects[0].groups.map(({ id }) => id), projects[0].enrollmentStatus === 'removed' ? [] : [RED, BLUE]);
    return [projects.map(({ enrollmentStatus }) => enrollmentStatus), Object.fromEntries(events.map(({ id, attendanceStatus }) => [id, attendanceStatus]))];
  };
  assert.deepEqual(await page(), [['active'], { ...RECORDED, 4: 'scheduled', 5: 'scheduled' }]);
  await LEAVING['one person']();
  assert.deepEqual(await page(), [['removed'], RECORDED]);
  stillInGroups();
  assert.deepEqual(await page(), [['removed'], RECORDED], "not the group's sessions");
});

// What is saved for everybody on a session is saved for who is still in the project
for (const [path, body] of [['events/sync-course-progress', { eventId: 1 }], ['events/save-module-progress', { eventId: 1, moduleId: 41 }]]) {
  test(`${path}: nothing is saved for who left`, async () => {
    store.tables.event_module_progress.push({ id: 1, eventId: 1, moduleId: 41, completed: true });
    await LEAVING['one person']();
    stillInGroups();
    await post(path, body);
    assert.deepEqual(store.tables.courses_enrollee_progress.map(({ enrolleeId }) => enrolleeId).sort(), [BEN, CAS]);
  });
}

test('the answer after a move between sessions leaves the person out', async () => {
  await LEAVING['one person']();
  const { data } = await post('projects/move-participant-between-events', { participantId: BEN, fromEventId: 4, toEventId: 3, projectId: 10 });
  assert.deepEqual(data.updatedEvents.map(({ type, event }) => [type, event.event_attendees.map(({ enrolleeId }) => enrolleeId)]), [['from', [CAS]], ['to', [BEN]]]);
});

test('a group does not plan somebody who left and is still in it', async () => {
  const { readGroups } = await import('../../src/lib/projects/agendaImport.js');
  await LEAVING['one person']();
  stillInGroups();
  const groups = await readGroups(store.db, 10);
  assert.deepEqual(groups.map(({ id, people }) => [id, people.map(({ enrolleeId }) => enrolleeId)]), [[RED, [BEN, CAS]], [BLUE, []]]);

  const placed = (session) => store.tables.event_attendees.filter(({ eventsId, attendance_status }) => eventsId === session && attendance_status === 'scheduled').map(({ enrolleeId }) => enrolleeId).sort();
  for (const add of [
    async () => callRoute(await load('projects/addEventGroup'), 'POST', { orgContext, body: { eventId: 5, groupId: RED } }),
    async () => callRoute(await load('projects/addEventParticipantsAndGroups'), 'POST', { orgContext, body: { eventId: 5, groups: [RED] } }),
    async () => callRoute(await load('calendar/db-update-event'), 'POST', { orgContext, body: { eventId: 5, event: { selectedGroups: [RED] } } })
  ]) {
    store.tables.event_groups = [];
    store.tables.event_attendees = [];
    await add();
    assert.deepEqual(placed(5), [BEN, CAS], String(add));
  }
});

test('the answers after a change of the groups show who is still in the project', async () => {
  const members = ({ id, participants }) => [id, participants.map(({ participantId }) => participantId)];
  await LEAVING['one person']();
  stillInGroups();
  const { body: added } = await call('projects/add-group', 'POST', { body: { projectId: 10, newGroup: { groupName: 'New' } } });
  assert.deepEqual(added.newGroupsArray.map(members), [[RED, [BEN, CAS]], [BLUE, []], [added.group.id, []]]);
  const named = await post('projects/update-group', { projectId: 10, groupId: RED, updates: { groupName: 'Other' } });
  assert.deepEqual([members(named.updatedGroup), ...named.allProjectGroups.map(members)], [[RED, [BEN, CAS]], [RED, [BEN, CAS]], [BLUE, []], [added.group.id, []]]);
  assert.deepEqual(members((await post('projects/remove-participant-from-group', { groupId: RED, participantId: CAS })).group), [RED, [BEN]]);
  assert.deepEqual(members((await post('projects/add-participant-to-group', { groupId: RED, participantId: CAS })).group), [RED, [BEN, CAS]]);
});

// ---------- coming back ----------

const person = { firstName: 'P', lastName: `Number ${ANN}`, email: `p${ANN}@example.test`, roleId: 70 };
const BACK = {
  'added again by address': () => post('projects/db-create-project_participant', { projectId: 10, newParticipant: { participant: person } }),
  'imported again': () => post('participants/import-csv', { projectId: 10, participants: [person] }),
  'chosen from the people of the organization': () => post('projects/db-create-multiple-participants', { projectId: 10, newParticipants: [{ id: `p-${ANN}` }] })
};
for (const [road, back] of Object.entries(BACK)) {
  test(`${road}: the person finds their attendance again, once`, async () => {
    for (const leave of Object.values(LEAVING)) {
      store = world([ANN, BEN, CAS]);
      await leave();
      await back();
      const own = store.tables.project_participants.filter(({ participantId }) => participantId === `p-${ANN}`);
      assert.deepEqual(own.map(({ id, status }) => [id, status]), [[ANN, 'active']], 'the same enrolment');
      assert.deepEqual([sessionsOf(ANN), groupsOf(ANN)], [RECORDED, []]);
      await post('projects/add-participant-to-group', { participantId: ANN, groupId: RED });
      const places = store.tables.event_attendees.filter(({ enrolleeId }) => enrolleeId === ANN).map(({ eventsId, attendance_status }) => [eventsId, attendance_status]).sort();
      assert.deepEqual(places, [[1, 'present'], [2, 'late'], [3, 'absent'], [4, 'scheduled'], [6, 'not_needed']], "the group's planned session is added, and no session twice");
      assert.deepEqual(await shown(), SHOWN);
    }
  });
}

// ---------- and the next page that is written ----------

test('every place that reads who was on a session, or is in a group, says what it does with who left', () => {
  const root = new URL('../../src/', import.meta.url).pathname;
  const SAYS = /attendeesStillIn|membersStillIn|stillEnrolled|eventAttendeesWhere|eventAttendees\b|namesOfIndividuals|groupMembersToAddWhere|activeEnrolleeIds|status: \{ not: 'removed' \}|pp\.status = 'active'|status: 'active'/;
  const silent = readdirSync(root, { recursive: true }).filter((file) => /^(pages\/api|lib)\/.*\.js$/.test(file)).filter((file) => {
    const text = readFileSync(root + file, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
    return /\b(event_attendees|group_participants)\b/.test(text) && !SAYS.test(text);
  }).sort();
  assert.deepEqual(silent, [
    'lib/prisma/devProxy.js', // names the tables
    'lib/prisma/tenancy.js', // says whose the records are
    'lib/projects/trainerScheduleHtml.js', // writes the list that trainer-schedule.js gives it
    'lib/training/trainingRecords.js', // the record: shows them
    'pages/api/participants/learning-activities.js', // one person, who has to be in the project
    'pages/api/projects/remove-group.js', // everybody in the group, and the group
    'pages/api/projects/removeEventParticipant.js', // one person, here and in the last
    'pages/api/projects/updateAttendanceStatus.js'
  ]);
});
