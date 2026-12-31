// Run with: node --test tests/unit/instructorAddress.test.mjs
// An address that can't be used for an instructor gets one and the same answer, whoever has it, and whether
// an instructor is added or changed. The answer names nobody.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { OWN_CONTEXT, SHIFT, twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
// None is real, and nothing leaves this machine
for (const name of ['WORKOS_API_KEY', 'STRIPE_SECRET_KEY']) process.env[name] = 'made-up-for-this-test';
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref(); // no cache keeps this file running
let store;
useAsSharedClient(() => store);
const { createScopedDb } = await import('../../src/lib/api/scopedDb.js');
const { default: createInstructor } = await import('../../src/pages/api/instructors/createInstructor.js');
const { default: updateInstructor } = await import('../../src/pages/api/instructors/updateInstructor.js');

const people = () => store.tables.instructors;
const addressOf = (id) => people().find((one) => one.id === id).email;

function reset() {
  store = createSchemaDb(twoOrganizations());
  // As the real database: an address is unique when a record is changed too
  const { update } = store.db.instructors;
  store.db.instructors.update = async (args) => {
    if (people().some(({ id, email }) => email === args.data.email && id !== args.where.id)) throw Object.assign(new Error('taken'), { code: 'P2002', meta: { target: ['email'] } });
    return update(args);
  };
}

async function send(route, method, body) {
  const res = makeRes();
  await route[method]({ method, url: '/', query: {}, body, headers: {}, orgContext: structuredClone(OWN_CONTEXT), db: createScopedDb(OWN_CONTEXT) }, res)
    .catch((error) => { Object.assign(res, { statusCode: error.statusCode ?? 500, body: { error: error.message } }); });
  return { status: res.statusCode, body: res.body };
}

test('an address that is taken gets the same answer, whoever has it', async (t) => {
  t.mock.method(console, 'error', () => {});
  reset();
  people().find(({ id }) => id === 1503).deletedAt = new Date();
  const before = structuredClone(people());
  const answers = [];
  for (const id of [1502, 1503, 1501 + SHIFT]) { // their own, one they deleted, and one of another organization
    const email = addressOf(id);
    answers.push(await send(createInstructor, 'POST', { firstName: 'N', lastName: 'N', email }), await send(updateInstructor, 'PUT', { id: 1501, firstName: 'New', email }));
  }
  for (const answer of answers) assert.deepEqual(answer, answers[0]);
  assert.deepEqual([answers[0].status, answers[0].body.error ?? answers[0].body.message], [400, 'This email can\'t be used for an instructor here. Use another one.']);
  assert.deepEqual(people(), before);
});

test('a free address, and their own, can be used', async () => {
  reset();
  assert.equal((await send(createInstructor, 'POST', { firstName: 'N', lastName: 'N', email: 'free@example.test' })).status, 201);
  assert.equal((await send(updateInstructor, 'PUT', { id: 1501, firstName: 'New', email: addressOf(1501) })).status, 200);
  assert.equal(people().find(({ id }) => id === 1501).firstName, 'New');
});
