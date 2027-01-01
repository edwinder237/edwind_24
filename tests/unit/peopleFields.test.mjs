// Run with: node --test tests/unit/peopleFields.test.mjs
// The routes that add people to a project, change them and take them out say what they accept. Here: what the windows
// really send is saved, a refusal says what is wrong and saves nothing, and a new person who comes with a group is in
// it and on its sessions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, stepsOfTransactions, useAsSharedClient } from '../helpers/schemaDb.mjs';

process.env.STRIPE_SECRET_KEY ||= 'sk_test_placeholder'; // read when the subscription service loads; nothing is sent
register('../helpers/routeLoader.mjs', import.meta.url);

const RED = 1;
const [ANN, BEN, GONE] = [501, 502, 503];
const [LEARNER, TRAINER] = [70, 71];
const orgContext = { subOrganizationIds: [1], userId: 'user_a', organizationId: 'org-a', isAdmin: true, permissions: [] };
const person = (id, more) => ({ id: `p-${id}`, firstName: 'P', lastName: `${id}`, email: `p${id}@example.test`, participantStatus: 'active', participantType: 'student', externalId: null, tag: 'NORTH', notes: 'kept', roleId: LEARNER, trainingRecipientId: 7, sub_organization: 1, ...more });

let store;
useAsSharedClient(() => store);
const { invalidateSubscriptionCache } = await import('../../src/lib/features/subscriptionService.js');
test.beforeEach((t) => {
  invalidateSubscriptionCache('org-a');
  t.mock.method(console, 'warn', () => {}); // the fields that the screens send along
  t.mock.method(console, 'error', () => {});
  store = createSchemaDb({
    projects: [{ id: 10, title: 'Project', sub_organizationId: 1, trainingRecipientId: 7 }, { id: 11, title: 'Without a client', sub_organizationId: 1, trainingRecipientId: null }, { id: 90, title: 'Of another', sub_organizationId: 9, trainingRecipientId: 8 }],
    training_recipients: [{ id: 7, name: 'Client', sub_organizationId: 1 }],
    sub_organization_participant_role: [LEARNER, TRAINER].map((id) => ({ id, title: `Role ${id}`, sub_organizationId: 1, isActive: true })),
    participants: [person(ANN), person(BEN, { externalId: 'E-2' }), person(GONE), person('elsewhere', { sub_organization: 9 })],
    project_participants: [ANN, BEN].map((id) => ({ id, projectId: 10, participantId: `p-${id}`, status: 'active', note: 'kept' })).concat({ id: GONE, projectId: 10, participantId: `p-${GONE}`, status: 'removed' }, { id: 591, projectId: 90, participantId: 'p-elsewhere', status: 'active' }),
    events: [1, 2, 3].map((id) => ({ id, title: `Session ${id}`, projectId: 10 })),
    groups: [{ id: RED, groupName: 'Red', projectId: 10 }],
    group_participants: [{ id: 1, groupId: RED, participantId: ANN }],
    event_groups: [{ id: 1, eventsId: 1, groupId: RED }, { id: 2, eventsId: 2, groupId: RED }],
    event_attendees: [{ id: 1, eventsId: 1, enrolleeId: GONE, attendance_status: 'present', attendanceType: 'group' }],
    toolAccesses: [],
    subscriptions: []
  });
});

const NAMES = {
  add: 'projects/db-create-project_participant', addMany: 'projects/db-create-multiple-participants', takeOut: 'projects/db-delete-project_participant', takeOutMany: 'projects/db-delete-many-project_participant',
  change: 'participants/updateParticipant', erase: 'participants/delete', toGroup: 'participants/bulk-assign-group', toRole: 'participants/bulk-assign-role', note: 'participants/update-note', importing: 'participants/import-csv'
};
const routes = Object.fromEntries(await Promise.all(Object.entries(NAMES).map(async ([name, path]) => [name, (await import(new URL(`../../src/pages/api/${path}.js`, import.meta.url).href)).default])));
/** As a browser sends it */
const send = (name, body, { method = 'POST', query } = {}) => callRoute(routes[name], method, { orgContext, query, body: body && JSON.parse(JSON.stringify(body)) });
const done = async (...asked) => {
  const { statusCode, body } = await send(...asked);
  assert.equal(statusCode, 200, `${asked[0]}: ${JSON.stringify(body)}`);
  return body;
};
const refused = async (...asked) => {
  const before = structuredClone(store.tables);
  const { statusCode, body } = await send(...asked);
  assert.deepEqual(store.tables, before, 'nothing is saved');
  return [statusCode, body.error];
};
const saved = (email) => store.tables.participants.find((one) => one.email === email);
const enrolments = (participantId) => store.tables.project_participants.filter((one) => one.participantId === participantId).map(({ id, status }) => [id, status]);
const sessionsOf = (enrolleeId) => store.tables.event_attendees.filter((one) => one.enrolleeId === enrolleeId).map((one) => `${one.eventsId} ${one.attendance_status} ${one.attendanceType}`).sort();
const groupsOf = (participantId) => store.tables.group_participants.filter((one) => one.participantId === participantId).map(({ groupId }) => groupId);

