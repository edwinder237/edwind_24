// Run with: node --test tests/unit/subOrganizationDelete.test.mjs
// Deleting a sub-organization takes along everything that links to it, for good. So it says everything that is still in it
// (lib/organization/subOrganizationContents.js), and the schema says here what "everything" is.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { Prisma } from '@prisma/client';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, stepsOfTransactions, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { OWN_CONTEXT, twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
for (const name of ['WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'STRIPE_SECRET_KEY', 'RESEND_API_KEY']) process.env[name] = 'made_up'; // nothing leaves this machine
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref(); // no cache keeps this file running

let store;
useAsSharedClient(() => store);
const { GOES_ALONG, LEFT_IN_IT } = await import('../../src/lib/organization/subOrganizationContents.js');
const { TENANCY_FIELDS } = await import('../../src/lib/prisma/tenancy.js');
const { default: route } = await import('../../src/pages/api/organization/sub-organizations/[id].js');
const { default: ensureDefault } = await import('../../src/pages/api/participant-roles/ensure-default.js');

const MODELS = Prisma.dmmf.datamodel.models;
const clientName = (name) => name[0].toLowerCase() + name.slice(1);
/** What links to a sub-organization: [the link's name there, the model that links] */
const LINKS = MODELS.find(({ name }) => name === 'sub_organizations').fields.filter(({ isList, kind }) => isList && kind === 'object').map(({ name, type }) => [name, MODELS.find((one) => one.name === type)]);
const EMPTY = 1003;

/** Two organizations, and a sub-organization of the own one with only these rows in it */
function begin(rows = {}) {
  store = createSchemaDb(twoOrganizations());
  store.tables.sub_organizations.push({ id: EMPTY, title: 'New place', organizationId: 'own-org', createdBy: 'x', updatedby: 'x' });
  for (const [table, added] of Object.entries(rows)) (store.tables[table] ??= []).push(...added);
}
const into = (table, more = {}) => ({ id: table === 'user' || table === 'participants' ? `${table}-in-it` : 990, [TENANCY_FIELDS[table] ?? 'sub_organizationId']: EMPTY, ...more });
async function remove(id = EMPTY, orgContext = structuredClone(OWN_CONTEXT)) {
  const res = makeRes();
  try {
    await route.DELETE({ method: 'DELETE', query: { id: String(id) }, body: {}, cookies: {}, headers: {}, orgContext }, res);
  } catch (error) { return { status: error.statusCode, message: error.message }; }
  const isThere = store.tables.sub_organizations.some((one) => one.id === id);
  assert.equal(isThere, res.statusCode !== 200);
  return { status: res.statusCode, ...res.body };
}
test.beforeEach((t) => { for (const name of ['log', 'info', 'error', 'warn']) t.mock.method(console, name, () => {}); });

test('everything that links to a sub-organization in the schema blocks the deletion, or is named with a reason why it may go along', () => {
  assert.deepEqual([...Object.keys(LEFT_IN_IT), ...Object.keys(GOES_ALONG)].sort(), LINKS.map(([name]) => name).sort(),
    'something new links to a sub-organization, and deleting one would delete it: add it to src/lib/organization/subOrganizationContents.js');
  for (const [name, { fields }] of LINKS.filter(([one]) => one in LEFT_IN_IT)) {
    const has = (field) => fields.some((one) => one.name === field);
    assert.equal(Boolean(LEFT_IN_IT[name].marked), has('deletedAt'), `${name}: marked says whether it has deletedAt`);
    const { usedBy } = LEFT_IN_IT[name];
    if (!usedBy) continue;
    assert.ok(has('isActive'), `${name} can be switched off`);
    assert.deepEqual([...usedBy].sort(), fields.filter(({ isList, kind }) => isList && kind === 'object').map((field) => field.name).sort(), `${name}: everything that can use one`);
  }
  // A few models name theirs without a link. Participants are counted; of the emails that were sent only the log says so, and it stays
  const linked = new Set(LINKS.map(([, { name }]) => clientName(name)));
  assert.deepEqual(Object.keys(TENANCY_FIELDS).filter((model) => !linked.has(model)).sort(), ['email_logs', 'participants']);
});

test('one of each kind alone blocks it, and the sentence names it', async () => {
  for (const [name, model] of LINKS) {
    const table = clientName(model.name);
    begin({ [table]: [into(table, { isActive: true })] });
    const answer = await remove();
    if (name in GOES_ALONG) { assert.equal(answer.status, 200, name); continue; }
    const { one, stays } = LEFT_IN_IT[name];
    assert.equal(answer.status, 400, name);
    assert.ok(answer.message.includes(`n it: 1 ${one}.`), answer.message);
    assert.equal(answer.message.includes('first'), !stays, 'says "first" only when that helps');
  }
  begin({ participants: [into('participants')] });
  assert.equal((await remove()).message, 'This sub-organization can\'t be deleted. In it: 1 participant. The app keeps participants for your records, also deleted ones.');
});

test('a deleted record blocks it too, and is called a deleted one', async () => {
  for (const [table, one, many] of [...LINKS.filter(([name]) => LEFT_IN_IT[name]?.marked).map(([name, model]) => [clientName(model.name), LEFT_IN_IT[name].one, LEFT_IN_IT[name].many]), ['participants', 'participant', 'participants']]) {
    begin({ [table]: [into(table, { deletedAt: new Date(0) })] });
    const { status, message } = await remove();
    assert.deepEqual([status, message], [400, `This sub-organization can't be deleted. In it: 1 deleted ${one}. The app keeps ${many} for your records, also deleted ones.`]);
  }
});

test('several at once are all named', async () => {
  begin({
    projects: [into('projects', { id: 991 }), into('projects', { id: 992 }), into('projects', { id: 993, deletedAt: new Date(0) })],
    curriculums: [into('curriculums')], participants: [into('participants', { deletedAt: new Date(0) })]
  });
  const { message, counts, unlisted } = await remove();
  assert.equal(message, 'This sub-organization can\'t be deleted. In it: 1 deleted participant, 2 projects, 1 deleted project and 1 curriculum. The app keeps participants and projects for your records, also deleted ones.');
  assert.deepEqual([counts.projects, unlisted.projects, counts.participants, unlisted.participants], [2, 1, 0, 1]);
  begin({ curriculums: [into('curriculums')], user: [into('user', { isActive: true })] });
  assert.equal((await remove()).message, 'This sub-organization can\'t be deleted yet. Still in it: 1 curriculum and 1 user. Move, delete or switch off what is left first.');
});

test('a new one can be deleted again, also with what the app puts in by itself', async () => {
  begin();
  assert.equal((await remove()).status, 200);
  const withDefaultRole = async () => {
    begin();
    const res = makeRes();
    await ensureDefault.POST({ body: {}, orgContext: { ...structuredClone(OWN_CONTEXT), subOrganizationIds: [EMPTY], selectedSubOrganizationId: EMPTY } }, res);
    assert.equal(res.statusCode, 201);
    return store.tables.sub_organization_participant_role.find((role) => role.sub_organizationId === EMPTY);
  };
  await withDefaultRole();
  assert.equal((await remove()).status, 200);
  // Once somebody changed it or uses it, it is theirs
  for (const use of [
    (role) => { role.updatedBy = 'own-user'; },
    (role) => { store.tables.participants[0].roleId = role.id; },
    (role) => { store.tables.course_participant_roles[0].roleId = role.id; },
    (role) => { store.tables.module_participant_roles[0].roleId = role.id; }
  ]) {
    use(await withDefaultRole());
    assert.match((await remove()).message, /Still in it: 1 participant role\./);
  }
});

test('roles, topics and tools that are switched off are not in the way', async () => {
  const off = (table) => [into(table, { isActive: false })];
  begin({ sub_organization_participant_role: off('sub_organization_participant_role'), topics: off('topics'), organization_tools: off('organization_tools') });
  assert.equal((await remove()).status, 200);
});

test('one that is switched off and still used, also in another sub-organization, is in the way and named so', async () => {
  // The own organization's other sub-organization has these rows. Each is given the switched-off one
  const uses = {
    sub_organization_participant_role: [['participants', 'roleId'], ['course_participant_roles', 'roleId'], ['module_participant_roles', 'roleId']],
    topics: [['course_topics', 'topicId'], ['curriculum_topics', 'topicId'], ['project_topics', 'topicId']],
    organization_tools: [['toolAccesses', 'organizationToolId']]
  };
  for (const [table, links] of Object.entries(uses)) {
    const { one } = Object.values(LEFT_IN_IT)[Object.keys(LEFT_IN_IT).indexOf(LINKS.find(([, { name }]) => name === table)[0])];
    for (const [other, field] of links) {
      begin({ [table]: [into(table, { isActive: false })] });
      store.tables[other][0][field] = 990;
      const { status, message } = await remove();
      assert.deepEqual([status, message], [400, `This sub-organization can't be deleted yet. Still in it: 1 switched-off ${one} still in use. Move, delete or switch off what is left first, and take what is switched off out of everything that uses it.`], `${table} by ${other}`);
    }
  }
});

test('the organization\'s sub-organizations are held before anything is counted', async () => {
  begin();
  const all = stepsOfTransactions(store.db);
  assert.equal((await remove()).status, 200);
  const [[first, values], ...others] = all[0];
  assert.match(first, /^SELECT "id" FROM "sub_organizations" WHERE "organizationId" = \? ORDER BY "id" FOR UPDATE$/);
  assert.deepEqual(values, ['own-org']);
  assert.ok(others.length >= 4, 'the counting and the deletion come after it');
});

test('the last one stays, and another organization\'s is not found', async () => {
  begin();
  store.tables.sub_organizations = store.tables.sub_organizations.filter(({ id, organizationId }) => id === EMPTY || organizationId !== 'own-org');
  assert.match((await remove()).message, /at least one/);
  const foreign = store.tables.sub_organizations.find(({ organizationId }) => organizationId === 'foreign-org').id;
  assert.equal((await remove(foreign)).status, 404);
  // Deleted by somebody else between the two looks
  begin();
  const { $transaction } = store.db;
  store.db.$transaction = (work) => { store.tables.sub_organizations = store.tables.sub_organizations.filter(({ id }) => id !== EMPTY); return $transaction(work); };
  const res = makeRes();
  await assert.rejects(route.DELETE({ query: { id: String(EMPTY) }, cookies: {}, orgContext: OWN_CONTEXT }, res), { statusCode: 404 });
});
