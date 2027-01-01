// Run with: node --test tests/unit/passingScore.test.mjs
// Who opens an assessment and saves it without a change, changes nothing. A passing score of 0 became 70.
// The page's part is the real one, the network a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { act, drawInApp, shown, press } = createRequire(import.meta.url)('../helpers/drawnScreen.cjs');

for (const [kept, opened] of [[0, 0], [55, 55], [null, 70]]) {
  test(`a passing score of ${kept} opens as ${opened} and is saved so`, async (t) => {
    let saved;
    globalThis.alert = () => {};
    globalThis.fetch = async (request, init) => {
      const url = String(request.url ?? request);
      if (url.includes('updateAssessment')) saved = JSON.parse(init.body);
      return Response.json(url.includes('score-cards/') ? { success: true, assessments: [{ id: 5, title: 'Made up', maxScore: 20, passingScore: kept }] } : []);
    };
    await drawInApp(t, 'sections/apps/courses/components/content/CourseSyllabus.js', {}, { course: { id: 1, title: 'Made up' }, modules: [] });
    const [, edit] = shown('Stack').find(({ className }) => className === 'assessment-actions').children;
    await act(async () => edit.props.onClick());
    assert.equal(shown('TextField').find(({ label }) => /^Passing Score/.test(label)).value, opened);
    await press('Update Assessment');
    assert.deepEqual([saved.id, saved.maxScore, saved.passingScore], [5, 20, opened]);
  });
}