// As the window "Create Single Participant" sends it
const typed = { firstName: ' New ', lastName: ' Person ', email: ' New@Example.test ', roleId: LEARNER, participantStatus: 'active', trainingRecipientId: 8, notes: '' };
const add = (more, group = '') => ({ projectId: 10, newParticipant: { participant: { ...typed, ...more }, group } });

// ---------- one new person ----------

test('a new person: what is typed is saved, without the spaces around it', async () => {
  const answer = await done('add', add());
  const { firstName, lastName, email, roleId, participantStatus, notes, trainingRecipientId, sub_organization, profilePrefs, credentials } = saved('new@example.test');
  assert.deepEqual({ firstName, lastName, email, roleId, participantStatus, notes, trainingRecipientId, sub_organization, profilePrefs, credentials },
    { firstName: 'New', lastName: 'Person', email: 'new@example.test', roleId: LEARNER, participantStatus: 'active', notes: null, trainingRecipientId: 7, sub_organization: 1, profilePrefs: {}, credentials: {} });
  assert.deepEqual([answer.success, answer.wasExisting, answer.participant.email, answer.projectParticipant.participant.role.id, answer.projectParticipant.group], [true, false, 'new@example.test', LEARNER, []]);
  assert.equal(answer.message, 'New Person has been successfully added to the project');
});

test('a new person as the page of the clients sends them, and with the fields of the other callers', async () => {
  await done('add', { projectId: '10', newParticipant: { participant: { firstName: 'A', lastName: 'B', email: 'a@example.test', roleId: null } } });
  assert.deepEqual([saved('a@example.test').roleId ?? null, saved('a@example.test').participantStatus], [null, 'active']);
  await done('add', add({ email: 'b@example.test', externalId: 'E-9', roleId: String(TRAINER), profilePrefs: { key1: 'value1' }, credentials: { username: 'bob' } }));
  const { externalId, roleId, profilePrefs, credentials } = saved('b@example.test');
  assert.deepEqual([externalId, roleId, profilePrefs, credentials], ['E-9', TRAINER, {}, {}], 'nothing that only filled a form in');
});

test('a new person with a group is in it and on its sessions, and the answer shows the group', async () => {
  const { projectParticipant: { id, group } } = await done('add', add({}, ' Red '));
  assert.deepEqual([groupsOf(id), sessionsOf(id)], [[RED], ['1 scheduled group', '2 scheduled group']]);
  assert.deepEqual(group.map(({ group: { groupName } }) => groupName), ['Red']);
  const other = await done('add', add({ email: 'c@example.test' }, 'Blue'));
  assert.deepEqual(other.projectParticipant.group.map(({ group: { groupName } }) => groupName), ['Blue'], 'made when the project has none of that name');
  assert.deepEqual([store.tables.groups.length, sessionsOf(other.projectParticipant.id)], [2, []]);
});

test('an address and a group\'s name are looked up at home: the same ones elsewhere are others', async () => {
  store.tables.groups.push({ id: 9, groupName: 'Blue', projectId: 11 });
  const { projectParticipant } = await done('add', add({ email: 'pelsewhere@example.test' }, 'Blue'));
  const [foreign, own] = store.tables.participants.filter(({ email }) => email === 'pelsewhere@example.test');
  assert.deepEqual([foreign.id, foreign.firstName, own.sub_organization, projectParticipant.participantId], ['p-elsewhere', 'P', 1, own.id]);
  const [inGroup] = groupsOf(projectParticipant.id);
  assert.equal(store.tables.groups.find(({ id }) => id === inGroup).projectId, 10);
});

