// Run with: node --test tests/unit/attendanceKept.test.mjs
// What is recorded of somebody at a session (present, late, absent, not needed) stays when the session's groups
// change. Only who was planned with a group that leaves goes with it. groupChanges.test.mjs has the other side:
// somebody who leaves a group.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

const [EVENT, RED, BLUE, GREEN] = [101, 1, 2, 3];
const [ANN, BEN, CAS, DEE] = [501, 502, 503, 504];
let store;
useAsSharedClient(() => store);
const reset = () => {
  store = createSchemaDb({
    projects: [{ id: 10, title: 'Project', sub_organizationId: 1 }],
    events: [{ id: EVENT, title: 'Session', projectId: 10, start: new Date('2027-01-06T14:00:00Z'), end: new Date('2027-01-06T15:00:00Z') }],
    groups: [RED, BLUE, GREEN].map((id) => ({ id, groupName: `Group ${id}`, projectId: 10 })),
    participants: [ANN, BEN, CAS, DEE].map((id) => ({ id: `p-${id}`, firstName: 'P', lastName: `${id}`, email: `p${id}@example.test`, sub_organization: 1, profilePrefs: {}, credentials: {} })),
    project_participants: [ANN, BEN, CAS, DEE].map((id) => ({ id, projectId: 10, participantId: `p-${id}`, status: 'active' })),
    // Ann is in Red, Ben in Red and Blue, Cas in Blue, Dee in none
    group_participants: [[RED, ANN], [RED, BEN], [BLUE, BEN], [BLUE, CAS]].map(([groupId, participantId], i) => ({ id: i + 1, groupId, participantId })),
    event_groups: [{ id: 1, eventsId: EVENT, groupId: RED }],
    event_attendees: [[ANN, 'present'], [BEN, 'late'], [DEE, 'present', 'individual']].map(([enrolleeId, attendance_status, attendanceType = 'group'], i) => (
      { id: i + 1, eventsId: EVENT, enrolleeId, attendance_status, attendanceType, createdBy: 'user_before', updatedby: 'user_before' }
    ))
  });
};
test.beforeEach(reset);

const orgContext = { subOrganizationIds: [1], userId: 'user_a', organizationId: 'org-a' };
const load = async (path) => (await import(new URL(`../../src/pages/api/${path}.js`, import.meta.url).href)).default;
const { changedGroups } = await import(new URL('../../src/sections/apps/project-manager/Poject-page/Agenda-tab/features/events/dialogs/editEventForm.js', import.meta.url).href);
const [update, removeGroup] = [await load('calendar/db-update-event'), await load('projects/removeEventGroup')];
const save = (selectedGroups) => callRoute(update, 'POST', { orgContext, body: { eventId: EVENT, event: { title: 'Session', ...(selectedGroups && { selectedGroups }) } } });
const takeOff = (groupId) => callRoute(removeGroup, 'POST', { orgContext, body: { eventId: EVENT, groupId } });
const rows = () => store.db.event_attendees.findMany({ orderBy: { enrolleeId: 'asc' } });
const attendance = async () => Object.fromEntries((await rows()).map((one) => [one.enrolleeId, one.attendance_status]));
const groups = async () => (await store.db.event_groups.findMany({ orderBy: { groupId: 'asc' } })).map((one) => one.groupId);

test('a group that is added brings who is missing, and changes nothing for who is there', async () => {
  const before = await rows();
  assert.equal((await save([RED, BLUE])).statusCode, 200);
  assert.deepEqual(await attendance(), { [ANN]: 'present', [BEN]: 'late', [CAS]: 'scheduled', [DEE]: 'present' });
  const now = await rows();
  assert.deepEqual(now.filter((one) => one.enrolleeId !== CAS), before, 'nor who recorded it, and when');
  const { attendanceType, createdBy } = now.find((one) => one.enrolleeId === CAS);
  assert.deepEqual([attendanceType, createdBy], ['group', 'user_a'], 'and it says who added them');
  assert.deepEqual(await groups(), [RED, BLUE]);
});

