// Run with: node --test tests/unit/surveySettings.test.mjs
// Survey provider settings: a provider key stays on the server; form links
// are http(s) only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

const { publicSettings, publicSurvey, readSettings, formLink } = await import('../../src/lib/learning/surveySettings.js');

const KEY = 'placeholder-key-value-123';
const A = { subOrganizationIds: [1, 2], userId: 'user_a', organizationId: 'org-a', isAdmin: false, permissions: [] };

function buildStore() {
  const curriculum = { id: 50, sub_organizationId: 1, title: 'Own' };
  return createSchemaDb({
    organizations: [{ id: 'org-a', title: 'A' }, { id: 'org-b', title: 'B' }],
    sub_organizations: [{ id: 1, title: 'A1', organizationId: 'org-a' }, { id: 2, title: 'A2', organizationId: 'org-a' }, { id: 3, title: 'B1', organizationId: 'org-b' }],
    curriculums: [curriculum],
    // Course 20 is another organisation's: saved on survey 1 before the checks
    courses: [{ id: 10, sub_organizationId: 2, title: 'C' }, { id: 20, sub_organizationId: 3, title: 'Other course' }],
    curriculum_surveys: [
      {
        id: 1, curriculumId: 50, title: 'Keyed', provider: 'typeform', isActive: true, displayOrder: 1, triggerCourseId: 20,
        providerConfig: { formUrl: 'https://forms.example.test/to/abc', apiKey: KEY, answerKey: { q1: 'a' } },
      },
    ],
  });
}

let store = buildStore();
useAsSharedClient(() => store);
const load = (path) => import(new URL(`../../src/pages/api/${path}`, import.meta.url).href).then((m) => m.default);
const routes = {
  create: await load('curriculum-surveys/create.js'),
  update: await load('curriculum-surveys/update.js'),
  fetch: await load('curriculum-surveys/fetch.js'),
  list: await load('curriculum-surveys/list.js'),
  results: await load('curriculum-surveys/results/fetch.js'),
};
const call = (route, method, args) => callRoute(routes[route], method, { orgContext: A, ...args });
const stored = () => store.tables.curriculum_surveys.find((s) => s.id === 1).providerConfig;

test.beforeEach(() => {
  store = buildStore();
});

// ---------- the rule ----------

test('publicSettings: keys left out, only that one is set', () => {
  assert.deepEqual(publicSettings({ formUrl: 'https://x.test/', apiKey: KEY, accessToken: 't', answerKey: { q: 'a' } }),
    { formUrl: 'https://x.test/', hasApiKey: true, hasAccessToken: true, answerKey: { q: 'a' } });
  assert.deepEqual(publicSettings({ formUrl: 'https://x.test/', apiKey: '' }), { formUrl: 'https://x.test/' });
  assert.equal(publicSurvey({ id: 1, providerConfig: { apiKey: KEY } }).providerConfig.apiKey, undefined);
});

test('readSettings: form link http(s) only; an unchanged saved link stays', () => {
  assert.equal(readSettings({ formUrl: 'https://x.test/f' }).formUrl, 'https://x.test/f');
  for (const formUrl of ['javascript:alert(1)', 'data:text/html,x', 'x.test/f', '', undefined, 5]) {
    assert.throws(() => readSettings({ formUrl }), /http/, String(formUrl));
  }
  assert.equal(readSettings({ formUrl: 'old-value' }, { saved: { formUrl: 'old-value' }, sameProvider: true }).formUrl, 'old-value');
  assert.throws(() => readSettings('text'), /configuration/);
});

test('readSettings: a key is kept, replaced, cleared, and never reused for another provider or form', () => {
  const saved = { formUrl: 'https://x.test/f', apiKey: KEY };
  assert.equal(readSettings({ formUrl: 'https://x.test/f' }, { saved, sameProvider: true }).apiKey, KEY, 'not sent: kept');
  assert.equal(readSettings({ formUrl: 'https://x.test/f', apiKey: '' }, { saved, sameProvider: true }).apiKey, KEY, 'empty: kept');
  assert.equal(readSettings({ formUrl: 'https://x.test/f', hasApiKey: true }, { saved, sameProvider: true }).hasApiKey, undefined, 'flag not stored');
  assert.equal(readSettings({ formUrl: 'https://x.test/f', apiKey: 'new' }, { saved, sameProvider: true }).apiKey, 'new');
  assert.equal(readSettings({ formUrl: 'https://x.test/f', apiKey: null }, { saved, sameProvider: true }).apiKey, undefined, 'null clears');
  assert.equal(readSettings({ formUrl: 'https://x.test/f' }, { saved, sameProvider: false }).apiKey, undefined, 'another provider');
  assert.equal(readSettings({ formUrl: 'https://x.test/other' }, { saved, sameProvider: true }).apiKey, undefined, 'another form');
  assert.throws(() => readSettings({ formUrl: 'https://x.test/f', apiKey: { a: 1 } }), /apiKey/);
});

test('formLink: only http(s) opens', () => {
  assert.equal(formLink({ formUrl: 'https://x.test/f' }), 'https://x.test/f');
  assert.equal(formLink({ formUrl: 'javascript:alert(1)' }), null);
  assert.equal(formLink(null), null);
});

// ---------- the routes ----------

