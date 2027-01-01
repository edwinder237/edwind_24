// Run with: node --test tests/unit/recipientRequests.test.mjs
// The training recipients: what their forms send is saved as it was, and deleting one takes its own people along.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { twoOrganizations, OWN_CONTEXT, SHIFT } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.WORKOS_API_KEY = process.env.STRIPE_SECRET_KEY = 'made-up'; // not a real one, and nothing leaves this machine
globalThis.fetch = async () => { throw new Error('no test reaches the network'); };
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref(); // no cache keeps this file running
let store;
useAsSharedClient(() => store);
test.beforeEach((t) => { for (const name of ['log', 'warn', 'error']) t.mock.method(console, name, () => {}); store = createSchemaDb(twoOrganizations()); });

const call = async (name, method, { query, body, orgContext = OWN_CONTEXT } = {}) => {
  const { default: route } = await import(`../../src/pages/api/training-recipients/${name}.js`);
  const { statusCode, body: answer } = await callRoute(route, method, { query, body, orgContext });
  return [statusCode, answer];
};
const rows = (table) => store.tables[table];
const row = (table, id) => rows(table).find((one) => one.id === id);
const PLACE = { place_id: 'p', formatted_address: '1 Example Street', photos: [{ height: 1 }] };
// The form of a new project sends every field, most of them empty, and a sub-organization the route chooses itself
const FORM = { name: ' New one ', contactPerson: '', email: 'a@example.test', phone: '', industry: '', address: '', website: '', description: 'Words', location: PLACE, img: '', sub_organizationId: 1001 };

test('a new one: as the form sends it, in the sub-organization somebody works in', async () => {
  const orgContext = { ...OWN_CONTEXT, selectedSubOrganizationId: 1002 };
  for (const [name, expected] of [['create', { location: JSON.stringify(PLACE), img: null }], ['createOrFind', {}]]) {
    store = createSchemaDb(twoOrganizations());
    const [status, { trainingRecipient }] = await call(name, 'POST', { body: FORM, orgContext });
    assert.equal(status, 201, name);
    const { name: saved, contactPerson, email, description, sub_organizationId, createdBy, location, img } = row('training_recipients', trainingRecipient.id);
    assert.deepEqual([saved, contactPerson, email, description, sub_organizationId, createdBy], ['New one', null, 'a@example.test', 'Words', 1002, OWN_CONTEXT.userId], name);
    if (expected.location) assert.deepEqual({ location, img }, expected);
    const again = await call(name, 'POST', { body: { name: 'New one' }, orgContext });
    assert.deepEqual([again[0], again[1].trainingRecipient?.id], name === 'create' ? [409, undefined] : [200, trainingRecipient.id]);
  }
});

test('what can\'t be read makes and changes nothing', async () => {
  const before = structuredClone(store.tables);
  for (const name of [undefined, null, '', '  ']) for (const route of ['create', 'createOrFind']) assert.deepEqual([(await call(route, 'POST', { body: { name } }))[0], (await call(route, 'POST', { body: { name } }))[1].error], [400, 'The name is missing']);
  for (const wrong of [{ name: { x: 1 } }, { email: ['a'] }, { location: 'a street' }, { status: 5 }]) assert.equal((await call('update', 'PUT', { body: { id: 1101, name: 'N', ...wrong } }))[0], 400, JSON.stringify(wrong));
  for (const query of [{}, { id: '1101', limit: '0' }, { id: '1101', limit: '101' }, { id: '1101', offset: '-1' }]) assert.equal((await call('fetchActivity', 'GET', { query }))[0], 400, JSON.stringify(query));
  assert.deepEqual(store.tables, before);
});

test('the form of an existing one sends back the whole record: only its own fields are saved, and an emptied one is empty', async () => {
  const [, all] = await call('fetchAll', 'GET');
  const shown = all.find(({ id }) => id === 1101);
  const { projects, project_participants: enrolled, sub_organization: part } = shown;
  assert.ok(projects && enrolled && part, 'the list has more than the form');
  Object.assign(row('training_recipients', 1101), { phone: '1', notes: 'Kept' });
  const [status] = await call('update', 'PUT', { body: { ...shown, name: 'Renamed', phone: '', notes: undefined, location: PLACE, sub_organizationId: 1002, createdBy: 'somebody else', deletedAt: '2027-01-01' } });
  assert.equal(status, 200);
  const { name, phone, notes, location, sub_organizationId, createdBy, deletedAt, updatedBy } = row('training_recipients', 1101);
  assert.deepEqual([name, phone, notes, location, sub_organizationId, updatedBy], ['Renamed', null, 'Kept', JSON.stringify(PLACE), 1001, OWN_CONTEXT.userId]);
  assert.notEqual(createdBy, 'somebody else');
  assert.ok(!deletedAt);
  // A picture that is kept as the picture itself is sent back as it is
  assert.equal((await call('update', 'PUT', { body: { id: 1101, name: 'Renamed', img: `data:image/png;base64,${'A'.repeat(200_000)}` } }))[0], 200);
  assert.equal(row('training_recipients', 1101).img.length, 200_022);
});

