// Run with: node --test tests/unit/curriculumPagePromises.test.mjs
// The page of a curriculum promises nothing that it doesn't do: a tab isn't empty, and nothing says it was exported.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { React, act, drawInApp, shown } = createRequire(import.meta.url)('../helpers/drawnScreen.cjs');

const answers = {
  fetchSingle: { curriculum: { id: 7, title: 'Made up', curriculum_courses: [], curriculum_topics: [], supportActivities: [] } },
  fetch: { trainingPlan: null },
  getCurriculumAssessments: { assessmentsByCourse: [] }
};
globalThis.fetch = async (request) => {
  const name = String(request.url ?? request).split('?')[0].split('/').pop();
  return Response.json(/^(fetchCourses|topics)$/.test(name) ? [] : { success: true, data: [], ...answers[name] });
};
const wordsIn = (children) => React.Children.toArray(children).map((child) => (typeof child === 'object' ? wordsIn(child.props.children) : child)).join('');

test('each tab has something in it', async (t) => {
  await drawInApp(t, 'pages/curriculums/edit/[id].js', { id: '7' });
  const panel = () => [...shown('Box'), ...shown('Card'), ...shown('Typography')].map(({ children }) => wordsIn(children)).join(' | ');
  await act(async () => shown('Tabs')[0].onChange({}, 6));
  assert.match(panel(), /The assessments are with each course, in the Courses tab\./);
});

test('"Export to Excel" says that it isn\'t there yet, and can\'t be pressed', async (t) => {
  await drawInApp(t, 'pages/curriculums/edit/[id].js', { id: '7' });
  await act(async () => shown('Tabs')[0].onChange({}, 3));
  const exports = shown('Button').filter(({ children }) => /Export/.test(wordsIn(children)));
  assert.deepEqual(exports.map(({ children, disabled }) => [wordsIn(children), disabled]), [['Export to Excel (Not available yet)', true]]);
});