test('a session that is saved with the same groups, or without a word about them, changes nobody', async () => {
  const before = await rows();
  for (const same of [[RED], undefined]) {
    assert.equal((await save(same)).statusCode, 200);
    assert.deepEqual(await rows(), before);
    assert.deepEqual(await groups(), [RED]);
  }
});

test('a title saved in a window that opened before somebody else changed the groups leaves those groups alone', async () => {
  const opened = { event_groups: [{ groupId: RED }] }; // What the Edit window read when it opened
  await save([RED, BLUE]);
  await store.db.event_attendees.updateMany({ where: { enrolleeId: CAS }, data: { attendance_status: 'present' } });
  const before = await rows();
  assert.equal((await save(changedGroups(opened, [RED]).selectedGroups)).statusCode, 200);
  assert.deepEqual([await rows(), await groups()], [before, [RED, BLUE]]);
});

/** Nothing is recorded yet of anybody at the session */
const onlyPlanned = () => store.db.event_attendees.updateMany({ where: {}, data: { attendance_status: 'scheduled' } });

test('one group in the place of another: what is recorded stays, and who is only planned goes, but not who is in both', async () => {
  assert.equal((await save([BLUE])).statusCode, 200);
  assert.deepEqual(await attendance(), { [ANN]: 'present', [BEN]: 'late', [CAS]: 'scheduled', [DEE]: 'present' });
  assert.deepEqual(await groups(), [BLUE]);
  reset();
  await onlyPlanned();
  assert.equal((await save([BLUE])).statusCode, 200);
  assert.deepEqual(Object.keys(await attendance()).map(Number), [BEN, CAS, DEE], 'Ann was only in the one that left');
});

test('without its groups, a session keeps what is recorded, and who came without one', async () => {
  const before = await rows();
  assert.equal((await save([])).statusCode, 200);
  assert.deepEqual([await rows(), await groups()], [before, []]);
  reset();
  await onlyPlanned();
  assert.equal((await save([])).statusCode, 200);
  assert.deepEqual([await attendance(), await groups()], [{ [DEE]: 'scheduled' }, []]);
});

test('a group without members comes and goes without a change', async () => {
  const before = await rows();
  await save([RED, GREEN]);
  assert.deepEqual([await rows(), await groups()], [before, [RED, GREEN]]);
  await save([RED]);
  assert.deepEqual([await rows(), await groups()], [before, [RED]]);
});

test('a group taken off in the calendar follows the same rule', async () => {
  await save([RED, BLUE]);
  assert.equal((await takeOff(RED)).statusCode, 200);
  assert.deepEqual(await attendance(), { [ANN]: 'present', [BEN]: 'late', [CAS]: 'scheduled', [DEE]: 'present' });
  assert.equal((await takeOff(BLUE)).statusCode, 200);
  assert.deepEqual(await attendance(), { [ANN]: 'present', [BEN]: 'late', [DEE]: 'present' }, 'Cas was only planned');
  assert.equal((await takeOff(RED)).statusCode, 404, 'it is not on the session any more');
});

test('another session keeps its people, and its groups hold nobody here', async () => {
  await onlyPlanned();
  await store.db.events.create({ data: { id: 102, title: 'Next', projectId: 10, start: new Date('2027-01-07T14:00:00Z'), end: new Date('2027-01-07T15:00:00Z') } });
  for (const groupId of [RED, BLUE]) await store.db.event_groups.create({ data: { eventsId: 102, groupId } });
  for (const enrolleeId of [ANN, BEN]) await store.db.event_attendees.create({ data: { eventsId: 102, enrolleeId, attendance_status: 'scheduled' } });
  const people = async (eventsId) => (await rows()).filter((one) => one.eventsId === eventsId).map((one) => one.enrolleeId);
  for (const without of [() => save([]), () => takeOff(RED)]) {
    const before = structuredClone(store.tables);
    await without();
    assert.deepEqual([await people(EVENT), await people(102)], [[DEE], [ANN, BEN]]);
    Object.assign(store.tables, before);
  }
});