test('deleting one: its own people go along, and a project, also a deleted one, whoever\'s it is, keeps it', async () => {
  const project = { ...rows('projects').find(({ id }) => id < SHIFT), id: 1399, trainingRecipientId: 1102 };
  const person = rows('participants').find(({ sub_organization: part }) => part < SHIFT);
  rows('participants').push({ ...person, id: 'own-there', trainingRecipientId: 1102, deletedAt: null }, { ...person, id: 'own-gone', trainingRecipientId: 1102, deletedAt: new Date(0), deletedBy: 'earlier' });
  const others = structuredClone(rows('participants').filter(({ trainingRecipientId }) => trainingRecipientId !== 1102));
  const foreign = { sub_organizationId: 1001 + SHIFT };
  for (const change of [{ deletedAt: null }, { deletedAt: new Date(0) }, { deletedAt: null, ...foreign }]) {
    store.tables.projects = [...rows('projects').filter(({ id }) => id !== 1399), { ...project, ...change }];
    const [status, { error }] = await call('delete', 'DELETE', { body: { id: 1102 } });
    assert.deepEqual([status, error], [400, 'Cannot delete training recipient. It has 1 associated project(s). Please remove or reassign projects first.']);
    assert.equal(row('participants', 'own-there').deletedAt, null);
  }
  store.tables.projects = rows('projects').filter(({ id }) => id !== 1399);
  // When its own record can't be marked, its people aren't either
  const { update } = store.db.training_recipients;
  store.db.training_recipients.update = async () => { throw new Error('made up'); };
  assert.ok((await call('delete', 'DELETE', { body: { id: 1102 } }).catch(() => [500]))[0] >= 500);
  assert.equal(row('participants', 'own-there').deletedAt, null);
  store.db.training_recipients.update = update;
  const [status, answer] = await call('delete', 'DELETE', { body: { id: 1102 } });
  assert.deepEqual([status, answer.deletedParticipants], [200, 1]);
  const { status: state, deletedBy } = row('training_recipients', 1102);
  assert.deepEqual([state, deletedBy, row('participants', 'own-there').deletedBy, row('participants', 'own-gone').deletedBy], ['deleted', OWN_CONTEXT.userId, OWN_CONTEXT.userId, 'earlier']);
  assert.deepEqual(rows('participants').filter(({ trainingRecipientId }) => trainingRecipientId !== 1102), others);
});

test('who is listed for a training recipient stays listed, also when their own record is another organization\'s', async () => {
  const visitor = rows('participants').find(({ sub_organization: part }) => part > SHIFT);
  const counted = async () => (await Promise.all(['fetchAll', 'fetchTrainingRecipients'].map(async (name) => (await call(name, 'GET'))[1].find(({ id }) => id === 1101)._count))).map(({ projects, participants }) => [projects, participants]);
  const before = await counted();
  Object.assign(visitor, { trainingRecipientId: 1101, middleName: 'Not shown', derpartement: 'Not shown' });
  Object.assign(rows('projects').find(({ id }) => id > SHIFT), { trainingRecipientId: 1101 });
  assert.deepEqual(await counted(), [[before[0][0] + 1, before[0][1]], [before[1][0] + 1, before[1][1] + 1]], 'and the numbers in the lists are the ones of today');
  const [, { participants }] = await call('fetch-participants', 'GET', { query: { trainingRecipientId: '1101' } });
  const shown = participants.find(({ id }) => id === visitor.id);
  assert.deepEqual([shown.email, shown.middleName, shown.department, shown.trainingRecipientName, shown.role, shown.roleId], [visitor.email, null, null, null, 'Participant', null]);
  const [, { data }] = await call('fetchActivity', 'GET', { query: { id: '1101', limit: '100' } });
  assert.ok(data.activities.some(({ id }) => id === `participant-added-${visitor.id}`));
  const [, { data: first }] = await call('fetchActivity', 'GET', { query: { id: '1101', limit: '1', offset: '1' } });
  assert.deepEqual([first.activities.map(({ id }) => id), first.pagination.limit], [[data.activities[1].id], 1]);
});
