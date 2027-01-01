// Run with: node --test tests/unit/deletedNames.test.mjs
// A role of participants or a tool that was deleted is only switched off. Adding one with its name brings it back with
// what was typed now, in the same sub-organization only. People's tool logins aren't touched by it.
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
test.beforeEach((t) => { for (const name of ['log', 'warn', 'error']) t.mock.method(console, name, () => {}); reset(); });

let store;
useAsSharedClient(() => store);
const KINDS = {
  role: { table: 'sub_organization_participant_role', path: 'participant-roles', field: 'title', text: 'description', old: 1901 },
  tool: { table: 'organization_tools', path: 'organization-tools', field: 'name', text: 'toolDescription', old: 1911 }
};
const BY = { createdBy: 'somebody', updatedBy: null, createdAt: new Date(0), updatedAt: new Date(0) };
function reset() {
  const tables = twoOrganizations();
  for (const { table, field, text, old } of Object.values(KINDS)) {
    tables[table].push(
      { id: old, [field]: 'Coach', [text]: 'Old words', sub_organizationId: 1001, isActive: false, ...BY },
      { id: old + 1, [field]: 'Used', [text]: null, sub_organizationId: 1001, isActive: true, ...BY },
      { id: old + SHIFT, [field]: 'Of another', [text]: 'Theirs', sub_organizationId: 1001 + SHIFT, isActive: false, ...BY }
    );
  }
  tables.organization_tools.find(({ id }) => id === KINDS.tool.old).toolUrl = 'https://old.example.test';
  // A login for the deleted tool, one that was deleted itself, and a course of the deleted role
  const login = tables.toolAccesses[0];
  tables.toolAccesses.push(
    { ...login, id: 1921, tool: 'Coach', organizationToolId: KINDS.tool.old, isActive: true },
    { ...login, id: 1922, tool: 'Coach', organizationToolId: KINDS.tool.old, isActive: false }
  );
  tables.course_participant_roles.push({ ...tables.course_participant_roles[0], id: 1923, roleId: KINDS.role.old });
  store = createSchemaDb(tables);
}
const route = async (path) => (await import(`../../src/pages/api/${path}.js`)).default;
const routes = { role: [await route('participant-roles/index'), await route('participant-roles/[id]')], tool: [await route('organization-tools/index'), await route('organization-tools/[id]')] };
const ensure = await route('participant-roles/ensure-default');
const add = (kind, body) => callRoute(routes[kind][0], 'POST', { body, orgContext: OWN_CONTEXT });
const change = (kind, id, body) => callRoute(routes[kind][1], 'PUT', { query: { id: String(id) }, body, orgContext: OWN_CONTEXT });