test('whoever comes back is enrolled again, and what was recorded stays', async () => {
  const { wasExisting, projectParticipant } = await done('add', add({ email: 'P503@example.test', notes: 'other' }, 'Red'));
  assert.deepEqual([wasExisting, projectParticipant.id, enrolments(`p-${GONE}`)], [true, GONE, [[GONE, 'active']]]);
  assert.deepEqual([sessionsOf(GONE), saved('p503@example.test').notes], [['1 present group', '2 scheduled group'], 'kept']);
});

test('a new person is saved with their group, or not at all', async () => {
  const steps = stepsOfTransactions(store.db);
  await done('add', add({}, 'Red'));
  assert.equal(steps.length, 1);
  const before = structuredClone([store.tables.participants, store.tables.project_participants]);
  store.db.event_attendees.createMany = async () => { throw new Error('the database stopped'); };
  await assert.rejects(send('add', add({ email: 'd@example.test' }, 'Red')), /the database stopped/);
  assert.deepEqual([store.tables.participants, store.tables.project_participants], before, 'so they can be added again');
});

test('a new person: what is wrong is said of the field, all of it at once', async () => {
  for (const [body, says] of [
    [add({ firstName: '', lastName: undefined }), 'The first name is missing. The last name is missing'],
    [add({ email: '   ' }), 'The email address is missing'],
    [add({ email: ['a@example.test'] }), 'The email address can\'t be read'],
    [add({ notes: 'n'.repeat(5001) }), 'The note is longer than 5000 characters'],
    [{ projectId: 10 }, 'The form is missing'],
    [{ projectId: 10, newParticipant: { group: 'Red' } }, 'The person is missing'],
    [{ ...add(), projectId: 'x' }, 'The project\'s number isn\'t a number'],
    [{ ...add(), projectId: 11 }, 'Cannot create participant: project must be linked to a training recipient']
  ]) assert.deepEqual(await refused('add', body), [400, says]);
  assert.deepEqual(await refused('add', { ...add(), projectId: 90 }), [404, 'Cannot find the project or you don\'t have access to it']);
  assert.deepEqual(await refused('add', add({ email: 'p501@example.test' })), [409, 'P 501 is already enrolled in this project.']);
});

/** What the database says when somebody has it already */
const taken = (...target) => Object.assign(new Error('Unique constraint failed'), { code: 'P2002', meta: { target } });

test('a refusal of the database says which of the two is taken', async () => {
  const EMAIL = 'A participant with this email address already exists in this organization.';
  const EXTERNAL = 'A participant with this external ID already exists for this client.';
  for (const [target, says] of [[['email', 'sub_organization'], EMAIL], [['externalId', 'trainingRecipientId'], EXTERNAL]]) {
    store.db.participants.create = async () => { throw taken(...target); };
    store.db.participants.update = store.db.participants.create;
    store.db.participants.createMany = store.db.participants.create;
    assert.deepEqual(await refused('add', add()), [409, says]);
    assert.deepEqual(await refused('change', { participantId: `p-${ANN}`, updates: { lastName: 'Other' } }), [400, says]);
    const { data } = await done('importing', { projectId: 10, participants: [{ firstName: 'A', lastName: 'B', email: 'x@example.test' }] });
    assert.deepEqual(data.errors, [{ email: 'x@example.test', error: says }]);
  }
  store.db.project_participants.create = async () => { throw taken('projectId', 'participantId'); };
  store.tables.project_participants.length = 0;
  assert.deepEqual(await refused('add', add({ email: 'p501@example.test' })), [409, 'This person is already enrolled in this project.']);
  store.db.project_participants.create = async () => { throw taken('somethingElse'); };
  await assert.rejects(send('add', add({ email: 'p501@example.test' })), /Unique constraint/);
  store.db.project_participants.create = async () => { throw Object.assign(taken('email'), { code: 'P2003' }); };
  await assert.rejects(send('add', add({ email: 'p501@example.test' })), { code: 'P2003' }, 'another fault is no answer');
});

// ---------- several people, and out again ----------

