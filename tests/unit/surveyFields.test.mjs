// Run with: node --test tests/unit/surveyFields.test.mjs
// The support activities and the surveys of a curriculum say what they accept.
// Here: what their windows really send is saved, what isn't sent stays, and a refusal says what is wrong.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

const FORM = 'https://forms.example.test/1';
let store;
useAsSharedClient(() => store);
test.beforeEach((t) => {
  t.mock.method(console, 'warn', () => {}); // the fields that the windows send along
  const own = { sub_organizationId: 1 }; const other = { sub_organizationId: 9 };
  store = createSchemaDb({
    projects: [{ id: 5, title: 'Project', ...own }, { id: 95, title: 'Foreign', ...other }],
    courses: [{ id: 10, title: 'Ten', ...own }, { id: 90, title: 'Foreign', ...other }],
    curriculums: [{ id: 40, title: 'One', ...own }, { id: 49, title: 'Foreign', ...other }],
    project_curriculums: [{ id: 47, projectId: 5, curriculumId: 40 }],
    supportActivities: [
      { id: 50, curriculumId: 40, title: 'Visit', description: 'On site', activityType: 'Mentoring', duration: 30, isActive: true },
      { id: 59, curriculumId: 49, title: 'Foreign', isActive: true },
    ],
    curriculum_surveys: [
      { id: 60, curriculumId: 40, title: 'How was it', description: 'At the end', surveyType: 'custom', provider: 'typeform', providerConfig: { formUrl: FORM, apiKey: 'made-up-key' }, isRequired: true, customTriggerDays: 3, triggerCourseId: 10, displayOrder: 1, status: 'active', isActive: true, createdBy: 'x' },
      { id: 69, curriculumId: 49, title: 'Foreign', surveyType: 'custom', provider: 'typeform', providerConfig: { formUrl: FORM }, status: 'active', isActive: true, createdBy: 'x' },
    ],
  });
});

const orgContext = { subOrganizationIds: [1], userId: 'user_a', organizationId: 'org-a', isAdmin: true, permissions: [] };
const names = [...['create', 'update', 'delete', 'getByCurriculum', 'getByProject'].map((name) => `supportActivities/${name}`), ...['create', 'update', 'delete', 'fetch', 'list', 'results/fetch'].map((name) => `curriculum-surveys/${name}`)];
const routes = Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await import(new URL(`../../src/pages/api/${name}.js`, import.meta.url).href)).default])));
/** As a browser sends it */
const send = async (name, method, body = {}, query = {}) => { const { statusCode: status, body: answer } = await callRoute(routes[name], method, { orgContext, query, body: JSON.parse(JSON.stringify(body)) }); return { status, body: answer }; };
/** What is wrong with it: the sentence of each field, or the one sentence */
const wrong = async (...asked) => { const { status, body } = await send(...asked); return [status, body.details?.fields ?? body.error]; };
const only = (row, fields) => fields.map((name) => row[name]);

// ---------- support activities ----------

const activity = () => only(store.tables.supportActivities.find((one) => one.id === 50), ['title', 'description', 'activityType', 'duration', 'isActive']);

test('a support activity, as its window sends it', async () => {
  const WINDOW = { title: 'Office hours', description: '', activityType: 'Office Hours', duration: 45, curriculumId: 40 };
  const { status, body } = await send('supportActivities/create', 'POST', WINDOW);
  assert.deepEqual([status, ...only(body.supportActivity, ['title', 'description', 'activityType', 'duration', 'curriculumId', 'createdBy'])], [201, 'Office hours', null, 'Office Hours', 45, 40, 'user_a']);
  for (const duration of [null, '', 0, undefined]) assert.deepEqual(only((await send('supportActivities/create', 'POST', { ...WINDOW, activityType: '', duration })).body.supportActivity, ['activityType', 'duration']), ['General', null], String(duration));
  assert.equal((await send('supportActivities/create', 'POST', { ...WINDOW, duration: '90' })).body.supportActivity.duration, 90);

  assert.equal((await send('supportActivities/update', 'PUT', { ...WINDOW, id: '50', duration: null })).status, 200);
  assert.deepEqual(activity(), ['Office hours', null, 'Office Hours', null, true]);

  assert.deepEqual(await wrong('supportActivities/create', 'POST', { title: '', duration: 'long' }), [400, { title: 'The title is missing', duration: 'The duration isn\'t a number', curriculumId: 'The curriculum\'s number is missing' }]);
});