test('no survey answer holds the key', async () => {
  const answers = [
    await call('fetch', 'GET', { query: { id: '1' } }),
    await call('list', 'GET', { query: { curriculumId: '50' } }),
    await call('update', 'PUT', { body: { id: 1, title: 'Renamed' } }),
    await call('create', 'POST', { body: { curriculumId: 50, title: 'New', provider: 'typeform', providerConfig: { formUrl: 'https://x.test/f', apiKey: 'other-key-456' } } }),
  ];
  for (const res of answers) {
    assert.ok(res.statusCode < 300, String(res.statusCode));
    const text = JSON.stringify(res.body);
    assert.ok(!text.includes(KEY) && !text.includes('other-key-456'), text.slice(0, 80));
  }
  assert.equal(answers[0].body.survey.providerConfig.hasApiKey, true);
  assert.equal(store.tables.curriculum_surveys.at(-1).providerConfig.apiKey, 'other-key-456', 'stored on the server');
});

test('update: saving without the key keeps it; clearing removes it; another provider does not keep it', async () => {
  // What the edit dialog sends: the settings it was given, key field empty
  const res = await call('update', 'PUT', { body: { id: 1, provider: 'typeform', providerConfig: { formUrl: 'https://forms.example.test/to/abc', hasApiKey: true, answerKey: { q1: 'b' } } } });
  assert.equal(res.statusCode, 200);
  assert.equal(stored().apiKey, KEY, 'kept');
  assert.deepEqual(stored().answerKey, { q1: 'b' });
  assert.equal(stored().hasApiKey, undefined);

  assert.equal((await call('update', 'PUT', { body: { id: 1, providerConfig: { formUrl: 'https://forms.example.test/to/abc', apiKey: null } } })).statusCode, 200);
  assert.equal(stored().apiKey, undefined, 'cleared');

  store = buildStore();
  assert.equal((await call('update', 'PUT', { body: { id: 1, provider: 'surveymonkey' } })).statusCode, 200);
  assert.equal(stored().apiKey, undefined, 'not kept for another provider');
  assert.equal(stored().formUrl, 'https://forms.example.test/to/abc');
});

test('update and create: form link http(s) only; the saved trigger course is accepted', async () => {
  assert.equal((await call('update', 'PUT', { body: { id: 1, providerConfig: { formUrl: 'javascript:alert(1)' } } })).statusCode, 400);
  assert.equal(stored().formUrl, 'https://forms.example.test/to/abc', 'nothing changed');
  assert.equal((await call('create', 'POST', { body: { curriculumId: 50, title: 'New', provider: 'other', providerConfig: { formUrl: 'data:text/html,x' } } })).statusCode, 400);

  assert.equal((await call('update', 'PUT', { body: { id: 1, title: 'Kept', triggerCourseId: 20 } })).statusCode, 200, 'saved trigger course');
  assert.equal((await call('update', 'PUT', { body: { id: 1, triggerCourseId: 21 } })).statusCode, 404, 'a changed one must be own');
});

test('results: the key is used on the server only; not in the answer, errors or logs', async () => {
  const seen = [];
  const fetchBefore = globalThis.fetch;
  globalThis.fetch = async (url, options) => { seen.push(options?.headers?.Authorization); throw new Error('no network in tests'); };
  const logged = [];
  const errorBefore = console.error;
  console.error = (...args) => logged.push(args.map(String).join(' '));
  try {
    const res = await call('results', 'GET', { query: { surveyId: '1' } });
    assert.equal(res.statusCode, 200);
    assert.ok(!JSON.stringify(res.body).includes(KEY), 'not in the answer');
    assert.ok(!logged.join('\n').includes(KEY), 'not in the logs');
    assert.deepEqual(seen, [`Bearer ${KEY}`], 'sent to the provider only');
  } finally {
    globalThis.fetch = fetchBefore;
    console.error = errorBefore;
  }
});

test('the survey screens open and send form links only through formLink', async () => {
  const { readFile } = await import('node:fs/promises');
  const read = (path) => readFile(new URL(`../../src/${path}`, import.meta.url), 'utf8');
  const card = await read('components/curriculum/surveys/SurveyCard.js');
  const dialog = await read('components/SatisfactionSurveyDialog.js');
  const results = await read('components/curriculum/surveys/SurveyResultsDialog.js');
  for (const source of [card, dialog, results]) {
    assert.ok(!/href=\{[^}]*providerConfig\??\.formUrl\}/.test(source), 'no raw link');
    assert.ok(!/window\.open\([^)]*providerConfig/.test(source), 'no raw open');
  }
  assert.match(card, /const formUrl = formLink\(survey\.providerConfig\);/);
  assert.match(dialog, /surveyUrl: formLink\(selectedSurvey\.providerConfig\),/);
  assert.match(results, /const formUrl = formLink\(survey\?\.providerConfig\);/);
  assert.equal((results.match(/\{formUrl && \(/g) || []).length, 2, 'both buttons only with a link');
});

test('the edit dialog asks for the key again when the form link changes', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../../src/components/curriculum/surveys/CreateSurveyDialog.js', import.meta.url), 'utf8');
  assert.match(source, /const retype = savedKey && formLinkChanged\(\);/);
  assert.match(source, /retype\s*\?\s*'The form link changed: type the key again, or it will be removed\.'/);
  assert.match(source, /\{savedKey && !retype && \(/);
});

test('the results route logs only an error\'s message or a fixed text', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../../src/pages/api/curriculum-surveys/results/fetch.js', import.meta.url), 'utf8');
  for (const line of source.split('\n').filter((l) => /console\.(error|log|warn)\(/.test(l))) {
    assert.match(line, /error\?\.message\)|^\s*console\.error\('[^']*'\);$/, line.trim());
  }
});