test('people of the organization into a project: as the window sends them, as a record, or the key', async () => {
  const record = { id: 900, participant: { id: `p-${GONE}`, firstName: 'P', role: { id: LEARNER } } };
  for (const one of [record, { id: `p-${GONE}`, firstName: 'P' }, `p-${GONE}`]) {
    store.tables.project_participants.find(({ id }) => id === GONE).status = 'removed';
    await done('addMany', { projectId: '10', newParticipants: [one] });
    assert.deepEqual(enrolments(`p-${GONE}`), [[GONE, 'active']]);
  }
  for (const [newParticipants, says] of [[[], 'The list of people is empty'], [undefined, 'The list of people is missing'], [[null], 'The list of people can\'t be read: a person is missing'], [['a b'], 'The list of people can\'t be read: a person can\'t be read'], [Array(501).fill('p-1'), 'The list of people has more than 500 in it']]) {
    assert.deepEqual(await refused('addMany', { projectId: 10, newParticipants }), [400, says]);
  }
  assert.equal((await done('addMany', { projectId: 10, newParticipants: ['p-elsewhere'] })).stats.total, 0);
  assert.deepEqual(enrolments('p-elsewhere'), [[591, 'active']], 'somebody of another organization is left out');
});

test('out of a project: one, or several with and without the project', async () => {
  await done('takeOut', { participantId: String(ANN) });
  assert.deepEqual(enrolments(`p-${ANN}`), [[ANN, 'removed']]);
  assert.equal((await done('takeOutMany', { participantIds: [BEN, String(BEN)], projectId: 10 })).count, 1);
  assert.deepEqual(enrolments(`p-${BEN}`), [[BEN, 'removed']]);
  store.tables.project_participants.find(({ id }) => id === ANN).status = 'active';
  await done('takeOutMany', { participantIds: [ANN] });
  assert.deepEqual(enrolments(`p-${ANN}`), [[ANN, 'removed']]);
  for (const [participantIds, says] of [[[], 'The list of participants is empty'], [[ANN, 'p-501'], 'The list of participants can\'t be read: a participant\'s number isn\'t a number']]) assert.deepEqual(await refused('takeOutMany', { participantIds, projectId: 10 }), [400, says]);
  for (const body of [{ participantIds: [BEN, 591] }, { participantIds: [BEN], projectId: 90 }]) assert.equal((await refused('takeOutMany', body))[0], 404);
});

// ---------- changing somebody ----------

const change = (updates, participantId = `p-${ANN}`) => done('change', { participantId, updates });
const ann = () => store.tables.participants[0];

test('a change holds only what was sent; the rest stays', async () => {
  const before = structuredClone(ann());
  await change({ tag: 'SOUTH' });
  assert.deepEqual([ann().tag, ann().updatedby], ['SOUTH', 'user_a']);
  for (const field of Object.keys(before).filter((name) => !['tag', 'updatedby', 'lastUpdated'].includes(name))) assert.deepEqual(ann()[field], before[field], field);
  for (const [updates, field, value] of [[{ tag: '' }, 'tag', null], [{ tag: null }, 'tag', null], [{ participantStatus: 'inactive' }, 'participantStatus', 'inactive'], [{ role: { id: TRAINER, title: 'Role' } }, 'roleId', TRAINER], [{ role: null }, 'roleId', null], [{ notes: null }, 'notes', null]]) {
    await change(updates);
    assert.equal(ann()[field], value, JSON.stringify(updates));
  }
  await change({ firstName: 'Ann', lastName: 'Other', email: ann().email, participantStatus: null, participantType: null, notes: 'typed' }); // the page of a client
  assert.deepEqual([ann().firstName, ann().lastName, ann().participantType, ann().notes, ann().tag], ['Ann', 'Other', null, 'typed', null]);
});

test('a changed address is saved as the other ways in save it, so that the person is found again', async () => {
  await change({ email: ' Ann.New@Example.test ' });
  assert.equal(ann().email, 'ann.new@example.test');
  ann().email = 'Before@Example.test';
  await change({ email: 'Before@Example.test', lastName: 'Same' });
  assert.equal(ann().email, 'Before@Example.test', 'one that stays as it is isn\'t touched');
});