test('a support activity: what isn\'t sent stays, and what it needs can\'t be emptied', async () => {
  const before = activity();
  for (const sent of [{}, { title: '', activityType: null, isActive: '' }]) assert.equal((await send('supportActivities/update', 'PUT', { id: 50, ...sent })).status, 200);
  assert.deepEqual(activity(), before);
  await send('supportActivities/update', 'PUT', { id: 50, duration: 0, isActive: false });
  assert.deepEqual(activity(), ['Visit', 'On site', 'Mentoring', null, false]);
  await send('supportActivities/update', 'PUT', { id: 50, duration: '15', isActive: true });
  assert.deepEqual(only((await send('supportActivities/getByCurriculum', 'POST', { curriculumId: '40' })).body.supportActivities[0], ['title', 'duration']), ['Visit', 15]);
  assert.deepEqual((await send('supportActivities/getByProject', 'POST', { projectId: '5' })).body.supportActivities.map((one) => one.title), ['Visit']);
  assert.equal((await send('supportActivities/delete', 'DELETE', { id: 50 })).status, 200);
  assert.deepEqual([activity().at(-1), (await send('supportActivities/getByProject', 'POST', { projectId: 5 })).body.supportActivities], [false, []]);
});

// ---------- surveys ----------

// As the window of a survey sends it, whatever was chosen in it
const SURVEY = { curriculumId: 40, title: 'After a week', description: null, surveyType: 'custom', provider: 'google_forms', providerConfig: { formUrl: FORM, answerKey: { Q1: ['a', 'b'] } }, isRequired: false, triggerCourseId: null, customTriggerDays: 7, status: 'draft' };
const FIELDS = ['title', 'description', 'surveyType', 'provider', 'isRequired', 'triggerCourseId', 'customTriggerDays', 'status', 'displayOrder'];
const survey = (id = 60) => store.tables.curriculum_surveys.find((one) => one.id === id);

test('a new survey is saved as its window sends it, as a draft too', async () => {
  const { status, body } = await send('curriculum-surveys/create', 'POST', SURVEY);
  assert.deepEqual([status, ...only(body.survey, FIELDS)], [201, 'After a week', null, 'custom', 'google_forms', false, null, 7, 'draft', 2]);
  assert.deepEqual(survey(body.survey.id).providerConfig, SURVEY.providerConfig);

  // Only what it needs
  const { title, provider, providerConfig, curriculumId } = SURVEY;
  for (const rest of [{}, { surveyType: '', isRequired: null, status: null, triggerCourseId: '', customTriggerDays: '' }, { customTriggerDays: 0, description: '  ' }]) {
    const { body: { survey: made } } = await send('curriculum-surveys/create', 'POST', { curriculumId, title: ` ${title} `, provider, providerConfig, ...rest });
    assert.deepEqual(only(made, FIELDS.slice(0, -1)), ['After a week', null, 'post_training', 'google_forms', true, null, null, 'active'], JSON.stringify(rest));
  }
  assert.equal((await send('curriculum-surveys/create', 'POST', { ...SURVEY, surveyType: 'per_course', triggerCourseId: '10' })).body.survey.triggerCourseId, 10);
});

test('a survey that can\'t be made: what is wrong, and nothing is saved', async () => {
  const before = structuredClone(store.tables);
  for (const [sent, status, says] of [
    [{ title: '', provider: null, providerConfig: '' }, 400, { title: 'The title is missing', provider: 'The provider is missing', providerConfig: 'The settings of the form is missing' }],
    [{ title: '  ' }, 400, 'The title is missing'],
    [{ title: 5, isRequired: 'maybe', customTriggerDays: 'soon', status: {} }, 400, { title: 'The title can\'t be read', isRequired: 'Required isn\'t a yes or a no', customTriggerDays: 'The number of days isn\'t a number', status: 'The status can\'t be read' }],
    [{ providerConfig: [FORM] }, 400, { providerConfig: 'The settings of the form can\'t be read' }],
    [{ providerConfig: {} }, 400, 'The form link must start with http:// or https://'],
    [{ providerConfig: { formUrl: 'ftp://forms.example.test' } }, 400, 'The form link must start with http:// or https://'],
    [{ providerConfig: { formUrl: FORM, answerKey: 'x'.repeat(20_000) } }, 400, 'Provider configuration is too large'],
    [{ triggerCourseId: 90 }, 404, 'Course not found'],
  ]) assert.deepEqual(await wrong('curriculum-surveys/create', 'POST', { ...SURVEY, ...sent }), [status, says], JSON.stringify(sent).slice(0, 90));
  assert.deepEqual(store.tables, before);
});

