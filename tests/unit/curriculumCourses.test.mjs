// Run with: node --test tests/unit/curriculumCourses.test.mjs
// Courses go into a curriculum one by one, and the server can refuse one and take the next. The screen says what was
// added and what wasn't, in the server's words. The network is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { changeCourses } from '../../src/utils/curriculumCourses.js';

const COURSES = [{ id: 1, title: 'Statistics' }, { id: 2, title: 'Design' }, { id: 3, title: 'Writing' }];
const THERE = { status: 400, body: { error: 'Course is already assigned to this curriculum', code: 'VALIDATION_ERROR' } };
const GONE = { status: 404, body: { error: 'Course not found', code: 'NOT_FOUND' } };
const BROKEN = { status: 500, body: { error: 'Internal server error', code: 'INTERNAL_ERROR' } };

/** What is said when the server answers so for these courses, and yes for all others */
const changed = async (changes, answers = {}) => {
  const asked = [];
  globalThis.fetch = async (url, { method, body }) => {
    const { curriculumId, courseId } = JSON.parse(body);
    asked.push([method, url.split('/').pop(), curriculumId, courseId]);
    const answer = answers[courseId];
    if (answer === 'no connection') throw new TypeError('Failed to fetch');
    return Response.json(answer?.body ?? { success: true }, { status: answer?.status ?? 200 });
  };
  return { ...await changeCourses(7, changes, COURSES), asked };
};

test('all taken: how many, and nothing that is not done', async () => {
  assert.deepEqual(await changed({ add: [1, 2], remove: [3] }), {
    done: '2 added, 1 removed', notDone: '',
    asked: [['DELETE', 'remove-course', 7, 3], ['POST', 'add-course', 7, 1], ['POST', 'add-course', 7, 2]]
  });
  assert.deepEqual(await changed({ add: [] }), { done: '', notDone: '', asked: [] });
});

test('one refused: the others are added, and it says which one wasn\'t and why', async () => {
  const { done, notDone } = await changed({ add: [1, 2, 3] }, { 2: THERE });
  assert.deepEqual([done, notDone], ['2 added', 'Not added: Design (Course is already assigned to this curriculum)']);
});

test('several refused: each reason once, with its courses', async () => {
  const same = await changed({ add: [1, 2] }, { 1: THERE, 2: THERE });
  assert.deepEqual([same.done, same.notDone], ['', 'Not added: Statistics, Design (Course is already assigned to this curriculum)']);
  const each = await changed({ add: [1, 9], remove: [3] }, { 1: THERE, 9: GONE, 3: GONE });
  assert.equal(each.notDone, 'Not removed: Writing (Course not found). Not added: Statistics (Course is already assigned to this curriculum). Not added: a course (Course not found)');
});

test('a failure of the server and a lost connection are no reason to show as they come', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { done, notDone } = await changed({ add: [1, 2, 3] }, { 1: BROKEN, 3: 'no connection' });
  assert.deepEqual([done, notDone], ['1 added', 'Not added: Statistics, Writing (this didn\'t work, please try again)']);
});

test('no screen adds courses past this', () => {
  const src = new URL('../../src/', import.meta.url);
  const own = globSync('{pages,sections,components,store,utils,hooks}/**/*.js', { cwd: src }).filter((file) => !file.startsWith('pages/api/'));
  assert.ok(own.length > 500);
  assert.deepEqual(own.filter((file) => readFileSync(new URL(file.split('/').map(encodeURIComponent).join('/'), src), 'utf8').includes('curriculums/add-course')), ['utils/curriculumCourses.js']);
});