test('who somebody is can\'t be emptied, and a changed text has its limit', async () => {
  const at = (updates) => refused('change', { participantId: `p-${ANN}`, updates });
  for (const nothing of ['', null, '  ']) assert.deepEqual(await at({ firstName: nothing, email: nothing, tag: 'NEW' }), [400, 'The first name is missing. The email address is missing']);
  assert.deepEqual(await at({ lastName: '' }), [400, 'The last name is missing'], 'a line of the table sends only what was typed');
  for (const [field, max, what] of [['firstName', 100, 'The first name'], ['lastName', 100, 'The last name'], ['email', 255, 'The email address'], ['tag', 100, 'The tag'], ['notes', 5000, 'The note'], ['externalId', 100, 'The external ID'], ['participantType', 50, 'The type']]) {
    await change({ [field]: 'x'.repeat(max) });
    assert.deepEqual(await at({ [field]: 'x'.repeat(max + 1) }), [400, `${what} is longer than ${max} characters`]);
  }
  ann().notes = 'n'.repeat(9000);
  await change({ notes: ann().notes, lastName: 'Renamed' });
  assert.deepEqual([ann().notes.length, ann().lastName], [9000, 'Renamed'], 'one saved before there were limits stays');
  Object.assign(ann(), { firstName: ' P ', lastName: '' });
  await change({ firstName: ' P ', lastName: '', tag: 'NEW' });
  assert.deepEqual([ann().firstName, ann().lastName, ann().tag], [' P ', '', 'NEW'], 'so does a name');
  assert.deepEqual(await refused('change', { participantId: `p-${ANN}` }), [400, 'The change is missing']);
});

test('a role for several: null means none, and nothing sent is a mistake', async () => {
  const people = [`p-${ANN}`, `p-${BEN}`, `p-${ANN}`];
  const roles = () => store.tables.participants.slice(0, 2).map(({ roleId }) => roleId);
  assert.equal((await done('toRole', { participantIds: people, roleId: String(TRAINER) })).updatedCount, 2);
  assert.deepEqual(roles(), [TRAINER, TRAINER]);
  for (const [roleId, says] of [[undefined, 'The role\'s number is missing'], ['', 'The role\'s number is missing'], ['x', 'The role\'s number isn\'t a number']]) assert.deepEqual(await refused('toRole', { participantIds: people, roleId }), [400, says]);
  await done('toRole', { participantIds: people, roleId: null });
  assert.deepEqual(roles(), [null, null]);
});

test('a group for several: null means out of all of them, and nothing sent is a mistake', async () => {
  assert.equal((await done('toGroup', { participantIds: [ANN, String(BEN)], groupId: String(RED), projectId: 10 })).assignedCount, 1);
  assert.deepEqual([groupsOf(BEN), sessionsOf(BEN)], [[RED], ['1 scheduled group', '2 scheduled group']]);
  for (const groupId of [undefined, '']) assert.deepEqual(await refused('toGroup', { participantIds: [ANN], groupId, projectId: 10 }), [400, 'The group\'s number is missing']);
  await done('toGroup', { participantIds: [ANN, BEN], groupId: null, projectId: 10 });
  assert.deepEqual([groupsOf(ANN), groupsOf(BEN)], [[], []]);
  assert.equal((await send('toGroup', { participantIds: Array.from({ length: 501 }, () => ANN), groupId: RED, projectId: 10 })).statusCode, 200, 'a whole project can be larger than other lists');
});

test('a note: emptied on purpose, and otherwise it stays', async () => {
  const note = () => store.tables.project_participants[0].note;
  await done('note', { projectParticipantId: ANN });
  assert.equal(note(), 'kept');
  assert.equal((await done('note', { projectParticipantId: String(ANN), note: 'typed' })).data.note, 'typed');
  assert.deepEqual(await refused('note', { projectParticipantId: ANN, note: 'n'.repeat(2001) }), [400, 'The note is longer than 2000 characters']);
  await done('note', { projectParticipantId: ANN, note: '' });
  assert.equal(note(), null);
});