test('a survey is changed: as its window sends it, and only what was sent', async () => {
  const saved = structuredClone(survey());
  const kept = () => { const { updatedAt, updatedBy, ...rest } = survey(); return rest; };
  const { updatedAt, updatedBy, ...before } = saved;
  for (const sent of [{}, { title: '', surveyType: null, provider: '', providerConfig: null, isRequired: '', status: null }, { title: '  ' }]) {
    assert.equal((await send('curriculum-surveys/update', 'PUT', { id: 60, ...sent })).status, 200, JSON.stringify(sent));
  }
  assert.deepEqual(kept(), before, 'what it needs stays');
  assert.equal(survey().updatedBy, 'user_a');

  const { body } = await send('curriculum-surveys/update', 'PUT', { ...SURVEY, id: '60', displayOrder: '4' });
  assert.deepEqual(only(body.survey, FIELDS), ['After a week', null, 'custom', 'google_forms', false, null, 7, 'draft', 4]);
  assert.deepEqual(survey().providerConfig, SURVEY.providerConfig, 'the key was for another provider');

  await send('curriculum-surveys/update', 'PUT', { id: 60, description: ' New ', customTriggerDays: 0, triggerCourseId: '10' });
  assert.deepEqual(only(survey(), ['title', 'description', 'customTriggerDays', 'triggerCourseId']), ['After a week', 'New', null, 10]);
  for (const description of ['', '  ', null]) { survey().description = 'x'; await send('curriculum-surveys/update', 'PUT', { id: 60, description, triggerCourseId: '' }); assert.deepEqual(only(survey(), ['description', 'triggerCourseId']), [null, null], JSON.stringify(description)); }

  const unchanged = structuredClone(survey());
  assert.deepEqual(await wrong('curriculum-surveys/update', 'PUT', { id: 60, title: 'X', providerConfig: 'x', displayOrder: 'first' }), [400, { providerConfig: 'The settings of the form can\'t be read', displayOrder: 'The order isn\'t a number' }]);
  assert.deepEqual(await wrong('curriculum-surveys/update', 'PUT', { id: 60, title: 'X', triggerCourseId: 90 }), [404, 'Course not found']);
  assert.deepEqual(survey(), unchanged);
});

test('the surveys of a curriculum, one of them, and one that is deleted', async () => {
  const listed = async () => (await send('curriculum-surveys/list', 'GET', {}, { curriculumId: '40' })).body.surveys.map((one) => one.title);
  assert.deepEqual(await listed(), ['How was it']);
  assert.equal((await send('curriculum-surveys/fetch', 'GET', {}, { id: '60' })).body.survey.title, 'How was it');
  assert.deepEqual([(await send('curriculum-surveys/delete', 'DELETE', { id: '60' })).status, survey().isActive, await listed()], [200, false, []]);
});

// ---------- which one ----------

const ASKED = [
  ['supportActivities/create', 'POST', { title: 'New', curriculumId: 49 }, 'curriculumId', 'The curriculum\'s number'],
  ['supportActivities/update', 'PUT', { id: 59, title: 'New' }, 'id', 'The support activity\'s number'],
  ['supportActivities/delete', 'DELETE', { id: 59 }, 'id', 'The support activity\'s number'],
  ['supportActivities/getByCurriculum', 'POST', { curriculumId: 49 }, 'curriculumId', 'The curriculum\'s number'],
  ['supportActivities/getByProject', 'POST', { projectId: 95 }, 'projectId', 'The project\'s number'],
  ['curriculum-surveys/create', 'POST', { ...SURVEY, curriculumId: 49 }, 'curriculumId', 'The curriculum\'s number'],
  ['curriculum-surveys/update', 'PUT', { id: 69, title: 'New' }, 'id', 'The survey\'s number'],
  ['curriculum-surveys/delete', 'DELETE', { id: 69 }, 'id', 'The survey\'s number'],
  ['curriculum-surveys/fetch', 'GET', { id: 69 }, 'id', 'The survey\'s number'],
  ['curriculum-surveys/list', 'GET', { curriculumId: 49 }, 'curriculumId', 'The curriculum\'s number'],
  ['curriculum-surveys/results/fetch', 'GET', { surveyId: 69 }, 'surveyId', 'The survey\'s number'],
];

test('a number that isn\'t one is refused with its name, and another organization\'s is answered like one that doesn\'t exist', async () => {
  for (const [name, method, sent, field, what] of ASKED) {
    const ask = (value) => { const asked = { ...sent, [field]: value }; return method === 'GET' ? wrong(name, method, {}, asked) : wrong(name, method, asked); };
    const before = structuredClone(store.tables);
    for (const [value, says] of [[undefined, 'is missing'], [null, 'is missing'], ['', 'is missing'], ['12x', 'isn\'t a number'], [-1, 'isn\'t a number'], [2 ** 31, 'is too large']]) {
      assert.deepEqual(await ask(value), [400, { [field]: `${what} ${says}` }], `${name} ${value}`);
    }
    const [theirs, none] = [await ask(sent[field]), await ask(999)];
    assert.deepEqual([theirs, theirs[0]], [none, 404], name);
    assert.deepEqual(store.tables, before, name);
  }
});