for (const [kind, { table, field, text, old }] of Object.entries(KINDS)) {
  const rows = () => store.tables[table];
  const row = (id) => rows().find((one) => one.id === id);

  test(`a deleted ${kind} that is added again is back, with what was typed now`, async () => {
    const [count, others, hanging] = [rows().length, structuredClone(rows().filter(({ id }) => id !== old)), structuredClone([store.tables.toolAccesses, store.tables.course_participant_roles])];
    const { statusCode, body } = await add(kind, { [field]: ' Coach ', [text]: 'New words' });
    assert.deepEqual([statusCode, body.id, body[field], body[text], body.isActive], [201, old, 'Coach', 'New words', true]);
    assert.deepEqual([row(old).isActive, row(old)[text], row(old).updatedBy, row(old).createdBy, rows().length], [true, 'New words', OWN_CONTEXT.userId, 'somebody', count]);
    assert.deepEqual(rows().filter(({ id }) => id !== old), others, 'and nothing else is changed');
    assert.deepEqual([store.tables.toolAccesses, store.tables.course_participant_roles], hanging, 'no login comes back');
    // And now the name is taken
    const again = await add(kind, { [field]: 'Coach' });
    assert.deepEqual([again.statusCode, row(old)[text]], [409, 'New words']);
    assert.match(again.body.error, /already exists/);
  });

  test(`a deleted ${kind}: what isn't typed now is empty`, async () => {
    assert.equal((await add(kind, { [field]: 'Coach' })).statusCode, 201);
    assert.deepEqual([row(old)[text], row(old).toolUrl ?? null], [null, null]);
  });

  test(`a deleted ${kind} of another sub-organization stays deleted`, async () => {
    for (const [name, body] of [['Coach', { sub_organizationId: 1002 }], ['Of another', {}]]) {
      const { statusCode, body: made } = await add(kind, { [field]: name, ...body });
      assert.deepEqual([statusCode, [old, old + SHIFT].includes(made.id)], [201, false], name);
    }
    assert.deepEqual([row(old).isActive, row(old + SHIFT).isActive, row(old + SHIFT)[text]], [false, false, 'Theirs']);
  });

  test(`the name of a ${kind} is free in the other sub-organization of the same organization, whoever uses it or deleted it there`, async () => {
    const first = structuredClone(rows().filter(({ sub_organizationId: part }) => part === 1001));
    const ids = {};
    for (const name of ['Coach', 'Used']) {
      const { statusCode, body } = await add(kind, { [field]: name, [text]: 'In the second', sub_organizationId: 1002 });
      assert.deepEqual([statusCode, body.sub_organizationId, row(body.id).sub_organizationId], [201, 1002, 1002], name);
      assert.ok(!first.some(({ id }) => id === body.id), 'one of its own');
      ids[name] = body.id;
      assert.equal((await add(kind, { [field]: name, sub_organizationId: 1002 })).statusCode, 409, 'once in each');
    }
    // Both parts have a deleted one: the one of the part that was chosen comes back
    row(ids.Coach).isActive = false;
    assert.deepEqual([(await add(kind, { [field]: 'Coach', sub_organizationId: 1002 })).body.id, row(old).isActive], [ids.Coach, false]);
    row(ids.Coach).isActive = false;
    assert.deepEqual([(await add(kind, { [field]: 'Coach', sub_organizationId: 1001 })).body.id, row(ids.Coach).isActive], [old, false]);
    row(old).isActive = false;
    assert.deepEqual(rows().filter(({ sub_organizationId: part }) => part === 1001).map(({ id, isActive, [field]: name }) => [id, isActive, name]), first.map(({ id, isActive, [field]: name }) => [id, isActive, name]));
  });

  test(`a ${kind} isn't renamed to the name of a deleted one, and the answer says what to do`, async () => {
    const before = structuredClone(rows());
    const { statusCode, body } = await change(kind, old + 1, { [field]: 'Coach' });
    assert.deepEqual([statusCode, body.error], [409, `A deleted ${kind} has this name. Choose another name, or add a new ${kind} with this name to bring the deleted one back.`]);
    assert.deepEqual(rows(), before);
    row(old).isActive = true;
    assert.match((await change(kind, old + 1, { [field]: 'Coach' })).body.error, /already exists/);
    assert.equal((await change(kind, old + 1, { [field]: 'Used' })).statusCode, 200, 'its own name');
    rows().push({ ...row(old), id: old + 2, [field]: 'Only there', sub_organizationId: 1002 });
    assert.equal((await change(kind, old + 1, { [field]: 'Only there' })).statusCode, 200, 'each sub-organization has its own names');
  });

  test(`a ${kind} that somebody else brings back at the same moment`, async () => {
    const answers = await Promise.all([add(kind, { [field]: 'Coach', [text]: 'One' }), add(kind, { [field]: 'Coach', [text]: 'Two' })]);
    assert.deepEqual(answers.map(({ statusCode }) => statusCode).sort(), [201, 409]);
    assert.equal(row(old)[text], answers.find(({ statusCode }) => statusCode === 201).body[text]);
  });
}

test('the role that everybody starts with comes back too, when it was deleted', async () => {
  const { table, old } = KINDS.role;
  for (const row of store.tables[table].filter(({ sub_organizationId }) => sub_organizationId === 1001)) row.isActive = false;
  Object.assign(store.tables[table].find(({ id }) => id === old), { title: 'Learner' });
  const count = store.tables[table].length;
  const ask = () => callRoute(ensure, 'POST', { orgContext: { ...OWN_CONTEXT, subOrganizationIds: [1001] } });
  const { statusCode, body } = await ask();
  assert.deepEqual([statusCode, body.created, body.role.id, body.role.isActive, store.tables[table].length], [201, true, old, true, count]);
  assert.equal(store.tables[table].find(({ id }) => id === old).isActive, true);
  assert.deepEqual([(await ask()).body.created], [false]);
});
