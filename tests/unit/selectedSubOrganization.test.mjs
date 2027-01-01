// Run with: node --test tests/unit/selectedSubOrganization.test.mjs
// In an organization with more than one sub-organization a new record goes into the one the person
// selected, and they find it in the list afterwards. The real routes behind the real checks; only the
// sign-in service and the email service are stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { createRequire, register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, failingAt, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { SHIFT, twoOrganizations } from '../helpers/twoOrganizations.mjs';

// What an open tab makes of the answer about the person. It loads in its own way, before the routes'
const loadScreenCode = createRequire(import.meta.url)('../helpers/appModules.cjs');
await loadScreenCode('store/index.js');
const { isHalfAnswer, whoAndWhere } = await loadScreenCode('store/sessionWatch.js');
register('../helpers/routeLoader.mjs', import.meta.url);
const REAL_HANDLER = new URL('../../src/lib/api/createHandler.js', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (specifier, context, next) => /\\/lib\\/api\\/createHandler(\\.js)?$/.test(specifier)
  ? { url: ${JSON.stringify(REAL_HANDLER)}, shortCircuit: true } : next(specifier, context);`)}`);

// None is real, and nothing leaves this machine
for (const name of ['WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'WORKOS_COOKIE_PASSWORD', 'STRIPE_SECRET_KEY', 'RESEND_API_KEY']) process.env[name] = 'made-up-for-this-test-'.repeat(3);
const ME = 'own-workos-user';
let membershipsAnswer; // instead of the memberships
globalThis.fetch = async (request, { method = 'GET', body } = {}) => {
  const { pathname } = new URL(String(request?.url ?? request));
  if (pathname.endsWith('/organization_memberships')) return membershipsAnswer?.() ?? Response.json({ object: 'list', data: [{ object: 'organization_membership', id: 'own-workos-member-user', user_id: ME, organization_id: 'own-workos-org', status: 'active', role: { slug: 'admin' } }], list_metadata: {} });
  if (pathname.endsWith('/invitations') && method === 'POST') return Response.json({ object: 'invitation', id: 'i-1', email: JSON.parse(body).email, state: 'pending', expires_at: '2030-01-01T00:00:00Z' });
  if (pathname.startsWith('/user_management/users/')) return Response.json({ object: 'user', id: ME, email: 'own-user@example.test', email_verified: true, first_name: 'Own', last_name: 'user' });
  if (pathname.startsWith('/user_management/')) return Response.json({ object: 'list', data: [], list_metadata: {} });
  if (pathname.startsWith('/emails')) return Response.json({ id: 'e-1', data: [{ id: 'e-1' }] });
  throw new Error(`no test reaches the network: ${pathname}`);
};
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref(); // no cache keeps this file running
test.beforeEach((t) => { for (const name of ['log', 'info', 'error', 'warn']) t.mock.method(console, name, () => {}); });

let store;
useAsSharedClient(() => store);
const { invalidateClaimsCache } = await import('../../src/lib/auth/claimsCache.js');
const { createSessionToken } = await import('../../src/lib/auth/sessionToken.js');
const { SESSION_COOKIE_NAME } = await import('../../src/lib/auth/sessionIdentity.js');
const { encrypt } = await import('../../src/lib/crypto/index.js');
const { subOrganizationForNew } = await import('../../src/lib/prisma/tenancy.js');

const [FIRST, SECOND] = [1001, 1002];
async function signIn(selected) {
  const tables = twoOrganizations();
  tables.user.find(({ workos_user_id }) => workos_user_id === ME).sub_organizationId = selected;
  tables.sub_organizations.reverse(); // the database gives them in any order
  store = createSchemaDb(tables);
  await invalidateClaimsCache(ME);
}
async function call(method, route, { body = {}, query = {}, cookie: selected = { organizationId: 'own-org' } } = {}) {
  const { default: handler } = await import(`../../src/pages/api/${route}.js`);
  const res = makeRes();
  const cookie = `${SESSION_COOKIE_NAME}=${createSessionToken({ userId: ME, sessionId: 'made-up' })}; csrf-token=made-up${selected ? `; edwind_current_org=${encodeURIComponent(encrypt(selected))}` : ''}`;
  await handler({ method, url: '/', query, body, headers: { cookie, 'x-csrf-token': 'made-up' } }, res);
  return { status: res.statusCode, body: res.body };
}
/** The rows that a request added; no other row may have changed */
async function added(table, method, route, options) {
  const before = structuredClone(store.tables[table] ?? []);
  const { status, body } = await call(method, route, options);
  assert.ok(status < 300, `${route}: ${status} ${JSON.stringify(body)}`);
  const known = new Set(before.map(({ id }) => id));
  assert.deepEqual(store.tables[table].filter(({ id }) => known.has(id)), before, `${route} changes a record that was there`);
  return store.tables[table].filter(({ id }) => !known.has(id));
}

// What is made, by which request, and the list its screen shows
const NEW = [
  ['courses', 'courses/createCourse', { title: 'New' }, 'courses/fetchCourses'],
  ['curriculums', 'curriculums/create', { title: 'New' }, 'curriculums/fetchCurriculums'],
  ['curriculums', 'curriculums/createCurriculum', { name: 'New', selectedCourses: [1701] }, 'curriculums/fetchCurriculums'],
  ['curriculums', 'curriculums/ensureDefault', {}, 'curriculums/fetchCurriculums'],
  ['instructors', 'instructors/createInstructor', { firstName: 'New', lastName: 'N', email: 'new@example.test' }, 'instructors/fetchInstructors'],
  ['organization_tools', 'organization-tools/index', { name: 'New' }, 'organization-tools/index'],
  ['projects', 'projects/db-create-project', { newProject: { cuid: 'new', title: 'New' } }, 'projects/fetchProjects'],
  ['sub_organization_participant_role', 'participant-roles/index', { title: 'New' }, 'participant-roles/index'],
  ['topics', 'topics/index', { title: 'New' }, 'topics/index'],
  ['training_recipients', 'training-recipients/create', { name: 'New' }, 'training-recipients/fetchAll'],
  ['training_recipients', 'training-recipients/createOrFind', { name: 'New' }, 'training-recipients/fetchAll'],
  ['user', 'admin/users/invite', { email: 'new@example.test' }, 'admin/users/index']
];
const SELECTED = { 'the second one': [SECOND, SECOND], 'the first one': [FIRST, FIRST], 'one of another organization': [SECOND + SHIFT, FIRST], none: [null, FIRST] };

for (const [table, route, body, list] of NEW) {
  test(`${route}: into the selected sub-organization, otherwise the first; and the list shows it`, async () => {
    for (const [what, [selected, expected]] of Object.entries(SELECTED)) {
      await signIn(selected);
      const made = await added(table, 'POST', route, { body });
      assert.deepEqual(made.map((row) => row.sub_organizationId), [expected], what);
      const shown = await call('GET', list);
      assert.equal(shown.status, 200, list);
      assert.ok(JSON.stringify(shown.body).includes(`"id":${JSON.stringify(made[0].id)}`), `${list} does not show it, with ${what} selected`);
    }
  });
}

test('one that the request names itself is used, and another organization\'s is still refused', async () => {
  for (const [table, route, body] of NEW.filter(([, route]) => /^(organization-tools|projects|participant-roles|topics|admin)/.test(route))) {
    const naming = (sub_organizationId) => ({ body: body.newProject ? { newProject: { ...body.newProject, sub_organizationId } } : { ...body, sub_organizationId } });
    await signIn(SECOND);
    assert.deepEqual((await added(table, 'POST', route, naming(FIRST))).map((row) => row.sub_organizationId), [FIRST], route);
    await signIn(SECOND); // from the start again, so that nothing but the place can be refused
    const before = structuredClone(store.tables[table]);
    const { status } = await call('POST', route, naming(FIRST + SHIFT));
    assert.ok([400, 403].includes(status), `${route}: ${status}`);
    assert.deepEqual(store.tables[table], before, route);
  }
});

test('a default curriculum or role that is there already is not made again', async () => {
  for (const [table, route] of [['curriculums', 'curriculums/ensureDefault'], ['sub_organization_participant_role', 'participant-roles/ensure-default']]) {
    await signIn(SECOND);
    assert.deepEqual((await added(table, 'POST', route)).map((row) => row.sub_organizationId), [SECOND], route);
    assert.deepEqual(await added(table, 'POST', route), [], route);
  }
});

test('the default role for a project goes where the project is, whatever is selected', async () => {
  const project = (id) => ({ body: { projectId: id } });
  const role = 'sub_organization_participant_role';
  await signIn(FIRST);
  store.tables.projects.find(({ id }) => id === 1302).sub_organizationId = SECOND;
  const [made] = await added(role, 'POST', 'participant-roles/ensure-default', project(1302));
  assert.equal(made.sub_organizationId, SECOND);
  assert.deepEqual((await call('GET', 'projects/available-roles', { query: { projectId: '1302' } })).body.roles.map(({ id }) => id), [made.id]);
  await signIn(SECOND);
  assert.deepEqual(await added(role, 'POST', 'participant-roles/ensure-default', project(1301)), [], 'the project has roles');
  const rows = store.tables[role].length;
  assert.equal((await call('POST', 'participant-roles/ensure-default', project(1301 + SHIFT))).status, 404);
  assert.equal(store.tables[role].length, rows);
});

test('a sent email is recorded with its project, and without one in the selected sub-organization', async () => {
  const people = { participants: [{ participant: { id: 'own-person' } }] };
  const link = 'https://example.test/x';
  const survey = { ...people, surveyUrl: link, surveyTitle: 'S' };
  const credentials = { ...people, credentials: [{ tool: 'Own tool' }] };
  for (const [route, body, expected] of [
    ['email/send-module-link', { eventId: 1951, moduleTitle: 'M', activityTitle: 'A', moduleUrl: link, participantIds: ['own-person'] }, FIRST],
    ['email/send-survey-batch', { ...survey, projectId: 1301 }, FIRST],
    ['email/send-survey-batch', survey, SECOND],
    ['email/send-credentials-batch', { ...credentials, projectId: 1301 }, FIRST],
    ['email/send-credentials-batch', credentials, SECOND]
  ]) {
    await signIn(SECOND);
    const logs = await added('email_logs', 'POST', route, { body });
    assert.ok(logs.length > 0, route);
    assert.deepEqual([...new Set(logs.map((row) => row.sub_organizationId))], [expected], `${route} ${body.projectId ?? 'without a project'}`);
  }
});

test('the app shows the same one as selected', async () => {
  for (const [what, [selected, expected]] of Object.entries(SELECTED)) {
    await signIn(selected);
    assert.equal((await call('GET', 'user')).body.sub_organizationId, expected, what);
  }
});

test('when something can\'t be read, the app is told so, and never that the person is without an organization or in another one', async () => {
  for (const cookie of [{ organizationId: 'own-org' }, null]) {
    const askWithoutAnswerTo = async (at) => {
      await signIn(SECOND);
      const counted = { calls: 0 };
      store = { db: failingAt(store.db, at, new Error('no answer'), counted) };
      return { ...await call('GET', 'user', { cookie }), questions: counted.calls };
    };
    const whole = await askWithoutAnswerTo(0);
    assert.deepEqual([whole.status, isHalfAnswer(whole.body), whoAndWhere(whole.body)], [200, false, `${ME}|own-org|${SECOND}`]);

    let incomplete = 0;
    for (let at = 1; at <= whole.questions; at += 1) {
      const { status, body } = await askWithoutAnswerTo(at);
      if (status !== 200) continue; // the session check's own answer
      if (isHalfAnswer(body)) incomplete += 1;
      else assert.equal(whoAndWhere(body), whoAndWhere(whole.body), `question ${at} of ${whole.questions}`);
    }
    // The person's record, the organization, its sub-organizations and its plan; without a selection also finding and
    // selecting one
    assert.equal(incomplete, cookie ? 4 : 8);
  }
});

test('without the list of memberships and a selection the app is told so too, and somebody without an organization isn\'t', async () => {
  await signIn(SECOND);
  assert.equal(isHalfAnswer((await call('GET', 'user', { cookie: null })).body), false); // and now the memberships are kept in memory
  try {
    membershipsAnswer = () => new Response('{}', { status: 500 });
    const { status, body } = await call('GET', 'user', { cookie: null });
    assert.deepEqual([status, isHalfAnswer(body), body.subscription.requiresCheckout], [200, true, false]);
    assert.equal(isHalfAnswer((await call('GET', 'user')).body), false, 'with a selection it is known');

    await signIn(null);
    store.tables.organization_memberships = [];
    membershipsAnswer = () => Response.json({ object: 'list', data: [], list_metadata: {} });
    const newcomer = await call('GET', 'user', { cookie: null });
    assert.deepEqual([newcomer.status, isHalfAnswer(newcomer.body), newcomer.body.organizationId], [200, false, undefined]);
  } finally {
    membershipsAnswer = null;
  }
});

test('the rule itself: without a usable list there is none', () => {
  for (const context of [undefined, null, {}, { selectedSubOrganizationId: 3 }, { subOrganizationIds: [], selectedSubOrganizationId: 3 }, { subOrganizationIds: ['3'], selectedSubOrganizationId: '3' }]) {
    assert.equal(subOrganizationForNew(context), null, JSON.stringify(context));
  }
  assert.equal(subOrganizationForNew({ subOrganizationIds: [3, 4], selectedSubOrganizationId: '4' }), 3);
});

test('no route or helper takes the first sub-organization on its own', () => {
  const taking = globSync('src/{lib,pages/api}/**/*.js').filter((file) => /(sub_?org\w*|\bids|ownIds)\s*(\?\.)?\[0\]/i.test(readFileSync(file, 'utf8')));
  // onboardingFlow.js: the only one of an organization that is being made; user.js: the name to show, with the same rule
  assert.deepEqual(taking.sort(), ['src/lib/onboarding/onboardingFlow.js', 'src/lib/prisma/tenancy.js', 'src/pages/api/user.js']);
});
