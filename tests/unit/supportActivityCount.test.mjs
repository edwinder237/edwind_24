// Run with: node --test tests/unit/supportActivityCount.test.mjs
// The head of a curriculum's page counts its support activities. A new one counts at once, without the page being
// loaded again: the tab that saves it and the head are the same page. The network is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { React, act, load, drawScreen, shown, press } = require('../helpers/drawnScreen.cjs');
const { RouterContext } = require('next/dist/shared/lib/router-context.shared-runtime');

const activities = [];
const asked = [];
const answers = {
  fetchSingle: () => ({ curriculum: { id: 7, title: 'Made up', curriculum_courses: [], curriculum_topics: [], supportActivities: [...activities] } }),
  getByCurriculum: () => ({ supportActivities: [...activities] }),
  create: (sent) => { activities.push({ id: activities.length + 1, ...sent }); return {}; },
  getCurriculumAssessments: () => ({ assessmentsByCourse: [] }),
  fetchCourses: () => [],
  topics: () => []
};
globalThis.fetch = async (request, init) => {
  const name = String(request.url ?? request).split('?')[0].split('/').pop();
  asked.push(name);
  const answer = answers[name]?.(init?.body ? JSON.parse(init.body) : undefined) ?? { data: [] };
  return Response.json(Array.isArray(answer) ? answer : { success: true, ...answer });
};

test('the head of the page counts a new support activity at once', async (t) => {
  const { store } = await load('store/index.js');
  const { default: Page } = await load('pages/curriculums/edit/[id].js');
  const { Provider } = require('react-redux');
  const router = { query: { id: '7' }, events: { on() {}, off() {} }, push() {} };
  await drawScreen(t, React.createElement(RouterContext.Provider, { value: router }, React.createElement(Provider, { store }, React.createElement(Page))));
  const head = () => shown('Chip').map(({ label }) => label).filter((label) => /Support Activities/.test(label));
  assert.deepEqual(head(), ['0 Support Activities']);

  await press('Manage Support Activities');
  await press('Add Activity');
  const type = (label, value) => act(async () => { shown('TextField').find((field) => field.label === label).onChange({ target: { value } }); });
  await type('Activity Title', 'Practice');
  await type('Activity Type', 'Workshop');
  await press('Create Activity');
  assert.deepEqual(activities.map(({ title }) => title), ['Practice']);
  assert.deepEqual(head(), ['1 Support Activities']);
  assert.equal(asked.filter((name) => name === 'fetchSingle').length, 1, 'the page itself was read once');
});