test('deleting a person needs their key, in the address', async () => {
  for (const [participantId, says] of [[undefined, 'The participant is missing'], ['../x', 'The participant can\'t be read']]) assert.deepEqual(await refused('erase', undefined, { method: 'DELETE', query: { participantId } }), [400, says]);
  assert.equal((await refused('erase', undefined, { method: 'DELETE', query: { participantId: 'p-elsewhere' } }))[0], 404);
  await done('erase', undefined, { method: 'DELETE', query: { participantId: `p-${BEN}` } });
  assert.deepEqual([!!store.tables.participants[1].deletedAt, store.tables.participants[1].deletedBy], [true, 'user_a']);
});

// ---------- a file ----------

// A row as the import window makes it from a file
const row = (name, more) => ({ firstName: name, lastName: 'Person', email: `${name}@Example.test`, middleName: '', tag: '', roleId: 'participant', participantType: 'student', participantStatus: 'active', notes: '', profilePrefs: {}, credentials: {}, toolAccess: null, ...more });

test('a row of a file is saved as it was written', async () => {
  const toolAccess = { tool: 'CRM', username: 'ann', accessCode: '0012', toolType: 'crm', toolUrl: '', toolDescription: '' };
  const { data } = await done('importing', { projectId: 10, participants: [row('ann', { middleName: 'M', tag: 'NORTH', roleId: TRAINER, notes: 'n'.repeat(6000), externalId: 'E-1', derpartement: 'Sales', toolAccess })] });
  assert.deepEqual(data.errors, []);
  const { firstName, middleName, tag, roleId, notes, externalId, derpartement, participantType, createdBy } = saved('ann@example.test');
  assert.deepEqual([firstName, middleName, tag, roleId, notes.length, externalId, derpartement, participantType, createdBy], ['ann', 'M', 'NORTH', TRAINER, 6000, 'E-1', 'Sales', 'student', 'csv-import']);
  const { tool, username, accessCode, toolType, toolUrl } = store.tables.toolAccesses[0];
  assert.deepEqual([tool, username, accessCode, toolType, toolUrl], ['CRM', 'ann', '0012', 'crm', null]);
});

test('a row that is wrong says why, and the others are imported', async () => {
  const { data } = await done('importing', { projectId: 10, participants: [row('ann'), row('ben', { firstName: '' }), row('cas', { email: ' ' }), row('dan', { lastName: undefined, email: undefined }), row('eve', { tag: 5 }), row('fay')] });
  assert.deepEqual(data.errors, [
    { email: 'ben@Example.test', error: 'The first name is missing.' },
    { email: ' ', error: 'The email address is missing.' },
    { error: 'The last name is missing. The email address is missing.' },
    { email: 'eve@Example.test', error: 'The tag can\'t be read.' }
  ].map((one) => ({ email: undefined, ...one })));
  assert.deepEqual(data.imported.map(({ email }) => email), ['ann@example.test', 'fay@example.test']);
  assert.deepEqual([data.summary.total, data.summary.successful, data.summary.failed], [6, 2, 4]);
});

test('a file: who is known gets the tag of the file, and the rest stays; who is wrong takes no place of the plan', async () => {
  const before = structuredClone(store.tables.participants[0]);
  await done('importing', { projectId: 10, participants: [row('P501', { lastName: 'Other', tag: 'SOUTH', notes: 'other' })] });
  assert.deepEqual(store.tables.participants[0], { ...before, tag: 'SOUTH' });
  store.tables.sub_organizations = [{ id: 1, organizationId: 'org-a' }];
  store.tables.subscriptions = [{ id: 'sub-a', organizationId: 'org-a', planId: 'essential', status: 'active', customLimits: { maxParticipants: 4 } }];
  invalidateSubscriptionCache('org-a');
  const { data } = await done('importing', { projectId: 10, participants: [row('ann'), row('ben', { firstName: '' }), row('cas', { tag: 5 })] });
  assert.deepEqual([data.summary.successful, data.summary.failed], [1, 2], 'three are in a project, and there is room for one more');
});

test('a file without a project, without people, or for the project of another organization', async () => {
  for (const [body, status, says] of [
    [{ participants: [row('ann')] }, 400, 'The project\'s number is missing'],
    [{ projectId: 10, participants: [] }, 400, 'The list of people is empty'],
    [{ projectId: 10, participants: 'ann' }, 400, 'The list of people can\'t be read'],
    [{ projectId: 90, participants: [row('ann')] }, 404, 'Project not found']
  ]) assert.deepEqual(await refused('importing', body), [status, says]);
});
